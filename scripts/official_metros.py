"""
Draw metro areas ourselves from their official definitions: a metro area is a list of counties
(or municipalities), so its outline is the union of theirs.

United States: Metropolitan Statistical Areas, US Census Bureau (public domain), 2023:
    the delineation file (which counties make up each metro area)
    https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx
    the cartographic county outlines, trimmed at the shoreline (no lake or sea in Chicago's area)
    https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_county_500k.zip
Populations: Census Bureau metro-area estimates, vintage 2024 (July 1, 2024), states and Puerto Rico:
    https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/metro/totals/cbsa-est2024-alldata.csv
    https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/metro/totals/prc-cbsa-est2024.csv

Also Australia (ABS), Canada (Statistics Canada) and Europe (Eurostat), below. Needs shapely, pyshp
and pyogrio (scripts/requirements.txt).
"""
import csv, io, json, os, re, zipfile
import xml.etree.ElementTree as ET

import shapefile

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
SIMPLIFY_DEG = 0.004  # ~400 m: the light outline, drawn at once (county lines stay recognisable)
FINE_DEG = 0.0003  # ~30 m: the sharp outline, loaded next; about as fine as the sources are drawn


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


def msa_pop(csv_paths):
    """CBSA code → people, July 1, 2024 (Census Bureau metro-area estimates)."""
    out = {}
    for path in csv_paths:
        for r in csv.DictReader(open(path, encoding='latin-1')):
            r = {k.lstrip('\ufeffï»¿'): v for k, v in r.items()}
            if r['LSAD'] == 'Metropolitan Statistical Area':
                out[r['CBSA']] = int(r['POPESTIMATE2024'])
    return out


def census_counties(shp_zip):
    """FIPS (GEOID) → county shape (lng/lat, NAD83 ≈ WGS84 at this scale)."""
    reader = shapefile.Reader(shp_zip)
    geoid = [f[0] for f in reader.fields[1:]].index('GEOID')
    return {sr.record[geoid]: shape(sr.shape.__geo_interface__) for sr in reader.iterShapeRecords()}


def _rings(geom, decimals=3):
    polys = [geom] if isinstance(geom, Polygon) else list(geom.geoms) if isinstance(geom, MultiPolygon) else []
    polys.sort(key=lambda p: -p.area)
    out = []
    for p in polys:
        if p.area < polys[0].area * 0.01:  # islets and slivers
            continue
        rings = [p.exterior, *[h for h in p.interiors if Polygon(h).area > 1e-4]]
        out.append([[(round(x, decimals), round(y, decimals)) for x, y in r.coords] for r in rings])
    return out


def _draw(geom):
    """A shape drawn twice: light (~400 m, 3 decimals) for the first view, sharp (~30 m, 4 decimals ~10 m) next."""
    return {
        'outline': _rings(geom.simplify(SIMPLIFY_DEG, preserve_topology=True)),
        'fine': _rings(geom.simplify(FINE_DEG, preserve_topology=True), 4),
    }


def build_us(xlsx, shp_zip, pop_csvs, min_pop=300_000):
    """US metro areas of min_pop+ people, each drawn as the union of its counties' outlines."""
    msas = us_msas(xlsx)
    pop = msa_pop(pop_csvs)
    counties = census_counties(shp_zip)
    missing = sorted(m['title'] for code, m in msas.items() if code not in pop)
    big = {code: m for code, m in msas.items() if pop.get(code, 0) >= min_pop}
    out, skipped = [], []
    for code, m in big.items():
        parts = [counties.get(f) for f in m['counties']]
        if not all(parts):  # a county we can't draw: drawing the rest would be a wrong outline
            skipped.append(m['title'])
            continue
        union = unary_union([g.buffer(0) for g in parts])
        city = re.split(r'[-,]', m['title'])[0].strip()
        state = m['title'].rsplit(',', 1)[1].strip().split('-')[0]
        out.append({'id': f'M{code}', 'title': m['title'], 'city': city, 'state': state, 'pop': pop[code], **_draw(union)})
    print(f'US: {len(out)} metro areas drawn from Census county outlines; skipped (county outline missing): {skipped}; no population: {missing}')
    return out


# Australia: Greater Capital City Statistical Areas (ABS, ASGS Edition 3, 2021, CC BY 4.0), the
# official whole-city boundaries (Greater Sydney takes in the Blue Mountains):
#     https://www.abs.gov.au/statistics/standards/australian-statistical-geography-standard-asgs/edition-3-july-2021-june-2026/access-and-downloads/digital-boundary-files/GCCSA_2021_AUST_SHP_GDA2020.zip
# Populations: ABS estimated resident population by GCCSA, latest year, from the ABS Data API:
#     https://data.api.abs.gov.au/rest/data/ABS,ABS_ANNUAL_ERP_ASGS2021,/ERP.GCCSA..A?startPeriod=2021&detail=dataonly
#     (Accept: application/vnd.sdmx.data+csv). Ids "M9000" + state code.


