// Health monitor. Probes the key endpoints and validates the RESPONSE CONTENT —
// not just up/down — so it catches the real failure mode: an upstream that
// returns HTTP 200 with reshaped garbage (e.g. Yahoo changing its JSON), or a
// worker route quietly serving hours-old cache (e.g. NJT after its daily token
// cap is hit). Runs from the worker's scheduled() cron and on-demand via GET
// /health, and posts to ALERT_WEBHOOK on failure.
//
// Checks with `path` are the worker's OWN routes: they run in-process via
// selfFetch (a Worker fetching its own custom domain over the network loops →
// Cloudflare 522). Checks with `url` are external and use plain fetch. A check
// with `canary` runs code instead of probing an endpoint, for the dependency
// that has no route to watch (the CODES KV setup-code service; see codeCanary).
// A validator (`ok`) returns true to pass. Anything else fails, and a string is
// the reason, which becomes the alert's detail in place of the generic one. It
// is called as ok(payload, { now, headers }), now in epoch ms, for the checks
// whose verdict depends on the hour (ferry, f1); a run can inject that clock.
// headers are the response's, for what a route says beside its payload (lirr).
// `image` (optional): the URL of an image the payload hands a board. It is
// fetched the way a board's <img> would and must answer as an image (see
// imageFault): the payload can be perfect while the picture it points at is
// gone.
// `envelope: false` (own-route checks only): the payload carries no updatedAt
// by design, see the lirr check; every other own route must stamp one.
// `maxStaleSec` (own-route checks only): the maximum age the payload's updatedAt
// may reach before the check FAILS, enforced regardless of the `stale` flag. It
// catches two silent degradations: the worker serving last-good cache
// (`stale: true`) while an upstream refresh keeps failing, AND a frozen upstream
// that keeps answering 200 with `stale: false` but an ever-older feed clock (the
// ferry feed has done exactly this). A brief blip inside the window is tolerated;
// past it the data is misleading — how the NJT token cap and similar show up.
// Self-hosters: change the hosts/paths (or delete the [triggers] block in
// wrangler.toml to turn the cron off).

import { APOD_TTL_S } from './apod.js';
import { CHART_TTL_S } from './chart.js';
import { SUBSTACK_TTL_S } from './posts.js';
import { F1_TTL_S } from './f1.js';
import { TFL_TTL_S } from './tfl.js';
import { CITIBIKE_TTL_S } from './citibike.js';
import { BUS_TTL_S } from './bus.js';
import { SCORES_TTL_S } from './scores.js';
import { NEWS_TTL_S } from './news.js';
import { RAIL_FAILED_HEADER } from './rail.js';
import { WEATHER_TTL_S, AIR_TTL_S } from './weather.js';
import { forecastDrawable, hasSunTimes } from '../../site/js/weather-sources.js';

// How long the subway alerts feed may go without one edit before it counts as
// frozen. The subway feed carries well over a hundred alerts and somebody
// touches it most hours, so a whole day of silence is the feed's publisher
// stopped, not a quiet holiday. (Edits to the alerts still standing on
// 2026-12-22 had a gap of some 16 hours in them, so half a day was too tight.) The railroads' feeds do go quiet for hours, so they
// have no such limit: all three come from the one MTA system, and the subway's
// speaks for it.
const ALERTS_FROZEN_S = 24 * 3600;

const STALE_MAX = 3600; // 1h: past this, stale cache means the upstream is really down

// The NASA photo's own clock (see the apod check). NASA posts one picture per
// Eastern day, so a healthy newest photo is dated today, or yesterday until the
// new post lands (usually just after midnight Eastern, sometimes hours later)
// and the route's hour of cache turns over. Four days from the photo's date
// (read as UTC midnight) is three missed posts in a row: past any late post,
// and well past the one-day-and-change a healthy feed reaches.
const APOD_DATE_MAX_MS = 4 * 86400 * 1000;
const APOD_IMAGE_PATH = /\.(?:jpe?g|png|gif|webp)$/i;

// The newest chart's own clock (see the chart check). Statista posts on
// weekdays, so a healthy newest chart is a day or two old, three over a
// weekend. Two weeks covers a holiday gap and still catches a listing that
// froze.
const CHART_DATE_MAX_MS = 14 * 86400 * 1000;

// What a board's <img> sends for a hotlinked picture: a browser's agent and
// the app as referrer (browsers send the origin alone across sites). A host
// that starts refusing hotlinks does it by referrer, and a bare fetch, which
// sends none, would keep passing while every board showed a broken image.
// Self-hosters: put your own site's origin here.
const BOARD_ORIGIN = 'https://idlescreen.app/';
const IMAGE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
  Referer: BOARD_ORIGIN,
};
const IMAGE_TIMEOUT_MS = 8000;

