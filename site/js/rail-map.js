// The LIRR and Metro-North departure boards as pure functions of what was
// fetched: the decoded GTFS-Realtime feed, TrainTime's arrivals (LIRR only), the
// bundled station list and the card's setting. The worker's rail routes
// (worker/src/rail.js) build the cards' whole view-model here; the cards
// (widgets/lirr.js, widgets/mnr.js) only fetch it, and import from this file
// the terminal labels they draw with and the names they re-export for tests.
//
// Shared by the board and the worker, so it imports only pure modules and
// touches no page, network or clock (the caller hands in nowSec):
// tools/worker-changed.js lists it as part of the worker bundle.

import { departureCalls } from './gtfs.js';
import { cardAlerts, currentAlerts } from './alert-filter.js';

export const LIRR_FEED_URL = 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/lirr%2Fgtfs-lirr';
export const MNR_FEED_URL = 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/mnr%2Fgtfs-mnr';
export const TRAINTIME_BASE = 'https://backend-unified.mylirr.org/arrivals/';
// v3 is the shape the mappers read (see trainTimeArrivals).
export const TRAINTIME_HEADERS = Object.freeze({ 'Accept-Version': '3.0' });

// A board whose feed clock is older than this is reading a wedged feed: a 200
// that still carries a stopped snapshot (2026-07-18, the LIRR origin served a
// 19h-old one all day).
export const WEDGED_FEED_S = 15 * 60;

// ---------- LIRR ----------

// Terminals: LIRR static GTFS stop id + TrainTime station code + row tag.
export const LIRR_ORIGINS = Object.freeze({
  penn: Object.freeze({ stopId: '237', tt: 'NYK', label: 'Penn' }),
  gct: Object.freeze({ stopId: '349', tt: 'GCT', label: 'GCT' }),
});
export const activeOrigins = (origin) => (origin === 'both' ? ['penn', 'gct'] : [origin === 'gct' ? 'gct' : 'penn']);

// LIRR static GTFS route_id -> branch name.
export const LIRR_ROUTE_NAMES = {
  1: 'Babylon',
  2: 'Hempstead',
  3: 'Oyster Bay',
  4: 'Ronkonkoma',
  5: 'Montauk',
  6: 'Long Beach',
  7: 'Far Rockaway',
  8: 'West Hempstead',
  9: 'Port Washington',
  10: 'Port Jefferson',
  11: 'Belmont Park',
  12: 'City Terminal',
};

// LIRR GTFS-RT trip ids look like "GO201_26_704" or "GO201_26_400_2931_METS";
// the third component is the train number TrainTime keys on.
export function trainNumFromTripId(tripId) {
  const parts = tripId.split('_');
  return parts.length >= 3 && parts[2] ? parts[2] : null;
}

export function mapLirr(decoded, trackJson, cfgLirr, nowSec, stationNames = {}) {
  const tracks = new Map();
  if (Array.isArray(trackJson)) {
    for (const arr of trackJson) {
      const num = arr?.train_num;
      // v3 arrivals carry `track` only once the MTA assigns it (act_track was
      // the pre-v3 name). sched_track is their internal plan, present hours
      // early and sometimes wrong (2026-07-30: sched 21, actual 18) — never
      // shown, matching when the official app posts a track.
      const track = arr?.track ?? arr?.act_track;
      if (num && track) tracks.set(String(num), String(track));
    }
  }
  const origins = activeOrigins(cfgLirr.origin);
  const departures = [];
  // Train numbers the feed's own verdicts took off the board (cancelled, or
  // skipping the terminal or the stops-at station): extendDepartures keeps
  // TrainTime from bringing them back.
  const cut = new Set();
  for (const trip of decoded.trips) {
    // A trip departs from at most one terminal (no LIRR run serves both Penn
    // and Grand Central), so the first active origin found wins.
    let origin = null;
    let idx = -1;
    for (const key of origins) {
      idx = trip.stops.findIndex((s) => s.stopId === LIRR_ORIGINS[key].stopId);
      if (idx !== -1) { origin = key; break; }
    }
    const trainNum = trainNumFromTripId(trip.tripId);
    // Destination filter: any train that STOPS at the chosen station counts,
    // whatever branch it runs on; lines stay dynamic per departure row. A
    // stop the train skips does not count, and the destination shown is the
    // last stop it still calls at.
    const run = departureCalls(trip, idx, cfgLirr.dest);
    if (run?.cut && trainNum) cut.add(trainNum);
    if (!run?.onward) continue; // another terminal, terminating here, or cut
    const t = trip.stops[idx].departure ?? trip.stops[idx].arrival;
    if (!t || t <= nowSec) continue;
    const { onward } = run;
    const destId = onward[onward.length - 1].stopId;
    departures.push({
      t,
      // The fetch-time reading. The card counts from `t` (countdown.js).
      min: Math.max(1, Math.round((t - nowSec) / 60)),
      dest: stationNames[destId] ?? destId,
      destId,
      origin,
      branch: LIRR_ROUTE_NAMES[trip.routeId] ?? '',
      routeId: trip.routeId || null,
      trainNum,
      track: (trainNum && tracks.get(trainNum)) || null,
    });
  }
  departures.sort((a, b) => a.t - b.t);
  return { departures: departures.slice(0, 12), cut };
}

