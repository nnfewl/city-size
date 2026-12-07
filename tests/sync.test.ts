import { describe, expect, it, vi } from 'vitest';
import type { Pane } from '../src/pane';
import { displacementMeters, metersPerPixel, zoomFor } from '../src/scale';
import { Store, type ViewState } from '../src/state';
import { computeSync, fitScale, Sync } from '../src/sync';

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

describe('style zoom limit', () => {
  it('computeSync clamps to a lower max zoom (satellite stops at 15)', () => {
    const r = computeSync({ prevDriverCenter: SYD, driverCenter: SYD, driverZoom: 17, followerCenters: [VAN], linked: true, maxZoom: 15 });
    // Sydney is the lower latitude, so it hits the limit first: it sits at exactly 15.
    expect(r.driverZoom).toBeCloseTo(15, 9);
    expect(r.metersPerPixel).toBeCloseTo(metersPerPixel(15, SYD[1]), 9);
    expect(r.followers[0].zoom).toBeLessThan(15);
  });

  /** A pane whose map remembers jumps and its zoom limit. */
  const fakePane = (index: number, center: [number, number], zoom: number) => {
    const state = { center, zoom, maxZoom: 19 };
    const map = {
      on: vi.fn(),
      getCenter: () => ({ lng: state.center[0], lat: state.center[1] }),
      getZoom: () => state.zoom,
      setMaxZoom: (z: number) => {
        state.maxZoom = z;
        state.zoom = Math.min(state.zoom, z);
      },
      jumpTo: (o: { center?: [number, number]; zoom?: number }) => {
        if (o.center) state.center = o.center;
        if (o.zoom !== undefined) state.zoom = Math.min(o.zoom, state.maxZoom);
      },
    };
    return { pane: { index, map } as unknown as Pane, state };
  };

  const setup = (zoom: number) => {
    const mpp = metersPerPixel(zoom, SYD[1]);
    const a = fakePane(0, SYD, zoom);
    const b = fakePane(1, VAN, zoomFor(mpp, VAN[1]));
    const state: ViewState = { metersPerPixel: mpp, linked: true, styleId: 'satellite', rings: false, outlines: true, layout: 'overlap', free: { dx: 0, dy: 0, rot: 0 }, panes: [{ center: SYD }, { center: VAN }] };
    const store = new Store(state);
    return { sync: new Sync([a.pane, b.pane], store), store, a, b };
  };

  it('Sync.setMaxZoom pulls both panes back to the same true scale', () => {
    const { sync, store, a, b } = setup(18);
    expect(sync.setMaxZoom(15)).toBe(true);
    expect(a.state.maxZoom).toBe(15);
    expect(a.state.zoom).toBeCloseTo(15, 9);
    expect(metersPerPixel(b.state.zoom, VAN[1])).toBeCloseTo(store.state.metersPerPixel, 9);
    expect(store.state.metersPerPixel).toBeCloseTo(metersPerPixel(15, SYD[1]), 9);
  });

  it('Sync.setMaxZoom leaves the view alone when already within the limit', () => {
    const { sync, store } = setup(12);
    const before = store.state.metersPerPixel;
    expect(sync.setMaxZoom(15)).toBe(false);
    expect(store.state.metersPerPixel).toBe(before);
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
