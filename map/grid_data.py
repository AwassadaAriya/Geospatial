"""Data for the Grid view (docs/grid.js): the study area as square cells, the parcels as plain columns, and key places.

cells   one square of grid_view.cell_m metres: area-weighted Who leads value of the parcel land in it, the share of that
        land inside each flood, the area-weighted distance from the shore, and the parcel with the most land there
parcels per parcel: neighbourhood, distance from the shore, area, Who leads, natural share, contested (public paved),
        flood share per scenario; sorted by neighbourhood, then from the shore inland
places  stations (map/network.py stations.csv) and critical facilities (facilities.csv) in the grid's frame, with status

    python map/grid_data.py
"""
import json
import math
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_data import ROOT, SCENARIOS, load_all, load_weights  # noqa: E402

NET = ROOT / "data" / "processed" / "network"
OUT = ROOT / "docs" / "data" / "grid.js"


def tidy(name):
    """Same spelling as map/export_web.py: 'Engine CO. 9, 2' -> 'Engine Co. 9, 2'."""
    return name.replace(" CO. ", " Co. ") if isinstance(name, str) else name


def r2(v):
    return [None if not np.isfinite(x) else round(float(x), 2) for x in v]


def main():
    W = load_weights()
    G = W["grid_view"]
    d = load_all()
    p, floods = d["scored"].reset_index(drop=True), d["floods"]
    s = G["cell_m"]
    x0, y0, x1, y1 = p.total_bounds
    x0, y1 = math.floor(x0 / s) * s, math.ceil(y1 / s) * s                     # top-left corner of the grid
    ncol, nrow = math.ceil((x1 - x0) / s), math.ceil((y1 - y0) / s)

    # cells: cut every parcel by the grid, then sum per cell
    cols, rows = np.meshgrid(np.arange(ncol), np.arange(nrow))
    cols, rows = cols.ravel(), rows.ravel()
    squares = shapely.box(x0 + cols * s, y1 - (rows + 1) * s, x0 + (cols + 1) * s, y1 - rows * s)
    tree = shapely.STRtree(squares)
    pi, ci = tree.query(p.geometry.values, predicate="intersects")
    pieces = shapely.intersection(p.geometry.values[pi], squares[ci])
    a = shapely.area(pieces)
    keep = a > 0
    pi, ci, pieces, a = pi[keep], ci[keep], pieces[keep], a[keep]
    df = pd.DataFrame({"cell": ci, "parcel": pi, "a": a, "sig": p["significance"].values[pi] * a, "dist": p["dist_shore_m"].values[pi] * a})
    for sc in SCENARIOS:                                                        # exact flooded land in each piece
        parts = shapely.get_parts(floods[sc].geometry.values)
        ft = shapely.STRtree(parts)
        qi, fi = ft.query(pieces, predicate="intersects")
        wet = np.zeros(len(pieces))
        np.add.at(wet, qi, shapely.area(shapely.intersection(pieces[qi], parts[fi])))
        df[f"f{sc}"] = wet
    g = df.groupby("cell").agg(a=("a", "sum"), sig=("sig", "sum"), dist=("dist", "sum"), **{f"f{sc}": (f"f{sc}", "sum") for sc in SCENARIOS})
    top = df.loc[df.groupby("cell")["a"].idxmax(), ["cell", "parcel"]].set_index("cell")["parcel"]
    g = g[g["a"] >= G["min_cover_share"] * s * s]
    cells = {"col": cols[g.index].tolist(), "row": rows[g.index].tolist(),
             "sig": r2(g["sig"] / g["a"]), "dist": (g["dist"] / g["a"]).round(0).astype(int).tolist(),
             "cover": r2(g["a"] / (s * s)), "id": p["parcel_id"].astype(str).values[top.reindex(g.index).values].tolist(),
             **{f"f{sc}": r2(np.minimum(g[f"f{sc}"] / g["a"], 1)) for sc in SCENARIOS}}

    # parcels, by neighbourhood (north to south) and then from the shore inland
    cy = p.geometry.centroid.y
    hoods = cy.groupby(p["neighborhood"]).mean().sort_values(ascending=False).index.tolist()
    p = p.assign(h=p["neighborhood"].map({h: i for i, h in enumerate(hoods)})).sort_values(["h", "dist_shore_m"])
    parcels = {"h": p["h"].tolist(), "dist": p["dist_shore_m"].round(0).astype(int).tolist(), "area": p["area_m2"].round(0).astype(int).tolist(),
               "sig": r2(p["significance"]), "nat": r2(p["natural_share"].fillna(0)), "pub": p["unpave_candidate"].astype(int).tolist(),
               "id": p["parcel_id"].astype(str).tolist(), **{f"f{sc}": r2(p[f"flood_frac_{sc}"].fillna(0)) for sc in SCENARIOS}}

    # key places in the grid's frame (columns and rows as fractions)
    st = pd.read_csv(NET / "stations.csv")
    fa = pd.read_csv(NET / "facilities.csv")
    places = []
    for kind, t in (("station", st), ("facility", fa)):
        inside = (t.x >= x0) & (t.x <= x0 + ncol * s) & (t.y <= y1) & (t.y >= y1 - nrow * s)
        for _, r in t[inside].iterrows():
            places.append({"name": tidy(r["name"]), "kind": kind, "col": round((r.x - x0) / s, 2), "row": round((y1 - r.y) / s, 2),
                           **{f"s{sc}": (r[f"status_{sc}"] if kind == "station" else ("flooded" if r[f"flooded_{sc}"] else "open")) for sc in SCENARIOS}})

    out = {"meta": {"cell_m": s, "ncol": ncol, "nrow": nrow, "hoods": hoods, "nature_band_m": W["significance_field"]["nature_band_m"]},
           "cells": cells, "parcels": parcels, "places": places}
    OUT.write_text("window.EB=window.EB||{};window.EB.grid=" + json.dumps(out, separators=(",", ":")) + ";")
    print(f"{OUT.relative_to(ROOT)}: {len(g)} cells of {s} m ({ncol} x {nrow}), {len(p)} parcels, {len(places)} places, "
          f"{OUT.stat().st_size / 1e6:.1f} MB")
    missing = [k for k in G["labels"] if k not in {pl["name"] for pl in places}]
    if missing:
        print("  labels with no place in the grid:", missing)


if __name__ == "__main__":
    main()
