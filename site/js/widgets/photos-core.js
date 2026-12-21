// Shared implementation for the two photo widgets (iCloud + Google Drive).
// Each is its own module with its own closure state (sessionList) so their
// slideshows and ambient manifests never collide — hence a factory, not a
// shared module namespace. The board loads the Worker's signed <img> URLs
// directly (CORS-exempt).

import { escapeHtml, setupPrompt } from '../util.js';
import { WORKER_URL } from '../env.js';
import { imageFit } from '../config.js';
import { clearImageCard, openImageViewer, renderImageCard } from '../imageshow.js';

// Worker digest → slideshow-shaped list ({img, id, ar, title, date}). id is the
// photo's own name from its source (iCloud's photo guid, Drive's file id), the
// one thing that stays put when its signed link is renewed. A digest saved
// before the worker sent one has none, and '' sends the card back to the url.
export function mapPhotos(digest) {
  const photos = (digest?.photos ?? []).map((p) => ({ img: p.url, id: p.id || '', ar: p.ar, title: p.caption || '', date: p.date }));
  // expiresAt (epoch seconds): when the first of these signed links dies. The
  // worker names it for iCloud, whose links live twenty minutes; null elsewhere.
  return { photos, stale: Boolean(digest?.stale), updatedAt: digest?.updatedAt ?? null, expiresAt: digest?.expiresAt ?? null };
}

// Builds one photo-widget module.
//   cfgKey   — config block with this widget's { album, every } (photos | gdrivephotos)
//   endpoint — worker album path incl. its query key, e.g. '/icloud/album?token='
//   emptyAction/emptyDest — the unconfigured tap-prompt pieces (setupPrompt)
//   curated  — optional { title, folder, every } for a built-in curated source
//              (e.g. Landscapes): a fixed folder needing no user setup, so it
//              ignores cfgKey and shows a neutral empty state, not a setup prompt.
//   albumWord — what the source is called while the card waits for it
//              ("your album", "your folder"); defaults to 'album'.
// title is "Photos" for the user photo widgets so the dashboard card stays clean
// (their descriptive picker/edit label lives in WIDGET_LABELS); a curated widget
// carries its own title (e.g. "Landscapes").
export function createPhotoWidget({ id, cfgKey, endpoint, emptyAction, emptyDest, curated, albumWord = 'album' }) {
  let sessionList = []; // most recent fetch, for the viewer to browse
  let sessionAt = 0; // when sessionList was last filled — its freshness, for the
                     // ambient manifest to decide whether to trust it or refetch
  let sessionExpires = 0; // when sessionList's links die (epoch seconds), 0 unknown

  // refreshMs is the render cadence, not the photo-change rate: like Art, the
  // widget re-renders every minute and the shown photo only changes when the
  // cfg[cfgKey].every bucket flips (the worker caches the album digest, so the
  // frequent fetch is an edge-cache hit and re-setting the same <img> URL is a
  // browser-cache hit).
  const meta = {
    id, title: curated?.title ?? 'Photos', refreshMs: 60 * 1000,
    // The album (or a curated widget's fixed folder) is the ONE fetch input;
    // `every` is presentation (the rotation cadence) and stays out. This is what
    // keeps a cache from album A from painting under album B (store.js F09).
    cacheInputs: (cfg) => ({ album: curated ? curated.folder : (cfg?.[cfgKey]?.album ?? '') }),
    // The status body's words (card.js showCardStatus). A user's source is
    // named the way its Settings pane names it, an album or a folder; a
    // curated one has nothing of the user's to name.
    noun: 'photos',
    settingLabel: (cfg) => (!curated && cfg?.[cfgKey]?.album ? `your ${albumWord}` : ''),
  };

  function render(el, vm, cfg, { stale = Boolean(vm?.stale) } = {}) {
    sessionList = vm.photos ?? [];
    sessionExpires = vm.expiresAt ?? 0;
    // Only a list that was just fetched counts as fresh. The boot restore draws
    // the saved album first, whose signed links may have died overnight; dated
    // now, it would be handed to the screensaver as good for 20 minutes, and a
    // renewal asked for after a dead picture would get the same dead links.
    if (sessionList.length) sessionAt = stale ? 0 : Date.now();
    if (!sessionList.length) {
      // Curated sources have nothing for the user to set up, so a setup prompt
      // would be wrong — show a neutral placeholder instead.
      el.innerHTML = curated
        ? `<div class="empty">${escapeHtml(curated.title)} unavailable right now.</div>`
        : setupPrompt(id, emptyAction, emptyDest);
      // The setup prompt's own tap opens Settings; the last photo must not
      // also open behind it.
      clearImageCard(el);
      return;
    }
    // Rotate deterministically on the interval bucket, like Art. Curated widgets
    // honour the user's rotation (cfg[cfgKey].every) when they have a settings
    // pane, else fall back to the curated default.
    const everyMs = (curated ? (cfg?.[cfgKey]?.every ?? curated.every) : (cfg?.[cfgKey]?.every ?? 30)) * 60 * 1000;
    const idx = Math.floor(Date.now() / everyMs) % sessionList.length;
    const p = sessionList[idx];
    // Shared image surface: an unchanged photo survives the 60 s refresh
    // untouched, and a rotation decodes the next one before dissolving to it.
    // onOpen is re-read on every tap, so a tap always opens the photo and the
    // album list from the LATEST fetch, never the ones captured when this
    // photo first went up.
    //
    // "Unchanged" is judged by the photo's id, not its url: the worker renews
    // iCloud's links every ten minutes, and by url each renewal was a new
    // picture, so the card downloaded and dissolved to the very photo it was
    // already showing. By id, a renewal only moves the tap to the new link.
    renderImageCard(el, {
      src: p.img,
      key: p.id || p.img,
      alt: p.title,
      label: 'View photo full screen',
      caption: p.title ? `<span class="artwork__title">${escapeHtml(p.title)}</span>` : '',
      // Opened the way this widget's own screensaver shows the same photo: the
      // curated sources fill the glass, a user's album letterboxes.
      onOpen: () => openImageViewer(p, cfg, { list: sessionList, fit: imageFit(id) }),
    });
  }

  // Used by ambient mode when these photos are the chosen screensaver source.
  const photoManifest = () => sessionList;
  // ...and how fresh that list is, so the ambient resolver can refetch a manifest
  // whose signed URLs may have expired instead of trusting any nonempty list.
  const photoManifestAt = () => sessionAt;
  // ...and when its links die, where the source says: a list fetched a minute
  // ago can still be minutes from dead, since the worker hands out one set of
  // links for a while.
  const photoManifestExpires = () => sessionExpires;

  async function fetchData(cfg, net) {
    const album = curated ? curated.folder : cfg?.[cfgKey]?.album;
    if (!album) return { photos: [] };
    return mapPhotos(await net.fetchJSON(`${WORKER_URL}${endpoint}${encodeURIComponent(album)}`));
  }

  return { meta, render, photoManifest, photoManifestAt, photoManifestExpires, fetchData, mapPhotos };
}
