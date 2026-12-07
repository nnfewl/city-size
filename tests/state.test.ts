import { describe, expect, it } from 'vitest';
import { formatHash, parseHash, type ViewState } from '../src/state';
import { isStyleId } from '../src/styles';

const DEFAULTS: ViewState = {
  metersPerPixel: 126.934,
  linked: true,
  styleId: 'streets',
  rings: true,
  outlines: true,
  layout: 'overlap',
  free: { dx: 0, dy: 0, rot: 0 },
  panes: [
    { center: [151.2093, -33.8688], label: { name: 'Sydney', detail: 'New South Wales, Australia' } },
    { center: [-123.1207, 49.2827], label: { name: 'Vancouver' } },
  ],
};

const parse = (h: string) => parseHash(h, DEFAULTS, isStyleId);

describe('URL hash', () => {
  it('parses the spec example', () => {
    const s = parse('#v=1&s=streets&mpp=126.93&a=-33.86880,151.20930&b=49.28270,-123.12070&l=1');
    expect(s.metersPerPixel).toBe(126.93);
    expect(s.panes[0].center).toEqual([151.2093, -33.8688]);
    expect(s.panes[1].center).toEqual([-123.1207, 49.2827]);
    expect(s.linked).toBe(true);
    expect(s.styleId).toBe('streets');
  });

  it('round-trips state, including labels with special characters', () => {
    const state: ViewState = {
      ...DEFAULTS,
      metersPerPixel: 0.2345678,
      linked: false,
      rings: false,
      outlines: false,
      panes: [
        { center: [10.75222, 59.91387], label: { name: 'Oslo & Co', detail: 'Norway', anchor: [10.7522, 59.9139], osm: 'R406091' } },
        { center: [-78.46784, -0.18065] },
      ],
    };
    const back = parse(formatHash(state));
    expect(back.metersPerPixel).toBeCloseTo(0.234568, 6);
    expect(back.linked).toBe(false);
    expect(back.rings).toBe(false);
    expect(back.outlines).toBe(false);
    expect(back.panes[0].center).toEqual([10.75222, 59.91387]);
    expect(back.panes[0].label).toEqual({ name: 'Oslo & Co', detail: 'Norway', anchor: [10.7522, 59.9139], osm: 'R406091' });
    expect(back.panes[1].label).toBeUndefined();
  });

  it('keeps the layout, and a free layout\'s drag and turn', () => {
    const back = parse(formatHash({ ...DEFAULTS, layout: 'free', free: { dx: 1234.4, dy: -56.6, rot: 22.53 } }));
    expect(back.layout).toBe('free');
    expect(back.free).toEqual({ dx: 1234, dy: -57, rot: 22.5 });
    expect(parse(formatHash({ ...DEFAULTS, layout: 'side' })).layout).toBe('side');
    expect(formatHash(DEFAULTS)).not.toContain('lo=');
    expect(parse('#v=1&lo=sideways&fp=1,2').layout).toBe('overlap');
  });

  it('falls back to defaults for invalid or missing values', () => {
    const s = parse('#v=1&s=neon&mpp=-4&a=999,1&l=maybe');
    expect(s.styleId).toBe('streets');
    expect(s.metersPerPixel).toBe(126.934);
    expect(s.panes[0]).toEqual(DEFAULTS.panes[0]);
    expect(s.panes[1]).toEqual(DEFAULTS.panes[1]);
    expect(s.linked).toBe(true);
  });

  it('reads labels with or without detail and anchor', () => {
    expect(parse('#v=1&a=1,2&an=Here').panes[0].label).toEqual({ name: 'Here', detail: undefined });
    expect(parse('#v=1&a=1,2&an=Here||1.5,2.5').panes[0].label).toEqual({ name: 'Here', detail: undefined, anchor: [2.5, 1.5] });
    expect(parse('#v=1&a=1,2&an=Here|There|bogus').panes[0].label).toEqual({ name: 'Here', detail: 'There' });
    // A metro area from the bundled GHSL data survives a shared link.
    expect(parse('#v=1&a=1,2&an=Los%20Angeles%20metro%20area||34.05,-118.24|U8487').panes[0].label?.osm).toBe('U8487');
    expect(parse('#v=1&a=1,2&an=Here|||R42').panes[0].label).toEqual({ name: 'Here', detail: undefined, osm: 'R42' });
    expect(parse('#v=1&a=1,2&an=Here|||N42').panes[0].label?.osm).toBeUndefined();
  });

  it('ignores hashes without the version marker', () => {
    expect(parse('#mpp=5')).toBe(DEFAULTS);
    expect(parse('')).toBe(DEFAULTS);
  });
});
