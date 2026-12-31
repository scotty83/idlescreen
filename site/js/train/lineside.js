// Static 3D lineside railway equipment for the Norway train screensaver.
// Coordinate system: +x along track right, +y up (ground = 0 for z in [-9, 0],
// sloping -0.15 m/m for z > 0), +z away from the camera at z = -30 m.
// Uses only mesh.box (centres), mesh.face (convex two-sided polygon), and
// mesh.beam (square-section segment between endpoint arrays).

const CONCRETE = 0x8d8e8a;
const CONCRETE_DARK = 0x737571;
const STONE_PLINTH = 0x6b6f72;
const STONE_CAP = 0x7d8183;

const GALV_STEEL = 0x7d8488;
const STEEL_MID = 0x5a6166;
const STEEL_DARK = 0x444a4e;
const IRON = 0x282c30;
const SIGNAL_BLACK = 0x1b1e21;
const SIGNAL_WHITE = 0xe4e2d8;
const SIGNAL_RED = 0xa83228;

const CABINET_GREY = 0x7a817e;
const CABINET_DOOR = 0x6b7270;
const CABINET_OLIVE = 0x4a5548;
const CABINET_OLIVE_DOOR = 0x3d473b;
const RAIL_STEEL = 0x5d524a;

// Restrained emerald signal green (self-lit with glow = -1) and dark unlit lenses.
const LENS_GREEN = 0x32bd72;
const LENS_RED_OFF = 0x2e1718;
const LENS_GREEN_OFF = 0x16261d;

const FENCE_WOOD = [0x7a7064, 0x6d6459, 0x857b6e];
const FENCE_POST = 0x4b4137;
const FENCE_BRACE = 0x5d5348;

const FALU_RED = 0x8b2f24;
const NSB_OCHRE = 0xb58438;
const TRIM_WHITE = 0xe6e0d2;
const TRIM_DARK = 0x352c25;
const ROOF_SLATE = 0x34383d;
const ROOF_DARK = 0x2c2f33;
const DOOR_GREEN = 0x2d4537;
const DOOR_BROWN = 0x563226;
const BRASS = 0xb4964c;
const WINDOW_PANE = 0xd8bc86;
const LAMP_BULB = 0xfef1cf;

const SLEEPERS = [0x3d322b, 0x473a31, 0x332a24, 0x4f4238];
const DUNNAGE = 0x625648;

const SNOW = 0xe6ecf2;
const SNOW_DRIFT = 0xdce4ed;

// Ground profile: flat z in [-9, 0], falling 0.15 m/m for z > 0.
const groundY = (z) => (z > 0 ? -0.15 * z : 0);
const sinkY = (z, d = 0, extra = 0.55) => groundY(z + d * 0.5) - extra;

function box(mesh, x, y0, y1, z, w, d, color, glow = 0) {
  mesh.box(x, (y0 + y1) * 0.5, z, w, y1 - y0, d, color, glow);
}

// Tile coordinates share the sign UV channel. Signs start at zero, plain
// paint uses -1, and each tiled slope runs from its ridge down to the eave.
export function roofGrid(width, length) {
  const left = -2 - width / 0.32, down = Math.max(1, Math.round(length / 0.34));
  return [[left, 0], [-2, 0], [-2, down], [left, down]];
}

// Static snow on a simple pitched roof. Sample more closely at the gables,
// crest and eave, turning the perimeter down into the deck. Both slopes
// use the same crest, even where the wind has scoured it a little thinner.
export function snowSlope(left, right, ridge, mid, run, pitch, side, emit) {
  const span = right - left;
  const columns = [0, 0.08, 0.24, span * 0.18, span * 0.31, span * 0.48,
    span * 0.64, span * 0.81, span - 0.24, span - 0.08, span];
  let previous;
  for (const offset of columns) {
    const x = left + offset;
    const edge = Math.min(offset, span - offset);
    const taper = edge < 0.04 ? 0 : edge < 0.16 ? 0.69 : 1;
    const drift = 0.037 * Math.sin(2.4 * x) + 0.024 * Math.cos(4.3 * x);
    const lip = 0.05 * Math.sin(3.7 * x + side) + 0.035 * Math.cos(1.6 * x);
    // Interpolate the surface direction so low sun catches the rounded
    // edge without picking out each triangle.
    const across = Math.sign(x - (left + right) / 2) * (edge < 0.04 ? 2.8 : edge < 0.16 ? 0.9 : 0);
    const point = (d, height, down) => {
      const p = [x, ridge - pitch * d + taper * height - 0.02, mid + side * d];
      const length = Math.hypot(across, 1, down);
      return { p, n: [across / length, 1 / length, side * down / length] };
    };
    const row = [
      point(0, 0.23 + drift, 0),
      point(0.19, 0.31 + drift, pitch - 0.1),
      point(run * 0.51, 0.29 + 0.04 * Math.cos(x * 2.1 + side), pitch + drift),
      point(run - 0.32 + lip, 0.29 + lip, pitch + 0.13),
      point(run - 0.10 + lip * 0.8, 0.17 - 0.5 * lip, pitch + 0.9),
    ];
    // Curl over the visible trim in places, then tuck back into the roof.
    if (side < 0) row.push(point(run + taper * (0.10 + lip), 0.09, 3.2), point(run - 0.04, -0.09, 8));
    else row.push(point(run, 0, 4));
    if (previous) for (let i = 1; i < row.length; i++) {
      emit([previous[i - 1], row[i - 1], row[i]]);
      emit([previous[i - 1], row[i], previous[i]]);
    }
    previous = row;
  }
}

// No texture on snow. Negative V reserves the UV pair for the horizontal
// components of the upward normal, in the same draw as the rest of the hut.
export function hutSnow(mesh, left, right, ridge, mid, run, pitch, side) {
  snowSlope(left, right, ridge, mid, run, pitch, side, triangle => {
    mesh.face(triangle.map(v => v.p), SNOW, 0, triangle.map(({ n }) => [n[0] - 2, n[2] - 2]));
  });
}

