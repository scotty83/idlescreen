import { expect, it } from 'vitest';
import { buildFarm, FARM_FLOATS, STRIP, stoneWalls } from '../site/js/train/farm.js';
import { arm } from '../site/js/train/fjords.js';
import { farmLane, FROM, plans, routeLift, STEP, valley, valleyAt, VALLEY_FAR, VALLEY_HALF } from '../site/js/train/valley.js';
import { buildNoise, rng } from '../site/js/train/noise.js';
import { createScenery, lift, passage, wooded } from '../site/js/train/scenery.js';
import { plateau } from '../site/js/train/plateau.js';

it('follows the valley uphill to a covered passage and emerges over an ordinary fjord', () => {
  const sites = [];
  for (let i = 0; i < 2000; i++) {
    const v = valley(i);
    if (!v) continue;
    if (sites.length) expect(v.x - sites.at(-1).x).toBeGreaterThan(9000);
    sites.push(v);
    expect(arm(i).none).toBe(true);
    expect(plateau(i)).toBeNull();
    const { roof, cut } = passage(i + 1);
    expect(roof.gallery).toBe(false);
    expect(roof.x).toBe(cut.x);
    expect(roof.x).toBe(v.portal);
    // Cross the ridge itself, before the fjord comes into full view.
    const crest = (roof.x - v.x) / v.stretch;
    expect(crest).toBeGreaterThan(590);
    expect(crest).toBeLessThan(705);
    expect(arm(i + 1).rise).toBe(18);
    const up = x => routeLift(x, lift(x));
    expect(up(v.x - 1000)).toBe(lift(v.x - 1000));
    expect(up(v.x)).toBeGreaterThan(10);
    expect(up(roof.x + 45)).toBeCloseTo(18);
    let steepest = 0, descent = 0;
    for (let x = v.x - 1000; x < v.portal; x += 10) {
      const diff = up(x + 10) - up(x);
      steepest = Math.max(steepest, diff);
      descent = Math.min(descent, diff);
    }
    expect(steepest).toBeLessThan(0.35);
    expect(descent).toBeGreaterThan(-0.001);
  }
  expect(sites.length).toBeGreaterThan(70);
  expect(sites.length).toBeLessThan(160);
  for (const v of sites.reverse()) expect(valleyAt(v.x)).toEqual(v);
});

it('keeps the channel open and both banks and the lane above the reflective water', () => {
  for (const plan of plans) {
    for (let u = -595; u < 425; u += 3) {
      const d = plan.channel(u);
      expect(plan.ground(u, d)).toBeLessThan(-1);
      for (const side of [-1, 1]) expect(plan.ground(u, d + side * (plan.half(u) + 10))).toBeGreaterThan(0);
      expect(plan.ground(u, plan.road(u))).toBeGreaterThan(1);
    }
    const sizes = [];
    for (const winter of [false, true]) {
      const { at, index, offsets } = buildFarm(plan, winter);
      const n = at.length / FARM_FLOATS;
      expect(n).toBeLessThan(65536);
      expect(at.every(Number.isFinite)).toBe(true);
      expect(index.every(i => i < n)).toBe(true);
      expect(offsets).toHaveLength(1 + 2 * VALLEY_HALF / STRIP);
      expect(offsets.at(-1)).toBe(index.length);
      expect(offsets.every((v, i) => !(v % 3) && (!i || v > offsets[i - 1]))).toBe(true);
      sizes.push(n);
    }
    expect(sizes[0]).toBeGreaterThan(sizes[1]); // cattle, tractor and hay come in for winter
  }
});

it('keeps the exit headland connected as it slopes into the fjord', () => {
  for (const plan of plans) {
    for (let d = FROM; d <= VALLEY_FAR; d += STEP) {
      let submerged = false;
      for (let u = 620; u <= VALLEY_HALF; u += STEP) {
        const y = plan.ground(u, d);
        if (submerged) expect(y, `detached land at ${u}, ${d}`).toBeLessThan(0);
        submerged = y < 0;
      }
      expect(submerged).toBe(true);
    }
  }
});

it('seats every farm on its own terrace, with the same buildings on a winter restart', () => {
  const noise = buildNoise();
  const visit = winter => {
    const scene = createScenery('norway', noise, winter);
    const homes = [];
    for (const i of [26, 35]) {
      const v = valley(i), plan = plans[v.variant];
      for (const yard of plan.yards) {
        const x = v.x + yard.u * v.stretch;
        scene.update(x);
        scene.move(x, 0, 1);
        expect(scene.view.valley).toEqual(v);
        expect(wooded(x, 70)).toBe(0);
        expect(scene.view.boats).toEqual([]);
        const group = scene.view.homes.filter(h => h.farm);
        expect(group).toHaveLength(3);
        for (const h of group) {
          homes.push([h.name, h.x, h.d, h.y, h.sin]);
          for (const dx of [-8, 0, 8]) for (const dz of [-7, 7]) {
            const level = plan.ground((h.x + dx - v.x) / v.stretch, h.d + dz);
            expect(level - h.y).toBeCloseTo(0.12, 2);
          }
        }
      }
      scene.update(arm(i + 1).x + 300);
      expect(scene.view.valley).toBeNull();
      expect(scene.view.homes.some(h => h.farm)).toBe(false);
    }
    return homes;
  };
  expect(visit(true)).toEqual(visit(false));
});

it('keeps tree trunks clear of cattle and hay bales on both valley layouts', () => {
  let nearest = Infinity;
  for (const i of [26, 35, 262]) {
    const v = valley(i), { pasture } = plans[v.variant];
    expect(pasture.some(p => p.cattle)).toBe(true);
    expect(pasture.some(p => !p.cattle)).toBe(true);
    farmLane(v, rng((Math.imul(i, 2654435761) ^ 0xca7e) >>> 0), (name, x, d) => {
      if (d > 140) return;
      for (const p of pasture) nearest = Math.min(nearest, Math.hypot(x - v.x - p.u * v.stretch, d - p.d));
    });
  }
  expect(nearest).toBeGreaterThanOrEqual(3);
  expect(nearest).toBeLessThan(Infinity);
});

it('keeps the entire pasture above the gravel band and drops isolated wall fragments', () => {
  for (const plan of plans) {
    let lowest = Infinity;
    for (let u = -500; u <= 450; u += 5) {
      const shore = plan.channel(u) - plan.half(u);
      for (let d = 50; d <= shore - 12; d += 5) lowest = Math.min(lowest, plan.ground(u, d));
    }
    expect(lowest).toBeGreaterThan(1.8);
    const walls = [...stoneWalls(plan)];
    expect(walls.length).toBeGreaterThan(8);
    for (const wall of walls) {
      expect(wall.length).toBeGreaterThanOrEqual(5);
      for (let i = 1; i < wall.length; i++) expect(wall[i].d - wall[i - 1].d).toBeCloseTo(2.3);
    }
  }
});
