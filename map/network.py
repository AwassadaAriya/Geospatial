"""The urban system as networks, not points. Settings come from docs/data/weights.json.

A. MBTA rapid transit and Silver Line: a station graph, node weights (ridership, betweenness, no-car share
   of the walk catchment) and, for each flood scenario, the trips that lose a path when flooded stations close.
B. Critical facilities: for each flooded facility, the nearest dry facility of the same group by street
   distance with flooded streets removed, the added distance, who now depends on it, and the dry
   "second-order" facilities that absorb the load.
C. Substations: what each flooded substation serves, under a nearest-substation assumption (no service
   territories are published).

Writes data/processed/network/*.csv; export_web.py attaches the results to the map layers and
significance.py uses the station weights.
    python map/network.py
"""
import json
import sys
from itertools import combinations
from pathlib import Path

import geopandas as gpd
import networkx as nx
import numpy as np
import pandas as pd
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from shapely.geometry import MultiPoint
from shapely.geometry import LineString
from shapely.ops import linemerge, substring, unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_data import ROOT, RAW, EXP, CRS, SCENARIOS, load_neighborhoods, load_scored, load_weights  # noqa: E402

OUT = EXP.parent / "network"
LINE_TOLERANCE_M = 60          # a station joins a line drawn within this distance (data alignment, not a weight)
JUNCTION_SNAP_M = 150         # a line junction this close to a station is that station
GAP_BRIDGE_M = 2000          # largest gap in the line data we bridge between same-line stations
STREET_SNAP_M = 300            # beyond this a point has no street access in the city centreline data


# ------------------------------------------------------------------------------------------------ shared
def floods_city():
    """Climate Ready Boston extents for the whole city (not clipped to the study area)."""
    out = {}
    for s in SCENARIOS:
        g = gpd.read_parquet(RAW / f"flood_{s}.parquet").to_crs(CRS)
        out[s] = unary_union(g.geometry.make_valid().values)      # repair each part first: merging first inflates the extent
        shapely.prepare(out[s])
    return out


def flood_share(points, flood, radius):
    """Share of the circle of radius around each point that lies inside the flood extent."""
    circles = shapely.buffer(np.asarray(points, dtype=object), radius)
    hit = shapely.intersects(flood, circles)
    share = np.zeros(len(circles))
    share[hit] = shapely.area(shapely.intersection(circles[hit], flood)) / shapely.area(circles[hit])
    return share


def boston_outline():
    """Climate Ready Boston and the street centrelines cover the City of Boston only."""
    n = gpd.read_parquet(RAW / "neighborhoods.parquet").to_crs(CRS)
    return shapely.make_valid(unary_union(n.geometry.values))


