"""
Draw metro areas ourselves from their official definitions: a metro area is a list of counties
(or municipalities), so its outline is the union of theirs.

United States: Metropolitan Statistical Areas, US Census Bureau (public domain), 2023:
    the delineation file (which counties make up each metro area)
    https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx
    the cartographic county outlines, trimmed at the shoreline (no lake or sea in Chicago's area)
    https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_county_500k.zip
County populations from Wikidata, by FIPS code (cached in the work dir).

Also Australia (ABS), Canada (Statistics Canada) and Europe (Eurostat), below. Needs shapely, pyshp
and pyogrio (scripts/requirements.txt).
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


# Canada: census metropolitan areas (Statistics Canada, 2021 Census, Open Government Licence -
# Canada), the cartographic edition (trimmed at the shoreline):
#     https://www12.statcan.gc.ca/census-recensement/2021/geo/sip-pis/boundary-limites/files-fichiers/lcma000b21a_e.zip
# A shapefile in Statistics Canada Lambert (EPSG:3347), converted below. Populations: 2021 Census.
# Ids "M8" + CMA code.
CA_POP_2021 = {
    '535': 6_202_225,  # Toronto
    '462': 4_291_732,  # Montréal
    '505': 1_488_307,  # Ottawa - Gatineau (both parts)
    '825': 1_481_806,  # Calgary
    '835': 1_418_118,  # Edmonton
    '421': 839_311,  # Québec
    '602': 834_678,  # Winnipeg
    '537': 785_184,  # Hamilton
    '541': 575_847,  # Kitchener - Cambridge - Waterloo
    '555': 543_551,  # London
    '205': 465_703,  # Halifax
    '539': 433_604,  # St. Catharines - Niagara
    '559': 422_630,  # Windsor
    '532': 415_311,  # Oshawa
    '935': 397_237,  # Victoria
    '725': 317_480,  # Saskatoon
}
# Vancouver (933) stays Metro Vancouver, the regional district people use for it.
# The city each metro is named after, in English, where the CMA's name isn't just that.
CA_CITY = {'462': 'Montreal', '421': 'Quebec City', '505': 'Ottawa', '541': 'Kitchener', '539': 'St. Catharines'}


def lambert_to_lnglat(x, y, a=6378137.0, f=1 / 298.257222101, lat1=49.0, lat2=77.0, lat0=63.390675, lon0=-91.866666666666667, x0=6_200_000.0, y0=3_000_000.0):
    """Inverse Lambert conformal conic, two standard parallels, on an ellipsoid (Snyder 1987, 15).
    Defaults: Statistics Canada Lambert, EPSG:3347 (NAD83, GRS80)."""
    import math

    x, y = x - x0, y - y0
    e = math.sqrt(2 * f - f * f)
    m = lambda p: math.cos(p) / math.sqrt(1 - (e * math.sin(p)) ** 2)
    t = lambda p: math.tan(math.pi / 4 - p / 2) / ((1 - e * math.sin(p)) / (1 + e * math.sin(p))) ** (e / 2)
    p1, p2, p0 = map(math.radians, (lat1, lat2, lat0))
    n = (math.log(m(p1)) - math.log(m(p2))) / (math.log(t(p1)) - math.log(t(p2)))
    F = m(p1) / (n * t(p1) ** n)
    rho0 = a * F * t(p0) ** n
    rho = math.copysign(math.hypot(x, rho0 - y), n)
    theta = math.atan2(x, rho0 - y)
    tt = (rho / (a * F)) ** (1 / n)
    lat = math.pi / 2 - 2 * math.atan(tt)
    for _ in range(10):
        lat = math.pi / 2 - 2 * math.atan(tt * ((1 - e * math.sin(lat)) / (1 + e * math.sin(lat))) ** (e / 2))
    return math.degrees(theta / n) + lon0, math.degrees(lat)


def build_ca(shp_zip):
    """Canada's census metropolitan areas of 300,000+ people, as Statistics Canada draws them."""
    from shapely.ops import transform

    reader = shapefile.Reader(shp_zip, encoding='latin-1')
    names = [f[0] for f in reader.fields[1:]]
    parts = {}
    for sr in reader.iterShapeRecords():
        rec = dict(zip(names, sr.record))
        if rec['CMAUID'] in CA_POP_2021:  # Ottawa - Gatineau comes in two parts, one per province
            geom = transform(lambda xs, ys: tuple(zip(*map(lambert_to_lnglat, xs, ys))), shape(sr.shape.__geo_interface__))
            parts.setdefault(rec['CMAUID'], []).append((rec['CMANAME'], geom.buffer(0)))
    out = []
    for code, pieces in parts.items():
        geom = unary_union([g for _, g in pieces]).simplify(SIMPLIFY_DEG, preserve_topology=True)
        city = CA_CITY.get(code) or pieces[0][0].split(' / ')[0]
        out.append({'id': f'M8{code}', 'city': city, 'pop': CA_POP_2021[code], 'outline': _rings(geom)})
    print(f'Canada: {len(out)} census metropolitan areas')
    return out


