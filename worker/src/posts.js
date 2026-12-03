// Substack publication posts. The API is keyless JSON but sends no CORS
// headers, 301s to custom domains, and expects a browser UA — so boards get
// this Worker digest instead.
//
// Two sources for the same twelve posts. The JSON API is the primary; the
// publication's RSS feed is the fallback. Since 2026-12 the API answers this
// worker's production identity with 429 for every publication (a preview of
// the same code at the same colo got 200, so the throttle appears to key on
// the Cf-Worker header), while the feed answered 200 from the preview. Whether
// the feed also answers production is unproven: it is the better bet, not a
// sure one, and the substack health check is what will say.

import { htmlToText, xmlField } from './htmltext.js';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// How long one digest serves: the /posts/substack route's cache TTL, and so the
// oldest a healthy answer gets (the health check's age window builds on it).
// Publications post daily at most; ten minutes bounds how late a board sees one.
export const SUBSTACK_TTL_S = 600;

const MAX_POSTS = 12;

// The two fetches share the board's 15s budget (site/js/net.js), so a dead API
// cannot spend it all before the feed is asked. A 429, the case the fallback
// exists for, answers in milliseconds; the split only matters for a hang.
const API_TIMEOUT_MS = 6000;
const FEED_TIMEOUT_MS = 8000;

// Only pass http(s) so a malformed field can't inject a junk/js: link into the
// board's tap-to-read QR.
const httpOnly = (u) => (/^https?:\/\//i.test(u) ? u : '');

// The posts API answered a bare array until 2026-12, when it started wrapping
// it as { posts: [...], nextCursor }. Both are read, since nothing says which
// one a given publication's edge is serving this week. The post fields
// themselves did not change.
export function mapSubstackPosts(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.posts) ? json.posts : [];
  const posts = list
    .map((p) => ({
      title: String(p?.title ?? '').trim(),
      subtitle: p?.subtitle ? String(p.subtitle).trim() : '',
      // Canonical article URL for the board's tap-to-read QR.
      url: httpOnly(String(p?.canonical_url ?? '')),
      t: Math.floor((Date.parse(p?.post_date ?? '') || 0) / 1000),
    }))
    .filter((p) => p.title);
  return { posts: posts.slice(0, MAX_POSTS) };
}

// Each feed item also carries the whole article as <content:encoded>, which is
// most of the feed's ~800KB and can hold tags of its own; cut it out before
// reading any field.
const EMBEDDED_ARTICLE = /<content:encoded\b[^>]*>[\s\S]*?<\/content:encoded>/gi;
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

// The RSS feed, mapped to the API digest's exact shape: <description> is the
// subtitle, <link> the canonical URL, <pubDate> the post time. Reads the
// items in order and stops at twelve, so the rest of a long feed is never
// mapped.
export function mapSubstackFeed(xml) {
  const body = String(xml ?? '').replace(EMBEDDED_ARTICLE, '');
  const posts = [];
  for (const [, item] of body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const title = oneLine(htmlToText(xmlField(item, 'title')));
    if (!title) continue;
    posts.push({
      title,
      subtitle: oneLine(htmlToText(xmlField(item, 'description'))),
      url: httpOnly(htmlToText(xmlField(item, 'link'))),
      t: Math.floor((Date.parse(htmlToText(xmlField(item, 'pubDate'))) || 0) / 1000),
    });
    if (posts.length === MAX_POSTS) break;
  }
  return { posts };
}

// Substack answers 404 on both the API and the feed for a publication that
// does not exist. cached() reads `notFound` and answers the route with a 404
// of its own, so Settings can tell a mistyped name from Substack being down.
const notFound = (slug) => Object.assign(new Error(`substack: no publication ${slug}`), { notFound: true });

const get = (url, ms) => fetch(url, {
  redirect: 'follow', // custom-domain publications 301 to their own host
  headers: { 'User-Agent': UA },
  signal: AbortSignal.timeout(ms),
});

// A failure in a few words for the log and the alert: which source, and why.
const why = (err) => (err?.name === 'TimeoutError' ? 'timeout' : String(err?.message ?? err));

export async function fetchSubstackPosts(slug) {
  const base = `https://${slug}.substack.com`;
  // What the API said, for the error if the feed fails too. An API that
  // answered with no posts keeps its digest, but the feed is asked first: an
  // empty list is likelier a reshape (the 2026-12 one read as exactly that)
  // than a publication that has never posted.
  let apiFault;
  let apiEmpty = null;
  try {
    const res = await get(`${base}/api/v1/posts?limit=${MAX_POSTS}`, API_TIMEOUT_MS);
    if (res.ok) {
      const digest = mapSubstackPosts(await res.json());
      if (digest.posts.length) return digest;
      apiEmpty = digest;
      apiFault = 'no posts';
    } else {
      apiFault = String(res.status);
    }
  } catch (err) {
    apiFault = why(err);
  }
  // Every API miss is retried on the feed, a 404 included: a publication that
  // is really gone 404s on both, but an API path that moved would 404 every
  // publication at once, and only the feed can tell those apart.
  let res;
  try {
    res = await get(`${base}/feed`, FEED_TIMEOUT_MS);
  } catch (err) {
    throw new Error(`substack api ${apiFault}, feed ${why(err)}`);
  }
  // An empty list is an answer only when both sources gave it: the API's empty
  // 200 plus a feed that answered with nothing (no items, or no feed at all).
  // Any other empty is a failure, thrown so cached() keeps serving last-good
  // instead of caching an empty card over the backup (as fetchApod does), and
  // a 404 from both is the publication not existing.
  if (res.status === 404) {
    if (apiEmpty) return apiEmpty;
    throw notFound(slug);
  }
  if (!res.ok) throw new Error(`substack api ${apiFault}, feed ${res.status}`);
  const feed = mapSubstackFeed(await res.text());
  if (feed.posts.length) {
    // Logged because it is the condition worth watching: while the API is
    // throttling this worker, every fetch lands here.
    console.warn(`[posts] ${slug}: api ${apiFault}, served from the feed`);
    return feed;
  }
  if (apiEmpty) return apiEmpty;
  throw new Error(`substack api ${apiFault}, feed has no posts`);
}