# ------------------------------------------------------------------------------------------------ streets
class Streets:
    """City of Boston street centrelines as an undirected graph (scipy sparse, metres)."""

    def __init__(self):
        seg = gpd.read_parquet(RAW / "boston_street_segments.parquet").to_crs(CRS)
        seg = seg[seg.geometry.notna() & ~seg.geometry.is_empty].reset_index(drop=True)
        ends = np.array([[g.coords[0], g.coords[-1]] for g in seg.geometry]).round(1)       # shared endpoints = intersections
        keys, inv = np.unique(ends.reshape(-1, 2), axis=0, return_inverse=True)
        self.seg, self.xy = seg, keys
        self.u, self.v = inv.reshape(-1, 2)[:, 0], inv.reshape(-1, 2)[:, 1]
        self.length = seg.geometry.length.values
        self.n = len(keys)
        self.tree = cKDTree(keys)
        hoods = gpd.read_parquet(RAW / "neighborhoods.parquet").to_crs(CRS)[["name", "geometry"]]
        pts = gpd.GeoDataFrame(geometry=gpd.points_from_xy(keys[:, 0], keys[:, 1]), crs=CRS)
        j = gpd.sjoin(pts, hoods, how="left", predicate="within")
        self.hood = j[~j.index.duplicated()]["name"].reindex(range(self.n)).values      # Analyze Boston neighbourhoods

    def matrix(self, keep=None):
        k = np.ones(len(self.u), bool) if keep is None else keep
        m = coo_matrix((self.length[k], (self.u[k], self.v[k])), shape=(self.n, self.n)).tocsr()
        return m.maximum(m.T)                 # undirected; parallel segments keep the longer, rare and harmless

    def snap(self, points):
        xy = np.array([[p.x, p.y] for p in points])
        d, i = self.tree.query(xy)
        return i, d

    def flooded_segments(self, flood, min_share):
        g = self.seg.geometry.values
        hit = shapely.intersects(flood, g)
        share = np.zeros(len(g))
        share[hit] = shapely.length(shapely.intersection(g[hit], flood)) / np.maximum(self.length[hit], 1e-9)
        return share >= min_share

    def node_households(self):
        """Households per street node: each tract's households spread evenly over the nodes inside it (ACS B08201)."""
        t = gpd.read_parquet(RAW / "vehicles_tracts.parquet").to_crs(CRS)[["GEOID", "B08201_001E", "geometry"]]
        pts = gpd.GeoDataFrame(geometry=gpd.points_from_xy(self.xy[:, 0], self.xy[:, 1]), crs=CRS)
        j = gpd.sjoin(pts, t, how="left", predicate="within")
        j = j[~j.index.duplicated()]
        per = j.groupby("GEOID")["B08201_001E"].transform("first") / j.groupby("GEOID")["GEOID"].transform("size")
        return per.reindex(range(self.n)).fillna(0).values


# ------------------------------------------------------------------------------------------------ A. transit
def station_nodes(W):
    """One node per physical station: stops with the same name are merged when they are close (both directions of a
    Silver Line stop, a transfer station listed per line); the same name far apart stays two stations."""
    merge = W["node_weights"]["transit_stations"]["merge_same_name_within_m"]
    st = gpd.read_parquet(RAW / "mbta_stops.parquet").to_crs(CRS)
    rows = []
    for name, g in st.groupby("STATION"):
        pts, lines = list(g.geometry), list(g["LINE"])
        clusters = []
        for i, p in enumerate(pts):
            for c in clusters:
                if any(p.distance(pts[j]) <= merge for j in c):
                    c.append(i); break
            else:
                clusters.append([i])
        for c in clusters:
            ls = sorted(set("/".join(lines[j] for j in c).split("/")))
            rows.append({"name": name, "lines": "/".join(ls), "geometry": MultiPoint([pts[j] for j in c]).centroid})
    s = gpd.GeoDataFrame(rows, crs=CRS)
    dup = s["name"].duplicated(keep=False)
    s["id"] = np.where(dup, s["name"] + " (" + s["lines"].str.title() + ")", s["name"])
    return s.set_index("id")


