// A river gorge. At some of the narrow inlets the mountains come right down to the
// line instead: the channel closes, and a river runs out toward the train between
// steep walls, over ledges and boulders that never move while the water does.
//
// All of it is one model, laid over the ordinary land and standing higher than what
// it covers. It is worked out once, with the other models, so nothing is built while
// the train moves and nothing is drawn, or paid for, anywhere else on the line.
//
// The model has its own metres: `u` along the track from the middle of the gorge and
// `d` out from the window. place() bends it to the inlet it lies in, and half of them
// are turned about, left for right.

import { rng, sampleNoise } from './noise.js';
import { ARM, arm, armMiddle, HALF_FOV, chance } from './fjords.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const GORGE_FROM = 58, GORGE_TO = 1150; // metres out: from under our own bank to behind its last spur
export const GORGE_HALF = 470; // and how far to either side of its middle it can meet the water or the shore
const HEAD = 800; // where the river has turned out of sight, and the valley closes

// ---- which inlets ----

// Not every narrow one, and never two that could be seen together. The rest keep
// their open water and their viaducts.
const chosen = (i) => arm(i).rise === 12 && chance(i, 0x618b)() < 0.55;
export function gorge(i) {
  if (!chosen(i) || chosen(i - 1) || (chosen(i - 2) && !chosen(i - 3))) return null;
  const a = arm(i);
  return { x: a.x, turn: a.turn, way: rng((Math.imul(i, 0x1b873593) ^ 0x5b7) >>> 0)() < 0.5 ? -1 : 1, i };
}

const kept = new Map();
const held = (i) => {
  if (!kept.has(i)) {
    if (kept.size > 24) kept.clear();
    kept.set(i, gorge(i));
  }
  return kept.get(i);
};
// The one that `x` lies in, or null.
export function gorgeAt(x, margin = 0) {
  const k = Math.floor(x / ARM);
  for (let i = k - 1; i <= k + 1; i++) {
    const g = held(i);
    if (g && Math.abs(x - g.x) < GORGE_HALF + margin) return g;
  }
  return null;
}
// At the far end the valley widens, its centre can bend by a tenth of
// the distance, and the train can be 10 m either side of the scenery update.
const flare = (d) => 0.42 * Math.max(0, d - 330);
const margin = flare(GORGE_TO) + 34 + GORGE_TO * (HALF_FOV * 1.1 + 0.10) + 12;
export const GORGE_REACH = GORGE_HALF + margin;
export const gorgeInView = (x) => gorgeAt(x, margin);

// ---- its shape ----

// The ledges the river falls over: where the foot of each is, how far back its lip
// lies and how high it is, metres; then how it slants across the stream, and a number
// for its own ragged edge, or it would be a weir. Between them it runs, quick and shallow.
export const LEDGES = [[136, 9, 1.0, 0.55, 1], [158, 7, 1.3, -0.30, 4], [204, 9, 2.6, 0.42, 2], [226, 8, 1.5, -0.65, 6], [292, 14, 4.2, -0.38, 3], [338, 12, 2.2, 0.60, 7], [408, 22, 5.6, 0.45, 5], [470, 14, 3, -0.6, 9], [560, 26, 8, 0.4, 8]];
// The ledges are ordered. Slant can shift a lip by at most
// 17 * 0.65 + 2.6 + 1.3 metres, so only nearby lips need trigonometry.
const SHIFT = 15;
const RUNS = 0.021; // how steeply it falls between them
const lip = (off, slant, k) => slant * off + 2.6 * Math.sin(off * 0.41 + 2.1 * k) + 1.3 * Math.sin(off * 1.13 + 3.7 * k);

