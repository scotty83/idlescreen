/**
 * @vitest-environment happy-dom
 *
 * The train window screensaver. The drawing itself needs a GPU and is judged by
 * eye; these hold what can go wrong without anyone looking: memory over days of
 * travel, the light following the sun, a slow board being let off, and the
 * screensaver putting it up, taking it down and falling back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildNoise, sampleNoise, SIZE } from '../site/js/train/noise.js';
import { createScenery, landHeight, isCorn, ROUTES, CARD_FLOATS, STAND_FLOATS, SOLID_TO } from '../site/js/train/scenery.js';
import { isWinter, sunAltitude, moodAt, lookFor } from '../site/js/train/light.js';
import { createPacer, PLAIN_STEPS } from '../site/js/train/pacer.js';
import { growTrees, TREE_FLOATS } from '../site/js/train/trees.js';
import { ATLAS, GLASS } from '../site/js/train/atlas.js';
import { TRAIN_SOURCES, SCREENSAVER_SOURCES, isLaunched, normalizeConfig } from '../site/js/config.js';
import { initScreensaver, setMode, shownSource } from '../site/js/screensaver.js';

const engine = vi.hoisted(() => ({ views: [], refuse: false, hold: null }));
vi.mock('../site/js/train/engine.js', () => ({
  createTrain: vi.fn(async (host, opts) => {
    if (engine.hold) await engine.hold;
    if (engine.refuse) return null;
    const view = { opts, live: true, stop: () => { view.live = false; } };
    engine.views.push(view);
    return view;
  }),
}));

const noise = buildNoise();

describe('the land', () => {
  it('tiles without a seam', () => {
    for (const v of [0.1, 0.37, 0.92]) {
      expect(sampleNoise(noise, 1 + 0.25, v)).toBeCloseTo(sampleNoise(noise, 0.25, v), 6);
      expect(Math.abs(sampleNoise(noise, 1 - 1e-4, v) - sampleNoise(noise, 1e-4, v))).toBeLessThan(0.02);
    }
    expect(noise.length).toBe(SIZE * SIZE * 4);
  });

  it('keeps open water in front of the far shore, and mountains behind it', () => {
    for (let x = 0; x < 60000; x += 530) {
      expect(landHeight(noise, x, 90)).toBeLessThan(0);
      expect(landHeight(noise, x, 5000)).toBeGreaterThan(50);
    }
  });
});

describe('the scenery', () => {
  for (const route of Object.keys(ROUTES)) {
    it(`${route}: the same stretch of line looks the same, however you arrive`, () => {
      const a = createScenery(route, noise), b = createScenery(route, noise);
      for (let x = 50000; x <= 52000; x += 20) a.update(x);
      b.update(52000);
      expect(a.view.cardCount).toBe(b.view.cardCount);
      expect(a.view.cardCount).toBeGreaterThan(0);
      expect([...a.view.cards.slice(0, a.view.cardCount * CARD_FLOATS)]).toEqual([...b.view.cards.slice(0, b.view.cardCount * CARD_FLOATS)]);
    });

    it(`${route}: a week of travel holds no more than the first kilometre did`, () => {
      const s = createScenery(route, noise);
      for (let x = 0; x < 3000; x += 20) s.update(x);
      const early = s.cellsHeld();
      for (let far = 1e6; far <= 7e6; far += 1e6) for (let x = far; x < far + 3000; x += 20) s.update(x);
      expect(s.cellsHeld()).toBeLessThanOrEqual(early + 4);
      // And the numbers handed to the GPU stay small enough to stay sharp.
      for (let i = 0; i < s.view.cardCount; i++) expect(Math.abs(s.view.cards[i * CARD_FLOATS])).toBeLessThan(6000);
    });

    it(`${route}: draws back to front, and nothing regular close enough to strobe`, () => {
      const s = createScenery(route, noise);
      for (let x = 0; x < 20000; x += 20) {
        s.update(x);
        let last = Infinity;
        for (let i = 0; i < s.view.cardCount; i++) {
          const d = s.view.cards[i * CARD_FLOATS + 2];
          expect(d).toBeLessThanOrEqual(last);
          last = d;
        }
        expect(last).toBeGreaterThanOrEqual(30);
      }
    });
  }

  it('plants more corn than wheat, but not only corn', () => {
    const corn = Array.from({ length: 400 }, (_, i) => isCorn(i - 200)).filter(Boolean).length;
    expect(corn).toBeGreaterThan(200);
    expect(corn).toBeLessThan(360);
  });

  it('every picture sits inside its sheet, and the glass inside the plate', () => {
    for (const sheet of Object.values(ATLAS)) for (const [x, y, w, h] of Object.values(sheet)) {
      expect(x >= 0 && y >= 0 && x + w <= 1 && y + h <= 1).toBe(true);
    }
    expect(GLASS[0] < GLASS[2] && GLASS[1] < GLASS[3]).toBe(true);
  });
});

describe('the light', () => {
  it('knows where the sun is', () => {
    // New York: solar noon in midsummer is 90 - 40.7 + 23.4; midwinter, minus.
    expect(sunAltitude(new Date('2026-06-21T16:58:00Z'), 40.7, -74)).toBeCloseTo(72.7, 0);
    expect(sunAltitude(new Date('2026-12-21T16:54:00Z'), 40.7, -74)).toBeCloseTo(25.9, 0);
    // Sunset there on 25 December 2026 is 4:34 pm: the centre at about -0.8.
    expect(Math.abs(sunAltitude(new Date('2026-12-25T21:34:00Z'), 40.7, -74) + 0.8)).toBeLessThan(0.7);
  });

  it('blends three looks that always add up', () => {
    for (let a = -90; a <= 90; a += 1) {
      const m = moodAt(a);
      expect(m.day + m.gold + m.night).toBeCloseTo(1, 9);
      expect(Math.min(m.day, m.gold, m.night)).toBeGreaterThanOrEqual(0);
    }
    expect(moodAt(40).day).toBe(1);
    expect(moodAt(2).gold).toBe(1);
    expect(moodAt(-20).night).toBe(1);
    expect(lookFor('norway', moodAt(40)).lit).toBe(0); // windows are dark by day
    expect(lookFor('midwest', moodAt(-20)).lit).toBe(1);
  });
});

describe('the pace', () => {
  const run = (pacer, ms, gap, from = 0) => {
    const seen = [];
    for (let t = from; t < from + ms; t += gap) seen.push(pacer.tick(t));
    return seen;
  };

  it('draws every refresh at full size on a board that keeps up', () => {
    const p = createPacer();
    const seen = run(p, 60000, 1000 / 60);
    expect(seen.every((v) => v === 'draw')).toBe(true);
    expect(p.scale).toBe(1);
    expect(p.stats().fps).toBeCloseTo(60, 0);
  });

  it('rides out the odd stall', () => {
    const p = createPacer();
    let t = 0;
    for (let i = 0; i < 6000; i++) p.tick(t += i % 40 === 0 ? 120 : 1000 / 60);
    expect(p.stats().step).toBe(0);
  });

  it('drops pixels, then settles at 30 a second', () => {
    const p = createPacer();
    let t = 0, step = 0;
    // This board manages 30: every full-rate frame takes two refreshes.
    while (t < 60000) { p.tick(t); t += PLAIN_STEPS[p.stats().step].rate === 60 ? 33.4 : 1000 / 60; step = Math.max(step, p.stats().step); }
    expect(step).toBe(2);
    expect(PLAIN_STEPS[2].rate).toBe(30);
    expect(p.stats().fps).toBeCloseTo(30, 0);
  });

  it.each([[120, 60, 0], [90, 60, 0], [75, 60, 0], [50, 50, 0], [30, 30, 2], [24, 24, 3]])('on a %i Hz screen draws %i a second, at step %i', (hz, want, step) => {
    const p = createPacer();
    const seen = run(p, 90000, 1000 / hz);
    expect(seen).not.toContain('fail');
    expect(p.stats().step).toBe(step);
    expect(Math.abs(p.stats().fps - want)).toBeLessThan(want * 0.04);
  });

  it('holds on at every steady refresh from 24 to 144 Hz, and lets 20 go', () => {
    for (let hz = 24; hz <= 144; hz++) {
      const p = createPacer();
      expect(run(p, 120000, 1000 / hz), `${hz} Hz`).not.toContain('fail');
      expect(p.stats().fps, `${hz} Hz`).toBeGreaterThan(22);
    }
    expect(run(createPacer(), 120000, 50)).toContain('fail');
  });

  it('starts sharper on a dense screen, and gives that up first', () => {
    expect(createPacer(1).scale).toBe(1);
    const p = createPacer(1.5), seen = new Set();
    for (let t = 0; t < 40000; t += 1000 / 30) { p.tick(t); seen.add(p.scale); }
    expect([...seen].slice(0, 3)).toEqual([1.5, 1.25, 1]);
    expect(run(createPacer(1.5), 60000, 1000 / 60)).not.toContain('skip');
  });

  // The Desk Pro G2's own pattern: every 8 s its timer crosses the panel's, and
  // about eleven frames in a row take two refreshes.
  const crossing = (p, ms) => {
    let t = 0; const drawn = [];
    while (t < ms) { if (p.tick(t) === 'draw') drawn.push(t); t += p.stats().step === 0 && !p.stats().even && t % 8000 > 7500 ? 1000 / 30 : 1000 / 60; }
    return drawn;
  };
  it('settles at an even 30, just as sharp, on a board whose timer beats against its panel', () => {
    const p = createPacer(1.5), drawn = crossing(p, 60000);
    expect(p.stats()).toMatchObject({ even: true, step: 0 });
    expect(p.scale).toBe(1.5);
    const late = drawn.filter((t) => t > 30000);
    expect(late.slice(1).every((t, i) => Math.abs(t - late[i] - 1000 / 30) < 0.01)).toBe(true);
  });
  it('starts there when told the board needs it, and still gives up pixels if it must', () => {
    const p = createPacer(1.5, true);
    expect(run(p, 20000, 1000 / 60).filter((v) => v === 'draw').length).toBeLessThan(610);
    expect(p.stats().step).toBe(0);
    run(p, 60000, 1000 / 24);
    const q = createPacer(1.5, true);
    for (let t = 0; t < 60000; t += 50) q.tick(t);
    expect(q.scale).toBeLessThan(1.5);
  });
  it('is not talked into it by one busy moment, or by odd late frames', () => {
    const p = createPacer(1.5);
    let t = 0;
    for (let i = 0; i < 7200; i++) p.tick(t += (i > 900 && i < 912) || i % 45 === 0 ? 1000 / 30 : 1000 / 60);
    expect(p.stats()).toMatchObject({ even: false, step: 0 });
  });

  it('gives up on a board that cannot manage even that', () => {
    expect(run(createPacer(), 120000, 90)).toContain('fail');
    expect(run(createPacer(), 120000, 1100)).toContain('fail');
    const p = createPacer(), seen = [];
    for (let i = 0, t = 0; i < 60; i++) seen.push(p.tick(t += i % 2 ? 870 : 1130));
    expect(seen).toContain('fail');
  });

  it('does not count time spent hidden against the board', () => {
    const p = createPacer();
    let t = 0;
    for (let i = 0; i < 40; i++) { for (let k = 0; k < 60; k++) p.tick(t += 1000 / 60); t += 5000; }
    expect(p.stats().step).toBe(0);
  });
});

describe('winter in Norway', () => {
  it('runs from the middle of November to the end of March', () => {
    const on = (m, d) => isWinter(new Date(2026, m - 1, d));
    expect([on(11, 14), on(11, 15), on(12, 25), on(3, 31), on(4, 1), on(7, 1)]).toEqual([false, true, true, true, false, false]);
  });

  it('draws every tree and house of the summer in its winter form, in the same place', () => {
    const noise = buildNoise(), [a, b] = [false, true].map((w) => createScenery('norway', noise, w));
    a.update(50000); b.update(50000);
    expect(b.view.cardCount).toBe(a.view.cardCount);
    for (let i = 0; i < a.view.cardCount; i++) expect(b.view.cards[i * CARD_FLOATS + 2]).toBe(a.view.cards[i * CARD_FLOATS + 2]);
  });
});

describe('beta gating', () => {
  it('is a known source everywhere and offered on staging only', () => {
    for (const id of Object.keys(TRAIN_SOURCES)) {
      expect(SCREENSAVER_SOURCES).toContain(id);
      expect(isLaunched(id, 'beta.idlescreen.app')).toBe(true);
      expect(isLaunched(id, 'idlescreen.app')).toBe(false);
      expect(normalizeConfig({ screensaver: { source: id } }).screensaver.source).toBe(id);
    }
  });

  it('a beta config that reaches production shows Art', () => {
    vi.stubGlobal('location', { hostname: 'idlescreen.app' });
    expect(normalizeConfig({ screensaver: { source: 'trainnorway' } }).screensaver.source).toBe('art');
    vi.unstubAllGlobals();
  });
});

describe('as a screensaver', () => {
  const TRAIN = { screensaver: { source: 'trainnorway', strip: true }, art: { every: 30 }, loc: { lat: 40, lon: -74 } };
  const CLOCK = { screensaver: { source: 'clock', strip: true } };
  const live = () => engine.views.filter((v) => v.live).length;
  const flush = async () => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1); };

  beforeEach(async () => {
    await import('../site/js/train/engine.js');
    vi.useFakeTimers();
    Object.assign(engine, { views: [], refuse: false, hold: null });
    vi.stubGlobal('Image', class { set src(v) { queueMicrotask(() => this.onload?.()); } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    document.body.innerHTML = '<section id="grid"></section><section id="ambient" hidden><div id="backdrop" hidden></div><div id="slideshow"></div><div id="clockface" hidden></div><div id="strip"></div></section>';
    initScreensaver({ photos: async () => [{ img: 'https://x.test/a.jpg', title: 'A' }, { img: 'https://x.test/b.jpg', title: 'B' }], backdrops: async () => [] });
  });
  afterEach(() => { setMode('dashboard', CLOCK); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('goes up once, stays up through the minute calls, and stops with ambient', async () => {
    setMode('ambient', TRAIN); setMode('ambient', TRAIN);
    await flush();
    setMode('ambient', TRAIN);
    await flush();
    expect(shownSource()).toBe('trainnorway');
    expect(engine.views).toHaveLength(1);
    expect(engine.views[0].opts).toMatchObject({ route: 'norway', loc: TRAIN.loc });
    setMode('dashboard', TRAIN);
    expect(live()).toBe(0);
  });

  it('never leaves a view running behind the dashboard when it arrives late', async () => {
    let go; engine.hold = new Promise((r) => { go = r; });
    setMode('ambient', TRAIN);
    await flush();
    setMode('dashboard', TRAIN);
    go();
    await flush();
    expect(live()).toBe(0);
    expect(shownSource()).toBe(null);
  });

  it('gives the glass to a clock picked in its place, and to the other route', async () => {
    setMode('ambient', TRAIN); await flush();
    setMode('ambient', { ...TRAIN, screensaver: { source: 'trainmidwest', strip: true } }); await flush();
    expect(live()).toBe(1);
    expect(engine.views.at(-1).opts.route).toBe('midwest');
    setMode('ambient', CLOCK); await flush();
    expect(live()).toBe(0);
    expect(shownSource()).toBe('clock');
  });

  it('falls back to Art on a board that cannot show it', async () => {
    engine.refuse = true;
    setMode('ambient', TRAIN); await flush();
    expect(shownSource()).toBe('art');
  });

  it('hands the screen to Art when the view has to stop mid-run', async () => {
    setMode('ambient', TRAIN); await flush();
    engine.refuse = true;
    engine.views[0].live = false;
    engine.views[0].opts.onFail('too slow');
    await flush();
    expect(shownSource()).toBe('art');
    expect(document.querySelector('#slideshow').hidden).toBe(false);
  });

  it('replaces the Big clock that covered a slow start', async () => {
    let go; engine.hold = new Promise((r) => { go = r; });
    setMode('ambient', TRAIN);
    await vi.advanceTimersByTimeAsync(11000);
    expect(shownSource()).toBe('clock');
    go(); await flush();
    expect(shownSource()).toBe('trainnorway');
    expect(document.querySelector('#clockface').hidden).toBe(true);
  });
});

describe('the 3D trees', () => {
  const all = [['norway', false], ['norway', true], ['midwest', false]].map(([route, winter]) => ({ route, winter, set: growTrees(route, winter) }));

  it('are whole: every corner is a number, every face points at a corner, each about a unit tall', () => {
    for (const { set } of all) for (const [name, { at, index }] of Object.entries(set)) {
      const n = at.length / TREE_FLOATS;
      expect(at.every(Number.isFinite), name).toBe(true);
      expect(index.length % 3, name).toBe(0);
      expect(index.reduce((a, b) => Math.max(a, b), 0), name).toBeLessThan(n);
      let top = 0;
      for (let i = 1; i < at.length; i += TREE_FLOATS) top = Math.max(top, at[i]);
      expect(top, name).toBeGreaterThan(0.8);
      expect(top, name).toBeLessThan(1.35);
    }
  });

  it('grow the same every time', () => {
    expect(growTrees('norway').near1.at).toEqual(all[0].set.near1.at);
  });

  it('stand wherever the scenery puts a near tree, and nowhere it has a picture for the far ones', () => {
    const noise = buildNoise();
    for (const { route, winter, set } of all) {
      const s = createScenery(route, noise, winter, Object.keys(set));
      let stood = 0;
      for (let x = 20000; x < 26000; x += 400) {
        s.update(x);
        for (const { name, from, count } of s.view.runs) {
          expect(set[name]).toBeDefined();
          stood += count;
          for (let i = from; i < from + count; i++) expect(s.view.stands[i * STAND_FLOATS + 2]).toBeLessThan(SOLID_TO);
        }
        const last = s.view.runs.at(-1);
        if (last) expect((last.from + last.count) * STAND_FLOATS).toBeLessThanOrEqual(s.view.stands.length);
      }
      expect(stood).toBeGreaterThan(0);
    }
  });
});
