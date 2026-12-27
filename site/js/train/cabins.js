// The cabins one can sit in, and their lamps. A cabin is still pictures laid
// over the view with the glass cut out of them. It is held as two plates, one
// for day and one for night, that the engine crossfades as the light goes.
//
// The same room was pictured three times: by the window's light alone, by the
// wall lights alone and by the table lamp alone. Light adds up, so a plate is
// the first of these plus whichever lamps are on, each with the shadows it
// really casts. The plates are only redrawn while a lamp is on its way on or
// off, so a lamp costs nothing the rest of the time.
//
// Two more pictures, each half the screen, carry what moves outside into the
// room (`outside`): only how strongly they show ever changes.

const W = 1920, H = 1081; // what the numbers below are measured in: the plate

// `glass` is the window within the plate (left, top, right, bottom as
// fractions), printed by build-cabins.py when the art was cut, and `lamps` the
// middle of the left wall light, the right one and the table lamp. `cup` is the brim of the hot drink.
export const CABINS = {
  birch: { // Scandinavian: pale birch and blue grey wool
    glass: [0.10052, 0.06849, 0.89609, 0.73068],
    lamps: [[73, 161], [1847, 161], [952, 874]],
    cup: [754, 905],
  },
  dining: { // the dining car: cream panels, linen, cognac leather
    glass: [0.11276, 0.06664, 0.88828, 0.68024],
    lamps: [[76, 161], [1848, 161], [960, 821]],
    cup: [1090, 925],
  },
  heritage: { // the grand express: mahogany, brass, green velvet
    glass: [0.11797, 0.11337, 0.87943, 0.7168],
    lamps: [[100, 144], [1822, 144], [960, 861]],
    cup: [1141, 927],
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
const BY_DAY = 0.3; // how much a lamp still adds to a room full of daylight

// What the window throws into the room, by the look outside: the shadow of a
// passing tree, low sun between them, and the green of the northern lights.
const CAST = { day: null, gold: '#ffb468', night: '#38f0a0' };

// Loads a cabin's pictures (`picture` answers a decoded image for a name) and
// answers it ready to sit in. `on` holds which lamps are lit; it belongs to the
// view, so a dark cabin is followed by a dark one.
export async function loadCabin(id, picture, big, on) {
  const { glass, lamps, cup } = CABINS[id];
  const names = ['day', 'night', 'lit-wall', 'lit-table'];
  const art = Object.fromEntries(await Promise.all([
    ...names.map(async (n) => [n, await picture(`cabin-${id}-${n}${big ? '-4k' : ''}`)]),
    (async () => ['near', await picture(`cabin-${id}-near`)])(),
  ]));
  const layer = (kind, w, h) => {
    const c = document.createElement('canvas');
    c.className = `trainwin__cabin trainwin__cabin--${kind}`;
    c.width = w; c.height = h;
    return { c, ctx: c.getContext('2d'), kind, stale: true };
  };
  const plate = (kind) => layer(kind, big ? 3840 : W, big ? 2161 : H);
  const day = plate('day'), night = plate('night');
  const halves = [layer('left', W / 2, H), layer('right', W / 2, H)];
  const level = { wall: +on.wall, table: +on.table };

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
    // Their black covers the glass too: cut it out again.
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(art[p.kind], ...all);
  }

  // Steam: a wisp, three times over, each rising and fading in its turn (main.css).
  const steam = document.createElement('div');
  steam.className = 'trainwin__steam';
  steam.append(...[0, 1, 2].map(() => Object.assign(new Image(), { src: 'assets/train/steam.webp', alt: '' })));
  steam.style.left = `${cup[0] / W * 100}%`; steam.style.top = `${cup[1] / H * 100}%`;
  const seen = () => { steam.style.opacity = String(0.2 + 0.5 * level.table); }; // by the lamp beside it
  seen();

  let cast;
  function throwing(look) {
    if (look === cast) return;
    cast = look;
    halves.forEach(({ ctx }, i) => {
      const all = [-i * W / 2, 0, W, H];
      ctx.globalCompositeOperation = 'copy';
      if (!CAST[look]) { ctx.drawImage(art.near, ...all); return; } // black, as strong as the window's light is there
      ctx.drawImage(art.day, ...all); // the room itself, seen by that light
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = CAST[look];
      ctx.fillRect(0, 0, W / 2, H);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(art.near, ...all);
    });
  }

  return {
    id, glass, plates: [day.c, night.c, ...halves.map((h) => h.c)],
    steam,
    // Where a finger finds each lamp, as fractions of the plate.
    switches: lamps.map(([x, y], i) => ({ lamp: SWITCHES[i], x: x / W, y: y / H })),
    // How far the night plate shows. Each is a picture the size of the screen
    // for the browser to lay over every frame, on the same GPU as the view:
    // never one that cannot be seen.
    dim(dark) {
      night.c.style.opacity = String(dark);
      night.c.style.visibility = dark === 0 ? 'hidden' : '';
      day.c.style.visibility = dark === 1 ? 'hidden' : '';
      paint(day); paint(night);
    },
    // What the window throws in, left and right: `look` is day, gold or night,
    // the rest how strongly, 0 to 1. Nothing is drawn, only faded.
    outside(look, sides) {
      throwing(look);
      halves.forEach(({ c }, i) => {
        const v = Math.round(sides[i] * 250) / 250;
        c.style.opacity = String(v);
        c.style.visibility = v === 0 ? 'hidden' : '';
      });
    },
    // Moves the lamps toward their switches; Infinity goes all the way.
    step(dt) {
      let moved = false;
      for (const lamp of ['wall', 'table']) {
        const to = +on[lamp], from = level[lamp];
        if (to === from) continue;
        level[lamp] = to > from ? Math.min(to, from + dt / FADE_S) : Math.max(to, from - dt / FADE_S);
        moved = true;
      }
      if (moved) { day.stale = night.stale = true; seen(); }
      paint(day); paint(night);
    },
  };
}
