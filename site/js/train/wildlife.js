// Solid silhouettes, in metres. X runs from tail to nose, Z away from the glass.
import { SPEED } from './ride.js';

export const WILD_FLOATS = 10; // position, joint, normal, colour
const unit = v => {
  const n = Math.hypot(...v);
  return v.map(x => x / n);
};
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];

export function buildWildlife(winter) {
  const data = [], indices = [], runs = {};
  let joint = 0;
  function point(p, n, color, shade = 1) {
    const i = data.length / WILD_FLOATS;
    data.push(...p, joint, ...n, ...[16, 8, 0].map(s => ((color >> s) & 255) * shade / 255));
    return i;
  }
  function join(a, b, closed = true) {
    for (let i = 0; i < a.length - (closed ? 0 : 1); i++) {
      const j = (i + 1) % a.length;
      indices.push(a[i], b[i], a[j], a[j], b[i], b[j]);
    }
  }
  function model(name, make) {
    const first = indices.length;
    joint = 0;
    make();
    runs[name] = { first, count: indices.length - first };
  }
  // A tapered, rounded section along the line from a to b.
  function limb(a, b, r, end, color, sides = 5) {
    const axis = unit(b.map((x, i) => x - a[i]));
    const u = unit(cross(axis, Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0])), v = cross(axis, u);
    const ring = (p, radius) => Array.from({ length: sides }, (_, i) => {
      const angle = i * 2 * Math.PI / sides;
      const n = u.map((x, k) => x * Math.cos(angle) + v[k] * Math.sin(angle));
      return point(p.map((x, k) => x + radius * n[k]), n, color);
    });
    const left = ring(a, r), right = ring(b, end);
    join(left, right);
    for (let i = 2; i < sides; i++) indices.push(left[0], left[i], left[i - 1], right[0], right[i - 1], right[i]);
  }
  function oval(x, y, z, rx, ry, rz, color, sides = 8, tilt = 0) {
    const c = Math.cos(tilt), s = Math.sin(tilt);
    let last;
    for (let j = -2; j <= 2; j++) {
      const h = j * Math.PI / 4;
      const row = Array.from({ length: sides }, (_, k) => {
        const t = k * 2 * Math.PI / sides, a = Math.cos(t) * Math.cos(h), b = Math.sin(h), d = Math.sin(t) * Math.cos(h);
        const n = unit([a / rx * c - b / ry * s, a / rx * s + b / ry * c, d / rz]);
        return point([x + a * rx * c - b * ry * s, y + a * rx * s + b * ry * c, z + d * rz], n, color, 0.89 + 0.11 * b);
      });
      if (last) join(last, row);
      last = row;
    }
  }
  const hoof = 0x342a24, coat = winter ? 0x826858 : 0x75513a, bib = winter ? 0xe3d9c4 : 0xb5a189;
  function deer(stag) {
    oval(-0.04, 0.94, 0, 0.78, 0.34, 0.29, coat, 10);
    oval(-0.71, 0.96, 0, 0.15, 0.25, 0.21, bib);
    for (const side of [-1, 1]) {
      const z = 0.155 * side, step = side * 0.10;
      for (const leg of [-1, 1]) {
        const x = leg * 0.48;
        oval(x, 0.88, z, 0.215, 0.32, 0.14, coat, 6);
        const knee = [x + step - (leg < 0 ? 0.12 : 0), 0.41, z];
        limb([x, 0.82, z], knee, 0.13, 0.061, coat);
        limb(knee, [x + step, 0.04, z], 0.061, 0.04, hoof);
        oval(x + step + 0.03, 0.015, z, 0.094, 0.097, 0.07, hoof, 5);
      }
    }
    joint = 1;
    // Rest pose has its muzzle just above the grass.
    limb([0.43, 1, 0], [0.97, 0.45, 0], 0.27, 0.14, bib, 8);
    joint = 3; // counter-rotate the skull as the neck lifts
    oval(0.99, 0.417, 0, 0.26, 0.15, 0.14, coat, 8, -0.96);
    limb([1.04, 0.35, 0], [1.18, 0.114, 0], 0.124, 0.088, coat);
    oval(1.18, 0.117, 0, 0.10, 0.074, 0.096, hoof, 6);
    for (const side of [-1, 1]) {
      limb([0.91, 0.51, side * 0.07], [0.79, 0.68, side * 0.24], 0.071, 0.017, coat);
      oval(1.055, 0.415, side * 0.129, 0.031, 0.027, 0.017, hoof, 4);
      // Smaller forks on the hinds. The large stag has shed his by winter.
      if (stag && winter) continue;
      const horn = (x, y, z) => [x, y, side * z];
      const a = horn(1.01, 0.52, 0.08), b = horn(1.12, 0.82, 0.23), c = horn(1.37, 1.04, 0.32);
      const bone = 0xb39a75;
      limb(a, b, 0.043, 0.033, bone);
      limb(b, c, 0.034, 0.016, bone);
      limb(b, horn(1.06, 1.12, 0.30), 0.028, 0.01, bone);
      if (!stag) continue;
      limb(c, horn(1.4, 1.26, 0.34), 0.022, 0.008, bone);
      limb(a, horn(1.38, 0.56, 0.17), 0.026, 0.009, bone);
    }
  }
  model('stag', () => deer(true));
  model('hind', () => deer(false));

  model('shelf', () => {
    // An uneven waterline, a level haul-out, then smaller broken rocks.
    let last;
    for (const [height, radius, color] of [[-0.55, 1, 0x252326], [0.21, 0.9, 0x373536],
      [0.78, 0.70, 0x504b46], [0.78, 0, 0x504941]]) {
      const row = Array.from({ length: 15 }, (_, i) => {
        const t = i * Math.PI * 2 / 15, a = Math.cos(t), b = Math.sin(t);
        const r = radius * (1 + 0.09 * Math.cos(5 * t) + 0.06 * Math.sin(7 * t));
        return point([5 * a * r, height, 2.65 * b * r], unit([a * radius, 1.4 - radius, b * radius]), color, 0.85 + 0.28 * Math.sin(9 * t));
      });
      if (last) join(last, row);
      last = row;
    }
    // Split ledges along the lip cast a jagged silhouette in the water.
    for (let i = 0; i < 25; i++) {
      const t = i * 2.4, x = 4.5 * Math.cos(t), z = 2.35 * Math.sin(t);
      const height = 0.47 + 0.28 * Math.cos(i * 1.87), radius = 0.77 + 0.35 * Math.sin(5 * i);
      const color = i % 3 ? 0x514d4b : 0x353338;
      let base;
      for (const level of [-1, 0, 1]) {
        const row = Array.from({ length: 6 }, (_, k) => {
          const a = t + k * Math.PI / 3, u = Math.cos(a), v = Math.sin(a);
          const r = radius * (level === 1 ? 0.59 : 1);
          const y = level < 0 ? -0.34 : height * (level === 0 ? 0.52 : 1 + 0.19 * u);
          const snow = winter && level === 1 && height > 0.59;
          return point([x + r * u, y, z + 0.76 * r * v], unit([u, level + 0.55, v]),
            snow ? 0xd6e1ee : color, 0.86 + 0.24 * u + 0.13 * level);
        });
        if (base) join(base, row);
        base = row;
      }
      for (let j = 2; j < base.length; j++) indices.push(base[0], base[j - 1], base[j]);
    }
  });
  model('seal', () => {
    const hide = 0xaaa59a, fin = 0x484141;
    oval(-0.04, 0.27, 0, 0.93, 0.33, 0.33, hide, 10);
    for (const side of [-1, 1]) {
      limb([-0.72, 0.22, 0], [-1.12, 0.28, side * 0.14], 0.135, 0.06, fin);
      limb([0.3, 0.29, 0.23 * side], [-0.09, 0.065, 0.42 * side], 0.10, 0.046, fin);
    }
    joint = 1;
    limb([0.46, 0.28, 0], [0.91, 0.42, 0], 0.247, 0.166, hide, 8);
    oval(0.94, 0.44, 0, 0.227, 0.209, 0.207, 0xb4aea1);
    oval(1.106, 0.411, 0, 0.125, 0.099, 0.147, 0xd6d0bf);
    oval(1.214, 0.456, 0, 0.047, 0.043, 0.064, fin, 5);
    for (const side of [-1, 1]) oval(1.046, 0.50, 0.164 * side, 0.039, 0.04, 0.029, 0x241e1c, 5);
  });
  model('whale', () => {
    // Continuous sections from the tail stock to the broad, low rostrum.
    // The last two sections flex behind the dorsal fin, then at the flukes.
    let last;
    for (const [x, y, h, w] of [
      [-6.8, 0, 0.14, 0.36], [-5.7, 0.02, 0.35, 0.30], [-4.4, 0.09, 0.67, 0.53],
      [-3.2, 0.14, 1.02, 0.81], [-2.3, 0.11, 1.20, 1.05], [-0.6, 0, 1.48, 1.38],
      [1, -0.08, 1.55, 1.50], [2.8, -0.13, 1.43, 1.47], [3.6, -0.19, 1.34, 1.32],
      [4.5, -0.28, 1.05, 1.19], [5.8, -0.33, 0.80, 0.85], [6.6, -0.35, 0.60, 0.44],
      [6.85, -0.35, 0, 0],
    ]) {
      joint = x < -5.7 ? 6 : x < -3.2 ? 5 : 1;
      const row = Array.from({ length: 14 }, (_, j) => {
        const a = j * Math.PI / 7, up = Math.cos(a), side = Math.sin(a);
        const n = unit([x < -2.5 ? -0.29 : x > 3 ? 0.32 : 0, up, side]);
        return point([x, y + h * up, w * side], n, up < -0.45 ? 0x817f78 : 0x26313a, 0.76 + 0.34 * up);
      });
      if (last) join(last, row);
      last = row;
    }
    // Hooked dorsal fin and a pair of swept flukes with a central notch.
    const edge = (x, y, z, w) => [x, x + w].map(px => point([px, y, z], [0, 1, 0], 0x232d34));
    // A low fin clears the water before the flukes roll upright.
    const fin = edge(-3.05, 1.05, 0, 1.44), hook = edge(-2.70, 1.42, 0, 0.47);
    join(fin, hook, false);
    join(hook, edge(-2.88, 1.60, 0, 0.12), false);
    joint = 6;
    for (const side of [-1, 1]) {
      const root = edge(-6.92, 0, 0, 1.30), lobe = edge(-7.50, 0.06, 0.52 * side, 1.54);
      const blade = edge(-7.46, 0.16, 1.62 * side, 1.03);
      join(root, lobe, false);
      join(lobe, blade, false);
      join(blade, edge(-7.86, 0.35, 2.48 * side, 0.05), false);
    }
  });
  model('eagle', () => {
    oval(0, 0, 0, 0.395, 0.129, 0.14, 0x50382a);
    oval(0.34, 0.032, 0, 0.183, 0.098, 0.10, 0xcab189);
    limb([0.47, 0.04, 0], [0.58, 0.014, 0], 0.068, 0.022, 0xddaa49);
    for (const side of [-1, 1]) {
      joint = 4; // fixed tail feathers
      const strip = (x, y, span, chord, color) => [x, x + chord].map(px =>
        point([px, y, side * span], [0, 1, 0], color));
      join(strip(-0.57, 0, 0, 0.38, 0xe1dbce), strip(-0.46, 0.02, 0.18, 0.30, 0xbbb4a8), false);
      joint = side * 2;
      const root = strip(-0.26, 0, 0.04, 0.46, 0x7d6046);
      const wrist = strip(-0.22, 0.066, 0.71, 0.54, 0x967556);
      const hand = strip(-0.23, 0.015, 1.03, 0.46, 0x382b24);
      join(root, wrist, false);
      join(wrist, hand, false);
      for (let i = 0; i < 6; i++) {
        const x = -0.23 + 0.077 * i;
        join(strip(x, 0.015, 1.03, 0.078, 0x382b24),
          strip(x - 0.17 + i * 0.031, 0.055, 1.21 + 0.14 * Math.sin(i * 0.59), 0.049, 0x281f1a), false);
      }
    }
  });
  return { at: new Float32Array(data), index: new Uint16Array(indices), runs };
}

