// The ambient engine: what the board shows when it is not showing the
// dashboard. Backdrop or slideshow or clock face, the info strip's place on the
// screen, the daily pick and its midnight rollover, and the swipe that steps
// ahead of schedule (CONTEXT.md: ambient mode, backdrop, ambient strip).
//
// main.js decides WHICH mode applies, because that is policy (modes.js, plus
// the ?mode= override) and it belongs with the boot script that owns the config
// and the schedule. Everything the ambient screen then DOES is here. It lived
// inline in main.js, which meant seven of the boot script's module-level
// variables, three concurrency guards and a teardown ladder sat among the
// widget registry and the rest of the boot script's bookkeeping, and the only
// way to ask "are we ambient?" from anywhere else was to read a class off
// <body>.
//
// The mode is still published as body.mode-ambient, because main.css branches
// on it, but the write happens in exactly one place below and every reader in
// JS asks isAmbient() instead.
//
// Two content lookups are injected rather than imported (initScreensaver): the
// photo manifest for a source and the backdrop folder. Both are boot-script
// knowledge (the demo fixtures, the photo widgets' own album resolution, the
// art manifest), and injecting them keeps the widget modules out of the
// lifecycle and lets a test drive the engine with three photos and no network.
//
// The source the config asks for is not always the one on the glass, and one
// path, acquire(), decides what is. Nothing is put up until a picture for it
// has decoded off screen. A photo album or curated folder that rejects, comes
// back empty, or whose pictures will not load is passed over for Art, and Art
// for the Big clock, which needs no network at all: the screen never goes
// blank, as the docs promise. While a fallback stands in, the same path asks
// after the sources above it every few minutes and swaps one back in only
// with a picture in hand. shownSource() is the one answer to "what is on the
// glass", for anything outside that has to agree with it (the strip's time
// beside a clock face).

import { CURATED_SOURCES, TRAIN_SOURCES, imageFit } from './config.js';
import { ambientSource } from './modes.js';
import { nextCabin, lastCabin, rememberCabin } from './train/cabins.js';
import { createSlideshow, swipeFadeThrough, cancelSwipeFade, loadImageWithin } from './imageshow.js';
import { startClockFace, CLOCK_SOURCES } from './clockfaces.js';
import { attachGesture } from './gesture.js';
import { registerSurface, whileShown } from './surfaces.js';
import { backdropDayIndex, localDayNumber } from './curated.js';

const $ = (sel) => document.querySelector(sel);

// Ambient signs the surfaces register too, and it is the one that needed an
// argument. isAmbient() below stays exactly as it is: the MODE is policy, and
// it answers a different question, "should this widget be doing work at all".
// The register answers a question about the screen, and ambient covers the
// screen as completely as any tap-opened view. Leaving it out would mean
// writing "is anything full screen, other than the screensaver" wherever the
// plain question was wanted, which is precisely how the old three-id allow-list
// came to be wrong. Nothing about tap handling changes by signing: setMode
// hides #grid outright, so there are no card taps to guard while ambient is up,
// and a tap that somehow leaked through should not open a card behind the
// screensaver anyway. #ambient ships hidden in index.html and setMode is the
// one writer, so `hidden` is the same live signal the overlays give.
// No `close`: ambient is the display mode, not a view someone opened, so Escape
// leaves it alone exactly as it leaves the dashboard alone.
registerSurface('ambient', '#ambient', whileShown);

