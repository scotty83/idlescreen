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
  'whatsnew',
  'log',
]);

export function guideBookmark({ hash, search }) {
  return guideIds.has(hash.slice(1)) ? 'info.html' + search + hash : null;
}
