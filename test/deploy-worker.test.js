// The worker deploys only when a file in its bundle changed (the deploy-worker
// job in .github/workflows/test.yml, deciding through tools/worker-changed.js).
// The bundle is not only worker/: wrangler follows its relative imports out
// into site/js (ferry.js decodes with site/js/gtfs.js, scores.js maps with
// site/js/espn-scores.js). A change to one of those alone used to deploy the
// site and leave the worker running the old copy. This walks the real imports
// from the worker's entry, the way the bundler does, and fails when a file the
// worker ships is outside the list.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { WORKER_PATHS, touchesWorker, decide } from '../tools/worker-changed.js';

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

describe('the worker deploy path list', () => {
  const main = /^main\s*=\s*"([^"]+)"/m.exec(read('worker/wrangler.toml'))[1];
  const files = bundleFiles(`worker/${main}`);

  it('walks the real import graph (finds the site modules the worker borrows)', () => {
    // Guards the walk itself: a regex that matched nothing would pass below.
    expect(files).toContain('worker/src/index.js');
    expect(files).toContain('worker/src/ferry.js');
    expect(files).toContain('site/js/gtfs.js');
    expect(files).toContain('site/js/espn-scores.js');
    expect(files).toContain('site/js/alert-rank.js');
    expect(files).toContain('site/js/rail-map.js');
    expect(files).toContain('site/js/alert-filter.js');
    expect(files).toContain('site/js/weather-sources.js');
    expect(files).toContain('site/data/stations-lirr.json');
    expect(files).toContain('site/data/stations-mnr.json');
    // The rail routes borrow the pure alert filter, not the card-side module
    // that renders banners (it pulls in util.js and the page helpers).
    expect(files).not.toContain('site/js/transit-alerts.js');
  });

  it('covers every file the worker bundles', () => {
    expect(files.filter((f) => !touchesWorker(f))).toEqual([]);
  });

  it('lists each outside file on its own, not by a wider glob', () => {
    // A glob like site/** would also satisfy the test above, and redeploy the
    // worker on every site change.
    for (const f of files.filter((x) => !x.startsWith('worker/'))) expect(WORKER_PATHS).toContain(f);
    expect(WORKER_PATHS.filter((g) => g.includes('*'))).toEqual(['worker/**']);
  });

  it('includes the package manifest and lockfile, which pin wrangler and the bundled packages', () => {
    expect(touchesWorker('package.json')).toBe(true);
    expect(touchesWorker('package-lock.json')).toBe(true);
    // The docs site's own manifests are a separate tree the worker never sees.
    expect(touchesWorker('docs-site/package.json')).toBe(false);
    expect(touchesWorker('docs-site/package-lock.json')).toBe(false);
  });
});

describe('touchesWorker', () => {
  it('matches everything under worker/ and the borrowed site modules exactly', () => {
    for (const f of ['worker/src/index.js', 'worker/wrangler.toml', 'worker/src/deep/nested.js', 'site/js/gtfs.js', 'site/js/espn-scores.js', 'site/js/alert-rank.js']) {
      expect(touchesWorker(f), f).toBe(true);
    }
  });
  it('matches nothing else', () => {
    for (const f of ['site/js/main.js', 'site/js/gtfs.jsx', 'site/js/widgets/gtfs.js', 'workers/x.js', 'worker', 'test/worker/worker.test.js', 'README.md', '.github/workflows/test.yml']) {
      expect(touchesWorker(f), f).toBe(false);
    }
  });
});

describe('decide', () => {
  const base = 'a'.repeat(40);
  const diffOf = (files) => () => files;

  it('deploys when a worker file changed, and says which', () => {
    const out = decide(base, { diff: diffOf(['site/js/main.js', 'worker/src/f1.js']) });
    expect(out.deploy).toBe(true);
    expect(out.reason).toContain('worker/src/f1.js');
    expect(out.reason).not.toContain('site/js/main.js');
  });

  it('deploys on a lockfile-only change', () => {
    expect(decide(base, { diff: diffOf(['package-lock.json']) }).deploy).toBe(true);
  });

  it('skips when nothing in the bundle changed', () => {
    const out = decide(base, { diff: diffOf(['site/js/main.js', 'README.md']) });
    expect(out).toEqual({ deploy: false, reason: expect.stringContaining('none of the 2 files') });
  });

  it('deploys on any doubt: no base, a non-SHA base, or git failing', () => {
    const never = () => { throw new Error('must not diff'); };
    for (const b of [undefined, null, '', '  ', 'null']) expect(decide(b, { diff: never }).deploy, String(b)).toBe(true);
    for (const b of ['main', 'HEAD~1', '--output=/tmp/x', 'abc; rm -rf /', 'ABCDEF1']) expect(decide(b, { diff: never }).deploy, b).toBe(true);
    const failing = () => { throw Object.assign(new Error('x'), { stderr: 'fatal: bad object deadbeef\n' }); };
    const out = decide(base, { diff: failing });
    expect(out.deploy).toBe(true);
    expect(out.reason).toContain('fatal: bad object');
  });
});

