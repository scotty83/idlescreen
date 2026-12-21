// Ambient manifest resolver for the photos screensaver source.
// Extracted from startSlideshow() in main.js so it can be unit-tested in
// isolation (main.js has module-level DOM handlers that block happy-dom import).

// How close together two forced fetches for one album may go. The screensaver
// already holds its renewals for five minutes after one fails or brings back
// the same links (screensaver.js refreshManifest), so this is the second
// fence, the one that sits beside the network: whoever asks, a dead album costs
// the worker at most one forced request a minute.
export const FORCE_SPACING_MS = 60 * 1000;

// When each photos module's album was last fetched by force, and the last list
// a fetch from here brought back. The widget's own manifest only moves when its
// card draws, which it does not behind the screensaver, so without this a later
// ask would answer with the dashboard's older list and put the dead links back.
const forcedAt = new WeakMap();
const renewed = new WeakMap(); // module -> { list, at, exp }

// A list whose links die within this is not handed out again, because a list
// that is handed out must outlive the wait for the next ask. The screensaver
// asks once ASK_MS (five minutes, screensaver.js) has passed, but it only looks
// on its minute tick, so the next ask can come up to 5 + 1 = 6 minutes after
// this one. The 8 - 6 = 2 left over are room for the last picture's own
// request and for a board's clock that disagrees with Apple's. (Six, the old
// figure, could hand out a list with seconds left on it by the time the ask
// that would replace it came round.)
//
// It must also stay under what the worker promises on a list it serves fresh:
// /icloud/album holds an answer only while its links have ten minutes left
// (worker/src/icloud.js LINK_HEADROOM_S), so even the oldest copy the worker or
// the browser's cache can hand over passes this test. A margin at or past ten
// would refuse every list, sending every ask to the network for a list it
// would refuse again. What it does refuse is the
// worker's last-good copy near the end of its links, served through an Apple
// outage.
export const EXPIRY_MARGIN_MS = 8 * 60 * 1000;

// `net` with every JSON request sent past the browser's HTTP cache. 'reload'
// skips the cached copy and refreshes it with what comes back, so the widget's
// next minute fetch reads the renewed list too.
export const bypassHttpCache = (net) => ({ ...net, fetchJSON: (url, opts) => net.fetchJSON(url, { ...opts, cache: 'reload' }) });

/**
 * Resolves the ambient-slideshow manifest for the photos source.
 * photoManifest() holds the last-rendered list; on a cold boot (widget fetch
 * not yet complete) it may be empty — in that case we fetch inline, mirroring
 * how the art branch self-fetches its manifest. Returning [] without locking
 * lets startSlideshow() bail without assigning `slideshow`, so the next
 * applyMode() retry can recover.
 *
 * A nonempty list is trusted only while it is FRESH (photoManifestAt within
 * maxAgeMs). The widget's own refresh keeps the list current while its card is
 * placed, but a manifest sitting since boot — or since a card that is no longer
 * refreshing — can hold expired signed (iCloud/Drive) URLs; a stale list is
 * refetched rather than reused. A refetch that comes back empty keeps the last
 * good list rather than blanking the screensaver.
 *
 * Where the source names when its links die (iCloud: twenty minutes after the
 * worker fetched them, and the worker hands one set out for up to ten), that
 * is the second test: a list within EXPIRY_MARGIN_MS of it, or past it, is
 * refetched however recently it arrived. This is also what keeps the worker's
 * last-good copy, served during an Apple outage with links long dead, from
 * being remembered here as a fresh list.
 *
 * `force` is the screensaver asking again BECAUSE a picture from the list would
 * not load, which is the one thing the list's age cannot know: a fresh list
 * whose links died is still fresh. So a forced call always fetches, past the
 * browser's HTTP cache too (the worker's album answer carries a max-age of up
 * to ten minutes for iCloud and half an hour for Drive, and the cached copy is
 * the list that just failed), at most
 * once per FORCE_SPACING_MS per album. Inside that spacing it answers as an
 * unforced call would.
 *
 * @param {object} cfg
 * @param {object} net
 * @param {object} photosModule  the photos widget module (explicit dep for testability)
 * @param {object} [opts]
 * @param {number} [opts.now]       clock, injectable for tests
 * @param {number} [opts.maxAgeMs]  how long a rendered list stays trustworthy
 * @param {boolean} [opts.force]    the list's pictures failed: fetch anyway
 * @returns {Promise<Array>}
 */
export async function resolvePhotosManifest(cfg, net, photosModule, { now = Date.now(), maxAgeMs = 20 * 60 * 1000, force = false } = {}) {
  const drawn = { list: photosModule.photoManifest(), at: photosModule.photoManifestAt?.() ?? 0, exp: photosModule.photoManifestExpires?.() ?? 0 };
  const own = renewed.get(photosModule);
  const { list, at, exp } = own && own.at > drawn.at ? own : drawn;
  const forcing = force && !(now - (forcedAt.get(photosModule) ?? -Infinity) < FORCE_SPACING_MS);
  const live = !exp || now < exp * 1000 - EXPIRY_MARGIN_MS;
  if (list.length && now - at < maxAgeMs && live && !forcing) return list;
  if (forcing) forcedAt.set(photosModule, now);
  const via = forcing ? bypassHttpCache(net) : net;
  // A refetch that throws is left to throw: the screensaver keeps the list it
  // is running on and holds its renewals for five minutes, which an answer of
  // the old list here would read as a renewal that worked.
  const got = await photosModule.fetchData(cfg, via);
  const fetched = got.photos ?? [];
  if (!fetched.length) return list;
  renewed.set(photosModule, { list: fetched, at: now, exp: got.expiresAt ?? 0 });
  return fetched;
}
