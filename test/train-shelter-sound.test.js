/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from 'vitest';
import { SPEED } from '../site/js/train/ride.js';
import { trainSound } from '../site/js/train/sound.js';

let sound;
afterEach(() => {
  sound?.stop();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function setup() {
  const contexts = [];
  const node = () => ({ connect: vi.fn(), gain: { setTargetAtTime: vi.fn() } });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) })));
  vi.stubGlobal('AudioContext', class {
    constructor() { contexts.push(this); }
    currentTime = 0;
    filters = [];
    source = { connect: vi.fn(), start: vi.fn() };
    level = node();
    close = vi.fn(async () => {});
    async resume() {}
    async decodeAudioData() { return { duration: 270 / SPEED }; }
    createBufferSource() { return this.source; }
    createGain() { return this.level; }
    createBiquadFilter() {
      const filter = { ...node(), frequency: {}, Q: {} };
      this.filters.push(filter);
      return filter;
    }
  });
  const gear = document.body.appendChild(document.createElement('button'));
  sound = trainSound(gear, () => 285);
  const button = gear.previousElementSibling;
  async function play() {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return contexts.at(-1);
  }
  return { contexts, play };
}

it('brings out the carriage through a cutting, shed and tunnel, then restores the same landscape', async () => {
  const { play } = setup();
  sound.move(0, 0.5, 0.5);
  const context = await play();
  const { filters, level, source } = context;
  const [air, bass, cabin] = filters;
  expect(bass.connect).toHaveBeenCalledWith(cabin);
  expect(cabin.connect).toHaveBeenCalledWith(level);
  expect(cabin.type).toBe('peaking');
  expect(cabin.frequency.value).toBeGreaterThan(250);
  expect(cabin.frequency.value).toBeLessThan(500);
  expect(cabin.gain.value).toBe(0);
  const targets = (filter) => filter.gain.setTargetAtTime.mock.calls.map(([value]) => value);
  for (const enclosure of [0.2, 0.52, 1, 1, undefined]) {
    context.currentTime += 0.1;
    sound.move(1, 0.5, 0.5, enclosure);
  }
  const [cut, shed, tunnel, open] = targets(cabin);
  expect(tunnel).toBeGreaterThan(3);
  expect(tunnel).toBeLessThan(6);
  expect(cut).toBeCloseTo(0.2 * tunnel);
  expect(shed).toBeCloseTo(0.52 * tunnel);
  expect(open).toBe(0);
  expect(targets(air)[2]).toBeLessThan(air.gain.value);
  expect(targets(bass)[2]).toBeLessThan(bass.gain.value);
  for (const filter of filters) {
    expect(targets(filter)).toHaveLength(4);
    expect(targets(filter).at(-1)).toBeCloseTo(filter.gain.value);
    for (const [, , time] of filter.gain.setTargetAtTime.mock.calls) expect(time).toBeGreaterThan(0);
  }
  // Tone follows the portal during fade-in, without interrupting the fade.
  expect(targets(level)).toEqual([0.56]);
  expect(source.start).toHaveBeenCalledOnce();
});

it('joins the loop already under cover and remembers the exit while muted', async () => {
  const { contexts, play } = setup();
  sound.move(0, 0, 0, 0.2);
  expect(contexts).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
  const pending = play();
  sound.move(0, 0, 0, 1);
  const inside = await pending;
  expect(inside.filters[2].gain.value).toBeGreaterThan(3);
  expect(inside.source.loop).toBe(true);
  expect(inside.source.start.mock.calls[0][1]).toBeCloseTo(15 / SPEED);
  sound.mute();
  sound.move(0, 0, 0);
  expect(inside.close).toHaveBeenCalledOnce();
  expect(inside.filters[2].gain.setTargetAtTime).not.toHaveBeenCalled();
  const outside = await play();
  for (const filter of outside.filters) expect(filter.gain.value).toBeCloseTo(0);
  expect(outside.source.start.mock.calls[0][1]).toBeCloseTo(15 / SPEED);
  expect(fetch).toHaveBeenCalledTimes(2);
});
