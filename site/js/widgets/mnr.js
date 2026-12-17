// Metro-North Grand Central departure board from the official MTA GTFS-RT
// feed (browser-direct, keyless). Mirrors the LIRR Penn board: origin pinned
// to Grand Central, optional destination filter, branch shown per train.

import { decodeGtfsRt, departureCalls } from '../gtfs.js';
import { escapeHtml, fmtMin, fmtTime, setupPrompt } from '../util.js';
import { setCardNote } from '../card.js';
import { lineChip, metaLine } from '../lines.js';
import { WORKER_URL } from '../env.js';
import { bannerAlerts, cardAlerts, currentAlerts, renderAlertRows } from '../transit-alerts.js';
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

export const GCT_STOP_ID = '1'; // MNR static GTFS stop id for Grand Central

// MNR static GTFS route_id -> line name.
export const ROUTE_NAMES = {
  1: 'Hudson',
  2: 'Harlem',
  3: 'New Haven',
  4: 'New Canaan',
  5: 'Danbury',
  6: 'Waterbury',
  7: 'Port Jervis',
  8: 'Pascack Valley',
};

export function mapMnr(decoded, cfgMnr, nowSec, stationNames = {}) {
  const departures = [];
  for (const trip of decoded.trips) {
    const idx = trip.stops.findIndex((s) => s.stopId === GCT_STOP_ID);
    // No row for a cancelled train, one skipping GCT or the stops-at station,
    // or one terminating at GCT; the destination shown is the last stop the
    // train still calls at (gtfs.js departureCalls).
    const onward = departureCalls(trip, idx, cfgMnr.dest)?.onward;
    if (!onward) continue;
    const t = trip.stops[idx].departure ?? trip.stops[idx].arrival;
    if (!t || t <= nowSec) continue;
    const destId = onward[onward.length - 1].stopId;
    departures.push({
      t,
      // The fetch-time reading. The card counts from `t` (countdown.js).
      min: Math.max(1, Math.round((t - nowSec) / 60)),
      dest: stationNames[destId] ?? destId,
      destId,
      branch: ROUTE_NAMES[trip.routeId] ?? '',
      routeId: trip.routeId || null,
      track: null, // MNR GTFS-RT carries no track assignments we decode
    });
  }
  departures.sort((a, b) => a.t - b.t);
  return { departures: departures.slice(0, 12) };
}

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

const FEED_URL = 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/mnr%2Fgtfs-mnr';

export async function fetchData(cfg, net) {
  // No station picked yet: skip every fetch and let the card prompt.
  if (!cfg.mnr.dest) return { departures: [], needsStation: true };
  const decoded = decodeGtfsRt(await net.fetchBuffer(FEED_URL));
  const names = await stationNames(net);
  const nowSec = Math.floor(Date.now() / 1000);
  const vm = mapMnr(decoded, cfg.mnr, nowSec, names);
  vm.destName = (cfg.mnr.dest && names[cfg.mnr.dest]) || null;
  // Mirror lirr: a 200 can carry a wedged feed (all-past departures) — mark
  // it stale so the card dims and stamps its real age instead of lying.
  if (decoded.timestamp && nowSec - decoded.timestamp > 15 * 60) {
    vm.stale = true;
    vm.updatedAt = decoded.timestamp;
  }
  if (cfg.mnr.alerts) {
    try {
      const digest = await net.fetchJSON(`${WORKER_URL}/alerts/mnr`);
      // A stale digest past half an hour shows no banner (currentAlerts).
      vm.alertsAt = digest.updatedAt;
      vm.alerts = cardAlerts(currentAlerts(digest, nowSec), vm.departures, [GCT_STOP_ID, cfg.mnr.dest].filter(Boolean));
    } catch {
      vm.alerts = [];
    }
  }
  return vm;
}

let stationsCache = null;
// The station list is what names the card's setting (meta.settingLabel).
export const settingReady = (net) => stationNames(net);
async function stationNames(net) {
  if (!stationsCache) {
    try {
      stationsCache = await net.fetchJSON('data/stations-mnr.json');
    } catch {
      return {}; // leave the cache unset so the next 60 s refresh retries
    }
  }
  return Object.fromEntries(stationsCache.map((s) => [s.id, s.name]));
}
