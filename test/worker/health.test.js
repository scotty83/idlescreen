import { describe, it, expect, vi } from 'vitest';
import { CHECKS, runHealthChecks, notify, alertPlan, nextAlertState, heartbeat } from '../../worker/src/health.js';
import { QUOTE_IDLE_MAX_S } from '../../worker/src/markets.js';
import { SPORTS_IDLE_MAX_S } from '../../worker/src/sports.js';
import { APOD_TTL_S } from '../../worker/src/apod.js';
import { CHART_TTL_S } from '../../worker/src/chart.js';
import { SUBSTACK_TTL_S } from '../../worker/src/posts.js';
import { F1_TTL_S } from '../../worker/src/f1.js';
import { TFL_TTL_S } from '../../worker/src/tfl.js';
import { CITIBIKE_TTL_S } from '../../worker/src/citibike.js';
import { BUS_TTL_S } from '../../worker/src/bus.js';
import { SCORES_TTL_S } from '../../worker/src/scores.js';
import { NEWS_TTL_S } from '../../worker/src/news.js';
import FORECAST from '../fixtures/open-meteo-full-nyc.json';

// Valid response bodies keyed by a unique substring of each check's URL, so a
// mock fetch can answer every probe with a shape its validator accepts. The
// worker's OWN routes (the `path` checks) all answer through cached(), which
// stamps the digest envelope on every payload, so their bodies carry it here
// too: a `path` body without updatedAt now fails its check on purpose.
const STAMP = () => ({ updatedAt: Math.floor(Date.now() / 1000), stale: false });
const ICLOUD_E = Math.floor(Date.now() / 1000) + 15 * 60; // the links' own expiry, as mapIcloudAlbum reads it
const OK_BODIES = {
  'version.json': { version: '2026.07.22-abc1234' },
  'changelog.json': [{ date: 'August 18', items: [{ lead: 'A new name', text: 'Now called unsleep.' }] }],
  '/markets': { ...STAMP(), indices: [{ symbol: '^DJI', price: 52376.73 }] },
  '/weather': { ...STAMP(), forecast: FORECAST, alerts: { features: [] } }, // a calm day
  '/air': { ...STAMP(), air: { current: { us_aqi: 52 } }, sun: { current: { uv_index: 0 }, daily: { sunrise: ['2026-12-21T07:16'] } } },
  'gdrive': { ...STAMP(), photos: [{ id: 'a', url: 'https://lh3.googleusercontent.com/drive-storage/FAKE1=s2048' }, { id: 'b', url: 'https://lh3.googleusercontent.com/drive-storage/FAKE2=s2048' }] },
  // Links fresh from Apple live twenty minutes; the route hands them out with ten or more left.
  '/icloud/album': { ...STAMP(), photos: [{ url: `https://cvws.icloud-content.com/S/x/1.JPG?o=a&e=${ICLOUD_E}&s=b`, w: 2049, h: 1537 }], expiresAt: ICLOUD_E },
  'amtrak': { ...STAMP(), station: 'New York Penn', departures: [] }, // empty at night is still healthy
  '/njt': { ...STAMP(), station: 'NY', trains: [{ time: 9999999999, dest: 'Trenton' }] }, // far-future = an upcoming departure exists
  '/services/status': { ...STAMP(), services: [{ id: 'm365', label: 'Microsoft 365', state: 'ok', note: 'All systems operational', incidents: [] }] },
  '/sports/team': { ...STAMP(), row: { lg: 'mlb', abbr: 'NYY', name: 'Yankees', record: '48-38', line: 'vs MIN · 7:05 PM' } },
  // Shapes captured live 2026-08-11. PATH keeps its station skeleton around the
  // clock even when a direction has no train in it; the alerts and ferry
  // digests are legitimately empty for hours at a time.
  '/path/realtime': {
    ...STAMP(),
    stations: {
      NWK: { ToNY: [{ t: 1754900000, headSign: 'World Trade Center', lineColors: ['D93A30'] }], ToNJ: [] },
      HAR: { ToNY: [], ToNJ: [{ t: 1754900200, headSign: 'Journal Square', lineColors: ['4D92FB'] }] },
    },
  },
  // The rail departure routes answer the card's own view-model, with no
  // envelope (see the lirr check): a live board carries no updatedAt.
  '/lirr/departures': {
    departures: [{ t: Math.floor(Date.now() / 1000) + 600, min: 10, dest: 'Babylon', destId: '27', origin: 'penn', branch: 'Babylon', routeId: '1', trainNum: '2702', track: '19' }],
    destName: 'Jamaica',
    alerts: [],
    alertsAt: Math.floor(Date.now() / 1000),
  },
  '/mnr/departures': { departures: [], destName: 'Harlem-125 St', alerts: [], alertsAt: Math.floor(Date.now() / 1000) }, // the overnight gap
  '/alerts/subway': { ...STAMP(), alerts: [{ routes: ['4', '5', '6'], stops: [], kind: 'service', header: 'Downtown 4 trains run express', body: 'Track work.' }] },
  // The joined digest (worker/src/ferry.js): one boat that still leaves
  // somewhere, so it passes at any hour the suite runs.
  '/ferry/departures': {
    ...STAMP(),
    trips: [{
      tripId: '184', live: true, route: { name: 'East River', color: '00839C' }, headsign: 'East 34th Street',
      stops: [{ stopId: '87', t: Math.floor(Date.now() / 1000) + 600 }, { stopId: '17', t: Math.floor(Date.now() / 1000) + 1800 }],
    }],
    landings: [{ id: '17', name: 'East 34th Street' }, { id: '87', name: 'Wall St/Pier 11' }],
    liveMatched: 22,
    liveTotal: 22,
    schedule: { version: '20261217', trips: 1460 },
  },
  // mapF1 off season, cut down: no next race, the final table.
  '/f1': { ...STAMP(), season: '2026', next: null, podium: null, drivers: [{ pos: 1, name: 'Antonelli', nat: 'Italian', cid: 'mercedes', pts: 410, wins: 7 }], teams: [{ pos: 1, cid: 'mercedes', name: 'Mercedes', pts: 700 }] },
  '/tfl/status': { ...STAMP(), lines: [
    { id: 'central', name: 'Central', mode: 'tube', ok: true, status: 'Good Service', reason: '' },
    { id: 'district', name: 'District', mode: 'tube', ok: false, status: 'Minor Delays', reason: 'Signal failure.' },
  ] },
  '/citibike/status': { ...STAMP(), stations: [{ id: '66dc120f-0aca-11e7-82f6-3863bb44ef7c', bikes: 7, ebikes: 2, docks: 30, ok: true }] },
  '/bus/stops': { ...STAMP(), stops: [{ id: '308640', name: 'SHORE RD/4 AV', arrivals: [], lineRef: 'MTA NYCT_X27' }] }, // empty at night
  '/golf': { ...STAMP(), name: null, state: 'none', round: null, players: [] }, // between tournaments
  '/tennis': { ...STAMP(), name: null, rows: [] }, // off season
  '/news/npr': { ...STAMP(), xml: '<?xml version="1.0"?><rss><channel><title>NPR</title><item><title>A story</title></item></channel></rss>' },
  // mapApod's output for the 2026-09-18 feed item, dated today so the photo's
  // own clock reads current.
  '/apod': {
    ...STAMP(),
    photo: {
      url: 'https://assets.science.nasa.gov/dynamicimage/assets/science/cds/apod/apod/2026/september/m33m14_rasa3NM.jpg?w=1280',
      title: 'Messier 33: The Triangulum Galaxy',
      explanation: 'The small, northern constellation Triangulum harbors this magnificent face-on spiral galaxy, Messier 33.',
      credit: 'George Chatzifrantzis',
      date: new Date().toISOString().slice(0, 10),
    },
  },
  // fetchChart's general list, cut to its newest entry and dated today.
  '/chart': {
    ...STAMP(),
    chart: null,
    charts: [{
      id: '35531',
      title: 'Where Americans Expect the Best Deals This Holiday Season',
      desc: 'This chart shows the share of U.S. respondents who expect the best deals on Black Friday.',
      date: new Date().toISOString().slice(0, 10),
      url: 'https://cdn.statcdn.com/Infographic/images/normal/35531.jpeg',
      link: 'https://www.statista.com/chart/35531/black-friday-product-categories-best-deals-expectations/',
      topics: ['consumer goods', 'retail'],
    }],
    topic: '',
    fallback: false,
  },
  // fetchSubstackPosts' digest for one Astral Codex Ten post.
  '/posts/substack': {
    ...STAMP(),
    posts: [{
      title: 'Highlights From The Comments On Prediction Markets',
      subtitle: '',
      url: 'https://www.astralcodexten.com/p/highlights-from-the-comments-on-prediction',
      t: Math.floor(Date.now() / 1000) - 86400,
    }],
  },
};
OK_BODIES['/chart'].chart = OK_BODIES['/chart'].charts[0];
const bodyFor = (url) => OK_BODIES[Object.keys(OK_BODIES).find((k) => url.includes(k))];

// The CODES binding the setup-code canary reads. A healthy namespace has
// nothing under code:HEALTH, so it answers null, and that null is the pass.
const okEnv = () => ({ CODES: { get: vi.fn(() => Promise.resolve(null)) } });

// Mock fetch. overrides maps a URL-substring to {status} or {body:'raw'} to
// force a specific failure for one check while the rest stay green.
function mockFetch(overrides = {}) {
  return vi.fn((url) => {
    const key = Object.keys(overrides).find((k) => url.includes(k));
    const o = overrides[key];
    if (o?.throw) return Promise.reject(Object.assign(new Error('boom'), { name: o.throw }));
    const status = o?.status ?? 200;
    const body = o && 'body' in o ? o.body : JSON.stringify(bodyFor(url));
    // The non-JSON answers a probe reads: the chart's and the albums' images, by type.
    const type = o?.type ?? (/cdn\.statcdn\.com|icloud-content\.com|googleusercontent\.com/.test(url) ? 'image/jpeg' : 'application/json');
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ 'content-type': type, ...o?.headers }),
      text: () => Promise.resolve(body),
    });
  });
}

