// What stands beside the line, and where. The land is endless: it is cut into
// cells along the track, and each cell's contents are drawn from a generator
// seeded with that cell's number. Nothing is stored for a cell once it has
// passed, so a week of travel costs the same memory as a minute.
//
// Distances are metres. `x` runs along the track, `d` straight out from the
// window, and the train moves toward +x, so the view slides to the left.

import { ATLAS } from './atlas.js';
import { HOUSES } from './houses.js';
import { BANK } from './homes.js';
import { rng, sampleNoise, LATTICE } from './noise.js';

export const HALF_FOV = 0.53; // tan of half the horizontal view across the glass

export const ROUTES = {
  norway: { eye: 9, horizon: 0.56, seed: 1101 },
};

// ---- the shape of the land (mirrored in shaders.js, terrain()) ----

// Each entry is one read of the noise field: its rotation and scale as a
// (cos, sin) pair already divided down to tiles per metre. 0-5 are the
// mountains, 6 the shoreline, 7 which valleys open, 8 forest grain, 9 cloud
// shadow.
export const OCTAVES = (() => {
  const out = [];
  for (let i = 0; i < 6; i++) out.push([0.3 + i * 0.9, (1 / 2300) * 2.07 ** i]);
  out.push([0.2, 1 / 210], [0.7, 1 / 2700], [1.1, 1 / 15], [0.4, 1 / 850]);
  return out.map(([a, f]) => [Math.cos(a) * f / LATTICE, Math.sin(a) * f / LATTICE]);
})();

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---- the fjords ----

// Every couple of kilometres an arm of the water runs back into the mountains
// between steep walls. `x` is where its middle meets the shore; it narrows all
// the way to `long`, and winds a little as it goes.
export const ARM = 2000;
// The great ridges are blunt: one that runs straight at the window would
// otherwise part snow from bare rock along a ruled line.
const BLUNT = 0.008, ROUND = 260, ARM_STEEP = 4.4, ARM_TALL = 0.06; // mirrored in shaders.js, terrain()
export function arm(i) {
  const r = rng((Math.imul(i, 0x2545f491) ^ 0x6a09) >>> 0);
  return { x: i * ARM + 600 + r() * 800, wide: 190 + r() * 120, long: 4000 + r() * 3500, turn: r() * Math.PI * 2 };
}
export const armMiddle = (a, d) => a.x + 0.10 * d * Math.sin(d / 1100 + a.turn);
// Those that can shape the land in view from track position `x`: enough that one
// joining or leaving the list is always out of sight.
export const armsNear = (x) => [-3, -2, -1, 0, 1, 2, 3].map((k) => arm(Math.floor(x / ARM) + k));
// The line climbs along the mountainside to pass one, and the water opens out
// below: how far above its usual height the train is.
export const lift = (x) => 18 * (1 - armsNear(x).reduce((p, a) => p * smooth(250, 1000, Math.abs(x - a.x)), 1));

// ---- the woods ----

// Between some fjords the line leaves the water and runs through forest: the
// ground on our own side rises and hides the far shore for a minute or two.
// Where one lies between fjord `i` and the next, or null.
export function wood(i) {
  const r = rng((Math.imul(i, 0x1b873593) ^ 0x3c1f) >>> 0), a = arm(i).x, b = arm(i + 1).x;
  const half = Math.min((b - a) / 2 - 485, 260 + r() * 260);
  return r() < 0.22 || half < 190 ? null : { x: (a + b) / 2, half };
}
let woodsAt = null, near = null;
export const BROW = 98; // how far out the woods stand highest
export const WOOD_FROM = 36, WOOD_TO = 150; // metres out from the window
// How much of the wood's ground there is at a point, 0 to 1. Its far side comes
// in later and leaves sooner, so its ends run down to the water on a slant.
export function wooded(x, d) {
  const k = Math.floor(x / ARM);
  if (k !== woodsAt) { woodsAt = k; near = [k - 2, k - 1, k, k + 1].map(wood).filter(Boolean); }
  let w = 0;
  for (const m of near) w = Math.max(w, 1 - smooth(m.half - 110, m.half + 60, Math.abs(x - m.x) + 1.1 * (d - WOOD_FROM) - 60 + 9 * Math.sin(d / 11 + x / 19 + m.x) + 6 * Math.sin(d / 5.3 - x / 8 + 2 * m.x)));
  return w;
}
function woodSlope(noise, x, d) {
  const w = wooded(x, d);
  if (w <= 0) return -5;
  const swell = sampleNoise(noise, x / 15000, 0.61 + d / 21000), knoll = sampleNoise(noise, x / 2300, d / 2300 + 0.2);
  const y = 2.6 + (10 + 9 * swell) * (smooth(WOOD_FROM, 98, d) - 1.5 * smooth(100, WOOD_TO, d)) + 2.2 * knoll * smooth(WOOD_FROM, 60, d);
  return -5 + w * (y + 5);
}
// Here and there a cabin in the woods, on a yard dug level for it: the one on
// yard `i`, or null. YARD is how far apart they may stand.
const YARD = 270, LEVEL = 15; // and how far a yard reaches to either side
export function cabinAt(i) {
  const r = rng((Math.imul(i, 0x5bd1e995) ^ 0x2f1b) >>> 0), x = i * YARD + 15;
  return r() < 0.75 && wooded(x, 78) > 0.98 ? { x, d: 70 + r() * 4, turn: (r() - 0.5) * 0.24, name: pick(r, ['darkcabin', 'turfcabin', 'ochrehouse', 'redhouse']) } : null;
}
let yardOf = null, yardAt = null, yard = null;
export function woodHeight(noise, x, d) {
  const y = woodSlope(noise, x, d), i = Math.round((x - 15) / YARD);
  const off = Math.abs(x - 15 - i * YARD);
  if (off >= LEVEL + 24 || d <= 42 || d >= 97) return y;
  if (yardAt !== i || yardOf !== noise) { yardOf = noise; yardAt = i; const c = cabinAt(i); yard = c && { ...c, y: woodSlope(noise, c.x, 67) }; }
  if (!yard) return y;
  return y + (yard.y - y) * (1 - smooth(LEVEL, LEVEL + 24, off)) * smooth(42, 63, d) * (1 - smooth(80, 97, d));
}

