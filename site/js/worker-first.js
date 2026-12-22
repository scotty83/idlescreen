// How the Weather and Air & Sky cards fetch: the worker's shared answer first,
// the upstreams themselves when it is not to be had.
//
// The worker asks once per location for every board there, which is what keeps a
// building full of boards inside Open-Meteo's daily allowance (counted per
// network address). Going direct is the cover for when the worker cannot help,
// and it is quiet: the card that results is a normal, current one.

// The longest one request may take, as net.js has it when nobody says.
const REQUEST_MS = 15000;

// `ask` is the worker route's URL and `toVm(answer)` the card's mapping of what
// it returns. `direct(answer, timeoutMs)` makes the card's own requests: it is
// handed the worker's answer when there was one (stale), and a function giving
// the longest its next request may take. `workerMs` is how long the worker may
// take of `budgetMs`, the time the whole refresh may take.
//
// Any failure of the worker's answer goes direct: no network, a timeout, any
// 4xx or 5xx (a worker that does not have the route yet answers 404), or a body
// the card cannot map. So does an answer marked stale, which means the WORKER
// could not reach the upstream; a board on another address often can. That
// answer is kept, and used only if going direct fails as well.
//
// It is not used even then if `last`, the payload the card already has, is more
// recent: a board that has been going direct through a long worker outage would
// be taken back hours by one lost request of its own. `lastAt` (epoch seconds)
// is how old that payload is, for one that does not say so itself: a card saved
// by a build from before payloads were dated. An answer with no date of its own
// is no match for one that has one.
//
// `finish(vm, answer, timeoutMs)` completes a view-model made from the worker's
// answer with what is not the forecast's to say (the warnings). `keepLast`, with
// the same arguments, is asked when the card's own payload won over the worker's:
// `vm` is that payload as old data, and it answers what the card should show, or
// null when the worker's answer had nothing to add. Then the refresh fails, and
// the card keeps what it shows, dimmed under its own time.
export async function workerFirst(net, {
  ask, toVm, direct, finish = (vm) => vm, keepLast = () => null, workerMs, budgetMs, last = null, lastAt = null,
}) {
  const deadline = Date.now() + budgetMs;
  const timeoutMs = () => Math.max(1, Math.min(REQUEST_MS, deadline - Date.now()));
  let answer = null;
  let vm = null;
  try {
    const got = await net.fetchJSON(ask, { timeoutMs: workerMs });
    vm = toVm(got);
    answer = got;
  } catch {
    // Not worth a word in the console: the direct requests are the answer.
  }
  if (vm && !answer.stale) return finish(vm, answer, timeoutMs);
  try {
    return await direct(answer, timeoutMs);
  } catch (err) {
    const at = Number.isFinite(lastAt) ? lastAt : last?.updatedAt;
    // The worker's answer, unless the card's own is the newer. One with no date
    // of its own, or one that is not a number, is no match for one that has one.
    const dated = Number.isFinite(at);
    if (vm && (!last || !dated || (Number.isFinite(vm.updatedAt) && vm.updatedAt >= at))) {
      return finish(vm, answer, timeoutMs);
    }
    // The card's own payload stands, with or without an answer from the worker:
    // what the direct requests did learn (the warnings) is still worth showing.
    if (last) {
      const kept = await keepLast({ ...last, ...(dated && { updatedAt: at }), stale: true }, answer, timeoutMs);
      if (kept) return kept;
    }
    throw err;
  }
}
