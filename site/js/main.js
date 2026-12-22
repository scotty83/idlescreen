// Boot and runtime orchestration for the signage dashboard.

import { normalizeConfig, decodeConfig, CURATED_SOURCES } from './config.js';
import { loadConfig, saveConfig, widgetFingerprint, takePendingEdit, applyConfig, isDemoSession } from './store.js';
import { fetchJSON, fetchText } from './net.js';
import { fitViewport, narrowViewportToGlass } from './util.js';
import { cardFor, setCardConfigSource } from './card.js';
import { cardRunner, drawCard, restoreCard, nameSetting, fetchFailed, fetchSettled, lastPayload, lastPayloadAt, repaintCard, tickCards, settingOf } from './cardrun.js';
import { blockZoomGestures } from './zoomguard.js';
import { schedule, dailyRefresh, backedOffWaker, randomWithin, FLEET_SPREAD_MS } from './scheduler.js';
import { resolveMode } from './modes.js';
import { chooseBootConfig, fragmentConfig } from './boot.js';
import { stripData, stripHtml, onStripStaleChange } from './ambient.js';
import { stripCaches } from './stripcaches.js';
import { ambientWork, createResume } from './runplan.js';
import { initScreensaver, setMode, isAmbient, shownSource } from './screensaver.js';
import { startBeacon } from './fleet.js';
import { initTextViewer } from './textviewer.js';
import { initExpand } from './expand.js';
import { initKeyboard, followFocus } from './keyboard.js';
import { CLOCK_SOURCES } from './clockfaces.js';
import { icon } from './icons.js';
import { ensureOceanProbe } from './surf-gate.js';
import { trackTittle } from './tittle-probe.js';
import { createSelfReload, msUntilNightlyReload } from './selfreload.js';

import * as clock from './widgets/clock.js';
import * as weather from './widgets/weather.js';
import * as subway from './widgets/subway.js';
import * as lirr from './widgets/lirr.js';
import * as mnr from './widgets/mnr.js';
import * as bus from './widgets/bus.js';
import * as njt from './widgets/njt.js';
import * as amtrak from './widgets/amtrak.js';
import * as pathw from './widgets/path.js';
import * as ferry from './widgets/ferry.js';
import * as art from './widgets/art.js';
import * as history from './widgets/history.js';
import * as aqi from './widgets/aqi.js';
import * as surf from './widgets/surf.js';
import * as quote from './widgets/quote.js';
import * as wotd from './widgets/wotd.js';
import * as markets from './widgets/markets.js';
import * as marketsnews from './widgets/marketsnews.js';
import * as worldclock from './widgets/worldclock.js';
import * as sports from './widgets/sports.js';
import * as sportsnews from './widgets/sportsnews.js';
import * as f1 from './widgets/f1.js';
import * as golf from './widgets/golf.js';
import * as tennis from './widgets/tennis.js';
import * as iptv from './widgets/iptv.js';
import * as news from './widgets/news.js';
import * as substack from './widgets/substack.js';
import * as bsky from './widgets/bsky.js';
import * as photos from './widgets/photos.js';
import * as gdrivephotos from './widgets/gdrivephotos.js';
import * as landscapes from './widgets/landscapes.js';
import * as services from './widgets/services.js';
import * as apod from './widgets/apod.js';
import * as chart from './widgets/chart.js';
import * as citibike from './widgets/citibike.js';
import * as tfl from './widgets/tfl.js';
import { resolvePhotosManifest, bypassHttpCache } from './photos-manifest.js';
import { fetchCuratedManifest, fetchBackdropList } from './curated.js';

// Every widget module the board can run, and the id lookup the layout walks to
// find one. This used to be registry.js: a module-level Map, a register loop, a
// getter, plus an activeWidgets() and a clearRegistry() that no production code
// ever called. The Map is one line here and nothing outside this file wanted
// it: a widget is reached through the layout, never by asking a registry. That
// this list names exactly the catalogue's ids is pinned by test/shell.test.js.
const MODULES = [weather, subway, lirr, mnr, njt, amtrak, pathw, ferry, bus, art, history, aqi, surf, quote, wotd, markets, marketsnews, worldclock, sports, sportsnews, news, substack, bsky, photos, gdrivephotos, landscapes, services, apod, chart, citibike, tfl, f1, golf, tennis, iptv];
const BY_ID = new Map(MODULES.map((m) => [m.meta.id, m]));
const getWidget = (id) => BY_ID.get(id) ?? null;