// Solid prism between two matching planar convex polygons a and b (same length).
function prism(mesh, a, b, color, glow = 0, topUV) {
  mesh.face(a, color, glow);
  mesh.face(b, color, glow, topUV);
  const n = a.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    mesh.face([a[i], a[j], b[j], b[i]], color, glow);
  }
}

// Right-handed local frame rotated around Y by yaw (radians).
// Positive yaw turns local -z from world -z toward world -x (approaching train).
function localFrame(ox, oy, oz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pt = (lx, ly, lz) => [ox + c * lx + s * lz, oy + ly, oz - s * lx + c * lz];
  return {
    pt,
    box(mesh, lx, y0, y1, lz, w, d, color, glow = 0) {
      const x0 = lx - w * 0.5, x1 = lx + w * 0.5;
      const z0 = lz - d * 0.5, z1 = lz + d * 0.5;
      const bot = [pt(x0, y0, z0), pt(x1, y0, z0), pt(x1, y0, z1), pt(x0, y0, z1)];
      const top = [pt(x0, y1, z0), pt(x1, y1, z0), pt(x1, y1, z1), pt(x0, y1, z1)];
      prism(mesh, bot, top, color, glow);
    },
    slabZ(mesh, lx, y0, y1, z0, z1, w, color, glow = 0) {
      const x0 = lx - w * 0.5, x1 = lx + w * 0.5;
      const f = [pt(x0, y0, z0), pt(x1, y0, z0), pt(x1, y1, z0), pt(x0, y1, z0)];
      const b = [pt(x0, y0, z1), pt(x1, y0, z1), pt(x1, y1, z1), pt(x0, y1, z1)];
      prism(mesh, f, b, color, glow);
    },
    disc(mesh, lx, ly, lz, r, sides, color, glow = 0) {
      const pts = [];
      for (let i = 0; i < sides; i++) {
        const a = (i + 0.5) * (Math.PI * 2 / sides);
        pts.push(pt(lx + Math.cos(a) * r, ly + Math.sin(a) * r, lz));
      }
      mesh.face(pts, color, glow);
    },
    prism(mesh, localA, localB, color, glow = 0) {
      prism(mesh, localA.map((p) => pt(...p)), localB.map((p) => pt(...p)), color, glow);
    },
  };
}

// ============================================================================
// 1. NORWEGIAN RAILWAY SIGNAL (Bane NOR hovedsignal + relay equipment cabinets)
// ============================================================================

function signalHead(mesh, mx, baseY, mz, aspects, winter, yaw) {
  const f = localFrame(mx, baseY, mz, yaw);
  const count = aspects.length;
  const pitch = 0.50;
  const h = count * pitch + 0.42;
  const w = 0.78;

  // Steel mounting collar behind the head tying it to the mast.
  f.box(mesh, 0, 0.28, h - 0.28, 0.24, 0.24, 0.22, STEEL_DARK);

  // Rear weatherproof lamp housing.
  f.box(mesh, 0, 0.08, h - 0.08, 0.04, w - 0.14, 0.24, IRON);

  // White Norwegian outer border plate, cleanly layered ahead of the housing.
  f.slabZ(mesh, 0, 0, h, -0.12, -0.085, w, SIGNAL_WHITE);

  // Matte-black target plate, proud of the white border so there is no z-fighting.
  f.slabZ(mesh, 0, 0.075, h - 0.075, -0.155, -0.125, w - 0.15, SIGNAL_BLACK);

  // Stacked aspects with bezels, lenses, and projecting 3D visors.
  for (let i = 0; i < count; i++) {
    const ly = h - 0.46 - i * pitch;
    const { color, glow } = aspects[i];

    // Dark bezel ring and circular octagonal lens (top green is self-lit glow = -1).
    f.disc(mesh, 0, ly, -0.18, 0.155, 8, IRON, 0);
    f.disc(mesh, 0, ly, -0.205, 0.122, 8, color, glow);

    // Visor top brow: slopes slightly forward and down, open below for full legibility.
    const browTop = [
      [-0.17, ly + 0.185, -0.16],
      [0.17, ly + 0.185, -0.16],
      [0.17, ly + 0.145, -0.43],
      [-0.17, ly + 0.145, -0.43],
    ];
    const browBot = browTop.map(([x, y, z]) => [x, y - 0.04, z]);
    f.prism(mesh, browBot, browTop, SIGNAL_BLACK);

    // Planar tapered upper side cheeks kept above the lens midline so the aspect
    // stays unobstructed from the train window while reading clearly as hooded visors.
    for (const side of [-1, 1]) {
      const xo = side * 0.17;
      const xi = side * 0.135;
      const profile = [
        [ly + 0.14, -0.16],
        [ly - 0.02, -0.16],
        [ly + 0.05, -0.34],
        [ly + 0.105, -0.42],
      ];
      const outer = profile.map(([y, z]) => [xo, y, z]);
      const inner = profile.map(([y, z]) => [xi, y, z]);
      f.prism(mesh, outer, inner, SIGNAL_BLACK);
    }
  }

  // Winter snow cap on top of signal head and on top of the uppermost visor brow.
  if (winter) {
    f.box(mesh, 0, h + 0.015, h + 0.155, 0.0, w - 0.04, 0.34, SNOW);
    const lyTop = h - 0.46;
    const vSnowBot = [
      [-0.165, lyTop + 0.20, -0.165],
      [0.165, lyTop + 0.20, -0.165],
      [0.165, lyTop + 0.16, -0.41],
      [-0.165, lyTop + 0.16, -0.41],
    ];
    const vSnowTop = vSnowBot.map(([x, y, z]) => [x, y + 0.085, z]);
    f.prism(mesh, vSnowBot, vSnowTop, SNOW);
  }
}

