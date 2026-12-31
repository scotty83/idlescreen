/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from 'vitest';
import { SPEED, travel, wheelStrike } from '../site/js/train/ride.js';
import { plateau, EDGE } from '../site/js/train/plateau.js';
import { gorgeAt, GORGE_HALF } from '../site/js/train/gorge.js';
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

it('gathers speed on open ground and eases back for the rapids and platforms', () => {
  const p = plateau(45), g = gorgeAt(44965);
  const rate = x => travel(x).rate;
  expect(rate(p.x)).toBeGreaterThan(1.5);
  expect(rate(g.x)).toBeGreaterThan(1.1);
  expect(rate(g.x)).toBeLessThan(1.2);
  for (const side of [-1, 1]) {
    expect(rate(g.x + side * 240)).toBeGreaterThan(1.35);
    for (const [centre, span] of [[p.x, p.half + EDGE], [g.x, GORGE_HALF]]) {
      expect(rate(centre + side * span)).toBeCloseTo(1, 1);
      let largest = 0;
      for (let i = 1; i <= span + 1; i++) {
        const x = centre + side * i;
        largest = Math.max(largest, Math.abs(rate(x) - rate(x - side)));
      }
      expect(largest).toBeLessThan(0.0042);
    }
  }
  expect(travel(p.x, Infinity, 0).rate).toBeCloseTo(0.885);
  const step = SPEED * rate(p.x) * 0.1;
  expect(wheelStrike(p.x - step / 2, p.x + step / 2, p.x)).toBe(1);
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

it('sounds a pair of axles for each bogie without replaying skipped points', async () => {
  const hits = [], samples = [];
  const node = () => ({ connect() {}, gain: { setTargetAtTime() {} }, frequency: {}, Q: {} });
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  vi.stubGlobal('AudioContext', class {
    currentTime = 0;
    sampleRate = 48000;
    async close() {}
    async resume() {}
    async decodeAudioData() { return { duration: 270 / SPEED }; }
    createBuffer(_, length) {
      const data = new Float32Array(length);
      samples.push(data);
      return { getChannelData: () => data };
    }
    createBufferSource() {
      return { ...node(), playbackRate: { setTargetAtTime() {} }, start() { hits.push(this); } };
    }
    createGain = node;
    createBiquadFilter = node;
  });
  const gear = document.body.appendChild(document.createElement('button'));
  let x = 0;
  sound = trainSound(gear, () => x);
  gear.previousElementSibling.click();
  await vi.waitFor(() => expect(hits).toHaveLength(1));
  const positions = [];
  for (x = 0.5; x <= 270; x += 0.5) {
    if (wheelStrike(x - 0.5, x)) positions.push(x);
    sound.move(0, 0, 0, 0, 0.94);
    sound.move(0, 0, 0, 0, 0.94);
  }
  expect(positions).toHaveLength(2);
  expect(positions[1] - positions[0]).toBe(14);
  expect(hits).toHaveLength(3);
  expect(hits[1].buffer).toBe(hits[2].buffer);
  expect(hits[1].playbackRate.value).toBe(0.94);
  expect(samples).toHaveLength(1);
  expect(samples[0].slice(0, 9000).some(Boolean)).toBe(true);
  expect(samples[0].slice(9600, 14400).some(Boolean)).toBe(false);
  expect(samples[0].slice(14400).some(Boolean)).toBe(true);
  expect(wheelStrike(0, positions[0])).toBe(0);
  expect(wheelStrike(positions[0], 0)).toBe(0);
});
