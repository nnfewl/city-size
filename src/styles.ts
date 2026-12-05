/** Base map styles. This is the only place style URLs live. */

export type StyleId = 'streets';

export const DEFAULT_STYLE: StyleId = 'streets';

const OPENFREEMAP = 'https://tiles.openfreemap.org/styles';

export function styleUrl(_id: StyleId): string {
  return `${OPENFREEMAP}/liberty`;
}