// New York's wall clock as minutes past midnight, for the checks that only
// expect something during service hours.
const NY_HM = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: 'numeric', minute: 'numeric' });
function nyMinutes(ms) {
  const p = Object.fromEntries(NY_HM.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}

// When NYC Ferry is certainly sailing, every day of the year: its first boats
// leave around 05:00 and its last around 21:40, so from 07:00 to 19:30 a board
// with no onward departure anywhere on the system is broken, not quiet.
const FERRY_DAY_FROM = 7 * 60;
const FERRY_DAY_TO = 19 * 60 + 30;

// A trip that still leaves somewhere after nowSec: a call in the future with
// another call after it (the last call is an arrival, not a departure).
const departsAfter = (trip, nowSec) => Array.isArray(trip?.stops)
  && trip.stops.some((s, i) => i < trip.stops.length - 1 && Number(s?.t) > nowSec);

// The lirr and mnr checks' validator: departures with a time and a destination,
// none at all being fine, and every input behind the board still there. The
// route covers for one it has lost, which is right for a board and is exactly
// what would hide the loss, so each is a failure here with its reason:
//   the feed: a stopped clock, or LIRR's board standing on TrainTime alone.
//   TrainTime: no tracks, no trains past the feed's two hours, and nothing to
//     fall back on. Only the route's header says so (rail.js); the board
//     without it is a plausible one.
//   the alerts digest: no alertsAt, or one past the hour every own route is
//     allowed. cached() goes on handing out a last-good digest for a day, while
//     the board stops showing its alerts at half an hour. An empty digest with
//     a current time is a good day.
function railBoardOk(j, { now = Date.now(), headers } = {}) {
  if (!Array.isArray(j.departures)) return false;
  if (!j.departures.every((d) => Number.isFinite(d?.t) && typeof d.dest === 'string' && d.dest.trim() !== '')) return 'a departure lost its time or destination';
  if (j.stale === true) {
    const mins = Math.round((now / 1000 - Number(j.updatedAt)) / 60);
    return Number.isFinite(mins) ? `feed clock stopped ${mins} min ago` : 'feed clock stopped';
  }
  const failed = (headers?.get(RAIL_FAILED_HEADER) ?? '').split(',');
  if (j.viaTraintime === true) return `MTA feed ${failed.includes('feed') ? 'failed' : 'clock stopped'}, TrainTime is covering`;
  if (failed.includes('traintime')) return 'TrainTime failed: no tracks and no fallback';
  if (!Number.isFinite(j.alertsAt)) return 'no alerts digest';
  const alertsAge = now / 1000 - j.alertsAt;
  if (alertsAge > STALE_MAX) return `alerts digest ${Math.round(alertsAge / 60)} min old`;
  return true;
}

// Why a last-good answer fails the weather and air checks at once, where the
// other routes are allowed an hour of it: boards cover for a stale answer by
// asking Open-Meteo themselves, so no card shows the trouble, and a building of
// them can use up the allowance these routes exist to spare. With Open-Meteo's
// daily allowance gone, a stale answer is how it shows here first.
function staleFault(j, now) {
  const age = Number.isFinite(j.updatedAt) ? ` ${Math.round((now / 1000 - j.updatedAt) / 60)} min old` : '';
  return `Open-Meteo not answering, last good copy${age}`;
}

export const CHECKS = [
  {
    name: 'site',
    url: 'https://roomboard.app/version.json',
    ok: (j) => typeof j.version === 'string' && j.version.length > 3,
  },
  {
    // The earlier flagship name (added 2026-08-21, when nothing watched it;
    // the copy has since moved on to idlescreen.app but boards configured
    // during the unsleep era still load this URL, so it is watched for as
    // long as it serves). Same Pages project, so like the aliases only the
    // custom-domain attachment and DNS can fail alone.
    name: 'site-unsleep',
    url: 'https://unsleep.app/version.json',
    ok: (j) => typeof j.version === 'string' && j.version.length > 3,
  },
  {
    // The flagship name since the 2026-08-21 rename (added 2026-08-20 as an
    // alias): a second custom domain on the SAME Pages project, so the bytes
    // are identical to `site`'s and the content can never be what differs.
    // What CAN differ is the custom-domain attachment and its DNS record — a
    // detach or a zone edit drops this name alone while the others keep
    // serving, and this is the address all the current copy points at.
    name: 'site-idlescreen',
    url: 'https://idlescreen.app/version.json',
    ok: (j) => typeof j.version === 'string' && j.version.length > 3,
  },
  {
    // Yahoo (unofficial), the flakiest dependency. updatedAt is the OLDEST
    // quote's fetch, and a closed market's quote lives up to 30 min
    // (QUOTE_IDLE_MAX_S), so a healthy night reads up to half an hour old: well
    // inside STALE_MAX. An outage still pages once the last good quote passes
    // an hour, as before.
    name: 'markets',
    path: '/markets',
    maxStaleSec: STALE_MAX,
    ok: (j) => Array.isArray(j.indices) && j.indices.length > 0 && Number.isFinite(j.indices[0].price),
  },
  {
    // The Weather card's route, for midtown Manhattan. Until 2026-12-21 this
    // probed Open-Meteo itself, because the boards did. A US point on purpose,
    // so the Weather Service half is watched as well: the route stands without
    // it (alerts: null) and every board then quietly keeps the warnings it had,
    // which looks right and never shows a new one. An empty list is a calm day.
    name: 'weather',
    path: '/weather?lat=40.75&lon=-73.99',
    maxStaleSec: WEATHER_TTL_S + STALE_MAX,
    ok: (j, { now = Date.now() } = {}) => {
      if (j.stale === true) return staleFault(j, now);
      if (!forecastDrawable(j.forecast)) return 'no forecast in the answer';
      return Array.isArray(j.alerts?.features) || 'Weather Service warnings not to be had';
    },
  },
  {
    // The Air & Sky card's route, same place. Its two halves come from two
    // Open-Meteo hosts, and the route stands without the second (sun: null),
    // which costs every card its UV dial and its sun times.
    name: 'air',
    path: '/air?lat=40.75&lon=-73.99',
    maxStaleSec: AIR_TTL_S + STALE_MAX,
    ok: (j, { now = Date.now() } = {}) => {
      if (j.stale === true) return staleFault(j, now);
      if (!Number.isFinite(j.air?.current?.us_aqi)) return 'no air quality reading';
      return hasSunTimes(j.sun) || 'no sun times or UV';
    },
  },
  {
    // Curated photos + backdrops; also proves GDRIVE_KEY works. A listing can
    // be perfect while the pictures it names do not load (a thumbnailLink that
    // expired early, Google refusing a hotlink), and the card shows nothing,
    // so the first picture is fetched too (see `image`), as the iCloud check
    // does. The host test is what the board hotlinks: a link off Google's
    // image CDN means Drive changed what thumbnailLink is.
    name: 'gdrive',
    path: '/gdrive/album?folder=1RHow60mcBwzMturimQSbziK3hqCvP2lz',
    maxStaleSec: STALE_MAX,
    ok: (j) => {
      if (!Array.isArray(j.photos) || !j.photos.length) return 'no photos in the folder';
      let u;
      try { u = new URL(j.photos[0].url); } catch { return 'first photo has no url'; }
      if (u.protocol !== 'https:' || !u.hostname.endsWith('.googleusercontent.com')) return 'photo is not https on googleusercontent.com';
      return true;
    },
    image: (j) => j.photos[0].url,
  },
  {
    // iCloud shared albums. Added 2026-12-18 after a break nothing watched:
    // Apple signs each picture link for twenty minutes and the route handed
    // one set out for thirty, so for ten minutes of every half hour every
    // board's photos were dead links. Sean's own shared album is the probe.
    // What the card needs is a picture that loads, so three things are asked:
    // the answer names when its links die (if Apple renames the `e` parameter
    // the route falls back to a flat hold and this is how anyone hears), the
    // links have a real margin left (the route promises ten minutes on
    // anything it hands out; under five means that promise broke), and the
    // first picture is fetched (see `image`), the only test that would have
    // caught the original fault for certain.
    // The age window is short for the same reason: a healthy answer is at
    // most ten minutes old, and the last-good copy served when Apple fails is
    // dead links by twenty, so past fifteen the card is showing nothing.
    name: 'icloud',
    path: '/icloud/album?token=B1m5fk75vLWwX',
    maxStaleSec: 15 * 60,
    // The route asks Apple twice in a row, ten seconds allowed each, and a
    // board waits fifteen for it; the probe waits as long as a board does, so a
    // slow answer a board would have used does not page.
    timeoutMs: 16000,
    ok: (j, { now = Date.now() } = {}) => {
      if (!Array.isArray(j.photos) || !j.photos.length) return 'no photos in the album';
      let u;
      try { u = new URL(j.photos[0].url); } catch { return 'first photo has no url'; }
      if (u.protocol !== 'https:' || !u.hostname.endsWith('.icloud-content.com')) return 'photo is not https on icloud-content.com';
      if (!Number.isFinite(j.expiresAt)) return 'links name no expiry';
      const leftMin = Math.floor((j.expiresAt - now / 1000) / 60);
      return leftMin >= 5 || `links expire in ${leftMin} min`;
    },
    image: (j) => j.photos[0].url,
  },
  {
    // Amtraker (unofficial) transit proxy. An empty board is legitimate, so
    // only the shape is asked here: a body with no trains in it, or a feed whose
    // clock has stopped, never gets this far. The route throws on both
    // (fetchAmtrak), so either shows here as a 502, or as last-good dated by the
    // feed's own clock, which fails once that is an hour back.
    name: 'amtrak',
    path: '/amtrak/departures',
    maxStaleSec: STALE_MAX,
    ok: (j) => typeof j.station === 'string' && Array.isArray(j.departures),
  },
  {
    // The public front door (unsleep.io, a SEPARATE Pages project deployed by
    // its own CI job) exists precisely for the moment nobody would notice it
    // silently broken (cert lapse, custom-domain removal, a build that stopped
    // shipping). changelog.json is the probe because the health framework
    // parses JSON and that file rides every front-door deploy.
    // Probed EXTERNALLY on purpose: DNS + TLS + routing are the failure modes
    // under test, which selfFetch would bypass. A check against ANY of this
    // worker's own custom domains (api.roomboard.app, api.unsleep.app,
    // api.idlescreen.app) must NEVER be added here: the worker
    // fetching its OWN custom domain gets a Cloudflare 522 every time, proven
    // live 2026-07-31 after one night of false paging, while the domain serves
    // perfectly from outside. (Replaced backup-site 2026-08-07 when rvc.tech was
    // retired; followed the front door to unsleep.io 2026-08-18.)
    name: 'frontdoor',
    url: 'https://unsleep.io/data/changelog.json',
    ok: (j) => Array.isArray(j) && j.length > 0,
  },
  {
    // The front door's idlescreen alias (2026-08-20), same Pages project as
    // unsleep.io and therefore the same changelog byte for byte: the failure it
    // catches is the alias's custom-domain attachment or DNS going away on its
    // own, which the `frontdoor` check above cannot see. Probed externally for
    // the identical reason — DNS, TLS and routing ARE the test. Note the third
    // idlescreen name, api.idlescreen.app, deliberately gets NO check: it is one
    // of this worker's own custom domains, and the 522 rule above governs it too.
    name: 'frontdoor-idlescreen',
    url: 'https://idlescreen.io/data/changelog.json',
    ok: (j) => Array.isArray(j) && j.length > 0,
  },
  {
    // Microsoft 365 is the status row most likely to rot silently: it is the
    // only one assembled from two feeds, and its previous endpoint went to a
    // permanent 404 without anyone noticing that the row had been reading
    // "Status unavailable" for weeks. An unknown m365 state is exactly that
    // failure, so it is what this check tests — not merely that the route
    // answered. Only m365 is requested, so another provider's outage cannot
    // page for Microsoft. selfFetch hands the route the same env the request
    // handler gets, so on a worker with the optional MS_* tenant secrets set
    // this check exercises the Graph source too — though a broken tenant alone
    // won't page, since the public sources still answer the row.
    name: 'm365',
    path: '/services/status?ids=m365',
    maxStaleSec: STALE_MAX,
    ok: (j) => Array.isArray(j.services)
      && j.services.some((s) => s?.id === 'm365' && s.state !== 'unknown'),
  },
  {
    // ESPN is one upstream behind three cards: My Teams, Golf and Tennis all
    // read from site.api.espn.com, so this single check covers all three — if
    // the team row can be built, the golf and tennis scoreboards are reachable
    // too. It exists because ESPN's edge started 403ing the board's requests
    // and the row sat on yesterday's game for days before a person noticed;
    // the routes were 502ing the whole time and nothing paged. Checks the
    // CONTENT — a row with a real abbreviation — because the shape is what
    // rots: a 200 with a row that lost its team is the failure worth paging
    // for. A fixed, always-in-season team (the Yankees) so an offseason
    // league can never make the check flap.
    name: 'espn',
    path: '/sports/team?lg=mlb&id=nyy',
    maxStaleSec: STALE_MAX,
    ok: (j) => typeof j.row?.abbr === 'string' && j.row.abbr.length > 0,
  },
  {
    name: 'njt', // NJTransit — getStationSchedule is a STATIC daily timetable, so
    // "old" is not "wrong": healthy = the schedule still has a future departure.
    // A prior-day timetable (every train already in the past) is the real
    // failure. No maxStaleSec — staleness is meaningless for static daily data,
    // and NJT's own endpoint is chronically flaky (recovers only at its midnight
    // reset), so paging on age would just be nightly noise. See the redesign
    // plan in docs/superpowers/plans for fetch-once-per-day.
    path: '/njt/departures',
    ok: (j) => typeof j.station === 'string' && Array.isArray(j.trains) && j.trains.some((t) => Number(t?.time) > Date.now() / 1000),
  },
  {
    // PATH runs 24/7, so a missing station map is never a quiet hour: it is the
    // RidePATH feed having been reshaped under us. The individual direction
    // arrays DO empty out between trains, so only the skeleton is asserted
    // (every station still carries both ToNY and ToNJ), which is exactly what a
    // reshape takes away. Until this existed the route could serve 24h-old
    // cache while the monitor read green.
    name: 'path',
    path: '/path/realtime',
    maxStaleSec: STALE_MAX,
    ok: (j) => {
      const st = j.stations;
      if (!st || typeof st !== 'object' || Array.isArray(st)) return false;
      const dirs = Object.values(st);
      return dirs.length > 0 && dirs.every((d) => Array.isArray(d?.ToNY) && Array.isArray(d?.ToNJ));
    },
  },
  {
    // LIRR and Metro-North, through the worker's own departure routes (rail.js)
    // for one busy pair each: Penn Station to Jamaica, where nearly every train
    // out of Penn calls, and Grand Central to Harlem-125 St, where every
    // Metro-North line does. alerts=1, so the banner half is exercised too.
    // Shape only, as for path and the alerts: an empty board is the overnight
    // gap, not an outage. What does page is a row that lost its time or its
    // destination, a wedged feed (the 2026-07-18 failure, a 200 nobody would
    // notice), and an input the route is covering for (see railBoardOk).
    // envelope: false because these routes answer the card's view-model, which
    // carries updatedAt only when stale (a board reads a payload's updatedAt as
    // the age of its data), and never serve a cached last-good copy: a feed
    // they cannot get fresh is a 502, which fails the probe on its own.
    name: 'lirr',
    path: '/lirr/departures?origin=penn&dest=102&alerts=1',
    envelope: false,
    ok: railBoardOk,
  },
  {
    name: 'mnr',
    path: '/mnr/departures?dest=4&alerts=1',
    envelope: false,
    ok: railBoardOk,
  },
  {
    // Stands in for the whole /alerts/{subway,lirr,mnr} family: one upstream
    // (the camsys feeds), one route, one mapper, so three checks would page
    // three times for a single MTA outage. A day with no active alerts is good
    // news and common, so an empty array passes; what rots is the row shape (an
    // alert that lost its header). maxStaleSec is the real watchdog here: an
    // alerts digest that stopped refreshing is how a resolved delay lingers on
    // a wall for a day.
    name: 'subway',
    path: '/alerts/subway',
    maxStaleSec: STALE_MAX,
    ok: (j, { now = Date.now() } = {}) => {
      if (!Array.isArray(j.alerts) || !j.alerts.every((a) => typeof a?.header === 'string')) return false;
      // A frozen feed still answers, and each answer is stamped with the time it
      // was fetched, so only the feed's own clock (alerts.js) gives it away. A
      // digest without one is judged on the rest.
      const quiet = Number.isFinite(j.editedAt) ? now / 1000 - j.editedAt : 0;
      return quiet > ALERTS_FROZEN_S ? `alerts feed unchanged for ${Math.round(quiet / 3600)} h` : true;
    },
  },
  {
    // NYC Ferry: the schedule joined with the live feed (worker/src/ferry.js).
    // The card went dark at every landing in December 2026 while this check
    // stayed green, because it asked only for a trips array: the feed had
    // started listing just each boat's next landing, no row had an onward stop,
    // and an empty board looked like a quiet one. So it now asks what a board
    // needs, and each failure says which part is missing.
    //   no landings / no schedule: the schedule half came back empty.
    //   live feed matches nothing: three or more boats live and none found in
    //     the schedule is the trip ids having moved under the join (a new
    //     edition the worker has not read, or ids it cannot read any more).
    //   no departures: between 07:00 and 19:30 in New York the system is
    //     sailing, so some trip must still leave somewhere with a landing after
    //     it. Excused when the feed lists no ferries at all: that is service
    //     suspended (ice, a storm), and an empty board is then the truth.
    // maxStaleSec still catches the frozen feed (stale:false over an ever-older
    // feed clock, which the route reports as its updatedAt).
    name: 'ferry',
    path: '/ferry/departures',
    maxStaleSec: STALE_MAX,
    ok: (j, { now = Date.now() } = {}) => {
      if (!Array.isArray(j.trips)) return false;
      if (!Array.isArray(j.landings) || !j.landings.length) return 'no landings';
      if (!(Number(j.schedule?.trips) > 0)) return 'no schedule';
      if (j.liveTotal >= 3 && j.liveMatched === 0) return 'live feed matches nothing in the schedule';
      const hm = nyMinutes(now);
      if (hm >= FERRY_DAY_FROM && hm <= FERRY_DAY_TO && j.liveTotal !== 0
        && !j.trips.some((t) => departsAfter(t, now / 1000))) return 'no departures in service hours';
      return true;
    },
  },
  {
    // NASA Daily Photo. Added the day after APOD moved to science.nasa.gov
    // (2026-09-29): the old API went dark, the route was left with only its
    // day-old backup and then an error, and nothing paged because nothing
    // watched it.
    // The content asserted is the card's whole contract: a titled photo whose
    // url is an https image on NASA's resizer host, assets.science.nasa.gov (a
    // move off that host is the next site move, worth a page). The image itself
    // is NOT fetched: that would be one more subrequest in a cron whose cold
    // run already spends at or past the Free plan's 50. The feed hands over
    // this URL itself, so a move shows up in the host test above; the chart
    // check does fetch its image, because that URL is built here.
    //
    // Two clocks, because a feed can die two ways. maxStaleSec catches the loud
    // way (the feed erroring while cached() serves last-good): a healthy answer
    // is up to APOD_TTL_S (1h) old by design, since the route caches that long,
    // so STALE_MAX alone would page on the very first failed refresh. The TTL
    // plus the usual STALE_MAX grace is 2h, which is harmless for a picture that
    // changes once a day and still pages ~22h before the 24h backup runs out
    // and the card falls to "NASA photo unavailable". The photo's date catches the quiet way: a feed
    // that keeps answering 200 with the same last item is re-stamped fresh on
    // every refresh, so its age never moves; only the photo's own date shows it
    // froze (the njt check's prior-day timetable, and the ferry feed's frozen
    // clock, are the same failure on other routes).
    name: 'apod',
    path: '/apod',
    maxStaleSec: APOD_TTL_S + STALE_MAX,
    ok: (j) => {
      const p = j.photo;
      if (!p || typeof p.title !== 'string' || !p.title) return false;
      let u;
      try { u = new URL(p.url); } catch { return false; }
      if (u.protocol !== 'https:' || u.hostname !== 'assets.science.nasa.gov' || !APOD_IMAGE_PATH.test(u.pathname)) return false;
      // An Eastern date read as UTC midnight never lies ahead of now, so a
      // future date (a mistyped pubDate would win mapApod's newest-pick for
      // good) is as wrong as an old one; a day of slack covers clock skew.
      const age = Date.now() - Date.parse(p.date);
      return Number.isFinite(age) && age > -86400 * 1000 && age < APOD_DATE_MAX_MS;
    },
  },
  {
    // Statista Chart of the Day. Added when the 2026-11 Statista redesign
    // retired the /chartoftheday/ pages the route scraped: the route answered
    // 502 and the card blanked on every board, and nothing paged because
    // nothing watched it.
    // Only the general list is probed (no ?topic=): it is the one answer every
    // topic falls back to, and a topic probe would page for a quiet topic. The
    // content asserted is what the card needs: a numbered, titled chart whose
    // image is https on Statista's CDN, cdn.statcdn.com, and that image is
    // fetched (see `image` below): the worker builds its URL from the chart's
    // id, so nothing in the listing would ever say the CDN path had moved.
    //
    // Two clocks, as for apod. maxStaleSec catches the loud way (the listing
    // erroring while cached() serves last-good): a healthy answer is up to
    // CHART_TTL_S (1h) old by design, so the window is that plus the usual
    // STALE_MAX. The chart's date catches the quiet way: a listing that keeps
    // answering 200 with the same charts is re-stamped fresh on every refresh,
    // and only the newest chart's own date shows it froze.
    //
    // A third failure hides behind both: topics come from each chart's own
    // page, a second upstream the general list never needs. If Statista
    // refuses those pages, empties their industry list or renumbers it, the
    // general list stays perfectly healthy while every topic drifts onto old
    // charts and then onto the fallback. So at least one of the charts served
    // (the ten newest) must have earned a topic. Counted in charts, not days,
    // so a weekend or a holiday cannot trip it, and counted in topics, not
    // classifications, so a page that still answers but no longer says
    // anything useful is caught too. Around a tenth of charts sit in no topic
    // by nature (elections, say); ten in a row would be a first (the longest
    // run among 190 live charts on 2026-11-18 was three). Artificial
    // intelligence alone does not count: it is the one topic a chart can earn
    // from its tags, so it would survive a renumbering of the industries that
    // silenced the other fifteen. The one answer excused is a partial one: on
    // this key that only ever means the request found another already reading
    // the chart pages and answered without reading any itself, from the
    // listing or from the index as it stood (see loadIndex in chart.js); it
    // lives two minutes.
    //
    // The topic clock only sees the whole taxonomy going. One industry added
    // or renumbered takes one topic's charts and leaves the other fifteen
    // looking fine, so the route names every served chart whose industry path
    // it does not recognise (`unmapped`), and one is enough to fail: none of
    // 200 live charts had such a path when this was written, and the alert
    // carries the ids, which is everything needed to map them.
    //
    // Each failure says what it found. This card has broken twice by Statista
    // changing something, and "unexpected shape/content" would send whoever is
    // paged back to the payload to learn which thing it was this time.
    name: 'chart',
    path: '/chart',
    maxStaleSec: CHART_TTL_S + STALE_MAX,
    ok: (j) => {
      const c = Array.isArray(j.charts) ? j.charts[0] : null;
      if (!c || typeof c.id !== 'string' || !/^\d+$/.test(c.id)) return 'no chart in the answer';
      if (typeof c.title !== 'string' || !c.title) return 'newest chart has no title';
      let u;
      try { u = new URL(c.url); } catch { return 'newest chart has no image url'; }
      if (u.protocol !== 'https:' || u.hostname !== 'cdn.statcdn.com') return 'image is not https on cdn.statcdn.com';
      // A day of slack covers clock skew; further ahead is a mangled date that
      // would sort first in the index for good, as wrong as an old one.
      const age = Date.now() - Date.parse(c.date);
      if (!Number.isFinite(age) || age <= -86400 * 1000 || age >= CHART_DATE_MAX_MS) {
        return `newest chart is dated ${String(c.date).slice(0, 10) || 'nothing'}`;
      }
      // Every chart Statista lists carries its article (the shortest of 190 ran
      // to 196 characters), so ten charts without one is the field renamed,
      // which would leave the full-screen view with a picture and no words.
      if (!j.charts.some((x) => typeof x?.desc === 'string' && x.desc)) return 'no chart has a description';
      if (Array.isArray(j.unmapped) && j.unmapped.length) {
        const ids = [...new Set(j.unmapped.flatMap((x) => (Array.isArray(x?.industries) ? x.industries : [])).map(String))];
        return `unmapped industry ${ids.slice(0, 6).join(' ')} on chart ${String(j.unmapped[0]?.id)}`.slice(0, 80);
      }
      if (j.partial === true) return true;
      return j.charts.some((x) => Array.isArray(x?.topics) && x.topics.some((t) => t !== 'artificial intelligence'))
        || 'no topic on any chart served';
    },
    image: (j) => j.charts[0].url,
  },
  {
    // Substack. Added 2026-12 after two breaks nothing watched: the posts API
    // started wrapping its list as { posts: [...] }, which the mapper read as
    // no posts, and it started answering this worker's production identity with
    // 429. Settings told everyone their publication did not exist and the card
    // sat empty. The route now falls back to each publication's RSS feed, which
    // answered a preview of the worker but was never proven against
    // production's identity; this check is how that gets proven, or not.
    // One long-running, frequently posting publication (Astral Codex Ten) so a
    // quiet week cannot make it flap. Asserts what the card needs: a titled
    // newest post. A healthy answer is up to SUBSTACK_TTL_S (10 min) old, so the
    // age window is that plus the usual STALE_MAX, as for apod and chart.
    name: 'substack',
    path: '/posts/substack?pub=astralcodexten',
    maxStaleSec: SUBSTACK_TTL_S + STALE_MAX,
    ok: (j) => Array.isArray(j.posts) && j.posts.length > 0
      && typeof j.posts[0]?.title === 'string' && j.posts[0].title.length > 0,
  },
  {
    // Formula 1 (Jolpica). Added when Jolpica began refusing the browser agent
    // the route sent (2026-12-17): the card answered 502 on every board and
    // nothing paged, because nothing watched it. The card's backbone is the
    // championship, so the drivers' table must have a named leader. `next` is
    // allowed to be null (off season it is, with the final standings still
    // served), and from January to March a new season can have a calendar and
    // no table yet, so then a next race will do instead.
    name: 'f1',
    path: '/f1',
    maxStaleSec: F1_TTL_S + STALE_MAX,
    ok: (j, { now = Date.now() } = {}) => {
      const leader = Array.isArray(j.drivers) ? j.drivers[0] : null;
      if (typeof leader?.name === 'string' && leader.name) return true;
      if (new Date(now).getUTCMonth() <= 2 && typeof j.next?.name === 'string' && j.next.name) return true;
      return 'no championship leader';
    },
  },
  {
    // TfL line status, all 19 lines in one fleet-wide digest. A line whose
    // status TfL stopped describing reads 'Unknown' (mapTfl), so a table of
    // nothing but Unknown is the feed reshaped, not a quiet day.
    name: 'tfl',
    path: '/tfl/status',
    maxStaleSec: TFL_TTL_S + STALE_MAX,
    ok: (j) => {
      if (!Array.isArray(j.lines) || !j.lines.length) return 'no lines';
      if (!j.lines.every((l) => typeof l?.id === 'string' && l.id && typeof l.status === 'string' && l.status)) return 'a line lost its id or status';
      return j.lines.some((l) => l.status !== 'Unknown') || 'every line Unknown';
    },
  },
  {
    // Citi Bike (GBFS). One large, long-standing Chelsea station (W 21 St &
    // 6 Ave, from the bundled data/citibike-stations.json) must come back: the
    // route drops an id the feed no longer lists, so an empty list is the feed
    // reshaped or the ids renumbered, which would empty every card.
    name: 'citibike',
    path: '/citibike/status?ids=66dc120f-0aca-11e7-82f6-3863bb44ef7c',
    maxStaleSec: CITIBIKE_TTL_S + STALE_MAX,
    ok: (j) => (Array.isArray(j.stations) && j.stations.some((s) => s?.id === '66dc120f-0aca-11e7-82f6-3863bb44ef7c'))
      || 'station missing from the feed',
  },
  {
    // MTA Bus Time, one leg from the bundled data/express-bus.json (the X27 at
    // its Shore Rd/4 Av stop). Express buses do not run all night, so an empty
    // arrivals list is normal and only the shape is asserted. A worker without
    // MTA_BUS_KEY answers 503 bus_not_configured, which probe() scores as a skip.
    name: 'bus',
    path: '/bus/stops?legs=308640:MTA%20NYCT_X27',
    maxStaleSec: BUS_TTL_S + STALE_MAX,
    ok: (j) => Array.isArray(j.stops) && j.stops.length === 1 && Array.isArray(j.stops[0]?.arrivals),
  },
  {
    // Golf (ESPN's PGA scoreboard). Shape only: between tournaments and out of
    // season there is no field, and the card says so. ESPN itself is watched
    // by the espn check; this one catches the mapper or the route breaking.
    name: 'golf',
    path: '/golf',
    maxStaleSec: SCORES_TTL_S + STALE_MAX,
    ok: (j) => typeof j.state === 'string' && Array.isArray(j.players),
  },
  {
    // Tennis (ESPN's ATP and WTA scoreboards). Shape only, as for golf: the
    // seasons end, and an empty draw is then correct.
    name: 'tennis',
    path: '/tennis',
    maxStaleSec: SCORES_TTL_S + STALE_MAX,
    ok: (j) => Array.isArray(j.rows),
  },
  {
    // News, through NPR's feed: the route hands the RSS text to the board, so
    // what can rot is the feed answering 200 with something that is not one
    // (a consent page, an empty channel). At least one titled <item> is the
    // card's whole contract. Stands in for the other feeds, which share the route.
    name: 'news',
    path: '/news/npr',
    maxStaleSec: NEWS_TTL_S + STALE_MAX,
    ok: (j) => (typeof j.xml === 'string' && /<item[\s>][\s\S]*?<title>[\s\S]*?<\/item>/i.test(j.xml)) || 'no titled <item> in the feed',
  },
  {
    // The setup-code service is the one dependency with no route worth probing:
    // a broken namespace, an exhausted quota or a KV outage stays invisible
    // until somebody is standing at a board typing a code that will never work.
    // So this check is a canary rather than an HTTP probe, and it appears in
    // EVERY report under the one name in both of its modes (see codeCanary), so
    // alertPlan treats it as a single concept and pages once.
    name: 'code',
    canary: codeCanary,
  },
];

// Can never collide with a real setup code: real keys are `code:` plus six
// characters of CODE_ALPHABET, which drops I, L, O and U, and HEALTH has an L.
const CANARY_KEY = 'code:HEALTH';

// Two modes on purpose, and the split is load-bearing. /health is public and
// unauthenticated (an external uptime pinger may poll it as fast as it likes),
// while KV writes are capped at 1000/day, and spending that cap is not
// hypothetical here: board polling once drained it through the shared CODES
// namespace and broke setup-code minting outright (see postCode in index.js).
// A write canary reachable from a public URL could spend the budget and cause
// the very outage it exists to watch for. Hence:
//   read mode (the default, used by the /health route): one KV get, zero
//     writes. A null answer is the SUCCESS case; it proves the binding exists,
//     the namespace answered, and the read quota is alive, which is everything
//     obtainable without spending a write.
//   write-cycle mode (cron only): the whole user path, mint then redeem,
//     through the real routes. The cron fires 72 times a day and each cycle
//     costs 2 writes (the put plus the single-use delete) and 2 reads, so about
//     144 writes/day against the 1000 cap, leaving ample room for real pairing
//     volume.
async function codeCanary({ env, selfFetch, writeCycle, sleep: sleepImpl }) {
  if (writeCycle) return codeWriteCycle(selfFetch, sleepImpl);
  if (!env?.CODES) return { ok: false, detail: 'CODES binding missing' };
  await env.CODES.get(CANARY_KEY); // null is healthy: the read itself is the test
  return { ok: true, detail: 'ok (read)' };
}

// Mint and redeem through the REAL route handlers (selfFetch, in-process). Each
// failure names the half that broke, because a dead mint and a dead redemption
// send an operator to different places.
//
// A 429 buys ONE retry, and that exception is the lesson of 2026-08-21. Cron
// delivery is at-least-once, so a run can double-fire; both twins mint through
// POST /code, and an in-process synthetic request carries no CF-Connecting-IP,
// so both land in the same 'anon' bucket of the route's 10 s per-IP throttle and
// the second is rejected by the first. That paged as an outage while the code
// service was perfectly healthy. So one 429 waits out the window and mints
// again, and the detail says it did — a pattern that recurs stays legible in the
// reports instead of hiding behind a plain 'ok'. Only 429 gets this: a 500, a
// 503 or a timeout is a real outage signal and stays an immediate failure.
const THROTTLE_RETRY_MS = 11000; // just past the route's 10 s window (see postCode)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function codeWriteCycle(selfFetch, sleepImpl = sleep) {
  const cfg = JSON.stringify({ canary: true });
  const mintOnce = () => selfFetch('/code', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cfg }),
  });
  let mint = await mintOnce();
  let retried = false;
  if (mint.status === 429) {
    await sleepImpl(THROTTLE_RETRY_MS);
    mint = await mintOnce();
    retried = true;
  }
  if (!mint.ok) return { ok: false, detail: `mint HTTP ${mint.status}` };
  const code = (await mint.json())?.code;
  if (typeof code !== 'string' || !code) return { ok: false, detail: 'mint returned no code' };
  const redeem = await selfFetch(`/code/${code}`);
  if (!redeem.ok) return { ok: false, detail: `redeem HTTP ${redeem.status}` };
  if ((await redeem.json())?.cfg !== cfg) return { ok: false, detail: 'cfg mismatch' };
  return { ok: true, detail: retried ? 'ok (mint+redeem, after throttle retry)' : 'ok (mint+redeem)' };
}

