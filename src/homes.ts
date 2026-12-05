/** Saved "my place" pins. Personal data: kept in localStorage, not the shareable URL. */
import { distanceMeters } from './scale';
import type { LngLat } from './state';

export type Home = { id: string; center: LngLat; /** City name at save time, e.g. "Sydney". */ place: string };

/** A home counts as "this pane's home" within this distance of the pane centre. */
export const HOME_NEAR_M = 100_000;
/** Closer than this, the pane is "at home". */
export const AT_HOME_M = 50;

const KEY = 'city-size:homes:v1';

/** Nearest home to `center` within `maxM`, if any. */
export function nearestHome(homes: Home[], center: LngLat, maxM = HOME_NEAR_M): Home | undefined {
  let best: Home | undefined;
  let bestD = maxM;
  for (const h of homes) {
    const d = distanceMeters(h.center, center);
    if (d <= bestD) {
      best = h;
      bestD = d;
    }
  }
  return best;
}

/**
 * Give each pane a distinct home, nearest first (greedy over all pane-home pairs).
 * Panes left without one get undefined.
 */
export function assignHomes(centers: LngLat[], homes: Home[]): (Home | undefined)[] {
  const pairs = centers.flatMap((c, i) => homes.map((h) => ({ i, h, d: distanceMeters(c, h.center) })));
  pairs.sort((a, b) => a.d - b.d);
  const out: (Home | undefined)[] = centers.map(() => undefined);
  const used = new Set<string>();
  for (const { i, h } of pairs) {
    if (out[i] || used.has(h.id)) continue;
    out[i] = h;
    used.add(h.id);
  }
  return out;
}

function isHome(v: unknown): v is Home {
  const h = v as Home;
  return (
    !!h &&
    typeof h.id === 'string' &&
    typeof h.place === 'string' &&
    Array.isArray(h.center) &&
    h.center.length === 2 &&
    h.center.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

type Listener = (homes: Home[]) => void;

export class HomeStore {
  private homes: Home[];
  private listeners = new Set<Listener>();

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeLocalStorage()) {
    this.homes = this.load();
  }

  get all(): Home[] {
    return this.homes;
  }

  /** Save a home at `center`, replacing any home within HOME_NEAR_M (one home per city). */
  set(center: LngLat, place: string): Home {
    const home: Home = { id: crypto.randomUUID(), center, place };
    const replaced = nearestHome(this.homes, center);
    this.commit([...this.homes.filter((h) => h !== replaced), home]);
    return home;
  }

  remove(id: string): void {
    this.commit(this.homes.filter((h) => h.id !== id));
  }

  subscribe(fn: Listener): void {
    this.listeners.add(fn);
  }

  private commit(next: Home[]): void {
    this.homes = next;
    try {
      this.storage?.setItem(KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked: keep in memory */
    }
    for (const l of this.listeners) l(next);
  }

  private load(): Home[] {
    try {
      const raw = JSON.parse(this.storage?.getItem(KEY) ?? '[]');
      return Array.isArray(raw) ? raw.filter(isHome) : [];
    } catch {
      return [];
    }
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