def transit_graph(st):
    """Edges follow the drawn lines: stations are placed along each line by distance, consecutive ones are joined,
    and junctions between line pieces are contracted away."""
    lines = gpd.read_parquet(RAW / "mbta_lines.parquet").to_crs(CRS)
    G = nx.Graph()
    G.add_nodes_from(st.index)
    for line, g in lines.groupby("LINE"):
        merged = linemerge(unary_union(g.geometry.values))
        parts = list(merged.geoms) if hasattr(merged, "geoms") else [merged]
        cand = st[st["lines"].str.split("/").apply(lambda ls: line in ls)]
        for part in parts:
            seq = [(part.project(p), sid) for sid, p in cand.geometry.items() if part.distance(p) <= LINE_TOLERANCE_M]
            for d, xy in ((0.0, part.coords[0]), (part.length, part.coords[-1])):
                near = cand.geometry.distance(shapely.Point(xy))
                end = near.idxmin() if len(near) and near.min() <= JUNCTION_SNAP_M else ("j",) + tuple(np.round(xy, 0))
                seq.append((d, end))
            seq.sort(key=lambda x: x[0])
            for (d0, a), (d1, b) in zip(seq, seq[1:]):
                if a != b and (not G.has_edge(a, b) or G[a][b]["length"] > d1 - d0):
                    G.add_edge(a, b, length=d1 - d0, line=line, geom=substring(part, d0, d1))     # geom: for the map only
    for j in [n for n in G if isinstance(n, tuple)]:                 # contract junctions: join their neighbours directly
        nb = list(G[j])
        for a, b in combinations(nb, 2):
            L = G[j][a]["length"] + G[j][b]["length"]
            if a != b and (not G.has_edge(a, b) or G[a][b]["length"] > L):
                G.add_edge(a, b, length=L, line=G[j][a]["line"], geom=unary_union([G[j][a]["geom"], G[j][b]["geom"]]))
        G.remove_node(j)
    # the line data has gaps (e.g. on the Green Line Medford branch): join the closest same-line stations across pieces
    while nx.number_connected_components(G) > 1:
        parts = sorted(nx.connected_components(G), key=len)
        small, rest = parts[0], set(G) - parts[0]
        best = min(((st.geometry[a].distance(st.geometry[b]), a, b) for a in small for b in rest
                    if set(st.at[a, "lines"].split("/")) & set(st.at[b, "lines"].split("/"))), default=None)
        if best is None or best[0] > GAP_BRIDGE_M:
            print(f"  could not join {sorted(small)} to the network"); break
        G.add_edge(best[1], best[2], length=best[0], line="gap in line data", geom=LineString([st.geometry[best[1]], st.geometry[best[2]]]))
        print(f"  joined a gap in the line data: {best[1]} - {best[2]} ({best[0]:.0f} m straight line)")
    return G


def norm(s):
    return (s.lower().replace("street", "st").replace("avenue", "ave").replace("square", "sq").replace(" station", "")
            .replace(".", "").replace("'", "").strip())


def ridership(st, W):
    """Weekday trip starts per station node. Gated entries where a station is gated (no transfers counted);
    otherwise rail ons (ungated surface stops); otherwise Silver Line bus boardings."""
    radius = W["node_weights"]["transit_stations"]["ridership"]["match_radius_m"]
    gtfs = gpd.read_parquet(RAW / "mbta_gtfs_stops.parquet")
    rail, sl = gtfs[gtfs.kind == "rail"].copy(), gtfs[gtfs.kind == "silver"].copy()
    gated = pd.read_parquet(RAW / "mbta_gated_entries.parquet")
    ons = pd.read_parquet(RAW / "mbta_rail_ons.parquet").groupby("parent_station")["weekday_ons"].sum()
    board = pd.read_parquet(RAW / "mbta_sl_boardings.parquet").set_index("stop_id")["weekday_boardings"]

    # gated station names -> GTFS parent stations
    alias = {}
    for sid, n in zip(gtfs.stop_id, gtfs.name):
        for key in (norm(n), norm(n.split("/")[0])):
            alias.setdefault(key, sid)
    alias[norm("State Street")] = alias.get(norm("State"))
    gated["stop_id"] = gated["station_name"].map(lambda n: alias.get(norm(n)))
    miss = gated[gated.stop_id.isna()]
    if len(miss):
        print("  gated stations not matched to a GTFS station:", sorted(miss.station_name))
    gated = gated.dropna(subset=["stop_id"]).groupby("stop_id")["weekday_entries"].sum()

    def nearest(points, ids, cand):
        tree = cKDTree(np.array([[p.x, p.y] for p in cand.geometry]))
        d, i = tree.query(np.array([[p.x, p.y] for p in points]))
        return pd.Series(np.where(d <= radius, cand.index.values[i], None), index=ids)

    rail_node = nearest(rail.geometry, rail.stop_id.values, st[st["lines"] != "SILVER"])
    sl_node = nearest(sl.geometry, sl.stop_id.values, st[st["lines"].str.contains("SILVER")])
    out = pd.DataFrame(index=st.index, data={"starts": np.nan, "starts_source": None})
    any_node = pd.concat([rail_node, sl_node])
    any_node = any_node[~any_node.index.duplicated()]
    g = gated.groupby(any_node.reindex(gated.index)).sum()
    out.loc[g.index, ["starts", "starts_source"]] = list(zip(g.values, ["gated entries"] * len(g)))
    o = ons[~ons.index.isin(gated.index)]
    o = o.groupby(rail_node.reindex(o.index)).sum()
    o = o[out.loc[o.index, "starts"].isna()]
    out.loc[o.index, ["starts", "starts_source"]] = list(zip(o.values, ["rail ons (ungated)"] * len(o)))
    b = board[board.index.isin(sl_node.index)]
    b = b.groupby(sl_node.reindex(b.index)).sum()
    b = b[out.loc[b.index, "starts"].isna()]
    out.loc[b.index, ["starts", "starts_source"]] = list(zip(b.values, ["Silver Line boardings (ungated)"] * len(b)))
    lost_sl = board[~board.index.isin(sl_node.dropna().index)].sum()
    print(f"  ridership: {out.starts.notna().sum()} of {len(out)} stations | sources {out.starts_source.value_counts().to_dict()}"
          f" | Silver Line boardings at stops not on our map: {lost_sl:.0f}/day")
    return out


