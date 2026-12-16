/* Grid view: the study area with no tiles and no coastline, as three experiments on one canvas.
   A  Pixel field  each 100 m cell at its real place, coloured by its area-weighted Who leads value; flooded cells turn to water
   B  Plots        one row per neighbourhood, the scenario shown; each dot is the same area of parcel land, filled from the shore
   C  Strips       one barcode per neighbourhood; each parcel a bar as wide as its area, shore on the left
   Above each chart: a one-sentence headline computed from the data for the scenario shown, and a "How to read this" key
   drawn with the same primitives as the chart. The neighbourhood the headline names is outlined and labelled on the chart.
   Data: docs/data/grid.js (map/grid_data.py). Thresholds and labels: grid_view in docs/data/weights.json. */
window.GridView = (() => {
  // four colours only: nature = green, public paved = orange, water = blue; the city is a neutral grey ramp.
  // Green and grey differ in lightness as well as hue (dark green vs light-to-mid grey), so they stay apart for
  // colour-blind readers: simulated deuteranopia keeps CIELAB ΔE ≥ 15 between any green and any grey stop used here.
  const P = {
    sig: ["#1f6b4a", "#5a9b74", "#efeeea", "#d6d5d1", "#adaca8"],      // Who leads: 0 nature (dark green) to 1 city (mid grey)
    natural: "#2a7350", urban: "#adaca8", contested: "#ff6a00", water: "#3f86c9", paper: "#f6f5f2", ink: "#1b1b1b",
    tint: "rgba(27,27,27,.055)",                                       // behind the row the headline names
  };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const RAMP = P.sig.map(hex), WATER = hex(P.water);
  const sigRGB = (v) => {
    if (v == null) return [221, 218, 210];
    const x = Math.max(0, Math.min(1, v)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), t = x - i;
    return RAMP[i].map((c, k) => c + (RAMP[i + 1][k] - c) * t);
  };
  const mix = (a, b, t) => a.map((c, k) => c + (b[k] - c) * t);
  const css = (c) => `rgb(${c.map(Math.round).join(",")})`;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const SC_NAME = { 0: "Today", 21: "+21 in", 36: "+36 in" };
  const ERA = { 21: "the 2050s", 36: "the 2070s" };
  const EXPS = { A: "Pixel field", B: "Plots", C: "Strips" };
  const TABS = ["C", "A", "B"];              // Strips · Pixel field · Plots
  const pct = (x) => Math.round(x * 100) + "%";
  const THE = new Set(["North End", "West End", "Leather District", "South End", "South Boston Waterfront"]);      // "the North End"
  const the = (name) => (THE.has(name) ? "the " : "") + name;
  const KEY_STORE = "cedingGround.gridHowTo";
  const KW = 640, KH = 106;                // the key's drawing size, CSS px

  // ---------------------------------------------------------------- drawing primitives: the charts and their keys share these
  const cellA = (g, x, y, s, gap, rgb) => { g.fillStyle = css(rgb); g.fillRect(x, y, s - gap, s - gap); };
  const stationA = (g, x, y, q, cutOff) => {
    g.fillStyle = cutOff ? "#fff" : P.ink; g.fillRect(x - q / 2, y - q / 2, q, q);
    if (cutOff) { g.strokeStyle = P.ink; g.lineWidth = 1.5; g.strokeRect(x - q / 2 + 0.75, y - q / 2 + 0.75, q - 1.5, q - 1.5); }
  };
  const dotB = (g, cx, cy, r, color) => { g.fillStyle = color; g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.fill(); };
  const diagPos = (kc, kr, n) => {          // dot positions by anti-diagonal: the shore is the top-left corner, inland the bottom-right
    const pos = []; for (let i = 0; i < kc; i++) for (let r = 0; r < kr; r++) if (pos.length < n) pos.push([i, r]);
    return pos.sort((a, b) => (a[0] / kc + a[1] / kr) - (b[0] / kc + b[1] / kr) || a[1] - b[1]);
  };
  const barC = (g, x, y, w, bh, sig, flooded, pub) => {
    g.fillStyle = css(sigRGB(sig)); g.fillRect(x, y, w, bh);
    if (flooded) { g.fillStyle = "rgba(63,134,201,.9)"; g.fillRect(x, y, w, bh); }
    if (pub) { g.fillStyle = P.contested; g.fillRect(x + w / 2 - 0.6, y - 6, 1.2, 4.5); }
  };
  const bandC = (g, bx, y, bh) => {
    g.strokeStyle = "rgba(27,27,27,.85)"; g.lineWidth = 1.2; g.setLineDash([2, 2]);
    g.beginPath(); g.moveTo(Math.round(bx) + 0.5, y - 9); g.lineTo(Math.round(bx) + 0.5, y + bh + 3); g.stroke(); g.setLineDash([]);
  };
  const highlight = (g, x, y, w, h) => { g.fillStyle = P.tint; g.fillRect(x, y, w, h); };      // drawn first, under the row

  function create(wrap, D, W, opts) {
    const G = W.grid_view, M = D.meta, C = D.cells, PA = D.parcels, THR = G.flooded_min_share;
    const canvas = wrap.querySelector("canvas"), g = canvas.getContext("2d");
    const ui = wrap.querySelector(".grid-ui"), notes = wrap.querySelector(".grid-notes"), tip = wrap.querySelector(".grid-tip");
    const head = wrap.querySelector(".grid-head"), headline = head.querySelector(".grid-headline"), chips = head.querySelector(".chips");
    const howLink = head.querySelector(".how-link"), howBox = head.querySelector(".grid-how"), keyCanvas = head.querySelector(".key-canvas");
    const wet = (f, sc) => sc !== "0" && f != null && f >= THR;
    const side = (v) => v == null ? "" : v < 0.5 ? "nature side" : "city side";
    const line = (id, v, f, sc) => `${esc(id)} · who leads ${v == null ? "n/a" : v.toFixed(2)} (${side(v)}) · flooded ${sc === "0" ? "no (today)" : wet(f, sc) ? "yes" : "no"}`;
    let exp = "C", sc = "0", box = null, hits = null;

    // the annotated example behind "How to read" is folded by default; each visitor's choice is remembered
    const setHow = (open) => { howBox.hidden = !open; howLink.setAttribute("aria-expanded", String(open)); howLink.textContent = open ? "Hide how to read" : "How to read"; };
    try { setHow(localStorage.getItem(KEY_STORE) === "open"); } catch (e) { setHow(false); }
    howLink.addEventListener("click", () => {
      setHow(howBox.hidden);
      try { localStorage.setItem(KEY_STORE, howBox.hidden ? "closed" : "open"); } catch (e) { /* storage blocked */ }
      if (wrap.classList.contains("active")) { layout(); drawKey(); draw(); }
    });

    // ---------------------------------------------------------------- switches: experiment and scenario
    ui.innerHTML = `<div class="seg" data-k="exp">${TABS.map((k) => `<button data-v="${k}">${EXPS[k]}</button>`).join("")}</div>` +
      `<div class="seg" data-k="sc">${Object.entries(SC_NAME).map(([k, v]) => `<button data-v="${k}">${v}</button>`).join("")}</div>`;
    ui.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) opts.onPick(b.parentNode.dataset.k, b.dataset.v); });

    // ---------------------------------------------------------------- plots: equal-area units of parcel land, from the shore inland
    const H = M.hoods.length, U = G.plot_unit_ha * 1e4, n = PA.h.length;
    const units = M.hoods.map(() => []), hoodArea = new Array(H).fill(0), claim = { 0: [], 21: [], 36: [] };
    const stat = M.hoods.map(() => ({ band: 0, f21: 0, f36: 0, pub: 0 }));        // row hover: land in the band, flooded land, public paved parcels
    (() => {
      const acc = M.hoods.map(() => ({ nat: 0, f0: 0, f21: 0, f36: 0, a: 0 }));
      let cur = null;
      const open = (h) => { cur = { h, a: 0, nat: 0, pub: 0, urb: 0, f21: 0, f36: 0, sig: 0, top: null, topA: 0, dist: 0 }; units[h].push(cur); };
      for (let i = 0; i < n; i++) {
        const h = PA.h[i], a = PA.area[i], nat = PA.nat[i] || 0, f21 = PA.f21[i] || 0, f36 = PA.f36[i] || 0;
        hoodArea[h] += a;
        const S = stat[h]; if (PA.dist[i] <= M.nature_band_m) S.band += a; S.f21 += f21 * a; S.f36 += f36 * a; if (PA.pub[i]) S.pub++;
        const A = acc[h]; A.a += a; A.f0 += nat * a; A.f21 += Math.max(nat, f21) * a; A.f36 += Math.max(nat, f36) * a;
        let left = a;
        while (left > 1e-6) {
          if (!cur || cur.h !== h || cur.a >= U - 1e-6) open(h);
          const take = Math.min(left, U - cur.a);
          cur.a += take; cur.nat += nat * take; cur.f21 += f21 * take; cur.f36 += f36 * take; cur.sig += (PA.sig[i] == null ? 0.5 : PA.sig[i]) * take; cur.dist += PA.dist[i] * take;
          if (PA.pub[i]) cur.pub += (1 - nat) * take; else cur.urb += (1 - nat) * take;
          if (take > cur.topA) { cur.topA = take; cur.top = PA.id[i]; }
          left -= take;
        }
      }
      acc.forEach((A) => { claim[0].push(A.f0 / A.a); claim[21].push(A.f21 / A.a); claim[36].push(A.f36 / A.a); });
      units.flat().forEach((u) => { u.cls = u.nat >= u.urb && u.nat >= u.pub ? "natural" : u.pub > u.urb ? "contested" : "urban"; });
    })();
    // strips: cumulative area per neighbourhood, and where the nature band ends
    const first = new Array(H).fill(-1), last = new Array(H).fill(-1), cum = new Float64Array(n), band = new Array(H).fill(0);     // cum: area before parcel i in its neighbourhood
    for (let i = 0; i < n; i++) {
      const h = PA.h[i]; if (first[h] < 0) first[h] = i; last[h] = i;
      cum[i] = first[h] === i ? 0 : cum[i - 1] + PA.area[i - 1];
      if (PA.dist[i] <= M.nature_band_m) band[h] = cum[i] + PA.area[i];
    }

    // ---------------------------------------------------------------- pixel field: each cell's neighbourhood is that of the parcel it mostly holds
    const nc = C.col.length, water = new Float32Array(nc), from = new Float32Array(nc), order = new Float32Array(nc);
    const pidx = new Map(PA.id.map((id, i) => [id, i])), cellH = C.id.map((id) => (pidx.has(id) ? PA.h[pidx.get(id)] : -1));
    const cellShare = (s, h) => {             // share of cells (all, or one neighbourhood's) under water at s
      let k = 0, t = 0; for (let c = 0; c < nc; c++) if (h == null || cellH[c] === h) { t++; if (wet(C["f" + s][c], s)) k++; }
      return t ? k / t : 0;
    };
    (() => { const idx = [...Array(nc).keys()].sort((a, b) => C.dist[a] - C.dist[b]); idx.forEach((c, r) => { order[c] = r / nc; }); })();
    let anim = null;
    function flood(to) {
      from.set(water);
      const t0 = performance.now(), SPAN = 900, EACH = 260;
      cancelAnimationFrame(anim);
      const step = (now) => {
        let busy = false;
        for (let c = 0; c < nc; c++) {
          const target = to !== "0" && C["f" + to][c] >= THR ? 1 : 0;
          const k = Math.max(0, Math.min(1, (now - t0 - order[c] * SPAN) / EACH));
          water[c] = from[c] + (target - from[c]) * k;
          if (k < 1) busy = true;
        }
        draw();
        anim = busy ? requestAnimationFrame(step) : null;
      };
      anim = requestAnimationFrame(step);
    }

    // ---------------------------------------------------------------- headline: one finding, computed for the scenario shown
    // The neighbourhood named is the one that changes most: at +21 or +36 against today; today, the one that will change most by +36.
    const argmax = (f) => { let b = 0; for (let h = 1; h < H; h++) if (f(h) > f(b)) b = h; return b; };
    function finding(e, s) {
      const to = s === "0" ? "36" : s;
      if (e === "A") {
        const h = argmax((k) => cellShare(to, k)), all = cellShare(to), mine = cellShare(to, h), name = M.hoods[h], cells = `${M.cell_m} m cells`;
        const text = s === "0"
          ? `Today high tide stays off the land; by ${ERA[to]} it reaches ${pct(all)} of the waterfront's ${cells}, and ${pct(mine)} of ${the(name)}'s.`
          : `By ${ERA[s]}, high tide reaches ${pct(all)} of the waterfront's ${cells}, and ${pct(mine)} of ${the(name)}'s.`;
        return { h, text, label: s === "0" ? `${pct(mine)} under water at ${SC_NAME[to]}` : `${pct(mine)} of cells under water` };
      }
      const h = argmax((k) => claim[to][k] - claim[0][k]), name = M.hoods[h], was = pct(claim[0][h]), will = pct(claim[to][h]);
      const text = s === "0"
        ? `Today natural ground covers ${was} of ${the(name)}; by ${ERA[to]}, water or natural ground would cover ${will}.`
        : `By ${ERA[s]}, water or natural ground covers ${will} of ${the(name)}, up from ${was} today.`;
      return { h, text, label: `${was} → ${will}` };
    }
    // row hover (Plots, Strips): two lines about one neighbourhood
    const hoodTip = (h) => { const A = hoodArea[h], S = stat[h];
      return `<b>${esc(M.hoods[h])}</b> · ${Math.round(A / 1e4).toLocaleString("en-US")} ha of parcel land · ${pct(S.band / A)} within ${M.nature_band_m} m of the shore<br>` +
        `Flooded: ${pct(S.f21 / A)} at +21 in, ${pct(S.f36 / A)} at +36 in · ${S.pub.toLocaleString("en-US")} public paved parcel${S.pub === 1 ? "" : "s"}`; };

    // ---------------------------------------------------------------- layout and drawing
    function layout() {
      const r = wrap.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, wide = r.width > 820;
      canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
      canvas.style.width = r.width + "px"; canvas.style.height = r.height + "px";
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const x = wide ? 48 : 12, w = r.width - x - (wide ? 372 : 12);
      head.style.left = x + "px"; head.style.width = w + "px";
      keyCanvas.width = KW * dpr; keyCanvas.height = KH * dpr; keyCanvas.style.width = Math.min(KW, w) + "px";     // size the key before measuring the head
      const top = head.offsetTop + head.offsetHeight + 12;          // the chart starts below the headline and the key
      box = { x, y: top, w, h: r.height - top - 24, W: r.width, H: r.height };
    }
    function anno(x, y, text, cls, align) {
      return `<span class="anno ${cls || ""}" style="left:${x}px;top:${y}px;${align === "right" ? "transform:translate(-100%,-50%)" : align === "center" ? "transform:translate(-50%,-50%)" : "transform:translate(0,-50%)"}">${esc(text)}</span>`;
    }
    let F = null;                       // the current finding
    const sw = (c, cls) => `<i class="chip ${cls || ""}" style="background:${c}"></i>`;
    const ramp = () => `Nature leads ${sw(P.sig[0])}${sw(P.sig[1])} → ${sw(P.sig[3])}${sw(P.sig[4])} City leads`;
    const CHIPS = {
      C: () => [ramp(), `Public paved ${sw(P.contested, "tick")}`, `Under water ${sw(P.water)}`, `<i class="chip dash"></i> ${M.nature_band_m} m from shore`],
      A: () => [ramp(), `Under water ${sw(P.water)}`, `Station ${sw(P.ink, "sq")} cut off <i class="chip sq hollow"></i>`, `One square = ${M.cell_m} m`],
      B: () => [`Natural ${sw(P.natural, "dot")}`, `Urban ${sw(P.sig[3], "dot")}${sw(P.sig[4], "dot")}`, `Public paved ${sw(P.contested, "dot")}`, `Under water ${sw(P.water, "dot")}`, `One dot = ${G.plot_unit_ha} ha`],
    };
    function draw() {
      if (!box) layout();
      g.fillStyle = P.paper; g.fillRect(0, 0, box.W, box.H);
      ui.querySelectorAll(".seg").forEach((s) => s.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === (s.dataset.k === "exp" ? exp : sc))));
      ({ A: drawA, B: drawB, C: drawC })[exp]();
    }

    function drawA() {
      const cs = Math.min(box.w / M.ncol, box.h / M.nrow), ox = box.x, oy = box.y + (box.h - cs * M.nrow) / 2, gap = cs > 5 ? 1 : 0;
      for (let c = 0; c < nc; c++) cellA(g, ox + C.col[c] * cs, oy + C.row[c] * cs, cs, gap, mix(sigRGB(C.sig[c]), WATER, water[c]));
      // stations (all) and the labelled facilities: small black squares; a cut-off station is hollow
      const html = [], q = Math.max(4, cs * 0.55), taken = [];
      const onGrid = new Set(C.col.map((c, i) => c + "," + C.row[i]));
      const near = (p) => [-1, 0, 1].some((dc) => [-1, 0, 1].some((dr) => onGrid.has((Math.floor(p.col) + dc) + "," + (Math.floor(p.row) + dr))));
      D.places.filter((p) => (p.kind === "station" || G.labels[p.name]) && near(p)).forEach((p) => {
        const x = ox + p.col * cs, y = oy + p.row * cs, st = sc === "0" ? "open" : p["s" + sc];
        stationA(g, x, y, q, st === "cut off");
        if (G.labels[p.name]) {                      // a label that would touch an earlier one moves down a line
          let ly = y; while (taken.some(([tx, ty]) => Math.abs(tx - x) < 90 && Math.abs(ty - ly) < 13)) ly += 13;
          taken.push([x, ly]); html.push(anno(x + q, ly, G.labels[p.name]));
        }
      });
      // the headline's neighbourhood: outline its cells, one label at its top-right
      const mine = new Set(); let maxC = -1, minR = 1e9;
      for (let c = 0; c < nc; c++) if (cellH[c] === F.h) { mine.add(C.col[c] + "," + C.row[c]); maxC = Math.max(maxC, C.col[c]); minR = Math.min(minR, C.row[c]); }
      g.strokeStyle = "rgba(27,27,27,.7)"; g.lineWidth = 1; g.beginPath();
      mine.forEach((k) => { const [cc, rr] = k.split(",").map(Number), x = ox + cc * cs, y = oy + rr * cs;
        if (!mine.has(cc + "," + (rr - 1))) { g.moveTo(x, y); g.lineTo(x + cs, y); }
        if (!mine.has(cc + "," + (rr + 1))) { g.moveTo(x, y + cs); g.lineTo(x + cs, y + cs); }
        if (!mine.has((cc - 1) + "," + rr)) { g.moveTo(x, y); g.lineTo(x, y + cs); }
        if (!mine.has((cc + 1) + "," + rr)) { g.moveTo(x + cs, y); g.lineTo(x + cs, y + cs); } });
      g.stroke();
      if (mine.size) html.push(anno(ox + (maxC + 1) * cs + 6, oy + minR * cs + cs / 2, `${M.hoods[F.h]}: ${F.label}`, "num on"));
      notes.innerHTML = html.join("");
      hits = (mx, my) => {
        const col = Math.floor((mx - ox) / cs), row = Math.floor((my - oy) / cs);
        for (let c = 0; c < nc; c++) if (C.col[c] === col && C.row[c] === row) return `Cell ${col},${row}, mostly parcel ${line(C.id[c], C.sig[c], C["f" + sc] && C["f" + sc][c], sc)}`;
        return null;
      };
    }

    function drawB() {
      // one panel, the scenario shown; each row is a neighbourhood's land as equal-area dots, filled from the shore (top-left).
      // Every row has the same height, so a longer row is more land. Right column: today -> the scenario shown.
      const LAB = 180, HEAD = 26, RIGHT = 96, to = sc === "0" ? "36" : sc, rh = (box.h - HEAD) / H;
      const big = Math.max(...units.map((u) => u.length)), inner = { w: box.w - LAB - RIGHT, h: rh - 12 };
      let p = Math.floor(Math.sqrt(inner.w * inner.h / big));
      while (p > 3 && Math.ceil(big / Math.max(1, Math.floor(inner.h / p))) * p > inner.w) p--;
      const kr = Math.max(1, Math.floor(inner.h / p)), r = p * 0.36, html = [], spots = [], x0 = box.x + LAB;
      const urbanGrey = (u) => css(sigRGB(Math.max(0.75, Math.min(1, u.sig / u.a))));        // the city half of the ramp: light to mid grey
      html.push(anno(x0, box.y + 10, `${SC_NAME[sc]} · shore at top-left`, "head"), anno(box.x + box.w, box.y + 10, `Today → ${SC_NAME[to]}`, "head", "right"));
      M.hoods.forEach((name, h) => {
        const us = units[h], y0 = box.y + HEAD + h * rh, rows = Math.min(kr, us.length), kc = Math.ceil(us.length / rows), top = y0 + (rh - rows * p) / 2;
        if (h === F.h) highlight(g, box.x - 8, y0 + 1, box.w + 16, rh - 2);
        html.push(anno(box.x, y0 + rh / 2, name, h === F.h ? "hood on" : "hood"));
        diagPos(kc, rows, us.length).forEach(([ci, ri], k) => {
          const u = us[k], cx = x0 + ci * p + p / 2, cy = top + ri * p + p / 2;
          const flooded = sc !== "0" && u["f" + sc] / u.a >= THR;
          dotB(g, cx, cy, r * Math.sqrt(u.a / U), flooded ? P.water : u.cls === "urban" ? urbanGrey(u) : P[u.cls]);
          spots.push([cx, cy, p / 2, h, k, sc]);
        });
        html.push(anno(box.x + box.w, y0 + rh / 2, `${pct(claim[0][h])} → ${pct(claim[to][h])}`, h === F.h ? "num on" : "num", "right"));
      });
      notes.innerHTML = html.join("");
      hits = (mx, my) => {
        if (mx < box.x + LAB) { const h = Math.floor((my - box.y - HEAD) / rh); return h >= 0 && h < H ? hoodTip(h) : null; }
        const s = spots.find(([x, y, rr]) => Math.abs(mx - x) <= rr && Math.abs(my - y) <= rr); if (!s) return null;
        const u = units[s[3]][s[4]];
        return `${esc(M.hoods[s[3]])}, ${G.plot_unit_ha} ha unit ${s[4] + 1}, mostly parcel ${line(u.top, u.sig / u.a, u["f" + s[5]] / u.a, s[5])}`;
      };
    }

    function drawC() {
      const LAB = 180, HEAD = 26, rh = (box.h - HEAD) / H, sw = box.w - LAB - 84, bh = Math.min(36, rh * 0.56), html = [], rows = [];     // right column: the row's label
      html.push(anno(box.x + LAB, box.y + 10, "Shore", "head"), anno(box.x + LAB + sw, box.y + 10, "Inland", "head", "right"));
      M.hoods.forEach((name, h) => {
        const y = box.y + HEAD + h * rh + (rh - bh) / 2 + 4, A = hoodArea[h], x0 = box.x + LAB;
        if (h === F.h) { highlight(g, box.x - 8, y - 14, box.w + 16, bh + 22); html.push(anno(x0 + sw + 10, y + bh / 2, F.label, "num on")); }
        html.push(anno(box.x, y + bh / 2, name, h === F.h ? "hood on" : "hood"));
        for (let i = first[h]; i <= last[h]; i++) {
          const x = x0 + cum[i] / A * sw, w = Math.max(PA.area[i] / A * sw, 0.35);
          barC(g, x, y, w, bh, PA.sig[i], wet(PA["f" + sc] && PA["f" + sc][i], sc), PA.pub[i]);
        }
        const bx = x0 + band[h] / A * sw;                          // edge of the nature band
        bandC(g, bx, y, bh);
        if (h === 0) html.push(anno(bx + 4, y - 12, `${M.nature_band_m} m`, "band"));
        rows.push([y, h]);
      });
      notes.innerHTML = html.join("");
      hits = (mx, my) => {
        if (mx < box.x + LAB) { const h = Math.floor((my - box.y - HEAD) / rh); return h >= 0 && h < H ? hoodTip(h) : null; }
        const r = rows.find(([y]) => my >= y - 7 && my <= y + bh); if (!r) return null;
        const h = r[1], at = (mx - box.x - LAB) / sw * hoodArea[h]; if (at < 0 || at > hoodArea[h]) return null;
        let lo = first[h], hi = last[h];
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= at) lo = mid; else hi = mid - 1; }
        return `Parcel ${line(PA.id[lo], PA.sig[lo], PA["f" + sc] && PA["f" + sc][lo], sc)}`;
      };
    }

    // ---------------------------------------------------------------- "How to read this": a small example, drawn with the chart's own primitives
    function drawKey() {
      const dpr = window.devicePixelRatio || 1, k = keyCanvas.getContext("2d");
      k.setTransform(dpr, 0, 0, dpr, 0, 0); k.clearRect(0, 0, KW, KH);
      const text = (s, x, y, align, color, weight) => { k.font = `${weight || 500} 11.5px "IBM Plex Sans", system-ui, sans-serif`; k.fillStyle = color || P.ink; k.textAlign = align || "left"; k.textBaseline = "middle"; k.fillText(s, x, y); };
      const lead = (x0, y0, x1, y1) => { k.strokeStyle = "#8d8a83"; k.lineWidth = 0.8; k.beginPath(); k.moveTo(x0, y0); k.lineTo(x1, y1); k.stroke(); };
      if (exp === "C") {
        const widths = [14, 22, 9, 30, 18, 46, 26, 70, 40, 60, 45], f = 600 / widths.reduce((a, b) => a + b, 0), y = 44, bh = 22;
        const sig = [0.05, 0.1, 0.15, 0.3, 0.25, 0.45, 0.5, 0.7, 0.65, 0.85, 0.95], xs = []; let x = 20;
        widths.forEach((w, i) => { xs.push([x, w * f]); barC(k, x, y, w * f, bh, sig[i], i < 3, i === 3 || i === 8); x += w * f; });
        bandC(k, xs[5][0], y, bh);
        text("Shore", 20, 14, "left", "#77746d"); text("Inland", 620, 14, "right", "#77746d");
        const tick = xs[3][0] + xs[3][1] / 2; text("Orange tick: public paved parcel", tick + 12, 22); lead(tick, y - 7, tick + 10, 25);
        const wide = xs[7][0] + xs[7][1] / 2; text("Wider bar = more land", wide, 22); lead(wide, y, wide, 28);
        text(`Dashed line: edge of the ${M.nature_band_m} m band where nature should lead`, xs[5][0] + 4, 82);
        lead(40, y + bh, 40, 90); text("Blue: under water in this scenario", 44, 97);
        const one = xs[10][0] + xs[10][1] / 2; lead(one, y + bh, one, 90); text("One bar = one parcel", one - 4, 97, "right");
      } else if (exp === "B") {
        const p = 12, kc = 7, kr = 4, N = kc * kr, pos = diagPos(kc, kr, N), x0 = 20, y0 = 30;
        const cls = (i) => (i < 5 ? P.water : i < 11 ? P.natural : i < 16 ? P.contested : P.urban);
        pos.forEach(([ci, ri], i) => dotB(k, x0 + ci * p + p / 2, y0 + ri * p + p / 2, p * 0.42, cls(i)));
        text("Fills from the shore (top-left)", x0, 14, "left", "#77746d"); lead(x0 + p / 2, y0 + 1, x0 + p / 2, 20);
        lead(x0 + 6 * p + p / 2, y0 + 3 * p + p, x0 + 6 * p + p / 2, 92); text(`One dot = ${G.plot_unit_ha} hectare${G.plot_unit_ha === 1 ? "" : "s"}`, x0 + 6 * p + p / 2 + 4, 97);
        [[P.natural, "Mostly natural"], [P.urban, "Mostly urban"], [P.contested, "Mostly public paved"], [P.water, "Blue: under water"]].forEach(([c, s], i) => {
          dotB(k, 146, 30 + i * 16, p * 0.42, c); text(s, 158, 30 + i * 16); });
        text("38%", 300, 38, "left", P.ink, 600);
        text("% = share that is natural or under water;", 330, 38); text("it rises only when water reaches city ground", 330, 54);
      } else {
        const s = 14;
        for (let i = 0; i < 10; i++) cellA(k, 20 + i * s, 36, s, 1, sigRGB(i / 9));
        text(`One square = ${M.cell_m} m`, 20, 14, "left", "#77746d"); lead(20 + s / 2, 35, 20 + s / 2, 20);
        text("Nature leads", 20, 64); text("City leads", 20 + 10 * s, 64, "right");
        for (let i = 0; i < 3; i++) cellA(k, 200 + i * s, 36, s, 1, mix(sigRGB(0.3 + i * 0.3), WATER, 1));
        text("Blue: under water", 200, 64);
        cellA(k, 340, 36, s, 1, sigRGB(0.5)); cellA(k, 340 + s, 36, s, 1, sigRGB(0.5));
        stationA(k, 340 + s / 2, 36 + s / 2, 8, false); stationA(k, 340 + s * 1.5, 36 + s / 2, 8, true);
        text("Filled square: station", 340, 14, "left", "#77746d"); lead(340 + s / 2, 32, 340 + s / 2, 20);
        lead(340 + s * 1.5, 41, 340 + s * 1.5, 58); text("Hollow square: station cut off", 340 + s * 1.5 - 4, 64);
      }
    }

    // ---------------------------------------------------------------- hover: one line (two on a neighbourhood's name)
    canvas.addEventListener("mousemove", (e) => {
      const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, t = hits && hits(x, y);
      tip.hidden = !t; if (!t) return;
      tip.innerHTML = t; tip.style.left = x + 14 + "px"; tip.style.top = y + 14 + "px";
    });
    canvas.addEventListener("mouseleave", () => { tip.hidden = true; });
    window.addEventListener("resize", () => { if (wrap.classList.contains("active")) { layout(); drawKey(); draw(); } });

    return {
      palette: P,
      headline: (e, s) => finding(e, s).text,
      openKey() { setHow(true); },
      show(e, s) {                       // e: A, B or C; s: "0", "21" or "36"
        const scChanged = s !== sc;
        exp = e; sc = s; F = finding(exp, sc);
        headline.textContent = F.text;
        chips.innerHTML = CHIPS[exp]().map((c) => `<span>${c}</span>`).join('<span class="sep">·</span>');
        layout(); drawKey();
        if (exp === "A" && scChanged) flood(sc);
        else { for (let c = 0; c < nc; c++) water[c] = wet(C["f" + sc] && C["f" + sc][c], sc) ? 1 : 0; draw(); }
      },
    };
  }
  return { create, EXPS };
})();
