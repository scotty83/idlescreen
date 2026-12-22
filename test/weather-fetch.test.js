/**
 * @vitest-environment happy-dom
 *
 * The Weather and Air & Sky cards' fetch: the worker's /weather and /air first
 * (worker/src/weather.js, tested in test/worker/weather.test.js), the board's
 * own requests when the worker cannot answer or answers stale. These run
 * through the real net.js over a stubbed fetch, so each kind of failure is the
 * one a board sees, and through the real card runner for what a fallback leaves
 * on the card.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { WORKER_URL } from '../site/js/env.js';
import * as net from '../site/js/net.js';
import * as weather from '../site/js/widgets/weather.js';
import * as aqi from '../site/js/widgets/aqi.js';
import {
  forecastUrl, alertsUrl, airUrl, sunUrl, slimAlerts, inUS, forecastDrawable, firstHour, HOURLY_KEPT,
} from '../site/js/weather-sources.js';
import { cardRunner, drawCard, fetchSettled, fetchFailed } from '../site/js/cardrun.js';
import { mountCard } from './helpers/board.js';

const fixture = (name) => JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8'));
const FORECAST = fixture('open-meteo-full-nyc.json');
const LONDON = fixture('open-meteo-full-london.json');
const NWS = fixture('nws-alerts.json');
const AIR = fixture('open-meteo-aq.json');
const SUN = {
  current: { time: '2026-07-02T08:00', uv_index: 2.4 },
  daily: { time: ['2026-07-02'], sunrise: ['2026-07-02T05:28'], sunset: ['2026-07-02T20:30'], uv_index_max: [8.1] },
};
// Before both recorded warnings end (July 3 and 4).
const NOW = Date.parse('2026-07-02T08:00:00-04:00');
const nowS = NOW / 1000;

const NYC = { loc: { lat: 40.7128, lon: -73.9857, units: 'F', label: 'New York' } };
const UK = { loc: { lat: 51.5, lon: -0.12, units: 'C', label: 'London' } };

const FAIL = Symbol('no network');
const HANG = Symbol('never answers');
const SLOW = (ms, body) => ({ slowMs: ms, body });

// Answers by what is asked: a body, { status } for an error, FAIL, HANG, or
// SLOW(ms, body), which is cut off like any request if its time runs out first.
// A name left out is a request the case does not expect.
let asked;
function upstreams(answers) {
  asked = [];
  vi.stubGlobal('fetch', vi.fn(async (input, { signal } = {}) => {
    const url = String(input);
    const name = url.startsWith(WORKER_URL) ? 'worker'
      : url.startsWith('https://api.weather.gov/') ? 'nws'
        : url.startsWith('https://air-quality-api.') ? 'air'
          : url.includes('&current=uv_index&') ? 'sun' : 'forecast';
    asked.push(name);
    const a = answers[name];
    if (a === undefined) throw new Error(`unexpected request: ${url}`);
    if (a === FAIL) throw new TypeError('Failed to fetch');
    if (a === HANG || a.slowMs) {
      return new Promise((resolve, reject) => {
        if (a.slowMs) setTimeout(() => resolve(new Response(JSON.stringify(a.body))), a.slowMs);
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    }
    if (a.status) return new Response(JSON.stringify({ error: a.error ?? 'x' }), { status: a.status });
    return new Response(typeof a === 'string' ? a : JSON.stringify(a));
  }));
}
const urls = () => fetch.mock.calls.map(([u]) => String(u));

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// What makes each card go direct: every way the worker request can fail, and a
// 200 with nothing in it the card can draw.
const TRIGGERS = [
  ['no network', FAIL],
  ['a timeout', HANG],
  ['a 404 (a worker without the route yet)', { status: 404, error: 'not_found' }],
  ['a 400', { status: 400, error: 'bad_lat' }],
  ['a 429', { status: 429 }],
  ['a 502', { status: 502, error: 'upstream_failed' }],
  ['a 503', { status: 503 }],
  ['a body that is not JSON', '<html>edge error</html>'],
  ['a 200 with nothing in it', { updatedAt: nowS, stale: false }],
];

// Runs a fetch to its end on the fake clock, and says how long it took.
async function settle(promise) {
  let out;
  promise.then((vm) => { out = { vm }; }, (err) => { out = { err }; });
  while (!out) await vi.advanceTimersByTimeAsync(500);
  return { ...out, ms: Date.now() - NOW };
}
const get = async (mod, cfg, opts) => {
  const { vm, err } = await settle(mod.fetchData(cfg, net, opts));
  if (err) throw err;
  return vm;
};

describe('Weather asks the worker first', () => {
  const answer = (over = {}) => ({ updatedAt: nowS, stale: false, forecast: FORECAST, alerts: slimAlerts(NWS), ...over });

  it('is one request to /weather, and nothing else', async () => {
    upstreams({ worker: answer() });
    const vm = await get(weather, NYC);
    expect(urls()).toEqual([`${WORKER_URL}/weather?lat=40.7128&lon=-73.9857`]);
    expect(vm.now.temp).toBe(Math.round(FORECAST.current.temperature_2m));
    expect(vm.alerts).toHaveLength(2);
  });

  it('is dated by when the worker fetched the forecast, not by when the board asked', async () => {
    upstreams({ worker: answer({ updatedAt: nowS - 600 }) });
    const vm = await get(weather, NYC);
    expect(vm.updatedAt).toBe(nowS - 600);
    expect(vm.stale).toBeUndefined();
  });

  it.each(TRIGGERS)('goes direct on %s, with today\'s two requests', async (_, worker) => {
    upstreams({ worker, forecast: FORECAST, nws: NWS });
    const vm = await get(weather, NYC);
    expect(urls().slice(1)).toEqual([forecastUrl(NYC.loc), alertsUrl(NYC.loc)]);
    expect(vm.now.temp).toBe(Math.round(FORECAST.current.temperature_2m));
    expect(vm.alerts).toHaveLength(2);
    expect(vm.stale).toBeUndefined();
  });

  it('gives the same view model on both paths, warnings included', async () => {
    upstreams({ worker: answer() });
    const viaWorker = await get(weather, NYC);
    upstreams({ worker: { status: 404 }, forecast: FORECAST, nws: NWS });
    const direct = await get(weather, NYC);
    expect(direct).toStrictEqual(viaWorker);
  });

  it('gives the same view model on both paths outside the US, with no warnings request', async () => {
    upstreams({ worker: answer({ forecast: LONDON, alerts: { features: [] } }) });
    const viaWorker = await get(weather, UK);
    upstreams({ worker: { status: 404 }, forecast: LONDON });
    const direct = await get(weather, UK);
    expect(asked).toEqual(['worker', 'forecast']);
    expect(direct).toStrictEqual(viaWorker);
    expect(direct.alerts).toEqual([]);
  });

  it('reads the worker\'s cut-down warnings exactly as the full ones', () => {
    for (const at of [NOW, Date.parse('2026-07-04T12:00:00-04:00'), Date.parse('2026-07-06T00:00:00-04:00')]) {
      expect(weather.mapWeather(FORECAST, slimAlerts(NWS), at)).toEqual(weather.mapWeather(FORECAST, NWS, at));
    }
  });

  it('goes direct for the forecast on a stale answer, keeping the warnings that came with it', async () => {
    upstreams({ worker: answer({ stale: true, updatedAt: nowS - 7200, forecast: LONDON }), forecast: FORECAST });
    const vm = await get(weather, NYC);
    expect(asked).toEqual(['worker', 'forecast']); // the Weather Service answered the worker: no need to ask again
    expect(vm.now.temp).toBe(Math.round(FORECAST.current.temperature_2m));
    expect(vm.updatedAt).toBe(nowS);
    expect(vm.stale).toBeUndefined();
    expect(vm.alerts).toHaveLength(2);
  });

  it('asks for the warnings too when the stale answer did not know them', async () => {
    upstreams({ worker: answer({ stale: true, alerts: null }), forecast: FORECAST, nws: NWS });
    expect((await get(weather, NYC)).alerts).toHaveLength(2);
    expect(asked).toEqual(['worker', 'forecast', 'nws']);
  });

  it('uses the stale answer, marked and dated, when going direct fails as well', async () => {
    upstreams({ worker: answer({ stale: true, updatedAt: nowS - 7200 }), forecast: FAIL });
    const vm = await get(weather, NYC);
    expect(vm).toMatchObject({ stale: true, updatedAt: nowS - 7200 });
    expect(vm.alerts).toHaveLength(2);
  });

  describe('a stale answer older than what the card has, with going direct down', () => {
    // The card's own forecast, told apart by a temperature the worker's lacks.
    const newer = (over = {}) => {
      const vm = weather.mapWeather(FORECAST, null, NOW);
      return { ...vm, now: { ...vm.now, temp: 11 }, updatedAt: nowS - 600, alerts: [{ event: 'Flood Watch', headline: 'f', ends: NOW + 3600e3 }], ...over };
    };
    const worker = (over) => answer({ stale: true, updatedAt: nowS - 7200, ...over });

    it('keeps the card\'s forecast, as old data under its own time, with a new warning put on it', async () => {
      upstreams({ worker: worker(), forecast: { status: 429 } });
      const last = newer();
      const vm = await get(weather, NYC, { last });
      expect(vm).toMatchObject({ stale: true, updatedAt: nowS - 600, now: { temp: 11 } });
      expect(vm.alerts).toEqual(weather.mapWeather(FORECAST, NWS, NOW).alerts);
      expect(vm.alerts).toHaveLength(2);
      expect(last.alerts).toHaveLength(1); // the payload on the card is not written to
      expect(last.stale).toBeUndefined();
    });

    it('and an all-clear takes the old warning down', async () => {
      upstreams({ worker: worker({ alerts: { features: [] } }), forecast: FAIL });
      expect(await get(weather, NYC, { last: newer() })).toMatchObject({ alerts: [], updatedAt: nowS - 600, now: { temp: 11 } });
    });

    it('asks for the warnings itself when the answer had none to give', async () => {
      upstreams({ worker: worker({ alerts: null }), forecast: FAIL, nws: NWS });
      const vm = await get(weather, NYC, { last: newer() });
      expect(asked).toEqual(['worker', 'forecast', 'nws']);
      expect(vm.alerts).toHaveLength(2);
      expect(vm.now.temp).toBe(11);
    });

    it('fails when nobody knows the warnings, and the card stays as it is', async () => {
      upstreams({ worker: worker({ alerts: null }), forecast: { status: 429 }, nws: FAIL });
      await expect(get(weather, NYC, { last: newer() })).rejects.toMatchObject({ status: 429 });
    });

    it('never loses to a worker answer that does not say how old it is', async () => {
      for (const updatedAt of [undefined, null, '9999999999', Infinity, NaN]) {
        upstreams({ worker: worker({ updatedAt }), forecast: FAIL });
        expect((await get(weather, NYC, { last: newer() })).now.temp).toBe(11);
      }
    });

    // No answer from the worker at all, and the board's own forecast is no
    // good, but its own warnings request did answer. That answer is not thrown
    // away with the forecast: it goes on the forecast the card already has.
    it('puts a warning the board fetched itself on the card\'s forecast when no forecast could be had', async () => {
      const garbled = { ...FORECAST, hourly: { ...FORECAST.hourly, temperature_2m: FORECAST.hourly.temperature_2m.map(() => null) } };
      for (const forecast of [garbled, { status: 429 }, FAIL]) {
        upstreams({ worker: { status: 404 }, forecast, nws: NWS });
        const vm = await get(weather, NYC, { last: newer() });
        expect(vm).toMatchObject({ stale: true, updatedAt: nowS - 600, now: { temp: 11 } });
        expect(vm.alerts).toHaveLength(2);
      }
    });

    it('and an all-clear the board fetched itself takes the old warning down', async () => {
      upstreams({ worker: FAIL, forecast: { status: 429 }, nws: { features: [] } });
      expect(await get(weather, NYC, { last: newer() })).toMatchObject({ alerts: [], stale: true, now: { temp: 11 } });
    });

    it('still fails with no forecast, no saved card and no word on the warnings', async () => {
      upstreams({ worker: { status: 404 }, forecast: { status: 429 }, nws: NWS });
      await expect(get(weather, NYC, { last: null })).rejects.toMatchObject({ status: 429 });
      upstreams({ worker: { status: 404 }, forecast: { status: 429 }, nws: FAIL });
      await expect(get(weather, NYC, { last: newer() })).rejects.toMatchObject({ status: 429 });
    });

    // Outside the US the warnings list is empty by rule. With every request
    // failed, that is not news, and the refresh must fail so the card is asked
    // again as soon as the network returns.
    it('fails outside the US when every request failed, however new the saved card', async () => {
      upstreams({ worker: FAIL, forecast: FAIL });
      await expect(get(weather, UK, { last: newer() })).rejects.toBeTruthy();
      upstreams({ worker: { ...answer({ stale: true, updatedAt: nowS - 7200 }), alerts: { features: [] } }, forecast: FAIL });
      await expect(get(weather, UK, { last: newer() })).rejects.toBeTruthy();
    });

    it('goes by when the card was saved, for a payload from before payloads were dated', async () => {
      const last = newer({ updatedAt: undefined });
      upstreams({ worker: worker(), forecast: FAIL });
      expect(await get(weather, NYC, { last, lastAt: nowS - 600 })).toMatchObject({ now: { temp: 11 }, updatedAt: nowS - 600, stale: true });
      upstreams({ worker: worker(), forecast: FAIL });
      expect((await get(weather, NYC, { last, lastAt: nowS - 86400 })).now.temp).toBe(Math.round(FORECAST.current.temperature_2m));
    });
  });

  it('uses the stale answer when the card has nothing more recent', async () => {
    const worker = answer({ stale: true, updatedAt: nowS - 7200 });
    // As old as what it has, or no telling: the stale answer.
    for (const last of [{ updatedAt: nowS - 7200, alerts: [] }, { alerts: [] }, null]) {
      upstreams({ worker, forecast: FAIL });
      expect((await get(weather, NYC, { last })).stale).toBe(true);
    }
  });

  it('fails like any fetch when nothing answers', async () => {
    upstreams({ worker: { status: 502 }, forecast: { status: 503 } });
    await expect(get(weather, NYC)).rejects.toMatchObject({ name: 'NetError', status: 503 });
  });

  describe('warnings the worker could not get', () => {
    const last = { updatedAt: nowS - 600, alerts: [
      { event: 'Heat Advisory', headline: 'h', ends: NOW + 3600e3 },
      { event: 'Flood Watch', headline: 'f', ends: NOW - 1 },
    ] };
    it('are asked for by the board itself, once, and the worker\'s forecast stands', async () => {
      upstreams({ worker: answer({ alerts: null }), nws: NWS });
      const vm = await get(weather, NYC, { last });
      expect(asked).toEqual(['worker', 'nws']);
      expect(vm.alerts).toHaveLength(2);
      expect(vm.updatedAt).toBe(nowS);
      expect(vm.stale).toBeUndefined();
      upstreams({ worker: answer({ alerts: null }), nws: { features: [] } });
      expect((await get(weather, NYC, { last })).alerts).toEqual([]);
    });
    it('and with that failing too, leaves the ones the card has standing until they end', async () => {
      for (const nws of [FAIL, HANG, { status: 503 }, { title: 'odd' }]) {
        vi.setSystemTime(NOW);
        upstreams({ worker: answer({ alerts: null }), nws });
        const { vm, ms } = await settle(weather.fetchData(NYC, net, { last }));
        expect(asked).toEqual(['worker', 'nws']);
        expect(vm.alerts.map((a) => a.event)).toEqual(['Heat Advisory']);
        expect(ms).toBeLessThanOrEqual(30000);
      }
    });
    it('are not asked for outside the US', async () => {
      upstreams({ worker: answer({ alerts: null }) });
      expect((await get(weather, UK, { last })).alerts).toEqual([]);
      expect(asked).toEqual(['worker']);
    });
    it('and an empty list takes them down', async () => {
      upstreams({ worker: answer({ alerts: { features: [] } }) });
      expect((await get(weather, NYC, { last })).alerts).toEqual([]);
    });
    it('carries them on the direct path as well', async () => {
      upstreams({ worker: { status: 404 }, forecast: FORECAST, nws: FAIL });
      expect((await get(weather, NYC, { last })).alerts.map((a) => a.event)).toEqual(['Heat Advisory']);
    });
  });

  it('never takes longer than the thirty seconds it always could', async () => {
    upstreams({ worker: HANG, forecast: HANG });
    const dead = await settle(weather.fetchData(NYC, net));
    expect(dead.err.message).toBe('timeout');
    expect(dead.ms).toBeLessThanOrEqual(30000);
    // The slowest success: every request but the last has to run its time out.
    vi.setSystemTime(NOW);
    upstreams({ worker: HANG, forecast: FORECAST, nws: HANG });
    const slow = await settle(weather.fetchData(NYC, net));
    expect(slow.vm.alerts).toEqual([]);
    expect(slow.ms).toBeLessThanOrEqual(30000);
  });

  it('stays inside them with a hanging worker, a slow forecast and hanging warnings, and keeps the forecast', async () => {
    const last = { updatedAt: nowS - 600, alerts: [{ event: 'Heat Advisory', headline: 'h', ends: NOW + 3600e3 }] };
    upstreams({ worker: HANG, forecast: SLOW(12000, FORECAST), nws: HANG });
    const slow = await settle(weather.fetchData(NYC, net, { last }));
    expect(asked).toEqual(['worker', 'forecast', 'nws']);
    expect(slow.vm.now.temp).toBe(Math.round(FORECAST.current.temperature_2m));
    expect(slow.vm.alerts.map((a) => a.event)).toEqual(['Heat Advisory']);
    expect(slow.ms).toBeGreaterThanOrEqual(22000); // the worker's ten and the forecast's twelve were run out
    expect(slow.ms).toBeLessThanOrEqual(30000);
  });

  it('gives its own warnings request the full fifteen seconds, however slow the forecast', async () => {
    upstreams({ worker: HANG, forecast: SLOW(12000, FORECAST), nws: SLOW(14000, NWS) });
    const slow = await settle(weather.fetchData(NYC, net));
    expect(slow.vm.alerts).toHaveLength(2);
    expect(slow.ms).toBeLessThanOrEqual(30000);
  });

  it('asks the Weather Service about the board\'s own point, as closely as it takes one', async () => {
    upstreams({ worker: { status: 404 }, forecast: FORECAST, nws: NWS });
    await get(weather, { loc: { ...NYC.loc, lat: 40.748412345, lon: -73.985671234 } });
    expect(urls()[2]).toBe('https://api.weather.gov/alerts/active?point=40.7484,-73.9857');
  });

  // A hole mapWeather would throw on, or draw as a confident zero.
  describe('a forecast the card cannot draw', () => {
    const holed = (part, over) => ({ ...FORECAST, [part]: { ...FORECAST[part], ...over } });
    const HOLED = [
      ['no temperature now', holed('current', { temperature_2m: null })],
      ['no sunset', holed('daily', { sunset: undefined })],
      ['a null among the hours it draws', holed('hourly', { temperature_2m: FORECAST.hourly.temperature_2m.map((t, i) => (i === 20 ? null : t)) })],
    ];
    it.each(HOLED)('from the worker sends the board direct: %s', async (_, forecast) => {
      upstreams({ worker: answer({ forecast }), forecast: FORECAST, nws: NWS });
      expect((await get(weather, NYC)).now.temp).toBe(Math.round(FORECAST.current.temperature_2m));
      expect(asked).toEqual(['worker', 'forecast', 'nws']);
    });
    it.each(HOLED)('from Open-Meteo itself is a failed refresh, not weather: %s', async (_, forecast) => {
      upstreams({ worker: { status: 404 }, forecast, nws: NWS });
      await expect(get(weather, NYC)).rejects.toThrow('no forecast in the answer');
    });
  });
});

describe('forecastDrawable', () => {
  const without = (part, key) => ({ ...FORECAST, [part]: { ...FORECAST[part], [key]: undefined } });
  const shows = (vm) => [vm.now.temp, vm.now.feels, ...vm.hourly.map((h) => h.temp), ...vm.daily.flatMap((d) => [d.hi, d.lo])];
  const FIELDS = ['current', 'hourly', 'daily'].flatMap((part) => Object.keys(FORECAST[part]).map((key) => [part, key]));

  it('passes the recorded forecasts', () => {
    for (const f of [FORECAST, LONDON, fixture('open-meteo-forecast.json')]) expect(forecastDrawable(f)).toBe(true);
  });

  // Held to mapWeather itself, field by field, so that one it comes to need is
  // one more this has to check.
  it.each(FIELDS)('agrees with mapWeather about a forecast without %s.%s', (part, key) => {
    const json = without(part, key);
    let drawn = null;
    try { drawn = weather.mapWeather(json, null, NOW); } catch { /* cannot be drawn */ }
    const usable = drawn !== null && shows(drawn).every(Number.isFinite) && !(part === 'current' && key === 'time');
    expect(forecastDrawable(json)).toBe(usable);
  });

  it.each([['current'], ['hourly'], ['daily']])('fails a forecast without its %s block', (part) => {
    expect(forecastDrawable({ ...FORECAST, [part]: undefined })).toBe(false);
  });

  it('fails no answer at all, empty lists, and short ones', () => {
    for (const v of [null, undefined, {}, [], 'x']) expect(forecastDrawable(v)).toBe(false);
    expect(forecastDrawable({ ...FORECAST, hourly: { time: [], temperature_2m: [], weather_code: [] } })).toBe(false);
    expect(forecastDrawable({ ...FORECAST, daily: { ...FORECAST.daily, temperature_2m_max: [80] } })).toBe(false);
  });

  it('minds only the hours that are drawn', () => {
    const at = (i) => ({ ...FORECAST, hourly: { ...FORECAST.hourly, temperature_2m: FORECAST.hourly.temperature_2m.map((t, n) => (n === i ? null : t)) } });
    const from = firstHour(FORECAST);
    expect([at(from - 1), at(from), at(from + HOURLY_KEPT - 1), at(from + HOURLY_KEPT)].map(forecastDrawable)).toEqual([true, false, false, true]);
  });
});

