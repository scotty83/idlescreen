// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { board as mountBoard } from './helpers/board.js';
import * as tennis from '../site/js/widgets/tennis.js';

// An old answer's matches kept their red dots for as long as it stood: up to a
// day (My Teams had the same fault, see my-teams-live.test.js).
describe('Tennis: an old score is not a live one', () => {
  const S = 1_797_000_000;
  const MAX = tennis.LIVE_MAX_S;
  beforeEach(() => vi.useFakeTimers({ now: S * 1000 }));
  afterEach(() => vi.useRealTimers());
  const match = (a, state) => ({ id: a, tour: 'ATP', state, t: 0, round: 'Final', a, b: 'Rival', sets: state === 'in' ? '6-4 2-1' : '', winner: null, detail: '3:00 PM' });
  const answer = (over) => ({ name: 'Open', rows: [match('Live', 'in'), match('Later', 'pre')], stale: false, updatedAt: S, ...over });
  const fetch = (a, last) => tennis.fetchData({}, { fetchJSON: async () => a }, { last });
  const draw = (vm) => {
    const el = document.createElement('div');
    tennis.render(el, vm, {}, { nowMs: Date.now() });
    return el;
  };
  const live = (el) => [el.querySelectorAll('.tennis-row--live').length, el.querySelectorAll('.tennis-row__live').length];
  const ON = [1, 1];
  const OFF = [0, 0];

  it('a current answer is live whatever the board clock says', async () => {
    expect(live(draw(await fetch(answer({ updatedAt: S - 7200 }))))).toEqual(ON);
  });
  it('an old last-good answer is not, and keeps its score', async () => {
    const el = draw(await fetch(answer({ stale: true, updatedAt: S - 3600 })));
    expect(live(el)).toEqual(OFF);
    expect(el.textContent).toContain('6-4, 2-1');
    expect(live(draw(await fetch(answer({ stale: true, updatedAt: undefined }))))).toEqual(OFF);
  });
  it('a recent last-good answer has what is left of its time', async () => {
    const el = draw(await fetch(answer({ stale: true, updatedAt: S - 500 })));
    expect(live(el)).toEqual(ON);
    tennis.retime(el, (S - 500 + MAX + 1) * 1000);
    expect(live(el)).toEqual(OFF);
  });
  it('the same answer back as last-good does not relight a board running behind', async () => {
    const ahead = S + 3600; // the worker's clock
    const first = await fetch(answer({ updatedAt: ahead }));
    vi.setSystemTime((S + MAX + 60) * 1000);
    expect(live(draw(await fetch(answer({ stale: true, updatedAt: ahead }), first)))).toEqual(OFF);
  });
  it('the same answer from the worker\'s cache does not start the time again', async () => {
    const first = await fetch(answer());
    vi.setSystemTime((S + 300) * 1000);
    const again = await fetch(answer(), first);
    expect(again.liveUntil).toBe(S + MAX);
    expect((await fetch(answer({ updatedAt: S + 299 }), again)).liveUntil).toBe(S + 300 + MAX);
  });
  it('a last-good answer dated ahead of the board is not live', async () => {
    expect(live(draw(await fetch(answer({ stale: true, updatedAt: S + 2400 }))))).toEqual(OFF);
  });
  it('a card whose refreshes all fail outlasts one missed poll, then loses the dot in place', async () => {
    const el = draw(await fetch(answer()));
    const node = el.querySelector('.tennis-row--live');
    tennis.retime(el, (S + 2 * tennis.meta.refreshMs / 1000) * 1000);
    expect(live(el)).toEqual(ON);
    tennis.retime(el, (S + MAX + 1) * 1000);
    expect(live(el)).toEqual(OFF);
    expect(el.contains(node)).toBe(true);
    expect(node.textContent).toContain('6-4, 2-1');
  });
  it('a payload saved before liveUntil goes by its own time; an undated one stands', () => {
    expect(live(draw(answer({ updatedAt: S - 3600 })))).toEqual(OFF);
    expect(live(draw(answer({ updatedAt: S - 60 })))).toEqual(ON);
    expect(live(draw(answer({ updatedAt: undefined })))).toEqual(ON);
  });
  it('leaves the payload as it came when no match is on', async () => {
    const idle = answer({ rows: [match('Later', 'pre')] });
    expect(await fetch(idle)).toBe(idle);
  });
  it('opens the full view by the time of the tap, not of the draw', async () => {
    const vm = await fetch(answer());
    const { card } = mountBoard(tennis, { rect: { w: 4, h: 4 }, vm, cfg: {}, render: tennis.render });
    vi.setSystemTime((S + MAX + 1) * 1000);
    card.click();
    const view = document.querySelector('.tennis-board');
    expect(view.textContent).toContain('6-4, 2-1');
    expect(live(view)).toEqual(OFF);
  });
});
