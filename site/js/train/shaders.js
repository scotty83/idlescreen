// The programs that draw the view. All colour is worked in display space: the
// look is a painted one, matched to painted art, not a physical one.
//
// The projection is written out by hand (place(), below). The window is a hole
// in a wall that the camera never moves behind, and
// the horizon sits where the plate's perspective wants it rather than mid-glass.

import { SIDING_START, SIDING_RADIUS } from './ride.js';
import { HALF_SPAN } from './crossings.js';
import { SIZE as NOISE_SIZE } from './noise.js';
import { ARM, GRID_PERIOD, BREEZE, WOOD_TO, GATE, LANE, BROOK, MAX_FLOCK } from './scenery.js';
import { CLIMB, EDGE } from './plateau.js';

// The ground's season is fixed when the ride starts. Let the driver fold
// away the other season's shading. Falling snow still varies along the line.
const SEASON = 'uniform float uSnow;';
export function inSeason(source, winter) {
  return source.replace(SEASON, `const float uSnow = ${winter ? '1.0' : '0.0'};`);
}

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D; // the noise carries heights; the default is low
uniform vec3 uProj;   // x scale, y scale, y shift
uniform vec4 uTip;    // roll in projected coordinates, sine and cosine of the bend
uniform float uEye;
uniform float uMirror; // 1 while drawing what the water reflects
uniform vec3 uSun, uAmb, uHaze, uCard, uDir;
uniform float uThick;
${SEASON} // 1 with winter on the ground
`;

const PLACE = `
// A reflected point of height h meets the water at d * eye / (eye + h).
// Keep its projected xy but move depth just in front of that intersection.
float waterDepthOffset(float h) { return 20.0 * h / uEye + 0.01; }
vec4 place(float x, float y, float d) {
  float yy = mix(y, -y, uMirror);
  vec2 turned = vec2(x * uTip.w - d * uTip.z, d * uTip.w + x * uTip.z);
  d = turned.y;
  vec2 at = vec2(turned.x * uProj.x, (yy - uEye) * uProj.y - uProj.z * d);
  return vec4(at + uTip.xy * at.yx, d - 20.0, d); // finite at any distance
}`;

// Distance and low mist, the depth cue the whole look leans on.
const AIR = `
vec3 air(vec3 c, float d, float y) {
  float f = 1.0 - exp(-d * uThick * (0.55 + 0.45 * exp(-max(y, 0.0) / 420.0)));
  f = max(f, 0.40 * exp(-max(y, 0.0) / 20.0) * smoothstep(160.0, 700.0, d));
  return mix(c, uHaze, clamp(f, 0.0, 1.0));
}`;

const CLOUDS = `
float clouds(float n) { return 0.73 + 0.56 * smoothstep(-0.18, 0.22, n); }`;

// Snow in a picture or on a model, its shading as it was rendered, in the light
// that lies on the shore's (LAND): `lies` is its own colour, `up` which way it
// faces, `cloud` the shade of the clouds there.
const SNOW = `
${CLOUDS}
vec3 snowy(vec3 lies, vec3 up, float cloud) {
  float lit = 0.18 + 0.82 * smoothstep(-0.15, 1.0, dot(up, uDir));
  return vec3(0.68, 0.74, 0.84) * min(dot(lies, vec3(0.41)), 1.03) * (uAmb * (0.72 + 0.28 * up.y) + uSun * lit * cloud * 0.80);
}`;

const NOISE = `
uniform sampler2D uNoise;
uniform vec4 uOct[10]; // rotation-and-scale pair, then the offset that carries travel
#ifdef FIXED_ROOTS
uniform vec2 uRoots[24]; // eight terrain offsets for each of three cells
uniform vec4 uBanks[5];
int gCell;
#endif
vec2 octaveAt(vec4 o, vec2 p) {
  return vec2(o.x * p.x - o.y * p.y, o.y * p.x + o.x * p.y) + o.zw;
}
vec3 oct(int i, vec2 p) {
  vec4 o = uOct[i];
#ifdef FIXED_ROOTS
  if (i < 8) o.zw = uRoots[gCell * 8 + i]; // cloud shade still moves
#endif
  vec3 t = texture(uNoise, octaveAt(o, p)).xyz;
  return vec3(t.x, 64.0 * vec2(o.x * t.y + o.y * t.z, -o.y * t.y + o.x * t.z));
}`;

// Scarves of mist lying along the walls: how thick one is at a point. The land and
// whatever stands on it ask alike, or dark trees would stand out of a pale wood.
// `ribbon` is the thinner kind that lies on the fjord itself, in long torn strips
// with clear water between. They narrow with distance as they are seen, not as they
// lie. It runs on a little way up whatever stands in the water, so that the far
// shore's foot is lost where the strip in front of it is thick.
const MIST = `
uniform float uMist, uDawn; // how far it has drifted; how much of it the hour brings
float ribbon(float x, float d) {
  float s = x / 36000.0 + uMist, row = log(d);
  float pocket = textureLod(uNoise, vec2(2.0 * s, 0.07 * row), 0.0).x; // most of it gathers in a few places
  float torn = textureLod(uNoise, vec2(6.0 * s + 0.004 * row, 0.075 * row), 0.0).x + 0.40 * textureLod(uNoise, vec2(15.0 * s, 0.21 * row), 0.0).x;
  return uDawn * smoothstep(-0.02, 0.60, torn + 0.55 * pocket + 0.10) * smoothstep(330.0, 1100.0, d);
}
float scarf(float x, float d, float y, float broad) {
  if (d < 330.0 || y > max(0.048 * d, 0.121 * d + 25.0 * broad)) return 0.0;
  float bank = (y - 0.055 * d - 25.0 * broad) / (0.030 * d), low = max(y, 0.0) / (0.016 * d), thick = 0.0;
  // Only the higher bank fades with distance here. The low layer
  // carries its own fade in ribbon(), shared with the water.
  if (d > 700.0 && abs(bank) < 2.2) thick = smoothstep(700.0, 1700.0, d) * 0.34 * (0.45 + 0.75 * uDawn) * exp(-bank * bank) * smoothstep(-0.20, 0.40, textureLod(uNoise, vec2(x / 36000.0 + uMist, d / 90000.0), 0.0).x);
  if (low < 3.0) thick = max(thick, 0.50 * exp(-low * low) * ribbon(x, d));
  return thick;
}`;

// Low down and near by, trees cling to steeper ground: a small bare scar at the
// forest's foot looks like smoke, not rock. For LAND, SPIRES and what is planted there.
const CLING = `
float cling(float y, float d) { return 0.22 * (1.0 - smoothstep(40.0, 110.0, y)) * (1.0 - smoothstep(900.0, 2500.0, d)); }
// Let noise break up the treeline, but never carry it onto the plateau.
float treeLine(float climb, float broad, float fine) { return climb * max(0.42, 1.0 + broad + 0.6 * fine); }`;

// The open ground along the far shore, for LAND and for the banks its houses stand
// on: rough grass, the picture of the woods' floor three times as large, and bare
// rock where the water keeps it clean. `n` is octaves 3, 4 and 5 there; `wild` is
// how far up from the end of it, in metres: there the forest begins, and nowhere so
// near the water as to leave no shore. Where it is `steep`, 0 to 1, no grass holds.
const SHORE = `
uniform sampler2D uBerry, uRock; uniform vec2 uGrain;
vec3 withered(vec3 c) { return mix(c, vec3(dot(c, vec3(0.35, 0.45, 0.20))) * vec3(1.02, 0.95, 0.88), 0.7 * uSnow); }
float wild(float y, vec3 n) { return y - max(8.5 - 26.0 * n.x - 9.0 * n.y, 3.6 + 3.5 * (n.y + n.z)); }
vec4 open(vec2 p, float y, vec3 n, float steep, vec3 px, vec3 py) { // the last two: how x, distance and height change from pixel to pixel. In alpha, how far it stands out of snow
  vec2 at = vec2(9.0 * (p.x / 640.0 + uGrain.x), -p.y / 115.0), k = vec2(9.0 / 640.0, -1.0 / 115.0);
  vec4 grown = textureGrad(uBerry, at, px.xy * k, py.xy * k);
  float up = y + 7.0 * n.y + 8.0 * n.z - 1.7 - 8.0 * steep + (2.2 + 5.0 * steep) * (grown.a - 0.35);
  vec3 c = mix(vec3(0.23, 0.30, 0.14), vec3(0.40, 0.42, 0.23), clamp(0.5 + 0.9 * n.x + 0.8 * n.z + 0.9 * n.y, 0.0, 1.0)) * (0.25 + 2.6 * dot(grown.rgb, vec3(0.35, 0.45, 0.20)));
  c = withered(c);
  up -= 3.4 * uSnow; // what grows so low is under the snow, or was never there: it thins onto stones
  float out_ = 0.45 - 0.5 * (grown.a - 0.35);
  if (up < 1.0) {
    // Upright, or it streaks where the shore is steep, and its beds aslant, or they lie along the water like the grain of a plank.
    float s = p.x / 640.0 + uGrain.x, h = y + 0.05 * p.y + 9.0 * n.y + 5.0 * n.x; vec2 hx = vec2(px.x, px.z + 0.05 * px.y), hy = vec2(py.x, py.z + 0.05 * py.y);
    vec3 bare = textureGrad(uRock, vec2(14.0 * s + h / 60.0, 4.0 * s - h / 34.0), vec2(hx.x * 14.0 / 640.0 + hx.y / 60.0, hx.x * 4.0 / 640.0 - hx.y / 34.0), vec2(hy.x * 14.0 / 640.0 + hy.y / 60.0, hy.x * 4.0 / 640.0 - hy.y / 34.0)).rgb;
    bare *= 0.62 + 1.9 * dot(grown.rgb, vec3(0.35, 0.45, 0.20)); // and broken into stones
    bare = mix(bare, vec3(dot(bare, vec3(0.35, 0.45, 0.20))) * vec3(0.72, 0.76, 0.81), 0.85 * uSnow); // cold and damp in winter
    c = mix(bare * vec3(0.76, 0.75, 0.70) * mix(0.45, 1.0, smoothstep(0.1, 1.0, y)), c, smoothstep(-0.35, 0.35, up + 2.0 * (0.36 - bare.g))); out_ = mix(bare.g, out_, smoothstep(0.0, 1.0, up)); // dark where it is wet, and grass in its clefts
  }
  return vec4(c, out_);
}`;

const ARMS = `
uniform vec4 uArm[7]; // the fjords: middle, half-width at the shore, length, turn
uniform float uCell; // how far into its own stretch the train is: the middle one is there
int armIndex(float x) { return int(floor((x + uCell) / ${ARM}.0)) + 3; }
float cove(float wave, float broad, float shore) {
  return 0.25 * sin(wave) + 0.42 * broad + 0.30 * shore;
}`;

// The far shore. Mirrored on the CPU by landHeight() in scenery.js.
// Where the line climbs above the trees (plateau.js) the mountains are worn down onto a
// rolling floor. `uHigh` lies beside the fjords: how far from each to the middle of
// the plateau there, and half its length. Negative values give the town inlet half-width.
const TERRAIN = `${ARMS}
#ifdef FIXED_ROOTS
uniform vec2 uTops[5]; // beside uBanks, and as they are
#define HIGH uTops
#else
uniform vec2 uHigh[7];
#define HIGH uHigh
#endif
float gHigh; // 0 by the water to 1 on the plateau
// The land's fragments use the first three octaves, the slope without
// its ridges and what the ridges weigh. Treetops also use octaves 4 and 5.
vec3 gOct[5]; vec2 gLow, gRise; float gWeigh, gWall, gLie; // and how level the land lies at large, 1 to 0
float gCrease;
vec3 terrain(vec2 p) { // height, d/dx, d/dd
  vec3 s = oct(6, p);
  vec3 b = oct(2, p);
  float a = p.y - 320.0 - 150.0 * s.x - 60.0 * b.x;
  vec2 da = vec2(0.0, 1.0) - 150.0 * s.yz - 60.0 * b.yz;
  gHigh = 0.0; vec2 dhigh = vec2(0.0);
  float e = 1e9, clear = 1.0; vec2 de = vec2(0.0), dclear = vec2(0.0); // how far outside the nearest fjord, and how clear of them all
#ifdef FIXED_ROOTS
  int mid = gCell + 1;
#else
  int mid = clamp(armIndex(p.x), 1, 5);
#endif
  for (int i = mid - 1; i <= mid + 1; i++) {
#ifdef FIXED_ROOTS
    vec4 m = uBanks[i];
    m.x += float(i - mid) * ${ARM}.0;
#else
    vec4 m = uArm[i];
#endif
    if (HIGH[i].y > 0.0) {
      float hold = clamp((p.y - 170.0) / 280.0, 0.0, 1.0), from = p.x - m.x - HIGH[i].x;
      float half_ = HIGH[i].y - 250.0 * (1.0 - hold * hold * (3.0 - 2.0 * hold)) + 0.22 * min(p.y, 3200.0);
      float edge = clamp((abs(from) - half_) / ${EDGE}.0, 0.0, 1.0), up = 1.0 - edge * edge * (3.0 - 2.0 * edge);
      if (up > gHigh) {
        gHigh = up;
        dhigh = 6.0 * edge * (1.0 - edge) / ${EDGE}.0 * vec2(from < 0.0 ? 1.0 : -1.0, 250.0 * 6.0 * hold * (1.0 - hold) / 280.0 + (p.y < 3200.0 ? 0.22 : 0.0));
      }
    }
    float at = p.y / 1100.0 + m.w, off = p.x - m.x - 0.10 * p.y * sin(at), bank = off < 0.0 ? -1.0 : 1.0;
    // Each bank keeps its own line: shoulders, coves, never both the same.
    float wide = m.y * max(1.0 - p.y / m.z, 0.0), wave = p.y / 480.0 + 3.0 * m.w + 1.7 * bank;
    // Past its end its two sides meet: rounded there, or they would fold the land in a line.
    float g = clamp((p.y / m.z - 1.0) / 0.2, 0.0, 1.0), s0 = 260.0 * g * g * (3.0 - 2.0 * g), ds0 = 260.0 * 6.0 * g * (1.0 - g) / (0.2 * m.z), far = max(length(vec2(off, s0)), 0.01), lean = s0 > 0.0 ? off / far : bank;
    float q = far - m.y * (1.0 - p.y / m.z) + wide * cove(wave, b.x, s.x);
    vec2 dq = vec2(lean, -lean * 0.10 * (sin(at) + p.y / 1100.0 * cos(at)) + s0 * ds0 / far + m.y / m.z + wide * 0.25 * cos(wave) / 480.0) + wide * (0.42 * b.yz + 0.30 * s.yz);
    if (HIGH[i].y < 0.0 && p.y < 1600.0) {
      float across = p.x - m.x - 0.025 * p.y * sin(at);
      float edge = abs(across) + HIGH[i].y * (1.0 - 0.55 * (0.42 * b.x + 0.30 * s.x));
      vec2 dedge = sign(across) * vec2(1.0, -0.025 * (sin(at) + p.y / 1100.0 * cos(at)))
                 - HIGH[i].y * 0.55 * (0.42 * b.yz + 0.30 * s.yz);
      float shore = edge - 0.52 * clamp(edge, 0.0, 50.0);
      if (edge > 0.0 && edge < 50.0) dedge *= 0.48;
      float t = clamp((p.y - 650.0) / 950.0, 0.0, 1.0), weight = 1.0 - t * t * (3.0 - 2.0 * t);
      dq += (dedge - dq) * weight - vec2(0.0, (shore - q) * 6.0 * t * (1.0 - t) / 950.0);
      q += (shore - q) * weight;
    }
    if (q < e) { e = q; de = dq; }
    float k = clamp((q - 250.0) / 1250.0, 0.0, 1.0), f = clamp((p.y / m.z - 1.0) / 0.4, 0.0, 1.0); // and none past its end
    float near = (1.0 - k * k * (3.0 - 2.0 * k)) * (1.0 - f);
    vec2 dnear = -6.0 * k * (1.0 - k) / 1250.0 * (1.0 - f) * dq;
    dclear = dclear * (1.0 - near) - clear * dnear; clear *= 1.0 - near;
  }
  float by = 1.0 - clear; vec2 dby = -dclear;
  da = da * (1.0 + 1.5 * by) + 1.5 * a * dby; a *= 1.0 + 1.5 * by;
  // A crest inside the terrain cell can stand above its triangles.
  // Allow half a LAND_GRID column and row, even for a nearly vertical seam.
  gCrease = abs(a - 4.4 * e) - p.y * dot(vec2(0.0029, 0.016), abs(da - 4.4 * de));
  if (4.4 * e < a) { a = 4.4 * e; da = 4.4 * de; }
  float raw = a * 0.15;
  float knee = clamp(raw - 20.0, 0.0, 28.0); // eases to level: a hard stop shows as a crease
  float low = clamp(raw, -8.0, 48.0) - knee * knee / 56.0;
  vec2 dlow = raw > -8.0 ? 0.15 * da * (1.0 - knee / 28.0) : vec2(0.0);
  // Lift the smaller ridges beyond the inhabited shore. Remove their
  // average rise so the extra relief leaves the same room for sky.
  float relief = 0.85 * smoothstep(1200.0, 2800.0, p.y);
  float r = -0.016 * relief, amp = 0.5; vec2 dr = vec2(0.0), dr3 = vec2(0.0);
  for (int i = 0; i < 6; i++) {
    if (i == 3) { dr3 = dr; amp *= 1.0 + relief; }
    vec3 n = i == 2 ? b : oct(i, p);
    if (i < 5) gOct[i] = n;
    float side = sqrt(n.x * n.x + (i < 2 ? 0.000064 : i < 4 ? 0.0004 : 1e-9)), k = max(0.0, 1.0 - 1.7 * side); // the great ridges are blunt: a sharp one turns from snow to rock in a line
    r += amp * k * k;
    dr -= amp * 2.0 * k * 1.7 * n.x / side * n.yz;
    amp *= 0.36;
  }
  float v = clamp(0.78 + 1.75 * oct(7, p).x, 0.10, 1.5);
  v = mix(v, max(v, 1.0), by);
  float t = clamp((a - 40.0) / 1660.0, 0.0, 1.0);
  // Open country eases up from the water; a fjord's wall goes straight up and rounds off.
  float m0 = t * t * (3.0 - 2.0 * t), m1 = 1.0 - (1.0 - t) * (1.0 - t) * (1.0 - t), m = mix(m0, m1, 0.4 * by);
  float dm = mix(6.0 * t * (1.0 - t), 3.0 * (1.0 - t) * (1.0 - t), 0.4 * by) / 1660.0;
  float w = min(p.y, 6500.0) * v, q = 0.02 + 0.195 * r + 0.06 * by;
  // Peaks crowd together under a soft ceiling, to leave the sky its room; a few
  // valleys let theirs through.
  float h = low + m * w * q, over = max(h / p.y - 0.175, 0.0), room = 0.06 + 0.10 * smoothstep(1.05, 1.45, v), ease = exp(-over / room);
  float sunk = over > 0.0 ? 0.175 + room * (1.0 - ease) + 0.04 * over - (0.175 + over) * (ease + 0.04) : 0.0;
  float crest = 0.14 * (1.0 - ease); // under the ceiling the ridges still stand up
  if (over > 0.0) ease += 0.04; // and a little of every peak's own shape shows
 
  // (Under the water the slope is painted as if it went on down: level there, a wall's
  // foot would show scraps of forest, halfway to its next corner.)
  gWall = 0.06 * by; gLow = ease * (0.15 * da * (1.0 - knee / 28.0) + m * w * 0.06 * dby) + vec2(0.0, sunk); gRise = ease * w * (dm * da + 0.4 * (m1 - m0) * dby); gWeigh = ease * m * w * 0.195 + crest * p.y;
  vec2 lie = gLow + gWeigh * dr3 + gRise * q; gLie = 1.0 / sqrt(1.0 + dot(lie, lie) * 0.75);
  float y = over > 0.0 ? p.y * (0.175 + room * (1.04 - ease) + 0.04 * over + crest * (r - 0.72)) : h;
  if (gHigh > 0.0) {
    float c = clamp((clear - 0.1) / 0.5, 0.0, 1.0), g = c * c * (3.0 - 2.0 * c);
    dhigh = dhigh * g + gHigh * 6.0 * c * (1.0 - c) / 0.5 * dclear; gHigh *= g;
    float k = clamp((p.y - 170.0) / 250.0, 0.0, 1.0), f = clamp((p.y - 1500.0) / 3000.0, 0.0, 1.0);
    vec2 out_ = vec2(0.0, 1.0), dk = out_ * 6.0 * k * (1.0 - k) / 250.0, dwear = out_ * -0.36 * 6.0 * f * (1.0 - f) / 3000.0;
    k = k * k * (3.0 - 2.0 * k);
    float wear = 0.86 - 0.36 * f * f * (3.0 - 2.0 * f), left = 1.0 - gHigh * wear, roll = 20.0 + 16.0 * b.x + 7.0 * s.x;
    float floor_ = ${CLIMB - 20}.0 + k * roll + 0.01 * (p.y - 420.0);
    gLow = left * gLow - y * (dhigh * wear + gHigh * dwear) + dhigh * floor_ + gHigh * (dk * roll + k * (16.0 * b.yz + 7.0 * s.yz) + 0.01 * out_);
    gRise *= left; gWeigh *= left;
    y = left * y + gHigh * floor_;
    vec2 lie = gLow + gWeigh * dr3 + gRise * q; gLie = 1.0 / sqrt(1.0 + dot(lie, lie) * 0.75);
  }
  return vec3(y, gLow + gWeigh * dr + gRise * q);
}`;

// Intersect the view ray with a bank in the valley. Only its opacity
// depends on what lies behind it, so its shape continues across the skyline.
const CLOUD_BANK = `
uniform vec2 uClouds; // amount and height
uniform vec2 uShower; // summer rain under low cloud, downward drift
float shower(vec2 ray) {
  if (uShower.x == 0.0) return 0.0;
  float y = mix(uEye, -uEye, uMirror) + 2450.0 * ray.y;
  if (y < -180.0 || y > 520.0) return 0.0; // even the strongest streak cannot reach lower
  // The rain slants downwind from a denser patch of the same cloud.
  float s = uMist + (2450.0 * ray.x + 0.22 * (310.0 - y)) / 36000.0;
  float mass = textureLod(uNoise, vec2(2.0 * s, 0.27), 0.0).x;
  float wet = smoothstep(-0.05, 0.28, mass);
  if (wet == 0.0) return 0.0;
  vec2 streak = vec2(19.0 * s, y / 24000.0 + uShower.y);
  float strands = textureLod(uNoise, streak, 0.0).x + 0.36 * textureLod(uNoise, 3.0 * streak, 0.0).x;
  float veil = smoothstep(-90.0, 65.0, y + strands * 60.0) * (1.0 - smoothstep(150.0, 520.0, y));
  return uShower.x * wet * veil * clamp(0.52 + 0.98 * strands, 0.0, 0.81);
}
float cloudBank(vec2 ray) { // mirrored by cloudBank in scenery.js for the cabin
  const float depth = 2450.0;
  float eye = mix(uEye, -uEye, uMirror);
  float altitude = eye + depth * ray.y - 250.0 * uClouds.y;
  if (uClouds.x == 0.0 || altitude <= 65.0 || altitude >= 620.0) return 0.0;
  // Integer turns keep the moving noise continuous when uMist wraps.
  float s = uMist + ray.x * (depth / 36000.0);
  float lift = textureLod(uNoise, vec2(s, 0.37), 0.0).x;
  // A high bank can swallow a summit. Keep holes between the billows
  // and let one continuous silhouette cross both rock and open sky.
  float cap = smoothstep(0.35, 0.95, uClouds.y);
  float h = (altitude - 310.0 - 155.0 * lift) / (144.0 + 60.0 * cap);
  vec2 q = vec2(2.0 * s, h / 64.0 + 0.27);
  float mass = textureLod(uNoise, q, 0.0).x
             + 0.42 * textureLod(uNoise, q * 3.0, 0.0).x
             + 0.16 * textureLod(uNoise, q * 8.0, 0.0).x;
  float veil = smoothstep(-0.24, 0.61, mass + 0.38 * lift + 0.09 + 0.18 * cap - 0.39 * abs(h));
  return (0.54 + 0.43 * cap) * uClouds.x * veil * smoothstep(65.0, 175.0, altitude)
       * (1.0 - smoothstep(450.0, 620.0, altitude));
}`;

const SKYLIGHT = `
vec3 skyLight(vec3 c, vec3 layers) {
  c = mix(c, uHaze + 0.14 * uSun, layers.x);
  c += (1.0 - c) * vec3(1.0, 0.91, 0.70) * layers.y;
  return mix(c, uHaze * vec3(0.66, 0.70, 0.77), layers.z);
}`;

export const SKY = {
  vert: `#version 300 es
out vec2 vN;
void main() { vN = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(vN, 0.99999, 1.0); }`,
  frag: `${HEAD}${NOISE}