let ambient = false; // the published mode: what isAmbient() answers
let source = null; // the ambient source the config asks for
// The source actually on the glass: `source`, or the fallback standing in for
// it (fallbackFor below), or null while nothing is (the dashboard is up, or
// the first picture is still on its way).
let showing = null;
let slideshow = null;
let clockface = null; // minute-tick clock screensaver engine (clockfaces.js)
let train = null; // the live train window (train/engine.js), when that is the source
let cabinAim = null; // the cabin a swipe is on its way to
let cabinTurn = 0; // counts the swipes: only the newest may change the seat
const CABIN_MS = 3000; // how long a swipe waits, in the dark, for a cabin to arrive
let cfgNow = null; // the config the last enter() ran with, for a restart between minute calls
let clockSrc = null; // which face `clockface` paints, so a different one replaces it
// Slideshow lifecycle generation, bumped whenever the board leaves ambient or
// the ambient source changes. Every await below captures it first; a
// resolution whose generation is stale must not build an engine behind the
// dashboard or install a source the board has since moved off.
let slideshowGen = 0;
// The generation whose acquire() is in flight, or null. Keyed to the
// generation rather than a plain flag, so an obsolete request still out for a
// source the board has left neither blocks the new source from starting nor,
// when it finally settles, clears the new one's guard.
let acquiring = null;
let retriedAt = 0; // when acquire() last asked, so a fallback asks again RETRY_MS on
// Sources whose picture links expire after a few hours. iCloud and Google Drive
// albums hand out signed links, and so do the curated folders: Landscapes (like
// the clock backdrop) is a Drive folder read through the worker's /gdrive/album
// route, whose `url` is Drive's thumbnailLink. Only Art, a manifest of museum
// URLs that ships with the site, is stable. The expiring ones have their
// manifest renewed while a screensaver runs for hours.
const expires = (src) => src === 'photos' || src === 'gdrivephotos' || Boolean(CURATED_SOURCES[src]);
const MANIFEST_TTL_MS = 20 * 60 * 1000; // renew an expiring manifest about this often
// How often a running iCloud slideshow asks whether its list is still good:
// those links live twenty minutes from when the worker fetched them, which can
// be ten minutes before the board did. The ask is cheap: photos-manifest.js
// answers with the same list, off the network, until its links are near their
// end. The other expiring sources' links last hours and keep MANIFEST_TTL_MS.
const ASK_MS = 5 * 60 * 1000;
// How long anything that failed is left alone before it is asked again: the
// sources above a fallback, a manifest renewal, the backdrop folder and its
// picture. A board recovers within minutes of the album coming back, and an
// outage that lasts all night costs a dozen requests an hour rather than one a
// minute.
const RETRY_MS = 5 * 60 * 1000;
// How many distinct pictures a source gets to prove it works, each time it is
// asked. One dead file (often the newest, at the head of the folder) must not
// keep a good album off the screen, and the start is random, so the next ask
// tries different ones; three keeps a dead source from costing more than three
// image requests per ask.
const PROBE_TRIES = 3;
// The longest the screen stays dark on entering ambient: if no source has a
// decoded picture by then, the Big clock goes up and the search goes on
// behind it. Ten seconds is a slow album answering and decoding on a weak
// board, without leaving the glass black for long when nothing will.
const FIRST_PICTURE_DEADLINE_MS = 10 * 1000;
let manifestNow = []; // the manifest the running slideshow is on
let manifestAt = 0; // when the running slideshow's manifest was last resolved
let manifestRefreshing = false; // guards the await gap in refreshManifest
let renewHeldUntil = 0; // after a renewal failed, none goes out (forced or not) before this
let backdropList = []; // full curated backdrop set, for swipe-to-next
let backdropPainted = false; // a backdrop picture is on the glass
let backdropIndex = 0; // which backdrop is on the glass (starts at the daily pick)
let backdropAim = 0; // where the newest swipe is headed; backdropIndex once it lands
let backdropDay = 0; // local day the painted picture was picked for (rollover detection)
let backdropAt = 0; // when backdropList was fetched, for its renewal
let backdropAskedAt = 0; // when the folder was last asked, so a failure waits RETRY_MS
let backdropRenewal = null; // the folder request in flight, shared by whoever asks meanwhile
let backdropNav = 0; // bumped per swipe, day turn and teardown: only the newest may paint
let backdropTurning = null; // the backdropNav of the day turn in flight, if any
let backdropHeldUntil = 0; // after a day picture failed to load, no new try before this
let backdropMisses = 0; // day pictures in a row that failed, to try another next time

