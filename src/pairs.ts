/**
 * Ready-made city comparisons for the landing page. Each place is an OpenStreetMap boundary
 * (ids checked against Nominatim on 2026-12-06). Centres are rough; outlines refine them.
 */
import type { LngLat, PlaceLabel } from './state';

export type PairPlace = Required<Pick<PlaceLabel, 'name' | 'osm'>> & { detail?: string; center: LngLat };
export type Pair = { id: string; title: string; a: PairPlace; b: PairPlace };

const p = (name: string, osm: string, center: LngLat, detail?: string): PairPlace => ({ name, osm, center, detail });

// Whole cities only: the city people mean (Greater Paris, the Los Angeles metro area, all five
// boroughs of New York), never a district or the city proper inside it. The same places search
// gives first for the city's name; "M…" and "U…" ids are bundled metro areas (src/urban.ts).
const LONDON = p('Greater London', 'R175342', [-0.1278, 51.5074], 'England, United Kingdom');
const NYC = p('New York City', 'R175905', [-74.006, 40.7128], 'New York, United States');
const PARIS = p('Greater Paris', 'R5814660', [2.35, 48.86], 'France');
const SYDNEY = p('Greater Sydney', 'M90001', [151.2093, -33.8688], 'New South Wales, Australia');
const MELBOURNE = p('Greater Melbourne', 'M90002', [144.9631, -37.8136], 'Victoria, Australia');
const MEXICO_CITY = p('Greater Mexico City', 'M64840901', [-99.1332, 19.4326], 'Mexico');
const BANGKOK = p('Bangkok Metropolitan Region', 'M6764001', [100.52, 13.75], 'Thailand');
const MUMBAI = p('Mumbai Metropolitan Region', 'R13312356', [72.8777, 19.076], 'India');

/** Every ready-made comparison. The landing shows a random handful; "Surprise me" draws from all. */
export const PAIRS: readonly Pair[] = [
  { id: 'london-nyc', title: 'London vs New York', a: LONDON, b: NYC },
  { id: 'paris-london', title: 'Paris vs London', a: PARIS, b: LONDON },
  { id: 'sydney-melbourne', title: 'Sydney vs Melbourne', a: SYDNEY, b: MELBOURNE },
  { id: 'moscow-mexico', title: 'Moscow vs Mexico City', a: p('Moscow', 'R102269', [37.6173, 55.7558], 'Russia'), b: MEXICO_CITY },
  {
    id: 'berlin-rome',
    title: 'Berlin vs Rome',
    a: p('Berlin metro area', 'M7082001', [13.405, 52.52], 'Germany'),
    b: p('Rome metro area', 'M7227001', [12.48, 41.89], 'Italy'),
  },
  { id: 'mumbai-london', title: 'Mumbai vs London', a: MUMBAI, b: LONDON },
  {
    id: 'singapore-la',
    title: 'Singapore vs Los Angeles',
    a: p('Singapore', 'R536780', [103.82, 1.357], 'Southeast Asia'),
    b: p('Los Angeles metro area', 'M31080', [-118.24, 34.05], 'United States'),
  },
  {
    id: 'edmonton-sao-paulo',
    title: 'Edmonton vs São Paulo',
    a: p('Edmonton metro area', 'M8835', [-113.49, 53.55], 'Canada'),
    b: p('Greater São Paulo', 'M6076049', [-46.6333, -23.5505], 'Brazil'),
  },
  { id: 'kyiv-bangkok', title: 'Kyiv vs Bangkok', a: p('Kyiv', 'R421866', [30.5234, 50.4501], 'Ukraine'), b: BANGKOK },
  {
    id: 'manchester-lima',
    title: 'Manchester vs Lima',
    a: p('Greater Manchester', 'R88084', [-2.2426, 53.4808], 'England, United Kingdom'),
    b: p('Lima Metropolitan Area', 'R12933390', [-77.0428, -12.0464], 'Peru'),
  },
  {
    id: 'toronto-paris',
    title: 'Toronto vs Paris',
    a: p('Toronto metro area', 'M8535', [-79.39, 43.67], 'Canada'),
    b: PARIS,
  },
];

/** "R175342+R175905": identifies the places on screen, whichever way they arrived. */
export const pairKey = (a?: string, b?: string) => `${a ?? ''}+${b ?? ''}`;

/** A random pair, never the one already on screen (`onScreen`, a pairKey). */
export function randomPair(onScreen?: string, rand: () => number = Math.random): Pair {
  const pool = PAIRS.filter((x) => pairKey(x.a.osm, x.b.osm) !== onScreen);
  return pool[Math.floor(rand() * pool.length) % pool.length];
}

/** `n` different pairs in a random order (the landing's chips: a new set each visit). */
export function samplePairs(n: number, rand: () => number = Math.random): Pair[] {
  const pool = [...PAIRS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}
