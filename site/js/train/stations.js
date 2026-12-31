// Two small timber stations on the Norway line, built once as still meshes.
// Metres: x runs along the line, y is up from the ground, z runs away from
// the train. The ground is level as far back as z = 0 and then falls gently,
// so every footing is sunk well below it.
//
// At the distance these are seen a metre is about 34 pixels. Nothing is
// narrower than 6 cm, and layers on the same wall are kept 2 cm or more apart.
//
// The eye stays in front, about 5.6 m up. Faces that look away from it (the
// backs of things, tops well above it, undersides well below) are left out.
import { roofGrid, hutSnow } from './lineside.js';

const TAU = Math.PI * 2;
const DECK = 0.55, FOOT = -1.4;
const HIGH = 7, LOW = 4.4; // clear of the eye, whatever the cabin or the grade
const SNOW = 0xe4eaf0, IRON = 0x2c3133, STONE = 0x77766f, OAK = 0x75583f;
const LAMP = 1, WINDOW = 0.6, POOL = 0.14;

// Keep the warm pools in the carriage aligned with the fixtures outside.
// The swan necks at Vikstrand reach 78 cm along the line.
const POSTS = [[-11.3, -18.3, 12.6, 16.9], [-11.9, -17.8, 10.6, 17.6]];
const CANOPY = [[-4.8, 0, 4.8], [-2.05, 2.2, 6.4]];
export const PLATFORM_LIGHTS = POSTS.map((row, i) => [...row.map(x => i ? x : x + 0.78), ...CANOPY[i]]);

const PAINTS = [
  // Oxide red under slate, with cream joinery
  { wall: 0x8a3b30, trim: 0xe3dac5, door: 0x38564c, roof: 0x474d51, brick: 0x80523f,
    deck: 0x8d8579, iron: 0x2f3f3a, curtain: 0xd9cbb0 },
  // Ochre under old clay tiles, with white joinery and green doors
  { wall: 0xc49a55, trim: 0xe9e5da, door: 0x3f5b46, roof: 0x7a4d3f, brick: 0x8a6a55,
    deck: 0x98938a, iron: 0x33463b, curtain: 0xc9b9a6 },
];

const tint = (c, k) => [16, 8, 0].reduce((sum, s) =>
  sum | Math.min(255, Math.round(((c >> s) & 255) * k)) << s, 0);