let photosFor = async () => [];
let backdropsFor = async () => [];
let shownChanged = () => {};
let swipeHost = null; // the element the swipe is wired to, so it is wired once

// `photos(src, { force })` answers with the slideshow manifest for an ambient
// source and `backdrops({ force })` with the clock-backdrop set, both for the
// config the boot script is holding (which owns it, and replaces it wholesale
// on every save). `force` says a picture from the list in use would not load,
// so a copy the boot script or the browser holds as still fresh must be
// fetched again regardless.
// Either may reject, and a rejection is treated as "nothing to show" rather
// than as a broken screensaver. `onShownChange()` is told whenever the source
// on the glass changes, which can happen between the minute calls (a fallback
// taking the screen or handing it back), so whatever depends on shownSource()
// can redraw at once.
//
// This also wires the swipe, so it needs the ambient DOM to exist: main.js
// calls it as top-level setup, where the two hand-rolled swipe handlers used to
// sit.
export function initScreensaver({ photos, backdrops, onShownChange } = {}) {
  if (photos) photosFor = photos;
  if (backdrops) backdropsFor = backdrops;
  if (onShownChange) shownChanged = onShownChange;
  // Swipe ahead of schedule, wired once on the ambient container. The photo
  // slideshow and the clock backdrop used to keep one verbatim-twin handler
  // each; #slideshow lives INSIDE #ambient, so the container's handler already
  // saw every swipe over both, and the backdrop copy was inert during a
  // slideshow anyway (its no-op guard). One handler, one router (step).
  const host = $('#ambient');
  if (host && host !== swipeHost) {
    swipeHost = host;
    attachGesture(host, { onNext: () => step(1), onPrev: () => step(-1), onTap: (e) => train?.tap?.(e.target) });
  }
}

// Is the board in ambient mode? The question renderStrip and the video widget
// ask before doing work that only makes sense behind (or in front of) the
// screensaver.
export function isAmbient() {
  return ambient;
}

// The source actually on the glass: the configured one, or the fallback
// standing in for it, or null while nothing is. The strip asks it to decide
// whether a clock face already shows the time, and a Big clock standing in
// for a dead album is a clock face.
export function shownSource() {
  return showing;
}

// What stands in for a slideshow source that cannot show anything: an album or
// a curated folder falls back to Art, and Art to the Big clock.
const fallbackFor = (src) => (src === 'art' ? 'clock' : 'art');

// The mode main.js decided, applied to the screen.
//
// Idempotent on purpose, because it is called more than once for the same
// answer: once directly at boot, once more from the scheduler's immediate first
// tick, and on every minute after that (a schedule window opens or closes on a
// minute boundary, and the ambient half has upkeep of its own to do on that
// same cadence: the daily backdrop pick rolls over at local midnight, an
// expiring manifest is renewed, and the sources above a fallback are asked
// again). Every step below is therefore either a no-op when nothing changed or
// guarded against running twice.
export function setMode(mode, cfg) {
  const prevSource = source;
  source = ambientSource(cfg);
  ambient = mode === 'ambient' && source !== null;
  // A source swap voids everything built or still starting for the old one;
  // the new source starts from a dark screen, exactly as on entering ambient.
  // The leave() below covers dropping out of ambient entirely.
  if (source !== prevSource) {
    slideshowGen++;
    clearScreen();
  }
  document.body.classList.toggle('mode-ambient', ambient);
  // Clock faces reserve extra bottom space when the info strip is showing, so a
  // wrapped (two-row) world-clock grid centers above the strip instead of
  // colliding with it.
  document.body.classList.toggle('has-strip', ambient && cfg.screensaver?.strip !== false);
  $('#ambient').hidden = !ambient;
  $('#grid').hidden = ambient;
  if (ambient) enter(cfg);
  else leave();
}

