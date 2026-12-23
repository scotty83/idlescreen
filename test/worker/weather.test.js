// The /weather and /air routes (worker/src/weather.js and the route table):
// Open-Meteo and the US Weather Service asked once per location for every board
// there. The board's half, and what each answer does to a card, is in
// test/weather-fetch.test.js.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env, SELF } from 'cloudflare:test';
import worker from '../../worker/src/index.js';
import { forgetInFlight } from '../../worker/src/inflight.js';
import { WEATHER_TTL_S, WARNINGS_TTL_S, AIR_TTL_S, AIR_PARTIAL_TTL_S, OPEN_METEO_FAIL_BACKOFF_S, NWS_UA, WARNINGS_TIMEOUT_MS, WARNINGS_AGAIN_MS, fetchWarnings } from '../../worker/src/weather.js';
import { mapWeather } from '../../site/js/widgets/weather.js';
import { forecastUrl, alertsUrl, airUrl, sunUrl } from '../../site/js/weather-sources.js';
import FORECAST from '../fixtures/open-meteo-full-nyc.json';
import AIR from '../fixtures/open-meteo-aq.json';
import NWS from '../fixtures/nws-alerts.json';

const SUN = { current: { uv_index: 2.4 }, daily: { sunrise: ['2026-07-02T05:28'], sunset: ['2026-07-02T20:30'], uv_index_max: [8.1] } };

const ctx = { waitUntil() {}, passThroughOnException() {} };
const call = (path) => worker.fetch(new Request(`https://api.test${path}`), env, ctx);

const entry = (kind, key) => new Request(`https://api.test/__cache/${kind}/${encodeURIComponent(key)}`);
const KEYS = ['nws:40.7484,-73.9857', 'nws:40.7521,-73.9934', 'weather:43.65,-79.38', 'nws:43.65,-79.38', 'weather:40.75,-73.99', 'nws:40.75,-73.99', 'air:40.75,-73.99', 'weather:51.5,-0.12', 'nws:51.5,-0.12', 'weather:0,0', 'weather:-90,180'];
// Time passing takes an answer that had only just arrived (inflight.js) with it.
const clear = (kinds, keys = KEYS) => (forgetInFlight(), Promise.all(keys.flatMap((k) => kinds.map((kind) => caches.default.delete(entry(kind, k))))));
// A fresh entry and any failure backoff run out; the last good copy remains.
const lapse = (...keys) => clear(['fresh', 'fail'], keys);

// The Weather Service's answer for a point outside its area, as recorded for
// Toronto on 2026-12-21, and its answer for a malformed one.
const OUT_OF_BOUNDS = {
  correlationId: '3b0eb357', title: 'Invalid Parameter', type: 'https://api.weather.gov/problems/InvalidParameter', status: 400,
  detail: 'Parameter "point" is invalid: out of bounds', instance: 'https://api.weather.gov/requests/3b0eb357',
};
const BAD_REQUEST = { title: 'Bad Request', type: 'https://api.weather.gov/problems/BadRequest', status: 400, detail: 'Bad Request' };

// Each upstream answers a body, { status, body } or { throw: true }, or a list
// of those, one for each time it is asked (the last for every time after).
function upstream(over = {}) {
  const bodies = { forecast: FORECAST, nws: NWS, air: AIR, sun: SUN, ...over };
  const calls = [];
  const headers = {};
  vi.stubGlobal('fetch', vi.fn(async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const name = url.startsWith('https://api.weather.gov/') ? 'nws'
      : url.startsWith('https://air-quality-api.open-meteo.com/') ? 'air'
        : url.includes('&current=uv_index&') ? 'sun'
          : url.startsWith('https://api.open-meteo.com/') ? 'forecast' : null;
    if (!name) throw new Error(`unmocked fetch: ${url}`);
    calls.push(url);
    headers[name] = new Headers(init?.headers);
    const turn = calls.filter((u) => u === url).length - 1;
    const b = Array.isArray(bodies[name]) ? bodies[name][Math.min(turn, bodies[name].length - 1)] : bodies[name];
    if (b?.wait) await b.wait;
    if (b?.throw) throw new TypeError('network down');
    if (b?.status) return new Response(JSON.stringify(b.body ?? { error: true }), { status: b.status });
    return new Response(JSON.stringify(b), { headers: { 'Content-Type': 'application/json' } });
  }));
  return { calls, headers };
}
const maxAge = (res) => Number(/^public, max-age=(\d+)$/.exec(res.headers.get('cache-control'))?.[1]);

