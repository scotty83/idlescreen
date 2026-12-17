// The board's own reloads: the nightly one at ~4 AM and the one that follows a
// redeploy (main.js startSelfHealing). Both used to call location.reload()
// outright, which had two ways to hurt an unattended board.
//
// It threw away whatever someone was doing. A redeploy that landed while a
// person stood at the board with Settings or the editor open reloaded the page
// under their fingers and lost the edit. So a reload is held while Settings or
// edit mode is open AND someone has touched the board in the last 10 minutes.
// Both together: an abandoned Settings left open overnight must not hold the
// 4 AM reload off forever, so after 10 quiet minutes it no longer counts.
//
// And it trusted the network. Reloading a board with no connection lands it on
// the browser's own error page, which runs none of our code, so nothing on it
// can ever bring the board back. So immediately before reloading, the site is
// asked for version.json (cache-busted, so a cached copy cannot vouch for a
// dead network); if it does not answer, the board keeps the page it has and
// asks again in 5 minutes, for as long as it takes.
//
// One reload is pending at a time: a second request while one waits is a
// no-op, and once the reload has been called nothing further is attempted.
// The 15-minute watchdog, applyConfig's reload, Settings' own buttons, the
// boot().catch reload and bootguard.js all stay direct: each is either a
// person's own action or a page already past saving.

import { fetchJSON } from './net.js';
import { isEditing } from './expand.js';

// How long a touch keeps an open Settings or editor holding the reload.
export const ACTIVE_MS = 10 * 60 * 1000;
// How often a held reload looks again.
export const HOLD_RECHECK_MS = 60 * 1000;
// How long after a failed probe the reload tries again.
export const PROBE_RETRY_MS = 5 * 60 * 1000;
// What counts as someone at the board. Passive capture listeners: they only
// note the time, and nothing a handler does can stop them hearing it.
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'input', 'wheel'];

// Every dependency is a parameter so the tests can drive the clock, the
// network and the page; main.js takes the defaults. `busy` answers whether
// Settings or edit mode is open (expand.js isEditing, the same signal the
// tap-to-expand guard reads). The last touch starts at creation time, so an
// editor reopened by the reload that a save made (store.js takePendingEdit)
// holds too, before anyone has touched the new page.
export function createSelfReload({
  reload = () => location.reload(),
  probe = () => fetchJSON(`version.json?bust=${Date.now()}`),
  busy = () => isEditing(),
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
  target = typeof document === 'undefined' ? null : document,
} = {}) {
  let lastActivity = now();
  let pending = false;
  let done = false;
  let cancelled = false;
  let timer = null;

  const noteActivity = () => { lastActivity = now(); };
  const listen = { capture: true, passive: true };
  for (const type of ACTIVITY_EVENTS) target?.addEventListener(type, noteActivity, listen);

  const held = () => Boolean(busy()) && now() - lastActivity < ACTIVE_MS;
  const later = (ms) => { timer = setTimer(attempt, ms); };

  async function attempt() {
    timer = null;
    if (cancelled || done) return;
    if (held()) {
      later(HOLD_RECHECK_MS);
      return;
    }
    try {
      await probe();
    } catch {
      if (!cancelled) later(PROBE_RETRY_MS);
      return;
    }
    if (cancelled) return;
    // The probe took time, and someone may have opened Settings meanwhile.
    if (held()) {
      later(HOLD_RECHECK_MS);
      return;
    }
    done = true;
    reload();
  }

  return {
    // Ask for a reload; it happens as soon as the board is free and the site
    // answers. A no-op while one is already pending.
    request() {
      if (pending || cancelled) return;
      pending = true;
      attempt();
    },
    pending: () => pending,
    // For main.js's cancels list: stops a pending reload and the listeners.
    cancel() {
      cancelled = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
      for (const type of ACTIVITY_EVENTS) target?.removeEventListener(type, noteActivity, listen);
    },
  };
}
