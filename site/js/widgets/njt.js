// NJ Transit rail departures from New York Penn Station via the Cloudflare
// Worker (NJT's terms require their data be served from a non-NJT server; the
// Worker holds credentials and caches upstream responses). Penn-fixed like
// LIRR/Amtrak — the user filters to specific lines client-side (cfg.njt.lines,
// [] = all lines).

import { WORKER_URL } from '../env.js';
import { escapeHtml, fmtMin, fmtTime } from '../util.js';
import { setCardNote } from '../card.js';
import { bannerAlerts, renderAlertRows } from '../transit-alerts.js';
import { lineChip, metaLine } from '../lines.js';
import { fitList } from '../capacity.js';
import { wireTrainExpand } from '../train-expand.js';
import { countFrom, openSec, liveDepartures, emptyLine, emptyText } from '../countdown.js';

export const meta = {
  id: 'njt', title: 'NJ Transit', refreshMs: 2 * 60 * 1000,
  // Countdowns are derived at render (countdown.js); the runtime redraws the
  // last payload every minute to move them.
  tick: true,
  // The line filter runs inside fetchData (mapNjt), and the alerts toggle
  // decides whether the payload keeps its alerts, so both shape what is saved.
  cacheInputs: (cfg) => ({ lines: [...(cfg?.njt?.lines ?? [])], alerts: cfg?.njt?.alerts !== false }),
  noun: 'departures',
  // The board is pinned to Penn Station; the card's corner note says the same.
  settingLabel: () => 'Penn Station',
};

// NJT times are static schedule stamps, not live predictions — a train past
// its scheduled minute is still boardable if it hasn't departed. Keep it for a
// 15-min grace window when its status says so. Only while the data is fresh:
// an old status says nothing about the train now, so once the card is showing
// old data a past train leaves like any other (Sean, 2026-12-15).
export function boarding(t, nowSec) {
  const s = (t.status ?? '').toUpperCase();
  return Boolean(s) && !s.includes('DEPART') && !s.includes('CANCEL') && t.time > nowSec - 15 * 60;
}

export function render(el, vm, _cfg, { nowMs = Date.now(), stale = Boolean(vm?.stale) } = {}) {
  // Station context lives in the corner note like PATH/Ferry/Weather — not
  // baked into the title (card-consistency contract).
  setCardNote(el, 'Penn Station');
  const clock = countFrom(vm, nowMs);
  // An advisory comes off once it is over half an hour old and nothing has
  // replaced it, the LIRR and Metro-North rule (bannerAlerts): a saved payload
  // restored at boot, or a card whose fetch has failed for hours, otherwise
  // kept an old delay notice above the trains.
  const alerts = bannerAlerts(vm, clock.nowSec, stale);
  el.classList.toggle('has-alerts', Boolean(alerts.length));
  const row = (t) => `<div class="train train--rail">
            <div class="train__min"><span>${fmtMin(t.min)}</span><small>min</small></div>
            <div class="train__info">
              <span class="train__dest">${escapeHtml(t.dest)}</span>
              <span class="train__line">${metaLine([
                { html: lineChip(t.line) },
                { html: fmtTime(t.time), cls: 'train__time' },
                { html: escapeHtml(t.status) },
              ])}</span>
            </div>
            ${t.track ? `<span class="train__track">Track ${escapeHtml(t.track)}</span>` : ''}
          </div>`;
  // Minutes from each train's own time, floored at 0 (a held train is still
  // boarding), departed trains left out; the boarding grace holds only while
  // the data is fresh (countdown.js, boarding above).
  const rowsAt = (nowSec) => liveDepartures(vm.trains, {
    nowSec, stale, timeKey: 'time', floor: 0, keep: stale ? null : boarding,
  }).map(row);
  const rows = rowsAt(clock.nowSec);
  // Banners are not pre-charged a row (see the lirr note): the measured fit
  // sheds what cannot fit, into the pill.
  fitList(el, {
    id: meta.id,
    items: rows,
    min: 1,
    draw: (n) => {
      el.innerHTML = renderAlertRows(alerts) + '<div class="trains">' + (rows.length
        ? rows.slice(0, n).join('')
        : emptyLine(stale)) + '</div>';
    },
  });
  wireTrainExpand(el, {
    title: meta.title, note: 'Penn Station', rows, alerts,
    openRows: () => rowsAt(openSec(clock)), empty: emptyText(stale),
  });
}

// `lines` is the user's line filter ([] = all lines). It runs BEFORE the
// 12-train cap: Penn's next dozen departures can all be on busier lines, and a
// filter applied to an already-capped list would leave a board set to a less
// frequent line showing "No departures" while its trains sit further down.
export function mapNjt(payload, nowSec, showAlerts = true, lines = []) {
  if (!payload || payload.error || !Array.isArray(payload.trains)) {
    return { updatedAt: null, stale: true, trains: [], alerts: [] };
  }
  const want = new Set(lines.map((l) => l.toLowerCase().trim()));
  const trains = payload.trains
    .filter((t) => !want.size || want.has(String(t.line ?? '').toLowerCase().trim()))
    // A fetch is fresh by definition, so the boarding grace applies here.
    .filter((t) => Number.isFinite(t.time) && (t.time > nowSec || boarding(t, nowSec)))
    .slice(0, 12)
    .map((t) => ({
      time: t.time,
      // The fetch-time reading. The card counts from `time` (countdown.js).
      min: Math.max(0, Math.round((t.time - nowSec) / 60)),
      dest: String(t.dest ?? ''),
      line: String(t.line ?? ''),
      track: t.track ? String(t.track) : null,
      status: String(t.status ?? ''),
    }));
  const alerts = showAlerts
    ? (payload.alerts ?? []).filter((a) => typeof a?.header === 'string').slice(0, 2)
    : [];
  // No "as of" stamp (updatedAt null): getStationSchedule is NJ Transit's static
  // daily timetable, not live predictions, so a cache-time stamp would frame it
  // as fresh intraday data. Outage staleness still shows via .is-stale dimming.
  // The advisories carry their own time (alertsAt, stamped by the worker when
  // it read them), which is what the banner is aged by; the payload's updatedAt
  // is the timetable's and says nothing about them. A worker older than the
  // field sends none, and the banner is then undated (see bannerAlerts).
  return {
    updatedAt: null, stale: Boolean(payload.stale), trains, alerts,
    ...(Number.isFinite(payload.alertsAt) && { alertsAt: payload.alertsAt }),
  };
}

export async function fetchData(cfg, net) {
  const payload = await net.fetchJSON(`${WORKER_URL}/njt/departures`);
  // Client-side line filter (mirrors Amtrak's dest filter): [] = all lines.
  return mapNjt(payload, Math.floor(Date.now() / 1000), cfg.njt.alerts, cfg.njt.lines ?? []);
}