// The three that shape the shore here, kept from one question to the next:
// following a stream downhill asks thousands of times about the same ones.
let about = null, trio = null;
function armsAt(k) {
  if (k !== about) { about = k; trio = [arm(k - 1), arm(k), arm(k + 1)]; }
  return trio;
}

// Height of the far shore at a point, the same answer the vertex shader gives.
export function landHeight(noise, x, d) {
  const n = (i) => {
    const [c, s] = OCTAVES[i];
    return sampleNoise(noise, c * x - s * d, s * x + c * d);
  };
  let e = 1e9, clear = 1;
  const cove = 0.42 * n(2) + 0.30 * n(6);
  for (const m of armsAt(Math.floor(x / ARM))) {
    const off = x - armMiddle(m, d), wide = m.wide * Math.max(0, 1 - d / m.long);
    // Past its end its two sides meet: rounded there, or they would fold the land in a line.
    const q = Math.hypot(off, ROUND * smooth(1, 1.2, d / m.long)) - m.wide * (1 - d / m.long) + wide * (0.25 * Math.sin(d / 480 + 3 * m.turn + (off < 0 ? -1.7 : 1.7)) + cove);
    e = Math.min(e, q);
    clear *= 1 - (1 - smooth(250, 1500, q)) * (1 - clamp((d / m.long - 1) / 0.4, 0, 1));
  }
  const by = 1 - clear; // how much a fjord's wall this is
  const a = Math.min((d - 320 - 150 * n(6) - 60 * n(2)) * (1 + 1.5 * by), ARM_STEEP * e);
  const low = clamp(a * 0.15, -8, 48) - clamp(a * 0.15 - 20, 0, 28) ** 2 / 56;
  if (a < 40) return low;
  let ridge = 0;
  for (let i = 0, amp = 0.5; i < 6; i++, amp *= 0.36) ridge += amp * Math.max(0, 1 - 1.7 * Math.hypot(n(i), i < 2 ? BLUNT : 0)) ** 2;
  const open = clamp(0.78 + 1.75 * n(7), 0.10, 1.5), valley = open + (Math.max(open, 1) - open) * by;
  const t = clamp((a - 40) / 1660, 0, 1), even = t * t * (3 - 2 * t), rise = even + 0.4 * by * (1 - (1 - t) ** 3 - even);
  const h = low + rise * Math.min(d, 6500) * (0.02 + 0.195 * ridge + ARM_TALL * by) * valley, over = h / d - 0.175;
  if (over <= 0) return h;
  const room = 0.06 + 0.10 * smooth(1.05, 1.45, valley);
  return d * (0.175 + room * (1 - Math.exp(-over / room)) + 0.04 * over + 0.14 * (1 - Math.exp(-over / room)) * (ridge - 0.72));
}

// ---- the cards ----

const pick = (r, list) => list[Math.floor(r() * list.length)];

// The buildings of a Norwegian hamlet (their sizes are with their shapes, in
// houses.js), and those that belong on the water.
const HOMES = HOUSES.norway.models, AFLOAT = ['boathouse', 'rorbuer', 'sauna'];
const draw = (r, from, n) => {
  const left = [...from], out = [];
  while (out.length < n && left.length) out.push(...left.splice(Math.floor(r() * left.length), 1));
  return out;
};
// Who stands in hamlet `i`: nobody twice, and nobody the stretches on either side
// have. Every one has a red house, as they do. The even ones have just the one,
// which leaves some for the odd ones between them.
const REDS = ['redhouse', 'redbarn', 'turfcabin', 'boathouse', 'rorbuer'];
export function hamlet(i) {
  const r = rng((Math.imul(i, 0x9e3779b1) ^ 0x51ed) >>> 0), n = 2 + Math.floor(r() * 3);
  const all = Object.keys(HOMES), odd = i % 2 !== 0, taken = odd ? [...hamlet(i - 1), ...hamlet(i + 1)] : [];
  const [red] = draw(r, REDS.filter((name) => !taken.includes(name)), 1);
  const rest = draw(r, all.filter((name) => name !== red && !taken.includes(name) && (odd || !REDS.includes(name))), n - 1);
  rest.splice(Math.floor(r() * n), 0, red);
  return rest;
}

// Whether stretch `i` has its hamlet at all. A question of its own, for the islands
// ask it too: they lie where they hide next to nobody's front door.
const HAMLET = 430;
const settled = (i) => rng((Math.imul(i, 0x27d4eb2f) ^ 0x6e5) >>> 0)() >= 0.25;

// The islands by height, metres, to the top of whatever stands on them.
const ISLES = { pines: 13.4, beacon: 15.9, cabin: 10.3, skerry: 6.7, spruces: 14.3, reef: 2.2, holm: 24.6 };
const NEAR_ISLES = ['pines', 'beacon', 'cabin', 'skerry', 'spruces', 'reef'];
const FAR_ISLES = ['holm', 'beacon', 'spruces'];
// How far a tree's branches reach from its trunk, of its height.
const SPREAD = { spru: 0.36, pine: 0.46, birc: 0.65 }; // a bare birch reaches farthest
const mod = (i, n) => ((i % n) + n) % n;

