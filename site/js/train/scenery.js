// What stands beside the line, and where. The land is endless: it is cut into
// cells along the track, and each cell's contents are drawn from a generator
// seeded with that cell's number. Nothing is stored for a cell once it has
// passed, so a week of travel costs the same memory as a minute.
//
// Distances are metres. `x` runs along the track, `d` straight out from the
// window, and the train moves toward +x, so the view slides to the left.

import { ARM, arm, armMiddle, HALF_FOV, chance, draw, turns, portRoll, townSites } from './fjords.js';
export { ARM, arm, armMiddle, HALF_FOV, turns };
import { ATLAS } from './atlas.js';
import { HOUSES } from './houses.js';
import { BOATS } from './boats.js';
import { BANK, BEACON_OFFSET } from './homes.js';
import { waterfront } from './waterfront.js';
import { HARBOURS, PORTS } from './harbours.js';
import { ENTRIES } from './cottages.js';
import { rng, sampleNoise, LATTICE } from './noise.js';
import { CUT_HEIGHT, RIDGES } from './trees.js';
import { hutFlue } from './lineside.js';
import { SPEED, SIDING_LEAD, SIDING_START, SIDING_RADIUS } from './ride.js';
import { WHALE_REACH } from './wildlife.js';
import { HEATH_STEP, above, crosses, heath, high, offers, strewn, upland, worn } from './plateau.js';
import { valley, valleyAt, farmLane, routeLift, VALLEY_FAR, VALLEY_PAD, plans } from './valley.js';
import { GORGE_FROM, GORGE_HALF, gorgeAt, gorgeHeight, gorgeInView, gorgeWoods, gorgeSpray, gorgeWater } from './gorge.js';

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

// One ray through cloudBank in shaders.js, for light falling into the
// cabin. Sample the noise on the CPU so the frame never waits for a readback.
export function cloudBank(noise, mist, eye, ray, cloud, ceiling) {
  const altitude = eye + 2450 * ray[1] - 250 * ceiling;
  if (!cloud || altitude <= 65 || altitude >= 620) return 0;
  const s = mist + ray[0] * (2450 / 36000), lift = sampleNoise(noise, s, 0.37);
  const cap = smooth(0.35, 0.95, ceiling);
  const h = (altitude - 310 - 155 * lift) / (144 + 60 * cap);
  const q = h / 64 + 0.27;
  const mass = sampleNoise(noise, 2 * s, q) + 0.42 * sampleNoise(noise, 6 * s, 3 * q)
    + 0.16 * sampleNoise(noise, 16 * s, 8 * q);
  const veil = smooth(-0.24, 0.61, mass + 0.38 * lift + 0.09 + 0.18 * cap - 0.39 * Math.abs(h));
  return (0.54 + 0.43 * cap) * cloud * veil * smooth(65, 175, altitude) * (1 - smooth(450, 620, altitude));
}

const pick = (r, list) => list[Math.floor(r() * list.length)];
// The character of the country, 0 to 1, slow to change as `t` counts on.
const country = (t, salt) => {
  const i = Math.floor(t), a = chance(i, salt)(), b = chance(i + 1, salt)();
  return a + (b - a) * smooth(0, 1, t - i);
};

// ---- the fjords ----

// The great ridges are blunt: one that runs straight at the window would
// otherwise part snow from bare rock along a ruled line.
const BLUNT = [0.008, 0.008, 0.02, 0.02, 0, 0], ROUND = 260, ARM_STEEP = 4.4, ARM_TALL = 0.06; // mirrored in shaders.js, terrain()
// Those that can shape the land in view from track position `x`: enough that one
// joining or leaving the list is always out of sight.
export const armsNear = (x) => [-3, -2, -1, 0, 1, 2, 3].map((k) => arm(Math.floor(x / ARM) + k));

// Even the farthest spruce row reaches less than 2 km along the track.
// Evaluate its terrain in its own cell, including the two neighbouring
// fjords. Rounding a moving texture coordinate can flip a whole tree at
// the forest threshold. These offsets change only as cells enter the view.
export function spruceTerrain(cell) {
  const roots = [], banks = [], highs = [], terrain = OCTAVES.slice(0, 8);
  for (let i = cell - 1; i <= cell + 1; i++) {
    const x = i * ARM;
    for (const [c, s] of terrain) roots.push(c * x - Math.floor(c * x), s * x - Math.floor(s * x));
  }
  for (let i = cell - 2; i <= cell + 2; i++) {
    const a = arm(i);
    banks.push(a.x - i * ARM, a.wide, a.long, a.turn);
    highs.push(...offers(i));
  }
  return { roots, banks, highs };
}

// The line climbs along the mountainside to pass one, and the water opens out
// below: how far above its usual height the train is.
// Our own bank climbs with it by this much of the way: any more, and what grows there
// would hide the boats below; none, and it would drop out of the window.
export const KEEPS = 0.09;
export const lift = (x) => 22 * (1 - armsNear(x).reduce((p, a) => p * (1 - a.rise / 22 * (1 - smooth(250, 1000, Math.abs(x - a.x)))), 1));

// Only on the approach to a broad fjord, never in front of a bridge.
// Keep the verge trees and the cutting on separate seeds.
function spur(i) {
  const a = arm(i), r = chance(i, 0x92a);
  const farm = valley(i - 1);
  if (!farm && (a.rise < 18 || r() < 0.34)) return null;
  const x = farm ? farm.portal : a.x - 90 - 115 * r();
  return { x, h: 13.4 + 3.1 * r(), name: turns(Object.keys(RIDGES), i, 0x389) };
}

// Some cuttings run through the rock. On the exposed bank beyond a
// fjord the railway can instead have an open-sided avalanche gallery.
// The same route in both seasons. Keep the bridges and ferry views open.
export function passage(i) {
  const a = arm(i), cut = spur(i), r = chance(i, 0x3821);
  const roll = valley(i - 1) ? 0 : r(), tunnel = cut && roll < 0.47;
  let roof = null;
  if (a.rise >= 18 && roll < 0.78) {
    const x = tunnel ? cut.x : a.x + 155 + 125 * r();
    if (Math.abs(x - Math.round(x / 1000) * 1000) > 48) {
      roof = { x, length: tunnel ? 34 + 9 * r() : 36 + 8 * r(), gallery: !tunnel, seed: r() };
    }
  }
  return { cut, roof };
}

// Light and sound respond to distance, including on a slow frame. One
// window width to come into shadow and another to come back out.
export function shelterShade(x, roof) {
  return smooth(-7, 7, roof.length / 2 - Math.abs(x - roof.x));
}

// ---- the woods ----

// Between some fjords the line leaves the water and runs through forest: the
// ground on our own side rises and hides the far shore for a minute or two.
// Where one lies past fjord `i`, or null. Where a fjord is missing there is room
// for two, one to each side of its place, or for a long one across it; but none
// where the line climbs above the trees there (plateau.js).
export function wood(i) {
  const w = growth(i);
  return w && (crosses(w.x - w.half - 60, w.x + w.half + 60) || valleyAt(w.x, w.half + 130)) ? null : w;
}
function growth(i) {
  const gone = arm(i).none ? i : arm(i + 1).none ? i + 1 : null, a = arm(gone === i ? i - 1 : i), b = arm(gone === i + 1 ? i + 2 : i + 1);
  const clear = (m) => 485 + Math.max(0, m.wide - 290), r = rng((Math.imul(i, 0x1b873593) ^ 0x3c1f) >>> 0);
  let from = a.x + clear(a), to = b.x - clear(b), long = false;
  if (gone !== null) {
    const s = chance(gone, 0x7b21), middle = from + (to - from) * (0.32 + 0.36 * s());
    long = s() < 0.35;
    if (gone === i) { if (long) return null; from = middle + 80; } else if (!long) to = middle - 80;
  }
  const half = Math.min((to - from) / 2, long ? 430 + r() * 240 : 190 + r() * 330);
  if (half < 175 || (r() < 0.25 && !long)) return null;
  return { x: from + half + r() * (to - from - 2 * half), half };
}
let woodsAt = null, near = null;
export const BROW = 98; // how far out the woods stand highest
export const WOOD_FROM = 36, WOOD_TO = 150; // metres out from the window
// How much of the wood's ground there is at a point, 0 to 1. Its far side comes
// in later and leaves sooner, so its ends run down to the water on a slant.
function woodsNear(x) {
  const k = Math.floor(x / ARM);
  if (k !== woodsAt) { woodsAt = k; near = [k - 2, k - 1, k, k + 1].map(wood).filter(Boolean); }
  return near;
}
export function wooded(x, d) {
  let w = 0;
  for (const m of woodsNear(x)) w = Math.max(w, 1 - smooth(m.half - 110, m.half + 60, Math.abs(x - m.x) + 1.1 * (d - WOOD_FROM) - 60 + 9 * Math.sin(d / 11 + x / 19 + m.x) + 6 * Math.sin(d / 5.3 - x / 8 + 2 * m.x)));
  return w;
}
// Where our own trees stand thick, above 0, and where they leave a clearing.
const grove = (noise, x, d) => sampleNoise(noise, x / 9000, d / 9000 + 0.13);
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
export const MAX_FLOCK = 5;
// A private seed shared by the grazing animals and the gap in the fence.
function grazing(yard) {
  const flock = chance(yard * 9, 0x520);
  return flock() < 0.42 ? flock : null;
}
export const GATE = 35;
const openGate = (i, winter) => winter || !grazing(i);
const pathStart = (i, winter) => openGate(i, winter) ? GATE : 53;
const stands = (i) => rng((Math.imul(i, 0x5bd1e995) ^ 0x2f1b) >>> 0)() < 0.5 && wooded(i * YARD + 15, 78) > 0.98;
function inWalk(x, d, h, winter) {
  const yard = Math.round((x - 15) / YARD), dx = x - 15 - yard * YARD;
  // Clear the verge in front of an open gate. In a closed pasture
  // leave the verge alone, stopping where the five-metre fade begins.
  const clear = d > GATE ? 4 : dx < 0 ? 3 : 4.6; // mailbox on the left, bicycle on the right
  return Math.abs(dx) < clear + Math.min(1.5, h) && stands(yard) && (openGate(yard, winter) || d >= 48);
}
const CABINS = [['darkcabin', 'redhouse', 'turfcabin', 'ochrehouse'], ['redhouse', 'ochrehouse', 'darkcabin', 'turfcabin'], ['ochrehouse', 'turfcabin', 'redhouse', 'darkcabin'], ['turfcabin', 'darkcabin', 'ochrehouse', 'redhouse']]; // in which order, wood by wood
// The order of wood `k`: never that of the wood before it, however far back that is.
const opening = (k) => {
  const own = (n) => turns([1, 2, 3, 4], n, 0x5c3); // no two running alike, but some stretches have no wood
  let j = k - 1;
  while (!wood(j)) j--;
  const last = j === k - 1 ? 0 : opening(j);
  return own(k) === last ? [1, 2, 3, 4].find((o) => o !== last && o !== own(k + 1)) : own(k);
};
export function cabinAt(i) {
  if (!stands(i)) return null;
  const r = rng((Math.imul(i, 0x5bd1e995) ^ 0x2f1b) >>> 0), x = i * YARD + 15;
  // The cabins of one wood are all different, and no wood begins as the last one did.
  let nth = 0, k = Math.floor(x / ARM) + 1;
  while (!wood(k) || Math.abs(x - wood(k).x) > wood(k).half + 60) k--;
  for (let j = i - 1; Math.abs(j * YARD + 15 - wood(k).x) < wood(k).half + 60; j--) if (stands(j)) nth++;
  r();
  return { x, d: 70 + r() * 4, turn: (r() - 0.5) * 0.24, name: CABINS[opening(k) - 1][nth % 4] };
}

// Check the natural clearings before placing the extra railway sites.
// fieldAt itself depends on the finished railway plan.
function meadow(i, x) {
  return chance(i, 0xd33)() < 0.46 && wooded(x, 76) > 0.98;
}
function fieldBank(x) {
  return wooded(x - 16, 82) > 0.88 && wooded(x + 16, 82) > 0.88;
}

// Plan both sides of each even kilometre together. Keep the whole approach
// inside the section so speed is continuous when we change sections.
const sections = new Map();
export function railwayAt(x) {
  const i = Math.round(x / ARM);
  if (sections.has(i)) return sections.get(i);
  const sites = [], r = chance(i, 0x7173);
  let station = Infinity;
  function place(kind, half, variant) {
    for (let n = 0; n < 24; n++) {
      const p = i * ARM + (r() < 0.5 ? -1 : 1) * (90 + 550 * r());
      if (valleyAt(p, half + 110)) continue;
      // No overlap even with a full buffer margin on each side.
      if (sites.some(s => Math.abs(s.x - p) < Math.max(115, half + s.half + 72))) continue;
      // On the high approaches even the far edge of the platform
      // would slip below the dining car's sill.
      if (kind === 'station' && lift(p) > 7) continue;
      // Nobody lives or loads wagons above the trees.
      if (kind !== 'signal' && kind !== 'snowFence' && crosses(p - half - 40, p + half + 40)) continue;
      if (kind === 'level' || kind === 'siding') {
        const plot = Math.floor(p / YARD), mid = plot * YARD + 135;
        if (lift(p) > 5) continue;
        if (meadow(plot, mid) && Math.abs(p - mid) < half + 38) continue;
        if (fieldBank(mid) && Math.abs(p - mid) < half + 74 &&
            !sites.some(s => Math.abs(s.x - mid) < s.half + 74)) continue;
      }
      if (kind === 'level' && (wooded(p, 56) < 0.94 || wooded(p + (variant ? -22 : 22), 85) < 0.90)) continue;
      if (kind === 'snowFence' && wooded(p, 48) > 0.45) continue;
      // Keep the open banks for views of the water. Put sheds beside
      // woods or within a short walk of a station.
      if (kind === 'maintenance' && wooded(p, 48) < 0.1 && Math.abs(p - station) > 300) continue;
      const k = Math.floor(p / ARM), a = arm(k);
      if (!a.none && Math.abs(p - a.x) < 340) continue;
      const { cut, roof } = passage(k);
      if ((cut && Math.abs(p - cut.x) < 85) || (roof && Math.abs(p - roof.x) < 85)) continue;
      const yard = Math.round((p - 15) / YARD);
      if (Math.abs(p - 15 - yard * YARD) < Math.max(75, half + 51) && stands(yard)) continue;
      sites.push({ kind, half, x: p, variant });
      return p;
    }
  }
  if (i % 3 === 0) station = place('station', 22, i & 1) ?? Infinity;
  place('signal', 4, i & 1);
  if (r() < 0.86) place('maintenance', 10, +(r() < 0.5));
  if (r() < 0.72) place('snowFence', 19, +(r() < 0.5));
  if (r() < (Number.isFinite(station) ? 0.65 : 0.28)) place('siding', 39, +(r() < 0.5));
  if (r() < 0.65) place('level', 18, +(r() < 0.5));
  if (sections.size >= 8) sections.delete(sections.keys().next().value);
  const siding = sites.find(s => s.kind === 'siding');
  const points = siding ? siding.x + (siding.variant ? -1 : 1) * SIDING_LEAD : Infinity;
  const section = { sites, station, lane: sites.find(s => s.kind === 'level'), points };
  sections.set(i, section);
  return section;
}

