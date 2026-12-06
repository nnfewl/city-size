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
  'broken line',
].join('\n');

describe('PlaceIndex', () => {
  const index = new PlaceIndex(parseIndex(TSV));

  it('parses places, countries and skips bad lines', () => {
    expect(index.size).toBe(6);
  });
  it('matches names and aliases from the first letters, biggest first', () => {
    expect(index.search('lond').map((r) => r.label.osm)).toEqual(['R7485368', 'R175342']);
    expect(index.search('nyc')[0].label.name).toBe('New York City');
    expect(index.search('munchen')[0].label.name).toBe('Munich');
    expect(index.search('sao')[0].label).toMatchObject({ name: 'São Paulo', detail: 'Brazil', osm: 'R298285' });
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
