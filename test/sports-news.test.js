import { fetchAll, fetchBskyRows } from '../site/js/widgets/posts.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { logoUrl, fetchData as sportsFetch } from '../site/js/widgets/sports.js';
import { mapTeamSummary, digestSchedule, pickLogo, LEAGUE_PATHS } from '../worker/src/sports.js';
import { mapPosts } from '../site/js/widgets/posts.js';
import { fetchHeadlines } from '../site/js/widgets/newscore.js';
import * as substackMod from '../site/js/widgets/substack.js';
import * as bskyMod from '../site/js/widgets/bsky.js';
import * as newsMod from '../site/js/widgets/news.js';
import * as marketsnewsMod from '../site/js/widgets/marketsnews.js';
import * as sportsnewsMod from '../site/js/widgets/sportsnews.js';
import { parseRss, mergeNews, ageLabel } from '../site/js/widgets/news.js';
import { renderHeadlines } from '../site/js/widgets/newscore.js';

describe('mapTeamSummary', () => {
  const espn = (state, detail, scores) => ({
    team: {
      abbreviation: 'NYM', shortDisplayName: 'Mets',
      record: { items: [{ summary: '48-37' }] },
      logos: [
        { href: 'https://a.espncdn.com/i/teamlogos/mlb/500/nym.png', rel: ['full', 'default'] },
        { href: 'https://a.espncdn.com/i/teamlogos/mlb/500-dark/nym.png', rel: ['full', 'dark'] },
      ],
      nextEvent: [{
        date: '2026-07-03T23:15Z',
        competitions: [{
          status: { type: { state, shortDetail: detail } },
          competitors: [
            { homeAway: 'away', team: { abbreviation: 'NYM' }, score: scores?.[0] },
            { homeAway: 'home', team: { abbreviation: 'ATL' }, score: scores?.[1] },
          ],
        }],
      }],
    },
  });
  it('maps an upcoming game', () => {
    const row = mapTeamSummary(espn('pre', '7/3 - 7:15 PM EDT'), 'L 3-9 vs TOR · Final', 'mlb');
    expect(row).toMatchObject({ abbr: 'NYM', record: '48-37', state: 'pre', lastLine: 'L 3-9 vs TOR · Final' });
    expect(row.line).toBe('@ ATL · 7/3 - 7:15 PM EDT');
    expect(row.logo).toContain('500-dark'); // dark variant wins on dark cards
  });
  it('maps a live game with score', () => {
    const row = mapTeamSummary(espn('in', 'Bot 7th', [{ value: 3 }, { value: 2 }]), null, 'mlb');
    expect(row.line).toBe('3-2 @ ATL · Bot 7th');
    expect(row.state).toBe('in');
  });
  it('maps a final with W/L', () => {
    expect(mapTeamSummary(espn('post', 'Final', [{ value: 5 }, { value: 2 }]), null, 'mlb').line).toBe('W 5-2 @ ATL · Final');
    expect(mapTeamSummary(espn('post', 'Final', [{ value: 1 }, { value: 2 }]), null, 'mlb').line).toBe('L 1-2 @ ATL · Final');
  });
  it('survives teams with no scheduled events and covers all leagues', () => {
    expect(mapTeamSummary({ team: { abbreviation: 'X', shortDisplayName: 'X' } }, null, 'nfl').line).toBe('No scheduled games');
    expect(Object.keys(LEAGUE_PATHS)).toEqual(['mlb', 'nfl', 'nba', 'nhl', 'mls', 'epl']);
  });
});

