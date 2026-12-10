import type { StyleSpecification } from 'maplibre-gl';
import { samplePairs, type Pair } from '../pairs';
import { h, svg } from './dom';
import { cityMarker } from './city-marker';
import { icons } from './icons';
import type { SearchBox } from './search-box';
import { TrueScaleDemo } from './true-scale-demo';

type Options = {
  /** Search boxes that set pane A and pane B (keepPick, so the chosen names stay visible). */
  searches: [SearchBox, SearchBox];
  onPair: (pair: Pair) => void;
  onSurprise: () => void;
  /** "Compare": go into the app with the two places picked in the boxes. */
  onCompare: () => void;
  /** "Open the map" from the top bar. */
  onOpenMap: () => void;
  /** The demo's base map, matching the current theme. */
  demoStyle: () => Promise<StyleSpecification>;
};

const LEAVE_MS = 650;

/**
 * The landing page: the app's first state, full screen. Left, the question and the way in
 * (two places, or a ready-made pair); right, a live demo of why true scale matters.
 * Leaving it hands over to the maps underneath, which are already on the chosen places.
 */
export class Landing {
  readonly el: HTMLElement;
  private demo = new TrueScaleDemo();
  private leaveTimer = 0;
  private chips = h('div.landing-chips');
  private surprise: HTMLElement;

  constructor(private opts: Options) {
    const [a, b] = opts.searches;

    const go = h('button.landing-go', { type: 'button' }, 'Compare', h('span.landing-go-arrow', { 'aria-hidden': 'true' }, '→'));
    go.addEventListener('click', () => opts.onCompare());

    const surprise = h('button.landing-chip.is-surprise', { type: 'button' }, 'Surprise me');
    surprise.addEventListener('click', () => opts.onSurprise());
    this.surprise = surprise;

    const openMap = h('button.landing-open', { type: 'button' }, 'Open the map', h('span', { 'aria-hidden': 'true' }, '→'));
    openMap.addEventListener('click', () => opts.onOpenMap());

    const copy = h(
      'div.landing-copy',
      {},
      h('p.landing-eyebrow.mono', {}, 'True-scale map comparison'),
      h('h1.landing-title', { id: 'landing-title' }, 'How big is ', h('em', {}, 'your'), h('br'), 'city, really?'),
      h(
        'p.landing-lede',
        {},
        'Flat maps stretch everything far from the equator. City Size puts two places side by side at the same real-world scale, with their true outlines.',
      ),
      h(
        'div.landing-step',
        {},
        h('p.landing-step-label.mono', {}, h('span', {}, '01'), ' / Compare'),
        // One card, two rows, like a "from / to" form: each place gets the full width.
        h(
          'div.landing-compare',
          {},
          h('div.landing-field', {}, cityMarker(0), a.el),
          h('div.landing-field', {}, cityMarker(1), b.el),
        ),
        h('div.landing-actions', {}, go, h('span.landing-hint', {}, 'Start typing: cities appear as you type')),
      ),
      h(
        'div.landing-step',
        {},
        h('p.landing-step-label.mono', {}, h('span', {}, '02'), ' / Or try'),
        this.chips,
      ),
    );

    this.el = h(
      'section.landing-page',
      { 'aria-labelledby': 'landing-title', hidden: true },
      h('header.landing-top', {}, h('span.landing-brand', {}, svg(icons.logo), h('span', {}, 'City Size')), openMap),
      h('div.landing-hero', {}, copy, h('div.landing-visual', {}, this.demo.el)),
      h(
        'footer.landing-bottom.mono',
        {},
        h('span', {}, 'Free · no sign-up'),
        h('span', {}, 'OpenStreetMap · Wikidata · Eurostat · US Census · ABS · Statistics Canada · INEGI · IBGE · DANE · Census of India · Copernicus Sentinel-2'),
      ),
    );
  }

  get isOpen(): boolean {
    return !this.el.hidden && !this.el.classList.contains('is-leaving');
  }

  /** `names`: places the visitor chose earlier (empty on a first visit: never a built-in default). */
  show(names: [string | undefined, string | undefined]): void {
    clearTimeout(this.leaveTimer);
    this.el.classList.remove('is-leaving');
    this.opts.searches.forEach((s, i) => s.setValue(names[i] ?? ''));
    // A fresh example each visit, from the ready-made pairs.
    const [example] = samplePairs(1);
    const [a, b] = example.title.split(' vs ');
    this.opts.searches[0].setPlaceholder(`Your city, e.g. ${a}`);
    this.opts.searches[1].setPlaceholder(`Any other city, e.g. ${b}`);
    this.dealChips();
    this.el.hidden = false;
    void this.opts.demoStyle().then((style) => {
      if (this.isOpen) void this.demo.start(style);
    });
    // Start typing straight away on desktop; don't pop a phone keyboard over the page.
    if (matchMedia('(pointer: fine)').matches) this.opts.searches[0].focus(true);
  }

  /** Animate out, then free the demo map. */
  hide(): void {
    if (this.el.hidden || this.el.classList.contains('is-leaving')) return;
    const instant = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.el.classList.add('is-leaving');
    this.leaveTimer = window.setTimeout(
      () => {
        this.el.hidden = true;
        this.el.classList.remove('is-leaving');
        this.demo.stop();
      },
      instant ? 0 : LEAVE_MS,
    );
  }

  /** A fresh random handful of pairs each time the page shows. */
  private dealChips(): void {
    const chips = samplePairs(5).map((pair) => {
      const chip = h('button.landing-chip', { type: 'button' }, pair.title);
      chip.addEventListener('click', () => this.opts.onPair(pair));
      return chip;
    });
    this.chips.replaceChildren(...chips, this.surprise);
  }

  focusSearch(): void {
    this.opts.searches[0].focus();
  }
}
