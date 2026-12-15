// CI build command (Cloudflare Pages AND Workers Builds): stamps
// site/version.json with the deploy's commit SHA so boards (which poll
// version.json hourly) self-refresh after every merge. The commit SHA is
// exposed under different names by each platform — Pages: CF_PAGES_COMMIT_SHA
// (also what the manual `deploy:site` script sets from `git rev-parse HEAD`);
// Workers Builds: WORKERS_CI_COMMIT_SHA. Outside a CI build (none set) it exits
// without writing, so local runs never clobber the committed version.
//
// An optional argument names the directory to stamp instead of site/, resolved
// against the repo: `deploy:site` stamps its staged copy (dist/site, built by
// tools/stage-site.js), so a production deploy leaves the working tree alone.
// Workers Builds runs it bare and stamps site/ itself, which beta serves.
import { writeFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(repo, process.argv[2] ?? 'site', 'version.json');
const shown = relative(process.cwd(), target);

// First match wins; CF_PAGES first so the manual deploy:site keeps its behaviour.
const SHA_VARS = ['CF_PAGES_COMMIT_SHA', 'WORKERS_CI_COMMIT_SHA'];
const src = SHA_VARS.find((name) => process.env[name]);
if (!src) {
  console.log(`stamp-version: no commit SHA in env (checked ${SHA_VARS.join(', ')}) — leaving ${shown} untouched`);
  process.exit(0);
}
const version = process.env[src].slice(0, 12);
await writeFile(target, `{ "version": "${version}" }\n`);
console.log(`stamp-version: ${shown} -> ${version} (from ${src})`);
