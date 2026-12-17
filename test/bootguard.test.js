/**
 * @vitest-environment happy-dom
 */
// bootguard.js is a CLASSIC script (deliberately — see its header), so it cannot
// be imported. These tests evaluate the real file in a fresh happy-dom global,
// which also means the file's actual parse/exec is exercised rather than a
// reimplementation of its logic.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Cwd-relative, not import.meta.url: under happy-dom import.meta.url is an http
// URL and node:fs rejects it.
const SRC = await readFile(resolve(process.cwd(), 'site/js/bootguard.js'), 'utf8');

// Fresh document + storage per case, then run the guard.
function loadGuard({ storage = true } = {}) {
  // happy-dom shares one `window` across cases, so a guard loaded by an earlier
  // test is still listening and would double-count this one's error events. A
  // real page loads the guard exactly once; disarm the previous instance to
  // match that.
  try { window.__signageBootGuard.disarm(); } catch { /* none yet */ }
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete window.__signageLoaded;
  delete window.__signageBootGuard;
  const store = new Map();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: storage
      ? {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      }
      : {
        getItem() { throw new Error('blocked'); },
        setItem() { throw new Error('blocked'); },
        removeItem() { throw new Error('blocked'); },
      },
  });
  new Function(SRC).call(window); // eslint-disable-line no-new-func
  const guard = window.__signageBootGuard;
  const reloads = { n: 0 };
  guard.reload = () => { reloads.n += 1; };
  return { guard, reloads, store };
}

const notice = () => document.getElementById('bootguard');

