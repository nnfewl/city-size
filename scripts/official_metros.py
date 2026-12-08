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
import csv, io, json, os, re, unicodedata, zipfile
import xml.etree.ElementTree as ET

import shapefile

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
SIMPLIFY_DEG = 0.004  # ~400 m: the light outline, drawn at once (county lines stay recognisable)
FINE_DEG = 0.0003  # ~30 m: the sharp outline, loaded next; about as fine as the sources are drawn


def _xlsx_rows(path, sheet=1):
    """Rows of a sheet (the first by default) as {column letter: text}: the standard library reads xlsx fine."""
    z = zipfile.ZipFile(path)
    strings = [''.join(t.text or '' for t in si.iter(f'{{{NS["m"]}}}t')) for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS)]
    for row in ET.fromstring(z.read(f'xl/worksheets/sheet{sheet}.xml')).iter(f'{{{NS["m"]}}}row'):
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


# Whole cities that statistics offices define as a group of provinces or districts, drawn as the
# union of those parts' OpenStreetMap boundaries (© OpenStreetMap contributors, ODbL), trimmed to
# the coast where the coastal parts' OSM boundaries run out to sea (the sea comes from the base
# map's own tiles, scripts/sea-from-tiles.mjs). Ids "M6" + the country's ISO numeric code + "001".
#
# - Bangkok Metropolitan Region ("Bangkok and Vicinities": Bangkok and the five provinces around
#   it), as Thailand's National Statistical Office groups it. Registered population, 31 Dec 2024,
#   Department of Provincial Administration, NSO Statistical Yearbook Thailand 2025, Table 1.5:
#     https://www.nso.go.th/public/e-book/Statistical-Yearbook/SYB-2025_webPage/File%20SYB/2025/1/T%201.5%202025.pdf
# - Greater Tokyo, the Tokyo area (東京圏: Tokyo, Kanagawa, Saitama, Chiba) of Japan's government
#   statistics. Population estimates, 1 Oct 2024, Statistics Bureau of Japan, Table 2 (第2表),
#   total population in thousands (14,178 + 9,225 + 7,332 + 6,251):
#     https://www.stat.go.jp/data/jinsui/2024np/zuhyou/05k2024-2.xlsx
#   Tokyo's outlying islands (Izu, Ogasawara; under 3% of its people) are left out, so the shape
#   is the contiguous city.
# - Greater Osaka (大阪圏: Osaka, Hyogo, Kyoto, Nara) and Greater Nagoya (名古屋圏: Aichi, Gifu,
#   Mie): the other two of the three metropolitan areas (三大都市圏) as the Statistics Bureau
#   defines them (https://www.stat.go.jp/data/idou/qa-1.htm). Population: the same Table 2, in
#   thousands (8,757 + 5,337 + 2,520 + 1,285; 7,460 + 1,916 + 1,711).
# - Greater Buenos Aires (Gran Buenos Aires): the Autonomous City and the 24 partidos around it,
#   as INDEC defines it. Census 2022, final results: Cuadro 1.1 (the City, 3,121,707) and
#   Cuadro 1.2 ("24 Partidos del Gran Buenos Aires", 10,849,398):
#     https://www.indec.gob.ar/ftp/cuadros/poblacion/c2022_caba_est_c1_1.xlsx
#     https://www.indec.gob.ar/ftp/cuadros/poblacion/c2022_bsas_est_c1_2.xlsx
#   The partidos of San Fernando and Tigre take in the Paraná Delta's islands, which are kept (they
#   are part of the definition); the rivers' water between them is cut out like the sea.
# - Seoul Capital Area (수도권: Seoul, Incheon, Gyeonggi), as Korean law and statistics define it.
#   Resident registration population, end of December 2025, Ministry of the Interior and Safety
#   (9,299,548 + 3,051,961 + 13,730,135; Korean citizens, not foreign residents):
#     https://jumin.mois.go.kr/
#   Incheon's islands out in the Yellow Sea (Baengnyeong, Yeonpyeong, Deokjeok) are left out.
# - Taipei–Keelung metropolitan area (臺北基隆都會區: Taipei, New Taipei, Keelung), as Taiwan's
#   statistics office (DGBAS) defines it. Household registration, end of December 2025, Ministry
#   of the Interior, open data ODRP013 summed over villages (2,439,507 + 4,044,831 + 359,836):
#     https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP013/11412
#   Keelung's islets far out to sea (Pengjia, Mianhua, Huaping) are left out.
# - England's metropolitan counties, the conurbations around its big regional cities (West
#   Midlands, West Yorkshire, Merseyside, South Yorkshire, Tyne and Wear; Greater Manchester is in
#   metros.json), from their ceremonial-county boundaries in OSM, which are the metropolitan
#   counties. Population: ONS mid-2025 estimates, table MYE2 (Persons):
#     https://www.ons.gov.uk/peoplepopulationandcommunity/populationandmigration/populationestimates/datasets/estimatesofthepopulationforenglandandwales
#   Merseyside and Tyne and Wear trimmed to the coast (their boundaries take in the Mersey and Dee
#   estuaries and the sea).
OSM_REGIONS = [
    {
        'id': 'M6764001', 'city': 'Bangkok', 'name': 'Bangkok Metropolitan Region', 'country': 'Thailand', 'pop': 10_906_861,
        # Bangkok, Samut Prakan, Nonthaburi, Pathum Thani, Nakhon Pathom, Samut Sakhon
        'osm': ['R92277', 'R1908815', 'R1908796', 'R1908797', 'R1908788', 'R1908816'],
        'sea': (99.9, 13.1, 101.2, 13.9),  # west, south, east, north: where to cut out the sea
    },
    {
        'id': 'M6392001', 'city': 'Tokyo', 'name': 'Greater Tokyo', 'country': 'Japan', 'pop': 36_986_000,
        'osm': ['R1543125', 'R2689487', 'R1768185', 'R2679957'],  # Tokyo, Kanagawa, Saitama, Chiba
        'sea': (138.9, 34.85, 141.0, 35.95),
        'keep': (138.5, 34.85, 141.5, 36.5),  # the mainland: not Tokyo's islands far to the south
    },
    {
        'id': 'M6392002', 'city': 'Osaka', 'name': 'Greater Osaka', 'country': 'Japan', 'pop': 17_899_000,
        'names': ['大阪圏'], 'local': '大阪圏',
        'osm': ['R341906', 'R356912', 'R2137477', 'R358631'],  # Osaka, Hyogo, Kyoto, Nara
        'sea': (134.2, 34.1, 135.55, 35.85),  # Osaka Bay, the Harima Sea and the Sea of Japan coast
    },
    {
        'id': 'M6392003', 'city': 'Nagoya', 'name': 'Greater Nagoya', 'country': 'Japan', 'pop': 11_087_000,
        'names': ['名古屋圏', 'Chūkyō'], 'local': '名古屋圏',
        'osm': ['R3560336', 'R760746', 'R812190'],  # Aichi, Gifu, Mie
        'sea': (135.8, 33.7, 137.5, 35.2),  # Ise and Mikawa bays, Mie's Pacific coast
    },
    {
        'id': 'M6032001', 'city': 'Buenos Aires', 'name': 'Greater Buenos Aires', 'country': 'Argentina', 'pop': 3_121_707 + 10_849_398,
        'osm': [
            'R1224652',  # Ciudad Autónoma de Buenos Aires
            # the 24 partidos: Almirante Brown, Avellaneda, Berazategui, Esteban Echeverría, Ezeiza,
            # Florencio Varela, General San Martín, Hurlingham, Ituzaingó, José C. Paz, La Matanza,
            # Lanús, Lomas de Zamora, Malvinas Argentinas, Merlo, Moreno, Morón, Quilmes,
            # San Fernando, San Isidro, San Miguel, Tigre, Tres de Febrero, Vicente López
            'R2402606', 'R2146109', 'R2345171', 'R2401204', 'R2447377', 'R2404193', 'R1719022', 'R2026612',
            'R2018776', 'R2430431', 'R1749088', 'R1421519', 'R2400639', 'R2430452', 'R2431612', 'R2431386',
            'R1767342', 'R2068012', 'R2443418', 'R1769044', 'R2430369', 'R2411762', 'R1767378', 'R2752665',
        ],
        # the Río de la Plata, and the Paraná's channels: San Fernando's and Tigre's OSM boundaries
        # take in the delta's water, about 500 km² of it
        'sea': (-58.95, -35.0, -57.9, -34.0),
        'water': ('ocean', 'river', 'lake'),
    },
    {
        'id': 'M6410001', 'city': 'Seoul', 'name': 'Seoul Capital Area', 'country': 'South Korea', 'pop': 9_299_548 + 3_051_961 + 13_730_135,
        'osm': ['R2297418', 'R2297419', 'R2306392'],  # Seoul, Incheon, Gyeonggi
        'sea': (125.9, 36.85, 127.0, 37.85),
        'keep': (126.3, 36.8, 128.0, 38.4),
    },
    {
        'id': 'M6158001', 'city': 'Taipei', 'name': 'Greater Taipei', 'country': 'Taiwan', 'pop': 2_439_507 + 4_044_831 + 359_836,
        'osm': ['R1293250', 'R1527220', 'R1296154'],  # Taipei, New Taipei, Keelung
        'sea': (121.2, 24.85, 122.1, 25.4),
        'keep': (121.2, 24.6, 122.0, 25.35),
    },
    {
        'id': 'M6826001', 'city': 'Birmingham', 'name': 'West Midlands county', 'country': 'United Kingdom', 'pop': 3_027_190,
        'names': ['West Midlands (Met County)'], 'osm': ['R57517'],
    },
    {
        'id': 'M6826002', 'city': 'Leeds', 'name': 'West Yorkshire', 'country': 'United Kingdom', 'pop': 2_424_324,
        'osm': ['R88079'],
    },
    {
        'id': 'M6826003', 'city': 'Liverpool', 'name': 'Merseyside', 'country': 'United Kingdom', 'pop': 1_479_007,
        'osm': ['R147564'], 'sea': (-3.25, 53.28, -2.7, 53.72), 'water': ('ocean', 'river'),
    },
    {
        'id': 'M6826004', 'city': 'Sheffield', 'name': 'South Yorkshire', 'country': 'United Kingdom', 'pop': 1_434_478,
        'osm': ['R88078'],
    },
    {
        'id': 'M6826005', 'city': 'Newcastle upon Tyne', 'name': 'Tyne and Wear', 'country': 'United Kingdom', 'pop': 1_177_073,
        'names': ['Newcastle'], 'osm': ['R154376'], 'sea': (-1.6, 54.78, -1.3, 55.1),
    },
]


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


