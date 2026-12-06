import { describe, expect, it, vi } from 'vitest';
import {
  boxContains,
  candidates,
  clearestScene,
  cloudFraction,
  contains,
  covers,
  cropFor,
  cropUrl,
  maskUrl,
  MAX_CLOUD_CHECKS,
  MAX_CROP_PX,
  NATIVE_M,
  parseScenes,
  pickScene,
  SceneClient,
  sceneLabel,
  searchUrl,
  type Footprint,
  type Scene,
} from '../src/scene';
import { distanceMeters, metersPerPixel } from '../src/scale';

const square = (w: number, s: number, e: number, n: number): Footprint => ({
  type: 'Polygon',
  coordinates: [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ],
});

const scene = (id: string, datetime: string, footprint: Footprint): Scene => ({
  id,
  datetime,
  platform: 'Sentinel-2B',
  cloud: 1,
  footprint,
});

const feature = (id: string, datetime: string, platform?: string) => ({
  id,
  geometry: square(150, -35, 152, -33),
  properties: { datetime, platform, 'eo:cloud_cover': 3.2 },
});

describe('searchUrl', () => {
  it('asks for the newest clear scenes over a point in a date window', () => {
    const url = new URL(searchUrl([151.2, -33.9], new Date('2026-12-06T00:00:00Z'), 120, 10));
    const q = url.searchParams;
    expect(q.get('collections')).toBe('sentinel-2-l2a');
    expect(JSON.parse(q.get('intersects')!)).toEqual({ type: 'Point', coordinates: [151.2, -33.9] });
    expect(q.get('datetime')).toBe('2026-08-08T00:00:00.000Z/2026-12-06T00:00:00.000Z');
    expect(q.get('sortby')).toBe('-datetime');
    expect(q.get('filter')).toBe('eo:cloud_cover<10');
    expect(q.get('filter-lang')).toBe('cql2-text');
  });
});

describe('parseScenes', () => {
  it('sorts newest first and names the platform', () => {
    const scenes = parseScenes({
      features: [
        feature('S2A_MSIL2A_20260903', '2026-09-03T23:53:41Z', 'Sentinel-2A'),
        feature('S2C_MSIL2A_20261025', '2026-10-25T00:02:21Z'),
      ],
    });
    expect(scenes.map((s) => s.id)).toEqual(['S2C_MSIL2A_20261025', 'S2A_MSIL2A_20260903']);
    expect(scenes.map((s) => s.platform)).toEqual(['Sentinel-2C', 'Sentinel-2A']);
    expect(scenes[0].cloud).toBe(3.2);
  });

  it('handles an empty response', () => {
    expect(parseScenes({})).toEqual([]);
  });
});

describe('footprints', () => {
  const fp = square(0, 0, 10, 10);

  it('tests points against polygons, holes and multipolygons', () => {
    expect(contains(fp, [5, 5])).toBe(true);
    expect(contains(fp, [11, 5])).toBe(false);
    const holed: Footprint = {
      type: 'Polygon',
      coordinates: [fp.coordinates[0] as [number, number][], square(4, 4, 6, 6).coordinates[0] as [number, number][]],
    };
    expect(contains(holed, [5, 5])).toBe(false);
    expect(contains(holed, [2, 2])).toBe(true);
    const multi: Footprint = { type: 'MultiPolygon', coordinates: [square(0, 0, 1, 1).coordinates as never, square(5, 5, 6, 6).coordinates as never] };
    expect(contains(multi, [5.5, 5.5])).toBe(true);
    expect(contains(multi, [3, 3])).toBe(false);
  });

  it('covers needs all four corners inside', () => {
    expect(covers(fp, { west: 1, south: 1, east: 9, north: 9 })).toBe(true);
    expect(covers(fp, { west: 1, south: 1, east: 11, north: 9 })).toBe(false);
  });

  it('boxContains', () => {
    expect(boxContains({ west: 0, south: 0, east: 10, north: 10 }, { west: 1, south: 1, east: 9, north: 9 })).toBe(true);
    expect(boxContains({ west: 0, south: 0, east: 10, north: 10 }, { west: -1, south: 1, east: 9, north: 9 })).toBe(false);
  });
});

