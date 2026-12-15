// What production is sent. `deploy:site` publishes a staged copy of site/
// (tools/stage-site.js), not site/ itself, so the audit harnesses stay on
// localhost and beta and off the origin that holds every board's config; and
// every page goes out with headers that stop other sites from framing it.
// These run the real staging script into a temp dir, because what matters is
// the bytes that ship.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, statSync,
  cpSync, mkdirSync, writeFileSync, realpathSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { headerRules, FRAMING } from './helpers/headers.js';

const repo = process.cwd();
const read = (p) => readFileSync(resolve(repo, p), 'utf8');
const HARNESSES = ['_audit.html', '_overlay-audit.html', '_settings-audit.html'];
// The harnesses plus the one file only a harness loads (_audit.html's
// worst-case fixtures). demo/fixtures.js is NOT here: the board's demo mode
// imports it.
const EXCLUDED = [...HARNESSES, 'demo/fixtures-full.js'];

// Every file under a directory, as forward-slash paths relative to it.
const files = (dir) => readdirSync(dir, { recursive: true })
  .filter((p) => statSync(join(dir, p)).isFile())
  .map((p) => p.split(sep).join('/'))
  .sort();

describe('site/_headers', () => {
  const rules = headerRules(read('site/_headers'));

  it('sends the framing restriction on every path, as real headers', () => {
    // Every page's <meta> CSP says frame-ancestors 'none', which browsers
    // ignore in a meta tag, so until these lines existed any site could frame
    // the app.
    for (const header of FRAMING) expect(rules['/*']).toContainEqual(header);
  });

  it('keeps the header CSP to frame-ancestors alone', () => {
    // A header-delivered policy is enforced alongside each page's meta policy,
    // so any other directive here would bind every page on top of its own.
    // The rest of the policy lives in the pages, once.
    const csp = rules['/*'].filter(([name]) => name === 'Content-Security-Policy');
    expect(csp).toEqual([['Content-Security-Policy', "frame-ancestors 'self'"]]);
  });

  it('keeps the cache rules the boards depend on', () => {
    expect(rules['/*']).toContainEqual(['Cache-Control', 'no-cache']);
    expect(rules['/version.json']).toEqual([['Cache-Control', 'no-store']]);
  });
});

describe('the staged production copy', () => {
  let out;
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'stage-site-'));
    execFileSync(process.execPath, ['tools/stage-site.js', out], { cwd: repo, stdio: 'pipe' });
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('leaves out the audit harnesses and the file only they load', () => {
    for (const p of EXCLUDED) expect(existsSync(join(out, p)), p).toBe(false);
  });

  it('ships the app, its headers and its version file', () => {
    for (const p of [
      'index.html',
      '_headers',
      'version.json',
      'js/main.js',
      'js/bootguard.js',
      'css/main.css',
      'data/changelog.json',
      'terms.html',
      'demo/fixtures.js',
    ]) {
      expect(existsSync(join(out, p)), p).toBe(true);
    }
    expect(readFileSync(join(out, '_headers'), 'utf8')).toBe(read('site/_headers'));
  });

  it('ships everything else in site/, byte for byte', () => {
    // The exact file set, not just a count, so a dropped dotfile or underscore
    // file shows up by name. Both sides are read from disk at test time, so
    // untracked work in progress under site/ appears on both and cancels out.
    const source = files(resolve(repo, 'site'));
    const staged = files(out);
    expect(staged).toEqual(source.filter((p) => !EXCLUDED.includes(p)));
    expect(staged).toHaveLength(source.length - EXCLUDED.length);
    for (const p of staged) {
      expect(readFileSync(join(out, p)).equals(readFileSync(resolve(repo, 'site', p))), p).toBe(true);
    }
  });

  it('takes the commit stamp in the staged copy, never in site/', () => {
    const before = read('site/version.json');
    const run = spawnSync(process.execPath, ['tools/stamp-version.js', out], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, CF_PAGES_COMMIT_SHA: '0123456789abcdef0123' },
    });
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(join(out, 'version.json'), 'utf8')).toBe('{ "version": "0123456789ab" }\n');
    expect(read('site/version.json')).toBe(before);
  });
});

