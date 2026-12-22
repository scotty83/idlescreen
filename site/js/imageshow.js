// Shared image surface: the in-card image (art, photos, landscapes, APOD), the
// full-screen viewer, and the ambient slideshow engine.  The viewer takes a
// pre-built photo list; callers are responsible for fetching/building that list
// before opening.
//
// One rule runs through all three: an image is never put on the glass until its
// bitmap is decoded.  Assigning a src to a visible <img> lets the engine paint
// the picture band by band as the bytes arrive — the "drawing in from the top"
// that made a rotating card yank the eye across the room.

import { escapeHtml } from './util.js';
import { registerSurface, whileShown } from './surfaces.js';
import { markExpandable } from './card.js';
import { surfaceOwnsTap } from './expand.js';
import { attachGesture } from './gesture.js';
import { stripData, stripHtml, onStripStaleChange } from './ambient.js';
import { stripCaches } from './stripcaches.js';

// Trimmed field read: whitespace-only is the same as absent for caption purposes
// (an iCloud/GDrive "caption" of " " must not conjure a caption box).
const field = (v) => (v == null ? '' : String(v).trim());

// Caption metadata line: artist [· year] for art; empty when absent (e.g. photos).
function captionMeta(item) {
  const artist = field(item.artist);
  if (!artist) return '';
  const year = field(item.year);
  return `${escapeHtml(artist)}${year ? ` · ${escapeHtml(year)}` : ''}`;
}

// Optional third caption line (APOD explanation); clamped in CSS. Empty when absent.
function captionDesc(item) {
  const desc = field(item.desc);
  return desc ? `<span class="slide-caption__desc">${escapeHtml(desc)}</span>` : '';
}

// Caption innards — only the lines that actually carry text. Returns '' when the
// item has no caption content at all, which is the signal callers use to skip the
// box entirely. Emitting empty <span>s instead would defeat the `:empty` CSS
// guard (an element with blank children is not `:empty`) and paint the padded
// background as a stray grey rectangle in the lower left — exactly what an
// untitled Landscapes/GDrive photo used to do.
export function captionHtml(item) {
  const title = field(item.title);
  const meta = captionMeta(item);
  const parts = [];
  if (title) parts.push(`<span class="slide-caption__title">${escapeHtml(title)}</span>`);
  if (meta) parts.push(`<span class="slide-caption__meta">${meta}</span>`);
  parts.push(captionDesc(item));
  return parts.filter(Boolean).join('');
}

// ---------- caption placement (slideshow and full-screen viewer) ----------
//
// The caption used to sit at a fixed 48 px from the SCREEN's lower-left corner.
// Most art is letterboxed on black, and 72 of the 91 works in the art manifest
// leave a side bar between 48 and 310 px wide, so the plate started on the bar
// and ended on the picture. Sean's pick (2026-11-13, "use the black bar"):
// place it from the picture's own rectangle and never half and half. When the
// bar beside the picture leaves a column wide enough for a wrapped caption,
// the caption sits wholly in the bar as plain text (black needs no plate);
// otherwise it sits wholly on the picture, plate inset from the picture's
// corner and held to the picture's width. Numbers below are CSS px.
export const CAPTION_LEFT = 48; // today's left, and the floor on the picture
export const CAPTION_BOTTOM = 82; // today's bottom: clears the 70 px strip by 12
export const CAPTION_INSET = 24; // plate in from the picture's corner
export const CAPTION_BAR_MIN = 280; // narrowest column a wrapped caption reads in
export const CAPTION_BAR_GAP = 32; // air between bar text and the picture
// 82 plus the plate's 14 px top/bottom padding: plain bar text lands on the
// same baseline the plate's text has today.
export const CAPTION_BAR_BOTTOM = 96;

// Pure geometry, so it is testable without a layout engine. Returns null when
// today's CSS placement should stand: 'cover' (the picture IS the screen), a
// picture as wide as the box or wider (letterboxed top and bottom, or exact),
// or a natural size not known yet (a decode still pending or failed), so an
// unknown picture keeps the familiar spot instead of guessing a wrong one.
export function captionPlacement({ boxW, boxH, natW, natH, fit = 'contain' } = {}) {
  if (fit === 'cover' || !(natW > 0) || !(natH > 0) || !(boxW > 0) || !(boxH > 0)) return null;
  const ar = natW / natH;
  if (ar >= boxW / boxH) return null;
  // Contain fit, narrower than the box: full height, centred, bars both sides.
  const picW = boxH * ar;
  const picLeft = (boxW - picW) / 2;
  const room = Math.floor(picLeft - CAPTION_LEFT - CAPTION_BAR_GAP);
  if (room >= CAPTION_BAR_MIN) {
    return { bar: true, left: CAPTION_LEFT, bottom: CAPTION_BAR_BOTTOM, maxWidth: room };
  }
  const left = Math.round(Math.max(CAPTION_LEFT, picLeft + CAPTION_INSET));
  // Box-sizing is border-box, so this bounds the plate itself: it ends the same
  // inset short of the picture's right edge and a long title wraps instead.
  return { bar: false, left, bottom: CAPTION_BOTTOM, maxWidth: Math.floor(picLeft + picW - CAPTION_INSET - left) };
}

// Captions placed so far, for the resize re-run: caption element -> the inputs
// it was placed from. Pruned as captions leave the DOM (the viewer's is removed
// when a photo has no caption; a rebuilt slideshow replaces its host's).
const placedCaptions = new Map();
let resizeWired = false;

function applyPlacement(caption, box, natW, natH, fit) {
  const p = captionPlacement({ boxW: box.clientWidth, boxH: box.clientHeight, natW, natH, fit });
  // Inline styles over the CSS defaults, cleared back to them for null. Set in
  // the same turn as the caption text, and .slide-caption has no transition, so
  // between two differently shaped slides the plate moves with the text swap
  // and never slides across the glass.
  caption.classList.toggle('slide-caption--bar', Boolean(p?.bar));
  caption.style.left = p ? `${p.left}px` : '';
  caption.style.bottom = p ? `${p.bottom}px` : '';
  caption.style.maxWidth = p ? `${p.maxWidth}px` : '';
}

