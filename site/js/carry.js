// Keeping what a card already has for ONE of its sources when that source's
// fetch fails and the others' do not. A card built from several answers (a team
// each, an outlet each, an account each) used to leave the failed one out, so a
// team or an outlet vanished from a card that looked perfectly current. Now its
// last good rows stay, counted as old data.

// As long as the worker keeps a last good copy of its own (index.js
// STALE_TTL_S): past a day, old rows say nothing worth a place on the card.
export const CARRY_MAX_S = 24 * 3600;

// An answer that the thing asked for is not there (a deleted publication, a
// handle nobody has) is not an outage, and keeping its rows would leave a dead
// account on the wall for a day.
const isGone = (err) => [400, 404, 410].includes(err?.status);

// May rows last fetched at `at` (epoch seconds) stand in for a fetch that failed
// with `err`? Undated rows may not: nothing could say how old the card is.
export const mayCarry = (err, at, nowSec) => !isGone(err) && Number.isFinite(at) && nowSec - at <= CARRY_MAX_S;

// Per-source fetches, settled, as one answer per source that has one:
// { id, rows, stale, updatedAt }. `ids` names the sources in the order
// of `settled`; each fulfilled value is { rows, stale, updatedAt }. Every row is
// tagged with its source (`src`), which is how the next fetch finds it again in
// `last`, the card's last payload; `last.got` says when each source answered.
// Old answers come last, carried here or the worker's own last good copy: two sources can hold one story under one time (NYT
// Top Stories and NYT New York do), mergeNews keeps the first it meets, and the
// copy fetched just now is the one to keep.
export function withCarried(ids, settled, last, nowSec) {
  const answers = settled.flatMap((s, i) => {
    const id = ids[i];
    if (s.status === 'fulfilled') {
      return [{ ...s.value, id, rows: s.value.rows.map((r) => ({ ...r, src: id })) }];
    }
    const at = last?.got?.[id];
    const rows = (last?.items ?? []).filter((r) => r.src === id);
    return rows.length && mayCarry(s.reason, at, nowSec) ? [{ id, rows, stale: true, updatedAt: at }] : [];
  });
  return [...answers.filter((a) => !a.stale), ...answers.filter((a) => a.stale)];
}

// When an answer's data was obtained (epoch seconds): its own time wherever it
// has one, since even a current answer may have sat in the worker's cache for
// minutes. One with none was fetched just now, unless it says it is old: then
// nobody knows, and null keeps it from being carried under an invented time.
export const obtainedAt = ({ stale, updatedAt }, nowSec) =>
  (Number.isFinite(updatedAt) ? updatedAt : stale ? null : nowSec);

// The same for each source, for the payload's `got`.
export const gotTimes = (answers, nowSec) =>
  Object.fromEntries(answers.map((a) => [a.id, obtainedAt(a, nowSec)]));