function relayCabinet(mesh, x, z, w, h, d, bodyCol, doorCol, pitched, winter) {
  const gBase = groundY(z);
  const plinthBot = sinkY(z, d + 0.30, 0.65);
  const plinthTop = gBase + 0.32;

  // Sunk concrete base plinth + drip lip.
  box(mesh, x, plinthBot, plinthTop - 0.06, z, w + 0.24, d + 0.24, CONCRETE);
  box(mesh, x, plinthTop - 0.06, plinthTop + 0.02, z, w + 0.30, d + 0.30, CONCRETE_DARK);

  // Main cabinet body.
  const bodyTop = plinthTop + h;
  box(mesh, x, plinthTop + 0.02, bodyTop, z, w, d, bodyCol);

  // Front door panels facing camera (-z), clearly separated from body face.
  const doorZ = z - d * 0.5 - 0.03;
  const dual = w >= 1.1;
  if (dual) {
    const dw = w * 0.44;
    for (const s of [-1, 1]) {
      box(mesh, x + s * (w * 0.24), plinthTop + 0.14, bodyTop - 0.14, doorZ, dw, 0.05, doorCol);
    }
    box(mesh, x + 0.06, plinthTop + h * 0.48, plinthTop + h * 0.62, doorZ - 0.045, 0.07, 0.04, IRON);
    box(mesh, x - w * 0.24, plinthTop + 0.24, plinthTop + 0.48, doorZ - 0.04, dw * 0.65, 0.03, IRON);
  } else {
    box(mesh, x, plinthTop + 0.12, bodyTop - 0.12, doorZ, w * 0.80, 0.05, doorCol);
    box(mesh, x + w * 0.26, plinthTop + h * 0.48, plinthTop + h * 0.62, doorZ - 0.045, 0.07, 0.04, IRON);
  }

  // Roof cap (pitched gable kiosk roof for variant 1, sloped rain cap for variant 0).
  if (pitched) {
    const ovX = 0.18, ovZ = 0.18;
    const ridgeY = bodyTop + 0.42;
    const eaveY = bodyTop - 0.02;
    const halfD = d * 0.5 + ovZ;
    for (const s of [-1, 1]) {
      const gx = x + s * (w * 0.5);
      mesh.face([
        [gx, bodyTop, z - d * 0.5],
        [gx, bodyTop, z + d * 0.5],
        [gx, ridgeY, z],
      ], bodyCol);
    }
    const x0 = x - w * 0.5 - ovX, x1 = x + w * 0.5 + ovX;
    for (const s of [-1, 1]) {
      const under = [
        [x0, ridgeY, z],
        [x1, ridgeY, z],
        [x1, eaveY, z + s * halfD],
        [x0, eaveY, z + s * halfD],
      ];
      const over = under.map(([px, py, pz]) => [px, py + 0.11, pz]);
      prism(mesh, under, over, STEEL_DARK);
      if (winter) {
        const sBot = under.map(([px, py, pz]) => [px, py + 0.125, pz]);
        const sTop = under.map(([px, py, pz]) => [px, py + 0.28, pz]);
        prism(mesh, sBot, sTop, SNOW);
      }
    }
    if (winter) {
      box(mesh, x, ridgeY + 0.13, ridgeY + 0.30, z, w + ovX * 2, 0.22, SNOW);
    }
  } else {
    const x0 = x - w * 0.5 - 0.10, x1 = x + w * 0.5 + 0.10;
    const z0 = z - d * 0.5 - 0.12, z1 = z + d * 0.5 + 0.10;
    const bot = [
      [x0, bodyTop + 0.015, z0],
      [x1, bodyTop + 0.015, z0],
      [x1, bodyTop - 0.055, z1],
      [x0, bodyTop - 0.055, z1],
    ];
    const top = bot.map(([px, py, pz]) => [px, py + 0.10, pz]);
    prism(mesh, bot, top, STEEL_DARK);
    if (winter) {
      const sBot = bot.map(([px, py, pz]) => [px, py + 0.115, pz]);
      const sTop = bot.map(([px, py, pz]) => [px, py + 0.27, pz]);
      prism(mesh, sBot, sTop, SNOW);
    }
  }
}