// Place `caption` against the picture shown in `box` (the fixed, full-screen
// host: the slideshow or the viewer). natW/natH come from the decoded image.
// One layout read per call (the box size), once per slide or photo.
export function placeCaption(caption, box, natW, natH, fit = 'contain') {
  if (!caption || !box) return;
  // Prune here too, not only on resize: a board that never resizes would
  // otherwise keep every caption element a rebuilt slideshow left behind.
  for (const cap of placedCaptions.keys()) if (!cap.isConnected) placedCaptions.delete(cap);
  placedCaptions.set(caption, { box, natW, natH, fit });
  applyPlacement(caption, box, natW, natH, fit);
  if (!resizeWired && typeof window !== 'undefined') {
    resizeWired = true;
    window.addEventListener('resize', () => {
      for (const [cap, s] of placedCaptions) {
        if (!cap.isConnected) placedCaptions.delete(cap);
        else applyPlacement(cap, s.box, s.natW, s.natH, s.fit);
      }
    });
  }
}

// Ready-to-paint promise for an image.  decode() is the real guarantee (the
// bitmap exists before anything is shown); the load event is the fallback for
// engines without it.  Never rejects: a broken image resolves too, so a dead URL
// degrades to the same broken/alt state it always did instead of freezing the
// card on the previous photo for ever.
export function loadImage(img, src) {
  return new Promise((resolve) => {
    let settled = false;
    // Resolves `true` when a bitmap actually exists, `false` when it never
    // will (dead URL, 403 on an expired signed link). Never rejects — the
    // CALLER decides what a failure looks like, and for the in-card surface
    // the answer is "the card's own face", never the broken-image glyph
    // (which used to flash on every boot: the cached digest's signed Google
    // URL had expired overnight, errored, and was revealed anyway for the
    // ~1 s the healing fetch took — Sean saw it on boards and on a Mac).
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    // Property handlers rather than addEventListener: this also runs against the
    // bare `Image` stubs the ambient/viewer tests install, which only fire onload.
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = src;
    // decode() only means anything once src is set. It rejects for a broken or
    // empty source, but ALSO (rarely) for a perfectly good bitmap under memory
    // pressure — naturalWidth is what separates the two, so a failed decode can
    // never block the swap of an image that did load.
    if (typeof img.decode === 'function') img.decode().then(() => done(true), () => done(img.naturalWidth > 0));
    else if (img.complete) done(true);
  });
}

// loadImage with a deadline, for the ambient screen and the viewer's swipe. A
// request that never answers (a stalled connection, a server that accepts and
// goes quiet) would otherwise never count as a miss: no retry, a swipe left
// dark, a recovery that waits for ever. Past the deadline it counts as a
// failure, and the request is let go. The cards and F1 keep plain loadImage: a
// card keeps its own face while it waits, and nothing there is left dark by a
// wait. (The viewer passes its own, shorter deadline: VIEWER_LOAD_MS.)
// Thirty seconds, because a full-size museum original runs to several MB and a
// board's Wi-Fi can be slow; a picture this late is better treated as dead.
export const AMBIENT_LOAD_TIMEOUT_MS = 30 * 1000;
export function loadImageWithin(img, src, ms = AMBIENT_LOAD_TIMEOUT_MS) {
  let timer = null;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      img.removeAttribute?.('src'); // abandon the download
      resolve(false);
    }, ms);
  });
  return Promise.race([loadImage(img, src), late]).finally(() => clearTimeout(timer));
}

// ---------- in-card image surface (art, photos, landscapes, APOD) ----------

// Cross-fade duration for a card swap.  The ambient screensaver dissolves over
// 2.5 s because it owns the whole 55" glass; a card is one small object on a
// busy board, so it takes the project's UI easing (ease-out
// cubic-bezier(0.22, 1, 0.36, 1)) stretched to 700 ms — long enough to read as a
// dissolve rather than a cut, short enough that it never becomes the thing you
// look at.  Mirrored in main.css; the timer below is only a cleanup net, so a
// few ms of drift between the two is harmless.
export const CARD_FADE_MS = 700;

const cardState = new WeakMap(); // .card__body → { key, src, caption, gen, open, pending }

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;

// Caption presence follows content, like the viewer's: a titleless photo gets no
// figcaption at all rather than an empty padded box.
function setFigCaption(fig, html) {
  let cap = fig.querySelector('.artwork__caption');
  if (!html) {
    cap?.remove();
    return;
  }
  if (!cap) {
    cap = document.createElement('figcaption');
    cap.className = 'artwork__caption';
    fig.appendChild(cap);
  }
  cap.innerHTML = html;
}

// Reveal a layer that was inserted transparent.  The forced layout read flushes
// opacity:0 as the transition's start value; without it the engine coalesces
// insert+unset into a single style pass and the fade never runs.
function enter(img) {
  void img.offsetWidth;
  img.classList.remove('is-entering');
}

// Dissolve `next` (already decoded, already stacked over `current`) in, then drop
// the outgoing layer so a card rotating 24/7 keeps exactly one <img> instead of
// accumulating one per photo.
function crossfade(current, next) {
  if (reducedMotion()) {
    next.classList.remove('is-entering');
    current.remove();
    return;
  }
  enter(next);
  let timer = 0;
  const done = () => {
    clearTimeout(timer);
    next.removeEventListener('transitionend', done);
    current.remove();
  };
  // transitionend is the accurate signal; the timer is the net for a transition
  // that never runs at all (card hidden, motion disabled in CSS, engine quirk).
  next.addEventListener('transitionend', done, { once: true });
  timer = setTimeout(done, CARD_FADE_MS + 150);
}