function kit(mesh, winter, paint) {
  const { trim, iron } = paint;
  const deck = winter ? 0xb7bec4 : paint.deck;

  function block(x0, x1, y0, y1, z0, z1, color, glow = 0) {
    mesh.face([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], color, glow);
    for (const x of [x0, x1]) mesh.face([[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]], color, glow);
    if (y1 < HIGH) mesh.face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], color, glow);
    if (y0 > LOW) mesh.face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], color, glow);
  }

  // The top and four sides between two outlines whose edges are parallel.
  function hull(low, high, color, open) {
    mesh.face(high, color);
    low.forEach((p, i) => {
      const j = (i + 1) % low.length;
      if (i !== open) mesh.face([p, low[j], high[j], high[i]], color);
    });
  }

  // Snow lying on a flat top, softened at its edges.
  function cap(x0, x1, z0, z1, y, h = 0.12) {
    if (!winter) return;
    const e = Math.min(h * 0.6, (x1 - x0) / 4, (z1 - z0) / 4);
    hull([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]],
      [[x0 + e, y + h, z0 + e], [x1 - e, y + h, z0 + e], [x1 - e, y + h, z1 - e], [x0 + e, y + h, z1 - e]], SNOW, 2);
  }

  // Rings of [height, radius] around an upright axis; the last one is closed.
  function turned(x, z, rings, color, { n = 8, glow = 0, deep = 1, turn = 0.5 } = {}) {
    const ring = ([y, r]) => Array.from({ length: n }, (_, i) => {
      const a = (i + turn) / n * TAU;
      return [x + r * Math.cos(a), y, z + r * Math.sin(a) * deep];
    });
    for (let k = 1; k < rings.length; k++) {
      const a = ring(rings[k - 1]), b = ring(rings[k]);
      const point = rings[k][1] === 0;
      const rise = rings[k][0] - rings[k - 1][0], shrink = rings[k - 1][1] - rings[k][1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, way = (i + 0.5 + turn) / n * TAU;
        if (rise * (Math.abs(Math.cos(way)) - Math.sin(way)) + 0.3 * shrink < 0) continue;
        mesh.face(point ? [a[i], a[j], b[i]] : [a[i], a[j], b[j], b[i]], color, glow);
      }
    }
    const last = rings[rings.length - 1];
    if (last[1] > 0) mesh.face(ring(last), color, glow);
  }

  const drift = (x, z, r, deep, h, y = DECK) => winter &&
    turned(x, z, [[y - 0.05, r], [y + h * 0.65, r * 0.72], [y + h, r * 0.34]], SNOW, { n: 9, deep });

  // Light falling on the platform: three soft steps in its own colour.
  function pool(x, z, r, deep = 0.55) {
    [[1, 0.35], [0.7, 0.65], [0.4, 1]].forEach(([size, k], step) => {
      const y = DECK + 0.02 + step * 0.02;
      mesh.face(Array.from({ length: 14 }, (_, i) => {
        const a = i / 14 * TAU;
        return [x + r * size * Math.cos(a), y, z + r * size * deep * Math.sin(a)];
      }), deck, POOL * k);
    });
  }

  // Joinery on one wall. u runs along it and r stands out from it. The front
  // faces the train (side 0); the ends face along the line (side -1 or 1).
  function wall(at, side = 0) {
    const point = (u, y, r) => side ? [at + side * r, y, u] : [u, y, at - r];
    const shape = (points, r, color, glow = 0) => mesh.face(points.map(([u, y]) => point(u, y, r)), color, glow);
    const flat = (u0, u1, y0, y1, r, color, glow) => shape([[u0, y0], [u1, y0], [u1, y1], [u0, y1]], r, color, glow);
    function board(u0, u1, y0, y1, r, color, glow) {
      if (side) block(Math.min(at, at + side * r), Math.max(at, at + side * r), y0, y1, u0, u1, color, glow);
      else block(u0, u1, y0, y1, at - r, at, color, glow);
    }
    function snowOn(u0, u1, y, r, h = 0.08) {
      if (side) cap(Math.min(at, at + side * r), Math.max(at, at + side * r), u0, u1, y, h);
      else cap(u0, u1, at - r, at, y, h);
    }
    const disc = (u, y, radius, r, color, glow, n = 16) => shape(Array.from({ length: n }, (_, i) =>
      [u + radius * Math.cos(i / n * TAU), y + radius * Math.sin(i / n * TAU)]), r, color, glow);

    // A room seen through glass: the lit wall above, furniture in shade below.
    function glass(u0, u1, y0, y1, room) {
      const w = u1 - u0, h = y1 - y0;
      if (room < 0) { // nobody in: a dark room holding a little of the sky
        flat(u0, u1, y0, y0 + h * 0.55, 0.07, 0x353e43);
        flat(u0, u1, y0 + h * 0.55, y1, 0.07, 0x4a565d);
        for (const [a, b] of [[u0, u0 + w * 0.17], [u1 - w * 0.17, u1]]) flat(a, b, y0, y1, 0.095, 0x7f7c74);
        return;
      }
      flat(u0, u1, y0, y0 + h * 0.36, 0.07, 0x5c5145, WINDOW * 0.62);
      flat(u0, u1, y0 + h * 0.36, y1, 0.07, 0x857a68, WINDOW);
      if (room !== 2) for (const [a, b] of [[u0, u0 + w * 0.15], [u1 - w * 0.15, u1]]) {
        flat(a, b, y0, y1, 0.11, paint.curtain, WINDOW * 0.7);
      }
      if (room === 0) { // a plant on the sill
        const u = u0 + w * 0.3;
        flat(u - 0.08, u + 0.08, y0, y0 + 0.15, 0.09, 0x7c4c38, 0.12);
        shape([[u - 0.07, y0 + 0.15], [u + 0.07, y0 + 0.15], [u + 0.17, y0 + 0.36], [u, y0 + 0.5], [u - 0.16, y0 + 0.34]], 0.09, 0x3f4d38, 0.1);
      } else if (room === 1) { // a hanging lamp
        const u = u0 + w * 0.68, y = y1 - h * 0.3;
        shape([[u - 0.16, y - 0.08], [u + 0.16, y - 0.08], [u + 0.08, y + 0.08], [u - 0.08, y + 0.08]], 0.09, 0xd8c8a4, 0.95);
      } else { // the office: shelves against the far wall
        flat(u0 + w * 0.08, u0 + w * 0.42, y0 + h * 0.4, y0 + h * 0.75, 0.095, 0x5a4636, 0.26);
        flat(u1 - w * 0.36, u1 - w * 0.12, y0, y0 + h * 0.42, 0.095, 0x4c3c30, 0.16);
      }
    }

    function window(u, y, w, h, room = 0, bars = true) {
      const a = u - w / 2, b = u + w / 2, top = y + h;
      glass(a, b, y, top, room);
      if (bars) {
        flat(u - 0.04, u + 0.04, y, top, 0.13, trim);
        flat(a, b, y + h * 0.64, y + h * 0.64 + 0.07, 0.15, trim);
      }
      board(a - 0.13, a, y, top, 0.17, trim);
      board(b, b + 0.13, y, top, 0.17, trim);
      board(a - 0.13, b + 0.13, top, top + 0.15, 0.17, trim);
      board(a - 0.2, b + 0.2, top + 0.15, top + 0.23, 0.24, trim);
      board(a - 0.19, b + 0.19, y - 0.11, y, 0.24, trim);
      snowOn(a - 0.17, b + 0.17, y, 0.23, 0.07);
    }

    function door(u, y, w, h, lit = true) {
      const a = u - w / 2, b = u + w / 2, leaves = w > 1.2 ? 2 : 1, wide = w / leaves;
      flat(a, b, y, y + h, 0.07, paint.door);
      for (let i = 0; i < leaves; i++) {
        const l = a + i * wide + 0.12, r = a + (i + 1) * wide - 0.12;
        flat(l, r, y + 0.18, y + h * 0.4, 0.095, tint(paint.door, 1.22));
        flat(l, r, y + h * 0.48, y + h - 0.16, 0.095, lit ? 0x857a68 : 0x3d474b, lit ? WINDOW : 0);
      }
      if (leaves > 1) flat(u - 0.035, u + 0.035, y, y + h, 0.12, tint(paint.door, 0.7));
      flat(a, b, y + h + 0.1, y + h + 0.42, 0.07, lit ? 0x857a68 : 0x3d474b, lit ? WINDOW : 0);
      board(a, b, y + h, y + h + 0.1, 0.15, trim);
      for (const [l, r] of [[a - 0.15, a], [b, b + 0.15]]) board(l, r, y, y + h + 0.42, 0.17, trim);
      board(a - 0.15, b + 0.15, y + h + 0.42, y + h + 0.58, 0.19, trim);
    }

    // A sliding goods door hung from a rail.
    function goods(u, y, w, h, color) {
      const a = u - w / 2, b = u + w / 2;
      board(a, b, y, y + h, 0.09, color);
      const lines = [[a, a + 0.14, y, y + h], [b - 0.14, b, y, y + h], [a + 0.14, b - 0.14, y, y + 0.15],
        [a + 0.14, b - 0.14, y + h / 2 - 0.07, y + h / 2 + 0.07], [a + 0.14, b - 0.14, y + h - 0.15, y + h]];
      for (const line of lines) flat(...line, 0.115, tint(color, 1.35));
      for (const low of [y + 0.15, y + h / 2 + 0.07]) {
        const high = low + h / 2 - 0.22;
        shape([[a + 0.14, low], [a + 0.32, low], [b - 0.14, high], [b - 0.32, high]], 0.115, tint(color, 1.22));
      }
      board(a - 0.15, b + 0.75, y + h + 0.04, y + h + 0.14, 0.16, IRON);
    }

    function lantern(u, y) {
      board(u - 0.05, u + 0.05, y + 0.36, y + 0.44, 0.3, IRON);
      if (side) return;
      block(u - 0.1, u + 0.1, y, y + 0.28, at - 0.38, at - 0.18, 0xe8d2a0, LAMP);
      turned(u, at - 0.28, [[y + 0.28, 0.21], [y + 0.42, 0.06]], IRON, { n: 4 });
      cap(u - 0.09, u + 0.09, at - 0.37, at - 0.19, y + 0.42, 0.06);
    }

    // Broad cover boards, up to a level top or a gable's slope.
    function battens(u0, u1, y0, top, color, gap = 0.55) {
      const n = Math.max(2, Math.round((u1 - u0) / gap));
      const height = typeof top === 'function' ? top : () => top;
      for (let i = 1; i < n; i++) {
        const u = u0 + (u1 - u0) * i / n, l = u - 0.045, r = u + 0.045;
        shape([[l, y0], [r, y0], [r, height(r) - 0.03], [l, height(l) - 0.03]], 0.035, tint(color, 0.88));
      }
    }
    return { flat, shape, board, disc, window, door, goods, lantern, battens, snowOn };
  }

  // A pitched building. Its ridge runs along x, or along z with a gable to
  // the train. Each wall reaches just into the underside of the roof.
  function house({ along, from, to, mid, half, base, eave, ridge, color, warm = 0 }) {
    const p = (a, c, y) => along === 'x' ? [a, y, c] : [c, y, a];
    const top = eave + 0.03, peak = ridge + 0.03;
    const front = (a, b) => {
      const cut = warm || base;
      if (warm) mesh.face([p(...a, base), p(...b, base), p(...b, warm), p(...a, warm)], color, 0.07);
      return cut;
    };
    if (along === 'x') {
      const cut = front([from, mid - half], [to, mid - half]);
      mesh.face([p(from, mid - half, cut), p(to, mid - half, cut), p(to, mid - half, top), p(from, mid - half, top)], color);
    } else for (const s of [-1, 1]) {
      mesh.face([p(from, mid + s * half, base), p(to, mid + s * half, base), p(to, mid + s * half, top), p(from, mid + s * half, top)], color);
    }
    for (const a of [from, to]) {
      if (along === 'z' && a !== from) continue;
      const cut = along === 'z' && a === from ? front([a, mid - half], [a, mid + half]) : base;
      mesh.face([p(a, mid - half, cut), p(a, mid + half, cut), p(a, mid + half, top), p(a, mid, peak), p(a, mid - half, top)], color);
    }
  }

  // Two slopes with painted edges, laid in courses, and snow on top.
  function roof({ along, from, to, mid, half, eave, ridge, over = 0.5, ends = [0.55, 0.55], tiles = paint.roof, edge = trim, thick = 0.18, shut = false, depth = 0.22, woodshed = false }) {
    const p = (a, c, y) => along === 'x' ? [a, y, c] : [c, y, a];
    const pitch = (ridge - eave) / half, wide = half + over;
    const a0 = from - ends[0], a1 = to + ends[1];
    for (const s of [-1, 1]) {
      const at = (a, d, lift = 0) => p(a, mid + s * d, ridge - pitch * d + lift);
      if (along !== 'x' || s < 0) {
        mesh.face([at(a0, 0, thick), at(a1, 0, thick), at(a1, wide, thick), at(a0, wide, thick)], tiles, 0,
          winter ? undefined : roofGrid(a1 - a0, Math.hypot(wide, wide * pitch)));
      }
      mesh.face([at(a0, 0), at(a1, 0), at(a1, wide), at(a0, wide)], tint(edge, 0.6));
      mesh.face([at(a0, wide), at(a1, wide), at(a1, wide, thick), at(a0, wide, thick)], edge);
      for (const a of shut ? [a0] : [a0, a1]) mesh.face([at(a, 0), at(a, wide), at(a, wide, thick), at(a, 0, thick)], edge);
      if (winter && woodshed) {
        hutSnow(mesh, a0, a1, ridge + thick, mid, wide, pitch, s);
      } else if (winter) {
        const end = shut ? a1 : a1 - 0.06, far = shut ? a1 : a1 - 0.2, h = thick + depth;
        hull([at(a0 + 0.06, 0, thick), at(end, 0, thick), at(end, wide - 0.05, thick), at(a0 + 0.06, wide - 0.05, thick)],
          [at(a0 + 0.2, 0, h), at(far, 0, h), at(far, wide - 0.2, h), at(a0 + 0.2, wide - 0.2, h)], SNOW, 0);
      }
    }
    if (!winter) {
      const y = ridge + thick, end = shut ? a1 : a1 + 0.02;
      if (along === 'x') block(a0 - 0.02, end, y - 0.1, y + 0.08, mid - 0.13, mid + 0.13, tint(tiles, 0.8));
      else block(mid - 0.13, mid + 0.13, y - 0.1, y + 0.08, a0 - 0.02, end, tint(tiles, 0.8));
    }
  }

  // The open timber frame and spike in the peak of a gable.
  function peak({ along, mid, half, eave, ridge }, a, drop = 1.05, spike = 0.65) {
    const p = (c, y) => along === 'x' ? [a, y, c] : [c, y, a];
    const pitch = (ridge - eave) / half, reach = drop / pitch;
    mesh.beam(p(mid, ridge - drop - 0.22), p(mid, ridge + spike), 0.13, trim);
    mesh.beam(p(mid - reach + 0.05, ridge - drop), p(mid + reach - 0.05, ridge - drop), 0.11, trim);
    for (const s of [-1, 1]) mesh.beam(p(mid, ridge - drop + 0.05), p(mid + s * reach * 0.52, ridge - drop * 0.52 - 0.04), 0.09, trim);
  }

  function chimney(x, z, base, top) {
    block(x - 0.36, x + 0.36, base, top, z - 0.3, z + 0.3, paint.brick);
    block(x - 0.45, x + 0.45, top, top + 0.16, z - 0.39, z + 0.39, tint(paint.brick, 0.82));
    for (const dx of [-0.17, 0.17]) turned(x + dx, z, [[top + 0.16, 0.13], [top + 0.46, 0.1]], 0x6b4a3d, { n: 6 });
    if (winter) for (const s of [-1, 1]) cap(x + (s < 0 ? -0.44 : 0.31), x + (s < 0 ? -0.31 : 0.44), z - 0.38, z + 0.38, top + 0.16, 0.1);
  }

  // The platform roof: posts, braces, a cut valance and lamps underneath.
  function canopy({ from, to, back, front, high, low, posts, lamps, tooth = 0.4 }) {
    const at = (x, k, lift = 0) => [x, high + (low - high) * k + lift, back + (front - back) * k];
    const deep = back - front, thick = 0.16;
    for (let i = 0; i < 4; i++) {
      mesh.face([at(from, i / 4, thick), at(to, i / 4, thick), at(to, (i + 1) / 4, thick), at(from, (i + 1) / 4, thick)], tint(paint.roof, i % 2 ? 0.97 : 1.04));
    }
    mesh.face([at(from, 0), at(to, 0), at(to, 1), at(from, 1)], tint(trim, 0.72), 0.16);
    mesh.face([at(from, 1, -0.05), at(to, 1, -0.05), at(to, 1, thick), at(from, 1, thick)], trim);
    for (const x of [from, to]) mesh.face([at(x, 0), at(x, 1), at(x, 1, thick), at(x, 0, thick)], trim);
    if (winter) {
      const e = 0.05 / deep, f = 0.2 / deep;
      hull([at(from + 0.05, 0, thick), at(to - 0.05, 0, thick), at(to - 0.05, 1 - e, thick), at(from + 0.05, 1 - e, thick)],
        [at(from + 0.2, 0, 0.36), at(to - 0.2, 0, 0.36), at(to - 0.2, 1 - f, 0.36), at(from + 0.2, 1 - f, 0.36)], SNOW, 0);
    }
    const n = Math.round((to - from) / tooth);
    for (let i = 0; i < n; i++) {
      const l = from + (to - from) * i / n, r = from + (to - from) * (i + 1) / n, y = low - 0.05;
      mesh.face([[l, y, front], [r, y, front], [r - tooth * 0.3, y - 0.17, front], [l + tooth * 0.3, y - 0.17, front]], trim);
    }
    const z = front + 0.32, head = low + (high - low) * 0.32 / deep;
    block(from + 0.1, to - 0.1, head - 0.22, head - 0.02, z - 0.08, z + 0.08, tint(trim, 0.93));
    posts.forEach((x, i) => {
      block(x - 0.09, x + 0.09, DECK, head - 0.22, z - 0.1, z + 0.1, trim);
      block(x - 0.15, x + 0.15, DECK, DECK + 0.3, z - 0.16, z + 0.16, paint.door);
      for (const s of [-1, 1]) {
        if ((s < 0 && i === 0 && x - 0.7 < from) || (s > 0 && i === posts.length - 1 && x + 0.7 > to)) continue;
        mesh.beam([x + s * 0.06, head - 0.88, z], [x + s * 0.62, head - 0.26, z], 0.1, trim);
      }
      mesh.beam([x, head - 0.8, z + 0.08], [x, head - 0.06, z + 0.78], 0.09, trim);
    });
    const middle = (front + back) / 2 - 0.1, roofAt = (low + high) / 2;
    for (const x of lamps) {
      block(x - 0.035, x + 0.035, roofAt - 0.3, roofAt, middle - 0.035, middle + 0.035, iron);
      turned(x, middle, [[roofAt - 0.46, 0.27], [roofAt - 0.28, 0.09]], iron);
      block(x - 0.12, x + 0.12, roofAt - 0.58, roofAt - 0.44, middle - 0.12, middle + 0.12, 0xead7aa, LAMP);
      pool(x, middle, 1.55, 0.68);
    }
  }

  // The timber platform, its rough granite face and a ramp at either end.
  function platform(from, to, front, back) {
    block(from, to, FOOT, DECK, front, back, deck);
    block(from, to, DECK - 0.2, DECK + 0.035, front - 0.08, front + 0.42, winter ? 0xc9d0d6 : 0xa9a69c);
    const stones = Math.round((to - from) / 1.15), w = (to - from) / stones;
    for (let i = 0; i < stones; i++) {
      const x = from + i * w, k = 0.86 + 0.24 * ((i * 7 + 3) % 5) / 4;
      mesh.face([[x, FOOT, front - 0.03], [x + w, FOOT, front - 0.03], [x + w, DECK - 0.2, front - 0.03], [x, DECK - 0.2, front - 0.03]], tint(STONE, k));
    }
    for (const s of [-1, 1]) {
      const x = s < 0 ? from : to, end = x + s * 2.1, a = front + 0.03, b = back - 0.03;
      mesh.face([[x, DECK, a], [end, -0.2, a], [end, -0.2, b], [x, DECK, b]], tint(deck, 0.94));
      for (const z of [a, b]) mesh.face([[x, DECK, z], [end, -0.2, z], [x, -0.6, z]], STONE);
    }
  }

  function bench(x, z, w = 1.9) {
    const y = DECK, wood = tint(paint.door, 1.15);
    for (const dx of [-w / 2 + 0.2, w / 2 - 0.2]) {
      block(x + dx - 0.05, x + dx + 0.05, y, y + 0.42, z - 0.22, z + 0.22, IRON);
      block(x + dx - 0.05, x + dx + 0.05, y + 0.42, y + 0.98, z + 0.2, z + 0.28, IRON);
    }
    block(x - w / 2, x + w / 2, y + 0.42, y + 0.49, z - 0.28, z + 0.18, wood);
    for (const dy of [0.6, 0.82]) block(x - w / 2, x + w / 2, y + dy, y + dy + 0.15, z + 0.12, z + 0.2, wood);
    cap(x - w / 2 + 0.05, x + w / 2 - 0.05, z - 0.27, z + 0.1, y + 0.49, 0.08);
  }

  // A lamp on its own post: a swan neck, or an old square lantern.
  function lamp(x, z, square = false) {
    const y = DECK;
    turned(x, z, [[y, 0.2], [y + 0.35, 0.15], [y + 0.5, 0.085]], iron);
    if (square) {
      block(x - 0.065, x + 0.065, y + 0.45, y + 3.1, z - 0.065, z + 0.065, iron);
      block(x - 0.3, x + 0.3, y + 2.62, y + 2.7, z - 0.04, z + 0.04, iron);
      block(x - 0.17, x + 0.17, y + 3.1, y + 3.18, z - 0.17, z + 0.17, iron);
      block(x - 0.14, x + 0.14, y + 3.18, y + 3.6, z - 0.14, z + 0.14, 0xead7aa, LAMP);
      for (const dx of [-0.16, 0.16]) for (const dz of [-0.16, 0.16]) {
        block(x + dx - 0.03, x + dx + 0.03, y + 3.18, y + 3.6, z + dz - 0.03, z + dz + 0.03, iron);
      }
      turned(x, z, [[y + 3.6, 0.36], [y + 3.85, 0.1], [y + 4, 0.05]], iron, { n: 4 });
      if (winter) turned(x, z, [[y + 3.64, 0.33], [y + 3.78, 0.29], [y + 3.95, 0.09]], SNOW, { n: 4 });
      pool(x, z, 1.7, 0.5);
      return;
    }
    const top = y + 3.75;
    block(x - 0.065, x + 0.065, y + 0.45, top, z - 0.065, z + 0.065, iron);
    const neck = [[x, top - 0.05], [x + 0.14, top + 0.24], [x + 0.42, top + 0.34], [x + 0.7, top + 0.2], [x + 0.78, top - 0.05]];
    for (let i = 1; i < neck.length; i++) mesh.beam([...neck[i - 1], z], [...neck[i], z], 0.09, iron);
    mesh.beam([x, top - 0.55, z], [x + 0.38, top + 0.28, z], 0.07, iron);
    const h = x + 0.78;
    turned(h, z, [[top - 0.28, 0.36], [top - 0.12, 0.24], [top - 0.02, 0.09]], iron);
    if (winter) turned(h, z, [[top - 0.16, 0.3], [top - 0.02, 0.22], [top + 0.05, 0.1]], SNOW);
    turned(h, z, [[top - 0.42, 0.09], [top - 0.34, 0.14], [top - 0.26, 0.14]], 0xead7aa, { glow: LAMP });
    pool(h, z, 1.8, 0.5);
  }

  // The station's name, in a timber frame on two posts or two short struts.
  function sign(x, y, z, w, variant, foot) {
    const h = w / 5, a = x - w / 2 - 0.1, b = x + w / 2 + 0.1;
    mesh.sign(x, y, z - 0.09, w, h, variant);
    block(a + 0.06, b - 0.06, y - h / 2 - 0.05, y + h / 2 + 0.05, z - 0.06, z + 0.02, 0x27354a);
    block(a - 0.03, b + 0.03, y + h / 2 + 0.04, y + h / 2 + 0.13, z - 0.14, z + 0.1, trim);
    block(a - 0.03, b + 0.03, y - h / 2 - 0.13, y - h / 2 - 0.04, z - 0.12, z + 0.06, trim);
    for (const u of [a, b]) block(u - 0.08, u + 0.08, foot, y + h / 2 + 0.04, z - 0.1, z + 0.08, trim);
    cap(a - 0.02, b + 0.02, z - 0.13, z + 0.09, y + h / 2 + 0.13, 0.11);
  }

  function fence(from, to, z) {
    const n = Math.round((to - from) / 1.7);
    for (let i = 0; i <= n; i++) {
      const x = from + (to - from) * i / n;
      block(x - 0.07, x + 0.07, FOOT, 1.2, z - 0.07, z + 0.07, trim);
      cap(x - 0.08, x + 0.08, z - 0.08, z + 0.08, 1.2, 0.09);
    }
    for (const y of [0.5, 0.95]) block(from, to, y, y + 0.12, z + 0.08, z + 0.15, tint(trim, 0.95));
  }

  // Half a barrel: flowers in summer, a little spruce in winter.
  function tub(x, z, bloom) {
    const y = DECK;
    turned(x, z, [[y, 0.24], [y + 0.24, 0.31], [y + 0.44, 0.28]], OAK);
    if (winter) {
      turned(x, z, [[y + 0.44, 0.34], [y + 0.86, 0.12]], 0x34463b, { n: 7 });
      turned(x, z, [[y + 0.72, 0.27], [y + 1.12, 0.09]], 0x3a4c40, { n: 7 });
      turned(x, z, [[y + 1, 0.2], [y + 1.42, 0]], SNOW, { n: 7 });
      return;
    }
    turned(x, z, [[y + 0.42, 0.29], [y + 0.6, 0.37], [y + 0.78, 0.2]], 0x586b45);
    for (const [dx, dy, dz] of [[-0.24, 0.62, -0.2], [0.05, 0.7, -0.26], [0.26, 0.6, -0.16], [-0.08, 0.8, -0.06], [0.15, 0.79, 0.02]]) {
      mesh.box(x + dx, y + dy, z + dz, 0.14, 0.12, 0.14, bloom);
    }
  }

  function churn(x, z) {
    const y = DECK;
    turned(x, z, [[y, 0.17], [y + 0.45, 0.17], [y + 0.58, 0.1], [y + 0.66, 0.1], [y + 0.67, 0.13], [y + 0.74, 0.12]], 0x8f979a);
    if (winter) turned(x, z, [[y + 0.74, 0.11], [y + 0.8, 0.07]], SNOW, { n: 6 });
  }

  function trolley(x, z) {
    const y = DECK;
    block(x - 0.95, x + 0.95, y + 0.4, y + 0.5, z - 0.38, z + 0.38, OAK);
    block(x + 0.88, x + 0.96, y + 0.5, y + 1.2, z - 0.36, z + 0.36, tint(OAK, 0.8));
    const face = wall(z - 0.4);
    for (const dx of [-0.6, 0.6]) {
      face.disc(x + dx, y + 0.25, 0.25, 0, IRON, 0, 12);
      face.disc(x + dx, y + 0.25, 0.16, 0.03, 0x8a5a3e, 0, 10);
    }
    block(x - 0.8, x + 0.05, y + 0.5, y + 0.98, z - 0.28, z + 0.28, 0x5f4433);
    for (const dx of [-0.66, -0.18]) block(x + dx, x + dx + 0.08, y + 0.5, y + 1, z - 0.31, z + 0.3, 0xa1845c);
    block(x + 0.14, x + 0.76, y + 0.5, y + 0.84, z - 0.24, z + 0.24, 0x4b5b5c);
    block(x - 0.68, x - 0.12, y + 1, y + 1.24, z - 0.2, z + 0.22, 0x8a6b46);
    cap(x - 0.67, x - 0.13, z - 0.19, z + 0.21, y + 1.24, 0.08);
    cap(x + 0.15, x + 0.75, z - 0.23, z + 0.23, y + 0.84, 0.08);
  }

  function logs(x0, x1, z, rows) {
    const y = DECK, step = 0.27, n = Math.floor((x1 - x0) / step);
    block(x0, x1, y, y + rows * 0.24, z, z + 0.5, 0x4a392c);
    const face = wall(z);
    for (let k = 0; k < rows; k++) for (let i = 0; i < n - (k % 2); i++) {
      face.disc(x0 + step * (i + 0.5 + (k % 2) / 2), y + 0.12 + k * 0.24, 0.112, 0.03, tint(0xa98a63, 0.86 + ((i * 5 + k * 3) % 4) * 0.08), 0, 7);
    }
    cap(x0, x1, z, z + 0.5, y + rows * 0.24, 0.13);
  }

  function postbox(x, y, z) {
    block(x - 0.24, x + 0.24, y, y + 0.62, z - 0.26, z, 0x9b3a30);
    block(x - 0.27, x + 0.27, y + 0.62, y + 0.7, z - 0.3, z, 0x7e3029);
    wall(z - 0.26).flat(x - 0.15, x + 0.15, y + 0.42, y + 0.49, 0.025, 0x35201d);
    cap(x - 0.26, x + 0.26, z - 0.29, z, y + 0.7, 0.07);
  }

  return { block, cap, turned, drift, pool, wall, house, roof, peak, chimney, canopy, platform, bench, lamp, sign, fence, tub, churn, trolley, logs, postbox };
}

