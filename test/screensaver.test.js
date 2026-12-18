/**
 * @vitest-environment happy-dom
 *
 * The ambient engine, driven through its interface: main.js hands it a mode and
 * a config, and everything after that decision is its own. These are the parts
 * that used to be inline in the boot script and untestable there: the guard
 * that keeps two near-simultaneous enters from spawning a second slideshow, the
 * daily backdrop pick rolling over at local midnight, and the teardown that has
 * to stop a clock face still repainting a screen nobody can see.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initScreensaver, setMode, isAmbient, shownSource } from '../site/js/screensaver.js';
import { SWIPE_OUT_MS, SLIDESHOW_RETRY_MS, AMBIENT_LOAD_TIMEOUT_MS } from '../site/js/imageshow.js';
import { backdropDayIndex } from '../site/js/curated.js';

// Every slideshow engine the screensaver builds, and whether it is still
// running, so a test can say "exactly one live engine" rather than infer it.
// The real engine does all the work; only stop() is watched.
const { engines } = vi.hoisted(() => ({ engines: [] }));
vi.mock('../site/js/imageshow.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    createSlideshow: (...args) => {
      const engine = real.createSlideshow(...args);
      const record = { live: true };
      const stop = engine.stop;
      engine.stop = () => { record.live = false; stop(); };
      engines.push(record);
      return engine;
    },
  };
});
const liveEngines = () => engines.filter((e) => e.live).length;

const PHOTOS = [
  { img: 'https://x.test/p1.jpg', title: 'One' },
  { img: 'https://x.test/p2.jpg', title: 'Two' },
  { img: 'https://x.test/p3.jpg', title: 'Three' },
];

// Five, so a day-to-day step is unambiguous against the modulo.
const BACKDROPS = [1, 2, 3, 4, 5].map((n) => ({ img: `https://x.test/b${n}.jpg`, title: `B${n}` }));

const ART = { screensaver: { source: 'art', strip: true }, art: { every: 30 } };
const CLOCK = { screensaver: { source: 'clock', strip: true, backdrop: true } };
// Two distinct photo sources, for the lifecycle-generation guard: switching
// between them changes the ambient source while a manifest may be in flight.
const PHOTOS_CFG = { screensaver: { source: 'photos', strip: true }, photos: { album: 'A', every: 30 } };
const GDRIVE_CFG = { screensaver: { source: 'gdrivephotos', strip: true }, gdrivephotos: { album: 'B', every: 30 } };
// The curated Drive folder (CURATED_SOURCES), with Art's every set apart from
// its own so the fallback's interval is visibly Art's.
const LANDSCAPES_CFG = { screensaver: { source: 'landscapes', strip: true }, landscapes: { every: 30 }, art: { every: 45 } };

const PIECES = [
  { img: 'https://x.test/art1.jpg', title: 'Art one' },
  { img: 'https://x.test/art2.jpg', title: 'Art two' },
];

// index.html's ambient nodes, which the engine addresses by id.
function mountBoard() {
  document.body.className = '';
  document.body.innerHTML = `
    <section id="grid"></section>
    <section id="ambient" hidden>
      <div id="backdrop" hidden></div>
      <div id="slideshow"></div>
      <div id="clockface" hidden></div>
      <div id="strip"></div>
    </section>`;
}

const $ = (sel) => document.querySelector(sel);
const bgOf = (el) => el.style.backgroundImage;

// Let every pending microtask (the manifest await, the decode) settle without
// moving the fake clock.
const flush = () => vi.advanceTimersByTimeAsync(0);

// A promise the test resolves when it chooses, for driving an await gap.
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

// Every picture load, in order, and which of them fail: `isDead(url)` decides
// at the moment the src is set, so a test can kill links and heal them later.
// `isStalled(url)` is a request that never answers at all.
let loads = [];
let isDead = () => false;
let isStalled = () => false;
class StubImage {
  set src(v) {
    loads.push(v);
    if (isStalled(v)) return;
    const ok = !isDead(v);
    queueMicrotask(() => (ok ? this.onload?.() : this.onerror?.()));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  loads = [];
  isDead = () => false;
  isStalled = () => false;
  engines.length = 0;
  vi.stubGlobal('Image', StubImage);
  vi.spyOn(console, 'error').mockImplementation(() => {}); // the fallback logs; keep the run readable
  // A probe starts from a random picture; pinned here so a test knows which.
  vi.spyOn(Math, 'random').mockReturnValue(0);
  mountBoard();
});

afterEach(async () => {
  setMode('dashboard', ART); // release the engine's state between tests
  await flush();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.body.className = '';
});

describe('the mode the board is in', () => {
  it('flips with the mode it is handed, and publishes it once', async () => {
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => [] });
    expect(isAmbient()).toBe(false);

    setMode('ambient', ART);
    await flush();
    expect(isAmbient()).toBe(true);
    expect(document.body.classList.contains('mode-ambient')).toBe(true);
    expect($('#ambient').hidden).toBe(false);
    expect($('#grid').hidden).toBe(true);

    setMode('dashboard', ART);
    await flush();
    expect(isAmbient()).toBe(false);
    expect(document.body.classList.contains('mode-ambient')).toBe(false);
    expect($('#ambient').hidden).toBe(true);
    expect($('#grid').hidden).toBe(false);
  });

  it('is not ambient when the config has no ambient source to show', async () => {
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => [] });
    setMode('ambient', { screensaver: { source: 'off' } });
    await flush();
    expect(isAmbient()).toBe(false);
    expect($('#grid').hidden).toBe(false);
  });

  it('hides the strip, and the space reserved for it, when it is turned off', async () => {
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => [] });
    setMode('ambient', { screensaver: { source: 'art', strip: false } });
    await flush();
    expect($('#strip').hidden).toBe(true);
    expect(document.body.classList.contains('has-strip')).toBe(false);
  });
});

describe('the slideshow', () => {
  it('starts exactly one engine for two near-simultaneous enters', async () => {
    // The boot path calls setMode twice in the same tick (once directly, once
    // from the scheduler's immediate first tick), and `slideshow` is only
    // assigned after the manifest await. Without the in-flight flag both calls
    // pass the guard and the second engine can never be stopped.
    let asked = 0;
    const gate = deferred();
    initScreensaver({
      photos: async () => { asked++; await gate.promise; return PHOTOS; },
      backdrops: async () => [],
    });

    setMode('ambient', ART);
    setMode('ambient', ART);
    expect(asked).toBe(1);

    gate.resolve();
    await flush();
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(2); // one engine's two layers
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('https://x.test/');

    setMode('ambient', ART); // and a later minute does not start another
    await flush();
    expect(asked).toBe(1);
  });

  it('does not lock an empty manifest: the clock stands in and Art is asked again', async () => {
    // An empty Art manifest used to leave the screen dark, asking again every
    // minute. Now the Big clock takes the screen at once, and Art is asked
    // after on the five-minute retry rather than on every minute.
    let asked = 0;
    let album = [];
    initScreensaver({ photos: async () => { asked++; return album; }, backdrops: async () => [] });

    setMode('ambient', ART);
    await flush();
    expect(asked).toBe(1);
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(0);
    expect(shownSource()).toBe('clock');
    expect($('#clockface').hidden).toBe(false);

    album = PHOTOS;
    setMode('ambient', ART);
    await flush();
    expect(asked).toBe(1); // a minute on: the clock holds, nothing asked yet

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', ART);
    await flush();
    expect(asked).toBe(2);
    expect(shownSource()).toBe('art');
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(2);
  });

  it('a manifest that resolves after the board left ambient never starts a hidden slideshow', async () => {
    // A slow album fetch begins just before the schedule flips to dashboard; its
    // late response must not spin an engine and a rotation timer behind the grid.
    const gate = deferred();
    initScreensaver({
      photos: async () => { await gate.promise; return PHOTOS; },
      backdrops: async () => [],
    });

    setMode('ambient', ART);
    await flush();
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(0); // still fetching

    setMode('dashboard', ART); // the schedule window opened while the album was in flight
    gate.resolve();
    await flush();
    expect(isAmbient()).toBe(false);
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(0); // nothing spun up behind the grid
  });

  // Each source's pictures carry its name, so the glass says whose they are.
  const albumOf = (src) => PHOTOS.map((p) => ({ ...p, img: p.img.replace('x.test', `${src}.test`) }));

  it('a manifest for a source the board has since left does not install that source', async () => {
    const gate = deferred();
    const served = [];
    initScreensaver({
      photos: async (src) => { served.push(src); if (src === 'photos') await gate.promise; return albumOf(src); },
      backdrops: async () => [],
    });

    setMode('ambient', PHOTOS_CFG); // starts fetching the iCloud album
    await flush();
    expect(served).toEqual(['photos']);

    // The source switches to Drive while that fetch is still out. The Drive
    // album starts at once: the iCloud request in flight belongs to a
    // generation the board has left, and must not hold the new one back.
    setMode('ambient', GDRIVE_CFG);
    await flush();
    expect(served).toEqual(['photos', 'gdrivephotos']);
    expect(shownSource()).toBe('gdrivephotos');

    gate.resolve(); // the iCloud manifest lands now, and is dropped
    await flush();
    expect(shownSource()).toBe('gdrivephotos');
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('gdrivephotos.test');
    expect(liveEngines()).toBe(1);
  });

  it('an obsolete request settling does not clear the guard of the one that replaced it', async () => {
    const gates = { photos: deferred(), gdrivephotos: deferred() };
    const served = [];
    initScreensaver({
      photos: async (src) => { served.push(src); await gates[src].promise; return albumOf(src); },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    setMode('ambient', GDRIVE_CFG);
    await flush();
    expect(served).toEqual(['photos', 'gdrivephotos']);

    gates.photos.resolve(); // the old request's finally runs now
    await flush();
    setMode('ambient', GDRIVE_CFG); // the next minute: Drive's request is still out
    await flush();
    expect(served).toEqual(['photos', 'gdrivephotos']); // so no second one goes

    gates.gdrivephotos.resolve();
    await flush();
    expect(shownSource()).toBe('gdrivephotos');
    expect(liveEngines()).toBe(1);
  });

  it('stops the slideshow on the way out', async () => {
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => [] });
    setMode('ambient', ART);
    await flush();
    expect(liveEngines()).toBe(1);

    setMode('dashboard', ART);
    const before = loads.length;
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000); // well past the 30-minute rotation
    expect(loads).toHaveLength(before); // nothing advanced behind the grid
    expect(liveEngines()).toBe(0);
    // ...and its picture is let go, so the next stretch does not open on it.
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(0);
  });
});

describe('a long-running photo screensaver renews its signed URLs', () => {
  // iCloud/Drive URLs expire after hours; a slideshow that keeps its original
  // array shows dead links until the nightly reload. The engine must receive
  // renewed manifests on a bounded cadence and after an image failure (F11).
  const v1 = [
    { img: 'https://x.test/p1-v1.jpg', title: 'One', date: 'd1' },
    { img: 'https://x.test/p2-v1.jpg', title: 'Two', date: 'd2' },
  ];
  const v2 = v1.map((p) => ({ ...p, img: p.img.replace('-v1', '-v2') }));

  it('re-resolves a Drive folder on the ~20-minute cadence, not before', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let call = 0;
    initScreensaver({ photos: async () => (call++ === 0 ? v1 : v2), backdrops: async () => [] });

    setMode('ambient', GDRIVE_CFG);
    await flush();
    expect(call).toBe(1);
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('-v1');

    // A re-entry inside the TTL does not re-resolve.
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    setMode('ambient', GDRIVE_CFG);
    await flush();
    expect(call).toBe(1);

    // Past the 20-minute TTL, the next re-entry renews it.
    await vi.advanceTimersByTimeAsync(11 * 60 * 1000); // now 21 min in
    setMode('ambient', GDRIVE_CFG);
    await flush();
    expect(call).toBe(2);

    // The renewed URLs reach the glass on the next auto advance (30-min every).
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    await flush();
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('-v2');
  });

  // iCloud's links live twenty minutes from when the WORKER fetched them, and
  // the worker hands one set out for up to ten, so a list can be ten minutes
  // from dead on arrival. Its slideshow asks every five minutes; the resolver
  // (photos-manifest.js) answers off the network until the links near their end.
  it('asks about an iCloud album every five minutes, not every twenty', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let call = 0;
    initScreensaver({ photos: async () => (call++ === 0 ? v1 : v2), backdrops: async () => [] });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(call).toBe(1);

    await vi.advanceTimersByTimeAsync(4 * 60 * 1000);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(call).toBe(1);

    await vi.advanceTimersByTimeAsync(2 * 60 * 1000); // 6 min in
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(call).toBe(2);
  });

  it('renews at once when a photo fails to load, without waiting for the TTL', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let call = 0;
    initScreensaver({ photos: async () => (call++ === 0 ? v1 : v2), backdrops: async () => [] });

    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(call).toBe(1);
    isDead = (v) => v.includes('-v1'); // the v1 links expire

    // The next advance hits a dead link: renewed then and there, not at the TTL.
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    await flush();
    expect(call).toBe(2);
    await vi.advanceTimersByTimeAsync(SLIDESHOW_RETRY_MS);
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('-v2');
  });

  it('a dead picture answered with the same dead links is a failed renewal, not a fresh one', async () => {
    // The worker's outage answer: 200, a full list, yesterday's links.
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let asks = 0;
    initScreensaver({ photos: async () => { asks++; return v1.map((p) => ({ ...p })); }, backdrops: async () => [] });
    const cfg = { ...LANDSCAPES_CFG, landscapes: { every: 5 } };
    setMode('ambient', cfg);
    await flush();
    isDead = () => true;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000); // the first dead advance renews at once
    expect(asks).toBe(2);
    await vi.advanceTimersByTimeAsync(4 * 60 * 1000); // retries at 15, 30, 60, 120 s ask nothing more
    expect(asks).toBe(2);
  });

  it('a picture that times out after its engine was replaced does not renew the new one', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let up = false;
    let albumAsks = 0;
    initScreensaver({
      photos: async (src) => {
        if (src === 'art') return PIECES;
        albumAsks++;
        if (!up) throw new Error('down');
        return v1;
      },
      backdrops: async () => [],
    });
    const cfg = { ...LANDSCAPES_CFG, art: { every: 5 } };
    setMode('ambient', cfg);
    await flush();
    expect(shownSource()).toBe('art');
    isStalled = (v) => v.includes('art');
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000); // Art's next picture stalls
    up = true;
    setMode('ambient', cfg); // the five-minute ask finds the album back
    await flush();
    expect(shownSource()).toBe('landscapes');
    const asks = albumAsks;
    await vi.advanceTimersByTimeAsync(AMBIENT_LOAD_TIMEOUT_MS + 1000);
    expect(albumAsks).toBe(asks);
  });

  it('leaves the Art manifest alone: its URLs do not expire', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let call = 0;
    // Art's links are dead here, and still nothing renews: there is nothing to
    // renew them to.
    isDead = (v) => v.includes('p2');
    initScreensaver({ photos: async () => { call++; return PHOTOS; }, backdrops: async () => [] });

    setMode('ambient', ART); // art source: stable URLs
    await flush();
    expect(call).toBe(1);

    await vi.advanceTimersByTimeAsync(25 * 60 * 1000); // well past the TTL, through a dead link or two
    setMode('ambient', ART);
    await flush();
    expect(call).toBe(1); // no needless refetch for a non-expiring source
  });

  // Landscapes is a Drive folder read through the worker's /gdrive/album route,
  // whose `url` is Drive's thumbnailLink: it expires like a personal album's.
  it('renews a curated folder on the same ~20-minute cadence', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    const asked = [];
    initScreensaver({ photos: async (src) => { asked.push(src); return asked.length === 1 ? v1 : v2; }, backdrops: async () => [] });

    setMode('ambient', LANDSCAPES_CFG);
    await flush();
    expect(asked).toEqual(['landscapes']);

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    setMode('ambient', LANDSCAPES_CFG);
    await flush();
    expect(asked).toHaveLength(1); // inside the TTL

    await vi.advanceTimersByTimeAsync(11 * 60 * 1000);
    setMode('ambient', LANDSCAPES_CFG);
    await flush();
    expect(asked).toEqual(['landscapes', 'landscapes']);

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('-v2');
  });

  it('renews a curated folder at once when one of its pictures fails', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    const asked = [];
    initScreensaver({ photos: async (src) => { asked.push(src); return asked.length === 1 ? v1 : v2; }, backdrops: async () => [] });

    setMode('ambient', LANDSCAPES_CFG);
    await flush();
    expect(asked).toEqual(['landscapes']);
    isDead = (v) => v.includes('-v1');

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000); // the next advance meets a dead link
    await flush();
    expect(asked).toEqual(['landscapes', 'landscapes']);
    // ...and the retry takes its next picture from the renewed links.
    await vi.advanceTimersByTimeAsync(SLIDESHOW_RETRY_MS);
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('-v2');
    expect(shownSource()).toBe('landscapes');
  });

  // The list's age cannot know that a fresh list's links died, and neither can
  // the browser's HTTP cache, so the renewal says why it is asking: forced by a
  // picture that would not load, or not (the TTL). The boot script fetches a
  // forced one whatever its age, past the cache (photos-manifest.js).
  it('tells the source a renewal is forced by a dead picture, and a timed one is not', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    const asked = [];
    initScreensaver({
      photos: async (src, opts) => { asked.push(Boolean(opts?.force)); return asked.length === 1 ? v1 : v2; },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    await vi.advanceTimersByTimeAsync(21 * 60 * 1000);
    setMode('ambient', PHOTOS_CFG); // past the TTL: a timed renewal
    await flush();
    expect(asked).toEqual([false, false]);

    isDead = (v) => v.includes('-v2');
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000); // the next advance meets a dead link
    await flush();
    expect(asked[2]).toBe(true);
  });

  it('a running slideshow keeps its picture through a renewal that fails', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let call = 0;
    initScreensaver({
      photos: async () => {
        call++;
        if (call === 1) return v1;
        if (call === 2) throw new Error('album unreachable');
        return [];
      },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    const shown = bgOf($('#slideshow .slide[data-active]'));
    expect(shown).toContain('-v1');

    for (let i = 0; i < 2; i++) { // one renewal that rejects, one that comes back empty
      await vi.advanceTimersByTimeAsync(21 * 60 * 1000);
      setMode('ambient', PHOTOS_CFG);
      await flush();
    }
    expect(call).toBe(3);
    expect(shownSource()).toBe('photos'); // not torn down for a fallback
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(2);
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('-v1');
  });

  it('a failed renewal holds every renewal for five minutes, forced ones too', async () => {
    // Past the TTL the minute re-entry asks again, and it used to ask once a
    // minute for as long as the album was down: sixty requests an hour.
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let call = 0;
    initScreensaver({
      photos: async () => { call++; if (call === 1) return v1; throw new Error('album unreachable'); },
      backdrops: async () => [],
    });
    // A 28-minute rotation, so the first advance lands inside a hold.
    const cfg = { ...GDRIVE_CFG, gdrivephotos: { album: 'B', every: 28 } };
    setMode('ambient', cfg);
    await flush();
    const minute = async () => { await vi.advanceTimersByTimeAsync(60 * 1000); setMode('ambient', cfg); await flush(); };

    for (let m = 1; m <= 20; m++) await minute(); // t = 20: at the TTL, the renewal fails
    expect(call).toBe(2);
    for (let m = 21; m <= 24; m++) await minute();
    expect(call).toBe(2); // held
    await minute(); // t = 25: five minutes on, asked again (and fails again)
    expect(call).toBe(3);

    isDead = (v) => v.includes('-v1'); // the links die too
    for (let m = 26; m <= 29; m++) await minute(); // t = 28: the advance fails and forces a renewal
    expect(call).toBe(3); // still held, forced or not
    await minute(); // t = 30
    expect(call).toBe(4);
    expect(shownSource()).toBe('gdrivephotos');
  });
});

describe('a source that cannot show anything falls back, and comes back', () => {
  // The docs promise it: an unreachable album falls back to Art, and failing
  // that to the Big clock; the screen never goes blank. It used to sit dark,
  // asking again every minute.
  const art = (src) => src === 'art';

  it('an album that rejects falls back to Art, on Art\'s own interval and fit', async () => {
    const changed = vi.fn();
    initScreensaver({
      photos: async (src) => { if (art(src)) return PIECES; throw new Error('album unreachable'); },
      backdrops: async () => [],
      onShownChange: changed,
    });
    setMode('ambient', LANDSCAPES_CFG);
    await flush();
    expect(isAmbient()).toBe(true);
    expect(shownSource()).toBe('art');
    expect(changed).toHaveBeenCalled();
    const active = $('#slideshow .slide[data-active]');
    expect(bgOf(active)).toContain('art');
    expect(active.style.backgroundSize).toBe('contain'); // Art letterboxes; Landscapes would cover
    expect($('#clockface').hidden).toBe(true);
    expect(document.body.classList.contains('has-strip')).toBe(true);

    // Art's every is 45 here, the folder's 30: nothing moves at 30.
    const shown = bgOf(active);
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(bgOf($('#slideshow .slide[data-active]'))).toBe(shown);
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
    expect(bgOf($('#slideshow .slide[data-active]'))).not.toBe(shown);
  });

  it('an album that comes back empty falls back to Art', async () => {
    initScreensaver({ photos: async (src) => (art(src) ? PIECES : []), backdrops: async () => [] });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('art');
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('art');
  });

  it('an album whose pictures all fail to load falls back to Art, with no clock in between', async () => {
    isDead = (v) => v.includes('/p');
    const seen = [];
    initScreensaver({
      photos: async (src) => (art(src) ? PIECES : PHOTOS),
      backdrops: async () => [],
      onShownChange: () => seen.push(shownSource()),
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('art');
    expect(seen).toEqual(['art']); // straight to Art
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('art');
    expect(loads.filter((u) => u.includes('/p'))).toHaveLength(3); // three distinct pictures tried, no more
    expect(liveEngines()).toBe(1);
  });

  it('Art failing too falls back to the Big clock, plain, with the strip\'s place kept', async () => {
    const changed = vi.fn();
    let backdropAsks = 0;
    initScreensaver({
      photos: async () => { throw new Error('unreachable'); },
      backdrops: async () => { backdropAsks++; return BACKDROPS; },
      onShownChange: changed,
    });
    // The backdrop toggle is on, but it belongs to clock faces someone picked.
    setMode('ambient', { ...PHOTOS_CFG, screensaver: { ...PHOTOS_CFG.screensaver, backdrop: true } });
    await flush();
    expect(isAmbient()).toBe(true);
    expect(shownSource()).toBe('clock');
    expect(changed).toHaveBeenCalledTimes(1); // nothing -> clock: Art never got the screen
    expect($('#clockface').hidden).toBe(false);
    expect($('#clockface').innerHTML).not.toBe('');
    expect($('#slideshow').hidden).toBe(true);
    expect(document.body.classList.contains('has-strip')).toBe(true);
    expect(document.body.classList.contains('ss-backdrop')).toBe(false);
    expect(backdropAsks).toBe(0);
  });

  it('Art itself falls back to the Big clock when its manifest fails', async () => {
    initScreensaver({ photos: async () => { throw new Error('offline'); }, backdrops: async () => [] });
    setMode('ambient', ART);
    await flush();
    expect(shownSource()).toBe('clock');
    expect($('#clockface').innerHTML).not.toBe('');
  });

  it('asks after the album every five minutes and returns to it, Art up the whole time', async () => {
    let albumUp = false;
    let gate = null;
    const asked = [];
    initScreensaver({
      photos: async (src) => {
        asked.push(src);
        if (art(src)) return PIECES;
        if (gate) await gate.promise;
        if (!albumUp) throw new Error('album unreachable');
        return PHOTOS;
      },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(asked).toEqual(['photos', 'art']);
    const artShown = bgOf($('#slideshow .slide[data-active]'));

    // Minute re-entries inside the five minutes leave the album alone.
    for (let m = 0; m < 4; m++) {
      await vi.advanceTimersByTimeAsync(60 * 1000);
      setMode('ambient', PHOTOS_CFG);
      await flush();
    }
    expect(asked).toEqual(['photos', 'art']);

    // Five minutes on it is asked, still down: Art stays, no refetch of Art.
    await vi.advanceTimersByTimeAsync(60 * 1000);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(asked).toEqual(['photos', 'art', 'photos']);
    expect(shownSource()).toBe('art');
    expect(bgOf($('#slideshow .slide[data-active]'))).toBe(artShown);

    // Five more and it is back. While the answer is in flight, Art stays up.
    albumUp = true;
    gate = deferred();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('art');
    expect(bgOf($('#slideshow .slide[data-active]'))).toBe(artShown);
    setMode('ambient', PHOTOS_CFG); // a minute tick during the wait starts nothing new
    gate.resolve();
    await flush();
    await flush();
    expect(asked).toEqual(['photos', 'art', 'photos', 'photos']);
    expect(shownSource()).toBe('photos');
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('https://x.test/p');
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(2);

    // One engine: the Art engine is gone, so no Art picture is ever loaded again.
    const artLoads = loads.filter((u) => u.includes('art')).length;
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    expect(loads.filter((u) => u.includes('art')).length).toBe(artLoads);
  });

  it('a board on the clock takes Art back while the album is still down', async () => {
    let artUp = false;
    initScreensaver({
      photos: async (src) => {
        if (art(src) && artUp) return PIECES;
        throw new Error('unreachable');
      },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('clock');

    artUp = true;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    await flush();
    expect(shownSource()).toBe('art');
    expect($('#clockface').innerHTML).toBe(''); // the face is torn down, not just hidden
    expect($('#slideshow').hidden).toBe(false);
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('art');
  });

  it('a returning album whose pictures will not load does not unseat the fallback', async () => {
    let albumUp = false;
    isDead = (v) => v.includes('/p');
    initScreensaver({
      photos: async (src) => {
        if (art(src)) return PIECES;
        if (!albumUp) throw new Error('unreachable');
        return PHOTOS;
      },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    const artShown = bgOf($('#slideshow .slide[data-active]'));

    albumUp = true; // the manifest answers, but every link in it is dead
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    await flush();
    expect(shownSource()).toBe('art');
    expect(bgOf($('#slideshow .slide[data-active]'))).toBe(artShown);
    expect(loads.filter((u) => u.includes('/p'))).toHaveLength(3); // a bounded probe, not a burst
    expect(liveEngines()).toBe(1);
  });

  it('leaving ambient while the first picture is being found starts nothing behind the dashboard', async () => {
    const artGate = deferred();
    initScreensaver({
      photos: async (src) => {
        if (art(src)) { await artGate.promise; return PIECES; }
        throw new Error('album unreachable');
      },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe(null); // nothing up yet: Art's manifest is still on its way

    setMode('dashboard', PHOTOS_CFG);
    artGate.resolve();
    await flush();
    expect(isAmbient()).toBe(false);
    expect(shownSource()).toBe(null);
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(0);
    expect($('#clockface').innerHTML).toBe('');
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000); // the entry deadline is void too
    expect(loads).toHaveLength(0);
    expect($('#clockface').innerHTML).toBe('');
    expect(liveEngines()).toBe(0);
  });

  it('leaving ambient while the album is being asked again drops the answer', async () => {
    let gate = null;
    let albumUp = false;
    initScreensaver({
      photos: async (src) => {
        if (art(src)) return PIECES;
        if (gate) await gate.promise;
        if (!albumUp) throw new Error('album unreachable');
        return PHOTOS;
      },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('art');

    albumUp = true;
    gate = deferred();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', PHOTOS_CFG); // the retry goes out...
    await flush();
    setMode('dashboard', PHOTOS_CFG); // ...and the schedule window opens before it lands
    const before = loads.length;
    gate.resolve();
    await flush();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(isAmbient()).toBe(false);
    expect(loads).toHaveLength(before); // no probe, no engine
    expect($('#slideshow').querySelectorAll('.slide')).toHaveLength(0);
    expect(liveEngines()).toBe(0);
  });

  it('two near-simultaneous enters against a dead album build one fallback engine', async () => {
    let artAsks = 0;
    initScreensaver({
      photos: async (src) => { if (art(src)) { artAsks++; return PIECES; } throw new Error('album unreachable'); },
      backdrops: async () => [],
    });
    setMode('ambient', PHOTOS_CFG);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(artAsks).toBe(1);
    expect(shownSource()).toBe('art');
    // One rotation chain: an hour at Art's 30 minutes is two advances, not four.
    const before = loads.length;
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(loads.length - before).toBe(2);
  });
});

describe('the daily backdrop', () => {
  it('opens on the day pick and advances it across local midnight', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30)); // local, on purpose: the pick is keyed to the local day
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => BACKDROPS });

    setMode('ambient', CLOCK);
    await flush();
    expect($('#backdrop').hidden).toBe(false);
    expect(document.body.classList.contains('ss-backdrop')).toBe(true);
    const first = bgOf($('#backdrop'));
    expect(first).toContain('https://x.test/b');

    // A scheduled board is ambient all night, so nothing reloads the page: the
    // rollover has to happen on the minute cadence or the same photo hangs
    // there for a second day.
    setMode('ambient', CLOCK);
    await flush();
    expect(bgOf($('#backdrop'))).toBe(first); // same day, same picture

    vi.setSystemTime(new Date(2026, 7, 12, 0, 30));
    setMode('ambient', CLOCK);
    await flush();
    const next = bgOf($('#backdrop'));
    expect(next).not.toBe(first);
    // One day on is one picture on, in the folder's own order.
    const order = BACKDROPS.map((b) => `url("${b.img}")`);
    expect(order.indexOf(next)).toBe((order.indexOf(first) + 1) % order.length);
  });

  it('releases a folder fetch that lands after the board went back to the dashboard', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    const gate = deferred();
    initScreensaver({
      photos: async () => PHOTOS,
      backdrops: async () => { await gate.promise; return BACKDROPS; },
    });

    setMode('ambient', CLOCK);
    await flush();
    expect($('#backdrop').hidden).toBe(true); // still fetching

    setMode('dashboard', CLOCK); // the schedule window opened while the folder was in flight
    gate.resolve();
    await flush();
    expect($('#backdrop').hidden).toBe(true); // the stale result never reaches the glass
    expect(bgOf($('#backdrop'))).toBe('');
    expect(document.body.classList.contains('ss-backdrop')).toBe(false);
  });

  it('a swipe over the clock face steps the backdrop ahead of the day', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => BACKDROPS });
    setMode('ambient', CLOCK);
    await flush();
    const first = bgOf($('#backdrop'));

    // The engine wires its own swipe, on the ambient container: over a clock
    // face the slideshow host is hidden, so this is the only handler there is.
    const host = $('#ambient');
    const Ctor = globalThis.PointerEvent ?? globalThis.MouseEvent;
    host.dispatchEvent(new Ctor('pointerdown', { bubbles: true, clientX: 600, clientY: 100, pointerId: 1 }));
    host.dispatchEvent(new Ctor('pointerup', { bubbles: true, clientX: 400, clientY: 104, pointerId: 1 }));
    await vi.advanceTimersByTimeAsync(SWIPE_OUT_MS + 100); // the fade through dark

    const order = BACKDROPS.map((b) => `url("${b.img}")`);
    expect(order.indexOf(bgOf($('#backdrop')))).toBe((order.indexOf(first) + 1) % order.length);
  });
});

describe('the backdrop renews its expiring links', () => {
  // The backdrop folder comes through /gdrive/album like Landscapes, so its
  // links are Drive thumbnailLinks that die within hours. It used to be
  // fetched once and kept until the nightly reload, so the midnight rollover
  // (or a swipe) on a board ambient all night could land on a dead link.
  const v2 = BACKDROPS.map((b) => ({ ...b, img: b.img.replace('.jpg', '-v2.jpg') }));
  const order = (list) => list.map((b) => `url("${b.img}")`);

  function swipeLeft() {
    const host = $('#ambient');
    const Ctor = globalThis.PointerEvent ?? globalThis.MouseEvent;
    host.dispatchEvent(new Ctor('pointerdown', { bubbles: true, clientX: 600, clientY: 100, pointerId: 1 }));
    host.dispatchEvent(new Ctor('pointerup', { bubbles: true, clientX: 400, clientY: 104, pointerId: 1 }));
  }

  it('renews an old list before the midnight pick, and asks nothing on the minutes between', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    let asks = 0;
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => (++asks === 1 ? BACKDROPS : v2) });
    setMode('ambient', CLOCK);
    await flush();
    const first = bgOf($('#backdrop'));
    expect(asks).toBe(1);

    for (let m = 0; m < 60; m++) { // an hour of quiet minutes, well past the TTL
      await vi.advanceTimersByTimeAsync(60 * 1000);
      setMode('ambient', CLOCK);
    }
    await flush();
    expect(asks).toBe(1); // today's picture stays up without asking
    expect(bgOf($('#backdrop'))).toBe(first);

    vi.setSystemTime(new Date(2026, 7, 12, 0, 30));
    setMode('ambient', CLOCK);
    await flush();
    await flush();
    expect(asks).toBe(2);
    const next = bgOf($('#backdrop'));
    expect(order(v2)).toContain(next); // the new day's picture, from the renewed links
    expect(order(v2).indexOf(next)).toBe((order(BACKDROPS).indexOf(first) + 1) % BACKDROPS.length);
  });

  it('keeps the picture up when the new day\'s will not load, and takes it once it does', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => BACKDROPS });
    setMode('ambient', CLOCK);
    await flush();
    const first = bgOf($('#backdrop'));

    isDead = () => true;
    vi.setSystemTime(new Date(2026, 7, 12, 0, 30));
    setMode('ambient', CLOCK);
    await flush();
    await flush();
    expect(bgOf($('#backdrop'))).toBe(first); // never traded for a dead link
    expect($('#backdrop').hidden).toBe(false);

    isDead = () => false;
    vi.setSystemTime(new Date(2026, 7, 12, 0, 31));
    setMode('ambient', CLOCK);
    await flush();
    expect(bgOf($('#backdrop'))).toBe(first); // a failure waits five minutes, not one

    vi.setSystemTime(new Date(2026, 7, 12, 0, 35));
    setMode('ambient', CLOCK);
    await flush();
    await flush();
    expect(order(BACKDROPS)).toContain(bgOf($('#backdrop')));
    expect(bgOf($('#backdrop'))).not.toBe(first);
  });

  it('a first picture that is dead renews the folder on the next try, not twenty minutes on', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let asks = 0;
    const fresh = BACKDROPS.map((b) => ({ ...b, img: b.img.replace('/b', '/fresh-b') }));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => (++asks === 1 ? BACKDROPS : fresh) });
    isDead = (v) => !v.includes('fresh');
    setMode('ambient', CLOCK);
    await flush();
    expect($('#backdrop').hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', CLOCK);
    await flush();
    expect(asks).toBe(2);
    expect(bgOf($('#backdrop'))).toContain('fresh');
  });

  it('forces the renewal a dead backdrop link asked for, and only that one', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    const asked = [];
    const fresh = BACKDROPS.map((b) => ({ ...b, img: b.img.replace('/b', '/fresh-b') }));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async (opts) => { asked.push(Boolean(opts?.force)); return asked.length === 1 ? BACKDROPS : fresh; } });
    isDead = (v) => !v.includes('fresh');
    setMode('ambient', CLOCK);
    await flush();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', CLOCK);
    await flush();
    expect(asked).toEqual([false, true]); // the first list, then the one its dead link forced
  });

  it('a swipe onto a dead backdrop rises again on the picture it had', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => BACKDROPS });
    setMode('ambient', CLOCK);
    await flush();
    const first = bgOf($('#backdrop'));
    const at = order(BACKDROPS).indexOf(first);

    isDead = () => true;
    swipeLeft();
    await vi.advanceTimersByTimeAsync(SWIPE_OUT_MS + 100);
    expect(bgOf($('#backdrop'))).toBe(first);

    // The next swipe steps on from what is showing, not from the dead one.
    isDead = () => false;
    swipeLeft();
    await vi.advanceTimersByTimeAsync(SWIPE_OUT_MS + 100);
    expect(order(BACKDROPS).indexOf(bgOf($('#backdrop')))).toBe((at + 1) % BACKDROPS.length);
  });

  it('a swipe on an old list renews it first, and loads from the renewed links', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    let asks = 0;
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => (++asks === 1 ? BACKDROPS : v2) });
    setMode('ambient', CLOCK);
    await flush();
    isDead = (v) => !v.includes('-v2') && loads.length > 0; // the original links have expired

    await vi.advanceTimersByTimeAsync(25 * 60 * 1000);
    swipeLeft();
    await vi.advanceTimersByTimeAsync(SWIPE_OUT_MS + 100);
    expect(asks).toBe(2);
    expect(bgOf($('#backdrop'))).toContain('-v2');
  });
});

describe('the clock face', () => {
  it('stops repainting the moment the dashboard comes back', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => [] });

    setMode('ambient', CLOCK);
    await flush();
    expect($('#clockface').hidden).toBe(false);
    expect($('#clockface').innerHTML).not.toBe('');
    expect($('#slideshow').hidden).toBe(true);

    setMode('dashboard', CLOCK);
    await flush();
    expect($('#clockface').innerHTML).toBe(''); // the face is torn down, not just hidden
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect($('#clockface').innerHTML).toBe(''); // and its minute timer is not still going
  });

  it('swaps a running slideshow for the face rather than leaving both alive', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => [] });

    setMode('ambient', ART);
    await flush();
    expect(liveEngines()).toBe(1);

    setMode('ambient', CLOCK);
    await flush();
    expect($('#clockface').innerHTML).not.toBe('');
    const before = loads.filter((u) => u.includes('/p')).length;
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(loads.filter((u) => u.includes('/p'))).toHaveLength(before); // the stopped engine stays stopped
    expect(liveEngines()).toBe(0);
  });

  it('a fallback Big clock gives way to a different face when the source changes to one', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    initScreensaver({ photos: async () => { throw new Error('offline'); }, backdrops: async () => [] });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('clock');
    expect($('#clockface .cf-time')).not.toBeNull(); // the Big clock

    setMode('ambient', { screensaver: { source: 'worldclocks', strip: true }, worldclock: { cities: [] } });
    await flush();
    expect(shownSource()).toBe('worldclocks');
    expect($('#clockface .cf--world')).not.toBeNull();
    expect($('#clockface .cf-time')).toBeNull();
    // The Big clock's minute timer is gone too: nothing paints it back.
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    expect($('#clockface .cf--world')).not.toBeNull();
    expect($('#clockface .cf-time')).toBeNull();
  });
});

describe('taking the screen back', () => {
  const art = (src) => src === 'art';
  // An album that is down until `up()` says otherwise; Art always works.
  function albumThatReturns(album = PHOTOS) {
    let up = false;
    initScreensaver({
      photos: async (src) => {
        if (art(src)) return PIECES;
        if (!up) throw new Error('album unreachable');
        return album;
      },
      backdrops: async () => [],
    });
    return () => { up = true; };
  }
  const fiveMinutesOn = async (cfg = PHOTOS_CFG) => {
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', cfg);
    await flush();
    await flush();
  };

  it('one dead picture at the head of a returning album does not keep it off the screen', async () => {
    isDead = (v) => v.endsWith('/p1.jpg'); // the newest file is broken; the rest are fine
    const up = albumThatReturns();
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('art');

    up();
    await fiveMinutesOn();
    expect(shownSource()).toBe('photos');
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('/p2.jpg');
  });

  it('each ask tries different pictures, so a run of dead ones cannot block every retry', async () => {
    const FIVE = [1, 2, 3, 4, 5].map((n) => ({ img: `https://x.test/p${n}.jpg`, title: `P${n}` }));
    isDead = (v) => /\/p[123]\.jpg$/.test(v);
    const up = albumThatReturns(FIVE);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    up();
    await fiveMinutesOn(); // starts at p1: p1, p2, p3 all dead
    expect(shownSource()).toBe('art');
    expect(loads.filter((u) => u.includes('/p'))).toHaveLength(3);

    Math.random.mockReturnValue(0.7); // the next ask starts elsewhere: p4
    await fiveMinutesOn();
    expect(shownSource()).toBe('photos');
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('/p4.jpg');
  });

  it('a returning album opens on the picture it proved, dissolving from Art, never dark', async () => {
    // A new engine used to shuffle and open on whatever came first, here a
    // dead link: the screen went dark and fell back again.
    isDead = (v) => /\/p[23]\.jpg$/.test(v);
    const up = albumThatReturns();
    setMode('ambient', PHOTOS_CFG);
    await flush();
    const layers = [...$('#slideshow').querySelectorAll('.slide')];
    const artShown = bgOf($('#slideshow .slide[data-active]'));

    up();
    await fiveMinutesOn();
    expect(shownSource()).toBe('photos');
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('/p1.jpg');
    // The same two layers: Art's picture is the one fading out, not cleared first.
    expect([...$('#slideshow').querySelectorAll('.slide')]).toEqual(layers);
    expect(bgOf(layers.find((l) => !l.hasAttribute('data-active')))).toBe(artShown);
    expect(liveEngines()).toBe(1);

    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(shownSource()).toBe('photos'); // and it stays
  });

  it('the stage is visible when the first picture goes up, so its caption can be measured', async () => {
    let up = false;
    const seen = [];
    initScreensaver({ photos: async () => { if (!up) throw new Error('down'); return PHOTOS; }, backdrops: async () => [] });
    setMode('ambient', LANDSCAPES_CFG);
    await flush();
    expect(shownSource()).toBe('clock');
    const host = $('#slideshow');
    vi.spyOn(host, 'clientWidth', 'get').mockImplementation(() => { seen.push(host.hidden); return 1920; });
    up = true;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', LANDSCAPES_CFG);
    await flush();
    expect(shownSource()).toBe('landscapes');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(true);
  });

  it('from the Big clock, the slideshow goes up in the same moment the face comes down', async () => {
    let artUp = false;
    initScreensaver({
      photos: async (src) => { if (art(src) && artUp) return PIECES; throw new Error('unreachable'); },
      backdrops: async () => [],
    });
    setMode('ambient', ART);
    await flush();
    expect(shownSource()).toBe('clock');

    artUp = true;
    await fiveMinutesOn(ART);
    expect(shownSource()).toBe('art');
    expect($('#clockface').hidden).toBe(true);
    expect($('#clockface').innerHTML).toBe('');
    expect($('#slideshow').hidden).toBe(false);
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('art1');
  });

  it('a picture request that never answers does not stall the return', async () => {
    isStalled = (v) => v.endsWith('/p1.jpg');
    const up = albumThatReturns();
    setMode('ambient', PHOTOS_CFG);
    await flush();
    up();
    await fiveMinutesOn();
    expect(shownSource()).toBe('art'); // p1 is still out
    await vi.advanceTimersByTimeAsync(AMBIENT_LOAD_TIMEOUT_MS);
    await flush();
    expect(shownSource()).toBe('photos'); // p1 written off at the deadline, p2 proved
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('/p2.jpg');
  });

  it('a swipe stalled when the board leaves ambient does not leave the next stretch dark', async () => {
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => [] });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    isStalled = () => true;
    const host = $('#ambient');
    const Ctor = globalThis.PointerEvent ?? globalThis.MouseEvent;
    host.dispatchEvent(new Ctor('pointerdown', { bubbles: true, clientX: 600, clientY: 100, pointerId: 1 }));
    host.dispatchEvent(new Ctor('pointerup', { bubbles: true, clientX: 400, clientY: 104, pointerId: 1 }));
    await vi.advanceTimersByTimeAsync(SWIPE_OUT_MS + 100);
    expect($('#slideshow').style.opacity).toBe('0');

    setMode('dashboard', PHOTOS_CFG);
    isStalled = () => false;
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect($('#slideshow').style.opacity).toBe('');
    expect(bgOf($('#slideshow .slide[data-active]'))).toContain('https://x.test/p');
  });

  it('with every link dead, the Big clock is up at once rather than after several dark tries', async () => {
    isDead = () => true;
    initScreensaver({ photos: async (src) => (art(src) ? PIECES : PHOTOS), backdrops: async () => [] });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    expect(shownSource()).toBe('clock');
    expect($('#clockface').hidden).toBe(false);
    expect(liveEngines()).toBe(0); // no engine stood up in front of a dark screen
  });

  it('with every request stalled, the Big clock is up within ten seconds', async () => {
    isStalled = () => true;
    initScreensaver({ photos: async (src) => (art(src) ? PIECES : PHOTOS), backdrops: async () => [] });
    setMode('ambient', PHOTOS_CFG);
    await flush();
    await vi.advanceTimersByTimeAsync(9900);
    expect(shownSource()).toBe(null); // dark, but not for long
    await vi.advanceTimersByTimeAsync(200);
    expect(shownSource()).toBe('clock');
    expect($('#clockface').hidden).toBe(false);
    expect($('#clockface').innerHTML).not.toBe('');

    // The search goes on behind the clock (every request written off at its
    // deadline), and once the network answers again the album takes over.
    isStalled = () => false;
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    setMode('ambient', PHOTOS_CFG);
    await flush();
    await flush();
    expect(shownSource()).toBe('photos');
    expect(liveEngines()).toBe(1);
  });

  it('overnight: album down, back, renewals failing, back again; requests stay bounded, one engine', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 0));
    let albumUp = false;
    const asked = { gdrivephotos: 0, art: 0 };
    initScreensaver({
      photos: async (src) => {
        asked[src]++;
        if (art(src)) return PIECES;
        if (!albumUp) throw new Error('album unreachable');
        return PHOTOS;
      },
      backdrops: async () => [],
    });
    setMode('ambient', GDRIVE_CFG);
    await flush();
    expect(shownSource()).toBe('art');
    let artLoadsAtReturn = null;
    for (let m = 1; m <= 8 * 60; m++) {
      if (m === 240) albumUp = true; // 02:00: the album is back
      if (m === 360) albumUp = false; // 04:00: down again while the slideshow runs
      if (m === 420) albumUp = true; // 05:00: back for good
      await vi.advanceTimersByTimeAsync(60 * 1000);
      setMode('ambient', GDRIVE_CFG);
      await flush();
      expect(liveEngines()).toBeLessThanOrEqual(1);
      if (m === 240) artLoadsAtReturn = loads.filter((u) => u.includes('art')).length;
    }
    expect(shownSource()).toBe('gdrivephotos');
    expect(liveEngines()).toBe(1);
    expect(engines).toHaveLength(2); // Art, then the album: nothing else was ever built
    expect(asked.art).toBe(1);
    // Down: entry plus one ask every five minutes to 03:55 (48). Back at 04:00
    // (1). Renewals every 20 minutes to 05:40 (5). The 06:00 to 06:55 outage
    // asks every five minutes, not every minute (12). Back at 07:00 (1), and
    // renewals at 07:20, 07:40, 08:00 (3).
    expect(asked.gdrivephotos).toBe(48 + 1 + 5 + 12 + 1 + 3);
    // The Art engine left with the album's return: not one Art picture since.
    expect(loads.filter((u) => u.includes('art')).length).toBe(artLoadsAtReturn);
  });
});

describe('the first backdrop picture', () => {
  it('goes up only once it has decoded; a dead one leaves the clock plain and another is tried later', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    const pick = BACKDROPS[backdropDayIndex(new Date(), BACKDROPS.length)].img;
    isDead = (v) => v === pick;
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => BACKDROPS });
    setMode('ambient', CLOCK);
    await flush();
    await flush();
    expect($('#clockface').hidden).toBe(false);
    expect($('#backdrop').hidden).toBe(true);
    expect(bgOf($('#backdrop'))).toBe('');
    expect(document.body.classList.contains('ss-backdrop')).toBe(false);

    for (let m = 0; m < 4; m++) { // no hammering in between
      await vi.advanceTimersByTimeAsync(60 * 1000);
      setMode('ambient', CLOCK);
      await flush();
    }
    expect(loads.filter((u) => u.includes('/b'))).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(60 * 1000);
    setMode('ambient', CLOCK);
    await flush();
    await flush();
    expect($('#backdrop').hidden).toBe(false);
    expect(document.body.classList.contains('ss-backdrop')).toBe(true);
    expect(bgOf($('#backdrop'))).toContain('/b');
    expect(bgOf($('#backdrop'))).not.toContain(pick);
  });

  it('a stalled backdrop swipe is put back up when the backdrop is taken down', async () => {
    vi.setSystemTime(new Date(2026, 7, 11, 22, 30));
    initScreensaver({ photos: async () => PHOTOS, backdrops: async () => BACKDROPS });
    setMode('ambient', CLOCK);
    await flush();
    await flush();
    isStalled = () => true;
    const host = $('#ambient');
    const Ctor = globalThis.PointerEvent ?? globalThis.MouseEvent;
    host.dispatchEvent(new Ctor('pointerdown', { bubbles: true, clientX: 600, clientY: 100, pointerId: 1 }));
    host.dispatchEvent(new Ctor('pointerup', { bubbles: true, clientX: 400, clientY: 104, pointerId: 1 }));
    await vi.advanceTimersByTimeAsync(SWIPE_OUT_MS + 100);
    expect($('#backdrop').style.opacity).toBe('0');

    setMode('dashboard', CLOCK);
    expect($('#backdrop').style.opacity).toBe('');
  });
});
