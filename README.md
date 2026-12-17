# Ceding Ground: Boston's waterfront negotiation

Aniruddha Kulkarni, Manini Banerjee, Awassada Ariyaphuttarat
Generative Ground (geospatial intelligence), Master in Design Engineering, Harvard Graduate School of Design

Live site: https://ceding-ground.vercel.app

Ceding Ground is a map site about Boston's inner waterfront as the sea rises. We started from this research question: how is urbanization changing Boston's capacity to buffer heat and stormwater, and how does this change overlap with areas projected to experience sea-level-rise inundation? Working through the data shifted the question. Two systems claim the same ground. The natural system (shore, wetlands, open space, the tide itself) is moving back onto land the city filled and paved. The urban system (stations, fire stations, schools, the streets between them) depends on that same land. The site asks where the city should hold its ground, where it should give ground back to the water, and what each choice costs. It walks through the evidence in a short guided story, then lets the visitor make those choices with a protect tool and see the five sites where we would build.

## Study area

The study area covers 10 Boston neighbourhoods along the inner harbour: East Boston, Charlestown, North End, West End, Downtown, Chinatown, Leather District, South End, South Boston and South Boston Waterfront. It holds 21,176 parcels. A parcel is one property lot as the City of Boston's assessor records it. East Boston uses the FY26 assessing data and the other nine neighbourhoods use FY25.

The flood scenarios are Climate Ready Boston's high-tide extents. An extent is the area average monthly high tide would cover, drawn as polygons on the map. We use two of them. One is +21 in of sea level rise, expected around the 2050s. The other is +36 in, expected around the 2070s. "Today" means no sea level rise. The extents show where water reaches, not how deep it is.

## How to read the site

The site opens on a guided story of seven steps. The arrows or the numbered dots move between them.

1. **The ground today.** Every parcel is coloured from teal (nature leads) to charcoal (the city leads). The step shows how little of the shore band is natural ground.
2. **The water returns.** The +36 in high tide is drawn over the same parcels. Little of what it floods is ground where the city leads.
3. **Neighbourhood by neighbourhood.** The Grid view (below) shows each neighbourhood from the shore inland.
4. **What breaks.** Transit stations and critical facilities that flood or get cut off at +36 in, and the trips and households that lose their route.
5. **What can change sides.** The public paved parcels that touch the +36 in flood. This is the land that could be given back to the water.
6. **Choose.** The protect tool (below).
7. **What we'd build.** Five intervention sites (below).

"Explore freely" at the end opens every layer, the four views (Basemap, Etching, Overprint, Grid) and the flood switch (Today, +21 in, +36 in).

**The protect tool.** In the Choose step, click a flooded station or facility to protect it. You can protect 3. A protected station stays open, and the model recounts the trips. A protected facility keeps its households' route to it. Every protection cedes to nature the flooded public paved parcels within 150 m of it. Click a protected one again to free it, or press Reset. The scoreboard gives four numbers:

- **protections used**, out of 3
- **modelled trips saved**, weekday trips that get their path back
- **households reconnected**, households that regain a dry route to a facility
- **ha ceded to nature**, the area of the ceded parcels

Hectares here count the whole area of each parcel, not only its flooded part. Details below the scoreboard list the stations flooded and cut off, the trips still lost and the households still without a dry route.

**The Grid view** draws the same parcels without a map, in three experiments. A chip line above each one names the colours: Nature leads to City leads, Public paved, Under water.

- **Strips.** One row per neighbourhood, from the shore on the left to inland on the right. Each bar is one parcel, as wide as its area. The dashed line closes the 150 m band where nature should lead.
- **Pixel field.** The study area as squares, one square = 100 m. Stations are small squares, hollow when cut off.
- **Plots.** One dot = 1 ha of parcel land. Dots fill from the shore, top-left first. The % is the share that is natural or under water. It rises only when water reaches city ground.

The headline above each experiment names the neighbourhood that changes most.

