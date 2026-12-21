import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { decodeGtfsRt } from '../site/js/gtfs.js';
import { mapSubwayStatus, SUBWAY_LINES } from '../site/js/widgets/subway.js';
import { mapLirr, trainNumFromTripId, ROUTE_NAMES, TT_BRANCH_NAMES, PENN_STOP_ID } from '../site/js/widgets/lirr.js';
import { mapMnr, GCT_STOP_ID, ROUTE_NAMES as MNR_ROUTES } from '../site/js/widgets/mnr.js';
import { LINE_COLORS, lineChip, metaLine } from '../site/js/lines.js';
import { NJT_LINES } from '../site/js/config.js';
import { mapPath, PATH_STATIONS } from '../site/js/widgets/path.js';
import { mapFerry } from '../site/js/widgets/ferry.js';
import { bannerAlerts, cardAlerts, currentAlerts, STALE_ALERTS_MAX_S } from '../site/js/transit-alerts.js';
import { alertRank, rankAlerts, STATION_RANK, UNCLASSIFIED_RANK } from '../site/js/alert-rank.js';
import { fmtMin } from '../site/js/util.js';

async function decodedFixture(name) {
  return decodeGtfsRt(new Uint8Array(await readFile(new URL(`./fixtures/${name}`, import.meta.url))));
}
const jsonFixture = async (name) =>
  JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

describe('mapSubwayStatus', () => {
  const alerts = [
    { routes: ['A', 'C'], header: 'Delays on A and C.' },
    { routes: ['4'], header: 'Signal problem at 14 St.' },
    { routes: ['4'], header: 'Second 4-train alert.' },
    { routes: ['4'], header: 'Third 4-train alert.' },
    { routes: ['4'], header: 'Fourth 4-train alert.' },
    { routes: ['4'], header: 'Fifth alert never shown.' },
  ];
  it('returns one row per selected line with ok/alert status', () => {
    const rows = mapSubwayStatus(alerts, ['1', '4', 'C']);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ line: '1', ok: true, headers: [] });
    expect(rows[1].ok).toBe(false);
    // Capped at 4: the card shows the first, the status board all of them.
    expect(rows[1].headers).toEqual(['Signal problem at 14 St.', 'Second 4-train alert.', 'Third 4-train alert.', 'Fourth 4-train alert.']);
    expect(rows[2]).toMatchObject({ line: 'C', ok: false });
  });
  it('leads with the most serious alert, not the one the feed listed first', () => {
    // The order a real morning arrives in: the elevator notice first, the
    // suspension last, and the card showed the elevator.
    const feed = [
      { routes: ['1'], kind: 'station', header: 'The elevator at 14 St is out of service.' },
      { routes: ['1'], kind: 'service', header: 'Uptown [1] trains skip 207 St.' },
      { routes: ['1'], kind: 'service', header: '[1] trains are running with delays.' },
      { routes: ['1'], kind: 'service', header: 'Weekend service change on the [1].' },
      { routes: ['1'], kind: 'service', header: 'In Manhattan, no [1] between 14 St and South Ferry.' },
    ];
    const [row] = mapSubwayStatus(feed, ['1']);
    expect(row.headers).toEqual([
      'In Manhattan, no [1] between 14 St and South Ferry.',
      '[1] trains are running with delays.',
      'Uptown [1] trains skip 207 St.',
      'Weekend service change on the [1].',
    ]); // the station notice is the one a cap of four leaves out
  });
  it('leaves out an alert whose active period has ended, so its line reads Good Service', () => {
    // The digest is cached and a board keeps it up to half an hour: an alert
    // that ended at 9:00 must not still head the card at 9:20.
    const feed = [
      { routes: ['A'], header: 'Delays until 9.', until: 1000 },
      { routes: ['C'], header: 'C trains run local.', until: 1000 },
      { routes: ['C'], header: 'Weekend work, no end.' },
    ];
    expect(mapSubwayStatus(feed, ['A', 'C'], 1000)).toEqual([
      { line: 'A', ok: false, headers: ['Delays until 9.'] },
      { line: 'C', ok: false, headers: ['C trains run local.', 'Weekend work, no end.'] },
    ]);
    expect(mapSubwayStatus(feed, ['A', 'C'], 1001)).toEqual([
      { line: 'A', ok: true, headers: [] },
      { line: 'C', ok: false, headers: ['Weekend work, no end.'] },
    ]);
  });
  it('handles empty selections and missing alerts', () => {
    expect(mapSubwayStatus(alerts, [])).toEqual([]);
    expect(mapSubwayStatus(undefined, ['7'])).toEqual([{ line: '7', ok: true, headers: [] }]);
  });
  it('exposes the pickable line list', () => {
    expect(SUBWAY_LINES).toContain('SI');
    expect(SUBWAY_LINES.length).toBeGreaterThan(20);
  });
});

describe('alertRank (one order for every alert surface)', () => {
  const rank = (header, kind = 'service') => alertRank({ header, kind });
  it('puts no trains first, then reroutes, delays, headways, stop patterns, the rest', () => {
    const order = [
      rank('[M] service is suspended between Myrtle Av and Metropolitan Av.'),
      rank('In Manhattan, no [1] between 14 St and South Ferry'),
      rank('[3] trains are rerouted via the [2] line.'),
      rank('[L] service is delayed while we conduct track maintenance.'),
      rank('[J] trains run every 10 minutes'),
      rank('Trains are running less often while we make repairs.'),
      rank('Downtown [4] trains are making local stops in Manhattan.'),
      rank('Manhattan-bound [J] skips Chauncey St.'),
      rank('Weekend service change on the [1].'),
    ];
    expect(order).toEqual([0, 0, 1, 2, 3, 3, 4, 4, UNCLASSIFIED_RANK]);
  });
  it('reads a railroad branch by name as a suspension, and not every "no"', () => {
    // The first is in the recorded LIRR feed (a Mercury partial suspension).
    expect(rank('No Hempstead Branch trains between Manhattan and Floral Park')).toBe(0);
    expect(rank('No Port Jefferson Branch service between Huntington and Port Jefferson')).toBe(0);
    expect(rank('There is no elevator service from the mezzanine')).toBe(UNCLASSIFIED_RANK);
    expect(rank('No change in service in Brooklyn this weekend')).toBe(UNCLASSIFIED_RANK);
  });
  it('ranks the railroads\' lateness, substitute buses and trains not running', () => {
    // Live 2026-12-20, LIRR and Metro-North: these fell to unclassified, so a
    // planned-work notice listed first could take their banner slot.
    expect(rank('The 9:35pm train from Penn Station to Huntington is operating 10-15 minutes late due to a late train ahead.')).toBe(2);
    expect(rank('The 3:28pm train from Stamford to Grand Central is operating 25-30 minutes late because of congestion resulting from a delayed train ahead at Rye.')).toBe(2);
    expect(rank('The 7:10am train is running late.')).toBe(2);
    expect(rank('Buses replace trains between Bridgeport and Waterbury')).toBe(0);
    expect(rank('service is not operating because subways are running on a Sunday schedule for Christmas Day')).toBe(0);
    expect(rank('Trains are not running between Jamaica and Long Beach.')).toBe(0);
    // Fewer trains without a number sits with the headways.
    expect(rank('Extremely limited service on the Port Jervis Line.')).toBe(3);
    expect(rank('Limited service between Ronkonkoma and Greenport.')).toBe(3);
    expect(rank('Hudson Line service is limited while crews clear a tree.')).toBe(3);
    // Station prose about elevators stays where it was.
    expect(rank('Elevator service is not running at 59 St.')).toBe(UNCLASSIFIED_RANK);
    expect(rank('The elevator is not running at Jamaica.')).toBe(UNCLASSIFIED_RANK);
    expect(rank('There is no elevator service from the mezzanine')).toBe(UNCLASSIFIED_RANK);
  });
  it('ranks stops a train adds with the other stop patterns (live 2026-12-20)', () => {
    expect(rank('In Brooklyn, Coney Island-bound [N] stops at 45 St and 53 St')).toBe(4);
    expect(rank('B stops at Neck Rd and Avenue U')).toBe(4);
    expect(rank('Some trains will make added stops at Elmont-UBS Arena')).toBe(4);
    expect(rank('In Brooklyn, Coney Island-bound [F] runs express from Smith-9 Sts to Kings Hwy')).toBe(4);
    expect(rank('Downtown [1] trains are stopping at 116 St-Columbia University, Cathedral Pkwy-110 St, and 103 St, but real-time arrival information may be unavailable')).toBe(UNCLASSIFIED_RANK);
    expect(rank('Shopper Express trains are running, making select stops between Ronkonkoma and Grand Central')).toBe(UNCLASSIFIED_RANK);
  });
  it('ranks an alert by the most serious fact it states', () => {
    expect(rank('[D] trains are rerouted via the [N] line and are making local stops.')).toBe(1);
    expect(rank('[7] trains are running with delays and running every 20 minutes.')).toBe(2);
  });
  it('puts a station notice last, whatever its words', () => {
    expect(rank('Station is closed; no [1] between 14 St and South Ferry stops here.', 'station')).toBe(STATION_RANK);
    expect(STATION_RANK).toBeGreaterThan(UNCLASSIFIED_RANK);
    expect(alertRank({ header: 'Elevator out.' })).toBe(UNCLASSIFIED_RANK); // a digest without kinds
  });
  it('keeps feed order within a rank, and leaves the input alone', () => {
    const feed = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ id, header: i % 2 ? 'Trains are delayed.' : 'Planned work.' }));
    const copy = [...feed];
    expect(rankAlerts(feed).map((a) => a.id)).toEqual(['b', 'd', 'f', 'a', 'c', 'e']);
    expect(feed).toEqual(copy);
    expect(rankAlerts(undefined)).toEqual([]);
  });
});