def no_car_share(st, streets, W):
    """Share of households with no car in each station's walk catchment (street network), from ACS tracts by area."""
    cfg = W["node_weights"]["transit_stations"]
    walk, pad = cfg["catchment_walk_m"], cfg["catchment_edge_buffer_m"]
    t = gpd.read_parquet(RAW / "vehicles_tracts.parquet").to_crs(CRS)[["B08201_001E", "B08201_002E", "geometry"]]
    t["a"] = t.area
    tracts_union = unary_union(t.geometry.values)
    node, dsnap = streets.snap(st.geometry)
    near = dsnap <= STREET_SNAP_M
    D = dijkstra(streets.matrix(), indices=node[near], limit=walk)
    shapes, method = [], []
    k = 0
    for i, p in enumerate(st.geometry):
        if near[i]:
            reach = np.isfinite(D[k]) & (D[k] + dsnap[i] <= walk); k += 1
            e = reach[streets.u] & reach[streets.v]
            shapes.append(unary_union(streets.seg.geometry.values[e]).buffer(pad) if e.any() else p.buffer(pad)); method.append("street walk")
        else:
            shapes.append(p.buffer(walk)); method.append("straight line (no city streets)")
    cat = gpd.GeoDataFrame({"method": method}, geometry=shapes, index=st.index, crs=CRS)
    ov = gpd.overlay(cat.reset_index(), t, how="intersection", keep_geom_type=True)
    ov["f"] = ov.area / ov["a"]
    hh = (ov["B08201_001E"] * ov["f"]).groupby(ov["id"]).sum()
    nocar = (ov["B08201_002E"] * ov["f"]).groupby(ov["id"]).sum()
    covered = shapely.area(shapely.intersection(cat.geometry.values, tracts_union)) / cat.area.values
    share = (nocar / hh).reindex(st.index)
    share[covered < 0.5] = np.nan                     # catchment mostly outside Suffolk County tracts: no data
    return share, cat["method"]


def pct_rank(s):
    return s.rank(pct=True)


def station_weights(st, G, starts, nocar, W):
    cfg = W["node_weights"]["transit_stations"]
    btw = pd.Series(nx.betweenness_centrality(G, weight="length"), name="betweenness")
    terms = pd.DataFrame({"ridership": pct_rank(starts), "betweenness": pct_rank(btw.reindex(st.index)), "no_car_share": pct_rank(nocar)})
    coef = pd.Series(cfg["coefficients"])
    present = terms.notna()
    w = (terms.fillna(0) * coef).sum(axis=1) / (present * coef).sum(axis=1)
    for name, v in cfg.get("by_name", {}).items():
        w[w.index == name] = v
    return w, btw, terms


