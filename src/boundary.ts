/**
 * Place outlines (OpenStreetMap boundaries via Nominatim) and the maths to compare them:
 * area, the main landmass, and moving a shape to another place at true ground size.
 */
import { EARTH_RADIUS, normaliseDeltaLng } from './scale';
import type { LngLat } from './state';

/** polygons → rings (outer first, then holes) → points */
export type Outline = LngLat[][][];

export type Bounds = { west: number; south: number; east: number; north: number };

type Geometry = { type: string; coordinates: unknown };

const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Make each ring continuous across the antimeridian (lng may leave [-180, 180]). */
function unwrapRing(ring: LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const [lng, lat] of ring) {
    const prev = out[out.length - 1];
    out.push(prev ? [prev[0] + normaliseDeltaLng(lng - prev[0]), lat] : [lng, lat]);
  }
  return out;
}

/** Polygon / MultiPolygon GeoJSON → Outline. Anything else (points, lines) → null. */
export function fromGeoJson(g: Geometry | null | undefined): Outline | null {
  if (!g) return null;
  const polys =
    g.type === 'Polygon' ? [g.coordinates as LngLat[][]] : g.type === 'MultiPolygon' ? (g.coordinates as LngLat[][][]) : null;
  if (!polys) return null;
  const outline = polys.map((p) => p.filter((r) => r.length >= 4).map(unwrapRing)).filter((p) => p.length > 0);
  return outline.length ? outline : null;
}

/** Area of a ring on the sphere, m² (Chamberlain & Duquette, as in turf): ~0.2% above the ellipsoid near the equator. */
export function ringArea(ring: LngLat[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += toRad(x2 - x1) * (2 + Math.sin(toRad(y1)) + Math.sin(toRad(y2)));
  }
  return Math.abs((sum * EARTH_RADIUS * EARTH_RADIUS) / 2);
}

const polygonArea = ([outer, ...holes]: LngLat[][]) => ringArea(outer) - holes.reduce((s, h) => s + ringArea(h), 0);

/**
 * Area enclosed by the outline, m². For countries OSM includes territorial waters,
 * so prefer an official figure (Wikidata) when there is one.
 */
export const outlineArea = (o: Outline): number => o.reduce((s, p) => s + polygonArea(p), 0);

/** The largest polygon: the mainland, without far-flung islands that would wreck a fit. */
export const mainPolygon = (o: Outline): LngLat[][] =>
  o.reduce((best, p) => (polygonArea(p) > polygonArea(best) ? p : best), o[0]);

export function boundsOf(rings: LngLat[][]): Bounds {
  const b = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const ring of rings)
    for (const [x, y] of ring) {
      b.west = Math.min(b.west, x);
      b.east = Math.max(b.east, x);
      b.south = Math.min(b.south, y);
      b.north = Math.max(b.north, y);
    }
  return b;
}

/** Where to centre a place: the middle of its mainland's bounds. */
export function focusOf(o: Outline): LngLat {
  const b = boundsOf(mainPolygon(o));
  return [(b.west + b.east) / 2, (b.south + b.north) / 2];
}

/** Ground size of the mainland, metres (east-west at its middle latitude, north-south). */
export function groundSize(o: Outline): { width: number; height: number } {
  const b = boundsOf(mainPolygon(o));
  const midLat = toRad((b.south + b.north) / 2);
  return {
    width: toRad(b.east - b.west) * EARTH_RADIUS * Math.cos(midLat),
    height: toRad(b.north - b.south) * EARTH_RADIUS,
  };
}

/**
 * Move a shape so that `from` lands on `to`, keeping every point's ground offset
 * (metres east and north) the same. This is what "the same shape at true size, over there" means:
 * Mercator would stretch it, but each pane is drawn at its own true scale.
 */
export function translateOutline(o: Outline, from: LngLat, to: LngLat): Outline {
  return o.map((poly) =>
    poly.map((ring) =>
      ring.map(([lng, lat]) => {
        const east = toRad(lng - from[0]) * EARTH_RADIUS * Math.cos(toRad(lat));
        const north = toRad(lat - from[1]) * EARTH_RADIUS;
        const newLat = Math.max(-89.9, Math.min(89.9, to[1] + toDeg(north / EARTH_RADIUS)));
        return [to[0] + toDeg(east / (EARTH_RADIUS * Math.cos(toRad(newLat)))), newLat] as LngLat;
      }),
    ),
  );
}

