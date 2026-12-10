# City Size

Compare any two places side by side at the same true scale. Both maps always show the
same metres per pixel, corrected for latitude (Mercator enlarges high-latitude cities, so
Vancouver sits ~0.35 zoom levels below Sydney to match it).

Personal home-lab tool. No API keys, no backend. Spec: [`docs/SPEC.md`](docs/SPEC.md).

## Run

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # scale math, sync, URL state, search client
npm run build    # static site in dist/
```

## Use

- **Landing page** at the bare URL: pick two places, or one of the ready-made city pairs (a
  random handful each visit; *Surprise me* draws from all). Beside it, a live demo cycles
  through city pairs, each drawn first at the size a flat map gives it, then at its true size.
  Shared links (`#…`) skip it; the logo in the dock and the browser's Back button return to it.
- **Change city:** start typing in a pane's search box: big places appear instantly, smaller ones and addresses a moment later. Enter takes the top result; an empty box lists your recent picks.
- **Zoom/pan** either map; the other follows at the same scale.
- **Outlines and the answer:** cities, regions and countries show their outline, plus the other pane's outline moved over at true size (dashed). The bar above the dock says how many times bigger one is; `F` fits both, `O` (or the dock button) hides both outlines and the bar. The tint fades once you zoom inside a place. Outlines draw light first, then sharpen (~30 m for official metro areas, ~10 m for OpenStreetMap cities and regions) a moment later.
- **Tour:** the first visit to the maps opens a short walkthrough of every feature, each with something to try (search, drag, turn, layouts, zoom, swap, styles, rings, home). It notices when you've done it and moves on; Skip and Back work throughout, `Esc` closes it and `←` `→` step through it. Replay with `T` or the dock's help button.
- **Layouts:** the other place is laid over each map by best overlap (moved to share the most ground, worked out by FFT cross-correlation of the two shapes), centres (middle on middle; the centre of mass, or the point deepest inside for a crescent or a bay), side by side (same scale, bottoms level), or free: drag the dashed shape anywhere, Shift-drag or `[` `]` to turn it. The dock's layout button lists them. Both panes always show the same pairing, and a shared link keeps it.
- **Hinge** on the divider: link/unlink panning, swap panes.
- **Dock** at the bottom: base map style, distance rings, and the shared scale.
- **Home pins:** use the house button on a card to set home at the centre dot. `H` sends each pane to its home. Homes are saved only in this browser.
- **Distance rings** around each centre: 5/10/20 km at city scale, adapting as you zoom.
- The URL holds the whole view, so bookmark it to come back.

| Key | Action |
| --- | --- |
| `/` · `⇧/` | Search map A · map B |
| `L` | Link / unlink panning |
| `X` | Swap panes |
| `R` | Distance rings on / off |
| `H` | Send both panes home |
| `F` | Fit both places |
| `O` | Outlines and size on / off |
| `M` | Next layout |
| `B` · `C` · `S` · `D` | Best overlap · Centres · Side by side · Free (drag) |
| `[` `]` | Turn the other place 5° (Shift: 15°) |
| `0` | Back to best overlap |
| `T` | The tour again |
| `1`–`5` | Streets · Light · Dark · Satellite · Terrain |

## Data

OpenFreeMap / OpenStreetMap (vector maps), EOX Sentinel-2 cloudless 2025 (satellite
when zoomed out, CC BY-NC-SA, non-commercial), Copernicus Sentinel-2 L2A scenes via
Microsoft Planetary Computer (satellite from zoom 11: the newest locally clear scene,
dated on each pane), Mapzen/AWS Terrain Tiles (hillshade), the search index (`src/data/places.tsv`, built from Wikidata by `scripts/build-places.py`), official metro-area boundaries drawn into `src/data/urban/` with official populations (US Census Bureau metropolitan areas and 2024 estimates, public domain; Australian Bureau of Statistics Greater Capital City areas and resident population estimates, CC BY 4.0; Statistics Canada 2021 census metropolitan areas, Open Government Licence – Canada; Eurostat 2024 functional urban areas, © European Union, administrative boundaries © EuroGeographics; SEDATU/CONAPO/INEGI zonas metropolitanas with INEGI outlines and 2020 census population; IBGE metropolitan regions, DANE urban agglomerations with IGAC municipal limits, municipal mesh and 2025 population estimates; regions drawn from OpenStreetMap boundaries trimmed to the coast with official populations: the Bangkok Metropolitan Region with the Thai National Statistical Office's 2024 registered population, Greater Tokyo with the Statistics Bureau of Japan's 2024 estimate, Greater Buenos Aires with INDEC's 2022 census, the Seoul Capital Area with the Korean Ministry of the Interior and Safety's 2025 resident registration, Greater Taipei with Taiwan's Ministry of the Interior's 2025 household registration; Indian municipal corporations with the Census of India 2011 counts, Office of the Registrar General & Census Commissioner), Photon by komoot (search as you type), Nominatim (Enter fallback and outlines). Every area shown is
measured by the app from the outline it draws, never taken from elsewhere, so the numbers
always match the shapes (OSM country outlines include coastal waters, and so do their areas).
The landing demo's city outlines are bundled from OpenStreetMap in `src/data/`.
On-map credits are turned off for personal use. Credits stay on each source in
`src/styles.ts`; turn the attribution control back on in `src/pane.ts` before hosting
this publicly.