def trips_lost(G, starts, closed):
    """Modelled trips (weekday) that lose a path: either end closed, or the two ends in different pieces of the network."""
    ids = list(G.nodes)
    s = starts.reindex(ids).fillna(0).values
    tot = s.sum()
    T = np.outer(s, s) / np.maximum(tot - s, 1)[:, None]
    np.fill_diagonal(T, 0)
    H = G.subgraph([n for n in ids if n not in closed])
    comp = {n: c for c, part in enumerate(nx.connected_components(H)) for n in part}
    lab = np.array([comp.get(n, -1) for n in ids])
    lost = (lab[:, None] == -1) | (lab[None, :] == -1) | (lab[:, None] != lab[None, :])
    L = np.where(lost, T, 0)
    by_station = pd.Series(L.sum(axis=1) + L.sum(axis=0), index=ids)         # trips starting or ending there
    big = max(nx.connected_components(H), key=len) if len(H) else set()
    stranded = [n for n in H if n not in big]                 # dry, but in a piece split off from the main network
    return L.sum(), by_station, stranded, len(big)


def part_a(W, floods, outline, streets):
    print("\nA. MBTA rapid transit and Silver Line")
    st = station_nodes(W)
    G = transit_graph(st)
    iso = [n for n in G if G.degree(n) == 0]
    long = [(a, b, round(d["length"])) for a, b, d in G.edges(data=True) if d["length"] > 3000]
    print(f"  graph: {G.number_of_nodes()} stations, {G.number_of_edges()} links, {nx.number_connected_components(G)} piece(s)"
          f" | isolated: {iso} | links over 3 km: {long}")
    rid = ridership(st, W)
    nocar, method = no_car_share(st, streets, W)
    w, btw, terms = station_weights(st, G, rid["starts"], nocar, W)
    fs = W["flood_status"]
    df = pd.DataFrame({"name": st["name"], "lines": st["lines"], "x": st.geometry.x, "y": st.geometry.y,
                       "starts": rid["starts"].round(0), "starts_source": rid["starts_source"],
                       "betweenness": btw.reindex(st.index).round(4), "no_car_share": nocar.round(3), "catchment": method,
                       "weight": w.round(3), **{f"rank_{k}": terms[k].round(3) for k in terms.columns}, "in_boston": shapely.within(st.geometry.values, outline)})
    df["single_failure_trips"] = [round(trips_lost(G, rid["starts"], {n})[0]) for n in st.index]
    scen = {}
    for s in SCENARIOS:
        share = flood_share(st.geometry.values, floods[s], fs["site_radius_m"])
        df[f"flood_share_{s}"] = share.round(3)
        closed = set(st.index[(share >= fs["under_water_min_share"]) & df["in_boston"]])
        total, by, stranded, big = trips_lost(G, rid["starts"], closed)
        df[f"trips_lost_{s}"] = by.reindex(st.index).round(0)
        df[f"status_{s}"] = np.where(df.index.isin(closed), "flooded", np.where(df.index.isin(stranded), "cut off", "open"))
        marg = {n: total - trips_lost(G, rid["starts"], closed - {n})[0] for n in closed}
        df[f"marginal_trips_{s}"] = pd.Series(marg).reindex(st.index).round(0)
        all_trips = rid["starts"].fillna(0).sum()
        scen[s] = {"closed": sorted(closed), "cut_off": sorted(stranded), "trips_lost": round(total), "trip_share_lost": round(total / all_trips, 4),
                   "largest_piece_before": G.number_of_nodes(), "largest_piece_after": big}
        print(f"  +{s} in: {len(closed)} flooded, {len(stranded)} cut off | {total:,.0f} of {all_trips:,.0f} modelled weekday trips lose a path"
              f" ({total / all_trips:.1%}) | largest connected piece {G.number_of_nodes()} -> {big} stations")
    df.index.name = "id"
    edges = pd.DataFrame([(a, b, round(d["length"]), d["line"], d["geom"].wkt) for a, b, d in G.edges(data=True)], columns=["a", "b", "length_m", "line", "wkt"])
    # the graph exactly as trips_lost() reads it (node order, unrounded starts), so the page's protect tool reruns the same model
    scen["graph"] = {"nodes": [[n, None if pd.isna(v) else float(v)] for n, v in rid["starts"].reindex(list(G.nodes)).items()],
                     "edges": [[a, b] for a, b in G.edges()]}
    return df, edges, scen


