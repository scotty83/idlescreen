/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CABINS, loadCabin, MOON_COLUMNS } from '../site/js/train/cabins.js';

const drawn = [];
beforeEach(() => {
  drawn.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
    const canvas = this;
    return {
      fillRect() {}, createLinearGradient: () => ({ addColorStop() {} }),
      drawImage(image, x, y) { drawn.push({ canvas, name: image.name, x, y, alpha: this.globalAlpha, op: this.globalCompositeOperation }); },
    };
  });
});
afterEach(() => vi.restoreAllMocks());

const picture = async (name) => Object.assign(new Image(1920, 1081), { name });
const layers = (seat, kind) => seat.plates.filter((p) => p.classList.contains(`trainwin__cabin--${kind}`));
const glints = (seat) => seat.plates.filter((p) => p.className === 'trainwin__glint');
const opacity = (p) => Number(p.style.opacity);
const lighting = (seat) => [...seat.plates, seat.steam].map((p) => [p.style.opacity, p.style.visibility]);
const outside = (seat, cover, look = 'day') => seat.outside(look, [0.4, 0.2], Array(MOON_COLUMNS).fill(0.8), 1, cover);

it.each(Object.keys(CABINS))('blends %s once at steady golden hour and restores both layers for fades', async (id) => {
  const on = { wall: true, table: true };
  const seat = await loadCabin(id, picture, true, on, true);
  const [day] = layers(seat, 'day'), [night] = layers(seat, 'night');
  const settle = () => { for (let i = 0; i < 12; i++) seat.step(0.1, true); };
  seat.dim(0.22);
  seat.step(0.1, true);
  expect(night.style.visibility).not.toBe('hidden');
  drawn.length = 0;
  settle();
  expect(drawn.filter((p) => p.canvas === day).map((p) => p.alpha)).toEqual([0.22]);
  expect(night.style.visibility).toBe('hidden');
  expect(day.width).toBe(3840);

  outside(seat, 0.5, 'gold');
  expect(night.style.visibility).not.toBe('hidden');
  expect(opacity(night)).toBeCloseTo(0.61);
  outside(seat, 0.8, 'gold');
  settle();
  expect(drawn.filter((p) => p.canvas === day && p.op === 'copy')).toHaveLength(1);
  expect(night.style.visibility).not.toBe('hidden');
  outside(seat, 0, 'gold');
  settle();
  expect(night.style.visibility).toBe('hidden');
  on.table = false;
  seat.step(0.01, true);
  expect(night.style.visibility).not.toBe('hidden');
  seat.step(Infinity);
  settle();
  expect(night.style.visibility).toBe('hidden');
  seat.dim(0.225);
  expect(night.style.visibility).not.toBe('hidden');
  expect(opacity(night)).toBeCloseTo(0.225);
  seat.dim(0.95);
  settle();
  expect(opacity(day)).toBeCloseTo(0.5);
  expect(night.style.visibility).not.toBe('hidden');
});

it('does not allocate any cabin canvas for a swipe that expired while its images decoded', async () => {
  const contexts = HTMLCanvasElement.prototype.getContext;
  expect(await loadCabin('oak', picture, true, {}, true, () => true)).toBeNull();
  expect(contexts).not.toHaveBeenCalled();
});

it.each(Object.keys(CABINS))('shades %s through a shed and a tunnel without repainting the plates', async (id) => {
  const seat = await loadCabin(id, picture, true, { wall: false, table: false }, true);
  seat.step(Infinity);
  seat.dim(0);
  outside(seat);
  const before = lighting(seat), [day] = layers(seat, 'day'), [night] = layers(seat, 'night');
  const [cast] = layers(seat, 'cast'), [beam] = layers(seat, 'moon');
  drawn.length = 0;
  outside(seat, 0.4);
  expect(opacity(night)).toBeCloseTo(0.4);
  expect(opacity(cast)).toBeCloseTo(0.24);
  expect(opacity(beam)).toBeCloseTo(0.48);
  expect(opacity(seat.steam)).toBeLessThan(0.55);
  outside(seat, 1);
  expect(day.style.visibility).toBe('hidden');
  expect(night.style.visibility).not.toBe('hidden');
  expect(opacity(night)).toBe(1);
  const reflected = [...layers(seat, 'cast'), ...layers(seat, 'moon'), ...layers(seat, 'echo'), ...glints(seat)];
  for (const p of reflected) expect(p.style.visibility).toBe('hidden');
  for (const cover of [1, 0.8, 0.3, 0.005, undefined]) outside(seat, cover);
  expect(lighting(seat)).toEqual(before);
  expect(drawn.some(({ canvas }) => canvas === day || canvas === night)).toBe(false);
});

