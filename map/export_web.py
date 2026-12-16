import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from shapely.geometry import box
from shapely.ops import linemerge, unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_data import ROOT, RAW, CRS, SCENARIOS, load_all, load_neighborhoods, load_weights  # noqa: E402

OUT = ROOT / "docs" / "data"
OUT.mkdir(parents=True, exist_ok=True)
VIEW_BBOX = (-71.250, 42.220, -70.800, 42.500)
FLOOD_STATUS = load_weights()["flood_status"]     # docs/data/weights.json
STATION_RADIUS_M = FLOOD_STATUS["site_radius_m"]
STATION_MIN_SHARE = FLOOD_STATUS["under_water_min_share"]
GROCER_TYPES = {"Supermarket", "Super Store", "Grocery Store", "Specialty Store"}


def _round(o, nd=6):
    if isinstance(o, float):
        return round(o, nd)
    if isinstance(o, list):
        return [_round(x, nd) for x in o]
    return o


def to_geojson(gdf, cols=(), tol=None):
    g = gdf[[c for c in cols if c in gdf.columns] + ["geometry"]].copy()
    if tol:
        g["geometry"] = g.geometry.simplify(tol, preserve_topology=True)
    g = g[~g.geometry.is_empty & g.geometry.notna()].to_crs(4326)
    for c in g.select_dtypes(include="float").columns:
        g[c] = g[c].round(3)
    for c in g.select_dtypes(include="bool").columns:
        g[c] = g[c].astype(int)
    fc = json.loads(g.to_json(drop_id=True))
    for f in fc["features"]:
        f["geometry"]["coordinates"] = _round(f["geometry"]["coordinates"])
    return fc


def write(name, obj):
    p = OUT / f"{name}.js"
    p.write_text(f"window.EB=window.EB||{{}};window.EB.{name}=" + json.dumps(obj, separators=(",", ":")) + ";")
    print(f"  {name:10s} {p.stat().st_size / 1e6:5.2f} MB")


LINE_COLOURS = {"red": "Red Line", "orange": "Orange Line", "blue": "Blue Line", "green": "Green Line", "silver": "Silver Line"}


def flood_share(geoms, floods):
    """Per tide: share of the area within STATION_RADIUS_M of each site that lies inside the flood extent."""
    around = geoms.buffer(STATION_RADIUS_M)
    return {sc: (around.intersection(floods[sc].geometry.iloc[0]).area / around.area).round(3).values for sc in SCENARIOS}


def network_table(name, index=None):
    """Results from map/network.py; run it first."""
    f = ROOT / "data" / "processed" / "network" / name
    if not f.exists():
        raise SystemExit(f"missing {f}: run python map/network.py first")
    t = pd.read_csv(f)
    return t.set_index(index) if index else t


def tidy(name):
    """Fire companies are spelled 'Engine CO. 9, 2' in the city file; read 'Engine Co. 9, 2'."""
    return name.replace(" CO. ", " Co. ") if isinstance(name, str) else name


