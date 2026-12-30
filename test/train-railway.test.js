import { expect, it } from 'vitest';
import { CABINS } from '../site/js/train/cabins.js';
import { PLATE_ASPECT } from '../site/js/train/atlas.js';
import { buildNoise } from '../site/js/train/noise.js';
import { SPEED, travel } from '../site/js/train/ride.js';
import { ARM, arm, cabinAt, createScenery, fieldAt, HALF_FOV, KEEPS, lift, passage, railwayAt, ROUTES, wooded, woodHeight } from '../site/js/train/scenery.js';
import { buildRailway, RAIL_FLOATS } from '../site/js/train/railway.js';

it('keeps the station approach continuous and the line clear of conflicting scenery', () => {
  const seen = new Set();
  const first = railwayAt(0);
  for (let i = -48; i < 48; i++) {
    const { sites, station } = railwayAt(i * ARM);
    expect(station).toBe(sites.find(s => s.kind === 'station')?.x ?? Infinity);
    if (Number.isFinite(station)) expect(Math.abs(station - i * ARM) + 240).toBeLessThan(ARM / 2);
    for (const site of sites) {
      const { kind, x, half, variant } = site;
      seen.add(kind + variant);
      expect(railwayAt(x)).toBe(railwayAt(i * ARM));
      expect(Math.abs(x - Math.round(x / 1000) * 1000)).toBeGreaterThan(half + 40);
      for (const other of sites) if (site !== other) {
        expect(Math.abs(other.x - x)).toBeGreaterThan(half + other.half + 70);
      }
      const k = Math.floor(x / ARM), a = arm(k), { cut, roof } = passage(k);
      if (!a.none) expect(Math.abs(x - a.x)).toBeGreaterThanOrEqual(340);
      const cabin = cabinAt(Math.round((x - 15) / 270));
      for (const object of [cut, roof, cabin]) {
        if (object) expect(Math.abs(x - object.x)).toBeGreaterThan(half + 50);
      }
      if (kind === 'station') {
        const { eye, horizon } = ROUTES.norway;
        const deck = (eye + 0.4 + KEEPS * lift(x) - 4.4) / 29;
        for (const { glass: [left, top, right, bottom] } of Object.values(CABINS)) {
          const sill = (1 - horizon) * 2 * HALF_FOV * (bottom - top) / (right - left) / PLATE_ASPECT;
          expect(deck).toBeLessThan(sill);
        }
      }
      if (kind === 'snowFence') expect(wooded(x, 48)).toBeLessThanOrEqual(0.45);
    }
  }
  expect(seen.size).toBe(8);
  expect(railwayAt(0)).toEqual(first); // same section after eviction
});

it('keeps bridge approaches level and snowy fields clear of reindeer and stations', () => {
  const noise = buildNoise(), summer = createScenery('norway', noise), winter = createScenery('norway', noise, true);
  const layouts = new Set();
  for (let i = 0; i < 220; i++) {
    const field = fieldAt(i);
    if (!field) continue;
    const { x, bridge, variant } = field;
    layouts.add([bridge, variant].join());
    for (const site of railwayAt(x).sites) expect(Math.abs(x - site.x)).toBeGreaterThan(site.half + 68);
    for (const at of [x - 62, x, x + 62]) {
      winter.update(at);
      summer.update(at);
      expect(winter.view.field).toEqual(field);
      expect(summer.view.field).toEqual(bridge ? field : null);
      expect(winter.view.wildlife.some(a => a.own)).toBe(false);
    }
    if (!bridge) continue;
    for (const side of [-1, 1]) expect(woodHeight(noise, x + side * 5, 58)).toBeCloseTo(5.1);
    expect(woodHeight(noise, x, 58)).toBeLessThan(4);
    for (const d of [36, 40, 45, 51, 58, 66, 75]) {
      expect(woodHeight(noise, x, d + 1)).toBeGreaterThan(woodHeight(noise, x, d));
    }
  }
  expect(layouts.size).toBe(4);
});

it('packs the railway and bridge meshes into contiguous draw ranges in either season', () => {
  for (const winter of [false, true]) {
    const { at, runs } = buildRailway(winter);
    expect(at.every(Number.isFinite)).toBe(true);
    let end = 0;
    for (const pair of Object.values(runs)) for (const { first, count } of pair) {
      expect(first).toBe(end);
      expect(count).toBeGreaterThan(0);
      expect(count % 3).toBe(0);
      end += count;
    }
    expect(end * RAIL_FLOATS).toBe(at.length);
  }
});

it('keeps tile UVs, snow normals and station signs separate', () => {
  for (const winter of [false, true]) {
    const { at, runs } = buildRailway(winter);
    for (const kind of ['station', 'maintenance']) for (const [variant, { first, count }] of runs[kind].entries()) {
      let tiles = 0, signs = 0, snow = 0;
      for (let i = first; i < first + count; i += 3) {
        const u = [0, 1, 2].map(j => at[(i + j) * RAIL_FLOATS + 7]);
        const v = [0, 1, 2].map(j => at[(i + j) * RAIL_FLOATS + 8]);
        if (v.some(y => y < 0)) {
          expect(v.every((y, k) => Math.hypot(u[k] + 2, y + 2) <= 1)).toBe(true);
          snow++;
          continue;
        }
        if (u.every(x => x === -1)) continue;
        if (u.every(x => x <= -2)) tiles++;
        else {
          expect(u.every(x => x >= 0 && x <= 1)).toBe(true);
          signs++;
        }
      }
      expect(snow > 0).toBe(winter && (kind === 'maintenance' || variant === 0));
      expect(tiles > 0).toBe(!winter);
      expect(signs > 0).toBe(kind === 'station');
    }
  }
});

it('keeps the same boat crossing decision while the train changes speed', () => {
  const scene = createScenery('norway', buildNoise());
  let x = 36444.301376, clock = 334.2;
  const origin = x - SPEED * clock;
  // A yacht originally appeared just right of centre early in this pass.
  for (let frame = 0; frame < 120; frame++) {
    scene.move(x, clock, 0, origin);
    expect(scene.view.boats.some(b => b.name === 'yacht' && Math.abs(b.x) < 40)).toBe(false);
    const inlet = arm(Math.floor(x / ARM));
    x += SPEED * travel(x, inlet.none ? Infinity : x - inlet.x, x - railwayAt(x).station).rate / 60;
    clock += 1 / 60;
  }
});
