/**
 * Instant search over a pre-built index of the places people compare: countries and every place
 * of 200,000+ people that has an OpenStreetMap boundary (Wikidata, CC0; built by
 * scripts/build-places.py). Loaded once, then each keystroke is matched in memory, with no network.
 */
import { fold, foldedScore, WORD_BREAK } from './photon';
import type { SearchResult } from './search';
import type { LngLat } from './state';

export type IndexedPlace = {
  name: string;
  aliases: string[];
  /** Folded name and aliases, for matching. */
  keys: string[];
  osm: string;
  center: LngLat;
  country?: string;
  population: number;
  /**
   * metro: the whole city people mean (Greater Paris); core: the city proper inside one (Paris,
   * 105 km²); admin: an administrative "city" far bigger than the city (Chongqing, 82,000 km²).
   */
  role: 'country' | 'metro' | 'core' | 'admin' | 'place';
};

/**
 * One place per line, tab-separated:
 * name, aliases (";"), OSM id (R…), lng, lat, country index, population in thousands, and a role:
 * "c" country, "m" whole city, "p" the city proper inside one, "a" an administrative city around one
 * (China's prefecture-level cities and municipalities, rural counties included).
 * The first line lists the country names, also tab-separated.
 */
export function parseIndex(text: string): IndexedPlace[] {
  const [head, ...lines] = text.split('\n');
  const countries = head.split('\t');
  const out: IndexedPlace[] = [];
  for (const line of lines) {
    const [name, aliasField, osm, lng, lat, c, pop, flag] = line.split('\t');
    if (!name || !/^[RWUM]\d+$/.test(osm ?? '')) continue;
    const aliases = aliasField ? aliasField.split(';') : [];
    out.push({
      name,
      aliases,
      keys: [name, ...aliases].map(fold),
      osm,
      center: [Number(lng), Number(lat)],
      country: c ? countries[Number(c)] : undefined,
      population: (Number(pop) || 0) * 1000,
      role: ({ c: 'country', m: 'metro', p: 'core', a: 'admin' } as const)[flag as 'c'] ?? 'place',
    });
  }
  return out;
}

/** Damerau-Levenshtein distance between a and b is at most 1. */
export function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return true;
  return (
    a.slice(i + 1) === b.slice(i + 1) || // one letter different
    a.slice(i + 1) === b.slice(i) || // one letter extra in a
    a.slice(i) === b.slice(i + 1) || // one letter missing from a
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)) // two letters swapped
  );
}

/** The query is one typo away from how `word` starts ("lodnon" → london, "bangok" → bangkok). */
export function nearPrefix(q: string, word: string): boolean {
  if (q.length < 4) return false;
  return [q.length - 1, q.length, q.length + 1].some((n) => n <= word.length && withinOneEdit(q, word.slice(0, n)));
}

const KIND: Partial<Record<IndexedPlace['role'], string>> = { country: 'country', core: 'city proper', admin: 'administrative city' };

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export function toIndexResult(p: IndexedPlace, score?: number): SearchResult {
  return {
    id: p.osm,
    center: p.center,
    label: { name: p.name, detail: p.role === 'country' ? undefined : p.country, anchor: p.center, osm: p.osm },
    kind: KIND[p.role] ?? `${compact.format(p.population)} people`,
    score,
  };
}

export class PlaceIndex {
  constructor(private places: IndexedPlace[]) {}

  get size(): number {
    return this.places.length;
  }

  search(query: string, limit = 6): SearchResult[] {
    const q = fold(query);
    if (!q) return [];
    const hits: { p: IndexedPlace; score: number }[] = [];
    for (const p of this.places) {
      let score = 0;
      for (let k = 0; k < p.keys.length; k++) {
        const t = foldedScore(p.keys[k], q);
        if (!t) continue;
        // The name counts a little more than an alias; but a whole city, found by its city's
        // name ("paris" → Greater Paris), counts more than the city proper it contains.
        const s = t * 2 + (p.role === 'metro' ? 1 : k > 0 ? -1 : 0);
        if (s > score) score = s;
      }
      if (score > 0) hits.push({ p, score });
    }
    // A typo ("lodnon", "bangok"): only if nothing matched as typed.
    if (!hits.length)
      for (const p of this.places)
        if (p.keys.some((key) => key.split(WORD_BREAK).some((w) => nearPrefix(q, w)))) hits.push({ p, score: 0 });
    hits.sort((a, b) => b.score - a.score || b.p.population - a.p.population);
    return hits.slice(0, limit).map((h) => toIndexResult(h.p, h.score / 2));
  }
}

let loading: Promise<PlaceIndex> | null = null;

/** Fetch and parse the index once (a separate, cacheable file), on first use. */
export function loadPlaceIndex(): Promise<PlaceIndex> {
  loading ??= import('./data/places.tsv?raw')
    .then((m) => new PlaceIndex(parseIndex(m.default)))
    .catch((err) => {
      loading = null; // let a later focus retry
      throw err;
    });
  return loading;
}
