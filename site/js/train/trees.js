// The trees that stand near enough to be seen turning as the train goes by:
// real geometry, grown once from a seed. Each is one unit tall, with its foot
// at the origin; x is along the track, y up, z toward the window.
//
// Foliage is clusters of small cut-out sheets hung on real boughs, lit as part
// of the whole crown rather than sheet by sheet, which is what gives a crown
// its round, soft shading.

import { rng } from './noise.js';

export const TREE_FLOATS = 12; // position 3 | normal 3 | u, v | shade, snow, foliage?, sway
const TAU = Math.PI * 2;
// Cells of foliage.webp, four across and two down.
const CELL = { bough: 0, needles: 1, birch: 2, broad: 3, twigs: 4, birchBark: 5, bark: 6, pineBark: 7 };

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function mesh() {
  const at = [], index = [];
  const uv = (cell, u, v) => [(cell % 4 + 0.02 + 0.96 * u) / 4, (Math.floor(cell / 4) + 0.02 + 0.96 * v) / 2];
  function point(p, n, cell, u, v, shade, snow, leaf) {
    at.push(...p, ...n, ...uv(cell, u, v), shade, snow, leaf, Math.max(0, p[1]) ** 2);
    return at.length / TREE_FLOATS - 1;
  }
  const quad = (a, b, c, d) => index.push(a, b, c, b, d, c);

  // A limb: rings of `sides` points along a path of [point, radius].
  function limb(path, cell, sides) {
    let before = null;
    path.forEach(([p, r], i) => {
      const along = unit(add(path[Math.min(i + 1, path.length - 1)][0], path[Math.max(i - 1, 0)][0], -1));
      const side = unit(cross(along, Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), other = cross(side, along);
      const ring = [];
      for (let k = 0; k <= sides; k++) {
        const a = k / sides * TAU, n = add(side.map((v) => v * Math.cos(a)), other, Math.sin(a));
        ring.push(point(add(p, n, r), n, cell, k / sides, i % 2, 0.92, Math.max(0, n[1] - 0.2) * 0.9, 0));
      }
      if (before) for (let k = 0; k < sides; k++) quad(before[k], before[k + 1], ring[k], ring[k + 1]);
      before = ring;
    });
  }
  // A flat sheet about `c`, spanned by two half-edges.
  function sheet(c, right, up, cell, light) {
    const [a, b, d, e] = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => {
      const p = add(add(c, right, i), up, j), l = light(p);
      return point(p, l.n, cell, (i + 1) / 2, (1 - j) / 2, l.shade, l.snow, 1);
    });
    quad(a, b, d, e);
  }
  return { point, quad, limb, sheet, done: () => ({ at: new Float32Array(at), index: new Uint32Array(index) }) };
}

const heading = (a, y = 0) => [Math.cos(a), y, Math.sin(a)];
const facing = (r) => { // two half-edges of a sheet turned any way, but more upright than flat
  const a = r() * TAU, right = [Math.cos(a), (r() - 0.5) * 0.7, Math.sin(a)];
  const lean = heading(a + Math.PI / 2, 0), up = unit(add([0, 1, 0], lean, (r() - 0.5) * 1.6));
  return [unit(right), up];
};

