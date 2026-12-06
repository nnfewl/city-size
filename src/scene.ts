/**
 * Real Sentinel-2 scenes from Microsoft Planetary Computer (keyless, CORS-open).
 *
 * Instead of a year-blended JPEG mosaic, find the newest clear scene over a place and ask
 * the data API to cut a crop straight from the scene's own files: surface reflectance,
 * toned with a square-root curve, warped once with Lanczos into web Mercator.
 * Free satellite data stops at 10 m a pixel; crops are never requested finer than that.
 */
import { offsetByMeters } from './scale';
import type { LngLat } from './state';

const STAC_SEARCH = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const CROP_API = 'https://planetarycomputer.microsoft.com/api/data/v1/item/bbox';
const COLLECTION = 'sentinel-2-l2a';

/** Sentinel-2's finest band resolution, metres per pixel. */
export const NATIVE_M = 10;
/** Below this zoom the mosaic is already at or finer than what a pixel can show. */
export const SCENE_MIN_ZOOM = 11;
/** Longest side of a crop. Larger crops take the data API ~10 s to render. */
export const MAX_CROP_PX = 1600;
/** Extra ground around the viewport, so small pans don't need a new crop. */
export const CROP_MARGIN = 1.3;

/** Searches tried in order until one returns a scene: recent and very clear first. */
export const SEARCH_PASSES: readonly { days: number; maxCloud: number }[] = [
  { days: 120, maxCloud: 10 },
  { days: 365, maxCloud: 25 },
];

type Ring = [number, number][];
export type Footprint = { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] };

export type Scene = {
  id: string;
  /** ISO capture time (UTC). */
  datetime: string;
  /** e.g. "Sentinel-2B" */
  platform: string;
  /** Whole-scene cloud cover, percent. */
  cloud: number;
  /** Valid-data footprint, lon/lat. */
  footprint: Footprint;
};

export type Box = { west: number; south: number; east: number; north: number };

export type Crop = {
  box: Box;
  /** Output size in pixels. */
  width: number;
  height: number;
  /** Ground metres per crop pixel (≥ NATIVE_M). */
  metersPerPixel: number;
};

export function searchUrl(center: LngLat, now: Date, days: number, maxCloud: number): string {
  const from = new Date(now.getTime() - days * 86_400_000);
  const params = new URLSearchParams({
    collections: COLLECTION,
    intersects: JSON.stringify({ type: 'Point', coordinates: center }),
    datetime: `${from.toISOString()}/${now.toISOString()}`,
    sortby: '-datetime',
    limit: '25',
    'filter-lang': 'cql2-text',
    filter: `eo:cloud_cover<${maxCloud}`,
  });
  return `${STAC_SEARCH}?${params}`;
}

type StacFeature = {
  id: string;
  geometry: Footprint;
  properties: { datetime: string; platform?: string; 'eo:cloud_cover'?: number };
};

