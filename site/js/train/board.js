// What this board can take of the train window: whether it can run it at all,
// how large its pictures may be, and how sharp and how fast it turned out to
// run last time.

// Models that were tried and cannot. A Room Navigator draws eight frames a
// second of the plainest version there is (2026-12-27). Only a model that was
// tried belongs here: a new one gets its chance, and the pacer judges it.
const CANNOT = /RoomOS;[^)]*Room Navigator/i;
export const trainBarred = () => CANNOT.test(globalThis.navigator?.userAgent ?? '');

// The cabin's four large pictures take 33 MB each once opened, all at once. On
// a Navigator, with its 4 GB, that closed the page. The ordinary ones are a
// quarter of it.
export const largePictures = () => (innerWidth || 1920) * (globalThis.devicePixelRatio || 1) > 2200 && !(globalThis.navigator?.deviceMemory <= 4);

// Where the pacer (pacer.js) had to step down to, so that the next start does
// not stumble down the same steps in front of everyone. Kept for a day, since
// the cause may have been something else the board was doing; and for a week
// when, given another chance from the top, it ended up as low again.
const KEY = 'sgn.trainpace', DAY = 86400000;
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
