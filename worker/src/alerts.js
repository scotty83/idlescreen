// MTA service-alert digestion. The raw camsys feeds are large (the subway one
// runs ~800 KB), so the Worker reduces them to compact rows and the whole
// fleet shares one cached digest.

import { htmlToText } from './htmltext.js';
import { rankAlerts } from '../../site/js/alert-rank.js';

// How many alerts one system's digest keeps. A meltdown morning carries more
// than the old 30, and what the cap cut was whatever the feed listed last,
// which could be a suspension. The digest is ranked first (alert-rank.js, the
// order the cards use), so what a cap drops is the least serious: station
// notices before any service news.
export const MAX_ALERTS = 60;

const FEEDS = {
  subway: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fsubway-alerts.json',
  lirr: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Flirr-alerts.json',
  mnr: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fmnr-alerts.json',
};

// When the alert stops being true, as far as the digest can say: the end of
// the period that is active now, or undefined when nothing ends it (no periods
// at all, or an active one with no end). The digest is cached and a board keeps
// it for up to half an hour, so without this an alert that ended at 9:00 went
// on reading as current until the next fetch replaced it. Overlapping active
// periods take the latest end. Returns null when no period is active now.
function activeUntil(periods, nowSec) {
  if (periods.length === 0) return undefined;
  let until = null;
  for (const p of periods) {
    if ((p.start ?? 0) > nowSec || (p.end !== undefined && p.end < nowSec)) continue;
    if (p.end === undefined) return undefined;
    until = Math.max(until ?? p.end, p.end);
  }
  if (until === null) return null;
  // A period that starts before that end carries the alert on past it without
  // a gap, even one that had not started when the digest was made ([100, 200]
  // and [180, 300] are one alert until 300). A period after a gap is a
  // separate one, and waits for the digest that finds it active.
  for (let grew = true; grew;) {
    grew = false;
    for (const p of periods) {
      if ((p.start ?? 0) > until) continue;
      if (p.end === undefined) return undefined;
      if (p.end > until) {
        until = p.end;
        grew = true;
      }
    }
  }
  return until;
}

// GTFS-RT ServiceAlerts (JSON flavor) -> [{routes, stops, kind, header, body,
// until?}], active now only.
export function mapMtaAlerts(json, nowSec) {
  const out = [];
  const byKey = new Map();
  for (const entity of json.entity ?? []) {
    const alert = entity.alert;
    if (!alert) continue;
    const until = activeUntil(alert.active_period ?? [], nowSec);
    if (until === null) continue;
    const routes = [
      ...new Set((alert.informed_entity ?? []).map((ie) => ie.route_id).filter(Boolean)),
    ];
    // Stations too: cards filter to the rider's own stops (uncapped — a
    // truncated list could silently suppress someone's station alert).
    const stops = [
      ...new Set((alert.informed_entity ?? []).map((ie) => ie.stop_id).filter(Boolean)),
    ];
    const en =
      alert.header_text?.translation?.find((t) => t.language === 'en') ??
      alert.header_text?.translation?.[0];
    if (!en?.text) continue;
    // Headers lead with "[A][C]" route tokens; the routes array carries that.
    const header = en.text.replace(/^(\s*\[[A-Z0-9]+\])+\s*/, '').trim();
    const key = header.slice(0, 80);
    // Same header for different routes: union the routes into the existing row
    // instead of dropping the second entity (else a filtered route loses its alert).
    const existing = byKey.get(key);
    if (existing) {
      for (const r of routes) if (!existing.routes.includes(r)) existing.routes.push(r);
      for (const s of stops) if (!existing.stops.includes(s)) existing.stops.push(s);
      // The merged row is true for as long as any of its entities is, so it
      // keeps the latest end, and one with no end leaves it open.
      if (until === undefined) delete existing.until;
      else if (existing.until !== undefined) existing.until = Math.max(existing.until, until);
      continue;
    }
    // The MTA's Mercury extension names each alert's nature. "Station Notice"
    // (elevator outages, access restrictions, temporary platforms) is local to
    // its tagged stations even though it also carries a route tag — the cards
    // filter those by station, not branch. Anything else, or a feed without
    // the extension, is service news and stays branch-matched.
    const kind =
      alert['transit_realtime.mercury_alert']?.alert_type === 'Station Notice' ? 'station' : 'service';
    // The long description rides along (sanitized, bounded) so a tapped banner
    // can show the whole story — the card only ever shows the header's first
    // two lines. Empty string when absent: consumers get a stable shape.
    const desc =
      alert.description_text?.translation?.find((t) => t.language === 'en') ??
      alert.description_text?.translation?.[0];
    const body = desc?.text ? htmlToText(desc.text).slice(0, 1200) : '';
    const row = { routes: [...routes], stops: [...stops], kind, header, body };
    if (until !== undefined) row.until = until;
    byKey.set(key, row);
    out.push(row);
  }
  return rankAlerts(out).slice(0, MAX_ALERTS);
}

// Whether a 200 body is a GTFS-RT feed at all. An error body or a bare {}
// served with a 200 used to map to "no alerts": the subway card read Good
// Service on every line and the monitor stayed green, because an empty digest
// is a normal day. The real feed always opens with a header naming its
// gtfs_realtime_version (checked live 2026-12-20). An ABSENT entity under a
// good header is an empty feed, since a protobuf-to-JSON converter may leave an
// empty repeated field out; an entity that is there but not a list is not.
// Checked here and not in the mapper, which keeps its tests about mapping.
export function isMtaFeed(json) {
  const header = json?.header;
  const version = header && typeof header === 'object' ? header.gtfs_realtime_version : null;
  if (typeof version !== 'string' || !version) return false;
  if (json.entity === undefined) return true;
  // Every entity is an object; a list of error strings is not a feed.
  return Array.isArray(json.entity) && json.entity.every((e) => e && typeof e === 'object');
}

export async function fetchMtaAlerts(system) {
  const res = await fetch(FEEDS[system], { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`mta alerts ${res.status}`);
  const json = await res.json();
  // Thrown, so the route serves its last good digest marked stale (cached() in
  // index.js), which the board and the monitor both already read as old data.
  if (!isMtaFeed(json)) throw new Error('mta alerts: not a GTFS-RT feed');
  const nowSec = Math.floor(Date.now() / 1000);
  // editedAt is the feed's own clock, and it is for the health monitor only
  // (the subway check). It moves when somebody at the MTA edits, adds or removes
  // an alert, NOT each time the feed is read: on 2026-12-22 LIRR's stood at 126
  // minutes and Metro-North's at 154 with both feeds healthy. So it can never be
  // this digest's `updatedAt`, which boards drop banners by at half an hour;
  // that would hide true alerts on any quiet afternoon.
  const editedAt = Number(json.header.timestamp);
  return { alerts: mapMtaAlerts(json, nowSec), ...(Number.isFinite(editedAt) && editedAt > 0 && { editedAt }) };
}
