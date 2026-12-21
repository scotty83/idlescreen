// MTA Bus Time proxy (SIRI StopMonitoring). Requires a free developer key
// from https://bustime.mta.info/wiki/Developers/Index — set it with:
//   npx wrangler secret put MTA_BUS_KEY
// Bus stop codes are the 6-digit numbers printed on bus stop signs.

const BASE = 'https://bustime.mta.info/api/siri/stop-monitoring.json';

// The route's cache life (index.js): ≈ 1.5x the card's 60s poll.
export const BUS_TTL_S = 90;

export function mapSiriStop(json, stopId) {
  const delivery = json?.Siri?.ServiceDelivery?.StopMonitoringDelivery?.[0];
  const visits = delivery?.MonitoredStopVisit ?? [];
  const arrivals = [];
  let stopName = '';
  for (const visit of visits.slice(0, 4)) {
    const journey = visit?.MonitoredVehicleJourney;
    const call = journey?.MonitoredCall;
    if (!journey || !call) continue;
    stopName ||= String(call.StopPointName ?? '');
    const expected = call.ExpectedArrivalTime ?? call.ExpectedDepartureTime;
    arrivals.push({
      route: String(journey.PublishedLineName ?? '').trim(),
      dest: String(journey.DestinationName ?? '').trim(),
      time: expected ? Math.floor(Date.parse(expected) / 1000) : null,
      distance: String(call.Extensions?.Distances?.PresentableDistance ?? ''),
    });
  }
  return { id: stopId, name: stopName, arrivals };
}

// Total (never throws): a bad %-escape or a colon-less pair yields null and is
// dropped, so a crafted `legs` returns an empty result — a clean 400/empty, not
// a Worker 500 from an unhandled URIError.
const safeDecode = (s) => {
  try { return decodeURIComponent(s); } catch { return null; }
};
// A leg's two halves as the picker stores them (site/data/express-bus.json):
// the number on the stop's sign, and the agency-prefixed route ("MTABC_QM24",
// "MTA NYCT_X27"). Anything else is dropped here, before it can mint a cache
// entry or spend a request on the MTA key.
const STOP_ID = /^\d{1,8}$/;
const LINE_REF = /^[A-Za-z0-9][A-Za-z0-9 _+-]{0,31}$/;
export function parseLegs(param) {
  return (param || '')
    .split(',')
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf(':');
      if (i < 0) return null;
      const stopId = safeDecode(pair.slice(0, i));
      const lineRef = safeDecode(pair.slice(i + 1));
      return STOP_ID.test(stopId ?? '') && LINE_REF.test(lineRef ?? '') ? { stopId, lineRef } : null;
    })
    .filter(Boolean)
    .slice(0, 2);
}

export function siriUrl(key, leg) {
  return `${BASE}?key=${encodeURIComponent(key)}&OperatorRef=MTA` +
    `&MonitoringRef=${encodeURIComponent(leg.stopId)}` +
    `&LineRef=${encodeURIComponent(leg.lineRef)}&MaximumStopVisits=4`;
}

export async function fetchBusStops(env, legs) {
  const stops = await Promise.all(
    legs.map(async (leg) => {
      const res = await fetch(siriUrl(env.MTA_BUS_KEY, leg), { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`bustime ${res.status}`);
      const json = await res.json();
      // A body with no StopMonitoringDelivery is not an answer about this stop
      // (an error page, a reshaped API), and mapped as one it read "no buses".
      // Thrown, so the route serves its last good digest marked stale. Only the
      // structure is checked: a delivery carrying a SIRI ErrorCondition is
      // still mapped as it always was.
      const deliveries = json?.Siri?.ServiceDelivery?.StopMonitoringDelivery;
      const delivery = Array.isArray(deliveries) ? deliveries[0] : null;
      const visits = delivery?.MonitoredStopVisit;
      if (!delivery || typeof delivery !== 'object' || (visits !== undefined && !Array.isArray(visits))) {
        throw new Error('bustime: no StopMonitoringDelivery');
      }
      // Stamp the leg's identity (stopId + lineRef) onto each entry so the page
      // can match results back to its OWN configured legs by key instead of by
      // array position. The route's cache key is order-insensitive (the legs are
      // sorted), so two boards with the same stops in a different order share
      // one entry — positional matching then labels the wrong stop's arrivals.
      // stopId alone is not enough: two legs may be different routes at the SAME
      // stop, so the pair is the real key.
      return { ...mapSiriStop(json, leg.stopId), lineRef: leg.lineRef };
    }),
  );
  return { stops };
}
