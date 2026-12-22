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
//
// A card with NOTHING it can truthfully draw gets a status body instead of an
// empty one (card.js showCardStatus, Sean's pick 2026-12-15): "waiting" from
// boot until the first payload draws, when nothing saved matches the card's
// current setting, and "failed" once a fetch fails or a payload will not draw
// with no good payload behind it. Everything below that used to dim an empty
// card now asks first whether there is anything on it to dim. A card that HAS
// drawn keeps today's treatment on every failure: its payload, dimmed, under
// the "as of" stamp. The health vector does not change with any of this.

import { markFresh, markStale, stampOf, showCardStatus, clearCardStatus, cardStatus } from './card.js';
import { saveCache, loadCache, cacheStampFor, cacheAgeOf } from './store.js';
import { setStripSourceStale } from './ambient.js';
import { reportWidgetHealth } from './fleet.js';
import { setExpandSource } from './expand.js';
import { clearImageCard } from './imageshow.js';
import { freshEnough } from './runplan.js';

// The record main.js keeps for each running card. `draw(vm)` paints a payload
// onto the card and answers whether it drew (drawCard). `good` is the last
// payload that drew and `held` the newest one a fetch-only run could not draw
// (a strip source behind the screensaver); both are kept as cache entries,
// { data, t }, so the payload's "as of" travels with it. `withheld` is set by
// any run while the screensaver was up, because from then on the card's DOM is
// not the latest thing it has. `fetchedAt` is the last fetch the card can show
// (0 when it shows none), held here rather than read back off the cache's `t`, which is not written on
// every fetch (store.js saveCache). `setting` is the status body's second line,
// a string or a function answering one (settingOf); a function is asked each
// time the card enters a status state, so a label that can only be named once
// something has loaded (a station list) is named as soon as it can be. main.js
// adds the schedule's `runSoon` and `backedOff` once the schedule exists.
//
// `draw(vm, { stale })` is handed whether the card will be showing old data
// once this draw is done, which is exactly when it carries the stale mark (a
// boot restore, a failed refresh, a worker-served stale payload): the renderer
// receives it as ctx.stale (drawCard).
export function cardRunner({ mod, card, fp, draw, setting = '' }) {
  return { mod, card, fp, draw, setting, withheld: false, held: null, good: null, fetchedAt: 0, runSoon: null, backedOff: null };
}

// The widget's own name for the setting a card is loading for (meta.settingLabel),
// or '' when it names none. Contained: a label is a nicety, never worth a boot.
export function settingOf(mod, cfg) {
  try {
    const label = mod.meta.settingLabel?.(cfg);
    return typeof label === 'string' ? label : '';
  } catch {
    return '';
  }
}

// Paint `vm` into the card's body. A renderer that throws is caught here, so a
// broken one costs its own card and never the refresh loop or the board.
//
// The fourth argument every renderer receives is the draw's context: `nowMs`,
// the instant to count from (a demo board passes its fixtures' frozen one), and
// `stale`, whether the card is showing old data. Renderers that keep no time of
// their own ignore it.
export function drawCard(card, mod, vm, cfg, ctx = {}) {
  try {
    mod.render(card.querySelector('.card__body'), vm, cfg, { nowMs: ctx.nowMs ?? Date.now(), stale: Boolean(ctx.stale) });
    return true;
  } catch (err) {
    console.error(`[signage] render failed: ${mod.meta.id}`, err);
    return false;
  }
}

const isMarkedStale = (card) => card.classList.contains('is-stale');

// Has the card gone too long without a fetch for what it shows to pass as
// current? More than two refresh periods, so a fetch that is merely a little
// late does not count. A daily card's content turns over with the local date
// and not with its period (runplan.js freshEnough), so for it: not today's.
const isOverdue = ({ mod: { meta }, fetchedAt }) => (meta.daily
  ? !freshEnough({ fetchedAt, now: Date.now(), daily: true })
  : Date.now() - fetchedAt > 2 * meta.refreshMs);

// Is a redraw of what the card already has a draw of old data? Marked stale,
// yes. And overdue, whatever its mark says: the mark is only as recent as the
// last run, and a card that sat out the screensaver (or a board that slept) had
// none. Asked by every redraw that is not a fetch (repaintCard, which also puts
// the mark on, and tickCard), so the return's draw and the minute ticks after
// it agree until the next fetch settles.
const holdsOldData = (runner) => isMarkedStale(runner.card) || isOverdue(runner);

