// The scheduler after an outage: how far a failing card backs off, and how the
// network's return wakes the ones that did. The cadence basics (jitter, the
// boot stagger, runSoon, the daily calendar) are in plumbing.test.js.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { schedule, dailyRefresh, backedOffWaker, randomWithin, BACKOFF_CEILING_MS, FLEET_SPREAD_MS } from '../site/js/scheduler.js';

const MIN = 60 * 1000;

// Every delay the scheduler hands setTimeout, in order. The first is the start
// delay (0 unless startDelayMs), so a run's NEXT delay is delays[run].
function recordDelays() {
  const delays = [];
  const orig = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation((cb, ms) => {
    delays.push(ms);
    return orig(cb, ms);
  });
  return delays;
}

// Drive `runs` consecutive failing runs of a schedule, each timer to its end.
async function failFor(intervalMs, runs, opts = { jitter: 0 }) {
  const delays = recordDelays();
  const cancel = schedule(() => Promise.reject(new Error('offline')), intervalMs, opts);
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 1; i < runs; i++) await vi.advanceTimersByTimeAsync(delays.at(-1));
  cancel();
  return delays.slice(1);
}

describe('backoff ceiling', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('is ten minutes', () => {
    expect(BACKOFF_CEILING_MS).toBe(10 * MIN);
  });

  it('holds a 10-minute card to its own period instead of 20, 40, 80 minutes', async () => {
    expect(await failFor(10 * MIN, 5)).toEqual([10 * MIN, 10 * MIN, 10 * MIN, 10 * MIN, 10 * MIN]);
  });

  it('holds a 30-minute card to its own period instead of hours', async () => {
    expect(await failFor(30 * MIN, 4)).toEqual([30 * MIN, 30 * MIN, 30 * MIN, 30 * MIN]);
  });

  it('still slows a 60 s card down through an outage, as far as 8x', async () => {
    expect(await failFor(MIN, 6)).toEqual([2 * MIN, 4 * MIN, 8 * MIN, 8 * MIN, 8 * MIN, 8 * MIN]);
  });

  it('stops a mid-length card at ten minutes', async () => {
    expect(await failFor(4 * MIN, 4)).toEqual([8 * MIN, 10 * MIN, 10 * MIN, 10 * MIN]);
  });

  it('jitters a retry below its delay, never above, so the ceiling holds', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    const high = await failFor(10 * MIN, 3, { jitter: 0.15 });
    for (const d of high) expect(d).toBeLessThanOrEqual(10 * MIN);
    // ...and still spread, so a fleet that failed together does not retry together.
    expect(Math.min(...high)).toBeLessThan(10 * MIN * 0.75);
  });

  it('puts the top of a retry\'s jitter at the ceiling itself', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(await failFor(10 * MIN, 2, { jitter: 0.15 })).toEqual([10 * MIN, 10 * MIN]);
  });

  it('keeps the normal jitter on a run that succeeded', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    const delays = recordDelays();
    const cancel = schedule(() => Promise.resolve(), 10 * MIN, { jitter: 0.15 });
    await vi.advanceTimersByTimeAsync(0);
    cancel();
    expect(delays[1]).toBe(Math.round(10 * MIN * 1.15)); // above the period, as it always was
  });

  it('resets to the period after a success', async () => {
    let fail = 3;
    const delays = recordDelays();
    const cancel = schedule(() => (fail-- > 0 ? Promise.reject(new Error('x')) : Promise.resolve()), 5 * MIN, { jitter: 0 });
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(delays.at(-1));
    cancel();
    expect(delays.slice(1)).toEqual([10 * MIN, 10 * MIN, 10 * MIN, 5 * MIN]);
  });

  it('leaves a function interval its own timing: the daily cadence is not capped', async () => {
    // A daily card's success waits for midnight, hours past the ceiling, and
    // its failure retries on dailyRefresh's own short delay.
    vi.setSystemTime(new Date(2026, 8, 4, 0, 1));
    const delays = recordDelays();
    let fail = true;
    const cancel = schedule(() => (fail ? Promise.reject(new Error('x')) : Promise.resolve()), dailyRefresh({ jitterMs: 0 }), { jitter: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(delays[1]).toBe(5 * MIN);
    fail = false;
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(delays[2]).toBe(24 * 60 * MIN - 6 * MIN); // 00:06 to the next midnight
    cancel();
  });
});

