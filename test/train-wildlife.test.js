import { describe, it, expect } from 'vitest';
import { buildNoise } from '../site/js/train/noise.js';
import { SPEED } from '../site/js/train/ride.js';
import { arm, createScenery, HALF_FOV, KEEPS, landHeight, lift, ROUTES, wildlifeAt, WOOD_FLOATS, woodHeight, wooded } from '../site/js/train/scenery.js';
import { buildWildlife, WILD_FLOATS, flight, headAngle, surfacing } from '../site/js/train/wildlife.js';

const noise = buildNoise();

describe('Norway wildlife', () => {
  it('keeps whole encounters stable across cell changes and sparse over a long ride', () => {
    const counts = { eagle: 0, stag: 0, shelf: 0 };
    let last = [];
    for (let x = -99990; x < 100000; x += 20) {
      const next = wildlifeAt(noise, x);
      for (const a of [...last, ...next]) {
        const entering = next.includes(a);
        const retained = (entering ? last : next).find(b => b.x === a.x);
        if (retained) {
          if (entering) expect(a).toEqual(retained);
          continue;
        }
        // At the instant a batch enters/leaves, even its closest edge
        // (including a bird at the far side of its orbit) is offscreen.
        const orbit = a.name === 'eagle' ? 29 : 0;
        expect(Math.abs(a.x - (x - 10)) - orbit - 7).toBeGreaterThan((a.d + orbit) * HALF_FOV * 1.10);
        if (entering && a.name in counts) counts[a.name]++;
      }
      last = next;
    }
    for (const count of Object.values(counts)) {
      expect(count).toBeGreaterThan(10);
      expect(count).toBeLessThan(100);
    }
  });

  it('anchors herds on the drawn triangles, with room to graze in both seasons', () => {
    for (const winter of [true, false]) {
      const s = createScenery('norway', noise, winter);
      for (const x of [4185, 10125, 12015, 13365]) {
        s.update(x);
        const { base, wildlife, woods, woodIndices, woodCorners } = s.view;
        expect(wildlife.length).toBeGreaterThanOrEqual(2);
        expect(wildlife.length).toBeLessThanOrEqual(4);
        for (const [i, a] of wildlife.entries()) {
          expect(a.name).toBe(i ? 'hind' : 'stag');
          expect(a.d).toBeGreaterThan(60);
          if (i) expect(a.x - wildlife[i - 1].x).toBeGreaterThan(2.9);
          const vertex = j => woods.subarray(woodIndices[j] * WOOD_FLOATS);
          let height;
          for (let j = 0; j < woodCorners; j += 3) {
            // Start at the right angle for either half of the grid square.
            const first = j % 6 === 0;
            const [px, py, pd] = vertex(first ? j : j + 2);
            const [qx, qy] = vertex(first ? j + 1 : j), [, ry, rd] = vertex(first ? j + 2 : j + 1);
            const u = (a.x - base - px) / (qx - px), v = (a.d - pd) / (rd - pd);
            if (u >= 0 && v >= 0 && u + v <= 1) {
              height = py + (qy - py) * u + (ry - py) * v;
              break;
            }
          }
          expect(a.y).toBeCloseTo(height, 4);
        }
        s.update(x + 3000);
        s.update(x);
        expect(s.view.wildlife).toEqual(wildlife);
      }
    }
  });

  it('keeps each pair of seals on a rock in open water inside the boat lanes', () => {
    let seen = 0;
    for (let x = 10; x < 300000; x += 100) {
      const group = wildlifeAt(noise, x);
      const rock = group.find(a => a.name === 'shelf');
      if (!rock) continue;
      seen++;
      expect(rock.d + 7).toBeLessThan(130);
      // Even on a climb the rock clears the lip throughout the centre of the pass.
      for (const dx of [-15, 0, 15]) {
        const up = lift(rock.x + dx), eye = ROUTES.norway.eye, bank = eye + 0.4 + KEEPS * up;
        const grass = Math.max((3.8 - bank) / 40, (4.4 - bank) / 36.5, (4.7 - bank) / 33.5);
        expect(-(eye + up) / (rock.d - 3)).toBeGreaterThan(grass);
      }
      for (const dx of [-6, 0, 6]) {
        expect(wooded(rock.x + dx, 40)).toBe(0);
        expect(woodHeight(noise, rock.x + dx, rock.d)).toBeLessThan(0);
      }
      const seals = group.filter(a => a.name === 'seal');
      expect(seals).toHaveLength(2);
      for (const seal of seals) {
        expect(Math.abs(seal.x - rock.x)).toBeLessThan(1.5);
        expect(Math.abs(seal.d - rock.d)).toBeLessThan(0.8);
        expect(seal.y).toBe(0.78);
      }
    }
    expect(seen).toBeGreaterThan(10);
  });

  it.each([false, true])('keeps a deep channel clear for each whale until the wake fades (winter %s)', winter => {
    const s = createScenery('norway', noise, winter);
    let encounters = 0;
    for (let i = 0; i < 80; i++) {
      if (arm(i).none) continue;
      s.update(arm(i).x);
      const site = s.view.whale;
      if (!site) continue;
      encounters++;
      expect(landHeight(noise, site.x, site.d)).toBeLessThan(-6);
      expect(Math.hypot(site.cos, site.sin)).toBeCloseTo(1);
      for (let j = 0; j <= 15; j++) {
        s.update(site.x + (j - 3) * SPEED);
        expect(s.view.whale).toEqual(site);
        expect(s.view.wildlife).toContain(s.view.whale);
        expect(s.view.islands.some(h => h.alternate != null)).toBe(false);
      }
    }
    expect(encounters).toBeGreaterThan(2);
    expect(encounters).toBeLessThan(20);
  }, 30000);

  it('skips the whole encounter when a near island lies in front of the channel', () => {
    const s = createScenery('norway', noise);
    // The second shoal coordinate is its distance from the train.
    for (const x of [5145, 5165, 5210, 5245]) {
      s.update(x);
      const [offset, d] = s.view.shoals;
      expect(s.view.base + offset).toBeCloseTo(5162, 0);
      expect(d).toBeGreaterThan(220);
      expect(d).toBeLessThan(270);
      expect(s.view.whale).toBeNull();
    }
  });

  it('surfaces back first and lifts only the tail before submerging', () => {
    const { at, index, runs } = buildWildlife(false);
    const { first, count } = runs.whale;
    const body = new Set(index.subarray(first, first + count));
    const site = { x: 0, d: 310, cos: 0.8, sin: -0.6 };
    const pose = t => surfacing(site, (t - 3) * SPEED);
    const crest = (t, min = -8, max = 7) => {
      const { angle, y, stock, flukes } = pose(t);
      let top = -Infinity;
      for (const i of body) {
        let [x, h, , joint] = at.subarray(i * WILD_FLOATS, i * WILD_FLOATS + 4);
        if (x < min || x > max) continue;
        // Follow each hinge from the flukes towards the body, just as
        // the vertex shader does before the water clips the silhouette.
        const bend = (a, px, py) => {
          const dx = x - px, dy = h - py;
          x = px + dx * Math.cos(a) - dy * Math.sin(a);
          h = py + dx * Math.sin(a) + dy * Math.cos(a);
        };
        if (joint === 6) bend(flukes, -5.7, 0.02);
        if (joint >= 5) bend(stock, -3.2, 0.14);
        top = Math.max(top, y + x * Math.sin(angle) + h * Math.cos(angle));
      }
      return top;
    };
    expect(pose(-0.1)).toBeNull();
    expect(crest(0.01)).toBeLessThan(0);
    expect(crest(2, -2, 2)).toBeGreaterThan(0.8);
    expect(crest(2, -8, -6)).toBeLessThan(0);
    expect(crest(5, -3, 0)).toBeGreaterThan(1);
    expect(crest(5, -8, -6)).toBeLessThan(0);
    expect(crest(6.8, -8, -6)).toBeGreaterThan(2);
    expect(crest(7, -8, -6)).toBeGreaterThan(1);
    expect(crest(7, -3)).toBeLessThan(0);
    expect(crest(8.5)).toBeLessThan(0);
    expect(crest(12)).toBeLessThan(0);
    expect(pose(15.1)).toBeNull();
  });

  it('decides whether to fly before the eagle reaches the window and holds through a change of weather', () => {
    const s = createScenery('norway', noise);
    for (const flying of [false, true]) {
      s.update(15000);
      s.update(15260, flying);
      for (const x of [15300, 15400, 15500]) {
        s.update(x, !flying);
        expect(s.view.wildlife.some(a => a.name === 'eagle')).toBe(flying);
      }
    }
  });

  it('allows long glides between full wingbeats', () => {
    const bird = { x: 400, d: 110, y: 35, way: 1, phase: 0.5 };
    const angles = Array.from({ length: 600 }, (_, i) => flight(bird, i / 30).angle);
    expect(Math.min(...angles)).toBeLessThan(-0.25);
    expect(Math.max(...angles)).toBeGreaterThan(0.3);
    let glide = 0, longest = 0;
    for (const angle of angles) {
      glide = Math.abs(angle - 0.045) < 0.01 ? glide + 1 : 0;
      longest = Math.max(longest, glide);
    }
    expect(longest).toBeGreaterThan(5 * 30);
  });

  it('keeps the eagle facing along its orbit in both directions, even on a long ride', () => {
    for (const way of [-1, 1]) {
      const bird = { x: 400, d: 110, y: 35, way, phase: 0.5 };
      for (const t of [0, 4, 19, 1234567]) {
        const p = flight(bird, t), q = flight(bird, t + 0.01);
        expect(Math.hypot(p.x - bird.x, p.d - bird.d)).toBeCloseTo(29);
        expect((q.x - p.x) * p.cos + (q.d - p.d) * p.sin).toBeCloseTo(0.0986);
        expect(Math.sign(p.bank)).toBe(way);
      }
    }
    for (const name of ['seal', 'stag']) {
      const angles = Array.from({ length: 200 }, (_, i) => headAngle({ name, phase: 0.7 }, i / 10));
      expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(0.9);
    }
  });

  it('packs finite, indexed models with separate neck and wing joints', () => {
    for (const winter of [true, false]) {
      const { at, index, runs } = buildWildlife(winter);
      expect(at.every(Number.isFinite)).toBe(true);
      expect(at.length / WILD_FLOATS).toBeLessThan(65536);
      for (const [name, { first, count }] of Object.entries(runs)) {
        const body = index.subarray(first, first + count);
        expect(body.length).toBe(count);
        expect(count % 3).toBe(0);
        expect(body.every(i => i * WILD_FLOATS < at.length)).toBe(true);
        const joints = new Set(Array.from(body, i => at[i * WILD_FLOATS + 3]));
        const expected = { eagle: [-2, 0, 2, 4], whale: [1, 5, 6], shelf: [0], seal: [0, 1], stag: [0, 1, 3], hind: [0, 1, 3] };
        expect(joints).toEqual(new Set(expected[name]));
      }
    }
  });
});
