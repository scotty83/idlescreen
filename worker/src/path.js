// PATH departures from the Port Authority's RidePATH JSON feed. The raw feed
// (~10 KB) is verbose; boards get a slim per-station digest. Times are
// projected epochs so boards recompute minutes client-side and the route's
// cache window never skews them.
//
// Each message's secondsToArrival counts from that message's own lastUpdated
// (ISO with an offset and microseconds, "2026-12-15T10:36:57.833035-05:00"),
// not from our fetch: live, those stamps run 70 to 100 s behind the moment we
// read the feed, so projecting from our clock put every train a minute and a
// half later than PATH's own countdown. The projection starts from lastUpdated
// instead, falling back to our clock when the stamp is missing or unreadable,
// and never from a stamp in the future (a skewed upstream clock would otherwise
// push trains later than the feed itself says).

const FEED = 'https://www.panynj.gov/bin/portauthority/ridepath.json';

// Past this, the newest message in the feed is a wedged feed rather than a slow
// one: the same 15 minutes the LIRR and Metro-North cards allow their GTFS-RT
// clocks (site/js/widgets/lirr.js).
export const WEDGED_S = 15 * 60;

// lastUpdated as epoch seconds, clamped to nowSec; null when absent or unparseable.
function stampSec(iso, nowSec) {
  const ms = Date.parse(iso ?? '');
  return Number.isFinite(ms) ? Math.min(Math.floor(ms / 1000), nowSec) : null;
}

export function mapRidePath(json, nowSec) {
  const stations = {};
  let newest = null;
  for (const st of json?.results ?? []) {
    const code = String(st?.consideredStation ?? '');
    if (!code) continue;
    const dirs = { ToNY: [], ToNJ: [] };
    for (const dest of st.destinations ?? []) {
      const label = dest?.label;
      if (!Object.hasOwn(dirs, label)) continue;
      for (const msg of dest.messages ?? []) {
        const secs = Number(msg?.secondsToArrival);
        if (!Number.isFinite(secs)) continue;
        const lineColors = String(msg?.lineColor ?? '')
          .split(',')
          .map((c) => c.trim())
          .filter((c) => /^[0-9A-Fa-f]{6}$/.test(c))
          .slice(0, 2);
        const stamp = stampSec(msg?.lastUpdated, nowSec);
        if (stamp !== null && (newest === null || stamp > newest)) newest = stamp;
        // A train already past by the time a board reads it (an old stamp, a
        // short count) stays in: the card drops it against its own clock.
        dirs[label].push({ t: (stamp ?? nowSec) + secs, headSign: String(msg?.headSign ?? ''), lineColors });
      }
      dirs[label].sort((a, b) => a.t - b.t);
    }
    stations[code] = dirs;
  }
  // The feed's own clock, the newest message's, so the card's "as of" and the
  // health monitor's age test read how old PATH's data is rather than when we
  // fetched it. With no stamped message the envelope stamps the fetch instead
  // (stamped() in index.js). A feed whose newest message is past WEDGED_S says
  // so: the card dims, and the trains projected from that old clock have
  // mostly gone by.
  if (newest === null) return { stations };
  return { stations, updatedAt: newest, stale: nowSec - newest > WEDGED_S };
}

export async function fetchPathRealtime() {
  const res = await fetch(FEED, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`ridepath ${res.status}`);
  const digest = mapRidePath(await res.json(), Math.floor(Date.now() / 1000));
  // PATH runs around the clock and the feed names every station even when no
  // train is due, so no stations at all is a body that is not the feed (an
  // error with a 200, a reshape), not a quiet hour. Thrown, so the route serves
  // its last good digest marked stale.
  if (!Object.keys(digest.stations).length) throw new Error('ridepath: no stations in the feed');
  return digest;
}