describe('backedOff', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is true while the last run failed, and only then', async () => {
    let fail = false;
    const cancel = schedule(() => (fail ? Promise.reject(new Error('x')) : Promise.resolve()), 1000, { jitter: 0 });
    expect(cancel.backedOff()).toBe(false); // not run yet
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel.backedOff()).toBe(false);
    fail = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(cancel.backedOff()).toBe(true);
    fail = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(cancel.backedOff()).toBe(false);
    cancel();
  });

  it('tracks a function interval too (the daily cards)', async () => {
    const cancel = schedule(() => Promise.reject(new Error('x')), () => 1000, { jitter: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel.backedOff()).toBe(true);
    cancel();
  });
});

describe('backedOffWaker', () => {
  const STAGGER = { stepMs: 120, maxMs: 1800 };
  const sched = (backedOff, woke = true) => ({ backedOff: () => backedOff, runSoon: vi.fn(() => woke) });

  it('wakes only the backed-off schedules, in the boot stagger\'s slots', () => {
    const wake = backedOffWaker({ ...STAGGER, now: () => 0 });
    const s = [sched(true), sched(false), sched(true), sched(true)];
    expect(wake(s)).toBe(3);
    expect(s[0].runSoon).toHaveBeenCalledWith(0);
    expect(s[1].runSoon).not.toHaveBeenCalled();
    expect(s[2].runSoon).toHaveBeenCalledWith(120);
    expect(s[3].runSoon).toHaveBeenCalledWith(240);
  });

  it('does not spend the minute on a schedule that was mid-retry and declined', () => {
    // runSoon is a no-op while a run is in flight. If that retry then fails,
    // the next `online` event must still be free to wake it.
    let t = 0;
    const wake = backedOffWaker({ ...STAGGER, now: () => t });
    const busy = sched(true, false);
    expect(wake([busy])).toBe(0);
    t = 10 * 1000;
    busy.runSoon.mockReturnValue(true);
    expect(wake([busy])).toBe(1);
  });

  it('gives a declined schedule\'s slot to the next one', () => {
    const wake = backedOffWaker({ ...STAGGER, now: () => 0 });
    const s = [sched(true, false), sched(true)];
    expect(wake(s)).toBe(1);
    expect(s[1].runSoon).toHaveBeenCalledWith(0);
  });

  it('caps the slots like boot does', () => {
    const wake = backedOffWaker({ ...STAGGER, now: () => 0 });
    const s = Array.from({ length: 20 }, () => sched(true));
    wake(s);
    expect(s[15].runSoon).toHaveBeenCalledWith(1800);
    expect(s[19].runSoon).toHaveBeenCalledWith(1800);
  });

  it('wakes at most once a minute, however often the connection flaps', () => {
    let t = 0;
    const wake = backedOffWaker({ ...STAGGER, now: () => t });
    const s = sched(true);
    expect(wake([s])).toBe(1);
    for (t = 5_000; t < 60_000; t += 5_000) expect(wake([s])).toBe(0);
    expect(s.runSoon).toHaveBeenCalledTimes(1);
    t = 60_000;
    expect(wake([s])).toBe(1);
    expect(s.runSoon).toHaveBeenCalledTimes(2);
  });

  it('does not spend the minute on a wake that found nothing to do', () => {
    // `online` can land a moment before the cards notice they were offline.
    let t = 0;
    const wake = backedOffWaker({ ...STAGGER, now: () => t });
    let failing = false;
    const s = { backedOff: () => failing, runSoon: vi.fn(() => true) };
    expect(wake([s])).toBe(0);
    failing = true;
    t = 10_000;
    expect(wake([s])).toBe(1);
  });

  it('passes over an absent schedule (a demo board has no version check)', () => {
    const wake = backedOffWaker({ ...STAGGER, now: () => 0 });
    const s = sched(true);
    expect(wake([null, s, undefined])).toBe(1);
    expect(s.runSoon).toHaveBeenCalledWith(0);
  });
});

