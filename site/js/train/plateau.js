// The high plateau. Where a fjord is missing there are kilometres to spare, and in
// a few such places the line climbs clear of the trees instead: heath, bare rock and
// old snow, with rounded fells beyond and nothing taller than one's knee. The climb
// up, the birches at the edge of it and the way back down all belong to the place,
// so the train may pass at any speed, or start in the middle of it.

import { arm, ARM, chance } from './fjords.js';
import { sampleNoise } from './noise.js';

export const CLIMB = 30; // metres the line gains on the way up, over its usual height
export const EDGE = 600; // metres of line that takes, on either side
const CLEAR = 450; // and how far from the banks of the nearest fjords it all begins
const LEAST = 340, MOST = 900; // half of what lies level between the two

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Keep nine cells between summits, including across a restart or
// a seek. Compare candidates, not previous winners, so the lookback is bounded.
const candidate = i => arm(i).none && chance(i, 0xb2e3)() < 0.6;
const known = new Map();
export function plateau(i) {
  if (known.has(i)) return known.get(i);
  if (known.size > 40) known.clear();
  let found = null;
  if (candidate(i)) {
    for (let j = i - 1; j > i - 9; j--) if (candidate(j)) {
      known.set(i, null);
      return null;
    }
    const a = arm(i - 1), b = arm(i + 1), from = a.x + a.wide + CLEAR, to = b.x - b.wide - CLEAR;
    const half = Math.min(MOST, (to - from) / 2 - EDGE);
    if (half >= LEAST) found = { x: (from + to) / 2, half };
  }
  known.set(i, found);
  return found;
}
// Those whose land can be in view from cell `k`. Even widened by distance, none reaches
// past the cells beside its own (terrain() looks no farther than that either).
let at = null, few = null;
function near(k) {
  if (k !== at) { at = k; few = [plateau(k - 1), plateau(k), plateau(k + 1)].filter(Boolean); }
  return few;
}

// How far up the line is, 0 by the water to 1 on the level.
export function high(x) {
  let h = 0;
  for (const p of near(Math.floor(x / ARM))) h = Math.max(h, 1 - smooth(p.half, p.half + EDGE, Math.abs(x - p.x)));
  return h;
}
export const climb = (x) => CLIMB * high(x);
// Whether any of `from` to `to` along the line is on one, or on the way up.
export const crosses = (from, to) => near(Math.floor((from + to) / 2 / ARM)).some((p) => from < p.x + p.half + EDGE && to > p.x - p.half - EDGE);

// For the shader, beside each fjord it is given: from the fjord's place to the middle
// of the plateau there, and half its length. A fjord cannot also be a
// plateau, so a negative half-length carries its sheltered mouth width.
export function offers(i) {
  const p = plateau(i), a = arm(i);
  return p ? [p.x - a.x, p.half] : [0, a.mouth ? -a.mouth : 0];
}

// ---- the far land (mirrored in shaders.js, terrain()) ----

// It opens out with distance, but holds back close by, where our own bank has to be
// up before it. The shore calculation in scenery.js keeps it back from fjords.
export function upland(x, d) {
  let u = 0;
  for (const p of near(Math.floor(x / ARM))) {
    const half = p.half - 250 * (1 - smooth(170, 450, d)) + 0.22 * Math.min(d, 3200);
    u = Math.max(u, 1 - smooth(half, half + EDGE, Math.abs(x - p.x)));
  }
  return u;
}
// What the mountains `h` come to there: worn down, on a floor that rolls. Its near
// edge lies sunk behind the brow of our own ground. `broad` and `shore` are octaves 2 and 6.
export function worn(h, u, d, broad, shore) {
  const k = smooth(170, 420, d);
  return h * (1 - u * (0.86 - 0.36 * smooth(1500, 4500, d)))
    + u * (CLIMB - 20 + k * (20 + 16 * broad + 7 * shore) + 0.01 * (d - 420));
}

// ---- our own ground ----