**What we'd build.** Five cards along the bottom show the five largest clusters of flooded public paved land outside the airport. Each site gets one of three interventions. Living Edge is constructed marsh and floating wetland. Unpave and Absorb is bioswales and rain gardens where pavement comes up. Productive Waterfront is raised walkways over floodable ground. A card tilts the map to its site with white 3D buildings around it. It also opens a panel with the team render, the site's size in whole-parcel hectares, the status of the nearest high-weight station or facility, and what the intervention cannot do there. Links open Street View from the nearest street and a satellite view.

## Key findings

All numbers are at +36 in (2070s) unless stated. Trips are modelled (see Limits).

- 10 transit stations flood and 17 more stay dry but are cut off from the main network, while at +21 in no station floods.
- These closures cost 77,490 modelled weekday trips, 25% of all modelled trips, and reopening Aquarium alone would win back 42,599 of them, more than any other station.
- Households with no dry street route to a fire station rise from 81 at +21 in (2 fire stations flooded) to 2,157 at +36 in (3 flooded).
- Within 150 m of the shore, where we say nature should lead, only 34.7% of parcel area is unpaved, wetland or open space, against our draft target of 70%.
- 421 public paved parcels touch the +36 in flood, with 155.1 ha of their land under water, up from 105 parcels and 45.1 ha at +21 in.
- Impervious cover hardly moved between 2001 and 2021, from 83.4% to 83.9% of parcel area across all 21,176 parcels, a change within the error of the NLCD method.

The impervious figures are area-weighted means of `impervious_share_2001` and `impervious_frac` in `data/processed/expanded/parcels.parquet`. Impervious means paved or built over, so water cannot soak in. The other numbers are printed by `map/export_web.py` and `map/network.py` and stored in `docs/data/stats.js` and `docs/data/network.js`.

## Modelled vs published

| Data or value | Source or method |
|---|---|
| **Published data** | |
| Parcels, owners, land use | City of Boston Assessing, Property Assessment FY25 and FY26 |
| High-tide extents, +21 in and +36 in | Climate Ready Boston |
| Social vulnerability | Climate Ready Boston |
| Neighbourhood boundaries | Boston Neighborhood Boundaries (BPDA), Analyze Boston |
| Impervious surface, 2001 and 2021 | NLCD 2021 release, 30 m cells (MRLC) |
| Elevation | USGS 3DEP, 1 m |
| Rapid transit lines and stations | MassGIS MBTA Rapid Transit |
| Station ridership | MBTA Open Data Portal, Fall 2025 gated entries, rail ons and Silver Line boardings |
| Critical facilities | Analyze Boston (schools, fire, police, hospitals, community centres) |
| Electrical substations | Eversource GIS and EFSB |
| Food stores | USDA SNAP Retailer Locator |
| Commute by transit, households with no car | US Census ACS via Esri Living Atlas |
| Wetlands | MassDEP Wetlands (2005) via MassGIS |
| Open space | City of Boston Open Space, Analyze Boston |
| Tree canopy change and heat index | City of Boston Canopy Change Assessment, July 2019 Heat Watch |
| Street centrelines | Boston Street Segments, Analyze Boston |
| Logan Airport boundary, 3D buildings | OpenStreetMap, buildings served by OpenFreeMap |
| **Our modelled values** | |
| Flood status of a station | Under water when at least 25% of a 40 m circle around it is inside the flood extent |
| Node weights | Each station's percentile rank on weekday ridership, betweenness (how many shortest paths through the network pass through it) and no-car households within an 800 m walk, weighted 0.5, 0.3 and 0.2. Facilities rank on households served and the extra distance if they close, 0.5 each |
| Trips lost | Trips from station i to j are proportional to trip starts at both ends. A trip is lost when either end is closed or the two ends fall in different parts of the network |
| Fallbacks | For each flooded facility, the nearest dry one of the same group by street distance, with flooded street segments removed |
| Substation service | Each parcel and facility is assigned to its nearest substation in a straight line |
| Who leads | A value per parcel from 0 (nature leads) to 1 (city leads). Nature leads within 150 m of the shore. The city leads within a buffer (a set distance around a point) of 200 m times the node weight around critical facilities and stations with weight 0.5 or more. The two blend in between |
| Intervention sites | Flooded public paved parcels within 75 m of each other form clusters, airport land is removed, and the five largest by whole-parcel area are kept. The share of a site inside the 150 m band and the distance to a high-weight node choose its intervention |

