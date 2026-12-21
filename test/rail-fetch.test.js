/**
 * @vitest-environment happy-dom
 *
 * The LIRR and Metro-North cards' fetch. The worker's /lirr/departures and
 * /mnr/departures routes build the whole view-model (worker/src/rail.js, tested
 * in test/worker/rail.test.js), so each card's fetchData is one request to its
 * route and the answer is the vm. These tests pin the query each setting asks,
 * that a failed answer fails the fetch the way every card's does, that the vm
 * reaches the renderer untouched, and that the board no longer talks to the
 * MTA or TrainTime itself (the MTA's terms want its data served from our own
 * server).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKER_URL } from '../site/js/env.js';
import { NetError } from '../site/js/net.js';
import * as lirr from '../site/js/widgets/lirr.js';
import * as mnr from '../site/js/widgets/mnr.js';
import { board as mountBoard } from './helpers/board.js';

const STATIONS = {
  lirr: [{ id: '102', name: 'Jamaica', tt: 'JAM' }, { id: '27', name: 'Babylon', tt: 'BTA' }],
  mnr: [{ id: '4', name: 'Harlem-125 St' }, { id: '85', name: 'A second station' }],
};

// A net that answers the bundled station list and hands every other URL to
// `answer`, recording what was asked.
function stubNet(answer = () => ({ departures: [] })) {
  const asked = [];
  const fetchJSON = vi.fn(async (url) => {
    const u = String(url);
    if (u === 'data/stations-lirr.json') return STATIONS.lirr;
    if (u === 'data/stations-mnr.json') return STATIONS.mnr;
    asked.push(u);
    return answer(u);
  });
  return { asked, fetchJSON, fetchText: vi.fn(async () => { throw new Error('no text fetch expected'); }) };
}

// The route and query of the one request a fetch made.
const only = (asked) => {
  expect(asked).toHaveLength(1);
  const url = new URL(asked[0]);
  return { origin: url.origin, path: url.pathname, query: Object.fromEntries(url.searchParams) };
};

describe('LIRR fetchData asks the worker route', () => {
  it.each([
    [{ origin: 'penn', dest: '102', alerts: true }, { origin: 'penn', dest: '102', alerts: '1' }],
    [{ origin: 'gct', dest: '27', alerts: true }, { origin: 'gct', dest: '27', alerts: '1' }],
    [{ origin: 'both', dest: '102', alerts: true }, { origin: 'both', dest: '102', alerts: '1' }],
    [{ origin: 'penn', dest: '102', alerts: false }, { origin: 'penn', dest: '102', alerts: '0' }],
  ])('%o is one request to /lirr/departures with %o', async (setting, query) => {
    const net = stubNet();
    await lirr.fetchData({ lirr: setting }, net);
    expect(only(net.asked)).toEqual({ origin: WORKER_URL, path: '/lirr/departures', query });
  });

  // The route refuses a station its list does not have (a 400 on every poll),
  // so a saved one the bundled list lacks, such as the PWS code an old layout
  // carried, is asked for again and the worker is never called.
  it.each(['PWS', 'a&b='])('a saved station the list does not have (%s) prompts and asks nothing', async (dest) => {
    const net = stubNet();
    expect(await lirr.fetchData({ lirr: { origin: 'penn', dest, alerts: true } }, net)).toEqual({ departures: [], needsStation: true });
    expect(net.asked).toEqual([]);
  });
});

describe('Metro-North fetchData asks the worker route', () => {
  it.each([
    [{ dest: '4', alerts: true }, { dest: '4', alerts: '1' }],
    [{ dest: '85', alerts: false }, { dest: '85', alerts: '0' }],
  ])('%o is one request to /mnr/departures with %o', async (setting, query) => {
    const net = stubNet();
    await mnr.fetchData({ mnr: setting }, net);
    expect(only(net.asked)).toEqual({ origin: WORKER_URL, path: '/mnr/departures', query });
  });

  it('a saved station the list does not have prompts and asks nothing', async () => {
    const net = stubNet();
    expect(await mnr.fetchData({ mnr: { dest: 'STM', alerts: false } }, net)).toEqual({ departures: [], needsStation: true });
    expect(net.asked).toEqual([]);
  });

  it('with the station list unavailable the route is still asked, and decides', async () => {
    vi.resetModules();
    const fresh = await import('../site/js/widgets/mnr.js');
    const asked = [];
    const net = { fetchJSON: vi.fn(async (url) => {
      if (String(url).startsWith('data/')) throw new Error('offline');
      asked.push(String(url));
      return { departures: [] };
    }) };
    await fresh.fetchData({ mnr: { dest: '4#x?', alerts: false } }, net);
    expect(only(asked).query).toEqual({ dest: '4#x?', alerts: '0' });
  });
});

describe('both rail cards', () => {
  const CARDS = [
    ['lirr', lirr, { lirr: { origin: 'penn', dest: '102', alerts: true } }],
    ['mnr', mnr, { mnr: { dest: '4', alerts: true } }],
  ];

  it.each(CARDS)('%s with no station picked asks nothing and prompts', async (id, mod) => {
    const net = stubNet();
    const vm = await mod.fetchData({ [id]: { origin: 'penn', dest: '', alerts: true } }, net);
    expect(vm).toEqual({ departures: [], needsStation: true });
    expect(net.fetchJSON).not.toHaveBeenCalled();
  });

  it.each(CARDS)('%s: a non-2xx from the route fails the fetch, as any card\'s does', async (_id, mod, cfg) => {
    // What net.js throws for the route's 502 when the MTA feed cannot be had.
    const err = new NetError('HTTP 502', { url: `${WORKER_URL}/x`, status: 502 });
    const net = stubNet(() => { throw err; });
    await expect(mod.fetchData(cfg, net)).rejects.toBe(err);
  });

  it.each(CARDS)('%s: the route\'s answer is the vm, alerts and all, and draws as such', async (id, mod, cfg) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const answer = {
      departures: [
        { t: nowSec + 600, min: 10, dest: 'Babylon', destId: '27', origin: 'penn', branch: 'Babylon', routeId: '1', trainNum: '100', track: '18' },
        { t: nowSec + 1500, min: 25, dest: 'Babylon', destId: '27', origin: 'penn', branch: 'Babylon', routeId: '1', trainNum: '102', track: null },
      ],
      destName: 'Jamaica',
      alerts: [{ header: 'Trains are running with delays.', routes: ['1'], stops: [] }],
      alertsAt: nowSec - 60,
    };
    const net = stubNet(() => structuredClone(answer));
    const vm = await mod.fetchData(cfg, net);
    expect(vm).toEqual(answer);
    const { card } = mountBoard(mod, { rect: { w: 3, h: 4 }, vm, cfg });
    expect(card.querySelectorAll('.train')).toHaveLength(2);
    expect(card.textContent).toContain('Trains are running with delays.');
    expect(card.textContent).toContain('stops at Jamaica');
  });

  it.each(CARDS)('%s names its setting from the station list once a fetch has loaded it', async (id, mod, cfg) => {
    vi.resetModules(); // a fresh module, so no earlier test's list is cached
    const fresh = await import(`../site/js/widgets/${id}.js`);
    expect(fresh.meta.settingLabel(cfg)).toBe('');
    await fresh.fetchData(cfg, stubNet());
    expect(fresh.meta.settingLabel(cfg)).toBe(id === 'lirr' ? 'Jamaica' : 'Harlem-125 St');
  });

  it.each(CARDS)('%s: a station list that will not load costs the label, never the fetch', async (id, _mod, cfg) => {
    vi.resetModules();
    const fresh = await import(`../site/js/widgets/${id}.js`);
    const answer = { departures: [], destName: 'Jamaica' };
    const net = {
      fetchJSON: vi.fn(async (u) => {
        if (String(u).startsWith('data/')) throw new Error('offline');
        return answer;
      }),
    };
    expect(await fresh.fetchData(cfg, net)).toBe(answer);
    expect(fresh.meta.settingLabel(cfg)).toBe('');
  });
});

describe('the board never talks to the MTA or TrainTime itself', () => {
  // The hosts and the constants that name them. rail-map.js still holds them,
  // for the worker, which imports it: anywhere else on the site they would be
  // a board fetching the feed again.
  const HOSTS = ['api-endpoint.mta.info', 'mylirr.org'];
  const NAMES = ['LIRR_FEED_URL', 'MNR_FEED_URL', 'TRAINTIME_BASE', 'TRAINTIME_HEADERS'];
  // A path, not a URL: under happy-dom the global URL is the page's, which
  // node:fs does not take.
  const SITE = join(dirname(fileURLToPath(import.meta.url)), '../site');

  it('no site page or module outside rail-map.js names either host or its URL constants', async () => {
    const files = (await readdir(SITE, { recursive: true }))
      .filter((f) => /\.(js|html|json)$/.test(f) && !f.startsWith('data/') && !f.includes('vendor/'));
    expect(files).toContain('js/widgets/lirr.js'); // the walk reached the cards
    const offenders = [];
    for (const f of files) {
      if (f === 'js/rail-map.js') continue;
      const src = await readFile(join(SITE, f), 'utf8');
      for (const needle of [...HOSTS, ...NAMES]) if (src.includes(needle)) offenders.push(`${f}: ${needle}`);
    }
    expect(offenders).toEqual([]);
  });

  it('every request the rail cards make, for every setting, goes to the worker', async () => {
    const net = stubNet();
    for (const origin of ['penn', 'gct', 'both']) {
      for (const alerts of [true, false]) await lirr.fetchData({ lirr: { origin, dest: '102', alerts } }, net);
    }
    for (const alerts of [true, false]) await mnr.fetchData({ mnr: { dest: '4', alerts } }, net);
    expect(net.asked).toHaveLength(8);
    expect(net.asked.filter((u) => !u.startsWith(`${WORKER_URL}/`))).toEqual([]);
  });
});

beforeEach(() => { document.body.innerHTML = ''; });
