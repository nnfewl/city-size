/**
 * The walkthrough's steps: every feature, in the order you'd want them, each with something to
 * try. The words follow what's on screen (the two places' names, the answer, the platform's keys).
 */
import type { Store, ViewState } from './state';
import type { Step } from './ui/tour';

export type TourContext = {
  store: Store;
  /** Pane cards (name, search, home) and the map areas. */
  plates: HTMLElement[];
  panes: HTMLElement[];
  result: HTMLElement;
  hinge: HTMLElement;
  styles: HTMLElement;
  rings: HTMLElement;
  outlines: HTMLElement;
  layout: HTMLElement;
  scale: HTMLElement;
  /** The other place's dashed shape in the first pane, on screen; null if there isn't one. */
  ghostRect: () => DOMRect | null;
  /** The two places' names, once both have outlines. */
  names: () => [string, string] | null;
};

/** Call `done` the first time `test(state, stateAtStart)` holds. */
const watchStore =
  (store: Store, test: (s: ViewState, start: ViewState) => boolean) =>
  (done: () => void): (() => void) => {
    const start = store.state;
    return store.subscribe((s) => test(s, start) && done());
  };

const union = (...els: HTMLElement[]): DOMRect => {
  const rs = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width);
  if (!rs.length) return new DOMRect();
  const x = Math.min(...rs.map((r) => r.left));
  const y = Math.min(...rs.map((r) => r.top));
  return new DOMRect(x, y, Math.max(...rs.map((r) => r.right)) - x, Math.max(...rs.map((r) => r.bottom)) - y);
};

const osmOf = (s: ViewState) => s.panes.map((p) => p.label?.osm ?? '');
const touch = () => matchMedia('(pointer: coarse)').matches;

export function tourSteps(c: TourContext): Step[] {
  const { store } = c;
  const both = () => !!c.names();
  const [A, B] = [() => c.names()?.[0] ?? 'this place', () => c.names()?.[1] ?? 'the other place'];
  return [
    {
      id: 'welcome',
      title: 'Every place at its true size',
      body: 'Most maps stretch things: Greenland looks as big as Africa, but Africa is 14 times bigger. Here both maps share one true scale, so if a place looks bigger, it is bigger. This tour takes about a minute, and you try each thing as you go.',
    },
    {
      id: 'search',
      target: () => c.plates[0],
      side: 'right',
      title: 'Pick any two places',
      body: 'Each map has its own search: a city, region, country or address. “London” gives you all of Greater London and “Los Angeles” the whole metro area, the places people actually mean. Press {{/}} to search the left map, {{?}} the right.',
      task: {
        label: 'search for a place and pick it, on either map',
        watch: watchStore(store, (s, start) => osmOf(s).join() !== osmOf(start).join()),
      },
    },
    {
      id: 'answer',
      when: both,
      target: () => c.result,
      side: 'top',
      title: 'The answer',
      body: () =>
        `This line compares ${A()} with ${B()}. Every area is measured from the outline drawn on the map, so the numbers always match the shapes. The frame button, or {{F}}, fits both places on screen.`,
    },
    {
      id: 'drag',
      when: () => both() && !!c.ghostRect(),
      target: () => c.ghostRect(),
      hint: 'drag',
      side: 'right',
      title: () => `${B()}, moved here`,
      body: () =>
        `The dashed shape is ${B()} placed over ${A()}, at its real ground size. It's yours to move: grab it and drag it over a neighbourhood you know.`,
      task: {
        label: 'drag the dashed shape',
        watch: watchStore(store, (s, start) => s.layout === 'free' && (s.free.dx !== start.free.dx || s.free.dy !== start.free.dy)),
      },
    },
    {
      id: 'turn',
      when: () => both() && !!c.ghostRect(),
      target: () => c.ghostRect(),
      hint: 'turn',
      side: 'right',
      title: 'Turn it to compare',
      body: () =>
        touch()
          ? 'Press {{[}} and {{]}} on a keyboard to turn it; it keeps its size and shape.'
          : 'Hold {{Shift}} and drag to turn it, or press {{[}} and {{]}} (5° at a time; with {{Shift}}, 15°). It keeps its size and shape.',
      task: {
        label: 'turn the shape',
        watch: watchStore(store, (s, start) => s.free.rot !== start.free.rot),
      },
    },
    {
      id: 'layout',
      when: both,
      target: () => c.layout,
      side: 'top',
      title: 'Lay them out your way',
      body: '{{B}} best overlap moves it to share the most ground. {{C}} puts middle on middle, {{S}} places them side by side, and {{D}} is free, where you dragged it. {{M}} steps through all four, and {{0}} snaps back.',
      task: {
        label: 'press {{S}} for side by side, or pick it from this menu',
        watch: watchStore(store, (s) => s.layout === 'side'),
      },
    },
    {
      id: 'scale',
      target: () => union(...c.panes),
      side: 'bottom',
      title: 'One scale, two maps',
      body: () =>
        `Zoom either map${touch() ? ' with two fingers' : ' (scroll, or use + and −)'} and the other follows, so a kilometre is the same length on both. The readout at the bottom says how much ground one pixel covers.`,
      task: {
        label: 'zoom in or out',
        watch: watchStore(store, (s, start) => Math.abs(Math.log(s.metersPerPixel / start.metersPerPixel)) > 0.15),
      },
    },
    {
      id: 'hinge',
      target: () => c.hinge,
      side: 'right',
      title: 'Link and swap',
      body: 'While linked, dragging one map pans both, so you walk the two places side by side. {{L}} unlinks them to explore each on its own (the scale stays shared). {{X}} swaps the two places.',
      task: {
        label: 'swap the places',
        watch: watchStore(store, (s, start) => {
          const [a, b] = osmOf(start);
          const [x, y] = osmOf(s);
          return a !== b && x === b && y === a;
        }),
      },
    },
    {
      id: 'styles',
      target: () => c.styles,
      side: 'top',
      title: 'See it differently',
      body: 'Streets, light, dark, satellite and terrain, on keys {{1}} to {{5}}. Satellite shows the newest cloud-free Sentinel-2 image of each place, with its date.',
      task: {
        label: 'switch the map style',
        watch: watchStore(store, (s, start) => s.styleId !== start.styleId),
      },
    },
    {
      id: 'overlays',
      target: () => union(c.rings, c.outlines),
      side: 'top',
      title: 'Rings and outlines',
      body: '{{R}} shows distance rings around each map’s centre (10, 20, 50 km and so on, as you zoom), a quick ruler for commutes. {{O}} hides the outlines and the answer when you just want the maps.',
      task: {
        label: 'turn the rings on or off',
        watch: watchStore(store, (s, start) => s.rings !== start.rings),
      },
    },
    {
      id: 'home',
      target: () => c.plates[0].querySelector('.home-menu') ?? c.plates[0],
      side: 'right',
      title: 'Bring your home along',
      body: 'Set a home on either map with the house button. {{H}} sends both maps home, so you can lay anywhere in the world over where you live. Homes stay on this device.',
    },
    {
      id: 'done',
      title: 'You’re all set',
      body: 'Try your own city against somewhere you’ve always wondered about. To see this tour again, press {{T}} or use the help button in the bottom bar.',
    },
  ];
}
