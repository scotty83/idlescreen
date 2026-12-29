// What this board can take of the train window: whether it can run it at all,
// how large its pictures may be, and how sharp and how fast it turned out to
// run last time.

import { stepsFor } from './pacer.js';

const DAY = 86400000;

// Models that were tried and cannot. A Room Navigator draws eight frames a
// second of the plainest version there is (2026-12-27). Only a model that was
// tried belongs here: a new one gets its chance, and the pacer judges it.
const CANNOT = /RoomOS;[^)]*Room Navigator/i;
export const trainBarred = () => CANNOT.test(globalThis.navigator?.userAgent ?? '');

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

export function openContext(canvas) {
  const gl = canvas.getContext('webgl2', {
    // Smoothing and depth live in a target of our own.
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
  });
  if (!gl) return { why: 'no WebGL2' };
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  if (SOFTWARE.test(name)) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { why: 'software rendering' };
  }
  return { gl, name };
}

// Why it cannot run here, for the settings to say before anyone picks it: a model
// that cannot, no WebGL2 (RoomOS has it off until someone turns it on), or a
// software renderer. Null where it can. A yes is kept, and a no asked afresh.
let able = false;
export function trainLacks() {
  if (trainBarred()) return 'model';
  if (able) return null;
  const { gl, why = null } = openContext(document.createElement('canvas'));
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  able = Boolean(gl);
  return why;
}

// A board that runs out of memory loses the whole page, without a word to it, and
// would come back to the same view only to lose it again. So a run leaves a mark
// for its first five minutes, and takes it away when it ends in good order. A page
// that opens within two minutes of a mark left lying counts it as a fall. After one,
// the cabins come in their ordinary pictures; after three in a row the train has a
// day off (the preview still tries). A run that gets past its five minutes clears all
// but the last. Keep that marker even if we retry 4K, so a second interruption
// within a day still rules out another early retry. Without storage use ordinary
// pictures, since we would never learn that a run failed.
const RUN = 'sgn.trainrun', SOON = 2 * 60000, SOUND = 5 * 60000;
let views = 0, marking = null, begun = 0, hiddenAt = null;
let falls = null, keeps = false, recovered = false, isolated = false;
function write(mark) {
  try {
    window.localStorage.setItem(RUN, JSON.stringify({ ...mark, falls, recovered: recovered || undefined, isolated: isolated || undefined }));
    keeps = true;
  } catch { keeps = false; }
}
export function trainFalls() {
  if (falls === null) { // the first to ask since the page opened
    let last = null;
    try { last = JSON.parse(window.localStorage.getItem(RUN)); } catch { /* storage blocked, or not ours to read */ }
    const opened = Date.now() - performance.now(), away = opened - last?.up;
    falls = Array.isArray(last?.falls) ? last.falls.filter(Number.isFinite) : [];
    recovered = last?.recovered === true && falls.length === 1;
    // Older records do not say whether several failures were folded into one.
    isolated = last?.isolated === true && falls.length === 1;
    if (away > -5000 && away < SOON) {
      // Count recent interruptions before clearing a recovered streak.
      isolated = !falls.some(at => Math.abs(opened - at) < DAY);
      // Expired marks would make this isolated incident look like a
      // streak on a clean reload before the five minutes have elapsed.
      if (recovered || isolated) falls = [];
      recovered = false;
      falls.push(opened);
    }
    write();
  }
  return Math.max(keeps ? 0 : 1, falls.filter((at) => Math.abs(Date.now() - at) < DAY).length);
}
function mark() {
  if (hiddenAt !== null) return;
  // Not by the clock for how long: a board may set it after it has started.
  if (performance.now() - begun < SOUND) { write({ up: Date.now() }); return; }
  clearInterval(marking); marking = null;
  falls = falls.slice(-1);
  recovered = falls.length === 1;
  write();
}
// Answers what to call when the run is over. The preview may lie over another view: one run.
export function beginRun() {
  trainFalls();
  if (views++ === 0) {
    begun = performance.now();
    hiddenAt = globalThis.document?.hidden ? begun : null;
    marking = setInterval(mark, 10000);
    mark();
  }
  let over = false;
  return () => {
    if (over) return;
    over = true;
    if (--views === 0) { clearInterval(marking); marking = null; write(); }
  };
}
// RoomOS may discard hidden signage without sending pagehide. Remove the
// mark immediately and restore it only if this ride is still starting up.
globalThis.document?.addEventListener?.('visibilitychange', () => {
  if (marking === null) return;
  if (document.hidden) {
    hiddenAt ??= performance.now();
    write();
  } else if (hiddenAt !== null) {
    begun += performance.now() - hiddenAt;
    hiddenAt = null;
    mark();
  }
});
// A reload of our own, or a browser that says goodbye, is no fall.
globalThis.addEventListener?.('pagehide', () => { if (views) write(); });

