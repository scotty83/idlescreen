// The cabins one can sit in, and their lamps. A cabin is still pictures laid
// over the view with the glass cut out of them. It is held as two plates, one
// for day and one for night, that the engine crossfades as the light goes.
//
// By day a lamp switched off lays a patch of the unlit cabin over the plate; at
// night the plate is the dark cabin and each lamp adds its own light to it. The
// plates are only redrawn while a lamp is on its way on or off, so a lamp costs
// nothing the rest of the time.

const W = 1920, H = 1081; // what the numbers below are measured in: the plate

// `glass` is the window within the plate (left, top, right, bottom as
// fractions), `boxes` where each lamp group's pictures sit, `lamps` the middle
// of the left wall light, the right one and the table lamp. All of it printed
// by build-cabins.py when the art was cut.
export const CABINS = {
  birch: { // Scandinavian: pale birch and blue grey wool
    glass: [0.10078, 0.06802, 0.89583, 0.73022],
    boxes: { table: [0, 299, 1920, 1080], wall: [0, 0, 1920, 803] },
    lamps: [[73, 161], [1847, 161], [952, 874]],
  },
  dining: { // the dining car: cream panels, linen, cognac leather
    glass: [0.11224, 0.06617, 0.88828, 0.6807],
    boxes: { table: [0, 246, 1920, 1080], wall: [0, 0, 1920, 803] },
    lamps: [[76, 161], [1848, 161], [960, 821]],
  },
  heritage: { // the grand express: mahogany, brass, green velvet
    glass: [0.11745, 0.11384, 0.88047, 0.7168],
    boxes: { table: [0, 287, 1920, 1080], wall: [0, 0, 1920, 786] },
    lamps: [[100, 144], [1822, 144], [960, 861]],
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

// Loads a cabin's pictures (`picture` answers a decoded image for a name) and
// answers it ready to sit in. `on` holds which lamps are lit; it belongs to the
// view, so a dark cabin is followed by a dark one.
export async function loadCabin(id, picture, big, on) {
  const { glass, boxes, lamps } = CABINS[id];
  const names = ['day', 'night', 'lit-wall', 'lit-table', 'off-wall', 'off-table'];
  const art = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await picture(`cabin-${id}-${n}${big ? '-4k' : ''}`)])));
  const plate = (kind) => {
    const c = document.createElement('canvas');
    c.className = `trainwin__cabin${kind === 'night' ? ' trainwin__cabin--night' : ''}`;
    c.width = big ? 3840 : W; c.height = big ? 2161 : H;
    return { c, ctx: c.getContext('2d'), kind, stale: true };
  };
  const day = plate('day'), night = plate('night'), k = day.c.width / W;
  const level = { wall: +on.wall, table: +on.table };

  function paint(p) {
    if (!p.stale || p.c.style.visibility === 'hidden') return;
    p.stale = false;
    const { ctx } = p, dark = p.kind === 'night';
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(art[p.kind], 0, 0, p.c.width, p.c.height);
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-atop';
    for (const lamp of ['wall', 'table']) {
      const a = dark ? level[lamp] : 1 - level[lamp], [x0, y0, x1, y1] = boxes[lamp];
      if (a <= 0) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(art[`${dark ? 'lit' : 'off'}-${lamp}`], x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k);
    }
  }

  return {
    id, glass, plates: [day.c, night.c],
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
    // Moves the lamps toward their switches; Infinity goes all the way.
    step(dt) {
      let moved = false;
      for (const lamp of ['wall', 'table']) {
        const to = +on[lamp], from = level[lamp];
        if (to === from) continue;
        level[lamp] = to > from ? Math.min(to, from + dt / FADE_S) : Math.max(to, from - dt / FADE_S);
        moved = true;
      }
      if (moved) day.stale = night.stale = true;
      paint(day); paint(night);
    },
  };
}