def land_only(geom, box, cache, name, water=('ocean',)):
    """`geom` without the sea (and any other `water` classes) in `box`, from the base map's tiles, cached."""
    import subprocess
    path = os.path.join(cache, f"{'-'.join(water)}-{name}.geojson")
    if not os.path.exists(path):
        script = os.path.join(os.path.dirname(__file__), 'sea-from-tiles.mjs')
        subprocess.run(['node', script, *map(str, box), path, ','.join(water)], check=True, cwd=os.path.join(os.path.dirname(__file__), '..'))
    sea = unary_union([shape(f['geometry']).buffer(0) for f in json.load(open(path, encoding='utf-8'))['features']])
    if water != ('ocean',):
        sea = sea.buffer(-0.0012).buffer(0.0012)  # only wide water (~250 m+): not streams, canals or ponds
    return geom.difference(sea.buffer(0.0002))  # and the thin slivers along the shore


def osm_region(region, cache):
    """A region's outline: its parts' union, kept to `keep` and trimmed to the coast."""
    from shapely.geometry import box
    os.makedirs(cache, exist_ok=True)
    # closed by ~30 m: the parts' simplified boundaries leave slivers between neighbours
    geom = unary_union([osm_boundary(i, cache) for i in region['osm']]).buffer(0.0003).buffer(-0.0003)
    if 'keep' in region:
        geom = geom.intersection(box(*region['keep']))
    if 'sea' not in region:  # inland
        return geom
    return land_only(geom, region['sea'], cache, region['id'], region.get('water', ('ocean',)))


