// The LIRR and Metro-North departure routes (worker/src/rail.js). The routes
// answer with the cards' whole view-model, so the core of this file is parity:
// the same upstream bytes through the route and through the build the cards
// ran in the browser before the routes existed (the oracle below: the whole
// feed decoded, TrainTime and the alerts digest fetched as the card fetched
// them) must come out deep-equal, for every setting a card can hold. The route
// builds from a slimmed copy of the feed (slimLirrFeed, slimMnrFeed in
// site/js/rail-map.js), so these tests are also what proves the slimming loses
// nothing a board reads. The cards' own fetchData now only asks the route; the
// last block checks that what it asks is what the route accepts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env } from 'cloudflare:test';
import GtfsRt from 'gtfs-realtime-bindings';
import worker from '../../worker/src/index.js';
import { CHECKS } from '../../worker/src/health.js';
import { RAIL_TTL_S, RAIL_FAIL_BACKOFF_S } from '../../worker/src/rail.js';
import { fetchData as lirrFetch } from '../../site/js/widgets/lirr.js';
import { fetchData as mnrFetch } from '../../site/js/widgets/mnr.js';
import { decodeGtfsRt } from '../../site/js/gtfs.js';
import {
  slimLirrFeed, slimMnrFeed, LIRR_ORIGINS, LIRR_FEED_URL, MNR_FEED_URL, TRAINTIME_BASE, TRAINTIME_HEADERS,
  activeOrigins, trainTimeArrivals, lirrBoard, mnrBoard, lirrAlertStops, mnrAlertStops, addAlerts,
} from '../../site/js/rail-map.js';
import LIRR_STATIONS from '../../site/data/stations-lirr.json';
import MNR_STATIONS from '../../site/data/stations-mnr.json';
import TRAINTIME_NYK from '../fixtures/traintime-nyk.json';
// The recorded feeds, inlined as data URLs (worker/vitest.config.js lists .pb
// as an asset): a Worker test has no file system to read them from.
import LIRR_PB_URL from '../fixtures/lirr.pb?inline';
import MNR_PB_URL from '../fixtures/mnr.pb?inline';

const bytesOf = (dataUrl) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const LIRR_PB = bytesOf(LIRR_PB_URL);
const MNR_PB = bytesOf(MNR_PB_URL);
const LIRR_AT = decodeGtfsRt(LIRR_PB).timestamp;
const MNR_AT = decodeGtfsRt(MNR_PB).timestamp;

const ctx = { waitUntil() {}, passThroughOnException() {} };
const call = (path) => worker.fetch(new Request(`https://api.test${path}`), env, ctx);

// An MTA alerts feed (camsys JSON) whose rows exercise the card's relevance
// filter: one systemwide, one for the Babylon branch (LIRR route 1) and the
// Harlem line (MNR route 2), one for lines that never reach the stations the
// tests pick (Port Washington, LIRR 9; Pascack Valley, MNR 8), and a station
// notice for Jamaica (LIRR 102) and Harlem-125 St (MNR 4).
const alertsFeed = () => ({
  header: { gtfs_realtime_version: '2.0', incrementality: 'FULL_DATASET', timestamp: 1782973000 },
  entity: [
    { alert: { informed_entity: [], header_text: { translation: [{ language: 'en', text: 'Expect delays systemwide.' }] } } },
    { alert: { informed_entity: [{ route_id: '1' }, { route_id: '2' }], header_text: { translation: [{ language: 'en', text: 'Trains are running with delays.' }] } } },
    { alert: { informed_entity: [{ route_id: '9' }, { route_id: '8' }], header_text: { translation: [{ language: 'en', text: 'No trains between two far places.' }] } } },
    {
      alert: {
        informed_entity: [{ route_id: '1', stop_id: '102' }, { route_id: '2', stop_id: '4' }],
        header_text: { translation: [{ language: 'en', text: 'The elevator is out of service.' }] },
        'transit_realtime.mercury_alert': { alert_type: 'Station Notice' },
      },
    },
  ],
});

// The upstreams by name. Each entry is a body (bytes for the feeds, an object
// for the JSON ones), { status } for an error answer, or { throw: true } for a
// network failure, or a function of the call's number (from 1) answering one of
// those. Calls are counted per name.
const NAMES = [
  ['lirrFeed', /lirr%2Fgtfs-lirr/],
  ['mnrFeed', /mnr%2Fgtfs-mnr/],
  ['nyk', /mylirr\.org\/arrivals\/NYK$/],
  ['gct', /mylirr\.org\/arrivals\/GCT$/],
  ['lirrAlerts', /lirr-alerts\.json/],
  ['mnrAlerts', /mnr-alerts\.json/],
];
function upstream(over = {}) {
  const bodies = {
    lirrFeed: LIRR_PB, mnrFeed: MNR_PB, nyk: TRAINTIME_NYK, gct: { arrivals: [] },
    lirrAlerts: alertsFeed(), mnrAlerts: alertsFeed(), ...over,
  };
  const calls = Object.fromEntries(NAMES.map(([n]) => [n, 0]));
  const headers = {};
  vi.stubGlobal('fetch', vi.fn(async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const name = NAMES.find(([, re]) => re.test(url))?.[0];
    if (!name) throw new Error(`unmocked fetch: ${url}`);
    calls[name] += 1;
    headers[name] = new Headers(init?.headers);
    const b = typeof bodies[name] === 'function' ? bodies[name](calls[name]) : bodies[name];
    if (b?.throw) throw new TypeError('network down');
    if (b?.status) return new Response('upstream error', { status: b.status });
    if (b instanceof Uint8Array) return new Response(b.slice(), { headers: { 'Content-Type': 'application/x-protobuf' } });
    return new Response(JSON.stringify(b), { headers: { 'Content-Type': 'application/json' } });
  }));
  return { calls, headers };
}