// Spruce: whorls of boughs, each a ridge with its twigs hanging either side.
function spruce(seed, { whorls, boughs, wide, broad = 0.50 }) {
  const r = rng(seed), m = mesh();
  m.limb([[[0, -0.03, 0], 0.017], [[0, 0.5, 0], 0.010], [[0, 0.99, 0], 0.002]], CELL.bark, 5);
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1), h = 0.055 + 0.915 * t ** 0.94;
    const reach = wide * (1 - t) ** 0.95 * (t < 0.06 ? 0.90 : 1) + 0.016;
    const turn = r() * TAU, n = Math.max(3, Math.round(boughs * (1 - 0.35 * t)));
    for (let k = 0; k < n; k++) {
      const a = turn + (k + (r() - 0.5) * 0.7) / n * TAU, long = reach * (0.74 + 0.42 * r());
      const out = heading(a), side = heading(a + Math.PI / 2), foot = h + (r() - 0.5) * 0.02;
      const half = long * broad + 0.012, hang = 0.78, droop = 0.42 - 0.62 * t + (r() - 0.5) * 0.14;
      // Along the ridge: down from the trunk, lifting again at the tip.
      const ridge = [[0.02, 0], [0.55, -0.66 * droop], [1, -0.80 * droop]].map(([q, y]) => add([0, foot + y * long, 0], out, q * long));
      let before = null;
      ridge.forEach((p, j) => {
        const q = [0, 0.55, 1][j];
        const deep = 0.36 + 0.64 * q, row = [-1, 0, 1].map((s) => {
          const e = s === 0 ? p : add(add(p, side, s * half * 0.72), [0, -1, 0], half * hang);
          const nrm = unit([out[0] * 0.75 + side[0] * s * 0.45, 0.62 - 0.35 * Math.abs(s), out[2] * 0.75 + side[2] * s * 0.45]);
          return m.point(e, nrm, CELL.bough, q, 0.5 + s * 0.49, deep * (s === 0 ? 1 : 0.70), (s === 0 ? 1 : 0.18) * (0.55 + 0.45 * q), 1);
        });
        if (before) for (let s = 0; s < 2; s++) m.quad(before[s], row[s], before[s + 1], row[s + 1]);
        before = row;
      });
    }
  }
  m.sheet([0, 0.975, 0], [0.012, 0, 0], [0, 0.03, 0], CELL.needles, () => ({ n: [0, 1, 0], shade: 1, snow: 0.6 }));
  return m.done();
}

// A crown lit as one body: `c` its middle, `s` its half-size each way.
// `up` is how much light from above reaches its underside.
const crown = (c, s, up = 0.25) => (p) => {
  const q = [(p[0] - c[0]) / s[0], (p[1] - c[1]) / s[1], (p[2] - c[2]) / s[2]], far = Math.hypot(...q);
  return { n: unit([q[0], q[1] + up, q[2]]), shade: 0.50 + 0.50 * Math.min(1, far) ** 1.4 * (0.80 + 0.20 * Math.min(1, Math.max(-1, q[1]))), snow: Math.max(0, 0.35 + 0.65 * q[1]) };
};

// Pine: a bare leaning trunk and flat-topped cushions of needles.
function pine(seed, { cushions, sheets }) {
  const r = rng(seed), m = mesh(), lean = (r() - 0.5) * 0.10, bend = (r() - 0.5) * 0.06;
  const trunk = (h) => [lean * h + bend * Math.sin(h * 5), h, bend * Math.cos(h * 4)];
  m.limb([[trunk(-0.03), 0.022], [trunk(0.3), 0.017], [trunk(0.6), 0.013], [trunk(0.93), 0.004]], CELL.pineBark, 6);
  const low = 0.40 + 0.14 * r();
  for (let i = 0; i < cushions; i++) {
    const t = i / (cushions - 1), h = low + (0.95 - low) * t, a = i * 2.4 + r();
    const out = (0.235 * Math.sin(Math.PI * (0.22 + 0.66 * t)) + 0.02) * (0.55 + 0.6 * r()) * (t > 0.95 ? 0.1 : 1);
    const from = trunk(h - out * 0.45), tip = add(add(trunk(h), heading(a), out), [0, 0.02, 0]);
    m.limb([[from, 0.006], [tip, 0.002]], CELL.pineBark, 3);
    const size = 0.070 + 0.045 * r(), light = crown(add(tip, [0, -0.02, 0]), [size * 1.5, size, size * 1.5]);
    for (let k = 0; k < sheets; k++) {
      const [right, up] = facing(r), off = heading(r() * TAU, (r() - 0.4) * 0.35);
      m.sheet(add(tip, off, size * 0.62), right.map((v) => v * size * 1.05), up.map((v) => v * size * 0.62), CELL.needles, light);
    }
  }
  return m.done();
}

