// The trees that stand near enough to be seen turning as the train goes by:
// real geometry, grown once from a seed. Each is one unit tall, with its foot
// at the origin; x is along the track, y up, z toward the window.
//
// Foliage is clusters of small cut-out sheets hung on real boughs, lit as part
// of the whole crown rather than sheet by sheet, which is what gives a crown
// its round, soft shading.

import { rng } from './noise.js';

export const TREE_FLOATS = 12; // position 3 | normal 3 | u, v | shade, snow, foliage?, sway (-1 for what lies on the ground: it leans with it instead)
const TAU = Math.PI * 2;
// Cells of foliage.webp, four across and three down.
const CELL = { bough: 0, needles: 1, birch: 2, broad: 3, twigs: 4, birchBark: 5, bark: 6, pineBark: 7, stone: 8, fern: 9, cut: 10, dead: 11 };

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function mesh() {
  const at = [], index = [];
  const uv = (cell, u, v) => [(cell % 4 + 0.02 + 0.96 * u) / 4, (Math.floor(cell / 4) + 0.02 + 0.96 * v) / 3];
  function point(p, n, cell, u, v, shade, snow, leaf, motion = Math.max(0, p[1]) ** 2) {
    at.push(...p, ...n, ...(cell === null ? [u, v] : uv(cell, u, v)), shade, snow, leaf, motion);
    return at.length / TREE_FLOATS - 1;
  }
  const quad = (a, b, c, d) => index.push(a, b, c, b, d, c);

  // A limb: rings of `sides` points along a path of [point, radius].
  function limb(path, cell, sides, motion) {
    let before = null;
    path.forEach(([p, r], i) => {
      const along = unit(add(path[Math.min(i + 1, path.length - 1)][0], path[Math.max(i - 1, 0)][0], -1));
      const side = unit(cross(along, Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), other = cross(side, along);
      const ring = [];
      for (let k = 0; k <= sides; k++) {
        const a = k / sides * TAU, n = add(side.map((v) => v * Math.cos(a)), other, Math.sin(a));
        ring.push(point(add(p, n, r), n, cell, k / sides, i % 2, 0.92, Math.max(0, n[1] - 0.2) * 0.9, 0, motion));
      }
      if (before) for (let k = 0; k < sides; k++) quad(before[k], before[k + 1], ring[k], ring[k + 1]);
      before = ring;
    });
  }
  // A flat sheet about `c`, spanned by two half-edges.
  function sheet(c, right, up, cell, light, motion) {
    const [a, b, d, e] = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => {
      const p = add(add(c, right, i), up, j), l = light(p);
      return point(p, l.n, cell, (i + 1) / 2, (1 - j) / 2, l.shade, l.snow, 1, motion);
    });
    quad(a, b, d, e);
  }
  return { point, quad, limb, sheet, done: (lies) => { if (lies) for (let i = 11; i < at.length; i += TREE_FLOATS) at[i] = -1; return { at: new Float32Array(at), index: new Uint32Array(index) }; } };
}

const heading = (a, y = 0) => [Math.cos(a), y, Math.sin(a)];
const facing = (r) => { // two half-edges of a sheet turned any way, but more upright than flat
  const a = r() * TAU, right = [Math.cos(a), (r() - 0.5) * 0.7, Math.sin(a)];
  const lean = heading(a + Math.PI / 2, 0), up = unit(add([0, 1, 0], lean, (r() - 0.5) * 1.6));
  return [unit(right), up];
};

