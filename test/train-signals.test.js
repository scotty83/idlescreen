import { describe, expect, it } from 'vitest';
import { buildNoise } from '../site/js/train/noise.js';
import { landHeight } from '../site/js/train/scenery.js';
import { SPEED } from '../site/js/train/ride.js';
import { beacon, coastTraffic } from '../site/js/train/signals.js';

describe('the rotating light', () => {
  it('sits in the lantern on a scaled, turned and mirrored skerry', () => {
    const island = { x: 1200, d: 260, size: 1.1, way: -1, cos: 0.8, sin: 0.6 };
    const lamp = beacon(island, 1190, 0);
    expect(lamp.x).toBeCloseTo(10 + 1.1 * (4.4 * 0.8 + 0.5 * 0.6));
    expect(lamp.d).toBeCloseTo(260 + 1.1 * (4.4 * 0.6 - 0.5 * 0.8));
    expect(lamp.y).toBeCloseTo(1.1 * (12.2 + 13.7) / 2);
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

describe('headlights on the other shore', () => {
  const noise = buildNoise();
  it('finds the same bends after a skip or starting partway along the line', () => {
    const car = coastTraffic(noise);
    const first = car(14389);
    expect(first).not.toBeNull();
    car(36099);
    expect(car(14389)).toEqual(first);
    expect(coastTraffic(noise)(14389)).toEqual(first);
  });

  it('keeps to dry land, follows gentle grades and shows both ends between quiet stretches', () => {
    const car = coastTraffic(noise), step = SPEED / 30;
    let last, seen = 0, front = 0, rear = 0, lowest = Infinity, steepest = 0, fastest = 0;
    for (let train = 0; train < 20000; train += step) {
      const c = car(train);
      if (c) {
        seen++;
        const facing = -(c.x * c.dx + c.d * c.dd) / Math.hypot(c.x, c.d);
        if (c.power > 0.7 && facing > 0.55) front++;
        if (c.power > 0.7 && facing < -0.55) rear++;
        lowest = Math.min(lowest, landHeight(noise, train + c.x, c.d));
        if (last) {
          const run = Math.hypot(step + c.x - last.x, c.d - last.d);
          fastest = Math.max(fastest, 30 * run);
          steepest = Math.max(steepest, Math.abs(c.y - last.y) / run);
        }
      }
      last = c;
    }
    expect(lowest).toBeGreaterThan(3);
    expect(steepest).toBeLessThan(0.03);
    expect(fastest).toBeLessThan(24);
    expect(seen * step / 20000).toBeLessThan(0.3);
    expect(Math.min(front, rear)).toBeGreaterThan(30);
  });
});
