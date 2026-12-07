#!/usr/bin/env python3
"""
Build src/data/places.tsv: the in-browser search index (see src/place-index.ts).

Every Wikidata item with 200,000+ people, an OpenStreetMap relation (P402) and a location,
plus every sovereign state. Wikidata is CC0. Run from the repo root:

    .venv/bin/python scripts/build-places.py [workdir] [--us-metros list1_2023.xlsx --us-counties cb_2023_us_county_500k.zip --us-pop cbsa-est2024-alldata.csv,prc-cbsa-est2024.csv] [--au-gccsa GCCSA_2021_AUST_SHP_GDA2020.zip --au-pop abs-erp-gccsa.csv] [--ca-cma lcma000b21a_e.zip --ca-pop 98100005-eng.zip] [--eu-fua URAU_RG_100K_2024_4326_FUA.geojson --eu-cities URAU_RG_100K_2024_4326_CITIES.geojson --eu-pop urb_lpop1.json --eu-city-pop urb_cpop1.json --eu-lau LAU_RG_01M_2024_4326.gpkg] [--osm-regions cache-dir] [--fua GHS_FUA_….gpkg]

Downloads go to workdir (default: a temp dir) and are reused if present. Five SPARQL queries, about a minute.

A city means the whole city. With --us-metros (US Census metro definitions, see
official_metros.py; needs shapely, scripts/requirements.txt) each US metro area is drawn as the
union of its counties and ranked above its main city. With --fua (GHSL Functional Urban Areas, see urban_areas.py) each
city's metro area is added and ranked above it ("Los Angeles" → Los Angeles metro area), and
its outline written to src/data/urban/. Hand-checked official boundaries (metros.json, below)
take precedence: Greater Sydney, Metro Vancouver, Greater Paris.
"""
import csv, json, math, os, re, shutil, sys, tempfile, time, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import urban_areas  # noqa: E402

UA = {'User-Agent': 'city-size-build/0.1 (places index)'}
SPARQL = 'https://query.wikidata.org/sparql'
API = 'https://www.wikidata.org/w/api.php'
OUT = 'src/data/places.tsv'
# Curated: where OSM's "city" is only the historic core (Paris, 105 km²), the whole city people
# mean (Greater Paris, 814 km²). Hand-checked boundaries; populations from Wikidata.
METROS = os.path.join(os.path.dirname(__file__), 'metros.json')
URBAN_DIR = 'src/data/urban'
FINE_DIR = 'src/data/urban-fine'  # sharp outlines of the official metros, one file each
URBAN_SHARDS = 32  # outlines load per shard: a few tens of KB for the one you pick
# Already the whole city people mean: no metro area above them, and they lead their name
# ("new york" is the city, not the state). OSM ids: Wikidata gives London and Greater London one.
WHOLE_OSM = {'R175905', 'R65606', 'R175342'}  # New York City (five boroughs), Greater London
# Wikidata links these to OSM relations Nominatim can't outline (checked 2026-12): picking one
# would show nothing. Without them, Bangkok gets its GHSL metro area instead.
NO_OUTLINE = {'R20451020', 'R1236494', 'R12952061', 'R1236492'}
MIN_POP = 200_000  # below this it's mostly districts and counties; Photon covers them
MAX_ALIASES = 3
# Names people type that Wikidata's aliases miss or bury (its English aliases are mostly
# descriptions like "New York, NY"). Former names stay findable here.
EXTRA_ALIASES = {
    'Q148': ['China'],
    'Q30': ['USA', 'America'],
    'Q145': ['UK', 'Britain'],
    'Q1156': ['Bombay'],
    'Q956': ['Peking'],
    'Q1854': ['Saigon'],
    'Q1348': ['Calcutta'],
    'Q1352': ['Madras'],
    'Q1353': ['New Delhi'],
    'Q1490': ['Tokyo'],
    'Q60': ['NYC', 'New York'],
    'Q65': ['LA'],
    'Q1865': ['KL'],
    'Q62': ['SF'],
    'Q16555': ['Houston'],
    'Q1726': ['München'],
    # The city's own item has no OSM link; its province is the city's boundary.
    'Q534799': ['Istanbul'],
    'Q815913': ['Lagos'],
}
ABBREV = re.compile(r'^[A-Z]{2,5}$')