// `landed(ok)` hears how a rotation ended (never a first paint, which is
// synchronous): true once the new layer is stacked, false when it failed and
// the old picture stays. A superseded load calls nothing.
function paintImage(frame, src, alt, state, landed = () => {}) {
  const gen = ++state.gen; // a newer render wins; a stale load drops on arrival
  if (!src) {
    frame.replaceChildren();
    return;
  }
  const next = document.createElement('img');
  next.className = 'artwork__img is-entering';
  next.alt = alt;
  const current = frame.querySelector('.artwork__img');
  if (!current) {
    // First paint: the <img> joins the DOM immediately (callers and tests read
    // the markup synchronously) but stays transparent until its bitmap is ready,
    // so the card fades up from its own surface instead of drawing in bands.
    // A FAILED load stays invisible and comes out of the DOM: the glyph is
    // never the right pixel on a wall, and the usual cause heals itself —
    // boot renders the cached digest whose signed URL expired overnight, the
    // fresh fetch replaces it within a second. Forgetting state.key and
    // state.src is what arms the retry: the next 60 s render sees a "new"
    // picture and tries again even when the URL text is identical (art/APOD
    // URLs are stable), and a photo whose key survived a link renewal gets
    // its new link tried rather than being taken for the picture on screen.
    frame.appendChild(next);
    loadImage(next, src).then((ok) => {
      if (state.gen !== gen) return;
      if (ok) { enter(next); return; }
      next.remove();
      state.key = '';
      state.src = '';
    });
    return;
  }
  // Rotation: decode off-screen first and only then stack the new layer over the
  // old one.  Nothing half-drawn ever reaches the glass — and a photo that
  // FAILS to load never evicts the one the card already shows; the card keeps
  // what it has, state.key still names it, and the next render retries the
  // newcomer as the change it still is.
  loadImage(next, src).then((ok) => {
    if (state.gen !== gen) return;
    if (!ok) {
      landed(false);
      return;
    }
    frame.appendChild(next);
    crossfade(current, next);
    landed(true);
  });
}

// What the card says about the picture on screen: its caption, and what a tap
// opens. Applied together, so the caption never names one photo while the tap
// opens another.
function showFace(el, fig, state, { caption, open, label }) {
  state.open = open;
  markExpandable(el, Boolean(open), { label });
  if (state.caption !== caption) {
    setFigCaption(fig, caption);
    state.caption = caption;
  }
}

// The card, not the figure, carries the tap handler — one per surface, added
// the first time the card is painted and never again. A WeakSet rather than a
// flag on the state object: the state is rebuilt whenever the scaffold is
// (an empty state, a setup prompt), and a rebuilt state must not buy a second
// listener on a card element that outlives all of them.
const tapWired = new WeakSet();

// Paints an image card in place: builds the .artwork scaffold once, then only
// touches what actually changed.  `caption` is trusted HTML (callers escape),
// '' means no caption box; `onOpen` is re-read on every tap, so a refreshed
// photo list or config is always what the full-screen viewer receives.
//
// `key` names the picture, where its url cannot: a signed photo link (iCloud,
// Drive) is reissued for the same photo on every renewal, so the url says
// nothing about whether the picture changed. It defaults to `src`, which is
// right for every card whose urls are stable (Art, APOD, the chart). Once the
// picture under a key is up, a new url for it changes only the face (caption,
// and the tap, so the viewer opens the live link): the pixels already on the
// glass are that photo, and reloading them would be a download and a
// dissolve to the same image. A picture that never made it up has nothing
// worth keeping, so its new url is tried at once: that is how a card booted
// on a saved album, whose links died overnight, recovers on the first fetch.
//
// The WHOLE CARD is the tap target (2026-08-01), the same grammar as weather
// and markets. The figure used to hold role="button" and the click listener,
// which made the picture tappable but left the title row and the padding
// around it dead: three tap models on one board, none of them labelled. The
// button semantics move up with the target, so an image card behaves like
// every other card that opens something. It draws no corner badge, because it
// counts nothing hidden (see util.js paintMoreBadge) and the picture is
// better off with the height a mark's reserve used to cost it.
export function renderImageCard(el, { src, key = src, alt = '', caption = '', label = 'View image full screen', contain = false, onOpen } = {}) {
  let state = cardState.get(el);
  let fig = el.querySelector('.artwork');
  if (!fig || !state) {
    // No scaffold yet, or the card was showing something else entirely (an
    // empty/setup state), so any remembered src is void.
    el.innerHTML = '<figure class="artwork"><div class="artwork__frame"></div></figure>';
    fig = el.querySelector('.artwork');
    // key is the picture ON SCREEN (or going up on first paint) and src the
    // url its pixels came from; pending is a rotation still loading:
    // { key, src, caption, open, label }.
    state = { key: '', src: '', caption: null, gen: 0, open: null, pending: null };
    cardState.set(el, state);
  }
  // No photo means nothing to open, so the card is neither tappable nor marked.
  // One condition feeds both, so the mark can never promise a view that the tap
  // would not actually give (an art manifest filtered down to nothing, a photo
  // album that came back empty).
  const face = { caption, open: src ? onOpen ?? null : null, label };
  // No photo, no picture to name, whatever key came with it.
  const id = src ? (key || src) : '';
  // `el` (the card body) is the stable key; the handler reads the live state
  // through it rather than closing over the object it was created beside.
  const target = el.closest?.('.card') ?? el;
  if (!tapWired.has(target)) {
    tapWired.add(target);
    target.addEventListener('click', () => {
      // One tap, one destination: a tap that lands here while something is
      // already full screen, or that began on one (the tap that closed it,
      // retargeted onto this card by the browser once it was gone), is that
      // view's dismissal leaking through, never an invitation to open this
      // card's. The same question the grid's own listener asks (expand.js); a
      // key press clears the press record before it clicks, so Enter still
      // opens the card.
      if (surfaceOwnsTap()) return;
      cardState.get(el)?.open?.();
    });
  }
  fig.classList.toggle('artwork--contain', contain);
  const frame = fig.querySelector('.artwork__frame');
  // Is a picture actually visible? One still coming up for the first time is
  // not: a new src simply replaces it, as another first paint. Rotating over it
  // would void its reveal and could leave the card showing nothing.
  const visible = frame.querySelector('.artwork__img:not(.is-entering)');
  // A rotation's caption and tap belong to the new picture, so they wait for
  // it: committed once it has loaded and stacked, dropped with it if it fails
  // (the old picture stays up under its own caption, and the next render tries
  // again). A render for the picture already on its way updates what will be
  // committed, not what is shown.
  if (src && state.pending?.key === id && state.pending.src === src) {
    Object.assign(state.pending, face);
    return;
  }
  // The same picture on its way under a link since renewed: the download under
  // way may be the dead link this one replaces, and a load has no deadline, so
  // waiting on it could hold the old picture up for good. It is called off and
  // the rotation starts again below with the new link.
  if (src && state.pending?.key === id) {
    state.pending = null;
    state.gen++;
  }
  if (src && id !== state.key && visible) {
    const pending = (state.pending = { key: id, src, ...face });
    paintImage(frame, src, alt, state, (ok) => {
      state.pending = null;
      // A card rebuilt since (an empty state, then a new scaffold) has a new
      // state, and this late load speaks for none of it.
      if (!ok || cardState.get(el) !== state) return;
      state.key = pending.key;
      state.src = pending.src;
      showFace(el, fig, state, pending);
    });
    return;
  }
  // Everything else shows at once: a first paint (nothing on screen to keep
  // honest), no photo at all, or the picture already up. That last one also
  // calls off a rotation still loading, since the card is asked to stay put.
  if (state.pending) {
    state.pending = null;
    state.gen++;
  }
  showFace(el, fig, state, face);
  // The card re-renders every 60 s but the photo only changes when its rotation
  // bucket flips.  Re-creating the <img> for an unchanged picture would
  // re-decode and re-paint it dozens of times an hour, on every image card.
  // Unchanged means the same key, and either the same url or a picture that
  // is already up (a renewed link; see above). A same-key picture still on
  // its first load under its OLD url is not kept: that url may be the dead
  // one this render's url replaces, so the new one goes up in its place.
  if (state.key === id && (state.src === src || visible)) return;
  state.key = id;
  state.src = src;
  if (!visible) frame.replaceChildren();
  paintImage(frame, src, alt, state);
}