// The official feed carries only a rolling ~2h window (probed 2026-07-30: the
// last Penn departure sat +108 min out while service ran past midnight), so a
// quiet evening card can honestly hold two trains. TrainTime's own board looks
// further ahead: its rows extend the realtime list, matched by train number so
// a train both sources know keeps its realtime row, capped at the same 12 the
// mappers promise.
export function extendDepartures(primary, extra, cap = 12) {
  const seen = new Set(primary.map((d) => d.trainNum).filter(Boolean));
  const merged = [...primary, ...extra.filter((d) => !(d.trainNum && seen.has(d.trainNum)))];
  merged.sort((a, b) => a.t - b.t);
  return merged.slice(0, cap);
}

// Branch name -> GTFS route_id, for alert relevance on TrainTime rows (their
// payload has no route ids, only branch codes).
const ROUTE_IDS = Object.fromEntries(Object.entries(LIRR_ROUTE_NAMES).map(([id, name]) => [name, id]));

// TrainTime branch codes → display names (best-effort; the codes are
// unofficial and undocumented, so unknowns render as an empty branch, which
// the row template already tolerates). HH covers the Huntington/Port
// Jefferson service; CI is the City Terminal Zone.
export const TT_BRANCH_NAMES = Object.freeze({
  PW: 'Port Washington', BY: 'Babylon', RK: 'Ronkonkoma', LB: 'Long Beach',
  FR: 'Far Rockaway', WH: 'West Hempstead', HM: 'Hempstead', HE: 'Hempstead',
  OB: 'Oyster Bay', PJ: 'Port Jefferson', HH: 'Port Jefferson', MK: 'Montauk',
  MO: 'Montauk', BP: 'Belmont Park', CI: 'City Terminal',
});

// Fallback departure board straight from TrainTime, used when the official
// GTFS-RT feed is wedged (it served a 19h-old snapshot on 2026-07-18 while
// TrainTime stayed live). Eastbound rows at a terminal ARE the departures:
// `stops` carries the downstream station codes, so the stops-at filter works
// against the bundled stations' tt codes; tracks are native to the payload.
// `cut` (train numbers the realtime feed ruled out, see mapLirr) is applied
// here, before the 12-row cap, so a later train takes the place of one it drops.
export function mapTrainTime(perOrigin, cfgLirr, nowSec, stations = [], cut = new Set()) {
  const byTt = Object.fromEntries(stations.map((s) => [s.tt, s]));
  const destTt = cfgLirr.dest ? stations.find((s) => s.id === cfgLirr.dest)?.tt ?? null : null;
  if (cfgLirr.dest && !destTt) return { departures: [] }; // can't filter honestly
  const departures = [];
  for (const { key, arrivals } of perOrigin) {
    for (const a of arrivals) {
      if (a?.direction !== 'E') continue; // westbound rows are inbound runs
      if (!a.time || a.time <= nowSec) continue;
      if (a.status?.canceled || cut.has(String(a.train_num))) continue;
      const stops = Array.isArray(a.stops) ? a.stops : [];
      if (!stops.length) continue; // terminating here, not departing
      if (destTt && !stops.includes(destTt)) continue;
      const last = byTt[stops[stops.length - 1]];
      departures.push({
        t: a.time,
        // The fetch-time reading. The card counts from `t` (countdown.js).
        min: Math.max(1, Math.round((a.time - nowSec) / 60)),
        dest: last?.name ?? stops[stops.length - 1],
        destId: last?.id ?? '',
        origin: key,
        branch: TT_BRANCH_NAMES[a.branch] ?? '',
        routeId: ROUTE_IDS[TT_BRANCH_NAMES[a.branch]] ?? null,
        trainNum: a.train_num ? String(a.train_num) : null,
        track: a.track != null ? String(a.track) : null,
      });
    }
  }
  departures.sort((a, b) => a.t - b.t);
  return { departures: departures.slice(0, 12) };
}

// TrainTime's answer as the list of arrivals the mappers read. v3 wraps the
// list ({arrivals: [...]}); older shapes were a bare array. (The shipped
// array-only check meant tracks silently never enriched.)
export const trainTimeArrivals = (r) => (Array.isArray(r) ? r : Array.isArray(r?.arrivals) ? r.arrivals : []);

