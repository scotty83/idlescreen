import { describe, it, expect } from 'vitest';
import { CLOCK_AXLES, station } from '../site/js/train/stations.js';

const PARTS = { box: 12, beam: 12 };

function build(winter, variant) {
  const points = [], signs = [], faces = [], glows = [], hands = [];
  let triangles = 0;
  const light = (color, glow = 0) => {
    expect(Number.isInteger(color) && color >= 0 && color <= 0xffffff).toBe(true);
    expect(glow).toBeGreaterThanOrEqual(0);
    expect(glow).toBeLessThanOrEqual(1);
    glows.push(glow);
  };
  station({
    box(x, y, z, w, h, d, color, glow) {
      expect(Math.min(w, h, d)).toBeGreaterThan(0);
      light(color, glow);
      triangles += PARTS.box;
      points.push([x - w / 2, y - h / 2, z - d / 2], [x + w / 2, y + h / 2, z + d / 2]);
    },
    beam(a, b, width, color, glow) {
      expect(width).toBeGreaterThanOrEqual(0.06);
      expect(Math.hypot(...a.map((v, i) => v - b[i]))).toBeGreaterThan(0.05);
      light(color, glow);
      triangles += PARTS.beam;
      points.push(a, b);
    },
    face(corners, color, glow, uv) {
      if (uv?.[0][0] === -1 && uv[0][1] > 0) hands.push([uv[0][1], corners]);
      light(color, glow);
      triangles += corners.length - 2;
      faces.push(corners);
      points.push(...corners);
    },
    sign: (...sign) => { triangles += 2; signs.push(sign); },
  }, winter, variant);
  return { points, signs, faces, glows, hands, triangles };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

// The parent takes one normal per face and fans it from the first corner.
function flaw(corners) {
  const n = corners.length;
  const edges = corners.map((p, i) => corners[(i + 1) % n].map((v, k) => v - p[k]));
  const turns = edges.map((e, i) => cross(e, edges[(i + 1) % n]));
  const total = turns.reduce((sum, t) => sum.map((v, k) => v + t[k]), [0, 0, 0]);
  const size = Math.hypot(...total);
  if (!(size > 1e-6)) return 'no area';
  const normal = total.map((v) => v / size);
  if (turns.some((t) => dot(t, normal) < -1e-9)) return 'not convex';
  if (corners.some((p) => Math.abs(dot(p.map((v, k) => v - corners[0][k]), normal)) > 0.004)) return 'not flat';
  return null;
}

describe('Norwegian stations', () => {
  for (const variant of [0, 1]) for (const winter of [false, true]) {
    it(`builds station ${variant} ${winter ? 'under snow' : 'in summer'}`, () => {
      const { points, signs, faces, glows, hands, triangles } = build(winter, variant);
      expect(triangles).toBeLessThan(5000);
      expect(points.flat().every(Number.isFinite)).toBe(true);
      const range = (k) => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))];
      expect(range(0)[0]).toBeGreaterThanOrEqual(-22);
      expect(range(0)[1]).toBeLessThanOrEqual(22);
      expect(range(2)[0]).toBeGreaterThanOrEqual(-6);
      expect(range(2)[1]).toBeLessThanOrEqual(6);
      expect(range(1)[0]).toBeLessThanOrEqual(-1); // footings reach the falling ground
      expect(faces.map((f) => [flaw(f), f]).filter(([bad]) => bad)).toEqual([]);
      const [cx, cy] = CLOCK_AXLES[variant];
      expect(hands.map(([tag]) => tag)).toEqual([1, 2]);
      for (const [, corners] of hands) {
        expect(corners.every(([x, y]) => Math.hypot(x - cx, y - cy) < 0.32)).toBe(true);
        expect(corners.some(([, y]) => y < cy)).toBe(true);
        expect(corners.some(([, y]) => y > cy)).toBe(true);
      }
      // Slice the long roof (including its snow) at each upper gable.
      // The clock bay must clear it completely. The dormer sills must
      // stand above it even at the back of the trim against the wall.
      const bays = faces.filter(f => f.length === 5 && f[1][0] - f[0][0] > 1 && f.every(([, y, z]) => y > 3 && z === f[0][2]));
      expect(bays).toHaveLength(variant ? 2 : 1);
      const roof = faces.filter(f => f.every(([, y]) => y > 4) &&
        Math.max(...f.map(p => p[0])) - Math.min(...f.map(p => p[0])) > 9);
      expect(roof.length).toBeGreaterThan(0);
      for (const [[, , front]] of bays) {
        if (!variant) {
          expect(front).toBeLessThan(Math.min(...roof.flat().map(p => p[2])));
          continue;
        }
        const heights = [];
        for (const face of roof) face.forEach(([, y, z], i) => {
          const [, y1, z1] = face[(i + 1) % face.length];
          if (z < front && z1 >= front) heights.push(y + (y1 - y) * (front - z) / (z1 - z));
        });
        expect(heights.length).toBeGreaterThan(0);
        expect(Math.max(...heights)).toBeLessThan(4.98 - 0.11);
      }
      expect(signs).toHaveLength(2);
      for (const [, , , w, h, name] of signs) {
        expect(w / h).toBeCloseTo(5);
        expect(name).toBe(variant);
      }
      for (const wanted of [1, 0.6, 0.14]) expect(glows).toContain(wanted);
    });
  }

  it('gives the two stations their own shape, and the same one every time', () => {
    const shape = (variant) => JSON.stringify(build(false, variant).points);
    expect(shape(0)).not.toBe(shape(1));
    expect(shape(0)).toBe(shape(0));
  });
});