// The cabin's four large pictures take 33 MB each once opened, all at once. On
// a Navigator, with its 4 GB, that closed the page. The ordinary ones are a
// quarter of it.
export function largePictures(preview = false) {
  const memory = globalThis.navigator?.deviceMemory;
  if ((innerWidth || 1920) * (globalThis.devicePixelRatio || 1) <= 2200 || memory <= 4) return false;
  if (!trainFalls()) return true;
  // Retry on the next live ride after five visible minutes. Never start
  // that trial with two views resident or on a board with unknown memory.
  return keeps && isolated && recovered && !preview && views <= 1 && !globalThis.document?.hidden &&
    memory >= 8 && /RoomOS;[^)]*Desk Pro G2\b/i.test(globalThis.navigator?.userAgent ?? '');
}

// Version the cost of the renderer and its ladder together. The last index
// plus one means even the lowest setting failed. Keep that refusal intact.
// Leave the previous key untouched so a rollback cannot mistake a new
// numeric step for a refusal.
const LEGACY = 'sgn.trainpace', VERSION = 2, KEY = LEGACY + '.' + VERSION;
function read(sharp) {
  let p, legacy;
  try {
    const current = window.localStorage.getItem(KEY);
    legacy = current == null;
    p = JSON.parse(current ?? window.localStorage.getItem(LEGACY));
  } catch { return null; }
  if (p?.sharp !== sharp || !Number.isInteger(p.step) || p.step <= 0 ||
      !Number.isFinite(p.at) || ![1, 7].includes(p.days)) return null;
  const steps = stepsFor(sharp);
  if (legacy) {
    // The old first reduction went straight to 1x. Give the cheaper terrain
    // one fresh start there. Lower settings keep their actual scale and rate.
    p.version = VERSION;
    const inserted = steps.findIndex(({ scale }, i) => i > 0 && scale === 1.125);
    if (inserted > 0) {
      if (p.step === inserted) return null;
      if (p.step > inserted) p.step++;
      if (p.before >= inserted) p.before++;
    }
  } else if (p.version !== VERSION) return null;
  if (p.step > steps.length) return null;
  if (!Number.isInteger(p.before) || p.before <= 0 || p.before > steps.length) p.before = null;
  if (!(steps[p.step]?.scale >= 1)) p.healthy = false;
  return p;
}
function save(p) {
  try { window.localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* every start is the first */ }
}
// Either way round: a board's clock can be wrong when it starts.
const age = (p) => Math.abs(Date.now() - p.at);

// Take the history once, at the start. Crossing a cooldown in the middle
// of a ride is not a new attempt, even if the board slows down again.
export function ridePace(sharp) {
  let saved = read(sharp);
  const elapsed = saved ? age(saved) : Infinity;
  const held = saved && elapsed < saved.days * DAY;
  const retry = held && saved.healthy === true && saved.days === 1 && elapsed >= DAY / 24;
  const first = held ? saved.step - Number(retry) : 0;
  // A repeat failure after a full day earns a week. A failed early retry
  // gets a day without another early retry. Forget history a day past expiry.
  const recent = saved && !saved.recovered && elapsed < (saved.days + 1) * DAY;
  let before = !recent ? null : held ? saved.before : saved.step;
  const retried = held && (retry || saved.retried === true || saved.recovered === true);
  return {
    first,
    remember(step, drop) {
      const days = before && step >= before ? 7 : 1;
      saved = { version: VERSION, sharp, step, at: Date.now(), days, before, retried: !!retried, drop };
      save(saved);
    },
    healthy(step) {
      if (!saved) return;
      if (step < saved.step) {
        // A successful retry retires the old failure. Keep the original
        // expiry and allow only one early step up. At full quality, a zero
        // record stops the old key from resurrecting the previous hold.
        before = null;
        saved = { ...saved, step, before, recovered: true, healthy: false };
        save(saved);
        return;
      }
      // Only retry supersampling early. Leave slower boards and refusals alone.
      if (saved.days !== 1 || saved.healthy || retried) return;
      if (stepsFor(sharp)[step]?.scale >= 1) {
        saved.healthy = true;
        save(saved);
      }
    },
  };
}