describe('health CHECKS validators', () => {
  const byName = Object.fromEntries(CHECKS.map((c) => [c.name, c.ok]));

  it('every validator answers its healthy payload with true itself, since a string now means a reason', () => {
    for (const c of CHECKS.filter((x) => x.ok)) {
      const sample = bodyFor(c.path ?? c.url);
      expect(sample, c.name).toBeDefined();
      expect(c.ok(sample), c.name).toBe(true);
    }
  });

  it('site: needs a version string', () => {
    expect(byName.site({ version: '2026.07.22-abc' })).toBe(true);
    expect(byName.site({})).toBe(false);
    expect(byName.site({ version: '' })).toBe(false);
  });
  it('site-unsleep: the flagship name is watched, same bar as site', () => {
    const byName = Object.fromEntries(CHECKS.map((c) => [c.name, c.ok]));
    expect(byName['site-unsleep']({ version: '0415bfcbee63' })).toBe(true);
    expect(byName['site-unsleep']({})).toBe(false);
    const urls = Object.fromEntries(CHECKS.map((c) => [c.name, c.url]));
    expect(urls['site-unsleep']).toBe('https://unsleep.app/version.json');
  });

  it('site-idlescreen: the same version-string bar as site (same Pages project)', () => {
    // Byte-identical content by construction, so the validator is deliberately
    // identical too; the alias's DNS and custom-domain attachment are what this
    // check actually watches.
    expect(byName['site-idlescreen']({ version: '0415bfcbee63' })).toBe(true);
    expect(byName['site-idlescreen']({})).toBe(false);
    expect(byName['site-idlescreen']({ version: '' })).toBe(false);
  });
  it('markets: needs indices with a finite price', () => {
    expect(byName.markets({ indices: [{ price: 100 }] })).toBe(true);
    expect(byName.markets({ indices: [] })).toBe(false);
    expect(byName.markets({ indices: [{ price: 'x' }] })).toBe(false);
    expect(byName.markets({})).toBe(false);
  });
  it('weather: needs a forecast the card can draw, and a warnings list even if empty', () => {
    const alerts = { features: [] };
    expect(byName.weather({ forecast: FORECAST, alerts })).toBe(true);
    // Each of these the card would throw on, or draw as a zero.
    for (const forecast of [
      undefined,
      { hourly: { temperature_2m: [1, 2] } },
      { ...FORECAST, hourly: { ...FORECAST.hourly, temperature_2m: [] } },
      { ...FORECAST, daily: { ...FORECAST.daily, sunset: undefined } },
      { ...FORECAST, current: { ...FORECAST.current, temperature_2m: null } },
    ]) expect(byName.weather({ forecast, alerts })).toBe('no forecast in the answer');
    expect(byName.weather({ forecast: FORECAST, alerts: null })).toBe('Weather Service warnings not to be had');
  });
  it('weather and air: a last good copy with no date of its own is not given an age', () => {
    for (const updatedAt of [null, undefined]) {
      for (const name of ['weather', 'air']) expect(byName[name]({ stale: true, updatedAt })).toBe('Open-Meteo not answering, last good copy');
    }
  });
  it('icloud: photos on Apple\'s host whose links name an expiry with a real margin left', () => {
    const now = 1_800_000_000_000;
    const live = { photos: [{ url: `https://cvws.icloud-content.com/S/x/1.JPG?e=${now / 1000 + 12 * 60}` }], expiresAt: now / 1000 + 12 * 60 };
    const at = { now };
    expect(byName.icloud(live, at)).toBe(true);
    expect(byName.icloud({ ...live, photos: [] }, at)).toBe('no photos in the album');
    expect(byName.icloud({ expiresAt: live.expiresAt }, at)).toBe('no photos in the album');
    expect(byName.icloud({ ...live, photos: [{}] }, at)).toBe('first photo has no url');
    expect(byName.icloud({ ...live, photos: [{ url: 'https://example.com/1.jpg' }] }, at)).toBe('photo is not https on icloud-content.com');
    expect(byName.icloud({ photos: live.photos }, at)).toBe('links name no expiry'); // Apple renamed the parameter
    expect(byName.icloud({ ...live, expiresAt: now / 1000 + 5 * 60 }, at)).toBe(true);
    expect(byName.icloud({ ...live, expiresAt: now / 1000 + 4 * 60 }, at)).toBe('links expire in 4 min');
    // The fault this check exists for: an answer still handed out after its links died.
    expect(byName.icloud({ ...live, expiresAt: now / 1000 - 9 * 60 }, at)).toBe('links expire in -9 min');
  });

  it('gdrive: photos whose first link is https on Google\'s image host', () => {
    const live = OK_BODIES.gdrive;
    expect(byName.gdrive(live)).toBe(true);
    expect(byName.gdrive({ ...live, photos: [] })).toBe('no photos in the folder');
    expect(byName.gdrive({})).toBe('no photos in the folder');
    expect(byName.gdrive({ ...live, photos: [{}] })).toBe('first photo has no url');
    expect(byName.gdrive({ ...live, photos: [{ url: 'http://lh3.googleusercontent.com/x=s2048' }] })).toBe('photo is not https on googleusercontent.com');
    expect(byName.gdrive({ ...live, photos: [{ url: 'https://drive.google.com/thumbnail?id=x' }] })).toBe('photo is not https on googleusercontent.com');
  });
  it('amtrak: shape-only (departures may be empty)', () => {
    expect(byName.amtrak({ station: 'NYP', departures: [] })).toBe(true);
    expect(byName.amtrak({ station: 'NYP' })).toBe(false);
    expect(byName.amtrak({ departures: [] })).toBe(false);
  });
  it('m365: an unknown status row is the failure worth paging for', () => {
    // The row read "Status unavailable" for weeks after Microsoft retired its
    // old endpoint, and nothing noticed — because the route kept answering 200.
    const row = (state) => ({ services: [{ id: 'm365', state }] });
    expect(byName.m365(row('ok'))).toBe(true);
    expect(byName.m365(row('minor'))).toBe(true); // a real outage is a working check
    expect(byName.m365(row('major'))).toBe(true);
    expect(byName.m365(row('unknown'))).toBe(false); // the endpoint rotted
    expect(byName.m365({ services: [] })).toBe(false);
    expect(byName.m365({})).toBe(false);
    expect(byName.m365({ services: [{ id: 'slack', state: 'ok' }] })).toBe(false); // wrong service
  });
  it('espn: needs a real team row, since one upstream feeds three cards', () => {
    // My Teams, Golf and Tennis all read site.api.espn.com. ESPN's edge began
    // refusing the board's requests on 2026-08-05 and all three sat on old data
    // for days with nothing paging, so this asserts the row's CONTENT: a 200
    // carrying a row that lost its team is exactly the failure worth paging for.
    expect(byName.espn({ row: { abbr: 'NYY', name: 'Yankees' } })).toBe(true);
    expect(byName.espn({ row: { abbr: '' } })).toBe(false); // shape kept, team lost
    expect(byName.espn({ row: {} })).toBe(false);
    expect(byName.espn({ row: null })).toBe(false); // mapTeamSummary returns null on an unusable payload
    expect(byName.espn({})).toBe(false);
  });
  it('njt: healthy only with an upcoming departure (static daily schedule)', () => {
    const now = Date.now() / 1000;
    expect(byName.njt({ station: 'NY', trains: [{ time: now + 600 }] })).toBe(true);
    expect(byName.njt({ station: 'NY', trains: [{ time: now - 600 }] })).toBe(false); // all past = prior day
    expect(byName.njt({ station: 'NY', trains: [] })).toBe(false);
    expect(byName.njt({ trains: [{ time: now + 600 }] })).toBe(false); // no station
  });
  it('path: needs the station skeleton, not a train (PATH runs 24/7)', () => {
    const live = OK_BODIES['/path/realtime'];
    expect(byName.path(live)).toBe(true);
    // Between trains every array empties; the skeleton is what must survive.
    expect(byName.path({ stations: { NWK: { ToNY: [], ToNJ: [] } } })).toBe(true);
    expect(byName.path({ stations: {} })).toBe(false); // no stations = the feed reshaped
    expect(byName.path({ stations: { NWK: { ToNY: [] } } })).toBe(false); // lost a direction
    expect(byName.path({ stations: [] })).toBe(false); // an array is not the station map
    expect(byName.path({ stations: null })).toBe(false);
    expect(byName.path({})).toBe(false);
  });
  it('subway: shape-only, because a day with no alerts is good news', () => {
    const live = OK_BODIES['/alerts/subway'];
    expect(byName.subway(live)).toBe(true);
    expect(byName.subway({ alerts: [] })).toBe(true); // quiet day, not an outage
    expect(byName.subway({ alerts: [{ routes: ['A'] }] })).toBe(false); // row lost its header
    expect(byName.subway({ alerts: [{ header: 42 }] })).toBe(false);
    expect(byName.subway({ alerts: {} })).toBe(false);
    expect(byName.subway({})).toBe(false);
  });

  it('subway: a feed nobody has edited for a day is frozen, however fresh its fetch', () => {
    const now = Date.parse('2026-12-22T18:00:00Z');
    const at = (h) => byName.subway({ ...OK_BODIES['/alerts/subway'], editedAt: now / 1000 - h * 3600 }, { now });
    expect(at(0)).toBe(true);
    expect(at(23.9)).toBe(true);
    expect(at(25)).toBe('alerts feed unchanged for 25 h');
    // No readable clock is not a frozen one.
    for (const editedAt of [null, undefined]) expect(byName.subway({ alerts: [], editedAt }, { now })).toBe(true);
  });
  it('lirr and mnr: departures with a time and a destination, none being fine, and a wedged feed a failure', () => {
    const now = 1_800_000_000_000;
    for (const name of ['lirr', 'mnr']) {
      const ok = (body) => byName[name](body, { now });
      const live = { ...OK_BODIES[`/${name}/departures`], alertsAt: now / 1000 - 60 };
      expect(ok(live), name).toBe(true);
      expect(ok({ ...live, departures: [] }), name).toBe(true); // overnight
      expect(ok({}), name).toBe(false);
      expect(ok({ departures: {} }), name).toBe(false);
      expect(ok({ departures: [{ dest: 'Babylon' }] }), name).toBe('a departure lost its time or destination');
      expect(ok({ departures: [{ t: 1, dest: null }] }), name).toBe('a departure lost its time or destination');
      expect(ok({ departures: [null] }), name).toBe('a departure lost its time or destination');
      expect(ok({ departures: [{ t: 1, dest: '' }] }), name).toBe('a departure lost its time or destination');
      expect(ok({ departures: [{ t: 1, dest: '  ' }] }), name).toBe('a departure lost its time or destination');
      expect(ok({ departures: [], stale: true, updatedAt: now / 1000 - 40 * 60 }), name).toBe('feed clock stopped 40 min ago');
      expect(ok({ departures: [], stale: true }), name).toBe('feed clock stopped');
    }
    // One busy pair each, from the bundled station lists: Penn to Jamaica,
    // Grand Central to Harlem-125 St, with the banner half asked for too.
    const paths = Object.fromEntries(CHECKS.map((c) => [c.name, c.path]));
    expect(paths.lirr).toBe('/lirr/departures?origin=penn&dest=102&alerts=1');
    expect(paths.mnr).toBe('/mnr/departures?dest=4&alerts=1');
  });
  it('lirr and mnr: an input the route is covering for is a failure with its reason', () => {
    const now = 1_800_000_000_000;
    const says = (failed) => ({ now, headers: new Headers(failed ? { 'X-Rail-Failed': failed } : {}) });
    const live = { ...OK_BODIES['/lirr/departures'], alertsAt: now / 1000 - 60 };
    expect(byName.lirr(live, says())).toBe(true);
    // The board is covered, but the MTA feed is down: by a stopped clock, or
    // because it could not be had.
    expect(byName.lirr({ ...live, viaTraintime: true }, says())).toBe('MTA feed clock stopped, TrainTime is covering');
    expect(byName.lirr({ ...live, viaTraintime: true }, says('feed'))).toBe('MTA feed failed, TrainTime is covering');
    // The board without TrainTime is a plausible one; only the header says.
    expect(byName.lirr(live, says('traintime'))).toBe('TrainTime failed: no tracks and no fallback');
    for (const name of ['lirr', 'mnr']) {
      const ok = (body) => byName[name](body, says());
      const { alertsAt, ...gone } = live;
      expect(ok({ ...live, alerts: [] }), name).toBe(true); // a day with no alerts
      expect(ok({ ...gone, alerts: [] }), name).toBe('no alerts digest');
      // cached() hands a last-good digest out for a day.
      expect(ok({ ...live, alertsAt: now / 1000 - 3600 }), name).toBe(true);
      expect(ok({ ...live, alertsAt: now / 1000 - 90 * 60 }), name).toBe('alerts digest 90 min old');
    }
  });
  it('ferry: landings, a schedule, live boats found in it, and a departure in service hours', () => {
    const live = OK_BODIES['/ferry/departures'];
    // 13:00 and 03:00 on 2026-12-17 in New York.
    const noon = Date.UTC(2026, 11, 17, 18) ;
    const night = Date.UTC(2026, 11, 17, 8);
    const ok = (body, now) => byName.ferry(body, { now });
    const leaving = (now) => [{ tripId: '1', stops: [{ stopId: '87', t: now / 1000 + 600 }, { stopId: '17', t: now / 1000 + 1800 }] }];
    expect(ok({ ...live, trips: leaving(noon) }, noon)).toBe(true);
    expect(ok({ ...live, trips: {} }, noon)).toBe(false);
    expect(ok({}, noon)).toBe(false);
    expect(ok({ ...live, landings: [] }, noon)).toBe('no landings');
    expect(ok({ ...live, landings: undefined }, noon)).toBe('no landings');
    expect(ok({ ...live, schedule: { version: 'x', trips: 0 } }, noon)).toBe('no schedule');
    expect(ok({ ...live, schedule: undefined }, noon)).toBe('no schedule');
    // Three or more boats live and none of them in the schedule: the ids moved.
    expect(ok({ ...live, trips: leaving(noon), liveTotal: 3, liveMatched: 0 }, noon)).toBe('live feed matches nothing in the schedule');
    expect(ok({ ...live, trips: leaving(noon), liveTotal: 2, liveMatched: 0 }, noon)).toBe(true); // two strays is noise
    // In service hours some trip must still leave somewhere.
    expect(ok({ ...live, trips: [] }, noon)).toBe('no departures in service hours');
    const arrivalsOnly = [{ tripId: '1', stops: [{ stopId: '87', t: noon / 1000 - 600 }, { stopId: '17', t: noon / 1000 + 600 }] }];
    expect(ok({ ...live, trips: arrivalsOnly }, noon)).toBe('no departures in service hours'); // only the last call is ahead
    expect(ok({ ...live, trips: [] }, Date.UTC(2026, 11, 17, 12))).toBe('no departures in service hours'); // 07:00 sharp
    expect(ok({ ...live, trips: [] }, Date.UTC(2026, 11, 18, 0, 30))).toBe('no departures in service hours'); // 19:30 sharp
    // ...but an empty board is the truth when the feed lists no ferries
    // (service suspended), and out of hours it is just night.
    expect(ok({ ...live, trips: [], liveTotal: 0, liveMatched: 0 }, noon)).toBe(true);
    expect(ok({ ...live, trips: [] }, night)).toBe(true);
    expect(ok({ ...live, trips: [] }, Date.UTC(2026, 11, 18, 0, 31))).toBe(true); // 19:31
    // Daylight time: 07:30 EDT is 11:30 UTC.
    expect(ok({ ...live, trips: [] }, Date.UTC(2026, 6, 1, 11, 30))).toBe('no departures in service hours');
  });
  it('f1: a named championship leader, or early in a year a next race', () => {
    const live = OK_BODIES['/f1'];
    const dec = Date.UTC(2026, 11, 17);
    const feb = Date.UTC(2027, 1, 10);
    const ok = (body, now = dec) => byName.f1(body, { now });
    expect(ok(live)).toBe(true); // off season: next is null, the final table stands
    expect(ok({ ...live, drivers: [] })).toBe('no championship leader');
    expect(ok({ ...live, drivers: [{ pos: 1, name: '' }] })).toBe('no championship leader');
    expect(ok({})).toBe('no championship leader');
    // January to March: a new season with a calendar and no table yet.
    const opener = { next: { name: 'Australian Grand Prix', date: '2027-03-14' }, drivers: [] };
    expect(ok(opener, feb)).toBe(true);
    expect(ok({ next: null, drivers: [] }, feb)).toBe('no championship leader');
    expect(ok(opener, Date.UTC(2027, 3, 2))).toBe('no championship leader'); // April has a table
  });
  it('tfl: lines with ids and status text, not all Unknown', () => {
    const live = OK_BODIES['/tfl/status'];
    expect(byName.tfl(live)).toBe(true);
    expect(byName.tfl({ lines: [] })).toBe('no lines');
    expect(byName.tfl({})).toBe('no lines');
    expect(byName.tfl({ lines: [{ id: 'central', status: '' }] })).toBe('a line lost its id or status');
    expect(byName.tfl({ lines: [{ status: 'Good Service' }] })).toBe('a line lost its id or status');
    expect(byName.tfl({ lines: live.lines.map((l) => ({ ...l, status: 'Unknown' })) })).toBe('every line Unknown');
  });
  it('citibike: the watched station comes back in the list', () => {
    expect(byName.citibike(OK_BODIES['/citibike/status'])).toBe(true);
    expect(byName.citibike({ stations: [] })).toBe('station missing from the feed');
    expect(byName.citibike({ stations: [{ id: 'other' }] })).toBe('station missing from the feed');
    expect(byName.citibike({})).toBe('station missing from the feed');
    // The id is a real one from the bundled dataset, so the card can name it.
    const check = CHECKS.find((c) => c.name === 'citibike');
    expect(check.path).toBe('/citibike/status?ids=66dc120f-0aca-11e7-82f6-3863bb44ef7c');
  });
  it('bus: shape only, since express buses do not run all night', () => {
    expect(byName.bus(OK_BODIES['/bus/stops'])).toBe(true);
    expect(byName.bus({ stops: [{ id: '308640', arrivals: [{ route: 'X27' }] }] })).toBe(true);
    expect(byName.bus({ stops: [] })).toBe(false);
    expect(byName.bus({ stops: [{ id: '308640' }] })).toBe(false);
    expect(byName.bus({})).toBe(false);
  });
  it('golf and tennis: shape only, since seasons end', () => {
    expect(byName.golf(OK_BODIES['/golf'])).toBe(true);
    expect(byName.golf({ name: 'The Masters', state: 'in', players: [{ name: 'S. Scheffler' }] })).toBe(true);
    expect(byName.golf({ state: 'none' })).toBe(false);
    expect(byName.golf({ players: [] })).toBe(false);
    expect(byName.tennis(OK_BODIES['/tennis'])).toBe(true);
    expect(byName.tennis({ rows: {} })).toBe(false);
    expect(byName.tennis({})).toBe(false);
  });
  it('news: an RSS body with at least one item', () => {
    expect(byName.news(OK_BODIES['/news/npr'])).toBe(true);
    expect(byName.news({ xml: '<rss><channel><item>\n<title>x</title></item></channel></rss>' })).toBe(true);
    expect(byName.news({ xml: '<rss><channel><title>NPR</title></channel></rss>' })).toBe('no titled <item> in the feed');
    expect(byName.news({ xml: '<html>consent</html>' })).toBe('no titled <item> in the feed');
    expect(byName.news({ xml: '<rss><channel><item><description>x</description></item></channel></rss>' })).toBe('no titled <item> in the feed');
    expect(byName.news({})).toBe('no titled <item> in the feed');
  });
  it('every new route\'s age window is its cache life plus the usual hour', () => {
    const windows = Object.fromEntries(CHECKS.map((c) => [c.name, c.maxStaleSec]));
    expect(windows).toMatchObject({
      f1: F1_TTL_S + 3600, tfl: TFL_TTL_S + 3600, citibike: CITIBIKE_TTL_S + 3600, bus: BUS_TTL_S + 3600,
      golf: SCORES_TTL_S + 3600, tennis: SCORES_TTL_S + 3600, news: NEWS_TTL_S + 3600,
    });
    // iCloud's is its own: the links it serves are dead twenty minutes after
    // issue, so an answer older than fifteen is already as good as down.
    expect(windows.icloud).toBe(15 * 60);
  });
  it('apod: a titled, current https image on NASA\'s resizer host', () => {
    const live = OK_BODIES['/apod'];
    const photo = (over) => ({ photo: { ...live.photo, ...over } });
    const daysAgo = (n) => new Date(Date.now() - n * 86400 * 1000).toISOString().slice(0, 10);
    expect(byName.apod(live)).toBe(true);
    expect(byName.apod(photo({ url: live.photo.url.replace('.jpg', '.png') }))).toBe(true);
    expect(byName.apod({ photo: null })).toBe(false); // the feed yielded nothing usable
    expect(byName.apod({})).toBe(false);
    expect(byName.apod(photo({ title: '' }))).toBe(false);
    // The retired host, plain http, a page rather than an image, garbage.
    expect(byName.apod(photo({ url: 'https://apod.nasa.gov/apod/image/2607/M24_1088.jpg' }))).toBe(false);
    expect(byName.apod(photo({ url: live.photo.url.replace('https:', 'http:') }))).toBe(false);
    expect(byName.apod(photo({ url: 'https://assets.science.nasa.gov/image-article/apod-2026-september-18/' }))).toBe(false);
    expect(byName.apod(photo({ url: 'not a url' }))).toBe(false);
    // The photo's own clock: yesterday's (just after midnight Eastern) and a
    // late post pass; three missed posts in a row is a frozen feed.
    expect(byName.apod(photo({ date: daysAgo(1) }))).toBe(true);
    expect(byName.apod(photo({ date: daysAgo(3) }))).toBe(true);
    expect(byName.apod(photo({ date: daysAgo(5) }))).toBe(false);
    expect(byName.apod(photo({ date: daysAgo(-2) }))).toBe(false); // future: a frozen newest-pick
    expect(byName.apod(photo({ date: '2037-09-30' }))).toBe(false);
    expect(byName.apod(photo({ date: '' }))).toBe(false);
  });
  it('chart: a numbered, titled, current chart image on Statista\'s CDN', () => {
    const live = OK_BODIES['/chart'];
    const first = (over) => ({ charts: [{ ...live.charts[0], ...over }] });
    const daysAgo = (n) => new Date(Date.now() - n * 86400 * 1000).toISOString().slice(0, 10);
    expect(byName.chart(live)).toBe(true);
    expect(byName.chart({ charts: [] })).toBe('no chart in the answer'); // nothing to show
    expect(byName.chart({ chart: live.charts[0] })).toBe('no chart in the answer'); // the legacy field alone is not the contract
    expect(byName.chart({})).toBe('no chart in the answer');
    expect(byName.chart(first({ id: 35531 }))).toBe('no chart in the answer'); // a number, not the string id
    expect(byName.chart(first({ id: 'infographic-35531' }))).toBe('no chart in the answer');
    expect(byName.chart(first({ title: '' }))).toBe('newest chart has no title');
    // The image host: a move off Statista's CDN is the next redesign.
    expect(byName.chart(first({ url: live.charts[0].url.replace('https:', 'http:') }))).toBe('image is not https on cdn.statcdn.com');
    expect(byName.chart(first({ url: 'https://www.statista.com/graphic/1/35531/x.jpg' }))).toBe('image is not https on cdn.statcdn.com');
    expect(byName.chart(first({ url: 'not a url' }))).toBe('newest chart has no image url');
    // The chart's own clock: a long weekend passes, a frozen listing does not.
    expect(byName.chart(first({ date: daysAgo(4) }))).toBe(true);
    expect(byName.chart(first({ date: daysAgo(13) }))).toBe(true);
    expect(byName.chart(first({ date: daysAgo(15) }))).toBe(`newest chart is dated ${daysAgo(15)}`);
    expect(byName.chart(first({ date: daysAgo(-2) }))).toBe(`newest chart is dated ${daysAgo(-2)}`); // future: a mangled date
    expect(byName.chart(first({ date: '' }))).toBe('newest chart is dated nothing');
    // The topic clock: of the charts served, at least one has earned a topic.
    const bare = { ...live.charts[0], topics: [] };
    expect(byName.chart({ charts: [bare] })).toBe('no topic on any chart served'); // chart pages refused, or saying nothing
    expect(byName.chart({ charts: [{ ...bare, topics: undefined }] })).toBe('no topic on any chart served'); // an answer from before the field
    expect(byName.chart({ charts: [{ ...bare, topics: ['artificial intelligence'] }] })).toBe('no topic on any chart served'); // tags alone
    expect(byName.chart({ charts: [bare, bare, live.charts[0]] })).toBe(true); // any one of them will do
    expect(byName.chart({ charts: [bare], partial: true })).toBe(true); // a provisional answer is excused
    expect(byName.chart({ charts: [{ ...bare, date: daysAgo(15) }], partial: true })).toBe(`newest chart is dated ${daysAgo(15)}`); // but not from the other clocks
    // The article: every listed chart has one, so none on any is the field gone.
    expect(byName.chart({ charts: [{ ...live.charts[0], desc: '' }] })).toBe('no chart has a description');
    expect(byName.chart({ charts: [{ ...live.charts[0], desc: '' }, live.charts[0]] })).toBe(true);
    // An industry the topic rules have never heard of: one chart is enough, and
    // the reason carries the ids. A provisional answer is no excuse, the chart
    // was read.
    const strange = { ...live, unmapped: [{ id: '36801', industries: ['9001', '9002'] }, { id: '36802', industries: ['9001'] }] };
    expect(byName.chart(strange)).toBe('unmapped industry 9001 9002 on chart 36801');
    expect(byName.chart({ ...strange, partial: true })).toBe('unmapped industry 9001 9002 on chart 36801');
    expect(byName.chart({ ...live, unmapped: [] })).toBe(true);
  });
  it('substack: a titled newest post from a publication that always has one', () => {
    const live = OK_BODIES['/posts/substack'];
    expect(byName.substack(live)).toBe(true);
    expect(byName.substack({ ...live, posts: [] })).toBe(false); // the 2026-12 reshape read as exactly this
    expect(byName.substack({})).toBe(false);
    expect(byName.substack({ posts: [{ ...live.posts[0], title: '' }] })).toBe(false);
    expect(byName.substack({ posts: [null] })).toBe(false);
    const check = CHECKS.find((c) => c.name === 'substack');
    expect(check.path).toBe('/posts/substack?pub=astralcodexten');
    // A healthy answer lives the route's whole TTL, so the age window must
    // clear it with room for the cron's own lag, and still page within hours.
    expect(SUBSTACK_TTL_S * 1.5).toBeLessThan(check.maxStaleSec);
    expect(check.maxStaleSec).toBeLessThanOrEqual(2 * 3600);
  });
});