function enter(cfg) {
  cfgNow = cfg;
  $('#strip').hidden = cfg.screensaver?.strip === false;
  // A clock face was asked for: it needs no network and goes straight up.
  if (CLOCK_SOURCES.has(source)) { showClock(source, cfg); return; }
  // A slideshow is up: the minute is the cadence its manifest renews on, so a
  // screensaver up for hours keeps live URLs until the nightly reload.
  if (slideshow) refreshManifest();
  train?.setLight?.(cfg.screensaver?.light);
  train?.setSway?.(cfg.screensaver?.sway !== false);
  acquire(cfg);
}

// Everything the ambient screen was running, stopped. The clock face's minute
// timer would otherwise keep repainting a hidden element until the nightly
// reload, and the generation bump abandons any manifest or folder fetch still
// in flight so it cannot paint over the dashboard when it lands.
function leave() {
  slideshowGen++;
  clearScreen();
}

// Nothing on the glass: no engine, no face, no backdrop. The slideshow's
// layers go too, so the next ambient stretch does not open on a picture from
// hours ago while it finds its first, and the bitmap they hold is let go.
function clearScreen() {
  document.removeEventListener('visibilitychange', startWhenVisible);
  dropSlideshow();
  dropTrain();
  stopClock();
  applyBackdrop(false);
  showing = null;
  retriedAt = 0;
}

function dropSlideshow() {
  if (slideshow) { slideshow.stop(); slideshow = null; }
  $('#slideshow').replaceChildren();
}

function dropTrain() {
  if (train) { cancelSwipeFade(train.el); train.stop(); train = null; }
  cabinAim = null;
}

function stopClock() {
  if (clockface) { clockface.stop(); clockface = null; clockSrc = null; }
}

// The one record of what is on the glass. A fallback taking the screen is
// logged, so an album that keeps failing shows up in a board's console.
function setShowing(src) {
  if (showing === src) return;
  if (src !== source) console.error(`[signage] screensaver source "${source}" unavailable, showing "${src}"`);
  showing = src;
  shownChanged();
}

// A clock face on the glass: the one asked for, or the Big clock standing in
// for a source that cannot show anything.
function showClock(face, cfg) {
  dropSlideshow();
  dropTrain();
  // Only one face, ever: a different face (the configured one replacing the
  // fallback's Big clock) replaces the running one rather than leaving it
  // painting its own.
  if (clockface && clockSrc !== face) stopClock();
  if (!clockface) { clockface = startClockFace($('#clockface'), face, cfg); clockSrc = face; }
  $('#slideshow').hidden = true;
  $('#clockface').hidden = false;
  // A Big clock standing in for a failed source goes up plain. The backdrop
  // folder comes through the same worker route that may be what failed, and
  // the toggle belongs to the clock faces someone actually picked.
  applyBackdrop(face === source && cfg.screensaver?.backdrop === true);
  setShowing(face);
}

// A slideshow on the glass, opening on a picture already decoded (`found`, from
// probe), so the swap never waits in the dark behind a new engine. Replacing a
// running slideshow in place, the new engine takes over its layers and
// dissolves from the old picture; from a clock, the face goes in the same task
// the picture goes up.
function showSlideshow(src, found, cfg) {
  dropTrain();
  const inPlace = Boolean(slideshow);
  if (slideshow) { slideshow.stop(); slideshow = null; }
  // Each ambient source owns its interval: the chosen photo widget's every for
  // its slideshow, the curated source's user rotation (its own default), art's
  // every for art (art's setting used to leak into photos). An Art fallback
  // runs on Art's own.
  const everyMin = (src === 'photos' ? cfg.photos?.every
    : src === 'gdrivephotos' ? cfg.gdrivephotos?.every
    : CURATED_SOURCES[src] ? (cfg[src]?.every ?? CURATED_SOURCES[src].every)
    : cfg.art?.every) ?? 30;
  // Curated photo sources (Landscapes) fill the screen; art/personal photos
  // letterbox to never crop the canvas. Same rule the tapped-open viewer asks.
  const fit = imageFit(src);
  slideshow = createSlideshow(found.manifest, $('#slideshow'), {
    intervalMs: everyMin * 60 * 1000, fit,
    first: { item: found.item, img: found.img },
    adopt: inPlace,
    // A dead photo (expired signed link) renews the whole manifest at once,
    // rather than waiting out the 20-minute cadence with more dead links.
    onImageError: () => refreshManifest({ force: true }),
  });
  // Shown before it starts: the first picture goes up inside start(), and its
  // caption is placed by measuring the stage, which has no size while hidden.
  $('#slideshow').hidden = false;
  slideshow.start();
  stopClock();
  applyBackdrop(false); // photo slideshows own the full screen themselves
  $('#clockface').hidden = true;
  manifestNow = found.manifest;
  manifestAt = Date.now();
  renewHeldUntil = 0;
  setShowing(src);
}

