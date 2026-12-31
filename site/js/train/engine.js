// The train window: a first class seat, and a country going by outside. The
// cabin is a still picture with the glass cut out of it (the seat never moves
// relative to the window, so drawing it live would buy nothing; cabins.js),
// laid over a WebGL canvas a hair larger than the glass. As the train rides, the
// picture shifts over the canvas (ride.js), and the canvas itself lies still.
//
// createTrain() answers once a first frame is on the canvas, or null when this
// board cannot show it, and the caller puts up something else. Whoever creates
// one owns it and must stop() it; as a backstop it also stops itself as soon as
// its host leaves the page, because the settings preview is closed by
// removing it (a tap, or Escape) from places that know nothing of a GPU.

import { PLATE_ASPECT } from './atlas.js';
import { CABINS, MOON_COLUMNS, loadCabin } from './cabins.js';
import { buildNoise, mips, sampleNoise, SIZE } from './noise.js';
import { LAND_FROM, LAND_TO, LAND_GRID, MIRROR_GRID, GRID_PERIOD, gridSpacing, spruceTerrain, landGap, ROUTES, ARM, OCTAVES, HALF_FOV, BROW, WOOD_TO, MAX_FLOCK, CARD_FLOATS, STAND_FLOATS, STRIP_FLOATS, FALL_FLOATS, WOOD_FLOATS, createScenery, railwayAt, arm, passage, shelterShade, wood, wooded, armsNear, lift, cloudBank, KEEPS, landHeight } from './scenery.js';
import { WILD_FLOATS, buildWildlife, flight, headAngle, surfacing } from './wildlife.js';
import { RAIL_FLOATS, buildRailway, stationSigns } from './railway.js';
import { CLOCK_AXLES } from './stations.js';
import { SPEED, FARTHEST, ride, travel } from './ride.js';
import { stationHour, morningLight, moodNow, moodName, lampsDue, snowLies, lookFor, auroraAt } from './light.js';
import { createPacer, stepsFor } from './pacer.js';
import { trainBarred, openContext, trainFalls, beginRun, largePictures, ridePace } from './board.js';
import { growTrees, TREE_FLOATS, CUT_HEIGHT, RIDGES } from './trees.js';
import { raiseHomes, raiseBoats, HOME_FLOATS, HOUSE_SHEETS, MOORING } from './homes.js';
import { crossings, meteor } from './crossings.js';
import { CLIMB, high, offers } from './plateau.js';
import { GORGE_FLOATS, GORGE_REACH, RIVER_FLOATS, FOAM_SIZE, buildGorge, gorgeHeight } from './gorge.js';
import { plans, routeLift, VALLEY_HALF, VALLEY_PAD } from './valley.js';
import { buildFarm, FARM_FLOATS, STRIP } from './farm.js';
import { trainSound } from './sound.js';
import { beacon } from './signals.js';
import * as S from './shaders.js';

// Of the time between frames, how long the shutter is open. A board's browser
// drops a few frames every eight seconds (its clock and the panel's differ a
// little), and a longer smear on the frame after each gap hides the step.
const shutter = (dt) => (dt > 0.025 ? 0.95 : 0.6);
const TILT = 0.0018; // how far a push of the track tilts the carriage, in radians: some three pixels of the view on a full screen
const HEAVE = 0.025; // and lifts it, in metres: felt up close
// Round the glass, how much more of the view is drawn than shows, as shares of the
// picture's width and height: the window shifts over it. And how much larger than
// the screen the picture is, so that no edge of it shows either.
const SPARE = [FARTHEST[0] + 0.001, FARTHEST[1] * PLATE_ASPECT + 0.001];
const ROOMY = 1 / (1 - 2 * Math.max(...SPARE));
const ART = 'assets/train/';
const DINGHY = [MOORING];
const SHARPEST = 1.25; // canvas pixels to a CSS one, at most, where the screen has them: more is lost in the motion, and costs smoothness
// Snow hangs in the air and the train runs through it: distance and cell size,
// metres. The near ones say how fast the train goes, the far ones how deep the air is.
const FLAKES = [[9, 1.7], [14, 1.7], [21, 1.9], [31, 2.3], [46, 3.0], [70, 4.2]];
const MOON = [-0.31, 0.232], MOON_SIZE = 0.012; // where the sky hangs it (shaders.js): across and up, a metre off
// Project each crest along the moon rays onto the plane through the
// cutting's centre. The table columns and these points both run left to right.
const SKYLINES = Object.fromEntries(Object.entries(RIDGES).map(([name, points]) => [
  name, points.map(([x, y, z]) => [(x + MOON[0] * z) / CUT_HEIGHT, (y + MOON[1] * z) / CUT_HEIGHT]),
]));
const ROWS_OUT = 240;
const SINK = 0.92, WIND = -0.35; // metres a second
// How far a flake goes by in a frame: all of it, whatever the shutter does, and
// no more, or every flake would flash long whenever a frame came late.
export const flakeRun = (dt, speed = SPEED) => (speed + WIND) * Math.min(dt, 0.04);
const ORDINARY = 0.508; // the share of the screen an ordinary window takes
const SKIES = { norway: 'sky-no' };

// Why this board will not be asked again before the page reloads: a model that
// cannot, no WebGL2, a software renderer, or a run that could not keep pace at
// the lowest setting.
// A lost context is weather rather than climate, so it takes three, and between
// them the view stays off the screen for a while: a browser may refuse any new
// context just after a GPU reset, and that refusal is no verdict on the board.
let blocked = trainBarred() ? 'model' : null;
let losses = 0;
let calmAt = 0;
const CALM_MS = 60 * 1000;
function lose() {
  if (Date.now() < calmAt) return; // one reset takes the preview and the view under it: one loss
  calmAt = Date.now() + CALM_MS;
  if (++losses >= 3) blocked = 'context lost';
}
export const trainBlocked = () => blocked;

// Only the last of these draws; two at once would halve each other's pace. The
// settings preview (`front`) covers the screensaver, so it stays last even when
// the schedule starts a screensaver underneath it.
const running = [];

// A picture that never answers must not hold the screen's search open.
const PICTURE_MS = 20000;
function picture(name, timeout = PICTURE_MS) {
  const img = new Image();
  img.src = `${ART}${name}.webp`;
  let timer;
  return Promise.race([
    img.decode(),
    new Promise((_, no) => { timer = setTimeout(() => no(new Error('picture timed out')), timeout); }),
  ]).then(() => img).finally(() => clearTimeout(timer));
}

// Compiles in parallel where the driver can: link everything first, ask after.
function buildPrograms(gl, winter, sources) {
  const made = Object.entries(sources).map(([key, { vert, frag }]) => {
    const p = gl.createProgram();
    const parts = [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]].map(([type, text]) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, S.inSeason(text, winter)); gl.compileShader(s); gl.attachShader(p, s);
      return s;
    });
    gl.linkProgram(p);
    return { key, p, parts };
  });
  const out = {};
  for (const { key, p, parts } of made) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`train ${key}: ${parts.map((s) => gl.getShaderInfoLog(s)).join(' ')}${gl.getProgramInfoLog(p)}`);
    }
    parts.forEach((s) => gl.deleteShader(s));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
      u[name] = gl.getUniformLocation(p, name);
    }
    out[key] = { p, u };
  }
  return out;
}

function imageTexture(gl, img, { repeat = false, both = false, premultiply = false } = {}) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, both ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  return t;
}

// The line is endless. Repaint the same little plate as each kilometre
// comes into range, showing the last three figures of its position along the line.
function kilometrePlate(gl) {
  let canvas, texture, last;
  return (km) => {
    if (last === km) return texture;
    last = km;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = 192; canvas.height = 150;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#52534f'; ctx.fillRect(0, 0, 192, 150);
    ctx.fillStyle = '#282c2c'; ctx.fillRect(1, 1, 190, 118);
    ctx.fillStyle = '#e8e4cf'; ctx.fillRect(7, 7, 178, 106);
    ctx.fillStyle = '#202225'; ctx.font = 'bold 108px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(String((km % 1000 + 1000) % 1000).padStart(3, '0'), 96, 99, 156);
    ctx.fillStyle = '#84827a';
    for (const x of [11, 176]) for (const y of [11, 104]) ctx.fillRect(x, y, 5, 5);
    if (!texture) texture = imageTexture(gl, canvas);
    else {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    return texture;
  };
}

function noiseTexture(gl, levels) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  levels.forEach((data, level) =>
    gl.texImage2D(gl.TEXTURE_2D, level, gl.RGBA16F, SIZE >> level, SIZE >> level, 0, gl.RGBA, gl.FLOAT, data));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  return t;
}

export { gridSpacing, GRID_PERIOD };
const LAND_PAD = 0.04;
// One contiguous draw per 128 m of travel, in original triangle order.
// Include half a step on each side, the carriage motion and the maximum
// lateral bend in gorgeAt(). Keep the full mesh for views outside the bins.
export const GORGE_STEP = 128;
export function gorgeIndices({ at, index }) {
  // gorgeInView tests the centre of a 20 m scenery step. Cover both
  // ends so the approach never switches back to the full mesh.
  const bins = new Map(), edge = Math.round((GORGE_REACH + 10) / GORGE_STEP);
  const first = new Int8Array(index.length / 3), last = new Int8Array(first.length);
  let length = index.length;
  for (let i = 0; i < first.length; i++) {
    let left = Infinity, right = -Infinity;
    for (let j = 0; j < 3; j++) {
      const v = index[3 * i + j] * GORGE_FLOATS;
      const reach = GORGE_STEP / 2 + 1 + (HALF_FOV * (1 + LAND_PAD) + 0.10) * at[v + 2];
      left = Math.min(left, at[v] - reach);
      right = Math.max(right, at[v] + reach);
    }
    first[i] = Math.max(-edge, Math.ceil(left / GORGE_STEP));
    last[i] = Math.min(edge, Math.floor(right / GORGE_STEP));
    length += 3 * Math.max(0, last[i] - first[i] + 1);
  }
  const elements = new Uint16Array(length);
  elements.set(index);
  let end = index.length;
  for (let k = -edge; k <= edge; k++) {
    const start = end;
    for (let i = 0; i < first.length; i++) {
      if (k < first[i] || k > last[i]) continue;
      elements[end++] = index[3 * i]; elements[end++] = index[3 * i + 1]; elements[end++] = index[3 * i + 2];
    }
    bins.set(k, { count: end - start, offset: start * elements.BYTES_PER_ELEMENT });
  }
  return { elements, bins };
}

// A scissor saves fragments, but still transforms every branch. Pack the
// trees the remaining water can see into spare instance space once per
// scenery update. Runs are new each step. Keep the full run if space is tight.
export function mirrorStands({ sea, stands, runs, standCount }) {
  let end = standCount;
  if (!sea || (sea[0] <= -HALF_FOV && sea[1] >= HALF_FOV)) return end;
  for (const run of runs) {
    if (run.name.startsWith('near') || (end + run.count) * STAND_FLOATS > stands.length) continue;
    const start = end;
    for (let i = run.from; i < run.from + run.count; i++) {
      const j = i * STAND_FLOATS, x = stands[j] - 10, d = stands[j + 2];
      // Half the step, roll and a full tree height for the crown in both axes.
      const reach = 10 + LAND_PAD * d + stands[j + 3];
      if (x + reach < sea[0] * d || x - reach > sea[1] * d) continue;
      stands.copyWithin(end++ * STAND_FLOATS, j, j + STAND_FLOATS);
    }
    if (end - start === run.count) end = start;
    else run.reflected = { from: start, count: end - start };
  }
  return end;
}

