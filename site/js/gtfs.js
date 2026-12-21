// Minimal GTFS-Realtime decoder covering exactly the subset the signage
// widgets need (trip updates with stop arrival/departure times, plus the
// verdicts that take a trip or a stop off the board). Verified in
// tests against the official gtfs-realtime-bindings as an oracle, which stays
// a dev-only dependency so the shipped page carries no protobuf library.
//
// Wire format subset: varint (wiretype 0) and length-delimited (wiretype 2).
// Field numbers, per gtfs-realtime.proto:
//   FeedMessage: header=1, entity=2
//   FeedHeader: timestamp=3
//   FeedEntity: is_deleted=2, trip_update=3
//   TripUpdate: trip=1, stop_time_update=2
//   TripDescriptor: trip_id=1, schedule_relationship=4, route_id=5
//   StopTimeUpdate: arrival=2, departure=3, stop_id=4, schedule_relationship=5
//   StopTimeEvent: time=2
//
// The verdicts decode as plain facts: trip.canceled (the trip's relationship
// is CANCELED=3 or DELETED=7) and stop.skipped (SKIPPED=1). A deleted entity
// is left out. NO_DATA (2) is not a verdict: LIRR sends many such stops with
// no times, and they are still scheduled calls.

// Bounds: every read stays inside the enclosing message's [start, end), and a
// varint is at most 10 bytes (a full 64-bit value). A truncated or corrupt feed
// throws instead of reading past the buffer (undefined bytes decode as 0 and
// the scan never advances) or chasing a length that lands outside its parent.
// Every caller already treats a throw as a failed fetch: the LIRR and
// Metro-North routes in the worker's held() (rail.js), the ferry route in its
// cached().
const MAX_VARINT_BYTES = 10;

function readVarint(buf, pos, end) {
  let result = 0n;
  let shift = 0n;
  for (let n = 0; n < MAX_VARINT_BYTES; n++) {
    if (pos.i >= end) throw new Error('gtfs: varint runs past the end of its message');
    const byte = buf[pos.i++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return result;
    shift += 7n;
  }
  throw new Error('gtfs: varint longer than 10 bytes');
}

// Iterates fields of a message in buf[start, end); calls onField(fieldNo,
// value) where value is a bigint for varints or a [from, to) subrange for
// length-delimited fields. Skips fixed32/fixed64 and unknown fields.
function scanMessage(buf, start, end, onField) {
  const pos = { i: start };
  const skip = (n) => {
    if (pos.i + n > end) throw new Error('gtfs: fixed-width field runs past the end of its message');
    pos.i += n;
  };
  while (pos.i < end) {
    const tag = Number(readVarint(buf, pos, end));
    const fieldNo = tag >>> 3;
    const wireType = tag & 0x7;
    if (wireType === 0) {
      onField(fieldNo, readVarint(buf, pos, end));
    } else if (wireType === 2) {
      const len = Number(readVarint(buf, pos, end));
      if (len < 0 || pos.i + len > end) throw new Error('gtfs: field length runs past the end of its message');
      onField(fieldNo, [pos.i, pos.i + len]);
      pos.i += len;
    } else if (wireType === 5) {
      skip(4);
    } else if (wireType === 1) {
      skip(8);
    } else {
      throw new Error(`unsupported wire type ${wireType}`);
    }
  }
}

const utf8 = new TextDecoder();
const text = (buf, [from, to]) => utf8.decode(buf.subarray(from, to));

function readStopTimeEvent(buf, [from, to]) {
  let time = null;
  scanMessage(buf, from, to, (f, v) => {
    if (f === 2 && typeof v === 'bigint') time = Number(v);
  });
  return time;
}

const TRIP_CANCELED = 3n;
const TRIP_DELETED = 7n;
const STOP_SKIPPED = 1n;

function readStopTimeUpdate(buf, [from, to]) {
  const stop = { stopId: '', arrival: null, departure: null, skipped: false };
  scanMessage(buf, from, to, (f, v) => {
    if (f === 4 && Array.isArray(v)) stop.stopId = text(buf, v);
    else if (f === 2 && Array.isArray(v)) stop.arrival = readStopTimeEvent(buf, v);
    else if (f === 3 && Array.isArray(v)) stop.departure = readStopTimeEvent(buf, v);
    else if (f === 5 && typeof v === 'bigint') stop.skipped = v === STOP_SKIPPED;
  });
  return stop;
}

function readTripUpdate(buf, [from, to]) {
  const trip = { tripId: '', routeId: '', canceled: false, stops: [] };
  scanMessage(buf, from, to, (f, v) => {
    if (f === 1 && Array.isArray(v)) {
      scanMessage(buf, v[0], v[1], (tf, tv) => {
        if (tf === 1 && Array.isArray(tv)) trip.tripId = text(buf, tv);
        else if (tf === 5 && Array.isArray(tv)) trip.routeId = text(buf, tv);
        else if (tf === 4 && typeof tv === 'bigint') trip.canceled = tv === TRIP_CANCELED || tv === TRIP_DELETED;
      });
    } else if (f === 2 && Array.isArray(v)) {
      trip.stops.push(readStopTimeUpdate(buf, v));
    }
  });
  return trip;
}

export function decodeGtfsRt(input) {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  const result = { timestamp: null, trips: [] };
  scanMessage(buf, 0, buf.length, (f, v) => {
    if (f === 1 && Array.isArray(v)) {
      scanMessage(buf, v[0], v[1], (hf, hv) => {
        if (hf === 3 && typeof hv === 'bigint') result.timestamp = Number(hv);
      });
    } else if (f === 2 && Array.isArray(v)) {
      // is_deleted can follow trip_update on the wire, so the entity is read
      // whole before its trip is kept.
      let deleted = false;
      let trip = null;
      scanMessage(buf, v[0], v[1], (ef, ev) => {
        if (ef === 2 && typeof ev === 'bigint') deleted = ev !== 0n;
        else if (ef === 3 && Array.isArray(ev)) trip = readTripUpdate(buf, ev);
      });
      if (trip && !deleted) result.trips.push(trip);
    }
  });
  return result;
}

// A departure board's reading of one trip leaving from trip.stops[idx], with
// the feed's verdicts applied. Returns null when the trip makes no row for an
// ordinary reason (it does not call there, terminates there, or never reaches
// destId), { cut: true } when a verdict is why it makes none (the trip is
// cancelled, skips stops[idx], skips destId, or skips every onward stop), and
// otherwise { onward }: the stops after idx it still calls at, so the last one
// is the destination it will really reach. LIRR tells `cut` apart so a board
// topped up from another source does not bring the train back. A cancelled
// trip is cut wherever it was meant to run, even with no stop at idx (idx -1),
// and so is one marked as skipping destId: an update may list only the stops
// that changed, without the terminal.
export function departureCalls(trip, idx, destId = '') {
  if (trip.canceled) return { cut: true };
  if (idx < 0) return destId && trip.stops.some((s) => s.stopId === destId && s.skipped) ? { cut: true } : null;
  if (trip.stops[idx].skipped) return { cut: true };
  const scheduled = trip.stops.slice(idx + 1);
  if (!scheduled.length) return null;
  const onward = scheduled.filter((s) => !s.skipped);
  if (!onward.length) return { cut: true };
  if (destId && !onward.some((s) => s.stopId === destId)) {
    return scheduled.some((s) => s.stopId === destId) ? { cut: true } : null;
  }
  return { onward };
}
