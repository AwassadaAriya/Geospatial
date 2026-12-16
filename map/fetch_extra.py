import sys
from pathlib import Path

import geopandas as gpd
import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_data import RAW, CRS  # noqa: E402

S = requests.Session()
S.headers.update({"User-Agent": "Mozilla/5.0 (Macintosh) geo-research"})

BBOX = (-71.110, 42.300, -70.970, 42.412)

SNAP_URL = "https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0"
LIVING_ATLAS = "https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services"
COMMUTE_URL = f"{LIVING_ATLAS}/ACS_Means_of_Transportation_to_Work_Boundaries/FeatureServer/2"
VEHICLES_URL = f"{LIVING_ATLAS}/ACS_Vehicle_Availability_Boundaries/FeatureServer/2"


def arcgis_all(layer_url, where="1=1", bbox=None, out_fields="*", geometry=True, page=50):
    """Page through an ArcGIS feature layer with resultOffset; return a GeoDataFrame in EPSG:4326."""
    parts, offset = [], 0
    while True:
        params = dict(where=where, outFields=out_fields, returnGeometry=str(geometry).lower(),
                      outSR=4326, resultOffset=offset, resultRecordCount=page, f="geojson")
        if bbox:
            params.update(geometry=",".join(map(str, bbox)), geometryType="esriGeometryEnvelope",
                          inSR=4326, spatialRel="esriSpatialRelIntersects")
        r = S.get(f"{layer_url}/query", params=params, timeout=120)
        r.raise_for_status()
        js = r.json()
        if "error" in js:
            raise RuntimeError(js["error"])
        feats = js.get("features", [])
        if feats:
            parts.append(gpd.GeoDataFrame.from_features(feats, crs=4326))
        if len(feats) < page:
            break
        offset += page
    if not parts:
        raise RuntimeError(f"no features from {layer_url}")
    return pd.concat(parts, ignore_index=True)


def fetch_snap():
    p = RAW / "snap_stores.parquet"
    if p.exists():
        return p
    g = arcgis_all(SNAP_URL, bbox=BBOX,
                   out_fields="Record_ID,Store_Name,Store_Street_Address,City,State,Zip_Code,Store_Type,Latitude,Longitude,Incentive_Program")
    g.to_crs(CRS).to_parquet(p)
    print(f"snap_stores: {len(g)} stores | {g['Store_Type'].value_counts().to_dict()}")
    return p



def fetch_tracts(url, name, keep_prefix):
    p = RAW / f"{name}.parquet"
    if p.exists():
        return p
    g = arcgis_all(url, where="State='Massachusetts' AND County='Suffolk County'")
    cols = ["GEOID", "NAME", "geometry"] + [c for c in g.columns if c.startswith(keep_prefix)]
    g = g[cols]
    g.to_crs(CRS).to_parquet(p)
    print(f"{name}: {len(g)} Suffolk County tracts, {len(cols) - 3} ACS columns")
    return p



VIEW_BBOX = (-71.250, 42.220, -70.800, 42.500)
LAND_URL = f"{LIVING_ATLAS}/ACS_Vehicle_Availability_Boundaries/FeatureServer/2"


def fetch_land():
    p = RAW / "land_tracts.parquet"
    if p.exists():
        return p
    # this service rejects envelope queries, so pull two counties and clip locally
    from shapely.geometry import box
    g = arcgis_all(LAND_URL, where="State='Massachusetts' AND County IN ('Suffolk County','Middlesex County','Norfolk County','Essex County','Plymouth County')",
                   out_fields="GEOID,ALAND,AWATER")
    g = g[g.intersects(box(*VIEW_BBOX))]
    g.to_crs(CRS).to_parquet(p)
    print(f"land_tracts: {len(g)} tracts")
    return p


MBTA_URL = "https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL/MBTA_Rapid_Transit/FeatureServer"


def fetch_mbta():
    """Official MBTA rapid transit lines and stops (MassGIS), clipped to the map view."""
    from shapely.geometry import box
    out = {}
    for name, layers in (("mbta_lines", (4, 5, 6)), ("mbta_stops", (0, 1, 2, 3))):
        p = RAW / f"{name}.parquet"
        if not p.exists():
            best = None
            for lyr in layers:                       # the service repeats each dataset at several scales; keep the fullest
                try:
                    g = arcgis_all(f"{MBTA_URL}/{lyr}", page=200)
                except Exception:
                    continue
                if best is None or len(g) > len(best):
                    best = g
            best = best[best.intersects(box(*VIEW_BBOX))]
            best.to_crs(CRS).to_parquet(p)
            print(f"{name}: {len(best)} features | cols {[c for c in best.columns if c != 'geometry'][:8]}")
        out[name] = p
    return out


STREETS_SLUG = "boston-street-segments-sam-system"