// How high the water stands `d` metres out and `off` from the middle of the stream, and
// how steeply it runs there.
export function riverHeight(d, off = 0) {
  let y = 0.9 + RUNS * (d - GORGE_FROM);
  const across = clamp(off, -17, 17);
  for (const [at, back, tall, slant, k] of LEDGES) {
    if (d < at - SHIFT) break;
    y += d > at + back + SHIFT ? tall : tall * smooth(at, at + back, d + lip(across, slant, k));
  }
  return y + 0.16 * Math.max(0, d - HEAD) ** 1.02;
}
const fall = (d, off = 0) => (riverHeight(d + 0.5, off) - riverHeight(d - 0.5, off));
// 0 where it glides, 1 where it is all white. What a ledge stirs up runs on below it.
export function rapids(d, off = 0) {
  let w = 0;
  for (const [at, back, tall, slant, k] of LEDGES) {
    const far = 12 + 6 * tall;
    if (d < at - far - SHIFT || d > at + back * 1.1 + SHIFT) continue;
    const p = d + lip(clamp(off, -17, 17), slant, k);
    w = Math.max(w, (p < at ? smooth(at - far, at - 1, p) * 0.85 : 1 - smooth(at + back * 0.75, at + back * 1.1, p)) * smooth(0, 2.4, tall + 0.6));
  }
  return w;
}
export const riverMiddle = (d) => 15 * smooth(96, 190, d) * Math.sin(d / 47 + 0.4) + 34 * smooth(230, 420, d) * Math.sin(d / 118 - 0.9) - 6;
export const riverHalf = (d) => 13.5 + 2.6 * Math.sin(d / 29) + 1.5 * Math.sin(d / 13 + 2) - 2.6 * rapids(d) + 4 * (1 - smooth(70, 150, d));

// The least of several, eased into each other.
const least = (k, ...v) => { const low = Math.min(...v); return low - k * Math.log(v.reduce((n, x) => n + Math.exp((low - x) / k), 0)); };

// The land in the model's own metres, and `e`, how far from the river's edge.
export function gorgeShape(noise) {
  const n = (a, b) => sampleNoise(noise, a / 64, b / 64);
  function ground(u, d) {
    const off = u - riverMiddle(d), side = off < 0 ? 0 : 23.4, dist = Math.abs(off);
    const stones = n(u / 6.5, d / 9 + 7), mound = n(u / 27, d / 33 + 11);
    const e = dist - riverHalf(d) + 2.2 * n(d / 15, side + 3) + 1.4 * stones;
    const water = riverHeight(d, off * (1 - smooth(20, 45, dist)));
    // A shelving bed, and a bank of stones and gravel.
    const bank = water + (e < 0 ? -1.7 * smooth(0, 5, -e) : 1.5 * smooth(0, 6, e) + 0.055 * Math.min(e, 70)) + 0.9 * stones * smooth(-1, 6, e) + 1.8 * mound * smooth(4, 26, e);
    // Before the gorge the river has spread itself a flat: the walls stand back from
    // it, or the train would be past before one had looked in.
    const flat = 78 * (1 - smooth(120, 226, d)) ** 1.3;
    // Buttresses and clefts, each side its own.
    const ribs = 19 * n(d / 66, side) + 9 * n(d / 31, side + dist / 120);
    const up = Math.max(0, e - 3 - flat + ribs);
    // Up the wall to a shoulder where the forest stands. (Its ledges are the shader's:
    // at this size they would fall between the corners of the model.)
    const tall = (47 + 0.12 * Math.min(d, 700)) * (1 + 0.55 * n(d / 105, side + 5));
    const steep = 2.9 * up * up / (up + 5), rise = steep < tall ? steep : tall + (steep - tall) * 0.24;
    // Where the shore of all this runs: out from under our own bank by the river, back
    // to the old one at either end.
    const wide = Math.abs(u) + 26 * n(u / 90, 3.3);
    const shore = GORGE_FROM - 8 + 290 * smooth(150, GORGE_HALF - 20, wide), out = d - shore + 20 * n(u / 41, d / 70 + 2);
    const meadow = 24 + 46 * (1 - smooth(70, 210, wide)), hill = Math.max(0, out - meadow);
    // Crags stand out of its woods.
    const crag = 21 * smooth(-0.12, 0.24, n(u / 74 + 2, d / 58) + 0.5 * mound);
    const front = 3.2 + 0.10 * out + 0.76 * hill ** 1.02 + crag * smooth(0, 38, hill);
    // And no higher than leaves the peaks behind it, and the sky, their room.
    const crest = 19 + d * (0.205 + 0.075 * n(u / 120, d / 210 + 4) + 0.05 * n(u / 47, d / 90) + 0.04 * smooth(180, 420, d) * (1 - smooth(40, 210, dist)));
    const ends = 0.62 * (GORGE_HALF + flare(d) - Math.abs(u) + 34 * n(d / 80, side + 1));
    return { y: least(1.2 + 0.07 * rise, bank + rise, front, crest, ends), e, water };
  }
  return { ground, height: (u, d) => ground(u, d).y };
}

