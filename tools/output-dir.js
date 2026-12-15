// Where a build script may write, shared by the two that wipe their output
// first: tools/build-frontdoor.js (dist/frontdoor) and tools/stage-site.js
// (dist/site).
//
// The output directory is emptied before anything is copied, so only two kinds
// are accepted: the script's own default under dist/, and a directory wholly
// outside the repo that does not hold it either (the tests build into temp
// dirs so they never clobber a staged dist/). Everything else in the repo is
// source (`site`, `worker`, `.git`, `.`), and a relative argument resolves
// against the repo, not the caller's cwd, so a stray `site` would have wiped
// site/. The comparison is on path segments, not string prefixes (/a/b is not
// inside /a/bc), and on real paths: a symlink or a differently-cased spelling
// (macOS disks ignore case) can name a repo directory without looking like
// one. A path that does not exist yet is judged by its nearest existing
// ancestor. A refusal exits the process with status 1 before anything is
// touched.
import { existsSync, realpathSync } from 'node:fs';
import { resolve, dirname, basename, relative, isAbsolute, sep } from 'node:path';

const real = (p) => {
  const rest = [];
  while (!existsSync(p)) {
    rest.unshift(basename(p));
    p = dirname(p);
  }
  return resolve(realpathSync.native(p), ...rest);
};
const within = (dir, p) => {
  const rel = relative(dir, p);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
};

// `label` names the build in the refusal ("front door only builds into ...").
export function outputDir(repo, arg, fallback, label) {
  const out = resolve(repo, arg ?? fallback);
  if (out === resolve(repo, fallback)) {
    // The default is trusted by NAME only if it is also the default on disk: a
    // symlinked dist/ could point the wipe back into the source tree.
    if (real(out) !== resolve(real(repo), fallback)) {
      console.error(`${label}: ${fallback} resolves outside its own place in the repo (a symlink?), refusing:`, real(out));
      process.exit(1);
    }
  } else {
    const [realRepo, realOut] = [real(repo), real(out)];
    if (within(realRepo, realOut) || within(realOut, realRepo)) {
      console.error(`${label} only builds into ${fallback} or a directory outside the repo, not:`, out);
      process.exit(1);
    }
  }
  return out;
}
