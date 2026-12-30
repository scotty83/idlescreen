// Exercise the actual GLSL. Set CHROME_BIN to run on a nonstandard installation.
// This needs neither a running site nor a browser automation dependency.
import { beforeAll, describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as shaders from '../site/js/train/shaders.js';
import { buildNoise, SIZE } from '../site/js/train/noise.js';

const chrome = process.env.CHROME_BIN || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(existsSync);

// Runs in an isolated page. Read cloud and rain opacity, first on the sky and
// then on two planes behind the bank, using the terrain's camera and weather.
function compare(seasons, size, noise) {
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

  function render(p, mirror, tip, depth) {
    gl.useProgram(p);
    const loc = name => gl.getUniformLocation(p, name);
    gl.uniform3f(loc('uProj'), 1.89, 3.78, 0.01);
    const yaw = tip > 0 ? 0.007 : 0;
    gl.uniform4f(loc('uTip'), tip / 2, -tip * 2, Math.sin(yaw), Math.cos(yaw));
    gl.uniform1f(loc('uMirror'), mirror);
    gl.uniform1f(loc('uEye'), 21.3);
    gl.uniform1f(loc('uMist'), 0.173);
    gl.uniform2f(loc('uClouds'), 1, 0.14);
    gl.uniform2f(loc('uShower'), 1, 0.19);
    if (depth) gl.uniform1f(loc('depth'), depth);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Cloud rendering failed');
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
  return { results, ripples, plume, splash, positions: Array.from(positions), tips: Array.from(tips) };
}

function measure() {
  const dir = mkdtempSync(join(tmpdir(), 'train-webgl-'));
  try {
    const file = join(dir, 'check.html');
    const seasons = [false, true].map(winter => Object.fromEntries(Object.entries(shaders)
      .filter(([name, s]) => s.vert && (winter || name !== 'FLAKES'))
      .map(([name, s]) => [name, { vert: shaders.inSeason(s.vert, winter), frag: shaders.inSeason(s.frag, winter) }])));
    const args = JSON.stringify([seasons, SIZE, Buffer.from(buildNoise().buffer).toString('base64')]);
    writeFileSync(file, `<!doctype html><body><script>
      try { document.body.textContent = JSON.stringify((${compare})(...${args})); }
      catch (e) { document.body.textContent = e.message; }
    </script>`);
    const html = execFileSync(chrome, [
      '--headless', '--no-first-run', '--disable-background-networking', '--use-angle=swiftshader',
      '--user-data-dir=' + dir, '--dump-dom', pathToFileURL(file).href,
    ], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
    const body = html.match(/<body>([\s\S]*?)<\/body>/)?.[1];
    if (!body?.startsWith('{')) throw Error(body || 'No WebGL result from Chrome');
    return JSON.parse(body);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

describe.skipIf(!chrome)('train shaders', () => {
  let capture;
  beforeAll(() => { capture = measure(); }, 20000);

  it('aligns clouds and rain in the window and its reflection as the carriage tilts', () => {
    expect(capture.results).toHaveLength(8);
    for (const sample of capture.results) {
      expect(sample.cloudy, JSON.stringify(sample)).toBeGreaterThan(1000);
      expect(sample.rainy, JSON.stringify(sample)).toBeGreaterThan(1000);
      expect(sample.cloudError, JSON.stringify(sample)).toBeLessThanOrEqual(2);
      // Fine streaks amplify texture interpolation differences across GPUs.
      expect(sample.rainError, JSON.stringify(sample)).toBeLessThanOrEqual(4);
    }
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