describe('bootguard', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stays silent and clears the retry counter when the page boots', () => {
    const { reloads, store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 2 })); // a prior bad boot
    window.__signageLoaded = true; // main.js reached its final top-level statement

    vi.advanceTimersByTime(60_000);

    expect(reloads.n).toBe(0);
    expect(notice()).toBeNull();
    // Counter reset, so a future failure gets a full retry budget.
    expect(store.get('sgn.bootfail')).toBeUndefined();
    // ...but the count is handed to the hourly beacon on its way out (fleet.js
    // reads window.__bootRetries): removeItem is the only moment that number
    // exists, and "this board needed 2 attempts" is worth a fleet-wide look.
    expect(window.__bootRetries).toBe(2);
  });

  it('reports zero retries for a board that came up first try', () => {
    delete window.__bootRetries;
    loadGuard(); // no persisted state at all
    window.__signageLoaded = true;
    vi.advanceTimersByTime(60_000);
    expect(window.__bootRetries).toBe(0);
  });

  it('reports zero rather than junk when the persisted state is unreadable', () => {
    // A half-written or hand-edited entry must not put a string (or NaN) on
    // window for the beacon to send — "cannot tell" and "first try" are the
    // same non-event.
    for (const bad of ['not json', JSON.stringify({ n: 'lots' }), JSON.stringify({}), JSON.stringify(null)]) {
      delete window.__bootRetries;
      const { store } = loadGuard();
      store.set('sgn.bootfail', bad);
      window.__signageLoaded = true;
      vi.advanceTimersByTime(60_000);
      expect(window.__bootRetries).toBe(0);
    }
  });

  it('reports zero when storage is blocked entirely', () => {
    delete window.__bootRetries;
    loadGuard({ storage: false });
    window.__signageLoaded = true;
    vi.advanceTimersByTime(60_000);
    expect(window.__bootRetries).toBe(0); // never left undefined, never throws
  });

  it('shows a notice and reloads when the module graph never executes', () => {
    const { reloads } = loadGuard();
    // __signageLoaded is never set — the broken-import case.
    vi.advanceTimersByTime(10_000); // READY_MS
    expect(notice()).not.toBeNull();
    expect(notice().textContent).toContain('Reloading the display');
    expect(reloads.n).toBe(0); // not instant: waits out the backoff first

    vi.advanceTimersByTime(3000); // first backoff
    expect(reloads.n).toBe(1);
  });

  it('acts within ~a second of a module error instead of waiting out the full timeout', () => {
    const { reloads } = loadGuard();
    window.dispatchEvent(new ErrorEvent('error', {
      message: "The requested module './util.js' does not provide an export named 'x'",
    }));

    vi.advanceTimersByTime(1200); // SETTLE_MS
    expect(notice()).not.toBeNull();
    // The real error text is surfaced, so a human can see the cause on the panel.
    expect(notice().textContent).toContain('does not provide an export');
    vi.advanceTimersByTime(3000);
    expect(reloads.n).toBe(1);
  });

  it('ignores errors once the page is alive (no reload on an unrelated runtime error)', () => {
    const { reloads } = loadGuard();
    window.__signageLoaded = true;
    window.dispatchEvent(new ErrorEvent('error', { message: 'some later widget blew up' }));

    vi.advanceTimersByTime(60_000);
    expect(reloads.n).toBe(0);
    expect(notice()).toBeNull();
  });

  it('slows down after the retry budget rather than reload-storming, and says so', () => {
    // Simulate the 4th consecutive failed boot (3 already recorded).
    const { guard, reloads, store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 3 }));

    vi.advanceTimersByTime(10_000);
    expect(notice().textContent).toContain('Display needs attention');
    expect(guard.phase).toBe('slow');

    // Anti-storm: nothing in the next ten minutes, i.e. 6 reloads/hour at most.
    vi.advanceTimersByTime(599_999);
    expect(reloads.n).toBe(0);
  });

  it('keeps retrying every 10 minutes forever once the fast budget is spent', () => {
    // The fast retries (~45s total) are shorter than a Pages propagation window
    // (2-3 min), so stopping there stranded a board until someone rebooted it.
    const { reloads, store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 3 }));

    vi.advanceTimersByTime(10_000);
    expect(notice()).not.toBeNull();
    expect(reloads.n).toBe(0);

    vi.advanceTimersByTime(600_000); // SLOW_RETRY_MS
    expect(reloads.n).toBe(1);
    // Eternal, not one-shot: the notice stays up and the next attempt follows.
    expect(notice()).not.toBeNull();
    vi.advanceTimersByTime(600_000);
    expect(reloads.n).toBe(2);
    vi.advanceTimersByTime(1_800_000); // three more windows
    expect(reloads.n).toBe(5);
  });

  it('tells the viewer it keeps retrying, instead of reading as stranded', () => {
    const { store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 3 }));

    vi.advanceTimersByTime(10_000);
    const copy = notice().textContent;
    expect(copy).toContain('Display needs attention'); // headline unchanged
    expect(copy).toMatch(/keeps retrying/i);
    expect(copy).toMatch(/every few minutes/i);
  });

  it('starts the budget over when the recorded failure is older than 30 minutes', () => {
    // A burst from a deploy window days ago must not push today's first
    // transient straight onto the slow path.
    const { guard, reloads, store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 3, at: Date.now() - 31 * 60_000 }));

    vi.advanceTimersByTime(10_000);
    expect(guard.phase).toBe('fast');
    expect(JSON.parse(store.get('sgn.bootfail')).n).toBe(1); // counter restarted
    vi.advanceTimersByTime(3000);                            // first fast backoff
    expect(reloads.n).toBe(1);
  });

  it('still escalates when the recorded failure is recent', () => {
    const { guard, reloads, store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 3, at: Date.now() - 60_000 }));

    vi.advanceTimersByTime(10_000);
    expect(guard.phase).toBe('slow');
    expect(JSON.parse(store.get('sgn.bootfail')).n).toBe(4);
    vi.advanceTimersByTime(599_999);
    expect(reloads.n).toBe(0); // no fast retry, and no storm
  });

  it('escalates the backoff across consecutive failures', () => {
    const first = loadGuard();
    vi.advanceTimersByTime(10_000);
    vi.advanceTimersByTime(2999);
    expect(first.reloads.n).toBe(0); // 3s backoff not yet elapsed
    vi.advanceTimersByTime(1);
    expect(first.reloads.n).toBe(1);

    // Second attempt (counter persisted as 1) waits longer.
    const second = loadGuard();
    second.store.set('sgn.bootfail', JSON.stringify({ n: 1 }));
    vi.advanceTimersByTime(10_000);
    vi.advanceTimersByTime(9999);
    expect(second.reloads.n).toBe(0);
    vi.advanceTimersByTime(1);
    expect(second.reloads.n).toBe(1); // 10s backoff
  });

  it('still recovers when localStorage is blocked (kiosk) instead of throwing', () => {
    const { reloads } = loadGuard({ storage: false });
    expect(() => vi.advanceTimersByTime(10_000)).not.toThrow();
    expect(notice()).not.toBeNull();
    vi.advanceTimersByTime(3000);
    expect(reloads.n).toBe(1); // retries just don't persist across reloads
  });

  it('treats a still-downloading document as slow, not broken (no reload loop on a cold cache)', () => {
    const ro = (v) => Object.defineProperty(document, 'readyState', { configurable: true, value: v });
    ro('loading');
    const { reloads } = loadGuard();
    try {
      vi.advanceTimersByTime(10_000 + 5 * 5000); // READY_MS plus several rechecks
      expect(reloads.n).toBe(0);                 // deferred while still loading
      expect(notice()).toBeNull();
      // ...but the deferral is bounded, so a document that never completes still
      // gets a verdict rather than disabling the guard.
      vi.advanceTimersByTime(30_000);
      expect(notice()).not.toBeNull();
    } finally {
      ro('complete');
    }
  });

  it('drops a pending retry when the page comes alive late', () => {
    // The eternal phase must not reload a board that recovered on its own.
    const { reloads, store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 3, at: Date.now() }));
    vi.advanceTimersByTime(10_000);
    expect(notice()).not.toBeNull();

    window.__signageLoaded = true; // a very slow boot finally finished
    vi.advanceTimersByTime(1_800_000); // three slow windows
    expect(reloads.n).toBe(0);
    expect(store.get('sgn.bootfail')).toBeUndefined(); // counter cleared too
  });

  // The notice is a black sheet over the whole screen. A boot that lands after
  // it went up must take it down at once, not when the pending retry would
  // have fired (up to ten minutes away in the slow phase), and never leave it
  // over a working board for good.
  it('takes the notice down within a second of a late boot in the slow phase', () => {
    const { reloads, store } = loadGuard();
    store.set('sgn.bootfail', JSON.stringify({ n: 3, at: Date.now() }));
    vi.advanceTimersByTime(10_000);
    expect(notice()).not.toBeNull();
    expect(window.__signageBootGuard.phase).toBe('slow');

    vi.advanceTimersByTime(60_000); // a minute under the notice, still booting
    window.__signageLoaded = true;
    vi.advanceTimersByTime(1000);
    expect(notice()).toBeNull();
    expect(store.get('sgn.bootfail')).toBeUndefined();
    vi.advanceTimersByTime(1_800_000);
    expect(reloads.n).toBe(0);
    expect(notice()).toBeNull();
  });

  it('takes the notice down within a second of a late boot in the fast phase', () => {
    const { reloads, store } = loadGuard();
    vi.advanceTimersByTime(10_000);
    expect(notice()).not.toBeNull();
    expect(window.__signageBootGuard.phase).toBe('fast');

    window.__signageLoaded = true; // inside the 3 s backoff
    vi.advanceTimersByTime(1000);
    expect(notice()).toBeNull();
    expect(store.get('sgn.bootfail')).toBeUndefined();
    vi.advanceTimersByTime(60_000);
    expect(reloads.n).toBe(0);
  });

  it('also takes the notice down when the retry timer is what finds the page alive', () => {
    // The path that cleared the counter and dropped the retry, but used to leave
    // the sheet where it was.
    const { reloads } = loadGuard();
    vi.advanceTimersByTime(10_000);
    expect(notice()).not.toBeNull();
    window.__signageLoaded = true;
    window.__signageBootGuard.check();
    expect(notice()).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(reloads.n).toBe(0);
  });

  it('records the failure so a later session can see it happened', () => {
    const { store } = loadGuard();
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
    vi.advanceTimersByTime(1200);
    const st = JSON.parse(store.get('sgn.bootfail'));
    expect(st.n).toBe(1);
    expect(st.err).toContain('boom');
  });
});