## Our weights

Every weight and threshold we chose lives in [docs/data/weights.json](docs/data/weights.json). The file is marked `"status": "draft"`, and every value in it is a default for the team to revise. It holds:

- each layer's class (natural, urban or contested), with a source and a one-sentence rationale
- the public paved rule (`contested_rule`): public or tax-exempt owners and at least 50% paved
- the flood status thresholds for stations and substations
- the Who leads field (`significance_field`) and the per-zone targets
- the natural layers' sources and how parcels read them (`natural_sources`)
- node weights, the trip model, facility groups and the street flooding rule, and the substation assumption
- the Grid view settings, the protect tool's budget and radius, and the story's labelling rules
- the intervention rules, including the airport exclusion and the Street View rule
- the full rebuild command (`rebuild`)

The page reads the file directly, so a change to a layer's class or a page-side threshold shows on reload. To change anything that affects the data, edit the value and rerun the chain from the repo root inside `.venv`:

```sh
python map/pipeline.py score && python map/network.py && python map/significance.py && python map/export_web.py && python map/ink_grid.py && python map/grid_data.py && python map/sites.py && python map/stamp_version.py
```

`significance.py` prints the spread of the field and whether each zone meets its target. `sites.py` prints the parcels it drops as airport land, what each intervention rule captures and the five sites.

## Rebuild

