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
export const raiseHomes = (set) => raise(HOUSES[set], bank);
export const raiseBoats = () => raise(BOATS, () => []);
function raise({ size: [w, h], models }, under) {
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
  return { at: new Float32Array(out), runs };
}