// The oracle: the board-side build the cards ran until the routes replaced it,
// kept here on the same bytes. The whole feed, decoded and not slimmed;
// TrainTime per active terminal, a failure an empty list; the clock read once
// both are in hand; the digest from the worker's /alerts route (the URL the
// card fetched), so both sides read the one cached digest, and a digest that
// cannot be had leaves `alerts: []`. Every upstream answers from `upstream`,
// through the stubbed fetch, and fails the way net.js fails, on anything but
// a 2xx.
const okJson = async (res) => {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
async function feedBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}
function withDigest(vm, system, stopIds, nowSec) {
  return call(`/alerts/${system}`).then(okJson).then(
    (digest) => addAlerts(vm, digest, stopIds, nowSec),
  ).catch(() => { vm.alerts = []; return vm; });
}
async function lirrOracle({ lirr: cfg }) {
  const decoded = decodeGtfsRt(await feedBytes(LIRR_FEED_URL));
  const perOrigin = await Promise.all(activeOrigins(cfg.origin).map(async (key) => ({
    key,
    arrivals: await fetch(TRAINTIME_BASE + LIRR_ORIGINS[key].tt, { headers: TRAINTIME_HEADERS })
      .then(okJson).then(trainTimeArrivals).catch(() => []),
  })));
  const nowSec = Math.floor(Date.now() / 1000);
  const vm = lirrBoard({ decoded, perOrigin, stations: LIRR_STATIONS, cfg, nowSec });
  return cfg.alerts ? withDigest(vm, 'lirr', lirrAlertStops(cfg), nowSec) : vm;
}
async function mnrOracle({ mnr: cfg }) {
  const decoded = decodeGtfsRt(await feedBytes(MNR_FEED_URL));
  const nowSec = Math.floor(Date.now() / 1000);
  const vm = mnrBoard({ decoded, stations: MNR_STATIONS, cfg, nowSec });
  return cfg.alerts ? withDigest(vm, 'mnr', mnrAlertStops(cfg), nowSec) : vm;
}
// What the card's vm looks like once it has been through JSON, as the route's has.
const roundTrip = (vm) => JSON.parse(JSON.stringify(vm));

const KEYS = [
  'rail/lirr%3Afeed', 'rail/mnr%3Afeed', 'rail/lirr%3Att%3ANYK', 'rail/lirr%3Att%3AGCT',
  'fail/rail-lirr%3Afeed', 'fail/rail-mnr%3Afeed', 'fail/rail-lirr%3Att%3ANYK', 'fail/rail-lirr%3Att%3AGCT',
  ...['lirr', 'mnr'].flatMap((s) => ['fresh', 'stale', 'fail'].map((k) => `${k}/alerts%3A${s}`)),
].map((k) => new Request(`https://api.test/__cache/${k}`));
const clearRail = () => Promise.all(KEYS.map((k) => caches.default.delete(k)));

// Stand a minute after the recorded feed's clock, so its trains are ahead and
// the feed reads as live, or later to read it as wedged.
const at = (sec) => vi.spyOn(Date, 'now').mockReturnValue(sec * 1000);

beforeEach(clearRail);
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await clearRail();
});

const lirrPath = (origin, dest, alerts = 1) => `/lirr/departures?origin=${origin}&dest=${dest}&alerts=${alerts}`;
const mnrPath = (dest, alerts = 1) => `/mnr/departures?dest=${dest}&alerts=${alerts}`;

