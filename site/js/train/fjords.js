// The route's shared coordinates and seeded choices. The fjords, gorges and
// high plateaus all use this same map, independent of which is drawn first.
import { rng } from './noise.js';

export const HALF_FOV = 0.53; // tan of half the horizontal view across the glass

export const draw = (r, from, n) => {
  const left = [...from], out = [];
  while (out.length < n && left.length) out.push(...left.splice(Math.floor(r() * left.length), 1));
  return out;
};
// A chance of its own for number `i` of anything, whoever asks and in whatever order.
export const chance = (i, salt) => rng((Math.imul(i, 0x2545f491) ^ salt) >>> 0);
// What comes by as number `i` out of a list, a null being nothing at all: each once
// before any comes again, in an order drawn afresh every time, and none twice
// running (or, of a longer list, one of the last two).
export function turns(list, i, salt) {
  const n = list.length, at = Math.floor(i / n), kinds = (some) => some.filter(Boolean), gap = kinds(list).length > 5 ? 2 : 1;
  const bag = (b) => {
    const r = chance(b, salt);
    let out = draw(r, list, n);
    if (b % 2 === 0) return out; // the odd ones fit in between two that are settled
    const last = kinds(bag(b - 1)).slice(-gap), next = kinds(bag(b + 1)).slice(0, gap);
    while (kinds(out).slice(0, gap).some((k) => last.includes(k)) || kinds(out).slice(-gap).some((k) => next.includes(k))) out = draw(r, list, n);
    return out;
  };
  return bag(at)[i - at * n];
}

// Every couple of kilometres there is room for an arm of the water to run back
// into the mountains between steep walls. One in five is missing, never two
// together nor one of the grand ones, and the rest are of three sizes. `x` is where its middle meets the
// shore; it narrows all the way to `long`, and winds a little as it goes. `rise` is
// how far the line climbs to pass it, metres.
export const ARM = 2000;
const size = (i) => turns(['narrow', 'usual', 'middling', 'grand'], i, 0x4e1); // one of each in every four
const missing = (i) => { const [a, b, c] = [i - 1, i, i + 1].map((k) => chance(k, 0x1f35)()); return b < 0.5 && b < a && b < c && size(i) !== 'grand'; };
// The two grand fjords up for a town in each 24 km stretch. Prefer a
// vacant waterfront. Decide before drawing any terrain so the profile is
// identical for distant hills, reflections, trees and the buildings.
export const portRoll = i => chance(i, 0x2d35);
export function townSites(k) {
  const first = chance(k, 0x70f1)() < 0.5 ? 0 : 1;
  return [first, 1 - first].map(n => {
    const start = (3 * k + n) * 4;
    return [start, start + 1, start + 2, start + 3].find(i => size(i) === 'grand');
  });
}
function townInlet(k) {
  const sites = townSites(k);
  return sites.find(i => portRoll(i)() > 0.76) ?? sites[0];
}
const arms = new Map(); // asked for all the time, and always the same few
export function arm(i) {
  let a = arms.get(i);
  if (a) return a;
  if (arms.size > 40) arms.clear();
  const r = chance(i, 0x6a09), x = i * ARM + 600 + r() * 800, kind = size(i), [u, v] = [r(), r()], turn = r() * Math.PI * 2;
  // A missing one keeps its place in the list, for the shader finds them by it: a
  // ditch of no length, that reaches nowhere.
  if (missing(i)) a = { x, wide: 10, long: 20, turn, rise: 0, none: true };
  else if (kind === 'narrow') a = { x, wide: 125 + u * 45, long: 3200 + v * 1600, turn, rise: 12 };
  else if (kind !== 'grand') a = { x, wide: 190 + u * 120, long: 4000 + v * 3500, turn, rise: 18 };
  else a = { x, wide: 340 + u * 110, long: 5500 + v * 2000, turn, rise: 22 };
  // Every other town can have a sheltered entrance. Keep the broad
  // island view on pronounced bends where one headland would dominate.
  const k = Math.floor(i / 12);
  if (a.rise === 22 && k % 2 !== 0 && Math.abs(Math.sin(turn + 0.4)) < 0.94 && townInlet(k) === i) {
    a.mouth = 64 + 22 * v;
  }
  arms.set(i, a);
  return a;
}
export const armMiddle = (a, d) => a.x + 0.10 * d * Math.sin(d / 1100 + a.turn);