Needs Python 3.12 and [uv](https://docs.astral.sh/uv/). The print export also needs Node 22 or later and Google Chrome.

```sh
uv venv --python 3.12 .venv && source .venv/bin/activate
uv pip install -r requirements.txt

python map/fetch_extra.py            # or: python map/fetch_extra.py natural   (wetlands, open space, canopy and heat hexes only)
python map/pipeline.py dem parcels assets assets_city nlcd features score
python map/network.py                # transit graph, node weights, trips lost, facility fallbacks, substations
python map/significance.py           # the Who leads field and the zone targets
python map/export_web.py             # docs/data/*.js for the map, and the story numbers
python map/ink_grid.py               # the Overprint view (docs/data/ink.js)
python map/grid_data.py              # the Grid view (docs/data/grid.js)
python map/sites.py                  # the five intervention sites (docs/data/sites.js)
python map/stamp_version.py          # version stamp in docs/index.html, so a reload never mixes old and new files
```

To view the site locally, serve `docs/` with `python -m http.server 8000 --directory docs` and open `http://localhost:8000`. With that server running, `node map/print_export.mjs` saves high-resolution images of the Grid views, the basemap and every story step to `screenshots/print/` for the book.

`fetch_extra.py` with no argument fetches the base layers (food stores, census tracts, MBTA lines, stops and ridership, street centrelines) and the natural layers (`data/raw/natural/`). `pipeline.py score` adds the natural columns to each parcel through `map/natural.py`. The Logan Airport boundary (`data/raw/logan_airport.geojson`) was saved once from OpenStreetMap and is committed.

Downloads are saved in `data/raw`, and stages skip any file that already exists there. Add `--refresh` to download them again, e.g. `python map/pipeline.py --refresh nlcd features score`. This only refreshes what `pipeline.py` downloads (west parcels, west DEM, assets, NLCD). A DEM is a digital elevation model, a raster of ground height. `fetch_extra.py` keeps its own cache, and `python map/fetch_extra.py natural --refresh` downloads the natural layers again. Refreshing `parcels` pulls the live assessing service, so the parcel count can change.

East Boston's parcels, the DEM and a few other inputs come from the notebook `east_boston_slr_baseline_(2).ipynb`. They are committed, so the steps above work without it, but rebuilding them from scratch needs the notebook. See [data/README.md](data/README.md) for which files, and for how impervious surface is measured and its caveats.

On macOS with python.org Python, downloads may fail with `CERTIFICATE_VERIFY_FAILED`. Fix it with `export SSL_CERT_FILE=$(python -m certifi)`.

## Repo layout

```
map/
  load_data.py        study area, file paths, loaders shared by every script
  fetch_extra.py      downloads base and natural layers, MBTA ridership, street centrelines
  pipeline.py         parcels, DEM, assets, NLCD impervious, per-parcel features and scores
  natural.py          wetland, open space, canopy, heat and natural share per parcel
  network.py          transit graph, node weights, trips lost, facility fallbacks, substations
  significance.py     the Who leads field and the zone targets
  export_web.py       writes docs/data/*.js and the story numbers
  ink_grid.py         dot grids for the Overprint view
  grid_data.py        cells, parcels and places for the Grid view
  sites.py            the five intervention sites
  stamp_version.py    version stamp for docs/index.html
  print_export.mjs    high-resolution images for the book
docs/                 the site (static, no build step)
  index.html          page and script order
  app.js              maps, story, legend, protect tool, site cards
  grid.js             the Grid view
  network_tool.js     the protect tool's trip and household recount
  overprint.js        the Overprint view
  style.css           styles
  data/weights.json   our draft weights and rules
  data/*.js           exported layers and results
  img/interventions/  team renders
data/
  README.md           data sources and impervious surface notes
  raw/                downloads and committed inputs
  processed/          DEMs, impervious raster, parcels and network results
screenshots/          check images and print exports
```

## Limits

- **Trips are modelled.** No origin-destination data is published for the MBTA, so trips between stations are estimated from trip starts at both ends. The counts show relative loss, not real rider numbers.
- **Flood extents have no depth.** A parcel or station counts as flooded by area inside the extent. Shallow and deep water look the same.
- **Logan Airport is left out of the sites.** Massport-owned parcels and parcels inside the airport boundary are dropped before the sites are chosen, 120 parcels and 213.4 ha. This also removes Massport land in the Seaport and Charlestown. The other steps still count airport parcels.
- **Substation service is assumed.** No service territories are published, so each parcel goes to its nearest substation in a straight line.
- **Parcel years are mixed.** East Boston uses FY26 assessing data and the other neighbourhoods use FY25.
- **Hectares are whole parcels.** The protect tool and the site cards count each parcel's full area, even when only part of it floods.
- **Weights are drafts.** Node weights, the Who leads field, targets and intervention rules are our choices, set in `docs/data/weights.json`.
- **Impervious surface is coarse.** NLCD cells are 30 m, larger than most Boston lots. See [data/README.md](data/README.md).

## Credits

Data: Climate Ready Boston, City of Boston Assessing, Analyze Boston, City of Boston Open Space, City of Boston Canopy Change Assessment and Heat Watch, MassGIS (MBTA Rapid Transit, MassDEP Wetlands), MBTA Open Data Portal, Eversource GIS and EFSB, USDA SNAP, US Census ACS via Esri Living Atlas, NLCD (MRLC), USGS 3DEP, OpenStreetMap contributors. Full file-by-file sources are in [data/README.md](data/README.md).

The map credits read: Esri Light Gray Canvas · Analyze Boston · US Census ACS via Esri Living Atlas · Esri World Imagery · Climate Ready Boston · City of Boston Assessing · MassDEP Wetlands (2005) via MassGIS · City of Boston Open Space, Analyze Boston · City of Boston Canopy Change Assessment · City of Boston Canopy Change Assessment (Heat Watch heat index) · MassGIS MBTA Rapid Transit · Eversource GIS and EFSB · USDA SNAP · NLCD 2021. The 3D buildings in What we'd build are credited "OpenFreeMap, © OpenStreetMap contributors". OpenStreetMap data is available under the Open Database License.
