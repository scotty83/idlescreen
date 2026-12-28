import '../site/css/main.css';
import './home.css';
import '../site/css/navigation.css';
import { wireNavigation } from '../site/js/navigation.js';
import { playEdit } from './edit-transition.js';
import { setupSavers } from './savers.js';
import { buildCard, applyCardRect } from '../site/js/card.js';
import { initExpand, closeExpand, isExpandOpen } from '../site/js/expand.js';
import { DEFAULT_CONFIG } from '../site/js/config.js';
import { dialSvg } from '../site/js/clockfaces.js';
import { render as topbar } from '../site/js/widgets/clock.js';
import * as weather from '../site/js/widgets/weather.js';
import * as subway from '../site/js/widgets/subway.js';
import * as markets from '../site/js/widgets/markets.js';
import * as services from '../site/js/widgets/services.js';
import * as quote from '../site/js/widgets/quote.js';
import * as apod from '../site/js/widgets/apod.js';
import * as marketsnews from '../site/js/widgets/marketsnews.js';
import * as aqi from '../site/js/widgets/aqi.js';
import { sample } from './samples.js';
import * as news from '../site/js/widgets/news.js';
import * as sports from '../site/js/widgets/sports.js';
import * as art from '../site/js/widgets/art.js';
import * as history from '../site/js/widgets/history.js';
import { closeImageViewer } from '../site/js/imageshow.js';
import * as worldclock from '../site/js/widgets/worldclock.js';

import { guideBookmark } from './bookmarks.js';

function forwardBookmark() {
  const target = guideBookmark(location);
  if (target) location.replace(target);
}
forwardBookmark();
window.addEventListener('hashchange', forwardBookmark);

// Share one city list between the widget, its tap view and Quiet time.
const cfg = {
  ...DEFAULT_CONFIG,
  worldclock: {
    cities: [
      { label: 'San Francisco', zone: 'America/Los_Angeles' },
      { label: 'New York', zone: 'America/New_York' },
      { label: 'London', zone: 'Europe/London' },
      { label: 'Mumbai', zone: 'Asia/Kolkata' },
      { label: 'Tokyo', zone: 'Asia/Tokyo' },
    ],
  },
  markets: { symbols: sample.markets.indices.map((q) => q.symbol) },
  services: { list: services.SERVICE_CHOICES.map(([id]) => id) },
};

const $ = (id) => document.getElementById(id);
const page = $('experience'),
  panels = $('panels'),
  title = $('boardTitle'),
  night = $('night'),
  canvas = $('tide'),
  ctx = canvas.getContext('2d');
const clamp = (x) => Math.min(1, Math.max(0, x)),
  ease = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x)),
  mix = (a, b, t) => a + (b - a) * t;
const reduced = matchMedia('(prefers-reduced-motion:reduce)');
const CLOCK_RATE = 3600 / 24; // One preview hour in 24 seconds.
let still = reduced.matches,
  W,
  H,
  mobile,
  scroll = 0,
  pointerX = 0,
  pointerY = 0,
  active = 0,
  widgets = [],
  clockTime = Date.now(),
  moment = 0;