// This card is not showing a photo any more: an empty state, a setup prompt, a
// feed that came back with nothing. Both halves of the tap have to go, and this
// is why they are one call. The card-level listener stays wired (the card
// outlives every render and re-adding it would only stack duplicates), so
// nulling the destination is what actually disarms it — without this, a card
// that fell back to a setup prompt would still open the last photo it held,
// under a prompt whose own tap opens Settings.
//
// A rotation still loading is disarmed too: its picture and caption may still
// land, but it can never hand the tap back.
export function clearImageCard(el) {
  const state = cardState.get(el);
  if (state) state.open = null;
  if (state?.pending) state.pending.open = null;
  markExpandable(el, false);
}

let stripTimer = null;
let stripUnsub = null; // the open viewer's stale-flip subscription (ambient.js)
let viewerFit = 'contain'; // this session's fit, which caption placement reads
let viewerList = null; // photo list for the open viewer session
let viewerCaption = true; // whether this session shows captions at all (chart: false)
let viewerIndex = -1; // the picture on the glass
let viewerAim = -1; // where the newest swipe is headed; viewerIndex once it lands
let viewerGen = 0; // bumped per open; session identity for a deferred swipe
let viewerNav = 0; // bumped per navigation (swipe) and per open/close: a slow
                   // decode from an earlier swipe must not land after a later one
let userStepped = false; // guards against clobbering a swipe with deferred state

// Put the caption box where the content says it belongs: create it only when
// there is text to show, remove it the moment there isn't. Presence follows
// content, so swiping from a captioned artwork to an untitled photo can't
// strand an empty box, and swiping back brings the box straight back.
//
// `img` supplies the natural size that places it (placeCaption). Until it is
// known (the opening photo still loading) the caption keeps the default spot.
function renderViewerCaption(viewer, item, img = null) {
  const html = viewerCaption ? captionHtml(item) : '';
  let cap = viewer.querySelector('.slide-caption');
  if (!html) {
    cap?.remove();
    return;
  }
  if (!cap) {
    cap = document.createElement('div');
    cap.className = 'slide-caption';
    // Ahead of the info strip, which stays last (insertBefore(…, null) appends
    // when there is no strip, e.g. the chart viewer).
    viewer.insertBefore(cap, viewer.querySelector('.strip'));
  }
  cap.innerHTML = html;
  placeCaption(cap, viewer, img?.naturalWidth, img?.naturalHeight, viewerFit);
}

// Built once below and thereafter toggled, so `hidden` is the signal.
registerSurface('art viewer', '#art-viewer', whileShown, { layer: 45, close: closeImageViewer });

// The viewer's one way down, whether a tap or Escape (keyboard.js) asked.
export function closeImageViewer() {
  const viewer = document.querySelector('#art-viewer');
  if (viewer) viewer.hidden = true;
  clearInterval(stripTimer);
  stripUnsub?.();
  stripUnsub = null;
  viewerList = null; // release the album; reopen passes a fresh list
  ++viewerNav; // a swipe still decoding when the viewer closes is void
}