describe('fmtMin (countdown display)', () => {
  it('shows real minutes; alignment is the wide-column class\'s job now', () => {
    // The 99+ cap existed for column alignment, which trains--widemin solves
    // properly — and with the TrainTime horizon, a column of identical 99+
    // rows told the rider nothing. 999 remains as a data-sanity clamp only.
    expect(fmtMin(0)).toBe('0');
    expect(fmtMin(48)).toBe('48');
    expect(fmtMin(99)).toBe('99');
    expect(fmtMin(101)).toBe('101');
    expect(fmtMin(845)).toBe('845');
    expect(fmtMin(1000)).toBe('999+');
  });
});

describe('cardAlerts (relevance filter for rail alert banners)', () => {
  const departures = [{ routeId: '1' }, { routeId: '1' }]; // Babylon trains on the card
  const myStops = ['237', '183']; // Penn + Rockville Centre
  it('drops alerts tagged for other branches and stations', () => {
    // The two live offenders from Sean's board, 2026-07-30.
    const alerts = [
      { routes: ['4'], stops: [], header: 'The 9:01pm train to Ronkonkoma is operating 10-15 minutes late.' },
      { routes: ['12'], stops: ['55'], header: 'You must be in the first four cars to exit at Forest Hills.' },
    ];
    expect(cardAlerts(alerts, departures, myStops)).toEqual([]);
  });
  it('keeps branch matches, station matches, and untargeted alerts', () => {
    expect(cardAlerts([{ routes: ['1'], stops: [], header: 'Babylon branch delays.' }], departures, myStops)).toHaveLength(1);
    // Station match rescues an alert tagged with someone else's branch.
    expect(cardAlerts([{ routes: ['12'], stops: ['237'], header: 'Penn Station concourse closed.' }], departures, myStops)).toHaveLength(1);
    // No routes, no stops: systemwide news always shows.
    expect(cardAlerts([{ routes: [], stops: [], header: 'Expect delays systemwide.' }], departures, myStops)).toHaveLength(1);
  });
  it('keeps the two most serious relevant alerts, and no irrelevant one', () => {
    // Ranked after the filter: a suspension on another branch does not push
    // out this branch's delay, and this branch's suspension leads its notices.
    const alerts = [
      { routes: ['1'], stops: [], header: 'Customers should use the north stairs at Babylon.' },
      { routes: ['1'], stops: ['237'], kind: 'station', header: 'The 7 Av entrance at Penn is closed.' },
      { routes: ['4'], stops: [], header: 'Service is suspended between Ronkonkoma and Greenport.' },
      { routes: ['1'], stops: [], header: 'Babylon branch trains are delayed up to 15 minutes.' },
      { routes: ['1'], stops: [], header: 'Babylon branch service is suspended east of Lindenhurst.' },
    ];
    expect(cardAlerts(alerts, departures, myStops).map((a) => a.header)).toEqual([
      'Babylon branch service is suspended east of Lindenhurst.',
      'Babylon branch trains are delayed up to 15 minutes.',
    ]);
    // An empty board shows the systemwide picture, ranked the same way.
    expect(cardAlerts(alerts, [], myStops).map((a) => a.header)).toEqual([
      'Service is suspended between Ronkonkoma and Greenport.',
      'Babylon branch service is suspended east of Lindenhurst.',
    ]);
  });
  it('caps at two after filtering, not before', () => {
    const alerts = [
      { routes: ['4'], stops: [], header: 'Other branch.' },
      { routes: ['4'], stops: [], header: 'Other branch again.' },
      { routes: ['1'], stops: [], header: 'Mine.' },
      { routes: ['1'], stops: [], header: 'Also mine.' },
      { routes: ['1'], stops: [], header: 'Third of mine.' },
    ];
    expect(cardAlerts(alerts, departures, myStops).map((a) => a.header)).toEqual(['Mine.', 'Also mine.']);
  });
  it('shows alerts unfiltered when the board is empty (a suspension explains it)', () => {
    const alerts = [{ routes: ['4'], stops: [], header: 'Service suspended.' }];
    expect(cardAlerts(alerts, [], myStops)).toHaveLength(1);
    expect(cardAlerts(alerts, undefined, myStops)).toHaveLength(1);
  });
  it('station notices need one of MY stations, a branch match is not enough', () => {
    // The live Riverdale case (2026-07-31): access restricted at a Hudson Line
    // station, tagged with the Hudson route, shown to a Poughkeepsie rider who
    // never touches Riverdale. Station-local news follows the station.
    const riverdale = { kind: 'station', routes: ['1'], stops: ['16'], header: 'Riverdale station north end access is restricted.' };
    const hudsonCard = [{ routeId: '1' }];
    expect(cardAlerts([riverdale], hudsonCard, ['1', '43'])).toEqual([]); // GCT + Poughkeepsie
    expect(cardAlerts([riverdale], hudsonCard, ['1', '16'])).toHaveLength(1); // Riverdale IS my stop
    // Service alerts keep the branch match: a line-wide delay tagged with an
    // incident station still reaches every rider on the line.
    const delay = { kind: 'service', routes: ['1'], stops: ['16'], header: 'Hudson Line delays after an incident at Riverdale.' };
    expect(cardAlerts([delay], hudsonCard, ['1', '43'])).toHaveLength(1);
  });

  it('tolerates digests without a stops field (mixed rollout)', () => {
    expect(cardAlerts([{ routes: ['1'], header: 'Route match, old digest.' }], departures, myStops)).toHaveLength(1);
    expect(cardAlerts([{ routes: ['4'], header: 'Route miss, old digest.' }], departures, myStops)).toHaveLength(0);
  });
  it('handles a missing digest', () => {
    expect(cardAlerts(undefined, departures, myStops)).toEqual([]);
  });
});

