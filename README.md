# Boston sea level rise map
Research question: How is urbanization changing Boston's capacity to buffer heat and stormwater, and how does this change overlap with areas projected to experience sea-level-rise inundation?

## Rebuild the data

Needs Python 3.12 and [uv](https://docs.astral.sh/uv/).

```sh
uv venv --python 3.12 .venv && source .venv/bin/activate
uv pip install -r requirements.txt

python map/fetch_extra.py            # or: python map/fetch_extra.py natural   (wetlands, open space, canopy and heat hexes only)
python map/pipeline.py dem parcels assets assets_city nlcd features score
python map/network.py
python map/significance.py
python map/export_web.py
python map/ink_grid.py
```

## Our weights

Every weight and threshold we chose lives in [docs/data/weights.json](docs/data/weights.json) (`"status": "draft"`). It holds:
- each layer's class (natural, urban or contested), with a source and a one-sentence rationale;
- the public paved rule;
- the flood status thresholds for stations and substations;
- the significance field;
- the natural layers' sources and how parcels read them (`natural_sources`), and the natural share definition used by the targets;
- node weights (the station formula and coefficients), the trip model, facility groups and street flooding rule, the substation assumption;
- per-zone targets.

The page reads the file directly, so a change to a layer's class or a page-side threshold shows on reload. A change that affects the data needs this rerun:

```sh
python map/pipeline.py score && python map/network.py && python map/significance.py && python map/export_web.py && python map/ink_grid.py
```

`significance.py` prints the spread of the field and whether each zone meets its target. `pipeline.py score` adds the natural columns per parcel (`map/natural.py`). `network.py` results are drawn on the map through `docs/data/network.js`: pick Today, +21 in or +36 in at the top of the Urban layers (`?sc=` in the URL).

Downloads are saved in `data/raw`, and stages skip any file that already exists there. Add `--refresh` to download them again, e.g. `python map/pipeline.py --refresh nlcd features score`. This only refreshes what `pipeline.py` downloads (west parcels, west DEM, assets, NLCD). `fetch_extra.py` keeps its own cache; `python map/fetch_extra.py natural --refresh` downloads the natural layers (`data/raw/natural/`) again. Refreshing `parcels` pulls the live assessing service, so the parcel count can change.

East Boston's parcels, the DEM and a few other inputs come from `east_boston_slr_baseline_(2).ipynb`. They are committed, so the steps above work without it, but rebuilding them from scratch needs the notebook. See [data/README.md](data/README.md) for which files, and for how impervious surface is measured and its caveats.

On macOS with python.org Python, downloads may fail with `CERTIFICATE_VERIFY_FAILED`. Fix it with `export SSL_CERT_FILE=$(python -c "import certifi; print(certifi.where())")`. 