// Full-screen viewer: tap the dashboard card to open, tap anywhere to close,
// swipe left/right to browse the supplied photo list.  Shows the ambient info
// strip so the clock stays visible.  Stays up indefinitely (mode changes don't
// touch it).  strip:false suppresses the info band — used by the chart viewer,
// where the band would cover chart content and the view is short-lived anyway.
// fit is the widget's own screensaver fit (config.js imageFit): 'contain'
// letterboxes, 'cover' fills the glass and crops.
export function openImageViewer(current, cfg, { list = [], caption = true, strip = true, fit = 'contain' } = {}) {
  // Reset session state synchronously. The nav bump supersedes any swipe from a
  // previous session whose decode is still in flight, so it cannot paint over
  // the album just opened.
  ++viewerGen;
  ++viewerNav;
  userStepped = false;
  let viewer = document.querySelector('#art-viewer');
  if (!viewer) {
    viewer = document.createElement('div');
    viewer.id = 'art-viewer';
    viewer.className = 'art-viewer';
    // A dialog to assistive tech, named per open below. Attributes only:
    // nothing about the glass or the gesture changes.
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    // Close on tap, navigate on swipe.  The trailing click is classified by
    // its own coordinates against the gesture origin — no suppression state,
    // so a swipe that never produces a click can't swallow the next tap.
    //
    // This surface used to keep a bare pair of coordinates with no notion of
    // whose finger they belonged to, which on a 55" panel is the one place that
    // really matters: a palm resting on the glass beside the photo moved the
    // origin under the gesture already in flight. The shared record
    // (gesture.js) only lets the first pointer of a gesture set it.
    attachGesture(viewer, {
      onNext: () => step(viewer, 1),
      onPrev: () => step(viewer, -1),
      onTap: closeImageViewer,
    });
    document.body.appendChild(viewer);
  }
  // Per-open, not per-element: the shared viewer is reused by every image card.
  viewer.classList.toggle('art-viewer--fill', fit === 'cover');
  viewer.setAttribute('aria-label', field(current.title) || 'Image');
  viewerFit = fit;
  viewer.innerHTML = `
    <img class="art-viewer__img" src="${escapeHtml(current.img)}" alt="${escapeHtml(current.title ?? '')}">
    ${strip ? '<div class="strip"></div>' : ''}`;
  viewerCaption = caption;
  const stripEl = viewer.querySelector('.strip');
  clearInterval(stripTimer);
  stripTimer = null;
  stripUnsub?.();
  stripUnsub = null;
  if (stripEl) {
    // stripData reads the dashboard's shared stale state (ambient.js), so this
    // band drops a stale source exactly as the screensaver's does, and a flip
    // while the viewer is up redraws it at once.
    // The caches are read through each source's fingerprint (stripcaches.js),
    // so a station or location changed since the last fetch is left out rather
    // than shown with the old one's data.
    const refreshStrip = () => {
      const stripCfg = cfg ?? { widgets: [] };
      stripEl.innerHTML = stripHtml(stripData(stripCaches(stripCfg), stripCfg), new Date(), { clock24: stripCfg.clock24 });
    };
    refreshStrip();
    stripTimer = setInterval(refreshStrip, 30 * 1000);
    stripUnsub = onStripStaleChange(refreshStrip);
  }
  // Seed the session list synchronously — no fetch here; callers pass the list.
  viewerList = Array.isArray(list) ? list : [];
  viewerIndex = viewerList.findIndex((a) => a.img === current.img);
  viewerAim = viewerIndex;
  viewer.hidden = false;
  // The caption is placed against the box, so only once the viewer is shown
  // (a hidden box measures 0). The opening photo was usually decoded by the
  // card a moment ago and is already complete; when it is not, the caption
  // holds the default spot until it loads, and a swipe that lands first wins.
  const imgEl = viewer.querySelector('.art-viewer__img');
  renderViewerCaption(viewer, current, imgEl.complete && imgEl.naturalWidth > 0 ? imgEl : null);
  if (!(imgEl.complete && imgEl.naturalWidth > 0)) {
    const nav = viewerNav;
    imgEl.addEventListener('load', () => {
      if (nav !== viewerNav || viewer.hidden) return;
      renderViewerCaption(viewer, current, imgEl);
    }, { once: true });
  }
  warmNeighbors();
  // The opening picture goes straight into the markup, so one that will not
  // load would sit on the glass as the browser's broken-image glyph (seen on a
  // Desk Pro 2026-12-18: a tap on a photo whose signed link had died). It
  // comes off the glass at once, and the viewer moves to the first of the
  // next few that loads; with none, it closes rather than hold a black screen.
  // Whatever a swipe is doing when the failure arrives: while the dead picture
  // is still the one in the element, it has to come off. (Once a swipe has put
  // another picture there, this one's failure no longer says anything.)
  const gen = viewerGen;
  imgEl.addEventListener('error', () => {
    if (gen !== viewerGen || viewer.hidden || imgEl.getAttribute('src') !== current.img) return;
    skipDeadOpening(viewer, imgEl);
  }, { once: true });
}

async function skipDeadOpening(viewer, imgEl) {
  imgEl.style.visibility = 'hidden';
  const gen = viewerGen;
  // Takes over from a swipe already searching, and a swipe from here takes
  // over from this. The picture stays hidden until one of them lands (step
  // lifts it), and a swipe that finds nothing closes the viewer as this does.
  const nav = ++viewerNav;
  const live = () => gen === viewerGen && nav === viewerNav && !viewer.hidden
    && viewer.querySelector('.art-viewer__img') === imgEl;
  const list = viewerList ?? [];
  const n = list.length;
  const deadline = Date.now() + VIEWER_LOAD_MS;
  for (let k = 1; k <= Math.min(VIEWER_TRIES, n); k++) {
    const index = (((viewerIndex + k) % n) + n) % n;
    if (index === viewerIndex) break; // all the way round to the dead one
    const probe = new Image();
    const ok = await loadImageWithin(probe, list[index].img, Math.max(0, deadline - Date.now()));
    if (!live()) return;
    if (!ok) continue;
    const item = list[index];
    viewerIndex = viewerAim = index;
    imgEl.src = item.img;
    imgEl.alt = item.title ?? '';
    imgEl.style.visibility = '';
    viewer.setAttribute('aria-label', field(item.title) || 'Image');
    renderViewerCaption(viewer, item, probe);
    warmNeighbors();
    return;
  }
  if (live()) closeImageViewer();
}

