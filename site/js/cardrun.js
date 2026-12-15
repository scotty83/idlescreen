// What a card's refresh leaves behind: the card's drawing and freshness mark,
// its cache, the ambient strip's view of it and the fleet's health vector, for
// each way a run can end, plus the boot restore and the repaint the
// screensaver's return owes it.
//
// main.js still decides WHEN a card runs and whether the screen wants it drawn
// (the schedule, runplan.js); this module carries out what each outcome means.
// It lives apart from main.js for the reason runplan.js does: main.js boots the
// board at module scope and cannot be imported under test, and the outcomes
// below are exactly the part that went wrong unseen.
//
// A render failure is an outcome of its own, not a success with a log line. A
// renderer broken by an upstream shape change used to leave a blank or
// half-drawn card that read as healthy everywhere: marked fresh, reported clean
// to the fleet, and its payload saved over the last one that drew, so the next
// boot came up on the same broken payload. Now a payload reaches the cache only
// once it has drawn, the card goes back to the last payload that did, and the
// card, the strip and the health vector all say so. It is still not a FETCH
// failure, and nothing here throws: the scheduler's backoff is for an upstream
// that is down, and this one answered.

import { markFresh, markStale } from './card.js';
import { saveCache, loadCache, cacheStampFor, cacheAgeOf } from './store.js';
import { setStripSourceStale } from './ambient.js';
import { reportWidgetHealth } from './fleet.js';

// The record main.js keeps for each running card. `draw(vm)` paints a payload
// onto the card and answers whether it drew (drawCard). `good` is the last
// payload that drew and `held` the newest one a fetch-only run could not draw
// (a strip source behind the screensaver); both are kept as cache entries,
// { data, t }, so the payload's "as of" travels with it. `withheld` is set by
// any run while the screensaver was up, because from then on the card's DOM is
// not the latest thing it has. `fetchedAt` is the last fetch the card can show
// (0 when it shows none), held here rather than read back off the cache's `t`, which is not written on
// every fetch (store.js saveCache). main.js adds the schedule's `runSoon` and
// `backedOff` once the schedule exists.
export function cardRunner({ mod, card, fp, draw }) {
  return { mod, card, fp, draw, withheld: false, held: null, good: null, fetchedAt: 0, runSoon: null, backedOff: null };
}

// Paint `vm` into the card's body. A renderer that throws is caught here, so a
// broken one costs its own card and never the refresh loop or the board.
export function drawCard(card, mod, vm, cfg) {
  try {
    mod.render(card.querySelector('.card__body'), vm, cfg);
    return true;
  } catch (err) {
    console.error(`[signage] render failed: ${mod.meta.id}`, err);
    return false;
  }
}

// Draw an entry, remembering it as the card's good payload when it draws. When
// it does not, the renderer has already written part of the body, so the last
// good payload goes back on: a card a run left half-drawn reads as broken, one
// showing older content under a stale mark reads as what it is. `draw` catches,
// so a throw from that second draw ends there too.
function paint(runner, entry) {
  if (runner.draw(entry.data)) {
    runner.good = entry;
    return true;
  }
  if (runner.good && runner.good.data !== entry.data) runner.draw(runner.good.data);
  return false;
}

// What a failed draw leaves on the record: the card dimmed under the age of
// whatever it now shows, the strip dropping the source, and its own state in
// the health vector, so a renderer broken across the fleet is told apart from
// an upstream that is down ('error') or serving its fallback ('stale'). And
// the card's fetch no longer counts as current (fetchedAt), since it is not
// what the card shows: the screensaver's return fetches it again rather than
// trusting it.
function renderFailed(runner) {
  const id = runner.mod.meta.id;
  runner.fetchedAt = 0;
  markStale(runner.card, cacheAgeOf(runner.good));
  setStripSourceStale(id, true);
  reportWidgetHealth(id, 'render');
}

// Boot: paint the saved payload before the first fetch, unconditionally, and
// dim it under its own source time, not the moment it was written (F10). The
// strip and (when the payload draws) the health vector are left to the first
// fetch: a cache says nothing yet about whether its source is up.
export function restoreCard(runner) {
  const cached = loadCache(runner.mod.meta.id, runner.fp);
  if (!cached) return;
  const drew = paint(runner, cached);
  markStale(runner.card, cacheAgeOf(cached));
  // A saved payload that will not draw is the one case boot does report: the
  // card is blank now, and if the first fetch also fails nothing else would
  // say why. A fetch that settles overwrites this with its own outcome.
  if (!drew) reportWidgetHealth(runner.mod.meta.id, 'render');
}

// The fetch threw. The card keeps what it shows, dimmed under the cache's age.
// The caller rethrows, so the scheduler backs off.
export function fetchFailed(runner) {
  const id = runner.mod.meta.id;
  reportWidgetHealth(id, 'error');
  markStale(runner.card, cacheAgeOf(loadCache(id, runner.fp)));
  setStripSourceStale(id, true);
}

// The fetch settled with `vm`, and `work` (runplan.js ambientWork) says whether
// the screen wants it drawn ('render') or only kept ('fetch'). Answers whether
// the payload is now the card's: false only when it would not draw.
export function fetchSettled(runner, vm, work) {
  const { mod, card, fp } = runner;
  const id = mod.meta.id;
  // Stamped with the payload's source age so a stale digest keeps its true "as
  // of" across a reload instead of being re-stamped to now (F10).
  const entry = { data: vm, t: cacheStampFor(vm) };
  if (work === 'render') {
    // Drawn BEFORE it is saved: a payload that cannot draw must not replace the
    // last one that could, or the next boot restores the broken one.
    if (!paint(runner, entry)) {
      renderFailed(runner);
      return false;
    }
    runner.held = null;
  } else {
    // Undrawn, but saved all the same: the ambient strip reads the cache, not
    // the card. The screensaver's return draws it (repaintCard).
    runner.withheld = true;
    runner.held = entry;
  }
  // Stamped with the inputs that produced it, too (F09).
  saveCache(id, vm, entry.t, fp);
  runner.fetchedAt = Date.now();
  // The marks below are a class and a line of text, no layout, so they stay
  // current on a hidden card too: the repaint on return then shows a payload
  // under the mark that belongs to it.
  // A worker-served stale fallback (up to 24h old) must not read as fresh: dim
  // the card and stamp its age instead of clearing the stale mark.
  if (vm?.stale) markStale(card, vm.updatedAt);
  else markFresh(card);
  // The ambient strip follows the card's mark (ambient.js): a stale source
  // leaves the strip, a fresh one returns. Not set by the boot restore.
  setStripSourceStale(id, Boolean(vm?.stale));
  // Health vector (fleet.js): worker-served stale counts, fresh clears.
  reportWidgetHealth(id, vm?.stale ? 'stale' : null);
  return true;
}

// The screensaver has lifted: repaint a card that sat it out from the newest
// payload it has, what a fetch-only run held, else its saved cache. A held
// payload that will not draw gets a fresh fetch's treatment: the card goes back
// to its good payload, and so does the cache, which the held one had to be
// written to for the strip's sake. Answers whether there was anything to paint.
export function repaintCard(runner) {
  const entry = runner.held?.data != null ? runner.held : loadCache(runner.mod.meta.id, runner.fp);
  runner.withheld = false;
  runner.held = null;
  if (!entry?.data) return false;
  if (!paint(runner, entry)) {
    if (runner.good) saveCache(runner.mod.meta.id, runner.good.data, runner.good.t, runner.fp);
    renderFailed(runner);
  }
  return true;
}
