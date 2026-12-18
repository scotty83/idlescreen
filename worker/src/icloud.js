// iCloud shared-album (Public Website) ingest. The webstream/webasseturls API
// is keyless but CORS-locked to icloud.com and returns signed image URLs, so
// the Worker does both calls and hands boards plain <img> URLs. Case-sensitive
// token. See spec 2026-07-05-photos-widget-design.md.

const HEADERS = { 'Content-Type': 'text/plain;charset=UTF-8', Origin: 'https://www.icloud.com' };
const MAX_PHOTOS = 60;

// Apple signs each asset URL to an expiry it carries in its own `e` parameter
// (epoch seconds; 20 minutes after issue, measured 2026-12-18). Past it the
// link answers 401. NaN when the URL names none.
const linkExpiry = (it) => Number(new URLSearchParams(String(it.url_path).split('?')[1] ?? '').get('e'));

// How long a board must be able to use the links it is handed. The album
// answer is cached for the links' life less this, so the oldest copy a board
// can be served still has this much left on it.
const LINK_HEADROOM_S = 10 * 60;
const ICLOUD_MAX_FRESH_S = 10 * 60;

// cached()'s ttlS for /icloud/album. This route cached for half an hour while
// the links lived twenty minutes, so for the last ten minutes of every half
// hour each board's photos were dead links (seen on Sean's boards 2026-12-18).
// An album whose links name no expiry is held for the shorter of the two.
export function icloudFreshS(album, nowMs = Date.now()) {
  const left = album?.expiresAt ? album.expiresAt - nowMs / 1000 - LINK_HEADROOM_S : ICLOUD_MAX_FRESH_S;
  return Math.min(ICLOUD_MAX_FRESH_S, left);
}

// A partition guess derived from the first token char keeps redirects rare;
// we still follow one 330 to the host the server names.
function basePartition(token) {
  const c = token[0];
  const n = /[0-9]/.test(c) ? Number(c) : /[A-Z]/.test(c) ? c.charCodeAt(0) - 55 : c.charCodeAt(0) - 61;
  return String((n % 40) || 1).padStart(2, '0');
}

async function callStream(token, host, path, body) {
  let res = await fetch(`https://${host}/${token}/sharedstreams/${path}`, {
    method: 'POST', headers: HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  if (res.status === 330) {
    const next = (await res.json())['X-Apple-MMe-Host'];
    if (!next) throw new Error('icloud 330 without host');
    host = next;
    res = await fetch(`https://${host}/${token}/sharedstreams/${path}`, {
      method: 'POST', headers: HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
  }
  if (!res.ok) throw new Error(`icloud ${path} ${res.status}`);
  return { host, json: await res.json() };
}

export function mapIcloudAlbum(ws, au, maxBytes) {
  const items = au?.items ?? {};
  const photos = [];
  let expiresAt = Infinity;
  for (const p of ws?.photos ?? []) {
    // Largest derivative whose fileSize fits and whose asset URL exists.
    const usable = Object.values(p.derivatives ?? {})
      .filter((d) => Number(d.fileSize) <= maxBytes && items[d.checksum])
      .sort((a, b) => Number(b.width) - Number(a.width))[0];
    if (!usable) continue;
    const it = items[usable.checksum];
    const e = linkExpiry(it);
    if (e > 0) expiresAt = Math.min(expiresAt, e);
    const w = Number(usable.width);
    const h = Number(usable.height);
    photos.push({
      url: `https://${it.url_location}${it.url_path}`,
      w,
      h,
      ar: h ? Math.round((w / h) * 1000) / 1000 : 1,
      caption: String(p.caption ?? ''),
      date: String(p.dateCreated ?? ''),
    });
  }
  photos.sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : 0)); // newest first
  // expiresAt: when the first of these links dies, for the route's cache time.
  // Left off when no link names one.
  return { photos: photos.slice(0, MAX_PHOTOS), ...(Number.isFinite(expiresAt) ? { expiresAt } : {}) };
}

export async function fetchIcloudAlbum(token, maxBytes = 3_000_000) {
  const stream = await callStream(token, `p${basePartition(token)}-sharedstreams.icloud.com`, 'webstream', { streamCtag: null });
  // Sort newest-first BEFORE capping at MAX_PHOTOS, so asset URLs are fetched
  // for the newest 60 — the webstream isn't guaranteed newest-first, so slicing
  // raw order could pin an >60-photo album to its oldest 60. (dateCreated is
  // ISO-8601, so string compare sorts chronologically.)
  const newest = [...(stream.json.photos ?? [])]
    .sort((a, b) => String(b.dateCreated ?? '').localeCompare(String(a.dateCreated ?? '')))
    .slice(0, MAX_PHOTOS);
  const assets = await callStream(token, stream.host, 'webasseturls', { photoGuids: newest.map((p) => p.photoGuid) });
  return mapIcloudAlbum({ ...stream.json, photos: newest }, assets.json, maxBytes);
}
