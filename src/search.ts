/** Nominatim client: Enter-only search, ≤1 request/second, in-memory cache. */
import type { LngLat, PlaceLabel } from './state';

const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const MIN_INTERVAL_MS = 1000;

export type SearchResult = {
  id: string;
  center: LngLat;
  label: PlaceLabel;
  /** e.g. "city", "suburb", "house" */
  kind: string;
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
    label: { name, detail: detail || undefined, anchor: center },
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

  async search(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
    const q = query.trim().replace(/\s+/g, ' ');
    if (!q) return [];
    const key = q.toLowerCase();
    const hit = this.cache.get(key);
    if (hit) return hit;

    // Reserve the next 1-second slot so bursts queue rather than hammer the server.
    const now = this.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + MIN_INTERVAL_MS;
    if (at > now) await this.sleep(at - now);
    signal?.throwIfAborted();

    const url = `${ENDPOINT}?q=${encodeURIComponent(q)}&format=jsonv2&limit=5&addressdetails=1`;
    const res = await this.fetchFn(url, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Search failed (${res.status})`);
    const items = (await res.json()) as NominatimItem[];
    const results = items.slice(0, 5).map(toResult).filter((r) => r.center.every(Number.isFinite));
    this.cache.set(key, results);
    return results;
  }
}
