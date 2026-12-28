// Light sources in the landscape. Positions here are metres from the train,
// just as they are for the houses, in both the view and its reflection.
import { rng } from './noise.js';
import { SPEED } from './ride.js';
import { ARM, arm, armMiddle, HALF_FOV, landHeight } from './scenery.js';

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
  return { x: across, y: 12.95 * size, d: out, dx, dd, flash, fade };
}

// A car meets the train from time to time on the opposite shore. Lay out
// just the bend it is on, with points on a low contour above the water.
// Where the coast turns up a fjord the road disappears into the hillside.
const STRETCH = 640, STEP = 20;
const contour = (x) => 5.6 + 0.85 * Math.sin(x / 37);
function bend(noise, x) {
  const height = contour(x);
  let lo = 190, hi = 490;
  for (let i = 0; i < 11; i++) {
    const d = (lo + hi) / 2;
    if (landHeight(noise, x, d) < height) lo = d;
    else hi = d;
  }
  return (lo + hi) / 2;
}

export function coastTraffic(noise) {
  let stretch, meet, speed, last, a, b, c;
  return (train) => {
    const i = Math.floor(train / STRETCH);
    if (i !== stretch) {
      stretch = i;
      const r = rng(Math.imul(i, 0x2545f491) ^ 0xc04a);
      meet = (i + 0.28 + 0.44 * r()) * STRETCH;
      speed = (r() < 0.5 ? -1 : 1) * (10 + 4 * r());
    }
    // The two travel at steady speeds. Using distance along the track
    // gives the same encounter however the frame rate changes.
    const time = (train - meet) / SPEED;
    if (Math.abs(time) >= 14) return null;
    const x = meet + speed * time, mid = Math.round(x / STEP) * STEP;
    const fjord = arm(Math.floor(x / ARM));
    const open = fjord.none ? 1 : ease(0, 60, Math.abs(x - armMiddle(fjord, 350)) - 1.1 * fjord.wide);
    if (!open) return null;
    if (mid !== last) {
      last = mid;
      a = bend(noise, mid - STEP);
      b = bend(noise, mid);
      c = bend(noise, mid + STEP);
    }
    // A quadratic spline keeps both position and heading continuous.
    const t = (x - mid) / STEP + 0.5;
    const d = b + 0.5 * ((a - b) * (1 - t) ** 2 + (c - b) * t ** 2);
    const slope = ((b - a) * (1 - t) + (c - b) * t) / STEP;
    // Hold a gentle grade through small cuts. Lose sight of the car
    // where the hillside breaks away or the bend would be too sharp.
    const y = contour(x), cut = landHeight(noise, x, d) - y;
    const power = open * (1 - ease(9, 14, Math.abs(time))) * (1 - ease(0.4, 1.2, Math.abs(cut)))
      * (1 - ease(0.8, 1.3, Math.abs(slope)));
    if (!power) return null;
    const dx = Math.sign(speed) / Math.hypot(1, slope);
    return { x: x - train, y: y + 0.85, d, dx, dd: dx * slope, power };
  };
}