describe('front-door check (the separate origin nobody would notice broken)', () => {
  const byName = Object.fromEntries(CHECKS.map((c) => [c.name, c]));
  it('probes unsleep.io externally (url, not path) via its changelog', () => {
    expect(byName['frontdoor'].url).toContain('unsleep.io/data/changelog.json');
    expect(byName['frontdoor'].path).toBeUndefined();
  });
  it('never probes the worker\'s own custom domains: that check cannot exist', () => {
    // Proven live 2026-07-31 07:20Z (on the retired rvc.tech alias): the
    // worker fetching its OWN custom domain gets a Cloudflare 522 every run,
    // custom_domain binding or not, while the domain serves perfectly from
    // outside. A check that can only measure Cloudflare's own-alias
    // restriction is worse than no check, so none of api.roomboard.app,
    // api.unsleep.app or api.idlescreen.app may ever appear in CHECKS.
    expect(byName['backup-api']).toBeUndefined();
    expect(CHECKS.some((c) => (c.url || '').includes('api.roomboard.app'))).toBe(false);
    expect(CHECKS.some((c) => (c.url || '').includes('api.unsleep.app'))).toBe(false);
    expect(CHECKS.some((c) => (c.url || '').includes('api.idlescreen.app'))).toBe(false);
  });
  it('a broken front door fails its own check without touching the primary', async () => {
    const m = mockFetch({ 'unsleep.io': { throw: 'TypeError' } });
    const report = await runHealthChecks(okEnv(), m, m);
    expect(report.results.find((r) => r.name === 'frontdoor').ok).toBe(false);
    expect(report.results.find((r) => r.name === 'site').ok).toBe(true);
  });
});