// Neighbouring rows share columns only at one spacing, so where it widens a new
// band starts, two rows early: the overlap is the same land and leaves no gap.
export function landGrid(cols, rows, near, far) {
  const out = (r) => near * (far / near) ** (r / rows);
  const gapAt = (r) => landGap(out(r), cols);
  const at = [], index = [], outer = [];
  let lines = 0;
  for (let r = 0; r <= rows;) {
    const gap = gapAt(r), start = Math.max(0, r - 2);
    let end = r;
    while (end < rows && gapAt(end + 1) === gap) end++;
    for (let q = start; q <= end; q++, lines++) {
      const d = out(q), edge = out(q + 1) * HALF_FOV * (1 + LAND_PAD);
      for (let c = 0; c <= cols; c++) {
        at.push(c - cols / 2 + 1, d, gap);
        if (q === end || c === cols) continue;
        const a = lines * (cols + 1) + c, b = a + cols + 1;
        // The whole quad can slide left by one spacing (mod in LAND).
        // Keep both triangles if either can reach the wider, farther row.
        const x = (c - cols / 2 + 1) * gap;
        const list = x + gap < -edge || x - gap > edge ? outer : index;
        list.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    r = end + 1;
  }
  return { at: new Float32Array(at), index: new Uint32Array(index.concat(outer)), count: index.length };
}

// A sheet running straight out from the window: rows of (distance, height).
function sheet(profile) {
  const at = [];
  for (let i = 0; i + 1 < profile.length; i++) {
    const [d0, y0] = profile[i], [d1, y1] = profile[i + 1], w = HALF_FOV * 1.04;
    at.push(-w, d0, y0, w, d0, y0, -w, d1, y1, w, d0, y0, w, d1, y1, -w, d1, y1);
  }
  return new Float32Array(at);
}

const frac = (v) => v - Math.floor(v);

// Only one season of immutable CPU data, shared by preview and live rides.
// Every WebGL object and all moving scenery still belong to a single view.
let cached = null, releaseCache;
function landscape(route, winter) {
  // Cover quick restarts and preview handoffs without pinning the upload
  // buffers for the lifetime of an all-day ride.
  clearTimeout(releaseCache);
  releaseCache = setTimeout(() => { cached = null; }, 60000);
  if (cached?.route === route && cached.winter === winter) return cached;
  const grid = (dimensions) => landGrid(...dimensions, LAND_FROM, LAND_TO);
  cached = {
    route, winter, levels: mips(buildNoise()), models: growTrees(winter), railway: buildRailway(winter), wildlife: buildWildlife(winter),
    homes: raiseHomes(winter ? `${route}-winter` : route), fleet: raiseBoats(),
    farms: plans.map(plan => buildFarm(plan, winter)),
    land: grid(LAND_GRID), mirror: grid(MIRROR_GRID),
  };
  cached.gorge = buildGorge(cached.levels[0]);
  return cached;
}

function createRenderer(gl, route, art, winter, still) {
  const { eye, horizon } = ROUTES[route];
  const source = landscape(route, winter), noise = source.levels[0];
  const prog = buildPrograms(gl, winter, { sky: S.SKY, ...(!still && { shelter: S.SHELTER }), bridge: S.BRIDGE, land: S.LAND, landMirror: S.LAND_MIRROR, spires: S.SPIRES, ground: S.GROUND, railway: S.RAILWAY, wildlife: S.WILDLIFE, blow: S.BLOW, woods: S.WOODS, water: S.WATER, trees: S.TREES, houses: S.HOUSES, signals: S.SIGNALS, cards: S.CARDS, strips: S.STRIPS, falls: S.FALLS, farm: S.FARM, gorge: S.GORGE, gorgeMirror: S.GORGE_MIRROR, river: S.RIVER, shutter: S.SHUTTER, ...(winter && { flakes: S.FLAKES }) });
  const tex = {
    noise: noiseTexture(gl, source.levels),
    day: imageTexture(gl, art.day, { repeat: true }), gold: imageTexture(gl, art.gold, { repeat: true }),
    atlas: imageTexture(gl, art.atlas, { premultiply: true }), glow: imageTexture(gl, art.glow),
    foliage: imageTexture(gl, art.foliage), canopy: imageTexture(gl, art.canopy, { repeat: true, both: true }),
    rock: imageTexture(gl, art.rock, { repeat: true, both: true }),
    berry: imageTexture(gl, art.berry, { repeat: true, both: true }), heath: imageTexture(gl, art.heath, { repeat: true, both: true }),
    cottage: art.cottage && imageTexture(gl, art.cottage),
    walls: imageTexture(gl, art.walls), panes: imageTexture(gl, art.panes), hulls: imageTexture(gl, art.hulls), ports: imageTexture(gl, art.ports),
    grass: imageTexture(gl, art.grass, { repeat: true, premultiply: true }),
  };
  tex.foam = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex.foam);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ...FOAM_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.gorge.foam);
  gl.generateMipmap(gl.TEXTURE_2D);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) for (const [t, most] of [...[tex.canopy, tex.foam, tex.atlas, tex.foliage, tex.grass, tex.walls, tex.panes, tex.hulls, tex.cottage].filter(Boolean).map((t) => [t, 4]), ...(winter ? [] : [[tex.berry, 2], [tex.heath, 2]])]) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, most);
  }

  // The other passes share units 0 through 4. Leave the cottage sheet on 5.
  gl.activeTexture(gl.TEXTURE0 + 5);
  gl.bindTexture(gl.TEXTURE_2D, tex.cottage || tex.walls);
  gl.useProgram(prog.houses.p);
  gl.uniform1i(prog.houses.u.uCottage, 5);
  gl.activeTexture(gl.TEXTURE0);

  const buffer = (data, kind = gl.ARRAY_BUFFER, use = gl.STATIC_DRAW) => {
    const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, data, use); return b;
  };
  const vao = (fill) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); fill(); gl.bindVertexArray(null); return v; };
  const flat = (profile) => {
    const data = sheet(profile);
    return { count: data.length / 3, vao: vao(() => { buffer(data); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); }) };
  };
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), smoothed = samples > 1;
  // The hills face the window, so they can do without the costlier filtering the
  // level water and fields need.
  const flatNoise = gl.createSampler();
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.samplerParameteri(flatNoise, k, v);
  const empty = gl.createVertexArray();
  const slopes = ({ at, index, count }) => {
    return { count, full: index.length, vao: vao(() => {
      buffer(at); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      buffer(index, gl.ELEMENT_ARRAY_BUFFER);
    }) };
  };
  // Where a spruce may stand on a hill that turns away: rows out from the window, from
  // the nearest shore, each spaced so its trees stay where they are as the train goes by.
  const spires = (() => {
    const at = [];
    for (let d = 226; d < 2800; d *= 1.046) {
      const gap = gridSpacing(Math.max(3, 2 * d * HALF_FOV * 1.04 / 270)), half = Math.ceil(d * HALF_FOV * 1.04 / gap) + 1;
      for (let c = -half; c <= half; c++) at.push(c, d, gap);
    }
    return { count: at.length / 3, vao: vao(() => { buffer(new Float32Array(at)); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 1); }) };
  })();
  const land = slopes(source.land), landSeen = slopes(source.mirror); // ripples hide the difference
  const ground = flat([[18, 3.9], [27, 3.9], [33, 3.3], [40, 2.2], [47, -0.6]]);
  const water = flat([[40, 0], [WOOD_TO, 0], [640, 0], [9400, 0]]);

  // Keep only draw ranges in the live renderer. Capturing source in either
  // closure would pin every landscape upload buffer after the cache expires.
  const railRuns = source.railway.runs;
  const uploadRailway = (at) => vao(() => {
    buffer(at);
    [[3, 0], [4, 3], [2, 7]].forEach(([size, offset], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, RAIL_FLOATS * 4, offset * 4);
    });
  });
  const railway = uploadRailway(source.railway.at);
  const wildRuns = source.wildlife.runs;
  const wildlife = vao(() => {
    buffer(source.wildlife.at);
    buffer(source.wildlife.index, gl.ELEMENT_ARRAY_BUFFER);
    [[4, 0], [3, 4], [3, 7]].forEach(([size, offset], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, WILD_FLOATS * 4, offset * 4);
    });
  });
  const farms = source.farms.map(({ at, index, offsets }) => ({
    offsets, vao: vao(() => {
      buffer(at); buffer(index, gl.ELEMENT_ARRAY_BUFFER);
      for (let i = 0; i < FARM_FLOATS / 3; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, FARM_FLOATS * 4, i * 12);
      }
    }),
  }));
  const canyon = { count: source.gorge.index.length };
  canyon.vao = vao(() => {
    buffer(source.gorge.at);
    const { elements, bins } = gorgeIndices(source.gorge);
    canyon.bins = bins;
    buffer(elements, gl.ELEMENT_ARRAY_BUFFER);
    [[3, 0], [3, 3], [3, 6]].forEach(([size, offset], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, GORGE_FLOATS * 4, offset * 4);
    });
  });
  const river = { count: source.gorge.flow.length, vao: vao(() => {
    buffer(source.gorge.river);
    buffer(source.gorge.flow, gl.ELEMENT_ARRAY_BUFFER);
    [[3, 0], [2, 3], [3, 5]].forEach(([size, offset], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, RIVER_FLOATS * 4, offset * 4);
    });
  }) };
  const models = source.models, plate = kilometrePlate(gl);
  // Pine and birch share one mesh on both banks. Spruce have a separate one up close.
  const FOREST = Object.keys(models).filter((k) => /^(pine|birch)/.test(k));
  const crossing = crossings(noise);
  let section, track;
  const kinds = [...Object.keys(models), ...FOREST.map((k) => `near-${k}`)];
  kinds.sort((a, b) => b.startsWith('near') - a.startsWith('near'));
  const tips = {};
  if (winter) for (const [name, model] of Object.entries(models)) {
    if (model.tips && name.startsWith('near')) tips[name] = model.tips;
  }
  const scenery = createScenery(route, noise, winter, kinds, tips);
  // At most one cottage yard is in view. Compute one head rotation per
  // animal, keeping the trigonometry out of the shared tree shader.
  const nods = new Float32Array(MAX_FLOCK * 2);
  const standing3d = buffer(scenery.view.stands, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
  const trees = Object.fromEntries(Object.entries(models).map(([name, { at, index }]) => [name, { count: index.length, vao: vao(() => {
    buffer(at);
    [[3, 0], [3, 3], [2, 6], [4, 8]].forEach(([n, from], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, TREE_FLOATS * 4, from * 4); });
    buffer(index, gl.ELEMENT_ARRAY_BUFFER);
    for (const i of [4, 5]) { gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); }
  }) }]));
  for (const k of FOREST) trees[`near-${k}`] = trees[k];
  const homes = { ...source.homes }, fleet = { ...source.fleet };
  for (const built of [homes, fleet]) built.vao = vao(() => {
    buffer(built.at);
    [[3, 0], [3, 3], [2, 6]].forEach(([n, from], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, HOME_FLOATS * 4, from * 4); });
    if (built.lighting) {
      buffer(built.lighting);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 2, gl.UNSIGNED_BYTE, true, 0, 0);
    }
  });
  const quad = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const instanced = (data, floats, attrs, square = true) => {
    const live = { };
    live.vao = vao(() => {
      if (square) { buffer(quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); }
      live.buf = buffer(data, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
      for (let i = 0; i < attrs; i++) {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, floats * 4, i * 16);
        gl.vertexAttribDivisor(i + 1, 1);
      }
    });
    return live;
  };
  // Cards and strips always start at zero. Their VAOs already point there.
  const drawRun = (live, count, corners = 4) => {
    if (count <= 0) return;
    gl.bindVertexArray(live.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, corners, count);
  };
  function upload(buf, data, length) {
    if (!length) return; // WebGL2 takes zero to mean the entire array
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, length);
  }
  const cards = instanced(scenery.view.cards, CARD_FLOATS, 3);
  const falls = { };
  falls.vao = vao(() => {
    falls.buf = buffer(scenery.view.falls, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, FALL_FLOATS * 4, i * 16); }
  });
  const woods = { };
  woods.vao = vao(() => {
    buffer(scenery.view.woodIndices, gl.ELEMENT_ARRAY_BUFFER);
    woods.buf = buffer(scenery.view.woods, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, WOOD_FLOATS * 4, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, WOOD_FLOATS * 4, 16);
  });
  const movers = instanced(scenery.view.movers, CARD_FLOATS, 3);
  const strips = instanced(scenery.view.strips, STRIP_FLOATS, 3, false); // its corners are counted, not listed

  let width = 0, height = 0, proj = [1, 1, 0];
  // The reflection is at half size, and sampled twice: a trunk is a pixel wide in it, and
  // would blink. (Four times cost a Desk Pro 5 late frames in 8 s, for little more.)
  const seen = { fbo: gl.createFramebuffer(), tex: gl.createTexture(), w: 0, h: 0, raw: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer() };

  // The view is drawn many-sampled, then settled into plain pictures (colour,
  // and distance) for the shutter to read.
  const raw = { fbo: gl.createFramebuffer(), color: gl.createRenderbuffer(), depth: gl.createRenderbuffer() };
  const flatView = { fbo: gl.createFramebuffer(), color: gl.createTexture(), depth: gl.createTexture() };
  const target = (texture, format, kind, w, h, type, filter) => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, kind, type, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  };
  const whole = (what) => {
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(`train ${what} target refused`);
  };

  const sampled = ({ color, depth }, w, h, times) => {
    for (const [rb, format, at] of [[color, gl.RGBA8, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, smoothed ? times : 0, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, rb);
    }
  };

  function resize(w, h) {
    if (w === width && h === height) return;
    width = w; height = h;
    gl.canvas.width = w; gl.canvas.height = h;
    const slope = 2 * HALF_FOV * h / w; // the whole glass, as rise over run
    const top = horizon * slope;
    proj = [1 / HALF_FOV, 2 / slope, (2 * top - slope) / slope];
    gl.bindFramebuffer(gl.FRAMEBUFFER, raw.fbo);
    sampled(raw, w, h, samples);
    whole('view');
    target(flatView.color, gl.RGBA8, gl.RGBA, w, h, gl.UNSIGNED_BYTE, gl.LINEAR);
    target(flatView.depth, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, w, h, gl.UNSIGNED_INT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, flatView.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, flatView.color, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, flatView.depth, 0);
    whole('shutter');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    seen.w = Math.max(2, w >> 1); seen.h = Math.max(2, h >> 1);
    target(seen.tex, gl.RGBA8, gl.RGBA, seen.w, seen.h, gl.UNSIGNED_BYTE, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, seen.raw);
    sampled(seen, seen.w, seen.h, 2);
    whole('reflection');
    gl.bindFramebuffer(gl.FRAMEBUFFER, seen.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, seen.tex, 0);
    whole('water');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  const octaves = new Float32Array(40), arms = new Float32Array(28), highs = new Float32Array(14);
  let spruceCell, plateauCell;

  // How hard it is snowing at this point of the line, 0 to 1: showers a few
  // minutes long with clear sky between, for the northern lights.
  const snowing = (x) => Math.min(1, Math.max(0, sampleNoise(noise, x / 150000, 0.37) * 6 - 0.1));

  // The moonlight on the table, column by column. What the light has to pass on
  // its way in is what stands before the moon in the glass, so the table goes
  // dark as the moon does. A shadow really crosses it in a sixth of a second;
  // the columns are spread so that it can be seen to.
  let ridge = 0, highest = 0, looked = -1, open = 1; // -1: not looked yet tonight
  const slopeAt = (x, above, row) => {
    const d = LAND_FROM * (LAND_TO / LAND_FROM) ** (row / (ROWS_OUT - 1));
    const at = x + MOON[0] * d, land = landHeight(noise, at, d);
    return ((scenery.view.gorge ? Math.max(land, gorgeHeight(noise, at, d)) : land) - above) / d;
  };
  function moonlight(x, above, bank, shift, mood, fall, passed, transmission) {
    const lit = Array(MOON_COLUMNS).fill(0);
    const much = Math.max(0, mood.night * 2 - 1) * (1 - 0.8 * fall) * transmission;
    // How much of it a mountain leaves: a few rows of the land a frame, all of
    // them within half a second, or at once as the moon comes out
    // and in a view that stands still.
    if (much <= 0) looked = -1;
    else {
      const whole = !passed || looked < 0;
      if (whole) ridge = looked = 0;
      for (let n = whole ? ROWS_OUT : 8; n > 0; n--) {
        ridge = Math.max(ridge, slopeAt(x, above, looked));
        if (++looked === ROWS_OUT) { highest = ridge; ridge = looked = 0; }
      }
      const left = Math.min(1, Math.max(0, (MOON[1] + MOON_SIZE - highest) / (2 * MOON_SIZE)));
      open = whole ? left : open + (left - open) * (1 - Math.exp(-0.5 * passed));
    }
    if (much * open < 0.002) return lit;
    const { stands, runs } = scenery.view;
    lit.fill(much * open);
    for (const { name, from, count } of runs) {
      if (!name.startsWith('near')) continue;
      const crest = SKYLINES[name];
      const fir = name.includes('spruce') || name.includes('mid'), thin = !fir && !name.includes('pine');
      for (let i = from; i < from + count; i++) {
        const at = i * STAND_FLOATS, d = stands[at + 2], h = stands[at + 3];
        const off = stands[at] + shift - MOON[0] * d;
        const up = (bank + MOON[1] * d - stands[at + 1]) / h; // where on the tree the moon stands, 0 its foot, 1 its tip
        if (crest) {
          let j = 1;
          for (let k = 0; k < MOON_COLUMNS; k++) {
            const ray = ((k / (MOON_COLUMNS - 1) - 0.5) * 4.5 - off) / h;
            if (ray < crest[0][0]) continue;
            while (j < crest.length && ray > crest[j][0]) j++;
            if (j === crest.length) break;
            const [a, low] = crest[j - 1], [b, high] = crest[j];
            const edge = low + (high - low) * (ray - a) / (b - a);
            lit[k] *= Math.min(1, Math.max(0, 0.5 + (up - edge) * h / (2 * MOON_SIZE * d)));
          }
          continue;
        }
        if (h < 5 || up > 1) continue;
        const crown = Math.min(1, Math.max(0, (up - 0.3) / 0.1)); // 0 its bare trunk, 1 its branches
        const wide = fir ? 0.05 + 0.2 * h * (1 - up) : 0.2 + crown * 0.24 * h * Math.sqrt(1 - up);
        if (Math.abs(off) > wide + 4) continue;
        const dark = (0.94 - (thin ? crown * (winter ? 0.34 : 0.09) : 0)) * Math.min(1, (1 - up) * 8);
        for (let k = 0; k < MOON_COLUMNS; k++) {
          const past = Math.abs(off - (k / (MOON_COLUMNS - 1) - 0.5) * 4.5) - wide;
          lit[k] *= 1 - dark * Math.min(1, Math.max(0, 0.5 - past / 1.2));
        }
      }
    }
    return lit;
  }

  // `moved` is how far the train goes while the shutter is open, in metres. It
  // follows the last frame's real length, so a refresh the screen skips is
  // bridged by a longer smear.
  function draw(x, clock, mood, moved = 0, passed = 0, fall = winter ? snowing(x) : 0, { lift: rise, tip, across, down, yaw = 0, lean = 0 }, spill, pane, speed, boatOrigin, hour, morning) {
    const look = lookFor(route, mood);
    look.thick *= 1 + 2.6 * fall;
    const aurora = auroraAt(clock);
    // A veil of high cloud moves over the disc. Sample the same field at
    // its centre for the light falling through the window and on the fjord.
    const drift = frac(clock / 370);
    const veil = mood.night ? Math.min(1, Math.max(0, 2.5 * sampleNoise(noise, drift, 0.31) + 0.14)) : 0;
    const lights = mood.night * (1 - fall) * aurora; // the lights overhead catch the snow a little
    look.amb[1] += 0.058 * lights; look.amb[2] += 0.024 * lights;
    if (veil) for (let i = 0; i < 3; i++) look.sun[i] *= 1 - 0.25 * veil * mood.night;
    if (winter) look.water = look.water.map((v) => v * 0.8);
    const span = crossing(x), streak = !still && mood.night > 0 ? meteor(x) : null;
    const plain = (v) => Math.min(1, Math.max(0, v));
    const flying = plain((0.5 - mood.night) * 4) * plain((0.7 - fall) * 4);
    const fresh = scenery.update(x, flying > 0.5);
    const cell = Math.floor(x / ARM);
    if (section !== cell) { section = cell; track = passage(cell); }
    const { roof, cut } = track;
    const visible = !still && roof && Math.abs(roof.x - x) < roof.length / 2 + S.SHELTER_APRON + 12;
    const shade = visible ? shelterShade(x, roof) : 0;
    const cover = shade * (roof?.gallery ? 0.38 : 1);
    // Three fixtures at the same spacing as the tunnel shader. Their
    // overlapping pools change gently, even directly below a light.
    let tunnelLight = 0;
    if (cover && !roof.gallery) {
      const offset = x - roof.x, pitch = roof.length * 0.30;
      const glow = (dx) => 1 / (1 + 0.15 * dx * dx);
      tunnelLight = cover * (0.18 + 0.10 * (glow(offset + pitch) + glow(offset) + glow(offset - pitch)));
    }
    const wall = cut ? Math.min(1, Math.max(0, (1.5 * cut.h + 7 - Math.abs(x - cut.x)) / 14)) : 0;
    const enclosure = Math.max(wall * 0.2, shade * (roof?.gallery ? 0.52 : 1));
    const beams = look.lit ? scenery.view.islands.map((isle) =>
      isle.name === 'beacon' ? beacon(isle, x, clock) : null) : [];
    if (fresh) {
      // Finish canvas uploads before either multisampled pass starts.
      // Only one marker can be in range, and it first enters behind the frame.
      if (scenery.view.runs.some(({ name }) => name === 'nearmarker')) {
        gl.activeTexture(gl.TEXTURE0 + 1);
        tex.marker = plate(Math.round(x / 1000));
      }
      const v = scenery.view;
      if (v.site?.kind === 'station' && !tex.signs) {
        gl.activeTexture(gl.TEXTURE0 + 1);
        tex.signs = imageTexture(gl, stationSigns());
      }
      upload(cards.buf, v.cards, v.cardCount * CARD_FLOATS);
      upload(strips.buf, v.strips, v.stripCount * STRIP_FLOATS);
      upload(standing3d, v.stands, mirrorStands(v) * STAND_FLOATS);
      upload(falls.buf, v.falls, v.fallCorners * FALL_FLOATS);
      if (v.woodCorners) upload(woods.buf, v.woods, v.woods.length);
    }
    // Long stretches of clear sky between banks of cloud. A snow shower
    // brings the ceiling down, even where the summits usually catch it.
    const mist = frac(x / 36000 + clock / 13000);
    const cloud = Math.max(fall, plain(0.88 + 3.2 * sampleNoise(noise, x / 96000, 0.36)));
    const ceiling = (1 - fall) * plain(3.45 * (sampleNoise(noise, x / 96000, 0.82) - 0.12));
    const shower = winter ? 0 : cloud * (1 - ceiling) * (1 - mood.night) * plain(5 * (sampleNoise(noise, x / 96000, 0.63) - 0.09));
    scenery.move(x, clock, flying, boatOrigin);
    upload(movers.buf, scenery.view.movers, scenery.view.moverCount * CARD_FLOATS);
    armsNear(x).forEach((a, i) => arms.set([a.x - x, a.wide, a.long, a.turn], i * 4));
    const homeCell = Math.floor(x / ARM);
    if (homeCell !== plateauCell) {
      for (let i = 0; i < 7; i++) highs.set(offers(homeCell + i - 3), i * 2);
      plateauCell = homeCell;
    }
    // Our own bank climbs with the train, but not quite as far, so that it falls
    // away enough to show the boats below.
    const up = routeLift(x, lift(x)), summit = high(x), gained = CLIMB * summit, above = eye + up + gained, bank = eye + 0.4 + KEEPS * up;
    const shift = scenery.view.base - x;
    // Travel reaches the shaders only as a position within a repeating tile,
    // worked out here in double precision, so week two is as sharp as minute one.
    OCTAVES.forEach(([c, s], i) => {
      // Only cloud shade travels with the wind. All terrain stays world-fixed.
      const at = i === 9 ? x + clock * 8 : x;
      octaves.set([c, s, frac(c * at), frac(s * at)], i * 4);
    });
    // A carriage is never quite still. It rolls a little on its springs, which moves
    // all that is outside, near and far alike, and it rises, which is felt up close.
    const aim = [proj[0], proj[1], proj[2] + (TILT * rise + lean) * proj[1]];
    const sway = HEAVE * rise, wide = proj[1] / proj[0], nose = [tip / wide, -tip * wide, Math.sin(yaw), Math.cos(yaw)];
    const withinPad = Math.abs(nose[0]) + 2.5 * Math.abs(yaw) < LAND_PAD;
    const obscured = mood.night ? cloudBank(noise, mist, above + sway, MOON, cloud, ceiling) : 0;

    const unit = (n, t) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t); };
    unit(0, tex.noise);
    const use = ({ p, u }, mirror) => {
      gl.useProgram(p);
      gl.uniform3fv(u.uProj, aim); gl.uniform4fv(u.uTip, nose); gl.uniform1f(u.uEye, above + sway); gl.uniform1f(u.uMirror, mirror ? 1 : 0);
      gl.uniform3fv(u.uSun, look.sun); gl.uniform3fv(u.uAmb, look.amb); gl.uniform3fv(u.uHaze, look.haze);
      gl.uniform3fv(u.uCard, look.card); gl.uniform3fv(u.uDir, look.dir); gl.uniform1f(u.uThick, look.thick);
      if (u.uFalling) gl.uniform1f(u.uFalling, fall);
      if (u.uNoise) gl.uniform1i(u.uNoise, 0);
      if (u.uOct) gl.uniform4fv(u.uOct, octaves);
      if (u.uArm) { gl.uniform4fv(u.uArm, arms); gl.uniform1f(u.uCell, x - Math.floor(x / ARM) * ARM); }
      if (u.uHigh) gl.uniform2fv(u.uHigh, highs);
      if (u.uSummit) gl.uniform1f(u.uSummit, summit);
      if (u.uGorge) { const g = scenery.view.gorge; gl.uniform4f(u.uGorge, g.x - x, g.turn, g.way, 0); }
      if (u.uGrain) gl.uniform2f(u.uGrain, frac(x / 640), frac(x / 290));
      if (u.uShift) gl.uniform1f(u.uShift, shift);
      if (u.uLane) {
        const crossing = scenery.view.lane;
        if (crossing) gl.uniform2f(u.uLane, crossing.x - x, crossing.variant ? -1 : 1);
        else gl.uniform2f(u.uLane, 0, 0);
      }
      if (u.uPath) {
        const yard = scenery.view.homes[0]; // sorted nearest first, at most one on this bank
        if (yard?.path) gl.uniform4f(u.uPath, yard.x - x, yard.path.start, yard.path.dx, yard.path.end);
        else gl.uniform4f(u.uPath, 0, 0, 0, 0);
      }
      if (u.uMist) gl.uniform1f(u.uMist, mist);
      if (u.uClouds) gl.uniform2f(u.uClouds, cloud, ceiling);
      if (u.uShower) gl.uniform2f(u.uShower, shower, frac(clock / 1200));
      if (u.uSurf) gl.uniform1f(u.uSurf, frac(clock / 5.8));
      // Mist lies thickest on a winter fjord as the light comes and goes, and thinnest at noon.
      if (u.uDawn) gl.uniform1f(u.uDawn, (winter ? 1 : 0.6) * (0.22 * mood.day + mood.gold + 0.45 * mood.night));
      if (u.uMood) gl.uniform3f(u.uMood, mood.day, mood.gold, mood.night);
      return u;
    };

    const wipe = () => {
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    };
    // The feathered roof writes depth even at its translucent edge. Put
    // distant falls behind it first, allowing for the tunnel liners and
    // the falls' depth bias. Keep any nearer water in the usual pass.
    const fallsBehind = span?.passing && scenery.view.fallCorners && scenery.view.nearestFall > span.d + 30;
    const waterfalls = (mirror) => {
      const u = use(prog.falls, mirror);
      gl.uniform1f(u.uPx, 2 * HALF_FOV / (mirror ? seen.w : width)); gl.uniform1f(u.uFlow, frac(-clock / (winter ? 52 : 34)));
      gl.bindVertexArray(falls.vao); gl.drawArrays(gl.TRIANGLES, 0, scenery.view.fallCorners);
    };
    const backdrop = (mirror) => {
      const u = use(mirror ? prog.landMirror : prog.land, mirror);
      unit(1, tex.canopy); gl.uniform1i(u.uCanopy, 1); unit(2, tex.rock); gl.uniform1i(u.uRock, 2); unit(3, tex.berry); gl.uniform1i(u.uBerry, 3);
      gl.bindSampler(0, flatNoise);
      gl.uniform1f(u.uAlong, x - Math.floor(x / GRID_PERIOD) * GRID_PERIOD);
      gl.uniform1f(u.uStreaks, 2 * frac(x / 2600));
      // Inverting place() bounds the visible horizontal extent by
      // (1 + abs(uTip.x)) / (1 + tip²). Fall back on an exceptional roll.
      const { vao: grid, count, full } = mirror ? landSeen : land;
      gl.bindVertexArray(grid);
      gl.drawElements(gl.TRIANGLES, withinPad ? count : full, gl.UNSIGNED_INT, 0);
      gl.bindSampler(0, null);
      sky(mirror);
      if (span) {
        const feather = span.passing && !mirror;
        if (feather) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          if (fallsBehind) waterfalls(false);
        }
        gl.depthMask(true);
        const b = use(prog.bridge, mirror);
        gl.uniform4f(b.uSpan, span.x - x, span.y, span.d, span.way);
        gl.uniform2f(b.uTrain, span.centre, look.lit);
        gl.uniform2fv(b.uPortals, span.portals);
        gl.uniform1f(b.uPx, 2 * HALF_FOV / width);
        gl.bindVertexArray(empty);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, span.passing ? 18 : 13);
        if (feather) gl.disable(gl.BLEND);
      }
    };
    // A gorge stands over the shore behind it, and hides the costlier hills.
    const farmland = (mirror) => {
      const v = scenery.view.valley;
      if (!v) return;
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      const u = use(prog.farm, mirror), { vao, offsets } = farms[v.variant];
      unit(2, tex.rock); gl.uniform1i(u.uRock, 2); unit(3, tex.berry); gl.uniform1i(u.uBerry, 3);
      gl.uniform2f(u.uValley, v.x - x, v.stretch);
      const centre = (x - v.x) / v.stretch + VALLEY_HALF;
      const bound = i => offsets[Math.max(0, Math.min(offsets.length - 1, i))];
      const first = withinPad ? bound(Math.floor((centre - VALLEY_PAD) / STRIP)) : 0;
      const last = withinPad ? bound(Math.ceil((centre + VALLEY_PAD) / STRIP)) : offsets.at(-1);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, last - first, gl.UNSIGNED_SHORT, first * 2);
    };
    const canyonland = (mirror) => {
      const g = scenery.view.gorge;
      if (!g) return;
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      const u = use(mirror ? prog.gorgeMirror : prog.gorge, mirror);
      unit(2, tex.rock); gl.uniform1i(u.uRock, 2); unit(3, tex.berry); gl.uniform1i(u.uBerry, 3);
      const slice = withinPad && canyon.bins.get(Math.round((x - g.x) * g.way / GORGE_STEP));
      gl.bindVertexArray(canyon.vao);
      gl.drawElements(gl.TRIANGLES, slice ? slice.count : canyon.count, gl.UNSIGNED_SHORT, slice ? slice.offset : 0);
      if (mirror) return; // the river runs behind the bank that the fjord reflects
      const r = use(prog.river, false);
      unit(1, tex.foam); gl.uniform1i(r.uFoam, 1); gl.uniform1f(r.uRun, frac(clock / 26));
      gl.bindVertexArray(river.vao); gl.drawElements(gl.TRIANGLES, river.count, gl.UNSIGNED_SHORT, 0);
    };
    const { site, field } = scenery.view;
    const awash = Math.max(-gained, bank - above);
    // The close bank rises less than the fjord view. Mirror its local
    // heights about the same waterline that clips the dry ground.
    const bankEye = mirror => bank + sway - (mirror ? 2 * awash : 0);
    const shore = scenery.view.woodedBank && !scenery.view.dry && !scenery.view.landlocked;
    const drawBank = (mirror) => {
      const u = use(prog.woods, mirror);
      if (field) gl.uniform4f(u.uField, field.x - x, field.bridge ? 2 : 1, field.variant ? -1 : 1, frac(clock / 48));
      else gl.uniform4f(u.uField, 0, 0, 0, 0);
      gl.uniform1f(u.uEye, bankEye(mirror)); gl.uniform1f(u.uFloor, frac(x / 24)); gl.uniform1f(u.uAwash, awash);
      unit(1, tex.berry); gl.uniform1i(u.uBerry, 1); unit(2, tex.heath); gl.uniform1i(u.uHeath, 2); unit(3, tex.rock); gl.uniform1i(u.uRock, 3);
      gl.bindVertexArray(woods.vao); gl.drawElements(gl.TRIANGLES, scenery.view.woodCorners, gl.UNSIGNED_SHORT, 0);
    };
    const wood = (mirror) => {
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      if (smoothed) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      const u = use(prog.trees, mirror);
      unit(1, tex.foliage); gl.uniform1i(u.uArt, 1); gl.uniform1f(u.uHard, smoothed ? 0 : 1);
      gl.uniform2fv(u.uBreeze, scenery.view.breeze);
      gl.uniform3fv(u.uGain, [1.0, 0.98, 1.0]);
      for (const run of scenery.view.runs) {
        const { name, d } = run;
        const { from, count } = mirror && withinPad && run.reflected ? run.reflected : run;
        if (!count) continue;
        const own = name.startsWith('near');
        // Only woodland trees can reach out past the verge into the reflection.
        if (mirror && own && !(shore && d > 48 && name.startsWith('near-'))) continue;
        gl.uniform1f(u.uEye, own ? bankEye(mirror) : above + sway);
        const skin = name === 'nearmarker' ? tex.marker : name.startsWith('nearcut') ? tex.rock : tex.foliage;
        if (!skin) continue;
        if (skin !== tex.foliage) unit(1, skin);
        if (name === 'nearsheep') {
          for (let i = 0; i < count; i++) {
            const at = (from + i) * STAND_FLOATS, t = scenery.view.stands;
            const graze = Math.sin(clock * 0.221 + 7 * t[at + 5]);
            const lift = plain((graze - 0.76) / 0.08);
            const angle = 0.06 + 0.045 * Math.sin(clock * 1.56 + t[at + 4] * 8) + 1.13 * lift * lift * (3 - 2 * lift);
            nods[2 * i] = Math.cos(angle);
            nods[2 * i + 1] = Math.sin(angle);
          }
          gl.uniform2fv(u.uNod, nods);
        }
        // Shared near and far models also share the last instance offset.
        const tree = trees[name];
        gl.bindVertexArray(tree.vao);
        if (tree.from !== from) {
          gl.bindBuffer(gl.ARRAY_BUFFER, standing3d);
          for (const i of [0, 1]) gl.vertexAttribPointer(4 + i, 4, gl.FLOAT, false, STAND_FLOATS * 4, (from * STAND_FLOATS + i * 4) * 4);
          tree.from = from;
        }
        gl.drawElementsInstanced(gl.TRIANGLES, tree.count, gl.UNSIGNED_INT, 0, count);
        if (skin !== tex.foliage) unit(1, tex.foliage);
      }
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    };
    const channel = scenery.view.whale;
    const whale = channel && surfacing(channel, x);
    // The second water blur sample can lift a duplicate above a low back.
    // Reflect just the whale on the surface after the water pass instead.
    const animals = (mirror, surface = false) => {
      let u;
      for (const a of scenery.view.wildlife) {
        const grazing = a.own, diving = a === channel;
        const bird = a.name === 'eagle', seal = a.name === 'seal';
        // Grazers are on our bank. The eagle's reflection falls below
        // the visible water even at the far edge of its orbit.
        if (mirror && (grazing || bird)) continue;
        if (mirror && diving !== surface) continue;
        if (diving && (!whale || whale.t <= 0.5 || whale.t >= 8.5)) continue;
        const pose = diving ? whale : bird ? flight(a, clock) : a;
        if (Math.abs(pose.x - x) > pose.d * HALF_FOV * 1.10 + 9) continue;
        if (!u) {
          u = use(prog.wildlife, mirror);
          gl.uniform1i(u.uSurface, +surface);
          gl.bindVertexArray(wildlife);
        }
        const angle = seal || grazing ? headAngle(a, clock) : pose.angle ?? 0;
        gl.uniform1f(u.uEye, (grazing ? bank : above) + sway);
        gl.uniform4f(u.uAnimal, pose.x - x, pose.y, pose.d, a.size);
        gl.uniform4f(u.uPose, pose.cos, pose.sin, pose.bank ?? 0, a.lean ?? 0);
        gl.uniform4f(u.uJoint, seal ? 0.46 : grazing ? 0.43 : 0, seal ? 0.28 : grazing ? 1 : 0,
          Math.cos(angle), Math.sin(angle));
        if (diving) gl.uniform4f(u.uTail, Math.cos(pose.stock), Math.sin(pose.stock),
          Math.cos(pose.flukes), Math.sin(pose.flukes));
        if (grazing) gl.uniform2f(u.uSkull, Math.cos(-0.56 * angle), Math.sin(-0.56 * angle));
        const { first, count } = wildRuns[a.name];
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, first * 2);
      }
    };
    const houses = (mirror) => {
      if (!scenery.view.homes.length && !scenery.view.boats.length && !scenery.view.islands.length) return;
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      const u = use(prog.houses, mirror);
      gl.uniform1f(u.uHaul, (clock * 0.68) % 3);
      gl.uniform1f(u.uWind, (clock * 3.2) % (2 * Math.PI));
      gl.uniform1f(u.uHoist, 1 - plain((mood.night - 0.1) / 0.6));
      unit(1, tex.walls); gl.uniform1i(u.uArt, 1); unit(2, tex.panes); gl.uniform1i(u.uGlow, 2);
      unit(3, tex.berry); gl.uniform1i(u.uBerry, 3); unit(4, tex.rock); gl.uniform1i(u.uRock, 4);
      gl.uniform1f(u.uHard, smoothed ? 0 : 1); gl.uniform3fv(u.uWall, look.wall);
      if (smoothed) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.bindVertexArray(homes.vao); gl.uniform3f(u.uRide, 1, 0, 0);
      for (const h of scenery.view.homes) {
        if (mirror && h.own) continue;
        const { first, count, bank: skirt, detail, porch, soffits } = homes.runs[h.name];
        const detailed = h.own && tex.cottage && detail > 0;
        const extra = detailed ? detail : h.own ? soffits : 0;
        const mode = detailed ? (h.name === 'redhouse' ? 3 : 2) : h.own ? 1 : 0;
        gl.uniform1f(u.uEye, (h.own ? bank : above) + sway);
        gl.uniform4f(u.uHome, h.x - x, h.y, h.d, h.size); gl.uniform4f(u.uTurn, h.cos, h.sin, h.shade, mode);
        const { left, right, tint, dusk, rooms } = h.lights;
        const on = plain((look.lit - dusk) / 0.24);
        gl.uniform3f(u.uRooms, left * on, right * on, tint);
        if (detailed) gl.uniform3fv(u.uPorch, porch);
        if (h.bank) gl.uniform2f(u.uFront, rooms ? rooms[0] : 0, rooms ? rooms[1] : 0);
        gl.drawArrays(gl.TRIANGLES, first - extra, count + extra + (h.bank ? skirt : 0));
      }
      gl.uniform1f(u.uEye, above + sway);
      gl.uniform3f(u.uRooms, look.lit, look.lit, 0.5);
      for (let i = 0; i < scenery.view.islands.length; i++) {
        const island = scenery.view.islands[i];
        if (beams[i]) gl.uniform1f(u.uFlash, beams[i].flash);
        const model = homes.islands[island.name];
        const { first, bare, count } = island.alternate ? model.alternate : model;
        gl.uniform4f(u.uHome, island.x - x, 0, island.d, island.size);
        gl.uniform4f(u.uTurn, island.cos, island.sin, 1, 0);
        gl.uniform3f(u.uRide, island.way, 0, 0);
        gl.drawArrays(gl.TRIANGLES, first, island.landing ? count : bare ?? count);
      }
      // And the boats, which are built the same way.
      unit(1, tex.hulls); unit(2, tex.ports); gl.bindVertexArray(fleet.vao);
      // Moored boats share their quay's local frame and have no wake.
      const moored = (quay, berth, way) => {
        const a = berth.x * way, b = berth.z;
        const bob = Math.sin(clock * 1.1 + quay.sin * 8 + a);
        gl.uniform4f(u.uHome, quay.x - x + quay.size * (a * quay.cos - b * quay.sin), 0.05 * bob,
          quay.d + quay.size * (a * quay.sin + b * quay.cos), quay.size * berth.size);
        gl.uniform4f(u.uTurn, quay.cos, quay.sin, 0.93, 0);
        gl.uniform3f(u.uRide, way * berth.way, 0.008 * bob, 0.02 * Math.sin(clock * 1.24 + a));
        const hull = fleet.runs[berth.name];
        gl.drawArrays(gl.TRIANGLES, hull.first, hull.count);
      };
      for (const isle of scenery.view.islands) {
        const berths = isle.landing ? DINGHY : homes.islands[isle.name].berths;
        if (berths) for (const berth of berths) moored(isle, berth, isle.way);
      }
      for (const h of scenery.view.homes) if (h.berth) moored(h, h.berth, 1);
      for (const b of scenery.view.boats) {
        gl.uniform4f(u.uHome, b.x, b.y, b.d, b.size); gl.uniform4f(u.uTurn, b.cos, b.sin, 1, 0); gl.uniform3f(u.uRide, b.way, b.pitch, b.roll);
        const { first, count, detail } = fleet.runs[b.name], gear = b.hauling ? detail : 0;
        gl.drawArrays(gl.TRIANGLES, first - gear, count + gear);
      }
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    };
    const sky = (mirror) => {
      gl.disable(gl.BLEND); gl.depthMask(false); gl.depthFunc(gl.LEQUAL);
      const u = use(prog.sky, mirror);
      unit(1, tex.day); unit(2, tex.gold);
      gl.uniform1i(u.uDay, 1); gl.uniform1i(u.uGold, 2);
      gl.uniform4f(u.uSkyAt, frac(x / 90000 + clock / 5200), 1.06 / (0.42 * 2048 / 768), frac(clock / 900), aurora);
      gl.uniform1f(u.uVeil, drift);
      gl.uniform1f(u.uSunUp, 0.135);
      if (streak) gl.uniform4f(u.uMeteor, streak.x, streak.y, streak.way, streak.glow);
      else gl.uniform4f(u.uMeteor, 0, 0, 0, 0);
      gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthFunc(gl.LESS);
    };
    const standing = (mirror) => {
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      if (!mirror && whale && whale.t > 0.36) {
        animals(true, true);
        const plume = whale.t > 1.2 && whale.t < 4.1;
        const splash = whale.t > 7.25 && whale.t < 9.15;
        const u = use(prog.blow, false);
        gl.uniform3f(u.uDive, channel.x - x, channel.d, whale.t);
        gl.uniform2f(u.uHeading, channel.cos, channel.sin);
        gl.bindVertexArray(empty);
        const spray = () => {
          if (plume) gl.drawArrays(gl.TRIANGLE_STRIP, 4, 4);
          if (splash) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 8, 4, 64);
        };
        if (plume || splash) {
          gl.uniform1f(u.uMirror, 1);
          spray();
          gl.uniform1f(u.uMirror, 0);
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        spray();
      }
      // Add light without writing depth. The solid shore has already
      // hidden what it can, and the transparent trees still go in front.
      if (beams.some(Boolean)) {
        const u = use(prog.signals, mirror);
        gl.bindVertexArray(empty);
        for (const b of beams) {
          if (!b) continue;
          gl.uniform3f(u.uAt, b.x, b.y, b.d);
          gl.uniform4f(u.uAxis, b.dx, b.dd, b.fade * look.lit, b.flash);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2);
        }
      }
      if (scenery.view.fallCorners && (mirror || !fallsBehind)) waterfalls(mirror);
      const u = use(prog.cards, mirror);
      unit(1, tex.atlas); unit(2, tex.glow);
      gl.uniform1i(u.uArt, 1); gl.uniform1i(u.uGlow, 2); gl.uniform1f(u.uLit, look.lit); gl.uniform1f(u.uSmoke, frac(clock / 16)); gl.uniform1f(u.uRaise, above - bank);
      if (winter) gl.uniform2f(u.uVapour, morning * mood.gold * (1 - fall), frac(clock / 240));
      drawRun(cards, scenery.view.cardCount);
      gl.uniform1f(u.uShift, 0); // these are placed from the train itself
      drawRun(movers, scenery.view.moverCount);
    };

    let light = 0, first = 0, last = 0, bottom = 0;
    // The gap in the woods covers a whole 20 m step. Until it reaches the
    // window even a one-pixel scissor would send the whole forest to the GPU.
    const column = (p) => {
      const ray = (p * nose[3] - nose[2]) / (nose[3] + p * nose[2]);
      return Math.round(plain(0.5 + ray / (2 * HALF_FOV)) * seen.w);
    };
    const { wet, sea } = scenery.view, dry = scenery.view.dry || scenery.view.landlocked;
    // The near bank is in scenery metres. The gorge bounds already cover
    // the entire step in ray space, so never shift them with the near bank.
    let left = dry ? 0 : column((wet[0] + shift) / BROW);
    let right = dry ? 0 : column((wet[1] + shift) / BROW);
    if (sea && withinPad) {
      left = Math.max(left, column(sea[0]));
      right = Math.min(right, column(sea[1]));
    }
    if (right > left) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, seen.raw); gl.viewport(0, 0, seen.w, seen.h);
      // Only as much as the water can show: from the near bank up to the far shore.
      const row = (slope) => Math.round((slope * aim[1] - aim[2] + 1) / 2 * seen.h);
      const low = Math.max(0, row((2.2 - bank) / 40 - 0.03)); // where our bank breaks off (`ground`)
      // Keep the linear sampler inside the part refreshed this frame. A
      // narrow gap in the woods may have old reflections on either side.
      first = (left + 0.5) / seen.w; last = (right - 0.5) / seen.w; bottom = (low + 0.5) / seen.h;
      if (mood.night > 0.7 && low < row(0) && (scenery.view.boats.length || scenery.view.shoreLights || span?.passing)) {
        light = plain((mood.night - 0.7) / 0.3);
      }
      gl.enable(gl.SCISSOR_TEST); gl.scissor(left, low, right - left, Math.max(1, row(0.004) - low));
      wipe();
      if (shore) drawBank(true);
      wood(true); animals(true); houses(true); farmland(true); canyonland(true); backdrop(true); standing(true);
      gl.depthMask(true);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, seen.fbo); // still no more than the scissors let through
      gl.blitFramebuffer(0, 0, seen.w, seen.h, 0, 0, seen.w, seen.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, raw.fbo);
    gl.viewport(0, 0, width, height);
    // Nearest first, so the costly hillsides are not worked out behind a tree.
    wipe();
    if (visible) {
      const u = use(prog.shelter, false);
      gl.uniform1f(u.uSpill, spill);
      gl.uniform1f(u.uEye, eye + 0.4 + sway);
      gl.uniform4f(u.uCover, roof.x - x, roof.length, +roof.gallery, roof.seed);
      unit(1, tex.rock); gl.uniform1i(u.uRock, 1);
      gl.bindVertexArray(empty);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, S.SHELTER_PARTS);
    }
    const bridge = field?.bridge && Math.abs(field.x - x) < 46;
    if (bridge || (site && Math.abs(site.x - x) < site.half + 22)) {
      const kind = bridge ? 'footbridge' : site.kind;
      const { first, count } = railRuns[kind][bridge ? field.variant : site.variant];
      const u = use(prog.railway, false);
      gl.uniform1f(u.uEye, bank + sway);
      if (bridge) gl.uniform3f(u.uSite, field.x - x, 5.1, 58);
      else gl.uniform3f(u.uSite, site.x - x, 3.85, 29);
      gl.uniform1f(u.uLit, look.lit);
      gl.uniform1f(u.uPlatform, kind === 'station' ? site.variant + 1 : 0);
      if (kind === 'station') {
        const [cx, cy] = CLOCK_AXLES[site.variant];
        gl.uniform4f(u.uRail, (hour % 1) * 2 * Math.PI, hour * Math.PI / 6, cx, cy);
      } else if (kind === 'level') {
        gl.uniform4f(u.uRail, 0, 0, still ? 1 : plain(0.5 + 1.6 * Math.sin(clock * 6.28)), 0);
      }
      gl.uniform1i(u.uSiding, +(kind === 'siding'));
      unit(2, tex.rock); gl.uniform1i(u.uRock, 2);
      unit(1, tex.signs || tex.walls); gl.uniform1i(u.uSigns, 1);
      gl.bindVertexArray(railway); gl.drawArrays(gl.TRIANGLES, first, count);
    }
    {
      const u = use(prog.ground, false);
      gl.uniform1f(u.uEye, bank + sway); gl.uniform1f(u.uDrift, frac(x / 420));
      const yard = site?.kind === 'maintenance' || site?.kind === 'siding';
      gl.uniform3f(u.uYard, yard ? site.x - x : 0, yard ? (site.variant ? -1 : 1) : 0, +(site?.kind === 'siding'));
      unit(2, tex.rock); gl.uniform1i(u.uRock, 2);
      unit(1, tex.berry); gl.uniform1i(u.uBerry, 1);
      gl.bindVertexArray(ground.vao); gl.drawArrays(gl.TRIANGLES, 0, ground.count);
    }
    if (smoothed) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    {
      const u = use(prog.strips, false);
      gl.uniform1f(u.uEye, bank + sway);
      unit(1, tex.grass); gl.uniform1i(u.uArt, 1);
      drawRun(strips, scenery.view.stripCount, S.STRIP_CORNERS);
    }
    wood(false);
    animals(false);
    houses(false);
    if (scenery.view.woodCorners) drawBank(false);
    farmland(false);
    canyonland(false);
    const fjord = () => {
      const u = use(prog.water, false);
      unit(1, seen.tex); gl.uniform1i(u.uSeen, 1);
      gl.uniform4f(u.uLights, light, first, last, bottom);
      gl.uniform2f(u.uPixel, 1 / width, 1 / height);
      gl.uniform4f(u.uWave, frac(x / 260 + clock / 210), frac(clock / 95), frac(x / 700 - clock / 330), frac(clock / 170));
      gl.uniform1f(u.uGust, frac(x / 6400 + clock / 1800));
      gl.uniform1f(u.uMoon, mood.night * (1 - obscured));
      gl.uniform4fv(u.uShoals, scenery.view.shoals);
      gl.uniform3fv(u.uWater, look.water);
      // At the edge use the very same triangles as the bank, laid
      // flat. Beyond their last row the ordinary sheet takes over.
      // Scale along the sightline so the shallow water meets the
      // local bank even when looking down from an elevated section.
      const scale = shore ? (above + sway) / (bank + sway - awash) : 1;
      if (shore) {
        gl.uniform3f(u.uBank, 1, awash, scale);
        gl.bindVertexArray(woods.vao); gl.drawElements(gl.TRIANGLES, scenery.view.woodCorners, gl.UNSIGNED_SHORT, 0);
      }
      gl.uniform3f(u.uBank, 0, 0, scale);
      const start = shore ? 6 : 0;
      gl.bindVertexArray(water.vao); gl.drawArrays(gl.TRIANGLES, start, water.count - start);
    };
    if (!scenery.view.inland) fjord();
    if (smoothed) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    {
      const u = use(prog.spires, false);
      unit(1, tex.canopy); gl.uniform1i(u.uCanopy, 1);
      const cell = Math.floor(x / ARM), base = Math.floor(x / GRID_PERIOD) * GRID_PERIOD;
      if (cell !== spruceCell) {
        const { roots, banks, highs } = spruceTerrain(cell);
        gl.uniform2fv(u.uTops, highs);
        gl.uniform2fv(u.uRoots, roots);
        gl.uniform4fv(u.uBanks, banks);
        spruceCell = cell;
      }
      const farm = scenery.view.valley;
      gl.uniform2f(u.uValley, farm ? farm.x - base : 0, farm ? farm.stretch : 0);
      gl.uniform1f(u.uAlong, x - base);
      gl.uniform1f(u.uGridBase, base - cell * ARM);
      gl.bindVertexArray(spires.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, spires.count);
    }
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    backdrop(false);
    // Up on the plateau the land hides it, all but a far fjord perhaps: behind the
    // hills, then, so that none of it is shaded for nothing.
    if (scenery.view.inland) fjord();
    standing(false);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, raw.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flatView.fbo);
    gl.depthMask(true);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    const { p, u } = prog.shutter;
    gl.useProgram(p);
    unit(1, flatView.color); unit(2, flatView.depth);
    gl.uniform1i(u.uSeen, 1); gl.uniform1i(u.uDeep, 2); gl.uniform3fv(u.uProj, aim); gl.uniform4fv(u.uTip, nose);
    gl.uniform3f(u.uMood, mood.day * (1 - fall), mood.gold * (1 - fall) * (1 - cover), mood.night);
    const smear = moved / 2 / (2 * HALF_FOV); // as a share of the width, a metre off
    // The window moves with the cabin over the stationary canvas.
    gl.uniform4f(u.uPane, across * pane[0], -down * pane[1], fall, frac(clock / 1152));
    // Only the stronger summer showers reach our side of the fjord.
    if (u.uRain) gl.uniform1f(u.uRain, plain((shower - 0.30) / 0.70) * (1 - shade));
    gl.uniform4f(u.uSmear, smear, smear / 15, 1 / width, above + sway);
    gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Snow last: it brings its own smear, and must not take that of the hill behind.
    if (prog.flakes && fall > 0.01 && cover < 1) {
      const u = use(prog.flakes, false);
      // Snow is drawn after the shutter. Its resolved depth is still on unit 2.
      gl.uniform1i(u.uDeep, 2);
      gl.uniform1f(u.uSheltered, visible ? 1 : 0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(u.uPx, 2 * HALF_FOV / width);
      // Each flake a fine line as long as it went since the last frame, so that one frame's meets the next's.
      gl.uniform2f(u.uRun, passed / 2, SINK / (speed + WIND));
      gl.uniform1f(u.uSway, (clock * 0.9) % (2 * Math.PI));
      gl.bindVertexArray(empty);
      FLAKES.forEach(([d, size], i) => {
        if (i === 0 && visible) gl.uniform1f(u.uFalling, fall * (1 - shade));
        if (i === 1 && visible) gl.uniform1f(u.uFalling, fall);
        const across = Math.ceil(2 / proj[0] * d / size) + 1, down = Math.ceil(2 / proj[1] * d / size) + 1;
        gl.uniform4f(u.uAt, (x + clock * WIND + 2000 + 31 * i) % (1024 * size), (clock * SINK + 2000 + 17 * i) % (1024 * size), size, d);
        gl.uniform1i(u.uAcross, across); gl.uniform1i(u.uDepth, i);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, across * down);
      });
    }
    gl.bindVertexArray(null);
    // Let the rumble build while the other train is between the portals.
    const passing = span?.passing ? plain(Math.min(span.centre - span.portals[0] + 60, span.portals[1] - span.centre + 60) / 120) : 0;
    const moon = moonlight(x, above, bank, shift, mood, fall, passed, (1 - 0.55 * veil) * (1 - obscured));
    return { ...cast(shift, clock, mood, fall, aurora), passing, cover, enclosure, tunnelLight, moon };
  }

  // What all this throws into the carriage, left and right: by day the shadow
  // of whatever tree is passing, at golden hour the sun between them, by night
  // the northern lights. One look at a time, each gone before the next comes.
  function cast(shift, clock, mood, fall, aurora) {
    const look = mood.night >= 0.5 ? 'night' : mood.gold >= 0.5 ? 'gold' : 'day';
    // Fade with the aurora on the landscape. In heavy snowfall this
    // also lets the compositor skip the cabin's faint green overlays.
    const transmission = look === 'night' ? 1 - fall : 1 - 0.8 * fall;
    const much = Math.max(0, mood[look] * 2 - 1) * transmission;
    if (look === 'night') {
      const slow = (phase) => 0.5 + 0.3 * Math.sin(clock * 0.31 + phase) + 0.2 * Math.sin(clock * 0.83 + phase * 2.3);
      return { look, sides: [slow(0), slow(1.9)].map((v) => much * aurora * (0.005 + 0.035 * v)) };
    }
    const shade = [0, 0], { stands, runs } = scenery.view;
    for (const { name, from, count } of runs) {
      if (!name.startsWith('near')) continue;
      for (let i = from; i < from + count; i++) {
        const at = i * STAND_FLOATS, d = stands[at + 2], h = stands[at + 3];
        if (d > 90 || h < 5) continue;
        const across = (stands[at] + shift) / (d * HALF_FOV);
        const crest = RIDGES[name];
        if (crest) {
          // Add the silhouette across each half of the glass. Taper the
          // contribution at the edges so the light returns gradually.
          const scale = h / CUT_HEIGHT, span = d * HALF_FOV;
          for (let j = 1; j < crest.length; j++) {
            const [x, y] = crest[j], width = (x - crest[j - 1][0]) * scale / span;
            const weight = width * Math.max(0, y * scale - 1) / h;
            const atGlass = across + x * scale / span - width / 2;
            for (const s of [0, 1]) shade[s] += weight * Math.max(0, 1 - Math.abs(atGlass - (s - 0.5) * 1.1)) * 2.5;
          }
          continue;
        }
        const wide = 0.16 + 0.3 * h / (d * HALF_FOV);
        for (const s of [0, 1]) shade[s] += Math.min(1, h / d * 2) * Math.exp(-(((across - (s - 0.5) * 1.1) / wide) ** 2));
      }
    }
    return { look, sides: shade.map((v) => {
      const dim = 1 - Math.exp(-1.1 * v);
      return much * (look === 'day' ? 0.32 * dim : 0.5 * (1 - 0.8 * dim));
    }) };
  }

  return { resize, draw, scenery };
}