// From the line to the model's metres and back. It lies along the middle of its inlet.
export const gorgeBend = (g, d) => armMiddle(g, d) - g.x;
export const intoGorge = (g, x, d) => (x - g.x - gorgeBend(g, d)) * g.way;
export const outOfGorge = (g, u, d) => g.x + gorgeBend(g, d) + g.way * u;

// Its height at a point along the line, or far below everything where there is none.
const shapes = new WeakMap();
function shapeFor(noise) {
  if (!shapes.has(noise)) shapes.set(noise, gorgeShape(noise));
  return shapes.get(noise);
}
export function gorgeHeight(noise, x, d) {
  if (d < GORGE_FROM || d > GORGE_TO) return -99;
  const g = gorgeAt(x, flare(d) + 160);
  if (!g) return -99;
  return shapeFor(noise).height(intoGorge(g, x, d), d);
}
export function besideRiver(noise, g, x, d) {
  return shapeFor(noise).ground(intoGorge(g, x, d), d);
}

// ---- the boulders ----

// In the river, where the water breaks over and round them, and strewn on its banks.
// [u, d, half its width, how far it stands out of the ground or the water]
export const boulders = (() => {
  let list = null;
  return () => {
    if (list) return list;
    const r = rng(0x60a9e), wet = [], dry = [];
    for (const [at, back, tall] of LEDGES) {
      const n = Math.round(4 + tall * 0.7);
      for (let k = 0; k < n; k++) {
        const d = at - 13 + r() * (back + 19), half = riverHalf(d), across = (k + 0.2 + 0.6 * r()) / n * 2 - 1;
        const size = (0.8 + 1.5 * r() ** 1.6) * (1 + d / 700);
        if (wet.every(([u, o, s]) => Math.hypot(u - riverMiddle(d) - across * half, o - d) > (s + size) * 1.35)) wet.push([riverMiddle(d) + across * half * 0.92, d, size, 0.45 + 0.35 * r()]);
      }
    }
    for (let k = 0; k < 11; k++) { // and one here and there in the quieter water
      const d = 92 + 430 * r(), size = (0.6 + 1.1 * r()) * (1 + d / 700), u = riverMiddle(d) + (r() * 1.7 - 0.85) * riverHalf(d);
      if (wet.every(([a, o, s]) => Math.hypot(u - a, o - d) > (s + size) * 2)) wet.push([u, d, size, 0.35 + 0.3 * r()]);
    }
    for (let k = 0; k < 96; k++) {
      const d = 92 + 380 * r() ** 1.35, side = r() < 0.5 ? -1 : 1, size = (0.55 + 1.9 * r() ** 2.6) * (1 + d / 800);
      dry.push([riverMiddle(d) + side * (riverHalf(d) + 0.5 + 13 * r() ** 1.7), d, size, 0.5 + 0.35 * r()]);
    }
    return list = { wet, dry };
  };
})();

