"""Significance field: per parcel, 0 = nature leads, 1 = city leads.

Every parameter comes from docs/data/weights.json ("significance_field", "node_weights", "targets").
  - nature leads within nature_band_m of the current shoreline (edge of the census land outline)
  - the city leads within city_buffer_m of an anchor: critical facilities, and transit stations
    whose node weight is at least transit_min_node_weight (substations optional)
  - between the two zones the value blends linearly:  beyond_band / (beyond_band + beyond_buffer)
  - a parcel inside both zones gets overlap_value
Distances run from the nearest edge of each parcel. Writes significance, sig_zone, dist_shore_m and
dist_anchor_m into data/processed/expanded/parcels.parquet (and parcels.csv); export_web.py sends
significance to the map.

Run after `pipeline.py score` (which rewrites parcels.parquet without these columns):
    python map/significance.py
"""
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from shapely.geometry import box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_data import ROOT, RAW, EXP, CRS, load_assets, load_scored, load_weights  # noqa: E402


def shoreline_water(parcels):
    """Water = everything around the study area that is not census land."""
    land = unary_union(gpd.read_parquet(RAW / "land_tracts.parquet").to_crs(CRS).geometry.values)
    frame = box(*parcels.total_bounds).buffer(3000)
    return frame.difference(land)


def distance_to_water(geoms, water):
    """Nearest-edge distance from each parcel to water (0 if the parcel touches water)."""
    edges = shapely.get_parts(shapely.boundary(water))
    segs = []
    for e in shapely.get_parts(edges):                          # split rings into short pieces so the tree helps
        c = shapely.get_coordinates(e)
        segs += [shapely.linestrings(c[i:i + 50]) for i in range(0, len(c) - 1, 49)]
    tree = shapely.STRtree(segs)
    _, dist = tree.query_nearest(geoms, return_distance=True, all_matches=False)
    shapely.prepare(water)
    return np.where(shapely.intersects(water, geoms), 0.0, dist)


def anchors(cfg, nw):
    """City anchors from weights.json: which node types count, and the node weight a station needs."""
    pts, kinds = [], []
    if cfg["city_anchors"].get("critical_facilities"):
        a = load_assets()
        a = a[a["asset_type"] != "station"]
        w = a["asset_type"].map(nw["critical_facilities"]).fillna(1.0)
        a = a[w > 0]
        pts += list(a.geometry.representative_point()); kinds += ["critical facility"] * len(a)
    if cfg["city_anchors"].get("transit_stations"):
        st = gpd.read_parquet(RAW / "mbta_stops.parquet").to_crs(CRS).drop_duplicates("STATION")
        tw = nw["transit_stations"]
        w = st["STATION"].map(tw.get("by_name", {})).fillna(tw["default"])
        st = st[w >= cfg["transit_min_node_weight"]]
        pts += list(st.geometry); kinds += ["transit station"] * len(st)
    if cfg["city_anchors"].get("substations"):
        su = gpd.read_file(ROOT / "data" / "electrical-infrastructure" / "ElecSubstations.geojson").to_crs(CRS)
        su = su[su["NAME"].notna()].drop_duplicates("NAME")
        sw = nw["substations"]
        su = su[su["NAME"].map(sw.get("by_name", {})).fillna(sw["default"]) > 0]
        pts += list(su.geometry); kinds += ["substation"] * len(su)
    return np.array(pts, dtype=object), pd.Series(kinds).value_counts().to_dict()


def compute(parcels, W):
    cfg, nw = W["significance_field"], W["node_weights"]
    geoms = parcels.geometry.values
    d_shore = distance_to_water(geoms, shoreline_water(parcels))
    pts, counts = anchors(cfg, nw)
    print("city anchors:", counts)
    _, d_anchor = shapely.STRtree(pts).query_nearest(geoms, return_distance=True, all_matches=False)

    a = np.maximum(d_shore - cfg["nature_band_m"], 0)          # how far beyond the nature band
    b = np.maximum(d_anchor - cfg["city_buffer_m"], 0)          # how far beyond the nearest city buffer
    in_nature, in_city = a == 0, b == 0
    with np.errstate(invalid="ignore", divide="ignore"):
        s = np.where(in_nature & in_city, cfg["overlap_value"],
            np.where(in_nature, 0.0, np.where(in_city, 1.0, a / (a + b))))
    zone = np.select([in_nature & in_city, in_nature, in_city], ["overlap", "nature", "city"], "blend")
    return pd.DataFrame({"significance": s, "sig_zone": zone, "dist_shore_m": d_shore.round(1),
                         "dist_anchor_m": d_anchor.round(1)}, index=parcels.index)


def report(p, W):
    s = p["significance"]
    print(f"\nsignificance over {len(p)} parcels (0 = nature leads, 1 = city leads)")
    print(f"  nature zone (exactly 0): {int((p.sig_zone == 'nature').sum()):>6}")
    print(f"  city zone   (exactly 1): {int((p.sig_zone == 'city').sum()):>6}")
    print(f"  both zones  (overlap, {W['significance_field']['overlap_value']}): {int((p.sig_zone == 'overlap').sum()):>6}")
    blend = s[p.sig_zone == "blend"]
    print(f"  blend between:           {len(blend):>6}")
    counts, edges = np.histogram(blend, bins=10, range=(0, 1))
    for c, lo, hi in zip(counts, edges[:-1], edges[1:]):
        print(f"    {lo:.1f}-{hi:.1f}  {c:>6}  {'#' * int(round(60 * c / max(counts.max(), 1)))}")
    print("  by neighbourhood (mean):", p.groupby("neighborhood")["significance"].mean().round(2).sort_values().to_dict())

    w = p["area_m2"].fillna(0); imp = p["impervious_frac"].fillna(0)
    print("\ntargets (area-weighted, NLCD 2021 impervious):")
    for name, t in W["targets"].items():
        if name == "about":
            continue
        m = p["sig_zone"] == t["zone"]
        if not m.any():
            print(f"  {name}: no parcels in zone '{t['zone']}'"); continue
        urban = float((imp[m] * w[m]).sum() / w[m].sum())
        if "natural_share_min" in t:
            have, want, kind = 1 - urban, t["natural_share_min"], "natural"
        else:
            have, want, kind = urban, t["urban_share_min"], "urban"
        print(f"  {name} ({int(m.sum())} parcels): {kind} share {have:.0%}, target >= {want:.0%} -> {'met' if have >= want else 'not met'}")


def main():
    W = load_weights()
    p = load_scored()
    p = p.drop(columns=[c for c in ["significance", "sig_zone", "dist_shore_m", "dist_anchor_m"] if c in p.columns])
    p = p.join(compute(p, W))
    report(p, W)
    p.to_parquet(EXP / "parcels.parquet")
    p.drop(columns="geometry").to_csv(EXP / "parcels.csv", index=False)
    print(f"\nwrote significance into {EXP / 'parcels.parquet'} ({len(p)} parcels)")


if __name__ == "__main__":
    main()
