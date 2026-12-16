"""Significance field: per parcel, 0 = nature leads, 1 = city leads.

Every parameter comes from docs/data/weights.json ("significance_field", "node_weights", "targets").
  - nature leads within nature_band_m of the current shoreline (edge of the census land outline)
  - the city leads within an anchor's buffer: critical facilities, and transit stations whose node weight
    (map/network.py) is at least transit_min_node_weight (substations optional). With scale_buffer_by_weight,
    each buffer is city_buffer_m times the anchor's weight (stations and facilities both from map/network.py)
  - between the two zones the value blends linearly:  beyond_band / (beyond_band + beyond_buffer)
  - a point inside both zones gets overlap_value
The field is sampled on a sample_grid_m grid and each parcel takes the mean over its points (area-weighted), so a
large parcel touching the shore band is only nature-led where it actually is in the band. Writes significance,
sig_zone, sig_share_nature, sig_share_city, dist_shore_m and dist_anchor_m into data/processed/expanded/parcels.parquet
(and parcels.csv); export_web.py sends significance to the map.

Run after `pipeline.py score` (which rewrites parcels.parquet without these columns):
    python map/significance.py                 # writes the field
    python map/significance.py --sensitivity   # also: city-led counts under other facility weightings (nothing written for those)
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

NET = EXP.parent / "network"
ZONES = ("nature", "city", "overlap", "blend")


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


def facility_weights(a, nw):
    """Node weight of each study-area facility, from map/network.py (facilities.csv), matched by type within 10 m."""
    f = NET / "facilities.csv"
    if not f.exists():
        raise SystemExit("no facility weights: run python map/network.py first")
    fac = pd.read_csv(f)
    fac = gpd.GeoDataFrame(fac, geometry=gpd.points_from_xy(fac.x, fac.y), crs=CRS)
    j = gpd.sjoin_nearest(a[["asset_type", "geometry"]], fac[["asset_type", "weight", "geometry"]].rename(columns={"asset_type": "net_type"}), max_distance=10)
    j = j[(j["asset_type"] == j["net_type"]) & ~j.index.duplicated()]
    w = j["weight"].reindex(a.index)
    if w.isna().any():
        print(f"  {int(w.isna().sum())} facilities have no network weight; they use unmatched_weight {nw['critical_facilities']['unmatched_weight']}")
    return w.fillna(nw["critical_facilities"]["unmatched_weight"])


def anchors(cfg, nw, facilities="computed"):
    """City anchors from weights.json, each with a node weight (0-1) and a buffer.
    Stations: weights from map/network.py; only those at or above transit_min_node_weight anchor.
    Facilities: weights from map/network.py (facilities="computed"), or for comparison a flat number, or None (not anchoring).
    Substations: node_weights.substations."""
    pts, wts, kinds = [], [], []
    if cfg["city_anchors"].get("critical_facilities") and facilities is not None:
        a = load_assets()
        a = a[a["asset_type"] != "station"].copy()
        a["geometry"] = a.geometry.representative_point()
        w = facility_weights(a, nw) if facilities == "computed" else pd.Series(float(facilities), index=a.index)
        pts += list(a.geometry); wts += list(w); kinds += ["critical facility"] * len(a)
    if cfg["city_anchors"].get("transit_stations"):
        f = EXP.parent / "network" / "stations.csv"
        if not f.exists():
            raise SystemExit("no station weights: run python map/network.py first")
        st = pd.read_csv(f)
        st = st[st["weight"] >= cfg["transit_min_node_weight"]]
        pts += list(gpd.points_from_xy(st["x"], st["y"])); wts += list(st["weight"]); kinds += ["transit station"] * len(st)
    if cfg["city_anchors"].get("substations"):
        su = gpd.read_file(ROOT / "data" / "electrical-infrastructure" / "ElecSubstations.geojson").to_crs(CRS)
        su = su[su["NAME"].notna()].drop_duplicates("NAME")
        sw = nw["substations"]
        w = su["NAME"].map(sw.get("by_name", {})).fillna(sw["default"])
        pts += list(su.geometry); wts += list(w); kinds += ["substation"] * len(su)
    w = np.array(wts, float)
    keep = w > 0
    buf = cfg["city_buffer_m"] * (w if cfg.get("scale_buffer_by_weight") else np.ones_like(w))
    return np.array(pts, dtype=object)[keep], buf[keep], pd.Series(np.array(kinds)[keep]).value_counts().to_dict()


def field(geoms, d_shore, pts, buf, cfg):
    """The field at any geometry: value and zone, from its nearest-edge distance to the shore and to each anchor's buffer."""
    beyond = np.full(len(geoms), np.inf); d_anchor = np.full(len(geoms), np.inf)
    for p, r in zip(pts, buf):                                  # anchors are few, so all pairs
        d = shapely.distance(geoms, p)
        beyond = np.minimum(beyond, d - r); d_anchor = np.minimum(d_anchor, d)
    a = np.maximum(d_shore - cfg["nature_band_m"], 0)          # how far beyond the nature band
    b = np.maximum(beyond, 0)                                   # how far beyond the nearest city buffer
    in_nature, in_city = a == 0, b == 0
    with np.errstate(invalid="ignore", divide="ignore"):
        s = np.where(in_nature & in_city, cfg["overlap_value"],
            np.where(in_nature, 0.0, np.where(in_city, 1.0, a / (a + b))))
    zone = np.select([in_nature & in_city, in_nature, in_city], ["overlap", "nature", "city"], "blend")
    return s, zone, d_anchor


