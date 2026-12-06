/** Base map styles. This is the only place style URLs live. All keyless. */
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

export type StyleId = 'streets' | 'light' | 'dark' | 'satellite' | 'terrain';

export type StyleMeta = {
  id: StyleId;
  label: string;
  /** Chrome theme that reads best over this base map. */
  theme: 'light' | 'dark';
  /** Deepest useful zoom, when the imagery runs out before the app's own limit. */
  maxZoom?: number;
};

export const STYLES: readonly StyleMeta[] = [
  { id: 'streets', label: 'Streets', theme: 'light' },
  { id: 'light', label: 'Light', theme: 'light' },
  { id: 'dark', label: 'Dark', theme: 'dark' },
  // Sentinel-2 is 10 m a pixel. Zoom 15 is 2.4-3.4 m a screen pixel at city latitudes:
  // past ~3x magnification the image is only blur, so stop there.
  { id: 'satellite', label: 'Satellite', theme: 'dark', maxZoom: 15 },
  { id: 'terrain', label: 'Terrain', theme: 'light' },
];

export const STYLE_IDS: readonly StyleId[] = STYLES.map((s) => s.id);
export const DEFAULT_STYLE: StyleId = 'streets';
export const isStyleId = (v: unknown): v is StyleId => (STYLE_IDS as readonly unknown[]).includes(v);
export const styleMeta = (id: StyleId): StyleMeta => STYLES.find((s) => s.id === id)!;

/* OpenFreeMap: free, as-is service; URLs live here only. */
const OPENFREEMAP = 'https://tiles.openfreemap.org/styles';
const VECTOR_STYLE_URL: Record<'streets' | 'light' | 'dark', string> = {
  streets: `${OPENFREEMAP}/liberty`,
  light: `${OPENFREEMAP}/positron`,
  dark: `${OPENFREEMAP}/dark`,
};

/* EOX Sentinel-2 cloudless. 2025 is the newest mosaic (2026 returns 404 as of 2026-12-05).
   2018+ mosaics are CC BY-NC-SA: fine for personal use. If this goes commercial,
   switch to the 2016 mosaic (CC BY) or paid imagery. */
export const SATELLITE_YEAR = 2025;
/** The mosaic's deepest tile level (256 px tiles, ~10 m); MapLibre overzooms past it. */
const MOSAIC_MAX_ZOOM = 14;
const SATELLITE_TILES = `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-${SATELLITE_YEAR}_3857/default/g/{z}/{y}/{x}.jpg`;
const SATELLITE_ATTRIBUTION =
  `<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless - https://s2maps.eu</a> ` +
  `by EOX IT Services GmbH (Contains modified Copernicus Sentinel data ${SATELLITE_YEAR})`;

/* AWS Terrain Tiles (Mapzen / Tilezen terrarium encoding). */
const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const TERRAIN_ATTRIBUTION =
  `Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">` +
  `Mapzen Terrain Tiles</a> (USGS, Copernicus EU-DEM, Geoscience Australia, Kartverket and others)`;

const styleCache = new Map<string, Promise<StyleSpecification>>();

function fetchStyle(url: string): Promise<StyleSpecification> {
  let p = styleCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Style ${url} failed: ${r.status}`);
      return r.json() as Promise<StyleSpecification>;
    });
    p.catch(() => styleCache.delete(url));
    styleCache.set(url, p);
  }
  return p;
}

/** Copy a style without camera keys, so switching never moves the map. */
function withoutCamera(style: StyleSpecification): StyleSpecification {
  const { center: _c, zoom: _z, bearing: _b, pitch: _p, roll: _r, ...rest } = style as StyleSpecification & { roll?: number };
  return structuredClone(rest);
}

/** Liberty's labels over Sentinel-2 imagery. */
function buildSatellite(liberty: StyleSpecification): StyleSpecification {
  const base = withoutCamera(liberty);
  const symbols = base.layers
    .filter((l): l is Extract<LayerSpecification, { type: 'symbol' }> => l.type === 'symbol')
    .map((l) => {
      // Light text with a dark halo reads better on imagery.
      if (!l.layout?.['text-field']) return l;
      return {
        ...l,
        paint: { ...l.paint, 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.75)', 'text-halo-width': 1.4 },
      };
    });
  const usedSources = new Set(symbols.map((l) => l.source));
  const sources = Object.fromEntries(Object.entries(base.sources).filter(([k]) => usedSources.has(k)));

  return {
    ...base,
    sources: {
      satellite: {
        type: 'raster',
        tiles: [SATELLITE_TILES],
        tileSize: 256,
        maxzoom: MOSAIC_MAX_ZOOM,
        attribution: SATELLITE_ATTRIBUTION,
      },
      ...sources,
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#0b1016' } },
      { id: 'satellite', type: 'raster', source: 'satellite' },
      ...symbols,
    ],
  };
}

/** Liberty with hillshade slid in below the roads and labels. */
function buildTerrain(liberty: StyleSpecification): StyleSpecification {
  const base = withoutCamera(liberty);
  const firstRoad = base.layers.findIndex(
    (l) => 'source-layer' in l && (l['source-layer'] === 'transportation' || l.type === 'symbol'),
  );
  const at = firstRoad === -1 ? base.layers.length : firstRoad;
  const hillshade: LayerSpecification = {
    id: 'hillshade',
    type: 'hillshade',
    source: 'terrain-dem',
    paint: {
      'hillshade-exaggeration': 0.45,
      'hillshade-shadow-color': 'rgba(40, 35, 30, 0.55)',
      'hillshade-highlight-color': 'rgba(255, 255, 255, 0.35)',
      'hillshade-accent-color': 'rgba(40, 35, 30, 0.25)',
    },
  };
  return {
    ...base,
    sources: {
      ...base.sources,
      'terrain-dem': {
        type: 'raster-dem',
        tiles: [TERRAIN_TILES],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 15,
        attribution: TERRAIN_ATTRIBUTION,
      },
    },
    layers: [...base.layers.slice(0, at), hillshade, ...base.layers.slice(at)],
  };
}

/** Resolve a style id to a full style document (fetched once, then cached). */
export async function resolveStyle(id: StyleId): Promise<StyleSpecification> {
  switch (id) {
    case 'satellite':
      return buildSatellite(await fetchStyle(VECTOR_STYLE_URL.streets));
    case 'terrain':
      return buildTerrain(await fetchStyle(VECTOR_STYLE_URL.streets));
    default:
      return withoutCamera(await fetchStyle(VECTOR_STYLE_URL[id]));
  }
}