// A red station with a broad middle gable, a goods wing and a flagpole.
function gabled(mesh, k, paint, winter) {
  const { wall: red, trim } = paint;
  k.platform(-19.6, 19.6, -5.4, 0.2);

  const main = { along: 'x', from: -6, to: 6, mid: 1.9, half: 2.7, base: FOOT, eave: 4.9, ridge: 8.2, color: red, warm: 3.55 };
  k.house(main);
  k.roof(main);
  for (const a of [-6.45, 6.45]) k.peak(main, a);
  k.block(-6.08, 6.08, FOOT, 0.98, -0.88, 4.68, STONE);

  const wing = { along: 'x', from: 5.9, to: 11, mid: 2, half: 2, base: FOOT, eave: 3.35, ridge: 5.5, color: red };
  k.house(wing);
  k.roof({ ...wing, ends: [-0.12, 0.5], over: 0.45 });
  k.peak(wing, 11.4, 0.8, 0.45);
  k.block(6.1, 11.08, FOOT, 0.9, -0.08, 4.08, STONE);

  // Stand the whole clock bay ahead of the main eave, down to the canopy.
  const gable = { along: 'z', from: -1.6, to: 1.9, mid: 0, half: 2.3, base: 3.5, eave: 5.5, ridge: 7.95, color: red };
  k.house(gable);
  k.roof({ ...gable, over: 0.45, ends: [0.55, 0], shut: true });
  k.peak(gable, gable.from - 0.45, 0.8, 0.75);

  const front = k.wall(-0.8), upper = k.wall(gable.from), side = k.wall(0);
  front.battens(-6, 6, 0.98, 3.5, red);
  upper.battens(-2.3, 2.3, 3.6, (u) => 7.95 - Math.abs(u) * 2.45 / 2.3, red);
  side.battens(6.1, 11, 0.9, 3.3, red);
  front.door(0, DECK, 1.6, 2.1);
  [-4.75, -2.45, 2.45, 4.75].forEach((x, i) => front.window(x, 1.45, 1.15, 1.45, [0, 1, 2, 1][i]));
  for (const x of [-1.32, 1.32]) front.lantern(x, 1.95);
  for (const x of [-5.92, 5.92]) front.board(x - 0.1, x + 0.1, 0.98, 4.6, 0.1, trim);
  for (const x of [-0.72, 0.72]) upper.window(x, 4.85, 0.92, 1.1, x < 0 ? 1 : 0);
  for (const x of [-2.2, 2.2]) upper.board(x - 0.1, x + 0.1, 3.6, gable.eave + 0.14, 0.1, trim);
  // A clock between the windows and the timberwork
  upper.disc(0, 6.6, 0.4, 0.07, trim, 0, 18);
  upper.disc(0, 6.6, 0.32, 0.1, 0xd9d3c2, 0.34, 18);
  // Both hands start at twelve. Positive V on plain paint tags the hands
  // for rotation around the axle in the railway vertex shader.
  for (const [hand, length, w] of [[1, 0.26, 0.029], [2, 0.19, 0.04]]) {
    const z = gable.from - 0.10 - hand * 0.03;
    mesh.face([[-w, 6.55, z], [w, 6.55, z], [w, 6.6 + length, z], [-w, 6.6 + length, z]],
      IRON, 0, Array(4).fill([-1, hand]));
  }

  side.goods(8, DECK, 1.7, 2.1, 0x55483d);
  side.window(10, 1.45, 0.85, 1.2, -1);
  side.lantern(6.75, 1.95);
  side.board(10.84, 11.04, 0.9, 3.15, 0.1, trim);

  const left = k.wall(-6, -1), right = k.wall(6, 1), end = k.wall(11, 1);
  left.battens(-0.8, 4.6, 0.98, (z) => 8.2 - Math.abs(z - 1.9) * 3.3 / 2.7, red);
  left.window(0.55, 1.45, 1, 1.45, 1);
  left.window(3.1, 1.45, 1, 1.45, 0);
  left.window(1.9, 4.75, 1, 1.3, 0);
  left.board(-0.8, 4.6, 3.85, 4.03, 0.08, trim);
  right.window(1.9, 6.05, 0.7, 0.75, -1, false);
  end.battens(0, 4, 0.9, (z) => 5.5 - Math.abs(z - 2) * 2.15 / 2, red);
  end.window(2, 1.45, 1, 1.25, 1);
  k.chimney(-3.7, 1.9, 7.4, 9.3);
  k.chimney(3.7, 1.9, 7.4, 9.3);

  k.canopy({ from: -6.5, to: 6.5, back: -0.8, front: -3.5, high: 3.6, low: 3.2,
    posts: [-6.1, -3.6, -1.25, 1.25, 3.6, 6.1], lamps: CANOPY[0] });
  k.sign(0, 3.86, -3.36, 3.5, 0, 3.3);

  k.bench(-3.6, -1.35);
  k.bench(3.6, -1.35);
  k.tub(-1.95, -1.5, 0xb9685c);
  k.tub(1.95, -1.5, 0xb9685c);
  k.trolley(9.9, -1.9);
  for (const [x, z] of [[7, -0.75], [7.42, -0.85], [7.2, -1.2]]) k.churn(x, z);
  k.postbox(5.6, 1.55, -0.92);

  // The woodshed, set back behind the platform
  const shed = { along: 'x', from: -13.6, to: -10.6, mid: 2.6, half: 1.35, base: FOOT, eave: 2.5, ridge: 3.75, color: tint(red, 0.9) };
  k.house(shed);
  k.roof({ ...shed, woodshed: true, over: 0.35, ends: [0.35, 0.35] });
  const hut = k.wall(1.25);
  hut.battens(-13.6, -10.6, -0.35, 2.45, shed.color);
  hut.goods(-12.6, 0.1, 1.1, 1.85, 0x55483d);
  for (const x of [-13.52, -10.68]) hut.board(x - 0.09, x + 0.09, -0.35, 2.3, 0.09, trim);

  k.logs(-9.4, -7, -0.55, 4);
  k.sign(-14.6, 2.45, -2.1, 3.7, 0, DECK - 0.1);
  k.bench(-9.3, -2.6);
  for (const x of POSTS[0]) k.lamp(x, -3.4);
  k.bench(15, -1.7);
  k.fence(-20.6, -14.4, 0.7);
  k.fence(12, 20.6, 0.7);

  // The pennant hangs almost still beside its pole.
  k.turned(-19.6, 1.8, [[FOOT, 0.11], [8.7, 0.07]], 0xd9d6cc, { n: 6 });
  k.turned(-19.6, 1.8, [[8.7, 0.06], [8.8, 0.14], [8.95, 0.05]], 0xa88e58, { n: 6 });
  const cloth = (a, b, c, d, z, color) => mesh.face([a, b, c, d].map(([x, y]) => [x, y, z]), color);
  cloth([-19.5, 8.5], [-19.08, 8.18], [-18.96, 6.4], [-19.42, 7.3], 1.78, 0x963f3a);
  cloth([-19.5, 8.08], [-19.07, 7.76], [-19.05, 7.42], [-19.48, 7.74], 1.745, 0xd8d6ce);
  cloth([-19.49, 8], [-19.07, 7.68], [-19.05, 7.5], [-19.48, 7.82], 1.71, 0x34455f);

  for (const drift of [[-15.8, -0.5, 1.7, 0.3, 0.42], [14, -0.45, 1.5, 0.3, 0.38], [17.4, -0.6, 1.1, 0.45, 0.48], [-6.7, -0.3, 0.6, 0.6, 0.4]]) k.drift(...drift);
  if (winter) k.drift(-12, 1.1, 1.5, 0.35, 0.35, -0.26);
}

