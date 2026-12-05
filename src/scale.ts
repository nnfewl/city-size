/** Pure scale math. MapLibre uses 512 px tiles. */

export const EARTH_CIRCUMFERENCE = 40075016.686; // metres, WGS84 equator
export const EARTH_RADIUS = 6378137; // metres, WGS84 semi-major axis
export const TILE_SIZE = 512;
export const MAX_LAT = 85;

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

export const clampLat = (lat: number) => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));

/** Ground metres per screen pixel at zoom `z` and latitude `lat` (degrees). */
export function metersPerPixel(z: number, lat: number): number {
  return (EARTH_CIRCUMFERENCE * Math.cos(toRad(lat))) / (TILE_SIZE * 2 ** z);
}

/** Zoom level that gives `mpp` metres per pixel at latitude `lat` (degrees). */
export function zoomFor(mpp: number, lat: number): number {
  return Math.log2((EARTH_CIRCUMFERENCE * Math.cos(toRad(lat))) / (TILE_SIZE * mpp));
}

/**
 * zB − zA for pane B to match pane A's true scale.
 * Equal m/px means cos φA / 2^zA = cos φB / 2^zB, so zB = zA + log2(cos φB / cos φA).
 * Higher-latitude panes sit at a *lower* zoom (Mercator enlarges them).
 */
export function zoomOffset(latA: number, latB: number): number {
  return Math.log2(Math.cos(toRad(latB)) / Math.cos(toRad(latA)));
}

/** Wrap a longitude difference into [-180, 180). */
export function normaliseDeltaLng(dLng: number): number {
  return ((((dLng + 180) % 360) + 360) % 360) - 180;
}

/** Wrap a longitude into [-180, 180). */
export const wrapLng = normaliseDeltaLng;

/** Ground displacement (metres east, north) between two [lng, lat] points at `from`'s latitude. */
export function displacementMeters(
  from: [number, number],
  to: [number, number],
): { dx: number; dy: number } {
  const dLng = normaliseDeltaLng(to[0] - from[0]);
  const dLat = to[1] - from[1];
  return {
    dx: toRad(dLng) * EARTH_RADIUS * Math.cos(toRad(from[1])),
    dy: toRad(dLat) * EARTH_RADIUS,
  };
}

/**
 * Move a [lng, lat] point by (dx, dy) metres. The east-west conversion uses the point's own
 * (starting) latitude, the inverse of displacementMeters.
 */
export function offsetByMeters(
  point: [number, number],
  dx: number,
  dy: number,
): [number, number] {
  const cos = Math.cos(toRad(point[1]));
  const lng = wrapLng(point[0] + toDeg(dx / (EARTH_RADIUS * cos)));
  const lat = clampLat(point[1] + toDeg(dy / EARTH_RADIUS));
  return [lng, lat];
}

/** Largest 1/2/3/5 × 10^n not above `n` (same steps as MapLibre's scale bar). */
export function roundDistance(n: number): number {
  const pow10 = 10 ** Math.floor(Math.log10(n));
  const d = n / pow10;
  const step = d >= 10 ? 10 : d >= 5 ? 5 : d >= 3 ? 3 : d >= 2 ? 2 : 1;
  return step * pow10;
}

/** A ruler that fits in `maxPx`: a round ground distance and its pixel length. */
export function rulerFor(mpp: number, maxPx: number): { meters: number; px: number; label: string } {
  const meters = roundDistance(mpp * maxPx);
  return { meters, px: meters / mpp, label: formatKm(meters) };
}

/** Great-circle distance in metres between two [lng, lat] points (haversine, spherical). */
export function distanceMeters(a: [number, number], b: [number, number]): number {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(normaliseDeltaLng(b[0] - a[0]));
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Three ring distances (metres) from the 1-2-5 sequence: the outer is the largest that fits
 * within `maxPx` at this scale. At metro scale (~127 m/px, ~200 px) this gives 5/10/20 km.
 */
export function ringSteps(mpp: number, maxPx: number): number[] {
  const maxMeters = mpp * maxPx;
  const seq: number[] = [];
  for (let p = 10; p <= 1e7; p *= 10) seq.push(p, 2 * p, 5 * p);
  let i = seq.findLastIndex((m) => m <= maxMeters);
  if (i < 2) i = 2;
  return seq.slice(i - 2, i + 1);
}

export function formatKm(m: number): string {
  return m >= 1000 ? `${m / 1000} km` : `${m} m`;
}
