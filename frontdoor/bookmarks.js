// Only forward old guide targets. Future homepage fragments stay on the homepage.
const guideIds = new Set([
  'top',
  'board',
  'yours',
  'modes',
  'widgets',
  'commute',
  'weather',
  'markets',
  'sports',
  'news',
  'images',
  'extras',
  'reference',
  'screensavers',
]);

export function guideBookmark({ hash, search }) {
  if (hash === '#whatsnew' || hash === '#log') return 'whats-new' + search + '#whatsnew';
  return guideIds.has(hash.slice(1)) ? 'widgets' + search + hash : null;
}