// Its height as woodHeight() has it. Low swells, a brow a hundred metres out, and past
// that it falls away. Beside it the slope runs on down under the water.
export function heath(noise, x, d) {
  const h = high(x), swell = sampleNoise(noise, x / 9500, 0.23 + d / 12000), knoll = sampleNoise(noise, x / 2300, d / 1900 + 0.41);
  const come = smooth(0.02, 0.55, h - 0.0016 * (d - 36) + 0.10 * knoll);
  const top = 2.7 + smooth(36, 75, d) * (1.0 + 3.4 * swell + 2.6 * knoll) - 13 * smooth(112, 150, d);
  const foot = -5 - CLIMB * h;
  return foot + come * (top - foot);
}

// Whether a tree or a leafy bush has no business here: they grow smaller and fewer up
// the slope, and stop. Told from where it stands, so that nothing else has to move.
const LEAFY = /spruce|pine|birch|mid\d|^near[1-4]$|bush|sprig|shrub|fern|snag|stump/;
export function above(name, x, d, up) {
  if (up <= 0 || !LEAFY.test(name)) return false;
  const luck = Math.abs(Math.sin(x * 12.9898 + d * 78.233) * 43758.5453) % 1;
  return up > 0.08 + 0.34 * luck;
}

// What lies on it, 30 m at a time. `lay` puts a thing on the ground, leaning as it does.
export const HEATH_STEP = 30;
export function strewn(noise, x0, r, winter, lay) {
  const h = high(x0 + HEATH_STEP / 2);
  if (h <= 0) return;
  const spot = (from, to) => [x0 + r() * HEATH_STEP, from + r() * (to - from)];
  // The last birches, bent and no taller than a man or two, in clumps.
  if (h < 0.85) for (let n = 0; n < 9; n++) {
    const [x, d] = spot(43, 96), tall = (6.4 - 5.6 * h) * (0.65 + 0.6 * r()), kind = `near-birch${1 + Math.floor(4 * r())}`, shade = 0.72 + 0.26 * r(), luck = r();
    if (luck > 0.16 + 1.5 * h * (1 - h) + 1.4 * sampleNoise(noise, x / 7000, d / 7000 + 0.19)) continue;
    lay(kind, x, d, tall, 0.03, shade);
  }
  if (h < 0.3) return;
  // Boulders where the ice let them drop: a few large, each among what broke off it.
  for (let n = 0; n < 7; n++) {
    const [x, d] = spot(41, 118), tall = 0.4 + 1.9 * r() ** 3.2, kind = tall > 0.7 ? `nearrock${1 + Math.floor(3 * r())}` : `nearstone${1 + Math.floor(2 * r())}`, shade = 0.86 + 0.28 * r(), turn = 6.28 * r(), bits = Math.floor(4 * r() * tall), luck = r();
    if (luck > 0.34 + 2.6 * sampleNoise(noise, x / 6000, d / 4200 + 0.71)) continue;
    lay(kind, x, d, tall, 0.24, shade, turn);
    for (let m = 0; m < bits; m++) lay(`nearstone${1 + (m & 1)}`, x + (r() - 0.5) * 6 * tall, Math.max(41, d - 3 * r() * tall), tall * (0.16 + 0.24 * r()), 0.24, shade, 6.28 * r());
  }
  // Juniper and willow, flat to the ground, in thickets.
  for (let n = 0; n < 5; n++) {
    const [x, d] = spot(41, 112), shade = 0.60 + 0.26 * r(), some = 2 + Math.floor(4 * r()), luck = r();
    for (let m = 0; m < some; m++) {
      const at = [x + (r() - 0.5) * 3.4, d + (r() - 0.5) * 3, (0.24 + 0.34 * r()) * (winter ? 0.75 : 1)];
      if (luck < 0.42 + 2.4 * sampleNoise(noise, x / 5200, d / 5200 + 0.57)) lay('nearbrush', ...at, 0.42, shade);
    }
  }
}
