// The cabins one can sit in, and their lamps. A cabin is still pictures laid
// over the view with the glass cut out of them. It is held as two plates, one
// for day and one for night, that the engine crossfades as the light goes.
//
// The same room was pictured three times: by the window's light alone, by the
// wall lights alone and by the table lamp alone. Light adds up, so a plate is
// the first of these plus whichever lamps are on, each with the shadows it
// really casts. The plates are redrawn during lamp fades and when entering
// or leaving the cached golden hour blend.
//
// A few more pictures round the window carry what moves outside into the room
// (`outside`): how strongly they show is all that changes, but for the pool
// round each lamp, where there is less of them while it burns.
//
// What hangs loose in a room swings as the train rides (`swing`). It is cut out
// of the plates, which have what is behind it painted in, and comes on a sheet of
// its own, twice the plate's size: a row by daylight, by night, by the wall lights
// and by the table lamp, and last a row that is only the shapes.

import { rough, spring } from './ride.js';

const W = 1920, H = 1081; // what the numbers below are measured in: the plate

// The drink in a cup laps as the train rides (`drink`), on a sheet like the
// other: the inside of the cup, the drink, what shines on it and the front of
// the cup. A mirror that tips throws its light twice as far, and that is what is
// seen: so the shine goes farther than the drink it lies on. Besides tipping they
// rise and fall by `heave` pixels to a push, as the drink runs to and from us.
// The inside and the front hold still, and hide where the drink meets the cup.
// What is `moonlit` pales while a lamp burns, as a window does in a lit room.
const LAPS = { hz: 2.8, drag: 0.08, most: 1.6 }; // never past `most` pushes: over the rim it may not go
const STEAM_LEANS = 4; // degrees to a push