def bangkok_region(cache):
    return osm_region(OSM_REGIONS[0], cache)


def build_osm_regions(cache):
    """{country: [metro]} for add_drawn_metros."""
    out = {}
    for r in OSM_REGIONS:
        m = {k: r[k] for k in ('id', 'city', 'name', 'pop', 'names', 'local') if k in r}
        out.setdefault(r['country'], []).append({**m, **_draw(osm_region(r, cache))})
        print(f"{r['country']}: {r['name']}")
    return out


# Brazil: regiões metropolitanas, created by state law, for the 15 cities IBGE ranks as
# metropolises in its urban hierarchy (REGIC 2018: São Paulo; Rio de Janeiro, Brasília; Manaus,
# Belém, Fortaleza, Recife, Salvador, Belo Horizonte, Vitória, Goiânia, Curitiba, Florianópolis,
# Porto Alegre, Campinas):
#     https://agenciadenoticias.ibge.gov.br/agencia-noticias/28043-campinas-florianopolis-e-vitoria-sao-as-novas-metropoles-brasileiras.html
# Brasília has none (its Região Integrada de Desenvolvimento spans three states): it stays the
# Federal District. Members: IBGE's composition table (municipalities by metropolitan region, 2025),
#     https://geoftp.ibge.gov.br/organizacao_do_territorio/estrutura_territorial/municipios_por_regioes_metropolitanas/Situacao_2020a2029/Composicao_RM_2025.xlsx
# the metropolitan region proper (not Belo Horizonte's "colar"). Outlines: IBGE's municipal mesh
# (servicodados.ibge.gov.br, malhas API), unioned. Population: IBGE's estimates, 1 July 2025
# (SIDRA table 6579), summed over the members. "Greater X" is how Brazilians say it too ("Grande X").
BR_RMS = {
    'Região Metropolitana de São Paulo': 'São Paulo', 'Região Metropolitana do Rio de Janeiro': 'Rio de Janeiro',
    'Região Metropolitana de Manaus': 'Manaus', 'Região Metropolitana de Belém': 'Belém',
    'Região Metropolitana de Fortaleza': 'Fortaleza', 'Região Metropolitana de Recife': 'Recife',
    'Região Metropolitana de Salvador': 'Salvador', 'Região Metropolitana de Belo Horizonte': 'Belo Horizonte',
    'Região Metropolitana da Grande Vitória': 'Vitória', 'Região Metropolitana de Goiânia': 'Goiânia',
    'Região Metropolitana de Curitiba': 'Curitiba', 'Região Metropolitana de Florianópolis': 'Florianópolis',
    'Região Metropolitana de Porto Alegre': 'Porto Alegre', 'Região Metropolitana de Campinas': 'Campinas',
}


