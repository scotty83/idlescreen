// Markets/finance headlines from selectable outlets. Reuses the shared news
// engine (newscore.js); non-CORS feeds go through the Worker proxy.
import { renderHeadlines, fetchHeadlines } from './newscore.js';
export { retimeHeadlines as retime } from './newscore.js'; // the ages move between fetches
import { viaSettings } from '../util.js';
import { settingName } from '../card.js';

export const meta = {
  id: 'marketsnews', title: 'Markets News', refreshMs: 10 * 60 * 1000,
  cacheInputs: (cfg) => ({ sources: sourceIds(cfg) }),
  noun: 'headlines',
  settingLabel: (cfg) => settingName(sourceIds(cfg).map((id) => SOURCE_BY_ID[id]?.[1]), 'sources'),
};

// The feeds the card reads: the picked ones, else the default set.
function sourceIds(cfg) {
  return cfg?.marketsnews?.sources?.length ? cfg.marketsnews.sources : DEFAULT_MARKET_SOURCES;
}

// [id, label, kind, url-or-proxy-id, audience]
export const MARKET_SOURCES = [
  ['mw', 'MarketWatch', 'proxy', 'marketwatch', 'Professional'],
  ['wsj-markets', 'WSJ Markets', 'proxy', 'wsj-markets', 'Professional'],
  ['ft-markets', 'FT Markets', 'proxy', 'ft-markets', 'Professional'],
  ['sa', 'Seeking Alpha', 'proxy', 'seekingalpha', 'Professional'],
  ['cnbc', 'CNBC', 'proxy', 'cnbc', 'General'],
  ['nyt-business', 'NYT Business', 'direct', 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml', 'General'],
  ['yahoo-finance', 'Yahoo Finance', 'proxy', 'yahoo-finance', 'General'],
];
export const DEFAULT_MARKET_SOURCES = ['mw', 'wsj-markets', 'ft-markets', 'cnbc', 'nyt-business', 'yahoo-finance'];
const SOURCE_BY_ID = Object.fromEntries(MARKET_SOURCES.map((s) => [s[0], s]));

export function render(el, vm, _cfg, { nowMs } = {}) {
  renderHeadlines(el, vm, { widgetId: 'marketsnews', title: meta.title, nowMs, emptyHint: `No markets news yet. Tap here to pick sources or ${viaSettings('Markets News')}` });
}
export async function fetchData(cfg, net, { last = null } = {}) {
  return fetchHeadlines(sourceIds(cfg), SOURCE_BY_ID, net, { last });
}
