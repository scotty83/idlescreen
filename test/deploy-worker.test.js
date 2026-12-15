// The worker deploy is path-filtered (.github/workflows/deploy-worker.yml), but
// the worker bundle is not only worker/: wrangler follows its relative imports
// out into site/js (ferry.js decodes with site/js/gtfs.js, scores.js maps with
// site/js/espn-scores.js). A change to one of those alone used to deploy the
// site and leave the worker running the old copy. This walks the real imports
// from the worker's entry, the way the bundler does, and fails when a file the
// worker ships is outside the filter.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const repo = process.cwd();
const read = (p) => readFileSync(resolve(repo, p), 'utf8');

// Every relative specifier a module names: static imports and re-exports
// (`import … from`, `export … from`, a bare `import '…'`) and dynamic import().
// Bare specifiers are packages, which npm ci supplies, not files in the repo.
const SPECIFIERS = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.{1,2}\/[^'"]+)\1/g;

// Repo-relative, forward-slash paths of every file the module at `entry`
// pulls in, itself included.
function bundleFiles(entry) {
  const seen = new Set();
  const walk = (abs) => {
    const rel = relative(repo, abs).split(sep).join('/');
    if (seen.has(rel)) return;
    expect(existsSync(abs), `${rel} is imported but does not exist`).toBe(true);
    seen.add(rel);
    for (const [, , spec] of read(rel).matchAll(SPECIFIERS)) walk(resolve(dirname(abs), spec));
  };
  walk(resolve(repo, entry));
  return [...seen].sort();
}

// The `paths:` list under on.push, either inline (`paths: ['worker/**']`) or
// one `- 'glob'` per line.
function pushPaths(yml) {
  const inline = /^\s+paths:\s*\[([^\]]*)\]/m.exec(yml);
  if (inline) return inline[1].split(',').map((g) => g.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => /^\s+paths:\s*$/.test(l));
  expect(start, 'deploy-worker.yml has a paths: list').toBeGreaterThan(-1);
  const out = [];
  for (const line of lines.slice(start + 1)) {
    const m = /^\s+-\s*['"]?([^'"#\s]+)['"]?\s*$/.exec(line);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

// GitHub's filter globs, as far as this list uses them: a trailing /** covers
// everything beneath, anything else is an exact path.
const covers = (glob, file) => (glob.endsWith('/**') ? file.startsWith(glob.slice(0, -2)) : glob === file);

describe('the worker deploy path filter', () => {
  const main = /^main\s*=\s*"([^"]+)"/m.exec(read('worker/wrangler.toml'))[1];
  const files = bundleFiles(`worker/${main}`);
  const paths = pushPaths(read('.github/workflows/deploy-worker.yml'));

  it('walks the real import graph (finds the site modules the worker borrows)', () => {
    // Guards the walk itself: a regex that matched nothing would pass below.
    expect(files).toContain('worker/src/index.js');
    expect(files).toContain('worker/src/ferry.js');
    expect(files).toContain('site/js/gtfs.js');
    expect(files).toContain('site/js/espn-scores.js');
  });

  it('covers every file the worker bundles', () => {
    const missed = files.filter((f) => !paths.some((g) => covers(g, f)));
    expect(missed).toEqual([]);
  });

  it('lists each outside file on its own, not by a wider glob', () => {
    // A glob like site/** would also satisfy the test above, and redeploy the
    // worker on every site change.
    for (const f of files.filter((x) => !x.startsWith('worker/'))) expect(paths).toContain(f);
  });
});
