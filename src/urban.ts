/**
 * Metro-area outlines (ids "U8487"): GHSL Functional Urban Areas, © European Union, JRC
 * (GHS-FUA R2019A, CC BY 4.0), simplified by scripts/build-places.py. A city with its commuting
 * zone: the whole Los Angeles, not the city of Los Angeles. Split in shards, loaded on demand.
 */
import type { Outline } from './boundary';

type Shard = Record<string, { km2: number; outline: Outline }>;

const shards = import.meta.glob<Shard>('./data/urban/*.json', { import: 'default' });
export const SHARDS = 32;

export const isUrbanId = (id: string | undefined): id is string => !!id && /^U\d+$/.test(id);

export function shardOf(id: string): string {
  return `./data/urban/${String(Number(id.slice(1)) % SHARDS).padStart(2, '0')}.json`;
}

/** The metro area's outline and official area (km²), or null if unknown. */
export async function urbanArea(id: string): Promise<{ km2: number; outline: Outline } | null> {
  const load = shards[shardOf(id)];
  if (!load) return null;
  return (await load())[id] ?? null;
}