beforeEach(() => {
  forgetInFlight();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  return clear(['fresh', 'stale', 'fail']);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  return clear(['fresh', 'stale', 'fail']);
});

describe('the location in the query', () => {
  it.each([
    ['', 'bad_lat'],
    ['?lat=40.75', 'bad_lon'],
    ['?lon=-73.99', 'bad_lat'],
    ['?lat=&lon=-73.99', 'bad_lat'], // an empty value is not the equator
    ['?lat=%20&lon=-73.99', 'bad_lat'],
    ['?lat=north&lon=-73.99', 'bad_lat'],
    ['?lat=NaN&lon=-73.99', 'bad_lat'],
    ['?lat=40.75&lon=Infinity', 'bad_lon'],
    ['?lat=90.01&lon=0', 'bad_lat'],
    ['?lat=-91&lon=0', 'bad_lat'],
    ['?lat=0&lon=180.5', 'bad_lon'],
    ['?lat=40.75,1&lon=-73.99', 'bad_lat'],
  ])('%s is a 400 %s on both routes, and nothing is asked', async (query, error) => {
    const { calls } = upstream();
    for (const path of ['/weather', '/air']) {
      const res = await call(path + query);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
    }
    expect(calls).toEqual([]);
  });

  it('takes the ends of the range, and reads a hair below zero as zero', async () => {
    const { calls } = upstream();
    expect((await call('/weather?lat=-90&lon=180')).status).toBe(200);
    expect((await call('/weather?lat=-0.001&lon=0.001')).status).toBe(200);
    expect((await call('/weather?lat=0&lon=0')).status).toBe(200);
    expect(calls).toEqual([forecastUrl({ lat: -90, lon: 180 }), forecastUrl({ lat: 0, lon: 0 })]);
  });

  it('boards a few hundred metres apart share one forecast, asked about the rounded point', async () => {
    const { calls } = upstream();
    const at = { lat: 40.75, lon: -73.99 };
    for (const q of ['lat=40.7484&lon=-73.9857', 'lat=40.7521&lon=-73.9934', 'lat=40.75&lon=-73.99']) {
      expect((await call(`/weather?${q}`)).status).toBe(200);
      expect((await call(`/air?${q}`)).status).toBe(200);
    }
    expect(calls.filter((u) => u.includes('open-meteo')).sort()).toEqual([forecastUrl(at), airUrl(at), sunUrl(at)].sort());
  });

  // A warning's edge can run between two of them.
  it('but each hears the warnings for its own point, as a board asking for itself would', async () => {
    const flood = { features: [{ properties: { event: 'Flood Warning', status: 'Actual' } }] };
    const { calls } = upstream();
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      calls.push(url);
      return new Response(JSON.stringify(url.startsWith('https://api.weather.gov/') ? (url.endsWith('=40.7484,-73.9857') ? flood : { features: [] }) : FORECAST));
    }));
    const events = async (q) => (await (await call(`/weather?${q}`)).json()).alerts.features.map((f) => f.properties.event);
    expect(await events('lat=40.748412&lon=-73.985671')).toEqual(['Flood Warning']);
    expect(await events('lat=40.7521&lon=-73.9934')).toEqual([]);
    expect(await events('lat=40.7484&lon=-73.9857')).toEqual(['Flood Warning']);
    expect(calls.filter((u) => u.includes('weather.gov'))).toEqual([
      'https://api.weather.gov/alerts/active?point=40.7484,-73.9857', 'https://api.weather.gov/alerts/active?point=40.7521,-73.9934',
    ]);
  });
});

