// A reader for Cloudflare Pages `_headers` files, as the deploy tests need it:
// an unindented line opens a path rule, each indented `Name: value` line under
// it belongs to that rule, and `#` lines are comments. Returns
// { [path]: [[name, value], ...] } in file order, so a test can assert on the
// exact headers a path is sent.
export function headerRules(text) {
  const rules = {};
  let path = null;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (/^\s/.test(line)) {
      const colon = line.indexOf(':');
      rules[path].push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
    } else {
      rules[(path = line.trim())] = [];
    }
  }
  return rules;
}

// The two lines that keep other sites from framing a page (site/_headers says
// why they are headers and not the pages' meta CSP).
export const FRAMING = [
  ['Content-Security-Policy', "frame-ancestors 'self'"],
  ['X-Frame-Options', 'SAMEORIGIN'],
];