PLACES_Q = f"""SELECT ?item ?osm ?pop ?coord ?c WHERE {{
  ?item wdt:P402 ?osm ; wdt:P1082 ?pop . FILTER(?pop >= {MIN_POP})
  ?item wdt:P625 ?coord .
  OPTIONAL {{ ?item wdt:P17 ?c }}
}}"""
COUNTRIES_Q = 'SELECT ?item WHERE { ?item wdt:P31 wd:Q3624078 . FILTER NOT EXISTS { ?item wdt:P576 [] } }'
LABELS_Q = f'SELECT ?item ?label WHERE {{ ?item wdt:P402 ?osm ; wdt:P1082 ?pop . FILTER(?pop >= {MIN_POP}) ?item rdfs:label ?label . FILTER(LANG(?label) = "en") }}'
# China's cities, all administrative regions with countryside: the municipalities (Beijing),
# sub-provincial (Harbin), prefecture-level (Foshan) and county-level (Kunshan) cities.
CN_CITIES_Q = 'SELECT DISTINCT ?item WHERE { VALUES ?type { wd:Q1208802 wd:Q250811 wd:Q748149 wd:Q1500350 } ?item wdt:P31 ?type ; wdt:P402 ?osm . }'
ALIASES_Q = f'SELECT ?item ?alias WHERE {{ ?item wdt:P402 ?osm ; wdt:P1082 ?pop . FILTER(?pop >= {MIN_POP}) ?item skos:altLabel ?alias . FILTER(LANG(?alias) = "en") }}'
COUNTRY_LABELS_Q = f'SELECT DISTINCT ?item ?label WHERE {{ {{ ?item wdt:P31 wd:Q3624078 }} UNION {{ ?x wdt:P402 ?osm ; wdt:P1082 ?pop ; wdt:P17 ?item . FILTER(?pop >= {MIN_POP}) }} ?item rdfs:label ?label . FILTER(LANG(?label) = "en") }}'

qid = lambda uri: uri.rsplit('/', 1)[1]


def sparql(query, path):
    if not os.path.exists(path):
        url = SPARQL + '?' + urllib.parse.urlencode({'query': query})
        req = urllib.request.Request(url, headers={**UA, 'Accept': 'text/csv'})
        with urllib.request.urlopen(req, timeout=300) as r, open(path, 'wb') as f:
            f.write(r.read())
    return list(csv.DictReader(open(path, encoding='utf-8')))


def names_and_aliases(work):
    """English names for the places and their countries, and English aliases: three bulk queries."""
    names, aliases = {}, {}
    for r in sparql(LABELS_Q, os.path.join(work, 'labels.csv')) + sparql(COUNTRY_LABELS_Q, os.path.join(work, 'clabels.csv')):
        names.setdefault(qid(r['item']), r['label'])
    for r in sparql(ALIASES_Q, os.path.join(work, 'aliases.csv')):
        aliases.setdefault(qid(r['item']), []).append(r['alias'])
    return names, aliases


def clean(s):
    return ' '.join(s.replace('\t', ' ').replace(';', ',').split())


