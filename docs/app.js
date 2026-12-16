/* Three-view map of the Boston waterfront (page title lives only in index.html).
   Planner view   = Esri Light Gray Canvas, for decisions.
   Atlas view     = no tiles, the same layers drawn in a print language.
   Ink view       = Overprint: the same layers again, as halftone dots on a grid (docs/overprint.js).
   One list of layer toggles drives all three views.
   Data comes from docs/data/*.js (built by map/export_web.py) as window.EB.<name>.
   Our authored assumptions come from docs/data/weights.json: each layer's class (natural, urban, contested),
   its source and rationale, and the thresholds the page shows. The page waits for that file before it starts. */
fetch("data/weights.json", { cache: "no-cache" })
  .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
  .then(main)
  .catch((err) => {
    console.error(err);
    document.body.insertAdjacentHTML("beforeend", `<div class="load-error">Could not load data/weights.json (${String(err.message).replace(/</g, "&lt;")}).</div>`);
  });

function main(W) {
  const D = window.EB, S = D.stats;
  const $ = (s) => document.querySelector(s);

  // ------------------------------------------------------------------ palette
  const C = {
    ink: "#1d3557", paper: "#f3eee2", land: "#fbf8f0", street: "#b9b1a0", parcelPale: "#ddd5c4",
    flood21: "#08519c", flood36: "#4292c6",      // both can show at once: +21 in is drawn on top, darker, inside the wider +36 in area
    // walk to nearest grocer: blue = close, gray = middle, warm = far / cut off / flooded
    // colours follow the class in weights.json: natural = cool, urban = warm and dark, contested = one orange accent
    imperv: ["#f1efe9", "#d4cfc4", "#a8a193", "#6f6a60", "#2f2c27"],     // grey ramp: pavement, light to dark
    people: ["#ece9fb", "#c5bdf2", "#9085e9", "#6250d6", "#3a2c93"],     // data behind the weights: muted violet, outside both families
    owner: { public: "#8c8577", exempt: "#bdb5a3", private: "#e4e0d6" },  // neutral stone: context for the contested rule
    contested: "#ff6a00",
    sig: ["#17695c", "#7fb7a4", "#ece6d6", "#b07a5a", "#5a2410"],        // 0 nature leads (cool) to 1 city leads (warm, dark)
    grocer: "#8d4b2f", convenience: "#c9a48c",
    critical: "#d03b3b", blueLine: "#003da5", power: "#b7791f",
    cutoff: "#c2185b",                       // dry but disconnected: a hollow ring in this outline
    fallback: "#7a1f1f", load: "#b5651d",    // flooded facility -> nearest dry one; extra load on the dry one
    expo: ["#cde2fb", "#86b6ef", "#3987e5", "#1c5cab", "#0d366b"],
    wetland: "#178a86", openSpace: "#5e9f4f",                                // natural: living ground
    canopy: ["#3e5871", "#9aaebf", "#eef0ea", "#9fcd96", "#2b7a3d"],     // canopy change: loss (slate) to gain (green)
    heat: ["#e3efec", "#acd2cb", "#68a5a4", "#2f6f80", "#173d57"],       // heat index: light = cooler, dark = hotter (kept in the cool family)
    lines: { red: "#da291c", orange: "#ed8b00", blue: "#003da5", green: "#00843d", silver: "#7c878e", other: "#5b6770" },     // MBTA line colours
  };
  const SLR_LABEL = { 0: "today", 21: "at +21 in, 2050s", 36: "at +36 in, 2070s" };

  // ------------------------------------------------------------------ layer toggles (one list, all views)
  // What each layer is on screen. Its class (the heading it sits under), source and rationale come from weights.json,
  // so moving a layer to another class there moves it in the panel and legend. "check" layers stack; "fill" layers
  // colour the parcels, so only one shows at a time; "hex" layers colour the city's 25 ha hex grid, also one at a time.
  const LAYER_UI = {
    f21: { label: "High tide at +21 in (2050s)", kind: "check" },
    f36: { label: "High tide at +36 in (2070s)", kind: "check" },
    expo: { label: "Flood exposure", kind: "fill" },
    wetlands: { label: "Wetlands", kind: "check" }, open_space: { label: "Open space", kind: "check" },
    tree_canopy: { label: "Tree canopy change", kind: "hex" }, heat: { label: "Summer heat index", kind: "hex" },
    blueline: { label: "Subway and Silver Line", kind: "check" },
    power: { label: "Electrical substations", kind: "check" },
    assets: { label: "Critical facilities", kind: "check" },
    stores: { label: "Food stores", kind: "check" },
    imperv: { label: "Impervious surface", kind: "fill" },
    unpave: { label: "Public paved land", kind: "check" },
    owner: { label: "Owner type", kind: "fill" },
    sig: { label: "Who leads: nature or city", kind: "fill" },
  };
  // census tract data: inputs to node weights now, not map layers of their own (kept under "Data behind the weights")
  const INPUT_UI = { vuln: "Social vulnerability", transit: "Workers who commute by transit", noveh: "Households with no car" };
  const CLASSES = [["natural", "Natural"], ["urban", "Urban"], ["contested", "Contested"]];
  const cls = (k) => (W.layers[k] || {}).class || "data";
  const LIVE = Object.keys(W.layers).filter((k) => W.layers[k].in_data && LAYER_UI[k] && LAYER_UI[k].kind);
  Object.keys(W.layers).filter((k) => W.layers[k].in_data && !(LAYER_UI[k] && LAYER_UI[k].kind)).forEach((k) => console.warn(`weights.json layer "${k}" has data but no drawing yet`));
  const FILL_KEYS = LIVE.filter((k) => LAYER_UI[k].kind === "fill"), HEX_KEYS = LIVE.filter((k) => LAYER_UI[k].kind === "hex"), TRACT_KEYS = Object.keys(INPUT_UI);
  const GROUP_KEYS = { pf: FILL_KEYS, hx: HEX_KEYS, tf: TRACT_KEYS };
  const NS = W.natural_sources, CANOPY = NS.canopy_period_shown.replace("canopy_", "");       // canopy period the map colours by
  const yrs = (period) => period.replace("_", "–");
  const HEAT_F = NS.hex.heat.value, HEAT_AT = { am: "6 a.m.", p2: "3 p.m.", ev: "7 p.m." }[HEAT_F.split("_")[1]] || HEAT_F;
  const HEAT_WHAT = HEAT_F.endsWith("HI") ? "Heat index" : "Air temperature";
  // drawn whatever is ticked: neighbourhood outline and streets (Analyze Boston), land and water (census tract boundaries), the satellite x-ray
  const BASE_SOURCES = ["Analyze Boston", "US Census ACS via Esri Living Atlas", "Esri World Imagery"];
  const SOURCES = [...new Set(BASE_SOURCES.concat(LIVE.map((k) => W.layers[k].source), TRACT_KEYS.map((k) => W.weight_inputs[k].source)))].join(" · ");
  const DEFAULT_ON = ["f36", "expo"];          // first glance: the flood and how much of each parcel it covers

  // ------------------------------------------------------------------ state (URL params make any state linkable)
  const q = new URLSearchParams(location.search);
  const onList = q.has("on") ? q.get("on").split(",").filter(Boolean) : DEFAULT_ON;     // "?on=" means nothing ticked
  const VIEWS = ["planner", "atlas", "ink"], LENSES = ["off", "other", "sat"];
  const SCEN = ["0", "21", "36"];
  const state = { view: VIEWS.includes(q.get("view")) ? q.get("view") : "planner", lens: LENSES.includes(q.get("lens")) ? q.get("lens") : "off", on: {},
    sc: SCEN.includes(q.get("sc")) ? q.get("sc") : null };       // flood scenario: today, +21 in, +36 in
  function writeURL() {                  // keep the address bar in step so any state can be shared or reloaded
    const p = new URLSearchParams(location.search);
    p.set("view", state.view);
    p.set("on", Object.keys(state.on).filter((k) => state.on[k]).join(","));
    p.set("sc", state.sc);
    if (state.lens === "off") p.delete("lens"); else p.set("lens", state.lens);
    history.replaceState(null, "", "?" + p.toString().replace(/%2C/g, ",") + location.hash);
  }
  // the Overprint view uses the same toggles: each layer is one ink (owner type prints two)
  const OP = window.Overprint;
  OP.configure(W, D.ink.meta || {});
  const inkOn = (i) => !!state.on[i.follows || i.k] && !(i.byTide && slr() === "0");
  const slr = () => state.sc;            // scenario everything follows (the switch at the top of Urban)
  // the switch and the two flood checkboxes stay in step: the switch shows that tide's extent; ticking floods sets the highest one ticked
  const followSwitch = () => { state.on.f21 = state.sc === "21"; state.on.f36 = state.sc === "36"; };
  const followFloods = () => { state.sc = state.on.f36 ? "36" : state.on.f21 ? "21" : "0"; };
  LIVE.concat(TRACT_KEYS).forEach((k) => { state.on[k] = onList.includes(k); });
  FILL_KEYS.filter((k) => state.on[k]).slice(1).forEach((k) => { state.on[k] = false; });     // a link can only colour parcels one way
  TRACT_KEYS.filter((k) => state.on[k]).slice(1).forEach((k) => { state.on[k] = false; });
  HEX_KEYS.filter((k) => state.on[k]).slice(1).forEach((k) => { state.on[k] = false; });
  if (state.sc) followSwitch(); else followFloods();        // a link with ?sc= wins; older links fall back to the flood ticks

  // ------------------------------------------------------------------ maps
  const GLYPHS = "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf";
  const esri = (svc) => ({ type: "raster", tileSize: 256, maxzoom: 16, attribution: "Esri",
    tiles: [`https://services.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`] });
  const B = (S.meta && S.meta.bounds) || [-71.060, 42.343, -70.984, 42.401], BOUNDS = [[B[0], B[1]], [B[2], B[3]]];      // study area extent, written by the export
  const wide = () => window.innerWidth > 820;
  const mk = (id, style, interactive) => new maplibregl.Map({
    container: id, style, bounds: BOUNDS, fitBoundsOptions: { padding: wide() ? { top: 30, bottom: 30, left: 290, right: 370 } : 20 },
    interactive, attributionControl: false, minZoom: 11, maxZoom: 18, dragRotate: false, pitchWithRotate: false,
  });
  const planner = mk("map-planner", { version: 8, glyphs: GLYPHS, sources: { base: esri("Canvas/World_Light_Gray_Base"), ref: esri("Canvas/World_Light_Gray_Reference") },
    layers: [{ id: "base", type: "raster", source: "base" }] }, true);
  const atlas = mk("map-atlas", { version: 8, glyphs: GLYPHS, sources: {}, layers: [{ id: "paper", type: "background", paint: { "background-color": C.paper } }] }, true);
  const sat = mk("map-sat", { version: 8, sources: { img: esri("World_Imagery") }, layers: [{ id: "img", type: "raster", source: "img" }] }, false);
  // overprint view: a near-blank paper map; the inks are drawn on a canvas above it
  const ink = mk("map-ink", { version: 8, glyphs: GLYPHS, sources: {}, layers: [{ id: "paper", type: "background", paint: { "background-color": "#f0eee8" } }] }, true);
  const maps = { planner, atlas, ink, sat };
  let press = null;
  planner.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Esri Light Gray Canvas · " + SOURCES }), "bottom-right");
  atlas.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: SOURCES }), "bottom-right");
  ink.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: SOURCES }), "bottom-right");
  [planner, atlas, ink].forEach((m) => {
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-left");
    m.addControl(new maplibregl.ScaleControl({ unit: "imperial" }), "bottom-left");
    m.touchZoomRotate.disableRotation();
  });

  // keep the three cameras locked to whichever view is active
  Object.entries(maps).forEach(([name, m]) => m.on("move", () => {
    if (name !== state.view) return;
    const cam = { center: m.getCenter(), zoom: m.getZoom() };
    Object.entries(maps).forEach(([n, o]) => { if (n !== name) o.jumpTo(cam); });
  }));

  // ------------------------------------------------------------------ helpers
  const zoomW = (expr, k12, k16) => ["interpolate", ["exponential", 2], ["zoom"], 12, ["*", k12, expr], 16, ["*", k16, expr]];
  const stepColor = (prop, stops, colors) => { const e = ["step", ["coalesce", ["get", prop], 0], colors[0]]; stops.forEach((s, i) => e.push(s, colors[i + 1])); return e; };
  function pattern(m, name, draw, size) {
    const c = document.createElement("canvas"); c.width = c.height = size; const g = c.getContext("2d"); draw(g, size);
    m.addImage(name, g.getImageData(0, 0, size, size), { pixelRatio: 2 });
  }

  // ------------------------------------------------------------------ layers: one definition, two themes
  const THEME = {
    planner: { isAtlas: false, halo: "#fff", etch: "#0d366b", stationRing: "#1f2937", hole: "#fff",
      line: ["match", ["get", "line"], "red", C.lines.red, "orange", C.lines.orange, "blue", C.lines.blue, "green", C.lines.green, "silver", C.lines.silver, C.lines.other] },
    atlas: { isAtlas: true, halo: C.land, etch: C.ink, line: "#111", stationRing: "#111", hole: C.land },
  };
  function build(m, T) {
    const src = (id, data) => m.addSource(id, { type: "geojson", data });
    ["parcels", "aoi", "flood21", "flood36", "water", "stores", "streets",
      "blueline", "stations", "tracts", "svi", "assets", "power_subs", "wetlands", "open_space", "hexes"].forEach((k) => src(k, D[k] || { type: "FeatureCollection", features: [] }));
    const N = D.network;          // map/network.py results, exported by map/export_web.py
    src("links", N.links); src("fallbacks", N.fallbacks); src("halos", N.halos);
    pattern(m, "nodry", nodryIcon, 26);
    const label = (size) => ({ "text-font": ["Open Sans Semibold"], "text-size": size || 11.5 });
    const halo = { "text-color": "#111", "text-halo-color": T.halo, "text-halo-width": 1.6 };
    const add = (l) => m.addLayer(l);

    if (T.isAtlas) {
      src("land", D.land); src("shore", D.shore);
      add({ id: "shore", type: "line", source: "shore", paint: { "line-color": C.ink, "line-width": 0.7, "line-opacity": ["interpolate", ["linear"], ["get", "i"], 0, 0.55, 4, 0.12] } });
      add({ id: "land", type: "fill", source: "land", paint: { "fill-color": C.land } });
      add({ id: "coast", type: "line", source: "land", paint: { "line-color": C.ink, "line-width": 0.9 } });
      add({ id: "streets", type: "line", source: "streets", paint: { "line-color": C.street, "line-width": zoomW(1, 0.25, 1.1), "line-opacity": ["case", ["==", ["get", "eb"], 1], 0.9, 0.55] } });
    }
    if (!T.isAtlas) add({ id: "water", type: "fill", source: "water", paint: { "fill-color": "#c9dcea", "fill-opacity": 0.85 } });   // open water, always shown
    add({ id: "tract-fill", type: "fill", source: "tracts", paint: { "fill-opacity": 0.6, "fill-outline-color": "#fff" } });
    add({ id: "svi-fill", type: "fill", source: "svi", paint: { "fill-opacity": 0.6, "fill-outline-color": "#fff", "fill-color": stepColor("vuln_pct", [0.2, 0.4, 0.6, 0.8], C.people) } });
    add({ id: "flood36", type: "fill", source: "flood36", paint: { "fill-color": C.flood36, "fill-opacity": T.isAtlas ? 0.25 : 0.45 } });
    add({ id: "flood21", type: "fill", source: "flood21", paint: { "fill-color": C.flood21, "fill-opacity": T.isAtlas ? 0.25 : 0.45 } });
    add({ id: "hexes", type: "fill", source: "hexes", paint: { "fill-opacity": T.isAtlas ? 0.75 : 0.65 } });
    add({ id: "hexes-line", type: "line", source: "hexes", paint: { "line-color": T.isAtlas ? C.ink : "#fff", "line-width": 0.6, "line-opacity": T.isAtlas ? 0.35 : 0.8 } });
    if (T.isAtlas) {                                               // parcels are always inked on paper; data fills print over them
      add({ id: "parcels-shadow", type: "fill", source: "parcels", paint: { "fill-color": C.ink, "fill-opacity": 0.13, "fill-translate": [1.6, 1.6] } });
      add({ id: "parcels-base", type: "fill", source: "parcels", paint: { "fill-color": C.parcelPale } });
    }
    add({ id: "parcels", type: "fill", source: "parcels", paint: { "fill-color": "#ccc" } });
    if (!T.isAtlas) add({ id: "parcels-line", type: "line", source: "parcels", paint: { "line-color": "#fff", "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.15, 16, 0.8] } });
    ["21", "36"].forEach((s) => {
      if (!T.isAtlas) return;
      add({ id: "tide" + s, type: "line", source: "flood" + s, paint: { "line-color": T.etch, "line-width": 1.1, "line-dasharray": [3, 2] } });
    });
    add({ id: "open-space-fill", type: "fill", source: "open_space", paint: { "fill-color": C.openSpace, "fill-opacity": T.isAtlas ? 0.35 : 0.45 } });
    add({ id: "open-space-line", type: "line", source: "open_space", paint: { "line-color": C.openSpace, "line-width": 1 } });
    add({ id: "wetlands-fill", type: "fill", source: "wetlands", paint: { "fill-color": C.wetland, "fill-opacity": T.isAtlas ? 0.4 : 0.5 } });
    add({ id: "wetlands-line", type: "line", source: "wetlands", paint: { "line-color": C.wetland, "line-width": 1, "line-dasharray": [2, 1] } });
    add({ id: "unpave", type: "line", source: "parcels", filter: ["==", ["get", "unpave_candidate"], 1], paint: { "line-color": C.contested, "line-width": 1.8, "line-dasharray": [2, 1.5] } });
    add({ id: "aoi", type: "line", source: "aoi", paint: T.isAtlas ? { "line-color": "#111", "line-width": 1, "line-dasharray": [0.6, 2.4] } : { "line-color": "#333", "line-width": 1.4, "line-dasharray": [4, 3] } });
    // transit: track between network stations; a link is unusable when either end is flooded or cut off
    const lw = T.isAtlas ? zoomW(1, 2.2, 7) : zoomW(1, 1.6, 5);
    add({ id: "links", type: "line", source: "links", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": T.line, "line-width": lw } });
    add({ id: "links-dead", type: "line", source: "links", paint: { "line-color": T.line, "line-width": lw, "line-opacity": 0.45, "line-dasharray": [1.2, 1.2] } });
    // facilities: load halo on dry fallbacks, a line from each flooded facility to its nearest dry one
    add({ id: "halos", type: "circle", source: "halos", paint: { "circle-color": C.load, "circle-opacity": 0.16, "circle-stroke-color": C.load, "circle-stroke-width": 1.4, "circle-stroke-opacity": 0.8,
      "circle-radius": ["+", 7, ["*", 26, ["sqrt", ["max", 0, ["get", "load_increase"]]]]] } });       // area grows with the % load increase
    add({ id: "fallbacks", type: "line", source: "fallbacks", layout: { "line-cap": "round" }, paint: { "line-color": C.fallback, "line-width": 1.8, "line-dasharray": [3, 1.5] } });
    add({ id: "assets", type: "circle", source: "assets", paint: { "circle-radius": 4, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });
    add({ id: "nodry", type: "symbol", source: "assets", layout: { "icon-image": "nodry", "icon-allow-overlap": true, "icon-ignore-placement": true } });
    add({ id: "stores", type: "circle", source: "stores", paint: { "circle-stroke-width": 1.6, "circle-radius": zoomW(["match", ["get", "size"], 3, 2.6, 2, 1.5, 1], 2.2, 5.5) } });
    add({ id: "stations", type: "circle", source: "stations", paint: { "circle-radius": zoomW(["+", 0.45, ["*", 1.1, ["coalesce", ["get", "weight"], 0.3]]], 3.4, 10) } });     // size = node weight
    add({ id: "power-subs", type: "circle", source: "power_subs", paint: { "circle-radius": zoomW(1, 4.5, 11), "circle-color": T.hole, "circle-stroke-color": C.power, "circle-stroke-width": 3 } });
    if (!T.isAtlas) add({ id: "ref", type: "raster", source: "ref" });      // official label layer sits above the data
    const caps = T.isAtlas ? (e) => ["upcase", e] : (e) => e;
    // network labels go in before the station names, so a station name wins when they collide
    const num = (k) => ["number-format", ["get", k], { locale: "en-US", "max-fraction-digits": 0 }];
    add({ id: "fallbacks-label", type: "symbol", source: "fallbacks", layout: Object.assign({ "symbol-placement": "line-center", "text-field": ["concat", "+", num("added_m_median"), " m"], "text-offset": [0, -0.7] }, label(11)),
      paint: Object.assign({}, halo, { "text-color": C.fallback }) });
    add({ id: "halos-label", type: "symbol", source: "halos", layout: Object.assign({ "text-field": ["concat", "+", ["to-string", ["round", ["*", 100, ["get", "load_increase"]]]], "% load"], "text-offset": [0, -1.6], "text-anchor": "bottom" }, label(10.5)),
      paint: Object.assign({}, halo, { "text-color": "#7a4210" }) });
    add({ id: "nodry-label", type: "symbol", source: "assets", layout: Object.assign({ "text-anchor": "top", "text-offset": [0, 1] }, label(10.5)), paint: Object.assign({}, halo, { "text-color": C.fallback }) });
    add({ id: "stations-label", type: "symbol", source: "stations", layout: Object.assign({ "text-field": caps(["get", "name"]), "text-offset": [0, 1.2], "text-anchor": "top", "text-padding": 4, "text-letter-spacing": T.isAtlas ? 0.12 : 0 }, label(T.isAtlas ? 10.5 : 11.5)), paint: halo });
    add({ id: "power-label", type: "symbol", source: "power_subs", layout: Object.assign({ "text-field": caps(["get", "name"]), "text-offset": [0, 1.3], "text-anchor": "top", "text-padding": 4 }, label(10.5)), paint: Object.assign({}, halo, { "text-color": "#6b4410" }) });
    add({ id: "stores-label", type: "symbol", source: "stores", filter: ["==", ["get", "size"], 3], layout: Object.assign({ "text-field": ["get", "name"], "text-offset": [0, 1.2], "text-anchor": "top" }, label(10.5)), paint: halo });
    wireTips(m, pickFeature(m));
  }
  function nodryIcon(g, n) {                // no dry route: a dark diamond with a white cross
    g.translate(n / 2, n / 2); g.rotate(Math.PI / 4);
    g.fillStyle = C.fallback; g.strokeStyle = "#fff"; g.lineWidth = 2;
    g.fillRect(-n * 0.32, -n * 0.32, n * 0.64, n * 0.64); g.strokeRect(-n * 0.32, -n * 0.32, n * 0.64, n * 0.64);
    g.rotate(-Math.PI / 4); g.strokeStyle = "#fff"; g.lineWidth = 2.4; g.beginPath();
    g.moveTo(-n * 0.13, -n * 0.13); g.lineTo(n * 0.13, n * 0.13); g.moveTo(n * 0.13, -n * 0.13); g.lineTo(-n * 0.13, n * 0.13); g.stroke();
  }
  const nodryURL = (() => { const c = document.createElement("canvas"); c.width = c.height = 26; nodryIcon(c.getContext("2d"), 26); return c.toDataURL(); })();

  // ------------------------------------------------------------------ apply state
  function paint(m, T) {
    const s = slr(), wet = s !== "0", on = state.on;
    const vis = (id, show) => m.getLayer(id) && m.setLayoutProperty(id, "visibility", show ? "visible" : "none");
    ["21", "36"].forEach((k) => { vis("flood" + k, on["f" + k]); vis("tide" + k, T.isAtlas && on["f" + k]); });

    const fill = (on.expo && wet) ? "expo" : on.imperv ? "imperv" : on.owner ? "owner" : on.sig ? "sig" : null;
    vis("parcels", !!fill); vis("parcels-line", !!fill);
    if (fill === "expo") { m.setPaintProperty("parcels", "fill-color", stepColor("ff" + s, [0.25, 0.5, 0.75, 0.95], C.expo)); m.setPaintProperty("parcels", "fill-opacity", ["case", [">", ["get", "ff" + s], 0.02], 0.9, 0]); }
    if (fill === "imperv") { m.setPaintProperty("parcels", "fill-color", stepColor("impervious_frac", [0.5, 0.7, 0.85, 0.95], C.imperv)); m.setPaintProperty("parcels", "fill-opacity", 0.88); }
    if (fill === "owner") { m.setPaintProperty("parcels", "fill-color", ["match", ["get", "owner_type"], "public", C.owner.public, "exempt", C.owner.exempt, C.owner.private]); m.setPaintProperty("parcels", "fill-opacity", 0.85); }
    if (fill === "sig") { m.setPaintProperty("parcels", "fill-color", ["interpolate", ["linear"], ["coalesce", ["get", "sig"], 0.5], ...C.sig.flatMap((c, i) => [i / (C.sig.length - 1), c])]); m.setPaintProperty("parcels", "fill-opacity", 0.9); }
    if (T.isAtlas) m.setPaintProperty("parcels-base", "fill-opacity", 1);

    vis("svi-fill", on.vuln); vis("tract-fill", on.transit || on.noveh);
    if (on.transit) m.setPaintProperty("tract-fill", "fill-color", stepColor("transit_pct", [30, 40, 50, 60], C.people));
    else if (on.noveh) m.setPaintProperty("tract-fill", "fill-color", stepColor("noveh_pct", [20, 30, 40, 50], C.people));

    ["wetlands-fill", "wetlands-line"].forEach((id) => vis(id, on.wetlands));
    ["open-space-fill", "open-space-line"].forEach((id) => vis(id, on.open_space));
    const hex = on.tree_canopy ? "tree_canopy" : on.heat ? "heat" : null;
    vis("hexes", !!hex); vis("hexes-line", !!hex);
    if (hex === "tree_canopy") m.setPaintProperty("hexes", "fill-color", ["case", ["==", ["typeof", ["get", "chg_" + CANOPY]], "number"], stepColor("chg_" + CANOPY, [-2, -0.5, 0.5, 2], C.canopy), "rgba(0,0,0,0)"]);
    if (hex === "heat") m.setPaintProperty("hexes", "fill-color", ["case", ["==", ["typeof", ["get", "heat"]], "number"], stepColor("heat", [96.5, 97, 97.5, 98], C.heat), "rgba(0,0,0,0)"]);
    vis("unpave", on.unpave);
    ["links", "links-dead", "stations", "stations-label"].forEach((id) => vis(id, on.blueline));
    ["assets", "halos", "fallbacks", "nodry", "fallbacks-label", "halos-label", "nodry-label"].forEach((id) => vis(id, on.assets));
    // network results for the chosen scenario (map/network.py); today nothing is flooded or cut off
    const dead = wet ? ["==", ["get", "dead_" + s], 1] : false;
    m.setFilter("links", ["!", dead]); m.setFilter("links-dead", dead);
    const status = wet ? ["coalesce", ["get", "status_" + s], "open"] : "open";
    const openInk = T.isAtlas ? "#111" : "#1f2937";
    m.setPaintProperty("stations", "circle-color", ["match", status, "flooded", C.flood21, "cut off", T.hole, openInk]);
    m.setPaintProperty("stations", "circle-stroke-color", ["match", status, "cut off", C.cutoff, T.hole]);
    m.setPaintProperty("stations", "circle-stroke-width", ["match", status, "cut off", 2.6, 1.3]);
    const thisTide = ["==", ["get", "scenario"], s];
    m.setFilter("fallbacks", thisTide); m.setFilter("fallbacks-label", thisTide);
    m.setFilter("halos", thisTide); m.setFilter("halos-label", thisTide);
    const nd = wet ? [">", ["coalesce", ["get", "nodry_" + s], 0], 0] : false;
    m.setFilter("nodry", nd); m.setFilter("nodry-label", nd);
    if (wet) m.setLayoutProperty("nodry-label", "text-field", ["concat", ["number-format", ["get", "nodry_" + s], { locale: "en-US" }], " households,\nno dry route"]);
    m.setPaintProperty("assets", "circle-color", wet ? ["case", ["==", ["get", "flooded_" + s], 1], C.flood21, C.fallback] : C.fallback);
    ["power-subs", "power-label"].forEach((id) => vis(id, on.power));

    vis("stores", on.stores); vis("stores-label", on.stores);
    const closed = wet ? ["==", ["get", "c" + s], 1] : false;
    m.setPaintProperty("stores", "circle-color", ["case", closed, T.hole, ["case", ["==", ["get", "grocer"], 1], C.grocer, C.convenience]]);
    m.setPaintProperty("stores", "circle-stroke-color", ["case", closed, C.critical, "#fff"]);

  }

  function apply() {
    paint(planner, THEME.planner); paint(atlas, THEME.atlas);
    // which map is on top, and what the lens shows
    const lensSrc = state.lens === "off" ? null : state.lens === "sat" ? "sat" : (state.view === "planner" ? "atlas" : "planner");
    if (controlsFor !== state.view) renderControls();
    Object.keys(maps).forEach((n) => { const w = $("#wrap-" + n); w.classList.toggle("active", n === state.view);
      w.classList.toggle("lens", n === lensSrc); });
    $("#stage").classList.toggle("lens-on", !!lensSrc);
    $("#lens-other").textContent = state.view === "planner" ? "Etching" : "Basemap";
    const cam = { center: maps[state.view].getCenter(), zoom: maps[state.view].getZoom() };
    Object.entries(maps).forEach(([n, o]) => { if (n !== state.view) o.jumpTo(cam); });
    const mark = (id, key) => document.querySelectorAll(id + " button").forEach((b) => b.classList.toggle("on", b.dataset.v === state[key]));
    mark("#seg-view", "view");
    document.querySelectorAll("#seg-lens input").forEach((i) => { i.checked = state.lens === i.dataset.lens; });
    document.querySelectorAll("#controls input[data-k]").forEach((i) => { i.checked = state.on[i.dataset.k]; });
    document.querySelectorAll("#seg-sc button").forEach((b) => b.classList.toggle("on", b.dataset.sc === state.sc));
    drawInk();
    document.querySelectorAll("#panel input[type=radio][data-group]").forEach((i) => { i.checked = !!state.on[i.value]; });
    renderLegend();
    writeURL();
  }

  // ------------------------------------------------------------------ panel: layer toggles
  let controlsFor = null;
  function drawInk() { if (press && state.view === "ink") press.draw(OP.INKS.filter(inkOn), slr()); }
  function renderControls() {
    controlsFor = state.view;            // the same list in all three views
    const item = (k) => {
      const L = W.layers[k], ui = LAYER_UI[k] || { label: k.replace(/_/g, " ") }, why = esc(L.rationale);
      if (!LIVE.includes(k)) return `<label class="chk off" title="${why}"><input type="checkbox" disabled> ${esc(ui.label)} <small>no data yet</small></label>`;
      if (ui.kind === "fill") return `<label class="chk" title="${why}"><input type="radio" name="pf" value="${k}" data-group="pf"> ${esc(ui.label)} <small>parcel colour</small></label>`;
      if (ui.kind === "hex") return `<label class="chk" title="${why}"><input type="radio" name="hx" value="${k}" data-group="hx"> ${esc(ui.label)} <small>hex colour</small></label>`;
      return `<label class="chk" title="${why}"><input type="checkbox" data-k="${k}"> ${esc(ui.label)}</label>`;
    };
    $("#controls").innerHTML = CLASSES.map(([c, name]) => {
      const keys = Object.keys(W.layers).filter((k) => W.layers[k].class === c);
      const sw = c === "urban" ? `<div class="field"><span class="ctl-label">Flood scenario for the network</span><div class="seg" id="seg-sc" role="group" aria-label="Flood scenario">` +
        SCEN.map((s) => `<button data-sc="${s}">${{ 0: "Today", 21: "+21 in", 36: "+36 in" }[s]}</button>`).join("") + `</div></div>` : "";
      return keys.length ? `<div class="grp"><div class="cls-head" title="${esc(W.classes[c])}"><span class="cls-dot ${c}"></span>${name}</div>${sw}${keys.map(item).join("")}</div>` : "";
    }).join("") + `<div class="muted small">One parcel colour and one hex colour at a time; click it again to clear. Weights are a draft (data/weights.json).</div>`;
    $("#controls-data").innerHTML = `<p class="muted small">${esc(W.weight_inputs.about)}</p>` + TRACT_KEYS.map((k) =>
      `<label class="chk" title="${esc(W.weight_inputs[k].rationale)}"><input type="radio" name="tf" value="${k}" data-group="tf"> ${INPUT_UI[k]}</label>`).join("");
    if (TRACT_KEYS.some((k) => state.on[k])) $("#acc-data").open = true;      // a shared link that shows one opens the section
  }

  // ------------------------------------------------------------------ panel: legend follows the toggles
  const row = (cls, color, label) => `<div class="lg-row"><span class="sw ${cls}" style="background:${color};border-color:${color}"></span>${label}</div>`;
  const ramp = (colors, lo, hi) => `<div class="ramp">${colors.map((c) => `<i style="background:${c}"></i>`).join("")}</div><div class="ramp-ax"><span>${lo}</span><span>${hi}</span></div>`;
  // grouped under the same headings as the panel; "data" = the census inputs behind the weights
  function legendHTML(parts) {
    const block = (head, items) => items.length ? `<div class="grp"><div class="cls-head">${head}</div>${items.join("")}</div>` : "";
    return CLASSES.map(([c, name]) => block(`<span class="cls-dot ${c}"></span>${name}`, parts[c])).join("") + block("Data behind the weights", parts.data);
  }
  // summary of the network results for the chosen scenario (map/export_web.py computes every number)
  function renderSummary() {
    const s = slr(), x = D.network.summary[s], at = s === "0" ? "Today" : `At ${SLR_LABEL[s].replace("at ", "")}`;
    $("#summary").innerHTML = `<div class="sum-head">${at}</div>` + (s === "0" && !x.flooded ? `<div class="muted small">No station or facility floods; the network runs as it does now.</div>` :
      `<div class="sum-row"><b>${fmt(x.flooded)}</b> stations flooded · <b>${fmt(x.cut_off)}</b> cut off</div>` +
      `<div class="sum-row"><b>${fmt(x.trips_lost)}</b> modelled weekday trips lost (${Math.round(x.trip_share_lost * 100)}%)</div>` +
      `<div class="sum-row"><b>${fmt(x.households_no_fire_route)}</b> households with no dry route to a fire station</div>` +
      (x.best_reopen ? `<div class="sum-row">Reopening <b>${esc(x.best_reopen)}</b> alone would save the most: ${fmt(x.best_reopen_trips)} trips</div>` : `<div class="sum-row muted">No station floods, so none to reopen.</div>`));
  }
  // the "Who leads" rule in words, built from weights.json so it always matches what map/significance.py did
  function sigRule(F) {
    const list = (xs) => xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];
    const A = F.city_anchors, who = [];
    if (A.critical_facilities) who.push("critical facilities");
    if (A.transit_stations) who.push(`transit stations with a node weight of at least ${F.transit_min_node_weight}`);
    if (A.substations) who.push("substations");
    const buf = F.scale_buffer_by_weight ? `up to ${F.city_buffer_m} m (${F.city_buffer_m} m × each one's node weight, from the network results)` : `${F.city_buffer_m} m`;
    return `Nature leads within ${F.nature_band_m} m of the shore. ` +
      (who.length ? `The city leads within ${buf} of ${list(who)}. ` : "No city anchors are switched on. ") +
      `Between, the two blend; where both claim the ground, ${F.overlap_value}. ` +
      `Each parcel shows the average over its area, sampled every ${F.sample_grid_m} m.`;
  }
  function renderLegend() {
    renderSummary();
    const parts = { natural: [], urban: [], contested: [], data: [] }, put = (k, html) => parts[cls(k)].push(html);
    if (state.view === "ink") {
      OP.INKS.filter(inkOn).forEach((i) => put(i.follows || i.k, `<div class="lg-row"><span class="ink-sw" style="background:${i.color}"></span>${i.label}</div>`));
      const h = legendHTML(parts);
      $("#legend").innerHTML = h ? h + `<div class="grp muted small">Bigger dot = more of it in that spot.</div>` : `<div class="muted small">Tick a layer to print it.</div>`;
      $("#legend-panel").style.display = ""; return;
    }
    const on = state.on, s = slr(), wet = s !== "0", A = state.view === "atlas", T = THEME[state.view];
    const F = W.significance_field, pm = Math.round(W.contested_rule.paved_min_share * 100);
    if (on.f21) put("f21", row("", C.flood21, "High tide at +21 in, 2050s"));
    if (on.f36) put("f36", row("", C.flood36, "High tide at +36 in, 2070s"));
    if (on.expo && wet) put("expo", `<div class="lg-block">Flood exposure, share of parcel under water${ramp(C.expo, "a little", "all of it")}</div>`);
    else if (on.imperv) put("imperv", `<div class="lg-block">Impervious surface, share of parcel${ramp(C.imperv, "under 50%", "over 95%")}</div>`);
    else if (on.owner) put("owner", row("", C.owner.public, "Public") + row("", C.owner.exempt, "Tax exempt") + row("", C.owner.private, "Private"));
    else if (on.sig) put("sig", `<div class="lg-block">Who leads, draft weights${ramp(C.sig, "nature leads", "city leads")}` +
      `<div class="muted small">${esc(sigRule(F))}</div></div>`);
    if (on.wetlands) put("wetlands", row("", C.wetland, "Wetland (MassDEP), any type"));
    if (on.open_space) put("open_space", row("", C.openSpace, "Open space"));
    if (on.tree_canopy) put("tree_canopy", `<div class="lg-block">Tree canopy change ${yrs(CANOPY)}, percentage points of hex area${ramp(C.canopy, "loss of 2+", "gain of 2+")}<div class="muted small">25 ha hexes; middle = within half a point.</div></div>`);
    else if (on.heat) put("heat", `<div class="lg-block">${HEAT_WHAT} at ${HEAT_AT}, July 2019 (°F)${ramp(C.heat, "under 96.5", "over 98")}<div class="muted small">Heat Watch, mean over each 25 ha hex.</div></div>`);
    if (on.blueline) {                                  // line swatch striped in the colours of the lines actually drawn
      const cols = A ? ["#111"] : [...new Set(D.network.links.features.map((f) => C.lines[f.properties.line] || C.lines.other))];
      const stripe = cols.map((c, i) => `${c} ${i / cols.length * 100}% ${(i + 1) / cols.length * 100}%`).join(",");
      const sw = (fill, stroke, w, px) => `<span class="sw dot" style="background:${fill};border:${w}px solid ${stroke};width:${px}px;height:${px}px"></span>`;
      const open = A ? "#111" : "#1f2937";
      put("blueline", `<div class="lg-row"><span class="sw line" style="border-image:linear-gradient(90deg,${stripe}) 1"></span>Subway and Silver Line</div>` +
        `<div class="lg-row">${sw(open, T.hole, 1, 7)}${sw(open, T.hole, 1, 13)}Station open; larger = higher node weight (draft)</div>` +
        (wet ? `<div class="lg-row">${sw(C.flood21, T.hole, 1, 11)}Station flooded ${SLR_LABEL[s]}</div>` +
          `<div class="lg-row">${sw(T.hole, C.cutoff, 2.6, 11)}Station dry but cut off from the network</div>` +
          `<div class="lg-row"><span class="sw line dash" style="border-color:${A ? "#111" : C.lines.blue}"></span>Track with a flooded or cut-off station at either end</div>` : ""));
    }
    if (on.power) put("power", row("ring", C.power, "Electrical substation"));
    if (on.assets) put("assets", row("dot", C.fallback, "Critical facility") + (wet ? row("dot", C.flood21, `Facility flooded ${SLR_LABEL[s]}`) +
      `<div class="lg-row"><span class="sw line dash" style="border-color:${C.fallback}"></span>To its nearest dry facility, labelled with the added distance by street</div>` +
      `<div class="lg-row"><span class="sw dot" style="background:rgba(181,101,29,.16);border:1.4px solid ${C.load};width:14px;height:14px"></span>Dry facility taking on its people; larger ring = bigger % load increase</div>` +
      `<div class="lg-row"><img src="${nodryURL}" width="13" height="13" alt="" style="margin:0 2px"> Households left with no dry route to any facility of that kind</div>` : ""));
    if (on.stores) put("stores", row("dot", C.grocer, "Grocer, larger = supermarket") + row("dot", C.convenience, "Convenience store") + (wet ? row("ring", C.critical, "Store under water") : ""));
    const owners = W.contested_rule.owner_types.map((t) => ({ exempt: "tax exempt" }[t] || t)).join(" or ");
    if (on.unpave) put("unpave", row("line", C.contested, `Public paved land: ${owners}, at least ${pm}% paved`));
    const nVuln = S.meta && S.meta.svi_indicators;      // written by map/export_web.py from the columns actually ranked
    if (on.vuln) parts.data.push(`<div class="lg-block">Social vulnerability: mean of ${nVuln ? nVuln + " " : ""}vulnerability percentile ranks (0-100)${ramp(C.people, "0", "100")}</div>`);
    if (on.transit) parts.data.push(`<div class="lg-block">Workers who commute by transit${ramp(C.people, "under 30%", "over 60%")}</div>`);
    else if (on.noveh) parts.data.push(`<div class="lg-block">Households with no car${ramp(C.people, "under 20%", "over 50%")}</div>`);
    const h = legendHTML(parts);
    $("#legend").innerHTML = h;
    $("#legend-panel").style.display = "";      // the scenario summary always shows
  }

  // ------------------------------------------------------------------ tooltips: stores, stations, substations, assets (Basemap, Etching) and inks (Overprint)
  // pick(e) returns { lngLat, html } for what is under the pointer, or null
  function wireTips(m, pick) {
    const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
    let raf = 0;
    m.on("mousemove", (e) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const hit = pick(e);
        if (hit) pop.setLngLat(hit.lngLat).setHTML(hit.html).addTo(m); else pop.remove();
        m.getCanvas().style.cursor = hit ? "pointer" : "";
      });
    });
    m.on("mouseout", () => pop.remove());
  }
  const pickFeature = (m) => (e) => {
    const f = m.queryRenderedFeatures(e.point, { layers: ["stores", "stations", "power-subs", "nodry", "assets", "halos", "fallbacks", "wetlands-fill", "open-space-fill", "hexes"] })[0];
    return f ? { lngLat: e.lngLat, html: tip(f) } : null;
  };
  const pickInk = (e) => {
    const hit = press && state.view === "ink" && press.at(e.point.x, e.point.y);
    return hit ? { lngLat: hit.lngLat, html: hit.rows.map(({ ink, v }) =>
      `<div class="lg-row"><span class="ink-sw" style="background:${ink.color}"></span><span><b>${esc(ink.label)}</b><br>${esc(ink.tip(v))}</span></div>`).join("") } : null;
  };
  // data strings go into popup HTML, so escape them
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ASSET_LABEL = { school: "School", fire_station: "Fire station", police: "Police station", hospital: "Hospital", community_centre: "Community centre" };
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const small = (t) => `<br><span class="muted small">${t}</span>`;
  const loadTip = (name, s) => {       // a dry facility taking on people from a flooded one (map/network.py)
    const h = s !== "0" && D.network.halos.features.find((f) => f.properties.scenario === s && f.properties.to === name);
    return h ? `<br><span style="color:${C.load}">Takes on ${fmt(h.properties.households_moved)} households from ${esc(h.properties.absorbs_from)}: +${Math.round(h.properties.load_increase * 100)}% load</span>` : "";
  };
  function tip(f) {
    const p = f.properties, s = slr(), wet = s !== "0";
    const red = (t) => `<br><span style="color:#b3261e">${t}</span>`;
    if (f.layer.id === "power-subs") return `<b>${esc(p.name)} substation</b>` +
      (wet && p["share_" + s] >= W.flood_status.under_water_min_share ? red(`Under water ${SLR_LABEL[s]}`) : "") +
      (p.serves_parcels != null ? small(`Nearest substation for ${fmt(p.serves_parcels)} study parcels and ${fmt(p.serves_facilities)} facilities (assumption: straight-line nearest, not Eversource's feeders)`) : "");
    if (f.layer.id === "fallbacks") return `<b>${esc(p.facility)} → ${esc(p.fallback)}</b><br>${esc(p.facility)} floods ${SLR_LABEL[s]}; its nearest dry fallback is ${esc(p.fallback)}` +
      `<br>About ${fmt(p.added_m_median)} m further by street (median, for the households it served)` + (p.households_no_dry_route > 0 ? red(`${fmt(p.households_no_dry_route)} households have no dry route at all`) : "");
    if (f.layer.id === "halos") return `<b>${esc(p.to)}</b><br>Takes on ${fmt(p.households_moved)} households from ${esc(p.absorbs_from)}` + `<br>+${Math.round(p.load_increase * 100)}% load ${SLR_LABEL[s]}`;
    const kind = esc(ASSET_LABEL[p.asset_type] || p.asset_type);
    if (f.layer.id === "assets" || f.layer.id === "nodry") return `<b>${p.name ? esc(p.name) : kind}</b><br>${kind}` +
      (wet && p["flooded_" + s] ? red(`Floods ${SLR_LABEL[s]}`) + (p["fallback_" + s] ? `<br>Nearest dry fallback: ${esc(p["fallback_" + s])}` +
        (p["added_m_" + s] != null ? `, about ${fmt(p["added_m_" + s])} m further by street for the people it served` : "") : "<br>No dry fallback reachable") +
        (p["nodry_" + s] > 0 ? red(`${fmt(p["nodry_" + s])} households have no dry route to one`) : "") : "") + loadTip(p.name, s);
    if (f.layer.id === "wetlands-fill") return `<b>Wetland</b><br>${esc(String(p.wetland_type).toLowerCase())}` + small(`${p.acres} acres of this type in the study area · MassDEP Wetlands (2005)`);
    if (f.layer.id === "open-space-fill") return `<b>${esc(p.site_name || "Open space")}</b>` + (p.typelong ? `<br>${esc(p.typelong)}` : "") +
      small([p.os_own_jur && `Jurisdiction: ${esc(p.os_own_jur)}`, p.acres != null && `${p.acres} acres in the study area`].filter(Boolean).join(" · "));
    if (f.layer.id === "hexes") {
      const per = (k) => { const a = p["p0_" + k], b = p["p1_" + k], d = p["chg_" + k]; return d == null ? "" :
        `<br>${yrs(k)}: ${a.toFixed(1)}% → ${b.toFixed(1)}% canopy (${d >= 0 ? "+" : ""}${d.toFixed(1)} points)`; };
      const periods = Object.keys(NS.hex).filter((k) => k.startsWith("canopy_")).map((k) => k.replace("canopy_", ""));
      return state.on.heat ? `<b>${HEAT_WHAT} ${p.heat != null ? p.heat.toFixed(1) + " °F" : "not measured"}</b><br>${HEAT_AT}, July 2019 (Heat Watch)` + small(`Hex ${esc(p.hex_id)}`)
        : `<b>Tree canopy</b>${periods.map(per).join("")}` + small(`Hex ${esc(p.hex_id)} · City of Boston Canopy Change Assessment`);
    }
    if (f.layer.id === "stores") return `<b>${esc(p.name)}</b><br>${esc(p.type)}${wet && p["c" + s] ? red("Under water " + SLR_LABEL[s]) : ""}`;
    // stations: status in the chosen scenario, trips lost, and the node weight with its three parts
    const st = wet ? p["status_" + s] : "open", share = wet ? Math.round(p["share_" + s] * 100) : 0;
    const status = st === "flooded" ? red(`Flooded ${SLR_LABEL[s]}: ${share}% of the station area under water`)
      : st === "cut off" ? `<br><span style="color:${C.cutoff}">Cut off ${SLR_LABEL[s]}: dry, but no track path to the main network</span>`
      : `<br>Open ${SLR_LABEL[s]}` + (share > 0 ? ` (water reaches ${share}% of the station area)` : "");
    const lost = wet ? `<br>Modelled weekday trips lost: ${fmt(p["trips_lost_" + s] || 0)}` +
      (p["marg_" + s] > 0 ? `<br>Reopening this station alone would save ${fmt(p["marg_" + s])} of them network-wide` : "") : "";
    const co = W.node_weights.transit_stations.coefficients, part = (k, lab) => p["rank_" + k] != null ? `${co[k]} × ${lab} rank ${p["rank_" + k].toFixed(2)}` : `${lab}: no data`;
    const node = p.weight != null ? small(`Node weight ${p.weight.toFixed(2)} (draft) = ${part("ridership", "ridership")} + ${part("betweenness", "betweenness")} + ${part("no_car_share", "no-car")}` +
      ` (ranks among ${D.stations.features.length} network stations; a missing part is left out and the rest rescaled)` +
      `<br>${p.starts != null ? fmt(p.starts) + " weekday trip starts (" + esc(p.starts_source) + ")" : "no ridership data"}` +
      (p.no_car_share != null ? ` · ${Math.round(p.no_car_share * 100)}% of households have no car (within ${W.node_weights.transit_stations.catchment_walk_m} m by street)` : "")) : "";
    return `<b>${esc(p.name)}</b> · ${esc(p.lines)} Line` + status + lost + node;
  }

  // ------------------------------------------------------------------ wiring
  let loaded = 0;
  function ready() {
    if (++loaded < 3) return;
    renderControls(); wire(); apply();
    // credits stay one click away behind the small "i" button instead of a strip across the map
    document.querySelectorAll(".maplibregl-ctrl-attrib").forEach((e) => { e.classList.remove("maplibregl-compact-show"); e.removeAttribute("open"); });
  }
  planner.on("load", () => { build(planner, THEME.planner); ready(); });
  atlas.on("load", () => { build(atlas, THEME.atlas); ready(); });
  ink.on("load", () => {
    const src = (id, data) => ink.addSource(id, { type: "geojson", data });
    src("land", D.land); src("aoi", D.aoi); src("streets", D.streets);
    ink.addLayer({ id: "land", type: "fill", source: "land", paint: { "fill-color": "#fdfcfa" } });
    ink.addLayer({ id: "coast", type: "line", source: "land", paint: { "line-color": "#bdb8ac", "line-width": 0.8 } });
    ink.addLayer({ id: "streets", type: "line", source: "streets", filter: ["==", ["get", "eb"], 1], paint: { "line-color": "#d8d4ca", "line-width": zoomW(1, 0.2, 1) } });
    ink.addLayer({ id: "aoi", type: "line", source: "aoi", paint: { "line-color": "#8c877b", "line-width": 0.9, "line-dasharray": [1, 2.5] } });
    ink.addLayer({ id: "hoods", type: "symbol", source: "aoi", layout: { "text-field": ["upcase", ["get", "name"]], "text-font": ["Open Sans Semibold"], "text-size": 10, "text-letter-spacing": 0.14 },
      paint: { "text-color": "#6f6b62", "text-halo-color": "#fdfcfa", "text-halo-width": 1.6 } });
    press = OP.create(ink, $("#ink-canvas"), D.ink);
    ink.on("move", drawInk); ink.on("resize", drawInk);
    wireTips(ink, pickInk);
    ready();
  });

  function wire() {
    const seg = (id, key) => $(id).addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; state[key] = b.dataset.v; apply(); });
    seg("#seg-view", "view");
    // two on/off toggles; turning one on turns the other off, both off = no x-ray
    $("#seg-lens").addEventListener("change", (e) => { state.lens = e.target.checked ? e.target.dataset.lens : "off"; apply(); });
    $("#panel-body").addEventListener("change", (e) => {
      const t = e.target, k = t.dataset.k;
      if (t.type === "checkbox" && k) { state.on[k] = t.checked; if (k === "f21" || k === "f36") followFloods(); apply(); }
    });
    $("#panel-body").addEventListener("click", (e) => {
      const b = e.target.closest("#seg-sc button"); if (!b) return;
      state.sc = b.dataset.sc; followSwitch(); apply();
    });
    // one choice per group (parcel colour, tract colour); clicking the chosen one again clears it
    $("#panel-body").addEventListener("click", (e) => {
      const t = e.target, g = GROUP_KEYS[t.dataset && t.dataset.group]; if (t.type !== "radio" || !g) return;
      const was = state.on[t.value];
      g.forEach((k) => { state.on[k] = false; }); state.on[t.value] = !was; apply();
    });
    const root = document.documentElement.style, stage = $("#stage");
    const move = (x, y) => { root.setProperty("--lx", x + "px"); root.setProperty("--ly", y + "px"); };
    stage.addEventListener("pointermove", (e) => move(e.clientX, e.clientY));
    stage.addEventListener("pointerleave", () => move(-500, -500));
    document.addEventListener("keydown", (e) => { if (e.key === "l" || e.key === "L") { state.lens = state.lens === "off" ? "other" : "off"; apply(); } });
    if (q.get("lx")) move(Number(q.get("lx")), Number(q.get("ly")));      // lets a link pin the lens

    // the controls card folds into its corner by hand from the header, and on its own as soon as someone
    // pans or zooms the map; it stays folded until reopened. The legend always stays open.
    const panel = $("#panel"), head = panel.querySelector(".card-head");
    const fold = (shut) => { panel.classList.toggle("collapsed", shut); head.setAttribute("aria-expanded", String(!shut)); };
    head.addEventListener("click", () => fold(!panel.classList.contains("collapsed")));
    [planner, atlas, ink].forEach((m) => m.on("movestart", (e) => { if (e.originalEvent) fold(true); }));     // user moves only, not the camera sync
  }
}