// One lane of scenery: `len` metres per cell, and what a cell holds. Lanes are
// what keep the pace calm: nothing regular stands nearer than about 30 m, where
// it would flash past, but for the last lane's few bushes.
function lanes(noise, sprites) {
  const SPRUCE = ['spruce1', 'spruce2', 'spruce5', 'spruce1', 'spruce4', 'spruce2', 'spruce3', 'pine1', 'pine2', 'pine3'];
  const ground = (x, d) => landHeight(noise, x, d);
  // Whether the shore is meadow here and not forest, as LAND paints it.
  const meadow = (x, d, to) => {
    const n = (i) => { const [c, s] = OCTAVES[i]; return sampleNoise(noise, c * x - s * d, s * x + c * d); };
    return ground(x, d) + 26 * n(3) + 9 * n(4) < to;
  };
  // Whether the land would cut across a building's front, seen from anywhere
  // along the line: a corner in the slope, or a rise between it and the water.
  const buried = (x, d, y, tall, wide) => [0, 5, 12, 22].some((b) => [-1, 0, 1].some((s) =>
    ground(x + s * (wide / 2 + b * HALF_FOV), d - b) > y + (9 - y) * b / d + 0.16 * tall));
  // Whether an island has water all round it.
  const afloat = (name, x, d, h) => [-0.6, -0.3, 0, 0.3, 0.6].every((k) => ground(x + k * h * sprites[name][2] / sprites[name][3], d) < -1.2);
  // How high the bank under one building stands at a point: as homes.js lays it, and the
  // shader runs it out into the slope. Nothing where it does not reach.
  const bankAt = ([name, hx, hd, y, k, , bank, turn], x, d) => {
    if (!bank) return -9;
    const { wide, front } = HOMES[name], c = Math.cos(turn), s = Math.sin(turn);
    const far = Math.max(Math.abs(c * (x - hx) + s * (d - hd)) / k - wide, Math.abs(c * (d - hd) - s * (x - hx)) / k - Math.min(front, BANK.porch)) - BANK.step;
    const slope = ground(x, d);
    return far >= BANK.run ? -9 : slope + (y - slope) * (1 - smooth(0, BANK.run, far));
  };
  // Whether building `a` stands on the walls of building `b`.
  const over = (a, b) => [-1, -0.5, 0, 0.5, 1].some((u) => [-1, -0.5, 0, 0.5, 1].some((v) => {
    const { wide, front, back } = HOMES[b[0]], x = b[1] + u * wide * b[4], d = b[2] + v * (v < 0 ? Math.min(front, 6) : back) * b[4], h = bankAt(a, x, d);
    return h > b[3] + (b[6] ? 0.6 : 1) && h > ground(x, d) + 0.3;
  }));
  // The buildings of hamlet `i`, as the lane below puts them. Kept for a while: the
  // trees about them ask as well.
  const villages = new Map();
  function village(i) {
    if (villages.has(i)) return villages.get(i);
    if (villages.size > 12) villages.delete(villages.keys().next().value); // the one longest behind
    const r = rng((Math.imul(i, 2654435761) ^ 0x4d2f) >>> 0), x0 = i * HAMLET;
    const lay = () => {
      if (!settled(i)) return [];
      const names = hamlet(i), from = x0 + 60 + r() * 150;
      const all = [], left = [], faces = (r() - 0.5) * 0.14; // the way they look out over the water: all much alike
      // Where one of them fits, at `x` or a little farther on, or null.
      const site = (name, x, tries, free = () => true) => {
        const { top, wide, front, back, eave } = HOMES[name], onWater = AFLOAT.includes(name), out = Math.min(front, onWater ? 6 : BANK.porch), up = onWater ? 0.7 : 1.4 + r() * 1.2;
        const k = (top < 12 ? 1.32 : 1) * (0.95 + r() * 0.1), turn = faces + (r() - 0.5) * 0.10;
        for (; tries > 0 && x < x0 + 445; tries--, x += 6) { // clear of the next hamlet's first
          let d = 170;
          while (d < 620 && ground(x, d) < up) d += 3;
          if (ground(x, d) < up || !free(x)) continue; // the mouth of a fjord, or taken
          // Its piles stand in the shallows, and its walls clear of the hill.
          const deep = (out + back + 1) * k, inland = () => [0.25, 0.5, 0.75, 1].some((v) => [-1, -0.5, 0, 0.5, 1].some((s) => ground(x + s * wide * k, d + v * deep) > 1.2));
          if (onWater) while (d > 180 && (ground(x, d) > -0.6 || inland())) d -= 1.5;
          // With the shore behind it and showing on either side: off a point of land it would look adrift.
          if (onWater && ([-1, 0, 1].some((s) => ground(x + s * wide * k, d + (out + back) * k + 3) <= 0) || [-1, 1].some((s) => ground(x + s * (wide * k + 13), d + (out + back) * k + 8) < 1.5))) continue;
          // It stands on a bank dug level with the slope behind the middle of the house,
          // or its uphill side would be buried.
          const mid = d + out * k, y = onWater ? 0 : 0.2 + Math.max(...[-0.8, 0, 0.8].map((s) => ground(x + s * wide * k, mid)));
          // Not where its bank would hang in the air, on a corner of the land, nor by the
          // edge of a cove, where it would run out into the water.
          if (!onWater && [-1, -0.5, 0, 0.5, 1].some((s) => ground(x + s * (wide + 3) * k, d - 3 * k) < y - 8)) continue;
          if (!onWater && [-1, 1].some((s) => ground(x + s * (wide + 9) * k, mid) < 0.5)) continue;
          // Houses stand in the open, in front and to either side.
          if (!onWater && !([-1, 0, 1].every((s) => meadow(x + s * (wide + 8) * k, d - 4, 8.5)) && [-1, 1].every((s) => meadow(x + s * (wide + 5) * k, mid, 10)))) continue;
          // And the hill stays off the ends of it, and under the eaves at its back.
          const under = (u, v) => ground(x + (Math.cos(turn) * u - Math.sin(turn) * v) * k, mid + (Math.sin(turn) * u + Math.cos(turn) * v) * k) - y;
          if (!onWater && [-wide, wide].some((u) => under(u, 0) > 0.3 || under(u, back) > Math.min(3.5, 0.9 * eave * k))) continue;
          const args = [name, x, mid, y, k, 1, !onWater, turn];
          if (!buried(x, d, y, top * k, 2 * wide * k) && !all.some((other) => over(args, other) || over(other, args))) return { x, args };
        }
        return null;
      };
      // The red one has first choice of the ground, and the rest stand about it.
      const k = names.findIndex((name) => REDS.includes(name));
      let red = site(names[k], from + k * 28, 60);
      if (!red) { // no shore for that one: another, that nobody near by has
        const others = [...names, ...hamlet(i - 1), ...hamlet(i + 1)], spare = REDS.filter((name) => !AFLOAT.includes(name) && !others.includes(name));
        while (!red && spare.length) red = site(names[k] = i % 2 ? spare.pop() : spare.shift(), from + k * 28, 60);
      }
      if (!red) return [];
      all.push(red.args);
      let x = Math.max(from, red.x - 28 * (k + 1)); // where the red one had to walk, they follow
      for (const name of names) {
        if (name === names[k]) continue;
        x += 21 + r() * 15; // the cottages stand a little larger than life, to be made out from here
        const at = site(name, x, 12, (x) => Math.abs(x - red.x) > 24);
        if (at) { all.push(at.args); x = at.x; } else left.push(name);
      }
      for (const name of left) { // wherever there is room for them yet
        const at = site(name, from, 72, (x) => all.every(([, other]) => Math.abs(x - other) > 26));
        if (at) all.push(at.args);
      }
      return all;
    };
    const all = lay();
    villages.set(i, all);
    return all;
  }
  // Whether a tree of this kind and height would reach into a building with its branches, or
  // stand right before its door.
  const against = ([name, hx, hd, , k], kind, x, d, h) => {
    const { wide, front, back } = HOMES[name], room = 0.8 + h * SPREAD[kind.slice(0, 4)];
    return Math.abs(x - hx) < wide * k + room && d > hd - front * k - room - 3 && d < hd + back * k + room;
  };
  const all = [
    // Forest along the far shore and up the first slopes.
    { len: 60, reach: 1300, fill(x0, r, put) {
      const about = [-1, 0, 1].flatMap((k) => village(Math.floor(x0 / HAMLET) + k)).filter(([, x]) => x > x0 - 30 && x < x0 + 90);
      for (let i = 0; i < 58; i++) {
        const x = x0 + r() * 60, d = 225 + r() ** 1.3 * 800, h = ground(x, d);
        // Thick on the slopes, thinner on the meadows by the water.
        // and gathered into stands with open ground between them.
        const stand = sampleNoise(noise, x / 14000, d / 21000 + 0.31);
        if (h < 1.6 || h > 120 || r() < 0.12 - stand * 2.4 + (h < 9 ? 0.18 : 0)) continue;
        const birch = h < 14 && r() < 0.4, tall = (birch ? 9 : 12) + r() * 8;
        const kind = birch ? pick(r, ['birch1', 'birch2', 'birch3', 'birch4']) : pick(r, SPRUCE);
        if (about.some((home) => against(home, kind, x, d, tall))) continue;
        put(kind, x, d, h - 0.6, tall, 0.66 + r() * 0.30, h < 30);
      }
    } },
    // A hamlet at the waterline every so often.
    { len: HAMLET, reach: 900, fill(x0, r, put, i) { for (const args of village(i)) put(...args); } },
    // Islands, each kind in its turn, so that one is next to never met twice
    // running, and none past the end of its own stretch, where it could meet the next.
    { len: 760, reach: 270, fill(x0, r, put, i) {
      let x = x0 + r() * 460;
      const d = 208 + r() * 8, home = Math.floor(x / HAMLET);
      if (settled(home)) x = (home + 1) * HAMLET + r() * 30;
      if (x > x0 + 695) return;
      const name = NEAR_ISLES[mod(i, NEAR_ISLES.length)];
      if (r() < 0.25) return;
      if (name === 'beacon' && armsAt(Math.floor(x / ARM)).some((a) => Math.abs(a.x - x) <= 600)) return; // a fjord may have its own
      const h = ISLES[name] * (0.85 + r() * 0.3);
      if (afloat(name, x, d, h)) put(name, x, d, -0.4, h, 1, false, r() < 0.5);
    } },
    // And something out in the fjord to give it its size.
    { len: ARM, reach: 1500, fill(x0, r, put, i) {
      const a = arm(i), d = 620 + r() * 420, x = armMiddle(a, d) + (r() - 0.5) * a.wide * 0.9;
      const flip = r() < 0.5, first = mod(i, FAR_ISLES.length), name = [first, first + 1].map((k) => FAR_ISLES[k % FAR_ISLES.length]).find((n) => afloat(n, x, d, ISLES[n]));
      if (name) put(name, x, d, -0.4, ISLES[name], 1, false, flip);
    } },
    // The woods on our own side: thick in stands, with clearings, and now and
    // then a cabin in one.
    { len: 30, reach: WOOD_TO, own: true, fill(x0, r, put, i) {
      if (wooded(x0 + 15, WOOD_FROM) <= 0) return;
      const home = i % 9 === 0 && cabinAt(i / 9);
      if (home) put(home.name, home.x, home.d, woodHeight(noise, home.x, home.d) + 0.05, 1, 1, true, home.turn);
      const feet = [];
      const k = Math.round(x0 / YARD), c = k * YARD + 15, cabin = cabinAt(k);
      let room = COVER; // how much more of the view this stretch's trees may fill
      for (let n = 0; n < 40; n++) { // none past the brow, where they would only be hidden
        const x = x0 + r() * 30, d = 43 + r() * 70, y = woodHeight(noise, x, d), birch = r() < 0.16;
        const stand = sampleNoise(noise, x / 9000, d / 9000 + 0.13);
        if (y < 1.2 || r() < Math.max(0.28, 0.22 - stand * 2.2)) continue;
        // Open ground before the cabins, whichever stretch they fall in.
        if (Math.abs(x - c) < 13 + (76 - d) * 0.35 && d < 81) continue;
        const kind = birch ? pick(r, ['birch1', 'birch2', 'birch3', 'birch4']) : pick(r, SPRUCE);
        const h = (birch ? 8 : 9) + r() * 9;
        if (cabin && against([cabin.name, cabin.x, cabin.d, 0, 1], kind, x, d, h)) continue;
        if ((h / d) ** 2 > room) continue;
        room -= (h / d) ** 2;
        if (d < 75) feet.push([x, d]);
        put(d < 56 && r() < 0.12 ? 'nearspruce' : d < 62 && kind.startsWith('spruce') ? pick(r, ['near-mid1', 'near-mid2', 'near-mid3']) : `near-${kind}`,
          x, d, y - 0.4, h, 0.66 + r() * 0.32, true);
      }
      for (let n = 0; n < 9; n++) { // undergrowth, mostly about the feet of the trees
        const foot = r() < 0.75 && feet.length ? pick(r, feet) : [x0 + r() * 30, 41 + r() * 40];
        if (Math.abs(foot[0] - c) < 11 && foot[1] > 50) continue; // nor before a door
        const x = foot[0] + (r() - 0.5) * 5, d = Math.max(41, foot[1] - r() * 3), y = woodHeight(noise, x, d), h = 0.9 + r() ** 2 * 1.3;
        if (y > 1.2) put('nearshrub', x, d, y - 0.15 * h, h, 0.80 + r() * 0.25, true);
      }
    } },
    // Birches on the near bank, tall enough to reach out of the top of the glass,
    // in loose groups with open water between.
    { len: 84, reach: 60, fill(x0, r, put) {
      if (r() < 0.3) return;
      const at = x0 + r() * 60, some = 1 + Math.floor(r() * 3);
      const open = wooded(at, 48) <= 0.5, n = open ? some : 1; // before a wood one is enough, and all there is time to draw
      let x = at;
      for (const name of draw(r, ['near1', 'near2', 'near3', 'near4'], n)) { // no two alike
        const d = 30.8 + r() * 2.6;
        put(name, x, d, 3.5 - (d - 30) * 0.12, 14 + r() * 4, 0.94 + r() * 0.1);
        x += 1.6 + r() * 5;
      }
      if (open && n < 3 && r() < 0.3) put('nearspruce', at - 7 - r() * 5, 32.5, 3.2, 8 + r() * 3, 0.96);
    } },
    // Bushes along the line, in drifts with grass between.
    { len: 12, reach: 60, fill(x0, r, put) {
      for (let i = 0; i < 11; i++) {
        const x = x0 + r() * 12, d = 28 + r() * 5, h = 0.75 + r() ** 1.6 * 1.25;
        if (r() < (0.40 + 4 * sampleNoise(noise, x / 3000, 0.83)) * (1 - 0.5 * wooded(x, 48))) put(r() < 0.5 ? 'nearbush' : 'nearsprig', x, d, 3.75 - (d - 28) * 0.10, h, 0.62 + r() * 0.34);
      }
    } },
    // And the tops of a few right by the line, in drifts far apart: seen against
    // a shore that hardly moves, they are what tells how fast the train goes.
    { len: 20, reach: 26, fill(x0, r, put) {
      if (sampleNoise(noise, x0 / 2600, 0.37) < 0.02) return;
      for (let i = 0; i < 5; i++) {
        const d = 16 + r() * 7, h = 1.6 + r() * 1.2, x = x0 + r() * 20;
        // Up with the bank where the line runs high, or they would sink below the sill.
        put(r() < 0.6 ? 'nearsprig' : 'nearbush', x, d, 9 + 0.05 * lift(x) - d * 0.1875 + 0.35 + r() * 0.75 - h, h, 0.66 + r() * 0.3);
      }
    } },
  ];
  // Lays out the next hamlet before anything asks for it, on a frame with little else to do.
  all.ahead = (x) => { village(Math.floor((x + 800) / HAMLET) + 2); };
  return all;
}