// THE swipe grammar for every photo surface — viewer, photo screensaver,
// clock backdrop — on every device (Sean's final call, felt on the glass:
// calm beats directional). Fade the existing layer down to the dark base,
// swap while invisible, rise like the initial load. One opacity animation, no
// ghost, no new layer — nothing is ever rastered while visible, so the
// weakest panel cannot flash. The fade-out starting on the gesture IS the
// acknowledgment; `ready` (the decode) rides inside the dark beat and extends
// it when the network is slow rather than ever showing a half-ready photo.
// Reduced motion swaps plainly. Auto rotations everywhere keep their slow
// dissolves; this is only ever a gesture's answer.
//
// One fade per element at a time: a newer swipe on the same element, or
// cancelSwipeFade, takes it over, and the older one's completion then touches
// nothing. Every caller already drops a superseded swap by its own guard, so
// what this adds is that a stale completion can no longer lift the stage in
// the middle of the newer one's dark beat.
//
// `apply` is handed what `ready` resolved to, so a caller whose decode decides
// WHAT to show (the viewer, which may skip a picture that will not load) learns
// it in the dark beat.
export const SWIPE_OUT_MS = 350;
const RISE_MS = 600;
const fades = new WeakMap(); // element -> the fade it is in, while one is pending
// element -> the timer that hands the element's transition back once its rise
// is over. Tracked, so a newer swipe on the same element (or a cancel) clears
// it: left to run, it wiped the newer fade's transition in the middle of its
// fade-out and the picture dropped to dark at once.
const rises = new WeakMap();
const clearRise = (el) => {
  clearTimeout(rises.get(el));
  rises.delete(el);
};
export function swipeFadeThrough(el, ready, apply) {
  if (reducedMotion()) { Promise.resolve(ready).then(apply); return; }
  const fade = {};
  fades.set(el, fade);
  clearRise(el);
  // Release the mount animation (backdrop-in) before touching opacity: a
  // FILLED keyframe animation outranks inline styles in the cascade, which
  // made the first cut of this fade a silent no-op on every device (the swipe
  // just swapped instantly — Sean caught it on a Navigator, 2026-07-31). The
  // CSS fill-mode is also 'backwards' now; this line guards the cascade even
  // if some future animation lands on the element.
  el.style.animation = 'none';
  el.style.transition = `opacity ${SWIPE_OUT_MS}ms ease-out`;
  el.style.opacity = '0';
  const dark = new Promise((r) => setTimeout(r, SWIPE_OUT_MS + 30));
  Promise.all([ready, dark]).then(([value]) => {
    if (fades.get(el) !== fade) return;
    fades.delete(el);
    apply(value);
    void el.offsetWidth; // flush the dark frame, so the rise starts from 0
    el.style.transition = `opacity ${RISE_MS}ms ease-out`; // the unhurried half, like backdrop-in
    el.style.opacity = '';
    rises.set(el, setTimeout(() => {
      rises.delete(el);
      el.style.transition = '';
    }, RISE_MS + 50));
  });
}

// The surface a fade was dimming is being stopped or replaced (the slideshow
// engine, the clock backdrop), so the fade will never finish its job: put the
// element back up now. Without this, a swipe whose decode never answered left
// the stage at opacity 0, and it stayed dark across leaving and re-entering
// ambient, because the next engine reuses the same host.
export function cancelSwipeFade(el) {
  if (!el) return;
  clearRise(el);
  if (!fades.has(el)) return;
  fades.delete(el);
  el.style.transition = '';
  el.style.opacity = '';
}

// A swipe in the viewer looks for a picture that loads, in the swipe's
// direction, trying at most VIEWER_TRIES of them within VIEWER_LOAD_MS all
// told. One that will not load (a signed link that expired while the viewer
// sat open) is passed over rather than swapped in as a broken picture, and when
// none of them loads in time the picture already up simply rises again. The
// wait is the dark beat the person is looking at, so it is bounded as a whole,
// not per picture.
export const VIEWER_TRIES = 3;
export const VIEWER_LOAD_MS = 10 * 1000;

function step(viewer, dir) {
  if (!viewerList?.length) return;
  userStepped = true;
  const list = viewerList;
  const n = list.length;
  const imgEl = viewer.querySelector('.art-viewer__img');
  // Captured before the decode: a swipe toward B that loads slowly must not
  // land after a later swipe toward C already did, and neither may paint over a
  // viewer that has since closed or reopened onto another album. The session
  // (viewerGen), the latest navigation (viewerNav), the viewer still being up,
  // and imgEl still being the live image all have to hold before the swap.
  const gen = viewerGen;
  const nav = ++viewerNav;
  const live = () => gen === viewerGen && nav === viewerNav && !viewer.hidden
    && viewer.querySelector('.art-viewer__img') === imgEl;
  // From where the newest swipe was headed, so two quick swipes step two
  // pictures even though the first has not landed.
  const from = viewerAim < 0 ? viewerIndex : viewerAim;
  const deadline = Date.now() + VIEWER_LOAD_MS;
  const find = async () => {
    for (let k = 1; k <= Math.min(VIEWER_TRIES, n); k++) {
      const index = (((from + dir * k) % n) + n) % n;
      viewerAim = index; // before the break, or a swipe back would leave the next one counting from here
      if (index === viewerIndex) break; // all the way round to the picture already up
      const probe = new Image(); // decoded off-glass; its natural size places the caption
      const ok = await loadImageWithin(probe, list[index].img, Math.max(0, deadline - Date.now()));
      if (!live()) return null; // superseded: whatever it found speaks for nothing
      if (ok) return { index, probe };
    }
    return null;
  };
  // The one swipe grammar (swipeFadeThrough): the photo dims at the gesture,
  // the src/caption swap happens in the dark, and the new photo rises. The
  // decode rides the dark beat; neighbors are pre-warmed so it rarely waits.
  swipeFadeThrough(imgEl, find(), (found) => {
    if (!live()) return;
    if (!found) {
      viewerAim = viewerIndex; // nothing loaded: stay put, under the caption it has
      // ...unless the picture it would stay on is the opening one that never
      // loaded (skipDeadOpening hid it): then there is nothing to stay on.
      if (imgEl.style.visibility === 'hidden') closeImageViewer();
      return;
    }
    const item = list[found.index];
    viewerIndex = viewerAim = found.index;
    imgEl.style.visibility = '';
    imgEl.src = item.img;
    imgEl.alt = item.title ?? '';
    renderViewerCaption(viewer, item, found.probe);
    warmNeighbors();
  });
}

