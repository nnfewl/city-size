import { describe, expect, it } from 'vitest';
import type { SearchResult } from '../src/search';
import { matchRange, merge } from '../src/ui/search-box';

describe('merge and highlight', () => {
  const r = (name: string, id: string, osm?: string): SearchResult => ({ id, center: [0, 0], label: { name, osm }, kind: 'city' });
  it('keeps one entry per place and lets better matches lead', () => {
    const out = merge([r('Greater London', 'R175342', 'R175342')], [r('London', 'R175342', 'R175342'), r('Londonderry', 'R1', 'R1'), r('London', 'R7', 'R7')], 'london');
    expect(out.map((x) => x.id)).toEqual(['R7', 'R1', 'R175342']);
  });
  it('puts a misspelt big city above small places that match as typed', () => {
    const at = (x: number) => [x, 0] as [number, number];
    const bangkok: SearchResult = { id: 'R92277', center: at(100), label: { name: 'Bangkok', osm: 'R92277' }, kind: '5.7M people' };
    const villages: SearchResult[] = [
      { id: 'R1', center: at(127), label: { name: 'Bangok-dong', osm: 'R1' }, kind: 'district' },
      { id: 'R2', center: at(128), label: { name: 'Bangok-ri', osm: 'R2' }, kind: 'village' },
    ];
    expect(merge([bangkok], villages, 'bangok')[0].id).toBe('R92277');
    // ...but an exact name still wins: "Bath" the town over "Bathinda" the city.
    const bathinda: SearchResult = { id: 'R3', center: at(75), label: { name: 'Bathinda', osm: 'R3' }, kind: '285K people' };
    const bath: SearchResult = { id: 'R4', center: at(-2), label: { name: 'Bath', osm: 'R4' }, kind: 'town' };
    expect(merge([bathinda], [bath], 'bath')[0].id).toBe('R4');
  });

  it("puts the index's places before the server's at an equally good match", () => {
    const paris: SearchResult = { id: 'R7444', center: [2.35, 48.86], label: { name: 'Paris', osm: 'R7444' }, kind: 'city proper', score: 3 };
    const kentucky: SearchResult = { id: 'R1', center: [-84.25, 38.21], label: { name: 'Paris', osm: 'R1' }, kind: 'city' };
    expect(merge([paris], [kentucky], 'paris')[0].id).toBe('R7444');
  });

  it('treats the same name within ~30 km as one place', () => {
    const near = { ...r('London', 'R175342', 'R175342'), center: [-0.12, 51.5] as [number, number] };
    const city = { ...r('London', 'R65606', 'R65606'), center: [-0.1, 51.52] as [number, number] };
    const canada = { ...r('London', 'R7485368', 'R7485368'), center: [-81.25, 42.98] as [number, number] };
    expect(merge([near], [city, canada], 'london').map((x) => x.id)).toEqual(['R175342', 'R7485368']);
  });
  it('finds the typed part, accents and all', () => {
    expect(matchRange('São Paulo', 'sao p')).toEqual([0, 5]);
    expect(matchRange('Greater London', 'lon')).toEqual([8, 11]);
    expect(matchRange('Londa', 'ondon')).toBeNull();
  });
});