export function signal(mesh, winter, variant = 0) {
  const v = variant ? 1 : 0;
  const mx = v === 0 ? -1.35 : 1.35;
  const mz = v === 0 ? -0.55 : -0.35;
  const mGround = groundY(mz);
  const plinthTop = mGround + 0.36;

  // Concrete mast foundation plinth sunk well below grade, with steel baseplate.
  box(mesh, mx, sinkY(mz, 1.00, 0.70), plinthTop, mz, 1.00, 1.00, CONCRETE);
  box(mesh, mx, plinthTop, plinthTop + 0.09, mz, 0.54, 0.54, STEEL_DARK);

  // Steel H-section or lower-braced mast.
  const mastTop = v === 0 ? 6.25 : 5.65;
  if (v === 0) {
    // True H-beam section: narrow web + front/back flanges with zero coplanar overlap.
    box(mesh, mx, plinthTop + 0.09, mastTop, mz, 0.10, 0.16, GALV_STEEL);
    box(mesh, mx, plinthTop + 0.09, mastTop, mz - 0.115, 0.26, 0.07, STEEL_MID);
    box(mesh, mx, plinthTop + 0.09, mastTop, mz + 0.115, 0.26, 0.07, STEEL_MID);
    box(mesh, mx, mastTop, mastTop + 0.09, mz, 0.32, 0.34, STEEL_DARK);
  } else {
    // Twin-upright braced lattice lower mast transitioning into upper steel column.
    const splitY = 3.20;
    for (const s of [-1, 1]) {
      box(mesh, mx + s * 0.17, plinthTop + 0.09, splitY - 0.06, mz, 0.11, 0.16, GALV_STEEL);
    }
    for (let i = 0; i < 4; i++) {
      const y0 = plinthTop + 0.22 + i * 0.68;
      const y1 = y0 + 0.66;
      const dir = i % 2 === 0 ? 1 : -1;
      mesh.beam([mx - 0.17 * dir, y0, mz], [mx + 0.17 * dir, y1, mz], 0.08, STEEL_MID);
    }
    box(mesh, mx, splitY - 0.06, splitY + 0.12, mz, 0.46, 0.24, STEEL_DARK);
    box(mesh, mx, splitY + 0.12, mastTop, mz, 0.22, 0.20, GALV_STEEL);
    box(mesh, mx, mastTop, mastTop + 0.09, mz, 0.30, 0.28, STEEL_DARK);
  }

  // Service ladder on the side of the mast away from the cabinet, with chunky rungs.
  const ladderSide = v === 0 ? -1 : 1;
  const lx = mx + ladderSide * 0.32;
  const ladderTop = v === 0 ? 4.30 : 3.95;
  for (const dz of [-0.14, 0.14]) {
    box(mesh, lx, plinthTop + 0.05, ladderTop, mz + dz, 0.07, 0.07, STEEL_DARK);
  }
  const rungCount = Math.floor((ladderTop - plinthTop - 0.35) / 0.46);
  for (let i = 0; i <= rungCount; i++) {
    const ry = plinthTop + 0.32 + i * 0.46;
    box(mesh, lx, ry, ry + 0.07, mz, 0.07, 0.21, GALV_STEEL);
  }

  // Small maintenance stand platform + safety rail below the signal head.
  const platY = v === 0 ? 3.55 : 3.25;
  const platX = mx + ladderSide * 0.44;
  box(mesh, platX, platY, platY + 0.10, mz + 0.16, 0.72, 0.74, STEEL_DARK);
  box(mesh, mx + ladderSide * 0.76, platY + 0.10, platY + 0.88, mz + 0.48, 0.07, 0.07, GALV_STEEL);
  box(mesh, mx + ladderSide * 0.76, platY + 0.10, platY + 0.88, mz - 0.16, 0.07, 0.07, GALV_STEEL);
  box(mesh, mx + ladderSide * 0.76, platY + 0.88, platY + 0.96, mz + 0.16, 0.07, 0.72, GALV_STEEL);

  // Norwegian mast identification plate (white plate with bold red hovedsignal band).
  const markerFrame = localFrame(mx, v === 0 ? 2.82 : 2.55, mz - 0.24, 0.42);
  markerFrame.slabZ(mesh, 0, 0, 0.76, -0.04, 0.01, 0.30, SIGNAL_WHITE);
  markerFrame.slabZ(mesh, 0, 0.24, 0.52, -0.07, -0.045, 0.26, SIGNAL_RED);

  // Signal head angled 24° toward approaching train (-x) from camera (-z) so the
  // visors read strongly in 3D while keeping the restrained green aspect 100% clear.
  const aspects = v === 0
    ? [
      { color: LENS_GREEN, glow: -1 },
      { color: LENS_RED_OFF, glow: 0 },
      { color: LENS_GREEN_OFF, glow: 0 },
    ]
    : [
      { color: LENS_GREEN, glow: -1 },
      { color: LENS_RED_OFF, glow: 0 },
    ];
  signalHead(mesh, mx, v === 0 ? 4.30 : 4.02, mz - 0.24, aspects, winter, 0.42);

  // Trackside relay equipment cabinets & junction box + connecting cable trough.
  if (v === 0) {
    relayCabinet(mesh, 1.05, 0.55, 1.48, 1.66, 0.86, CABINET_GREY, CABINET_DOOR, false, winter);
    relayCabinet(mesh, 2.55, 0.72, 0.78, 1.12, 0.68, CABINET_GREY, CABINET_DOOR, false, winter);
    const tZ = 0.05;
    box(mesh, -0.15, sinkY(tZ, 0.28, 0.25), groundY(tZ) + 0.16, tZ, 1.40, 0.28, CONCRETE_DARK);
  } else {
    relayCabinet(mesh, -1.30, 0.65, 1.56, 1.68, 0.96, CABINET_OLIVE, CABINET_OLIVE_DOOR, true, winter);
    relayCabinet(mesh, -2.72, 0.30, 0.72, 1.04, 0.64, CABINET_GREY, CABINET_DOOR, false, winter);
    const tZ = 0.18;
    box(mesh, 0.10, sinkY(tZ, 0.28, 0.25), groundY(tZ) + 0.16, tZ, 1.35, 0.28, CONCRETE_DARK);
  }

  // Winter snow on plinth front apron (clear of baseplate) and service platform.
  if (winter) {
    box(mesh, mx, plinthTop + 0.015, plinthTop + 0.115, mz - 0.39, 0.94, 0.20, SNOW);
    box(mesh, platX, platY + 0.115, platY + 0.22, mz + 0.16, 0.62, 0.66, SNOW);
  }
}

// ============================================================================
// 2. WEATHERED WOODEN SNOW FENCE (Norwegian mountain railway snøskjerm)
// ============================================================================

