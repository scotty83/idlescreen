// Amtrak departures from Moynihan / New York Penn (NYP) via the keyless
// (unofficial) Amtraker v3 all-trains feed. We fetch every active train once,
// keep those departing NYP in the future, and return a slim digest; each
// departure carries its downstream stops so the widget can filter by
// destination client-side. Amtraker isn't built for direct browser calls and
// returns a large payload -> worker-proxied + fleet-cached (Cache API, 90s).
const V3_TRAINS = 'https://api.amtraker.com/v3/trains';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const NYP = 'NYP';

const sec = (iso) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const clean = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// The NYP departure of a train that has not left yet. For a train still on its
// way in, Amtraker sets `dep` to its ARRIVAL estimate and ignores the dwell:
// live 2026-12-15, train 86 read arr 12:20, dep 12:20, schDep 12:37, so the
// board showed it leaving 17 minutes early and took it off before it left. A
// through train does not leave NYP before its schedule, so the later of the
// two is the departure; a late train's estimate (56: dep 12:31, schDep 11:33)
// is already the later one and stands. Everything downstream (the past-train
// drop, the dedupe key, the sort) reads this value.
function nypDeparture(nyp) {
  const dep = sec(nyp.dep);
  const sch = sec(nyp.schDep);
  if (dep === null) return sch;
  return sch === null ? dep : Math.max(dep, sch);
}

// The digest's departures are every upcoming one, up to this bound. The row
// cap the board shows is applied by the card AFTER its destination filter
// (site/js/widgets/amtrak.js): capping here first left a destination served
// only by later trains with fewer rows than the board had room for. Amtraker
// lists only trains already running, so a full day's board is a few dozen
// departures; the bound only keeps a malformed feed from bloating the digest.
const MAX_DEPARTURES = 100;

// Pure: Amtraker /v3/trains payload -> NYP departure digest. `nowMs` injected
// for deterministic tests. Tolerant of a missing/empty feed (returns []).
//
// The feed keys trains by NUMBER, and each value is an array of every instance
// of that number currently running: yesterday's late 171 still rolling south
// while today's 171 has yet to leave Boston. The array's order says nothing
// about which instance matters here, so every one is read and the stop rules
// below decide (the instance that already left NYP, or that ends there, is
// skipped like any other). When two instances are both still to depart NYP,
// the board shows two rows with the same number at their own times.
export function mapAmtrak(trainsJson, nowMs) {
  const nowSec = Math.floor(nowMs / 1000);
  const departures = [];
  const alertSet = new Set();
  // One row per running instance: keyed on the feed's instance id (trainID,
  // "2154-14"), so an instance the feed happens to list twice prints once and
  // two real instances predicted for the same minute both print. Number + NYP
  // departure second stands in when the id is missing.
  const seen = new Set();
  const trains = trainsJson && typeof trainsJson === 'object' ? Object.values(trainsJson) : [];
  for (const t of trains.flatMap((entry) => (Array.isArray(entry) ? entry : [entry]))) {
    const stops = Array.isArray(t?.stations) ? t.stations : [];
    const idx = stops.findIndex((s) => s?.code === NYP);
    if (idx === -1 || idx >= stops.length - 1) continue; // not served, or terminates at NYP
    const nyp = stops[idx];
    if (nyp.status === 'Departed') continue;
    const dep = nypDeparture(nyp);
    if (dep === null || dep < nowSec) continue;
    const num = String(t.trainNum ?? '');
    const key = t.trainID ? `id:${t.trainID}` : `${num}@${dep}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const downstream = stops.slice(idx + 1)
      .map((s) => [s?.code, sec(s?.arr ?? s?.schArr)])
      .filter(([c, a]) => typeof c === 'string' && Number.isFinite(a));
    departures.push({
      t: dep,
      sch: sec(nyp.schDep),
      dest: clean(t.destName) || t.destCode || '',
      destCode: t.destCode || '',
      route: clean(t.routeName),
      num,
      status: clean(nyp.depCmnt),
      platform: nyp.platform ? String(nyp.platform) : null,
      stops: downstream,
    });
    for (const a of (Array.isArray(t.alerts) ? t.alerts : [])) {
      const h = clean(a?.message).slice(0, 160);
      if (h) alertSet.add(h);
    }
  }
  departures.sort((a, b) => a.t - b.t);
  return {
    station: NYP,
    departures: departures.slice(0, MAX_DEPARTURES),
    alerts: [...alertSet].slice(0, 3).map((header) => ({ header })),
  };
}

export async function fetchAmtrak() {
  const res = await fetch(V3_TRAINS, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`amtrak upstream ${res.status}`);
  return mapAmtrak(await res.json(), Date.now());
}