def _latest(rows, key, year, value):
    """{key: value of the latest year} from rows of a statistics table."""
    best = {}
    for r in rows:
        if r[value] and (r[key] not in best or r[year] > best[r[key]][0]):
            best[r[key]] = (r[year], int(float(r[value])))
    return {k: v for k, (_, v) in best.items()}


def build_au(shp_zip, erp_csv):
    """The Greater Capital Cities, as the ABS draws them, simplified like the rest."""
    reader = shapefile.Reader(shp_zip)
    names = [f[0] for f in reader.fields[1:]]
    pop = _latest(csv.DictReader(open(erp_csv, encoding='utf-8-sig')), 'ASGS_2021', 'TIME_PERIOD', 'OBS_VALUE')
    out = []
    for sr in reader.iterShapeRecords():
        rec = dict(zip(names, sr.record))
        code = rec['GCC_CODE21']
        if not re.fullmatch(r'\dG[A-Z]{3}', code):  # the capitals, not "rest of the state"
            continue
        geom = shape(sr.shape.__geo_interface__).buffer(0)
        name = rec['GCC_NAME21']
        out.append({'id': f'M9000{rec["STE_CODE21"]}', 'name': name, 'city': name.removeprefix('Greater '), 'pop': pop[code], **_draw(geom)})
    print(f'Australia: {len(out)} Greater Capital City areas')
    return out


# Canada: census metropolitan areas (Statistics Canada, 2021 Census, Open Government Licence -
# Canada), the cartographic edition (trimmed at the shoreline):
#     https://www12.statcan.gc.ca/census-recensement/2021/geo/sip-pis/boundary-limites/files-fichiers/lcma000b21a_e.zip
# A shapefile in Statistics Canada Lambert (EPSG:3347), converted below. Populations: 2021 Census,
# table 98-10-0005 from the Statistics Canada data API (Web Data Service):
#     https://www150.statcan.gc.ca/t1/wds/rest/getFullTableDownloadCSV/98100005/en
# Ids "M8" + CMA code. Vancouver (933) stays Metro Vancouver, the regional district people use.
CA_SKIP = {'933'}
# The city each metro is named after, in English, where the CMA's name isn't just that.
CA_CITY = {'462': 'Montreal', '421': 'Quebec City', '505': 'Ottawa', '541': 'Kitchener', '539': 'St. Catharines'}


def ca_cma_pop(table_zip):
    """CMA code → 2021 Census population (DGUID 2021S0503 + code)."""
    z = zipfile.ZipFile(table_zip)
    rows = csv.reader(io.TextIOWrapper(z.open('98100005.csv'), encoding='utf-8-sig'))
    head = next(rows)
    col = next(i for i, h in enumerate(head) if h.startswith('Population and dwelling counts (13): Population, 2021'))
    return {r[2][-3:]: int(r[col]) for r in rows if len(r) > col and re.fullmatch(r'2021S0503\d{3}', r[2]) and r[col]}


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


def build_ca(shp_zip, table_zip, min_pop=300_000):
    """Canada's census metropolitan areas of 300,000+ people, as Statistics Canada draws them."""
    from shapely.ops import transform

    reader = shapefile.Reader(shp_zip, encoding='latin-1')
    names = [f[0] for f in reader.fields[1:]]
    pop = ca_cma_pop(table_zip)
    keep = {c for c, n in pop.items() if n >= min_pop and c not in CA_SKIP}
    parts = {}
    for sr in reader.iterShapeRecords():
        rec = dict(zip(names, sr.record))
        if rec['CMAUID'] in keep:  # Ottawa - Gatineau comes in two parts, one per province
            geom = transform(lambda xs, ys: tuple(zip(*map(lambert_to_lnglat, xs, ys))), shape(sr.shape.__geo_interface__))
            parts.setdefault(rec['CMAUID'], []).append((rec['CMANAME'], geom.buffer(0)))
    out = []
    for code, pieces in parts.items():
        geom = unary_union([g for _, g in pieces])
        city = CA_CITY.get(code) or pieces[0][0].split(' / ')[0]
        out.append({'id': f'M8{code}', 'city': city, 'pop': pop[code], **_draw(geom)})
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
# Each area's city is found where Eurostat draws it, not by name (Eurostat's names are local,
# "Wien"): its core city (code …C, same number) and that city's population, from
#     https://gisco-services.ec.europa.eu/distribution/v2/urau/geojson/URAU_RG_100K_2024_4326_CITIES.geojson
#     https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/urb_cpop1?format=JSON&indic_ur=DE1001V&lang=EN
# Names given by hand, found by name only (never by size), where neither finds the city: Athens'
# core city holds 2.6M, the municipality 0.64M; the size alone would pick Malta for Valletta and
# a comarca for San Sebastián; "Oldenburg (Oldenburg)".
EU_NAME = {'EL001F': 'Athens', 'BE002F': 'Antwerp', 'MT001F': 'Valletta', 'ES063F': 'San Sebastián', 'DE098F': 'Oldenburg'}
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