/** Parse a STAC search response, newest first. */
export function parseScenes(json: { features?: StacFeature[] }): Scene[] {
  return (json.features ?? [])
    .filter((f) => f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'))
    .map((f) => ({
      id: f.id,
      datetime: f.properties.datetime,
      platform: platformName(f.properties.platform, f.id),
      cloud: f.properties['eo:cloud_cover'] ?? 0,
      footprint: f.geometry,
    }))
    .sort((a, b) => b.datetime.localeCompare(a.datetime));
}

function platformName(platform: string | undefined, id: string): string {
  const unit = (platform?.match(/sentinel-2([a-d])/i)?.[1] ?? id.match(/^S2([A-D])/)?.[1])?.toUpperCase();
  return unit ? `Sentinel-2${unit}` : 'Sentinel-2';
}

function inRing([x, y]: LngLat, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Point in a footprint (outer ring minus holes, any polygon of a multipolygon). */
export function contains(footprint: Footprint, p: LngLat): boolean {
  const polys = footprint.type === 'Polygon' ? [footprint.coordinates] : footprint.coordinates;
  return polys.some(([outer, ...holes]) => inRing(p, outer) && !holes.some((h) => inRing(p, h)));
}

const corners = (b: Box): LngLat[] => [
  [b.west, b.north],
  [b.east, b.north],
  [b.east, b.south],
  [b.west, b.south],
];

/** True when every corner of the box has scene data (footprints are convex enough for this). */
export const covers = (footprint: Footprint, box: Box): boolean => corners(box).every((c) => contains(footprint, c));

export type Candidate = { scene: Scene; partial: boolean };

/**
 * Scenes worth showing for a crop, best first: those covering the whole crop (newest first),
 * then those that only have the centre (their crop has a no-data edge, fetched with transparency).
 */
export function candidates(scenes: Scene[], box: Box): Candidate[] {
  const centre: LngLat = [(box.west + box.east) / 2, (box.south + box.north) / 2];
  const full = scenes.filter((s) => covers(s.footprint, box));
  const part = scenes.filter((s) => !full.includes(s) && contains(s.footprint, centre));
  return [...full.map((scene) => ({ scene, partial: false })), ...part.map((scene) => ({ scene, partial: true }))];
}

/** The best candidate, ignoring local cloud. */
export const pickScene = (scenes: Scene[], box: Box): Candidate | null => candidates(scenes, box)[0] ?? null;

/*
 * Local cloud. Whole-scene cloud cover is over ~110 km; a 5% scene can still have its clouds
 * right over the city. The scene classification layer (SCL) says, per 20 m pixel, what is cloud.
 */
/** SCL classes that hide the ground: cloud shadow, cloud medium/high probability, thin cirrus. */
export const SCL_HIDDEN = new Set([3, 8, 9, 10]);
/** Local cloud at or below this is clear enough to take the newest such scene. */
export const CLEAR_ENOUGH = 0.02;
/** At most this many scenes are checked per crop (each check is one ~1 KB request). */
export const MAX_CLOUD_CHECKS = 5;
export const MASK_PX = 48;

/** Small SCL crop over the box; pixel values are the class numbers (0 = no data). */
export function maskUrl(scene: Scene, box: Box): string {
  const params = new URLSearchParams({ collection: COLLECTION, item: scene.id, assets: 'SCL', nodata: '0' });
  const bbox = [box.west, box.south, box.east, box.north].map((n) => n.toFixed(5)).join(',');
  return `${CROP_API}/${bbox}/${MASK_PX}x${MASK_PX}.png?${params}`;
}

/** Share of valid pixels hidden by cloud or its shadow (1 when nothing is valid). */
export function cloudFraction(classes: ArrayLike<number>): number {
  let valid = 0;
  let hidden = 0;
  for (let i = 0; i < classes.length; i++) {
    const c = classes[i];
    if (c === 0) continue;
    valid++;
    if (SCL_HIDDEN.has(c)) hidden++;
  }
  return valid ? hidden / valid : 1;
}

/** Reads an SCL crop's class values (one per pixel). */
export type ReadClasses = (url: string) => Promise<ArrayLike<number>>;

/**
 * Newest candidate whose crop is clear enough locally; failing that, the clearest checked.
 * A failed check skips that scene rather than failing the pick.
 */
export async function clearestScene(
  scenes: Scene[],
  box: Box,
  readClasses: ReadClasses,
): Promise<(Candidate & { cloud: number }) | null> {
  let best: (Candidate & { cloud: number }) | null = null;
  for (const c of candidates(scenes, box).slice(0, MAX_CLOUD_CHECKS)) {
    let cloud: number;
    try {
      cloud = cloudFraction(await readClasses(maskUrl(c.scene, box)));
    } catch {
      continue;
    }
    if (cloud <= CLEAR_ENOUGH) return { ...c, cloud };
    if (!best || cloud < best.cloud) best = { ...c, cloud };
  }
  if (best) return best;
  // Every check failed (network): show the best candidate unchecked.
  const fallback = pickScene(scenes, box);
  return fallback && { ...fallback, cloud: Number.NaN };
}

/**
 * Crop for a viewport: its ground extent plus a margin, at the screen's own pixel size
 * (device pixels) but never finer than the data and never larger than MAX_CROP_PX.
 */
export function cropFor(center: LngLat, mpp: number, widthPx: number, heightPx: number, dpr = 1): Crop {
  const groundW = widthPx * mpp * CROP_MARGIN;
  const groundH = heightPx * mpp * CROP_MARGIN;
  let pixel = Math.max(NATIVE_M, mpp / dpr);
  pixel = Math.max(pixel, Math.max(groundW, groundH) / MAX_CROP_PX);
  const [west, north] = offsetByMeters(center, -groundW / 2, groundH / 2);
  const [east, south] = offsetByMeters(center, groundW / 2, -groundH / 2);
  return {
    box: { west, south, east, north },
    width: Math.max(1, Math.round(groundW / pixel)),
    height: Math.max(1, Math.round(groundH / pixel)),
    metersPerPixel: pixel,
  };
}

/** True when `outer` fully contains `inner`. */
export const boxContains = (outer: Box, inner: Box): boolean =>
  inner.west >= outer.west && inner.east <= outer.east && inner.south >= outer.south && inner.north <= outer.north;

/**
 * Tone: square root of surface reflectance (0…1 → 0…255), the curve that keeps cities and
 * water readable without blowing out roofs. Processing baseline 04.00+ (every scene since
 * Jan 2022) stores reflectance with a +1000 offset, removed here.
 */
const band = (b: string) => `sqrt(where(${b}>1000,${b}-1000,0))`;
export const TONE_EXPRESSION = `${band('B04')};${band('B03')};${band('B02')}`;
/** sqrt(10000 × reflectance): 100 is reflectance 1.0; 88 lifts mid-tones slightly. */
export const TONE_RESCALE = '0,88';

/** Crop URL. WebP is ~15× smaller than PNG but has no alpha, so partial crops use PNG. */
export function cropUrl(scene: Scene, crop: Crop, partial: boolean): string {
  const { west, south, east, north } = crop.box;
  const fmt = partial ? 'png' : 'webp';
  const params = new URLSearchParams({
    collection: COLLECTION,
    item: scene.id,
    asset_as_band: 'true',
    expression: TONE_EXPRESSION,
    rescale: TONE_RESCALE,
    dst_crs: 'epsg:3857',
    reproject: 'lanczos',
    resampling: 'lanczos',
  });
  for (const b of ['B04', 'B03', 'B02']) params.append('assets', b);
  const bbox = [west, south, east, north].map((n) => n.toFixed(6)).join(',');
  return `${CROP_API}/${bbox}/${crop.width}x${crop.height}.${fmt}?${params}`;
}

/** "Sentinel-2B · 20 Sep 2026" */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function sceneLabel(scene: Scene): string {
  const d = new Date(scene.datetime);
  return `${scene.platform} · ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** Cached scene searches, keyed by a 0.1° cell (a Sentinel-2 tile is ~110 km wide). */
export class SceneClient {
  private cache = new Map<string, Promise<Scene[]>>();

  constructor(
    private fetchFn: FetchFn = (u, i) => fetch(u, i),
    private now: () => Date = () => new Date(),
  ) {}

  scenesNear(center: LngLat): Promise<Scene[]> {
    const cell: LngLat = [Math.round(center[0] * 10) / 10, Math.round(center[1] * 10) / 10];
    const key = cell.join(',');
    let p = this.cache.get(key);
    if (!p) {
      p = this.search(cell);
      p.catch(() => this.cache.delete(key));
      this.cache.set(key, p);
    }
    return p;
  }

  private async search(center: LngLat): Promise<Scene[]> {
    const now = this.now();
    for (const { days, maxCloud } of SEARCH_PASSES) {
      const r = await this.fetchFn(searchUrl(center, now, days, maxCloud));
      if (!r.ok) throw new Error(`Scene search failed: ${r.status}`);
      const scenes = parseScenes(await r.json());
      if (scenes.length) return scenes;
    }
    return [];
  }
}