// Each entry is a real board widget and its x, y, width and height on the 12 by 8 grid.
// Order also assigns the floating positions at the start of the scroll.
const layouts = [
  [
    [weather, 0, 0, 4, 5],
    [apod, 4, 0, 5, 5],
    [worldclock, 9, 5, 3, 3],
    [markets, 0, 5, 4, 3],
    [services, 9, 0, 3, 3],
    [news, 4, 5, 5, 3],
    [quote, 9, 3, 3, 2],
  ],
  [
    [weather, 3, 0, 4, 5],
    [marketsnews, 7, 0, 5, 5],
    [subway, 0, 0, 3, 5],
    [markets, 4, 5, 4, 3],
    [sports, 0, 5, 4, 3],
    [aqi, 8, 5, 4, 3],
  ],
  [
    [art, 0, 0, 4, 5],
    [apod, 4, 0, 5, 5],
    [history, 9, 0, 3, 5],
    [worldclock, 0, 5, 4, 3],
    [aqi, 4, 5, 4, 3],
    [quote, 8, 5, 4, 3],
  ],
].map((layout) =>
  layout.map(([mod, x, y, w, h]) => ({
    mod,
    grid: { id: mod.meta.id, x, y, w, h },
    native: { x: x * 155, y: y * 112.5, width: w * 155 - 20, height: h * 112.5 - 20 },
  })),
);
const hints = [
  'Tap a card for the full-screen view',
  'Tap Markets to see all tickers',
  'Tap a picture to enlarge it',
];
const viewingArt = () => !!$('art-viewer') && !$('art-viewer').hidden;
const savers = setupSavers(
  cfg,
  sample,
  () => still || night.inert || scroll >= 4.25,
  () => {
    paint();
    wave();
  },
);
const expanded = () => isExpandOpen() || viewingArt() || savers.isOpen();
function drawCard({ node, mod }) {
  const id = mod.meta.id;
  const data = id === 'worldclock' ? worldclock.worldTimes(new Date(), cfg.worldclock.cities, false) : sample[id];
  mod.render(node.querySelector('.card__body'), data, cfg, { nowMs: DEMO_NOW_MS });
}
function buttons(id, idx) {
  Array.from($(id).children).forEach((b, i) => b.setAttribute('aria-pressed', i === idx));
}
let finishEdit,
  mountedPreset = 0;
