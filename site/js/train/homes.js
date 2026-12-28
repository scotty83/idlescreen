// The buildings and the boats as triangles, unpacked from what houses.js and boats.js hold.
import { HOUSES } from './houses.js';
import { BOATS } from './boats.js';

export const HOME_FLOATS = 8; // position (out from the window is +z), normal, place on the sheet

// The bank of earth a building on a slope stands on: level under it, and all round
// it running out into the slope, whose height the shader knows. Its place on the
// sheet says so instead: -1, and how far out it is, 0 at the edge of the level part
// and 1 where it is all slope.
export const BANK = { step: 1.2, porch: 8, run: 10 }; // metres level round the walls, the most of a front it carries, and how far it runs out
const SIDES = 24, RINGS = [0, 0.25, 0.5, 0.75, 1];
function bank({ wide, front }) {
  const out = [], a = wide + BANK.step, b = Math.min(front, BANK.porch) + BANK.step, at = (k, far) => {
    const t = k / SIDES * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t), round = 1 / (Math.abs(c) ** 4 + Math.abs(s) ** 4) ** 0.25;
    return [(a + far * BANK.run) * c * round, 0, (b + far * BANK.run) * s * round, 0, 1, 0, -1, far];
  };
  for (let k = 0; k < SIDES; k++) {
    out.push(0, 0, 0, 0, 1, 0, -1, -0.4, ...at(k, 0), ...at(k + 1, 0));
    for (let i = 1; i < RINGS.length; i++) {
      const p = at(k, RINGS[i - 1]), q = at(k + 1, RINGS[i - 1]), r = at(k, RINGS[i]), t = at(k + 1, RINGS[i]);
      out.push(...p, ...r, ...q, ...q, ...r, ...t);
    }
  }
  return out;
}

// Every model of a kind in one run of corners: `at`, and for each name
// where its triangles start, how many corners they have, and how many more its bank.
export const raiseHomes = (set) => raise(HOUSES[set], bank, set);
export const raiseBoats = () => raise(BOATS, () => []);
function raise({ size: [w, h], models }, under, islandSet) {
  const out = [], runs = {};
  for (const [name, model] of Object.entries(models)) {
    const bytes = Uint8Array.from(atob(model.faces), (c) => c.charCodeAt(0)), n = new Int16Array(bytes.buffer), first = out.length / HOME_FLOATS;
    for (let i = 0; i < n.length;) {
      const ring = Array.from({ length: n[i] }, (_, k) => { const a = i + 1 + k * 5; return [n[a] / 100, n[a + 2] / 100, n[a + 1] / 100, (n[a + 3] + 32768) / 16 / w, (n[a + 4] + 32768) / 16 / h]; });
      const normal = [0, 0, 0]; // out of the wall: its corners run against the clock from outside
      ring.forEach(([x, y, z], k) => { const [p, q, r] = ring[(k + 1) % ring.length]; normal[0] += (z - r) * (y + q); normal[1] += (x - p) * (z + r); normal[2] += (y - q) * (x + p); });
      const long = Math.hypot(...normal), up = normal.map((v) => v / long);
      for (let k = 2; k < ring.length; k++) for (const [x, y, z, u, v] of [ring[0], ring[k - 1], ring[k]]) out.push(x, y, z, ...up, u, v);
      i += 1 + ring.length * 5;
    }
    runs[name] = { first, count: out.length / HOME_FLOATS - first };
    out.push(...under(model));
    runs[name].bank = out.length / HOME_FLOATS - first - runs[name].count;
  }
  const islands = islandSet ? buildIslands(out, runs, islandSet.endsWith('-winter')) : null;
  return { at: new Float32Array(out), runs, islands };
}