def main():
    args = sys.argv[1:]
    def option(name):
        if name not in args:
            return None
        i = args.index(name)
        value = args[i + 1]
        del args[i : i + 2]
        return value

    fua, us_xlsx, us_shp, au_shp, ca_shp = option('--fua'), option('--us-metros'), option('--us-counties'), option('--au-gccsa'), option('--ca-cma')
    us_pop, au_pop, ca_pop = option('--us-pop'), option('--au-pop'), option('--ca-pop')
    eu_fua, eu_cities, eu_pop, eu_city_pop, eu_lau = option('--eu-fua'), option('--eu-cities'), option('--eu-pop'), option('--eu-city-pop'), option('--eu-lau')
    osm_regions = option('--osm-regions')  # a cache dir: the regions' OSM outlines and the sea, fetched once
    work = args[0] if args else tempfile.mkdtemp(prefix='places-')
    rows = sparql(PLACES_Q, os.path.join(work, 'places.csv'))
    countries = {qid(r['item']) for r in sparql(COUNTRIES_Q, os.path.join(work, 'countries.csv'))}

    items = {}
    for r in rows:
        it = items.setdefault(qid(r['item']), {'osm': set(), 'pop': 0, 'coord': r['coord'], 'c': set()})
        if r['osm'].isdigit():  # a few items hold junk here
            it['osm'].add(r['osm'])
        it['pop'] = max(it['pop'], float(r['pop']))
        if r['c']:
            it['c'].add(qid(r['c']))
    names, alias_map = names_and_aliases(work)

    country_names, country_index, seen, qid_of = [], {}, {}, {}
    for q, it in items.items():
        name = names.get(q)
        is_country = q in countries
        # Continents and the like carry billions of people and P402 too; keep real places.
        if not name or not it['osm'] or (it['pop'] > 1.5e9 and not is_country) or (it['pop'] < MIN_POP and not is_country):
            continue
        lng, lat = map(float, it['coord'].removeprefix('Point(').rstrip(')').split())
        if not (-180 <= lng <= 180 and -90 <= lat <= 90):
            continue
        aliases = list(EXTRA_ALIASES.get(q, []))
        # From Wikidata, only abbreviations: "NYC", or the one in "New York City (NYC)".
        for a in map(clean, alias_map.get(q, [])):
            m = re.search(r'\(([A-Z]{2,5})\)$', a)
            a = m.group(1) if m else a
            if ABBREV.match(a) and a.lower() not in (x.lower() for x in aliases) and a.lower() != name.lower():
                aliases.append(a)
        country = ''
        if not is_country and it['c']:
            # Wikidata also lists historical states ("Konbaung dynasty"): prefer a current one.
            current = sorted(c for c in it['c'] if c in countries)
            cname = names.get((current or sorted(it['c']))[0])
            if cname:
                if cname not in country_index:
                    country_index[cname] = len(country_names)
                    country_names.append(cname)
                country = str(country_index[cname])
        osm = min(it['osm'], key=int)
        if f'R{osm}' in NO_OUTLINE:
            continue
        qid_of[f'R{osm}'] = q
        pop = int(float(f"{it['pop']:.3g}"))  # 3 significant figures is all the list shows
        key = (name.lower(), country)
        if key in seen:  # same name in the same country: keep the bigger one (sorted below)
            if seen[key][0] >= pop:
                continue
        row = '\t'.join([clean(name), ';'.join(aliases[:MAX_ALIASES]), f'R{osm}', f'{lng:.2f}', f'{lat:.2f}', country, str(pop // 1000), 'c' if is_country else ''])
        seen[key] = (pop, row)

    # The whole cities: searched by the city's own name, flagged so they rank first ("m"),
    # and the core they contain flagged as the city proper ("p").
    metros = json.load(open(METROS, encoding='utf-8'))
    metro_osm = {m['osm'] for m in metros}
    cores = {m['cityWikidata'] for m in metros}
    for key, (pop, row) in list(seen.items()):
        f = row.split('\t')
        if f[2] in metro_osm:  # already the whole city (Sydney → Greater Sydney): the curated entry replaces it
            del seen[key]
        elif f[8 - 1] == '' and any(row_q == q for q in cores for row_q in [qid_of.get(f[2])]):
            f[7] = 'p'
            seen[key] = (pop, '\t'.join(f))
    for m in metros:
        if m['country'] not in country_index:
            country_index[m['country']] = len(country_names)
            country_names.append(m['country'])
        aliases = [m['city'], *m['aliases']]
        pop = int(float(f"{(m['population'] or 0):.3g}"))
        seen[('metro', m['osm'])] = (pop, '\t'.join([m['name'], ';'.join(aliases), m['osm'], f"{m['center'][0]:.2f}", f"{m['center'][1]:.2f}", str(country_index[m['country']]), str(pop // 1000), 'm']))

    shards = [{} for _ in range(URBAN_SHARDS)]
    if us_xlsx or au_shp or ca_shp or eu_fua or osm_regions:
        import official_metros
    if us_xlsx:
        drawn = official_metros.build_us(us_xlsx, us_shp, us_pop.split(','))
        add_drawn_metros(drawn, 'United States', seen, metros, shards, country_index, country_names)
    if au_shp:
        add_drawn_metros(official_metros.build_au(au_shp, au_pop), 'Australia', seen, metros, shards, country_index, country_names)
    if ca_shp:
        add_drawn_metros(official_metros.build_ca(ca_shp, ca_pop), 'Canada', seen, metros, shards, country_index, country_names)
    if eu_fua:
        add_drawn_metros(official_metros.build_eu(eu_fua, eu_cities, eu_pop, eu_city_pop, eu_lau), 'Europe', seen, metros, shards, country_index, country_names)
    if osm_regions:
        for country, drawn in official_metros.build_osm_regions(osm_regions).items():
            add_drawn_metros(drawn, country, seen, metros, shards, country_index, country_names)
    if fua:
        areas = urban_areas.read(fua)
        cn_q = {qid(r['item']) for r in sparql(CN_CITIES_Q, os.path.join(work, 'cn-cities.csv'))}
        cn_cities = {f'R{osm}' for q, it in items.items() if q in cn_q for osm in it['osm']}
        add_china_urban_areas([a for a in areas if a['iso'] == 'CHN'], seen, metros, shards, country_index, cn_cities)
        add_urban_areas([a for a in areas if a['iso'] != 'CHN'], seen, qid_of, metros, cores, shards)
    if us_xlsx or au_shp or ca_shp or eu_fua or osm_regions or fua:
        # Light outlines (drawn at once), in shards; the official metros' sharp ones (loaded next), a file each.
        os.makedirs(URBAN_DIR, exist_ok=True)
        for i, shard in enumerate(shards):
            with open(os.path.join(URBAN_DIR, f'{i:02}.json'), 'w', encoding='utf-8') as fh:
                json.dump({k: {'outline': v['outline']} for k, v in shard.items()}, fh, separators=(',', ':'))
        shutil.rmtree(FINE_DIR, ignore_errors=True)
        os.makedirs(FINE_DIR)
        for shard in shards:
            for k, v in shard.items():
                if 'fine' in v:
                    with open(os.path.join(FINE_DIR, f'{k}.json'), 'w', encoding='utf-8') as fh:
                        json.dump(v['fine'], fh, separators=(',', ':'))

    lines = sorted(seen.values(), key=lambda x: -x[0])  # biggest first: ties in the browser keep this order
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('\t'.join(country_names) + '\n' + '\n'.join(l for _, l in lines) + '\n')
    print(f'{OUT}: {len(lines)} places, {os.path.getsize(OUT) / 1024:.0f} KB (work dir {work})')


def _fold(s):
    import unicodedata
    s = unicodedata.normalize('NFD', s)
    return ' '.join(''.join(c for c in s if not unicodedata.combining(c)).lower().replace('-', ' ').split())


# A district around a city, not the city: "arrondissement of Grenoble", "Iași County".
ADMIN = re.compile(
    r'^(arrondissement|canton|province|district|county|region|basin) of |^county |\b(county|district|region|province|regional unit)$'
    r'|constituency|landkreis|m[ée]tropole|metropolis|metropolitan|urban community',
    re.I,
)


def _bare(name):
    """"Stockholm Municipality" → "Stockholm": the Nordic cities' entries are their municipalities."""
    return re.sub(r' Municipality$', '', name)


def add_drawn_metros(drawn, country, seen, metros, shards, country_index, country_names):
    """
    Metro areas we drew from official definitions: each above its main city. Where the source
    draws that city too (Eurostat's core cities), it is the entry inside it whose population is
    closest to the official one ("Wien" → Vienna, shown as "Vienna metro area"); else by name.
    A hand-checked boundary inside (metros.json, New York City, Greater London) is kept instead.
    """
    rows = {k: row.split('\t') for k, (_, row) in seen.items() if k[0] != 'metro'}
    curated = [m['center'] for m in metros if 'rings' not in m]
    added = 0
    for m in drawn:
        land = m.get('country') or country
        if land not in country_index:
            country_index[land] = len(country_names)
            country_names.append(land)
        rings = [p[0] for p in m['outline']]
        inside = lambda lng, lat: any(urban_areas.point_in_ring((lng, lat), r) for r in rings)
        names = {_fold(x) for x in [m['city'], *m.get('names', [])]}
        # Within ~2 km: a city's point (to 0.01°) can fall just off a drawn shore (Oslo, on its fjord).
        near = lambda lng, lat: any(inside(lng + dx, lat + dy) for dx, dy in ((0, 0), (0.02, 0), (-0.02, 0), (0, 0.02), (0, -0.02)))
        here = [k for k, f in rows.items() if f[7] != 'c' and near(float(f[3]), float(f[4]))]
        if any(rows[k][2] in WHOLE_OSM for k in here) or any(inside(*c) for c in curated):
            continue  # New York City, Greater Paris: already the whole city people mean
        # Its own name first (Bordeaux over its arrondissement), then aliases.
        named = lambda f: 2 if _fold(_bare(f[0])) in names else int(any(_fold(x) in names for x in f[1].split(';') if x))
        if m.get('core'):
            core = [k for k, f in rows.items() if f[7] != 'c' and not ADMIN.search(f[0]) and seen[k][0] > 0 and any(urban_areas.point_in_ring((float(f[3]), float(f[4])), r) for r in m['core'])]
            off = lambda k: abs(math.log(seen[k][0] / m['core_pop'])) if m.get('core_pop') else 0
            city = max(core, key=lambda k: (named(rows[k]), -off(k)), default=None)
            if city and not named(rows[city]) and (not m.get('core_pop') or off(city) > math.log(1.5)):
                city = None  # neither its name nor its size: leave the area under its own name
        else:
            city = max((k for k in here if named(rows[k]) and not ADMIN.search(rows[k][0])), key=lambda k: (named(rows[k]), seen[k][0]), default=None)
        title = _bare(rows[city][0]) if city and m.get('names') else m['city']
        n = _fold(title)
        for k in here:  # one whole city per name: ours replaces Wikidata's "… metropolitan area" entries
            f = rows[k]
            if k != city and f[7] == 'm' and (n in _fold(f[0]) or any(x in _fold(f[0]) for x in names)):
                f[7] = ''
                seen[k] = (seen[k][0], '\t'.join(f))
        if city:
            f = rows[city]
            f[7] = 'p'
            seen[city] = (seen[city][0], '\t'.join(f))
            lng, lat = f[3], f[4]
        else:
            main = max(rings, key=urban_areas.ring_area)
            lng, lat = f'{sum(x for x, _ in main) / len(main):.2f}', f'{sum(y for _, y in main) / len(main):.2f}'
        pop = int(float(f"{m['pop']:.3g}"))
        aliases = [x for x in dict.fromkeys([title, m['city'], *m.get('names', [])])]
        seen[('metro', m['id'])] = (pop, '\t'.join([m.get('name') or f"{title} metro area", ';'.join(aliases), m['id'], lng, lat, str(country_index[land]), str(pop // 1000), 'm']))
        shards[int(m['id'][1:]) % URBAN_SHARDS][m['id']] = {'outline': m['outline'], 'fine': m['fine']}
        metros.append({'center': [float(lng), float(lat)], 'rings': rings})  # GHSL leaves these alone
        added += 1
    print(f'{country}: {added} metro areas drawn from official definitions')


def add_china_urban_areas(areas, seen, metros, shards, country_index, cn_cities):
    """
    In China a "city" is an administrative region: Chongqing Municipality is 82,000 km² of
    counties, farmland and mountains, Chengdu's prefecture takes in its rural counties. What
    people call the city is its urban area. So each GHSL urban area becomes the whole city, named
    after the administrative city whose centre lies inside it (GHSL's own Chinese names are
    unreliable: it calls Shenzhen "Guangzhou"), and that administrative city is listed below it.
    Only cities name an area (never a district like Pudong), and every city is labelled
    administrative, also those whose urban area is a neighbour's (Foshan, in Guangzhou's).
    """
    china = str(country_index.get("People's Republic of China", ''))
    rows = {k: row.split('\t') for k, (_, row) in seen.items() if k[0] != 'metro'}
    cands = {k: f for k, f in rows.items() if f[5] == china and f[7] in ('', 'p') and f[2] in cn_cities}
    taken, added = set(), 0
    for a in sorted(areas, key=lambda a: -a['pop']):
        rings = [p[0] for p in a['outline']]
        here = [k for k, f in cands.items() if k not in taken and any(urban_areas.point_in_ring((float(f[3]), float(f[4])), r) for r in rings)]
        if not here:
            continue  # no city of 200,000+ people indexed inside: nothing to name it after
        k = max(here, key=lambda k: seen[k][0])
        taken.add(k)
        f = rows[k]
        f[7] = 'a'
        seen[k] = (seen[k][0], '\t'.join(f))
        pop = int(float(f"{a['pop']:.3g}"))
        seen[('metro', a['id'])] = (pop, '\t'.join([f'{f[0]} metro area', ';'.join([f[0], *[x for x in f[1].split(';') if x]]), a['id'], f[3], f[4], china, str(pop // 1000), 'm']))
        shards[int(a['id'][1:]) % URBAN_SHARDS][a['id']] = {'outline': a['outline']}
        metros.append({'center': [float(f[3]), float(f[4])], 'rings': rings})
        added += 1
    for k, f in cands.items():
        if f[7] != 'a':
            f[7] = 'a'
            seen[k] = (seen[k][0], '\t'.join(f))
    print(f'China: {added} urban areas made the whole city, above the administrative city; {len(cands)} administrative cities')


def add_urban_areas(areas, seen, qid_of, metros, cores, shards):
    """
    Make each city's name find its whole city. For every GHSL urban area:
    - an official boundary already covers it (curated, New York City, Greater London): leave it;
    - an entry the size of the whole area carries the city's name (Bangkok Metropolitan Region,
      Community of Madrid): that entry is what the name means, and the city inside is the city proper;
    - the city's own boundary already holds most of it (Berlin, Calgary, Delhi): leave it;
    - otherwise add the urban area itself ("Los Angeles metro area") above the city proper.
    """
    rows = {k: row.split('\t') for k, (_, row) in seen.items() if k[0] != 'metro'}
    pops = {k: pop for k, (pop, _) in seen.items()}
    curated = [m['center'] for m in metros]
    drawn = [r for m in metros for r in m.get('rings', [])]
    whole_osm = WHOLE_OSM
    used = set()  # (name, country): GHSL also names satellite towns' areas after the province ("Dhaka")
    added = promoted = 0

    def touch(k, flag=None, alias=None):
        f = rows[k]
        if flag and f[7] in ('', 'p'):
            f[7] = flag
        if alias and _fold(alias) not in {_fold(x) for x in [f[0], *f[1].split(';')] if x}:
            f[1] = ';'.join([x for x in f[1].split(';') if x] + [alias])
        seen[k] = (pops[k], '\t'.join(f))

    for k, f in rows.items():
        if f[2] in whole_osm:
            touch(k, 'm')
    for a in sorted(areas, key=lambda a: -a['pop']):
        main = a['outline'][0][0]
        inside = lambda lng, lat: urban_areas.point_in_ring((lng, lat), main)
        if any(inside(*c) for c in curated):
            continue
        mid = (sum(x for x, _ in main) / len(main), sum(y for _, y in main) / len(main))
        if any(urban_areas.point_in_ring(mid, r) for r in drawn):
            continue  # inside a metro we drew from its official definition (Greater Brisbane)
        here = [k for k, f in rows.items() if f[7] in ('', 'p', 'm') and inside(float(f[3]), float(f[4]))]
        if any(rows[k][2] in whole_osm for k in here):
            continue
        city = re.sub(r'\s*\[.*\]', '', a['name']).strip()
        if (city, a['iso']) in used:
            continue
        used.add((city, a['iso']))
        n = _fold(city)
        word = re.compile(r'(^|\s)' + re.escape(n) + r'($|\s)')
        names = lambda k: [rows[k][0], *[x for x in rows[k][1].split(';') if x]]
        named = [k for k in here if any(word.search(_fold(x)) for x in names(k))]
        exact = max((k for k in named if _fold(rows[k][0]) == n), key=lambda k: pops[k], default=None)
        F = a['pop']
        wholes = [k for k in named if 0.8 * F <= pops[k] <= 2 * F]
        if wholes:
            w = min(wholes, key=lambda k: abs(math.log(pops[k] / F)))
            if w != exact and rows[w][7] != 'c':
                touch(w, 'm', rows[exact][0] if exact else city)
                if exact and pops[exact] < 0.8 * F:
                    touch(exact, 'p')
                promoted += 1
            continue
        if exact and pops[exact] * 1.25 > F:
            continue
        if exact:
            touch(exact, 'p')
            city = rows[exact][0]
            lng, lat, country = rows[exact][3], rows[exact][4], rows[exact][5]
        else:
            if not here:
                continue
            lng = f'{sum(x for x, _ in main) / len(main):.2f}'
            lat = f'{sum(y for _, y in main) / len(main):.2f}'
            biggest = max(here, key=lambda k: pops[k] if rows[k][7] != 'c' else 0)
            country = rows[biggest][5] if rows[biggest][7] != 'c' else rows[biggest][5]
        mpop = int(float(f"{F:.3g}"))
        seen[('metro', a['id'])] = (mpop, '\t'.join([f'{city} metro area', city, a['id'], lng, lat, country, str(mpop // 1000), 'm']))
        shards[int(a['id'][1:]) % URBAN_SHARDS][a['id']] = {'outline': a['outline']}
        added += 1
    print(f'GHSL: {added} metro areas added (outlines in {URBAN_DIR}/), {promoted} existing entries made the whole city')


if __name__ == '__main__':
    main()