const net = { fetchJSON, fetchText };
const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);
// Asked of store.js rather than re-derived here: it is the same question the
// save path asks before it refuses to persist, and two spellings of "is this a
// demo?" is exactly how the save path came to have one answer and Settings the
// other.
const DEMO = isDemoSession();

// The demo fixtures are a 33 KB module (the 3rd-largest thing in the boot
// graph) that only ?demo=1 ever reads. A static import shipped and parsed them
// on every production board, so they load on demand instead — once per session,
// awaited before any demo path renders, after which `fixtures` reads
// synchronously. No top-level await: boot semantics are unchanged.
let fixtures = null;
let fixturesPromise = null;
const loadFixtures = () =>
  (fixturesPromise ??= import('../demo/fixtures.js').then((m) => (fixtures = m)));

// Bring the page into agreement with the glass on smaller RoomOS panels (Cisco
// Room Navigator): first the layout viewport, so the full-bleed overlays are the
// screen, then the 1920x1080 layout itself, scaled down to fit inside it. Both
// no-ops on the Board Pro. See util.js for why each one exists.
const refit = () => { narrowViewportToGlass(); fitViewport(); };
refit();
window.addEventListener('resize', refit);
// The visual viewport can change WITHOUT a window resize, and that is the whole
// failure being guarded here: an engine that picks its own page scale shrinks
// the glass while the layout viewport sits still, so `resize` never fires.
// Optional chaining because happy-dom and older engines may not carry the
// object at all.
window.visualViewport?.addEventListener('resize', refit);

// …and having sized the page for the device, refuse to let anyone resize it by
// hand. An accidental pinch on a board zoomed the dashboard to ~200% and the
// zoom survived the reload that Save does, so the board sat unusable until
// someone undid it by hand. The touch gesture is refused in main.css
// (`touch-action` on the root); this covers the pointer paths, which CSS has no
// say over. See zoomguard.js for the full account.
blockZoomGestures(window);

let cfg = null;
// card.js reads the config it needs (the stamp's 12/24-hour format, the section
// an unconfigured card taps into) through this getter rather than a copy, since
// every save REPLACES cfg with a fresh object.
setCardConfigSource(() => cfg);
// Liveness heartbeat for the watchdog: bumped on every clock tick, NOT on
// widget freshness. A board showing only stale data (upstream outage) or only
// daily-refresh widgets is still alive — the clock proves the page isn't
// wedged, so it must not trigger a reload loop.
let lastRender = Date.now();
const cancels = [];
// One record per running card (cardrun.js cardRunner), for the screensaver's
// return (resumer) and the network's (wakeBackedOff): what each card needs
// to repaint itself, whether it has to, and whether its schedule is backing off.
const runners = [];
// The hourly version check's schedule, the one non-card schedule the network's
// return also wakes. Null on demo boards and before the runtime starts.
let versionPoll = null;

// Answers whether the payload drew (cardrun.js drawCard): a renderer that
// throws is logged and contained, and a refresh treats that as its own outcome.
// `ctx` is the draw's { nowMs, stale }; drawCard fills in the current time
// when it names none, so only the demo board, frozen at its fixtures' instant,
// passes one.
function renderWidget(mod, vm, rect, ctx) {
  return drawCard(cardFor(mod, rect), mod, vm, cfg, ctx);
}

// Boot fetch herd: every card used to open its first connection in the same
// tick — ~20 requests across ~7 hosts at once on gen1's embedded stack, which
// queues them anyway and delays the cards at the back of the line. Each widget
// gets its own small slot instead. Cached content still paints immediately
// (below, before the schedule), and the last card's first fetch starts well
// inside 2 s, so the board is populated as fast as it ever was.
const BOOT_STAGGER_STEP_MS = 120;
const BOOT_STAGGER_MAX_MS = 1800;
// Those slots are the same on every board, so a burst the whole fleet starts at
// once (the network returning, a schedule window opening) waits a random moment
// of this board's own first (scheduler.js FLEET_SPREAD_MS). Boot needs none:
// the reloads that lead to one are already spread.
const boardOffset = () => randomWithin(FLEET_SPREAD_MS);

