// NYC Ferry: the static schedule (worker/src/ferryschedule.js) joined with the
// live feed (worker/src/ferry.js). Since December 2026 the feed lists only each
// boat's next landing, so the schedule supplies the rest of every trip.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import GtfsRt from 'gtfs-realtime-bindings';
import worker from '../../worker/src/index.js';
import {
  readZip, parseCsv, csvTable, gtfsSeconds, compactSchedule, parseFerrySchedule, serviceRuns, serviceDayStart,
  scheduledSailings, nyYmd, loadFerrySchedule, SCHEDULE_URL, RECHECK_MS, RECHECK_FAIL_BACKOFF_S, PLAUSIBLE,
} from '../../worker/src/ferryschedule.js';
import { joinFerry, matchSailing, projectSailing } from '../../worker/src/ferry.js';
import { makeZip, gtfsFiles, plausibleFiles } from './fixtures/ferry-gtfs.js';

const ctx = { waitUntil() {}, passThroughOnException() {} };
const call = (path) => worker.fetch(new Request(`https://api.test${path}`), env, ctx);
const TINY = { landings: 1, trips: 1 };

// ---------------------------------------------------------------------------
// The zip and the CSV
// ---------------------------------------------------------------------------

describe('readZip', () => {
  const files = { 'a.txt': 'alpha,beta\n1,2\n', 'b.txt': 'stored as is', 'c.txt': 'never asked for' };

  it('reads deflated and stored members, and only the ones asked for', async () => {
    const zip = await makeZip(files, { stored: ['b.txt'] });
    const out = await readZip(zip, ['a.txt', 'b.txt', 'missing.txt']);
    expect(out).toEqual({ 'a.txt': 'alpha,beta\n1,2\n', 'b.txt': 'stored as is' });
  });

  it('throws on a truncated zip instead of reading past it', async () => {
    const zip = await makeZip(files);
    await expect(readZip(zip.subarray(0, zip.length - 30), ['a.txt'])).rejects.toThrow(/zip:/);
    await expect(readZip(zip.subarray(0, 40), ['a.txt'])).rejects.toThrow(/end of central directory/);
    await expect(readZip(new Uint8Array(0), ['a.txt'])).rejects.toThrow(/zip:/);
  });

  it('throws on a member whose data was cut short or mangled', async () => {
    const zip = await makeZip({ 'a.txt': 'x'.repeat(2000) });
    // Keep the directory but hand it a member that ends early: everything after
    // the first 40 bytes of data is gone, while the directory still promises it.
    const cut = new Uint8Array(zip);
    cut.fill(0xff, 40, 50);
    await expect(readZip(cut, ['a.txt'])).rejects.toThrow();
  });

  it('refuses a member that inflates past the cap', async () => {
    const zip = await makeZip({ 'big.txt': '0'.repeat(200_000) });
    await expect(readZip(zip, ['big.txt'], { maxInflated: 50_000 })).rejects.toThrow(/size cap/);
    expect((await readZip(zip, ['big.txt']))['big.txt']).toHaveLength(200_000);
  });
});

