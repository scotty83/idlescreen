// The lighthouse turns at the same angle in the view and its reflection.
import { LANTERN } from './homes.js';
import { HALF_FOV } from './scenery.js';

const ease = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function beacon(island, train, clock) {
  const { x, d, size, way, cos, sin } = island;
  // Midway up the lantern ring in homes.js, turned and flipped with the tower.
  const across = x - train + size * (-4.4 * way * cos + 0.5 * sin);
  const out = d + size * (-4.4 * way * sin - 0.5 * cos);
  const angle = clock * (2 * Math.PI / 16) + sin * 13;
  const dx = Math.sin(angle), dd = -Math.cos(angle);
  const facing = -(across * dx + out * dd) / Math.hypot(across, out);
  // The lens catches the eye just once a turn. Lose the long reach of
  // the beam gently before the island leaves the scenery buffer.
  const flash = Math.exp(38 * (facing - 1));
  const fade = 1 - ease(0.86, 1.02, Math.abs(across) / (out * HALF_FOV));
  return { x: across, y: (LANTERN.bottom + LANTERN.top) * 0.5 * size, d: out, dx, dd, flash, fade };
}
