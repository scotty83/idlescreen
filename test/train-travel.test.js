/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from 'vitest';
import { SPEED, travel } from '../site/js/train/ride.js';
import { trainSound } from '../site/js/train/sound.js';

it('varies cruising speed gently and eases through a station even on a bend', () => {
  const rates = [];
  for (let x = 0; x < 10000; x += 5) {
    const { rate, yaw, bank } = travel(x, Infinity, Infinity);
    rates.push(rate);
    expect([yaw, bank]).toEqual([0, 0]);
  }
  expect(Math.min(...rates)).toBeLessThan(0.99);
  expect(Math.max(...rates)).toBeGreaterThan(1.01);
  expect(Math.max(...rates)).toBeLessThanOrEqual(1.045);
  const at = d => travel(2300 + d, d, d).rate;
  expect(at(-120)).toBeLessThan(at(-240));
  expect(at(0)).toBeLessThan(at(-120));
  expect(at(0)).toBeLessThan(at(120));
  expect(at(120)).toBeLessThan(at(240));
  for (let d = -300; d <= 300; d++) {
    expect(at(d)).toBeGreaterThanOrEqual(0.87);
    expect(at(d)).toBeLessThanOrEqual(1.045);
    expect(Math.abs(at(d) - at(d - 1))).toBeLessThan(0.0015);
  }
  for (const d of [-240, 240]) expect(at(d)).toBe(travel(2300 + d, d, Infinity).rate);
});

it('turns through a headland with a small bank and eases out at both ends', () => {
  const at = d => travel(12000 + d, d, Infinity);
  expect(at(-100).yaw * at(100).yaw).toBeLessThan(0);
  expect(at(0).yaw).toBe(0);
  expect(Math.abs(at(0).bank)).toBeGreaterThan(0);
  for (let d = -300; d <= 300; d++) {
    const { yaw, bank } = at(d);
    expect(Math.abs(yaw)).toBeLessThanOrEqual(0.0072);
    expect(Math.abs(bank)).toBeLessThanOrEqual(0.0015);
    expect(Math.abs(yaw - at(d - 1).yaw)).toBeLessThan(0.00031);
  }
  for (const d of [-301, -300, 300, 301]) expect(at(d)).toEqual(travel(12000 + d, Infinity, Infinity));
  for (const d of [-299, 299]) {
    expect(Math.abs(at(d).yaw)).toBeLessThan(1e-6);
    expect(Math.abs(at(d).bank)).toBeLessThan(1e-6);
  }
});

let sound;
afterEach(() => {
  sound?.stop();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('joins by distance at the latest speed and smooths changes without restarting', async () => {
  const contexts = [];
  const node = () => ({ connect() {}, gain: { setTargetAtTime() {} }, frequency: {}, Q: {} });
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  vi.stubGlobal('AudioContext', class {
    constructor() { contexts.push(this); }
    currentTime = 0;
    source = { ...node(), start: vi.fn(), playbackRate: { setTargetAtTime: vi.fn() } };
    async close() {}
    async resume() {}
    async decodeAudioData() { return { duration: 270 / SPEED }; }
    createBufferSource() { return this.source; }
    createGain = node;
    createBiquadFilter = node;
  });
  const gear = document.body.appendChild(document.createElement('button'));
  let x = 285;
  sound = trainSound(gear, () => x);
  gear.previousElementSibling.click();
  sound.move(0, 0, 0, 0, 0.91);
  const [{ source }] = contexts;
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledOnce());
  expect(source.start.mock.calls[0][1]).toBeCloseTo(15 / SPEED);
  expect(source.playbackRate.value).toBe(0.91);
  const target = source.playbackRate.setTargetAtTime;
  contexts[0].currentTime = 0.2;
  sound.move(0, 0, 0, 0, 1.02);
  expect(target.mock.calls[0].slice(0, 2)).toEqual([1.02, 0.2]);
  expect(target.mock.calls[0][2]).toBeGreaterThan(0);
  contexts[0].currentTime = 0.4;
  sound.move(0, 0, 0);
  expect(target.mock.calls[1][0]).toBe(1);
  expect(source.start).toHaveBeenCalledOnce();
  sound.mute();
  x = 600;
  sound.move(0, 0, 0, 0, 0.93);
  gear.previousElementSibling.click();
  const resumed = contexts[1].source;
  await vi.waitFor(() => expect(resumed.start).toHaveBeenCalledOnce());
  expect(resumed.start.mock.calls[0][1]).toBeCloseTo(60 / SPEED);
  expect(resumed.playbackRate.value).toBe(0.93);
  expect(target).toHaveBeenCalledTimes(2);
});
