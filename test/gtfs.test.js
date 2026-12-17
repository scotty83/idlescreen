import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { decodeGtfsRt, departureCalls } from '../site/js/gtfs.js';

const { FeedMessage, FeedEntity, TripUpdate, TripDescriptor } = GtfsRealtimeBindings.transit_realtime;
const TripRel = TripDescriptor.ScheduleRelationship;
const StopRel = TripUpdate.StopTimeUpdate.ScheduleRelationship;

async function fixture(name) {
  return new Uint8Array(await readFile(new URL(`./fixtures/${name}`, import.meta.url)));
}

// Reference decode using the official MobilityData bindings, reduced to the
// same shape our decoder produces.
function oracle(buf) {
  const msg = FeedMessage.decode(buf);
  const trips = [];
  for (const entity of msg.entity) {
    const tu = entity.tripUpdate;
    if (!tu || entity.isDeleted) continue;
    const rel = tu.trip?.scheduleRelationship;
    trips.push({
      tripId: tu.trip?.tripId ?? '',
      routeId: tu.trip?.routeId ?? '',
      canceled: rel === TripRel.CANCELED || rel === TripRel.DELETED,
      stops: (tu.stopTimeUpdate ?? []).map((s) => ({
        stopId: s.stopId ?? '',
        arrival: s.arrival?.time ? Number(s.arrival.time) : null,
        departure: s.departure?.time ? Number(s.departure.time) : null,
        skipped: s.scheduleRelationship === StopRel.SKIPPED,
      })),
    });
  }
  return { timestamp: msg.header?.timestamp ? Number(msg.header.timestamp) : null, trips };
}

describe('decodeGtfsRt vs reference bindings', () => {
  for (const name of ['subway.pb', 'lirr.pb']) {
    it(`matches the oracle on ${name}`, async () => {
      const buf = await fixture(name);
      const ours = decodeGtfsRt(buf);
      const ref = oracle(buf);
      expect(ours.timestamp).toBe(ref.timestamp);
      expect(ours.trips.length).toBe(ref.trips.length);
      expect(ours.trips.slice(0, 25)).toEqual(ref.trips.slice(0, 25));
    });
  }
});

// A feed carrying every verdict the decoder reads, encoded by the official
// bindings so the wire bytes are not our own guess.
function verdictFeed() {
  const stu = (stopId, time, scheduleRelationship) => ({
    stopId, scheduleRelationship,
    ...(time ? { departure: { time } } : {}),
  });
  const entity = (id, tripId, scheduleRelationship, stops, isDeleted) => ({
    id, isDeleted,
    tripUpdate: { trip: { tripId, routeId: '1', scheduleRelationship }, stopTimeUpdate: stops },
  });
  return FeedMessage.encode(FeedMessage.fromObject({
    header: { gtfsRealtimeVersion: '2.0', timestamp: 1000 },
    entity: [
      entity('a', 'GO_1_100', TripRel.SCHEDULED, [stu('237', 1300), stu('27', 2000, StopRel.SKIPPED), stu('171', null, StopRel.NO_DATA)]),
      entity('b', 'GO_1_101', TripRel.CANCELED, [stu('237', 1400)]),
      entity('c', 'GO_1_102', TripRel.DELETED, [stu('237', 1500)]),
      entity('d', 'GO_1_103', TripRel.ADDED, [stu('237', 1600)]),
      entity('e', 'GO_1_104', TripRel.SCHEDULED, [stu('237', 1700)], true),
    ],
  })).finish();
}

describe('decodeGtfsRt verdicts', () => {
  it('matches the oracle on cancelled, deleted, skipped and NO_DATA updates', () => {
    const buf = verdictFeed();
    expect(decodeGtfsRt(buf)).toEqual(oracle(buf));
  });

  it('reads CANCELED and DELETED trips as cancelled, and nothing else', () => {
    const { trips } = decodeGtfsRt(verdictFeed());
    expect(trips.map((t) => [t.tripId, t.canceled])).toEqual([
      ['GO_1_100', false], ['GO_1_101', true], ['GO_1_102', true], ['GO_1_103', false],
    ]);
  });

  it('reads SKIPPED stops as skipped and keeps NO_DATA stops as ordinary calls', () => {
    const [trip] = decodeGtfsRt(verdictFeed()).trips;
    expect(trip.stops.map((s) => [s.stopId, s.skipped])).toEqual([['237', false], ['27', true], ['171', false]]);
    expect(trip.stops[2]).toMatchObject({ arrival: null, departure: null });
  });

  it('leaves out a deleted entity even when is_deleted follows its trip_update on the wire', () => {
    // The bindings write fields in number order (is_deleted=2 before
    // trip_update=3); the decoder must not depend on that.
    const tu = TripUpdate.encode(TripUpdate.fromObject({ trip: { tripId: 'late' } })).finish();
    const body = [0x0a, 0x01, 0x78, 0x1a, tu.length, ...tu, 0x10, 0x01]; // id "x", trip_update, is_deleted
    const buf = new Uint8Array([0x12, body.length, ...body]);
    expect(FeedEntity.decode(new Uint8Array(body)).isDeleted).toBe(true);
    expect(decodeGtfsRt(buf).trips).toEqual([]);
  });

  it('keeps every live fixture trip: none of them is deleted or cancelled', async () => {
    for (const name of ['lirr.pb', 'mnr.pb']) {
      const { trips } = decodeGtfsRt(await fixture(name));
      expect(trips.length).toBe(oracle(await fixture(name)).trips.length);
      expect(trips.some((t) => t.canceled)).toBe(false);
    }
  });
});

