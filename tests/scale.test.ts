import { describe, expect, it } from 'vitest';
import {
  displacementMeters,
  distanceMeters,
  metersPerPixel,
  normaliseDeltaLng,
  offsetByMeters,
  ringSteps,
  rulerFor,
  zoomFor,
  zoomOffset,
} from '../src/scale';

const SYDNEY_LAT = -33.8688;
const VANCOUVER_LAT = 49.2827;

describe('metersPerPixel', () => {
  it('matches the reference value at the equator, zoom 0', () => {
    expect(metersPerPixel(0, 0)).toBeCloseTo(78271.517, 3);
  });

  it('halves with each zoom level', () => {
    expect(metersPerPixel(10, 20) / metersPerPixel(11, 20)).toBeCloseTo(2, 12);
  });

  it('gives ≈127 m/px for Sydney at zoom 9 (default scale)', () => {
    expect(metersPerPixel(9, SYDNEY_LAT)).toBeCloseTo(126.93, 1);
  });
});

describe('zoomFor', () => {
  it('round-trips with metersPerPixel within 1e-9', () => {
    for (const z of [0, 2, 5.5, 9.348, 13, 19]) {
      for (const lat of [-85, -33.8688, 0, 1.29, 49.2827, 64.1, 85]) {
        expect(Math.abs(zoomFor(metersPerPixel(z, lat), lat) - z)).toBeLessThan(1e-9);
      }
    }
  });
});

describe('zoom offset between panes', () => {
  it('puts Vancouver ≈0.348 zoom levels below Sydney', () => {
    const zSyd = 9;
    const zVan = zoomFor(metersPerPixel(zSyd, SYDNEY_LAT), VANCOUVER_LAT);
    expect(zVan - zSyd).toBeCloseTo(-0.348, 3);
    expect(zoomOffset(SYDNEY_LAT, VANCOUVER_LAT)).toBeCloseTo(zVan - zSyd, 12);
  });

  it('without correction Vancouver looks ≈27% wider, ≈62% more area', () => {
    // At equal zoom, Vancouver has fewer m/px, so things draw larger.
    const linear = metersPerPixel(9, SYDNEY_LAT) / metersPerPixel(9, VANCOUVER_LAT);
    expect(linear).toBeCloseTo(1.273, 2);
    expect(linear ** 2).toBeCloseTo(1.62, 2);
  });

  it('puts Reykjavik ≈1.2 zoom levels below Singapore', () => {
    expect(zoomOffset(1.2903, 64.1466)).toBeCloseTo(-1.2, 1);
  });
});

describe('normaliseDeltaLng', () => {
  it('wraps across the antimeridian', () => {
    expect(normaliseDeltaLng(359)).toBeCloseTo(-1, 12);
    expect(normaliseDeltaLng(-359)).toBeCloseTo(1, 12);
    expect(normaliseDeltaLng(10)).toBe(10);
  });
});

describe('displacement round trip', () => {
  it('moves a point by the same ground distance it measured', () => {
    const a: [number, number] = [151.2093, SYDNEY_LAT];
    const b: [number, number] = [151.25, -33.85];
    const { dx, dy } = displacementMeters(a, b);
    const back = offsetByMeters(a, dx, dy);
    expect(back[0]).toBeCloseTo(b[0], 4);
    expect(back[1]).toBeCloseTo(b[1], 6);
  });

  it('handles a pan across the antimeridian', () => {
    const { dx } = displacementMeters([179.99, 0], [-179.99, 0]);
    expect(dx).toBeGreaterThan(0);
    expect(dx).toBeLessThan(3000);
    const moved = offsetByMeters([179.99, 0], dx, 0);
    expect(moved[0]).toBeCloseTo(-179.99, 6);
  });

  it('converts east-west metres using the follower latitude', () => {
    const dx = 1000;
    const atEquator = offsetByMeters([0, 0], dx, 0)[0];
    const atSixty = offsetByMeters([0, 60], dx, 0)[0];
    expect(atSixty / atEquator).toBeCloseTo(2, 3);
  });
});

describe('rulerFor', () => {
  it('picks round 1/2/3/5 distances that fit', () => {
    expect(rulerFor(1, 120)).toEqual({ meters: 100, px: 100, label: '100 m' });
    expect(rulerFor(10, 120)).toEqual({ meters: 1000, px: 100, label: '1 km' });
    expect(rulerFor(126.934, 120).label).toBe('10 km');
    expect(rulerFor(2.5, 120).label).toBe('300 m');
  });

  it('never exceeds the max width', () => {
    for (const mpp of [0.31, 1.7, 12.8, 99, 640, 31000]) {
      expect(rulerFor(mpp, 120).px).toBeLessThanOrEqual(120);
    }
  });
});

describe('distanceMeters', () => {
  it('is zero for the same point', () => {
    expect(distanceMeters([151.2, -33.8], [151.2, -33.8])).toBe(0);
  });

  it('measures Sydney to Melbourne at ≈714 km', () => {
    expect(distanceMeters([151.2093, -33.8688], [144.9631, -37.8136]) / 1000).toBeCloseTo(714, -1);
  });

  it('takes the short way across the antimeridian', () => {
    expect(distanceMeters([179.9, 0], [-179.9, 0])).toBeLessThan(25000);
  });
});

describe('ringSteps', () => {
  it('gives 5/10/20 km at the default metro scale', () => {
    expect(ringSteps(126.934, 200)).toEqual([5000, 10000, 20000]);
  });

  it('adapts to street and country scales', () => {
    expect(ringSteps(1, 300)).toEqual([50, 100, 200]);
    expect(ringSteps(2000, 300)).toEqual([100000, 200000, 500000]);
  });

  it('keeps every ring inside the limit', () => {
    for (const mpp of [0.5, 3, 40, 127, 900]) {
      const outer = ringSteps(mpp, 250)[2];
      expect(outer / mpp).toBeLessThanOrEqual(250);
    }
  });
});
