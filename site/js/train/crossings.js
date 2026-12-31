// Brief encounters are tied to the route. The clock can start anywhere,
// so measure the time since passing a landmark in metres of travel.
import { rng } from './noise.js';
import { SPEED } from './ride.js';
import { ARM, arm, armMiddle, HALF_FOV, landHeight } from './scenery.js';
import { gorge } from './gorge.js';

export function meteor(x) {
  const stretch = 2300, i = Math.floor(x / stretch);
  const r = rng(Math.imul(i, 0x85921) ^ 0x31aa);
  const t = (x - i * stretch - (0.12 + 0.76 * r()) * stretch) / (0.72 * SPEED);
  if (t <= 0 || t >= 1) return null;
  const way = r() > 0.5 ? 1 : -1;
  return { x: (r() - 0.5) * 0.48 + way * (t - 0.5) * 0.18, y: 0.232 + 0.028 * r() - 0.079 * t,
    way, glow: Math.min(1, 6 * t, 2.8 * (1 - t)) };
}

// Only the narrow inlets take a viaduct. Both ends must run well
// inside the rock. Keep it in front of the distant island lane.
export const HALF_SPAN = 308;
const HALF_TRAIN = 60; // five 24 m carriages
export function bridge(noise, i) {
  const a = arm(i);
  if (a.rise !== 12 || gorge(i)) return null;
  const r = rng(Math.imul(i, 0x59893) ^ 0x66b);
  const d = 540 + 38 * r(), x = armMiddle(a, d), y = 32 + 10 * r();
  // The whole bridge must already be offscreen when its cell unloads.
  if (Math.abs(x - (i + 0.5) * ARM) + HALF_SPAN + 0.56 * d >= ARM / 2) return null;
  const portals = [];
  for (const side of [-1, 1]) {
    // Find where the deck meets each bank. Put the tunnel mouth
    // just in front of the rock so the windows go dark on entry.
    const height = (along) => landHeight(noise, x + side * along, d - 4);
    if (height(HALF_SPAN) < y + 12) return null;
    let low = 0, high = HALF_SPAN;
    for (let k = 0; k < 8; k++) {
      const mid = (low + high) / 2;
      if (height(mid) < y - 3) low = mid;
      else high = mid;
    }
    portals.push(side * low);
  }
  const way = r() < 0.5 ? -1 : 1, offset = (r() - 0.5) * 124, speed = 17 + 6 * r();
  // While the other train runs from midspan to the tunnel we travel too.
  // Keep the portal in the glass from the first carriage to the last,
  // allowing a little room for the window frame and sway.
  const portal = portals[way < 0 ? 0 : 1];
  const centre = portal - Math.abs(portal) * SPEED / speed;
  const room = (HALF_FOV - 0.06) * d - HALF_TRAIN * SPEED / speed;
  const meet = x + Math.max(centre - room, Math.min(offset, centre + room));
  return { x, d, y, portals, way, meet, speed };
}

export function crossings(noise) {
  let index, span;
  return (x) => {
    const i = Math.floor(x / ARM);
    if (index !== i) { index = i; span = bridge(noise, i); }
    if (!span || Math.abs(x - span.x) > HALF_SPAN + span.d * 0.56) return null;
    const centre = span.way * span.speed * (x - span.meet) / SPEED;
    return { ...span, centre, passing: Math.abs(centre) < HALF_SPAN + HALF_TRAIN };
  };
}