// The dashboard and its edit preview share one set of bounds per viewport.
// Keep the original grid units for the editor's size labels on both layouts.
let boards;
function boardGeometry(layout, index) {
  const grid = layout.map((card) => card.grid);
  const cards = layout.map((card) => card.native);
  if (!mobile) {
    const scale = Math.min((W * 0.9) / 1840, (H * 0.625) / 968);
    const titleTop = H * 0.46 - 484 * scale;
    return { grid, scale, left: W / 2 - 920 * scale, titleTop, top: titleTop + 88 * scale, height: 880, boxes: cards };
  }

  // Work in the same 1840px coordinate space as the editor.
  const scale = (W * 0.92) / 1840;
  const boxes = [];
  const columns = [
    [
      [0, 3, 4],
      [1, 2, 5, 6],
    ],
    [
      [0, 3, 5],
      [1, 2, 4],
    ],
    [
      [0, 1, 5],
      [2, 3, 4],
    ],
  ][index];
  // Solve for a common bottom edge while keeping the real widget proportions.
  const gap = (W * 0.022) / scale;
  const aspect = (i) => cards[i].height / cards[i].width;
  const sums = columns.map((ids) => ids.reduce((sum, i) => sum + aspect(i), 0));
  const spacing = columns.map((ids) => gap * (ids.length - 1));
  const available = 1840 - gap;
  const blockH = Math.min(
    (H * 0.56) / scale,
    (available + spacing[0] / sums[0] + spacing[1] / sums[1]) / (1 / sums[0] + 1 / sums[1]),
  );
  const widths = sums.map((ratio, col) => (blockH - spacing[col]) / ratio);
  let left = (1840 - widths[0] - widths[1] - gap) / 2;
  columns.forEach((ids, col) => {
    const width = widths[col];
    let top = 0;
    for (const i of ids) {
      const height = aspect(i) * width;
      boxes[i] = { x: left, y: top, width, height };
      top += height + gap;
    }
    left += width + gap;
  });
  return { grid, scale, left: W * 0.04, titleTop: H * 0.13, top: H * 0.189, height: blockH, boxes };
}
function preset(i) {
  finishEdit?.();
  const previous = active;
  active = i;
  buttons('presets', i);
  const done = () => {
    finishEdit = null;
    $('hint').textContent = hints[i];
  };
  if (!W || still || previous === i) {
    mountBoard(i);
    done();
    return;
  }
  $('hint').textContent = 'Edit mode preview';
  finishEdit = playEdit({
    from: boards[previous],
    to: boards[i],
    mobile,
    cfg,
    name: $('presets').children[i].textContent,
    panels,
    title,
    mount: () => mountBoard(i),
    done,
  });
}
function mountBoard(i) {
  mountedPreset = i;
  panels.replaceChildren();
  widgets = layouts[i].map(({ mod, grid, native }) => {
    const node = buildCard(mod);
    applyCardRect(node, grid);
    panels.append(node);
    const { width, height } = native;
    const item = { node, mod, width, height };
    node.style.width = item.width + 'px';
    node.style.height = item.height + 'px';
    drawCard(item);
    return item;
  });
  if (W) paint();
}
initExpand(panels);
let lastCard;
panels.addEventListener(
  'click',
  (e) => {
    lastCard = e.target.closest('.card');
  },
  true,
);
// Let the app build and measure its native 1920px canvas first. Keep its
// dialog as the outer focus boundary, including the public preview controls.
function wrapPreview(overlay) {
  const viewer = document.createElement('div');
  viewer.id = 'viewer';
  viewer.innerHTML =
    '<div id="viewport" role="region" aria-label="Dashboard preview" tabindex="-1"><div class="expand"></div></div><div class="closeRow"><button id="magnify">Enlarge</button><button id="closePreview">Close</button></div>';
  const surface = viewer.querySelector('.expand');
  surface.append(...overlay.childNodes);
  overlay.append(viewer);
  const viewport = $('viewport');
  // WebKit doesn't consistently pan this nested scroller with arrow keys.
  const steps = { ArrowLeft: [-64, 0], ArrowRight: [64, 0], ArrowUp: [0, -64], ArrowDown: [0, 64] };
  viewport.addEventListener('keydown', (event) => {
    if (event.target !== viewport || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (!viewer.classList.contains('big') || !Object.hasOwn(steps, event.key)) return;
    event.preventDefault();
    viewport.scrollBy(...steps[event.key]);
  });
  const magnify = $('magnify');
  magnify.hidden = W >= 1000;
  magnify.onclick = (event) => {
    event.stopPropagation();
    const big = viewer.classList.toggle('big');
    viewport.tabIndex = big ? 0 : -1;
    if (big) viewport.focus({ preventScroll: true });
    magnify.textContent = big ? 'Fit board' : 'Enlarge';
  };
  $('closePreview').onclick = (event) => {
    event.stopPropagation();
    closeExpand();
  };
  return surface;
}
const syncOverlay = () => {
  if (viewingArt()) {
    page.inert = true;
    const imageDialog = $('art-viewer');
    const close = document.createElement('button');
    close.className = 'closeImage';
    close.textContent = 'Close';
    close.onclick = (event) => {
      event.stopPropagation();
      closeImageViewer();
    };
    imageDialog.append(close);
    imageDialog.tabIndex = -1;
    imageDialog.focus({ preventScroll: true });
    return;
  }
  page.inert = false;
  const overlay = $('expand-view');
  if (!overlay) {
    lastCard?.focus({ preventScroll: true });
    return;
  }
  page.inert = !overlay.hidden;
  if (!overlay.hidden) {
    if ($('viewer')) return;
    const surface = wrapPreview(overlay);
    if (overlay.querySelector('.wall,.ledger')) {
      const note = overlay.querySelector('.expand__note');
      if (note && !note.textContent.startsWith('Sample data')) note.prepend('Sample data · ');
    }
    if (overlay.querySelector('.news-board'))
      overlay.querySelector('.expand__hint').textContent = 'Sample headlines · Tap anywhere to close';
    overlay.tabIndex = -1;
    overlay.focus({ preventScroll: true });
    if (!still)
      surface.animate(
        [
          { opacity: 0, scale: '.94' },
          { opacity: 1, scale: '1' },
        ],
        { duration: 260, easing: 'ease-out' },
      );
  } else lastCard?.focus({ preventScroll: true });
};
new MutationObserver((changes) => {
  const isViewer = (n) => ['expand-view', 'art-viewer'].includes(n.id);
  if (
    changes.some(
      (c) =>
        (c.type === 'attributes' && isViewer(c.target)) ||
        (c.target === document.body && [...c.addedNodes].some(isViewer)),
    )
  )
    syncOverlay();
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
document.addEventListener('keydown', (e) => {
  // Leave Tab at the start of the header until the visitor starts scrolling.
  if (e.target === document.body && ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key)) {
    page.focus({ preventScroll: true });
  }
  if (
    !savers.isOpen() &&
    expanded() &&
    (e.key === 'Escape' || (e.target.id === 'expand-view' && ['Enter', ' '].includes(e.key)))
  ) {
    e.preventDefault();
    viewingArt() ? closeImageViewer() : closeExpand();
  }
});
function tick() {
  topbar(title, null, cfg);
  widgets.filter((w) => w.mod === worldclock).forEach(drawCard);
}
function size() {
  // Remember the scene before rotation. Below the sticky section the setup
  // content is normal text, so preserve the distance into it in pixels.
  const previousHeight = H;
  const position = scroll;
  finishEdit?.();
  W = page.clientWidth;
  H = page.clientHeight;
  if (previousHeight && previousHeight !== H) {
    const runway = $('runway').offsetHeight;
    const pastRunway = position - runway / H;
    page.scrollTop = pastRunway > 0 ? runway + pastRunway * previousHeight : position * H;
  }
  mobile = W <= 660;
  boards = layouts.map(boardGeometry);
  if ($('magnify')) {
    $('magnify').hidden = W >= 1000;
    if (W >= 1000) {
      $('viewer').classList.remove('big');
      $('viewport').tabIndex = -1;
      $('magnify').textContent = 'Enlarge';
    }
  }
  const dpr = Math.min(2, devicePixelRatio);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  document.documentElement.style.setProperty(
    '--zoom',
    Math.min((0.96 * W) / 1920, (W < 1000 ? 0.75 * H : H - 124) / 1040),
  );
  document.documentElement.style.setProperty('--big', Math.max(0.52, Math.min(0.76, (0.75 * H) / 1040)));
  const saverHeight = W / H <= 0.8 ? 0.33 : 0.59;
  night.style.setProperty('--saverZoom', Math.min((0.92 * W) / 1920, (saverHeight * H) / 1040));
  paint();
  wave();
}
function layer(id, alpha) {
  const el = $(id);
  el.style.opacity = alpha;
  el.style.visibility = alpha <= 0.001 ? 'hidden' : 'visible';
  el.inert = alpha < 0.65;
}
function paint() {
  const position = page.scrollTop / H;
  scroll = position;
  const first = still ? +(scroll > 0.48) : ease((scroll - 0.03) / 1.08);
  const second = still ? +(scroll > 2) : ease((scroll - 1.58) / 1.01);
  const show = first * (1 - second);
  const introOpacity = still ? 1 - first : 1 - ease(scroll / 0.64);
  layer('intro', introOpacity);
  layer('boardTitle', show);
  layer('console', still ? show : ease((scroll - 0.83) / 0.27) * (1 - ease((scroll - 1.58) / 0.29)));
  layer('night', still ? second : ease((scroll - 2.06) / 0.55));
  savers.syncMotion();
  $('intro').style.transform = 'translate(-50%,-50%) scale(' + (1 - first * 0.42) + ')';
  $('progress').style.setProperty('--pct', 5 + 95 * clamp(position / 3.25) + '%');
  if (scroll > 1.35) savers.prepare();
  const legend = second > 0.68 ? savers.legend() : 'Interactive preview · Sample data';
  if ($('legend').textContent !== legend) $('legend').textContent = legend;
  const note = scroll < 0.5 ? 'Scroll to explore' : scroll < 2 ? 'Scroll for screensavers' : 'Scroll for setup';
  if ($('scrollNote').textContent !== note) $('scrollNote').textContent = note;
  const fold = still ? 1 : ease((scroll - 1.8) / 0.85);
  night.style.transform = 'translate(-50%,-50%) scale(' + (0.6 + 0.4 * fold) + ')';
  const { scale, left, top, titleTop, boxes } = boards[mountedPreset];
  title.style.transform = 'translate(' + left + 'px,' + titleTop + 'px) scale(' + scale + ')';
  const corners = [
    [0.12, 0.46, 0.291, 19, -7],
    [0.878, 0.505, 0.32, -21, 7],
    [0.9, 0.207, 0.178, -20, 6],
    [0.124, 0.79, 0.302, 19, -6],
    [0.115, 0.161, 0.216, 18, -5],
    [0.895, 0.824, 0.237, -20, 6],
    [1.08, 0.44, 0.18, -20, 4],
  ];
  const phone = [
    [0.22, 0.195, 0.45, 8, -7],
    [0.8, 0.79, 0.54, -8, 6],
    [0.81, 0.18, 0.43, -8, 5],
    [0.19, 0.79, 0.54, 7, -6],
    [0.5, 0.1, 0.38, 0, 0],
    [0.55, 0.86, 0.4, 0, 0],
    [0.5, 0.92, 0.36, 0, 0],
  ];
  widgets.forEach(({ node, width, height }, i) => {
    const [cx, cy, sw, ry, rz] = (mobile ? phone : corners)[i];
    const f = still ? first : ease((scroll - 0.02 - (i % 3) * 0.075) / 0.96);
    const out = still ? second : ease((scroll - 1.57 - (i % 3) * 0.08) / 0.85);
    const box = boxes[i];
    const k = (box.width / width) * scale;
    const tx = left + (box.x + box.width / 2) * scale;
    const ty = top + (box.y + box.height / 2) * scale;
    const float = still ? 0 : Math.sin(moment * 0.00063 + 1.8 * i) * H * 0.009;
    const a = Math.min(
      (W * sw) / width,
      (H * (mobile ? 0.142 : [0.335, 0.355, 0.22, 0.211, 0.155, 0.17, 0.14][i])) / height,
    );
    const s = mix(a, k, f) * (1 - out * 0.52);
    const dx = mix(W * cx + pointerX * W * 0.011 * ((i % 3) + 1), tx, f) + (tx - W / 2) * 1.4 * out;
    const dy = mix(H * cy + float + pointerY * H * 0.025, ty, f) + (ty - H * 0.48) * 2 * out;
    node.style.transform =
      'translate(' +
      dx +
      'px,' +
      dy +
      'px) rotateY(' +
      (ry * (1 - f) + out * 50) +
      'deg) rotateZ(' +
      (rz * (1 - f) - out * 12) +
      'deg) scale(' +
      s +
      ') translate(-50%,-50%)';
    const alpha = mix(mobile && i > 3 ? 0 : [1, 1, 0.86, 0.96, 0.55, 0.66, 0][i], 1, f) * (1 - out);
    node.style.opacity = alpha;
    node.inert = alpha < 0.25;
    node.style.zIndex = i < 2 ? 3 : 1;
  });
}
let waveVisible = false;
function wave() {
  const strength = (1 - ease(scroll / 0.93)) * 0.73 + ease((scroll - 1.65) / 0.8);
  if (strength < 0.01 && !waveVisible) return;
  ctx.clearRect(0, 0, W, H);
  waveVisible = strength >= 0.01;
  if (!waveVisible) return;
  const t = moment * 0.00042;
  const steps = Math.min(320, Math.round(W / 4));
  const sav = ease((scroll - 1.65) / 0.8);
  for (let j = 0; j < 36; j++) {
    const v = j / 35;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const edge = (u - 0.5) ** 2;
      const y =
        H *
        (0.815 -
          0.82 * edge +
          0.075 * Math.sin(u * 7 + t + v * 1.9) +
          0.035 * Math.sin(u * 12 - 1.3 * t + v) +
          (v - 0.5) * (0.07 + 0.42 * edge) +
          sav * 0.025);
      const r = 0.62 + 0.41 * Math.sin(u * 6 + v + t) ** 2;
      ctx.moveTo(u * W + r, y);
      ctx.arc(u * W, y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = 'rgba(100,180,250,' + strength * (1 - sav * 0.48) * (0.11 + 0.6 * (1 - v) ** 2) + ')';
    ctx.fill();
  }
}
const cities = cfg.worldclock.cities.map(({ label: name, zone }) => {
  const el = document.createElement('div');
  el.className = 'cf-dial';
  el.innerHTML = dialSvg(0, 0) + '<div class="cf-dial__name">' + name + '</div><div class="cf-dial__time"></div>';
  $('cities').append(el);
  const svg = el.firstChild;
  svg.insertAdjacentHTML(
    'beforeend',
    '<circle class="dayArc" cx="100" cy="100" r="94" fill="none" stroke-width="1.15" transform="rotate(-90 100 100)" pathLength="360"/>',
  );
  const format = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
  });
  return {
    el,
    format,
    hands: el.querySelectorAll('polygon'),
    time: el.lastChild,
    arc: svg.lastChild,
    hub: svg.lastChild.previousElementSibling,
  };
});
let lastMinute;
function faces() {
  const minute = Math.floor(clockTime / 60000),
    frac = clockTime / 60000 - minute;
  for (const d of cities) {
    if (minute !== lastMinute) {
      const [h, m] = d.format.format(clockTime).split(':').map(Number);
      d.h = h;
      d.m = m;
      d.time.textContent = (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
      const dark = h < 6 || h >= 18;
      d.el.classList.toggle('cf-dial--night', dark);
      for (const part of [...d.hands, d.hub]) part.setAttribute('fill', dark ? '#8c8c8c' : '#ececec');
    }
    // The arc's path length is in degrees, starting at twelve o'clock.
    const hourAngle = 30 * (d.h % 12) + 0.5 * (d.m + frac);
    d.arc.setAttribute('stroke-dasharray', hourAngle + ' 360');
    d.hands[0].setAttribute('transform', 'rotate(' + hourAngle + ' 100 100)');
    d.hands[1].setAttribute('transform', 'rotate(' + 6 * (d.m + frac) + ' 100 100)');
  }
  lastMinute = minute;
}
function updateMotion() {
  finishEdit?.();
  page.classList.toggle('paused', still);
  $('motion').innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="' +
    (still ? 'M5 2l12 8L5 18Z' : 'M4 3h4v14H4zm8 0h4v14h-4z') +
    '"/></svg>';
  $('motion').setAttribute('aria-label', still ? 'Play motion' : 'Pause motion');
  paint();
  wave();
  faces();
}
function jump(n) {
  if (n > 2) savers.prepare();
  // The triggering scene becomes inert. Keep paging keys on the scroller.
  page.focus({ preventScroll: true });
  page.scrollTo({ top: n * H, behavior: still ? 'instant' : 'smooth' });
}
$('gather').onclick = (event) => {
  event.preventDefault();
  jump(1.28);
};
$('toClock').onclick = () => jump(2.79);
wireNavigation();
function openPreview() {
  if (location.hash === '#dashboard') jump(1.28);
  if (location.hash === '#screensaver') jump(2.79);
}
window.addEventListener('hashchange', openPreview);
document.querySelector('.site-nav')?.addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || link.pathname !== '/') return;
  event.preventDefault();
  // Same-page jumps must work even when the visitor has scrolled away from
  // the current hash. Clear it when returning to the start of the experience.
  if (location.hash !== link.hash) window.history.replaceState(window.history.state, '', location.pathname + location.search + link.hash);
  if (link.hash) openPreview();
  else jump(0);
});
Array.from($('presets').children).forEach(
  (b, i) =>
    (b.onclick = () => {
      if (i !== active) preset(i);
      else finishEdit?.();
    }),
);
$('motion').onclick = () => {
  still = !still;
  updateMotion();
};
reduced.addEventListener('change', (e) => {
  still = e.matches;
  updateMotion();
});
let aimX = 0,
  aimY = 0;