describe('deploy:site', () => {
  const script = JSON.parse(read('package.json')).scripts['deploy:site'];

  it('stages, stamps the staged copy, then publishes it with the same wrangler arguments', () => {
    expect(script).toBe(
      'node tools/stage-site.js'
        + ' && CF_PAGES_COMMIT_SHA=$(git rev-parse HEAD) node tools/stamp-version.js dist/site'
        + ' && wrangler pages deploy dist/site --project-name signage --branch main --commit-dirty=true',
    );
  });

  it('stages under dist/, which git ignores', () => {
    expect(read('.gitignore').split('\n')).toContain('dist/');
  });
});

describe('the staging script guards what it wipes and what it drops', () => {
  // Same sandbox approach as test/frontdoor.test.js: a COPY of the scripts in a
  // temp repo, so a guard that lets something through damages sandbox files,
  // never this checkout's.
  let box;
  let sandbox;
  beforeEach(() => {
    box = realpathSync(mkdtempSync(join(tmpdir(), 'stage-site-guard-')));
    sandbox = join(box, 'repo-x');
    cpSync(resolve(repo, 'site'), join(sandbox, 'site'), { recursive: true });
    mkdirSync(join(sandbox, 'tools'));
    for (const f of ['stage-site.js', 'output-dir.js']) cpSync(resolve(repo, 'tools', f), join(sandbox, 'tools', f));
  });
  afterEach(() => rmSync(box, { recursive: true, force: true }));

  const stage = (...args) => spawnSync(process.execPath, ['tools/stage-site.js', ...args], { cwd: sandbox, encoding: 'utf8' });

  it('refuses the default when dist is a symlink back into the repo, and deletes nothing', () => {
    // dist -> the repo root makes dist/site the real site/, which the wipe
    // would then empty before copying from it.
    symlinkSync(sandbox, join(sandbox, 'dist'), 'dir');
    const before = files(join(sandbox, 'site'));
    const run = stage();
    expect(run.status, run.stdout).toBe(1);
    expect(run.stderr).toContain('refusing');
    expect(files(join(sandbox, 'site'))).toEqual(before);
    rmSync(join(sandbox, 'dist'));
  });

  it('refuses to stage into site/ and deletes nothing', () => {
    const before = files(join(sandbox, 'site'));
    const run = stage('site');
    expect(run.status, run.stdout).toBe(1);
    expect(run.stderr).toContain('site staging only builds into dist/site or a directory outside the repo');
    expect(files(join(sandbox, 'site'))).toEqual(before);
  });

  it('stages into the default dist/site', () => {
    const run = stage();
    expect(run.status, run.stderr).toBe(0);
    expect(existsSync(join(sandbox, 'dist/site/index.html'))).toBe(true);
    expect(existsSync(join(sandbox, 'dist/site/_audit.html'))).toBe(false);
  });

  it('fails when a shipped page starts loading a file it leaves out', () => {
    // Otherwise production would 404 that file with every test green.
    writeFileSync(join(sandbox, 'site/js/leak.js'), "import { fullVMs } from '../demo/fixtures-full.js';\n");
    const run = stage();
    expect(run.status, run.stdout).toBe(1);
    expect(run.stderr).toContain('demo/fixtures-full.js (referenced by js/leak.js)');
  });

  it('fails when an excluded harness is renamed, instead of shipping it', () => {
    cpSync(join(sandbox, 'site/_audit.html'), join(sandbox, 'site/_card-audit.html'));
    rmSync(join(sandbox, 'site/_audit.html'));
    const run = stage();
    expect(run.status, run.stdout).toBe(1);
    expect(run.stderr).toContain('_audit.html');
  });
});
