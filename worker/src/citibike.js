// Live Citi Bike availability from the public GBFS station_status feed (Lyft-
// hosted, keyless). Station names come from the bundled dataset on the client,
// so this only returns live counts keyed by station id. See spec
// docs/superpowers/specs/2026-07-12-citibike-widget-design.md.

// The route's cache life (index.js): GBFS publishes on a 60s ttl and the card
// polls every 60s, so ~1.5x the poll is what lets a lone board hit the entry.
export const CITIBIKE_TTL_S = 90;

// Longest the feed can take, for the requests waiting on it (inflight.js).
const TIMEOUT_MS = 10000;
export const CITIBIKE_WAIT_MS = TIMEOUT_MS + 500;

// Every station in the system as { id: [bikes, ebikes, docks, ok] }: the feed is
// close to a megabyte and always the whole city, whichever stations a board
// wants. It used to be downloaded once per SET of stations, so each board with
// its own choice cost its own megabyte every 90 seconds. Now the route keeps
// this one copy (about 115 KB) and reads each board's stations out of it.
export function slimCity(json) {
  const all = json?.data?.stations;
  const named = (Array.isArray(all) ? all : []).filter((s) => typeof s?.station_id === 'string' && s.station_id);
  // A body without stations is an error page or a reshaped feed, and mapped as
  // an answer it was an empty card marked fresh. Thrown, so the route serves its
  // last good copy marked stale. So is a list in which no entry says which
  // station it is, which can answer for none of them. An id missing from a good
  // list is still just left out (pickStations).
  if (!named.length) throw new Error('citibike: no stations in the feed');
  return Object.fromEntries(named.map((s) => [s.station_id, [
    Number(s.num_bikes_available ?? 0),
    Number(s.num_ebikes_available ?? 0),
    Number(s.num_docks_available ?? 0),
    s.is_renting === 1 && s.is_installed === 1,
  ]]));
}

export const pickStations = (city, ids) => ids
  .filter((id) => Object.hasOwn(city, id))
  .map((id) => {
    const [bikes, ebikes, docks, ok] = city[id];
    return { id, bikes, ebikes, docks, ok };
  });

export async function fetchCitibike() {
  const res = await fetch('https://gbfs.lyft.com/gbfs/1.1/bkn/en/station_status.json', { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`citibike ${res.status}`);
  return { city: slimCity(await res.json()) };
}
