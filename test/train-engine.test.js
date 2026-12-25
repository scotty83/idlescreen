/**
 * @vitest-environment happy-dom
 *
 * The train view's life, with a stand-in GPU: which of two views draws, and
 * that every way out of one gives its context back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let contexts;
function fakeGl(canvas) {
  const gl = { canvas, lost: false };
  const special = {
    getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext: () => { gl.lost = true; } } : null),
    getParameter: () => 'Fake GPU', getProgramParameter: (p, k) => (k === 'ACTIVE_UNIFORMS' ? 0 : true),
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

let engine, frames;
const live = () => contexts.filter((g) => !g.lost).length;
const beat = (now) => { const run = [...frames.values()]; frames.clear(); run.forEach((f) => f(now)); return run.length; };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => { queueMicrotask(r); }); await new Promise((r) => { setTimeout(r, 0); }); };
const host = () => document.body.appendChild(document.createElement('section'));

beforeEach(async () => {
  contexts = []; frames = new Map();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (f) => { frames.set(++id, f); return id; });
  vi.stubGlobal('cancelAnimationFrame', (i) => frames.delete(i));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  HTMLImageElement.prototype.decode = async () => {};
  HTMLCanvasElement.prototype.getContext = function () { const g = fakeGl(this); contexts.push(g); return g; };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  engine = await import('../site/js/train/engine.js');
  document.body.innerHTML = '';
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a train view', () => {
  it('the preview goes on drawing when a screensaver starts underneath it', async () => {
    const top = host(), below = host();
    const preview = await engine.createTrain(top, { route: 'midwest', front: true, tour: 0 });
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

  it('a context lost while the pictures are still coming answers null and tells nobody else', async () => {
    let go; HTMLImageElement.prototype.decode = () => new Promise((r) => { go = [...(go ?? []), r]; });
    const onFail = vi.fn(), h = host();
    const born = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    const pending = engine.createTrain(h, { route: 'norway', onFail });
    born.mock.contexts[0].dispatchEvent(new Event('webglcontextlost'));
    go.forEach((r) => r());
    expect(await pending).toBeNull();
    expect(onFail).not.toHaveBeenCalled();
    expect(live()).toBe(0);
    expect(engine.trainBlocked()).toBeNull(); // one loss is not a verdict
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

  it('every spacing of the land grid divides the distance it wraps at', () => {
    for (let least = 0.3; least < 20; least *= 1.01) {
      const gap = engine.gridSpacing(least);
      expect(gap).toBeGreaterThanOrEqual(least);
      expect(gap).toBeLessThan(least * 1.51);
      expect(engine.GRID_PERIOD % gap).toBe(0);
    }
  });

  it('a software renderer is turned away for good', async () => {
    HTMLCanvasElement.prototype.getContext = function () { const g = fakeGl(this); contexts.push(g); return new Proxy(g, { get: (t, k) => (k === 'getParameter' ? () => 'llvmpipe' : t[k]) }); };
    expect(await engine.createTrain(host(), { route: 'norway' })).toBeNull();
    expect(await engine.createTrain(host(), { route: 'norway' })).toBeNull();
    expect(contexts).toHaveLength(1);
    expect(live()).toBe(0);
  });
});