// /alerts/lirr and /alerts/mnr fall back to the last good digest (up to 24h
// old, stale: true) when the MTA feed fails, and a delay that has since
// cleared then sat above live trains all day.
describe('bannerAlerts (asked again at every draw)', () => {
  const alerts = [{ header: 'Delays' }];
  it('drops a banner once its digest is past the half hour, however the payload got here', () => {
    expect(bannerAlerts({ alerts, alertsAt: 10_000 }, 10_000 + STALE_ALERTS_MAX_S)).toBe(alerts);
    expect(bannerAlerts({ alerts, alertsAt: 10_000 }, 10_001 + STALE_ALERTS_MAX_S)).toEqual([]);
  });
  it('drops an alert past its own end time at the draw, and keeps the list as it came otherwise', () => {
    const dated = [{ header: 'Ends at 10,500.', until: 10_500 }, { header: 'No end.' }];
    expect(bannerAlerts({ alerts: dated, alertsAt: 10_000 }, 10_500)).toBe(dated);
    expect(bannerAlerts({ alerts: dated, alertsAt: 10_000 }, 10_501)).toEqual([{ header: 'No end.' }]);
    // A payload with nothing to date it by still has its alerts' own ends.
    expect(bannerAlerts({ alerts: dated }, 10_501)).toEqual([{ header: 'No end.' }]);
  });
  it('keeps the alerts of a payload that does not say when they were read', () => {
    expect(bannerAlerts({ alerts }, 10_000)).toBe(alerts);
    expect(bannerAlerts({ alerts }, 10_000, true)).toEqual([]); // restored from a cache older than the field
    expect(bannerAlerts({}, 10_000)).toEqual([]);
  });
});

describe('currentAlerts (stale alert digests)', () => {
  const NOW = 1_800_000_000;
  const alerts = [{ routes: [], stops: [], header: 'Expect delays systemwide.' }];

  it("keeps a fresh digest's alerts", () => {
    expect(currentAlerts({ alerts, stale: false, updatedAt: NOW - 86400 }, NOW)).toBe(alerts);
    expect(currentAlerts({ alerts }, NOW)).toBe(alerts); // an older worker, no envelope
  });
  it('keeps a stale digest through a short blip', () => {
    expect(STALE_ALERTS_MAX_S).toBe(30 * 60);
    expect(currentAlerts({ alerts, stale: true, updatedAt: NOW - 5 * 60 }, NOW)).toBe(alerts);
    expect(currentAlerts({ alerts, stale: true, updatedAt: NOW - STALE_ALERTS_MAX_S }, NOW)).toBe(alerts);
  });
  it('drops a stale digest past half an hour, or with no age to judge', () => {
    expect(currentAlerts({ alerts, stale: true, updatedAt: NOW - STALE_ALERTS_MAX_S - 1 }, NOW)).toEqual([]);
    expect(currentAlerts({ alerts, stale: true, updatedAt: NOW - 86400 }, NOW)).toEqual([]);
    expect(currentAlerts({ alerts, stale: true }, NOW)).toEqual([]);
  });
  it('leaves out alerts whose own end time has passed, fresh digest or stale', () => {
    const dated = [
      { routes: [], stops: [], header: 'Ended a minute ago.', until: NOW - 60 },
      { routes: [], stops: [], header: 'Ends in an hour.', until: NOW + 3600 },
      ...alerts,
    ];
    const kept = ['Ends in an hour.', 'Expect delays systemwide.'];
    expect(currentAlerts({ alerts: dated, stale: false, updatedAt: NOW }, NOW).map((a) => a.header)).toEqual(kept);
    expect(currentAlerts({ alerts: dated, stale: true, updatedAt: NOW - 60 }, NOW).map((a) => a.header)).toEqual(kept);
    // Its last second still counts, as the worker reads a period's end.
    expect(currentAlerts({ alerts: [{ header: 'x', until: NOW }] }, NOW)).toHaveLength(1);
  });
  it('handles a missing digest', () => {
    expect(currentAlerts(undefined, NOW)).toEqual([]);
    expect(currentAlerts({ stale: false }, NOW)).toEqual([]);
  });

  // Through the cards' own fetch. The recorded feeds are historical, so every
  // train has gone and cardAlerts would pass a systemwide alert straight on.
  const nowSec = () => Math.floor(Date.now() / 1000);
  const netWith = (pb, digest) => ({
    fetchBuffer: async () => new Uint8Array(pb),
    fetchJSON: async (u) => {
      if (String(u).includes('stations')) return [];
      if (String(u).includes('/alerts/')) return digest;
      throw new Error('offline'); // TrainTime
    },
  });
  for (const [id, cfgOf] of [
    ['lirr', () => ({ lirr: { dest: '183', origin: 'penn', alerts: true } })],
    ['mnr', () => ({ mnr: { dest: '43', alerts: true } })],
  ]) {
    it(`${id}: shows no banner from a day-old stale digest, keeps one from a short blip`, async () => {
      const { fetchData } = await import(`../site/js/widgets/${id}.js`);
      const pb = await readFile(new URL(`./fixtures/${id}.pb`, import.meta.url));
      const old = await fetchData(cfgOf(), netWith(pb, { alerts, stale: true, updatedAt: nowSec() - 86400 }));
      expect(old.alerts).toEqual([]);
      const blip = await fetchData(cfgOf(), netWith(pb, { alerts, stale: true, updatedAt: nowSec() - 5 * 60 }));
      expect(blip.alerts.map((a) => a.header)).toEqual(['Expect delays systemwide.']);
      const fresh = await fetchData(cfgOf(), netWith(pb, { alerts, stale: false, updatedAt: nowSec() }));
      expect(fresh.alerts).toHaveLength(1);
    });
  }
});

describe('trainNumFromTripId', () => {
  it('extracts the train number component', () => {
    expect(trainNumFromTripId('GO201_26_704')).toBe('704');
    expect(trainNumFromTripId('GO201_26_400_2931_METS')).toBe('400');
    expect(trainNumFromTripId('junk')).toBe(null);
  });
});

