// ORBIT_FIXTURES and DEMO_NOW_MS come from the app's offline demo at build time.
import { SERVICE_CHOICES } from '../site/js/widgets/services.js';
import galaxy from './images/m33.webp';
import painting from './images/cypresses.webp';

export const sample = ORBIT_FIXTURES;
// Illustrative session prices. Derive the displayed change and percentage from
// the same first and last values that draw each sparkline.
const watchlist = [
  [
    'ANT',
    'Anthropic',
    [167.8, 168.65, 168.2, 169.78, 170.68, 170.09, 169.85, 171.31, 171.04, 172.26, 173.12, 172.65, 173.43, 174.18],
  ],
  [
    'NVDA',
    'NVIDIA',
    [182.25, 181.49, 181.12, 182.86, 183.34, 183.02, 182.68, 183.1, 184.68, 184.12, 185.27, 185.6, 184.97, 185.83],
  ],
  [
    'AAPL',
    'Apple',
    [
      249.56, 251.02, 250.35, 249.94, 250.12, 248.21, 247.39, 247.77, 248.85, 248.18, 248.47, 248.25, 247.09,
      247.68,
    ],
  ],
  [
    'META',
    'Meta Platforms',
    [
      624.91, 628.11, 632.03, 630.48, 629.18, 631.32, 635.9, 637.32, 634.12, 633.52, 635.85, 634.38, 637.91,
      638.55,
    ],
  ],
  [
    'SPCX',
    'SpaceX',
    [173.4, 171.73, 172.84, 171.05, 171.61, 173.71, 176.3, 178.49, 177.8, 177.1, 179.2, 181.32, 179.18, 180.64],
  ],
  [
    'CSCO',
    'Cisco Systems',
    [78.52, 78.38, 78.7, 78.61, 78.12, 78.45, 78.08, 77.93, 77.61, 77.68, 77.51, 77.77, 77.89, 77.82],
  ],
  [
    'AMZN',
    'Amazon',
    [227.2, 227.87, 229.51, 229.36, 228.89, 229.66, 229.18, 229.02, 228.4, 227.52, 227.92, 228.48, 229.12, 229.78],
  ],
  [
    'TSLA',
    'Tesla',
    [406.3, 410.2, 410.85, 408.68, 403.6, 404.19, 402.35, 400.98, 401.6, 399.25, 395.62, 396.37, 397.35, 396.94],
  ],
];
for (const [symbol, name, spark] of watchlist) {
  const price = spark.at(-1),
    change = price - spark[0];
  sample.markets.indices.push({ symbol, name, spark, price, change, changePct: (change / spark[0]) * 100 });
}

sample.services.services = SERVICE_CHOICES.map(([id, label]) => ({
  id,
  label,
  state: 'ok',
  note: 'All systems operational',
  incidents: [],
}));

sample.apod.photo.url = galaxy;
sample.marketsnews.items.push(
  ...[
    ['Treasury yields edge lower as investors await jobs data', 'MarketWatch'],
    ['Airlines add summer routes as demand picks up', 'Bloomberg'],
    ['Chip makers lead an afternoon rally in tech stocks', 'CNBC'],
    ['Grocery prices ease for a third straight month', 'NYT Business'],
    ['Oil prices slip as inventories rise', 'FT Markets'],
    ['Retailers look ahead to the back-to-school season', 'WSJ Markets'],
    ['A closer look at the numbers behind the opening bell', 'CNBC'],
  ].map(([title, source], i) => ({ title, source, t: DEMO_NOW_MS - (i + 1) * 2100000 })),
);
sample.art = {
  img: painting,
  title: 'Wheat Field with Cypresses',
  artist: 'Vincent van Gogh',
  year: '1889',
  source: 'The Met',
};
sample.news.items.push(
  {
    title: 'Harbor tunnel repairs will close two lanes overnight',
    source: 'NYT New York',
    t: DEMO_NOW_MS - 7 * 3600000,
  },
  {
    title: 'Grocery prices ease for a third straight month',
    source: 'NYT Business',
    t: DEMO_NOW_MS - 8 * 3600000,
  },
  { title: 'Museum Mile festival returns with expanded hours', source: 'Gothamist', t: DEMO_NOW_MS - 9 * 3600000 },
  {
    title: 'Port Authority approves the terminal redesign',
    source: 'NYT Top Stories',
    t: DEMO_NOW_MS - 10 * 3600000,
  },
);
// These events occurred on July 2. Local noon keeps the date the same in
// every visitor's time zone, even where DEMO_NOW_MS is July 3.
sample.history.date = new Date(2026, 6, 2, 12).getTime();
sample.weather.alerts = [];
sample.subway.lines = [
  { line: '4', ok: true, headers: [] },
  sample.subway.lines[3],
  sample.subway.lines[4],
  { line: 'N', ok: true, headers: [] },
  sample.subway.lines[0],
];