describe('pickScene', () => {
  const box = { west: 4, south: 4, east: 6, north: 6 };

  it('prefers the newest scene that covers the whole crop', () => {
    const scenes = [
      scene('newest-edge', '2026-11-01T00:00:00Z', square(5, 0, 10, 10)),
      scene('older-full', '2026-10-01T00:00:00Z', square(0, 0, 10, 10)),
    ];
    expect(pickScene(scenes, box)).toEqual({ scene: scenes[1], partial: false });
  });

  it('falls back to the newest scene with the centre, marked partial', () => {
    const scenes = [scene('edge', '2026-11-01T00:00:00Z', square(4.5, 0, 10, 10))];
    expect(pickScene(scenes, box)).toEqual({ scene: scenes[0], partial: true });
  });

  it('returns null when nothing has the centre', () => {
    expect(pickScene([scene('far', '2026-11-01T00:00:00Z', square(20, 20, 30, 30))], box)).toBeNull();
  });
});

describe('cropFor', () => {
  const sydney: [number, number] = [151.2093, -33.8688];

  it('covers the viewport plus margin, at screen resolution when coarser than the data', () => {
    const mpp = metersPerPixel(11, sydney[1]); // ~63 m/px
    const crop = cropFor(sydney, mpp, 800, 600);
    expect(crop.metersPerPixel).toBeCloseTo(mpp, 9);
    expect(crop.width).toBe(Math.round(800 * 1.3));
    expect(crop.height).toBe(Math.round(600 * 1.3));
    const groundW = distanceMeters([crop.box.west, sydney[1]], [crop.box.east, sydney[1]]);
    expect(groundW / (800 * mpp * 1.3)).toBeCloseTo(1, 2);
  });

  it('never asks for finer than 10 m', () => {
    const mpp = metersPerPixel(15, sydney[1]); // ~4 m/px
    const crop = cropFor(sydney, mpp, 800, 600, 2);
    expect(crop.metersPerPixel).toBe(NATIVE_M);
    expect(crop.width).toBe(Math.round((800 * mpp * 1.3) / NATIVE_M));
  });

  it('caps the longest side', () => {
    const mpp = metersPerPixel(12, sydney[1]);
    const crop = cropFor(sydney, mpp, 1600, 900, 2);
    expect(Math.max(crop.width, crop.height)).toBeLessThanOrEqual(MAX_CROP_PX);
    expect(crop.width).toBe(MAX_CROP_PX);
  });
});

describe('cropUrl', () => {
  const s = scene('S2B_MSIL2A_X', '2026-09-20T00:02:39Z', square(0, 0, 1, 1));
  const crop = { box: { west: 151.1, south: -33.9, east: 151.3, north: -33.8 }, width: 800, height: 600, metersPerPixel: 10 };

  it('builds a toned, Mercator crop of the scene', () => {
    const url = new URL(cropUrl(s, crop, false));
    expect(url.pathname).toBe('/api/data/v1/item/bbox/151.100000,-33.900000,151.300000,-33.800000/800x600.webp');
    expect(url.searchParams.get('item')).toBe('S2B_MSIL2A_X');
    expect(url.searchParams.getAll('assets')).toEqual(['B04', 'B03', 'B02']);
    expect(url.searchParams.get('dst_crs')).toBe('epsg:3857');
    expect(url.searchParams.get('expression')).toContain('sqrt(where(B04>1000,B04-1000,0))');
  });

  it('uses PNG (with transparency) for partial crops', () => {
    expect(new URL(cropUrl(s, crop, true)).pathname).toMatch(/\.png$/);
  });
});

describe('sceneLabel', () => {
  it('names the satellite and UTC date', () => {
    expect(sceneLabel(scene('x', '2026-09-20T23:52:29Z', square(0, 0, 1, 1)))).toBe('Sentinel-2B · 20 Sep 2026');
  });
});