describe('mapLirr (Penn Station departure board)', () => {
  const now = 1000;
  const synthetic = {
    timestamp: now,
    trips: [
      // Penn departure, Port Washington branch
      {
        tripId: 'GO201_26_100',
        routeId: '9',
        stops: [
          { stopId: PENN_STOP_ID, arrival: null, departure: now + 300 },
          { stopId: '171', arrival: now + 2000, departure: now + 2000 },
        ],
      },
      // Grand Central train on the same branch — must never appear
      {
        tripId: 'GO201_26_200',
        routeId: '9',
        stops: [
          { stopId: '349', arrival: null, departure: now + 300 },
          { stopId: '171', arrival: now + 2000, departure: now + 2000 },
        ],
      },
      // Penn departure, Babylon branch
      {
        tripId: 'GO201_26_300',
        routeId: '1',
        stops: [
          { stopId: PENN_STOP_ID, arrival: null, departure: now + 600 },
          { stopId: '27', arrival: now + 3000, departure: now + 3000 },
        ],
      },
    ],
  };

  it('shows only trains departing Penn Station', () => {
    const vm = mapLirr(synthetic, null, { dest: '' }, now, { 171: 'Port Washington', 27: 'Babylon' });
    expect(vm.departures.map((d) => d.trainNum)).toEqual(['100', '300']);
    expect(vm.departures[0].dest).toBe('Port Washington');
    expect(vm.departures[0].branch).toBe('Port Washington');
  });

  it('filters to trains stopping at the chosen destination, any branch', () => {
    const vm = mapLirr(synthetic, null, { dest: '171' }, now, {});
    expect(vm.departures.map((d) => d.trainNum)).toEqual(['100']);
    expect(mapLirr(synthetic, null, { dest: '27' }, now, {}).departures.map((d) => d.trainNum)).toEqual(['300']);
    expect(mapLirr(synthetic, null, { dest: '999' }, now, {}).departures).toHaveLength(0);
  });

  it('merges TrainTime track assignments by train number', () => {
    const trackJson = [{ train_num: '100', track: '19', status: { held: false, canceled: false } }];
    const vm = mapLirr(synthetic, trackJson, { dest: '' }, now, {});
    expect(vm.departures.find((d) => d.trainNum === '100').track).toBe('19');
    expect(vm.departures.find((d) => d.trainNum === '300').track).toBeNull();
  });

  it('prefers the v3 actual track over sched_track', () => {
    // Live v3 shape: an arrival carries `track` once assigned (act_track was pre-v3).
    const trackJson = [{ train_num: '100', track: '21', sched_track: '19' }];
    const vm = mapLirr(synthetic, trackJson, { dest: '' }, now, {});
    expect(vm.departures.find((d) => d.trainNum === '100').track).toBe('21');
  });

  it('carries each train\'s routeId for alert relevance', () => {
    const vm = mapLirr(synthetic, null, { dest: '' }, now, {});
    expect(vm.departures.map((d) => d.routeId)).toEqual(['9', '1']);
  });

  it('never shows a scheduled track as if it were assigned', () => {
    // The MTA posts tracks minutes before departure; sched_track is their
    // internal plan and can differ from the eventual assignment (live case
    // 2026-07-30: sched 21, actual 18). A sched-only row gets no pill.
    const trackJson = [{ train_num: '100', sched_track: '19' }];
    const vm = mapLirr(synthetic, trackJson, { dest: '' }, now, {});
    expect(vm.departures.find((d) => d.trainNum === '100').track).toBeNull();
  });

  it('origin gct shows Grand Central departures only, tagged', () => {
    const vm = mapLirr(synthetic, null, { dest: '', origin: 'gct' }, now, {});
    expect(vm.departures.map((d) => d.trainNum)).toEqual(['200']);
    expect(vm.departures[0].origin).toBe('gct');
  });

  it('origin both merges the terminals and tags each row', () => {
    const vm = mapLirr(synthetic, null, { dest: '', origin: 'both' }, now, {});
    expect(vm.departures.map((d) => d.trainNum).sort()).toEqual(['100', '200', '300']);
    expect(vm.departures.find((d) => d.trainNum === '200').origin).toBe('gct');
    expect(vm.departures.find((d) => d.trainNum === '100').origin).toBe('penn');
  });

  it('never lists a fixture trip that skips Penn', async () => {
    const decoded = await decodedFixture('lirr.pb');
    const vm = mapLirr(decoded, null, { dest: '' }, decoded.timestamp, {});
    const byNum = new Map(decoded.trips.map((t) => [trainNumFromTripId(t.tripId), t]));
    for (const d of vm.departures) {
      const trip = byNum.get(d.trainNum);
      expect(trip.stops.some((s) => s.stopId === PENN_STOP_ID)).toBe(true);
    }
    const mins = vm.departures.map((d) => d.min);
    expect([...mins].sort((a, b) => a - b)).toEqual(mins);
  });

  describe('realtime verdicts', () => {
    const stop = (stopId, t, skipped = false) => ({ stopId, arrival: null, departure: t, skipped });
    const feed = {
      timestamp: now,
      trips: [
        { tripId: 'GO201_26_400', routeId: '1', canceled: true, stops: [stop(PENN_STOP_ID, now + 300), stop('27', now + 2000)] },
        { tripId: 'GO201_26_401', routeId: '1', canceled: false, stops: [stop(PENN_STOP_ID, now + 400, true), stop('27', now + 2000)] },
        // skips Babylon (its last scheduled stop): runs to Freeport instead
        { tripId: 'GO201_26_402', routeId: '1', canceled: false, stops: [stop(PENN_STOP_ID, now + 500), stop('84', now + 1500), stop('27', now + 2000, true)] },
        // NO_DATA stops (no times) still count as calls
        { tripId: 'GO201_26_403', routeId: '1', canceled: false, stops: [stop(PENN_STOP_ID, now + 600), stop('84', null), stop('27', null)] },
        // a cancelled train with no Penn stop in the update at all
        { tripId: 'GO201_26_404', routeId: '1', canceled: true, stops: [] },
        // every onward stop skipped
        { tripId: 'GO201_26_405', routeId: '1', canceled: false, stops: [stop(PENN_STOP_ID, now + 700), stop('84', now + 1500, true)] },
      ],
    };
    const names = { 27: 'Babylon', 84: 'Freeport' };

    it('makes no row for a cancelled train or one skipping the terminal', () => {
      const vm = mapLirr(feed, null, { dest: '' }, now, names);
      expect(vm.departures.map((d) => d.trainNum)).toEqual(['402', '403']);
    });

    it('names the last stop the train still calls at', () => {
      const vm = mapLirr(feed, null, { dest: '' }, now, names);
      expect(vm.departures[0]).toMatchObject({ trainNum: '402', dest: 'Freeport', destId: '84' });
      expect(vm.departures[1]).toMatchObject({ trainNum: '403', dest: 'Babylon' });
    });

    it('does not let a skipped stop satisfy the stops-at filter', () => {
      expect(mapLirr(feed, null, { dest: '27' }, now, names).departures.map((d) => d.trainNum)).toEqual(['403']);
      expect(mapLirr(feed, null, { dest: '84' }, now, names).departures.map((d) => d.trainNum)).toEqual(['402', '403']);
    });

    it('cuts a train whose update lists only the skipped stops-at station, without the terminal', () => {
      const partial = { timestamp: now, trips: [{ tripId: 'GO201_26_406', routeId: '1', canceled: false, stops: [stop('27', null, true)] }] };
      expect([...mapLirr(partial, null, { dest: '27' }, now, names).cut]).toEqual(['406']);
      expect(mapLirr(partial, null, { dest: '84' }, now, names).cut.size).toBe(0);
    });

    it('reports every train its verdicts cut, for the TrainTime merge', () => {
      expect([...mapLirr(feed, null, { dest: '' }, now, names).cut].sort()).toEqual(['400', '401', '404', '405']);
      // Skipping the stops-at station cuts too; simply not serving it does not.
      expect([...mapLirr(feed, null, { dest: '27' }, now, names).cut].sort()).toEqual(['400', '401', '402', '404', '405']);
      expect(mapLirr(synthetic, null, { dest: '27' }, now, {}).cut.size).toBe(0);
    });
  });

  it('names known branches', () => {
    expect(ROUTE_NAMES['9']).toBe('Port Washington');
    expect(ROUTE_NAMES['1']).toBe('Babylon');
  });
});