// How long the GPU itself spends on a frame, where the driver will say. For
// people to read, and nothing goes by it: see pacer.js.
function createGpuClock(gl) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let waiting = null, n = 0, ms = null;
  return {
    begin() {
      if (!ext) return false;
      if (waiting) {
        if (!gl.getQueryParameter(waiting, gl.QUERY_RESULT_AVAILABLE)) return false;
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          const t = gl.getQueryParameter(waiting, gl.QUERY_RESULT) / 1e6;
          ms = ms === null ? t : ms * 0.8 + t * 0.2;
        }
        gl.deleteQuery(waiting); waiting = null;
      }
      if (n++ % 20) return false;
      waiting = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, waiting);
      return true;
    },
    end() { gl.endQuery(ext.TIME_ELAPSED_EXT); },
    get ms() { return ms; },
  };
}

// `loc` is the board's { lat, lon }, for the sun. A number for `tour`
// runs through day, golden hour and night in turn, from that many seconds in
// (the settings preview), instead of following it.
// `light` is the board's setting for it (TRAIN_LIGHTS in config.js).
// `sway` is whether the carriage rocks as it goes: some feel ill at the sight.
// `from` is where along the line to start, in metres.
// `cabin` is which one to sit in (cabins.js); `touch` lets its lamps be tapped.
// `gear` anchors the optional sound control on the live screensaver only.
// `readout` adds the small performance line. `onFail` is told, once, if the view
// has to stop on its own; the element is already gone by then.
export async function createTrain(host, { route, before = null, gear = null, loc, light = 'cycle', cabin = 'oak', touch = false, tour = null, readout = false, front = false, from = null, snow = 'season', sway = true, winter = route === 'norway' && snowLies(snow, new Date()), onFail = () => {}, stale = () => false } = {}) {
  if (blocked || Date.now() < calmAt) return null;
  if (!front && trainFalls() >= 3) return null; // it keeps taking the page down with it
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sharp = Math.min(SHARPEST, Math.max(1, globalThis.devicePixelRatio || 1));
  // One frame a minute is within any board's reach.
  const history = ridePace(sharp);
  const pace = still ? 0 : history.first;
  // Too slow last time, even at the lowest. The preview does try again, there.
  if (!front && pace >= stepsFor(sharp).length) return null;
  const root = document.createElement('div');
  root.className = 'trainwin';
  root.innerHTML = `<canvas class="trainwin__view"></canvas><div class="trainwin__stage"></div>
    ${readout ? '<div class="trainwin__readout"></div>' : ''}`;
  const canvas = root.querySelector('canvas');
  // The stage covers the screen at the plate's own shape, centred. Worked out
  // here rather than with container units, which the oldest boards lack.
  const stage = root.querySelector('.trainwin__stage');
  let pane = [1, 1];
  let glass = [1716, 720], seat = null, pendingSeat = null, turnId = 0, broad = 0, lies = '';
  // The lamps: as the hour has them each time one sits down, and lit in the preview.
  let due = tour !== null || lampsDue(light, new Date());
  const on = { wall: due, table: due };
  function fit() {
    const w = host.clientWidth || innerWidth, h = host.clientHeight || innerHeight;
    const wide = ROOMY * Math.max(w, h * PLATE_ASPECT), tall = wide / PLATE_ASPECT;
    const x = (w - wide) / 2, y = (h - tall) / 2;
    stage.style.cssText = `width:${wide}px;height:${tall}px;left:${x}px;top:${y}px`;
    broad = wide; lies = '';
    const [left, top, right, bottom] = seat.glass, across = right - left + 2 * SPARE[0], down = bottom - top + 2 * SPARE[1];
    // On whole pixels: this one lies still, and stays as sharp as it is drawn.
    const [from, to, over, deep] = [x + (left - SPARE[0]) * wide, y + (top - SPARE[1]) * tall, across * wide, down * tall].map(Math.round);
    canvas.style.cssText = `width:${over}px;height:${deep}px;left:${from}px;top:${to}px`;
    // Some windows are larger than others. What it costs to draw them is not:
    // each gets as many pixels as one of ordinary size, spread a little thinner.
    // Nor does what lies past the edges of the screen, but where a pixel drawn is
    // a pixel shown: there a hair fewer would blur them all.
    const spread = Math.min(1, Math.sqrt(ORDINARY / (across * down))) / (sharp > 1 ? ROOMY : 1);
    pane = [wide / Math.max(1, over), wide / Math.max(1, deep)];
    glass = [over * spread, deep * spread];
  }

  // The room shifts as one's head does. The land is too far off for that: the
  // window passes over it. Only ever straight across and down: a picture that
  // leans or turns costs a Desk Pro G2 five frames in sixty.
  function pose({ across, down }) {
    const to = `translate(${(across * broad).toFixed(3)}px, ${(down * broad).toFixed(3)}px)`;
    if (to !== lies) stage.style.transform = lies = to; // at rest, nothing to do
  }

  // A plate is a picture the size of the screen: its memory goes back at once,
  // not whenever the browser next tidies up.
  const clear = (cab) => { for (const p of [...cab?.plates ?? [], ...cab?.kept ?? []]) p.width = p.height = 0; };

  // Take a seat in a cabin already loaded, in place of the one there now.
  function sit(next) {
    if (seat !== next) clear(seat);
    seat = next;
    view.cabin = seat.id;
    const switches = !touch ? [] : seat.switches.map(({ lamp, x, y }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `trainwin__lamp trainwin__lamp--${lamp}`;
      b.dataset.lamp = lamp;
      b.style.left = `${x * 100}%`; b.style.top = `${y * 100}%`;
      b.setAttribute('aria-label', lamp === 'wall' ? 'Wall lights' : 'Table lamp');
      b.setAttribute('aria-pressed', String(on[lamp]));
      return b;
    });
    stage.replaceChildren(...seat.plates, seat.steam, ...switches);
    seat.step(Infinity); // a lamp may have been switched while this one loaded
    shaded = null; moodAsOf = -1e9;
    fit();
  }

  let gl = null, name = '', sound = null;
  let dead = false, handed = false, raf = 0, timer = 0;
  const endRun = beginRun();
  const big = largePictures(front); // only after beginRun has checked it can keep the mark
  const lost = (e) => { e.preventDefault(); fail('context lost'); };

  function stop() {
    if (dead) return;
    dead = true;
    sound?.stop();
    endRun();
    watch.disconnect();
    cancelAnimationFrame(raf); clearInterval(timer);
    removeEventListener('resize', fit);
    canvas.removeEventListener('webglcontextlost', lost); // our own release is not a loss
    gl?.getExtension('WEBGL_lose_context')?.loseContext(); // frees every buffer and texture at once
    root.remove();
    clear(seat);
    clear(pendingSeat);
    pendingSeat = null;
    const i = running.indexOf(view);
    if (i < 0) return;
    running.splice(i, 1);
    if (i === running.length) running.at(-1)?.resume(); // it was the one on top
  }
  function fail(why) {
    if (dead) return;
    if (why === 'context lost') lose();
    else if (!front || why !== 'too slow') blocked = why;
    console.error(`[signage] train window stopped: ${why}`);
    stop();
    if (handed) onFail(why); // before that, the null createTrain answers says it
  }
  // Not left to the frame loop: a paused view, or one holding still for reduced
  // motion, has no next frame to notice in.
  const watch = new MutationObserver(() => { if (!host.isConnected) stop(); });
  watch.observe(document.body, { childList: true });
  const view = { stop, front, cabin, resume: () => {}, stats: () => null, el: root };
  const gone = () => dead || stale() || !host.isConnected;

  let paint, pacer, gpu;
  try {
    const sky = SKIES[route], set = winter ? `${route}-winter` : route;
    const names = { day: `${sky}-day`, gold: `${sky}-gold`, atlas: set, glow: `${set}-lit`, walls: `${HOUSE_SHEETS}-${set}`, panes: `${HOUSE_SHEETS}-${set}-lit`, hulls: 'boats', ports: 'boats-lit', grass: 'grass', foliage: 'foliage', canopy: 'canopy', rock: 'rock', berry: 'floor-berry', heath: 'floor-heath' };
    const [, cottage, ...pictures] = await Promise.all([
      loadCabin(cabin in CABINS ? cabin : 'oak', picture, big, on, winter, gone).then((first) => {
        // Give stop() ownership even if a scenery picture fails later.
        if (dead) clear(first); else seat = first;
      }),
      picture('cottage-rooms', 2000).catch(() => null), // the ordinary shell still has windows
      ...Object.entries(names).map(async ([k, n]) => [k, await picture(n)]),
    ]);
    const art = { ...Object.fromEntries(pictures), cottage };
    // Asked again: another view may have lost its context during the wait.
    if (!seat || gone() || blocked || Date.now() < calmAt) { stop(); return null; }
    // Only now, with nothing left to wait for: someone leaving while the
    // pictures load must not leave a context behind for each visit.
    const opened = openContext(canvas);
    if (!opened.gl) {
      if (losses && opened.why === 'no WebGL2') lose(); else blocked = opened.why;
      stop();
      return null;
    }
    ({ gl, name } = opened);
    canvas.addEventListener('webglcontextlost', lost);
    paint = createRenderer(gl, route, art, winter, still);
    // The settings preview draws over another view and can be much busier.
    // Let it adapt locally without teaching the live ride a slower pace.
    pacer = front ? createPacer(sharp, pace) : createPacer(sharp, pace,
      (step, drop) => history.remember(step, { ...drop, x: Math.round(x), gpuMs: gpu.ms }), history.healthy);
    gpu = createGpuClock(gl);
  } catch (err) {
    // A picture that did not arrive is the network's fault and worth another
    // try later; anything the GPU refused will be refused again.
    console.error('[signage] train window unavailable', err);
    // A context lost halfway fails to link too, and says nothing of the shaders.
    if (!dead) {
      if (gl?.isContextLost()) lose();
      else if (/^train /.test(err?.message ?? '')) blocked = 'shader';
    }
    stop();
    return null;
  }

  host.insertBefore(root, before);
  // Somewhere different each time, far enough along to be out of the way of
  // cell zero.
  // The preview is short, so it starts where a fjord, or a wood, is about to open.
  let spot = 10 + Math.floor(Math.random() * 200);
  const woodland = Math.random() < 0.4 ? wood(spot) : null;
  while (arm(spot).none) spot++;
  let x = from ?? (tour === null ? 20000 + Math.random() * 400000 : woodland ? woodland.x - woodland.half - 60 : arm(spot).x - arm(spot).wide - 80);
  // Open on a view of the landscape. A still frame must never spend the
  // whole visit in a tunnel, and a moving ride should have time to approach it.
  if (from === null) {
    const { roof } = passage(Math.floor(x / ARM));
    if (roof && Math.abs(x - roof.x) < 70) x = roof.x - 75;
  }
  let clock = Math.random() * 600, toured = tour ?? 0, last = null, mood = null, moodAsOf = -1e9, shaded = null;
  const boatOrigin = x - SPEED * clock;
  const rides = ride();
  let bend = sway && !still ? 1 : 0;
  sit(seat);
  addEventListener('resize', fit);

  function turn(lamp, lit) {
    if (on[lamp] === lit) return;
    on[lamp] = lit;
    pacer.rest(); // redrawing the cabin is no sign of a slow board
    for (const b of stage.querySelectorAll(`[data-lamp=${lamp}]`)) b.setAttribute('aria-pressed', String(lit));
  }

  let dial = 0, morning = 0;
  function relight(now) {
    if (tour !== null && light === 'cycle') {
      // Hold each look for a while, then dissolve to the next.
      const leg = 18, t = (toured / leg) % 3, i = Math.floor(t), k = Math.min(1, Math.max(0, (t - i - 0.72) / 0.28));
      const w = [0, 0, 0]; w[i] = 1 - k; w[(i + 1) % 3] = k;
      mood = { day: w[0], gold: w[1], night: w[2] };
      // The preview holds midday, dusk and midnight in turn.
      dial = [12, 18, 24][(i + Math.round(k)) % 3];
      morning = 0;
    } else if (now - moodAsOf > (light === 'real' ? 20000 : -1)) {
      moodAsOf = now;
      const date = new Date();
      mood = moodNow(light, date, loc);
      dial = stationHour(light, date);
      if (winter) morning = morningLight(light, date, loc);
      // Only as the hour comes: a lamp somebody taps stays as they left it until the next.
      if (tour === null && lampsDue(light, date) !== due) { due = !due; turn('wall', due); turn('table', due); }
    } else return;
    const dark = Math.round((mood.night + mood.gold * 0.22) * 200) / 200;
    if (dark === shaded) return;
    shaded = dark;
    seat.dim(dark);
  }

  function size() {
    paint.resize(...glass.map((v) => Math.max(2, Math.round(v * pacer.scale))));
  }

  function frame(now) {
    const dt = last === null ? 0 : Math.min(0.1, (now - last) / 1000);
    last = now;
    const inlet = arm(Math.floor(x / ARM));
    const { station, points } = railwayAt(x);
    const motion = travel(x, inlet.none ? Infinity : x - inlet.x, x - station);
    const speed = SPEED * motion.rate;
    x += dt * speed; clock += dt; toured += dt;
    relight(now); size();
    // Finish fades immediately when still. Only cache the full golden hour,
    // never a passing mix of daylight and gold.
    seat.step(still ? Infinity : dt, mood.gold === 1);
    seat.swing(dt, x, sway, points);
    const rock = rides(dt, x, sway, points);
    // A live sway change partway through a bend should not jump the horizon.
    bend = sway && !still ? Math.min(1, bend + dt) : Math.max(0, bend - dt);
    rock.lean = bend * motion.bank; // a side window looks up or down as the carriage banks
    rock.yaw = bend * motion.yaw;
    const timed = gpu.begin();
    // The preview has no time to wait for a shower: snow by day, a little under the northern lights.
    const { look, sides, moon, passing, cover, enclosure, tunnelLight } = paint.draw(x, clock, mood, still ? 0 : speed * shutter(dt) * Math.min(dt, 0.04), still ? 0 : flakeRun(dt, speed), winter && tour !== null ? mood.day * 0.95 + mood.gold * 0.3 + mood.night * 0.25 : undefined, rock, seat.spill, pane, speed, boatOrigin, dial, morning);
    const forest = wooded(x, 60);
    sound?.move(rock.lift, forest, passing, enclosure, motion.rate, points);
    pose(rock);
    if (timed) gpu.end();
    seat.outside(look, sides, moon, forest, cover, tunnelLight);
  }

  // Every frame goes through here. A step down makes a new reflection target,
  // so the GPU can refuse long after the first frame went well.
  function show(now) {
    try { frame(now); } catch (err) {
      console.error('[signage]', err);
      fail(gl.isContextLost() ? 'context lost' : 'refused');
    }
    return !dead;
  }

  const readoutEl = root.querySelector('.trainwin__readout');
  view.stats = () => ({ ...pacer.stats(), gpuMs: gpu.ms, width: canvas.width, height: canvas.height, mood: moodName(mood), renderer: name, cells: paint.scenery.cellsHeld(), x });
  let toldAt = 0;
  function tell(now) {
    if (!readoutEl || now - toldAt < 1000) return;
    toldAt = now;
    const s = view.stats();
    readoutEl.textContent = [s.mood, s.fps ? `${Math.round(s.fps)} fps` : 'measuring', s.gpuMs === null ? null : `GPU ${s.gpuMs.toFixed(1)} ms`, `${s.width} × ${s.height}`].filter(Boolean).join('   ');
  }

  function tick(now) {
    if (dead) return;
    raf = requestAnimationFrame(tick);
    const verdict = pacer.tick(now);
    if (verdict === 'fail') { fail('too slow'); return; }
    if (verdict === 'skip') return;
    if (show(now)) tell(now);
  }
  view.resume = () => {
    if (dead || still) return;
    cancelAnimationFrame(raf);
    last = null; pacer.rest();
    raf = requestAnimationFrame(tick);
  };
  view.setLight = (to = 'cycle') => { if (to !== light) { light = to; moodAsOf = -1e9; } };
  view.setSway = (to = true) => { sway = to; }; // what is swinging comes to rest by itself
  // Another cabin, fetched and ready, or null if its pictures would not come;
  // and the change of seat itself. Apart, so the caller can fade in between.
  view.fetchCabin = async (id, expired = () => false) => {
    const turn = ++turnId;
    clear(pendingSeat);
    pendingSeat = null;
    const cancelled = () => dead || turn !== turnId || expired();
    const next = await loadCabin(id, picture, big, on, winter, cancelled).catch(() => null);
    if (cancelled()) { clear(next); return null; }
    pendingSeat = next;
    return next;
  };
  view.sit = (next) => {
    if (dead || !next || next !== pendingSeat) return;
    pendingSeat = null;
    sit(next); last = null; pacer.rest(); show(performance.now());
  };
  // Switch whichever lamp was tapped, if one was.
  view.tap = (target) => {
    const lamp = target?.closest?.('.trainwin__lamp')?.dataset.lamp;
    if (!lamp || dead) return;
    turn(lamp, !on[lamp]);
    if (still) { last = null; show(performance.now()); }
  };
  view.pause = () => { cancelAnimationFrame(raf); sound?.mute(); };

  // Capture the first frame even when reduced motion defers the next one.
  if (gear) sound = trainSound(gear, () => x);
  if (!show(performance.now())) return null;
  if (gl.isContextLost()) { fail('context lost'); return null; }
  const over = running.at(-1);
  const under = Boolean(over?.front && !front);
  if (under) running.splice(-1, 0, view);
  else { over?.pause(); running.push(view); }
  if (still) {
    // No motion: one frame, repainted only as the light changes.
    timer = setInterval(() => { last = null; show(performance.now()); }, 60000);
  } else if (!under) view.resume();
  requestAnimationFrame(() => root.classList.add('is-in'));
  handed = true;
  return view;
}
