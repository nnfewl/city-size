import { describe, expect, it, vi } from 'vitest';
import { fold, matchScore, pickLang, PlaceSearch, rank, refine, toPhotonResult } from '../src/photon';
import type { SearchResult } from '../src/search';

const feature = (name: string, osm: string, value = 'city', layer = 'city', extra: Record<string, unknown> = {}) => ({
  geometry: { type: 'Point', coordinates: [1, 2] },
  properties: { osm_type: osm[0] as 'N' | 'W' | 'R', osm_id: Number(osm.slice(1)), osm_key: 'place', osm_value: value, type: layer, name, country: 'Somewhere', ...extra },
});
const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

describe('fold and matchScore', () => {
  it('ignores case and accents', () => {
    expect(fold('  München ')).toBe('munchen');
    expect(matchScore('São Paulo', 'sao p')).toBe(2);
  });
  it('scores exact > prefix > word start > none', () => {
    expect(matchScore('Paris', 'paris')).toBe(3);
    expect(matchScore('Paris', 'par')).toBe(2);
    expect(matchScore('Greater London', 'lond')).toBe(1);
    expect(matchScore('Londa', 'ondon')).toBe(0);
  });
});

describe('toPhotonResult', () => {
  it('keeps the OSM id only for relations and ways (nodes have no outline)', () => {
    expect(toPhotonResult(feature('Berlin', 'R62422'))!.label.osm).toBe('R62422');
    expect(toPhotonResult(feature('Berl', 'N8870137213', 'hamlet'))!.label.osm).toBeUndefined();
  });
  it('labels addresses by street and city', () => {
    const r = toPhotonResult({
      geometry: { type: 'Point', coordinates: [2.29, 48.86] },
      properties: { osm_type: 'N', osm_id: 1, osm_key: 'building', type: 'house', housenumber: '5', street: 'Avenue Anatole France', city: 'Paris', country: 'France' },
    })!;
    expect(r.label).toMatchObject({ name: '5 Avenue Anatole France', detail: 'Paris, France' });
    expect(r.kind).toBe('house');
  });
});

describe('rank', () => {
  const r = (name: string, kind: string, id: string): SearchResult => ({ id, center: [0, 0], label: { name }, kind });
  it('puts closer matches, then bigger kinds of place, first', () => {
    const out = rank([r('Londa', 'village', 'a'), r('London', 'city', 'b'), r('Londinières', 'village', 'c'), r('London', 'town', 'd')], 'lond');
    expect(out.map((x) => x.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(rank([r('Londa', 'village', 'a'), r('London', 'city', 'b')], 'london')[0].id).toBe('b');
  });
  it('refine drops what no longer matches the longer query', () => {
    expect(refine([r('Londa', 'village', 'a'), r('London', 'city', 'b')], 'londo').map((x) => x.id)).toEqual(['b']);
  });
});

describe('PlaceSearch', () => {
  it('asks Photon with a gentle bias, re-ranks, and caches', async () => {
    const fetchFn = vi.fn((_u: string) => ok({ features: [feature('Londa', 'R42656', 'village'), feature('London', 'R175342')] }));
    const s = new PlaceSearch({ search: vi.fn() }, fetchFn, 'en');
    const out = await s.search('lond', { near: [151.2, -33.87] });
    expect(out.map((x) => x.label.name)).toEqual(['London', 'Londa']);
    const url = new URL(fetchFn.mock.calls[0][0]);
    expect(url.searchParams.get('lat')).toBe('-33.87');
    expect(url.searchParams.get('location_bias_scale')).toBe('0.3');
    await s.search('LOND ', { near: [151.2, -33.87] });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(s.cached('lond', [151.4, -33.9])).toHaveLength(2);
  });
  it('falls back to Nominatim only when Enter was pressed', async () => {
    const fallback = { search: vi.fn(async () => [{ id: '1', center: [0, 0], label: { name: 'Paris' }, kind: 'city' } as SearchResult]) };
    const s = new PlaceSearch(fallback, () => Promise.resolve(new Response('busy', { status: 503 })), 'en');
    await expect(s.search('paris')).rejects.toThrow('503');
    expect((await s.search('paris', { final: true }))[0].label.name).toBe('Paris');
    expect(fallback.search).toHaveBeenCalledTimes(1);
  });
  it('picks a label language Photon has', () => {
    expect(pickLang('de-AT')).toBe('de');
    expect(pickLang('ja-JP')).toBe('en');
  });
});