// The API preconnect rides in the guard because it is the earliest script the
// page runs, and index.html cannot carry it (the host depends on the name that
// served the page, and the CSP forbids inline script). The guard cannot import
// env.js, so it repeats env.js's mapping; this holds the two together by
// driving both, the real files, from the same address.
describe('bootguard API preconnect', () => {
  // Every name env.js routes, prod and beta, the legacy stacks that live on,
  // and the hosts that fall through to the original worker.
  const HOSTS = [
    'idlescreen.app', 'beta.idlescreen.app', 'idlescreen.io', 'www.idlescreen.io',
    'unsleep.app', 'beta.unsleep.app', 'unsleep.io', 'beta.unsleep.io',
    'roomboard.app', 'beta.roomboard.app', 'localhost', 'signage.pages.dev',
  ];
  const home = window.location.href;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    window.happyDOM.setURL(home);
  });

  const apiHints = () => [...document.querySelectorAll('link[rel="preconnect"]')]
    .filter((l) => l.getAttribute('href') !== 'https://api.open-meteo.com');

  it('warms exactly the API origin env.js routes each host to', async () => {
    const seen = new Set();
    for (const host of HOSTS) {
      window.happyDOM.setURL(`https://${host}/`);
      vi.resetModules(); // env.js reads the host once, at module evaluation
      const { WORKER_URL } = await import('../site/js/env.js');
      loadGuard();
      const hints = apiHints();
      expect(hints, host).toHaveLength(1);
      expect(hints[0].getAttribute('href'), host).toBe(new URL(WORKER_URL).origin);
      // CORS fetches reuse the anonymous-mode pool, so the hint must be in it.
      expect(hints[0].hasAttribute('crossorigin'), host).toBe(true);
      seen.add(hints[0].getAttribute('href'));
    }
    // The host list reaches every branch of the mapping, not just the fallback.
    expect([...seen].sort()).toEqual(['https://api.idlescreen.app', 'https://api.roomboard.app', 'https://api.unsleep.app']);
  });

  it('never lets a failure to add the hint cost the guard', () => {
    const make = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag, ...rest) => {
      if (String(tag).toLowerCase() === 'link') throw new Error('no links here');
      return make(tag, ...rest);
    });
    try {
      const { reloads } = loadGuard();
      expect(apiHints()).toHaveLength(0);
      vi.advanceTimersByTime(10_000); // the module graph never ran: the guard still acts
      expect(notice()).not.toBeNull();
      vi.advanceTimersByTime(3000);
      expect(reloads.n).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('leaves the fixed hint for the API out of index.html', () => {
    // A hardcoded one is the bug: it warmed api.roomboard.app on every name.
    const html = readFileSync(resolve(process.cwd(), 'site/index.html'), 'utf8');
    expect(html).not.toMatch(/<link[^>]+rel="preconnect"[^>]+api\.(roomboard|idlescreen|unsleep)\.app/);
    expect(html).toMatch(/<link rel="preconnect" href="https:\/\/api\.open-meteo\.com" crossorigin>/);
  });
});
