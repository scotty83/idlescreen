/**
 * @vitest-environment happy-dom
 *
 * What a card's refresh leaves behind (cardrun.js), driven on a real card with
 * the real cache, strip state and health vector. main.js cannot be imported
 * under test, so this is the runtime loop's coverage for each way a run ends;
 * main.js only decides when a run happens and hands the outcome over.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { installLocalStorage } from './stubs/localstorage.js';
import { buildCard, cardStatus, setCardConfigSource } from '../site/js/card.js';
import { cardRunner, drawCard, restoreCard, nameSetting, fetchFailed, fetchSettled, lastPayload, lastPayloadAt, repaintCard, tickCard, tickCards, settingOf } from '../site/js/cardrun.js';
import { saveCache, loadCache, forgetCacheWrites, cacheFingerprint } from '../site/js/store.js';
import { initExpand, setExpandSource, isExpandOpen, closeExpand } from '../site/js/expand.js';
import { renderImageCard } from '../site/js/imageshow.js';
import { isStripSourceStale, setStripSourceStale } from '../site/js/ambient.js';
import { healthVector, resetWidgetHealth } from '../site/js/fleet.js';
import { schedule } from '../site/js/scheduler.js';
import { createResume } from '../site/js/runplan.js';

// A strip source, so the strip's side of each outcome is visible too. Its
// renderer draws `text`, and on a payload of the wrong shape writes half a
// card and throws, the way a renderer meeting an upstream change does.
const mod = {
  meta: { id: 'lirr', title: 'LIRR', noun: 'departures' },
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

function setup({ widget = mod, fp = null, setting = '' } = {}) {
  document.body.innerHTML = '';
  const card = buildCard(widget);
  document.body.appendChild(card);
  const runner = cardRunner({ mod: widget, card, fp, setting, draw: (vm, ctx) => drawCard(card, widget, vm, {}, ctx) });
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

    it('saves nothing when there was never a good payload, and says it could not load', () => {
      const { card, runner } = setup();
      expect(fetchSettled(runner, BROKEN, 'render')).toBe(false);
      expect(cached()).toBeUndefined();
      expect(cardStatus(card)).toBe('failed');
      expect(card.querySelector('.half')).toBeNull(); // the half-drawn body is gone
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

  // What main.js hands the next fetch, for a widget that must keep part of it.
  describe('lastPayload', () => {
    it('is null on a card with nothing, then the payload it last drew', () => {
      const { runner } = setup();
      expect(lastPayload(runner)).toBeNull();
      fetchSettled(runner, GOOD, 'render');
      expect(lastPayload(runner)).toBe(GOOD);
      fetchSettled(runner, BROKEN, 'render'); // did not draw, so it is not the last good one
      expect(lastPayload(runner)).toBe(GOOD);
      fetchFailed(runner);
      expect(lastPayload(runner)).toBe(GOOD);
    });

    it('is the newer one a fetch behind the screensaver held', () => {
      const { runner } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchSettled(runner, NEWER, 'fetch');
      expect(lastPayload(runner)).toBe(NEWER);
    });

    it('is the saved one after a reload, but not one fetched for another setting', () => {
      const here = cacheFingerprint({ lat: 1, lon: 2 });
      fetchSettled(setup({ fp: here }).runner, GOOD, 'render');
      const reloaded = setup({ fp: here }).runner;
      restoreCard(reloaded);
      expect(lastPayload(reloaded)).toEqual(GOOD);
      const moved = setup({ fp: cacheFingerprint({ lat: 3, lon: 4 }) }).runner;
      restoreCard(moved);
      expect(lastPayload(moved)).toBeNull();
    });

    it('comes with its age: its own source time, or when it was saved', () => {
      const { runner } = setup();
      expect(lastPayloadAt(runner)).toBeNull();
      runner.good = { data: { ...GOOD, updatedAt: undefined }, t: 1000 };
      expect(lastPayloadAt(runner)).toBe(1000);
      runner.held = { data: { ...GOOD, updatedAt: 2000 }, t: 3000 };
      expect(lastPayloadAt(runner)).toBe(2000);
    });

    it('is handed to every fetch in main.js', () => {
      const main = readFileSync(resolve(process.cwd(), 'site/js/main.js'), 'utf8');
      expect(main).toMatch(/mod\.fetchData\(cfg, net, \{ last: lastPayload\(runner\), lastAt: lastPayloadAt\(runner\) \}\)/);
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

    it('reports a saved payload that will not draw, since nothing else would, and says so on the card', () => {
      saveCache('lirr', BROKEN, GOOD.updatedAt);
      const { card, runner } = setup();
      restoreCard(runner);
      expect(cardStatus(card)).toBe('failed');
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

  describe('a card with nothing it can truthfully draw', () => {
    // 8:12 AM local, the mockups' "now".
    const AT_812 = new Date(2026, 11, 15, 8, 12, 0).getTime();
    const status = (card) => ({
      head: card.querySelector('.card__status-head')?.textContent ?? null,
      note: card.querySelector('.card__status-note')?.textContent ?? null,
      stamp: card.querySelector('.card__stamp').hidden ? null : card.querySelector('.card__stamp').textContent,
    });
    afterEach(() => {
      vi.useRealTimers();
      setCardConfigSource(null);
    });

    it('waits with no saved payload: what it is loading, and for which setting', () => {
      const { card, runner } = setup({ setting: 'Great Neck' });
      restoreCard(runner);
      expect(cardStatus(card)).toBe('waiting');
      expect(status(card)).toEqual({ head: 'Loading departures', note: 'For Great Neck', stamp: null });
      expect(stale(card)).toBe(false); // nothing on it to discount
      expect(healthVector()).toBe(''); // waiting reports nothing
    });

    it('asks a label given as a function each time, so one named only after a load still shows', () => {
      let name = '';
      const { card, runner } = setup({ setting: () => name });
      restoreCard(runner);
      expect(status(card).note).toBeNull();
      name = 'Great Neck';
      restoreCard(runner);
      expect(status(card).note).toBe('For Great Neck');
    });

    it('drops the second line when the widget names no setting', () => {
      const { card, runner } = setup();
      restoreCard(runner);
      expect(status(card)).toEqual({ head: 'Loading departures', note: null, stamp: null });
    });

    it('waits rather than painting a payload saved for a different setting', () => {
      saveCache('lirr', GOOD, GOOD.updatedAt, cacheFingerprint({ station: 'Babylon' }));
      const { card, runner, body } = setup({ fp: cacheFingerprint({ station: 'Great Neck' }), setting: 'Great Neck' });
      restoreCard(runner);
      expect(body.textContent).not.toContain('8:01');
      expect(cardStatus(card)).toBe('waiting');
      expect(status(card).note).toBe('For Great Neck');
    });

    it('waits on an entry saved before the widget fingerprinted its cache', () => {
      saveCache('lirr', GOOD, GOOD.updatedAt); // no fp: an older build wrote it
      const { card, runner, body } = setup({ fp: cacheFingerprint({ station: 'Great Neck' }) });
      restoreCard(runner);
      expect(body.textContent).not.toContain('8:01');
      expect(cardStatus(card)).toBe('waiting');
    });

    it('says a failed first fetch could not load, stamps the corner, and moves the time on each failure', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(AT_812);
      const { card, runner } = setup({ setting: 'Great Neck' });
      restoreCard(runner);
      fetchFailed(runner);
      expect(cardStatus(card)).toBe('failed');
      expect(status(card)).toEqual({ head: 'Couldn\u2019t load departures', note: 'Last tried 8:12 AM. Retrying.', stamp: 'not loaded' });
      expect(healthVector()).toBe('lirr=error');
      expect(isStripSourceStale('lirr')).toBe(true);

      vi.setSystemTime(AT_812 + 2 * 60 * 1000);
      fetchFailed(runner);
      expect(status(card).note).toBe('Last tried 8:14 AM. Retrying.');
    });

    it('prints the time on the board\'s 24-hour clock when it keeps one', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 11, 15, 20, 12, 0).getTime());
      setCardConfigSource(() => ({ clock24: true }));
      const { card, runner } = setup();
      fetchFailed(runner);
      expect(status(card).note).toBe('Last tried 20:12. Retrying.');
    });

    it('gives way to the card the moment a payload draws', () => {
      const { card, runner, body } = setup({ setting: 'Great Neck' });
      restoreCard(runner);
      fetchFailed(runner);
      fetchSettled(runner, GOOD, 'render');
      expect(cardStatus(card)).toBeNull();
      expect(card.querySelector('.card__status')).toBeNull();
      expect(body.textContent).toBe('8:01 8:15');
      expect(card.querySelector('.card__stamp').hidden).toBe(true);
      expect(stale(card)).toBe(false);
      expect(healthVector()).toBe('');
    });

    it('leaves a card that has drawn exactly as it was on a failed fetch', () => {
      const { card, runner, body } = setup();
      fetchSettled(runner, GOOD, 'render');
      fetchFailed(runner);
      expect(cardStatus(card)).toBeNull();
      expect(body.textContent).toBe('8:01 8:15');
      expect(stale(card)).toBe(true);
      expect(card.querySelector('.card__stamp').textContent).toMatch(/^as of /);
    });

    it('says it could not load a fetched payload that will not draw with nothing behind it', () => {
      const { card, runner } = setup();
      restoreCard(runner);
      expect(fetchSettled(runner, BROKEN, 'render')).toBe(false);
      expect(status(card).head).toBe('Couldn\u2019t load departures');
      expect(status(card).stamp).toBe('not loaded');
      expect(healthVector()).toBe('lirr=render');
    });

    it('opens nothing when tapped, whatever a renderer that threw had registered', () => {
      document.body.innerHTML = '<main id="grid"></main>';
      const grid = document.querySelector('#grid');
      initExpand(grid);
      const opener = {
        meta: { id: 'markets', title: 'Markets', noun: 'quotes' },
        render(body, vm) {
          setExpandSource(body, () => ({ title: 'Markets', bodyHtml: '<p>every quote</p>' }));
          if (!vm.ok) throw new TypeError('shape changed');
          body.textContent = 'quotes';
        },
      };
      const card = buildCard(opener);
      grid.appendChild(card);
      const runner = cardRunner({ mod: opener, card, fp: null, draw: (vm, ctx) => drawCard(card, opener, vm, {}, ctx) });
      fetchSettled(runner, { ok: false }, 'render');
      expect(cardStatus(card)).toBe('failed');
      expect(card.classList.contains('is-expandable')).toBe(false);
      expect(card.getAttribute('role')).toBeNull();
      card.click();
      expect(isExpandOpen()).toBe(false);
      closeExpand();
    });

    it('opens no image viewer from an image card in a status state', () => {
      const opened = vi.fn();
      const pic = {
        meta: { id: 'art', title: 'Art', noun: 'artwork' },
        render(body, vm) {
          renderImageCard(body, { src: 'https://x.test/a.jpg', onOpen: opened });
          if (!vm.ok) throw new TypeError('shape changed');
        },
      };
      const { card, runner } = setup({ widget: pic });
      fetchSettled(runner, { ok: false }, 'render');
      expect(cardStatus(card)).toBe('failed');
      card.click();
      expect(opened).not.toHaveBeenCalled();
    });

    it('comes back from the screensaver in the state it was in', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(AT_812);
      const { card, runner } = setup({ setting: 'Great Neck' });
      restoreCard(runner);
      runner.withheld = true;
      expect(repaintCard(runner)).toBe(false);
      expect(status(card)).toEqual({ head: 'Loading departures', note: 'For Great Neck', stamp: null });

      fetchFailed(runner);
      runner.withheld = true;
      expect(repaintCard(runner)).toBe(false);
      expect(status(card)).toEqual({ head: 'Couldn\u2019t load departures', note: 'Last tried 8:12 AM. Retrying.', stamp: 'not loaded' });
    });

    it('draws what it fetched behind the screensaver on return, under the mark that fetch earned', () => {
      const { card, runner, body } = setup();
      restoreCard(runner);
      fetchSettled(runner, { ...GOOD, stale: true }, 'fetch'); // held for the strip, undrawn
      expect(cardStatus(card)).toBe('waiting');
      expect(repaintCard(runner)).toBe(true);
      expect(cardStatus(card)).toBeNull();
      expect(body.textContent).toBe('8:01 8:15');
      expect(stale(card)).toBe(true);
      expect(card.querySelector('.card__stamp').textContent).toMatch(/^as of /);
    });

    it('treats a payload held behind the screensaver as something to keep when the next fetch fails', () => {
      const { card, runner, body } = setup();
      restoreCard(runner);
      fetchSettled(runner, GOOD, 'fetch');
      fetchFailed(runner);
      expect(healthVector()).toBe('lirr=error');
      repaintCard(runner);
      expect(cardStatus(card)).toBeNull();
      expect(body.textContent).toBe('8:01 8:15');
      expect(stale(card)).toBe(true); // the failure's mark, not a fresh card
    });
  });

  describe('the draw context', () => {
    const seen = [];
    const ticking = {
      meta: { id: 'njt', title: 'NJ Transit', noun: 'departures', tick: true },
      render(body, vm, _cfg, ctx) {
        seen.push(ctx);
        if (!Array.isArray(vm.rows)) throw new TypeError('vm.rows is not iterable');
        body.textContent = vm.rows.join(' ');
      },
    };
    beforeEach(() => { seen.length = 0; setStripSourceStale('njt', false); });
    afterEach(() => vi.useRealTimers());
    const last = () => seen[seen.length - 1];

    it('hands every renderer { nowMs, stale }, the current time unless the caller names one', () => {
      const { card } = setup({ widget: ticking });
      const before = Date.now();
      drawCard(card, ticking, GOOD, {});
      expect(last().nowMs).toBeGreaterThanOrEqual(before);
      expect(last().stale).toBe(false);
      drawCard(card, ticking, GOOD, {}, { nowMs: 1_783_000_000_000, stale: true });
      expect(last()).toEqual({ nowMs: 1_783_000_000_000, stale: true });
    });

    it('says stale exactly when the card carries the stale mark', () => {
      saveCache('njt', GOOD, GOOD.updatedAt);
      const { card, runner } = setup({ widget: ticking });
      const agrees = () => expect(last().stale).toBe(stale(card));

      restoreCard(runner); // a boot from cache
      expect(last().stale).toBe(true);
      agrees();
      fetchSettled(runner, NEWER, 'render'); // fresh
      expect(last().stale).toBe(false);
      agrees();
      fetchSettled(runner, { ...GOOD, stale: true }, 'render'); // the worker's stale fallback
      expect(last().stale).toBe(true);
      agrees();
      fetchSettled(runner, NEWER, 'render');
      fetchFailed(runner); // a failed refresh, then the minute tick
      tickCard(runner);
      expect(last().stale).toBe(true);
      agrees();
      fetchSettled(runner, BROKEN, 'render'); // the fallback redraw of the good payload
      expect(last().stale).toBe(true);
      agrees();
      fetchSettled(runner, GOOD, 'fetch'); // behind the screensaver, then back
      repaintCard(runner);
      expect(last().stale).toBe(false);
      agrees();
    });
  });

  describe('the minute tick', () => {
    const draws = [];
    const ticking = {
      meta: { id: 'njt', title: 'NJ Transit', noun: 'departures', tick: true },
      render(body, vm, _cfg, ctx) {
        draws.push(ctx.nowMs);
        if (vm.explode) throw new Error('renderer broke');
        body.textContent = `${vm.rows.join(' ')} @${ctx.nowMs}`;
      },
    };
    beforeEach(() => { draws.length = 0; setStripSourceStale('njt', false); });
    afterEach(() => vi.useRealTimers());

    it('redraws a tick card from its good payload at the new minute, and touches nothing else', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(1_783_000_000_000);
      const { card, runner, body } = setup({ widget: ticking });
      fetchSettled(runner, GOOD, 'render');
      const storage = window.localStorage;
      const writes = vi.spyOn(storage, 'setItem');
      const savedBefore = storage.getItem('sgn.cache.njt');
      const fetchedAt = runner.fetchedAt;
      fetchFailed(runner); // dimmed, reported, strip-stale: the tick must keep all of it
      const runSoon = vi.fn();
      runner.runSoon = runSoon;

      vi.setSystemTime(1_783_000_060_000);
      expect(tickCard(runner)).toBe(true);
      expect(draws.at(-1)).toBe(1_783_000_060_000);
      expect(body.textContent).toBe('8:01 8:15 @1783000060000');
      expect(writes).not.toHaveBeenCalled();
      expect(storage.getItem('sgn.cache.njt')).toBe(savedBefore);
      expect(stale(card)).toBe(true);
      expect(card.querySelector('.card__stamp').textContent).toMatch(/^as of /);
      expect(healthVector()).toBe('njt=error');
      expect(isStripSourceStale('njt')).toBe(true);
      expect(runner.fetchedAt).toBe(fetchedAt);
      expect(runSoon).not.toHaveBeenCalled();
    });

    it('leaves a card without meta.tick alone', () => {
      const { runner } = setup();
      fetchSettled(runner, GOOD, 'render');
      expect(tickCard(runner)).toBe(false);
    });

    it('retimes a card that asks for it instead of drawing it again, and contains a throw', () => {
      const retime = vi.fn();
      const { runner, body } = setup({ widget: { ...ticking, meta: { ...ticking.meta, tick: false }, retime } });
      expect(tickCard(runner)).toBe(false); // nothing drawn yet
      fetchSettled(runner, GOOD, 'render');
      draws.length = 0;
      expect(tickCard(runner)).toBe(true);
      expect(retime).toHaveBeenCalledWith(body, expect.any(Number));
      expect(draws).toEqual([]);
      retime.mockImplementation(() => { throw new Error('broke'); });
      expect(tickCard(runner)).toBe(false);
    });

    it('skips a card in a status state', () => {
      const { card, runner } = setup({ widget: ticking });
      restoreCard(runner);
      expect(tickCard(runner)).toBe(false);
      fetchFailed(runner);
      expect(tickCards([runner])).toBe(0);
      expect(cardStatus(card)).toBe('failed');
      expect(draws).toEqual([]);
    });

    it('sits the screensaver out', () => {
      const { runner } = setup({ widget: ticking });
      fetchSettled(runner, GOOD, 'render');
      draws.length = 0;
      expect(tickCards([runner], { ambient: true })).toBe(0);
      expect(draws).toEqual([]);
      expect(tickCards([runner], { ambient: false })).toBe(1);
    });

    it('contains a renderer that throws, and the rest of the board still ticks', () => {
      const a = setup({ widget: ticking });
      fetchSettled(a.runner, GOOD, 'render');
      a.runner.good = { data: { explode: true }, t: 0 };
      const other = { ...ticking, meta: { ...ticking.meta, id: 'path' } };
      const card = buildCard(other);
      document.body.appendChild(card);
      const b = cardRunner({ mod: other, card, fp: null, draw: (vm, ctx) => drawCard(card, other, vm, {}, ctx) });
      fetchSettled(b, NEWER, 'render');
      expect(() => tickCards([a.runner, b])).not.toThrow();
      expect(card.querySelector('.card__body').textContent).toMatch(/^9:01 @/);
      expect(healthVector()).toBe(''); // a tick reports nothing, even a failed one
    });
  });

  describe('settingOf', () => {
    it('reads the widget\'s own label, and never throws', () => {
      expect(settingOf({ meta: { settingLabel: (cfg) => cfg.loc.label } }, { loc: { label: 'Chicago' } })).toBe('Chicago');
      expect(settingOf({ meta: {} }, {})).toBe('');
      expect(settingOf({ meta: { settingLabel: (cfg) => cfg.loc.label } }, {})).toBe('');
    });
  });
  describe('review fixes, 2026-12-15', () => {
    // A countdown card whose renderer shows what the draw was told.
    const ticker = {
      meta: { id: 'bus', title: 'Express Bus', noun: 'arrivals', tick: true, refreshMs: 60_000 },
      render(body, vm, _cfg, { stale }) { body.textContent = stale ? 'old' : 'fresh'; },
    };

    it('redraws a countdown card the moment a fetch failure turns its data old', () => {
      const { runner, body } = setup({ widget: ticker });
      fetchSettled(runner, { rows: [] }, 'render');
      expect(body.textContent).toBe('fresh');
      fetchFailed(runner);
      expect(body.textContent).toBe('old');
    });

    it('does not redraw a card hidden behind the screensaver on a failure', () => {
      const { runner, body } = setup({ widget: ticker });
      fetchSettled(runner, { rows: [] }, 'render');
      runner.withheld = true;
      fetchFailed(runner);
      expect(body.textContent).toBe('fresh');
    });

    it('repaints a countdown card that sat out a long screensaver as old data', () => {
      const { card, runner, body } = setup({ widget: ticker });
      fetchSettled(runner, { rows: [] }, 'render');
      runner.withheld = true;
      runner.fetchedAt = Date.now() - 8 * 3600 * 1000;
      expect(repaintCard(runner)).toBe(true);
      expect(body.textContent).toBe('old');
      expect(stale(card)).toBe(true); // and says so, until the fetch settles
    });

    it('keeps it old on the minute ticks after that, until the fetch settles', () => {
      const { card, runner, body } = setup({ widget: ticker });
      fetchSettled(runner, { rows: [] }, 'render');
      runner.withheld = true;
      runner.fetchedAt = Date.now() - 8 * 3600 * 1000;
      repaintCard(runner);
      tickCard(runner);
      tickCard(runner);
      expect(body.textContent).toBe('old');
      expect(stale(card)).toBe(true);
      fetchSettled(runner, { rows: [] }, 'render');
      expect(stale(card)).toBe(false);
      expect(body.textContent).toBe('fresh');
      tickCard(runner);
      expect(body.textContent).toBe('fresh');
    });

    it('goes on ticking as fresh while a fetch is merely a little late', () => {
      const { runner, body } = setup({ widget: ticker });
      fetchSettled(runner, { rows: [] }, 'render');
      runner.fetchedAt = Date.now() - 90_000;
      tickCard(runner);
      expect(body.textContent).toBe('fresh');
    });

    it('repaints one fetched moments ago as fresh', () => {
      const { runner, body } = setup({ widget: ticker });
      fetchSettled(runner, { rows: [] }, 'render');
      runner.withheld = true;
      repaintCard(runner);
      expect(body.textContent).toBe('fresh');
    });

    it('repaints from what the card last drew when its cache could not be written', () => {
      const { runner, body } = setup();
      fetchSettled(runner, GOOD, 'render');
      const full = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
      fetchSettled(runner, NEWER, 'render');
      full.mockRestore();
      expect(cached()).toEqual(GOOD); // the older payload is what storage still holds
      runner.withheld = true;
      expect(repaintCard(runner)).toBe(true);
      expect(body.textContent).toBe('9:01');
    });

    it('stamps a failure with the age of what the card shows, saved or not', () => {
      const { card, runner } = setup();
      const full = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
      fetchSettled(runner, NEWER, 'render');
      fetchFailed(runner);
      full.mockRestore();
      expect(stale(card)).toBe(true);
      expect(card.querySelector('.card__stamp').hidden).toBe(false);
      expect(card.querySelector('.card__stamp').textContent).toMatch(/^as of /);
    });

    it('a setting named late does not wipe the mark of a payload held behind the screensaver', async () => {
      let ready;
      const widget = { ...mod, settingReady: () => new Promise((r) => { ready = r; }) };
      const { card, runner, body } = setup({ widget, fp: 'x' });
      restoreCard(runner);
      nameSetting(runner, {});
      await new Promise((r) => setTimeout(r, 0));
      fetchSettled(runner, { ...GOOD, stale: true }, 'fetch');
      ready();
      await new Promise((r) => setTimeout(r, 0));
      expect(stale(card)).toBe(true);
      repaintCard(runner);
      expect(body.textContent).toBe('8:01 8:15');
      expect(stale(card)).toBe(true);
      expect(card.querySelector('.card__stamp').textContent).toMatch(/^as of /);
    });

    it('names a waiting card once the widget can name its setting', async () => {
      let name = '';
      const widget = { ...mod, settingReady: async () => { name = 'Great Neck'; } };
      const { card, runner, body } = setup({ widget, fp: 'x', setting: () => name });
      restoreCard(runner);
      expect(body.textContent).not.toContain('Great Neck');
      nameSetting(runner, {});
      await new Promise((r) => setTimeout(r, 0));
      expect(cardStatus(card)).toBe('waiting');
      expect(body.textContent).toContain('For Great Neck');
    });

    it('leaves a card that has drawn alone, and survives a list that will not load', async () => {
      const widget = { ...mod, settingReady: async () => { throw new Error('offline'); } };
      const { runner, body } = setup({ widget, fp: 'x' });
      restoreCard(runner);
      nameSetting(runner, {});
      fetchSettled(runner, GOOD, 'render');
      await new Promise((r) => setTimeout(r, 0));
      expect(body.textContent).toBe('8:01 8:15');
    });
  });

  // A schedule window opens in the morning on a board that has shown its
  // screensaver all night: the real repaint under the real return, whose
  // fetches wait. The card must not pass last evening's answer off as current
  // for the length of that wait.
  describe('a scheduled return', () => {
    const MIN = 60_000;
    const EVENING = new Date(2026, 11, 20, 18, 0).getTime();
    const MORNING = new Date(2026, 11, 21, 8, 0).getTime();
    beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(EVENING); });
    afterEach(() => vi.useRealTimers());

    // One card on its own schedule, which last fetched at `fetched` and sat out
    // the screensaver from then until `back`.
    async function overnight({ meta = {}, fetched = EVENING, back = MORNING, answer = async () => ({ rows: ['Delays'] }), wide = false } = {}) {
      vi.setSystemTime(fetched);
      const draws = [];
      const widget = {
        meta: { id: 'subway', title: 'Subway Status', noun: 'status', refreshMs: 2 * MIN, ...meta },
        render(body, vm, _cfg, { stale: old }) { draws.push(old); body.textContent = vm.rows.join(' '); if (wide) body.dataset.fit = 'measured'; },
      };
      const { card, runner, body } = setup({ widget });
      if (wide) card.dataset.w = '2';
      fetchSettled(runner, { rows: ['Good Service'] }, 'render');
      runner.withheld = true;
      vi.setSystemTime(back);
      draws.length = 0;
      const cancel = schedule(async () => {
        let vm;
        try { vm = await answer(); } catch (err) { fetchFailed(runner); throw err; }
        fetchSettled(runner, vm, 'render');
      }, 60 * MIN, { jitter: 0, startDelayMs: 60 * MIN });
      runner.runSoon = cancel.runSoon;
      const resumer = createResume({ repaint: repaintCard, stepMs: 120, maxMs: 1800, offset: () => 15_000, target: new EventTarget() });
      resumer.resume([runner]);
      return { card, body, draws, stamp: card.querySelector('.card__stamp'), done: () => { cancel(); resumer.cancel(); } };
    }

    it('shows last evening\'s answer at once, dimmed under its own time, until the refresh succeeds', async () => {
      const b = await overnight();
      expect(b.body.textContent).toBe('Good Service');
      expect(stale(b.card)).toBe(true);
      expect(b.stamp.hidden).toBe(false);
      expect(b.stamp.textContent).toBe('as of Sun 6:00 PM');
      expect(b.draws).toEqual([true]);
      expect(healthVector()).toBe(''); // nothing has failed
      await vi.advanceTimersByTimeAsync(14_999);
      expect(stale(b.card)).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(b.body.textContent).toBe('Delays');
      expect(stale(b.card)).toBe(false);
      expect(b.stamp.hidden).toBe(true);
      b.done();
    });

    it('stays under that time when the refresh fails', async () => {
      const b = await overnight({ answer: async () => { throw new Error('offline'); } });
      await vi.advanceTimersByTimeAsync(15_000);
      expect(b.body.textContent).toBe('Good Service');
      expect(b.stamp.textContent).toBe('as of Sun 6:00 PM');
      expect(healthVector()).toBe('subway=error');
      b.done();
    });

    it('leaves a payload inside its interval, or a little past it, as it was', async () => {
      for (const minutes of [1, 3]) {
        const b = await overnight({ back: EVENING + minutes * MIN });
        expect(stale(b.card), `${minutes} min`).toBe(false);
        expect(b.stamp.hidden).toBe(true);
        expect(b.draws).toEqual([false]);
        b.done();
      }
    });

    it('holds a daily card to its date, not to its 24 hours', async () => {
      const daily = { id: 'wotd', daily: true, refreshMs: 24 * 60 * MIN };
      const yesterday = await overnight({ meta: daily });
      expect(stale(yesterday.card)).toBe(true);
      yesterday.done();
      const today = await overnight({ meta: daily, fetched: MORNING - 7 * 60 * MIN });
      expect(stale(today.card)).toBe(false);
      today.done();
    });

    it('draws a two-wide card once, with its stamp line already in place', async () => {
      const b = await overnight({ wide: true });
      expect(b.stamp.hidden).toBe(false);
      expect(b.draws).toEqual([true]);
      b.done();
    });
  });

  // A two-wide card's stamp is a line under its title (main.css), so the body
  // is shorter while it shows: a body fitted before the stamp came or went is
  // drawn again.
  describe('the stamp line on a two-wide card', () => {
    const counting = (fitted = true) => {
      const draws = [];
      // `fitted` stands in for capacity.js fitList, which marks a body it measured.
      const widget = { meta: mod.meta, render(body, vm, cfg, ctx) { draws.push(ctx.stale); mod.render(body, vm); if (fitted) body.dataset.fit = 'measured'; } };
      return { draws, ...setup({ widget }) };
    };

    it('draws again when the stamp appears and when it goes', () => {
      const { draws, card, runner } = counting();
      card.dataset.w = '2';
      fetchSettled(runner, GOOD, 'render');
      expect(draws).toEqual([false]);
      fetchFailed(runner);
      expect(draws).toEqual([false, true]);
      fetchFailed(runner); // still stamped: nothing moved
      expect(draws).toEqual([false, true]);
      fetchSettled(runner, NEWER, 'render');
      expect(draws).toEqual([false, true, false, false]);
      expect(stale(card)).toBe(false);
    });

    it('leaves alone a wider card, a body that did not measure itself, and a card behind the screensaver', () => {
      const wide = counting();
      wide.card.dataset.w = '3';
      fetchSettled(wide.runner, GOOD, 'render');
      fetchFailed(wide.runner);
      expect(wide.draws).toEqual([false]);

      const unfitted = counting(false); // an image card: nothing to fit again
      unfitted.card.dataset.w = '2';
      fetchSettled(unfitted.runner, GOOD, 'render');
      fetchFailed(unfitted.runner);
      expect(unfitted.draws).toEqual([false]);

      const hidden = counting();
      hidden.card.dataset.w = '2';
      fetchSettled(hidden.runner, GOOD, 'render');
      fetchSettled(hidden.runner, { ...GOOD, stale: true }, 'fetch');
      expect(hidden.draws).toEqual([false]);
      expect(stale(hidden.card)).toBe(true);
    });
  });
});