const nearRailway = (x, margin) => railwayAt(x).sites.find(s => Math.abs(x - s.x) < s.half + margin);

// A bend over a low crest. Keep the same centreline for the graded
// ground, the tree clearance and the tyre tracks in FOOTPATH.
export const LANE = { start: 37, end: 95, offset: 24, far: 85 };
export function laneCentre(site, d) {
  return site.x + (site.variant ? -1 : 1) * LANE.offset * smooth(LANE.start, LANE.end, d);
}

// Curve the bed, the water and the stones together behind the near spur.
export const BROOK = { start: 62, end: 96, offset: 15 };
export function brookCentre(field, d) {
  return field.x + (field.variant ? -1 : 1) * BROOK.offset * smooth(BROOK.start, BROOK.end, d);
}

let yardOf = null, yardAt = null, yard = null;
export function woodHeight(noise, x, d) {
  if (high(x) > 0) return heath(noise, x, d); // no wood reaches there
  const y = woodSlope(noise, x, d), i = Math.round((x - 15) / YARD);
  // At 75 m the road crests, then dips out of sight before it ends.
  // Grade the whole width plus a grid cell, easing the verges into the bank.
  if (d > WOOD_FROM && d < 96) {
    const lane = railwayAt(x).lane;
    if (lane && Math.abs(x - lane.x) < LANE.offset + 22) {
      const side = Math.abs(x - laneCentre(lane, d));
      const grade = 2.6 + 5.1 * smooth(38, 75, d) - 1.3 * smooth(75, 85, d);
      const weight = smooth(36, 45, d) * (1 - smooth(85, 96, d)) * (1 - smooth(10, 22, side));
      return y + (grade - y) * weight;
    }
  }
  // Keep both bridge seats level. Upstream the channel swings behind
  // a wooded spur, with the inside bank rising between it and the line.
  const mid = Math.floor(x / YARD);
  const field = d < 108 && Math.abs(x - mid * YARD - 135) < 39 && fieldAt(mid);
  if (field?.bridge) {
    const cross = (x - brookCentre(field, d)) * (field.variant ? -1 : 1);
    const dx = Math.abs(cross);
    const spur = 4.8 * smooth(60, 72, d) * (1 - smooth(74, 92, d)) * smooth(3, 9, cross);
    const bed = 5.1 + (d - 58) * 0.125 - 1.45 * (1 - smooth(2.5, 5, dx)) + spur;
    return y + (bed - y) * (1 - smooth(10, 24, dx)) * (1 - smooth(96, 108, d));
  }
  const off = Math.abs(x - 15 - i * YARD);
  if (off >= LEVEL + 24 || d <= 42 || d >= 97) return y;
  if (yardAt !== i || yardOf !== noise) { yardOf = noise; yardAt = i; const c = cabinAt(i); yard = c && { ...c, y: woodSlope(noise, c.x, 67) }; }
  if (!yard) return y;
  return y + (yard.y - y) * (1 - smooth(LEVEL, LEVEL + 24, off)) * smooth(42, 63, d) * (1 - smooth(80, 97, d));
}

// Carry the centre and both banks around the bend. Ease the neighbouring
// columns back to the regular grid over 40 m so none can cross another.
const BROOK_SPAN = 40;
function brookGrid(x) {
  const i = Math.floor(x / YARD);
  if (Math.abs(x - (i * YARD + 135)) >= BROOK_SPAN) return null;
  const field = fieldAt(i);
  return field?.bridge ? field : null;
}

// The same as it is drawn, in triangles (writeWoods): what lies on it lies on those.
function floorHeight(noise, x, d) {
  let r = 0;
  while (r < WOOD_ROWS.length - 2 && WOOD_ROWS[r + 1] <= d) r++;
  const near = WOOD_ROWS[r], far = WOOD_ROWS[r + 1], v = (d - near) / (far - near);
  const field = brookGrid(x);
  if (field) {
    const rows = brookRows[field.variant], lo = rows[r], hi = rows[r + 1], local = x - field.x;
    // Intersect the two sloping column edges, then the diagonal joining
    // the near right corner to the far left. Each triangle has one flat row.
    const at = i => lo[i] + v * (hi[i] - lo[i]);
    let i = 0;
    while (i < lo.length - 2 && at(i + 1) < local) i++;
    const left = at(i), right = at(i + 1);
    const y = (row, j, depth) => woodHeight(noise, field.x + row[j], depth);
    const b = y(lo, i + 1, near), f = y(hi, i, far);
    if (local <= (1 - v) * lo[i + 1] + v * hi[i]) {
      const a = y(lo, i, near);
      return a + (b - a) * (local - left) / (lo[i + 1] - lo[i]) + (f - a) * v;
    }
    const q = y(hi, i + 1, far);
    return q + (f - q) * (right - local) / (hi[i + 1] - hi[i]) + (b - q) * (1 - v);
  }
  const c = Math.floor(x / 5) * 5, next = c + 5, u = (x - c) / 5;
  const b = woodHeight(noise, next, near), f = woodHeight(noise, c, far), first = u + v < 1;
  const a = first ? woodHeight(noise, c, near) : woodHeight(noise, next, far);
  return first ? a + (b - a) * u + (f - a) * v : a + (f - a) * (1 - u) + (b - a) * (1 - v);
}

// A natural clearing halfway between two possible cottage yards. Leave
// a sightline through the trees only where a herd actually grazes.
function clearing(i) {
  const x = i * YARD + 135;
  return meadow(i, x) && !nearRailway(x, 38);
}

// Use the gaps between cottage yards, skipping grazing clearings and
// railway sites. Cache misses too, since the terrain samples this per vertex.
const fields = new Map();
export function fieldAt(i) {
  if (fields.has(i)) return fields.get(i);
  const x = i * YARD + 135, r = chance(i, 0x8d2);
  const field = !clearing(i) && !nearRailway(x, 74) && fieldBank(x)
    ? { x, bridge: r() < 0.47, variant: +(r() < 0.5) } : null;
  if (fields.size >= 8) fields.delete(fields.keys().next().value);
  fields.set(i, field);
  return field;
}

// Keep whole encounters in the buffer from before the first glimpse
// until after the last, including the eagle's entire 29 m orbit.
export function wildlifeAt(noise, centre) {
  const animals = [];
  const yard = Math.floor(centre / YARD), mid = yard * YARD + 135;
  if (Math.abs(mid - centre) < 78 && clearing(yard)) {
    const r = chance(yard, 0xd34), n = 2 + Math.floor(3 * r());
    for (let i = 0; i < n; i++) {
      const x = mid + (i - (n - 1) / 2) * 4.8 + r() * 1.8 - 0.9;
      const d = 61 + r() * 9, turn = (r() < 0.5 ? Math.PI : 0) + (r() - 0.5) * 0.86;
      const cos = Math.cos(turn), sin = Math.sin(turn);
      const ground = t => floorHeight(noise, x + t * cos, d + t * sin);
      animals.push({ name: i ? 'hind' : 'stag', own: true, x, d, y: ground(0), cos, sin, lean: ground(0.5) - ground(-0.5),
        size: i ? 0.78 + r() * 0.19 : 1.08, phase: 6.28 * r() });
    }
  }
  const cell = Math.floor(centre / 900), shore = chance(cell, 0x5ea1);
  const x = cell * 900 + 180 + 540 * shore();
  // Inside the nearest shipping lane, well clear of the rising bank
  // and low enough for the rocks to show above the sill.
  const up = Math.abs(x - centre) < 97 && shore() < 0.55 && !crosses(x - 100, x + 100) ? lift(x) : Infinity;
  if (up < 8 && !valleyAt(x, 60) && !gorgeAt(x, 60) &&
      !woodsNear(x).some(m => Math.abs(x - m.x) < m.half + 155) && !nearRailway(x, 48)) {
    // As the train climbs, keep the waterline above the summer grass
    // at 36.5 m (writeStrips), with a little margin for the moving view.
    const eye = ROUTES.norway.eye, bank = eye + 0.4 + KEEPS * up;
    const nearest = (eye + up) / ((bank - 4.4) / 36.5 - 0.015);
    const d = Math.max(nearest, 87 + shore() * 18), way = shore() < 0.5 ? -1 : 1;
    animals.push({ name: 'shelf', x, y: 0, d, size: 1, cos: way, sin: 0 });
    for (const side of [-1, 1]) {
      const turn = (side * way > 0 ? 0 : Math.PI) + shore() * 0.55 - 0.275;
      animals.push({ name: 'seal', x: x + side * 1.27, y: 0.78, d: d + side * 0.29 - 0.34,
        size: side < 0 ? 1 : 0.76 + shore() * 0.16, cos: Math.cos(turn), sin: Math.sin(turn), phase: 6.28 * shore() });
    }
  }
  const i = Math.floor(centre / ARM), a = arm(i), bird = chance(i, 0xea61);
  if (!a.none && !gorgeAt(a.x) && Math.abs(centre - a.x) < 155 && bird() < 0.64) {
    animals.push({ name: 'eagle', x: a.x, y: ROUTES.norway.eye + a.rise + 9 + bird() * 4,
      d: 94 + bird() * 12, size: 1, way: bird() < 0.5 ? -1 : 1, phase: 6.28 * bird() });
  }
  return animals;
}

// The three that shape the shore here, kept from one question to the next:
// following a stream downhill asks thousands of times about the same ones.
let about = null, trio = null;
function armsAt(k) {
  if (k !== about) { about = k; trio = [arm(k - 1), arm(k), arm(k + 1)]; }
  return trio;
}

// Height of the far shore at a point, the same answer the vertex shader gives. With
// fewer `ridges`, its large shape alone.
export function landHeight(noise, x, d, ridges = 6) {
  return terrainAt(noise, x, d, ridges, false);
}
// Tree placement only needs the plateau weight. Away from the plateau this
// avoids evaluating the shore and the ridge noise again for every tree.
const landAloft = (noise, x, d) => terrainAt(noise, x, d, 0, true);
function terrainAt(noise, x, d, ridges, treeLineOnly) {
  const reach = upland(x, d);
  if (treeLineOnly && !reach) return 0;
  const n = (i) => {
    const [c, s] = OCTAVES[i];
    return sampleNoise(noise, c * x - s * d, s * x + c * d);
  };
  let e = 1e9, clear = 1;
  const cove = 0.42 * n(2) + 0.30 * n(6);
  for (const m of armsAt(Math.floor(x / ARM))) {
    const off = x - armMiddle(m, d), wide = m.wide * Math.max(0, 1 - d / m.long);
    // Past its end its two sides meet: rounded there, or they would fold the land in a line.
    let q = Math.hypot(off, ROUND * smooth(1, 1.2, d / m.long)) - m.wide * (1 - d / m.long) + wide * (0.25 * Math.sin(d / 480 + 3 * m.turn + (off < 0 ? -1.7 : 1.7)) + cove);
    // A gently sloping waterfront at the throat of a much larger basin.
    // Fade back into the original walls beyond the village (see terrain()).
    if (m.mouth && d < 1600) {
      const across = x - m.x - 0.025 * d * Math.sin(d / 1100 + m.turn);
      const edge = Math.abs(across) - m.mouth * (1 - 0.55 * cove);
      const shore = edge - 0.52 * clamp(edge, 0, 50);
      q += (shore - q) * (1 - smooth(650, 1600, d));
    }
    e = Math.min(e, q);
    clear *= 1 - (1 - smooth(250, 1500, q)) * (1 - clamp((d / m.long - 1) / 0.4, 0, 1));
  }
  const aloft = reach && reach * smooth(0.1, 0.6, clear);
  if (treeLineOnly) return aloft;
  const h = mountains(d, ridges, n, e, 1 - clear);
  return aloft ? worn(h, aloft, d, n(2), n(6)) : h;
}
// `e` is how far outside the nearest fjord, `by` how much a fjord's wall this is.
function mountains(d, ridges, n, e, by) {
  const a = Math.min((d - 320 - 150 * n(6) - 60 * n(2)) * (1 + 1.5 * by), ARM_STEEP * e);
  const low = clamp(a * 0.15, -8, 48) - clamp(a * 0.15 - 20, 0, 28) ** 2 / 56;
  if (a < 40) return low;
  const relief = 0.85 * smooth(1200, 2800, d);
  let ridge = -0.016 * relief;
  for (let i = 0, amp = 0.5; i < ridges; i++, amp *= 0.36) {
    if (i === 3) amp *= 1 + relief;
    ridge += amp * Math.max(0, 1 - 1.7 * Math.hypot(n(i), BLUNT[i])) ** 2;
  }
  const open = clamp(0.78 + 1.75 * n(7), 0.10, 1.5), valley = open + (Math.max(open, 1) - open) * by;
  const t = clamp((a - 40) / 1660, 0, 1), even = t * t * (3 - 2 * t), rise = even + 0.4 * by * (1 - (1 - t) ** 3 - even);
  const h = low + rise * Math.min(d, 6500) * (0.02 + 0.195 * ridge + ARM_TALL * by) * valley, over = h / d - 0.175;
  if (over <= 0) return h;
  const room = 0.06 + 0.10 * smooth(1.05, 1.45, valley);
  return d * (0.175 + room * (1 - Math.exp(-over / room)) + 0.04 * over + 0.14 * (1 - Math.exp(-over / room)) * (ridge - 0.72));
}

