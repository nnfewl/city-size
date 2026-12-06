import { fold, foldedScore, placeWeight, refine, SMALL_PLACE, type PlaceSearch } from '../photon';
import type { PlaceIndex } from '../place-index';
import type { SearchResult } from '../search';
import type { LngLat } from '../state';
import { h, svg } from './dom';
import { icons } from './icons';

type Options = {
  /** Which city this box sets, for screen readers: "first city". */
  cityName: string;
  shortcut: string;
  /** Type-ahead geocoder (Photon, with Nominatim behind it on Enter). */
  search: PlaceSearch;
  /** The in-memory index of big places; loaded on first focus. */
  index: () => Promise<PlaceIndex>;
  /** Bias remote results towards this point (the pane's centre). */
  near?: () => LngLat;
  onPick: (result: SearchResult) => void;
  placeholder?: string;
  /** Leave the picked place's name in the box (the landing's "compare A with B"). Default: clear it. */
  keepPick?: boolean;
};

/** Wait this long after the last keystroke before asking the server. The index answers at once. */
const REMOTE_DELAY_MS = 200;
const REMOTE_MIN_CHARS = 2;
const MAX_SHOWN = 7;
const RECENT_KEY = 'city-size:recent:v1';
const RECENT_MAX = 6;

let uid = 0;

function loadRecent(): SearchResult[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((r) => r?.label?.name && Array.isArray(r.center)).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function remember(r: SearchResult): void {
  const key = r.label.osm ?? r.id;
  const rest = loadRecent().filter((x) => (x.label.osm ?? x.id) !== key);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([r, ...rest].slice(0, RECENT_MAX)));
  } catch {
    // private mode / full storage: recents are a nicety
  }
}

/** Index results first, then the server's, one entry per place; places, then better name matches, lead. */
export function merge(local: SearchResult[], remote: SearchResult[], query: string, max = MAX_SHOWN): SearchResult[] {
  const seen = new Set<string>();
  const kept: SearchResult[] = [];
  const q = fold(query);
  // The same place from both sources can carry different OSM objects (London: city vs region):
  // same name within ~30 km counts as the same place, and the first (the index's) wins.
  const twin = (r: SearchResult) =>
    kept.some(
      (k) =>
        fold(k.label.name) === fold(r.label.name) &&
        Math.abs(k.center[0] - r.center[0]) < 0.3 &&
        Math.abs(k.center[1] - r.center[1]) < 0.3,
    );
  return [...local, ...remote]
    .filter((r) => {
      const key = r.label.osm ?? r.id;
      if (seen.has(key) || twin(r)) return false;
      seen.add(key);
      kept.push(r);
      return true;
    })
    .map((r, i) => {
      const w = placeWeight(r.kind);
      let s = r.score ?? foldedScore(fold(r.label.name), q);
      // A typo match from the index is a big place misspelt ("bangok"): worth more than nothing.
      if (s === 0 && i < local.length) s = 0.5;
      // A small place only leads on an exact name ("Bath"), not on a prefix ("Bangok-ri").
      else if (w > 0 && w <= SMALL_PLACE && s < 3) s -= 2;
      return { r, i, s, w, indexed: i < local.length ? 1 : 0 };
    })
    // Places before streets and buildings; then the closer name match; then the index's places
    // (200k+ people) before the server's Paris, Kentucky; then the bigger place.
    .sort((a, b) => Math.sign(b.w) - Math.sign(a.w) || b.s - a.s || b.indexed - a.indexed || b.w - a.w || a.i - b.i)
    .slice(0, max)
    .map((x) => x.r);
}

