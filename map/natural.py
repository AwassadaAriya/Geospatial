"""Natural system per parcel: wetland and open space cover, canopy change and heat of the parcel's hex,
and the natural share used by the zone targets.

Sources and rules are in docs/data/weights.json ("natural_sources", "targets.about"); the raw layers come from
`python map/fetch_extra.py natural` (data/raw/natural/). Called by `python map/pipeline.py score`, which writes
the columns into data/processed/expanded/parcels.parquet. A layer that is missing is reported and left empty.

  wetland_share       share of the parcel inside a MassDEP wetland polygon (any type)
  wetland_type        the wetland type covering most of the parcel, if any
  open_space_share    share of the parcel inside a City of Boston open space polygon
  natural_share       share of the parcel that is pervious OR wetland OR open space, counted once:
                      the part inside the wetland/open space union counts in full; on the rest of the parcel the
                      pervious share is 1 - NLCD 2021 impervious measured over that remainder
  hex_id              the 25 ha hex that covers the largest part of the parcel
  canopy_start_<period>, canopy_end_<period>, canopy_chg_<period>   tree canopy % at each end of the period and the change in points
  heat_index          July 2019 Heat Watch heat index (degrees F) of that hex, at the hour set in weights.json
"""
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_data import RAW, CRS, load_weights  # noqa: E402

NATURAL = RAW / "natural"


def layer(name):
    p = NATURAL / f"{name}.parquet"
    if not p.exists():
        print(f"  {name}: no data yet (run python map/fetch_extra.py natural)")
        return None
    return gpd.read_parquet(p).to_crs(CRS)


def covered(parcels, geom):
    """Area of each parcel inside one (multi)polygon. The polygon is split into its parts so the tree query stays cheap."""
    out = np.zeros(len(parcels))
    if geom is None or geom.is_empty:
        return out
    parts = shapely.get_parts(geom)
    tree = shapely.STRtree(parts)
    pi, gi = tree.query(parcels.geometry.values, predicate="intersects")
    a = shapely.area(shapely.intersection(parcels.geometry.values[pi], parts[gi]))
    np.add.at(out, pi, a)
    return out


def dominant(parcels, polys, col):
    """Value of `col` in the polygon covering the largest part of each parcel (None where none does)."""
    ov = gpd.overlay(parcels[["geometry"]].reset_index(names="_i"), polys[[col, "geometry"]], how="intersection", keep_geom_type=True)
    if ov.empty:
        return pd.Series(None, index=parcels.index, dtype=object)
    ov["_a"] = ov.area
    best = ov.sort_values("_a").drop_duplicates("_i", keep="last").set_index("_i")[col]
    return best.reindex(parcels.index)


def union(g):
    return None if g is None or g.empty else shapely.union_all(g.geometry.make_valid().values)


def parcel_natural(parcels, impervious_of):
    """Natural columns for each parcel. impervious_of(GeoDataFrame) -> impervious share 0-1 per row (NLCD 2021)."""
    src = load_weights()["natural_sources"]
    p = parcels[["geometry"]].copy()
    area = p.area.values
    out = pd.DataFrame(index=parcels.index)

    wet, opn = layer("wetlands"), layer("open_space")
    wet_u, opn_u = union(wet), union(opn)
    out["wetland_share"] = np.clip(covered(p, wet_u) / area, 0, 1)
    out["open_space_share"] = np.clip(covered(p, opn_u) / area, 0, 1)
    out["wetland_type"] = dominant(p, wet, "wetland_type") if wet is not None else None

    # natural share: wetland or open space in full, pervious ground on the rest (no double counting)
    both = shapely.union_all([g for g in (wet_u, opn_u) if g is not None]) if (wet_u is not None or opn_u is not None) else None
    wo = np.clip(covered(p, both) / area, 0, 1) if both is not None else np.zeros(len(p))
    imp_rest = parcels["impervious_frac"].astype(float).values.copy()     # parcels not touched: the whole-parcel value
    part = (wo > 1e-6) & (wo < 1 - 1e-6)
    if part.any():
        rest = gpd.GeoDataFrame(geometry=shapely.difference(p.geometry.values[part], both), crs=CRS)
        v = impervious_of(rest).values
        imp_rest[part] = np.where(np.isnan(v), imp_rest[part], v)
    out["natural_share"] = wo + (1 - wo) * (1 - np.nan_to_num(imp_rest, nan=1.0))
    out.loc[parcels["impervious_frac"].isna() & (wo == 0), "natural_share"] = np.nan

    # hex layers: the hex covering most of the parcel
    hexes = {k: layer(k) for k in src["hex"]}
    grid = next((h for h in hexes.values() if h is not None), None)
    if grid is not None:
        out["hex_id"] = dominant(p, grid[["hex_id", "geometry"]], "hex_id")
        for k, s in src["hex"].items():
            h = hexes[k]
            if h is None:
                continue
            h = h.set_index("hex_id")
            if "change_pts" in s:
                period = k.replace("canopy_", "")
                for col, name in ((s["start_pct"], f"canopy_start_{period}"), (s["end_pct"], f"canopy_end_{period}"), (s["change_pts"], f"canopy_chg_{period}")):
                    out[name] = out["hex_id"].map(h[col])
            else:
                v = h[s["value"]].where(h[s["value"]] > 0)          # 0 = no Heat Watch coverage in that hex
                out["heat_index"] = out["hex_id"].map(v)
    return out


def hex_table():
    """One row per hex: canopy start/end/change for each period and the heat index (for the map)."""
    src = load_weights()["natural_sources"]["hex"]
    t = None
    for k, s in src.items():
        h = layer(k)
        if h is None:
            continue
        h = h.set_index("hex_id")
        if "change_pts" in s:
            period = k.replace("canopy_", "")
            cols = {s["start_pct"]: f"p0_{period}", s["end_pct"]: f"p1_{period}", s["change_pts"]: f"chg_{period}"}
        else:
            h[s["value"]] = h[s["value"]].where(h[s["value"]] > 0)
            cols = {s["value"]: "heat"}
        part = h[list(cols)].rename(columns=cols)
        t = gpd.GeoDataFrame(part, geometry=h.geometry, crs=CRS) if t is None else t.join(part)
    return t


def report(p):
    n = len(p)
    print(f"natural layers over {n} parcels:")
    print(f"  wetland share > 0:    {int((p['wetland_share'] > 0).sum()):>6}  (wetland covers {p['wetland_share'].gt(0.5).sum()} parcels over half)")
    print(f"  open space share > 0: {int((p['open_space_share'] > 0).sum()):>6}  (open space covers {p['open_space_share'].gt(0.5).sum()} parcels over half)")
    for c in [c for c in p.columns if c.startswith("canopy_chg_")] + ["heat_index"]:
        if c in p:
            v = p[c]
            print(f"  {c:26s} {v.min():7.2f} .. {v.max():7.2f}  (median {v.median():.2f}, missing {int(v.isna().sum())})")
    print(f"  natural share: mean {p['natural_share'].mean():.3f} | pervious only: {(1 - p['impervious_frac']).mean():.3f}")