describe('idlescreen aliases (same stacks, separately detachable names)', () => {
  // idlescreen.app and idlescreen.io went live 2026-08-20 as custom domains on
  // the very Pages projects that already serve unsleep.app and unsleep.io, so
  // their content is identical and only their attachment is their own. A Pages
  // detach or a DNS slip takes one name dark while every other check stays
  // green, which is the whole reason these two probes exist.
  const byName = Object.fromEntries(CHECKS.map((c) => [c.name, c]));
  const run = (overrides = {}) => {
    const m = mockFetch(overrides);
    return runHealthChecks(okEnv(), m, m);
  };
  const at = (report, name) => report.results.find((r) => r.name === name);
  it('icloud: fetches the first picture, and a dead link fails the check', async () => {
    const dead = await run({ 'icloud-content.com': { status: 401 } });
    expect(dead.results.find((r) => r.name === 'icloud')).toMatchObject({ ok: false, detail: 'image HTTP 401' });
    const old = await run({ '/icloud/album': { body: JSON.stringify({ ...OK_BODIES['/icloud/album'], updatedAt: Math.floor(Date.now() / 1000) - 16 * 60, stale: true }) } });
    expect(old.results.find((r) => r.name === 'icloud')).toMatchObject({ ok: false, detail: 'stale 16 min old' });
  });

  // The listing stayed green whatever happened to the pictures it named, so a
  // Drive folder of dead links would never have paged.
  it('gdrive: fetches the first picture, and a dead link fails the check', async () => {
    const m = mockFetch();
    await runHealthChecks(okEnv(), m, m);
    expect(m.mock.calls.filter(([url]) => url === OK_BODIES.gdrive.photos[0].url)).toHaveLength(1);
    const dead = await run({ 'googleusercontent.com': { status: 403 } });
    expect(dead.results.find((r) => r.name === 'gdrive')).toMatchObject({ ok: false, detail: 'image HTTP 403' });
    const page = await run({ 'googleusercontent.com': { type: 'text/html; charset=utf-8' } });
    expect(page.results.find((r) => r.name === 'gdrive')).toMatchObject({ ok: false, detail: 'image answered as text/html' });
  });


  it('probes both alias origins externally (url, not path)', () => {
    expect(byName['site-idlescreen'].url).toBe('https://idlescreen.app/version.json');
    expect(byName['site-idlescreen'].path).toBeUndefined();
    expect(byName['frontdoor-idlescreen'].url).toBe('https://idlescreen.io/data/changelog.json');
    expect(byName['frontdoor-idlescreen'].path).toBeUndefined();
  });

  it('all green in the healthy case', async () => {
    const report = await run();
    expect(at(report, 'site-idlescreen').ok).toBe(true);
    expect(at(report, 'frontdoor-idlescreen').ok).toBe(true);
  });

  it('a detached idlescreen.app fails alone, leaving the primary app green', async () => {
    // What a Pages custom-domain detach looks like from outside: the name stops
    // resolving/serving while roomboard.app keeps answering.
    const report = await run({ 'idlescreen.app': { throw: 'TypeError' } });
    expect(at(report, 'site-idlescreen')).toMatchObject({ ok: false });
    expect(at(report, 'site').ok).toBe(true);
    expect(at(report, 'frontdoor').ok).toBe(true);
    expect(report.ok).toBe(false);
  });

  it('a detached idlescreen.io fails alone, leaving the primary front door green', async () => {
    const report = await run({ 'idlescreen.io': { throw: 'TypeError' } });
    expect(at(report, 'frontdoor-idlescreen')).toMatchObject({ ok: false });
    expect(at(report, 'frontdoor').ok).toBe(true);
    expect(at(report, 'site-idlescreen').ok).toBe(true);
    expect(report.ok).toBe(false);
  });

  it('reports the HTTP status when an alias serves an error page', async () => {
    const report = await run({ 'idlescreen.app': { status: 404 } });
    expect(at(report, 'site-idlescreen')).toMatchObject({ ok: false, detail: 'HTTP 404' });
  });

  it('catches the 200-with-the-wrong-thing case on the front-door alias', async () => {
    // A DNS slip that lands the name on some other origin answers 200 with HTML
    // or an empty array; neither is the changelog.
    const empty = await run({ 'idlescreen.io': { body: JSON.stringify([]) } });
    expect(at(empty, 'frontdoor-idlescreen')).toMatchObject({ ok: false, detail: 'unexpected shape/content' });
    const html = await run({ 'idlescreen.io': { body: '<html>parked</html>' } });
    expect(at(html, 'frontdoor-idlescreen')).toMatchObject({ ok: false, detail: 'unparseable response' });
  });

  it('a timeout on an alias is named as one', async () => {
    const report = await run({ 'idlescreen.io': { throw: 'TimeoutError' } });
    expect(at(report, 'frontdoor-idlescreen')).toMatchObject({ ok: false, detail: 'timeout' });
  });

  it('breaking the primaries leaves the aliases green (the pairs are independent)', async () => {
    const report = await run({ 'roomboard.app': { throw: 'TypeError' }, 'unsleep.io': { throw: 'TypeError' } });
    expect(at(report, 'site').ok).toBe(false);
    expect(at(report, 'frontdoor').ok).toBe(false);
    expect(at(report, 'site-idlescreen').ok).toBe(true);
    expect(at(report, 'frontdoor-idlescreen').ok).toBe(true);
  });

  it('each alias pages under its own name, so an operator knows which is dark', () => {
    const plan = alertPlan(
      { at: '2026-08-21T00:00:00Z', results: [{ name: 'site-idlescreen', ok: false, detail: 'HTTP 404' }, { name: 'site', ok: true }] },
      { pending: { 'site-idlescreen': Date.parse('2026-08-20T23:40:00Z') } },
    );
    expect(plan.text).toContain('site-idlescreen (HTTP 404)');
    expect(plan.failing).toEqual(['site-idlescreen']);
  });
});