describe('/lirr/departures and /mnr/departures: parameters', () => {
  it.each([
    ['/lirr/departures?dest=102&alerts=1', 'bad_origin'], // origin is required
    ['/lirr/departures?origin=jamaica&dest=102&alerts=1', 'bad_origin'],
    ['/lirr/departures?origin=Penn&dest=102&alerts=1', 'bad_origin'],
    ['/lirr/departures?origin=penn&alerts=1', 'bad_dest'], // no unpicked mode on the route
    ['/lirr/departures?origin=penn&dest=99999&alerts=1', 'bad_dest'],
    ['/lirr/departures?origin=penn&dest=constructor&alerts=1', 'bad_dest'],
    ['/lirr/departures?origin=penn&dest=102', 'bad_alerts'],
    ['/lirr/departures?origin=penn&dest=102&alerts=true', 'bad_alerts'],
    ['/lirr/departures?origin=penn&dest=102&alerts=constructor', 'bad_alerts'],
    ['/mnr/departures?alerts=1', 'bad_dest'],
    ['/mnr/departures?dest=237&alerts=1', 'bad_dest'], // an LIRR id is not a Metro-North one
    ['/mnr/departures?dest=4&alerts=', 'bad_alerts'],
  ])('%s is a 400 %s, before anything is fetched', async (path, error) => {
    const { calls } = upstream();
    const res = await call(path);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(Object.values(calls).every((n) => n === 0)).toBe(true);
  });

  it('accepts every origin the LIRR setting can hold and every bundled station', async () => {
    at(LIRR_AT + 60);
    upstream();
    for (const origin of ['penn', 'gct', 'both']) expect((await call(lirrPath(origin, '102'))).status).toBe(200);
    expect((await call(mnrPath('4'))).status).toBe(200);
  });
});

describe('parity with the cards (recorded feeds)', () => {
  // Every station, so a slimming that dropped what one stops-at filter reads
  // cannot hide behind the busy ones.
  it.each(['penn', 'gct', 'both'])('LIRR origin=%s: the route answers what the board-side build gave, for every station', async (origin) => {
    at(LIRR_AT + 60);
    upstream();
    let rows = 0;
    for (const { id } of LIRR_STATIONS) {
      const card = await lirrOracle({ lirr: { origin, dest: id, alerts: true } });
      const res = await call(lirrPath(origin, id));
      expect(res.status, id).toBe(200);
      expect(await res.json(), id).toEqual(roundTrip(card));
      rows += card.departures.length;
    }
    // The comparison was about real boards, not empty ones. The recording
    // (02:26 New York time) has no train leaving Grand Central, so that
    // terminal's verdicts and rows are compared on the built feed below.
    if (origin !== 'gct') expect(rows).toBeGreaterThan(50);
  });

  it('Metro-North: the route answers what the board-side build gave, for every station', async () => {
    at(MNR_AT + 60);
    upstream();
    let rows = 0;
    for (const { id } of MNR_STATIONS) {
      const card = await mnrOracle({ mnr: { dest: id, alerts: true } });
      const res = await call(mnrPath(id));
      expect(res.status, id).toBe(200);
      expect(await res.json(), id).toEqual(roundTrip(card));
      rows += card.departures.length;
    }
    expect(rows).toBeGreaterThan(200);
  });

  it('carries the card\'s fields: tracks from TrainTime, destName, and relevant alerts with their time', async () => {
    at(LIRR_AT + 60);
    upstream();
    const vm = await (await call(lirrPath('penn', '102'))).json();
    expect(vm.destName).toBe('Jamaica');
    expect(vm.departures.length).toBeGreaterThan(0);
    expect(vm.departures.length).toBeLessThanOrEqual(12);
    expect(Object.keys(vm.departures[0]).sort()).toEqual(['branch', 'dest', 'destId', 'min', 'origin', 'routeId', 't', 'track', 'trainNum']);
    expect(vm.viaTraintime).toBeUndefined();
    expect(vm.stale).toBeUndefined();
    expect(Number.isFinite(vm.alertsAt)).toBe(true);
    expect(vm.alerts.length).toBeGreaterThan(0);
    expect(vm.alerts.map((a) => a.header)).not.toContain('No trains between two far places.');
  });
});

