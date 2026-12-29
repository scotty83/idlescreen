import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SKY, LAND, LAND_MIRROR, SPIRES, CARDS, HOUSES, BRIDGE, WATER, FALLS } from '../site/js/train/shaders.js';

const engine = readFileSync('site/js/train/engine.js', 'utf8');

describe('the mist on the fjord', () => {
  it('clips underwater terrain only in the reflection program', () => {
    expect(LAND.frag).not.toContain('discard');
    expect(LAND_MIRROR.frag).toContain('if (y < 0.0) discard;');
    expect(LAND_MIRROR.vert).toBe(LAND.vert);
    expect(engine).toContain('use(mirror ? prog.landMirror : prog.land, mirror)');
  });

  it('projects one cloud bank across the sky and terrain from either side of the water', () => {
    const [bank] = SKY.frag.match(/float cloudBank\(vec2 ray\)[\s\S]*?\n\}/);
    expect(bank).toContain('mix(uEye, -uEye, uMirror)');
    expect(SKY.frag).toContain('(vN - uTip.xy * vN.yx) / (1.0 - uTip.x * uTip.y)');
    expect(SKY.frag).toContain('if (uMirror > 0.5) s = -s;');
    expect(SKY.frag).toContain('cloudBank(vec2(at.x / uProj.x, s))');
    for (const shader of [LAND.frag, SPIRES.vert, FALLS.vert]) {
      expect(shader).toContain(bank);
      expect(shader).toContain('cloudBank(vec2(x, y - eye) / d)');
    }
  });

  it('veils the treetops, waterfalls and spray with the same clouds and sunlight as the mountain', () => {
    expect(LAND.frag).toContain('skyLight(c, weather(');
    for (const { vert, frag } of [SPIRES, FALLS]) {
      expect(vert).toContain('vWeather = weather(');
      expect(frag).toContain(', vWeather)');
    }
    expect(FALLS.frag).toContain('skyLight(spray, vWeather) * alpha');
    expect(FALLS.frag).toContain('vWeather) * a, a)');
  });

  it('is the same on the water as on the shore it runs up', () => {
    for (const { vert, frag } of [LAND, SPIRES, CARDS, HOUSES, BRIDGE, WATER]) {
      expect([vert, frag].filter((s) => s.includes('float ribbon(float x, float d)'))).not.toHaveLength(0);
    }
    expect(HOUSES.vert).toContain('vP.z < 330.0 ? 0.0 : scarf(');
    expect(LAND.frag).toContain('if (d < 330.0 ||');
    expect(LAND.frag).toContain('return thick;');
    expect(WATER.frag).toMatch(/mix\(c, uHaze, [\d.]+ \* ribbon\(x, d\)\)/);
    expect(LAND.frag).toMatch(/thick = max\(thick, [^;]* \* ribbon\(x, d\)\)/);
  });

  it('does not jump when its drift wraps: every read of it goes round whole tiles', () => {
    const [ribbon] = WATER.frag.match(/float ribbon\([\s\S]*?\n\}/);
    const turns = [...ribbon.matchAll(/vec2\(([\d.]+) \* s/g)].map((m) => Number(m[1]));
    expect(turns.length).toBeGreaterThan(1);
    for (const n of turns) expect(Number.isInteger(n)).toBe(true);
  });

  it('is thickest in a winter dawn, thinner by night and thinnest at noon', () => {
    const [, winter, summer, day, night] = engine.match(/u\.uDawn, \(winter \? ([\d.]+) : ([\d.]+)\) \* \(([\d.]+) \* mood\.day \+ mood\.gold \+ ([\d.]+) \* mood\.night\)/).map(Number);
    expect(winter).toBeGreaterThan(summer);
    expect(day).toBeLessThan(night);
    expect(night).toBeLessThan(1);
  });
});

describe('the wood washed up on the shore', () => {
  it('lies where it is as the train goes by: whole places to a tile', () => {
    const [, places, round] = LAND.frag.match(/place = ([\d.]+) \* grainX, cell = mod\(floor\(place\), ([\d.]+)\)/).map(Number);
    expect(Number.isInteger(places)).toBe(true);
    expect(round).toBe(places);
    const [, metres] = LAND.frag.match(/\(fract\(place\) - 0\.5\) \* ([\d.]+)/).map(Number);
    expect(metres * places).toBeCloseTo(290, 6);
  });
});
