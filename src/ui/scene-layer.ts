import type { ImageSource, Map as MlMap } from 'maplibre-gl';
import { metersPerPixel } from '../scale';
import {
  boxContains,
  clearestScene,
  covers,
  cropFor,
  cropUrl,
  NATIVE_M,
  SCENE_MIN_ZOOM,
  sceneLabel,
  type Box,
  type Candidate,
  type Scene,
  type SceneClient,
} from '../scene';
import { h, svg } from './dom';
import { OUTLINE_LAYERS } from './outlines';
import { icons } from './icons';

const SOURCE = 'scene';
const LAYER = 'scene';
const DEBOUNCE_MS = 250;
/** Refetch when the shown crop is this much coarser than the screen can use. */
const COARSER_OK = 1.6;

type Shown = { url: string; box: Box; metersPerPixel: number; label: string; scene: Scene };

const quad = (b: Box): [[number, number], [number, number], [number, number], [number, number]] => [
  [b.west, b.north],
  [b.east, b.north],
  [b.east, b.south],
  [b.west, b.south],
];

/** Class values of an SCL crop (grey PNG): one byte per pixel, read without colour management. */
async function readClasses(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Mask failed: ${r.status}`);
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0);
  const rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  const out = new Uint8Array(bmp.width * bmp.height);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4 + 3] ? rgba[i * 4] : 0;
  return out;
}

/** Decode the crop before it goes on the map, so the swap is instant (the browser cache serves MapLibre's fetch). */
function preload(url: string): Promise<void> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  return img.decode();
}

/**
 * One pane's live Sentinel-2 scene: a single image laid over the satellite mosaic from
 * SCENE_MIN_ZOOM up, re-cut when the view leaves the crop or needs finer pixels.
 * The note names the satellite and date of what's on screen.
 */
export class SceneLayer {
  readonly note: HTMLElement;
  private text: HTMLElement;
  private active = false;
  private shown: Shown | null = null;
  private request = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private map: MlMap,
    private client: SceneClient,
  ) {
    this.text = h('span', {});
    this.note = h('div.note.glass', { role: 'status', hidden: true }, svg(icons.satellite), this.text);
    map.on('moveend', () => this.schedule());
    // setStyle drops custom sources and layers; put the scene back on the new style.
    map.on('style.load', () => {
      if (this.active && this.shown) this.mount(this.shown);
    });
  }

  setActive(active: boolean): void {
    this.active = active;
    if (!active) {
      this.request++;
      this.shown = null;
      this.note.hidden = true;
      return;
    }
    this.schedule(0);
  }

  private schedule(delay = DEBOUNCE_MS): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  private say(text: string, state: 'ready' | 'loading' | 'none'): void {
    this.text.textContent = text;
    this.note.dataset.state = state;
    this.note.hidden = false;
  }

  private setVisible(visible: boolean): void {
    if (this.map.getLayer(LAYER)) this.map.setLayoutProperty(LAYER, 'visibility', visible ? 'visible' : 'none');
  }

  private viewBox(): Box {
    const b = this.map.getBounds();
    return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
  }

  private async refresh(): Promise<void> {
    if (!this.active) return;
    const zoom = this.map.getZoom();
    if (zoom < SCENE_MIN_ZOOM) {
      this.request++;
      this.setVisible(false);
      this.note.hidden = true;
      return;
    }

    const c = this.map.getCenter();
    const mpp = metersPerPixel(zoom, c.lat);
    const dpr = window.devicePixelRatio || 1;
    const needed = Math.max(NATIVE_M, mpp / dpr);
    if (this.shown && boxContains(this.shown.box, this.viewBox()) && this.shown.metersPerPixel <= needed * COARSER_OK) {
      this.setVisible(true);
      this.say(this.shown.label, 'ready');
      return;
    }

    const req = ++this.request;
    const { clientWidth: w, clientHeight: hgt } = this.map.getContainer();
    const crop = cropFor([c.lng, c.lat], mpp, w, hgt, dpr);
    if (!this.shown) this.say('Finding the latest clear scene…', 'loading');
    try {
      // Keep the scene on screen while it still covers the view: no re-checks, no colour jumps.
      let pick: Candidate | null =
        this.shown && covers(this.shown.scene.footprint, crop.box) ? { scene: this.shown.scene, partial: false } : null;
      if (!pick) {
        const scenes = await this.client.scenesNear([c.lng, c.lat]);
        if (req !== this.request) return;
        pick = await clearestScene(scenes, crop.box, readClasses);
        if (req !== this.request) return;
      }
      if (!pick) {
        this.setVisible(false);
        this.say('No clear Sentinel-2 scene here this year', 'none');
        return;
      }
      const label = `${sceneLabel(pick.scene)} · 10 m`;
      const url = cropUrl(pick.scene, crop, pick.partial);
      if (!this.shown) this.say(`Loading ${sceneLabel(pick.scene)}…`, 'loading');
      await preload(url);
      if (req !== this.request) return;
      this.mount({ url, box: crop.box, metersPerPixel: crop.metersPerPixel, label, scene: pick.scene });
    } catch {
      if (req !== this.request) return;
      this.say(this.shown ? `${this.shown.label} · couldn't update` : "Couldn't load the latest scene", 'none');
    }
  }

  private mount(shown: Shown): void {
    this.shown = shown;
    this.say(shown.label, 'ready');
    const coordinates = quad(shown.box);
    try {
      const source = this.map.getSource<ImageSource>(SOURCE);
      if (source) {
        source.updateImage({ url: shown.url, coordinates });
      } else {
        this.map.addSource(SOURCE, { type: 'image', url: shown.url, coordinates });
        // Above the mosaic; below place outlines and labels.
        const before =
          OUTLINE_LAYERS.find((id) => this.map.getLayer(id)) ?? this.map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
        this.map.addLayer({ id: LAYER, type: 'raster', source: SOURCE, paint: { 'raster-fade-duration': 0 } }, before);
      }
      this.setVisible(true);
    } catch {
      // Style still loading: the style.load handler mounts it.
    }
  }
}
