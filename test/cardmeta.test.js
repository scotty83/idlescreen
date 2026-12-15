/**
 * @vitest-environment happy-dom
 *
 * What every card owes the runtime before it can ship, and the readers that
 * depend on it.
 *
 * A card with nothing it can truthfully draw shows a status body (card.js
 * showCardStatus): "Loading <noun>", "For <settingLabel>", or "Couldn't load
 * <noun>". And a card only restores a payload fetched for the setting it is on
 * now, which takes a fingerprint of exactly the config its fetch reads
 * (meta.cacheInputs). Both are declarations a widget can forget, so the
 * catalogue is walked here: a new widget cannot land without its noun, its
 * setting label and a cacheInputs declaration, where `cacheInputs: null` is how
 * a widget says its fetch reads no config at all, told apart from forgetting.
 *
 * The second half pins the three ambient strips (the screensaver's band, the
 * image viewer's band, the Settings preview) to the same fingerprinted reader.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CATALOG_IDS } from '../site/js/catalog.js';
import { normalizeConfig } from '../site/js/config.js';
import { widgetFingerprint, saveCache, forgetCacheWrites } from '../site/js/store.js';
import { stripCaches, STRIP_MODULE_IDS } from '../site/js/stripcaches.js';
import { STRIP_SOURCES, setStripSourceStale } from '../site/js/ambient.js';
import { settingName } from '../site/js/card.js';
import { openSettings, closeSettings } from '../site/js/settings/settings.js';
import { installLocalStorage } from './stubs/localstorage.js';
import * as weather from '../site/js/widgets/weather.js';

// Every catalogue widget's module, by id. Each id is its module's file name.
const MODULES = Object.fromEntries(await Promise.all(
  CATALOG_IDS.map(async (id) => [id, await import(`../site/js/widgets/${id}.js`)]),
));
const BASE = normalizeConfig({});

describe('every catalogue widget declares what its status body and its cache need', () => {
  it.each(CATALOG_IDS)('%s', (id) => {
    const { meta } = MODULES[id];
    expect(meta.id).toBe(id);
    // noun: what the card loads, lowercase, as it reads after "Loading ".
    expect(typeof meta.noun, `${id} meta.noun`).toBe('string');
    expect(meta.noun).toMatch(/^[a-z][a-z0-9’ &-]*[a-z]$/);
    // settingLabel: a function answering a string, '' when nothing is worth naming.
    expect(typeof meta.settingLabel, `${id} meta.settingLabel`).toBe('function');
    expect(typeof meta.settingLabel(BASE)).toBe('string');
    expect(typeof meta.settingLabel({})).toBe('string'); // a sparse config must not throw
    // cacheInputs: declared, either as the fetch's inputs or as null.
    expect(Object.hasOwn(meta, 'cacheInputs'), `${id} declares no meta.cacheInputs`).toBe(true);
    expect(meta.cacheInputs === null || typeof meta.cacheInputs === 'function').toBe(true);
    if (meta.cacheInputs) {
      expect(meta.cacheInputs(BASE)).not.toBeNull();
      expect(() => meta.cacheInputs({})).not.toThrow();
    }
  });
});

describe('a fingerprint holds the fetch inputs and nothing presentational', () => {
  const fp = (id, cfg) => widgetFingerprint(MODULES[id], cfg);
  const with_ = (patch) => normalizeConfig({ ...BASE, ...patch });

  it.each(CATALOG_IDS)('%s ignores the clock format and the units', (id) => {
    expect(fp(id, with_({ clock24: !BASE.clock24 }))).toBe(fp(id, BASE));
    expect(fp(id, with_({ loc: { ...BASE.loc, units: 'C' } }))).toBe(fp(id, BASE));
  });

  const moved = with_({ loc: { lat: 41.8781, lon: -87.6298, label: 'Chicago', units: 'F' } });
  it.each(['weather', 'aqi', 'surf'])('%s follows the location', (id) => {
    expect(fp(id, moved)).not.toBe(fp(id, BASE));
  });

  it.each([
    ['markets', { markets: { symbols: ['AAPL'] } }],
    ['news', { news: { sources: ['npr'] } }],
    ['marketsnews', { marketsnews: { sources: ['cnbc'] } }],
    ['sportsnews', { sportsnews: { ...BASE.sportsnews, sources: ['espn'] } }],
    ['sports', { sports: { teams: [{ lg: 'nba', id: '18' }] } }],
    ['subway', { subway: { lines: ['A'] } }],
    ['services', { services: { list: ['zoom'] } }],
    ['chart', { chart: { ...BASE.chart, topics: ['economy'] } }],
    ['worldclock', { worldclock: { cities: [{ label: 'Tokyo', zone: 'Asia/Tokyo' }] } }],
  ])('%s follows the setting it fetches for', (id, patch) => {
    expect(fp(id, with_(patch))).not.toBe(fp(id, BASE));
  });

  it('chart keeps the politics filter out: it is a choice made at render', () => {
    expect(fp('chart', with_({ chart: { ...BASE.chart, excludePolitics: !BASE.chart.excludePolitics } }))).toBe(fp('chart', BASE));
  });
});

describe('the setting labels read the way Settings names things', () => {
  const label = (id, cfg = BASE) => MODULES[id].meta.settingLabel(normalizeConfig({ ...BASE, ...cfg }));

  it('names a place, a single source, or "your" list', () => {
    expect(label('weather')).toBe('New York 10001');
    expect(label('aqi', { loc: { lat: 41.88, lon: -87.63, label: 'Chicago', units: 'F' } })).toBe('Chicago');
    expect(label('markets')).toBe('your tickers');
    expect(label('news', { news: { sources: ['npr'] } })).toBe('NPR News');
    expect(label('news', { news: { sources: ['npr', 'bbc'] } })).toBe('your sources');
    expect(label('art')).toBe('');
  });

  it('settingName: one name, "your <plural>", or nothing', () => {
    expect(settingName(['Great Neck'], 'stations')).toBe('Great Neck');
    expect(settingName(['A', 'B'], 'stations')).toBe('your stations');
    expect(settingName([], 'stations')).toBe('');
    expect(settingName([undefined], 'stations')).toBe('');
  });
});

describe('the ambient strips read through the fingerprint', () => {
  const HERE = normalizeConfig({ widgets: ['weather'], screensaver: { source: 'clock', backdrop: false, strip: true } });
  const ELSEWHERE = normalizeConfig({ ...HERE, loc: { lat: 51.5072, lon: -0.1276, label: 'London', units: 'F' } });
  const FORECAST = { now: { temp: 84, label: 'Mostly clear' } };
  const saveForecast = (cfg) => saveCache('weather', FORECAST, undefined, widgetFingerprint(weather, cfg));

  beforeEach(() => {
    installLocalStorage();
    forgetCacheWrites();
    setStripSourceStale('weather', false);
  });

  it('knows every strip source', () => {
    expect([...STRIP_MODULE_IDS].sort()).toEqual([...STRIP_SOURCES].sort());
  });

  it('reads a payload saved for the current setting, and not one saved for another', () => {
    saveForecast(HERE);
    expect(stripCaches(HERE).weather).toEqual(FORECAST);
    expect(stripCaches(ELSEWHERE).weather).toBeUndefined();
  });

  describe('the screensaver preview in Settings', () => {
    const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
    beforeEach(() => {
      document.body.innerHTML = `
        <main id="app">
          <section id="grid" class="grid"></section>
          <div id="settings-root"></div>
          <div id="edit-root"></div>
        </main>`;
    });
    afterEach(() => {
      document.querySelector('.ss-preview')?.remove();
      closeSettings?.();
    });
    const preview = async (cfg) => {
      await openSettings(cfg, { focus: 'screensaver' });
      await settle();
      document.querySelector('[data-ss-prev="clock"]').click();
      await settle();
      return document.querySelector('.ss-preview .strip');
    };

    it('shows the forecast saved for the location being previewed', async () => {
      saveForecast(HERE);
      expect((await preview(HERE)).textContent).toContain('84°');
    });

    it('leaves out a forecast saved for a different location', async () => {
      saveForecast(ELSEWHERE);
      expect((await preview(HERE)).textContent).not.toContain('84°');
    });
  });
});
