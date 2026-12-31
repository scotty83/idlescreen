// How the carriage rides. The track pushes, and everything hung on springs
// answers in its own time: the carriage first, which rises and tips against the
// land outside, then whoever sits in it, to whom the room seems to shift, and in
// some cabins a tassel or a flower.
// The push belongs to the place, not the moment, so what stands farther along
// the carriage feels it a little later.

import { high } from './plateau.js';
import { gorgeAt, GORGE_HALF } from './gorge.js';

// Ballast, verge and the curved rail share the same centreline.
export const SIDING_START = 16, SIDING_RADIUS = 42;
export const SIDING_LEAD = 46; // metres along the line from the wagons to the switch
export const SPEED = 7.4; // metres a second
const TAU = 2 * Math.PI;
const WAVES = [[4.3, 0.42, 0], [6.9, 0.5, 1.7], [10.7, 0.5, 3.1], [17.3, 0.45, 5.2], [31, 0.5, 2.4]]; // metres long, how strong, where it starts
const POINTS = 270; // metres of line that hold one set of points
const APART = 14; // metres between the carriage's wheels, fore and aft
const WHEELS = [[0, 1], [APART, 0.55]]; // metres behind, how much is felt of them

// Use the whole climb to gather speed. In the gorge, carry speed along
// the walls but ease back through the short view of the rapids.
function openRun(x) {
  const gorge = gorgeAt(x);
  if (!gorge) return 0.56 * high(x);
  const d = Math.abs(x - gorge.x);
  const ramp = Math.min(1, (GORGE_HALF - d) / 180);
  const river = Math.max(0, 1 - (d / 200) ** 2);
  return 0.44 * ramp * ramp * (3 - 2 * ramp) - 0.30 * river * river;
}

// Signed distances from the headland and platform centres, negative on approach.
// Ease off through the bend, then let a station take precedence if they coincide.
export function travel(x, headland = Infinity, station = Infinity) {
  const t = headland / 300;
  const bend = Math.max(0, 1 - t * t) ** 2;
  const cruise = 1 + openRun(x) + 0.02 * Math.sin(x / 167) + 0.012 * Math.sin(x / 69) - 0.026 * bend;
  const platform = Math.max(0, 1 - (station / 240) ** 2) ** 2;
  return {
    rate: cruise + (0.885 - cruise) * platform,
    // Under 0.0072 radians so the 2% margin at the edges still covers the turn.
    yaw: bend ? 0.03 * t * (1 - t * t) * bend : 0,
    // Lean with the change of heading, easing upright as the track straightens.
    bank: bend ? 0.00125 * (1 - 7 * t * t) * bend : 0,
  };
}

// Both the suspension and the sound use the same set of points.
function turnout(x, points) {
  const i = Math.floor(x / POINTS);
  const luck = Math.abs(Math.sin(i * 127.1 + 3.3) * 43758.5453) % 1;
  const at = (i + 0.2 + 0.6 * luck) * POINTS;
  // The visible switch takes precedence, even across a 270 m boundary.
  // Keep a full bogie length clear of competing joints.
  if (Math.abs(x - points) < 24 || Math.abs(at - points) < 48) return { at: points, luck: 0.75 };
  return { at, luck };
}

export function wheelStrike(from, to, points = Infinity) {
  if (to <= from || to - from > 1.2) return 0; // up to 100 ms at plateau speed, no catch-up on seek or wake
  for (const [late, much] of WHEELS) {
    const { at } = turnout(to - late, points);
    if (from - late < at && to - late >= at) return much;
  }
  return 0;
}

// The push at `x` metres along the line. About -1 to 1, in stretches rougher and
// smoother, but for a jolt where there are points in the track.
export function rough(x, points = Infinity) {
  const lively = 0.6 + 0.4 * Math.sin(x / 61) * Math.sin(x / 173 + 1);
  let push = 0;
  for (const [long, much, from] of WAVES) push += much * Math.sin(TAU * x / long + from);
  push *= lively;
  for (const [late, much] of WHEELS) {
    const { at, luck } = turnout(x - late, points);
    const off = (x - late - at) / 0.55;
    push += (luck < 0.5 ? -1.8 : 1.8) * much * Math.exp(-off * off);
  }
  return push;
}

// Something hung or sprung that would swing `hz` times a second if left alone,
// and how soon it settles (`drag`: 1 is at once, without swinging past). Takes the
// time gone by and the push on it, and answers where it is.
export function spring(hz, drag) {
  const w = TAU * hz;
  let at = 0, going = 0;
  return (dt, push) => {
    const steps = Math.ceil(dt * 240);
    for (let n = 0; n < steps; n++) {
      going += (w * w * (push - at) - 2 * drag * w * going) * dt / steps;
      at += going * dt / steps;
    }
    return at;
  };
}

// How strongly the horizon tips and the room shifts. At 1 they move about as much
// as in the clip they were modelled on.
const STRENGTH = 0.5;
// The farthest the room ever shifts, sideways and up or down, as shares of the
// picture's width. The engine leaves this much to spare round its edges.
export const FARTHEST = [0.0038 * STRENGTH, 0.0023 * STRENGTH];
const within = (v, most) => Math.max(-most, Math.min(most, v));

// The whole ride: takes the time gone by, where the train is and whether it may
// rock at all, and answers how the carriage lies and where in it one's head is.
// Nothing here has a clock of its own, so what a joint in the track does to the
// carriage it does to the head a moment later. Without a push all comes to rest.
export function ride() {
  const up = spring(0.95, 0.24), nose = spring(0.5, 0.4), aside = spring(0.6, 0.4), bob = spring(0.6, 0.4);
  return (dt, x, rocks, points) => {
    const fore = rocks ? rough(x, points) : 0, aft = rocks ? rough(x - APART, points) : 0;
    const lift = up(dt, fore), tip = nose(dt, (fore - aft) / 2); // one end of it higher than the other
    return {
      lift, // about -1 to 1
      tip: 0.0075 * STRENGTH * tip, // radians, nose up
      // How far the room is from where it stood, to the right and down.
      across: within(0.0021 * STRENGTH * aside(dt, tip), FARTHEST[0]),
      down: within(-0.00065 * STRENGTH * bob(dt, lift), FARTHEST[1]),
    };
  };
}