// A grid that is fine across the view and coarser with distance. Each row's
// points sit at whole multiples of its spacing along the track, so they stay on
// the land as the train moves (the shader slides the row back by whole steps);
// points fixed to the window instead make every ridge line crawl. Spacings are
// 1, 1.5, 2, 3... so that all of them divide GRID_PERIOD, the distance the
// shader's position wraps at.
export const GRID_PERIOD = 3072;
export function gridSpacing(least) {
  const two = 2 ** Math.ceil(Math.log2(least));
  return two * 0.75 >= least ? two * 0.75 : two;
}

export const landGap = (d, cols) => gridSpacing(2 * d * HALF_FOV * 1.04 / (cols - 2));
export const LAND_FROM = 170, LAND_TO = 9500;
export const LAND_GRID = [300, 125], MIRROR_GRID = [220, 80]; // columns, rows

// On a sharp headland the triangles cut across the crest. Plant on the
// triangle under the trunk, not on the higher point between its corners.
// The diagonal and world-aligned rows are the ones in landGrid().
function meshHeight(noise, x, d, [cols, rows]) {
  const ratio = LAND_TO / LAND_FROM;
  const row = Math.floor(Math.log(d / LAND_FROM) / Math.log(ratio) * rows);
  const near = LAND_FROM * ratio ** (row / rows), far = LAND_FROM * ratio ** ((row + 1) / rows);
  const gap = landGap(far, cols);
  const left = Math.floor(x / gap) * gap;
  const u = (x - left) / gap, v = (d - near) / (far - near);
  const right = landHeight(noise, left + gap, near), back = landHeight(noise, left, far);
  if (u + v <= 1) return right * u + back * v + landHeight(noise, left, near) * (1 - u - v);
  return right * (1 - v) + back * (1 - u) + landHeight(noise, left + gap, far) * (u + v - 1);
}

// ---- the cards ----

// The buildings of a Norwegian hamlet (their sizes are with their shapes, in
// houses.js), and those that belong on the water.
const HOMES = HOUSES.norway.models, AFLOAT = ['boathouse', 'rorbuer', 'sauna', 'wharf', 'netshed', 'fishloft', 'smokehouse', 'fisherhut'];
// Window centres either side of the door, then the chimney's x and
// optional depth along the ridge and cap height, in model metres.
const ROOMS = {
  merchant: [-5, 5, -3.7], pension: [-3.48, 3.48, 5], villa: [-2.29, -0.49, 1.34, 1.65],
  postoffice: [-3.36, 3.36, -4.51], vicarage: [-3.02, 3.02, 2.15],
  school: [-4.9, 0.5, -3.1, 0, 7.89], // its bell tower stands higher than its flue
  strandhouse: [-2.15, 2.15, 0, 2.3], longhouse: [-3.8, 4.98, -1.35], bunkhouse: [-4, 2.7, 2.55],
  whitehouse: [-4.3, 4.3, -3.2], yellowhouse: [-3.5, 3.5, 2.8],
  redhouse: [-3.35, 2.5, -1.6], ochrehouse: [-2.95, 4.1, -0.8],
  greenhouse: [-3.3, 3.3, 2.6], bluecabin: [-3.2, 3.3, -2.4],
  greybarn: [-4.6, 4.6], redbarn: [-5.4, 4.5],
};

// Who stands in hamlet `i`: nobody twice, and nobody the stretches on either side
// have. Every one has a red house, as they do. The even ones have just the one,
// which leaves some for the odd ones between them. A church is a rare sight.
// Yellow is the other colour of the fishing villages: six in ten have some, and where
// the red one stands on the water it is the merchant's warehouse, on the quay beside it.
const REDS = ['redhouse', 'redbarn', 'turfcabin', 'boathouse', 'rorbuer', 'netshed', 'bunkhouse', 'smokehouse', 'fisherhut'];
const YELLOWS = ['wharf', 'yellowhouse', 'ochrehouse', 'fishloft'];
const CHURCHES = ['church', 'stavechurch'];
// Keep the town's larger buildings off the small plots along the shore.
// Preserve the order of the old pool so existing hamlets stay in place.
const townOnly = ['merchant', 'seahouse', 'pension', 'villa', 'school', 'saltstore', 'postoffice', 'vicarage'];
const hamletHomes = Object.keys(HOMES).filter(name => !CHURCHES.includes(name) && name !== 'wharf' && !townOnly.includes(name));
export function hamlet(i) {
  const r = rng((Math.imul(i, 0x9e3779b1) ^ 0x51ed) >>> 0), n = pick(r, [1, 2, 2, 3, 3, 4, 5]);
  const odd = i % 2 !== 0, taken = odd ? [...hamlet(i - 1), ...hamlet(i + 1)] : [];
  const [red] = draw(r, REDS.filter((name) => !taken.includes(name)), 1);
  const rest = draw(r, hamletHomes.filter((name) => name !== red && !taken.includes(name) && (odd || !REDS.includes(name))), n - 1);
  rest.splice(Math.floor(r() * n), 0, red);
  const holy = CHURCHES[mod(i, 2)]; // the one kind on even stretches and the other on odd, so never side by side
  if (n > 1 && chance(i, 0x2c9)() < 0.13) rest[rest.findIndex((name) => name !== red)] = holy;
  const free = YELLOWS.filter((name) => !taken.includes(name)), k = rest.indexOf(red), next = [k + 1, k - 1].find((j) => rest[j] && rest[j] !== holy);
  if (next !== undefined && free.length && chance(i, 0x3e1)() < 0.7 && !rest.some((name) => YELLOWS.includes(name))) rest[next] = AFLOAT.includes(red) && free.includes('wharf') ? 'wharf' : pick(r, free);
  return rest;
}

// Whether stretch `i` has its hamlet at all: about one in three, some country
// being settled and some of it wild. A question of its own, for the islands ask it
// too: they lie where they hide next to nobody's front door.
const HAMLET = 430;
const lived = (i) => chance(i, 0x6e5)() < 0.15 + 0.47 * smooth(0.35, 0.75, country(i / 6, 0x3d7));
// Never three one after another, and not always two, or they would tick by like a
// clock: how many come right before this one says which are left out.
const crowded = (i) => { let n = 0; while (lived(i - n - 1)) n++; return n % 3 === 2 || (n % 3 === 1 && chance(i, 0x71d)() < 0.35); };
// At a fjord's mouth the shore turns away, and there is seldom room for a house.
const mouth = (i) => armsAt(Math.floor((i + 0.5) * HAMLET / ARM)).some((a) => !a.none && Math.abs((i + 0.5) * HAMLET - a.x) < 200);
// And one farm at the least in every quarter of an hour, or thereabouts: the ground has the last word.
const farm = (i) => (i % 5 === 0 ? !mouth(i) : i % 5 === 1 && mouth(i - 1));
export const settled = (i) => (lived(i) && !crowded(i)) || (farm(i) && [-4, -3, -2, -1, 1, 2, 3, 4].every((k) => !lived(i + k) || mouth(i + k)));

// Reference heights of the atlas sprites in metres. For solid islands these
// set the footprint checked by afloat(), independent of the tower height.
const ISLES = { pines: 13.4, beacon: 15.9, cabin: 10.3, skerry: 6.7, spruces: 14.3, reef: 2.2, holm: 24.6 };
const NEAR_ISLES = ['pines', 'beacon', 'cabin', 'skerry', 'spruces', 'reef', null, null, null];
const FAR_ISLES = ['holm', 'beacon', 'spruces', 'pines', null];
// How far a tree's branches reach from its trunk, of its height.
const SPREAD = { spru: 0.36, pine: 0.46, birc: 0.65 }; // a bare birch reaches farthest
const mod = (i, n) => ((i % n) + n) % n;

