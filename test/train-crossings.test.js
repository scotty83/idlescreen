import { describe, expect, it } from 'vitest';
import { buildNoise } from '../site/js/train/noise.js';
import { ARM, CARD_FLOATS, HALF_FOV, createScenery, landHeight } from '../site/js/train/scenery.js';
import { SPEED } from '../site/js/train/ride.js';
import { bridge, crossings, meteor, HALF_SPAN } from '../site/js/train/crossings.js';
import { bridgeParts } from '../site/js/train/shaders.js';

const noise = buildNoise();

describe('a passing train', () => {
  it('crosses only a few inlets and runs into rock on both sides, with no visible cell change', () => {
    const near = crossings(noise), directions = new Set();
    let found = 0;
    for (let i = 0; i < 300; i++) {
      const span = bridge(noise, i);
      if (!span) continue;
      const { d, y, x, way, portals, speed, meet } = span;
      found++;
      directions.add(way);
      expect(landHeight(noise, x, d)).toBeLessThan(0);
      for (const side of [-1, 1]) {
        const edge = x + side * HALF_SPAN;
        expect(landHeight(noise, edge, d - 4)).toBeGreaterThan(y + 10);
        expect(Math.floor((edge + side * d * HALF_FOV) / ARM)).toBe(i);
        const portal = portals[side < 0 ? 0 : 1];
        expect(landHeight(noise, x + portal, d - 4)).toBeCloseTo(y - 3, -1);
      }
      const middle = near(meet);
      const tunnel = portals[way < 0 ? 0 : 1];
      for (const end of [-60, 60]) {
        const viewer = meet + (Math.abs(tunnel) - end) * SPEED / speed;
        expect(Math.abs(x + tunnel - viewer)).toBeLessThan((HALF_FOV - 0.05) * d);
      }
      expect(middle.centre).toBeCloseTo(0);
      expect(near(meet + SPEED).centre).toBeCloseTo(way * speed);
      expect(bridgeParts(near(meet + SPEED * 30).centre)).toBe(13);
      expect(bridgeParts(near(meet).centre)).toBe(18);
      near(meet + ARM);
      expect(near(meet)).toEqual(middle);
    }
    expect(found).toBeGreaterThan(20);
    expect(found).toBeLessThan(72);
    expect(directions.size).toBe(2);
  });

  it('keeps rare shooting stars brief, descending and smooth at either end', () => {
    for (const start of [0, 2300, 2300 * 100001]) {
      let x = start;
      while (!meteor(x) && x < start + 2300) x++;
      const mid = meteor(x + 2);
      expect(mid.glow).toBe(1);
      expect(meteor(x + 3).y).toBeLessThan(mid.y);
      expect(Math.sign(meteor(x + 3).x - mid.x)).toBe(mid.way);
      expect(meteor(x).glow).toBeLessThan(mid.glow);
      expect(meteor(x - 1)).toBeNull();
      expect(meteor(x + SPEED)).toBeNull();
    }
  });

  it('launches a flock from the island and spreads out over the water in daylight', () => {
    const s = createScenery('norway', noise);
    const flock = (x, daylight) => {
      s.update(x);
      s.move(x, 0, daylight);
      const { moverCount, movers } = s.view;
      return Array.from({ length: moverCount }, (_, i) => movers.slice(i * CARD_FLOATS, (i + 1) * CARD_FLOATS))
        .filter((c) => c[10] === 3 && c[2] > 160);
    };
    const first = flock(6040, 1), later = flock(6086, 1);
    expect(first.length).toBeGreaterThanOrEqual(4);
    expect(later.length).toBe(first.length);
    first.forEach((bird, i) => {
      expect(later[i][1]).toBeGreaterThan(bird[1]);
      expect(later[i][2]).toBeLessThan(bird[2]);
    });
    expect(flock(6086, 0)).toEqual([]);
    expect(flock(6200, 1)).toEqual([]);
  });
});