function startWidget(mod, rect, startDelayMs = 0) {
  const card = cardFor(mod, rect);
  // The fetch-input fingerprint for THIS config: the card only loads a cache
  // fetched for the setting it is on now (F09), and with none it waits for
  // its first fetch under a status body naming that setting. A widget whose
  // fetch reads no config (meta.cacheInputs: null) gets null, the id-only read.
  const fp = widgetFingerprint(mod, cfg);
  const runner = cardRunner({
    mod, card, fp, setting: () => settingOf(mod, cfg),
    draw: (vm, { stale = false } = {}) => renderWidget(mod, vm, undefined, { stale }),
  });
  // Painted from the cache unconditionally, even on a board that is about to
  // boot into the screensaver: applyMode has not run yet at this point, so the
  // grid is still up and this one draw is measured. It is the draw the
  // dashboard shows if nothing else happens before it returns.
  restoreCard(runner);
  nameSetting(runner, net);
  // The screen is asked twice per run: before the fetch, whether to fetch at
  // all, and after it, whether to draw. The second answer can differ from the
  // first: the dashboard may have come back while the fetch was out, and then
  // the fresh payload belongs on the card now.
  const work = () => ambientWork(mod.meta, { ambient: isAmbient(), strip: cfg.screensaver?.strip !== false });
  const cancel = schedule(async () => {
    if (isAmbient()) runner.withheld = true;
    // A skip is not a failure and must not read as one: it returns normally,
    // so the scheduler keeps its period with no backoff, and it reports no
    // health and leaves the card's freshness mark as it was.
    if (work() === 'skip') return;
    let vm;
    try {
      // The third argument is the last good payload the card has, for a widget
      // whose fetch may have to keep part of it (weather.js's warnings), and how
      // old it is.
      vm = await mod.fetchData(cfg, net, { last: lastPayload(runner), lastAt: lastPayloadAt(runner) });
    } catch (err) {
      fetchFailed(runner);
      throw err; // let the scheduler back off
    }
    // Returns normally whatever the draw did: a payload that will not render
    // is cardrun.js's to record, and the scheduler's backoff is for a fetch
    // that failed, which this one did not.
    fetchSettled(runner, vm, work());
    // Daily widgets refresh at the next local midnight (calendar), not a
    // jittered 24h from the last fetch, so their content turns over with the
    // date (F08). Everything else keeps the fixed-period, fractionally jittered
    // cadence.
  }, mod.meta.daily ? dailyRefresh() : mod.meta.refreshMs, { startDelayMs, jitter: mod.meta.daily ? 0 : 0.15 });
  runner.runSoon = cancel.runSoon;
  runner.backedOff = cancel.backedOff;
  runners.push(runner);
  cancels.push(cancel);
}

// The screensaver has lifted and the grid is laid out again. Every card that
// sat it out is repainted now, measured, from the newest payload it has (what a
// fetch-only run held, else its saved cache), and the ones whose data is no
// longer current fetch again in boot's staggered slots, after this board's own
// offset or at a touch, whichever comes first (runplan.js createResume). Called
// from applyMode on the ambient -> dashboard edge, which is every way the
// dashboard comes back: setMode's only caller is applyMode, and the schedule
// window, the ?mode= override and a saved Display change (which reloads) all
// arrive through it. Demo boards start no runners, so this is a no-op there.
const resumer = createResume({
  repaint: repaintCard, stepMs: BOOT_STAGGER_STEP_MS, maxMs: BOOT_STAGGER_MAX_MS, offset: boardOffset,
});
cancels.push(resumer.cancel);

