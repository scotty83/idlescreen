// Jittered periodic runner with exponential backoff on failure. Jitter keeps
// a fleet of boards from hitting upstream feeds in lockstep.

// `startDelayMs` offsets only the FIRST run (default 0 = the historic
// setTimeout(0) behaviour). The runtime uses it to deal each widget its own
// boot slot: without it every card on the board opened its first connection in
// the same tick, ~20 sockets across ~7 hosts on gen1's embedded stack. Callers
// pass an explicit number rather than the scheduler rolling a random one, so
// boot order stays deterministic and testable.
// `intervalMs` is usually a fixed number, multiplied by the backoff between
// failures. It may instead be a function `({ failed }) => ms`, called after each
// run to compute the next delay itself — the seam daily widgets use to schedule
// against the local calendar rather than a fixed period (see dailyRefresh). When
// it is a function the backoff multiply steps aside; the function owns timing.
//
// A fixed-period backoff is bounded twice: 8x the interval, and in time, by
// BACKOFF_CEILING_MS or the interval itself, whichever is longer. The multiplier
// alone held a 10-minute card stale for ~80 minutes after a Wi-Fi drop and a
// 30-minute card for ~4 hours, long after the network was back. A short card
// still slows down through an outage (a 60 s card reaches 8 minutes); a card
// whose own period is already past the ceiling simply retries on that period.
// A retry's jitter falls below its delay rather than around it, so the ceiling
// holds while a fleet that failed together still spreads its retries.
//
// The return value is the cancel function, as it always was, so every caller
// that only ever wanted to stop a schedule still holds exactly that. It also
// carries `runSoon(delayMs)`, which brings the next run forward to delayMs from
// now and lets the cadence carry on from there; a run already due sooner than
// that is left where it is. The runtime uses it when the
// screensaver lifts (runplan.js createResume): a card that sat out the screensaver
// should not wait out the rest of its period to show current data. And it
// carries `backedOff()`, true while the last run failed, which is how the
// runtime picks the schedules worth waking when the network returns
// (backedOffWaker below).
export const BACKOFF_CEILING_MS = 10 * 60 * 1000;

// How far apart a fleet's boards start a burst that something outside them set
// off: the office network returning, or a schedule window opening on the same
// minute everywhere. The stagger inside a burst is the same on every board, so
// without this, 150 boards behind one address sent their first request
// together, their second together, and so on. Each board waits a random part of
// this first. Twenty seconds puts 150 boards about seven to a second, and is
// short enough that a card is current well inside its first minute back.
export const FLEET_SPREAD_MS = 20 * 1000;

// A random whole number of ms in [0, maxMs). `random` is a parameter so a test
// can say which board it is.
export const randomWithin = (maxMs, random = Math.random) => Math.floor(random() * maxMs);

// What says someone is at the board (selfreload.js ACTIVITY_EVENTS is the wider
// list, for typing into Settings; here a finger or a key is enough).
const TOUCH_EVENTS = ['pointerdown', 'keydown'];

// The fleet's offset is only for boards nobody is standing at, so a touch or a
// key press ends it. `hold(ms, go)` says a burst is being held back for the next
// `ms`, and `go` is called at most once, at the first touch inside that time; a
// later hold replaces an earlier one. The wait itself is spent in the cards' own
// schedules (runSoon), so there is no timer here and cancelling those cancels
// it; `cancel` takes the listeners off. Shared by the two bursts the offset is
// for: the dashboard's return (runplan.js createResume) and the network's
// (backedOffWaker).
export function touchEndsWait({
  now = () => Date.now(),
  target = typeof document === 'undefined' ? null : document,
} = {}) {
  let waiting = null; // { until, go }
  const onTouch = () => {
    const held = waiting;
    waiting = null;
    if (held && now() < held.until) held.go();
  };
  const listen = { capture: true, passive: true };
  for (const type of TOUCH_EVENTS) target?.addEventListener(type, onTouch, listen);
  return {
    hold(ms, go) { waiting = { until: now() + ms, go }; },
    cancel() {
      waiting = null;
      for (const type of TOUCH_EVENTS) target?.removeEventListener(type, onTouch, listen);
    },
  };
}

