// LIRR departure board from the official MTA GTFS-Realtime feed
// (browser-direct), optionally enriched with track assignments from the
// unofficial TrainTime backend (enhancement-only: failures leave track null).
// cfg.lirr.origin picks the terminal — Penn Station, Grand Central Madison, or
// both (rows carry an origin tag when both). cfg.lirr.dest is REQUIRED: the
// card prompts for a station until one is picked (no all-trains mode).

import { decodeGtfsRt } from '../gtfs.js';
import { escapeHtml, fmtMin, fmtTime, setupPrompt } from '../util.js';
import { setCardNote } from '../card.js';
import { lineChip, metaLine } from '../lines.js';
import { WORKER_URL } from '../env.js';
import { bannerAlerts, renderAlertRows } from '../transit-alerts.js';
import {
  LIRR_ORIGINS as ORIGINS, activeOrigins, LIRR_FEED_URL, TRAINTIME_BASE, TRAINTIME_HEADERS,
  trainTimeArrivals, lirrBoard, lirrAlertStops, addAlerts,
} from '../rail-map.js';
import { fitList } from '../capacity.js';
import { wireTrainExpand } from '../train-expand.js';
import { countFrom, openSec, liveDepartures, emptyLine, emptyText } from '../countdown.js';

// Title is just "LIRR" — terminal context lives in settings copy and the
// short title leaves the corner note room to breathe.
export const meta = {
  id: 'lirr', title: 'LIRR', refreshMs: 60 * 1000,
  // Countdowns are derived at render (countdown.js), so the runtime redraws the
  // last payload every minute to move them and retire departed trains.
  tick: true,
  // Terminal and stops-at pick decide which trains are fetched; the alerts
  // toggle decides whether the digest is fetched at all.
  cacheInputs: (cfg) => ({ origin: cfg?.lirr?.origin ?? 'penn', dest: cfg?.lirr?.dest ?? '', alerts: cfg?.lirr?.alerts !== false }),
  noun: 'departures',
  // The stops-at station, named as Settings lists it. The list loads with the
  // first fetch, so before then there is nothing to name.
  settingLabel: (cfg) => stationsCache?.find((s) => s.id === cfg?.lirr?.dest)?.name ?? '',
};

// The mapping itself is pure and lives in rail-map.js, which the worker's
// /lirr/departures route shares; re-exported so the tests and other importers
// keep reading it from the card.
export {
  LIRR_ORIGINS as ORIGINS, activeOrigins, LIRR_ROUTE_NAMES as ROUTE_NAMES, trainNumFromTripId, mapLirr,
  extendDepartures, TT_BRANCH_NAMES, mapTrainTime,
} from '../rail-map.js';
export const PENN_STOP_ID = ORIGINS.penn.stopId;

export function render(el, vm, cfg, { nowMs = Date.now(), stale = Boolean(vm?.stale) } = {}) {
  if (vm.needsStation) {
    setCardNote(el, null);
    el.classList.remove('has-alerts');
    el.innerHTML = setupPrompt('lirr', 'pick a station', 'LIRR');
    wireTrainExpand(el, { title: meta.title, rows: [] }); // clears any prior pill
    return;
  }
  const note = [vm.destName ? `stops at ${vm.destName}` : null, vm.viaTraintime ? 'via TrainTime' : null]
    .filter(Boolean).join(' · ');
  setCardNote(el, note || null);
  const clock = countFrom(vm, nowMs);
  const alerts = bannerAlerts(vm, clock.nowSec, stale);
  el.classList.toggle('has-alerts', Boolean(alerts.length));
  // Rows disambiguate their terminal only when both are on the board.
  const tagged = cfg?.lirr?.origin === 'both';
  const row = (d) => `<div class="train train--rail">
            <div class="train__min"><span>${fmtMin(d.min)}</span><small>min</small></div>
            <div class="train__info">
              <span class="train__dest">${escapeHtml(d.dest)}</span>
              <span class="train__line">${metaLine([
                { html: tagged && d.origin ? escapeHtml(ORIGINS[d.origin]?.label ?? '') : '' },
                { html: lineChip(d.branch) },
                { html: fmtTime(d.t), cls: 'train__time' },
              ])}</span>
            </div>
            ${d.track ? `<span class="train__track">Track ${escapeHtml(d.track)}</span>` : ''}
          </div>`;
  // Minutes from each train's own time, departed trains left out (countdown.js).
  const rowsAt = (nowSec) => liveDepartures(vm.departures, { nowSec, stale }).map(row);
  const rows = rowsAt(clock.nowSec);
  // Banners are not pre-charged a row: a 72px banner charged as a 61px row
  // under-filled the card for years (backlog 23b). The full promise renders
  // and fitTrainRows sheds what measurement says cannot fit, into the pill.
  fitList(el, {
    id: meta.id,
    items: rows,
    min: 1,
    draw: (n) => {
      el.innerHTML = renderAlertRows(alerts.map((a) => ({ ...a, routes: [] }))) + '<div class="trains">' + (rows.length
        ? rows.slice(0, n).join('')
        : emptyLine(stale)) + '</div>';
    },
  });
  wireTrainExpand(el, {
    title: meta.title, note, rows, alerts,
    openRows: () => rowsAt(openSec(clock)), empty: emptyText(stale),
  });
}

export async function fetchData(cfg, net) {
  // No station picked yet: skip every fetch and let the card prompt.
  if (!cfg.lirr.dest) return { departures: [], needsStation: true };
  const decoded = decodeGtfsRt(await net.fetchBuffer(LIRR_FEED_URL));
  // TrainTime per active terminal (see lirrBoard for what each list is for).
  // A failed fetch is an empty list: tracks stay null and there is no fallback.
  const perOrigin = await Promise.all(
    activeOrigins(cfg.lirr.origin).map(async (key) => ({
      key,
      arrivals: await net
        .fetchJSON(TRAINTIME_BASE + ORIGINS[key].tt, { headers: TRAINTIME_HEADERS })
        .then(trainTimeArrivals)
        .catch(() => []),
    })),
  );
  const stations = await loadStations(net);
  const nowSec = Math.floor(Date.now() / 1000);
  const vm = lirrBoard({ decoded, perOrigin, stations, cfg: cfg.lirr, nowSec });
  if (cfg.lirr.alerts) {
    try {
      addAlerts(vm, await net.fetchJSON(`${WORKER_URL}/alerts/lirr`), lirrAlertStops(cfg.lirr), nowSec);
    } catch {
      vm.alerts = [];
    }
  }
  return vm;
}

let stationsCache = null;
// The station list is what names the card's setting (meta.settingLabel).
export const settingReady = (net) => loadStations(net);
async function loadStations(net) {
  if (!stationsCache) {
    try {
      stationsCache = await net.fetchJSON('data/stations-lirr.json');
    } catch {
      return []; // leave the cache unset so the next 60 s refresh retries
    }
  }
  return stationsCache;
}