def _get_json(url, path):
    import time
    import urllib.request
    if not os.path.exists(path):
        req = urllib.request.Request(url, headers={'User-Agent': 'city-size-build/0.1 (home-lab)'})
        with urllib.request.urlopen(req, timeout=300) as r, open(path, 'wb') as f:
            f.write(r.read())
        time.sleep(0.5)
    return json.load(open(path, encoding='utf-8'))


def build_br(xlsx, cache):
    os.makedirs(cache, exist_ok=True)
    members = {}  # category name -> (recorte code, {municipality code})
    for r in list(_xlsx_rows(xlsx))[1:]:
        if r.get('H') in BR_RMS:
            members.setdefault(r['H'], (r['D'], set()))[1].add(r['M'])
    pop = {row['D1C']: int(row['V']) for row in _get_json(
        'https://apisidra.ibge.gov.br/values/t/6579/n6/all/v/9324/p/last', os.path.join(cache, 'sidra-6579.json'))[1:]
        if row['V'].isdigit()}
    shapes = {}
    for uf in sorted({m[:2] for _, ms in members.values() for m in ms}):
        fc = _get_json(f'https://servicodados.ibge.gov.br/api/v3/malhas/estados/{uf}?formato=application/vnd.geo%2Bjson&qualidade=maxima&intrarregiao=municipio',
                       os.path.join(cache, f'malha-{uf}.json'))
        for f in fc['features']:
            shapes[f['properties']['codarea']] = shape(f['geometry']).buffer(0)
    out = []
    for cat, (code, ms) in members.items():
        missing = [m for m in ms if m not in shapes or m not in pop]
        if missing:
            raise SystemExit(f'{cat}: no outline or population for {missing}')
        city = BR_RMS[cat]
        geom = unary_union([shapes[m] for m in ms]).buffer(0.0003).buffer(-0.0003)
        out.append({'id': f'M6076{int(code):03}', 'city': city, 'name': f'Greater {city}', 'names': [cat, *(['Rio'] if city == 'Rio de Janeiro' else [])], 'local': cat,
                    'pop': sum(pop[m] for m in ms), 'members': len(ms), **_draw(geom)})
    print(f'Brazil: {len(out)} metropolitan regions')
    return out


