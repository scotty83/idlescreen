// Stage the production app from site/ into dist/site, minus the audit harnesses.
//
// `npm run deploy:site` publishes this directory, not site/ itself, to the
// `signage` Pages project (idlescreen.app, unsleep.app, roomboard.app). The
// harnesses under site/ (README, "Audit harnesses") are developer pages with
// inline scripts that take their input from the query string, and production
// is the origin that holds every board's saved config, so they have no
// business being served there. They stay in site/ because that is where they
// work: opened locally, and on beta, which serves site/ as is through the root
// wrangler.jsonc and never runs this script.
//
// The copy is everything EXCEPT an explicit list, the inverse of
// build-frontdoor.js's explicit include list, because here the whole app is
// the product and a forgotten file is the failure to fear. So dotfiles and
// underscore files (_headers above all) are copied like anything else, and
// only the paths named below are left out.
//
// The version stamp is applied to the staged copy afterwards by
// `node tools/stamp-version.js dist/site`, so a deploy never writes into the
// working tree.
import { cpSync, mkdirSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, relative, sep, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { outputDir } from './output-dir.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = resolve(repo, 'site');
// An optional output directory, for the tests (test/stage-site.test.js stages
// into a temp dir). The directory is wiped first, so tools/output-dir.js
// refuses anything in the repo except the default dist/site.
const out = outputDir(repo, process.argv[2], 'dist/site', 'site staging');

// Paths under site/ that production does not get. A file belongs here only if
// nothing but a harness loads it: demo/fixtures.js stays, because main.js
// imports it for the board's demo mode, while demo/fixtures-full.js is the
// worst-case data only _audit.html imports.
const EXCLUDE = [
  '_audit.html',
  '_overlay-audit.html',
  '_settings-audit.html',
  'demo/fixtures-full.js',
];

// A renamed harness would otherwise ship silently under its new name.
const absent = EXCLUDE.filter((p) => !existsSync(resolve(site, p)));
if (absent.length) {
  console.error('site staging cannot find these excluded paths under site/ (renamed? update EXCLUDE):', absent);
  process.exit(1);
}

const rel = (p) => relative(site, p).split(sep).join('/');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(site, out, { recursive: true, filter: (src) => !EXCLUDE.includes(rel(src)) });

// Guard: nothing that ships may reference a file this build leaves out, or
// production would 404 it with every test green. That is what makes EXCLUDE
// safe to keep: the day main.js (or any page) starts loading a harness-only
// file, the deploy fails here instead. HTML is checked for src/href, and every
// shipped module for relative imports, static or dynamic, resolved against the
// file's own location the way build-frontdoor.js resolves them.
const RELATIVE_IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.[^'"]+)['"]/g;
const HTML_REF = /(?:href|src)="([^"#:?][^"#?]*)"/g;
const shipped = readdirSync(out, { recursive: true })
  .map((p) => p.split(sep).join('/'))
  .filter((p) => /\.(html|js)$/.test(p));
const dangling = shipped.flatMap((file) => {
  const src = readFileSync(resolve(out, file), 'utf8');
  const refs = [...src.matchAll(RELATIVE_IMPORT), ...(file.endsWith('.html') ? src.matchAll(HTML_REF) : [])];
  return refs
    .map((m) => posix.resolve('/', posix.dirname(file), m[1]).slice(1))
    .filter((r) => EXCLUDE.includes(r))
    .map((r) => `${r} (referenced by ${file})`);
});
if (dangling.length) {
  console.error('site staging leaves out files that shipped pages still load:', dangling);
  process.exit(1);
}

console.log(`site staged without ${EXCLUDE.join(', ')} -> ${out}`);
