// The upstream requests behind the Weather and Air & Sky cards: Open-Meteo's
// forecast and air quality, and the US Weather Service's active warnings.
//
// The worker makes these for the whole fleet (worker/src/weather.js, the
// /weather and /air routes), and a board makes the same ones itself when the
// worker cannot answer (weather.js and aqi.js fetchData). They live here so
// there is one list of variables and units: an answer means the same thing
// whichever of the two asked, and the cards map both with the same code. This
// module is bundled into the worker, so it stays pure and imports nothing.

// ONE call, for the Weather card AND its full-screen view. Open-Meteo weights a
// request by its variable count (weight = variables / 10), so the nine fields
// the overlay adds take this from 1.1 to 2.0 weighted calls.
// Every unit is pinned to ONE canonical choice (°F, mph, inch) and converted
// at render per cfg.loc.units: see fmtTemp / fmtWind / fmtAmount in weather.js.
export const forecastUrl = ({ lat, lon }) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
  '&current=temperature_2m,apparent_temperature,weather_code,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
  '&hourly=temperature_2m,weather_code,precipitation_probability,precipitation' +
  '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,uv_index_max,precipitation_sum,wind_speed_10m_max' +
  '&forecast_days=7&timezone=auto&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch';

// Four decimals, about ten metres, is the most the Weather Service supports
// (https://weather-gov.github.io/api/general-faqs). A warning's area is a
// polygon a few streets can fall either side of, so a location is asked about as
// closely as that allows, by the worker and by a board asking for itself alike:
// anything coarser could answer for the other side of the line. The `+ 0` turns
// -0 into 0, which would otherwise be the same place spelled twice.
const fourPlaces = (n) => Math.round(n * 10000) / 10000 + 0;
export const alertsPoint = ({ lat, lon }) => ({ lat: fourPlaces(lat), lon: fourPlaces(lon) });
export function alertsUrl(loc) {
  const { lat, lon } = alertsPoint(loc);
  return `https://api.weather.gov/alerts/active?point=${lat},${lon}`;
}

export const airUrl = ({ lat, lon }) =>
  `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi&timezone=auto`;

// Air & Sky's own tiny forecast call, for sun times and UV: no dependency on
// the Weather card being on the board or having fetched first.
export const sunUrl = ({ lat, lon }) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=uv_index&daily=sunrise,sunset,uv_index_max&forecast_days=1&timezone=auto`;

// How many hours of the forecast the card and its full-screen view keep, and the
// index of the first: the first hour after the current observation.
export const HOURLY_KEPT = 24;
export const firstHour = ({ current, hourly }) => Math.max(hourly.time.findIndex((t) => t > current.time), 0);

// Can mapWeather (weather.js) draw this forecast? Everything it cannot do
// without: what it would throw on, and the temperatures, because a null one
// rounds to a confident 0 degrees. The rest of what it reads is optional there
// and draws a dash. One check for the worker before it keeps an answer, the
// health monitor, and the card, so none of them passes what another cannot use.
const isTime = (t) => typeof t === 'string';
export function forecastDrawable(json) {
  const { current, hourly, daily } = json ?? {};
  const covers = (list, times) => Array.isArray(list) && list.length >= times.length;
  const timed = (part) => Array.isArray(part?.time) && part.time.length > 0 && part.time.every(isTime);
  if (!isTime(current?.time) || !Number.isFinite(current.temperature_2m) || !Number.isFinite(current.apparent_temperature)) return false;
  if (!timed(hourly) || !['temperature_2m', 'weather_code'].every((k) => covers(hourly[k], hourly.time))) return false;
  if (!timed(daily) || !['temperature_2m_max', 'temperature_2m_min', 'weather_code', 'sunrise', 'sunset'].every((k) => covers(daily[k], daily.time))) return false;
  const from = firstHour(json);
  return [...hourly.temperature_2m.slice(from, from + HOURLY_KEPT), ...daily.temperature_2m_max, ...daily.temperature_2m_min].every(Number.isFinite);
}

// Does Air & Sky's sun and UV answer hold its sun times?
export const hasSunTimes = (json) => Array.isArray(json?.daily?.sunrise) && json.daily.sunrise.length > 0;

// Rough US bounding boxes (continental, Alaska, Hawaii). Gates the US-only
// NWS alerts call: a non-US point would 400 on every refresh otherwise. The
// boxes take in some of Canada, Mexico and the Bahamas, where the Weather
// Service says so and the worker takes its word (outOfArea in
// worker/src/weather.js).
export function inUS(lat, lon) {
  return (lat >= 24.5 && lat <= 49.5 && lon >= -125 && lon <= -66.9)
    || (lat >= 51 && lat <= 72 && lon >= -170 && lon <= -129)
    || (lat >= 18.5 && lat <= 22.5 && lon >= -160.5 && lon <= -154.5);
}

// The answer for a point the Weather Service does not cover: no warnings, which
// is known, and not the same as warnings nobody could fetch.
export const NO_ALERTS = Object.freeze({ features: Object.freeze([]) });

// A Weather Service answer cut down to what the card reads (pickAlerts in
// weather.js; a field read there must be listed here). Its zone lists, geometry
// and full text are most of the payload. No value is changed and no warning is
// dropped: which of them to show is the card's decision. Null when the answer
// holds no list, which says nothing about what is in force.
const ALERT_FIELDS = ['event', 'headline', 'severity', 'status', 'messageType', 'ends', 'expires'];
export function slimAlerts(json) {
  if (!Array.isArray(json?.features)) return null;
  return {
    features: json.features.map((f) => ({
      properties: Object.fromEntries(ALERT_FIELDS.filter((k) => f?.properties?.[k] !== undefined).map((k) => [k, f.properties[k]])),
    })),
  };
}