page.onpointermove = (e) => {
  if (e.pointerType === 'mouse') {
    aimX = e.clientX / W - 0.5;
    aimY = e.clientY / H - 0.5;
  }
};
page.onpointerleave = () => {
  aimX = aimY = 0;
};
page.onscroll = () => {
  if (page.clientHeight !== H) return; // ResizeObserver will restore the scene.
  finishEdit?.();
  paint();
  if (still) wave();
};
let last = 0,
  drawn = 0;
function frame(now) {
  const dt = Math.min(75, now - last);
  last = now;
  if (!still && !expanded() && page.scrollTop / H < 4.25) {
    moment += dt * mix(1, 0.45, ease((scroll - 1.6) / 0.85));
    pointerX += (aimX - pointerX) * 0.07;
    pointerY += (aimY - pointerY) * 0.07;
    if (scroll < 1.1) paint();
    if (now - drawn > 32) {
      wave();
      drawn = now;
    }
    if (scroll > 1.96 && savers.isWorld()) {
      clockTime += dt * CLOCK_RATE;
      faces();
    }
  }
  requestAnimationFrame(frame);
}
preset(0);
tick();
size();
updateMotion();
page.classList.add('ready');
new ResizeObserver(size).observe(page);
openPreview();
setInterval(tick, 15000);
requestAnimationFrame(frame);
