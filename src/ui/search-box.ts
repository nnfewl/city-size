import type { NominatimClient, SearchResult } from '../search';
import { h, svg } from './dom';
import { icons } from './icons';

type Options = {
  paneLetter: string;
  shortcut: string;
  client: NominatimClient;
  onPick: (result: SearchResult) => void;
  placeholder?: string;
  /** Leave the picked place's name in the box (the landing's "compare A with B"). Default: clear it. */
  keepPick?: boolean;
};

let uid = 0;

/** Enter-to-search combobox with up to 5 results. */
export class SearchBox {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  private list: HTMLElement;
  private status: HTMLElement;
  private results: SearchResult[] = [];
  private active = -1;
  private lastQuery = '';
  private controller: AbortController | null = null;
  private id = `search-${++uid}`;

  constructor(private opts: Options) {
    this.input = h('input.search-input', {
      type: 'search',
      placeholder: opts.placeholder ?? 'Search a city or address',
      'aria-label': `Search place for map ${opts.paneLetter}`,
      role: 'combobox',
      'aria-expanded': 'false',
      'aria-controls': `${this.id}-list`,
      'aria-autocomplete': 'list',
      autocomplete: 'off',
      spellcheck: 'false',
      enterkeyhint: 'search',
    });
    this.list = h('ul.search-list', { id: `${this.id}-list`, role: 'listbox', hidden: true });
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
      if (this.input.value.trim() !== this.lastQuery) this.active = -1;
      this.el.classList.toggle('has-value', !!this.input.value);
    });
    this.input.addEventListener('blur', () => setTimeout(() => this.close(), 120));
    this.input.addEventListener('focus', () => this.results.length && this.input.value.trim() === this.lastQuery && this.open());
  }

  /** Show a name in the box without searching (keepPick boxes mirroring the panes). */
  setValue(text: string): void {
    this.input.value = text;
    this.lastQuery = '';
    this.el.classList.toggle('has-value', !!text);
  }

  focus(): void {
    this.input.focus();
    this.input.select();
  }

  private onKey(e: KeyboardEvent): void {
    switch (e.key) {
      case 'Enter': {
        e.preventDefault();
        const q = this.input.value.trim();
        const listOpen = !this.list.hidden && this.results.length;
        if (listOpen && q === this.lastQuery) this.pick(Math.max(this.active, 0));
        else void this.run(q);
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

  private async run(q: string): Promise<void> {
    if (!q) return;
    this.controller?.abort();
    const controller = (this.controller = new AbortController());
    this.lastQuery = q;
    this.el.classList.add('is-loading');
    try {
      const results = await this.opts.client.search(q, controller.signal);
      if (controller.signal.aborted) return;
      this.results = results;
      this.active = results.length ? 0 : -1;
      this.render();
    } catch (err) {
      if (controller.signal.aborted) return;
      this.results = [];
      this.render(err instanceof Error ? 'Search failed. Check your connection and try again.' : undefined);
    } finally {
      if (this.controller === controller) this.el.classList.remove('is-loading');
    }
  }

  private render(error?: string): void {
    this.list.replaceChildren(
      ...this.results.map((r, i) => {
        const li = h(
          'li.search-item',
          { id: `${this.id}-opt-${i}`, role: 'option', 'aria-selected': String(i === this.active) },
          svg(icons.pin),
          h('div.search-item-text', {}, h('div.search-item-name', {}, r.label.name), r.label.detail ? h('div.search-item-detail', {}, r.label.detail) : null),
          h('span.search-item-kind.mono', {}, r.kind),
        );
        li.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the input
        li.addEventListener('click', () => this.pick(i));
        li.addEventListener('pointermove', () => this.setActive(i));
        return li;
      }),
    );
    const msg = error ?? (this.results.length ? '' : `No places found for “${this.lastQuery}”`);
    this.status.textContent = msg;
    this.status.hidden = !msg;
    this.status.classList.toggle('is-error', !!error);
    this.open();
  }

  private setActive(i: number): void {
    this.active = i;
    [...this.list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    this.input.setAttribute('aria-activedescendant', `${this.id}-opt-${i}`);
  }

  private pick(i: number): void {
    const r = this.results[i];
    if (!r) return;
    this.opts.onPick(r);
    this.input.value = this.opts.keepPick ? r.label.name : '';
    this.el.classList.toggle('has-value', !!this.input.value);
    this.lastQuery = '';
    this.results = [];
    this.close();
    this.input.blur();
  }

  private open(): void {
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