describe('news parsing', () => {
  const RSS = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Big headline &amp; more]]></title><pubDate>Thu, 02 Jul 2026 12:00:00 +0000</pubDate></item>
    <item><title>Second story</title><pubDate>Thu, 02 Jul 2026 10:00:00 +0000</pubDate></item>
    <item><description>no title, skipped</description></item>
  </channel></rss>`;
  it('parses items with CDATA and entities', () => {
    const items = parseRss(RSS, 'NYT');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ title: 'Big headline & more', source: 'NYT' });
    expect(items[0].t).toBe(Date.parse('2026-07-02T12:00:00Z'));
  });
  it('captures the article link and summary for the tap-to-read story view', () => {
    const xml = `<rss><channel>
      <item><title>Markets slip</title><link>https://example.com/a?utm=rss</link><description><![CDATA[Stocks <b>fell</b> as oil rose.]]></description><pubDate>Thu, 02 Jul 2026 12:00:00 +0000</pubDate></item>
      <item><title>No summary here</title><link>https://example.com/b</link><pubDate>Thu, 02 Jul 2026 11:00:00 +0000</pubDate></item>
    </channel></rss>`;
    const [a, b] = parseRss(xml, 'X');
    expect(a.link).toBe('https://example.com/a?utm=rss');
    expect(a.desc).toBe('Stocks fell as oil rose.'); // HTML stripped out of the summary
    expect(b.link).toBe('https://example.com/b');
    expect(b.desc).toBe(''); // missing description -> empty, never undefined
  });
  it('cleans entity-ENCODED markup and named entities out of the summary', () => {
    // NPR emits its <em> markup as entities (&lt;em&gt;); the raw string below is
    // exactly what the live feed served the day this was reported.
    const xml = `<rss><channel>
      <item><title>Nun</title><description>Her memoir is C&lt;em&gt;loistered: My Years as a Nun.&lt;/em&gt;&#160;Originally published &amp;mdash; March 20, 2024.</description><pubDate>Thu, 02 Jul 2026 12:00:00 +0000</pubDate></item>
    </channel></rss>`;
    const [a] = parseRss(xml, 'NPR');
    expect(a.desc).not.toMatch(/<\/?em>/); // no literal tags leak
    expect(a.desc).not.toContain('&lt;'); // no residual entities
    expect(a.desc).toContain('Cloistered: My Years as a Nun.');
    expect(a.desc).toContain('—'); // &amp;mdash; (double-encoded) resolves to an em dash
  });
  it('drops a non-http link (relative/guid) so no broken QR is offered', () => {
    const xml = `<rss><channel>
      <item><title>Relative link</title><link>/local/path</link><pubDate>Thu, 02 Jul 2026 12:00:00 +0000</pubDate></item>
    </channel></rss>`;
    expect(parseRss(xml, 'X')[0].link).toBe('');
  });
  it('decodes hex and decimal numeric character references', () => {
    // Regression: MarketWatch emits hex refs (&#x2019;); only decimal was
    // decoded, so "Here&#x2019;s" survived and rendered the literal entity.
    const xml = `<rss><channel>
      <item><title>Here&#x2019;s what it means &#8212; part &#x33;</title><pubDate>Thu, 02 Jul 2026 12:00:00 +0000</pubDate></item>
    </channel></rss>`;
    expect(parseRss(xml, 'MW')[0].title).toBe('Here’s what it means — part 3');
  });
  it('merges sources newest-first and drops far-future items', () => {
    const now = Date.parse('2026-07-02T13:00:00Z');
    const merged = mergeNews([
      parseRss(RSS, 'A'),
      [{ title: 'future skew', t: now + 7200e3, source: 'B' }, { title: 'fresh', t: now - 60e3, source: 'B' }],
    ], now);
    expect(merged[0].title).toBe('fresh');
    expect(merged.some((i) => i.title === 'future skew')).toBe(false);
  });
  it('dedupes the same story carried by overlapping feeds, keeping the newest', () => {
    const now = Date.parse('2026-07-02T13:00:00Z');
    const merged = mergeNews([
      [{ title: 'How the Heat Is Upending Plans', t: now - 3600e3, source: 'NYT Top Stories' }],
      [
        { title: 'How the Heat Is Upending Plans', t: now - 1800e3, source: 'NYT New York' },
        { title: 'A different story', t: now - 60e3, source: 'NYT New York' },
      ],
    ], now);
    expect(merged).toHaveLength(2);
    const dupe = merged.find((i) => i.title.startsWith('How the Heat'));
    expect(dupe.source).toBe('NYT New York'); // newest copy wins
  });
  it('collapses cross-outlet retellings of one story, keeping the newest telling', () => {
    // The player-trade case Sean hit: four outlets, one event, one card row.
    const now = Date.parse('2026-07-31T13:00:00Z');
    const merged = mergeNews([
      [{ title: 'Twins add A.J. Minter as Mets begin sell-off: MLB Trade Grades', t: now - 600e3, source: 'The Athletic' }],
      [{ title: 'Mets trade reliever A.J. Minter to Twins for prospects', t: now - 3600e3, source: 'ESPN' }],
      [{ title: 'A.J. Minter heads to Minnesota as Mets, Twins strike trade', t: now - 7200e3, source: 'CBS Sports' }],
      [{ title: 'Rangers place goalie on waivers', t: now - 900e3, source: 'ESPN' }],
    ], now);
    expect(merged.filter((i) => /Minter/.test(i.title))).toHaveLength(1);
    expect(merged.find((i) => /Minter/.test(i.title)).source).toBe('The Athletic'); // newest telling
    expect(merged.some((i) => /Rangers/.test(i.title))).toBe(true);
  });
  it('never merges distinct stories that merely share a team', () => {
    const now = Date.parse('2026-07-31T13:00:00Z');
    const merged = mergeNews([
      [{ title: 'Mets trade reliever A.J. Minter to Twins', t: now - 600e3, source: 'A' }],
      [{ title: 'Mets trade outfielder Alvarez to Mariners', t: now - 900e3, source: 'B' }],
    ], now);
    expect(merged).toHaveLength(2);
  });
  it('never merges stories a day or more apart (analysis is not its news piece)', () => {
    const now = Date.parse('2026-07-31T13:00:00Z');
    const merged = mergeNews([
      [{ title: 'Mets trade reliever A.J. Minter to Twins for prospects', t: now - 600e3, source: 'A' }],
      [{ title: 'Mets trade of A.J. Minter to Twins graded by prospects experts', t: now - 26 * 3600e3, source: 'B' }],
    ], now);
    expect(merged).toHaveLength(2);
  });
  it('never merges on fewer than three shared informative tokens', () => {
    const now = Date.parse('2026-07-31T13:00:00Z');
    const merged = mergeNews([
      [{ title: 'Yankees win big', t: now - 600e3, source: 'A' }],
      [{ title: 'Yankees win streak reaches nine', t: now - 900e3, source: 'B' }],
    ], now);
    expect(merged).toHaveLength(2);
  });
  it('leaves undated items alone (fuzzy matching needs a clock)', () => {
    const now = Date.parse('2026-07-31T13:00:00Z');
    const merged = mergeNews([
      [{ title: 'Mets trade reliever A.J. Minter to Twins for prospects', t: 0, source: 'A' }],
      [{ title: 'Twins land A.J. Minter in trade with Mets for prospects', t: 0, source: 'B' }],
    ], now);
    expect(merged).toHaveLength(2);
  });

  it('labels ages compactly', () => {
    const now = 1783000000000;
    expect(ageLabel(now - 5 * 60e3, now)).toBe('5m');
    expect(ageLabel(now - 3 * 3600e3, now)).toBe('3h');
    expect(ageLabel(now - 2 * 86400e3, now)).toBe('2d');
    expect(ageLabel(0, now)).toBe('');
  });
});

describe('renderHeadlines fill-to-fit', () => {
  // A fake card body: scrollHeight is derived from the rendered content
  // (rowPx per full headline, clampPx per clamped one), so we can drive the
  // measure loop without a real layout engine. The overflow count rides the
  // title badge (out of flow), so it never enters the measurement; the fake's
  // closest() has no querySelector, making setMoreBadge a deliberate no-op.
  const fakeBody = ({ clientHeight = 0, rowPx = 60, clampPx = 35, dataH = 4 } = {}) => {
    let html = '';
    return {
      closest: () => ({ dataset: { w: '4', h: String(dataH) } }),
      clientHeight,
      get scrollHeight() {
        // class="headline" only matches un-clamped rows (the clamped row's
        // class attribute is "headline headline--clamp"), so the two heights
        // can be modeled separately.
        const rows = (html.match(/class="headline"/g) || []).length;
        const clamped = (html.match(/headline--clamp/g) || []).length;
        return rows * rowPx + clamped * clampPx;
      },
      set innerHTML(v) { html = v; },
      get innerHTML() { return html; },
    };
  };
  const vm = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ title: `H${i}`, source: 'NYT', t: 0 })), nowMs: 0 });
  const count = (el) => (el.innerHTML.match(/class="headline"/g) || []).length;
  const opts = { widgetId: 'news', emptyHint: 'none' };

  it('falls back to the static estimate with no layout (tests/happy-dom)', () => {
    const el = fakeBody({ clientHeight: 0 });        // cap('news',4,4)=4 → 30 items → show cap
    renderHeadlines(el, vm(30), opts);
    expect(count(el)).toBe(4);
    expect(el.innerHTML).not.toContain('more');      // no in-flow hint row anymore
  });
  it('grows to fill a card with room (one-line titles)', () => {
    const el = fakeBody({ clientHeight: 330, rowPx: 60 });
    renderHeadlines(el, vm(30), opts);
    expect(count(el)).toBe(5);                        // 5*60=300 ≤ 330; 6th (360) overflows
    expect(el.innerHTML).not.toContain('headline--clamp'); // clamped 6th (335) overflows too
    expect(el.scrollHeight).toBeLessThanOrEqual(el.clientHeight);
  });
  it('shrinks when even the static estimate overflows a short card', () => {
    const el = fakeBody({ clientHeight: 150, rowPx: 60 });
    renderHeadlines(el, vm(30), opts);
    expect(count(el)).toBe(2);                        // 2*60=120 ≤ 150; 3 rows overflow
    expect(el.scrollHeight).toBeLessThanOrEqual(el.clientHeight);
  });
  it('shows all items when they all fit', () => {
    const el = fakeBody({ clientHeight: 338, rowPx: 60 });
    renderHeadlines(el, vm(4), opts);
    expect(count(el)).toBe(4);
    expect(el.innerHTML).not.toContain('headline--clamp');
  });
  it('spends leftover slack on one extra title-clamped headline', () => {
    // 4 full rows = 240 ≤ 280, a 5th full row (300) overflows, but a clamped
    // 5th fits: 4*60 + 35 = 275 ≤ 280.
    const el = fakeBody({ clientHeight: 280, rowPx: 60, clampPx: 35 });
    renderHeadlines(el, vm(30), opts);
    expect(count(el)).toBe(4);                       // full rows
    expect(el.innerHTML).toContain('headline--clamp'); // + one clamped row
    expect(el.scrollHeight).toBeLessThanOrEqual(el.clientHeight);
  });
  it('keeps the plain fit when even a clamped row cannot fit', () => {
    // 5 full rows = 300 exactly fills; a clamped 6th (335) overflows.
    const el = fakeBody({ clientHeight: 300, rowPx: 60, clampPx: 35 });
    renderHeadlines(el, vm(30), opts);
    expect(count(el)).toBe(5);
    expect(el.innerHTML).not.toContain('headline--clamp');
  });
});

describe('digestSchedule + logoUrl', () => {
  it('extracts the last completed game as a W/L line', () => {
    const sched = { events: [
      { competitions: [{ status: { type: { state: 'post', shortDetail: 'Final' } }, competitors: [
        { homeAway: 'away', team: { abbreviation: 'NYM' }, score: { value: 3 } },
        { homeAway: 'home', team: { abbreviation: 'TOR' }, score: { value: 9 } },
      ]}]},
      { competitions: [{ status: { type: { state: 'pre' } }, competitors: [] }] },
    ]};
    expect(digestSchedule(sched, 'NYM')).toBe('L 3-9 @ TOR · Final');
    expect(digestSchedule({ events: [] }, 'NYM')).toBeNull();
  });
  it('builds right-sized combiner urls', () => {
    expect(logoUrl('https://a.espncdn.com/i/teamlogos/mlb/500/nym.png', 80))
      .toBe('https://a.espncdn.com/combiner/i?img=%2Fi%2Fteamlogos%2Fmlb%2F500%2Fnym.png&h=80&w=80');
    expect(logoUrl(null)).toBeNull();
  });
});

describe('pickLogo', () => {
  it('prefers the non-scoreboard dark variant, falls back sanely', () => {
    const logos = [
      { href: 'default.png', rel: ['full', 'default'] },
      { href: 'sb-dark.png', rel: ['full', 'scoreboard', 'dark'] },
      { href: 'dark.png', rel: ['full', 'dark'] },
    ];
    expect(pickLogo(logos)).toBe('dark.png');
    expect(pickLogo([{ href: 'only.png', rel: ['full', 'default'] }])).toBe('only.png');
    expect(pickLogo([])).toBeNull();
    expect(pickLogo()).toBeNull();
  });
});

describe('mapPosts', () => {
  it('merges accounts newest-first and tolerates empty accounts', () => {
    const vm = mapPosts([
      [{ title: 'Older post', t: 1000e3, source: 'ACX' }],
      [{ title: 'Newest post', t: 2000e3, source: 'NYT', link: 'https://ex.com/p', desc: 'summary' }],
      [],
    ], 2100e3);
    expect(vm.items.map((i) => i.title)).toEqual(['Newest post', 'Older post']);
    expect(vm.items[0].source).toBe('NYT');
    // link + desc survive the merge so renderHeadlines makes the row tap-to-read.
    expect(vm.items[0]).toMatchObject({ link: 'https://ex.com/p', desc: 'summary' });
  });
  it('keeps two authors on the same topic (no cross-outlet same-story merge)', () => {
    // The trade trio that collapses to one row on the news cards: here they are
    // three followed authors, so all three posts stay.
    const now = Date.parse('2026-07-31T13:00:00Z');
    const perAccount = [
      [{ title: 'Twins add A.J. Minter as Mets begin sell-off: MLB Trade Grades', t: now - 600e3, source: 'A' }],
      [{ title: 'Mets trade reliever A.J. Minter to Twins for prospects', t: now - 3600e3, source: 'B' }],
      [{ title: 'A.J. Minter heads to Minnesota as Mets, Twins strike trade', t: now - 7200e3, source: 'C' }],
    ];
    expect(mapPosts(perAccount, now).items.map((i) => i.source)).toEqual(['A', 'B', 'C']);
    // The news path over the same rows still merges them (unchanged behavior).
    expect(mergeNews(perAccount, now)).toHaveLength(1);
  });
  it('still collapses an exact repeat of the same post', () => {
    const now = Date.parse('2026-07-31T13:00:00Z');
    const vm = mapPosts([
      [{ title: 'The Hidden Cost of Meetings', t: now - 600e3, source: 'ACX', link: 'https://ex.com/a' }],
      [{ title: 'The hidden cost of meetings!', t: now - 900e3, source: 'ACX', link: 'https://ex.com/a' }],
    ], now);
    expect(vm.items).toHaveLength(1);
    expect(vm.items[0].t).toBe(now - 600e3); // newest copy wins
  });
});

describe('fetchBskyRows', () => {
  const feed = { feed: [
    { post: { uri: 'at://did:plc:abc/app.bsky.feed.post/3krkey1', author: { handle: 'jane.bsky.social', did: 'did:plc:abc' }, record: { text: 'hello world', createdAt: '2026-07-02T00:00:00Z' } } },
    { reason: {}, post: { uri: 'at://x/app.bsky.feed.post/rp', author: { handle: 'h' }, record: { text: 'a repost' } } }, // reposts: their words, not others'
    { post: { uri: 'not-an-at-uri', author: { handle: 'h' }, record: { text: 'unlinkable but shown' } } }, // malformed uri → no link
  ] };
  it('builds the bsky.app permalink from the post uri + handle, skips reposts', async () => {
    const rows = await fetchBskyRows({ id: 'jane.bsky.social', label: 'Jane' }, { fetchJSON: async () => feed });
    expect(rows).toHaveLength(2); // repost filtered out
    expect(rows[0]).toMatchObject({ title: 'hello world', source: 'Jane', link: 'https://bsky.app/profile/jane.bsky.social/post/3krkey1' });
    expect(rows[1].link).toBe(''); // malformed uri → still shown, just not tappable
  });
});

describe('mergeNews non-ASCII dedupe', () => {
  it('keeps emoji-only / CJK / Cyrillic posts instead of collapsing to one', () => {
    const items = ['🔥', '🎉🎉', 'こんにちは世界', 'Привет мир', 'Hello world'].map((t, i) => ({ title: t, t: 1000 - i, source: 'x' }));
    const out = mergeNews([items], 2000);
    expect(out).toHaveLength(5);
  });
});

describe('old stories say so (feedAge)', () => {
  const xml = (title) => `<rss><channel><item><title>${title}</title><link>https://x.test/${title}</link><pubDate>Tue, 15 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
  const SRC = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, [id, id.toUpperCase(), 'proxy', id, 'x']]));
  const net = (answers) => ({
    fetchJSON: async (url) => {
      const a = answers[url.split('/').pop()];
      if (!a) throw new Error('down');
      return a;
    },
  });
  const get = (answers, ids = ['a', 'b']) => fetchHeadlines(ids, SRC, net(answers));

  it('marks the card when every source with stories is old, as of the newest of them', async () => {
    const vm = await get({
      a: { xml: xml('One'), stale: true, updatedAt: 1000 }, b: { xml: xml('Two'), stale: true, updatedAt: 2000 },
    });
    expect(vm).toMatchObject({ stale: true, updatedAt: 2000 });
    expect(vm.items).toHaveLength(2);
  });
  it('leaves a card with one current source alone', async () => {
    const vm = await get({ a: { xml: xml('One'), stale: true, updatedAt: 1000 }, b: { xml: xml('Two'), stale: false, updatedAt: 2000 } });
    expect(Object.keys(vm).sort()).toEqual(['got', 'items']);
  });
  it('counts neither a source that is down nor a current one with no stories', async () => {
    const vm = await get({ a: { xml: xml('One'), stale: true, updatedAt: 1000 }, b: { xml: '', stale: false, updatedAt: 2000 } }, ['a', 'b', 'c']);
    expect(vm).toMatchObject({ stale: true, updatedAt: 1000 });
  });
  it('asks only the sources whose stories are on the card, not ones filtered or deduplicated away', async () => {
    const answers = { a: { xml: xml('Mets'), stale: true, updatedAt: 1000 }, b: { xml: xml('Yankees'), stale: false, updatedAt: 2000 } };
    const mets = await fetchHeadlines(['a', 'b'], SRC, net(answers), { filter: (i) => i.title === 'Mets' });
    expect(mets).toMatchObject({ stale: true, updatedAt: 1000 });
    // Nothing left to show: the current source did say so just now.
    const none = await fetchHeadlines(['a', 'b'], SRC, net(answers), { filter: () => false });
    expect(none.items).toEqual([]);
    expect(none.stale).toBeUndefined();
  });
  it('does the same for Substack, whose worker route serves its last good copy', async () => {
    const digest = (stale, updatedAt) => ({ posts: [{ title: `P${updatedAt}`, t: 1_797_000_000, url: '', subtitle: '' }], stale, updatedAt });
    const run = (one, two) => substackMod.fetchData(
      { substack: { pubs: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }] } },
      { fetchJSON: async (url) => (url.endsWith('=one') ? one : two) },
    );
    expect(await run(digest(true, 10), digest(true, 20))).toMatchObject({ stale: true, updatedAt: 20 });
    expect((await run(digest(true, 10), digest(false, 20))).stale).toBeUndefined();
  });
});