describe('parity with the cards (the feed\'s verdicts)', () => {
  // Built like the transit.test.js fixture: trains that the feed cancels or
  // that skip stops, some listing no terminal at all (an update may carry only
  // the stops that changed), and TrainTime knowing every one of them. The
  // slimmed feed must keep each verdict, or TrainTime would bring a train back.
  const { FeedMessage, TripDescriptor, TripUpdate } = GtfsRt.transit_realtime;
  const SKIP = TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED;
  const NOW = 1_790_000_000;
  const PENN = LIRR_ORIGINS.penn.stopId;
  const GCT = LIRR_ORIGINS.gct.stopId;
  const trip = (num, rel, stops) => ({
    id: num,
    tripUpdate: {
      trip: { tripId: `GO201_26_${num}`, routeId: '9', scheduleRelationship: rel },
      stopTimeUpdate: stops.map(([stopId, dt, skipped]) => ({ stopId, departure: dt == null ? undefined : { time: NOW + dt }, scheduleRelationship: skipped ? SKIP : 0 })),
    },
  });
  const R = TripDescriptor.ScheduleRelationship;
  const feed = FeedMessage.encode(FeedMessage.fromObject({
    header: { gtfsRealtimeVersion: '2.0', timestamp: NOW - 30 },
    entity: [
      trip('500', R.CANCELED, [[PENN, 600], ['84', 1800], ['171', 2400]]),
      trip('501', R.SCHEDULED, [[PENN, 660, true], ['84', 1860], ['171', 2460]]), // skips Penn
      trip('502', R.SCHEDULED, [[PENN, 720], ['84', 1920], ['171', 2520, true]]), // skips Port Washington
      trip('503', R.SCHEDULED, [['30', 0], [PENN, 780], ['84', 1980], ['171', 2580]]), // a stop before the terminal
      trip('504', R.CANCELED, []), // cancelled, no stops in the update at all
      trip('505', R.SCHEDULED, [['171', null, true]]), // only its skipped stops-at station
      trip('506', R.SCHEDULED, [['84', null, true], [GCT, 900], ['171', 3000]]), // skips before Grand Central
      trip('507', R.SCHEDULED, [['171', 100], ['84', 700], [PENN, 1500]]), // inbound, terminates at Penn
      trip('508', R.SCHEDULED, [['55', 100], ['56', 700]]), // never reaches a terminal
    ],
  })).finish();
  const traintime = ['500', '501', '502', '503', '504', '505', '506', '509'].map((num, i) => ({
    time: NOW + 600 + i * 120, direction: 'E', branch: 'PW', train_num: Number(num),
    stops: ['HEM', 'PWS'], status: { canceled: false }, track: String(10 + i),
  }));

  it('the slim feed keeps every verdict and drops what makes no row', () => {
    const slim = slimLirrFeed(decodeGtfsRt(feed));
    const nums = slim.trips.map((t) => t.tripId.split('_')[2]);
    expect(nums).toEqual(['500', '501', '502', '503', '504', '505', '506', '507']); // 508 reaches no terminal
    const t503 = slim.trips.find((t) => t.tripId.endsWith('_503'));
    expect(t503.stops.map((s) => s.stopId)).toEqual([PENN, '84', '171']); // the stop before Penn is gone
    expect(t503.stops[1]).toEqual({ stopId: '84' }); // times only where a departure is read
    expect(slim.trips.find((t) => t.tripId.endsWith('_506')).stops[0]).toEqual({ stopId: '84', skipped: true });
    // Metro-North has no train-number verdicts to carry, so only Grand Central's trips stay.
    expect(slimMnrFeed({ timestamp: 1, trips: [{ tripId: 'x', routeId: '1', canceled: true, stops: [{ stopId: '1' }] }] }).trips).toEqual([]);
  });

  it.each([
    ['penn', '171'], ['penn', '84'], ['gct', '171'], ['gct', '84'], ['both', '171'], ['both', '84'], ['both', '102'],
  ])('origin=%s dest=%s: the route answers what the board-side build gave', async (origin, dest) => {
    at(NOW);
    upstream({ lirrFeed: feed, nyk: { arrivals: traintime }, gct: { arrivals: traintime.slice(5) } });
    const card = await lirrOracle({ lirr: { origin, dest, alerts: false } });
    const res = await call(lirrPath(origin, dest, 0));
    expect(await res.json()).toEqual(roundTrip(card));
  });

  it('keeps cancelled and skipping trains off the board TrainTime tops up', async () => {
    at(NOW);
    upstream({ lirrFeed: feed, nyk: { arrivals: traintime } });
    const vm = await (await call(lirrPath('penn', '171', 0))).json();
    expect(vm.departures.map((d) => d.trainNum)).toEqual(['503', '506', '509']);
  });
});

describe('a wedged feed', () => {
  it('LIRR falls back to TrainTime\'s board, as the board-side build did', async () => {
    at(LIRR_AT + 20 * 60);
    upstream();
    const card = await lirrOracle({ lirr: { origin: 'penn', dest: '102', alerts: true } });
    const vm = await (await call(lirrPath('penn', '102'))).json();
    expect(vm).toEqual(roundTrip(card));
    expect(vm.viaTraintime).toBe(true);
    expect(vm.departures.length).toBeGreaterThan(0);
    expect(vm.stale).toBeUndefined();
  });

  it('LIRR with nothing from TrainTime is stale, dated by the feed\'s own clock', async () => {
    at(LIRR_AT + 20 * 60);
    upstream({ nyk: { status: 503 } });
    const card = await lirrOracle({ lirr: { origin: 'penn', dest: '102', alerts: false } });
    const vm = await (await call(lirrPath('penn', '102', 0))).json();
    expect(vm).toEqual(roundTrip(card));
    expect(vm).toMatchObject({ stale: true, updatedAt: LIRR_AT });
    expect(vm.viaTraintime).toBeUndefined();
  });

  it('Metro-North is stale, dated by the feed\'s own clock', async () => {
    at(MNR_AT + 20 * 60);
    upstream();
    const card = await mnrOracle({ mnr: { dest: '4', alerts: false } });
    const vm = await (await call(mnrPath('4', 0))).json();
    expect(vm).toEqual(roundTrip(card));
    expect(vm).toMatchObject({ stale: true, updatedAt: MNR_AT });
  });
});

