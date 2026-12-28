// The public demo imports the app's renderers, never its boot script. Compile
// only the fixture data used on these boards. No live feeds or account state.
import { navigation } from '../site/js/navigation.js';
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { WIDGET_IDS, isLaunched, isRetired } from '../site/js/config.js';
import { DEMO_NOW_MS, DEMO_VMS } from '../site/demo/fixtures.js';

export async function buildHome(repo, out) {
  const widgets = ['weather', 'markets', 'news', 'quote', 'subway', 'marketsnews', 'history', 'aqi'];
  const fixtures = Object.fromEntries(widgets.map((id) => [id, DEMO_VMS[id]]));
  fixtures.services = { ...DEMO_VMS.services, services: [] };
  fixtures.apod = { photo: { ...DEMO_VMS.apod.photo, url: '' } };
  fixtures.sports = { rows: DEMO_VMS.sports.rows.map(({ logo, ...row }) => row) };
  const manifest = JSON.parse(readFileSync(join(repo, 'site/data/art-manifest.json'), 'utf8'));
  const print = manifest.find((item) => item.title.startsWith('A Mild Breeze on a Fine Day'));
  if (!print) throw new Error('Missing art manifest entry for frontdoor/images/fuji.webp');
  const { title, artist, year } = print;

  // Let the browser cache the pictures separately, including across JS updates.
  const { metafile } = await build({
    absWorkingDir: repo,
    entryPoints: ['frontdoor/home.js'],
    outdir: out,
    entryNames: 'assets/home/[name]-[hash]',
    assetNames: 'assets/home/[name]-[hash]',
    publicPath: './',
    loader: { '.webp': 'file', '.mp4': 'file' },
    define: {
      ORBIT_FIXTURES: JSON.stringify(fixtures),
      ORBIT_ART: JSON.stringify({ title, artist, year }),
      DEMO_NOW_MS: String(DEMO_NOW_MS),
    },
    bundle: true,
    minify: true,
    target: 'es2021',
    metafile: true,
  });
  const outputs = Object.keys(metafile.outputs).map((path) =>
    relative(out, join(repo, path)).replaceAll('\\', '/'),
  );
  let html = readFileSync(join(repo, 'frontdoor/index.html'), 'utf8');
  for (const ext of ['js', 'css']) {
    const file = outputs.find((path) => path.endsWith('.' + ext));
    if (!file) throw new Error('Missing homepage bundle: ' + ext);
    html = html.replace('"home.' + ext + '"', '"' + file + '"');
  }
  html = html.replace('<!-- site navigation -->', navigation('home'));
  const available = WIDGET_IDS.filter((id) => isLaunched(id, 'idlescreen.app') && !isRetired(id));
  writeFileSync(join(out, 'index.html'), html.replace('{{widgetCount}}', String(available.length)));
  return outputs;
}