// Spruce: whorls of boughs, each a ridge with its twigs hanging either side.
function spruce(seed, { whorls, boughs, wide, broad = 0.50, distant = false }) {
  const r = rng(seed), m = mesh(), tips = [];
  m.limb([[[0, -0.03, 0], 0.017], [[0, 0.5, 0], 0.010], [[0, 0.99, 0], 0.002]], CELL.bark, 5, 0);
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
      // Keep one whorl of real branch ends for the occasional fall of snow.
      if (i === Math.floor(whorls * 0.43)) tips.push(ridge[2]);
      let before = null;
      ridge.forEach((p, j) => {
        // Across the fjord, join the foot of each bough straight to its tip.
        // Keep the ridge and both skirts, and the full bend on our own bank.
        if (distant && j === 1) return;
        const q = [0, 0.55, 1][j];
        const deep = 0.36 + 0.64 * q, row = [-1, 0, 1].map((s) => {
          const e = s === 0 ? p : add(add(p, side, s * half * 0.72), [0, -1, 0], half * hang);
          const nrm = unit([out[0] * 0.75 + side[0] * s * 0.45, 0.62 - 0.35 * Math.abs(s), out[2] * 0.75 + side[2] * s * 0.45]);
          return m.point(e, nrm, CELL.bough, q, 0.5 + s * 0.49, deep * (s === 0 ? 1 : 0.70), (s === 0 ? 1 : 0.18) * (0.55 + 0.45 * q), 1, 0.40 * q * q);
        });
        if (before) for (let s = 0; s < 2; s++) m.quad(before[s], row[s], before[s + 1], row[s + 1]);
        before = row;
      });
    }
  }
  m.sheet([0, 0.975, 0], [0.012, 0, 0], [0, 0.03, 0], CELL.needles, () => ({ n: [0, 1, 0], shade: 1, snow: 0.6 }), 0);
  return { ...m.done(), tips };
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

// ---- what lies about on the floor of the woods ----

