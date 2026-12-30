import { describe, expect, it } from 'vitest';
import { signal, snowFence, maintenance } from '../site/js/train/lineside.js';

function smokeBuilder() {
  const calls = [];
  const bounds = {
    minX: Infinity, maxX: -Infinity,
    minY: Infinity, maxY: -Infinity,
    minZ: Infinity, maxZ: -Infinity,
  };
  let triangles = 0;
  let twoSidedFaceTriangles = 0;
  const glows = new Set();

  const include = (x, y, z) => {
    expect(Number.isFinite(x)).toBe(true);
    expect(Number.isFinite(y)).toBe(true);
    expect(Number.isFinite(z)).toBe(true);
    if (x < bounds.minX) bounds.minX = x;
    if (x > bounds.maxX) bounds.maxX = x;
    if (y < bounds.minY) bounds.minY = y;
    if (y > bounds.maxY) bounds.maxY = y;
    if (z < bounds.minZ) bounds.minZ = z;
    if (z > bounds.maxZ) bounds.maxZ = z;
  };

  const checkColorAndGlow = (color, glow) => {
    expect(Number.isInteger(color)).toBe(true);
    expect(color).toBeGreaterThanOrEqual(0);
    expect(color).toBeLessThanOrEqual(0xffffff);
    expect(Number.isFinite(glow)).toBe(true);
    expect(glow === -1 || glow >= 0).toBe(true);
    glows.add(glow);
  };

  const mesh = {
    box(x, y, z, w, h, d, color, glow = 0) {
      checkColorAndGlow(color, glow);
      expect(w).toBeGreaterThan(0);
      expect(h).toBeGreaterThan(0);
      expect(d).toBeGreaterThan(0);
      include(x - w * 0.5, y - h * 0.5, z - d * 0.5);
      include(x + w * 0.5, y + h * 0.5, z + d * 0.5);
      triangles += 12;
      twoSidedFaceTriangles += 12;
      calls.push({ type: 'box', x, y, z, w, h, d, color, glow });
    },
    face(points, color, glow = 0) {
      checkColorAndGlow(color, glow);
      expect(Array.isArray(points)).toBe(true);
      expect(points.length).toBeGreaterThanOrEqual(3);
      for (const p of points) {
        expect(p).toHaveLength(3);
        include(p[0], p[1], p[2]);
      }
      // Verify non-degenerate, planar, and convex polygon.
      const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const cross = (u, v) => [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      const e0 = sub(points[1], points[0]);
      const e1 = sub(points[2], points[0]);
      const n = cross(e0, e1);
      const nLen = Math.hypot(...n);
      expect(nLen).toBeGreaterThan(1e-6);
      const unitN = n.map((v) => v / nLen);
      for (let i = 0; i < points.length; i++) {
        // Planarity check: every vertex lies in the plane of (p0, p1, p2).
        const dist = Math.abs(dot(sub(points[i], points[0]), unitN));
        expect(dist).toBeLessThan(1e-4);
        // Convexity check: all edge turns agree in sign with unitN.
        const a = points[i];
        const b = points[(i + 1) % points.length];
        const c = points[(i + 2) % points.length];
        const turn = dot(cross(sub(b, a), sub(c, b)), unitN);
        expect(turn).toBeGreaterThanOrEqual(-1e-6);
      }
      triangles += points.length - 2;
      twoSidedFaceTriangles += 2 * (points.length - 2);
      calls.push({ type: 'face', points, color, glow });
    },
    beam(a, b, width, color, glow = 0) {
      checkColorAndGlow(color, glow);
      expect(a).toHaveLength(3);
      expect(b).toHaveLength(3);
      expect(width).toBeGreaterThan(0);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      expect(len).toBeGreaterThan(0.05);
      const half = width * 0.5;
      for (const p of [a, b]) {
        include(p[0] - half, p[1] - half, p[2] - half);
        include(p[0] + half, p[1] + half, p[2] + half);
      }
      triangles += 12;
      twoSidedFaceTriangles += 12;
      calls.push({ type: 'beam', a, b, width, color, glow });
    },
  };

  return {
    mesh,
    summary() {
      return { calls, bounds, triangles, twoSidedFaceTriangles, glows };
    },
  };
}

const MODELS = [
  { name: 'signal', fn: signal, maxX: 4, maxZ: 4 },
  { name: 'snowFence', fn: snowFence, maxX: 19, maxZ: 4 },
  { name: 'maintenance', fn: maintenance, maxX: 10, maxZ: 4 },
];

describe('lineside 3D trackside equipment', () => {
  for (const { name, fn, maxX, maxZ } of MODELS) {
    describe(name, () => {
      for (const winter of [false, true]) {
        for (const variant of [0, 1]) {
          it(`builds valid geometry within bounds and triangle budget (winter=${winter}, variant=${variant})`, () => {
            const b = smokeBuilder();
            fn(b.mesh, winter, variant);
            const { calls, bounds, triangles } = b.summary();

            expect(calls.length).toBeGreaterThan(10);
            expect(triangles).toBeLessThanOrEqual(1600);

            expect(bounds.minX).toBeGreaterThanOrEqual(-maxX);
            expect(bounds.maxX).toBeLessThanOrEqual(maxX);
            expect(bounds.minZ).toBeGreaterThanOrEqual(-maxZ);
            expect(bounds.maxZ).toBeLessThanOrEqual(maxZ);

            // Supports must be sunk below ground level.
            expect(bounds.minY).toBeLessThan(-0.35);
            expect(bounds.maxY).toBeGreaterThan(2.0);

            // No two differently-colored boxes should share overlapping coplanar faces (z-fighting).
            const boxes = calls.filter((c) => c.type === 'box').map((c) => ({
              x0: c.x - c.w * 0.5, x1: c.x + c.w * 0.5,
              y0: c.y - c.h * 0.5, y1: c.y + c.h * 0.5,
              z0: c.z - c.d * 0.5, z1: c.z + c.d * 0.5,
              color: c.color, glow: c.glow,
            }));
            const eps = 1e-4;
            for (let i = 0; i < boxes.length; i++) {
              for (let j = i + 1; j < boxes.length; j++) {
                const a = boxes[i], bb = boxes[j];
                if (a.color === bb.color && a.glow === bb.glow) continue;
                const ox = Math.min(a.x1, bb.x1) - Math.max(a.x0, bb.x0);
                const oy = Math.min(a.y1, bb.y1) - Math.max(a.y0, bb.y0);
                const oz = Math.min(a.z1, bb.z1) - Math.max(a.z0, bb.z0);
                if (ox > 0.002 && oy > 0.002) {
                  expect(Math.abs(a.z0 - bb.z0) < eps || Math.abs(a.z1 - bb.z1) < eps).toBe(false);
                }
                if (ox > 0.002 && oz > 0.002) {
                  expect(Math.abs(a.y0 - bb.y0) < eps || Math.abs(a.y1 - bb.y1) < eps).toBe(false);
                }
                if (oy > 0.002 && oz > 0.002) {
                  expect(Math.abs(a.x0 - bb.x0) < eps || Math.abs(a.x1 - bb.x1) < eps).toBe(false);
                }
              }
            }
          });
        }
      }

      it('adds winter snow caps and differentiates variants deterministically', () => {
        const s0a = smokeBuilder(); fn(s0a.mesh, false, 0);
        const s0b = smokeBuilder(); fn(s0b.mesh, false, 0);
        const w0 = smokeBuilder(); fn(w0.mesh, true, 0);
        const s1 = smokeBuilder(); fn(s1.mesh, false, 1);
        const w1 = smokeBuilder(); fn(w1.mesh, true, 1);

        expect(s0a.summary().calls).toEqual(s0b.summary().calls);
        expect(w0.summary().triangles).toBeGreaterThan(s0a.summary().triangles);
        expect(w1.summary().triangles).toBeGreaterThan(s1.summary().triangles);
        expect(s0a.summary().calls).not.toEqual(s1.summary().calls);
      });
    });
  }

  it('gives signal a restrained self-lit green aspect (glow=-1)', () => {
    for (const variant of [0, 1]) {
      const b = smokeBuilder();
      signal(b.mesh, false, variant);
      const { calls, glows } = b.summary();
      expect(glows.has(-1)).toBe(true);
      const lit = calls.filter((c) => c.glow === -1);
      expect(lit.length).toBeGreaterThanOrEqual(1);
      for (const c of lit) {
        const r = (c.color >> 16) & 0xff;
        const g = (c.color >> 8) & 0xff;
        const bl = c.color & 0xff;
        expect(g).toBeGreaterThan(r + 60);
        expect(g).toBeGreaterThan(bl + 40);
        expect(g).toBeLessThan(220); // restrained, not garish neon 0x00ff00
      }
    }
  });

  it('gives snowFence rear structural braces via mesh.beam and wide trackside span', () => {
    for (const variant of [0, 1]) {
      const b = smokeBuilder();
      snowFence(b.mesh, true, variant);
      const { calls, bounds } = b.summary();
      expect(calls.filter((c) => c.type === 'beam').length).toBeGreaterThanOrEqual(10);
      expect(bounds.maxX - bounds.minX).toBeGreaterThan(28);
    }
  });

  it('joins the snowy hut slopes along one uneven crest with tapered ends', () => {
    for (const [variant, ridgeZ] of [[0, 0.25], [1, 0.30]]) {
      const b = smokeBuilder();
      maintenance(b.mesh, true, variant);
      const snow = b.summary().calls.filter(c => c.type === 'face' && c.color === 0xe6ecf2);
      const crest = side => new Map(snow.filter(c => c.points.some(p => side * (p[2] - ridgeZ) > 0))
        .flatMap(c => c.points.filter(([, y, z]) => y > 4 && z === ridgeZ).map(([x, y]) => [x, y])));
      const front = crest(-1);
      expect(front).toEqual(crest(1));
      const heights = [...front].sort(([a], [b]) => a - b).map(([, y]) => y);
      expect(new Set(heights.slice(1, -1)).size).toBeGreaterThan(3);
      expect(Math.max(heights[0], heights.at(-1))).toBeLessThan(Math.max(...heights) - 0.1);
    }
  });

  it('gives maintenance hut a bright lamp (1), lit windows (0.6), and subtle light pools (0.14)', () => {
    for (const winter of [false, true]) {
      for (const variant of [0, 1]) {
        const b = smokeBuilder();
        maintenance(b.mesh, winter, variant);
        const { glows } = b.summary();
        expect(glows.has(1)).toBe(true);
        expect(glows.has(0.6)).toBe(true);
        expect(glows.has(0.14)).toBe(true);
      }
    }
  });
});