// A stone: a ball cut by a dozen planes, their edges worn round.
function stone(seed) {
  const r = rng(seed), cuts = Array.from({ length: 13 }, () => {
    const a = r() * 2 * Math.PI, y = r() * 2 - 1, w = Math.sqrt(1 - y * y);
    return [w * Math.cos(a), y, w * Math.sin(a), 0.62 + 0.36 * r()];
  });
  const reach = (p) => {
    let sum = 0;
    for (const [x, y, z, far] of cuts) { const lean = p[0] * x + p[1] * y + p[2] * z; if (lean > 0.05) sum += (lean / far) ** 11; }
    return Math.min(1.2, sum ** (-1 / 11));
  };
  return reach;
}
const unit = (v) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
function ball(times) {
  const g = (1 + Math.sqrt(5)) / 2;
  let at = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(unit);
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (; times > 0; times--) {
    const mids = new Map(), mid = (a, b) => {
      const key = Math.min(a, b) * 4096 + Math.max(a, b);
      if (!mids.has(key)) { mids.set(key, at.length); at.push(unit(at[a].map((v, i) => v + at[b][i]))); }
      return mids.get(key);
    };
    faces = faces.flatMap(([a, b, c]) => { const [p, q, s] = [mid(a, b), mid(b, c), mid(c, a)]; return [[a, p, s], [b, q, p], [c, s, q], [p, q, s]]; });
  }
  return { at, faces };
}

// ---- what stands there ----

const SPRUCE = ['spruce1', 'spruce2', 'spruce5', 'spruce1', 'spruce4', 'spruce2', 'spruce3', 'pine1', 'pine2', 'pine3'];
const BIRCH = ['birch1', 'birch2', 'birch3', 'birch4'];
// The trees on `len` metres of the line from `x0`: on the shoulders and the flats, thin
// on the ledges, none on bare rock or where the river comes in spate.
export function gorgeWoods(noise, x0, len, r, put) {
  if (!gorgeAt(x0 + len / 2, 420)) return;
  const height = (x, d) => gorgeHeight(noise, x, d);
  const at = (x, d) => {
    const g = gorgeAt(x, 0.42 * Math.max(0, d - 330));
    if (!g) return null;
    const { y, e } = besideRiver(noise, g, x, d);
    return { g, y, e, steep: Math.hypot(height(x + 1.5, d) - height(x - 1.5, d), height(x, d + 1.5) - height(x, d - 1.5)) / 3 };
  };
  for (let i = 0; i < 102; i++) {
    const x = x0 + r() * len, depth = 98 + 540 * r() ** 1.85, d = rows.find(v => v >= depth);
    const kind = r(), size = r(), shade = r(), chance = r(), which = r();
    // Concentrate trees on the visible banks. Above the rim only a few
    // crowns on the distant slopes can break the skyline.
    if (i >= 20 && d > 330) continue;
    const here = at(x, d);
    if (!here) continue;
    const { y, e, steep } = here, low = e < 16;
    if (e < 4 || y < 2.5 || steep > 1.7) continue;
    const stand = sampleNoise(noise, x / 9000, d / 9000 + 0.31);
    if (chance < 0.10 - 1.7 * stand + 0.42 * smooth(0.7, 1.7, steep) + (low ? 0.45 : 0)) continue;
    const birch = kind < (low || y < 14 ? 0.45 : 0.10), names = birch ? BIRCH : SPRUCE;
    const tall = (birch ? 6 : 8) + size * (birch ? 5 : 9 * (1 - 0.35 * smooth(0.8, 1.7, steep)));
    const root = rootHeight(noise, here.g, x, d, y);
    if (root > 2) put(names[Math.floor(which * names.length)], x, d, root - 0.5 - 0.3 * steep, tall, 0.62 + shade * 0.32);
  }
  // The flats before the walls are wooded too, in stands, with grass between them and by
  // the river. From the line even the tallest there stands below the horizon.
  for (let i = 0; i < 6; i++) {
    const cx = x0 + r() * len, cd = 106 + 112 * r(), some = 3 + Math.floor(8 * r()), big = 4 + 6 * r(), leafy = r() < 0.6;
    for (let k = 0; k < some; k++) {
      const x = cx + (r() - 0.5) * 17, d = cd + (r() - 0.5) * 13, h = big * (0.6 + 0.7 * r()), kind = r(), which = r(), shade = r();
      const here = at(x, d);
      if (!here || here.e < 5 || here.y < 2 || here.y > 15 || here.steep > 0.6) continue;
      const names = kind < (leafy ? 0.85 : 0.2) ? BIRCH : SPRUCE;
      put(names[Math.floor(which * names.length)], x, d, here.y - 0.4, h, 0.6 + shade * 0.32);
    }
  }
}

