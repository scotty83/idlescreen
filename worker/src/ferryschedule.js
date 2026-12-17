// NYC Ferry's static schedule (GTFS), the half of the ferry board the live feed
// no longer carries. Since December 2026 the GTFS-RT feed lists only each
// boat's NEXT landing (sometimes also the one it just left) and leaves the rest
// of the trip to this schedule, so a board needs both to see where a boat goes
// after its landing. ferry.js joins the two; this module reads the schedule.
//
// The zip is small (~85 KB, ~480 KB unpacked) and republished often, sometimes
// several times a day, with its trip ids reassigned between editions. So the
// worker reads it itself instead of a bundled copy: a compact form lives in the
// Cache API (never KV, see cached() in index.js), kept 7 days and rechecked with
// a conditional GET once the last check is over 10 minutes old. NYC Ferry's
// host sends an ETag and answers 304 to If-None-Match, so an unchanged
// schedule costs one tiny request per colo per 10 minutes.
//
// Everything here is pure except loadFerrySchedule, which is the one place that
// touches the network or the cache. tools/build-ferry-data.js reads the same zip
// with the same parser, so the bundled landing list and the worker's agree.

export const SCHEDULE_URL = 'https://nycferry.connexionz.net/rtt/public/resource/gtfs.zip';

// The zip is ~85 KB; 5 MB is room for decades of growth and still refuses a
// host that started serving something else. The inflated cap is the same guard
// against a small zip that unpacks into something enormous.
export const MAX_ZIP_BYTES = 5 * 1024 * 1024;
export const MAX_INFLATED_BYTES = 20 * 1024 * 1024;

const KEEP_S = 7 * 86400;
export const RECHECK_MS = 10 * 60 * 1000;
export const RECHECK_FAIL_BACKOFF_S = 300;
const FETCH_TIMEOUT_MS = 10000;

// What a real edition must at least hold, the same floor the builder has always
// used: 25 landings and 1460 ferry trips in December 2026. A zip under it is a
// broken export, and a board is better served by the copy it already has.
export const PLAUSIBLE = Object.freeze({ landings: 20, trips: 500 });

// Ferries only. routes.txt also lists RES and RWS, the Rockaway shuttle buses
// (route_type 3), whose stops are street corners no ferry calls at.
const FERRY_ROUTE_TYPE = '4';

const TZ = 'America/New_York';

// ---------------------------------------------------------------------------
// Zip
// ---------------------------------------------------------------------------

// The few files the join reads. feed_info is optional (it only names the
// edition); the rest are required.
const FILES = ['routes.txt', 'trips.txt', 'stops.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt'];

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

// Inflate one raw-deflate member, refusing to produce more than `limit` bytes.
// A truncated or corrupt stream makes DecompressionStream reject, which lands
// as a throw like every other fault here.
async function inflateRaw(bytes, limit) {
  const reader = new Response(bytes).body.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new Error('zip: entry inflates past the size cap');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

// Reads the named members of a zip (central directory first, as a zip is meant
// to be read; stored and deflated members only) into a { name: text } object.
// Every offset is checked against the buffer before it is read, so a truncated
// or corrupt zip throws instead of reading garbage. A name the zip does not hold
// is simply absent from the answer. Zip64 is refused: nothing this small needs
// it, and its sentinel sizes would otherwise read as 4 GB.
export async function readZip(input, names, { maxInflated = MAX_INFLATED_BYTES } = {}) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  const want = new Set(names);
  // The end-of-central-directory record: 22 bytes plus a comment of up to 64 KB,
  // so it is searched for backwards from the end.
  let eocd = -1;
  for (let i = b.length - 22; i >= 0 && i >= b.length - 22 - 0xffff; i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip: no end of central directory (truncated?)');
  const count = u16(b, eocd + 10);
  const cdSize = u32(b, eocd + 12);
  const cdStart = u32(b, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdStart === 0xffffffff) throw new Error('zip: zip64 is not supported');
  if (cdStart + cdSize > eocd) throw new Error('zip: central directory runs past its end record');
  const out = {};
  let inflated = 0;
  let p = cdStart;
  for (let n = 0; n < count; n++) {
    if (p + 46 > eocd || u32(b, p) !== 0x02014b50) throw new Error('zip: bad central directory entry');
    const method = u16(b, p + 10);
    const compSize = u32(b, p + 20);
    const size = u32(b, p + 24);
    const nameLen = u16(b, p + 28);
    const next = p + 46 + nameLen + u16(b, p + 30) + u16(b, p + 32);
    if (next > eocd) throw new Error('zip: central directory entry runs past its end');
    const local = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    p = next;
    if (!want.has(name)) continue;
    if (compSize === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new Error('zip: zip64 is not supported');
    if (local + 30 > cdStart || u32(b, local) !== 0x04034b50) throw new Error(`zip: bad local header for ${name}`);
    // The local header's own name and extra lengths place the data; its sizes
    // may be zero (a data descriptor follows), so the directory's are used.
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    if (start + compSize > cdStart) throw new Error(`zip: ${name} runs past the end of its data (truncated?)`);
    const data = b.subarray(start, start + compSize);
    let raw;
    if (method === 0) raw = data;
    else if (method === 8) raw = await inflateRaw(data, maxInflated - inflated);
    else throw new Error(`zip: ${name} uses compression method ${method}`);
    if (raw.byteLength !== size) throw new Error(`zip: ${name} unpacked to ${raw.byteLength} bytes, not ${size}`);
    inflated += raw.byteLength;
    if (inflated > maxInflated) throw new Error('zip: members inflate past the size cap');
    out[name] = new TextDecoder().decode(raw);
  }
  return out;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

// RFC 4180: cells may be quoted, a quoted cell may hold commas, line breaks and
// doubled quotes, and lines end in \n or \r\n. NYC Ferry quotes some columns
// and not others, and a stop name with a comma in it would break a split(',').
// A leading byte-order mark is dropped. Blank lines are skipped.
export function parseCsv(text) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    cell = '';
  };
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false;
      } else {
        cell += c;
      }
      i += 1;
    } else if (c === '"') {
      quoted = true;
      i += 1;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
      i += 1;
    } else if (c === '\n' || c === '\r') {
      endRow();
      i += c === '\r' && s[i + 1] === '\n' ? 2 : 1;
    } else {
      cell += c;
      i += 1;
    }
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}

