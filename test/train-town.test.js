// The larger town: how it is laid out, and where along the line it lies.
import { describe, it, expect } from 'vitest';
import { HARBOURS, PORTS } from '../site/js/train/harbours.js';
import { TOWN } from '../site/js/train/town.js';
import { HOUSES } from '../site/js/train/houses.js';
import { HOME_FLOATS, raiseBoats, raiseHomes } from '../site/js/train/homes.js';
import { arm, CARD_FLOATS, createScenery, HALF_FOV, landHeight } from '../site/js/train/scenery.js';
import { buildNoise } from '../site/js/train/noise.js';

const houses = [], shelves = [], quays = [];
TOWN.build({
  house: (name, x, z, size, turn, floor) => houses.push({ name, x, z, size, turn, floor }),
  rock: (x, z, wide, deep, y) => shelves.push({ x, z, wide, deep, y }),
  quay: (...args) => quays.push(args), timber() {},
});
// Use the full winter overhangs to check clearance.
const { models } = HOUSES['norway-winter'];
const corners = ({ name, x, z, size, turn }) => {
  const { wide, front, back } = models[name], c = Math.cos(turn), s = Math.sin(turn);
  return [[-wide, -front], [wide, -front], [wide, back], [-wide, back]]
    .map(([a, b]) => [x + size * (c * a - s * b), z + size * (s * a + c * b)]);
};
// The widest gap between two turned rectangles along any of their sides.
function gap(a, b) {
  let most = -Infinity;
  for (const box of [a, b]) for (let i = 0; i < 4; i++) {
    const p = box[i], q = box[(i + 1) % 4], nx = q[1] - p[1], nz = p[0] - q[0], long = Math.hypot(nx, nz);
    const [u, v] = [a, b].map(points => points.map(([x, z]) => (x * nx + z * nz) / long));
    most = Math.max(most, Math.min(...v) - Math.max(...u), Math.min(...u) - Math.max(...v));
  }
  return most;
}
const inside = (x, z, s, room = 0) => ((x - s.x) / (s.wide + room)) ** 6 + ((z - s.z) / (s.deep + room)) ** 6 < 1;