# ------------------------------------------------------------------------------------------------ B. facilities
def part_b(W, floods, streets):
    print("\nB. Critical facilities")
    cfg, fs = W["facility_fallback"], W["flood_status"]
    a = gpd.read_parquet(RAW / "assets_city.parquet").to_crs(CRS)
    a = a[a["asset_type"] != "station"].reset_index(drop=True)
    group_of = {t: g for g, ts in cfg["groups"].items() for t in ts}
    a["group"] = a["asset_type"].map(group_of)
    a = a[a["group"].notna()].reset_index(drop=True)
    a["name"] = a["name"].fillna(a["asset_type"].str.replace("_", " ").str.title())
    a["node"], a["snap_m"] = streets.snap(a.geometry)
    a = a[a["snap_m"] <= STREET_SNAP_M].reset_index(drop=True)
    hh = streets.node_households()
    full = streets.matrix()
    fac_rows, dep_rows = [], []
    for s in SCENARIOS:
        share = flood_share(a.geometry.values, floods[s], fs["site_radius_m"])
        a[f"flooded_{s}"] = share >= fs["under_water_min_share"]
        wet_streets = streets.flooded_segments(floods[s], cfg["street_flooded_min_share"])
        dry = streets.matrix(~wet_streets)
        print(f"  +{s} in: {int(wet_streets.sum())} of {len(wet_streets)} street segments flooded (>= {cfg['street_flooded_min_share']:.0%} of length)")
        for grp, g in a.groupby("group"):
            src = g["node"].values
            d0, _, own0 = dijkstra(full, indices=src, min_only=True, return_predecessors=True)
            ok = ~g[f"flooded_{s}"].values
            if not ok.any():
                print(f"    {grp}: every facility floods"); continue
            d1, _, own1 = dijkstra(dry, indices=src[ok], min_only=True, return_predecessors=True)
            node_fac0 = pd.Series(own0).map(dict(zip(src, g.index)))            # facility index serving each node, before
            node_fac1 = pd.Series(own1).map(dict(zip(src[ok], g.index[ok])))   # after, dry facilities and dry streets only
            for fi in g.index[~ok]:
                f = a.loc[fi]
                mine = np.where(node_fac0.values == fi)[0]
                to = node_fac1.iloc[mine]
                reach = to.notna().values
                load = pd.Series(hh[mine][reach]).groupby(to.values[reach]).sum().sort_values(ascending=False)
                main = load.index[0] if len(load) else None
                added = (d1[mine][reach] - d0[mine][reach])
                direct = d1[f["node"]] if np.isfinite(d1[f["node"]]) else np.nan
                fac_rows.append({"scenario": s, "group": grp, "facility": f["name"], "type": f["asset_type"],
                                 "x": f.geometry.x, "y": f.geometry.y,
                                 "fallback_x": a.geometry[main].x if main is not None else None, "fallback_y": a.geometry[main].y if main is not None else None,
                                 "fallback": a.loc[main, "name"] if main is not None else None,
                                 "fallback_type": a.loc[main, "asset_type"] if main is not None else None,
                                 "distance_to_fallback_m": round(direct) if np.isfinite(direct) else None,
                                 "added_m_median": round(float(np.median(added))) if reach.any() else None,
                                 "households_served": round(float(hh[mine].sum())),
                                 "households_no_dry_route": round(float(hh[mine][~reach].sum())),
                                 "neighbourhoods": "; ".join(f"{h} ({c})" for h, c in pd.Series(streets.hood[mine][reach]).value_counts().head(4).items() if h)})
                for to_i, hh_moved in load.items():
                    dep_rows.append({"scenario": s, "group": grp, "from": f["name"], "to": a.loc[to_i, "name"], "to_type": a.loc[to_i, "asset_type"],
                                     "to_x": a.geometry[to_i].x, "to_y": a.geometry[to_i].y,
                                     "households_moved": round(float(hh_moved)),
                                     "to_households_before": round(float(hh[node_fac0.values == to_i].sum()))})
    fac = pd.DataFrame(fac_rows)
    dep = pd.DataFrame(dep_rows)
    second = (dep.groupby(["scenario", "group", "to", "to_type", "to_x", "to_y"]).agg(absorbs_from=("from", lambda x: "; ".join(sorted(set(x)))),
              households_moved=("households_moved", "sum"), households_before=("to_households_before", "first")).reset_index()
              if len(dep) else pd.DataFrame())
    if len(second):
        second["load_increase"] = (second["households_moved"] / second["households_before"].replace(0, np.nan)).round(2)
        second = second.sort_values(["scenario", "households_moved"], ascending=[True, False])
    a = a.join(facility_weights(a, full, hh, W))
    cols = ["name", "asset_type", "group"] + [f"flooded_{s}" for s in SCENARIOS] + ["households_served", "added_m_if_closed",
            "rank_households_served", "rank_added_distance", "weight"]
    a_out = a[cols].assign(x=a.geometry.x, y=a.geometry.y)
    return a_out, fac, second, dep


