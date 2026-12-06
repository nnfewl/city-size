#!/usr/bin/env python3
"""
Build src/data/places.tsv: the in-browser search index (see src/place-index.ts).

Every Wikidata item with 200,000+ people, an OpenStreetMap relation (P402) and a location,
plus every sovereign state. Wikidata is CC0. Run from the repo root:

    python3 scripts/build-places.py [workdir]

Downloads go to workdir (default: a temp dir) and are reused if present. Five SPARQL queries, about a minute.
"""
import csv, json, os, re, sys, tempfile, time, urllib.parse, urllib.request

UA = {'User-Agent': 'city-size-build/0.1 (places index)'}
SPARQL = 'https://query.wikidata.org/sparql'
API = 'https://www.wikidata.org/w/api.php'
OUT = 'src/data/places.tsv'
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
    work = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix='places-')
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

    country_names, country_index, seen = [], {}, {}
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
        pop = int(float(f"{it['pop']:.3g}"))  # 3 significant figures is all the list shows
        key = (name.lower(), country)
        if key in seen:  # same name in the same country: keep the bigger one (sorted below)
            if seen[key][0] >= pop:
                continue
        row = '\t'.join([clean(name), ';'.join(aliases[:MAX_ALIASES]), f'R{osm}', f'{lng:.2f}', f'{lat:.2f}', country, str(pop // 1000), 'c' if is_country else ''])
        seen[key] = (pop, row)

    lines = sorted(seen.values(), key=lambda x: -x[0])  # biggest first: ties in the browser keep this order
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('\t'.join(country_names) + '\n' + '\n'.join(l for _, l in lines) + '\n')
    print(f'{OUT}: {len(lines)} places, {os.path.getsize(OUT) / 1024:.0f} KB (work dir {work})')


if __name__ == '__main__':
    main()