function renderStrip() {
  // The strip only shows in ambient mode; skip the cache reads + DOM rebuild
  // on the 30 s schedule while the dashboard grid is up.
  if (!DEMO && !isAmbient()) return;
  if (cfg?.screensaver?.strip === false) return; // Screensaver page turned the band off
  // Same fingerprint gate as startWidget: a cache from the old location or
  // station must not feed the strip after a change (F09). One reader for all
  // three strips (stripcaches.js).
  const caches = stripCaches(cfg);
  const data = DEMO && fixtures
    ? stripData(
        {
          weather: fixtures.DEMO_VMS.weather,
          lirr: fixtures.DEMO_VMS.lirr,
          mnr: fixtures.DEMO_VMS.mnr,
          njt: fixtures.DEMO_VMS.njt,
        },
        cfg,
        // The fixtures are frozen at DEMO_NOW_MS; stripData derives countdowns
        // from absolute times, so it needs the fixtures' own "now" or every demo
        // departure reads as long past and the strip goes quiet.
        { nowSec: Math.floor(fixtures.DEMO_NOW_MS / 1000) },
      )
    : stripData(caches, cfg);
  // The clock-face screensavers already show the time large; drop it from the
  // strip so it isn't printed twice. Asked of what is on the glass, not of the
  // config: a Big clock standing in for a dead album is a clock face too.
  const showTime = !CLOCK_SOURCES.has(shownSource());
  $('#strip').innerHTML = stripHtml(data, new Date(), { showTime, clock24: cfg.clock24 });
}

// Which pictures the ambient slideshow shows for a given source. It stays in
// the boot script rather than moving into the engine because every branch of it
// is boot-script knowledge: the demo fixtures, the photo widgets' own album
// resolution, and the art manifest that ships with the site. `force` is the
// screensaver renewing a list whose pictures failed: the album is fetched
// whatever its age, and past the browser's HTTP cache, which would otherwise
// hand back the copy that failed (photos-manifest.js). Art's links do not
// expire, so the screensaver never forces it.
async function ambientPhotos(src, { force = false } = {}) {
  if (DEMO) return [(await loadFixtures()).DEMO_VMS.art];
  if (src === 'photos') return resolvePhotosManifest(cfg, net, photos, { force });
  if (src === 'gdrivephotos') return resolvePhotosManifest(cfg, net, gdrivephotos, { force });
  if (CURATED_SOURCES[src]) return fetchCuratedManifest(src, force ? bypassHttpCache(net) : net);
  return art.filterByCats(await fetchJSON('data/art-manifest.json'), cfg.art?.cats);
}

// The mode DECISION, which is all that is left here: the ?mode= override for
// the audit harness, otherwise modes.js policy against the clock. What the
// ambient screen then does is screensaver.js's, ladder and guards and all.
function applyMode() {
  const forced = params.get('mode');
  const mode = forced === 'ambient' || forced === 'dashboard' ? forced : resolveMode(cfg, new Date());
  const wasAmbient = isAmbient();
  setMode(mode, cfg);
  if (isAmbient()) renderStrip();
  else if (wasAmbient) resumer.resume(runners);
}

// The minute a countdown card was last redrawn on (tickMinute).
let tickedMinute = Math.floor(Date.now() / 60000);

// Once a minute, every card that counts down from its payload (meta.tick, the
// departure boards) is drawn again from the payload it last drew, so its
// minutes move and departed trains leave between fetches (cardrun.js
// tickCards, which also sits the screensaver out). It rides the clock's tick
// rather than a timer of its own; the clock ticks twice a minute, so the
// minute gate is what makes it once.
function tickMinute() {
  const minute = Math.floor(Date.now() / 60000);
  if (minute === tickedMinute) return;
  tickedMinute = minute;
  tickCards(runners, { ambient: isAmbient() });
}

function startClock() {
  const tick = () => {
    clock.render($('#topbar'), null, cfg);
    lastRender = Date.now(); // heartbeat: the clock ticking proves the page is alive
    tickMinute();
  };
  tick();
  cancels.push(schedule(tick, clock.meta.refreshMs, { jitter: 0 }));
}

