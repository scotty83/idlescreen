import { snowSlope } from './lineside.js';
import { rng } from './noise.js';

// Only the four houses in clearings close to the train. These triangles
// precede the ordinary shell in the same buffer, so a close pass still takes
// one draw. Coordinates in metres, matched to the openings in houses.js.
// Negative u selects glass (-6 + u), joinery (-7), shingles (-9 + u)
// or a garden colour (-10).
const IRON = 0.12, TRIM = 0.81, BRASS = -1, LANTERN = -2, WOOD = -3;
const LEAF = 0, SAGE = 1, ROSE = 2, CREAM = 3, SOIL = 4, KALE = 5, LETTUCE = 6;

// Door centre, front wall and bottom step (or deck edge), in local metres.
// The path meets the foot of the steps even when the house is turned.
export const ENTRIES = {
  redhouse: [-1, -3.2, -4.24], ochrehouse: [1.4, -3, -4.04],
  turfcabin: [-1.9, -2.82, -3.58], darkcabin: [-3.1, -3.75, -6.35],
};

// The baked gable trim projects past the end walls. Join its lower edges
// with shaded timber so the hillside can't show through at an oblique angle.
// These edges stay in the same place under the winter cap.
export function cottageSoffits(out, name) {
  // A gable facing the train has its ridge running away from the window.
  function roof(half, depth, eave, ridge, facing = false, cx = 0, cz = 0) {
    const point = (x, y, z) => facing ? [cx + z, y, cz - x] : [x, y, z];
    const rise = ridge - eave, length = Math.hypot(depth, rise);
    for (const side of [-1, 1]) {
      const z = side * depth, x = side * half;
      const a = point(-x, ridge, 0), b = point(x, ridge, 0);
      const c = point(x, eave, z), d = point(-x, eave, z);
      const slope = -side * rise / length;
      const normal = facing ? [slope, -depth / length, 0] : [0, -depth / length, slope];
      for (const p of [a, b, c, a, c, d]) out.push(...p, ...normal, -7, 0.19);
    }
  }
  if (name === 'redhouse') {
    roof(5.8, 3.55, 2.86, 5.85);
    roof(2.2, 2.65, 2.8, 5.45, true, 2.5, -2.2);
  }
  if (name === 'darkcabin') roof(4.65, 5.2, 2.65, 5.5, true);
  if (name === 'ochrehouse') roof(5.8, 3.35, 2.77, 5.45);
  if (name === 'turfcabin') roof(4.7, 3.15, 2.4, 4.15);
}

