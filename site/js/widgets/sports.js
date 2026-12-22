// "My Teams" sports scores (per large-format scoreboard convention: one row
// per followed team — no league browsing on a glanceable display). Rows come
// from the Worker, which combines ESPN's team endpoint with a digest of the
// heavyweight schedule payload (recent result) that boards must never fetch.

import { escapeHtml, setupPrompt } from '../util.js';
import { setMoreBadge } from '../card.js';
import { WORKER_URL } from '../env.js';
import { fitList } from '../capacity.js';
import { setExpandSource } from '../expand.js';
import { mayCarry, obtainedAt } from '../carry.js';

// ESPN's image combiner serves right-sized logos for 4K panels.
export const logoUrl = (href, px = 80) =>
  href ? `https://a.espncdn.com/combiner/i?img=${encodeURIComponent(new URL(href).pathname)}&h=${px}&w=${px}` : null;

export const meta = {
  id: 'sports', title: 'My Teams', refreshMs: 2 * 60 * 1000,
  cacheInputs: (cfg) => ({ teams: (cfg?.sports?.teams ?? []).map(({ lg, id }) => ({ lg, id })) }),
  noun: 'scores',
  settingLabel: (cfg) => (cfg?.sports?.teams?.length ? 'your teams' : ''),
};

export const LEAGUE_PATHS = {
  mlb: 'baseball/mlb',
  nfl: 'football/nfl',
  nba: 'basketball/nba',
  nhl: 'hockey/nhl',
  mls: 'soccer/usa.1',
  epl: 'soccer/eng.1',
};

// How long a mid-game row may pass for the live score (seconds): two missed
// 2-minute polls. Past it the row keeps its score, under the card's "as of",
// without the red dot, the live weight or the place at the top.
export const LIVE_MAX_S = 5 * 60;

// When a row stops passing for live (epoch seconds): `liveUntil` from fetchData,
// 0 on an old row nobody can date. A row saved by the version before that field
// goes by `at`. A row with neither (a demo payload) never runs out.
const liveEnd = (r) => r.liveUntil ?? (Number.isFinite(r.at) ? r.at + LIVE_MAX_S : r.at === null ? 0 : Infinity);
const isLive = (r, nowMs) => r.state === 'in' && liveEnd(r) >= nowMs / 1000;
const LIVE_DOT = '<b class="team__livedot">●</b> ';
const liveAttr = (r) => (Number.isFinite(liveEnd(r)) ? ` data-live-until="${liveEnd(r)}"` : '');

// The minute tick, and the moment a refresh fails (cardrun.js tickCard): a live
// row that has run out loses its live look in place, with no redraw. Its place at
// the top goes at the next fetch that gets anything, which sorts again; when none
// does, every row is as old as the rest.
export function retime(el, nowMs) {
  for (const row of el.querySelectorAll('.team--live[data-live-until]')) {
    if (Number(row.dataset.liveUntil) >= nowMs / 1000) continue;
    row.classList.remove('team--live');
    row.querySelector('.team__livedot')?.remove();
  }
}

// One line of the two the board shows under a name, under the CARD's own
// rules: a result the team has already played is "Last", and only a team whose
// current game is over, unscheduled or postponed gets a "Next".
const lastLine = (r) => (r.lastLine && r.state !== 'post' ? `Last: ${r.lastLine}` : '');
const nextLine = (r) =>
  r.nextLine && (r.state === 'post' || r.state === 'none' || /postpone/i.test(r.line))
    ? `Next: ${r.nextLine}`
    : '';

// The full-screen view: one grand centered column, everything the card row
// carries at reading size. The cap is six because the config's is six
// (DEFAULT_CONFIG.sports), so the column always fills the canvas and never
// overruns it.
export const BOARD_TEAMS = 6;

function teamBoard(rows, nowMs) {
  return `<div class="team-board">${rows
    .slice(0, BOARD_TEAMS)
    .map((r) => {
      const under = [lastLine(r), nextLine(r)].filter(Boolean);
      return `<div class="team team--board ${isLive(r, nowMs) ? 'team--live' : ''}">
        ${r.logo ? `<span class="team__crest"><img class="team__logo" src="${escapeHtml(logoUrl(r.logo, 120))}" alt=""></span>` : `<span class="team__abbr">${escapeHtml(r.abbr)}</span>`}
        <div class="team__info">
          <span class="team__name">${escapeHtml(r.name)}${r.record ? ` <small>${escapeHtml(r.record)}</small>` : ''}</span>
          ${under.map((t) => `<span class="team__last">${escapeHtml(t)}</span>`).join('')}
        </div>
        <span class="team__line">${isLive(r, nowMs) ? LIVE_DOT : ''}${escapeHtml(r.line)}</span>
      </div>`;
    })
    .join('')}</div>`;
}

