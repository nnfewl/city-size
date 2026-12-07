#!/usr/bin/env python3
"""
Write src/data/demo-outlines.ts: the landing demo's whole-city outlines, drawn as sharply as the
app draws them.

- OpenStreetMap boundaries (© OpenStreetMap contributors, ODbL), fetched from Nominatim at ~10 m;
  the Bangkok Metropolitan Region is the union of Bangkok and its five neighbouring provinces,
  as Thailand's planning board defines it, trimmed to the coast (its provinces' OSM boundaries
  run out into the Gulf; the sea comes from the base map's tiles, sea-from-tiles.mjs).
- Berlin, Edmonton and Calgary: our sharp drawn metro areas (src/data/urban-fine/, built by
  build-places.py from Eurostat and Statistics Canada).

Each city keeps its largest polygon (the demo draws one ring), simplified to ~50 m with
coordinates to ~10 m: smooth at any size the demo shows it.

    python3 -I scripts/build-demo-outlines.py [cache dir]
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

ROOT = os.path.join(os.path.dirname(__file__), '..')
OUT = os.path.join(ROOT, 'src/data/demo-outlines.ts')
FINE = os.path.join(ROOT, 'src/data/urban-fine')
UA = 'city-size-build/0.1 (home-lab)'
FETCH_DEG = 0.0001  # ~10 m from Nominatim
SIMPLIFY_DEG = 0.0005  # ~50 m in the file: finer can't be seen at the demo's size (150-250 m a pixel)

# variable, name shown, source: OSM relation ids (unioned) or a drawn metro id.
CITIES = [
    ('moscow', 'Moscow', ['R102269']),
    ('berlin', 'Berlin metro area', 'M7082001'),
    ('kyiv', 'Kyiv', ['R421866']),
    ('edmonton', 'Edmonton metro area', 'M8835'),
    ('calgary', 'Calgary metro area', 'M8825'),
    ('london', 'Greater London', ['R175342']),
    ('manchester', 'Greater Manchester', ['R88084']),
    ('bangkok', 'Bangkok Metropolitan Region', ['R92277', 'R1908796', 'R1908797', 'R1908815', 'R1908816', 'R1908788']),
    ('mexicoCity', 'Greater Mexico City', ['R16948653']),
    ('mumbai', 'Mumbai Metropolitan Region', ['R13312356']),
    ('saoPaulo', 'Greater São Paulo', ['R2661855']),
    ('lima', 'Lima Metropolitan Area', ['R12933390']),
    ('manila', 'Metro Manila', ['R147488']),
    ('rio', 'Greater Rio de Janeiro', ['R10588599']),
]

# Regions whose OSM boundary runs out to sea, trimmed to the coast (west, south, east, north).
SEA = {'bangkok': (99.9, 13.1, 101.2, 13.9)}

PAIRS = [('moscow', 'mexicoCity'), ('berlin', 'bangkok'), ('london', 'mumbai'), ('edmonton', 'saoPaulo'),
         ('manchester', 'lima'), ('calgary', 'manila'), ('kyiv', 'rio')]


def osm_shape(osm_id, cache):
    """One OSM relation's outline at ~10 m, cached on disk (Nominatim: one request a second)."""
    path = os.path.join(cache, f'{osm_id}.json')
    if not os.path.exists(path):
        url = f'https://nominatim.openstreetmap.org/lookup?osm_ids={osm_id}&format=jsonv2&polygon_geojson=1&polygon_threshold={FETCH_DEG}'
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=120) as r:
            data = r.read()
        with open(path, 'wb') as f:
            f.write(data)
        time.sleep(1.1)
    items = json.load(open(path, encoding='utf-8'))
    if not items:
        sys.exit(f'{osm_id}: not found')
    return shape(items[0]['geojson']).buffer(0)


def drawn_shape(metro_id):
    rings = json.load(open(os.path.join(FINE, f'{metro_id}.json'), encoding='utf-8'))
    return unary_union([Polygon(p[0], p[1:]) for p in rings]).buffer(0)


def without_sea(geom, var, cache):
    """Cut the sea out, with sea polygons from the base map's tiles (sea-from-tiles.mjs)."""
    path = os.path.join(cache, f'sea-{var}.geojson')
    if not os.path.exists(path):
        subprocess.run(['node', os.path.join(ROOT, 'scripts/sea-from-tiles.mjs'), *map(str, SEA[var]), path], check=True, cwd=ROOT)
    sea = unary_union([shape(f['geometry']).buffer(0) for f in json.load(open(path, encoding='utf-8'))['features']])
    return geom.difference(sea.buffer(0.0002))  # and the thin slivers along the shore


def largest_ring(geom):
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else [geom]
    main = max(polys, key=lambda p: p.area).simplify(SIMPLIFY_DEG, preserve_topology=True)
    return [[round(x, 4), round(y, 4)] for x, y in main.exterior.coords]


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.cache', 'demo-osm')
    os.makedirs(cache, exist_ok=True)
    lines = []
    for var, name, source in CITIES:
        geom = drawn_shape(source) if isinstance(source, str) else unary_union([osm_shape(i, cache) for i in source])
        if var in SEA:
            geom = without_sea(geom, var, cache)
        ring = largest_ring(geom)
        print(f'{name}: {len(ring)} points')
        lines.append(f'const {var}: DemoCity = {{ name: {json.dumps(name, ensure_ascii=False)}, outline: {json.dumps(ring, separators=(",", ":"))} }};')
    pairs = '\n'.join(f'  [{a}, {b}],' for a, b in PAIRS)
    out = f'''/**
 * Whole-city outlines for the landing demo: the city people mean (Greater London, Greater
 * Mexico City), never just its historic core. From OpenStreetMap (© OpenStreetMap contributors,
 * ODbL) via Nominatim (Bangkok: the Bangkok Metropolitan Region, Bangkok and its five neighbouring
 * provinces, trimmed to the coast); Berlin, Edmonton and Calgary from our drawn metro areas.
 * The largest polygon, at ~50 m. Areas are measured from these outlines (src/ui/true-scale-demo.ts),
 * like everywhere else. Generated by scripts/build-demo-outlines.py; loaded on demand. [lng, lat].
 */
import type {{ LngLat }} from '../state';

export type DemoCity = {{ name: string; outline: LngLat[] }};

{chr(10).join(lines)}

/** Each pair: a far-north city (which Mercator inflates) and one near the equator. */
export const DEMO_PAIRS: readonly [north: DemoCity, south: DemoCity][] = [
{pairs}
];
'''
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(out)
    print(f'{OUT}: {len(out) // 1024} KB')


if __name__ == '__main__':
    main()
