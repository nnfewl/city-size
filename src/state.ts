import type { StyleId } from './styles';

export type LngLat = [number, number];

export type PlaceLabel = { name: string; detail?: string };

export type PaneState = {
  center: LngLat;
  /** Name of the last search result (or default city) shown in the pane card. */
  label?: PlaceLabel;
};

export type ViewState = {
  /** The shared true scale. */
  metersPerPixel: number;
  /** Linked panning on/off. Scale is always synced. */
  linked: boolean;
  /** Shared base map style. */
  styleId: StyleId;
  /** length 2 in v0.1 */
  panes: PaneState[];
};

type Listener = (state: ViewState, prev: ViewState) => void;

/** Single source of truth that every pane and control reads from. */
export class Store {
  private listeners = new Set<Listener>();

  constructor(private current: ViewState) {}

  get state(): ViewState {
    return this.current;
  }

  update(patch: Partial<ViewState> | ((s: ViewState) => Partial<ViewState>)): void {
    const prev = this.current;
    const p = typeof patch === 'function' ? patch(prev) : patch;
    this.current = { ...prev, ...p };
    for (const l of this.listeners) l(this.current, prev);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
