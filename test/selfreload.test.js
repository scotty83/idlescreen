/**
 * @vitest-environment happy-dom
 *
 * The board's own reloads (selfreload.js): the nightly one and the one after a
 * redeploy. main.js cannot be imported under test, so the decisions live in
 * the module and are driven here on fake timers: held while someone is working
 * in Settings or the editor, never into a dead network, and only ever once.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createSelfReload, msUntilNightlyReload, NIGHTLY_SPREAD_MS,
  ACTIVE_MS, HOLD_RECHECK_MS, PROBE_RETRY_MS, ACTIVITY_EVENTS,
} from '../site/js/selfreload.js';

const MIN = 60 * 1000;

// A board with the page's controls swapped for observable ones. `busy` and
// `online` are flipped by the test; `target` is a plain EventTarget so the
// activity listeners are the module's alone.
function board({ busy = false, online = true } = {}) {
  const state = { busy, online };
  const reload = vi.fn();
  const probe = vi.fn(async () => {
    if (!state.online) throw new Error('offline');
    return { version: 'x' };
  });
  const target = new EventTarget();
  const self = createSelfReload({ reload, probe, busy: () => state.busy, target });
  const touch = (type = 'pointerdown') => target.dispatchEvent(new Event(type));
  return { state, reload, probe, target, self, touch };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('createSelfReload', () => {
  it('reloads once the site answers, and only once however often it is asked', async () => {
    const b = board();
    b.self.request();
    b.self.request(); // the 4 AM timer and a redeploy landing together
    await vi.advanceTimersByTimeAsync(0);
    expect(b.probe).toHaveBeenCalledTimes(1);
    expect(b.reload).toHaveBeenCalledTimes(1);
    b.self.request(); // asked again after the reload was called
    await vi.advanceTimersByTimeAsync(24 * 60 * MIN);
    expect(b.reload).toHaveBeenCalledTimes(1);
    expect(b.probe).toHaveBeenCalledTimes(1);
  });

  it('answers a request at once, so the version poll is never stuck behind a held reload', () => {
    const b = board({ busy: true });
    b.touch();
    expect(b.self.request()).toBeUndefined();
    expect(b.self.pending()).toBe(true);
    expect(b.reload).not.toHaveBeenCalled();
  });

  it('holds while Settings is open and someone is using it, rechecking every minute', async () => {
    const b = board({ busy: true });
    b.touch();
    b.self.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(b.probe).not.toHaveBeenCalled(); // held before the network is even asked
    // Keep working for half an hour: the reload waits the whole time.
    for (let i = 0; i < 30; i++) {
      await vi.advanceTimersByTimeAsync(HOLD_RECHECK_MS);
      b.touch(ACTIVITY_EVENTS[i % ACTIVITY_EVENTS.length]);
    }
    expect(b.reload).not.toHaveBeenCalled();
    // Closing Settings frees it at the next recheck.
    b.state.busy = false;
    await vi.advanceTimersByTimeAsync(HOLD_RECHECK_MS);
    expect(b.reload).toHaveBeenCalledTimes(1);
  });

  it('lets an abandoned Settings go after 10 quiet minutes', async () => {
    const b = board({ busy: true });
    b.touch();
    b.self.request();
    await vi.advanceTimersByTimeAsync(ACTIVE_MS - 2 * MIN);
    expect(b.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * MIN + HOLD_RECHECK_MS);
    expect(b.reload).toHaveBeenCalledTimes(1);
  });

  it('does not hold for an open Settings nobody has touched in 10 minutes', async () => {
    const b = board({ busy: true });
    b.touch();
    await vi.advanceTimersByTimeAsync(ACTIVE_MS + 1);
    b.self.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(b.reload).toHaveBeenCalledTimes(1);
  });

  it('does not hold for touches with Settings and the editor closed', async () => {
    const b = board();
    b.touch();
    b.self.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(b.reload).toHaveBeenCalledTimes(1);
  });

  it('counts the page\'s first 10 minutes as active, for an editor reopened by a save', async () => {
    const b = board({ busy: true }); // no touch yet on this page
    b.self.request();
    await vi.advanceTimersByTimeAsync(ACTIVE_MS - MIN);
    expect(b.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(b.reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads into a dead network: it keeps the page and tries again every 5 minutes', async () => {
    const b = board({ online: false });
    b.self.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(b.probe).toHaveBeenCalledTimes(1);
    expect(b.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PROBE_RETRY_MS - 1);
    expect(b.probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(b.probe).toHaveBeenCalledTimes(2);
    // A long outage: still trying, still not reloading.
    await vi.advanceTimersByTimeAsync(10 * PROBE_RETRY_MS);
    expect(b.probe).toHaveBeenCalledTimes(12);
    expect(b.reload).not.toHaveBeenCalled();
    b.state.online = true;
    await vi.advanceTimersByTimeAsync(PROBE_RETRY_MS);
    expect(b.reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(b.probe).toHaveBeenCalledTimes(13);
  });

  it('checks the hold again once the probe answers', async () => {
    let answer;
    const reload = vi.fn();
    const state = { busy: false };
    const target = new EventTarget();
    const self = createSelfReload({
      reload, busy: () => state.busy, target,
      // The first probe hangs until the test answers it; later ones answer at once.
      probe: () => (answer === undefined ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve({})),
    });
    self.request();
    await vi.advanceTimersByTimeAsync(0);
    // Someone opens Settings while the probe is out.
    state.busy = true;
    target.dispatchEvent(new Event('pointerdown'));
    answer({ version: 'x' });
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();
    state.busy = false;
    await vi.advanceTimersByTimeAsync(HOLD_RECHECK_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('hears every activity event, captured and passive', () => {
    const add = vi.fn();
    createSelfReload({ reload: vi.fn(), target: { addEventListener: add, removeEventListener() {} } });
    expect(add.mock.calls.map(([type]) => type)).toEqual(['pointerdown', 'keydown', 'input', 'wheel']);
    for (const [, , opts] of add.mock.calls) expect(opts).toEqual({ capture: true, passive: true });
  });

  it('cancel stops a pending reload and its listeners', async () => {
    const b = board({ online: false });
    b.self.request();
    await vi.advanceTimersByTimeAsync(0);
    b.self.cancel();
    b.state.online = true;
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(b.reload).not.toHaveBeenCalled();
    expect(b.probe).toHaveBeenCalledTimes(1);
  });

  it('reads Settings and the editor from the page by default (expand.js isEditing)', async () => {
    document.body.innerHTML = '<div id="settings-root"><div class="settings"></div></div><div id="edit-root"></div>';
    const reload = vi.fn();
    const self = createSelfReload({ reload, probe: async () => ({}) });
    document.querySelector('#settings-root').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    self.request();
    await vi.advanceTimersByTimeAsync(HOLD_RECHECK_MS);
    expect(reload).not.toHaveBeenCalled();
    document.querySelector('#settings-root').innerHTML = ''; // Settings closed
    await vi.advanceTimersByTimeAsync(HOLD_RECHECK_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    self.cancel();
  });

  it('probes version.json past every cache by default', async () => {
    const fetch = vi.fn(async () => new Response('{"version":"x"}', { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    try {
      const reload = vi.fn();
      const self = createSelfReload({ reload, busy: () => false });
      self.request();
      await vi.advanceTimersByTimeAsync(0);
      expect(String(fetch.mock.calls[0][0])).toMatch(/^version\.json\?bust=\d+$/);
      expect(reload).toHaveBeenCalledTimes(1);
      self.cancel();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// Every board used to reload at 04:00:00 local, and so to boot together too.
describe('the nightly reload', () => {
  const landsAt = (now, seed) => new Date(now.getTime() + msUntilNightlyReload({ now, random: () => seed }));

  it('lands in the half hour from 4 AM, at a different moment on each board', () => {
    const evening = new Date(2026, 11, 21, 22, 15);
    const four = new Date(2026, 11, 22, 4, 0, 0).getTime();
    expect(landsAt(evening, 0).getTime()).toBe(four);
    expect(landsAt(evening, 0.5).getTime()).toBe(four + 15 * MIN);
    expect(landsAt(evening, 0.2).getTime()).not.toBe(landsAt(evening, 0.8).getTime());
    expect(landsAt(evening, 0.999999).getTime()).toBeLessThan(four + NIGHTLY_SPREAD_MS);
    expect(NIGHTLY_SPREAD_MS).toBe(30 * MIN);
  });

  it('is tonight\'s for a board started after midnight', () => {
    expect(landsAt(new Date(2026, 11, 22, 1, 0), 0.5)).toEqual(new Date(2026, 11, 22, 4, 15));
  });

  it('does not come round again the same night, for a page it has just brought up', () => {
    for (const booted of [new Date(2026, 11, 22, 4, 0, 0), new Date(2026, 11, 22, 4, 12)]) {
      expect(landsAt(booted, 0.5)).toEqual(new Date(2026, 11, 23, 4, 15));
    }
  });
});

describe('main.js sends both of its reloads through selfreload.js', () => {
  it('keeps no direct location.reload() in startSelfHealing but the watchdog', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const main = readFileSync(resolve(process.cwd(), 'site/js/main.js'), 'utf8');
    const healing = main.slice(main.indexOf('function startSelfHealing'), main.indexOf('function startRuntime'));
    expect(healing).toMatch(/setTimeout\(\(\) => selfReload\.request\(\), msUntilNightlyReload\(\)\)/);
    expect(healing).toMatch(/cancels\.push\(\(\) => clearTimeout\(nightly\)\)/);
    expect(healing).toMatch(/v\.version !== bootVersion\) selfReload\.request\(\)/);
    // The watchdog is the one reload left direct here.
    expect(healing.match(/location\.reload\(\)/g)).toHaveLength(1);
  });
});
