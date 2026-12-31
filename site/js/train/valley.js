// A low river valley occupying a gap between fjords. Follow the water inland,
// climb past the farms and cut through the last spur above the next inlet.
// All distances, including the tunnel, come from the route, never elapsed time.
import { ARM, arm, chance } from './fjords.js';
import { gorge } from './gorge.js';
import { plateau } from './plateau.js';

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const VALLEY_HALF = 800, VALLEY_FAR = 460, VALLEY_PAD = 330;
export const STEP = 5, FROM = 30, ROW = 1 + (VALLEY_FAR - FROM) / STEP;
const EXIT = 1060;
// Leave narrow gorge approaches, bridge views and the grand town inlets
// alone. The next ordinary fjord has room for both a tunnel and the reveal.
function usable(i) {
  if (i < 0 || !arm(i).none || plateau(i) || arm(i + 1).rise !== 18) return false;
  const prev = arm(i - 1), span = arm(i + 1).x - prev.x;
  // Keep long open-water views and give narrow inlets an extra approach.
  return span < 4500 && (prev.rise >= 18 || (span >= 4000 && !gorge(i - 1)));
}
const places = new Map();
export function valley(i) {
  if (places.has(i)) return places.get(i);
  let v = null;
  if (usable(i) && !usable(i - 2) && !usable(i - 3) && !usable(i - 4)) {
    const next = arm(i + 1), r = chance(i, 0x6da5);
    const crest = 639 + 20 * r(), stretch = 1.11 + 0.06 * r();
    // Cross the wooded ridge before the view opens down the next inlet.
    // Move only as far as needed to clear the nearest kilometre board.
    const x = next.x - EXIT;
    let portal = x + crest * stretch;
    const board = 1000 * Math.round(portal / 1000);
    if (Math.abs(portal - board) < 50) portal = board + (portal < board ? -50 : 50);
    v = { i, x, portal, variant: 1 - (i & 1), stretch };
  }
  if (places.size >= 32) places.clear();
  places.set(i, v);
  return v;
}

// A centre is 1540 to 2340 m into cell i. Even the far corners can
// reach the next cell. Include the margins used for boats and woods.
export function valleyAt(x, extra = 0) {
  const k = Math.floor(x / ARM);
  for (let i = k - 2; i <= k + 1; i++) {
    const v = valley(i);
    if (v && Math.abs(x - v.x) <= VALLEY_HALF * v.stretch + extra) return v;
  }
  return null;
}
export function routeLift(x, up) {
  const v = valleyAt(x, 650);
  if (!v) return up;
  const t = x - v.x;
  // Meet the ordinary climb to the next fjord while it is still rising.
  const climb = 11 * smooth(-920, -410, t) + 5 * smooth(-300, 560, t)
    + 2 * smooth(450, 650, t);
  return up + climb * (1 - up / arm(v.i + 1).rise) * (1 - smooth(EXIT - 250, EXIT, t));
}