const MAX_MOVERS = 64;
// Boats by height, metres, and how they keep company: ships going our
// way, slowly enough to be passed, ones that meet us, and small craft going about their day. No boat
// is in two of these lines, and each line takes turns, so none meets its double.
const CRAFT = { ship: 15, ferry: 12, trawler: 10, sjark: 6.2, yacht: 13.5, rowboat: 1.9 };
const FLEET = {
  summer: [
    { len: 1100, speed: 1.3, d: 195, crafts: ['ship', 'ferry'], seed: 11 },
    { len: 900, speed: -2.6, d: 186, crafts: ['trawler', 'yacht'], seed: 23 },
    { len: 430, speed: 0.7, d: 166, crafts: ['rowboat', 'sjark'], seed: 37 },
  ],
  winter: [
    { len: 1100, speed: 1.3, d: 195, crafts: ['ship', 'ferry'], seed: 11 },
    { len: 900, speed: -2.6, d: 186, crafts: ['trawler'], seed: 23 },
    { len: 640, speed: 0.7, d: 166, crafts: ['sjark'], seed: 37 },
  ],
};
const APART = 300; // metres between two of a line that has only one boat: wider than the view

// Where a stream comes down the far side between two points of the line: from
// high on the first wall behind the shore, always the steepest way, to the
// water. Null where the ground holds it up or is too gentle to fall from.
export function stream(noise, x, r) {
  const h = (a, b) => landHeight(noise, a, b), high = 90 + r() * 330;
  let d = 260;
  while (d < 3600 && h(x, d) < high) d += 20 + d * 0.01;
  if (d >= 3600) return null;
  const path = [[x, h(x, d), d]];
  let long = 0, flat = 0;
  for (let i = 0; i < 90; i++) {
    const [px, py, pd] = path[path.length - 1], e = 16;
    const gx = (h(px + e, pd) - h(px - e, pd)) / (2 * e), gd = (h(px, pd + e) - h(px, pd - e)) / (2 * e), g = Math.hypot(gx, gd);
    if (g < 0.02) return null;
    if (g < 0.35) flat += 12;
    const nx = px - gx / g * 12, nd = pd - gd / g * 12, ny = Math.min(py - 0.1, h(nx, nd));
    long += 12;
    path.push([nx, ny, nd]);
    if (ny < 0.5) return path[0][1] > 0.95 * Math.hypot(nx - x, nd - d) && Math.abs(nx - x) < 0.45 * path[0][1] && flat < long * 0.25 ? path : null;
  }
  return null;
}
export const FALL_FLOATS = 8; // x, y, d, side | way across, metres down, half-width, strength
const MAX_FALLS = 2600; // corners
export const WOOD_FLOATS = 6; // x, y, d, how wooded | slope along and out
const COVER = 0.45; // the most of the view one 30 m stretch's trees may fill, as the sum of (height / distance) squared: what they cost to draw
const WOOD_ROWS = [WOOD_FROM, 40, 45, 51, 58, 66, 75, 85, 96, 108, 122, 136, WOOD_TO];

