// site/js/rail-map.js: the LIRR and Metro-North view-models as pure functions
// of what was fetched, shared by the cards and the worker's rail routes. The
// cards' own fetchData paths are covered in transit.test.js; the route's parity
// with them in test/worker/rail.test.js. This file pins the composition and
// the worker's slim feed on their own.
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { decodeGtfsRt } from '../site/js/gtfs.js';
import {
  lirrBoard, mnrBoard, lirrAlertStops, mnrAlertStops, addAlerts, trainTimeArrivals,
  slimLirrFeed, slimMnrFeed, slimTrainTime, WEDGED_FEED_S, LIRR_ORIGINS, MNR_GCT_STOP_ID,
} from '../site/js/rail-map.js';
import * as lirrCard from '../site/js/widgets/lirr.js';
import * as mnrCard from '../site/js/widgets/mnr.js';
import { cardAlerts, currentAlerts } from '../site/js/transit-alerts.js';

const fixture = async (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url));
const json = async (name) => JSON.parse(await fixture(name));
const stationsOf = async (system) => JSON.parse(await readFile(new URL(`../site/data/stations-${system}.json`, import.meta.url)));

const NOW = 1_800_000_000;
const PENN = LIRR_ORIGINS.penn.stopId;
const stations = [
  { id: '27', name: 'Babylon', tt: 'BTA' },
  { id: '102', name: 'Jamaica', tt: 'JAM' },
];
const pennTrip = (num, dt) => ({
  tripId: `GO201_26_${num}`, routeId: '1', canceled: false,
  stops: [{ stopId: PENN, arrival: null, departure: NOW + dt, skipped: false }, { stopId: '102', arrival: null, departure: NOW + dt + 900, skipped: false }, { stopId: '27', arrival: null, departure: NOW + dt + 3000, skipped: false }],
});

describe('the cards re-export the shared mapping under their old names', () => {
  it('lirr.js and mnr.js hand out rail-map.js\'s own functions', async () => {
    const map = await import('../site/js/rail-map.js');
    expect(lirrCard.mapLirr).toBe(map.mapLirr);
    expect(lirrCard.mapTrainTime).toBe(map.mapTrainTime);
    expect(lirrCard.extendDepartures).toBe(map.extendDepartures);
    expect(lirrCard.ORIGINS).toBe(map.LIRR_ORIGINS);
    expect(lirrCard.ROUTE_NAMES).toBe(map.LIRR_ROUTE_NAMES);
    expect(lirrCard.PENN_STOP_ID).toBe('237');
    expect(mnrCard.mapMnr).toBe(map.mapMnr);
    expect(mnrCard.ROUTE_NAMES).toBe(map.MNR_ROUTE_NAMES);
    expect(mnrCard.GCT_STOP_ID).toBe(MNR_GCT_STOP_ID);
    // Two systems, two Grand Centrals: the names keep them apart.
    expect(MNR_GCT_STOP_ID).not.toBe(LIRR_ORIGINS.gct.stopId);
  });
});