it('keeps the table visible when the last lamp fades out in a daytime tunnel', async () => {
  const on = { wall: false, table: true };
  const seat = await loadCabin('oak', picture, false, on, false);
  seat.dim(0);
  const pass = () => seat.outside('day', [0, 0], Array(MOON_COLUMNS).fill(1), 0, 1, 0.24);
  const [pool] = layers(seat, 'tunnel'), [day] = layers(seat, 'day');
  pass();
  expect(opacity(pool)).toBe(0);
  on.table = false;
  seat.step(0.175);
  pass();
  expect(opacity(pool)).toBeCloseTo(0.12);
  seat.step(Infinity);
  pass();
  expect(opacity(pool)).toBeCloseTo(0.24);
  expect(day.style.visibility).toBe('hidden');
  seat.dim(1);
  pass();
  expect(opacity(pool)).toBeCloseTo(0.24);
  for (const beam of layers(seat, 'moon')) expect(opacity(beam)).toBe(0);
  outside(seat, 0.38);
  expect(opacity(pool)).toBe(0);
});

it('warms the dining car flowers and cup with the table but leaves the curtain tassels alone', async () => {
  const seat = await loadCabin('dining', picture, false, { wall: false, table: false }, true);
  seat.dim(1);
  const { loose, drink } = CABINS.dining;
  const pass = (light) => seat.outside('night', [0, 0], Array(MOON_COLUMNS).fill(0), 0, 1, light);
  const dayRows = (sheet) => drawn.filter((d) => d.name === `cabin-dining-${sheet}` && d.y === 0);
  drawn.length = 0;
  pass(0.28);
  expect(dayRows('loose').map((d) => d.x)).toEqual(loose.pieces.slice(2).map((p) => p.from));
  expect(dayRows('cup').map((d) => d.x)).toEqual(drink.pieces.map((p) => p.from));
  for (const d of [...dayRows('cup'), ...dayRows('loose')]) expect(d.alpha).toBeCloseTo(0.28);
  drawn.length = 0;
  pass(0.21);
  expect(dayRows('cup')[0].alpha).toBeCloseTo(0.21);
  expect(dayRows('loose').map((d) => d.x)).toEqual(loose.pieces.slice(2).map((p) => p.from));
});

it('preserves the hour in a tunnel and fades each reflection with its own switch', async () => {
  const on = { wall: true, table: true };
  const seat = await loadCabin('dining', picture, false, on, false);
  seat.dim(1);
  outside(seat, 0, 'night');
  const [night] = layers(seat, 'night'), [echo] = layers(seat, 'echo'), [wall, , table] = glints(seat);
  const woods = opacity(echo);
  outside(seat, 1, 'night');
  expect(opacity(echo)).toBeGreaterThan(woods);
  const full = opacity(table);
  expect(full).toBeGreaterThan(0);
  on.table = false;
  seat.step(0.175);
  outside(seat, 1, 'night');
  expect(opacity(table)).toBeCloseTo(full / 2);
  expect(opacity(wall)).toBe(full);
  seat.dim(0.22);
  expect(opacity(night)).toBe(1);
  seat.step(Infinity);
  outside(seat, 1, 'gold');
  expect(opacity(table)).toBe(0);
  expect(opacity(wall)).toBe(full);
  outside(seat, 0, 'gold');
  const fresh = await loadCabin('dining', picture, false, on, false);
  fresh.dim(0.22);
  outside(fresh, 0, 'gold');
  expect(lighting(seat)).toEqual(lighting(fresh));
});

it('keeps moonlight out of the drink under cover, even with the optional glass missing', async () => {
  const withoutGlass = async (name) => {
    if (name === 'cabin-glass') throw new Error('missing');
    return picture(name);
  };
  const seat = await loadCabin('oak', withoutGlass, false, { wall: false, table: false }, false);
  const { row, pieces } = CABINS.oak.drink, { from } = pieces.find((p) => p.moonlit);
  const moon = () => drawn.filter((d) => d.name === 'cabin-oak-cup' && d.x === from && d.y === row);
  seat.dim(0);
  outside(seat, 0.5);
  outside(seat, 1);
  seat.dim(1);
  outside(seat, 1, 'night');
  expect(moon()).toHaveLength(0);
  outside(seat, 0, 'night');
  expect(moon().at(-1).alpha).toBe(1);
});

it('sweeps the projected light across the table and restores an even wash in tunnels', async () => {
  const on = { wall: false, table: false };
  const seat = await loadCabin('dining', picture, false, on, true);
  const [left, right] = layers(seat, 'tunnel');
  const lamp = (offset, cover = 0) => seat.outside('night', [0, 0], Array(MOON_COLUMNS).fill(0), 1, cover, 0.15, offset);
  drawn.length = 0;
  lamp(0.5);
  expect(opacity(left)).toBeGreaterThan(opacity(right));
  lamp(-0.5);
  expect(opacity(left)).toBeLessThan(opacity(right));
  lamp(0, 1);
  expect([opacity(left), opacity(right)]).toEqual([0.15, 0.15]);
  on.wall = true;
  seat.step(Infinity);
  lamp(0.5);
  expect(opacity(left)).toBeGreaterThan(0);
  expect(opacity(left)).toBeLessThan(0.05);
  outside(seat, 0, 'night');
  expect([opacity(left), opacity(right)]).toEqual([0, 0]);
  expect(drawn.some(({ canvas }) => canvas === left || canvas === right)).toBe(false);
});
