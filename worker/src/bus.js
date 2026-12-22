// MTA Bus Time proxy (SIRI StopMonitoring). Requires a free developer key
// from https://bustime.mta.info/wiki/Developers/Index — set it with:
//   npx wrangler secret put MTA_BUS_KEY
// Bus stop codes are the 6-digit numbers printed on bus stop signs.

const BASE = 'https://bustime.mta.info/api/siri/stop-monitoring.json';

// The route's cache life (index.js): ≈ 1.5x the card's 60s poll.
export const BUS_TTL_S = 90;

// Longest a leg can take, for the requests waiting on it (inflight.js).
const TIMEOUT_MS = 10000;
export const BUS_WAIT_MS = TIMEOUT_MS + 500;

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

// A delivery that carries a SIRI ErrorCondition has no visits in it, and mapped
// as an answer it read "no buses". Returns the condition's text when it is the
// service's fault, null when there is none or it is about the setting.
//
// The developer pages do not describe the errors; the server's source does
// (onebusaway-nyc, StopMonitoringAction): the ones it writes are "No such stop:
// MTA_999999." and "No such route: ...", in OtherError.ErrorText and again in
// Description. Those are answers about the leg asked for, and asking again gets
// the same one, so they stay an empty stop: thrown, one leg whose stop the MTA
// has retired would have no last good copy and fail the board's other, good leg
// with it for good.
// (That server also says "No such stop" when its own stop lookup fails, which
// cannot be told apart here.) So does SIRI's NoInfoForTopicError, the standard's
// own "valid question, nothing to report". Anything else (access refused,
// service unavailable, an error with no text, one that is not even an object)
// is a failure: only a condition that is not there, or is null, says nothing
// went wrong.
function serviceError(cond) {
  if (cond === undefined || cond === null) return null;
  if (typeof cond === 'object' && 'NoInfoForTopicError' in cond) return null;
  const text = JSON.stringify(cond);
  return /no such (stop|route)\b/i.test(text) ? null : text;
}

// One leg, as its own answer: the route caches each by itself, so every board
// that rides a leg shares it whatever its other leg is, and a leg that fails
// leaves the other's times current.
export const legKey = (leg) => `bus:${leg.stopId}:${leg.lineRef}`;

export async function fetchBusLeg(env, leg) {
  const res = await fetch(siriUrl(env.MTA_BUS_KEY, leg), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`bustime ${res.status}`);
  const json = await res.json();
  // A body with no StopMonitoringDelivery is not an answer about this stop
  // (an error page, a reshaped API), and mapped as one it read "no buses".
  // Thrown, so the route serves its last good digest marked stale.
  const deliveries = json?.Siri?.ServiceDelivery?.StopMonitoringDelivery;
  const delivery = Array.isArray(deliveries) ? deliveries[0] : null;
  const visits = delivery?.MonitoredStopVisit;
  if (!delivery || typeof delivery !== 'object' || (visits !== undefined && !Array.isArray(visits))) {
    throw new Error('bustime: no StopMonitoringDelivery');
  }
  const fault = serviceError(delivery.ErrorCondition);
  if (fault) {
    // The text reaches the 502's public detail, so the key never rides along,
    // should an access error quote it back.
    throw new Error(`bustime error: ${fault.replaceAll(env.MTA_BUS_KEY, '[key]').slice(0, 160)}`);
  }
  // Stamp the leg's identity (stopId + lineRef) onto the entry so the page can
  // match results back to its OWN configured legs by key, never by position.
  // stopId alone is not enough: two legs may be different routes at the SAME
  // stop, so the pair is the real key.
  return { stops: [{ ...mapSiriStop(json, leg.stopId), lineRef: leg.lineRef }] };
}

// Two legs' answers as the one the card reads. It carries one time and one
// flag, so it is as old as its older half, and old if either half is.
export const joinLegs = (parts) => ({
  updatedAt: Math.min(...parts.map((p) => p.updatedAt)),
  stale: parts.some((p) => p.stale),
  stops: parts.flatMap((p) => p.stops),
});