// An ochre station: a tall gable house at one end, then a long low hall with
// dormers and a bell turret, and a tarred goods shed standing on its own.
function towered(mesh, k, paint, winter) {
  const { wall: ochre, trim } = paint;
  k.platform(-19.6, 19.6, -5.4, 0.2);

  const hall = { along: 'x', from: -3.7, to: 7.6, mid: 1.9, half: 2.5, base: FOOT, eave: 4.3, ridge: 6.7, color: ochre, warm: 3.5 };
  k.house(hall);
  k.roof({ ...hall, over: 0.35, ends: [-0.12, 0.55] });
  k.peak(hall, 8.05, 0.9, 0.5);
  k.block(-3.4, 7.68, FOOT, 0.95, -0.68, 4.48, STONE);

  const tall = { along: 'z', from: -1, to: 4.4, mid: -6.2, half: 2.7, base: FOOT, eave: 6.2, ridge: 8.9, color: ochre };
  k.house(tall);
  k.roof(tall);
  k.peak(tall, -1.45, 0.9, 0.75);
  k.block(-8.98, -3.42, FOOT, 0.95, -1.08, 4.48, STONE);

  const front = k.wall(-1), low = k.wall(-0.6), left = k.wall(-8.9, -1), right = k.wall(7.6, 1), inner = k.wall(-3.5, 1);
  const slope = (u) => 8.9 - Math.abs(u + 6.2);
  front.battens(-8.9, -3.5, 3.9, slope, ochre);
  front.board(-8.9, -3.5, 3.72, 3.9, 0.1, trim);
  for (const x of [-8.8, -3.6]) front.board(x - 0.11, x + 0.11, 0.95, 6.05, 0.12, trim);
  front.window(-7.35, 4.4, 1, 1.45, 0);
  front.window(-5.05, 4.4, 1, 1.45, 1);
  front.window(-6.2, 6.75, 0.62, 0.65, -1, false);

  // The stationmaster's bay looks both ways along the line.
  const [l, r, out] = [-7.5, -4.9, -1.75];
  k.block(l, r, FOOT, 1.38, out, -0.95, tint(ochre, 0.96), 0.03);
  k.block(l, r, 2.98, 3.22, out, -0.95, trim);
  k.block(l + 0.05, r - 0.05, 1.38, 2.98, out + 0.12, -0.95, 0x6b6254, 0.3);
  const bay = k.wall(out + 0.05);
  [-6.9, -6.2, -5.5].forEach((x, i) => bay.window(x, 1.45, 0.44, 1.36, [1, 2, 1][i], false));
  mesh.face([[l - 0.18, 3.22, out - 0.18], [r + 0.18, 3.22, out - 0.18], [r - 0.1, 3.7, -1.02], [l + 0.1, 3.7, -1.02]], paint.roof);
  mesh.face([[l - 0.18, 3.22, out - 0.18], [l + 0.1, 3.7, -1.02], [l - 0.18, 3.22, -1.02]], paint.roof);
  mesh.face([[r + 0.18, 3.22, out - 0.18], [r - 0.1, 3.7, -1.02], [r + 0.18, 3.22, -1.02]], paint.roof);
  if (winter) {
    mesh.face([[l - 0.08, 3.38, out - 0.08], [r + 0.08, 3.38, out - 0.08], [r - 0.1, 3.86, -1.03], [l + 0.1, 3.86, -1.03]], SNOW);
    mesh.face([[l - 0.14, 3.25, out - 0.15], [r + 0.14, 3.25, out - 0.15], [r + 0.08, 3.38, out - 0.08], [l - 0.08, 3.38, out - 0.08]], SNOW);
    for (const [x, s] of [[l, -1], [r, 1]]) mesh.face([[x + s * 0.08, 3.38, out - 0.08], [x - s * 0.1, 3.86, -1.03], [x + s * 0.14, 3.25, -1.03]], SNOW);
  }

  left.battens(-1, 4.4, 0.95, 6.1, ochre);
  left.board(-1, 4.4, 3.72, 3.9, 0.1, trim);
  left.window(0.3, 1.45, 1, 1.45, 0);
  left.window(3, 1.45, 1, 1.45, 1);
  left.window(0.3, 4.4, 1, 1.4, 1);
  left.window(3, 4.4, 1, 1.4, -1);
  inner.board(-1, -0.6, 3.72, 3.9, 0.1, trim);
  right.battens(-0.6, 4.4, 0.95, (z) => 6.7 - Math.abs(z - 1.9) * 0.96, ochre);
  right.window(0.6, 1.45, 1, 1.45, 1);
  right.window(3.1, 1.45, 1, 1.45, 0);
  right.window(1.9, 4.35, 0.85, 1, -1);

  low.battens(-3.4, 7.6, 0.95, 3.5, ochre);
  low.window(-2.3, 1.45, 1.15, 1.45, 2);
  low.door(0, DECK, 1.6, 2.1);
  low.window(2.2, 1.45, 1.15, 1.45, 0);
  low.window(4.15, 1.45, 1.15, 1.45, 1);
  low.door(6.35, DECK, 0.95, 2.1, false);
  low.lantern(1.25, 1.95);
  low.lantern(5.4, 1.95);
  low.board(7.42, 7.64, 0.95, 4.1, 0.1, trim);

  for (const [x, room] of [[-0.6, 1], [5, 0]]) {
    const dormer = { along: 'z', from: -0.54, to: 1.75, mid: x, half: 0.95, base: 4.2, eave: 5.75, ridge: 6.55, color: ochre };
    k.house(dormer);
    k.roof({ ...dormer, over: 0.25, ends: [0.32, 0], shut: true, thick: 0.14, depth: 0.16 });
    k.wall(dormer.from).window(x, 4.98, 0.95, 0.66, room);
  }

  // The turret stands astride the ridge.
  k.block(1.55, 2.85, 6.2, 7.15, 1.25, 2.55, ochre);
  k.block(1.45, 2.95, 7.15, 7.29, 1.15, 2.65, trim);
  for (const x of [1.63, 2.77]) for (const z of [1.33, 2.47]) k.block(x - 0.08, x + 0.08, 7.29, 8.02, z - 0.08, z + 0.08, trim);
  k.turned(2.2, 1.9, [[7.42, 0.27], [7.55, 0.2], [7.78, 0.16], [7.9, 0.06]], 0x8a7447);
  k.block(1.63, 2.77, 7.9, 8.02, 1.85, 1.95, trim);
  mesh.face([[1.41, 8.03, 1.11], [2.99, 8.03, 1.11], [2.99, 8.03, 2.69], [1.41, 8.03, 2.69]], tint(trim, 0.7));
  k.turned(2.2, 1.9, [[8.02, 1.12], [8.22, 0.86], [9.15, 0]], paint.roof, { n: 4 });
  if (winter) k.turned(2.2, 1.9, [[8.1, 1.07], [8.36, 0.82], [9.24, 0]], SNOW, { n: 4 });
  k.block(2.15, 2.25, 9, 9.65, 1.85, 1.95, IRON);
  const face = k.wall(1.25);
  face.disc(2.2, 6.92, 0.21, 0.04, 0xd9d3c2, 0.34, 14);
  k.chimney(-6.2, 2.4, 8.1, 9.9);
  k.chimney(6.6, 1.9, 6, 7.75);

  k.canopy({ from: -3.35, to: 8.1, back: -0.6, front: -3.3, high: 3.55, low: 3.15,
    posts: [-2.95, -1.1, 1.1, 3.2, 5.3, 7.7], lamps: CANOPY[1], tooth: 0.5 });
  k.sign(2.2, 3.8, -3.16, 3.5, 1, 3.25);

  k.bench(3.2, -1.2, 2.1);
  k.bench(-2.3, -1.2, 1.7);
  k.tub(-8.3, -1.6, 0xd4c8b8);
  k.tub(-4.15, -1.7, 0xd4c8b8);
  k.tub(7.35, -1.15, 0xd4c8b8);
  k.postbox(-1.25, 1.55, -0.72);

  // The goods shed: tarred boards under turf
  const tar = 0x4e4137;
  const shed = { along: 'z', from: -0.4, to: 4, mid: 13.6, half: 2.4, base: FOOT, eave: 3.3, ridge: 5.1, color: tar };
  k.house(shed);
  k.roof({ ...shed, over: 0.45, tiles: 0x50575a, edge: 0x6d5a47, thick: 0.26 });
  k.block(11.12, 16.08, FOOT, 0.85, -0.48, 4.08, STONE);
  const goods = k.wall(-0.4);
  goods.battens(11.2, 16, 0.85, (u) => 5.1 - Math.abs(u - 13.6) * 0.75, tar, 0.6);
  goods.goods(13.4, DECK, 2, 2.3, 0x7a4336);
  goods.lantern(12, 2);
  k.wall(11.2, -1).window(1.8, 1.6, 0.8, 0.95, -1);
  k.wall(16, 1).window(1.8, 1.6, 0.8, 0.95, -1);
  k.trolley(10, -1.7);
  for (const [x, z] of [[15.2, -0.95], [15.6, -1.05]]) k.churn(x, z);

  k.logs(-11.6, -9.5, -0.5, 4);
  k.sign(-14.7, 2.45, -2.1, 3.7, 1, DECK - 0.1);
  k.bench(-10.6, -2.3);
  for (const x of POSTS[1]) k.lamp(x, -3.5, true);
  k.fence(-20.6, -9.8, 0.7);
  k.fence(16.9, 20.6, 0.7);
  for (const drift of [[-16.3, -0.5, 1.6, 0.3, 0.44], [-13, -0.45, 1.2, 0.35, 0.34], [17.5, -0.6, 0.95, 0.5, 0.46], [8.9, -0.4, 0.7, 0.6, 0.4]]) k.drift(...drift);
}

export function station(mesh, winter, variant) {
  const paint = PAINTS[variant ? 1 : 0];
  (variant ? towered : gabled)(mesh, kit(mesh, winter, paint), paint, winter);
}
