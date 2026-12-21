// Amtrak departures from Moynihan / New York Penn (NYP) via the worker's
// /amtrak/departures digest (keyless Amtraker proxy). LIRR-shaped board: the
// origin is pinned to NYP, and cfg.amtrak.dest optionally filters to trains that
// stop at the chosen station — matched client-side against each departure's
// downstream stops, showing the arrival time there; unfiltered rows show the
// train's terminus.
import { escapeHtml, fmtMin, fmtTime, fmtAsOf, setupPrompt } from '../util.js';
import { setCardNote } from '../card.js';
import { WORKER_URL } from '../env.js';
import { bannerAlerts, renderAlertRows } from '../transit-alerts.js';
import { fitList } from '../capacity.js';
import { wireTrainExpand } from '../train-expand.js';
import { metaLine } from '../lines.js';
import { countFrom, openSec, liveDepartures, emptyLine, emptyText } from '../countdown.js';

export const meta = {
  id: 'amtrak', title: 'Amtrak', refreshMs: 60 * 1000,
  // Countdowns are derived at render (countdown.js); the runtime redraws the
  // last payload every minute to move them.
  tick: true,
  // The destination gates the fetch and names the payload (destName); the
  // stops-at filter and the alerts toggle both run at render, over the same
  // NYP board, so they stay out.
  cacheInputs: (cfg) => ({ dest: cfg?.amtrak?.dest ?? '' }),
  noun: 'departures',
  // The destination as Settings lists it, once the first fetch has loaded the
  // station list.
  settingLabel: (cfg) => stationsCache?.find((s) => s.id === cfg?.amtrak?.dest)?.name ?? '',
};

// The most trains the board lists, card and tap view alike. The worker sends
// every upcoming NYP departure; the cap is taken here, after the stops-at
// filter and after departed trains are dropped, so a destination served only
// by later trains still fills the board (capped first, upstream, it got only
// whatever stopped there among the first 25 of all trains).
// It is what the tap view can show: two columns of ten rows fill the
// full-screen body, and an eleventh would be clipped, top and bottom.
export const MAX_ROWS = 20;

const statusClass = (s) => (/cancel/i.test(s) ? 'is-bad' : /(late|delay)/i.test(s) ? 'is-warn' : '');
// "On time" is the one status that is not news. Narrow cards drop it (main.css
// .card--amtrak.t-narrow .train__ontime), so a 3-wide row reads
// "Northeast Regional 171" and only a late or cancelled train spends the room.
export const isOnTime = (s) => /^\s*on[\s-]*time\s*$/i.test(s ?? '');

// The status a row shows. Upstream's own word wins when it has one, but
// Amtraker's depCmnt has come back blank for every train (2026-12), so a
// train whose departure estimate runs 5 minutes or more past its schedule
// reads "N min late", the digest's own t and sch measured here. Under 5
// minutes, or with no schedule to measure from, the row says nothing: a blank
// is not evidence of "On time".
const LATE_AFTER_S = 5 * 60;
export function rowStatus(d) {
  if (d.status) return d.status;
  if (!Number.isFinite(d.t) || !Number.isFinite(d.sch)) return '';
  const late = d.t - d.sch;
  return late >= LATE_AFTER_S ? `${Math.floor(late / 60)} min late` : '';
}

