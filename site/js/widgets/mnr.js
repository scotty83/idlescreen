// Metro-North Grand Central departure board. The worker's /mnr/departures
// route builds the view-model (worker/src/rail.js) from the official MTA
// GTFS-RT feed, which the board no longer reads itself (see the LIRR card for
// why). Mirrors the LIRR Penn board: origin pinned to Grand Central, a required
// stops-at station, branch shown per train.

import { escapeHtml, fmtMin, fmtTime, setupPrompt } from '../util.js';
import { setCardNote } from '../card.js';
import { lineChip, metaLine } from '../lines.js';
import { WORKER_URL } from '../env.js';
import { bannerAlerts, renderAlertRows } from '../transit-alerts.js';
import { fitList } from '../capacity.js';
import { wireTrainExpand } from '../train-expand.js';
import { countFrom, openSec, liveDepartures, emptyLine, emptyText } from '../countdown.js';

// Title is just "Metro-North" — the card is GCT-only by design (context lives
// in settings copy) and the short title leaves the corner note room to breathe.
export const meta = {
  id: 'mnr', title: 'Metro-North', refreshMs: 60 * 1000,
  // Countdowns are derived at render (countdown.js); the runtime redraws the
  // last payload every minute to move them.
  tick: true,
  // The stops-at pick filters the fetch; the alerts toggle gates the digest.
  cacheInputs: (cfg) => ({ dest: cfg?.mnr?.dest ?? '', alerts: cfg?.mnr?.alerts !== false }),
  noun: 'departures',
  // The stops-at station as Settings lists it, once the first fetch has
  // loaded the list.
  settingLabel: (cfg) => stationsCache?.find((s) => s.id === cfg?.mnr?.dest)?.name ?? '',
};

// The mapping itself is pure and lives in rail-map.js, where the worker's
// /mnr/departures route runs it; re-exported so the tests keep reading it from
// the card.
export { MNR_GCT_STOP_ID as GCT_STOP_ID, MNR_ROUTE_NAMES as ROUTE_NAMES, mapMnr } from '../rail-map.js';

export function render(el, vm, _cfg, { nowMs = Date.now(), stale = Boolean(vm?.stale) } = {}) {
  if (vm.needsStation) {
    setCardNote(el, null);
    el.classList.remove('has-alerts');
    el.innerHTML = setupPrompt('mnr', 'pick a station', 'Metro-North');
    wireTrainExpand(el, { title: meta.title, rows: [] }); // clears any prior pill
    return;
  }
  const note = vm.destName ? `stops at ${vm.destName}` : '';
  setCardNote(el, note || null);
  const clock = countFrom(vm, nowMs);
  const alerts = bannerAlerts(vm, clock.nowSec, stale);
  el.classList.toggle('has-alerts', Boolean(alerts.length));
  const row = (d) => `<div class="train train--rail">
              <div class="train__min"><span>${fmtMin(d.min)}</span><small>min</small></div>
              <div class="train__info">
                <span class="train__dest">${escapeHtml(d.dest)}</span>
                <span class="train__line">${metaLine([{ html: lineChip(d.branch) }, { html: fmtTime(d.t), cls: 'train__time' }])}</span>
              </div>
            </div>`;
  // Minutes from each train's own time, departed trains left out (countdown.js).
  const rowsAt = (nowSec) => liveDepartures(vm.departures, { nowSec, stale }).map(row);
  const rows = rowsAt(clock.nowSec);
  // Banners are not pre-charged a row (see the lirr note): the measured fit
  // sheds what cannot fit, into the pill.
  fitList(el, {
    id: meta.id,
    items: rows,
    min: 1,
    draw: (n) => {
      el.innerHTML =
        renderAlertRows(alerts.map((a) => ({ ...a, routes: [] }))) +
        '<div class="trains">' +
        (rows.length ? rows.slice(0, n).join('') : emptyLine(stale)) +
        '</div>';
    },
  });
  wireTrainExpand(el, {
    title: meta.title, note, rows, alerts,
    openRows: () => rowsAt(openSec(clock)), empty: emptyText(stale),
  });
}

// The route's query for a setting (every parameter is required there).
const departuresUrl = ({ dest, alerts }) =>
  `${WORKER_URL}/mnr/departures?dest=${encodeURIComponent(dest)}&alerts=${alerts ? 1 : 0}`;

export async function fetchData(cfg, net) {
  // No station picked yet: skip every fetch and let the card prompt.
  if (!cfg.mnr.dest) return { departures: [], needsStation: true };
  // The station list first (one load, shared with the setting label, and
  // retried here when it failed at boot). A saved station the list does not
  // have, such as a code from an old layout, is one the route would refuse on
  // every poll, so it is asked for again instead. A list that could not be
  // loaded decides nothing: the route is the judge then.
  const stations = await loadStations(net);
  if (stations.length && !stations.some((s) => s.id === cfg.mnr.dest)) return { departures: [], needsStation: true };
  // The answer is the whole vm, destName and alerts included. A non-2xx (a 502
  // while the MTA feed cannot be had) throws, like any card's failed fetch, and
  // the runtime keeps the saved board up, dimmed.
  return net.fetchJSON(departuresUrl(cfg.mnr));
}

let stationsCache = null;
// The station list is what names the card's setting (meta.settingLabel).
export const settingReady = (net) => loadStations(net);
// One load at a time: the setting label and the first fetch both ask at boot,
// and the second waits on the first instead of sending its own request.
let stationsLoading = null;
async function loadStations(net) {
  if (stationsCache) return stationsCache;
  stationsLoading ??= net.fetchJSON('data/stations-mnr.json')
    .then((list) => { stationsCache = list; return list; })
    .catch(() => []) // the cache stays unset, so the next 60 s refresh retries
    .finally(() => { stationsLoading = null; });
  return stationsLoading;
}
