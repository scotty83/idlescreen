import { describe, expect, it } from 'vitest';
import { HOME_FLOATS, raiseHomes } from '../site/js/train/homes.js';
import { beacon } from '../site/js/train/signals.js';

describe('the rotating light', () => {
  it('sits in the lantern on a scaled, turned and mirrored skerry', () => {
    const island = { x: 1200, d: 260, size: 1.1, way: -1, cos: 0.8, sin: 0.6 };
    const lamp = beacon(island, 1190, 0);
    expect(lamp.x).toBeCloseTo(10 + 1.1 * (4.4 * 0.8 + 0.5 * 0.6));
    expect(lamp.d).toBeCloseTo(260 + 1.1 * (4.4 * 0.6 - 0.5 * 0.8));
    for (const set of ['norway', 'norway-winter']) {
      const { at, islands: { beacon: { first, count } } } = raiseHomes(set);
      const glass = [];
      let house = 0, tip = 0;
      for (let i = first; i < first + count; i++) {
        const [, y, , , , , u, paint] = at.subarray(i * HOME_FLOATS);
        if (u === -3 && paint === 4) glass.push(y);
        if (u === -3) tip = Math.max(tip, y);
        if (u >= 0) house = Math.max(house, y);
      }
      expect(tip - 2).toBeCloseTo(16.7);
      expect(Math.min(...glass)).toBeGreaterThan(house + 4);
      expect(lamp.y).toBeCloseTo(island.size * (Math.min(...glass) + Math.max(...glass)) / 2);
    }
    expect(beacon(island, 900, 0).fade).toBe(0);
  });

  it('brightens once a turn, on the bearing of the moving train', () => {
    const island = { x: 104.4, d: 250.5, size: 1, way: 1, cos: 1, sin: 0 };
    expect(beacon(island, 100, 0).flash).toBeCloseTo(1);
    expect(beacon(island, 100, 8).flash).toBeLessThan(0.001);
    expect(beacon(island, 100, 16).flash).toBeCloseTo(1);
    const later = 100 + 250 * Math.tan(Math.PI / 8);
    expect(beacon(island, later, 0).flash).toBeLessThan(0.1);
    expect(beacon(island, later, 1).flash).toBeCloseTo(1);
  });
});
