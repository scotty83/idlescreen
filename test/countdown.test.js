/**
 * @vitest-environment happy-dom
 *
 * Transit countdowns on old data (Sean's pick 2026-12-15, "recount and drop").
 * The boards used to print the minutes their mapper computed at fetch time, so
 * a card on old data (a failed refresh, a boot from the saved cache) kept
 * saying "4 min" for a train that had left. Now every board counts its minutes
 * at render from each departure's own time, leaves out what has gone, and says
 * "No current times" when old data has nothing left. The runtime redraws the
 * same payload once a minute (meta.tick) with a fresh { nowMs, stale }.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { closeExpand, isExpandOpen } from '../site/js/expand.js';
import { cacheFingerprint } from '../site/js/store.js';
import { DEMO_VMS } from '../site/demo/fixtures.js';
import { liveDepartures, minutesUntil, NO_CURRENT, countFrom, openSec } from '../site/js/countdown.js';
import * as lirr from '../site/js/widgets/lirr.js';
import * as mnr from '../site/js/widgets/mnr.js';
import * as njt from '../site/js/widgets/njt.js';
import * as amtrak from '../site/js/widgets/amtrak.js';
import * as pathw from '../site/js/widgets/path.js';
import * as ferry from '../site/js/widgets/ferry.js';
import * as bus from '../site/js/widgets/bus.js';
import * as markets from '../site/js/widgets/markets.js';
import { board as mountBoard } from './helpers/board.js';

const overlay = () => document.querySelector('#expand-view');
const minsIn = (root) => [...root.querySelectorAll('.train__min span')].map((s) => s.textContent);

// The fetch instant, and the board the mockups drew: trains 4, 8, 17, 25 and
// 34 minutes out. Ten minutes on, the first two have gone and the rest read 7,
// 15 and 24; two hours on, all of them have.
const T0 = 1_800_000_000;
const MINS = [4, 8, 17, 25, 34];
const at = (sec) => ({ nowMs: sec * 1000 });
const FETCHED = { ...at(T0), stale: false };
const TEN_ON = { ...at(T0 + 600), stale: true };
const TWO_HOURS_ON = { ...at(T0 + 7200), stale: true };

const dep = (m) => ({ t: T0 + m * 60, min: m, dest: `Dest ${m}` });
const BOARDS = {
  lirr: { mod: lirr, cfg: { lirr: { dest: '102', origin: 'penn' } }, empty: 'No departures',
    vm: (mins = MINS) => ({ alerts: [], departures: mins.map((m) => ({ ...dep(m), branch: 'Babylon', track: null, origin: 'penn' })) }) },
  mnr: { mod: mnr, cfg: {}, empty: 'No departures',
    vm: (mins = MINS) => ({ alerts: [], departures: mins.map((m) => ({ ...dep(m), branch: 'Harlem', track: null })) }) },
  njt: { mod: njt, cfg: {}, empty: 'No departures',
    vm: (mins = MINS) => ({ alerts: [], trains: mins.map((m) => ({
      time: T0 + m * 60, min: m, dest: `Dest ${m}`, line: 'Northeast Corridor Line', track: null, status: '',
    })) }) },
  amtrak: { mod: amtrak, cfg: { amtrak: { dest: '', alerts: true } }, empty: 'No departures',
    vm: (mins = MINS) => ({ alerts: [], departures: mins.map((m) => ({
      t: T0 + m * 60, dest: `Dest ${m}`, route: 'Northeast Regional', num: String(100 + m), status: 'On time', platform: null, stops: [],
    })) }) },
  ferry: { mod: ferry, cfg: {}, empty: 'No departures',
    vm: (mins = MINS) => ({ landingName: 'East 34th Street', departures: mins.map((m) => ({ ...dep(m), route: null })) }) },
  path: { mod: pathw, cfg: {}, empty: 'No trains',
    vm: (mins = MINS) => ({ station: '33S', sections: [{ dir: 'ToNJ', label: 'To New Jersey', rows: mins.map((m) => ({ ...dep(m), colors: [] })) }] }) },
};

// A tall card, so every row the board means to draw has room. Mounted empty:
// each test renders with its own render context.
const mount = (mod, w = 6, h = 8) => mountBoard(mod, { rect: { w, h }, render: () => {} });

beforeEach(() => {
  closeExpand();
  document.body.innerHTML = '';
});
afterEach(() => vi.restoreAllMocks());

describe('countdown.js', () => {
  it('counts from the absolute time, floors, and leaves out what has gone', () => {
    expect(minutesUntil(T0 + 600, T0)).toBe(10);
    expect(minutesUntil(T0 + 20, T0)).toBe(1); // under a minute reads "1 min"
    expect(minutesUntil(T0 + 20, T0, 0)).toBe(0);
    const rows = liveDepartures(MINS.map(dep), { nowSec: T0 + 600, stale: false });
    expect(rows.map((d) => d.min)).toEqual([7, 15, 24]);
  });

  it('draws a timeless row on its stored minutes only while the data is fresh', () => {
    // A payload cached before render-time countdowns: nothing to recount from.
    const old = [{ min: 6, dest: 'A' }];
    expect(liveDepartures(old, { nowSec: T0, stale: false })).toEqual([{ min: 6, dest: 'A' }]);
    expect(liveDepartures(old, { nowSec: T0, stale: true })).toEqual([]);
  });
});

describe('the transit boards recount at render and drop departed rows', () => {
  for (const [id, { mod, cfg, vm, empty }] of Object.entries(BOARDS)) {
    it(`${id}: reads as fetched at fetch time; ten minutes on it recounts, drops, and leaves the vm alone`, () => {
      const { body } = mount(mod);
      const payload = vm();
      const before = structuredClone(payload);
      mod.render(body, payload, cfg, FETCHED);
      expect(minsIn(body)).toEqual(['4', '8', '17', '25', '34']);
      // The runtime's minute tick: the SAME payload, a later instant.
      mod.render(body, payload, cfg, TEN_ON);
      expect(minsIn(body)).toEqual(['7', '15', '24']);
      expect(body.textContent).not.toContain('Dest 4');
      expect(body.textContent).not.toContain('Dest 8');
      expect(payload).toEqual(before);
    });

    it(`${id}: old data with nothing left says "${NO_CURRENT}"; fresh data with none keeps "${empty}"`, () => {
      const { body } = mount(mod);
      mod.render(body, vm(), cfg, TWO_HOURS_ON);
      expect(body.querySelector('.train')).toBeNull();
      expect(body.querySelector('.empty').textContent).toBe(NO_CURRENT);
      // Fresh and genuinely empty: the card's own wording, as today.
      mod.render(body, vm([]), cfg, { ...at(T0), stale: false });
      expect(body.querySelector('.empty').textContent).toBe(empty);
      // Fresh, but every train has gone since the fetch: still the card's own
      // wording, never a departed train.
      mod.render(body, vm(), cfg, { ...at(T0 + 7200), stale: false });
      expect(body.querySelector('.train')).toBeNull();
      expect(body.querySelector('.empty').textContent).toBe(empty);
    });

    it(`${id}: without a render context it counts from the clock and takes stale from the vm`, () => {
      vi.spyOn(Date, 'now').mockImplementation(() => (T0 + 600) * 1000);
      const { body } = mount(mod);
      mod.render(body, vm(), cfg);
      expect(minsIn(body)).toEqual(['7', '15', '24']);
      vi.spyOn(Date, 'now').mockImplementation(() => (T0 + 7200) * 1000);
      mod.render(body, { ...vm(), stale: true }, cfg);
      expect(body.querySelector('.empty').textContent).toBe(NO_CURRENT);
    });
  }

  it('declares the minute tick and the runtime fields on every transit board', () => {
    for (const mod of [lirr, mnr, njt, amtrak, pathw, ferry, bus]) {
      const { meta } = mod;
      expect(meta.tick, meta.id).toBe(true);
      expect(meta.noun, meta.id).toBe(meta.id === 'bus' ? 'arrivals' : 'departures');
      expect(typeof meta.settingLabel(cfgAll), meta.id).toBe('string');
      expect(typeof cacheFingerprint(meta.cacheInputs(cfgAll)), meta.id).toBe('string');
    }
  });
});

const cfgAll = {
  clock24: true,
  lirr: { dest: '102', alerts: true, origin: 'penn' },
  mnr: { dest: '5', alerts: true },
  njt: { lines: ['Northeast Corridor Line'], alerts: true },
  amtrak: { dest: 'PHL', alerts: true },
  path: { station: '33S', dir: 'ToNJ' },
  ferry: { landing: '17' },
  bus: { legs: [
    { route: 'QM24', lineRef: 'MTABC_QM24', dir: 0, stopId: '550789', stopName: 'Madison Av / E 34 St' },
    { route: 'QM2', lineRef: 'MTABC_QM2', dir: 1, stopId: '404923', stopName: '6 Av / W 37 St' },
  ] },
};

describe('cacheInputs: what the fetch depends on, and nothing presentational', () => {
  const fp = (mod, cfg) => cacheFingerprint(mod.meta.cacheInputs(cfg));
  const set = (key, patch) => ({ ...cfgAll, [key]: { ...cfgAll[key], ...patch } });

  it('moves with the fetch inputs', () => {
    expect(fp(lirr, set('lirr', { dest: '103' }))).not.toBe(fp(lirr, cfgAll));
    expect(fp(lirr, set('lirr', { origin: 'gct' }))).not.toBe(fp(lirr, cfgAll));
    expect(fp(lirr, set('lirr', { alerts: false }))).not.toBe(fp(lirr, cfgAll)); // gates the digest fetch
    expect(fp(mnr, set('mnr', { dest: '6' }))).not.toBe(fp(mnr, cfgAll));
    expect(fp(njt, set('njt', { lines: [] }))).not.toBe(fp(njt, cfgAll));
    expect(fp(njt, set('njt', { alerts: false }))).not.toBe(fp(njt, cfgAll)); // mapNjt drops them
    expect(fp(amtrak, set('amtrak', { dest: 'BOS' }))).not.toBe(fp(amtrak, cfgAll));
    expect(fp(pathw, set('path', { station: 'HOB' }))).not.toBe(fp(pathw, cfgAll));
    expect(fp(pathw, set('path', { dir: 'both' }))).not.toBe(fp(pathw, cfgAll));
    expect(fp(ferry, set('ferry', { landing: '87' }))).not.toBe(fp(ferry, cfgAll));
    expect(fp(bus, { ...cfgAll, bus: { legs: cfgAll.bus.legs.slice(0, 1) } })).not.toBe(fp(bus, cfgAll));
  });

  it('stays put for presentation', () => {
    for (const mod of [lirr, mnr, njt, amtrak, pathw, ferry, bus]) {
      expect(fp(mod, { ...cfgAll, clock24: false }), mod.meta.id).toBe(fp(mod, cfgAll));
    }
    // Amtrak filters and hides alerts at render, over one NYP board.
    expect(fp(amtrak, set('amtrak', { alerts: false }))).toBe(fp(amtrak, cfgAll));
  });

  it('names the setting the card is loading for', () => {
    expect(pathw.meta.settingLabel(cfgAll)).toBe('33rd Street');
    expect(njt.meta.settingLabel(cfgAll)).toBe('Penn Station');
    expect(bus.meta.settingLabel(cfgAll)).toBe('QM24 and QM2');
    expect(bus.meta.settingLabel({ bus: { legs: [] } })).toBe('');
  });
});

describe('NJ Transit: the boarding grace holds only while the data is fresh', () => {
  // Scheduled five minutes ago and still boarding.
  const held = () => ({ alerts: [], trains: [
    { time: T0 - 300, min: 0, dest: 'Trenton', line: 'Northeast Corridor Line', track: '3', status: 'BOARDING' },
    { time: T0 + 720, min: 12, dest: 'Dover', line: 'Morris & Essex Line', track: null, status: '' },
  ] });

  it('keeps a held train at 0 min on fresh data, and lets it go like any other once the data is old', () => {
    const { body } = mount(njt);
    njt.render(body, held(), {}, { ...at(T0), stale: false });
    expect(minsIn(body)).toEqual(['0', '12']);
    expect(body.textContent).toContain('BOARDING');
    njt.render(body, held(), {}, { ...at(T0), stale: true });
    expect(minsIn(body)).toEqual(['12']);
    expect(body.textContent).not.toContain('Trenton');
  });

  it('the mapper and the render share one rule', () => {
    expect(njt.boarding({ time: T0 - 300, status: 'BOARDING' }, T0)).toBe(true);
    expect(njt.boarding({ time: T0 - 16 * 60, status: 'BOARDING' }, T0)).toBe(false);
    expect(njt.boarding({ time: T0 - 300, status: 'DEPARTED' }, T0)).toBe(false);
  });
});

describe('the corner count and the fit see only the rows drawn', () => {
  it('a 3x2 rail card counts what is left, not what was fetched', () => {
    // Capacity at 3x2 is two rows. Five fetched, two gone: three left, one hidden.
    const { card, body } = mount(lirr, 3, 2);
    lirr.render(body, BOARDS.lirr.vm(), BOARDS.lirr.cfg, TEN_ON);
    expect(card.querySelectorAll('.train').length).toBe(2);
    expect(card.querySelector('.card__more').textContent).toBe('+1');
  });

  it('a card with nothing current has no count and nothing to open', () => {
    const { card, body } = mount(lirr, 3, 2);
    lirr.render(body, BOARDS.lirr.vm(), BOARDS.lirr.cfg, TWO_HOURS_ON);
    expect(card.querySelector('.card__more')).toBeNull();
    expect(card.classList.contains('is-expandable')).toBe(false);
    card.click();
    expect(isExpandOpen()).toBe(false);
  });
});

describe('the tap view counts again when it opens', () => {
  for (const id of ['lirr', 'mnr', 'njt', 'amtrak', 'ferry']) {
    it(`${id}: opened ten minutes after the card drew, it shows the recounted trains`, () => {
      const { mod, cfg, vm } = BOARDS[id];
      let now = T0;
      vi.spyOn(Date, 'now').mockImplementation(() => now * 1000);
      const { card, body } = mount(mod);
      mod.render(body, vm(), cfg, { ...at(T0), stale: true });
      expect(minsIn(card)).toEqual(['4', '8', '17', '25', '34']);
      now += 600;
      card.click();
      expect(isExpandOpen()).toBe(true);
      expect(minsIn(overlay())).toEqual(['7', '15', '24']);
    });
  }

  it('a board opened after every train has gone says so instead of opening empty', () => {
    let now = T0;
    vi.spyOn(Date, 'now').mockImplementation(() => now * 1000);
    const { card, body } = mount(lirr);
    lirr.render(body, BOARDS.lirr.vm([4]), BOARDS.lirr.cfg, { ...at(T0), stale: true });
    now += 600;
    card.click();
    expect(overlay().querySelector('.train')).toBeNull();
    expect(overlay().querySelector('.empty').textContent).toBe(NO_CURRENT);
  });

  it('carries the render instant forward, so a pinned clock opens on its own time', () => {
    // The render counted from an instant an hour behind the wall clock (the
    // demo fixtures do this); the board opened a minute later counts from that
    // instant plus the minute, not from the wall clock.
    let now = T0 + 3600;
    vi.spyOn(Date, 'now').mockImplementation(() => now * 1000);
    const { card, body } = mount(lirr);
    lirr.render(body, BOARDS.lirr.vm(), BOARDS.lirr.cfg, { ...at(T0), stale: false });
    now += 60;
    card.click();
    expect(minsIn(overlay())).toEqual(['3', '7', '16', '24', '33']);
  });
});

describe('Express Bus', () => {
  const stop = (id, route, arrivals) => ({ id, route, name: `${route} stop`, arrivals });
  const arr = (min, extra = {}) => ({ dest: 'Wall St', at: T0 + min * 60, min, distance: '', ...extra });
  const far = { dest: 'Bay Terrace', at: null, min: null, distance: '2 stops away' };
  // The mockup's two stops, fetched at T0.
  const mockVm = () => ({ configured: true, stops: [
    stop('550789', 'QM24', [arr(3), arr(14), arr(27)]),
    stop('404923', 'QM2', [far, arr(19, { dest: 'Bay Terrace' })]),
  ] });

  it('drops an arrival that has passed instead of printing "1 min"; under a minute still reads 1', () => {
    const { body } = mount(bus, 4, 8);
    const vm = { configured: true, stops: [stop('1', 'QM24', [
      { dest: 'Gone', at: T0 - 60, min: 1, distance: '' }, arr(0.3), arr(10),
    ])] };
    bus.render(body, vm, {}, { ...at(T0), stale: false });
    expect(minsIn(body)).toEqual(['1', '10']);
    expect(body.textContent).not.toContain('Gone');
  });

  it('ten minutes on, old data recounts and drops the row it cannot recount (the mockup)', () => {
    const { body } = mount(bus, 4, 8);
    const vm = mockVm();
    const before = structuredClone(vm);
    bus.render(body, vm, {}, FETCHED);
    expect(minsIn(body)).toEqual(['3', '14', '27', '19']);
    expect(body.textContent).toContain('2 stops away'); // fresh: as Bus Time said
    bus.render(body, vm, {}, TEN_ON);
    expect(minsIn(body)).toEqual(['4', '17', '9']);
    expect(body.textContent).not.toContain('2 stops away');
    expect(vm).toEqual(before);
  });

  it('old data leaves out a stop with nothing current, and its count with it', () => {
    // A 4x2 card fits one stop. The second stop's buses have all come, so on
    // old data there is no second stop to hide.
    const { card, body } = mount(bus, 4, 2);
    const vm = { configured: true, stops: [stop('1', 'QM24', [arr(30)]), stop('2', 'QM2', [arr(3), far])] };
    bus.render(body, vm, {}, TEN_ON);
    expect(body.textContent).not.toContain('QM2 stop');
    expect(body.textContent).not.toContain('No buses en route');
    expect(card.querySelector('.card__more')).toBeNull();
  });

  it('two hours on, old data says "No current times" and opens nothing; fresh keeps its own words', () => {
    const { card, body } = mount(bus, 4, 8);
    bus.render(body, mockVm(), {}, TWO_HOURS_ON);
    expect(body.querySelector('.train')).toBeNull();
    expect(body.querySelector('.empty').textContent).toBe(NO_CURRENT);
    expect(card.classList.contains('is-expandable')).toBe(false);
    bus.render(body, { configured: true, stops: [stop('1', 'QM24', [])] }, {}, { ...at(T0), stale: false });
    expect(body.querySelector('.empty').textContent).toBe('No buses en route');
  });

  it('the board opened late leaves out a bus that has come since the card drew', () => {
    let now = T0;
    vi.spyOn(Date, 'now').mockImplementation(() => now * 1000);
    const { card, body } = mount(bus, 4, 8);
    bus.render(body, mockVm(), {}, { ...at(T0), stale: true });
    now += 600;
    card.click();
    expect(minsIn(overlay())).toEqual(['4', '17', '9']);
    expect(overlay().textContent).not.toContain('2 stops away');
  });
});

describe('the demo board counts from its own instant', () => {
  // DEMO_NOW_MS is in July 2026. Whatever the runtime passes, the fixtures
  // read as they were built: an empty demo board would be no demo at all.
  const LATER = { nowMs: Date.UTC(2030, 0, 1), stale: false };
  it('every transit fixture draws its first row at the minutes it was built with', () => {
    for (const [mod, first] of [[lirr, '8'], [mnr, '6'], [njt, '12'], [amtrak, '12'], [pathw, '3'], [ferry, '5'], [bus, '8']]) {
      const { body } = mount(mod);
      mod.render(body, DEMO_VMS[mod.meta.id], { amtrak: { dest: '', alerts: true } }, LATER);
      expect(minsIn(body)[0], mod.meta.id).toBe(first);
    }
  });
});

describe('review fixes, 2026-12-15', () => {
  it('Express Bus carries the worker\'s stale mark through', () => {
    const vm = bus.mapBus({ stale: true, updatedAt: 1_700_000_000, stops: [] }, 1_700_007_200, []);
    expect(vm.stale).toBe(true);
    expect(vm.updatedAt).toBe(1_700_000_000);
    expect(bus.mapBus({ stops: [] }, 1_700_007_200, []).stale).toBe(false);
  });

  it('a frozen (demo) payload opens its tap view on the same instant, however late', () => {
    const clock = countFrom({ demoNowMs: 1_700_000_000_000 }, Date.now());
    expect(openSec(clock)).toBe(1_700_000_000);
    expect(openSec({ ...clock, skewMs: clock.skewMs + 7_200_000 })).toBe(1_700_000_000);
    const live = countFrom({}, Date.now());
    expect(Math.abs(openSec(live) - Math.floor(Date.now() / 1000))).toBeLessThanOrEqual(1);
  });

  it('reordering tickers keeps the saved quotes', () => {
    const fp = (symbols) => cacheFingerprint(markets.meta.cacheInputs({ markets: { symbols } }));
    expect(fp(['MSFT', 'AAPL'])).toBe(fp(['AAPL', 'MSFT']));
    expect(fp(['MSFT'])).not.toBe(fp(['AAPL', 'MSFT']));
  });
});

describe('rail banners expire between fetches', () => {
  it.each([['LIRR', lirr.render], ['Metro-North', mnr.render]])('%s redraws without the banner when the feed stays down', (_n, render) => {
    const now = 1_800_000_000;
    const el = document.createElement('div');
    const vm = { departures: [{ t: now + 7200, dest: 'X', branch: '1' }], alerts: [{ header: 'Delays' }], alertsAt: now };
    render(el, vm, {}, { nowMs: now * 1000 });
    expect(el.querySelectorAll('.talert')).toHaveLength(1);
    render(el, vm, {}, { nowMs: (now + 3600) * 1000, stale: true });
    expect(el.querySelectorAll('.talert')).toHaveLength(0);
    expect(el.classList.contains('has-alerts')).toBe(false);
  });

  it.each([['LIRR', lirr.render], ['Metro-North', mnr.render]])('%s takes an alert down at its own end time, between fetches', (_n, render) => {
    // The digest dates each alert's active period (until); a card redrawn on
    // the same payload after that time no longer shows it, while an alert with
    // no end beside it stays.
    const now = 1_800_000_000;
    const el = document.createElement('div');
    const vm = {
      departures: [{ t: now + 7200, dest: 'X', branch: '1' }],
      alerts: [{ header: 'Delays until 9.', until: now + 600 }, { header: 'Planned work.' }],
      alertsAt: now,
    };
    render(el, vm, {}, { nowMs: now * 1000 });
    expect(el.querySelectorAll('.talert')).toHaveLength(2);
    render(el, vm, {}, { nowMs: (now + 601) * 1000 });
    expect([...el.querySelectorAll('.talert__text')].map((t) => t.textContent)).toEqual(['Planned work.']);
  });

  // NJ Transit and Amtrak drew vm.alerts with no age gate at all, so a payload
  // restored at boot, or a card whose fetch had failed for hours, kept an old
  // advisory above the trains. They follow the LIRR and Metro-North rule now.
  const njtVm = (now) => ({
    trains: [{ time: now + 7200, min: 120, dest: 'Trenton', line: 'Northeast Corridor Line', track: null, status: '' }],
    alerts: [{ header: 'Delays of up to 30 minutes.' }], alertsAt: now,
  });
  const amtrakVm = (now) => ({
    departures: [{ t: now + 7200, sch: now + 7200, dest: 'Boston', route: 'Northeast Regional', num: '171', status: '', platform: null, stops: [] }],
    alerts: [{ header: 'Service disruption north of New Haven.' }], alertsAt: now, updatedAt: now,
  });
  it.each([['NJ Transit', njt, njtVm], ['Amtrak', amtrak, amtrakVm]])('%s redraws without the banner, card and tap view, once the advisory is over half an hour old', (_n, mod, mk) => {
    const now = 1_800_000_000;
    const { card, body } = mount(mod);
    const vm = mk(now);
    mod.render(body, vm, {}, { nowMs: now * 1000 });
    expect(body.querySelectorAll('.talert')).toHaveLength(1);
    expect(body.classList.contains('has-alerts')).toBe(true);
    // Half an hour exactly is still current; a second past it is not, stale or not.
    mod.render(body, vm, {}, { nowMs: (now + 1800) * 1000 });
    expect(body.querySelectorAll('.talert')).toHaveLength(1);
    mod.render(body, vm, {}, { nowMs: (now + 1801) * 1000 });
    expect(body.querySelectorAll('.talert')).toHaveLength(0);
    expect(body.classList.contains('has-alerts')).toBe(false);
    // The tap view opens the trains, with no alert subview left behind.
    card.click();
    expect(isExpandOpen()).toBe(true);
    expect(document.querySelector('#expand-view .alert-view')).toBeNull();
    closeExpand();
  });

  it.each([['NJ Transit', njt, njtVm], ['Amtrak', amtrak, amtrakVm]])('%s shows no banner from old data that cannot be dated', (_n, mod, mk) => {
    // A payload saved before alertsAt existed: shown while fresh, not once old.
    const now = 1_800_000_000;
    const { body } = mount(mod);
    const { alertsAt, ...vm } = mk(now);
    mod.render(body, vm, {}, { nowMs: now * 1000, stale: false });
    expect(body.querySelectorAll('.talert')).toHaveLength(1);
    mod.render(body, vm, {}, { nowMs: now * 1000, stale: true });
    expect(body.querySelectorAll('.talert')).toHaveLength(0);
  });
});

describe('the NJ Transit and Amtrak payloads date their advisories', () => {
  it('NJ Transit takes the advisories\' own time from the worker, not the timetable\'s', async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = { updatedAt: now - 3 * 3600, stale: false, alertsAt: now - 60, trains: [], alerts: [{ header: 'Delays.' }] };
    const vm = await njt.fetchData({ njt: { lines: [], alerts: true } }, { fetchJSON: async () => payload });
    expect(vm.alertsAt).toBe(now - 60);
    expect(vm.updatedAt).toBeNull(); // still no "as of" stamp for a static timetable
    // An older worker sends no alertsAt, and the payload carries none.
    const old = await njt.fetchData({ njt: { lines: [], alerts: true } }, { fetchJSON: async () => ({ ...payload, alertsAt: undefined }) });
    expect('alertsAt' in old).toBe(false);
  });

  it('Amtrak dates its advisories by the digest they came in', async () => {
    const net = { fetchJSON: async (url) => (url.includes('stations-amtrak') ? [{ id: 'BOS', name: 'Boston' }] : { updatedAt: 1_800_000_000, stale: true, departures: [], alerts: [] }) };
    const vm = await amtrak.fetchData({ amtrak: { dest: 'BOS' } }, net);
    expect(vm.alertsAt).toBe(1_800_000_000);
  });
});