// Set the card's freshness mark: stale under `at` (the payload's own time, in
// seconds; none dims the card without a stamp), or fresh. On most cards the
// mark is a class and a corner stamp and moves nothing. A two-wide card has no
// room beside its title, so its stamp is a line of its own under the title
// (main.css) and the body is that much shorter while it shows. A body fitted
// before the stamp came or went was fitted to the wrong height, so it is drawn
// again from the payload it has. Only a body that measured itself (capacity.js
// fitList marks it): the others close up in CSS, and a second draw is not free
// for all of them (a Photos card told its album is old stops handing it to the
// screensaver). Not behind the screensaver, where nothing is drawn and the
// return repaints anyway, and not over a status body.
function setMark(runner, stale, at) {
  const { card } = runner;
  const stamp = stampOf(card);
  const shown = stamp ? !stamp.hidden : false;
  if (stale) markStale(card, at);
  else markFresh(card);
  if (!stamp || shown === !stamp.hidden || card.dataset.w !== '2') return;
  if (runner.withheld || !runner.good || cardStatus(card)) return;
  if (card.querySelector('.card__body')?.dataset.fit !== 'measured') return;
  runner.draw(runner.good.data, { stale: holdsOldData(runner) });
}

// Draw an entry, remembering it as the card's good payload when it draws. When
// it does not, the renderer has already written part of the body, so the last
// good payload goes back on: a card a run left half-drawn reads as broken, one
// showing older content under a stale mark reads as what it is. `draw` catches,
// so a throw from that second draw ends there too. `stale` is the mark the card
// will carry once the caller is done; the fallback always ends up marked.
//
// A status body comes off first: a payload is about to own the body.
function paint(runner, entry, stale) {
  clearCardStatus(runner.card);
  if (runner.draw(entry.data, { stale })) {
    runner.good = entry;
    return true;
  }
  if (runner.good && runner.good.data !== entry.data) runner.draw(runner.good.data, { stale: true });
  return false;
}

// Put the card in a status state ('waiting' or 'failed'). Whatever a renderer
// that threw had registered goes with it: a status body opens nothing, neither
// an expand view built from a payload that never drew nor an image card's
// viewer, so a tap on it is inert like any card with nothing to show.
function showStatus(runner, state) {
  const body = runner.card.querySelector('.card__body');
  setExpandSource(body, null);
  clearImageCard(body);
  showCardStatus(runner.card, state, {
    noun: runner.mod.meta.noun ?? 'data',
    setting: typeof runner.setting === 'function' ? runner.setting() : runner.setting,
    at: Math.floor(Date.now() / 1000),
  });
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
  // With no payload that ever drew there is nothing to dim: the card says it
  // could not load instead.
  if (runner.good) setMark(runner, true, cacheAgeOf(runner.good));
  else showStatus(runner, 'failed');
  setStripSourceStale(id, true);
  reportWidgetHealth(id, 'render');
}

// A waiting card whose setting could not be named yet (a station kept as an
// id, named by a list the widget loads) gets its second line once the widget
// says the name is there (settingReady), if it is still waiting by then.
export function nameSetting(runner, net) {
  const ready = runner.mod.settingReady;
  // Not once a payload is held for the card (a fetch that settled behind the
  // screensaver): the corner already carries that payload's mark, which putting
  // the status up again would wipe, and the return is about to draw it.
  const waiting = () => cardStatus(runner.card) === 'waiting' && !runner.held;
  if (typeof ready !== 'function' || !waiting()) return;
  Promise.resolve()
    .then(() => ready(net))
    .then(() => { if (waiting()) showStatus(runner, 'waiting'); })
    .catch(() => {});
}

// Boot: paint the saved payload before the first fetch, unconditionally, and
// dim it under its own source time, not the moment it was written (F10). The
// strip and (when the payload draws) the health vector are left to the first
// fetch: a cache says nothing yet about whether its source is up.
//
// Nothing saved for this setting (a new card, a changed station, an entry
// written before the widget fingerprinted its cache) means the card waits:
// "Loading departures, for Great Neck" until the first fetch settles.
export function restoreCard(runner) {
  const cached = loadCache(runner.mod.meta.id, runner.fp);
  if (!cached) {
    showStatus(runner, 'waiting');
    return;
  }
  if (paint(runner, cached, true)) {
    setMark(runner, true, cacheAgeOf(cached));
    return;
  }
  // A saved payload that will not draw is the one case boot does report: the
  // card has nothing to show, and if the first fetch also fails nothing else
  // would say why. A fetch that settles overwrites this with its own outcome.
  showStatus(runner, 'failed');
  reportWidgetHealth(runner.mod.meta.id, 'render');
}

// The last good payload this card has, handed to its next fetch (main.js) for a
// widget that must keep part of it when only part of its answer arrives: the
// one a fetch-only run held, else the one that last drew, which after a reload
// is the saved one the boot restore put up. Both belong to the config the board
// is on, since a config change reloads and the restore reads only a cache
// fetched for this setting. Null on a card that has none.
export function lastPayload(runner) {
  return (runner.held ?? runner.good)?.data ?? null;
}

// How old that payload is, in epoch seconds, or null: its own source time, or
// the moment it was saved for one that carries none (cacheAgeOf).
export function lastPayloadAt(runner) {
  return cacheAgeOf(runner.held ?? runner.good);
}