// The air over each ledge is full of water: [x, height, d, how wide, how high, how thick].
export function gorgeSpray(g) {
  return LEDGES.map(([at, back, tall]) => ({
    x: outOfGorge(g, riverMiddle(at - 1), at - 1), d: at - 1, y: riverHeight(at - 2) - 0.2,
    wide: riverHalf(at) * 1.5, high: 2.2 + 1.5 * tall, much: 0.42 + 0.05 * tall,
  })).filter((_, i) => LEDGES[i][2] > 2);
}

// Slopes to the first and last visible water across a whole 20 m scenery step.
// Search from each edge so open water costs just two probes. Leave an extra
// probe interval plus room for roll, wave displacement and linear filtering.
export function gorgeWater(noise, g, x, eye) {
  const step = HALF_FOV * 1.04 / 8;
  const { height } = shapeFor(noise);
  function visible(k) {
    const ray = k * step;
    for (let from = x - 13; from <= x + 13; from += 26) {
      let shown = -0.19; // leave room below the tips of the winter grass
      for (let d = 96; d < HEAD; d += d < 400 ? 7 : 14) {
        const y = height(intoGorge(g, from + ray * d, d), d);
        if (y < 0.4) { if (-eye / d > shown) return true; } else shown = Math.max(shown, (y - eye) / d);
        if (shown > 0) break;
      }
      if (shown < 0) return true;
    }
    return false;
  }
  let left = -8, right = 8;
  while (left <= right && !visible(left)) left++;
  if (left > right) return null;
  while (right > left && !visible(right)) right--;
  const pad = step + 0.04;
  return [left * step - pad, right * step + pad];
}

// ---- the model ----

export const GORGE_FLOATS = 9; // u, height, d | its normal, z toward the window | how open to the sky, metres from the river (-1 a stone), height above the water
export const RIVER_FLOATS = 8; // u, height, d | how steeply it falls along and across, seconds from the first row | across -1 to 1, how white

// Rows closer together near the line and at the ledges; columns closer together by the river.
const rowsOf = (from, to, share, most) => { const out = [from]; while (out.at(-1) < to) out.push(out.at(-1) + Math.min(most, Math.max(1.5, out.at(-1) * share))); return out; };
const COLUMNS = (() => {
  const out = [0];
  for (let gap = 1.6; out.at(-1) < 455;) { if (out.at(-1) > 62) gap *= 1.06; out.push(out.at(-1) + gap); }
  return [...out.slice(1).reverse().map((v) => -v), ...out];
})();

const rows = rowsOf(GORGE_FROM, GORGE_TO, 0.0165, 16);
const rowCentre = d => riverMiddle(d) * (1 - smooth(560, 900, d));
const rowSpread = d => 0.86 + d / 620;

// Plant along a terrain row. High on the shoulders the vertices are
// metres apart, so the actual surface can be below the analytic height.
function rootHeight(noise, g, x, d, y) {
  const mid = rowCentre(d), spread = rowSpread(d);
  const u = intoGorge(g, x, d), c = (u - mid) / spread;
  const right = COLUMNS.findIndex(v => v >= c);
  if (right <= 0) return -99;
  const a = mid + COLUMNS[right - 1] * spread, b = mid + COLUMNS[right] * spread;
  const { height } = shapeFor(noise);
  return Math.min(y, (height(a, d) * (b - u) + height(b, d) * (u - a)) / (b - a));
}

