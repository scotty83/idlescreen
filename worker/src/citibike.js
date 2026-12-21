// Live Citi Bike availability from the public GBFS station_status feed (Lyft-
// hosted, keyless). Station names come from the bundled dataset on the client,
// so this only returns live counts keyed by station id. See spec
// docs/superpowers/specs/2026-07-12-citibike-widget-design.md.

// The route's cache life (index.js): GBFS publishes on a 60s ttl and the card
// polls every 60s, so ~1.5x the poll is what lets a lone board hit the entry.
export const CITIBIKE_TTL_S = 90;

export function mapCitibike(json, ids) {
  const byId = new Map();
  for (const s of json?.data?.stations ?? []) byId.set(s.station_id, s);
  const stations = ids
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((s) => ({
      id: s.station_id,
      bikes: Number(s.num_bikes_available ?? 0),
      ebikes: Number(s.num_ebikes_available ?? 0),
      docks: Number(s.num_docks_available ?? 0),
      ok: s.is_renting === 1 && s.is_installed === 1,
    }));
  return { stations };
}

export async function fetchCitibike(ids) {
  const res = await fetch('https://gbfs.lyft.com/gbfs/1.1/bkn/en/station_status.json', { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`citibike ${res.status}`);
  const json = await res.json();
  // The feed lists every station in the system, always. A body without them is
  // an error page or a reshaped feed, and mapped as an answer it was an empty
  // card marked fresh. Thrown, so the route serves its last good digest marked
  // stale. So is a list in which no entry says which station it is, which can
  // answer for none of them. An id missing from a good list is still just left
  // out (mapCitibike).
  const all = json?.data?.stations;
  if (!Array.isArray(all) || !all.some((s) => typeof s?.station_id === 'string' && s.station_id)) {
    throw new Error('citibike: no stations in the feed');
  }
  return mapCitibike(json, ids);
}
