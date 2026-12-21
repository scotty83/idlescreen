// LIRR and Metro-North departure boards, built by the worker from the MTA's
// GTFS-Realtime feeds (and, for LIRR, the TrainTime backend) so a board asks
// one route instead of downloading the whole feed itself every minute. The MTA's
// developer terms want the feed served from our own server, and it is the same
// few hundred kilobytes for every board.
//
// The answer is the card's whole view-model, as site/js/rail-map.js builds it
// (the card hands it straight to its renderer): `departures` (at most 12),
// `destName`, `stale` and `updatedAt` when the feed is wedged, `viaTraintime`
// when LIRR fell back to TrainTime's board (the feed wedged, or not to be had),
// and with alerts=1 `alerts` and
// `alertsAt`.
//
// What is cached, per colo and in the Cache API only (never KV, see cached() in
// index.js for why), is what every board shares: the decoded feed slimmed to
// what the mappers read (slimLirrFeed, slimMnrFeed), TrainTime's arrivals per
// LIRR terminal, and the alerts digest (the /alerts/<system> entry itself).
// The per-board filter runs fresh on every request: boards poll every minute
// across many origin and stops-at pairs, so an entry per pair would almost
// never be asked twice inside its life.
//
// No last-good copy. Every other feed route serves a day-old backup through an
// outage, marked stale, but a departure board that old is a list of trains
// that have left, so a feed that cannot be had fresh is a 502 (for LIRR, only
// when TrainTime has no trains to put up in its place). The card treats
// that as any failed fetch: it keeps its last answer up, dimmed, and its
// countdowns drop each train as it leaves (site/js/countdown.js).

import { decodeGtfsRt } from '../../site/js/gtfs.js';
import {
  LIRR_ORIGINS, LIRR_FEED_URL, MNR_FEED_URL, TRAINTIME_BASE, TRAINTIME_HEADERS, activeOrigins,
  trainTimeArrivals, lirrBoard, mnrBoard, lirrAlertStops, mnrAlertStops, addAlerts,
  slimLirrFeed, slimMnrFeed, slimTrainTime,
} from '../../site/js/rail-map.js';
import LIRR_STATIONS from '../../site/data/stations-lirr.json';
import MNR_STATIONS from '../../site/data/stations-mnr.json';

// How long a colo holds a feed or a TrainTime list. The MTA's terms ask that
// what a rider sees lag the feed by under a minute; thirty seconds of cache
// plus a response the board may hold for what is left of it (railResponse in
// index.js) keeps that with room for the board's own poll.
export const RAIL_TTL_S = 30;

// How long a failed upstream is remembered, so an MTA outage costs the MTA
// one attempt per colo every fifteen seconds rather than one per board poll.
// The same idea as cached()'s failure backoff (index.js), kept apart from it
// because these inputs never go through cached(), and half its thirty seconds
// because there is no last-good copy to show meanwhile: until the feed is asked
// again, a Metro-North card is counting down its last trains.
export const RAIL_FAIL_BACKOFF_S = 15;

const FETCH_TIMEOUT_MS = 10000;

// TrainTime is an unofficial backend with the odd bad moment, and the lirr
// health check fails on a TrainTime failure, so one lost request paged and took
// twenty minutes to clear. It is asked twice, a moment apart, before it counts
// as failed. Each attempt gets less than half the feed's time, so the two and
// the pause (9.5 s) still end inside the ten seconds the feed may take beside
// them, and the route stays as far inside the board's fifteen as it was.
const TRAINTIME_TIMEOUT_MS = 4500;
const TRAINTIME_RETRY_PAUSE_MS = 500;

// The answer's header naming the inputs that failed behind a 200, comma
// separated: `feed` (the MTA's, with TrainTime's board up in its place) and
// `traintime`. See railResponse in index.js. The alerts digest is not among
// them: a body with no `alertsAt` already says it was not to be had.
export const RAIL_FAILED_HEADER = 'X-Rail-Failed';

// The values each route's setting can hold: config.js normalizes the LIRR
// origin to one of the terminals or 'both', and the stops-at pick is an id from
// the bundled station list the Settings picker offers.
const LIRR_ORIGIN_VALUES = new Set([...Object.keys(LIRR_ORIGINS), 'both']);
const LIRR_IDS = new Set(LIRR_STATIONS.map((s) => s.id));
const MNR_IDS = new Set(MNR_STATIONS.map((s) => s.id));

// alerts=1 or alerts=0, undefined for anything else.
function alertsParam(params) {
  const v = params.get('alerts');
  return v === '1' ? true : v === '0' ? false : undefined;
}

