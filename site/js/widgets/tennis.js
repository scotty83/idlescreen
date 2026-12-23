// Current tennis tournament from ESPN's public ATP + WTA scoreboards, digested
// by the worker (worker/src/scores.js). Config-less: whatever tournament is on
// IS the card: live singles matches first, then today's upcoming, then the
// freshest finals. Doubles are skipped (no athlete names in the feed).

import { escapeHtml } from '../util.js';
import { setCardNote, setMoreBadge } from '../card.js';
import { fitList } from '../capacity.js';
import { WORKER_URL } from '../env.js';
import { setExpandSource } from '../expand.js';
import { dealColumns, gridStyle } from '../columns.js';

export const meta = {
  id: 'tennis', title: 'Tennis', refreshMs: 5 * 60 * 1000,
  cacheInputs: null, // both tours' scoreboards, the same for every board
  noun: 'scores',
  settingLabel: () => '',
};

// ---------- one match, two renderings ----------
//
// The card and the board both pack a match onto ONE line (matchup left, score
// right); the board adds a quiet round chip. Everything that decides WHAT
// those strings say is shared so the surfaces can never disagree about who
// beat whom.

const flag = (href) => (href ? `<img class="tennis-row__flag" src="${escapeHtml(href)}" alt="">` : '');

// Finished: the winner carries the weight, the rest goes quiet — no tour tag,
// no labels; the typography does the explaining.
function matchLabel(m) {
  if (m.state === 'post' && m.winner) {
    const [wN, wF, lN, lF] = m.winner === 'a' ? [m.a, m.aFlag, m.b, m.bFlag] : [m.b, m.bFlag, m.a, m.aFlag];
    return `${flag(wF)}<b>${escapeHtml(wN)}</b> <span class="tennis-row__quiet">d.</span> ${flag(lF)}<span class="tennis-row__quiet">${escapeHtml(lN)}</span>`;
  }
  return `${flag(m.aFlag)}${escapeHtml(m.a)} <span class="tennis-row__quiet">vs</span> ${flag(m.bFlag)}${escapeHtml(m.b)}`;
}

// The right-hand (card) / lower (board) string: sets while they exist,
// otherwise the schedule line. Walkovers finish with no sets at all.
function matchScore(m) {
  // Commas keep multi-set lines scannable ("4-6, 6-4, 4-6").
  const sets = escapeHtml((m.sets || '').split(' ').join(', '));
  if (m.state === 'in') return sets;
  if (m.state === 'post') return sets || escapeHtml(m.detail);
  return escapeHtml(m.detail);
}

const LIVE_DOT = '<b class="tennis-row__live">●</b> ';

// How long an answer's matches may pass for live (seconds): one missed 5-minute
// poll, and a little over. Past it a match keeps its score, under the card's "as
// of", without the red dot or the live weight (My Teams' rule, see sports.js).
export const LIVE_MAX_S = 12 * 60;

// When the matches stop passing for live (epoch seconds): `liveUntil` from
// fetchData. A payload saved by the version before that field goes by its own
// time; one with neither never runs out.
const liveEnd = (vm) => vm.liveUntil ?? (Number.isFinite(vm.updatedAt) ? vm.updatedAt + LIVE_MAX_S : Infinity);

// The minute tick, and the moment a refresh fails (cardrun.js tickCard): matches
// that have run out lose their live look in place, with no redraw.
export function retime(el, nowMs) {
  for (const row of el.querySelectorAll('.tennis-row--live[data-live-until]')) {
    if (Number(row.dataset.liveUntil) >= nowMs / 1000) continue;
    row.classList.remove('tennis-row--live');
    row.querySelector('.tennis-row__live')?.remove();
  }
}