// A boulder the ice left: a rounded block, cut by a few planes, sunk in the ground
// and no narrower down there, since the ground falls away before it. Its picture is
// moss at the top and damp stone at the foot: `bare` is how little moss it has.
function boulder(seed, bare, [wide, deep], UP = 9, ROUND = 14) {
  const r = rng(seed), m = mesh(), SHARP = 9;
  const planes = Array.from({ length: 15 }, () => {
    const y = r() * 2 - 1, a = r() * TAU, k = Math.sqrt(1 - y * y);
    return { n: [k * Math.cos(a), y, k * Math.sin(a)], far: 0.80 + 0.32 * r() };
  });
  let below = null;
  for (let i = UP; i >= 0; i--) { // from the top down
    const row = [], tip = Math.PI * i / UP;
    for (let j = 0; j <= ROUND; j++) {
      const a = TAU * (j % ROUND) / ROUND, dir = [Math.sin(tip) * Math.cos(a), -Math.cos(tip), Math.sin(tip) * Math.sin(a)];
      let sum = 0, n = [0, 0, 0];
      for (const p of planes) {
        const q = (dir[0] * p.n[0] + dir[1] * p.n[1] + dir[2] * p.n[2]) / p.far;
        if (q > 0) { sum += q ** SHARP; n = add(n, p.n, q ** (SHARP - 1) / p.far); }
      }
      const out = sum ** (-1 / SHARP), at = [dir[0] * out * wide, 0.32 + dir[1] * out * 0.68, dir[2] * out * deep], under = dir[1] < -0.05;
      if (under) { const foot = below[j].foot, down = -dir[1]; at[0] = foot[0] * (1 + 0.12 * down); at[2] = foot[2] * (1 + 0.12 * down); at[1] = foot[1] - 0.9 * down; n[1] = 0; }
      n = unit([n[0] / wide, n[1] / 0.68, n[2] / deep]);
      // Round its sides the picture goes with them, and lies flat over the top: drawn together to a point there, it would be a fan.
      const top = Math.min(1, Math.max(0, 2.5 * dir[1] - 1)), u = (1 - top) * (1 - Math.abs(1 - 2 * j / ROUND)) + top * (0.5 - 0.5 * dir[0]);
      const p = m.point(at, n, CELL.stone, u, Math.min(1, Math.max(0, 0.66 + bare - 0.40 * n[1] - 0.26 * at[1] + 0.20 * top * dir[2])), 0.42 + 0.50 * Math.min(1, Math.max(0, (at[1] + 0.1) / 0.6)), Math.max(0, n[1]), 0);
      row.push(Object.assign([p], { foot: under ? below[j].foot : at }));
    }
    if (below) for (let j = 0; j < ROUND; j++) m.quad(row[j][0], below[j][0], row[j + 1][0], below[j + 1][0]);
    below = row;
  }
  return m.done(true);
}
// What is left of a felled tree, as high as it is wide.
function stump(seed, winter) {
  const r = rng(seed), m = mesh();
  m.limb([[[0, -0.15, 0], 0.78], [[0, 0.12, 0], 0.56], [[0, 0.5, 0], 0.48], [[0.02, 1, 0], 0.46]], CELL.bark, 9);
  const top = Array.from({ length: 10 }, (_, k) => {
    const a = k / 9 * TAU, x = Math.cos(a) * 0.46, z = Math.sin(a) * 0.46;
    return m.point([0.02 + x, 1 + 0.06 * Math.sin(a + 1), z], [0, 1, 0], CELL.cut, 0.5 + x, 0.5 + z, 0.95, 1, 0);
  });
  const mid = m.point([0.02, 1.01, 0], [0, 1, 0], CELL.cut, 0.5, 0.5, 0.95, 1, 0);
  for (let k = 0; k < 9; k++) m.quad(mid, top[k], mid, top[k + 1]);
  if (winter) { // a cap of snow
    let before = null;
    for (const [y, wide] of [[0.80, 0.50], [0.98, 0.55], [1.12, 0.48], [1.20, 0.30], [1.23, 0.01]]) {
      const row = Array.from({ length: 10 }, (_, k) => { const a = k / 9 * TAU, out = heading(a); return m.point([out[0] * wide, y, out[2] * wide], unit([out[0], 0.3 + (y - 0.9) * 2, out[2]]), CELL.cut, 0.5, 0.5, 1, 1, 0); });
      if (before) for (let k = 0; k < 9; k++) m.quad(before[k], before[k + 1], row[k], row[k + 1]);
      before = row;
    }
  }
  for (let k = 0; k < 4; k++) { // the roots run out
    const a = k * TAU / 4 + r(), out = heading(a);
    m.limb([[add([0, 0.24, 0], out, 0.35), 0.20], [add([0, 0.02, 0], out, 0.70), 0.12], [add([0, -0.14, 0], out, 0.95), 0.05]], CELL.bark, 4);
  }
  return m.done(true);
}
// A dead tree still standing: silver, its top gone.
function snag(seed) {
  const r = rng(seed), m = mesh(), trunk = (h) => [0.03 * h + 0.012 * Math.sin(h * 6), h, 0.012 * Math.cos(h * 5)];
  m.limb([[trunk(-0.04), 0.045], [trunk(0.3), 0.034], [trunk(0.7), 0.026], [trunk(1), 0.012]], CELL.dead, 6);
  for (let k = 0; k < 11; k++) {
    const h = 0.28 + 0.66 * r(), a = k * 2.4 + r(), p = trunk(h), long = 0.07 + 0.17 * r() * (1.2 - h);
    m.limb([[p, 0.009], [add(add(p, heading(a), long), [0, 0.3, 0], long * (r() - 0.6)), 0.003]], CELL.dead, 3);
  }
  return m.done();
}
// Fern: fronds rising from one root and arching over.
function fern(seed) {
  const r = rng(seed), m = mesh();
  for (let k = 0; k < 9; k++) {
    const a = k * 2.4 + r() * 0.5, out = heading(a), side = heading(a + Math.PI / 2), long = 1.0 + 0.45 * r(), half = 0.26 * long;
    let before = null;
    for (const t of [0, 0.4, 0.75, 1]) {
      const p = add([0, long * (1.25 * t - 0.72 * t * t), 0], out, long * 0.95 * t);
      const row = [-1, 0, 1].map((s) => m.point(add(add(p, side, s * half), [0, -1, 0], Math.abs(s) * half * 0.35), unit([out[0] * 0.4 + side[0] * s * 0.3, 0.8, out[2] * 0.4 + side[2] * s * 0.3]), CELL.fern, t, 0.5 + s * 0.49, 0.62 + 0.36 * t, 0.5, 1));
      if (before) for (let s = 0; s < 2; s++) m.quad(before[s], row[s], before[s + 1], row[s + 1]);
      before = row;
    }
  }
  return m.done();
}