uniform float uMist;
${CLOUD_BANK}${SKYLIGHT}
in vec2 vN; out vec4 o;
uniform sampler2D uDay, uGold;
uniform vec3 uMood; uniform float uSunUp; uniform vec4 uSkyAt; // drift, aspect scale, aurora clock, aurora strength
uniform float uFalling, uVeil;
uniform vec4 uMeteor;
// One hanging curtain of the northern lights: a sharp folded hem, rays rising
// from it, green below and violet where it thins out.
vec3 curtain(float x, float s, float seed, float hem, float tall) {
  float t = uSkyAt.z;
  x += 0.22 * (s - hem); // the rays lean together
  float sway = texture(uNoise, vec2(x * 0.013 + t + seed, seed)).x;
  float fold = texture(uNoise, vec2(x * 0.050 - 2.0 * t + seed, 0.47 + seed)).x;
  float xw = x + 0.30 * fold; // folds bunch the rays where the curtain turns
  float y = hem + 0.30 * sway + 0.085 * fold;
  float ray = 0.60 + 1.25 * texture(uNoise, vec2(xw * 0.30 + 3.0 * t, 0.61 + seed)).x + 0.60 * texture(uNoise, vec2(xw * 1.05 - 4.0 * t, 0.83 + seed)).x;
  ray = max(ray, 0.10);
  float lit = smoothstep(-0.22, 0.20, texture(uNoise, vec2(x * 0.012 - 2.0 * t, 0.19 + seed)).x);
  float up = (s - y) / (tall * (0.55 + 0.75 * ray));
  float glow = smoothstep(-0.14, 0.06, up) * exp(-max(up, 0.0) * 2.3);
  vec3 tint = mix(vec3(0.20, 1.0, 0.52), vec3(0.62, 0.24, 0.88), smoothstep(0.22, 0.95, up));
  return tint * glow * ray * (0.12 + 0.88 * lit);
}
float star(vec2 p) {
  vec2 c = floor(p), f = fract(p) - 0.5;
  uvec2 q = uvec2(ivec2(c) + 4096); uint h = q.x * 1597334677u ^ q.y * 3812015801u; h = (h ^ (h >> 15)) * 2246822519u; h ^= h >> 13;
  float a = float(h & 1023u) / 1023.0, b = float((h >> 10) & 1023u) / 1023.0, m = float((h >> 20) & 1023u) / 1023.0;
  return (1.0 - smoothstep(0.0, 0.11, length(f - (vec2(a, b) - 0.5) * 0.7))) * step(0.86, m) * (0.35 + 0.65 * a);
}
void main() {
  vec2 at = (vN - uTip.xy * vN.yx) / (1.0 - uTip.x * uTip.y); // the tip of it undone
  float ray = at.x / uProj.x, forward = uTip.w - ray * uTip.z;
  at.x = (ray * uTip.w + uTip.z) * uProj.x / forward;
  float s = (at.y + uProj.z) / (uProj.y * forward); // slope above the horizon
  if (uMirror > 0.5) s = -s;
  vec2 uv = vec2(at.x * 0.5 * uSkyAt.y + uSkyAt.x, 1.0 - clamp(s / 0.42, 0.004, 0.996));
  vec3 day = texture(uDay, uv).rgb, gold = texture(uGold, uv).rgb;
  float up = clamp(s / 0.28, 0.0, 1.0);
  // Evening settles over the painted clouds: peach low down, toward the sun.
  float west = exp(-abs(at.x / uProj.x + 0.40) * 1.5);
  gold = mix(vec3(dot(gold, vec3(0.35, 0.45, 0.20))), gold, 0.62) * vec3(1.02, 0.99, 0.97);
  gold = mix(gold, mix(vec3(0.80, 0.73, 0.80), vec3(1.0, 0.83, 0.62), west), 0.80 * exp(-max(s, 0.0) * 8.0));
  vec3 c = day * uMood.x + gold * uMood.y;
  // Low sun on the left at golden hour.
  float x = at.x / uProj.x;
  c += uMood.y * vec3(1.0, 0.62, 0.28) * (0.55 * exp(-length(vec2(x + 0.40, (s - uSunUp) * 1.6)) * 7.0));
  c += uMood.y * vec3(0.9, 0.7, 0.4) * exp(-length(vec2(x + 0.40, s - uSunUp)) * 34.0);
  float sunDisc = uMood.y * (1.0 - smoothstep(0.0135, 0.0155, length(vec2(x + 0.40, s - uSunUp))));
  if (uMood.z > 0.001) {
    float cloud = smoothstep(0.55, 1.0, dot(day, vec3(0.5, 0.35, 0.15)));
    vec3 n = mix(vec3(0.085, 0.15, 0.27), vec3(0.012, 0.027, 0.075), pow(up, 0.75));
    vec2 sp = vec2(x, s) * 95.0;
    n += (star(sp) + 0.6 * star(sp * 1.9 + 31.0)) * smoothstep(0.02, 0.16, s) * (1.0 - cloud * 0.9) * vec3(0.85, 0.92, 1.0);
    if (uMeteor.w > 0.0) {
      vec2 delta = uMeteor.xy - vec2(x, s);
      vec2 path = normalize(vec2(0.18 * uMeteor.z, -0.079));
      float back = dot(delta, path), width = length(delta - max(back, 0.0) * path);
      float trail = exp(-max(back, 0.0) * 69.0 - width * 1900.0);
      float head = exp(-length(delta) * 550.0);
      n += vec3(0.76, 0.88, 1.0) * (head + trail) * uMeteor.w * (1.0 - cloud);
    }
    n = mix(n, vec3(0.13, 0.19, 0.31), cloud * 0.55);
    vec2 mo = vec2(x + 0.31, s - 0.232);
    // The halo widens through cirrus. Keep the maria fixed to the moon,
    // even as the window rocks and the veil crosses its face.
    float radius = length(mo), halo = 0.0;
    if (radius < 0.30) {
      float veil = clamp(2.5 * textureLod(uNoise, vec2(uVeil, 0.31) + mo * vec2(0.13, 0.48), 0.0).r + 0.14, 0.0, 1.0);
      halo = exp(-radius * 18.0) * (1.0 - smoothstep(0.16, 0.30, radius));
      n += vec3(0.30, 0.38, 0.52) * halo * (0.52 + 0.62 * veil);
      if (radius < 0.0125) {
        float mare = textureLod(uNoise, mo * 2.8 + 0.27, 0.0).r + 0.48 * textureLod(uNoise, mo * 8.0, 0.0).r;
        vec3 disc = vec3(1.0, 0.985, 0.91) * (1.0 - 0.20 * smoothstep(-0.07, 0.32, mare) - 0.10 * smoothstep(0.008, 0.0125, radius));
        // Cloud softens the disc without letting stars shine through it.
        disc = mix(disc, vec3(0.47, 0.55, 0.68), 0.60 * veil);
        n = mix(n, disc, 1.0 - smoothstep(0.0106, 0.0125, radius));
      }
    }
    // The aurora is closer than the moon. Let the same rays cross its
    // face, losing contrast gradually in the glare of the halo.
    if (uSkyAt.w > 0.0) {
      vec3 lights = curtain(x, s, 0.0, 0.130, 0.17) + 0.80 * curtain(x, s, 0.29, 0.165, 0.15) + 0.50 * curtain(x, s, 0.57, 0.095, 0.12);
      vec3 glow = (lights * 0.90 + vec3(0.015, 0.065, 0.045)) * uSkyAt.w * (1.0 - 0.6 * cloud);
      n += glow * (1.0 - 0.50 * halo) * (1.0 - min(n, 1.0) * halo);
    }
    c += n * uMood.z;
  }
  c = mix(c, uHaze, exp(-max(s, 0.0) * 34.0) * 0.72);
  c = mix(c, vec3(1.0, 0.97, 0.86), sunDisc);
  c = mix(c, uHaze * mix(1.0, 0.84, up), 0.90 * uFalling); // cloud down on the hills
  // Diffuse the sun and cool the blue behind a passing summer shower.
  if (uSnow < 0.5) c = mix(c, uHaze * vec3(0.92, 0.87, 0.83), 0.72 * uShower.x);
  float bank = cloudBank(vec2(at.x / uProj.x, s));
  float rain = shower(vec2(at.x / uProj.x, s));
  o = vec4(skyLight(c, vec3(bank, 0.0, rain)), 1.0);
}`,
};

// The reflected camera looks from below the water. Project both views
// onto the same bank, with the nearer slopes gradually hiding it.
const WEATHER = `
${CLOUD_BANK}
uniform vec3 uMood;
uniform float uFalling;
vec3 weather(float x, float d, float y) {
  float far = smoothstep(850.0, 2400.0, d);
  if (far == 0.0 || uClouds.x == 0.0) return vec3(0.0);
  float eye = mix(uEye, -uEye, uMirror);
  float cloud = cloudBank(vec2(x, y - eye) / d);
  float light = (uMood.x + uMood.y) * (1.0 - uFalling);
  float beam = 0.0;
  if (light > 0.0 && y < 0.23 * d) {
    // Project the gaps in the cloud onto a plane 3.6 km up the valley.
    float across = uMist + (x + (y - uEye) * (0.68 + 0.55 * uMood.y)) / d * 0.10;
    float gap = textureLod(uNoise, vec2(across * 2.0, 0.47), 0.0).x;
    float streak = textureLod(uNoise, vec2(across * 8.0, 0.33), 0.0).x
                 + 0.38 * textureLod(uNoise, vec2(across * 21.0, 0.23), 0.0).x;
    beam = light * smoothstep(0.04, 0.44, gap + 0.36 * streak)
         * (0.58 + 0.79 * streak) * (1.0 - smoothstep(0.09, 0.23, y / d));
  }
  float rain = shower(vec2(x, y - eye) / d);
  return far * vec3(cloud, max(beam, 0.0) * 0.34 * uClouds.x * (1.0 - rain), rain);
}`;

// Water covers submerged terrain in the main view. Keeping discard out of
// that program lets the GPU reject hidden hillsides before shading them.
const terrainProgram = (mirror) => ({
  vert: `${HEAD}${NOISE}${TERRAIN}${PLACE}
layout(location=0) in vec3 aGrid; // column, distance, spacing of this row
uniform float uAlong;
out vec4 vP; out vec4 vA, vB, vC, vD; out float vHigh;
void main() {
  // Everything slow to change is worked out here, at the corners: there are many
  // fewer of them than pixels.
  vec2 p = vec2(aGrid.x * aGrid.z - mod(uAlong, aGrid.z), aGrid.y);
  float h = terrain(p).x; vHigh = gHigh;
  vA = vec4(gOct[0], gWeigh); vB = vec4(gOct[1], oct(9, p).x); vC = vec4(gOct[2], gWall); vD = vec4(gLow, gRise);
  vP = vec4(p, h, length(gLow + gRise * (0.02 + gWall)));
  gl_Position = place(p.x, h, p.y);
}`,
  frag: `${HEAD}${NOISE}${AIR}${MIST}${WEATHER}${SKYLIGHT}${CLING}${CLOUDS}${SHORE}
in vec4 vP; in vec4 vA, vB, vC, vD; in float vHigh; out vec4 o;
uniform sampler2D uCanopy;
uniform float uStreaks, uSurf;
const bool reflected = ${mirror ? 'true' : 'false'};
void main() {
  float y = vP.z, d = vP.y;
  ${mirror ? 'if (y < 0.0) discard;' : ''}
  vec3 n3 = oct(3, vP.xy), n4 = oct(4, vP.xy), n5 = oct(5, vP.xy);
  float relief = 0.85 * smoothstep(1200.0, 2800.0, d);
  float r = -0.016 * relief, amp = 0.5; vec2 dr = vec2(0.0), dr3 = vec2(0.0);
  for (int i = 0; i < 6; i++) { // as in terrain()
    if (i == 3) { dr3 = dr; amp *= 1.0 + relief; }
    vec3 n = i == 0 ? vA.xyz : i == 1 ? vB.xyz : i == 2 ? vC.xyz : i == 3 ? n3 : i == 4 ? n4 : n5;
    float side = sqrt(n.x * n.x + (i < 2 ? 0.000064 : i < 4 ? 0.0004 : 1e-9)), k = max(0.0, 1.0 - 1.7 * side);
    // Keep the small ridges sharp in silhouette. For lighting only,
    // soften the sudden reversal of their normals across the crest,
    // or a fold running straight at the window draws a vertical seam.
    r += amp * k * k;
    dr -= amp * 2.0 * k * 1.7 * n.x / (i >= 4 ? max(side, 0.035) : side) * n.yz;
    amp *= 0.36;
  }
  vec3 t = vec3(y, vD.xy + vA.w * dr + vD.zw * (0.02 + 0.195 * r + vC.w));
  // Toward the viewer is -d. Far slopes are lit more softly: at full strength
  // their detail reads as crumpled metal.
  float soft = mix(0.85, 0.50, smoothstep(700.0, 4200.0, d)) * mix(0.22, 1.0, smoothstep(30.0, 190.0, y));
  vec3 n = normalize(vec3(-t.y * soft, 1.0, t.z * soft));
  // Treetops, laid on the slope as it is seen rather than as it is walked.
  vec3 coarse = texture(uNoise, vec2(vP.x / 640.0 + uGrain.x, y / 830.0)).xyz;
  float grainX = vP.x / 290.0 + uGrain.y;
  vec3 small = texture(uNoise, vec2(grainX, y / 520.0 + 0.4)).xyz;
  // Above the trees the ground is nearly level, and by height all this would be drawn
  // out toward the window: there it lies on the ground.
  float treeless = 0.0, fringe = 0.0; vec2 gx = dFdx(vP.xy), gy = dFdy(vP.xy);
  if (vHigh > 0.0) {
    float climb = vHigh * (1.0 + max(y, 0.0) / 60.0);
    treeless = smoothstep(0.10, 0.44, climb + 0.16 * n4.x + 0.14 * n5.x);
    // Let the heath run under the last upright spruce. The canopy on
    // the slope must end before it shows through the open ground.
    fringe = smoothstep(0.0, 0.14, treeLine(climb, n3.x, n4.x));
    float flat_ = treeless * (1.0 - smoothstep(0.22, 0.60, length(t.yz)));
    coarse = mix(coarse, textureGrad(uNoise, vec2(vP.x / 640.0 + uGrain.x, d / 480.0), gx / vec2(640.0, 1200.0), gy / vec2(640.0, 1200.0)).xyz, flat_);
    small = mix(small, textureGrad(uNoise, vec2(grainX, d / 210.0), gx / vec2(290.0, 525.0), gy / vec2(290.0, 525.0)).xyz, flat_);
  }
  float g1 = coarse.x, g2 = small.x;
  float grain = mix(g1 + 0.7 * g2, 0.0, smoothstep(1500.0, 4500.0, d)), broad = n3.x, fine = n5.x;
  // Where two slopes meet at a corner of the land, averaging them reads as level
  // ground: put back what that loses.
  float steep = length(t.yz) + max(vP.w - length(vD.xy + vD.zw * (0.02 + vC.w)), 0.0) + 1e-4;
  vec2 px = dFdx(vP.xy), py = dFdy(vP.xy); float hx = dFdx(y), hy = dFdy(y), ax = dFdx(vP.x / d), ay = dFdy((y - uEye) / d);
  float flatness = 1.0 / sqrt(1.0 + steep * steep * 0.75);
  // Trees keep to a slope or not by the lie of the land at large, else every bulge
  // of it would be a round bare hole in the forest.
  vec2 lie = vD.xy + vA.w * dr3 + vD.zw * (0.02 + 0.195 * r + vC.w);
  float high = (1.0 - smoothstep(190.0, 330.0, y + 160.0 * broad)) * (1.0 - treeless), hold = 1.0 / sqrt(1.0 + dot(lie, lie) * 0.75) + 0.10 * broad + cling(y, d), trees = smoothstep(0.50, 0.70, hold) * high;
  // Each covering is worked out only where it shows. A read inside a branch
  // cannot find its own size on the screen, so the sizes are taken out here.
  // The forest begins at the foot of its first trees, not by degrees.
  vec3 here = vec3(broad, n4.x, fine);
  float up = wild(y, here);
  // Pictures on the slope are hung in thin sheets, one behind another, each at a
  // single distance: laid on the ground itself, whatever stands in them leans,
  // and smears wherever the ground is seen edge on.
  float sheet = floor(log(d) * 13.0 + 0.9 * n4.x + 0.8 * g2), at = exp((sheet + 0.5) / 13.0), u = vP.x / d * at, v = (y - uEye) / d * at + uEye;
  vec3 rock = vec3(0.0), wood = vec3(0.0); vec2 crowns = vec2(0.36, 0.42); float rough = 0.45, ledge = 0.54, among = 0.0;
  if (hold < 0.75 || high < 0.99) {
    // A painted rock face, hung as the treetops are, so it never leans.
    // On a wall that runs away from the line it goes by the distance instead, or it
    // would be drawn out into bands there.
    float turned = abs(t.y) / (abs(t.y) + abs(t.z) + 1e-4); turned = reflected ? step(0.5, turned) : smoothstep(0.35, 0.65, turned); vec3 face = vec3(0.0);
    if (turned < 1.0) face = textureGrad(uRock, vec2(vP.x / 1300.0 + uStreaks, -y / 1050.0), vec2(px.x / 1300.0, -hx / 1050.0), vec2(py.x / 1300.0, -hy / 1050.0)).rgb;
    if (turned > 0.0) face = mix(face, textureGrad(uRock, vec2(d / 1300.0, 0.37 - y / 1050.0), vec2(px.y / 1300.0, -hx / 1050.0), vec2(py.y / 1300.0, -hy / 1050.0)).rgb, turned);
    // Nearly level ground draws a row of it out into streaks, like the grain of a plank: there it fades to one grey.
    float level = smoothstep(0.78, 0.92, flatness); face = mix(face, vec3(0.43, 0.41, 0.41), 0.6 * level);
    // Trees keep their hold in its clefts and lose it on its bulges, or their edge is a smooth line and a bare patch among them a hole.
    rough = clamp(face.g, 0.15, 0.80);
    among = smoothstep(0.42, 0.61, hold + 0.10 * (0.45 - rough)) * high; hold += 0.24 * (0.45 - rough); trees = smoothstep(0.50, 0.70, hold) * high;
    // The picture is for walls a kilometre off: nearer, it is there again four times as fine, and the large one shades it.
    float close = (1.0 - smoothstep(900.0, 2500.0, d)) * (1.0 - level);
    if (!reflected && close > 0.0 && trees < 0.85) { // where it will show
      vec2 k = vec2(4.0 / 1300.0, -4.0 / 1050.0);
      vec4 run = turned < 0.5 ? vec4(vP.x * k.x + 4.0 * uStreaks, px.x, py.x, 0.0) : vec4(d * k.x, px.y, py.y, 0.0);
      face = mix(face, textureGrad(uRock, vec2(run.x, y * k.y), vec2(run.y, hx) * k, vec2(run.z, hy) * k).rgb * (0.62 + 0.80 * face.g), close);
    }
    rock = face * (0.98 + 0.30 * broad + 0.22 * fine + 0.12 * g2) * mix(vec3(1.0), vec3(0.40, 0.46, 0.38), (1.0 - 0.3 * uSnow) * among); // mossy, and in their shade, among them
  }
  if (trees > 0.06 && up > -1.5) {
    if (fringe < 1.0) {
      vec2 hung = textureGrad(uCanopy, vec2(u / 320.0 + 2.0 * uGrain.x + 0.37 * sheet, -v / 256.0 + 0.61 * sheet), vec2(ax * at / 320.0, 0.0), vec2(0.0, -ay * at / 256.0)).rg;
      crowns = mix(crowns, hung, smoothstep(0.10, 0.26, steep) * (1.0 - fringe)); // on the level stand real ones
    }
    wood = mix(vec3(0.045, 0.100, 0.080), vec3(0.25, 0.35, 0.165), clamp(crowns.r * 1.25 - 0.10 + 0.22 * grain + 0.40 * broad, 0.0, 1.0));
  }
  // One covering ends where the next begins, tree by tree and ledge by ledge: where
  // they fade into each other, one is seen through the other like fog.
  // Far off, where the crowns are too small to part them, the ground's own unevenness does.
  float q = trees + trees * (1.0 - trees) * (mix(1.5, 3.4, smoothstep(500.0, 1500.0, d)) * (crowns.r - 0.40) + 1.6 * smoothstep(1200.0, 2600.0, d) * (fine + 0.6 * n4.x)), edge = clamp(0.8 * fwidth(q), 0.03, 0.10);
  float stand = smoothstep(0.5 - edge, 0.5 + edge, q);
  float forest = smoothstep(-0.30, 0.30, up + 2.4 * (crowns.r - 0.40)) * (1.0 - fringe);
  vec3 c = mix(rock, wood * mix(0.45, 1.0, smoothstep(0.0, 6.0, up)), stand);
  float bank_ = max(stand, smoothstep(0.40, 0.50, hold)); // the shore runs on past a gap in the trees, but not over the bare cliff
  if (bank_ > 0.0 && forest < 1.0) {
    vec4 shore = open(vP.xy, y, here, 1.0 - smoothstep(0.62, 0.95, flatness), vec3(px, hx), vec3(py, hy));
    float k = bank_ * (1.0 - forest); c = mix(c, shore.rgb * (1.0 - 0.45 * stand * smoothstep(-3.0, 0.2, up)), k); rough = mix(rough, shore.a, k); ledge -= 0.24 * k;
  }
  // Above the trees: heath worn thin over the rock, olive and brown and pale with moss,
  // the rock itself wherever it swells or steepens. Farther off it runs together.
  if (treeless > 0.0) {
    vec2 k9 = vec2(9.0 / 640.0, 1.0 / 90.0), k18 = vec2(18.0 / 1300.0, 1.0 / 95.0), soft_ = vec2(1.0, 0.35);
    vec4 grown = textureGrad(uBerry, vec2(9.0 * (vP.x / 640.0 + uGrain.x), -d / 90.0), px * k9 * soft_, py * k9 * soft_);
    float slate = textureGrad(uRock, vec2(18.0 * (vP.x / 1300.0 + uStreaks), d / 95.0 + 0.02 * y), px * k18 * soft_, py * k18 * soft_).g;
    float leaf = dot(grown.rgb, vec3(0.35, 0.45, 0.20)), patch_ = 0.7 * broad + 0.8 * n4.x + 0.5 * fine;
    vec3 heath = mix(vec3(0.29, 0.29, 0.16), vec3(0.36, 0.28, 0.17), smoothstep(-0.45, 0.50, 0.7 * patch_ + 0.7 * g1 + 0.5 * g2));
    heath = mix(heath, vec3(0.47, 0.47, 0.36), 0.70 * smoothstep(0.02, 0.36, 0.7 * g2 - 0.6 * n4.x + 0.5 * fine)) * (0.50 + 1.9 * leaf);
    float bare = smoothstep(-0.07, 0.13, 0.55 * fine - 0.35 * n4.x + 0.35 * (slate - 0.45) + 0.42 * g1 + 0.22 * g2 + 1.2 * (0.95 - flatness) - 0.11);
    vec3 slab = mix(rock, vec3(0.43, 0.42, 0.39) * (0.40 + 1.25 * slate), smoothstep(0.70, 0.90, flatness));
    c = mix(c, mix(heath, slab, 0.90 * bare), treeless);
    rough = mix(rough, 0.40 + 0.26 * bare + 0.4 * (slate - 0.45), treeless);
  }
  // The waterline: a broken belt the waves and tide keep black, then stones they only
  // splash. It is ragged by the metre, and where the ground is level it runs further in.
  float reach = clamp(1.4 + 2.4 * n4.x + 3.0 * fine + 1.1 * g1 + 0.9 * g2, 0.5, 2.6), belt = 0.0;
  if (y < 6.0) {
    belt = 1.0 - smoothstep(-0.25, 0.25, y - 0.7 * reach + 2.6 * (rough - 0.42));
    c *= mix(vec3(1.0), vec3(0.36, 0.38, 0.40) + 0.10 * uSnow, belt);
  }
  // A little blue ice at the very edge of gently shelving winter coves.
  // Keep the broken rim on the bank, clear of wakes and moored boats.
  if (uSnow > 0.0 && y < 1.0) {
    float ice = smoothstep(0.83, 0.98, flatness) * smoothstep(0.08, 0.29, broad + 0.6 * n4.x);
    c = mix(c, vec3(0.44, 0.60, 0.69) * (0.90 + 0.35 * grain), 0.6 * ice * (1.0 - smoothstep(0.10, 0.50, y + fine)));
  }
  // Bare ribs on the windward side, drifts on the lee. Break the
  // snow line with the same grain and rock that show through it.
  float alpine = max(smoothstep(180.0, 390.0, y), 0.8 * treeless) * (1.0 - stand);
  float drift = alpine * (0.12 * n.x + 0.15 * n4.x + 0.15 * g1 + 0.11 * g2 - 0.055);
  float snow = smoothstep(360.0, 620.0, y + 330.0 * broad + 170.0 * fine + 210.0 * treeless) * smoothstep(0.62, 0.80, flatness + drift + 0.30 * fine + 0.12 * broad);
  snow = smoothstep(0.30, 0.70, snow + 0.85 * (rough - 0.45));
  c = mix(c, vec3(0.74, 0.79, 0.87), snow * 0.94);
  // Winter: open ground white, the forest dark under a broken cover.
  float cover = smoothstep(0.56, 0.68, flatness + drift + 0.10 * fine + ledge * (rough - 0.45));
  cover *= 1.0 - 0.75 * among * (1.0 - stand) * smoothstep(0.0, 6.0, up); // in a gap in the forest it is in their shade, and lies in scraps
  cover = mix(cover, clamp(crowns.g * 1.05 - 0.05 + 0.16 * grain, 0.04, 0.92), stand * forest);
  // Follow the folds in the hillside with a finer layer of the rock
  // already on it. Take derivatives before branching so the streaks
  // filter down at a distance and stay put as the train passes.
  vec2 bed = vec2(grainX, (y + 0.09 * d + 17.0 * fine + 10.0 * n4.x + 1.1 * g1) / 182.0);
  vec2 bedX = dFdx(bed), bedY = dFdy(bed);
  float field = uSnow * alpine;
  float base = 0.95 + 0.16 * fine + 0.10 * g1;
  vec3 powder = vec3(0.68, 0.74, 0.84) * base;
  if (field > 0.0 && cover > 0.0) {
    float crust = textureGrad(uRock, bed, bedX, bedY).g;
    // Up on the plateau the wind has laid it in low waves, along the way it blows. Two
    // pictures, one over the other: between their two places it would be drawn into whorls.
    if (treeless > 0.0) {
      vec2 k = vec2(1.0 / 290.0, 1.0 / 74.0);
      crust = mix(crust, textureGrad(uRock, vec2(grainX, d / 74.0 + y / 182.0 + 0.10 * fine), gx * k, gy * k).g, treeless);
    }
    float cut = smoothstep(0.11, 0.24, (0.44 - crust) + 0.65 * (0.43 - rough) - 0.16 * fine + 0.22 * n4.x - 0.12 * g2);
    // Light the small drifts with the slopes stored alongside each grain sample.
    float ripple = dot(coarse.yz + 0.5 * small.yz, vec2(-uDir.x, uDir.y));
    float light = 0.94 + 0.12 * fine + 0.035 * g1 + 0.025 * ripple + 0.84 * (crust - 0.43);
    vec3 drifts = vec3(0.68, 0.74, 0.84) * light;
    powder = mix(powder, mix(drifts, rock, 0.90 * cut), field);
  }
  c = mix(c, powder, cover * uSnow * smoothstep(0.15, 0.75, (y - reach) / 1.7 + 1.1 * (0.45 - rough) + 0.5 * g2));
  // Here and there a log the sea has left above it, bleached grey, none of them alike.
  if (!reflected && y > 0.5 && y < 4.5 && d < 650.0) {
    float place = 8.0 * grainX, cell = mod(floor(place), 8.0), kind = fract(sin(cell * 12.9898 + 1.7) * 43758.5453);
    float along = (fract(place) - 0.5) * 36.25 + 14.0 * (kind - 0.5), half_ = 2.0 + 2.6 * kind;
    float off = abs(y - 0.45 - 0.95 * reach - (kind - 0.84) * 0.7 * along), girth = 0.26 * (1.0 - 0.45 * smoothstep(-half_, half_, along));
    // Use fixed terrain grain. Cloud cover (vB.w) drifts over the logs.
    float log_ = step(0.70, kind) * smoothstep(0.02, 0.10, n4.x + 0.5 * broad) * (1.0 - smoothstep(girth, girth + max(abs(hy), 0.08), off)) * (1.0 - smoothstep(half_ - 0.3, half_, abs(along)));
    log_ *= smoothstep(0.65, 0.85, flatness);
    vec3 wood = vec3(0.36, 0.32, 0.28) * (0.60 + 0.9 * rough);
    c = mix(c, mix(wood, powder, 0.32 * uSnow * cover), 0.85 * log_);
  }
  float lit = 0.18 + 0.82 * smoothstep(-0.15, 1.0, dot(n, uDir));
  float shade = clouds(vB.w);
  c *= uAmb * (0.72 + 0.28 * n.y) + uSun * lit * shade * 0.80;
  c *= 1.0 + alpine * (0.38 * (lit - 0.68) + 0.24 * (rough - 0.45) + 0.14 * g1);
  // A little wash climbs the rock and drains back. Keep it broken up
  // along the coast and let it disappear before the lip gets subpixel.
  if (!reflected && y < 1.3 && d < 820.0) {
    float surge = sin(6.2831853 * (uSurf + 6.0 * grainX) + 3.0 * broad);
    float runup = 0.23 + 0.28 * surge + 0.40 * g1 + 0.24 * g2;
    float wash = (1.0 - smoothstep(runup - 0.12, runup + 0.28, y)) * smoothstep(-0.15, 0.29, fine + 0.72 * g2 + 0.2 * surge);
    c = mix(c, min(uAmb + 0.42 * uSun, 1.0), 0.40 * wash * (1.0 - smoothstep(430.0, 820.0, d)));
  }
  c = air(c, d, y);
  c = mix(c, uHaze, 0.17 * alpine * smoothstep(2400.0, 6300.0, d));
  c = mix(c, uHaze, scarf(vP.x, d, y, n3.x));
  o = vec4(skyLight(c, weather(vP.x, d, y)), 1.0);
}`,
});
export const LAND = terrainProgram(false);
export const LAND_MIRROR = terrainProgram(true);

// One walk across the two ground meshes. Distances are in metres from
// the gate and the bottom step, so the tracks stay put as the train passes.
const FOOTPATH = `
uniform vec2 uLane; // road centre and direction of bend
uniform vec4 uPath; // gate x and distance, step offset and distance
vec3 footpath(vec3 c, vec2 p, float fine, float broad) {
  if (uLane.y != 0.0 && p.y < ${LANE.far}.0) {
    float bend = smoothstep(${LANE.start}.0, ${LANE.end}.0, p.y);
    float side = abs(p.x - uLane.x - uLane.y * ${LANE.offset}.0 * bend);
    float rut = 1.0 - smoothstep(0.09, 0.39, abs(side - 0.87 + 0.06 * broad));
    float edge = 1.0 - smoothstep(1.86, 2.84, side + 0.53 * fine + 0.26 * broad);
    float grit = textureLod(uNoise, vec2(p.x - uLane.x, p.y) * 0.09, 1.0 + 0.026 * p.y).x;
    vec3 gravel = mix(vec3(0.39, 0.36, 0.33), vec3(0.71, 0.76, 0.83), uSnow);
    c = mix(c, gravel * (1.0 + 0.27 * fine + 0.09 * broad + 0.15 * grit - 0.13 * rut), edge);
  }
  if (uPath.w == 0.0) return c;
  float x = p.x - uPath.x, d = p.y, pixel = fwidth(d);
  if (d > uPath.w + 0.12 || d < uPath.y - 5.0 || abs(x) > 7.0) return c;
  float t = smoothstep(uPath.y, uPath.w, d);
  float bend = 4.0 * t * (1.0 - t);
  float side = x - uPath.z * t - bend * (1.52 * sign(uPath.z) + 0.32 * broad);
  float grit = textureLod(uNoise, mat2(0.14, 0.08, -0.08, 0.14) * vec2(x, d), min(3.0, pixel * 7.0)).x;
  float edge = abs(side) + 0.42 * grit + 0.26 * fine;
  if (uSnow < 0.5) {
    float worn = (1.0 - smoothstep(0.29, 0.84, edge)) * smoothstep(uPath.y - 5.0, uPath.y + 0.5, d);
    vec3 dirt = vec3(0.44, 0.37, 0.25) * (0.89 + 0.46 * grit + 0.33 * fine + 0.22 * c.g);
    return mix(c, dirt, worn * 0.82);
  }
  // Packed snow between uneven banks. The inside edge is in shadow,
  // the heaped snow catches light, and prints fade with foreshortening.
  // Fade into the snow before the 36.5 m grass row can cut the path off.
  float start = smoothstep(uPath.y + 1.5, uPath.y + 4.5, d);
  float stride = (uPath.w - d) / 0.69 + 0.44 * fine;
  float foot = mod(floor(stride), 2.0) * 2.0 - 1.0;
  float along = fract(stride) - 0.5;
  vec2 boot = vec2((side - foot * (0.125 + along * 0.043) - 0.29 * fine) / 0.098, along / 0.27);
  float dent = dot(boot, boot) + 0.52 * grit;
  float print_ = (1.0 - smoothstep(0.16, 1.62, dent)) * (1.0 - smoothstep(0.09, 0.38, pixel));
  float cut = abs(side) + 0.19 * grit + 0.09 * fine + 0.26 * broad;
  float floor_ = 1.0 - smoothstep(0.51, 0.75, cut);
  float hollow = smoothstep(0.10, 0.56, cut) * (1.0 - smoothstep(0.56, 0.75, cut));
  float mound = smoothstep(0.58, 0.83, cut) * (1.0 - smoothstep(0.83, 1.34, edge));
  vec3 packedSnow = vec3(0.88, 0.90, 0.94) - (0.10 * grit + 0.06 * fine + (0.17 - 0.40 * along) * print_);
  float shade = 0.062 + 0.06 * uDir.x * clamp(side * 4.0, -1.0, 1.0);
  return c * mix(vec3(1.0), mix(vec3(1.0), packedSnow, floor_) + (0.085 + 0.12 * broad) * mound - shade * hollow, start);
}`;

// Solid wildlife and the seals' rock share a small vertex-lit pass.
// Pose the head around its shoulder, or the wings about the spine.
export const WILDLIFE = {
  vert: `${HEAD}${PLACE}${AIR}
