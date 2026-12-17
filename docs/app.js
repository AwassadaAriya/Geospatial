/* Three-view map of the Boston waterfront (page title lives only in index.html).
   Planner view   = Esri Light Gray Canvas, for decisions.
   Atlas view     = no tiles, the same layers drawn in a print language.
   Ink view       = Overprint: the same layers again, as halftone dots on a grid (docs/overprint.js).
   One list of layer toggles drives all three views.
   Data comes from docs/data/*.js (built by map/export_web.py) as window.EB.<name>.
   Our authored assumptions come from docs/data/weights.json: each layer's class (natural, urban, contested),
   its source and rationale, and the thresholds the page shows. The page waits for that file before it starts. */
fetch(window.asset ? window.asset("data/weights.json") : "data/weights.json", { cache: "no-cache" })      // ?v= from index.html
  .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
  .then(main)
  .catch((err) => {
    console.error(err);
    document.body.insertAdjacentHTML("beforeend", `<div class="load-error">Could not load data/weights.json (${String(err.message).replace(/</g, "&lt;")}).</div>`);
  });

function main(W) {
  const D = window.EB, S = D.stats;
  // display names only (the data keeps its spelling): "Engine CO. 9, 2" -> "Engine 9"; a trailing ", N" or "*" goes; ALL-CAPS words get
  // title case. map/sites.py clean_name() is the same rule.
  const cleanName = (n) => n == null ? n : String(n).trim().replace(/\*+$/, "").trim().replace(/,\s*\d+$/, "")
    .replace(/\b(Engine|Ladder|Rescue|Tower)\s+CO\.?\s+/gi, "$1 ").split(/\s+/).map((w) => w.length > 3 && w === w.toUpperCase() && /[A-Z]/.test(w) ? w[0] + w.slice(1).toLowerCase() : w).join(" ");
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
    // one family per class: natural = blues and teals, urban = one charcoal for nodes, contested = one orange, alerts = one red-magenta
    sig: ["#17695c", "#7fb7a4", "#e8e6e1", "#8e8b85", "#34322f"],        // 0 nature leads (teal) to 1 city leads (charcoal)
    node: "#2a2a2a", alert: "#c2185b", lineGrey: "#aaaaaa",            // urban nodes; flooded, cut off or no dry route; MBTA lines other than Blue
    grocer: "#8d4b2f", convenience: "#c9a48c",
    critical: "#c2185b", blueLine: "#003da5", power: "#b7791f",
    cutoff: "#c2185b",                       // dry but disconnected: a hollow ring in the alert colour
    fallback: "#2a2a2a", load: "#2a2a2a",    // flooded facility -> nearest dry one; extra load on the dry one (urban: charcoal)
    expo: ["#cde2fb", "#86b6ef", "#3987e5", "#1c5cab", "#0d366b"],
    wetland: "#178a86", openSpace: "#5e9f4f",                                // natural: living ground
    canopy: ["#3e5871", "#9aaebf", "#eef0ea", "#9fcd96", "#2b7a3d"],     // canopy change: loss (slate) to gain (green)
    heat: ["#e3efec", "#acd2cb", "#68a5a4", "#2f6f80", "#173d57"],       // heat index: light = cooler, dark = hotter (kept in the cool family)
    site: { green: "#2a7350", tint: "rgba(42,115,80,.16)", grey: "#e2e1dd", orange: "#ff6a00", ink: "#1b1b1b" },     // What we'd build: the Grid palette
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
  const VIEWS = ["planner", "atlas", "ink", "grid"], EXPS = ["A", "B", "C"], LENSES = ["off", "other", "sat"];
  const SCEN = ["0", "21", "36"];
  const state = { view: VIEWS.includes(q.get("view")) ? q.get("view") : "planner", lens: LENSES.includes(q.get("lens")) ? q.get("lens") : "off", on: {},
    sc: SCEN.includes(q.get("sc")) ? q.get("sc") : null,         // flood scenario: today, +21 in, +36 in
    exp: EXPS.includes(q.get("exp")) ? q.get("exp") : "C",         // Grid view experiment: A pixel field, B plots, C strips (the default)
    step: null,                                                   // guided story step 1-5, or null while exploring freely
    prot: q.get("prot") ? q.get("prot").split("|").filter(Boolean) : [] };      // protect tool: "s:<station id>" / "f:<facility>", joined by |
  // ?step=N restores a story step; a bare address starts the story; any other link (view, on, sc) is free exploration
  const askedStep = Number(q.get("step"));
  const N_STEPS = 7;                     // length of STEPS below
  const START_STEP = askedStep >= 1 && askedStep <= N_STEPS ? askedStep : (location.search.replace("?", "") === "" ? 1 : null);
  // ------------------------------------------------------------------ protect tool (docs/network_tool.js): choose what to protect, see what it costs and saves
  const TOOL = window.NetworkTool.create(D.network, W);
  const toolOn = () => state.sc !== "0" && (state.on.blueline || state.on.assets) && (state.view === "planner" || state.view === "atlas")
    && (!state.step || STEPS[state.step - 1].key === "choose");          // What breaks is read-only; Choose is where the reader protects
  let R = null, toolNote = "";               // live result for the current scenario and protections
  function recompute() {
    state.prot = [...new Set(state.prot)].filter((k) => TOOL.protectable(state.sc, k)).slice(0, TOOL.budget);      // only what floods in this scenario
    R = state.sc === "0" ? null : TOOL.compute(state.sc, toolOn() ? state.prot : []);      // outside the tool: the network as it breaks
    if (state.prot.length < TOOL.budget) toolNote = "";
  }
  const protName = (k) => { const id = k.slice(2);
    const f = k[0] === "s" ? D.stations.features.find((x) => x.properties.id === id) : D.assets.features.find((x) => x.properties.net === id);
    return cleanName(f ? f.properties.name : id); };
  function writeURL() {                  // keep the address bar in step so any state can be shared or reloaded
    const prot = state.prot.length ? "&prot=" + state.prot.map(encodeURIComponent).join("|") : "";
    if (state.step) { history.replaceState(null, "", "?step=" + state.step + prot + location.hash); return; }
    const p = new URLSearchParams(location.search);
    p.delete("prot");
    p.delete("step");
    p.set("view", state.view);
    p.set("on", Object.keys(state.on).filter((k) => state.on[k]).join(","));
    p.set("sc", state.sc);
    if (state.lens === "off") p.delete("lens"); else p.set("lens", state.lens);
    if (state.view === "grid") p.set("exp", state.exp); else p.delete("exp");
    history.replaceState(null, "", "?" + p.toString().replace(/%2C/g, ",") + prot + location.hash);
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

  // ------------------------------------------------------------------ guided story: four steps, each sets view, layers, scenario and camera
  // Titles and sentence templates are ours; every number in them comes from the data (stats.js meta.story, network.js summary).
  const SITES = D.sites, SITE_F = SITES.sites.features;            // map/sites.py: where our interventions go
  const siteBounds = (() => { const b = [180, 90, -180, -90];
    SITE_F.forEach((f) => JSON.stringify(f.geometry.coordinates).replace(/-?\d+\.\d+,-?\d+\.\d+/g, (m) => { const [x, y] = m.split(",").map(Number);
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); return m; }));
    return [[b[0], b[1]], [b[2], b[3]]]; })();
  const CAMS = { all: BOUNDS, core: [[-71.075, 42.345], [-70.985, 42.395]], sites: siteBounds };      // whole study area; East Boston with downtown; the five sites
  const PAD = () => (wide() ? { top: 30, bottom: 30, left: 290, right: 370 } : 20);
  const STORY = (S.meta && S.meta.story) || {};
  const pct = (x) => Math.round(x * 100) + "%";
  const STEPS = [
    { key: "ground", title: "The ground today", sc: "0", on: ["sig"], cam: "all",
      text: () => { const b = Object.values(STORY.targets || {}).find((r) => r && r.zone === "nature");
        return `Nature should lead within ${W.significance_field.nature_band_m} m of the shore. Today only ${pct(b.share)} of that ground is unpaved, wetland or open space, against our draft target of ${pct(b.target)}.`; } },
    { key: "water", title: "The water returns", sc: "36", on: ["sig", "f36"], cam: "all",
      text: () => `By the 2070s, high tide reaches ${fmt(STORY.flooded_parcels_36)} parcels. Only ${pct(STORY.flooded_city_led_share_36)} of the flooded area lies where the city leads.` },
    { key: "hoods", title: "Neighbourhood by neighbourhood", sc: "36", on: ["f36"], view: "grid", exp: "C",       // Grid > Strips, its key open
      text: () => grid.headline("C", "36") },
    { key: "breaks", title: "What breaks", sc: "36", on: ["f36", "blueline", "assets"], cam: "core",
      text: () => { const x = D.network.summary["36"];
        return `${x.best_reopen} floods, and ${x.cut_off_on_best_line} dry ${x.best_reopen_line} Line stations are cut off. Reopening ${x.best_reopen} alone would win back ${fmt(x.best_reopen_trips)} of the trips lost.`; } },
    { key: "change", title: "What can change sides", sc: "36", on: ["f36", "unpave"], cam: "all", focus: true,
      text: () => `${fmt(STORY.public_paved_in_flood_36)} public paved parcels touch the +36 in flood, and ${Math.round(STORY.public_paved_flooded_ha_36)} ha of that land would be under water.` },
    { key: "choose", title: "Choose", sc: "36", on: ["f36", "blueline", "assets"], cam: "core",
      text: () => `Click a flooded station or facility to protect it. Protection cedes the flooded public paved land within ${TOOL.radius} m of it to nature. You have ${TOOL.budget}.` },
    { key: "build", title: "What we'd build", sc: "36", on: ["f36"], cam: "sites", focus: true,
      text: () => { const ha = SITE_F.reduce((a, f) => a + f.properties.ha, 0), n = (k) => SITE_F.filter((f) => f.properties.intervention === k).length;
        return `The ${SITE_F.length} largest clusters of flooded public paved land outside the airport cover ${Math.round(ha)} ha of whole parcels. ` +
          `How close each one sits to the shore and to a high-weight station or facility decides what goes where.`; },
      closing: () => { const wet = SITE_F.filter((f) => f.properties.node_status !== "open"), kind = wet.every((f) => f.properties.node_kind === "station") ? "station" : "station or facility";
        return wet.length ? `At ${wet.length} of the ${SITE_F.length} sites the nearest high-weight ${kind} still floods at +${SITES.meta.scenario} in.` : ""; } },
  ];
  window.CedingGround = { steps: STEPS.map((s) => s.key) };        // map/print_export.mjs exports each step by key
  // What breaks names only its top items (rules and counts in weights.json story_display); the rest are named on hover
  const SD = W.story_display;
  function storyLabels(n) {
    const st = n && STEPS[n - 1]; if (!st || (st.key !== "breaks" && st.key !== "choose")) return [];
    const s = st.sc, x = D.network.summary[s], out = [], by = (k) => (a, b) => (b.properties[k] || 0) - (a.properties[k] || 0);
    const put = (f, text) => out.push({ type: "Feature", geometry: f.geometry, properties: { text: cleanName(text) } });
    const sts = D.stations.features;
    sts.filter((f) => f.properties.name === x.best_reopen).slice(0, 1).forEach((f) => put(f, f.properties.name));
    sts.filter((f) => f.properties["status_" + s] === "cut off").sort(by("trips_lost_" + s)).slice(0, SD.cut_off_stations).forEach((f) => put(f, f.properties.name));
    D.assets.features.filter((f) => f.properties["flooded_" + s] && f.properties.asset_type === SD.facility_type && f.properties["nodry_" + s] > 0)
      .sort(by("nodry_" + s)).slice(0, SD.flooded_facilities).forEach((f) => put(f, f.properties.name));
    D.network.halos.features.filter((f) => f.properties.scenario === s && f.properties.load_increase >= SD.halo_min_load)
      .sort(by("load_increase")).slice(0, SD.halos_labelled).forEach((f) => put(f, `${cleanName(f.properties.to)}, +${Math.round(f.properties.load_increase * 100)}% load`));
    return out;
  }
  let lastStep = START_STEP || 1;
  function goStep(n, animate) {
    const st = STEPS[n - 1];
    state.step = lastStep = n; state.view = st.view || "planner"; state.lens = "off"; state.sc = st.sc;
    if (st.exp) state.exp = st.exp;          // the Grid's colour chips are always shown; its annotated example stays as the visitor left it
    LIVE.concat(TRACT_KEYS).forEach((k) => { state.on[k] = st.on.includes(k); });
    siteSel = null;
    apply();
    if (st.cam && maps[state.view].getPitch()) maps[state.view].jumpTo({ pitch: 0, bearing: 0 });        // a site close-up leaves the map tilted
    if (st.cam) maps[state.view].fitBounds(CAMS[st.cam], { padding: st.key === "build" ? Object.assign({}, PAD(), { bottom: wide() ? 130 : 20 }) : PAD(),
      duration: animate ? 1400 : 0, bearing: 0 });
  }
  const stepKey = () => state.step && STEPS[state.step - 1].key;
  const leaveStory = () => { state.step = null; };       // any hand change to layers, view or x-ray: free exploration from here
  const focusMode = () => !!(state.step && STEPS[state.step - 1].focus);
  function renderStory() {
    const n = state.step, st = n && STEPS[n - 1];
    $("#step-title").textContent = st ? st.title : "Your own view";
    $("#step-title").classList.toggle("long", (st ? st.title : "").length > 22);   // long titles step down a size so they hold two lines
    $("#step-text").textContent = st ? st.text() : ""; $("#step-text").hidden = !st;
    const closing = st && st.closing ? st.closing() : "";
    $("#step-closing").hidden = !closing; $("#step-closing").textContent = closing;
    $("#explore").hidden = !(n && n === STEPS.length);
    $("#step-dots").innerHTML = STEPS.map((s, i) => `<li><button type="button" data-step="${i + 1}" class="${n === i + 1 ? "on" : ""}" title="${esc(s.title)}" aria-label="Step ${i + 1}: ${esc(s.title)}"${n === i + 1 ? ' aria-current="step"' : ""}>${i + 1}</button></li>`).join("");
    $("#step-back").disabled = !!n && n <= 1;
    $("#step-next").disabled = !!n && n >= STEPS.length;
    const to = n ? Math.min(n + 1, STEPS.length) : lastStep;           // outside the story, Next returns to the last step seen
    $("#next-kicker").hidden = !!n;   // inside the story the pill shows only the next title; outside it says where it leads
    $("#next-title").textContent = STEPS[to - 1].title;
  }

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
      line: ["match", ["get", "line"], "blue", C.lines.blue, C.lineGrey] },          // only the Blue Line keeps its colour; the rest are grey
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
    add({ id: "build-ground", type: "fill", source: "parcels", paint: { "fill-color": "#e2e1dd", "fill-opacity": 0.85 } });     // What we'd build: other ground, light grey
    if (!T.isAtlas) add({ id: "parcels-line", type: "line", source: "parcels", paint: { "line-color": "#fff", "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.15, 16, 0.8] } });
    // flood drawn over the Who leads field, so the water reads on top of the parcels it reaches
    ["36", "21"].forEach((k) => add({ id: "flood-over" + k, type: "fill", source: "flood" + k, paint: { "fill-color": C["flood" + k], "fill-opacity": 0.55 } }));
    ["21", "36"].forEach((s) => {
      if (!T.isAtlas) return;
      add({ id: "tide" + s, type: "line", source: "flood" + s, paint: { "line-color": T.etch, "line-width": 1.1, "line-dasharray": [3, 2] } });
    });
    add({ id: "open-space-fill", type: "fill", source: "open_space", paint: { "fill-color": C.openSpace, "fill-opacity": T.isAtlas ? 0.35 : 0.45 } });
    add({ id: "open-space-line", type: "line", source: "open_space", paint: { "line-color": C.openSpace, "line-width": 1 } });
    add({ id: "wetlands-fill", type: "fill", source: "wetlands", paint: { "fill-color": C.wetland, "fill-opacity": T.isAtlas ? 0.4 : 0.5 } });
    add({ id: "wetlands-line", type: "line", source: "wetlands", paint: { "line-color": C.wetland, "line-width": 1, "line-dasharray": [2, 1] } });
    add({ id: "unpave-fill", type: "fill", source: "parcels", paint: { "fill-color": C.contested, "fill-opacity": 0.75 } });       // What can change sides: filled, everything else faded
    add({ id: "unpave", type: "line", source: "parcels", filter: ["==", ["get", "unpave_candidate"], 1], paint: { "line-color": C.contested, "line-width": 1.8, "line-dasharray": [2, 1.5] } });
    // protect tool: contested ground ceded to nature to protect a station or facility (filtered to the claimed parcels)
    src("claims", N.claim_parcels);
    add({ id: "claims-fill", type: "fill", source: "claims", filter: false, paint: { "fill-color": C.contested, "fill-opacity": 0.8 } });
    add({ id: "claims-line", type: "line", source: "claims", filter: false, paint: { "line-color": "#b34700", "line-width": 1.2 } });
    // What we'd build (map/sites.py): other ground light grey; Living Edge = green hatch, Unpave and Absorb = green dots,
    // Productive Waterfront = orange outline and a dashed walkway from the node it serves
    src("sites", SITES.sites); src("walkways", SITES.walkways); src("site-points", sitePoints());
    pattern(m, "site-hatch", (g, n) => { g.strokeStyle = C.site.green; g.lineWidth = 2.4; g.beginPath();
      for (let k = -n; k < 2 * n; k += 9) { g.moveTo(k, n); g.lineTo(k + n, 0); } g.stroke(); }, 18);
    pattern(m, "site-dots", (g, n) => { g.fillStyle = C.site.green; [[n / 4, n / 4], [3 * n / 4, 3 * n / 4]].forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 2.6, 0, 2 * Math.PI); g.fill(); }); }, 16);
    const isK = (k) => ["==", ["get", "intervention"], k];
    add({ id: "sites-tint", type: "fill", source: "sites", filter: ["!", isK("productive_waterfront")], paint: { "fill-color": C.site.tint } });
    add({ id: "sites-hatch", type: "fill", source: "sites", filter: isK("living_edge"), paint: { "fill-pattern": "site-hatch" } });
    add({ id: "sites-dots", type: "fill", source: "sites", filter: isK("unpave_absorb"), paint: { "fill-pattern": "site-dots" } });
    add({ id: "sites-pw", type: "fill", source: "sites", filter: isK("productive_waterfront"), paint: { "fill-color": C.site.orange, "fill-opacity": 0.12 } });
    add({ id: "sites-line", type: "line", source: "sites", paint: { "line-color": ["case", isK("productive_waterfront"), C.site.orange, C.site.green],
      "line-width": ["case", isK("productive_waterfront"), 2.2, 1.2] } });
    add({ id: "walkways", type: "line", source: "walkways", layout: { "line-cap": "round" }, paint: { "line-color": C.site.orange, "line-width": 2.6, "line-dasharray": [1.6, 1.4] } });
    add({ id: "site-sel", type: "line", source: "sites", filter: ["==", ["get", "rank"], -1], paint: { "line-color": C.site.ink, "line-width": 2.4 } });
    add({ id: "aoi", type: "line", source: "aoi", paint: T.isAtlas ? { "line-color": "#111", "line-width": 1, "line-dasharray": [0.6, 2.4] } : { "line-color": "#333", "line-width": 1.4, "line-dasharray": [4, 3] } });
    // transit: track between network stations; a link is unusable when either end is flooded or cut off
    const lw = T.isAtlas ? zoomW(1, 2.2, 7) : zoomW(1, 1.6, 5);
    add({ id: "links", type: "line", source: "links", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": T.line, "line-width": lw } });
    add({ id: "links-dead", type: "line", source: "links", paint: { "line-color": T.line, "line-width": lw, "line-opacity": 0.45, "line-dasharray": [1.2, 1.2] } });
    // facilities: load halo on dry fallbacks, a line from each flooded facility to its nearest dry one
    add({ id: "halos", type: "circle", source: "halos", paint: { "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": C.load, "circle-stroke-width": 1.2, "circle-stroke-opacity": 0.75,     // outline only
      "circle-radius": ["+", 7, ["*", 26, ["sqrt", ["max", 0, ["get", "load_increase"]]]]] } });       // area grows with the % load increase
    add({ id: "fallbacks", type: "line", source: "fallbacks", layout: { "line-cap": "round" }, paint: { "line-color": C.fallback, "line-width": 1, "line-opacity": 0.8, "line-dasharray": [3, 2] } });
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
      paint: Object.assign({}, halo, { "text-color": C.load }) });
    add({ id: "nodry-label", type: "symbol", source: "assets", layout: Object.assign({ "text-anchor": "top", "text-offset": [0, 1] }, label(10.5)), paint: Object.assign({}, halo, { "text-color": C.alert }) });
    add({ id: "stations-label", type: "symbol", source: "stations", layout: Object.assign({ "text-field": caps(["get", "name"]), "text-offset": [0, 1.2], "text-anchor": "top", "text-padding": 4, "text-letter-spacing": T.isAtlas ? 0.12 : 0 }, label(T.isAtlas ? 10.5 : 11.5)), paint: halo });
    add({ id: "power-label", type: "symbol", source: "power_subs", layout: Object.assign({ "text-field": caps(["get", "name"]), "text-offset": [0, 1.3], "text-anchor": "top", "text-padding": 4 }, label(10.5)), paint: Object.assign({}, halo, { "text-color": "#6b4410" }) });
    add({ id: "stores-label", type: "symbol", source: "stores", filter: ["==", ["get", "size"], 3], layout: Object.assign({ "text-field": ["get", "name"], "text-offset": [0, 1.2], "text-anchor": "top" }, label(10.5)), paint: halo });
    // guided story: the basemap's own labels are hidden; neighbourhood names orient, and only the step's top items are named.
    // Symbol collision is on (no layer allows overlap), so labels never sit on each other; the story labels are placed first.
    src("hood-points", hoodPoints());           // one point per neighbourhood (polygon labels repeat once per tile)
    add({ id: "hoods", type: "symbol", source: "hood-points", layout: { "text-field": ["upcase", ["get", "name"]], "text-font": ["Open Sans Semibold"], "text-size": 10, "text-letter-spacing": 0.12, "text-max-width": 7, "text-padding": 6 },
      paint: { "text-color": "#8a8883", "text-halo-color": "rgba(255,255,255,.85)", "text-halo-width": 1.4 } });
    src("story-labels", { type: "FeatureCollection", features: [] });
    add({ id: "story-label", type: "symbol", source: "story-labels", layout: Object.assign({ "text-field": ["get", "text"],
      "text-variable-anchor": ["left", "right", "top", "bottom", "top-left", "bottom-left", "top-right", "bottom-right"], "text-radial-offset": 1.2,
      "text-justify": "auto", "text-padding": 6, "text-max-width": 12 }, label(12.5)), paint: { "text-color": C.node, "text-halo-color": "#fff", "text-halo-width": 2 } });
    add({ id: "site-badge", type: "circle", source: "site-points", paint: { "circle-radius": 10, "circle-color": "#fff", "circle-stroke-color": C.site.ink, "circle-stroke-width": 1.4 } });
    add({ id: "site-num", type: "symbol", source: "site-points", layout: Object.assign({ "text-field": ["to-string", ["get", "rank"]], "text-allow-overlap": true, "text-ignore-placement": true }, label(11.5)),
      paint: { "text-color": C.site.ink } });
    wireTips(m, pickFeature(m));
  }
  const sitePoints = () => ({ type: "FeatureCollection", features: SITE_F.map((f) => ({ type: "Feature", properties: { rank: f.properties.rank },
    geometry: { type: "Point", coordinates: [f.properties.lng, f.properties.lat] } })) });
  // label point for each neighbourhood: area centroid of its largest outer ring
  function hoodPoints() {
    const ring = (r) => { let a = 0, x = 0, y = 0;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const c = r[j][0] * r[i][1] - r[i][0] * r[j][1]; a += c; x += (r[j][0] + r[i][0]) * c; y += (r[j][1] + r[i][1]) * c; }
      return { a: Math.abs(a / 2), c: [x / (3 * a), y / (3 * a)] }; };
    return { type: "FeatureCollection", features: D.aoi.features.map((f) => {
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      const best = polys.map((p) => ring(p[0])).sort((a, b) => b.a - a.a)[0];
      return { type: "Feature", properties: { name: f.properties.name }, geometry: { type: "Point", coordinates: best.c } }; }) };
  }
  function nodryIcon(g, n) {                // no dry route: a dark diamond with a white cross
    g.translate(n / 2, n / 2); g.rotate(Math.PI / 4);
    g.fillStyle = C.alert; g.strokeStyle = "#fff"; g.lineWidth = 2;
    g.fillRect(-n * 0.32, -n * 0.32, n * 0.64, n * 0.64); g.strokeRect(-n * 0.32, -n * 0.32, n * 0.64, n * 0.64);
    g.rotate(-Math.PI / 4); g.strokeStyle = "#fff"; g.lineWidth = 2.4; g.beginPath();
    g.moveTo(-n * 0.13, -n * 0.13); g.lineTo(n * 0.13, n * 0.13); g.moveTo(n * 0.13, -n * 0.13); g.lineTo(-n * 0.13, n * 0.13); g.stroke();
  }
  const nodryURL = (() => { const c = document.createElement("canvas"); c.width = c.height = 26; nodryIcon(c.getContext("2d"), 26); return c.toDataURL(); })();

  // ------------------------------------------------------------------ protect tool: the network sources redrawn from the live result
  let liveKey = null, LIVE_DATA = null;
  function liveData() {
    const s = slr(), key = s + "|" + state.prot.join("|");
    if (key === liveKey) return LIVE_DATA;
    liveKey = key;
    const N = D.network, copy = (fc, fn) => ({ type: "FeatureCollection", features: fc.features.map((f) => ({ type: "Feature", geometry: f.geometry, properties: fn(Object.assign({}, f.properties)) })) });
    if (!R) { LIVE_DATA = { stations: D.stations, links: N.links, assets: D.assets, halos: N.halos }; return LIVE_DATA; }
    const st = R.status, down = (id) => st[id] === "flooded" || st[id] === "cut off";
    LIVE_DATA = {
      stations: copy(D.stations, (p) => { p.live = st[p.id] || p["status_" + s]; p.trips_live = R.tripsByStation[p.id]; return p; }),
      links: copy(N.links, (p) => { p.dead_live = down(p.a) || down(p.b) ? 1 : 0; return p; }),
      assets: copy(D.assets, (p) => { if (state.prot.includes("f:" + p.net) && p["flooded_" + s]) { p.prot = 1; p["nodry_" + s] = 0; } return p; }),
      halos: copy(N.halos, (p) => { const back = p.scenario === s ? R.movedBack[p.group + "|" + p.to] || 0 : 0;
        if (back) { p.households_moved -= back; p.load_increase = p.households_before ? p.households_moved / p.households_before : 0; } return p; }),
    };
    return LIVE_DATA;
  }

  // ------------------------------------------------------------------ apply state
  function paint(m, T) {
    const s = slr(), wet = s !== "0", on = state.on, focus = focusMode(), n = state.step, sk = stepKey();
    const vis = (id, show) => m.getLayer(id) && m.setLayoutProperty(id, "visibility", show ? "visible" : "none");
    // story hierarchy: FOCUS in full colour with labels; CONTEXT light and unlabelled; BASE greyed, lightened, its labels hidden
    const floodOp = sk === "breaks" || sk === "choose" ? 0.22 : sk === "build" ? 0.35 : focus ? 0.16 : T.isAtlas ? 0.25 : 0.45;           // What breaks: the flood is light context under the network
    ["21", "36"].forEach((k) => { vis("flood" + k, on["f" + k]); vis("tide" + k, T.isAtlas && on["f" + k]);
      m.setPaintProperty("flood" + k, "fill-opacity", floodOp); });
    if (m.getLayer("base")) {
      m.setPaintProperty("base", "raster-saturation", n ? -1 : 0);
      m.setPaintProperty("base", "raster-brightness-min", n ? 0.22 : 0);
      m.setPaintProperty("base", "raster-contrast", n ? -0.25 : 0);
      m.setPaintProperty("base", "raster-opacity", focus ? 0.5 : 1);
    }
    vis("ref", !n);                                  // Esri reference labels (places, POI) only while exploring
    vis("hoods", !!n && sk !== "breaks" && sk !== "choose");          // What breaks and Choose name their own top items instead
    const build = sk === "build" && !T.isAtlas;
    ["build-ground", "sites-tint", "sites-hatch", "sites-dots", "sites-pw", "sites-line", "walkways", "site-sel", "site-badge", "site-num"].forEach((id) => vis(id, build));
    m.setFilter("site-sel", ["==", ["get", "rank"], siteSel || -1]);
    m.setPaintProperty("aoi", "line-color", n ? "#9c9a95" : T.isAtlas ? "#111" : "#333");
    m.setPaintProperty("aoi", "line-width", n ? 1 : T.isAtlas ? 1 : 1.4);
    if (m.getSource("story-labels") && m.__storyStep !== n) { m.__storyStep = n; m.getSource("story-labels").setData({ type: "FeatureCollection", features: storyLabels(n) }); }
    vis("story-label", !!n);
    const pub = ["==", ["get", "unpave_candidate"], 1], pubWet = ["all", pub, [">", ["coalesce", ["get", "ff" + s], 0], 0]];
    m.setFilter("unpave", focus && wet ? pubWet : pub); m.setFilter("unpave-fill", pubWet);
    vis("unpave-fill", focus && wet && on.unpave);
    m.setPaintProperty("unpave-fill", "fill-opacity", 0.85);

    const fill = (on.expo && wet) ? "expo" : on.imperv ? "imperv" : on.owner ? "owner" : on.sig ? "sig" : null;
    vis("parcels", !!fill); vis("parcels-line", !!fill);
    ["21", "36"].forEach((k) => { vis("flood-over" + k, (on["f" + k] && fill === "sig" && !focus) || (sk === "build" && k === "36" && !T.isAtlas)); m.setPaintProperty("flood-over" + k, "fill-opacity", sk === "water" ? 0.7 : sk === "build" ? 0.45 : 0.55); });
    if (fill === "expo") { m.setPaintProperty("parcels", "fill-color", stepColor("ff" + s, [0.25, 0.5, 0.75, 0.95], C.expo)); m.setPaintProperty("parcels", "fill-opacity", ["case", [">", ["get", "ff" + s], 0.02], 0.9, 0]); }
    if (fill === "imperv") { m.setPaintProperty("parcels", "fill-color", stepColor("impervious_frac", [0.5, 0.7, 0.85, 0.95], C.imperv)); m.setPaintProperty("parcels", "fill-opacity", 0.88); }
    if (fill === "owner") { m.setPaintProperty("parcels", "fill-color", ["match", ["get", "owner_type"], "public", C.owner.public, "exempt", C.owner.exempt, C.owner.private]); m.setPaintProperty("parcels", "fill-opacity", 0.85); }
    if (fill === "sig") { m.setPaintProperty("parcels", "fill-color", ["interpolate", ["linear"], ["coalesce", ["get", "sig"], 0.5], ...C.sig.flatMap((c, i) => [i / (C.sig.length - 1), c])]); m.setPaintProperty("parcels", "fill-opacity", sk === "water" ? SD.context_opacity : 0.9); }      // The water returns: Who leads is context under the flood
    if (T.isAtlas) m.setPaintProperty("parcels-base", "fill-opacity", focus ? 0.35 : 1);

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
    ["links", "links-dead", "stations"].forEach((id) => vis(id, on.blueline)); vis("stations-label", on.blueline && !n);
    ["assets", "halos", "fallbacks", "nodry"].forEach((id) => vis(id, on.assets));
    ["fallbacks-label", "halos-label", "nodry-label"].forEach((id) => vis(id, on.assets && !n));      // in the story: named on hover only, bar the step's top items
    // network results for the chosen scenario (map/network.py); today nothing is flooded or cut off
    // the protect tool redraws stations, track, facilities and halos from the live result (docs/network_tool.js)
    const L = liveData();
    if (m.__liveKey !== liveKey) { m.__liveKey = liveKey; ["stations", "links", "assets", "halos"].forEach((k) => m.getSource(k).setData(L[k])); }
    const dead = wet ? ["==", ["get", "dead_live"], 1] : false;
    m.setFilter("links", ["!", dead]); m.setFilter("links-dead", dead);
    const status = wet ? ["coalesce", ["get", "live"], "open"] : "open";
    const openInk = T.isAtlas ? "#111" : C.node;
    m.setPaintProperty("stations", "circle-color", ["match", status, "flooded", C.alert, "cut off", T.hole, openInk]);
    m.setPaintProperty("stations", "circle-stroke-color", ["match", status, "cut off", C.cutoff, "protected", C.contested, T.hole]);
    m.setPaintProperty("stations", "circle-stroke-width", ["match", status, "cut off", 2.6, "protected", 3, 1.3]);
    const protFac = state.prot.filter((k) => k[0] === "f").map((k) => k.slice(2));
    const thisTide = ["all", ["==", ["get", "scenario"], s], ["!", ["in", ["get", "fid"], ["literal", protFac]]]];       // a protected facility needs no fallback
    const bigLoad = ["all", ["==", ["get", "scenario"], s], [">=", ["get", "load_increase"], SD.halo_min_load]];
    m.setFilter("fallbacks", thisTide); m.setFilter("fallbacks-label", thisTide);
    m.setFilter("halos", bigLoad); m.setFilter("halos-label", bigLoad);
    const nd = wet ? [">", ["coalesce", ["get", "nodry_" + s], 0], 0] : false;
    m.setFilter("nodry", nd); m.setFilter("nodry-label", nd);
    if (wet) m.setLayoutProperty("nodry-label", "text-field", ["concat", ["number-format", ["get", "nodry_" + s], { locale: "en-US" }], " households,\nno dry route"]);
    const isProt = ["==", ["coalesce", ["get", "prot"], 0], 1];
    m.setPaintProperty("assets", "circle-color", wet ? ["case", isProt, C.node, ["==", ["get", "flooded_" + s], 1], C.alert, C.node] : C.node);
    m.setPaintProperty("assets", "circle-stroke-color", wet ? ["case", isProt, C.contested, "#fff"] : "#fff");
    m.setPaintProperty("assets", "circle-stroke-width", wet ? ["case", isProt, 3, 1.5] : 1.5);
    const claimed = ["in", ["get", "pid"], ["literal", R && toolOn() ? R.parcels : []]];
    ["claims-fill", "claims-line"].forEach((id) => { m.setFilter(id, claimed); vis(id, !!(R && toolOn() && R.parcels.length)); });
    ["power-subs", "power-label"].forEach((id) => vis(id, on.power));

    vis("stores", on.stores); vis("stores-label", on.stores);
    const closed = wet ? ["==", ["get", "c" + s], 1] : false;
    m.setPaintProperty("stores", "circle-color", ["case", closed, T.hole, ["case", ["==", ["get", "grocer"], 1], C.grocer, C.convenience]]);
    m.setPaintProperty("stores", "circle-stroke-color", ["case", closed, C.critical, "#fff"]);

  }

  function apply() {
    recompute();
    paint(planner, THEME.planner); paint(atlas, THEME.atlas);
    // which map is on top, and what the lens shows
    const isGrid = state.view === "grid";
    const lensSrc = state.lens === "off" || isGrid ? null : state.lens === "sat" ? "sat" : (state.view === "planner" ? "atlas" : "planner");
    if (controlsFor !== state.view) renderControls();
    $("#wrap-grid").classList.toggle("active", isGrid);
    document.body.classList.toggle("grid-mode", isGrid);        // Grid: no legend card or layer list, only the story and a way back
    document.body.classList.toggle("in-story", !!state.step);     // the story panel already says the Grid's headline
    if (isGrid) grid.show(state.exp, state.sc);
    Object.keys(maps).forEach((n) => { const w = $("#wrap-" + n); w.classList.toggle("active", n === state.view);
      w.classList.toggle("lens", n === lensSrc); });
    $("#stage").classList.toggle("lens-on", !!lensSrc);
    $("#lens-other").textContent = state.view === "planner" ? "Etching" : "Basemap";
    if (!isGrid) { const cam = { center: maps[state.view].getCenter(), zoom: maps[state.view].getZoom() };
      Object.entries(maps).forEach(([n, o]) => { if (n !== state.view) o.jumpTo(cam); }); }
    const mark = (id, key) => document.querySelectorAll(id + " button").forEach((b) => b.classList.toggle("on", b.dataset.v === state[key]));
    mark("#seg-view", "view");
    document.querySelectorAll("#seg-lens input").forEach((i) => { i.checked = state.lens === i.dataset.lens; });
    document.querySelectorAll("#controls input[data-k]").forEach((i) => { i.checked = state.on[i.dataset.k]; });
    document.querySelectorAll("#seg-sc button").forEach((b) => b.classList.toggle("on", b.dataset.sc === state.sc));
    drawInk();
    document.querySelectorAll("#panel input[type=radio][data-group]").forEach((i) => { i.checked = !!state.on[i.value]; });
    renderStory();
    renderLegend();
    renderSites();
    massing();
    if (stepKey() !== "build" && planner.getPitch() && !planner.isMoving()) planner.easeTo({ pitch: 0, bearing: 0, duration: 500 });
    writeURL();
  }

  // ------------------------------------------------------------------ panel: layer toggles
  let controlsFor = null;
  function drawInk() { if (press && state.view === "ink") press.draw(OP.INKS.filter(inkOn), slr()); }
  function renderControls() {
    controlsFor = state.view;            // the same list in all three views
    const item = (k) => {
      const L = W.layers[k], ui = LAYER_UI[k] || { label: k.replace(/_/g, " ") }, why = esc(L.rationale);
      if (!LIVE.includes(k)) return "";                         // layers without data stay out of the list
      if (ui.kind === "fill") return `<label class="chk" title="${why}"><input type="radio" name="pf" value="${k}" data-group="pf"> ${esc(ui.label)}</label>`;
      if (ui.kind === "hex") return `<label class="chk" title="${why}"><input type="radio" name="hx" value="${k}" data-group="hx"> ${esc(ui.label)}</label>`;
      return `<label class="chk" title="${why}"><input type="checkbox" data-k="${k}"> ${esc(ui.label)}</label>`;
    };
    $("#controls").innerHTML = CLASSES.map(([c, name]) => {
      const keys = Object.keys(W.layers).filter((k) => W.layers[k].class === c);
      return keys.length ? `<div class="grp"><div class="cls-head" title="${esc(W.classes[c])}"><span class="cls-dot ${c}"></span>${name}</div>${keys.map(item).join("")}</div>` : "";
    }).join("");
    $("#controls-data").innerHTML = TRACT_KEYS.map((k) =>
      `<label class="chk" title="${esc(W.weight_inputs[k].rationale)}"><input type="radio" name="tf" value="${k}" data-group="tf"> ${INPUT_UI[k]}</label>`).join("");
    if (TRACT_KEYS.some((k) => state.on[k])) $("#acc-data").open = true;      // a shared link that shows one opens the section
  }

  // ------------------------------------------------------------------ panel: legend follows the toggles
  // summary of the network results for the chosen scenario (map/export_web.py computes every number)
  function renderSummary() {
    $("#summary").hidden = !(state.on.blueline || state.on.assets) || state.view === "ink" || state.view === "grid";      // only with the network on
    const s = slr(), x = D.network.summary[s], at = s === "0" ? "Today" : `At ${SLR_LABEL[s].replace("at ", "")}`;
    if (R && toolOn()) { $("#summary").innerHTML = `<div class="sum-head">${at}</div>` + scoreboard(); return; }
    $("#summary").innerHTML = `<div class="sum-head">${at}</div>` + (s === "0" && !x.flooded ? `<div class="muted small">No station or facility floods.</div>` :
      `<div class="sum-row"><b>${fmt(x.flooded)}</b> stations flooded · <b>${fmt(x.cut_off)}</b> cut off</div>` +
      `<div class="sum-row"><b>${fmt(x.trips_lost)}</b> modelled weekday trips lost (${Math.round(x.trip_share_lost * 100)}%)</div>` +
      `<div class="sum-row"><b>${fmt(x.households_no_fire_route)}</b> households with no dry route to a fire station</div>` +
      (stepKey() === "breaks" ? "" : x.best_reopen ? `<div class="sum-row">Reopening <b>${esc(x.best_reopen)}</b> alone would win back ${fmt(x.best_reopen_trips)} trips, more than any other station</div>` : `<div class="sum-row muted">No station floods, so none to reopen.</div>`));
  }
  // the protect tool's scoreboard: every number from docs/network_tool.js (the network.py model and data)
  let detailsOpen = false;
  const GROUP_TO = { fire: "a fire station", school_shelter: "a school or shelter", hospital: "a hospital", police: "a police station" };
  function scoreboard() {
    const used = R.protected.length, B = TOOL.budget, groups = Object.keys(R.nodryBase).filter((g) => R.nodryBase[g] > 0);
    // the Choose step says how in its own text; elsewhere (free exploration) the hint stays here
    const hint = toolNote || (stepKey() === "choose" ? "" : `Click a flooded station or facility to protect it. You have ${B}.`);
    const nodry = groups.map((g, i) => `<b>${fmt(R.nodry[g])}</b> ${i ? "" : "households with no dry route "}to ${GROUP_TO[g] || g}`).join(" · ");
    return (hint ? `<div class="tool-hint small">${esc(hint)}</div>` : "") +
      `<div class="score"><div><b>${used} / ${B}</b><span>protections used</span></div><div><b>${fmt(R.tripsSaved)}</b><span>modelled trips saved</span></div>` +
      `<div><b>${fmt(R.reconnected)}</b><span>households reconnected</span></div><div class="ceded"><b>${R.haCeded.toFixed(1)} ha</b><span>ceded to nature</span></div></div>` +
      `<details class="score-more"${detailsOpen ? " open" : ""}><summary>Details</summary>` +
      `<div class="sum-row"><b>${fmt(R.flooded)}</b> stations flooded · <b>${fmt(R.cutOff)}</b> cut off</div>` +
      `<div class="sum-row"><b>${fmt(R.tripsLost)}</b> modelled weekday trips lost (${Math.round(R.tripsLost / R.allTrips * 100)}%)</div>` +
      (nodry ? `<div class="sum-row">${nodry}</div>` : "") +
      (used ? `<ul class="prot-list">${R.protected.map((k) => `<li>${esc(protName(k))} cedes ${R.byKey[k].parcels} public paved parcel${R.byKey[k].parcels === 1 ? "" : "s"}, ${R.byKey[k].ha.toFixed(1)} ha</li>`).join("")}</ul>` : "") +
      `</details><button type="button" class="reset" id="tool-reset"${used ? "" : " disabled"}>Reset</button>`;
  }
  // ------------------------------------------------------------------ What we'd build: five site cards; a card flies to its site
  let siteSel = null;
  const IMG = SITES.meta.images;
  function renderSites() {
    const on = stepKey() === "build" && state.view === "planner";
    $("#site-cards").hidden = !on; $("#site-detail").hidden = !on || !siteSel;
    if (!on) return;
    $("#site-cards").innerHTML = SITE_F.map((f) => { const p = f.properties;
      return `<button type="button" class="site-card ${p.intervention}${siteSel === p.rank ? " on" : ""}" data-rank="${p.rank}" title="${esc(p.name)}"><span class="num">${p.rank}</span>` +
        `<span class="nm">${esc(p.name)}</span><span class="iv">${esc(p.intervention_name)} · ${p.ha.toFixed(1)} ha</span></button>`; }).join("");
    const f = siteSel && SITE_F.find((x) => x.properties.rank === siteSel); if (!f) return;
    const p = f.properties, imgs = IMG[p.intervention] || [], cap = "Team render";
    // Street View stands on the nearest surface street (map/sites.py) and faces the site; the map link centres on the site itself
    const sv = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.sv_lat},${p.sv_lng}&heading=${p.sv_heading}`;
    const gm = `https://www.google.com/maps/@?api=1&map_action=map&center=${p.lat},${p.lng}&zoom=18&basemap=satellite`;
    $("#site-detail").innerHTML = `<div class="sd-kicker">Site ${p.rank} · ${esc(p.intervention_name)}</div><h3>${esc(p.name)}</h3>` +
      (imgs.length ? `<figure class="sd-renders">` + imgs.map((src, i) => `<button type="button" class="sd-img${i ? " thumb" : ""}" data-src="${esc(asset(src))}" data-cap="${esc(cap)}" aria-label="Open larger: ${esc(cap)}${i ? " (2)" : ""}">` +
        `<img src="${esc(asset(src))}" alt="${esc(cap)}${i ? " (2)" : ""}" onerror="this.parentNode.remove()"></button>`).join("") + `<figcaption>${esc(cap)}</figcaption></figure>` : "") +
      `<div class="sd-row">${p.parcels} public paved parcel${p.parcels === 1 ? "" : "s"}, <b>${p.ha.toFixed(1)} ha</b> in all</div>` +
      `<div class="sd-row">${esc(p.node_line)}</div>` +
      `<div class="sd-row sd-short">${esc(p.shortfall)}</div>` +
      `<div class="sd-links"><a class="sd-sv" href="${sv}" target="_blank" rel="noopener">Open in Street View ↗</a>` +
      `<a class="sd-gm" href="${gm}" target="_blank" rel="noopener">View on Google Maps ↗</a></div>`;
  }
  // a render opens larger in a simple lightbox (a native dialog: Esc or a click closes it)
  function openRender(src, cap) {
    const d = $("#lightbox"); if (!d || !d.showModal) { window.open(src, "_blank", "noopener"); return; }
    d.querySelector("img").src = src; d.querySelector("img").alt = cap; d.querySelector("figcaption").textContent = cap;
    d.showModal();
  }
  // a card frames its whole site plus view_context_m (bbox from map/sites.py), clear of the site panel (left), the story panel (right) and the card row
  const SITE_PAD = () => (wide() ? { top: 40, bottom: 150, left: 300, right: 385 } : { top: 20, bottom: 150, left: 20, right: 20 });
  function goSite(rank) {
    const f = SITE_F.find((x) => x.properties.rank === rank); if (!f) return;
    siteSel = rank; apply();
    const b = f.properties.bbox.split(",").map(Number), cam = planner.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding: SITE_PAD(), bearing: -15 });
    // cameraForBounds frames a flat map; tilting to 55° brings the near edge closer, so step back a little
    if (cam) planner.flyTo({ center: cam.center, zoom: cam.zoom - 0.35, pitch: 55, bearing: -15, duration: 1600 });
  }
  // 3D massing for a selected site: OpenFreeMap building footprints (OpenStreetMap) within MASS_R of the site, as a white model.
  // A small hidden map loads the z14 building tiles (full detail) around the site whatever the visible zoom; the buildings near the
  // site are copied into a GeoJSON source on the planner and extruded. Created only when first needed; if the tiles fail, nothing is drawn or logged.
  const OFM = "https://tiles.openfreemap.org/planet", MASS_R = 400, OFM_ATTR = "OpenFreeMap, © OpenStreetMap contributors";
  let massMap = null, massSite = null, massKey = "";
  const geoBox = (g) => { const b = [180, 90, -180, -90];
    JSON.stringify(g.coordinates).replace(/-?\d+\.\d+,-?\d+\.\d+/g, (m) => { const [x, y] = m.split(",").map(Number);
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); return m; }); return b; };
  function massing() {
    const m = planner, want = stepKey() === "build" && state.view === "planner" && !!siteSel;
    if (!m.getLayer("site-sel")) return;                // our layers are not built yet; apply() runs again once they are
    if (want && !m.getSource("mass")) {
      const before = m.getLayer("site-badge") ? "site-badge" : undefined;
      m.addSource("mass", { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: OFM_ATTR });
      m.addLayer({ id: "mass-edge", type: "line", source: "mass", paint: { "line-color": "#9d9b96", "line-width": 0.8 } }, before);
      m.addLayer({ id: "mass", type: "fill-extrusion", source: "mass", paint: { "fill-extrusion-color": "#f7f6f3", "fill-extrusion-opacity": 0.94,
        "fill-extrusion-height": ["get", "h"], "fill-extrusion-base": ["get", "b"], "fill-extrusion-vertical-gradient": true } }, before);
      m.setLight({ anchor: "viewport", color: "#ffffff", intensity: 0.5, position: [1.3, 200, 35] });       // soft side light so faces read like a white model
    }
    ["mass", "mass-edge"].forEach((id) => m.getLayer(id) && m.setLayoutProperty(id, "visibility", want ? "visible" : "none"));
    if (!want || massSite === siteSel) return;
    massSite = siteSel; massKey = "";
    if (m.getSource("mass")) m.getSource("mass").setData({ type: "FeatureCollection", features: [] });
    const f = SITE_F.find((x) => x.properties.rank === siteSel), sb = geoBox(f.geometry), c = [(sb[0] + sb[2]) / 2, (sb[1] + sb[3]) / 2];
    if (massMap) { massMap.jumpTo({ center: c, zoom: 14.2 }); return; }
    try {
      const div = document.createElement("div");
      div.style.cssText = "position:absolute;left:-10000px;top:0;width:900px;height:900px;visibility:hidden;pointer-events:none";
      div.setAttribute("aria-hidden", "true"); document.body.appendChild(div);
      massMap = new maplibregl.Map({ container: div, interactive: false, attributionControl: false, center: c, zoom: 14.2,
        style: { version: 8, sources: { ofm: { type: "vector", url: OFM } }, layers: [{ id: "b", type: "fill", source: "ofm", "source-layer": "building", paint: { "fill-opacity": 0 } }] } });
      massMap.on("error", () => {});                    // building tiles are optional: skip quietly
      massMap.on("idle", collectMass);
    } catch (err) { massMap = null; }
  }
  function collectMass() {
    const m = planner; if (!siteSel || !massMap || !m.getSource("mass")) return;
    const f = SITE_F.find((x) => x.properties.rank === siteSel); if (!f) return;
    const sb = geoBox(f.geometry), kx = 111320 * Math.cos((sb[1] + sb[3]) / 2 * Math.PI / 180), ky = 110540;
    let feats = [];
    try { feats = massMap.querySourceFeatures("ofm", { sourceLayer: "building" }); } catch (err) { return; }
    const out = [], seen = new Set();
    feats.forEach((b) => { if (!b.geometry || !/Polygon/.test(b.geometry.type)) return;
      const bb = geoBox(b.geometry), cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
      const dx = Math.max(sb[0] - cx, 0, cx - sb[2]) * kx, dy = Math.max(sb[1] - cy, 0, cy - sb[3]) * ky;
      if (Math.hypot(dx, dy) > MASS_R) return;
      const key = JSON.stringify(b.geometry.coordinates).slice(0, 80); if (seen.has(key)) return; seen.add(key);
      const P = b.properties || {}, h = Number(P.render_height) || 6;
      out.push({ type: "Feature", geometry: b.geometry, properties: { h, b: Math.min(Number(P.render_min_height) || 0, h) } }); });
    const k = siteSel + ":" + out.length;
    if (k !== massKey) { massKey = k; m.getSource("mass").setData({ type: "FeatureCollection", features: out }); }
  }
  // the "Who leads" rule in words, built from weights.json so it always matches what map/significance.py did
  function sigRule(F) {
    const list = (xs) => xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];
    const A = F.city_anchors, who = [];
    if (A.critical_facilities) who.push("critical facilities");
    if (A.transit_stations) who.push(`transit stations with a node weight of at least ${F.transit_min_node_weight}`);
    if (A.substations) who.push("substations");
    return `Nature leads within ${F.nature_band_m} m of the shore. ` +
      (who.length ? (F.scale_buffer_by_weight ? `The city leads around ${list(who)}, out to ${F.city_buffer_m} m times each one's node weight. ` : `The city leads within ${F.city_buffer_m} m of ${list(who)}. `) : "No city anchors are switched on. ") +
      `In between the two blend, and where both claim the same ground the field is set to ${F.overlap_value}. ` +
      `Each parcel shows its average, sampled every ${F.sample_grid_m} m.`;
  }
  // legend: one line per visible entry; anything longer sits behind a small (i) that opens on click
  let infoN = 0;
  const info = (text) => { const id = "more-" + (++infoN);
    return `<button type="button" class="info" aria-expanded="false" aria-controls="${id}" aria-label="More about this">i</button><div class="more" id="${id}" hidden>${esc(text)}</div>`; };
  const cap = (t) => t ? t[0].toUpperCase() + t.slice(1) : t;
  const line = (sw, label, more) => `<div class="lg-row">${sw}<span class="lbl">${label}</span>${more ? info(more) : ""}</div>`;
  const box = (color) => `<span class="sw" style="background:${color};border-color:${color}"></span>`;
  const grad = (colors) => `<span class="grad" style="background:linear-gradient(90deg,${colors.join(",")})"></span>`;
  const dot = (fill, stroke, w, px) => `<span class="sw dot" style="background:${fill};border:${w}px solid ${stroke};width:${px}px;height:${px}px"></span>`;
  const dash = (color) => `<span class="sw line dash" style="border-color:${color}"></span>`;
  const toolLegend = () => !R || !R.protected.length ? [] : [line(dot(C.node, C.contested, 2.5, 12), "Protected: stays open"),
    line(box(C.contested), "Ceded to nature to protect this", `Public paved parcels in the +${slr()} in flood within ${TOOL.radius} m of each protected station or facility: the Living Edge / Unpave and Absorb trade. Each parcel counts once.`)];
  function renderLegend() {
    renderSummary();
    infoN = 0;
    const rows = [];
    if (state.view === "grid") {           // Grid view: its own palette (docs/grid.js), one line per colour
      const GP = grid.palette, e = state.exp;
      if (e !== "B") rows.push(line(grad(GP.sig), "Nature leads → city leads", "Area-weighted Who leads value (map/significance.py)."));
      if (e === "B") rows.push(line(dot(GP.natural, GP.natural, 0, 10), "Mostly natural ground"), line(dot(GP.urban, GP.urban, 0, 10), "Mostly urban"),
        line(dot(GP.contested, GP.contested, 0, 10), "Mostly public paved", `Each dot is ${W.grid_view.plot_unit_ha} ha of parcel land, laid out from the shore at top-left. The % is the share that is natural or under water.`));
      if (slr() !== "0") rows.push(line(box(GP.water), `Under water at +${slr()} in`, `At least ${Math.round(W.grid_view.flooded_min_share * 100)}% of the land inside the flood.`));
      if (e === "A") rows.push(line(`<span class="sw" style="background:#1b1b1b;border-radius:1px;width:9px;height:9px;margin:0 2px"></span>`, "Station, hollow if cut off"));
      if (e === "C") rows.push(line(`<span class="sw" style="background:${GP.contested};width:2px;height:10px;border:0;margin:0 6px"></span>`, "Public paved parcel"));
      $("#legend").innerHTML = rows.join(""); $("#legend-panel").style.display = ""; return;
    }
    if (state.view === "ink") {
      OP.INKS.filter(inkOn).forEach((i) => rows.push(line(`<span class="ink-sw" style="background:${i.color}"></span>`, esc(i.label))));
      $("#legend").innerHTML = rows.length ? rows.join("") + `<div class="lg-row muted small">Bigger dot = more of it</div>` : `<div class="muted small">Tick a layer to print it.</div>`;
      $("#legend-panel").style.display = ""; return;
    }
    const on = state.on, s = slr(), wet = s !== "0", A = state.view === "atlas", T = THEME[state.view], focus = focusMode();
    const F = W.significance_field, pm = Math.round(W.contested_rule.paved_min_share * 100);
    const owners = W.contested_rule.owner_types.map((t) => ({ exempt: "tax exempt" }[t] || t)).join(" or ");
    const ring = `<span class="sw dot" style="background:transparent;border:1.3px solid ${C.load};width:14px;height:14px"></span>`;
    const weightNote = "Bigger symbols carry more node weight, a draft score. Stations score on weekday ridership, position in the network and nearby households without a car. " +
      "Facilities score on households served and the extra distance if they close. Formulas are in data/weights.json.";
    const wetNote = "A filled symbol is under water. A ring is a dry station cut off from the rest of the network. A diamond marks households with no dry route to a fire station.";
    if (state.step) {                   // the story: the focus item, then at most two context items (greyed)
      const ctx = (html) => html.replace('class="lg-row"', 'class="lg-row ctx"');
      const tide = line(box(C.flood36), `High tide, +${s} in (${{ 21: "2050s", 36: "2070s" }[s]})`);
      const n = stepKey();
      if (n === "ground") rows.push(line(grad(C.sig), "Nature leads → city leads", sigRule(F) + " All weights are drafts, set in data/weights.json."));
      if (n === "water") rows.push(tide, ctx(line(grad(C.sig), "Nature leads → city leads")));
      if (n === "breaks") rows.push(
        line(dot(C.node, "#fff", 1, 11), "Station or critical facility", weightNote),
        line(dot(C.alert, "#fff", 1, 11), "Flooded, cut off or no dry route", wetNote),
        line(ring, `Extra load of ${Math.round(SD.halo_min_load * 100)}% or more`, "A dry facility that takes on households from a flooded one. The ring grows with the extra load, and the dashed line shows the route to it."),
        ctx(line(`<span class="sw line" style="border-image:linear-gradient(90deg,${C.lines.blue} 0 50%,${C.lineGrey} 50% 100%) 1"></span>`, "Blue Line, other lines grey")),
        ctx(line(box(C.flood36), `High tide, +${s} in`)));
      if (n === "choose") rows.push(
        line(dot(C.node, "#fff", 1, 11), "Station or critical facility", weightNote),
        line(dot(C.alert, "#fff", 1, 11), "Flooded or cut off", wetNote),
        ctx(line(box(C.flood36), `High tide, +${s} in`)), ...toolLegend());
      if (n === "build") {
        const IN = SITES.meta.names, WHAT = SITES.meta.what;
        rows.push(line(`<span class="sw site-hatch"></span>`, IN.living_edge, WHAT.living_edge),
          line(`<span class="sw site-dots"></span>`, IN.unpave_absorb, WHAT.unpave_absorb),
          line(`<span class="sw site-pw"></span>`, IN.productive_waterfront, WHAT.productive_waterfront + " The dashed line is the walkway to the nearest high-weight station or facility."),
          ctx(line(box(C.flood36), `High tide, +${s} in`)), ctx(line(box("#e2e1dd"), "Other ground")));
      }
      if (n === "change") rows.push(line(box(C.contested), `Public paved, in +${s} in flood`, `${cap(owners)} parcels at least ${pm}% paved that touch the flood.`), ctx(tide));
      $("#legend").innerHTML = rows.join("");
      $("#legend-panel").style.display = ""; return;
    }
    if (on.f21) rows.push(line(box(C.flood21), "High tide, +21 in (2050s)"));
    if (on.f36) rows.push(line(box(C.flood36), "High tide, +36 in (2070s)"));
    if (on.expo && wet) rows.push(line(grad(C.expo), "Share of parcel flooded"));
    else if (on.imperv) rows.push(line(grad(C.imperv), "Paved share of parcel", "NLCD 2021 impervious surface, light under 50% to dark over 95%."));
    else if (on.owner) rows.push(line(grad([C.owner.public, C.owner.exempt, C.owner.private]), "Public · tax exempt · private"));
    else if (on.sig) rows.push(line(grad(C.sig), "Nature leads → city leads", sigRule(F) + " All weights are drafts, set in data/weights.json."));
    if (on.wetlands) rows.push(line(box(C.wetland), "Wetland", "MassDEP Wetlands (2005), any type."));
    if (on.open_space) rows.push(line(box(C.openSpace), "Open space"));
    if (on.tree_canopy) rows.push(line(grad(C.canopy), `Canopy loss → gain, ${yrs(CANOPY)}`, "Slate hexes lost 2 or more percentage points of canopy cover, green hexes gained 2 or more."));
    else if (on.heat) rows.push(line(grad(C.heat), `${HEAT_WHAT}, cooler → hotter`, `Mean at ${HEAT_AT} over each 25 ha hex, from the July 2019 Heat Watch, from under 96.5 °F to over 98 °F.`));
    if (on.blueline) {
      const stripe = A ? "#111 0 100%" : `${C.lines.blue} 0 50%,${C.lineGrey} 50% 100%`;
      const open = A ? "#111" : C.node;
      rows.push(line(`<span class="sw line" style="border-image:linear-gradient(90deg,${stripe}) 1"></span>`, A ? "Subway and Silver Line" : "Blue Line, other lines grey"));
      rows.push(line(dot(open, T.hole, 1, 11), "Station, larger = more weight", weightNote));
      if (wet) {
        rows.push(line(dot(C.alert, T.hole, 1, 11), "Station flooded"));
        rows.push(line(dot(T.hole, C.cutoff, 2.6, 11), "Station dry, cut off"));
        rows.push(line(dash(A ? "#111" : C.lines.blue), "Track out of use"));
      }
    }
    if (on.power) rows.push(line(dot(T.hole, C.power, 2.5, 11), "Electrical substation"));
    if (on.assets) {
      rows.push(line(dot(C.node, "#fff", 1, 10), "Critical facility"));
      if (wet) {
        rows.push(line(dot(C.alert, "#fff", 1, 10), "Facility flooded"));
        rows.push(line(dash(C.fallback), "Route to nearest dry one", "Its label gives the extra distance by street, the median over the households the flooded facility served."));
        rows.push(line(ring, `Extra load on fallback, ${Math.round(SD.halo_min_load * 100)}% or more`, "The ring grows with the increase in households served."));
        rows.push(line(`<img src="${nodryURL}" width="13" height="13" alt="" style="margin:0 2px">`, "Households with no dry route"));
      }
    }
    if (toolOn()) rows.push(...toolLegend());
    if (on.stores) rows.push(line(dot(C.grocer, "#fff", 1, 10), "Food store", "Dark dots are grocers, larger for supermarkets. Light dots are convenience stores." + (wet ? " A red ring means the store is under water." : "")));
    if (on.unpave) rows.push(focus && wet ? line(box(C.contested), `Public paved, in +${s} in flood`, `${cap(owners)} parcels at least ${pm}% paved that touch the flood.`)
      : line(dash(C.contested), "Public paved land", `${cap(owners)} parcels at least ${pm}% paved.`));
    if (on.vuln) rows.push(line(grad(C.people), "Social vulnerability", `Mean of ${(S.meta && S.meta.svi_indicators) || ""} vulnerability percentile ranks (Climate Ready Boston), 0 to 100.`));
    if (on.transit) rows.push(line(grad(C.people), "Commute by transit", "Share of workers, under 30% to over 60% (ACS)."));
    else if (on.noveh) rows.push(line(grad(C.people), "Households with no car", "Under 20% to over 50% (ACS)."));
    $("#legend").innerHTML = rows.join("");
    $("#legend-panel").style.display = rows.length || !$("#summary").hidden ? "" : "none";
  }

  // ------------------------------------------------------------------ tooltips: stores, stations, substations, assets (Basemap, Etching) and inks (Overprint)
  // pick(e) returns { lngLat, html } for what is under the pointer, or null
  function wireTips(m, pick) {
    const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
    m.__pop = pop;                       // the protect tool closes it on a click, so it never shows the numbers from before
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
    return hit ? { lngLat: hit.lngLat, html: hit.rows.slice(0, 3).map(({ ink, v }) =>           // at most three lines
      `<div class="lg-row"><span class="ink-sw" style="background:${ink.color}"></span><span>${esc(ink.tip(v))}</span></div>`).join("") } : null;
  };
  // data strings go into popup HTML, so escape them
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ASSET_LABEL = { school: "School", fire_station: "Fire station", police: "Police station", hospital: "Hospital", community_centre: "Community centre" };
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  // tooltips: at most three lines, name, status, one number
  const tipHTML = (name, status, number) => [`<b>${name}</b>`, status, number].filter(Boolean).join("<br>");
  const warn = (txt, color) => `<span style="color:${color || C.alert}">${txt}</span>`;
  const tideShort = (s) => ({ 21: "+21 in", 36: "+36 in" }[s]);
  function tip(f) {
    const p = f.properties, s = slr(), wet = s !== "0", id = f.layer.id;
    if (id === "power-subs") return tipHTML(`${esc(p.name)} substation`,
      wet && p["share_" + s] >= W.flood_status.under_water_min_share ? warn(`Under water at ${tideShort(s)}`) : "Dry",
      p.serves_parcels != null ? `Nearest for ${fmt(p.serves_parcels)} study parcels (assumed)` : "");
    if (id === "fallbacks") return tipHTML(`${esc(cleanName(p.facility))} → ${esc(cleanName(p.fallback))}`, `Nearest dry fallback at ${tideShort(s)}`, `+${fmt(p.added_m_median)} m by street`);
    if (id === "halos") return tipHTML(esc(cleanName(p.to)), `Takes on households from ${esc(String(p.absorbs_from).split("; ").map(cleanName).join(", "))}`, `+${Math.round(p.load_increase * 100)}% load`);
    const kind = esc(ASSET_LABEL[p.asset_type] || p.asset_type);
    if (id === "assets" || id === "nodry") {
      const flooded = wet && p["flooded_" + s], load = s !== "0" && D.network.halos.features.find((h) => h.properties.scenario === s && h.properties.to === p.name);
      if (flooded && p.prot) return tipHTML(p.name ? esc(cleanName(p.name)) : kind, warn(`${kind}, protected at ${tideShort(s)}`, C.contested), "Its households keep their route");
      return tipHTML(p.name ? esc(cleanName(p.name)) : kind, flooded ? warn(`${kind}, floods at ${tideShort(s)}`) : kind,
        flooded ? (p["nodry_" + s] > 0 ? warn(`${fmt(p["nodry_" + s])} households with no dry route`) : p["added_m_" + s] != null ? `+${fmt(p["added_m_" + s])} m to ${esc(cleanName(p["fallback_" + s]))}` : "")
          : load ? warn(`+${Math.round(load.properties.load_increase * 100)}% load from ${esc(String(load.properties.absorbs_from).split("; ").map(cleanName).join(", "))}`, C.load) : "");
    }
    if (id === "wetlands-fill") return tipHTML("Wetland", esc(String(p.wetland_type).toLowerCase()), `${p.acres} acres of this type here`);
    if (id === "open-space-fill") return tipHTML(esc(p.site_name || "Open space"), esc(p.typelong || ""), p.acres != null ? `${p.acres} acres` : "");
    if (id === "hexes") {
      if (state.on.heat) return tipHTML(`${HEAT_WHAT} ${p.heat != null ? p.heat.toFixed(1) + " °F" : "not measured"}`, `${HEAT_AT}, July 2019`, "");
      const d = p["chg_" + CANOPY];
      return tipHTML("Tree canopy", d == null ? "No data" : `${yrs(CANOPY)}: ${d >= 0 ? "+" : ""}${d.toFixed(1)} points`, d == null ? "" : `Now ${p["p1_" + CANOPY].toFixed(1)}% of the hex`);
    }
    if (id === "stores") return tipHTML(esc(p.name), esc(p.type), wet && p["c" + s] ? warn(`Under water at ${tideShort(s)}`) : "");
    // stations: name, status in the chosen scenario, one number (trips lost, or the node weight today)
    const st = wet ? p.live || p["status_" + s] : "open";
    const status = st === "protected" ? warn(`Protected at ${tideShort(s)}`, C.contested) : st === "flooded" ? warn(`Flooded at ${tideShort(s)}`) : st === "cut off" ? warn(`Cut off at ${tideShort(s)}, still dry`, C.cutoff) : wet ? `Open at ${tideShort(s)}` : "Open today";
    return tipHTML(`${esc(p.name)} · ${esc(p.lines)} Line`, status,
      wet ? `${fmt((p.trips_live != null ? p.trips_live : p["trips_lost_" + s]) || 0)} modelled weekday trips lost` : p.weight != null ? `Node weight ${p.weight.toFixed(2)} (draft)` : "");
  }

  // ------------------------------------------------------------------ wiring
  // Grid view (docs/grid.js): its own switches for experiment and scenario
  const grid = window.GridView.create($("#wrap-grid"), D.grid, W, { onPick: (k, v) => {
    leaveStory();
    if (k === "exp") state.exp = v; else { state.sc = v; followSwitch(); }
    apply();
  } });
  let loaded = 0;
  function ready() {
    if (++loaded < 3) return;
    renderControls(); wire();
    if (START_STEP) goStep(START_STEP, false); else { $("#drawer").open = true; apply(); }       // a free-exploration link opens the drawer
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
    const seg = (id, key) => $(id).addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; leaveStory(); state[key] = b.dataset.v; apply(); });
    seg("#seg-view", "view");
    $("#back-map").addEventListener("click", () => { leaveStory(); state.view = "planner"; apply(); });
    // entering the Grid from another view opens Strips at +36 in (capture phase: before the switch above applies)
    $("#seg-view").addEventListener("click", (e) => { const b = e.target.closest("button");
      if (b && b.dataset.v === "grid" && state.view !== "grid") { state.exp = "C"; state.sc = "36"; followSwitch(); } }, true);
    // two on/off toggles; turning one on turns the other off, both off = no x-ray
    $("#seg-lens").addEventListener("change", (e) => { leaveStory(); state.lens = e.target.checked ? e.target.dataset.lens : "off"; apply(); });
    $("#panel-body").addEventListener("change", (e) => {
      const t = e.target, k = t.dataset.k;
      if (t.type === "checkbox" && k) { leaveStory(); state.on[k] = t.checked; if (k === "f21" || k === "f36") followFloods(); apply(); }
    });
    $("#seg-sc").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      leaveStory(); state.sc = b.dataset.sc; followSwitch(); apply();
    });
    // one choice per group (parcel colour, tract colour); clicking the chosen one again clears it
    $("#panel-body").addEventListener("click", (e) => {
      const t = e.target, g = GROUP_KEYS[t.dataset && t.dataset.group]; if (t.type !== "radio" || !g) return;
      const was = state.on[t.value];
      leaveStory(); g.forEach((k) => { state.on[k] = false; }); state.on[t.value] = !was; apply();
    });
    // protect tool: click a flooded station or facility to protect it (or to free it again)
    [planner, atlas].forEach((m) => m.on("click", (e) => {
      if (!toolOn() || !maps[state.view] || maps[state.view] !== m) return;
      const hits = m.queryRenderedFeatures(e.point, { layers: ["stations", "nodry", "assets"].filter((id) => m.getLayoutProperty(id, "visibility") !== "none") });
      const key = hits.map((f) => (f.layer.id === "stations" ? "s:" + f.properties.id : "f:" + f.properties.net)).find((k) => TOOL.protectable(state.sc, k));
      if (!key) return;
      toolNote = "";
      if (state.prot.includes(key)) state.prot = state.prot.filter((k) => k !== key);
      else if (state.prot.length >= TOOL.budget) toolNote = `All ${TOOL.budget} used. Click a protected one to free it.`;
      else state.prot = state.prot.concat(key);
      m.__pop.remove();
      apply();
    }));
    $("#legend-panel").addEventListener("click", (e) => { if (!e.target.closest("#tool-reset")) return; state.prot = []; toolNote = ""; apply(); });
    $("#legend-panel").addEventListener("toggle", (e) => { if (e.target.classList && e.target.classList.contains("score-more")) detailsOpen = e.target.open; }, true);
    $("#site-cards").addEventListener("click", (e) => { const b = e.target.closest(".site-card"); if (b) goSite(Number(b.dataset.rank)); });
    $("#site-detail").addEventListener("click", (e) => { const b = e.target.closest(".sd-img"); if (b) openRender(b.dataset.src, b.dataset.cap); });
    $("#lightbox").addEventListener("click", () => $("#lightbox").close());
    // the last step: leave the story with everything at hand
    $("#explore").addEventListener("click", () => { leaveStory(); state.view = "planner"; $("#drawer").open = true; $("#panel").classList.remove("collapsed"); apply(); });
    // the guided story: Back / Next and the step dots
    const cur = () => state.step || lastStep;
    $("#step-back").addEventListener("click", () => goStep(state.step ? Math.max(1, cur() - 1) : cur(), true));
    $("#step-next").addEventListener("click", () => goStep(state.step ? Math.min(STEPS.length, cur() + 1) : cur(), true));
    $("#step-dots").addEventListener("click", (e) => { const b = e.target.closest("button[data-step]"); if (b) goStep(Number(b.dataset.step), true); });
    // (i) buttons in the legend open their line of explanation
    $("#legend-panel").addEventListener("click", (e) => {
      const b = e.target.closest(".info"); if (!b) return;
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(open)); document.getElementById(b.getAttribute("aria-controls")).hidden = !open;
    });
    const root = document.documentElement.style, stage = $("#stage");
    const move = (x, y) => { root.setProperty("--lx", x + "px"); root.setProperty("--ly", y + "px"); };
    stage.addEventListener("pointermove", (e) => move(e.clientX, e.clientY));
    stage.addEventListener("pointerleave", () => move(-500, -500));
    const lbOpen = () => $("#lightbox").open;
    document.addEventListener("keydown", (e) => { if (lbOpen()) return; if (e.key === "l" || e.key === "L") { leaveStory(); state.lens = state.lens === "off" ? "other" : "off"; apply(); } });
    // ← → move through the story (captured before the map, so the arrows step rather than pan)
    window.addEventListener("keydown", (e) => {
      if (lbOpen() || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.target.closest && e.target.closest("input, select, textarea, [contenteditable]")) return;
      e.preventDefault(); e.stopPropagation();
      (e.key === "ArrowLeft" ? $("#step-back") : $("#step-next")).click();
    }, true);
    if (q.get("lx")) move(Number(q.get("lx")), Number(q.get("ly")));      // lets a link pin the lens

    // the controls card folds into its corner by hand from the header, and on its own as soon as someone
    // pans or zooms the map; it stays folded until reopened. The legend always stays open.
    const panel = $("#panel"), head = panel.querySelector(".card-head");
    const fold = (shut) => { panel.classList.toggle("collapsed", shut); head.setAttribute("aria-expanded", String(!shut)); };
    head.addEventListener("click", () => fold(!panel.classList.contains("collapsed")));
    [planner, atlas, ink].forEach((m) => m.on("movestart", (e) => { if (e.originalEvent) fold(true); }));     // user moves only, not the camera sync
  }
}
