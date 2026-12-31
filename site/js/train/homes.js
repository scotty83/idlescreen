// The buildings and the boats as triangles, unpacked from what houses.js and boats.js hold.
import { HOUSES } from './houses.js';
import { cottageSoffits, dressCottage } from './cottages.js';
import { PORTS } from './harbours.js';
import { BOATS } from './boats.js';

// The repacked town sheets match this set of UVs. Keep the previous sheets at
// their original URLs for boards starting another ride before their next reload.
export const HOUSE_SHEETS = 'houses-v2';
export const HOME_FLOATS = 8; // position (out from the window is +z), normal, place on the sheet
// Centre of the extended skerry along its local x axis, also used by the shallows.
export const BEACON_OFFSET = 2.5;
// Glass between the gallery and the cap, in metres above the water.
export const LANTERN = { bottom: 15, top: 16.5 };
// Local to the cabin island, alongside the outer edge of the landing.
export const MOORING = { name: 'rowboat', x: 4.5, z: -14.2, size: 0.86, way: 1 };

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

// A roller out over the near quarter of the sjark. Pack the gear just
// before the hull so a working boat still takes one draw. The rope, net
// and corks use distance along the line instead of a texture coordinate.
function fishingGear(out) {
  function quad(a, b, c, d, kind) {
    for (const [x, y, z, along = 0] of [a, b, c, a, c, d]) out.push(x, y, z, 0, 0, -1, kind, along);
  }
  const arm = (x, y, z, width) => [[x - width, y, z], [x + width, y, z]];
  const [l, r] = arm(4.2, 2.94, -2.32, 0.12);
  for (const x of [2.9, 4.8]) {
    const [a, b] = arm(x, 0.92, -1.28, 0.09);
    quad(a, b, r, l, -20);
  }
  // Short hanging folds narrow toward the roller. Split the mesh at
  // the waterline so the boat can roll without lifting the trailing line.
  for (let j = 0; j < 24; j++) {
    const point = (s, y) => [0, y, 0, s];
    quad(point(j, 0.055), point(j + 1, 0.055), point(j + 1, -0.055), point(j, -0.055), -21);
    if (j < 5) {
      const fold = s => [-0.24 * s, -0.21 * s, 0.07 * s, s];
      quad(point(j, 0), point(j + 1, 0), fold(j + 1), fold(j), -22);
    }
  }
  for (let s = 0; s < 24; s += 3) {
    const p = (x, y) => [x, y, 0, s];
    quad(p(-0.2, 0), p(-0.12, 0.15), p(0.12, 0.15), p(0.2, 0), -23);
    quad(p(-0.2, 0), p(-0.12, -0.15), p(0.12, -0.15), p(0.2, 0), -23);
  }
}