const SURFACE_AT = 3, WAKE_END = 15;
export const WHALE_REACH = (WAKE_END - SURFACE_AT) * SPEED;

function ease(t, start, end) {
  const u = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return u * u * (3 - 2 * u);
}

// Use travel like the bridge crossing. Starting halfway through a pass
// gives the same pose, and a paused train freezes both animal and wake.
export function surfacing(site, x) {
  const t = SURFACE_AT + (x - site.x) / SPEED;
  if (t < 0 || t >= WAKE_END) return null;
  const dive = Math.min(5.2, Math.max(0, t - 3.3));
  const angle = 0.14 - 0.042 * Math.min(t, 8.5) - 1.2 * (1 - Math.exp(-0.066 * dive * dive));
  const advance = 2.1 * (Math.min(t, 8.5) - 3) - 0.024 * dive ** 3;
  const y = -0.43 - 0.45 * Math.max(0, 2.2 - t) ** 2 - (0.25 + 0.002 * dive * dive) * dive * dive;
  // Hold the flukes underwater as the back arches. The bend travels
  // aft, then the tips curl over and straighten into the dive.
  const stock = 0.20 * (ease(t, 2.8, 5.05) - ease(t, 5.05, 6.85));
  const flukes = 0.31 * ease(t, 3.45, 5.45) - 0.58 * ease(t, 5.65, 7.32) + 0.27 * ease(t, 7.32, 8.5);
  return { t, x: site.x + advance * site.cos, d: site.d + advance * site.sin,
    y, angle, stock, flukes, cos: site.cos, sin: site.sin };
}

