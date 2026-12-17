// LIRR departure board from the official MTA GTFS-Realtime feed
// (browser-direct), optionally enriched with track assignments from the
// unofficial TrainTime backend (enhancement-only: failures leave track null).
// cfg.lirr.origin picks the terminal — Penn Station, Grand Central Madison, or
// both (rows carry an origin tag when both). cfg.lirr.dest is REQUIRED: the
// card prompts for a station until one is picked (no all-trains mode).

import { decodeGtfsRt, departureCalls } from '../gtfs.js';
import { escapeHtml, fmtMin, fmtTime, setupPrompt } from '../util.js';
import { setCardNote } from '../card.js';
import { lineChip, metaLine } from '../lines.js';
import { WORKER_URL } from '../env.js';
import { bannerAlerts, cardAlerts, currentAlerts, renderAlertRows } from '../transit-alerts.js';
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

// Terminals: LIRR static GTFS stop id + TrainTime station code + row tag.
export const ORIGINS = Object.freeze({
  penn: Object.freeze({ stopId: '237', tt: 'NYK', label: 'Penn' }),
  gct: Object.freeze({ stopId: '349', tt: 'GCT', label: 'GCT' }),
});
export const PENN_STOP_ID = ORIGINS.penn.stopId;
export const activeOrigins = (origin) => (origin === 'both' ? ['penn', 'gct'] : [origin === 'gct' ? 'gct' : 'penn']);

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

const FEED_URL = 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/lirr%2Fgtfs-lirr';
const TRAINTIME_BASE = 'https://backend-unified.mylirr.org/arrivals/';

// LIRR static GTFS route_id -> branch name.
export const ROUTE_NAMES = {
  1: 'Babylon',
  2: 'Hempstead',
  3: 'Oyster Bay',
  4: 'Ronkonkoma',
  5: 'Montauk',
  6: 'Long Beach',
  7: 'Far Rockaway',
  8: 'West Hempstead',
  9: 'Port Washington',
  10: 'Port Jefferson',
  11: 'Belmont Park',
  12: 'City Terminal',
};

// LIRR GTFS-RT trip ids look like "GO201_26_704" or "GO201_26_400_2931_METS";
// the third component is the train number TrainTime keys on.
export function trainNumFromTripId(tripId) {
  const parts = tripId.split('_');
  return parts.length >= 3 && parts[2] ? parts[2] : null;
}

export function mapLirr(decoded, trackJson, cfgLirr, nowSec, stationNames = {}) {
  const tracks = new Map();
  if (Array.isArray(trackJson)) {
    for (const arr of trackJson) {
      const num = arr?.train_num;
      // v3 arrivals carry `track` only once the MTA assigns it (act_track was
      // the pre-v3 name). sched_track is their internal plan, present hours
      // early and sometimes wrong (2026-07-30: sched 21, actual 18) — never
      // shown, matching when the official app posts a track.
      const track = arr?.track ?? arr?.act_track;
      if (num && track) tracks.set(String(num), String(track));
    }
  }
  const origins = activeOrigins(cfgLirr.origin);
  const departures = [];
  // Train numbers the feed's own verdicts took off the board (cancelled, or
  // skipping the terminal or the stops-at station): extendDepartures keeps
  // TrainTime from bringing them back.
  const cut = new Set();
  for (const trip of decoded.trips) {
    // A trip departs from at most one terminal (no LIRR run serves both Penn
    // and Grand Central), so the first active origin found wins.
    let origin = null;
    let idx = -1;
    for (const key of origins) {
      idx = trip.stops.findIndex((s) => s.stopId === ORIGINS[key].stopId);
      if (idx !== -1) { origin = key; break; }
    }
    const trainNum = trainNumFromTripId(trip.tripId);
    // Destination filter: any train that STOPS at the chosen station counts,
    // whatever branch it runs on; lines stay dynamic per departure row. A
    // stop the train skips does not count, and the destination shown is the
    // last stop it still calls at.
    const run = departureCalls(trip, idx, cfgLirr.dest);
    if (run?.cut && trainNum) cut.add(trainNum);
    if (!run?.onward) continue; // another terminal, terminating here, or cut
    const t = trip.stops[idx].departure ?? trip.stops[idx].arrival;
    if (!t || t <= nowSec) continue;
    const { onward } = run;
    const destId = onward[onward.length - 1].stopId;
    departures.push({
      t,
      // The fetch-time reading. The card counts from `t` (countdown.js).
      min: Math.max(1, Math.round((t - nowSec) / 60)),
      dest: stationNames[destId] ?? destId,
      destId,
      origin,
      branch: ROUTE_NAMES[trip.routeId] ?? '',
      routeId: trip.routeId || null,
      trainNum,
      track: (trainNum && tracks.get(trainNum)) || null,
    });
  }
  departures.sort((a, b) => a.t - b.t);
  return { departures: departures.slice(0, 12), cut };
}