describe('departureCalls', () => {
  const s = (stopId, skipped = false) => ({ stopId, arrival: null, departure: 100, skipped });
  const trip = (stops, canceled = false) => ({ tripId: 't', routeId: '1', canceled, stops });

  it('returns the onward stops a running trip calls at', () => {
    const run = departureCalls(trip([s('A'), s('B'), s('C')]), 0);
    expect(run.onward.map((x) => x.stopId)).toEqual(['B', 'C']);
  });

  it('cuts a cancelled trip, even one with no stop at the origin', () => {
    expect(departureCalls(trip([s('A'), s('B')], true), 0)).toEqual({ cut: true });
    expect(departureCalls(trip([], true), -1)).toEqual({ cut: true });
  });

  it('cuts a trip that skips the origin', () => {
    expect(departureCalls(trip([s('A', true), s('B')]), 0)).toEqual({ cut: true });
  });

  it('leaves skipped stops out of the onward run, so the destination is the last real call', () => {
    const run = departureCalls(trip([s('A'), s('B'), s('C', true)]), 0);
    expect(run.onward.map((x) => x.stopId)).toEqual(['B']);
  });

  it('cuts a trip that skips every onward stop', () => {
    expect(departureCalls(trip([s('A'), s('B', true)]), 0)).toEqual({ cut: true });
  });

  it('cuts a trip that skips the stops-at station; one that never serves it is just not a match', () => {
    const t = trip([s('A'), s('B', true), s('C')]);
    expect(departureCalls(t, 0, 'B')).toEqual({ cut: true });
    expect(departureCalls(t, 0, 'Z')).toBeNull();
    expect(departureCalls(t, 0, 'C').onward.map((x) => x.stopId)).toEqual(['C']);
  });

  it('returns null for a trip that is not at the origin or terminates there', () => {
    expect(departureCalls(trip([s('A')]), -1)).toBeNull();
    expect(departureCalls(trip([s('A')]), 0)).toBeNull();
  });
});

describe('decodeGtfsRt edge cases', () => {
  it('returns empty result for an empty buffer', () => {
    expect(decodeGtfsRt(new Uint8Array(0))).toEqual({ timestamp: null, trips: [] });
  });

  it('skips unknown fields without error', () => {
    // field 15 (unknown), wiretype 2, len 3, "abc" then a valid header timestamp
    const buf = new Uint8Array([
      0x7a, 0x03, 0x61, 0x62, 0x63, // unknown length-delimited field 15
      0x0a, 0x02, 0x18, 0x05,       // header { timestamp: 5 }
    ]);
    expect(decodeGtfsRt(buf)).toEqual({ timestamp: 5, trips: [] });
  });

  it('ignores entities without trip_update', () => {
    // entity { id: "x", vehicle(4): {} } — no trip_update(3)
    const buf = new Uint8Array([
      0x12, 0x05, 0x0a, 0x01, 0x78, 0x22, 0x00,
    ]);
    expect(decodeGtfsRt(buf)).toEqual({ timestamp: null, trips: [] });
  });
});

describe('decodeGtfsRt bounds checks', () => {
  // A truncated or corrupt feed must throw (the callers turn a throw into a
  // failed fetch and keep the last good board) rather than read past the
  // buffer, where missing bytes decode as zeros and the scan keeps going.
  const bad = (bytes) => () => decodeGtfsRt(new Uint8Array(bytes));

  it('throws on a length-delimited field that runs past the buffer', () => {
    // header(1), len 5, but only two bytes follow
    expect(bad([0x0a, 0x05, 0x18, 0x05])).toThrow(/length/);
  });

  it('throws on a huge length instead of scanning a megabyte of nothing', () => {
    // entity(2), len 0x100000 (varint 80 80 40), no body
    expect(bad([0x12, 0x80, 0x80, 0x40])).toThrow(/length/);
  });

  it('throws on a child field that ends outside its parent, even inside the buffer', () => {
    // header(1) len 2 { field 15 (len-delimited) len 3 } followed by three more
    // bytes: the child claims bytes that belong to the next top-level field.
    expect(bad([0x0a, 0x02, 0x7a, 0x03, 0x18, 0x05, 0x00])).toThrow(/length/);
  });

  it('throws on a varint cut off at the end of the buffer', () => {
    // header(1) len 2 { timestamp(3) = continuation byte with nothing after }
    expect(bad([0x0a, 0x02, 0x18, 0x80])).toThrow(/varint/);
    expect(bad([0x80])).toThrow(/varint/); // a bare cut-off tag
  });

  it('throws on a varint longer than ten bytes', () => {
    expect(bad([0x18, ...Array(10).fill(0xff), 0x01])).toThrow(/10 bytes/);
  });

  it('still reads a full ten-byte varint', () => {
    // header { timestamp: 2^63 } — the longest legal varint.
    const ts = [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01];
    expect(decodeGtfsRt(new Uint8Array([0x0a, 11, 0x18, ...ts])).timestamp).toBe(2 ** 63);
  });

  it('throws on a fixed32 or fixed64 field that runs past its message', () => {
    expect(bad([0x0d, 0x01, 0x02])).toThrow(/fixed/); // field 1 fixed32, 2 of 4 bytes
    expect(bad([0x09, 0x01, 0x02, 0x03, 0x04])).toThrow(/fixed/); // field 1 fixed64, 4 of 8 bytes
  });

  it('still skips in-bounds fixed32 and fixed64 fields', () => {
    const buf = new Uint8Array([
      0x7d, 0x01, 0x02, 0x03, 0x04, // field 15 fixed32
      0x79, 1, 2, 3, 4, 5, 6, 7, 8, // field 15 fixed64
      0x0a, 0x02, 0x18, 0x05,       // header { timestamp: 5 }
    ]);
    expect(decodeGtfsRt(buf)).toEqual({ timestamp: 5, trips: [] });
  });
});
