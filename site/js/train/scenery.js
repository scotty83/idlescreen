// What stands beside the line, and where. The land is endless: it is cut into
// cells along the track, and each cell's contents are drawn from a generator
// seeded with that cell's number. Nothing is stored for a cell once it has
// passed, so a week of travel costs the same memory as a minute.
//
// Distances are metres. `x` runs along the track, `d` straight out from the
// window, and the train moves toward +x, so the view slides to the left.

import { ATLAS } from './atlas.js';
import { rng, sampleNoise, LATTICE } from './noise.js';

export const HALF_FOV = 0.53; // tan of half the horizontal view across the glass

export const ROUTES = {
  norway: { eye: 9, horizon: 0.56, seed: 1101 },
  midwest: { eye: 4.6, horizon: 0.63, seed: 2203 },
};

// ---- the shape of the land (mirrored in shaders.js, terrain()) ----

// Each entry is one read of the noise field: its rotation and scale as a
// (cos, sin) pair already divided down to tiles per metre. 0-5 are the
// mountains, 6 the shoreline, 7 which valleys open, 8 forest grain, 9 cloud
// shadow.
export const OCTAVES = (() => {
  const out = [];
  for (let i = 0; i < 6; i++) out.push([0.3 + i * 0.9, (1 / 2300) * 2.07 ** i]);
  out.push([0.2, 1 / 210], [0.7, 1 / 2700], [1.1, 1 / 15], [0.4, 1 / 850]);
  return out.map(([a, f]) => [Math.cos(a) * f / LATTICE, Math.sin(a) * f / LATTICE]);
})();

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Height of the far shore at a point, the same answer the vertex shader gives.
export function landHeight(noise, x, d) {
  const n = (i) => {
    const [c, s] = OCTAVES[i];
    return sampleNoise(noise, c * x - s * d, s * x + c * d);
  };
  const a = d - 320 - 150 * n(6) - 60 * n(2);
  const low = clamp(a * 0.15, -8, 48) - clamp(a * 0.15 - 20, 0, 28) ** 2 / 56;
  if (a < 40) return low;
  let ridge = 0;
  for (let i = 0, amp = 0.5; i < 6; i++, amp *= 0.36) ridge += amp * Math.max(0, 1 - 1.7 * Math.abs(n(i))) ** 2;
  const valley = clamp(0.78 + 1.75 * n(7), 0.10, 1.5);
  return low + smooth(40, 1700, a) * Math.min(d, 6500) * (0.02 + 0.195 * ridge) * valley;
}

// ---- fields (mirrored in shaders.js, field()) ----

export const FIELD = 320; // metres of track per field
export function fieldHash(cell, band) {
  let h = (Math.imul(cell, 73856093) ^ Math.imul(band, 19349663)) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}
export const wrapCell = (c) => ((c % 65536) + 65536) % 65536;
export const isCorn = (cell) => fieldHash(wrapCell(cell), 0) % 10 < 7;

// ---- the cards ----

const pick = (r, list) => list[Math.floor(r() * list.length)];

// The buildings of a Norwegian hamlet: how tall each stands, and whether it
// belongs on the water.
const HOMES = {
  whitehouse: [10], redhouse: [8.4], ochrehouse: [8], turfcabin: [6.6], boathouse: [7, true], church: [17],
  yellowhouse: [10.4], bluecabin: [7.4], storehouse: [7.8], greybarn: [6.8], greenhouse: [8.4], darkcabin: [7.4],
};
const draw = (r, from, n) => {
  const left = [...from], out = [];
  while (out.length < n && left.length) out.push(...left.splice(Math.floor(r() * left.length), 1));
  return out;
};
// Who stands in hamlet `i`: nobody twice, and nobody the hamlets on either side
// have. The even ones choose freely and the odd ones from what those two leave.
export function hamlet(i) {
  const r = rng((Math.imul(i, 0x9e3779b1) ^ 0x51ed) >>> 0), n = 2 + Math.floor(r() * 3);
  const all = Object.keys(HOMES);
  if (i % 2 === 0) return draw(r, all, n);
  const taken = [...hamlet(i - 1), ...hamlet(i + 1)];
  return draw(r, all.filter((name) => !taken.includes(name)), n);
}
export function farm(i) {
  const at = (n) => ((i % n) + n) % n;
  return { house: ['farmhouse', 'brickhouse', 'yellowfarm'][at(3)], barn: ['barn', 'whitebarn'][at(2)] };
}

