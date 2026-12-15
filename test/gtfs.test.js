import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { decodeGtfsRt } from '../site/js/gtfs.js';

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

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
    if (!tu) continue;
    trips.push({
      tripId: tu.trip?.tripId ?? '',
      routeId: tu.trip?.routeId ?? '',
      stops: (tu.stopTimeUpdate ?? []).map((s) => ({
        stopId: s.stopId ?? '',
        arrival: s.arrival?.time ? Number(s.arrival.time) : null,
        departure: s.departure?.time ? Number(s.departure.time) : null,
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
