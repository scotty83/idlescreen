// Departure countdowns, derived when the card draws rather than when it fetched.
//
// The transit boards (LIRR, Metro-North, NJ Transit, Amtrak, PATH, Ferry,
// Express Bus) used to print the `min` their mapper computed at fetch time.
// Nothing redraws a card between fetches, so after a failed refresh, or on a
// boot from the saved cache, a dimmed card went on saying "4 min" for a train
// that had left. Every row already carries its absolute time, so the minutes
// are worked out here from that time at every render, and a row whose time has
// passed is not drawn (Sean's pick, 2026-12-15, "recount and drop"; the ambient
// strip's nextUpcoming has always worked this way). The runtime renders these
// cards again once a minute (meta.tick) with the payload it last drew, which is
// what moves the numbers and retires departed rows between fetches.
//
// The render context is { nowMs, stale }: the instant to count from, and
// whether the card is showing old data (a failed refresh, a boot from cache, a
// worker-served stale payload). Every renderer defaults both, so a caller that
// passes nothing (a test, the audit harness) still gets an honest card.

import { escapeHtml } from './util.js';

// What the card says when old data has nothing left that is still ahead. Fresh
// data with no departures keeps each card's own wording ("No departures"),
// which is a statement about the schedule; this one is a statement about the
// data.
export const NO_CURRENT = 'No current times';

// The instant a render counts from. A payload frozen at a known instant carries
// it as `demoNowMs` (the ?demo=1 fixtures, built around DEMO_NOW_MS), and that
// wins over the runtime's clock: the demo board is a picture of one moment, and
// read against today every one of its departures would be long gone. No live
// mapper sets the field. `skewMs` is how far that instant sits from the wall
// clock, so a tap view opened later counts on from the same instant (openSec).
// `frozen` marks the demo's instant, which does not move at all.
export function countFrom(vm, nowMs) {
  const frozen = Number.isFinite(vm?.demoNowMs);
  const ms = frozen ? vm.demoNowMs : nowMs;
  return { nowSec: Math.floor(ms / 1000), skewMs: ms - Date.now(), frozen };
}

// "Now" for a tap view, read when it OPENS: the render's instant carried
// forward by the time since, so a board opened late counts down from the tap.
// A frozen payload stays on its instant: nothing redraws a demo card, so a tap
// view that moved on would disagree with the card it opened from.
export const openSec = ({ nowSec, skewMs, frozen }) => (frozen ? nowSec : Math.floor((Date.now() + skewMs) / 1000));

// Whole minutes until `at` (epoch seconds), never below `floor`. Rail floors at
// 1 ("1 min" for a train under a minute out); NJ Transit floors at 0, since a
// train held past its scheduled minute is still boarding there.
export const minutesUntil = (at, nowSec, floor = 1) => Math.max(floor, Math.round((at - nowSec) / 60));

// The rows still worth drawing, each a COPY carrying its derived `min` (the
// view-model is never written: the runtime redraws the same payload every
// minute). A row is kept when its time is still ahead, or when `keep(row,
// nowSec)` vouches for it (NJ Transit's boarding grace, which the caller passes
// only while the data is fresh). A row with no usable time cannot be recounted:
// fresh data draws it on its stored `min` (a payload cached before render-time
// countdowns), old data drops it, since an unverifiable countdown is worse than
// none.
export function liveDepartures(list, { nowSec, stale, timeKey = 't', floor = 1, keep = null }) {
  const out = [];
  for (const d of Array.isArray(list) ? list : []) {
    const at = d?.[timeKey];
    if (Number.isFinite(at)) {
      if (at > nowSec || keep?.(d, nowSec)) out.push({ ...d, min: minutesUntil(at, nowSec, floor) });
    } else if (!stale && Number.isFinite(d?.min)) {
      out.push({ ...d });
    }
  }
  return out;
}

// The empty line every board already uses (.empty, centered and quiet), with
// the wording that fits the data's age. `fresh` is the card's own phrase.
export const emptyText = (stale, fresh = 'No departures') => (stale ? NO_CURRENT : fresh);
export const emptyLine = (stale, fresh) => `<div class="empty">${escapeHtml(emptyText(stale, fresh))}</div>`;