// A CSV with a header line, as objects keyed by column name. Header cells are
// trimmed (some exports pad them); values are kept as given.
export function csvTable(text) {
  const [header = [], ...rows] = parseCsv(text);
  const cols = header.map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? ''])));
}

// "HH:MM:SS" past the service day's start, in seconds. Hours run past 24 for a
// trip that sails after midnight on the previous day's service. null when the
// cell is empty or not a time.
export function gtfsSeconds(hms) {
  const m = /^\s*(\d{1,3}):(\d{2}):(\d{2})\s*$/.exec(hms ?? '');
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

// ---------------------------------------------------------------------------
// The compact schedule
// ---------------------------------------------------------------------------

// The shape kept in the cache and handed to the join, everything a departure
// board needs and nothing else:
//   version   the edition (feed_info's feed_version), '' when absent
//   routes    { routeId: { name, color } }, ferry routes only
//   landings  [{ id, name }] every stop a ferry trip calls at, sorted by name
//   calendar  { serviceId: { days: '1111100' (Mon..Sun), start, end, add: [], drop: [] } }
//             dates as YYYYMMDD; a service named only in calendar_dates has no days
//   trips     [[tripId, routeId, serviceId, headsign, [stopId, secs, stopId, secs, ...]]]
//             the stop list in stop_sequence order, secs past the service day's
//             start (departure_time, else arrival_time; NYC Ferry's are equal)
// Arrays rather than objects for the trips because there are ~1500 of them and
// this is parsed on every cache-missing departures request.
export function compactSchedule(files, { min = PLAUSIBLE } = {}) {
  for (const f of ['routes.txt', 'trips.txt', 'stops.txt', 'stop_times.txt']) {
    if (typeof files[f] !== 'string') throw new Error(`ferry schedule: ${f} missing from the zip`);
  }
  const routes = {};
  for (const r of csvTable(files['routes.txt'])) {
    if (r.route_type.trim() !== FERRY_ROUTE_TYPE) continue;
    routes[r.route_id] = { name: r.route_long_name || r.route_short_name || r.route_id, color: r.route_color.trim().toUpperCase() };
  }
  const tripMeta = new Map();
  for (const t of csvTable(files['trips.txt'])) {
    if (Object.hasOwn(routes, t.route_id)) tripMeta.set(t.trip_id, t);
  }
  const calls = new Map();
  for (const st of csvTable(files['stop_times.txt'])) {
    if (!tripMeta.has(st.trip_id)) continue;
    const secs = gtfsSeconds(st.departure_time) ?? gtfsSeconds(st.arrival_time);
    if (secs === null) continue;
    if (!calls.has(st.trip_id)) calls.set(st.trip_id, []);
    calls.get(st.trip_id).push([Number(st.stop_sequence), st.stop_id, secs]);
  }
  const served = new Set();
  const trips = [];
  for (const [id, list] of calls) {
    if (list.length < 2) continue; // a trip that goes nowhere is no departure
    list.sort((a, b) => a[0] - b[0]);
    const t = tripMeta.get(id);
    const flat = [];
    for (const [, stopId, secs] of list) { flat.push(stopId, secs); served.add(stopId); }
    trips.push([id, t.route_id, t.service_id, t.trip_headsign ?? '', flat]);
  }
  const landings = csvTable(files['stops.txt'])
    .filter((s) => served.has(s.stop_id))
    .map((s) => ({ id: s.stop_id, name: s.stop_name.trim() }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (landings.length < min.landings) throw new Error(`ferry schedule: implausibly few landings (${landings.length})`);
  if (trips.length < min.trips) throw new Error(`ferry schedule: implausibly few trips (${trips.length})`);

  const calendar = {};
  const svc = (id) => (calendar[id] ??= { days: '', start: '', end: '', add: [], drop: [] });
  const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  for (const c of csvTable(files['calendar.txt'] ?? '')) {
    Object.assign(svc(c.service_id), {
      days: DAYS.map((d) => (c[d].trim() === '1' ? '1' : '0')).join(''),
      start: c.start_date.trim(),
      end: c.end_date.trim(),
    });
  }
  for (const d of csvTable(files['calendar_dates.txt'] ?? '')) {
    const type = d.exception_type.trim();
    if (type === '1') svc(d.service_id).add.push(d.date.trim());
    else if (type === '2') svc(d.service_id).drop.push(d.date.trim());
  }
  // An edition whose trips no calendar dates would read as a schedule that never
  // runs, and replace a good stored copy with nothing.
  if (!trips.some(([, , service]) => calendar[service]?.days.includes('1') || calendar[service]?.add.length)) {
    throw new Error('ferry schedule: no service days for any trip');
  }
  const version = csvTable(files['feed_info.txt'] ?? '')[0]?.feed_version?.trim() ?? '';
  return { version, routes, landings, calendar, trips };
}

// The zip's bytes to the compact schedule.
export async function parseFerrySchedule(zipBytes, opts = {}) {
  return compactSchedule(await readZip(zipBytes, FILES, opts), opts);
}

// ---------------------------------------------------------------------------
// Service days
// ---------------------------------------------------------------------------

const ymdOf = (y, m, d) => `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`;
const NY_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});

// New York's wall clock at an instant, as the UTC epoch ms of the same wall time.
function nyWallMs(ms) {
  const p = Object.fromEntries(NY_PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
}

// The New York calendar date (YYYYMMDD) at an instant.
export function nyYmd(ms) {
  const d = new Date(nyWallMs(ms));
  return ymdOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

// The date `days` after a YYYYMMDD date.
export function shiftYmd(ymd, days) {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + days));
  return ymdOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

// Where a service day's times count from, as epoch seconds. GTFS measures them
// from noon minus 12 hours, not from midnight: on the day the clocks change,
// midnight and noon are 23 or 25 hours apart, and a 09:00 sailing is still at
// 09:00 on the wall. Noon is never inside a transition, so its offset is the
// day's.
export function serviceDayStart(ymd) {
  const noonAsUtc = Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)), 12);
  const offset = nyWallMs(noonAsUtc) - noonAsUtc; // New York minus UTC, in ms
  return (noonAsUtc - offset) / 1000 - 12 * 3600;
}