def facility_weights(a, full, hh, W):
    """Node weight of each critical facility (weights.json node_weights.critical_facilities), from the street network:
    households served (whose nearest facility of the same group by street it is) and the extra distance those households
    would travel if it alone closed (household-weighted mean, streets as today). Each is a percentile rank within the group."""
    cfg = W["node_weights"]["critical_facilities"]
    out = pd.DataFrame(index=a.index, columns=["households_served", "added_m_if_closed"], dtype=float)
    for grp, g in a.groupby("group"):
        src = g["node"].values
        d0, _, own0 = dijkstra(full, indices=src, min_only=True, return_predecessors=True)
        node_fac = pd.Series(own0).map(dict(zip(src, g.index))).values           # facility serving each node (two on one node: the last)
        for fi in g.index:
            mine = (node_fac == fi) & (hh > 0)
            out.at[fi, "households_served"] = hh[mine].sum()
            others = src[g.index != fi]
            if not mine.any() or not len(others):
                continue
            d1 = dijkstra(full, indices=others, min_only=True)[mine]
            ok = np.isfinite(d1) & np.isfinite(d0[mine])
            if ok.any():
                out.at[fi, "added_m_if_closed"] = np.average(d1[ok] - d0[mine][ok], weights=hh[mine][ok])
    terms = pd.DataFrame({"households_served": out.groupby(a["group"])["households_served"].rank(pct=True),
                          "added_distance": out.groupby(a["group"])["added_m_if_closed"].rank(pct=True)})
    coef = pd.Series(cfg["coefficients"])
    present = terms.notna()
    w = (terms.fillna(0) * coef).sum(axis=1) / (present * coef).sum(axis=1)
    print(f"  facility weights: {len(w)} facilities | mean {w.mean():.3f} | by group " +
          ", ".join(f"{k} {v:.2f}" for k, v in w.groupby(a["group"]).mean().items()))
    return pd.DataFrame({"households_served": out["households_served"].round(0), "added_m_if_closed": out["added_m_if_closed"].round(0),
                         "rank_households_served": terms["households_served"].round(3), "rank_added_distance": terms["added_distance"].round(3),
                         "weight": w.round(3)})