describe('heartbeat (cron dead-man switch)', () => {
  it('no-ops without HEARTBEAT_URL (nothing delivered)', async () => {
    const f = vi.fn();
    expect(await heartbeat({}, f)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it('pings the check URL and reports delivery', async () => {
    const f = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
    expect(await heartbeat({ HEARTBEAT_URL: 'https://hc-ping.com/uuid' }, f)).toBe(true);
    expect(f).toHaveBeenCalledOnce();
    expect(f.mock.calls[0][0]).toBe('https://hc-ping.com/uuid');
  });
  it('reports false on non-2xx and on network failure', async () => {
    const bad = vi.fn(() => Promise.resolve({ ok: false, status: 500 }));
    expect(await heartbeat({ HEARTBEAT_URL: 'https://hc-ping.com/uuid' }, bad)).toBe(false);
    const boom = vi.fn(() => Promise.reject(new Error('net')));
    expect(await heartbeat({ HEARTBEAT_URL: 'https://hc-ping.com/uuid' }, boom)).toBe(false);
  });
});

describe('runHealthChecks', () => {
  // One mock serves both the in-process self checks (called with a path) and the
  // external checks (called with a URL) — it matches by URL/path substring.
  const run = (overrides = {}) => {
    const m = mockFetch(overrides);
    return runHealthChecks(okEnv(), m, m);
  };

  it('reports ok when every endpoint is healthy', async () => {
    const report = await run();
    expect(report.ok).toBe(true);
    expect(report.results).toHaveLength(CHECKS.length);
    expect(report.results.every((r) => r.ok)).toBe(true);
  });
  it('carries all 30 checks, each under a distinct name', () => {
    // A hard count on purpose: toHaveLength(CHECKS.length) above is circular and
    // would happily pass with a check silently deleted. 13 → 16 on 2026-08-21
    // (site-unsleep and the two idlescreen aliases), 17 on 2026-09-30 (apod),
    // 18 on 2026-11-18 (chart), 19 on 2026-12-03 (substack), 26 on 2026-12-17
    // (f1, tfl, citibike, bus, golf, tennis, news), 27 on 2026-12-18 (icloud),
    // 29 on 2026-12-21 (lirr, mnr), then 30 the same day (air).
    expect(CHECKS).toHaveLength(30);
    expect(new Set(CHECKS.map((c) => c.name)).size).toBe(30);
  });
  it('validators read the injected clock, not the wall', async () => {
    // 03:00 in New York: an empty ferry board is night, not an outage. At noon
    // it is the outage this check exists for.
    const body = (now) => JSON.stringify({ ...OK_BODIES['/ferry/departures'], trips: [], updatedAt: Math.floor(now / 1000) - 60 });
    const at = async (now) => {
      const m = mockFetch({ '/ferry/departures': { body: body(now) } });
      return (await runHealthChecks(okEnv(), m, m, { now: () => now })).results.find((r) => r.name === 'ferry');
    };
    expect(await at(Date.UTC(2026, 11, 17, 8))).toMatchObject({ ok: true, detail: 'ok' });
    expect(await at(Date.UTC(2026, 11, 17, 17))).toMatchObject({ ok: false, detail: 'no departures in service hours' });
  });
  it('flags a non-200 with its status', async () => {
    const report = await run({ '/markets': { status: 503 } });
    expect(report.ok).toBe(false);
    const markets = report.results.find((r) => r.name === 'markets');
    expect(markets).toMatchObject({ ok: false, detail: 'HTTP 503' });
  });
  it('flags an unparseable body', async () => {
    const report = await run({ '/weather': { body: '<html>down</html>' } });
    expect(report.results.find((r) => r.name === 'weather')).toMatchObject({ ok: false, detail: 'unparseable response' });
  });
  it('flags a 200 with the wrong shape (the reshaped-JSON case)', async () => {
    const report = await run({ '/markets': { body: JSON.stringify({ indices: [] }) } });
    expect(report.results.find((r) => r.name === 'markets')).toMatchObject({ ok: false, detail: 'unexpected shape/content' });
  });
  // Boards ask Open-Meteo themselves when these routes cannot, so no card shows
  // the trouble: the check is the only place it can be seen.
  it.each([
    ['weather', '/weather', { stale: true, updatedAt: Math.floor(Date.now() / 1000) - 20 * 60 }, /^Open-Meteo not answering, last good copy 20 min old$/],
    ['weather', '/weather', { forecast: undefined }, /^no forecast in the answer$/],
    ['weather', '/weather', { forecast: { hourly: { temperature_2m: [] } } }, /^no forecast in the answer$/],
    ['weather', '/weather', { alerts: null }, /^Weather Service warnings not to be had$/],
    ['air', '/air', { stale: true, updatedAt: Math.floor(Date.now() / 1000) - 45 * 60 }, /^Open-Meteo not answering, last good copy 45 min old$/],
    ['air', '/air', { air: { current: { us_aqi: null } } }, /^no air quality reading$/],
    ['air', '/air', { sun: null }, /^no sun times or UV$/],
    ['air', '/air', { sun: { current: { uv_index: 0 }, daily: { sunrise: [] } } }, /^no sun times or UV$/],
  ])('%s fails on %s answering %o', async (name, path, change, detail) => {
    const report = await run({ [path]: { body: JSON.stringify({ ...OK_BODIES[path], ...change }) } });
    const check = report.results.find((r) => r.name === name);
    expect(check.ok).toBe(false);
    expect(check.detail).toMatch(detail);
    expect(report.results.filter((r) => !r.ok)).toHaveLength(1);
  });
  it('flags a timeout by name', async () => {
    const report = await run({ gdrive: { throw: 'TimeoutError' } });
    expect(report.results.find((r) => r.name === 'gdrive')).toMatchObject({ ok: false, detail: 'timeout' });
  });
});

describe('stale-age (cached routes serving old data)', () => {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const run = (overrides = {}) => {
    const m = mockFetch(overrides);
    return runHealthChecks(okEnv(), m, m);
  };
  const byName = (report, name) => report.results.find((r) => r.name === name);

  it('FAILS when a real-time route is stale beyond the 1h threshold', async () => {
    const body = JSON.stringify({ indices: [{ price: 100 }], stale: true, updatedAt: nowSec() - 6 * 3600 });
    const report = await run({ '/markets': { body } });
    const markets = byName(report, 'markets');
    expect(markets.ok).toBe(false);
    expect(markets.detail).toMatch(/stale \d+ min old/);
    expect(report.ok).toBe(false);
  });

  it('tolerates brief staleness within the threshold', async () => {
    const body = JSON.stringify({ indices: [{ price: 100 }], stale: true, updatedAt: nowSec() - 10 * 60 });
    const report = await run({ '/markets': { body } });
    const markets = byName(report, 'markets');
    expect(markets.ok).toBe(true);
    expect(markets.detail).toMatch(/ok \(stale \d+ min\)/);
  });

  it('never pages on a closed market or an idle team row: their longest fresh lives sit inside the threshold', async () => {
    // /markets dates its digest by its oldest quote, and a closed market's quote
    // now lives up to QUOTE_IDLE_MAX_S; a My Teams row with nothing to play up to
    // SPORTS_IDLE_MAX_S. Both are the normal state every night and weekend, so
    // a fresh answer at that age must read green, with room to spare for the
    // board-side and cron-side lag. Read from CHECKS, not restated here.
    const maxStale = (name) => CHECKS.find((c) => c.name === name).maxStaleSec;
    expect(QUOTE_IDLE_MAX_S * 1.5).toBeLessThan(maxStale('markets'));
    expect(SPORTS_IDLE_MAX_S * 1.5).toBeLessThan(maxStale('espn'));
    const body = JSON.stringify({ indices: [{ price: 100 }], stale: false, updatedAt: nowSec() - QUOTE_IDLE_MAX_S - 5 });
    expect(byName(await run({ '/markets': { body } }), 'markets')).toMatchObject({ ok: true, detail: 'ok' });
  });

  it('FAILS an own route whose payload carries no updatedAt', async () => {
    // The silent-exemption bug: a feed that stopped stamping got a null age, the
    // staleness test skipped on null, and the check reported ok. The feed least
    // able to describe itself was the one nothing could catch, so this is loud now.
    const body = JSON.stringify({ indices: [{ price: 100 }] }); // valid shape, no stamp
    const report = await run({ '/markets': { body } });
    expect(byName(report, 'markets')).toMatchObject({ ok: false, detail: 'no updatedAt (unstamped payload)' });
    expect(report.ok).toBe(false);
  });

  it('exempts only the checks that say envelope: false, and a wedged board still fails there', async () => {
    // The rail routes answer the card's view-model, which carries updatedAt
    // only when the feed is wedged, and never a cached last-good copy.
    expect(CHECKS.filter((c) => c.envelope === false).map((c) => c.name)).toEqual(['lirr', 'mnr']);
    const report = await run();
    expect(byName(report, 'lirr')).toMatchObject({ ok: true, detail: 'ok' });
    expect(byName(report, 'mnr')).toMatchObject({ ok: true, detail: 'ok' });
    const wedged = JSON.stringify({ departures: [], destName: 'Jamaica', stale: true, updatedAt: nowSec() - 3 * 3600 });
    expect(byName(await run({ '/lirr/departures': { body: wedged } }), 'lirr')).toMatchObject({ ok: false, detail: 'feed clock stopped 180 min ago' });
    // What a route says in its headers reaches the validator.
    expect(byName(await run({ '/lirr/departures': { headers: { 'x-rail-failed': 'traintime' } } }), 'lirr')).toMatchObject({ ok: false, detail: 'TrainTime failed: no tracks and no fallback' });
    expect(byName(await run({ '/mnr/departures': { status: 502 } }), 'mnr')).toMatchObject({ ok: false, detail: 'HTTP 502' });
  });

  it('leaves external checks alone: third-party JSON never promised a stamp', async () => {
    // version.json and the front door's changelog carry no envelope and never
    // will (nor do their idlescreen twins); only our own routes are held to it.
    const report = await run();
    expect(byName(report, 'site').ok).toBe(true);
    expect(byName(report, 'frontdoor').ok).toBe(true);
    expect(byName(report, 'site-idlescreen').ok).toBe(true);
    expect(byName(report, 'frontdoor-idlescreen').ok).toBe(true);
    expect(byName(report, 'weather').ok).toBe(true);
  });

  it('treats a 503 not-configured route as skipped, not failed', async () => {
    const report = await run({ '/njt': { status: 503, body: JSON.stringify({ error: 'njt_not_configured' }) } });
    expect(byName(report, 'njt')).toMatchObject({ ok: true, detail: 'not configured (skipped)' });
  });
});

describe('stale-age on the three routes that could serve day-old cache unwatched', () => {
  // /path/realtime, /alerts/subway and /ferry/departures all ride cached(), so
  // each can hand a board a 24h backup while the monitor sees a green 200. The
  // validators are shape-only by design (an empty alerts list or ferry board is
  // normal), which makes the stale window the actual watchdog for all three.
  const nowSec = () => Math.floor(Date.now() / 1000);
  const run = (overrides = {}) => {
    const m = mockFetch(overrides);
    return runHealthChecks(okEnv(), m, m);
  };
  const staleBody = (key, ageSec) => JSON.stringify({ ...OK_BODIES[key], stale: true, updatedAt: nowSec() - ageSec });

  for (const [name, key] of [['path', '/path/realtime'], ['subway', '/alerts/subway'], ['ferry', '/ferry/departures']]) {
    it(`${name}: FAILS past the 1h window, tolerates a brief blip inside it`, async () => {
      const old = (await run({ [key]: { body: staleBody(key, 6 * 3600) } })).results.find((r) => r.name === name);
      expect(old.ok).toBe(false);
      expect(old.detail).toMatch(/stale \d+ min old/);
      const brief = (await run({ [key]: { body: staleBody(key, 10 * 60) } })).results.find((r) => r.name === name);
      expect(brief.ok).toBe(true);
      expect(brief.detail).toMatch(/ok \(stale \d+ min\)/);
    });
  }

  it('ferry: a FROZEN upstream (stale:false with an expired feed clock) still FAILS', async () => {
    // The ferry route keeps the upstream feed timestamp as updatedAt. It used to
    // clear stale on every live 200 (it flags a clock past 15 minutes itself
    // now), so a feed stuck on yesterday's protobuf reported stale:false with a
    // 6h-old updatedAt. The age check has to catch it independent of the stale
    // flag; nested inside the stale branch this was reported healthy.
    const frozen = JSON.stringify({ ...OK_BODIES['/ferry/departures'], stale: false, updatedAt: nowSec() - 6 * 3600 });
    const r = (await run({ '/ferry/departures': { body: frozen } })).results.find((x) => x.name === 'ferry');
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/stale \d+ min old/);
    expect(r.stale).toBe(false); // truthful: the worker never flagged it stale, the age threshold did
  });
});

describe('apod (the NASA photo nothing watched through the 2026-09-29 site move)', () => {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const run = (overrides = {}) => {
    const m = mockFetch(overrides);
    return runHealthChecks(okEnv(), m, m);
  };
  const apod = (report) => report.results.find((r) => r.name === 'apod');
  const body = (over) => JSON.stringify({ ...OK_BODIES['/apod'], ...over });

  it('probes its own route in-process (path, not url), never the image itself', () => {
    const check = CHECKS.find((c) => c.name === 'apod');
    expect(check.path).toBe('/apod');
    expect(check.url).toBeUndefined();
  });

  it('passes on a current photo, alongside everything else', async () => {
    const report = await run();
    expect(apod(report)).toMatchObject({ ok: true, detail: 'ok' });
    expect(report.ok).toBe(true);
  });

  it('FAILS on photo:null, even from a 200 with a fresh stamp', async () => {
    const report = await run({ '/apod': { body: body({ photo: null }) } });
    expect(apod(report)).toMatchObject({ ok: false, detail: 'unexpected shape/content' });
    expect(report.ok).toBe(false);
  });

  it('FAILS on the route\'s 502 (feed down and no backup left)', async () => {
    const report = await run({ '/apod': { status: 502, body: JSON.stringify({ error: 'upstream_failed', detail: 'apod 503' }) } });
    expect(apod(report)).toMatchObject({ ok: false, detail: 'HTTP 502' });
  });

  it('FAILS on last-good served past its 2h window (the 1h TTL plus the usual hour)', async () => {
    const report = await run({ '/apod': { body: body({ stale: true, updatedAt: nowSec() - 3 * 3600 }) } });
    expect(apod(report)).toMatchObject({ ok: false, detail: 'stale 180 min old', stale: true });
    expect(report.ok).toBe(false);
  });

  it('tolerates last-good inside the window, even past the plain 1h STALE_MAX', async () => {
    // A failed refresh serves a copy already up to an hour old (the TTL), so a
    // 1h window would page on the first blip; 90 min must still read green.
    const report = await run({ '/apod': { body: body({ stale: true, updatedAt: nowSec() - 90 * 60 }) } });
    expect(apod(report)).toMatchObject({ ok: true, detail: 'ok (stale 90 min)', stale: true });
    const maxStale = CHECKS.find((c) => c.name === 'apod').maxStaleSec;
    expect(APOD_TTL_S * 1.5).toBeLessThan(maxStale); // every fresh answer lives the full TTL
  });

  it('FAILS on a frozen feed: fresh stamp, stale:false, but a photo five days old', async () => {
    // cached() re-stamps each refresh, so a feed stuck on its last item never
    // ages; only the photo's own date shows the freeze.
    const old = new Date(Date.now() - 5 * 86400 * 1000).toISOString().slice(0, 10);
    const report = await run({ '/apod': { body: body({ photo: { ...OK_BODIES['/apod'].photo, date: old } }) } });
    expect(apod(report)).toMatchObject({ ok: false, detail: 'unexpected shape/content' });
  });

  it('FAILS on a photo still pointing at the retired apod.nasa.gov host', async () => {
    const photo = { ...OK_BODIES['/apod'].photo, url: 'https://apod.nasa.gov/apod/image/2607/M24_1088.jpg' };
    const report = await run({ '/apod': { body: body({ photo }) } });
    expect(apod(report).ok).toBe(false);
  });
});

describe('chart (the Statista card nothing watched through the 2026-11 redesign)', () => {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const run = (overrides = {}) => {
    const m = mockFetch(overrides);
    return runHealthChecks(okEnv(), m, m);
  };
  const chart = (report) => report.results.find((r) => r.name === 'chart');
  const body = (over) => JSON.stringify({ ...OK_BODIES['/chart'], ...over });

  it('probes the general list in-process (path, not url, no topic)', () => {
    const check = CHECKS.find((c) => c.name === 'chart');
    expect(check.path).toBe('/chart');
    expect(check.url).toBeUndefined();
    // Right after apod, where the image-of-the-day checks live together.
    expect(CHECKS.findIndex((c) => c.name === 'chart')).toBe(CHECKS.findIndex((c) => c.name === 'apod') + 1);
  });

  it('passes on a current chart, alongside everything else', async () => {
    const report = await run();
    expect(chart(report)).toMatchObject({ ok: true, detail: 'ok' });
    expect(report.ok).toBe(true);
  });

  it('FAILS on the route\'s 502 (what the redesign actually produced)', async () => {
    const report = await run({ '/chart': { status: 502, body: JSON.stringify({ error: 'upstream_failed', detail: 'statista: no infographic cards parsed' }) } });
    expect(chart(report)).toMatchObject({ ok: false, detail: 'HTTP 502' });
    expect(report.ok).toBe(false);
  });

  it('FAILS on an empty list, even from a 200 with a fresh stamp', async () => {
    const report = await run({ '/chart': { body: body({ chart: null, charts: [] }) } });
    expect(chart(report)).toMatchObject({ ok: false, detail: 'no chart in the answer' });
  });

  it('FAILS on last-good served past its 2h window, tolerates it inside', async () => {
    const old = await run({ '/chart': { body: body({ stale: true, updatedAt: nowSec() - 3 * 3600 }) } });
    expect(chart(old)).toMatchObject({ ok: false, detail: 'stale 180 min old', stale: true });
    const brief = await run({ '/chart': { body: body({ stale: true, updatedAt: nowSec() - 90 * 60 }) } });
    expect(chart(brief)).toMatchObject({ ok: true, detail: 'ok (stale 90 min)', stale: true });
    const maxStale = CHECKS.find((c) => c.name === 'chart').maxStaleSec;
    expect(CHART_TTL_S * 1.5).toBeLessThan(maxStale); // every fresh answer lives the full TTL
  });

  it('FAILS on a frozen listing: fresh stamp, stale:false, but the newest chart three weeks old', async () => {
    const old = new Date(Date.now() - 21 * 86400 * 1000).toISOString().slice(0, 10);
    const report = await run({ '/chart': { body: body({ charts: [{ ...OK_BODIES['/chart'].charts[0], date: old }] }) } });
    expect(chart(report)).toMatchObject({ ok: false, detail: `newest chart is dated ${old}` });
  });

  it('FAILS when the chart pages stop answering: a current general list, but no chart in any topic', async () => {
    const untopiced = [{ ...OK_BODIES['/chart'].charts[0], topics: [] }];
    expect(chart(await run({ '/chart': { body: body({ charts: untopiced }) } }))).toMatchObject({ ok: false, detail: 'no topic on any chart served' });
    // The two-minute answer of a request that deferred to another's refresh is not that failure.
    expect(chart(await run({ '/chart': { body: body({ charts: untopiced, partial: true }) } }))).toMatchObject({ ok: true });
  });

  it('FAILS on one chart filed under an industry the topic rules do not know, naming it', async () => {
    const unmapped = [{ id: '36801', industries: ['9001'] }];
    expect(chart(await run({ '/chart': { body: body({ unmapped }) } }))).toMatchObject({ ok: false, detail: 'unmapped industry 9001 on chart 36801' });
  });

  describe('the image itself', () => {
    const IMAGE = OK_BODIES['/chart'].charts[0].url;
    const imageCalls = (m) => m.mock.calls.filter(([url]) => url === IMAGE);

    it('is fetched once, as a board would: a browser agent, the app as referrer', async () => {
      const m = mockFetch();
      await runHealthChecks(okEnv(), m, m);
      const calls = imageCalls(m);
      expect(calls).toHaveLength(1);
      const headers = new Headers(calls[0][1].headers);
      expect(headers.get('referer')).toBe('https://idlescreen.app/');
      expect(headers.get('user-agent')).toMatch(/^Mozilla\/5\.0 /);
      expect(calls[0][1].signal).toBeInstanceOf(AbortSignal);
    });

    it('FAILS when the CDN refuses it or has moved it, with a perfect payload', async () => {
      expect(chart(await run({ 'cdn.statcdn.com': { status: 403 } }))).toMatchObject({ ok: false, detail: 'image HTTP 403' });
      expect(chart(await run({ 'cdn.statcdn.com': { status: 404 } }))).toMatchObject({ ok: false, detail: 'image HTTP 404' });
    });

    it('FAILS on a 200 that is not an image (a "not found" page, a consent wall)', async () => {
      expect(chart(await run({ 'cdn.statcdn.com': { type: 'text/html; charset=utf-8' } }))).toMatchObject({ ok: false, detail: 'image answered as text/html' });
      expect(chart(await run({ 'cdn.statcdn.com': { type: '' } }))).toMatchObject({ ok: false, detail: 'image answered as no content type' });
    });

    it('FAILS on a timeout or a dead connection, named as the image\'s', async () => {
      expect(chart(await run({ 'cdn.statcdn.com': { throw: 'TimeoutError' } }))).toMatchObject({ ok: false, detail: 'image timeout' });
      expect(chart(await run({ 'cdn.statcdn.com': { throw: 'TypeError' } }))).toMatchObject({ ok: false, detail: 'image boom' });
    });

    it('is not asked for when the payload already failed, or is past its window', async () => {
      const bad = mockFetch({ '/chart': { body: body({ chart: null, charts: [] }) } });
      await runHealthChecks(okEnv(), bad, bad);
      expect(imageCalls(bad)).toHaveLength(0);
      const old = mockFetch({ '/chart': { body: body({ stale: true, updatedAt: nowSec() - 3 * 3600 }) } });
      await runHealthChecks(okEnv(), old, old);
      expect(imageCalls(old)).toHaveLength(0);
    });

    it('still reports a tolerable stale blip as one, once the image answers', async () => {
      const brief = await run({ '/chart': { body: body({ stale: true, updatedAt: nowSec() - 90 * 60 }) } });
      expect(chart(brief)).toMatchObject({ ok: true, detail: 'ok (stale 90 min)', stale: true });
    });

    it('is one of the three assets any check fetches', () => {
      expect(CHECKS.filter((c) => c.image).map((c) => c.name)).toEqual(['gdrive', 'icloud', 'chart']);
    });
  });
});

describe('setup-code canary: read mode (what the public /health route runs)', () => {
  const probeCode = async (env) => {
    const m = mockFetch();
    const report = await runHealthChecks(env, m, m);
    return { result: report.results.find((r) => r.name === 'code'), calls: m.mock.calls.map((c) => c[0]) };
  };

  it('rides in every report, under one name, so alertPlan sees one concept', async () => {
    const { result } = await probeCode(okEnv());
    expect(result).toBeDefined();
    expect(CHECKS.filter((c) => c.name === 'code')).toHaveLength(1);
  });
  it('a null read is the SUCCESS case: binding present, namespace answering', async () => {
    const env = okEnv();
    const { result } = await probeCode(env);
    expect(result).toMatchObject({ ok: true, detail: 'ok (read)' });
    // code:HEALTH cannot collide with a minted code: CODE_ALPHABET has no L.
    expect(env.CODES.get).toHaveBeenCalledWith('code:HEALTH');
  });
  it('a value under the canary key is healthy too: the read itself is the test', async () => {
    const { result } = await probeCode({ CODES: { get: () => Promise.resolve('{"canary":true}') } });
    expect(result.ok).toBe(true);
  });
  it('fails with a truthful detail when the namespace throws', async () => {
    const { result } = await probeCode({ CODES: { get: () => Promise.reject(new Error('KV GET failed: 429 daily limit')) } });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('429');
  });
  it('fails when the binding is missing entirely', async () => {
    const { result } = await probeCode({});
    expect(result).toMatchObject({ ok: false, detail: 'CODES binding missing' });
  });
  it('never reaches the /code routes and never writes', async () => {
    const env = { CODES: { get: vi.fn(() => Promise.resolve(null)), put: vi.fn(), delete: vi.fn() } };
    const { calls } = await probeCode(env);
    expect(calls.some((u) => String(u).startsWith('/code'))).toBe(false);
    expect(env.CODES.put).not.toHaveBeenCalled();
    expect(env.CODES.delete).not.toHaveBeenCalled();
  });
});

// A selfFetch stand-in for the write-cycle canary: POST /code answers with the
// scripted status for that attempt (the last one repeats), GET /code/:code
// redeems what was minted, and every other path falls through to the ordinary
// mock so the rest of the report still resolves.
// `latencyMs` gives each /code call a fake-timer delay, so a case can measure
// the cycle against the probe's own timeout.
function writeCycleFetch(mintStatuses = [200], latencyMs = 0) {
  const base = mockFetch();
  const minted = new Map();
  const res = (status, body) => {
    const r = {
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(JSON.stringify(body)),
    };
    return latencyMs ? new Promise((resolve) => setTimeout(() => resolve(r), latencyMs)) : Promise.resolve(r);
  };
  let mints = 0;
  const fn = vi.fn((path, init) => {
    if (path === '/code' && init?.method === 'POST') {
      const status = mintStatuses[Math.min(mints, mintStatuses.length - 1)];
      mints += 1;
      if (status !== 200) return res(status, { error: 'rate_limited' });
      const code = `MINT0${mints}`;
      minted.set(code, JSON.parse(init.body).cfg);
      return res(200, { code });
    }
    if (path.startsWith('/code/')) {
      const code = path.slice('/code/'.length);
      return minted.has(code) ? res(200, { cfg: minted.get(code) }) : res(404, { error: 'not_found' });
    }
    return base(path);
  });
  fn.mints = () => mints;
  return fn;
}

describe('setup-code canary: the write cycle\'s one throttle retry', () => {
  // 2026-08-21: a double-fired cron (delivery is at-least-once) had both twins
  // minting with no CF-Connecting-IP, so both shared the 'anon' throttle bucket
  // and the second drew a 429 the monitor read as an outage. One 429 now buys
  // one retry past the 10 s window — and nothing else does.
  const run = (self, sleep) => runHealthChecks(okEnv(), self, mockFetch(), { writeCycle: true, ...(sleep && { sleep }) });
  const codeRow = async (self, sleep) => (await run(self, sleep)).results.find((r) => r.name === 'code');

  it('the ordinary cycle is untouched: no wait, one mint, the same detail', async () => {
    const sleep = vi.fn(async () => {});
    const self = writeCycleFetch([200]);
    expect(await codeRow(self, sleep)).toMatchObject({ ok: true, detail: 'ok (mint+redeem)' });
    expect(sleep).not.toHaveBeenCalled();
    expect(self.mints()).toBe(1);
  });

  it('429 then success: reports ok, and SAYS it retried', async () => {
    // The detail matters as much as the pass: a duplicate cron that starts
    // firing every run has to stay legible in the reports, not hide behind 'ok'.
    const sleep = vi.fn(async () => {});
    const self = writeCycleFetch([429, 200]);
    expect(await codeRow(self, sleep)).toMatchObject({ ok: true, detail: 'ok (mint+redeem, after throttle retry)' });
    expect(sleep).toHaveBeenCalledOnce();
    expect(sleep.mock.calls[0][0]).toBeGreaterThan(10000); // past the route's window
    expect(self.mints()).toBe(2);
  });

  it('429 twice: fails, and retries exactly once (never a loop)', async () => {
    const sleep = vi.fn(async () => {});
    const self = writeCycleFetch([429, 429]);
    expect(await codeRow(self, sleep)).toMatchObject({ ok: false, detail: 'mint HTTP 429' });
    expect(sleep).toHaveBeenCalledOnce();
    expect(self.mints()).toBe(2);
  });

  for (const status of [500, 503]) {
    it(`${status} fails immediately: no wait, no second mint (a real outage is the signal)`, async () => {
      const sleep = vi.fn(async () => {});
      const self = writeCycleFetch([status, 200]); // a retry WOULD have succeeded
      expect(await codeRow(self, sleep)).toMatchObject({ ok: false, detail: `mint HTTP ${status}` });
      expect(sleep).not.toHaveBeenCalled();
      expect(self.mints()).toBe(1);
    });
  }

  it('the wait gets its own headroom, so a retry is never reported as a timeout', async () => {
    // An 11 s wait plus three 1.5 s round trips is 15.5 s of a probe budget that
    // is a flat 13 s for everything else — so without the write-cycle headroom
    // (see probe) the retry would be cut off and page 'timeout', which is no
    // more truthful than the 429 it replaced. Real timers would make this an
    // 11-second test, so the whole cycle runs on fake time.
    vi.useFakeTimers();
    try {
      const running = run(writeCycleFetch([429, 200], 1500)); // the REAL sleep, on fake time
      await vi.advanceTimersByTimeAsync(20000);
      const report = await running;
      expect(report.results.find((r) => r.name === 'code'))
        .toMatchObject({ ok: true, detail: 'ok (mint+redeem, after throttle retry)' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('njt static-schedule health (age-agnostic)', () => {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const run = (overrides = {}) => {
    const m = mockFetch(overrides);
    return runHealthChecks(okEnv(), m, m);
  };
  const njtResult = (report) => report.results.find((r) => r.name === 'njt');

  it('a stale-but-current timetable is HEALTHY (has an upcoming train, no age penalty)', async () => {
    // 6h stale, but the static schedule still has a future departure — the widget
    // shows correct trains, so this must NOT page (that was the nightly noise).
    const body = JSON.stringify({ station: 'NY', stale: true, updatedAt: nowSec() - 6 * 3600, trains: [{ time: nowSec() + 1200 }] });
    const report = await run({ '/njt': { body } });
    expect(njtResult(report).ok).toBe(true);
    expect(report.ok).toBe(true);
  });

  it('a prior-day timetable (every train in the past) FAILS', async () => {
    const body = JSON.stringify({ station: 'NY', stale: true, updatedAt: nowSec() - 26 * 3600, trains: [{ time: nowSec() - 3600 }] });
    const report = await run({ '/njt': { body } });
    expect(njtResult(report).ok).toBe(false);
  });
});

describe('notify', () => {
  it('no-ops (no POST) when ALERT_WEBHOOK is unset', async () => {
    const fetchImpl = vi.fn();
    await notify({}, 'anything', fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('posts the message as Slack-shaped JSON', async () => {
    const fetchImpl = mockFetch();
    await notify({ ALERT_WEBHOOK: 'https://hooks.slack.com/services/x' }, '🔴 markets (HTTP 503)', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers['content-type']).toBe('application/json');
    expect(JSON.parse(init.body).text).toBe('🔴 markets (HTTP 503)');
  });
  it('posts a plain-text body with Title header for ntfy.sh', async () => {
    const fetchImpl = mockFetch();
    await notify({ ALERT_WEBHOOK: 'https://ntfy.sh/roomboard-alerts' }, 'markets (HTTP 503)', fetchImpl);
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers.Title).toBe('idlescreen health');
    expect(init.body).toBe('markets (HTTP 503)');
  });
  // Delivery signal drives at-least-once persistence (see nextAlertState).
  it('reports true when there is no channel to deliver to (unwired, not a failure to retry)', async () => {
    expect(await notify({}, 'x', vi.fn())).toBe(true);
  });
  it('reports true on a 2xx delivery', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
    expect(await notify({ ALERT_WEBHOOK: 'https://hooks.slack.com/services/x' }, 'x', fetchImpl)).toBe(true);
  });
  it('reports false when a wired channel returns non-2xx', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: false, status: 500 }));
    expect(await notify({ ALERT_WEBHOOK: 'https://hooks.slack.com/services/x' }, 'x', fetchImpl)).toBe(false);
  });
  it('reports false when the POST throws', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new Error('network')));
    expect(await notify({ ALERT_WEBHOOK: 'https://hooks.slack.com/services/x' }, 'x', fetchImpl)).toBe(false);
  });
});

describe('alertPlan', () => {
  const AT = '2026-07-22T00:00:00Z';
  const NOW = Date.parse(AT);
  const LAST_RUN = NOW - 20 * 60000;
  const mk = (name, ok, detail = 'ok') => ({ name, ok, detail });
  const rep = (...results) => ({ at: AT, results });
  const njtDown = mk('njt', false, 'stale 500 min old');

  it('says nothing of a first failure, and remembers when it was', () => {
    expect(alertPlan(rep(njtDown, mk('site', true)), {})).toEqual({ changed: false, failing: [], pending: { njt: NOW }, text: null });
  });
  it('pages when the next run finds it still failing', () => {
    const plan = alertPlan(rep(njtDown, mk('site', true)), { failing: [], pending: { njt: LAST_RUN } });
    expect(plan.text).toContain('🔴 idlescreen health: njt (stale 500 min old)'); // lowercase always, brand rule
    expect(plan).toMatchObject({ changed: true, failing: ['njt'], pending: {} });
  });
  it('does not take a run fired twice for a second failure, and keeps the first time', () => {
    const seen = NOW - 5000;
    expect(alertPlan(rep(njtDown), { pending: { njt: seen } })).toEqual({ changed: false, failing: [], pending: { njt: seen }, text: null });
  });
  it('never mentions a failure that cleared unconfirmed', () => {
    expect(alertPlan(rep(mk('njt', true)), { failing: [], pending: { njt: LAST_RUN } })).toEqual({ changed: false, failing: [], pending: {}, text: null });
  });
  it('different checks failing once each, run after run, page nobody', () => {
    const plan = alertPlan(rep(njtDown, mk('golf', true)), { pending: { golf: LAST_RUN } });
    expect(plan).toMatchObject({ text: null, pending: { njt: NOW } });
  });
  it('stays silent through an outage already told', () => {
    expect(alertPlan(rep(njtDown), { failing: ['njt'] })).toMatchObject({ changed: false, failing: ['njt'], text: null });
  });
  it('reads the state the monitor stored before there was a pending list', () => {
    expect(alertPlan(rep(mk('njt', true)), { failing: ['njt'] }).text).toContain('all clear (recovered: njt)');
  });
  it('stays silent when all green and nothing was failing', () => {
    expect(alertPlan(rep(mk('site', true)), {}).changed).toBe(false);
  });
  it('sends the recovery at once', () => {
    const plan = alertPlan(rep(mk('njt', true)), { failing: ['njt'], pending: {} });
    expect(plan.text).toContain('✅ idlescreen health: all clear (recovered: njt)');
    expect(plan.failing).toEqual([]);
  });
  it('does not call it all clear while something else has just failed', () => {
    const plan = alertPlan(rep(mk('njt', true), mk('markets', false, 'HTTP 502')), { failing: ['njt'] });
    expect(plan.text).toContain('recovered: njt (rechecking: markets)');
    expect(plan.text).not.toContain('all clear');
    expect(plan.pending).toEqual({ markets: NOW });
  });
  it('pages when another check is confirmed on top of an existing one', () => {
    const plan = alertPlan(rep(njtDown, mk('markets', false, 'HTTP 502')), { failing: ['njt'], pending: { markets: LAST_RUN } });
    expect(plan.text).toContain('markets (HTTP 502)');
    expect(plan.failing).toEqual(['njt', 'markets']);
  });
  it('notes a partial recovery while another stays down', () => {
    const plan = alertPlan(rep(njtDown, mk('markets', true)), { failing: ['njt', 'markets'] });
    expect(plan.text).toContain('njt (stale 500 min old) (recovered: markets)');
  });
  it('confirm: false pages on the first failure', () => {
    expect(alertPlan(rep(njtDown), {}, { confirm: false })).toMatchObject({ changed: true, failing: ['njt'], pending: {} });
  });

  describe('nextAlertState (at-least-once)', () => {
    const prev = { failing: [], pending: { njt: LAST_RUN } };
    const plan = alertPlan(rep(njtDown, mk('markets', false, 'HTTP 502')), prev);
    it('advances once the page is delivered', () => {
      expect(nextAlertState(plan, prev, true)).toEqual({ failing: ['njt'], pending: { markets: NOW } });
    });
    it('an undelivered page leaves its check confirmed but untold, so the next run pages', () => {
      const next = nextAlertState(plan, prev, false);
      expect(next).toEqual({ failing: [], pending: { njt: LAST_RUN, markets: NOW } });
      expect(alertPlan(rep(njtDown), next).text).toContain('njt');
    });
    it('an undelivered recovery is still owed', () => {
      const was = { failing: ['njt'] };
      expect(nextAlertState(alertPlan(rep(mk('njt', true)), was), was, false).failing).toEqual(['njt']);
    });
  });
});