def fetch_streets():
    """City of Boston street centrelines (Analyze Boston), drawn as faint lines in the Etching and Overprint views."""
    import io
    p = RAW / "boston_street_segments.parquet"
    if p.exists():
        return p
    pkg = S.get("https://data.boston.gov/api/3/action/package_show", params={"id": STREETS_SLUG}, timeout=60).json()["result"]
    url = [r["url"] for r in pkg["resources"] if (r.get("format") or "").lower() == "geojson"][0]
    r = S.get(url, timeout=300); r.raise_for_status()
    gpd.read_file(io.BytesIO(r.content)).to_parquet(p)
    return p


# ---------------- MBTA ridership (MBTA Open Data Portal) and stop coordinates (MBTA V3 API), for map/network.py
GSE_URL = "https://services1.arcgis.com/ceiitspzDAHrdGO1/arcgis/rest/services/GSE/FeatureServer/0"     # MBTA Gated Station Entries
ITEM = "https://www.arcgis.com/sharing/rest/content/items/{}/data"
RAIL_ITEM = "6494749a29c648018820d0e49636205c"      # Fall 2025 MBTA Rail Ridership by Hour, Route/Line, and Stop
BUS_ITEM = "8daf4a33925a4df59183f860826d29ee"       # MBTA Bus Ridership by Trip, Season, Route/Line, and Stop (zip, 73 MB)
V3 = "https://api-v3.mbta.com"
SL_ROUTES = ["741", "742", "743", "746", "749", "751"]     # GTFS route ids of SL1, SL2, SL3, SL4, SL5, SLW
CACHE = RAW.parent.parent / "cache"                        # big source files stay out of git


def _download(url, path):
    if not path.exists():
        r = S.get(url, timeout=600); r.raise_for_status(); path.write_bytes(r.content)
    return path


def fetch_ridership():
    """Weekday trip starts per station for one season (weights.json node_weights.transit_stations.ridership)."""
    import io, json, zipfile
    from load_data import load_weights
    cfg = load_weights()["node_weights"]["transit_stations"]["ridership"]
    CACHE.mkdir(exist_ok=True)

    # gated entries: daily totals per station, weekdays that are not federal holidays, then the mean
    p = RAW / "mbta_gated_entries.parquet"
    if not p.exists():
        from pandas.tseries.holiday import USFederalHolidayCalendar
        days = pd.date_range(cfg["gated_from"], cfg["gated_to"], freq="14D").append(pd.DatetimeIndex([cfg["gated_to"]]))
        stat = json.dumps([{"statisticType": "sum", "onStatisticField": "CAST(gated_entries AS FLOAT)", "outStatisticFieldName": "n"}])
        rows = []
        for a, b in zip(days[:-1], days[1:]):          # two weeks at a time stays under the 2000-row limit
            js = S.get(f"{GSE_URL}/query", params=dict(where=f"service_date >= DATE '{a:%Y-%m-%d}' AND service_date < DATE '{b:%Y-%m-%d}'",
                       groupByFieldsForStatistics="station_name,service_date", outStatistics=stat, f="json"), timeout=300).json()
            if "error" in js or js.get("exceededTransferLimit"):
                raise RuntimeError(f"gated entries {a:%Y-%m-%d}: {js.get('error') or 'too many rows'}")
            rows += [f["attributes"] for f in js["features"]]
        g = pd.DataFrame(rows)
        g["date"] = pd.to_datetime(g["service_date"], unit="ms", utc=True).dt.tz_convert("America/New_York").dt.normalize().dt.tz_localize(None)
        hol = USFederalHolidayCalendar().holidays(cfg["gated_from"], cfg["gated_to"])
        g = g[(g["date"].dt.dayofweek < 5) & ~g["date"].isin(hol)]
        out = g.groupby("station_name").agg(weekday_entries=("n", "mean"), days=("date", "nunique")).reset_index()
        out["season"] = cfg["season"]
        out.to_parquet(p); print(f"gated entries: {len(out)} stations, {out.days.max()} weekdays")

    # rail ons per parent station (all rail stops, gated or not), weekday
    p = RAW / "mbta_rail_ons.parquet"
    if not p.exists():
        d = pd.read_csv(_download(ITEM.format(RAIL_ITEM), CACHE / "mbta_rail_ridership.csv"))
        d = d[(d["season"] == cfg["season"]) & (d["day_type_name"] == "Weekday")]
        out = d.groupby(["parent_station", "stop_name"])["average_ons"].sum().reset_index(name="weekday_ons")
        out.to_parquet(p); print(f"rail ons: {len(out)} stations")

    # Silver Line weekday boardings per GTFS stop
    p = RAW / "mbta_sl_boardings.parquet"
    if not p.exists():
        z = zipfile.ZipFile(_download(ITEM.format(BUS_ITEM), CACHE / "mbta_bus_ridership.zip"))
        name = [n for n in z.namelist() if n.endswith(cfg["season"].replace(" ", "_") + ".csv")][0]
        d = pd.read_csv(z.open(name), usecols=["GTFS route_id", "GTFS stop_id", "Stop Name", "Day Type", "Boardings"], low_memory=False)
        d = d[d["GTFS route_id"].astype(str).isin(SL_ROUTES) & (d["Day Type"] == "Wkdy")]
        out = d.groupby(["GTFS stop_id", "Stop Name"])["Boardings"].sum().reset_index()
        out.columns = ["stop_id", "stop_name", "weekday_boardings"]; out["stop_id"] = out["stop_id"].astype(str)
        out.to_parquet(p); print(f"Silver Line boardings: {len(out)} stops")

    # coordinates: rail parent stations and Silver Line stops
    p = RAW / "mbta_gtfs_stops.parquet"
    if not p.exists():
        rows = []
        sl_ids = pd.read_parquet(RAW / "mbta_sl_boardings.parquet")["stop_id"].astype(str).tolist()     # every stop with boardings
        for kind, params in (("rail", {"filter[route_type]": "0,1", "include": "parent_station"}), ("silver", {"filter[id]": ",".join(sl_ids)})):
            js = S.get(f"{V3}/stops", params=params, timeout=120).json()
            for x in js["data"] + js.get("included", []):
                a = x["attributes"]
                if kind == "rail" and a.get("location_type") != 1:
                    continue                                   # keep parent stations only
                rows.append({"stop_id": x["id"], "name": a["name"], "kind": kind, "lon": a["longitude"], "lat": a["latitude"]})
        g = pd.DataFrame(rows).drop_duplicates(["stop_id", "kind"])
        gpd.GeoDataFrame(g, geometry=gpd.points_from_xy(g.lon, g.lat), crs=4326).to_crs(CRS).to_parquet(p)
        print(f"GTFS stops: {g.kind.value_counts().to_dict()}")