layout(location=0) in vec4 aBody;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aCoat;
uniform vec4 uAnimal; // xyz, size
uniform vec4 uPose; // facing cosine and sine, bank, ground slope
uniform vec4 uJoint; // pivot xy, cosine and sine
uniform vec2 uSkull;
uniform vec4 uTail; // stock and fluke rotations relative to the spine
uniform bool uSurface;
out vec4 vColor;
out float vHeight;
mat2 turn(vec2 t) { return mat2(t, -t.y, t.x); }
void bend(inout vec3 p, inout vec3 n, vec2 pivot, vec2 rotation) {
  mat2 r = turn(rotation);
  p.xy = pivot + r * (p.xy - pivot);
  n.xy = r * n.xy;
}
void main() {
  vec3 p = aBody.xyz, n = aNormal;
  if (aBody.w == 3.0) bend(p, n, vec2(0.94, 0.47), uSkull);
  // Work inwards from the tips, rotating about the centres of the
  // two rings of vertices shared by adjoining sections of the tail.
  if (aBody.w == 6.0) bend(p, n, vec2(-5.7, 0.02), uTail.zw);
  if (aBody.w >= 5.0) bend(p, n, vec2(-3.2, 0.14), uTail.xy);
  if (aBody.w == 1.0 || aBody.w == 3.0 || aBody.w >= 5.0) {
    bend(p, n, uJoint.xy, uJoint.zw);
  }
  if (abs(aBody.w) == 2.0 || uPose.z != 0.0) {
    mat2 roll = turn(vec2(cos(uPose.z), sin(uPose.z)));
    if (abs(aBody.w) == 2.0) roll *= turn(vec2(uJoint.z, -sign(aBody.w) * uJoint.w));
    p.yz = roll * p.yz;
    n.yz = roll * n.yz;
  }
  p.y += p.x * uPose.w;
  p.xz = turn(uPose.xy) * p.xz;
  n.xz = turn(uPose.xy) * n.xz;
  p = uAnimal.xyz + p * uAnimal.w;
  float sun = smoothstep(-0.35, 1.0, dot(vec3(n.xy, -n.z), uDir));
  vec3 light = uAmb * (0.77 + 0.22 * n.y) + uSun * (0.12 + 0.77 * sun);
  // Feather strips are two-sided. Shade the underside softly across
  // the turn so the wings don't flash as they pass edge-on.
  if (abs(aBody.w) == 2.0 || aBody.w == 4.0) {
    float facing = dot(n, vec3(-p.x, uEye - p.y, -p.z));
    light *= mix(0.76, 1.0, smoothstep(-6.0, 6.0, facing));
  }
  float opacity = uSurface ? 0.32 * (1.0 - smoothstep(0.0, 3.6, p.y)) : 1.0;
  vColor = vec4(air(aCoat * light, p.z, p.y) * opacity, opacity);
  vHeight = p.y;
  gl_Position = place(p.x, p.y, p.z);
  if (uSurface) gl_Position.z -= waterDepthOffset(p.y);
}`,
  frag: `${HEAD}
in vec4 vColor;
in float vHeight;
out vec4 o;
void main() {
  if (uMirror > 0.5 && vHeight < 0.0) discard;
  o = vColor;
}`,
};

// A patch of water and the reflected plume or spray above it.
// The wake stays fixed at the surfacing site after the flukes go under.
export const BLOW = {
  vert: `${HEAD}${PLACE}
uniform vec3 uDive; // site relative to the train, seconds
uniform vec2 uHeading;
out vec2 vLocal;
flat out int vSpray;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1);
  vSpray = gl_VertexID >> 2;
  mat2 heading = mat2(uHeading, -uHeading.y, uHeading.x);
  if (vSpray == 0) {
    vLocal = (corner - 0.5) * vec2(46.0, 32.0);
    vec2 p = uDive.xy + heading * vLocal;
    gl_Position = place(p.x, 0.02, p.y);
    gl_Position.z -= 0.01;
  } else if (vSpray == 1) {
    float age = uDive.z - 1.2;
    vLocal = vec2((corner.x - 0.5) * 9.0, corner.y * 6.5);
    vec2 p = uDive.xy + uHeading * (min(age, 0.65) * 2.1 - 0.42);
    gl_Position = place(p.x + vLocal.x, 0.50 + vLocal.y, p.y);
    if (uMirror > 0.5) gl_Position.z -= waterDepthOffset(0.50 + vLocal.y);
  } else {
    // The flukes slice in from the notch out to the tips over 0.85 s.
    // Each little fan throws spray sideways and forward under gravity.
    float side = (gl_InstanceID & 1) == 0 ? -1.0 : 1.0;
    float reach = (float(gl_InstanceID / 2) + 0.5) / 32.0;
    vec4 seed = fract((float(gl_InstanceID) + 1.0) * vec4(0.4142, 0.7549, 0.5698, 0.6180));
    float age = uDive.z - (7.25 + 0.69 * reach + 0.18 * seed.x);
    float height = age * (1.6 + 2.4 * seed.y + 0.9 * reach - 4.905 * age);
    vLocal = corner * 2.0 - 1.0;
    if (height <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec2 start = vec2(4.1 + 1.14 * reach, side * 2.48 * reach);
    vec2 speed = vec2(4.6 * seed.z - 1.6, side * (1.2 + 2.9 * seed.w));
    vec2 p = uDive.xy + heading * (start + age * speed);
    float radius = (0.17 + 0.36 * seed.x) * (1.0 - 0.7 * age);
    float y = height + vLocal.y * min(height, radius);
    gl_Position = place(p.x + vLocal.x * radius, y, p.y);
    if (uMirror > 0.5) gl_Position.z -= waterDepthOffset(y);
  }
}`,
  frag: `${HEAD}${AIR}
uniform vec3 uDive;
uniform sampler2D uNoise;
in vec2 vLocal;
flat in int vSpray;
out vec4 o;
void main() {
  float t = uDive.z, a;
  vec3 c = min(uAmb + 0.54 * uSun, 1.0);
  if (vSpray == 1) {
    // A short exhalation, then a detached cloud of drifting droplets.
    float age = t - 1.2, h = vLocal.y;
    vec2 uv = vLocal * 0.026 - vec2(-0.012, 0.054) * age;
    float gust = texture(uNoise, uv).x + 0.45 * texture(uNoise, uv * 2.6).x;
    float top = 4.8 * (1.0 - exp(-3.8 * age)) + 0.8 * gust;
    float low = max(0.0, age - 0.52) * 1.65;
    float w = 0.24 + h * 0.23 + 0.36 * age;
    float dx = (vLocal.x + 0.20 * h * age + 0.46 * gust) / w;
    a = exp(-dx * dx) * (1.0 - smoothstep(top - 1.7, top + 0.25, h))
      * smoothstep(low - 0.20, low + 0.50, h) * clamp(0.82 + gust, 0.0, 1.0)
      * smoothstep(0.0, 0.16, age) * (1.0 - smoothstep(0.58, 2.9, age));
    if (uMirror > 0.5) a *= 0.40;
  } else if (vSpray == 2) {
    a = (1.0 - smoothstep(0.0, 1.0, dot(vLocal, vLocal))) * mix(0.49, 0.15, uMirror);
  } else {
    // A broken bow crest, then a patch of disturbed water and two
    // spreading rings, the second where the tail comes down.
    vec2 p = vLocal;
    float chop = textureLod(uNoise, p / 375.0 + vec2(0.0, t * 0.0015), 0.0).x;
    float bubbles = textureLod(uNoise, p / 138.0 - vec2(t * 0.003, 0.0), 0.0).x;
    float side = abs(p.y + 0.95 * chop);
    float body = length(vec2((p.x - 2.1 * (t - 3.0)) * 0.27, side));
    float froth = (1.0 - smoothstep(1.1, 2.6, body)) * (1.0 - smoothstep(3.8, 5.6, t));
    float spread = length(vec2((p.x + 1.3) * 0.61, side));
    float first = abs(spread - 0.92 * t - 0.85 * chop);
    float age = max(t - 7.25, 0.0);
    float radius = length(vec2(p.x - 4.8, side)) - 0.42 * bubbles;
    float second = abs(radius - 1.55 * age);
    float rings = (1.0 - smoothstep(0.1, 1.45, first)) * (1.0 - smoothstep(4.0, 12.0, t))
      + (1.0 - smoothstep(0.0, 1.35, second)) * smoothstep(0.0, 0.85, age);
    a = min(0.90, 0.68 * froth + 0.32 * rings + 0.19 * (1.0 - smoothstep(1.0, 4.0, spread)))
      * clamp(0.54 + 1.15 * chop + 0.84 * bubbles, 0.0, 1.0)
      * smoothstep(0.36, 1.55, t) * (1.0 - smoothstep(8.0, 15.0, t));
    // Churn spreads along the span of the tail, then breaks into foam
    // behind the expanding wave. Leave the centre to settle first.
    float churn = length(vec2(p.x - 4.8 + chop, 0.62 * side)) - 0.72 * bubbles;
    float front = min(4.6, 2.65 * age);
    float foam = (1.0 - smoothstep(front, front + 1.25, churn))
      * smoothstep(0.0, 0.45, age) * (1.0 - smoothstep(1.0, 3.9, age))
      * clamp(0.48 + bubbles + 0.65 * chop, 0.06, 0.78);
    a += (1.0 - a) * foam * smoothstep(0.70 * age - 2.0, 0.70 * age + 0.18, churn);
  }
  o = vec4(air(c, uDive.y, 0.0) * a, a);
}`,
};

// One opaque batch per station or stretch of lineside equipment. Use the
// local metre grid for weathering so it stays fixed as the train passes.
export const RAILWAY = {
  vert: `${HEAD}${PLACE}
layout(location=0) in vec3 aAt;
layout(location=1) in vec4 aPaint;
layout(location=2) in vec2 aLabel;
uniform vec3 uSite;
uniform vec4 uRail; // minute and hour angles, axle xy (at crossings, z is the pulse)
out vec3 vLocal;
out vec4 vPaint;
out vec2 vLabel;
void main() {
  vLocal = aAt; vPaint = aPaint; vLabel = aLabel;
  if (aLabel.x == -1.0 && aLabel.y > 0.0) {
    if (aLabel.y < 2.5) {
      float angle = aLabel.y == 1.0 ? uRail.x : uRail.y;
      float c = cos(angle), s = sin(angle);
      vec2 axle = uRail.zw;
      vLocal.xy = axle + mat2(c, -s, s, c) * (aAt.xy - axle);
    } else {
      // A dim red lens remains visible between flashes.
      vPaint.rgb *= 0.20 + 0.80 * uRail.z;
    }
  }
  vec3 p = vLocal + uSite;
  gl_Position = place(p.x, p.y, p.z);
}`,
  frag: `${HEAD}${NOISE}
in vec3 vLocal;
in vec4 vPaint;
in vec2 vLabel;
uniform sampler2D uSigns, uRock;
uniform bool uSiding;
uniform float uLit, uPlatform; // 0 lineside, 1 Vikstrand, 2 Bjørkli
out vec4 o;
void main() {
  // Depth increases away from us. The light vector uses positive z toward us.
  vec3 raw = cross(dFdx(vLocal), dFdy(vLocal));
  float len = length(raw);
  vec3 n = len > 1e-8 ? raw / len : vec3(0.0, 0.0, 1.0);
  n.xy = -n.xy;
  // Grain runs vertically up walls and across the roof slopes.
  float along = abs(n.x) > 0.7 ? vLocal.z : vLocal.x;
  float grain = texture(uNoise, vec2(along * 0.09, vLocal.y * 0.012)).x;
  float worn = texture(uNoise, vec2(along, vLocal.y + vLocal.z * 0.6) * 0.021).x;
  float snow = uSnow * smoothstep(0.78, 0.88, vPaint.r) * step(vPaint.r, vPaint.b);
  vec3 paint = vPaint.rgb * (1.0 + 0.18 * worn + 0.14 * grain * (1.0 - max(n.y, snow)));
  // Snow softens the weathering and covers the timber grain.
  paint = mix(paint, vPaint.rgb * (0.99 + 0.075 * worn), snow);
  if (uSiding) {
    vec2 bed = vec2(vLocal.x, vLocal.z + vLocal.y) / 5.0;
    float chips = texture(uRock, bed).g;
    paint *= 1.0 + (chips - 0.42) * (1.9 - 1.2 * uSnow) * (1.0 - smoothstep(0.09, 0.15, vLocal.y));
  }
  float station = min(uPlatform, 1.0);
  // Boards on the deck run along the line. Recess the joints and taper
  // them away as they become too fine to resolve.
  float plank = vLocal.z * 3.8;
  float seam = 1.0 - smoothstep(0.0, 0.16, abs(fract(plank) - 0.5));
  float boards = station * (1.0 - smoothstep(0.28, 0.6, fwidth(plank)));
  if (n.y > 0.95 && abs(vLocal.y - 0.55) < 0.09) {
    paint *= mix(vec3(1.0), vec3(1.03, 0.94, 0.85) * (1.0 - 0.3 * seam), boards);
  }
  // Sign UVs start at zero. Take derivatives before the sign edge test.
  vec2 dx = dFdx(vLabel), dy = dFdy(vLabel);
  if (vLabel.x >= 0.0) {
    paint = textureGrad(uSigns, vLabel, dx, dy).rgb;
    snow = 0.0;
  } else if (vLabel.y < -0.5) {
    // The hut snow carries smooth normals in place of tile coordinates.
    vec2 slope = vLabel + 2.0;
    n = vec3(slope.x, sqrt(max(0.0, 1.0 - dot(slope, slope))), -slope.y);
  } else if (vLabel.x < -1.5) {
    // Stagger the joints and soften the overlapping lips as the roof recedes.
    vec2 footprint = abs(dx) + abs(dy);
    vec2 tile = vLabel + vec2(0.5 * mod(floor(vLabel.y), 2.0), 0.0);
    vec2 edge = 0.5 - abs(fract(tile) - 0.5);
    vec2 detail = 1.0 - smoothstep(vec2(0.12), vec2(0.44), footprint);
    vec2 joint = 1.0 - smoothstep(vec2(0.0), vec2(0.065) + footprint, edge);
    paint *= 1.0 + detail.y * (0.04 - 0.14 * joint.x * detail.x - 0.24 * joint.y - 0.06 * fract(tile.y));
  }
  vec3 c = paint * (uAmb * (0.88 + 0.12 * n.y) + uSun * (0.12 + 0.78 * max(dot(n, uDir), 0.0)));
  // Keep detail in snow under direct sun.
  c = mix(c, paint * (uAmb * 0.86 + uSun * (0.12 + 0.46 * max(dot(n, uDir), 0.0))), snow);
  // Recess the valleys behind the clock bay or the two dormers. On the
  // main slope, measure clearance to the projecting roof and its side wall.
  if (station > 0.0 && n.y > 0.45 && n.z > 0.45 && vLocal.y > 4.0) {
    bool clock = uPlatform < 1.5;
    float x = clock ? abs(vLocal.x) : abs(abs(vLocal.x - 2.2) - 2.8);
    float gap = clock ? vLocal.y - (8.13 + 0.22 * uSnow - 2.45 / 2.3 * x)
                      : vLocal.y - (6.69 + 0.16 * uSnow - 0.8 / 0.95 * x);
    float bay = max(x - (clock ? 2.3 : 0.95), gap);
    if (!clock) {
      bay = length(max(vec2(bay, -0.54 - vLocal.z), 0.0));
      float turret = length(max(vec2(abs(vLocal.x - 2.2) - 0.65, 1.0 - vLocal.z), 0.0));
      if (vLocal.y < 7.15) bay = min(bay, turret); // keep the bell roof in the sun
    }
    float flue = clock ? abs(abs(vLocal.x) - 3.7) : abs(vLocal.x - 6.6);
    float contact = length(max(vec2(flue - 0.36, 1.6 - vLocal.z), 0.0));
    c *= 0.81 + 0.19 * smoothstep(0.0, 0.32, min(contact, bay));
  }
  // The canopy shelters the front wall and the back of the platform.
  float shade = station * smoothstep(-4.0, -1.3, vLocal.z) * (1.0 - smoothstep(3.0, 3.55, vLocal.y))
    * (1.0 - smoothstep(5.5, 8.5, abs(vLocal.x - 1.0)));
  c *= (0.60 + 0.40 * smoothstep(0.0, 0.95, vLocal.y)) * (1.0 - 0.37 * shade);
  // Warm spill beneath the awning and around the glazed doors.
  c += uLit * shade * paint * vec3(0.53, 0.29, 0.095);
  if (vLabel.x >= 0.0) c += paint * 0.28 * uLit;
  c = mix(c, vec3(1.0, 0.79, 0.45), min(1.0, max(vPaint.a, 0.0) * 1.33) * uLit);
  if (vPaint.a < 0.0) c = vPaint.rgb;
  o = vec4(c, 1.0);
}`,
};

// The near bank, on our side of the water.
export const GROUND = {
  vert: `${HEAD}${PLACE}
layout(location=0) in vec3 aAt; // across the view (-1..1), distance, height
out vec3 vP;
void main() { vec2 p = vec2(aAt.x * aAt.y, aAt.y); vP = vec3(p, aAt.z); gl_Position = place(p.x, aAt.z, p.y); }`,
  frag: `${HEAD}${NOISE}${AIR}${FOOTPATH}
