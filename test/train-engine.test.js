/**
 * @vitest-environment happy-dom
 *
 * The train view's life, with a stand-in GPU: which of two views draws, and
 * that every way out of one gives its context back.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SPEED } from '../site/js/train/ride.js';

let contexts;
function fakeGl(canvas) {
  const uniforms = ['uBank', 'uAwash', 'uEye', 'uTip', 'uSite', 'uRail', 'uLane', 'uPlatform', 'uLights', 'uMeteor', 'uMirror', 'uFlow', 'uVapour', 'uSpan', 'uNod[0]', 'uHoist', 'uTurn', 'uCover', 'uSheltered', 'uSpill', 'uPane', 'uRain', 'uMoon', 'uGust', 'uClouds', 'uShower', 'uSurf', 'uBreeze', 'uDive', 'uSurface'];
  const gl = { canvas, lost: false, values: {}, banks: [], vapour: [], nearDraws: [], diveDraws: [], animalDraws: [] };
  const special = {
    shaderSource: vi.fn(),
    getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext: () => { gl.lost = true; } } : null),
    getParameter: () => 'Fake GPU', getProgramParameter: (p, k) => (k === 'ACTIVE_UNIFORMS' ? uniforms.length : true),
    getActiveUniform: (p, i) => ({ name: uniforms[i] }), getUniformLocation: (p, name) => name,
    uniform1i: (name, v) => { if (name) gl.values[name] = v; },
    uniform1f: (name, v) => { if (name) gl.values[name] = v; },
    uniform2f: (name, ...v) => {
      if (name) gl.values[name] = v;
      if (name === 'uVapour') gl.vapour.push([gl.values.uMirror, ...v]);
    },
    uniform2fv: (name, v) => { if (name) gl.values[name] = Array.from(v); },
    uniform3f: (name, ...v) => { if (name) gl.values[name] = v; },
    uniform4fv: (name, v) => { if (name) gl.values[name] = Array.from(v); },
    uniform4f: (name, ...v) => { if (name) gl.values[name] = v; },
    useProgram: () => { delete gl.values.uBank; delete gl.values.uAwash; delete gl.values.uTurn; delete gl.values.uDive; delete gl.values.uSurface; },
    drawElements: () => {
      const { uAwash, uMirror, uEye, uBank } = gl.values;
      if (uAwash != null || uBank) gl.banks.push({ uAwash, uMirror, uEye, uBank });
      if (gl.values.uSurface != null) gl.animalDraws.push([gl.values.uMirror, gl.values.uSurface]);
    },
    drawArrays: (mode, first, count) => {
      if (gl.values.uDive && mode === 'TRIANGLE_STRIP') gl.diveDraws.push([gl.values.uMirror, first, count]);
      if (gl.values.uTurn?.[3] && mode === 'TRIANGLES') gl.nearDraws.push([gl.values.uTurn[3], first, count]);
    },
    drawArraysInstanced: (mode, first, count, instances) => {
      if (gl.values.uDive && mode === 'TRIANGLE_STRIP') gl.diveDraws.push([gl.values.uMirror, first, count, instances]);
    },
    isContextLost: () => gl.lost, checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
  };
  return new Proxy(gl, {
    get: (t, k) => {
      if (k in t) return t[k];
      if (k in special) return special[k];
      return /^[A-Z0-9_]+$/.test(String(k)) ? k : () => ({});
    },
  });
}

let engine, frames, drawn, thrown, lettering;
const live = () => contexts.filter((g) => !g.lost).length;
const beat = (now) => { const run = [...frames.values()]; frames.clear(); run.forEach((f) => f(now)); return run.length; };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => { queueMicrotask(r); }); await new Promise((r) => { setTimeout(r, 0); }); };
const host = () => document.body.appendChild(document.createElement('section'));

beforeEach(async () => {
  contexts = []; frames = new Map();
  window.localStorage?.clear(); // a pace saved by one test must not slow the next
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (f) => { frames.set(++id, f); return id; });
  vi.stubGlobal('cancelAnimationFrame', (i) => frames.delete(i));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  HTMLImageElement.prototype.decode = async () => {};
  drawn = []; thrown = []; lettering = [];
  HTMLCanvasElement.prototype.getContext = function (kind) {
    if (kind === '2d') {
      const c = {
        canvas: this, globalAlpha: 1, fillRect() {}, createLinearGradient: () => ({ addColorStop() {} }),
        fillText: (text) => lettering.push(text),
        drawImage: (img, sx, sy) => {
          if (this.className.includes('--cast')) thrown.push(/-pool/.test(img.src) ? `pool ${c.globalAlpha}` : 'all');
          if (img.src) drawn.push({
            night: this.className.includes('--night'), name: img.src.match(/cabin-(.+)\.webp/)[1], alpha: c.globalAlpha, sy,
          });
        },
      };
      return c;
    }
    const g = fakeGl(this); contexts.push(g); return g;
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  engine = await import('../site/js/train/engine.js');
  document.body.innerHTML = '';
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('its styles', () => {
  it('leave the rail cards alone, whose rows are .train', async () => {
    const css = readFileSync('site/css/main.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css.match(/(^|[},])\s*\.train\s*(?=[,{])/g)).toHaveLength(1);
    const { el } = await engine.createTrain(host(), { route: 'norway', readout: true });
    for (const node of [el, ...el.querySelectorAll('*')]) for (const c of node.classList) expect(c).not.toMatch(/^train(__|$)/);
  });
});

describe('the train speaker', () => {
  function setup() {
    const gear = document.body.appendChild(document.createElement('button'));
    const start = vi.fn(), close = vi.fn(async () => {}), setTargetAtTime = vi.fn();
    const load = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
    vi.stubGlobal('fetch', load);
    const opened = [];
    vi.stubGlobal('AudioContext', class {
      constructor() { opened.push(this); }
      currentTime = 0;
      close = close;
      async resume() {}
      async decodeAudioData() { return { duration: 270 / SPEED }; }
      filters = [];
      createBiquadFilter() {
        const filter = { connect() {}, frequency: {}, Q: {}, gain: { setTargetAtTime: vi.fn() } };
        this.filters.push(filter);
        return filter;
      }
      createGain() { return { connect() {}, gain: { setTargetAtTime } }; }
      createBufferSource() { return { connect() {}, start }; }
    });
    return { gear, opened, start, close, load, setTargetAtTime };
  }

  it('starts silent, joins the ride on tap, follows sway and mutes for Settings and exit', async () => {
    const { gear, opened, start, close, load, setTargetAtTime } = setup();
    const view = await engine.createTrain(host(), { route: 'norway', gear, from: 285 });
    const btn = gear.previousElementSibling;
    expect(btn.getAttribute('aria-label')).toBe('Unmute train sound');
    expect(opened).toHaveLength(0);
    expect(load).not.toHaveBeenCalled();
    btn.click();
    await flush();
    expect(start.mock.calls[0][1]).toBeCloseTo(15 / SPEED);
    expect(btn.getAttribute('aria-label')).toBe('Mute train sound');
    opened[0].currentTime = 1;
    beat(100); beat(120);
    expect(setTargetAtTime).toHaveBeenCalledTimes(2);
    gear.click();
    expect(close).toHaveBeenCalledOnce();
    expect(btn.getAttribute('aria-label')).toBe('Unmute train sound');
    btn.click();
    await flush();
    view.stop();
    expect(close).toHaveBeenCalledTimes(2);
    expect(btn.isConnected).toBe(false);
  });

  it('softens the rail sound in woods and brings up the low notes at a crossing', async () => {
    for (const [from, index] of [[3900, 0], [30875, 1]]) {
      const { gear, opened } = setup();
      const view = await engine.createTrain(host(), { route: 'norway', gear, from });
      gear.previousElementSibling.click();
      await flush();
      beat(16);
      opened[0].currentTime = 1;
      beat(32);
      const { gain } = opened[0].filters[index];
      const [target] = gain.setTargetAtTime.mock.calls[0];
      if (index === 0) expect(target).toBeLessThan(gain.value);
      else expect(target).toBeGreaterThan(gain.value);
      view.stop();
    }
  });

  it('starts with the current landscape even when reduced motion keeps the view still', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    for (const [from, treble, rumble] of [[4065, -3.2, 0], [30927, 0, 2.6], [6087, 0, 0]]) {
      const { gear, opened } = setup();
      const view = await engine.createTrain(host(), { route: 'norway', gear, from });
      const button = gear.previousElementSibling;
      for (let i = 0; i < 2; i++) {
        button.click();
        await flush();
        const [high, low] = opened[i].filters;
        expect(high.gain.value).toBeCloseTo(treble);
        expect(low.gain.value).toBeCloseTo(rumble);
        button.click();
      }
      view.stop();
    }
  });

  it('cannot start late after mute, page hide, a lost GPU or a failed download', async () => {
    const { gear, start, close, load } = setup();
    const view = await engine.createTrain(host(), { route: 'norway', gear });
    const btn = gear.previousElementSibling;
    load.mockRejectedValueOnce(new Error('offline'));
    btn.click();
    await flush();
    expect(btn.title).toMatch(/retry/);
    expect(view.el.isConnected).toBe(true);
    btn.click();
    btn.click();
    btn.click();
    window.dispatchEvent(new Event('pagehide'));
    btn.click();
    view.el.querySelector('canvas').dispatchEvent(new Event('webglcontextlost'));
    await flush();
    expect(start).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(4);
    expect(btn.isConnected).toBe(false);
  });
});

describe('a train view', () => {
  it('fades the light cast onto the tunnel wall with the cabin lamps', async () => {
    const view = await engine.createTrain(host(), { route: 'norway', from: 579, tour: 36, touch: true });
    const { values } = contexts.at(-1);
    expect(values.uSpill).toBe(1);
    beat(1000);
    for (const lamp of ['wall', 'table']) view.tap(view.el.querySelector(`[data-lamp=${lamp}]`));
    beat(1050);
    expect(values.uSpill).toBeGreaterThan(0);
    expect(values.uSpill).toBeLessThan(1);
    for (let i = 2; i <= 9; i++) beat(1000 + i * 50);
    expect(values.uSpill).toBe(0);
    const pool = view.el.querySelector('.trainwin__cabin--tunnel');
    const between = Number(pool.style.opacity);
    expect(between).toBeGreaterThan(0);
    for (let i = 10; i <= 30; i++) beat(1000 + i * 50);
    expect(Number(pool.style.opacity)).toBeGreaterThan(between);
    view.stop();
  });

  it('restores daylight and falling snow after the tunnel and keeps the gallery open', async () => {
    for (const [from, gallery] of [[579, 0], [6951, 1]]) {
      const view = await engine.createTrain(host(), { route: 'norway', from, winter: true, tour: 0 });
      const { values } = contexts.at(-1);
      const night = view.el.querySelector('.trainwin__cabin--night');
      expect(values.uCover[2]).toBe(gallery);
      expect(Number(night.style.opacity)).toBeCloseTo(gallery ? 0.38 : 1);
      expect(values.uSheltered).toBe(gallery ? 1 : undefined);
      const speed = vi.spyOn(await import('../site/js/train/ride.js'), 'SPEED', 'get');
      beat(1000);
      delete values.uCover;
      speed.mockReturnValue(2500);
      beat(1020);
      speed.mockRestore();
      expect(values.uCover).toBeUndefined();
      expect(values.uSheltered).toBe(0);
      expect(Number(night.style.opacity)).toBe(0);
      view.stop();
    }
  });

  it('never opens a random ride or a reduced-motion still inside a tunnel', async () => {
    const { roof } = (await import('../site/js/train/scenery.js')).passage(16);
    vi.spyOn(Math, 'random').mockReturnValue((roof.x - 20000) / 400000);
    const moving = await engine.createTrain(host(), { route: 'norway' });
    expect(moving.stats().x).toBeLessThan(roof.x - 70);
    moving.stop();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const still = await engine.createTrain(host(), { route: 'norway', from: roof.x });
    expect(contexts.at(-1).values.uCover).toBeUndefined();
    still.stop();
  });

  it('keeps station lighting off the footbridge when the next platform is already buffered', async () => {
    const train = await engine.createTrain(host(), { route: 'norway', from: 1242441, winter: true, light: 'night' });
    beat(1000);
    const { uSite, uPlatform } = contexts.at(-1).values;
    expect(uSite[2]).toBe(58);
    expect(uPlatform).toBe(0);
    train.stop();
  });

  it.each([6000, 12000])('keeps platform lights outside the unlit cabin at section %i', async (section) => {
    const { railwayAt } = await import('../site/js/train/scenery.js');
    const { station } = railwayAt(section);
    const view = await engine.createTrain(host(), { route: 'norway', from: station - 23, tour: 36, touch: true });
    beat(1000);
    for (const lamp of ['wall', 'table']) view.tap(view.el.querySelector(`[data-lamp=${lamp}]`));
    const pools = view.el.querySelectorAll('.trainwin__cabin--tunnel');
    expect(pools.length).toBeGreaterThan(0);
    for (let i = 1; i <= 145; i++) {
      beat(1000 + i * 50);
      for (const pool of pools) expect(Number(pool.style.opacity)).toBe(0);
    }
    expect(view.stats().x).toBeGreaterThan(station + 20);
    view.stop();
  });

  it('keeps the crossing road under the signal and the clock on preview time', async () => {
    const { railwayAt } = await import('../site/js/train/scenery.js');
    const crossing = railwayAt(2000).sites.find(s => s.kind === 'level');
    const lane = await engine.createTrain(host(), { route: 'norway', from: crossing.x, tour: 0 });
    beat(1000);
    const { values } = contexts.at(-1);
    expect(values.uLane).toEqual([values.uSite[0], crossing.variant ? -1 : 1]);
    expect(values.uRail[2]).toBeGreaterThanOrEqual(0);
    expect(values.uRail[2]).toBeLessThanOrEqual(1);
    lane.stop();
    const station = await engine.createTrain(host(), { route: 'norway', from: railwayAt(12000).station, tour: 18 });
    beat(2000);
    expect(contexts.at(-1).values.uRail).toEqual([0, 3 * Math.PI, 0, 6.6]);
    expect(contexts.at(-1).values.uLane).toEqual([0, 0]);
    station.stop();
    const preview = await engine.createTrain(host(), { route: 'norway', from: railwayAt(12000).station, tour: 15.06 });
    beat(2500);
    expect(contexts.at(-1).values.uRail).toEqual([0, 2 * Math.PI, 0, 6.6]);
    preview.stop();
  });

  it('shows fractional hours on both station clocks outside the preview', async () => {
    const { railwayAt } = await import('../site/js/train/scenery.js');
    vi.setSystemTime(new Date(2026, 11, 1, 14, 30));
    try {
      for (const [section, x, y] of [[12000, 0, 6.6], [6000, 2.2, 6.69]]) {
        const halfHour = await engine.createTrain(host(), { route: 'norway', from: railwayAt(section).station, light: 'night' });
        beat(3000);
        const [minute, hour, cx, cy] = contexts.at(-1).values.uRail;
        expect(minute).toBeCloseTo(Math.PI);
        expect(hour).toBeCloseTo(14.5 * Math.PI / 6);
        expect([cx, cy]).toEqual([x, y]);
        halfHour.stop();
      }
    } finally { vi.useRealTimers(); }
  });

  it('slows at a signed platform and honours the sway setting on bends', async () => {
    const { railwayAt, arm } = await import('../site/js/train/scenery.js');
    const from = railwayAt(6000).station;
    const train = await engine.createTrain(host(), { route: 'norway', from, tour: 0 });
    beat(1000);
    const start = train.stats().x;
    beat(1050);
    expect(train.stats().x - start).toBeCloseTo(0.885 * SPEED * 0.05, 4);
    expect(contexts.at(-1).values.uSite[0]).toBeCloseTo(from - train.stats().x);
    expect(contexts.at(-1).values.uPlatform).toBe(2); // Bjørkli
    expect(lettering).toEqual(['Vikstrand', 'Bjørkli']);
    train.stop();
    for (const sway of [true, false]) {
      const bend = await engine.createTrain(host(), { route: 'norway', from: arm(16).x - 110, sway, tour: 0 });
      beat(2000);
      const [, , sine, cosine] = contexts.at(-1).values.uTip;
      expect(Math.abs(sine) > 0.005).toBe(sway);
      expect(sine * sine + cosine * cosine).toBeCloseTo(1);
      bend.setSway(!sway);
      beat(2020);
      expect(Math.abs(contexts.at(-1).values.uTip[2] - sine)).toBeLessThan(0.0002);
      for (let i = 1; i <= 11; i++) beat(2020 + 100 * i);
      expect(Math.abs(contexts.at(-1).values.uTip[2]) > 0.005).toBe(!sway);
      bend.stop();
    }
  });

  it('paints a kilometre plate once per approach, even on a long ride', async () => {
    for (const from of [3998, 5000, 10000, 1004000]) {
      const view = await engine.createTrain(host(), { route: 'norway', from, tour: 0 });
      for (let i = 0; i < 30; i++) beat(1000 + i * 17);
      view.stop();
    }
    // At 10 km there is a cottage gate.
    expect(lettering).toEqual(['004', '005', '004']);
  });

  it('reuses the plate texture when the next kilometre comes into view', async () => {
    const view = await engine.createTrain(host(), { route: 'norway', from: 4000, tour: 0 });
    const gl = contexts.at(-1);
    gl.texSubImage2D = vi.fn();
    // Cross the kilometre in one frame without changing the frame rate.
    const speed = vi.spyOn(await import('../site/js/train/ride.js'), 'SPEED', 'get');
    beat(1000);
    speed.mockReturnValue(50000);
    beat(1020);
    speed.mockRestore();
    beat(1040);
    expect(lettering).toEqual(['004', '005']);
    expect(gl.texSubImage2D).toHaveBeenCalledTimes(1);
    view.stop();
  });

  it('compiles the ground season into the shaders and leaves snowfall adjustable', async () => {
    for (const winter of [false, true]) {
      const view = await engine.createTrain(host(), { route: 'norway', winter });
      const sources = contexts.at(-1).shaderSource.mock.calls.map(([, source]) => source);
      const seasonal = sources.filter(s => s.includes('uSnow'));
      expect(seasonal.length).toBeGreaterThan(0);
      expect(seasonal.every(s => s.includes(`const float uSnow = ${winter ? '1.0' : '0.0'};`))).toBe(true);
      expect(sources.some(s => s.includes('uniform float uFalling'))).toBe(true);
      view.stop();
    }
  });

  it('reflects the plume and tail splash but draws the lingering wake only on the water', async () => {
    const draws = async from => {
      const view = await engine.createTrain(host(), { route: 'norway', from, tour: 0 });
      const { diveDraws, animalDraws } = contexts.at(-1);
      view.stop();
      return { body: animalDraws, spray: diveDraws };
    };
    // Body records mirror and surface flags. Its reflection bypasses the
    // broad water blur. Spray records mirror, first vertex and count.
    expect(await draws(689)).toEqual({
      body: [[0, 0], [1, 1]], spray: [[1, 4, 4], [0, 0, 4], [0, 4, 4]],
    });
    // The last droplets are still falling after the tail slips under.
    const splash = [[1, 8, 4, 64], [0, 0, 4], [0, 8, 4, 64]];
    expect(await draws(733)).toEqual({ body: [[0, 0], [1, 1]], spray: splash });
    expect(await draws(738)).toEqual({ body: [], spray: splash });
    expect(await draws(748)).toEqual({ body: [], spray: [[0, 0, 4]] });
    expect(await draws(790)).toEqual({ body: [], spray: [] });
  });

  it('varies cloud cover between fjords and lowers the ceiling in snowfall', async () => {
    const sky = async (from, winter = false) => {
      const view = await engine.createTrain(host(), { route: 'norway', from, winter, tour: 0 });
      const clouds = contexts.at(-1).values.uClouds;
      view.stop();
      return clouds;
    };
    expect(await sky(36660)).toEqual([0, 0]);
    expect(await sky(6897)).toEqual([1, 0]);
    expect(await sky(714)).toEqual([1, 1]);
    const [cover, height] = await sky(714, true);
    expect(cover).toBe(1);
    expect(height).toBeCloseTo(0.05);
  });

  it('wets the pane only in stronger summer showers outside tunnels', async () => {
    const shower = async (from, tour = 0, winter = false) => {
      const view = await engine.createTrain(host(), { route: 'norway', from, winter, tour });
      const { uShower: [strength], uRain, uPane } = contexts.at(-1).values;
      if (!winter) expect(uPane[2]).toBe(0); // no winter meltwater
      view.stop();
      return [strength, uRain];
    };
    const [rain, glass] = await shower(10700);
    expect(rain).toBeGreaterThan(0.5);
    expect(glass).toBeGreaterThan(0);
    const [light, dry] = await shower(10320);
    expect(light).toBeGreaterThan(0);
    expect(light).toBeLessThan(0.3);
    expect(dry).toBe(0);
    const [outside, sheltered] = await shower(68681);
    expect(outside).toBeGreaterThan(0.9);
    expect(sheltered).toBe(0);
    expect(await shower(10700, 36)).toEqual([0, 0]);
    expect(await shower(10700, 0, true)).toEqual([0, 0]);
    expect(await shower(36660)).toEqual([0, 0]);
    expect(await shower(714)).toEqual([0, 0]);
  });

  it('moves the winter cascade through the ice and lifts mist only at dawn', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.useFakeTimers({ toFake: ['Date'] });
    const { DAY_LONG } = await import('../site/js/train/light.js');
    vi.setSystemTime(0);
    let view;
    try {
      view = await engine.createTrain(host(), { route: 'norway', from: 158667, winter: true });
      let t = performance.now();
      const { values } = contexts.at(-1);
      beat(t += 50);
      const [dawn, phase] = values.uVapour, flow = values.uFlow;
      expect(dawn).toBeCloseTo(1);
      expect(contexts.at(-1).vapour.slice(-2)).toEqual([[1, dawn, phase], [0, dawn, phase]]);
      beat(t += 50);
      expect(values.uVapour[1]).toBeGreaterThan(phase);
      expect((flow - values.uFlow + 1) % 1).toBeCloseTo(0.05 / 52, 6);
      vi.setSystemTime(DAY_LONG / 20); // an hour and twelve minutes into the morning
      beat(t += 50);
      expect(values.uVapour[0]).toBeGreaterThan(0);
      expect(values.uVapour[0]).toBeLessThan(dawn);
      for (const time of [DAY_LONG / 4, DAY_LONG / 2, 3 * DAY_LONG / 4]) {
        vi.setSystemTime(time);
        beat(t += 50);
        expect(values.uVapour[0]).toBe(0);
      }
      view.stop();
      vi.setSystemTime(0);
      view = await engine.createTrain(host(), { route: 'norway', from: 10700, winter: true });
      const storm = contexts.at(-1).values;
      expect(storm.uPane[2]).toBe(1);
      expect(storm.uVapour[0]).toBe(0);
      view.stop();
      view = await engine.createTrain(host(), { route: 'norway', from: 158667, winter: true, tour: 18 });
      expect(contexts.at(-1).values.uVapour[0]).toBe(0); // the tour's golden hour is dusk
    } finally {
      view?.stop();
      vi.useRealTimers();
    }
  });

  it('drifts gusts over the water and keeps meltwater on the glass only in snowfall', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    for (const winter of [true, false]) {
      const view = await engine.createTrain(host(), { route: 'norway', from: 6897, winter, tour: 0, sway: false });
      const { values } = contexts.at(-1);
      beat(1000);
      const gust = values.uGust, start = values.uPane[3], surf = values.uSurf, breeze = values.uBreeze[0];
      beat(1050);
      const [across, down, fall, cycle] = values.uPane;
      expect(Math.hypot(across, down)).toBe(0);
      expect(fall).toBeCloseTo(winter ? 0.95 : 0);
      expect(cycle).toBeGreaterThan(start);
      expect(values.uBreeze[0] - breeze).toBeCloseTo(0.05 / 36, 6);
      expect(values.uSurf - surf).toBeCloseTo(0.05 / 5.8, 6);
      expect(values.uGust - gust).toBeGreaterThan(0.05 * SPEED / 6400);
      view.stop();
    }
  });

  it('gives each grazing sheep its own head rotation and lowers the flag by night', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    for (const winter of [false, true]) {
      const view = await engine.createTrain(host(), { route: 'norway', from: 4065, winter, tour: winter ? 36 : 0 });
      const { values } = contexts.at(-1);
      expect(values.uHoist).toBe(winter ? 0 : 1);
      if (winter) expect(values.uNod).toBeUndefined();
      else {
        const pairs = values.uNod;
        for (let i = 0; i < 6; i += 2) expect(Math.hypot(pairs[i], pairs[i + 1])).toBeCloseTo(1);
        expect(pairs[1]).not.toBe(pairs[3]);
      }
      view.stop();
    }
  });

  it('draws distant falls once behind the soft roof and leaves the reflection order alone', async () => {
    const view = await engine.createTrain(host(), { route: 'norway', from: 30927, tour: 0 });
    const gl = contexts[0], passes = [];
    let mirror, depth, blend;
    gl.depthMask = (on) => { depth = on; };
    gl.enable = (key) => { if (key === gl.BLEND) blend = true; };
    gl.disable = (key) => { if (key === gl.BLEND) blend = false; };
    gl.uniform1f = (name, value) => {
      if (name === 'uMirror') mirror = value;
      if (name === 'uFlow') passes.push(['falls', mirror, depth, blend]);
    };
    gl.uniform4f = (name) => {
      if (name === 'uSpan') passes.push(['bridge', mirror, depth, blend]);
    };
    beat(16);
    expect(passes).toEqual([
      ['bridge', 1, true, false], ['falls', 1, false, true],
      ['falls', 0, false, true], ['bridge', 0, true, true],
    ]);
    view.stop();
  });

  it('narrows the reflection on opposite banks and skips it in the gorge', async () => {
    for (const from of [81060, 81183, 81374, 81563, 81700]) {
      const view = await engine.createTrain(host(), { route: 'norway', from, light: 'night', winter: true });
      const gl = contexts.at(-1);
      gl.scissor = vi.fn();
      beat(1000);
      const [, left, right] = gl.values.uLights;
      if (from === 81374) {
        expect(gl.scissor).not.toHaveBeenCalled();
      } else {
        expect(gl.scissor).toHaveBeenCalledOnce();
        expect(right).toBeGreaterThan(left);
        if (from === 81183) expect(right).toBeLessThan(0.2);
        else if (from === 81563) expect(left).toBeGreaterThan(0.7);
        else expect(right - left).toBeGreaterThan(0.95);
      }
      view.stop();
    }
  });

  it('starts the reflection as the gap in the snowy woods enters the window', async () => {
    // Both positions use the same scenery buffers. The gap first reaches
    // the right edge about 11 m into the step.
    const view = await engine.createTrain(host(), { route: 'norway', from: 113430, light: 'night', winter: true });
    const gl = contexts[0];
    gl.scissor = vi.fn();
    beat(1000);
    expect(gl.scissor).not.toHaveBeenCalled();
    beat(1100);
    beat(1200);
    expect(gl.scissor).toHaveBeenCalledOnce();
    expect(gl.scissor.mock.calls[0][2]).toBeGreaterThan(0);
    view.stop();
  });

  it('stops reflecting as the last gap leaves the left edge, before the scenery rebuild', async () => {
    const view = await engine.createTrain(host(), { route: 'norway', from: 116158.6, light: 'night', winter: true });
    const gl = contexts[0];
    gl.scissor = vi.fn();
    beat(1000);
    expect(gl.scissor).toHaveBeenCalledOnce();
    expect(gl.scissor.mock.calls[0][0]).toBe(0);
    gl.scissor.mockClear();
    beat(1100);
    beat(1200);
    expect(gl.scissor).not.toHaveBeenCalled();
    expect(gl.values.uLights[0]).toBe(0);
    view.stop();
  });

  it('meets the bank at the same waterline in the reflection and shallows, even from above', async () => {
    for (const from of [1950, 3900]) {
      const view = await engine.createTrain(host(), { route: 'norway', from, sway: false });
      const [mirror, bank, water] = contexts.at(-1).banks;
      expect(mirror.uMirror).toBe(1);
      expect(bank.uMirror).toBe(0);
      expect(mirror.uEye + bank.uAwash).toBeCloseTo(bank.uEye - bank.uAwash);
      const [grid, level, scale] = water.uBank;
      expect(grid).toBe(1);
      expect(level).toBe(bank.uAwash);
      expect(water.uEye / scale).toBeCloseTo(bank.uEye - level);
      if (from === 3900) expect(scale).toBeGreaterThan(1.5);
      view.stop();
    }
    const plateau = await engine.createTrain(host(), { route: 'norway', from: 90893 });
    expect(contexts.at(-1).banks.filter(b => b.uMirror || b.uBank)).toEqual([]);
    plateau.stop();
  });

  it('leaves the water dark along an unlit stretch of snowy shore', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(148.25 / 600);
    const view = await engine.createTrain(host(), { route: 'norway', from: 13188, tour: 36, winter: true });
    expect(contexts[0].values.uLights[0]).toBe(0);
    view.stop();
  });

  it('keeps train light on the water without boats or village lights', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(148.25 / 600);
    const view = await engine.createTrain(host(), { route: 'norway', from: 198979, tour: 36, winter: false });
    expect(contexts[0].values.uLights[0]).toBeGreaterThan(0);
    view.stop();
  });

  it('never leaves a shooting star hanging in a reduced-motion sky', async () => {
    for (const still of [false, true]) {
      vi.stubGlobal('matchMedia', () => ({ matches: still }));
      const view = await engine.createTrain(host(), { route: 'norway', from: 714, tour: 36 });
      expect(contexts.at(-1).values.uMeteor[3]).toBe(still ? 0 : 1);
      view.stop();
    }
  });

  it('draws each flake as long as the train went, on a late frame too', () => {
    expect(engine.flakeRun(1 / 30) / engine.flakeRun(1 / 60)).toBeCloseTo(2);
    expect(engine.flakeRun(1 / 30)).toBeCloseTo((SPEED - 0.35) / 30, 3); // metres, the wind being with it
    expect(engine.flakeRun(1)).toBe(engine.flakeRun(0.04)); // a stall is no streak across the glass
  });

  it('the preview goes on drawing when a screensaver starts underneath it', async () => {
    const top = host(), below = host();
    const preview = await engine.createTrain(top, { route: 'norway', front: true, tour: 0 });
    beat(0);
    const saver = await engine.createTrain(below, { route: 'norway' });
    beat(1000); beat(2000);
    const at = [preview.stats().x, saver.stats().x];
    beat(2016); beat(2033);
    expect(preview.stats().x).toBeGreaterThan(at[0]);
    expect(saver.stats().x).toBe(at[1]);
    top.remove(); // a tap or Escape: only the element goes
    await flush();
    expect(live()).toBe(1);
    beat(3000); beat(3016);
    expect(saver.stats().x).toBeGreaterThan(at[1]);
    saver.stop();
    expect(live()).toBe(0);
    expect(beat(4000)).toBe(0);
  });

  it('a paused or motionless view still lets go when its host is removed', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const h = host();
    expect(await engine.createTrain(h, { route: 'norway' })).not.toBeNull();
    h.remove();
    await flush();
    expect(live()).toBe(0);
  });

  it('leaving while the pictures are still coming never opens a context', async () => {
    let go = [], away = false; HTMLImageElement.prototype.decode = () => new Promise((r) => { go.push(r); });
    const onFail = vi.fn();
    const pending = engine.createTrain(host(), { route: 'norway', onFail, stale: () => away });
    await flush();
    expect(contexts).toHaveLength(0);
    away = true; go.forEach((r) => r());
    expect(await pending).toBeNull();
    expect(contexts).toHaveLength(0);
    expect(onFail).not.toHaveBeenCalled();
    expect(engine.trainBlocked()).toBeNull();
  });

  it('releases the loaded cabin if a required scenery image fails later', async () => {
    let fail;
    HTMLImageElement.prototype.decode = async function () {
      if (this.src.endsWith('/rock.webp')) return new Promise((_, reject) => { fail = reject; });
    };
    const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    const pending = engine.createTrain(host(), { route: 'norway' });
    await flush();
    const plates = get.mock.contexts.filter((c) => /__cabin--(day|night)$/.test(c.className));
    expect(plates).toHaveLength(2);
    expect(plates.every((p) => p.width > 0)).toBe(true);
    fail(new Error('missing'));
    expect(await pending).toBeNull();
    expect(plates.every((p) => !p.width && !p.height)).toBe(true);
    expect(contexts).toHaveLength(0);
  });

  it('reuses a season for quick starts and expires it even during a ride', async () => {
    const grow = vi.spyOn(await import('../site/js/train/trees.js'), 'growTrees');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const start = (winter) => engine.createTrain(host(), { route: 'norway', winter });
    try {
      const live = await start(true);
      (await start(true)).stop();
      expect(grow).toHaveBeenCalledTimes(1);
      (await start(false)).stop();
      expect(grow).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(60001);
      (await start(false)).stop();
      expect(grow).toHaveBeenCalledTimes(3);
      live.stop();
    } finally { vi.useRealTimers(); }
  });

  it('a frame the GPU refuses later on hands the screen back', async () => {
    const onFail = vi.fn();
    const view = await engine.createTrain(host(), { route: 'norway', onFail });
    expect(view).not.toBeNull();
    contexts[0].checkFramebufferStatus = () => 'NOPE';
    let at = 0; // 40 ms frames: late enough to step down, which resizes the target
    while (!onFail.mock.calls.length && at < 30000) beat(at += 40);
    expect(onFail).toHaveBeenCalledExactlyOnceWith('refused');
    expect(live()).toBe(0);
    expect(beat(at + 40)).toBe(0);
  });

  it('omits only terrain quads outside the rolled view for the whole grid slide', async () => {
    const { LAND_GRID, MIRROR_GRID, LAND_FROM, LAND_TO, HALF_FOV } = await import('../site/js/train/scenery.js');
    // Undo place() at all four clip corners. The x extrema bound every
    // visible point regardless of its height or reflection.
    let reach = 0;
    for (const aspect of [1, 2, 2.5]) for (const roll of [-0.03999, 0, 0.03999]) {
      const tip = roll * aspect;
      for (const x of [-1, 1]) for (const y of [-1, 1]) {
        reach = Math.max(reach, Math.abs((x - roll * y) / (1 + tip * tip)));
      }
    }
    for (const dims of [LAND_GRID, MIRROR_GRID]) {
      const { at, index, count } = engine.landGrid(...dims, LAND_FROM, LAND_TO);
      expect(count % 6).toBe(0);
      expect(count).toBeLessThan(index.length * 0.9);
      let nearest = Infinity;
      for (let i = count; i < index.length; i += 3) {
        const side = Math.sign(at[index[i] * 3]);
        for (let j = i; j < i + 3; j++) {
          const v = index[j] * 3;
          // The projection moves linearly between the ends of a grid slide.
          for (const slide of [0, 1]) {
            const x = (at[v] - slide) * at[v + 2];
            nearest = Math.min(nearest, side * x / (at[v + 1] * HALF_FOV));
          }
        }
      }
      expect(nearest).toBeGreaterThan(reach);
    }
  });

  it('no triangle of the land joins two spacings, and nothing is left uncovered', () => {
    const { at, index } = engine.landGrid(600, 170, 40, 14000);
    const bands = new Map();
    for (let i = 0; i < index.length; i += 3) {
      const gaps = new Set([0, 1, 2].map((k) => at[index[i + k] * 3 + 2]));
      expect(gaps.size).toBe(1);
      const [gap] = gaps, b = bands.get(gap) ?? [Infinity, 0];
      for (let k = 0; k < 3; k++) { const d = at[index[i + k] * 3 + 1]; b[0] = Math.min(b[0], d); b[1] = Math.max(b[1], d); }
      bands.set(gap, b);
    }
    const run = [...bands.values()].sort((a, b) => a[0] - b[0]);
    expect(run[0][0]).toBeCloseTo(40); expect(run.at(-1)[1]).toBeCloseTo(14000, 0);
    for (let i = 1; i < run.length; i++) expect(run[i][0]).toBeLessThan(run[i - 1][1]);
  });

  it('after a lost context, a refusal is not held against the board, and it recovers', async () => {
    const onFail = vi.fn(), get = HTMLCanvasElement.prototype.getContext;
    const now = vi.spyOn(Date, 'now').mockReturnValue(1e9);
    const view = await engine.createTrain(host(), { route: 'norway', onFail });
    view.el.querySelector('canvas').dispatchEvent(new Event('webglcontextlost'));
    expect(onFail).toHaveBeenCalledWith('context lost');
    expect(await engine.createTrain(host(), { route: 'norway' })).toBeNull(); // Art's turn meanwhile
    now.mockReturnValue(1e9 + 5 * 60 * 1000);
    HTMLCanvasElement.prototype.getContext = () => null;
    expect(await engine.createTrain(host(), { route: 'norway' })).toBeNull();
    expect(engine.trainBlocked()).toBeNull();
    HTMLCanvasElement.prototype.getContext = get;
    now.mockReturnValue(1e9 + 10 * 60 * 1000);
    expect(await engine.createTrain(host(), { route: 'norway' })).not.toBeNull();
  });

  it('a cabin there is no canvas for is a cabin that did not come: nothing half made is left', async () => {
    const good = await engine.createTrain(host(), { route: 'norway' }), get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind) { return kind === '2d' && this.className.includes('--day') ? null : get.call(this, kind); };
    beat(0);
    expect(await good.fetchCabin('dining')).toBeNull();
    expect(beat(16)).toBe(1); // still seated, still going
    const room = host(), before = contexts.length;
    expect(await engine.createTrain(room, { route: 'norway' })).toBeNull();
    expect([room.childElementCount, contexts.length, engine.trainBlocked()]).toEqual([0, before, null]);
  });

  it('one GPU reset that takes the preview and the view under it counts once', async () => {
    const now = vi.spyOn(Date, 'now');
    for (const at of [1e9, 2e9]) {
      now.mockReturnValue(at);
      const pair = [await engine.createTrain(host(), { route: 'norway' }), await engine.createTrain(host(), { route: 'norway', front: true })];
      for (const v of pair) v.el.querySelector('canvas').dispatchEvent(new Event('webglcontextlost'));
      expect(engine.trainBlocked()).toBeNull();
    }
  });

  it('a view still loading when another loses its context stays off the screen too', async () => {
    const top = await engine.createTrain(host(), { route: 'norway', front: true });
    const go = []; HTMLImageElement.prototype.decode = () => new Promise((r) => { go.push(r); });
    const pending = engine.createTrain(host(), { route: 'norway' });
    await flush();
    top.el.querySelector('canvas').dispatchEvent(new Event('webglcontextlost'));
    go.forEach((r) => r());
    expect(await pending).toBeNull();
    expect(contexts).toHaveLength(1);
    expect(engine.trainBlocked()).toBeNull();
  });

  it('every spacing of the land grid divides the distance it wraps at', () => {
    for (let least = 0.3; least < 20; least *= 1.01) {
      const gap = engine.gridSpacing(least);
      expect(gap).toBeGreaterThanOrEqual(least);
      expect(gap).toBeLessThan(least * 1.51);
      expect(engine.GRID_PERIOD % gap).toBe(0);
    }
  });

  it('says no to a Room Navigator before fetching a thing', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; RoomOS; Cisco Room Navigator) Chrome/134.0.6998.208' });
    vi.resetModules();
    engine = await import('../site/js/train/engine.js');
    const fetched = vi.fn(async () => {}); HTMLImageElement.prototype.decode = fetched;
    expect(await engine.createTrain(host(), { route: 'norway', front: true })).toBeNull();
    expect(engine.trainBlocked()).toBe('model');
    expect(fetched).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(0);
  });

  it('comes back lighter after a fall, and after three in a row not at all but in the preview', async () => {
    const now = Date.now(), kept = new Map(), asked = [];
    vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) });
    vi.stubGlobal('innerWidth', 1920); vi.stubGlobal('devicePixelRatio', 2);
    HTMLImageElement.prototype.decode = async function () { asked.push(this.src); };
    const start = async (falls, more) => {
      kept.set('sgn.trainrun', JSON.stringify({ falls: Array(falls).fill(now) })); asked.length = 0;
      vi.resetModules(); engine = await import('../site/js/train/engine.js');
      const v = await engine.createTrain(host(), { route: 'norway', ...more }), big = asked.some((src) => /-4k/.test(src));
      v?.stop();
      return [Boolean(v), big];
    };
    expect(await start(0)).toEqual([true, true]);
    expect(await start(1)).toEqual([true, false]);
    expect(await start(3)).toEqual([false, false]);
    expect(asked).toEqual([]);
    expect(await start(3, { front: true })).toEqual([true, false]);
    // Storage all but full: room for an empty record, and none for the mark.
    localStorage.setItem = (k, v) => { if (v.length > 20) throw new Error('full'); kept.set(k, v); };
    expect(await start(0)).toEqual([true, false]);
  });

  it('retries 4K only on a live Desk Pro ride with a known isolated interruption and a writable mark', async () => {
    const kept = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) });
    vi.stubGlobal('innerWidth', 1920);
    vi.stubGlobal('devicePixelRatio', 2);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; RoomOS; Cisco Desk Pro G2)', deviceMemory: 8 });
    const start = async (isolated, front = false) => {
      kept.set('sgn.trainrun', JSON.stringify({ falls: [Date.now()], recovered: true, isolated }));
      vi.resetModules();
      engine = await import('../site/js/train/engine.js');
      const view = await engine.createTrain(host(), { route: 'norway', front });
      const width = view.el.querySelector('.trainwin__cabin--day').width;
      view.stop();
      return width;
    };
    expect(await start(undefined)).toBe(1920); // old history could include several interruptions
    expect(await start(true, true)).toBe(1920);
    expect(await start(true)).toBe(3840);
    localStorage.setItem = () => { throw new Error('full'); };
    expect(await start(true)).toBe(1920);
  });

  it('does not write a preview slowdown to the ride and records live drop diagnostics', async () => {
    const kept = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) });
    for (const front of [true, false]) {
      const view = await engine.createTrain(host(), { route: 'norway', front });
      for (let t = 0; t < 12000; t += 25) beat(t);
      expect(view.stats().step).toBe(1);
      view.stop();
      if (front) expect(kept.has('sgn.trainpace.2')).toBe(false);
    }
    const saved = JSON.parse(kept.get('sgn.trainpace.2'));
    expect(saved.drop.windows).toHaveLength(2);
    expect(saved.drop.x).toBeGreaterThan(0);
    expect(saved.version).toBe(2);
  });

  it('retires a remembered slowdown after a smooth live retry', async () => {
    const kept = new Map();
    vi.stubGlobal('devicePixelRatio', 2);
    vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) });
    kept.set('sgn.trainpace.2', JSON.stringify({ sharp: 1.25, version: 2, step: 1, days: 1, at: Date.now() - 3600001, healthy: true }));
    const view = await engine.createTrain(host(), { route: 'norway' });
    expect(view.stats().step).toBe(0);
    for (let t = 0; t < 125000; t += 1000 / 60) beat(t);
    expect(JSON.parse(kept.get('sgn.trainpace.2')).step).toBe(0);
    view.stop();
  });

  it('does not bar a live ride if the preview cannot keep up at the lowest setting', async () => {
    const onFail = vi.fn();
    await engine.createTrain(host(), { route: 'norway', front: true, onFail });
    for (let t = 0; t < 60000 && !onFail.mock.calls.length; t += 90) beat(t);
    expect(onFail).toHaveBeenCalledExactlyOnceWith('too slow');
    expect(engine.trainBlocked()).toBeNull();
    const live = await engine.createTrain(host(), { route: 'norway' });
    expect(live.stats().step).toBe(0);
    live.stop();
  });

  it('starts as sharp as it ended, and a board too slow last time is asked again by the preview only', async () => {
    const kept = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) });
    const onFail = vi.fn();
    const first = await engine.createTrain(host(), { route: 'norway', onFail });
    let at = 0;
    while (first.stats().step < 1) beat(at += 25); // 40 a second
    first.stop();
    const second = await engine.createTrain(host(), { route: 'norway', onFail });
    expect(second.stats().step).toBe(1);
    while (!onFail.mock.calls.length) beat(at += 90);
    expect(onFail).toHaveBeenCalledExactlyOnceWith('too slow');
    vi.resetModules(); // the page opened again
    engine = await import('../site/js/train/engine.js');
    expect(await engine.createTrain(host(), { route: 'norway' })).toBeNull();
    const preview = await engine.createTrain(host(), { route: 'norway', front: true });
    expect(preview.stats().step).toBe(3);
    preview.stop();
    vi.stubGlobal('matchMedia', () => ({ matches: true })); // a still view asks nothing of anyone
    const still = await engine.createTrain(host(), { route: 'norway' });
    expect(still.stats().step).toBe(0);
    still.stop();
  });

  it('a software renderer is turned away for good', async () => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind) {
      const g = get.call(this, kind);
      return kind === '2d' ? g : new Proxy(g, { get: (t, k) => (k === 'getParameter' ? () => 'llvmpipe' : t[k]) });
    };
    expect(await engine.createTrain(host(), { route: 'norway' })).toBeNull();
    expect(await engine.createTrain(host(), { route: 'norway' })).toBeNull();
    expect(contexts).toHaveLength(1);
    expect(live()).toBe(0);
  });
});

describe('the light setting', () => {
  it('holds in the preview too: only the day cycle is shown as a tour', async () => {
    vi.setSystemTime(new Date('2026-06-21T05:00:00Z')); // the middle of the night in New York
    try {
      const loc = { lat: 40.7, lon: -74 }, seen = {};
      for (const light of ['cycle', 'real', 'night']) {
        const v = await engine.createTrain(host(), { route: 'norway', front: true, tour: 0, loc, light });
        beat(0);
        seen[light] = v.stats().mood;
        v.stop();
      }
      expect(seen).toEqual({ cycle: 'Day', real: 'Night', night: 'Night' });
    } finally { vi.useRealTimers(); }
  });
});

describe('the cabin', () => {
  const lamps = (v) => [...v.el.querySelectorAll('.trainwin__lamp')];
  const last = (night) => {
    const all = drawn.filter((d) => d.night === night && /-(day|night|lit-wall|lit-table)$/.test(d.name));
    return all.slice(all.slice(0, -1).findLastIndex((d) => /-(day|night)$/.test(d.name)), -1);
  };

  it('keeps frost with the snow across cabin changes, and each reflection with its lamp', async () => {
    const view = await engine.createTrain(host(), { route: 'norway', cabin: 'oak', winter: true, light: 'night', touch: true });
    const glass = () => drawn.filter((d) => d.name === 'glass');
    const frost = (v) => v.el.querySelectorAll('.trainwin__frost');
    expect(frost(view)).toHaveLength(1);
    expect(glass().slice(-3).map((d) => d.night)).toEqual([true, true, true]);
    let t = performance.now();
    const settle = () => { for (let i = 0; i < 60; ++i) beat(t += 16); };
    view.tap(lamps(view)[0]); settle();
    drawn.length = 0;
    view.sit(await view.fetchCabin('dining'));
    expect(frost(view)).toHaveLength(1);
    expect(glass()).toHaveLength(1);
    view.tap(lamps(view)[2]); settle();
    drawn.length = 0;
    view.sit(await view.fetchCabin('heritage'));
    expect(frost(view)).toHaveLength(1);
    expect(glass()).toHaveLength(0);
    view.stop();
    drawn.length = 0;
    const summer = await engine.createTrain(host(), { route: 'norway', winter: false, tour: 0 });
    expect(frost(summer)).toHaveLength(0);
    // Both plates are painted on arrival, but the night plate is hidden.
    expect(glass().filter((d) => !d.night)).toHaveLength(0);
    expect(summer.el.querySelector('.trainwin__cabin--night').style.visibility).toBe('hidden');
    summer.stop();
  });

  it('catches lamplight on the glass and adds seal condensation only in winter', async () => {
    const { CABINS, loadCabin } = await import('../site/js/train/cabins.js');
    const picture = async (name) => Object.assign(new Image(), { src: `assets/train/${name}.webp` });
    const sheen = (night) => drawn.filter((d) => d.name === 'sheen' && d.night === night);
    for (const id of Object.keys(CABINS)) {
      for (const winter of [true, false]) {
        drawn.length = 0;
        const switches = { wall: true, table: true };
        const seat = await loadCabin(id, picture, false, switches, winter);
        seat.dim(0);
        seat.dim(1);
        for (const night of [true, false]) {
          // Top band is the cleaning marks, bottom band is the winter seal.
          expect(sheen(night).map((d) => d.sy > 0), id).toEqual(winter ? [false, true] : [false]);
        }
        const lit = sheen(true)[0].alpha;
        drawn.length = 0;
        switches.wall = switches.table = false;
        seat.step(Infinity);
        expect(sheen(true)[0].alpha).toBeLessThan(lit);
      }
    }
  });

  it('reflects the lit table more clearly in dark woods, fading with the lamps', async () => {
    const { loadCabin, MOON_COLUMNS } = await import('../site/js/train/cabins.js');
    const picture = async (name) => Object.assign(new Image(), { src: `assets/train/${name}.webp` });
    const switches = { wall: true, table: true };
    const seat = await loadCabin('oak', picture, false, switches, false);
    const echo = seat.plates.find((p) => p.classList.contains('trainwin__cabin--echo'));
    const reflection = (dark, forest) => {
      seat.dim(dark);
      seat.outside(dark ? 'night' : 'day', [0, 0], Array(MOON_COLUMNS).fill(0), forest);
      return Number(echo.style.opacity);
    };
    expect(reflection(0, 1)).toBe(0);
    const open = reflection(1, 0);
    expect(open).toBeGreaterThan(0);
    expect(reflection(1, 1)).toBeGreaterThan(open);
    switches.wall = switches.table = false;
    seat.step(Infinity);
    expect(reflection(1, 1)).toBe(0);
  });

  it('dims one layer of frost smoothly through dusk and dawn', async () => {
    const { loadCabin } = await import('../site/js/train/cabins.js');
    const picture = async (name) => Object.assign(new Image(), { src: `assets/train/${name}.webp` });
    const seat = await loadCabin('oak', picture, false, { wall: true, table: true }, true);
    const frost = seat.plates[0];
    expect(frost.className).toBe('trainwin__frost');
    for (const dark of [0, 0.5, 0.9, 0.95, 1, 0.95, 0.9, 0.5, 0]) {
      seat.dim(dark);
      expect(Number(frost.style.opacity)).toBeCloseTo(0.67 - 0.36 * dark);
    }
    expect(drawn.some((d) => d.name === 'frost')).toBe(false);
  });

  it('draws a cottage in one pass and falls back to its ordinary windows if the extra texture fails', async () => {
    const { raiseHomes } = await import('../site/js/train/homes.js');
    const { first, count, detail, soffits } = raiseHomes('norway').runs.redhouse;
    expect(soffits).toBeGreaterThan(0);
    for (const missing of [false, true]) {
      HTMLImageElement.prototype.decode = async function () {
        if (missing && this.src.endsWith('/cottage-rooms.webp')) throw new Error('missing');
      };
      const view = await engine.createTrain(host(), { route: 'norway', from: 4060, winter: false });
      const gl = contexts.at(-1);
      gl.nearDraws.length = 0;
      beat(16);
      const extra = missing ? soffits : detail;
      expect(gl.nearDraws).toEqual([[missing ? 1 : 3, first - extra, count + extra]]);
      view.stop();
    }
  });

  it('starts with the ordinary windows within two seconds if the cottage download stalls', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      HTMLImageElement.prototype.decode = async function () {
        if (this.src.endsWith('/cottage-rooms.webp')) return new Promise(() => {});
      };
      const ready = engine.createTrain(host(), { route: 'norway', from: 4060, winter: false });
      await vi.advanceTimersByTimeAsync(2000);
      const view = await ready;
      beat(16);
      expect(contexts.at(-1).nearDraws[0][0]).toBe(1);
      view.stop();
    } finally { vi.useRealTimers(); }
  });

  it('can still show the view if the optional glass pictures fail', async () => {
    HTMLImageElement.prototype.decode = async function () {
      if (/cabin-(glass|frost|sheen)/.test(this.src)) throw new Error('missing');
    };
    const view = await engine.createTrain(host(), { route: 'norway', winter: true, light: 'night' });
    expect(view.cabin).toBe('oak');
    expect(view.el.querySelector('.trainwin__frost')).toBeNull();
    expect(drawn.some((d) => d.name === 'glass' || d.name === 'sheen')).toBe(false);
    view.stop();
  });

  it('puts both wall lights on one switch, and leaves the table lamp its own', async () => {
    // Stay in open water by the harbour so a tunnel cannot repaint the cabin mid-check.
    const v = await engine.createTrain(host(), { route: 'norway', cabin: 'dining', touch: true, light: 'night', from: 22796 });
    expect(v.cabin).toBe('dining');
    const [left, right, table] = lamps(v);
    expect(last(true).map((d) => d.name)).toEqual(['dining-night', 'dining-lit-wall', 'dining-lit-table']);
    v.tap(left);
    for (let t = 0; t < 60; t++) beat(t * 16);
    expect([left, right, table].map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
    expect(last(true).map((d) => d.name)).toEqual(['dining-night', 'dining-lit-table']);
    v.tap(right); v.tap(table);
    for (let t = 60; t < 120; t++) beat(t * 16);
    expect([left, right, table].map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false']);
    expect(last(true).map((d) => d.name)).toEqual(['dining-night', 'dining-lit-wall']);
    // Once a lamp has settled the plates are left alone.
    const n = drawn.length;
    for (let t = 120; t < 180; t++) beat(t * 16);
    expect(drawn.length).toBe(n);
    v.tap(v.el); v.tap(null); // the window itself is no lamp
    beat(3000);
    expect(drawn.length).toBe(n);
    v.stop();
  });

  it('puts the lamps out at ten in the short day and lights them at five, all together, and leaves alone one that is tapped in between', async () => {
    const { DAY_LONG, lampsDue } = await import('../site/js/train/light.js'), start = Math.ceil(1.8e12 / DAY_LONG) * DAY_LONG;
    const at = (hour) => new Date(start + (hour - 6) / 24 * DAY_LONG); // the short day's sun rises at six
    expect([4.9, 5.1, 12, 21.9, 22.1, 28].map((h) => lampsDue('cycle', at(h)))).toEqual([false, true, true, true, false, false]);
    expect(['real', 'night'].map((light) => lampsDue(light, at(0)))).toEqual([true, true]);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let t = 1e6; // later than the first frame, which goes by the real clock
      const ride = async (more) => { const v = await engine.createTrain(host(), { route: 'norway', cabin: 'dining', touch: true, ...more }); beat(t += 16); return v; };
      const lit = (v, hour) => { if (hour) vi.setSystemTime(at(hour)); for (let i = 0; i < 40; i++) beat(t += 16); return lamps(v).map((b) => b.getAttribute('aria-pressed') === 'true'); };
      vi.setSystemTime(at(21.9));
      const v = await ride({ light: 'cycle' });
      expect(lit(v)).toEqual([true, true, true]);
      vi.setSystemTime(at(22.1)); beat(t += 16);
      const fading = last(true).filter((d) => /-lit-/.test(d.name)); // with the same quick fade as a tap
      expect(fading).toHaveLength(2);
      for (const d of fading) { expect(d.alpha).toBeGreaterThan(0.5); expect(d.alpha).toBeLessThan(1); }
      expect(lit(v)).toEqual([false, false, false]);
      expect(last(true).map((d) => d.name)).toEqual(['dining-night']);
      expect(last(true).map((d) => d.name)).toEqual(['dining-night']);
      v.tap(lamps(v)[2]); // someone reading late
      expect(lit(v, 23)).toEqual([false, false, true]);
      expect(lit(v, 28.9)).toEqual([false, false, true]);
      expect(lit(v, 29.1)).toEqual([true, true, true]);
      v.tap(lamps(v)[0]);
      expect(lit(v, 45.9)).toEqual([false, false, true]);
      expect(lit(v, 46.1)).toEqual([false, false, false]);
      // Always night: there is no hour to it, and they burn.
      v.setLight('night');
      expect(lit(v)).toEqual([true, true, true]);
      v.stop();
      // Whoever sits down in the small hours finds them out, but for the preview in the settings.
      const late = await ride({ light: 'cycle' });
      expect(lit(late)).toEqual([false, false, false]);
      late.stop();
      const shown = await ride({ light: 'cycle', tour: 0 });
      expect(lit(shown)).toEqual([true, true, true]);
      shown.stop();
      // Where nothing moves, a frame a minute: the lamps are out in the very next.
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      vi.setSystemTime(at(21.9));
      let again; vi.stubGlobal('setInterval', (f) => { again = f; return 1; });
      const calm = await ride({ light: 'cycle' });
      vi.setSystemTime(at(22.1)); again();
      expect(last(true).map((d) => d.name)).toEqual(['dining-night']);
      expect(lit(calm)).toEqual([false, false, false]);
      calm.stop();
    } finally { vi.useRealTimers(); }
  });

  it('holds the light from outside back only round a lamp that burns', async () => {
    const v = await engine.createTrain(host(), { route: 'norway', winter: false, cabin: 'dining', touch: true, light: 'real', loc: { lat: 0, lon: 180 - (Date.now() / 86400000 % 1) * 360 }, from: 51648 });
    const [wall, , table] = lamps(v);
    let t = 0;
    const settle = () => { for (let i = 0; i < 120; i++) beat(t += 16); return thrown.slice(thrown.lastIndexOf('all')); };
    expect(settle()).toEqual(['all', 'pool 1', 'pool 1']);
    v.tap(wall);
    expect(settle()).toEqual(['all', 'pool 1']);
    v.tap(table);
    expect(settle()).toEqual(['all']);
    v.tap(wall); v.tap(table);
    expect(settle()).toEqual(['all', 'pool 1', 'pool 1']);
    const n = thrown.length;
    settle();
    expect(thrown.length).toBe(n); // and it is left alone in between
    v.stop();
  });

  it('shows a lamp switched in a view that stands still at once, in all that it lights', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const now = () => thrown.slice(thrown.lastIndexOf('all'));
    const noon = await engine.createTrain(host(), { route: 'norway', winter: false, cabin: 'dining', touch: true, light: 'real', loc: { lat: 0, lon: 180 - (Date.now() / 86400000 % 1) * 360 }, from: 51648 });
    expect(now()).toEqual(['all', 'pool 1', 'pool 1']);
    noon.tap(lamps(noon)[0]);
    expect(now()).toEqual(['all', 'pool 1']);
    noon.stop();
    // The moon's light lies over the table lamp's, and has a picture for it lit and one for it not.
    const moonlit = () => drawn.filter((d) => d.name === 'dining-moon').slice(-2).map((d) => d.alpha);
    const night = await engine.createTrain(host(), { route: 'norway', winter: false, cabin: 'dining', touch: true, light: 'night', from: 15888 });
    expect(moonlit()).toEqual([0, 1]);
    night.tap(lamps(night)[2]);
    expect(moonlit()).toEqual([1, 0]);
    night.stop();
  });

  it('releases a superseded seat before the next swipe lands, keeping the live cabin intact', async () => {
    const v = await engine.createTrain(host(), { route: 'norway', cabin: 'oak' });
    const first = await v.fetchCabin('dining');
    const loading = v.fetchCabin('heritage');
    expect(first.kept.every((p) => !p.width)).toBe(true);
    v.sit(first);
    expect(v.cabin).toBe('oak');
    const second = await loading;
    expect(second.kept.every((p) => p.width > 0)).toBe(true);
    v.stop();
    expect(second.kept.every((p) => !p.width)).toBe(true);
  });

  it('keeps the lamps as they were when the cabin changes, and stays put when one will not load', async () => {
    const v = await engine.createTrain(host(), { route: 'norway', cabin: 'dining', touch: true, light: 'night' });
    v.tap(lamps(v)[2]);
    const next = await v.fetchCabin('heritage');
    v.sit(next);
    expect(v.cabin).toBe('heritage');
    expect(lamps(v).map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false']);
    expect(v.el.querySelectorAll('.trainwin__cabin--tunnel')).toHaveLength(1);
    expect(v.el.querySelectorAll('.trainwin__cabin')).toHaveLength(21);
    expect(last(true).map((d) => d.name)).toEqual(['heritage-night', 'heritage-lit-wall']);
    HTMLImageElement.prototype.decode = async () => { throw new Error('gone'); };
    expect(await v.fetchCabin('dining')).toBeNull();
    const plates = [...v.el.querySelectorAll('.trainwin__cabin')];
    v.stop();
    expect(plates.every(c => c.width === 0)).toBe(true);
    v.sit(next); // a swipe that lands after the view has gone
    expect(live()).toBe(0);
  });

  it('rocks the room over a view that lies still, with no edge of either ever showing, and not where motion is unwelcome', async () => {
    const { FARTHEST } = await import('../site/js/train/ride.js'), { CABINS } = await import('../site/js/train/cabins.js');
    const REST = 'translate(0.000px, 0.000px)', part = (v, name) => v.el.querySelector(`.trainwin__${name}`).style;
    for (const [w, h] of [[1920, 1040], [1920, 1080], [1024, 768]]) for (const cabin of Object.keys(CABINS)) {
      vi.stubGlobal('innerWidth', w); vi.stubGlobal('innerHeight', h);
      const v = await engine.createTrain(host(), { route: 'norway', cabin, light: 'night', from: 51648 });
      const seen = new Set();
      for (let t = 1; t < 90; t++) { beat(t * 16); seen.add(part(v, 'stage').transform); }
      expect(seen.size).toBeGreaterThan(80);
      expect([...seen].every((s) => /^translate\(-?[\d.]+px, -?[\d.]+px\)$/.test(s))).toBe(true); // to lean or turn it costs a board five frames in sixty
      expect(part(v, 'view').transform).toBe('');
      const box = (name) => ['left', 'top', 'width', 'height'].map((k) => parseFloat(part(v, name)[k]));
      const [x, y, wide, tall] = box('stage'), far = FARTHEST.map((f) => f * wide);
      expect(Math.max(x + far[0], y + far[1])).toBeLessThan(0);
      expect(x + wide - far[0]).toBeGreaterThan(w); expect(y + tall - far[1]).toBeGreaterThan(h);
      const [cx, cy, cw, ch] = box('view'), [l, t, r, b] = CABINS[cabin].glass;
      // The glass rides with the room. Texture coordinates start at the
      // bottom, while the stage translation is measured from the top.
      const [dx, dy] = part(v, 'stage').transform.match(/-?[\d.]+/g).map(Number);
      const [u, vUp] = contexts.at(-1).values.uPane;
      expect(u * cw).toBeCloseTo(dx, 3);
      expect(-vUp * ch).toBeCloseTo(dy, 3);
      expect(cx).toBeLessThan(x + l * wide - far[0]); expect(cy).toBeLessThan(y + t * tall - far[1]);
      expect(cx + cw).toBeGreaterThan(x + r * wide + far[0]); expect(cy + ch).toBeGreaterThan(y + b * tall + far[1]);
      v.stop();
    }
    const calm = await engine.createTrain(host(), { route: 'norway', light: 'night', from: 51648, sway: false });
    for (let t = 1; t < 60; t++) beat(t * 16);
    expect(part(calm, 'stage').transform.replaceAll('-', '')).toBe(REST);
    calm.stop();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const still = await engine.createTrain(host(), { route: 'norway', light: 'night' });
    expect(part(still, 'stage').transform.replaceAll('-', '')).toBe(REST);
    still.stop();
  });

  it('swings what hangs loose, each flower going with its stem, and none of it where motion is unwelcome', async () => {
    const all = (v) => [...v.el.querySelectorAll('.trainwin__cabin--loose')].map((c) => c.style.transform);
    const loose = (v) => all(v).slice(0, 6); // after them the cup
    const v = await engine.createTrain(host(), { route: 'norway', cabin: 'dining', light: 'night', from: 51648 });
    const at = [loose(v)];
    for (let t = 1; t < 90; t++) { beat(t * 16); if (t % 30 === 0) at.push(loose(v)); }
    expect(at[0]).toHaveLength(6);
    for (let i = 0; i < 6; i++) expect(new Set(at.map((a) => a[i])).size, `piece ${i}`).toBe(at.length);
    expect(at.at(-1)[0]).toMatch(/^translate\(0\.000%, 0\.000%\)/); // a tassel only turns
    expect(at.at(-1)[3]).not.toMatch(/^translate\(0\.000%/); // a flower is carried along too
    v.stop();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const still = await engine.createTrain(host(), { route: 'norway', cabin: 'dining', light: 'night' });
    expect(loose(still)).toEqual(Array(6).fill('translate(0.000%, 0.000%) rotate(0.00000rad)'));
    still.stop();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const calm = await engine.createTrain(host(), { route: 'norway', cabin: 'dining', light: 'night', from: 51648, sway: false });
    for (let t = 1; t < 60; t++) beat(t * 16);
    expect(loose(calm)).toEqual(Array(6).fill('translate(0.000%, 0.000%) rotate(0.00000rad)'));
    calm.setSway(true);
    for (let t = 60; t < 120; t++) beat(t * 16);
    expect(loose(calm)[0]).not.toMatch(/rotate\(-?0\.00000rad\)/);
    calm.stop();
  });

  it('laps the drink in the cup, its shine farther than the drink itself, and leans the steam', async () => {
    const cup = (v) => [...v.el.querySelectorAll('.trainwin__cabin--loose')].slice(-4).map((c) => c.style.transform);
    const turn = (s) => Number(/rotate\((-?[\d.]+)rad/.exec(s)[1]), lean = (v) => Number(/skewX\((-?[\d.]+)deg/.exec(v.el.querySelector('.trainwin__steam').style.transform)[1]);
    const { CABINS } = await import('../site/js/train/cabins.js');
    for (const cabin of Object.keys(CABINS)) {
      const v = await engine.createTrain(host(), { route: 'norway', cabin, light: 'day', from: 47330 }); // a joint in the track just ahead
      const most = [0, 0], leans = new Set();
      for (let t = 1; t < 400; t++) {
        beat(t * 16);
        const [inside, drink, shine, front] = cup(v);
        expect([inside, front]).toEqual(['', '']); // the cup itself stands
        [drink, shine].forEach((s, i) => { most[i] = Math.max(most[i], Math.abs(turn(s))); });
        leans.add(lean(v));
      }
      expect(most[0], cabin).toBeGreaterThan(0.03); expect(most[0], cabin).toBeLessThan(0.075);
      expect(most[1]).toBeGreaterThan(1.5 * most[0]);
      expect(leans.size).toBeGreaterThan(50); expect(Math.max(...[...leans].map(Math.abs))).toBeLessThan(10);
      v.stop();
      const calm = await engine.createTrain(host(), { route: 'norway', cabin, light: 'day', from: 47330, sway: false });
      for (let t = 1; t < 200; t++) beat(t * 16);
      expect(cup(calm).slice(1, 3).map((s) => Math.abs(turn(s)))).toEqual([0, 0]);
      expect(Math.abs(lean(calm))).toBe(0);
      calm.stop();
    }
  });

  it('shows the moon in the drink while the lamps are off, and hardly at all once one burns', async () => {
    for (const cabin of ['oak', 'heritage']) {
      const v = await engine.createTrain(host(), { route: 'norway', cabin, light: 'night', touch: true });
      for (let t = 1; t < 5; t++) beat(t * 16);
      const pale = () => drawn.filter((d) => d.name === `${cabin}-cup` && Math.abs(d.alpha - 0.15) < 1e-9).length;
      expect(pale(), cabin).toBeGreaterThan(0);
      const [wall, , table] = v.el.querySelectorAll('.trainwin__lamp');
      v.tap(wall); v.tap(table);
      for (let t = 5; t < 60; t++) beat(t * 16);
      drawn.length = 0;
      v.tap(table); beat(60 * 16); // the first of it coming on: the moon still nearly whole
      const now = drawn.filter((d) => d.name === `${cabin}-cup` && d.alpha > 0.5 && d.alpha < 1);
      expect(now.length, cabin).toBeGreaterThan(0);
      v.tap(table); v.tap(wall); v.stop();
    }
  });

  it('is touched by what passes outside: tree shadows by day, the northern lights by night', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(63 / 600); // a bright spell of the aurora
    const pieces = (v) => [...v.el.querySelectorAll('.trainwin__cabin--cast')];
    for (const light of ['real', 'night']) {
      // Noon by the board's own sun, in the middle of a wood.
      const v = await engine.createTrain(host(), { route: 'norway', winter: false, light, loc: { lat: 0, lon: 180 - (Date.now() / 86400000 % 1) * 360 }, from: 51648 });
      const seen = new Set();
      let unseen = 0;
      for (let t = 0; t < 1500; t++) { beat(t * 16); seen.add(pieces(v).map((c) => c.style.opacity).join()); unseen += pieces(v).filter((c) => c.style.visibility !== (Number(c.style.opacity) > 0 ? 'visible' : 'hidden')).length; }
      const all = [...seen].flatMap((s) => s.split(',').map(Number));
      expect(seen.size, light).toBeGreaterThan(20);
      expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...all)).toBeLessThan(0.7);
      // main.css hides these until told otherwise, so an empty value would leave them unseen.
      expect(unseen).toBe(0);
      v.stop();
    }
  });

  it('shades both sides of the cabin when the cutting fills the window', async () => {
    const view = await engine.createTrain(host(), { route: 'norway', winter: false, tour: 0, from: 20862 });
    const sides = [...view.el.querySelectorAll('.trainwin__cabin--cast')];
    expect(sides).toHaveLength(6);
    for (const part of sides) expect(Number(part.style.opacity)).toBeGreaterThan(0.18);
    view.stop();
  });

  it('hides the aurora cast in heavy snow and keeps it on a clear winter night', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(63 / 600);
    for (const [from, fall] of [[113485, 1], [35865, 0]]) {
      const view = await engine.createTrain(host(), { route: 'norway', from, winter: true, light: 'night' });
      beat(1000);
      expect(contexts.at(-1).values.uPane[2]).toBe(fall);
      const cast = [...view.el.querySelectorAll('.trainwin__cabin--cast')];
      expect(cast.length).toBeGreaterThan(0);
      expect(cast.some(c => c.style.visibility === 'visible')).toBe(fall === 0);
      view.stop();
    }
  });

  it('lies in moonlight that a passing tree crosses, and only by night', async () => {
    const weather = vi.spyOn(Math, 'random').mockReturnValue(63 / 600); // clear sky for the birches
    const beams = (v) => [...v.el.querySelectorAll('.trainwin__cabin--moon')].map((c) => (c.style.visibility === 'visible' ? Number(c.style.opacity) : 0));
    const v = await engine.createTrain(host(), { route: 'norway', winter: false, light: 'night', from: 15888 }); // three birches by the line
    const table = [];
    for (let t = 0; t < 400; t++) { beat(t * 16); table.push(beams(v)); }
    v.stop();
    const all = table.flat();
    expect(Math.min(...all)).toBeLessThan(0.15);
    expect(Math.max(...all)).toBeGreaterThan(0.9);
    // It crosses the table rather than blinking: the right is dark first, as the country goes by to the left.
    const first = (k) => { const i = table.findIndex((b) => b[k] > 0.8); return table.findIndex((b, j) => j > i && b[k] < 0.4); };
    expect(first(6)).toBeGreaterThan(0);
    expect(first(0)).toBeGreaterThan(first(6));
    // Nor does any of it go out between one frame and the next.
    for (let j = 60; j < table.length; j++) table[j].forEach((b, k) => expect(Math.abs(b - table[j - 1][k])).toBeLessThan(0.25));
    // Behind a mountain or a cutting there is none, and a view that stands still knows it at once.
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    for (const [from, lit] of [[45600, false], [45700, false], [20868, false], [20876, true], [15888, true]]) {
      const held = await engine.createTrain(host(), { route: 'norway', winter: false, light: 'night', from });
      expect(beams(held).some((b) => b > 0.5), `at ${from}`).toBe(lit);
      held.stop();
    }
    weather.mockReturnValue(9 / 600); // same view, high cloud across the moon
    const cloudy = await engine.createTrain(host(), { route: 'norway', winter: false, light: 'night', from: 15888 });
    const dim = Math.max(...beams(cloudy));
    expect(dim).toBeGreaterThan(0);
    expect(dim).toBeLessThan(0.5);
    cloudy.stop();
    // Same unobstructed ridge, clear of cirrus at both times. A thick
    // summit bank hides the disc at first and then moves off it.
    for (const [clock, clear] of [[220, false], [597, true]]) {
      weather.mockReturnValue(clock / 600);
      const peak = await engine.createTrain(host(), { route: 'norway', winter: false, light: 'night', from: 59386 });
      const light = Math.max(...beams(peak));
      expect(contexts.at(-1).values.uMoon).toBeCloseTo(clear ? 1 : 0.03, 2);
      if (clear) expect(light).toBeGreaterThan(0.9);
      else expect(light).toBeLessThan(0.1);
      peak.stop();
    }
    weather.mockReturnValue(63 / 600);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const midday = { lat: 0, lon: 180 - (Date.now() / 86400000 % 1) * 360 };
    // So does one on the move that night comes to there.
    const late = await engine.createTrain(host(), { route: 'norway', winter: false, light: 'real', loc: midday, from: 45600 });
    beat(2e6); beat(2e6 + 16); late.setLight('night'); beat(2e6 + 32); beat(2e6 + 48);
    expect(Math.max(...beams(late))).toBeLessThan(0.1);
    late.stop();
    const noon = await engine.createTrain(host(), { route: 'norway', winter: false, light: 'real', loc: midday, from: 51648 });
    beat(1e6); beat(1e6 + 16);
    expect(beams(noon)).toEqual(Array(7).fill(0));
    noon.stop();
  });

  it('has no lamps to tap in the settings preview, where a tap closes it', async () => {
    const v = await engine.createTrain(host(), { route: 'norway', front: true, tour: 0 });
    expect(lamps(v)).toHaveLength(0);
    v.stop();
  });
});