// A sheep in profile is about 30 pixels long across a cottage meadow.
// Keep the silhouette of the haunches, bent neck, ears and narrow muzzle.
function sheep() {
  const m = mesh();
  function oval(x, y, z, rx, ry, rz, shade, tilt = 0, sides = 6) {
    let last;
    const c = Math.cos(tilt), s = Math.sin(tilt);
    for (let j = 0; j <= 4; j++) {
      const row = [], angle = Math.PI * (j / 4 - 0.5);
      for (let k = 0; k < sides; k++) {
        const a = k * TAU / sides, u = Math.cos(angle) * Math.cos(a), v = Math.sin(angle), w = Math.cos(angle) * Math.sin(a);
        const p = [x + rx * u * c - ry * v * s, y + rx * u * s + ry * v * c, z + rz * w];
        const n = unit([u / rx * c - v / ry * s, u / rx * s + v / ry * c, w / rz]);
        row.push(m.point(p, n, CELL.dead, 0.5 + 0.18 * u, 0.5 + 0.28 * v, shade * (0.75 + 0.25 * v), 0, 0, motion));
      }
      if (last) for (let k = 0; k < sides; k++) {
        const next = (k + 1) % sides;
        m.quad(last[k], row[k], last[next], row[next]);
      }
      last = row;
    }
  }
  let motion = -1;
  for (const side of [-1, 1]) {
    for (const x of [-0.39, 0.36]) {
      oval(x + side * 0.06, 0.22, side * 0.14, 0.054, 0.36, 0.052, 0.42, x * side * 0.25, 4);
    }
    oval(-0.40, 0.52, side * 0.13, 0.195, 0.27, 0.14, 1.58);
  }
  oval(-0.06, 0.62, 0, 0.66, 0.37, 0.32, 1.7, -0.05, 10);
  motion = -2; // the neck and head turn together around the shoulder
  oval(0.54, 0.45, 0, 0.36, 0.20, 0.21, 1.48, -0.90);
  oval(0.78, 0.24, 0, 0.235, 0.125, 0.13, 0.32, -0.95);
  for (const side of [-1, 1]) oval(0.72, 0.35, 0.14 * side, 0.05, 0.04, 0.12, 0.38);
  return m.done();
}

// A bicycle rests against the top rail. The tyres sit 42 cm uphill
// toward the track on the sloping verge, just above the post foot.
function bicycle() {
  const m = mesh(), normal = unit([0, 0.295, 1]);
  const point = (x, y, shade, offset = 0) => m.point([x, y + 0.063, 0.42 - 0.295 * y + offset],
    normal, CELL.dead, 0.5, 0.5, shade, 0, 0, 0);
  function tube(x, y, u, v, width, shade, offset = 0.04) {
    const scale = width / (2 * Math.hypot(u - x, v - y));
    const dx = (y - v) * scale, dy = (u - x) * scale;
    m.quad(point(x - dx, y - dy, shade, offset), point(u - dx, v - dy, shade, offset),
      point(x + dx, y + dy, shade, offset), point(u + dx, v + dy, shade, offset));
  }
  for (const x of [-0.54, 0.54]) {
    const rim = Array.from({ length: 20 }, (_, i) => {
      const a = TAU * i / 20;
      const arc = (r, shade) => point(x + r * Math.cos(a), 0.35 + r * Math.sin(a), shade);
      return [arc(0.35, 0.18), arc(0.294, 0.18), arc(0.294, 1.75), arc(0.267, 1.75)];
    });
    rim.forEach((p, i) => {
      const q = rim[(i + 1) % rim.length];
      m.quad(p[0], q[0], p[1], q[1]);
      m.quad(p[2], q[2], p[3], q[3]);
    });
    for (let i = 0; i < 4; i++) {
      const dx = 0.28 * Math.cos(i * TAU / 8), dy = 0.28 * Math.sin(i * TAU / 8);
      tube(x - dx, 0.35 - dy, x + dx, 0.35 + dy, 0.018, 1.1, -0.01);
    }
  }
  // Rear stays, seat tube, crossbar, down tube and fork.
  tube(-0.54, 0.35, -0.07, 0.29, 0.05, 0.34);
  tube(-0.54, 0.35, -0.22, 0.79, 0.049, 0.34);
  tube(-0.07, 0.29, -0.25, 0.92, 0.06, 0.38);
  tube(-0.22, 0.79, 0.34, 0.85, 0.06, 0.36);
  tube(-0.07, 0.29, 0.39, 0.75, 0.065, 0.36);
  tube(0.54, 0.35, 0.31, 0.96, 0.055, 0.34);
  tube(-0.40, 0.94, -0.11, 0.92, 0.085, 0.16);
  tube(0.31, 0.95, 0.43, 1.03, 0.05, 1.72, 0.05);
  tube(0.46, 1.03, 0.26, 1.03, 0.06, 0.17);
  tube(-0.07, 0.29, 0.04, 0.17, 0.04, 1.65, 0.08);
  tube(-0.02, 0.17, 0.11, 0.17, 0.046, 0.19, 0.09);
  return m.done();
}