export function render(el, vm, cfg, { nowMs = Date.now(), stale = Boolean(vm?.stale) } = {}) {
  // No destination picked yet (fetchData sets the flag): prompt instead of an
  // unfiltered board. Demo fixtures never carry the flag, so ?demo=1 and the
  // renderer tests still show rows.
  if (vm.needsStation) {
    setCardNote(el, null);
    el.classList.remove('has-alerts');
    el.innerHTML = setupPrompt('amtrak', 'pick a destination', 'Amtrak');
    wireTrainExpand(el, { title: meta.title, rows: [] }); // clears any prior pill
    return;
  }
  const dest = cfg?.amtrak?.dest || '';
  const showAlerts = cfg?.amtrak?.alerts !== false;
  let deps = vm.departures ?? [];
  if (dest) {
    deps = deps
      .map((d) => {
        const s = (d.stops ?? []).find((x) => x[0] === dest);
        return s ? { ...d, arr: s[1] } : null;
      })
      .filter(Boolean);
  }
  // "as of" is a clock reading (honors cfg.clock24); the arrival/departure times
  // in the rows below stay on fmtTime (schedule times, always 12h).
  setCardNote(el, dest && vm.destName ? `to ${vm.destName}` : (vm.updatedAt ? `as of ${fmtAsOf(vm.updatedAt, cfg?.clock24, vm.demoNowMs)}` : null));

  const clock = countFrom(vm, nowMs);
  // An advisory comes off once it is over half an hour old and nothing has
  // replaced it, the LIRR and Metro-North rule (bannerAlerts): a saved payload
  // restored at boot, or a card whose fetch has failed for hours, otherwise
  // kept an old notice above the trains.
  const alerts = showAlerts ? bannerAlerts(vm, clock.nowSec, stale) : [];
  el.classList.toggle('has-alerts', Boolean(alerts.length));

  const row = (d) => {
    // d.min is counted at render from d.t (countdown.js), floored at 1 like
    // LIRR and Metro-North: a train still on the board reads "1 min", never
    // "0 min". (NJ Transit keeps its 0: a train past its scheduled minute is
    // still boarding there.)
    const primary = dest ? `Arrives ${fmtTime(d.arr)}` : escapeHtml(d.dest);
    // Same grammar as the other rail boards: the track is the right-column
    // chip, the status is the meta line's last token. Narrow cards shed the
    // clock time and an on-time status (main.css), since the route and number
    // already name the train and the big minutes say when; the tap view and
    // wider cards keep both.
    const status = rowStatus(d);
    const line = metaLine([
      { html: `${escapeHtml(d.route)} ${escapeHtml(d.num)}`.trim() },
      { html: fmtTime(d.t), cls: 'train__time' },
      {
        html: status ? `<span class="train__state ${statusClass(status)}">${escapeHtml(status)}</span>` : '',
        cls: isOnTime(status) ? 'train__ontime' : '',
      },
    ]);
    return `<div class="train train--rail">
      <div class="train__min"><span>${fmtMin(d.min)}</span><small>min</small></div>
      <div class="train__info">
        <span class="train__dest">${primary}</span>
        <span class="train__line">${line}</span>
      </div>
      ${d.platform ? `<span class="train__track">Track ${escapeHtml(d.platform)}</span>` : ''}
    </div>`;
  };

  // Departed trains left out, the rest counted from their own time.
  const rowsAt = (nowSec) => liveDepartures(deps, { nowSec, stale }).slice(0, MAX_ROWS).map(row);
  const rows = rowsAt(clock.nowSec);

  // Banners are not pre-charged a row (see the lirr note): the measured fit
  // sheds what cannot fit, into the pill. The estimate is the whole slice
  // here; wireTrainExpand's fitTrainRows does the measuring.
  fitList(el, {
    id: meta.id,
    items: rows,
    min: 1,
    draw: (n) => {
      el.innerHTML = renderAlertRows(alerts) + '<div class="trains">' +
        (rows.length ? rows.slice(0, n).join('') : emptyLine(stale)) + '</div>';
    },
  });
  const note = dest && vm.destName ? `to ${vm.destName}` : '';
  wireTrainExpand(el, {
    title: meta.title, note, rows, alerts,
    openRows: () => rowsAt(openSec(clock)), empty: emptyText(stale),
  });
}

let stationsCache = null;
// The station list is what names the card's setting (meta.settingLabel).
export const settingReady = (net) => stationNames(net);
async function stationNames(net) {
  if (!stationsCache) {
    try {
      stationsCache = await net.fetchJSON('data/stations-amtrak.json');
    } catch {
      return {}; // leave the cache unset so the next refresh retries
    }
  }
  return Object.fromEntries(stationsCache.map((s) => [s.id, s.name]));
}

export async function fetchData(cfg, net) {
  // No destination picked yet: skip the fetch and let the card prompt.
  const dest = cfg?.amtrak?.dest || '';
  if (!dest) return { departures: [], needsStation: true };
  const vm = await net.fetchJSON(`${WORKER_URL}/amtrak/departures`);
  vm.destName = (await stationNames(net))[dest] || null;
  // The advisories ride on the trains they were read from, so the digest's
  // own time dates them; a stale digest keeps the time it was fetched.
  if (Number.isFinite(vm.updatedAt)) vm.alertsAt = vm.updatedAt;
  return vm;
}
