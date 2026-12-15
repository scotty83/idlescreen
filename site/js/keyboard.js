// The board's keyboard, for the people who have one.
//
// Every view on this board was built for a finger on a wall panel, and nothing
// in this module may change what that finger sees or does. It adds what a
// keyboard or screen-reader user needs and a touch board never triggers:
//
//   Escape   closes whichever view is on top, by that view's own close path;
//   focus    a view opened FROM THE KEYBOARD takes focus, keeps Tab inside
//            itself, and hands focus back to whatever opened it on the way out.
//
// The gate on the second is the point. A Board Pro has no keyboard: no keydown
// ever reaches the page, so the last input is never the keyboard and focus is
// never moved on a board. A tap-opened view is left exactly as it always was,
// which is what keeps a stray focus ring or an on-screen keyboard off the
// glass. Card activation (Enter/Space on a card) lives in expand.js, beside the
// click path it hands off to.

import { topSurface } from './surfaces.js';
import { cardName } from './card.js';

// Settings and edit mode are the two screens that cover the board without being
// in the surfaces register, and they stay out of it on purpose: the register
// answers "is anything full screen?" for the tap guards, and these two have a
// guard of their own (expand.js isEditing). They still stack with the
// register's surfaces (the screensaver preview and the display test open OVER
// Settings), so they carry a layer the same way: main.css's z-index for .editor
// and .settings, held to it by test/keyboard.test.js. Escape is their Cancel
// button, clicked, so whatever Cancel does, Escape does.
export const SCREENS = [
  { name: 'edit mode', root: '#edit-root', layer: 50, cancel: '[data-cancel]' },
  { name: 'settings', root: '#settings-root', layer: 40, cancel: '.settings__close' },
];

// The view on top right now, register surfaces and screens alike, or null.
// Each screen fills its root while open and empties it on the way out, so a
// child element there IS the screen (the signal isEditing reads too).
export function topLayer(doc = document) {
  let top = topSurface(doc);
  for (const { name, root, layer, cancel } of SCREENS) {
    const el = doc.querySelector(root)?.firstElementChild;
    if (!el || (top && top.layer >= layer)) continue;
    top = { name, el, layer, close: () => el.querySelector(cancel)?.click(), isUp: () => el.isConnected };
  }
  return top;
}

// Escape's whole job: the top view comes down, and only that one. A top view
// with no close of its own (ambient, which is a mode and not a view) ends it
// there: Escape never reaches past it to shut something nobody can see.
export function closeTop(doc = document) {
  const top = topLayer(doc);
  if (!top?.close) return false;
  top.close(top.el);
  return true;
}

// Which kind of input came last. Starts as the pointer, because that is what a
// board is, and only a real keydown changes it.
let lastInput = 'pointer';
export const keyboardDriven = () => lastInput === 'keyboard';

// One document, wired once: a fresh test board re-inits on the same document.
const wired = new WeakSet();

export function initKeyboard(doc = document) {
  if (wired.has(doc)) return;
  wired.add(doc);
  // Capture phase, so the answer is already current when any handler below
  // (a card's Enter, the gear's click) asks it.
  doc.addEventListener('keydown', () => { lastInput = 'keyboard'; }, true);
  doc.addEventListener('pointerdown', () => { lastInput = 'pointer'; }, true);
  // Bubble phase, so a control that owns its own Escape can claim it first by
  // calling preventDefault.
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    // One press, one layer: a held key auto-repeats, and the repeat would go on
    // to cancel Settings (and its unsaved changes) under the preview it closed.
    if (e.repeat) return;
    if (e.defaultPrevented) return;
    if (closeTop(doc)) e.preventDefault();
  });
}

// What Tab may land on inside a view.
const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

// Views currently holding focus for a keyboard user. One session per view, so
// a second activation cannot stack a second watcher on it.
const holding = new WeakSet();

// After a keyboard activation: whatever view is now on top takes focus, keeps
// Tab inside itself, and gives focus back to `opener` when it goes away, by
// whichever path (Escape, a click, its idle timer, Save). Returns the view it
// took focus into, or null when it did nothing.
//
// `keyboard` defaults to the last-input gate above; expand.js passes true from
// inside its own keydown handler. Everything this adds is taken back when the
// view closes, so the next tap-opened view is the same element it always was.
export function followFocus(opener, { keyboard = keyboardDriven() } = {}) {
  const doc = opener?.ownerDocument ?? document;
  const top = keyboard ? topLayer(doc) : null;
  if (!top || holding.has(top.el)) return null;
  const { el } = top;
  holding.add(el);
  const undo = [];

  // Focusable by script only: tabindex -1 keeps the view itself out of the Tab
  // order, and main.css draws no ring on it.
  if (!el.hasAttribute('tabindex')) {
    el.setAttribute('tabindex', '-1');
    undo.push(() => el.removeAttribute('tabindex'));
  }
  // The view is named after the card that opened it. The expand view already
  // names itself from the same title (aria-labelledby wins over this anyway);
  // the image viewer otherwise names itself after the picture.
  const name = opener?.matches?.('.card') ? cardName(opener) : '';
  if (name) {
    const prev = el.getAttribute('aria-label');
    el.setAttribute('aria-label', name);
    undo.push(() => (prev === null ? el.removeAttribute('aria-label') : el.setAttribute('aria-label', prev)));
  }

  // aria-modal says the board behind is out of reach, so Tab has to agree. A
  // view with nothing to tab to holds focus on itself (the lightbox idiom in
  // info.js); one with controls (Settings, the editor) wraps at either end.
  const trap = (e) => {
    if (e.key !== 'Tab') return;
    const items = [...el.querySelectorAll(TABBABLE)].filter((n) => !n.disabled && !n.closest('[hidden]'));
    const first = items[0];
    const last = items[items.length - 1];
    const at = doc.activeElement;
    if (!items.length) {
      e.preventDefault();
      el.focus({ preventScroll: true });
    } else if (e.shiftKey && (at === first || at === el)) {
      e.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus({ preventScroll: true });
    }
  };
  el.addEventListener('keydown', trap);
  undo.push(() => el.removeEventListener('keydown', trap));

  // The way out is whatever the view's own close does to it: `hidden` for the
  // shared overlays, a class for live video, removal for everything built on
  // demand (Settings and the editor empty their roots). Watching the element
  // and its parent sees all three without any close path having to report in.
  const watch = new MutationObserver(() => {
    if (top.isUp()) return;
    watch.disconnect();
    holding.delete(el);
    for (const fn of undo) fn();
    // Only when focus has nowhere better to be: still on the closed view, on a
    // node that left with it, or dropped to the body.
    const at = doc.activeElement;
    const lost = !at || at === doc.body || el.contains(at) || !at.isConnected;
    if (lost && opener?.isConnected) opener.focus({ preventScroll: true });
  });
  watch.observe(el, { attributes: true, attributeFilter: ['hidden', 'class'] });
  if (el.parentNode) watch.observe(el.parentNode, { childList: true });

  el.focus({ preventScroll: true });
  return el;
}