// The train window for `src`, drawn and ready, or null when this board cannot
// show it (the engine remembers a board that never will, so asking again every
// few minutes costs nothing). Its module and pictures load only when chosen.
//
// A view that has to stop by itself hands the screen back through onFail: the
// glass is empty at that moment, so the search runs again from the top at once.
async function startTrain(src, cfg, stale) {
  try {
    const { createTrain } = await import('./train/engine.js');
    if (stale()) return null;
    let view = null;
    view = await createTrain($('#ambient'), {
      route: TRAIN_SOURCES[src].route, before: $('#strip'), gear: $('#gear'), loc: cfg.loc, light: cfg.screensaver?.light, snow: cfg.screensaver?.snow, sway: cfg.screensaver?.sway !== false, stale,
      cabin: nextCabin(lastCabin()), touch: true, // a different cabin each time it starts
      onFail: () => {
        if (!view || train !== view) return;
        train = null;
        cabinAim = null;
        showing = null;
        retriedAt = 0;
        if (ambient) acquire(cfgNow);
      },
    });
    if (view && stale()) { view.stop(); return null; }
    return view;
  } catch (err) {
    console.error('[signage] train window unavailable', err);
    return null;
  }
}

function showTrain(src, view) {
  dropSlideshow();
  stopClock();
  applyBackdrop(false);
  $('#slideshow').hidden = true;
  $('#clockface').hidden = true;
  train = view;
  rememberCabin(view.cabin);
  setShowing(src);
}

// RoomOS can open signage while the display is asleep. Image decoding may
// wait for the display, so start the train's picture deadlines on wake.
function startWhenVisible() {
  if (document.hidden) return;
  document.removeEventListener('visibilitychange', startWhenVisible);
  if (ambient && TRAIN_SOURCES[source]) acquire(cfgNow);
}
function waitForDisplay() {
  retriedAt = 0; // a timeout in the dark should not cost five minutes on wake
  document.addEventListener('visibilitychange', startWhenVisible);
}

// The one path that puts a slideshow on the glass, whether on entering ambient
// or taking the screen back from a fallback. It walks the chain from the
// preferred source down to (not including) the one showing now: with nothing
// up that is the album and then Art; with the Big clock up, the same; with Art
// up, only the sources above Art. Each source must answer with a manifest AND
// decode a picture off screen (probe) before anything changes, and the first
// that does takes the screen with that picture. If none does and nothing is
// up, the Big clock goes up; with a fallback already up, it simply stays.
//
// On entering, the glass is dark while this runs, as it always was until the
// first picture decoded, but never for longer than FIRST_PICTURE_DEADLINE_MS:
// past that the clock goes up and the search carries on behind it. That keeps
// one dark wait in all, however many sources and pictures fail, and no clock
// flashing up for the second it takes Art to answer when the album is down.
// With a fallback up, this runs once per RETRY_MS, from setMode's minute
// re-entry, so it has no timer of its own beyond that deadline.
async function acquire(cfg) {
  if (acquiring === slideshowGen) return;
  if (showing !== null && (showing === source || Date.now() - retriedAt < RETRY_MS)) return;
  if (TRAIN_SOURCES[source] && document.hidden) return waitForDisplay();
  const gen = slideshowGen;
  acquiring = gen;
  retriedAt = Date.now();
  const from = showing;
  const stale = () => !ambient || gen !== slideshowGen;
  const deadline = from === null
    ? setTimeout(() => { if (!stale() && showing === null) showClock('clock', cfg); }, FIRST_PICTURE_DEADLINE_MS)
    : null;
  try {
    for (let src = source; src !== from && !CLOCK_SOURCES.has(src); src = fallbackFor(src)) {
      if (TRAIN_SOURCES[src]) {
        const view = await startTrain(src, cfg, stale);
        if (stale()) { view?.stop(); return; }
        if (view) { showTrain(src, view); return; }
        if (document.hidden) return waitForDisplay();
        continue;
      }
      const found = await probe(src, stale);
      if (stale()) return;
      if (found) { showSlideshow(src, found, cfg); return; }
    }
    if (showing === null) showClock('clock', cfg);
  } finally {
    clearTimeout(deadline);
    if (acquiring === gen) acquiring = null;
  }
}

