// Fetch helpers with a hard timeout. Everything here is plain GET.

import { WORKER_URL } from './env.js';

const TIMEOUT_MS = 15000;

// Worker round-trip timing, reported OUT to the beacon (site/js/fleet.js) via a
// registered hook rather than by importing fleet.js here. fleet.js already
// imports THIS module, so a static `import { reportWorkerFetch } from
// './fleet.js'` would be a real circular import; the hook keeps the dependency
// pointing one way (fleet -> net) and leaves net.js usable on its own — nothing
// is timed until something registers.
export let onWorkerFetch = null;
export const setWorkerFetchHook = (fn) => { onWorkerFetch = fn; };

export class NetError extends Error {
  // `code` is the `error` our worker names in a failed answer's JSON body
  // ('bus_not_configured'), or null when the answer named none. It is what tells
  // two failures with the same status apart: a 503 may be the worker's own word
  // or an edge hiccup in front of it.
  constructor(message, { url, status = null, code = null } = {}) {
    super(message);
    this.name = 'NetError';
    this.url = url;
    this.status = status;
    this.code = code;
  }
}

// The code in a failed response's body, if it has one. Never throws: the
// request has failed either way, and its status must still be reported when the
// body is an edge's HTML page, is cut short, or stalls until the deadline.
async function errorCode(res) {
  try {
    const body = await res.json();
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
}

// The caller hands in `consume` (res.json / res.text) so the body is read
// INSIDE the abort window: a server that sends 200 headers and
// then stalls mid-stream must still hit the deadline, and it only does if the
// abort timer is live while the body is drained. Returning the raw Response and
// clearing the timer first left a stalled body pending forever, freezing the
// widget's scheduled callback. The abort during a drain rejects as AbortError,
// which the catch maps to a 'timeout' NetError like any header-stage timeout.
// A failed response's body is read inside the same window, for its error code.
async function fetchWithTimeout(url, opts = {}, consume) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    if (!res.ok) {
      throw new NetError(`HTTP ${res.status}`, { url, status: res.status, code: await errorCode(res) });
    }
    return await consume(res);
  } catch (err) {
    if (err instanceof NetError) throw err;
    throw new NetError(err.name === 'AbortError' ? 'timeout' : String(err), { url });
  } finally {
    clearTimeout(timer);
  }
}

// Timed for OUR worker only: a third-party feed's latency says nothing about
// the deployment, and the beacon has one number to spend. `finally` on purpose —
// a timeout or a 5xx IS worker latency, and hiding the slow cases would make the
// median read healthiest exactly when the worker is worst. The worker's
// parseBeacon caps the reported value, so a pathological sample cannot run away.
export async function fetchJSON(url, opts) {
  const t0 = Date.now();
  try {
    return await fetchWithTimeout(url, opts, (res) => res.json());
  } finally {
    if (onWorkerFetch && String(url).startsWith(WORKER_URL)) onWorkerFetch(Date.now() - t0);
  }
}

export async function fetchText(url, opts) {
  return fetchWithTimeout(url, opts, (res) => res.text());
}