describe('SceneClient', () => {
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

  it('widens the search when the first pass finds nothing, and caches by cell', async () => {
    const fetchFn = vi
      .fn()
      .mockImplementationOnce(() => ok({ features: [] }))
      .mockImplementationOnce(() => ok({ features: [feature('S2B_late', '2026-06-01T00:00:00Z')] }));
    const client = new SceneClient(fetchFn, () => new Date('2026-12-06T00:00:00Z'));
    const a = await client.scenesNear([151.21, -33.87]);
    const b = await client.scenesNear([151.19, -33.88]);
    expect(a.map((s) => s.id)).toEqual(['S2B_late']);
    expect(b).toBe(a);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(new URL(fetchFn.mock.calls[1][0]).searchParams.get('filter')).toBe('eo:cloud_cover<25');
  });

  it('forgets failed searches so they can be retried', async () => {
    const fetchFn = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve(new Response('', { status: 503 })))
      .mockImplementationOnce(() => ok({ features: [feature('S2B_ok', '2026-11-01T00:00:00Z')] }));
    const client = new SceneClient(fetchFn);
    await expect(client.scenesNear([0, 0])).rejects.toThrow('503');
    expect((await client.scenesNear([0, 0])).map((s) => s.id)).toEqual(['S2B_ok']);
  });
});

describe('candidates', () => {
  it('lists full-cover scenes newest first, then centre-only ones', () => {
    const box = { west: 4, south: 4, east: 6, north: 6 };
    const scenes = [
      scene('edge', '2026-11-03T00:00:00Z', square(4.5, 0, 10, 10)),
      scene('full-new', '2026-11-02T00:00:00Z', square(0, 0, 10, 10)),
      scene('full-old', '2026-11-01T00:00:00Z', square(0, 0, 10, 10)),
      scene('far', '2026-11-04T00:00:00Z', square(20, 20, 30, 30)),
    ];
    expect(candidates(scenes, box).map((c) => [c.scene.id, c.partial])).toEqual([
      ['full-new', false],
      ['full-old', false],
      ['edge', true],
    ]);
  });
});

describe('local cloud', () => {
  const box = { west: 4, south: 4, east: 6, north: 6 };
  const full = square(0, 0, 10, 10);
  const scenes = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => scene(id, `2026-11-${String(20 - i).padStart(2, '0')}T00:00:00Z`, full));
  /** SCL with `cloudy` of 100 valid pixels hidden, plus some no-data. */
  const scl = (cloudy: number) => [...Array(cloudy).fill(9), ...Array(100 - cloudy).fill(5), 0, 0, 0];
  const reader = (cloud: Record<string, number | Error>) =>
    vi.fn(async (url: string) => {
      const v = cloud[new URL(url).searchParams.get('item')!];
      if (v instanceof Error) throw v;
      return scl(v ?? 0);
    });

  it('cloudFraction counts cloud, cirrus and shadow over valid pixels', () => {
    expect(cloudFraction([0, 0, 4, 5, 6, 3, 8, 9, 10, 7])).toBeCloseTo(4 / 8);
    expect(cloudFraction([0, 0])).toBe(1);
  });

  it('maskUrl asks for a small SCL crop of the box', () => {
    const url = new URL(maskUrl(scenes[0], box));
    expect(url.pathname).toBe('/api/data/v1/item/bbox/4.00000,4.00000,6.00000,6.00000/48x48.png');
    expect(url.searchParams.get('assets')).toBe('SCL');
  });

  it('takes the newest locally clear scene, even if a newer one is cloudy here', async () => {
    const read = reader({ a: 12, b: 1 });
    const pick = await clearestScene(scenes, box, read);
    expect(pick?.scene.id).toBe('b');
    expect(pick?.cloud).toBeCloseTo(0.01);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('falls back to the clearest checked when none is clear enough', async () => {
    const read = reader({ a: 40, b: 9, c: 30, d: 50, e: 60, f: 0 });
    const pick = await clearestScene(scenes, box, read);
    expect(read).toHaveBeenCalledTimes(MAX_CLOUD_CHECKS);
    expect(pick?.scene.id).toBe('b'); // f is clear but past the check limit
  });

  it('skips scenes whose check fails, and shows one unchecked if all fail', async () => {
    expect((await clearestScene(scenes, box, reader({ a: new Error('x'), b: 0 })))?.scene.id).toBe('b');
    const all = Object.fromEntries(scenes.map((s) => [s.id, new Error('down')]));
    const pick = await clearestScene(scenes, box, reader(all));
    expect(pick?.scene.id).toBe('a');
    expect(pick?.cloud).toBeNaN();
  });
});