// A broad-leaved tree: limbs that fork, and leaves (or, bare, twigs) at the ends.
function leafy(seed, { bark, leaf, bare = false, forks, limbs, clear, spread, size, sheets, thick = 0.014, stems = 1, droop = 0, trim = 0, dim = 1, uneven = 0 }) {
  const r = rng(seed), m = mesh(), tips = [];
  function grow(p, dir, long, radius, left) {
    const mid = add(add(p, dir, long * 0.5), [(r() - 0.5) * long * 0.10, 0, (r() - 0.5) * long * 0.10]);
    const end = add(p, dir, long);
    if (radius > trim) m.limb([[p, radius], [mid, radius * 0.82], [end, radius * 0.62]], bark, radius > 0.008 ? 7 : radius > 0.003 ? 4 : 3);
    // Bare twigs overlap many deep, and every layer is paid for: only at the ends of a tree close by.
    if (left <= 1 && !(bare && forks === 3)) tips.push([mid, dir, 0.8]);
    if (left === 0) { tips.push([end, dir, 1]); return; }
    const n = left > 1 && r() < 0.4 ? 3 : 2, turn = r() * TAU;
    for (let k = 0; k < n; k++) {
      const a = turn + (k + r() * 0.5) / n * TAU;
      grow(end, unit(add(add(dir, heading(a), spread * (0.7 + 0.6 * r())), [0, 0.12 - droop, 0])), long * (0.62 + 0.24 * r()), radius * 0.60, left - 1);
    }
  }
  for (let s = 0; s < stems; s++) {
    const lean = stems > 1 ? heading(s / stems * TAU + r(), 0) : heading(r() * TAU, 0), tilt = stems > 1 ? 0.16 + 0.55 * (clear < 0.1) : 0.05;
    const up = unit(add([0, 1, 0], lean, tilt)), spine = (h) => add(add([0, 0, 0], up, h), heading(h * 7 + seed), 0.010 * h);
    const top = 0.86 * (uneven && s ? 1 - uneven * r() : 1); // the first stem is the tallest
    m.limb([0, 0.18, 0.36, 0.54, 0.72, 1].map((q) => [spine(q * top - 0.03 * (q === 0)), thick * (1 - 0.86 * q)]), bark, trim || bare && size > 0.09 ? 5 : 9);
    for (let i = 0; i < limbs; i++) {
      const t = i / (limbs - 1), h = clear + (top - 0.02 - clear) * t, a = i * 2.4 + r() * 0.8;
      grow(spine(h), unit(add(heading(a), [0, 1, 0], 0.55 + 0.9 * t - droop)), spread * (0.27 * (1 - 0.62 * t)) * (0.8 + 0.4 * r()), thick * 0.40 * (1 - 0.7 * t), forks);
    }
    tips.push([spine(top), up, 1]);
  }
  // Fit it to one unit tall as grown, foliage and all.
  let lo = [9, 9, 9], hi = [-9, -9, -9];
  for (const [p] of tips) { lo = lo.map((v, i) => Math.min(v, p[i])); hi = hi.map((v, i) => Math.max(v, p[i])); }
  const c = lo.map((v, i) => (v + hi[i]) / 2), round = crown(c, lo.map((v, i) => (hi[i] - v) / 2 + size * 0.6), 0.7);
  const light = (p) => { const l = round(p); return { ...l, shade: l.shade * dim }; };
  for (const [p, dir, full] of tips) {
    if (bare) {
      for (let k = 0; k < sheets; k++) {
        const up = unit(add(dir, [r() - 0.5, r() * 0.4, r() - 0.5], 0.7)), right = unit(cross(up, heading(r() * TAU, 0.2))), s = size * (0.7 + 0.5 * r());
        m.sheet(add(p, up, s * 0.95), right.map((v) => v * s), up.map((v) => v * s), CELL.twigs, (q) => ({ n: unit(add([0, 0.75, 0.5], light(q).n, 0.35)), shade: 0.92, snow: 0.34 }));
      }
      continue;
    }
    for (let k = 0; k < sheets; k++) {
      const [right, up] = facing(r), s = size * full * (0.72 + 0.56 * r());
      const at = add(p, [r() - 0.5, r() - 0.5 - droop, r() - 0.5], size * 1.1);
      m.sheet(at, right.map((v) => v * s), up.map((v) => v * s), leaf, light);
    }
  }
  return m.done();
}