function fenceRun(mesh, xStart, xEnd, bays, z, height, rows, battens, winter, salt) {
  const span = (xEnd - xStart) / bays;
  const gFront = groundY(z);
  const braceZ = z + 1.85;
  const gBack = groundY(braceZ);
  const topY = gFront + height;

  // Main upright posts + rear raker braces + sunk anchor stakes + ground tie beams.
  for (let i = 0; i <= bays; i++) {
    const px = xStart + i * span;
    const isEnd = i === 0 || i === bays;
    const pw = isEnd ? 0.26 : 0.20;
    // Line posts stop cleanly under the top cap rail; end posts rise proudly above it.
    const postTop = isEnd ? topY + 0.28 : topY;
    const pBot = sinkY(z, pw, 0.65);

    box(mesh, px, pBot, postTop, z, pw, pw, FENCE_POST);
    if (isEnd) {
      box(mesh, px, postTop, postTop + 0.09, z, pw + 0.08, pw + 0.08, FENCE_BRACE);
    }

    // Rear anchor stake sunk deep into the +z slope.
    const stakeTop = gBack + 0.44;
    box(mesh, px, sinkY(braceZ, 0.20, 0.65), stakeTop, braceZ, 0.18, 0.18, FENCE_POST);

    // Diagonal rear raker brace from upper post down to anchor stake.
    mesh.beam(
      [px, topY - 0.28, z + 0.04],
      [px, gBack + 0.24, braceZ + 0.02],
      isEnd ? 0.15 : 0.13,
      FENCE_BRACE,
    );

    // Horizontal ground tie strut on end posts and alternating line posts.
    if (isEnd || i % 2 === 0) {
      mesh.beam(
        [px, gFront + 0.26, z + 0.04],
        [px, gBack + 0.24, braceZ],
        0.12,
        FENCE_POST,
      );
    }

    if (winter && isEnd) {
      box(mesh, px, postTop + 0.105, postTop + 0.24, z, pw + 0.06, pw + 0.06, SNOW);
    }
  }

  // Longitudinal diagonal bracing in the two end bays for structural stiffness.
  for (const endIdx of [0, bays - 1]) {
    const xa = xStart + endIdx * span;
    const xb = xa + span;
    const lowX = endIdx === 0 ? xa : xb;
    const highX = endIdx === 0 ? xb : xa;
    mesh.beam(
      [lowX, gFront + 0.34, z + 0.15],
      [highX, topY - 0.25, z + 0.15],
      0.13,
      FENCE_BRACE,
    );
  }

  // Horizontal weathered timber boards on the camera-facing (-z) side of the posts.
  // Clear of post fronts (z - 0.13) so boards never z-fight with posts.
  const boardZ = z - 0.185;
  const segCount = bays >= 8 ? 3 : 2;
  const segSpan = (xEnd - xStart) / segCount;
  const boardH = rows >= 5 ? 0.23 : 0.28;
  const bottomStart = gFront + 0.34;
  const usable = topY - 0.28 - bottomStart;
  const stepY = usable / (rows - 1);

  for (let r = 0; r < rows; r++) {
    const y0 = bottomStart + r * stepY;
    for (let s = 0; s < segCount; s++) {
      const sx0 = xStart + s * segSpan + (s === 0 ? -0.10 : 0.02);
      const sx1 = xStart + (s + 1) * segSpan + (s === segCount - 1 ? 0.10 : -0.02);
      const col = FENCE_WOOD[(r * 2 + s + salt) % FENCE_WOOD.length];
      box(mesh, (sx0 + sx1) * 0.5, y0, y0 + boardH, boardZ, sx1 - sx0, 0.09, col);
    }
  }

  // Heavy top weather-cap rail resting cleanly atop line posts between the end posts.
  const capStart = xStart + 0.145;
  const capEnd = xEnd - 0.145;
  const capSpan = (capEnd - capStart) / segCount;
  for (let s = 0; s < segCount; s++) {
    const sx0 = capStart + s * capSpan + (s === 0 ? 0 : 0.02);
    const sx1 = capStart + (s + 1) * capSpan + (s === segCount - 1 ? 0 : -0.02);
    const col = FENCE_WOOD[(s + salt + 1) % FENCE_WOOD.length];
    box(mesh, (sx0 + sx1) * 0.5, topY, topY + 0.12, z - 0.04, sx1 - sx0, 0.24, col);
  }

  // Mid-bay vertical timber cleats tying horizontal boards together behind their back face.
  if (battens) {
    for (let i = 0; i < bays; i++) {
      const bx = xStart + (i + 0.5) * span;
      box(mesh, bx, bottomStart - 0.04, topY - 0.02, boardZ + 0.09, 0.13, 0.08, FENCE_BRACE);
    }
  }

  // Winter snow: continuous cap along the top rail + sculpted snowdrift bank
  // accumulated along the sheltered lee side (+z) of the snow fence.
  if (winter) {
    for (let s = 0; s < segCount; s++) {
      const sx0 = capStart + s * capSpan + (s === 0 ? 0 : 0.02);
      const sx1 = capStart + (s + 1) * capSpan + (s === segCount - 1 ? 0 : -0.02);
      box(mesh, (sx0 + sx1) * 0.5, topY + 0.135, topY + 0.28, z - 0.04, sx1 - sx0, 0.26, SNOW);
    }
    const driftSegs = Math.min(3, segCount);
    const dSpan = (xEnd - xStart - 0.8) / driftSegs;
    for (let s = 0; s < driftSegs; s++) {
      const dx0 = xStart + 0.4 + s * dSpan + 0.04;
      const dx1 = xStart + 0.4 + (s + 1) * dSpan - 0.04;
      const peakH = 0.72 + ((s + salt) % 2) * 0.16;
      const zFront = z + 0.16;
      const zTail = braceZ + 0.65;
      const ySink = sinkY(zTail, 0, 0.45);
      const leftFace = [
        [dx0, ySink, zFront],
        [dx0, gFront + peakH, zFront],
        [dx0, groundY(zTail) + 0.08, zTail],
        [dx0, ySink, zTail],
      ];
      const rightFace = leftFace.map(([, py, pz]) => [dx1, py, pz]);
      prism(mesh, leftFace, rightFace, SNOW_DRIFT);
    }
  }
}

export function snowFence(mesh, winter, variant = 0) {
  const v = variant ? 1 : 0;
  if (v === 0) {
    // Continuous 9-bay weathered mountain railway snow fence (~32.8 m long).
    fenceRun(mesh, -16.4, 16.4, 9, -0.35, 2.38, 5, true, winter, 0);
  } else {
    // Two staggered overlapping sections with a trackside maintenance passage.
    fenceRun(mesh, -17.4, -1.4, 5, -0.85, 2.52, 4, true, winter, 1);
    fenceRun(mesh, 0.6, 17.4, 5, 0.75, 2.52, 4, true, winter, 2);
  }
}

// ============================================================================
// 3. SCANDINAVIAN TIMBER MAINTENANCE HUT + STACKED RAILWAY SLEEPERS
// ============================================================================