// Short lengths of retaining wall and split rail fence. The same stone,
// end grain and dead wood as the forest floor, in the near-bank batch.
function trackside(kind, winter = false) {
  const wall = kind === 'wall';
  const m = mesh(), r = rng(473);
  // Keep the mailbox rigid without the winter brightening used for stones.
  const motion = kind === 'mailbox' ? 0 : -1;
  function block(left, right, low, high, z, depth, cell, shade) {
    const front = z + depth, back = z - depth;
    // Crop below the moss at the top of the stone tile.
    const start = wall ? 0.42 + 0.18 * r() : 0, height = wall ? 0.40 : 1;
    const quad = (origin, across, up, normal, light, snow) => {
      m.quad(...[0, 1, 2, 3].map((i) => {
        const u = i % 2, v = i >> 1;
        const p = add(add(origin, across, u), up, v);
        return m.point(p, normal, cell, u, start + (1 - v) * height, light * shade, snow, 0, motion);
      }));
    };
    const x = [right - left, 0, 0], y = [0, high - low, 0], out = [0, 0, 2 * depth];
    quad([left, low, front], x, y, [0, 0, 1], 0.94, 0);
    quad([left, high, front], x, [0, 0, -2 * depth], [0, 1, 0], 1, wall && high < 0.9 ? 0 : 1);
    quad([left, low, back], out, y, [-1, 0, 0], 0.74, 0);
    quad([right, low, front], [0, 0, -2 * depth], y, [1, 0, 0], 0.72, 0);
  }
  if (wall) {
    for (let row = 0; row < 4; row++) {
      for (let left = -2.5; left < 2.5;) {
        let right = left + 0.36 + 0.48 * r();
        if (right > 2.23) right = 2.5;
        const y = row * 0.27 - 0.12;
        block(left, right, y, y + 0.27 + (row === 3 ? 0.04 * r() : 0), -0.027 * row, 0.19 + 0.04 * r(), CELL.stone, 0.62 + 0.12 * row + 0.26 * r());
        left = right;
      }
    }
  } else {
    // Each section owns its left post. Only the last needs a post to
    // its right, so neighbouring sections never draw the same timber twice.
    const post = (x) => block(x - 0.05, x + 0.05, -0.14, 0.95 + 0.07 * r(), 0, 0.06, CELL.dead, 0.88);
    if (kind === 'mailbox') {
      // Mounted on the track side of the gatepost, proud of the upper rail.
      post(0);
      block(-0.085, 0.085, 0.72, 0.94, 0.09, 0.04, CELL.dead, 0.82);
      block(-0.128, 0.128, 0.65, 0.96, 0.20, 0.08, CELL.dead, 0.55);
      block(-0.145, 0.145, 0.94, 1.0, 0.21, 0.102, CELL.dead, 0.82);
      block(-0.105, 0.105, 0.87, 0.90, 0.285, 0.008, CELL.dead, 0.20);
      block(-0.075, 0.075, 0.76, 0.81, 0.285, 0.008, CELL.birchBark, 1.45);
      if (winter) block(-0.151, 0.151, 1.0, 1.048, 0.21, 0.108, CELL.birchBark, 1.2);
    } else if (kind === 'post') post(0);
    else {
      for (const x of [-2.5, -5 / 6, 5 / 6]) post(x);
      for (const y of [0.39, 0.77]) block(-2.5, 2.5, y, y + 0.095, 0.08, 0.034, CELL.dead, 1.15);
    }
  }
  return m.done();
}

