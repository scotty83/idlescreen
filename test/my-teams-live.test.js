// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { board as mountBoard } from './helpers/board.js';

// A saved mid-game score kept its red dot, and the top of the card, for as long
// as the row was carried: up to a day.
describe('My Teams: an old score is not a live one', () => {
  const S = 1_797_000_000;
  const cfg = { sports: { teams: [{ lg: 'mlb', id: '1' }, { lg: 'nba', id: '2' }] } };
  let sports;
  beforeEach(async () => {
    vi.useFakeTimers({ now: S * 1000 });
    sports = await import('../site/js/widgets/sports.js');
  });
  afterEach(() => vi.useRealTimers());
  const row = (lg, state) => ({ lg, abbr: lg, name: lg, state, line: '4-3', logo: null });
  const fetch = (answers, last) => sports.fetchData(cfg, { fetchJSON: async (url) => {
    const a = answers[/lg=(\w+)/.exec(url)[1]];
    if (a instanceof Error) throw a;
    return a;
  } }, { last });
  const draw = (vm) => {
    const el = document.createElement('div');
    sports.render(el, vm, cfg, { nowMs: Date.now() });
    return el;
  };
  const live = (el) => [...el.querySelectorAll('.team--live')].map((r) => r.querySelector('.team__abbr').textContent);
  const order = (vm) => vm.rows.map((r) => r.lg);
  const mlb = { row: row('mlb', 'pre'), stale: false, updatedAt: S };
  const nba = (over) => ({ row: row('nba', 'in'), stale: false, updatedAt: S, ...over });

  it('drops the dot and the top spot from a worker last-good row, and keeps its score', async () => {
    const vm = await fetch({ mlb, nba: nba({ stale: true, updatedAt: S - 3600 }) });
    expect(order(vm)).toEqual(['mlb', 'nba']);
    const el = draw(vm);
    expect(live(el)).toEqual([]);
    expect(el.querySelectorAll('.team__livedot')).toHaveLength(0);
    expect(el.textContent).toContain('4-3');
    expect(live(draw(await fetch({ mlb, nba: nba({ stale: true, updatedAt: undefined }) })))).toEqual([]); // undated
  });

  it('keeps a live game live beside another team\'s old row', async () => {
    const vm = await fetch({ mlb: { ...mlb, stale: true, updatedAt: S - 3600 }, nba: nba() });
    expect(vm.stale).toBe(true);
    expect(order(vm)).toEqual(['nba', 'mlb']);
    expect(live(draw(vm))).toEqual(['nba']);
  });

  it('gives a worker last-good row what is left of its five minutes', async () => {
    const vm = await fetch({ mlb, nba: nba({ stale: true, updatedAt: S - 200 }) });
    expect(order(vm)).toEqual(['nba', 'mlb']);
    const el = draw(vm);
    expect(live(el)).toEqual(['nba']);
    sports.retime(el, (S + 101) * 1000);
    expect(live(el)).toEqual([]);
  });

  it('does not bring the dot back when the same answer returns as last-good to a board running behind', async () => {
    const ahead = S + 600; // the worker's clock
    const first = await fetch({ mlb, nba: nba({ updatedAt: ahead }) });
    vi.setSystemTime((S + 360) * 1000);
    const again = await fetch({ mlb, nba: nba({ stale: true, updatedAt: ahead }) }, first);
    expect(live(draw(again))).toEqual([]);
    expect(order(again)).toEqual(['mlb', 'nba']);
  });

  it('leaves the payload unchanged between polls when no game is on', async () => {
    const idle = { mlb, nba: { row: row('nba', 'post'), stale: false, updatedAt: S } };
    const first = JSON.stringify(await fetch(idle));
    vi.setSystemTime((S + 120) * 1000);
    expect(JSON.stringify(await fetch(idle))).toBe(first);
  });

  it('trusts a current answer whatever the board clock says', async () => {
    expect(live(draw(await fetch({ mlb, nba: nba({ updatedAt: S - 7200 }) })))).toEqual(['nba']);
  });

  it('rides out one missed poll, then lets a carried row go', async () => {
    const first = await fetch({ mlb, nba: nba() });
    vi.setSystemTime((S + 150) * 1000);
    const second = await fetch({ mlb, nba: new Error('down') }, first);
    expect(live(draw(second))).toEqual(['nba']);
    vi.setSystemTime((S + 400) * 1000);
    const third = await fetch({ mlb, nba: new Error('down') }, second);
    expect(order(third)).toEqual(['mlb', 'nba']);
    expect(live(draw(third))).toEqual([]);
  });

  it('dates a row saved by the version before liveUntil by when it was obtained', async () => {
    const saved = (at) => ({ rows: [{ ...row('nba', 'in'), id: '2', ...(at !== undefined && { at }) }] });
    expect(live(draw(saved(S - 3600)))).toEqual([]);
    expect(live(draw(saved(null)))).toEqual([]);
    const el = draw(saved(S - 60));
    expect(live(el)).toEqual(['nba']);
    sports.retime(el, (S + 300) * 1000);
    expect(live(el)).toEqual([]);
    const vm = await fetch({ mlb, nba: new Error('down') }, saved(S - 3600)); // carried on
    expect(order(vm)).toEqual(['mlb', 'nba']);
    expect(live(draw(vm))).toEqual([]);
    expect(live(draw(saved()))).toEqual(['nba']); // a demo payload has no times
  });

  it('retimes a card whose every refresh fails, in place', async () => {
    const el = draw(await fetch({ mlb, nba: nba() }));
    const node = el.querySelector('.team--live');
    sports.retime(el, (S + 200) * 1000);
    expect(live(el)).toEqual(['nba']);
    sports.retime(el, (S + 301) * 1000);
    expect(live(el)).toEqual([]);
    expect(el.contains(node)).toBe(true);
    expect(node.querySelector('.team__livedot')).toBeNull();
    expect(node.textContent).toContain('4-3');
  });

  it('opens the full view by the time of the tap, not of the draw', async () => {
    const vm = await fetch({ mlb, nba: nba() });
    const { card } = mountBoard(sports, { rect: { w: 4, h: 4 }, vm, cfg, render: sports.render });
    vi.setSystemTime((S + 301) * 1000);
    card.click();
    const board = document.querySelector('.team-board');
    expect(board.textContent).toContain('4-3');
    expect(board.querySelectorAll('.team--live, .team__livedot')).toHaveLength(0);
  });
});
