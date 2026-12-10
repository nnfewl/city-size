# City Size — v0.1 Spec

> Compare any two places side by side at the same true scale.

## 1. Why

When you move to a new city, it takes a long time to get a feel for its distances. You already have that feel for your old city. City Size shows two places side by side at the same real-world scale, so you can measure the new city against the one you know.

v0.1 is a personal tool. Later versions add home pins, more cities and playful features (see §14).

## 2. v0.1 scope

In scope:
- Two map panes: side by side on desktop, stacked on phones.
- **True-scale sync:** both panes always show the same metres per pixel, corrected for latitude.
- **Linked panning** with a lock toggle.
- **Search box** per pane to jump to a city or address.
- **Metric scale bar** in each pane.
- **Base map style switcher** shared by both panes: Streets, Light, Dark, Satellite. Terrain is a stretch goal.
- **View state in the URL**, so a bookmark or refresh restores the view.
- ~~Visible attribution for every data source.~~ Dropped for personal home-lab use (owner's call). Credits stay on the style sources in `styles.ts`; restore an on-map credit before any public hosting.
- **No API keys anywhere.**

Out of scope: see §14.

## 3. Tech stack

- Vite + TypeScript, no UI framework.
- `maplibre-gl` (latest) for both maps.
- Vitest for unit tests of the scale math.
- Static hosting (GitHub Pages / Netlify / Cloudflare Pages). No backend.

Why MapLibre: the latitude correction needs fractional zoom levels (e.g. 9.348), and MapLibre renders those smoothly.

## 4. Core concept: shared view state

The app keeps one shared state object, and every pane reads from it. Do not wire map A directly to map B. This makes N panes easy later.

```ts
type ViewState = {
  metersPerPixel: number;          // the shared true scale
  linked: boolean;                 // linked panning on/off
  styleId: StyleId;                // shared base map style
  panes: { center: [number, number] }[]; // [lng, lat]; length 2 in v0.1
};
```

## 5. Scale math (`src/scale.ts`, pure functions, unit tested)

MapLibre uses 512 px tiles. At zoom `z` and latitude `φ`:

```
EARTH_CIRCUMFERENCE = 40075016.686  // metres, WGS84 equator
metersPerPixel(z, φ) = EARTH_CIRCUMFERENCE * cos(φ) / (512 * 2^z)
zoomFor(mpp, φ)      = log2(EARTH_CIRCUMFERENCE * cos(φ) / (512 * mpp))
```

Zoom offset between two panes at the same scale:
`zB = zA + log2(cos φB / cos φA)`

> **Correction:** an earlier draft had `log2(cos φA / cos φB)`, which has the sign
> backwards. Equal m/px means `cos φA / 2^zA = cos φB / 2^zB`. Higher-latitude panes
> sit at a *lower* zoom, because Mercator enlarges them.

Reference values for tests:
- `metersPerPixel(0, 0)` ≈ 78271.517
- Sydney (−33.8688) vs Vancouver (49.2827): Vancouver zoom = Sydney zoom − ≈0.348. Without the correction, Vancouver looks ≈27% wider (≈62% more area) than it really is.
- Round trip: `zoomFor(metersPerPixel(z, φ), φ)` equals `z` within 1e-9.

Note: the scale is exact at each pane's centre. At metro scale the error across the screen is negligible. At continent scale it isn't, which is acceptable for v0.1.

## 6. Sync behaviour

The driver is the pane the user is interacting with. On every `move` event of the driver:

1. Compute the new `metersPerPixel` from the driver's zoom and centre latitude.
2. Compute how far the driver's centre moved since the last frame, in metres east and north:
   - `dx = Δlng · (π/180) · R · cos φ`, `dy = Δlat · (π/180) · R` (R = 6378137)
   - Normalise Δlng across the ±180° antimeridian.
3. For each follower pane:
   - If `linked`, move its centre by the same (dx, dy) metres, converting back with the follower's own latitude.
   - Set its zoom to `zoomFor(metersPerPixel, followerLat)`.
   - Apply with `jumpTo` (no animation).
4. Update the state, then the URL (debounced).

Rules:
- **Scale is always synced.** The lock toggle only controls panning.
- **Loop guard:** set an `isSyncing` flag while applying `jumpTo` to followers, and ignore `move` events while it is set.
- **Zoom around the cursor or pinch point:** this shifts the driver's centre. Passing that shift on through step 2 makes the follower zoom around the same screen point. This is intended.
- **Repositioning doesn't propagate:** search results and "swap panes" move only the affected pane(s) and must not pan the other pane, even when linked.
- **Re-linking** keeps both panes where they are. The offset between them is whatever it is at that moment.
- **Zoom limits:** panes use minZoom 2 and maxZoom 19. If a follower's computed zoom falls outside that range, clamp the shared scale so every pane can show it (the driver stops too).
- Clamp latitudes to ±85°.

## 7. Interaction constraints

Maps stay north-up and flat, because rotation and tilt break the same-scale guarantee:
- `dragRotate: false`, `pitchWithRotate: false`, `touchPitch: false`, `maxPitch: 0`
- `touchZoomRotate.disableRotation()`, `keyboard.disableRotation()`

## 8. UI

**Layout**
- Viewport ≥ 768 px wide: panes side by side, 50/50.
- Narrower: stacked top and bottom.
- A thin divider between the panes.

**Per pane**
- Search box (top).
- Place label showing the name of the last search result. Once the centre is more than 15 km from where that place was found, the name dims, the detail line reads "32 km from Vancouver", and a recentre button jumps that pane back (moving only that pane, like search).
- Metric ruler: a custom component matching the UI (replaces MapLibre's `ScaleControl`, same 1/2/3/5 rounding). On desktop it sits in each pane's outer bottom corner (A left, B right) so the centred dock never covers it.
- No on-map attribution (removed at the owner's request; see §2).

**Global toolbar**
- Style switcher: Streets / Light / Dark / Satellite (/ Terrain).
- Link toggle (linked / unlinked).
- Swap panes button (swaps the two centres).

**Defaults (when the URL has no state)**
- Pane A: Sydney CBD (151.2093, −33.8688).
- Pane B: Vancouver downtown (−123.1207, 49.2827).
- Scale: Sydney at zoom 9 (≈127 m/px).
- Style: Streets. Linked: on.

## 9. Base map styles (`src/styles.ts`: the only place style URLs live)

All keyless.

| id | label | source |
|---|---|---|
| streets | Streets | `https://tiles.openfreemap.org/styles/liberty` |
| light | Light | `https://tiles.openfreemap.org/styles/positron` |
| dark | Dark | `https://tiles.openfreemap.org/styles/dark` |
| satellite | Satellite | EOX Sentinel-2 cloudless raster + Liberty labels |
| terrain | Terrain (stretch) | Liberty + hillshade from AWS Terrain Tiles |

**Switching:** call `setStyle()` on both panes. The camera must not move.

**Satellite (hybrid)**
- Raster source: `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-{YEAR}_3857/default/g/{z}/{y}/{x}.jpg`. Note the `{y}/{x}` order. `tileSize: 256`, `maxzoom: 14`.
- `YEAR` is a config constant. 2025 is the newest mosaic available (checked 2026-12-05; 2026 returns 404).
- Labels: fetch the Liberty style JSON and keep only its `symbol` layers (plus the sources, glyphs and sprite they need), with the raster layer underneath.
- ~~When a pane's zoom is above 14, show a small "Low-res imagery at this zoom" note in that pane.~~ Replaced (deviation): from zoom 11 up, each pane overlays the newest locally clear Sentinel-2 L2A scene, cut and toned per view by Microsoft Planetary Computer (keyless), and its note names the satellite and capture date. The EOX mosaic stays underneath and below zoom 11. See `src/scene.ts`.
- Satellite stops at zoom 15 (deviation): Sentinel-2 is 10 m a pixel, and past ~3× magnification it is only blur. Switching to Satellite deeper than that pulls both panes back to the limit together, keeping the shared true scale; other styles keep zoom 19.
- Attribution (exact wording required): `Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data {YEAR})`
- Licence: the 2018+ mosaics are non-commercial (CC BY-NC-SA), which is fine for personal use. If this ever goes commercial, switch to the 2016 mosaic (CC BY) or paid imagery.

**Terrain (stretch)**
- `raster-dem` source with `encoding: 'terrarium'` and tiles `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`, plus a `hillshade` layer below Liberty's roads and labels. Verify the URL and attribution before shipping.

OpenFreeMap is a free, as-is service and may change, so keep its URLs in this config file only.

## 10. Search

**A city means the whole city**: the place people mean by its name, never the city proper
inside it. "Paris" is Greater Paris, "Vancouver" is Metro Vancouver, "Los Angeles" is the Los
Angeles metro area; the city proper is still offered, below, tagged "city proper". In order:

- a hand-checked official boundary (`scripts/metros.json`: Greater Paris, Metro Vancouver, …),
  or one the city already has (New York City's five boroughs, Greater London, Greater Sydney);
- an existing entry the size of the whole urban area that carries the city's name
  (Community of Madrid, Metropolitan City of Rome, Istanbul Province);
- **drawn by us** from official definitions where a country publishes them: the United States'
  Metropolitan Statistical Areas (Census Bureau, 2023) are lists of counties, so each metro is
  the union of its counties' Census outlines (Los Angeles = LA County + Orange County). Ids "M" +
  CBSA code; `scripts/official_metros.py`, run with `--us-metros list1_2023.xlsx --us-counties
  cb_2023_us_county_500k.zip --us-pop cbsa-est2024-alldata.csv,prc-cbsa-est2024.csv`
  (populations: the Census Bureau's own metro estimates for July 2024, Puerto Rico included;
  needs shapely, pyshp and pyogrio: `python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt`);
- Australia's Greater Capital City Statistical Areas (ABS, 2021: Greater Sydney, Melbourne,
  Brisbane, Perth, Adelaide, Hobart, Darwin), simplified like the rest, run with
  `--au-gccsa GCCSA_2021_AUST_SHP_GDA2020.zip --au-pop abs-erp-gccsa.csv` (populations: the
  ABS estimated resident population, latest year, from the ABS Data API); ids "M9000" + state code;
- Canada's census metropolitan areas of 300,000+ people (Statistics Canada, 2021 Census
  boundaries and populations, shoreline-trimmed: Toronto, Montreal, Ottawa–Gatineau, Calgary, …),
  run with `--ca-cma lcma000b21a_e.zip --ca-pop 98100005-eng.zip` (populations: table
  98-10-0005 from the Statistics Canada data API); ids "M8" + CMA code. Vancouver stays Metro Vancouver
  (curated). Their areas run 1–7% above StatCan's "land area", which leaves out inland lakes and
  rivers; the outline, like any city boundary, takes them in;
- Europe's functional urban areas of 300,000+ people (Eurostat Urban Audit 2024, EU-OECD
  definition: the city and its commuting zone, built from whole municipalities; EU, EFTA, no UK),
  run with `--eu-fua URAU_RG_100K_2024_4326_FUA.geojson --eu-cities
  URAU_RG_100K_2024_4326_CITIES.geojson --eu-pop urb_lpop1.json --eu-city-pop urb_cpop1.json
  --eu-lau LAU_RG_01M_2024_4326.gpkg`; ids "M7" + country (letters as 000-675) + area number. Populations
  from Eurostat, latest year; Austria publishes none, so its areas count the 2024 population of
  the municipalities inside (the same method matches Eurostat to 0.1% elsewhere). Each area's city
  is found where Eurostat draws it: inside Eurostat's core city, the entry with Eurostat's name for
  it, else the one within 1.5× of Eurostat's population for that city ("Wien" → Vienna, shown as
  "Vienna metro area"); five names are set by hand (Athens, Antwerp, Valletta, …). Cities with a hand-checked boundary (Greater Paris, Milan,
  Barcelona, Lisbon, Amsterdam, …) keep it;
