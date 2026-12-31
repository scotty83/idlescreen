import { describe, expect, it } from 'vitest';
import { buildNoise } from '../site/js/train/noise.js';
import { SPEED } from '../site/js/train/ride.js';
import { growTrees } from '../site/js/train/trees.js';
import { bridge } from '../site/js/train/crossings.js';
import * as S from '../site/js/train/shaders.js';
import {
  ARM, CARD_FLOATS, HALF_FOV, ROUTES, STAND_FLOATS, arm, createScenery, landHeight, lift,
} from '../site/js/train/scenery.js';
import {
  FOAM_FROM, FOAM_SIZE, FOAM_TO, GORGE_FLOATS, GORGE_HALF, GORGE_TO, LEDGES, RIVER_FLOATS, besideRiver, boulders, buildGorge,
  foamMap, gorge, gorgeAt, gorgeHeight, gorgeInView, gorgeShape, hidesSea, intoGorge, outOfGorge, riverHalf, riverHeight, riverMiddle,
} from '../site/js/train/gorge.js';

const noise = buildNoise();
const all = Array.from({ length: 300 }, (_, i) => gorge(i)).filter(Boolean);
const model = buildGorge(noise);

describe('where the gorges are', () => {
  it('takes some of the narrow inlets, never two together, and leaves the rest their water', () => {
    expect(all.length).toBeGreaterThan(20);
    let narrow = 0;
    for (let i = 0; i < 300; i++) {
      const a = arm(i), g = gorge(i);
      if (a.rise === 12) narrow++;
      if (!g) continue;
      expect(a.rise).toBe(12);
      expect(gorge(i)).toEqual(g);
      expect(g.x).toBe(a.x);
      expect(gorge(i + 1)).toBeNull();
      expect(bridge(noise, i)).toBeNull();
    }
    expect(all.length).toBeLessThan(narrow * 0.6);
    // Both ways round are seen.
    expect(new Set(all.map((g) => g.way)).size).toBe(2);
  });

  it('is found from anywhere it can be seen, and nowhere else', () => {
    const g = all[0];
    expect(gorgeAt(g.x)).toEqual(g);
    expect(gorgeAt(g.x + GORGE_HALF + 1)).toBeNull();
    for (const side of [-1, 1]) {
      const furthest = GORGE_HALF + GORGE_TO * HALF_FOV;
      expect(gorgeInView(g.x + side * furthest)).toEqual(g);
    }
    expect(gorgeHeight(noise, g.x + ARM, 300)).toBe(-99);
  });

  it('keeps the widening walls in view through the last visible vertex', () => {
    let reach = 0;
    for (let j = 0; j < model.at.length; j += GORGE_FLOATS) {
      if (model.at[j + 1] < -1) continue;
      const d = model.at[j + 2];
      reach = Math.max(reach, Math.abs(model.at[j]) + d * (HALF_FOV * 1.1 + 0.10) + 10);
    }
    for (const g of all) for (const side of [-1, 1]) expect(gorgeInView(g.x + side * reach)).toEqual(g);
    expect(gorgeInView(873910)?.i).toBe(436);
  });

  it('turns metres of the line into its own and back', () => {
    for (const g of all.slice(0, 4)) for (const d of [70, 300, 900]) {
      expect(intoGorge(g, outOfGorge(g, 37, d), d)).toBeCloseTo(37, 8);
    }
  });
});