describe('randomWithin', () => {
  it('stays inside the window and differs with the draw', () => {
    expect(randomWithin(FLEET_SPREAD_MS, () => 0)).toBe(0);
    expect(randomWithin(FLEET_SPREAD_MS, () => 0.25)).toBe(FLEET_SPREAD_MS / 4);
    expect(randomWithin(FLEET_SPREAD_MS, () => 0.999999)).toBeLessThan(FLEET_SPREAD_MS);
  });
});

describe('the network coming back', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // The office network returns to every board in it at the same moment.
  it('waits this board\'s own offset first, then deals the usual slots', async () => {
    const boardWith = async (seed) => {
      const at = [];
      const cards = [0, 1, 2].map((i) => {
        const fn = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(async () => { at[i] = Date.now(); });
        return schedule(fn, 10 * MIN, { jitter: 0 });
      });
      await vi.advanceTimersByTimeAsync(0);
      const back = Date.now();
      backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => randomWithin(FLEET_SPREAD_MS, () => seed) })(cards);
      await vi.advanceTimersByTimeAsync(FLEET_SPREAD_MS + 1800);
      cards.forEach((c) => c());
      return at.map((t) => t - back);
    };
    expect(await boardWith(0.25)).toEqual([5000, 5120, 5240]);
    expect(await boardWith(0.75)).toEqual([15000, 15120, 15240]);
  });

  it('a wake still waiting out its offset stops with the schedules', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('offline'));
    const card = schedule(fn, 10 * MIN, { jitter: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 5000 })([card])).toBe(1);
    card(); // what main.js's cancels list does
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // A schedule that fails its first run and then records when it runs again.
  const failing = (intervalMs) => {
    const at = [];
    const fn = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(async () => { at.push(Date.now()); });
    return { at, fn, s: schedule(fn, intervalMs, { jitter: 0 }) };
  };

  it('a touch or a key press ends the wait: the slots start there and then', async () => {
    for (const type of ['pointerdown', 'keydown']) {
      const target = new EventTarget();
      const cards = [failing(10 * MIN), failing(10 * MIN)];
      await vi.advanceTimersByTimeAsync(0);
      const back = Date.now();
      const wake = backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 15_000, target });
      expect(wake(cards.map((c) => c.s))).toBe(2);
      await vi.advanceTimersByTimeAsync(1000);
      target.dispatchEvent(new Event(type));
      await vi.advanceTimersByTimeAsync(120);
      expect(cards.map((c) => c.at[0] - back), type).toEqual([1000, 1120]);
      // Once: nothing is left of the held slots, and a second touch asks for no more.
      target.dispatchEvent(new Event(type));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(cards.map((c) => c.at.length)).toEqual([1, 1]);
      for (const c of cards) c.s();
      wake.cancel();
    }
  });

  it('a touch before the network is back, or after the wait, fetches nothing', async () => {
    const target = new EventTarget();
    const card = failing(10 * MIN);
    await vi.advanceTimersByTimeAsync(0);
    const wake = backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 5000, target });
    target.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(card.at).toEqual([]);
    card.fn.mockRejectedValueOnce(new Error('still down'));
    expect(wake([card.s])).toBe(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(card.fn).toHaveBeenCalledTimes(2);
    target.dispatchEvent(new Event('pointerdown')); // backed off again, but the wait is over
    await vi.advanceTimersByTimeAsync(1000);
    expect(card.fn).toHaveBeenCalledTimes(2);
    card.s();
    wake.cancel();
  });

  it('a touch cannot turn a flapping connection into more than a wake and its one deal', async () => {
    const target = new EventTarget();
    const fn = vi.fn().mockRejectedValue(new Error('offline'));
    const s = schedule(fn, 10 * MIN, { jitter: 0 });
    await vi.advanceTimersByTimeAsync(0);
    const wake = backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 5000, target });
    for (let i = 0; i < 30; i++) { // half a minute of `online` and tapping
      wake([s]);
      target.dispatchEvent(new Event('pointerdown'));
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(fn).toHaveBeenCalledTimes(2);
    s();
    wake.cancel();
  });

  it('teardown takes the touch listeners with it', async () => {
    const target = new EventTarget();
    const card = failing(10 * MIN);
    await vi.advanceTimersByTimeAsync(0);
    const wake = backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 5000, target });
    wake([card.s]);
    wake.cancel();
    target.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(4000);
    expect(card.at).toEqual([]); // still waiting out the offset, which is the schedule's own timer
    card.s();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never postpones a retry that is due sooner than the offset', async () => {
    const card = failing(10 * MIN); // next try 10 minutes after the failure
    await vi.advanceTimersByTimeAsync(0);
    const failedAt = Date.now();
    await vi.advanceTimersByTimeAsync(10 * MIN - 1000);
    let t = 0;
    const wake = backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 15_000, now: () => t, target: null });
    expect(wake([card.s])).toBe(0); // it brought nothing forward, so the minute is not spent
    await vi.advanceTimersByTimeAsync(1000);
    expect(card.at).toEqual([failedAt + 10 * MIN]);
    card.s();
  });

  // A touch moves only what this wake armed and has not yet run. A retry that
  // kept its own, sooner time is left to it, and so is a schedule that failed
  // only after the network came back: brought forward, that one would retry at
  // once in spite of the backoff it has just earned.
  it('a touch leaves alone a retry that kept its own time', async () => {
    const target = new EventTarget();
    const card = failing(10 * MIN);
    await vi.advanceTimersByTimeAsync(10 * MIN - 8000);
    const back = Date.now();
    const wake = backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 15_000, target });
    expect(wake([card.s])).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    target.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(0);
    expect(card.at).toEqual([]);
    await vi.advanceTimersByTimeAsync(7000);
    expect(card.at).toEqual([back + 8000]);
    card.s();
    wake.cancel();
  });

  it('a touch does not retry a schedule that failed after the network came back', async () => {
    const target = new EventTarget();
    const woken = failing(10 * MIN);
    // Healthy when the network returns, so the wake arms nothing for it.
    let ok = true;
    const lateFn = vi.fn(() => (ok ? Promise.resolve() : Promise.reject(new Error('down'))));
    const late = schedule(lateFn, 5000, { jitter: 0 });
    await vi.advanceTimersByTimeAsync(0);
    const wake = backedOffWaker({ stepMs: 120, maxMs: 1800, offset: () => 15_000, target });
    expect(wake([woken.s, late])).toBe(1);
    ok = false;
    await vi.advanceTimersByTimeAsync(5000); // its own run fails inside the wait
    expect(late.backedOff()).toBe(true);
    const calls = lateFn.mock.calls.length;
    target.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(500);
    expect(woken.at).toHaveLength(1); // the armed retry came forward
    expect(lateFn.mock.calls.length).toBe(calls); // the late failure kept its backoff
    woken.s(); late(); wake.cancel();
  });

  it('brings a failing card\'s next fetch forward instead of waiting out its backoff', async () => {
    let online = false;
    const fn = vi.fn().mockImplementation(() => (online ? Promise.resolve() : Promise.reject(new Error('offline'))));
    const card = schedule(fn, 10 * MIN, { jitter: 0 });
    const healthy = schedule(() => Promise.resolve(), 10 * MIN, { jitter: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(card.backedOff()).toBe(true);
    await vi.advanceTimersByTimeAsync(3 * MIN);

    online = true;
    const wake = backedOffWaker({ stepMs: 120, maxMs: 1800 });
    expect(wake([healthy, card])).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(2); // now, not seven minutes from now
    expect(card.backedOff()).toBe(false);
    card();
    healthy();
  });

  // main.js boots the board at module scope, so its wiring is read as text (the
  // shell.test.js precedent): the `online` event wakes every card and the
  // version check, in boot's slots behind this board's own offset, through one
  // rate-limited waker.
  it('is wired in main.js to every card and the version check', () => {
    const main = readFileSync(resolve(process.cwd(), 'site/js/main.js'), 'utf8');
    expect(main).toMatch(/backedOffWaker\(\{ stepMs: BOOT_STAGGER_STEP_MS, maxMs: BOOT_STAGGER_MAX_MS, offset: boardOffset \}\)/);
    expect(main).toMatch(/const boardOffset = \(\) => randomWithin\(FLEET_SPREAD_MS\);/);
    expect(main).toMatch(/addEventListener\('online', \(\) => wakeBackedOff\(\[\.\.\.runners, versionPoll\]\)\)/);
    expect(main).toMatch(/cancels\.push\(wakeBackedOff\.cancel\)/);
    expect(main).toMatch(/runner\.backedOff = cancel\.backedOff;/);
    expect(main).toMatch(/versionPoll = schedule\(/);
  });
});