describe('the worker-changed CLI', () => {
  // A throwaway repository: a base commit, then a commit per scenario.
  let dir;
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (files) => {
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
    return git('rev-parse', 'HEAD');
  };
  const run = (...args) => {
    const out = join(dir, '.gh-output');
    writeFileSync(out, '');
    const res = spawnSync(process.execPath, [resolve(repo, 'tools/worker-changed.js'), ...args], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out },
    });
    return { status: res.status, stdout: res.stdout, output: readFileSync(out, 'utf8') };
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'worker-changed-'));
    git('init', '-q');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('compares with the given base, not the previous commit', () => {
    const green = commit({ 'site/js/main.js': '1', 'worker/src/index.js': '1' });
    commit({ 'worker/src/index.js': '2' }); // a push that failed its tests
    commit({ 'site/js/main.js': '2' }); // the fix, a site file only
    const res = run(green);
    expect(res.status).toBe(0);
    expect(res.output).toBe('deploy=true\n');
    expect(res.stdout).toMatch(/deploy=true .*worker\/src\/index\.js/);
  });

  it('writes deploy=false when nothing in the bundle changed', () => {
    const green = git('rev-parse', 'HEAD');
    commit({ 'site/js/main.js': '3', 'README.md': 'x' });
    const res = run(green);
    expect(res.output).toBe('deploy=false\n');
    expect(res.stdout).toMatch(/deploy=false/);
  });

  it('writes deploy=true for a missing base or one the history does not hold', () => {
    expect(run().output).toBe('deploy=true\n');
    expect(run('').output).toBe('deploy=true\n');
    const unknown = run('0123456789abcdef0123456789abcdef01234567');
    expect(unknown.status).toBe(0);
    expect(unknown.output).toBe('deploy=true\n');
    expect(unknown.stdout).toMatch(/git diff .* failed/);
  });
});

describe('the deploy-worker job in test.yml', () => {
  const yml = read('.github/workflows/test.yml');
  // The job's own block: from its key to the next two-space job key.
  const job = /\n {2}deploy-worker:\n([\s\S]*?)(?=\n {2}\S|$)/.exec(yml)?.[1] ?? '';

  it('exists, and the old standalone workflow is gone', () => {
    expect(job).not.toBe('');
    expect(existsSync(resolve(repo, '.github/workflows/deploy-worker.yml'))).toBe(false);
  });

  it('waits for all three gates and runs on a push to main only', () => {
    expect(job).toMatch(/^ {4}needs: \[test-site, test-worker, build-docs\]$/m);
    expect(job).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main' && github\.event_name == 'push'$/m);
  });

  // A card may need a route the previous worker lacked, so the site must not
  // publish over a worker deploy that failed.
  it('the site deploy waits for it', () => {
    const site = /\n {2}deploy-site:\n([\s\S]*?)(?=\n {2}\S|$)/.exec(yml)?.[1] ?? '';
    expect(site).toMatch(/^ {4}needs: \[test-site, test-worker, build-docs, deploy-worker\]$/m);
  });

  it('decides through tools/worker-changed.js over the full history, with read-only permissions', () => {
    expect(job).toMatch(/fetch-depth: 0/);
    expect(job).toMatch(/run: node tools\/worker-changed\.js "\$BASE_SHA"/);
    // The base is the previous run and only if green: after a red one the
    // worker may or may not have shipped, so there is nothing to compare with.
    expect(job).toMatch(/gh run list --workflow test\.yml --branch main --event push --limit 20/);
    expect(job).toMatch(/select\(\.databaseId != \$GITHUB_RUN_ID\)\) \| max_by\(\.updatedAt\) \| select\(\.conclusion == \\"success\\"\)/);
    // Runs on one branch never overlap, so an older push cannot publish last.
    expect(yml).toMatch(/^concurrency:\n {2}group: ci-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: false$/m);
    expect(job).toMatch(/permissions:\n\s+contents: read\n\s+actions: read/);
  });

  it('deploys unless the decision is an explicit false, so a failed lookup still deploys', () => {
    expect(job).toMatch(/id: base\n\s+continue-on-error: true/);
    expect(job).toMatch(/id: changed\n\s+continue-on-error: true/);
    const deploy = /- if: (.+)\n\s+run: npm run deploy:worker/.exec(job);
    expect(deploy?.[1]).toBe("steps.changed.outputs.deploy != 'false'");
  });

  it('never interpolates an expression into a shell line, and uses no third-party actions', () => {
    for (const line of job.split('\n').filter((l) => /^\s+(run:|sha=|echo|if \[)/.test(l))) {
      expect(line, line).not.toMatch(/\$\{\{/);
    }
    for (const [, action] of yml.matchAll(/uses: ([^\s@]+)@/g)) expect(action).toMatch(/^actions\//);
  });
});