in vec3 vP; out vec4 o;
uniform float uDrift;
uniform vec3 uYard; // centre, orientation (zero elsewhere), siding flag
uniform sampler2D uRock, uBerry;
uniform float uSummit; // 1 on the plateau
void main() {
  float x = vP.x, d = vP.y;
  float fine = oct(8, vP.xy).x, broad = oct(6, vP.xy).x, shadow = oct(9, vP.xy).x;
  vec3 grass = mix(vec3(0.22, 0.29, 0.10), vec3(0.37, 0.43, 0.17), clamp(0.5 + 0.6 * fine + 0.5 * broad, 0.0, 1.0));
  vec3 c = mix(grass, mix(vec3(0.31, 0.27, 0.15), vec3(0.42, 0.33, 0.20), clamp(0.5 + 0.8 * fine + 0.6 * broad, 0.0, 1.0)), uSummit);
  c = mix(c, vec3(0.80, 0.86, 0.96) * (0.95 + 0.10 * fine + 0.06 * broad) * mix(vec3(0.70, 0.80, 0.97), vec3(1.04, 1.03, 1.0), smoothstep(-0.22, 0.20, texture(uNoise, vec2(vP.x / 420.0 + uDrift, vP.y / 90.0)).x + 0.35 * fine)), uSnow);
  // Match the snow between the grass rows before pressing the path into it.
  float bankSnow = uSnow * (1.0 - smoothstep(34.0, 41.0, d));
  c = footpath(mix(c, vec3(0.79, 0.85, 0.95), bankSnow), vP.xy, fine, broad);
  if (uYard.y != 0.0) {
    vec2 p = vec2((x - uYard.x) * uYard.y, d - 29.0);
    // Loose ballast thins into the turf beyond the sleepers. Keep the
    // stones and weeds fixed to the site when the view is rebased.
    vec4 verge = texture(uBerry, p / 9.0);
    float chips = texture(uRock, p / 5.0).g;
    float dirt = texture(uNoise, p * 0.023).x;
    float edge, shade;
    if (uYard.z > 0.5) {
      const float radius = ${SIDING_RADIUS}.0;
      float track = length(vec2(max(p.x - ${SIDING_START}.0, 0.0), p.y + radius)) - radius;
      edge = length(vec2(min(p.x + 16.0, 0.0), track)) - 2.5;
      shade = edge + 0.9;
    } else {
      edge = length(max(abs(p) - vec2(6.6, 1.5), 0.0)) - 1.4;
      float hut = max(abs(p.x + 2.35) - 2.5, abs(p.y - 0.25) - 1.9);
      float stack = max(abs(p.x - 3.9) - 2.4, abs(p.y) - 1.0);
      shade = min(hut, stack);
    }
    vec3 gravel = mix(vec3(0.39, 0.35, 0.30), vec3(0.68, 0.73, 0.82), uSnow)
      * (1.0 + (chips - 0.42) * (1.9 - uSnow) + 0.38 * dirt + 0.22 * fine);
    float weeds = smoothstep(-0.65, 1.25, edge + 1.9 * dirt + 2.0 * (verge.a - 0.4) + fine);
    vec3 turf = mix(verge.rgb * 1.22, c, max(uSnow, smoothstep(1.0, 3.2, edge)));
    c = mix(gravel, turf, weeds) * (0.47 + 0.53 * smoothstep(-0.1, 0.85, shade));
  }
  float shade = 0.80 + 0.40 * smoothstep(-0.20, 0.20, shadow);
  c *= uAmb + uSun * mix((0.24 + 0.36 * uDir.y) * shade, 0.46, bankSnow);
  o = vec4(air(c, d, 60.0), 1.0);
}`,
};

// The floor of the woods, where the line runs through them.
const FLOOR = 'vec3(1.25, 1.20, 1.10)'; // its pictures were taken in a dimmer light
export const FARM = {
  vert: `${HEAD}${NOISE}${CLOUDS}${PLACE}
layout(location=0) in vec3 aAt;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aRoad;
layout(location=3) in vec3 aField;
uniform vec2 uValley;
out vec3 vAt, vRoad, vField, vLight;
void main() {
  float x = uValley.x + aAt.x * uValley.y;
  vAt = aAt; vRoad = aRoad; vField = aField;
  vec3 n = normalize(vec3(aNormal.x / uValley.y, aNormal.yz));
  float sun = 0.18 + 0.82 * smoothstep(-0.15, 1.0, dot(n, uDir));
  vLight = uAmb * (0.72 + 0.28 * n.y) + uSun * sun * clouds(oct(9, vec2(x, aAt.z)).x) * 0.80;
  gl_Position = place(x, aAt.y, aAt.z);
}`,
  frag: `${HEAD}${AIR}
in vec3 vAt, vRoad, vField, vLight;
uniform sampler2D uBerry, uRock;
out vec4 o;
void main() {
  if (vAt.y < 0.0) discard;
  vec3 c = vField;
  if (c.r < 0.0) {
    vec2 p = vAt.xz;
    vec3 grass = texture(uBerry, p / 14.0).rgb;
    vec3 gravel = texture(uRock, p / 9.0).rgb;
    float fleck = gravel.g - 0.42, patchy = texture(uBerry, p / 57.0).g - 0.3;
    float field = (vField.y + 1.3 * fleck) / 112.0;
    float edge = abs(fract(field + 0.5) - 0.5);
    float plot = fract(floor(field) * 0.618 + step(0.0, vField.z) * 0.34);
    float mown = field * 142.0 + p.y * (plot - 0.5) * 0.56;
    float rows = cos(mown) * (1.0 - smoothstep(1.2, 3.1, fwidth(mown)));
    vec3 crop = mix(vec3(0.23, 0.325, 0.14), vec3(0.62, 0.49, 0.26), plot);
    crop *= 0.53 + 1.47 * grass.g + 0.68 * patchy + 0.027 * rows + fleck * 0.40;
    float slope = smoothstep(389.0, 530.0, p.x) + smoothstep(260.0, 323.0, p.y);
    float planted = smoothstep(0.005, 0.028, edge) * (1.0 - clamp(slope, 0.0, 1.0))
      * smoothstep(20.0, 33.0, abs(vField.z) + 8.0 * patchy) * smoothstep(-629.0, -539.0, p.x);
    c = mix(grass * ${FLOOR} * (0.78 + patchy), crop, planted);
    c = mix(c, vec3(0.69, 0.75, 0.84) * (0.93 + 0.22 * fleck + 0.15 * patchy + 0.05 * planted), uSnow);
    // A gravel lane with pairs of compacted tyre tracks in snow.
    float dist = min(abs(vRoad.x), vRoad.y + max(0.0, abs(vRoad.x - 10.0) - 10.0));
    float blur = min(2.0, fwidth(dist));
    float road = 1.0 - smoothstep(1.8 - blur * 0.3, 2.9 + blur * 0.3, dist + fleck);
    float tracks = 1.0 - smoothstep(0.18, 0.49 + 0.28 * blur, abs(dist - 0.93));
    float yard = 1.0 - smoothstep(-5.0, 5.0, vRoad.z + fleck + patchy * 8.0);
    vec3 lane = mix(vec3(0.56, 0.48, 0.38), vec3(0.57, 0.64, 0.74), uSnow) * (0.94 + fleck - 0.21 * tracks);
    c = mix(c, lane, max(road, yard * 0.58) * (1.0 - smoothstep(440.0, 520.0, abs(p.x))));
    c *= 1.0 - 0.18 * yard * smoothstep(12.0, 23.0, vRoad.x);
    vec3 shore = mix(gravel * vec3(0.66, 0.66, 0.62), gravel.g * vec3(0.81, 0.91, 1.05), uSnow);
    c = mix(shore, c, smoothstep(0.15, 1.65, vAt.y + fleck));
  }
  o = vec4(air(c * vLight, vAt.z, vAt.y), 1.0);
}`,
};

export const WOODS = {
  vert: `${HEAD}${PLACE}
layout(location=0) in vec4 aAt; layout(location=1) in vec3 aMore; // x, height, distance, how shaded by the trees (or below 0, how far above them all); its slope, and what grows there
uniform float uShift;
out vec4 vP; out vec3 vMore; out float vBend;
void main() {
  float x = aAt.x + uShift;
  vP = vec4(x, aAt.z, aAt.y, aAt.w); vMore = aMore;
  // Interpolate the bend between the same rows as the stream bed.
  vBend = ${BROOK.offset}.0 * smoothstep(${BROOK.start}.0, ${BROOK.end}.0, aAt.z);
  gl_Position = place(x, aAt.y, aAt.z);
}`,
  frag: `${HEAD}${NOISE}${AIR}${FOOTPATH}
in vec4 vP; in vec3 vMore; in float vBend; out vec4 o;
uniform sampler2D uBerry, uHeath, uRock; uniform float uFloor, uAwash; // how far along, in their tiles; how high the water stands against it
uniform vec4 uField; // centre, tracks (1) or brook (2), direction, current
vec3 fieldFloor(vec3 c, vec2 p, float fine, float broad) {
  float x = (p.x - uField.x) * uField.z, d = p.y;
  vec2 dx = dFdx(vec2(x, d)), dy = dFdy(vec2(x, d));
  float pixel = abs(dx.y) + abs(dy.y);
  if (uField.y == 0.0 || abs(x) > 30.0 || d > 96.0) return c;
  if (uField.y > 1.5) {
    // A gravel path approaches the bridge from either end. In the
    // shadow beneath the deck the stony bed gives way to dark water.
    float path = abs(d - 58.0 - 0.015 * pow(max(abs(x) - 8.0, 0.0), 2.0) + fine);
    float worn = (1.0 - smoothstep(1.1, 2.2, path)) * (1.0 - smoothstep(11.0, 27.0, abs(x)));
    c = mix(c, mix(vec3(0.47, 0.41, 0.34), c * 0.86, uSnow), worn * (0.84 + 0.26 * fine));
    float across = x - vBend - 0.44 * sin(d * 0.37) - 0.21 * sin(d * 0.73);
    float reach = smoothstep(36.0, 40.0, d) * (1.0 - smoothstep(88.0, 96.0, d));
    if (abs(across) < 5.0 && reach > 0.0) {
      float grit = textureGrad(uRock, vec2(x, d) / 7.0, dx / 7.0, dy / 7.0).g - 0.42;
      float edge = abs(across) + 0.72 * fine + 0.42 * broad + grit;
      float bank = 1.0 - smoothstep(1.5, 3.1, edge + uSnow * 0.85);
      vec3 gravel = vec3(0.38, 0.36, 0.31) * (0.84 + 1.75 * grit + 0.54 * fine + 0.4 * broad);
      c = mix(c, gravel, reach * bank);
      if (edge < 1.8) {
        // Long currents follow the channel. Short cross ripples break up the
        // reflection of the sky. Both advance whole tiles in 48 seconds.
        vec2 flow = vec2(across + 0.28 * fine, d + 0.46 * fine + 0.24 * across * across);
        vec2 run = vec2(0.061, 0.015), riffle = vec2(0.034, 0.056);
        vec3 drift = textureGrad(uNoise, flow * run + vec2(0.0, uField.w), dx * run, dy * run).xyz;
        vec3 wave = textureGrad(uNoise, flow * riffle + vec2(0.008 * drift.x, 3.0 * uField.w), dx * riffle, dy * riffle).xyz;
        float sky = smoothstep(-0.95, 1.12, 0.88 * drift.x + 0.16 * wave.z + 0.30 * wave.x + 0.66 * broad);
        vec3 water = mix(vec3(0.14, 0.23, 0.21), vec3(0.54, 0.65, 0.70), sky);
        water += 0.17 * smoothstep(0.61, 1.24, wave.z + drift.x) + 0.23 * grit;
        water *= 1.0 - 0.36 * smoothstep(0.7, 1.5, edge);
        c = mix(c, water, reach * (1.0 - smoothstep(1.14, 1.62, edge + uSnow * 0.27)));
      }
    }
    return c * (1.0 - 0.57 * (1.0 - smoothstep(1.5, 2.9, abs(d - 58.5))) * (1.0 - smoothstep(5.0, 6.5, abs(x))));
  }
  if (uSnow > 0.5) {
    // Paired wheel ruts turn across the slope. Let the tread marks
    // resolve into a continuous trough when seen at a grazing angle.
    float t = d - 62.0;
    float across = x - (0.74 + 0.012 * t) * t + 0.20 * broad;
    float offset = abs(across) - 1.08 + 0.055 * fine;
    float rim = abs(offset), blur = min(0.46, 0.06 + pixel * 0.45);
    float track = 1.0 - smoothstep(0.22 - blur, 0.26 + blur, rim);
    float tread = cos(15.0 * t + 8.0 * abs(offset)) * (1.0 - smoothstep(0.09, 0.24, pixel));
    float strength = smoothstep(42.0, 51.0, d) * (1.0 - smoothstep(78.0, 90.0, d)) * (1.0 - smoothstep(20.0, 28.0, abs(x)));
    c *= 1.0 + strength * (0.09 * (1.0 - smoothstep(0.32, 0.58, rim)) - track * (0.33 + 0.08 * tread + 0.13 * fine));
  }
  return c;
}
void main() {
  float d = vP.y, y = vP.z;
  float fine = oct(8, vP.xy).x;
  float broad = oct(6, vP.xy).x, shadow = oct(9, vP.xy).x, patch_ = vMore.z + 0.30 * fine;
  // Bilberry and moss, or heather and stones: two patches of it, each a picture
  // taken from as low down as it is seen from here, so that what grows in it
  // stands up. Which of them it is goes by the lie of the land, and the taller
  // plant wins where they meet. In alpha is how high it reaches, 1 at 0.8 m.
  vec2 at = vec2(vP.x / 24.0 + uFloor, -d / 38.83);
  vec4 berry = texture(uBerry, at), heath = texture(uHeath, at + vec2(0.37, 0.21));
  float k = smoothstep(-0.10, 0.10, 0.8 * broad + 1.1 * patch_ + 0.6 * (heath.a - berry.a) - 0.04);
  vec4 grown = mix(berry, heath, k);
  // How far it is up from the water, as if every shore were as steep as one in four:
  // by height alone, nearly level ground would be bare stone for twenty metres.
  float dry = (y - uAwash - 0.1) / clamp(4.0 * length(vMore.xy), 0.25, 1.0) - 1.4 * fine + 1.3 * (grown.a - 0.40);
  if (dry < 0.0) discard; // the water's edge, never quite straight
  vec3 c = grown.rgb * ${FLOOR} * (1.0 + 0.30 * fine + 0.25 * broad);
  // Drier here, damper there, and pale with reindeer moss on the poorest ground.
  c *= mix(vec3(0.84, 0.95, 0.92), vec3(1.06, 1.00, 0.88), smoothstep(-0.25, 0.25, patch_ + 0.4 * broad));
  c = mix(c, vec3(0.62, 0.62, 0.46) * (0.35 + 1.9 * dot(grown.rgb, vec3(0.35, 0.45, 0.20)) + 0.4 * fine), 0.40 * smoothstep(0.12, 0.42, patch_ - 0.35 * broad) * (1.0 - smoothstep(0.10, 0.55, grown.a)));
  // Under the trees it is darker, and brown with their needles; the light comes in from the line.
  float under = max(vP.w, 0.0) * smoothstep(-0.30, 0.25, broad + 0.5 * fine) * smoothstep(42.0, 64.0, d);
  c = mix(c, dot(c, vec3(0.35, 0.45, 0.20)) * vec3(1.18, 0.92, 0.54), 0.42 * under) * (1.0 - 0.30 * under);
  // Above the trees the rock comes through, in low worn slabs with moss in their joints.
  // What comes and goes with the climb shrinks away: thinned out, old snow looks like water.
  float summit = max(-vP.w, 0.0); vec3 waves = vec3(0.0);
  if (summit > 0.0) {
    waves = texture(uNoise, 4.0 * octaveAt(uOct[8], vec2(vP.x, 2.4 * d))).xyz; // a few metres from one to the next
    float bare = texture(uRock, vec2(vP.x / 8.0 + 3.0 * uFloor, -d / 13.0 + 0.4 * y)).g;
    float slab = smoothstep(0.0, 0.10, 0.5 * broad + 0.85 * fine + 0.42 * waves.x + 0.40 * (bare - 0.45) - 0.95 * (grown.a - 0.38) - 0.20 - 0.60 * (1.0 - summit));
    c *= mix(vec3(1.0), vec3(1.10, 0.97, 0.84), summit);
    vec3 worn = mix(vec3(0.60, 0.57, 0.52), vec3(0.50, 0.52, 0.47), smoothstep(-0.2, 0.3, waves.x - fine)); // lichen on it, in rounds
    c = mix(c, worn * (0.30 + 1.0 * bare + 0.9 * dot(grown.rgb, vec3(0.35, 0.45, 0.20)) + 0.4 * waves.x), slab);
    // Old snow in the hollows, grey at its edge, well into July.
    if (uSnow < 0.5) {
      float drift = 0.9 * -broad - 0.55 * fine + 0.35 * (grown.a - 0.40) - 0.30 - 0.50 * (1.0 - summit);
      c = mix(c, vec3(0.80, 0.84, 0.88) * (0.88 + 0.12 * smoothstep(0.0, 0.12, drift) + 0.2 * fine), smoothstep(0.0, 0.03, drift));
    }
  }
  c = mix(vec3(0.34, 0.33, 0.30) * (0.10 + 3.0 * dot(grown.rgb, vec3(0.35, 0.45, 0.20)) + 0.4 * fine), c, smoothstep(0.1, 0.6, dry + 0.7 * fine)); // stones, and what grows among them
  if (uSnow > 0.5) { // only the tallest show through, and the rest is a swell in it
    float low = texture(uBerry, at, 3.0).a, next = texture(uBerry, at + vec2(0.0, 0.012), 3.0).a; // not from dFdy, which shows as stairs
    vec3 lies = vec3(0.78, 0.84, 0.95) * (0.93 + 0.14 * fine + 0.08 * broad + 0.55 * (low - next));
    c = mix(vec3(dot(c, vec3(0.35, 0.45, 0.20))) * vec3(1.02, 0.95, 0.88), c, 0.35); // and withered
    // Open to the wind it is packed into low waves, and blown off the tops of the swells.
    lies *= 1.0 + summit * (0.10 * waves.x + 0.06 * dot(waves.yz, vec2(-uDir.x, uDir.y)));
    float scoured = summit * smoothstep(0.12, 0.42, 0.55 * waves.x + 0.8 * fine + 0.6 * broad + 0.9 * (grown.a - 0.40));
    c = mix(c, lies, (1.0 - 0.7 * scoured) * (1.0 - 0.62 * smoothstep(0.46, 0.76, grown.a + 0.20 * fine + 0.35 * patch_)) * smoothstep(0.1, 0.5, dry + 0.7 * fine - 1.0 * (grown.a - 0.35)));
  }
  c = fieldFloor(c, vP.xy, fine, broad);
  c = footpath(c, vP.xy, fine, broad);
  vec3 n = normalize(vec3(-vMore.x, 1.0, vMore.y));
  float lit = 0.25 + 0.75 * smoothstep(-0.1, 1.0, dot(n, uDir)), shade = 0.74 + 0.40 * smoothstep(-0.20, 0.20, shadow + 0.5 * broad);
  vec3 lamp = uAmb * 0.92 + uSun * 0.52 * lit * shade;
  c *= mix(uAmb + uSun * 0.46, lamp, max(1.0 - uSnow, smoothstep(38.0, 58.0, d + 14.0 * fine))); // snow by the line is as light as the bank it runs on from
  o = vec4(air(c, d, 60.0), 1.0);
}`,
};

export const WATER = {
  vert: `${HEAD}${PLACE}
layout(location=0) in vec3 aAt;
uniform float uShift;
uniform vec3 uBank; // woodland grid, local water level, distance scale
out vec3 vP;
void main() {
  // Collapse the first strip under the tracks, where the water starts at 40 m.
  if (uBank.x > 0.5) {
    vP = vec3(vec2(aAt.x + uShift, max(40.0, aAt.z)) * uBank.z, uBank.y - aAt.y);
  } else {
    float d = aAt.y == ${WOOD_TO}.0 ? aAt.y * uBank.z : aAt.y;
    vP = vec3(aAt.x * d, d, 5.0);
  }
  gl_Position = place(vP.x, 0.0, vP.y);
}`,
  frag: `${HEAD}${NOISE}${AIR}${MIST}
in vec3 vP; out vec4 o;
uniform sampler2D uSeen; uniform vec2 uPixel; uniform vec4 uWave; uniform vec3 uWater; uniform vec3 uMood;
${ARMS}
uniform float uGust, uShift, uFalling, uSurf, uMoon;
uniform vec3 uBank;
uniform vec4 uShoals[2]; // nearby rock: centre from the scenery origin, half-width and sine of its turn
uniform vec4 uLights; // strength, left, right, bottom of the refreshed reflection
void main() {
  float x = vP.x, d = vP.y;
  vec2 p = vec2(x, d);
  // Two sets of ripples crossing, plus wide calm and ruffled lanes.
  float a = texture(uNoise, vec2(p.x / 260.0, p.y / 96.0) + uWave.xy).x;
  float b = texture(uNoise, vec2(p.x / 700.0, p.y / 210.0) + uWave.zw).x;
  vec2 wind = vec2(uGust + x / 6400.0, d / 1550.0);
  // In the distance a single row spans metres of water. Average the wind
  // over a few rows before it changes the reflection strength, or a small
  // tilt flashes a whole stripe. The fine pattern repeats three times faster.
  float lodWind = log2(max(0.01, 2.5 * ${NOISE_SIZE}.0 * fwidth(wind.y)));
  float gust = textureLod(uNoise, wind, lodWind).x + 0.38 * textureLod(uNoise, wind * 3.0, lodWind + log2(3.0)).x;
  // Leave the main channel exposed. Beyond the mouth, follow the bend
  // and taper of the inlet, fading before the next cell can take over.
  vec4 arm = uArm[clamp(armIndex(x), 0, 6)];
  float off = x - arm.x - 0.10 * d * sin(d / 1100.0 + arm.w);
  float bank = min(220.0, arm.y) * max(0.0, 1.0 - d / arm.z);
  float shelter = (1.0 - smoothstep(160.0, 310.0, arm.y)) * (1.0 - smoothstep(bank, bank + 65.0, abs(off)))
                * smoothstep(0.0, 35.0, bank) * smoothstep(180.0, 380.0, d) * (1.0 - smoothstep(3200.0, 4200.0, d));
  float lane = smoothstep(-0.16, 0.34, gust) * (1.0 - 0.78 * shelter);
  float near = 1.0 - smoothstep(60.0, 420.0, d);
  float amp = mix(0.0010, 0.012, lane) * (0.45 + 0.9 * near);
  vec2 uv = gl_FragCoord.xy * uPixel;
  // Always toward the viewer: a sample taken past the waterline finds no
  // reflection there, only sky, and shows as a bright thread along the shore.
  uv += vec2(0.28 * (a - b), -abs(a + 0.7 * b)) * amp - vec2(0.0, 3.0 * uPixel.y);
  uv.x = clamp(uv.x, uLights.y, uLights.z);
  vec3 seen = texture(uSeen, uv).rgb;
  seen = mix(seen, texture(uSeen, uv - vec2(0.0, 0.0012 + 0.011 * lane)).rgb, 0.42);
  float graze = clamp(uEye / d, 0.0, 1.0);
  float mirror = mix(0.90, 0.58, smoothstep(0.02, 0.17, graze)) - 0.10 * lane;
  vec3 c = mix(uWater, seen * 0.95, mirror);
  // The same bottom that breaks the surface in WOODS. Where it shelves
  // gently the lighter gravel shows farther out. Stop before the last
  // grid row and before the missing ground at -5 m can catch the light.
  if (vP.z < 2.6) {
    float bed = textureLod(uNoise, octaveAt(uOct[8], p / uBank.z), 0.0).x;
    float depth = vP.z + 0.68 * bed + 0.18 * a;
    float shallow = (1.0 - smoothstep(0.12, 1.95, depth)) * (1.0 - smoothstep(120.0, ${WOOD_TO}.0, d / uBank.z));
    vec3 gravel = mix(vec3(0.26, 0.30, 0.26), vec3(0.32, 0.52, 0.47), smoothstep(-0.38, 0.60, depth));
    gravel *= (uAmb + 0.48 * uSun) * (1.0 + 0.40 * bed);
    c = mix(c, gravel, 0.48 * shallow);
  }
  // A ragged submerged shelf under each nearby island. Keep a trace of
  // the reflected rock, and lose the colour at a grazing angle or at dusk.
  if (uShoals[0].z > 0.0 && d > 150.0 && d < 330.0 && uMood.z < 1.0) {
    float shelf = 0.0, foam = 0.0;
    for (int i = 0; i < 2; ++i) {
      vec4 rock = uShoals[i];
      if (rock.z == 0.0) break;
      vec2 q = p - rock.xy - vec2(uShift, 0.0);
      q += rock.w * vec2(q.y, -q.x);
      float edge = length(q / vec2(rock.z, 0.38 * rock.z + 2.5));
      if (edge > 3.0) continue;
      float grain = textureLod(uNoise, q / 590.0, 0.0).x + 0.5 * textureLod(uNoise, q / 190.0, 0.0).x;
      shelf = max(shelf, 1.0 - smoothstep(0.60, 1.80, edge + 0.56 * grain + 0.08 * a));
      // Small incoming waves break in patches on the exposed shelf.
      float crest = fract(uSurf + 0.045 * q.x + 0.30 * grain);
      float wash = 1.28 - 0.46 * crest;
      float line = 1.0 - smoothstep(0.02, 0.19, abs(edge + 0.22 * grain - wash));
      float broken = smoothstep(-0.08, 0.32, a + 0.52 * b + 0.23 * grain);
      foam = max(foam, line * broken * (4.0 * crest * (1.0 - crest)));
    }
    vec3 jade = vec3(0.14, 0.53, 0.48) * (uAmb + 0.58 * uSun);
    c = mix(c, jade, shelf * (uMood.x + 0.45 * uMood.y) * smoothstep(0.016, 0.13, graze) * 0.37 * (1.0 - 0.65 * uFalling));
    c = mix(c, min(uAmb + 0.44 * uSun, 1.0), foam * (0.34 + 0.29 * lane) * (1.0 - uMood.z));
  }
  // A bright window lights many little wave faces below its mirror image.
  // Follow just the amber light in the existing half-size reflection. Stay
  // below the horizon: the reflection above it isn't drawn on this frame.
  if (uLights.x > 0.0 && d > 55.0) {
    float top = 0.5 - 0.5 * uProj.z;
    // Warp the spacing with the moving wave faces so a tiny porthole
    // does not repeat at regular intervals. Distant paths are slimmer.
    float ripple = a - 0.7 * b;
    float shimmer = clamp(0.61 + 1.55 * ripple, 0.10, 1.0);
    float across = clamp(uv.x + ripple * (0.0006 + 0.0016 * near), uLights.y, uLights.z);
    float reach = (0.036 + 0.027 * lane) * (1.0 + 0.32 * b);
    float trail = 0.0;
    for (int i = 0; i < 10; ++i) {
      float t = (float(i) + 0.5) / 10.0;
      float y = clamp(uv.y + ripple * 0.005 + t * reach, uLights.w, top);
      vec3 light = textureLod(uSeen, vec2(across, y), 0.0).rgb;
      float amber = min(light.r - light.b, 1.8 * (light.g - light.b));
      // Toward the tail only the brightest windows still show.
      trail += max(0.0, amber - 0.026 - 0.12 * t * t) * (1.0 - 0.82 * t);
    }
    c += vec3(1.0, 0.73, 0.36) * min(0.55, trail * 0.88) * shimmer * uLights.x;
  }
  float glint = smoothstep(0.30, 0.62, a + 0.5 * b + 0.25 * lane);
  float ps = (x / d + 0.40) * 5.5, pm = (x / d + 0.31) * 9.0;
  float path = exp(-ps * ps) * uMood.y + 0.6 * exp(-pm * pm) * uMoon;
  c += uSun * glint * (0.04 + 0.75 * path) * (1.0 - 0.75 * shelter);
  // Thin ice grows from sheltered banks, leaving the shipping lane and
  // the middle of the inlet clear. Anchor both scales to the inlet, not
  // the moving ripples. Soften the broken edges as they recede.
  // Narrow arms never have a harbour. Elsewhere, leave room beyond
  // the outermost village (463 m) for rotated quays and moored hulls.
  float limit = arm.y < 180.0 ? 380.0 : 500.0;
  if (uSnow > 0.5 && arm.y < 310.0 && d < arm.z && d > limit && d < 1400.0) {
    // The ripple shelter is only approximate. Grow the ice from terrain's
    // actual waterline, with a shorter reach in wider arms.
    float wide = arm.y * (1.0 - d / arm.z);
    float wave = d / 480.0 + 3.0 * arm.w + (off < 0.0 ? -1.7 : 1.7);
    float broad = textureLod(uNoise, octaveAt(uOct[2], p), 0.0).x;
    float shore = textureLod(uNoise, octaveAt(uOct[6], p), 0.0).x;
    float coast = wide * (1.0 - cove(wave, broad, shore));
    vec2 sheet = vec2(off, d) / vec2(3100.0, 4600.0) + vec2(0.16 * arm.w, 0.0);
    float lod = smoothstep(400.0, 1250.0, d);
    float crust = textureLod(uNoise, sheet, 1.5 * lod).x;
    float chips = textureLod(uNoise, sheet * 4.0, 3.0 * lod).x;
    float reach = mix(0.37, 0.09, smoothstep(160.0, 310.0, arm.y));
    float margin = abs(off) - coast + wide * reach * max(0.35, 1.0 + 1.25 * crust + 0.55 * chips);
    float blur = 3.0 + d * 0.009;
    float start = limit + 140.0 * clamp(0.45 - crust, 0.0, 1.0);
    float ice = smoothstep(-blur, blur, margin) * smoothstep(0.22 * wide, 0.48 * wide, abs(off))
              * (1.0 - smoothstep(8.0, 36.0, abs(off) - coast))
              * smoothstep(start, start + 72.0, d) * (1.0 - smoothstep(850.0, 1400.0, d));
    float rim = 1.0 - smoothstep(0.0, 1.8 * blur, margin);
    vec3 frost = vec3(0.66, 0.79, 0.89) * (uAmb + 0.52 * uSun);
    c = mix(c, frost * (0.94 + 0.23 * rim + 0.15 * chips), 0.86 * ice);
  }
  c = mix(c, uHaze, 0.22 * smoothstep(180.0, 600.0, d) + 0.34 * smoothstep(600.0, 5000.0, d));
  o = vec4(d > 330.0 ? mix(c, uHaze, 0.50 * ribbon(x, d)) : c, 1.0);
}`,
};

// The painted forest lies on the slope, and would end in a bare curve against
// whatever is behind it. Small spruces stand wherever a wooded hill turns away
// from the window at any point of the ride past it, found here from the land
// itself. Each keeps its place and its height throughout: that a hill has
// turned is no reason for a tree to grow.
export const SPIRES = {
  vert: `${HEAD}#define FIXED_ROOTS