describe('mapMnr (Grand Central departure board)', () => {
  const now = 1000;
  const synthetic = {
    timestamp: now,
    trips: [
      { tripId: 'x1', routeId: '2', stops: [
        { stopId: GCT_STOP_ID, arrival: null, departure: now + 300 },
        { stopId: '54', arrival: now + 4000, departure: now + 4000 },
      ]},
      // inbound: GCT is the last stop -> not a departure
      { tripId: 'x2', routeId: '1', stops: [
        { stopId: '33', arrival: null, departure: now + 200 },
        { stopId: GCT_STOP_ID, arrival: now + 3000, departure: null },
      ]},
    ],
  };
  it('lists outbound GCT trains with line names', () => {
    const vm = mapMnr(synthetic, { dest: '' }, now, { 54: 'Southeast' });
    expect(vm.departures).toHaveLength(1);
    expect(vm.departures[0]).toMatchObject({ dest: 'Southeast', branch: 'Harlem', min: 5, routeId: '2' });
  });
  it('applies the destination filter', () => {
    expect(mapMnr(synthetic, { dest: '54' }, now, {}).departures).toHaveLength(1);
    expect(mapMnr(synthetic, { dest: '99' }, now, {}).departures).toHaveLength(0);
  });
  it('every fixture departure really leaves Grand Central', async () => {
    const decoded = await decodedFixture('mnr.pb');
    const vm = mapMnr(decoded, { dest: '' }, decoded.timestamp, {});
    const mins = vm.departures.map((d) => d.min);
    expect([...mins].sort((a, b) => a - b)).toEqual(mins);
  });
  it('drops cancelled trains and trains skipping GCT, and never counts a skipped stop', () => {
    const stop = (stopId, t, skipped = false) => ({ stopId, arrival: null, departure: t, skipped });
    const feed = { timestamp: now, trips: [
      { tripId: 'c', routeId: '2', canceled: true, stops: [stop(GCT_STOP_ID, now + 300), stop('54', now + 4000)] },
      { tripId: 's', routeId: '2', canceled: false, stops: [stop(GCT_STOP_ID, now + 400, true), stop('54', now + 4000)] },
      { tripId: 'd', routeId: '2', canceled: false, stops: [stop(GCT_STOP_ID, now + 500), stop('50', now + 3000), stop('54', now + 4000, true)] },
      { tripId: 'n', routeId: '2', canceled: false, stops: [stop(GCT_STOP_ID, now + 600), stop('54', null)] },
    ] };
    const names = { 50: 'Brewster', 54: 'Southeast' };
    expect(mapMnr(feed, { dest: '' }, now, names).departures.map((d) => d.dest)).toEqual(['Brewster', 'Southeast']);
    expect(mapMnr(feed, { dest: '54' }, now, names).departures.map((d) => d.t)).toEqual([now + 600]);
  });
  it('names the lines', () => {
    expect(MNR_ROUTES['1']).toBe('Hudson');
    expect(MNR_ROUTES['3']).toBe('New Haven');
  });
});

describe('mapPath', () => {
  const digest = { stations: { '33S': {
    ToNY: [],
    ToNJ: [
      { t: 1045, headSign: 'Hoboken', lineColors: ['4D92FB', 'FF9900'] },
      { t: 1120, headSign: 'Journal Square', lineColors: ['FF9900'] },
      { t: 400, headSign: 'Departed', lineColors: [] }, // in the past -> dropped
    ],
  } } };
  it('filters direction, computes minutes, drops departed trains', () => {
    const vm = mapPath(digest, { station: '33S', dir: 'ToNJ' }, 1000);
    expect(vm.sections).toHaveLength(1);
    expect(vm.sections[0].label).toBe('To New Jersey');
    expect(vm.sections[0].rows).toEqual([
      { min: 1, t: 1045, dest: 'Hoboken', colors: ['4D92FB', 'FF9900'] },
      { min: 2, t: 1120, dest: 'Journal Square', colors: ['FF9900'] },
    ]);
  });
  it('renders both directions as two sections', () => {
    const vm = mapPath(digest, { station: '33S', dir: 'both' }, 1000);
    expect(vm.sections.map((s) => s.dir)).toEqual(['ToNY', 'ToNJ']);
  });
  it('handles unknown stations and missing digests as empty sections', () => {
    expect(mapPath({}, { station: 'WTC', dir: 'both' }, 0).sections.every((s) => s.rows.length === 0)).toBe(true);
    expect(Object.keys(PATH_STATIONS)).toHaveLength(13);
  });
  it("carries a wedged feed's stale flag and clock to the card", async () => {
    // The worker projects from each message's own lastUpdated and flags the
    // digest stale past 15 minutes (worker/src/path.js); trains projected
    // from a clock that old have left, and the card drops them.
    const { fetchData } = await import('../site/js/widgets/path.js');
    const at = Math.floor(Date.now() / 1000) - 20 * 60;
    const wedged = { updatedAt: at, stale: true, stations: { '33S': { ToNY: [], ToNJ: [{ t: at + 300, headSign: 'Hoboken', lineColors: [] }] } } };
    const vm = await fetchData({ path: { station: '33S', dir: 'ToNJ' } }, { fetchJSON: async () => wedged });
    expect(vm.stale).toBe(true);
    expect(vm.updatedAt).toBe(at);
    expect(vm.sections[0].rows).toEqual([]);
  });
});