def sample_points(parcels, step):
    """Grid points (step m) inside each parcel; a parcel holding none gets its representative point. Returns (points, parcel row)."""
    minx, miny, maxx, maxy = parcels.total_bounds
    xs, ys = np.meshgrid(np.arange(minx + step / 2, maxx, step), np.arange(miny + step / 2, maxy, step))
    grid = shapely.points(xs.ravel(), ys.ravel())
    pi, gi = shapely.STRtree(parcels.geometry.values).query(grid, predicate="within")
    owner = np.full(len(grid), -1); owner[pi] = gi                # a point on a shared edge goes to one parcel
    keep = owner >= 0
    pts, row = grid[keep], owner[keep]
    empty = np.setdiff1d(np.arange(len(parcels)), row)
    rp = shapely.point_on_surface(parcels.geometry.values[empty])
    return np.concatenate([pts, rp]), np.concatenate([row, empty]), len(empty)


def compute(parcels, W, facilities="computed", water=None, quiet=False):
    cfg, nw = W["significance_field"], W["node_weights"]
    water = shoreline_water(parcels) if water is None else water
    pts, buf, counts = anchors(cfg, nw, facilities)
    if not quiet:
        print("city anchors:", counts, f"| buffers {buf.min():.0f}-{buf.max():.0f} m" if len(buf) else "")
    sp, row, n_small = sample_points(parcels, cfg["sample_grid_m"])
    s, zone, _ = field(sp, distance_to_water(sp, water), pts, buf, cfg)
    if not quiet:
        print(f"sampled {len(sp):,} points on a {cfg['sample_grid_m']} m grid ({n_small:,} parcels too small for a grid point use one point)")
    df = pd.DataFrame({"row": row, "s": s, "zone": zone})
    share = pd.crosstab(df["row"], df["zone"], normalize="index").reindex(columns=list(ZONES), fill_value=0)
    out = pd.DataFrame(index=parcels.index)
    out["significance"] = df.groupby("row")["s"].mean().reindex(range(len(parcels))).values
    out["sig_zone"] = share.idxmax(axis=1).reindex(range(len(parcels))).values      # the zone of most of the parcel
    out["sig_share_nature"] = share["nature"].reindex(range(len(parcels))).round(3).values
    out["sig_share_city"] = share["city"].reindex(range(len(parcels))).round(3).values
    # nearest-edge distances, kept for reference
    geoms = parcels.geometry.values
    d_shore = distance_to_water(geoms, water)
    _, _, d_anchor = field(geoms, d_shore, pts, buf, cfg)
    out["dist_shore_m"] = d_shore.round(1); out["dist_anchor_m"] = d_anchor.round(1)
    return out


def edge_method(parcels, W, water):
    """The previous method (whole parcel from its nearest edge), for the before/after comparison only."""
    cfg = W["significance_field"]
    pts, buf, _ = anchors(cfg, W["node_weights"], "computed")
    g = parcels.geometry.values
    s, zone, _ = field(g, distance_to_water(g, water), pts, buf, cfg)
    return pd.DataFrame({"significance": s, "sig_zone": zone}, index=parcels.index)


def distribution(label, s, zone):
    counts = pd.Series(zone).value_counts()
    hist, _ = np.histogram(s, bins=10, range=(0, 1))
    print(f"  {label:34s} " + " ".join(f"{z} {int(counts.get(z, 0)):>6}" for z in ZONES) + f" | mean {np.mean(s):.3f}")
    print(f"  {'':34s} deciles 0-1: " + " ".join(f"{c:>5}" for c in hist))


def compare(p, W, water):
    """Before/after: the nearest-edge method versus the area-weighted one, same anchors."""
    old = edge_method(p, W, water)
    print("\nnearest-edge method vs area-weighted (same anchors, computed facility weights):")
    distribution("nearest edge (whole parcel)", old["significance"].values, old["sig_zone"].values)
    distribution("area-weighted (25 m grid)" if W["significance_field"]["sample_grid_m"] == 25 else "area-weighted", p["significance"].values, p["sig_zone"].values)
    d = (p["significance"] - old["significance"])
    big = p.assign(old=old["significance"], change=d, score=d.abs() * p["area_m2"])
    big = big[d.abs() > 0.01].sort_values("score", ascending=False).head(10)
    print("\n  the 10 largest parcels whose value changed most (ranked by |change| x area):")
    print(f"  {'parcel':>12} {'neighbourhood':24s} {'area m2':>10} {'before':>7} {'after':>7}  owner")
    for _, r in big.iterrows():
        print(f"  {r['parcel_id']:>12} {r['neighborhood']:24s} {r['area_m2']:>10,.0f} {r['old']:>7.2f} {r['significance']:>7.2f}  {str(r['owner'])[:38]}")


