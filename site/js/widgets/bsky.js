// Followed Bluesky accounts — short-form, high-cadence social stream.

import { renderHeadlines } from './newscore.js';
export { retimeHeadlines as retime } from './newscore.js'; // the ages move between fetches
import { fetchBskyRows, fetchAll } from './posts.js';
import { settingName } from '../card.js';

export const meta = {
  id: 'bsky', title: 'Bluesky', refreshMs: 10 * 60 * 1000,
  // The label too: each saved row carries its account's label as it was when
  // fetched (posts.js), so a relabelled one is a different payload.
  cacheInputs: (cfg) => ({ handles: (cfg?.bsky?.handles ?? []).map((h) => ({ id: h.id, label: h.label })) }),
  noun: 'posts',
  settingLabel: (cfg) => settingName((cfg?.bsky?.handles ?? []).map((h) => h.label), 'accounts'),
};

export function render(el, vm, _cfg, { nowMs } = {}) {
  renderHeadlines(el, vm, { widgetId: 'bsky', title: meta.title, nowMs, emptyHint: 'Add accounts in Settings → Bluesky' });
}

export async function fetchData(cfg, net, { last = null } = {}) {
  return fetchAll(cfg.bsky?.handles ?? [], fetchBskyRows, net, { last });
}