${NOISE}${MIST}${WEATHER}${CLING}${CLOUDS}${TERRAIN}${PLACE}
layout(location=0) in vec3 aGrid; // column, distance, spacing of this row
uniform float uAlong, uGridBase;
uniform vec2 uValley;
out vec4 vS; out vec4 vP; flat out vec4 vTree; flat out float vFringe; flat out float vMist; flat out vec3 vWeather;
// Where a whole treetop stands clear in the painted canopy: the tip of each, in its pixels.
const vec2 TIPS[8] = vec2[8](vec2(884, 136), vec2(974, 342), vec2(464, 297), vec2(817, 583), vec2(876, 489), vec2(406, 249), vec2(525, 154), vec2(108, 787));
void main() {
  float column = aGrid.x + floor(uAlong / aGrid.z);
  float col = mod(column, ${GRID_PERIOD}.0 / aGrid.z);
  vec2 key = vec2(col, floor(aGrid.y));
  float r1 = fract(sin(dot(key, vec2(12.9898, 78.233))) * 4375.85), r2 = fract(r1 * 91.7), r3 = fract(r1 * 737.3), r4 = fract(r1 * 3191.9);
  vec2 p = vec2((column + r2 - 0.5) * aGrid.z - uAlong, aGrid.y * (1.0 + 0.044 * (r3 - 0.5)));
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vS = vec4(0.0); vP = vec4(0.0); vTree = vec4(0.0); vFringe = 0.0; vMist = 0.0; vWeather = vec3(0.0);
  if (abs(p.x) > p.y / uProj.x * 1.02 + 8.0) return;
  // The river terrace has its own trees. Use the same fixed root as
  // terrain() to keep the boundary in place between buffer updates.
  if (p.y < 293.0 && abs((column + r2 - 0.5) * aGrid.z - uValley.x) < 530.0 * uValley.y) return;
  // Find the root with whole metres before adding the random offset.
  // Only projection and weather use the train-relative position.
  float site = column * aGrid.z + uGridBase;
  gCell = int(floor(site / ${ARM}.0)) + 1;
  float root = site - float(gCell - 1) * ${ARM}.0 + (r2 - 0.5) * aGrid.z;
  vec3 land = terrain(vec2(root, p.y));
  // A row can bridge this crease below the point sampled by the tree.
  if (gCrease < 0.0) return;
  // The low streets have their own trees, planted around the buildings.
  // Compare in the root's fixed cell so the clearing never moves with the train.
  int inlet = gCell + 1;
  if (uTops[inlet].y < 0.0 && p.y < 760.0 && land.x < 26.0 && abs(root - uBanks[inlet].x) < 320.0) return;
  float broad = gOct[3].x;
  // How steeply the ground meets the line of sight: 0 at the crest, more where it
  // faces the window, less where it is turned away. From one edge of the window to
  // the other it goes from turn - lean to turn + lean, at the line's middling height.
  float turn = land.z - (land.x - 15.0) / p.y, lean = 0.53 * abs(land.y);
  if (turn + lean < -0.34) return; // behind the hill all the way past
  float wood = smoothstep(0.50, 0.66, gLie + 0.10 * broad + cling(land.x, p.y)) * (1.0 - smoothstep(190.0, 330.0, land.x + 160.0 * broad)) * smoothstep(1.0, 6.0, land.x - max(8.5 - 26.0 * broad - 9.0 * gOct[4].x, 4.0)); // nor any on the meadows (SHORE)
  // They thin out, whole trees at a time, where it only ever faces the window and
  // the painted ones nearly do, and none stands out on the bare rock.
  // Scatter shorter trees in pockets above the solid forest. Use the
  // fixed root and a separate seed so the fringe holds still in motion.
  float climb = gHigh * (1.0 + max(land.x, 0.0) / 60.0);
  float fringe = smoothstep(0.03, 0.39, treeLine(climb, broad, gOct[4].x));
  if (fringe > fract(r1 * 157.3)) return;
  vFringe = smoothstep(0.0, 0.10, climb);
  if (0.60 * smoothstep(0.20, 0.75, turn - lean) >= r4 || wood < 0.62 + 0.33 * r4) return;
  float tall = (9.0 + 8.0 * r1) * (0.6 + 0.4 * wood) * (1.0 - 0.38 * fringe);
  vec2 q = gl_VertexID == 0 ? vec2(-1.0, 0.0) : gl_VertexID == 1 ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  // In the light that lies on the forest there (LAND).
  float soft = mix(0.85, 0.50, smoothstep(700.0, 4200.0, p.y)) * mix(0.22, 1.0, smoothstep(30.0, 190.0, land.x));
  vec3 n = normalize(vec3(-land.y * soft, 1.0, land.z * soft));
  float sun = (0.18 + 0.82 * smoothstep(-0.15, 1.0, dot(n, uDir))) * clouds(oct(9, p).x) * 0.80;
  vS = vec4(q, 0.72 + 0.28 * n.y, sun);
  vP = vec4(p.y, land.x + q.y * tall, (r3 < 0.5 ? q.x : -q.x) * tall * 0.25, (1.0 - q.y) * tall);
  vTree = vec4(TIPS[int(r2 * 7.99)] / 1024.0, r4 * 9.0, (0.78 + 0.34 * r3) * (1.0 + 0.6 * broad));
  vMist = scarf(p.x, p.y, land.x, broad);
  vWeather = weather(p.x, p.y, land.x);
  gl_Position = place(p.x + q.x * tall * 0.25, land.x - 0.8 + q.y * tall, p.y);
}`,
  frag: `${HEAD}${AIR}${SKYLIGHT}
in vec4 vS; in vec4 vP; flat in vec4 vTree; flat in float vFringe; flat in float vMist; flat in vec3 vWeather; out vec4 o;
uniform sampler2D uCanopy;
void main() {
  float up = vS.y, tier = fract(up * 5.0 + vTree.z + 0.7 * abs(vS.x)), px = fwidth(vS.x);
  float edge = (1.0 - up) * (0.62 + 0.38 * (1.0 - tier)) * smoothstep(-0.03, 0.10, up) - abs(vS.x); // boughs in tiers, drooping at the ends, and drawn in at the foot
  // Separate the lower limbs on the open hillside. Soften the cuts
  // before the tiers become smaller than a pixel.
  float gaps = smoothstep(0.08, 0.32, 0.36 - px);
  float branch = fract(up * 8.0 + vTree.z + 0.75 * abs(vS.x) + 0.16 * vS.x);
  edge -= vFringe * gaps * (1.0 - up) * (0.32 * branch + 0.30 * (1.0 - smoothstep(0.04, 0.19, up)));
  float a = clamp(edge / max(px, 0.001) + 0.5, 0.0, 1.0);
  if (a < 0.1) discard;
  // One of the painted forest's own trees, coloured as that is.
  vec2 crowns = texture(uCanopy, vTree.xy + vec2(vP.z / 320.0, vP.w / 256.0)).rg * vTree.w * smoothstep(vec2(-0.25, -0.45), vec2(0.75, 0.65), vec2(up)); // its foot in its neighbours' shade
  vec3 c = mix(vec3(0.045, 0.100, 0.080), vec3(0.25, 0.35, 0.165), clamp(crowns.r * 1.25 - 0.10, 0.0, 1.0));
  c = mix(c, vec3(0.68, 0.74, 0.84), uSnow * clamp(crowns.g * 1.05 - 0.05, 0.04, 0.92));
  c *= uAmb * vS.z + uSun * vS.w;
  o = vec4(skyLight(mix(air(c, vP.x, vP.y), uHaze, vMist), vWeather), a);
}`,
};

// Trees near enough to have a far side. Their edges are left to the
// multisampling (alpha to coverage), so nothing needs sorting.
export const TREES = {
  vert: `${HEAD}${PLACE}
layout(location=0) in vec3 aAt; layout(location=1) in vec3 aNormal; layout(location=2) in vec2 aUv; layout(location=3) in vec4 aMore;
layout(location=4) in vec4 aStand; layout(location=5) in vec4 aTurn;
uniform float uShift; uniform vec2 uBreeze; uniform vec2 uNod[${MAX_FLOCK}];
out vec3 vN; out vec2 vUv; out vec4 vM; out vec3 vP; flat out vec2 vTone;
void main() {
  vec2 t = aTurn.xy; float tall = aStand.w;
  vec3 local = aAt, normal = aNormal;
  if (aMore.w < -1.5) { // grazing, occasionally lifting the head
    vec2 turn = uNod[gl_InstanceID];
    vec2 pivot = vec2(0.40, 0.60);
    mat2 nod = mat2(turn, -turn.y, turn.x);
    local.xy = pivot + nod * (local.xy - pivot);
    normal.xy = nod * normal.xy;
  }
  vec3 p = vec3(t.x * local.x - t.y * local.z, local.y, t.y * local.x + t.x * local.z) * tall;
  vN = vec3(t.x * normal.x - t.y * normal.z, normal.y, t.y * normal.x + t.x * normal.z);
  if (aMore.w < 0.0) p.y += aAt.x * tall * aTurn.w; // follow the slope
  else if (aMore.w > 0.0) {
    // A passing patch of wind, shared by neighbouring trees. Bend only
    // sideways. Spruce twigs give a little at the tips, never at the trunk.
    vec2 phase = uBreeze + aStand.x / vec2(${BREEZE.along}.0, 89.0) + aStand.z / vec2(${BREEZE.across}.0, -155.0);
    vec2 wind = cos(6.2831853 * phase);
    float gust = smoothstep(0.70, 1.0, wind.x) * (0.72 + 0.28 * wind.y);
    p.x -= aMore.w * tall * gust * mix(0.004, 0.0025, uSnow);
  }
  vUv = aUv; vM = aMore; vTone = aTurn.zw;
  vP = vec3(aStand.x + uShift + p.x, aStand.y + p.y, aStand.z - p.z);
  gl_Position = place(vP.x, vP.y, vP.z);
}`,
  frag: `${HEAD}${AIR}
in vec3 vN; in vec2 vUv; in vec4 vM; in vec3 vP; flat in vec2 vTone; out vec4 o;
uniform sampler2D uArt; uniform float uHard; uniform vec3 uGain;
void main() {
  if (vP.y < 0.0 && uMirror > 0.5) discard;
  vec4 t = texture(uArt, vUv);
  float a = 1.0;
  if (vM.z > 0.5) {
    // Small sizes average a leaf with the gap beside it: give the leaf back.
    vec2 fine = vUv * vec2(1024.0, 768.0);
    float level = 0.5 * log2(max(max(dot(dFdx(fine), dFdx(fine)), dot(dFdy(fine), dFdy(fine))), 1.0));
    a = t.a * (1.0 + 0.24 * level);
    a = clamp((a - 0.45) / max(fwidth(a), 0.12) + 0.5, 0.0, 1.0);
    if (a < mix(0.06, 0.5, uHard)) discard;
  }
  vec3 n = normalize(vN), c = t.rgb;
  c *= 1.0 + vec3(0.13, 0.05, -0.06) * vTone.y * vM.z * (1.0 - 0.7 * uSnow);
  float lies = uSnow * smoothstep(0.30, 0.62, vM.y + 0.42 * (dot(t.rgb, vec3(0.6)) - 0.28));
  c = mix(c, vec3(0.80, 0.85, 0.93), lies);
  float lit = smoothstep(-0.55, 1.05, dot(n, uDir));
  // A low sun turns leaves close by to mustard, all sun or all shade: they keep
  // more of their own green, and the light goes further round them.
  float by = vM.z * (1.0 - smoothstep(34.0, 60.0, vP.z)) * (1.0 - uSnow);
  vec3 sun = mix(uSun, vec3(dot(uSun, vec3(0.3, 0.55, 0.15))) * vec3(1.02, 1.04, 0.80), 0.45 * by * clamp((uSun.r - uSun.b) * 1.2, 0.0, 1.0)); // not by moonlight
  lit = mix(lit, 0.25 + 0.75 * lit, by);
  vec3 lamp = uAmb * (0.70 + 0.34 * n.y) + sun * lit * 0.94;
  // Thin leaves glow a little with the sun behind them.
  lamp += uSun * vec3(0.20, 0.24, 0.06) * vM.z * (1.0 - uSnow) * (1.0 - smoothstep(-0.9, 0.1, dot(n, uDir))) * vM.x;
  c *= lamp * (vM.w < 0.0 ? mix(vM.x, 1.0, 0.7 * uSnow) : vM.x) * vTone.x * uGain; // a stone is dark at its foot, but not in snow: that throws the light back, and a dark foot looks as if it hovered
  o = vec4(air(c, vP.z, vP.y), a);
}`,
};

// The buildings and the boats: flat faces wearing what was rendered on them, light and all.
export const HOUSES = {
  vert: `${HEAD}${NOISE}${TERRAIN}${PLACE}${MIST}
layout(location=0) in vec3 aAt; layout(location=1) in vec3 aNormal; layout(location=2) in vec2 aUv;
layout(location=3) in vec2 aLighting;
flat out float vDusk; out float vSkyGlass;
uniform vec3 uMood;
uniform vec4 uHome, uTurn; // where it stands and how large it is; cos and sin of its turn, shade, 0 across the water / 1 nearby / 2 detailed / 3 detailed with cross gable
uniform vec3 uRide; // facing, pitch and roll
uniform float uWind, uHoist, uHaul;
out vec3 vN; out vec2 vUv, vLean; out vec3 vP, vLocal; out float vOver, vCloud, vMist; // how far over the slope its bank is, and how that slope leans
vec3 turned(vec3 v) { return vec3(uTurn.x * v.x - uTurn.y * v.z, v.y, uTurn.y * v.x + uTurn.x * v.z); }
void main() {
  vec3 local = aAt, normal = aNormal;
  float afloat = 0.0, swell = 0.0;
  if (aUv.x <= -21.0) {
    float s = aUv.y;
    if (aUv.x == -23.0) {
      s = mod(s - uHaul, 24.0);
      local *= smoothstep(0.0, 0.4, s) * (1.0 - smoothstep(22.0, 24.0, s));
    }
    // Water supports the far end. Carry each cork up the same curve
    // as the headline, taking the boat's pitch only near the roller.
    afloat = min(1.0, s / 5.0);
    float rise = 1.0 - afloat;
    local += vec3(4.2 + s, 0.065 + 2.875 * rise * rise, -2.32 - 0.14 * s);
    swell = 0.07 * sin(uWind - 0.83 * s);
  }
  if (aUv.x == -4.0 && aUv.y == 10.0) {
    float fly = (local.x - 7.8) / 2.64, fold = uWind - 8.0 * fly;
    float ripple = 2.0 * fold + local.y;
    float wave = 0.27 * sin(fold) + 0.07 * sin(ripple);
    // Wind carries cloud shadows toward -x, even on a mirrored island.
    // As dusk falls the flag comes down and gathers against the pole.
    local.x = 7.8 - uRide.x * 2.64 * fly * uHoist;
    local.z += fly * wave * uHoist;
    local.y += fly * (0.10 * cos(fold) - 0.48) - 6.4 * (1.0 - uHoist);
    // The slope of each fold turns its face toward or away from the sun.
    normal.x = -uRide.x * (wave - 8.0 * fly * (0.27 * cos(fold) + 0.14 * cos(ripple))) / 2.64;
    normal.y = fly * 0.07 * cos(ripple);
    normal = normalize(normal);
  }
  vec3 way = vec3(uRide.x, 1.0, 1.0), p = turned(local * way) * uHome.w;
  float surface = p.y + swell;
  p += vec3(-uRide.y * p.y, uRide.y * p.x + uRide.z * p.z, -uRide.z * p.y);
  p.y = mix(p.y, surface - uHome.y, afloat);
  vN = turned(normal * way); vUv = aUv; vLocal = aAt; vDusk = aLighting.x;
  vSkyGlass = uTurn.w < 0.5 ? aLighting.y * (uMood.x + 0.55 * uMood.y) : 0.0;
  vP = uHome.xyz + p; // out from the window is away from the viewer
  vOver = 0.0; vLean = vec2(0.0); vCloud = oct(9, uHome.xz).x;
  if (aUv.x == -1.0) {
    vec3 slope = terrain(vP.xz); float out1 = smoothstep(0.0, 1.0, aUv.y);
    vP.y = mix(vP.y, slope.x, out1);
    vOver = vP.y - slope.x; vLean = slope.yz * 0.187; // as softly as LAND lights it by the water
  }
  // An island out in the fjord sits in the same mist as the bank.
  vMist = vP.z < 330.0 ? 0.0 : scarf(vP.x, vP.z, vP.y, oct(3, vP.xz).x);
  gl_Position = place(vP.x, vP.y, vP.z);
}`,
  frag: `${HEAD}${NOISE}${AIR}${SNOW}${SHORE}
in vec3 vN; in vec2 vUv, vLean; in vec3 vP, vLocal; in float vOver, vCloud, vMist; out vec4 o;
flat in float vDusk; in float vSkyGlass;
uniform sampler2D uArt, uGlow, uCottage; uniform float uHard; uniform vec4 uTurn; uniform vec3 uWall;
uniform vec3 uPorch; // wall lantern in local coordinates
uniform vec3 uRooms; // light on each side, colour temperature
uniform float uHaul;
uniform float uFlash; // the lighthouse lens turning toward the train
uniform vec2 uFront; // centres of the front windows on houses with two rooms
// Leaves, flowers, soil and vegetables, as numbered in cottages.js.
const vec3 GARDEN[7] = vec3[7](vec3(0.15, 0.30, 0.09), vec3(0.33, 0.46, 0.14),
  vec3(0.98, 0.22, 0.26), vec3(1.0, 0.88, 0.67), vec3(0.21, 0.15, 0.10),
  vec3(0.20, 0.44, 0.29), vec3(0.53, 0.66, 0.17));
