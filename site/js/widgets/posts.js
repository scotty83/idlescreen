// Shared engine for the two followed-account widgets: Substack (long-form
// publications, Worker digest — their API is keyless but CORS-less) and
// Bluesky (short-form, public AppView is CORS-open and keyless). They are
// separate widgets because their cadences differ by an order of magnitude —
// a merged newest-first feed would bury weekly essays under daily posts.
// Rows ARE headlines: the widgets render through newscore's renderHeadlines,
// so capacity fill-to-fit and the tap-to-read story view (summary + QR) work
// exactly as they do on the Headlines and Markets News cards.

import { WORKER_URL } from '../env.js';
import { mergeNews, feedAge } from './newscore.js';
import { withCarried, gotTimes } from '../carry.js';

export const BSKY_API = 'https://public.api.bsky.app/xrpc';

export function mapPosts(perAccount, nowMs) {
  // Rows already carry `title` (the headline text) + optional link/desc, so they
  // drop straight into mergeNews: newest-first, and only an exact repeat of a
  // title (normalized) collapses. The news cards' cross-outlet same-story merge
  // is off here; the docs promise followed authors are never filtered.
  return { items: mergeNews(perAccount, nowMs, undefined, { sameStoryMerge: false }) };
}

export async function fetchBskyRows(acct, net) {
  const feed = await net.fetchJSON(
    `${BSKY_API}/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(acct.id)}&limit=12&filter=posts_no_replies`,
  );
  return (feed.feed ?? [])
    .filter((it) => !it.reason) // skip reposts — their words, not others'
    .map((it) => {
      // Web permalink for the tap-to-read QR: bsky.app/profile/<handle>/post/<rkey>.
      // rkey is the last segment of the at:// post URI; handle (falls back to did)
      // is the stable profile the app resolves. Empty link if either is missing.
      const rkey = /\/app\.bsky\.feed\.post\/([^/]+)$/.exec(String(it.post?.uri ?? ''))?.[1] ?? '';
      const who = it.post?.author?.handle || it.post?.author?.did || '';
      return {
        title: String(it.post?.record?.text ?? '').trim(),
        t: Date.parse(it.post?.record?.createdAt ?? '') || 0,
        source: acct.label,
        link: rkey && who ? `https://bsky.app/profile/${who}/post/${rkey}` : '',
      };
    })
    .filter((r) => r.title);
}

export async function fetchSubstackRows(acct, net) {
  const digest = await net.fetchJSON(
    `${WORKER_URL}/posts/substack?pub=${encodeURIComponent(acct.id)}`,
  );
  // With the worker's freshness flag, since a throttled publication is answered
  // from its last good copy (fetchAll, newscore.js feedAge).
  // Title on the card (like a Headlines row); subtitle becomes the story-view
  // summary above the QR; canonical url is the "read the full story" link.
  const rows = (digest.posts ?? []).map((p) => ({
    title: p.title,
    desc: p.subtitle || '',
    link: p.url || '',
    t: p.t * 1000,
    source: acct.label,
  }));
  return { rows, stale: digest.stale, updatedAt: digest.updatedAt };
}

// One dead account never blanks a card. But a TOTAL failure (every account
// rejected) must throw, not resolve empty — otherwise it overwrites the good
// stale cache and shows "add accounts" though accounts are configured.
// `fetchRows` answers an account's rows, or { rows, stale, updatedAt } when its
// source can say how old they are (Substack's does; Bluesky is read directly).
// An account whose fetch fails keeps the posts it had in `last`, the card's last
// payload (carry.js).
export async function fetchAll(accounts, fetchRows, net, { last = null } = {}) {
  const settled = await Promise.allSettled(accounts.map(async (a) => {
    const value = await fetchRows(a, net);
    return Array.isArray(value) ? { rows: value } : value;
  }));
  if (accounts.length && !settled.some((s) => s.status === 'fulfilled') && settled.some((s) => s.status === 'rejected')) {
    throw new Error('posts: all account fetches failed');
  }
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const answers = withCarried(accounts.map((a) => a.id), settled, last, nowSec);
  const vm = mapPosts(answers.map((a) => a.rows), nowMs);
  return { ...vm, got: gotTimes(answers, nowSec), ...feedAge(vm.items, answers) };
}
