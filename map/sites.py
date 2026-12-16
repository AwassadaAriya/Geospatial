"""Where our three interventions go, placed by the data (weights.json "interventions", draft).

Sites are clusters of public paved parcels (contested_rule) that touch the +36 in flood, minus airport land (interventions.exclude:
Massport-owned parcels and parcels inside the Logan Airport boundary, data/raw/logan_airport.geojson); parcels within cluster_within_m
of each other join one cluster. Clusters are ranked by whole-parcel area; the top keep_top become the story's sites.
Each cluster gets one intervention by the rules in weights.json, tried in order (Productive Waterfront, Living Edge,
otherwise Unpave and Absorb). For each site: a readable name, the intervention, parcels, hectares (whole-parcel area),
the nearest high-weight node it helps keep open, a one-line shortfall computed from the data, and where to look.

Reads data/processed/expanded/parcels.parquet and data/processed/network/{stations,facilities}.csv (run map/network.py
and map/significance.py first). Writes docs/data/sites.js.
    python map/sites.py
"""
import re
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_data import ROOT, CRS, load_scored, load_weights  # noqa: E402
from significance import shoreline_water  # noqa: E402
from export_web import to_geojson, write  # noqa: E402

NET = ROOT / "data" / "processed" / "network"
IMG = ROOT / "docs" / "img" / "interventions"


def clean_name(n):
    """Display name: 'Engine CO. 9, 2' -> 'Engine 9'; a trailing ', N' or '*' goes; all-caps words get title case.
    The same rule as cleanName() in docs/app.js."""
    n = str(n).strip()
    n = re.sub(r"\*+$", "", n).strip()
    n = re.sub(r",\s*\d+$", "", n)
    n = re.sub(r"\b(Engine|Ladder|Rescue|Tower)\s+CO\.?\s+", r"\1 ", n, flags=re.I)
    return " ".join(w.title() if len(w) > 3 and w.isupper() else w for w in n.split())


def nodes():
    """Stations and critical facilities with their node weight (map/network.py) and state at +36 in."""
    st = pd.read_csv(NET / "stations.csv")
    st = pd.DataFrame({"name": st["name"], "kind": "station", "weight": st["weight"], "x": st["x"], "y": st["y"],
                       "status": st["status_36"]})
    fa = pd.read_csv(NET / "facilities.csv")
    fa = pd.DataFrame({"name": fa["name"].map(clean_name), "kind": fa["asset_type"].str.replace("_", " "), "weight": fa["weight"],
                       "x": fa["x"], "y": fa["y"], "status": np.where(fa["flooded_36"].astype(bool), "flooded", "open")})
    n = pd.concat([st, fa], ignore_index=True)
    return gpd.GeoDataFrame(n, geometry=gpd.points_from_xy(n.x, n.y), crs=CRS)


