import { describe, expect, it } from 'vitest';
import { nearPrefix, parseIndex, PlaceIndex, withinOneEdit } from '../src/place-index';

const TSV = [
  'United Kingdom\tUnited States\tGermany\tBrazil',
  'United States\tUSA;America\tR148838\t-98.5\t39.8\t\t334000\tc',
  'New York City\tNYC;Big Apple\tR175905\t-74.006\t40.713\t1\t8337\t',
  'Greater London\tLondon\tR175342\t-0.128\t51.507\t0\t8866\t',
  'São Paulo\tSao Paulo\tR298285\t-46.633\t-23.551\t3\t11451\t',
  'Munich\tMünchen\tR62428\t11.575\t48.137\t2\t1512\t',
  'London\t\tR7485368\t-81.25\t42.98\t\t422\t',
  'Greater Paris\tParis;Grand Paris\tR5814660\t2.35\t48.86\t\t7160\tm',
  'Paris\t\tR7444\t2.35\t48.86\t\t2100\tp',
  'Paris\t\tR130722\t-95.56\t33.66\t1\t25\t',
  'broken line',
].join('\n');

describe('PlaceIndex', () => {
  const index = new PlaceIndex(parseIndex(TSV));

  it('parses places, countries and skips bad lines', () => {
    expect(index.size).toBe(9);
  });
  it('matches names and aliases from the first letters, biggest first', () => {
    expect(index.search('lond').map((r) => r.label.osm)).toEqual(['R7485368', 'R175342']);
    expect(index.search('nyc')[0].label.name).toBe('New York City');
    expect(index.search('munchen')[0].label.name).toBe('Munich');
    expect(index.search('sao')[0].label).toMatchObject({ name: 'São Paulo', detail: 'Brazil', osm: 'R298285' });
  });
  it('means the whole city: "paris" is Greater Paris first, then the city proper', () => {
    const out = index.search('paris');
    expect(out.map((r) => r.label.osm)).toEqual(['R5814660', 'R7444', 'R130722']);
    expect(out[1].kind).toBe('city proper');
    expect(index.search('par')[0].label.name).toBe('Greater Paris');
  });

  it('finds bundled metro areas (U ids) by their city\'s name', () => {
    const la = new PlaceIndex(
      parseIndex('United States\nLos Angeles metro area\tLos Angeles\tU8487\t-118.24\t34.05\t0\t15700\tm\nLos Angeles\t\tR207359\t-118.24\t34.05\t0\t3900\tp\n'),
    );
    expect(la.search('los angeles').map((r) => r.label.osm)).toEqual(['U8487', 'R207359']);
  });

  it('puts a Chinese city\'s urban area above its far bigger administrative city', () => {
    const cq = new PlaceIndex(
      parseIndex("People's Republic of China\nChongqing\t\tR913069\t106.55\t29.56\t0\t32100\ta\nChongqing metro area\tChongqing\tU1286\t106.55\t29.56\t0\t6040\tm\n"),
    );
    const out = cq.search('chongqing');
    expect(out.map((r) => r.label.osm)).toEqual(['U1286', 'R913069']);
    expect(out[1].kind).toBe('administrative city');
  });

  it('says what a place is: a country, or how many people', () => {
    expect(index.search('united')[0].kind).toBe('country');
    expect(index.search('munich')[0].kind).toBe('1.5M people');
  });
  it('forgives one typo once nothing matches as typed', () => {
    expect(index.search('lodnon').map((r) => r.label.name)).toContain('Greater London');
    expect(index.search('xyzzy')).toEqual([]);
  });
});

describe('typo helpers', () => {
  it('withinOneEdit covers substitute, insert, delete and swap', () => {
    for (const [a, b] of [['london', 'londen'], ['london', 'londn'], ['londn', 'london'], ['lodnon', 'london']]) expect(withinOneEdit(a, b)).toBe(true);
    expect(withinOneEdit('paris', 'prague')).toBe(false);
  });
  it('nearPrefix needs four letters', () => {
    expect(nearPrefix('bangok', 'bangkok')).toBe(true);
    expect(nearPrefix('lnd', 'london')).toBe(false);
  });
});