// Two courses for the river. The same coordinates describe the surface,
// the lane along its far bank, and the planting and livestock on either side.
export const fieldBend = d => 12 * Math.sin(d / 51) + d * 0.17;
function valleyPlan(variant) {
  const phase = variant * 2.6;
  const channel = u => 147 + 25 * Math.sin(u / 88 + phase) + 9 * Math.sin(u / 34 - phase)
    + 26 * smooth(-400, 400, u) + 64 * smooth(380, 610, u);
  const half = u => 19 + 4 * Math.sin(u / 51 + phase) + 13 * (1 - smooth(-710, -450, u));
  const road = u => 224 + 15 * Math.sin(u / 115 + phase) + 7 * Math.sin(u / 46)
    + 38 * smooth(310, 560, u);
  const yards = (variant ? [-418, -56, 302] : [-348, 85, 368]).map(u => ({ u, d: road(u) + 23 }));
  const rise = (u, d) => {
    const bank = d - channel(u), inland = Math.max(0, bank);
    const knoll = 2.7 * Math.sin(u / 63 + d / 44) + 1.1 * Math.cos(u / 23 - d / 31);
    // Let the pasture roll gently above the gravel line. Only the carved
    // river and the outer shore should break through the water plane.
    const roll = knoll * 0.67 + 0.6 * Math.cos(u / 60 + phase);
    const hill = bank < 0 ? 0.26 * (roll + Math.hypot(roll, 0.6)) : 0.072 * inland + roll;
    return 1.96 + hill
      * smooth(18, 55, Math.abs(bank)) + 0.133 * Math.max(0, d - 240) + 0.025 * Math.max(0, 110 - d);
  };
  for (const yard of yards) yard.y = rise(yard.u, yard.d);
  function height(u, d) {
    const dist = Math.abs(d - channel(u)) - half(u);
    const relief = 1.16 * Math.sin(u / 6 + d / 13) + 0.95 * Math.cos(d / 8 - u / 5);
    let h = rise(u, d);
    for (const yard of yards) {
      const edge = Math.max(Math.abs(u - yard.u) - 44, Math.abs(d - yard.d) - 16);
      h += (yard.y - h) * (1 - smooth(0, 18, edge));
    }
    // The tidal reach opens into the fjord downstream. A wooded ridge hides
    // the upstream turn, long before the mesh falls back into the mountains.
    h = -2 + (h + 2) * smooth(-4, 6, dist + relief);
    const spine = smooth(435, 685, u + 29 * Math.sin(d / 49) + 6 * relief);
    h += spine * (6 + 0.13 * d + 4 * Math.sin(u / 32 + d / 46) + 0.73 * relief);
    // Shape the shoreline in depth only. The short ripples along the
    // channel would fold the steep outer slope back above the water.
    const edge = Math.abs(u) + 31 * Math.sin(d / 56 + phase) + 6 * Math.cos(d / 21 - phase);
    const end = 1 - smooth(618, 758, edge);
    return -7 + (h + 7) * end * (1 - smooth(358, VALLEY_FAR, d));
  }
  // Shared by both seasons and every placement of this plan.
  let grid;
  function heights() {
    if (!grid) {
      grid = new Float32Array((2 * VALLEY_HALF / STEP + 1) * ROW);
      for (let i = 0; i < grid.length; i++) grid[i] = height(Math.floor(i / ROW) * STEP - VALLEY_HALF, FROM + i % ROW * STEP);
    }
    return grid;
  }
  // Use the actual triangle under each foot, including across the bends.
  function ground(u, d) {
    heights();
    const a = (u + VALLEY_HALF) / STEP, b = (d - FROM) / STEP;
    // On the outermost row or column, sample the last cell at its far edge.
    const col = Math.min(Math.floor(a), 2 * VALLEY_HALF / STEP - 1);
    const row = Math.min(Math.floor(b), ROW - 2);
    const i = col * ROW + row, x = a - col, z = b - row;
    return x + z < 1 ? grid[i] * (1 - x - z) + grid[i + ROW] * x + grid[i + 1] * z
      : grid[i + ROW + 1] * (x + z - 1) + grid[i + ROW] * (1 - z) + grid[i + 1] * (1 - x);
  }
  // The same clearings stay open in winter, when the pasture is empty.
  // Keep their seed independent of the walls and the trees.
  const pasture = [], r = chance(variant, 0x9261);
  for (let plot = -5; plot < 4; plot++) {
    const cattle = plot === -3 || plot === 0 || plot === 2;
    for (let j = 0; j < (cattle ? 8 : 12); j++) {
      const d = 90 + 39 * r(), u = plot * 112 + fieldBend(d) + 11 + j * 7 + r() * 3;
      if (d <= channel(u) - half(u) - 13) pasture.push({ u, d, cattle });
    }
  }
  return { channel, half, road, ground, heights, yards, pasture };
}
export const plans = [valleyPlan(0), valleyPlan(1)];

// Feed the same scenery lanes as the existing villages so winter, smoke,
// rooms and the reflections in the channel all follow the rest of the ride.
export function farmLane(v, r, put) {
  const { channel, half, road, ground, yards, pasture } = plans[v.variant];
  const world = u => v.x + v.stretch * u;
  for (const [j, { u, d, y }] of yards.entries()) {
    const side = r() < 0.5 ? 1 : -1;
    const home = ['yellowhouse', 'whitehouse', 'greenhouse'][v.variant ? 2 - j : j];
    put(home, world(u - side * 22), d - 3, y - 0.12, 1.1, 1, false, (r() - 0.5) * 0.36);
    put(j === 2 ? 'greybarn' : 'redbarn', world(u + side * 6), d, y - 0.12, 1.24, 1, false, (r() - 0.5) * 0.42);
    // Sheltered garden behind the farmhouse, with a gap above the roof.
    for (let k = 0; k < 7; k++) {
      const a = u + side * (k < 4 ? -37 + r() * 9 : 21 + r() * 17), b = d + 9 + 9 * r();
      put(k % 3 ? 'birch2' : 'spruce4', world(a), b, ground(a, b) - 0.45, 9 + r() * 8, 0.84);
    }
    put(j === 0 ? 'darkcabin' : 'storehouse', world(u + side * 31), d + 1, y - 0.12, 0.86, 1, false, side * 0.55);
  }
  // Narrow stands of birch mark the water. Spruce wrap the uphill bend.
  for (let u = -640; u < 702; u += 12 + 20 * r()) {
    const ridge = u > 451 || u < -533, rear = r() < 0.57;
    const d = ridge ? 104 + 240 * r() : rear ? 300 + 45 * r() : channel(u) - half(u) - 8;
    const count = ridge ? 24 : rear ? 9 : 4;
    for (let j = 0; j < count; j++) {
      const a = u + (r() - 0.5) * 32, b = d + (r() - 0.5) * (ridge ? 94 : 19);
      const y = ground(a, b);
      if (y < 1.9 || Math.abs(b - road(a)) < 5 || (a < 490 && Math.abs(b - channel(a)) < half(a) + 5)) continue;
      const birch = !ridge && (!rear || r() < 0.37);
      const name = (birch ? 'birch' : 'spruce') + (1 + Math.floor(r() * 4));
      const size = (birch ? 5 : 9) + (rear || ridge ? 9 : 3) * r(), shade = 0.71 + r() * 0.26;
      if (b < 133 && pasture.some(p => Math.abs(a - p.u) < 3 && Math.abs(b - p.d) < 3)) continue;
      put(name, world(a), b, y - (ridge ? 0.85 : 0.45), size, shade);
    }
  }
}