# Europe: functional urban areas (Eurostat / GISCO Urban Audit 2024, © EuroGeographics for the
# administrative boundaries), the EU-OECD definition: a city and its commuting zone, built from
# whole municipalities, the European counterpart of a US metro area. EU, EFTA, no UK:
#     https://gisco-services.ec.europa.eu/distribution/v2/urau/geojson/URAU_RG_100K_2024_4326_FUA.geojson
# Populations: Eurostat urb_lpop1 (population on 1 January, latest year given):
#     https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/urb_lpop1?format=JSON&indic_ur=DE1001V&lang=EN
# Austria publishes none there, so we count its areas ourselves: the 2024 population of each
# municipality whose centre lies inside (GISCO LAU 2024; matches Eurostat's figures to 0.1%
# where both exist and municipalities are small, as Austria's are):
#     https://gisco-services.ec.europa.eu/distribution/v2/lau/gpkg/LAU_RG_01M_2024_4326.gpkg
# Ids "M7" + country (two letters as 000-675) + the area's number: DE001F (Berlin) → M7081001.
# Names are local ("Wien", "Bruxelles/Brussel"): each finds its city by name or alias.
# English names where the local one finds nothing (Wikidata's local name for Genoa is Ligurian).
EU_NAME = {
    'IT001F': 'Rome', 'EL001F': 'Athens', 'EL002F': 'Thessaloniki', 'NL017F': 'The Hague', 'SE002F': 'Gothenburg', 'DK002F': 'Aarhus',
    'IT006F': 'Genoa', 'IT027F': 'Padua', 'ES008F': 'Las Palmas de Gran Canaria', 'ES010F': 'Palma', 'DE098F': 'Oldenburg',
}
EU_COUNTRY = {
    'AT': 'Austria', 'BE': 'Belgium', 'BG': 'Bulgaria', 'CH': 'Switzerland', 'CY': 'Cyprus', 'CZ': 'Czech Republic',
    'DE': 'Germany', 'DK': 'Denmark', 'EE': 'Estonia', 'EL': 'Greece', 'ES': 'Spain', 'FI': 'Finland', 'FR': 'France',
    'HR': 'Croatia', 'HU': 'Hungary', 'IE': 'Ireland', 'IS': 'Iceland', 'IT': 'Italy', 'LT': 'Lithuania',
    'LU': 'Luxembourg', 'LV': 'Latvia', 'MT': 'Malta', 'NL': 'Netherlands', 'NO': 'Norway', 'PL': 'Poland',
    'PT': 'Portugal', 'RO': 'Romania', 'SE': 'Sweden', 'SI': 'Slovenia', 'SK': 'Slovakia',
}


def _eurostat_pop(pop_json):
    import json

    p = json.load(open(pop_json, encoding='utf-8'))
    cities = p['dimension']['cities']['category']['index']
    times = p['dimension']['time']['category']['index']
    years = sorted(times, key=times.get, reverse=True)
    out = {}
    for code, i in cities.items():
        v = next((p['value'][k] for y in years if (k := str(i * len(times) + times[y])) in p['value']), None)
        if v is not None:
            out[code] = int(v)
    return out


def _lau_pop(lau_gpkg, areas, country):
    """Population of each area, summed from the municipalities whose centre falls inside it."""
    import pyogrio.raw
    from shapely import from_wkb
    from shapely.strtree import STRtree

    meta, _, wkbs, fields = pyogrio.raw.read(lau_gpkg, where=f"CNTR_CODE = '{country}'")
    pops = fields[list(meta['fields']).index('POP_2024')]
    codes = list(areas)
    tree = STRtree([areas[c] for c in codes])
    out = dict.fromkeys(codes, 0)
    for w, pop in zip(wkbs, pops):
        for i in tree.query(from_wkb(w).representative_point(), predicate='within'):
            out[codes[i]] += int(pop or 0)
    return out


def build_eu(fua_geojson, pop_json, lau_gpkg=None, min_pop=300_000):
    """Europe's functional urban areas of min_pop+ people, simplified like the rest."""
    import json

    features = json.load(open(fua_geojson, encoding='utf-8'))['features']
    pop = _eurostat_pop(pop_json)
    geoms = {f['properties']['URAU_CODE']: shape(f['geometry']).buffer(0) for f in features}
    if lau_gpkg:
        for cc in sorted({f['properties']['CNTR_CODE'] for f in features if f['properties']['URAU_CODE'] not in pop}):
            if cc == 'AT':  # the one country with small municipalities and no published figures
                pop.update(_lau_pop(lau_gpkg, {c: g for c, g in geoms.items() if c.startswith(cc)}, cc))
    out, unknown = [], []
    for f in features:
        pr = f['properties']
        code = pr['URAU_CODE']
        if code not in pop:
            unknown.append(code)
            continue
        if pop[code] < min_pop or not re.fullmatch(r'[A-Z]{2}\d{3}F', code):
            continue
        cc = (ord(code[0]) - 65) * 26 + ord(code[1]) - 65
        names = [n.strip() for n in pr['URAU_NAME'].split('/') if n.strip()]
        geom = geoms[code].simplify(SIMPLIFY_DEG, preserve_topology=True)
        out.append({'id': f'M7{cc:03}{code[2:5]}', 'city': EU_NAME.get(code, names[0]), 'names': names, 'country': EU_COUNTRY[pr['CNTR_CODE']], 'pop': pop[code], 'outline': _rings(geom)})
    print(f'Europe: {len(out)} functional urban areas of {min_pop:,}+ people; no population: {unknown}')
    return out
