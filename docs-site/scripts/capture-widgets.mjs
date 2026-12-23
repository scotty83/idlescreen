// Optional maintainer tool. With Playwright and Chromium installed, run
// node docs-site/scripts/capture-widgets.mjs [widget-id ...] from the repo.
// The docs build uses the checked-in captures and needs no browser.
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { DEMO_NOW_MS } from '../../site/demo/fixtures.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const output = root + 'docs-site/public/widget-examples/';
const sizes = {
  weather: [4, 5], aqi: [3, 3], surf: [4, 4],
  subway: [3, 3], lirr: [4, 4], mnr: [4, 3], njt: [4, 3], bus: [3, 3],
  amtrak: [4, 4], path: [3, 2], ferry: [4, 3], tfl: [3, 2], citibike: [4, 2],
  markets: [4, 3], marketsnews: [4, 3], sports: [4, 3], sportsnews: [4, 2],
  tennis: [4, 4], golf: [4, 4], f1: [4, 5],
  news: [4, 3], bsky: [4, 2], substack: [4, 2],
  history: [4, 3], quote: [4, 2], wotd: [3, 3],
  services: [4, 4], worldclock: [3, 3],
  art: [4, 4], photos: [4, 3], gdrivephotos: [4, 3], landscapes: [4, 3],
  apod: [4, 4], iptv: [3, 3],
};
const requested = process.argv.slice(2);
const include = (id) => !requested.length || requested.includes(id);
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  await mkdir(output, { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2,
    timezoneId: 'America/New_York', locale: 'en-US', reducedMotion: 'reduce',
  });
  // Use local code and demo data. Only the sports widgets' public image
  // hosts are needed. Never connect to a board, account or live feed.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (route.request().resourceType() === 'image' &&
        ['https://flagcdn.com', 'https://a.espncdn.com'].includes(url.origin)) return route.continue();
    if (url.origin !== 'https://board.test') return route.abort();
    const base = url.pathname.startsWith('/images/') ? 'frontdoor' : 'site';
    return route.fulfill({ path: root + base + url.pathname });
  });
  const capture = async (id, element, photo = false) => {
    const png = await element.screenshot({ animations: 'disabled' });
    const info = await sharp(png).webp(photo ? { quality: 91 } : { lossless: true }).toFile(output + id + '.webp');
    console.log(id, info.width, info.height);
  };
  await page.goto('https://board.test/_audit.html?ids=quote&meta=0&freeze=' + DEMO_NOW_MS);
  await page.waitForFunction(() => window.__audit);
  await page.evaluate(async () => {
    const { DEMO_VMS: data } = await import('/demo/fixtures.js');
    const { DEFAULT_CONFIG, normalizeConfig } = await import('/js/config.js');
    const { cardFor } = await import('/js/card.js');
    const { drawCard } = await import('/js/cardrun.js');
    const cfg = normalizeConfig(structuredClone(DEFAULT_CONFIG));
    // Use the same assets as the public homepage in place of remote media.
    data.art = { img: '/images/cypresses.webp', title: 'Wheat Field with Cypresses',
      artist: 'Vincent van Gogh', year: '1889', source: 'The Met' };
    data.apod.photo.url = '/images/m33.webp';
    for (const [id, image, title] of [['photos', 'lake', 'At the lake'],
      ['gdrivephotos', 'forest', 'Forest'], ['landscapes', 'aurora', '']]) {
      data[id] = { photos: [{ img: '/images/' + image + '.webp', title }] };
    }
    const { initExpand } = await import('/js/expand.js');
    initExpand(document.querySelector('#grid'));
    cfg.tfl.lines = data.tfl.lines.map((line) => line.id);
    // The default audit payload includes all trains and simulated track
    // assignments. Match the filters and fields in the production feeds.
    cfg.amtrak.dest = 'PHL';
    data.amtrak.destName = 'Philadelphia';
    data.njt.trains.forEach((train) => { train.track = null; train.status = ''; });
    data.path.sections[0].rows = data.path.sections[0].rows.slice(0, 2);
    data.bus.stops[0].arrivals.push({ min: null, dest: 'Wall St', distance: '6 stops away' });
    data.markets.updatedAt = Date.now() / 1000;
    data.marketsnews.items.push(
      { title: 'Treasury yields edge lower as investors await jobs data', source: 'MarketWatch', t: Date.now() - 2100000 },
      { title: 'Airlines add summer routes as demand picks up', source: 'Bloomberg', t: Date.now() - 4200000 },
      { title: 'Chip makers lead an afternoon rally in tech stocks', source: 'CNBC', t: Date.now() - 6300000 },
    );
    data.lirr.destName = 'Great Neck';
    data.lirr.departures = data.lirr.departures.filter((d) => d.branch === 'Port Washington');
    data.mnr.destName = 'Harlem-125th Street';
    cfg.worldclock.cities = [
      ['San Francisco', 'America/Los_Angeles'], ['New York', 'America/New_York'],
      ['London', 'Europe/London'], ['Mumbai', 'Asia/Kolkata'], ['Tokyo', 'Asia/Tokyo'],
    ].map(([label, zone]) => ({ label, zone }));
    window.showCard = async (id, [w, h]) => {
      document.querySelector('#grid').replaceChildren();
      const mod = await import('/js/widgets/' + id + '.js');
      if (id === 'surf') cfg.loc = { label: 'Long Beach, NY', lat: 40.58, lon: -73.66, units: 'F' };
      const vm = id === 'worldclock' ? await mod.fetchData(cfg) : data[id];
      const card = cardFor(mod, { w, h, x: 0, y: 0 });
      if (!drawCard(card, mod, vm, cfg)) throw Error('Could not draw ' + id);
      await document.fonts.ready;
    };
  });
  for (const [id, size] of Object.entries(sizes)) {
    if (!include(id)) continue;
    await page.evaluate(([id, size]) => window.showCard(id, size), [id, size]);
    const card = page.locator('.card');
    const photo = ['art', 'apod', 'photos', 'gdrivephotos', 'landscapes'].includes(id);
    if (photo) await card.locator('img').first().waitFor({ state: 'attached', timeout: 3000 });
    await card.locator('img').evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
    await capture(id, card, photo);
    if (id === 'worldclock') {
      await card.click();
      await capture('worldclock-full', page.locator('#expand-view'));
      await page.evaluate(async () => (await import('/js/expand.js')).closeExpand());
    }
  }
  if (include('chart')) {
    await page.goto('https://board.test/_settings-audit.html?section=chart&freeze=' + DEMO_NOW_MS);
    await page.locator('[data-topic-all]').waitFor({ timeout: 4000 });
    await capture('chart', page.locator('.settings__pane .rows--grid'));
  }
} finally {
  await browser.close();
}