describe('mapFerry', () => {
  // The worker's digest joins NYC Ferry's schedule with its live feed, so each
  // trip carries its own route and headsign (worker/src/ferry.js).
  const ER = { name: 'East River', color: '00839C' };
  const data = { stops: [{ id: '17', name: 'East 34th Street' }, { id: '4', name: 'Hunters Point South' }, { id: '87', name: 'Wall St/Pier 11' }] };
  const digest = { trips: [
    { tripId: '52', live: true, route: ER, headsign: 'Wall St./Pier 11', stops: [{ stopId: '17', t: 1300 }, { stopId: '4', t: 1900 }, { stopId: '87', t: 2500 }] },
    { tripId: '999', live: true, route: null, stops: [{ stopId: '4', t: 1400 }, { stopId: '17', t: 2000 }] }, // no sailing in the schedule
    { tripId: '53', live: false, route: ER, headsign: 'East 34th Street', stops: [{ stopId: '87', t: 1200 }, { stopId: '17', t: 1800 }] }, // terminates at landing
    { tripId: '54', live: true, route: ER, headsign: 'Wall St./Pier 11', stops: [{ stopId: '17', t: 900 }, { stopId: '87', t: 1500 }] }, // already departed
  ] };

  it('lists future departures from the landing with the trip\'s own route and headsign', () => {
    const vm = mapFerry(digest, data, '17', 1000);
    expect(vm.landingName).toBe('East 34th Street');
    expect(vm.departures[0]).toEqual({ min: 5, t: 1300, dest: 'Wall St./Pier 11', route: ER });
  });
  it('excludes terminating and departed trips', () => {
    const vm = mapFerry(digest, data, '17', 1000);
    expect(vm.departures.map((d) => d.t)).toEqual([1300]);
  });
  it('a trip with no route draws no chip and no headsign goes by its last landing', () => {
    const vm4 = mapFerry(digest, data, '4', 1000);
    const bare = vm4.departures.find((d) => d.t === 1400);
    expect(bare.dest).toBe('East 34th Street');
    expect(bare.route).toBeNull();
  });
  it('a sailing cut short (the worker drops its headsign) names its real last landing', () => {
    const cut = { trips: [{ tripId: '74', live: true, route: ER, stops: [{ stopId: '87', t: 2000 }, { stopId: '4', t: 3000 }] }] };
    expect(mapFerry(cut, data, '87', 1000).departures[0]).toMatchObject({ dest: 'Hunters Point South', route: ER });
  });
  it('reads the old worker\'s payload without throwing (beta runs on the production API until a promote)', () => {
    // Trips with only tripId and stops, a `short` flag, no landings.
    const old = { updatedAt: 1, stale: false, trips: [
      { tripId: '52', stops: [{ stopId: '17', t: 1300 }, { stopId: '87', t: 2500 }] },
      { tripId: '55', stops: [{ stopId: '17', t: 1400 }, { stopId: '4', t: 1900 }], short: true },
    ] };
    const vm = mapFerry(old, data, '17', 1000);
    expect(vm.landingName).toBe('East 34th Street');
    expect(vm.departures).toEqual([
      { min: 5, t: 1300, dest: 'Wall St/Pier 11', route: null },
      { min: 7, t: 1400, dest: 'Hunters Point South', route: null },
    ]);
    expect(() => mapFerry({ trips: [{ tripId: 'x' }, null] }, data, '17', 1000)).not.toThrow();
  });
  it('names landings from the digest first, the bundle second', () => {
    const named = { ...digest, landings: [{ id: '17', name: 'East 34th St (renamed)' }] };
    expect(mapFerry(named, data, '17', 1000).landingName).toBe('East 34th St (renamed)');
    expect(mapFerry(named, data, '4', 1000).landingName).toBe('Hunters Point South');
  });
  it('reads Governors Island\'s old id (111) and its new one (65) as one landing', () => {
    // The December 2026 schedule renumbered the landing; a board saved on 111
    // must keep its boats whether or not its config has been normalised since.
    const gi = { landings: [{ id: '65', name: 'Governors Island' }], trips: [
      { tripId: '2518', live: true, route: { name: 'South Brooklyn', color: 'FFD100' }, headsign: 'East 34th Street', stops: [{ stopId: '65', t: 1300 }, { stopId: '24', t: 1800 }] },
    ] };
    for (const landing of ['111', '65']) {
      const vm = mapFerry(gi, { stops: [] }, landing, 1000);
      expect(vm.landingName, landing).toBe('Governors Island');
      expect(vm.departures.map((d) => d.dest), landing).toEqual(['East 34th Street']);
    }
  });
  it('survives missing static data', () => {
    const vm = mapFerry({ trips: [{ tripId: '9', stops: [{ stopId: '17', t: 1300 }, { stopId: '87', t: 2500 }] }] }, null, '17', 1000);
    expect(vm.departures[0].dest).toBe('Ferry');
  });
});

describe('mapSubwayStatus aliases', () => {
  it("matches shuttle 'S' against GS/FS/H route ids", () => {
    const alerts = [{ routes: ['GS'], header: '42 St Shuttle suspended' }];
    const vm = mapSubwayStatus(alerts, ['S']);
    expect(vm[0]).toMatchObject({ line: 'S', ok: false });
    expect(vm[0].headers[0]).toContain('Shuttle');
  });
  it('matches 6 against the 6X express variant', () => {
    const vm = mapSubwayStatus([{ routes: ['6X'], header: 'Express delays' }], ['6']);
    expect(vm[0].ok).toBe(false);
  });
  it('still shows Good Service for an unaffected line', () => {
    const vm = mapSubwayStatus([{ routes: ['GS'], header: 'x' }], ['1']);
    expect(vm[0].ok).toBe(true);
  });
});

describe('extendDepartures (TrainTime beyond the GTFS-RT window)', () => {
  const gtfs = [
    { t: 1000, trainNum: '100', dest: 'Babylon' },
    { t: 2000, trainNum: '102', dest: 'Babylon' },
  ];
  const tt = [
    { t: 1000, trainNum: '100', dest: 'Babylon' }, // in-window duplicate
    { t: 9000, trainNum: '104', dest: 'Babylon' }, // beyond the window
    { t: 5000, trainNum: '106', dest: 'Babylon' },
  ];
  let extendDepartures;
  beforeAll(async () => { ({ extendDepartures } = await import('../site/js/widgets/lirr.js')); });
  it('appends only trains the window does not know, sorted by time', () => {
    const out = extendDepartures(gtfs, tt);
    expect(out.map((d) => d.trainNum)).toEqual(['100', '102', '106', '104']);
  });
  it('keeps the realtime row when both sources know a train', () => {
    const out = extendDepartures(gtfs, [{ t: 1001, trainNum: '100', dest: 'Babylon', track: '19' }]);
    expect(out.find((d) => d.trainNum === '100').t).toBe(1000);
  });
  it('caps the merged board at the feeds\' 12-row promise', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ t: 3000 + i, trainNum: String(200 + i) }));
    expect(extendDepartures(gtfs, many)).toHaveLength(12);
  });
  it('tolerates rows without train numbers', () => {
    const out = extendDepartures([{ t: 1000, trainNum: null }], [{ t: 2000, trainNum: null }]);
    expect(out).toHaveLength(2);
  });
});

describe('LIRR fetchData: the official verdict wins over TrainTime', () => {
  const { FeedMessage, TripDescriptor, TripUpdate } = GtfsRealtimeBindings.transit_realtime;
  const stations = [
    { id: '171', name: 'Port Washington', tt: 'PWS' },
    { id: '84', name: 'Great Neck', tt: 'GNK' },
  ];
  // Trains 500-503 leave Penn for Port Washington; TrainTime has not heard
  // of any verdict and lists all four, plus 504 beyond the realtime window.
  const feedAt = (ts, nowSec) => FeedMessage.encode(FeedMessage.fromObject({
    header: { gtfsRealtimeVersion: '2.0', timestamp: ts },
    entity: [
      ['500', TripDescriptor.ScheduleRelationship.CANCELED, 0],
      ['501', TripDescriptor.ScheduleRelationship.SCHEDULED, 1], // skips Penn
      ['502', TripDescriptor.ScheduleRelationship.SCHEDULED, 2], // skips Port Washington
      ['503', TripDescriptor.ScheduleRelationship.SCHEDULED, 0],
    ].map(([num, rel, skip], i) => ({
      id: num,
      tripUpdate: {
        trip: { tripId: `GO201_26_${num}`, routeId: '9', scheduleRelationship: rel },
        stopTimeUpdate: [
          { stopId: PENN_STOP_ID, departure: { time: nowSec + 600 + i * 60 }, scheduleRelationship: skip === 1 ? TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED : 0 },
          { stopId: '84', departure: { time: nowSec + 1800 + i * 60 } },
          { stopId: '171', departure: { time: nowSec + 2400 + i * 60 }, scheduleRelationship: skip === 2 ? TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED : 0 },
        ],
      },
    })),
  })).finish();
  const traintime = (nowSec) => ['500', '501', '502', '503', '504'].map((num, i) => ({
    time: nowSec + (num === '504' ? 9000 : 600 + i * 60), direction: 'E', branch: 'PW', train_num: Number(num),
    stops: ['GNK', 'PWS'], status: { canceled: false },
  }));
  const run = async (feedAgeSec) => {
    vi.resetModules(); // a fresh module, so no earlier test's station list is cached
    const { fetchData } = await import('../site/js/widgets/lirr.js');
    const nowSec = Math.floor(Date.now() / 1000);
    const buf = feedAt(nowSec - feedAgeSec, nowSec);
    const net = {
      fetchBuffer: async () => buf,
      fetchJSON: async (u) => {
        if (String(u).includes('stations')) return stations;
        if (String(u).includes('mylirr')) return { arrivals: traintime(nowSec) };
        throw new Error('offline');
      },
    };
    return fetchData({ lirr: { dest: '171', origin: 'penn', alerts: false } }, net);
  };

  it('keeps cancelled and skipping trains off a board TrainTime tops up', async () => {
    const vm = await run(30);
    expect(vm.viaTraintime).toBeUndefined();
    expect(vm.departures.map((d) => d.trainNum)).toEqual(['503', '504']);
    expect(vm).not.toHaveProperty('cut'); // the verdicts stay out of the cached vm
  });

  it('applies no verdict from a wedged feed: the TrainTime fallback board stands', async () => {
    const vm = await run(20 * 60);
    expect(vm.viaTraintime).toBe(true);
    expect(vm.departures.map((d) => d.trainNum)).toEqual(['500', '501', '502', '503', '504']);
  });
});