// Does `src` work right now? Its manifest, and then up to PROBE_TRIES distinct
// pictures from a random start, each decoded off screen within the ambient
// load deadline. Answers { manifest, item, img } for the first that decoded,
// or null.
async function probe(src, stale) {
  let manifest = null;
  try {
    manifest = await photosFor(src);
  } catch (err) { console.error('[signage] slideshow unavailable', err); }
  if (stale() || !manifest?.length) return null;
  const tries = Math.min(PROBE_TRIES, manifest.length);
  const start = Math.floor(Math.random() * manifest.length);
  for (let k = 0; k < tries; k++) {
    const item = manifest[(start + k) % manifest.length];
    const img = new Image();
    if (await loadImageWithin(img, item.img)) return { manifest, item, img };
    if (stale()) return null;
  }
  return null;
}

// Did a renewal bring the links we already had? During an outage the worker
// answers with its last good copy, up to a day old, so a full list is no proof
// of fresh links. The same ones back, when a dead picture is why we asked, count
// as a renewal that failed.
const sameLinks = (a, b) => a.length === b.length && a.every((p, i) => p.img === b[i].img);

// Renew the running slideshow's manifest with fresh links. Expiring sources
// only (Art's links do not expire); bounded to MANIFEST_TTL_MS (ASK_MS for
// iCloud) unless an image
// failure forces it. A renewal that fails, comes back empty or answers
// a dead picture with the same links changes nothing on the glass, and holds every renewal, forced ones included, for RETRY_MS:
// past the TTL the minute re-entry would otherwise ask once a minute through
// an outage. The first forced one after a good renewal still goes at once.
// The same lifecycle-generation and source rechecks as acquire guard the
// await gap, so a refresh that lands after the board left ambient or
// switched sources is dropped.
async function refreshManifest({ force = false } = {}) {
  if (!slideshow || !expires(showing) || manifestRefreshing) return;
  const now = Date.now();
  if (now < renewHeldUntil) return;
  if (!force && now - manifestAt < (showing === 'photos' ? ASK_MS : MANIFEST_TTL_MS)) return;
  manifestRefreshing = true;
  const engine = slideshow;
  const src = showing;
  const bornGen = slideshowGen;
  let next = null;
  try {
    next = await photosFor(src, { force });
  } catch (err) { console.error('[signage] manifest refresh failed', err); }
  finally { manifestRefreshing = false; }
  if (slideshow !== engine || showing !== src || slideshowGen !== bornGen) return;
  const same = Boolean(next?.length) && sameLinks(next, manifestNow);
  if (next?.length && !(force && same)) {
    if (!same) slideshow.updateManifest(next);
    manifestNow = next;
    manifestAt = Date.now();
  } else {
    renewHeldUntil = Date.now() + RETRY_MS;
  }
}

// CSS url() escaping for externally-sourced image URLs: quotes and backslashes
// would otherwise terminate the url string (style-injection surface).
const cssUrl = (u) => `url("${String(u).replaceAll('\\', '%5C').replaceAll('"', '%22')}")`;

