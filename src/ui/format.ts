/** Human scale readout for metres per pixel. */
export function formatMpp(mpp: number): string {
  if (mpp < 1) return `${mpp.toFixed(2)} m`;
  if (mpp < 100) return `${mpp.toFixed(1)} m`;
  if (mpp < 1000) return `${Math.round(mpp)} m`;
  return `${(mpp / 1000).toFixed(mpp < 10000 ? 2 : 1)} km`;
}

export function formatLatLng([lng, lat]: [number, number]): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${ns}  ${Math.abs(lng).toFixed(4)}° ${ew}`;
}
