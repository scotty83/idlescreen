import { describe, expect, it } from 'vitest';
import { buildNoise } from '../site/js/train/noise.js';
import { CLIMB, EDGE, above, climb, crosses, heath, high, offers, plateau } from '../site/js/train/plateau.js';
import { ARM, BROW, CARD_FLOATS, HALF_FOV, LAND_FROM, STAND_FLOATS, WOOD_FLOATS, arm, cabinAt, createScenery, fieldAt, landHeight, railwayAt, spruceTerrain, wood, wooded } from '../site/js/train/scenery.js';
import { GROUND, LAND, SPIRES, WOODS } from '../site/js/train/shaders.js';
import { SPEED } from '../site/js/train/ride.js';
import { growTrees } from '../site/js/train/trees.js';

const noise = buildNoise();
const all = Array.from({ length: 500 }, (_, i) => i).filter((i) => plateau(i)).map((i) => ({ i, ...plateau(i) }));
const some = all.slice(0, 4);

// How high the ground is as it is drawn, in triangles, at `x` from the scenery's base.
function floor({ woods, woodIndices, woodCorners }, x, d) {
  for (let i = 0; i < woodCorners; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => woods.subarray(woodIndices[i + k] * WOOD_FLOATS));
    if (Math.abs(a[0] - x) > 10 || Math.abs(a[2] - d) > 20) continue;
    const whole = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    const p = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (d - c[2])) / whole, q = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (d - c[2])) / whole;
    if (p >= -1e-6 && q >= -1e-6 && p + q <= 1 + 1e-6) return p * a[1] + q * b[1] + (1 - p - q) * c[1];
  }
  return null;
}

