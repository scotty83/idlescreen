// One upstream request shared by the requests that want the same thing at once
// (worker/src/inflight.js). What it does for the weather routes, over the cache,
// is in weather.test.js.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { shareInFlight, forgetInFlight } from '../../worker/src/inflight.js';

const NEVER = new Promise(() => {});
const deferred = () => { const d = {}; d.promise = new Promise((res, rej) => { d.resolve = res; d.reject = rej; }); return d; };
const opts = (over = {}) => ({ ctx: { waitUntil: vi.fn() }, waitMs: 1000, ...over });
// The answer stays for two seconds after it arrives (LINGER_MS); this is past it.
const later = () => vi.setSystemTime(Date.now() + 2001);

describe('shareInFlight', () => {
  beforeEach(() => { forgetInFlight(); vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('asks once for everyone who comes while it is out, and again after', async () => {
    const d = deferred();
    const fetcher = vi.fn(() => d.promise);
    const all = Array.from({ length: 5 }, () => shareInFlight('a', fetcher, opts()));
    d.resolve({ n: 1 });
    expect(await Promise.all(all)).toEqual(Array(5).fill({ n: 1 }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    later();
    await shareInFlight('a', fetcher, opts());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  // The cache write that follows an answer takes a moment. A board landing in
  // that moment finds neither the entry nor a request in flight.
  it('still hands out an answer that has only just arrived, to cover the cache write that follows it', async () => {
    const fetcher = vi.fn(async () => ({ n: 1 }));
    await shareInFlight('h', fetcher, opts());
    expect(await shareInFlight('h', fetcher, opts())).toEqual({ n: 1 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    later();
    await shareInFlight('h', fetcher, opts());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('shares a failure too, and does not keep it', async () => {
    const d = deferred();
    const fetcher = vi.fn(() => d.promise);
    const all = Array.from({ length: 3 }, () => shareInFlight('b', fetcher, opts()));
    d.reject(new Error('429'));
    for (const r of await Promise.allSettled(all)) expect(r).toMatchObject({ status: 'rejected', reason: { message: '429' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    later();
    expect(await shareInFlight('b', async () => 'back', opts())).toBe('back');
  });

  it('a fetcher that throws at once is a failure like any other', async () => {
    await expect(shareInFlight('c', () => { throw new Error('at once'); }, opts())).rejects.toThrow('at once');
    later();
    expect(await shareInFlight('c', async () => 'back', opts())).toBe('back');
  });

  it('keeps different things apart', async () => {
    expect(await Promise.all([shareInFlight('d', async () => 1, opts()), shareInFlight('e', async () => 2, opts())])).toEqual([1, 2]);
  });

  it('keeps the request it starts going when its board hangs up, and only that one', async () => {
    const first = opts();
    const second = opts();
    await Promise.all([shareInFlight('f', async () => 1, first), shareInFlight('f', async () => 1, second)]);
    expect(first.ctx.waitUntil).toHaveBeenCalledTimes(1);
    expect(second.ctx.waitUntil).not.toHaveBeenCalled();
  });

  // The health monitor asks the route from inside the worker, with nothing to
  // keep its request going. Boards must not be left waiting on it.
  it('neither leads nor waits for a caller that cannot be kept going', async () => {
    const d = deferred();
    const lead = shareInFlight('i', () => d.promise, { waitMs: 1000 });
    const board = vi.fn(async () => 'own');
    expect(await shareInFlight('i', board, opts())).toBe('own');
    expect(board).toHaveBeenCalledTimes(1);
    const health = vi.fn(async () => 'health');
    expect(await shareInFlight('i', health, { waitMs: 1000 })).toBe('health');
    expect(health).toHaveBeenCalledTimes(1);
    d.resolve('late');
    expect(await lead).toBe('late');
  });

  it('waits no longer than it was told on one that never ends: one waiter asks again, once, and the rest fail', async () => {
    shareInFlight('g', () => NEVER, opts());
    const again = vi.fn(() => NEVER);
    const waiters = Array.from({ length: 4 }, () => shareInFlight('g', again, opts({ waitMs: 20 })));
    const settled = await Promise.race([
      Promise.allSettled(waiters.slice(1)),
      new Promise((r) => { setTimeout(r, 500, 'hung'); }),
    ]);
    expect(settled).not.toBe('hung');
    for (const r of settled) expect(r).toMatchObject({ status: 'rejected' });
    expect(again).toHaveBeenCalledTimes(1);
  });

  // An abandoned request never settles. Left alone it would hold its place for
  // the isolate's life and make the next board there wait out the full time.
  it('forgets a request that is past its time, so the next caller asks at once', async () => {
    shareInFlight('k', () => NEVER, opts({ waitMs: 1000 }));
    vi.setSystemTime(Date.now() + 1000 + 2001);
    const again = vi.fn(async () => 'fresh');
    expect(await shareInFlight('k', again, opts({ waitMs: 60000 }))).toBe('fresh');
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('gives the waiter that asks again its answer', async () => {
    shareInFlight('j', () => NEVER, opts());
    expect(await shareInFlight('j', async () => 'asked again', opts({ waitMs: 20 }))).toBe('asked again');
  });
});