// The face of each cutting and the scrub on top share the same skyline.
// Metres along, above and towards the track, before scaling to unit height.
export const CUT_HEIGHT = 13;
function ridge(seed, shoulder, slope) {
  const r = rng(seed);
  return Array.from({ length: 69 }, (_, i) => {
    // Spend more of the same mesh on the two exposed ends of the cut.
    const t = (i - 34) / 34;
    const x = 19.72 * t + 1.85 * Math.sin(Math.PI * t) + 0.18 * r();
    const high = 13.6 + 0.48 * Math.sin(0.47 * x + seed) + 0.18 * Math.sin(1.3 * x + seed) + 0.32 * r();
    const edge = (x - shoulder) / (19 - Math.sign(x - shoulder) * shoulder);
    // The end of a blast breaks off in steps. Vary the shoulder on
    // either side, keeping the same crest for roots, shade and moonlight.
    const end = Math.abs(edge);
    const broken = Math.sin(x * 1.25 + seed) + 0.45 * Math.sin(x * 3.45 - seed);
    const taper = Math.min(1, end ** (slope + 1.5 * Math.sign(edge)));
    const chips = 0.85 * Math.sin(8.6 * x + seed);
    const y = (high + (3.7 * broken + chips) * taper) * (1 - taper) - 0.5;
    return [x, y, 0.9 * Math.sin(x * 0.68 + seed) + 0.8 * r() - 1.2];
  });
}
export const RIDGES = {
  nearcut1: ridge(52, 6, 6), nearcut2: ridge(85, -4, 8), nearcut3: ridge(90, -7, 5),
};

function cutting(crest, seed) {
  const m = mesh(), r = rng(seed), rake = r() * 0.44 - 0.22, tile = 13 + seed % 6;
  // Fractures run obliquely down the face. The cut steps back in places
  // and rolls away behind the trees, below the surface of the bank.
  const cols = crest.map(([x, h, z]) => {
    const ledge = 0.5 + 0.23 * Math.sin(x * 0.28 + seed);
    return Array.from({ length: 18 }, (_, j) => {
      if (j === 15) return [x, h, z];
      if (j > 15) return [x, j === 16 ? h - 0.65 : -2, z - (j === 16 ? 1.6 : 6)];
      const t = (j + r() * 0.45) / 15, y = t * (h + 2) - 2;
      const shelf = Math.max(0, Math.min(1, 7 * (ledge - t))) * (0.72 + 0.7 * Math.sin(x * 0.73));
      return [x + (y - h) * rake + 0.23 * r(), y, z + 3.9 * (1 - t) + shelf + r() * 0.52];
    });
  });
  let last, u = 0;
  cols.forEach((col, i) => {
    const left = cols[i - 1] || col, right = cols[i + 1] || col;
    // Follow the folds across the stone so the grain continues around corners.
    u += Math.hypot(col[15][0] - left[15][0], col[15][2] - left[15][2]) / tile;
    const row = col.map(([x, y, z], j) => {
      const across = add(right[j], left[j], -1);
      const up = add(col[Math.min(j + 1, 17)], col[Math.max(0, j - 1)], -1);
      const n = unit(cross(across, up));
      const shade = 0.72 + 0.23 * Math.min(1, j / 6) + 0.09 * r();
      return m.point([x / CUT_HEIGHT, y / CUT_HEIGHT, z / CUT_HEIGHT], n, null, u + 0.01 * y, (0.32 * z - y + 0.12 * x) / tile,
        shade, n[1] * (j >= 15 ? 0.67 : 0.96) - 0.28 + r() * 0.12, 0, 0);
    });
    if (last) for (let j = 1; j < row.length; j++) m.quad(last[j - 1], row[j - 1], last[j], row[j]);
    last = row;
  });
  return m.done();
}