// The official feed carries only a rolling ~2h window (probed 2026-07-30: the
// last Penn departure sat +108 min out while service ran past midnight), so a
// quiet evening card can honestly hold two trains. TrainTime's own board looks
// further ahead: its rows extend the realtime list, matched by train number so
// a train both sources know keeps its realtime row, capped at the same 12 the
// mappers promise.
export function extendDepartures(primary, extra, cap = 12) {
  const seen = new Set(primary.map((d) => d.trainNum).filter(Boolean));
  const merged = [...primary, ...extra.filter((d) => !(d.trainNum && seen.has(d.trainNum)))];
  merged.sort((a, b) => a.t - b.t);
  return merged.slice(0, cap);
}

// Branch name -> GTFS route_id, for alert relevance on TrainTime rows (their
// payload has no route ids, only branch codes).
const ROUTE_IDS = Object.fromEntries(Object.entries(ROUTE_NAMES).map(([id, name]) => [name, id]));

// TrainTime branch codes → display names (best-effort; the codes are
// unofficial and undocumented, so unknowns render as an empty branch, which
// the row template already tolerates). HH covers the Huntington/Port
// Jefferson service; CI is the City Terminal Zone.
export const TT_BRANCH_NAMES = Object.freeze({
  PW: 'Port Washington', BY: 'Babylon', RK: 'Ronkonkoma', LB: 'Long Beach',
  FR: 'Far Rockaway', WH: 'West Hempstead', HM: 'Hempstead', HE: 'Hempstead',
  OB: 'Oyster Bay', PJ: 'Port Jefferson', HH: 'Port Jefferson', MK: 'Montauk',
  MO: 'Montauk', BP: 'Belmont Park', CI: 'City Terminal',
});

// Fallback departure board straight from TrainTime, used when the official
// GTFS-RT feed is wedged (it served a 19h-old snapshot on 2026-07-18 while
// TrainTime stayed live). Eastbound rows at a terminal ARE the departures:
// `stops` carries the downstream station codes, so the stops-at filter works
// against the bundled stations' tt codes; tracks are native to the payload.
// `cut` (train numbers the realtime feed ruled out, see mapLirr) is applied
// here, before the 12-row cap, so a later train takes the place of one it drops.
export function mapTrainTime(perOrigin, cfgLirr, nowSec, stations = [], cut = new Set()) {
  const byTt = Object.fromEntries(stations.map((s) => [s.tt, s]));
  const destTt = cfgLirr.dest ? stations.find((s) => s.id === cfgLirr.dest)?.tt ?? null : null;
  if (cfgLirr.dest && !destTt) return { departures: [] }; // can't filter honestly
  const departures = [];
  for (const { key, arrivals } of perOrigin) {
    for (const a of arrivals) {
      if (a?.direction !== 'E') continue; // westbound rows are inbound runs
      if (!a.time || a.time <= nowSec) continue;
      if (a.status?.canceled || cut.has(String(a.train_num))) continue;
      const stops = Array.isArray(a.stops) ? a.stops : [];
      if (!stops.length) continue; // terminating here, not departing
      if (destTt && !stops.includes(destTt)) continue;
      const last = byTt[stops[stops.length - 1]];
      departures.push({
        t: a.time,
        // The fetch-time reading. The card counts from `t` (countdown.js).
        min: Math.max(1, Math.round((a.time - nowSec) / 60)),
        dest: last?.name ?? stops[stops.length - 1],
        destId: last?.id ?? '',
        origin: key,
        branch: TT_BRANCH_NAMES[a.branch] ?? '',
        routeId: ROUTE_IDS[TT_BRANCH_NAMES[a.branch]] ?? null,
        trainNum: a.train_num ? String(a.train_num) : null,
        track: a.track != null ? String(a.track) : null,
      });
    }
  }
  departures.sort((a, b) => a.t - b.t);
  return { departures: departures.slice(0, 12) };
}