void main() {
  if (vP.y < 0.0 && uMirror > 0.5) discard;
  float grain = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.0058))));
  vec3 n = vec3(vN.xy, -vN.z);
  if (vUv.x < -19.5) {
    // The water samples a few pixels below each reflection. At the
    // waterline that would put a second row of corks above the real one.
    if (uMirror > 0.5 && vUv.x < -20.5 && vP.y < 0.36) discard;
    // Material tags share an interpolated UV. Allow for rounding on the way to the fragment.
    vec3 paint = vUv.x < -22.5 ? vec3(1.0, 0.40, 0.07) : vUv.x < -21.5 ? vec3(0.14, 0.36, 0.31)
      : vUv.x < -20.5 ? vec3(0.56, 0.47, 0.33) : vec3(0.79, 0.76, 0.70);
    if (abs(vUv.x + 22.0) < 0.5) {
      paint *= 0.86 + 0.14 * cos(13.0 * vLocal.x + 6.2831853 * (vUv.y + uHaul));
    }
    o = vec4(air(paint * uWall, vP.z, vP.y), 1.0);
    return;
  }
  vec3 lamp = mix(vec3(1.0, 0.67, 0.28), vec3(1.0, 0.89, 0.56), uRooms.z);
  float room = vLocal.x < 0.0 ? uRooms.x : uRooms.y;
  if (vLocal.y > 3.15) room = max(uRooms.x, uRooms.y); // upstairs, including central gables
  if (vDusk > 0.0) { // Harbour buildings share a draw, but keep their own hours.
    float start = 0.08 + 0.54 * vDusk;
    room = smoothstep(start, start + 0.24, room) * (0.60 + 0.40 * fract(vDusk * 7.0));
    lamp *= mix(vec3(1.0, 0.88, 0.78), vec3(1.0, 1.08, 1.20), fract(vDusk * 3.0));
  }
  float shadeAtWall = uTurn.z * (0.80 + 0.20 * smoothstep(-0.4, 1.4, vLocal.y)) * mix(1.0, clouds(vCloud), 0.50);
  vec3 spill = vec3(0.0);
  if (uTurn.w > 1.5) {
    vec3 d = (vLocal - uPorch) * vec3(1.6, 1.1, 2.0);
    spill = lamp * vec3(0.29, 0.20, 0.08) * max(uRooms.x, uRooms.y) * exp(-dot(d, d));
  }
  if (vUv.x < -4.5) { // fittings and glazing, only in the trackside clearings
    vec3 c;
    if (vUv.x < -9.5) {
      c = GARDEN[clamp(int(vUv.y + 0.5), 0, 6)] * uWall * shadeAtWall * (0.76 + 0.36 * dot(n, uDir));
    } else if (vUv.x < -7.5) {
      c = texture(uCottage, vUv + vec2(9.0, 0.0)).rgb * uWall * shadeAtWall;
      c *= 0.84 + 0.20 * max(0.0, dot(n, uDir));
    } else if (vUv.x < -6.5) {
      c = vec3(1.0, 0.96, 0.89) * vUv.y;
      if (vUv.y < -3.5) c = vec3(0.76, 0.59, 0.42) * (-vUv.y - 3.45); // sawn ends
      else if (vUv.y < -2.5) c = vec3(0.40, 0.28, 0.19); // wood
      else if (vUv.y < -1.5) c = vec3(0.34, 0.38, 0.40); // unlit lantern
      else if (vUv.y < 0.0) c = vec3(0.83, 0.64, 0.35); // brass
      c *= uWall * shadeAtWall * (0.65 + 0.36 * max(0.0, dot(n, uDir)));
      if (vUv.y < -1.5 && vUv.y > -2.5) c = mix(c, lamp, max(uRooms.x, uRooms.y));
      if (vUv.y > 0.95) {
        c = vec3(0.78, 0.84, 0.95) * (uAmb * 0.92 + uSun * 0.36);
        if (vUv.y > 1.5) { // log cabin roof
          float powder = textureLod(uNoise, vLocal.xz * 0.018, 0.0).x;
          float sun = 0.13 + 0.39 * max(0.0, dot(normalize(n), uDir));
          c = vec3(0.78, 0.84, 0.95) * (1.02 + 0.055 * powder) * (uAmb * 0.92 + uSun * sun);
        }
      }
    } else {
      // Slide the view into the room behind the fixed frame. Keep the
      // offset inside the spare border of each room even at a grazing angle.
      float across = dot(normalize(vP.xz), vec2(-vN.z, vN.x));
      vec2 uv = vUv + vec2(6.0 + 0.032 * across, 0.0);
      vec3 inside = texture(uCottage, uv).rgb;
      vec3 glass = (vec3(0.10, 0.15, 0.19) + 0.14 * inside.bgr) * uWall;
      glass += uHaze * (0.03 * vLocal.y + 0.09 * abs(across));
      vec3 warm = (inside * 1.11 + vec3(0.14, 0.085, 0.035)) * mix(vec3(1.0), lamp, 0.43);
      c = mix(glass * shadeAtWall, warm, room);
    }
    o = vec4(air(c + spill, vP.z, vP.y), 1.0);
    return;
  }
  vec3 t = texture(uArt, vUv).rgb; vec2 g = texture(uGlow, vUv).rg; // windows that light, and snow
  if (uTurn.w > 1.5) g.x = 0.0; // new panes replace the low resolution glow
  if (vUv.x < -3.5) { // weathered wood, fish boxes, floats, pole and flag
    t = vUv.y < 5.5 ? vec3(0.42, 0.34, 0.26) : vec3(0.24, 0.19, 0.15);
    if (vUv.y > 15.5) t = vec3(0.47, 0.46, 0.43); // granite quay
    else if (vUv.y > 14.5) t = vec3(0.83, 0.79, 0.65); // unlit quay lamp
    else if (vUv.y > 13.5) t = vec3(0.84, 0.63, 0.34); // hemp rope
    else if (vUv.y > 12.5) t = vec3(0.17, 0.19, 0.20); // tarred roof
    else if (vUv.y > 11.5) { // faded red boards, darkened at the foot
      t = vec3(0.57, 0.27, 0.19) * (0.79 + 0.21 * smoothstep(1.52, 2.32, vLocal.y));
      t *= 0.96 + 0.09 * sin(13.0 * (vLocal.x + vLocal.z));
    } else if (vUv.y > 10.5) t = vec3(0.12, 0.37, 0.32); // netting on the rack and pots
    else if (vUv.y > 9.5) {
      vec2 cross_ = abs((vLocal.xy - vec2(7.8, 8.88)) / 0.12 - vec2(7.0, 8.0));
      float band = min(cross_.x, cross_.y);
      t = mix(vec3(0.04, 0.11, 0.26), vec3(0.86), smoothstep(0.42, 1.58, band));
      t = mix(t, vec3(0.68, 0.08, 0.11), smoothstep(1.42, 2.58, band));
    } else if (vUv.y > 8.5) t = vec3(0.79, 0.76, 0.70);
    else if (vUv.y > 7.5) t = vec3(0.95, 0.36, 0.07);
    else if (vUv.y > 6.5) t = vec3(0.60, 0.41, 0.22) * (0.78 + 0.22 * sin(vLocal.y * 24.0));
    t *= (0.60 + 0.46 * max(0.0, dot(n, uDir))) * mix(0.48, 1.0, smoothstep(0.0, 0.9, vLocal.y));
    g = vec2(step(abs(vUv.y - 15.0), 0.5), smoothstep(0.50, 0.95, n.y)); // quay lamps
  } else if (vUv.x < -2.5) { // whitewashed tower, red bands, ironwork and lantern
    t = vUv.y < 1.5 ? vec3(0.91, 0.89, 0.81) : vUv.y < 2.5 ? vec3(0.69, 0.13, 0.08) : vec3(0.12, 0.15, 0.17);
    vec2 radial = vLocal.xz + vec2(4.4, 0.5);
    // Narrow windows in the masonry and eight mullions around the lamp.
    float angle = atan(radial.x, -radial.y + 0.0001);
    float window_ = (1.0 - smoothstep(0.09, 0.15, abs(angle))) * (1.0 - smoothstep(0.26, 0.46, abs(vLocal.y - 12.5)));
    float glass = step(3.5, vUv.y) * smoothstep(0.025, 0.095, abs(fract(angle * 1.27324 + 0.5) - 0.5));
    t *= (1.0 - 0.88 * window_) * (0.64 + 0.38 * max(0.0, dot(n, uDir)));
    t += vec3(0.17, 0.22, 0.23) * glass;
    // The red cap has no painted winter texture. Light its snow as
    // fresh snow, independently of the paint beneath it.
    g = vec2(glass * (0.56 + 0.44 * uFlash), smoothstep(0.45, 0.85, n.y));
  } else if (vUv.x < 0.0) { // its bank, as the shore about it (LAND)
    bool island = vUv.x < -1.5;
    float broad = oct(3, vP.xz).x, fine = oct(5, vP.xz).x, mid = oct(4, vP.xz).x;
    // A terrace can be high enough for grass but too steep to hold it.
    float cliff = island ? (1.0 - smoothstep(0.16, 0.72, n.y)) * smoothstep(3.0, 6.0, vLocal.y) : 0.0;
    vec3 n3 = vec3(broad, mid, fine);
    vec4 shore = open(vP.xz, vP.y, n3, cliff * (0.4 + vP.y / 8.0), dFdx(vP.xzy), dFdy(vP.xzy)); vec3 c = shore.rgb * mix(1.0, 0.55, smoothstep(-3.0, 0.2, wild(vP.y, n3)) * smoothstep(0.3, 1.0, vUv.y)); // a lawn, though it be in a forest
    c = mix(c, vec3(0.68, 0.74, 0.84) * (0.95 + 0.16 * fine), uSnow * (1.0 - 0.64 * cliff) * smoothstep(0.55, 1.05, vP.y + 4.0 * fine + 2.0 * mid - 2.2 * (shore.a - 0.45)));
    if (island) {
      n = normalize(n);
      c *= mix(0.52, 1.0, smoothstep(0.0, 1.8, vP.y));
    } else n = normalize(vec3(-vLean.x, 1.0, vLean.y));
    float shade = clouds(oct(9, vP.xz).x);
    c *= uAmb * (0.72 + 0.28 * n.y) + uSun * (0.18 + 0.82 * smoothstep(-0.15, 1.0, dot(n, uDir))) * shade * 0.80;
    c *= mix(mix(0.62, 0.80, uSnow), 1.0, smoothstep(-0.10, -0.01, vUv.y)); // dim against the walls
    // Light falls on the snow in front of the same rooms that are lit.
    // Local coordinates keep it on the bank as the house turns away.
    if (uSnow > 0.0 && uFront.x < 0.0 && !island) {
      vec2 dx = vLocal.x - uFront;
      vec2 pools = exp(-0.26 * dx * dx - 0.12 * (vLocal.z + 5.6) * (vLocal.z + 5.6));
      c += lamp * vec3(0.52, 0.41, 0.16) * dot(pools, uRooms.xy);
    }
    o = vec4(mix(air(c, vP.z, vP.y), uHaze, vMist), island ? 1.0 : smoothstep(0.05, 0.6 + 1.2 * clamp(vUv.y, 0.0, 1.0), vOver)); // and it is lost in the slope
    // On the water nothing blends it: there it thins out in grains, which the ripples hide.
    if (o.a < (uHard > 0.5 ? grain : 0.02)) discard;
    return;
  }
  vec3 c = t * uWall * shadeAtWall;
  // The same mask that lights the rooms after dark picks out the panes by day.
  c = mix(c, uHaze, g.x * vSkyGlass);
  // In our own woods the snow is a little bluer, as on their floor (WOODS).
  vec3 snowBase = vUv.x < -2.5 ? vec3(0.83) : t;
  vec3 white = uTurn.w < 0.5 ? snowy(snowBase, n, clouds(vCloud)) : vec3(0.78, 0.84, 0.95) * min(dot(t, vec3(0.42)), 1.05) * (uAmb * 0.92 + uSun * 0.52 * (0.25 + 0.75 * smoothstep(-0.1, 1.0, dot(n, uDir))));
  c = mix(c, white, g.y * uSnow);
  if (uTurn.w > 2.5 && n.y > 0.5 && vLocal.y > 3.0) {
    // Where the two red cottage pitches meet, the valley sees less sky.
    // Measure the separation of the baked planes in each season.
    float mainRoof = mix(6.18, 6.47, uSnow) + 0.844 * vLocal.z;
    float wing = mix(5.79, 6.10, uSnow) - abs(vLocal.x - 2.5);
    float valley = abs(mainRoof - wing);
    float flue = length(max(abs(vLocal.xz + vec2(1.6, 0.0)) - 0.32, 0.0));
    c *= 0.78 + 0.22 * smoothstep(0.0, 0.32, min(valley, flue));
  }
  c = air(c + spill, vP.z, vP.y);
  o = vec4(mix(mix(c, lamp, g.x * room), uHaze, vMist), 1.0);
}`,
};

// The lantern and the narrow volume of damp air it lights, in the view and its reflection.
export const SIGNALS = {
  vert: `${HEAD}${PLACE}
uniform vec3 uAt;
uniform vec4 uAxis; // direction along and out, brightness, flash
out vec2 vOffset; flat out vec3 vLight; flat out int vBeam;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec3 p = uAt;
  vec2 axis = uAxis.xy;
  vOffset = q * 2.0 - 1.0;
  vBeam = gl_InstanceID;
  if (vBeam == 0) {
    p.z -= 1.6;
    p.x *= p.z / uAt.z;
    p.xy += vOffset * 8.0;
    vLight = vec3(1.0, 0.85, 0.57) * (0.12 + 0.88 * uAxis.w);
  } else {
    float along = q.x * 112.0;
    p.xz += axis * along;
    vOffset.y *= 1.8 + 0.092 * along;
    p.y += vOffset.y;
    vOffset.x = q.x;
    vLight = vec3(1.0, 0.89, 0.67) * (0.10 + 0.08 * uAxis.w);
  }
  vLight *= uAxis.z * exp(-uThick * uAt.z);
  gl_Position = place(p.x, p.y, p.z);
}`,
  frag: `${HEAD}