export function schedule(fn, intervalMs, { jitter = 0.15, startDelayMs = 0 } = {}) {
  let cancelled = false;
  let timer = null;
  let dueAt = 0; // when `timer` fires
  let backoff = 1;
  let running = false;

  // On the clock timers themselves run by, which a correction to the board's
  // wall clock does not move.
  const arm = (ms) => {
    clearTimeout(timer);
    dueAt = performance.now() + ms;
    timer = setTimeout(run, ms);
  };

  const jittered = (ms) => {
    if (!jitter) return ms;
    const spread = ms * jitter;
    return Math.round(ms - spread + Math.random() * 2 * spread);
  };

  const run = async () => {
    if (cancelled) return;
    let failed = false;
    running = true;
    try {
      await fn();
      backoff = 1;
    } catch {
      failed = true;
      backoff = Math.min(backoff * 2, 8);
    }
    running = false;
    if (!cancelled) {
      let delay;
      if (typeof intervalMs === 'function') {
        delay = jittered(intervalMs({ failed, attempt: backoff }));
      } else if (failed) {
        const retry = Math.min(intervalMs * backoff, Math.max(intervalMs, BACKOFF_CEILING_MS));
        delay = Math.round(retry - Math.random() * 2 * retry * jitter);
      } else {
        delay = jittered(intervalMs);
      }
      arm(delay);
    }
  };

  arm(Math.max(0, startDelayMs) || 0);
  const cancel = () => {
    cancelled = true;
    clearTimeout(timer);
  };
  // A no-op while a run is in flight: that run is already doing the work and
  // schedules its own successor when it settles, so replacing the timer here
  // would start a second chain beside it and double the cadence for good.
  // Also a no-op when the pending run is due sooner: "soon" must not postpone a
  // retry a second away to the end of a twenty second offset.
  // Answers whether it brought a run forward, so a caller counting wakes
  // (backedOffWaker) does not count one that did nothing.
  cancel.runSoon = (delayMs = 0) => {
    if (cancelled || running) return false;
    const ms = Math.max(0, delayMs) || 0;
    if (dueAt <= performance.now() + ms) return false;
    arm(ms);
    return true;
  };
  cancel.backedOff = () => backoff > 1;
  return cancel;
}

// The network is back (the window `online` event): every schedule whose last
// run failed is brought forward rather than left to sit out its backoff, dealt
// the boot stagger's slots so the wake is not ~20 requests in one tick. Returns
// a function to call with the schedules on each event; it acts at most once per
// `minGapMs`, so a flapping connection that fires `online` every few seconds
// cannot turn into a request storm. A wake that finds nothing backed off does
// not spend the window: the cards may only fail a moment after the event.
// `offset` answers how long this board waits before its first slot, asked once
// per wake (main.js passes a random one, FLEET_SPREAD_MS). The wait is spent in
// the schedules' own timers, so cancelling a schedule cancels its wake too.
// Someone touching the board during it is not made to wait it out
// (touchEndsWait): the retries still waiting in their slots go at once. The
// returned function's `cancel` takes the listeners off.
export function backedOffWaker({ stepMs, maxMs, minGapMs = 60 * 1000, offset = () => 0, now = () => Date.now(), target }) {
  let lastWake = -Infinity;
  const wait = touchEndsWait({ now, target });
  // Deals the slots and answers what it armed and when each is due (ms from now).
  const deal = (schedules, startMs) => {
    const armed = [];
    for (const s of schedules) {
      // A schedule mid-retry, or due to retry sooner than its slot, declines
      // (runSoon) and must not spend the window: if that retry fails, the next
      // `online` event has to be free to wake it.
      const at = startMs + Math.min(armed.length * stepMs, maxMs);
      if (s?.backedOff?.() && s.runSoon(at)) armed.push({ s, at });
    }
    if (armed.length) lastWake = now();
    return armed;
  };
  const wake = (schedules) => {
    if (now() - lastWake < minGapMs) return 0;
    const startMs = offset();
    const began = now();
    const armed = deal(schedules, startMs);
    // A touch brings forward only the retries this wake armed that are still
    // waiting in their slots. One whose slot has come has run, and if it failed
    // again its new backoff stands; a schedule that failed only after the
    // network came back was never this wake's to move.
    wait.hold(startMs, () => {
      const elapsed = now() - began;
      armed.filter((a) => a.at > elapsed).forEach((a, i) => a.s.runSoon(Math.min(i * stepMs, maxMs)));
    });
    return armed.length;
  };
  wake.cancel = wait.cancel;
  return wake;
}

// Milliseconds from `now` to the next LOCAL midnight. Local, not UTC: the daily
// widgets are keyed to the local date (This Day in History, Word of the Day), so
// their rollover has to land on the board's own day boundary.
export function msUntilNextLocalMidnight(now = new Date()) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return next.getTime() - now.getTime();
}

// Interval function for a daily widget: refresh at the next local midnight (plus
// a small jitter so a fleet does not stampede the feed at 00:00), NOT 24h after
// whenever it last happened to fetch. A jittered 24h interval drifts off the date
// boundary, so a board left on across midnight kept yesterday's pick until the
// nightly reload. On a failed fetch, retry on a short bounded delay rather than
// waiting a whole day, then resume the daily cadence once a run succeeds.
export function dailyRefresh({ retryMs = 5 * 60 * 1000, jitterMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
  return ({ failed } = {}) => {
    const toMidnight = msUntilNextLocalMidnight(new Date(now()));
    return failed ? Math.min(retryMs, toMidnight) : toMidnight + Math.floor(Math.random() * jitterMs);
  };
}
