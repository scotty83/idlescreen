// NYC Ferry departure board for one landing, from the Worker's digest: NYC
// Ferry's schedule joined with its live feed (worker/src/ferry.js), each trip
// carrying its route and headsign. The bundled data/ferry.json is only the
// landing list, for Settings and for naming the landing before the first
// digest arrives. A trip with no route draws no chip, and one with no headsign
// (a sailing that skips its last landing, or a digest from before the worker
// joined the schedule) goes by its last landing's name: labels degrade,
// correctness doesn't.

import { escapeHtml, fmtMin, fmtTime } from '../util.js';
import { setCardNote } from '../card.js';
import { WORKER_URL } from '../env.js';
import { fitList } from '../capacity.js';
import { wireTrainExpand } from '../train-expand.js';
import { metaLine } from '../lines.js';
import { countFrom, openSec, liveDepartures, emptyLine, emptyText } from '../countdown.js';

// The same map as FERRY_LANDING_MOVED in config.js, repeated on purpose: Pages
// propagates file by file, and importing an export that the previous config.js
// lacks would stop every board from booting mid-deploy, ferry card or not.
// test/config.test.js holds the two together.
export const LANDING_MOVED = Object.freeze({ 111: '65' });

export const meta = {
  id: 'ferry', title: 'NYC Ferry', refreshMs: 60 * 1000,
  // Countdowns are derived at render (countdown.js); the runtime redraws the
  // last payload every minute to move them.
  tick: true,
  // The landing is the one thing mapFerry selects on.
  cacheInputs: (cfg) => ({ landing: cfg?.ferry?.landing ?? '' }),
  noun: 'departures',
  // The landing as Settings lists it, once the first fetch has loaded the
  // static stops.
  settingLabel: (cfg) => {
    const ids = landingIds(cfg?.ferry?.landing);
    return dataCache?.stops?.find((s) => ids.has(s.id))?.name ?? '';
  },
};

// The ids one saved landing answers to: itself, and the id it had or has on
// the other side of a schedule change (see LANDING_MOVED),
// so a board saved on Governors Island's old id still finds its boats.
function landingIds(landing) {
  const ids = new Set([landing]);
  for (const [was, now] of Object.entries(LANDING_MOVED)) {
    if (landing === was || landing === now) { ids.add(was); ids.add(now); }
  }
  return ids;
}

export function mapFerry(digest, data, landing, nowSec) {
  // The digest's landing list is the schedule's own and comes first; the
  // bundled one covers a digest from before the worker sent names.
  const stopName = (id) => digest?.landings?.find?.((s) => s.id === id)?.name
    ?? data?.stops?.find((s) => s.id === id)?.name ?? '';
  const here = landingIds(landing);
  const departures = [];
  for (const trip of digest?.trips ?? []) {
    const stops = Array.isArray(trip?.stops) ? trip.stops : [];
    const idx = stops.findIndex((s) => here.has(s.stopId));
    if (idx === -1) continue;
    const t = stops[idx].t;
    if (!t || t <= nowSec) continue;
    const onward = stops.slice(idx + 1);
    if (!onward.length) continue; // terminating here: an arrival, not a departure
    const route = trip.route?.name ? { name: trip.route.name, color: trip.route.color } : null;
    departures.push({
      // The fetch-time reading. The card counts from `t` (countdown.js).
      min: Math.max(1, Math.round((t - nowSec) / 60)),
      t,
      // No headsign is the worker's way of saying not to trust one (a sailing
      // cut short goes by its real last landing), or an older digest's.
      dest: trip.headsign || stopName(onward[onward.length - 1].stopId) || 'Ferry',
      route,
    });
  }
  departures.sort((a, b) => a.t - b.t);
  const named = [...here].map(stopName).find(Boolean) ?? '';
  return { landing, landingName: stopName(landing) || named, departures: departures.slice(0, 12) };
}

export function render(el, vm, _cfg, { nowMs = Date.now(), stale = Boolean(vm?.stale) } = {}) {
  setCardNote(el, vm.landingName || null);
  const row = (d) => {
    const chip = d.route && /^[0-9A-Fa-f]{6}$/.test(d.route.color)
      ? `<i class="ferryroute" style="background:#${d.route.color}"></i>`
      : '';
    return `<div class="train">
            <div class="train__min"><span>${fmtMin(d.min)}</span><small>min</small></div>
            <div class="train__info">
              <span class="train__dest">${chip}${escapeHtml(d.dest)}</span>
              <span class="train__line">${metaLine([{ html: d.route ? escapeHtml(d.route.name) : '' }, { html: fmtTime(d.t), cls: 'train__time' }])}</span>
            </div>
          </div>`;
  };
  // Minutes from each sailing's own time, departed ones left out (countdown.js).
  const clock = countFrom(vm, nowMs);
  const rowsAt = (nowSec) => liveDepartures(vm.departures, { nowSec, stale }).map(row);
  const rows = rowsAt(clock.nowSec);
  // No alert banners here, but the same contract as the rail boards: the
  // estimate slices, and fitTrainRows sheds what the browser cannot hold.
  fitList(el, {
    id: meta.id,
    items: rows,
    fallback: 4,
    draw: (n) => {
      el.innerHTML = '<div class="trains">' + (rows.length
        ? rows.slice(0, n).join('')
        : emptyLine(stale)) + '</div>';
    },
  });
  wireTrainExpand(el, {
    title: meta.title, note: vm.landingName || '', rows,
    openRows: () => rowsAt(openSec(clock)), empty: emptyText(stale),
  });
}

let dataCache = null;
// The landing list is what names the card's setting (meta.settingLabel).
export const settingReady = (net) => ferryData(net);
async function ferryData(net) {
  if (!dataCache) {
    try {
      dataCache = await net.fetchJSON('data/ferry.json');
    } catch {
      dataCache = null;
    }
  }
  return dataCache;
}

export async function fetchData(cfg, net) {
  const [digest, data] = await Promise.all([
    net.fetchJSON(`${WORKER_URL}/ferry/departures`),
    ferryData(net),
  ]);
  const vm = mapFerry(digest, data, cfg.ferry.landing, Math.floor(Date.now() / 1000));
  vm.stale = Boolean(digest.stale);
  vm.updatedAt = digest.updatedAt;
  return vm;
}
