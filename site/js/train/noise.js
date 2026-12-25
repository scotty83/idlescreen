// The one noise field every landform is built from, held twice: as a texture the
// GPU shapes and lights the terrain with, and as the array the CPU reads to
// stand a house on that same ground. Smooth lattice noise that tiles, stored
// with its slope, because slopes interpolated by the GPU stay smooth where
// slopes differenced from interpolated heights come out in steps.

export const LATTICE = 64; // noise cells across the tile
export const SIZE = 256; // texels across the tile

// A small, fast, seedable generator (mulberry32), so a stretch of line looks
// the same every time it is built and in every test.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// r = height (about -0.7..0.7), g/b = its slope per lattice cell, a = 1.
export function buildNoise(seed = 7) {
  const rand = rng(seed);
  const gx = new Float32Array(LATTICE * LATTICE);
  const gy = new Float32Array(LATTICE * LATTICE);
  for (let i = 0; i < gx.length; i++) {
    const a = rand() * Math.PI * 2;
    gx[i] = Math.cos(a); gy[i] = Math.sin(a);
  }
  const at = (g, x, y) => g[(y % LATTICE) * LATTICE + (x % LATTICE)];
  const out = new Float32Array(SIZE * SIZE * 4);
  const step = LATTICE / SIZE;
  const height = (px, py) => {
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const fx = px - x0, fy = py - y0;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const xi = x0 + LATTICE, yi = y0 + LATTICE;
    const d = (ix, iy) => at(gx, xi + ix, yi + iy) * (fx - ix) + at(gy, xi + ix, yi + iy) * (fy - iy);
    const a = d(0, 0), b = d(1, 0), c = d(0, 1), e = d(1, 1);
    return a + u * (b - a) + v * (c - a) + u * v * (a - b - c + e);
  };
  const eps = 0.01;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const px = x * step, py = y * step, i = (y * SIZE + x) * 4;
      out[i] = height(px, py);
      out[i + 1] = (height(px + eps, py) - height(px - eps, py)) / (2 * eps);
      out[i + 2] = (height(px, py + eps) - height(px, py - eps)) / (2 * eps);
      out[i + 3] = 1;
    }
  }
  return out;
}

// Mip levels made here: a half-float texture can only build its own where the
// GPU can also render to one, which is an extension this need not depend on.
export function mips(base, size = SIZE) {
  const levels = [base];
  for (let n = size; n > 1; n >>= 1) {
    const src = levels[levels.length - 1], h = n >> 1;
    const dst = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 4; c++) {
      const p = (yy, xx) => src[(yy * n + xx) * 4 + c];
      dst[(y * h + x) * 4 + c] = (p(2 * y, 2 * x) + p(2 * y, 2 * x + 1) + p(2 * y + 1, 2 * x) + p(2 * y + 1, 2 * x + 1)) / 4;
    }
    levels.push(dst);
  }
  return levels;
}

// The GPU's bilinear, repeating read of the height channel. u, v in tiles.
export function sampleNoise(tex, u, v) {
  const x = u * SIZE - 0.5, y = v * SIZE - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const m = SIZE - 1, g = (i, j) => tex[((j & m) * SIZE + (i & m)) * 4];
  return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy)
    + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
}
