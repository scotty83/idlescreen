import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchJSON, fetchText, NetError } from '../site/js/net.js';

// net.js's whole job is the hard timeout. The interesting case is not a dead
// socket (fetch itself rejects) but a server that sends 200 headers and then
// goes silent mid-body: the deadline only bites if the abort timer is still
// live while the body is drained. These pin that the drain happens inside the
// window.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

// A Response whose body never arrives: the consume promise only settles when
// the request's own signal aborts, exactly like a stalled TCP stream.
const stallingBody = (signal) => new Promise((_res, rej) => {
  if (signal.aborted) return rej(abortError());
  signal.addEventListener('abort', () => rej(abortError()), { once: true });
});

describe('fetchWithTimeout body consumption', () => {
  it('aborts a stalled JSON body within the deadline', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (_url, opts) => ({
      ok: true,
      status: 200,
      json: () => stallingBody(opts.signal),
    })));

    const p = fetchJSON('https://example.com/x', { timeoutMs: 1000 });
    // Attach the rejection expectation before advancing so the timeout's
    // rejection is never seen as unhandled.
    const settled = expect(p).rejects.toMatchObject({ name: 'NetError', message: 'timeout' });
    await vi.advanceTimersByTimeAsync(1000);
    await settled;
  });

  it('aborts a stalled text body within the deadline', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (_url, opts) => ({
      ok: true,
      status: 200,
      text: () => stallingBody(opts.signal),
    })));

    const p = fetchText('https://example.com/x', { timeoutMs: 1000 });
    const settled = expect(p).rejects.toBeInstanceOf(NetError);
    await vi.advanceTimersByTimeAsync(1000);
    await settled;
  });

  // A failed answer's body says which failure it was, so a caller can tell the
  // worker's own 503 from an edge's.
  const failing = async (status, body) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
    return fetchJSON('https://example.com/x').catch((e) => e);
  };
  it('carries the error code a failed answer names, beside its status', async () => {
    expect(await failing(503, '{"error":"bus_not_configured"}')).toMatchObject({
      name: 'NetError', message: 'HTTP 503', status: 503, code: 'bus_not_configured',
    });
  });

  it('has no code when the body names none, and keeps the status', async () => {
    for (const body of ['<html>Service Unavailable</html>', '', 'null', '{}', '{"error":{"message":"x"}}']) {
      expect(await failing(503, body), body).toMatchObject({ name: 'NetError', status: 503, code: null });
    }
  });

  it('gives up on a failed answer whose body stalls, at the same deadline, and keeps the status', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (_url, opts) => ({
      ok: false,
      status: 502,
      json: () => stallingBody(opts.signal),
    })));
    const settled = expect(fetchJSON('https://example.com/x', { timeoutMs: 1000 }))
      .rejects.toMatchObject({ name: 'NetError', status: 502, code: null });
    await vi.advanceTimersByTimeAsync(1000);
    await settled;
  });

  it('still returns a parsed body when it arrives in time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: 'here' }),
    })));
    expect(await fetchJSON('https://example.com/x', { timeoutMs: 1000 })).toEqual({ ok: 'here' });
  });
});
