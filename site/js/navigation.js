// Render at build time on the public site and in Astro. The unbuilt app
// host enhances its plain /info links with the same header.
const icon = (path) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
const mark = `<svg aria-hidden="true" viewBox="0 0 28 20" fill="none">
  <rect x="1" y="1" width="26" height="18" rx="4" fill="#0d1218" stroke="#444"/>
  <rect x="5" y="5" width="10" height="10" rx="2" fill="#64b4fa"/>
  <rect x="17" y="5" width="6" height="10" rx="2" fill="#64b4fa" opacity=".35"/></svg>`;

// A cross-origin referrer exposes the origin alone. Only these production
// aliases may send readers back from a widget article to a different host.
export const guideAliases = new Map([
  ['https://idlescreen.app', 'https://idlescreen.app/info'],
  ['https://unsleep.app', 'https://unsleep.app/info'],
  ['https://roomboard.app', 'https://roomboard.app/info'],
  ['https://www.roomboard.app', 'https://www.roomboard.app/info'],
  ['https://unsleep.io', 'https://unsleep.io/widgets'],
]);

function links(current, mobile, origin) {
  const link = (page, path, label) =>
    `<a href="${origin}${path}"${page === current ? ' aria-current="page"' : ''}>${label}</a>`;
  const home = link('home', '/', 'Home');
  const previews = `<div class="site-previews">
    <a href="${origin}/#dashboard">${icon('M3 4h18v16H3zM13 4v16M3 13h10M13 10h8')}Dashboard</a>
    <a href="${origin}/#screensaver">${icon('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2')}Screensaver</a>
  </div>`;
  const first = mobile ? home + previews : `<div class="site-home">${home}
    <details><summary aria-label="Home previews">${icon('m6 9 6 6 6-6')}</summary>${previews}</details>
  </div>`;
  return first + link('widgets', '/widgets', 'Widgets') + link('docs', '/docs/', 'Docs') +
    link('updates', '/whats-new', 'What’s new');
}

export function mobileLinks(current, origin = '') {
  return `<div class="site-mobile">${links(current, true, origin)}</div>`;
}

export function navigation(current, { origin = '', sidebar = false } = {}) {
  // Docs already has an accessible mobile drawer. Share it with the article tree.
  const menu = sidebar ? '' : `<details class="site-menu">
    <summary aria-label="Site menu"><span></span><span></span></summary>
    ${mobileLinks(current, origin)}
  </details>`;
  return `<nav class="site-nav" data-page="${current}" aria-label="Site">
    <div class="site-row">
      <a class="site-brand" href="${origin}/" aria-label="idlescreen home">${mark}<span>idle</span>screen</a>
      <div class="site-links">${links(current, false, origin)}</div>
      <a class="site-setup" href="https://idlescreen.app/setup" target="_blank" rel="noopener">Set up a board ${icon('M5 19 19 5M6 5h13v13')}</a>
      ${menu}
    </div>
  </nav>`;
}

export function wireNavigation() {
  const nav = document.querySelector('.site-nav');
  if (!nav) return;
  const close = (event) => {
    const open = nav.querySelector('details[open]');
    if (!open || (event && open.contains(event.target))) return;
    open.open = false;
  };
  document.addEventListener('pointerdown', close);
  document.addEventListener('focusin', (event) => {
    // WebKit can focus the parent scroller between pressing a menu link
    // and dispatching its click. Keep the link mounted for that click.
    if (!event.target.contains(nav)) close(event);
  });
  document.addEventListener('keydown', (event) => {
    const open = nav.querySelector('details[open]');
    if (!open || event.key !== 'Escape') return;
    close();
    open.querySelector('summary').focus();
  });
  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) close();
  });
  window.addEventListener('pagehide', () => close());
  matchMedia('(min-width: 50em)').addEventListener('change', () => close());
}