def network_layers(fb):
    """Map layers for the network results (map/network.py), all per scenario:
    links (track between stations, unusable when either end is flooded or cut off), fallback lines from each flooded
    facility to its nearest dry one, load halos on the facilities that absorb its people, and a summary per scenario."""
    st = network_table("stations.csv", index="id")
    links = network_table("transit_links.csv")
    links = gpd.GeoDataFrame(links, geometry=gpd.GeoSeries.from_wkt(links["wkt"]), crs=CRS)
    links["line"] = links["line"].str.lower().where(links["line"].str.lower().isin(LINE_COLOURS), "other")
    for sc in SCENARIOS:
        down = st[f"status_{sc}"] != "open"
        links[f"dead_{sc}"] = (links["a"].map(down) | links["b"].map(down)).astype(int)
    fb = fb.copy()
    fl = fb[fb["fallback_x"].notna()]
    lines = gpd.GeoDataFrame(fl[["scenario", "group", "facility", "fallback", "added_m_median", "households_no_dry_route"]].assign(
        fid=fl["facility"], facility=fl["facility"].map(tidy), fallback=fl["fallback"].map(tidy), scenario=fl["scenario"].astype(str)),
        geometry=[shapely.LineString([(x0, y0), (x1, y1)]) for x0, y0, x1, y1 in fl[["x", "y", "fallback_x", "fallback_y"]].values], crs=CRS)
    so = network_table("second_order_facilities.csv")
    halo = gpd.GeoDataFrame(so[["scenario", "group", "to", "absorbs_from", "households_moved", "households_before", "load_increase"]].assign(
        to=so["to"].map(tidy), absorbs_from=so["absorbs_from"].map(tidy), scenario=so["scenario"].astype(str)),
        geometry=gpd.points_from_xy(so.to_x, so.to_y), crs=CRS)
    scen = json.loads((ROOT / "data" / "processed" / "network" / "transit_scenarios.json").read_text())
    summary = {}
    for sc in SCENARIOS:
        m = st[f"marginal_trips_{sc}"]
        best = m.idxmax() if m.notna().any() and m.max() > 0 else None
        fire = fb[(fb["scenario"].astype(str) == sc) & (fb["group"] == "fire")]
        line = st.at[best, "lines"].split("/")[0] if best else None
        on_line = st["lines"].str.split("/").apply(lambda ls: line in ls) if best else pd.Series(False, index=st.index)
        summary[sc] = {"flooded": int((st[f"status_{sc}"] == "flooded").sum()), "cut_off": int((st[f"status_{sc}"] == "cut off").sum()),
                       "best_reopen_line": line.title() if line else None, "cut_off_on_best_line": int(((st[f"status_{sc}"] == "cut off") & on_line).sum()),
                       "trips_lost": int(scen[sc]["trips_lost"]), "trip_share_lost": scen[sc]["trip_share_lost"],
                       "households_no_fire_route": int(fire["households_no_dry_route"].sum()),
                       "fire_stations_flooded": int(len(fire)),
                       "best_reopen": st.at[best, "name"] if best else None, "best_reopen_trips": int(m.max()) if best else 0}
    # today: no flood extent, so nothing is flooded or cut off (the network as it runs now)
    summary["0"] = {"flooded": 0, "cut_off": 0, "best_reopen_line": None, "cut_off_on_best_line": 0, "trips_lost": 0, "trip_share_lost": 0, "households_no_fire_route": 0,
                    "fire_stations_flooded": 0, "best_reopen": None, "best_reopen_trips": 0}
    print("  network summary:", summary)
    return {"links": to_geojson(links, ["a", "b", "line"] + [f"dead_{sc}" for sc in SCENARIOS], tol=2.0),
            "fallbacks": to_geojson(lines, ["scenario", "group", "fid", "facility", "fallback", "added_m_median", "households_no_dry_route"]),
            "halos": to_geojson(halo, ["scenario", "group", "to", "absorbs_from", "households_moved", "households_before", "load_increase"]),
            "summary": summary}


def protect_data(fb, p, st, a):
    """What the page's protect tool (docs/network_tool.js, weights.json protect_tool) needs, all from map/network.py:
    graph: the station graph as network.py built it (every station with its weekday trip starts, every link, the stations
      closed in each scenario), so the page can rerun the trip model with some flooded stations kept open;
    facilities: per scenario, each flooded facility's households with no dry route and the households it sends to each dry
      fallback (facility_dependencies.csv), so protecting it can take both back;
    claims: per scenario, for each flooded station or facility on the map, the public paved parcels (contested_rule) that touch
      the flood within claim_radius_m of it, and those parcels' shapes and areas."""
    W = load_weights()
    radius = W["protect_tool"]["claim_radius_m"]
    scen = json.loads((ROOT / "data" / "processed" / "network" / "transit_scenarios.json").read_text())
    graph = {**scen["graph"], "closed": {sc: scen[sc]["closed"] for sc in SCENARIOS}, "trips_lost": {sc: scen[sc]["trips_lost"] for sc in SCENARIOS}}
    dep = network_table("facility_dependencies.csv")
    fac = {}
    for sc in SCENARIOS:
        f = fb[fb["scenario"].astype(str) == sc].drop_duplicates("facility")
        d = dep[dep["scenario"].astype(str) == sc]
        fac[sc] = {r.facility: {"group": r.group, "nodry": int(r.households_no_dry_route),
                                "moves": [[t.group, tidy(t.to), int(t.households_moved)] for t in d[d["from"] == r.facility].itertuples()]}
                   for r in f.itertuples()}
    # contested ground: the rule the map uses for "Public paved, in the flood" (unpave_candidate and any water on the parcel)
    pp = p.to_crs(CRS)
    pts = {}
    for sc in SCENARIOS:
        pts[sc] = [("station", i, shapely.Point(x, y)) for i, x, y in st.loc[st[f"status_{sc}"] == "flooded", ["id", "x", "y"]].itertuples(index=False)]
        wet = a[a[f"flooded_{sc}"] & a["net_name"].isin(fac[sc].keys())].to_crs(CRS)
        pts[sc] += [("facility", n, g) for n, g in zip(wet["net_name"], wet.geometry)]
    claims, used = {}, set()
    for sc in SCENARIOS:
        cont = pp[pp["unpave_candidate"].astype(bool) & (pp[f"flood_frac_{sc}"].fillna(0) > 0)]
        sidx = cont.sindex
        claims[sc] = {}
        for kind, key, g in pts[sc]:
            hit = cont.index[sidx.query(g, predicate="dwithin", distance=radius)]
            claims[sc][("s:" if kind == "station" else "f:") + key] = sorted(int(i) for i in hit)
            used.update(int(i) for i in hit)
    cp = pp.loc[sorted(used)].copy()
    cp["pid"] = cp.index.astype(int)
    cp["ha"] = (cp.geometry.area / 1e4).round(3)
    for sc in SCENARIOS:
        print(f"  protect tool +{sc} in: {len(pts[sc])} protectable items | contested parcels within {radius} m: "
              + ", ".join(f"{k} {len(v)}" for k, v in claims[sc].items()))
    return {"graph": graph, "facilities": fac, "claims": claims, "claim_parcels": to_geojson(cp, ["pid", "ha"], tol=0.7)}