// The overlay's small text: the tournament, then the calendar day the matches
// are from. The feed carries no tournament day number, and the date is the fact
// a reader actually wants beside a mixed board of finals and start times. It is
// the day the scores were fetched (`updatedAt`, epoch seconds), not the day of
// the tap: an outage leaves yesterday's matches up, and they are yesterday's.
// Undated matches (saved by a version that did not date them) name no day.
export const boardDay = (updatedAt) => (Number.isFinite(updatedAt)
  ? new Date(updatedAt * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
  : '');

// The board's round chip: the feed's displayName, compressed to the draw-sheet
// shorthand ("Round of 16" and "Round 3" are both feed-real; slams use one,
// regular tour weeks the other). Qualifying rounds collapse to one quiet word
// and anything unrecognized renders as an empty chip rather than a guess.
export function roundAbbrev(name = '') {
  const n = String(name);
  const of = n.match(/^round of (\d+)$/i) || n.match(/^round (\d+)$/i);
  if (of) return `R${of[1]}`;
  if (/^quarterfinals?$/i.test(n)) return 'QF';
  if (/^semifinals?$/i.test(n)) return 'SF';
  if (/^finals?$/i.test(n)) return 'F';
  if (/^qualifying/i.test(n)) return 'Qual';
  return '';
}

// The full-screen view (Sean's pick, mockup C, 2026-09-01): the card's own
// one-line row on hairline rules, dealt into two centered columns past
// thirteen — the golf leaderboard's deal. Twenty-six is the canvas: on the
// pinned line-heights in main.css a row is 11 + 27.5 + 11 + 1 = 50.5px, so
// thirteen per column are 656.5px inside the 814px body.
export const BOARD_ROWS = 13;
export const BOARD_MATCHES = BOARD_ROWS * 2;

function tennisBoard(rows, fresh) {
  const isLive = (m) => fresh && m.state === 'in';
  const shown = rows.slice(0, BOARD_MATCHES);
  const { columns, rows: perColumn } = dealColumns(shown.length, { fitsOneColumn: BOARD_ROWS });
  const split = columns > 1;
  return `<div class="tennis-board ${split ? 'tennis-board--split' : ''}"${gridStyle('--board-rows', perColumn)}>${shown
    .map(
      (m) => `<div class="tennis-board__row ${isLive(m) ? 'tennis-row--live' : ''}">
        <span class="tennis-board__round">${escapeHtml(roundAbbrev(m.round))}</span>
        <span class="tennis-board__match">${isLive(m) ? LIVE_DOT : ''}${matchLabel(m)}</span>
        <span class="tennis-board__score">${matchScore(m)}</span>
      </div>`,
    )
    .join('')}</div>`;
}

export function render(el, vm, _cfg, { nowMs = Date.now() } = {}) {
  setCardNote(el, vm.name);
  if (!vm.rows.length) {
    el.innerHTML = '<div class="empty">No tournament matches right now</div>';
    // No draw, no view. Both are cleared so a card that has gone quiet between
    // tournaments stops counting rows it no longer holds.
    setMoreBadge(el, 0);
    setExpandSource(el, null);
    return;
  }
  const end = liveEnd(vm);
  const isLive = (m) => m.state === 'in' && end >= nowMs / 1000;
  const until = Number.isFinite(end) ? ` data-live-until="${end}"` : '';
  fitList(el, {
    id: meta.id,
    items: vm.rows,
    defaultSize: [3, 4],
    badge: true,
    draw: (n) => {
      const shown = vm.rows.slice(0, n);
      el.style.setProperty('--n', String(shown.length)); // elastic row-gap divisor
      el.innerHTML = shown
        .map(
          (m) => `<div class="tennis-row ${isLive(m) ? 'tennis-row--live' : ''}"${until}>
        <span class="tennis-row__match">${matchLabel(m)}</span>
        <span class="tennis-row__score">${isLive(m) ? LIVE_DOT : ''}${matchScore(m)}</span>
      </div>`,
        )
        .join('');
    },
  });
  // Unconditional, the history precedent: one card, one destination. The
  // tournament and the day ride the overlay's small text.
  setExpandSource(el, () => ({
    title: meta.title,
    note: [vm.name, boardDay(vm.updatedAt)].filter(Boolean).join(' · '),
    bodyHtml: tennisBoard(vm.rows, end >= Date.now() / 1000), // by the time of the tap
  }));
}

// The worker's digest and nothing else (see golf.js), and how long its matches
// may pass for live. A new answer's are live from now, whatever the two clocks
// say of each other. One this board already had, from the worker's cache or as its
// last good copy, keeps the end it was given then. A last good copy met for the
// first time goes by its own time, up to a day back; one dated ahead of this board
// is on a clock that cannot date it, and is not live.
// Only with a match on: a time that moved at every poll would have the payload
// written to storage each time (store.js saveCache skips an unchanged one).
export async function fetchData(_cfg, net, { last = null } = {}) {
  const vm = await net.fetchJSON(`${WORKER_URL}/tennis`);
  if (!vm?.rows?.some((m) => m.state === 'in')) return vm;
  const { stale, updatedAt } = vm;
  const nowSec = Math.floor(Date.now() / 1000);
  const had = Number.isFinite(updatedAt) && last?.updatedAt === updatedAt ? last.liveUntil : undefined;
  const dated = Number.isFinite(updatedAt) && updatedAt <= nowSec ? updatedAt + LIVE_MAX_S : 0;
  return { ...vm, liveUntil: had ?? (stale ? dated : nowSec + LIVE_MAX_S) };
}