describe('TrainTime failing', () => {
  it.each([['an error answer', { status: 500 }], ['a network failure', { throw: true }], ['a body that is not a list', { nope: 1 }]])(
    'is tolerated (%s): the realtime board stands with no tracks, as the board-side build did', async (_name, nyk) => {
      at(LIRR_AT + 60);
      upstream({ nyk });
      const card = await lirrOracle({ lirr: { origin: 'penn', dest: '102', alerts: false } });
      const res = await call(lirrPath('penn', '102', 0));
      expect(res.status).toBe(200);
      const vm = await res.json();
      expect(vm).toEqual(roundTrip(card));
      expect(vm.departures.length).toBeGreaterThan(0);
      expect(vm.departures.every((d) => d.track === null)).toBe(true);
    },
  );

  it('sends the v3 Accept-Version header, and only to the active terminals', async () => {
    at(LIRR_AT + 60);
    const { calls, headers } = upstream();
    await call(lirrPath('penn', '102', 0));
    expect(headers.nyk.get('accept-version')).toBe('3.0');
    expect(calls).toMatchObject({ nyk: 1, gct: 0 });
    await call(lirrPath('both', '102', 0));
    expect(calls).toMatchObject({ nyk: 1, gct: 1 }); // NYK's list is still held
  });
});

describe('one bad moment at TrainTime', () => {
  it.each([['an error answer', { status: 503 }], ['a network failure', { throw: true }], ['a body that is not a list', { nope: 1 }]])(
    'is asked again before it counts (%s): the board keeps its tracks and nothing is reported', async (_name, bad) => {
      at(LIRR_AT + 60);
      const nyk = { ...TRAINTIME_NYK, arrivals: TRAINTIME_NYK.arrivals.map((a) => ({ ...a, track: '17' })) };
      upstream({ nyk });
      const good = await (await call(lirrPath('penn', '102', 0))).json();
      expect(good.departures.some((d) => d.track !== null)).toBe(true);
      await clearRail();
      const { calls } = upstream({ nyk: (n) => (n === 1 ? bad : nyk) });
      const res = await call(lirrPath('penn', '102', 0));
      expect(res.headers.has('x-rail-failed')).toBe(false);
      expect(await res.json()).toEqual(good);
      expect(calls.nyk).toBe(2);
    },
  );

  it('two in a row is a failure, remembered for the window like any other', async () => {
    const clock = at(LIRR_AT + 60);
    const { calls } = upstream({ nyk: { status: 503 } });
    for (let i = 0; i < 2; i++) {
      expect((await call(lirrPath('penn', '102', 0))).headers.get('x-rail-failed')).toBe('traintime');
      expect(calls.nyk).toBe(2);
    }
    clock.mockReturnValue((LIRR_AT + 60 + RAIL_FAIL_BACKOFF_S + 1) * 1000);
    await call(lirrPath('penn', '102', 0));
    expect(calls.nyk).toBe(4);
  });

  it('both attempts end inside the time the feed may take, so a hung TrainTime cannot hold the board longer', async () => {
    at(LIRR_AT + 60);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    upstream({ nyk: { status: 503 } });
    const spent = async (path) => {
      timeout.mockClear();
      await call(path);
      return timeout.mock.calls.map(([ms]) => ms);
    };
    const feedOnly = Math.max(...await spent(mnrPath('4', 0)));
    const lirr = await spent(lirrPath('penn', '102', 0));
    expect(lirr).toHaveLength(3); // the feed, and TrainTime twice
    expect(Math.max(...lirr)).toBe(feedOnly);
    const attempts = lirr.filter((ms) => ms !== feedOnly);
    expect(attempts).toHaveLength(2);
    expect(attempts[0] + attempts[1] + 500).toBeLessThan(feedOnly); // 500: the pause between them
  });
});

describe('alerts', () => {
  it('alerts=0 leaves both alert fields out and fetches no digest', async () => {
    at(LIRR_AT + 60);
    const { calls } = upstream();
    const vm = await (await call(lirrPath('penn', '102', 0))).json();
    expect(vm).not.toHaveProperty('alerts');
    expect(vm).not.toHaveProperty('alertsAt');
    const mnr = await (await call(mnrPath('4', 0))).json();
    expect(mnr).not.toHaveProperty('alerts');
    expect(calls).toMatchObject({ lirrAlerts: 0, mnrAlerts: 0 });
  });

  it('reads the /alerts/<system> entry itself: one MTA fetch for the digest route and the board', async () => {
    at(LIRR_AT + 60);
    const { calls } = upstream();
    const digest = await (await call('/alerts/lirr')).json();
    const vm = await (await call(lirrPath('penn', '102'))).json();
    expect(vm.alertsAt).toBe(digest.updatedAt);
    expect(calls.lirrAlerts).toBe(1);
  });

  it.each([['an error answer', { status: 500 }], ['a network failure', { throw: true }], ['a body that is not a feed', {}]])(
    'a digest that cannot be had (%s) leaves alerts: [], as the board-side build did', async (_name, lirrAlerts) => {
      at(LIRR_AT + 60);
      upstream({ lirrAlerts, mnrAlerts: lirrAlerts });
      const card = await lirrOracle({ lirr: { origin: 'penn', dest: '102', alerts: true } });
      const res = await call(lirrPath('penn', '102'));
      expect(res.status).toBe(200);
      const vm = await res.json();
      expect(vm).toEqual(roundTrip(card));
      expect(vm.alerts).toEqual([]);
      expect(vm).not.toHaveProperty('alertsAt');
      expect((await (await call(mnrPath('4'))).json()).alerts).toEqual([]);
    },
  );
});

