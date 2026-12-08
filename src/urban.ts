/**
 * Metro-area outlines, drawn by scripts/build-places.py: ids "M…" from official definitions
 * (US Census Bureau metro areas, ABS Greater Capital Cities, Statistics Canada census metropolitan
 * areas, Eurostat functional urban areas, Mexico's zonas metropolitanas, IBGE metropolitan regions, DANE urban agglomerations, Bangkok, Tokyo, Buenos Aires, Seoul and Taipei regions from OpenStreetMap). Only where a country itself defines its whole city (GHSL's worldwide "U…" areas
 * are retired; old links with one show no outline). The whole Los Angeles, not the city of Los Angeles. Split in shards, loaded on demand.
 */
import type { Outline } from './boundary';

type Shard = Record<string, { outline: Outline }>;

const shards = import.meta.glob<Shard>('./data/urban/*.json', { import: 'default' });
/** Sharp outlines (~30 m) of the official metros ("M…"), a file each, loaded after the light one is drawn. */
const fine = import.meta.glob<Outline>('./data/urban-fine/*.json', { import: 'default' });
export const SHARDS = 32;

export const isUrbanId = (id: string | undefined): id is string => !!id && /^[UM]\d+$/.test(id);

export function shardOf(id: string): string {
  return `./data/urban/${String(Number(id.slice(1)) % SHARDS).padStart(2, '0')}.json`;
}

/** The sharp outline of an official metro, or null. */
export async function urbanFine(id: string): Promise<Outline | null> {
  const load = fine[`./data/urban-fine/${id}.json`];
  return load ? load() : null;
}

/** The metro area's outline, or null if unknown. */
export async function urbanArea(id: string): Promise<{ outline: Outline } | null> {
  const load = shards[shardOf(id)];
  if (!load) return null;
  return (await load())[id] ?? null;
}
