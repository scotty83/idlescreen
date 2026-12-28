/**
 * @vitest-environment happy-dom
 *
 * What a board can take of the train window, and what it remembers of that.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { trainBarred, trainLacks, largePictures, recallPace, rememberPace } from '../site/js/train/board.js';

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

  it('is for this screen only, and does without storage or a sound clock', () => {
    rememberPace(1.25, 2);
    expect(recallPace(1)).toBe(0);
    vi.setSystemTime(Date.UTC(2020, 0, 1)); // a clock not set yet
    expect(recallPace(1.25)).toBe(0);
    for (const junk of ['{', 'null', '{"sharp":1.25}', '{"sharp":1.25,"step":"2","at":0,"days":1}']) { kept.set('sgn.trainpace', junk); expect(recallPace(1.25)).toBe(0); }
    vi.stubGlobal('localStorage', undefined);
    expect(() => rememberPace(1.25, 2)).not.toThrow();
    expect(recallPace(1.25)).toBe(0);
  });
});
