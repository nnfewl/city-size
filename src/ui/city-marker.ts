import { h, svg } from './dom';
import { icons } from './icons';

/** What each pane is called, for screen readers ("Search the first city"). */
export const CITY_NAMES = ['first city', 'second city'] as const;

/**
 * The soft round badge (a map pin) that marks which city a card or field is about: the first city in the
 * accent colour (its outline on the map is orange), the second in neutral grey.
 */
export function cityMarker(index: number): HTMLElement {
  return h(`span.city-marker.${index === 0 ? 'is-own' : 'is-other'}`, { 'aria-hidden': 'true' }, svg(icons.city));
}
