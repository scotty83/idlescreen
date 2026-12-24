// Assemble the public homepage, guide, and terms on the public Pages origin.
// The homepage lives outside site/ so the board app keeps its own index.html.
// The public site pre-renders the navigation that /info enhances on app hosts.
// npm run docs:stage adds the Astro docs after this script.
// The explicit copy list protects the guide. The homepage's module graph is
// resolved by esbuild, and both pages pass the local link check below.
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { navigation } from '../site/js/navigation.js';
import { outputDir } from './output-dir.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// An optional output directory, for the tests (test/frontdoor.test.js builds
// into a temp dir so it never clobbers a staged dist/). The directory is wiped
// before anything is copied, so tools/output-dir.js refuses anything in the
// repo except the default dist/frontdoor.
const out = outputDir(repo, process.argv[2], 'dist/frontdoor', 'front door');

const FILES = [
  // [source under site/, destination under dist/frontdoor/]
  // Keep /info and cached /info.html links working, including every fragment.
  ['info.html', 'widgets.html'],
  ['info.html', 'info.html'],
  // Keep the same Terms content on both hosts. Only the public site
  // replaces the app's standalone navigation below.
  ['terms.html', 'terms.html'],
  // The same bytes the app hosts serve: allow everything, name the sitemaps.
  // sitemap.xml itself is not copied; it is written below from these pages.
  ['robots.txt', 'robots.txt'],
  ['css/info.css', 'css/info.css'],
  ['css/navigation.css', 'css/navigation.css'],
  ['js/navigation.js', 'js/navigation.js'],
  ['js/info.js', 'js/info.js'],
  // info.js also imports the wordmark's power-tittle probe, shared
  // with the board shell. Nothing in index.html references it, so only the
  // module-import guard below can catch it going missing.
  ['js/tittle-probe.js', 'js/tittle-probe.js'],
  ['data/changelog.json', 'data/changelog.json'], // also the health probe
  // Icon filenames track site/assets and the guide's <link rel="icon">; they
  // are brand-named, so a rename on either side has to land on both.
  ['assets/idlescreen-quad.svg', 'assets/idlescreen-quad.svg'],
  ['assets/idlescreen-favicon-32.png', 'assets/idlescreen-favicon-32.png'],
  ['assets/idlescreen-icon-180.png', 'assets/idlescreen-icon-180.png'],
  // Every superseded set still ships, and the list only ever grows. The front
  // door caches normally (that is its point), so HTML cached under an earlier
  // name keeps resolving its icons until it expires instead of 404ing them —
  // and Pages propagates PER-ASSET, so a copy that stops shipping goes missing
  // while the page that references it is still being served.
  ['assets/unsleep-quad.svg', 'assets/unsleep-quad.svg'],
  ['assets/unsleep-favicon-32.png', 'assets/unsleep-favicon-32.png'],
  ['assets/unsleep-icon-180.png', 'assets/unsleep-icon-180.png'],
  ['assets/quadrille-favicon-32.png', 'assets/quadrille-favicon-32.png'],
  ['assets/quadrille-icon-180.png', 'assets/quadrille-icon-180.png'],
];
const DIRS = [['assets/info', 'assets/info']];

// Name the missing sources before copying. cpSync would fail anyway, but on
// the first one and with a bare ENOENT path; a renamed asset set is worth a
// sentence that says which side of the rename is out of step.
const absent = [...FILES.map(([s]) => s), ...DIRS.map(([s]) => s)].filter((s) => !existsSync(resolve(repo, 'site', s)));
if (absent.length) {
  console.error('front door cannot find these under site/:', absent);
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [src, dest] of FILES) {
  const to = resolve(out, dest);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(resolve(repo, 'site', src), to);
}
for (const [src, dest] of DIRS) {
  cpSync(resolve(repo, 'site', src), resolve(out, dest), { recursive: true });
}