describe('the river', () => {
  it('runs down toward the train the whole way, over ledges', () => {
    for (const off of [-12, 0, 12]) for (let d = 62; d < 760; d += 1) expect(riverHeight(d + 1, off)).toBeGreaterThan(riverHeight(d, off));
    for (const [at, back, tall] of LEDGES) expect(riverHeight(at + back + 9) - riverHeight(at - 9)).toBeGreaterThan(tall * 0.9);
  });

  it('lies in its bed, between banks that stand above it and walls that stand over both', () => {
    const { height } = gorgeShape(noise);
    for (let d = 90; d < 700; d += 5) {
      const u = riverMiddle(d), half = riverHalf(d);
      expect(height(u, d)).toBeLessThan(riverHeight(d) - 0.8);
      for (const side of [-1, 1]) expect(height(u + side * (half + 9), d)).toBeGreaterThan(riverHeight(d, side * 17) + 0.2);
    }
    // Steep, and high beside how far apart they stand.
    for (let d = 260; d < 560; d += 20) for (const side of [-1, 1]) {
      expect(height(riverMiddle(d) + side * 62, d) - riverHeight(d)).toBeGreaterThan(25);
    }
  });

  it('is white at the ledges and round the boulders, and glides between', () => {
    const [w, h] = FOAM_SIZE, map = foamMap(noise);
    const row = (d) => { const j = Math.round((d - FOAM_FROM) / (FOAM_TO - FOAM_FROM) * h); return Array.from({ length: w / 2 }, (_, i) => map[(j * w + w / 4 + i) * 4]).reduce((a, b) => a + b) / (w / 2) / 255; };
    for (const [at, back] of LEDGES.filter(([, , tall]) => tall > 2.4)) expect(row(at + back / 2), `ledge at ${at}`).toBeGreaterThan(0.7);
    expect(row(392)).toBeGreaterThan(row(370));
    expect(row(258)).toBeLessThan(0.45);
    expect(boulders().wet.length).toBeGreaterThan(30);
    for (const [u, d] of boulders().wet) expect(Math.abs(u - riverMiddle(d))).toBeLessThan(riverHalf(d));
  });

  it('comes round without a jump, and keeps its white water where the stones are', () => {
    const { frag } = S.RIVER;
    // Each noise runs a whole number of its own lengths as the clock comes round.
    const turns = [...frag.matchAll(/texture\(uNoise, vec2\([^;]*?([\d.]+ \* )?\bt\b/g)].map((m) => (m[1] ? parseFloat(m[1]) : 1));
    expect(turns).toHaveLength(3);
    for (const n of turns) expect(Number.isInteger(n)).toBe(true);
    expect(frag.match(/texture\(uFoam, ([^;]*)\);/)[1]).not.toMatch(/uRun|\bt\b/);
  });
});

describe('the model', () => {
  it('is sound, small enough for one draw, and wound over real corners', () => {
    for (const [at, index, floats] of [[model.at, model.index, GORGE_FLOATS], [model.river, model.flow, RIVER_FLOATS]]) {
      const corners = at.length / floats;
      expect(at.every(Number.isFinite)).toBe(true);
      expect(corners).toBeLessThan(65536);
      expect(index.reduce((a, b) => Math.max(a, b), 0)).toBeLessThan(corners);
    }
    expect(model.index.length / 3).toBeLessThan(75000);
    for (let i = 0; i < model.at.length; i += GORGE_FLOATS) {
      expect(Math.hypot(model.at[i + 3], model.at[i + 4], model.at[i + 5])).toBeCloseTo(1, 4);
    }
  });

  it('comes down into the ground at its ends, with no cut edge to see', () => {
    const { height } = gorgeShape(noise);
    for (let d = 100; d < 330; d += 10) for (const side of [-1, 1]) expect(height(side * (GORGE_HALF + 25), d)).toBeLessThan(0.5);
  });
});

describe('what stands in a gorge', () => {
  for (const winter of [false, true]) it(`stands on its ground, clear of the river (${winter ? 'winter' : 'summer'})`, () => {
    const names = Object.keys(growTrees(winter));
    const s = createScenery('norway', noise, winter, [...names, ...names.map((n) => `near-${n}`)]);
    for (const g of all.slice(0, 5)) for (const away of [-900, -400, -120, 0, 120, 400, 900]) {
      const x = g.x + away;
      s.update(x);
      const { view } = s;
      expect(view.gorge).toEqual(g);
      expect(view.standCount).toBeLessThan(900);
      let trees = 0;
      for (const run of view.runs) {
        if (run.name.startsWith('near')) continue;
        for (let k = run.from; k < run.from + run.count; k++) {
          const [dx, y, d] = view.stands.subarray(k * STAND_FLOATS), at = view.base + dx;
          if (d < 95 || Math.abs(at - g.x) > GORGE_HALF) continue;
          const here = besideRiver(noise, g, at, d);
          if (here.y < 2 || landHeight(noise, at, d) > here.y - 1) continue; // on the old land, beyond its end
          trees++;
          expect(here.e, `${run.name} at ${at}, ${d}`).toBeGreaterThan(3);
          expect(y - here.y, `${run.name} at ${at}, ${d}`).toBeLessThan(1.2);
        }
      }
      if (!away) expect(trees).toBeGreaterThan(60);
    }
  });

  it('widens frozen waterfalls without spreading winter spray onto the banks', () => {
    expect(S.FALLS.vert).toMatch(/if \(uSnow > 0\.5 && aMore\.w > 0\.0\) wide \*= 2\.12/);
  });

  it('keeps passing flocks out of the gorge in either season', () => {
    for (const winter of [false, true]) {
      const s = createScenery('norway', noise, winter);
      for (const g of all.slice(0, 6)) for (const offset of [-120, 0, 120]) {
        const x = g.x + offset;
        s.update(x);
        s.move(x, x / SPEED, 1);
        const { movers, moverCount } = s.view;
        for (let i = 0; i < moverCount; i++) expect(movers[i * CARD_FLOATS + 10]).not.toBe(3);
      }
    }
  });

  it('has no ship, whale or seal in it, and no water to mirror from its middle', () => {
    const s = createScenery('norway', noise, true);
    for (const g of all) {
      s.update(g.x);
      expect(s.view.whale).toBeNull();
      expect(s.view.wildlife.filter((a) => (a.name === 'seal' || a.name === 'eagle') && gorgeAt(a.x))).toEqual([]);
      expect(hidesSea(noise, g, g.x, ROUTES.norway.eye + lift(g.x))).toBe(true);
      expect(s.view.landlocked).toBe(true);
    }
    s.update(all[0].x + ARM / 2 + 1400);
    expect(s.view.gorge).toBeNull();
    expect(s.view.landlocked).toBe(false);
  });
});
