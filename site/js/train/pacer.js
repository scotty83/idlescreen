// Keeps the view smooth by asking less of a board that cannot keep up. Every
// screen refresh is one tick; when too many arrive late, it steps down once
// (fewer pixels, then every second refresh, then fewer pixels again) and never
// back up, because a picture that keeps changing its mind is worse than a plain
// one. Past the last step the board is told it is too slow.
//
// A late frame now and then is the dashboard's own work landing, not the GPU,
// so it takes a sixth of a window late, two windows running.

export const STEPS = Object.freeze([
  Object.freeze({ scale: 1, every: 1 }),
  Object.freeze({ scale: 0.8, every: 1 }),
  Object.freeze({ scale: 0.8, every: 2 }),
  Object.freeze({ scale: 0.6, every: 2 }),
]);
const WARMUP_MS = 3000; // shaders and textures settle in the first moments
const WINDOW_MS = 4000;
const LATE_SHARE = 1 / 6;

export function createPacer({ refresh = 1000 / 60 } = {}) {
  let step = 0, last = null, from = null, frames = 0, late = 0, bad = 0, n = 0, fps = 0, drawnAt = null;
  const restart = (now) => { from = now; frames = 0; late = 0; };

  function tick(now) {
    const gap = last === null ? null : now - last;
    last = now;
    // First tick, or the page was hidden or stalled outright: start over.
    if (gap === null || gap > 1000) { restart(now + WARMUP_MS); bad = 0; drawnAt = now; return 'draw'; }
    const { every } = STEPS[step];
    n = (n + 1) % every;
    if (n !== 0) return 'skip';
    const since = now - drawnAt;
    drawnAt = now;
    if (now < from) return 'draw';
    frames++;
    if (since > refresh * every * 1.5) late++;
    if (now - from >= WINDOW_MS) {
      fps = frames * 1000 / (now - from);
      bad = late > frames * LATE_SHARE ? bad + 1 : 0;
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
    stats: () => ({ fps, step }),
  };
}