// Paints a backdrop image into #backdrop. Takes the URL that was decoded
// rather than reading the list, because a renewal may have replaced the list's
// links since.
function paintBackdrop(url) {
  const el = $('#backdrop');
  el.style.backgroundImage = cssUrl(url);
  el.hidden = false;
}

// The backdrop folder comes through the worker's /gdrive/album route too, so
// its links are Drive thumbnailLinks that die within hours, and a scheduled
// board sits on one clock face all night. The list is fetched when there is
// none, and renewed once older than MANIFEST_TTL_MS, but only before a NEW
// picture is taken from it (the day's first, the midnight rollover, a swipe):
// the minute re-entry that keeps today's picture up asks nothing of the
// network. A failed request keeps the old list, whose other links may still
// load, and the folder is not asked again for RETRY_MS. Answers whether the
// list was replaced. A list that is held but dated 0 was declared old by a
// dead link (loadBackdrop), so that renewal is forced, as the slideshow's is.
function renewBackdrops() {
  if (backdropRenewal) return backdropRenewal;
  const now = Date.now();
  if (backdropList.length && now - backdropAt < MANIFEST_TTL_MS) return Promise.resolve(false);
  if (now - backdropAskedAt < RETRY_MS) return Promise.resolve(false);
  backdropAskedAt = now;
  const was = backdropList;
  const force = was.length > 0 && backdropAt === 0;
  const renewal = Promise.resolve()
    .then(() => backdropsFor({ force }))
    .then((list) => {
      if (backdropList !== was || !list?.length) return false; // torn down while fetching, or nothing
      if (sameLinks(list, was)) return false; // the worker's last good copy, or nothing new yet
      backdropList = list;
      backdropAt = Date.now();
      return true;
    })
    .catch((err) => { console.error('[signage] backdrop unavailable', err); return false; })
    .finally(() => { if (backdropRenewal === renewal) backdropRenewal = null; });
  backdropRenewal = renewal;
  return renewal;
}

// Decode the backdrop `pick(length, renewed)` chooses, off the glass, renewing
// the list first when it is due. Answers { index, url } with url '' when the
// picture will not load, and the caller then leaves the glass as it is: the
// backdrop never trades a picture it has for one that failed, and never puts
// up a first one that did not decode.
async function loadBackdrop(pick) {
  const renewed = await renewBackdrops();
  if (!backdropList.length) return { index: 0, url: '' };
  const index = pick(backdropList.length, renewed);
  const url = backdropList[index]?.img ?? '';
  if (url && (await loadImageWithin(new Image(), url))) return { index, url };
  backdropAt = 0; // a dead link says the list is old, whatever its age: renew before the next try
  return { index, url: '' };
}

// Swipe ahead of schedule: step to the next/prev backdrop. No-ops unless a clock
// backdrop is currently showing, so it's safe to wire to the whole ambient area.
// Preload before swapping (the slideshow's step() pattern) so the swipe never
// flashes the fallback background while the next image streams in. The aim
// moves at once, so two quick swipes step two pictures; the glass only follows
// a picture that loaded.
function stepBackdrop(dir) {
  if (backdropList.length < 2 || $('#backdrop').hidden) return;
  const len = backdropList.length;
  const aim = (backdropAim + dir + len) % len;
  backdropAim = aim;
  const nav = ++backdropNav;
  let landed = null;
  const ready = loadBackdrop((n) => aim % n).then((r) => { landed = r; });
  // Fade-to-dark, swap, fade back — the initial-load grammar on every device
  // (see swipeFadeThrough). The fade-out starts NOW as the acknowledgment;
  // the renewal (when due) and the decode ride the dark beat.
  swipeFadeThrough($('#backdrop'), ready, () => {
    if (nav !== backdropNav) return; // a later swipe, a day turn or a teardown owns it now
    // A dead link rises again on the picture it dimmed, and the aim comes back
    // to it, so the next swipe steps on from what is actually showing.
    if (!landed.url) { backdropAim = backdropIndex; return; }
    backdropIndex = backdropAim = landed.index;
    paintBackdrop(landed.url);
  });
}

