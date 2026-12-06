import { formatArea, formatRatio } from '../boundary';
import { h, svg } from './dom';
import { icons } from './icons';

export type Side = {
  name: string;
  /** m² */
  area: number;
  /** From Wikidata; otherwise measured from the outline. */
  official: boolean;
};

/** Below this ratio two places read as the same size. */
const SAME_SIZE = 1.05;

/**
 * The answer in one line, above the dock: "Greater Sydney is 3.0× the size of Metro Vancouver",
 * then both areas. Hidden until both panes have a place with an area.
 */
export class ResultBar {
  readonly el: HTMLElement;
  private sentence: HTMLElement;
  private figures: HTMLElement;
  private source: HTMLElement;

  constructor(onFit: () => void) {
    this.sentence = h('p.result-sentence');
    this.figures = h('span.result-figures.mono');
    this.source = h('span.result-source', { tabindex: '0' }, svg(icons.info));
    const fit = h(
      'button.result-fit',
      { type: 'button', 'aria-label': 'Fit both places', 'data-tip': 'Fit both  F', 'data-tip-pos': 'top' },
      svg(icons.fit),
    );
    fit.addEventListener('click', onFit);
    this.el = h(
      'div.result.glass',
      { role: 'status', 'aria-live': 'polite', hidden: true },
      h('div.result-text', {}, this.sentence, h('div.result-meta', {}, this.figures, this.source)),
      fit,
    );
  }

  /** While outlines and areas load: "Measuring Greater Sydney and Metro Vancouver…" */
  loading(names: string[]): void {
    this.el.dataset.state = 'loading';
    this.sentence.replaceChildren(`Measuring ${names.join(' and ')}…`);
    this.figures.textContent = 'Outlines from OpenStreetMap';
    this.el.hidden = false;
  }

  set(a: Side | null, b: Side | null): void {
    delete this.el.dataset.state;
    if (!a || !b) {
      this.el.hidden = true;
      return;
    }
    const [big, small] = a.area >= b.area ? [a, b] : [b, a];
    const ratio = big.area / small.area;
    this.sentence.replaceChildren(
      ...(ratio < SAME_SIZE
        ? [h('strong', {}, a.name), ' and ', h('em', {}, b.name), ' are about the same size']
        : [h('strong', {}, big.name), ' is ', h('strong.result-ratio', {}, formatRatio(ratio)), ' the size of ', h('em', {}, small.name)]),
    );
    const fig = (s: Side) => `${s.official ? '' : '≈ '}${formatArea(s.area)}`;
    this.figures.textContent = `${fig(big)}  ·  ${fig(small)}`;
    const estimated = !big.official || !small.official;
    this.source.dataset.tip = estimated
      ? 'Areas from Wikidata; ≈ measured from the OpenStreetMap outline'
      : 'Official areas from Wikidata · outlines from OpenStreetMap';
    this.source.dataset.tipPos = 'top';
    this.el.hidden = false;
  }
}
