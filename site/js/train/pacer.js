// Keeps the view smooth by asking less of a board that cannot keep up. Frames
// are timed against the clock, not counted in screen refreshes, so the target
// is 60 a second on a 60, 90 or 120 Hz screen alike. When too many arrive late
// it steps down (fewer pixels, then 30 a second, then fewer pixels again) and
// never back up, because a picture that keeps changing its mind is worse than a
// plain one. Past the last step the board is told it is too slow.
//
// Some boards draw on a timer that does not quite match their panel (the Desk
// Pro G2: 60.00 a second against about 59.9). Every eight seconds or so the two
// cross and half a second of frames comes at half rate, however little the GPU
// has to do. Nothing here can prevent that and fewer pixels do not help, so it
// must not count against the board: it is about one frame in twenty.
//
// The GPU's own time is watched too, where the driver tells it. A frame that
// only just fits its refresh is one that will soon miss. But the view gets
// heavier and lighter as it goes, and a step down is for good: so while frames
// still arrive on time, it takes a load that stays, not one thick wood.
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
const FULL = 0.68; // of a frame, the most the GPU may take: the browser needs its share of it too
const BRIMMING = 0.85; // and past this there is no waiting to see
const HEAVY_WINDOWS = 5; // full, but on time: as long as the longest heavy stretch takes to pass, and more
const EARLY_MS = 4; // a refresh this close before its time is that frame's own
const LATE_MS = 12; // past its time by this is a missed refresh, not a screen whose beat falls between

// `sharp` is how many canvas pixels to start with for each CSS one, on a screen
// that has them to show: those are the first thing given up.
export function createPacer(sharp = 1) {
  const STEPS = [...[sharp, 1.25].filter((s, i) => s > 1.01 && (i === 0 || s < sharp - 0.01)).map((scale) => ({ scale, rate: 60 })), ...PLAIN_STEPS];
  let step = 0, last = null, from = 0, frames = 0, late = 0, bad = 0, heavy = 0, stalls = 0, steady = 0, fps = 0, drawnAt = 0, due = 0;
  const restart = (at) => { from = at; frames = 0; late = 0; };

  function tick(now, gpuMs = null) {
    const every = 1000 / STEPS[step].rate;
    const gap = last === null ? null : now - last;
    last = now;
    // First tick, or the page was hidden or stalled outright: start over. One
    // such gap is a page coming back; a run of them, with never ten good frames
    // between, is this board's real pace.
    if (gap === null || gap > 1000) {
      steady = 0;
      if (gap !== null && ++stalls >= 8) return 'fail';
      restart(now + WARMUP_MS); bad = 0; heavy = 0; drawnAt = now; due = now + every;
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
    if (now - from >= WINDOW_MS) {
      fps = frames * 1000 / (now - from);
      // Steadily slow without any one frame being late (24 a second, say) is
      // worth fewer pixels, but never worth taking the view away.
      // At 30 a second a screen's own beat can make every third frame late (25
      // and 50 ms by turns at 40 Hz), so there late counts only if slow too.
      const slow = fps < STEPS[step].rate * SLOW_SHARE, tardy = late > frames * LATE_SHARE;
      const full = gpuMs !== null && gpuMs > FULL * every && step < STEPS.length - 1;
      const brimming = full && gpuMs > BRIMMING * every;
      heavy = full ? heavy + 1 : 0;
      const behind = brimming || (STEPS[step].rate === 60 ? slow || tardy : slow && (tardy || step < STEPS.length - 1));
      bad = behind ? bad + 1 : 0;
      restart(now);
      if (bad >= 2 || heavy >= HEAVY_WINDOWS) {
        bad = 0; heavy = 0;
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
    stats: () => ({ fps, step }),
  };
}