export function dressCottage(out, name, winter) {
  const red = name === 'redhouse', ochre = name === 'ochrehouse';
  const modern = name === 'darkcabin', log = name === 'turfcabin';
  if (!(red || ochre || modern || log)) return;

  let porch;
  // A wall faces the track, or is one of the two gable ends. Positive
  // relief comes out of the wall, toward the viewer on the front.
  function wall(at, side = 0) {
    // Keep end trim shallow so the far sill cannot stick out past the corner.
    const point = (x, y, relief) => side ? [side * (at + relief * 0.22), y, x] : [x, y, at - relief];
    const normal = side ? [side, 0, 0] : [0, 0, -1];
    function face(points, n, uv) {
      for (let i = 2; i < points.length; i++) for (const k of [0, i - 1, i]) {
        out.push(...points[k], ...n, ...uv[k]);
      }
    }
    function board(x, y, w, h, depth, paint, solid = false) {
      const l = x - w / 2, r = x + w / 2;
      const corners = (d) => [point(l, y, d), point(r, y, d), point(r, y + h, d), point(l, y + h, d)];
      const f = corners(depth), uv = Array(4).fill([-7, paint]);
      face(f, normal, uv);
      if (!solid) return;
      const b = corners(0);
      face([b[2], b[3], f[3], f[2]], [0, 1, 0], uv);
      for (const s of [-1, 1]) {
        const i = s > 0 ? 1 : 0;
        face([b[i], f[i], f[3 - i], b[3 - i]], side ? [0, 0, s] : [s, 0, 0], uv);
      }
    }
    function glass(points, map) {
      face(points.map(([x, y]) => point(x, y, 0.035)), normal, points.map(([x, y]) => {
        const [u, v] = map(x, y);
        return [u - 6, v * 2 / 3]; // rooms occupy the top 256 rows of 384
      }));
    }
    function pane(x, y, w, h, room, headWidth = w + 0.26) {
      const a = x - w / 2, b = x + w / 2, trim = modern ? IRON : TRIM;
      const u = 0.625 + (room % 2) * 0.25, v = room < 2 ? 0.25 : 0.75;
      // Match the shader’s tangent: looking at the left gable, right is -z.
      const across = side < 0 ? -0.17 : 0.17;
      glass([[a, y], [b, y], [b, y + h], [a, y + h]],
        (p, q) => [u + (p - x) / w * across, v - ((q - y) / h - 0.5) * 0.38]);
      for (const edge of [a - 0.05, b + 0.05]) board(edge, y, 0.12, h, 0.10, trim, true);
      board(x, y + h, headWidth, 0.11, 0.12, trim, true);
      board(x, y - 0.11, w + 0.32, 0.11, 0.18, trim, true);
      if (winter) board(x, y, w + 0.27, 0.075, 0.19, 1, true);
      if (!modern) {
        board(x, y, 0.065, h, 0.066, 0.62);
        board(x, y + h / 2 - 0.03, w, 0.06, 0.06, 0.62);
      }
    }
    function door(x, y, h) {
      const trim = modern ? IRON : TRIM;
      for (const dx of [-0.54, 0.54]) board(x + dx, y, 0.12, h, 0.10, trim, true);
      board(x, y + h, 1.3, 0.13, 0.15, trim, true);
      for (const dy of [0.16, h / 2 + 0.05]) {
        board(x, y + dy, 0.73, h / 2 - 0.22, 0.04, 0.17);
        board(x, y + dy + 0.04, 0.65, h / 2 - 0.30, 0.05, modern ? 0.42 : WOOD);
      }
      board(x + 0.36, y + 0.93, 0.15, 0.08, 0.10, BRASS);
      const light = x + (red ? 0.89 : -0.89);
      porch = point(light, y + 1.55, 0.19);
      board(light, y + 1.35, 0.24, 0.42, 0.18, IRON, true);
      board(light, y + 1.42, 0.17, 0.25, 0.19, LANTERN);
    }
    return { board, glass, pane, door, face, point };
  }

  const [door, facade] = ENTRIES[name], front = wall(facade);
  function flowers(wall, centre) {
    // Leave the sill visible behind the trough. Two uneven rows of
    // foliage and blooms stand clear of the glass even from the side.
    wall.board(centre, 1.04, 1.18, 0.20, 0.38, WOOD, true);
    wall.board(centre, 1.21, 1.24, 0.06, 0.42, 0.54, true);
    const r = rng(centre * 1000);
    for (let i = 0; i < 15; i++) {
      const flower = i >= 9;
      const x = centre - 0.56 + ((flower ? i - 9 : i) + r() * 0.6) * (flower ? 0.20 : 0.13);
      const y = 1.29 + (flower ? 0.08 : 0) + 0.055 * r(), z = (flower ? 0.40 : 0.29) + 0.08 * r();
      const radius = (flower ? 0.065 : 0.125) * (0.8 + r() * 0.4);
      const paint = flower ? (r() < 0.32 ? CREAM : ROSE) : (r() < 0.6 ? LEAF : SAGE);
      const points = Array.from({ length: 5 }, (_, k) => {
        const angle = k * 0.4 * Math.PI + i;
        return wall.point(x + radius * Math.cos(angle), y + radius * Math.sin(angle), z);
      });
      wall.face(points, [0, 0, -1], Array(5).fill([-10, paint]));
    }
  }
  function garden(side) {
    // Raised beds on the level ground beside the house. Run the rows
    // away from the track so the gaps open up as the train passes.
    const beds = wall(1.65), r = rng(837 + side);
    for (let row = 0; row < 3; row++) {
      const x = side * (7 + row * 1.72), tall = row === 0;
      beds.board(x, -0.18, 1.2, 0.42, 4, WOOD, true);
      beds.face([[x - 0.52, 0.25, -2.27], [x + 0.52, 0.25, -2.27],
        [x + 0.52, 0.25, 1.57], [x - 0.52, 0.25, 1.57]], [0, 1, 0], Array(4).fill([-10, SOIL]));
      // A pair of canes for the climbing beans at the back.
      if (tall) {
        const frame = wall(1.16);
        for (const s of [-1, 1]) {
          const cane = x + s * 0.38;
          frame.board(cane, 0.24, 0.069, 1.56, 0.07, 0.58, true);
          for (let i = 0; i < 7; i++) {
            const y = 0.71 + 0.13 * i, tip = cane + (i % 2 ? 1 : -1) * (0.17 + 0.14 * r());
            frame.face([[cane, y, 1.06], [tip, y + 0.19, 1.05], [cane, y + 0.19, 1.05]],
              [0, 0, -1], Array(3).fill([-10, i % 2 ? SAGE : LEAF]));
          }
        }
        frame.board(x, 1.63, 1.05, 0.067, 0.1, WOOD);
      }
      for (let i = 0; i < 6; i++) {
        const cx = x + (r() - 0.5) * 0.18, z = -1.94 + i * 0.63;
        const height = (tall ? 0.68 : row === 1 ? 0.27 : 0.41) * (0.8 + r() * 0.4);
        const colour = [SAGE, LETTUCE, KALE][row];
        // Overlapping leaves cup around a darker centre.
        for (let k = 0; k < 5; k++) {
          const a = k * Math.PI * 0.4 + r(), dx = Math.cos(a), dz = Math.sin(a);
          const h = height * (0.66 + r() * 0.45);
          const leaf = (out, up, across) => [cx + dx * out - dz * across, 0.24 + h * up, z + dz * out + dx * across];
          beds.face([leaf(0, 0, 0), leaf(0.23, 0.67, -0.17), leaf(0.36, 1, 0), leaf(0.23, 0.67, 0.17)],
            [dx * 0.8, 0.6, dz * 0.8], Array(4).fill([-10, k === 0 ? LEAF : colour]));
        }
      }
    }
  }
  // Split ends sit just proud of the bark. At this distance only the two
  // sides of the whole stack need depth. Keep it below the sills.
  function firewood(wall, centre, base, pieces, rows) {
    const r = rng(pieces * 731), width = pieces * 0.22, height = rows * 0.18;
    wall.board(centre, base - 0.08, width, height + 0.08, 0.57, 0.13, true);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < pieces - j % 2; i++) {
        const x = centre - width / 2 + (i + 0.5 + (j % 2) / 2) * 0.22 + (r() - 0.5) * 0.046;
        const y = base + (j + 0.5) * 0.18 + (r() - 0.5) * 0.035, z = 0.58 + r() * 0.06;
        const phase = r(), cut = -4 - r() * 0.54;
        const ends = Array.from({ length: 5 }, (_, k) => {
          const a = phase + k * Math.PI * 0.4, radius = 0.088 + r() * 0.035;
          return wall.point(x + 1.12 * radius * Math.cos(a), y + radius * Math.sin(a), z);
        });
        wall.face(ends, [0, 0, -1], Array(5).fill([-7, cut]));
      }
    }
    for (const side of [-1, 1]) wall.board(centre + side * width / 2, base - 0.08, 0.10, height + 0.12, 0.66, WOOD, true);
    wall.board(centre, base + height, width + 0.35, 0.09, 0.75, 0.19, true);
    if (winter) wall.board(centre, base + height + 0.09, width + 0.38, 0.08, 0.77, 1, true);
  }
  if (modern) {
    // One continuous room behind both storeys, including the sloping glass.
    const view = (x, y) => [(x + 1.6) / 10, 1 - (y - 0.38) / 5];
    front.glass([[-1.2, 0.7], [3, 0.7], [3, 3.05], [-1.2, 3.05]], view);
    front.glass([[-1.2, 3.2], [3, 3.2], [3, 3.55], [0, 5.15], [-1.2, 4.6]], view);
    for (const x of [-1.2, 0.2, 1.6, 3]) front.board(x, 0.7, 0.1, 2.35, 0.1, IRON, true);
    front.board(0.9, 3.05, 4.32, 0.15, 0.11, IRON, true);
    front.board(0, 3.2, 0.1, 1.95, 0.10, IRON, true);
    front.door(door, 0.4, 2.1);
    firewood(front, 3.89, 0.34, 6, 6);
  } else if (log) {
    front.pane(1.8, 1.15, 1.15, 1.1, 0);
    front.door(door, 0.4, 1.9);
    for (let i = 0; i < 2; i++) front.board(door, -0.10, 1.7 - i * 0.18, 0.28 + i * 0.18, 0.76 - i * 0.36, WOOD, true);
    firewood(front, 2.64, 0, 13, 5);
    if (winter) {
      // The baked roof already carries snow. Round off its visible slope
      // here, leaving the distant models on the original sheet.
      snowSlope(-4.7, 4.7, 4.74, 0, 3.32, 1.84 / 3.32, -1, points => {
        for (const { p, n } of points) out.push(...p, ...n, -7, 2);
      });
    } else {
      front.face([[-4.7, 2.94, -3.32], [4.7, 2.94, -3.32], [4.7, 4.78, 0], [-4.7, 4.78, 0]],
        [0, 0.874, -0.486], [[-9, 1], [-8, 1], [-8, 0.69], [-9, 0.69]]);
      wall(-3.32).board(0, 2.72, 9.4, 0.21, 0.06, 0.21, true);
    }
  } else if (red) {
    front.pane(-4.2, 1.4, 0.9, 1.25, 0);
    front.pane(-2.5, 1.4, 0.9, 1.25, 3);
    front.door(door, 0.55, 2.05);
    firewood(front, -3.67, 0, 11, 6);
    const wing = wall(-4.1);
    wing.pane(1.45, 1.4, 0.95, 1.3, 2);
    wing.pane(3.55, 1.4, 0.95, 1.3, 1);
    // The top rail needs clearance under both sloping soffits.
    wing.pane(2.5, 3.75, 0.85, 1.04, 3, 1.07);
    if (!winter) {
      for (const x of [1.45, 3.55]) flowers(wing, x);
      garden(-1);
    }
  } else {
    front.pane(-4, 1.4, 0.95, 1.25, 3);
    front.pane(-1.9, 1.4, 0.95, 1.25, 1);
    front.pane(4.1, 1.4, 0.95, 1.25, 0);
    front.door(door, 0.55, 2.05);
    firewood(front, -1.31, 0, 12, 5);
    if (!winter) {
      for (const x of [-4, 4.1]) flowers(front, x);
      garden(1);
    }
  }
  for (const s of [-1, 1]) {
    const end = wall(modern ? 4.75 : log ? 4.42 : 5.5, s);
    if (modern) end.pane(-1.6, 1.3, 1.6, 1.3, 3);
    else if (log) end.pane(0, 1.2, 0.9, 1, 1);
    else {
      end.pane(red ? -1.4 : -1.3, 1.4, 0.9, 1.25, 0);
      end.pane(red ? 1.4 : 1.3, 1.4, 0.9, 1.25, 2);
      end.pane(0, red ? 3.7 : 3.5, red ? 0.85 : 0.8, red ? 1.1 : 1, 1);
      front.board(s * 5.27, 0.3, 0.12, 2.75, 0.15, 0.19, true);
    }
  }
  return porch;
}