describe('/weather', () => {
  const NYC = '/weather?lat=40.75&lon=-73.99';

  it('answers the forecast as Open-Meteo gave it, with the warnings beside it', async () => {
    upstream();
    const res = await call(NYC);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.forecast).toEqual(FORECAST);
    expect(body.alerts.features).toHaveLength(NWS.features.length);
    expect(body.stale).toBe(false);
    expect(Math.abs(body.updatedAt - Date.now() / 1000)).toBeLessThan(5);
  });

  it('cuts each warning to what the card reads, changing nothing it shows', async () => {
    upstream();
    const { alerts } = await (await call(NYC)).json();
    alerts.features.forEach(({ properties, ...rest }, i) => {
      expect(rest).toEqual({}); // no geometry
      const full = NWS.features[i].properties;
      expect(Object.keys(properties).sort()).toEqual(['ends', 'event', 'expires', 'headline', 'messageType', 'severity', 'status']);
      for (const [k, v] of Object.entries(properties)) expect(v).toEqual(full[k]);
    });
    const at = Date.parse('2026-07-02T08:00:00-04:00');
    const shown = mapWeather(FORECAST, alerts, at);
    expect(shown.alerts).toHaveLength(2);
    expect(shown).toEqual(mapWeather(FORECAST, NWS, at));
  });

  it('says who is asking the Weather Service, and names no person', async () => {
    const { headers } = upstream();
    await call(NYC);
    expect(headers.nws.get('user-agent')).toBe(NWS_UA);
    expect(NWS_UA).toMatch(/^idlescreen\/[\d.]+ \(https:\/\/idlescreen\.io\)$/);
  });

  it('may be held no longer than the warnings, so a board\'s next poll hears of a new one', async () => {
    upstream();
    expect(maxAge(await call(NYC))).toBe(WARNINGS_TTL_S);
    // Three minutes on, the warnings are asked for again and the forecast is not.
    await lapse('nws:40.75,-73.99');
    const { calls } = upstream({ nws: { features: [] } });
    const res = await call(NYC);
    expect(calls).toEqual([alertsUrl({ lat: 40.75, lon: -73.99 })]);
    expect((await res.json()).alerts).toEqual({ features: [] });
    expect(maxAge(res)).toBeLessThanOrEqual(WARNINGS_TTL_S);
  });

  it('asks the Weather Service nothing outside the US, and says there are no warnings', async () => {
    const { calls } = upstream();
    const res = await call('/weather?lat=51.5&lon=-0.12');
    expect(calls).toEqual([forecastUrl({ lat: 51.5, lon: -0.12 })]);
    expect((await res.json()).alerts).toEqual({ features: [] });
    expect(maxAge(res)).toBe(WEATHER_TTL_S);
  });

  it.each([
    ['an error', { status: 503 }],
    ['no network', { throw: true }],
    ['an answer with no list', { title: 'odd' }],
    ['a list that is not one', { features: 'nope' }],
  ])('says the warnings are unknown, never that there are none, on %s', async (_, nws) => {
    upstream({ nws });
    const res = await call(NYC);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.alerts).toBeNull();
    expect(body.forecast).toEqual(FORECAST);
    expect(body.stale).toBe(false);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('asks the Weather Service again before it says so: one lost request is not "unknown"', async () => {
    for (const blip of [{ status: 503 }, { throw: true }, { title: 'odd' }]) {
      await clear(['fresh', 'fail'], ['nws:40.75,-73.99']);
      const { calls } = upstream({ nws: [blip, NWS] });
      expect((await (await call(NYC)).json()).alerts.features).toHaveLength(2);
      expect(calls.filter((u) => u.includes('weather.gov'))).toHaveLength(2);
      expect(await caches.default.match(entry('fail', 'nws:40.75,-73.99'))).toBeFalsy();
    }
  });

  it('asks twice at most, and not again after a refusal', async () => {
    for (const [nws, times] of [[{ status: 503 }, 2], [{ status: 404 }, 1], [{ status: 429 }, 1], [{ status: 400, body: BAD_REQUEST }, 1]]) {
      await clear(['fresh', 'fail'], ['nws:40.75,-73.99']);
      const { calls } = upstream({ nws });
      expect((await (await call(NYC)).json()).alerts).toBeNull();
      expect(calls.filter((u) => u.includes('weather.gov'))).toHaveLength(times);
    }
  });

  it('both attempts end inside the time the forecast may take', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    upstream({ nws: { status: 503 } });
    await call(NYC);
    const ms = timeout.mock.calls.map(([n]) => n);
    expect(ms).toHaveLength(2); // the forecast, and the warnings' two attempts together
    expect(ms).toContain(WARNINGS_TIMEOUT_MS);
    expect(WARNINGS_TIMEOUT_MS).toBeLessThan(Math.max(...ms));
  });

  describe('when the Weather Service is slow', () => {
    afterEach(() => vi.useRealTimers());
    // Each attempt answers after its own number of ms (null: never), and hangs up
    // when its signal says so, as fetch does.
    const slow = (...turns) => {
      vi.useFakeTimers();
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const c = new AbortController();
        setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms);
        return c.signal;
      });
      const asked = [];
      vi.stubGlobal('fetch', vi.fn((_url, { signal }) => new Promise((resolve, reject) => {
        const turn = turns[asked.length];
        asked.push({ at: Date.now(), signal });
        signal.addEventListener('abort', () => reject(signal.reason));
        if (turn !== null) setTimeout(() => (turn.status ? resolve(new Response('{}', { status: turn.status })) : resolve(Response.json(NWS))), turn.ms ?? turn);
      })));
      return asked;
    };
    const run = async (ms) => {
      const got = fetchWarnings({ lat: 40.75, lon: -73.99 }).then((v) => v.features.length, (err) => err.name);
      await vi.advanceTimersByTimeAsync(ms);
      return Promise.race([got, 'still out']);
    };

    it('takes the first attempt\'s answer though a second has gone out beside it', async () => {
      const asked = slow(6000, null);
      expect(await run(6000)).toBe(2);
      expect(asked).toHaveLength(2);
      expect(asked[1].at - asked[0].at).toBe(WARNINGS_AGAIN_MS);
      expect(asked[1].signal.aborted).toBe(true); // and hangs up on the other
    });
    it('takes the second\'s when the first was lost', async () => {
      slow(null, 300);
      expect(await run(WARNINGS_AGAIN_MS + 300)).toBe(2);
    });
    it('waits for the slow first when the second is refused', async () => {
      slow(6000, { ms: 100, status: 429 });
      expect(await run(6000)).toBe(2);
    });
    it('gives up on both together, in time', async () => {
      const asked = slow(null, null);
      expect(await run(WARNINGS_TIMEOUT_MS)).toBe('TimeoutError');
      expect(asked).toHaveLength(2);
    });
    it('asks once when the first answers in good time', async () => {
      const asked = slow(3000);
      expect(await run(3000)).toBe(2);
      await vi.advanceTimersByTimeAsync(10000);
      expect(asked).toHaveLength(1);
    });
  });

  // The US boxes take in Toronto. Its boards are not to be told "unknown" for ever.
  it('takes the Weather Service\'s word that a point is not in its area: no warnings, held as usual', async () => {
    const { calls } = upstream({ nws: { status: 400, body: OUT_OF_BOUNDS } });
    for (let i = 0; i < 2; i++) {
      const res = await call('/weather?lat=43.65&lon=-79.38');
      expect((await res.json()).alerts).toEqual({ features: [] });
      expect(maxAge(res)).toBeLessThanOrEqual(WARNINGS_TTL_S);
      expect(maxAge(res)).toBeGreaterThan(WARNINGS_TTL_S - 5);
    }
    expect(calls.filter((u) => u.includes('weather.gov'))).toHaveLength(1);
  });

  it('is held no longer than the forecast either, when that has less left than the warnings', async () => {
    upstream();
    await caches.default.put(entry('fresh', 'weather:40.75,-73.99'), new Response(JSON.stringify({ updatedAt: 1, stale: false, forecast: FORECAST }), {
      headers: { 'Cache-Control': 'max-age=60', 'X-Fresh-Until': String(Date.now() + 60e3) },
    }));
    const res = await call(NYC);
    expect((await res.json()).alerts.features).toHaveLength(2);
    expect(maxAge(res)).toBeGreaterThan(50);
    expect(maxAge(res)).toBeLessThanOrEqual(60);
  });

  it('lets go of the warnings nobody will read when there is no forecast', async () => {
    const cancelled = vi.fn();
    const match = caches.default.match.bind(caches.default);
    vi.spyOn(caches.default, 'match').mockImplementation(async (req) => (req.url === entry('fresh', 'nws:40.75,-73.99').url
      ? new Response(new ReadableStream({ cancel: cancelled }), { headers: { 'X-Fresh-Until': String(Date.now() + 60e3) } })
      : match(req)));
    upstream({ forecast: { status: 429 } });
    const res = await call(NYC);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('upstream_failed');
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it('has no last-good copy of the warnings to fall back on, and neither writes nor looks for one', async () => {
    upstream();
    const match = vi.spyOn(caches.default, 'match');
    expect((await (await call(NYC)).json()).alerts.features).toHaveLength(2);
    expect(await caches.default.match(entry('stale', 'nws:40.75,-73.99'))).toBeFalsy();
    expect(await caches.default.match(entry('stale', 'weather:40.75,-73.99'))).toBeTruthy();
    match.mockClear();
    await lapse('nws:40.75,-73.99');
    upstream({ nws: { status: 503 } });
    expect((await (await call(NYC)).json()).alerts).toBeNull();
    expect(match.mock.calls.map(([req]) => req.url)).not.toContain(entry('stale', 'nws:40.75,-73.99').url);
  });

  it.each([
    ['the allowance spent', { status: 429 }],
    ['no network', { throw: true }],
    ['a 200 with no forecast in it', { error: true, reason: 'x' }],
    ['a forecast without a sunset', { ...FORECAST, daily: { ...FORECAST.daily, sunset: undefined } }],
    ['a forecast with nothing in it', { current: { temperature_2m: 40 }, hourly: { time: [], temperature_2m: [] }, daily: { time: [] } }],
  ])('serves the last good forecast marked stale under its own time on %s, with current warnings', async (_, forecast) => {
    upstream();
    const good = await (await call(NYC)).json();
    await lapse('weather:40.75,-73.99', 'nws:40.75,-73.99');
    upstream({ forecast, nws: { features: [] } });
    const res = await call(NYC);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ stale: true, updatedAt: good.updatedAt, alerts: { features: [] } });
    expect(body.forecast).toEqual(FORECAST);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('is a 502 with no last good forecast, and Open-Meteo is not asked again inside the backoff', async () => {
    const { calls } = upstream({ forecast: { status: 429 } });
    for (let i = 0; i < 3; i++) {
      const res = await call(NYC);
      expect(res.status).toBe(502);
      expect((await res.json()).error).toBe('upstream_failed');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(calls.filter((u) => u.includes('open-meteo'))).toHaveLength(1);
  });
});

// Refused for the day's allowance, asking every half minute keeps it refused.
describe('after a refusal', () => {
  it.each([
    ['/weather', 'forecast', 'weather:40.75,-73.99', OPEN_METEO_FAIL_BACKOFF_S],
    ['/weather', 'nws', 'nws:40.75,-73.99', 30],
    ['/air', 'air', 'air:40.75,-73.99', OPEN_METEO_FAIL_BACKOFF_S],
  ])('%s leaves %s alone for its own time', async (path, name, key, seconds) => {
    expect(OPEN_METEO_FAIL_BACKOFF_S).toBe(300);
    const { calls } = upstream({ [name]: { status: 429 } });
    const t0 = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(t0);
    const asked = async () => {
      calls.length = 0;
      await call(`${path}?lat=40.75&lon=-73.99`);
      return calls.length > 0;
    };
    await asked();
    expect((await caches.default.match(entry('fail', key))).headers.get('cache-control')).toBe(`max-age=${seconds}`);
    clock.mockReturnValue(t0 + (seconds - 1) * 1000);
    expect(await asked()).toBe(false);
    clock.mockReturnValue(t0 + (seconds + 1) * 1000);
    expect(await asked()).toBe(true);
  });
});

// A building of boards arriving before the first answer is written.
describe('boards asking all at once', () => {
  const crowd = async (path, over, ask = call) => {
    let open;
    const wait = new Promise((r) => { open = r; });
    const waiting = (b) => ({ ...b, wait });
    const { calls } = upstream(Object.fromEntries(Object.entries({ forecast: FORECAST, nws: NWS, air: AIR, sun: SUN, ...over }).map(([k, b]) => [k, waiting(b)])));
    const boards = Array.from({ length: 40 }, () => ask(path));
    await new Promise((r) => setTimeout(r, 200)); // all of them past the cache by now
    open();
    const answers = await Promise.all((await Promise.all(boards)).map(async (res) => ({ status: res.status, body: await res.json() })));
    return { calls, answers };
  };

  it('are one request to each upstream, and each gets the whole answer', async () => {
    const at = { lat: 40.75, lon: -73.99 };
    const weather = await crowd('/weather?lat=40.75&lon=-73.99');
    expect(weather.calls.sort()).toEqual([forecastUrl(at), alertsUrl(at)].sort());
    for (const { status, body } of weather.answers) {
      expect(status).toBe(200);
      expect(body.forecast.current).toEqual(FORECAST.current);
      expect(body.alerts.features).toHaveLength(2);
      expect(body.stale).toBe(false);
    }
    const air = await crowd('/air?lat=40.75&lon=-73.99');
    expect(air.calls.sort()).toEqual([airUrl(at), sunUrl(at)].sort());
    for (const { body } of air.answers) expect(body).toMatchObject({ air: { current: AIR.current }, sun: SUN });
  });

  // Through the runtime's own door, so that each is a request with a context of
  // its own, as in production: one that waits on another's work must still be able
  // to do its own (the cache write) and answer.
  it('also when each is a request of its own to the runtime', async () => {
    const { calls, answers } = await crowd('/air?lat=40.75&lon=-73.99', {}, (path) => SELF.fetch(`https://api.test${path}`));
    expect(calls).toHaveLength(2);
    for (const { status, body } of answers) {
      expect(status).toBe(200);
      expect(body).toMatchObject({ air: { current: AIR.current }, sun: SUN });
    }
  });

  it('and one refusal, not forty', async () => {
    const { calls, answers } = await crowd('/weather?lat=40.75&lon=-73.99', { forecast: { status: 429 } });
    expect(calls.filter((u) => u.includes('open-meteo'))).toHaveLength(1);
    for (const { status } of answers) expect(status).toBe(502);
  });
});

describe('/air', () => {
  const NYC = '/air?lat=40.75&lon=-73.99';

  it('answers both of the card\'s upstreams as they came, held half an hour', async () => {
    upstream();
    const res = await call(NYC);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ stale: false });
    expect(body.air).toEqual(AIR);
    expect(body.sun).toEqual(SUN);
    expect(maxAge(res)).toBe(AIR_TTL_S);
  });

  it.each([
    ['an error', { status: 429 }],
    ['no network', { throw: true }],
    ['a body without sun times', { error: true }],
    ['an empty list of them', { ...SUN, daily: { ...SUN.daily, sunrise: [] } }],
  ])('stands without the sun and UV half on %s, held for ten minutes', async (_, sun) => {
    upstream();
    await call(NYC); // a complete last-good copy
    await lapse('air:40.75,-73.99');
    upstream({ sun });
    const res = await call(NYC);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ sun: null, partial: true, stale: false });
    expect(body.air).toEqual(AIR);
    expect(AIR_PARTIAL_TTL_S).toBe(600);
    expect(maxAge(res)).toBe(AIR_PARTIAL_TTL_S);
    // The last good copy is still the complete one.
    await lapse('air:40.75,-73.99');
    upstream({ air: { throw: true } });
    expect(await (await call(NYC)).json()).toMatchObject({ stale: true, sun: SUN });
  });

  it.each([
    ['an error', { status: 429 }],
    ['no reading', { current: { us_aqi: null } }],
  ])('without the air quality is last-good marked stale, or a 502, on %s', async (_, air) => {
    upstream({ air });
    expect((await call(NYC)).status).toBe(502);
    await lapse('air:40.75,-73.99');
    upstream();
    const good = await (await call(NYC)).json();
    await lapse('air:40.75,-73.99');
    upstream({ air });
    const res = await call(NYC);
    expect(await res.json()).toMatchObject({ stale: true, updatedAt: good.updatedAt, air: AIR });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

// Counted together, fetches and Cache API calls, as Cloudflare counts them.
describe('what a request costs', () => {
  it.each([
    ['/weather?lat=40.75&lon=-73.99', {}, 9, 2],
    ['/weather?lat=40.75&lon=-73.99', { forecast: { status: 500 }, nws: { status: 500 } }, 10, 5],
    ['/weather?lat=51.5&lon=-0.12', {}, 5, 1],
    ['/air?lat=40.75&lon=-73.99', {}, 6, 1],
    ['/air?lat=40.75&lon=-73.99', { air: { status: 500 } }, 6, 3],
  ])('%s with %o: %i cold, %i after', async (path, over, cold, warm) => {
    const { calls } = upstream(over);
    const spies = ['match', 'put'].map((m) => vi.spyOn(caches.default, m));
    const spent = () => calls.length + spies.reduce((n, s) => n + s.mock.calls.length, 0);
    await call(path);
    expect(spent()).toBe(cold);
    await call(path);
    expect(spent() - cold).toBe(warm);
  });
});