function sleeperStack(mesh, cx, cz, tiers, perTier, alongX, winter, seed) {
  const len = 2.52;
  const sw = 0.27;
  const sh = 0.17;
  const gap = 0.08;
  const stepSpan = sw + gap;
  const stackSpan = (perTier - 1) * stepSpan + sw;
  const footD = alongX ? stackSpan : len;
  const gBase = groundY(cz);

  // Two stout timber dunnage skids leveling the stack over the gentle slope.
  const skidTop = gBase + 0.18;
  const skidBot = sinkY(cz, footD + 0.12, 0.55);
  for (const s of [-1, 1]) {
    if (alongX) {
      box(mesh, cx + s * (len * 0.34), skidBot, skidTop, cz, 0.22, stackSpan + 0.12, DUNNAGE);
    } else {
      box(mesh, cx, skidBot, skidTop, cz + s * (len * 0.34), stackSpan + 0.12, 0.22, DUNNAGE);
    }
  }

  // Stacked tiers with thin horizontal battens between courses for authentic shadow gaps.
  const battenH = 0.045;
  let y = skidTop;
  for (let t = 0; t < tiers; t++) {
    const count = t === tiers - 1 && tiers >= 5 ? perTier - 1 : perTier;
    const rowSpan = (count - 1) * stepSpan;
    for (let i = 0; i < count; i++) {
      const off = -rowSpan * 0.5 + i * stepSpan;
      const col = SLEEPERS[(t * 3 + i * 5 + seed) % SLEEPERS.length];
      if (alongX) {
        box(mesh, cx, y, y + sh, cz + off, len, sw, col);
      } else {
        box(mesh, cx + off, y, y + sh, cz, sw, len, col);
      }
    }
    y += sh;
    if (t < tiers - 1) {
      for (const s of [-1, 1]) {
        if (alongX) {
          box(mesh, cx + s * (len * 0.34), y, y + battenH, cz, 0.12, rowSpan + sw - 0.04, DUNNAGE);
        } else {
          box(mesh, cx, y, y + battenH, cz + s * (len * 0.34), rowSpan + sw - 0.04, 0.12, DUNNAGE);
        }
      }
      y += battenH;
    }
  }

  // Winter snow blanket resting cleanly atop the upper tier of sleepers.
  if (winter) {
    const topCount = tiers >= 5 ? perTier - 1 : perTier;
    const topSpan = (topCount - 1) * stepSpan + sw;
    const wSnow = alongX ? len + 0.06 : topSpan + 0.08;
    const dSnow = alongX ? topSpan + 0.08 : len + 0.06;
    box(mesh, cx, y + 0.015, y + 0.17, cz, wSnow, dSnow, SNOW);
  }
}

function windowUnit(mesh, wx, wy, wz, w, h, trimCol, winter, sideAxis = 0) {
  // sideAxis === 0 -> front wall (-z); -1 -> left gable (-x); +1 -> right gable (+x).
  if (sideAxis === 0) {
    box(mesh, wx, wy, wy + h, wz - 0.035, w, 0.04, WINDOW_PANE, 0.6);
    box(mesh, wx, wy + 0.02, wy + h - 0.02, wz - 0.075, 0.08, 0.04, trimCol);
    box(mesh, wx, wy + h * 0.5 - 0.04, wy + h * 0.5 + 0.04, wz - 0.075, w - 0.02, 0.04, trimCol);
    for (const s of [-1, 1]) {
      box(mesh, wx + s * (w * 0.5 + 0.06), wy, wy + h, wz - 0.065, 0.12, 0.10, trimCol);
    }
    box(mesh, wx, wy + h, wy + h + 0.12, wz - 0.08, w + 0.32, 0.14, trimCol);
    box(mesh, wx, wy - 0.12, wy, wz - 0.10, w + 0.34, 0.18, trimCol);
    if (winter) {
      box(mesh, wx, wy + 0.015, wy + 0.095, wz - 0.155, w + 0.30, 0.07, SNOW);
      box(mesh, wx, wy + h + 0.135, wy + h + 0.21, wz - 0.08, w + 0.30, 0.13, SNOW);
    }
  } else {
    const dir = sideAxis;
    box(mesh, wx + dir * 0.035, wy, wy + h, wz, 0.04, w, WINDOW_PANE, 0.6);
    box(mesh, wx + dir * 0.075, wy + 0.02, wy + h - 0.02, wz, 0.04, 0.08, trimCol);
    box(mesh, wx + dir * 0.075, wy + h * 0.5 - 0.04, wy + h * 0.5 + 0.04, wz, 0.04, w - 0.02, trimCol);
    for (const s of [-1, 1]) {
      box(mesh, wx + dir * 0.065, wy, wy + h, wz + s * (w * 0.5 + 0.06), 0.10, 0.12, trimCol);
    }
    box(mesh, wx + dir * 0.08, wy + h, wy + h + 0.11, wz, 0.14, w + 0.28, trimCol);
    box(mesh, wx + dir * 0.10, wy - 0.11, wy, wz, 0.18, w + 0.30, trimCol);
    if (winter) {
      box(mesh, wx + dir * 0.155, wy + 0.015, wy + 0.09, wz, 0.07, w + 0.28, SNOW);
    }
  }
}

// The chimney and its winter plume share a single anchor.
const HUTS = [0, 1].map(v => {
  const hx = v ? 2.35 : -2.35, hz = v ? 0.30 : 0.25, hd = v ? 3.60 : 3.50;
  const eaveY = 2.95, ridgeY = v ? 4.45 : 4.35, roofThick = 0.16;
  const slope = (ridgeY - eaveY) / (hd * 0.5);
  const flue = { x: hx + (v ? 1.35 : -1.25), z: hz + 0.65, y: ridgeY - slope * 0.65 + roofThick };
  return { hx, hz, hd, eaveY, ridgeY, roofThick, slope, flue };
});
export const hutFlue = variant => HUTS[variant].flue;