export const CARD_FLOATS = 12; // x, y, d, height | u, v, w, h | width, shade, kind (0 picture, 2 ground shadow, 3 gull, 4 wake; 5 and up the same on our own side), hue
export const STAND_FLOATS = 8; // x, y, d, height | cos and sin of its turn, shade, hue
export const SOLID_TO = 620; // metres; past this a tree is too small to be seen turning, and stays a picture
const MAX_STANDS = 1500;
const BANDS = [48, 55, 63, 72, 84, 100, 160, Infinity];
export const STRIP_FLOATS = 12; // x0, x1, d, y | height, u at x0, tiles per metre, spare | tint, spare
const MAX_CARDS = 1400;
const MAX_STRIPS = 220;

// The scenery now in view, as two instance buffers written in place. `base` is
// the track position the x values are measured from: the shader only ever sees
// small numbers, however far the train has come.
//
// `solid` names the trees there is a 3D model for. Those are listed in
// `stands`, grouped by kind, with `runs` saying where each kind starts.
export function createScenery(route, noise, winter = false, solid = []) {
  const sprites = ATLAS[winter ? `${route}-winter` : route];
  const made = lanes(noise, sprites);
  const cells = made.map(() => new Map());
  const cards = new Float32Array(MAX_CARDS * CARD_FLOATS);
  const strips = new Float32Array(MAX_STRIPS * STRIP_FLOATS);
  const { seed } = ROUTES[route];
  const stands = new Float32Array(MAX_STANDS * STAND_FLOATS);
  const byKind = new Map(solid.map((name) => [name, []]));
  const falls = new Float32Array(MAX_FALLS * FALL_FLOATS), runs = new Map();
  const woods = new Float32Array((WOOD_ROWS.length - 1) * 24 * 6 * WOOD_FLOATS);
  const view = { woods, woodCorners: 0, dry: false, wet: [-77, 97], falls, fallCorners: 0, cards, strips, stands, runs: [], homes: [], cardCount: 0, stripCount: 0, base: 0 };
  let built = null; // the 20 m step the buffers were last written for

  function contents(k, i) {
    const lane = made[k];
    const held = cells[k].get(i);
    if (held) return held;
    const list = [];
    lane.fill(i * lane.len, rng((Math.imul(i, 2654435761) ^ (seed + k * 7919)) >>> 0), (name, x, d, y, h, shade, grounded = false, flip = false) => {
      const own = lane.own ? 5 : 0; // kinds from 5 up are the same, standing on our side
      if (HOMES[name]) { // a building: `h` is how large, `flip` how far it is turned
        const { top, wide, front } = HOMES[name], face = d - Math.min(front, 4.4) * h;
        if (own) list.push({ x: x + wide * 0.3, d: face, y: woodHeight(noise, x, face), h: wide * 1.5, u: (woodHeight(noise, x + 2, face) - woodHeight(noise, x, face)) / 2, v: (woodHeight(noise, x, face + 2) - woodHeight(noise, x, face)) / 2, w: 0, th: 0, wide: wide * 2.7, shade: 1, kind: 7, hue: 0 });
        list.push({ x, d, y, h: top * h, wide: 2 * wide * h, home: { name, x, y, d, size: h, cos: Math.cos(flip), sin: Math.sin(flip), shade, own: !!own, bank: grounded && !own } });
        return;
      }
      const tree = d < SOLID_TO && byKind.has(name) ? name : null;
      const [u, v, w, th] = !sprites[name] ? [0, 0, 0, 0] : sprites[name];
      const wide = tree ? h * 0.8 : h * (w / th);
      // Something standing in the open throws a soft shadow away from the sun.
      if (own && grounded) { // laid on the ground as it slopes: `u` and `v` are how it rises, along and out
        const y0 = woodHeight(noise, x, d);
        list.push({ x: x + wide * 0.10, d: d - 0.4, y: y0, h: wide * 0.9, u: (woodHeight(noise, x + 2, d) - y0) / 2, v: (woodHeight(noise, x, d + 2) - y0) / 2, w: 0, th: 0, wide: wide * (name.includes('birch') ? 0.8 : 1.35), shade: 1, kind: 7, hue: 0 });
      } else if (grounded) list.push({ x: x + wide * 0.28, d, y: y - 0.5, h: 1.9, u: 0, v: 0, w: 0, th: 0, wide: (tree ? h * 0.55 : wide) * 1.5, shade: 1, kind: 2, hue: 0 });
      // A little warmer or cooler than its neighbours, and its own beat in the wind.
      list.push({ x, d, y, h, u: flip ? u + w : u, v, w: flip ? -w : w, th, wide, shade, kind: own, hue: Math.abs((x * 7.31 + d * 3.17) % 2) - 1, tree, turn: Math.abs(x * 12.9898 + d * 4.1) % (2 * Math.PI) });
    }, i);
    cells[k].set(i, list);
    return list;
  }

  const strip = (x0, x1, d, y, h, tile, tint, phase) => {
    if (x1 <= x0 || view.stripCount >= MAX_STRIPS) return;
    const u = (x0 / tile + phase) % 1;
    strips.set([x0 - view.base, x1 - view.base, d, y, h, u, 1 / tile, 0, ...tint, 0], view.stripCount++ * STRIP_FLOATS);
  };

  function writeStrips(x) {
    view.stripCount = 0;
    for (const [d, y, h, p] of [[24.2, 3.9, 1.1, 0.15], [25.6, 3.9, 1.15, 0.5], [27.2, 3.85, 1.2, 0.87], [29, 3.72, 1.3, 0.27], [31, 3.5, 1.4, 0.71], [33.5, 3.2, 1.5, 0.43], [36.5, 2.8, 1.6, 0.62], [40, 2.2, 1.6, 0.1]]) {
      const k = 0.70 + (40 - d) * 0.017;
      strip(x - 60, x + 80, d, y, winter ? h * 0.62 : h, 9, [k * 0.92, k * 0.94, k * 0.86], p);
    }
  }

  // The ground of the woods: a small grid fixed to the land, written afresh with
  // each step. Empty when there is none about.
  function writeWoods(x) {
    let n = 0;
    const at = (px, d) => {
      const y = woodHeight(noise, px, d);
      woods.set([px - view.base, y, d, wooded(px, d), (woodHeight(noise, px + 3, d) - y) / 3, (woodHeight(noise, px, d + 3) - y) / 3], n++ * WOOD_FLOATS);
    };
    if ([-140, -70, 0, 70, 140].some((o) => wooded(x + o, WOOD_FROM) > 0)) {
      for (let r = 0; r + 1 < WOOD_ROWS.length; r++) for (let c = -11; c < 13; c++) {
        const a = view.base + c * 10, b = a + 10, near = WOOD_ROWS[r], far = WOOD_ROWS[r + 1];
        at(a, near); at(b, near); at(a, far); at(a, far); at(b, near); at(b, far);
      }
    }
    view.woodCorners = n;
    // Between which points of their brow, from `base`, the water still shows, with
    // some to spare: only there is anything reflected, and nothing if they hide it all.
    const open = Array.from({ length: 16 }, (_, k) => k * 10 - 65).filter((at) => woodHeight(noise, view.base + at, BROW) <= 9.6);
    view.dry = !open.length;
    view.wet = [open[0] - 12, open.at(-1) + 12];
  }

  // At most one stream to a stretch of line, laid out as triangles once.
  const REACH = 420;
  function streams(i) {
    let list = runs.get(i);
    if (list) return list;
    runs.set(i, list = []);
    const r = rng((Math.imul(i, 0x2c1b3c6d) ^ 0x77) >>> 0);
    for (let tries = 0; tries < 12 && list.length < 1; tries++) {
      const path = stream(noise, (i + r()) * REACH, r), body = 1.3 + r() * 2.2;
      if (!path) continue;
      const step = path.map(() => 0.65 + 0.7 * r()); // over ledges it spreads, in clefts it closes up
      const corners = path.map(([x, y, d], k) => {
        const a = path[Math.max(0, k - 1)], b = path[Math.min(path.length - 1, k + 1)], q = k / (path.length - 1);
        const across = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
        // It jogs from ledge to ledge rather than sliding.
        const jog = (step[(k >> 1) + 1] ?? 1) - 1, off = jog * 16 * Math.min(1, q * 5, (1 - q) * 5);
        return [x + Math.cos(across) * off, y + Math.sin(across) * off * 0.3, d, across, k * 12, body * (step[k >> 1] + step[(k >> 1) + (k & 1)]) / 2 * (0.55 + 0.85 * q + (q > 0.90 ? 14 * (q - 0.90) : 0)) * (1 + d / 2600),
          Math.min(1, q * 8) * (0.30 + 0.70 * smooth(0.55, 1.25, (a[1] - b[1]) / Math.hypot(a[0] - b[0], a[2] - b[2]))) * (q > 0.90 ? 1 - 6 * (q - 0.90) : 1)];
      });
      list.push({ x: path[0][0], d: Math.min(...path.map((p) => p[2])), corners });
    }
    return list;
  }
  function writeFalls(x) {
    let n = 0;
    const half = 3600 * HALF_FOV + 100, from = Math.floor((x - half) / REACH), to = Math.floor((x + half) / REACH);
    for (const i of runs.keys()) if (i < from || i > to) runs.delete(i);
    for (let i = from; i <= to; i++) for (const { x: at, d, corners } of streams(i)) {
      if (Math.abs(at - x) > (d + 300) * HALF_FOV * 1.1 + 120 || n + corners.length * 6 > MAX_FALLS) continue;
      const put = ([px, y, pd, a, down, wide, k], side) => falls.set([px - view.base, y, pd, side, a, down, wide, k], n++ * FALL_FLOATS);
      for (let k = 0; k + 1 < corners.length; k++) {
        const a = corners[k], b = corners[k + 1];
        put(a, -1); put(a, 1); put(b, -1); put(b, -1); put(a, 1); put(b, 1);
      }
    }
    view.fallCorners = n;
  }

  // Bring the buffers up to track position `x`. Answers true when they changed.
  function update(x) {
    const step = Math.floor(x / 20);
    if (step === built) { made.ahead(x); return false; }
    built = step;
    view.base = step * 20;
    const seen = [], homes = [];
    for (const list of byKind.values()) list.length = 0;
    made.forEach((lane, k) => {
      const half = lane.reach * HALF_FOV * 1.08 + 60;
      const from = Math.floor((x - half) / lane.len), to = Math.floor((x + half + 20) / lane.len);
      for (const i of cells[k].keys()) if (i < from || i > to) cells[k].delete(i);
      for (let i = from; i <= to; i++) {
        for (const c of contents(k, i)) {
          if (Math.abs(c.x - view.base - 10) < c.d * HALF_FOV * 1.02 + c.wide + 12) (c.home ? homes : c.tree ? byKind.get(c.tree) : seen).push(c);
        }
      }
    });
    seen.sort((a, b) => b.d - a.d);
    view.homes = homes.sort((a, b) => a.d - b.d).map((c) => c.home); // `x` here is along the line, not from `base`
    view.cardCount = Math.min(seen.length, MAX_CARDS);
    for (let i = 0; i < view.cardCount; i++) {
      const c = seen[seen.length - view.cardCount + i], o = i * CARD_FLOATS;
      cards[o] = c.x - view.base; cards[o + 1] = c.y; cards[o + 2] = c.d; cards[o + 3] = c.h;
      cards[o + 4] = c.u; cards[o + 5] = c.v; cards[o + 6] = c.w; cards[o + 7] = c.th;
      cards[o + 8] = c.wide; cards[o + 9] = c.shade; cards[o + 10] = c.kind; cards[o + 11] = c.hue;
    }
    let n = 0;
    view.runs = [];
    for (const [name, list] of byKind) {
      let from = n, band = 0;
      list.sort((a, b) => a.d - b.d); // nearest first: what it hides is never shaded
      for (const c of list) {
        if (n >= MAX_STANDS) break;
        // Those close by cover the most, so they take turns by distance, kind after kind.
        if (c.d > BANDS[band]) {
          if (n > from) view.runs.push({ name, from, count: n - from, d: stands[from * STAND_FLOATS + 2] });
          from = n;
          while (c.d > BANDS[band]) band++;
        }
        stands.set([c.x - view.base, c.y, c.d, c.h, Math.cos(c.turn), Math.sin(c.turn), c.shade, c.hue], n++ * STAND_FLOATS);
      }
      if (n > from) view.runs.push({ name, from, count: n - from, d: stands[from * STAND_FLOATS + 2] });
    }
    view.runs.sort((a, b) => a.d - b.d);
    writeStrips(x);
    writeFalls(x);
    writeWoods(x);
    return true;
  }

  // What moves by itself: boats on the water and gulls over it. Each kind keeps
  // one speed, so a line of them can be worked out from the clock alone, and
  // nothing has to be remembered. Written afresh every frame.
  const movers = new Float32Array(MAX_MOVERS * CARD_FLOATS);
  view.movers = movers; view.moverCount = 0;
  function move(x, clock, gulls) {
    let n = 0;
    const add = (...v) => { if (n < MAX_MOVERS) movers.set(v, n++ * CARD_FLOATS); };
    for (const { len, speed, d, crafts, seed: s } of winter ? FLEET.winter : FLEET.summer) {
      const half = d * HALF_FOV * 1.1 + 40, from = x - speed * clock;
      for (let i = Math.floor((from - half) / len); i <= Math.floor((from + half) / len); i++) {
        const r = rng((Math.imul(i, 0x9e3779b1) ^ s) >>> 0);
        if (r() < 0.2) continue;
        const name = crafts[mod(i, crafts.length)], [u, v, w, th] = sprites[name], h = CRAFT[name], wide = h * w / th;
        const at = i * len + r() * (len - (crafts.length > 1 ? 60 : APART)) + speed * clock - x, bob = 0.05 * Math.sin(clock * 1.1 + i * 2);
        // Where the brow of a wood hides the water no funnel shows above it: she
        // fades as the ground comes up, and her wake with her.
        const under = Math.min(...[-0.5, 0, 0.5].map((k) => smooth(7.5, 9.6, woodHeight(noise, x + (at + k * wide) * 98 / d, 98))));
        if (under === 1) continue;
        const right = speed > 0; // they are painted heading left
        add(at - Math.sign(speed) * wide * 0.75, 0, d, 0.55 + Math.abs(speed) * 0.06, 0, 0, 0, 0, wide * 2.3, right ? 1 : -1, 4, under);
        add(at, -0.18 + bob, d, h, right ? u + w : u, v, right ? -w : w, th, wide, 1, 0, under ? -1 - under : 0); // under -1 is no tint: how far she has faded
      }
    }
    if (gulls > 0.01) { // 0 to 1: how plainly they show
      const len = 300, speed = 3.4, from = x - speed * clock;
      for (let i = Math.floor((from - 110) / len); i <= Math.floor((from + 110) / len); i++) {
        const r = rng((Math.imul(i, 0x85ebca6b) ^ 0x91) >>> 0);
        if (r() < 0.3) continue;
        const flock = 2 + Math.floor(r() * 4), mid = i * len + r() * len + speed * clock - x, high = 13 + r() * 13, d = 95 + r() * 40;
        for (let k = 0; k < flock; k++) {
          const a = r() * 6.28, b = r() * 6.28;
          add(mid + (r() - 0.5) * 34 + 5 * Math.sin(clock * 0.31 + a), high + (r() - 0.5) * 9 + 1.6 * Math.sin(clock * 0.43 + b), d + k * 2, 1.05,
            0, 0, 0, 0, 1.35, gulls, 3, Math.sin(clock * (4.2 + r()) + a) * (0.45 + 0.55 * Math.sin(clock * 0.37 + b) ** 2));
        }
      }
    }
    view.moverCount = n;
  }

  return { view, update, move, cellsHeld: () => cells.reduce((n, m) => n + m.size, runs.size) };
}