// The query as a setting, or { error } for the 400. Every parameter is
// required, so a malformed link is told so instead of answered with a guess.
export function lirrQuery(params) {
  const origin = params.get('origin') ?? '';
  const dest = params.get('dest') ?? '';
  const alerts = alertsParam(params);
  if (!LIRR_ORIGIN_VALUES.has(origin)) return { error: 'bad_origin' };
  if (!LIRR_IDS.has(dest)) return { error: 'bad_dest' };
  if (alerts === undefined) return { error: 'bad_alerts' };
  return { origin, dest, alerts };
}

export function mnrQuery(params) {
  const dest = params.get('dest') ?? '';
  const alerts = alertsParam(params);
  if (!MNR_IDS.has(dest)) return { error: 'bad_dest' };
  if (alerts === undefined) return { error: 'bad_alerts' };
  return { dest, alerts };
}

// Stamped on every entry, as cached() does, and checked on the way out, so an
// entry the edge keeps past its max-age is still not served as fresh: the half
// minute is a promise to the MTA, not a hint. The failure entry is read the
// same way, so its window is exactly the backoff.
const FRESH_UNTIL = 'X-Fresh-Until';

// One shared input held for RAIL_TTL_S: { value, freshUntil (epoch ms) }.
// Throws when the fetcher fails, or failed inside the backoff window; there is
// no stale copy to fall back on (see the head of this file).
// Costs: 1 Cache API match on a hit; 2 matches, the fetch (two, for a TrainTime
// list that needed its retry) and 1 put otherwise.
async function held(origin, key, fetcher) {
  const cache = caches.default;
  const freshKey = new Request(`${origin}/__cache/rail/${encodeURIComponent(key)}`);
  const failKey = new Request(`${origin}/__cache/fail/rail-${encodeURIComponent(key)}`);
  const live = (res) => res && Number(res.headers.get(FRESH_UNTIL)) > Date.now();
  const hit = await cache.match(freshKey);
  if (live(hit)) return { value: await hit.json(), freshUntil: Number(hit.headers.get(FRESH_UNTIL)) };
  const failed = await cache.match(failKey);
  if (live(failed)) throw new Error(await failed.text());
  const entry = (body, ttlS, until) => new Response(body, {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttlS}`, [FRESH_UNTIL]: String(until) },
  });
  let value;
  try {
    value = await fetcher();
  } catch (err) {
    // Logged once per window, like cached(): the requests inside it are quiet.
    console.warn(`[rail] ${key} upstream failed: ${String(err?.message ?? err)}`);
    try {
      await cache.put(failKey, entry(String(err), RAIL_FAIL_BACKOFF_S, Date.now() + RAIL_FAIL_BACKOFF_S * 1000));
    } catch { /* best effort: the next request just asks the upstream again */ }
    throw err;
  }
  const freshUntil = Date.now() + RAIL_TTL_S * 1000;
  try {
    await cache.put(freshKey, entry(JSON.stringify(value), RAIL_TTL_S, freshUntil));
  } catch { /* best effort, like every put in cached(): a lost write costs one refetch */ }
  return { value, freshUntil };
}

// The feed, decoded and slimmed. Fetched with no User-Agent of our own, as the
// MTA alerts feeds are (alerts.js). A 200 with no feed clock is an empty or
// foreign body, not a quiet railroad: every real feed carries its timestamp,
// and a board shown "no departures" from it would look fresh.
async function fetchFeed(url, slim) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`mta feed ${res.status}`);
  const decoded = decodeGtfsRt(await res.arrayBuffer());
  if (!decoded.timestamp) throw new Error('mta feed: no timestamp');
  return slim(decoded);
}

// TrainTime's arrivals at one terminal, slimmed. Its v3 shape needs the
// Accept-Version header (TRAINTIME_HEADERS). Any failure is tried once more
// (see TRAINTIME_TIMEOUT_MS), so the one held() records is the second in a row.
async function fetchTrainTime(code) {
  try {
    return await askTrainTime(code);
  } catch {
    await new Promise((r) => setTimeout(r, TRAINTIME_RETRY_PAUSE_MS));
    return askTrainTime(code);
  }
}

async function askTrainTime(code) {
  const res = await fetch(TRAINTIME_BASE + code, { headers: TRAINTIME_HEADERS, signal: AbortSignal.timeout(TRAINTIME_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`traintime ${res.status}`);
  // An answer in neither known shape is a failure, remembered for the backoff,
  // not an empty terminal held for the full half minute.
  const body = await res.json();
  if (!Array.isArray(body) && !Array.isArray(body?.arrivals)) throw new Error('traintime: unexpected shape');
  return slimTrainTime(trainTimeArrivals(body));
}

// The digest behind /alerts/<system>, read from that route's own cached()
// answer (index.js hands in `alerts`), or null when it could not be had: a
// fetch of the same URL fails on anything but a 2xx, and so does this.
async function alertsDigest(alerts) {
  try {
    const res = await alerts();
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// The banner half, as the card once added it: no digest leaves `alerts: []`,
// and neither does a digest the mapping cannot read.
function withAlerts(vm, digest, stopIds, nowSec) {
  try {
    if (!digest) throw new Error('no alerts digest');
    addAlerts(vm, digest, stopIds, nowSec);
  } catch {
    vm.alerts = [];
  }
  return vm;
}

// The board's clock is read when the rail inputs are in hand (the feed, and
// for LIRR its TrainTime lists, which decide the fallback), not after the alerts
// digest answers, as the card read it before it asked for alerts: a slow
// digest must not move a train off the board or tip a feed into wedged.
const clocked = (feed) => ({ ...feed, nowSec: Math.floor(Date.now() / 1000) });

// { status: 200, vm, freshUntil, failed? } or { status: 502, detail }. freshUntil
// is the first of the shared inputs behind the board to expire (epoch ms), which
// is as long as a board may hold the answer; one that failed is not behind it.
// `failed` names those (RAIL_FAILED_HEADER). `alerts` is a
// () => Promise<Response> for the /alerts/lirr digest, called only when the
// query asks for alerts.
//
// Subrequests, worst case (origin=both, alerts=1, every entry cold):
//   feed: fresh match, fail match, fetch, put                       4
//   TrainTime x 2 terminals, the same 4 and a second fetch each    10
//   alerts digest through cached(): fresh match, backoff match,
//     fetch, fresh put and stale put (or, when the fetch fails,
//     backoff put and stale match)                                  5
//                                                                 ----
//                                                                  19
export async function lirrDepartures(origin, q, { alerts }) {
  // The feed and TrainTime first, then the clock, with the alerts digest
  // running alongside: see `clocked`.
  const inputs = Promise.all([
    held(origin, 'lirr:feed', () => fetchFeed(LIRR_FEED_URL, slimLirrFeed)).catch((err) => ({ err })),
    Promise.all(activeOrigins(q.origin).map(async (key) => {
      const { tt } = LIRR_ORIGINS[key];
      // A terminal whose TrainTime failed is an empty list (lirrBoard).
      const got = await held(origin, `lirr:tt:${tt}`, () => fetchTrainTime(tt)).catch(() => null);
      return { key, got };
    })),
  ]).then(([feed, terminals]) => ({ feed: clocked(feed), terminals }));
  const [{ feed, terminals }, digest] = await Promise.all([inputs, q.alerts ? alertsDigest(alerts) : null]);
  const perOrigin = terminals.map(({ key, got }) => ({ key, arrivals: got?.value ?? [] }));
  const { nowSec } = feed;
  // A feed that failed is treated as a wedged one: TrainTime's board if it has
  // trains for this setting, with nothing of the feed's in it.
  const vm = lirrBoard({ decoded: feed.err ? null : feed.value, perOrigin, stations: LIRR_STATIONS, cfg: q, nowSec });
  if (feed.err && !vm.viaTraintime) return { status: 502, detail: String(feed.err) };
  if (q.alerts) withAlerts(vm, digest, lirrAlertStops(q), nowSec);
  const behind = [feed, ...terminals.map((t) => t.got)].filter((i) => i && !i.err);
  const failed = [...(feed.err ? ['feed'] : []), ...(terminals.every((t) => t.got) ? [] : ['traintime'])];
  return { status: 200, vm, freshUntil: Math.min(...behind.map((i) => i.freshUntil)), failed };
}

// As lirrDepartures, for Grand Central, with no second source to put up when
// the feed fails. Worst case 4 (feed) + 5 (alerts) = 9.
export async function mnrDepartures(origin, q, { alerts }) {
  const [feed, digest] = await Promise.all([
    held(origin, 'mnr:feed', () => fetchFeed(MNR_FEED_URL, slimMnrFeed)).then(clocked, (err) => ({ err })),
    q.alerts ? alertsDigest(alerts) : null,
  ]);
  if (feed.err) return { status: 502, detail: String(feed.err) };
  const { nowSec } = feed;
  const vm = mnrBoard({ decoded: feed.value, stations: MNR_STATIONS, cfg: q, nowSec });
  if (q.alerts) withAlerts(vm, digest, mnrAlertStops(q), nowSec);
  return { status: 200, vm, freshUntil: feed.freshUntil };
}
