/**
 * @vitest-environment happy-dom
 *
 * The "is this folder reachable?" check on the photo-setup page, and the same one
 * behind the setup page's Google Drive field. Any 503 used to
 * read as "the server needs a Google Drive key"; only the worker's own word for
 * that (gdrive_not_configured) may say so.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const FOLDER = 'https://drive.google.com/drive/folders/1RHow60mcBwzMturimQSbziK3hqCvP2lz';

function page(file) {
  const html = readFileSync(resolve(process.cwd(), 'site', file), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body'), html.indexOf('<script type="module"'));
  vi.resetModules();
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

async function checkWith({ link, button, status: line }, status, body) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
  document.querySelector(link).value = FOLDER;
  document.querySelector(button).click();
  const out = document.querySelector(line);
  await vi.waitFor(() => expect(out.textContent).not.toMatch(/^(Checking…)?$/));
  return out.textContent;
}

describe('the photo-setup folder check', () => {
  beforeEach(async () => {
    page('photo-setup.html');
    await import('../site/js/photo-setup.js');
  });
  const check = (...answer) => checkWith({ link: '#ps-gdrive-link', button: '#ps-gdrive-check', status: '#ps-gdrive-status' }, ...answer);

  it('names the missing key when the worker says there is none', async () => {
    expect(await check(503, '{"error":"gdrive_not_configured"}')).toContain('GDRIVE_KEY');
  });

  it('does not blame the key for any other 503', async () => {
    expect(await check(503, '<html>Service Unavailable</html>')).not.toContain('GDRIVE_KEY');
    expect(await check(503, '{"error":"internal_error"}')).not.toContain('GDRIVE_KEY');
  });

  it('still accepts a folder with photos', async () => {
    expect(await check(200, '{"photos":[{},{}]}')).toBe('✓ Found 2 photos.');
  });
});

describe('the setup page\'s Google Drive field', () => {
  beforeEach(async () => {
    page('setup.html');
    // The page boots on import. Its station lists are not needed here: each
    // section renders on its own, and one that cannot load is only logged.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await import('../site/js/settings/setup.js');
    // The section after this one, so its button is wired by now.
    await vi.waitFor(() => expect(document.querySelector('#services-list').children.length).toBeGreaterThan(0));
  });
  const check = (...answer) => checkWith({ link: '#gdrivephotos-album', button: '#gdrivephotos-add', status: '#gdrivephotos-status' }, ...answer);

  it('names the missing key when the worker says there is none', async () => {
    expect(await check(503, '{"error":"gdrive_not_configured"}')).toContain('GDRIVE_KEY');
  });

  it('does not blame the key for any other 503', async () => {
    expect(await check(503, '<html>Service Unavailable</html>')).not.toContain('GDRIVE_KEY');
    expect(await check(503, '{"error":"internal_error"}')).toContain('Couldn\'t open that folder');
  });

  it('still accepts a folder with photos', async () => {
    expect(await check(200, '{"photos":[{},{}]}')).toBe('Found 2 photos.');
  });
});