const { buildHome } = await import('../frontdoor/build.js');
const generated = await buildHome(repo, out);
for (const page of ['widgets.html', 'info.html', 'terms.html']) {
  const file = resolve(out, page);
  let html = readFileSync(file, 'utf8');
  const fallback = /<nav class="nav"[^>]*>[\s\S]*?<\/nav>/;
  if (!fallback.test(html)) throw new Error('Missing navigation in ' + page);
  const terms = page === 'terms.html';
  if (terms) {
    // Keep the app's copy script-free. On the public host, use the same
    // menu behavior as the guide and release notes, including Escape.
    html = html.replace('</head>', '<link rel="stylesheet" href="css/navigation.css?v=1">\n</head>')
      .replace('</body>', '<script src="js/info.js?v=nav-1" type="module"></script>\n</body>');
  }
  writeFileSync(file, html.replace(fallback, navigation(terms ? 'terms' : 'widgets')));
}
const updates = readFileSync(resolve(repo, 'frontdoor/whats-new.html'), 'utf8');
writeFileSync(resolve(out, 'whats-new.html'), updates.replace('<!-- site navigation -->', navigation('updates')));
const pages = ['index.html', 'whats-new.html', ...FILES.map(([, d]) => d).filter((d) => d.endsWith('.html'))];
const shipped = new Set([...FILES.map(([, d]) => d), 'index.html', 'whats-new.html', ...generated]);
const missing = pages.flatMap((page) => {
  const html = readFileSync(resolve(out, page), 'utf8');
  // Only the path names a file. Cache versions and fragments stay in the URL.
  return [...html.matchAll(/(?:href|src)="([^"?#]+)[^"]*"/g)]
    .map((m) => m[1])
    .filter((r) => r !== '/docs/') // staged separately by Astro
    .map((r) => r === '/' ? 'index.html' : r.replace(/^\//, ''))
    .filter((r) => !/^https?:/.test(r) && !shipped.has(r) && !shipped.has(r + '.html')
      && !(r.startsWith('assets/info/') && existsSync(resolve(out, r))))
    .map((r) => r + ' (from ' + page + ')');
});
if (missing.length) {
  console.error('front door references files it does not ship:', missing);
  process.exit(1);
}

// The same guard one level down, because the scan above cannot see it. The
// guide's script is an ES MODULE, and a module's imports are requests the front
// door has to answer just as much as a <script src> is, but they live in the
// JavaScript, not in the HTML, so a shared module extracted out of info.js
// would 404 on this origin with every test and every HTML reference still
// green. That is the exact "broken page with a green build" this file exists to
// prevent, so relative specifiers get resolved against each shipped module's
// own destination and checked against the list too. Bare and absolute
// specifiers are somebody else's problem by construction: only a leading dot
// can name a file this build is responsible for.
const RELATIVE_IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.[^'"]+)['"]/g;
const unshipped = FILES.filter(([, d]) => d.endsWith('.js')).flatMap(([, dest]) => {
  const src = readFileSync(resolve(out, dest), 'utf8');
  return [...src.matchAll(RELATIVE_IMPORT)]
    .map((m) => posix.resolve('/', posix.dirname(dest), m[1]).slice(1))
    .filter((r) => !FILES.some(([, d]) => d === r))
    .map((r) => `${r} (imported by ${dest})`);
});
if (unshipped.length) {
  console.error('front door modules import files it does not ship:', unshipped);
  process.exit(1);
}

// Every page names its home, and the sitemap is those homes. The same bytes
// answer on idlescreen.io, unsleep.io and the app hosts, and with no declared
// home Google indexed the oldest copy, so each shipped page carries a
// canonical link into idlescreen.io that has to land on a page this build
// ships (Pages serves /terms from terms.html and / from index.html). The
// sitemap is the de-duplicated set of those links.
// No <lastmod>: this script copies files, and neither the build
// time nor CI's one-commit shallow clone can say when a page last changed.
const ORIGIN = 'https://idlescreen.io';
const CANONICAL = /<link rel="canonical" href="([^"]*)"\s*\/?>/;
const homes = [];
const unhomed = [];
for (const page of pages) {
  const href = CANONICAL.exec(readFileSync(resolve(out, page), 'utf8'))?.[1];
  const path = href?.startsWith(`${ORIGIN}/`) ? href.slice(ORIGIN.length) : '';
  const file = path.endsWith('/') ? `${path.slice(1)}index.html` : `${path.slice(1)}.html`;
  if (!path || !pages.includes(file)) unhomed.push(`${page} (canonical: ${href ?? 'none'})`);
  else if (!homes.includes(href)) homes.push(href);
}
if (unhomed.length) {
  console.error(`front door pages without a canonical ${ORIGIN} page it ships:`, unhomed);
  process.exit(1);
}
writeFileSync(
  resolve(out, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + homes.map((u) => `  <url><loc>${u}</loc></url>\n`).join('')
    + '</urlset>\n',
);

// The framing headers the app sends from site/_headers, and nothing else from
// that file: its `Cache-Control: no-cache` is exactly what the front door
// exists to avoid. Browsers only enforce frame-ancestors
// from the HTTP headers, so without this file any site could frame the guide. The rule is `/*`, so it also covers the docs that
// docs:stage copies into docs/ afterwards (that step replaces only docs/, and
// Pages reads _headers from the root alone). test/frontdoor.test.js holds the
// two files to the same lines.
const FRAMING = ["Content-Security-Policy: frame-ancestors 'self'", 'X-Frame-Options: SAMEORIGIN'];
writeFileSync(
  resolve(out, '_headers'),
  '# Written by tools/build-frontdoor.js; the same framing rule as site/_headers.\n'
    + '/*\n'
    + FRAMING.map((h) => `  ${h}\n`).join(''),
);
console.log(`front door assembled: ${FILES.length} files + homepage + assets/info + sitemap + _headers (${homes.length} pages) -> ${out}`);
