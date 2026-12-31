/**
 * @vitest-environment happy-dom
 *
 * The train window screensaver. The drawing itself needs a GPU and is judged by
 * eye; these hold what can go wrong without anyone looking: memory over days of
 * travel, the light following the sun, a slow board being let off, and the
 * screensaver putting it up, taking it down and falling back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildNoise, sampleNoise, SIZE, rng } from '../site/js/train/noise.js';
import { high } from '../site/js/train/plateau.js';
import { brookCentre, createScenery, hamlet, settled, turns, cabinAt, WOOD_FLOATS, wood, wooded, woodHeight, arm, armMiddle, lift, KEEPS, stream, ARM, landHeight, ROUTES, CARD_FLOATS, STAND_FLOATS, STRIP_FLOATS, FALL_FLOATS, SOLID_TO, HALF_FOV } from '../site/js/train/scenery.js';
import { isWinter, snowLies, sunAltitude, moodAt, moodNow, morningLight, DAY_LONG, lookFor, auroraAt } from '../site/js/train/light.js';
import { createPacer, stepsFor, PLAIN_STEPS } from '../site/js/train/pacer.js';
import { growTrees, RIDGES, TREE_FLOATS } from '../site/js/train/trees.js';
import { existsSync, readFileSync } from 'node:fs';
import { ATLAS } from '../site/js/train/atlas.js';
import { HARBOURS, PORTS } from '../site/js/train/harbours.js';
import { HOUSES } from '../site/js/train/houses.js';
import { BOATS } from '../site/js/train/boats.js';
import { raiseHomes, raiseBoats, HOME_FLOATS, HOUSE_SHEETS, MOORING } from '../site/js/train/homes.js';
import { CABINS, MOON_BOX, nextCabin } from '../site/js/train/cabins.js';
import { ENTRIES } from '../site/js/train/cottages.js';
import { SPIRES } from '../site/js/train/shaders.js';
import { SPEED, FARTHEST, ride, rough, spring } from '../site/js/train/ride.js';
import { TRAIN_SOURCES, SCREENSAVER_SOURCES, isLaunched, normalizeConfig } from '../site/js/config.js';
import { initScreensaver, setMode, shownSource } from '../site/js/screensaver.js';

const engine = vi.hoisted(() => ({ views: [], refuse: false, hold: null }));
vi.mock('../site/js/train/engine.js', () => ({
  createTrain: vi.fn(async (host, opts) => {
    if (engine.hold) await engine.hold;
    if (engine.refuse) return null;
    const view = {
      opts, live: true, cabin: opts.cabin, el: document.createElement('div'), tapped: [],
      stop: () => { view.live = false; }, tap: (t) => view.tapped.push(t),
      fetchCabin: async (id) => { await engine.slow?.(id); return engine.missing ? null : { id }; }, sit: (seat) => { view.cabin = seat.id; },
    };
    engine.views.push(view);
    return view;
  }),
}));

const noise = buildNoise();

describe('the land', () => {
  it('tiles without a seam', () => {
    for (const v of [0.1, 0.37, 0.92]) {
      expect(sampleNoise(noise, 1 + 0.25, v)).toBeCloseTo(sampleNoise(noise, 0.25, v), 6);
      expect(Math.abs(sampleNoise(noise, 1 - 1e-4, v) - sampleNoise(noise, 1e-4, v))).toBeLessThan(0.02);
    }
    expect(noise.length).toBe(SIZE * SIZE * 4);
  });

  it('keeps open water in front of the far shore, and mountains behind it', () => {
    for (let x = 0; x < 60000; x += 530) {
      if (high(x) > 0) continue; // up among the fells: train-plateau.test.js
      expect(landHeight(noise, x, 90)).toBeLessThan(0);
      expect(landHeight(noise, x, 8000)).toBeGreaterThan(30);
    }
  });
});

describe('the scenery', () => {
  for (const route of Object.keys(ROUTES)) {
    it(`${route}: the same stretch of line looks the same, however you arrive`, () => {
      const a = createScenery(route, noise), b = createScenery(route, noise);
      for (let x = 50000; x <= 52000; x += 20) a.update(x);
      b.update(52000);
      expect(a.view.cardCount).toBe(b.view.cardCount);
      expect(a.view.cardCount).toBeGreaterThan(0);
      expect([...a.view.cards.slice(0, a.view.cardCount * CARD_FLOATS)]).toEqual([...b.view.cards.slice(0, b.view.cardCount * CARD_FLOATS)]);
    });

    it(`${route}: a week of travel holds no more than the first kilometre did`, () => {
      const s = createScenery(route, noise);
      for (let x = 0; x < 3000; x += 20) s.update(x);
      const early = s.cellsHeld();
      for (const far of [1e6, 4e6, 7e6]) for (let x = far; x < far + 3000; x += 20) s.update(x);
      expect(s.cellsHeld()).toBeLessThanOrEqual(early + 8); // a lane may hold one more or less, by where the train stands
      // And the numbers handed to the GPU stay small enough to stay sharp.
      for (let i = 0; i < s.view.cardCount; i++) expect(Math.abs(s.view.cards[i * CARD_FLOATS])).toBeLessThan(6000);
    }, 20000); // GitHub's machine is several times slower than a desk's

    it(`${route}: draws back to front, and nothing regular close enough to strobe`, () => {
      const s = createScenery(route, noise, false, Object.keys(growTrees()));
      let nearest = Infinity;
      for (let x = 0; x < 20000; x += 20) {
        s.update(x);
        let last = Infinity;
        for (let i = 0; i < s.view.cardCount; i++) {
          const d = s.view.cards[i * CARD_FLOATS + 2];
          expect(d).toBeLessThanOrEqual(last);
          last = d;
        }
        expect(last).toBeGreaterThanOrEqual(30);
        for (const { name, from, count } of s.view.runs) for (let i = from; i < from + count; i++) {
          const at = s.view.stands[i * STAND_FLOATS] + s.view.base, d = s.view.stands[i * STAND_FLOATS + 2];
          nearest = Math.min(nearest, d);
          // Before a wood one birch is all there is time to draw: no spruce beside it.
          if (name === 'nearspruce' && d < 40 && [0, 7, 12].every((o) => wooded(at + o, 48) > 0.5)) expect.fail(`a spruce before the wood at ${at}`);
        }
      }
      expect(nearest).toBeGreaterThanOrEqual(16); // bushes; the shutter smears from 15
      expect(nearest).toBeLessThan(23); // and the ones right by the line are there
    }, 30000);
  }

  it('opens a fjord every few kilometres, deep water with high walls, and climbs to look down on it', () => {
    const noise = buildNoise();
    for (let i = -20; i < 20; i++) {
      const a = arm(i);
      expect(arm(i + 1).x - a.x).toBeGreaterThan(1100);
      if (a.none) continue;
      for (const d of [900, 1500]) {
        expect(landHeight(noise, armMiddle(a, d), d)).toBeLessThan(0);
        expect(Math.max(...[-1, 1].map((s) => landHeight(noise, armMiddle(a, d) + s * (a.wide + 450), d)))).toBeGreaterThan(60);
      }
      expect(lift(a.x)).toBeGreaterThanOrEqual(a.rise - 1e-9);
    }
    // The climb itself is too gradual to feel.
    for (let x = 0; x < 20 * ARM; x += 50) expect(Math.abs(lift(x + 50) - lift(x))).toBeLessThan(3);
  });

  it('runs every waterfall downhill from start to the water', () => {
    const noise = buildNoise(), r = rng(5);
    let found = 0;
    for (let x = 0; x < 40000; x += 50) {
      const path = stream(noise, x, r);
      if (!path) continue;
      found++;
      for (let k = 1; k < path.length; k++) expect(path[k][1]).toBeLessThan(path[k - 1][1]);
      expect(path.at(-1)[1]).toBeLessThan(0.5);
    }
    expect(found).toBeGreaterThan(20);
  });

  it('keeps winter mist over open water as the scenery origin changes', () => {
    function wisps(s, at) {
      s.update(at);
      const { cards, cardCount, base } = s.view;
      const result = [];
      for (let i = 0; i < cardCount * CARD_FLOATS; i += CARD_FLOATS) {
        if (cards[i + 10] !== -1) continue;
        const x = base + cards[i], d = cards[i + 2];
        expect(cards[i + 1]).toBe(0);
        expect(d).toBeGreaterThan(500);
        for (const t of [-0.45, 0, 0.45]) {
          expect(landHeight(noise, x + t * cards[i + 8], d)).toBeLessThan(0);
        }
        result.push([x.toFixed(3), ...cards.slice(i + 1, i + CARD_FLOATS)]);
      }
      return result;
    }
    const winter = createScenery('norway', noise, true);
    const initial = wisps(winter, 158659);
    expect(initial.length).toBeGreaterThan(0);
    expect(wisps(winter, 158661)).toEqual(initial);
    expect(wisps(createScenery('norway', noise, false), 158659)).toEqual([]);
  });

  it('adds a fan of spray at water level only in summer', () => {
    for (const winter of [false, true]) {
      const s = createScenery('norway', noise, winter);
      s.update(30927);
      const { falls, fallCorners } = s.view;
      expect(fallCorners).toBeGreaterThan(0);
      expect(fallCorners * FALL_FLOATS).toBeLessThanOrEqual(falls.length);
      let spray = 0;
      for (let i = 0; i < fallCorners; i += 6) {
        const fan = falls.subarray(i * FALL_FLOATS, (i + 6) * FALL_FLOATS);
        if (fan[7] >= 0) continue;
        expect(fan.every(Number.isFinite)).toBe(true);
        expect(fan[1]).toBe(0);
        expect(fan[2 * FALL_FLOATS + 1]).toBeGreaterThan(0);
        spray++;
      }
      expect(spray > 0).toBe(!winter);
    }
  });

  it('keeps its boats on the water and lets them travel without a jump', () => {
    const noise = buildNoise();
    for (const winter of [false, true]) {
      const s = createScenery('norway', noise, winter), at = (x, clock) => { s.move(x, clock, true); return [...s.view.boats]; };
      for (let t = 0; t < 4000; t += 7) {
        const x = 5e5 + t * SPEED, now = at(x, 9e4 + t), next = at(x, 9e4 + t + 0.02);
        expect(s.view.moverCount).toBeLessThan(64);
        for (const m of now) {
          for (const k of [-0.5, 0, 0.5]) expect(landHeight(noise, x + m.x + k * m.wide, m.d + 8)).toBeLessThan(0);
          if (Math.abs(m.x) < 100) expect(next.some((c) => c.name === m.name && Math.abs(c.x - m.x) < 0.2 && c.d === m.d)).toBe(true);
        }
      }
    }
  });

  it('every picture sits inside its sheet', () => {
    for (const sheet of Object.values(ATLAS)) for (const [x, y, w, h] of Object.values(sheet)) {
      expect(x >= 0 && y >= 0 && x + w <= 1 && y + h <= 1).toBe(true);
    }
  });

  it('every cabin has its pictures at both sizes, and its window and lamps on the plate', () => {
    for (const [id, { glass, lamps, cup }] of Object.entries(CABINS)) {
      for (const n of ['day', 'night', 'lit-wall', 'lit-table']) for (const size of ['', '-4k']) {
        expect(existsSync(`site/assets/train/cabin-${id}-${n}${size}.webp`), `${id} ${n}${size}`).toBe(true);
      }
      expect(0 < glass[0] && glass[0] < glass[2] && glass[2] < 1 && 0 < glass[1] && glass[1] < glass[3] && glass[3] < 1).toBe(true);
      for (const n of ['near', 'moon']) expect(existsSync(`site/assets/train/cabin-${id}-${n}.webp`), `${id} ${n}`).toBe(true);
      for (const [x, y] of [...lamps, cup]) expect(x > 0 && x < 1920 && y > 0 && y < 1081).toBe(true);
    }
    expect(existsSync('site/assets/train/steam.webp')).toBe(true);
    for (const name of ['glass', 'frost', 'sheen']) expect(existsSync(`site/assets/train/cabin-${name}.webp`)).toBe(true);
  });

  // The sheet is packed by the script that cuts it: its numbers and the picture go together.
  it('has every loose piece whole on its sheet, turning about a point of its own', () => {
    for (const [id, cabin] of Object.entries(CABINS)) for (const [set, sheet] of [['loose', 'loose'], ['drink', 'cup']]) {
      if (set === 'loose' && !cabin.loose) continue; // but every cabin has a drink
      const { row, pieces } = cabin[set], file = readFileSync(`site/assets/train/cabin-${id}-${sheet}.webp`);
      expect(file.toString('latin1', 12, 16)).toBe('VP8X'); // the kind with clear parts
      const wide = file.readUIntLE(24, 3) + 1, tall = file.readUIntLE(27, 3) + 1;
      expect(row * 5).toBe(tall); // four lights and the shapes
      let end = 0;
      pieces.forEach(({ at: [x, y, w, h], from, pin, on }, i) => {
        expect(from, `${id} ${i}`).toBeGreaterThanOrEqual(end); end = from + w * 2;
        expect(h * 2).toBeLessThanOrEqual(row);
        expect(pin[0] >= x && pin[0] <= x + w && pin[1] >= y && pin[1] <= y + h, `${id} ${i}`).toBe(true);
        if (on !== undefined) expect(on).toBeLessThan(i); // what carries it moves first
      });
      expect(end).toBeLessThanOrEqual(wide); expect(end).toBeGreaterThan(wide - 8);
    }
  });

  it('has each cabin\'s moonlight cut to the box it is laid in, once for the table lamp off and once lit', () => {
    for (const id of Object.keys(CABINS)) {
      const file = readFileSync(`site/assets/train/cabin-${id}-moon.webp`);
      expect(file.toString('latin1', 12, 16)).toBe('VP8X');
      expect([file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1], id).toEqual([MOON_BOX[2], MOON_BOX[3] * 2]);
    }
    expect([MOON_BOX[0] + MOON_BOX[2], MOON_BOX[1] + MOON_BOX[3]]).toEqual([1920, 1081]); // to the corner of the plate
  });

  it('keeps every drink in its cup, however the train jolts', () => {
    for (const [id, { drink: { pieces: [inside, drink, shine, front] } }] of Object.entries(CABINS)) {
      expect([inside.still, front.still, shine.on], id).toEqual([true, true, 1]);
      const tip = drink.most * drink.give * Math.PI / 180, up = drink.most * drink.heave;
      const top = drink.at[1] - up, side = drink.pin[1] - tip * drink.at[2] / 2 - up;
      expect(top, id).toBeGreaterThan(inside.at[1] + 1); // the far side of it stays under the brim
      expect(side, id).toBeGreaterThan(inside.at[1] + inside.at[3] * 0.4); // and so do its ends, where the brim curves down
      expect(shine.give, id).toBeGreaterThan(drink.give / 2); // besides the drink's own: light thrown by a mirror goes farther than the mirror
      // Tipped as far as it goes, its lower edge stays behind the front: seen, it lay on the drink like a lens.
      const lift = shine.most * ((drink.heave + shine.heave) + (drink.give + shine.give) * Math.PI / 180 * shine.at[2] / 2);
      expect(front.at[1] + front.at[3], id).toBeGreaterThan(shine.at[1] + shine.at[3]);
      expect(shine.at[1] + shine.at[3] - lift, id).toBeGreaterThan(drink.at[1] + drink.at[3] / 2);
    }
  });
});

describe('the light', () => {
  it('has quiet and bright spells of northern lights without abrupt changes', () => {
    const levels = Array.from({ length: 1200 }, (_, second) => auroraAt(second));
    expect(Math.min(...levels)).toBeGreaterThanOrEqual(0);
    expect(Math.min(...levels)).toBeLessThan(0.2);
    expect(Math.max(...levels)).toBeGreaterThan(1);
    expect(Math.max(...levels.slice(1).map((v, i) => Math.abs(v - levels[i])))).toBeLessThan(0.06);
  });

  it('knows where the sun is', () => {
    // New York: solar noon in midsummer is 90 - 40.7 + 23.4; midwinter, minus.
    expect(sunAltitude(new Date('2026-06-21T16:58:00Z'), 40.7, -74)).toBeCloseTo(72.7, 0);
    expect(sunAltitude(new Date('2026-12-21T16:54:00Z'), 40.7, -74)).toBeCloseTo(25.9, 0);
    // Sunset there on 25 December 2026 is 4:34 pm: the centre at about -0.8.
    expect(Math.abs(sunAltitude(new Date('2026-12-25T21:34:00Z'), 40.7, -74) + 0.8)).toBeLessThan(0.7);
  });

  it('blends three looks that always add up', () => {
    for (let a = -90; a <= 90; a += 1) {
      const m = moodAt(a);
      expect(m.day + m.gold + m.night).toBeCloseTo(1, 9);
      expect(Math.min(m.day, m.gold, m.night)).toBeGreaterThanOrEqual(0);
    }
    expect(moodAt(40).day).toBe(1);
    expect(moodAt(2).gold).toBe(1);
    expect(moodAt(-20).night).toBe(1);
    expect(lookFor('norway', moodAt(40)).lit).toBe(0); // windows are dark by day
    expect(lookFor('norway', moodAt(-20)).lit).toBe(1);
  });
});

describe('the pace', () => {
  const run = (pacer, ms, gap, from = 0) => {
    const seen = [];
    for (let t = from; t < from + ms; t += gap) seen.push(pacer.tick(t));
    return seen;
  };

  it('draws every refresh at full size on a board that keeps up', () => {
    const p = createPacer();
    const seen = run(p, 60000, 1000 / 60);
    expect(seen.every((v) => v === 'draw')).toBe(true);
    expect(p.scale).toBe(1);
    expect(p.stats().fps).toBeCloseTo(60, 0);
  });

  it('rides out the odd stall', () => {
    const p = createPacer();
    let t = 0;
    for (let i = 0; i < 6000; i++) p.tick(t += i % 40 === 0 ? 120 : 1000 / 60);
    expect(p.stats().step).toBe(0);
  });

  it('drops pixels, then settles at 30 a second', () => {
    const p = createPacer();
    let t = 0, step = 0;
    // This board manages 30: every full-rate frame takes two refreshes.
    while (t < 60000) { p.tick(t); t += PLAIN_STEPS[p.stats().step].rate === 60 ? 33.4 : 1000 / 60; step = Math.max(step, p.stats().step); }
    expect(step).toBe(2);
    expect(PLAIN_STEPS[2].rate).toBe(30);
    expect(p.stats().fps).toBeCloseTo(30, 0);
  });

  it.each([[120, 60, 0], [90, 60, 0], [75, 60, 0], [50, 50, 0], [30, 30, 2], [24, 24, 3]])('on a %i Hz screen draws %i a second, at step %i', (hz, want, step) => {
    const p = createPacer();
    const seen = run(p, 90000, 1000 / hz);
    expect(seen).not.toContain('fail');
    expect(p.stats().step).toBe(step);
    expect(Math.abs(p.stats().fps - want)).toBeLessThan(want * 0.04);
  });

  it('holds on at every steady refresh from 24 to 144 Hz, and lets 20 go', () => {
    for (let hz = 24; hz <= 144; hz++) {
      const p = createPacer();
      expect(run(p, 120000, 1000 / hz), `${hz} Hz`).not.toContain('fail');
      expect(p.stats().fps, `${hz} Hz`).toBeGreaterThan(22);
    }
    expect(run(createPacer(), 120000, 50)).toContain('fail');
  });

  it('starts sharper on a dense screen, and gives that up first', () => {
    expect(createPacer(1).scale).toBe(1);
    const p = createPacer(1.5), seen = new Set();
    for (let t = 0; t < 40000; t += 1000 / 30) { p.tick(t); seen.add(p.scale); }
    expect([...seen].slice(0, 4)).toEqual([1.5, 1.25, 1.125, 1]);
    expect(run(createPacer(1.5), 60000, 1000 / 60)).not.toContain('skip');
  });

  it('keeps 60, and its pixels, through the Desk Pro G2 timer crossing its panel every 8 s', () => {
    const p = createPacer(1.5);
    for (let t = 0; t < 120000;) { p.tick(t); t += t % 8000 > 7550 ? 1000 / 30 : 1000 / 60; }
    expect(p.stats().step).toBe(0);
  });

  it('qualifies for a later retry across Desk Pro timer crossings but not at a sustained 54 fps', () => {
    for (let offset = 0; offset < 8000; offset += 1000) {
      const healthy = [];
      const p = createPacer(1.25, 1, undefined, step => healthy.push(step));
      for (let t = offset; t < offset + 130000;) { p.tick(t); t += t % 8000 > 7550 ? 1000 / 30 : 1000 / 60; }
      expect(healthy).toEqual([1]);
      expect(p.scale).toBe(1.125);
    }
    const healthy = [];
    run(createPacer(1.25, 1, undefined, step => healthy.push(step)), 250000, 1000 / 54);
    expect(healthy).toEqual([]);
  });

  it('starts where it is told to, and says each step down', () => {
    const told = [], p = createPacer(1.25, 1, (step) => told.push(step));
    expect(p.scale).toBe(1.125);
    let t = 0;
    for (let v = ''; v !== 'fail'; t += 90) v = p.tick(t);
    expect(told).toEqual([2, 3, 4, 5, 6]);
    expect(stepsFor(1.25)).toHaveLength(6);
    expect(createPacer(1.25, 6).scale).toBe(0.6); // too slow last time, tried again at the lowest
  });

  it('records both failing windows and waits for two clean minutes before suggesting a retry', () => {
    const drops = [], healthy = [];
    const p = createPacer(1.25, 0, (step, why) => drops.push([step, why]), step => healthy.push(step));
    run(p, 12000, 25);
    expect(drops).toEqual([[1, { scale: 1.25, rate: 60, windows: [
      { fps: 40.25, late: 0, frames: 161, slow: true, tardy: false },
      { fps: 40, late: 0, frames: 160, slow: true, tardy: false },
    ] }]]);
    run(p, 90000, 1000 / 60, 12000);
    p.rest();
    run(p, 90000, 1000 / 60, 102000);
    expect(healthy).toEqual([]);
    run(p, 170000, 1000 / 60, 192000);
    expect(healthy).toEqual([1]);
    expect(p.scale).toBe(1.125);
    expect(stepsFor(1.125).map(s => s.scale)).toEqual([1.125, 1, 0.8, 0.8, 0.6]);
  });

  it('a page shown once a second is not told as a slow board', () => {
    const told = [], p = createPacer(1.25, 0, (step) => told.push(step));
    expect(run(p, 60000, 1100)).toContain('fail');
    expect(told).toEqual([]);
  });

  // Frames as they arrived on the real boards (2026-12-27): the share of late
  // ones in a thick wood at each sharpness.
  it.each([['a first Board Pro', 1.25, (scale) => (scale > 1 ? 0.25 : 0.03), 2], ['a Desk Mini', 1, () => 0.003, 0], ['a Desk Pro G2', 1.25, () => 0.03, 0]])('%s ends up at the sharpness it can hold', (_, sharp, late, step) => {
    const p = createPacer(sharp);
    let owed = 0;
    for (let t = 0; t < 600000;) { p.tick(t); owed += late(p.scale); const miss = owed >= 1; if (miss) owed--; t += (miss ? 2 : 1) * 1000 / 60; }
    expect(p.stats().step).toBe(step);
  });

  it('gives up on a board that cannot manage even that', () => {
    expect(run(createPacer(), 120000, 90)).toContain('fail');
    expect(run(createPacer(), 120000, 1100)).toContain('fail');
    const p = createPacer(), seen = [];
    for (let i = 0, t = 0; i < 60; i++) seen.push(p.tick(t += i % 2 ? 870 : 1130));
    expect(seen).toContain('fail');
  });

  it('does not count time spent hidden against the board', () => {
    const p = createPacer();
    let t = 0;
    for (let i = 0; i < 40; i++) { for (let k = 0; k < 60; k++) p.tick(t += 1000 / 60); t += 5000; }
    expect(p.stats().step).toBe(0);
  });
});

describe('winter in Norway', () => {
  it('runs from the middle of November to the end of March', () => {
    const on = (m, d) => isWinter(new Date(2026, m - 1, d));
    expect([on(11, 14), on(11, 15), on(12, 25), on(3, 31), on(4, 1), on(7, 1)]).toEqual([false, true, true, true, false, false]);
  });

  it('draws every tree and house of the summer in its winter form, in the same place', () => {
    const noise = buildNoise(), [a, b] = [false, true].map((w) => createScenery('norway', noise, w));
    a.update(50000); b.update(50000);
    // Well inside the glass: at its edges a bare birch, being narrower, comes in a little later.
    const [summer, white] = [a, b].map(({ view }) => Array.from({ length: view.cardCount }, (_, i) => view.cards.subarray(i * CARD_FLOATS, (i + 1) * CARD_FLOATS)).filter((c) => c[10] === 0 && Math.abs(c[0]) < c[2] * 0.4).map((c) => c[2]));
    expect(summer.length).toBeGreaterThan(80);
    expect(white).toEqual(summer);
  });
});

describe('what comes by', () => {
  // Every so many minutes the same again is what this is here to keep away.
  it('keeps no beat: fjords of three sizes, one in five missing but never two together, and a grand one often enough', () => {
    const all = Array.from({ length: 1200 }, (_, i) => arm(i - 600)), there = all.filter((a) => !a.none);
    expect(there.length / all.length).toBeGreaterThan(0.72); expect(there.length / all.length).toBeLessThan(0.84);
    all.forEach((a, i) => { if (a.none) expect(all[i + 1]?.none).toBeFalsy(); });
    for (const [least, most] of [[0, 180], [180, 330], [330, 999]]) {
      const share = there.filter((a) => a.wide >= least && a.wide < most).length / there.length;
      expect(share).toBeGreaterThan(0.18); expect(share).toBeLessThan(0.55);
    }
    const grand = there.filter((a) => a.wide > 330);
    for (let i = 1; i < grand.length; i++) expect((grand[i].x - grand[i - 1].x) / SPEED / 60).toBeLessThan(45);
    const apart = there.slice(1).map((a, i) => (a.x - there[i].x) / SPEED / 60).sort((a, b) => a - b); // minutes
    expect(apart[Math.floor(apart.length * 0.9)] - apart[Math.floor(apart.length * 0.1)]).toBeGreaterThan(4);
    expect(apart.at(-1)).toBeLessThan(14);
  });

  // The shader finds the three that matter by counting from the middle one.
  it('leaves no mark on the land where a fjord is missing', () => {
    const noise = buildNoise(), gone = Array.from({ length: 200 }, (_, i) => arm(i)).filter((a) => a.none);
    expect(gone.length).toBeGreaterThan(30);
    for (const { x } of gone) {
      expect(lift(x)).toBeLessThan(2);
      // Shore all the way past, and no crease in it.
      for (const d of [700, 1500, 3000]) for (let o = -300; o <= 300; o += 60) {
        const h = (e) => landHeight(noise, x + o + e, d);
        expect(h(0), `${x + o}, ${d} m out`).toBeGreaterThan(0);
        expect(Math.abs((h(4) - h(1)) - (h(-1) - h(-4))) / 3).toBeLessThan(1.5);
      }
    }
  });

  it('draws islands and cabins in an order of chance, none twice running', () => {
    for (const list of [['a', 'b', 'c', 'd', 'e', 'f', null, null, null], ['a', 'b', 'c', 'd'], ['a', 'b', 'c', null]]) {
      const kinds = list.filter(Boolean), met = Array.from({ length: 900 }, (_, i) => turns(list, i - 450, 77)).filter(Boolean);
      expect(met.length / 900).toBeCloseTo(kinds.length / list.length, 1);
      for (const k of kinds) expect(met.filter((m) => m === k).length / met.length).toBeCloseTo(1 / kinds.length, 1);
      met.forEach((k, i) => { expect(met[i + 1]).not.toBe(k); if (kinds.length > 5) expect(met[i + 2]).not.toBe(k); });
      expect(new Set(kinds.map((_, i) => met.slice(i * kinds.length, (i + 1) * kinds.length).join())).size).toBeGreaterThan(1);
    }
  });

  it('is settled country in places and wild in others, and churches are rare', () => {
    const there = Array.from({ length: 3000 }, (_, i) => settled(i)), share = there.filter(Boolean).length / 3000;
    expect(share).toBeGreaterThan(0.25); expect(share).toBeLessThan(0.45);
    const blocks = Array.from({ length: 300 }, (_, k) => there.slice(k * 10, k * 10 + 10).filter(Boolean).length);
    expect(blocks.filter((n) => n <= 1).length).toBeGreaterThan(20); // four kilometres with a house or two at most
    expect(blocks.filter((n) => n >= 5).length).toBeGreaterThan(40);
    let alone = 0, row = 0; // never a quarter of an hour without a house, nor a third hamlet right after two
    for (const home of there) { alone = home ? 0 : alone + 1; row = home ? row + 1 : 0; expect(alone).toBeLessThan(14); expect(row).toBeLessThan(3); }
    const holy = there.filter((home, i) => home && hamlet(i).some((n) => /church/.test(n))).length;
    expect(holy).toBeGreaterThan(40); expect(holy / (share * 3000)).toBeLessThan(0.3);
  });
});

describe('the land behind a fjord', () => {
  it('closes without a fold where its two sides meet', () => {
    const noise = buildNoise();
    let seen = 0;
    for (let i = 0; i < 60; i++) for (const past of [1.05, 1.2, 1.4]) {
      if (arm(i).none) continue;
      const a = arm(i), d = a.long * past, x = armMiddle(a, d), h = (o) => landHeight(noise, x + o, d);
      if (d > 9000) continue;
      seen++;
      // How much the slope changes within a few metres: 10 where it was a crease.
      expect(Math.abs((h(4) - h(1)) - (h(-1) - h(-4))) / 3, `fjord ${i}`).toBeLessThan(1.5);
    }
    expect(seen).toBeGreaterThan(80);
  });
});

describe('buildings', () => {
  it('never repeat within a hamlet, nor across adjacent stretches', () => {
    const met = new Set();
    for (let i = -300; i < 300; i++) {
      const pair = [...hamlet(i), ...hamlet(i + 1)];
      expect(hamlet(i).length).toBeGreaterThanOrEqual(1);
      expect(hamlet(i).some((n) => ['redhouse', 'redbarn', 'turfcabin', 'boathouse', 'rorbuer', 'netshed', 'bunkhouse', 'smokehouse', 'fisherhut'].includes(n))).toBe(true);
      expect(new Set(pair).size).toBe(pair.length);
      pair.forEach((name) => met.add(name));
    }
    const townOnly = ['merchant', 'seahouse', 'pension', 'villa', 'school', 'saltstore', 'postoffice', 'vicarage'];
    expect(met).toEqual(new Set(Object.keys(HOUSES.norway.models).filter(name => !townOnly.includes(name))));
    const town = new Set();
    PORTS.town.build({ house: name => town.add(name), rock() {}, quay() {}, timber() {} });
    for (const name of townOnly) expect(town.has(name), name).toBe(true);
    for (const name of met) for (const set of ['norway', 'norway-winter']) expect(HOUSES[set].models[name], name).toBeDefined();
  });
});

describe('which boards are offered it', () => {
  it('a board saved on the old Midwest route gets a screensaver that exists', () => {
    expect(SCREENSAVER_SOURCES).toContain(normalizeConfig({ v: 3, screensaver: { source: 'trainmidwest' } }).screensaver.source);
  });

  it('is a known source, offered on production as on beta', () => {
    for (const id of Object.keys(TRAIN_SOURCES)) {
      expect(SCREENSAVER_SOURCES).toContain(id);
      expect(isLaunched(id, 'beta.idlescreen.app')).toBe(true);
      expect(isLaunched(id, 'idlescreen.app')).toBe(true);
      expect(normalizeConfig({ screensaver: { source: id } }).screensaver.source).toBe(id);
    }
  });

  it('is kept by a config that reaches production from beta', () => {
    vi.stubGlobal('location', { hostname: 'idlescreen.app' });
    expect(normalizeConfig({ screensaver: { source: 'trainnorway', light: 'night' } }).screensaver).toMatchObject({ source: 'trainnorway', light: 'night' });
    vi.unstubAllGlobals();
  });
});

describe('as a screensaver', () => {
  const TRAIN = { screensaver: { source: 'trainnorway', strip: true }, art: { every: 30 }, loc: { lat: 40, lon: -74 } };
  const CLOCK = { screensaver: { source: 'clock', strip: true } };
  const live = () => engine.views.filter((v) => v.live).length;
  const flush = async () => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1); };

  beforeEach(async () => {
    await import('../site/js/train/engine.js');
    vi.useFakeTimers();
    Object.assign(engine, { views: [], refuse: false, hold: null, missing: false });
    const kept = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
    vi.stubGlobal('Image', class { set src(v) { queueMicrotask(() => this.onload?.()); } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    document.body.innerHTML = '<section id="grid"></section><section id="ambient" hidden><div id="backdrop" hidden></div><div id="slideshow"></div><div id="clockface" hidden></div><div id="strip"></div></section>';
    initScreensaver({ photos: async () => [{ img: 'https://x.test/a.jpg', title: 'A' }, { img: 'https://x.test/b.jpg', title: 'B' }], backdrops: async () => [] });
  });
  afterEach(() => { setMode('dashboard', CLOCK); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('goes up once, stays up through the minute calls, and stops with ambient', async () => {
    setMode('ambient', TRAIN); setMode('ambient', TRAIN);
    await flush();
    setMode('ambient', TRAIN);
    await flush();
    expect(shownSource()).toBe('trainnorway');
    expect(engine.views).toHaveLength(1);
    expect(engine.views[0].opts).toMatchObject({ route: 'norway', loc: TRAIN.loc });
    setMode('dashboard', TRAIN);
    expect(live()).toBe(0);
  });

  it('waits for signage to become visible before starting the train, even after the picture deadline', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    setMode('ambient', TRAIN); setMode('ambient', TRAIN);
    await vi.advanceTimersByTimeAsync(30000);
    expect(engine.views).toHaveLength(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(engine.views).toHaveLength(1);
    expect(shownSource()).toBe('trainnorway');
  });

  it('retries on wake if the display slept during loading, but cancels when leaving ambient', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let finish;
    engine.hold = new Promise((resolve) => { finish = resolve; });
    setMode('ambient', TRAIN);
    await flush();
    hidden.mockReturnValue(true);
    engine.refuse = true;
    await vi.advanceTimersByTimeAsync(21000);
    finish();
    await flush();
    engine.refuse = false;
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(shownSource()).toBe('trainnorway');
    setMode('dashboard', TRAIN);
    hidden.mockReturnValue(true);
    setMode('ambient', TRAIN);
    setMode('dashboard', TRAIN);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(engine.views).toHaveLength(1);
    expect(live()).toBe(0);
  });

  it('is told the light and snow chosen for it', async () => {
    setMode('ambient', { ...TRAIN, screensaver: { ...TRAIN.screensaver, light: 'night', snow: 'never' } });
    await flush();
    expect(engine.views[0].opts).toMatchObject({ light: 'night', snow: 'never' });
  });

  it('rocks unless told not to, and stops at once when the setting changes', async () => {
    const still = { ...TRAIN, screensaver: { ...TRAIN.screensaver, sway: false } };
    setMode('ambient', TRAIN);
    await flush();
    expect(engine.views[0].opts.sway).toBe(true);
    const told = engine.views[0].setSway = vi.fn();
    setMode('ambient', still);
    expect(told).toHaveBeenLastCalledWith(false);
    setMode('dashboard', still); setMode('ambient', still);
    await flush();
    expect(engine.views.at(-1).opts.sway).toBe(false);
  });

  it('never leaves a view running behind the dashboard when it arrives late', async () => {
    let go; engine.hold = new Promise((r) => { go = r; });
    setMode('ambient', TRAIN);
    await flush();
    setMode('dashboard', TRAIN);
    go();
    await flush();
    expect(live()).toBe(0);
    expect(shownSource()).toBe(null);
  });

  it('gives the glass to a clock picked in its place', async () => {
    setMode('ambient', TRAIN); await flush();
    setMode('ambient', CLOCK); await flush();
    expect(live()).toBe(0);
    expect(shownSource()).toBe('clock');
  });

  it('falls back to Art on a board that cannot show it', async () => {
    engine.refuse = true;
    setMode('ambient', TRAIN); await flush();
    expect(shownSource()).toBe('art');
  });

  it('hands the screen to Art when the view has to stop mid-run', async () => {
    setMode('ambient', TRAIN); await flush();
    engine.refuse = true;
    engine.views[0].live = false;
    engine.views[0].opts.onFail('too slow');
    await flush();
    expect(shownSource()).toBe('art');
    expect(document.querySelector('#slideshow').hidden).toBe(false);
  });

  const swipe = (dx) => {
    const at = (type, x) => document.querySelector('#ambient').dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: 300, pointerId: 1, isPrimary: true }));
    at('pointerdown', 800); at('pointerup', 800 + dx);
  };

  it('opens in the next cabin each time it starts, round and round', async () => {
    const seen = [];
    for (let i = 0; i < 4; i++) {
      setMode('ambient', TRAIN); await flush();
      seen.push(engine.views.at(-1).cabin);
      setMode('dashboard', TRAIN);
    }
    expect(seen).toEqual(['oak', 'dining', 'heritage', 'oak']);
    expect(nextCabin('a cabin since retired')).toBe('oak');
  });

  it('changes cabin on a swipe, two for two, and the next start carries on from there', async () => {
    setMode('ambient', TRAIN); await flush();
    const [view] = engine.views;
    swipe(-300); await vi.advanceTimersByTimeAsync(1200);
    expect(view.cabin).toBe('dining');
    swipe(300); await vi.advanceTimersByTimeAsync(1200);
    expect(view.cabin).toBe('oak');
    swipe(-300); swipe(-300); await vi.advanceTimersByTimeAsync(1200);
    expect(view.cabin).toBe('heritage');
    engine.missing = true;
    swipe(-300); await vi.advanceTimersByTimeAsync(1200);
    expect(view.cabin).toBe('heritage'); // stays seated, and lit
    expect(view.el.style.opacity).toBe('');
    engine.missing = false;
    setMode('dashboard', TRAIN); setMode('ambient', TRAIN); await flush();
    expect(engine.views.at(-1).cabin).toBe('oak');
  });

  it('comes back to the cabin it was in when the next one is too slow, and lands on the newest swipe', async () => {
    setMode('ambient', TRAIN); await flush();
    const [view] = engine.views;
    engine.slow = () => new Promise(() => {});
    swipe(-300); await vi.advanceTimersByTimeAsync(2500);
    expect(view.el.style.opacity).toBe('0');
    await vi.advanceTimersByTimeAsync(1500);
    expect([view.cabin, view.el.style.opacity]).toEqual(['oak', '']);
    // Without motion there is no fade to supersede: the first cabin arriving last must not win.
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    engine.slow = (id) => new Promise((r) => { setTimeout(r, id === 'dining' ? 800 : 100); });
    swipe(-300); swipe(-300); await vi.advanceTimersByTimeAsync(1500);
    expect(view.cabin).toBe('heritage');
    engine.slow = null;
  });

  it('hands a tap to the train, and only the train', async () => {
    setMode('ambient', TRAIN); await flush();
    const strip = document.querySelector('#strip');
    strip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(engine.views[0].tapped).toEqual([strip]);
    setMode('ambient', CLOCK); await flush();
    strip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(engine.views[0].tapped).toHaveLength(1);
  });

  it('replaces the Big clock that covered a slow start', async () => {
    let go; engine.hold = new Promise((r) => { go = r; });
    setMode('ambient', TRAIN);
    await vi.advanceTimersByTimeAsync(11000);
    expect(shownSource()).toBe('clock');
    go(); await flush();
    expect(shownSource()).toBe('trainnorway');
    expect(document.querySelector('#clockface').hidden).toBe(true);
  });
});

describe('the 3D trees', () => {
  const all = [false, true].map((winter) => ({ route: 'norway', winter, set: growTrees(winter) }));

  it('are whole: every corner is a number, every face points at a corner, each about a unit tall', () => {
    for (const { set } of all) for (const [name, { at, index }] of Object.entries(set)) {
      const n = at.length / TREE_FLOATS;
      expect(at.every(Number.isFinite), name).toBe(true);
      expect(index.length % 3, name).toBe(0);
      expect(index.reduce((a, b) => Math.max(a, b), 0), name).toBeLessThan(n);
      let top = 0;
      for (let i = 1; i < at.length; i += TREE_FLOATS) top = Math.max(top, at[i]);
      expect(top, name).toBeGreaterThan(0.7);
      expect(top, name).toBeLessThan(1.5); // a stump has its cap of snow
    }
  });

  it('keeps every spruce tip across the water, with the extra bend only on the near bank', () => {
    for (const { set } of all) for (let i = 1; i <= 5; i++) {
      const far = set[`spruce${i}`], near = set[`near-spruce${i}`];
      const ends = (model) => [...new Set(model.index)]
        .map((v) => v * TREE_FLOATS)
        .filter((at) => model.at[at + 11] === Math.fround(0.40))
        .map((at) => model.at.slice(at, at + 3).join());
      expect(ends(near).length).toBeGreaterThan(200);
      expect(ends(far)).toEqual(ends(near));
      expect(far.index.length).toBeLessThan(near.index.length * 0.55);
    }
  });

  it('anchors spruce trunks and crowns and releases snow from flexible branch tips', () => {
    for (const { set } of all) for (const name of ['nearspruce', 'near-mid1', 'spruce1']) {
      const { at, tips } = set[name], ends = new Set();
      let rigid = 0;
      for (let i = 0; i < at.length; i += TREE_FLOATS) {
        const motion = at[i + 11];
        if (!at[i + 10] || at[i + 1] > 0.99) rigid = Math.max(rigid, Math.abs(motion));
        if (motion === Math.fround(0.40)) ends.add(at.slice(i, i + 3).join());
      }
      expect(rigid).toBe(0);
      expect(tips.length).toBeGreaterThan(0);
      for (const tip of tips) expect(ends.has(new Float32Array(tip).join())).toBe(true);
    }
  });

  it('carries loose snow across a scenery rebuild, then lets it disperse', () => {
    for (const { set, winter } of all) {
      const tips = Object.fromEntries(Object.entries(set).filter(([, m]) => m.tips).map(([k, m]) => [k, m.tips]));
      const s = createScenery('norway', noise, winter, Object.keys(set), tips);
      function puff(x, clock) {
        s.update(x);
        s.move(x, clock, 0);
        const { movers, moverCount } = s.view;
        for (let i = 0; i < moverCount * CARD_FLOATS; i += CARD_FLOATS) {
          if (movers[i + 10] === 10) return { x: x + movers[i], y: movers[i + 1], width: movers[i + 8] };
        }
      }
      const start = puff(2399, 3.9);
      if (!winter) {
        expect(start).toBeUndefined();
        continue;
      }
      expect(puff(2400, 3.9).x).toBeCloseTo(start.x, 4);
      const later = puff(2400, 4.35);
      expect(later.x).toBeLessThan(start.x);
      expect(later.y).toBeLessThan(start.y);
      expect(later.width).toBeGreaterThan(start.width);
      expect(puff(2400, 5)).toBeUndefined();
    }
  });

  it('sweeps winter powder along the ground across a scenery rebuild', () => {
    const scene = createScenery('norway', noise, true);
    function drift(x, clock, s = scene) {
      s.update(x);
      s.move(x, clock, 0);
      const { movers, moverCount } = s.view;
      for (let i = 0; i < moverCount * CARD_FLOATS; i += CARD_FLOATS) {
        if (movers[i + 10] !== 11 || Math.abs(movers[i]) > 15) continue;
        return { x: x + movers[i], y: movers[i + 1], d: movers[i + 2], h: movers[i + 3] };
      }
    }
    const start = drift(3999, 0.65);
    expect(drift(4000, 0.65)).toEqual(start);
    const end = drift(4000, 1.15);
    expect(end.x).toBeLessThan(start.x);
    for (const { x, y, d, h } of [start, end]) {
      const ground = woodHeight(noise, x, d);
      expect(y).toBeLessThan(ground);
      expect(y + h).toBeGreaterThan(ground);
    }
    expect(drift(4000, 5)).toBeUndefined();
    expect(drift(4000, 0.65, createScenery('norway', noise, false))).toBeUndefined();
  });

  it('grow the same every time', () => {
    expect(growTrees().near1.at).toEqual(all[0].set.near1.at);
  });

  it('keeps the rock crests ordered along the moon rays, even at the narrow ends', () => {
    for (const ridge of Object.values(RIDGES)) {
      const skyline = ridge.map(([x, , z]) => x - 0.31 * z); // SKYLINES in engine.js
      for (let i = 1; i < skyline.length; i++) expect(skyline[i]).toBeGreaterThan(skyline[i - 1]);
    }
  });

  it('keeps the cuttings before broad fjords, with clear approaches to the bridges', () => {
    const seen = new Set();
    for (const { route, winter, set } of all) {
      const s = createScenery(route, noise, winter, Object.keys(set));
      for (let i = 0; i < 16; i++) {
        const a = arm(i);
        for (let x = a.x - 210; x <= a.x; x += 40) {
          s.update(x);
          const { runs, stands, base } = s.view;
          const cut = runs.find(({ name }) => name.startsWith('nearcut'));
          if (!cut) continue;
          const centre = base + stands[cut.from * STAND_FLOATS];
          expect(a.rise).toBeGreaterThan(12);
          expect(a.x - centre).toBeGreaterThanOrEqual(90);
          expect(a.x - centre).toBeLessThanOrEqual(205);
          seen.add(cut.name);
          // A birch rooted in the verge would poke through the rock.
          for (const { name, from, count } of runs) if (/^near[1-4]$/.test(name)) {
            for (let j = from; j < from + count; j++) expect(Math.abs(base + stands[j * STAND_FLOATS] - centre)).toBeGreaterThan(24);
          }
        }
      }
    }
    expect(seen.size).toBe(3);
  });

  it('keeps fallen stones off the base of the kilometre posts', () => {
    const s = createScenery('norway', noise, false, Object.keys(all[0].set));
    for (const x of [123000, 219000]) {
      s.update(x);
      const { runs, stands, base } = s.view;
      expect(runs.some(({ name }) => name === 'nearmarker')).toBe(true);
      for (const { name, from, count } of runs) if (name.startsWith('nearstone')) {
        for (let i = from; i < from + count; i++) expect(Math.abs(base + stands[i * STAND_FLOATS] - x)).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('keeps the rock and kilometre posts still in the wind and plants them below grade', () => {
    for (const [name, { at }] of Object.entries(all[0].set)) {
      if (!name.startsWith('nearcut') && name !== 'nearmarker') continue;
      let base = Infinity;
      for (let i = 0; i < at.length; i += TREE_FLOATS) {
        base = Math.min(base, at[i + 1]);
        if (at[i + 10] || at[i + 11]) expect.fail(name + ' moves with the trees');
      }
      expect(base).toBeLessThan(0);
    }
  });

  it('supports both ends of every rail with a single post, including either side of the entrance', () => {
    for (const { route, winter, set } of all) {
      const s = createScenery(route, noise, winter, Object.keys(set));
      s.update(cabinAt(15).x);
      const { stands, runs } = s.view;
      const posts = [], ends = new Set();
      for (const { name, from, count } of runs) {
        if (!['nearfence', 'nearpost', 'nearmailbox'].includes(name)) continue;
        const { at } = set[name];
        // Front face corners at ground level identify the edges of each post.
        const feet = [], rails = new Set();
        for (let i = 0; i < at.length; i += TREE_FLOATS) {
          const [x, y, , , , nz] = at.subarray(i);
          if (nz !== 1) continue;
          if (y < 0) feet.push(x);
          else if (name === 'nearfence' && y < 0.9) rails.add(x);
        }
        for (let j = from; j < from + count; j++) {
          const [origin, , , size] = stands.subarray(j * STAND_FLOATS);
          const mm = (x) => Math.round(1000 * (origin + x * size));
          for (let k = 0; k < feet.length; k += 2) posts.push(mm((feet[k] + feet[k + 1]) / 2));
          for (const x of rails) ends.add(mm(x));
        }
      }
      expect(ends.size).toBeGreaterThan(2);
      expect(new Set(posts).size).toBe(posts.length);
      for (const x of ends) expect(posts).toContain(x);
    }
  });

  it('closes the cottage fence while the flock grazes on dry ground in summer', () => {
    const cottage = cabinAt(15);
    for (const { route, winter, set } of all) {
      const s = createScenery(route, noise, winter, Object.keys(set));
      s.update(cottage.x);
      const { base, stands, runs } = s.view;
      const positions = (kind) => runs.filter((r) => r.name === kind).flatMap(({ from, count }) =>
        Array.from({ length: count }, (_, j) => stands.subarray((from + j) * STAND_FLOATS, (from + j + 1) * STAND_FLOATS)));
      const fence = positions('nearfence').map(([x, , , size]) => (x + base - cottage.x) / size);
      expect(fence.some((x) => x < 0) && fence.some((x) => x > 0)).toBe(true);
      const opening = Math.min(...fence.filter((x) => x > 0)) - Math.max(...fence.filter((x) => x < 0)) - 5;
      if (winter) expect(opening).toBeGreaterThan(0);
      else expect(opening).toBeCloseTo(0);
      const { path } = s.view.homes.find((h) => h.own);
      expect(path.start).toBe(winter ? 35 : 53);
      expect(positions('nearmailbox')).toHaveLength(winter ? 1 : 0);
      expect(positions('nearbike')).toHaveLength(0);
      const flock = positions('nearsheep');
      if (winter) expect(flock).toHaveLength(0);
      else expect(flock.length).toBeGreaterThanOrEqual(3);
      for (const [dx, y, d] of flock) {
        expect(d).toBeLessThan(cottage.d);
        expect(y).toBeGreaterThan(2);
        expect(wooded(base + dx, d)).toBeGreaterThan(0);
      }
    }
  });

  it('mounts one mailbox on the left gatepost and adds a snow cap only in winter', () => {
    for (const { route, winter, set } of all) {
      const s = createScenery(route, noise, winter, Object.keys(set));
      const { x } = cabinAt(50);
      s.update(x);
      const { base, stands, runs } = s.view;
      const mail = runs.filter(r => r.name === 'nearmailbox');
      expect(mail).toHaveLength(1);
      expect(mail[0].count).toBe(1);
      const [dx, , d] = stands.subarray(mail[0].from * STAND_FLOATS);
      expect(base + dx).toBeCloseTo(x - 2.6);
      expect(d).toBe(35);
      expect(set.nearmailbox.at.every((v, i) => i % TREE_FLOATS !== 11 || v === 0)).toBe(true);
      const heights = set.nearmailbox.at.filter((v, i) => i % TREE_FLOATS === 1);
      expect(Math.max(...heights)).toBeCloseTo(winter ? 1.048 : 1);
    }
  });

  it('leaves bicycles out of closed pastures and some open summer gates', () => {
    const s = createScenery('norway', noise, false, Object.keys(all[0].set));
    // Yard 16 would get a bicycle if the pasture opened. Yard 96 is open
    // but has no bicycle, so neither rule can mask a failure of the other.
    for (const [yard, start] of [[16, 53], [96, 35]]) {
      s.update(cabinAt(yard).x);
      expect(s.view.homes[0].path.start).toBe(start);
      expect(s.view.runs.some(r => r.name === 'nearbike')).toBe(false);
    }
  });

  it('leans a summer bicycle against the first rail clear of the gate', () => {
    for (const { route, winter, set } of all) {
      const s = createScenery(route, noise, winter, Object.keys(set));
      const { x } = cabinAt(50);
      s.update(x);
      const { base, stands, runs } = s.view;
      const bike = runs.find(r => r.name === 'nearbike');
      if (winter) {
        expect(bike).toBeUndefined();
        expect(set.nearbike).toBeUndefined();
        continue;
      }
      expect(bike.count).toBe(1);
      const [dx, , d, size, cos] = stands.subarray(bike.from * STAND_FLOATS);
      expect([d, size, cos]).toEqual([35, 1, 1]);
      const { at } = set.nearbike;
      const wheels = new Set();
      let railGap = Infinity;
      for (let i = 0; i < at.length; i += TREE_FLOATS) {
        const [px, y, z] = at.subarray(i);
        const offset = base + dx + px - x;
        expect(offset).toBeGreaterThan(2.6);
        expect(offset).toBeLessThan(2.6 + 1.35 * 5 / 3);
        expect(at[i + 11]).toBe(0); // no wind
        if (y >= 1.35 * 0.77 && y <= 1.35 * 0.865) railGap = Math.min(railGap, z - 1.35 * 0.114);
        if (y < 0.07) {
          expect(y).toBeCloseTo(z * 1.1 / 7, 2); // both tyres touch the sloping verge
          wheels.add(Math.sign(px));
        }
      }
      expect(wheels.size).toBe(2);
      expect(Math.abs(railGap)).toBeLessThan(0.01);
    }
  });

  it('takes each winter path through a clear gate to the foot of the rotated steps or deck', () => {
    const s = createScenery('norway', noise, true, Object.keys(growTrees(true)));
    for (const [x, door, foot] of [[4065, -1, -4.24], [4335, 1.4, -4.04], [10005, -3.1, -6.35], [21885, -1.9, -3.58]]) {
      s.update(x);
      const { homes, runs, base, stands } = s.view;
      const h = homes[0];
      expect(h.own).toBe(true);
      expect(h.x).toBe(x);
      expect(h.path.start).toBe(35);
      const dz = h.path.end - h.d;
      expect(h.cos * h.path.dx + h.sin * dz).toBeCloseTo(door);
      expect(h.cos * dz - h.sin * h.path.dx).toBeCloseTo(foot);
      for (const { from, count } of runs) for (let i = from; i < from + count; i++) {
        const [dx, , d, height] = stands.subarray(i * STAND_FLOATS);
        const offset = base + dx - x;
        if (d >= 16 && d < h.path.start) {
          // Leave sightlines to the mailbox and to the first rail on the right.
          const room = (offset < 0 ? 3 : 4.6) + Math.min(height, 1.5);
          expect(Math.abs(offset)).toBeGreaterThanOrEqual(room);
        }
        if (d >= h.path.start && d <= 53) expect(Math.abs(offset)).toBeGreaterThan(1.5);
      }
    }
  });

  it('keeps boulders clear of the grazing sheep at the edge of the yard', () => {
    const s = createScenery('norway', noise, false, Object.keys(all[0].set));
    s.update(827295);
    const { stands, runs } = s.view;
    const sheep = [], rocks = [];
    for (const { name, from, count } of runs) {
      if (name !== 'nearsheep' && !name.startsWith('nearrock')) continue;
      for (let i = from; i < from + count; i++) {
        const [x, , d, size] = stands.subarray(i * STAND_FLOATS);
        (name === 'nearsheep' ? sheep : rocks).push({ x, d, size });
      }
    }
    expect(sheep).toHaveLength(3);
    for (const a of sheep) for (const b of rocks) {
      expect(Math.hypot(a.x - b.x, a.d - b.d)).toBeGreaterThan(0.7 * a.size + b.size);
    }
  });

  it('leaves room for the worn path to fade into a closed summer pasture', () => {
    const s = createScenery('norway', noise, false, Object.keys(growTrees()));
    s.update(29985);
    const { homes: [home], runs, stands, base } = s.view;
    expect(home.path.start).toBe(53);
    for (const { from, count } of runs) for (let i = from; i < from + count; i++) {
      const [dx, , d] = stands.subarray(i * STAND_FLOATS);
      if (d >= home.path.start - 5 && d <= home.path.start) expect(Math.abs(dx + base - home.x)).toBeGreaterThan(1);
    }
  });

  it('stand wherever the scenery puts a near tree, and nowhere it has a picture for the far ones', () => {
    const noise = buildNoise();
    for (const { route, winter, set } of all) {
      const s = createScenery(route, noise, winter, Object.keys(set));
      let stood = 0;
      for (let x = 20000; x < 26000; x += 400) {
        s.update(x);
        for (const { name, from, count } of s.view.runs) {
          expect(set[name]).toBeDefined();
          stood += count;
          for (let i = from; i < from + count; i++) expect(s.view.stands[i * STAND_FLOATS + 2]).toBeLessThan(SOLID_TO);
        }
        const last = s.view.runs.at(-1);
        if (last) expect((last.from + last.count) * STAND_FLOATS).toBeLessThanOrEqual(s.view.stands.length);
      }
      expect(stood).toBeGreaterThan(0);
    }
  });
});

describe('the spruces on the hills', () => {
  // A hill turns as the train goes by. What grows on it must not know.
  it('stand or not, and as high as they do, whatever the train sees of the hill', () => {
    const [, decided] = SPIRES.vert.match(/vec3 land = terrain\(vec2\(root, p\.y\)\);([^]*?float tall = [^;]+;)/);
    expect(decided).toContain('return');
    expect(decided).not.toMatch(/p\.x|uEye|uAlong|uProj/);
  });
});

describe('the hamlets', () => {
  const MODELS = HOUSES.norway.models, REDS = ['redhouse', 'redbarn', 'turfcabin', 'boathouse', 'rorbuer', 'netshed', 'bunkhouse', 'smokehouse', 'fisherhut'];
  // Valley farms sit on their own mesh and are covered by train-valley.test.js.
  const ride = (s, to, step = 150, each = () => {}, from = 0) => {
    const seen = new Map();
    for (let x = from; x < to; x += step) {
      s.update(x);
      for (const h of s.view.homes) if (!h.farm) { seen.set(`${h.x}`, h); each(h, s, x); }
    }
    return [...seen.values()].sort((a, b) => a.x - b.x);
  };

  it('keeps the same rooms lit when a village is rebuilt or snow arrives', () => {
    const noise = buildNoise(), s = createScenery('norway', noise, true);
    const lights = (scene) => ride(scene, 40000, 200).map((h) => [h.x, h.lights]);
    const first = lights(s);
    expect(lights(s)).toEqual(first);
    expect(lights(createScenery('norway', noise))).toEqual(first);
    const rooms = first.map(([, l]) => l).filter((l) => l.rooms);
    expect(rooms.some((l) => !l.left || !l.right)).toBe(true);
    expect(rooms.every((l) => Math.max(l.left, l.right) > 0 && l.dusk > 0 && l.dusk + 0.24 < 1)).toBe(true);
    expect(new Set(rooms.map((l) => l.dusk)).size).toBeGreaterThan(5);
  }, 30000);

  it('anchors winter smoke to a real chimney and clears it in summer', () => {
    const noise = buildNoise(), mesh = raiseHomes('norway-winter');
    for (const winter of [true, false]) {
      const { update, view } = createScenery('norway', noise, winter);
      const smoke = new Set();
      for (const x of [5800, 9200, 24330, 24860, 48600, 63000, 78600]) {
        update(x);
        for (let i = 0; i < view.cardCount; i++) {
          const at = i * CARD_FLOATS;
          if (view.cards[at + 10] !== 1 || view.cards[at + 4] !== 0) continue; // mainland only
          const [dx, y, d] = view.cards.subarray(at, at + 3);
          // Work backwards into the model and check against the actual chimney cap.
          const house = view.homes.find(h => Math.hypot(h.x - view.base - dx, h.d - d) < 6);
          expect(house?.lights.rooms?.[2]).toBeDefined();
          const { first, count } = mesh.runs[house.name];
          const u = (view.base + dx - house.x) / house.size, v = (d - house.d) / house.size;
          const a0 = u * house.cos + v * house.sin, c0 = v * house.cos - u * house.sin;
          const cap = []; // Some houses have two chimneys. Only count the one under the smoke.
          for (let j = first; j < first + count; j++) {
            const [a, b, c] = mesh.at.subarray(j * HOME_FLOATS, j * HOME_FLOATS + 3);
            if (Math.abs(house.y + b * house.size - y) < 0.001 && Math.hypot(a - a0, c - c0) < 1) cap.push([a, c]);
          }
          const centre = axis => (Math.min(...cap.map(p => p[axis])) + Math.max(...cap.map(p => p[axis]))) / 2;
          expect(a0).toBeCloseTo(centre(0), 3);
          expect(c0).toBeCloseTo(centre(1), 3);
          smoke.add(house.name);
        }
      }
      expect(smoke.has('strandhouse')).toBe(winter);
      if (!winter) expect(smoke.size).toBe(0);
    }
  });

  it('stand where the land does not cut across them', () => {
    const noise = buildNoise(), seen = ride(createScenery('norway', noise), 60000).filter((h) => !h.own && !h.town);
    expect(seen.length).toBeGreaterThan(60);
    // Halfway up each front, at either end: no ground just before it stands higher.
    for (const { name, x, y, d, size } of seen) for (const side of [-0.9, 0.9]) for (const back of [0, 5, 12]) {
      const { top, wide, front } = MODELS[name];
      expect(landHeight(noise, x + side * wide * size, d - Math.min(front, 6) * size - back), name).toBeLessThan(y + top * size * 0.4);
    }
  });

  it('stand clear of the hill behind them, and on no cliff', () => {
    const noise = buildNoise(), s = createScenery('norway', noise), seen = [...ride(s, 225000), ...ride(s, 472000, 150, undefined, 470500)].filter((h) => !h.own);
    for (const { name, x, y, d, size, cos, sin, bank } of seen) {
      const { wide, back, front } = MODELS[name], at = (u, v) => landHeight(noise, x + (cos * u - sin * v) * size, d + (sin * u + cos * v) * size);
      if (!bank) expect(Math.max(...[-1, -0.5, 0, 0.5, 1].flatMap((u) => [0, 0.5, 1].map((v) => at(u * wide, v * back)))), `${name} at ${x}, on the water`).toBeLessThan(2); // under its eaves
      else {
        for (const u of [-wide, 0, wide]) expect(y - at(u, -Math.min(front, 8)), `the bank under ${name} at ${x}`).toBeLessThan(10);
        for (const u of [-wide, wide]) { // neither end dug in: level at the middle of the wall, and under the eaves at its back
          expect(at(u, 0) - y, `an end of ${name} at ${x}`).toBeLessThan(1);
          expect(at(u, back) - y, `the back of ${name} at ${x}`).toBeLessThan(MODELS[name].eave * size);
        }
      }
    }
    expect(seen.filter((h) => !h.bank).length).toBeGreaterThan(80);
    // The ground turns some hamlets away, and still there is a house by the shore every twenty minutes.
    const along = seen.map((h) => h.x).filter((x) => x < 225000).sort((a, b) => a - b);
    for (let i = 1; i < along.length; i++) expect(along[i] - along[i - 1], `after ${along[i - 1]}`).toBeLessThan(20 * 60 * SPEED);
  }, 30000);

  it('stand with the shore behind them and to either side, those on the water', () => {
    const noise = buildNoise(), seen = ride(createScenery('norway', noise), 225000).filter((h) => !h.own && !h.bank && !h.town);
    expect(seen.length).toBeGreaterThan(80);
    for (const { name, x, d, size, cos, sin } of seen) for (const u of [-1, 0, 1]) {
      const { wide, back } = MODELS[name], at = [x + (cos * u * wide - sin * back) * size + u * 12, d + (sin * u * wide + cos * back) * size];
      expect(Math.max(...[3, 7, 11].map((far) => landHeight(noise, at[0], at[1] + far))), `${u ? 'beside' : 'behind'} ${name} at ${x}`).toBeGreaterThan(u ? 1 : 0);
    }
  }, 30000);

  it("keep their banks off one another's walls", () => {
    const noise = buildNoise(), s = createScenery('norway', noise), { at, runs } = raiseHomes('norway');
    const seen = [...ride(s, 120000), ...ride(s, 148000, 150, undefined, 146000), ...ride(s, 281500, 150, undefined, 279500)].filter((h) => !h.own).sort((a, b) => a.x - b.x), deep = [];
    // Along an inlet many houses share the same x. Check the whole
    // neighbourhood in both directions, including the quays below.
    seen.forEach((a) => seen.forEach((b) => {
      if (a === b || !a.bank || Math.abs(a.x - b.x) > 45 || Math.abs(a.d - b.d) > 45) return;
      const { wide, front, back } = MODELS[b.name], { first, count, bank } = runs[a.name];
      for (let v = first + count; v < first + count + bank; v++) {
        const o = v * HOME_FLOATS, [px, , pz] = [at[o] * a.size, 0, at[o + 2] * a.size], far = Math.max(0, at[o + 7]);
        const x = a.x + a.cos * px - a.sin * pz, d = a.d + a.sin * px + a.cos * pz, slope = landHeight(noise, x, d), y = a.y + (slope - a.y) * far * far * (3 - 2 * far);
        const dx = x - b.x, dd = d - b.d, u = (b.cos * dx + b.sin * dd) / b.size, w = (b.cos * dd - b.sin * dx) / b.size;
        if (Math.abs(u) < wide && w > -Math.min(front, 6) && w < back && y > slope + 0.5 && y > b.y + 1.3) deep.push(`${b.name} at ${b.x}, ${(y - b.y).toFixed(1)} m under the bank of ${a.name}`);
      }
    }));
    expect(deep).toEqual([]);
  }, 30000);

  // What stands, not only what was chosen: the ground turns some away.
  it('each keep a red house, with room between them all', () => {
    const cells = new Map();
    for (const h of ride(createScenery('norway', buildNoise()), 190000, 200)) {
      const cell = Math.floor((h.x - 40) / 430);
      if (h.own || h.town || cell < 0) continue; // only partly met, the ride having begun beside it
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push(h);
    }
    expect(cells.size).toBeGreaterThan(90); // about one stretch in three
    for (const [cell, stood] of cells) {
      expect(stood.some((h) => REDS.includes(h.name)), `hamlet ${cell}: ${stood.map((h) => h.name)}`).toBe(true);
      for (let i = 1; i < stood.length; i++) {
        const [a, b] = [stood[i - 1], stood[i]];
        expect(b.x - a.x, `${a.name} and ${b.name} in ${cell}`).toBeGreaterThan(18);
        const apart = [b.x - a.x - MODELS[a.name].wide * a.size - MODELS[b.name].wide * b.size, a.d < b.d ? b.d - a.d - MODELS[a.name].back * a.size - MODELS[b.name].front * b.size : a.d - b.d - MODELS[b.name].back * b.size - MODELS[a.name].front * a.size];
        expect(Math.max(...apart), `${a.name} and ${b.name} in ${cell}`).toBeGreaterThan(1);
      }
    }
  }, 30000);

  it('have some yellow in six out of ten, the warehouse beside a red house on the water, and red the most common still', () => {
    const cells = new Map(), YELLOWS = ['wharf', 'yellowhouse', 'ochrehouse', 'fishloft'], count = (names) => [...cells.values()].flat().filter((h) => names.includes(h.name)).length;
    for (const h of ride(createScenery('norway', buildNoise()), 300000, 200)) if (!h.own && !h.town) cells.set(Math.floor(h.x / 430), [...cells.get(Math.floor(h.x / 430)) ?? [], h]);
    const share = [...cells.values()].filter((stood) => stood.some((h) => [...YELLOWS, 'rorbuer'].includes(h.name))).length / cells.size; // one cabin of the rorbuer is yellow
    expect(share).toBeGreaterThan(0.53); expect(share).toBeLessThan(0.68);
    expect(count(REDS)).toBeGreaterThan(1.6 * count(YELLOWS));
    expect(count(['wharf'])).toBeGreaterThan(18);
    for (const stood of cells.values()) for (const h of stood) if (h.name === 'wharf') {
      expect(h.bank, `on its piles at ${h.x}`).toBeFalsy();
      if (stood.some((o) => o.name === 'boathouse' || o.name === 'rorbuer')) expect(Math.min(...stood.filter((o) => o !== h).map((o) => Math.abs(o.x - h.x))), `alone at ${h.x}`).toBeLessThan(200);
    }
  }, 30000);

  it('all look out over the water, much the same way', () => {
    const seen = ride(createScenery('norway', buildNoise()), 60000);
    for (const h of seen) if (!h.town) expect(Math.abs(Math.atan2(h.sin, h.cos)), h.name).toBeLessThan(0.13);
  });

  it('are there until the whole of a building is out of the window', () => {
    const s = createScenery('norway', buildNoise());
    let last = new Map(), gone = 0;
    // Include enough settled coast on either side of the empty plateaus.
    for (let x = 300000; x < 440000; x += 20) {
      s.update(x);
      const now = new Map(s.view.homes.map((h) => [h.x, h]));
      const beyond = (h) => Math.abs(x - h.x) - h.d * 0.53 - MODELS[h.name].wide * h.size;
      for (const [k, h] of last) if (!now.has(k)) { gone++; expect(beyond(h), `${h.name} at ${k}, gone`).toBeGreaterThan(-1); }
      if (last.size) for (const [k, h] of now) if (!last.has(k)) expect(beyond(h), `${h.name} at ${k}, come`).toBeGreaterThan(-1);
      last = now;
    }
    expect(gone).toBeGreaterThan(150);
  }, 30000);

  for (const [set, winter] of [['norway', false], ['norway-winter', true]]) it(`have no tree growing into them (${set})`, () => {
    const reach = {}, MODELS = HOUSES[set].models;
    for (const [kind, { at }] of Object.entries(growTrees(winter))) {
      let far = 0;
      for (let i = 0; i < at.length; i += TREE_FLOATS) far = Math.max(far, Math.hypot(at[i], at[i + 2]));
      reach[kind] = reach[`near-${kind}`] = far;
    }
    const near = [];
    const seen = ride(createScenery('norway', buildNoise(), winter, Object.keys(reach)), 60000, 120, (h, { view }) => {
      const { wide, front, back } = MODELS[h.name];
      for (const { name, from, count } of view.runs) for (let i = from; i < from + count; i++) {
        const at = i * STAND_FLOATS, dx = Math.abs(view.stands[at] + view.base - h.x) - wide * h.size, dd = view.stands[at + 2] - h.d;
        if (Math.hypot(Math.max(0, dx), Math.max(0, dd > 0 ? dd - back * h.size : -dd - front * h.size)) < reach[name] * view.stands[at + 3]) near.push(`${name} by ${h.name} at ${h.x}`);
      }
    });
    expect(seen.some((h) => h.own)).toBe(true);
    expect(near).toEqual([]);
  }, 30000);

  it('stand level in the woods, on a yard of their own', () => {
    const noise = buildNoise(), seen = ride(createScenery('norway', noise), 60000).filter((h) => h.own);
    expect(seen.length).toBeGreaterThan(8);
    for (const { name, x, y, d } of seen) for (const side of [-1, 0, 1]) for (const out of [-4, 0, 4]) {
      expect(Math.abs(woodHeight(noise, x + side * MODELS[name].wide, d + out) - y), `${name} at ${x}`).toBeLessThan(0.35);
    }
  });
});

describe('the building models', () => {
  it('fits the town onto the same seasonal sheets without overlapping another face', () => {
    for (const [set, { size: [w, h], models }] of Object.entries(HOUSES)) {
      expect([w, h]).toEqual([2048, 2048]);
      for (const [suffix, scale] of [['', 1], ['-lit', 2]]) {
        expect(existsSync(`site/assets/train/houses-${set}${suffix}.webp`)).toBe(true);
        const file = readFileSync(`site/assets/train/${HOUSE_SHEETS}-${set}${suffix}.webp`);
        expect([file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff]).toEqual([w / scale, h / scale]);
      }
      // Allow a texel on the half-size window mask on each side of a face.
      const used = new Uint8Array(w * h);
      for (const [name, model] of Object.entries(models)) {
        const data = new Int16Array(Uint8Array.from(atob(model.faces), c => c.charCodeAt(0)).buffer);
        for (let i = 0; i < data.length;) {
          const corners = data[i++], u = [], v = [];
          for (let j = 0; j < corners; j++, i += 5) {
            u.push((data[i + 3] + 32768) / 16);
            v.push((data[i + 4] + 32768) / 16);
          }
          const left = Math.floor(Math.min(...u)) - 2, right = Math.ceil(Math.max(...u)) + 2;
          const top = Math.floor(Math.min(...v)) - 2, bottom = Math.ceil(Math.max(...v)) + 2;
          if (left < 0 || right > w || top < 0 || bottom > h) throw Error(`${set} ${name} lacks edge padding`);
          for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
            if (used[y * w + x]++) throw Error(`${set} ${name} overlaps another face at ${x},${y}`);
          }
        }
      }
    }
  });

  it('packs the rooms above the shingles in the 512 by 384 cottage texture', () => {
    const file = readFileSync('site/assets/train/cottage-rooms.webp');
    expect(file.toString('ascii', 8, 16)).toBe('WEBPVP8 ');
    expect([file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff]).toEqual([512, 384]);
  });

  it('joins the roof underside to both sloping trim edges of every visible cottage gable', () => {
    // The red house has two ends and a front wing. The modern cabin faces the track.
    const gables = { redhouse: 3, ochrehouse: 2, turfcabin: 2, darkcabin: 1 };
    for (const set of ['norway', 'norway-winter']) {
      const { at, runs } = raiseHomes(set);
      function slopingEdges(start, count) {
        const edges = new Set();
        for (let i = start; i < start + count; i += 3) {
          const points = [0, 1, 2].map(k => at.slice((i + k) * HOME_FLOATS, (i + k) * HOME_FLOATS + 3));
          for (const [k, a] of points.entries()) {
            const b = points[(k + 1) % 3];
            if (a[1] !== b[1]) edges.add([a.join(), b.join()].sort().join('/'));
          }
        }
        return edges;
      }
      for (const name of Object.keys(ENTRIES)) {
        const { first, count, soffits } = runs[name];
        const trim = slopingEdges(first, count);
        const underside = slopingEdges(first - soffits, soffits);
        expect([...underside].filter(edge => trim.has(edge)), name).toHaveLength(2 * gables[name]);
      }
    }
  });

  it('keeps glazing out of the distant models and shingles under the winter snow', () => {
    for (const set of ['norway', 'norway-winter']) {
      const { at, runs } = raiseHomes(set);
      const near = Object.keys(runs).filter((name) => runs[name].detail);
      expect(near.sort()).toEqual(['darkcabin', 'ochrehouse', 'redhouse', 'turfcabin']);
      for (const name of near) {
        const { first, detail, porch } = runs[name];
        expect(porch.every(Number.isFinite)).toBe(true);
        expect(detail % 3).toBe(0);
        let panes = 0, roof = 0, logs = 0, flowers = 0;
        const snowLip = new Set();
        const beds = new Set();
        for (let i = first - detail; i < first; i++) {
          const [, , , nx, ny, nz, u, v] = at.subarray(i * HOME_FLOATS);
          expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 3);
          if (u === -7) {
            if (v === 2) {
              const [, , z] = at.subarray(i * HOME_FLOATS);
              if (z < -3.33) snowLip.add(z); // beyond the log cabin's baked eave
            }
            if (v < -3.5) {
              const [x, y] = at.subarray(i * HOME_FLOATS);
              expect(y).toBeLessThan(1.5);
              expect(Math.abs(x - ENTRIES[name][0])).toBeGreaterThan(0.7);
              logs++;
            }
            continue;
          }
          if (u <= -10) {
            expect(u).toBe(-10);
            expect(Number.isInteger(v) && v >= 0 && v <= 6).toBe(true);
            const [x, y, z] = at.subarray(i * HOME_FLOATS);
            if (Math.abs(x) < 6) {
              expect(y).toBeLessThan(1.6);
              flowers++;
            } else {
              expect(Math.abs(x)).toBeLessThan(12);
              expect(Math.abs(z)).toBeLessThan(2.4);
              expect(y).toBeGreaterThan(0.23);
              if (v === 4) beds.add(Math.round((Math.abs(x) - 7) / 1.72));
            }
          } else if (u <= -8) {
            expect(u >= -9 && v >= 2 / 3 && v <= 1).toBe(true);
            roof++;
          } else {
            expect(u >= -6 && u <= -5 && v > 0 && v < 2 / 3).toBe(true);
            panes++;
          }
        }
        expect(panes).toBeGreaterThan(0);
        expect(logs).toBeGreaterThan(0);
        const planted = set === 'norway' && ['redhouse', 'ochrehouse'].includes(name);
        expect(flowers > 0).toBe(planted);
        expect(beds.size).toBe(planted ? 3 : 0);
        expect(roof).toBe(name === 'turfcabin' && set === 'norway' ? 6 : 0);
        if (name === 'turfcabin' && set === 'norway-winter') expect(snowLip.size).toBeGreaterThan(3);
        else expect(snowLip.size).toBe(0);
      }
    }
  });

  for (const set of ['norway', 'norway-winter']) it(`have faces that stand the right way out, on their own sheet (${set})`, () => {
    const { at, runs } = raiseHomes(set);
    expect(at.every(Number.isFinite)).toBe(true);
    for (const [name, { first, count, bank }] of Object.entries(runs)) {
      const { top, wide, front, back } = HOUSES[set].models[name];
      expect(count % 3).toBe(0); expect(bank % 3).toBe(0);
      let toward = 0;
      for (let i = first; i < first + count; i++) {
        const [x, y, z, , , out, u, v] = at.subarray(i * HOME_FLOATS, (i + 1) * HOME_FLOATS);
        expect(Math.abs(x)).toBeLessThan(wide + 0.02); expect(y).toBeLessThan(top + 0.02);
        expect(z).toBeGreaterThan(-front - 0.02); expect(z).toBeLessThan(back + 0.02);
        expect(Math.min(u, v)).toBeGreaterThanOrEqual(0); expect(Math.max(u, v)).toBeLessThanOrEqual(1);
        if (out < -0.9) toward++; // the front faces the window
      }
      expect(toward, name).toBeGreaterThan(count / 10);
      expect(at[(first + count) * HOME_FLOATS + 6]).toBe(-1); // then its bank
    }
  });
});

describe('the islands', () => {
  it('keeps the modern cabin’s sky reflection on its own panes at every terrace height', () => {
    for (const set of ['norway', 'norway-winter']) {
      const { lighting, runs, islands } = raiseHomes(set);
      const sky = ({ first, count }) => lighting.slice(first * 2, (first + count) * 2)
        .filter((value, i) => i % 2 && value);
      const modern = sky(runs.darkcabin);
      expect(modern.length).toBe(runs.darkcabin.count);
      expect(new Set(modern).size).toBeGreaterThan(1);
      for (const [name, run] of Object.entries(runs)) {
        if (name !== 'darkcabin') expect(sky(run)).toHaveLength(0);
      }
      expect(sky(islands.sound)).toHaveLength(0);
      expect(sky(islands.sound.alternate)).toEqual(modern);
      expect(sky(islands.haven)).toEqual(modern);
    }
  });

  it('uses a different building model for each site in a fishing village, with either skyline', () => {
    for (const port of Object.values(HARBOURS)) for (const alternate of [false, true]) {
      const names = [], shelves = [];
      const kit = { house: (name) => names.push(name), rock: (...args) => shelves.push(args), quay() {} };
      port.build(kit);
      port.ridge(kit, alternate);
      expect(names.length).toBeGreaterThanOrEqual(18);
      expect(new Set(names).size).toBe(names.length);
      for (const [, x, z, level] of port.trees) {
        expect(shelves.some(([cx, cz, w, d, y]) =>
          y === level && ((x - cx) / w) ** 6 + ((z - cz) / d) ** 6 < 1)).toBe(true);
      }
    }
  });

  it('anchors village smoke to the baked winter chimneys, including mirrored and alternate ports', () => {
    const mesh = raiseHomes('norway-winter'), noise = buildNoise(), seen = new Set();
    for (const winter of [false, true]) {
      const { update, view } = createScenery('norway', noise, winter);
      for (const index of [3, 4, 7, 8, 12, 13, 16, 18, 20, 23, 24, 29, 32]) {
        update(arm(index).x);
        const port = view.islands.find(h => PORTS[h.name]);
        for (let i = 0; i < view.cardCount * CARD_FLOATS; i += CARD_FLOATS) {
          if (view.cards[i + 10] !== 1 || view.cards[i + 4] !== 1) continue;
          expect(winter).toBe(true);
          const model = mesh.islands[port.name], { first, count } = port.alternate ? model.alternate : model;
          const dx = (view.cards[i] + view.base - port.x) / port.size, dz = (view.cards[i + 2] - port.d) / port.size;
          const x = port.way * (dx * port.cos + dz * port.sin), z = dz * port.cos - dx * port.sin;
          const y = view.cards[i + 1] / port.size;
          const cap = [];
          for (let j = first * HOME_FLOATS; j < (first + count) * HOME_FLOATS; j += HOME_FLOATS) {
            if (Math.abs(mesh.at[j + 1] - y) < 0.001 && Math.hypot(mesh.at[j] - x, mesh.at[j + 2] - z) < 1) cap.push(j);
          }
          for (const [axis, value] of [[0, x], [2, z]]) {
            const p = cap.map(j => mesh.at[j + axis]);
            expect((Math.min(...p) + Math.max(...p)) / 2).toBeCloseTo(value, 3);
          }
          seen.add(port.name + port.alternate);
        }
      }
    }
    expect(seen).toEqual(new Set(['soundfalse', 'soundtrue', 'havenfalse', 'haventrue', 'townfalse']));
  });

  it('keeps the working gear separate from the moored hull and deployed through a pass', () => {
    const { runs, at } = raiseBoats(), { first, detail } = runs.sjark;
    const tags = new Set();
    for (let j = first - detail; j < first; j++) tags.add(at[j * HOME_FLOATS + 6]);
    expect(tags).toEqual(new Set([-20, -21, -22, -23]));
    const scene = createScenery('norway', buildNoise());
    for (const [origin, hauling] of [[8335, true], [3340, false]]) {
      for (let t = -15; t <= 15; t++) {
        scene.move(origin + t * SPEED, t, 0, origin);
        const boat = scene.view.boats.find(b => b.name === 'sjark');
        expect(boat?.hauling).toBe(hauling);
        expect(scene.view.boats.every(b => !b.hauling || b.name === 'sjark')).toBe(true);
      }
    }
  });

  it('keeps the fishing boats alongside the quays with room to roll', () => {
    const { at, runs } = raiseBoats();
    for (const port of Object.values(HARBOURS)) {
      const quays = [];
      port.build({ house() {}, rock() {}, quay: (...args) => quays.push(args) });
      for (const berth of port.berths) {
        const [, , edge] = quays.find(([left, right]) => berth.x >= left && berth.x <= right);
        const { first, count } = runs[berth.name];
        let nearest = -Infinity;
        for (let i = first; i < first + count; i++) nearest = Math.max(nearest, at[i * HOME_FLOATS + 2]);
        const gap = edge - (berth.z + nearest * berth.size);
        expect(gap).toBeGreaterThan(0.3);
        expect(gap).toBeLessThan(3);
      }
    }
  });

  it('varies the waterfront between fjords and keeps each village in open water in both seasons', () => {
    const noise = buildNoise();
    function visit(winter) {
      const s = createScenery('norway', noise, winter), ports = [], sequence = [];
      for (let i = 0; i < 50; i++) {
        const a = arm(i);
        s.update(a.x);
        if (s.view.homes.some(h => h.town)) sequence.push('mainland');
        for (const h of s.view.islands) if (PORTS[h.name]) {
          sequence.push(h.name + h.way);
          expect(a.rise).toBeGreaterThanOrEqual(18);
          for (const x of [-100, 0, 100]) for (const z of [-40, 0, 40]) {
            expect(landHeight(noise, h.x + h.size * (x * h.cos - z * h.sin),
              h.d + h.size * (x * h.sin + z * h.cos))).toBeLessThan(0);
          }
          ports.push(h);
        }
      }
      // At the first and last glimpse of a roof or the quay, the whole
      // island must still be in the draw list, whichever skyline was baked.
      const { at, islands, lighting } = raiseHomes(winter ? 'norway-winter' : 'norway');
      const variants = new Map(ports.map(h => [h.name + h.alternate, h]));
      expect(variants.size).toBe(Object.keys(HARBOURS).length * 2 + 1); // the town has one skyline
      for (const h of variants.values()) {
        const model = islands[h.name], { first, count } = h.alternate ? model.alternate : model;
        const dusk = new Set();
        let left = Infinity, right = -Infinity;
        for (let j = first; j < first + count; j++) {
          dusk.add(lighting[2 * j]);
          const a = at[j * HOME_FLOATS] * h.way, b = at[j * HOME_FLOATS + 2];
          const x = h.x + h.size * (a * h.cos - b * h.sin);
          const half = HALF_FOV * (h.d + h.size * (a * h.sin + b * h.cos));
          left = Math.min(left, x - half);
          right = Math.max(right, x + half);
        }
        expect(dusk.size).toBeGreaterThan(12);
        for (const x of [left, right]) {
          s.update(x);
          expect(s.view.islands).toContainEqual(h);
        }
      }
      expect(ports.length).toBeGreaterThanOrEqual(18);
      return sequence;
    }
    const summer = visit(false);
    expect(visit(true)).toEqual(summer);
    for (let i = 1; i < summer.length; i++) expect(summer[i]).not.toBe(summer[i - 1]);
  }, 30000); // Rebuild 50 fjords and both seasonal meshes on shared CI runners.

  it('keeps the lighthouse cottage on its terrace and in scale with the village behind it', () => {
    for (const set of ['norway', 'norway-winter']) {
      const { at, islands: { beacon: { first, count } } } = raiseHomes(set);
      const foundation = [], rim = [];
      let roof = 0;
      for (let i = first; i < first + count; i++) {
        const [x, y, z, , , , u] = at.subarray(i * HOME_FLOATS);
        if (u === -2 && y === 2) rim.push([x, z]);
        if (u < 0) continue;
        roof = Math.max(roof, y);
        if (y <= 2) foundation.push([x, z]);
      }
      // Compare the extent of the two footprints in every direction around the rock.
      expect(foundation.length).toBeGreaterThan(0);
      for (let i = 0; i < 32; i++) {
        const angle = i * Math.PI / 16;
        const reach = (points) => Math.max(...points.map(([x, z]) => x * Math.cos(angle) + z * Math.sin(angle)));
        expect(reach(foundation)).toBeLessThan(reach(rim));
      }
      // Compare projected metres, since the buildings have different numbers of floors.
      const scale = (roof - 1.97) / HOUSES[set].models.whitehouse.top;
      const s = createScenery('norway', noise, set.endsWith('-winter'));
      s.update(327651);
      const beacon = s.view.islands.find(h => h.name === 'beacon');
      const village = s.view.homes.filter(h => !h.own && h.d > beacon.d);
      expect(village.length).toBeGreaterThan(0);
      for (const h of village) expect(scale * beacon.size / beacon.d).toBeGreaterThan(h.size / h.d);
    }
  });

  it('holds the shallows under the same rock across scenery updates and clears them offshore', () => {
    for (const winter of [false, true]) {
      const s = createScenery('norway', noise, winter);
      for (const x of [6087, 33549, 6896]) { // cabin, lighthouse, wooded rock
        s.update(x);
        const { base, shoals, islands } = s.view;
        const [dx, d, radius, turn] = shoals;
        expect(radius).toBeGreaterThan(0);
        if (x !== 6896) {
          const rock = islands[0], offset = x === 33549 ? 2.5 * rock.size * rock.way : 0;
          expect(base + dx).toBeCloseTo(rock.x + offset * rock.cos);
          expect(d).toBeCloseTo(rock.d + offset * rock.sin);
          expect(turn).toBeCloseTo(rock.sin);
        } else {
          expect(Math.abs(base + dx - x)).toBeLessThan(1);
          expect(turn).toBe(0);
        }
        s.update(x + 60);
        expect(s.view.base + s.view.shoals[0]).toBeCloseTo(base + dx);
        expect([...s.view.shoals.slice(1, 4)]).toEqual([d, radius, turn]);
      }
      s.update(423320); // two near islands in adjacent cells
      expect(s.view.shoals[2]).toBeGreaterThan(0);
      expect(s.view.shoals[6]).toBeGreaterThan(0);
      s.update(21030); // only a distant beacon
      expect(s.view.shoals.every((v) => v === 0)).toBe(true);
    }
  });

  it('keeps the drying net and pots over the deck, only on islands with a landing', () => {
    const { at, islands: { cabin: { first, bare, count } } } = raiseHomes('norway');
    let net = false, pots = false;
    for (let i = first; i < first + count; i++) {
      const [x, y, z, , , , u, v] = at.subarray(i * HOME_FLOATS);
      if (u !== -4 || v !== 11) continue;
      expect(i).toBeGreaterThanOrEqual(first + bare);
      expect(y).toBeGreaterThanOrEqual(1.46);
      expect(z).toBeGreaterThan(-12);
      expect(z).toBeLessThan(-10);
      if (x <= 6) net = true;
      else pots = true;
    }
    expect(net && pots).toBe(true);
  });

  it('keeps the shed and coiled rope on the extended landing in both seasons', () => {
    for (const set of ['norway', 'norway-winter']) {
      const { at, islands: { cabin: { first, bare, count } } } = raiseHomes(set);
      const materials = new Set();
      for (let i = first; i < first + count; i++) {
        const [x, y, z, , ny, nz, u, v] = at.subarray(i * HOME_FLOATS);
        if (u !== -4 || v < 12) continue;
        expect(i).toBeGreaterThanOrEqual(first + bare);
        expect(x).toBeGreaterThan(-8.5);
        expect(x).toBeLessThan(-2.7);
        expect(y).toBeGreaterThanOrEqual(1.46);
        expect(z).toBeGreaterThan(-12);
        if (v === 13) expect(ny).toBeGreaterThan(0.8);
        if (v === 14) expect(nz).toBeCloseTo(-1);
        materials.add(v);
      }
      expect(materials).toEqual(new Set([12, 13, 14]));
    }
  });

  it('keeps the moored dinghy and its oars between the dock and the shipping lane', () => {
    const { at, runs: { rowboat: { first, count } } } = raiseBoats();
    for (let i = first; i < first + count; i++) {
      const x = MOORING.x + MOORING.size * at[i * HOME_FLOATS];
      const z = MOORING.z + MOORING.size * at[i * HOME_FLOATS + 2];
      expect(z).toBeLessThan(-12);
      expect(245 - 1.15 * (Math.abs(z) + Math.abs(x) * 0.24)).toBeGreaterThan(224);
    }
  });

  it('smooths the snow across shared rock edges without rounding the lighthouse or summer rock', () => {
    for (const set of ['norway', 'norway-winter']) {
      const { at, islands } = raiseHomes(set);
      for (const [name, { first, count }] of Object.entries(islands)) {
        const seen = new Map(), creases = new Set();
        for (let i = first; i < first + count; i++) {
          const [x, y, z, nx, ny, nz, u] = at.subarray(i * HOME_FLOATS);
          if (u !== -2 && u !== -3) continue;
          expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
          const key = [u, x, y, z].join(), normal = [nx, ny, nz].join();
          if (seen.has(key) && seen.get(key) !== normal) creases.add(u);
          seen.set(key, normal);
        }
        expect(creases.has(-2)).toBe(set === 'norway');
        expect(creases.has(-3)).toBe(name === 'beacon');
      }
    }
  });

  for (const set of ['norway', 'norway-winter']) it(`give the buildings depth and keep the rocks clear of the shipping lanes (${set})`, () => {
    const { at, islands } = raiseHomes(set);
    for (const name of ['cabin', 'beacon']) {
      const { first, count } = islands[name];
      const depths = [], rocks = [];
      for (let i = first; i < first + count; i++) {
        const [x, y, z, , , , u] = at.subarray(i * HOME_FLOATS);
        if (u >= 0) depths.push(z);
        if (u === -2) rocks.push(y);
        // The closest placement at the largest size and turn.
        expect(245 - 1.15 * (Math.abs(z) + Math.abs(x) * 0.24)).toBeGreaterThan(224);
      }
      expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(5);
      expect(Math.min(...rocks)).toBeLessThan(0);
      expect(Math.max(...rocks)).toBe(2);
    }
  });

  for (const winter of [false, true]) it(`take turns, and stand in the water (${winter ? 'winter' : 'summer'})`, () => {
    const noise = buildNoise(), s = createScenery('norway', noise, winter), art = ATLAS[winter ? 'norway-winter' : 'norway'];
    const kinds = ['pines', 'beacon', 'cabin', 'skerry', 'spruces', 'reef', 'holm'], near = new Map(), far = new Map();
    for (let x = 0; x < 120000; x += 300) {
      s.update(x);
      const shoreLights = s.view.islands.length > 0 || s.view.homes.some((h) => !h.own);
      for (const { name, x: at, d } of s.view.islands) {
        (d < 300 ? near : far).set(Math.round(at), name);
        expect(landHeight(noise, at, d)).toBeLessThan(-0.4);
      }
      for (let i = 0; i < s.view.cardCount; i++) {
        const c = s.view.cards.subarray(i * CARD_FLOATS, (i + 1) * CARD_FLOATS);
        if (c[10] !== 0) continue;
        const name = kinds.find((k) => Math.abs(art[k][1] - c[5]) < 1e-5 && Math.abs(Math.min(c[4], c[4] + c[6]) - art[k][0]) < 1e-5);
        if (!name) continue;
        expect(['beacon', 'cabin']).not.toContain(name);
        const at = c[0] + s.view.base;
        (c[2] < 300 ? near : far).set(Math.round(at), name);
        for (const side of [-0.5, 0, 0.5]) expect(landHeight(noise, at + side * c[8], c[2]), `${name} at ${at}`).toBeLessThan(-0.4);
      }
      expect(s.view.shoreLights).toBe(shoreLights);
    }
    const met = [...near].sort((a, b) => a[0] - b[0]).map(([, name]) => name);
    expect(new Set(met).size).toBe(6);
    const along = [...near.keys()].sort((a, b) => a - b);
    for (let i = 1; i < along.length; i++) expect(along[i] - along[i - 1]).toBeGreaterThan(60);
    expect(met.length).toBeGreaterThan(40);
    expect(met.filter((name, i) => name === met[i - 1])).toEqual([]);
    expect(new Set(far.values())).toEqual(new Set(['holm', 'beacon', 'spruces', 'pines', ...Object.keys(PORTS)]));
  }, 30000);
});

describe('an island', () => {
  it('stays until the whole of it is out of the window', () => {
    const s = createScenery('norway', buildNoise(), false), islands = new Map(), kinds = ['pines', 'beacon', 'cabin', 'skerry', 'spruces', 'reef'].map((k) => ATLAS.norway[k]);
    const here = (x) => {
      s.update(x);
      const cards = Array.from({ length: s.view.cardCount }, (_, i) => s.view.cards.slice(i * CARD_FLOATS, (i + 1) * CARD_FLOATS))
        .filter((c) => c[10] === 0 && c[2] < 300 && kinds.some((k) => Math.abs(k[1] - c[5]) < 1e-5 && Math.abs(Math.min(c[4], c[4] + c[6]) - k[0]) < 1e-5))
        .map((c) => ({ at: Math.round(c[0] + s.view.base), d: c[2], wide: c[8] }));
      return cards.concat(s.view.islands.map((c) => ({ at: Math.round(c.x), d: c.d, wide: 46 * c.size })));
    };
    let last = [];
    for (let x = 700000; x < 860000; x += 20) { // every step the scenery takes
      const now = here(x), kept = new Set(now.map((c) => c.at));
      for (const c of last) if (!kept.has(c.at)) islands.set(c.at, x - c.at - c.d * 0.53 - c.wide / 2);
      last = now;
    }
    expect(islands.size).toBeGreaterThan(80);
    for (const [at, clear] of islands) expect(clear, `the island at ${at}`).toBeGreaterThan(-1);
  }, 30000);
});

describe('the boats', () => {
  for (const winter of [false, true]) it(`never pass their own double (${winter ? 'winter' : 'summer'})`, () => {
    const s = createScenery('norway', buildNoise(), winter);
    let most = 0;
    for (let clock = 0; clock < 40000; clock += 5) {
      s.move(clock * SPEED, clock, 0);
      const boats = s.view.boats.filter((b) => Math.abs(b.x) < b.d * 0.53 + b.wide / 2).map((b) => b.name); // in the glass at all
      expect(new Set(boats).size).toBe(boats.length);
      most = Math.max(most, boats.length);
    }
    expect(most).toBeGreaterThan(1); // there was company to compare
  });

  // Where the line climbs, our own bank climbs a little with it, and the water sinks
  // away below: what grows on the bank must not come up over the boats.
  it('float clear above what grows along the line, however high it runs', () => {
    for (const winter of [false, true]) {
      const s = createScenery('norway', buildNoise(), winter), met = new Set();
      let high = 0, low = 1;
      for (let clock = 0; clock < 40000; clock += 20) {
        const x = 20000 + clock * SPEED, up = lift(x), above = 9 + up, bank = 9.4 + KEEPS * up; // the eye over the water, and over our bank (engine.js)
        s.update(x); s.move(x, clock, 0);
        let grass = -1;
        for (let i = 0; i < s.view.stripCount; i++) { const [, , d, y, h] = s.view.strips.subarray(i * STRIP_FLOATS, (i + 1) * STRIP_FLOATS); grass = Math.max(grass, (y + 0.75 * h - bank) / d); }
        for (const b of s.view.boats) {
          expect(-above / (b.d - BOATS.models[b.name].front * b.size), `${b.name} at ${Math.round(x)}`).toBeGreaterThan(grass);
          met.add(b.name); high = Math.max(high, up);
          low = Math.min(low, grass + 0.262); // the sill, from the eye
        }
      }
      expect(met.size).toBe(winter ? 4 : 6); expect(high).toBeGreaterThan(21);
      expect(low).toBeGreaterThan(0.03); // and yet it never drops out of the window
    }
  }, 30000);

  it('keep out of one another, and off the islands', () => {
    const s = createScenery('norway', buildNoise(), false), reach = (b) => (BOATS.models[b.name].front * b.cos + BOATS.models[b.name].wide * Math.abs(b.sin)) * b.size;
    let pairs = 0;
    for (let clock = 0; clock < 40000; clock += 5) {
      s.move(clock * SPEED, clock, 0);
      const { boats } = s.view;
      for (const a of boats) {
        expect(a.d + reach(a), a.name).toBeLessThan(224); // the nearest an island stands
        for (const b of boats) if (a.d < b.d) { pairs++; expect(b.d - a.d - reach(a) - reach(b), `${a.name} and ${b.name}`).toBeGreaterThan(5); }
      }
    }
    expect(pairs).toBeGreaterThan(1000);
  });

  it('have faces that stand the right way out, on their own sheet, and float at the water line', () => {
    const { at, runs } = raiseBoats();
    expect(at.every(Number.isFinite)).toBe(true);
    for (const n of ['boats', 'boats-lit']) expect(existsSync(`site/assets/train/${n}.webp`)).toBe(true);
    for (const [name, { first, count, bank }] of Object.entries(runs)) {
      const { top, wide } = BOATS.models[name];
      let toward = 0, low = 9;
      expect(count % 3).toBe(0); expect(bank).toBe(0);
      for (let i = first; i < first + count; i++) {
        const [x, y, , , , out, u, v] = at.subarray(i * HOME_FLOATS, (i + 1) * HOME_FLOATS);
        expect(Math.abs(x)).toBeLessThan(wide + 0.02); expect(y).toBeLessThan(top + 0.02);
        expect(Math.min(u, v)).toBeGreaterThanOrEqual(0); expect(Math.max(u, v)).toBeLessThanOrEqual(1);
        if (out < -0.5) toward++;
        low = Math.min(low, y);
      }
      expect(toward, name).toBeGreaterThan(count / 6);
      expect(low, name).toBeLessThan(-0.15); // her bottom goes under, or a swell would show beneath her
    }
  });
});

describe('patterns on the land', () => {
  // The shader sees x from the train; the engine adds the travel back as a
  // fraction of a tile. Unless the two sizes agree the pattern slides over the
  // ground, and unless it wraps on a whole tile it jumps.
  it('stay where they are as the train goes by', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (f) => readFileSync(`site/js/train/${f}.js`, 'utf8');
    const engine = read('engine'), uses = [...read('shaders').matchAll(/\b(?:vP\.)?x \/ ([\d.]+) \+ (?:([\d.]+) \* )?(uStreaks|uMist|uDrift)/g)];
    expect(new Set(uses.map((u) => u[3])).size).toBe(3);
    for (const [, tile, times = 1, name] of uses) {
      // Mist shares its phase with the CPU moonlight calculation.
      const source = name === 'uMist' ? 'const mist = ' : `u\\.${name}, `;
      if (name === 'uMist') expect(engine).toContain('gl.uniform1f(u.uMist, mist)');
      const [, scale = 1, travel] = engine.match(new RegExp(`${source}(?:(\\d+) \\* )?frac\\(x / (\\d+)`));
      const wraps = times * scale;
      expect(Number.isInteger(wraps), name).toBe(true);
      expect(wraps / travel, name).toBeCloseTo(1 / tile, 12);
    }
    const [, a, b] = engine.match(/u\.uGrain, frac\(x \/ (\d+)\), frac\(x \/ (\d+)\)/), grain = [...read('shaders').matchAll(/(?:(\d+)\.0 \* \()?(?:vP|p)\.x \/ (\d+)\.0 \+ uGrain\.([xy])/g)];
    expect(grain).toHaveLength(6);
    for (const [, , tile, which] of grain) expect(tile).toBe(which === 'x' ? a : b);
  });
});

describe('the far shore', () => {
  it('keeps a shallowly seated spruce shadow but drops one whose left edge reaches water', () => {
    for (const winter of [false, true]) {
      const s = createScenery('norway', noise, winter, Object.keys(growTrees()));
      const kindsAt = (at, d) => {
        s.update(at);
        const { cards, cardCount } = s.view, kinds = [];
        for (let i = 0; i < cardCount * CARD_FLOATS; i += CARD_FLOATS) {
          if (Math.abs(cards[i + 2] - d) < 0.001) kinds.push(cards[i + 10]);
        }
        return kinds;
      };
      // The spruce sank 36 cm to meet the reflected bank. Its shadow
      // still rests on dry ground across its full width.
      expect(kindsAt(0, 355.912)).toEqual([2]);
      // The distant tree stays, but the bank ends under its shadow.
      expect(kindsAt(15750, 902.095)).toEqual([0]);
    }
  });

  it('roots the pine on the point of fjord 61 in both banks, with no shadow over open water', () => {
    const s = createScenery('norway', buildNoise(), false, Object.keys(growTrees()));
    for (const at of [122778, 122880]) {
      s.update(at);
      const { stands, runs, base, cards, cardCount } = s.view;
      const roots = [];
      for (const { name, from, count } of runs) {
        if (name !== 'pine2') continue;
        for (let i = from; i < from + count; i++) {
          const [dx, y, d] = stands.subarray(i * STAND_FLOATS, i * STAND_FLOATS + 3);
          if (Math.abs(base + dx - 122866.55) < 0.1 && Math.abs(d - 376.75) < 0.1) roots.push(y);
        }
      }
      // At this trunk the smooth hill is 18.20 m, the visible triangle
      // 16.29 m, and the coarser one in the reflection 15.40 m.
      expect(roots).toHaveLength(1);
      expect(roots[0]).toBeLessThan(15.4);
      expect(roots[0]).toBeGreaterThan(14);
      for (let i = 0; i < cardCount; i++) {
        const off = i * CARD_FLOATS;
        if (cards[off + 10] === 2) expect(Math.abs(cards[off + 2] - 376.754)).toBeGreaterThan(0.001);
      }
    }
  });

  it('lies between the water and the trees all along: none stands with its feet wet', () => {
    const noise = buildNoise(), s = createScenery('norway', noise, false, Object.keys(growTrees()));
    let some = 0, onRock = 0;
    for (let x = 0; x < 40000; x += 300) {
      s.update(x);
      for (const { from, count } of s.view.runs) for (let i = from; i < from + count; i++) {
        const [at, y, d] = s.view.stands.subarray(i * STAND_FLOATS, (i + 1) * STAND_FLOATS);
        if (d < 160) continue; // on our own side
        // Island trees grow on the rock terraces above the water.
        const island = s.view.islands.find((h) => {
          const dx = s.view.base + at - h.x, dz = d - h.d;
          const a = (dx * h.cos + dz * h.sin) / h.size, b = (dz * h.cos - dx * h.sin) / h.size;
          if (PORTS[h.name]) return PORTS[h.name].trees.some(([, x, z, level]) =>
            Math.abs(a * h.way - x) < 0.001 && Math.abs(b - z) < 0.001 && Math.abs(y / h.size - level + 0.25) < 0.001);
          return h.name === 'cabin' && (a / 14) ** 4 + (b / 5) ** 4 < 1;
        });
        if (island) {
          if (island.name === 'cabin') expect(y / island.size).toBeCloseTo(1.75);
          onRock++;
          continue;
        }
        some++;
        expect(landHeight(noise, s.view.base + at, d), `${Math.round(s.view.base + at)} at ${Math.round(d)}`).toBeGreaterThan(1.8);
      }
    }
    expect(some).toBeGreaterThan(10000);
    expect(onRock).toBeGreaterThan(0);
  });

  it('is painted where the trees were told it is', () => {
    const [shader, scenery] = ['shaders', 'scenery'].map((f) => readFileSync(`site/js/train/${f}.js`, 'utf8'));
    const [, edge, , broad, , mid, shore, wave] = shader.match(/float wild\(.*?max\(([\d.]+) (-) ([\d.]+) \* n\.x (-) ([\d.]+) \* n\.y, ([\d.]+) \+ ([\d.]+) \* \(n\.y \+ n\.z\)\)/).map((v) => (Number.isNaN(+v) ? v : +v));
    const [, broad2, mid2] = scenery.match(/const meadow = .*\+ (\d+) \* grain\(3, x, d\) \+ (\d+) \* grain\(4, x, d\) < to/);
    const [, shore2, wave2] = scenery.match(/const bare = .*< ([\d.]+) \+ ([\d.]+) \* \(grain\(4, x, d\) \+ grain\(5, x, d\)\)/);
    expect([broad, mid, shore, wave]).toEqual([broad2, mid2, shore2, wave2].map(Number));
    expect(scenery).toContain(`meadow(x, d, ${edge})`);
  });

  it('has no tree on a slope it paints as bare rock', () => {
    const [shader, scenery] = ['shaders', 'scenery'].map((f) => readFileSync(`site/js/train/${f}.js`, 'utf8'));
    expect(shader).toMatch(/if \(i == 3\) \{ dr3 = dr;/); // its slope but for the ridges past the third
    expect(scenery).toMatch(/const cliff = .*landHeight\(noise, x, d, 3\)/);
    const [, steep, broad, none, all] = shader.match(/hold = 1\.0 \/ sqrt\(1\.0 \+ dot\(lie, lie\) \* ([\d.]+)\) \+ ([\d.]+) \* broad \+ cling\(y, d\), trees = smoothstep\(([\d.]+), ([\d.]+), hold\)/).map(Number);
    const [, slope, more, ...low] = scenery.match(/const cliff = .* > ([\d.]+) \+ ([\d.]+) \* grain\(3, x, d\) \+ \(1 - smooth\((\d+), (\d+), y\)\) \* \(1 - smooth\((\d+), (\d+), d\)\);/).map(Number);
    const [, cling, ...near] = shader.match(/float cling\(.*?return ([\d.]+) \* \(1\.0 - smoothstep\(([\d.]+), ([\d.]+), y\)\) \* \(1\.0 - smoothstep\(([\d.]+), ([\d.]+), d\)\);/).map(Number);
    expect(low).toEqual(near); // they cling to steeper ground low down and near by, in both
    for (const n of [-0.4, 0, 0.4]) for (const by of [0, 0.5, 1]) {
      const hold = 1 / Math.sqrt(1 + (slope + more * n + by) ** 2 * steep) + broad * n + cling * by; // where the last tree stands
      expect(hold, `broad ${n}, low ${by}`).toBeGreaterThanOrEqual((none + all) / 2);
      expect(hold, `broad ${n}, low ${by}`).toBeLessThan(all); // and they do stand right up to it
    }
  });

  it('has no tree on the bare rock along its water', () => {
    const [shader, scenery] = ['shaders', 'scenery'].map((f) => readFileSync(`site/js/train/${f}.js`, 'utf8'));
    const [, mid, fine, , lean] = shader.match(/float up = y \+ ([\d.]+) \* n\.y \+ ([\d.]+) \* n\.z - ([\d.]+) - ([\d.]+) \* steep/).map(Number);
    const level = shader.match(/open\(vP\.xy, y, here, 1\.0 - smoothstep\(([\d.]+), ([\d.]+), flatness\)/).slice(1).map(Number);
    const [, mid2, fine2, lean2, ...level2] = scenery.match(/return y < 2 - (\d+) \* grain\(4, x, d\) - (\d+) \* grain\(5, x, d\) \+ (\d+) \* \(1 - smooth\(([\d.]+), ([\d.]+), flat\)\);/).map(Number);
    expect([mid2, fine2, lean2, ...level2]).toEqual([mid, fine, lean, ...level]);
  });

  it('has its trees in the mist that lies on the land under them', async () => {
    const { LAND, SPIRES, CARDS } = await import('../site/js/train/shaders.js');
    expect(LAND.frag).toMatch(/mix\(c, uHaze, scarf\(vP\.x, d, y, n3\.x\)\)/);
    for (const { vert, frag } of [SPIRES, CARDS]) {
      expect(vert).toMatch(/vMist = scarf\(/);
      expect(frag).toMatch(/mix\(air\([^;]*\), uHaze, vMist\)/);
    }
  });

  it('blunts its ridges alike wherever they are worked out', () => {
    const [shader, scenery] = ['shaders', 'scenery'].map((f) => readFileSync(`site/js/train/${f}.js`, 'utf8'));
    const blunt = JSON.parse(scenery.match(/const BLUNT = (\[[^\]]*\])/)[1]);
    const drawn = [...shader.matchAll(/\(i < 2 \? ([\d.]+) : i < 4 \? ([\d.]+) : 1e-9\)/g)];
    expect(drawn).toHaveLength(2); // at the corners, and again for each pixel
    for (const [, great, lesser] of drawn) expect([great, great, lesser, lesser].map((v) => Math.sqrt(v))).toEqual(blunt.slice(0, 4).map((v) => expect.closeTo(v, 9)));
  });
});

describe('the woods', () => {
  it('come and go between the fjords, never across the mouth of one', () => {
    let some = 0;
    for (let i = 0; i < 200; i++) {
      for (const off of [-arm(i).wide - 60, 0, arm(i).wide + 60]) if (!arm(i).none) expect(wooded(arm(i).x + off, 36)).toBe(0);
      const w = wood(i);
      if (!w) continue;
      some++;
      expect(wooded(w.x, 36)).toBe(1);
    }
    expect(some).toBeGreaterThan(80);
    expect(some).toBeLessThan(180); // some stretches stay on the water
  });

  it('stand their trees on the ground, on our side of the water', () => {
    const noise = buildNoise(), i = [...Array(50).keys()].find((k) => wood(k)), { x } = wood(i);
    const s = createScenery('norway', noise, false, ['nearspruce', ...['mid', 'spruce', 'pine', 'birch'].flatMap((k) => [1, 2, 3, 4, 5].map((n) => `near-${k}${n}`))]);
    s.update(x);
    let trees = 0;
    for (const { name, from, count } of s.view.runs) for (let k = from; k < from + count; k++) {
      const [at, y, d] = s.view.stands.slice(k * STAND_FLOATS, k * STAND_FLOATS + 3);
      if (!name.startsWith('near-')) continue;
      trees++;
      expect(d).toBeLessThan(150);
      expect(Math.abs(y - woodHeight(noise, at + s.view.base, d))).toBeLessThan(0.6);
    }
    expect(trees).toBeGreaterThan(40);
    expect(s.view.woodCorners).toBeGreaterThan(0);
    s.update(arm([...Array(50).keys()].find((k) => !arm(k).none)).x);
    expect(s.view.woodCorners).toBe(0);
  });

  it('list the trees close by in turns of distance, so what is hidden is never drawn first', () => {
    const { x } = wood([...Array(50).keys()].find((k) => wood(k)));
    const s = createScenery('norway', buildNoise(), false, ['near-mid1', 'near-mid2', 'near-mid3', 'near-spruce1', 'near-spruce2', 'near-pine1']);
    s.update(x);
    const ends = s.view.runs.map(({ from, count }) => [from, from + count - 1].map((k) => s.view.stands[k * STAND_FLOATS + 2]));
    for (const [first, last] of ends) if (last < 84) expect(last - first).toBeLessThan(13);
    let next = 0; // and none is lost or listed twice
    for (const r of [...s.view.runs].sort((a, b) => a.from - b.from)) { expect(r.from).toBe(next); next += r.count; }
    for (let i = 1; i < ends.length; i++) expect(ends[i][0]).toBeGreaterThanOrEqual(ends[i - 1][0]);
  });
});

describe('what lies in the woods', () => {
  it('reuses the same forest floor as a fresh build through steps, gaps and jumps', () => {
    const noise = buildNoise(), s = createScenery('norway', noise);
    for (const x of [35840, 35860, 35880, 13880, 13900, 13920, 39520, 39540, 39560, 9078, 113440, 113460, 113480, 113440, 35860]) {
      s.update(x);
      const fresh = createScenery('norway', noise);
      fresh.update(x);
      expect(s.view.woodCorners).toBe(fresh.view.woodCorners);
      if (!s.view.woodCorners) continue;
      expect(s.view.woods).toEqual(fresh.view.woods);
      expect(s.view.woodIndices.length).toBe(s.view.woodCorners);
      expect(Math.max(...s.view.woodIndices)).toBe(s.view.woods.length / WOOD_FLOATS - 1);
    }
  });

  // The floor as it is drawn, which is not quite the ground it is drawn from: its triangles.
  const floor = (v, x, d) => {
    for (let i = 0; i < v.woodCorners; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => v.woods.subarray(v.woodIndices[i + k] * WOOD_FLOATS, v.woodIndices[i + k] * WOOD_FLOATS + 3));
      const all = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      const p = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (d - c[2])) / all, q = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (d - c[2])) / all;
      if (p >= 0 && q >= 0 && p + q <= 1) return p * a[1] + q * b[1] + (1 - p - q) * c[1];
    }
    return null;
  };

  it('keeps trees and stones clear of both bends of the winter tractor tracks', () => {
    const s = createScenery('norway', noise, true, Object.keys(growTrees(true)));
    const bends = new Set();
    for (const x of [19845, 50085]) {
      s.update(x);
      const { base, field, stands, standCount } = s.view;
      expect(field.bridge).toBe(false);
      bends.add(field.variant);
      for (let i = 0; i < standCount; i++) {
        const [dx, , d] = stands.subarray(i * STAND_FLOATS);
        if (d >= 42 && d <= 90) expect(Math.abs(dx + base - field.x)).toBeGreaterThanOrEqual(29);
      }
    }
    expect(bends.size).toBe(2);
  });

  it('keeps the stream level across its width under the bridge and screened at the bend', () => {
    const s = createScenery('norway', noise);
    for (const x of [13905, 39555]) {
      s.update(x);
      const { field, base } = s.view, way = field.variant ? -1 : 1;
      const bed = (offset, d) => floor(s.view, x - base + way * offset, d);
      for (let d = 40; d <= 96; d++) {
        const centre = brookCentre(field, d) - base;
        for (const offset of [-1.4, 0, 1.4]) {
          expect(floor(s.view, centre + offset, d), `${x} at depth ${d}, offset ${offset}`).toBeCloseTo(3.65 + (d - 58) * 0.125, 3);
        }
      }
      expect(bed(5, 58)).toBeCloseTo(5.1);
      expect(bed(10, 75)).toBeGreaterThan(bed(5, 75) + 1);
      expect(bed(15, 75)).toBeGreaterThan(bed(15, 96));
    }
  });

  it('beds both ends of the stream stones into the rendered banks', () => {
    const s = createScenery('norway', noise, false, ['nearstone1', 'nearstone2']);
    for (const x of [13905, 39555]) {
      s.update(x);
      const { base, stands, runs } = s.view;
      let checked = 0;
      for (const { from, count } of runs) for (let i = from; i < from + count; i++) {
        const [dx, y, d, h, c, t, , lean] = stands.subarray(i * STAND_FLOATS);
        if (Math.abs(dx + base - brookCentre(s.view.field, d)) > 5 || d < 41 || d > 89) continue;
        const ends = [-0.6, 0.6].map(k => floor(s.view, dx + k * h * c, d - k * h * t));
        expect(lean).toBeCloseTo(Math.max(-0.5, Math.min(0.5, (ends[1] - ends[0]) / (1.2 * h))), 4);
        expect(y - 0.6 * h * lean).toBeLessThan(ends[0]);
        expect(y + 0.6 * h * lean).toBeLessThan(ends[1]);
        checked++;
      }
      expect(checked).toBeGreaterThan(35);
    }
  });

  it('has its boulders lying in the ground, not on it, and whole numbers throughout', () => {
    const models = growTrees(false), s = createScenery('norway', buildNoise(), false, Object.keys(models)), seen = new Set();
    expect(models.nearrock1.at[11]).toBe(-1); // it leans with the ground, as the shader has it
    for (const x of [...Array(850).keys()].map((k) => 20000 + k * 60).concat([...Array(25).keys()].map((k) => 121000 + k * 60))) { // where one once hung clear, too
      s.update(x);
      for (const { name, from, count } of s.view.runs) for (let i = from; i < from + count; i++) {
        const [dx, y, d, h, c, t, shade, lean] = s.view.stands.subarray(i * STAND_FLOATS, (i + 1) * STAND_FLOATS);
        expect([dx, y, d, h, c, t, shade, lean].every(Number.isFinite), name).toBe(true);
        if (!name.startsWith('nearrock') || Math.abs(dx) > 60 || seen.has((dx + s.view.base).toFixed(1))) continue;
        seen.add((dx + s.view.base).toFixed(1));
        for (const k of [-0.6, 0, 0.6]) expect(y + k * h * lean - (floor(s.view, dx + k * h * c, d - k * h * t) ?? 0), `${name} at ${dx + s.view.base}`).toBeLessThan(-0.05);
      }
    }
    expect(seen.size).toBeGreaterThan(80);
  }, 30000);

  it('has no two cabins alike in one wood, nor two woods running that begin alike', () => {
    let some = 0, before = null;
    for (let k = 0; k < 400; k++) {
      const w = wood(k), names = [];
      if (!w) continue;
      for (let i = Math.floor((w.x - w.half) / 270); i <= (w.x + w.half) / 270 + 1; i++) { const c = cabinAt(i); if (c && Math.abs(c.x - w.x) < w.half + 60) names.push(c.name); }
      if (names.length && before) expect(names[0], `wood ${k}`).not.toBe(before);
      before = names[0];
      if (names.length > 1 && names.length < 5) { some++; expect(new Set(names).size, `wood ${k}`).toBe(names.length); }
    }
    expect(some).toBeGreaterThan(50);
  });
});

describe('the ships', () => {
  it('turns the bow wave with the hull in both directions of travel', () => {
    const s = createScenery('norway', noise);
    const ways = new Set();
    for (const x of [552, 5841]) {
      s.move(x, 0, 0);
      const { boats, moverCount, movers } = s.view;
      const boat = boats.find((b) => Math.abs(b.x) < b.wide);
      const wake = Array.from({ length: moverCount }, (_, i) => movers.subarray(i * CARD_FLOATS))
        .find((w) => w[10] === 4 && w[2] === boat.d);
      expect(wake[4] * wake[3]).toBeCloseTo(-boat.way * boat.sin * boat.wide);
      ways.add(boat.way);
    }
    expect(ways.size).toBe(2);
  });

  it('keep the whole hull and wake clear of headlands throughout a pass', () => {
    const noise = buildNoise();
    for (const winter of [false, true]) {
      const s = createScenery('norway', noise, winter);
      const met = new Set();
      let last = [], wakes = 0;
      for (let t = 0; t < 4800; t++) {
        const x = 20000 + SPEED * t;
        s.move(x, t, 0);
        const clear = (at, d, width) => {
          for (const k of [-0.5, 0, 0.5]) {
            const slope = (at + k * width) / d;
            if (Math.abs(slope) > 0.53) continue;
            for (const row of [36, 75, 98, 136]) {
              if (wooded(x + slope * row, row) > 0) expect.fail(`land in front of vessel at ${x}, row ${row}`);
            }
          }
        };
        for (const b of s.view.boats) {
          expect(Math.abs(b.y)).toBeLessThan(0.06);
          clear(b.x, b.d, b.wide);
          if (Math.abs(b.x) < b.d * 0.53) met.add(b.name);
        }
        for (const b of last) {
          if (Math.abs(b.x) > b.d * 0.53 + b.wide / 2) continue;
          expect(s.view.boats.some((c) => c.name === b.name && Math.abs(c.x - b.x) < 11), `lost ${b.name} at ${x}`).toBe(true);
        }
        for (let i = 0; i < s.view.moverCount; i++) {
          const [at, , d, depth, , , , , width] = s.view.movers.subarray(i * CARD_FLOATS);
          for (const side of [-0.5, 0.5]) clear(at, d + side * depth, width);
          wakes++;
        }
        last = [...s.view.boats];
      }
      expect(met.size).toBe(winter ? 4 : 6);
      expect(wakes).toBeGreaterThan(1000);
    }
  });

  it('are passed within a minute, whichever way they are going', () => {
    for (const winter of [false, true]) {
      const s = createScenery('norway', buildNoise(), winter), since = new Map();
      let longest = 0;
      for (let clock = 0; clock < 6000; clock += 1) {
        s.move(clock * SPEED, clock, 0);
        const now = new Set();
        for (const b of s.view.boats) {
          if (Math.abs(b.x) > b.d * 0.53 + b.wide / 2) continue;
          const who = b.name;
          now.add(who);
          since.set(who, (since.get(who) ?? 0) + 1);
          longest = Math.max(longest, since.get(who));
        }
        for (const who of since.keys()) if (!now.has(who)) since.delete(who);
      }
      expect(longest).toBeGreaterThan(10);
      expect(longest).toBeLessThan(60);
    }
  });
});

describe('the light setting', () => {
  const ny = { lat: 40.7, lon: -74 };
  it('shows a whole day, night included, every twenty minutes', () => {
    const share = { day: 0, gold: 0, night: 0 };
    for (let t = 0; t < DAY_LONG; t += 5000) {
      const m = moodNow(undefined, new Date(1.8e12 + t), ny);
      for (const k of Object.keys(share)) share[k] += m[k] / (DAY_LONG / 5000);
    }
    for (const v of Object.values(share)) expect(v).toBeGreaterThan(0.15);
    expect(moodNow('cycle', new Date(1.8e12), ny)).toEqual(moodNow('cycle', new Date(1.8e12 + DAY_LONG), ny));
  });
  it('distinguishes a rising sun from a setting sun in both time modes', () => {
    expect(morningLight('cycle', new Date(0))).toBe(1);
    expect(morningLight('cycle', new Date(DAY_LONG / 2))).toBe(0);
    expect(morningLight('cycle', new Date(DAY_LONG))).toBe(1);
    const dawn = new Date('2026-12-21T12:20:00Z');
    expect(morningLight('real', dawn, ny)).toBeGreaterThan(0.95);
    expect(morningLight('real', new Date('2026-12-21T21:30:00Z'), ny)).toBe(0);
    expect(morningLight('night', dawn, ny)).toBe(0);
  });

  it('can follow the sun outside, or stay at night', () => {
    const noon = new Date('2026-06-21T17:00:00Z'), late = new Date('2026-06-21T05:00:00Z');
    expect(moodNow('real', noon, ny).day).toBe(1);
    expect(moodNow('real', late, ny).night).toBe(1);
    expect(moodNow('night', noon, ny)).toEqual({ day: 0, gold: 0, night: 1 });
  });
  it('is kept with the train, and only when it is not the default', () => {
    const light = (v) => normalizeConfig({ screensaver: { source: 'trainnorway', light: v } }).screensaver.light;
    expect([light('real'), light('night'), light('cycle'), light('nonsense'), light()]).toEqual(['real', 'night', undefined, undefined, undefined]);
  });
});

describe('the reflection', () => {
  it('is drawn wherever the water shows past a wood, and across the whole view where there is none', () => {
    const noise = buildNoise(), s = createScenery('norway', noise);
    let some = 0;
    for (let x = 51000; x < 53000; x += 7) {
      s.update(x);
      const { base, dry, wet } = s.view, open = [];
      for (let at = x - 52; at <= x + 52; at += 2) if (woodHeight(noise, at, 98) < 9) open.push(at - base);
      if (dry) { expect(open, x).toEqual([]); continue; }
      if (open.length) { expect(wet[0]).toBeLessThan(open[0] - 1); expect(wet[1]).toBeGreaterThan(open.at(-1) + 1); }
      if (wet[1] - wet[0] < 90) some++;
    }
    expect(some).toBeGreaterThan(5);
    s.update(arm(6).x);
    expect(s.view.wet).toEqual([-77, 97]);
  });
});

describe('the sway setting', () => {
  it('is on, and only saved when it is off', () => {
    const sway = (v) => normalizeConfig({ screensaver: { source: 'trainnorway', sway: v } }).screensaver.sway;
    expect([sway(false), sway(true), sway(), sway('no')]).toEqual([false, undefined, undefined, undefined]);
  });
});

describe('the snow setting', () => {
  it('follows the season unless told always or never', () => {
    const jan = new Date(2026, 0, 10), jul = new Date(2026, 6, 10);
    expect([undefined, 'season', 'always', 'never'].map((s) => [snowLies(s, jan), snowLies(s, jul)])).toEqual([[true, false], [true, false], [true, true], [false, false]]);
  });
  it('is kept with the train, and only when it is not the default', () => {
    const snow = (v) => normalizeConfig({ screensaver: { source: 'trainnorway', snow: v } }).screensaver.snow;
    expect([snow('always'), snow('never'), snow('season'), snow('nonsense'), snow()]).toEqual(['always', 'never', undefined, undefined, undefined]);
  });
});

describe('the ride', () => {
  it('rocks gently for hours, with a jolt now and then, and never wildly', () => {
    const body = spring(0.95, 0.24), seen = [];
    for (let t = 0; t < 3600; t += 1 / 30) seen.push(Math.abs(body(1 / 30, rough(300000 + t * SPEED))));
    seen.sort((a, b) => a - b);
    expect(seen[seen.length >> 1]).toBeGreaterThan(0.2);
    expect(seen[Math.floor(seen.length * 0.95)]).toBeLessThan(1.6);
    expect(seen.at(-1)).toBeGreaterThan(1.8);
    expect(seen.at(-1)).toBeLessThan(3.4);
  });

  it('swings alike at any frame rate, comes to rest, and stands still when no time goes by', () => {
    const run = (dt) => { const s = spring(1.25, 0.07); let at; for (let t = 0; t < 4 - 1e-9; t += dt) at = s(dt, rough(1000 + t * SPEED)); return at; };
    expect(run(1 / 30)).toBeCloseTo(run(1 / 60), 0.7);
    const s = spring(1.25, 0.07);
    for (let i = 0; i < 60; i++) s(1 / 60, 1);
    let at; for (let i = 0; i < 1200; i++) at = s(1 / 60, 0);
    expect(Math.abs(at)).toBeLessThan(0.001);
    expect(spring(1.25, 0.07)(0, 1)).toBe(0);
  });

  it('moves the room a moment after the carriage, not just as the carriage does, and never past the room to spare', () => {
    const rides = ride(), seen = [];
    for (let t = 0; t < 7200; t += 1 / 30) seen.push(rides(1 / 30, 300000 + t * SPEED, true));
    for (const [k, i] of [['across', 0], ['down', 1]]) {
      const far = seen.reduce((most, p) => Math.max(most, Math.abs(p[k])), 0);
      expect(far, k).toBeLessThan(FARTHEST[i]); // short of where it would be held
      expect(far, k).toBeGreaterThan(FARTHEST[i] / 2);
    }
    // How alike two of them are, one taken `late` frames after the other.
    const alike = (a, b, late) => {
      let ab = 0, aa = 0, bb = 0;
      for (let i = 0; i + late < seen.length; i++) { const p = seen[i][a], q = seen[i + late][b]; ab += p * q; aa += p * p; bb += q * q; }
      return Math.abs(ab) / Math.sqrt(aa * bb);
    };
    const best = (a, b) => { let at = 0; for (let late = 0; late < 30; late++) if (alike(a, b, late) > alike(a, b, at)) at = late; return at / 30; };
    for (const pair of [['tip', 'across'], ['lift', 'down']]) {
      expect(best(...pair), pair.join()).toBeGreaterThan(0.2);
      expect(best(...pair), pair.join()).toBeLessThan(0.6);
    }
    expect(alike('lift', 'tip', 0)).toBeLessThan(0.7);
  });

  it('comes to rest when it may not rock, and never stirs without having rocked', () => {
    const rides = ride(), calm = ride();
    for (let t = 0; t < 60; t += 1 / 60) rides(1 / 60, 1000 + t * SPEED, true);
    let at; for (let t = 60; t < 80; t += 1 / 60) at = rides(1 / 60, 1000 + t * SPEED, false);
    for (const [k, v] of Object.entries(at)) expect(Math.abs(v), k).toBeLessThan(1e-6);
    for (let t = 0; t < 5; t += 1 / 60) at = calm(1 / 60, 1000 + t * SPEED, false);
    for (const [k, v] of Object.entries(at)) expect(Math.abs(v), k).toBe(0);
  });
});