def build_eu(fua_geojson, cities_geojson, pop_json, city_pop_json, lau_gpkg=None, min_pop=300_000):
    """Europe's functional urban areas of min_pop+ people, simplified like the rest."""
    import json

    features = json.load(open(fua_geojson, encoding='utf-8'))['features']
    pop = _eurostat_pop(pop_json)
    city_pop = _eurostat_pop(city_pop_json)
    # The core city, a little wider (~2 km) so a city's point on its shore still falls inside.
    cores = {f['properties']['URAU_CODE']: shape(f['geometry']).buffer(0).simplify(SIMPLIFY_DEG).buffer(0.02) for f in json.load(open(cities_geojson, encoding='utf-8'))['features']}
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
        geom = geoms[code]
        core = cores.get(code[:5] + 'C')
        out.append({
            'id': f'M7{cc:03}{code[2:5]}', 'city': EU_NAME.get(code, names[0]), 'names': names, 'country': EU_COUNTRY[pr['CNTR_CODE']],
            'pop': pop[code], **_draw(geom),
            'core': [r[0] for r in _rings(core)] if core else None, 'core_pop': None if code in EU_NAME else city_pop.get(code[:5] + 'C'),
        })
    print(f'Europe: {len(out)} functional urban areas of {min_pop:,}+ people; no population: {unknown}')
    return out


# Thailand: the Bangkok Metropolitan Region (Bangkok and Vicinities: Bangkok and the five provinces
# around it), as the National Statistical Office groups it. Drawn as the union of the six
# provinces' OpenStreetMap boundaries (© OpenStreetMap contributors, ODbL), trimmed to the coast
# (the coastal provinces' OSM boundaries run out into the Gulf; the sea comes from the base map's
# own tiles, scripts/sea-from-tiles.mjs). Population: registered population, 31 Dec 2024,
# Department of Provincial Administration, as printed in the NSO Statistical Yearbook Thailand 2025,
# Table 1.5 ("Bangkok and Vicinities"; the six provinces add up to it):
#     https://www.nso.go.th/public/e-book/Statistical-Yearbook/SYB-2025_webPage/File%20SYB/2025/1/T%201.5%202025.pdf
TH_BMR_OSM = ['R92277', 'R1908815', 'R1908796', 'R1908797', 'R1908788', 'R1908816']  # Bangkok, Samut Prakan, Nonthaburi, Pathum Thani, Nakhon Pathom, Samut Sakhon
TH_BMR_POP = 10_906_861
TH_BMR_BOX = (99.9, 13.1, 101.2, 13.9)  # west, south, east, north: the sea to cut out


def osm_boundary(osm_id, cache, threshold=0.0001):
    """An OSM relation's outline from Nominatim at ~10 m, cached in `cache` (one request a second)."""
    import time
    import urllib.request
    path = os.path.join(cache, f'{osm_id}.json')
    if not os.path.exists(path):
        url = f'https://nominatim.openstreetmap.org/lookup?osm_ids={osm_id}&format=jsonv2&polygon_geojson=1&polygon_threshold={threshold}'
        req = urllib.request.Request(url, headers={'User-Agent': 'city-size-build/0.1 (home-lab)'})
        with urllib.request.urlopen(req, timeout=120) as r, open(path, 'wb') as f:
            f.write(r.read())
        time.sleep(1.1)
    items = json.load(open(path, encoding='utf-8'))
    if not items:
        raise SystemExit(f'{osm_id}: not found on Nominatim')
    return shape(items[0]['geojson']).buffer(0)


def land_only(geom, box, cache, name):
    """`geom` without the sea in `box` (sea polygons from the base map's tiles, cached)."""
    import subprocess
    path = os.path.join(cache, f'sea-{name}.geojson')
    if not os.path.exists(path):
        script = os.path.join(os.path.dirname(__file__), 'sea-from-tiles.mjs')
        subprocess.run(['node', script, *map(str, box), path], check=True, cwd=os.path.join(os.path.dirname(__file__), '..'))
    sea = unary_union([shape(f['geometry']).buffer(0) for f in json.load(open(path, encoding='utf-8'))['features']])
    return geom.difference(sea.buffer(0.0002))  # and the thin slivers along the shore


def bangkok_region(cache):
    os.makedirs(cache, exist_ok=True)
    return land_only(unary_union([osm_boundary(i, cache) for i in TH_BMR_OSM]), TH_BMR_BOX, cache, 'bangkok')


def build_th(cache):
    m = {'id': 'M6764001', 'city': 'Bangkok', 'name': 'Bangkok Metropolitan Region', 'pop': TH_BMR_POP, **_draw(bangkok_region(cache))}
    print('Thailand: the Bangkok Metropolitan Region')
    return [m]