describe('the larger town', () => {
  it('is wider and denser than a fishing village, with a varied stepped skyline', () => {
    for (const port of Object.values(HARBOURS)) {
      let n = 0;
      port.build({ house() { n++; }, rock() {}, quay() {} });
      expect(houses.length).toBeGreaterThan(2 * n);
    }
    expect(new Set(houses.map(h => h.name)).size).toBeGreaterThanOrEqual(30);
    expect(new Set(houses.map(h => h.floor)).size).toBeGreaterThanOrEqual(7);
    const across = houses.map(h => h.x);
    expect(Math.max(...across) - Math.min(...across)).toBeGreaterThan(260);
  });

  it('keeps every building clear of the others, and twins well apart', () => {
    houses.forEach((a, i) => houses.slice(0, i).forEach((b) => {
      expect(gap(corners(a), corners(b)), `${a.name} at ${a.x} and ${b.name} at ${b.x}`).toBeGreaterThan(0.5);
      if (a.name === b.name) expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.name} at ${a.x} and ${b.x}`).toBeGreaterThanOrEqual(75);
    }));
  });

  it('stands houses and trees on their own terrace, clear of the rock above', () => {
    for (const h of houses.filter(h => h.floor > 2.2)) for (const [x, z] of corners(h)) {
      expect(shelves.some(s => s.y === h.floor && inside(x, z, s)), `${h.name} at ${h.x}`).toBe(true);
      expect(shelves.some(s => s.y > h.floor && inside(x, z, s, 2)), `${h.name} at ${h.x}`).toBe(false);
    }
    for (const [name, x, z, floor] of TOWN.trees) {
      expect(shelves.some(s => s.y === floor && inside(x, z, s)), `${name} at ${x}`).toBe(true);
      expect(shelves.some(s => s.y > floor && inside(x, z, s, 2)), `${name} at ${x}`).toBe(false);
      const trunk = [[x - 0.8, z - 0.8], [x + 0.8, z - 0.8], [x + 0.8, z + 0.8], [x - 0.8, z + 0.8]];
      for (const h of houses) expect(gap(trunk, corners(h)), `${name} at ${x} and ${h.name}`).toBeGreaterThan(0.8);
    }
  });

  it('moors its boats clear of the quays and of each other', () => {
    const { at, runs } = raiseBoats();
    const hulls = TOWN.berths.map(({ name, x, z, size, way }) => {
      const { first, count } = runs[name], xs = [], zs = [];
      for (let i = first; i < first + count; i++) {
        xs.push(x + way * size * at[i * HOME_FLOATS]); zs.push(z + size * at[i * HOME_FLOATS + 2]);
      }
      const [left, right] = [Math.min(...xs), Math.max(...xs)];
      // The ferry lies along the stone landing, the others along timber.
      const edge = quays.find(([a, b]) => x >= a && x <= b)?.[2] ?? -48.1;
      expect(edge - Math.max(...zs), name).toBeGreaterThan(0.3);
      expect(edge - Math.max(...zs), name).toBeLessThan(3);
      return [left, right];
    }).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < hulls.length; i++) expect(hulls[i][0]).toBeGreaterThan(hulls[i - 1][1] + 1);
  });

  it('stays within its geometry budget and covers its walls with finite faces', () => {
    for (const set of ['norway', 'norway-winter']) {
      const { at, islands: { town }, lighting } = raiseHomes(set);
      expect(town.count % 3).toBe(0);
      expect(town.count / 3).toBeLessThan(11000);
      const run = at.subarray(town.first * HOME_FLOATS, (town.first + town.count) * HOME_FLOATS);
      expect(run.every(Number.isFinite)).toBe(true);
      const dusk = new Set();
      for (let i = town.first; i < town.first + town.count; i++) dusk.add(lighting[2 * i]);
      expect(dusk.size).toBeGreaterThan(35); // the windows come on house by house
    }
  });

  it('keeps some towns in open water and places others along both banks in both seasons', () => {
    const noise = buildNoise();
    function visit(winter) {
      const s = createScenery('norway', noise, winter), towns = [], mesh = raiseHomes(winter ? 'norway-winter' : 'norway');
      let villages = 0;
      for (let i = 0; i < 120; i++) {
        s.update(arm(i).x);
        const port = s.view.islands.find(h => PORTS[h.name]);
        if (port && port.name !== 'town') villages++;
        if (!port && arm(i).rise === 22) {
          const seen = new Map();
          for (const dx of [-600, -400, -200, 0, 200, 400, 600]) {
            s.update(arm(i).x + dx);
            for (const h of s.view.homes) if (h.town) seen.set(h.x, h);
          }
          if (seen.size) {
            towns.push({ i, streets: [...seen.values()] });
            expect(s.view.whale).toBeNull();
          }
        }
        if (port?.name !== 'town') continue;
        expect(arm(i).rise).toBe(22);
        towns.push({ i, port });
        expect(s.view.whale).toBeNull();
        const { first, count } = mesh.islands.town;
        let left = Infinity, right = -Infinity, back = 0, shallowest = -Infinity;
        for (let j = first; j < first + count; j++) {
          const a = mesh.at[j * HOME_FLOATS] * port.way, b = mesh.at[j * HOME_FLOATS + 2];
          const x = port.x + port.size * (a * port.cos - b * port.sin), d = port.d + port.size * (a * port.sin + b * port.cos);
          if (mesh.at[j * HOME_FLOATS + 1] < 0) shallowest = Math.max(shallowest, landHeight(noise, x, d));
          left = Math.min(left, x - HALF_FOV * d); right = Math.max(right, x + HALF_FOV * d); back = Math.max(back, d);
        }
        expect(shallowest).toBeLessThan(-1);
        // Frozen mist hangs behind the hills, never through them.
        for (let c = 0; c < s.view.cardCount * CARD_FLOATS; c += CARD_FLOATS) {
          if (s.view.cards[c + 10] === -1 && Math.abs(s.view.cards[c] + s.view.base - port.x) < 300) expect(s.view.cards[c + 2]).toBeGreaterThan(back);
        }
        for (const x of [left, right]) { s.update(x); expect(s.view.islands).toContainEqual(port); }
      }
      return { towns, villages };
    }
    const summer = visit(false);
    expect(visit(true)).toEqual(summer);
    expect(summer.towns.length).toBeGreaterThanOrEqual(8);
    expect(summer.villages).toBeGreaterThan(4 * summer.towns.length);
    expect(new Set(summer.towns.filter(t => t.port).map(t => t.port.way)).size).toBe(2);
    expect(summer.towns.filter(t => t.streets).map(t => t.i)).toEqual([12, 43, 89, 109]);
    summer.towns.forEach(({ i, streets }) => {
      if (!streets) return;
      for (const side of [-1, 1]) {
        const row = streets.filter(h => (h.x - arm(i).x) * side > 0);
        expect(row.length).toBeGreaterThanOrEqual(15);
        expect(row.length).toBeLessThanOrEqual(25);
        expect(row.some(h => h.d < 430 && h.cos > 0.6)).toBe(true);
        expect(row.some(h => h.d > 480 && side * h.sin < -0.6)).toBe(true);
        expect(row.filter(h => h.bank).length).toBeGreaterThanOrEqual(5);
        expect(row.filter(h => !h.bank).length).toBeGreaterThanOrEqual(5);
      }
      const lots = streets.map(h => ({ ...h, z: h.d, turn: Math.atan2(h.sin, h.cos) }));
      lots.forEach((h, j) => {
        const { wide, front, back } = models[h.name];
        const at = (u, v) => landHeight(noise, h.x + h.size * (h.cos * u - h.sin * v), h.d + h.size * (h.sin * u + h.cos * v));
        for (const u of [-wide, 0, wide]) {
          if (h.bank) {
            expect(at(u, 0)).toBeGreaterThan(0);
            expect(at(u, back)).toBeLessThan(h.y + 2);
          } else {
            expect(at(u, -front)).toBeLessThan(0);
            expect(at(u, back + 5)).toBeGreaterThan(0);
          }
        }
        for (const other of lots.slice(0, j)) {
          const dist = Math.hypot(h.x - other.x, h.d - other.d);
          if (dist < 30) expect(gap(corners(h), corners(other))).toBeGreaterThan(0.5);
          if (h.name === other.name) expect(dist).toBeGreaterThanOrEqual(75);
        }
      });
    });
    for (let k = 1; k < summer.towns.length; k++) {
      expect(summer.towns[k].i - summer.towns[k - 1].i).toBeGreaterThan(4);
    }
  }, 30000);

  it('docks boats along both headlands and keeps both inner landings in view together', () => {
    const noise = buildNoise(), { at, runs } = raiseBoats();
    for (const winter of [false, true]) {
      const s = createScenery('norway', noise, winter);
      for (const i of [12, 43, 89, 109]) {
        const centre = arm(i).x, docks = new Map();
        expect(arm(i).mouth).toBeGreaterThan(0);
        expect(landHeight(noise, centre, 410)).toBeLessThan(0);
        for (const dx of [-600, -400, -200, 0, 200, 400, 600]) {
          s.update(centre + dx);
          for (const h of s.view.homes) if (h.berth) docks.set(h.x, h);
        }
        s.update(centre);
        for (const side of [-1, 1]) {
          expect(landHeight(noise, centre + side * 120, 410)).toBeGreaterThan(0);
          const row = [...docks.values()].filter(h => side * (h.x - centre) > 0);
          expect(row.some(h => h.d < 430 && h.cos > 0.6)).toBe(true);
          const inner = s.view.homes.filter(h => h.town && side * (h.x - centre) > 0 && Math.abs(h.x - centre) < 0.45 * h.d);
          expect(inner.length).toBeGreaterThanOrEqual(4);
          const quay = inner.find(h => h.berth && h.d >= 430);
          expect(quay).toBeDefined();
          const x = quay.x - quay.sin * quay.berth.z * quay.size, depth = quay.d + quay.cos * quay.berth.z * quay.size;
          // A nearer headland must not hide the inner boat at midchannel.
          for (let d = 200; d < depth; d += 8) {
            expect(landHeight(noise, centre + (x - centre) * d / depth, d)).toBeLessThan(31 * (1 - d / depth));
          }
        }
        for (const h of docks.values()) {
          expect(h.bank).toBe(false);
          const b = h.berth, { first, count } = runs[b.name];
          let gap = Infinity, shallowest = -Infinity;
          for (let j = first; j < first + count; j++) {
            const u = b.x + b.way * b.size * at[j * HOME_FLOATS], v = b.z + b.size * at[j * HOME_FLOATS + 2];
            gap = Math.min(gap, -models[h.name].front - v);
            const x = h.x + h.size * (h.cos * u - h.sin * v), d = h.d + h.size * (h.sin * u + h.cos * v);
            shallowest = Math.max(shallowest, landHeight(noise, x, d));
          }
          expect(gap).toBeGreaterThan(0.3);
          expect(gap).toBeLessThan(2);
          expect(shallowest).toBeLessThan(-1);
        }
      }
    }
  });

  it('keeps both waterfronts when the last shed has no landing', () => {
    const s = createScenery('norway', buildNoise());
    for (const i of [10887, 26223, 29585]) {
      const centre = arm(i).x;
      s.update(centre);
      for (const side of [-1, 1]) {
        const row = s.view.homes.filter(h => h.town && side * (h.x - centre) > 0);
        expect(row.some(h => h.berth && h.d >= 370 && Math.abs(h.x - centre) < 0.45 * h.d)).toBe(true);
      }
    }
  });

  it('leaves every other village as it was', () => {
    // Arm, name and direction, recorded before the town was added.
    const before = [[4, 'sound', -1], [7, 'haven', -1], [8, 'haven', 1], [11, 'sound', 1], [13, 'haven', -1], [16, 'haven', 1],
      [18, 'sound', 1], [20, 'sound', -1], [23, 'haven', -1], [29, 'sound', -1], [30, 'haven', -1], [31, 'sound', -1], [32, 'haven', 1]];
    const s = createScenery('norway', buildNoise());
    for (const [i, name, way] of before) {
      s.update(arm(i).x);
      expect(s.view.islands.find(h => PORTS[h.name])).toMatchObject({ name, way });
    }
  });
});
