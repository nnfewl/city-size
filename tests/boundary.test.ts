import { describe, expect, it, vi } from 'vitest';
import {
  areaFromClaims,
  boundsOf,
  extentAround,
  fitScale,
  focusOf,
  formatArea,
  formatRatio,
  fromGeoJson,
  groundSize,
  mainPolygon,
  outlineArea,
  ringArea,
  translateOutline,
  WikidataAreas,
  type Outline,
} from '../src/boundary';
import { distanceMeters } from '../src/scale';
import type { LngLat } from '../src/state';

/** Closed square ring, degrees. */
const sq = (w: number, s: number, e: number, n: number): LngLat[] => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
];

describe('fromGeoJson', () => {
  it('reads polygons and multipolygons, rejects points', () => {
    expect(fromGeoJson({ type: 'Polygon', coordinates: [sq(0, 0, 1, 1)] })).toHaveLength(1);
    expect(fromGeoJson({ type: 'MultiPolygon', coordinates: [[sq(0, 0, 1, 1)], [sq(2, 2, 3, 3)]] })).toHaveLength(2);
    expect(fromGeoJson({ type: 'Point', coordinates: [1, 2] })).toBeNull();
    expect(fromGeoJson(null)).toBeNull();
  });

  it('unwraps rings that cross the antimeridian', () => {
    const o = fromGeoJson({ type: 'Polygon', coordinates: [[[179, 0], [-179, 0], [-179, 1], [179, 1], [179, 0]]] })!;
    expect(o[0][0].map((p) => p[0])).toEqual([179, 181, 181, 179, 179]);
    expect(boundsOf(o[0]).east - boundsOf(o[0]).west).toBe(2);
  });
});

describe('areas', () => {
  it('a 1° square at the equator is ~12,391 km² on the sphere (12,364 on the ellipsoid)', () => {
    expect(ringArea(sq(0, 0, 1, 1)) / 1e6 / 12_391).toBeCloseTo(1, 3);
  });

  it('shrinks with latitude like cos φ', () => {
    expect(ringArea(sq(0, 60, 1, 61)) / ringArea(sq(0, 0, 1, 1))).toBeCloseTo(Math.cos((60.5 * Math.PI) / 180), 2);
  });

  it('subtracts holes and adds polygons', () => {
    const o: Outline = [[sq(0, 0, 2, 2), sq(0.5, 0.5, 1.5, 1.5)], [sq(10, 0, 11, 1)]];
    const expected = ringArea(sq(0, 0, 2, 2)) - ringArea(sq(0.5, 0.5, 1.5, 1.5)) + ringArea(sq(10, 0, 11, 1));
    expect(outlineArea(o)).toBeCloseTo(expected, 3);
  });

  it('mainPolygon and focus skip far-flung islands', () => {
    const o: Outline = [[sq(100, -10, 101, -9)], [sq(130, -30, 140, -20)]];
    expect(mainPolygon(o)).toBe(o[1]);
    expect(focusOf(o)).toEqual([135, -25]);
  });
});

describe('translateOutline', () => {
  it('keeps the ground shape when moved to a much higher latitude', () => {
    const from: LngLat = [0, 0];
    const to: LngLat = [10, 60];
    const shape: Outline = [[sq(-0.1, -0.1, 0.1, 0.1)]];
    const moved = translateOutline(shape, from, to);
    const [a, b, c] = shape[0][0];
    const [a2, b2, c2] = moved[0][0];
    // Edges keep their ground length (to well under 1%).
    expect(distanceMeters(a2, b2) / distanceMeters(a, b)).toBeCloseTo(1, 2);
    expect(distanceMeters(b2, c2) / distanceMeters(b, c)).toBeCloseTo(1, 2);
    // So the moved shape spans twice the longitude at 60°.
    expect((b2[0] - a2[0]) / (b[0] - a[0])).toBeCloseTo(2, 1);
    expect(outlineArea(moved) / outlineArea(shape)).toBeCloseTo(1, 2);
  });
});

