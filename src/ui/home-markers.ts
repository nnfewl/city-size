import { Marker, type Map as MlMap } from 'maplibre-gl';
import type { Home, HomeStore } from '../homes';
import { h, svg } from './dom';
import { icons } from './icons';

/** House markers for every saved home. DOM markers survive style switches. */
export function bindHomeMarkers(map: MlMap, homes: HomeStore): void {
  const markers = new Map<string, Marker>();
  const render = (list: Home[]) => {
    const ids = new Set(list.map((x) => x.id));
    for (const [id, m] of markers) if (!ids.has(id)) (m.remove(), markers.delete(id));
    for (const home of list) {
      if (markers.has(home.id)) continue;
      const el = h('div.home-marker', { title: `Home · ${home.place}` }, svg(icons.homeFilled));
      markers.set(home.id, new Marker({ element: el, anchor: 'center' }).setLngLat(home.center).addTo(map));
    }
  };
  homes.subscribe(render);
  render(homes.all);
}
