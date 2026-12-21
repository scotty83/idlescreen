// Live Video: streams a user-supplied HLS (.m3u8) feed. RoomOS WebEngine is
// Chromium without native HLS, so playback rides hls.js (light build,
// vendored, loaded on demand only when a stream is configured) over MSE.
// Muted always — signage never makes sound, and muted is what allows
// autoplay. No stream is bundled or defaulted; the URL is the user's.

import { setupPrompt, escapeHtml } from '../util.js';
import { setCardNote } from '../card.js';
import { isAmbient } from '../screensaver.js';
import { registerSurface } from '../surfaces.js';
import { surfaceOwnsTap } from '../expand.js';

// whileAmbient: the runtime stops drawing cards behind the screensaver
// (runplan.js), but this card's render is the thing that tears the stream down
// there (see render below), so it keeps rendering on its minute cadence. Its
// fetch reads the config and touches no network.
export const meta = {
  id: 'iptv', title: 'Live Video', refreshMs: 60 * 1000, whileAmbient: 'render',
  // The stream is the input; its corner name is presentation.
  cacheInputs: (cfg) => ({ url: cfg?.iptv?.url ?? '' }),
  noun: 'the stream',
  settingLabel: (cfg) => cfg?.iptv?.label ?? '',
};

// The card's own video wrapper, wearing a class that makes it position:fixed
// inset:0 at z-index 47: higher than every other surface on the board. It is
// also the one that was invisible to the tap guards for its whole life, because
// their allow-list only knew the three overlays with ids. The class IS the
// signal; the element under it never goes anywhere.
//
// Closing it is a click on whatever the user would tap: the corner button in
// camera mode (the iframe swallows taps), the video wrap itself otherwise.
registerSurface('iptv full screen', '.iptv--full', undefined, {
  layer: 47,
  close: (wrap) => (wrap.querySelector('.iptv__expand') ?? wrap).click(),
});

// UniFi Protect "share livestream" pages (monitor.ui.com/<id>) embed cleanly
// (no frame-ancestors as of 2026-07); they play via UI's WebRTC relay, so
// they work with zero local infrastructure. Frame mode instead of hls.
export const isCameraShare = (u) => {
  try {
    return new URL(u).host === 'monitor.ui.com';
  } catch {
    return false;
  }
};

// HLS playlists go through hls.js; everything else (progressive .mp4/.webm,
// go2rtc's stream.mp4) plays directly in the <video> element.
export const isHlsUrl = (u) => /\.m3u8(?:[?#]|$)/i.test(u);

let hlsLoader = null;
function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  hlsLoader ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    const fail = (msg) => {
      clearTimeout(guard);
      hlsLoader = null; // allow a later render to retry the load
      reject(new Error(msg));
    };
    // A network black hole can fire neither onload nor onerror; without the
    // guard every future render would await a dead promise until 4 AM.
    const guard = setTimeout(() => fail('hls.js load timed out'), 20000);
    s.src = 'js/vendor/hls.light.min.js';
    s.onload = () => { clearTimeout(guard); resolve(window.Hls); };
    s.onerror = () => fail('hls.js failed to load');
    document.head.appendChild(s);
  });
  return hlsLoader;
}

// One live mount per card body. The runtime re-renders every refreshMs and on
// layout/settings changes; a stream must survive re-renders untouched (same
// URL → no-op) but be torn down when the card goes away or the URL changes.
const mounts = new Map(); // el -> { url, hls, video, wrap, retryTimer, gen, full }

