// NYC Ferry departures: the static schedule joined with the live GTFS-Realtime
// trip updates, served as one JSON digest.
//
// The live feed alone stopped being enough in December 2026: it now lists only
// each boat's NEXT landing (sometimes also the one it just left) and leaves the
// rest of the trip to the schedule, so a board reading the feed alone found no
// onward stop at any landing and every card said no departures. So the worker
// reads both (the schedule through ferryschedule.js, the feed with the same
// minimal decoder the boards use for LIRR and Metro-North) and does the join
// here, where the schedule's frequent re-editions are its problem and not a
// bundled file's: trip ids are reassigned between editions, which is how the
// bundled trips map went quietly wrong after July.
//
// Payload: { updatedAt, stale, trips, landings, liveMatched, liveTotal, schedule }
//   trips      [{ tripId, live, route: { name, color } | null, headsign?, stops: [{ stopId, t }] }]
//              t is epoch seconds; a board counts down from it on its own clock
//   landings   [{ id, name }] from the schedule, so a renamed or new landing
//              reads right before the bundled list is rebuilt
//   liveMatched / liveTotal  ferry trips in the feed (cancellations aside), and
//              how many of them found their sailing in the schedule; the health
//              check reads them (worker/src/health.js)
//   schedule   { version, trips } the edition joined against
// updatedAt is the feed's own clock, and stale says that clock has stopped.

import { decodeGtfsRt } from '../../site/js/gtfs.js';
import { WEDGED_S } from './path.js';
import { loadFerrySchedule, scheduledSailings } from './ferryschedule.js';

const FEED = 'https://nycferry.connexionz.net/rtt/public/utility/gtfsrealtime.aspx/tripupdate';

// A live trip belongs to a scheduled sailing only if, besides sharing its trip
// id, the landing it reports is on that sailing and the reported time is within
// this of the scheduled one. The id alone is not enough: ids are reassigned
// between schedule editions, and the same id runs once a day.
export const MATCH_WINDOW_S = 2 * 3600;

// How far ahead a sailing the feed has not reported yet is still listed. The
// feed covers about the next 40 minutes; past that a board has only the
// schedule, and three hours is past the last row any card has room for.
export const SCHEDULE_AHEAD_S = 3 * 3600;

// A sailing due to leave within this, which the feed does not list although it
// lists everything about 40 minutes ahead, is not running.
export const MISSING_SOON_S = 5 * 60;

// A feed listing no ferries while the schedule has had a boat under way this
// long is a suspension (ice, a storm), not a gap: the schedule alone would fill
// the board with boats that are not coming.
export const SUSPENDED_AFTER_S = 10 * 60;

const routeOf = (sched, id) => {
  const r = sched?.routes?.[id];
  return r ? { name: r.name, color: r.color } : null;
};

// The first update that carries a time, as [stopId, t]; null when none does.
// A departure is when the boat leaves; an arrival alone says when it gets in.
function firstTimed(live) {
  for (const u of live.stops) {
    const t = u.departure ?? u.arrival;
    if (!u.skipped && u.stopId && Number.isFinite(t)) return [u.stopId, t];
  }
  return null;
}

// The scheduled sailing a live trip is running, or null. Among the sailings with
// its trip id, one that calls at the trip's first timed landing within
// MATCH_WINDOW_S of the reported time, the closest if several do.
export function matchSailing(live, sailings) {
  const timed = firstTimed(live);
  if (!timed) return null;
  const [stopId, t] = timed;
  let best = null;
  let bestGap = Infinity;
  for (const s of sailings) {
    if (s.tripId !== live.tripId) continue;
    const call = s.stops.find((c) => c.stopId === stopId);
    if (!call) continue;
    const gap = Math.abs(t - call.t);
    if (gap <= MATCH_WINDOW_S && gap < bestGap) { best = s; bestGap = gap; }
  }
  return best;
}

// A matched trip's calls from its first reported landing onward (all of them when
// the feed only names landings it will skip). A landing the
// feed reports goes by the feed: its departure, or else its arrival, but never
// before the scheduled time (a boat that arrives early still waits for its
// departure). A landing it does not report goes by the schedule plus the delay
// carried from the last one it did, never less than the schedule. A skipped
// landing is left out and leaves the delay as it was. Times never run backwards
// along the trip. `short` says the trip skips its last scheduled landing.
export function projectSailing(sailing, live) {
  const updates = new Map();
  for (const u of live.stops) if (u.stopId) updates.set(u.stopId, u);
  const first = sailing.stops.findIndex((c) => updates.get(c.stopId)?.skipped === false);
  const stops = [];
  let delay = 0;
  let prev = -Infinity;
  for (const call of sailing.stops.slice(Math.max(0, first))) {
    const u = updates.get(call.stopId);
    if (u?.skipped) continue;
    const reported = Number.isFinite(u?.departure) ? u.departure
      : Number.isFinite(u?.arrival) ? Math.max(u.arrival, call.t)
        : null;
    let t = reported ?? call.t + delay;
    t = Math.max(t, prev);
    if (reported !== null) delay = Math.max(0, t - call.t);
    prev = t;
    stops.push({ stopId: call.stopId, t });
  }
  const short = updates.get(sailing.stops.at(-1)?.stopId)?.skipped === true;
  return { stops, short };
}

