// Exercise the actual GLSL. Set CHROME_BIN to run on a nonstandard installation.
// This needs neither a running site nor a browser automation dependency.
import { beforeAll, describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as shaders from '../site/js/train/shaders.js';
import { buildNoise, mips, SIZE } from '../site/js/train/noise.js';
import { arm, armMiddle, cloudBank, landHeight, OCTAVES, ARM, spruceTerrain, GRID_PERIOD, gridSpacing, HALF_FOV } from '../site/js/train/scenery.js';

const chrome = process.env.CHROME_BIN || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(existsSync);

// SwiftShader compiles both seasons and renders the probes on the CPU,
// sharing the hosted runner with the other site test workers.
const chromeTimeout = process.env.CI ? 60000 : 15000;

// Runs in an isolated page. Read cloud and rain opacity, first on the sky and
// then on two planes behind the bank, using the terrain's camera and weather.
function compare(seasons, size, noise, inlets, passes, levels) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const gl = canvas.getContext('webgl2');
  if (!gl) throw Error('WebGL 2 unavailable');
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  const pixels = Uint8Array.from(atob(noise), c => c.charCodeAt(0));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, size, size, 0, gl.RGBA, gl.FLOAT, new Float32Array(pixels.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

  function program(vert, frag, capture) {
    const p = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    if (capture) gl.transformFeedbackVaryings(p, [capture], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    return p;
  }

  // Link the unmodified production programs too. The projections below
  // replace part of the terrain shader to isolate cloud and rain opacity.
  for (const season of seasons) for (const [name, { vert, frag }] of Object.entries(season)) {
    const p = program(vert, frag);
    if (gl.getUniformLocation(p, 'uSnow') !== null) throw Error(name + ' still needs uSnow');
    gl.deleteProgram(p);
  }
  const { SKY: sky, LAND: land } = seasons[0], { TREES: trees } = seasons[1];
  const background = program(sky.vert, sky.frag.replace(/o = [^;]+;\s*}$/, 'o = vec4(bank, rain, 0.0, 1.0); }'));
  const terrain = program(land.vert.split('void main()')[0] + `
    uniform float depth;
    void main() {
      vec2 uv = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
      vP = vec4(uv.x * depth, depth, uv.y * depth, 0.0);
      gl_Position = place(vP.x, vP.z, vP.y);
    }`, land.frag.split('void main()')[0] + `
    void main() { o = vec4(weather(vP.x, vP.y, vP.z).xz, 0.0, 1.0); }`);

  function render(p, mirror, tip, depth, ceiling = 0.14) {
    gl.useProgram(p);
    const loc = name => gl.getUniformLocation(p, name);
    gl.uniform3f(loc('uProj'), 1.89, 3.78, 0.01);
    const yaw = tip > 0 ? 0.007 : 0;
    gl.uniform4f(loc('uTip'), tip / 2, -tip * 2, Math.sin(yaw), Math.cos(yaw));
    gl.uniform1f(loc('uMirror'), mirror);
    gl.uniform1f(loc('uEye'), 21.3);
    gl.uniform1f(loc('uMist'), 0.173);
    gl.uniform2f(loc('uClouds'), 1, ceiling);
    gl.uniform2f(loc('uShower'), 1, 0.19);
    if (depth) gl.uniform1f(loc('depth'), depth);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Weather rendering failed');
    return out;
  }

  const results = [];
  for (const mirror of [0, 1]) for (const tip of [-0.013, 0.009]) {
    const a = render(background, mirror, tip);
    for (const depth of [2500, 5900]) {
      const b = render(terrain, mirror, tip, depth);
      let cloudError = 0, rainError = 0, cloudy = 0, rainy = 0;
      for (let i = 0; i < a.length; i += 4) {
        cloudError = Math.max(cloudError, Math.abs(a[i] - b[i]));
        rainError = Math.max(rainError, Math.abs(a[i + 1] - b[i + 1]));
        if (a[i] > 10) cloudy++;
        if (a[i + 1] > 10) rainy++;
      }
      results.push({ mirror, tip, depth, cloudError, rainError, cloudy, rainy });
    }
  }
  // A high bank can hide the ridge. Check the same edge on both programs.
  const high = render(background, 0, 0, null, 1);
  const ridge = render(terrain, 0, 0, 2500, 1);
  if (high.some((v, i) => i % 4 === 0 && Math.abs(v - ridge[i]) > 2)) throw Error('Summit cloud misaligned');
  const hidden = high.filter((v, i) => i % 4 === 0 && v > 210 && ridge[i] > 210).length;
  const bank = [];
  for (let y = 150; y < 256; y += 8) for (let x = 0; x < 512; x += 16) {
    bank.push([(2 * (x + 0.5) / 512 - 1) / 1.89, (2 * (y + 0.5) / 256 - 1 + 0.01) / 3.78,
      high[4 * (y * 512 + x)] / 255]);
  }

  // Look straight down onto an inlet. Only winter should alter the sides
  // and the water nearest the train must be identical in both seasons.
  const water = seasons.map(({ WATER }) => {
    const p = program(`#version 300 es
      out vec3 vP;
      void main() {
        vec2 uv = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
        vP = vec3(uv.x * 384.0, 500.0 + 300.0 * uv.y, 0.0);
        gl_Position = vec4(uv, 0.0, 1.0);
      }`, WATER.frag);
    gl.useProgram(p);
    gl.uniform3f(gl.getUniformLocation(p, 'uAmb'), 1, 1, 1);
    return p;
  });
  const ice = inlets.map(({ x, wide, long, turn, octaves, samples }) => {
    const [summer, winter] = water.map(p => {
      gl.useProgram(p);
      gl.uniform1f(gl.getUniformLocation(p, 'uCell'), x % 2000);
      gl.uniform4f(gl.getUniformLocation(p, 'uArm[3]'), 0, wide, long, turn);
      gl.uniform4fv(gl.getUniformLocation(p, 'uOct[0]'), octaves);
      return render(p, 0, 0);
    });
    const difference = i => Math.abs(summer[4 * i] - winter[4 * i]);
    let channel = 0;
    // Narrow inlets leave 380 m clear. Wider ones also protect harbours,
    // including the sjark berth at 442 m in inlet 34.
    const clearRows = wide < 180 ? 77 : 128;
    for (let i = 0; i < canvas.width * clearRows; i++) if (difference(i) > 4) channel++;
    return { channel, rows: samples.map(row => row.map(difference)) };
  });

  const { SHUTTER } = seasons[0];
  const glass = program(SHUTTER.vert, SHUTTER.frag);
  gl.useProgram(glass);
  gl.uniform4f(gl.getUniformLocation(glass, 'uSmear'), 0, 0, 1 / canvas.width, 20);
  function pane(time, rain) {
    gl.uniform4f(gl.getUniformLocation(glass, 'uPane'), 0, 0, 0, time);
    gl.uniform1f(gl.getUniformLocation(glass, 'uRain'), rain);
    return render(glass, 0, 0);
  }
  const wet = pane(0, 1);
  const changes = other => wet.filter((v, i) => i % 4 === 0 && Math.abs(v - other[i]) > 2).length;
  const drops = [changes(pane(0, 0)), changes(pane(0.002, 1)), changes(pane(1, 1))];
  // Draw only the water patch. The whale and spray have gone by ten
  // seconds, but the wake should still be visible before fading away.
  const blow = seasons[0].BLOW;
  const wake = program(blow.vert, blow.frag);
  gl.useProgram(wake);
  const at = name => gl.getUniformLocation(wake, name);
  gl.uniform3f(at('uProj'), 1.89, 3.78, 0.01);
  gl.uniform4f(at('uTip'), 0, 0, 0, 1);
  gl.uniform1f(at('uEye'), 21.3);
  gl.uniform2f(at('uHeading'), 0.8, 0.6);
  gl.clearColor(0, 0, 0, 0);
  function patch(t, first, mirror, instances = 1) {
    gl.uniform1f(at('uMirror'), mirror);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform3f(at('uDive'), 0, 310, t);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, first, 4, instances);
    const out = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Wake rendering failed');
    return out.filter((v, i) => i % 4 === 3 && v > 0).length;
  }
  const ripples = [0, 10, 15].map(t => patch(t, 0, 0));
  const plume = [0, 1].map(mirror => patch(2, 4, mirror));
  const splash = [0, 1].map(mirror => [7.2, 8.1, 9.2].map(t => patch(t, 8, mirror, 64)));

  // Use the same noise mip chain and filtering as the train renderer.
  levels(new Float32Array(pixels.buffer), size).forEach((data, i) =>
    gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA16F, size >> i, size >> i, 0, gl.RGBA, gl.FLOAT, data));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);

  // Rock the camera a quarter pixel at the lighthouse. With a uniform
  // reflection, broad horizontal flashes can only come from the water.
  const { WATER } = seasons[1];
  const inlet = program(WATER.vert, WATER.frag);
  gl.useProgram(inlet);
  const waterAt = name => gl.getUniformLocation(inlet, name);
  gl.uniform3f(waterAt('uWater'), 0.22, 0.35, 0.45);
  gl.uniform3f(waterAt('uHaze'), 0.8, 0.85, 0.9);
  gl.uniform4f(waterAt('uArm[3]'), 0, 405, 6000, 0);
  gl.uniform1f(waterAt('uCell'), 1000);
  gl.uniform1f(waterAt('uGust'), 333300 / 6400 % 1);
  gl.uniform1f(waterAt('uEye'), 31);
  gl.uniform4f(waterAt('uTip'), 0, 0, 0, 1);
  gl.uniform2f(waterAt('uPixel'), 1 / 1508, 1 / 674);
  gl.uniform1i(waterAt('uSeen'), 1);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([210, 220, 230, 255]));
  gl.activeTexture(gl.TEXTURE0);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 100, 0, 1, 100, 0, -1, 9400, 0, 1, 9400, 0]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  function lanes(shift) {
    // A 512 x 256 crop of the full view, spanning the water off the island.
    gl.viewport(-350, -81, 1508, 674);
    gl.uniform3f(waterAt('uProj'), 1.89, 4.23, shift / 337);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const data = new Uint8Array(512 * 256 * 4);
    gl.readPixels(0, 0, 512, 256, gl.RGBA, gl.UNSIGNED_BYTE, data);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Water capture failed');
    return Array.from({ length: 256 }, (_, y) => {
      let green = 0;
      for (let x = 36; x < 228; x++) green += data[(512 * y + x) * 4 + 1];
      return green / 192;
    });
  }
  const still = lanes(0), moved = lanes(0.25);
  const shimmer = Math.max(...still.slice(172, 235).map((v, i) => Math.abs(v - moved[172 + i])));
  const nearLanes = still.slice(10, 65);
  const contrast = Math.max(...nearLanes) - Math.min(...nearLanes);
  gl.disableVertexAttribArray(0);
  gl.viewport(0, 0, canvas.width, canvas.height);

  // Read one flexible tip before camera projection so carriage sway cannot
  // mask a bouncing tree. Sweep a complete gust with the camera fixed.
  const tree = program(trees.vert, trees.frag, 'vP');
  gl.useProgram(tree);
  gl.vertexAttrib3f(0, 0.12, 0.45, 0);
  gl.vertexAttrib4f(3, 1, 1, 1, 0.40);
  gl.vertexAttrib4f(4, 0, 0, 48, 15);
  gl.vertexAttrib4f(5, 1, 0, 1, 0.65);
  const breeze = gl.getUniformLocation(tree, 'uBreeze');
  const samples = 36, positions = new Float32Array(3 * samples);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buf);
  gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, positions.byteLength, gl.STREAM_READ);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf);
  gl.enable(gl.RASTERIZER_DISCARD);
  gl.beginTransformFeedback(gl.POINTS);
  for (let i = 0; i < samples; i++) {
    gl.uniform2f(breeze, i / samples, i / 23);
    gl.drawArrays(gl.POINTS, 0, 1);
  }
  gl.endTransformFeedback();
  gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, positions);
  if (gl.getError() !== gl.NO_ERROR) throw Error('Spruce capture failed');
  // Follow the same three grass tips as the 20 m scenery origin advances.
  // A platform clips the strip at a fixed, off-grid position on the right.
  const grass = seasons[0].STRIPS;
  const strip = program(grass.vert, grass.frag, 'vM');
  gl.useProgram(strip);
  gl.beginTransformFeedback(gl.POINTS);
  for (const base of [0, 20]) {
    gl.vertexAttrib4f(1, -60, 37.84 - base, 24.2, 3.9);
    gl.vertexAttrib4f(2, 1.1, 0, 1 / 9, (base - 60) / 1600 + 0.15);
    gl.drawArrays(gl.POINTS, 2 * ((60 - base) / 2.5) + 1, 5);
  }
  gl.endTransformFeedback();
  const tips = new Float32Array(30);
  gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, tips);
  if (gl.getError() !== gl.NO_ERROR) throw Error('Grass capture failed');
  // Each spire's vP contains depth, height and local offsets, never the
  // train's position. Follow the same columns as the grid slides past.
  const spires = seasons[1].SPIRES;
  const hill = program(spires.vert, spires.frag, 'vP');
  gl.useProgram(hill);
  const loc = name => gl.getUniformLocation(hill, name);
  gl.uniform3f(loc('uProj'), 1.89, 3.78, 0.01);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const forest = passes.map(pass => pass.map(({ along, base, roots, banks, highs, octaves, grid }) => {
    gl.uniform1f(loc('uAlong'), along);
    gl.uniform1f(loc('uGridBase'), base);
    gl.uniform2fv(loc('uRoots[0]'), roots);
    gl.uniform4fv(loc('uBanks[0]'), banks);
    gl.uniform2fv(loc('uTops[0]'), highs);
    gl.uniform4fv(loc('uOct[0]'), octaves);
    const stands = new Float32Array(grid.length * 4);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(grid.flat()), gl.STREAM_DRAW);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, stands.byteLength, gl.STREAM_READ);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, grid.length);
    gl.endTransformFeedback();
    gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, stands);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Hillside spruce capture failed');
    return Array.from(stands);
  }));
  const [streets] = forest.pop();
  return { shimmer, contrast, forest, streets, results, hidden, bank, ice, drops, ripples, plume, splash, positions: Array.from(positions), tips: Array.from(tips) };
}

