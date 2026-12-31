// Static lineside models. All the parts of a site share one draw, including
// the lettering. Coordinates are metres from the middle of the site.
import { SIDING_LEAD, SIDING_START, SIDING_RADIUS } from './ride.js';
import { station } from './stations.js';
import { maintenance, signal, snowFence } from './lineside.js';

export const RAIL_FLOATS = 9; // xyz, rgb, emission, sign or roof UV
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
const scaled = (v, length) => {
  const k = length / Math.hypot(...v);
  return v.map(x => x * k);
};

// A timber farm crossing. The end sills and stone cheeks sink into
// the level shoulders of the brook, with open space below the joists.
function footbridge({ box, beam, face }, winter, variant) {
  const rail = variant ? 0x916b50 : 0x786153, cap = winter ? 0xe5ecf5 : 0x998472;
  for (const side of [-1, 1]) {
    for (let layer = 0; layer < 3; layer++) {
      for (let i = 0; i < 4; i++) box(side * (4.72 + 0.12 * (layer & 1)), -0.74 + layer * 0.34, i - 1.5,
        1.36, 0.33, 0.98, [0x605b54, 0x756e65, 0x514e4a][(i + layer) % 3]);
    }
    box(0, 0.12, side * 1.26, 11.6, 0.39, 0.31, 0x46352b);
    const z = side * 1.39;
    for (let i = -3; i <= 3; i++) box(i * 1.9, 0.83, z, 0.16, 1.48, 0.16, rail);
    for (let i = -3; i < 3; i++) {
      const a = i * 1.9, b = a + 1.9;
      beam([a, 0.54, z], [b, 1.42, z], 0.105, rail);
      if (!variant) beam([a, 1.42, z], [b, 0.54, z], 0.105, rail);
    }
    box(0, 1.53, z, 11.76, 0.14, 0.2, rail);
    box(0, 1.63, z, 11.8, 0.075, 0.24, cap);
    const x = side * 5.85, end = side * 8.4;
    for (const z of [-1.55, 1.55]) beam([x, 0.36, z], [end, -0.34, z], 0.17, rail);
    const top = winter ? 0.52 : 0.445;
    face([[x, top, -1.63], [x, top, 1.63], [end, -0.26, 1.63], [end, -0.26, -1.63]], cap);
  }
  for (let i = -19; i <= 19; i++) box(i * 0.3, 0.37, 0, 0.294, 0.15, 3.25, i % 3 ? rail : 0x846e5b);
  if (winter) box(0, 0.48, 0, 11.74, 0.08, 3.28, cap);
}

// A lane winds down the bank. The barrier is already down throughout
// the pass, with a fixed rest for the far end and a weighted heel.
function level({ box, beam, face }, winter, variant) {
  const side = variant ? -1 : 1, red = 0xb32921, white = 0xeee9d9, steel = 0x565a58;
  const x = side * 2.9;
  box(x, 0.42, -1, 0.68, 1.65, 0.68, steel);
  box(x, 1.18, -1, 0.53, 0.54, 0.52, 0xb18b43);
  box(x + side * 0.54, 1.25, -1.36, 1.15, 0.35, 0.24, steel);
  box(-x, 0.46, -1.36, 0.17, 1.42, 0.17, white);
  for (let j = 0; j < 11; j++) {
    box(x - side * (j + 0.5) * 0.54, 1.25, -1.36, 0.54, 0.21, 0.13, j % 2 ? white : red);
  }
  if (winter) box(-side * 0.07, 1.38, -1.36, 5.94, 0.055, 0.15, 0xe4edf6);
  for (const s of [-1, 1]) {
    const post = s * 3.24;
    box(post, 1.52, 0, 0.14, 4.18, 0.14, 0x929393);
    box(post, 2.48, -0.15, 0.64, 0.72, 0.19, 0x252828);
    box(post, 2.83, -0.31, 0.66, 0.06, 0.36, steel);
    // A repeater faces the train. The primary light faces oncoming traffic.
    box(post, 2.48, 0.15, 0.64, 0.72, 0.19, 0x252828);
    for (const z of [-0.26, 0.26]) {
      const lens = Array.from({ length: 14 }, (_, i) => {
        const angle = i * Math.PI / 7;
        return [post + 0.19 * Math.cos(angle), 2.48 + 0.19 * Math.sin(angle), z];
      });
      face(lens, 0xff3219, -1, lens.map(() => [-1, 3]));
    }
    for (const dir of [-1, 1]) {
      const z = -0.27 - dir * 0.1;
      beam([post - 0.82, 3.54 - dir * 0.47, z], [post + 0.82, 3.54 + dir * 0.47, z], 0.18, red);
      beam([post - 0.63, 3.54 - dir * 0.36, z - 0.045], [post + 0.63, 3.54 + dir * 0.36, z - 0.045], 0.13, white);
    }
    for (const z of [2, 5, 8]) {
      const top = 0.88 - z * 0.10 - Math.max(0, z - 4) * 0.057;
      box(s * 2.85, top - 0.76, z, 0.16, 1.52, 0.16, steel);
      box(s * 2.85, top, z, 0.19, 0.13, 0.19, white);
      if (z < 8) beam([s * 2.76, top - 0.29, z], [s * 2.76, top - (z === 2 ? 0.647 : 0.761), z + 3], 0.15, 0x858888);
    }
  }
}

