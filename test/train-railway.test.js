import { expect, it } from 'vitest';
import { CABINS } from '../site/js/train/cabins.js';
import { PLATE_ASPECT } from '../site/js/train/atlas.js';
import { buildNoise } from '../site/js/train/noise.js';
import { stationHour, DAY_LONG } from '../site/js/train/light.js';
import { hutFlue } from '../site/js/train/lineside.js';
import { SPEED, travel, wheelStrike } from '../site/js/train/ride.js';
import { ARM, CARD_FLOATS, STAND_FLOATS, STRIP_FLOATS, laneCentre, arm, cabinAt, createScenery, fieldAt, HALF_FOV, KEEPS, lift, passage, railwayAt, ROUTES, wooded, woodHeight } from '../site/js/train/scenery.js';
import { growTrees } from '../site/js/train/trees.js';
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
      if (kind === 'level') expect(wooded(x, 56)).toBeGreaterThanOrEqual(0.94);
      if (kind === 'level' || kind === 'siding') expect(lift(x)).toBeLessThanOrEqual(5);
      if (kind === 'snowFence') expect(wooded(x, 48)).toBeLessThanOrEqual(0.45);
    }
  }
  expect(seen).toEqual(new Set(['station', 'maintenance', 'signal', 'snowFence', 'level', 'siding']
    .flatMap(kind => [kind + 0, kind + 1])));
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
    for (const { count } of runs.siding) expect(count / 3).toBeLessThan(3000);
    for (const { count } of runs.level) expect(count / 3).toBeLessThan(800);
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

it('reads the accelerated sun or the local time at both stations', () => {
  expect(stationHour('cycle', new Date(0))).toBe(6);
  expect(stationHour('cycle', new Date(DAY_LONG * 1.75))).toBe(0);
  for (const mode of ['real', 'night']) {
    expect(stationHour(mode, new Date(2026, 11, 1, 14, 30))).toBe(14.5);
  }
});

it('anchors winter smoke over the maintenance chimney through a buffer rebuild', () => {
  const scene = createScenery('norway', buildNoise(), true);
  for (const x of [2274, 2281]) {
    scene.update(x);
    const { site, cards, base, cardCount } = scene.view;
    const flue = hutFlue(site.variant);
    const at = cards.subarray(0, cardCount * CARD_FLOATS).findIndex((n, i) => i % CARD_FLOATS === 10 && n === 6) - 10;
    expect(at).toBeGreaterThanOrEqual(0);
    expect(cards[at] + base).toBeCloseTo(site.x + flue.x);
    expect(cards[at + 1]).toBeCloseTo(3.85 + flue.y + 1.06);
    expect(cards[at + 2]).toBeCloseTo(29 + flue.z);
  }
});

it('keeps both road bends clear of trees and dips over the crest before the surface ends', () => {
  const noise = buildNoise(), scene = createScenery('norway', noise, true, Object.keys(growTrees(true)));
  for (const at of [2157, 61805]) {
    const { lane } = railwayAt(at);
    for (const dx of [-58, -12, 0, 12, 58]) {
      scene.update(at + dx);
      const { base, stands, standCount } = scene.view;
      expect(scene.view.lane).toEqual(lane);
      for (let i = 0; i < standCount; i++) {
        const [x, , d] = stands.subarray(i * STAND_FLOATS, i * STAND_FLOATS + 3);
        if (d >= 37 && d <= 85) expect(Math.abs(x + base - laneCentre(lane, d))).toBeGreaterThan(3.49);
      }
    }
    const crest = woodHeight(noise, laneCentre(lane, 75), 75);
    const end = woodHeight(noise, laneCentre(lane, 85), 85);
    expect(crest).toBeGreaterThan(end + 1);
  }
});

it('cuts the verge along the rails and leaves grass behind each siding', () => {
  const s = createScenery('norway', buildNoise()), seen = new Set();
  for (let i = 0; i < 48 && seen.size < 2; i++) {
    const site = railwayAt(i * ARM).sites.find(a => a.kind === 'siding');
    if (!site || seen.has(site.variant)) continue;
    seen.add(site.variant);
    const way = site.variant ? -1 : 1;
    s.update(site.x);
    const { base, stripCount, strips } = s.view;
    const grassy = (x, d) => {
      const at = site.x - base + x * way;
      for (let i = 0; i < stripCount * STRIP_FLOATS; i += STRIP_FLOATS) {
        if (Math.abs(strips[i + 2] - d) < 0.01 && strips[i] <= at && strips[i + 1] >= at) return true;
      }
      return false;
    };
    expect(grassy(0, 29)).toBe(false);
    expect(grassy(0, 33.5)).toBe(true);
    expect(grassy(0, 24.2)).toBe(true);
    expect(grassy(35.5, 24.2)).toBe(false);
    expect(grassy(-22, 29)).toBe(true);
  }
  expect(seen.size).toBe(2);
});

it('sounds the switch at the curved end of either siding', () => {
  for (const at of [8209, 18388]) {
    const { sites, points } = railwayAt(at);
    const siding = sites.find(s => s.kind === 'siding');
    expect(points - siding.x).toBe(siding.variant ? -46 : 46);
    expect(wheelStrike(points - 0.1, points, points)).toBe(1);
    expect(wheelStrike(points + 13.9, points + 14, points)).toBe(0.55);
  }
});
