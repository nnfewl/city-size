// Sea polygons in a box, from the base map's own vector tiles (OpenFreeMap, © OpenStreetMap
// contributors): used to trim provinces whose OSM boundary runs out to sea. Other water classes
// (river, lake) on request, for boundaries drawn out into a wide river.
//   node scripts/sea-from-tiles.mjs west south east north out.geojson [ocean,river,lake]
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { writeFileSync } from 'node:fs';

const [west, south, east, north] = process.argv.slice(2, 6).map(Number);
const out = process.argv[6];
const classes = new Set((process.argv[7] ?? 'ocean').split(','));
const tilejson = await (await fetch('https://tiles.openfreemap.org/planet')).json();
const z = 10; // ~150 m a pixel at the equator: the coast to about a tile pixel
const tx = (lng) => Math.floor(((lng + 180) / 360) * 2 ** z);
const ty = (lat) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};
const features = [];
for (let x = tx(west); x <= tx(east); x++)
  for (let y = ty(north); y <= ty(south); y++) {
    const url = tilejson.tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y);
    const layer = new VectorTile(new PbfReader(new Uint8Array(await (await fetch(url)).arrayBuffer()))).layers.water;
    for (let i = 0; layer && i < layer.length; i++) {
      const f = layer.feature(i);
      if (classes.has(f.properties.class)) features.push(f.toGeoJSON(x, y, z));
    }
  }
writeFileSync(out, JSON.stringify({ type: 'FeatureCollection', features }));
console.log(`${out}: ${features.length} water polygons (${[...classes]})`);