// A short spur. The approach curves under the window, away from the
// stop blocks. Only the visible sides of the wheels need hubs and rims.
function siding({ box, beam, face }, winter, variant) {
  const way = variant ? -1 : 1, iron = 0x303336, rust = 0x684337, snow = 0xe3ebf6;
  const fill = winter ? 0xb9c4cf : 0x645e58;
  box(0, -0.29, 0, 32, 0.76, 3.5, fill);
  // Sweep ballast, sleepers and rails around a 42 m radius to the points.
  const angle = Math.asin((SIDING_LEAD - SIDING_START) / SIDING_RADIUS);
  const track = (i, across, y) => {
    if (i <= 0) return [way * (SIDING_START + i), y, across];
    const a = i * angle / 36, r = SIDING_RADIUS + across;
    return [way * (SIDING_START + r * Math.sin(a)), y, r * Math.cos(a) - SIDING_RADIUS];
  };
  for (let i = 0; i < 36; i += 3) {
    for (const [[a, h], [b, k]] of [[[-2, -0.67], [-1.75, 0.09]], [[-1.75, 0.09], [1.75, 0.09]], [[1.75, 0.09], [2, -0.67]]]) {
      face([track(i, a, h), track(i, b, k), track(i + 3, b, k), track(i + 3, a, h)], fill);
    }
  }
  for (let i = -31; i < 36; i++) {
    const a = track(i - 0.12, -1.3, 0.21), b = track(i + 0.12, -1.3, 0.21);
    const c = track(i + 0.12, 1.3, 0.21), d = track(i - 0.12, 1.3, 0.21);
    face([a, b, c, d], 0x503d32);
    // Embed the visible end and flanks in the ballast.
    const near = track(i - 0.12, -1.3, 0.06), far = track(i + 0.12, -1.3, 0.06);
    face([a, b, far, near], 0x382a21);
    face([b, c, track(i + 0.12, 1.3, 0.06), far], 0x382a21);
    face([a, d, track(i - 0.12, 1.3, 0.06), near], 0x382a21);
  }
  for (const s of [-1, 1]) {
    const z = s * 0.73;
    box(0, 0.29, z, 32, 0.18, 0.14, 0x676462);
    for (let i = 0; i < 36; i += 3) beam(track(i, z, 0.29), track(i + 3, z, 0.29), 0.18, 0x676462);
    beam([-way * 15.8, 0.35, z], [-way * 14, 1.46, z], 0.22, iron);
    box(-way * 14, 0.89, z, 0.25, 1.17, 0.22, iron);
  }
  box(-way * 14, 1.46, 0, 0.33, 0.35, 2.8, 0x9a3428);
  box(0, 1.27, 0, 1.6, 0.19, 0.24, iron);
  for (const x of [-5.35, 5.35]) {
    box(x, 1.34, 0, 9.9, 0.34, 2.76, iron);
    box(x, 1.52, 0, 9.94, 0.14, 2.85, rust);
    for (const end of [-1, 1]) {
      // Pairs of buffers meet between the wagons.
      for (const s of [-1, 1]) box(x + 5.14 * end, 1.36, s * 0.92, 0.42, 0.29, 0.34, iron);
      const axle = x + 3.35 * end;
      for (const s of [-1, 1]) {
        for (const off of [-0.71, 0.71]) {
          const rim = depth => Array.from({ length: 12 }, (_, i) => {
            const a = i * Math.PI / 6;
            return [axle + off + 0.42 * Math.cos(a), 0.8 + 0.42 * Math.sin(a), s * depth];
          });
          // The far wheels are seen through the chassis in silhouette.
          if (s > 0) {
            face(rim(0.73), iron);
          } else {
            const a = rim(0.82), b = rim(0.64);
            face(a, iron);
            for (let i = 0; i < a.length; i++) {
              const j = (i + 1) % a.length;
              face([a[i], a[j], b[j], b[i]], 0x595854);
            }
            box(axle + off, 0.8, s * 0.96, 0.28, 0.28, 0.29, 0x525050);
          }
        }
        box(axle, 0.92, s * 0.91, 2.14, 0.39, 0.14, iron);
      }
    }
    if (x * way > 0) {
      // Two bunks of short logs. Keep the cut ends at the outside and
      // shade the packed interior instead of drawing hidden bark.
      for (const bunk of [-1, 1]) {
        box(x + bunk * 2.35, 2.53, 0.19, 4.24, 1.74, 2.06, 0x473324);
        for (let row = 0; row < 5; row++) for (let n = 0; n < 6 - row % 2; n++) {
          const y = 1.8 + row * 0.365, z = (n - 2.5 + 0.5 * (row % 2)) * 0.42;
          const dx = (n === 0 ? 0.16 : 0.035) * Math.sin(n * 3.5 + row * 2);
          const ring = end => Array.from({ length: 8 }, (_, j) => {
            const a = j * Math.PI / 4;
            return [x + dx + bunk * 2.35 + end * 2.16, y + Math.cos(a) * 0.21, z + Math.sin(a) * 0.21];
          });
          const a = ring(-1), b = ring(1);
          face(bunk < 0 ? a : b, 0xc69a66);
          if (n === 0) face(bunk < 0 ? b : a, 0x957452);
          else face([a[0], a[4], b[4], b[0]], 0x473324);
          const bark = [0x70503b, 0x886040, 0x523d2d][(n + row) % 3];
          for (let i = 0; i < 8; i++) {
            const top = row === 4 && (i < 2 || i >= 6);
            if (!top && !(n === 0 && i >= 4) && !(row === 0 && i >= 2 && i < 6)) continue;
            const j = (i + 1) % 8;
            face([a[i], a[j], b[j], b[i]], winter && top && (i === 0 || i === 7) ? snow : bark);
          }
        }
      }
      for (const offset of [-3.9, -1.4, 1.4, 3.9]) for (const s of [-1, 1]) {
        box(x + offset, 2.56, 1.33 * s, 0.14, 2.25, 0.13, rust);
      }
      for (const off of [-2.6, 2.6]) {
        box(x + off, 3.48, 0, 0.09, 0.05, 2.6, iron);
        for (const s of [-1, 1]) box(x + off, 2.48, s * 1.28, 0.09, 2.0, 0.05, iron);
      }
    } else {
      const wood = variant ? 0x824936 : 0x953f32;
      box(x, 2.94, 0, 9.68, 2.72, 2.69, wood);
      for (const s of [-1, 1]) {
        for (let i = 0; i < 4; i++) box(x + s * (1.68 + 1.03 * i), 2.94, -1.37, 0.095, 2.72, 0.09, rust);
        beam([x + 1.68 * s, 1.65, -1.41], [x + 4.77 * s, 4.24, -1.41], 0.1, rust);
        box(x + 4.87 * s, 2.95, 0, 0.09, 2.7, 0.11, rust);
      }
      box(x, 2.93, -1.42, 3.24, 2.64, 0.13, 0x803a30);
      for (const y of [1.69, 2.85, 4.18]) box(x, y, -1.51, 3.27, 0.09, 0.08, iron);
      box(x - 1.37, 2.59, -1.59, 0.065, 0.86, 0.07, 0xd3b77f);
      // Shallow barrel roof with snow following the crown.
      const crown = i => [4.62 - 0.016 * i * i, 0.37 * i];
      for (let i = -4; i < 4; i++) {
        const [y, z] = crown(i), [h, d] = crown(i + 1);
        face([[x - 4.97, y, z], [x + 4.97, y, z], [x + 4.97, h, d], [x - 4.97, h, d]], winter ? snow : iron);
        for (const t of [-1, 1]) {
          const edge = x + t * 4.97;
          face([[edge, y, z], [edge, h, d], [edge, 4.25, d], [edge, 4.25, z]], iron);
        }
      }
      for (const s of [-1, 1]) box(x, 4.28, 1.445 * s, 9.94, 0.168, 0.07, iron);
    }
  }
}

