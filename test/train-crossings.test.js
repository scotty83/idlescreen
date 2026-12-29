import { describe, expect, it } from 'vitest';
import { buildNoise } from '../site/js/train/noise.js';
import { ARM, CARD_FLOATS, HALF_FOV, arm, createScenery, landHeight, passage, shelterShade, wooded } from '../site/js/train/scenery.js';
import { SPEED } from '../site/js/train/ride.js';
import { bridge, crossings, meteor, HALF_SPAN } from '../site/js/train/crossings.js';

const noise = buildNoise();

describe('sheltered stretches of track', () => {
  it('keeps short, repeatable passages clear of bridges, woods, posts and cell boundaries', () => {
    let tunnels = 0, galleries = 0;
    for (let i = 0; i < 1000; i++) {
      const { roof, cut } = passage(i);
      if (!roof) continue;
      expect(passage(i).roof).toEqual(roof);
      expect(bridge(noise, i)).toBeNull();
      expect(arm(i).rise).toBeGreaterThanOrEqual(18);
      if (roof.gallery) {
        galleries++;
        expect(roof.x).toBeGreaterThan(arm(i).x + 150);
      } else {
        tunnels++;
        expect(roof.x).toBe(cut.x);
      }
      expect(roof.length / SPEED).toBeGreaterThan(3);
      expect(roof.length / SPEED).toBeLessThan(6);
      expect(Math.abs(roof.x - Math.round(roof.x / 1000) * 1000)).toBeGreaterThan(48);
      for (const edge of [roof.x - 45, roof.x + 45]) {
        expect(Math.floor(edge / ARM)).toBe(i);
        expect(wooded(edge, 60)).toBe(0);
      }
    }
    expect(tunnels).toBeGreaterThan(100);
    expect(galleries).toBeGreaterThan(100);
    expect(tunnels + galleries).toBeLessThan(500);
  });

  it('fades once at each portal and holds steady between pillars', () => {
    for (const i of [0, 3]) {
      const { roof } = passage(i);
      const at = (offset) => shelterShade(roof.x + offset, roof);
      expect(at(0)).toBe(1);
      for (const side of [-1, 1]) {
        const edge = roof.length / 2;
        expect(at(side * (edge + 8))).toBe(0);
        expect(at(side * edge)).toBeCloseTo(0.5);
        expect(at(side * (edge - 8))).toBe(1);
      }
    }
  });
});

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
      expect(near(meet + SPEED * 30).passing).toBe(false);
      expect(middle.passing).toBe(true);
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
    for (const x of [133937, 181832]) { // opposite turns of the lighthouse island
      const perched = flock(x, 1);
      const rock = s.view.islands.find(i => i.name === 'beacon');
      expect(perched.length).toBeGreaterThanOrEqual(4);
      for (const bird of perched) {
        const dx = x + bird[0] - rock.x, dz = bird[2] - rock.d;
        const localZ = (dz * rock.cos - dx * rock.sin) / rock.size;
        expect(localZ).toBeCloseTo(-6.6);
        expect(bird[1] + bird[3] / 2).toBeGreaterThan(2 * rock.size);
      }
    }
  });
});