describe('Air & Sky asks the worker first', () => {
  const answer = (over = {}) => ({ updatedAt: nowS, stale: false, air: AIR, sun: SUN, ...over });

  it('is one request to /air, dated by the worker\'s own fetch', async () => {
    upstreams({ worker: answer({ updatedAt: nowS - 1500 }) });
    const vm = await get(aqi, NYC);
    expect(urls()).toEqual([`${WORKER_URL}/air?lat=40.7128&lon=-73.9857`]);
    expect(vm).toMatchObject({ aqi: Math.round(AIR.current.us_aqi), uv: 2, sunrise: '2026-07-02T05:28', updatedAt: nowS - 1500 });
    expect(vm.stale).toBeUndefined();
  });

  it.each(TRIGGERS)('goes direct on %s, with today\'s two requests', async (_, worker) => {
    upstreams({ worker, air: AIR, sun: SUN });
    const vm = await get(aqi, NYC);
    expect(urls().slice(1)).toEqual([airUrl(NYC.loc), sunUrl(NYC.loc)]);
    expect(vm.aqi).toBe(Math.round(AIR.current.us_aqi));
    expect(vm.stale).toBeUndefined();
  });

  it('gives the same view model on both paths, with and without the sun half', async () => {
    for (const sun of [SUN, null]) {
      vi.setSystemTime(NOW);
      upstreams({ worker: answer({ sun, ...(!sun && { partial: true }) }) });
      const viaWorker = await get(aqi, NYC);
      vi.setSystemTime(NOW);
      upstreams({ worker: { status: 404 }, air: AIR, sun: sun ?? FAIL });
      expect(await get(aqi, NYC)).toStrictEqual(viaWorker);
      expect(viaWorker.uv).toBe(sun ? 2 : null);
    }
  });

  it('goes direct on a stale answer, and uses it only when that fails too', async () => {
    const worker = answer({ stale: true, updatedAt: nowS - 7200, air: { current: { us_aqi: 151 } } });
    upstreams({ worker, air: AIR, sun: SUN });
    expect(await get(aqi, NYC)).toMatchObject({ aqi: Math.round(AIR.current.us_aqi), updatedAt: nowS });
    upstreams({ worker, air: FAIL, sun: SUN });
    expect(await get(aqi, NYC)).toMatchObject({ aqi: 151, stale: true, updatedAt: nowS - 7200 });
    upstreams({ worker, air: FAIL, sun: SUN });
    await expect(get(aqi, NYC, { last: { updatedAt: nowS - 3600 } })).rejects.toThrow('Failed to fetch');
    // Nor for one saved before payloads were dated, or by an answer with no date.
    upstreams({ worker, air: FAIL, sun: SUN });
    await expect(get(aqi, NYC, { last: {}, lastAt: nowS - 3600 })).rejects.toThrow('Failed to fetch');
    upstreams({ worker: { ...worker, updatedAt: undefined }, air: FAIL, sun: SUN });
    await expect(get(aqi, NYC, { last: { updatedAt: nowS - 90000 } })).rejects.toThrow('Failed to fetch');
  });

  it('never takes longer than the fifteen seconds it always could', async () => {
    upstreams({ worker: HANG, air: HANG, sun: HANG });
    const { err, ms } = await settle(aqi.fetchData(NYC, net));
    expect(err.message).toBe('timeout');
    expect(ms).toBeLessThanOrEqual(15000);
  });
});