// A metal kilometre plate on a narrow post. The lettering takes the top
// four fifths of the texture, the galvanized steel the remainder.
function marker() {
  const m = mesh();
  function box(w, bottom, top, back, front, plate) {
    const face = (n, points, lettered = false) => m.quad(...points.map(([x, y, z], i) =>
      m.point([x, y, z], n, null, i % 2, lettered ? (i < 2 ? 0.8 : 0) : 0.9, 1, n[1] ? 1 : -0.5, 0, 0)));
    face([0, 0, 1], [[-w, bottom, front], [w, bottom, front], [-w, top, front], [w, top, front]], plate);
    for (const x of [-w, w]) face([Math.sign(x), 0, 0], [[x, bottom, front], [x, bottom, back], [x, top, front], [x, top, back]]);
    face([0, 1, 0], [[-w, top, front], [w, top, front], [-w, top, back], [w, top, back]]);
  }
  box(0.019, -0.04, 0.95, -0.034, 0, false);
  box(0.154, 0.81, 1, 0, 0.017, true);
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

// Darker toward the foot, where it stands in its own shade: a shadow that costs nothing.
const rooted = (model) => {
  for (let i = 0; i < model.at.length; i += TREE_FLOATS) model.at[i + 8] *= 0.45 + 0.55 * Math.min(1, Math.max(0, model.at[i + 1] / 0.55));
  return model;
};

export function growTrees(winter = false) {
  const near = winter ? NEAR_BARE : NEAR, far = winter ? { ...FAR, bare: true, forks: 2, size: 0.10, sheets: 1, trim: 0 } : FAR;
  return {
    ...(!winter && { nearsheep: sheep(), nearbike: bicycle() }),
    nearcut1: cutting(RIDGES.nearcut1, 52), nearcut2: cutting(RIDGES.nearcut2, 85), nearcut3: cutting(RIDGES.nearcut3, 90),
    nearmarker: marker(),
    nearwall: trackside('wall'), nearfence: trackside('fence'), nearpost: trackside('post'), nearmailbox: trackside('mailbox', winter),
    ...Object.fromEntries([0.205, 0.29, 0.25, 0.27, 0.23].flatMap((wide, i) => {
      const shape = { whorls: 15, wide, boughs: i === 2 ? 6 : 7 };
      const name = `spruce${i + 1}`;
      return [[name, spruce(i + 1, { ...shape, distant: true })], [`near-${name}`, spruce(i + 1, shape)]];
    })),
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
    nearrock1: boulder(61, 0, [0.90, 0.80]), nearrock2: boulder(62, 0.16, [1.10, 0.90]), nearrock3: boulder(69, 0.06, [0.75, 0.80]),
    nearstone1: rooted(boulder(73, 0.02, [0.95, 0.75], 6, 9)), nearstone2: rooted(boulder(78, 0.12, [0.75, 0.85], 6, 9)), // what broke off them
    nearstump: rooted(stump(64, winter)), nearsnag: snag(66), nearfern: fern(67),
    nearshrub: rooted(leafy(46, winter ? { ...BUSH, bare: true, sheets: 1, size: 0.2, trim: 0.02 } : { ...BUSH, limbs: 4, sheets: 2, size: 0.19, trim: 0.02 })),
    nearbrush: rooted(leafy(48, winter ? { ...BUSH, bare: true, sheets: 1, stems: 3, limbs: 3, size: 0.24, trim: 0.02 } : { ...BUSH, stems: 3, limbs: 3, sheets: 2, size: 0.24, trim: 0.02 })), // the same with less to it, for the brow
  };
}