// One lane of scenery: `len` metres per cell, and what a cell holds. Lanes are
// what keep the pace calm: nothing regular stands nearer than about 30 m, where
// it would flash past.
function lanes(route, noise) {
  const SPRUCE = ['spruce1', 'spruce2', 'spruce5', 'spruce1', 'spruce4', 'spruce2', 'spruce3', 'pine1', 'pine2', 'pine3'];
  const ground = (x, d) => landHeight(noise, x, d);
  if (route === 'norway') {
    return [
      // Forest along the far shore and up the first slopes.
      { len: 60, reach: 1300, fill(x0, r, put) {
        for (let i = 0; i < 58; i++) {
          const x = x0 + r() * 60, d = 225 + r() ** 1.3 * 800, h = ground(x, d);
          // Thick on the slopes, thinner on the meadows by the water.
          // and gathered into stands with open ground between them.
          const stand = sampleNoise(noise, x / 14000, d / 21000 + 0.31);
          if (h < 1.6 || h > 120 || r() < 0.12 - stand * 2.4 + (h < 9 ? 0.35 : 0)) continue;
          const birch = h < 14 && r() < 0.4;
          put(birch ? pick(r, ['birch1', 'birch2', 'birch3', 'birch4']) : pick(r, SPRUCE),
            x, d, h - 0.6, (birch ? 9 : 12) + r() * 8, 0.66 + r() * 0.30, h < 30);
        }
      } },
      // A hamlet at the waterline every so often.
      { len: 560, reach: 900, fill(x0, r, put, i) {
        if (r() < 0.25) return;
        const names = hamlet(i);
        let x = x0 + 100 + r() * 280;
        for (const name of names) {
          const [tall, onWater] = HOMES[name], up = onWater ? 0.7 : 2.4 + r() * 4.6;
          let d = 170;
          while (d < 620 && ground(x, d) < up) d += 3;
          put(name, x, d, ground(x, d) - 0.7, tall * (0.95 + r() * 0.1), 1, false, r() < 0.5);
          x += 17 + r() * 16;
        }
      } },
      // Birches on the near bank, in loose groups with open water between.
      { len: 70, reach: 60, fill(x0, r, put) {
        if (r() < 0.25) return;
        const at = x0 + r() * 60, n = 1 + Math.floor(r() * 3);
        for (let i = 0; i < n; i++) {
          const d = 31.2 + r() * 2.1;
          put(pick(r, ['near1', 'near2', 'near3', 'near4', 'near1', 'near3', 'nearspruce']), at + i * (3.4 + r() * 4.5), d, 3.5 - (d - 30) * 0.12, 8 + r() * 4, 0.94 + r() * 0.1);
        }
        if (r() < 0.6) put('nearbush', at + 9 + r() * 8, 31.2 + r() * 2, 3.2, 1.8 + r(), 1);
      } },
    ];
  }
  return [
    // The line of trees where the plain meets the sky.
    { len: 240, reach: 3600, fill(x0, r, put) {
      for (let i = 0; i < 3; i++) {
        if (r() < 0.42) continue;
        put(pick(r, ['hedge1', 'hedge2']), x0 + r() * 240, 1500 + r() * 1500, -0.5, 13 + r() * 9, 0.9);
      }
    } },
    // Hedgerows and single shade trees between the fields.
    { len: 320, reach: 1200, fill(x0, r, put) {
      const n = Math.floor(r() * 3);
      for (let i = 0; i < n; i++) put(pick(r, ['hedge1', 'hedge2', 'hedge1']), x0 + r() * 320, 520 + r() * 600, -0.4, 11 + r() * 5, 0.92);
      if (r() < 0.5) put(pick(r, ['oak', 'maple', 'cottonwood', 'elm']), x0 + r() * 320, 240 + r() * 260, -0.4, 13 + r() * 6, 0.96, true);
    } },
    // A farm: house under its trees, barn, and something tall. Now and then a
    // country church or a grain elevator stands there instead.
    { len: 900, reach: 700, fill(x0, r, put, i) {
      const what = r();
      if (what < 0.10) return;
      const x = x0 + 220 + r() * 420, d = 235 + r() * 130, side = r() < 0.5 ? -1 : 1;
      const flip = () => r() < 0.5;
      if (what < 0.20) {
        put('chapel', x, d, -0.2, 16, 1, false, flip());
        put(pick(r, ['oak', 'maple']), x - side * 19, d + 12, -0.4, 15, 0.95);
        put('elm', x + side * 24, d + 18, -0.4, 17, 0.95);
        put('shrub', x + side * 11, d - 4, -0.2, 2.2, 1);
        return;
      }
      if (what < 0.30) {
        put('elevator', x, d + 40, -0.2, 31, 1, false, flip());
        put('bins', x + side * 38, d + 34, -0.2, 14, 1, false, flip());
        put('machineshed', x - side * 40, d + 20, -0.2, 8, 1);
        return;
      }
      // Neighbours never share a house, nor a barn.
      const { house, barn } = farm(i);
      put(pick(r, ['oak', 'maple']), x - side * (30 + r() * 10), d + 16, -0.4, 15 + r() * 4, 0.95);
      if (r() < 0.8) put(pick(r, ['elm', 'cottonwood']), x + side * 5, d + 20, -0.4, 14 + r() * 4, 0.95);
      put(house, x - side * 16, d, -0.2, 11, 1, false, flip());
      put(barn, x + side * (22 + r() * 8), d - 4 + r() * 12, -0.2, 13, 1, false, flip());
      const tall = pick(r, ['silos', 'bins', 'silos', null]);
      if (tall) put(tall, x + side * (51 + r() * 6), d + 5, -0.2, tall === 'silos' ? 19 : 14, 1, false, flip());
      if (r() < 0.45) put('windmill', x - side * 58, d - 8, -0.2, 15, 1);
      if (r() < 0.6) put(pick(r, ['shed', 'machineshed']), x + side * (80 + r() * 10), d + 9, -0.2, 7, 1);
      put('shrub', x - side * 27, d - 5, -0.2, 2.6, 1);
    } },
    // Utility poles on a road out past the first field: a slow, even beat.
    { len: 62, reach: 200, fill(x0, r, put) {
      put('pole', x0 + 20, 142, -0.3, 10.5, 0.95);
      put('wire', x0 + 20 + 31, 141.9, 8.4, 1.75, 1);
    } },
  ];
}