// Beta runs this until the routes are live: its worker is production's.
describe('a card whose worker has no such route', () => {
  it.each([[weather, NYC], [aqi, NYC]])('is a normal, current card with a quiet console', async (mod, cfg) => {
    const said = ['error', 'warn', 'log'].map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    upstreams({ worker: { status: 404, error: 'not_found' }, forecast: FORECAST, nws: NWS, air: AIR, sun: SUN });
    const card = mountCard(mod, { w: 4, h: 5 });
    const runner = cardRunner({ mod, card, fp: 'x', draw: (vm, ctx) => drawCard(card, mod, vm, cfg, ctx) });
    fetchSettled(runner, await get(mod, cfg), 'render');
    expect(card.classList.contains('is-stale')).toBe(false);
    for (const spy of said) expect(spy).not.toHaveBeenCalled();
  });

  it('and one drawn from the worker is dimmed under the forecast\'s own time when the next refresh fails', async () => {
    upstreams({ worker: { updatedAt: nowS - 780, stale: false, forecast: FORECAST, alerts: slimAlerts(NWS) } });
    const card = mountCard(weather, { w: 4, h: 5 });
    const runner = cardRunner({ mod: weather, card, fp: 'x', draw: (vm, ctx) => drawCard(card, weather, vm, NYC, ctx) });
    fetchSettled(runner, await get(weather, NYC), 'render');
    expect(card.classList.contains('is-stale')).toBe(false);
    fetchFailed(runner);
    expect(card.classList.contains('is-stale')).toBe(true);
    // Thirteen minutes before the hour, in whatever zone the test runs.
    expect(card.textContent).toMatch(/\d:47/);
  });
});

it('has one definition of which points the Weather Service covers', () => {
  expect(weather.inUS).toBe(inUS);
});