export function buildGorge(noise) {
  const { ground } = gorgeShape(noise), at = [], index = [];
  const wide = COLUMNS.length;
  const grid = rows.map((d) => {
    const spread = rowSpread(d), mid = rowCentre(d);
    return COLUMNS.map((c) => ({ u: mid + c * spread, d, ...ground(mid + c * spread, d) }));
  });
  // How high the ground is at `u` on a row, between its points, counting on from the `c`th.
  const across = (row, c, u) => {
    const way = u < row[c].u ? -1 : 1;
    while (row[c + way] && (row[c + way].u - u) * way < 0) c += way;
    const p = row[c], q = row[c + way] ?? p;
    return p === q ? p.y : p.y + (q.y - p.y) * (u - p.u) / (q.u - p.u);
  };
  grid.forEach((row, r) => row.forEach((here, c) => {
    // The slope along the row, then out from the window with what the row's own slant adds taken off.
    const a = row[Math.max(0, c - 1)], b = row[Math.min(wide - 1, c + 1)], du = (b.y - a.y) / (b.u - a.u);
    const p = grid[Math.max(0, r - 1)][c], q = grid[Math.min(rows.length - 1, r + 1)][c], dd = (q.y - p.y - du * (q.u - p.u)) / (q.d - p.d);
    // How much of the sky it sees past the wall across the river and its own.
    let shut = 0;
    for (const far of [-38, -14, 14, 38]) shut += Math.max(0, Math.atan2(across(row, c, here.u + far) - here.y, Math.abs(far))) / (Math.PI / 2) / 4;
    // The last row drops away behind the crest before it, where no eye comes.
    at.push(here.u, r === rows.length - 1 ? -8 : here.y, here.d, ...unit([-du, 1, dd]), 1 - 0.95 * shut, Math.max(0, here.e), here.y - here.water * (1 - smooth(18, 60, here.e)));
  }));
  for (let r = 0; r + 1 < rows.length; r++) for (let c = 0; c + 1 < wide; c++) {
    const a = r * wide + c, b = a + wide;
    // All of it under water, under the old land's shore: nothing to draw.
    if ([a, a + 1, b, b + 1].every((k) => at[k * GORGE_FLOATS + 1] < -5)) continue;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  // The stones, smooth where the water has them and set well into the ground.
  const fine = ball(2), rough = ball(1), { wet, dry } = boulders();
  const level = ([u, d]) => Math.abs(ground(u + 1, d).y - ground(u - 1, d).y) < 1.4;
  const r = rng(0x57a);
  for (const [list, inWater] of [[wet, true], [dry.filter(level), false]]) for (const [u, d, size, out] of list) {
    const reach = stone(Math.floor(r() * 1e9)), { at: ps, faces } = size > 1.25 && d < 330 ? fine : rough, from = at.length / GORGE_FLOATS;
    const turn = r() * 6.28, c = Math.cos(turn), s = Math.sin(turn), long = 1 + 0.45 * r(), high = 0.66 + 0.24 * r();
    const floor = inWater ? riverHeight(d, u - riverMiddle(d)) : ground(u, d).y, y = floor + size * high * (2 * out - 1);
    const p = ps.map((v) => { const k = reach(v) * size, x = v[0] * k * long, z = v[2] * k; return [u + c * x - s * z, y + v[1] * k * high, d + s * x + c * z]; });
    const ns = p.map(() => [0, 0, 0]);
    for (const [a, b, q] of faces) {
      const [e, f] = [b, q].map((k) => p[k].map((v, i) => v - p[a][i])), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      // Outward, whichever way round the face was listed.
      const o = n[0] * (p[a][0] - u) + n[1] * (p[a][1] - y) + n[2] * (p[a][2] - d) < 0 ? -1 : 1;
      for (const k of [a, b, q]) for (let i = 0; i < 3; i++) ns[k][i] += o * n[i];
      index.push(from + a, from + b, from + q);
    }
    p.forEach((v, k) => { const n = unit(ns[k]); at.push(...v, n[0], n[1], -n[2], inWater ? 0.86 : 0.92, -1, v[1] - floor); });
  }

  // Both passes hide fully submerged triangles. Keep crossings of the
  // waterline, including a small margin for depth precision.
  let end = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (Math.max(at[a * GORGE_FLOATS + 1], at[b * GORGE_FLOATS + 1], at[c * GORGE_FLOATS + 1]) < -0.02) continue;
    index[end++] = a; index[end++] = b; index[end++] = c;
  }
  index.length = end;

  // The water. Its rows are fine enough for the ledges and the waves that stand below them.
  const river = [], wet_ = [], lines = rowsOf(GORGE_FROM, HEAD - 30, 0.0085, 4), ACROSS = 18;
  let time = 0;
  lines.forEach((d, i) => {
    if (i) time += (d - lines[i - 1]) / (2.3 + 3.4 * rapids(d) + 7 * Math.min(0.5, fall(d)));
    for (let k = 0; k <= ACROSS; k++) {
      const v = k / ACROSS * 2 - 1, half = riverHalf(d) + 3.4, u = riverMiddle(d) + v * half, white = rapids(d, v * half);
      const wave = 0.30 * white * Math.sin(d * 1.05 + 1.3 * Math.sin(u * 0.5)) + 0.14 * white * Math.sin(u * 1.1 + d * 0.4);
      const heap = 0.18 * (1 - v * v); // quick water stands a little higher in the middle
      river.push(u, riverHeight(d, v * half) + wave + heap, d, fall(d, v * half) + 0.31 * white * Math.cos(d * 1.05 + 1.3 * Math.sin(u * 0.5)), (riverHeight(d, v * half + 0.7) - riverHeight(d, v * half - 0.7)) / 1.4 - 2 * 0.18 * v / half, time, v, white);
    }
    if (i) for (let k = 0; k < ACROSS; k++) { const a = (i - 1) * (ACROSS + 1) + k, b = a + ACROSS + 1; wet_.push(a, b, a + 1, a + 1, b, b + 1); }
  });
  return { at: new Float32Array(at), index: new Uint16Array(index), river: new Float32Array(river), flow: new Uint16Array(wet_), foam: foamMap(noise) };
}