# Mexico: zonas metropolitanas, as SEDATU, CONAPO and INEGI delimit them ("Metrópolis de México
# 2020": 48 zonas metropolitanas, 345 municipalities; not the single-municipality "metrópolis
# municipales" or the "zonas conurbadas"):
#     https://www.gob.mx/cms/uploads/sedatu/MM2020_06022024.pdf
# Members: the report's annex tables B ("municipios centrales y criterios de incorporación"),
# read from `pdftotext -raw`; their count matches the report's own table (5.2) for every zone.
# Outlines and population: INEGI's geographic catalogue service (Marco Geoestadístico; Censo de
# Población y Vivienda 2020), per municipality:
#     https://gaia.inegi.org.mx/wscatgeo/v2/geo/mgem/<5-digit code>
MX_TITLE = re.compile(r'^(Zona metropolitana|Metrópoli municipal|Zona conurbada)')


def mx_zones(raw_txt):
    """{'09.1.01': (title, {code: name})} from the report's text."""
    lines = open(raw_txt, encoding='utf-8').read().split('\n')
    title, members, key, on, pending = {}, {}, None, False, None
    for i, line in enumerate(lines):
        m = re.match(r'Cuadro B\.(\d\d)\.(\d)\.(\d\d)\.', line)
        if m:
            k, nxt = f'{m[1]}.{m[2]}.{m[3]}', lines[i + 1]
            if MX_TITLE.match(nxt):  # a table's title: its members follow if it's a zone's membership table
                on = 'criterios de incorporación' in ' '.join(lines[i + 1:i + 3]) and nxt.startswith('Zona metropolitana')
                if on:
                    title[k] = re.sub(r'\d$', '', nxt.split(':')[0]).strip()
            else:
                on = k in title  # the same table, continued on the next page
            key = k if on else None
            continue
        if not on:
            continue
        if line.startswith('Fuente:'):
            on = False
            continue
        r = re.match(r'(\d{5}) (.+?)(?: •)+\s*$', line)
        if r:
            members.setdefault(key, {})[r[1]] = r[2].strip()
        elif re.fullmatch(r'\d{5}', line.strip()):
            pending = [line.strip(), []]  # the name wraps onto the next lines
        elif pending:
            if '•' in line:
                members.setdefault(key, {})[pending[0]] = ' '.join(pending[1]).strip()
                pending = None
            else:
                pending[1].append(line.strip())
    return {k: (title[k], v) for k, v in members.items() if k.split('.')[1] == '1'}


def build_mx(raw_txt, cache):
    os.makedirs(cache, exist_ok=True)
    zones = mx_zones(raw_txt)
    if len(zones) != 48 or sum(len(v) for _, v in zones.values()) != 345:
        raise SystemExit(f'Mexico: read {len(zones)} zones, expected 48 with 345 municipalities')
    out = []
    for key, (title, ms) in zones.items():
        parts, pop = [], 0
        for code in ms:
            fc = _get_json(f'https://gaia.inegi.org.mx/wscatgeo/v2/geo/mgem/{code}', os.path.join(cache, f'mgem-{code}.json'))
            f = fc['features'][0]
            parts.append(shape(f['geometry']).buffer(0))
            pop += int(f['properties']['pob_total'])
        city = title.split(' de ', 1)[1].removeprefix('la ').strip()
        name = 'Greater Mexico City' if key == '09.1.01' else f'{city} metropolitan area'
        if key == '09.1.01':
            city = 'Mexico City'
        geom = unary_union(parts).buffer(0.0003).buffer(-0.0003)
        out.append({'id': 'M6484' + key.replace('.1.', ''), 'city': city, 'name': name, 'names': [title], 'local': title,
                    'pop': pop, 'members': len(ms), **_draw(geom)})
    print(f'Mexico: {len(out)} zonas metropolitanas')
    return out


