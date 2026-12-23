// The upstream half of the /weather and /air routes: Open-Meteo's forecast and
// air quality, and the US Weather Service's active warnings, asked once per
// location per colo and shared by every board there.
//
// Why: Open-Meteo's free allowance is 10,000 weighted calls a day per network
// address, and a board asking for itself spends about 340. A building with 150
// boards behind one address would need five times the allowance; through these
// routes it needs one location's worth (see the TTLs).
//
// The answers are the upstream JSON, not a view-model: the cards map it
// (mapWeather, mapAqi), because a board that cannot reach the worker makes the
// same requests itself (site/js/worker-first.js) and both must draw the same
// card. The requests are shared with the board for the same reason
// (site/js/weather-sources.js). The routes, their caching and the assembled
// /weather answer are in index.js.

import {
  forecastUrl, alertsUrl, alertsPoint, airUrl, sunUrl, slimAlerts, forecastDrawable, hasSunTimes, NO_ALERTS,
} from '../../site/js/weather-sources.js';

// Open-Meteo's current conditions move every 15 minutes, so a copy held that
// long is at most one step behind. 96 forecasts a day at 2.0 weighted calls.
export const WEATHER_TTL_S = 900;
// Warnings are the part of the card that cannot wait: a board asking every ten
// minutes gets an answer at most this old, so it hears of one about as soon as
// it did asking for itself.
export const WARNINGS_TTL_S = 180;
// The card asks hourly.
export const AIR_TTL_S = 1800;
// Without its sun and UV half, an answer is held for less, but not the two
// minutes other partial answers are (cached() in index.js): each retry asks for
// the air quality again too, and a sun request refused because the allowance is
// spent would spend more of it.
export const AIR_PARTIAL_TTL_S = 600;

// How long a refusal from Open-Meteo is remembered. Its commonest cause is the
// allowance being used up, and asking again every half minute, the usual backoff,
// is 2,880 requests a day a location that keep it that way. Boards meanwhile
// have the last good copy, or ask for themselves. The warnings keep the usual
// half minute: the Weather Service has no such allowance, and they cannot wait.
export const OPEN_METEO_FAIL_BACKOFF_S = 300;

// Shorter than the time a board gives the worker before it goes direct (10 s
// for /weather, 6 s for /air, see the cards' fetchData), so a stalled upstream
// comes back as an answer, last-good or an error, and is remembered as a
// failure, instead of the board hanging up on a request still waiting.
const WEATHER_TIMEOUT_MS = 8000;
const AIR_TIMEOUT_MS = 5000;

// The warnings are asked for twice before they count as not to be had, so that
// one lost request neither reaches the boards as "unknown" nor counts against
// the health check. The second goes out a moment after the first fails, or beside
// it once it has been quiet for WARNINGS_AGAIN_MS: a lost request and a slow one
// look the same from here, and around the top of the hour the Weather Service is
// slow, 1 to 12 s where 0.3 is usual (2026-12-23), so the first is not hung up
// on. Both end at WARNINGS_TIMEOUT_MS, inside the eight seconds the forecast may
// take beside them.
export const WARNINGS_TIMEOUT_MS = 7500;
export const WARNINGS_AGAIN_MS = 3500;
const WARNINGS_RETRY_PAUSE_MS = 500;

// How long a request may wait on another's (shareInFlight): the longest either
// upstream half can take, and a little over.
export const WEATHER_WAIT_MS = WEATHER_TIMEOUT_MS + 500;
export const AIR_WAIT_MS = AIR_TIMEOUT_MS + 500;

// The Weather Service asks every client to say what it is and where to find it
// (https://www.weather.gov/documentation/services-web-api). The app and its
// public site, nothing about who runs it. A self-hoster should name their own.
export const NWS_UA = 'idlescreen/1.0 (https://idlescreen.io)';

// A coordinate as a number, or null. An empty value is not zero.
function coordinate(raw, max) {
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null;
}

// Two decimals is about a kilometre, finer than the forecast models' own grid,
// so boards in one building share an answer whatever their exact setting. The
// `+ 0` turns -0 into 0, which would otherwise be the same place spelled twice.
// Too coarse for the warnings, which keep the board's own point (alertsPoint).
const rounded = (n) => Math.round(n * 100) / 100 + 0;