function measure() {
  const dir = mkdtempSync(join(tmpdir(), 'train-webgl-'));
  try {
    const file = join(dir, 'check.html');
    const seasons = [false, true].map(winter => Object.fromEntries(Object.entries(shaders)
      .filter(([name, s]) => s.vert && (winter || name !== 'FLAKES'))
      .map(([name, s]) => [name, { vert: shaders.inSeason(s.vert, winter), frag: shaders.inSeason(s.frag, winter) }])));
    // Trace both banks on real terrain. Each sample row records the last
    // wet pixel on either side and the open channel between them.
    const noise = buildNoise();
    const inlets = [2, 5, 34].map(i => {
      const a = arm(i);
      const octaves = OCTAVES.flatMap(([c, s]) => [c, s, c * a.x % 1, s * a.x % 1]);
      const samples = [220, 235, 250].map(row => {
        const d = 500 + 300 * ((row + 0.5) / 128 - 1);
        const mid = Math.floor(256 + (armMiddle(a, d) - a.x) / 1.5);
        return [-1, 0, 1].map(sign => {
          let col = mid;
          while (sign && col > 0 && col < 511 && landHeight(noise, a.x + (col + sign - 255.5) * 1.5, d) < 0) col += sign;
          return row * 512 + col;
        });
      });
      return { ...a, octaves, samples };
    });
    // The fishing village, then a fjord cell boundary and a grid wrap.
    const passes = [252850, 254000, 83 * GRID_PERIOD].map(origin => [-0.15, 0.12, 3.8].map(delta => {
      const x = origin + delta, grid = [];
      for (let d = 226; d < 2800; d *= 1.046) {
        const gap = gridSpacing(Math.max(3, 2 * d * HALF_FOV * 1.04 / 270));
        for (const offset of [-90, 0, 94, 97, 100, 103, 106]) {
          grid.push([Math.floor((origin + offset) / gap) - Math.floor(x / gap), d, gap]);
        }
      }
      const cell = Math.floor(x / ARM), base = Math.floor(x / GRID_PERIOD) * GRID_PERIOD;
      const octaves = OCTAVES.flatMap(([c, s]) => [c, s, c * x % 1, s * x % 1]);
      return { along: x - base, base: base - cell * ARM, ...spruceTerrain(cell), octaves, grid };
    }));
    // Sample both low quays and the hillside houses at the narrow inlet.
    // This strip stays below 20 m including the shader's root jitter.
    const cell = 109, x = arm(cell).x, base = Math.floor(x / GRID_PERIOD) * GRID_PERIOD;
    const grid = [];
    for (let d = 350; d <= 590; d += 5) for (let dx = 65; dx <= 99; dx += 3) {
      for (const side of [-1, 1]) grid.push([Math.floor((x + side * dx) / 3) - Math.floor(x / 3), d, 3]);
    }
    passes.push([{ along: x - base, base: base - cell * ARM, ...spruceTerrain(cell), octaves: passes[0][0].octaves, grid }]);
    const args = JSON.stringify([seasons, SIZE, Buffer.from(noise.buffer).toString('base64'), inlets, passes]);
    writeFileSync(file, `<!doctype html><body><script>
      try { document.body.textContent = JSON.stringify((${compare})(...${args}, ${mips})); }
      catch (e) { document.body.textContent = e.message; }
    </script>`);
    const html = execFileSync(chrome, [
      '--headless', '--no-first-run', '--disable-background-networking', '--use-angle=swiftshader',
      '--user-data-dir=' + dir, '--dump-dom', pathToFileURL(file).href,
    ], { encoding: 'utf8', timeout: chromeTimeout, stdio: ['ignore', 'pipe', 'pipe'] });
    const body = html.match(/<body>([\s\S]*?)<\/body>/)?.[1];
    if (!body?.startsWith('{')) throw Error(body || 'No WebGL result from Chrome');
    return JSON.parse(body);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

describe.skipIf(!chrome)('train shaders', () => {
  let capture;
  beforeAll(() => { capture = measure(); }, chromeTimeout + 5000);

  it('aligns clouds and rain in the window and its reflection as the carriage tilts', () => {
    expect(capture.hidden).toBeGreaterThan(100);
    expect(capture.results).toHaveLength(8);
    for (const sample of capture.results) {
      expect(sample.cloudy, JSON.stringify(sample)).toBeGreaterThan(1000);
      expect(sample.rainy, JSON.stringify(sample)).toBeGreaterThan(1000);
      expect(sample.cloudError, JSON.stringify(sample)).toBeLessThanOrEqual(2);
      // Fine streaks amplify texture interpolation differences across GPUs.
      expect(sample.rainError, JSON.stringify(sample)).toBeLessThanOrEqual(4);
    }
  });

  it('uses the visible summit cloud opacity for moonlight in the cabin', () => {
    const noise = buildNoise();
    for (const [x, y, opacity] of capture.bank) {
      expect(Math.abs(cloudBank(noise, 0.173, 21.3, [x, y], 1, 1) - opacity)).toBeLessThan(0.01);
    }
  });

  it('freezes patches of sheltered water clear of berths and the open channel', () => {
    for (const { channel, rows } of capture.ice) {
      expect(channel).toBe(0);
      for (const [left, middle, right] of rows) {
        expect(middle).toBeLessThan(5);
        expect(Math.min(left, right)).toBeGreaterThan(50);
      }
    }
  });

  it('keeps distant wind bands steady under sway without flattening the nearby water', () => {
    expect(capture.contrast).toBeGreaterThan(6);
    expect(capture.shimmer).toBeLessThan(1.5);
  });

  it('moves sparse summer drops continuously through the clock wrap', () => {
    const [wet, moving, wrap] = capture.drops;
    expect(wet).toBeGreaterThan(10);
    expect(wet).toBeLessThan(1500);
    expect(moving).toBeGreaterThan(10);
    expect(wrap).toBeLessThan(5);
  });

  it('draws both the plume and its reflection', () => {
    for (const count of capture.plume) expect(count).toBeGreaterThan(0);
  });

  it('throws spray and its reflection only while the flukes disturb the water', () => {
    for (const [before, impact, after] of capture.splash) {
      expect(before).toBe(0);
      expect(impact).toBeGreaterThan(0);
      expect(after).toBe(0);
    }
  });

  it('shows ripples after the whale dives and fades them to transparent', () => {
    const [before, lingering, after] = capture.ripples;
    expect(before).toBe(0);
    expect(lingering).toBeGreaterThan(0);
    expect(after).toBe(0);
  });

  it('keeps grass at a platform fixed when the landscape buffers change', () => {
    const heights = capture.tips.filter((_, i) => i % 6 === 2);
    expect(new Set(heights.slice(0, 3)).size).toBeGreaterThan(1);
    for (const i of [2, 8, 14]) expect(capture.tips[i]).toBeCloseTo(capture.tips[i + 15], 4);
  });

  it('keeps hillside spruce out of the waterfront streets on both banks', () => {
    expect(capture.streets.length).toBeGreaterThan(0);
    expect(capture.streets.every(v => v === 0)).toBe(true);
  });

  it('keeps the same hillside spruces at the same heights as the train passes', () => {
    for (const [first, ...rest] of capture.forest) {
      expect(first.some(v => v > 0)).toBe(true);
      for (const next of rest) expect(next).toEqual(first);
    }
  });

  it('keeps spruce tips level through a gust and still for most of the cycle', () => {
    const x = capture.positions.filter((_, i) => i % 3 === 0);
    const y = capture.positions.filter((_, i) => i % 3 === 1);
    const rest = Math.max(...x);
    expect(new Set(y).size).toBe(1);
    expect(y[0]).toBeCloseTo(0.45 * 15);
    expect(rest - Math.min(...x)).toBeGreaterThan(0);
    expect(rest - Math.min(...x)).toBeLessThan(0.025);
    expect(x.filter(v => v === rest).length).toBeGreaterThan(x.length / 2);
  });
});