# Colombia: DANE's urban agglomerations (aglomeraciones urbanas, "A.U.") of its four main cities,
# with the members DANE lists ("Principales ciudades y sus conurbaciones en Colombia", 2022):
#     https://www.dane.gov.co/files/investigaciones/poblacion/informes-estadisticas-sociodemograficas/2022-06-13-principales_ciudades_y_sus_conurbaciones_en_colombia.pdf
# Medellín's and Barranquilla's are their legally constituted áreas metropolitanas (Ley 1625 of
# 2013), and named so; Bogotá (excluded from that law) and Cali have none, so theirs keep DANE's
# name. Population: DANE's municipal projections, 2025 (PPED-AreaMun-2018-2042_VP.xlsx, sheet 3).
# Outlines: IGAC's municipal limits (the ones DANE's geostatistical frame uses), as the ANH
# geoviewer serves them by DANE code (DANE's own geoportal doesn't answer from here):
#     https://geovisor.anh.gov.co/server/rest/services/GEOVISOR_v32/ANH_ENTIDADES_TERRIT/MapServer/1
CO_AU = [
    ('001', 'Bogotá', 'Bogotá urban agglomeration', 'Aglomeración urbana de Bogotá',
     {'11': ['Bogotá, D.C.'], '25': ['Soacha', 'Mosquera', 'Funza', 'Madrid', 'Chía', 'Cajicá', 'Cota', 'La Calera',
                                     'Tenjo', 'Tabio', 'Sibaté', 'Zipaquirá', 'Facatativá']}),
    ('002', 'Medellín', 'Medellín metropolitan area', 'Área Metropolitana del Valle de Aburrá',
     {'05': ['Medellín', 'Bello', 'Barbosa', 'Copacabana', 'La Estrella', 'Girardota', 'Itagüí', 'Envigado', 'Caldas', 'Sabaneta']}),
    ('003', 'Cali', 'Cali urban agglomeration', 'Aglomeración urbana de Cali',
     {'76': ['Cali', 'Palmira', 'Yumbo', 'Jamundí', 'Candelaria']}),
    ('004', 'Barranquilla', 'Barranquilla metropolitan area', 'Área Metropolitana de Barranquilla',
     {'08': ['Barranquilla', 'Puerto Colombia', 'Soledad', 'Malambo', 'Galapa']}),
    # Legal áreas metropolitanas outside DANE's four, with the members their own bodies list:
    # AMB (https://www.amb.gov.co/), Cúcuta's (Decreto 508 of 1991; Alcaldía de Cúcuta), AMCO
    # (Pereira, Dosquebradas, La Virginia since 1991). Valledupar's is not drawn yet.
    ('005', 'Bucaramanga', 'Bucaramanga metropolitan area', 'Área Metropolitana de Bucaramanga',
     {'68': ['Bucaramanga', 'Floridablanca', 'Girón', 'Piedecuesta']}),
    ('006', 'Cúcuta', 'Cúcuta metropolitan area', 'Área Metropolitana de Cúcuta',
     {'54': ['San José de Cúcuta', 'Villa del Rosario', 'Los Patios', 'El Zulia', 'San Cayetano', 'Puerto Santander']}),
    ('007', 'Pereira', 'Pereira metropolitan area', 'Área Metropolitana Centro Occidente',
     {'66': ['Pereira', 'Dosquebradas', 'La Virginia']}),
]
CO_ANH = 'https://geovisor.anh.gov.co/server/rest/services/GEOVISOR_v32/ANH_ENTIDADES_TERRIT/MapServer/1/query'


def build_co(xlsx, cache, year='2025'):
    os.makedirs(cache, exist_ok=True)
    fold = lambda s: unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower().replace('santiago de ', '')
    code, pop = {}, {}
    for r in _xlsx_rows(xlsx, 3):
        if r.get('E') == year and r.get('F') == 'Total':
            code[(r['A'], fold(r['D']))] = r['C']
            pop[r['C']] = int(r['G'])
    out = []
    for n, city, name, local, members in CO_AU:
        codes = [code[(dep, fold(m))] for dep, ms in members.items() for m in ms]
        parts = []
        for c in codes:
            url = f"{CO_ANH}?where=CODIGO%3D%27{c}%27&outFields=CODIGO&outSR=4326&f=geojson"
            fc = _get_json(url, os.path.join(cache, f'igac-{c}.json'))
            if len(fc['features']) != 1:
                raise SystemExit(f'Colombia: {c}: {len(fc["features"])} outlines')
            parts.append(shape(fc['features'][0]['geometry']).buffer(0))
        geom = unary_union(parts).buffer(0.0003).buffer(-0.0003)
        out.append({'id': f'M6170{n}', 'city': city, 'name': name, 'names': [local], 'local': local,
                    'pop': sum(pop[c] for c in codes), 'members': len(codes), **_draw(geom)})
    print(f'Colombia: {len(out)} urban agglomerations')
    return out