/** Where the typed part sits in a name, as [start, end) character offsets (accent- and case-insensitive). */
export function matchRange(name: string, query: string): [number, number] | null {
  const q = fold(query);
  if (!q) return null;
  // Fold character by character, remembering where each folded character came from.
  const chars = [...name];
  let folded = '';
  const from: number[] = [];
  chars.forEach((ch, i) => {
    const f = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    for (let k = 0; k < f.length; k++) from.push(i);
    folded += f;
  });
  let at = folded.startsWith(q) ? 0 : -1;
  for (let i = folded.indexOf(q); at < 0 && i > 0; i = folded.indexOf(q, i + 1)) if (/[\s\-,/'’()]/.test(folded[i - 1])) at = i;
  return at < 0 ? null : [from[at], from[at + q.length - 1] + 1];
}

function highlight(name: string, query: string): (string | HTMLElement)[] {
  const range = matchRange(name, query);
  if (!range) return [name];
  const chars = [...name];
  return [chars.slice(0, range[0]).join(''), h('mark', {}, chars.slice(...range).join('')), chars.slice(range[1]).join('')];
}

/** Search-as-you-type combobox: instant results from the index, refined by the server. */
export class SearchBox {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  private list: HTMLElement;
  private status: HTMLElement;
  private results: SearchResult[] = [];
  /** What `results` were built for ("" = the recent list). */
  private shownFor = '';
  private active = -1;
  private index: PlaceIndex | null = null;
  /** The last server answer, refined locally while the next one is on its way. */
  private lastRemote: SearchResult[] = [];
  private timer = 0;
  private controller: AbortController | null = null;
  private pending: Promise<void> | null = null;
  private id = `search-${++uid}`;
  /** The text in the box was typed, not put there by setValue (a kept pick isn't a query). */
  private typed = false;
  /** The next focus was ours (the page placing the cursor), not the visitor's: don't pop the recents open. */
  private quietFocus = false;

  constructor(private opts: Options) {
    this.input = h('input.search-input', {
      type: 'search',
      placeholder: opts.placeholder ?? 'Search a city or address',
      'aria-label': `Search the ${opts.cityName}`,
      role: 'combobox',
      'aria-expanded': 'false',
      'aria-controls': `${this.id}-list`,
      'aria-autocomplete': 'list',
      autocomplete: 'off',
      spellcheck: 'false',
      enterkeyhint: 'search',
    });
    // tabindex -1: a scrolling list is otherwise a Tab stop, and Tab should reach the next box.
    this.list = h('ul.search-list', { id: `${this.id}-list`, role: 'listbox', hidden: true, tabindex: '-1' });
    this.status = h('div.search-status', { 'aria-live': 'polite', hidden: true });

    this.el = h(
      'div.search',
      {},
      h(
        'label.search-field',
        {},
        svg(icons.search),
        this.input,
        h('span.spinner', { 'aria-hidden': 'true' }),
        h('kbd.kbd', { 'aria-hidden': 'true' }, opts.shortcut),
      ),
      this.status,
      this.list,
    );

    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('input', () => {
      this.typed = true;
      this.el.classList.toggle('has-value', !!this.input.value);
      this.update();
    });
    this.input.addEventListener('blur', () => setTimeout(() => this.close(), 120));
    this.input.addEventListener('focus', () => {
      this.warmUp();
      // A kept pick ("Oslo" on the landing) isn't a query: wait for typing.
      if (!this.input.value.trim() && !this.quietFocus) this.update();
      this.quietFocus = false;
    });
  }

  /** Show a name in the box without searching (keepPick boxes mirroring the panes). */
  setValue(text: string): void {
    this.input.value = text;
    this.typed = false;
    this.el.classList.toggle('has-value', !!text);
  }

  setPlaceholder(text: string): void {
    this.input.placeholder = text;
  }

  /** What's typed but not picked yet ("" if nothing). */
  get unpicked(): string {
    return this.typed ? this.input.value.trim() : '';
  }

  /** Act as Enter: take the top suggestion for what's typed (used by the landing's Compare). */
  commit(): Promise<void> {
    return this.onEnter();
  }

  /** `quiet`: place the cursor without opening the recent list (the page did it, not the visitor). */
  focus(quiet = false): void {
    this.quietFocus = quiet && document.activeElement !== this.input;
    this.input.focus();
    this.input.select();
  }

  /** Load the index in the background, so the first keystroke already has it. */
  private warmUp(): void {
    if (this.index) return;
    this.opts.index().then(
      (index) => {
        this.index = index;
        if (document.activeElement === this.input && this.typed && this.input.value.trim()) this.update();
      },
      () => {}, // offline: the server results still work
    );
  }

  /** Recompute the list for what's in the box. */
  private update(): void {
    const q = this.input.value.trim();
    clearTimeout(this.timer);
    this.controller?.abort();
    this.pending = null;
    this.el.classList.remove('is-loading');
    if (!q) {
      this.show(loadRecent(), '');
      return;
    }
    const near = this.opts.near?.();
    const local = this.index?.search(q, 5) ?? [];
    const cached = this.opts.search.cached(q, near);
    this.show(merge(local, cached ?? refine(this.lastRemote, q), q), q);
    if (cached || q.length < REMOTE_MIN_CHARS) return;
    this.el.classList.add('is-loading');
    this.timer = window.setTimeout(() => void this.fetchRemote(q, near, local), REMOTE_DELAY_MS);
  }

  private fetchRemote(q: string, near: LngLat | undefined, local: SearchResult[], final = false): Promise<void> {
    this.controller?.abort();
    const controller = (this.controller = new AbortController());
    const run = (async () => {
      try {
        const remote = await this.opts.search.search(q, { signal: controller.signal, near, final });
        if (controller.signal.aborted) return;
        this.lastRemote = remote;
        this.show(merge(local, remote, q), q, true);
      } catch {
        if (controller.signal.aborted) return;
        // Type-ahead failed (offline, throttled): keep what the index found; Enter tries Nominatim.
        if (!this.results.length) this.setStatus(final ? 'Search failed. Check your connection and try again.' : 'Press Enter to search', final);
      } finally {
        if (this.controller === controller) this.el.classList.remove('is-loading');
      }
    })();
    this.pending = run;
    return run;
  }

  private onKey(e: KeyboardEvent): void {
    switch (e.key) {
      case 'Enter': {
        e.preventDefault();
        void this.onEnter();
        break;
      }
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!this.results.length) return;
        e.preventDefault();
        this.open();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        this.setActive((this.active + d + this.results.length) % this.results.length);
        break;
      }
      case 'Escape':
        if (!this.list.hidden || !this.status.hidden) this.close();
        else this.input.blur();
        e.preventDefault();
        break;
    }
  }

  /** Enter takes the highlighted (or top) suggestion; if there's none yet, it waits for one. */
  private async onEnter(): Promise<void> {
    const q = this.input.value.trim();
    if (this.results.length && this.shownFor === q) return this.pick(Math.max(this.active, 0));
    if (!q) return;
    clearTimeout(this.timer);
    this.el.classList.add('is-loading');
    await (this.pending ?? this.fetchRemote(q, this.opts.near?.(), this.index?.search(q, 5) ?? [], true));
    if (this.input.value.trim() !== q) return;
    if (this.results.length) this.pick(0);
    else if (this.status.hidden) this.setStatus(`No places found for “${q}”`, false);
  }

  private show(results: SearchResult[], query: string, final = false): void {
    this.results = results;
    this.shownFor = query;
    this.active = results.length ? 0 : -1;
    const header = !query && results.length ? [h('li.search-heading.mono', { role: 'presentation' }, 'Recent')] : [];
    this.list.replaceChildren(
      ...header,
      ...results.map((r, i) => {
        const li = h(
          'li.search-item',
          { id: `${this.id}-opt-${i}`, role: 'option', 'aria-selected': String(i === this.active) },
          svg(query ? icons.pin : icons.clock),
          h(
            'div.search-item-text',
            {},
            h('div.search-item-name', {}, ...highlight(r.label.name, query)),
            r.label.detail ? h('div.search-item-detail', {}, r.label.detail) : null,
          ),
          h('span.search-item-kind.mono', {}, r.kind),
        );
        li.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the input
        li.addEventListener('click', () => this.pick(i));
        li.addEventListener('pointermove', () => this.setActive(i));
        return li;
      }),
    );
    if (results.length) this.input.setAttribute('aria-activedescendant', `${this.id}-opt-0`);
    else this.input.removeAttribute('aria-activedescendant');
    this.setStatus(final && query && !results.length ? `No places found for “${query}”` : '', false);
  }

  private setStatus(msg: string, error: boolean): void {
    this.status.textContent = msg;
    this.status.hidden = !msg;
    this.status.classList.toggle('is-error', error);
    this.open();
  }

  private setActive(i: number): void {
    this.active = i;
    [...this.list.querySelectorAll('.search-item')].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    this.input.setAttribute('aria-activedescendant', `${this.id}-opt-${i}`);
  }

  private pick(i: number): void {
    const r = this.results[i];
    if (!r) return;
    clearTimeout(this.timer);
    this.controller?.abort();
    remember(r);
    this.opts.onPick(r);
    this.input.value = this.opts.keepPick ? r.label.name : '';
    this.typed = false;
    this.el.classList.toggle('has-value', !!this.input.value);
    this.el.classList.remove('is-loading');
    this.results = [];
    this.close();
    this.input.blur();
  }

  private open(): void {
    if (document.activeElement !== this.input) return;
    const has = this.results.length > 0;
    this.list.hidden = !has;
    this.input.setAttribute('aria-expanded', String(has));
    this.el.classList.toggle('is-open', has || !this.status.hidden);
  }

  private close(): void {
    this.list.hidden = true;
    this.status.hidden = true;
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
    this.el.classList.remove('is-open');
  }
}