// The join, pure. sched is the compact schedule (ferryschedule.js), decoded the
// feed as decodeGtfsRt gives it, nowSec the request's clock. The feed's clock
// is current when it is no older than WEDGED_S; only then does a sailing's
// ABSENCE from the feed say anything, so the two rules that read absence (a
// sailing due within MISSING_SOON_S, and a suspension) wait on it.
export function joinFerry(sched, decoded, nowSec) {
  const updatedAt = decoded?.timestamp ?? nowSec;
  const stale = nowSec - updatedAt > WEDGED_S;
  const sailings = scheduledSailings(sched, nowSec);
  const landingIds = new Set((sched?.landings ?? []).map((l) => l.id));
  const ferryTripIds = new Set(sailings.map((s) => s.tripId));
  const isFerry = (live) => ferryTripIds.has(live.tripId) || live.stops.some((u) => landingIds.has(u.stopId));

  const taken = new Set(); // sailings the feed accounts for, running or cancelled
  const trips = [];
  let liveTotal = 0;
  let liveMatched = 0;
  for (const live of decoded?.trips ?? []) {
    if (!isFerry(live)) continue; // a Rockaway shuttle bus
    const sailing = matchSailing(live, sailings);
    // An update that reports no time (a cancellation, or only landings it will
    // skip) cannot be placed by its landing, so it speaks for every sailing with
    // its id near now (an id runs once a service day).
    const untimed = sailing || firstTimed(live) ? [] : sailings.filter((s) => s.tripId === live.tripId
      && s.stops[0].t <= nowSec + SCHEDULE_AHEAD_S && s.stops.at(-1).t >= nowSec - MATCH_WINDOW_S);
    if (live.canceled) {
      // No row, and no schedule row in its place either.
      for (const s of sailing ? [sailing] : untimed) taken.add(s);
      continue;
    }
    liveTotal += 1;
    if (untimed.length) {
      // Its skips still count: the scheduled sailing without those landings, if
      // it has yet to leave. One already under way has no time to go by.
      liveMatched += 1;
      for (const s of untimed) {
        taken.add(s);
        if (s.stops[0].t <= nowSec) continue;
        const { stops, short } = projectSailing(s, live);
        if (stops.length) trips.push({ tripId: s.tripId, live: true, route: routeOf(sched, s.route), ...(!short && s.headsign && { headsign: s.headsign }), stops });
      }
      continue;
    }
    if (sailing) {
      liveMatched += 1;
      taken.add(sailing);
      const { stops, short } = projectSailing(sailing, live);
      if (!stops.length) continue;
      trips.push({
        tripId: live.tripId,
        live: true,
        route: routeOf(sched, sailing.route),
        ...(!short && sailing.headsign && { headsign: sailing.headsign }),
        stops,
      });
      continue;
    }
    // No sailing to join to (an id the schedule does not have, or one now
    // running another sailing). The feed's own stops are all there is, and a
    // row needs a landing to leave from and one to go to.
    const stops = live.stops
      .filter((u) => !u.skipped && landingIds.has(u.stopId))
      .map((u) => ({ stopId: u.stopId, t: u.departure ?? u.arrival }))
      .filter((s) => Number.isFinite(s.t));
    if (stops.length >= 2) trips.push({ tripId: live.tripId, live: true, route: null, stops });
  }

  const suspended = !stale && liveTotal === 0
    && sailings.some((s) => s.stops[0].t <= nowSec - SUSPENDED_AFTER_S && s.stops.at(-1).t > nowSec);
  if (!suspended) {
    for (const s of sailings) {
      if (taken.has(s)) continue;
      const first = s.stops[0].t;
      if (first <= nowSec || first > nowSec + SCHEDULE_AHEAD_S) continue;
      if (!stale && first <= nowSec + MISSING_SOON_S) continue;
      trips.push({
        tripId: s.tripId,
        live: false,
        route: routeOf(sched, s.route),
        ...(s.headsign && { headsign: s.headsign }),
        stops: s.stops.map((c) => ({ stopId: c.stopId, t: c.t })),
      });
    }
  }
  trips.sort((a, b) => a.stops[0].t - b.stops[0].t);
  return {
    updatedAt,
    stale,
    trips,
    landings: sched?.landings ?? [],
    liveMatched,
    liveTotal,
    schedule: { version: sched?.version ?? '', trips: sched?.trips?.length ?? 0 },
  };
}

async function fetchFeed() {
  const res = await fetch(FEED, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`nycferry ${res.status}`);
  const decoded = decodeGtfsRt(await res.arrayBuffer());
  // An empty 200 decodes as a feed with no boats, which the join would read as
  // service suspended and blank every board. A real feed, quiet or not, always
  // carries its clock.
  if (!decoded.timestamp) throw new Error('nycferry: feed has no timestamp');
  return decoded;
}

// Both halves at once. Either failing throws, and the route serves its last
// good digest (cached() in index.js); the schedule half only throws when it
// has no stored copy to fall back on (see loadFerrySchedule).
export async function fetchFerryDepartures(origin, { now = Date.now } = {}) {
  const [decoded, sched] = await Promise.all([fetchFeed(), loadFerrySchedule(origin, { now })]);
  const digest = joinFerry(sched, decoded, Math.floor(now() / 1000));
  // Prefixed on the wire so a board still running the previous site code cannot
  // look a reassigned id up in its bundled July trips map and name the wrong
  // boat: an unknown id goes by the last landing's name there. Nothing on the
  // current site reads the id.
  return { ...digest, trips: digest.trips.map((t) => ({ ...t, tripId: `nyc:${t.tripId}` })) };
}
