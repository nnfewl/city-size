import { describe, expect, it, vi } from 'vitest';
import { NominatimClient, osmKey, toResult } from '../src/search';

const item = (id: number, name: string) => ({
  place_id: id,
  lat: '48.8535',
  lon: '2.3484',
  name,
  display_name: `${name}, Île-de-France, France`,
  addresstype: 'city',
  address: { state: 'Île-de-France', country: 'France' },
});

const okJson = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

function setup() {
  let t = 0;
  const fetchFn = vi.fn((_url: string) => okJson([item(1, 'Paris')]));
  const sleeps: number[] = [];
  const client = new NominatimClient(
    fetchFn,
    () => t,
    async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
  );
  return { client, fetchFn, sleeps, advance: (ms: number) => (t += ms) };
}

describe('toResult', () => {
  it('builds a name + region/country label and a [lng, lat] centre', () => {
    const r = toResult(item(7, 'Paris'));
    expect(r.center).toEqual([2.3484, 48.8535]);
    expect(r.label).toEqual({ name: 'Paris', detail: 'Île-de-France, France', anchor: [2.3484, 48.8535] });
    expect(r.kind).toBe('city');
  });
});

describe('NominatimClient', () => {
  it('requests jsonv2 with limit 5', async () => {
    const { client, fetchFn } = setup();
    await client.search('  Paris  ');
    const url = fetchFn.mock.calls[0][0];
    expect(url).toContain('q=Paris&');
    expect(url).toContain('format=jsonv2');
    expect(url).toContain('limit=5');
  });

  it('caches by normalised query', async () => {
    const { client, fetchFn } = setup();
    await client.search('Paris');
    await client.search('  paris ');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('spaces requests at least one second apart', async () => {
    const { client, sleeps, advance } = setup();
    await client.search('Paris');
    advance(300);
    await client.search('Lyon');
    expect(sleeps).toEqual([700]);
  });

  it('does not search blank input', async () => {
    const { client, fetchFn } = setup();
    expect(await client.search('   ')).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('boundaries', () => {
  it('osmKey names relations and ways, not nodes', () => {
    expect(osmKey({ osm_type: 'relation', osm_id: 5750005 })).toBe('R5750005');
    expect(osmKey({ osm_type: 'way', osm_id: 12 })).toBe('W12');
    expect(osmKey({ osm_type: 'node', osm_id: 12 })).toBeUndefined();
  });

  it('search results carry the OSM id in their label', () => {
    expect(toResult({ ...item(1, 'Sydney'), osm_type: 'relation', osm_id: 5750005 }).label.osm).toBe('R5750005');
  });

  it('looks up outlines in one rate-limited request, caching hits and misses', async () => {
    const square = [[[150, -34], [151, -34], [151, -33], [150, -33], [150, -34]]];
    const fetchFn = vi.fn((_url: string) =>
      okJson([
        { ...item(1, 'Sydney'), osm_type: 'relation', osm_id: 5750005, extratags: { wikidata: 'Q3130' }, geojson: { type: 'Polygon', coordinates: square } },
        { ...item(2, 'Spot'), osm_type: 'way', osm_id: 7, geojson: { type: 'LineString', coordinates: [] } },
      ]),
    );
    const client = new NominatimClient(fetchFn, () => 0, async () => {});
    const got = await client.lookup(['R5750005', 'W7', 'N1', 'R5750005']);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const url = new URL(fetchFn.mock.calls[0][0]);
    expect(url.pathname).toBe('/lookup');
    expect(url.searchParams.get('osm_ids')).toBe('R5750005,W7');
    expect(url.searchParams.get('polygon_geojson')).toBe('1');
    expect([...got.keys()]).toEqual(['R5750005', 'W7']);
    expect(got.get('R5750005')?.wikidata).toBe('Q3130');
    expect(got.get('R5750005')?.outline[0][0]).toHaveLength(5);
    expect(got.get('W7')).toBeNull();
    await client.lookup(['W7', 'R5750005']);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