# ---------------- natural system layers (weights.json "natural_sources"), saved under data/raw/natural/
NATURAL = RAW / "natural"
REFRESH = False                 # set by --refresh: fetch the natural layers again even if cached


def cached(p):
    return p.exists() and not REFRESH


def fetch_natural():
    """Wetlands (MassGIS), open space (Analyze Boston), canopy change and heat on the city's 25 ha hex grid."""
    import io
    from load_data import load_aoi, load_weights
    src = load_weights()["natural_sources"]
    NATURAL.mkdir(parents=True, exist_ok=True); CACHE.mkdir(exist_ok=True)
    aoi = load_aoi()
    bbox = tuple(aoi.to_crs(4326).total_bounds)

    p = NATURAL / "wetlands.parquet"
    if not cached(p):
        s = src["wetlands"]
        g = to_crs_clip(arcgis_all(s["url"], bbox=bbox, page=200), aoi)
        g = g.rename(columns={s["type_field"]: "wetland_type"})
        g.to_parquet(p); print(f"wetlands: {len(g)} polygons | {g['wetland_type'].value_counts().to_dict()}")

    p = NATURAL / "open_space.parquet"
    if not cached(p):
        s = src["open_space"]
        pkg = S.get("https://data.boston.gov/api/3/action/package_show", params={"id": s["slug"]}, timeout=60).json()["result"]
        url = [r["url"] for r in pkg["resources"] if (r.get("format") or "").lower() == "geojson"][0]
        raw = CACHE / "open_space.geojson"
        if REFRESH and raw.exists():
            raw.unlink()
        g = to_crs_clip(gpd.read_file(io.BytesIO(_download(url, raw).read_bytes())), aoi)
        g.to_parquet(p); print(f"open space: {len(g)} polygons in the study area")

    for key, s in src["hex"].items():          # canopy change periods and heat, all on the same hex grid
        p = NATURAL / f"{key}.parquet"
        if not cached(p):
            g = arcgis_all(s["url"], page=200).to_crs(CRS)
            g = g.rename(columns={s["id_field"]: "hex_id"})
            g.to_parquet(p); print(f"{key}: {len(g)} hexes")


def to_crs_clip(g, aoi):
    g = g.to_crs(CRS)
    g["geometry"] = g.geometry.make_valid()
    return g.clip(aoi).explode(index_parts=False).loc[lambda d: d.geom_type.isin(["Polygon", "MultiPolygon"])].reset_index(drop=True)


if __name__ == "__main__":
    args = sys.argv[1:]
    REFRESH = "--refresh" in args
    steps = [a for a in args if a != "--refresh"]       # e.g. `python map/fetch_extra.py natural --refresh`; none = all
    RAW.mkdir(parents=True, exist_ok=True)
    if not steps or "base" in steps:
        fetch_snap()
        fetch_tracts(COMMUTE_URL, "commute_tracts", "B08301")
        fetch_tracts(VEHICLES_URL, "vehicles_tracts", "B08201")
        fetch_land()
        fetch_mbta()
        fetch_streets()
        fetch_ridership()
    if not steps or "natural" in steps:
        fetch_natural()
    print("done ->", RAW)