// `glass` is the window within the plate (left, top, right, bottom as
// fractions), printed when the art was cut, and `lamps` the
// middle of the left wall light, the right one and the table lamp. `cup` is the brim of the hot drink.
export const CABINS = {
  oak: { // rendered rather than painted: light oak, grey wool, a walnut table (build-cabin.py)
    glass: [0.12708, 0.08561, 0.87292, 0.7367],
    lamps: [[61, 378], [1859, 378], [880, 820]],
    cup: [1068, 870],
    drink: {
      row: 52,
      pieces: [
        { at: [1040, 863, 55, 17], from: 0, pin: [1067.5, 875], still: true },
        { at: [1042, 868, 52, 15], from: 114, pin: [1067.5, 875], ...LAPS, give: 2.6, heave: 0.6, along: 0.17 },
        { at: [1044, 869, 47, 17], from: 222, pin: [1067.5, 875], ...LAPS, on: 1, moonlit: true, give: 1.8, heave: 1.3, along: 0.17 },
        { at: [1038, 870, 59, 24], from: 320, pin: [1067.5, 875], still: true },
      ],
    },
  },
  dining: { // the dining car: cream panels, linen, cognac leather
    glass: [0.11276, 0.06664, 0.88828, 0.68024],
    lamps: [[76, 161], [1848, 161], [960, 821]],
    cup: [1090, 925],
    drink: {
      row: 56,
      pieces: [
        { at: [1052, 917, 77, 19], from: 0, pin: [1090.75, 930.5], still: true },
        { at: [1054, 923, 74, 16], from: 158, pin: [1090.75, 930.5], ...LAPS, give: 2.6, heave: 0.6, along: 0.2 },
        { at: [1063, 927, 59, 15], from: 310, pin: [1090.75, 930.5], ...LAPS, on: 1, give: 1.8, heave: 1.3, along: 0.2 },
        { at: [1050, 924, 81, 26], from: 432, pin: [1090.75, 930.5], still: true },
      ],
    },
    // `at` is where each piece is on the plate (left, top, width, height), `from`
    // how far along the sheet, `pin` the point it turns about and `on` the piece
    // that carries it. It swings `hz` times a second, `give` degrees to a push,
    // and is `along` the carriage from the middle by so many metres.
    loose: {
      row: 316,
      pieces: [
        { at: [125, 488, 47, 156], from: 0, pin: [145.5, 492.5], hz: 1.25, drag: 0.09, give: 1.3, along: -0.9 }, // the tassels
        { at: [1751, 488, 48, 156], from: 98, pin: [1777.5, 492.5], hz: 1.2, drag: 0.09, give: 1.3, along: 0.9 },
        { at: [679, 763, 137, 113], from: 198, pin: [730, 874], hz: 1.3, drag: 0.35, give: 0.4, along: -0.3 }, // the stems, and a flower on each
        { at: [725, 762, 50, 46], from: 476, pin: [745, 798.5], on: 2, hz: 1.6, drag: 0.3, give: 0.7, along: -0.3 },
        { at: [681, 799, 47, 42], from: 580, pin: [706.5, 831.5], on: 2, hz: 1.8, drag: 0.3, give: 0.65, along: -0.33 },
        { at: [804, 827, 43, 55], from: 678, pin: [808, 854.5], on: 2, hz: 1.4, drag: 0.28, give: 0.8, along: -0.22 },
      ],
    },
  },
  heritage: { // the grand express, rendered too: rosewood, brass, buttoned green velvet
    glass: [0.14974, 0.14762, 0.85026, 0.71726],
    lamps: [[91, 334], [1829, 334], [948, 786]],
    cup: [1113, 878],
    drink: {
      row: 58,
      pieces: [
        { at: [1076, 870, 74, 22], from: 0, pin: [1112.75, 886], still: true },
        { at: [1080, 877, 66, 18], from: 152, pin: [1112.75, 886], ...LAPS, give: 2.6, heave: 0.6, along: 0.23 },
        { at: [1083, 879, 60, 19], from: 288, pin: [1112.75, 886], ...LAPS, on: 1, moonlit: true, give: 1.8, heave: 1.3, along: 0.23 },
        { at: [1074, 879, 78, 27], from: 412, pin: [1112.75, 886], still: true },
      ],
    },
  },
};
const ORDER = Object.keys(CABINS);

// The cabin after this one, or before it. Anything unknown starts from the first.
export function nextCabin(id, dir = 1) {
  const i = ORDER.indexOf(id);
  return ORDER[i < 0 ? 0 : (i + dir + ORDER.length) % ORDER.length];
}

// The last cabin shown, so that each start of the screensaver finds the next.
const KEY = 'sgn.cabin';
export function lastCabin() {
  try { return window.localStorage.getItem(KEY); } catch { return null; }
}
export function rememberCabin(id) {
  try { window.localStorage.setItem(KEY, id); } catch { /* storage blocked: every start is the first */ }
}

// The two wall lights are on one switch.
const SWITCHES = ['wall', 'wall', 'table'];
const FADE_S = 0.35;
const BY_DAY = 0.4; // how much a lamp still adds to a room full of daylight

// What the window throws into the room, by the look outside: the shadow of a
// passing tree, low sun between them, and the green of the northern lights.
const SIDE = 1200; // how wide each side's share is: they overlap, and hand over to one another across the middle
const CAST = { day: null, gold: '#ffb468', night: '#6fe8b4' };

// Moonlight comes in over the sill and lies on the table and the seat on the
// right, until a tree stands before the moon. Its picture is held as columns,
// each fading into the next, so that a shadow can cross it.
export const MOON_BOX = [420, 850, 1500, 231]; // left, top, width, height: moon.py cuts it so
export const MOON_COLUMNS = 7;

