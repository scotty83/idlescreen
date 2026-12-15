// What the ambient info strip reads: each strip source's saved payload, as
// long as it was fetched for the setting the board is on now.
//
// Three places draw the strip (the screensaver's band in main.js, the band
// over the image viewer in imageshow.js, and the screensaver preview in
// Settings), and each used to read the four caches by id alone. So a station
// or a location changed in Settings went on feeding the strip the old one's
// trains and temperature until the card's first good fetch, and for as long
// as that fetch kept failing. Reading through the widgets' own fingerprints
// (savedFor, below) is what closes that, and doing it in one place is
// what keeps the three bands from drifting apart again.
//
// The widget modules are imported for their `meta` alone. None of them
// imports this module, the viewer or the ambient engine, so no ring forms.

import * as weather from './widgets/weather.js';
import * as lirr from './widgets/lirr.js';
import * as mnr from './widgets/mnr.js';
import * as njt from './widgets/njt.js';
import { STRIP_SOURCES } from './ambient.js';
import { loadCache, cacheFingerprint } from './store.js';

// store.js loadWidgetCache, spelled out here on exports store.js has always
// had. Settings loads this module on demand, possibly on a board that booted
// before the deploy that added loadWidgetCache and has not reloaded yet (the
// version poll is hourly): an import of a name that board's store.js lacks
// would fail the whole Settings import, and the gear would do nothing.
const savedFor = (mod, cfg) => {
  const inputs = mod.meta.cacheInputs;
  return loadCache(mod.meta.id, typeof inputs === 'function' ? cacheFingerprint(inputs(cfg)) : null);
};

const BY_ID = new Map([weather, lirr, mnr, njt].map((m) => [m.meta.id, m]));

// { weather, lirr, mnr, njt } -> the payload each would paint under `cfg`, or
// undefined. The shape stripData (ambient.js) takes.
export function stripCaches(cfg) {
  const caches = {};
  for (const id of STRIP_SOURCES) {
    const mod = BY_ID.get(id);
    caches[id] = mod ? savedFor(mod, cfg)?.data : undefined;
  }
  return caches;
}

// Test seam: which modules the reader knows, so a test can hold the list to
// STRIP_SOURCES.
export const STRIP_MODULE_IDS = Object.freeze([...BY_ID.keys()]);
