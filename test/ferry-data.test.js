import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';

const data = JSON.parse(
  await readFile(new URL('../site/data/ferry.json', import.meta.url), 'utf8'),
);

describe('ferry.json', () => {
  it('has plausible landings, deduped by id, sorted by name', () => {
    expect(data.stops.length).toBeGreaterThanOrEqual(20);
    expect(new Set(data.stops.map((s) => s.id)).size).toBe(data.stops.length);
    const names = data.stops.map((s) => s.name);
    expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names);
    expect(data.stops.some((s) => s.id === '17' && /East 34th/.test(s.name))).toBe(true);
    // Shuttle-bus stops must be filtered out (route_type 3).
    expect(names.some((n) => /Beach 96th/.test(n))).toBe(false);
  });
  it('names Governors Island by its current id, so Settings can select a moved board', () => {
    // The December 2026 schedule moved the landing from 111 to 65; config.js
    // moves a saved 111 to 65, which must be on the list to show as selected.
    expect(data.stops.some((s) => s.id === '65' && /Governors Island/.test(s.name))).toBe(true);
    expect(data.stops.some((s) => s.id === '111')).toBe(false);
  });
  it('bundles the landing list only: trips and routes come with the departures now', () => {
    // NYC Ferry reassigns trip ids between schedule editions, so a bundled trips
    // map goes quietly wrong; the worker joins the schedule itself.
    expect(Object.keys(data)).toEqual(['stops']);
  });
});