// One lane of scenery: `len` metres per cell, and what a cell holds. Lanes are
// what keep the pace calm: nothing regular stands nearer than about 30 m, where
// it would flash past, but for the last lane's few bushes.
function lanes(noise, sprites, winter) {
  const SPRUCE = ['spruce1', 'spruce2', 'spruce5', 'spruce1', 'spruce4', 'spruce2', 'spruce3', 'pine1', 'pine2', 'pine3'];
  const ground = (x, d) => landHeight(noise, x, d);
  // Whether the shore is meadow here and not forest, as LAND paints it.
  const grain = (i, x, d) => { const [c, s] = OCTAVES[i]; return sampleNoise(noise, c * x - s * d, s * x + c * d); };
  const meadow = (x, d, to) => ground(x, d) + 26 * grain(3, x, d) + 9 * grain(4, x, d) < to;
  // And whether it is at least shore, if not: no tree stands with its feet in the water.
  const bare = (x, d) => ground(x, d) < 3.6 + 3.5 * (grain(4, x, d) + grain(5, x, d));
  // Nor on the bare walls: where the land at large is as steep as this, LAND paints rock. (Low down and near by it takes more: `cling` there.)
  const cliff = (x, d) => { const lie = (x, d) => landHeight(noise, x, d, 3), y = lie(x, d); return Math.hypot(lie(x + 4, d) - y, lie(x, d + 4) - y) / 4 > 1.45 + 0.4 * grain(3, x, d) + (1 - smooth(40, 110, y)) * (1 - smooth(900, 2500, d)); };
  // Nor on the rock along the water, which reaches higher where the shore is steep.
  const rocky = (x, d, y) => {
    if (y > 10) return false;
    const flat = 1 / Math.sqrt(1 + 0.75 * ((ground(x + 2, d) - y) ** 2 + (ground(x, d + 2) - y) ** 2) / 4);
    return y < 2 - 7 * grain(4, x, d) - 8 * grain(5, x, d) + 8 * (1 - smooth(0.62, 0.95, flat));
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
      const names = hamlet(i), from = x0 + 40 + r() * (320 - 45 * names.length); // anywhere there is room for all of it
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
    const all = lay().filter(([, x, d]) => landAloft(noise, x, d) < 0.02 &&
      !armsAt(Math.floor(x / ARM)).some(a => a.mouth && Math.abs(x - a.x) < 310));
    villages.set(i, all);
    return all;
  }
  // Whether a tree of this kind and height would reach into a building with its branches, or
  // stand right before its door.
  const against = ([name, hx, hd, , k], kind, x, d, h) => {
    const { wide, front, back } = HOMES[name], room = 0.8 + h * SPREAD[kind.slice(0, 4)];
    return Math.abs(x - hx) < wide * k + room && d > hd - front * k - room - 3 && d < hd + back * k + room;
  };
  // Every four arms include one grand fjord. Alternate waterfronts at
  // the sites that fit, and reverse the view across the group boundary.
  // If none were picked, try the grand one to break up a long empty run.
  const harbours = new Map(), names = Object.keys(HARBOURS);
  function harbour(i) {
    const group = Math.floor(i / 4), start = group * 4;
    if (!harbours.has(group)) {
      if (harbours.size >= 3) harbours.delete(harbours.keys().next().value);
      const sites = Array.from({ length: 4 }, (_, k) => locate(start + k));
      if (!sites.some(Boolean)) {
        const grand = sites.findIndex((_, k) => arm(start + k).rise === 22);
        sites[grand] = locate(start + grand, true);
      }
      let choice = Math.floor(chance(group, 0x8c9)() * names.length);
      for (const site of sites) if (site) {
        site.name = names[choice++ % names.length];
        site.flip = group % 2 !== 0;
      }
      // The town takes the place of whatever the fjord would have had. The
      // villages on either side keep the names they were given above.
      const large = town(group);
      if (large) {
        const { i, site } = large;
        if (site) sites[i - start] = { ...site, name: 'town', flip: group % 2 !== 0 };
        else {
          const { x } = arm(i), first = Math.floor((x - 410) / HAMLET), last = Math.floor((x + 410) / HAMLET);
          const nearby = [];
          for (let j = first; j <= last; j++) nearby.push(...village(j));
          const streets = waterfront(i, ground, nearby);
          sites[i - start] = streets && { streets };
        }
      }
      harbours.set(group, sites);
    }
    return harbours.get(group)[i - start];
  }
  // One larger town in every three groups, about an hour apart. Use only
  // the first two groups, so two towns never come on successive grand
  // fjords. Prefer a fjord that would otherwise have no village.
  const towns = new Map();
  function town(group) {
    const k = Math.floor(group / 3);
    if (!towns.has(k)) {
      if (towns.size >= 3) towns.delete(towns.keys().next().value);
      const options = townSites(k).map(i => ({ group: Math.floor(i / 4), i, site: arm(i).mouth ? null : settle(i) }));
      const inlet = options.find(o => arm(o.i).mouth);
      const open = options.filter(o => o.site);
      towns.set(k, inlet ?? open.find(o => !locate(o.i)) ?? open[0] ?? null);
    }
    const found = towns.get(k);
    return found?.group === group ? found : null;
  }
  // Farther out than a village, with open water at the ends and behind.
  function settle(i) {
    const a = arm(i), r = chance(i, 0x70f2), roof = passage(i).roof;
    const d = 478 + 14 * r(), size = 1.18 + 0.07 * r();
    const side = roof ? Math.sign(a.x - roof.x) : r() < 0.5 ? 1 : -1;
    const turn = (r() - 0.5) * 0.24, cos = Math.cos(turn), sin = Math.sin(turn);
    const [long, deep] = PORTS.town.clear, middle = armMiddle(a, d);
    for (const dx of [70, 35, 0, -35, -70]) {
      const x = middle + side * dx;
      let open = true;
      for (let u = -long; open && u <= long; u += 14) for (let v = -deep; v <= deep; v += 15.5) {
        if (ground(x + size * (cos * u - sin * v), d + size * (sin * u + cos * v)) > -2) { open = false; break; }
      }
      if (open) return { x, d, size, cos, sin };
    }
    return null;
  }
  function locate(i, fallback = false) {
    const a = arm(i), port = portRoll(i);
    if (a.rise < 18 || (port() > 0.76 && !fallback)) return;
    if (a.mouth) return {}; // keep the village name sequence before replacing it with streets
    const d = 398 + 65 * port(), roof = passage(i).roof;
    const side = roof ? Math.sign(a.x - roof.x) : port() < 0.5 ? 1 : -1;
    const offset = side * (0.68 * (a.wide - 170) + 22 * port());
    const size = 1.1 + port() * 0.16;
    const turn = (chance(i, 0x18e)() - 0.5) * 0.56, cos = Math.cos(turn), sin = Math.sin(turn);
    // Leave a channel all around the rotated island. If a point of land
    // intrudes, try the other bank or ease in toward the middle. Keep
    // clear of the tunnel or gallery on the other side of the fjord.
    const clear = x => {
      for (let u = -120; u <= 120; u += 15) for (let v = -48; v <= 48; v += 16) {
        if (ground(x + size * (cos * u - sin * v), d + size * (sin * u + cos * v)) > -2) return false;
      }
      return true;
    };
    const middle = armMiddle(a, d);
    for (const dx of roof ? [offset, offset * 0.35] : [offset, -offset, 0]) {
      if (clear(middle + dx)) return { x: middle + dx, d, size, cos, sin };
    }
  }
  const all = [
    // Forest along the far shore and up the first slopes.
    { len: 60, reach: 1300, fill(x0, r, put) {
      // Once per tree when this cell is built. The same trunk must also
      // reach the coarser bank in the water. Leave bare rock bare, and
      // omit a flat shadow where the ground drops away beneath it.
      const plant = (kind, x, d, y, tall, shade, shadow) => {
        if (street.some(h => Math.hypot(x - h.x, d - h.d) < 13 + tall * 0.6)) return;
        const soil = Math.min(meshHeight(noise, x, d, LAND_GRID), meshHeight(noise, x, d, MIRROR_GRID));
        if (soil < 1.8 || y - soil > tall * 0.25) return;
        const root = Math.min(y, soil - 0.4);
        put(kind, x, d, root, tall, shade, shadow && y - root < 0.5);
      };
      const street = [];
      for (const inlet of armsAt(Math.floor(x0 / ARM))) {
        if (!inlet.mouth || Math.abs(inlet.x - x0) > 410) continue;
        const i = Math.floor(inlet.x / ARM);
        const plots = harbour(i)?.streets;
        if (plots) for (const h of plots) if (h.x > x0 - 30 && h.x < x0 + 90) street.push(h);
      }
      const about = [-1, 0, 1].flatMap((k) => village(Math.floor(x0 / HAMLET) + k)).filter(([, x]) => x > x0 - 30 && x < x0 + 90);
      for (let i = 0; i < 58; i++) {
        const x = x0 + r() * 60, d = 225 + r() ** 1.3 * 800, h = ground(x, d);
        // Thick on the slopes, thinner on the meadows by the water.
        // and gathered into stands with open ground between them.
        const stand = sampleNoise(noise, x / 14000, d / 21000 + 0.31);
        if (h < 1.6 || h > 120 || r() < 0.12 - stand * 2.4 + (h < 9 ? 0.18 : 0)) continue;
        const birch = h < 14 && r() < 0.4, tall = (birch ? 9 : 12) + r() * 8;
        const kind = birch ? pick(r, ['birch1', 'birch2', 'birch3', 'birch4']) : pick(r, SPRUCE);
        if (about.some((home) => against(home, kind, x, d, tall)) || bare(x, d) || rocky(x, d, h) || cliff(x, d)) continue;
        plant(kind, x, d, h - 0.6, tall, 0.66 + r() * 0.30, h < 30);
      }
      // And whole ones all along the edge of it, where the meadows end: what is painted
      // on the slope begins behind them.
      for (let x = x0 + r() * 6; x < x0 + 60; x += 3 + r() ** 2 * 12) {
        let d = 200;
        while (d < SOLID_TO && (bare(x, d) || meadow(x, d, 8.5))) d += 8;
        for (const back of [4, 2, 1]) if (!bare(x, d - back) && !meadow(x, d - back, 8.5)) d -= back;
        d += r() ** 2 * 12;
        if (d >= SOLID_TO || bare(x, d) || rocky(x, d, ground(x, d)) || cliff(x, d)) continue;
        const birch = r() < 0.22, tall = (birch ? 7 : 8) + r() * 8, kind = birch ? pick(r, ['birch1', 'birch2', 'birch3', 'birch4']) : pick(r, SPRUCE);
        if (!about.some((home) => against(home, kind, x, d, tall))) plant(kind, x, d, ground(x, d) - 0.4, tall, 0.62 + r() * 0.30, d < 420);
      }
    } },
    // A hamlet at the waterline every so often.
    { len: HAMLET, reach: 900, fill(x0, r, put, i) { for (const args of village(i)) put(...args); } },
    // Islands, none of them past the end of its own stretch, where it could meet the next.
    { len: 760, reach: 270, fill(x0, r, put, i) {
      let x = x0 + r() * 460;
      const d = 224 + r() * 8, home = Math.floor(x / HAMLET);
      if (settled(home)) x = (home + 1) * HAMLET + r() * 30;
      if (x > x0 + 695 || armsAt(Math.floor(x / ARM)).some(a => a.mouth && Math.abs(x - a.x) < 310)) return;
      const name = turns(NEAR_ISLES, i, 0x91b);
      if (!name || (name === 'beacon' && armsAt(Math.floor(x / ARM)).some((a) => !a.none && Math.abs(a.x - x) <= 600))) return; // a fjord may have its own
      // Keep the keeper's cottage close to the scale of the village behind it.
      const h = ISLES[name] * (name === 'beacon' ? 1 + r() * 0.1 : 0.85 + r() * 0.3);
      // Leave room for the near face of a solid island beyond the shipping lane.
      const depth = name === 'cabin' || name === 'beacon' ? d + 21 : d;
      if (afloat(name, x, depth, h)) put(name, x, depth, -0.4, h, 1, false, r() < 0.5);
    } },
    // And something far out in most fjords, to give them their size.
    { len: ARM, reach: 1500, harbour, fill(x0, r, put, i) {
      const a = arm(i), d = 620 + r() * 420, x = armMiddle(a, d) + (r() - 0.5) * a.wide * 0.9;
      const flip = r() < 0.5, name = turns(FAR_ISLES, i, 0x3a7);
      const site = harbour(i);
      if (site?.streets) {
        for (const h of site.streets) {
          const home = put(h.name, h.x, h.d, h.y, h.size, 1, h.bank, h.turn);
          if (home && h.berth) home.berth = h.berth;
        }
        return;
      }
      if (name && !a.none && afloat(name, x, d, ISLES[name])) put(name, x, d, -0.4, ISLES[name], 1, false, flip);
      if (site) put(site.name, site.x, site.d, 0, site.size, 1, false, site.flip);
    } },
    // The woods on our own side: thick in stands, with clearings, and now and
    // then a cabin in one.
    { len: 30, reach: WOOD_TO, own: true, fill(x0, r, put, i) {
      if (wooded(x0 + 15, WOOD_FROM) <= 0) return;
      const glade = mod(i, 9) === 4 && clearing(Math.floor(i / 9));
      const home = i % 9 === 0 && cabinAt(i / 9);
      if (home) {
        put(home.name, home.x, home.d, woodHeight(noise, home.x, home.d) + 0.05, 1, 1, true, home.turn);
        // Keep the sheep on the gently sloping apron below the house.
        // Their own seed leaves the trees and rocks unchanged in winter.
        const flock = !winter && grazing(i / 9);
        if (flock) {
          const count = 3 + Math.floor(flock() * (MAX_FLOCK - 2));
          for (let j = 0; j < count; j++) {
            const x = home.x - 10 + (j + flock() * 0.65) * 20 / count, d = 56 + flock() * 3.5;
            const turn = (flock() < 0.5 ? 0 : Math.PI) + (flock() - 0.5) * 1.6;
            const y = floorHeight(noise, x, d), size = j === 1 ? 0.69 : 0.94 + flock() * 0.16;
            const lean = floorHeight(noise, x + 0.5 * Math.cos(turn), d - 0.5 * Math.sin(turn)) - floorHeight(noise, x - 0.5 * Math.cos(turn), d + 0.5 * Math.sin(turn));
            if (Math.abs(lean) < 0.24 && y > 2) put('nearsheep', x, d, y, size, 0.97, true, turn, lean);
          }
        }
      }
      const feet = [];
      const cabin = cabinAt(Math.round(x0 / YARD));
      // Open ground before a cabin, whichever stretch it falls in.
      const yard = (x, d) => cabin && Math.abs(x - cabin.x) < 13 + (76 - d) * 0.35 && d < 81;
      let room = COVER; // how much more of the view this stretch's trees may fill
      for (let n = 0; n < 40; n++) { // none past the brow, where they would only be hidden
        const x = x0 + r() * 30, d = 43 + r() * 70, y = woodHeight(noise, x, d), birch = r() < 0.16;
        const stand = grove(noise, x, d);
        if (y < 1.2 || r() < Math.max(0.28, 0.22 - stand * 2.2)) continue;
        if (yard(x, d) || (glade && d < 76 && Math.abs(x - x0 - 15) < 12)) continue;
        const kind = birch ? pick(r, ['birch1', 'birch2', 'birch3', 'birch4']) : pick(r, SPRUCE);
        const h = (birch ? 8 : 9) + r() * 9;
        if (cabin && against([cabin.name, cabin.x, cabin.d, 0, 1], kind, x, d, h)) continue;
        if ((h / d) ** 2 > room) continue;
        room -= (h / d) ** 2;
        if (d < BROW) feet.push([x, d]); // what grows about those beyond it would not be seen
        put(d < 56 && r() < 0.12 ? 'nearspruce' : d < 62 && kind.startsWith('spruce') ? pick(r, ['near-mid1', 'near-mid2', 'near-mid3']) : `near-${kind}`,
          x, d, y - 0.4, h, 0.66 + r() * 0.32, true);
      }
      // What stands and lies between them, on ground that is open enough: `put` with a look
      // at the ground first. Leave the doorway and grazing strip clear in both seasons.
      // What lies there leans as the ground does from one end of it to the other.
      const strew = (name, x, d, h, deep, shade, turn, shadow = false, byBrook = false) => {
        if (glade && d < 74 && Math.abs(x - x0 - 15) < 11 && (d > 55 || h > 1)) return;
        let y = floorHeight(noise, x, d), lean;
        if (y <= 1.2 || (cabin && Math.abs(x - cabin.x) < 13 && d > 53 && d < 82) || (h > 1.2 && yard(x, d))) return;
        if (LIES.test(name)) {
          if (h < d / 260) return; // a pebble from here
          const far = 0.6 * h, [a, b] = [-1, 1].map((s) => floorHeight(noise, x + s * far * Math.cos(turn), d - s * far * Math.sin(turn)));
          lean = clamp((b - a) / (2 * far), -0.5, 0.5);
          // On a steep bank the clamped lean cannot span the full drop.
          // Seat both ends against the triangles even there.
          y = Math.min(y, a + far * lean, b - far * lean);
        }
        put(name, x, d, y - deep * h, h, shade, shadow, turn, lean, byBrook);
      };
      // A rocky inside shoulder screens the far bend as the train passes.
      const lane = railwayAt(x0 + 15).lane;
      if (lane && lane.x >= x0 && lane.x < x0 + 30) {
        const way = lane.variant ? -1 : 1;
        for (const [dx, d, height, kind] of [[12.4, 56, 11, 'near-spruce2'], [15.7, 60, 14, 'near-spruce4'],
          [18.3, 57, 8, 'near-spruce1'], [14, 54, 2.1, 'nearrock2'], [10.8, 55, 1.2, 'nearrock1']]) {
          strew(kind, lane.x + way * dx, d, height, height > 3 ? 0.035 : 0.22, 0.86, dx, true);
        }
      }
      // Scatter wet stones at the waterline, with small groups of
      // birches further up the banks. Leave the path unobstructed.
      const field = mod(i, 9) === 4 && fieldAt(Math.floor(i / 9));
      if (field?.bridge) {
        const edge = chance(i, 0xb00), way = field.variant ? -1 : 1;
        for (const [dx, d, h, name] of [[6, 71, 2.8, 'nearrock2'], [9, 70, 3.1, 'nearrock1'],
          [4.3, 69, 1.4, 'nearrock3'], [7.6, 73, 8, 'near-spruce2'], [10.8, 71, 11, 'near-spruce4'],
          [13.8, 74, 7, 'near-spruce1'], [5.5, 68, 2, 'nearshrub'], [9, 66, 1.7, 'nearshrub']]) {
          // A flat rock shadow would cut through the steep bank.
          strew(name, field.x + way * dx, d, h, h > 4 ? 0.035 : 0.22, 0.84, dx, !name.startsWith('nearrock'), true);
        }
        for (const side of [-1, 1]) {
          for (let j = 0; j < 28; j++) {
            const d = 41 + 1.7 * j + edge();
            if (Math.abs(d - 58) < 2.6) continue;
            const x = brookCentre(field, d) + side * (1.18 + edge() ** 2 * 3.2), h = 0.25 + edge() ** 2 * 0.61;
            strew(j % 3 ? 'nearstone1' : 'nearstone2', x, d, h, 0.35, 0.84, edge() * 6.28, false, true);
          }
          for (let j = 0; j < 8; j++) {
            const d = 66 + edge() * 23, x = brookCentre(field, d) + side * (3.6 + edge() * 10);
            put(j < 3 ? 'near-birch1' : 'nearshrub', x, d, floorHeight(noise, x, d) - 0.2,
              j < 3 ? 4 + edge() * 7 : 1 + edge(), 0.86, true, false, null, true);
          }
        }
      }
      // Young trees, most of them about the old ones and not out in the open.
      for (let n = 0; n < 11; n++) {
        const by = r() < 0.6 && feet.length ? pick(r, feet) : null, far = 2.5 + r() * 5, round = r() * 6.28;
        const x = by ? by[0] + far * Math.cos(round) : x0 + r() * 30, d = by ? Math.max(43, by[1] + far * Math.sin(round)) : 43 + r() * 56, h = 1.7 + r() ** 1.7 * 3.6, birch = r() < 0.22;
        if (feet.some(([fx, fd]) => Math.hypot(x - fx, d - fd) < 2.2)) continue; // out of the trunk of another
        if (r() < 0.45 + 2.2 * sampleNoise(noise, x / 6000, d / 6000 + 0.57)) strew(`near-${pick(r, birch ? ['birch1', 'birch2', 'birch3', 'birch4'] : ['spruce1', 'spruce2', 'spruce3', 'spruce4', 'spruce5'])}`, x, d, h, 0.03, 0.70 + r() * 0.30, undefined, h > 2.4);
      }
      // Boulders the ice left, in fields of them: one that is large, and what broke off it.
      for (let n = 0; n < 5; n++) {
        const x = x0 + r() * 30, d = 42 + r() * 54, h = 0.45 + r() ** 2.6 * 1.35;
        if (r() > 0.25 + 3.2 * sampleNoise(noise, x / 7000, d / 4000 + 0.71)) continue;
        strew(pick(r, h > 1.6 ? ['nearrock1', 'nearrock3'] : h > 0.6 ? ['nearrock1', 'nearrock2', 'nearrock3'] : ['nearstone1', 'nearstone2']), x, d, h, 0.20, 0.80 + r() * 0.30, r() * 6.28, h > 0.9);
        for (let m = Math.floor(r() * 3 * h); m > 0; m--) strew(pick(r, ['nearstone1', 'nearstone2']), x + (r() - 0.5) * 5 * h, Math.max(41, d - r() * 2.5 * h), h * (0.18 + r() * 0.25), 0.20, 0.80 + r() * 0.30, r() * 6.28);
      }
      // Low bushes along the brow, or it would be a lawn's edge against what lies beyond.
      for (let n = 0; n < 9; n++) if (r() < 0.75) strew('nearbrush', x0 + r() * 30, 86 + r() * 13, 0.45 + r() ** 2 * 1.4, 0.40, 0.62 + r() * 0.26);
      // Dead wood: a stump, now and then a trunk still upright.
      if (r() < 0.42) strew('nearstump', x0 + r() * 30, 42 + r() * 34, 0.35 + r() * 0.35, winter ? 0.28 : 0.05, 0.85 + r() * 0.2, r() * 6.28);
      if (r() < 0.16) strew('nearsnag', x0 + r() * 30, 48 + r() * 46, 3 + r() * 1.9, 0.03, 0.95, r() * 6.28);
      for (let n = 0; n < 7; n++) { // bushes and fern, mostly about the feet of the trees
        const foot = r() < 0.7 && feet.length ? pick(r, feet) : [x0 + r() * 30, 41 + r() * 40], bush = r() < 0.4;
        const x = foot[0] + (r() - 0.5) * 6, d = Math.max(41, foot[1] - r() * 4);
        // Never one bush by itself, like something clipped: a thicket, tall and low.
        if (bush) {
          const some = Array.from({ length: 2 + Math.floor(r() * 3) }, () => [x + (r() - 0.5) * 3, Math.max(41, d - r() * 2), 0.6 + r() ** 1.5 * 1.2, 0.38, 0.66 + r() * 0.26]);
          const most = Math.max(...some.map((s) => s[2]));
          for (const s of some) strew('nearshrub', ...s, undefined, s[2] === most); // one shadow for them all
        } else if (d < 66) for (let m = 1 + Math.floor(r() * 4); m > 0; m--) { // chosen in winter too, when there are none, or all after them would stand elsewhere
          const at = [x + (r() - 0.5) * 2.6, Math.max(41, d - r() * 2), 0.55 + r() * 0.4, 0.02, 0.58 + r() * 0.24];
          if (!winter) strew('nearfern', ...at);
        }
      }
    } },
    // Birches on the near bank, tall enough to reach out of the top of the glass,
    // in loose groups with open water between.
    { len: 84, reach: 60, fill(x0, r, put) {
      if (r() < 0.3) return;
      const at = x0 + r() * 60, some = 1 + Math.floor(r() * 3);
      // Keep both quays visible together for a few seconds at midchannel.
      const inlet = arm(Math.floor(at / ARM));
      if (inlet.mouth && Math.abs(at - inlet.x) < 55) return;
      const farm = valleyAt(at);
      if (farm && plans[farm.variant].yards.some(yard => Math.abs(at - farm.x - yard.u * farm.stretch) < 38)) return;
      const cut = spur(Math.floor(at / ARM));
      if ((cut && Math.abs(at - cut.x) < 41) || gorgeAt(at, 130 - GORGE_HALF)) return; // nor before a gorge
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
        put(r() < 0.6 ? 'nearsprig' : 'nearbush', x, d, 9 + KEEPS * routeLift(x, lift(x)) - d * 0.1875 + 0.35 + r() * 0.75 - h, h, 0.66 + r() * 0.3);
      }
    } },
    // A gap in the rails at a cottage entrance. Elsewhere a short wall
    // holds the foot of the wood. Both sit on the 33 to 40 m bank slope.
    { len: YARD, reach: 80, own: true, fill(x0, r, put, i) {
      const cabin = cabinAt(i), at = cabin ? cabin.x : x0 + 65 + r() * 140;
      if (!cabin && (r() > 0.55 || wooded(at, 48) < 0.8 || nearRailway(at, 32))) return;
      const h = cabin ? 1.35 : 1.65, d = GATE, y = 3.3 - (d - 33) * 1.1 / 7;
      const count = 2 + Math.floor(3 * r());
      const gap = cabin && openGate(i, winter) ? 2.6 : 0;
      if (gap && !winter && chance(i, 0xb35)() < 0.35) put('nearbike', at + gap + 1.1, d, y, 1, 1, false, 0, 0);
      for (let j = -count; j < count; j++) {
        const x = at + (j + 0.5) * h * 5 + (j < 0 ? -gap : gap);
        const shade = 0.88 + r() * 0.12;
        put(cabin ? 'nearfence' : 'nearwall', x, d, y, h, shade, false, 0, 0);
        // Finish the run at the far end and again just before an open gate.
        if (cabin && (j === count - 1 || (gap && j === -1))) {
          put(j === -1 ? 'nearmailbox' : 'nearpost', x + 2.5 * h, d, y, h, shade, false, 0, 0);
        }
      }
    } },
    // Leave the bridge approaches open. Elsewhere the last few seconds
    // through a cutting give way to a long view up the fjord.
    { len: ARM, reach: 60, own: true, fill(x0, r, put, i) {
      const cut = spur(i);
      if (!cut) return;
      const { name, x, h } = cut, ridge = RIDGES[name], scale = h / CUT_HEIGHT;
      put(name, x, 33, 3.2, h, 0.94, false, 0, 0);
      for (let k = 5; k < ridge.length - 5; k += 1 + Math.floor(4 * r())) {
        const [dx, y, z] = ridge[k], tree = r() < 0.18;
        // Roots take hold in hollows, just behind the lip.
        if (y < 0.6 * CUT_HEIGHT || y > Math.min(ridge[k - 1][1], ridge[k + 1][1]) + 0.25) continue;
        put(tree ? pick(r, ['near-mid1', 'near-mid2']) : 'nearbrush', x + dx * scale, 33.42 - z * scale,
          3.2 + y * scale - 0.52, tree ? 2 + 3.8 * r() : 0.95 + 1.1 * r(), 0.89);
      }
      for (let j = 0; j < 14; j++) {
        const at = x + (r() - 0.5) * 3.15 * h;
        if (Math.abs(at - Math.round(at / 1000) * 1000) < 2) continue; // clear of the marker post
        put(pick(r, ['nearstone1', 'nearstone2']), at, 26 + 2 * r(), 3.7, 0.7 + r() * 1.1, 0.8, false, r() * 6, 0);
      }
    } },
    // Fixed distances along the line. Keep the view through a gate clear.
    { len: 1000, reach: 30, own: true, fill(x, r, put) {
      const yard = Math.round((x - 15) / YARD);
      if (Math.abs(x - 15 - yard * YARD) < 22 && stands(yard)) return;
      put('nearmarker', x, 26.5, 3.9, 3.5, 1, false, 0.24, 0);
    } },
    // Above the trees.
    { len: HEATH_STEP, reach: WOOD_TO, own: true, fill(x0, r, put) {
      strewn(noise, x0, r, winter, (name, x, d, h, deep, shade, turn = 0) => {
        const far = 0.6 * h * (LIES.test(name) ? 1 : 0.5), [a, b] = [-1, 1].map((s) => floorHeight(noise, x + s * far * Math.cos(turn), d - s * far * Math.sin(turn)));
        const y = Math.min(floorHeight(noise, x, d), (a + b) / 2);
        if (y > -1) put(name, x, d, y - deep * h, h, shade, h > 0.9, turn, LIES.test(name) ? clamp((b - a) / (2 * far), -0.5, 0.5) : null, true);
      });
    } },
    // The trees of a gorge (gorge.js), on its own walls. Keep new lanes at the end:
    // the others are drawn by their place in this list.
    { len: 40, reach: 900, gorge: true, seed: 0x90e5, fill(x0, r, put) { gorgeWoods(noise, x0, 40, r, put); } },
    // Farmyards can extend past their cell. Allow for the farthest trees and the view angle.
    { len: ARM, reach: 2600, farm: true, seed: 0xca7e, fill(x0, r, put, i) {
      const v = valley(i);
      if (v) farmLane(v, r, put);
    } },
  ];
  // Lays out the next hamlet before anything asks for it, on a frame with little else to do.
  all.ahead = (x) => { village(Math.floor((x + 800) / HAMLET) + 2); };
  // A single surfacing in the deep channel, beyond the shipping lanes.
  // Keep the full 15 seconds of movement and wake clear of the bank.
  all.whale = centre => {
    const i = Math.floor(centre / ARM), a = arm(i);
    if (gorgeAt(a.x)) return null;
    // Allow half a 20 m update step plus up to 33 m of channel bend.
    if (a.none || Math.abs(centre - a.x) > WHALE_REACH + 10 + 33) return null;
    const r = chance(i, 0xb10e);
    if (r() > 0.35 || harbour(i)) return null;
    const d = 295 + 32 * r(), x = armMiddle(a, d);
    if (Math.abs(centre - x) > WHALE_REACH + 10) return null;
    for (const dx of [-24, 0, 24]) for (const dz of [-20, 0, 20]) {
      if (ground(x + dx, d + dz) > -6) return null;
    }
    const yaw = (r() < 0.5 ? Math.PI : 0) + (r() < 0.5 ? -1 : 1) * (0.38 + 0.30 * r());
    return { name: 'whale', x, d, cos: Math.cos(yaw), sin: Math.sin(yaw), size: 1 };
  };
  return all;
}

