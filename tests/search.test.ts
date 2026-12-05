import { describe, expect, it, vi } from 'vitest';
import { NominatimClient, toResult } from '../src/search';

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