describe('the high plateau', () => {
  it('takes the place of a missing fjord, well clear of its neighbours, roughly once or twice in two hours', () => {
    for (const { i, x, half } of all) {
      expect(arm(i).none).toBe(true);
      const [a, b] = [arm(i - 1), arm(i + 1)];
      expect(x - half - EDGE - a.x - a.wide).toBeGreaterThan(440);
      expect(b.x - b.wide - x - half - EDGE).toBeGreaterThan(440);
      expect(2 * half / SPEED).toBeGreaterThan(80); // seconds on the level
    }
    const minutes = 500 * ARM / SPEED / 60 / all.length;
    expect(minutes).toBeGreaterThan(65);
    expect(minutes).toBeLessThan(140);
    expect(Array.from({ length: 500 }, (_, i) => arm(i)).filter((a) => a.none).length).toBeGreaterThan(all.length * 1.3); // the others keep their woods
  });

  it('leaves twenty minutes even between the descent and the next climb at top speed', () => {
    let end = -Infinity;
    for (let i = -500; i < 2000; i++) {
      const p = plateau(i);
      if (!p) continue;
      const start = p.x - p.half - EDGE;
      expect((start - end) / (SPEED * 1.6)).toBeGreaterThan(20 * 60);
      end = p.x + p.half + EDGE;
    }
  });

  it('is climbed too gently to feel, and only there', () => {
    for (let x = 0; x < 120000; x += 50) {
      expect(Math.abs(climb(x + 50) - climb(x))).toBeLessThan(4);
      if (!crosses(x, x)) expect(climb(x)).toBe(0);
    }
    for (const { x, half } of all) {
      expect(climb(x)).toBe(CLIMB);
      expect(climb(x - half - EDGE)).toBe(0);
      expect(climb(x + half + EDGE)).toBe(0);
    }
  });

  it('lies dry all the way out, with no step in it anywhere', () => {
    for (const { x, half } of some) {
      for (let o = -half; o <= half; o += 60) for (let d = 230; d < 9000; d *= 1.13) {
        if (Math.abs(o) < half - 0.6 * d + 200) expect(landHeight(noise, x + o, d), `${x + o}, ${d}`).toBeGreaterThan(3);
      }
      // Cell by cell the shader looks at three fjords' places: no more may matter.
      for (let k = Math.floor((x - 3000) / ARM); k <= (x + 3000) / ARM; k++) for (const d of [200, 600, 2000, 5000]) {
        expect(Math.abs(landHeight(noise, k * ARM - 0.01, d) - landHeight(noise, k * ARM + 0.01, d))).toBeLessThan(0.1);
      }
    }
  });

  it('hides the foot of the far land behind the brow of our own ground', () => {
    for (const { x, half } of some) for (let at = x - half; at <= x + half; at += 40) for (const ray of [-0.5, -0.25, 0, 0.25, 0.5]) {
      let sight = -9; // the slope of the highest line of sight our ground cuts off
      for (let d = 40; d <= BROW + 35; d += 6) sight = Math.max(sight, (heath(noise, at + ray * d, d) - 9.4) / d);
      expect((landHeight(noise, at + ray * LAND_FROM, LAND_FROM) - CLIMB - 9) / LAND_FROM, `${at}, ${ray}`).toBeLessThan(sight);
    }
  });

  for (const winter of [false, true]) it(`has nothing on it that belongs below (${winter ? 'winter' : 'summer'})`, () => {
    const s = createScenery('norway', noise, winter, Object.keys(growTrees(winter)).flatMap((k) => [k, `near-${k}`]));
    for (const { x, half } of some) {
      let stones = 0;
      for (let at = x - half; at <= x + half; at += 100) {
        expect(wooded(at, 60)).toBe(0);
        expect(cabinAt(Math.round((at - 15) / 270))).toBe(null);
        expect(fieldAt(Math.floor(at / 270))).toBe(null);
        s.update(at);
        s.move(at, at / SPEED, 1);
        const { homes, islands, boats, wildlife, stands, runs, movers, moverCount, base, woodCorners } = s.view;
        expect(homes).toEqual([]);
        expect(islands.filter((o) => o.d < 300)).toEqual([]);
        expect(boats).toEqual([]);
        expect(wildlife).toEqual([]);
        expect(woodCorners).toBeGreaterThan(0);
        for (let i = 0; i < moverCount; i++) expect([3, 4]).not.toContain(movers[i * CARD_FLOATS + 10]); // gulls and wakes
        for (const { name, from, count } of runs) for (let i = from; i < from + count; i++) {
          const [dx, y, d, h] = stands.subarray(i * STAND_FLOATS, i * STAND_FLOATS + 4);
          if (d > 150 || high(base + dx) < 1) continue;
          expect(name).not.toMatch(/spruce|pine|birch|mid|^near[1-4]$/);
          if (d < 41) continue;
          if (/rock|stone/.test(name)) stones++;
          const ground = floor(s.view, dx, d);
          if (ground === null) continue; // out past the end of it, and of the window
          expect(y, `${name} at ${base + dx}, ${d}`).toBeLessThan(ground); // not in the air
          expect(y + h, `${name} at ${base + dx}, ${d}`).toBeGreaterThan(ground);
        }
      }
      expect(stones).toBeGreaterThan(20);
    }
  });

  it('has no station, siding, road or shed, and draws no water where none can show', () => {
    const s = createScenery('norway', noise);
    for (const { x, half } of all) {
      for (const at of [x - half, x, x + half]) for (const site of railwayAt(at).sites) {
        if (high(site.x) > 0) expect(['signal', 'snowFence']).toContain(site.kind);
      }
    }
    for (const { x, half } of some) {
      s.update(x);
      if (half > 400) expect([s.view.dry, s.view.inland]).toEqual([true, true]);
      s.update(x - half - EDGE - 200);
      expect(s.view.inland).toBe(false);
      expect(s.view.dry).toBe(false);
    }
  });

  it('thins the trees out on the way up, each by where it stands', () => {
    const left = (up) => Array.from({ length: 2000 }, (_, k) => above('spruce1', 1000 + k * 7.3, 230 + k * 0.41, up)).filter((v) => !v).length / 2000;
    expect(left(0)).toBe(1);
    expect(left(0.2)).toBeGreaterThan(left(0.3));
    expect(left(0.3)).toBeGreaterThan(0.2);
    expect(left(0.45)).toBe(0);
    for (const name of ['nearrock1', 'nearstone2', 'nearmarker']) expect(above(name, 1, 1, 1)).toBe(false);
  });

  it('leaves no wood half on it, and moves none', () => {
    for (let i = 0; i < 500; i++) {
      const w = wood(i);
      if (w) expect(high(w.x - w.half - 60) + high(w.x) + high(w.x + w.half + 60)).toBe(0);
    }
  });

  it('is told to the shader beside the fjord whose place it takes', () => {
    const { i, x, half } = all[0];
    expect(arm(i).x + offers(i)[0]).toBeCloseTo(x);
    expect(offers(i)[1]).toBe(half);
    expect(offers(i + 1)).toEqual([0, 0]);
    expect(spruceTerrain(i).highs).toEqual([-2, -1, 0, 1, 2].flatMap((k) => offers(i + k)));
    expect(LAND.vert).toContain('uniform vec2 uHigh[7]');
    expect(SPIRES.vert).toContain('uniform vec2 uTops[5]');
    for (const { vert } of [LAND, SPIRES]) {
      expect(vert).toContain(`/ ${EDGE}.0, 0.0, 1.0)`);
      expect(vert).toContain(`float floor_ = ${CLIMB - 20}.0 + k * roll`);
    }
    expect(WOODS.frag).toContain('float summit = max(-vP.w, 0.0)');
    expect(GROUND.frag).toContain('uSummit');
    expect(HALF_FOV).toBeLessThan(0.6); // near() looks one cell to either side
  });
});