describe('fetchAll total-failure resilience', () => {
  const rejecting = async () => { throw new Error('down'); };
  it('throws when every account rejects (so the stale cache survives)', async () => {
    await expect(fetchAll([{ id: 'a' }, { id: 'b' }], rejecting, {})).rejects.toThrow();
  });
  it('resolves with the survivors on partial failure', async () => {
    const one = async (acct) => (acct.id === 'a' ? [{ title: 'hi', t: 1e12, source: 'A' }] : Promise.reject(new Error('down')));
    const vm = await fetchAll([{ id: 'a' }, { id: 'b' }], one, {});
    expect(vm.items).toHaveLength(1);
  });
  it('resolves empty when there are no accounts', async () => {
    const vm = await fetchAll([], rejecting, {});
    expect(vm.items).toEqual([]);
  });
});

describe('one failed source keeps its last good rows (carry.js)', () => {
  const NOW = Date.parse('2026-12-22T18:00:00Z');
  const S = NOW / 1000;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());
  const xml = (title, min) => `<rss><channel><item><title>${title}</title><link>https://x.test/1</link><pubDate>${new Date(NOW - min * 60e3).toUTCString()}</pubDate></item></channel></rss>`;
  const SRC = { a: ['a', 'A', 'proxy', 'a'], b: ['b', 'B', 'proxy', 'b'] };
  const down = (status = 502) => Object.assign(new Error('down'), { status });
  const net = (answers) => ({ fetchJSON: async (url) => {
    const a = answers[url.split(/[/=]/).pop()];
    if (a instanceof Error) throw a;
    return a;
  } });
  const good = { a: { xml: xml('Alpha', 5) }, b: { xml: xml('Beta', 9) } };
  const news = (answers, last) => fetchHeadlines(['a', 'b'], SRC, net(answers), { last });
  const titles = (vm) => vm.items.map((i) => i.title);

  it('keeps a failed outlet beside a current one, without calling the card old', async () => {
    const last = await news(good);
    const vm = await news({ ...good, b: down() }, last);
    expect(titles(vm)).toEqual(['Alpha', 'Beta']);
    expect(vm.stale).toBeUndefined();
  });
  it('dates carried stories by the fetch that got them, through repeated failures, and drops them after a day', async () => {
    let vm = await news(good);
    vi.setSystemTime(NOW + 3600e3);
    vm = await news({ ...good, b: down() }, vm);
    expect(vm.got).toEqual({ a: S + 3600, b: S });
    // Nothing live at all still throws: the card keeps its whole payload instead.
    await expect(news({ a: { xml: '' }, b: down() }, vm)).rejects.toThrow();
    vi.setSystemTime(NOW + 24 * 3600e3 + 1000);
    vm = await news({ ...good, b: down() }, vm);
    expect(titles(vm)).toEqual(['Alpha']);
  });
  it('is as old as its stories when only carried ones are left', async () => {
    const last = await news(good);
    vi.setSystemTime(NOW + 600e3);
    const vm = await fetchHeadlines(['a', 'b'], SRC, net({ ...good, b: down() }), { last, filter: (i) => i.title === 'Beta' });
    expect(titles(vm)).toEqual(['Beta']);
    expect(vm).toMatchObject({ stale: true, updatedAt: S });
    const accts = [{ id: 'a' }, { id: 'b' }];
    const posts = await fetchAll(accts, async (a) => { if (a.id === 'b') throw down(); return []; }, {}, { last });
    expect(posts).toMatchObject({ stale: true, updatedAt: S, items: [{ title: 'Beta' }] });
  });
  it('counts the day from when the worker got the stories, and never from an invented time', async () => {
    const at = async (over) => (await news({ ...good, b: { ...good.b, ...over } })).got.b;
    expect(await at({ stale: false, updatedAt: S - 600 })).toBe(S - 600); // a cached fresh answer
    expect(await at({ stale: true, updatedAt: S - 36000 })).toBe(S - 36000);
    expect(await at({ stale: false })).toBe(S);
    expect(await at({ stale: true })).toBeNull();
    const last = await news({ ...good, b: { ...good.b, stale: true } });
    expect(titles(await news({ ...good, b: down() }, last))).toEqual(['Alpha']); // undated: not carried
  });
  it('keeps the current copy of a story over an old one with the same time', async () => {
    const fromWorker = await news({ a: { xml: xml('Shared', 5), stale: true, updatedAt: S - 60 }, b: { xml: xml('Shared', 5) } });
    expect(fromWorker.items).toMatchObject([{ src: 'b' }]);
    expect(fromWorker.stale).toBeUndefined();
    const same = xml('Shared', 5);
    const last = await news({ a: { xml: same }, b: { xml: xml('Beta', 9) } });
    const vm = await news({ a: down(), b: { xml: same.replace('x.test/1', 'x.test/fixed') } }, last);
    expect(vm.items).toMatchObject([{ title: 'Shared', link: 'https://x.test/fixed', src: 'b' }]);
    expect(vm.stale).toBeUndefined();
  });
  it('reaches every card of the family through its own fetchData', async () => {
    const CASES = [
      [newsMod, { news: { sources: ['npr', 'bbc'] } }, 'bbc'],
      [marketsnewsMod, { marketsnews: { sources: ['mw', 'cnbc'] } }, 'cnbc'],
      [sportsnewsMod, { sportsnews: { sources: ['espn', 'bbc-sport'] } }, 'bbc-sport'],
      [substackMod, { substack: { pubs: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }] } }, 'two'],
      [bskyMod, { bsky: { handles: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }] } }, 'two'],
    ];
    for (const [mod, cfg, dead] of CASES) {
      const netFor = (failing) => ({ fetchJSON: async (url) => {
        const id = /(?:pub=|actor=|\/news\/)([\w-]+)/.exec(url)[1];
        if (failing && id === dead) throw down();
        const title = `Story from ${id}`;
        return {
          xml: xml(title, 5), updatedAt: S,
          posts: [{ title, t: S }],
          feed: [{ post: { record: { text: title, createdAt: new Date(NOW).toISOString() } } }],
        };
      } });
      const last = await mod.fetchData(cfg, netFor(false));
      const vm = await mod.fetchData(cfg, netFor(true), { last });
      expect(titles(vm), mod.meta.id).toContain(`Story from ${dead}`);
      expect(vm.items, mod.meta.id).toHaveLength(2);
    }
  });
  it('carries nothing from a payload saved before rows named their source', async () => {
    const last = { items: [{ title: 'Beta', t: NOW, source: 'B' }] };
    expect(titles(await news({ ...good, b: down() }, last))).toEqual(['Alpha']);
  });
  it('keeps a failed account, but not one that no longer exists', async () => {
    const accts = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
    const rows = (bad) => async (a) => {
      if (a.id === 'b' && bad) throw bad;
      return [{ title: `Post by ${a.id}`, t: NOW, source: a.label }];
    };
    const last = await fetchAll(accts, rows(null), {});
    expect(titles(await fetchAll(accts, rows(down(502)), {}, { last }))).toEqual(['Post by a', 'Post by b']);
    expect(titles(await fetchAll(accts, rows(down(404)), {}, { last }))).toEqual(['Post by a']);
    expect(titles(await fetchAll(accts, rows(down(400)), {}, { last }))).toEqual(['Post by a']);
  });
  it('keeps a failed team in its place and marks the card as old as its row', async () => {
    const cfg = { sports: { teams: [{ lg: 'mlb', id: '10' }, { lg: 'nba', id: '10' }] } };
    const row = (lg) => ({ row: { lg, abbr: lg, name: lg, state: 'none', line: '' }, stale: false, updatedAt: S - 300 }); // five minutes in the worker's cache
    const get = (fail, last, status = 502, over = {}) => sportsFetch(cfg, { fetchJSON: async (url) => {
      const lg = /lg=(\w+)/.exec(url)[1];
      if (lg === fail) throw down(status);
      return { ...row(lg), ...over };
    } }, { last });
    const last = await get(null);
    expect(last.stale).toBeUndefined();
    vi.setSystemTime(NOW + 600e3);
    const vm = await get('mlb', last);
    expect(vm.rows.map((r) => r.lg)).toEqual(['mlb', 'nba']);
    expect(vm).toMatchObject({ stale: true, updatedAt: S - 300 });
    // Team ids repeat across leagues: each failed team gets its own row back.
    expect((await get('nba', last)).rows.map((r) => r.lg)).toEqual(['mlb', 'nba']);
    const leagues = async (...a) => (await get('mlb', ...a)).rows.map((r) => r.lg);
    expect(await leagues(last, 404)).toEqual(['nba']); // no such team
    expect(await leagues({ rows: last.rows.map(({ id, at, ...r }) => r) })).toEqual(['nba']); // the previous version's payload
    // A row that came back old and undated is not carried under an invented time.
    expect(await leagues(await get(null, null, 502, { stale: true, updatedAt: undefined }))).toEqual(['nba']);
    vi.setSystemTime(NOW + 24 * 3600e3 - 200e3); // a day after the worker's fetch, not the board's
    expect((await get('mlb', vm)).rows.map((r) => r.lg)).toEqual(['nba']);
  });
});

