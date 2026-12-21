// Shared rendering for transit service-alert rows (subway, LIRR, Metro-North,
// NJ Transit and Amtrak cards).

import { escapeHtml } from './util.js';
import { rankAlerts } from './alert-rank.js';

// The digest is fleet-shared; relevance is per card. Keep an alert when it
// names a branch this card is showing (departure routeIds) or a station this
// rider touches (terminal + stops-at pick), or when it's untargeted
// (systemwide). OR, not AND: a branch-tagged delay about an intermediate
// station still affects the rider's train. An empty board skips the filter —
// a suspension notice is exactly what explains the missing trains. Cap of 2
// applies after filtering and ranking (alert-rank.js), so irrelevant rows never
// spend a banner slot and the two kept are the most serious of the relevant
// ones; the ranking changes only which relevant alerts are shown, never which
// are relevant.
export function cardAlerts(alerts, departures, stopIds) {
  const all = alerts ?? [];
  if (!departures?.length) return rankAlerts(all).slice(0, 2);
  const routes = new Set(departures.map((d) => d.routeId).filter(Boolean));
  const stops = new Set(stopIds);
  return rankAlerts(all
    .filter((a) => {
      const rs = a.routes ?? [];
      const ss = a.stops ?? [];
      if (!rs.length && !ss.length) return true;
      // Station-local notices (elevator out, access restricted — the digest's
      // Mercury-derived kind) follow their STATION: a branch tag alone showed
      // a Poughkeepsie rider Riverdale's stair closure. Service alerts keep
      // the branch match, so a line-wide delay tagged with its incident
      // station still reaches every rider on the line.
      if (a.kind === 'station') return ss.some((s) => stops.has(s));
      return rs.some((r) => routes.has(r)) || ss.some((s) => stops.has(s));
    }))
    .slice(0, 2);
}

// The alerts that have not ended. An MTA digest row may carry `until` (epoch
// seconds), the end of the period that was active when the worker made the
// digest. The digest is cached, and a board keeps it up to half an hour, so an
// alert can reach a card, or sit on one, after it ended; it comes off at its
// own end time. A row without `until` has no end in sight (or comes from a
// worker older than the field) and stays. When nothing has ended the list is
// handed back as it came.
export function liveAlerts(alerts, nowSec) {
  const list = alerts ?? [];
  const ended = (a) => Number.isFinite(a?.until) && a.until < nowSec;
  return list.some(ended) ? list.filter((a) => !ended(a)) : list;
}

// How old a worker-served stale alerts digest may be and still go on a card.
// The fallback can be a day old, and a resolved delay sitting above live
// trains reads as current; a short outage of the alerts feed is not worth
// clearing a banner that is very likely still true.
export const STALE_ALERTS_MAX_S = 30 * 60;

// The alerts in an /alerts/<system> digest that are still worth showing. A
// fresh digest's are; a stale one's only while its updatedAt is under
// STALE_ALERTS_MAX_S old, and never when it has no updatedAt to judge by. The
// card itself is not marked stale for this: its trains come from a different
// feed and are as current as they are. Either way an alert past its own end
// time is left out (liveAlerts).
export function currentAlerts(digest, nowSec = Math.floor(Date.now() / 1000)) {
  if (!digest?.stale) return liveAlerts(digest?.alerts, nowSec);
  const at = digest.updatedAt;
  return Number.isFinite(at) && nowSec - at <= STALE_ALERTS_MAX_S ? liveAlerts(digest.alerts, nowSec) : [];
}

// The banners a rail card may draw now. currentAlerts judged the digest when it
// was fetched, but a card is redrawn every minute, and restored at boot, from a
// payload whose next fetch may never come, so the same half hour is asked again
// at each draw, of the digest's own time (vm.alertsAt). A payload without one is
// the demo's, or a cache saved before this field: old data (`stale`) shows no
// banner nobody can date. An alert whose own end time has passed since the
// fetch comes off at the draw after it (liveAlerts).
export function bannerAlerts(vm, nowSec, stale = false) {
  const alerts = liveAlerts(vm?.alerts, nowSec);
  if (!Number.isFinite(vm?.alertsAt)) return stale ? [] : alerts;
  return nowSec - vm.alertsAt > STALE_ALERTS_MAX_S ? [] : alerts;
}

// ---------- route tokens inside alert prose ----------

// The MTA writes its alerts with bracketed route tokens mid-sentence: "In
// Manhattan, no [1] between 14 St and South Ferry". The worker strips the
// LEADING run of them (the routes array carries that), but the ones inside the
// sentence are part of the sentence, and a bracketed numeral is not a signal at
// six feet. Swap them for the bullet the line already wears everywhere else on
// the board — the same substitution the card row and the expanded status board
// both need, which is why it lives here rather than in either of them.
//
// Escape FIRST and substitute after: the brackets survive escaping, so the
// tokens are still there to find, and nothing the feed writes can reach the DOM
// as markup. Only ids the bullet palette actually knows are swapped; anything
// else (a system tag, a stray bracket) is left exactly as written, which is the
// raw text we print today.
const ROUTE_TOKEN = /\[([A-Z0-9]{1,3})\]/g;
// Feed ids that ride another line's bullet: express variants and the shuttles
// (subway.js LINE_ALIASES, read from the other side).
const BULLET_ALIAS = { '6X': '6', '7X': '7', FX: 'F', GS: 'S', FS: 'S', H: 'S', SIR: 'SI' };
const BULLET_ROUTES = new Set([
  '1', '2', '3', '4', '5', '6', '7', 'A', 'C', 'E', 'B', 'D', 'F', 'M',
  'G', 'J', 'Z', 'L', 'N', 'Q', 'R', 'W', 'S', 'SI',
]);

export function routeBullets(text) {
  return escapeHtml(String(text ?? '')).replace(ROUTE_TOKEN, (raw, id) => {
    const route = BULLET_ALIAS[id] ?? id;
    return BULLET_ROUTES.has(route)
      ? `<span class="bullet bullet--${route} bullet--inline">${route}</span>`
      : raw;
  });
}

export function renderAlertRows(alerts) {
  if (!alerts?.length) return '';
  return alerts
    .slice(0, 2)
    .map(
      (a) => `<div class="talert">
        <span class="talert__icon" aria-hidden="true">⚠</span>
        ${a.routes?.length ? a.routes.slice(0, 4).map((r) => `<span class="bullet bullet--${escapeHtml(r)} bullet--sm">${escapeHtml(r)}</span>`).join('') : ''}
        <span class="talert__text">${escapeHtml(a.header)}</span>
      </div>`,
    )
    .join('');
}
