import { describe, expect, it } from 'vitest';
import { assignHomes, HomeStore, nearestHome, type Home } from '../src/homes';

const SYD: [number, number] = [151.2093, -33.8688];
const BONDI: [number, number] = [151.2743, -33.8915];
const VAN: [number, number] = [-123.1207, 49.2827];

const home = (id: string, center: [number, number]): Home => ({ id, center, place: id });

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe('nearestHome', () => {
  it('finds a home within range and ignores far ones', () => {
    const homes = [home('van', VAN), home('bondi', BONDI)];
    expect(nearestHome(homes, SYD)?.id).toBe('bondi');
    expect(nearestHome([home('van', VAN)], SYD)).toBeUndefined();
  });
});

describe('assignHomes', () => {
  it('gives each pane its own nearest home', () => {
    const homes = [home('van', VAN), home('bondi', BONDI)];
    expect(assignHomes([SYD, VAN], homes).map((h) => h?.id)).toEqual(['bondi', 'van']);
    expect(assignHomes([VAN, SYD], homes).map((h) => h?.id)).toEqual(['van', 'bondi']);
  });

  it('does not reuse one home for both panes', () => {
    expect(assignHomes([SYD, VAN], [home('bondi', BONDI)]).map((h) => h?.id)).toEqual(['bondi', undefined]);
  });
});

describe('HomeStore', () => {
  it('persists homes and replaces one in the same city', () => {
    const storage = memoryStorage();
    const a = new HomeStore(storage);
    a.set(SYD, 'Sydney');
    a.set(VAN, 'Vancouver');
    a.set(BONDI, 'Sydney'); // replaces the Sydney CBD home
    const b = new HomeStore(storage);
    expect(b.all.map((h) => h.place).sort()).toEqual(['Sydney', 'Vancouver']);
    expect(b.all.find((h) => h.place === 'Sydney')?.center).toEqual(BONDI);
  });

  it('survives corrupt storage', () => {
    const storage = memoryStorage();
    storage.setItem('city-size:homes:v1', '{not json');
    expect(new HomeStore(storage).all).toEqual([]);
    storage.setItem('city-size:homes:v1', JSON.stringify([{ id: 'x', center: ['a', 1], place: 'p' }]));
    expect(new HomeStore(storage).all).toEqual([]);
  });
});