const MAX_MOVERS = 64;
// Boats by height, metres, how much the water moves them, in radians, and how white
// they leave it. Then how they keep company: ships going our
// way, slowly enough to be passed, ones that meet us, and small craft going about their day. No boat
// is in two of these lines, and each line takes turns, so none meets its double.
const CRAFT = { ship: [15.5, 0.003, 1], ferry: [12.5, 0.003, 1], trawler: [10.4, 0.012, 1], sjark: [6.4, 0.025, 0.8], yacht: [14, 0.014, 0.55], rowboat: [1.95, 0.03, 0.22] };
const FLEET = {
  summer: [
    { len: 1100, speed: 1.3, d: 212, crafts: ['ship', 'ferry'], seed: 11 },
    { len: 900, speed: -2.6, d: 190, crafts: ['trawler', 'yacht'], seed: 23 },
    { len: 430, speed: 0.7, d: 168, crafts: ['rowboat', 'sjark'], seed: 37 },
  ],
  winter: [
    { len: 1100, speed: 1.3, d: 212, crafts: ['ship', 'ferry'], seed: 11 },
    { len: 900, speed: -2.6, d: 190, crafts: ['trawler'], seed: 23 },
    { len: 640, speed: 0.7, d: 168, crafts: ['sjark'], seed: 37 },
  ],
};
const APART = 300; // metres between two of a line that has only one boat: wider than the view

