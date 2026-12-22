// One upstream request for however many boards ask for the same thing at once.
//
// The Cache API shares an answer only once it is written, so a building's worth
// of boards arriving in the second before that each asked the upstream for
// themselves. Here the first of them asks and the rest wait for its answer. Per
// isolate: a colo runs several, so a burst costs a few requests rather than
// exactly one.
//
// Waiting on another request's work is safe on Workers only within limits, and
// each is kept here:
//   - What is shared is plain data. A Response, a stream or a request belongs to
//     the request that made it, and touching one from another throws
//     (developers.cloudflare.com/workers/observability/errors/, "Cannot perform
//     I/O on behalf of a different request"). So `fetcher` must answer parsed
//     JSON, and nobody may change it afterwards.
//   - A promise settled by one request resumes the others in their own context:
//     the handle_cross_request_promise_resolution compatibility flag, on by
//     default since 2024-10-14. worker/wrangler.toml's compatibility_date must
//     stay past that.
//   - The request being waited on can end early, when its board hangs up, and its
//     fetch would then never settle. ctx.waitUntil keeps it going (for up to 30
//     seconds, so `fetcher` must be done sooner), and as nothing here should hang
//     on one platform promise, a waiter gives up after `waitMs` and asks for
//     itself.
//   - A request with no `ctx` (the health monitor asking the route from inside
//     the worker) cannot be kept going that way, so it neither leads nor waits:
//     it asks for itself.
//
// An answer stays here for LINGER_MS after it arrives. The cache write that
// follows it takes a moment, and a board landing in that moment would find
// neither the entry nor a request in flight, and ask the upstream again.
const flying = new Map(); // key -> { promise, settledAt, dueAt }

const LATE = Symbol('late');
const LINGER_MS = 2000;

// No timers: one set in a request that has ended may never fire, and the entry
// would then be handed out for good. Old entries are dropped on the way in.
// One that never settled goes as well, once it is past the time it was given:
// its request was abandoned, and the next board there should not have to wait
// that time out first, nor the map keep one entry per place for good.
function sweep(now) {
  for (const [key, entry] of flying) {
    const done = entry.settledAt !== null ? entry.settledAt : entry.dueAt;
    if (now - done > LINGER_MS) flying.delete(key);
  }
}

// `waitMs` is the longest `fetcher` can take, with a little over. A failure is
// shared as well: everyone waiting gets the same error, and the upstream that
// just refused one request is not handed the rest of them.
export async function shareInFlight(key, fetcher, { ctx, waitMs }) {
  if (typeof ctx?.waitUntil !== 'function') return fetcher();
  sweep(Date.now());
  const theirs = flying.get(key);
  if (theirs) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, waitMs, LATE); });
    let got;
    try {
      got = await Promise.race([theirs.promise, late]);
    } finally {
      clearTimeout(timer);
    }
    if (got !== LATE) return got;
    // Lost. The first waiter to notice clears it and asks, once. The others have
    // already waited as long as an answer can take, and whoever they answer for
    // has stopped listening: they fail, and do not wait a second time.
    if (flying.get(key) !== theirs) throw new Error(`${key}: the shared request did not answer in time`);
    flying.delete(key);
  }
  const entry = { promise: null, settledAt: null, dueAt: Date.now() + waitMs };
  entry.promise = Promise.resolve().then(fetcher).finally(() => { entry.settledAt = Date.now(); });
  flying.set(key, entry);
  ctx.waitUntil(entry.promise.catch(() => {}));
  return entry.promise;
}

// For tests, which run in one isolate and ask for the same place again and again.
export function forgetInFlight() {
  flying.clear();
}
