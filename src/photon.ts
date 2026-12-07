/**
 * Search-as-you-type. Photon (komoot) is an OpenStreetMap geocoder built for type-ahead:
 * prefix and typo tolerant, keyless, CORS-enabled. Nominatim's policy forbids autocomplete on
 * its public server, so it stays for Enter-only fallback and for outline lookups by OSM id.
 */
import type { NominatimClient, SearchResult } from './search';
import type { LngLat } from './state';

const ENDPOINT = 'https://photon.komoot.io/api/';
/** Ask for more than we show, then re-rank. */
const FETCH_LIMIT = 12;
export const SHOW_LIMIT = 6;

type PhotonProps = {
  osm_type?: 'N' | 'W' | 'R';
  osm_id?: number;
  osm_key?: string;
  osm_value?: string;
  /** Photon's layer: house, street, locality, district, city, county, state, country, other. */
  type?: string;
  name?: string;
  housenumber?: string;
  street?: string;
  city?: string;
  district?: string;
  county?: string;
  state?: string;
  country?: string;
};

type PhotonFeature = { geometry?: { type: string; coordinates?: number[] }; properties?: PhotonProps };

/** Lower-case and strip accents: "München" matches "munchen". */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');

export function toPhotonResult(f: PhotonFeature): SearchResult | null {
  const p = f.properties ?? {};
  const [lng, lat] = f.geometry?.coordinates ?? [];
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || p.osm_id == null) return null;
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = p.name?.trim() || street || p.city || 'Unnamed place';
  const area = p.type === 'house' || p.type === 'street' ? [p.city ?? p.district, p.country] : [p.state ?? p.county, p.country];
  const detail = [...new Set(area.filter((v): v is string => !!v && v !== name))].join(', ');
  const center: LngLat = [lng, lat];
  // Only relations and ways can have an area outline; nodes are points.
  const osm = p.osm_type === 'R' || p.osm_type === 'W' ? `${p.osm_type}${p.osm_id}` : undefined;
  // "administrative" could be anything from a country to a parish: use Photon's layer for those.
  const kind = p.osm_key === 'place' ? p.osm_value : p.type;
  return {
    id: `${p.osm_type ?? 'X'}${p.osm_id}`,
    center,
    label: { name, detail: detail || undefined, anchor: center, osm },
    kind: (kind ?? 'place').replace(/_/g, ' '),
  };
}

/** How much a kind of place matters for comparing sizes. */
const KIND_WEIGHT: Record<string, number> = {
  country: 9,
  state: 8,
  city: 8,
  administrative: 7,
  town: 6,
  county: 5,
  region: 5,
  province: 5,
  municipality: 5,
  borough: 4,
  suburb: 4,
  district: 4,
  quarter: 3,
  village: 3,
  island: 3,
  neighbourhood: 2,
  hamlet: 1,
  locality: 1,
};

/** > 0 for places (index results say "country" or "1.5M people"), 0 for streets, buildings and the rest. */
export function placeWeight(kind: string): number {
  if (kind === 'country') return 9;
  if (kind === 'city proper' || kind === 'administrative city') return 6;
  const people = kind.match(/^([\d.]+)([KMB]?) people$/);
  // Index places (200k+ people): 6 for 200k, 7 for ~2M, up to 8.
  if (people) return Math.min(8, 1 + Math.log10(Number(people[1]) * { '': 1, K: 1e3, M: 1e6, B: 1e9 }[people[2]]!));
  return KIND_WEIGHT[kind] ?? 0;
}

/** Districts, villages and the like: these only lead when their name is exactly what was typed. */
export const SMALL_PLACE = 4;

/** 3: the name is the query; 2: it starts with it; 1: one of its words does; 0: neither (a typo match). */
export function matchScore(name: string, query: string): number {
  return foldedScore(fold(name), fold(query));
}

/** matchScore for strings already folded (the in-memory index matches thousands per keystroke). */
export function foldedScore(n: string, q: string): number {
  if (!q) return 0;
  if (n === q) return 3;
  if (n.startsWith(q)) return 2;
  const at = n.indexOf(q);
  // A later word starting with the query: preceded by a separator.
  for (let i = at; i > 0; i = n.indexOf(q, i + 1)) if (WORD_BREAK.test(n[i - 1])) return 1;
  return 0;
}

export const WORD_BREAK = /[\s\-,/'’()]/;

/** Re-rank: places before streets and buildings, then closer name matches, then bigger kinds of place. */
export function rank(results: SearchResult[], query: string): SearchResult[] {
  const seen = new Set<string>();
  return results
    .filter((r) => !seen.has(r.id) && !!seen.add(r.id))
    .map((r, i) => ({ r, i, m: matchScore(r.label.name, query), w: placeWeight(r.kind) }))
    // Places first, then closer name matches, then bigger kinds of place.
    .sort((a, b) => Math.sign(b.w) - Math.sign(a.w) || b.m - a.m || b.w - a.w || a.i - b.i)
    .map((x) => x.r);
}

/** Results for a longer query, from those of a shorter one, while the real request runs. */
export function refine(results: SearchResult[], query: string): SearchResult[] {
  return rank(
    results.filter((r) => matchScore(r.label.name, query) > 0),
    query,
  );
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type SearchOptions = {
  signal?: AbortSignal;
  /** Bias towards this point (the pane's centre), without excluding the rest of the world. */
  near?: LngLat;
  /** Enter was pressed: if type-ahead fails, fall back to Nominatim. */
  final?: boolean;
};

export class PlaceSearch {
  private cache = new Map<string, SearchResult[]>();

  constructor(
    private fallback: Pick<NominatimClient, 'search'>,
    private fetchFn: Fetch = (u, i) => fetch(u, i),
    private lang: string = pickLang(navigator.language),
  ) {}

  /** Cached results for a query, if any (no request). */
  cached(query: string, near?: LngLat): SearchResult[] | undefined {
    return this.cache.get(this.key(query, near));
  }

  async search(query: string, opts: SearchOptions = {}): Promise<SearchResult[]> {
    const q = query.trim().replace(/\s+/g, ' ');
    if (!q) return [];
    const key = this.key(q, opts.near);
    const hit = this.cache.get(key);
    if (hit) return hit;
    try {
      const params = new URLSearchParams({ q, limit: String(FETCH_LIMIT), lang: this.lang });
      if (opts.near) {
        params.set('lat', opts.near[1].toFixed(2));
        params.set('lon', opts.near[0].toFixed(2));
        // Gentle: a famous place far away still beats a hamlet next door.
        params.set('location_bias_scale', '0.3');
        params.set('zoom', '8');
      }
      const res = await this.fetchFn(`${ENDPOINT}?${params}`, { signal: opts.signal });
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data = (await res.json()) as { features?: PhotonFeature[] };
      const results = rank(
        (data.features ?? []).map(toPhotonResult).filter((r): r is SearchResult => !!r),
        q,
      ).slice(0, SHOW_LIMIT);
      this.cache.set(key, results);
      return results;
    } catch (err) {
      opts.signal?.throwIfAborted();
      if (!opts.final) throw err;
      return this.fallback.search(q, opts.signal);
    }
  }

  /** Round the bias point so nearby pans reuse the cache. */
  private key(q: string, near?: LngLat): string {
    return `${fold(q)}@${near ? near.map((v) => v.toFixed(0)).join(',') : ''}`;
  }
}

/** Photon's labels come in English, German or French (else local names). */
export function pickLang(locale: string | undefined): string {
  const base = (locale ?? 'en').slice(0, 2).toLowerCase();
  return ['en', 'de', 'fr'].includes(base) ? base : 'en';
}
