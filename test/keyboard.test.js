/**
 * @vitest-environment happy-dom
 *
 * Keyboard and screen-reader parity, walked as journeys.
 *
 * The board is a touch panel first and always, and everything pinned here is
 * the half a finger never sees: Enter and Space on a card, Escape on whatever
 * is on top, focus that follows a keyboard user into a view and back out, and
 * switches that say what they switch. The last block reads the page and the
 * stylesheet as text, the same idiom as viewport.test.js, because the grid's
 * live region and the focus ring are markup and CSS rather than behaviour.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mountCard } from './helpers/board.js';
import { initExpand, setExpandSource, isExpandOpen, closeExpand } from '../site/js/expand.js';
import { openStoryViewer, closeTextViewer } from '../site/js/textviewer.js';
import { renderImageCard, openImageViewer, closeImageViewer } from '../site/js/imageshow.js';
import { initKeyboard, closeTop, topLayer, SCREENS } from '../site/js/keyboard.js';
import { registeredSurfaces, topSurface } from '../site/js/surfaces.js';
import { openEditMode } from '../site/js/edit.js';
import { openSettings, closeSettings, hasUnsavedChanges } from '../site/js/settings/settings.js';
import { normalizeConfig } from '../site/js/config.js';
// The register is only the whole inventory once every owner has loaded.
import '../site/js/screensaver.js';
import '../site/js/widgets/iptv.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), 'utf8');

const key = (el, k, opts = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
  el.dispatchEvent(e);
  return e;
};
// MutationObserver callbacks (the focus hand-back) run after the task.
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// main.js's board: the grid, both screen roots, the engine, and the keyboard.
function board() {
  document.body.innerHTML = `
    <main id="app">
      <section id="grid" class="grid"></section>
      <div id="settings-root"></div>
      <div id="edit-root"></div>
    </main>`;
  const grid = document.querySelector('#grid');
  initExpand(grid);
  initKeyboard(document);
  return grid;
}

// A list card whose build counts how often it ran.
function listCard(grid, title = 'Weather') {
  const card = mountCard({ id: title.toLowerCase(), title }, { w: 4, h: 4 }, { parent: grid });
  const built = [];
  setExpandSource(card.querySelector('.card__body'), () => {
    built.push(1);
    return { title, bodyHtml: '<p class="detail">every row</p>' };
  });
  return { card, built };
}

// An image card on the shared surface every art/photo/APOD/chart card uses.
function imageCard(grid, title = 'Art') {
  const card = mountCard({ id: title.toLowerCase(), title }, { w: 2, h: 4 }, { parent: grid });
  const opened = [];
  renderImageCard(card.querySelector('.card__body'), {
    src: 'https://example.test/starry.jpg',
    alt: 'The Starry Night',
    onOpen: () => {
      opened.push(1);
      // The real viewer, minus the clock strip (there are no caches here).
      openImageViewer({ img: 'https://example.test/starry.jpg', title: 'The Starry Night' }, {}, { strip: false });
    },
  });
  return { card, opened };
}

const viewer = () => document.querySelector('#art-viewer');
const expandView = () => document.querySelector('#expand-view');
const textView = () => document.querySelector('#text-viewer');

beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(() => Promise.resolve());
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
});

afterEach(() => {
  closeExpand();
  closeTextViewer();
  closeImageViewer();
  closeSettings();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Enter and Space open every card that says it is a button', () => {
  it('opens the image viewer from an image card, which has no expand source', async () => {
    const grid = board();
    const { card, opened } = imageCard(grid);
    expect(card.getAttribute('role')).toBe('button');
    expect(card.getAttribute('tabindex')).toBe('0');
    key(card, 'Enter');
    await settle();
    expect(opened).toHaveLength(1);
    expect(viewer().hidden).toBe(false);
  });

  it('opens it on Space too, and Space does not scroll the page', async () => {
    const grid = board();
    const { card, opened } = imageCard(grid);
    const e = key(card, ' ');
    await settle();
    expect(e.defaultPrevented).toBe(true);
    expect(opened).toHaveLength(1);
    expect(viewer().hidden).toBe(false);
  });

  it('opens a list card exactly once', () => {
    const grid = board();
    const { card, built } = listCard(grid);
    key(card, 'Enter');
    expect(isExpandOpen()).toBe(true);
    expect(built).toHaveLength(1);
    // A held key repeats keydown: the view is already up, so nothing restacks.
    key(card, 'Enter', { repeat: true });
    expect(built).toHaveLength(1);
  });

  it('reaches one destination on a card that has both kinds of tap', () => {
    // No card ships both today; the guard that keeps a TAP single (expand.js
    // surfaceOwnsTap) is what keeps a key single too, since a key is a tap.
    const grid = board();
    const { card, opened } = imageCard(grid);
    const built = [];
    setExpandSource(card.querySelector('.card__body'), () => {
      built.push(1);
      return { title: 'Art', bodyHtml: '<p>x</p>' };
    });
    key(card, 'Enter');
    expect(opened).toHaveLength(1);
    expect(built).toHaveLength(0);
    expect(isExpandOpen()).toBe(false);
  });

  it('acts on the card itself, not on a control inside it', () => {
    const grid = board();
    const { card, built } = listCard(grid);
    const inner = document.createElement('button');
    card.querySelector('.card__body').appendChild(inner);
    const e = key(inner, 'Enter');
    expect(e.defaultPrevented).toBe(false);
    expect(built).toHaveLength(0);
  });

  it('opens nothing while Settings or edit mode owns the screen', () => {
    for (const root of ['#settings-root', '#edit-root']) {
      const grid = board();
      const { card, built } = listCard(grid);
      const { card: art, opened } = imageCard(grid);
      document.querySelector(root).innerHTML = '<div class="screen"></div>';
      key(card, 'Enter');
      key(art, 'Enter');
      expect(built, root).toHaveLength(0);
      expect(opened, root).toHaveLength(0);
      expect(isExpandOpen(), root).toBe(false);
    }
  });
});

describe('Escape closes the view on top, and only that one', () => {
  it('closes a story back to the reading list it was opened from', () => {
    const grid = board();
    const { card } = listCard(grid, 'Headlines');
    key(card, 'Enter');
    // A row tap stacks the story view over the list (news-expand.test.js).
    openStoryViewer({ title: 'A story', source: 'Reuters', age: '5m', desc: 'Summary', link: '' });
    expect(topLayer().name).toBe('text viewer');

    key(document.body, 'Escape');
    expect(textView().hidden).toBe(true);
    expect(isExpandOpen()).toBe(true); // the list is still there

    key(document.body, 'Escape');
    expect(isExpandOpen()).toBe(false);
  });

  it('closes the image viewer the way its own tap does', async () => {
    const grid = board();
    const { card } = imageCard(grid);
    key(card, 'Enter');
    await settle();
    key(document.body, 'Escape');
    expect(viewer().hidden).toBe(true);
  });

  it('takes down a surface Settings put up, and leaves Settings open', async () => {
    board();
    await openSettings(normalizeConfig({}), { focus: 'display' });
    const test = document.createElement('div');
    test.className = 'displaytest';
    document.body.appendChild(test);

    key(document.body, 'Escape');
    expect(document.querySelector('.displaytest')).toBeNull();
    expect(document.querySelector('#settings-root .settings')).not.toBeNull();

    key(document.body, 'Escape'); // and then Settings, by its Cancel
    expect(document.querySelector('#settings-root').firstElementChild).toBeNull();
  });

  it('cancels edit mode through its own Cancel button', () => {
    board();
    const onCancel = vi.fn();
    const onDone = vi.fn();
    openEditMode({ layout: [{ id: 'weather', x: 0, y: 0, w: 4, h: 4 }] }, { onCancel, onDone, cellSize: { w: 100, h: 100 } });
    expect(topLayer().name).toBe('edit mode');
    key(document.body, 'Escape');
    expect(document.querySelector('#edit-root').firstElementChild).toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does nothing over the screensaver, which is a mode and not a view', () => {
    board();
    const ambient = document.createElement('section');
    ambient.id = 'ambient';
    document.body.appendChild(ambient);
    expect(topLayer().name).toBe('ambient');
    expect(closeTop()).toBe(false);
    const e = key(document.body, 'Escape');
    expect(e.defaultPrevented).toBe(false);
    expect(ambient.isConnected).toBe(true);
  });

  it('closes one layer per press: a held Escape does not go on to the next', () => {
    const grid = board();
    const { card } = listCard(grid);
    key(card, 'Enter');
    expect(isExpandOpen()).toBe(true);
    key(expandView(), 'Escape', { repeat: true });
    expect(isExpandOpen()).toBe(true);
    key(expandView(), 'Escape');
    expect(isExpandOpen()).toBe(false);
  });

  it('leaves an Escape a control already claimed alone', () => {
    const grid = board();
    const { card } = listCard(grid);
    key(card, 'Enter');
    const claim = (e) => e.preventDefault();
    expandView().addEventListener('keydown', claim, { once: true });
    key(expandView(), 'Escape');
    expect(isExpandOpen()).toBe(true);
  });
});

describe('a view opened from the keyboard holds focus and gives it back', () => {
  it('moves focus into the list view, names it after the card, and returns it', async () => {
    const grid = board();
    const { card } = listCard(grid, 'Weather');
    card.focus();
    key(card, 'Enter');
    const view = expandView();
    expect(view.getAttribute('role')).toBe('dialog');
    expect(view.getAttribute('aria-modal')).toBe('true');
    const labelId = view.getAttribute('aria-labelledby');
    expect(document.getElementById(labelId).textContent).toBe('Weather');
    expect(view.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(view);

    key(view, 'Escape');
    await settle();
    expect(document.activeElement).toBe(card);
    expect(view.hasAttribute('tabindex')).toBe(false); // the next tap-opened view is untouched
  });

  it('does the same for the image viewer, named after the card while it holds focus', async () => {
    const grid = board();
    const { card } = imageCard(grid, 'Art');
    card.focus();
    key(card, 'Enter');
    await settle();
    expect(viewer().getAttribute('role')).toBe('dialog');
    expect(viewer().getAttribute('aria-modal')).toBe('true');
    expect(viewer().getAttribute('aria-label')).toBe('Art');
    expect(document.activeElement).toBe(viewer());

    key(viewer(), 'Escape');
    await settle();
    expect(document.activeElement).toBe(card);
    expect(viewer().getAttribute('aria-label')).toBe('The Starry Night'); // its own name back
  });

  it('gives focus back however the view closes, not only on Escape', async () => {
    const grid = board();
    const { card } = listCard(grid);
    card.focus();
    key(card, 'Enter');
    expect(document.activeElement).toBe(expandView());
    expandView().click(); // "tap anywhere to close"
    await settle();
    expect(document.activeElement).toBe(card);
  });

  it('keeps Tab inside a view with nothing to tab to', () => {
    const grid = board();
    const { card } = listCard(grid);
    card.focus();
    key(card, 'Enter');
    const e = key(expandView(), 'Tab');
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(expandView());
  });

  it('follows a keyboard user into Settings from the gear and back out by Cancel', async () => {
    // main.js's gear handler: open, then followFocus(#gear). The gate is the
    // last input, and the Enter that pressed the gear is a keydown.
    const { followFocus } = await import('../site/js/keyboard.js');
    board();
    const gear = document.createElement('button');
    gear.id = 'gear';
    document.querySelector('#app').appendChild(gear);
    gear.focus();
    key(gear, 'Enter');
    await openSettings(normalizeConfig({}), { focus: 'diag' });
    const panel = document.querySelector('.settings');
    expect(followFocus(gear)).toBe(panel);
    expect(document.activeElement).toBe(panel);
    expect(panel.getAttribute('aria-modal')).toBe('true');

    // Tab wraps inside it rather than walking out to the board behind.
    const e = key(panel, 'Tab', { shiftKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(panel.contains(document.activeElement)).toBe(true);

    key(document.activeElement, 'Escape');
    await settle();
    expect(document.querySelector('#settings-root').firstElementChild).toBeNull();
    expect(document.activeElement).toBe(gear);
  });

  it('leaves a tap-opened view exactly as it was: no focus, no tabindex', () => {
    const grid = board();
    const { card } = listCard(grid);
    card.click();
    expect(isExpandOpen()).toBe(true);
    expect(document.activeElement).not.toBe(expandView());
    expect(expandView().hasAttribute('tabindex')).toBe(false);
  });

  it('does not follow a keyboard user into a view a pointer opened', async () => {
    // The gate is the LAST input. A key pressed earlier does not make the next
    // tap a keyboard activation.
    const { followFocus } = await import('../site/js/keyboard.js');
    const grid = board();
    const { card } = listCard(grid);
    key(document.body, 'Shift');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    card.click();
    expect(followFocus(card)).toBeNull();
    expect(document.activeElement).not.toBe(expandView());
  });
});

describe('Settings switches say what they switch', () => {
  const open = async (section) => {
    board();
    await openSettings(normalizeConfig({}), { focus: section });
    // Panes that import their widget module render once it has loaded, however
    // long that takes: a fixed wait here failed a promote on a slow runner
    // (2026-12-15). Every pane these tests open has at least one switch.
    await vi.waitFor(() => {
      expect(document.querySelector('.settings__pane .toggle'), `no switch on the ${section} pane`).not.toBeNull();
    }, { timeout: 4000, interval: 10 });
  };
  const nameOf = (el) => (el.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();

  it('names the switch and keeps aria-checked in step with the knob', async () => {
    await open('diag');
    const ping = () => document.querySelector('.settings__pane [data-beacon]');
    expect(ping().getAttribute('role')).toBe('switch');
    expect(nameOf(ping())).toBe('Anonymous usage ping');
    expect(ping().getAttribute('aria-checked')).toBe('true');
    expect(ping().classList.contains('is-on')).toBe(true);

    ping().click();
    expect(ping().getAttribute('aria-checked')).toBe('false');
    expect(ping().classList.contains('is-on')).toBe(false);
  });

  it.each(['art', 'news', 'marketsnews', 'sportsnews', 'chart', 'screensaver', 'services', 'njt', 'diag'])(
    'every switch on the %s pane has a name and a checked state that matches it',
    async (section) => {
      await open(section);
      const switches = [...document.querySelectorAll('.settings__pane .toggle')];
      expect(switches.length).toBeGreaterThan(0);
      for (const sw of switches) {
        expect(sw.getAttribute('role')).toBe('switch');
        expect(nameOf(sw), sw.outerHTML).not.toBe('');
        expect(sw.getAttribute('aria-checked')).toBe(String(sw.classList.contains('is-on')));
      }
    },
  );

  // Before the test below, which gives this board a GPU: a yes is kept.
  it('does not let a board without WebGL pick the train, and says what to turn on', async () => {
    const at = async (source) => {
      board();
      await openSettings(normalizeConfig({ screensaver: { source } }), { focus: 'screensaver' });
      await settle();
      return { row: document.querySelector('[data-ss-src="trainnorway"]'), preview: document.querySelector('[data-ss-prev="trainnorway"]'), help: document.querySelector('#ss-train-help') };
    };
    const { row, preview, help } = await at('art');
    expect([row.disabled, preview.disabled]).toEqual([true, true]);
    expect(row.textContent).toContain('needs WebGL');
    expect(help.textContent).toBe('WebGL is disabled on this device. To use the train window, ask an administrator to turn it on in the device settings under WebEngine > Features > WebGL.');
    row.click(); preview.click();
    expect(document.querySelector('.ss-preview')).toBeNull();
    expect(document.querySelector('[data-ss-src="art"]').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelectorAll('.settings__pane .ss-opt :disabled')).toHaveLength(2); // and nothing else
    // Picked already, on a board where it was turned off since: the list marks what shows, and has no options for it.
    const then = await at('trainnorway');
    expect([then.row.disabled, then.row.getAttribute('aria-pressed')]).toEqual([true, 'false']);
    expect(document.querySelector('[data-ss-src="art"]').getAttribute('aria-pressed')).toBe('true');
    expect(hasUnsavedChanges()).toBe(false); // looking changes nothing: WebGL on again, and the train is back
    expect(document.querySelector('[data-ss-light], [data-ss-snow], [data-ss-sway]')).toBeNull();
    document.querySelector('[data-ss-src="clock"]').click();
    expect(document.querySelector('[data-ss-src="clock"]').getAttribute('aria-pressed')).toBe('true');
    // A model that cannot run it at all: nothing to turn on.
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; RoomOS; Cisco Room Navigator) AppleWebKit/537.36' });
    try {
      const never = await at('art');
      expect([never.row.disabled, never.preview.disabled, never.help]).toEqual([true, true, null]);
      expect(never.row.textContent).toContain('not available on this device');
    } finally { vi.unstubAllGlobals(); }
  });

  it('a preview whose pictures did not come promises nothing about the screensaver', async () => {
    let why = null;
    vi.doMock('../site/js/train/engine.js', () => ({ createTrain: async () => null, trainBlocked: () => why }));
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = () => ({ getExtension: () => null, getParameter: () => 'a GPU' });
    const says = async () => {
      board();
      await openSettings(normalizeConfig({ screensaver: { source: 'trainnorway' } }), { focus: 'screensaver' });
      await settle();
      document.querySelector('[data-ss-prev="trainnorway"]').click();
      const text = await vi.waitFor(() => { const t = document.querySelector('.ss-preview').textContent; expect(t).toContain('Tap to close'); return t; });
      document.querySelector('.ss-preview').remove();
      return text;
    };
    try {
      expect(await says()).toBe('Preview unavailable right now. Tap to close.');
      why = 'shader';
      expect(await says()).toContain('will show the Art slideshow instead');
    } finally { HTMLCanvasElement.prototype.getContext = get; vi.doUnmock('../site/js/train/engine.js'); }
  });

  it('turns the train\'s sway off and on again, and keeps nothing of it when on', async () => {
    board();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null, getParameter: () => 'a GPU' });
    await openSettings(normalizeConfig({ screensaver: { source: 'trainnorway' } }), { focus: 'screensaver' });
    await settle();
    expect(document.querySelector('#ss-train-help, .ss-opt :disabled')).toBeNull();
    const sway = () => document.querySelector('.settings__pane [data-ss-sway]');
    const now = () => [sway().getAttribute('aria-checked'), hasUnsavedChanges()];
    expect(now()).toEqual(['true', false]);
    sway().click();
    expect(now()).toEqual(['false', true]);
    sway().click();
    expect(now()).toEqual(['true', false]);
  });

  it('keeps a keyboard user on the control they pressed, though the pane is rebuilt around it', async () => {
    await open('screensaver');
    const row = (id) => document.querySelector(`.settings__pane [data-ss-src="${id}"]`);
    expect(row('clock').tagName).toBe('BUTTON'); // Enter and Space are the browser's
    const before = row('clock');
    key(before, 'Enter');
    before.focus();
    before.click();
    await settle();
    expect(before.isConnected).toBe(false);
    expect(row('clock').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(row('clock'));

    const nav = () => document.querySelector('.settings__nav [data-section="display"]');
    nav().focus();
    nav().click();
    await settle();
    expect(document.activeElement).toBe(nav());
  });

  it('goes to the pane when the control pressed is gone for good', async () => {
    await open('screensaver');
    const pane = document.querySelector('.settings__pane');
    key(document.body, 'Enter');
    document.querySelector('[data-ss-strip]').focus();
    pane.innerHTML = '<button data-other>Next</button>';
    await settle();
    expect(document.activeElement).toBe(pane);
    expect(pane.getAttribute('tabindex')).toBe('-1');
  });

  it('never lands on the next item\'s remove button, where a second Enter would take it too', async () => {
    board();
    await openSettings(normalizeConfig({ substack: { pubs: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }] } }), { focus: 'substack' });
    await settle();
    const chips = () => [...document.querySelectorAll('[data-rm-acct]')];
    const before = chips().length;
    key(chips()[0], 'Enter');
    chips()[0].focus();
    chips()[0].click();
    await settle();
    expect(chips()).toHaveLength(before - 1);
    expect(document.activeElement).toBe(document.querySelector('.settings__pane'));
  });

  it('does not take a picker\'s next step for the one just answered', async () => {
    await open('diag');
    const pane = document.querySelector('.settings__pane');
    pane.innerHTML = '<button data-i="0">BM1</button><button data-i="1">▲</button>';
    key(document.body, 'Enter');
    pane.querySelector('[data-i="0"]').focus();
    pane.innerHTML = '<button data-i="0">Downtown</button><button data-i="1">▲</button>';
    await settle();
    expect(document.activeElement).toBe(pane);
    // A stepper is numbered too, and reads the same after its own press.
    pane.querySelector('[data-i="1"]').focus();
    pane.innerHTML = '<button data-i="0">Downtown</button><button data-i="1">▲</button>';
    await settle();
    expect(document.activeElement).toBe(pane.querySelector('[data-i="1"]'));
  });

  it('moves no focus for a finger', async () => {
    await open('screensaver');
    const clock = document.querySelector('[data-ss-src="clock"]');
    clock.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    clock.focus();
    clock.click();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it('gives every switch on a pane its own label, never a neighbour\'s', async () => {
    await open('chart');
    const ids = [...document.querySelectorAll('.settings__pane .toggle')].map((sw) => sw.getAttribute('aria-labelledby'));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('each layer is the z-index main.css gives it', () => {
  const css = read('../site/css/main.css');
  const zOf = (selector) => {
    const at = css.indexOf(`\n${selector} {`);
    expect(at, `no rule for "${selector}" in main.css`).toBeGreaterThan(-1);
    const m = css.slice(at, css.indexOf('}', at)).match(/z-index:\s*(\d+)/);
    return m ? Number(m[1]) : 0; // no z-index: the auto layer
  };
  // The stylesheet names a surface by its block class, the register by the
  // handle the JS toggles (viewport.test.js pairs the same seven).
  const BLOCK = {
    '#ambient': '.ambient',
    '#art-viewer': '.art-viewer',
    '#expand-view': '.expand',
    '#text-viewer': '.text-viewer',
    '.ss-preview': '.ss-preview',
    '.iptv--full': '.iptv.iptv--full',
    '.displaytest': '.displaytest',
  };
  const raise = (selector) => {
    const el = document.createElement('div');
    if (selector.startsWith('#')) el.id = selector.slice(1);
    else el.className = selector.slice(1).replaceAll('.', ' ');
    document.body.appendChild(el);
    return el;
  };

  it.each(registeredSurfaces())('$name', ({ selector }) => {
    document.body.innerHTML = '';
    raise(selector);
    expect(topSurface().layer).toBe(zOf(BLOCK[selector]));
  });

  it.each(SCREENS)('$name', ({ name, root }) => {
    expect(zOf(name === 'settings' ? '.settings' : '.editor')).toBe(SCREENS.find((s) => s.root === root).layer);
  });
});

describe('the page and the stylesheet', () => {
  it('announces nothing from the grid: the cards rewrite themselves all day', () => {
    const html = read('../site/index.html');
    const grid = html.match(/<section id="grid"[^>]*>/)?.[0];
    expect(grid).toBeTruthy();
    expect(grid).not.toMatch(/aria-live/);
  });

  it('draws the focus ring for :focus-visible only, never plain :focus', () => {
    const css = read('../site/css/main.css').replace(/\/\*[\s\S]*?\*\//g, ' ');
    expect(css).not.toMatch(/:focus(?!-visible)/);
    const ring = css.match(/((?:[^{}]*:focus-visible[^{}]*,?\s*)+)\{([^}]*)\}/);
    expect(ring, 'no :focus-visible rule').not.toBeNull();
    expect(ring[2]).toMatch(/outline:\s*3px solid var\(--accent\)/); // the guide page's ring
    // Every selector in it is a focus-visible one, and the views keyboard.js
    // focuses (tabindex="-1") are not among them.
    for (const sel of ring[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      expect(sel).toMatch(/:focus-visible$/);
      expect(sel).not.toMatch(/tabindex="-1"/);
    }
  });
});

describe('registerSurface keeps its predicate as the third argument', () => {
  // A deploy reaches boards one file at a time. The previous screensaver.js
  // calls registerSurface(name, selector, whileShown); if this file read that
  // function as an options object, the always-mounted #ambient counted as an
  // open overlay and every card tap was refused.
  it('reads a bare function as the predicate, so a hidden surface is not up', async () => {
    const { registerSurface, isOverlayOpen } = await import('../site/js/surfaces.js');
    const el = document.createElement('div');
    el.id = 'legacy-surface';
    el.hidden = true;
    document.body.append(el);
    registerSurface('legacy', '#legacy-surface', (node) => !node.hidden);
    expect(isOverlayOpen()).toBe(false);
    el.hidden = false;
    expect(isOverlayOpen()).toBe(true);
    el.remove();
  });

  it('never stores a non-function predicate (an options object in the old position)', async () => {
    const { registerSurface, isOverlayOpen } = await import('../site/js/surfaces.js');
    registerSurface('legacy', '#legacy-absent', { layer: 9 });
    expect(() => isOverlayOpen()).not.toThrow();
  });
});
