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
// Ferry", "no [A][C] trains in Brooklyn", "no trains from …", "no [D] at
// Coney Island-Stillwell Av", and the railroads' "No Hempstead Branch trains
// between Manhattan and Floral Park" (up to three words of name). The "no" has
// to be about trains or service, so "no elevator service" and "no change in
// service" are not suspensions. A route token may carry a direction or a time
// of day ("no Jamaica-bound [F] at York St", "no overnight [5] between Dyre Av
// and E 180 St", "No late night [R] between ..."), and only those, so a
// standing station notice like "No rush hour [E] service to/from Jamaica-179
// St" stays the plain alert it is.
const NO_TRAINS =
  /\bno\s+(?:(?:(?:(?:[\w.'’/-]+\s+){0,3}?[\w.'’/-]*-bound|overnight|late[ -]night)\s+)?(?:\[[A-Z0-9]{1,3}\]\s*)+(?:(?:trains?|service)\s+)?|(?:(?!elevator|escalator|change|delay|impact|effect|extra|additional)[\w./'’-]+\s+){0,3}?(?:trains?|service)\s+)(?:between|in|from|to|at)\b/i;
// The same fact said the other way round: "service is not operating" (the
// MTA's No Scheduled Service, live 2026-12-20), "trains are not running",
// "trains will not run". The subject has to be trains or service, and not an
// elevator's or escalator's service; "not running express" is a stop pattern,
// not a suspension, and "not running on schedule" or "not running as
// frequently" is trains that still run.
const NOT_RUNNING =
  /(?<!\b(?:elevator|escalator)\s+)\b(?:trains?|service)\s+(?:(?:(?:is|are)\s+not|isn['’]t|aren['’]t)\s+(?:running|operating)|(?:will\s+not|won['’]t)\s+(?:run|operate))\b(?!\s+(?:express|local|normally|regularly|as\s|on\s+(?:schedule|time)))/i;
// Metro-North's "Buses replace trains between Bridgeport and Waterbury" (live
// 2026-12-20), and "bus service replaces": a train with a bus in its place is
// a train that is not running.
const BUSES_REPLACE = /\bbus(?:es)?\s+(?:service\s+)?replaces?\b/i;
export const SUSPENDED_RE = new RegExp(
  [/\bsuspended\b/, NO_TRAINS, NOT_RUNNING, BUSES_REPLACE].map((re) => `(?:${re.source})`).join('|'),
  'i',
);
// "rerouted", and the planned-work "[N] runs via the [R]" (live 2026-12-20).
export const REROUTE_RE = /\breroute[ds]?\b|\b(?:runs?|running)\s+via\b/i;
// "delays", and the railroads' "operating 10-15 minutes late" (LIRR and
// Metro-North, live 2026-12-20), "running 20 minutes late", "running late". "Operating late-night service"
// is a timetable, not lateness.
export const DELAYS_RE =
  /\bdelay(?:s|ed|ing)?\b|\b\d+(?:\s*(?:-|–|to)\s*\d+)?\s+min(?:ute)?s?\s+late\b|\b(?:running|operating)\s+late\b(?![ -]night)/i;
// A headway: "running every 12 minutes", "[J] trains run every 10 minutes",
// "[6] runs every 8 minutes", "runs approximately every 15 minutes". The
// interval is the capture the pill prints.
export const HEADWAY_RE = /\b(?:running|runs?) (?:approximately |about |roughly )?every (\d+) minutes?\b/i;
const LESS_OFTEN_RE = /\bless (?:often|frequently)\b/i;
// "extremely limited service", "limited train service", "service is limited":
// fewer trains, the headway's fact without its number.
const LIMITED_RE = /\bextremely limited\b|\blimited (?:train )?service\b|\bservice (?:is|will be) (?:extremely |very )?limited\b/i;
export const LOCAL_RE = /\b(?:local (?:stops|service)|(?:runs?|running) local)\b/i;
// Stops a train leaves out: "skips", "will not stop at", "are not stopping
// at", "will not be stopping at", "are not making stops at", "make no stops", and an express run ("[4] local and [6] run express from Grand Central to
// Brooklyn Bridge", live 2026-12-20; "not running express" is the opposite).
export const SKIPPED_RE =
  /\b(?:skip(?:s|ped|ping)?|bypass(?:es|ed|ing)?)\b|(?:\bnot|n['’]t|\bno longer)\s+(?:be\s+)?(?:stop(?:s|ping)?|(?:make|making)\s+stops)\s+at\b|\b(?:make|makes|making)\s+no\s+stops\b|(?<!(?:\bnot|n['’]t)\s+)\b(?:runs?|running)\s+express\b/i;
// Stops a train ADDS, which is the opposite fact. "B stops at Neck Rd and
// Avenue U" is an express making extra stops; it once read "Skipped stops",
// because "stops at" sat in SKIPPED_RE from the pill's first rule table
// (2026-07-28) with an invented test case and no live header behind it. The
// live shapes (2026-12-20): "Coney Island-bound [N] stops at 45 St and 53 St",
// "[A] stops in both directions at Shepherd Av ...", "Some trains will make
// added stops at Elmont-UBS Arena", and "making all stops". A negated stop is
// a skip, and a bus stop is not a train's. "trains are stopping at 116 St ...
// but real-time arrival information may be unavailable" is the MTA's
// Information Outage, about countdown clocks and not about stops, so a
// sentence that goes on to say "real-time" is not read as one.
export const EXTRA_RE =
  /(?<!(?:\bnot|n['’]t|\bno longer|\bbus)\s+)\b(?:(?:stops?|stopping)(?:\s+in both directions)?\s+at|(?:make|makes|making)\s+(?:(?:all|added|extra|additional)\s+stops|stops\s+at))\b(?![^.]*\breal-time\b)/i;

// Most serious first. An alert takes the rank of the most serious fact it
// states, so "rerouted, and making local stops" ranks as the reroute. A station
// notice (the digest's Mercury-derived kind: an elevator out, an entrance
// closed) ranks last whatever its words, because it is about one station and
// not about whether the trains run.
const RANKS = [
  [SUSPENDED_RE],
  [REROUTE_RE],
  [DELAYS_RE],
  [HEADWAY_RE, LESS_OFTEN_RE, LIMITED_RE],
  [LOCAL_RE, SKIPPED_RE, EXTRA_RE],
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
