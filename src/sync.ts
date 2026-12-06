import type { Map as MlMap } from 'maplibre-gl';
import type { Pane } from './pane';
import { MAX_ZOOM, MIN_ZOOM } from './pane';
import { clampLat, displacementMeters, metersPerPixel, offsetByMeters, zoomFor } from './scale';
import type { LngLat, Store } from './state';

/**
 * Clamp a scale so every latitude in `lats` can display it within [minZoom, maxZoom].
 * Higher latitudes reach finer scales at the same zoom, so the limits come from the extremes.
 */
export function fitScale(mpp: number, lats: number[], minZoom = MIN_ZOOM, maxZoom = MAX_ZOOM): number {
  const finest = Math.max(...lats.map((lat) => metersPerPixel(maxZoom, lat)));
  const coarsest = Math.min(...lats.map((lat) => metersPerPixel(minZoom, lat)));
  return Math.min(coarsest, Math.max(finest, mpp));
}

export type SyncInput = {
  prevDriverCenter: LngLat;
  driverCenter: LngLat;
  driverZoom: number;
  followerCenters: LngLat[];
  linked: boolean;
  /** Deepest zoom any pane may use (the active style's limit). */
  maxZoom?: number;
};

export type SyncResult = {
  metersPerPixel: number;
  /** Set when the shared scale had to be clamped and the driver must be pulled back too. */
  driverZoom?: number;
  followers: { center: LngLat; zoom: number }[];
};

/** Pure driver → follower step (spec §6). */
export function computeSync({ prevDriverCenter, driverCenter, driverZoom, followerCenters, linked, maxZoom = MAX_ZOOM }: SyncInput): SyncResult {
  const driverLat = clampLat(driverCenter[1]);
  const { dx, dy } = displacementMeters(prevDriverCenter, [driverCenter[0], driverLat]);
  const centers = followerCenters.map((c) => (linked ? offsetByMeters(c, dx, dy) : c));

  const raw = metersPerPixel(driverZoom, driverLat);
  const mpp = fitScale(raw, [driverLat, ...centers.map((c) => c[1])], MIN_ZOOM, maxZoom);
  const clamped = Math.abs(mpp - raw) > raw * 1e-12;

  return {
    metersPerPixel: mpp,
    driverZoom: clamped ? zoomFor(mpp, driverLat) : undefined,
    followers: centers.map((center) => ({ center, zoom: zoomFor(mpp, center[1]) })),
  };
}

const centerOf = (map: MlMap): LngLat => {
  const c = map.getCenter();
  return [c.lng, clampLat(c.lat)];
};

/** Wires panes to the store: whichever pane the user moves drives the others. */
export class Sync {
  private isSyncing = false;
  private last: LngLat[];
  private maxZoom = MAX_ZOOM;

  constructor(
    private panes: Pane[],
    private store: Store,
  ) {
    this.last = panes.map((p) => centerOf(p.map));
    panes.forEach((pane, i) =>
      pane.map.on('move', () => {
        if (!this.isSyncing) this.drive(i);
      }),
    );
  }

  private drive(i: number): void {
    const driver = this.panes[i].map;
    const followers = this.panes.filter((_, j) => j !== i);
    const driverCenter = centerOf(driver);

    const result = computeSync({
      prevDriverCenter: this.last[i],
      driverCenter,
      driverZoom: driver.getZoom(),
      followerCenters: followers.map((p) => this.last[p.index]),
      linked: this.store.state.linked,
      maxZoom: this.maxZoom,
    });

    this.apply(() => {
      if (result.driverZoom !== undefined) driver.jumpTo({ zoom: result.driverZoom });
      followers.forEach((p, k) => p.map.jumpTo(result.followers[k]));
    });

    this.last[i] = driverCenter;
    followers.forEach((p, k) => (this.last[p.index] = result.followers[k].center));
    this.commit(result.metersPerPixel);
  }

  /**
   * Move specific panes (search result, swap) without propagating the pan to the others.
   * Keeps the shared scale, clamped if a new latitude can't show it.
   */
  reposition(moves: { index: number; center: LngLat }[]): void {
    for (const m of moves) this.last[m.index] = [m.center[0], clampLat(m.center[1])];
    const mpp = fitScale(this.store.state.metersPerPixel, this.last.map((c) => c[1]), MIN_ZOOM, this.maxZoom);
    this.apply(() => this.panes.forEach((p) => p.map.jumpTo({ center: this.last[p.index], zoom: zoomFor(mpp, this.last[p.index][1]) })));
    this.commit(mpp);
  }

  /**
   * Change the deepest zoom (per style). If the panes are past it, the shared scale is
   * pulled back so every pane stays at the same true scale. Returns true when it was.
   */
  setMaxZoom(maxZoom: number): boolean {
    const before = this.store.state.metersPerPixel;
    this.maxZoom = maxZoom;
    this.apply(() => this.panes.forEach((p) => p.map.setMaxZoom(maxZoom)));
    this.reposition([]);
    return this.store.state.metersPerPixel > before * (1 + 1e-9);
  }

  /** Re-read every pane after the maps settle (e.g. on first load). */
  get centers(): LngLat[] {
    return this.last.map((c) => [...c] as LngLat);
  }

  private apply(fn: () => void): void {
    this.isSyncing = true;
    try {
      fn();
    } finally {
      this.isSyncing = false;
    }
  }

  private commit(mpp: number): void {
    this.store.update((s) => ({
      metersPerPixel: mpp,
      panes: s.panes.map((p, j) => ({ ...p, center: this.last[j] })),
    }));
  }
}
