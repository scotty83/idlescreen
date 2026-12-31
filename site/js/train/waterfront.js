// Streets at a fjord mouth. Each lot is surveyed on the existing shore,
// with the same sloping foundations used by the scattered mainland houses.
import { arm, chance, draw } from './fjords.js';
import { BANK } from './homes.js';
import { BOATS } from './boats.js';
import { HOUSES } from './houses.js';

// Keep the inner quays well inside the window as the train crosses the inlet.
const inWindow = (h, centre) => Math.abs(h.x - centre) < 0.45 * h.d;
const models = HOUSES['norway-winter'].models; // include the widest eaves
const street = ['merchant', 'villa', 'greenhouse', 'pension', 'postoffice', 'vicarage', 'redhouse',
  'yellowhouse', 'strandhouse', 'whitehouse', 'bluecabin', 'school', 'ochrehouse', 'longhouse', 'bunkhouse'];
const sheds = ['seahouse', 'saltstore', 'netshed', 'fishloft', 'wharf', 'rorbuer', 'smokehouse', 'fisherhut', 'boathouse'];

// The bank in homes.js blends from level ground to the natural slope.
// Test the walls in the neighbour's own frame, including around the bend.
function bankOverlaps(ground, a, b) {
  if (!a.bank || a.y <= b.y + 0.6 || Math.hypot(a.x - b.x, a.d - b.d) > 40) return false;
  const base = models[a.name], wall = models[b.name];
  const c = Math.cos(a.turn), s = Math.sin(a.turn), cb = Math.cos(b.turn), sb = Math.sin(b.turn);
  for (const u of [-wall.wide, 0, wall.wide]) for (const v of [-Math.min(wall.front, 6), 0, wall.back]) {
    const x = b.x + b.size * (cb * u - sb * v), d = b.d + b.size * (sb * u + cb * v);
    const across = Math.abs(c * (x - a.x) + s * (d - a.d)) / a.size - base.wide;
    const along = Math.abs(c * (d - a.d) - s * (x - a.x)) / a.size - Math.min(base.front, BANK.porch);
    const t = Math.max(0, Math.max(across, along) - BANK.step) / BANK.run;
    if (t >= 1) continue;
    const slope = ground(x, d), height = a.y + (slope - a.y) * t * t * (3 - 2 * t);
    if (height > b.y + (b.bank ? 0.6 : 1) && height > slope + 0.3) return true;
  }
  return false;
}

// Use the timber landing already modelled along the front of each shed.
// The boat shares its orientation and scale. Leave room for its roll and
// check the whole berth, including the bow beyond the end of the landing.
function moor(row, occupied, ground, centre, side, r) {
  const docks = row.filter(h => !h.bank && h.name !== 'boathouse');
  const find = (candidates, craft) => {
    for (const name of craft) {
      const size = name === 'sjark' ? 1.1 : 0.93;
      const { wide, front } = BOATS.models[name];
      for (const h of candidates) {
        if (row.some(b => b.berth && Math.hypot(b.x - h.x, b.d - h.d) < 65)) continue;
        const c = Math.cos(h.turn), s = Math.sin(h.turn);
        const z = -models[h.name].front - front * size - 0.85;
        const x = h.x - s * z * h.size, d = h.d + c * z * h.size;
        const length = wide * size * h.size, beam = front * size * h.size;
        if (occupied.some(b => b !== h && Math.hypot(b.x - x, b.d - d) < length + 12)) continue;
        if ([-length, 0, length].some(u => [-beam, 0, beam].some(v =>
          ground(x + c * u - s * v, d + s * u + c * v) > -1))) continue;
        h.berth = { name, x: 0, z, size, way: r() < 0.5 ? -1 : 1 };
        return true;
      }
    }
    return false;
  };
  // Prefer landings facing the train, where the hull shows broadside.
  const facing = h => Math.cos(h.turn + Math.atan2(h.x - centre, h.d));
  const inner = docks.filter(h => h.d >= 430 && inWindow(h, centre)).sort((a, b) => facing(b) - facing(a));
  const outer = docks.filter(h => h.d < 430).sort((a, b) => Math.cos(b.turn) - Math.cos(a.turn));
  const boats = side < 0 ? ['trawler', 'sjark'] : ['sjark', 'trawler'];
  if (!find(outer.filter(h => Math.cos(h.turn) > 0.6 && inWindow(h, centre)), boats) && !find(outer, boats)) return false;
  // If the last shed is a boathouse without a landing, try the next
  // usable quay toward the bend before giving up on the inner berth.
  if (!find(inner, boats.reverse()) && !find(docks.filter(h => h.d >= 370 && inWindow(h, centre)), boats)) return false;
  find(docks, ['sjark']);
  return true;
}

