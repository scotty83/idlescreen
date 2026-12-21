/**
 * @vitest-environment happy-dom
 *
 * The runtime's screensaver decisions (runplan.js): which cards keep working
 * behind the screensaver, and which fetch again, when, once the dashboard is
 * back. main.js cannot be imported under test, so these answers are the
 * runtime loop's coverage; main.js only carries them out.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ambientWork, freshEnough, resumeFetchDelays, createResume } from '../site/js/runplan.js';
import { schedule } from '../site/js/scheduler.js';
import { STRIP_SOURCES } from '../site/js/ambient.js';
import * as iptv from '../site/js/widgets/iptv.js';
import * as weather from '../site/js/widgets/weather.js';
import * as lirr from '../site/js/widgets/lirr.js';
import * as subway from '../site/js/widgets/subway.js';
import * as photos from '../site/js/widgets/photos.js';
import * as news from '../site/js/widgets/news.js';
import * as worldclock from '../site/js/widgets/worldclock.js';

const MIN = 60 * 1000;
const STAGGER = { stepMs: 120, maxMs: 1800 };

describe('ambientWork', () => {
  it('renders every card normally while the dashboard is up', () => {
    for (const mod of [weather, lirr, subway, photos, news, iptv, worldclock]) {
      expect(ambientWork(mod.meta, { ambient: false, strip: true })).toBe('render');
      expect(ambientWork(mod.meta, { ambient: false, strip: false })).toBe('render');
    }
  });

  it('keeps the strip sources fetching behind the screensaver, but draws nothing', () => {
    expect(STRIP_SOURCES).toEqual(['weather', 'lirr', 'mnr', 'njt']);
    for (const id of STRIP_SOURCES) {
      expect(ambientWork({ id }, { ambient: true, strip: true })).toBe('fetch');
    }
    expect(ambientWork(weather.meta, { ambient: true, strip: true })).toBe('fetch');
    expect(ambientWork(lirr.meta, { ambient: true, strip: true })).toBe('fetch');
  });

  it('stops the strip sources too when the strip is switched off', () => {
    for (const id of STRIP_SOURCES) {
      expect(ambientWork({ id }, { ambient: true, strip: false })).toBe('skip');
    }
  });

  it('skips every other card entirely, photo cards included', () => {
    // Photos needs no exception: the photo screensaver resolves (and renews)
    // its own manifest, see photos-manifest.js and the ambient tests.
    for (const mod of [subway, photos, news]) {
      expect(ambientWork(mod.meta, { ambient: true, strip: true })).toBe('skip');
    }
  });

  it('keeps Live Video rendering, since its render is what stops the stream', () => {
    expect(ambientWork(iptv.meta, { ambient: true, strip: true })).toBe('render');
    expect(ambientWork(iptv.meta, { ambient: true, strip: false })).toBe('render');
  });

  it('keeps World Clock computing, strip or no strip, so its times come back current', () => {
    expect(ambientWork(worldclock.meta, { ambient: true, strip: true })).toBe('fetch');
    expect(ambientWork(worldclock.meta, { ambient: true, strip: false })).toBe('fetch');
  });
});

describe('freshEnough', () => {
  const now = new Date(2026, 11, 10, 7, 30).getTime();

  it('trusts a fetch inside one refresh period, and no longer', () => {
    expect(freshEnough({ fetchedAt: now - 59 * 1000, now, refreshMs: MIN })).toBe(true);
    expect(freshEnough({ fetchedAt: now - MIN, now, refreshMs: MIN })).toBe(false);
  });

  it('never trusts a card that has not fetched this session', () => {
    expect(freshEnough({ fetchedAt: 0, now, refreshMs: 24 * 60 * MIN })).toBe(false);
  });

  it('holds a daily widget to the local date, not to its 24h period', () => {
    const lastNight = new Date(2026, 11, 9, 23, 50).getTime();
    const thisMorning = new Date(2026, 11, 10, 0, 5).getTime();
    const day = 24 * 60 * MIN;
    expect(freshEnough({ fetchedAt: lastNight, now, refreshMs: day, daily: true })).toBe(false);
    expect(freshEnough({ fetchedAt: thisMorning, now, refreshMs: day, daily: true })).toBe(true);
  });
});

describe('resumeFetchDelays', () => {
  const now = 10_000_000;
  const card = (over) => ({ fetchedAt: 0, refreshMs: MIN, daily: false, hasCache: true, ...over });

  it('deals stale cards the boot stagger, in order, and capped', () => {
    const cards = Array.from({ length: 20 }, () => card());
    const delays = resumeFetchDelays(cards, { now, ...STAGGER });
    expect(delays.slice(0, 4)).toEqual([0, 120, 240, 360]);
    expect(Math.max(...delays)).toBe(1800);
    expect(delays.at(-1)).toBe(1800);
  });

  it('lets a card that fetched recently keep its cadence, and takes no slot for it', () => {
    const delays = resumeFetchDelays([
      card({ fetchedAt: now - 10 * 1000 }), // a strip source that fetched behind the screensaver
      card(),
      card({ fetchedAt: now - 10 * 1000 }),
      card(),
    ], { now, ...STAGGER });
    expect(delays).toEqual([null, 0, null, 120]);
  });

  it('fetches a recently fetched card anyway when it has nothing to repaint from', () => {
    // Storage-blocked boards keep no cache: a "current" card with no payload
    // would otherwise sit blank until its next scheduled run.
    const delays = resumeFetchDelays([card({ fetchedAt: now - 1000, hasCache: false })], { now, ...STAGGER });
    expect(delays).toEqual([0]);
  });

  it('answers nothing for nothing', () => {
    expect(resumeFetchDelays([], { now, ...STAGGER })).toEqual([]);
  });

  it('starts every slot after startMs, and still answers null for a current card', () => {
    const cards = [card(), card({ fetchedAt: now - 1000 }), ...Array.from({ length: 20 }, () => card())];
    const delays = resumeFetchDelays(cards, { now, ...STAGGER, startMs: 5000 });
    expect(delays.slice(0, 3)).toEqual([5000, null, 5120]);
    expect(delays.at(-1)).toBe(6800); // the cap is on the slots, not on the wait
  });
});

// The dashboard's return on real schedules: a window opens on the same minute
// on every board, so the fetches wait out this board's offset, but the repaint
// does not, and a touch ends the wait.
describe('createResume', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 21, 6, 0)); });
  afterEach(() => vi.useRealTimers());

  // A board of `n` cards that sat out the screensaver, each on a long period so
  // the only fetches seen are the return's.
  async function board({ n = 3, offset = 8000 } = {}) {
    const t0 = Date.now();
    const fetches = []; // [card, ms after the return]
    const repaint = vi.fn(() => true);
    const target = new EventTarget();
    const runners = Array.from({ length: n }, (_, i) => {
      const r = { mod: { meta: { refreshMs: 30 * MIN } }, withheld: true, fetchedAt: 0 };
      r.cancel = schedule(async () => { fetches.push([i, Date.now() - t0]); r.fetchedAt = Date.now(); }, 30 * MIN, { jitter: 0, startDelayMs: 20 * MIN });
      r.runSoon = r.cancel.runSoon;
      return r;
    });
    const resumer = createResume({ repaint, ...STAGGER, offset: () => offset, target });
    const touch = (type = 'pointerdown') => target.dispatchEvent(new Event(type));
    return { runners, repaint, resumer, fetches, touch };
  }

  it('repaints at once and holds the fetches for the offset, then deals the slots', async () => {
    const b = await board();
    b.runners[1].withheld = false; // one that was never behind the screensaver
    b.resumer.resume(b.runners);
    expect(b.repaint.mock.calls.map(([r]) => r)).toEqual([b.runners[0], b.runners[2]]);
    await vi.advanceTimersByTimeAsync(7999);
    expect(b.fetches).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(b.fetches).toEqual([[0, 8000], [2, 8120]]);
  });

  it('gives two boards different moments', async () => {
    const [a, b] = [await board({ offset: 3000 }), await board({ offset: 17000 })];
    a.resumer.resume(a.runners);
    b.resumer.resume(b.runners);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(a.fetches[0]).toEqual([0, 3000]);
    expect(b.fetches[0]).toEqual([0, 17000]);
  });

  it('fetches straight away when someone touches the board during the wait', async () => {
    const b = await board();
    b.resumer.resume(b.runners);
    await vi.advanceTimersByTimeAsync(1000);
    b.touch();
    await vi.advanceTimersByTimeAsync(240);
    expect(b.fetches).toEqual([[0, 1000], [1, 1120], [2, 1240]]);
    // Once: the held slots are gone, and a second touch fetches nothing more.
    b.touch('keydown');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(b.fetches).toHaveLength(3);
  });

  // A card with nothing saved whose own fetch was already due inside the wait
  // keeps that time, and has run by the time someone touches the board. The
  // touch moves the fetches still waiting and must not send that one out again.
  it('a touch does not refetch a card whose own fetch already went out', async () => {
    const b = await board();
    const t0 = Date.now();
    const own = [];
    const r = { mod: { meta: { refreshMs: 30 * MIN } }, withheld: true, fetchedAt: 0 };
    r.cancel = schedule(async () => { own.push(Date.now() - t0); r.fetchedAt = Date.now(); }, 30 * MIN, { jitter: 0, startDelayMs: 500 });
    r.runSoon = r.cancel.runSoon;
    b.repaint.mockImplementation((x) => x !== r); // nothing saved to draw for it
    b.resumer.resume([r, ...b.runners]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(own).toEqual([500]);
    b.touch();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(own).toEqual([500]);
    expect(b.fetches.map(([i]) => i)).toEqual([0, 1, 2]);
    r.cancel();
  });

  it('takes no notice of a touch with nothing held back', async () => {
    const b = await board();
    b.touch(); // before any return
    b.resumer.resume(b.runners);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(b.fetches).toHaveLength(3);
    for (const r of b.runners) r.fetchedAt = 0; // old again, long after the wait
    b.touch();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(b.fetches).toHaveLength(3);
  });

  it('teardown leaves nothing pending: the schedules hold the wait, cancel drops the listeners', async () => {
    const b = await board();
    b.resumer.resume(b.runners);
    b.resumer.cancel();
    for (const r of b.runners) r.cancel();
    expect(vi.getTimerCount()).toBe(0);
    b.touch();
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(b.fetches).toEqual([]);
  });

  // main.js boots the board at module scope, so its wiring is read as text (the
  // shell.test.js precedent).
  it('is wired in main.js with this board\'s offset, while the mode clock keeps to the minute', () => {
    const main = readFileSync(resolve(process.cwd(), 'site/js/main.js'), 'utf8');
    expect(main).toMatch(/createResume\(\{\s*repaint: repaintCard, stepMs: BOOT_STAGGER_STEP_MS, maxMs: BOOT_STAGGER_MAX_MS, offset: boardOffset,\s*\}\)/);
    expect(main).toMatch(/cancels\.push\(resumer\.cancel\)/);
    expect(main).toMatch(/else if \(wasAmbient\) resumer\.resume\(runners\);/);
    expect(main).toMatch(/schedule\(applyMode, 60 \* 1000, \{ jitter: 0 \}\)/);
  });
});