describe('an alerts feed that is down', () => {
  it('costs one attempt per window, not one per departures request', async () => {
    // A hung feed held every board's request for its ten seconds; the attempt
    // count is what that wait is paid by.
    const clock = at(LIRR_AT + 60);
    const { calls } = upstream({ lirrAlerts: { throw: true }, mnrAlerts: { throw: true } });
    await call(lirrPath('penn', '102'));
    await call(lirrPath('penn', '27'));
    await call(mnrPath('4'));
    await call(mnrPath('124'));
    expect(calls).toMatchObject({ lirrAlerts: 1, mnrAlerts: 1 });
    clock.mockReturnValue((LIRR_AT + 60 + 31) * 1000);
    await call(lirrPath('penn', '102'));
    expect(calls.lirrAlerts).toBe(2);
  });
});

describe('caching', () => {
  it('one feed fetch serves boards with different settings', async () => {
    at(LIRR_AT + 60);
    const { calls } = upstream();
    const a = await (await call(lirrPath('penn', '102', 0))).json();
    const b = await (await call(lirrPath('penn', '27', 0))).json();
    expect(a.destName).toBe('Jamaica');
    expect(b.destName).toBe('Babylon');
    expect(calls.lirrFeed).toBe(1);
    expect(calls.nyk).toBe(1);
    await call(mnrPath('4', 0));
    await call(mnrPath('124', 0));
    expect(calls.mnrFeed).toBe(1);
  });

  it('holds the feed for thirty seconds by its own stamp, then asks the MTA again', async () => {
    // The Cache API entry outlives the mocked clock here, as an edge copy can
    // outlive its max-age; the stamp is what keeps the MTA's lag promise.
    const clock = at(LIRR_AT + 60);
    const { calls } = upstream();
    await call(lirrPath('penn', '102', 0));
    clock.mockReturnValue((LIRR_AT + 60 + RAIL_TTL_S - 1) * 1000);
    await call(lirrPath('penn', '102', 0));
    expect(calls.lirrFeed).toBe(1);
    clock.mockReturnValue((LIRR_AT + 60 + RAIL_TTL_S + 1) * 1000);
    await call(lirrPath('penn', '102', 0));
    expect(calls.lirrFeed).toBe(2);
  });

  it('lets a board hold the answer only for what is left of the feed\'s half minute', async () => {
    const clock = at(LIRR_AT + 60);
    upstream();
    const fresh = await call(lirrPath('penn', '102'));
    expect(fresh.headers.get('cache-control')).toBe(`public, max-age=${RAIL_TTL_S}`);
    expect(fresh.headers.get('content-type')).toContain('application/json');
    expect(fresh.headers.get('x-content-type-options')).toBe('nosniff');
    expect(fresh.headers.get('access-control-allow-origin')).toBe('*');
    clock.mockReturnValue((LIRR_AT + 60 + 20) * 1000);
    const later = await call(lirrPath('penn', '102'));
    expect(later.headers.get('cache-control')).toBe(`public, max-age=${RAIL_TTL_S - 20}`);
  });
});

describe('the feed failing', () => {
  it.each([
    ['an error answer', { status: 503 }],
    ['a network failure', { throw: true }],
    ['a body that is not a feed', new Uint8Array([0xff, 0xff, 0xff])],
    ['an empty 200, no feed clock', new Uint8Array(0)],
  ])('is a 502 upstream_failed (%s), no-store, never a day-old board', async (_name, lirrFeed) => {
    at(LIRR_AT + 60);
    upstream({ lirrFeed, mnrFeed: lirrFeed, nyk: { status: 503 } });
    for (const path of [lirrPath('penn', '102'), mnrPath('4')]) {
      const res = await call(path);
      expect(res.status, path).toBe(502);
      expect((await res.json()).error).toBe('upstream_failed');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
    }
  });

  it('is remembered for the backoff window, so an outage is not re-asked on every poll', async () => {
    const clock = at(LIRR_AT + 60);
    const { calls } = upstream({ lirrFeed: { status: 503 }, nyk: { status: 503 } });
    expect((await call(lirrPath('penn', '102'))).status).toBe(502);
    expect((await call(lirrPath('gct', '27'))).status).toBe(502); // another board, same window
    expect(calls.lirrFeed).toBe(1);
    expect(RAIL_FAIL_BACKOFF_S).toBeLessThanOrEqual(RAIL_TTL_S);
    clock.mockReturnValue((LIRR_AT + 60 + RAIL_FAIL_BACKOFF_S - 1) * 1000);
    expect((await call(lirrPath('penn', '102'))).status).toBe(502);
    expect(calls.lirrFeed).toBe(1);
    // Past the window the MTA is asked again, by the entry's own stamp.
    clock.mockReturnValue((LIRR_AT + 60 + RAIL_FAIL_BACKOFF_S + 1) * 1000);
    expect((await call(lirrPath('penn', '102'))).status).toBe(502);
    expect(calls.lirrFeed).toBe(2);
  });

  it('a held feed outlives a failure that comes after it, inside its half minute', async () => {
    at(LIRR_AT + 60);
    upstream();
    expect((await call(lirrPath('penn', '102'))).status).toBe(200);
    upstream({ lirrFeed: { status: 503 } });
    expect((await call(lirrPath('penn', '102'))).status).toBe(200);
  });
});

