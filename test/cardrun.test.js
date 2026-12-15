/**
 * @vitest-environment happy-dom
 *
 * What a card's refresh leaves behind (cardrun.js), driven on a real card with
 * the real cache, strip state and health vector. main.js cannot be imported
 * under test, so this is the runtime loop's coverage for each way a run ends;
 * main.js only decides when a run happens and hands the outcome over.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installLocalStorage } from './stubs/localstorage.js';
import { buildCard } from '../site/js/card.js';
import { cardRunner, drawCard, restoreCard, fetchFailed, fetchSettled, repaintCard } from '../site/js/cardrun.js';
import { saveCache, loadCache, forgetCacheWrites } from '../site/js/store.js';
import { isStripSourceStale, setStripSourceStale } from '../site/js/ambient.js';
import { healthVector, resetWidgetHealth } from '../site/js/fleet.js';
import { schedule } from '../site/js/scheduler.js';

// A strip source, so the strip's side of each outcome is visible too. Its
// renderer draws `text`, and on a payload of the wrong shape writes half a
// card and throws, the way a renderer meeting an upstream change does.
const mod = {
  meta: { id: 'lirr', title: 'LIRR' },
  render(body, vm) {
    if (!Array.isArray(vm.rows)) {
      body.innerHTML = '<p class="half">';
      throw new TypeError('vm.rows is not iterable');
    }
    body.textContent = vm.rows.join(' ');
  },
};
const GOOD = { rows: ['8:01', '8:15'], updatedAt: 1_700_000_000 };
const NEWER = { rows: ['9:01'] };
const BROKEN = { departures: ['9:01'] }; // the upstream renamed its field

function setup() {
  document.body.innerHTML = '';
  const card = buildCard(mod);
  document.body.appendChild(card);
  const runner = cardRunner({ mod, card, fp: null, draw: (vm) => drawCard(card, mod, vm, {}) });
  return { card, runner, body: card.querySelector('.card__body') };
}
const cached = () => loadCache('lirr')?.data;
const stale = (card) => card.classList.contains('is-stale');

describe('cardrun', () => {
  beforeEach(() => {
    installLocalStorage();
    forgetCacheWrites();
    resetWidgetHealth();
    setStripSourceStale('lirr', false);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  describe('drawCard', () => {
    it('answers whether the payload drew, and contains a renderer that throws', () => {
      const { card, body } = setup();
      expect(drawCard(card, mod, GOOD, {})).toBe(true);
      expect(body.textContent).toBe('8:01 8:15');
      expect(drawCard(card, mod, BROKEN, {})).toBe(false);
      expect(console.error).toHaveBeenCalledWith('[signage] render failed: lirr', expect.any(TypeError));
    });
  });

  describe('a fetch that draws', () => {
    it('saves, marks fresh, clears the strip and the health vector', () => {
      const { card, runner, body } = setup();
      setStripSourceStale('lirr', true);
      expect(fetchSettled(runner, NEWER, 'render')).toBe(true);
      expect(body.textContent).toBe('9:01');
      expect(cached()).toEqual(NEWER);
      expect(stale(card)).toBe(false);
      expect(isStripSourceStale('lirr')).toBe(false);
      expect(healthVector()).toBe('');
      expect(runner.fetchedAt).toBeGreaterThan(0);
    });

    it('keeps a worker-served stale payload dim and reported stale', () => {
      const { card, runner } = setup();
      fetchSettled(runner, { ...GOOD, stale: true }, 'render');
      expect(stale(card)).toBe(true);
      expect(isStripSourceStale('lirr')).toBe(true);
      expect(healthVector()).toBe('lirr=stale');
    });
  });

  describe('a fetch whose payload will not draw', () => {
    it('is not recorded as healthy', () => {
      const { card, runner } = setup();
      fetchSettled(runner, GOOD, 'render');
      expect(fetchSettled(runner, BROKEN, 'render')).toBe(false);
      expect(stale(card)).toBe(true);
      expect(isStripSourceStale('lirr')).toBe(true);
      expect(healthVector()).toBe('lirr=render');
    });

    it('puts the last good payload back on the card, under its own age', () => {
      const { card, runner, body } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchSettled(runner, BROKEN, 'render');
      expect(body.querySelector('.half')).toBeNull(); // not left half-drawn
      expect(body.textContent).toBe('8:01 8:15');
      expect(card.querySelector('.card__stamp').hidden).toBe(false); // "as of" GOOD's time
    });

    it('does not replace the good payload in the cache, so the next boot restores one that draws', () => {
      const first = setup();
      fetchSettled(first.runner, GOOD, 'render');
      fetchSettled(first.runner, BROKEN, 'render');
      expect(cached()).toEqual(GOOD);

      const next = setup(); // a reload
      restoreCard(next.runner);
      expect(next.body.textContent).toBe('8:01 8:15');
    });

    it('does not count as a current fetch, so the screensaver\'s return fetches again', () => {
      const { runner } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchSettled(runner, BROKEN, 'render');
      expect(runner.fetchedAt).toBe(0);
    });

    it('saves nothing when there was never a good payload, and leaves the card marked', () => {
      const { card, runner } = setup();
      expect(fetchSettled(runner, BROKEN, 'render')).toBe(false);
      expect(cached()).toBeUndefined();
      expect(stale(card)).toBe(true);
      expect(healthVector()).toBe('lirr=render');
    });

    it('contains a second throw from the redraw', () => {
      const { runner } = setup();
      fetchSettled(runner, GOOD, 'render');
      // The renderer now fails on everything, the good payload included.
      runner.draw = (vm) => drawCard(runner.card, { ...mod, render() { throw new Error('dead'); } }, vm, {});
      expect(() => fetchSettled(runner, BROKEN, 'render')).not.toThrow();
      expect(healthVector()).toBe('lirr=render');
    });

    it('recovers on the next payload that draws', () => {
      const { card, runner } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchSettled(runner, BROKEN, 'render');
      fetchSettled(runner, NEWER, 'render');
      expect(stale(card)).toBe(false);
      expect(healthVector()).toBe('');
      expect(cached()).toEqual(NEWER);
    });

    it('does not make the scheduler back off: the fetch itself succeeded', async () => {
      vi.useFakeTimers();
      try {
        const { runner } = setup();
        fetchSettled(runner, GOOD, 'render');
        // main.js's run body, minus the screen: fetch, then hand the outcome over.
        const cancel = schedule(async () => {
          let vm;
          try { vm = await Promise.resolve(BROKEN); } catch (err) { fetchFailed(runner); throw err; }
          fetchSettled(runner, vm, 'render');
        }, 1000, { jitter: 0 });
        await vi.advanceTimersByTimeAsync(0);
        expect(healthVector()).toBe('lirr=render');
        expect(cancel.backedOff()).toBe(false);
        cancel();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('a fetch that throws', () => {
    it('reports the error and dims the card under the cache\'s age', () => {
      const { card, runner, body } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchFailed(runner);
      expect(healthVector()).toBe('lirr=error');
      expect(isStripSourceStale('lirr')).toBe(true);
      expect(stale(card)).toBe(true);
      expect(body.textContent).toBe('8:01 8:15'); // what it showed, untouched
    });
  });

  describe('the boot restore', () => {
    it('paints the cache dimmed, and leaves the strip and the health vector to the first fetch', () => {
      saveCache('lirr', GOOD, GOOD.updatedAt);
      setStripSourceStale('lirr', false);
      const { card, runner, body } = setup();
      restoreCard(runner);
      expect(body.textContent).toBe('8:01 8:15');
      expect(stale(card)).toBe(true);
      expect(isStripSourceStale('lirr')).toBe(false);
      expect(healthVector()).toBe('');
    });

    it('reports a saved payload that will not draw, since nothing else would', () => {
      saveCache('lirr', BROKEN, GOOD.updatedAt);
      const { card, runner } = setup();
      restoreCard(runner);
      expect(stale(card)).toBe(true);
      expect(healthVector()).toBe('lirr=render');
    });

    it('gives a later broken fetch the restored payload to fall back on', () => {
      saveCache('lirr', GOOD, GOOD.updatedAt);
      const { runner, body } = setup();
      restoreCard(runner);
      fetchSettled(runner, BROKEN, 'render');
      expect(body.textContent).toBe('8:01 8:15');
      expect(cached()).toEqual(GOOD);
    });
  });

  describe('behind the screensaver and back', () => {
    it('holds a fetch-only payload undrawn but saved, for the strip', () => {
      const { runner, body } = setup();
      fetchSettled(runner, GOOD, 'render');
      expect(fetchSettled(runner, NEWER, 'fetch')).toBe(true);
      expect(body.textContent).toBe('8:01 8:15');
      expect(cached()).toEqual(NEWER);
      expect(runner.withheld).toBe(true);
    });

    it('repaints the held payload on return', () => {
      const { runner, body } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchSettled(runner, NEWER, 'fetch');
      expect(repaintCard(runner)).toBe(true);
      expect(body.textContent).toBe('9:01');
      expect(runner.withheld).toBe(false);
      expect(runner.held).toBeNull();
      expect(healthVector()).toBe('');
    });

    it('treats a held payload that will not draw like a fresh one that would not', () => {
      const { card, runner, body } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchSettled(runner, BROKEN, 'fetch'); // the strip needed it saved
      expect(cached()).toEqual(BROKEN);
      expect(healthVector()).toBe(''); // nothing drew yet, so nothing is known

      expect(repaintCard(runner)).toBe(true);
      expect(body.textContent).toBe('8:01 8:15');
      expect(stale(card)).toBe(true);
      expect(isStripSourceStale('lirr')).toBe(true);
      expect(healthVector()).toBe('lirr=render');
      expect(runner.fetchedAt).toBe(0); // the return fetches it again
      // The cache goes back to the payload that draws, with its own "as of".
      expect(loadCache('lirr')).toMatchObject({ data: GOOD, t: GOOD.updatedAt });
    });

    it('repaints from the cache when nothing was held', () => {
      saveCache('lirr', GOOD, GOOD.updatedAt);
      const { runner, body } = setup();
      runner.withheld = true;
      expect(repaintCard(runner)).toBe(true);
      expect(body.textContent).toBe('8:01 8:15');
    });

    it('answers false with nothing to repaint from', () => {
      const { runner } = setup();
      runner.withheld = true;
      expect(repaintCard(runner)).toBe(false);
      expect(runner.withheld).toBe(false);
    });
  });
});
