// The links and all widget descriptions work without the search enhancement.
// /info on the app and /widgets on the public site use the same markup.
import { guideAliases, navigation, wireNavigation } from './navigation.js';
import { trackTittle } from './tittle-probe.js';

// The app serves /info directly, without the public site's build step.
const fallback = document.querySelector('.guide .nav');
if (fallback) fallback.outerHTML = navigation('widgets', { origin: 'https://idlescreen.io' });
wireNavigation();

function directory(root) {
  function forwardUpdates() {
    if (location.hash !== '#whatsnew' && location.hash !== '#log') return;
    const prefix = fallback ? 'https://idlescreen.io' : '';
    location.replace(prefix + '/whats-new' + location.search + '#whatsnew');
  }
  forwardUpdates();
  window.addEventListener('hashchange', forwardUpdates);
  const search = root.querySelector('input[type=search]');
  const reset = root.querySelector('.reset');
  const status = root.querySelector('.matches');
  const popular = root.querySelector('.popular');
  const links = [...root.querySelectorAll('.groups a')];
  const hashes = new Set(links.map((link) => link.hash));
  const menu = document.createElement('select');
  menu.setAttribute('aria-label', 'Widget group');
  for (const link of links) {
    const option = document.createElement('option');
    option.value = link.hash;
    option.textContent = link.querySelector('span').textContent;
    menu.append(option);
  }
  root.querySelector('.tools').append(menu);
  search.closest('label').hidden = false;

  const normalize = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const categories = [...root.querySelectorAll('.category')].map((section) => {
    const name = section.querySelector('h2').textContent;
    const entries = [...section.querySelectorAll('.entry')].map((link) => ({
      link,
      text: normalize([name, link.textContent, link.dataset.keywords].join(' ')),
    }));
    return { section, hash: '#' + section.id, entries };
  });

  function filter(active) {
    const query = search.value.trim();
    const terms = normalize(query).split(' ');
    const counts = new Map();
    let total = 0,
      shown = 0;
    for (const { section, hash, entries } of categories) {
      let count = 0;
      for (const { link, text } of entries) {
        const matches = !query || (terms[0] && terms.every((term) => text.includes(term)));
        link.hidden = !matches;
        if (matches) count++;
      }
      counts.set(hash, count);
      total += count;
      section.hidden = !count || (active !== '#widgets' && active !== hash);
      if (!section.hidden) shown += count;
    }
    counts.set('#widgets', total);
    for (const link of links) {
      link.querySelector('.count').textContent = String(counts.get(link.hash));
      if (link.hash === active) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    menu.value = active;
    popular.hidden = !!query || active !== '#widgets';
    reset.hidden = shown > 0;
    status.textContent = query
      ? shown
        ? shown + ' widget' + (shown === 1 ? '' : 's') + ' for “' + query + '”'
        : 'No widgets found for “' + query + '”.'
      : '';
  }

  function revealResults() {
    const nav = document.querySelector('.site-nav');
    const offset = getComputedStyle(nav).position === 'sticky' ? nav.offsetHeight : 0;
    const delta = root.getBoundingClientRect().top - offset - 10;
    if (delta < 0) window.scrollBy(0, delta);
  }

  // Keep the query with its history entry, never in the URL. A pasted category
  // bookmark always opens the full group regardless of a previous search.
  function select(hash) {
    if (location.hash !== hash || history.state?.search !== search.value) {
      try {
        history.pushState({ search: search.value }, '', hash);
      } catch {
        location.hash = hash;
      }
    }
    filter(hash);
    revealResults();
  }

  for (const link of links) {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      select(link.hash);
    });
  }
  menu.addEventListener('change', () => select(menu.value));

  function updateSearch() {
    // Typing always searches the complete directory. A group selected after
    // typing narrows those matches.
    // Some mobile browsers rate-limit history changes. Keep filtering even
    // when the browser declines to save this keystroke.
    try {
      history.replaceState({ search: search.value }, '', '#widgets');
    } catch {
      // Search is still available without history.
    }
    filter('#widgets');
    revealResults();
  }
  search.addEventListener('input', updateSearch);
  reset.addEventListener('click', () => {
    search.value = '';
    updateSearch();
    search.focus();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && search.value) {
      event.preventDefault();
      reset.click();
    }
  });

  // A Docs return should land on the same filtered list. Keep the
  // query in this tab, never in shared links or requests to the docs host.
  const returnKey = 'widget-guide-return';
  // Include the main navigation and the setup links. Otherwise a cleared
  // search can reappear on the next trip through the Docs homepage.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || !link.pathname.startsWith('/docs/')) return;
    try {
      sessionStorage.setItem(returnKey, JSON.stringify({
        query: location.search, group: menu.value, search: search.value, scroll: window.scrollY,
      }));
    } catch { /* Browsing without storage still has a normal directory link. */ }
  });
  if (location.hash === '#return') {
    try {
      const saved = JSON.parse(sessionStorage.getItem(returnKey));
      const from = new URL(document.referrer);
      const docs = from.origin === location.origin
        ? from.pathname.startsWith('/docs/')
        : guideAliases.has(location.origin) && from.origin === 'https://idlescreen.io';
      if (docs && saved && hashes.has(saved.group)) {
        const query = typeof saved.query === 'string' && saved.query.startsWith('?') ? saved.query : '';
        const term = typeof saved.search === 'string' ? saved.search : '';
        history.replaceState({ search: term }, '', location.pathname + query + saved.group);
        if (Number.isFinite(saved.scroll)) requestAnimationFrame(() => window.scrollTo(0, saved.scroll));
      }
    } catch { /* Missing referrer or storage means an unfiltered directory. */ }
  }

  function restore() {
    const hash = location.hash;
    if (hash && hash !== '#top' && !hashes.has(hash)) return;
    search.value = history.state?.search || '';
    filter(hashes.has(hash) ? hash : '#widgets');
  }
  window.addEventListener('hashchange', restore);
  window.addEventListener('popstate', restore);
  document.querySelector('.site-nav').addEventListener('click', (event) => {
    if (!event.target.closest('a[aria-current="page"]') || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    search.value = '';
    select('#widgets');
    window.scrollTo(0, 0);
  });
  if (hashes.has(location.hash)) restore();
  else filter('#widgets');
}
const catalog = document.querySelector('.catalog');
if (catalog) directory(catalog);
trackTittle(document.querySelector('.signature'));