describe('lirrBoard', () => {
  const decoded = (age) => ({ timestamp: NOW - age, trips: [pennTrip('100', 300), pennTrip('102', 900)] });
  const tt = [{ key: 'penn', arrivals: [
    { time: NOW + 300, direction: 'E', branch: 'BY', train_num: '100', track: '19', stops: ['JAM', 'BTA'], status: {} },
    { time: NOW + 7200, direction: 'E', branch: 'BY', train_num: '110', track: null, stops: ['JAM', 'BTA'], status: {} },
  ] }];
  const board = (age, perOrigin = tt) => lirrBoard({ decoded: decoded(age), perOrigin, stations, cfg: { origin: 'penn', dest: '102' }, nowSec: NOW });

  it('maps the live feed, names the stops-at station, takes tracks from TrainTime and extends past the window', () => {
    const vm = board(30);
    expect(vm.destName).toBe('Jamaica');
    expect(vm.departures.map((d) => [d.trainNum, d.track])).toEqual([['100', '19'], ['102', null], ['110', null]]);
    expect(vm).not.toHaveProperty('cut');
    expect(vm).not.toHaveProperty('stale');
    expect(vm).not.toHaveProperty('viaTraintime');
  });

  it('reads a feed exactly WEDGED_FEED_S old as live, one second more as wedged', () => {
    expect(WEDGED_FEED_S).toBe(15 * 60);
    expect(board(WEDGED_FEED_S).viaTraintime).toBeUndefined();
    expect(board(WEDGED_FEED_S + 1).viaTraintime).toBe(true);
  });

  it('a wedged feed falls back to TrainTime, or with nothing there is stale at the feed\'s clock', () => {
    expect(board(20 * 60).departures.map((d) => d.trainNum)).toEqual(['100', '110']);
    const dead = board(20 * 60, [{ key: 'penn', arrivals: [] }]);
    expect(dead).toMatchObject({ stale: true, updatedAt: NOW - 20 * 60 });
    expect(dead.viaTraintime).toBeUndefined();
  });

  it('no feed at all is TrainTime\'s board, and without `viaTraintime` when it has no trains', () => {
    const none = (perOrigin) => lirrBoard({ decoded: null, perOrigin, stations, cfg: { origin: 'penn', dest: '102' }, nowSec: NOW });
    expect(none(tt)).toEqual(board(20 * 60));
    expect(none(tt).viaTraintime).toBe(true);
    // The caller refuses this one: nothing in it says how old it is.
    expect(none([{ key: 'penn', arrivals: [] }])).toEqual({ departures: [], destName: 'Jamaica' });
  });

  it('a feed with no clock is never read as wedged', () => {
    const vm = lirrBoard({ decoded: { timestamp: null, trips: [pennTrip('100', 300)] }, perOrigin: [], stations, cfg: { origin: 'penn', dest: '102' }, nowSec: NOW });
    expect(vm.stale).toBeUndefined();
    expect(vm.departures).toHaveLength(1);
  });

  it('names no station it does not know', () => {
    const vm = lirrBoard({ decoded: decoded(30), perOrigin: [], stations: [], cfg: { origin: 'penn', dest: '102' }, nowSec: NOW });
    expect(vm.destName).toBeNull();
  });
});

describe('mnrBoard', () => {
  const trip = { tripId: 'x', routeId: '2', canceled: false, stops: [
    { stopId: MNR_GCT_STOP_ID, arrival: null, departure: NOW + 300, skipped: false },
    { stopId: '4', arrival: null, departure: NOW + 900, skipped: false },
  ] };
  const mnrStations = [{ id: '4', name: 'Harlem-125 St' }];
  it('maps the feed and names the stops-at station', () => {
    const vm = mnrBoard({ decoded: { timestamp: NOW - 30, trips: [trip] }, stations: mnrStations, cfg: { dest: '4' }, nowSec: NOW });
    expect(vm).toEqual({
      departures: [{ t: NOW + 300, min: 5, dest: 'Harlem-125 St', destId: '4', branch: 'Harlem', routeId: '2', track: null }],
      destName: 'Harlem-125 St',
    });
  });
  it('marks a wedged feed stale at its own clock', () => {
    const vm = mnrBoard({ decoded: { timestamp: NOW - WEDGED_FEED_S - 1, trips: [trip] }, stations: mnrStations, cfg: { dest: '4' }, nowSec: NOW });
    expect(vm).toMatchObject({ stale: true, updatedAt: NOW - WEDGED_FEED_S - 1 });
  });
});

describe('alerts on a rail vm', () => {
  it('names the stations a rider touches: the active terminals and the stops-at pick', () => {
    expect(lirrAlertStops({ origin: 'penn', dest: '102' })).toEqual(['237', '102']);
    expect(lirrAlertStops({ origin: 'both', dest: '102' })).toEqual(['237', '349', '102']);
    expect(lirrAlertStops({ origin: 'gct', dest: '' })).toEqual(['349']);
    expect(mnrAlertStops({ dest: '4' })).toEqual(['1', '4']);
  });
  it('adds the relevant current alerts and the digest\'s own time', () => {
    const digest = { updatedAt: NOW - 60, stale: false, alerts: [
      { routes: [], stops: [], header: 'Systemwide.' },
      { routes: ['9'], stops: [], header: 'Port Washington only.' },
      { routes: [], stops: [], header: 'Ended.', until: NOW - 1 },
    ] };
    const vm = { departures: [{ routeId: '1' }] };
    addAlerts(vm, digest, ['237'], NOW);
    expect(vm.alertsAt).toBe(NOW - 60);
    expect(vm.alerts).toEqual(cardAlerts(currentAlerts(digest, NOW), vm.departures, ['237']));
    expect(vm.alerts.map((a) => a.header)).toEqual(['Systemwide.']);
  });
  it('throws on no digest, which the callers turn into alerts: []', () => {
    expect(() => addAlerts({ departures: [] }, null, [], NOW)).toThrow();
  });
});

