// Decides whether a push to main deploys the API worker (the deploy-worker job
// in .github/workflows/test.yml).
//
// The worker bundle is not only worker/: wrangler follows its relative imports
// out into site/js (ferry.js decodes with site/js/gtfs.js, scores.js maps with
// site/js/espn-scores.js, alerts.js ranks with site/js/alert-rank.js, rail.js
// builds the LIRR and Metro-North boards with site/js/rail-map.js and
// site/js/alert-filter.js and names their stations from site/data, weather.js
// asks its upstreams with site/js/weather-sources.js), and
// package.json with package-lock.json pin the wrangler that builds it and the
// packages it bundles. A change to any of those ships a different worker, so
// each is listed here one by one.
// test/deploy-worker.test.js walks the worker's real imports and fails when a
// file it bundles is missing from this list.
//
// The comparison is against the previous ci run on main, which the workflow
// hands in only if that run was green. After a red one production may hold
// either worker (the tests failed before it shipped, or it shipped and another
// deploy failed), so the workflow passes no base and the worker deploys.
//
// Usage: node tools/worker-changed.js <base-sha>
// Prints the decision and why, and writes deploy=true|false to $GITHUB_OUTPUT
// when that is set. Every doubt deploys: no base (the lookup failed, or the
// previous run was not green), a base that is not a commit SHA, or any git
// error (a base that is no longer in the history). Deploying a worker that did
// not change costs a minute of CI; skipping one that did leaves production
// running old code with nothing to say so.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Repo-relative paths. A trailing /** covers everything beneath; anything else
// is one exact file, never a wider glob (site/** would redeploy the worker on
// every site change).
export const WORKER_PATHS = Object.freeze([
  'worker/**',
  'site/js/gtfs.js',
  'site/js/espn-scores.js',
  'site/js/alert-rank.js',
  'site/js/alert-filter.js',
  'site/js/rail-map.js',
  'site/js/weather-sources.js',
  'site/data/stations-lirr.json',
  'site/data/stations-mnr.json',
  'package.json',
  'package-lock.json',
]);

const covers = (glob, file) => (glob.endsWith('/**') ? file.startsWith(glob.slice(0, -2)) : glob === file);

export const touchesWorker = (file) => WORKER_PATHS.some((glob) => covers(glob, file));

// CI hands in the full 40 characters; a short SHA is accepted for local runs,
// and one git cannot resolve fails the diff, which deploys.
const SHA = /^[0-9a-f]{7,40}$/;

// The files changed between `base` and HEAD. Arguments go to git as an array,
// never through a shell, so a base sha cannot smuggle a command in.
const gitDiff = (base) =>
  execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    .split('\n').filter(Boolean);

// { deploy, reason }. `diff` is injectable for the tests.
export function decide(base, { diff = gitDiff } = {}) {
  const sha = String(base ?? '').trim();
  if (!sha || sha === 'null') return { deploy: true, reason: 'no green previous ci run on main to compare with' };
  if (!SHA.test(sha)) return { deploy: true, reason: `base ${JSON.stringify(sha)} is not a commit SHA` };
  let files;
  try {
    files = diff(sha);
  } catch (err) {
    const why = String(err?.stderr || err?.message || err).trim().split('\n')[0];
    return { deploy: true, reason: `git diff against ${sha.slice(0, 12)} failed (${why})` };
  }
  const hits = files.filter(touchesWorker);
  return hits.length
    ? { deploy: true, reason: `worker files changed since ${sha.slice(0, 12)}: ${hits.join(', ')}` }
    : { deploy: false, reason: `none of the ${files.length} files changed since ${sha.slice(0, 12)} is in the worker bundle` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { deploy, reason } = decide(process.argv[2]);
  console.log(`worker-changed: deploy=${deploy} (${reason})`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `deploy=${deploy}\n`);
}