// Every tree the scenery can ask for. The near bank's are grown in full; those
// across the water are the same trees with fewer, larger parts.
const BIRCH = { bark: CELL.birchBark, leaf: CELL.birch, spread: 0.62, clear: 0.26, droop: 0.10 };
const NEAR = { ...BIRCH, clear: 0.36, spread: 0.52, forks: 3, limbs: 12, size: 0.022, sheets: 2, thick: 0.011 };
const NEAR_BARE = { ...NEAR, bare: true, sheets: 1, size: 0.046, forks: 3 };
const FAR = { ...BIRCH, forks: 2, limbs: 9, size: 0.056, sheets: 2, thick: 0.013, trim: 0.002 };
const BUSH = { bark: CELL.bark, leaf: CELL.broad, spread: 1.5, clear: 0.03, forks: 1, limbs: 6, size: 0.17, sheets: 3, stems: 4, thick: 0.014, dim: 0.72 };
const SCRUB = { ...BUSH, leaf: CELL.birch, forks: 1, limbs: 4, stems: 6, spread: 1.5, size: 0.115, sheets: 3, trim: 0.004, dim: 0.86, uneven: 0.6 };
const CONIFER = { whorls: 15, boughs: 7 };

export function growTrees(winter = false) {
  const near = winter ? NEAR_BARE : NEAR, far = winter ? { ...FAR, bare: true, forks: 2, size: 0.10, sheets: 1, trim: 0 } : FAR;
  return {
    spruce1: spruce(1, { ...CONIFER, wide: 0.205 }), spruce2: spruce(2, { ...CONIFER, wide: 0.29 }), spruce3: spruce(3, { ...CONIFER, wide: 0.25, boughs: 6 }),
    spruce4: spruce(4, { ...CONIFER, wide: 0.27 }), spruce5: spruce(5, { ...CONIFER, wide: 0.23 }),
    pine1: pine(11, { cushions: 13, sheets: 5 }), pine2: pine(12, { cushions: 16, sheets: 5 }), pine3: pine(13, { cushions: 14, sheets: 5 }),
    birch1: leafy(21, far), birch2: leafy(22, far), birch3: leafy(23, far), birch4: leafy(24, far),
    near1: leafy(41, near), near2: leafy(42, { ...near, stems: 2, limbs: 9 }), near3: leafy(43, { ...near, spread: 0.6 }), near4: leafy(44, { ...near, clear: 0.42 }),
    nearspruce: spruce(6, { whorls: 40, boughs: 15, wide: 0.22, broad: 0.27 }),
    // Bushes by the line: many thin stems, open at the edges.
    nearbush: leafy(45, winter ? { ...BUSH, bare: true, sheets: 1, size: 0.18, trim: 0.004 } : { ...SCRUB, leaf: CELL.broad, limbs: 5, spread: 1.4 }),
    nearsprig: leafy(47, winter ? { ...BUSH, bare: true, stems: 3, sheets: 1, size: 0.24, trim: 0.004 } : SCRUB),
    // Between the two: spruce in the woods on our own side, forty to eighty metres off.
    ...Object.fromEntries([0.21, 0.27, 0.24].map((wide, i) => [`near-mid${i + 1}`, spruce(31 + i, { whorls: 25, boughs: 9, wide, broad: 0.36 })])),
    // The undergrowth of the woods, too small for more to show.
    nearshrub: leafy(46, winter ? { ...BUSH, bare: true, sheets: 1, size: 0.2, trim: 0.02 } : { ...BUSH, limbs: 4, sheets: 2, size: 0.19, trim: 0.02 }),
  };
}
