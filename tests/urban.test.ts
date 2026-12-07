import { describe, expect, it } from 'vitest';
import places from '../src/data/places.tsv?raw';
import { outlineArea, type Outline } from '../src/boundary';
import { isUrbanId, shardOf, SHARDS } from '../src/urban';

type Shard = Record<string, { outline: Outline }>;
const shards = import.meta.glob<Shard>('../src/data/urban/*.json', { eager: true, import: 'default' });
const shard = (path: string) => shards[`../src/${path.slice(2)}`];
const rows = places
  .split('\n')
  .slice(1)
  .map((line) => line.split('\t'));

describe('metro-area outlines', () => {
  it('recognises metro-area ids', () => {
    expect(isUrbanId('U8487')).toBe(true);
    expect(isUrbanId('M31080')).toBe(true);
    expect(isUrbanId('R207359')).toBe(false);
    expect(isUrbanId(undefined)).toBe(false);
  });

  it('puts every id in one of the shards', () => {
    expect(shardOf('U8487')).toBe(`./data/urban/${String(8487 % SHARDS).padStart(2, '0')}.json`);
  });

  it('has an outline for every metro area the search index offers', () => {
    const ids = rows.map((f) => f[2]).filter(isUrbanId);
    expect(ids.length).toBeGreaterThan(400);
    // Only official definitions: no 1 km-grid commuting zones ("U…") named "metro area" everywhere.
    expect(ids.filter((id) => !id.startsWith('M'))).toEqual([]);
    for (const id of ids) {
      const area = shard(shardOf(id))?.[id];
      expect(area, id).toBeDefined();
      expect(outlineArea(area.outline)).toBeGreaterThan(0);
      expect(area.outline.length).toBeGreaterThan(0);
    }
  });

  it('draws Greater Sydney as the ABS defines it, Blue Mountains included', () => {
    const syd = rows.find((f) => f[0] === 'Greater Sydney' && f[2].startsWith('M'))!;
    expect(syd[1].split(';')).toContain('Sydney');
    const km2 = outlineArea(shard(shardOf(syd[2]))[syd[2]].outline) / 1e6;
    expect(km2).toBeGreaterThan(12_000); // ABS: 12,368.7 km²; the OSM outline was 4,811
    expect(km2).toBeLessThan(12_800);
  });

  it('means the whole Los Angeles: the metro area, not the city', () => {
    const la = rows.find((f) => f[0] === 'Los Angeles metro area')!;
    expect(la[1].split(';')).toContain('Los Angeles');
    expect(la[7]).toBe('m');
    // Drawn by us from the Census definition: Los Angeles County + Orange County.
    expect(la[2]).toBe('M31080');
    const km2 = outlineArea(shard(shardOf(la[2]))[la[2]].outline) / 1e6;
    // Land only (Census outlines stop at the shore): the Census gives ~12,560 km² of land.
    expect(km2).toBeGreaterThan(12_000);
    expect(km2).toBeLessThan(13_500); // the city alone is ~1,300 km²
  });
});