// The fetch threw. The card keeps what it shows, dimmed under that payload's age.
// The caller rethrows, so the scheduler backs off.
//
// A card with nothing to keep says so, and each later failure moves its "last
// tried" time on. A payload held behind the screensaver counts as something:
// the dashboard's return draws it (repaintCard), so the mark it should carry
// then is this one.
export function fetchFailed(runner) {
  const id = runner.mod.meta.id;
  reportWidgetHealth(id, 'error');
  if (runner.good || runner.held) {
    const wasStale = isMarkedStale(runner.card);
    // The age of what the card has, read off the record and not the cache: a
    // board whose storage is full or blocked has an older entry there, or none.
    setMark(runner, true, cacheAgeOf(runner.held ?? runner.good));
    // A countdown card is drawn again the moment its data turns old, not at
    // the next minute: what only fresh data may show (a bus "2 stops away", NJ
    // Transit's boarding grace) comes off the card and out of its tap view now.
    if (!wasStale && !runner.withheld) tickCard(runner);
  } else showStatus(runner, 'failed');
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
    if (!paint(runner, entry, Boolean(vm?.stale))) {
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
  // The mark is set on a hidden card too (setMark draws nothing there): the
  // repaint on return then shows a payload under the mark that belongs to it.
  // A worker-served stale fallback (up to 24h old) must not read as fresh: dim
  // the card and stamp its age instead of clearing the stale mark.
  setMark(runner, Boolean(vm?.stale), vm?.updatedAt);
  // The ambient strip follows the card's mark (ambient.js): a stale source
  // leaves the strip, a fresh one returns. Not set by the boot restore.
  setStripSourceStale(id, Boolean(vm?.stale));
  // Health vector (fleet.js): worker-served stale counts, fresh clears.
  reportWidgetHealth(id, vm?.stale ? 'stale' : null);
  return true;
}

// The screensaver has lifted: repaint a card that sat it out from the newest
// payload it has: what a fetch-only run held, else the last one it drew, else
// its saved cache. The cache comes last because a write to it can fail (storage
// full or blocked), leaving an older payload there than the one `fetchedAt`,
// and so the draw's "is this old?", is about. A held
// payload that will not draw gets a fresh fetch's treatment: the card goes back
// to its good payload, and so does the cache, which the held one had to be
// written to for the strip's sake. Answers whether there was anything to paint.
//
// The freshness mark of a card that ran behind the screensaver is already right
// (those runs kept it current), so the draw is told the mark the card has. One
// that did NOT run is the exception: its mark is from before, and hours may
// have passed, while the fetch that would say so waits up to twenty seconds and
// its slot (runplan.js createResume). So an overdue card is marked here as a
// failed fetch would mark it, dimmed under its payload's own time, and the next
// fetch that settles clears it: "Good Service" from last evening must not stand
// as this morning's. The strip and the health vector are left to that fetch,
// as at boot, since nothing has failed.
// A card with nothing to paint keeps its status body as it stands: still
// waiting, or failed as of its last attempt.
export function repaintCard(runner) {
  const entry = [runner.held, runner.good].find((e) => e?.data != null) ?? loadCache(runner.mod.meta.id, runner.fp);
  // Marked while the card still counts as withheld, so the stamp's line on a
  // two-wide card is there before the body is fitted, and it is drawn once.
  if (entry?.data && isOverdue(runner)) setMark(runner, true, cacheAgeOf(entry));
  runner.withheld = false;
  runner.held = null;
  if (!entry?.data) return false;
  if (!paint(runner, entry, holdsOldData(runner))) {
    if (runner.good) saveCache(runner.mod.meta.id, runner.good.data, runner.good.t, runner.fp);
    renderFailed(runner);
  }
  return true;
}

// The minute tick (main.js, off the clock's own tick): a card whose renderer
// counts from the draw's `nowMs` (meta.tick, the departure boards) is drawn
// again from the payload it last drew, so its minutes move and departed rows
// leave between fetches. A tick is not a fetch: it touches no cache, no mark,
// no health, no schedule, and a renderer that throws is contained like any
// other draw. A card in a status state has no payload to redraw and is left
// alone. Answers whether it drew.
//
// A widget may export `retime(el, nowMs)` instead: only its ages move, so they
// are rewritten in place and the card is not drawn again (newscore.js).
export function tickCard(runner) {
  const { retime, meta } = runner.mod;
  if (!(meta.tick || retime) || !runner.good || cardStatus(runner.card)) return false;
  if (retime) {
    try {
      retime(runner.card.querySelector('.card__body'), Date.now());
      return true;
    } catch (err) {
      console.error(`[signage] ${meta.id} retime failed:`, err);
      return false;
    }
  }
  return runner.draw(runner.good.data, { stale: holdsOldData(runner) });
}

// Every card's tick, unless the screensaver is up: the cards are hidden then,
// and the dashboard's return repaints them anyway (repaintCard). Answers how
// many drew.
export function tickCards(runners, { ambient = false } = {}) {
  if (ambient) return 0;
  let drew = 0;
  for (const r of runners) if (tickCard(r)) drew++;
  return drew;
}