export function render(el, vm, _cfg, { nowMs = Date.now() } = {}) {
  if (!vm.rows?.length) {
    el.innerHTML = setupPrompt('sports', 'pick your teams', 'My Teams');
    setMoreBadge(el, 0);
    setExpandSource(el, null); // the prompt's tap belongs to Settings, not the overlay
    return;
  }
  fitList(el, {
    id: meta.id,
    items: vm.rows,
    badge: true,
    draw: (n) => {
      const shown = vm.rows.slice(0, n);
      el.style.setProperty('--n', String(shown.length)); // elastic row-gap divisor
      el.innerHTML =
        shown
          .map(
            (r) => `<div class="team ${isLive(r, nowMs) ? 'team--live' : ''}"${liveAttr(r)}>
          ${r.logo ? `<span class="team__crest"><img class="team__logo" src="${escapeHtml(logoUrl(r.logo))}" alt=""></span>` : `<span class="team__abbr">${escapeHtml(r.abbr)}</span>`}
          <div class="team__info">
            <span class="team__name">${escapeHtml(r.name)}${r.record ? ` <small>${escapeHtml(r.record)}</small>` : ''}</span>
            <span class="team__line">${isLive(r, nowMs) ? LIVE_DOT : ''}${escapeHtml(r.line)}</span>
            ${[lastLine(r), nextLine(r)].filter(Boolean).map((t) => `<span class="team__last">${escapeHtml(t)}</span>`).join('')}
          </div>
        </div>`,
          )
          .join('');
    },
  });
  // Unconditional, the history precedent: the rows cover the card, so one card
  // means one destination and a card showing all its teams still owes a tap the
  // grand column. Only the badge tracks what the card is not showing. The
  // closure captures THIS render's rows, so the view is the snapshot the card
  // was showing when it was tapped.
  setExpandSource(el, () => ({ title: meta.title, bodyHtml: teamBoard(vm.rows, Date.now()) }));
}

// `last` is the card's last payload. A team whose fetch fails keeps the row it
// had there rather than dropping off the card (carry.js), and counts as a stale
// answer dated by `at`, when that row was obtained.
export async function fetchData(cfg, net, { last = null } = {}) {
  const teams = cfg.sports?.teams ?? [];
  const settled = await Promise.allSettled(
    teams.map(({ lg, id }) =>
      net.fetchJSON(`${WORKER_URL}/sports/team?lg=${encodeURIComponent(lg)}&id=${encodeURIComponent(id)}`),
    ),
  );
  const nowSec = Math.floor(Date.now() / 1000);
  // Total upstream failure (every team fetch rejected): throw so the scheduler
  // backs off and the last good cache keeps rendering, instead of overwriting
  // it with an empty payload and a false "pick your teams" state.
  if (teams.length && !settled.some((s) => s.value?.row) && settled.some((s) => s.status === 'rejected')) {
    throw new Error('sports: all team fetches failed');
  }
  const answers = settled.flatMap((s, i) => {
    const { lg, id } = teams[i];
    if (s.status === 'fulfilled') {
      const { row, stale, updatedAt } = s.value ?? {};
      // A current answer is live from now, whatever the two clocks say of each
      // other; an old one from when it was obtained. Only on a game being played:
      // a time that moved on every row would have the card's payload written to
      // storage at every poll, all day (store.js saveCache skips an unchanged one).
      const at = obtainedAt({ stale, updatedAt }, nowSec);
      // The last good copy of an answer this board has already had keeps the end it
      // was given then: dated again by the worker's clock, a board running behind
      // would bring its dot back.
      const had = stale && last?.rows?.find((r) => r.lg === lg && r.id === id && r.at === at);
      const liveUntil = had ? liveEnd(had) : stale ? (at === null ? 0 : at + LIVE_MAX_S) : nowSec + LIVE_MAX_S;
      return row ? [{ row: { ...row, id, at, ...(row.state === 'in' && { liveUntil }) }, stale, updatedAt }] : [];
    }
    const row = last?.rows?.find((r) => r.lg === lg && r.id === id);
    return row && mayCarry(s.reason, row.at, nowSec) ? [{ row, stale: true, updatedAt: row.at }] : [];
  });
  const list = answers.map((a) => a.row);
  // Live games float to the top; otherwise keep the user's order.
  list.sort((a, b) => Number(isLive(b, nowSec * 1000)) - Number(isLive(a, nowSec * 1000)));
  const vm = { rows: list };
  // During an ESPN outage the worker answers with the team's last good row, up
  // to a day old and flagged stale. Each team is its own answer, so one stale
  // row makes the card stale, dated by the oldest of them: the runtime then
  // dims it and stamps that "as of", as for any other worker-served fallback,
  // instead of a day-old score passing for this afternoon's.
  const stale = answers.filter((a) => a.stale);
  if (stale.length) {
    vm.stale = true;
    const ages = stale.map((a) => a.updatedAt).filter(Number.isFinite);
    if (ages.length) vm.updatedAt = Math.min(...ages);
  }
  return vm;
}
