import type { Map as MlMap } from 'maplibre-gl';
import { SATELLITE_MAX_ZOOM } from '../styles';
import { h, svg } from './dom';
import { icons } from './icons';

/** "Low-res imagery at this zoom" note, shown when satellite is active above its max zoom. */
export class LowResNote {
  readonly el: HTMLElement;
  private active = false;

  constructor(private map: MlMap) {
    this.el = h('div.note.glass', { role: 'note', hidden: true }, svg(icons.info), h('span', {}, 'Low-res imagery at this zoom'));
    map.on('zoom', () => this.update());
  }

  setActive(active: boolean): void {
    this.active = active;
    this.update();
  }

  private update(): void {
    this.el.hidden = !(this.active && this.map.getZoom() > SATELLITE_MAX_ZOOM);
  }
}