// Decode the swipe targets ahead of the gesture, so the transition starts the
// moment the finger lifts instead of after a network round trip — the gap
// that makes people doubt the swipe registered and swipe again.
function warmNeighbors() {
  if (!viewerList?.length || viewerList.length < 2) return;
  for (const d of [1, -1]) {
    const n = viewerList[(viewerIndex + d + viewerList.length) % viewerList.length];
    if (n) loadImage(new Image(), n.img);
  }
}

// URL-independent identity for a photo across a manifest refresh: a renewed
// signed URL is a NEW url for the SAME shot, so match on the photo's own id
// where its source gives one. Date and title come next (a list saved before the
// ids, or a source without them): they are shared by every shot of a burst or a
// bulk upload, so they can name the wrong photo. The url is the last resort.
const shotKey = (p) => {
  if (!p) return '';
  if (p.id) return `id:${p.id}`;
  const stable = `${p.date ?? ''}|${p.title ?? ''}`;
  return stable === '|' ? String(p.img ?? '') : stable;
};

// How long an element's opacity fade runs, read off the cascade rather than
// copied from main.css: .slide's 2.5 s dissolve, 0 under .slide--cut (a swiped
// flip) and 0 under reduced motion, whichever applies at the moment of asking.
// A comma list is a transition per property; the longest one is the one that
// matters, and anything unreadable counts as none.
function fadeMs(el) {
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
  const longest = (v) => Math.max(0, ...String(v ?? '').split(',').map((part) => {
    const n = parseFloat(part);
    if (!Number.isFinite(n)) return 0;
    return part.trim().endsWith('ms') ? n : n * 1000;
  }));
  return longest(cs?.transitionDuration) + longest(cs?.transitionDelay);
}

// Margin past the end of the fade before the outgoing picture is let go, so
// the frame that draws the layer at opacity 0 has certainly been painted.
const RELEASE_MARGIN_MS = 250;

// A picture that will not load is never put on the glass (see missed()
// below): the one already up stays, and the retries back off from
// SLIDESHOW_RETRY_MS, doubling to the normal interval, so a manifest that has
// gone dead costs a handful of requests an hour rather than a stream of them.
export const SLIDESHOW_RETRY_MS = 15 * 1000;