describe('sports fetchData total-failure resilience', () => {
  it('throws when all team fetches reject', async () => {
    const sports = await import('../site/js/widgets/sports.js');
    const net = { fetchJSON: async () => { throw new Error('down'); } };
    await expect(sports.fetchData({ sports: { teams: [{ lg: 'mlb', id: '10' }] } }, net)).rejects.toThrow();
  });
  it('returns rows on success', async () => {
    const sports = await import('../site/js/widgets/sports.js');
    const net = { fetchJSON: async () => ({ row: { abbr: 'NYM', state: 'pre', line: 'x' } }) };
    const vm = await sports.fetchData({ sports: { teams: [{ lg: 'mlb', id: '21' }] } }, net);
    expect(vm.rows).toHaveLength(1);
    expect(vm.stale).toBeUndefined();
    expect(vm.updatedAt).toBeUndefined();
  });
});

// The worker's outage answer for a team is its last good row (up to a day
// old) with stale: true and the row's own updatedAt. The card must carry that
// through, or the runtime shows a day-old score undimmed.
describe('sports fetchData carries the worker stale fallback', () => {
  const teams = [{ lg: 'mlb', id: 'nym' }, { lg: 'nba', id: 'ny' }, { lg: 'nhl', id: 'nyr' }];
  const answers = {
    nym: { row: { abbr: 'NYM', state: 'post', line: 'W 5-3' }, stale: false, updatedAt: 9000 },
    ny: { row: { abbr: 'NY', state: 'pre', line: '7:30 PM' }, stale: true, updatedAt: 5000 },
    nyr: { row: { abbr: 'NYR', state: 'pre', line: '7:00 PM' }, stale: true, updatedAt: 3000 },
  };
  const netFor = (pick) => ({ fetchJSON: async (url) => pick(answers[new URL(url).searchParams.get('id')]) });

  it('marks the card stale, dated by the oldest stale answer', async () => {
    const sports = await import('../site/js/widgets/sports.js');
    const vm = await sports.fetchData({ sports: { teams } }, netFor((a) => a));
    expect(vm.rows).toHaveLength(3);
    expect(vm.stale).toBe(true);
    expect(vm.updatedAt).toBe(3000);
  });

  it('stays fresh when every answer is fresh', async () => {
    const sports = await import('../site/js/widgets/sports.js');
    const vm = await sports.fetchData({ sports: { teams } }, netFor((a) => ({ ...a, stale: false })));
    expect(vm.stale).toBeUndefined();
    expect(vm.updatedAt).toBeUndefined();
  });

  it('only counts answers whose rows it used', async () => {
    // A stale answer without a row draws nothing, so it says nothing about the card.
    const sports = await import('../site/js/widgets/sports.js');
    const vm = await sports.fetchData({ sports: { teams } }, netFor((a) => (a.stale ? { ...a, row: null } : a)));
    expect(vm.rows).toHaveLength(1);
    expect(vm.stale).toBeUndefined();
  });

  it('is stale without a stamp when the stale answer carries none', async () => {
    const sports = await import('../site/js/widgets/sports.js');
    const vm = await sports.fetchData({ sports: { teams: [teams[1]] } }, netFor((a) => ({ ...a, updatedAt: undefined })));
    expect(vm.stale).toBe(true);
    expect(vm.updatedAt).toBeUndefined();
  });
});
