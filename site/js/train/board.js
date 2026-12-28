// What this board can take of the train window: whether it can run it at all,
// how large its pictures may be, and how sharp and how fast it turned out to
// run last time.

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
// but the last, which may have been the large pictures' doing: they stay away for its
// day. Where no mark can be kept, nobody would ever know: ordinary pictures there too.
const RUN = 'sgn.trainrun', SOON = 2 * 60000, SOUND = 5 * 60000;
let views = 0, marking = null, begun = 0, hiddenAt = null;
let falls = null, keeps = false, recovered = false;
function write(mark) {
  try {
    window.localStorage.setItem(RUN, JSON.stringify({ ...mark, falls, recovered: recovered || undefined }));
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
    if (away > -5000 && away < SOON) {
      // After a healthy run the old fall only rules out large pictures.
      // This interruption starts a fresh streak, even on the same day.
      if (recovered) falls = [];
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
export const largePictures = () => (innerWidth || 1920) * (globalThis.devicePixelRatio || 1) > 2200 && !(globalThis.navigator?.deviceMemory <= 4);

// Where the pacer (pacer.js) had to step down to, so that the next start does
// not stumble down the same steps in front of everyone. Kept for a day, since
// the cause may have been something else the board was doing; and for a week
// when, given another chance from the top, it ended up as low again.
const KEY = 'sgn.trainpace';
function read(sharp) {
  let p = null;
  try { p = JSON.parse(window.localStorage.getItem(KEY)); } catch { /* storage blocked, or not ours to read */ }
  // How many steps there are goes by how dense the screen is.
  return p?.sharp === sharp && Number.isInteger(p.step) && p.step > 0 ? p : null;
}
// Either way round: a board's clock can be wrong when it starts.
const holds = (p) => Math.abs(Date.now() - p.at) < p.days * DAY;

export function recallPace(sharp) {
  const p = read(sharp);
  return p && holds(p) ? p.step : 0;
}
export function rememberPace(sharp, step) {
  const old = read(sharp), before = !old ? null : holds(old) ? old.before : old.step;
  const days = before && step >= before ? 7 : 1;
  try { window.localStorage.setItem(KEY, JSON.stringify({ sharp, step, at: Date.now(), days, before })); } catch { /* every start is the first */ }
}