/** Web Mercator northing, metres (before scale correction). */
const mercY = (lat: number) => EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + toRad(Math.max(-85, Math.min(85, lat))) / 2));

/**
 * Box, centred on `anchor`, that holds the whole mainland on screen, in metres at the anchor's
 * scale (divide by m/px for pixels). Measured in Mercator, as the pane draws it: far from the
 * anchor's latitude a shape is drawn bigger than its ground size (Greenland's north end ~3×).
 */
export function extentAround(o: Outline, anchor: LngLat): { width: number; height: number } {
  const k = Math.cos(toRad(anchor[1]));
  const y0 = mercY(anchor[1]);
  let east = 0;
  let north = 0;
  for (const ring of mainPolygon(o))
    for (const [lng, lat] of ring) {
      east = Math.max(east, Math.abs(toRad(lng - anchor[0]) * EARTH_RADIUS * k));
      north = Math.max(north, Math.abs(mercY(lat) - y0) * k);
    }
  return { width: 2 * east, height: 2 * north };
}

/** The shared scale (m/px) that fits every size in a pane of `px` × `py` pixels, with padding. */
export function fitScale(sizes: { width: number; height: number }[], px: number, py: number, padding = 0.78): number {
  return Math.max(...sizes.map((s) => Math.max(s.width / (px * padding), s.height / (py * padding))));
}

/** "12,145 km²", "87.5 km²", "0.42 km²" */
export function formatArea(m2: number): string {
  const km2 = m2 / 1e6;
  if (km2 >= 1000) return `${Math.round(km2).toLocaleString('en-US')} km²`;
  if (km2 >= 10) return `${km2.toFixed(0)} km²`;
  if (km2 >= 1) return `${km2.toFixed(1)} km²`;
  return `${km2.toFixed(2)} km²`;
}

/** "4.2×", "12×", "1.03×" */
export function formatRatio(r: number): string {
  if (r >= 10) return `${Math.round(r).toLocaleString('en-US')}×`;
  if (r >= 1.1) return `${r.toFixed(1)}×`;
  return `${r.toFixed(2)}×`;
}

/* -------- Official areas (Wikidata P2046) -------- */

const AREA_UNITS: Record<string, number> = {
  Q712226: 1e6, // square kilometre
  Q25343: 1, // square metre
  Q35852: 1e4, // hectare
  Q232291: 2_589_988.110336, // square mile
  Q81292: 4_046.8564224, // acre
};

type Claim = {
  rank?: string;
  mainsnak?: { datavalue?: { value?: { amount?: string; unit?: string } } };
  qualifiers?: Record<string, unknown>;
};

/**
 * Pick an area from Wikidata P2046 claims, in m²: the preferred claim, else the first normal
 * one that isn't about only part of the place (P518 "applies to part", e.g. land or water).
 */
export function areaFromClaims(claims: Claim[] | undefined): number | null {
  if (!claims?.length) return null;
  const usable = claims.filter((c) => c.rank !== 'deprecated');
  const whole = usable.filter((c) => !c.qualifiers?.P518);
  const pick = usable.find((c) => c.rank === 'preferred') ?? whole[0] ?? usable[0];
  const v = pick?.mainsnak?.datavalue?.value;
  const unit = v?.unit?.split('/').pop() ?? '';
  const amount = Number(v?.amount);
  if (!(unit in AREA_UNITS) || !Number.isFinite(amount) || amount <= 0) return null;
  return amount * AREA_UNITS[unit];
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** Official areas by Wikidata id, cached. Failures resolve to null (the outline's own area is the fallback). */
export class WikidataAreas {
  private cache = new Map<string, Promise<number | null>>();

  constructor(private fetchFn: FetchFn = (u, i) => fetch(u, i)) {}

  area(qid: string): Promise<number | null> {
    if (!/^Q\d+$/.test(qid)) return Promise.resolve(null);
    let p = this.cache.get(qid);
    if (!p) {
      const url = `https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${qid}&property=P2046&format=json&origin=*`;
      p = this.fetchFn(url)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: { claims?: { P2046?: Claim[] } }) => areaFromClaims(j.claims?.P2046))
        .catch(() => {
          this.cache.delete(qid);
          return null;
        });
      this.cache.set(qid, p);
    }
    return p;
  }
}