describe('parseCsv', () => {
  it('reads quoted cells, commas and quotes inside them, and CRLF lines', () => {
    expect(parseCsv('a,"b, with comma","say ""hi"""\r\n1,,3\r\n')).toEqual([
      ['a', 'b, with comma', 'say "hi"'],
      ['1', '', '3'],
    ]);
  });
  it('keeps a line break inside quotes, drops a byte-order mark and blank lines', () => {
    expect(parseCsv('﻿name,note\n"x","two\nlines"\n\n')).toEqual([['name', 'note'], ['x', 'two\nlines']]);
  });
  it('reads a header table into objects, header cells trimmed', () => {
    expect(csvTable('stop_id, stop_name\n4,"Hunters Point South"\n')).toEqual([{ stop_id: '4', stop_name: 'Hunters Point South' }]);
  });
  it('reads GTFS times, past 24:00 included', () => {
    expect(gtfsSeconds('06:06:00')).toBe(21960);
    expect(gtfsSeconds('25:10:30')).toBe(90630);
    expect(gtfsSeconds('')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The compact schedule and its service days
// ---------------------------------------------------------------------------

describe('compactSchedule', () => {
  const files = gtfsFiles({
    trips: [
      { id: '159', headsign: 'East 34th Street', stops: [['87', 50000], ['4', 50600], ['17', 51000]] },
      { id: '160', headsign: 'Wall St./Pier 11', stops: [['17', 52000], ['87', 53000]] },
    ],
    shuttleTrips: [{ id: '2565', stops: [['62', 50000], ['61', 50120]] }],
    stops: { 87: 'Wall St/Pier 11', 4: 'Hunters Point South', 17: 'East 34th Street', 62: 'Beach Channel Dr/Beach 36th Street', 61: 'Beach 41st, "east"' },
    calendarDates: [['1', '20261225', '2'], ['2', '20270101', '1']],
  });

  it('keeps ferries only, with their landings sorted by name', () => {
    const s = compactSchedule(files, { min: TINY });
    expect(Object.keys(s.routes)).toEqual(['ER']); // RES is a shuttle bus (route_type 3)
    expect(s.routes.ER).toEqual({ name: 'East River', color: '00839C' });
    expect(s.landings).toEqual([
      { id: '17', name: 'East 34th Street' },
      { id: '4', name: 'Hunters Point South' },
      { id: '87', name: 'Wall St/Pier 11' },
    ]);
    expect(s.trips).toEqual([
      ['159', 'ER', '1', 'East 34th Street', ['87', 50000, '4', 50600, '17', 51000]],
      ['160', 'ER', '1', 'Wall St./Pier 11', ['17', 52000, '87', 53000]],
    ]);
    expect(s.version).toBe('20261217');
  });

  it('orders a trip\'s calls by stop_sequence, not by file order', () => {
    const f = { ...files };
    const [head, ...lines] = f['stop_times.txt'].trim().split('\r\n');
    f['stop_times.txt'] = [head, ...lines.reverse()].join('\r\n');
    expect(compactSchedule(f, { min: TINY }).trips.find((t) => t[0] === '159')[4]).toEqual(['87', 50000, '4', 50600, '17', 51000]);
  });

  it('keeps the calendar and its exceptions, including a service named only by an exception', () => {
    const s = compactSchedule(files, { min: TINY });
    expect(s.calendar['1']).toEqual({ days: '1111111', start: '20200101', end: '20991231', add: [], drop: ['20261225'] });
    expect(s.calendar['2']).toEqual({ days: '', start: '', end: '', add: ['20270101'], drop: [] });
  });

  it('throws on a schedule with no service days, which would otherwise never sail', () => {
    const { 'calendar.txt': _c, 'calendar_dates.txt': _d, ...bare } = files;
    expect(() => compactSchedule(bare, { min: TINY })).toThrow(/no service days/);
    // calendar_dates alone is a legitimate way to publish one.
    const datesOnly = { ...bare, 'calendar_dates.txt': 'service_id,date,exception_type\r\n1,20261217,1\r\n' };
    expect(compactSchedule(datesOnly, { min: TINY }).trips).toHaveLength(2);
  });

  it('throws on an implausibly small schedule, as the builder always has', () => {
    expect(() => compactSchedule(files)).toThrow(/implausibly few landings/);
    expect(PLAUSIBLE).toEqual({ landings: 20, trips: 500 });
  });

  it('reads the same out of a zip', async () => {
    const s = await parseFerrySchedule(await makeZip(files), { min: TINY });
    expect(s.trips).toHaveLength(2);
    expect(s.landings).toHaveLength(3);
  });
});

describe('service days (America/New_York)', () => {
  const cal = {
    weekdays: { days: '1111100', start: '20261201', end: '20261231', add: [], drop: ['20261224'] },
    holiday: { days: '', start: '', end: '', add: ['20261225'], drop: [] },
  };
  it('runs a service on its weekdays inside its range, minus and plus its exceptions', () => {
    expect(serviceRuns(cal, 'weekdays', '20261217')).toBe(true); // a Thursday
    expect(serviceRuns(cal, 'weekdays', '20261219')).toBe(false); // a Saturday
    expect(serviceRuns(cal, 'weekdays', '20261224')).toBe(false); // removed by exception
    expect(serviceRuns(cal, 'weekdays', '20270104')).toBe(false); // past its end
    expect(serviceRuns(cal, 'holiday', '20261225')).toBe(true); // added by exception
    expect(serviceRuns(cal, 'holiday', '20261226')).toBe(false);
    expect(serviceRuns(cal, 'nope', '20261217')).toBe(false);
  });

  const wall = (sec) => new Date(sec * 1000).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false });
  it('counts times from noon minus 12 hours, so a 09:00 sailing is at 09:00 on a DST day', () => {
    // Spring forward (2027-03-14) and fall back (2026-11-01): midnight and noon
    // are 23 and 25 hours apart, and counting from midnight would put every
    // sailing an hour off.
    for (const ymd of ['20270314', '20261101', '20261217']) {
      expect(wall(serviceDayStart(ymd) + 9 * 3600), ymd).toBe('09:00:00');
      expect(wall(serviceDayStart(ymd) + 21 * 3600 + 39 * 60), ymd).toBe('21:39:00');
    }
    // An ordinary day starts at midnight.
    expect(serviceDayStart('20261217')).toBe(Date.UTC(2026, 11, 17, 5) / 1000);
  });

  it('places yesterday\'s past-midnight sailings, today\'s and tomorrow\'s', () => {
    const sched = {
      calendar: { 1: { days: '1111111', start: '20200101', end: '20991231', add: [], drop: [] } },
      trips: [
        ['late', 'ER', '1', 'X', ['17', 24 * 3600 + 15 * 60, '87', 24 * 3600 + 40 * 60]], // 24:15 on the day before
        ['early', 'ER', '1', 'Y', ['17', 6 * 3600, '87', 6 * 3600 + 600]],
      ],
    };
    // 00:20 on 2026-12-17 in New York.
    const now = Date.UTC(2026, 11, 17, 5, 20) / 1000;
    expect(nyYmd(now * 1000)).toBe('20261217');
    const got = scheduledSailings(sched, now, { beforeS: 3600, afterS: 7 * 3600 });
    expect(got.map((s) => [s.tripId, wall(s.stops[0].t)])).toEqual([
      ['late', '00:15:00'], // yesterday's service, still under way
      ['early', '06:00:00'], // today's
    ]);
  });
});

// ---------------------------------------------------------------------------
// The join
// ---------------------------------------------------------------------------

// 2026-12-17, a Thursday, in New York. DAY is the service day's start.
const DAY = Date.UTC(2026, 11, 17, 5) / 1000;
const at = (h, m = 0, s = 0) => DAY + h * 3600 + m * 60 + s;
const NOW = at(14);
const secs = (h, m = 0) => h * 3600 + m * 60;
const SCHED = {
  version: 'test',
  routes: { ER: { name: 'East River', color: '00839C' } },
  landings: [{ id: '17', name: 'East 34th Street' }, { id: '4', name: 'Hunters Point South' }, { id: '18', name: 'Greenpoint' }, { id: '87', name: 'Wall St/Pier 11' }],
  calendar: { 1: { days: '1111111', start: '20200101', end: '20991231', add: [], drop: [] } },
  trips: [
    ['A', 'ER', '1', 'Wall St./Pier 11', ['17', secs(14, 10), '4', secs(14, 18), '18', secs(14, 26), '87', secs(14, 40)]],
    ['B', 'ER', '1', 'Wall St./Pier 11', ['17', secs(14, 30), '87', secs(14, 50)]],
    ['C', 'ER', '1', 'Wall St./Pier 11', ['17', secs(14, 3), '87', secs(14, 23)]], // due within 5 minutes
    ['D', 'ER', '1', 'Wall St./Pier 11', ['17', secs(17, 30), '87', secs(17, 50)]], // past three hours
    ['E', 'ER', '1', 'East 34th Street', ['87', secs(13, 30), '17', secs(14, 20)]], // under way since 13:30
  ],
};
const feed = (trips, timestamp = NOW - 30) => ({ timestamp, trips });
const live = (tripId, stops, extra = {}) => ({
  tripId, routeId: '', canceled: false,
  stops: stops.map(([stopId, u]) => ({ stopId, arrival: null, departure: null, skipped: false, ...u })),
  ...extra,
});
const byId = (d, id) => d.trips.find((t) => t.tripId === id);
const times = (t) => t.stops.map((s) => [s.stopId, s.t]);
// E reports in on every feed below unless a case is about it, so the suspension
// rule (no ferries listed at all) stays out of the cases about something else.
const E_LIVE = live('E', [['17', { arrival: at(14, 20) }]]);

describe('joinFerry', () => {
  it('runs a matched trip from its first reported landing, carrying the delay onward', () => {
    const d = joinFerry(SCHED, feed([live('A', [['4', { arrival: at(14, 20), departure: at(14, 22) }]]), E_LIVE]), NOW);
    expect(byId(d, 'A')).toEqual({
      tripId: 'A', live: true, route: { name: 'East River', color: '00839C' }, headsign: 'Wall St./Pier 11',
      stops: [{ stopId: '4', t: at(14, 22) }, { stopId: '18', t: at(14, 30) }, { stopId: '87', t: at(14, 44) }],
    });
  });

  it('holds a boat that arrives early to its scheduled departure, and carries no negative delay', () => {
    const early = joinFerry(SCHED, feed([live('A', [['4', { arrival: at(14, 15) }]]), E_LIVE]), NOW);
    expect(times(byId(early, 'A'))).toEqual([['4', at(14, 18)], ['18', at(14, 26)], ['87', at(14, 40)]]);
    const leftEarly = joinFerry(SCHED, feed([live('A', [['4', { departure: at(14, 16) }]]), E_LIVE]), NOW);
    expect(times(byId(leftEarly, 'A'))).toEqual([['4', at(14, 16)], ['18', at(14, 26)], ['87', at(14, 40)]]);
  });

  it('leaves a skipped landing out without touching the delay, and drops the headsign when the last is skipped', () => {
    const d = joinFerry(SCHED, feed([live('A', [
      ['4', { departure: at(14, 22) }], ['18', { skipped: true }],
    ]), E_LIVE]), NOW);
    expect(times(byId(d, 'A'))).toEqual([['4', at(14, 22)], ['87', at(14, 44)]]);
    expect(byId(d, 'A').headsign).toBe('Wall St./Pier 11');
    const cut = joinFerry(SCHED, feed([live('A', [['4', { departure: at(14, 22) }], ['87', { skipped: true }]]), E_LIVE]), NOW);
    expect(times(byId(cut, 'A'))).toEqual([['4', at(14, 22)], ['18', at(14, 30)]]);
    expect(byId(cut, 'A')).not.toHaveProperty('headsign');
  });

  it('never runs a trip\'s times backwards', () => {
    const d = joinFerry(SCHED, feed([live('A', [['4', { departure: at(14, 30) }], ['18', { departure: at(14, 25) }]]), E_LIVE]), NOW);
    expect(times(byId(d, 'A'))).toEqual([['4', at(14, 30)], ['18', at(14, 30)], ['87', at(14, 44)]]);
  });

  it('honours a skip that comes with no time, without losing the rest of the sailing', () => {
    const d = joinFerry(SCHED, feed([live('A', [['4', { skipped: true }]]), E_LIVE]), NOW);
    expect(times(byId(d, 'A'))).toEqual([['17', at(14, 10)], ['18', at(14, 26)], ['87', at(14, 40)]]);
    expect(d.trips.filter((t) => t.tripId === 'A')).toHaveLength(1); // and no schedule row beside it
    // A boat already under way with no time to go by is no row at all.
    const underway = joinFerry(SCHED, feed([live('E', [['17', { skipped: true }]])]), NOW);
    expect(byId(underway, 'E')).toBeUndefined();
  });

  it('leaves a cancelled sailing off entirely, with no schedule row in its place', () => {
    const timed = joinFerry(SCHED, feed([live('B', [['17', { departure: at(14, 30) }]], { canceled: true }), E_LIVE]), NOW);
    expect(byId(timed, 'B')).toBeUndefined();
    const untimed = joinFerry(SCHED, feed([live('B', [], { canceled: true }), E_LIVE]), NOW);
    expect(byId(untimed, 'B')).toBeUndefined();
    expect(untimed.liveTotal).toBe(1); // a cancellation is not a boat in service
    // Without the cancellation, B is a schedule row.
    expect(byId(joinFerry(SCHED, feed([E_LIVE]), NOW), 'B')).toMatchObject({ live: false });
  });

  it('lists a sailing the feed has not reported yet by its schedule, up to three hours out', () => {
    const d = joinFerry(SCHED, feed([E_LIVE]), NOW);
    expect(byId(d, 'B')).toEqual({
      tripId: 'B', live: false, route: { name: 'East River', color: '00839C' }, headsign: 'Wall St./Pier 11',
      stops: [{ stopId: '17', t: at(14, 30) }, { stopId: '87', t: at(14, 50) }],
    });
    expect(byId(d, 'D')).toBeUndefined(); // 3.5 h out
    expect(byId(d, 'A')).toMatchObject({ live: false }); // 10 minutes out, not reported yet
  });

  it('leaves out an unreported sailing due within five minutes, unless the feed\'s clock has stopped', () => {
    expect(byId(joinFerry(SCHED, feed([E_LIVE]), NOW), 'C')).toBeUndefined();
    const wedged = joinFerry(SCHED, feed([E_LIVE], NOW - 16 * 60), NOW);
    expect(wedged.stale).toBe(true);
    expect(byId(wedged, 'C')).toMatchObject({ live: false });
  });

  it('shows no schedule rows while service is suspended (no ferries listed, a boat due under way 10+ minutes)', () => {
    const quiet = joinFerry(SCHED, feed([]), NOW);
    expect(quiet.liveTotal).toBe(0);
    expect(quiet.trips).toEqual([]);
    // A feed that only lists shuttles or cancellations says the same.
    const shuttle = live('2565', [['62', { departure: at(14, 5) }], ['61', { arrival: at(14, 7) }]]);
    expect(joinFerry(SCHED, feed([shuttle, live('B', [], { canceled: true })]), NOW).trips).toEqual([]);
    // But a stopped feed clock says nothing about service...
    expect(joinFerry(SCHED, feed([], NOW - 16 * 60), NOW).trips.length).toBeGreaterThan(0);
    // ...and before the first boat has been out ten minutes an empty feed is
    // just early: E left at 13:30, so at 13:35 nothing has been under way long.
    expect(byId(joinFerry(SCHED, feed([], at(13, 35)), at(13, 35)), 'A')).toMatchObject({ live: false });
  });

  it('does not join a live trip to a sailing that only shares its id (reassigned ids, the wrong day)', () => {
    // Same id, a landing A never calls at.
    const elsewhere = live('A', [['99', { departure: at(14, 12) }], ['98', { arrival: at(14, 40) }]]);
    expect(matchSailing(elsewhere, scheduledSailings(SCHED, NOW))).toBeNull();
    // Same id and landing, but hours from A's time there.
    const lateDay = live('A', [['4', { departure: at(19, 0) }], ['87', { arrival: at(19, 30) }]]);
    expect(matchSailing(lateDay, scheduledSailings(SCHED, NOW))).toBeNull();
    const d = joinFerry(SCHED, feed([lateDay, E_LIVE]), NOW);
    // The live boat keeps its own two landings, with no route it cannot vouch
    // for, and A's sailing stays a schedule row.
    expect(d.trips.filter((t) => t.tripId === 'A')).toEqual([
      expect.objectContaining({ live: false }),
      { tripId: 'A', live: true, route: null, stops: [{ stopId: '4', t: at(19, 0) }, { stopId: '87', t: at(19, 30) }] },
    ]);
    expect(d.liveMatched).toBe(1);
    expect(d.liveTotal).toBe(2);
  });

  it('drops an unmatched live trip with fewer than two landings, and shuttle buses always', () => {
    const one = live('Z', [['4', { departure: at(14, 20) }]]);
    const shuttle = live('2565', [['62', { departure: at(14, 5) }], ['61', { arrival: at(14, 7) }]]);
    const d = joinFerry(SCHED, feed([one, shuttle, E_LIVE]), NOW);
    expect(byId(d, 'Z')).toBeUndefined();
    expect(byId(d, '2565')).toBeUndefined();
    expect(d.liveTotal).toBe(2); // Z and E; the shuttle is not a ferry
  });

  it('carries the landings, the counts, the edition and the feed\'s clock', () => {
    const d = joinFerry(SCHED, feed([live('A', [['4', { departure: at(14, 22) }]]), E_LIVE], NOW - 30), NOW);
    expect(d).toMatchObject({
      updatedAt: NOW - 30, stale: false, landings: SCHED.landings, liveMatched: 2, liveTotal: 2,
      schedule: { version: 'test', trips: 5 },
    });
    // Sorted by when each trip first calls.
    expect(d.trips.map((t) => t.tripId)).toEqual(['E', 'A', 'B']);
    expect(joinFerry(SCHED, feed([E_LIVE], NOW - 15 * 60 - 1), NOW).stale).toBe(true);
    expect(joinFerry(SCHED, feed([E_LIVE], NOW - 15 * 60), NOW).stale).toBe(false);
  });

  it('projects a sailing with no reported time from its schedule (NO_DATA stops)', () => {
    const [a] = scheduledSailings(SCHED, NOW).filter((s) => s.tripId === 'A');
    const out = projectSailing(a, live('A', [['18', {}]]));
    expect(out.stops).toEqual([{ stopId: '18', t: at(14, 26) }, { stopId: '87', t: at(14, 40) }]);
  });
});

// ---------------------------------------------------------------------------
// The schedule's cache
// ---------------------------------------------------------------------------

describe('loadFerrySchedule', () => {
  const FILES = gtfsFiles({ trips: [{ id: '1', headsign: 'Wall St', stops: [['17', 50000], ['87', 51000]] }] });
  let n = 0;
  let origin;
  beforeEach(() => { n += 1; origin = `https://sched${n}.test`; });

  // A fake upstream: answers 304 to the right If-None-Match, a fresh zip
  // otherwise, or whatever a case queues up.
  const upstream = async (files = FILES, etag = '"v1"') => {
    const zip = await makeZip(files);
    const seen = [];
    const queue = [];
    const fetchImpl = vi.fn(async (url, init) => {
      const inm = new Headers(init?.headers).get('If-None-Match');
      seen.push({ url, inm });
      if (queue.length) return queue.shift()();
      if (inm && inm === etag) return new Response(null, { status: 304 });
      return new Response(zip, { status: 200, headers: { ETag: etag, 'Content-Length': String(zip.length) } });
    });
    return { fetchImpl, seen, queue };
  };

  it('fetches once, then serves the stored copy for ten minutes', async () => {
    const up = await upstream();
    let t = 1_000_000;
    const now = () => t;
    const first = await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    expect(first.trips).toHaveLength(1);
    expect(up.seen).toEqual([{ url: SCHEDULE_URL, inm: null }]);
    t += RECHECK_MS - 1;
    expect(await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY })).toEqual(first);
    expect(up.seen).toHaveLength(1);
  });

  it('rechecks with If-None-Match after ten minutes, and a 304 only renews the check', async () => {
    const up = await upstream();
    let t = 1_000_000;
    const now = () => t;
    const first = await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    t += RECHECK_MS;
    expect(await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY })).toEqual(first);
    expect(up.seen[1]).toEqual({ url: SCHEDULE_URL, inm: '"v1"' });
    t += RECHECK_MS - 1; // ten minutes from the RECHECK, not from the first fetch
    await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    expect(up.seen).toHaveLength(2);
  });

  it('replaces the copy when a new edition comes back', async () => {
    const up = await upstream();
    let t = 1_000_000;
    const now = () => t;
    await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    const next = await makeZip(gtfsFiles({ trips: [{ id: '9', stops: [['17', 1], ['4', 2]] }, { id: '10', stops: [['4', 3], ['87', 4]] }], version: '20261218' }));
    up.queue.push(() => new Response(next, { status: 200, headers: { ETag: '"v2"' } }));
    t += RECHECK_MS;
    const fresh = await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    expect(fresh.version).toBe('20261218');
    expect(fresh.trips.map((x) => x[0])).toEqual(['9', '10']);
  });

  it('keeps serving the stored copy when a recheck fails, and waits five minutes before the next', async () => {
    const up = await upstream();
    let t = 1_000_000;
    const now = () => t;
    const first = await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    up.queue.push(() => new Response('down', { status: 503 }));
    t += RECHECK_MS;
    expect(await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY })).toEqual(first);
    expect(await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY })).toEqual(first);
    expect(up.seen).toHaveLength(2); // the second call honoured the backoff
    const backoff = await caches.default.match(new Request(`${origin}/__cache/fail/gtfs-nycferry`));
    expect(backoff.headers.get('Cache-Control')).toBe(`max-age=${RECHECK_FAIL_BACKOFF_S}`);
    // The Cache API ages that entry out on its own clock; gone, the next call rechecks.
    await caches.default.delete(new Request(`${origin}/__cache/fail/gtfs-nycferry`));
    await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    expect(up.seen).toHaveLength(3);
  });

  it('a garbled new edition counts as a failed recheck, not a new copy', async () => {
    const up = await upstream();
    let t = 1_000_000;
    const now = () => t;
    const first = await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY });
    up.queue.push(() => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { ETag: '"v2"' } }));
    t += RECHECK_MS;
    expect(await loadFerrySchedule(origin, { now, fetchImpl: up.fetchImpl, min: TINY })).toEqual(first);
  });

  it('throws with no stored copy, so the route serves its own last good answer', async () => {
    const down = vi.fn(async () => new Response('down', { status: 502 }));
    await expect(loadFerrySchedule(origin, { fetchImpl: down, min: TINY })).rejects.toThrow(/502/);
    const tiny = await upstream();
    await expect(loadFerrySchedule(origin, { fetchImpl: tiny.fetchImpl })).rejects.toThrow(/implausibly few/);
  });

  it('refuses a download over the size cap', async () => {
    const huge = vi.fn(async () => new Response(new Uint8Array(16), { status: 200, headers: { 'Content-Length': String(6 * 1024 * 1024) } }));
    await expect(loadFerrySchedule(origin, { fetchImpl: huge, min: TINY })).rejects.toThrow(/over the cap/);
  });

  it('never drops the answer when the cache write fails', async () => {
    const up = await upstream();
    const put = vi.spyOn(caches.default, 'put').mockRejectedValue(new Error('cache full'));
    try {
      const s = await loadFerrySchedule(origin, { fetchImpl: up.fetchImpl, min: TINY });
      expect(s.trips).toHaveLength(1);
    } finally {
      put.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

describe('GET /ferry/departures', () => {
  const { FeedMessage } = GtfsRt.transit_realtime;
  const keys = ['https://api.test/__cache/fresh/ferry2', 'https://api.test/__cache/stale/ferry2', 'https://api.test/__cache/fail/ferry2',
    'https://api.test/__cache/gtfs/nycferry', 'https://api.test/__cache/fail/gtfs-nycferry'];
  const clear = () => Promise.all(keys.map((k) => caches.default.delete(new Request(k))));
  beforeEach(clear);
  afterEach(async () => { vi.unstubAllGlobals(); await clear(); });

  // Seconds into today's New York service day, so the case's trip sits a few
  // minutes from the real clock whenever the suite runs.
  const nowSec = () => Math.floor(Date.now() / 1000);
  const intoDay = (t) => t - serviceDayStart(nyYmd(t * 1000));

  const stub = (zip, feedBuf) => {
    const urls = [];
    vi.stubGlobal('fetch', vi.fn(async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      urls.push(url);
      if (url.includes('gtfs.zip')) return new Response(zip, { status: 200, headers: { ETag: '"e1"' } });
      if (url.includes('gtfsrealtime.aspx')) return new Response(feedBuf, { status: 200 });
      throw new Error(`unmocked ${url}`);
    }));
    return urls;
  };

  it('joins the live feed to the schedule and serves the whole trip', async () => {
    const t0 = nowSec();
    const s = intoDay(t0);
    const zip = await makeZip(plausibleFiles({ trips: [
      { id: '184', headsign: 'East 34th Street', stops: [['87', s + 600], ['20', s + 1080], ['17', s + 1800]] },
    ] }));
    const buf = FeedMessage.encode(FeedMessage.create({
      header: { gtfsRealtimeVersion: '2.0', timestamp: t0 - 20 },
      entity: [{ id: '1', tripUpdate: { trip: { tripId: '184' }, stopTimeUpdate: [
        { stopId: '87', departure: { time: t0 + 660 } }, // a minute late
      ] } }],
    })).finish();
    const urls = stub(zip, buf);
    const res = await call('/ferry/departures');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(urls.some((u) => u.includes('gtfs.zip')) && urls.some((u) => u.includes('gtfsrealtime.aspx'))).toBe(true);
    expect(body).toMatchObject({ updatedAt: t0 - 20, stale: false, liveMatched: 1, liveTotal: 1, schedule: { version: '20261217', trips: 501 } });
    expect(body.landings).toHaveLength(23);
    expect(body.trips).toEqual([{
      tripId: 'nyc:184', live: true, route: { name: 'East River', color: '00839C' }, headsign: 'East 34th Street',
      stops: [{ stopId: '87', t: t0 + 660 }, { stopId: '20', t: t0 + 1140 }, { stopId: '17', t: t0 + 1860 }],
    }]);
  });

  it('an empty 200 from the feed is a failure, not a suspended service', async () => {
    stub(await makeZip(plausibleFiles()), new Uint8Array(0));
    expect((await call('/ferry/departures')).status).toBe(502);
  });

  it('never caches past the moment the feed\'s clock counts as stopped', async () => {
    const t0 = nowSec();
    const zip = await makeZip(plausibleFiles());
    const buf = FeedMessage.encode(FeedMessage.create({ header: { gtfsRealtimeVersion: '2.0', timestamp: t0 - 14 * 60 }, entity: [] })).finish();
    stub(zip, buf);
    const res = await call('/ferry/departures');
    expect((await res.clone().json()).stale).toBe(false);
    const ttl = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control'))[1]);
    expect(ttl).toBeGreaterThanOrEqual(58);
    expect(ttl).toBeLessThanOrEqual(61);
  });

  it('a feed whose clock stopped is served stale, at the plain TTL', async () => {
    const t0 = nowSec();
    const zip = await makeZip(plausibleFiles());
    const buf = FeedMessage.encode(FeedMessage.create({ header: { gtfsRealtimeVersion: '2.0', timestamp: t0 - 40 * 60 }, entity: [] })).finish();
    stub(zip, buf);
    const res = await call('/ferry/departures');
    expect((await res.json()).stale).toBe(true);
    expect(res.headers.get('cache-control')).toBe('public, max-age=90');
  });

  it('with no schedule to be had, serves the last good digest rather than half an answer', async () => {
    const t0 = nowSec();
    const buf = FeedMessage.encode(FeedMessage.create({ header: { gtfsRealtimeVersion: '2.0', timestamp: t0 }, entity: [] })).finish();
    vi.stubGlobal('fetch', vi.fn(async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      return url.includes('gtfs.zip') ? new Response('down', { status: 503 }) : new Response(buf, { status: 200 });
    }));
    const res = await call('/ferry/departures');
    expect(res.status).toBe(502); // nothing stored yet: cached() has no last good either
  });
});
