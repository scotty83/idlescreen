/**
 * @vitest-environment happy-dom
 *
 * The runtime's screensaver decisions (runplan.js): which cards keep working
 * behind the screensaver, and which fetch again, when, once the dashboard is
 * back. main.js cannot be imported under test, so these answers are the
 * runtime loop's coverage; main.js only carries them out.
 */
import { describe, it, expect } from 'vitest';
import { ambientWork, freshEnough, resumeFetchDelays } from '../site/js/runplan.js';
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
});