// Ambient slideshow engine: two stacked layers, crossfade via [data-active].
// deps.now/random are injectable for tests. onImageError fires when a photo
// fails to load (an expired signed URL), so the caller can renew the manifest.
//
// `first` ({ item, img }, an item of `manifest` and its already decoded Image)
// is the picture the engine opens on, shown the moment start() is called. The
// screensaver only ever builds an engine with a picture in hand, so it never
// stands a new engine up in front of a dark screen. `adopt` takes over the two
// layers a stopped engine left on `host` instead of rebuilding them, so a
// slideshow replaced in place (Art giving the screen back to an album)
// dissolves from the old picture to the new one rather than through black.
// Every load has the ambient deadline (loadImageWithin).
export function createSlideshow(manifest, host, { intervalMs = 75000, random = Math.random, fit = 'contain', onImageError = null, first = null, adopt = false, loadTimeoutMs = AMBIENT_LOAD_TIMEOUT_MS } = {}) {
  let order = shuffle([...manifest.keys()], random);
  // The picture in hand leads the deck; the rest keep their shuffle.
  const firstAt = first ? manifest.indexOf(first.item) : -1;
  if (firstAt >= 0) order = [firstAt, ...order.filter((i) => i !== firstAt)];
  let pos = 0;
  let timer = null;
  let active = 0;
  let stopped = false;
  let misses = 0; // pictures in a row that failed to load
  // Transition generation, bumped by advance, step and stop. Every preload
  // captures the generation live at the gesture; only the completion whose
  // generation is still current may show its item and schedule the next timer.
  // Clearing `timer` at the top of step cannot cancel a timer an earlier
  // transition has not created yet — its preload is still in flight — so two
  // rapid swipes used to schedule two timers and race two rotation chains for
  // the rest of the session. The generation is what a stale completion loses to.
  let gen = 0;
  let releaseTimer = null; // the pending let-go of the layer that last faded out

  const kept = adopt ? [...host.children].filter((el) => el.classList.contains('slide')) : [];
  const keptCaption = adopt ? [...host.children].find((el) => el.classList.contains('slide-caption')) : null;
  if (kept.length === 2 && keptCaption) {
    active = kept[1].hasAttribute('data-active') ? 1 : 0;
  } else {
    host.innerHTML = `
    <div class="slide" data-layer="0"></div>
    <div class="slide" data-layer="1"></div>
    <div class="slide-caption"></div>`;
  }
  const layers = [...host.querySelectorAll('.slide')];
  const caption = host.querySelector('.slide-caption');

  function shuffle(arr, rnd) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function itemAt(p) {
    if (p >= order.length) {
      order = shuffle(order, random);
      pos = 0;
    }
    return manifest[order[pos]];
  }

  // `img` is the decoded preload, whose natural size places the caption.
  function show(item, instant = false, img = null) {
    const next = layers[1 - active];
    const out = layers[active];
    // A swiped change flips INSTANTLY — it happens in the dark, mid
    // swipeFadeThrough, where a dissolve would only bleed the old photo into
    // the rise. The auto advance keeps the slow dissolve (no class).
    next.classList.toggle('slide--cut', instant);
    out.classList.toggle('slide--cut', instant);
    next.style.backgroundImage = `url("${item.img}")`;
    // Fit mode. 'contain' letterboxes on black — art and personal photos are
    // never cropped and look the same in ambient as when tapped into (the
    // full-screen viewer is object-fit:contain too). 'cover' fills the viewport
    // and crops, for curated photo sources (e.g. Landscapes) that are meant to
    // fill the screen edge-to-edge.
    next.style.backgroundSize = fit;
    next.setAttribute('data-active', '');
    layers[active].removeAttribute('data-active');
    active = 1 - active;
    // Only the pieces that exist — a titleless photo (common for GDrive folders)
    // leaves this element with no children at all, which `:empty` hides so the
    // padded background box never shows as a stray grey rectangle.
    caption.innerHTML = captionHtml(item);
    // Placed with the text swap, from the picture now on the glass. A failed
    // decode has no natural size and falls back to the default spot.
    placeCaption(caption, host, img?.naturalWidth, img?.naturalHeight, fit);
    // The layer that just went out keeps its full-screen background-image
    // until the next show() reuses it, minutes later, and with it a second
    // decoded full-screen bitmap the screen is no longer showing. Let it go
    // once it has finished fading out. Only the newest show's out layer is
    // ever pending: a later show() cancels this and arms its own, and a layer
    // that has become the active one again (rapid swipes) is never touched, so
    // nothing visible can lose its picture. A swiped flip (.slide--cut) is
    // instant and happens with the stage dark, and reduced motion has no fade,
    // so both let go after the margin alone.
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => {
      if (!out.hasAttribute('data-active')) out.style.backgroundImage = '';
    }, fadeMs(out) + RELEASE_MARGIN_MS);
  }

  // Decode before the crossfade starts, so the incoming layer is a finished
  // picture the moment it becomes visible. A failed decode (`ok === false`) is
  // usually an expired signed URL, so the caller is told and can renew the
  // manifest before the next try hits another dead link. The decoded Image goes
  // to `done` too: its natural size is what places the caption.
  function preload(item, done) {
    const img = new Image();
    const mine = gen;
    loadImageWithin(img, item.img, loadTimeoutMs).then((ok) => {
      // Only the live transition reports: a request that times out after its
      // engine was replaced would otherwise renew the new one's manifest.
      if (!ok && !stopped && mine === gen) onImageError?.(item);
      done(ok, img);
    });
  }

  // The picture just tried did not load. Showing it anyway used to put a black
  // slide on the glass for a whole interval; instead the one already up stays,
  // and another item is tried after a pause (SLIDESHOW_RETRY_MS, doubling).
  // `pos` has already moved past the dead item, so the retry is a different
  // picture. The retry rides the one `timer`, so stop() and a swipe cancel it
  // like any scheduled advance.
  function missed() {
    misses += 1;
    clearTimeout(timer);
    timer = setTimeout(() => advance(), Math.min(intervalMs, SLIDESHOW_RETRY_MS * 2 ** (misses - 1)));
  }

  // A picture made it: the misses streak is over and the normal interval resumes.
  function landed() {
    misses = 0;
    clearTimeout(timer);
    timer = setTimeout(() => advance(), intervalMs);
  }

  function advance() {
    if (stopped) return;
    const mine = ++gen;
    const item = itemAt(pos);
    pos += 1;
    preload(item, (ok, img) => {
      // stop() during an in-flight preload must not resurrect the loop, and a
      // later advance or swipe (which bumped `gen`) supersedes this one: an
      // outdated completion that showed its item and scheduled its own timer
      // would leave a second rotation chain running alongside the winner.
      if (stopped || mine !== gen) return;
      if (!ok) { missed(); return; }
      show(item, false, img);
      landed();
    });
  }

  return {
    start() {
      if (!manifest.length) return;
      stopped = false;
      if (firstAt >= 0 && pos === 0) {
        // Already decoded, so it goes up now, with no preload and no wait.
        const item = itemAt(pos);
        pos += 1;
        show(item, false, first.img);
        first = null; // its bitmap is the layer's now; holding it would keep a second one
        landed();
        return;
      }
      advance();
    },
    stop() {
      stopped = true;
      gen++; // supersede any preload still in flight
      clearTimeout(timer);
      // A swipe still dimming the stage will never finish: put it back up, or
      // the next engine on this host opens on a stage left at opacity 0.
      cancelSwipeFade(host);
      // A pending let-go is left to run: the stage is going away, and the
      // picture it releases is one nobody is looking at.
    },
    // Manual navigation (ambient swipe): the whole stage fades through dark
    // (swipeFadeThrough) with the layer flip happening invisibly, next picks
    // the natural advance's item, prev re-shows the previously shown one.
    // Both reset the auto-advance cadence so a swipe isn't followed moments
    // later by a scheduled change.
    step(dir) {
      if (stopped || !manifest.length) return;
      const mine = ++gen;
      clearTimeout(timer);
      let item;
      if (dir > 0) {
        item = itemAt(pos);
        pos += 1;
      } else {
        pos = (pos - 2 + order.length) % order.length;
        item = manifest[order[pos]];
        pos += 1;
      }
      let decoded = null;
      let loaded = false;
      const ready = new Promise((res) => preload(item, (ok, img) => { decoded = img; loaded = ok; res(ok); }));
      swipeFadeThrough(host, ready, () => {
        // A second swipe (or an auto advance) that started after this one owns
        // the chain now; only the latest gesture shows and re-arms the timer.
        if (stopped || mine !== gen) return;
        // A swipe onto a dead picture flips nothing: the stage rises again on
        // the picture it dimmed, and the retry takes it from there.
        if (!loaded) { missed(); return; }
        show(item, true, decoded);
        landed();
      });
    },
    current() {
      return manifest[order[Math.max(pos - 1, 0)]] ?? null;
    },
    // Swap in a renewed manifest (fresh signed URLs) without disturbing what is
    // on the glass: the current photo is preserved by stable identity, so the
    // deck resumes just past it rather than jumping, and the auto advance and any
    // in-flight transition keep running. Only the URLs the NEXT pictures load
    // from change. A newer array is a different shuffle, which is fine for a
    // screensaver; what matters is that later photos load from live links.
    updateManifest(next) {
      if (!Array.isArray(next) || !next.length) return;
      const cur = manifest[order[Math.max(pos - 1, 0)]] ?? null;
      manifest = next;
      order = shuffle([...manifest.keys()], random);
      const at = cur ? order.findIndex((i) => shotKey(manifest[i]) === shotKey(cur)) : -1;
      pos = at >= 0 ? at + 1 : 0;
    },
  };
}