function raise({ size: [w, h], models }, under, islandSet) {
  const out = [], runs = {};
  for (const [name, model] of Object.entries(models)) {
    const start = out.length / HOME_FLOATS;
    if (name === 'sjark') fishingGear(out);
    const porch = islandSet && dressCottage(out, name, islandSet.endsWith('-winter'));
    // Keep the soffits beside the shell even if the room texture fails.
    const roof = out.length / HOME_FLOATS;
    if (porch) cottageSoffits(out, name);
    const bytes = Uint8Array.from(atob(model.faces), (c) => c.charCodeAt(0)), n = new Int16Array(bytes.buffer), first = out.length / HOME_FLOATS;
    for (let i = 0; i < n.length;) {
      const ring = Array.from({ length: n[i] }, (_, k) => { const a = i + 1 + k * 5; return [n[a] / 100, n[a + 2] / 100, n[a + 1] / 100, (n[a + 3] + 32768) / 16 / w, (n[a + 4] + 32768) / 16 / h]; });
      const normal = [0, 0, 0]; // out of the wall: its corners run against the clock from outside
      ring.forEach(([x, y, z], k) => { const [p, q, r] = ring[(k + 1) % ring.length]; normal[0] += (z - r) * (y + q); normal[1] += (x - p) * (z + r); normal[2] += (y - q) * (x + p); });
      const long = Math.hypot(...normal), up = normal.map((v) => v / long);
      for (let k = 2; k < ring.length; k++) for (const [x, y, z, u, v] of [ring[0], ring[k - 1], ring[k]]) out.push(x, y, z, ...up, u, v);
      i += 1 + ring.length * 5;
    }
    runs[name] = { first, porch, detail: first - start, soffits: first - roof, count: out.length / HOME_FLOATS - first };
    out.push(...under(model));
    runs[name].bank = out.length / HOME_FLOATS - first - runs[name].count;
  }
  const lights = [];
  const islands = islandSet ? buildIslands(out, runs, islandSet.endsWith('-winter'), lights) : null;
  // Two bytes per vertex: when the lights come on, and how much sky
  // the glass catches. Use the original height even on a raised terrace.
  const lighting = islandSet ? new Uint8Array(2 * out.length / HOME_FLOATS) : null;
  if (runs.darkcabin) lights.push(['darkcabin', runs.darkcabin.first, 0]);
  for (const [name, start, dusk] of lights) {
    const { first, count } = runs[name];
    for (let i = 0; i < count; i++) {
      const offset = 2 * (start + i);
      lighting[offset] = dusk;
      if (name === 'darkcabin') {
        const y = out[(first + i) * HOME_FLOATS + 1];
        lighting[offset + 1] = Math.round(255 * (0.20 + 0.055 * Math.max(0, y)));
      }
    }
  }
  return { at: new Float32Array(out), runs, islands, lighting };
}