function showWelcome() {
  const welcome = $('#welcome');
  welcome.hidden = false;
  $('#grid').hidden = true;
  welcome.innerHTML = `
    <div class="welcome__inner">
      <!-- The welcome screen is the board's ONE brand moment: the only surface
           in the shell a stranger meets before the product is anything, and the
           only one that shows the wordmark at display scale. So this lockup
           spends the accent on the word's own power tittle, and the little SVG
           mark that used to sit beside it is GONE from here (it still leads
           every other shell lockup, and the icon masters are untouched).
           The rule it obeys is the one info.css writes out in full: THE ACCENT
           APPEARS ONCE PER SURFACE. A lit mark and a lit tittle side by side
           are two saturated things reading as decoration; one reads as a
           signal. Where a mark shares the surface the mark carries the accent
           and the word stays plain, which is why the settings rail's lockup
           and the guide's nav and footer never take this modifier. Here nothing
           shares the surface, so the word takes it and the mark leaves rather
           than compete. -->
      <div class="welcome__brand" aria-hidden="true">
        <span class="imark imark--led welcome__word"><span class="imark__idle">idle</span><span class="imark__screen">screen</span></span>
      </div>
      <h1>Welcome to your office display</h1>
      <p>Set it up from your phone or desktop, or start with sensible defaults and fine-tune later.</p>
      <div class="qr welcome__qr"></div>
      <p class="welcome__hint">Scan to build a setup code on your phone, or visit <b>${location.host}/setup</b>.</p>
      <div class="welcome__actions">
        <button class="btn btn--primary" data-action="enter-code">I have a setup code</button>
        <button class="btn" data-action="quick-start">Quick start</button>
      </div>
    </div>`;
  // The tittle's placement is a property of the face the BOARD rendered, which
  // is CiscoSansTT where it is installed and something else everywhere else, so
  // it is measured here rather than assumed. Feature-detected end to end: a
  // panel that cannot answer keeps the stylesheet's static placement.
  trackTittle(welcome.querySelector('.welcome__brand'));
  // The board's URL isn't visible to the person standing in front of it, so a
  // /setup hint alone can't get them there — the QR carries the full address.
  // Best-effort: if the QR module fails to load, the text hint still names the host.
  import('./vendor/qrcode.js')
    .then(({ default: qrcode }) => {
      const qr = qrcode(0, 'M');
      qr.addData(`https://${location.host}/setup`);
      qr.make();
      welcome.querySelector('.welcome__qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 3 });
    })
    .catch(() => {});
  welcome.querySelector('[data-action="quick-start"]').addEventListener('click', async () => {
    const { QUICKSTART_CONFIG } = await import('./quickstart.js');
    cfg = normalizeConfig({ ...QUICKSTART_CONFIG, t: Math.floor(Date.now() / 1000) });
    // Best-effort: a storage-blocked kiosk must still start (config is held in
    // memory); a failed persist means it re-quick-starts next boot, not a stall.
    try { await saveConfig(cfg); } catch (e) { console.error('[boot] quick-start save failed', e); }
    welcome.hidden = true;
    $('#grid').hidden = false;
    startRuntime();
  });
  welcome.querySelector('[data-action="enter-code"]').addEventListener('click', async (e) => {
    const settings = await import('./settings/settings.js');
    settings.openSettings(cfg ?? normalizeConfig({}), { focus: 'code' });
    followFocus(e.currentTarget ?? welcome.querySelector('[data-action="enter-code"]')); // keyboard only, as on the gear
  });
}

function startSelfHealing() {
  // Both of the board's own reloads go through selfreload.js, which holds one
  // while someone is working in Settings or the editor and never reloads into
  // a dead network. Its cancel joins the others, so a teardown stops a pending
  // reload along with the schedules.
  const selfReload = createSelfReload();
  cancels.push(selfReload.cancel);

  // Reload nightly, at this board's own moment in the half hour after 4 AM, to
  // pick up deploys and clear any memory creep.
  const nightly = setTimeout(() => selfReload.request(), msUntilNightlyReload());
  cancels.push(() => clearTimeout(nightly));

  // Hourly version check → reload when the site is redeployed. Kept by name as
  // well, so the network's return can bring a failed check forward too. It
  // keeps polling while a reload is held; a repeat request is a no-op.
  let bootVersion = null;
  versionPoll = schedule(async () => {
    const v = await fetchJSON(`version.json?bust=${Date.now()}`);
    // Publish it rather than fetching version.json a third time: the colophon
    // of Settings' What's new pane states the running version, and this poll's
    // first run is a setTimeout(0), so it is populated within a tick of boot,
    // long before anyone reaches for the gear. Only the first answer: a later
    // one names the build the reload will bring, and that reload can be held.
    if (bootVersion === null) {
      bootVersion = v.version;
      if (window.__signage) window.__signage.version = v.version;
    } else if (v.version !== bootVersion) selfReload.request();
  }, 60 * 60 * 1000);
  cancels.push(versionPoll);

  // Watchdog: if nothing has rendered fresh data for 15 minutes while the
  // browser thinks it is online, reload the page.
  setInterval(() => {
    if (navigator.onLine !== false && Date.now() - lastRender > 15 * 60 * 1000) {
      location.reload();
    }
  }, 60 * 1000);
}

function startRuntime() {
  startClock();
  let slot = 0;
  for (const rect of cfg.layout) {
    const mod = getWidget(rect.id);
    if (mod) startWidget(mod, rect, Math.min(slot++ * BOOT_STAGGER_STEP_MS, BOOT_STAGGER_MAX_MS));
  }
  applyMode();
  cancels.push(schedule(applyMode, 60 * 1000, { jitter: 0 }));
  cancels.push(schedule(renderStrip, 30 * 1000, { jitter: 0 }));
  // A source flipping stale or fresh redraws the strip at once (renderStrip is
  // a no-op outside ambient mode), rather than at the next 30 s tick.
  cancels.push(onStripStaleChange(() => renderStrip()));
  if (!DEMO) {
    startSelfHealing();
    // The network is back: every card whose fetches were failing, and the
    // version check, fetch again in boot's staggered slots, after this board's
    // own offset or at a touch, instead of sitting out the rest of their
    // backoff, which after a Wi-Fi drop could be most of the ceiling
    // (scheduler.js). At most one such
    // wake a minute, so a connection flapping up and down cannot turn into a
    // request storm.
    const wakeBackedOff = backedOffWaker({ stepMs: BOOT_STAGGER_STEP_MS, maxMs: BOOT_STAGGER_MAX_MS, offset: boardOffset });
    window.addEventListener('online', () => wakeBackedOff([...runners, versionPoll]));
    cancels.push(wakeBackedOff.cancel);
    cancels.push(startBeacon(() => cfg));
    // Ocean gate: keep the Surf card's add-picker verdict current for THIS
    // board's location, so the edit tray and the Settings widget list (both
    // opened later, from here) can answer synchronously the moment they render.
    // A board that already has the card placed re-earns the verdict out of the
    // widget's own refresh and needs no separate probe.
    if (!cfg.widgets.includes('surf')) ensureOceanProbe(cfg.loc, net);
  }
  // Settings → Widgets hands off to edit mode. When it had changes to save it
  // took the Save path, which reloads, so the intent arrives through storage
  // rather than a call (store.js takePendingEdit). Clicking the FAB rather than
  // importing edit.js keeps ONE entry path: the handler below owns the live cfg
  // and the save/sync/reload that Done needs.
  if (takePendingEdit()) $('#edit').click();
}

async function boot() {
  $('#gear').innerHTML = icon('settings', 'icon--btn');
  $('#edit').innerHTML = icon('pencil', 'icon--btn');
  initTextViewer($('#grid'));
  // Whole-card tap opens a card's hidden items full screen (markets today).
  // Delegated on the grid, so it survives every widget re-render.
  initExpand($('#grid'));
  // Escape, and focus that follows a keyboard user into a view and back out.
  // Inert on a board: nothing in it acts until a real key is pressed.
  initKeyboard(document);
  const encodedCfg = fragmentConfig(location.hash);
  // Diagnostics surface: only what a person poking at a console (or the two
  // read-only lines in Settings) wants to see — how this board was configured
  // and what it is running. Working state stays out of it. The device bridge
  // and its vault status used to ride along here, which was already the wrong
  // shelf for something two save paths wrote through, and both are gone now
  // along with the back-channel itself.
  window.__signage = {
    fragment: { cfg: encodedCfg },
    source: null,
  };

  if (DEMO) {
    // Pull the fixtures in before anything below reads them: renderStrip and
    // applyMode both run synchronously off this branch.
    const { DEMO_VMS, DEMO_NOW_MS } = await loadFixtures();
    cfg = normalizeConfig({
      v: 3,
      name: 'User',
      mode: 'dashboard',
      layout: [
        { id: 'weather', x: 0, y: 0, w: 4, h: 4 },
        { id: 'subway', x: 4, y: 0, w: 4, h: 4 },
        { id: 'lirr', x: 8, y: 0, w: 4, h: 4 },
        { id: 'art', x: 0, y: 4, w: 2, h: 4 },
        { id: 'worldclock', x: 2, y: 4, w: 2, h: 4 },
        { id: 'history', x: 4, y: 4, w: 6, h: 2 },
        { id: 'quote', x: 4, y: 6, w: 6, h: 2 },
        { id: 'aqi', x: 10, y: 4, w: 2, h: 4 },
      ],
    });
    startClock();
    for (const rect of cfg.layout) {
      const mod = getWidget(rect.id);
      // Drawn at the fixtures' own instant, so a countdown reads from the
      // moment the fixtures were frozen rather than from the wall clock.
      if (mod) renderWidget(mod, DEMO_VMS[mod.meta.id], rect, { nowMs: DEMO_NOW_MS });
    }
    applyMode();
    return;
  }

  let fragmentCfg = null;
  if (encodedCfg) {
    try {
      fragmentCfg = await decodeConfig(encodedCfg);
    } catch {
      fragmentCfg = null;
    }
  }
  const stored = await loadConfig();
  const { cfg: chosen, source } = chooseBootConfig(fragmentCfg, stored);
  window.__signage.source = source;

  if (!chosen) {
    showWelcome();
    return;
  }
  cfg = chosen;
  // Repair wiped storage from a decodable #fragment — but best-effort: on a
  // storage-blocked board this MUST NOT reject boot() (which reload-loops it).
  // The config is already in memory; a persist failure just re-repairs next boot.
  if (source === 'fragment') {
    try { await saveConfig(cfg); } catch (e) { console.error('[boot] config repair-save failed', e); }
  }
  startRuntime();
}

// Hand the ambient engine the two content lookups it does not own, and let it
// wire its own swipe. Top-level setup, where the swipe handlers themselves used
// to be: the ambient nodes are in index.html, so they exist by now.
initScreensaver({
  photos: ambientPhotos,
  // A forced ask follows a backdrop link that would not load: past the HTTP
  // cache, like the slideshow's (ambientPhotos).
  backdrops: ({ force = false } = {}) => fetchBackdropList(force ? bypassHttpCache(net) : net),
  // A fallback takes the screen (or hands it back) between the minute ticks,
  // and the strip's time has to follow it there and then.
  onShownChange: () => renderStrip(),
});

$('#gear').addEventListener('click', async () => {
  const settings = await import('./settings/settings.js');
  settings.openSettings(cfg ?? normalizeConfig({}), {});
  followFocus($('#gear')); // a no-op unless a key, not a finger, pressed it
});

$('#edit').addEventListener('click', async () => {
  if (!cfg) return;
  const { openEditMode } = await import('./edit.js');
  openEditMode(cfg, {
    async onDone(layout) {
      // Stamp, persist, mirror, reload: all of it is store.js's applyConfig now,
      // and this handler's only remaining job is saying WHICH config to apply.
      cfg = await applyConfig({ ...cfg, layout });
    },
  });
  followFocus($('#edit')); // a no-op unless a key, not a finger, pressed it
});

// Signal to bootguard.js (a classic script loaded ahead of this module) that the
// page's code is alive: every import resolved and all synchronous top-level
// setup above ran. This MUST stay the last top-level statement before boot() —
// a broken/stale import or a throw during setup then leaves the flag unset and
// the guard recovers. An async boot() failure past this point is handled by the
// catch below, not by the guard.
//
// How long the module graph took to load and run, read by the hourly beacon
// (js/fleet.js) and constant for the page's life. It is written HERE, one
// statement early, because this is the point the boot it measures is over.
window.__bootMs = Math.round(performance.now());
window.__signageLoaded = true;

// A boot crash means no runtime and therefore no watchdog — reload is the
// only recovery path on an unattended board.
boot().catch((err) => {
  console.error('[signage] boot failed', err);
  setTimeout(() => location.reload(), 60 * 1000);
});
