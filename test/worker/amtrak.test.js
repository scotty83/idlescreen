import { describe, it, expect } from 'vitest';
import { mapAmtrak } from '../../worker/src/amtrak.js';
import trains from './fixtures/amtrak-trains.json';

// Fixed instant for the captured fixture: 2026-07-14 11:05 ET. At this moment
// trains 233 (11:20), 2154 (11:40) and 171 (12:40) still depart NYP; 172 (11:00)
// and 43 (10:52) have passed, 2151 is status "Departed", and 802 terminates at NYP.
// 2154 and 171 are through trains still on their way in, so the feed's `dep`
// for them is the arrival estimate (11:27, 12:24); they leave on schedule.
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
      expect(row.t).toBe(Math.floor(Date.parse(nypDep(today).schDep) / 1000));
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

  // Amtraker gives a train still Enroute to NYP a `dep` equal to its arrival
  // estimate, with no dwell. Live 2026-12-15: train 86 arr 12:20, dep 12:20,
  // schDep 12:37; train 56 (late) dep 12:31, schDep 11:33.
  describe('the NYP departure time', () => {
    const at = (hm) => `2026-07-14T${hm}:00-04:00`;
    const epoch = (hm) => Math.floor(Date.parse(at(hm)) / 1000);
    const train = (num, nyp, extra = {}) => ({
      routeName: 'Northeast Regional', trainNum: num, trainID: `${num}-14`, destName: 'Washington', destCode: 'WAS',
      stations: [
        { code: 'BOS', status: 'Departed', schDep: at('07:00'), dep: at('07:00') },
        { code: 'NYP', status: 'Enroute', ...nyp },
        { code: 'WAS', status: 'Enroute', schArr: at('15:30'), arr: at('15:30') },
      ],
      ...extra,
    });
    const through = (num, arr, sch) => train(num, { arr: at(arr), dep: at(arr), schArr: at(arr), schDep: at(sch) });

    it('is the schedule for a through train whose estimate is only its arrival', () => {
      const [row] = mapAmtrak({ 86: [through('86', '12:20', '12:37')] }, NOW).departures;
      expect(row.t).toBe(epoch('12:37'));
      expect(row.sch).toBe(epoch('12:37'));
    });

    it('is the estimate for a late train', () => {
      const late = train('56', { arr: at('12:31'), dep: at('12:31'), schDep: at('11:33'), depCmnt: '58 Minutes Late' });
      const [row] = mapAmtrak({ 56: [late] }, NOW).departures;
      expect(row.t).toBe(epoch('12:31'));
      expect(row.sch).toBe(epoch('11:33'));
    });

    it('keeps a train arriving before now that has not yet left', () => {
      // In at 11:00, out at 11:15: the arrival estimate is past, the departure is not.
      const vm2 = mapAmtrak({ 86: [through('86', '11:00', '11:15')] }, NOW);
      expect(vm2.departures.map((d) => [d.num, d.t])).toEqual([['86', epoch('11:15')]]);
    });

    it('falls back to whichever time the feed gives', () => {
      const schOnly = train('86', { schDep: at('12:37') });
      const depOnly = train('88', { dep: at('12:45') });
      expect(mapAmtrak({ 86: [schOnly], 88: [depOnly] }, NOW).departures.map((d) => d.t))
        .toEqual([epoch('12:37'), epoch('12:45')]);
    });

    it('orders the board by the departure, not the arrival estimate', () => {
      // 86 arrives first but dwells past 88's departure.
      const vm2 = mapAmtrak({ 86: [through('86', '12:00', '12:30')], 88: [through('88', '12:20', '12:20')] }, NOW);
      expect(vm2.departures.map((d) => d.num)).toEqual(['88', '86']);
    });

    it('dedupes an id-less instance on its departure, not its arrival estimate', () => {
      // The same run listed twice with arrival estimates a minute apart: one
      // departure, so one row.
      const a = { ...through('86', '12:20', '12:37'), trainID: undefined };
      const b = { ...through('86', '12:21', '12:37'), trainID: undefined };
      expect(mapAmtrak({ 86: [a, b] }, NOW).departures).toHaveLength(1);
    });
  });

  it('sends every upcoming departure, past the 25 the card shows, up to a bound', () => {
    // The card caps at 25 AFTER its destination filter (site/js/widgets/amtrak.js).
    const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => {
      const num = String(1000 + i);
      const dep = `2026-07-14T${String(12 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00-04:00`;
      return [num, [{ trainNum: num, trainID: `${num}-14`, destName: 'Boston', destCode: 'BOS', stations: [
        { code: 'NYP', status: 'Enroute', dep, schDep: dep },
        { code: 'BOS', schArr: '2026-07-14T23:00:00-04:00' },
      ] }]];
    }));
    expect(mapAmtrak(many(40), NOW).departures).toHaveLength(40);
    expect(mapAmtrak(many(150), NOW).departures).toHaveLength(100);
  });

  it('tolerates an empty or malformed feed', () => {
    expect(mapAmtrak({}, NOW).departures).toEqual([]);
    expect(mapAmtrak(null, NOW).departures).toEqual([]);
  });
});