def sensitivity(p, W, water):
    """City-led parcel counts under other facility weightings (the field is not written for these)."""
    print("\ncity-led parcels (zone of most of the parcel) by facility weighting:")
    for label, mode in (("placeholder 1.0 (previous file)", 1.0), ("computed (network.py)", "computed"),
                        ("all facilities 0.5", 0.5), ("facilities not anchoring", None)):
        r = compute(p, W, mode, water, quiet=True)
        print(f"  {label:32s} city {int((r.sig_zone == 'city').sum()):>6} | fully city (=1) {int((r.significance == 1).sum()):>6} | mean {r.significance.mean():.3f}")


def report(p, W, before=None):
    s = p["significance"]
    if before is not None:
        now = p["sig_zone"].value_counts()
        print("\nzone counts, previous run -> this run:")
        for z in ("nature", "city", "overlap", "blend"):
            print(f"  {z:8s} {int(before['zones'].get(z, 0)):>6} -> {int(now.get(z, 0)):>6}")
        print(f"  mean     {before['mean']:.3f} -> {s.mean():.3f}")
    print(f"\nsignificance over {len(p)} parcels (0 = nature leads, 1 = city leads)")
    print(f"  mostly nature zone:  {int((p.sig_zone == 'nature').sum()):>6}  (all of it: {int((s == 0).sum())})")
    print(f"  mostly city zone:    {int((p.sig_zone == 'city').sum()):>6}  (all of it: {int((s == 1).sum())})")
    print(f"  mostly both (overlap, {W['significance_field']['overlap_value']}): {int((p.sig_zone == 'overlap').sum()):>6}")
    blend = s[p.sig_zone == "blend"]
    print(f"  mostly blend:        {len(blend):>6}")
    counts, edges = np.histogram(blend, bins=10, range=(0, 1))
    for c, lo, hi in zip(counts, edges[:-1], edges[1:]):
        print(f"    {lo:.1f}-{hi:.1f}  {c:>6}  {'#' * int(round(60 * c / max(counts.max(), 1)))}")
    print("  by neighbourhood (mean):", p.groupby("neighborhood")["significance"].mean().round(2).sort_values().to_dict())

    print("\ntargets (area-weighted; natural = pervious, wetland or open space; urban = impervious):")
    for name, r in targets(p, W).items():
        if r is None:
            print(f"  {name}: no parcels in zone '{W['targets'][name]['zone']}'"); continue
        extra = f" (pervious only: {r['pervious_only']:.0%})" if r["kind"] == "natural" else ""
        print(f"  {name} ({r['parcels']} parcels): {r['kind']} share {r['share']:.0%}{extra}, target >= {r['target']:.0%} -> {'met' if r['met'] else 'not met'}")


def targets(p, W):
    """Each target in weights.json, checked: area-weighted share over the parcels whose zone it names.
    Natural share = pervious OR wetland OR open space (map/natural.py); urban share = NLCD 2021 impervious.
    Also used by map/export_web.py for the numbers the page's story quotes."""
    if "natural_share" not in p.columns:
        raise SystemExit("parcels.parquet has no natural_share: run python map/pipeline.py score first")
    w = p["area_m2"].fillna(0)
    share = {"natural": p["natural_share"], "urban": p["impervious_frac"]}
    out = {}
    for name, t in W["targets"].items():
        if name == "about":
            continue
        m = p["sig_zone"] == t["zone"]
        if not m.any():
            out[name] = None; continue
        kind = "natural" if "natural_share_min" in t else "urban"
        v, ww = share[kind][m], w[m]
        ok = v.notna()
        have = float((v[ok] * ww[ok]).sum() / ww[ok].sum())
        old = 1 - p["impervious_frac"][m]                       # what the old definition (pervious only) gave
        out[name] = {"zone": t["zone"], "kind": kind, "parcels": int(m.sum()), "share": round(have, 4), "target": t[f"{kind}_share_min"],
                     "met": have >= t[f"{kind}_share_min"], "pervious_only": round(float((old[ok] * ww[ok]).sum() / ww[ok].sum()), 4)}
    return out

def main():
    W = load_weights()
    p = load_scored()
    before = {"zones": p["sig_zone"].value_counts(), "mean": p["significance"].mean()} if "sig_zone" in p.columns else None
    p = p.drop(columns=[c for c in ["significance", "sig_zone", "sig_share_nature", "sig_share_city", "dist_shore_m", "dist_anchor_m"] if c in p.columns])
    water = shoreline_water(p)
    p = p.join(compute(p, W, water=water))
    report(p, W, before)
    compare(p, W, water)
    if "--sensitivity" in sys.argv:
        sensitivity(p, W, water)
    p.to_parquet(EXP / "parcels.parquet")
    p.drop(columns="geometry").to_csv(EXP / "parcels.csv", index=False)
    print(f"\nwrote significance into {EXP / 'parcels.parquet'} ({len(p)} parcels)")


if __name__ == "__main__":
    main()