# ------------------------------------------------------------------------------------------------ C. substations
def part_c(W, floods, stations):
    print("\nC. Substations (assumption: " + W["substation_service"]["method"] + ")")
    fs = W["flood_status"]
    sub = gpd.read_file(ROOT / "data" / "electrical-infrastructure" / "ElecSubstations.geojson").to_crs(CRS)
    sub = sub[sub["NAME"].notna()].drop_duplicates("NAME").reset_index(drop=True)
    for s in SCENARIOS:
        sub[f"flooded_{s}"] = flood_share(sub.geometry.values, floods[s], fs["site_radius_m"]) >= fs["under_water_min_share"]
    tree = cKDTree(np.c_[sub.geometry.x, sub.geometry.y])
    parcels = load_scored()
    rp = parcels.representative_point()
    parcels["sub"] = sub["NAME"].values[tree.query(np.c_[rp.x, rp.y])[1]]
    fac = gpd.read_parquet(RAW / "assets_city.parquet").to_crs(CRS)
    fac = fac[fac.asset_type != "station"]
    fac["sub"] = sub["NAME"].values[tree.query(np.c_[fac.geometry.x, fac.geometry.y])[1]]
    stations["sub"] = sub["NAME"].values[tree.query(np.c_[stations.x, stations.y])[1]]
    rows = []
    for _, r in sub[sub[[f"flooded_{s}" for s in SCENARIOS]].any(axis=1)].iterrows():
        p = parcels[parcels["sub"] == r["NAME"]]
        f = fac[fac["sub"] == r["NAME"]]
        rows.append({"substation": r["NAME"], **{f"flooded_{s}": bool(r[f"flooded_{s}"]) for s in SCENARIOS},
                     "assumption": W["substation_service"]["method"], "parcels_in_study_area": len(p),
                     "parcels_by_neighbourhood": "; ".join(f"{k} ({v})" for k, v in p["neighborhood"].value_counts().items()),
                     "facilities": "; ".join(f"{n} ({t})" for n, t in zip(f["name"].fillna("unnamed"), f["asset_type"])),
                     "stations": "; ".join(sorted(stations.loc[stations["sub"] == r["NAME"], "name"]))})
    out = pd.DataFrame(rows)
    for _, r in out.iterrows():
        print(f"  {r.substation} (floods at +21: {r.flooded_21}, +36: {r.flooded_36}): {r.parcels_in_study_area} study parcels"
              f" [{r.parcels_by_neighbourhood}] | facilities: {r.facilities or 'none'} | stations: {r.stations or 'none'}")
    return out


def main():
    W = load_weights()
    OUT.mkdir(parents=True, exist_ok=True)
    floods, outline, streets = floods_city(), boston_outline(), Streets()
    print(f"streets: {streets.n} intersections, {len(streets.u)} segments")
    st, edges, scen = part_a(W, floods, outline, streets)
    st.to_csv(OUT / "stations.csv"); edges.to_csv(OUT / "transit_links.csv", index=False)
    (OUT / "transit_scenarios.json").write_text(json.dumps(scen, indent=1))
    fac_all, fac, second, dep = part_b(W, floods, streets)
    fac_all.to_csv(OUT / "facilities.csv", index=False); fac.to_csv(OUT / "facility_fallbacks.csv", index=False)
    dep.to_csv(OUT / "facility_dependencies.csv", index=False)     # households each flooded facility sends to each dry one (the page's protect tool)
    second.to_csv(OUT / "second_order_facilities.csv", index=False)
    subs = part_c(W, floods, st)
    subs.to_csv(OUT / "substation_service.csv", index=False)
    report(st, fac, second)
    print("\nwrote", OUT)


def report(st, fac, second):
    pd.set_option("display.width", 220); pd.set_option("display.max_colwidth", 70)
    print("\nTop 10 stations by flood consequence at +36 in (modelled weekday trips that lose a path, starting or ending there)")
    top = st.sort_values("trips_lost_36", ascending=False).head(10)
    print(top[["lines", "status_36", "starts", "starts_source", "weight", "trips_lost_36", "marginal_trips_36"]].to_string())
    print("\nFlooded stations at +36 in ranked by what their loss alone causes (trips lost that reopening only this station would save)")
    print(st[st.status_36 == "flooded"].sort_values("marginal_trips_36", ascending=False)[["lines", "starts", "weight", "marginal_trips_36", "single_failure_trips"]].to_string())
    for s in SCENARIOS:
        f = fac[fac.scenario == s]
        print(f"\nFlooded critical facilities at +{s} in: {len(f)}")
        if len(f):
            print(f[["group", "facility", "fallback", "distance_to_fallback_m", "added_m_median", "households_served", "households_no_dry_route", "neighbourhoods"]].to_string(index=False))
    if len(second):
        print("\nSecond-order facilities at +36 in (dry, absorbing load from flooded ones)")
        print(second[second.scenario == "36"][["group", "to", "absorbs_from", "households_moved", "households_before", "load_increase"]].to_string(index=False))


if __name__ == "__main__":
    main()
