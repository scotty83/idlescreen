// What a card's scheduled refresh is allowed to do while the screensaver is up,
// and what each card owes the dashboard when it comes back.
//
// Every card's schedule used to fetch, save and render on its own cadence
// whatever was on the glass. Behind the screensaver #grid is hidden outright,
// so those renders were not only wasted work on gen1 hardware, they were drawn
// WRONG: fitList (capacity.js) only measures a body the browser has laid out,
// and a hidden one has no height, so every list card fell back to its estimate
// and came back from the screensaver clipped or under-filled until its next
// refresh happened to land with the grid up.
//
// The decisions live here, apart from main.js, because main.js cannot be
// imported under test (its top-level setup reaches for the board's DOM) and the
// runtime loop had no coverage at all. main.js does what these answers say.

import { STRIP_SOURCES } from './ambient.js';
import { touchEndsWait } from './scheduler.js';

// One run's work, given the screen:
//
//   'render'  the normal refresh: fetch, save, draw. Always on the dashboard.
//   'fetch'   fetch and save, but draw nothing. The ambient strip reads these
//             widgets' caches, not their cards, so with the strip on they keep
//             their cadence and the strip keeps its numbers.
//   'skip'    nothing at all, not even the fetch. Every other card: nobody can
//             see it, and the dashboard's return repaints it (resumeFetchDelays).
//
// A widget can name its own answer in meta.whileAmbient, for the two whose
// work behind the screensaver is not optional:
//   Live Video   'render': its render is what tears the stream down when the
//                screensaver goes up. A card that stopped rendering would keep
//                decoding video behind it all night.
//   World Clock  'fetch': its payload IS the time, worked out at fetch, so a
//                payload held from before the screensaver would come back
//                showing hours-old times until its next fetch. Keeping it
//                current costs no network, only the arithmetic.
//
// A photo widget needs no exception. The photo screensaver resolves its own
// manifest (photos-manifest.js) and refetches it whenever the list the card
// last drew is past its 20 minute trust window, so a skipped card costs the
// slideshow nothing but the 60 s refreshes it never needed.
export function ambientWork(meta, { ambient, strip }) {
  if (!ambient) return 'render';
  if (meta?.whileAmbient) return meta.whileAmbient;
  if (strip && STRIP_SOURCES.includes(meta?.id)) return 'fetch';
  return 'skip';
}

// Is a fetch at `fetchedAt` still current at `now`? Within one refresh period
// for an ordinary widget; on the same LOCAL date for a daily one, whose content
// is picked by the date (scheduler.dailyRefresh) and so goes stale at midnight
// however recent the fetch. Never fetched (0, or a card that has only ever
// shown the boot cache) is never current.
export function freshEnough({ fetchedAt, now, refreshMs, daily = false }) {
  if (!fetchedAt) return false;
  if (daily) return new Date(fetchedAt).toDateString() === new Date(now).toDateString();
  return now - fetchedAt < refreshMs;
}

// The dashboard is back: when should each card that sat out the screensaver
// fetch? Answered per card, in order, as a delay in ms or null for "no fetch
// now, the card's own cadence will get to it".
//
// A card fetches when its last fetch is no longer current, or when it has
// nothing to repaint from (storage-blocked boards keep no cache). The ones that
// fetch are dealt the same staggered slots as boot (main.js BOOT_STAGGER_*):
// a morning return from an overnight screensaver is every card going stale at
// once, the same herd of ~20 requests that boot spreads out on gen1's
// embedded network stack. The strip's sources fetched all through the
// screensaver, so they are usually current and take no slot at all. `startMs`
// is how long the first slot waits (createResume).
export function resumeFetchDelays(cards, { now, stepMs, maxMs, startMs = 0 }) {
  let slot = 0;
  return cards.map((c) => (c.hasCache && freshEnough({ ...c, now })
    ? null
    : startMs + Math.min(slot++ * stepMs, maxMs)));
}

// The dashboard's return, carried out. Every card that sat out the screensaver
// is repainted at once from what it has (`repaint`, cardrun.js repaintCard),
// and the ones whose data is no longer current fetch again in the slots above.
//
// The repaint never waits, but the fetches do: `offset` answers how long this
// board holds them back (main.js passes a random one). The only thing that
// lifts the screensaver without a reload is a schedule window opening, which
// every board on that schedule does on the same minute, with nobody necessarily
// in front of it. No touch lifts it: a tap or swipe there moves the picture on.
// So a touch counts here instead, during the wait: someone is at the board, and
// the fetches still waiting go out straight away.
//
// The wait and the touch that ends it are scheduler.js touchEndsWait's: spent
// in the cards' own schedules, so cancelling those cancels it, and `cancel`
// takes the listeners off. A touch moves only the fetches still waiting (see resume).
export function createResume({
  repaint,
  stepMs,
  maxMs,
  offset = () => 0,
  now = () => Date.now(),
  target,
}) {
  const wait = touchEndsWait({ now, target });

  // Deals the slots and answers which fetches it armed and when each is due
  // (ms from now). A card that declined (its fetch is out, or due sooner) is
  // not in the answer.
  const deal = (due, startMs) => {
    const delays = resumeFetchDelays(
      due.map(({ r, hasCache }) => ({
        fetchedAt: r.fetchedAt, refreshMs: r.mod.meta.refreshMs, daily: Boolean(r.mod.meta.daily), hasCache,
      })),
      { now: now(), stepMs, maxMs, startMs },
    );
    const armed = [];
    due.forEach(({ r }, i) => {
      if (delays[i] !== null && r.runSoon(delays[i]) !== false) armed.push({ r, at: delays[i] });
    });
    return armed;
  };

  return {
    resume(runners) {
      const due = runners.filter((r) => r.withheld).map((r) => ({ r, hasCache: repaint(r) }));
      const startMs = offset();
      const began = now();
      const armed = deal(due, startMs);
      // A touch brings forward only the fetches still waiting in their slots.
      // One whose slot has come has run: asked again it would fetch twice, or,
      // had it failed, retry at once in spite of its backoff.
      wait.hold(startMs, () => {
        const elapsed = now() - began;
        armed.filter((a) => a.at > elapsed).forEach((a, i) => a.r.runSoon(Math.min(i * stepMs, maxMs)));
      });
    },
    cancel: wait.cancel,
  };
}