- nowhere else. A "metro area" or "Greater X" is a convention only some countries have, and each
  draws it its own way, so it is added country by country, only where the country itself defines
  its whole city, under its own name and with its official source (below). Everywhere else a
  city is the city as its country draws it (Shanghai: Shanghai Municipality; Lagos: Lagos
  State). GHSL's worldwide commuting zones, once added for every city as "X metro area", were
  retired in December 2026: they imposed one convention everywhere and some were plainly wrong
  (Johor Bahru as "Singapore metro area"; Ankara's Sincan district as a city).

**Brazil**: the regiões metropolitanas (created by state law) of the 15 cities IBGE ranks as
metropolises (REGIC 2018), the region proper as IBGE lists its members (Composição das RMs 2025;
Belo Horizonte's "colar" not included), shown as "Greater X" ("Grande X"); ids "M6076" + IBGE's
code. Outlines: IBGE's municipal mesh (malhas API), unioned. Population: IBGE estimates, 1 July
2025 (SIDRA 6579), summed. Brasília has no metropolitan region (its development region, RIDE,
spans three states), so it stays the Federal District. Greater Manaus is 127,876 km²: by law it
takes in 13 municipalities, most of them rainforest. Built with `--br-rm Composicao_RM_2025.xlsx,<cache dir>`.

**Mexico**: the 48 zonas metropolitanas that SEDATU, CONAPO and INEGI delimit ("Metrópolis de
México 2020", 345 municipalities; not the single-municipality metrópolis municipales or the zonas
conurbadas), shown as "X metropolitan area" (Mexico City's as "Greater Mexico City"); ids "M6484"
+ the report's code. Members: the report's annex tables, read from its PDF text (`pdftotext -raw`;
the count read must match the report's own, 48 and 345, or the build stops). Outlines and
population (Census 2020): INEGI's geographic catalogue service, per municipality; every zone's
summed population matches the report. Built with `--mx-zm MM2020.txt,<cache dir>`.

**Colombia**: DANE's urban agglomerations (aglomeraciones urbanas) of its four main cities, with
the members DANE lists ("Principales ciudades y sus conurbaciones en Colombia", 2022). Medellín's
and Barranquilla's are their legally constituted áreas metropolitanas (Ley 1625 of 2013) and are
named so; Bogotá (left out of that law) and Cali have none, so theirs keep DANE's name ("Bogotá
urban agglomeration"). Ids "M6170" + 001–004. Population: DANE's municipal projections for 2025,
summed. Outlines: IGAC's municipal limits by DANE code, served by the ANH geoviewer. Three
more legal áreas metropolitanas are drawn with the members their own bodies list: Bucaramanga
(AMB), Cúcuta (Decreto 508 of 1991) and Pereira (Centro Occidente, AMCO); M6170005–007.
Valledupar's is not drawn yet. Built with `--co-au PPED-AreaMun-2018-2042_VP.xlsx,<cache dir>`.

**South Africa**: its eight metropolitan municipalities are its whole cities, and their OSM
boundaries already are those municipalities; they are hand-checked entries in metros.json with
Stats SA's Census 2022 counts (Municipal fact sheet), under the names the municipalities use
("City of Tshwane", "eThekwini") and searchable by the city they're known by (Pretoria, Durban,
Gqeberha, East London, Bloemfontein).

**United Kingdom**: Greater London and England's metropolitan counties, the conurbations
around its regional cities: Greater Manchester (metros.json, both hand-checked), and West
Midlands, West Yorkshire, Merseyside, South Yorkshire, Tyne and Wear (drawn from their OSM
ceremonial-county boundaries, which are the metropolitan counties; M6826001–005; Merseyside and
Tyne and Wear trimmed to the coast). Each is found by its city (Birmingham, Leeds, Liverpool,
Sheffield, Newcastle). Population: ONS mid-2025 estimates (MYE2). Scotland's city regions and
the shire cities are not drawn yet: the city is shown as its council area or district.

**India**: the city is its municipal corporation (Greater Mumbai, BBMP, GHMC, Nagpur…), the unit
India governs and counts; Delhi is the National Capital Territory, and Chandigarh its union
territory. The census's own whole city, the urban agglomeration, has no published outline, so it
isn't drawn; India's statutory metropolitan regions are: the Mumbai Metropolitan Region (MMRDA)
and the Bengaluru Metropolitan Region (BMRDA: Bengaluru Urban, Bengaluru Rural and Ramanagara
districts, 8,005 km²; their Census 2011 totals, 11,695,110) are those cities' whole cities
(metros.json). Delhi's National Capital Region (NCR Planning Board Act, 1985; 55,083 km², 24
districts of four states; 58,157,286 at Census 2011, per the Board's draft Regional Plan 2041) is
a region, not Delhi's whole city: searchable as "Delhi NCR", never ranked above Delhi. scripts/cities.json sets each corporation's Census 2011 count (India's latest
census; table A-4 and the urban-agglomeration PCA), only where its OSM outline is the unit that
census counted (areas within ~10%), adds those Wikidata lacks, and removes rows that put a city's
name and population on its district's or taluka's outline (Jaipur, Varanasi, Pune; Agra's tehsil
→ Agra Nagar Nigam). Not yet: Chennai, Pune, Madurai, Visakhapatnam, Ahmedabad (their
corporations grew after 2011 and no official count covers today's area), Jaipur (split in 2020),
Chennai's (5,904 km² since 2022) and Hyderabad's metropolitan regions (OSM has both; no primary
population source yet), Pune's (OSM's outline is 10,352 km² against PMRDA's 6,914), Kolkata's
(not in OSM).

**Countries researched, to do** (their own whole-city definitions): Indonesia's metropolitan areas
(Perpres 60/2020 for Jabodetabek; paused: BPS's census tables and Dukcapil's GIS don't answer
from here). No such concept, so the
city stays as drawn: China (the administrative city, 市), Nigeria, Russia (urban okrugs),
Bangladesh (city corporations); Turkey's metropolitan municipality is the province.

**Regions drawn from OpenStreetMap**: where a statistics office defines the whole city as a
group of provinces or districts, it is drawn as the union of those parts' OpenStreetMap
boundaries, gaps between neighbours closed and trimmed to the coast with sea polygons from the
base map's tiles (`scripts/sea-from-tiles.mjs`); ids "M6" + ISO numeric country code + "001":
- Bangkok Metropolitan Region ("Bangkok and Vicinities": Bangkok, Samut Prakan, Nonthaburi,
  Pathum Thani, Nakhon Pathom, Samut Sakhon), M6764001; ~7,700 km² drawn vs 7,762 km² official.
  10,906,861, registered, 31 Dec 2024 (DOPA, via NSO Statistical Yearbook 2025, Table 1.5).
- Greater Tokyo, the Tokyo area of Japan's statistics (Tokyo, Kanagawa, Saitama, Chiba),
  M6392001; Tokyo's outlying islands left out; ~13,150 km². 36,986,000, estimate, 1 Oct 2024
  (Statistics Bureau of Japan, Table 2).
- Greater Osaka (大阪圏: Osaka, Hyogo, Kyoto, Nara) and Greater Nagoya (名古屋圏: Aichi, Gifu,
  Mie), the Statistics Bureau's other two great metropolitan areas, M6392002 and M6392003;
  ~18,500 and ~21,500 km². 17,899,000 and 11,087,000, estimates, 1 Oct 2024 (same table).
- Greater Buenos Aires (INDEC's Gran Buenos Aires: the Autonomous City and its 24 partidos),
  M6032001; the Paraná Delta islands of San Fernando and Tigre kept, the rivers' wide water cut
  out like the sea; ~3,990 km². 13,971,105, census 2022 final results (INDEC, Cuadros 1.1, 1.2).
- Seoul Capital Area (Seoul, Incheon, Gyeonggi), M6410001; Incheon's far Yellow Sea islands left
  out; ~11,700 km². 26,081,644, resident registration (citizens only), end of December 2025
  (Ministry of the Interior and Safety).
- Greater Taipei, the Taipei–Keelung metropolitan area (Taipei, New Taipei, Keelung), M6158001;
  Keelung's far islets left out; ~2,460 km². 6,844,174, household registration, end of December
  2025 (Ministry of the Interior open data ODRP013, summed over villages).
Built with `--osm-regions <cache dir>`.

**Outline detail**: each outline draws twice. A light one comes first (official metros simplified
to ~400 m, OpenStreetMap places to ~100 m), then the sharp one replaces it: official metros at
~30 m with coordinates to ~10 m (`src/data/urban-fine/<id>.json`, one file each, typically 4 KB
gzipped), OpenStreetMap cities and regions refetched at ~10 m (skipped past 150,000 km²: a
country's would run to megabytes). The area is measured again on the sharp line.

**Areas are ours**: every km² and ratio is measured from the outline drawn on the map
(`outlineArea`, on the sphere), never an official figure from elsewhere, which can describe a
different boundary (Wikidata's 12,145 km² Greater Sydney vs the 4,811 km² outline drawn). Built with
  `python3 scripts/build-places.py [workdir] --fua GHS_FUA_UCDB2015_GLOBE_R2019A_54009_1K_V1_0.gpkg`.

**Sources still from Wikidata**: the search index itself (names, aliases and populations of
11,000 places worldwide, where no single official source exists), the curated metros'
populations, and China's city types (municipality, prefecture-level, county-level city).

Search as you type, in three layers:

1. **Local index** (`src/data/places.tsv`, built by `scripts/build-places.py` from Wikidata, CC0):
   every country and every place of 200,000+ people with an OSM boundary, with aliases
   ("NYC", "München"). Loaded on first focus, matched in memory on every keystroke:
   accent/case-insensitive word starts, one typo forgiven from 4 letters, ranked by match then population.
2. **Photon** (`https://photon.komoot.io/api/`), built for type-ahead, for everything else
   (suburbs, small towns, streets, addresses): 200 ms after the last keystroke, from 2 characters,
   stale requests aborted, results cached, biased gently towards the pane's centre, re-ranked
   client-side (match, then kind of place). While a request runs, the previous answer is filtered locally.
3. **Nominatim** only on Enter if Photon fails. Its policy forbids autocomplete on the public
   server; it is also used, 1 request/second, for outlines by OSM id.

- Show up to 7 results, one per OSM object. Enter takes the highlighted (or top) result.
- An empty box shows the last 6 picks (this browser only).
- **Searching never changes the scale**, only the centre, and it never moves the other pane (see §6).

## 11. URL state

Hash format, written with `history.replaceState` (debounced 300 ms):

```
#v=1&s=streets&mpp=126.93&a=-33.86880,151.20930&b=49.28270,-123.12070&l=1&r=1
```

- `r` (added in v0.3 work): distance rings on/off.

- `a` and `b` are lat,lng with 5 decimals.
- Invalid or missing values fall back to the defaults.

## 12. Acceptance criteria

1. **Scale bar test:** both panes' scale bars show the same distance label at the same pixel length (±2 px), at zooms 5–17, for: Sydney vs Vancouver, Singapore vs Reykjavik (≈1.2 zoom offset), and Quito vs Oslo.
2. Zooming either pane by wheel, pinch, +/− buttons, double-click or keyboard updates both panes.
3. Linked: dragging either pane moves both by the same ground distance. Unlinked: only the dragged pane moves, and scale still syncs.
4. Rotation and tilt are impossible by mouse, touch or keyboard.
5. Switching style leaves both cameras exactly where they were.
6. Reloading restores the exact view from the URL.
7. No jitter or feedback loop during a fast pinch or drag.
8. Works in iOS Safari and Android Chrome in portrait (stacked layout).
9. ~~Attribution visible~~: dropped for personal use (see §2).
10. No API keys in the code.

## 13. Suggested structure

```
src/
  main.ts     // bootstraps panes and toolbar
  state.ts    // ViewState + URL read/write
  scale.ts    // pure math (unit tested)
  sync.ts     // driver/follower logic
  styles.ts   // style ids, URLs, satellite builder
  search.ts   // Nominatim client (Enter fallback, outlines)
  photon.ts   // type-ahead client + ranking
  place-index.ts // in-memory index of big places
  ui/         // toolbar, search box, notes
tests/
  scale.test.ts
```

## 14. Roadmap (not in v0.1)

- **v0.2: Overlays.** City/metro boundaries (with a note that official boundaries can mislead), transit lines, parks, building footprints. Per-pane style override.
- **v0.3: Personal anchors.** Home pins that centre each pane on "my place" (done: saved in localStorage, house menu on each card, H sends both panes home), distance rings (done: an adaptive 1-2-5 km set, giving 5/10/20 km at metro scale, toggled with R), and a ghost outline of one city laid over another (done: best overlap, centres, side by side, or dragged and turned by hand; `lo=` and `fp=dx,dy,rot` in the URL).
- **v0.4: More cities.** More than two panes and a "my cities" tray to drag cities onto panes.
- **Later:** life layer (draw a commute or run in one city and replay it in another), guess game, "where would it land?", postcard export, live local time with day/night shading and weather, live transit.