export const CARD_FLOATS = 12; // x, y, d, height | u, v, w, h | width, shade, kind (0 picture, 1 wire, 2 ground shadow), hue
export const STAND_FLOATS = 8; // x, y, d, height | cos and sin of its turn, shade, hue
export const SOLID_TO = 620; // metres; past this a tree is too small to be seen turning, and stays a picture
const MAX_STANDS = 1100;
export const STRIP_FLOATS = 12; // x0, x1, d, y | height, u at x0, tiles per metre, corn? | tint, spare
const MAX_CARDS = 1400;
const MAX_STRIPS = 220;

// The scenery now in view, as two instance buffers written in place. `base` is
// the track position the x values are measured from: the shader only ever sees
// small numbers, however far the train has come.
//
// `solid` names the trees there is a 3D model for. Those are listed in
// `stands`, grouped by kind, with `runs` saying where each kind starts.
export function createScenery(route, noise, winter = false, solid = []) {
  const sprites = ATLAS[winter ? `${route}-winter` : route];
  const made = lanes(route, noise);
  const cells = made.map(() => new Map());
  const cards = new Float32Array(MAX_CARDS * CARD_FLOATS);
  const strips = new Float32Array(MAX_STRIPS * STRIP_FLOATS);
  const { seed } = ROUTES[route];
  const stands = new Float32Array(MAX_STANDS * STAND_FLOATS);
  const byKind = new Map(solid.map((name) => [name, []]));
  const view = { cards, strips, stands, runs: [], cardCount: 0, stripCount: 0, base: 0 };
  let built = null; // the 20 m step the buffers were last written for

  function contents(k, i) {
    const lane = made[k];
    const held = cells[k].get(i);
    if (held) return held;
    const list = [];
    lane.fill(i * lane.len, rng((Math.imul(i, 2654435761) ^ (seed + k * 7919)) >>> 0), (name, x, d, y, h, shade, grounded = false, flip = false) => {
      const wire = name === 'wire';
      const tree = d < SOLID_TO && byKind.has(name) ? name : null;
      const [u, v, w, th] = wire || !sprites[name] ? [0, 0, 0, 0] : sprites[name];
      const wide = wire ? lane.len : tree ? h * 0.8 : h * (w / th);
      // Something standing in the open throws a soft shadow away from the sun.
      if (grounded) list.push({ x: x + wide * 0.28, d, y: y - 0.5, h: 1.9, u: 0, v: 0, w: 0, th: 0, wide: (tree ? h * 0.55 : wide) * 1.5, shade: 1, kind: 2, hue: 0 });
      // A little warmer or cooler than its neighbours, and its own beat in the wind.
      list.push({ x, d, y, h, u: flip ? u + w : u, v, w: flip ? -w : w, th, wide, shade, kind: wire ? 1 : 0, hue: Math.abs((x * 7.31 + d * 3.17) % 2) - 1, tree, turn: Math.abs(x * 12.9898 + d * 4.1) % (2 * Math.PI) });
    }, i);
    cells[k].set(i, list);
    return list;
  }

  const strip = (x0, x1, d, y, h, tile, tint, phase, corn = 0) => {
    if (x1 <= x0 || view.stripCount >= MAX_STRIPS) return;
    const u = (x0 / tile + phase) % 1;
    strips.set([x0 - view.base, x1 - view.base, d, y, h, u, 1 / tile, corn, ...tint, 0], view.stripCount++ * STRIP_FLOATS);
  };

  function writeStrips(x) {
    view.stripCount = 0;
    if (route === 'norway') {
      for (const [d, y, h, p] of [[24.2, 3.9, 1.1, 0.15], [25.6, 3.9, 1.15, 0.5], [27.2, 3.85, 1.2, 0.87], [29, 3.72, 1.3, 0.27], [31, 3.5, 1.4, 0.71], [33.5, 3.2, 1.5, 0.43], [36.5, 2.8, 1.6, 0.62], [40, 2.2, 1.6, 0.1]]) {
        const k = 0.70 + (40 - d) * 0.017;
        strip(x - 60, x + 80, d, y, winter ? h * 0.62 : h, 9, [k * 0.92, k * 0.94, k * 0.86], p);
      }
      return;
    }
    // Nearest first, so that what each row hides is never drawn.
    strip(x - 60, x + 80, 24.5, -0.35, 1.05, 7, [0.95, 0.96, 0.88], 0.6);
    strip(x - 60, x + 80, 26, -0.5, 1.25, 8, [0.86, 0.88, 0.8], 0.2);
    // The near field as rows of cards: corn, or ripe wheat.
    const rows = [];
    for (let d = 27.5; d < 126; d *= 1.052) rows.push(d);
    for (let i = 0; i < rows.length; i++) {
      const d = rows[i], half = d * HALF_FOV * 1.1 + 24;
      for (let c = Math.floor((x - half) / FIELD); c <= Math.floor((x + half) / FIELD); c++) {
        const corn = isCorn(c), k = 0.80 + 0.2 * (i * 7 % 5) / 4;
        // Ragged ends, and tassels that lose their orange with distance.
        const far = Math.min(1, i / rows.length * 1.5), a = 4 + i * 11 % 7 * 0.6, b = 4 + i * 5 % 7 * 0.6;
        strip(Math.max(x - half, c * FIELD + a), Math.min(x + half, (c + 1) * FIELD - b), d, corn ? -0.3 + 0.3 * ((i * 5 % 7) / 6) : -0.35, corn ? 2.75 : 1.35, corn ? 6.4 : 5.5,
          corn ? [k * (0.95 - 0.23 * far), k * (0.95 + 0.03 * far), k * 0.86] : [k * 1.24, k * 1.02, k * 0.70], i * 0.377, corn ? 1 : 0);
      }
    }
  }

  // Bring the buffers up to track position `x`. Answers true when they changed.
  function update(x) {
    const step = Math.floor(x / 20);
    if (step === built) return false;
    built = step;
    view.base = step * 20;
    const seen = [];
    for (const list of byKind.values()) list.length = 0;
    made.forEach((lane, k) => {
      const half = lane.reach * HALF_FOV * 1.08 + 60;
      const from = Math.floor((x - half) / lane.len), to = Math.floor((x + half + 20) / lane.len);
      for (const i of cells[k].keys()) if (i < from || i > to) cells[k].delete(i);
      for (let i = from; i <= to; i++) {
        for (const c of contents(k, i)) {
          if (Math.abs(c.x - x) < c.d * HALF_FOV * 1.08 + c.wide + 24) (c.tree ? byKind.get(c.tree) : seen).push(c);
        }
      }
    });
    seen.sort((a, b) => b.d - a.d);
    view.cardCount = Math.min(seen.length, MAX_CARDS);
    for (let i = 0; i < view.cardCount; i++) {
      const c = seen[seen.length - view.cardCount + i], o = i * CARD_FLOATS;
      cards[o] = c.x - view.base; cards[o + 1] = c.y; cards[o + 2] = c.d; cards[o + 3] = c.h;
      cards[o + 4] = c.u; cards[o + 5] = c.v; cards[o + 6] = c.w; cards[o + 7] = c.th;
      cards[o + 8] = c.wide; cards[o + 9] = c.shade; cards[o + 10] = c.kind; cards[o + 11] = c.hue;
    }
    let n = 0;
    view.runs = [];
    for (const [name, list] of byKind) {
      const from = n;
      list.sort((a, b) => a.d - b.d); // nearest first: what it hides is never shaded
      for (const c of list) {
        if (n >= MAX_STANDS) break;
        stands.set([c.x - view.base, c.y, c.d, c.h, Math.cos(c.turn), Math.sin(c.turn), c.shade, c.hue], n++ * STAND_FLOATS);
      }
      if (n > from) view.runs.push({ name, from, count: n - from, d: list[0].d });
    }
    view.runs.sort((a, b) => a.d - b.d);
    writeStrips(x);
    return true;
  }

  return { view, update, cellsHeld: () => cells.reduce((n, m) => n + m.size, 0) };
}
