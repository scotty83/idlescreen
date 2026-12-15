import { describe, it, expect } from 'vitest';
import { mapAmtrak } from '../../worker/src/amtrak.js';
import trains from './fixtures/amtrak-trains.json';

// Fixed instant for the captured fixture: 2026-07-14 11:05 ET. At this moment
// trains 233 (11:20), 2154 (11:27) and 171 (12:24) still depart NYP; 172 (11:00)
// and 43 (10:52) have passed, 2151 is status "Departed", and 802 terminates at NYP.
const NOW = Date.parse('2026-07-14T11:05:00-04:00');
const NOW_SEC = Math.floor(NOW / 1000);

describe('mapAmtrak', () => {
  const vm = mapAmtrak(trains, NOW);

  it('keeps only future NYP departures, sorted, station NYP', () => {
    expect(vm.station).toBe('NYP');
    expect(vm.departures.map((d) => d.num)).toEqual(['233', '2154', '171']);
    const ts = vm.departures.map((d) => d.t);
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
    expect(vm.departures.every((d) => d.t >= NOW_SEC)).toBe(true);
  });

  it('excludes already-departed (2151) and NYP-terminating (802) trains', () => {
    const nums = vm.departures.map((d) => d.num);
    expect(nums).not.toContain('2151'); // status "Departed"
    expect(nums).not.toContain('802'); // terminates at NYP (no onward stops)
    expect(nums).not.toContain('172'); // dep 11:00 < NOW
  });

  it('maps terminus, route and train number', () => {
    const first = vm.departures[0];
    expect(first.dest).toContain('Albany');
    expect(first.route).toBe('Empire Service');
    expect(first.num).toBe('233');
  });

  it('carries downstream stops with arrival epochs, NYP excluded', () => {
    const d = vm.departures.find((x) => x.num === '171'); // Roanoke, long route
    expect(Array.isArray(d.stops)).toBe(true);
    expect(d.stops.length).toBeGreaterThan(3);
    expect(d.stops.every(([c, a]) => typeof c === 'string' && Number.isFinite(a))).toBe(true);
    expect(d.stops.some(([c]) => c === 'NYP')).toBe(false);
    expect(d.stops.some(([c]) => c === 'PHL')).toBe(true); // 171 serves Philadelphia downstream
  });

  it('dedupes per-train alert messages into {header}', () => {
    const msg = 'Northeast Regional trains are operating with reduced frequency this weekend.';
    const feed = {
      A: [{ routeName: 'Northeast Regional', trainNum: 190, destName: 'Boston', destCode: 'BOS',
            alerts: [{ message: msg }],
            stations: [
              { code: 'NYP', schDep: '2026-07-14T12:00:00-04:00', dep: '2026-07-14T12:00:00-04:00', status: 'Station' },
              { code: 'BOS', schArr: '2026-07-14T16:00:00-04:00', arr: '2026-07-14T16:00:00-04:00' },
            ] }],
      B: [{ routeName: 'Northeast Regional', trainNum: 88, destName: 'Boston', destCode: 'BOS',
            alerts: [{ message: msg }], // same text — must dedupe to one row
            stations: [
              { code: 'NYP', schDep: '2026-07-14T12:30:00-04:00', dep: '2026-07-14T12:30:00-04:00', status: 'Station' },
              { code: 'BOS', schArr: '2026-07-14T16:30:00-04:00', arr: '2026-07-14T16:30:00-04:00' },
            ] }],
    };
    const vm2 = mapAmtrak(feed, NOW);
    expect(vm2.alerts).toEqual([{ header: msg }]);
  });

  // Amtraker lists every running instance of a number under that number, in an
  // order that says nothing about which one is today's. The fixture's 802 has
  // two (802-14 and 802-13), both ending at NYP; these cases build the ones that
  // matter: an instance that already left NYP sitting in front of one that has
  // not.
  describe('more than one instance of a train number', () => {
    const today = trains['2154'][0]; // 2154-14, departs NYP 11:27
    // Yesterday's 2154, long gone from NYP, still en route further down.
    const yesterday = {
      ...today,
      trainID: '2154-13',
      alerts: [{ message: 'Train 2154 of July 13 is operating late.' }],
      stations: today.stations.map((s) => (s.code === 'NYP'
        ? { ...s, status: 'Departed', schDep: '2026-07-13T11:27:00-04:00', dep: '2026-07-13T13:02:00-04:00' }
        : s)),
    };
    const nypDep = (t) => t.stations.find((s) => s.code === 'NYP');

    it("finds today's departure behind yesterday's instance at index 0", () => {
      const vm2 = mapAmtrak({ ...trains, 2154: [yesterday, today] }, NOW);
      expect(vm2.departures.map((d) => d.num)).toEqual(['233', '2154', '171']);
      const row = vm2.departures.find((d) => d.num === '2154');
      expect(row.t).toBe(Math.floor(Date.parse(nypDep(today).dep) / 1000));
    });

    it('collects alerts only from the instance that made a row', () => {
      const tagged = { ...today, alerts: [{ message: 'Train 2154 is on time.' }] };
      const vm2 = mapAmtrak({ 2154: [yesterday, tagged] }, NOW);
      expect(vm2.alerts).toEqual([{ header: 'Train 2154 is on time.' }]);
    });

    it('prints two rows, in time order, when both instances are still to leave NYP', () => {
      // Yesterday's running a day late: due out at 11:15, ahead of today's 11:27.
      const late = {
        ...yesterday,
        alerts: [],
        stations: today.stations.map((s) => (s.code === 'NYP'
          ? { ...s, status: 'Enroute', schDep: '2026-07-13T11:27:00-04:00', dep: '2026-07-14T11:15:00-04:00', depCmnt: '23 Hours, 48 Minutes Late' }
          : s)),
      };
      const vm2 = mapAmtrak({ ...trains, 2154: [today, late] }, NOW);
      expect(vm2.departures.map((d) => d.num)).toEqual(['2154', '233', '2154', '171']);
      const [first, , second] = vm2.departures;
      expect(first.t).toBeLessThan(second.t);
      expect(first.status).toBe('23 Hours, 48 Minutes Late');
      expect(first.sch).toBe(Math.floor(Date.parse('2026-07-13T11:27:00-04:00') / 1000));
      expect(second.sch).toBe(Math.floor(Date.parse(nypDep(today).schDep) / 1000));
    });

    it('keeps two instances predicted for the same second (keyed on trainID, not the time)', () => {
      const late = {
        ...yesterday,
        alerts: [{ message: 'Train 2154 of July 13 is operating late.' }],
        stations: today.stations.map((s) => (s.code === 'NYP' ? { ...s, status: 'Enroute' } : s)),
      };
      const vm2 = mapAmtrak({ 2154: [today, late] }, NOW);
      expect(vm2.departures.map((d) => d.num)).toEqual(['2154', '2154']);
      expect(vm2.alerts).toEqual([{ header: 'Train 2154 of July 13 is operating late.' }]);
    });

    it('falls back to number and departure time when the feed gives no trainID', () => {
      const bare = { ...today, trainID: undefined };
      const vm2 = mapAmtrak({ 2154: [bare, { ...bare }] }, NOW);
      expect(vm2.departures.map((d) => d.num)).toEqual(['2154']);
    });

    it('prints one row for an instance the feed lists twice', () => {
      const vm2 = mapAmtrak({ ...trains, 2154: [today, { ...today }] }, NOW);
      expect(vm2.departures.map((d) => d.num)).toEqual(['233', '2154', '171']);
    });

    it('still skips every instance that ends at NYP (the recorded 802 pair)', () => {
      expect(trains['802'].length).toBeGreaterThan(1);
      expect(mapAmtrak({ 802: trains['802'] }, NOW).departures).toEqual([]);
    });
  });

  it('tolerates an empty or malformed feed', () => {
    expect(mapAmtrak({}, NOW).departures).toEqual([]);
    expect(mapAmtrak(null, NOW).departures).toEqual([]);
  });
});
