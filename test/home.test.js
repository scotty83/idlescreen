/** @vitest-environment happy-dom */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEMO_NOW_MS, DEMO_VMS } from '../site/demo/fixtures.js';
import { navigation } from '../site/js/navigation.js';

const $ = (selector) => document.querySelector(selector);
const tap = (selector) => $(selector).click();
let resizePage;

beforeAll(async () => {
  // The site build supplies these constants. Give this test its own copy of
  // the fixtures, just like the bundle, and avoid running the animation loop.
  vi.useFakeTimers();
  vi.stubGlobal('DEMO_NOW_MS', DEMO_NOW_MS);
  vi.stubGlobal('ORBIT_FIXTURES', structuredClone(DEMO_VMS));
  vi.stubGlobal('ORBIT_ART', { title: 'A Mild Breeze on a Fine Day' });
  const html = readFileSync('frontdoor/index.html', 'utf8').replace('<!-- site navigation -->', navigation('home'));
  document.body.innerHTML = html.split('<body>')[1].split('</body>')[0];
  Object.defineProperties($('#experience'), {
    clientWidth: { value: 728, writable: true },
    clientHeight: { value: 690, writable: true },
  });
  Object.defineProperty($('#runway'), 'offsetHeight', { get: () => 4.25 * $('#experience').clientHeight });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback) {
        this.callback = callback;
      }
      observe(element) {
        if (element.id === 'experience') resizePage = this.callback;
      }
    },
  );
  $('#tide').getContext = () => ({
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    arc() {},
    fill() {},
  });
  await import('../frontdoor/home.js');
  tap('#motion');
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('public interactive preview', () => {
  it('keeps paging keys on the scroller and preserves the scene across rotation', () => {
    const page = $('#experience');
    expect(document.activeElement).toBe(document.body);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    expect(document.activeElement).toBe(page);
    $('#gather').focus();
    tap('#gather');
    expect(document.activeElement).toBe(page);
    page.scrollTop = 1.28 * page.clientHeight;
    page.onscroll();
    page.clientHeight = 390;
    resizePage();
    expect(page.scrollTop / page.clientHeight).toBeCloseTo(1.28);
    page.scrollTop = $('#runway').offsetHeight + 75;
    page.onscroll();
    page.clientHeight = 690;
    resizePage();
    expect(page.scrollTop - $('#runway').offsetHeight).toBeCloseTo(75);
    page.scrollTop = 1.28 * page.clientHeight;
    page.onscroll();
  });

  it('closes preview menus and jumps to the selected scene even on a repeat visit', async () => {
    const menu = $('.site-home details');
    menu.open = true;
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(menu.querySelector('summary'));

    const page = $('#experience');
    for (const hash of ['#dashboard', '#dashboard', '#screensaver']) {
      page.scrollTop = 0;
      menu.open = true;
      page.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(menu.open).toBe(true);
      tap('.site-home a[href="/' + hash + '"]');
      expect(menu.open).toBe(false);
      expect(location.hash).toBe(hash);
      expect(page.scrollTop / page.clientHeight).toBeCloseTo(hash === '#dashboard' ? 1.28 : 2.79);
    }
    tap('.site-brand');
    expect(location.hash).toBe('');
    expect(page.scrollTop).toBe(0);
    tap('.site-menu a[href="/#dashboard"]');
    await vi.advanceTimersByTimeAsync(1);
    page.onscroll();
  });

  it('keeps the preview actions inside the app dialog when opened by keyboard', async () => {
    const card = $('#panels .card--markets');
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.advanceTimersByTimeAsync(1);
    const dialog = $('#expand-view');
    expect(dialog.contains($('#magnify'))).toBe(true);
    expect(dialog.contains($('#closePreview'))).toBe(true);
    for (const ticker of ['ANT', 'NVDA', 'AAPL', 'META', 'SPCX', 'CSCO', 'AMZN', 'TSLA']) {
      expect(dialog.textContent.split(ticker)).toHaveLength(2);
    }
    tap('#magnify');
    expect(dialog.hidden).toBe(false);
    tap('#closePreview');
    await vi.advanceTimersByTimeAsync(1);
    expect(dialog.hidden).toBe(true);
    expect(document.activeElement).toBe(card);
  });

  it('switches layouts without an edit overlay when motion is paused', () => {
    for (const [name, widget] of [
      ['New York', 'subway'],
      ['Discover', 'art'],
      ['Daily', 'services'],
    ]) {
      [...document.querySelectorAll('#presets button')].find((b) => b.textContent === name).click();
      expect($('#editPreview')).toBeNull();
      expect($('#panels .card--' + widget)).toBeTruthy();
      expect($('#panels').inert).toBe(false);
    }
  });

  it('holds the phone editor in two columns and mounts the next dashboard only at reveal', () => {
    const page = $('#experience');
    const panels = $('#panels');
    const animations = [];
    const animate = vi.spyOn(Element.prototype, 'animate').mockImplementation(function () {
      const animation = { target: this, cancel() {} };
      animations.push(animation);
      return animation;
    });
    const finish = (target) => animations.findLast((a) => a.target === target).onfinish();
    const { clientWidth, clientHeight } = page;
    try {
      page.clientWidth = 402;
      page.clientHeight = 663;
      resizePage();
      tap('#motion');
      tap('#presets button:nth-child(2)');
      const editor = $('#editPreview');
      const cells = [...editor.querySelectorAll('.editor__cell')];
      expect(cells).toHaveLength(6);
      const columns = cells.map((cell) => cell.style.transform.split(',')[0]);
      expect(new Set(columns).size).toBe(2);
      expect(columns.filter((x) => x === columns[0])).toHaveLength(3);
      finish(panels);
      expect(panels.hidden).toBe(true);
      expect($('#panels .card--subway')).toBeNull();
      finish(editor);
      expect(panels.hidden).toBe(false);
      expect($('#panels .card--subway')).toBeTruthy();
      finish(editor);
      expect($('#editPreview')).toBeNull();
      expect(panels.inert).toBe(false);

      tap('#presets button:last-child');
      finish(panels);
      page.onscroll();
      expect($('#editPreview')).toBeNull();
      expect($('#panels .card--art')).toBeTruthy();
      expect(panels.hidden).toBe(false);
      expect(panels.inert).toBe(false);
    } finally {
      if (!page.classList.contains('paused')) tap('#motion');
      tap('#presets button:first-child');
      page.clientWidth = clientWidth;
      page.clientHeight = clientHeight;
      resizePage();
      animate.mockRestore();
    }
  });

  it('labels the sample events with their date and closes the image viewer on demand', async () => {
    tap('#presets button:last-child');
    tap('#panels .card--history');
    await vi.advanceTimersByTimeAsync(1);
    expect($('#expand-view .expand__note').textContent).toBe('July 2');
    tap('#closePreview');
    await vi.advanceTimersByTimeAsync(1);
    for (const id of ['art', 'apod']) {
      tap('#panels .card--' + id);
      await vi.advanceTimersByTimeAsync(1);
      expect(document.querySelectorAll('#art-viewer .closeImage')).toHaveLength(1);
      tap('#art-viewer .closeImage');
      await vi.advanceTimersByTimeAsync(1);
      expect($('#art-viewer').hidden).toBe(true);
      expect($('#experience').inert).toBe(false);
    }
    tap('#presets button:first-child');
  });

  it('offers five screensavers and aligns every blue arc with its hour hand', () => {
    expect(Array.from(document.querySelectorAll('#saverChoices button'), (b) => b.getAttribute('aria-label'))).toEqual([
      'World clocks', 'Clock + world times', 'Art', 'Landscapes', 'Train window: Norway',
    ]);
    const dials = document.querySelectorAll('#cities .cf-dial');
    expect(dials).toHaveLength(5);
    for (const dial of dials) {
      const arc = dial.querySelector('.dayArc');
      const angle = Number(
        dial
          .querySelector('polygon')
          .getAttribute('transform')
          .match(/rotate\((\S+)/)[1],
      );
      const end =
        (parseFloat(arc.getAttribute('stroke-dasharray')) / Number(arc.getAttribute('pathLength'))) * 360;
      expect(end).toBeCloseTo(angle);
    }
  });

  it('keeps a still train preview until motion is enabled and reuses the recording in full screen', () => {
    const page = $('#experience');
    page.scrollTop = 2.79 * page.clientHeight;
    page.onscroll();
    tap('#saverChoices button:nth-child(2)');
    expect($('#legend').textContent).toContain('Local time');
    tap('#saverChoices button:nth-child(3)');
    expect($('#legend').textContent).toContain('Sample data');
    tap('#saverChoices button:last-child');
    const video = $('#saverStage video');
    expect(video.poster).toContain('norway.webp');
    expect(video.hasAttribute('src')).toBe(false);
    expect(video.muted && video.loop && video.playsInline).toBe(true);
    const play = vi.spyOn(video, 'play').mockResolvedValue();
    const pause = vi.spyOn(video, 'pause');
    tap('#motion');
    expect(play).toHaveBeenCalled();
    expect(video.src).toContain('norway.mp4');
    tap('#saverExpand');
    expect($('#saverBoard video')).toBe(video);
    tap('#saverDialog button');
    expect($('#saverStage video')).toBe(video);
    tap('#motion');
    expect(pause).toHaveBeenCalled();
    tap('#saverChoices button:first-child');
    expect(video.isConnected).toBe(false);
  });
});