def main():
    W = load_weights()
    cfg, band_m = W["interventions"], W["significance_field"]["nature_band_m"]
    rules = {r["intervention"]: r for r in cfg["rules"]}
    sc = cfg["scenario"]
    p = load_scored()
    rule = W["contested_rule"]
    cand = p[p["unpave_candidate"].astype(bool) & (p[f"flood_frac_{sc}"].fillna(0) > 0)].reset_index(drop=True)
    print(f"flooded public paved parcels at +{sc} in: {len(cand)} (owner {rule['owner_types']}, paved >= {rule['paved_min_share']})")
    # airport land is not ours to give back: drop it before clustering
    ex = cfg["exclude"]
    by_owner = cand["owner"].fillna("").str.contains("|".join(f"(?:{x})" for x in ex["owner_patterns"]), case=False, regex=True)
    airport = shapely.union_all(gpd.read_file(ROOT / ex["airport_boundary"]).to_crs(CRS).geometry.values)
    in_airport = shapely.within(cand.representative_point().values, airport)
    drop = by_owner | in_airport
    gone = cand[drop].assign(reason=np.where(by_owner[drop], "Massport owner", "") + np.where(by_owner[drop] & in_airport[drop], " + ", "")
                                    + np.where(in_airport[drop], "inside Logan boundary", ""))
    print(f"dropped as airport land: {len(gone)} parcels, {gone.geometry.area.sum() / 1e4:.1f} ha "
          f"({int(by_owner.sum())} Massport-owned, {int(in_airport.sum())} inside the Logan boundary, {int((by_owner & in_airport).sum())} both)")
    for _, r in gone.sort_values("area_m2", ascending=False).iterrows():
        print(f"    {r['parcel_id']}  {r['geometry'].area / 1e4:6.2f} ha  {r['neighborhood']:24s} {str(r['owner'])[:40]:40s} {r['reason']}")
    cand = cand[~drop].reset_index(drop=True)

    # clusters: single linkage within cluster_within_m
    g = cand.geometry.values
    i, j = shapely.STRtree(g).query(g, predicate="dwithin", distance=cfg["cluster_within_m"])
    _, lab = connected_components(coo_matrix((np.ones(len(i)), (i, j)), shape=(len(g), len(g))), directed=False)
    cand["cluster"] = lab

    # how much of each parcel lies in the shore band (the significance field's nature band)
    band = shapely.buffer(shoreline_water(p), band_m)
    shapely.prepare(band)
    cand["area"] = cand.geometry.area
    cand["band_area"] = shapely.area(shapely.intersection(g, band))
    cand["wet_area"] = cand[f"flood_frac_{sc}"].fillna(0) * cand["area"]

    N = nodes()
    high = N[N["weight"] >= cfg["node_min_weight"]].reset_index(drop=True)
    rows = []
    for c, part in cand.groupby("cluster"):
        u = shapely.union_all(part.geometry.values)
        A = part["area"].sum()
        d_high = high.distance(u)
        r = {"cluster": c, "geometry": u, "parcels": len(part), "area": A, "ha": A / 1e4,
             "band_share": part["band_area"].sum() / A, "flood_share": part["wet_area"].sum() / A,
             "hood": part.groupby("neighborhood")["area"].sum().idxmax(), "near_high_m": d_high.min(), "node_i": d_high.idxmin()}
        pw, le = rules["productive_waterfront"], rules["living_edge"]
        if r["near_high_m"] <= pw["node_within_m"] and r["band_share"] >= pw["on_band_min_share"]:
            r["intervention"] = "productive_waterfront"
        elif r["band_share"] >= le["mostly_band_min_share"]:
            r["intervention"] = "living_edge"
        else:
            r["intervention"] = "unpave_absorb"
        rows.append(r)
    cl = gpd.GeoDataFrame(rows, crs=CRS).sort_values("area", ascending=False).reset_index(drop=True)

    names = cfg["names"]
    print(f"\n{len(cl)} clusters (parcels within {cfg['cluster_within_m']} m join). What each rule captures:")
    print(f"  {'rule':24s} {'all clusters':>22s}   {'top ' + str(cfg['keep_top']):>18s}")
    report = {}
    for k in rules:
        a, t = cl[cl.intervention == k], cl.head(cfg["keep_top"])
        t = t[t.intervention == k]
        report[k] = {"clusters": int(len(a)), "parcels": int(a.parcels.sum()), "ha": round(float(a.ha.sum()), 1),
                     "top_clusters": int(len(t)), "top_parcels": int(t.parcels.sum()), "top_ha": round(float(t.ha.sum()), 1)}
        print(f"  {names[k]:24s} {len(a):3d} clusters {int(a.parcels.sum()):4d} parcels {a.ha.sum():6.1f} ha"
              f"   {len(t)} sites {int(t.parcels.sum()):3d} parcels {t.ha.sum():5.1f} ha")

    top = cl.head(cfg["keep_top"]).copy()
    for c in ("name", "node", "node_kind", "node_status", "shortfall", "bbox"):
        top[c] = ""
    for c in ("node_weight", "lat", "lng"):
        top[c] = np.nan
    walk = []
    for k, r in top.iterrows():
        node = high.loc[r["node_i"]]
        rp = r.geometry.point_on_surface()                       # a point on the site itself, for the camera and Street View
        d = N.distance(rp)                                        # landmark: the nearest station within 600 m, else the nearest facility
        st = d[N["kind"] == "station"]                            # whose name is not just the neighbourhood's
        near = st.idxmin() if st.min() <= 600 else d[~N["name"].str.startswith(r["hood"])].idxmin()
        top.at[k, "name"] = f"{r['hood']}, near {N.at[near, 'name']}"
        top.at[k, "node"], top.at[k, "node_kind"], top.at[k, "node_status"] = node["name"], node["kind"], node["status"]
        top.at[k, "node_weight"] = round(float(node["weight"]), 2)
        ll = gpd.GeoSeries([rp], crs=CRS).to_crs(4326).iloc[0]
        top.at[k, "lat"], top.at[k, "lng"] = round(ll.y, 6), round(ll.x, 6)
        bb = gpd.GeoSeries([r.geometry.buffer(cfg["view_context_m"])], crs=CRS).to_crs(4326).total_bounds     # the camera frames the site with context
        top.at[k, "bbox"] = ",".join(f"{v:.6f}" for v in bb)
        fs, bs = r["flood_share"], r["band_share"]
        if node["status"] != "open":
            short = f"Leaves {node['name']} {node['status']} at +{sc} in."
        elif r["intervention"] == "living_edge":
            short = (f"Only {fs:.0%} of the site floods at +{sc} in; a marsh needs the tide." if fs < 0.5
                     else f"{1 - bs:.0%} of the site lies beyond the {band_m} m shore band.")
        elif r["intervention"] == "unpave_absorb":
            short = f"Absorbs rain, not tide: {fs:.0%} of the site is under high tide at +{sc} in."
        else:
            short = f"Walkways keep access, not ground: {fs:.0%} of the site is under water at +{sc} in."
        top.at[k, "shortfall"] = short
        if r["intervention"] == "productive_waterfront":       # the walkway: from the node it serves to the nearest edge of the site
            walk.append({"rank": k + 1, "geometry": shapely.shortest_line(node.geometry, r.geometry)})
    top["rank"] = range(1, len(top) + 1)
    top["intervention_name"] = top["intervention"].map(names)
    for c in ("ha", "band_share", "flood_share"):
        top[c] = top[c].astype(float).round(3 if c != "ha" else 1)
    print("\nSites:")
    for _, r in top.iterrows():
        print(f"  {r['rank']}. {r['name']} | {r['intervention_name']} | {r['parcels']} parcel{'s' if r['parcels'] != 1 else ''}, {r['ha']} ha (whole parcels)"
              f" | in shore band {r['band_share']:.0%}, floods {r['flood_share']:.0%} | helps keep {r['node']} open ({r['node_kind']},"
              f" weight {r['node_weight']}, {r['node_status']} at +{sc}) | {r['shortfall']}")

    images = {k: (f"img/interventions/{k}.jpg" if (IMG / f"{k}.jpg").exists() else None) for k in names}
    cols = ["rank", "name", "intervention", "intervention_name", "parcels", "ha", "band_share", "flood_share",
            "node", "node_kind", "node_status", "node_weight", "lat", "lng", "bbox", "shortfall"]
    write("sites", {"meta": {"scenario": sc, "band_m": band_m, "rules": report, "dropped": {"parcels": int(len(gone)), "ha": round(float(gone.geometry.area.sum() / 1e4), 1)}, "images": images, "names": names, "what": cfg["what"]},
                    "sites": to_geojson(top, cols, tol=0.5),
                    "walkways": to_geojson(gpd.GeoDataFrame(walk, crs=CRS) if walk else gpd.GeoDataFrame({"rank": []}, geometry=[], crs=CRS), ["rank"])})


if __name__ == "__main__":
    main()
