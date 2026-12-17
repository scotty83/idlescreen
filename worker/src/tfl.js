// London TfL line status (Tube + Elizabeth + DLR + Overground) from the keyless
// TfL Unified API. One fleet-wide digest, cached at the route. An optional
// TFL_KEY only raises rate limits. See spec 2026-07-12-tfl-status-widget-design.md.

// The route's cache life (index.js): 180s ≈ 1.5x the TfL card's 2-minute poll.
export const TFL_TTL_S = 180;

export function mapTfl(json) {
  const lines = (Array.isArray(json) ? json : []).map((l) => {
    // Pick the MOST severe status when a line has several (TfL doesn't order
    // them; lower statusSeverity = worse, Good Service = 10).
    const statuses = l.lineStatuses ?? [];
    const st = statuses.length
      ? statuses.reduce((worst, s) => ((s.statusSeverity ?? 10) < (worst.statusSeverity ?? 10) ? s : worst))
      : {};
    const status = st.statusSeverityDescription ?? 'Unknown';
    return {
      id: l.id, name: l.name, mode: l.modeName,
      ok: status === 'Good Service', status, reason: String(st.reason ?? '').slice(0, 500),
    };
  });
  return { lines };
}

export async function fetchTfl(env) {
  const key = env.TFL_KEY ? `?app_key=${env.TFL_KEY}` : '';
  const res = await fetch(
    `https://api.tfl.gov.uk/Line/Mode/tube,dlr,overground,elizabeth-line/Status${key}`,
    { signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) throw new Error(`tfl ${res.status}`);
  return mapTfl(await res.json());
}
