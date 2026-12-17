// Hand-made NYC Ferry GTFS for the ferry tests: a zip writer (stored or
// deflated members, real CRCs) and the CSV text a schedule needs. Small on
// purpose; the real 85 KB zip is exercised outside the suite.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes) {
  const buf = await new Response(new Response(bytes).body.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  return new Uint8Array(buf);
}

// files: { name: text }. Every member deflated unless `stored` lists it.
export async function makeZip(files, { stored = [] } = {}) {
  const enc = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text);
    const nameBytes = enc.encode(name);
    const store = stored.includes(name);
    const data = store ? raw : await deflateRaw(raw);
    const crc = crc32(raw);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, store ? 0 : 8, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, store ? 0 : 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, end];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const hms = (secs) => [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60]
  .map((n) => String(n).padStart(2, '0')).join(':');

const csv = (header, rows) => [header, ...rows.map((r) => r.join(','))].join('\r\n') + '\r\n';

// The text of a schedule. trips: [{ id, route = 'ER', service = '1', headsign, stops: [[stopId, secs], ...] }].
// Routes ER (ferry) and RES (a shuttle bus) always; landings named L<id> unless given.
export function gtfsFiles({
  trips,
  stops,
  calendar = [['1', '1111111', '20200101', '20991231']],
  calendarDates = [],
  shuttleTrips = [],
  version = '20261217',
}) {
  const stopIds = new Set();
  for (const t of [...trips, ...shuttleTrips]) for (const [id] of t.stops) stopIds.add(id);
  const names = stops ?? Object.fromEntries([...stopIds].map((id) => [id, `L${id}`]));
  return {
    'routes.txt': csv('route_id,agency_id,route_short_name,route_long_name,route_type,route_color,route_text_color', [
      ['"ER"', '1', '"ER"', '"East River"', '4', '00839C', 'FFFFFF'],
      ['"RES"', '1', '"RES"', '"Rockaway East"', '3', '00A1E1', 'FFFFFF'],
    ]),
    'trips.txt': csv('route_id,service_id,trip_id,trip_headsign,trip_short_name,direction_id,block_id,shape_id', [
      ...trips.map((t) => [`"${t.route ?? 'ER'}"`, t.service ?? '1', t.id, `"${t.headsign ?? ''}"`, '1', '1', '1', '1']),
      ...shuttleTrips.map((t) => ['"RES"', t.service ?? '1', t.id, '"Rockaway"', '1', '1', '1', '1']),
    ]),
    'stops.txt': csv('stop_id,stop_code,stop_name,stop_lat,stop_lon', Object.entries(names).map(([id, name]) => [id, '""', `"${name}"`, '40.7', '-74.0'])),
    'stop_times.txt': csv('trip_id,arrival_time,departure_time,stop_id,stop_sequence', [...trips, ...shuttleTrips]
      .flatMap((t) => t.stops.map(([id, secs], i) => [t.id, hms(secs), hms(secs), id, i + 1]))),
    'calendar.txt': csv('service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
      calendar.map(([id, days, start, end]) => [id, ...days.split(''), start, end])),
    'calendar_dates.txt': csv('service_id,date,exception_type', calendarDates),
    'feed_info.txt': csv('feed_publisher_name,feed_version', [['"Test"', version]]),
  };
}

// A schedule that clears the worker's plausibility floor (20 landings, 500
// ferry trips) without getting in the way: the filler trips run on a service
// that ended in 2020, so they never sail. `trips` are the ones a case is about, on
// service '1' (every day) unless they say otherwise.
export function plausibleFiles({ trips = [], ...rest } = {}) {
  const filler = Array.from({ length: 500 }, (_, i) => ({
    id: `filler${i}`, service: 'never', headsign: 'Nowhere',
    stops: [[String(100 + (i % 20)), 8 * 3600], [String(100 + ((i + 1) % 20)), 8 * 3600 + 600]],
  }));
  return gtfsFiles({
    trips: [...trips, ...filler],
    calendar: [['1', '1111111', '20200101', '20991231'], ['never', '1111111', '20200101', '20200102']],
    ...rest,
  });
}