export function maintenance(mesh, winter, variant = 0) {
  const v = variant ? 1 : 0;

  // Hut position and palette.
  const { hx, hz, hd, eaveY, ridgeY, roofThick, slope, flue } = HUTS[v];
  const hw = v === 0 ? 4.80 : 4.90;

  const wallCol = v === 0 ? FALU_RED : NSB_OCHRE;
  const trimCol = TRIM_WHITE;
  const fasciaCol = v === 0 ? TRIM_WHITE : TRIM_DARK;
  const roofCol = v === 0 ? ROOF_SLATE : ROOF_DARK;
  const doorCol = v === 0 ? DOOR_GREEN : DOOR_BROWN;

  const zFront = hz - hd * 0.5;
  const zBack = hz + hd * 0.5;
  const plinthTop = 0.42;
  const halfD = hd * 0.5;

  // Stone foundation plinth sunk deep below the +z slope.
  box(mesh, hx, sinkY(hz, hd + 0.30, 0.70), plinthTop - 0.07, hz, hw + 0.24, hd + 0.24, STONE_PLINTH);
  box(mesh, hx, plinthTop - 0.07, plinthTop + 0.01, hz, hw + 0.30, hd + 0.30, STONE_CAP);

  // Main timber walls.
  box(mesh, hx, plinthTop + 0.01, eaveY, hz, hw, hd, wallCol);

  // Corner trim boards (hjørnekasser) slightly proud of wall faces, clear of top/bottom planes.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(
        mesh,
        hx + sx * (hw * 0.5 + 0.02),
        plinthTop + 0.02,
        eaveY - 0.02,
        hz + sz * (hd * 0.5 + 0.02),
        0.18,
        0.18,
        trimCol,
      );
    }
  }

  // Gable wall triangles at left and right ends, sitting cleanly under the roof deck.
  for (const sx of [-1, 1]) {
    const gx = hx + sx * (hw * 0.5);
    mesh.face([
      [gx, eaveY, zFront],
      [gx, eaveY, zBack],
      [gx, ridgeY, hz],
    ], wallCol);
  }

  // Pitched gable roof with generous overhangs, bargeboards, and ridge cap.
  const ovX = 0.42, ovZ = 0.46;
  const rX0 = hx - hw * 0.5 - ovX, rX1 = hx + hw * 0.5 + ovX;
  const eaveOutY = eaveY - slope * ovZ;

  for (const sz of [-1, 1]) {
    const zEdge = hz + sz * (halfD + ovZ);
    const under = [
      [rX0, ridgeY, hz],
      [rX1, ridgeY, hz],
      [rX1, eaveOutY, zEdge],
      [rX0, eaveOutY, zEdge],
    ];
    const over = under.map(([px, py, pz]) => [px, py + roofThick, pz]);
    prism(mesh, under, over, roofCol, 0,
      winter ? undefined : roofGrid(rX1 - rX0, Math.hypot(halfD + ovZ, ridgeY - eaveOutY)));

    // Eave fascia trim board along front/back edge.
    box(mesh, hx, eaveOutY - 0.05, eaveOutY + roofThick + 0.01, zEdge + sz * 0.03, hw + ovX * 2 + 0.04, 0.09, fasciaCol);

    // Gable bargeboards framing both ends of each roof slope.
    for (const sx of [-1, 1]) {
      const bx0 = sx < 0 ? rX0 - 0.07 : rX1;
      const bx1 = sx < 0 ? rX0 : rX1 + 0.07;
      const bInner = [
        [bx0, ridgeY - 0.08, hz],
        [bx0, ridgeY + roofThick + 0.02, hz],
        [bx0, eaveOutY + roofThick + 0.02, zEdge],
        [bx0, eaveOutY - 0.08, zEdge],
      ];
      const bOuter = bInner.map(([, py, pz]) => [bx1, py, pz]);
      prism(mesh, bInner, bOuter, fasciaCol);
    }

    if (winter) {
      hutSnow(mesh, rX0, rX1, ridgeY + roofThick, hz, halfD + ovZ, slope, sz);
    }
  }
  if (!winter) box(mesh, hx, ridgeY + roofThick - 0.04, ridgeY + roofThick + 0.10, hz, hw + ovX * 2 + 0.08, 0.24, roofCol);

  // Dark-iron stovepipe chimney with rain cap.
  const { x: chX, y: chRoofY, z: chZ } = flue;
  box(mesh, chX, chRoofY - 0.25, chRoofY + 0.86, chZ, 0.24, 0.24, IRON);
  box(mesh, chX, chRoofY + 0.86, chRoofY + 0.96, chZ, 0.42, 0.42, STEEL_DARK);
  if (winter) {
    box(mesh, chX, chRoofY + 0.95, chRoofY + 1.09, chZ, 0.40, 0.40, SNOW);
  }

  // Front facade: timber door, entrance steps, glowing window, and small exterior lamp.
  const doorSide = v === 0 ? 1 : -1;
  const doorX = hx + doorSide * 1.12;
  const winX = hx - doorSide * 1.05;
  const doorW = 1.02, doorH = 2.04;

  // Door leaf, trim frame, and brass handle.
  box(mesh, doorX, plinthTop + 0.01, plinthTop + doorH, zFront - 0.035, doorW, 0.05, doorCol);
  for (const s of [-1, 1]) {
    box(mesh, doorX + s * (doorW * 0.5 + 0.06), plinthTop + 0.01, plinthTop + doorH, zFront - 0.065, 0.12, 0.10, trimCol);
  }
  box(mesh, doorX, plinthTop + doorH, plinthTop + doorH + 0.12, zFront - 0.08, doorW + 0.34, 0.14, trimCol);
  box(mesh, doorX - doorSide * 0.34, plinthTop + 0.96, plinthTop + 1.10, zFront - 0.08, 0.10, 0.06, BRASS);

  // Two sturdy stone steps outside the door, cleanly separated and sunk into ground.
  const stepZ1 = zFront - 0.29;
  const stepZ2 = zFront - 0.72;
  box(mesh, doorX, sinkY(stepZ1, 0.48, 0.40), plinthTop + 0.01, stepZ1, 1.46, 0.48, STONE_CAP);
  box(mesh, doorX, sinkY(stepZ2, 0.36, 0.40), plinthTop * 0.52, stepZ2, 1.38, 0.36, STONE_PLINTH);

  // Small protective braced door canopy on variant 1.
  if (v === 1) {
    const canY = plinthTop + doorH + 0.16;
    const canHalfW = 0.76;
    const canOver = [
      [doorX - canHalfW, canY + 0.24, zFront - 0.02],
      [doorX + canHalfW, canY + 0.24, zFront - 0.02],
      [doorX + canHalfW, canY - 0.02, zFront - 0.74],
      [doorX - canHalfW, canY - 0.02, zFront - 0.74],
    ];
    const canUnder = canOver.map(([px, py, pz]) => [px, py - 0.10, pz]);
    prism(mesh, canUnder, canOver, roofCol);
    for (const s of [-1, 1]) {
      mesh.beam(
        [doorX + s * 0.64, canY - 0.50, zFront - 0.04],
        [doorX + s * 0.64, canY - 0.04, zFront - 0.60],
        0.10,
        fasciaCol,
      );
    }
    if (winter) {
      const cSnowB = canOver.map(([px, py, pz]) => [px, py - 0.015, pz]);
      const cSnowT = canOver.map(([px, py, pz]) => [px, py + 0.15, pz]);
      prism(mesh, cSnowB, cSnowT, SNOW);
    }
  } else if (winter) {
    box(mesh, doorX, plinthTop + doorH + 0.135, plinthTop + doorH + 0.21, zFront - 0.08, doorW + 0.30, 0.13, SNOW);
  }

  // Front glowing window (wider double-sash on variant 1) + gable side window.
  const winW = v === 0 ? 1.12 : 1.32;
  const winH = 1.06;
  const winY = plinthTop + 0.88;
  windowUnit(mesh, winX, winY, zFront, winW, winH, trimCol, winter, 0);

  const gableSide = v === 0 ? 1 : -1;
  windowUnit(mesh, hx + gableSide * (hw * 0.5), plinthTop + 0.96, hz - 0.10, 0.82, 0.90, trimCol, winter, gableSide);

  // Small exterior wall lamp centered cleanly in the wall bay between door and window:
  // iron hood, bright bulb (glow = 1), and subtle light pools (glow = 0.14) matched to
  // underlying colors so they blend in daylight and warm softly at dusk.
  const lampX = v === 0 ? -2.29 : 2.28;
  const lampY = plinthTop + 1.88;
  const lampZ = zFront - 0.22;
  box(mesh, lampX, lampY + 0.10, lampY + 0.18, zFront - 0.14, 0.12, 0.24, IRON);
  box(mesh, lampX, lampY + 0.04, lampY + 0.12, lampZ, 0.28, 0.28, IRON);
  box(mesh, lampX, lampY - 0.10, lampY + 0.04, lampZ, 0.16, 0.16, LAMP_BULB, 1.0);

  // Subtle warm light pool on wall directly beneath the lamp (base color = wallCol).
  const pw = 0.38, ph = 0.92;
  mesh.face([
    [lampX - pw * 0.5, lampY - 0.14, zFront - 0.025],
    [lampX + pw * 0.5, lampY - 0.14, zFront - 0.025],
    [lampX + pw * 0.62, lampY - 0.14 - ph, zFront - 0.025],
    [lampX - pw * 0.62, lampY - 0.14 - ph, zFront - 0.025],
  ], wallCol, 0.14);

  // Subtle warm light pool on top entrance step (matches snow in winter or stone in summer).
  const stepPoolCol = winter ? SNOW : STONE_CAP;
  const stepPoolY = winter ? plinthTop + 0.095 : plinthTop + 0.03;
  if (winter) {
    box(mesh, doorX, plinthTop + 0.02, plinthTop + 0.08, stepZ1, 1.38, 0.42, SNOW);
  }
  mesh.face([
    [doorX - 0.54, stepPoolY, stepZ1 - 0.16],
    [doorX + 0.54, stepPoolY, stepZ1 - 0.16],
    [doorX + 0.54, stepPoolY, stepZ1 + 0.16],
    [doorX - 0.54, stepPoolY, stepZ1 + 0.16],
  ], stepPoolCol, 0.14);

  // Carefully stacked railway sleepers beside the hut + minor trackside detail.
  if (v === 0) {
    // Main 4-tier stack of long sleepers along x + companion 3-tier end-on stack.
    sleeperStack(mesh, 3.05, 0.55, 4, 3, true, winter, 1);
    sleeperStack(mesh, 6.25, 0.45, 3, 4, false, winter, 5);
    // Pair of spare rail sections resting neatly on two low sleeper blocks in front.
    const rZ = -1.45;
    for (const bx of [2.15, 4.45]) {
      box(mesh, bx, sinkY(rZ, 0.82, 0.35), 0.18, rZ, 0.26, 0.82, SLEEPERS[0]);
    }
    for (const dz of [-0.20, 0.20]) {
      box(mesh, 3.30, 0.18, 0.34, rZ + dz, 3.60, 0.11, RAIL_STEEL);
    }
  } else {
    // Stepped 5-tier sleeper stack on the left + perpendicular 3-tier companion stack.
    sleeperStack(mesh, -3.15, 0.50, 5, 3, true, winter, 3);
    sleeperStack(mesh, -6.30, 0.40, 3, 4, false, winter, 7);
    // Sturdy trackside tool & oil chest on timber blocks clear of the right eave.
    const cX = 6.25, cZ = 0.55;
    const cG = groundY(cZ);
    box(mesh, cX, sinkY(cZ, 0.90, 0.45), cG + 0.14, cZ, 1.56, 0.86, DUNNAGE);
    box(mesh, cX, cG + 0.14, cG + 0.96, cZ, 1.48, 0.78, TRIM_DARK);
    box(mesh, cX, cG + 0.96, cG + 1.08, cZ, 1.58, 0.88, ROOF_DARK);
    if (winter) {
      box(mesh, cX, cG + 1.095, cG + 1.22, cZ, 1.54, 0.84, SNOW);
    }
  }
}
