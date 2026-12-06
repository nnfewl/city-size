"""
Draw metro areas ourselves from their official definitions: a metro area is a list of counties
(or municipalities), so its outline is the union of theirs.

United States: Metropolitan Statistical Areas, US Census Bureau (public domain), 2023:
    the delineation file (which counties make up each metro area)
    https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx
    the cartographic county outlines, trimmed at the shoreline (no lake or sea in Chicago's area)
    https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_county_500k.zip
County populations from Wikidata, by FIPS code (cached in the work dir).

Needs shapely and pyshp (scripts/requirements.txt).
"""
import csv, os, re, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET

import shapefile

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

UA = {'User-Agent': 'city-size-build/0.1 (official metros)'}
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
COUNTIES_Q = 'SELECT ?fips ?osm ?pop WHERE { ?c wdt:P882 ?fips ; wdt:P402 ?osm . OPTIONAL { ?c wdt:P1082 ?pop } }'
# Consolidated city-counties Wikidata gives no population under the county's FIPS code.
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


def _county_pop(work):
    path = os.path.join(work, 'us-counties.csv')
    if not os.path.exists(path):
        url = 'https://query.wikidata.org/sparql?' + urllib.parse.urlencode({'query': COUNTIES_Q})
        with urllib.request.urlopen(urllib.request.Request(url, headers={**UA, 'Accept': 'text/csv'}), timeout=300) as r:
            open(path, 'wb').write(r.read())
    pop = dict(COUNTY_POP_EXTRA)
    for r in csv.DictReader(open(path, encoding='utf-8')):
        if re.fullmatch(r'\d{5}', r['fips']) and r['pop']:
            pop[r['fips']] = max(pop.get(r['fips'], 0), float(r['pop']))
    return pop


def census_counties(shp_zip):
    """FIPS (GEOID) → county shape (lng/lat, NAD83 ≈ WGS84 at this scale)."""
    reader = shapefile.Reader(shp_zip)
    geoid = [f[0] for f in reader.fields[1:]].index('GEOID')
    return {sr.record[geoid]: shape(sr.shape.__geo_interface__) for sr in reader.iterShapeRecords()}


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


def build_us(xlsx, shp_zip, work, min_pop=300_000):
    """US metro areas of min_pop+ people, each drawn as the union of its counties' outlines."""
    msas = us_msas(xlsx)
    pop = _county_pop(work)
    counties = census_counties(shp_zip)
    big = {code: m for code, m in msas.items() if sum(pop.get(f, 0) for f in m['counties']) >= min_pop}
    out, skipped = [], []
    for code, m in big.items():
        parts = [counties.get(f) for f in m['counties']]
        if not all(parts):  # a county we can't draw: drawing the rest would be a wrong outline
            skipped.append(m['title'])
            continue
        union = unary_union([g.buffer(0) for g in parts]).simplify(SIMPLIFY_DEG, preserve_topology=True)
        city = re.split(r'[-,]', m['title'])[0].strip()
        state = m['title'].rsplit(',', 1)[1].strip().split('-')[0]
        out.append({'id': f'M{code}', 'title': m['title'], 'city': city, 'state': state, 'pop': int(sum(pop.get(f, 0) for f in m['counties'])), 'outline': _rings(union)})
    print(f'US: {len(out)} metro areas drawn from Census county outlines; skipped (county missing): {skipped}')
    return out


# Australia: Greater Capital City Statistical Areas (ABS, ASGS Edition 3, 2021, CC BY 4.0), the
# official whole-city boundaries (Greater Sydney takes in the Blue Mountains):
#     https://www.abs.gov.au/statistics/standards/australian-statistical-geography-standard-asgs/edition-3-july-2021-june-2026/access-and-downloads/digital-boundary-files/GCCSA_2021_AUST_SHP_GDA2020.zip
# Populations: 2021 Census usual residents, by GCCSA (ABS). Ids "M9000" + state code.
AU_POP_2021 = {
    '1GSYD': 5_231_147,
    '2GMEL': 4_917_750,
    '3GBRI': 2_526_238,
    '4GADE': 1_387_290,
    '5GPER': 2_116_647,
    '6GHOB': 247_068,
    '7GDAR': 139_902,
}


def build_au(shp_zip):
    """The Greater Capital Cities, as the ABS draws them, simplified like the rest."""
    reader = shapefile.Reader(shp_zip)
    names = [f[0] for f in reader.fields[1:]]
    out = []
    for sr in reader.iterShapeRecords():
        rec = dict(zip(names, sr.record))
        code = rec['GCC_CODE21']
        if code not in AU_POP_2021:
            continue
        geom = shape(sr.shape.__geo_interface__).buffer(0).simplify(SIMPLIFY_DEG, preserve_topology=True)
        name = rec['GCC_NAME21']
        out.append({'id': f'M9000{rec["STE_CODE21"]}', 'name': name, 'city': name.removeprefix('Greater '), 'pop': AU_POP_2021[code], 'outline': _rings(geom)})
    print(f'Australia: {len(out)} Greater Capital City areas')
    return out
