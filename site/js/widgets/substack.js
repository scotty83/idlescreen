// Followed Substack publications — long-form essays, roughly weekly cadence,
// so they get their own card instead of being buried under social posts.

import { renderHeadlines } from './newscore.js';
export { retimeHeadlines as retime } from './newscore.js'; // the ages move between fetches
import { fetchSubstackRows, fetchAll } from './posts.js';
import { settingName } from '../card.js';

export const meta = {
  id: 'substack', title: 'Substack', refreshMs: 30 * 60 * 1000,
  // The label too: each saved row carries its publication's label as it was
  // when fetched (posts.js), so a relabelled one is a different payload.
  cacheInputs: (cfg) => ({ pubs: (cfg?.substack?.pubs ?? []).map((p) => ({ id: p.id, label: p.label })) }),
  noun: 'posts',
  settingLabel: (cfg) => settingName((cfg?.substack?.pubs ?? []).map((p) => p.label), 'publications'),
};

export function render(el, vm, _cfg, { nowMs } = {}) {
  renderHeadlines(el, vm, { widgetId: 'substack', title: meta.title, nowMs, emptyHint: 'Add publications in Settings → Substack' });
}

export async function fetchData(cfg, net, { last = null } = {}) {
  return fetchAll(cfg.substack?.pubs ?? [], fetchSubstackRows, net, { last });
}
