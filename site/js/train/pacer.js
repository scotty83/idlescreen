// Keeps the view smooth by asking less of a board that cannot keep up. Frames
// are timed against the clock, not counted in screen refreshes, so the target
// is 60 a second on a 60, 90 or 120 Hz screen alike. When too many arrive late
// it steps down (fewer pixels, then 30 a second, then fewer pixels again) and
// never back up, because a picture that keeps changing its mind is worse than a
// plain one. Past the last step the board is told it is too slow.
//
// Some boards draw on a timer that does not quite match their panel (the Desk
// Pro G2: 60.00 against about 59.9). Every several seconds the two cross, and
// for half a second every other frame is lost, however little the GPU has to
// do. At 30 a crossing costs one frame, so once two such bursts have been seen
// the rate goes to 30 for good, with every pixel kept.
//
// A late frame now and then is the dashboard's own work landing, not the GPU,
// so it takes a sixth of a window late, two windows running.

export const PLAIN_STEPS = Object.freeze([
  Object.freeze({ scale: 1, rate: 60 }),
  Object.freeze({ scale: 0.8, rate: 60 }),
  Object.freeze({ scale: 0.8, rate: 30 }),
  Object.freeze({ scale: 0.6, rate: 30 }),
]);
const WARMUP_MS = 3000; // shaders and textures settle in the first moments
const WINDOW_MS = 4000;
const LATE_SHARE = 1 / 6;
const SLOW_SHARE = 0.82; // of the rate asked for; a 50 Hz screen's 50 and 25 pass
const EARLY_MS = 4; // a refresh this close before its time is that frame's own
const BURST = [5, 40]; // late frames in one crossing; more is a board that is simply slow
const CLEAR_MS = 1000; // without a late frame, and a burst is over
const APART_MS = 40000; // two bursts further apart than this are not a beat
const LATE_MS = 12; // past its time by this is a missed refresh, not a screen whose beat falls between

// `sharp` is how many canvas pixels to start with for each CSS one, on a screen
// that has them to show: those are the first thing given up.
// `even` starts at a steady 30, for a board already known to need it.
export function createPacer(sharp = 1, even = false) {
  const STEPS = [...[sharp, 1.25].filter((s, i) => s > 1.01 && (i === 0 || s < sharp - 0.01)).map((scale) => ({ scale, rate: 60 })), ...PLAIN_STEPS];
  let step = 0, last = null, from = 0, frames = 0, late = 0, bad = 0, stalls = 0, steady = 0, fps = 0, drawnAt = 0, due = 0;
  let burst = 0, lateAt = -1e9, burstAt = -1e9;
  // Half the rate at the present sharpness, and only fewer pixels from there.
  function settle() {
    const { scale } = STEPS[step];
    even = true;
    STEPS.splice(step, STEPS.length, { scale, rate: 30 }, ...[1, 0.8, 0.6].filter((s) => s < scale - 0.01).map((s) => ({ scale: s, rate: 30 })));
  }
  function beats(now, isLate) {
    if (isLate) {
      burst = now - lateAt < 120 ? burst + 1 : 1;
      lateAt = now;
      return false;
    }
    if (!burst || now - lateAt < CLEAR_MS) return false;
    const crossing = burst >= BURST[0] && burst <= BURST[1];
    burst = 0;
    if (!crossing) return false;
    const again = now - burstAt < APART_MS;
    burstAt = now;
    return again;
  }
  if (even) settle();
  const restart = (at) => { from = at; frames = 0; late = 0; };

  function tick(now) {
    const every = 1000 / STEPS[step].rate;
    const gap = last === null ? null : now - last;
    last = now;
    // First tick, or the page was hidden or stalled outright: start over. One
    // such gap is a page coming back; a run of them, with never ten good frames
    // between, is this board's real pace.
    if (gap === null || gap > 1000) {
      steady = 0;
      if (gap !== null && ++stalls >= 8) return 'fail';
      restart(now + WARMUP_MS); bad = 0; drawnAt = now; due = now + every;
      return 'draw';
    }
    if (++steady >= 10) stalls = 0;
    if (now + EARLY_MS < due) return 'skip';
    due = now - due > every ? now + every : due + every;
    const since = now - drawnAt;
    drawnAt = now;
    if (now < from) return 'draw';
    frames++;
    if (since > every + LATE_MS) late++;
    if (!even && beats(now, since > every + LATE_MS)) { settle(); bad = 0; restart(now + WARMUP_MS / 3); return 'draw'; }
    if (now - from >= WINDOW_MS) {
      fps = frames * 1000 / (now - from);
      // Steadily slow without any one frame being late (24 a second, say) is
      // worth fewer pixels, but never worth taking the view away.
      // At 30 a second a screen's own beat can make every third frame late (25
      // and 50 ms by turns at 40 Hz), so there late counts only if slow too.
      const slow = fps < STEPS[step].rate * SLOW_SHARE, tardy = late > frames * LATE_SHARE;
      const behind = STEPS[step].rate === 60 ? slow || tardy : slow && (tardy || step < STEPS.length - 1);
      bad = behind ? bad + 1 : 0;
      restart(now);
      if (bad >= 2) {
        bad = 0;
        if (step === STEPS.length - 1) return 'fail';
        step++;
        restart(now + WARMUP_MS / 3);
      }
    }
    return 'draw';
  }

  return {
    tick,
    rest() { last = null; },
    get scale() { return STEPS[step].scale; },
    stats: () => ({ fps, step, even }),
  };
}