export async function fetchData(cfg, net) {
  // No station picked yet: skip every fetch and let the card prompt.
  if (!cfg.lirr.dest) return { departures: [], needsStation: true };
  const decoded = decodeGtfsRt(await net.fetchBuffer(FEED_URL));
  // TrainTime per active terminal: track enrichment always, full fallback
  // board when the official feed is stale. v3 wraps the list
  // ({arrivals: [...]}); older shapes were a bare array. (The shipped
  // array-only check meant tracks silently never enriched.)
  const ttPerOrigin = await Promise.all(
    activeOrigins(cfg.lirr.origin).map(async (key) => ({
      key,
      arrivals: await net
        .fetchJSON(TRAINTIME_BASE + ORIGINS[key].tt, { headers: { 'Accept-Version': '3.0' } })
        .then((r) => (Array.isArray(r) ? r : Array.isArray(r?.arrivals) ? r.arrivals : []))
        .catch(() => []),
    })),
  );
  const trackJson = ttPerOrigin.flatMap((o) => o.arrivals);
  const stations = await loadStations(net);
  const names = Object.fromEntries(stations.map((s) => [s.id, s.name]));
  const nowSec = Math.floor(Date.now() / 1000);
  // `cut` feeds the TrainTime merge below and stays out of the vm, which is
  // what the runtime caches.
  const { cut, ...vm } = mapLirr(decoded, trackJson.length ? trackJson : null, cfg.lirr, nowSec, names);
  vm.destName = (cfg.lirr.dest && names[cfg.lirr.dest]) || null;
  // A 200 response can still carry a wedged feed (2026-07-18: the LIRR origin
  // served a 19h-old snapshot all day — every departure in the past, board
  // blank but looking fresh). Prefer a live TrainTime board over a dead one;
  // otherwise surface the wedge through the standard stale idiom.
  const wedged = Boolean(decoded.timestamp && nowSec - decoded.timestamp > 15 * 60);
  if (wedged) {
    const fallback = mapTrainTime(ttPerOrigin, cfg.lirr, nowSec, stations);
    if (fallback.departures.length) {
      vm.departures = fallback.departures;
      vm.viaTraintime = true;
    } else {
      vm.stale = true;
      vm.updatedAt = decoded.timestamp;
    }
  }
  // A healthy feed still ends at its window edge; TrainTime rows continue the
  // board past it. Skipped on the fallback path, which is already all-TrainTime.
  // The realtime feed's verdicts win over a TrainTime row that has not caught
  // up with them, except a wedged feed's, which are as old as it is.
  if (!vm.viaTraintime && vm.departures.length < 12) {
    const tt = mapTrainTime(ttPerOrigin, cfg.lirr, nowSec, stations, wedged ? undefined : cut);
    vm.departures = extendDepartures(vm.departures, tt.departures);
  }
  if (cfg.lirr.alerts) {
    try {
      const digest = await net.fetchJSON(`${WORKER_URL}/alerts/lirr`);
      const myStops = [...activeOrigins(cfg.lirr.origin).map((k) => ORIGINS[k].stopId), cfg.lirr.dest].filter(Boolean);
      // A stale digest past half an hour shows no banner (currentAlerts).
      vm.alertsAt = digest.updatedAt;
      vm.alerts = cardAlerts(currentAlerts(digest, nowSec), vm.departures, myStops);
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
