import { describe, expect, it } from 'vitest';
import { displacementMeters, metersPerPixel, zoomFor } from '../src/scale';
import { computeSync, fitScale } from '../src/sync';

const SYD: [number, number] = [151.2093, -33.8688];
const VAN: [number, number] = [-123.1207, 49.2827];

describe('computeSync', () => {
  it('gives the follower the same metres per pixel as the driver', () => {
    const r = computeSync({ prevDriverCenter: SYD, driverCenter: SYD, driverZoom: 11.3, followerCenters: [VAN], linked: true });
    expect(r.metersPerPixel).toBeCloseTo(metersPerPixel(11.3, SYD[1]), 9);
    expect(metersPerPixel(r.followers[0].zoom, VAN[1])).toBeCloseTo(r.metersPerPixel, 9);
    expect(r.driverZoom).toBeUndefined();
  });

  it('moves a linked follower by the same ground distance', () => {
    const moved: [number, number] = [151.25, -33.84];
    const r = computeSync({ prevDriverCenter: SYD, driverCenter: moved, driverZoom: 10, followerCenters: [VAN], linked: true });
    const driverMove = displacementMeters(SYD, moved);
    const followerMove = displacementMeters(VAN, r.followers[0].center);
    expect(followerMove.dx).toBeCloseTo(driverMove.dx, 3);
    expect(followerMove.dy).toBeCloseTo(driverMove.dy, 3);
  });

  it('leaves an unlinked follower in place but still syncs scale', () => {
    const r = computeSync({ prevDriverCenter: SYD, driverCenter: [151.3, -33.9], driverZoom: 7, followerCenters: [VAN], linked: false });
    expect(r.followers[0].center).toEqual(VAN);
    expect(r.followers[0].zoom).toBeCloseTo(zoomFor(metersPerPixel(7, -33.9), VAN[1]), 9);
  });

  it('clamps the shared scale and pulls the driver back when a follower would pass max zoom', () => {
    // Oslo (60°N) at z19; Quito (equator) would need z≈20 to match.
    const quito: [number, number] = [-78.4678, -0.1807];
    const oslo: [number, number] = [10.7522, 59.9139];
    const r = computeSync({ prevDriverCenter: oslo, driverCenter: oslo, driverZoom: 19, followerCenters: [quito], linked: false });
    expect(r.followers[0].zoom).toBeCloseTo(19, 9);
    expect(r.driverZoom).toBeCloseTo(18, 0);
    expect(metersPerPixel(r.driverZoom!, oslo[1])).toBeCloseTo(r.metersPerPixel, 9);
  });
});

describe('fitScale', () => {
  it('passes through scales every latitude can show', () => {
    expect(fitScale(100, [0, 60])).toBe(100);
  });

  it('clamps to the coarsest scale the highest latitude allows at min zoom', () => {
    const coarse = fitScale(1e9, [0, 60]);
    expect(coarse).toBeCloseTo(metersPerPixel(2, 60), 6);
  });
});