// Loads a cabin's pictures (`picture` answers a decoded image for a name) and
// answers it ready to sit in. `on` holds which lamps are lit; it belongs to the
// view, so a dark cabin is followed by a dark one.
export async function loadCabin(id, picture, big, on, winter, stale = () => false) {
  const { glass, lamps, cup, loose, drink } = CABINS[id];
  const names = ['day', 'night', 'lit-wall', 'lit-table'];
  const art = Object.fromEntries(await Promise.all([
    ...['glass', 'sheen', ...(winter ? ['frost'] : [])].map(async (n) => [n, await picture(`cabin-${n}`).catch(() => null)]),
    ...names.map(async (n) => [n, await picture(`cabin-${id}-${n}${big ? '-4k' : ''}`)]),
    ...['near', 'pool', 'moon', 'cup', ...(loose ? ['loose'] : [])].map(async (n) => [n, await picture(`cabin-${id}-${n}`)]),
  ]));
  if (stale()) return null; // a swipe superseded during decode needs no canvases
  const layer = (kind, w, h) => {
    const c = document.createElement('canvas');
    c.className = `trainwin__cabin trainwin__cabin--${kind}`;
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no room for a cabin'); // now, while there is another to stay in
    return { c, ctx, kind, stale: true };
  };
  const plate = (kind) => layer(kind, big ? 3840 : W, big ? 2161 : H);
  const day = plate('day'), night = plate('night');
  // One narrow strip behind both plates. Painting frost on each would
  // double it while the plates overlap at dusk and dawn.
  const frost = art.frost;
  if (frost) {
    const [left, , right, bottom] = glass;
    frost.alt = '';
    frost.className = 'trainwin__frost';
    frost.style.cssText = `position:absolute;pointer-events:none;left:${left * 100}%;top:${(bottom - 224 / H) * 100}%;width:${(right - left) * 100}%;height:${224 / H * 100}%`;
  }
  const hang = (set, sheet) => {
    const all = (set?.pieces ?? []).map((piece) => {
      const [x, y, w, h] = piece.at, [px, py] = piece.pin;
      const p = layer('loose', w * 2, h * 2);
      p.c.style.cssText = `left:${x / W * 100}%;top:${y / H * 100}%;width:${w / W * 100}%;height:${h / H * 100}%;transform-origin:${(px - x) / w * 100}% ${(py - y) / h * 100}%`;
      return { ...p, ...piece, sheet, row: set.row, turn: 0, rise: 0, swings: spring(piece.hz, piece.drag), heaves: spring(piece.hz, piece.drag) };
    });
    all.forEach((p) => { p.under = all[p.on]; });
    return all;
  };
  const hung = [...hang(loose, art.loose), ...hang(drink, art.cup)];
  // What the window throws in lies about the glass and never on it, so it is cut
  // into pieces that leave the middle out: a post either side, and a beam above
  // and below that the two sides share. Seats reach in over the glass; the
  // posts are wide enough for them, and for the glass's round corners. A lamp
  // stands up before it: the beam below starts above its shade.
  const post = Math.round(0.18 * W), above = Math.ceil((glass[1] + 0.015) * H), below = Math.floor((glass[3] - 0.06) * H);
  const pieces = [0, 1].flatMap((side) => {
    const x = side ? W - SIDE : post, w = SIDE - post;
    return [[side ? W - post : 0, 0, post, H], [x, 0, w, above], [x, below, w, H - below]].map(([left, top, wide, tall]) => {
      const p = layer('cast', wide, tall);
      p.c.style.cssText = `left:${left / W * 100}%;top:${top / H * 100}%;width:${wide / W * 100}%;height:${tall / H * 100}%`;
      return { ...p, side, left, top, full: layer('cast', wide, tall) };
    });
  });
  const step = MOON_BOX[2] / (MOON_COLUMNS - 1);
  const beams = Array.from({ length: MOON_COLUMNS }, (_, i) => {
    const [x, y, w, h] = MOON_BOX, left = Math.max(0, Math.round((i - 1) * step)), right = Math.min(w, Math.round((i + 1) * step));
    const p = layer('moon', right - left, h);
    p.c.style.cssText = `left:${(x + left) / W * 100}%;top:${y / H * 100}%;width:${(right - left) / W * 100}%;height:${h / H * 100}%`;
    return { ...p, left, mid: i * step - left };
  });
  // Only once there is a moon to see it by. Its picture is never darker than the
  // room it lies over, and so comes twice: the table lamp off above, lit below.
  function moonrise(p) {
    if (!p.stale) return;
    p.stale = false;
    const { ctx, c, left, mid } = p, ramp = ctx.createLinearGradient(mid - step, 0, mid + step, 0), [, , w, h] = MOON_BOX;
    ['copy', 'lighter'].forEach((how, i) => {
      ctx.globalCompositeOperation = how;
      ctx.globalAlpha = i ? level.table : 1 - level.table;
      ctx.drawImage(art.moon, 0, i * h, w, h, -left, 0, w, h);
    });
    ctx.globalAlpha = 1;
    // Laid over one another they come to a little less than their sum: more where two share.
    [0, 0.55, 1, 0.55, 0].forEach((a, i) => ramp.addColorStop(i / 4, `rgba(0,0,0,${a})`));
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = ramp;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  const level = { wall: +on.wall, table: +on.table };
  let ambient = 0, shelter = 0, dusk = 0;

  // The same lamp images as on the night plate, a little stronger against
  // a tunnel wall. Crop the existing sheet behind the cutout with CSS so
  // the reflections cost no more canvases or repaints of the room.
  const glints = !art.glass ? [] : lamps.map(([x, y], i) => {
    const lamp = SWITCHES[i], scale = lamp === 'table' ? 0.56 : 0.71;
    const row = ORDER.indexOf(id), tile = (art.glass.naturalWidth || 480) / 3, span = 320 * scale;
    const left = 0.5 + ((x - W / 2) * scale - span / 2) / W, top = 0.5 + ((y - H / 2) * scale - span / 2) / H;
    const c = document.createElement('div');
    c.className = 'trainwin__glint';
    c.style.cssText = `position:absolute;pointer-events:none;visibility:hidden;opacity:0;will-change:opacity;
      left:${left * 100}%;top:${top * 100}%;width:${span / W * 100}%;height:${span / H * 100}%;
      background:url("${art.glass.src}") ${i * 50}% ${row * 50}% / 300% 300% no-repeat`;
    return { c, lamp, left, top, span, source: [i * tile, row * tile, tile, tile] };
  });

  // The cup, books or folded linen seen in the inner pane. Project just
  // the tabletop, once, and fade its edges into the existing lamp echoes.
  const echo = layer('echo', 448, 78);
  const top = cup[1] - 28, span = 0.56 * 960;
  echo.c.style.cssText = `left:${50 - span * 50 / W}%;top:${(glass[3] - 86 / H) * 100}%;width:${span / W * 100}%;height:${94 / H * 100}%`;
  const ctx = echo.ctx, scale = big ? 2 : 1;
  ctx.drawImage(art.day, 480 * scale, top * scale, 960 * scale, 168 * scale, 0, 0, 448, 78);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = '#ffe2b9';
  ctx.fillRect(0, 0, 448, 78);
  ctx.globalCompositeOperation = 'destination-in';
  for (const [x, y] of [[448, 0], [0, 78]]) {
    const edge = ctx.createLinearGradient(0, 0, x, y);
    edge.addColorStop(0, 'transparent'); edge.addColorStop(0.18, '#000');
    edge.addColorStop(0.72, '#000'); edge.addColorStop(1, 'transparent');
    ctx.fillStyle = edge; ctx.fillRect(0, 0, 448, 78);
  }

  // Paint the table once in two overlapping sections. Their complementary
  // fades give the tunnel an even wash. At a platform the projected light
  // crosses from one side to the other using only compositor opacity.
  const pools = [0, 1].map(side => {
    const pool = layer('tunnel', 780, 280);
    const { c, ctx } = pool, { width, height } = c;
    const dx = side * 420, x = (W - 1200) / 2 + dx, y = H - height;
    c.style.cssText = `inset:auto;left:${100 * x / W}%;bottom:0;width:${100 * width / W}%;height:${100 * height / H}%;visibility:hidden;will-change:opacity`;
    ctx.drawImage(art.day, x * scale, y * scale, width * scale, height * scale, 0, 0, width, height);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = '#ff9a49';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'destination-in';
    const edge = ctx.createLinearGradient(side ? width : 0, 0, side ? 0 : width, 0);
    edge.addColorStop(0, 'transparent'); edge.addColorStop(240 / width, '#000');
    edge.addColorStop(420 / width, '#000'); edge.addColorStop(1, 'transparent');
    ctx.fillStyle = edge; ctx.fillRect(0, 0, width, height);
    const fade = ctx.createLinearGradient(0, 0, 0, height);
    fade.addColorStop(0, 'transparent'); fade.addColorStop(0.2, '#000');
    fade.addColorStop(0.8, '#000'); fade.addColorStop(1, 'transparent');
    ctx.fillStyle = fade; ctx.fillRect(0, 0, width, height);
    return pool;
  });

  function paint(p) {
    if (!p.stale || p.c.style.visibility === 'hidden') return;
    p.stale = false;
    const { ctx } = p, all = [0, 0, p.c.width, p.c.height];
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(art[p.kind], ...all);
    ctx.globalCompositeOperation = 'lighter';
    for (const lamp of ['wall', 'table']) {
      ctx.globalAlpha = level[lamp] * (p.kind === 'day' ? BY_DAY : 1);
      if (ctx.globalAlpha > 0) ctx.drawImage(art[`lit-${lamp}`], ...all);
    }
    // Their black covers the glass too: cut it out again, the same whether or
    // not a lamp is on.
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(...all);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(art[p.kind], ...all);

    // Behind the cutout, so the trim, curtains and real lamp hide the glass.
    // These stay on the existing plates between switches, even during sway.
    const w = p.c.width, h = p.c.height;
    if (art.glass && p.kind === 'night') {
      ctx.globalCompositeOperation = 'destination-over';
      // One row per cabin. Each tile holds the primary virtual image and its
      // faint offset outer-pane double-glazing echo, scaled with its lamp.
      glints.forEach(({ lamp, source, left, top, span }) => {
        ctx.globalAlpha = 0.075 * level[lamp];
        if (ctx.globalAlpha > 0) ctx.drawImage(art.glass, ...source, left * w, top * h, span / W * w, span / H * h);
      });
    }
    if (art.sheen) {
      ctx.globalCompositeOperation = 'destination-over';
      const [left, top, right, bottom] = glass, sw = art.sheen.naturalWidth || 960, sh = (art.sheen.naturalHeight || 960) / 2;
      const lit = Math.max(level.wall, level.table);
      // Top half: almost imperceptible cleaning marks catching daylight or lamp light.
      ctx.globalAlpha = p.kind === 'day' ? 0.048 : 0.012 + 0.026 * lit;
      ctx.drawImage(art.sheen, 0, 0, sw, sh, left * w, top * h, (right - left) * w, (bottom - top) * h);
      // Bottom half: delicate winter condensation hugging the upper and side seals.
      if (winter) {
        ctx.globalAlpha = p.kind === 'day' ? 0.30 : 0.12;
        ctx.drawImage(art.sheen, 0, sh, sw, sh, left * w, top * h, (right - left) * w, (bottom - top) * h);
      }
    }
    ctx.globalAlpha = 1;
  }

  // The loose pieces are one picture each, day and night together, so that what
  // moves is as little as can be. Dusk is slow: they are seldom redrawn.
  let dressed = -1, moonDressed = -1, warmed = -1, fixture = 0;
  let platform = false;
  const tableLight = () => fixture * (1 - (platform ? 0.68 : 1) * Math.max(level.wall, level.table));
  function dress(fresh) {
    const moon = ambient * (1 - shelter);
    const warm = tableLight();
    const all = fresh || Math.abs(dusk - dressed) >= 0.01;
    // The small props can follow the continuous platform sweep in fewer
    // steps. Always clear the last trace of warmth between lamps.
    const changed = Math.abs(warm - warmed) >= (platform ? 0.03 : 0.01) || (warm === 0 && warmed !== 0);
    if (!all && !changed && moonDressed === moon) return;
    if (all) dressed = dusk;
    if (all || changed) warmed = warm;
    moonDressed = moon;
    const lamp = BY_DAY + (1 - BY_DAY) * dusk;
    for (const { c, ctx, at, from, sheet, row: tall, moonlit } of hung) {
      // Only pieces below the sill (flowers and cup) catch the table light.
      const onTable = at[1] >= glass[3] * H;
      if (!all && !(changed && onTable) && !moonlit) continue;
      const tint = onTable ? warm : 0;
      const dark = moonlit ? moon * (1 - 0.85 * Math.max(level.wall, level.table)) : dusk;
      const rows = [1 - dusk, dark, level.wall * lamp, level.table * lamp];
      const row = (i) => ctx.drawImage(sheet, from, i * tall, c.width, c.height, 0, 0, c.width, c.height);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'copy';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.globalCompositeOperation = 'lighter';
      // Match the tinted layer on the table without recolouring the night art.
      if (tint > 0) {
        ctx.globalAlpha = tint;
        row(0);
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ff9a49';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.globalCompositeOperation = 'lighter';
      }
      rows.forEach((much, i) => { if (much > 0) { ctx.globalAlpha = much * (1 - tint); row(i); } });
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-in';
      row(4);
    }
  }

  // Steam: a wisp, three times over, each rising and fading in its turn (main.css).
  const steam = document.createElement('div');
  steam.className = 'trainwin__steam';
  steam.append(...[0, 1, 2].map(() => Object.assign(new Image(), { src: 'assets/train/steam.webp', alt: '' })));
  steam.style.left = `${cup[0] / W * 100}%`; steam.style.top = `${cup[1] / H * 100}%`;
  // seen by daylight, or by the lamp beside it
  const seen = () => { steam.style.opacity = String(0.05 + 0.5 * (1 - dusk) + 0.65 * level.table * dusk); };
  seen();
  const leans = spring(0.45, 0.35);
  let lean;

  // During steady golden hour the browser would blend two 4K images on
  // every frame. Reuse the day canvas, keeping the original art for the
  // next fade. A third full-size surface would cost another 32 MiB.
  const dayFade = 0.1; // final part of dusk when the day plate itself fades
  let settled = 0, blended = false;
  function separate() {
    settled = 0;
    if (!blended) return;
    blended = false;
    day.stale = true;
    night.c.style.visibility = '';
  }

  // Shelter takes away the remaining daylight. Keep the hour separate so
  // that even a change of light inside a tunnel is right at the far end.
  function shade(fresh) {
    separate();
    dusk = ambient + (1 - ambient) * shelter;
    seen();
    if (frost) frost.style.opacity = String(0.67 - 0.36 * dusk);
    night.c.style.opacity = String(dusk);
    night.c.style.visibility = dusk === 0 ? 'hidden' : '';
    // Both shade the edge of the glass, so the day's goes gently at the last.
    day.c.style.opacity = String(Math.min(1, (1 - dusk) / dayFade));
    day.c.style.visibility = dusk === 1 ? 'hidden' : '';
    paint(day); paint(night); dress(fresh);
  }

  // The room by day with its loose pieces in their places, but blurred if they
  // move: this lies still while they swing beneath it.
  function whole() {
    if (!hung.length) return art.day;
    const room = layer('cast', W, H), soft = layer('cast', 1, 1);
    room.ctx.drawImage(art.day, 0, 0, W, H);
    for (const { c, at: [x, y, w, h], from, sheet, row, still } of hung) {
      const few = [w, h].map((v) => Math.round(v / (still ? 1 : Math.min(6, h / 5))));
      [soft.c.width, soft.c.height] = few; // clears it, too
      ['source-over', 'destination-in'].forEach((how, i) => {
        soft.ctx.globalCompositeOperation = how;
        soft.ctx.drawImage(sheet, from, i * 4 * row, c.width, c.height, 0, 0, ...few);
      });
      room.ctx.drawImage(soft.c, 0, 0, ...few, x, y, w, h);
    }
    return room.c;
  }

  // All that the window throws in, on every piece's `full`: drawn when its colour
  // changes, seldom. What shows of it is less, in the pool of a lamp that burns.
  let cast;
  function throwing(look) {
    if (look === cast) return;
    cast = look;
    const room = CAST[look] ? whole() : null;
    pieces.forEach((p) => {
      const { full: { c, ctx }, side, left, top } = p, all = [-left, -top, W, H];
      p.stale = true;
      ctx.globalCompositeOperation = 'copy';
      if (CAST[look]) {
        // The room itself as that light shows it: brighter than it is, or a
        // light laid over the picture would darken it.
        ctx.drawImage(room, ...all);
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(room, ...all);
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = CAST[look];
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.globalCompositeOperation = 'destination-in';
      }
      ctx.drawImage(art.near, ...all); // black, as strong as the window's light is there
      const across = ctx.createLinearGradient(W - SIDE - left, 0, SIDE - left, 0);
      for (let q = 0; q <= 8; q++) {
        const t = q / 8, k = t * t * (3 - 2 * t);
        across.addColorStop(t, `rgba(0,0,0,${side ? k : 1 - k})`);
      }
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = across;
      ctx.fillRect(0, 0, c.width, c.height);
    });
    if (room && room !== art.day) room.width = room.height = 0;
  }
  function yielding(p) {
    p.stale = false;
    const { ctx, full, left, top } = p, { width, height } = art.pool; // the wall lights' above, the table lamp's below
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(full.c, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ['wall', 'table'].forEach((lamp, i) => {
      ctx.globalAlpha = level[lamp];
      if (level[lamp] > 0) ctx.drawImage(art.pool, 0, i * height / 2, width, height / 2, -left, -top, W, H);
    });
  }

  return {
    // Light reaching the rock through the glass, including mid-fade.
    get spill() { return 0.6 * level.wall + 0.4 * level.table; },
    id, glass, plates: [...(frost ? [frost] : []), echo.c, ...glints.map((p) => p.c), day.c, night.c, ...[...pools, ...hung, ...pieces, ...beams].map((p) => p.c)],
    kept: pieces.map((p) => p.full.c), // never on the page, but as large: to be let go with the rest
    steam,
    // Where a finger finds each lamp, as fractions of the plate.
    switches: lamps.map(([x, y], i) => ({ lamp: SWITCHES[i], x: x / W, y: y / H })),
    dim(dark) {
      ambient = dark;
      shade(false);
    },
    // Moves on what hangs loose, `dt` seconds later and with the train at `x`.
    // Without `sway` nothing pushes it.
    swing(dt, x, sway, points) {
      for (const p of hung) {
        if (p.still) continue;
        const [, , w, h] = p.at, { under } = p, by = under?.turn ?? 0;
        const felt = (how, at) => { const v = how(dt, sway ? rough(at, points) : 0); return p.most ? p.most * Math.tanh(v / p.most) : v; };
        p.turn = by + felt(p.swings, x + p.along) * p.give * Math.PI / 180;
        p.rise = (under?.rise ?? 0) + (p.heave ? felt(p.heaves, x + p.along - 2) * p.heave : 0);
        const over = under ? by * (under.pin[1] - p.pin[1]) : 0, down = (under ? by * (p.pin[0] - under.pin[0]) : 0) - p.rise;
        const to = `translate(${(over / w * 100).toFixed(3)}%, ${(down / h * 100).toFixed(3)}%) rotate(${p.turn.toFixed(5)}rad)`;
        if (to !== p.lies) p.c.style.transform = p.lies = to; // at rest, nothing to do
      }
      const to = `translate(-50%, -100%) skewX(${(leans(dt, sway ? rough(x + 0.2, points) : 0) * STEAM_LEANS).toFixed(2)}deg)`;
      if (to !== lean) steam.style.transform = lean = to;
    },
    // What the window throws in, left and right: `look` is day, gold or night,
    // the rest how strongly, 0 to 1, and `moon` the same for each column of
    // moonlight. Shelter ranges from open air (0) to a tunnel (1).
    outside(look, sides, moon, forest = 0, cover = 0, fixtureLight = 0, lampOffset = 0) {
      const reflect = cover || shelter;
      // The table stays still. Only the falloff of each passing lamp moves.
      const passing = !cover && fixtureLight > 0;
      const moved = fixture !== fixtureLight || passing !== platform;
      platform = passing;
      fixture = fixtureLight;
      if (cover !== shelter) {
        shelter = cover;
        shade(cover === 0 || cover === 1);
      } else if (moved) dress(false);
      const open = 1 - cover;
      if (open) throwing(look);
      const show = (piece, much) => {
        const v = Math.round(much * 1000) / 1000;
        if (piece.strength === v) return;
        piece.strength = v;
        const { c } = piece;
        c.style.opacity = String(v);
        c.style.visibility = v === 0 ? 'hidden' : 'visible'; // main.css has them hidden
      };
      const reflection = (0.55 + 0.60 * forest) * open + 2.2 * cover;
      const warm = tableLight();
      // A lamp to the right casts through the window onto the left.
      const wash = platform ? 0.65 : 1;
      const sweep = platform ? 0.35 * Math.tanh(3 * lampOffset) : 0;
      show(pools[0], warm * (wash + sweep));
      show(pools[1], warm * (wash - sweep));
      show(echo, dusk * (0.046 * level.table + 0.018 * level.wall) * reflection);
      if (reflect) for (const p of glints) show(p, 0.085 * cover * level[p.lamp]);
      pieces.forEach((p) => {
        const strength = sides[p.side] * open;
        if (p.stale && strength >= 0.0005) yielding(p);
        show(p, strength);
      });
      beams.forEach((p, i) => {
        const strength = moon[i] * open;
        if (strength > 0) moonrise(p);
        show(p, strength);
      });
    },
    // Moves the lamps toward their switches; Infinity goes all the way.
    step(dt, golden = false) {
      let moved = false;
      for (const lamp of ['wall', 'table']) {
        const to = +on[lamp], from = level[lamp];
        if (to === from) continue;
        level[lamp] = to > from ? Math.min(to, from + dt / FADE_S) : Math.max(to, from - dt / FADE_S);
        moved = true;
      }
      if (moved) {
        separate();
        for (const p of [day, night, ...pieces, ...beams]) p.stale = true;
        seen(); dress(true);
      }
      paint(day); paint(night);
      // Source-over is equivalent only while the day layer is at full opacity.
      if (!golden) settled = 0;
      if (big && golden && !shelter && !moved && !blended && dusk > 0 && 1 - dusk >= dayFade && Number.isFinite(dt)) {
        settled += dt;
        if (settled >= 0.5) {
          day.ctx.globalCompositeOperation = 'source-over';
          day.ctx.globalAlpha = dusk;
          day.ctx.drawImage(night.c, 0, 0);
          day.ctx.globalAlpha = 1;
          night.c.style.visibility = 'hidden';
          blended = true;
        }
      }
    },
  };
}