describe('fitScale and groundSize', () => {
  it('fits the bigger shape into the pane with padding', () => {
    const small = { width: 10_000, height: 10_000 };
    const big = { width: 80_000, height: 20_000 };
    expect(fitScale([small, big], 800, 600, 1)).toBe(100);
    expect(fitScale([small, big], 800, 600)).toBeCloseTo(100 / 0.78, 6);
  });

  it('extentAround doubles the farthest reach from an off-centre anchor', () => {
    const o: Outline = [[sq(0, 0, 1, 1)]];
    const centred = extentAround(o, [0.5, 0.5]);
    const corner = extentAround(o, [0, 0]);
    expect(corner.height / centred.height).toBeCloseTo(2, 2);
    expect(corner.width / centred.width).toBeCloseTo(2, 2);
  });

  it('extentAround measures as Mercator draws: the poleward side is stretched', () => {
    // 60-84°N around 72°N: the ground half-heights are equal, but on screen the north half is far taller.
    const o: Outline = [[sq(-50, 60, -20, 84)]];
    const e = extentAround(o, [-35, 72]);
    const rad = (d: number) => (d * Math.PI) / 180;
    const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + rad(lat) / 2));
    const k = Math.cos(rad(72));
    // Twice the farther (northern) reach, in metres at 72°N's scale: 1.63× the ground height.
    expect(e.height / (2 * k * (y(84) - y(72)) * 6378137)).toBeCloseTo(1, 6);
    expect(e.height / (rad(24) * 6378137)).toBeCloseTo(1.63, 2);
    // Near the equator Mercator is almost true to the ground.
    const eq = extentAround([[sq(0, -1, 1, 1)]], [0.5, 0]);
    expect(eq.height / ((2 * Math.PI) / 180 * 6378137)).toBeCloseTo(1, 3);
  });

  it('measures the mainland in metres', () => {
    const s = groundSize([[sq(0, 0, 1, 1)]]);
    expect(s.height / 1000).toBeCloseTo(111.3, 0);
    expect(s.width / s.height).toBeCloseTo(Math.cos((0.5 * Math.PI) / 180), 3);
  });
});

describe('formatting', () => {
  it('formats areas and ratios', () => {
    expect(formatArea(12_144.6e6)).toBe('12,145 km²');
    expect(formatArea(87.4e6)).toBe('87 km²');
    expect(formatArea(4.2e6)).toBe('4.2 km²');
    expect(formatArea(0.42e6)).toBe('0.42 km²');
    expect(formatRatio(105.2)).toBe('105×');
    expect(formatRatio(4.21)).toBe('4.2×');
    expect(formatRatio(1.034)).toBe('1.03×');
  });
});

describe('areaFromClaims', () => {
  const claim = (amount: string, unit: string, rank = 'normal', qualifiers?: Record<string, unknown>) => ({
    rank,
    mainsnak: { datavalue: { value: { amount, unit: `http://www.wikidata.org/entity/${unit}` } } },
    qualifiers,
  });

  it('reads km², hectares and square miles', () => {
    expect(areaFromClaims([claim('+2166086', 'Q712226')])).toBe(2_166_086e6);
    expect(areaFromClaims([claim('+150', 'Q35852')])).toBe(1.5e6);
    expect(areaFromClaims([claim('+1', 'Q232291')])).toBeCloseTo(2_589_988, 0);
  });

  it('prefers the preferred claim, then whole-place claims over part-only ones', () => {
    expect(areaFromClaims([claim('+1', 'Q712226'), claim('+2', 'Q712226', 'preferred')])).toBe(2e6);
    expect(areaFromClaims([claim('+5', 'Q712226', 'normal', { P518: [] }), claim('+7', 'Q712226')])).toBe(7e6);
    expect(areaFromClaims([claim('+9', 'Q712226', 'deprecated')])).toBeNull();
  });

  it('ignores unknown units and empty claims', () => {
    expect(areaFromClaims([claim('+3', 'Q11573')])).toBeNull();
    expect(areaFromClaims(undefined)).toBeNull();
  });
});

describe('WikidataAreas', () => {
  it('fetches once per id and falls back to null on failure', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ claims: { P2046: [{ rank: 'normal', mainsnak: { datavalue: { value: { amount: '+115', unit: 'x/Q712226' } } } }] } })))
      .mockResolvedValueOnce(new Response('', { status: 500 }));
    const w = new WikidataAreas(fetchFn);
    expect(await w.area('Q24639')).toBe(115e6);
    expect(await w.area('Q24639')).toBe(115e6);
    expect(await w.area('Q1')).toBeNull();
    expect(await w.area('not-an-id')).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