export function buildRailway(winter) {
  const data = [], runs = {};
  // Plain paint uses [-1, 0]. The railway shader reserves [-1, 1..3]
  // for the minute and hour hands and the crossing lenses.
  function face(points, color, glow = 0, uv) {
    const rgb = [16, 8, 0].map(shift => ((color >> shift) & 255) / 255);
    for (let j = 2; j < points.length; j++) {
      for (const i of [0, j - 1, j]) data.push(...points[i], ...rgb, glow, ...(uv ? uv[i] : [-1, 0]));
    }
  }
  function prism(a, b, u, v, color, glow) {
    const ends = [a, b].map(p => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(
      ([s, t]) => p.map((x, i) => x + s * u[i] + t * v[i])));
    const [front, back] = ends;
    face(front, color, glow);
    face(back, color, glow);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      face([front[i], front[j], back[j], back[i]], color, glow);
    }
  }
  const mesh = {
    face,
    box(x, y, z, w, h, d, color, glow) {
      prism([x, y, z - d / 2], [x, y, z + d / 2], [w / 2, 0, 0], [0, h / 2, 0], color, glow);
    },
    beam(a, b, width, color, glow) {
      const axis = b.map((x, i) => x - a[i]);
      const ref = Math.abs(axis[1]) > Math.abs(axis[0]) ? [1, 0, 0] : [0, 1, 0];
      const u = scaled(cross(axis, ref), width / 2);
      prism(a, b, u, scaled(cross(axis, u), width / 2), color, glow);
    },
    sign(x, y, z, w, h, variant) {
      const l = x - w / 2, r = x + w / 2, top = y + h / 2, bottom = y - h / 2;
      const a = variant / 2, b = a + 0.5;
      face([[l, top, z], [r, top, z], [r, bottom, z], [l, bottom, z]], 0xffffff, 0,
        [[0, a], [1, a], [1, b], [0, b]]);
    },
  };
  for (const [kind, make] of Object.entries({ station, maintenance, signal, snowFence, footbridge, level, siding })) {
    runs[kind] = [0, 1].map(variant => {
      const first = data.length / RAIL_FLOATS;
      make(mesh, winter, variant);
      return { first, count: data.length / RAIL_FLOATS - first };
    });
  }
  return { at: new Float32Array(data), runs };
}

export function stationSigns() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 200;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#122949'; ctx.fillRect(0, 0, 512, 200);
    ctx.fillStyle = '#fffefa'; ctx.font = 'bold 69px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('Vikstrand', 256, 74, 470);
    ctx.fillText('Bjørkli', 256, 174, 470);
  }
  return canvas;
}
