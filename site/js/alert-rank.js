// How serious a transit service alert is, read off its header the way the MTA
// writes them, so the few alerts a surface has room for are the ones that
// matter. The subway card and its status board show two of a line's alerts,
// the LIRR and Metro-North banners two of the branch's, and the worker keeps a
// bounded digest of each feed; every one of them used to keep the FIRST ones in
// feed order, which put an elevator notice ahead of a suspension whenever the
// feed happened to list it first.
//
// This module is shared by the board and the worker (worker/src/alerts.js
// imports it, the way ferry.js imports gtfs.js), so it imports nothing:
// tools/worker-changed.js lists it as part of the worker bundle.

// The phrasings, one per fact. The subway status pill (subway.js STATUS_RULES)
// reads its label off these same patterns, so the rank and the pill can never
// disagree about what an alert says.
//
// No trains at all: "suspended", or the MTA's "no [1] between 14 St and South
// Ferry", "no [A][C] trains in Brooklyn", "no trains from …", and the railroads'
// "No Hempstead Branch trains between Manhattan and Floral Park" (up to three
// words of name). The "no" has to be about trains or service, so "no elevator
// service" and "no change in service" are not suspensions.
export const SUSPENDED_RE =
  /\bsuspended\b|\bno\s+(?:(?:\[[A-Z0-9]{1,3}\]\s*)+(?:(?:trains?|service)\s+)?|(?:(?!elevator|escalator|change|delay|impact|effect|extra|additional)[\w./'’-]+\s+){0,3}?(?:trains?|service)\s+)(?:between|in|from|to)\b/i;
export const REROUTE_RE = /\breroute[ds]?\b/i;
export const DELAYS_RE = /\bdelay(?:s|ed|ing)?\b/i;
// A headway: "running every 12 minutes", "[J] trains run every 10 minutes",
// "[6] runs every 8 minutes". The interval is the capture the pill prints.
export const HEADWAY_RE = /\b(?:running|runs?) every (\d+) minutes?\b/i;
const LESS_OFTEN_RE = /\bless (?:often|frequently)\b/i;
export const LOCAL_RE = /\b(?:local (?:stops|service)|(?:runs?|running) local)\b/i;
export const SKIPPED_RE = /\b(?:skip(?:s|ped|ping)?|stops? at|stopping at)\b/i;

// Most serious first. An alert takes the rank of the most serious fact it
// states, so "rerouted, and making local stops" ranks as the reroute. A station
// notice (the digest's Mercury-derived kind: an elevator out, an entrance
// closed) ranks last whatever its words, because it is about one station and
// not about whether the trains run.
const RANKS = [
  [SUSPENDED_RE],
  [REROUTE_RE],
  [DELAYS_RE],
  [HEADWAY_RE, LESS_OFTEN_RE],
  [LOCAL_RE, SKIPPED_RE],
];
export const UNCLASSIFIED_RANK = RANKS.length;
export const STATION_RANK = RANKS.length + 1;

export function alertRank(alert) {
  if (alert?.kind === 'station') return STATION_RANK;
  const text = String(alert?.header ?? '');
  const i = RANKS.findIndex((res) => res.some((re) => re.test(text)));
  return i < 0 ? UNCLASSIFIED_RANK : i;
}

// A copy, most serious first and in feed order within a rank, so a cap applied
// after this keeps the alerts that matter.
export function rankAlerts(alerts) {
  return (alerts ?? [])
    .map((a, i) => ({ a, i, r: alertRank(a) }))
    .sort((x, y) => x.r - y.r || x.i - y.i)
    .map(({ a }) => a);
}
