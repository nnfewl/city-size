/**
 * Ready-made city comparisons for the landing page. Each place is an OpenStreetMap boundary
 * (ids checked against Nominatim on 2026-12-06). Centres are rough; outlines refine them.
 */
import type { LngLat, PlaceLabel } from './state';

export type PairPlace = Required<Pick<PlaceLabel, 'name' | 'osm'>> & { detail?: string; center: LngLat };
export type Pair = { id: string; title: string; a: PairPlace; b: PairPlace };

const p = (name: string, osm: string, center: LngLat, detail?: string): PairPlace => ({ name, osm, center, detail });

const LONDON = p('Greater London', 'R175342', [-0.1278, 51.5074], 'England, United Kingdom');
const NYC = p('New York City', 'R175905', [-74.006, 40.7128], 'New York, United States');
const MEXICO_CITY = p('Mexico City', 'R1376330', [-99.1332, 19.4326], 'Mexico');
const BANGKOK = p('Bangkok', 'R92277', [100.5018, 13.7563], 'Thailand');
const KUALA_LUMPUR = p('Kuala Lumpur', 'R2939672', [101.6869, 3.139], 'Malaysia');

/** Every ready-made comparison. The landing shows a random handful; "Surprise me" draws from all. */
export const PAIRS: readonly Pair[] = [
  { id: 'london-nyc', title: 'London vs New York', a: LONDON, b: NYC },
  {
    id: 'paris-manhattan',
    title: 'Paris vs Manhattan',
    a: p('Paris', 'R71525', [2.3484, 48.8535], 'Île-de-France, France'),
    b: p('Manhattan', 'R8398124', [-73.9712, 40.7831], 'New York City, United States'),
  },
  {
    id: 'singapore-la',
    title: 'Singapore vs Los Angeles',
    a: p('Singapore', 'R536780', [103.82, 1.357], 'Southeast Asia'),
    b: p('Los Angeles', 'R207359', [-118.2426, 34.0537], 'California, United States'),
  },
  { id: 'moscow-mexico', title: 'Moscow vs Mexico City', a: p('Moscow', 'R102269', [37.6173, 55.7558], 'Russia'), b: MEXICO_CITY },
  {
    id: 'berlin-rome',
    title: 'Berlin vs Rome',
    a: p('Berlin', 'R62422', [13.405, 52.52], 'Germany'),
    b: p('Rome', 'R41485', [12.4964, 41.9028], 'Lazio, Italy'),
  },
  {
    id: 'tokyo-london',
    title: "Tokyo's 23 wards vs London",
    a: p("Tokyo's 23 wards", 'R19631009', [139.7392, 35.6812], 'Tokyo, Japan'),
    b: LONDON,
  },
  { id: 'stockholm-kl', title: 'Stockholm vs Kuala Lumpur', a: p('Stockholm', 'R398021', [18.0686, 59.3293], 'Sweden'), b: KUALA_LUMPUR },
  {
    id: 'edmonton-sao-paulo',
    title: 'Edmonton vs São Paulo',
    a: p('Edmonton', 'R2564500', [-113.4909, 53.5461], 'Alberta, Canada'),
    b: p('São Paulo', 'R298285', [-46.6333, -23.5505], 'Brazil'),
  },
  { id: 'kyiv-bangkok', title: 'Kyiv vs Bangkok', a: p('Kyiv', 'R421866', [30.5234, 50.4501], 'Ukraine'), b: BANGKOK },
  { id: 'calgary-mexico', title: 'Calgary vs Mexico City', a: p('Calgary', 'R3227127', [-114.0719, 51.0447], 'Alberta, Canada'), b: MEXICO_CITY },
  { id: 'oslo-kl', title: 'Oslo vs Kuala Lumpur', a: p('Oslo', 'R406091', [10.7522, 59.9139], 'Norway'), b: KUALA_LUMPUR },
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