// Judge the whole pass at the point where the train draws level with the
// boat. That point is fixed as both move, so a boat can't blink in or out
// when a headland crosses the window. Project both ends of the hull and
// wake through both edges of the glass onto the nearest row of the wood.
const WAKE_OFFSET = 1.05, WAKE_LENGTH = 3;
function openPass(x, at, speed, d, wide, wakeWidth) {
  const travel = SPEED / (SPEED - speed), meet = x + at * travel;
  const sweep = (travel * (d + wakeWidth / 2) - WOOD_FROM) * HALF_FOV * 1.1;
  const bow = travel * (wide / 2 + 2), stern = travel * wide * (WAKE_OFFSET + WAKE_LENGTH / 2);
  const left = meet - sweep - (speed > 0 ? stern : bow);
  const right = meet + sweep + (speed > 0 ? bow : stern);
  // The two 60 m shoulders and both ripples in wooded(), plus a grid cell.
  for (const m of woodsNear(meet)) {
    if (left < m.x + m.half + 140 && right > m.x - m.half - 140) return false;
  }
  if (crosses(left, right) || valleyAt(meet, Math.max(right - meet, meet - left) + 60)) return false;
  // Nor where a gorge closes the channel: a ship would sail into its bank.
  const g = gorgeAt(meet, Math.max(right - meet, meet - left));
  return !g || left > g.x + GORGE_HALF || right < g.x - GORGE_HALF;
}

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
export const FALL_FLOATS = 8; // x, y, d, side | way across, metres down, half-width, strength (-1 for spray)
const MAX_FALLS = 2600; // corners
export const WOOD_FLOATS = 7; // x, y, d, how shaded by the trees (below 0, how far above them) | slope along and out, what grows
const COVER = 0.45; // the most of the view one 30 m stretch's trees may fill, as the sum of (height / distance) squared: what they cost to draw
const WOOD_COLS = 48; // 5 m each
const WOOD_ROWS = [WOOD_FROM, 40, 45, 51, 58, 66, 75, 85, 96, 108, 122, 136, WOOD_TO];

// Both orientations share the bridge seats at ±5 m. Snap sub-metre
// offsets to a binary fraction so rebasing Float32 columns stays exact.
const brookRows = [0, 1].map(variant => WOOD_ROWS.map(d => {
  const bend = brookCentre({ x: 0, variant }, d) * (1 - smooth(96, 122, d));
  return Array.from({ length: 2 * BROOK_SPAN / 5 + 1 }, (_, i) => {
    const x = i * 5 - BROOK_SPAN, weight = Math.min(1, (BROOK_SPAN - Math.abs(x)) / (BROOK_SPAN - 10));
    const shifted = x + weight * (bend - Math.sign(x) * Math.min(5, Math.abs(x) / 2));
    return Math.round(shifted * 256) / 256;
  });
}));

// The triangles stay connected the same way as the grid advances.
const WOOD_WIDTH = WOOD_COLS + 1;
const woodIndices = new Uint16Array((WOOD_ROWS.length - 1) * WOOD_COLS * 6);
for (let r = 0; r + 1 < WOOD_ROWS.length; r++) for (let c = 0; c < WOOD_COLS; c++) {
  const a = r * WOOD_WIDTH + c, far = a + WOOD_WIDTH;
  woodIndices.set([a, a + 1, far, far, a + 1, far + 1], (r * WOOD_COLS + c) * 6);
}

// Shared by the tree shader and snow released at the peak of a gust.
export const BREEZE = { along: 144, across: 240, period: 36 };
export const CARD_FLOATS = 12; // x, y, d, height | u, v, w, h | width, shade, kind (-1 water mist, 0 picture, 1 chimney smoke, 2 ground shadow, 3 gull, 4 wake; 5 and up on our own side, 10 branch snow, 11 spindrift), hue
export const STAND_FLOATS = 8; // x, y, d, height | cos and sin of its turn, shade, hue
// How wide a model is for its height, where that is not as a tree.
const GIRTH = { nearcut1: 3.6, nearcut2: 3.6, nearcut3: 3.6, nearmarker: 0.4, nearsheep: 1.45, nearwall: 5, nearfence: 5, nearpost: 0.1, nearmailbox: 0.35, nearbike: 1.9, nearrock1: 1.9, nearrock2: 2.5, nearrock3: 1.7, nearstone1: 1.9, nearstone2: 1.8, nearstump: 1.4, nearfern: 2, nearsnag: 0.3, nearshrub: 0.8, nearbrush: 0.8 };
const LIES = /^near(rock|stone|stump)/;
export const SOLID_TO = 620; // metres; past this a tree is too small to be seen turning, and stays a picture
const MAX_STANDS = 1500;
const BANDS = [48, 55, 63, 72, 84, 100, 160, Infinity];
export const STRIP_FLOATS = 12; // x0, x1, d, y | height, u at x0, tiles per metre, where its heights are read | tint, spare
const MAX_CARDS = 1400;
const MAX_STRIPS = 220;

