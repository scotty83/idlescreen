import { describe, it, expect } from 'vitest';
import router from '../beta-router.js';

// Which asset a beta address is answered with.
async function asked(url) {
  let got = null;
  await router.fetch(new Request(url), { ASSETS: { fetch: (r) => { got = new URL(r.url); return new Response(''); } } });
  return got.pathname + got.search;
}

describe('the beta router', () => {
  it('answers the train test page by any spelling a board may be given', async () => {
    for (const path of ['/_train-test', '/train-test', '/\\_train-test', '/%5C_train-test', '/%5c_train-test']) {
      expect(await asked(`https://beta.idlescreen.app${path}?run=2`)).toBe('/_train-test?run=2');
    }
  });

  it('serves the guide at the root of the .io twins only, and passes the rest through', async () => {
    expect(await asked('https://beta.idlescreen.io/')).toBe('/info');
    expect(await asked('https://beta.idlescreen.app/')).toBe('/');
    expect(await asked('https://beta.idlescreen.app/js/main.js?v=1')).toBe('/js/main.js?v=1');
  });
});