// Whether a service runs on a date: calendar_dates' exceptions first (a date
// added or removed outright), then the weekly pattern inside its date range.
export function serviceRuns(calendar, serviceId, ymd) {
  const c = calendar?.[serviceId];
  if (!c) return false;
  if (c.drop?.includes(ymd)) return false;
  if (c.add?.includes(ymd)) return true;
  if (!c.days || ymd < c.start || ymd > c.end) return false;
  const weekday = (new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)))).getUTCDay() + 6) % 7;
  return c.days[weekday] === '1';
}

// Every scheduled sailing that could matter at nowSec, as absolute times:
// [{ tripId, route, headsign, stops: [{ stopId, t }] }]. Yesterday's service
// is included for its sailings past midnight (times past 24:00), today's and
// tomorrow's for the rest; anything that ended more than `beforeS` ago or
// starts more than `afterS` ahead is left out, since nothing joins to it.
export function scheduledSailings(sched, nowSec, { beforeS = 4 * 3600, afterS = 4 * 3600 } = {}) {
  const today = nyYmd(nowSec * 1000);
  const out = [];
  for (const ymd of [shiftYmd(today, -1), today, shiftYmd(today, 1)]) {
    const base = serviceDayStart(ymd);
    const runs = new Map();
    for (const [tripId, route, service, headsign, flat] of sched?.trips ?? []) {
      if (!runs.has(service)) runs.set(service, serviceRuns(sched.calendar, service, ymd));
      if (!runs.get(service)) continue;
      const first = base + flat[1];
      const last = base + flat[flat.length - 1];
      if (last < nowSec - beforeS || first > nowSec + afterS) continue;
      const stops = [];
      for (let i = 0; i < flat.length; i += 2) stops.push({ stopId: flat[i], t: base + flat[i + 1] });
      out.push({ tripId, route, headsign, stops });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The cache
// ---------------------------------------------------------------------------

// Read a response body, refusing more than `limit` bytes. Content-Length is
// checked first, and the stream is counted too, since that header can lie or be
// absent.
async function readCapped(res, limit) {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new Error(`ferry schedule: zip is ${declared} bytes, over the cap`);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new Error('ferry schedule: zip runs past the size cap');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

// Under the worker's own origin, like every other cache entry (see cached() in
// index.js), so put() stays same-zone.
const scheduleKey = (origin) => new Request(`${origin}/__cache/gtfs/nycferry`);
const failKey = (origin) => new Request(`${origin}/__cache/fail/gtfs-nycferry`);

const CHECKED_AT = 'X-Checked-At';
const ETAG = 'X-Upstream-ETag';
const LAST_MODIFIED = 'X-Upstream-Last-Modified';

// The stored schedule as text, so a 304 can renew its check stamp without
// serializing it again. The upstream's validators ride as headers beside it.
const entry = (text, checkedAt, etag, lastModified) => new Response(text, {
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': `max-age=${KEEP_S}`,
    [CHECKED_AT]: String(checkedAt),
    ...(etag && { [ETAG]: etag }),
    ...(lastModified && { [LAST_MODIFIED]: lastModified }),
  },
});

// The compact schedule for one request. Served from the cache while its last
// check is under RECHECK_MS old; past that, one conditional GET: a 304 only
// renews the stamp, a 200 replaces the copy. A failed recheck keeps serving the
// stored copy and is not tried again for RECHECK_FAIL_BACKOFF_S. With no stored
// copy at all a failure throws, so the departures route serves its own last
// good answer (cached() in index.js). A cache write that fails never costs the
// answer: the next request simply checks again.
//
// now, fetchImpl and min are injectable for tests; the route passes none.
export async function loadFerrySchedule(origin, { now = Date.now, fetchImpl = fetch, min = PLAUSIBLE } = {}) {
  const cache = caches.default;
  let stored = null;
  try {
    const hit = await cache.match(scheduleKey(origin));
    if (hit) {
      const text = await hit.text();
      stored = {
        text,
        data: JSON.parse(text),
        checkedAt: Number(hit.headers.get(CHECKED_AT)) || 0,
        etag: hit.headers.get(ETAG),
        lastModified: hit.headers.get(LAST_MODIFIED),
      };
    }
  } catch {
    stored = null; // an unreadable entry is no entry; the fetch below replaces it
  }
  const t = now();
  if (stored && t - stored.checkedAt < RECHECK_MS) return stored.data;
  if (stored) {
    try {
      if (await cache.match(failKey(origin))) return stored.data;
    } catch { /* no backoff to honour: check now */ }
  }

  const put = async (key, res) => {
    try { await cache.put(key, res); } catch { /* best effort, see above */ }
  };
  try {
    const headers = {};
    if (stored?.etag) headers['If-None-Match'] = stored.etag;
    else if (stored?.lastModified) headers['If-Modified-Since'] = stored.lastModified;
    const res = await fetchImpl(SCHEDULE_URL, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.status === 304 && stored) {
      await put(scheduleKey(origin), entry(stored.text, t, stored.etag, stored.lastModified));
      return stored.data;
    }
    if (!res.ok) throw new Error(`nycferry gtfs ${res.status}`);
    const data = await parseFerrySchedule(await readCapped(res, MAX_ZIP_BYTES), { min });
    await put(scheduleKey(origin), entry(JSON.stringify(data), t, res.headers.get('etag'), res.headers.get('last-modified')));
    return data;
  } catch (err) {
    if (!stored) throw err;
    console.warn(`[ferry] schedule recheck failed, keeping the stored copy: ${String(err?.message ?? err)}`);
    await put(failKey(origin), new Response('1', { headers: { 'Cache-Control': `max-age=${RECHECK_FAIL_BACKOFF_S}` } }));
    return stored.data;
  }
}
