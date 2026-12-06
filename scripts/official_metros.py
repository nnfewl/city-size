"""
Draw metro areas ourselves from their official definitions: a metro area is a list of counties
(or municipalities), so its outline is the union of theirs.

United States: Metropolitan Statistical Areas, US Census Bureau delineation file (public domain):
    https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx
County outlines from OpenStreetMap (via Nominatim), matched by FIPS code through Wikidata.

Needs shapely (scripts/requirements.txt). Everything fetched is cached in the work dir.
"""
import csv, json, os, re, time, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

UA = {'User-Agent': 'city-size-build/0.1 (official metros)'}
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
COUNTIES_Q = 'SELECT ?fips ?osm ?pop WHERE { ?c wdt:P882 ?fips ; wdt:P402 ?osm . OPTIONAL { ?c wdt:P1082 ?pop } }'
# Consolidated city-counties: Wikidata links OSM to the city item only (same boundary; checked
# against the relation's nist:fips_code).
COUNTY_OSM_EXTRA = {'08031': 'R1411339', '06075': 'R111968'}  # Denver, San Francisco
COUNTY_POP_EXTRA = {'08031': 715_522, '06075': 873_965}  # 2020 Census
SIMPLIFY_DEG = 0.004  # ~400 m: county lines stay recognisable, files stay small


def _xlsx_rows(path):
    """Rows of the first sheet as {column letter: text}: the standard library reads xlsx fine."""
    z = zipfile.ZipFile(path)
    strings = [''.join(t.text or '' for t in si.iter(f'{{{NS["m"]}}}t')) for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS)]
    for row in ET.fromstring(z.read('xl/worksheets/sheet1.xml')).iter(f'{{{NS["m"]}}}row'):
        vals = {}
        for c in row.findall('m:c', NS):
            v = c.find('m:v', NS)
            if v is not None:
                vals[re.match(r'[A-Z]+', c.get('r')).group()] = strings[int(v.text)] if c.get('t') == 's' else v.text
        yield vals


def us_msas(xlsx):
    """CBSA code → {title, counties: [5-digit FIPS]}, metropolitan areas only."""
    out = {}
    for r in _xlsx_rows(xlsx):
        if r.get('E') != 'Metropolitan Statistical Area':
            continue
        m = out.setdefault(r['A'], {'title': r['D'], 'counties': []})
        m['counties'].append(r['J'].zfill(2) + r['K'].zfill(3))
    return out


def _county_osm(work):
    path = os.path.join(work, 'us-counties.csv')
    if not os.path.exists(path):
        url = 'https://query.wikidata.org/sparql?' + urllib.parse.urlencode({'query': COUNTIES_Q})
        with urllib.request.urlopen(urllib.request.Request(url, headers={**UA, 'Accept': 'text/csv'}), timeout=300) as r:
            open(path, 'wb').write(r.read())
    osm, pop = dict(COUNTY_OSM_EXTRA), dict(COUNTY_POP_EXTRA)
    for r in csv.DictReader(open(path, encoding='utf-8')):
        if r['osm'].isdigit() and re.fullmatch(r'\d{5}', r['fips']):
            osm.setdefault(r['fips'], f"R{r['osm']}")
            if r['pop']:
                pop[r['fips']] = max(pop.get(r['fips'], 0), float(r['pop']))
    return osm, pop


def _outlines(ids, work):
    """OSM relation → GeoJSON geometry, from Nominatim (50 per request, 1 request/second), cached."""
    cache_dir = os.path.join(work, 'osm-outlines')
    os.makedirs(cache_dir, exist_ok=True)
    have = lambda i: os.path.exists(os.path.join(cache_dir, f'{i}.json'))
    missing = [i for i in ids if not have(i)]
    for k in range(0, len(missing), 50):
        batch = missing[k : k + 50]
        url = 'https://nominatim.openstreetmap.org/lookup?' + urllib.parse.urlencode(
            {'osm_ids': ','.join(batch), 'format': 'jsonv2', 'polygon_geojson': 1, 'polygon_threshold': 0.001}
        )
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
            items = json.load(r)
        for it in items:
            if it.get('osm_type') == 'relation':
                json.dump(it.get('geojson'), open(os.path.join(cache_dir, f"R{it['osm_id']}.json"), 'w'))
        for i in batch:  # remember misses too
            if not have(i):
                json.dump(None, open(os.path.join(cache_dir, f'{i}.json'), 'w'))
        time.sleep(1.1)
        print(f'  outlines {min(k + 50, len(missing))}/{len(missing)}', flush=True)
    return {i: json.load(open(os.path.join(cache_dir, f'{i}.json'))) for i in ids}


def _rings(geom):
    polys = [geom] if isinstance(geom, Polygon) else list(geom.geoms) if isinstance(geom, MultiPolygon) else []
    polys.sort(key=lambda p: -p.area)
    out = []
    for p in polys:
        if p.area < polys[0].area * 0.01:  # islets and slivers
            continue
        rings = [p.exterior, *[h for h in p.interiors if Polygon(h).area > 1e-4]]
        out.append([[(round(x, 3), round(y, 3)) for x, y in r.coords] for r in rings])
    return out


def build_us(xlsx, work, min_pop=300_000):
    """US metro areas of min_pop+ people, each drawn as the union of its counties' outlines."""
    msas = us_msas(xlsx)
    osm, pop = _county_osm(work)
    big = {code: m for code, m in msas.items() if sum(pop.get(f, 0) for f in m['counties']) >= min_pop}
    ids = sorted({osm[f] for m in big.values() for f in m['counties'] if f in osm})
    geoms = _outlines(ids, work)
    out, skipped = [], []
    for code, m in big.items():
        parts = [geoms.get(osm.get(f)) for f in m['counties']]
        if not all(parts):  # a county we can't draw: drawing the rest would be a wrong outline
            skipped.append(m['title'])
            continue
        union = unary_union([shape(g).buffer(0) for g in parts]).simplify(SIMPLIFY_DEG, preserve_topology=True)
        city = re.split(r'[-,]', m['title'])[0].strip()
        state = m['title'].rsplit(',', 1)[1].strip().split('-')[0]
        out.append({'id': f'M{code}', 'title': m['title'], 'city': city, 'state': state, 'pop': int(sum(pop.get(f, 0) for f in m['counties'])), 'outline': _rings(union)})
    print(f'US: {len(out)} metro areas drawn from {len(ids)} county outlines; skipped (county outline missing): {skipped}')
    return out