in vec2 vOffset; flat in vec3 vLight; flat in int vBeam; out vec4 o;
uniform sampler2D uNoise;
uniform vec2 uGrain;
uniform vec3 uAt;
uniform vec4 uAxis;
void main() {
  float r = dot(vOffset, vOffset), light;
  if (vBeam == 0) light = 0.74 * exp(-35.0 * r) + 0.22 * exp(-5.0 * r);
  else {
    float spread = vOffset.y / (0.66 + 4.1 * vOffset.x);
    // Fixed in the air as the beam passes through it.
    vec2 mist = (uAt.xz + uAxis.xy * (112.0 * vOffset.x)) / 640.0 + vec2(uGrain.x, 0.0);
    light = exp(-spread * spread) * (1.0 - smoothstep(0.0, 1.0, vOffset.x))
      * (1.0 + 0.38 * textureLod(uNoise, mist, 0.0).x);
  }
  o = vec4(vLight * light, 0.0);
}`,
};

// Uninhabited islands and the like: painted cards standing square to the window.
export const CARDS = {
  vert: `${HEAD}${NOISE}${MIST}${PLACE}
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aAt; layout(location=2) in vec4 aCut; layout(location=3) in vec4 aMore;
uniform vec2 uVapour; // winter sunrise strength and drift
uniform float uShift, uRaise; // uRaise: our own side, against the far one
out vec2 vUv; out vec4 vM; out vec3 vW; flat out float vHue; out float vCloud, vMist;
void main() {
  float own = step(4.5, aMore.z);
  vW = vec3(aCorner, aMore.z - 5.0 * own);
  float y = aAt.y + aCorner.y * aAt.w + own * uRaise;
  vUv = aCut.xy + vec2(aCorner.x, 1.0 - aCorner.y) * aCut.zw;
  vHue = aMore.w;
  vM = vec4(aAt.z, y, aMore.y, aCorner.y);
  float x = aAt.x + uShift + (aCorner.x - 0.5) * aMore.x;
  // The longer harbour plume has more room downwind of the chimney.
  if (aMore.z == 1.0 || aMore.z == 6.0) x -= 0.22 * aCut.x * aMore.x;
  vCloud = 0.0; vMist = 0.0;
  if (uSnow > 0.5 && aMore.z < 0.0) {
    // UV runs down the card. A whole turn in both axes carries the
    // vapour up and to the left without a seam when the clock wraps.
    if (uVapour.x <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vUv += uVapour.y;
    vM.z *= uVapour.x * (1.0 - 0.36 * uMirror);
  } else if (vW.z < 0.5) { // only the painted scenery uses these
    vCloud = oct(9, vec2(x, aAt.z)).x;
    vMist = scarf(x, aAt.z, y, oct(3, vec2(x, aAt.z)).x);
  }
  if (aMore.z == 7.0) { // a shadow lying on the slope, counted a little nearer than the ground it is on
    vec2 off = (aCorner - 0.5) * vec2(aMore.x, aAt.w);
    gl_Position = place(x, aAt.y + dot(off, aCut.xy) + uRaise, aAt.z + off.y);
    gl_Position.z -= 0.35;
  } else if (aMore.z == 4.0) { // a wake, flat on the water
    gl_Position = place(x, aAt.y, aAt.z + (aCorner.y - 0.5) * aAt.w); gl_Position.z -= 0.5;
    if (uMirror > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  } else gl_Position = place(x, y, aAt.z);
  if (own * uMirror > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`,
  frag: `${HEAD}${AIR}${SNOW}
in vec2 vUv; in vec4 vM; in vec3 vW; out vec4 o;
flat in float vHue; in float vCloud, vMist;
uniform sampler2D uArt, uGlow, uNoise; uniform float uLit, uSmoke;
void main() {
  if (vM.y < 0.0 && uMirror > 0.5) discard;
  if (uSnow > 0.5 && vW.z < 0.0) {
    // A thin layer on the water, breaking up into wisps as it rises.
    float up = vW.y;
    vec2 p = vUv + vec2(0.018 * up, 0.0);
    float fold = texture(uNoise, p).x;
    float curl = texture(uNoise, p * 3.0 + 0.026 * fold).x;
    float veil = 1.0 - smoothstep(0.0, 1.0, up - 0.56 * fold - 0.24 * curl);
    float a = vM.z * veil * clamp(0.55 + fold + 0.45 * curl, 0.0, 1.0)
            * (1.0 - smoothstep(0.0, 1.0, abs(2.0 * vW.x - 1.0)))
            * smoothstep(0.0, 0.22, up) * (1.0 - smoothstep(0.65, 1.0, up));
    vec3 vapour = mix(uHaze, uAmb + 0.48 * uSun, 0.63);
    o = vec4(vapour * a, a);
    return;
  }
  if (vW.z > 4.5) { // powder tumbling off a spruce or skimming a drift
    vec2 q = (vW.xy - 0.5) * 2.0;
    vec2 p = vUv * 0.091 - vec2(0.0, vHue * 0.047);
    // The leading edge lifts and breaks up while the tail skims the ground.
    if (vW.z > 5.5) {
      p = vUv * vec2(0.14, 0.07) + vHue * vec2(0.027, 0.009);
      q.y = (q.y + 0.16 + 0.34 * q.x) * (1.35 + 0.50 * q.x);
    }
    float flakes = texture(uNoise, p).x + 0.58 * texture(uNoise, p * 4.0).x;
    if (vW.z > 5.5) flakes = flakes * 1.54 - 0.12;
    float a = (1.0 - smoothstep(0.0, 0.96, dot(q, q))) * clamp(0.62 + flakes, 0.0, 1.0) * vM.z;
    o = vec4(air(min(uAmb + 0.5 * uSun, 1.0), vM.x, vM.y) * a, a);
    return;
  }
  if (vW.z > 3.5) { // the water a boat leaves white
    float along = vM.z > 0.0 ? 1.0 - vW.x : vW.x; // 0 at the bow
    float side = 2.0 * vW.y - 1.0;
    float across = abs(side - vUv.x * (1.0 - 6.0 * along) * (1.0 - smoothstep(0.30, 0.52, along)));
    // Broken crests peel off the bow. Foam moves astern and disperses.
    vec2 flow = vec2(along * 0.72 - uSmoke, side * 0.055 + vUv.y);
    float chop = texture(uNoise, flow).x, bubbles = texture(uNoise, flow * 3.0).x;
    float arm = 0.07 + 0.25 * smoothstep(0.0, 0.13, along) + 0.60 * along + 0.11 * chop;
    float edge = (across - arm) / (0.076 + 0.09 * along);
    float crest = exp(-edge * edge) * (0.40 + 0.38 * (1.0 - smoothstep(0.05, 0.22, along)));
    float churn = (1.0 - smoothstep(0.04, 0.20 + 0.30 * along, across)) * smoothstep(0.23, 0.35, along);
    float a = (crest + 0.50 * churn) * (1.0 - smoothstep(0.23, 1.0, along));
    a *= clamp(0.82 + chop + 0.65 * bubbles, 0.05, 1.2) * smoothstep(0.0, 0.03, along);
    a *= vHue * (1.0 - smoothstep(0.85, 1.0, abs(side)));
    o = vec4(min(uAmb + uSun * 0.5, 1.0) * a, a);
    return;
  }
  if (vW.z > 2.5) { // a gull, its wings at vHue: 1 raised, -1 down
    vec2 q = (vW.xy - 0.5) * 2.0; float r = abs(q.x);
    float wing = vHue * 0.75 * r * (1.25 - 0.45 * r) + 0.16 * sin(r * 3.1), px = fwidth(q.y);
    float a = 1.0 - smoothstep(0.0, px * 1.4, abs(q.y - wing) - 0.13 * (1.0 - r) - 0.035);
    a = max(a, 1.0 - smoothstep(0.0, px * 1.4, length(q * vec2(2.6, 1.0)) - 0.24)) * step(r, 0.97);
    o = vec4(air(min(uAmb + uSun * 0.36, 1.0), vM.x, vM.y) * mix(0.95 - 0.33 * uSnow, 0.42 - 0.12 * uSnow, smoothstep(0.62, 0.95, r)) * a, a) * vM.z;
    return;
  }
  if (vW.z > 1.5) { // a shadow lying on the ground
    if (uMirror > 0.5) discard;
    vec2 q = (vW.xy - 0.5) * 2.0;
    float a = mix(0.42, 0.24, uSnow) * (1.0 - smoothstep(0.0, 1.0, dot(q, q))) * clamp(uSun.x, 0.55, 1.0);
    o = vec4(vec3(0.05, 0.08, 0.11) * a, a);
    return;
  }
  if (vW.z > 0.5) { // a thin wisp rising from a winter chimney
    float up = vW.y, phase = 6.2831853 * (vHue - uSmoke) + 5.0 * up;
    float drift = 0.22 * vUv.x - up * ((0.25 + 0.31 * vUv.x) * up + 0.06 * sin(phase * 2.0) + 0.04 * sin(phase * 3.0));
    // Broaden only the sunlit hut plume against the mottled snowy pines.
    float dayHut = (1.0 - vM.z) * (1.0 - uLit);
    float across = (vW.x - 0.5 - drift) / ((0.030 + 0.13 * up) * (1.0 + dayHut));
    float a = exp(-across * across) * (1.0 - smoothstep(0.0, 0.94, up)) * (0.46 + 0.09 * sin(phase * 4.0));
    a *= 1.0 + vUv.x * (0.30 + 0.15 * sin(phase));
    // Silver against moonlit snow, grey against the sunlit bank.
    vec3 smoke = mix(vec3(0.66, 0.72, 0.80), vec3(0.54, 0.55, 0.57), smoothstep(0.35, 1.0, uSun.x));
    smoke = mix(smoke, vec3(0.93, 0.92, 0.89), vUv.x * (1.0 - uLit));
    // A near chimney has little atmospheric haze to soften it at night.
    smoke = mix(smoke, vec3(1.0), dayHut) * mix(1.0, vM.z, uLit);
    a *= 1.0 + (1.0 - vM.z) * 0.62;
    o = vec4(air(smoke, vM.x, vM.y) * a, a);
    return;
  }
  vec2 gx = dFdx(vUv), gy = dFdy(vUv);
  vec4 t = textureGrad(uArt, vUv, gx * 0.76, gy * 0.76);
  if (t.a < 0.01) discard;
  float foot = smoothstep(0.0, 0.05, vM.w); // the ground laps at it
  vec3 c = t.rgb / t.a * uCard * vM.z * (0.72 + 0.28 * smoothstep(0.0, 0.16, vM.w));
  c *= 1.0 + vec3(0.11, 0.05, -0.05) * vHue * (1.0 - uSnow);
  vec2 g = texture(uGlow, vUv).rg; // windows that light, and snow
  c = mix(c, snowy(t.rgb / t.a, vec3(0.0, 1.0, 0.05), clouds(vCloud)), g.y * uSnow);
  c = mix(air(c, vM.x, vM.y), uHaze, vMist);
  c = mix(c, vec3(1.0, 0.78, 0.42), g.x * uLit);
  o = vec4(c * t.a, t.a) * foot;
}`,
};

// Falling water: a ribbon laid down the slope, along the way a stream would run.
export const FALLS = {
  vert: `${HEAD}${NOISE}${MIST}${WEATHER}${PLACE}
layout(location=0) in vec4 aAt; layout(location=1) in vec4 aMore; // x, y, distance, side | way across, metres down it, half its width, strength
uniform float uShift, uPx;
out vec4 vM; out vec2 vAir; out vec3 vWeather;
void main() {
  float d = aAt.z, wide = max(aMore.z, d * uPx * 0.8), a = aMore.x;
  // Use the widened banks in the opacity correction too, to keep the
  // ice translucent against the rock even at full resolution.
  if (uSnow > 0.5 && aMore.w > 0.0) wide *= 2.12; // only ice, never spray
  vM = vec4(aAt.w, aMore.y, wide, aMore.w * min(1.0, 0.35 + 0.65 * aMore.z / wide) * (1.0 - 0.6 * uMirror));
  vAir = vec2(d, aAt.y);
  vec2 at = vec2(aAt.x + uShift, aAt.y) + vec2(cos(a), sin(a)) * aAt.w * wide;
  vWeather = weather(at.x, d, at.y);
  gl_Position = place(at.x, at.y, d);
  gl_Position.z -= 0.7; // counted a few metres nearer than the rock it lies on
}`,
  frag: `${HEAD}${AIR}${SKYLIGHT}
in vec4 vM; in vec2 vAir; in vec3 vWeather; out vec4 o;
uniform sampler2D uNoise; uniform float uFlow;
void main() {
  if (vAir.y < 0.0) discard;
  if (vM.w < 0.0) {
    // The impact stays at the foot of the fall. A veil of fine spray
    // spreads above it and drifts downwind over the water.
    vec2 q = vM.xy;
    vec2 plume = vec2(q.x * 0.12 - uFlow, q.y * 0.09 + uFlow);
    float gust = texture(uNoise, plume).x + 0.42 * texture(uNoise, 3.0 * plume).x;
    float foam = (1.0 - smoothstep(0.0, 0.14, q.y)) * (0.60 + 0.28 * gust)
               * (1.0 - smoothstep(0.04, 0.47, abs(q.x)));
    float spread = 0.35 + 0.60 * q.y;
    float drift = q.x + 0.58 * q.y + 0.23 * gust;
    float mist = (1.0 - smoothstep(0.0, spread, abs(drift))) * (0.46 + 0.34 * gust)
               * (1.0 - smoothstep(0.05, 0.95, q.y - 0.32 * gust));
    float alpha = min(0.96, foam + mist) * (1.0 - smoothstep(0.78, 1.0, max(abs(q.x), q.y))) * -vM.w;
    vec3 spray = air(uAmb * 0.88 + uSun * 0.38, vAir.x, vAir.y);
    o = vec4(skyLight(spray, vWeather) * alpha, alpha);
    return;
  }
  float across = vM.x * vM.z;
  float strand = texture(uNoise, vec2(across / 46.0, vM.y / 1500.0 + uFlow)).x + 0.6 * texture(uNoise, vec2(across / 19.0 + 0.4, vM.y / 640.0 + 2.0 * uFlow)).x;
  // Held to the rock, so it stays put as the water runs: where a ledge breaks
  // the fall, and where the rock parts it.
  float rock = texture(uNoise, vec2(vM.y / 2600.0, 0.31)).x, part = smoothstep(0.10, 0.35, texture(uNoise, vec2(vM.y / 4300.0, 0.77)).x);
  float a;
  vec3 c = vec3(0.90, 0.95, 0.98) * (0.95 + 0.35 * strand) * (uAmb + uSun * 0.42);
  if (uSnow > 0.5) {
    // Ice builds out over the ledges. Long blue flutes stay fixed to
    // the rock while a narrow stream still runs through the middle.
    // Each stream starts at its own offset along the rock. Let that
    // break up matching shelves on neighbouring falls at the same height.
    float height = vAir.y - 0.18 * vM.y;
    float flute = texture(uNoise, vec2(across / 132.0, height / 1880.0)).x;
    // Use vertical metres here: a single step over a precipice can
    // drop much farther than its length on the map. Taper the trailing
    // ice into teeth of uneven length below each shelf.
    float shelf = texture(uNoise, vec2(vM.x * 0.028, (height - 13.0 * flute) / 1090.0)).x;
    float crack = texture(uNoise, vec2(vM.x * 0.045, height / 455.0)).x;
    float edge = abs(vM.x + 0.32 * rock + 0.18 * shelf);
    float lip = 0.56 + 0.79 * shelf + 0.33 * flute + 0.22 * crack;
    float ice = (1.0 - smoothstep(lip - 0.18, lip + 0.22, edge))
              * (1.0 - smoothstep(0.73, 1.0, abs(vM.x)));
    float core = (1.0 - smoothstep(0.04, 0.28, edge + 0.18 * strand))
               * smoothstep(-0.27, 0.26, rock - 0.26 * part + 0.55 * crack);
    float frost = smoothstep(-0.32, 0.41, flute + 0.53 * shelf + 0.29 * crack + 0.14 * vM.x);
    vec3 frozen = mix(vec3(0.44, 0.62, 0.74), vec3(0.92, 0.97, 1.0), frost) * (uAmb + 0.36 * uSun);
    c = mix(frozen, c, core);
    a = vM.w * max(ice * clamp(0.77 + 0.46 * rock + 0.52 * crack, 0.23, 1.0), core);
  } else {
    a = (1.0 - smoothstep(0.35, 1.0, abs(vM.x) + 0.45 * strand)) * vM.w * (0.72 + 1.1 * clamp(rock, -0.45, 0.25));
    a *= 1.0 - 0.8 * part * (1.0 - smoothstep(0.08, 0.38, abs(vM.x + 0.6 * rock)));
  }
  o = vec4(skyLight(air(c, vAir.x, vAir.y), vWeather) * a, a);
}`,
};

// Where a point of the gorge's model lies: bent to its inlet, turned about or not.
const GORGE_PLACE = `
uniform vec4 uGorge; // its middle, the inlet's turn, which way round, spare
vec2 gorgeAt(float u, float d) { return vec2(uGorge.x + 0.10 * d * sin(d / 1100.0 + uGorge.y) + uGorge.z * u, d); }
vec3 gorgeUp(vec3 n, float d) { // z is toward the window
  float at = d / 1100.0 + uGorge.y;
  n.x *= uGorge.z;
  n.z += n.x * 0.10 * (sin(at) + d / 1100.0 * cos(at));
  return normalize(n);
}`;

// The walls, the banks and the stones of a gorge (gorge.js). Coloured as LAND is, from
// the same pictures and the same noise, so one runs on into the other; but its rock is
// near enough to want a grain of its own. What changes slowly is left to the corners.
const gorgeProgram = (mirror) => ({
  vert: `${HEAD}${NOISE}${MIST}${WEATHER}${CLOUDS}${PLACE}${GORGE_PLACE}
layout(location=0) in vec3 aAt; layout(location=1) in vec3 aNormal; layout(location=2) in vec3 aMore;
out vec4 vP; out vec3 vN; out vec3 vM; out vec2 vShade; out vec3 vWeather;
void main() {
  vec2 p = gorgeAt(aAt.x, aAt.z);
  vP = vec4(p, aAt.y, aAt.x); vN = gorgeUp(aNormal, aAt.z); vM = aMore;
  vShade = vec2(clouds(oct(9, p).x), scarf(p.x, p.y, aAt.y, oct(3, p).x));
  vWeather = weather(p.x, p.y, aAt.y);
  gl_Position = place(p.x, aAt.y, p.y);
}`,
  frag: `${HEAD}${NOISE}${AIR}${SKYLIGHT}${CLING}${SHORE}
in vec4 vP; in vec3 vN; in vec3 vM; in vec2 vShade; in vec3 vWeather; out vec4 o;
void main() {
  float d = vP.y, y = vP.z, over = vM.z;
  ${mirror ? 'if (y < 0.0) discard;' : ''}
  bool stone = vM.y < -0.5;
  vec3 n = normalize(vN);
  float steep = length(n.xz) / max(n.y, 0.06), flatness = 1.0 / sqrt(1.0 + steep * steep * 0.75);
  vec3 here = vec3(oct(3, vP.xy).x, oct(4, vP.xy).x, oct(5, vP.xy).x);
  float broad = here.x, fine = here.z;
  vec3 px = vec3(dFdx(vP.xy), dFdx(y)), py = vec3(dFdy(vP.xy), dFdy(y));
  vec2 turf = vec2(vP.w / 25.0, -d / 39.0 - y / 28.0);
  vec2 tx = dFdx(turf), ty = dFdy(turf);
  vec3 dent = textureGrad(uNoise, vec2(vP.w / 290.0, y / 260.0), vec2(px.x / 290.0, px.z / 260.0), vec2(py.x / 290.0, py.z / 260.0)).xyz;
  float grain = dent.x;
  // Project from both sides of a bend: one face looks down the line and
  // the other across it. Each gets its own grain, even on a head-on bluff.
  vec2 k = stone ? vec2(1.0 / 21.0, -1.0 / 17.0) : vec2(1.0 / 150.0, -1.0 / 144.0);
  vec2 at = vec2(vP.w, y + 0.12 * vP.w) * k, across = vec2(d, y - 0.22 * d) * k;
  vec2 dx = dFdx(at), dy = dFdy(at), sx = dFdx(across), sy = dFdy(across);
  vec3 face = textureGrad(uRock, at, dx, dy).rgb;
  if (!stone) {
    float side = 0.72 * smoothstep(0.06, 0.88, abs(n.x) - abs(n.z));
    if (side > 0.0) face = mix(face, textureGrad(uRock, across, sx, sy).rgb, side);
    if (d < 1000.0) {
      vec3 fineRock = textureGrad(uRock, at * 4.0, dx * 4.0, dy * 4.0).rgb;
      if (side > 0.0) fineRock = mix(fineRock, textureGrad(uRock, across * 4.0, sx * 4.0, sy * 4.0).rgb, side);
      face = mix(face, fineRock * (0.55 + face.g), 1.0 - smoothstep(420.0, 1000.0, d));
    }
  }
  float rough = clamp(face.g, 0.12, 0.85);
  // Ledges the ice left run along the walls, each a step where something can hold:
  // broken wherever the rock itself stands proud.
  float shelf = 0.0;
  if (!stone) {
    float ledge_ = (y + 0.09 * vP.w + 4.0 * grain + 22.0 * broad + 13.0 * here.y) * 0.40;
    shelf = smoothstep(0.55, 1.25, cos(ledge_) + 1.6 * fine + 1.6 * grain - 0.34 + 1.3 * here.y + 2.6 * (0.40 - rough)) * smoothstep(1.1, 2.0, steep) * (1.0 - smoothstep(500.0, 1000.0, d));
    n = normalize(n + vec3(0.0, 0.85 * shelf, 0.0));
    steep = length(n.xz) / max(n.y, 0.06); flatness = 1.0 / sqrt(1.0 + steep * steep * 0.75);
  }
  // Stained dark where water seeps, pale where a slab came away.
  vec3 rock = face * vec3(1.02, 1.0, 0.97) * (0.96 + 0.34 * broad + 0.30 * grain + 0.2 * fine);
  // The forest here consists of individual trees. On steep faces only
  // lichen and pockets of low scrub cling to the stone.
  float above = min(y, over), ledge = 0.54, green = 0.0;
  vec3 c = rock;
  if (stone) {
    float moss = smoothstep(0.55, 0.95, n.y + 0.5 * grain) * smoothstep(0.35, 0.9, over);
    c = mix(c, vec3(0.30, 0.36, 0.17) * (0.35 + 1.5 * rough), 0.35 * moss * (1.0 - uSnow));
  } else {
    float hold = flatness + 0.13 * broad + 0.10 * fine + 0.25 * cling(over, d) + 0.38 * (0.45 - rough) + 0.16 * grain;
    vec4 scrub = textureGrad(uBerry, turf, tx, ty);
    green = smoothstep(0.57, 0.92, hold + 0.24 * (scrub.a - 0.4)) * (1.0 - 0.46 * shelf);
    vec3 leaves = scrub.rgb * vec3(1.09, 1.12, 0.90) * (0.95 + 0.65 * broad + 0.45 * fine);
    c = mix(c, withered(leaves), green);
    ledge -= 0.24 * green;
    // Keep washed gravel at the waterline and let turf cover the dry flats.
    float dry = above + 5.5 * smoothstep(0.7, 2.6, above) * smoothstep(0.72, 0.92, flatness);
    if (dry < 6.0) {
      vec4 shore = open(vP.xy, above, here, 1.0 - smoothstep(0.62, 0.95, flatness), px, py);
      float gravel = (1.0 - smoothstep(1.4, 6.0, dry)) * smoothstep(0.5, 0.85, hold);
      c = mix(c, shore.rgb, gravel);
      rough = mix(rough, shore.a, gravel);
    }
  }
  // Black where the river keeps it wet.
  float wet = 1.0 - smoothstep(0.15, stone ? 0.75 : 1.1, above + 0.9 * (rough - 0.45) + 0.5 * grain);
  c *= mix(vec3(1.0), vec3(0.42, 0.45, 0.47), wet);
  if (uSnow > 0.5) {
    float cover = stone ? smoothstep(0.42, 0.62, n.y + 0.25 * grain + 0.3 * (rough - 0.45)) : smoothstep(0.52, 0.66, flatness + 0.10 * fine + ledge * (rough - 0.45));
    c = mix(c, vec3(0.68, 0.74, 0.84) * (0.95 + 0.16 * fine + 0.12 * grain), cover * smoothstep(0.15, stone ? 0.55 : 1.3, above + 1.1 * (0.45 - rough)));
  }
  float soft = mix(1.0, 0.62, green), rugged = 0.30 * (1.0 - green) * (stone ? 0.5 : 1.0);
  vec3 bent = normalize(vec3(n.x * soft - rugged * dent.y, n.y - rugged * dent.z, n.z * soft));
  float lit = 0.18 + 0.82 * smoothstep(-0.15, 1.0, dot(bent, uDir));
  c *= uAmb * (0.72 + 0.28 * n.y) * vM.x + uSun * lit * vShade.x * 0.80 * smoothstep(0.25, 0.75, vM.x);
  c = mix(air(c, d, y), uHaze, vShade.y);
  o = vec4(skyLight(c, vWeather), 1.0);
}`,
});
export const GORGE = gorgeProgram(false);
export const GORGE_MIRROR = gorgeProgram(true);

// The river through it. White where its map says (foamMap in gorge.js), which lies
// still; what runs is noise, carried along by the time water takes to come down.
export const RIVER = {
  vert: `${HEAD}${NOISE}${MIST}${WEATHER}${PLACE}${GORGE_PLACE}
layout(location=0) in vec3 aAt; layout(location=1) in vec2 aSlope; layout(location=2) in vec3 aFlow;
out vec3 vP; out vec3 vN; out vec4 vF; out vec3 vWeather; out float vMist;
void main() {
  vec2 p = gorgeAt(aAt.x, aAt.z);
  vP = vec3(p, aAt.y); vN = gorgeUp(normalize(vec3(-aSlope.y, 1.0, aSlope.x)), aAt.z);
  vF = vec4(aFlow, aAt.x);
  vMist = scarf(p.x, p.y, aAt.y, 0.0);
  vWeather = weather(p.x, p.y, aAt.y);
  gl_Position = place(p.x, aAt.y, p.y);
}`,
  frag: `${HEAD}${AIR}${SKYLIGHT}
in vec3 vP; in vec3 vN; in vec4 vF; in vec3 vWeather; in float vMist; out vec4 o;
uniform sampler2D uNoise, uFoam; uniform float uRun; uniform vec3 uWater;
void main() {
  float d = vP.y, across = vF.w, t = vF.x / 26.0 + uRun;
  vec4 map = texture(uFoam, vec2(vF.y * 0.5 + 0.5, (d - 80.0) / 640.0));
  // Whole turns of the noise to each, or it would jump as uRun comes round.
  float a = texture(uNoise, vec2(across / 58.0, t)).x;
  float b = texture(uNoise, vec2(across / 21.0 + 0.3, 2.0 * t + 0.1 * a)).x;
  float e = texture(uNoise, vec2(across / 9.0 + 0.6, 4.0 * t)).x;
  float run = a + 0.62 * b + 0.45 * e;
  vec3 n = normalize(vN + vec3(0.55 * b + 0.3 * e, 0.0, 0.42 * a + 0.3 * e) * (0.35 + 0.65 * vF.z));
  // Green ice water: clear over the stones by the bank, deep in the middle.
  vec3 deep = mix(vec3(0.045, 0.165, 0.165), vec3(0.030, 0.085, 0.110), uSnow), clear_ = mix(vec3(0.20, 0.40, 0.33), vec3(0.15, 0.25, 0.28), uSnow);
  vec3 c = mix(deep, clear_, clamp(0.75 * map.g + 0.30 * run + 0.35 * vF.z, 0.0, 1.0)) * (uAmb + 0.62 * uSun);
  // Its faces catch the sky up the valley, or the dark walls.
  float sky = smoothstep(-0.45, 0.75, run + 1.1 * (n.z - 0.2) + 0.2);
  c = mix(c, uHaze * mix(vec3(0.20, 0.27, 0.25), vec3(0.80, 0.90, 0.94), sky), 0.40 * (1.0 - 0.5 * map.b));
  // Froth: threads of it in quick water, solid over a ledge.
  float froth = smoothstep(0.34, 1.02, 1.16 * map.r + 0.85 * run * (0.40 + 0.60 * smoothstep(0.0, 0.5, map.r)));
  float lit = 0.35 + 0.65 * smoothstep(-0.2, 0.9, dot(n, uDir));
  vec3 white = min(uAmb * 1.04 + uSun * 0.46 * lit, 1.0) * (0.90 + 0.22 * e + 0.12 * b);
  c = mix(c, white, 0.95 * froth);
  c += uSun * 0.22 * smoothstep(0.34, 0.62, b + 0.7 * e) * (1.0 - froth) * (1.0 - smoothstep(180.0, 420.0, d));
  if (uSnow > 0.5) {
    // Shelves of ice along the slack edges, snow on them.
    float torn = textureLod(uNoise, vec2(across / 420.0, d / 700.0), 0.0).x;
    float shelf = map.g + 0.55 * torn - 0.35 * map.r - 0.35 * vF.z;
    float ice = smoothstep(0.50, 0.56, shelf);
    c = mix(c, mix(vec3(0.42, 0.60, 0.70), vec3(0.72, 0.79, 0.89), smoothstep(0.54, 0.68, shelf)) * (uAmb + 0.5 * uSun), ice);
  }
  c = mix(air(c, d, vP.z), uHaze, vMist);
  o = vec4(skyLight(c, vWeather), 1.0);
}`,
};

// Trackside grass: one picture repeated along the line.
const COLUMNS = 56;
export const STRIP_CORNERS = 2 * COLUMNS + 2;
export const STRIPS = {
  vert: `${HEAD}${PLACE}
layout(location=1) in vec4 aAt; layout(location=2) in vec4 aMore; layout(location=3) in vec4 aTint;
uniform float uShift; uniform sampler2D uNoise; uniform vec4 uPath;
out vec2 vUv; out vec3 vM; flat out vec4 vT;
void main() { // a ribbon of columns, taller here and shorter there: level, its top would be a ruled line
  // A site clips a 140 m strip. Keep its columns on the same world grid
  // as the uncut grass when the origin moves forward by 20 m.
  const float spacing = 140.0 / ${COLUMNS}.0;
  vec2 corner = vec2(gl_VertexID >> 1, gl_VertexID & 1);
  float x = clamp((floor(aAt.x / spacing) + corner.x) * spacing, aAt.x, aAt.y);
  float tall = textureLod(uNoise, vec2(4.0 * aMore.w + (x - aAt.x) / 400.0, 0.21), 0.0).x + 0.8 * textureLod(uNoise, vec2(aMore.w + (x - aAt.x) / 1600.0, 0.67), 0.0).x;
  // Short grass on the approach to an open gate, including the verge
  // along the first rail. Closed pastures keep their full grass cover.
  float verge = 1.0;
  if (uPath.y == ${GATE}.0) {
    float cut = mix(0.65, 0.13, smoothstep(24.0, 33.0, aAt.z));
    verge = mix(cut, 1.0, smoothstep(4.5, 7.4, abs(x + uShift - uPath.x)));
  }
  if (aTint.w > 0.0) verge *= smoothstep(0.0, aTint.w, min(x - aAt.x, aAt.y - x));
  float y = aAt.w - 0.3 + corner.y * (0.3 + aMore.x * verge * clamp(0.92 + 0.95 * tall, 0.64, 1.38)); // its foot below the ground, or it would show over a low row before it
  vUv = vec2(aMore.y + (x - aAt.x) * aMore.z, 0.985 - 0.98 * corner.y); // short of its edges, where it would wrap round
  vM = vec3(aAt.z, mix(0.62, 1.0, corner.y), y);
  vT = aTint;
  gl_Position = place(x + uShift, y, aAt.z);
}`,
  frag: `${HEAD}${AIR}
in vec2 vUv; in vec3 vM; flat in vec4 vT; out vec4 o;
uniform sampler2D uArt;
void main() {
  vec2 gx = dFdx(vUv), gy = dFdy(vUv);
  vec4 t = textureGrad(uArt, vUv, gx, gy);
  float a = clamp((t.a - 0.42) / max(fwidth(t.a), 0.18) + 0.5, 0.0, 1.0);
  if (a < 0.06) discard;
  vec3 k = min(t.rgb / t.a * vT.rgb, 1.0);
  k = mix(k, vec3(0.86, 0.91, 1.0), uSnow * mix(1.0, 0.70, smoothstep(0.35, 1.0, (vM.y - 0.62) / 0.38)));
  vec3 lamp = mix(uCard * vM.y, (uAmb + uSun * 0.46) * vec3(0.79, 0.85, 0.95) / vec3(0.86, 0.91, 1.0), uSnow);
  o = vec4(air(k * lamp, vM.x, vM.z), a);
}`,
};

// Snow in the air: six depths, the nearest 9 m off, each flake a fine line as
// long as it went since the last frame, sinking and swaying a little.
// One small quad to a flake, placed by its cell of an endless pattern.
export const FLAKES = {
  vert: `${HEAD}
uniform vec4 uAt; // travel and fall within the pattern, cell size, distance
uniform float uFalling, uPx, uSway;
uniform vec2 uRun; // half a flake's streak, metres, and its slope
uniform int uAcross, uDepth;
out vec2 vV; flat out vec4 vF;
void main() {
  float size = uAt.z, d = uAt.w;
  vec2 corner = vec2(-1.0 / uProj.x, (uProj.z - 1.0) / uProj.y) * d;
  vec2 c = floor((corner + uAt.xy) / size) + vec2(gl_InstanceID % uAcross, gl_InstanceID / uAcross);
  uvec2 q = uvec2(ivec2(c)) & 1023u; uint h = (q.x + uint(uDepth) * 131u) * 1597334677u ^ q.y * 3812015801u; h = (h ^ (h >> 15)) * 2246822519u; h ^= h >> 13;
  vec3 r = vec3(uvec3(h, h >> 10, h >> 20) & 1023u) / 1023.0;
  float px = d * uPx, big = (0.006 + 0.012 * pow(fract(r.x * 7.0 + r.y * 3.0), 1.8)) * (0.72 + d / 20.0) + px;
  vV = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * vec2(big + uRun.x, big);
  // Fainter on the move than at rest, but no fainter on a late frame.
  vF = vec4(big, uRun.x, (0.95 - 0.05 * float(uDepth)) * clamp(big / (big + uRun.x * 0.8), 0.66, 1.0), 0.0);
  vec2 at = ((c + 0.22 + 0.56 * r.xy) * size - uAt.xy + vV + vec2(0.0, vV.x * uRun.y + 0.05 * sin(uSway + r.x * 40.0))) / d;
  at = vec2(at.x * uProj.x, at.y * uProj.y - uProj.z);
  gl_Position = r.z > 0.92 * uFalling ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(at + uTip.xy * at.yx, 0.0, 1.0);
}`,
  frag: `${HEAD}
in vec2 vV; flat in vec4 vF; out vec4 o;
uniform sampler2D uDeep;
uniform float uSheltered;
void main() {
  // The shelter alone is closer than 16 metres (place maps d to 1 - 10/d).
  // Keep the snow beyond it visible through the openings between supports.
  if (uSheltered > 0.5 && texelFetch(uDeep, ivec2(gl_FragCoord.xy), 0).r < 0.375) discard;
  float a = (1.0 - smoothstep(0.0, vF.x, length(vec2(max(abs(vV.x) - vF.y, 0.0), vV.y)))) * vF.z;
  o = vec4(min(uAmb * 1.15 + uSun * 0.55, 1.0) * a, a);
}`,
};

// What a camera's shutter does: each thing smeared along the line by as far as
// it moved, which is a lot on the near bank and nothing on the mountains. At 30
// a second the near trees otherwise jump from place to place.
export const SHUTTER = {
  vert: SKY.vert,
  frag: `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vN; out vec4 o;
uniform sampler2D uSeen, uDeep;
${SEASON}
uniform vec4 uPane; // glass offset, snowfall, melt cycle
uniform float uRain;
uniform vec4 uSmear; // half the smear of something one metre off, its limit, a pixel, then the eye's height
uniform vec3 uProj, uMood;
uniform vec4 uTip;
float reach(vec2 uv) {
  // The depth buffer already gives inverse distance for the smear.
  float inv = (1.0 - texture(uDeep, uv).r) * 0.1;
  vec2 at = uv * 2.0 - 1.0;
  float s = (at.y - uTip.y * at.x + uProj.z) / uProj.y;
  if ((uSmear.w - 0.4) * inv + s < 0.0) return 0.0; // water: what shows in it is far away
  return min(uSmear.x * inv, uSmear.y);
}
// A bead gathers on the cold seal, stretches and slips a little as it
// melts. One cell holds the whole journey, including the soft rim.
vec3 droplets(vec3 c, vec2 uv, vec2 pane) {
  bool rain = uSnow < 0.5;
  vec2 at = pane * (rain ? vec2(37.0, 5.0) : vec2(47.0, 22.0));
  vec2 cell = floor(at);
  vec3 r = fract(cell.xyx * vec3(0.1031, 0.1030, 0.0973));
  r += dot(r, r.yzx + 33.33);
  r = fract((r.xxy + r.yzz) * r.zyx);
  // Whole cycles in 1152 seconds. Change the seed only while the cell
  // is dry, including when the clock wraps in the middle of a drop.
  float cycles = (rain ? 144.0 : 48.0) + floor(r.y * 49.0);
  float time = r.x + uPane.w * cycles, phase = fract(time);
  float seed = floor(time) >= cycles ? 0.0 : floor(time);
  float edge = min(min(cell.x, 46.0 - cell.x), cell.y * 0.60);
  if (fract(r.z + seed * 0.618) < (rain ? 0.78 : 0.64 + 0.20 * edge)) return c;
  vec3 bead = fract(r + seed * vec3(0.419, 0.731, 0.287));
  float slip = smoothstep(0.46, 0.94, phase);
  float wet = smoothstep(0.0, 0.26, phase) * (1.0 - smoothstep(0.77, 1.0, phase));
  vec2 q;
  if (rain) {
    // Gather, run down and aft, then leave a tapering wet track.
    float run = smoothstep(0.25, 0.78, phase) * (0.22 + 0.23 * bead.x);
    vec2 delta = fract(at) - vec2(0.35 + 0.48 * bead.y, 0.56 + 0.30 * bead.z);
    delta.x -= 0.38 * delta.y;
    float rad = (0.060 + 0.054 * bead.x) * (0.65 + 0.35 * wet);
    q = vec2(delta.x, (delta.y + run) * 3.1) / rad;
    // Keep a soft edge even when the trail is narrower than a pixel.
    float width = max(0.55 * rad, 37.0 * uSmear.z);
    float tail = (1.0 - smoothstep(0.0, width, abs(delta.x))) * smoothstep(0.0, 0.16, -delta.y)
               * smoothstep(0.0, 0.04, delta.y + run);
    c += (1.0 - c) * (0.30 * tail * wet * sqrt(uRain));
  } else {
    vec2 centre = vec2(0.21 + 0.58 * bead.y, 0.44 + 0.18 * bead.z - 0.19 * slip);
    float rad = (0.058 + 0.075 * bead.x) * (0.65 + 0.35 * wet);
    q = (fract(at) - centre) / rad;
    q.y /= 1.10 + 0.35 * slip;
  }
  float size = dot(q, q);
  // Occasionally a smaller bead catches the first. Blend the two rims
  // as they touch, then let the heavier drop run down the pane.
  if (!rain && bead.x > 0.70 && phase < 0.52) {
    float join = smoothstep(0.19, 0.52, phase);
    vec2 other = (q - vec2(0.20, 1.72) * (1.0 - join)) / 0.56;
    float second = dot(other, other);
    float blend = clamp(0.5 + (size - second) * 1.5, 0.0, 1.0) * (1.0 - smoothstep(0.8, 1.0, join));
    size = mix(size, second, blend) - 0.33 * blend * (1.0 - blend);
    q = mix(q, other, blend);
  }
  if (size > 1.5) return c;
  vec3 lens = textureLod(uSeen, uv - q * vec2(0.004, 0.009), 0.0).rgb;
  float gleam = max(0.0, 1.0 - 5.0 * dot(q + vec2(0.32, -0.45), q + vec2(0.32, -0.45)));
  lens *= 1.02 - 0.29 * smoothstep(0.23, 0.86, size);
  lens += (gleam + 0.37 * smoothstep(0.23, 0.84, -q.y)) * (0.10 + 0.72 * c.g);
  return mix(c, lens, wet * (rain ? uRain : sqrt(uPane.z)) * (1.0 - smoothstep(0.59, 1.50, size)));
}
void main() {
  vec2 uv = vN * 0.5 + 0.5;
  vec2 pane = uv - uPane.xy, offset = pane - 0.5;
  vec2 bend = smoothstep(vec2(0.35, 0.32), vec2(0.505), abs(offset));
  uv -= offset * vec2(0.005, 0.010) * bend.x * bend.y;
  vec3 sum = texture(uSeen, uv).rgb; float all = 1.0, own = reach(uv), px = uSmear.z;
  for (int i = 0; i < 4; i++) {
    float off = (float(i) * 2.0 - 3.0) / 3.0 * uSmear.y;
    vec2 at = uv + vec2(off, 0.0);
    // Something nearer spreads over this; something farther only fills in.
    float far = max(reach(at), own);
    float w = far < 0.5 * px ? 0.0 : clamp((far - abs(off)) / px + 0.5, 0.0, 1.0);
    if (w > 0.0) { sum += textureLod(uSeen, at, 0.0).rgb * w; all += w; }
  }
  vec3 c = sum / all;
  if (uSnow > 0.5 ? uPane.z > 0.0 && (abs(offset.x) > 0.5 - 2.0 / 47.0 || pane.y < 2.0 / 22.0) : uRain > 0.0)
    c = droplets(c, uv, pane);
  if (uMood.x == 0.0 && uMood.y == 0.0) { o = vec4(c, 1.0); return; }
  // Settled like a photograph: deeper darks, and at golden hour the air itself
  // lit from the low sun on the left, fading to cool on the far side.
  float x = (vN.x - uTip.x * vN.y) / uProj.x, s = (vN.y - uTip.y * vN.x + uProj.z) / uProj.y;
  float near = exp(-length(vec2(x + uTip.z + 0.40, (s - 0.10) * 1.5)) * 2.6);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.30 * uMood.x + 0.42 * uMood.y);
  c += uMood.y * near * vec3(0.28, 0.175, 0.07) * (1.0 - c);
  c *= mix(vec3(1.0), mix(vec3(0.93, 0.97, 1.07), vec3(1.05, 1.0, 0.92), near), uMood.y);
  float g = dot(c, vec3(0.3, 0.55, 0.15));
  c = mix(vec3(g), c, 1.0 + 0.10 * (uMood.x + uMood.y));
  o = vec4(c, 1.0);
}`,
};

// A single batch of boxes for the deck, ten tapered piers, two tunnel mouths and five
// carriages. Draw the same geometry in the reflection. The mountains
// themselves mask the cars as they enter the rock at either end.
export const BRIDGE = {
  vert: `${HEAD}${PLACE}
uniform vec4 uSpan; // midspan x, rail height, depth and direction of travel
uniform vec2 uPortals;
uniform vec2 uTrain; // position along the bridge, lamp level
uniform float uPx;
out vec3 vLocal; flat out int vPart; flat out float vFace;
void main() {
  int side = gl_VertexID / 6, id = gl_VertexID % 6;
  vec2 uv = vec2(id == 1 || id == 4 || id == 5 ? 1.0 : -1.0, id == 2 || id == 3 || id == 5 ? 1.0 : -1.0);
  vec3 q = vec3(uv, side % 2 == 0 ? -1.0 : 1.0);
  if (side >= 4) q = q.xzy;
  else if (side >= 2) q = q.zyx;
  vFace = float(side);
  vPart = gl_InstanceID;
  vec3 p;
  if (vPart == 0) {
    p = vec3(q.x * ${HALF_SPAN}.0, (q.y - 1.0) * 1.55, q.z * 2.9);
  } else if (vPart <= 10) {
    float up = 0.5 + 0.5 * q.y;
    float halfWidth = mix(2.1, 1.4, up);
    p = vec3((float(vPart) - 5.5) * 48.0 + q.x * halfWidth, mix(0.0, uSpan.y - 3.0, up) - uSpan.y, 2.55 * q.z);
  } else if (vPart < 13) {
    // The concrete tunnel liners continue back into the mountain.
    float sideOfValley = vPart == 11 ? -1.0 : 1.0;
    float portal = vPart == 11 ? uPortals.x : uPortals.y;
    p = vec3(portal + 4.0 * (q.x + sideOfValley), 1.0 + 6.2 * q.y, q.z * 4.1);
  } else {
    // Taper the cab windscreen at the head and tail.
    float end = float(vPart - 15);
    float cab = step(1.5, q.x * end);
    float height = 2.2 * (q.y + 1.0), depth = 1.54 * q.z;
    // The near side draws first. Extend it past the roof by the filter
    // radius plus half a pixel so the triangle edge never clips the fade.
    if (side == 0 && q.y > 0.0 && uMirror < 0.5) height += 1.5 * uPx * (uSpan.z + depth);
    float along = end * 24.0 + q.x * (11.82 - cab * height * (2.5 / 4.4));
    p = vec3(uTrain.x + uSpan.w * along, height, depth);
    p.x = clamp(p.x, uPortals.x - 12.0, uPortals.y + 12.0);
  }
  vLocal = p;
  gl_Position = place(uSpan.x + p.x, uSpan.y + p.y, uSpan.z + p.z);
}`,
  frag: `${HEAD}${AIR}${NOISE}${MIST}
uniform vec4 uSpan; uniform vec2 uTrain, uPortals;
in vec3 vLocal; flat in int vPart; flat in float vFace; out vec4 o;
// A straight edge through a one-pixel tent filter. As the view rolls,
// each row gives up just as much light as the next row gains.
float edge(float distanceToEdge, float pixel) {
  float t = clamp(distanceToEdge / pixel, -1.0, 1.0);
  return 0.5 + t * (1.0 - 0.5 * abs(t));
}
void main() {
  float y = vLocal.y;
  // Measure before repeating the windows. On a horizontal face y is constant.
  vec2 px = max(fwidth(vLocal.xy), vec2(0.001));
  float coverage = 1.0;
  vec3 c = vec3(0.38, 0.37, 0.35);
  vec3 lamp = vec3(0.0);
  if (vPart == 0) {
    // In the half-size reflection the bright lip is narrower than a
    // pixel. Average it into the deck so the whole span can't flash
    // together as the carriage rolls.
    if (uMirror > 0.5) {
      c *= 0.63 + 0.14 * smoothstep(-2.6, -0.3, y);
      c = mix(c, vec3(0.80, 0.84, 0.90), 0.42 * uSnow * smoothstep(-2.2, 0.0, y));
    } else {
      float top = edge(y + mix(0.45, 0.48, uSnow), px.y);
      float lip = edge(y + 0.85, px.y) - top;
      vec3 cap = mix(c * 0.37, vec3(0.80, 0.84, 0.90), uSnow);
      c = c * (0.44 + 0.24 * edge(y + 2.7, px.y) + 0.77 * lip - 0.68 * top) + cap * top;
    }
  } else if (vPart <= 10) {
    c *= (0.63 + 0.37 * smoothstep(0.0, 6.0, uSpan.y + y)) * (1.0 - 0.5 * smoothstep(-8.0, -3.0, y));
  } else if (vPart < 13) {
    float arch = length(vec2(vLocal.z, max(0.0, y - 3.4)));
    if (vFace > 1.5 && vFace < 3.5 && y > -0.1 && arch < 3.0) {
      // The cars remain visible in the opening as they pass through.
      discard;
    }
    c *= y > 6.75 ? 1.1 + uSnow : 0.81 + 0.10 * sin(vLocal.x * 2.3);
  } else {
    float car = float(vPart - 15);
    float x = (vLocal.x - uTrain.x) * uSpan.w - car * 24.0;
    float end = step(1.5, abs(car)) * step(8.1, x * sign(car));
    float pane, glass, windowLight;
    if (uMirror > 0.5) {
      // A reflected window is about two pixels wide. Spread its light
      // over the row before the water stretches it into a trail.
      pane = 0.87 * (1.0 - smoothstep(0.0, 1.96, abs(y - 2.63)));
      windowLight = 0.96 + 0.06 * sin(car + x / 2.25);
      glass = (0.75 - 0.14 * cos(x * (6.283185 / 2.25))) * (1.0 - smoothstep(7.2, 10.3, abs(x)));
      c = mix(vec3(0.22, 0.13, 0.12), vec3(0.75, 0.74, 0.70), smoothstep(0.7, 2.9, y));
      c.r += 0.30 * (1.0 - smoothstep(0.0, 1.16, abs(y - 1.2)));
    } else {
      if (vFace == 0.0) {
        coverage = edge(4.4 - y, px.y);
        if (coverage == 0.0) discard;
      }
      pane = edge(0.725 - abs(y - 2.63), px.y);
      // Both sides of the post can share a pixel at lower resolutions.
      float post = mod(x + 1.125, 2.25) - 1.125;
      glass = (edge(post - 0.33, px.x) + edge(-post - 0.33, px.x)) * edge(8.75 - abs(x), px.x);
      c = mix(vec3(0.10, 0.12, 0.13), vec3(0.72, 0.12, 0.07), edge(y - 0.62, px.y));
      c = mix(c, vec3(0.81, 0.81, 0.76), edge(y - 1.75, px.y) * (1.0 - end));
      windowLight = 0.85 + 0.12 * sin(car + floor(x / 2.25));
    }
    c = mix(c, vec3(0.08, 0.13, 0.17), pane);
    c += vec3(0.14, 0.22, 0.27) * pane * glass * (1.0 - uTrain.y);
    if (uMirror < 0.5 && end < 0.5) {
      float door = edge(abs(x) - 9.25, px.x) - edge(abs(x) - 10.7, px.x);
      c *= 1.0 - 0.42 * door;
    }
    lamp = vec3(1.0, 0.79, 0.43) * windowLight * pane * glass;
    if (end > 0.5 && (vFace > 1.5 || abs(x) > 10.1)) {
      float beam = uMirror > 0.5 ? 1.0 - smoothstep(0.25, 0.63, abs(y - 1.42)) : edge(0.44 - abs(y - 1.42), px.y);
      lamp = (car > 0.0 ? vec3(1.0, 0.98, 0.84) : vec3(1.0, 0.04, 0.015)) * beam;
    }
  }
  c *= (uAmb + uSun * 0.40) * (vFace == 0.0 ? 1.0 : vFace == 5.0 ? 1.18 : 0.54);
  if (vPart >= 13) {
    float inside = max(uPortals.x - vLocal.x, vLocal.x - uPortals.y);
    float light = 1.0 - smoothstep(0.0, 7.0, inside);
    c *= light; lamp *= light;
  }
  c = air(c, uSpan.z, uSpan.y + y) + lamp * uTrain.y * exp(-0.65 * uSpan.z * uThick);
  // All bridges are nearer than the high mist bank. Only their feet
  // reach the low strip on the water.
  if (vPart > 0 && vPart <= 10) c = mix(c, uHaze, scarf(uSpan.x + vLocal.x, uSpan.z + vLocal.z, uSpan.y + y, 0.0));
  o = vec4(c * coverage, coverage);
}`,
};

// What the line passes through on our own side of the view: a short tunnel in the
// rock, or an avalanche gallery with one side open to the fjord. Its heights are
// for an eye at 9.4. The line climbs with the bank and these are built about the
// line, so they go up with it. One instance is six quads: a box, or a strip of the
// wall up a profile, with its corners shared.
// Kept between 10.2 and 15.8 m off: nearer is cut away, and farther the bushes begin.
export const SHELTER_PARTS = 47;
export const SHELTER_APRON = 9; // metres of rock or parapet beyond either end of its length
export const SHELTER = {
  vert: `${HEAD}${PLACE}
uniform vec4 uCover; // its middle from the train, its length, 0 a tunnel or 1 a gallery, its own seed
uniform sampler2D uNoise;
out vec2 vLedge; // position within a strip and curvature at its ends
out vec3 vAt, vN; out float vDeep; flat out int vSort; // along it, height, distance; which way it faces; how far below the brow; 0 lining, 1 open rock, 2 concrete, 3 lamp
const vec2 LINING[7] = vec2[7](vec2(13.50, 3.9), vec2(13.95, 6.6), vec2(14.05, 8.8), vec2(13.70, 10.9), vec2(12.90, 12.5), vec2(11.70, 13.5), vec2(10.60, 13.9));
const vec2 HEADWALL[7] = vec2[7](vec2(15.7, 3.9), vec2(15.7, 6.6), vec2(15.7, 9.5), vec2(15.7, 13.0), vec2(15.7, 17.0), vec2(13.0, 17.0), vec2(10.25, 17.0));
float rough(vec2 p) { return textureLod(uNoise, p / 64.0 + uCover.w * vec2(7.3, 3.1), 0.0).x; }
float crest(float x, float t, float slope) {
  float ledge = 3.2 * rough(vec2(x / 2.6, 5.5)) + 1.6 * rough(vec2(x / 1.1, 2.5));
  return 4.6 + max(0.0, 12.4 * pow(1.0 - t, slope) + ledge * (4.0 * t * (1.0 - t)));
}
void main() {
  int side = gl_VertexID / 6, id = gl_VertexID % 6, part = gl_InstanceID;
  vec2 uv = vec2(id == 1 || id == 4 || id == 5 ? 1.0 : 0.0, id == 2 || id == 3 || id == 5 ? 1.0 : 0.0);
  vec3 q = vec3(uv * 2.0 - 1.0, side % 2 == 0 ? -1.0 : 1.0), n = vec3(0.0, 0.0, q.z), p = vec3(0.0);
  if (side >= 4) { q = q.xzy; n = n.xzy; }
  else if (side >= 2) { q = q.zyx; n = n.zyx; }
  float half_ = 0.5 * uCover.y;
  bool there = true;
  vDeep = 9.0; vSort = 2; vLedge = vec2(0.0);
  if (uCover.z < 0.5) {
    int row = side + int(uv.y);
    vec2 wall = LINING[row], along = LINING[min(row + 1, 6)] - LINING[max(row - 1, 0)];
    vec3 out_ = normalize(vec3(0.0, along.x, -along.y)); // away from the rock, to the train
    vec2 ring = wall + 0.42 * out_.zy; ring.x = max(ring.x, 10.22);
    if (part < 18) { // blasted rock, never quite even
      float x = mix(-half_, half_, (float(part) + uv.x) / 18.0);
      wall += out_.zy * 0.75 * (rough(vec2(x / 3.4, float(row) * 0.83)) - 0.05) * smoothstep(0.5, 3.5, half_ - abs(x)); // but true where it meets the concrete
      p = vec3(x, wall.y, max(wall.x, 10.22)); n = out_; vSort = 0;
    } else if (part < 38) { // the spur it goes through, coming down to the line at either end
      float way = part < 28 ? -1.0 : 1.0, t = (float((part - 18) % 10) + uv.x) / 10.0, x = way * (half_ + mix(0.45, ${SHELTER_APRON}.0, t));
      // Keep the join flush at the portal and the toe buried. Different
      // beds of rock break away on the two approaches.
      float slope = 0.86 + 0.88 * fract(uCover.w * 7.0 + way * 0.23);
      float brow = crest(x, t, slope);
      // Bend the snow between the same rock vertices. The neighbouring
      // heights give both strips the same tangent at their shared edge.
      vLedge.x = uv.x;
      if (uSnow > 0.0 && t > 0.0 && t < 1.0) {
        float dx = way * (${SHELTER_APRON}.0 - 0.45) / 10.0;
        vLedge.y = brow - 0.5 * (crest(x - dx, t - 0.1, slope) + crest(x + dx, t + 0.1, slope));
      }
      float up = min(float(row) / 5.0, 1.0);
      p = vec3(x, mix(3.7, brow + 0.5, up), 0.0); // half a metre over, for the broken edge
      p.z = row == 6 ? 15.7 : min(13.55 + 0.11 * (p.y - 3.9) + 0.9 * rough(vec2(x / 2.1, p.y / 2.3 + 9.0)), 15.5);
      n = normalize(vec3(way * 0.45, 0.35, -1.0)); vDeep = brow - p.y; vSort = 1;
    } else if (part < 44) { // a concrete portal: its band, the face one comes to, and its step down to the rock
      float way = part < 41 ? -1.0 : 1.0; int face = (part - 38) % 3;
      if (face == 0) { p = vec3(way * (half_ + mix(-0.9, 0.5, uv.x)), ring.yx); n = out_; }
      else if (face == 1) { p = vec3(way * (half_ + 0.5), mix(ring, HEADWALL[row], uv.x).yx); n = vec3(way, 0.0, 0.0); }
      else { p = vec3(way * (half_ - 0.9), mix(ring, wall - 0.35 * out_.zy, uv.x).yx); p.z = max(p.z, 10.22); n = vec3(-way, 0.0, 0.0); }
    } else { // lamps, standing clear of the roughest of the lining
      p = vec3(float(part - 45) * 0.30 * uCover.y, 11.35, 13.15) + q * vec3(0.34, 0.085, 0.35); vSort = 3;
    }
  } else {
    float bays = clamp(floor(uCover.y / 10.5 + 0.5), 3.0, 4.0);
    if (part < 15 || (part >= 25 && part < 30)) { // posts, their haunches, and the ribs overhead from them
      int k = part % 5;
      there = float(k) <= bays;
      bool last = k == 0 || float(k) == bays;
      float wide = last ? 0.66 : 0.43, x = mix(-half_ + 0.66, half_ - 0.66, float(k) / bays);
      if (part < 5) p = vec3(x + q.x * (wide + 0.05 * (1.0 - q.y)), mix(3.9, 10.75, 0.5 + 0.5 * q.y), 13.2 + 0.45 * q.z);
      else if (part < 10 || part >= 25) {
        // Both curved undersides are visible from below as a post passes.
        // Instances 5..9 draw the front and left, 25..29 just the right.
        if (part >= 25 && side < 3) there = false;
        float turn = float(side % 3 + int(uv.y)) * 0.5236, way = part < 10 ? -1.0 : 1.0;
        vec2 bend = vec2(1.0 - cos(turn), sin(turn));
        if (side < 3) way = uv.x * 2.0 - 1.0;
        bool outer = last && way * x > 0.0; // the ends stand flush with the beam
        p = vec3(x + way * (wide + (outer ? 0.0 : 1.25 * bend.x)), 10.75 + 1.81 * bend.y, side < 3 ? 12.75 : mix(12.75, 13.65, uv.x));
        n = side < 3 ? vec3(0.0, 0.0, -1.0) : outer ? vec3(way, 0.0, 0.0) : vec3(way * cos(turn), -sin(turn), 0.0);
      } else p = vec3(x + q.x * wide * 0.8, 12.70 + 0.16 * q.y, 11.45 + 1.22 * q.z);
    } else if (part == 15) p = vec3(q.x * half_, 12.95 + 0.40 * q.y, 13.2 + 0.56 * q.z); // the beam
    else if (part == 16) p = vec3(q.x * (half_ + 0.25), 13.55 + 0.72 * q.y, 12.2 + 1.96 * q.z); // the roof
    else if (part == 17) p = vec3(q.x * half_, mix(3.9, 6.90, 0.5 + 0.5 * q.y), 13.2 + 0.28 * q.z);
    else if (part == 18) p = vec3(q.x * half_, 6.98 + 0.08 * q.y, 13.2 + 0.38 * q.z); // the parapet and its coping
    else if (part < 23) { // running out into the bank beyond either end
      float way = part < 21 ? -1.0 : 1.0, t = 0.5 + 0.5 * q.x, top = mix(6.90, 4.2, t * t * 0.6 + 0.4 * t);
      p = vec3(way * (half_ + ${SHELTER_APRON}.0 * t), 0.0, 13.2);
      if (part % 2 == 1) { p.y = mix(3.9, top, 0.5 + 0.5 * q.y); p.z += 0.28 * q.z; }
      else { p.y = top + 0.08 + 0.08 * q.y; p.z += 0.38 * q.z; }
      n.x *= way;
    } else if (part == 23) p = vec3(q.x * half_, 12.44 + 0.035 * q.y, 12.70 + 0.035 * q.z); // a conduit along the beam
    else there = false;
  }
  vAt = p; vN = n;
  gl_Position = there ? place(uCover.x + p.x, p.y, p.z) : vec4(2.0, 2.0, 2.0, 1.0);
}`,
  frag: `${HEAD}
uniform vec4 uCover; uniform vec3 uMood; uniform sampler2D uRock, uNoise;
uniform float uSpill;
in vec2 vLedge;
in vec3 vAt, vN; in float vDeep; flat in int vSort; out vec4 o;
const vec3 WARM = vec3(1.0, 0.77, 0.50);
void main() {
  float x = vAt.x, y = vAt.y, d = vAt.z, inside = 0.5 * uCover.y - abs(x);
  bool gallery = uCover.z > 0.5;
  vec3 sky = uAmb + uSun * 0.34, snow = vec3(0.79, 0.85, 0.95) * (uAmb + uSun * 0.46), n = normalize(vN), c;
  // How far round the wall, so that nothing painted on it stretches under the crown.
  vec2 at = vec2(x + 61.0 * uCover.w, y + 0.8 * (14.0 - d));
  if (abs(n.x) > 0.7) at.x += d;
  vec3 swell = texture(uNoise, at / vec2(110.0, 90.0)).xyz;
  float streak = texture(uNoise, vec2(at.x / 45.0, at.y / 700.0 + 0.37)).x; // where water has run down it

  float grain = 0.0;
  if (vSort == 0) {
    // Lay the seams across the wall so the train follows the grain.
    // Break up the longer fractures with a second, finer cut of stone.
    vec2 chip = at + 0.22 * swell.xy;
    vec3 rock = texture(uRock, mat2(0.91, -0.42, 0.42, 0.91) * chip / 8.1).rgb;
    vec3 grit = texture(uRock, mat2(0.89, 0.46, -0.46, 0.89) * at / 2.8).rgb;
    c = (vec3(0.13, 0.13, 0.12) + 0.65 * rock) * (0.73 + 0.72 * grit);
    n = normalize(n - 0.30 * vec3(swell.y, swell.z, 0.0));
  } else if (vSort == 1) {
    // Skew the strata so a repeated slab never sits beside its twin.
    vec2 strata = vec2(at.x, at.y + 0.32 * at.x) + 0.32 * swell.xy;
    vec3 big = texture(uRock, strata / 8.7).rgb;
    float small = dot(texture(uRock, mat2(0.83, 0.56, -0.56, 0.83) * at / 2.7 + 0.31).rgb, vec3(0.35, 0.45, 0.20));
    c = mix(big, vec3(dot(big, vec3(0.35, 0.45, 0.20))), 0.35) * (0.62 + 1.05 * small);
    grain = small - 0.38;
    n = normalize(n - 0.42 * vec3(swell.y, swell.z, 0.0));
  } else {
    // Cast against boards: each a shade of its own, with a fine line where two met.
    float board = (abs(n.y) > 0.7 ? d : y) / 0.21, px = fwidth(board), f = fract(board);
    float line = (1.0 - smoothstep(0.0, 0.10 + px, min(f, 1.0 - f))) * clamp(1.0 - 1.6 * px, 0.0, 1.0);
    c = vec3(0.56, 0.55, 0.52) * (0.95 + 0.07 * fract(sin(floor(board) * 12.99) * 437.6) + 0.15 * swell.x - 0.10 * line + 0.23 * texture(uNoise, at / 4.0).x);
  }
  // Snow rounds off the broken edge. Its outline follows the ledge,
  // independent of the streaks in the stone below.
  float lip = 0.0, drift = 0.0;
  if (vSort == 1) {
    float broken = clamp(1.1 * swell.x + 1.5 * grain - 0.05, -0.45, 0.45);
    float curve = vLedge.x * (1.0 - vLedge.x) * vLedge.y;
    float slope = abs(dFdx(y + vDeep + curve)) / max(abs(dFdx(x)), 0.0001);
    float chips = texture(uNoise, vec2(at.x, y) / vec2(31.0, 24.0)).x;
    float bank = 0.36 * swell.x + 0.25 * chips;
    drift = 0.06 + 0.23 / (1.0 + slope * slope) + bank;
    // Stay within the half metre of spare mesh above the rock.
    lip = vDeep - mix(broken, max(-0.45, 0.15 * chips - bank - 0.03 - curve), uSnow);
    if (lip < 0.0) discard;
  }
  c *= 1.0 - (vSort == 1 ? 0.30 : 0.17) * smoothstep(-0.08, 0.40, streak + 0.35 * swell.x);

  // The light of the carriage's own windows. It goes along with the train, so it
  // rests on the wall while the rock slips by under it.
  float beside = x + uCover.x, level = (y - 8.9) / 3.4;
  vec3 cabin = WARM * uSpill * (0.24 * uMood.x + 0.29 * uMood.y + 0.40 * uMood.z) * exp(-level * level - 0.012 * beside * beside) * max(-n.z, 0.0);

  vec3 light, glow = vec3(0.0);
  if (vSort == 1) { // out in the weather
    float lit = smoothstep(-0.15, 1.0, dot(vec3(n.xy, -n.z), uDir));
    float turf = 1.0 - smoothstep(0.10, 0.60, vDeep - 0.25 + 1.0 * swell.x + 1.6 * grain);
    c = mix(c * vec3(0.80, 0.77, 0.72), vec3(0.27, 0.30, 0.15) * (0.9 + 0.8 * swell.x + 2.2 * grain), turf * (1.0 - uSnow));
    float cover = uSnow * smoothstep(0.0, 0.05, drift);
    float lies = cover * (1.0 - smoothstep(drift - 0.025, drift + 0.035, lip));
    float edge = smoothstep(0.0, max(0.05, drift), lip);
    light = uAmb + uSun * (0.12 + 0.62 * lit);
    c *= 1.0 - 0.24 * cover * (1.0 - smoothstep(drift, drift + 0.12, lip));
    c = mix(c * light + c * cabin * 0.4, snow * (1.12 - 0.29 * edge + 0.10 * swell.x), lies);
  } else if (!gallery) {
    float in_ = max(inside, 0.0), end = sign(x);
    // Daylight reaches in from either end along the wall and picks out its relief.
    float graze = 0.38 + 0.95 * max(dot(n, vec3(end * 0.77, 0.10, -0.63)), 0.0);
    light = sky * (0.92 * exp(-in_ / 2.6) + 0.10 * exp(-in_ / 9.0)) * graze;
    if (inside < -0.45) light = sky * 0.80; // the face of the portal
    light += vec3(0.225, 0.215, 0.21); // what is thrown back and forth in there: dark, never black
    for (int i = -1; i <= 1; i++) {
      vec3 to = vec3(float(i) * 0.30 * uCover.y - x, 11.35 - y, 12.60 - d);
      float r = dot(to, to), fall = 1.0 / (1.0 + 0.20 * r);
      glow += WARM * fall * sqrt(fall) * (0.22 + 0.78 * max(dot(n, to) * inversesqrt(r + 0.02), 0.0));
    }
    light += 0.82 * glow * smoothstep(-0.4, 1.5, inside) + cabin;
    light *= mix(0.62, 1.0, smoothstep(5.2, 8.0, y)) * mix(1.0, 0.80, smoothstep(12.2, 13.4, y));
    if (vSort == 0) {
      // Two cables along the wall, hung a little slack from their brackets.
      float hang = fract(x / 2.6) - 0.5, sag = 0.10 * (0.25 - hang * hang) * 4.0, wire = 1.0, hung = 9.4 + (y - 9.4) * 13.4 / d, px = fwidth(hung) + 0.004; // they hang clear of the bumps
      for (int i = 0; i < 2; i++) {
        float off = hung - (10.62 - 0.27 * float(i)) + sag * (1.0 - 0.3 * float(i));
        wire *= 1.0 - 0.30 * (1.0 - smoothstep(0.02, 0.13, abs(off + 0.09))); // its shadow
        float on = 1.0 - smoothstep(0.034 - 0.5 * px, 0.034 + px, abs(off));
        c = mix(c, vec3(0.13) + 0.20 * smoothstep(-0.02, 0.03, off), on);
        wire = mix(wire, 1.0, on);
      }
      c *= wire;
    }
    c *= light;
    if (vSort == 3) c = n.z < -0.5 && abs(y - 11.35) < 0.062 ? vec3(0.98, 0.83, 0.60) : vec3(0.10);
  } else {
    // The day comes in under the beam: bright on what is turned to it, less and less towards us.
    float open = smoothstep(12.3, 13.7, d), clear = 1.0 - smoothstep(-2.0, 0.6, inside);
    float side = 0.46 + 0.52 * open, face = 0.47 + 0.08 * (1.0 - smoothstep(7.0, 12.6, y));
    float under = 0.44 + 0.36 * smoothstep(10.8, 13.4, d);
    float k = abs(n.x) * side + max(-n.z, 0.0) * face + max(-n.y, 0.0) * under + max(n.y, 0.0) * (0.60 + 0.34 * open);
    k /= abs(n.x) + abs(n.y) + abs(n.z);
    light = sky * mix(k, max(k, 0.74), clear) + vec3(0.03);
    // Darker in the corner under the roof, and at the foot of the wall.
    light *= mix(1.0, 0.80, smoothstep(11.6, 12.9, y) * max(-n.z, 0.0)) * mix(0.80, 1.0, smoothstep(5.6, 6.8, y));
    if (y > 12.40 && y < 12.48 && d < 12.74) c *= 0.45;
    c *= light + 1.15 * cabin;
    c = mix(c, snow * (0.86 + 0.2 * swell.x), uSnow * smoothstep(0.5, 0.9, n.y) * smoothstep(13.02, 13.22, d + 0.5 * swell.x)); // blown in on the coping
  }
  o = vec4(c, 1.0);
}`,
};
