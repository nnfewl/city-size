import { describe, expect, it } from 'vitest';
import { PAIRS, pairKey, randomPair, samplePairs } from '../src/pairs';
import { shuffleBag } from '../src/ui/true-scale-demo';

describe('pairs', () => {
  it('have unique ids, OSM relation ids and sane centres', () => {
    expect(new Set(PAIRS.map((p) => p.id)).size).toBe(PAIRS.length);
    for (const pair of PAIRS)
      for (const place of [pair.a, pair.b]) {
        expect(place.osm).toMatch(/^[RUM]\d+$/);
        expect(Math.abs(place.center[0])).toBeLessThanOrEqual(180);
        expect(Math.abs(place.center[1])).toBeLessThan(85);
      }
  });

  it('randomPair never repeats the pair on screen', () => {
    const first = PAIRS[0];
    const onScreen = pairKey(first.a.osm, first.b.osm);
    for (const r of [0, 0.25, 0.5, 0.75, 0.999]) expect(randomPair(onScreen, () => r).id).not.toBe(first.id);
    expect(randomPair(undefined, () => 0).id).toBe(first.id);
  });

  it('samplePairs gives distinct pairs that change with the random source', () => {
    const a = samplePairs(5, () => 0.1);
    expect(a).toHaveLength(5);
    expect(new Set(a.map((p) => p.id)).size).toBe(5);
    expect(samplePairs(5, () => 0.9).map((p) => p.id)).not.toEqual(a.map((p) => p.id));
  });
});

describe('shuffleBag', () => {
  it('plays every item once per round and never the same one twice in a row', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const items = ['a', 'b', 'c', 'd'];
    const draw = shuffleBag(items, rand);
    const seq = Array.from({ length: 40 }, draw);
    for (let r = 0; r < 10; r++) expect([...seq.slice(r * 4, r * 4 + 4)].sort()).toEqual(items);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
  });

  it('avoids similar neighbours when it can', () => {
    let seed = 11;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // Pairs sharing a letter are "similar"; ab and cd and ef never need to touch each other's kin.
    const pairs = ['ab', 'ac', 'de', 'df', 'gh'];
    const draw = shuffleBag(pairs, rand, (x, y) => [...x].some((c) => y.includes(c)));
    const seq = Array.from({ length: 50 }, draw);
    const clashes = seq.slice(1).filter((x, i) => [...x].some((c) => seq[i].includes(c))).length;
    expect(clashes).toBeLessThan(5);
  });
});
