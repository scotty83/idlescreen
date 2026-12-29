// Exercise the actual GLSL. Set CHROME_BIN to run on a nonstandard installation.
// This needs neither a running site nor a browser automation dependency.
import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SKY, LAND } from '../site/js/train/shaders.js';
import { buildNoise, SIZE } from '../site/js/train/noise.js';

const chrome = process.env.CHROME_BIN || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(existsSync);

// Runs in an isolated page. Read just cloud opacity, first on the sky and
// then on two planes behind the bank, using the terrain's camera and weather.
function compare(sky, land, size, noise) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const gl = canvas.getContext('webgl2');
  if (!gl) throw Error('WebGL 2 unavailable');
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  const pixels = Uint8Array.from(atob(noise), c => c.charCodeAt(0));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, size, size, 0, gl.RGBA, gl.FLOAT, new Float32Array(pixels.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

  function program(vert, frag) {
    const p = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    return p;
  }

  const background = program(sky.vert, sky.frag.replace(/o = [^;]+;\s*}$/, 'o = vec4(bank); }'));
  const terrain = program(land.vert.split('void main()')[0] + `
    uniform float depth;
    void main() {
      vec2 uv = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
      vP = vec4(uv.x * depth, depth, uv.y * depth, 0.0);
      gl_Position = place(vP.x, vP.z, vP.y);
    }`, land.frag.split('void main()')[0] + `
    void main() { o = vec4(weather(vP.x, vP.y, vP.z).x); }`);

  function render(p, mirror, tip, depth) {
    gl.useProgram(p);
    const loc = name => gl.getUniformLocation(p, name);
    gl.uniform3f(loc('uProj'), 1.89, 3.78, 0.01);
    gl.uniform2f(loc('uTip'), tip / 2, -tip * 2);
    gl.uniform1f(loc('uMirror'), mirror);
    gl.uniform1f(loc('uEye'), 21.3);
    gl.uniform1f(loc('uMist'), 0.173);
    gl.uniform2f(loc('uClouds'), 1, 0.14);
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
      let worst = 0, cloudy = 0;
      for (let i = 0; i < a.length; i += 4) {
        worst = Math.max(worst, Math.abs(a[i] - b[i]));
        if (a[i] > 10) cloudy++;
      }
      results.push({ mirror, tip, depth, worst, cloudy });
    }
  }
  return results;
}

it.skipIf(!chrome)('aligns sky and mountain clouds in the window and its reflection as the carriage tilts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'train-clouds-'));
  try {
    const file = join(dir, 'check.html');
    const args = JSON.stringify([SKY, LAND, SIZE, Buffer.from(buildNoise().buffer).toString('base64')]);
    writeFileSync(file, `<!doctype html><body><script>
      try { document.body.textContent = JSON.stringify((${compare})(...${args})); }
      catch (e) { document.body.textContent = e.message; }
    </script>`);
    const html = execFileSync(chrome, [
      '--headless', '--no-first-run', '--disable-background-networking', '--use-angle=swiftshader',
      '--user-data-dir=' + dir, '--dump-dom', pathToFileURL(file).href,
    ], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
    const body = html.match(/<body>([\s\S]*?)<\/body>/)?.[1];
    if (!body?.startsWith('[')) throw Error(body || 'No WebGL result from Chrome');
    const results = JSON.parse(body);
    expect(results).toHaveLength(8);
    for (const sample of results) {
      expect(sample.cloudy, JSON.stringify(sample)).toBeGreaterThan(1000);
      expect(sample.worst, JSON.stringify(sample)).toBeLessThanOrEqual(2);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}, 20000);