describe('the LIRR feed failing while TrainTime answers', () => {
  it.each([
    ['an error answer', { status: 503 }],
    ['a network failure', { throw: true }],
    ['an empty 200, no feed clock', new Uint8Array(0)],
  ])('is TrainTime\'s board (%s), the one a wedged feed gets', async (_name, lirrFeed) => {
    at(LIRR_AT + 20 * 60);
    upstream();
    const wedged = await (await call(lirrPath('penn', '102'))).json();
    await clearRail();
    upstream({ lirrFeed });
    const res = await call(lirrPath('penn', '102'));
    expect(res.status).toBe(200);
    const vm = await res.json();
    expect(vm).toEqual(wedged);
    expect(vm.viaTraintime).toBe(true);
    expect(vm.departures.length).toBeGreaterThan(0);
    expect(vm.stale).toBeUndefined();
    expect(Number.isFinite(vm.alertsAt)).toBe(true); // the banner half stands too
  });

  it('is held only as long as the TrainTime list behind it, and asks the feed again after its backoff', async () => {
    const clock = at(LIRR_AT + 60);
    const { calls } = upstream({ lirrFeed: { status: 503 } });
    expect((await call(lirrPath('penn', '102'))).headers.get('cache-control')).toBe(`public, max-age=${RAIL_TTL_S}`);
    clock.mockReturnValue((LIRR_AT + 60 + 20) * 1000);
    expect((await call(lirrPath('penn', '102'))).headers.get('cache-control')).toBe(`public, max-age=${RAIL_TTL_S - 20}`);
    expect(calls).toMatchObject({ lirrFeed: 2, nyk: 1 });
  });

  it('goes on naming the lost feed when the answer comes from the failure backoff', async () => {
    at(LIRR_AT + 60);
    const { calls } = upstream({ lirrFeed: { status: 503 } });
    for (let i = 0; i < 2; i++) {
      const res = await call(lirrPath('penn', '102'));
      expect(res.headers.get('x-rail-failed')).toBe('feed');
      expect((await res.json()).viaTraintime).toBe(true);
    }
    expect(calls.lirrFeed).toBe(1); // the second was not a new attempt
  });

  it('is a 502 when TrainTime has no trains for the setting', async () => {
    at(LIRR_AT + 60);
    upstream({ lirrFeed: { status: 503 }, nyk: { arrivals: [] } });
    const res = await call(lirrPath('penn', '102'));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('upstream_failed');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('one terminal\'s list is enough for a board of both', async () => {
    at(LIRR_AT + 60);
    upstream({ lirrFeed: { status: 503 }, gct: { status: 503 } });
    const res = await call(lirrPath('both', '102'));
    expect(res.status).toBe(200);
    expect((await res.json()).departures.every((d) => d.origin === 'penn')).toBe(true);
    expect(res.headers.get('x-rail-failed')).toBe('feed,traintime');
  });

  it('Metro-North has no second source: still a 502', async () => {
    at(MNR_AT + 60);
    upstream({ mnrFeed: { status: 503 } });
    expect((await call(mnrPath('4'))).status).toBe(502);
  });
});

describe('what the health checks read of a lost input', () => {
  // The checks' own paths through the route, and their verdict on its answer.
  const verdict = async (name) => {
    const check = CHECKS.find((c) => c.name === name);
    const res = await call(check.path);
    return res.ok ? check.ok(await res.json(), { now: Date.now(), headers: res.headers }) : `HTTP ${res.status}`;
  };

  it('nothing lost: no header, and both checks pass', async () => {
    at(LIRR_AT + 60);
    upstream();
    expect((await call(lirrPath('penn', '102'))).headers.has('x-rail-failed')).toBe(false);
    expect(await verdict('lirr')).toBe(true);
    at(MNR_AT + 60);
    await clearRail();
    expect((await call(mnrPath('4'))).headers.has('x-rail-failed')).toBe(false);
    expect(await verdict('mnr')).toBe(true);
  });

  it('TrainTime refusing the worker fails lirr', async () => {
    at(LIRR_AT + 60);
    upstream({ nyk: { status: 403 } });
    expect((await call(lirrPath('penn', '102'))).headers.get('x-rail-failed')).toBe('traintime');
    expect(await verdict('lirr')).toBe('TrainTime failed: no tracks and no fallback');
  });

  it('a board covered by TrainTime fails lirr, for a feed that failed and one that stopped', async () => {
    at(LIRR_AT + 60);
    upstream({ lirrFeed: { status: 503 } });
    expect(await verdict('lirr')).toBe('MTA feed failed, TrainTime is covering');
    await clearRail();
    at(LIRR_AT + 20 * 60);
    upstream();
    expect(await verdict('lirr')).toBe('MTA feed clock stopped, TrainTime is covering');
  });

  it('one TrainTime failure does not page; a board that cannot be had still does, at once', async () => {
    at(LIRR_AT + 60);
    upstream({ nyk: (n) => (n === 1 ? { throw: true } : TRAINTIME_NYK) });
    expect(await verdict('lirr')).toBe(true);
    await clearRail();
    upstream({ lirrFeed: { status: 503 }, nyk: { status: 503 } });
    expect(await verdict('lirr')).toBe('HTTP 502');
  });

  it('an alerts digest past the hour fails either, by the time the route gives it', async () => {
    for (const [name, now] of [['lirr', LIRR_AT + 60], ['mnr', MNR_AT + 60]]) {
      await clearRail();
      upstream();
      at(now - 61 * 60);
      expect((await call(`/alerts/${name}`)).status, name).toBe(200);
      // An hour on the alerts feed is down, and the last good digest stands in.
      at(now);
      upstream({ [`${name}Alerts`]: { status: 503 } });
      const vm = await (await call(CHECKS.find((c) => c.name === name).path)).json();
      expect(vm.alertsAt, name).toBe(now - 61 * 60);
      expect(await verdict(name), name).toBe('alerts digest 61 min old');
    }
  });

  it('an alerts digest that is gone fails either; an empty current one passes', async () => {
    at(LIRR_AT + 60);
    upstream({ lirrAlerts: { status: 503 } });
    expect(await verdict('lirr')).toBe('no alerts digest');
    at(MNR_AT + 60);
    upstream({ mnrAlerts: { status: 503 } });
    expect(await verdict('mnr')).toBe('no alerts digest');
    await clearRail();
    upstream({ mnrAlerts: { ...alertsFeed(), entity: [] } });
    expect(await verdict('mnr')).toBe(true);
  });
});

describe('the cards ask the route', () => {
  // The cards' own fetchData against this worker, through a net that answers
  // the worker's URLs from the worker itself. What a card asks must be a query
  // the route takes for every setting the card can hold (a refusal is a 400,
  // which the card would throw on every minute), and the answer must reach the
  // card untouched.
  const viaWorker = () => {
    const asked = [];
    return {
      asked,
      fetchJSON: async (url) => {
        const s = String(url);
        if (s.includes('stations-lirr')) return LIRR_STATIONS;
        if (s.includes('stations-mnr')) return MNR_STATIONS;
        asked.push(s);
        const u = new URL(s);
        return okJson(await call(u.pathname + u.search));
      },
    };
  };

  it('every origin and station, alerts on and off, is a query the route answers', async () => {
    at(LIRR_AT + 60);
    upstream();
    const net = viaWorker();
    for (const origin of ['penn', 'gct', 'both']) {
      for (const { id } of LIRR_STATIONS) {
        const vm = await lirrFetch({ lirr: { origin, dest: id, alerts: true } }, net);
        expect(vm, `${origin} ${id}`).toEqual(await (await call(lirrPath(origin, id))).json());
      }
    }
    expect(await lirrFetch({ lirr: { origin: 'both', dest: '102', alerts: false } }, net)).not.toHaveProperty('alerts');
    for (const { id } of MNR_STATIONS) {
      const vm = await mnrFetch({ mnr: { dest: id, alerts: true } }, net);
      expect(vm, id).toEqual(await (await call(mnrPath(id))).json());
    }
    expect(await mnrFetch({ mnr: { dest: '4', alerts: false } }, net)).not.toHaveProperty('alerts');
    // One request per fetch, to the departures routes and nothing else.
    expect(net.asked).toHaveLength(3 * LIRR_STATIONS.length + MNR_STATIONS.length + 2);
    expect(net.asked.every((u) => /\/(lirr|mnr)\/departures\?/.test(u))).toBe(true);
  });

  it('a feed that cannot be had is a failed fetch on the card', async () => {
    at(LIRR_AT + 60);
    upstream({ lirrFeed: { status: 503 }, mnrFeed: { status: 503 }, nyk: { status: 503 } });
    await expect(lirrFetch({ lirr: { origin: 'penn', dest: '102', alerts: true } }, viaWorker())).rejects.toThrow('HTTP 502');
    await expect(mnrFetch({ mnr: { dest: '4', alerts: true } }, viaWorker())).rejects.toThrow('HTTP 502');
  });
});