// Where the water is white, drawn once: it belongs to the ledges, the banks and the
// stones, so it stays with them, and only what is in it moves.
// Across is the river from one mesh edge to the other, down is `d`. Red is how white, green
// how shallow, blue how sheltered: the slack behind a stone.
export const FOAM_SIZE = [64, 1024], FOAM_FROM = 80, FOAM_TO = 720;
export function foamMap(noise) {
  const [w, h] = FOAM_SIZE, out = new Uint8Array(w * h * 4), { wet } = boulders();
  for (let j = 0; j < h; j++) {
    const d = FOAM_FROM + (j + 0.5) / h * (FOAM_TO - FOAM_FROM), radius = riverHalf(d), half = radius + 3.4, mid = riverMiddle(d);
    const near = wet.filter(([, o, s]) => d < o + 2.6 * s && d > o - 15 * s);
    for (let i = 0; i < w; i++) {
      const u = mid + ((i + 0.5) / w * 2 - 1) * half, edge = radius - Math.abs(u - mid), white = rapids(d, u - mid), steep = fall(d, u - mid);
      const torn = sampleNoise(noise, u / 260, d / 520), fine = sampleNoise(noise, u / 90, d / 190 + 0.3);
      let foam = white * (0.62 + 0.9 * torn + 0.4 * fine) + 1.5 * smooth(0.10, 0.34, steep), slack = 0;
      foam = Math.max(foam, 0.60 * (1 - smooth(-0.6, 2.3, edge + 3 * torn)));
      for (const [a, o, s] of near) {
        const x = (u - a) / s, back = (o - d) / s; // back: how many of its own widths below it
        // Heaped against its face, parted round it, and trailing off behind.
        const face = (1 - smooth(0.95, 1.55, Math.hypot(x, back * 1.1))) * (back < 0.25 ? 1 : 0.55);
        const spread = 0.85 + 0.13 * back, arms = Math.exp(-(((Math.abs(x) - spread) / (0.30 + 0.05 * back)) ** 2));
        const tail = back > 0 ? arms * (1 - smooth(3, 13, back)) * (0.5 + 0.5 * white) : 0;
        foam = Math.max(foam, face, tail * (0.8 + 0.9 * fine));
        if (back > 0) slack = Math.max(slack, (1 - smooth(0.55, 1.0, Math.abs(x))) * (1 - smooth(1.5, 7, back)));
      }
      const k = (j * w + i) * 4;
      out[k] = 255 * clamp(foam, 0, 1); out[k + 1] = 255 * (1 - smooth(0, 6.5, edge + 4 * torn)); out[k + 2] = 255 * slack; out[k + 3] = 255;
    }
  }
  return out;
}