// The scenery now in view, as two instance buffers written in place. `base` is
// the track position the x values are measured from: the shader only ever sees
// small numbers, however far the train has come.
//
// `solid` names the trees there is a 3D model for. Those are listed in
// `stands`, grouped by kind, with `runs` saying where each kind starts.
export function createScenery(route, noise, winter = false, solid = [], tips = {}) {
  const sprites = ATLAS[winter ? `${route}-winter` : route];
  const made = lanes(noise, sprites, winter);
  const cells = made.map(() => new Map());
  const cards = new Float32Array(MAX_CARDS * CARD_FLOATS);
  const strips = new Float32Array(MAX_STRIPS * STRIP_FLOATS);
  const { seed } = ROUTES[route];
  const stands = new Float32Array(MAX_STANDS * STAND_FLOATS);
  const byKind = new Map(solid.map((name) => [name, []]));
  const falls = new Float32Array(MAX_FALLS * FALL_FLOATS), runs = new Map();
  const woods = new Float32Array(WOOD_ROWS.length * WOOD_WIDTH * WOOD_FLOATS);
  let woodsBase = null;
  const view = { woods, woodIndices, woodCorners: 0, woodedBank: false, dry: false, inland: false, wet: [-77, 97], falls, fallCorners: 0, nearestFall: Infinity, cards, strips, stands, standCount: 0, runs: [], homes: [], gorge: null, sea: null, landlocked: false, wildlife: [], whale: null, islands: [], shoals: new Float32Array(8), shoreLights: false, cardCount: 0, stripCount: 0, base: 0 };
  const powder = [];
  const drifts = [];
  view.breeze = new Float32Array(2);
  let built = null; // the 20 m step the buffers were last written for
  let eagleAt, soaring;

  function buried(name, x, d, y) {
    if (!gorgeAt(x, 0.42 * Math.max(0, d - 330) + 160)) return false;
    if (!HOMES[name] && !ISLES[name] && !PORTS[name]) return gorgeHeight(noise, x, d) > y + 1;
    const wide = HOMES[name] ? 16 : 40;
    return [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => gorgeHeight(noise, x + a * wide, d + b * wide / 2) > Math.min(y, 0) - 1.5));
  }

  function contents(k, i) {
    const lane = made[k];
    const held = cells[k].get(i);
    if (held) return held;
    const list = [];
    function put(name, x, d, y, h, shade, grounded = false, flip = false, lean = null, byBrook = false) {
      const own = lane.own ? 5 : 0; // kinds from 5 up are the same, standing on our side
      // Culled after its place is drawn, as below. What the plateau lays out itself has
      // been thinned already, and comes with `byBrook`.
      if (!lane.farm && !byBrook && above(name, x, d, d < 160 ? high(x) : landAloft(noise, x, d) * (1 + Math.max(0, y) / 60))) return;
      // Leave the valley floor clear of the old islands and settlement.
      if (!own && !lane.farm && d > 40 && d < VALLEY_FAR && !lane.harbour && valleyAt(x, 35)) return;
      // A gorge lies over the old shore, and over all that stood on it.
      if (!own && !lane.gorge && d > GORGE_FROM && buried(name, x, d, y)) return;
      // Leave the footpath open all the way through the gate, including
      // the brush in front of it. Cull after placement to keep the seed.
      if (d < 37) {
        const site = nearRailway(x, 5);
        if (site && (site.kind !== 'level' || Math.abs(x - site.x) < 6)) return;
      }
      if (d >= 37 && d <= LANE.far) {
        const lane = railwayAt(x).lane;
        if (lane && Math.abs(x - laneCentre(lane, d)) < 3.5 + Math.min(2, 0.12 * h)) return;
      }
      if (d >= 16 && d <= 53 && d !== GATE && inWalk(x, d, h, winter)) return;
      if (d >= 30 && d < 94) {
        const field = fieldAt(Math.floor(x / YARD));
        if (field && (field.bridge || winter) && (d > 40 || h > 3)) {
          const clear = field.bridge ? Math.abs(x - field.x) < 16 || Math.abs(x - brookCentre(field, d)) < 4 : Math.abs(x - field.x) < 29;
          if (clear && !byBrook) return;
        }
      }
      if (PORTS[name]) {
        const port = PORTS[name];
        const { cos, sin } = lane.harbour(i);
        const way = flip ? -1 : 1;
        const alternate = !!port.ridge && chance(i, 0x793)() < (name === 'haven' ? 0.28 : 0.5);
        list.push({ x, d, wide: (port.reach ?? 150) * h, island: { name, x, d, size: h, way, cos, sin, alternate } });
        if (winter) {
          // Replay the same building placements as the baked harbour mesh,
          // including its alternate skyline and the island's handedness.
          const kit = { rock() {}, quay() {}, timber() {}, house(model, a, b, size, turn, floor) {
            const rooms = ROOMS[model];
            if (rooms?.[2] == null) return;
            const fire = chance(i, Math.round(a * 137 + b * 79));
            if (fire() > 0.42) return;
            const [, , across, back = 0, cap = HOUSES['norway-winter'].models[model].top] = rooms;
            const u = way * (a + size * (across * Math.cos(turn) - back * Math.sin(turn)));
            const v = b + size * (across * Math.sin(turn) + back * Math.cos(turn));
            list.push({ x: x + h * (u * cos - v * sin), d: d + h * (u * sin + v * cos),
              y: h * (floor - 0.03 + size * cap),
              h: 12 * h, wide: 21 * h, u: 1, v: 0, w: 0, th: 0, shade: 1, kind: 1, hue: fire() });
          } };
          port.build(kit);
          port.ridge?.(kit, alternate);
        }
        for (const [tree, a, b, level, tall] of port.trees) {
          put(tree, x + h * (a * way * cos - b * sin), d + h * (a * way * sin + b * cos), (level - 0.25) * h, tall * h, 0.90);
        }
        return;
      }
      if (name === 'cabin' || name === 'beacon') {
        const size = h / ISLES[name], r = chance(Math.floor(x), 0x5ea), way = flip ? -1 : 1;
        const turn = (r() - 0.5) * 0.48, cos = Math.cos(turn), sin = Math.sin(turn);
        const wide = 46 * size;
        // The larger cabin islands have room for a landing and dinghy.
        const landing = name === 'cabin' && size >= 1;
        // Check the footprint, including the back edge, against the far bank.
        for (const across of [-0.5, -0.25, 0, 0.25, 0.5]) {
          for (const out of [landing ? -18 : -15, 0, 15]) if (landHeight(noise, x + across * wide, d + out * size) > -0.6) return;
        }
        list.push({ x, d, wide, island: { name, x, d, size, way, cos, sin, landing } });
        if (name === 'cabin') {
          for (const [tree, a, b, tall] of [['spruce2', 10.4, 1.7, 8.5], ['pine1', 12.4, -0.9, 5.8], ['spruce1', -5.2, 3.3, 7]]) {
            put(tree, x + size * (a * way * cos - b * sin), d + size * (a * way * sin + b * cos), 1.75 * size, tall * size, 0.90);
          }
        }
        return;
      }
      if (HOMES[name]) { // a building: `h` is how large, `flip` how far it is turned
        const { top, wide, front } = HOMES[name], face = d - Math.min(front, 4.4) * h;
        const cos = Math.cos(flip), sin = Math.sin(flip);
        if (own) list.push({ x: x + wide * 0.3, d: face, y: woodHeight(noise, x, face), h: wide * 1.5, u: (woodHeight(noise, x + 2, face) - woodHeight(noise, x, face)) / 2, v: (woodHeight(noise, x, face + 2) - woodHeight(noise, x, face)) / 2, w: 0, th: 0, wide: wide * 2.7, shade: 1, kind: 7, hue: 0 });
        else if (grounded) {
          const offset = wide * h * 0.12, out = d - face + 0.5;
          const sx = lane.harbour ? x + cos * offset + sin * out : x + offset;
          const sd = lane.harbour ? d + sin * offset - cos * out : face - 0.5;
          list.push({ x: sx, d: sd, y: y - 1.1, h: 2, u: 0, v: 0, w: 0, th: 0, wide: wide * h * 2.7, shade: 1, kind: 2, hue: 0 });
        }
        // Never draw from the lane's generator here: changing a light
        // must not move the next building or change the reflected view.
        const r = chance(Math.floor(x * 10), 0xb37), rooms = ROOMS[name];
        const dark = r(), brightness = 0.80 + 0.20 * r();
        const left = rooms && dark < 0.15 ? 0 : brightness;
        const right = !rooms ? left : dark > 0.85 ? 0 : 0.80 + 0.20 * r();
        const lights = { left, right, tint: r(), dusk: 0.07 + 0.49 * r(), rooms };
        if (winter && rooms?.[2] != null && !own && r() < 0.36) {
          const [, , across, back = 0, cap = HOUSES['norway-winter'].models[name].top] = rooms;
          list.push({ x: x + h * (cos * across - sin * back), d: d + h * (sin * across + cos * back),
            y: y + cap * h, h: 8 * h, wide: 10 * h,
            u: 0, v: 0, w: 0, th: 0, shade: 1, kind: 1, hue: r() });
        }
        let path;
        if (own) {
          const [door, , step] = ENTRIES[name];
          // A closed pasture has a short worn strip that fades into the grass.
          const start = pathStart(Math.round((x - 15) / YARD), winter);
          path = { start, dx: cos * door - sin * step, end: d + sin * door + cos * step };
        }
        const home = { name, x, y, d, size: h, cos, sin, shade, own: !!own, town: !!lane.harbour, farm: !!lane.farm, bank: grounded && !own, lights, path };
        list.push({ x, d, y, h: top * h, wide: (lane.harbour ? 23 : 2 * wide) * h, home });
        return home;
      }
      const tree = d < SOLID_TO && byKind.has(name) ? name : null;
      if (!tree && !sprites[name]) return; // model-only details have no flat stand-in
      const [u, v, w, th] = !sprites[name] ? [0, 0, 0, 0] : sprites[name];
      const wide = tree ? h * (GIRTH[name] ?? 0.8) : h * (w / th);
      // Something standing in the open throws a soft shadow away from the sun.
      if (own && grounded) { // laid on the ground as it slopes: `u` and `v` are how it rises, along and out
        const y0 = woodHeight(noise, x, d);
        list.push({ x: x + wide * 0.10, d: d - 0.4, y: y0, h: wide * 0.9, u: (woodHeight(noise, x + 2, d) - y0) / 2, v: (woodHeight(noise, x, d + 2) - y0) / 2, w: 0, th: 0, wide: wide * (name.includes('birch') ? (winter ? 0.45 : 0.8) : 1.35), shade: 1, kind: 7, hue: 0 });
      } else if (grounded) {
        // Both ends of the shadow must still have bank beneath them. It
        // never appears in the reflection, so only the visible mesh matters.
        const centre = x + wide * 0.28, width = (tree ? h * 0.55 : wide) * 1.5;
        const floor = Math.max(0.1, y - 1);
        if (meshHeight(noise, centre - width / 2, d, LAND_GRID) >= floor &&
            meshHeight(noise, centre + width / 2, d, LAND_GRID) >= floor) {
          list.push({ x: centre, d, y: y - 0.5, h: 1.9, u: 0, v: 0, w: 0, th: 0, wide: width, shade: 1, kind: 2, hue: 0 });
        }
      }
      // A little warmer or cooler than its neighbours.
      list.push({ x, d, y, h, u: flip ? u + w : u, v, w: flip ? -w : w, th, wide, shade, kind: own, hue: lean ?? Math.abs((x * 7.31 + d * 3.17) % 2) - 1, tree, isle: !!ISLES[name], turn: typeof flip === 'number' ? flip : Math.abs(x * 12.9898 + d * 4.1) % (2 * Math.PI) });
    }
    lane.fill(i * lane.len, rng((Math.imul(i, 2654435761) ^ (lane.seed ?? seed + k * 7919)) >>> 0), put, i);
    // Low plumes over the open channel, behind the harbours. Cache them
    // with the islands so they drift in place across scenery rebuilds.
    if (winter && lane.harbour) {
      const inlet = arm(i), r = chance(i, 0x5ea5), site = lane.harbour(i);
      // The town reaches farther out than a village. No plume cuts its hill.
      const from = site?.streets ? Math.max(...site.streets.map(h => h.d)) + 40 : site?.name === 'town' ? site.d + 80 * site.size : 0;
      if (!inlet.none && !gorgeAt(inlet.x)) for (let j = 0; j < 5; j++) {
        const d = 540 + 142 * j + 96 * r();
        const x = armMiddle(inlet, d) + (r() - 0.5) * 1.35 * inlet.wide;
        const wide = Math.min(120 + 150 * r(), 1.1 * inlet.wide);
        if (d < from || [-0.45, 0, 0.45].some(t => landHeight(noise, x + t * wide, d) > -1)) continue;
        list.push({ x, d, y: 0, h: 13 + 16 * r(), wide, u: r(), v: r(), w: wide / 1050, th: 0.065,
          shade: 0.36 + 0.26 * r(), kind: -1, hue: 0 });
      }
    }
    cells[k].set(i, list);
    return list;
  }

  const strip = (x0, x1, d, y, h, tile, tint, phase, taper = 0) => {
    if (x1 <= x0 || view.stripCount >= MAX_STRIPS) return;
    const u = (x0 / tile + phase) % 1;
    strips.set([x0 - view.base, x1 - view.base, d, y, h, u, 1 / tile, (x0 / 1600 + phase) % 1, ...tint, taper], view.stripCount++ * STRIP_FLOATS);
  };

  function writeStrips() {
    view.stripCount = 0;
    // Each row has its own length to its picture, and some have it turned round, or
    // the same seed heads would stand one behind another.
    for (const [d, y, h, p, tile] of [[24.2, 3.9, 1.1, 0.15, 9], [25.6, 3.9, 1.15, 0.5, -10.3], [27.2, 3.85, 1.2, 0.87, 8.1], [29, 3.72, 1.3, 0.27, 9.7], [31, 3.5, 1.4, 0.71, -8.7], [33.5, 3.2, 1.5, 0.43, 10.9], [36.5, 2.8, 1.6, 0.62, -9.4], [40, 2.2, 1.6, 0.1, 8.4]]) {
      const k = 0.70 + (40 - d) * 0.017;
      const { site, base } = view, up = high(base + 10);
      // Above the trees it is sedge, short and rusty.
      const tint = [k * (0.92 + 0.20 * up), k * (0.94 - 0.06 * up), k * (0.86 - 0.18 * up)], height = (winter ? h * 0.62 : h) * (1 - 0.42 * up);
      // Intersect each grass row with the curved ballast shoulder. Past
      // the points, and behind the wagons, leave the verge uncut.
      let gap = 0, centre = site?.x;
      const shoulder = 2.6;
      if (site?.kind === 'siding' && d < 29 + shoulder) {
        const z = SIDING_RADIUS + d - 29;
        const reach = r => SIDING_START + Math.sqrt(r * r - z * z);
        const start = z < SIDING_RADIUS - shoulder ? reach(SIDING_RADIUS - shoulder) : -18;
        const end = reach(SIDING_RADIUS + shoulder);
        centre += (site.variant ? -1 : 1) * (start + end) / 2;
        gap = (end - start) / 2;
      } else if (site?.kind === 'level') gap = 3.5;
      else if (site?.kind === 'station' && d < 36) gap = site.half;
      else if (site?.kind === 'maintenance' && d >= 25 && d < 33) gap = 8.2;
      if (gap) {
        const taper = site.kind === 'siding' ? 1.6 + 0.9 * p : 0;
        strip(base - 60, centre - gap, d, y, height, tile, tint, p, taper);
        strip(centre + gap, base + 80, d, y, height, tile, tint, p, taper);
      } else strip(base - 60, base + 80, d, y, height, tile, tint, p);
    }
  }

  // The forest floor is fixed in world space. Walking forward one step
  // brings just four new columns into view. Rebase the others exactly.
  function writeWoods(x) {
    const samples = [-140, -70, 0, 70, 140];
    view.woodedBank = samples.some(o => wooded(x + o, WOOD_FROM) > 0);
    const present = view.woodedBank || samples.some(o => high(x + o) > 0);
    const kept = woodsBase !== null && view.base === woodsBase + 20 ? WOOD_WIDTH - 4 : 0;
    woodsBase = present ? view.base : null;
    view.woodCorners = present ? woodIndices.length : 0;
    if (present) {
      if (kept) for (let r = 0; r < WOOD_ROWS.length; r++) {
        const start = r * WOOD_WIDTH * WOOD_FLOATS;
        woods.copyWithin(start, start + 4 * WOOD_FLOATS, start + WOOD_WIDTH * WOOD_FLOATS);
        for (let i = start; i < start + kept * WOOD_FLOATS; i += WOOD_FLOATS) woods[i] -= 20;
      }
      for (let c = kept; c < WOOD_WIDTH; c++) {
        const column = view.base + c * 5 - 110, field = brookGrid(column);
        const j = field ? (column - field.x + BROOK_SPAN) / 5 : 0;
        const home = cabinAt(Math.round((column - 15) / YARD));
        const up = high(column), open = home ? smooth(12, 24, Math.abs(column - home.x)) : 1;
        for (let r = 0; r < WOOD_ROWS.length; r++) {
          const px = field ? field.x + brookRows[field.variant][r][j] : column;
          const d = WOOD_ROWS[r], y = woodHeight(noise, px, d);
          woods.set([px - view.base, y, d, up ? -up : smooth(-0.24, 0.06, grove(noise, px, d)) * open,
            (woodHeight(noise, px + 3, d) - y) / 3, (woodHeight(noise, px, d + 3) - y) / 3,
            sampleNoise(noise, px / 2600, d / 1500 + 0.3) + 0.24 * up], (r * WOOD_WIDTH + c) * WOOD_FLOATS);
        }
      }
    }
    // Between which points of their brow, from `base`, the water still shows, with
    // some to spare: only there is anything reflected, and nothing if they hide it all.
    const open = Array.from({ length: 16 }, (_, k) => k * 10 - 65).filter((at) => woodHeight(noise, view.base + at, BROW) <= 9.6
      // Nor where a plateau lies all the way out along that line of sight.
      && ![0, 1, 3, 4.6].every((k) => high(view.base + at * k) === 1));
    view.dry = !open.length;
    view.inland = view.dry && high(view.base) > 0;
    view.wet = view.dry ? [0, 0] : [open[0] - 12, open.at(-1) + 12];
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
      if (!path || path.some(([x, y, d]) => gorgeHeight(noise, x, d) > y - 2)) continue;
      const step = path.map(() => 0.65 + 0.7 * r()); // over ledges it spreads, in clefts it closes up
      // Start each winter stream at a different point in the ice texture.
      const offset = winter ? r() * 2100 : 0;
      const corners = path.map(([x, y, d], k) => {
        const a = path[Math.max(0, k - 1)], b = path[Math.min(path.length - 1, k + 1)], q = k / (path.length - 1);
        const across = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
        // It jogs from ledge to ledge rather than sliding.
        const jog = (step[(k >> 1) + 1] ?? 1) - 1, off = jog * 16 * Math.min(1, q * 5, (1 - q) * 5);
        return [x + Math.cos(across) * off, y + Math.sin(across) * off * 0.3, d, across, offset + k * 12, body * (step[k >> 1] + step[(k >> 1) + (k & 1)]) / 2 * (0.55 + 0.85 * q + (q > 0.90 ? 14 * (q - 0.90) : 0)) * (1 + d / 2600),
          Math.min(1, q * 8) * (0.30 + 0.70 * smooth(0.55, 1.25, (a[1] - b[1]) / Math.hypot(a[0] - b[0], a[2] - b[2]))) * (q > 0.90 ? 1 - 6 * (q - 0.90) : 1)];
      });
      // One soft fan at the foot of the stream. Intersect the last
      // segment with the water, since it can finish several metres below.
      const end = corners.at(-1), prev = corners.at(-2);
      const t = clamp(prev[1] / (prev[1] - end[1]), 0, 1);
      const centre = prev[0] + t * (end[0] - prev[0]), depth = prev[2] + t * (end[2] - prev[2]);
      const spread = end[5] * 3.45;
      const spray = [[centre, 0, depth, 0, 0, spread, -1], [centre, spread * 0.62, depth, 0, 1, spread, -1]];
      list.push({ x: path[0][0], d: Math.min(...path.map((p) => p[2])), corners, spray });
    }
    return list;
  }
  function writeFalls(x) {
    let n = 0;
    view.nearestFall = Infinity;
    const half = 3600 * HALF_FOV + 100, from = Math.floor((x - half) / REACH), to = Math.floor((x + half) / REACH);
    for (const i of runs.keys()) if (i < from || i > to) runs.delete(i);
    for (let i = from; i <= to; i++) for (const { x: at, d, corners, spray } of streams(i)) {
      if (Math.abs(at - x) > (d + 300) * HALF_FOV * 1.1 + 120 || n + corners.length * 6 > MAX_FALLS) continue;
      view.nearestFall = Math.min(view.nearestFall, d);
      const put = ([px, y, pd, a, down, wide, k], side) => falls.set([px - view.base, y, pd, side, a, down, wide, k], n++ * FALL_FLOATS);
      const strip = (a, b) => {
        put(a, -1); put(a, 1); put(b, -1); put(b, -1); put(a, 1); put(b, 1);
      };
      for (let k = 0; k + 1 < corners.length; k++) strip(corners[k], corners[k + 1]);
      if (!winter) strip(...spray);
    }
    if (view.gorge) for (const cloud of gorgeSpray(view.gorge)) {
      if (Math.abs(cloud.x - view.base - 10) > cloud.d * HALF_FOV * 1.1 + cloud.wide + 12) continue;
      if (n + 6 > MAX_FALLS) break;
      const put = (y, side) => falls.set([cloud.x - view.base, cloud.y + y * cloud.high, cloud.d, side, 0, y, cloud.wide, -cloud.much], n++ * FALL_FLOATS);
      put(0, -1); put(0, 1); put(1, -1); put(1, -1); put(0, 1); put(1, 1);
      view.nearestFall = Math.min(view.nearestFall, cloud.d);
    }
    view.fallCorners = n;
  }

  // Bring the buffers up to track position `x`. Answers true when they changed.
  function update(x, flying = true) {
    const step = Math.floor(x / 20);
    if (step === built) { made.ahead(x); return false; }
    built = step;
    view.base = step * 20;
    view.site = nearRailway(view.base + 10, 36);
    view.valley = valleyAt(view.base + 10, VALLEY_PAD);
    view.gorge = gorgeInView(view.base + 10);
    view.sea = view.gorge && gorgeWater(noise, view.gorge, view.base + 10, lift(view.base + 10) + ROUTES.norway.eye);
    view.landlocked = !!view.gorge && !view.sea;
    // The far bend stays in view longer than the barrier, even while a
    // neighbouring site is buffered. Include ten metres for the rebuild.
    const lane = railwayAt(view.base + 10).lane;
    view.lane = lane && Math.abs(lane.x - view.base - 10) < LANE.far * HALF_FOV * 1.1 + LANE.offset + 15 ? lane : null;
    const field = fieldAt(Math.floor((view.base + 10) / YARD));
    view.field = field && (field.bridge || winter) && Math.abs(field.x - view.base - 10) < 104 ? field : null;
    // Pick open patches on the near slope, clear of the cut bank and
    // cottage yards. Include the whole flight even across a 20 m rebuild.
    drifts.length = 0;
    if (winter) for (let i = step - 3; i <= step + 3; i++) {
      const r = chance(i, 0x51d), px = i * 20 + 8 + 10 * r(), d = 52 + 16 * r();
      if (wooded(px, d) < 0.99 || grove(noise, px, d) > -0.12) continue;
      const stream = fieldAt(Math.floor(px / YARD));
      if (stream?.bridge && Math.abs(stream.x - px) < 26) continue;
      const home = cabinAt(Math.round((px - 15) / YARD));
      if (home && Math.abs(home.x - px) < 30) continue;
      drifts.push({ x: px, d, seed: r(), phase: px / BREEZE.along + d / BREEZE.across });
    }
    view.wildlife = wildlifeAt(noise, view.base + 10);
    let whale = made.whale(view.base + 10);
    // Decide in advance, while the whole orbit is outside the glass.
    // A change in light or snowfall mustn't make a bird blink in or out.
    const eagle = view.wildlife.find(a => a.name === 'eagle');
    if (eagle?.x !== eagleAt) {
      eagleAt = eagle?.x;
      soaring = flying;
    }
    if (eagle && !soaring) view.wildlife = view.wildlife.filter(a => a !== eagle);
    const seen = [], homes = [];
    for (const a of view.wildlife) {
      if (!a.own) continue;
      seen.push({ x: a.x, d: a.d, y: a.y, wide: 3 * a.size, h: 1.55 * a.size,
        u: floorHeight(noise, a.x + 1, a.d) - a.y, v: floorHeight(noise, a.x, a.d + 1) - a.y,
        w: 0, th: 0, shade: 1, kind: 7, hue: 0 });
    }
    view.islands.length = 0;
    // One near island per 760 m cell. At this distance only two cells
    // can meet the window, even counting the submerged part of the rock.
    view.shoals.fill(0);
    let shelf = 0;
    for (const list of byKind.values()) list.length = 0;
    made.forEach((lane, k) => {
      const half = lane.reach * HALF_FOV * 1.08 + 60;
      const from = Math.floor((x - half) / lane.len), to = Math.floor((x + half + 20) / lane.len);
      for (const i of cells[k].keys()) if (i < from || i > to) cells[k].delete(i);
      for (let i = from; i <= to; i++) {
        for (const c of contents(k, i)) {
          // Avoid surfacing directly behind a near island. Check before
          // view culling, so the answer holds for the entire dive.
          if (whale && (c.island || c.isle) && c.d < 270 && Math.abs(c.x - whale.x) < 70) whale = null;
          if ((c.island || c.isle) && c.d < 270 && Math.abs(c.x - view.base - 10) < 210 && shelf < view.shoals.length) {
            const isle = c.island;
            const offset = isle?.name === 'beacon' ? BEACON_OFFSET * isle.size * isle.way : 0;
            const dx = offset ? offset * isle.cos : 0, dz = offset ? offset * isle.sin : 0;
            view.shoals.set([c.x - view.base + dx, c.d + dz, c.wide * 0.46, isle?.sin ?? 0], shelf);
            shelf += 4;
          }
          if (Math.abs(c.x - view.base - 10) >= c.d * HALF_FOV * 1.02 + c.wide + 12) continue;
          if (c.island) view.islands.push(c.island);
          else (c.home ? homes : c.tree ? byKind.get(c.tree) : seen).push(c);
        }
      }
    });
    view.whale = whale;
    if (whale) view.wildlife.push(whale);
    if (winter && view.site?.kind === 'maintenance') {
      const flue = hutFlue(view.site.variant);
      seen.push({ x: view.site.x + flue.x, d: 29 + flue.z, y: 3.85 + flue.y + 1.06,
        h: 4.1, wide: 4.4, u: 0.86, v: 0, w: 0, th: 0, shade: 0.68, kind: 6, hue: view.site.x % 1 });
    }
    seen.sort((a, b) => b.d - a.d);
    view.homes = homes.sort((a, b) => a.d - b.d).map((c) => c.home); // `x` here is along the line, not from `base`
    view.shoreLights = view.islands.length > 0 || view.homes.some((h) => !h.own);
    view.cardCount = Math.min(seen.length, MAX_CARDS);
    for (let i = 0; i < view.cardCount; i++) {
      const c = seen[seen.length - view.cardCount + i], o = i * CARD_FLOATS;
      cards[o] = c.x - view.base; cards[o + 1] = c.y; cards[o + 2] = c.d; cards[o + 3] = c.h;
      cards[o + 4] = c.u; cards[o + 5] = c.v; cards[o + 6] = c.w; cards[o + 7] = c.th;
      cards[o + 8] = c.wide; cards[o + 9] = c.shade; cards[o + 10] = c.kind; cards[o + 11] = c.hue;
    }
    let n = 0;
    view.runs = [];
    powder.length = 0;
    for (const [name, list] of byKind) {
      const branches = winter && tips[name];
      let from = n, band = 0;
      list.sort((a, b) => a.d - b.d); // nearest first: what it hides is never shaded
      for (const c of list) {
        if (n >= MAX_STANDS) break;
        // Those close by cover the most, so they take turns by distance, kind after
        // kind: all but what lies on the ground, which hides next to nothing.
        if (c.d > BANDS[band] && !GIRTH[name]) {
          if (n > from) view.runs.push({ name, from, count: n - from, d: stands[from * STAND_FLOATS + 2] });
          from = n;
          while (c.d > BANDS[band]) band++;
        }
        const cos = Math.cos(c.turn), sin = Math.sin(c.turn);
        stands.set([c.x - view.base, c.y, c.d, c.h, cos, sin, c.shade, c.hue], n++ * STAND_FLOATS);
        if (branches && c.h > 7 && c.d < 85 && c.hue > 0.1) {
          // Pick a snow-laden tip facing the window after the tree turns.
          const reach = ([x, , z]) => sin * x + cos * z;
          const tip = branches.reduce((a, b) => reach(a) > reach(b) ? a : b);
          powder.push({ x: c.x + c.h * (cos * tip[0] - sin * tip[2]), y: c.y + c.h * tip[1],
            d: c.d - c.h * reach(tip), phase: c.x / BREEZE.along + c.d / BREEZE.across, seed: c.hue });
        }
      }
      if (n > from) view.runs.push({ name, from, count: n - from, d: stands[from * STAND_FLOATS + 2] });
    }
    view.standCount = n;
    view.runs.sort((a, b) => a.d - b.d);
    writeStrips();
    writeFalls(x);
    writeWoods(x);
    return true;
  }

  // Boats, gulls and loose snow. Work out their positions from the clock
  // alone, so nothing has to be remembered between frames.
  const movers = new Float32Array(MAX_MOVERS * CARD_FLOATS);
  view.movers = movers; view.moverCount = 0; view.boats = [];
  function move(x, clock, gulls, boatOrigin) {
    // Keep openPass's meeting point fixed when the train eases off.
    // Only translation follows distance. Waves and birds keep real time.
    const sailing = boatOrigin === undefined ? clock : (x - boatOrigin) / SPEED;
    let n = 0;
    view.boats.length = 0;
    const add = (...v) => { if (n < MAX_MOVERS) movers.set(v, n++ * CARD_FLOATS); };
    for (const { len, speed, d, crafts, seed: s } of winter ? FLEET.winter : FLEET.summer) {
      const half = d * HALF_FOV * 1.1 + 40, from = x - speed * sailing;
      // Include a long wake even after the ship itself is out of sight.
      const reach = half + 100;
      for (let i = Math.floor((from - reach) / len); i <= Math.floor((from + reach) / len); i++) {
        const r = rng((Math.imul(i, 0x9e3779b1) ^ s) >>> 0);
        if (r() < 0.2) continue;
        const name = crafts[mod(i, crafts.length)], [tall, rock, foam] = CRAFT[name], size = tall / BOATS.models[name].top, wide = 2 * BOATS.models[name].wide * size;
        const slot = r(), room = len - (crafts.length > 1 ? 60 : APART);
        const way = speed > 0 ? -1 : 1, veer = (r() - 0.5) * 0.28; // they are modelled heading left, and none keeps quite to the line
        const front = BOATS.models[name].front * size;
        const wakeWidth = front * (4 + Math.abs(speed));
        // Try the other half of the same stretch before forgoing a crossing.
        // Both choices are fixed for this ride, even when neither is visible.
        let at = i * len + slot * room - from;
        if (!openPass(x, at, speed, d, wide, wakeWidth)) {
          at += (slot < 0.5 ? 0.5 : -0.5) * room;
          if (!openPass(x, at, speed, d, wide, wakeWidth)) continue;
        }
        const wake = at + way * wide * WAKE_OFFSET;
        const hullVisible = Math.abs(at) < half, wakeVisible = Math.abs(wake) < (d + wakeWidth / 2) * HALF_FOV * 1.1 + wide * WAKE_LENGTH / 2;
        const hauling = name === 'sjark' && r() < 0.54;
        if (hullVisible) view.boats.push({ name, hauling, x: at, y: 0.05 * Math.sin(clock * 1.1 + i * 2), d, size, wide, way, cos: Math.cos(veer), sin: Math.sin(veer), pitch: 0.4 * rock * Math.sin(clock * 0.9 + i * 3), roll: rock * Math.sin(clock * 1.3 + i * 5) });
        // Shift the bow crest with the turned hull. The tail straightens
        // into the ship's actual line of travel.
        if (wakeVisible) add(wake, 0.02, d, wakeWidth, -way * Math.sin(veer) * wide / wakeWidth, mod(i, 31) / 31, 0, 0, wide * WAKE_LENGTH, -way, 4, hauling ? foam * 0.30 : foam);
      }
    }
    gulls *= 1 - smooth(0, 0.3, high(x)); // no sea, no gulls
    // Let flocks fade before they could fly through the walls of a gorge.
    if (view.valley) gulls *= smooth(750, 840, Math.abs(x - view.valley.x) / view.valley.stretch);
    if (view.gorge) gulls *= smooth(GORGE_HALF, GORGE_HALF + 65, Math.abs(x - view.gorge.x));
    if (gulls > 0.01) { // 0 to 1: how plainly they show
      // Some flocks start on the lip of a skerry. Leave in a stagger,
      // beating hard at first, then glide out over the water. Finish
      // before the island can drop out of the scenery buffer.
      for (const island of view.islands) {
        const r = chance(Math.floor(island.x), 0xd5a);
        if (island.d > 300 || r() > 0.38) continue;
        const since = (x - island.x) / SPEED + 6 + 3 * r();
        if (since < -1 || since >= 17) continue;
        const flock = 4 + Math.floor(4 * r()), beacon = island.name === 'beacon';
        for (let k = 0; k < flock; k++) {
          const t = Math.max(0, since - k * 0.35 - r() * 0.55);
          const beat = 0.35 + 0.65 * (1 - smooth(2, 6, t));
          const phase = r() * 6.28, glide = t - 1 + Math.exp(-t);
          // Start on the lighthouse terrace, following its turn and keeping
          // clear of the cottage. The cabin flock starts lower on the rocks.
          const perch = (k - flock / 2) * 1.6;
          const along = perch + BEACON_OFFSET * island.way * island.size;
          const x0 = beacon ? along * island.cos + 6.6 * island.size * island.sin : perch;
          const z0 = beacon ? along * island.sin - 6.6 * island.size * island.cos : -6.4 * island.size;
          const across = x0 + glide * (3.2 + 2.8 * r()) * island.way;
          const high = (beacon ? 2 : 1.7) * island.size + t * (1.65 + 0.8 * r()) + 0.8 * Math.sin(0.8 * t);
          const depth = island.d + z0 - glide * (4 + 1.5 * r());
          const spread = smooth(0, 0.4, t);
          const wings = Math.sin(phase + t * (9 + 2 * r())) * beat * spread;
          add(island.x - x + across, high - 0.38, depth, 1.08, 0, 0, 0, 0, 0.38 + 1.15 * spread,
            gulls * smooth(-1, 0, since) * (1 - smooth(14, 17, since)), 3, wings);
        }
      }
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
    // A gust travels towards -x at four metres per second. Keep phases
    // small on long rides and continuous across the 20 m buffer changes.
    view.breeze[0] = mod(view.base / BREEZE.along + clock / BREEZE.period, 1);
    view.breeze[1] = mod(view.base / 89 + clock / 23, 1);
    for (const b of powder) {
      const age = mod(b.phase + clock / BREEZE.period, 1) * BREEZE.period;
      if (age >= 1.5) continue;
      // A short, widening plume, falling fastest near the end. Its
      // opacity fades as it approaches the forest floor.
      const h = 0.52 + age * 1.52;
      add(b.x - x - age * (0.54 + 0.48 * b.seed), b.y - 0.5 * h - 1.36 * age * age, b.d - 0.12, h,
        b.seed, 0, 1, 1, 0.56 + age * 1.38, 0.64 * smooth(0, 0.12, age) * (1 - smooth(0.24, 1.5, age)), 10, age);
    }
    // Two low wisps roll off the same drift as the gust reaches it.
    // Sample the drawn slope under each one, even as the snow travels.
    for (const b of drifts) {
      const age = mod(b.phase + clock / BREEZE.period, 1) * BREEZE.period;
      if (age > 3.6) continue;
      for (let j = 0; j < 2; j++) {
        const t = age - j * 0.62;
        if (t <= 0 || t >= 2.9) continue;
        const px = b.x - t * (3.1 + b.seed), d = b.d + j * 1.6;
        const y = floorHeight(noise, px, d);
        if (y < 1) continue;
        const h = 0.76 + 0.45 * t;
        add(px - x, y - 0.26 * h, d, h, b.seed, j * 0.4, 1, 1, 4.8 + 3.6 * t,
          0.52 * smooth(0, 0.54, t) * (1 - smooth(1.1, 2.9, t)) * smooth(1, 3, y), 11, t);
      }
    }
    view.moverCount = n;
  }

  return { view, update, move, cellsHeld: () => cells.reduce((n, m) => n + m.size, runs.size) };
}