describe('trainTimeArrivals', () => {
  it('reads v3\'s wrapper, the older bare list, and nothing else', () => {
    expect(trainTimeArrivals({ arrivals: [1] })).toEqual([1]);
    expect(trainTimeArrivals([2])).toEqual([2]);
    expect(trainTimeArrivals({ arrivals: {} })).toEqual([]);
    expect(trainTimeArrivals(null)).toEqual([]);
  });
});

describe('the worker\'s slim feed and TrainTime list', () => {
  // The same boards from the slim copy as from the whole thing, for every
  // station, every origin, and clocks across the recording (live, and wedged
  // enough for the TrainTime fallback to stand).
  it('builds the same LIRR boards as the whole feed and TrainTime list', async () => {
    const decoded = decodeGtfsRt(await fixture('lirr.pb'));
    const slim = JSON.parse(JSON.stringify(slimLirrFeed(decoded)));
    const arrivals = trainTimeArrivals(await json('traintime-nyk.json'));
    const slimArrivals = JSON.parse(JSON.stringify(slimTrainTime(arrivals)));
    const all = await stationsOf('lirr');
    let rows = 0;
    for (const nowSec of [decoded.timestamp + 60, decoded.timestamp + 3600, decoded.timestamp + 20 * 60]) {
      for (const origin of ['penn', 'gct', 'both']) {
        const per = (list) => (origin === 'gct' ? [{ key: 'gct', arrivals: [] }] : [{ key: 'penn', arrivals: list }, ...(origin === 'both' ? [{ key: 'gct', arrivals: [] }] : [])]);
        for (const { id } of all) {
          const cfg = { origin, dest: id };
          const whole = lirrBoard({ decoded, perOrigin: per(arrivals), stations: all, cfg, nowSec });
          const fromSlim = lirrBoard({ decoded: slim, perOrigin: per(slimArrivals), stations: all, cfg, nowSec });
          expect(fromSlim, `${origin} ${id} @${nowSec}`).toEqual(whole);
          rows += whole.departures.length;
        }
      }
    }
    expect(rows).toBeGreaterThan(500);
    expect(JSON.stringify(slim).length).toBeLessThan(JSON.stringify(decoded).length / 2);
  });

  it('builds the same Metro-North boards as the whole feed', async () => {
    const decoded = decodeGtfsRt(await fixture('mnr.pb'));
    const slim = JSON.parse(JSON.stringify(slimMnrFeed(decoded)));
    const all = await stationsOf('mnr');
    let rows = 0;
    for (const nowSec of [decoded.timestamp + 60, decoded.timestamp + 3600]) {
      for (const { id } of all) {
        const whole = mnrBoard({ decoded, stations: all, cfg: { dest: id }, nowSec });
        expect(mnrBoard({ decoded: slim, stations: all, cfg: { dest: id }, nowSec }), `${id} @${nowSec}`).toEqual(whole);
        rows += whole.departures.length;
      }
    }
    expect(rows).toBeGreaterThan(500);
    expect(JSON.stringify(slim).length).toBeLessThan(JSON.stringify(decoded).length / 2);
  });

  it('keeps only what the mappers read of a TrainTime row', () => {
    const row = { time: 1, direction: 'E', branch: 'BY', train_num: '7', track: '3', sched_track: '4', stops: ['JAM'], status: { canceled: true, held: false }, connections: [] };
    expect(slimTrainTime([row, null, 'x'])).toEqual([{ time: 1, direction: 'E', branch: 'BY', train_num: '7', track: '3', stops: ['JAM'], status: { canceled: true } }]);
    expect(slimTrainTime([{ train_num: '8', act_track: '2' }])).toEqual([{ train_num: '8', act_track: '2' }]);
  });
});