// Bake the buildings and the skerry into one draw per island, once per ride.
// The terrace is level at y=2. Its outer rings dip below the water. Negative
// texture coordinates identify exposed rock (-2) and lighthouse paint (-3).
function buildIslands(out, runs, winter) {
  const islands = {};
  const snow = new Map();
  function building(name, x, z, size, turn) {
    const { first, count } = runs[name], c = Math.cos(turn), s = Math.sin(turn);
    for (let i = first * HOME_FLOATS; i < (first + count) * HOME_FLOATS; i += HOME_FLOATS) {
      const [a, y, b, nx, ny, nz, u, v] = out.slice(i, i + HOME_FLOATS);
      out.push(x + size * (c * a - s * b), 1.97 + size * y, z + size * (s * a + c * b),
        c * nx - s * nz, ny, s * nx + c * nz, u, v);
    }
  }
  function face(a, b, c, paint) {
    const [x, y, z] = b.map((v, i) => v - a[i]), [p, q, r] = c.map((v, i) => v - a[i]);
    const nx = y * r - z * q, ny = z * p - x * r, nz = x * q - y * p, len = Math.hypot(nx, ny, nz);
    for (const point of [a, b, c]) {
      // Adjacent rock triangles share ring points. Only the snow blanket
      // rounds their edges. Keep the tower and summer rock faceted.
      if (winter && !paint) {
        if (!snow.has(point)) snow.set(point, []);
        snow.get(point).push(out.length + 3);
      }
      out.push(...point, nx / len, ny / len, nz / len, paint ? -3 : -2, paint);
    }
  }
  // Rings run clockwise from above. Join each pair with outward facing facets.
  function join(inner, outer, paint = 0) {
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      face(inner[i], outer[j], outer[i], paint);
      if (inner[i] !== inner[j]) face(inner[i], inner[j], outer[j], paint);
    }
  }
  for (const name of ['cabin', 'beacon']) {
    const first = out.length / HOME_FLOATS, cabin = name === 'cabin';
    let ring = Array(32).fill([0, 2, 0]);
    for (const [width, depth, height, rough] of [[cabin ? 14 : 11, 5, 2, 0], [cabin ? 17 : 13, 7, 1.55, 0.45], [cabin ? 19 : 15, 8, 0.7, 0.58], [cabin ? 21 : 17, 9, -0.7, 0.45]]) {
      const next = ring.map((_, i) => {
        const t = i * Math.PI / 16, c = Math.cos(t), s = Math.sin(t);
        const radius = (1 + rough * (0.12 * Math.sin(5 * t) + 0.08 * Math.sin(11 * t))) / (c ** 4 + s ** 4) ** 0.25;
        return [width * c * radius, height + rough * Math.cos(9 * t + depth), depth * s * radius];
      });
      join(ring, next);
      ring = next;
    }
    if (cabin) {
      building('redhouse', 1.6, -0.6, 0.92, -0.13);
      building('storehouse', -8.6, 0.7, 0.63, 0.32);
    } else {
      building('whitehouse', 4.4, 0.8, 0.71, 0.20);
      // Finial, conical cap, lantern, gallery, tapered striped tower and plinth.
      let top = Array(16).fill([-4.4, 15.9, -0.5]);
      for (const [y, radius, paint] of [[15, 0.13, 3], [13.9, 1.73, 2], [13.7, 1.38, 3],
        [12.2, 1.38, 4], [12.1, 1.96, 3], [11.7, 1.96, 2], [11.5, 1.38, 3],
        [9, 1.61, 1], [6.9, 1.8, 2], [2.6, 2.2, 1], [2.6, 2.45, 3], [1.9, 2.45, 3]]) {
        const next = top.map((_, i) => [-4.4 + radius * Math.cos(i * Math.PI / 8), y, -0.5 + radius * Math.sin(i * Math.PI / 8)]);
        join(top, next, paint);
        top = next;
      }
    }
    islands[name] = { first, count: out.length / HOME_FLOATS - first };
  }
  for (const corners of snow.values()) {
    let x = 0, y = 0, z = 0;
    for (const i of corners) { x += out[i]; y += out[i + 1]; z += out[i + 2]; }
    const length = Math.hypot(x, y, z);
    for (const i of corners) { out[i] = x / length; out[i + 1] = y / length; out[i + 2] = z / length; }
  }
  return islands;
}