// The query as two points, or { error } for the 400: `forecast`, which the air
// quality uses too, and `warnings`.
export function pointQuery(params) {
  const lat = coordinate(params.get('lat'), 90);
  if (lat === null) return { error: 'bad_lat' };
  const lon = coordinate(params.get('lon'), 180);
  if (lon === null) return { error: 'bad_lon' };
  return { forecast: { lat: rounded(lat), lon: rounded(lon) }, warnings: alertsPoint({ lat, lon }) };
}

async function getJson(name, url, timeoutMs) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${name} ${res.status}`);
  return res.json();
}

// A 200 without a forecast the card can draw is thrown like any failure, so it
// neither passes as weather nor replaces the last good copy.
export async function fetchForecast(point) {
  const forecast = await getJson('open-meteo', forecastUrl(point), WEATHER_TIMEOUT_MS);
  if (!forecastDrawable(forecast)) throw new Error('open-meteo: no forecast in the answer');
  return { forecast };
}

// The Weather Service's own word that it does not cover a point, which the US
// boxes (inUS) let through for Toronto, Montreal, Vancouver, Tijuana or Nassau:
// a 400 with this problem type and detail, as answered for each of them on
// 2026-12-21. Any other 400 is about the request, and says nothing about
// warnings.
async function outOfArea(res) {
  const problem = await res.json().catch(() => null);
  return /\/InvalidParameter$/.test(problem?.type) && /\bpoint\b.*\bout of bounds\b/.test(problem?.detail);
}

// Throws when the answer holds no list: only a list, empty or not, says which
// warnings are in force. `refused` marks a 4xx, which asking again would only
// repeat.
async function askWarnings(point, signal) {
  const res = await fetch(alertsUrl(point), {
    headers: { 'User-Agent': NWS_UA, Accept: 'application/geo+json' }, signal,
  });
  if (res.status === 400 && await outOfArea(res)) return NO_ALERTS;
  if (!res.ok) throw Object.assign(new Error(`nws ${res.status}`), { refused: res.status < 500 });
  const slim = slimAlerts(await res.json());
  if (!slim) throw new Error('nws: no features list in the answer');
  return slim;
}

export async function fetchWarnings(point) {
  const settled = new AbortController();
  const signal = AbortSignal.any([settled.signal, AbortSignal.timeout(WARNINGS_TIMEOUT_MS)]);
  const first = askWarnings(point, signal);
  let timer;
  const quiet = new Promise((r) => { timer = setTimeout(r, WARNINGS_AGAIN_MS, 'quiet'); });
  try {
    const early = await Promise.race([first.then(() => 'answered', (err) => err), quiet]);
    if (early === 'answered') return await first;
    if (early === 'quiet') return await Promise.any([first, askWarnings(point, signal)]);
    if (early?.refused) throw early;
    await new Promise((r) => setTimeout(r, WARNINGS_RETRY_PAUSE_MS));
    return await askWarnings(point, signal);
  } catch (err) {
    throw err instanceof AggregateError ? err.errors[0] : err; // Promise.any's, for the log
  } finally {
    clearTimeout(timer);
    settled.abort(); // whichever is still out
  }
}

// Air quality is the card's reason to exist, so without a reading this throws.
// The sun and UV half is not: without it `sun` is null, the card leaves those
// readings out, and `partial` has cached() hold the answer for ten minutes
// instead of thirty (AIR_PARTIAL_TTL_S) and keep it out of the last-good copy.
export async function fetchAir(point) {
  const [air, sun] = await Promise.all([
    getJson('open-meteo air', airUrl(point), AIR_TIMEOUT_MS),
    getJson('open-meteo sun', sunUrl(point), AIR_TIMEOUT_MS)
      .then((j) => (hasSunTimes(j) ? j : null))
      .catch(() => null),
  ]);
  if (!Number.isFinite(air?.current?.us_aqi)) throw new Error('open-meteo air: no us_aqi reading');
  return { air, sun, ...(!sun && { partial: true }) };
}