// ---------- what's new ----------
// The changelog lives in data/changelog.json so adding a release note is a data
// edit, not markup surgery. Rendered rather than shipped as HTML for the same
// reason. Every value goes in through textContent: the copy is trusted, but a
// public page should never grow an innerHTML path.

// How many dated groups stand open. Three covers roughly the last week, which
// is what "what's new" actually means to a reader; the rest is history and
// waits behind one quiet control rather than adding ~1,000px to the end of the
// page. Nothing is dropped: the older groups are built and sit in the DOM,
// hidden, so revealing them is instant and never re-fetches.
const OPEN_GROUPS = 3;

function renderLog(root, groups) {
  const built = [];
  for (const g of groups) {
    if (!g || !g.date || !Array.isArray(g.items)) continue;
    const items = document.createElement('div');
    items.className = 'log__items';
    for (const item of g.items) {
      if (!item || !item.text) continue;
      const p = document.createElement('p');
      p.className = 'log__item';
      if (item.lead) {
        const lead = document.createElement('strong');
        lead.className = 'log__lead';
        lead.textContent = item.lead;
        p.appendChild(lead);
      }
      p.appendChild(document.createTextNode(item.text));
      items.appendChild(p);
    }
    if (!items.children.length) continue; // a group with no usable items is skipped
    const date = document.createElement('h2');
    date.className = 'log__date';
    date.textContent = g.date;
    const group = document.createElement('div');
    group.className = 'log__group';
    group.appendChild(date);
    group.appendChild(items);
    built.push(group);
  }
  if (!built.length) return;

  const frag = document.createDocumentFragment();
  for (const group of built.slice(0, OPEN_GROUPS)) frag.appendChild(group);

  if (built.length > OPEN_GROUPS) {
    const more = document.createElement('div');
    more.className = 'log__more';
    more.id = 'log-earlier';
    more.hidden = true;
    for (const group of built.slice(OPEN_GROUPS)) more.appendChild(group);

    // A disclosure, not a link: it stays put and stays reversible, so focus is
    // never dropped on the floor and a reader who opened history can close it.
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'log__toggle';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', more.id);
    toggle.textContent = 'Show earlier updates';
    toggle.addEventListener('click', () => {
      const opening = more.hidden;
      more.hidden = !opening;
      toggle.setAttribute('aria-expanded', String(opening));
      toggle.textContent = opening ? 'Hide earlier updates' : 'Show earlier updates';
    });

    frag.appendChild(toggle);
    frag.appendChild(more);
  }

  root.appendChild(frag);
}

// When the notes cannot be fetched (or come back unusable) the section used to
// stand there empty under its own heading, which reads as a broken page. Say so
// once, quietly, in the page's own words: the copy comes from data-fallback so
// it lives in the HTML with the rest of the copy.
function showLogFallback(root) {
  if (root.children.length) return;
  const p = document.createElement('p');
  p.className = 'log__empty';
  p.textContent = root.dataset.fallback || '';
  if (p.textContent) root.appendChild(p);
}

const logRoot = document.getElementById('log');
if (logRoot) {
  fetch('data/changelog.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((groups) => {
      if (Array.isArray(groups) && groups.length) renderLog(logRoot, groups);
      showLogFallback(logRoot); // no-op once a single group rendered
    })
    .catch(() => showLogFallback(logRoot));
}

// Orbit's dotted wave, confined to the title and at rest for reduced motion.
function drawWave(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx || !window.ResizeObserver || !window.IntersectionObserver) return;
  const reduced = matchMedia('(prefers-reduced-motion:reduce)');
  let timer,
    visible = true;
  function paint() {
    clearTimeout(timer);
    const dpr = Math.min(devicePixelRatio, 2),
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    const t = reduced.matches ? 0 : performance.now() * 0.00025;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < 25; i++) {
      const v = i / 24;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 4.6) {
        const u = x / w,
          y =
            h *
            (0.48 +
              0.185 * Math.sin(6.25 * u + 0.42 * Math.sin(t) + v * 1.6) +
              0.047 * Math.sin(11 * u + v - t) +
              (v - 0.5) * (0.35 - 0.15 * Math.sin(u * 8 + t)));
        const r = 0.68 + 0.34 * Math.sin(u * 4 + v) ** 2;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fillStyle = 'rgba(100,180,250,' + (0.12 + 0.68 * (1 - v) ** 2) + ')';
      ctx.fill();
    }
    if (!reduced.matches && visible && !document.hidden) timer = setTimeout(paint, 60);
  }
  new IntersectionObserver(([r]) => {
    visible = r.isIntersecting;
    paint();
  }).observe(canvas);
  new ResizeObserver(paint).observe(canvas);
  document.addEventListener('visibilitychange', paint);
  reduced.addEventListener?.('change', paint);
  paint();
}
const wave = document.querySelector('.directory canvas');
if (wave) drawWave(wave);
