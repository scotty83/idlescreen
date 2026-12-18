/**
 * @vitest-environment happy-dom
 */
// "as of" carries its day once the data is from before today (util.js fmtAsOf).
import { describe, it, expect } from 'vitest';
import { fmtAsOf } from '../site/js/util.js';
import { buildCard, markStale, stampOf } from '../site/js/card.js';

const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const sec = (ms) => Math.floor(ms / 1000);
const NOW = at(2026, 12, 17, 9, 30); // a Thursday

describe('fmtAsOf', () => {
  it('gives the time alone for today', () => {
    expect(fmtAsOf(sec(at(2026, 12, 17, 4, 10)), false, NOW)).toBe('4:10 AM');
    expect(fmtAsOf(sec(at(2026, 12, 17, 16, 10)), true, at(2026, 12, 17, 23, 0))).toBe('16:10');
  });

  it('names the day for anything before today, by the calendar and not by hours', () => {
    expect(fmtAsOf(sec(at(2026, 12, 16, 16, 10)), false, NOW)).toBe('Wed 4:10 PM');
    // 11:50 PM read at 12:20 AM is half an hour old, and yesterday's.
    expect(fmtAsOf(sec(at(2026, 12, 16, 23, 50)), false, at(2026, 12, 17, 0, 20))).toBe('Wed 11:50 PM');
    expect(fmtAsOf(sec(at(2026, 12, 11, 8, 5)), true, NOW)).toBe('Fri 08:05');
  });

  it('gives the date once a weekday would name the wrong week', () => {
    expect(fmtAsOf(sec(at(2026, 12, 10, 16, 10)), false, NOW)).toBe('Dec 10');
    expect(fmtAsOf(sec(at(2025, 12, 31, 16, 10)), false, NOW)).toBe('Dec 31');
  });

  it('treats a time slightly ahead of the clock as today', () => {
    expect(fmtAsOf(sec(at(2026, 12, 18, 0, 5)), false, at(2026, 12, 17, 23, 58))).toBe('12:05 AM');
  });
});

describe('the stale stamp', () => {
  const card = () => {
    document.body.innerHTML = '<div id="grid"></div>';
    const el = buildCard({ meta: { id: 'weather', title: 'Weather' } });
    document.querySelector('#grid').append(el);
    return el;
  };

  it('reads "as of" plus the time today, and adds the day for older data', () => {
    const el = card();
    markStale(el, sec(Date.now()));
    expect(stampOf(el).textContent).toMatch(/^as of \d{1,2}:\d{2}/);
    expect(stampOf(el).classList.contains('card__stamp--dated')).toBe(false);

    markStale(el, sec(Date.now() - 2 * 864e5));
    expect(stampOf(el).textContent).toMatch(/^as of (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d{2}/);
    // The hook a narrow card uses to drop the "as of" (main.css).
    expect(stampOf(el).classList.contains('card__stamp--dated')).toBe(true);
    expect(stampOf(el).querySelector('.card__stamp-pre').textContent).toBe('as of ');

    markStale(el, sec(Date.now()));
    expect(stampOf(el).classList.contains('card__stamp--dated')).toBe(false);
  });
});