// One picture forward or back, whichever surface is showing. A photo slideshow
// steps itself; over a clock face there is no slideshow at all (it is stopped
// and dropped when the face goes up), so the swipe belongs to the backdrop.
export function step(dir) {
  if (slideshow) { slideshow.step(dir); return; }
  if (train) { stepCabin(dir); return; }
  stepBackdrop(dir);
}

// The next cabin of the train, or the one before. The aim moves at once, so two
// quick swipes go two cabins along; one that will not load leaves us seated.
function stepCabin(dir) {
  const view = train, id = nextCabin(cabinAim ?? view.cabin, dir), turn = ++cabinTurn;
  cabinAim = id;
  let expired = false, timer;
  const late = new Promise((r) => { timer = setTimeout(() => { expired = true; r(null); }, CABIN_MS); });
  const ready = view.fetchCabin(id, () => expired).finally(() => clearTimeout(timer));
  swipeFadeThrough(view.el, Promise.race([ready, late]), (seat) => {
    if (train !== view || turn !== cabinTurn) return; // taken down, or swiped on from
    cabinAim = null;
    if (!seat) return;
    view.sit(seat);
    rememberCabin(id);
  });
}

// Shows/hides the daily photo behind a clock face. body's .ss-backdrop class
// drives the clock's legibility treatment (text-shadow + dial discs), so it is
// on only while a picture is. Opens on the day's deterministic pick, and keeps
// the full set for swipe-to-next.
function applyBackdrop(on) {
  const el = $('#backdrop');
  if (!on) {
    cancelSwipeFade(el); // a swipe still dimming it will never finish now
    el.hidden = true; el.style.backgroundImage = ''; document.body.classList.remove('ss-backdrop');
    backdropList = [];
    backdropPainted = false;
    backdropAt = 0;
    backdropAskedAt = 0;
    backdropHeldUntil = 0;
    backdropMisses = 0;
    backdropNav++; // a fetch, swipe or day turn still in flight must not paint now
    return;
  }
  if (backdropPainted) {
    // The picture already up is not repainted: after a renewal the list holds
    // a new link for it, and swapping that in would only reload what is showing.
    document.body.classList.add('ss-backdrop');
    el.hidden = false;
  }
  // Screensaver stretches span midnight (scheduled boards are ambient all
  // night), so the daily rotation must advance here, not only on a reload. A
  // new day also supersedes yesterday's manual swipe.
  const day = localDayNumber(new Date());
  if (backdropPainted && day === backdropDay) return;
  if (backdropTurning !== null && backdropTurning === backdropNav) return; // one turn at a time
  if (Date.now() < backdropHeldUntil) return;
  turnBackdrop(day);
}

// Put the day's picture up, once it has decoded. Until it does, whatever is
// there stays: yesterday's picture across midnight, or the plain clock for the
// first. A failure is tried again RETRY_MS later, from a renewed list when one
// is due (the day's own pick again, under its fresh link) and otherwise with
// the next picture along, so one dead file cannot keep the clock bare all day.
async function turnBackdrop(day) {
  const nav = ++backdropNav;
  backdropTurning = nav;
  try {
    const { index, url } = await loadBackdrop((n, renewed) =>
      (backdropDayIndex(new Date(), n) + (renewed ? 0 : backdropMisses)) % n);
    if (nav !== backdropNav) return;
    if (!url) {
      backdropMisses++;
      backdropHeldUntil = Date.now() + RETRY_MS;
      return;
    }
    backdropMisses = 0;
    backdropDay = day;
    backdropIndex = backdropAim = index;
    backdropPainted = true;
    document.body.classList.add('ss-backdrop');
    paintBackdrop(url);
  } finally {
    if (backdropTurning === nav) backdropTurning = null;
  }
}
