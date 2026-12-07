/** Nominatim client: Enter-only search and boundary lookups, ≤1 request/second, in-memory cache. */
import { fromGeoJson, type Outline } from './boundary';
import type { LngLat, PlaceLabel } from './state';

const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const LOOKUP = 'https://nominatim.openstreetmap.org/lookup';
/** Outline simplification, degrees (~100 m): Japan with all its islands stays under 90 KB. */
const POLYGON_THRESHOLD = 0.001;
/** The sharp outline fetched next for a city or region (~10 m). */
const FINE_THRESHOLD = 0.0001;
const MIN_INTERVAL_MS = 1000;

export type SearchResult = {
  id: string;
  center: LngLat;
  label: PlaceLabel;
  /** e.g. "city", "suburb", "house" */
  kind: string;
  /** How well it matched the query, when the source knows better than the name alone (index aliases). */
  score?: number;
};

type NominatimItem = {
  place_id: number;
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  addresstype?: string;
  type?: string;
  address?: Record<string, string>;
  osm_type?: string;
  osm_id?: number;
  extratags?: Record<string, string>;
  geojson?: { type: string; coordinates: unknown };
};

/** "R5750005" for relations, "W123" for ways (which can be areas); nodes have no outline. */
export function osmKey(item: Pick<NominatimItem, 'osm_type' | 'osm_id'>): string | undefined {
  const t = item.osm_type === 'relation' ? 'R' : item.osm_type === 'way' ? 'W' : undefined;
  return t && item.osm_id ? `${t}${item.osm_id}` : undefined;
}

export type Boundary = {
  osm: string;
  center: LngLat;
  label: PlaceLabel;
  outline: Outline;
};

export function toResult(item: NominatimItem): SearchResult {
  const parts = item.display_name.split(',').map((s) => s.trim()).filter(Boolean);
  const name = item.name?.trim() || parts[0] || 'Unnamed place';
  const a = item.address ?? {};
  const region = a.state ?? a.region ?? a.province ?? a.county;
  const detailParts = [region, a.country].filter((v): v is string => !!v && v !== name);
  const detail = detailParts.length ? detailParts.join(', ') : parts.filter((p) => p !== name).slice(-2).join(', ');
  const center: LngLat = [Number(item.lon), Number(item.lat)];
  return {
    id: String(item.place_id),
    center,
    label: { name, detail: detail || undefined, anchor: center, osm: osmKey(item) },
    kind: (item.addresstype ?? item.type ?? 'place').replace(/_/g, ' '),
  };
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class NominatimClient {
  private cache = new Map<string, SearchResult[]>();
  private nextSlot = 0;

  constructor(
    private fetchFn: Fetch = (u, i) => fetch(u, i),
    private now: () => number = () => Date.now(),
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  private boundaries = new Map<string, Boundary | null>();
  private fine = new Map<string, Outline | null>();

  /** Wait for the next 1-second slot, so bursts queue rather than hammer the server. */
  private async slot(signal?: AbortSignal): Promise<void> {
    const now = this.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + MIN_INTERVAL_MS;
    if (at > now) await this.sleep(at - now);
    signal?.throwIfAborted();
  }

  async search(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
    const q = query.trim().replace(/\s+/g, ' ');
    if (!q) return [];
    const key = q.toLowerCase();
    const hit = this.cache.get(key);
    if (hit) return hit;

    await this.slot(signal);
    const url = `${ENDPOINT}?q=${encodeURIComponent(q)}&format=jsonv2&limit=5&addressdetails=1`;
    const res = await this.fetchFn(url, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Search failed (${res.status})`);
    const items = (await res.json()) as NominatimItem[];
    const results = items.slice(0, 5).map(toResult).filter((r) => r.center.every(Number.isFinite));
    this.cache.set(key, results);
    return results;
  }

  /**
   * Outlines for OSM objects ("R5750005", "W123"), in one request. Places without an area
   * outline (or unknown ids) come back null; results are cached, including the nulls.
   */
  async lookup(ids: string[], signal?: AbortSignal): Promise<Map<string, Boundary | null>> {
    const wanted = [...new Set(ids.filter((id) => /^[RW]\d{1,12}$/.test(id)))];
    const missing = wanted.filter((id) => !this.boundaries.has(id));
    if (missing.length) {
      await this.slot(signal);
      const url = `${LOOKUP}?osm_ids=${missing.join(',')}&format=jsonv2&addressdetails=1&polygon_geojson=1&polygon_threshold=${POLYGON_THRESHOLD}`;
      const res = await this.fetchFn(url, { signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`Lookup failed (${res.status})`);
      const found = new Map<string, Boundary>();
      for (const item of (await res.json()) as NominatimItem[]) {
        const osm = osmKey(item);
        const outline = fromGeoJson(item.geojson);
        if (!osm || !outline) continue;
        const { center, label } = toResult(item);
        found.set(osm, { osm, center, label, outline });
      }
      for (const id of missing) this.boundaries.set(id, found.get(id) ?? null);
    }
    return new Map(wanted.map((id) => [id, this.boundaries.get(id) ?? null]));
  }

  /** One place's outline at ~10 m (cached). Meant for cities and regions: a country's would run to megabytes. */
  async lookupFine(id: string, signal?: AbortSignal): Promise<Outline | null> {
    if (!/^[RW]\d{1,12}$/.test(id)) return null;
    if (this.fine.has(id)) return this.fine.get(id)!;
    await this.slot(signal);
    const url = `${LOOKUP}?osm_ids=${id}&format=jsonv2&polygon_geojson=1&polygon_threshold=${FINE_THRESHOLD}`;
    const res = await this.fetchFn(url, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Lookup failed (${res.status})`);
    const item = ((await res.json()) as NominatimItem[]).find((x) => osmKey(x) === id);
    const outline = item ? fromGeoJson(item.geojson) : null;
    this.fine.set(id, outline);
    return outline;
  }
}
