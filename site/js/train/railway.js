// Static lineside models. All the parts of a site share one draw, including
// the lettering. Coordinates are metres from the middle of the site.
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

export function buildRailway(winter) {
  const data = [], runs = {};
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
  for (const [kind, make] of Object.entries({ station, maintenance, signal, snowFence, footbridge })) {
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
