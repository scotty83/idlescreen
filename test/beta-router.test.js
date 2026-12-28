import { describe, it, expect } from 'vitest';
import router from '../beta-router.js';

// Which asset a beta address is answered with.
async function asked(url) {
  let got = null;
  await router.fetch(new Request(url), { ASSETS: { fetch: (r) => { got = new URL(r.url); return new Response(''); } } });
  return got.pathname + got.search;
}

describe('the beta router', () => {
  it('serves the guide at the root of the .io twins only, and passes the rest through', async () => {
    expect(await asked('https://beta.idlescreen.io/')).toBe('/info');
    expect(await asked('https://beta.idlescreen.app/')).toBe('/');
    expect(await asked('https://beta.idlescreen.app/js/main.js?v=1')).toBe('/js/main.js?v=1');
  });
});