// A coordinated turn about a fixed point above the water. Velocity is
// tangent to the orbit. The bird banks inwards and mostly glides.
export function flight(bird, clock) {
  const phase = clock * 0.34 + bird.phase;
  const x = Math.cos(phase), z = Math.sin(phase) * bird.way;
  const beat = Math.max(0, Math.cos(0.59 * clock + bird.phase)) ** 8;
  return { x: bird.x + 29 * x, d: bird.d + 29 * z, y: bird.y + 1.6 * Math.sin(phase * 1.8),
    cos: -z * bird.way, sin: x * bird.way, bank: bird.way * (0.33 + 0.09 * Math.sin(phase)),
    angle: 0.045 + 0.42 * beat * Math.sin(12.6 * clock) };
}

// A long pause to graze or rest, then a smooth look up. A small
// second motion keeps neighbouring animals on different rhythms.
export function headAngle(animal, clock) {
  const seal = animal.name === 'seal';
  const t = clock * (seal ? 0.51 : 0.39) + animal.phase;
  const a = Math.min(1, Math.max(0, (Math.sin(t) - 0.38) * 2.6));
  return (seal ? -0.065 : 0.032) + (seal ? 1.01 : 1.52) * a * a * (3 - 2 * a) + 0.035 * Math.sin(t * 4.1);
}
