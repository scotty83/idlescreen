// Two reusable landscapes. Group triangles into strips along the railway so
// even the walls, animals and equipment share one draw in each view.
import { VALLEY_HALF, VALLEY_FAR, STEP, FROM, ROW, fieldBend } from './valley.js';
import { rng } from './noise.js';

export const FARM_FLOATS = 12, STRIP = 40;

export function buildFarm(plan, winter) {
  const { ground, heights, yards, road, channel } = plan;
  const r = rng(37473), data = [], bins = Array.from({ length: 2 * VALLEY_HALF / STRIP }, () => []);
  const bin = u => bins[Math.floor((u + VALLEY_HALF) / STRIP)];
  const grid = heights();
  for (let i = 0; i < grid.length; i++) {
    const u = Math.floor(i / ROW) * STEP - VALLEY_HALF, d = FROM + i % ROW * STEP;
    const dx = ((grid[i - ROW] ?? grid[i]) - (grid[i + ROW] ?? grid[i])) / (2 * STEP);
    const dz = (grid[d < VALLEY_FAR ? i + 1 : i] - grid[d > FROM ? i - 1 : i]) / (2 * STEP);
    let drive = 90, yard = 90;
    for (const pad of yards) {
      const across = Math.abs(pad.u - u);
      drive = Math.min(drive, across);
      yard = Math.min(yard, Math.max(across - 40, Math.abs(pad.d - d) - 11));
    }
    data.push(u, grid[i], d, dx, 1, dz, d - road(u), drive, yard, -1, u - fieldBend(d), d - channel(u));
    if (u < VALLEY_HALF && d < VALLEY_FAR) {
      const j = i + ROW;
      bin(u).push(i, j, i + 1, j, j + 1, i + 1);
    }
  }
  let faces;
  function point(u, y, d, nx, ny, nz, colour) {
    const i = data.length / FARM_FLOATS;
    data.push(u, y, d, nx, ny, nz, 0, 0, 0, (colour >> 16) / 255, ((colour >> 8) & 255) / 255, (colour & 255) / 255);
    return i;
  }
  // Rings run across the depth of a hay roll or tyre. Tapered rings
  // give a rounded cross section to a grazing animal.
  function solid(u, y, d, w, h, depth, colour, sides = 4, round = false) {
    let last;
    for (const t of round ? [-1, -0.68, 0, 0.68, 1] : [-1, 1]) {
      const scale = round ? Math.sqrt(1 - t * t) : 1;
      const radius = sides === 4 ? Math.SQRT2 : 1;
      const start = data.length / FARM_FLOATS;
      for (let j = 0; j < sides; j++) {
        const angle = (j + 0.5) * 2 * Math.PI / sides;
        const x = radius * scale * Math.cos(angle), b = radius * scale * Math.sin(angle);
        point(u + w * x / 2, y + h * b / 2, d + t * depth / 2, x, b, -t, colour);
        const next = (j + 1) % sides;
        if (last != null) faces.push(last + j, start + j, start + next, last + j, start + next, last + next);
        if (!round && j >= 2) faces.push(start, start + j - 1, start + j);
      }
      last = start;
    }
  }
  for (const wall of stoneWalls(plan)) {
    let prev;
    for (const { u, y, d } of wall) {
      const top = y + 0.68 + r() * 0.29, start = data.length / FARM_FLOATS;
      for (const sign of [-1, 1]) {
        point(u + sign * 0.46, y - 0.45, d, sign, 0, 0, winter ? 0x707989 : 0x423e36);
        point(u + sign * 0.31, top, d, sign, 0.6, 0, winter ? 0xb2bfcb : 0x787468);
        point(u + sign * 0.31, top, d, 0, 1, 0, winter ? 0xd9e3ee : 0x958e7b);
      }
      if (prev != null) for (const [a, b] of [[0, 1], [2, 5], [4, 3]]) {
        bin(u).push(prev + a, prev + b, start + a, start + a, start + b, prev + b);
      }
      prev = start;
    }
  }
  if (!winter) {
    for (const { u, d, cattle } of plan.pasture) {
      const y = ground(u, d);
      if (y < 1.1) continue;
      faces = bin(u);
      // A foot of shade follows the surface, even on the sloping plots.
      const shade = point(u, y + 0.054, d, 0, 1, 0, 0x302b17);
      for (let k = 0; k < 8; k++) {
        const angle = Math.PI * k / 4, a = u + 1.33 * Math.cos(angle), b = d + 0.86 * Math.sin(angle);
        point(a, ground(a, b) + 0.043, b, 0, 1, 0, 0x585124);
        faces.push(shade, shade + k + 1, shade + (k + 1) % 8 + 1);
      }
      if (!cattle) {
        solid(u, y + 0.66, d, 1.64, 1.64, 1.6, 0xc19953, 10);
        solid(u, y + 0.66, d - 0.81, 1.28, 1.28, 0.03, 0xaa7e42, 10);
        continue;
      }
      const hide = r() < 0.48 ? 0x352c28 : 0x80432e, dir = r() < 0.5 ? -1 : 1;
      for (const leg of [-0.65, 0.65]) for (const z of [-0.27, 0.27]) {
        solid(u + leg + z * 0.28, y + 0.45, d + z, 0.18, 1.17, 0.16, hide);
      }
      solid(u, y + 1.12, d, 2.18, 1.02, 0.92, hide, 8, true);
      solid(u - 0.33 * dir, y + 1.11, d, 0.91, 1.06, 0.98, 0xe5ddc9, 7, true);
      solid(u + 0.93 * dir, y + 0.86, d, 0.68, 1.08, 0.64, hide, 7, true);
      solid(u + 1.24 * dir, y + 0.44, d, 0.66, 0.7, 0.51, hide, 7, true);
    }
    const u = yards[1].u - 25, d = road(u), y = ground(u, d);
    faces = bin(u);
    solid(u, y + 1.25, d, 3.9, 0.95, 1.76, 0xa63825);
    solid(u - 0.72, y + 2.06, d, 1.73, 1.59, 1.79, 0x344049);
    solid(u - 0.72, y + 2.91, d, 2.09, 0.22, 1.94, 0xe4d8bf);
    solid(u + 1.31, y + 2.16, d, 0.13, 1.19, 0.13, 0x262421);
    for (const side of [-1, 1]) for (const [x, size] of [[-1.08, 1.86], [1.43, 1.24]]) {
      solid(u + x, y + size * 0.45, d + side, size, size, 0.58, 0x211f1d, 10);
      solid(u + x, y + size * 0.45, d + side * 1.3, size * 0.56, size * 0.56, 0.06, 0xbc6243, 10);
    }
  }
  const offsets = [0];
  for (const strip of bins) offsets.push(offsets.at(-1) + strip.length);
  const index = new Uint16Array(offsets.at(-1));
  bins.forEach((strip, i) => index.set(strip, offsets[i]));
  return { at: new Float32Array(data), index, offsets };
}

// Leave breaks for the lane, farm entrances and river. A wall needs
// at least four spans of dry ground to make a useful field boundary.
export function* stoneWalls({ ground, channel, half, road, yards }) {
  for (let edge = -560; edge <= 336; edge += 112) {
    let wall = [];
    for (let d = 75; d < 302; d += 2.3) {
      const u = edge + fieldBend(d), y = ground(u, d);
      if (Math.abs(d - channel(u)) < half(u) + 9 || Math.abs(d - road(u)) < 5 || y < 1.5 ||
          yards.some(a => Math.abs(a.u - u) < 48 && Math.abs(a.d - d) < 19)) {
        if (wall.length >= 5) yield wall;
        wall = [];
      } else wall.push({ u, d, y });
    }
    if (wall.length >= 5) yield wall;
  }
}
