// Only the four houses in clearings close to the train. These triangles
// precede the ordinary shell in the same buffer, so a close pass still takes
// one draw. Coordinates in metres, matched to the openings in houses.js.
// Negative u selects glass (-6 + u), joinery (-7) or shingles (-9 + u).
const IRON = 0.12, TRIM = 0.81, BRASS = -1, LANTERN = -2, WOOD = -3;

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
    function pane(x, y, w, h, room) {
      const a = x - w / 2, b = x + w / 2, trim = modern ? IRON : TRIM;
      const u = 0.625 + (room % 2) * 0.25, v = room < 2 ? 0.25 : 0.75;
      // Match the shader’s tangent: looking at the left gable, right is -z.
      const across = side < 0 ? -0.17 : 0.17;
      glass([[a, y], [b, y], [b, y + h], [a, y + h]],
        (p, q) => [u + (p - x) / w * across, v - ((q - y) / h - 0.5) * 0.38]);
      for (const edge of [a - 0.05, b + 0.05]) board(edge, y, 0.12, h, 0.10, trim, true);
      board(x, y + h, w + 0.26, 0.11, 0.12, trim, true);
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
    return { board, glass, pane, door, face };
  }

  const front = wall(red ? -3.2 : ochre ? -3 : modern ? -3.75 : -2.82);
  if (modern) {
    // One continuous room behind both storeys, including the sloping glass.
    const view = (x, y) => [(x + 1.6) / 10, 1 - (y - 0.38) / 5];
    front.glass([[-1.2, 0.7], [3, 0.7], [3, 3.05], [-1.2, 3.05]], view);
    front.glass([[-1.2, 3.2], [3, 3.2], [3, 3.55], [0, 5.15], [-1.2, 4.6]], view);
    for (const x of [-1.2, 0.2, 1.6, 3]) front.board(x, 0.7, 0.1, 2.35, 0.1, IRON, true);
    front.board(0.9, 3.05, 4.32, 0.15, 0.11, IRON, true);
    front.board(0, 3.2, 0.1, 1.95, 0.10, IRON, true);
    front.door(-3.1, 0.4, 2.1);
  } else if (log) {
    front.pane(1.8, 1.15, 1.15, 1.1, 0);
    front.door(-1.9, 0.4, 1.9);
    // The winter mesh already has a deep cap of snow.
    if (!winter) {
      front.face([[-4.7, 2.94, -3.32], [4.7, 2.94, -3.32], [4.7, 4.78, 0], [-4.7, 4.78, 0]],
        [0, 0.874, -0.486], [[-9, 1], [-8, 1], [-8, 0.69], [-9, 0.69]]);
      wall(-3.32).board(0, 2.72, 9.4, 0.21, 0.06, 0.21, true);
    }
  } else if (red) {
    front.pane(-4.2, 1.4, 0.9, 1.25, 0);
    front.pane(-2.5, 1.4, 0.9, 1.25, 3);
    front.door(-1, 0.55, 2.05);
    const wing = wall(-4.1);
    wing.pane(1.45, 1.4, 0.95, 1.3, 2);
    wing.pane(3.55, 1.4, 0.95, 1.3, 1);
    wing.pane(2.5, 3.75, 0.85, 1.1, 3);
  } else {
    front.pane(-4, 1.4, 0.95, 1.25, 3);
    front.pane(-1.9, 1.4, 0.95, 1.25, 1);
    front.pane(4.1, 1.4, 0.95, 1.25, 0);
    front.door(1.4, 0.55, 2.05);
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