// Age of a payload in seconds. Every one of our own routes answers through
// cached(), which stamps updatedAt as epoch seconds on the way out, so on a
// `path` check this is never legitimately null (see probe). null when
// absent/unparseable.
function ageSeconds(updatedAt, nowMs = Date.now()) {
  const n = Number(updatedAt);
  if (!Number.isFinite(n)) return null;
  return Math.floor(nowMs / 1000) - n;
}

// Rejects with a TimeoutError if p doesn't settle in ms; clears the timer on
// settle so it never dangles (matters for the in-process self checks, which
// have no fetch AbortSignal of their own).
function withTimeout(p, ms) {
  let t;
  const timer = new Promise((_, rej) => {
    t = setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms);
  });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

// null when the URL answers as an image, the reason when it does not. Only the
// status and the type are read: the body is dropped unread, so the check costs
// one request and no megabyte. A 200 that is not an image is the case a status
// alone would miss (a CDN's "not found" page, a consent wall).
async function imageFault(url, extFetch) {
  try {
    const res = await extFetch(url, { headers: IMAGE_HEADERS, signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    const type = String(res.headers?.get('content-type') ?? '').split(';')[0].trim();
    await res.body?.cancel().catch(() => {});
    if (!res.ok) return `image HTTP ${res.status}`;
    if (!/^image\//i.test(type)) return `image answered as ${type || 'no content type'}`.slice(0, 80);
    return null;
  } catch (err) {
    return err?.name === 'TimeoutError' ? 'image timeout' : `image ${String(err?.message ?? err)}`.slice(0, 80);
  }
}

async function probe(check, selfFetch, extFetch, ctx = {}) {
  try {
    // A canary reports {ok, detail} from its own logic rather than from a
    // response body, and inherits the same timeout discipline as the two HTTP
    // kinds: a KV read that never settles must not hang the whole report.
    // The write-cycle canary may sleep out the /code throttle window and mint
    // once more (see codeWriteCycle), so it gets that window as headroom on top
    // of the flat 13 s every other probe lives by — otherwise the very retry
    // that proves the service healthy would be cut off and reported a timeout.
    if (check.canary) {
      const budget = 13000 + (ctx.writeCycle ? THROTTLE_RETRY_MS : 0);
      return { name: check.name, ...(await withTimeout(check.canary(ctx), budget)) };
    }
    const res = check.path
      ? await withTimeout(selfFetch(check.path), check.timeoutMs ?? 13000)
      : await extFetch(check.url, { signal: AbortSignal.timeout(12000), headers: { 'cache-control': 'no-cache' } });
    if (!res.ok) {
      // An optional route the operator chose not to configure (NJT without
      // creds, bus without a key) returns 503 {error:'..._not_configured'} —
      // a choice, not an outage. Skip it rather than page forever.
      if (res.status === 503) {
        const b = await res.text().catch(() => '');
        if (/_not_configured/.test(b)) return { name: check.name, ok: true, detail: 'not configured (skipped)' };
      }
      return { name: check.name, ok: false, detail: `HTTP ${res.status}` };
    }
    const body = await res.text();
    let json;
    try { json = JSON.parse(body); } catch { return { name: check.name, ok: false, detail: 'unparseable response' }; }
    const now = ctx.now ? ctx.now() : Date.now();
    const verdict = check.ok(json, { now, headers: res.headers });
    if (typeof verdict === 'string' || !verdict) {
      return { name: check.name, ok: false, detail: verdict || 'unexpected shape/content' };
    }
    const age = ageSeconds(json.updatedAt, now);
    // A body from one of OUR routes without a readable updatedAt is a broken
    // route, not a shrug. The old code let it pass: age came back null, the
    // staleness test below skipped on null, and the check reported ok. That
    // exempted precisely the feed that had stopped telling the truth about
    // itself from the one test built to catch it. External checks (`url`) are
    // third-party JSON that never agreed to carry a stamp, so they are judged by
    // their own validator alone.
    // The one exemption is a check that says `envelope: false`: a route that
    // answers a card's own view-model and never a last-good copy (the rail
    // departure routes), whose freshness its validator reads instead.
    if (check.path && age === null && check.envelope !== false) {
      return { name: check.name, ok: false, detail: 'no updatedAt (unstamped payload)' };
    }
    // Age first, independent of the stale flag. A frozen upstream that keeps
    // answering 200 reports stale:false but an ever-older updatedAt (the ferry
    // feed keeps the upstream feed clock, and until it learned to flag a stopped
    // clock it cleared stale on every live response); nesting this test inside
    // the stale branch let that sail through
    // forever. Past maxStaleSec the data is misleading whether or not the worker
    // itself flagged the cache stale, so FAIL either way.
    if (check.maxStaleSec && age !== null && age > check.maxStaleSec) {
      const mins = Math.round(age / 60);
      return { name: check.name, ok: false, detail: `stale ${mins} min old`, stale: json.stale === true, ageSec: age };
    }
    // The payload is sound; now the picture it points at. After the age test on
    // purpose: an answer already past its window fails on that, the image in a
    // payload that old is not worth a request.
    if (check.image) {
      const fault = await imageFault(check.image(json), extFetch);
      if (fault) return { name: check.name, ok: false, detail: fault };
    }
    // stale=true within the age budget is a tolerable blip: the worker served
    // last-good cache because the upstream refresh failed, but the data is recent
    // enough to still trust. Report it descriptively, ok.
    if (json.stale === true) {
      const mins = age === null ? null : Math.round(age / 60);
      return { name: check.name, ok: true, detail: mins === null ? 'ok (stale cache)' : `ok (stale ${mins} min)`, stale: true, ageSec: age };
    }
    return { name: check.name, ok: true, detail: 'ok', stale: false };
  } catch (err) {
    const detail = err?.name === 'TimeoutError' ? 'timeout' : String(err?.message ?? err).slice(0, 80);
    return { name: check.name, ok: false, detail };
  }
}

// Runs every check concurrently. selfFetch(path, init?)→Response dispatches the
// worker's own routes in-process; extFetch defaults to global fetch (injectable
// for tests). opts.writeCycle opts the code canary into its full mint-and-redeem
// path: the cron passes it, the public /health route must not (see codeCanary).
// opts.sleep replaces the canary's throttle-retry wait, so a test can exercise
// that path without spending 11 real seconds; opts.now (() => epoch ms) is the
// clock the validators and the age test read, so a test can stand at 03:00 or
// noon in New York. Production passes neither.
export async function runHealthChecks(env, selfFetch, extFetch = fetch, opts = {}) {
  const ctx = { env, selfFetch, writeCycle: opts.writeCycle === true, sleep: opts.sleep ?? sleep, now: opts.now ?? Date.now };
  const results = await Promise.all(CHECKS.map((c) => probe(c, selfFetch, extFetch, ctx)));
  return { ok: results.every((r) => r.ok), at: new Date().toISOString(), results };
}

// How far apart two failed runs must be for the second to confirm the first.
// Cron delivery is at-least-once, so a run can fire twice within seconds, and a
// twin saying the same thing is not a second look. Half the cron's 20 minutes.
const CONFIRM_AFTER_MS = 10 * 60 * 1000;

// Decides whether to alert this run, given what the last run left behind:
//   failing: the checks an operator has been told are down.
//   pending: { name: epoch ms } of checks that have failed but not been told,
//            and when each was first seen failing.
// A check pages on its SECOND failed run in a row, and not before. These are
// free upstreams reached by a single request, and in the month to 2026-12-22
// nearly every page was one lost request that had cleared by the next run,
// which taught nobody anything but to ignore the channel. The price is hearing
// of a real outage 20 minutes later. A failure that clears unconfirmed is never
// mentioned, and nor is its recovery.
// Beyond that only a CHANGE pages, so an ongoing outage (e.g. NJT's token cap
// all afternoon) stays silent after its first alert. A recovery pages at once.
// `confirm: false` pages on the first failure: for a caller that cannot
// remember one, where waiting for a second would mean waiting for ever.
export function alertPlan(report, prev = {}, { confirm = true } = {}) {
  const told = prev.failing ?? [];
  const seen = prev.pending ?? {};
  const now = Date.parse(report.at);
  const down = report.results.filter((r) => !r.ok);
  const failing = down.filter((r) => told.includes(r.name) || !confirm || now - seen[r.name] >= CONFIRM_AFTER_MS);
  const names = failing.map((r) => r.name);
  const pending = Object.fromEntries(down.filter((r) => !failing.includes(r)).map((r) => [r.name, seen[r.name] ?? now]));
  const recovered = told.filter((n) => !down.some((r) => r.name === n));
  if (!recovered.length && names.every((n) => told.includes(n))) return { changed: false, failing: names, pending, text: null };
  const waiting = Object.keys(pending);
  let text;
  if (failing.length) {
    text = `🔴 idlescreen health: ${failing.map((r) => `${r.name} (${r.detail})`).join(', ')}`;
    if (recovered.length) text += ` (recovered: ${recovered.join(', ')})`;
  } else if (waiting.length) {
    // Not "all clear" while something else has just failed for the first time.
    text = `✅ idlescreen health: recovered: ${recovered.join(', ')} (rechecking: ${waiting.join(', ')})`;
  } else {
    text = `✅ idlescreen health: all clear (recovered: ${recovered.join(', ')})`;
  }
  return { changed: true, failing: names, pending, text: `${text} — ${report.at}` };
}

// What to persist for the next run's comparison. An attempted page that was NOT
// delivered (Slack/ntfy blip) must hold the PREVIOUS told set, so the next run
// still sees a change and re-pages — otherwise a transient webhook outage
// silently swallows the only alert (at-least-once). A check that page would have
// announced goes back to pending with its first-seen time, already confirmed. A
// delivered page (or a run with nothing to send) advances to this run's state.
export function nextAlertState(plan, prev = {}, delivered) {
  if (!plan.text || delivered) return { failing: plan.failing, pending: plan.pending };
  const told = prev.failing ?? [];
  const untold = plan.failing.filter((n) => !told.includes(n) && prev.pending?.[n] !== undefined);
  return { failing: told, pending: { ...plan.pending, ...Object.fromEntries(untold.map((n) => [n, prev.pending[n]])) } };
}

// Dead-man's switch: the monitor cannot watch itself, so every completed
// scheduled run pings HEARTBEAT_URL (a healthchecks.io-style check that pages
// when pings STOP arriving). It fires whether or not dependencies are failing:
// the ping proves the cron RAN, dep health is the webhook's job. If the run
// throws before reaching this, no ping goes out and the external check pages —
// which is exactly the point. No-op until the secret is set, so it deploys
// ahead of the account setup. Returns whether a ping was delivered.
export async function heartbeat(env, fetchImpl = fetch) {
  const url = env?.HEARTBEAT_URL;
  if (!url) return false;
  try {
    const res = await fetchImpl(url, { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (!res.ok) console.error('[health] heartbeat non-2xx', res.status);
    return res.ok;
  } catch (err) {
    console.error('[health] heartbeat failed', err);
    return false;
  }
}

// Posts a prebuilt message to ALERT_WEBHOOK. Understands Slack incoming webhooks
// (JSON {text}) and ntfy.sh (plain body) by URL; no-ops with a log if the secret
// isn't set, so the monitor can deploy before the alert channel is wired.
// Returns true when the alert was DELIVERED (2xx) — or when there's no channel
// to deliver to, an unwired config state, not a transient failure worth
// retrying — and false when a wired channel rejected or errored, so the caller
// can hold its state and re-page next run (at-least-once) instead of advancing
// past an alert nobody received.
export async function notify(env, text, fetchImpl = fetch) {
  const url = env?.ALERT_WEBHOOK;
  if (!url) { console.error('[health]', text, '(ALERT_WEBHOOK not set)'); return true; }
  const ntfy = url.includes('ntfy.sh');
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: ntfy ? { Title: 'idlescreen health' } : { 'content-type': 'application/json' },
      body: ntfy ? text : JSON.stringify({ text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error('[health] alert POST non-2xx', res.status);
    return res.ok;
  } catch (err) {
    console.error('[health] alert POST failed', err);
    return false;
  }
}