describe('mapTrainTime (LIRR fallback board)', () => {
  const now = 1000;
  const stations = [
    { id: '183', name: 'Rockville Centre', tt: 'RVC' },
    { id: '27', name: 'Babylon', tt: 'BTA' },
    { id: '102', name: 'Jamaica', tt: 'JAM' },
  ];
  const perOrigin = [
    { key: 'penn', arrivals: [
      // departing eastbound, stops at RVC then Babylon
      { time: now + 300, direction: 'E', branch: 'BY', train_num: 6190, track: '18', stops: ['JAM', 'RVC', 'BTA'], status: { canceled: false } },
      // inbound westbound run: never a departure
      { time: now + 200, direction: 'W', branch: 'PW', train_num: 6369, stops: ['JAM'], status: {} },
      // already left
      { time: now - 60, direction: 'E', branch: 'BY', train_num: 6100, stops: ['RVC'], status: {} },
      // canceled
      { time: now + 400, direction: 'E', branch: 'BY', train_num: 6101, stops: ['RVC'], status: { canceled: true } },
    ] },
    { key: 'gct', arrivals: [
      // sched_track only: no assignment yet, so the row must carry no track
      { time: now + 500, direction: 'E', branch: 'BY', train_num: 6272, sched_track: '203', stops: ['JAM', 'RVC', 'BTA'], status: {} },
    ] },
  ];
  it('builds departures from eastbound rows, filtered to the stops-at station', () => {
    const { mapTrainTime } = trainTimeMod;
    const vm = mapTrainTime(perOrigin, { dest: '183' }, now, stations);
    expect(vm.departures.map((d) => d.trainNum)).toEqual(['6190', '6272']);
    expect(vm.departures[0]).toMatchObject({ dest: 'Babylon', destId: '27', origin: 'penn', branch: 'Babylon', track: '18', min: 5, routeId: '1' });
    expect(vm.departures[1]).toMatchObject({ origin: 'gct', track: null, routeId: '1' });
  });
  it('leaves out trains the realtime feed cut before the 12-row cap, so a later train takes the place', () => {
    const { mapTrainTime } = trainTimeMod;
    const arrivals = Array.from({ length: 13 }, (_, i) => ({ time: now + 600 + i * 60, direction: 'E', branch: 'BY', train_num: 700 + i, stops: ['BTA'], status: {} }));
    const nums = mapTrainTime([{ key: 'penn', arrivals }], {}, now, stations, new Set(['700'])).departures.map((d) => d.trainNum);
    expect(nums).toHaveLength(12);
    expect(nums).not.toContain('700');
    expect(nums).toContain('712');
  });
  it('drops everything when the chosen station has no tt code (no dishonest unfiltered board)', () => {
    const { mapTrainTime } = trainTimeMod;
    expect(mapTrainTime(perOrigin, { dest: '999' }, now, stations).departures).toHaveLength(0);
  });
  it('parses the real TrainTime NYK payload into a sane eastbound board (guards upstream schema drift)', async () => {
    const { mapTrainTime } = trainTimeMod;
    const payload = await jsonFixture('traintime-nyk.json'); // captured live LIRR v3 response
    const arrivals = payload.arrivals ?? [];
    expect(arrivals.length).toBeGreaterThan(0);
    // Anchor "now" just before the earliest row so the time filter keeps them all;
    // then only direction/stops/canceled thin the board.
    const nowSec = Math.min(...arrivals.map((a) => a.time)) - 60;
    const { departures } = mapTrainTime([{ key: 'nyk', arrivals }], {}, nowSec, []);
    expect(departures.length).toBeGreaterThan(0);
    expect(departures.length).toBeLessThanOrEqual(12); // slice cap
    // Every row: future, eastbound-derived (has a dest), sane minutes, ascending.
    expect(departures.every((d) => d.t > nowSec && d.min >= 1 && typeof d.dest === 'string' && d.dest)).toBe(true);
    for (let i = 1; i < departures.length; i++) expect(departures[i].t).toBeGreaterThanOrEqual(departures[i - 1].t);
  });
  let trainTimeMod;
  beforeAll(async () => { trainTimeMod = await import('../site/js/widgets/lirr.js'); });
});

describe('rail boards force a stops-at pick', () => {
  const noNet = {
    fetchJSON: () => { throw new Error('no fetch'); },
    fetchBuffer: () => { throw new Error('no fetch'); },
  };
  it('marks the vm stale when the feed timestamp is old (wedged upstream)', async () => {
    // The recorded fixture's timestamp is historical, so against the real
    // clock it reads as a wedged feed — the card must dim, not look fresh.
    const { fetchData } = await import('../site/js/widgets/lirr.js');
    const buf = await readFile(new URL('./fixtures/lirr.pb', import.meta.url));
    const net = {
      fetchBuffer: async () => new Uint8Array(buf),
      fetchJSON: async (u) => { if (String(u).includes('stations')) return []; throw new Error('offline'); },
    };
    const vm = await fetchData({ lirr: { dest: '183', origin: 'penn', alerts: false } }, net);
    expect(vm.stale).toBe(true);
    expect(vm.updatedAt).toBeGreaterThan(0);
  });

  it('lirr/mnr/amtrak fetchData short-circuit to needsStation without touching the network', async () => {
    const { fetchData: lirrFetch } = await import('../site/js/widgets/lirr.js');
    const { fetchData: mnrFetch } = await import('../site/js/widgets/mnr.js');
    const { fetchData: amtrakFetch } = await import('../site/js/widgets/amtrak.js');
    expect(await lirrFetch({ lirr: { dest: '', origin: 'penn' } }, noNet)).toEqual({ departures: [], needsStation: true });
    expect(await mnrFetch({ mnr: { dest: '' } }, noNet)).toEqual({ departures: [], needsStation: true });
    expect(await amtrakFetch({ amtrak: { dest: '' } }, noNet)).toEqual({ departures: [], needsStation: true });
  });
});