// The LIRR card's whole view-model from its inputs:
//   decoded    the official GTFS-RT feed, as decodeGtfsRt gives it, or null when
//              it could not be had: the board is then TrainTime's alone, and one
//              without `viaTraintime` means TrainTime had no trains either, which
//              is for the caller to refuse (an empty board would look like a
//              quiet one)
//   perOrigin  TrainTime per active terminal, [{ key, arrivals }]: track
//              enrichment always, the full fallback board when the official
//              feed is wedged. A terminal whose fetch failed has an empty list
//              (TrainTime is an enhancement: a failure leaves tracks null).
//   stations   the bundled data/stations-lirr.json
//   cfg        the card's setting, { origin, dest }
//   nowSec     the clock the minutes and the wedge are read against
// No alerts: they come from a digest of their own (see addAlerts).
export function lirrBoard({ decoded, perOrigin, stations, cfg, nowSec }) {
  const trackJson = perOrigin.flatMap((o) => o.arrivals);
  const names = Object.fromEntries(stations.map((s) => [s.id, s.name]));
  // `cut` feeds the TrainTime merge below and stays out of the vm, which is
  // what the runtime caches.
  const { cut, ...vm } = mapLirr(decoded ?? { trips: [] }, trackJson.length ? trackJson : null, cfg, nowSec, names);
  vm.destName = (cfg.dest && names[cfg.dest]) || null;
  // A 200 response can still carry a wedged feed (2026-07-18: the LIRR origin
  // served a 19h-old snapshot all day — every departure in the past, board
  // blank but looking fresh). Prefer a live TrainTime board over a dead one;
  // otherwise surface the wedge through the standard stale idiom. A feed that
  // could not be fetched at all is no better than a dead one.
  const wedged = !decoded || Boolean(decoded.timestamp && nowSec - decoded.timestamp > WEDGED_FEED_S);
  if (wedged) {
    const fallback = mapTrainTime(perOrigin, cfg, nowSec, stations);
    if (fallback.departures.length) {
      vm.departures = fallback.departures;
      vm.viaTraintime = true;
    } else if (decoded) {
      vm.stale = true;
      vm.updatedAt = decoded.timestamp;
    }
  }
  // A healthy feed still ends at its window edge; TrainTime rows continue the
  // board past it. Skipped on the fallback path, which is already all-TrainTime.
  // The realtime feed's verdicts win over a TrainTime row that has not caught
  // up with them, except a wedged feed's, which are as old as it is.
  if (!vm.viaTraintime && vm.departures.length < 12) {
    const tt = mapTrainTime(perOrigin, cfg, nowSec, stations, wedged ? undefined : cut);
    vm.departures = extendDepartures(vm.departures, tt.departures);
  }
  return vm;
}

// The stations an LIRR rider touches, for alert relevance: the active
// terminals and the stops-at pick.
export const lirrAlertStops = (cfg) =>
  [...activeOrigins(cfg.origin).map((k) => LIRR_ORIGINS[k].stopId), cfg.dest].filter(Boolean);

// ---------- Metro-North ----------

export const MNR_GCT_STOP_ID = '1'; // MNR static GTFS stop id for Grand Central

// MNR static GTFS route_id -> line name.
export const MNR_ROUTE_NAMES = {
  1: 'Hudson',
  2: 'Harlem',
  3: 'New Haven',
  4: 'New Canaan',
  5: 'Danbury',
  6: 'Waterbury',
  7: 'Port Jervis',
  8: 'Pascack Valley',
};

export function mapMnr(decoded, cfgMnr, nowSec, stationNames = {}) {
  const departures = [];
  for (const trip of decoded.trips) {
    const idx = trip.stops.findIndex((s) => s.stopId === MNR_GCT_STOP_ID);
    // No row for a cancelled train, one skipping GCT or the stops-at station,
    // or one terminating at GCT; the destination shown is the last stop the
    // train still calls at (gtfs.js departureCalls).
    const onward = departureCalls(trip, idx, cfgMnr.dest)?.onward;
    if (!onward) continue;
    const t = trip.stops[idx].departure ?? trip.stops[idx].arrival;
    if (!t || t <= nowSec) continue;
    const destId = onward[onward.length - 1].stopId;
    departures.push({
      t,
      // The fetch-time reading. The card counts from `t` (countdown.js).
      min: Math.max(1, Math.round((t - nowSec) / 60)),
      dest: stationNames[destId] ?? destId,
      destId,
      branch: MNR_ROUTE_NAMES[trip.routeId] ?? '',
      routeId: trip.routeId || null,
      track: null, // MNR GTFS-RT carries no track assignments we decode
    });
  }
  departures.sort((a, b) => a.t - b.t);
  return { departures: departures.slice(0, 12) };
}

