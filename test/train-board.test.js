/**
 * @vitest-environment happy-dom
 *
 * What a board can take of the train window, and what it remembers of that.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { trainBarred, trainLacks, largePictures, ridePace } from '../site/js/train/board.js';

const DAY = 86400000;
const board = (model, more = {}) => vi.stubGlobal('navigator', { userAgent: `Mozilla/5.0 (Linux; RoomOS; Cisco ${model}) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/6.10.3 Chrome/134.0.6998.208 Safari/537.36`, ...more });

let kept;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28) });
  kept = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('which boards', () => {
  it('leaves out the Room Navigator, and no other model', () => {
    board('Room Navigator');
    expect(trainBarred()).toBe(true);
    for (const model of ['Board Pro 55', 'Board Pro 55 G2', 'Desk Pro G2', 'Desk Mini', 'Desk', 'Board Pro 75 G3']) { board(model); expect(trainBarred(), model).toBe(false); }
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh) Room Navigator' });
    expect(trainBarred()).toBe(false);
  });

  it('says what a board lacks, asking again until it lacks nothing, and holds on to no context', () => {
    let gives = null, asked = 0, let_go = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => { asked++; return gives; });
    const gpu = (name) => ({ RENDERER: 1, getParameter: () => name, getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext: () => { let_go++; } } : null) });
    try {
      board('Room Navigator');
      expect([trainLacks(), asked]).toEqual(['model', 0]);
      board('Board Pro 55 G2');
      expect(trainLacks()).toBe('no WebGL2');
      gives = gpu('Google SwiftShader');
      expect([trainLacks(), let_go]).toEqual(['software rendering', 1]);
      gives = gpu('ANGLE (NVIDIA Tegra)');
      expect([trainLacks(), let_go, asked]).toEqual([null, 2, 3]);
      expect([trainLacks(), asked]).toEqual([null, 3]);
    } finally { vi.restoreAllMocks(); }
  });

  it('opens the large pictures only on a dense screen with the memory for them', () => {
    vi.stubGlobal('innerWidth', 1920);
    const at = (devicePixelRatio, deviceMemory) => { vi.stubGlobal('devicePixelRatio', devicePixelRatio); board('Board', { deviceMemory }); return largePictures(); };
    expect([at(2, 8), at(2, undefined), at(2, 4), at(1.5, 4), at(1, 8)]).toEqual([true, true, false, false, false]);
  });
});

describe('the pace it remembers', () => {
  const recallPace = sharp => ridePace(sharp).first;
  const rememberPace = (sharp, step) => ridePace(sharp).remember(step);
  const healthyPace = (sharp, step) => ridePace(sharp).healthy(step);

  it('starts from the top on a board that never had to give way', () => {
    expect(recallPace(1.25)).toBe(0);
  });

  it('keeps the last step for a day, then has another try from the top', () => {
    rememberPace(1.25, 1); rememberPace(1.25, 2);
    expect(recallPace(1.25)).toBe(2);
    vi.advanceTimersByTime(DAY - 1000);
    expect(recallPace(1.25)).toBe(2);
    vi.advanceTimersByTime(2000);
    expect(recallPace(1.25)).toBe(0);
  });

  it('keeps it for a week once that try ended as low', () => {
    rememberPace(1.25, 2);
    vi.advanceTimersByTime(DAY + 1);
    rememberPace(1.25, 1); // on the way down again
    rememberPace(1.25, 2);
    vi.advanceTimersByTime(6 * DAY);
    expect(recallPace(1.25)).toBe(2);
    vi.advanceTimersByTime(DAY);
    expect(recallPace(1.25)).toBe(0);
    rememberPace(1.25, 1); rememberPace(1.25, 2); // and the week after
    vi.advanceTimersByTime(6 * DAY);
    expect(recallPace(1.25)).toBe(2);
  });

  it('keeps it for a day only, where the second try went better', () => {
    rememberPace(1.25, 3);
    vi.advanceTimersByTime(DAY + 1);
    rememberPace(1.25, 1);
    vi.advanceTimersByTime(DAY + 1);
    expect(recallPace(1.25)).toBe(0);
  });

  it('tries the new terrain at full resolution but preserves deeper legacy reductions and refusals', () => {
    for (const [sharp, step, expected] of [[1.25, 1, 0], [1.25, 2, 3], [1.25, 5, 6], [1, 1, 1], [1, 4, 4], [1.25, 6, 0], [1.5, 1, 1], [1.5, 2, 0], [1.5, 6, 7]]) {
      kept.set('sgn.trainpace', JSON.stringify({ sharp, step, at: Date.now(), days: 7, before: step }));
      expect(recallPace(sharp)).toBe(expected);
    }
  });

  it('versions a migrated hold on a screen with no new intermediate step', () => {
    kept.set('sgn.trainpace', JSON.stringify({ sharp: 1.125, step: 1, at: Date.now(), days: 1 }));
    ridePace(1.125).healthy(1);
    expect(recallPace(1.125)).toBe(1);
    vi.advanceTimersByTime(DAY / 24);
    expect(recallPace(1.125)).toBe(0);
  });

  it('forgets expired failures after a day and ignores unknown versions', () => {
    rememberPace(1.25, 1);
    vi.advanceTimersByTime(2 * DAY);
    rememberPace(1.25, 1);
    vi.advanceTimersByTime(DAY);
    expect(recallPace(1.25)).toBe(0);
    kept.set('sgn.trainpace.2', JSON.stringify({ version: 3, sharp: 1.25, step: 1, at: Date.now(), days: 1 }));
    expect(recallPace(1.25)).toBe(0);
  });

  it.each([1, 2])('retires a step %i hold after a successful retry without escalating a later drop', step => {
    const first = ridePace(1.25);
    first.remember(step);
    first.healthy(step);
    vi.advanceTimersByTime(DAY / 24);
    const retry = ridePace(1.25);
    expect(retry.first).toBe(step - 1);
    retry.healthy(retry.first);
    const next = ridePace(1.25);
    expect(next.first).toBe(step - 1);
    next.healthy(next.first);
    expect(recallPace(1.25)).toBe(step - 1);
    vi.advanceTimersByTime(DAY);
    rememberPace(1.25, step);
    vi.advanceTimersByTime(DAY);
    expect(recallPace(1.25)).toBe(0);
  });

  it('keeps old indices separate in case of rollback', () => {
    const old = JSON.stringify({ sharp: 1.25, step: 1, at: Date.now(), days: 7 });
    kept.set('sgn.trainpace', old);
    ridePace(1.25).remember(5);
    expect(kept.get('sgn.trainpace')).toBe(old);
    expect(recallPace(1.25)).toBe(5);
  });

  it('tries one higher step on a later ride after sustained good pacing and an hour to cool down', () => {
    rememberPace(1.25, 2);
    healthyPace(1.25, 2);
    expect(recallPace(1.25)).toBe(2);
    vi.advanceTimersByTime(DAY / 24 + 1);
    expect(recallPace(1.25)).toBe(1);
    rememberPace(1.25, 2);
    healthyPace(1.25, 2);
    vi.advanceTimersByTime(DAY / 24 + 1);
    expect(recallPace(1.25)).toBe(2);
    vi.advanceTimersByTime(20 * DAY);
    rememberPace(1.25, 1);
    healthyPace(1.25, 1);
    vi.advanceTimersByTime(DAY / 24 + 1);
    expect(recallPace(1.25)).toBe(0);
  });

  it('does not count another slowdown on the same long ride as a failed retry', () => {
    const ride = ridePace(1.25);
    ride.remember(1);
    ride.healthy(1);
    vi.advanceTimersByTime(2 * DAY / 24);
    ride.remember(2);
    vi.advanceTimersByTime(DAY + 1);
    expect(recallPace(1.25)).toBe(0);
  });

  it('keeps lower quality and terminal holds even after a healthy stretch', () => {
    for (const [sharp, step] of [[1.25, 3], [1, 1], [1.25, 6]]) {
      rememberPace(sharp, step);
      healthyPace(sharp, step);
      vi.advanceTimersByTime(DAY / 24 + 1);
      expect(recallPace(sharp)).toBe(step);
    }
  });

  it('is for this screen only, and does without storage or a sound clock', () => {
    rememberPace(1.25, 2);
    expect(recallPace(1)).toBe(0);
    vi.setSystemTime(Date.UTC(2020, 0, 1)); // a clock not set yet
    expect(recallPace(1.25)).toBe(0);
    for (const junk of ['{', 'null', '{"sharp":1.25}', '{"sharp":1.25,"step":"2","at":0,"days":1}']) { kept.set('sgn.trainpace.2', junk); expect(recallPace(1.25)).toBe(0); }
    vi.stubGlobal('localStorage', undefined);
    expect(() => rememberPace(1.25, 2)).not.toThrow();
    expect(recallPace(1.25)).toBe(0);
  });
});

describe('a board that loses the page under the train', () => {
  const MINUTE = 60000;
  // What a page is told that opens now.
  const opens = async () => {
    const at = Date.now();
    vi.stubGlobal('performance', { now: () => Date.now() - at });
    vi.resetModules();
    return import('../site/js/train/board.js');
  };
  const dies = async (after, away = 20000) => { // a run that ends with its page, and the page after it
    const page = await opens();
    page.beginRun();
    vi.advanceTimersByTime(after);
    const back = Date.now() + away;
    vi.clearAllTimers(); // which turns the clock back as well
    vi.setSystemTime(back);
  };

  it('counts what ends early and comes straight back, and gives it a day off after three', async () => {
    expect((await opens()).trainFalls()).toBe(0);
    for (const n of [1, 2, 3]) { await dies(40000); expect((await opens()).trainFalls()).toBe(n); }
    vi.setSystemTime(Date.now() + DAY + MINUTE);
    expect((await opens()).trainFalls()).toBe(0);
  });

  it('keeps smaller pictures after a healthy ride without carrying an old failure into a new streak', async () => {
    await dies(40000);
    await dies(6 * MINUTE);
    vi.advanceTimersByTime(3 * 60 * MINUTE);
    expect((await opens()).trainFalls()).toBe(1); // still avoid 4K
    for (const n of [1, 2, 3]) {
      await dies(40000, 10000);
      expect((await opens()).trainFalls()).toBe(n);
    }
  });

  it('allows a 4K retry after one interruption and five visible minutes on a Desk Pro G2', async () => {
    vi.stubGlobal('innerWidth', 1920);
    vi.stubGlobal('devicePixelRatio', 2);
    board('Desk Pro G2', { deviceMemory: 8 });
    const tab = new EventTarget();
    vi.stubGlobal('document', tab);
    await dies(40000);
    const page = await opens(), stop = page.beginRun();
    expect(page.largePictures()).toBe(false);
    vi.advanceTimersByTime(4 * MINUTE);
    tab.hidden = true;
    tab.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(6 * MINUTE);
    tab.hidden = false;
    tab.dispatchEvent(new Event('visibilitychange'));
    expect(page.largePictures()).toBe(false);
    vi.advanceTimersByTime(MINUTE);
    stop();
    expect(page.largePictures()).toBe(true);
    const next = await opens();
    tab.hidden = true;
    const end = next.beginRun();
    expect(next.largePictures()).toBe(false);
    end();
    tab.hidden = false;
    expect(next.largePictures()).toBe(true);
    expect(next.largePictures(true)).toBe(false); // no early trial over a live ride
    for (const [model, deviceMemory] of [['Desk Pro G2', 4], ['Desk Pro G2', undefined], ['Board Pro 55', 8], ['Desk Mini', 8]]) {
      board(model, { deviceMemory });
      expect(next.largePictures()).toBe(false);
    }
  });

  it('preserves an isolated restart across a reload even when an older mark expired', async () => {
    vi.stubGlobal('innerWidth', 1920);
    vi.stubGlobal('devicePixelRatio', 2);
    board('Desk Pro G2', { deviceMemory: 8 });
    await dies(40000);
    expect((await opens()).trainFalls()).toBe(1);
    vi.advanceTimersByTime(DAY);
    await dies(40000);
    const page = await opens();
    page.beginRun()(); // clean reload before the five minutes
    await dies(6 * MINUTE);
    expect((await opens()).largePictures()).toBe(true);
  });

  it('does not retry after two consecutive interruptions even after the streak resets', async () => {
    vi.stubGlobal('innerWidth', 1920);
    vi.stubGlobal('devicePixelRatio', 2);
    board('Desk Pro G2', { deviceMemory: 8 });
    await dies(40000);
    await dies(40000);
    await dies(6 * MINUTE);
    expect((await opens()).largePictures()).toBe(false);
  });

  it('holds smaller images for a day if an early retry fails, even after another healthy ride', async () => {
    vi.stubGlobal('innerWidth', 1920);
    vi.stubGlobal('devicePixelRatio', 2);
    board('Desk Pro G2', { deviceMemory: 8 });
    await dies(40000);
    await dies(6 * MINUTE);
    expect((await opens()).largePictures()).toBe(true);
    await dies(40000);
    expect((await opens()).trainFalls()).toBe(1);
    await dies(6 * MINUTE);
    expect((await opens()).largePictures()).toBe(false);
    vi.advanceTimersByTime(DAY);
    expect((await opens()).largePictures()).toBe(true);
  });

  it('does not count a hidden signage page discarded without pagehide, but re-arms on return', async () => {
    const tab = new EventTarget();
    vi.stubGlobal('document', tab);
    const visibility = (hidden) => {
      tab.hidden = hidden;
      tab.dispatchEvent(new Event('visibilitychange'));
    };
    const page = await opens(), stop = page.beginRun();
    visibility(true);
    vi.advanceTimersByTime(6 * MINUTE); // no heartbeat and no credit for time asleep
    expect(JSON.parse(kept.get('sgn.trainrun')).up).toBeUndefined();
    visibility(false);
    expect(JSON.parse(kept.get('sgn.trainrun')).up).toBe(Date.now());
    visibility(true);
    vi.clearAllTimers();
    expect((await opens()).trainFalls()).toBe(0);
    stop();
  });

  it('holds nothing against a run that ended in good order, a goodbye, or a page that was away', async () => {
    const page = await opens(), end = page.beginRun(), other = page.beginRun();
    end(); end();
    expect(JSON.parse(kept.get('sgn.trainrun')).up).toBeGreaterThan(0); // the other is still up
    other();
    expect((await opens()).trainFalls()).toBe(0);
    (await opens()).beginRun();
    window.dispatchEvent(new Event('pagehide'));
    expect((await opens()).trainFalls()).toBe(0);
    await dies(40000, 3 * MINUTE);
    expect((await opens()).trainFalls()).toBe(0);
  });

  it('forgets all falls but the last once a run gets past its first five minutes, and stops marking', async () => {
    await dies(40000); await dies(40000);
    await dies(6 * MINUTE);
    const left = JSON.parse(kept.get('sgn.trainrun'));
    expect([left.up, left.falls.length]).toEqual([undefined, 1]);
    // What the large pictures took down does not get them back because the ordinary ones held.
    for (let n = 0; n < 3; n++) { expect((await opens()).trainFalls()).toBe(1); await dies(6 * MINUTE); }
    vi.setSystemTime(Date.now() + DAY);
    expect((await opens()).trainFalls()).toBe(0);
  });

  it('is not put off by what it cannot read, or cannot keep', async () => {
    for (const junk of ['{', 'null', '7', '{"up":"x","falls":"y"}', '{"falls":[null,"a"]}']) { kept.set('sgn.trainrun', junk); expect((await opens()).trainFalls(), junk).toBe(0); }
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } });
    const page = await opens();
    expect(() => page.beginRun()()).not.toThrow();
    expect(page.trainFalls()).toBe(1); // no mark, no telling: as after a fall
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
    expect((await opens()).trainFalls()).toBe(1);
  });

  it('counts the five minutes by the page, not by a clock put right meanwhile', async () => {
    let gone = 0;
    vi.stubGlobal('performance', { now: () => gone });
    vi.resetModules();
    (await import('../site/js/train/board.js')).beginRun();
    vi.setSystemTime(Date.now() + 60 * MINUTE); gone = 10000;
    vi.advanceTimersByTime(10000);
    expect(JSON.parse(kept.get('sgn.trainrun')).up).toBeGreaterThan(0); // still marking
    gone = 5 * MINUTE; vi.advanceTimersByTime(10000);
    expect(JSON.parse(kept.get('sgn.trainrun'))).toEqual({ falls: [] });
  });
});