def story_numbers(p):
    """Every number the page's guided story quotes, computed here from the parcels (see docs/app.js STEPS)."""
    from significance import targets
    W = load_weights()
    t = targets(p, W)
    out = {"targets": t}
    area = p["area_m2"].fillna(0)
    for sc in SCENARIOS:
        f = p[f"flood_frac_{sc}"].fillna(0)
        wet = f * area                                             # flooded ground, m2
        out[f"flooded_parcels_{sc}"] = int((f > 0).sum())
        out[f"flooded_city_led_share_{sc}"] = round(float(wet[p["significance"] > 0.5].sum() / wet.sum()), 4) if wet.sum() else 0
        cont = p["unpave_candidate"].astype(bool) & (f > 0)
        out[f"public_paved_in_flood_{sc}"] = int(cont.sum())
        out[f"public_paved_flooded_ha_{sc}"] = round(float(wet[cont].sum() / 1e4), 1)     # the part of them under water
    out["public_paved"] = int(p["unpave_candidate"].astype(bool).sum())
    print("  story numbers:", {k: v for k, v in out.items() if k != "targets"})
    return out


def main():
    d = load_all()
    aoi, parcels, floods, svi, assets = d["aoi"], d["scored"], d["floods"], d["svi"], d["assets"]
    aoi_geom = aoi.geometry.iloc[0]
    view = gpd.GeoSeries([box(*VIEW_BBOX)], crs=4326).to_crs(CRS).iloc[0]
    print("writing", OUT)

    # ---------------- parcels: owner type (assessing), impervious share (NLCD), share inside the flood extent
    p = parcels.copy()
    if "significance" not in p.columns:
        raise SystemExit("parcels.parquet has no significance column: run python map/significance.py first")
    p["sig"] = p["significance"].round(3)
    p["unpave_candidate"] = p["unpave_candidate"].astype(int)
    for sc in SCENARIOS:          # share under water; any water at all shows as at least 0.01, so "ff > 0" matches the data
        f = p[f"flood_frac_{sc}"].fillna(0)
        p[f"ff{sc}"] = np.where(f > 0, np.maximum(f.round(2), 0.01), 0.0)
    write("parcels", to_geojson(p, ["owner_type", "impervious_frac", "unpave_candidate", "ff21", "ff36", "sig"], tol=0.7))
    write("aoi", to_geojson(load_neighborhoods(), ["name"], tol=1.5))

    # ---------------- food stores (USDA SNAP); under water = the store point is inside the flood extent
    stores = gpd.read_parquet(RAW / "snap_stores.parquet").to_crs(CRS)
    stores = stores[stores.within(aoi_geom.buffer(1400))].rename(columns={"Store_Name": "name", "Store_Type": "type"}).copy()
    stores["grocer"] = stores["type"].isin(GROCER_TYPES)
    for sc in SCENARIOS:
        stores[f"c{sc}"] = stores.within(floods[sc].geometry.iloc[0])
    stores["size"] = stores["type"].map({"Supermarket": 3, "Super Store": 3}).fillna(stores["grocer"].map({True: 2, False: 1})).astype(int)
    write("stores", to_geojson(stores, ["name", "type", "grocer", "size", "c21", "c36"]))

    # ---------------- streets (city centrelines), faint lines for the Etching and Overprint views
    seg = gpd.read_parquet(RAW / "boston_street_segments.parquet").to_crs(CRS)
    seg = seg[seg.intersects(aoi_geom.buffer(1500))].copy()
    seg["eb"] = seg.intersects(aoi_geom.buffer(60)).astype(int)
    write("streets", to_geojson(seg, ["eb"], tol=2.0))

    # ---------------- census tracts (ACS percentages) and social vulnerability (Climate Ready Boston)
    ct = gpd.read_parquet(RAW / "commute_tracts.parquet")
    vt = gpd.read_parquet(RAW / "vehicles_tracts.parquet")[["GEOID", "B08201_001E", "B08201_002E"]]
    t = ct.merge(vt, on="GEOID")
    t = t[t.representative_point().within(aoi_geom)].copy()
    t["transit_pct"] = t["B08301_010E"] / t["B08301_001E"] * 100
    t["noveh_pct"] = t["B08201_002E"] / t["B08201_001E"] * 100
    write("tracts", to_geojson(t, ["transit_pct", "noveh_pct"], tol=2.0))
    write("svi", to_geojson(svi.clip(aoi), ["vuln_pct"], tol=2.0))

    # ---------------- MBTA rapid transit lines and stops (MassGIS)
    sub = gpd.read_parquet(RAW / "mbta_lines.parquet")
    sub["line"] = sub["LINE"].str.lower().where(sub["LINE"].str.lower().isin(LINE_COLOURS), "other")
    lines = sub.dissolve("line").reset_index()[["line", "geometry"]]
    lines["geometry"] = lines.geometry.map(lambda g: linemerge(g) if g.geom_type == "MultiLineString" else g)
    write("blueline", to_geojson(lines, ["line"], tol=2.0))
    # stations are the nodes of the network in map/network.py: status, weight and its parts, trips lost per scenario
    net = network_table("stations.csv")
    st = gpd.GeoDataFrame(net, geometry=gpd.points_from_xy(net.x, net.y), crs=CRS)
    st = st[st.within(view)].copy()
    st["lines"] = st["lines"].str.title()
    for sc in SCENARIOS:
        st[f"share_{sc}"] = st[f"flood_share_{sc}"]
        st[f"marg_{sc}"] = st[f"marginal_trips_{sc}"]
    write("stations", to_geojson(st, ["id", "name", "lines", "weight", "rank_ridership", "rank_betweenness", "rank_no_car_share",
                                      "starts", "starts_source", "betweenness", "no_car_share", "in_boston"]
                                 + [f"{k}_{sc}" for sc in SCENARIOS for k in ("status", "share", "trips_lost", "marg")]))
    print(f"  stations: {len(st)} network nodes | at +36 in: " + ", ".join(f"{k} {v}" for k, v in st["status_36"].value_counts().items()))

    # ---------------- electrical substations (team file: only the named rows are substations)
    subs = gpd.read_file(ROOT / "data" / "electrical-infrastructure" / "ElecSubstations.geojson").to_crs(CRS)
    subs = subs[subs["NAME"].notna()].drop_duplicates("NAME")
    subs = subs[subs.within(view)].rename(columns={"NAME": "name", "ADDRESS": "addr", "SITE_TYPE": "site", "VOLTAGE_CONTEXT": "kv"}).copy()
    for sc, v in flood_share(subs.geometry, floods).items():
        subs[f"share_{sc}"] = v
    svc = network_table("substation_service.csv", index="substation")
    subs["serves_parcels"] = subs["name"].map(svc["parcels_in_study_area"]) if len(svc) else None
    subs["serves_facilities"] = subs["name"].map(svc["facilities"].fillna("").str.count(";") + 1) if len(svc) else None
    write("power_subs", to_geojson(subs, ["name", "addr", "site", "kv", "share_21", "share_36", "serves_parcels", "serves_facilities"]))
    print("  substations under water at 36in:", sorted(subs.loc[subs.share_36 >= STATION_MIN_SHARE, "name"]))

    # ---------------- critical assets (city facility layers)
    a = assets[assets["asset_type"] != "station"].copy()      # stations are drawn by the transit layer
    a["geometry"] = a.representative_point()
    a = a[a.within(aoi_geom)]
    # fallback when a facility floods (map/network.py), matched by location and type
    fac = network_table("facilities.csv")
    fb = network_table("facility_fallbacks.csv")
    fac = gpd.GeoDataFrame(fac, geometry=gpd.points_from_xy(fac.x, fac.y), crs=CRS)
    j = gpd.sjoin_nearest(a[["asset_type", "geometry"]], fac[["name", "asset_type", "geometry"]].rename(columns={"name": "net_name", "asset_type": "net_type"}), max_distance=10)
    j = j[(j["asset_type"] == j["net_type"]) & ~j.index.duplicated()]
    a["net_name"] = j["net_name"].reindex(a.index)
    for sc in SCENARIOS:
        wet = fac[fac[f"flooded_{sc}"].astype(bool)]           # flooded in map/network.py, matched by location within 10 m
        hit = gpd.sjoin_nearest(a[["geometry"]], wet[["geometry"]], max_distance=10)
        a[f"flooded_{sc}"] = a.index.isin(hit.index)
    a["name"] = a["name"].fillna(a["net_name"])                 # e.g. fire stations get their engine company
    for sc in SCENARIOS:
        f = fb[fb["scenario"].astype(str) == sc].drop_duplicates("facility").set_index("facility")
        a[f"fallback_{sc}"] = a["net_name"].map(f["fallback"])
        a[f"added_m_{sc}"] = a["net_name"].map(f["added_m_median"])
        a[f"nodry_{sc}"] = a["net_name"].map(f["households_no_dry_route"]).where(a[f"flooded_{sc}"])
    a["name"] = a["name"].map(tidy)
    for sc in SCENARIOS:
        a[f"fallback_{sc}"] = a[f"fallback_{sc}"].map(tidy)
    a["net"] = a["net_name"]                                    # network.py's name for it: the protect tool's key
    write("assets", to_geojson(a, ["name", "asset_type", "net"] + [f"{k}_{sc}" for sc in SCENARIOS for k in ("flooded", "fallback", "added_m", "nodry")]))
    write("network", {**network_layers(fb), **protect_data(fb, p, st, a)})

    # ---------------- natural layers (map/fetch_extra.py natural): wetlands, open space, canopy change and heat hexes
    import natural
    wet = natural.layer("wetlands")
    if wet is not None:
        wet = wet.dissolve("wetland_type").reset_index()          # one shape per type keeps the file small
        wet["acres"] = (wet.area / 4046.86).round(1)
        write("wetlands", to_geojson(wet, ["wetland_type", "acres"], tol=1.0))
    os_ = natural.layer("open_space")
    if os_ is not None:
        os_ = os_.dissolve(["site_name", "typelong", "os_own_jur"], dropna=False).reset_index()
        os_["acres"] = (os_.area / 4046.86).round(1)
        write("open_space", to_geojson(os_, ["site_name", "typelong", "os_own_jur", "acres"], tol=1.0))
    hx = natural.hex_table()
    if hx is not None:
        hx = hx.reset_index().clip(aoi)
        hx = hx[hx.area > 1].copy()
        write("hexes", to_geojson(hx, ["hex_id"] + [c for c in hx.columns if c.startswith(("p0_", "p1_", "chg_"))] + ["heat"], tol=1.0))

    # ---------------- ground: land outline, open water, flood extents trimmed to land, engraved shore lines
    land = gpd.read_parquet(RAW / "land_tracts.parquet")
    land_u = unary_union(land.geometry.values).intersection(view).simplify(5)
    write("land", to_geojson(gpd.GeoDataFrame(geometry=[land_u], crs=CRS)))
    write("water", to_geojson(gpd.GeoDataFrame(geometry=[view.difference(land_u)], crs=CRS), tol=3.0))
    for sc in SCENARIOS:
        wet = floods[sc].geometry.iloc[0].intersection(land_u.buffer(3))
        write(f"flood{sc}", to_geojson(gpd.GeoDataFrame(geometry=[wet], crs=CRS), [], tol=1.0))
    rings = [{"i": i, "geometry": land_u.buffer(dist).boundary.intersection(view).simplify(5)}
             for i, dist in enumerate([30, 75, 135, 215, 320])]
    write("shore", to_geojson(gpd.GeoDataFrame(rings, crs=CRS), ["i"]))

    write("stats", {"meta": {"parcels": int(len(p)), "bounds": [round(v, 4) for v in aoi.to_crs(4326).total_bounds],
                             "svi_indicators": int(svi["vuln_n_indicators"].iloc[0]),     # how many percentile ranks vuln_pct averages
                             "story": story_numbers(parcels)}})


if __name__ == "__main__":
    main()