const MUTED_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const SOUND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.4 5.6a9 9 0 0 1 0 12.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const EXPAND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const COLLAPSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M3 16h5v5M21 16h-5v5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Sound is a full-screen-only affair (Sean's call: muted by default even
// there, unmute via the glyph; the dashboard card never makes noise).
function enterFull(m) {
  m.full = true;
  // CSS-only, in place: .iptv--full is position:fixed inset:0 and no card
  // ancestor has a transform/filter/contain, so it fills the viewport without
  // reparenting. Moving the <video> node in the DOM aborts a progressive
  // stream's connection (the bug this replaces) — never reparent it.
  m.wrap.classList.add('iptv--full');
  const btn = document.createElement('button');
  btn.className = 'iptv__mute';
  btn.setAttribute('aria-label', 'Unmute');
  btn.innerHTML = MUTED_ICON;
  btn.addEventListener('click', (ev) => {
    // Stop the click from bubbling to the wrap's tap-to-toggle handler, which
    // would exit full screen (and re-mute) instead of just toggling sound.
    // The .closest('.iptv__mute') guard on the wrap isn't enough: a real tap
    // lands on the inner SVG, whose closest() lookup is unreliable on older
    // engines. stopPropagation + pointer-events:none on the glyph is robust.
    ev.stopPropagation();
    m.video.muted = !m.video.muted;
    btn.innerHTML = m.video.muted ? MUTED_ICON : SOUND_ICON;
    btn.setAttribute('aria-label', m.video.muted ? 'Unmute' : 'Mute');
  });
  m.wrap.appendChild(btn);
  m.muteBtn = btn;
}

function exitFull(m, _el) {
  m.full = false;
  m.muteBtn?.remove();
  m.muteBtn = null;
  m.video.muted = true; // never carry sound back to the dashboard
  m.wrap.classList.remove('iptv--full'); // in place, so nothing to reparent back
}

// Stop the player and let go of the stream. The generation moves first, so
// anything the old player still has to say (an hls.js error, the <video>'s own
// error event as it empties) is about a player that no longer counts, and
// cannot open a second error or a second retry. hls.js detaches the media
// itself; a progressive stream is a connection the <video> holds for as long as
// it has a src, which a detached element otherwise keeps until it is collected.
function releasePlayer(m) {
  m.gen++; // invalidates any in-flight async attach, and the old player's events
  try { m.hls?.destroy(); } catch { /* already torn down */ }
  m.hls = null;
  if (m.video) {
    m.video.removeAttribute('src');
    try { m.video.load(); } catch { /* nothing left to release */ }
  }
}

function destroyMount(el) {
  const m = mounts.get(el);
  if (!m) return;
  if (m.full) {
    // Video mode reparents back into the card; frame mode is CSS-only.
    if (m.video) exitFull(m, el);
    else { m.full = false; m.wrap.classList.remove('iptv--full'); }
  }
  clearTimeout(m.retryTimer);
  m.ro?.disconnect();
  releasePlayer(m);
  mounts.delete(el);
}

function sweep() {
  for (const el of [...mounts.keys()]) if (!el.isConnected) destroyMount(el);
}

// The player is torn down with the message, not left running behind it, and
// there is one retry at a time: an error while one is waiting replaces it.
function showError(el, m, msg) {
  releasePlayer(m);
  el.innerHTML = `<div class="empty">${msg}</div>`;
  // Live feeds drop and come back; signage should self-heal unattended.
  clearTimeout(m.retryTimer);
  m.retryTimer = setTimeout(() => {
    if (el.isConnected && mounts.get(el) === m) {
      destroyMount(el);
      mount(el, m.url);
    }
  }, 60 * 1000);
}

// Share-page mode: an iframe hosts UI's own player — but the page brings its
// whole Protect chrome (header, white padding). The iframe therefore renders
// at a FIXED internal viewport, which makes UniFi's layout deterministic, and
// a cover-scale transform maps just the player region onto the card. The
// constants are the one thing to retune if UI redesigns the share page
// (measured 2026-07 at 1280x720: 50px header, centered ~820x500 player well).
// Iframes reload when reparented (unlike media elements), so full screen
// toggles a fixed-position class in place; the corner button drives it
// because the iframe swallows taps. Sound is the embedded player's own.
const CAM_VIEW = { w: 1280, h: 720 };
const CAM_RECT = { x: 230, y: 131, w: 820, h: 461 }; // the 16:9 video within the well

function layoutFrame(m) {
  const { clientWidth: ww, clientHeight: wh } = m.wrap;
  if (!ww || !wh) return; // layout-less test env / not measured yet
  const s = Math.max(ww / CAM_RECT.w, wh / CAM_RECT.h); // cover: fill, crop edges
  const tx = ww / 2 - s * (CAM_RECT.x + CAM_RECT.w / 2);
  const ty = wh / 2 - s * (CAM_RECT.y + CAM_RECT.h / 2);
  m.iframe.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${s.toFixed(4)})`;
}

function mountFrame(el, url) {
  el.innerHTML = `<div class="iptv iptv--cam">
    <iframe class="iptv__frame" src="${escapeHtml(url)}" width="${CAM_VIEW.w}" height="${CAM_VIEW.h}" allow="autoplay; fullscreen" referrerpolicy="no-referrer" title="Live camera"></iframe>
    <button class="iptv__expand" aria-label="Full screen">${EXPAND_ICON}</button>
  </div>`;
  const wrap = el.querySelector('.iptv');
  const m = { url, hls: null, video: null, wrap, iframe: wrap.querySelector('iframe'), retryTimer: 0, gen: 0, full: false };
  mounts.set(el, m);
  layoutFrame(m);
  if (typeof ResizeObserver !== 'undefined') {
    // Re-crop on any wrap size change (card resize, full-screen toggle).
    m.ro = new ResizeObserver(() => layoutFrame(m));
    m.ro.observe(wrap);
  }
  const btn = el.querySelector('.iptv__expand');
  btn.addEventListener('click', () => {
    if (!m.full && surfaceOwnsTap()) return; // another view's dismissal, not a tap here
    m.full = !m.full;
    wrap.classList.toggle('iptv--full', m.full);
    btn.innerHTML = m.full ? COLLAPSE_ICON : EXPAND_ICON;
    btn.setAttribute('aria-label', m.full ? 'Exit full screen' : 'Full screen');
    layoutFrame(m);
  });
}

function mount(el, url) {
  if (isCameraShare(url)) {
    mountFrame(el, url);
    return;
  }
  el.innerHTML = '<div class="iptv"><video class="iptv__video" muted autoplay playsinline></video></div>';
  const video = el.querySelector('video');
  const wrap = el.querySelector('.iptv');
  // Belt and suspenders for autoplay policy: some Chromium builds only honor
  // the muted IDL property (not the parsed attribute) when deciding whether
  // a gesture-less play() is allowed.
  video.muted = true;
  video.autoplay = true;
  const m = { url, hls: null, video, wrap, retryTimer: 0, gen: 0, full: false };
  mounts.set(el, m);
  // Tap in for full screen (with the mute control), tap the video to leave.
  // Going in asks what every card tap asks (expand.js surfaceOwnsTap): the tap
  // that closed another full-screen view, retargeted onto this card once that
  // view was gone, is not a tap here. Coming out is never asked, since this
  // view is itself one of the surfaces that question sees.
  wrap.addEventListener('click', (ev) => {
    if (ev.target.closest('.iptv__mute')) return;
    if (m.full) exitFull(m, el);
    else if (!surfaceOwnsTap()) enterFull(m);
  });
  const gen = m.gen;

  // Progressive video (go2rtc's stream.mp4, a direct .mp4/.webm) plays straight
  // in the <video> element over one long-lived connection — no hls.js, no
  // segment fetching. This is the reliable path for go2rtc cameras, whose
  // segmented HLS output 404s its own segments (verified 2026-07-19). Anything
  // that isn't an .m3u8 playlist takes this path.
  if (!isHlsUrl(url)) {
    video.src = url;
    video.addEventListener('error', () => { if (m.gen === gen) showError(el, m, 'Stream unavailable'); });
    video.play?.().catch(() => {});
    video.addEventListener('canplay', () => { if (m.gen === gen && video.paused) video.play?.().catch(() => {}); });
    return;
  }

  // Native HLS (iPhone Safari on the setup page); Chromium boards use hls.js.
  if (typeof video.canPlayType === 'function' && video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;
    video.addEventListener('error', () => { if (m.gen === gen) showError(el, m, 'Stream unavailable'); });
    video.play?.().catch(() => { /* autoplay policy; muted should allow it */ });
    return;
  }

  loadHls().then((Hls) => {
    if (m.gen !== gen || !el.isConnected) return;
    if (!Hls?.isSupported()) {
      showError(el, m, 'This device cannot play HLS video');
      return;
    }
    // Cap quality to the card's rendered size — a 3x3 card never needs 1080p.
    // backBufferLength defaults to Infinity: on a live stream between nightly
    // reloads that grows MSE buffers unbounded on a memory-tight SoC.
    const h = new Hls({ capLevelToPlayerSize: true, backBufferLength: 90, maxBufferLength: 30 });
    m.hls = h;
    let mediaRecoveries = 0;
    h.on(Hls.Events.ERROR, (_e, d) => {
      if (!d.fatal || m.gen !== gen) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
        showError(el, m, 'Stream unavailable');
      } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
        mediaRecoveries++;
        h.recoverMediaError(); // hls.js-recommended first response
      } else {
        showError(el, m, 'Stream error');
      }
    });
    h.loadSource(url);
    h.attachMedia(video);
    h.on(Hls.Events.MANIFEST_PARSED, () => video.play?.().catch(() => {}));
    // If the policy rejected that early play(), retry once frames exist.
    video.addEventListener('canplay', () => { if (video.paused) video.play?.().catch(() => {}); });
  }).catch(() => {
    if (m.gen === gen) showError(el, m, 'Video player failed to load');
  });
}

export function render(el, vm, _cfg) {
  sweep();
  // Ambient mode hides the grid but this card's schedule keeps ticking
  // (meta.whileAmbient) — don't stream and decode video behind the
  // slideshow all night. The dashboard's return repaints the card from its
  // cache (runplan.js createResume), which remounts the stream at once.
  if (isAmbient()) {
    destroyMount(el);
    el.innerHTML = '';
    return;
  }
  setCardNote(el, vm.label || null);
  if (!vm.url) {
    destroyMount(el);
    el.innerHTML = setupPrompt('iptv', 'add a stream', 'Live Video');
    return;
  }
  const cur = mounts.get(el);
  if (cur && cur.url === vm.url) return; // stream already up — never restart it
  destroyMount(el);
  mount(el, vm.url);
}

// No polling: the "data" is the config itself; the video element streams.
export async function fetchData(cfg, _net) {
  return { url: cfg?.iptv?.url ?? '', label: cfg?.iptv?.label ?? '' };
}