export function waterfront(i, ground, neighbours) {
  const a = arm(i), r = chance(i, 0x6c21), lots = [];
  if (!a.mouth) return null;
  const occupied = neighbours.map(([name, x, d, y, size, , bank, turn]) => ({ name, x, d, y, size, bank, turn, hamlet: true }));
  // Trace from water to land, either straight back from the front of
  // the headland or out from the channel towards one of its banks.
  function edge(x, d, dx, dz, length) {
    if (ground(x + dx * length, d + dz * length) <= 0) return;
    let lo = 0, hi = length;
    for (let n = 0; n < 11; n++) {
      const m = (lo + hi) / 2;
      if (ground(x + dx * m, d + dz * m) > 0) hi = m;
      else lo = m;
    }
    x += dx * hi; d += dz * hi;
    const slopeX = ground(x + 5, d) - ground(x - 5, d);
    const slopeD = ground(x, d + 5) - ground(x, d - 5);
    const angle = Math.atan2(-slopeX, slopeD);
    return { x, d, angle };
  }

  function place(point, pool, setback, size) {
    const { angle } = point, turn = angle + (r() - 0.5) * 0.14;
    const c = Math.cos(turn), s = Math.sin(turn);
    const x = point.x - s * setback, d = point.d + c * setback;
    if (d < 265) return;
    // A shed on piles can stand closer to its neighbour than a house
    // with a bank. Keep matching silhouettes out of the same streetscape.
    const bank = setback > 0;
    const nearby = occupied.filter(h => Math.abs(h.x - x) < 90 && Math.abs(h.d - d) < 90);
    for (const h of nearby) {
      const room = h.hamlet ? 30 : bank && h.bank ? 23 : 21;
      if (Math.hypot(h.x - x, h.d - d) < room) return;
    }
    const name = pool.find(n => !nearby.some(h => h.name === n));
    if (!name) return;
    const { wide, front, back } = models[name];
    const at = (u, v) => ground(x + size * (u * c - v * s), d + size * (u * s + v * c));
    const ends = [-wide, 0, wide];
    let y = 0;
    if (bank) {
      y = Math.max(...ends.map(u => Math.max(at(u, 0) + 0.25, at(u, back) - 1.5)));
      if (y > 19 || ends.some(u => at(u, 0) < 0.5 || at(u, -front) < y - 9.5)) return;
    } else {
      // The piles straddle the tide line, with dry land at the back.
      if (ends.some(u => at(u, -front) > -0.5 || at(u, back) > 1.5 || at(u, back + 5) <= 0)) return;
    }
    const home = { name, x, d, y, size, turn, bank };
    if (nearby.some(h => bankOverlaps(ground, h, home) || bankOverlaps(ground, home, h))) return;
    lots.push(home);
    occupied.push(home);
    pool.push(...pool.splice(pool.indexOf(name), 1));
    return home;
  }

  for (const side of [-1, 1]) {
    const houses = draw(r, street, street.length), docks = draw(r, sheds, sheds.length);
    const start = lots.length;
    const front = offset => edge(a.x + side * (a.mouth + offset), 215, 0, 1, 200);
    // Reserve a broad landing near the corner before placing hillside homes.
    for (const offset of [36, 53, 24, 74, 95]) {
      const p = front(offset);
      if (p && place(p, side < 0 ? ['wharf', 'netshed', 'rorbuer'] : ['netshed', 'rorbuer', 'wharf'], -4, 1.05)) break;
    }
    const build = p => {
      if (!p) return;
      if (r() < 0.84) place(p, docks, -4, 1 + 0.12 * r());
      place(p, houses, 16 + 7 * r(), 1.02 + 0.12 * r());
    };
    for (let offset = 14; offset < 195; offset += 24 + 6 * r()) build(front(offset));
    for (let d = 350; d < 730 && lots.length - start < 24; d += 23 + 6 * r()) {
      build(edge(a.x, d, side, 0, 3 * a.mouth));
    }
    const row = lots.slice(start);
    if (!moor(row, occupied, ground, a.x, side, r)) return null;
  }
  return lots;
}