describe('transit line chips (lines.js)', () => {
  // WCAG 2.x relative luminance + contrast, implemented here on purpose: the
  // ink column in lines.js is a hand-picked table, so it deserves a check that
  // doesn't share code with it.
  const lin = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const lum = (hex) => {
    const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
    const n = parseInt(h, 16);
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  // Chip text is 17px/600 — under WCAG's large-text threshold, so 4.5:1 applies.
  // The New Haven red is the one deliberate exception: white on #EE0034
  // measures 4.48, and it ships anyway because it IS the MTA's own signage
  // pairing (the approved mockup shows it) and WCAG 2.x under-rates white on
  // saturated red — black would score 4.69 and read worse. Pinned below so the
  // shortfall can never grow, and so no other line can join the exception.
  const AA_EXEMPT = new Set(['New Haven', 'New Canaan', 'Danbury', 'Waterbury']);

  it('has a color for every line name the three widgets can produce', () => {
    const names = [...Object.values(ROUTE_NAMES), ...Object.values(TT_BRANCH_NAMES), ...Object.values(MNR_ROUTES), ...NJT_LINES];
    expect(names.length).toBeGreaterThan(26); // guards against an empty spread
    for (const name of names) expect(LINE_COLORS[name], `no chip color for ${name}`).toBeTruthy();
  });

  it('uses the official MTA hexes, with the New Haven branches on the trunk red', () => {
    expect(LINE_COLORS.Babylon.bg).toBe('#00985F');
    expect(LINE_COLORS['Port Washington'].bg).toBe('#C60C30');
    expect(LINE_COLORS.Hudson.bg).toBe('#009B3A');
    expect(LINE_COLORS.Harlem.bg).toBe('#0039A6');
    expect(LINE_COLORS['New Haven'].bg).toBe('#EE0034');
    for (const branch of ['New Canaan', 'Danbury', 'Waterbury']) {
      expect(LINE_COLORS[branch].bg).toBe(LINE_COLORS['New Haven'].bg);
    }
  });

  it('uses the official NJ Transit hexes, keyed by the verbatim feed line names', () => {
    // The keys ARE config.js NJT_LINES, so a rename there without a color here
    // is caught by the coverage test above; these pin the six hexes themselves.
    expect(LINE_COLORS['Northeast Corridor Line'].bg).toBe('#EF3E42');
    expect(LINE_COLORS['North Jersey Coast Line'].bg).toBe('#00A4E4');
    expect(LINE_COLORS['Morris & Essex Line'].bg).toBe('#00A94F');
    expect(LINE_COLORS['Montclair-Boonton Line'].bg).toBe('#E66B5B');
    expect(LINE_COLORS['Gladstone Branch'].bg).toBe('#A2D5AE');
    expect(LINE_COLORS['Raritan Valley Line'].bg).toBe('#FAA634');
    // NJT's palette is bright end to end: all six take black ink, none needs an
    // AA exception, and none may quietly acquire one.
    for (const name of NJT_LINES) {
      expect(LINE_COLORS[name].ink, `${name} ink`).toBe('#000');
      expect(AA_EXEMPT.has(name), `${name} must stay on the 4.5:1 gate`).toBe(false);
    }
  });

  it('shows the short line name on the chip while keeping the feed string as the key', () => {
    // NJT only: the MTA entries carry no label and must render their key.
    expect(lineChip('Northeast Corridor Line')).toContain('>Northeast Corridor</b>');
    expect(lineChip('North Jersey Coast Line')).toContain('>North Jersey Coast</b>');
    expect(lineChip('Morris & Essex Line')).toContain('>Morris &#38; Essex</b>'); // label escapes too
    expect(lineChip('Montclair-Boonton Line')).toContain('>Montclair-Boonton</b>');
    expect(lineChip('Gladstone Branch')).toContain('>Gladstone</b>'); // not a suffix strip
    expect(lineChip('Raritan Valley Line')).toContain('>Raritan Valley</b>');
    for (const name of NJT_LINES) expect(LINE_COLORS[name].label).not.toBe(name);
    for (const [name, c] of Object.entries(LINE_COLORS)) {
      if (!NJT_LINES.includes(name)) expect(c.label, `${name} must not be relabelled`).toBeUndefined();
    }
  });

  it('picks the chip ink that clears 4.5:1 and beats the alternative', () => {
    for (const [name, c] of Object.entries(LINE_COLORS)) {
      if (AA_EXEMPT.has(name)) continue;
      const chosen = contrast(c.bg, c.ink);
      expect(chosen, `${name}: ${c.ink} on ${c.bg}`).toBeGreaterThanOrEqual(4.5);
      expect(chosen, `${name}: ${c.ink} is not the higher-contrast ink`)
        .toBeGreaterThan(contrast(c.bg, c.ink === '#000' ? '#fff' : '#000'));
    }
  });

  it('holds the New Haven red at its documented white-on-red shortfall', () => {
    for (const name of AA_EXEMPT) {
      expect(LINE_COLORS[name].ink).toBe('#fff');
      const r = contrast(LINE_COLORS[name].bg, '#fff');
      expect(r).toBeGreaterThan(4.4);
      expect(r).toBeLessThan(4.5);
    }
  });

  it('renders a known line as a filled chip in its own colors', () => {
    const chip = lineChip('Babylon');
    expect(chip).toContain('class="train__linechip"');
    expect(chip).toContain('background:#00985F');
    expect(chip).toContain('color:#000');
    expect(chip).toContain('>Babylon</b>');
  });

  it('renders nothing at all for a missing branch name', () => {
    for (const empty of ['', '   ', null, undefined]) {
      expect(lineChip(empty)).toBe('');
      expect(metaLine([{ html: lineChip(empty) }])).toBe('');
    }
  });

  it('falls back to plain escaped text for a line it does not know', () => {
    expect(lineChip('Shore Line East')).toBe('Shore Line East');
    expect(lineChip('Babylon & Co')).toBe('Babylon &#38; Co');
    const hostile = lineChip('<img src=x onerror="alert(1)">');
    expect(hostile).not.toContain('<img');
    expect(hostile).not.toContain('"');
  });

  // This file runs without a DOM, so the markup is read as a string: `text`
  // strips the tags the way textContent would.
  const text = (html) => html.replace(/<[^>]+>/g, '');

  it('metaLine gives every token after the first its own leading separator', () => {
    // The dot lives INSIDE the token's no-wrap span, so a wrapped line can only
    // break before "· 9:54 AM", never between the dot and the time.
    const html = metaLine([{ html: lineChip('Hudson') }, { html: '9:54 AM', cls: 'train__time' }, { html: 'BOARDING' }]);
    expect(html).toBe(
      `<span class="train__nb">${lineChip('Hudson')}</span> `
      + '<span class="train__nb train__time">· 9:54 AM</span> '
      + '<span class="train__nb">· BOARDING</span>',
    );
    expect(text(html)).toBe('Hudson · 9:54 AM · BOARDING');
    // Break opportunities are the plain spaces BETWEEN spans; no token ends on
    // a dot, so no wrap can strand one.
    expect(html).not.toMatch(/·\s*<\/span>/);
  });

  it('metaLine drops empty tokens with their separators', () => {
    // A nameless branch reads "8:46 PM", not "· 8:46 PM"; a missing status
    // leaves no trailing dot.
    expect(metaLine([{ html: lineChip('') }, { html: '8:46 PM' }, { html: '' }, null]))
      .toBe('<span class="train__nb">8:46 PM</span>');
    expect(text(metaLine([{ html: 'Shore Line East' }, { html: '8:46 PM' }]))).toBe('Shore Line East · 8:46 PM');
    expect(metaLine([])).toBe('');
  });
});