// The Metro-North card's whole view-model from its inputs (as lirrBoard, with
// no TrainTime): the decoded feed, the bundled data/stations-mnr.json, the
// card's setting { dest } and the clock.
export function mnrBoard({ decoded, stations, cfg, nowSec }) {
  const names = Object.fromEntries(stations.map((s) => [s.id, s.name]));
  const vm = mapMnr(decoded, cfg, nowSec, names);
  vm.destName = (cfg.dest && names[cfg.dest]) || null;
  // Mirror lirr: a 200 can carry a wedged feed (all-past departures) — mark
  // it stale so the card dims and stamps its real age instead of lying.
  if (decoded.timestamp && nowSec - decoded.timestamp > WEDGED_FEED_S) {
    vm.stale = true;
    vm.updatedAt = decoded.timestamp;
  }
  return vm;
}

export const mnrAlertStops = (cfg) => [MNR_GCT_STOP_ID, cfg.dest].filter(Boolean);

// ---------- both ----------

// The banner half of a rail vm, from an /alerts/<system> digest. A stale
// digest past half an hour shows no banner (currentAlerts), and the digest's
// own time rides along so each later draw can ask again (bannerAlerts). The
// caller catches: a digest that could not be fetched leaves `alerts: []`.
export function addAlerts(vm, digest, stopIds, nowSec) {
  vm.alertsAt = digest.updatedAt;
  vm.alerts = cardAlerts(currentAlerts(digest, nowSec), vm.departures, stopIds);
  return vm;
}

// ---------- the worker's cached copy of a feed ----------

// What the mappers above read of a decoded feed, and nothing else, so the
// worker can hold one feed per colo as a small JSON entry and run every
// board's filter against it. The departure lists built from the slim feed are
// the ones built from the whole feed, for any setting; the parity tests in
// test/worker/rail.test.js hold that. What is kept, and why:
//   - a trip that calls at a terminal, from its first terminal call on: the
//     mappers find the terminal and read only what follows it. Times stay on
//     the terminal calls alone, the only ones a departure time is read from.
//   - every skipped stop, wherever it is: a trip that does not call at the
//     card's terminal is still cut when it skips the stops-at station
//     (departureCalls with idx -1), and LIRR keeps that verdict (`cut`).
//   - for LIRR only, a cancelled trip or one that skips a stop and calls at no
//     terminal, as its verdict alone, when it has a train number to carry it:
//     the `cut` set is keyed by train number and is all such a trip feeds.
// Everything else (a trip that never reaches a terminal, a Metro-North trip
// that is cancelled) makes no row for any setting and is left out.
function slimFeed(decoded, terminals, keepVerdicts) {
  const trips = [];
  for (const trip of decoded.trips) {
    const verdict = keepVerdicts && trainNumFromTripId(trip.tripId) !== null;
    if (trip.canceled) {
      // departureCalls cuts a cancelled trip before it reads a single stop.
      if (verdict) trips.push({ tripId: trip.tripId, routeId: trip.routeId, canceled: true, stops: [] });
      continue;
    }
    const first = trip.stops.findIndex((s) => terminals.has(s.stopId));
    if (first === -1 && !(verdict && trip.stops.some((s) => s.skipped))) continue;
    const stops = [];
    trip.stops.forEach((s, i) => {
      if (!s.skipped && (first === -1 || i < first)) return;
      const call = { stopId: s.stopId };
      if (s.skipped) call.skipped = true;
      if (terminals.has(s.stopId)) {
        if (s.arrival != null) call.arrival = s.arrival;
        if (s.departure != null) call.departure = s.departure;
      }
      stops.push(call);
    });
    trips.push({ tripId: trip.tripId, routeId: trip.routeId, stops });
  }
  return { timestamp: decoded.timestamp, trips };
}

const LIRR_TERMINALS = new Set(Object.values(LIRR_ORIGINS).map((o) => o.stopId));
const MNR_TERMINALS = new Set([MNR_GCT_STOP_ID]);

export const slimLirrFeed = (decoded) => slimFeed(decoded, LIRR_TERMINALS, true);
export const slimMnrFeed = (decoded) => slimFeed(decoded, MNR_TERMINALS, false);

// The fields of a TrainTime arrival that mapLirr (tracks) and mapTrainTime
// (the fallback and the extension) read. A row that is not an object makes
// nothing in either and is left out.
const TT_FIELDS = ['time', 'direction', 'branch', 'train_num', 'track', 'act_track', 'stops'];
export function slimTrainTime(arrivals) {
  return arrivals.filter((a) => a && typeof a === 'object').map((a) => {
    const row = {};
    for (const k of TT_FIELDS) if (a[k] !== undefined) row[k] = a[k];
    if (a.status && typeof a.status === 'object') row.status = { canceled: a.status.canceled };
    return row;
  });
}