// Bake the buildings and the skerry into one draw per island, once per ride.
// The terrace is level at y=2. Its outer rings dip below the water. Negative
// texture coordinates identify rock (-2), lighthouse paint (-3) and the landing (-4).
function buildIslands(out, runs, winter, lights) {
  const islands = {};
  const snow = new Map();
  function building(name, x, z, size, turn, floor = 2) {
    const { first, count } = runs[name], c = Math.cos(turn), s = Math.sin(turn);
    for (let i = first * HOME_FLOATS; i < (first + count) * HOME_FLOATS; i += HOME_FLOATS) {
      const [a, y, b, nx, ny, nz, u, v] = out.slice(i, i + HOME_FLOATS);
      out.push(x + size * (c * a - s * b), floor - 0.03 + size * y, z + size * (s * a + c * b),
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
      out.push(...point, nx / len, ny / len, nz / len, paint > 4 ? -4 : paint ? -3 : -2, paint);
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
  // A landing on piles, with a pair of slatted fish boxes and cork floats.
  // The top of each post stands proud of the decking, even under snow.
  function timber(x, z, width, depth, low, high, paint = 5) {
    const ring = (y) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * width / 2, y, z + b * depth / 2]);
    const top = ring(high);
    join(top, ring(low), paint);
    face(top[0], top[2], top[1], paint);
    face(top[0], top[3], top[2], paint);
  }
  function landing() {
    // A fishing shed on the inshore end of the same deck. The dock,
    // shed and gear are omitted together on the smaller skerries.
    timber(-4.5, -11, 8.4, 2, 1.05, 1.46);
    timber(-5.6, -7.9, 5.8, 4.2, 1.05, 1.46);
    for (const x of [-8.3, -5.6, -2.9]) for (const z of [-11.75, -9.8, -6.1]) {
      timber(x, z, 0.28, 0.28, -0.5, z < -11 ? 1.8 : 1.2, 6);
    }
    timber(-5.6, -8, 4.9, 4, 1.46, 4.18, 12);
    for (const z of [-10, -6]) {
      const a = [-8.05, 4.18, z], b = [-3.15, 4.18, z], ridge = [-5.6, 5.55, z];
      if (z === -10) face(a, ridge, b, 12);
      else face(b, ridge, a, 12);
    }
    for (const side of [-1, 1]) {
      const eave = -5.6 + side * 2.76;
      const a = [-5.6, 5.55, -10.36], b = [eave, 4.01, -10.36];
      const c = [-5.6, 5.55, -5.7], d = [eave, 4.01, -5.7];
      const roof = side > 0 ? [a, c, d, b] : [b, d, c, a];
      face(roof[0], roof[1], roof[2], 13);
      face(roof[0], roof[2], roof[3], 13);
      const lower = ([x, y, z]) => [x, y - 0.18, z];
      const [left, right] = side > 0 ? [a, b] : [b, a];
      face(left, right, lower(right), 9);
      face(left, lower(right), lower(left), 9);
    }
    timber(-5.2, -10.05, 2.04, 0.14, 1.46, 3.77, 6);
    timber(-5.2, -10.16, 2.34, 0.18, 3.77, 3.93, 9);
    for (const x of [-6.22, -4.18]) timber(x, -10.13, 0.14, 0.14, 1.46, 3.77, 9);
    // Loops hung on a peg by the doors, with stacked fish boxes below.
    timber(-7.14, -10.15, 0.14, 0.32, 3.56, 3.72, 6);
    for (const r of [0.46, 0.28]) {
      const loop = radius => Array.from({ length: 12 }, (_, i) =>
        [-7.14 + radius * Math.cos(i * Math.PI / 6), 3.09 + 1.32 * radius * Math.sin(i * Math.PI / 6), -10.2]);
      join(loop(r - 0.12), loop(r), 14);
    }
    timber(-7.3, -10.87, 1.46, 0.96, 1.46, 2.02, 7);
    timber(-7.2, -10.82, 1.32, 0.94, 2.02, 2.53, 7);
    timber(7.8, -7.5, 1.9, 6, 1.12, 1.48);
    timber(4.5, -11, 9.6, 2, 1.05, 1.46);
    for (const x of [0, 3, 6, 9]) for (const z of [-10.2, -11.8]) {
      const rack = z === -10.2 && (x === 3 || x === 6);
      timber(x, z, 0.26, 0.26, -0.5, rack ? 3.92 : 1.86, 6);
    }
    for (const x of [7.1, 8.5]) timber(x, -8, 0.25, 0.25, -0.5, 1.8, 6);
    timber(1.2, -10.8, 1.5, 1, 1.46, 2.25, 7);
    timber(1.4, -10.8, 1.3, 0.9, 2.25, 2.92, 7);
    // A drying net hung between the taller piles. The foot sags further
    // than the cork line and gathers into folds just clear of the deck.
    const floats = [];
    // Leave diamond-shaped holes between the folds. At this distance
    // only three rows of heavy twine are resolvable.
    function knot(i, row) {
      const t = i / 12, sag = 4 * t * (1 - t), drop = row / 6;
      return [3 + 3 * t, 3.72 - 0.52 * sag - (1.23 + 0.33 * sag) * drop, -10.35 - drop * (i % 2) * 0.19];
    }
    function cord(a, b, width) {
      const l = [a[0], a[1] - width, a[2]], r = [b[0], b[1] - width, b[2]];
      face(a, b, r, 11); face(a, r, l, 11);
    }
    for (let i = 0; i <= 12; i++) {
      const top = knot(i, 0);
      if (i % 2) floats.push([top[0], top[1], -10.40, 0.135]);
      if (i === 0) continue;
      cord(knot(i - 1, 0), top, 0.11);
      for (let row = 0; row < 6; row++) {
        const up = (i + row) % 2;
        cord(knot(i - 1, row + up), knot(i, row + 1 - up), 0.17);
      }
    }
    // Three round wire pots stacked on the outer end. The small top
    // ring and broad weathered rim keep their silhouette at a distance.
    for (const [x, y] of [[6.94, 1.46], [8.14, 1.46], [7.54, 2.16]]) {
      const ring = (r, h) => Array.from({ length: 8 }, (_, k) =>
        [x + r * Math.cos(k * Math.PI / 4), y + h, -10.93 + r * Math.sin(k * Math.PI / 4)]);
      const rim = ring(0.52, 0.54), neck = ring(0.24, 0.70);
      join(rim, ring(0.58, 0), 11);
      join(neck, rim, 7);
      join(Array(8).fill([x, y + 0.57, -10.93]), neck, 6);
    }
    for (const x of [1.9, 2.45, 6.45]) floats.push([x, 1.72, -11.6, 0.26]);
    for (const [x, y, z, r] of floats) {
      const ring = Array.from({ length: 6 }, (_, i) => [x + r * Math.cos(i * Math.PI / 3), y, z + r * Math.sin(i * Math.PI / 3)]);
      join(Array(6).fill([x, y + r, z]), ring, 8);
      join(Array(6).fill([x, y - r, z]), ring.reverse(), 8);
    }
    // The hoist stays fixed to the pole. Subdivide only along the fly.
    timber(7.8, -4.6, 0.13, 0.13, 1.35, 11, 9);
    // 22 by 16 units, 12 cm apiece. HOUSES shades the cross in these units.
    const edge = (i, y) => [7.8 + i * 2.64 / 8, y, -4.6];
    for (let i = 0; i < 8; i++) {
      const a = edge(i, 10.8), b = edge(i + 1, 10.8), c = edge(i, 8.88), d = edge(i + 1, 8.88);
      face(a, b, c, 10); face(c, b, d, 10);
    }
  }
  for (const name of ['cabin', 'beacon']) {
    const first = out.length / HOME_FLOATS, cabin = name === 'cabin';
    let ring = Array(32).fill([0, 2, 0]);
    // Extend the level terrace under the keeper's house and its porch.
    // The tower and lantern keep their original position on the rock.
    const rings = cabin
      ? [[14, 5, 2, 0], [17, 7, 1.55, 0.45], [19, 8, 0.7, 0.58], [21, 9, -0.7, 0.45]]
      : [[14.5, 7.25, 2, 0], [16, 8.25, 1.55, 0.33], [17.5, 9.25, 0.7, 0.45], [19, 10, -0.7, 0.40]];
    for (const [width, depth, height, rough] of rings) {
      const next = ring.map((_, i) => {
        const t = i * Math.PI / 16, c = Math.cos(t), s = Math.sin(t);
        const radius = (1 + rough * (0.12 * Math.sin(5 * t) + 0.08 * Math.sin(11 * t))) / (c ** 4 + s ** 4) ** 0.25;
        return [(cabin ? 0 : BEACON_OFFSET) + width * c * radius, height + rough * Math.cos(9 * t + depth), depth * s * radius];
      });
      join(ring, next);
      ring = next;
    }
    let bare;
    if (cabin) {
      building('redhouse', 1.6, -0.6, 0.92, -0.13);
      building('storehouse', -8.6, 0.7, 0.63, 0.32);
      bare = out.length / HOME_FLOATS - first;
      landing();
    } else {
      building('whitehouse', 6.85, 0.32, 1.17, 0.09);
      // Finial, conical cap, lantern, gallery, tapered striped tower and plinth.
      let top = Array(16).fill([-4.4, 18.7, -0.5]);
      for (const [y, radius, paint] of [[17.8, 0.13, 3], [16.7, 1.73, 2], [LANTERN.top, 1.38, 3],
        [LANTERN.bottom, 1.38, 4], [14.9, 1.96, 3], [14.5, 1.96, 2], [14.3, 1.38, 3],
        [11, 1.61, 1], [8.3, 1.8, 2], [2.6, 2.2, 1], [2.6, 2.45, 3], [1.9, 2.45, 3]]) {
        const next = top.map((_, i) => [-4.4 + radius * Math.cos(i * Math.PI / 8), y, -0.5 + radius * Math.sin(i * Math.PI / 8)]);
        join(top, next, paint);
        top = next;
      }
    }
    islands[name] = { first, bare, count: out.length / HOME_FLOATS - first };
  }
  // Group the entire settlement in one run. The shelf under each group
  // of houses is level, with a broken rock skirt down to the water.
  function rock(x, z, width, depth, y) {
    // Round the lip of the taller hills, keeping the flat building sites intact.
    const hill = y > 7, sides = hill ? 48 : 32;
    let ring = Array(sides).fill([x, y, z]);
    const slope = hill ? [[0, y, 0], [2.8, y - 0.55, 0.48], [6, y - 3.5, 1.1], [9, -1, 0.8]]
      : [[0, y, 0], [3, y * 0.76, 0.6], [6, y * 0.33, 1], [9, -1, 0.8]];
    for (const [outward, high, rough] of slope) {
      const next = ring.map((_, i) => {
        const t = i * 2 * Math.PI / sides, c = Math.cos(t), s = Math.sin(t);
        const rim = 1 / (c ** 6 + s ** 6) ** (1 / 6);
        const edge = (y > 4 ? 0.4 : 0.76) * (outward + rough * (1.5 * Math.cos(7 * t + x) + Math.sin(11 * t + z)));
        return [x + (width + edge) * c * rim, high + rough * Math.cos(9 * t + z), z + (depth + edge) * s * rim];
      });
      join(ring, next);
      ring = next;
    }
  }
  function quay(left, right, z, access) {
    timber((left + right) / 2, z + 1.9, right - left, 3.8, 1.21, 1.63);
    timber(access, z + 11.9, 1.8, 16.2, 1.24, 1.64);
    for (let i = 5; i < 20; i += 3.5) timber(access, z + i, 0.42, 0.42, -0.4, 1.38, 6);
    const bays = Math.ceil((right - left) / 3);
    for (let i = 0; i <= bays; i++) {
      const x = left + (right - left) * i / bays;
      timber(x, z + 0.1, 0.34, 0.34, -0.4, i % 3 ? 1.5 : 2.1, 6);
      if (i % 9 === 1) {
        timber(x, z + 0.5, 0.17, 0.17, 1.63, 5.6, 6);
        timber(x, z + 0.5, 0.48, 0.48, 5.6, 6.2, 15);
      }
    }
  }
  for (const [name, port] of Object.entries(PORTS)) {
    // Put a different skyline at either end of the shared waterfront.
    // Both views are contiguous, so either can be drawn in one call.
    const kit = { rock, quay, timber, house(name, x, z, ...rest) {
      const from = out.length / HOME_FLOATS;
      building(name, x, z, ...rest);
      lights.push([name, from, 1 + Math.abs(Math.round(x * 137 + z * 79)) % 255]);
    } };
    const first = out.length / HOME_FLOATS;
    if (!port.ridge) { // the town is rare enough to keep a single skyline
      port.build(kit);
      islands[name] = { first, count: out.length / HOME_FLOATS - first, berths: port.berths };
      continue;
    }
    port.ridge(kit, false);
    const start = out.length / HOME_FLOATS;
    port.build(kit);
    const count = out.length / HOME_FLOATS - first;
    port.ridge(kit, true);
    const alternate = { first: start, count: out.length / HOME_FLOATS - start };
    islands[name] = { first, count, alternate, berths: port.berths };
  }
  for (const corners of snow.values()) {
    let x = 0, y = 0, z = 0;
    for (const i of corners) { x += out[i]; y += out[i + 1]; z += out[i + 2]; }
    const length = Math.hypot(x, y, z);
    for (const i of corners) { out[i] = x / length; out[i + 1] = y / length; out[i + 2] = z / length; }
  }
  return islands;
}
