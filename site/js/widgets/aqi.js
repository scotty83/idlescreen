// Air quality + sun/moon widget. AQI from Open-Meteo's air-quality API and
// UV, sunrise and sunset from its forecast, both through the worker's /air
// route; moon phase is computed locally.

import { escapeHtml } from '../util.js';
import { icon } from '../icons.js';
import { cardSize, sizeTier } from '../capacity.js';
import { timeLabel } from './weather.js';
import { WORKER_URL } from '../env.js';
import { workerFirst } from '../worker-first.js';
import { airUrl, sunUrl } from '../weather-sources.js';

export const meta = {
  id: 'aqi', title: 'Air & Sky', refreshMs: 60 * 60 * 1000,
  // The location is the fetch; the clock format of the sun times is render's.
  cacheInputs: (cfg) => ({ lat: cfg?.loc?.lat ?? null, lon: cfg?.loc?.lon ?? null }),
  noun: 'air quality',
  settingLabel: (cfg) => cfg?.loc?.label ?? '',
};

// Sunrise and sunset are clock readings, so they follow the board's 12/24-hour
// preference (cfg.clock24) through the same formatter as Weather's tap view.
const timeOnly = (iso, clock24) => (iso ? timeLabel(iso, clock24) : '—');

export function render(el, vm, cfg) {
  const clock24 = Boolean(cfg?.clock24);
  // Two labeled stat blocks side by side (AQI and UV), then the sun/moon
  // rows. Tall cards label each reading with a head ("AIR QUALITY"); shallow
  // cards can't afford head rows, so the label rides inline instead.
  const [, h] = cardSize(el, [2, 4]);
  const shallow = sizeTier(h) === 's';
  const stat = (band, head, value, label) => `
    <div class="sky__aqi sky__aqi--${band}">
      ${shallow ? '' : `<div class="sky__aqi-head">${head}</div>`}
      <div class="sky__aqi-reading">
        <span class="sky__aqi-value">${value}</span>
        <span class="sky__aqi-label">${label}</span>
      </div>
    </div>`;
  const aqiBand = vm.aqi <= 50 ? 'good' : vm.aqi <= 100 ? 'moderate' : 'bad';
  const uvBand = vm.uv <= 2 ? 'good' : vm.uv <= 7 ? 'moderate' : 'bad';
  el.innerHTML = `
    <div class="sky">
      <div class="sky__stats${vm.uv == null ? ' sky__stats--single' : ''}">
        ${stat(aqiBand, 'Air quality', vm.aqi, `${shallow ? 'AQI · ' : ''}${escapeHtml(vm.category)}`)}
        ${vm.uv != null ? stat(uvBand, 'UV index', vm.uv, `${shallow ? 'UV · ' : ''}${uvLabel(vm.uv)}`) : ''}
      </div>
      <div class="sky__row">${icon('sun', 'icon--sm')}<span>Sunrise ${timeOnly(vm.sunrise, clock24)}</span></div>
      <div class="sky__row">${icon('sun', 'icon--sm')}<span>Sunset ${timeOnly(vm.sunset, clock24)}</span></div>
      <div class="sky__row">${icon('moon', 'icon--sm')}<span>${escapeHtml(vm.moonPhase.name)}</span></div>
    </div>`;
}

// WHO UV index bands.
export function uvLabel(uv) {
  return uv <= 2 ? 'Low' : uv <= 5 ? 'Moderate' : uv <= 7 ? 'High' : uv <= 10 ? 'Very high' : 'Extreme';
}

const CATEGORIES = [
  [50, 'Good'],
  [100, 'Moderate'],
  [150, 'Sensitive groups'], // EPA shorthand — the full name overflows small cards
  [200, 'Unhealthy'],
  [300, 'Very Unhealthy'],
  [Infinity, 'Hazardous'],
];

export function aqiCategory(aqi) {
  for (const [max, name] of CATEGORIES) if (aqi <= max) return name;
  return 'Hazardous';
}

// Synodic month approximation anchored at the 2000-01-06 18:14 UTC new moon.
const SYNODIC_DAYS = 29.53058867;
const ANCHOR_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

const PHASE_NAMES = [
  'New Moon',
  'Waxing Crescent',
  'First Quarter',
  'Waxing Gibbous',
  'Full Moon',
  'Waning Gibbous',
  'Last Quarter',
  'Waning Crescent',
];

export function moonPhase(date) {
  const days = (date.getTime() - ANCHOR_NEW_MOON) / 86400000;
  const fraction = ((days / SYNODIC_DAYS) % 1 + 1) % 1;
  const index = Math.round(fraction * 8) % 8;
  return { name: PHASE_NAMES[index], fraction };
}

export function mapAqi(aqJson, sunJson, now) {
  // Open-Meteo returns us_aqi:null when it has no reading; Math.round(null) is
  // 0 ("Good") and Math.round(undefined) is NaN ("Hazardous") — both are
  // confidently-wrong dials. Throw so the stale cached reading keeps showing.
  const rawAqi = aqJson?.current?.us_aqi;
  if (!Number.isFinite(rawAqi)) throw new Error('aqi: no us_aqi reading');
  const aqi = Math.round(rawAqi);
  // CURRENT UV, not the daily max: the card is a "now" reading and the max
  // ran 3+ points hot against every consumer weather app until midday
  // (peak 8 shown at 9 AM while the sky said 5). Fall back to the daily max
  // only when the current reading is missing.
  const uvNow = sunJson?.current?.uv_index;
  const uvMax = sunJson?.daily?.uv_index_max?.[0];
  const uv = Number.isFinite(uvNow) ? uvNow : uvMax;
  return {
    aqi,
    category: aqiCategory(aqi),
    sunrise: sunJson?.daily?.sunrise?.[0] ?? null,
    sunset: sunJson?.daily?.sunset?.[0] ?? null,
    uv: Number.isFinite(uv) ? Math.round(uv) : null, // row omitted when absent
    moonPhase: moonPhase(now),
  };
}

// How long a refresh may take in all: the fifteen seconds its two requests,
// sent together, could always take. The worker gives its upstreams five
// (worker/src/weather.js), so six hears its answer even when they stall.
const BUDGET_MS = 15000;
const WORKER_MS = 6000;

// The card's view-model from the parts of an answer, whoever fetched them.
// `updatedAt` (epoch seconds) is when they left Open-Meteo, not when the worker
// passed them on. The moon is worked out here, from the board's own clock.
function toVm({ air, sun, updatedAt, stale }) {
  const vm = mapAqi(air, sun, new Date());
  vm.updatedAt = updatedAt;
  if (stale) vm.stale = true;
  return vm;
}

// The worker's /air first, which asks once per location for every board there;
// the board's own two requests when it cannot answer (worker-first.js).
export async function fetchData(cfg, net, { last = null, lastAt = null } = {}) {
  const { lat, lon } = cfg.loc;
  return workerFirst(net, {
    ask: `${WORKER_URL}/air?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
    toVm,
    workerMs: WORKER_MS,
    budgetMs: BUDGET_MS,
    last,
    lastAt,
    direct: async (_answer, timeoutMs) => {
      const opts = { timeoutMs: timeoutMs() };
      const [air, sun] = await Promise.all([
        net.fetchJSON(airUrl(cfg.loc), opts),
        // Sun times and UV only: the air quality stands without them.
        net.fetchJSON(sunUrl(cfg.loc), opts).catch(() => null),
      ]);
      return toVm({ air, sun, updatedAt: Math.floor(Date.now() / 1000) });
    },
  });
}
