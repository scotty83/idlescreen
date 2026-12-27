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
// A few more pictures round the window carry what moves outside into the room
// (`outside`): only how strongly they show ever changes.

const W = 1920, H = 1081; // what the numbers below are measured in: the plate

// `glass` is the window within the plate (left, top, right, bottom as
// fractions), printed by build-cabins.py when the art was cut, and `lamps` the
// middle of the left wall light, the right one and the table lamp. `cup` is the brim of the hot drink.
export const CABINS = {
  oak: { // rendered rather than painted: light oak, grey wool, a walnut table (build-oak.py)
    glass: [0.12708, 0.14206, 0.87292, 0.7367],
    lamps: [[61, 378], [1859, 378], [880, 820]],
    cup: [1068, 870],
  },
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
const BY_DAY = 0.4; // how much a lamp still adds to a room full of daylight

// What the window throws into the room, by the look outside: the shadow of a
// passing tree, low sun between them, and the green of the northern lights.
const SIDE = 1200; // how wide each side's share is: they overlap, and hand over to one another across the middle
const CAST = { day: null, gold: '#ffb468', night: '#6fe8b4' };

// Moonlight comes in over the sill and lies on the table and the seat on the
// right, until a tree stands before the moon. Its picture is held as columns,
// each fading into the next, so that a shadow can cross it.
const MOON_BOX = [540, 850, 1380, 231]; // left, top, width, height: build-moon.py cuts it so
export const MOON_COLUMNS = 7;

// Loads a cabin's pictures (`picture` answers a decoded image for a name) and
// answers it ready to sit in. `on` holds which lamps are lit; it belongs to the
// view, so a dark cabin is followed by a dark one.
export async function loadCabin(id, picture, big, on) {
  const { glass, lamps, cup } = CABINS[id];
  const names = ['day', 'night', 'lit-wall', 'lit-table'];
  const art = Object.fromEntries(await Promise.all([
    ...names.map(async (n) => [n, await picture(`cabin-${id}-${n}${big ? '-4k' : ''}`)]),
    ...['near', 'moon'].map(async (n) => [n, await picture(`cabin-${id}-${n}`)]),
  ]));
  const layer = (kind, w, h) => {
    const c = document.createElement('canvas');
    c.className = `trainwin__cabin trainwin__cabin--${kind}`;
    c.width = w; c.height = h;
    return { c, ctx: c.getContext('2d'), kind, stale: true };
  };
  const plate = (kind) => layer(kind, big ? 3840 : W, big ? 2161 : H);
  const day = plate('day'), night = plate('night');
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
      return { ...p, side, left, top };
    });
  });
  const step = MOON_BOX[2] / (MOON_COLUMNS - 1);
  const beams = Array.from({ length: MOON_COLUMNS }, (_, i) => {
    const [x, y, w, h] = MOON_BOX, left = Math.max(0, Math.round((i - 1) * step)), right = Math.min(w, Math.round((i + 1) * step));
    const p = layer('moon', right - left, h);
    p.c.style.cssText = `left:${(x + left) / W * 100}%;top:${y / H * 100}%;width:${(right - left) / W * 100}%;height:${h / H * 100}%`;
    return { ...p, left, mid: i * step - left };
  });
  // Only once there is a moon to see it by.
  function moonrise(p) {
    if (!p.stale) return;
    p.stale = false;
    const { ctx, c, left, mid } = p, ramp = ctx.createLinearGradient(mid - step, 0, mid + step, 0);
    ctx.drawImage(art.moon, -left, 0, MOON_BOX[2], MOON_BOX[3]);
    // Laid over one another they come to a little less than their sum: more where two share.
    [0, 0.55, 1, 0.55, 0].forEach((a, i) => ramp.addColorStop(i / 4, `rgba(0,0,0,${a})`));
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = ramp;
    ctx.fillRect(0, 0, c.width, c.height);
  }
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
    // Their black covers the glass too: cut it out again, the same whether or
    // not a lamp is on.
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(...all);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(art[p.kind], ...all);
  }

  // Steam: a wisp, three times over, each rising and fading in its turn (main.css).
  const steam = document.createElement('div');
  steam.className = 'trainwin__steam';
  steam.append(...[0, 1, 2].map(() => Object.assign(new Image(), { src: 'assets/train/steam.webp', alt: '' })));
  steam.style.left = `${cup[0] / W * 100}%`; steam.style.top = `${cup[1] / H * 100}%`;
  let dusk = 0; // seen by daylight, or by the lamp beside it
  const seen = () => { steam.style.opacity = String(0.05 + 0.5 * (1 - dusk) + 0.65 * level.table * dusk); };
  seen();

  let cast;
  function throwing(look) {
    if (look === cast) return;
    cast = look;
    pieces.forEach(({ c, ctx, side, left, top }) => {
      const all = [-left, -top, W, H];
      ctx.globalCompositeOperation = 'copy';
      if (CAST[look]) {
        // The room itself as that light shows it: brighter than it is, or a
        // light laid over the picture would darken it.
        ctx.drawImage(art.day, ...all);
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(art.day, ...all);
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
  }

  return {
    id, glass, plates: [day.c, night.c, ...[...pieces, ...beams].map((p) => p.c)],
    steam,
    // Where a finger finds each lamp, as fractions of the plate.
    switches: lamps.map(([x, y], i) => ({ lamp: SWITCHES[i], x: x / W, y: y / H })),
    // How far the night plate shows. Each is a picture the size of the screen
    // for the browser to lay over every frame, on the same GPU as the view:
    // never one that cannot be seen.
    dim(dark) {
      dusk = dark; seen();
      night.c.style.opacity = String(dark);
      night.c.style.visibility = dark === 0 ? 'hidden' : '';
      // Both shade the edge of the glass, so the day's goes gently at the last
      // rather than all at once.
      day.c.style.opacity = String(Math.min(1, (1 - dark) / 0.1));
      day.c.style.visibility = dark === 1 ? 'hidden' : '';
      paint(day); paint(night);
    },
    // What the window throws in, left and right: `look` is day, gold or night,
    // the rest how strongly, 0 to 1, and `moon` the same for each column of
    // moonlight. Nothing is drawn, only faded.
    outside(look, sides, moon) {
      throwing(look);
      const show = ({ c }, much) => {
        const v = Math.round(much * 1000) / 1000;
        c.style.opacity = String(v);
        c.style.visibility = v === 0 ? 'hidden' : 'visible'; // main.css has them hidden
      };
      pieces.forEach((p) => show(p, sides[p.side]));
      beams.forEach((p, i) => { if (moon[i] > 0) moonrise(p); show(p, moon[i]); });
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
