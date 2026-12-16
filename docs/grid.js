/* Grid view: the study area with no tiles and no coastline, as three experiments on one canvas.
   A  Pixel field  each 100 m cell at its real place, coloured by its area-weighted Who leads value; flooded cells turn to water
   B  Plots        neighbourhoods x scenarios; each dot is the same area of parcel land, taken in order from the shore
   C  Strips       one barcode per neighbourhood; each parcel a bar as wide as its area, shore on the left
   Data: docs/data/grid.js (map/grid_data.py). Thresholds and labels: grid_view in docs/data/weights.json. */
window.GridView = (() => {
  // one palette for all three: natural = cool green, urban = warm brown, contested = one orange, flooded = water blue
  const P = {
    sig: ["#2f7a59", "#93c2a2", "#ece6d6", "#bf9168", "#6b3c20"],      // Who leads: 0 nature (green) to 1 city (brown)
    natural: "#3d8c62", urban: "#8b5e3c", contested: "#ff6a00", water: "#3f86c9", paper: "#f6f4ef", ink: "#1b1b1b",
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
  const EXPS = { A: "Pixel field", B: "Plots", C: "Strips" };

  function create(wrap, D, W, opts) {
    const G = W.grid_view, M = D.meta, C = D.cells, PA = D.parcels, THR = G.flooded_min_share;
    const canvas = wrap.querySelector("canvas"), g = canvas.getContext("2d");
    const ui = wrap.querySelector(".grid-ui"), notes = wrap.querySelector(".grid-notes"), tip = wrap.querySelector(".grid-tip");
    const wet = (f, sc) => sc !== "0" && f != null && f >= THR;
    const side = (v) => v == null ? "" : v < 0.5 ? "nature side" : "city side";
    const line = (id, v, f, sc) => `${esc(id)} · who leads ${v == null ? "n/a" : v.toFixed(2)} (${side(v)}) · flooded ${sc === "0" ? "no (today)" : wet(f, sc) ? "yes" : "no"}`;
    let exp = "A", sc = "0", box = null, hits = null;

    // ---------------------------------------------------------------- switches: experiment and scenario
    ui.innerHTML = `<div class="seg" data-k="exp">${Object.entries(EXPS).map(([k, v]) => `<button data-v="${k}">${v}</button>`).join("")}</div>` +
      `<div class="seg" data-k="sc">${Object.entries(SC_NAME).map(([k, v]) => `<button data-v="${k}">${v}</button>`).join("")}</div>`;
    ui.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) opts.onPick(b.parentNode.dataset.k, b.dataset.v); });

    // ---------------------------------------------------------------- plots: equal-area units of parcel land, from the shore inland
    const H = M.hoods.length, U = G.plot_unit_ha * 1e4, n = PA.h.length;
    const units = M.hoods.map(() => []), hoodArea = new Array(H).fill(0), claim = { 0: [], 21: [], 36: [] };
    (() => {
      const acc = M.hoods.map(() => ({ nat: 0, f0: 0, f21: 0, f36: 0, a: 0 }));
      let cur = null;
      const open = (h) => { cur = { h, a: 0, nat: 0, pub: 0, urb: 0, f21: 0, f36: 0, sig: 0, top: null, topA: 0, dist: 0 }; units[h].push(cur); };
      for (let i = 0; i < n; i++) {
        const h = PA.h[i], a = PA.area[i], nat = PA.nat[i] || 0, f21 = PA.f21[i] || 0, f36 = PA.f36[i] || 0;
        hoodArea[h] += a;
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

    // ---------------------------------------------------------------- pixel field: flood transition, cell by cell from the shore
    const nc = C.col.length, water = new Float32Array(nc), from = new Float32Array(nc), order = new Float32Array(nc);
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

    // ---------------------------------------------------------------- layout and drawing
    function layout() {
      const r = wrap.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, wide = r.width > 820;
      canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
      canvas.style.width = r.width + "px"; canvas.style.height = r.height + "px";
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      box = { x: wide ? 292 : 12, y: 64, w: r.width - (wide ? 292 + 372 : 24), h: r.height - 64 - 24, W: r.width, H: r.height };
    }
    function anno(x, y, text, cls, align) {
      return `<span class="anno ${cls || ""}" style="left:${x}px;top:${y}px;${align === "right" ? "transform:translate(-100%,-50%)" : align === "center" ? "transform:translate(-50%,-50%)" : "transform:translate(0,-50%)"}">${esc(text)}</span>`;
    }
    function draw() {
      if (!box) layout();
      g.fillStyle = P.paper; g.fillRect(0, 0, box.W, box.H);
      ui.querySelectorAll(".seg").forEach((s) => s.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === (s.dataset.k === "exp" ? exp : sc))));
      ({ A: drawA, B: drawB, C: drawC })[exp]();
    }

    function drawA() {
      const cs = Math.min(box.w / M.ncol, box.h / M.nrow), ox = box.x + (box.w - cs * M.ncol) / 2, oy = box.y + (box.h - cs * M.nrow) / 2, gap = cs > 5 ? 1 : 0;
      for (let c = 0; c < nc; c++) {
        g.fillStyle = css(mix(sigRGB(C.sig[c]), WATER, water[c]));
        g.fillRect(ox + C.col[c] * cs, oy + C.row[c] * cs, cs - gap, cs - gap);
      }
      // stations (all) and the labelled facilities: small black squares; a cut-off station is hollow
      const html = [], q = Math.max(4, cs * 0.55), taken = [];
      const onGrid = new Set(C.col.map((c, i) => c + "," + C.row[i]));
      const near = (p) => [-1, 0, 1].some((dc) => [-1, 0, 1].some((dr) => onGrid.has((Math.floor(p.col) + dc) + "," + (Math.floor(p.row) + dr))));
      D.places.filter((p) => (p.kind === "station" || G.labels[p.name]) && near(p)).forEach((p) => {
        const x = ox + p.col * cs, y = oy + p.row * cs, st = sc === "0" ? "open" : p["s" + sc];
        g.fillStyle = st === "cut off" ? "#fff" : P.ink; g.fillRect(x - q / 2, y - q / 2, q, q);
        if (st === "cut off") { g.strokeStyle = P.ink; g.lineWidth = 1.5; g.strokeRect(x - q / 2 + 0.75, y - q / 2 + 0.75, q - 1.5, q - 1.5); }
        if (G.labels[p.name]) {                      // a label that would touch an earlier one moves down a line
          let ly = y; while (taken.some(([tx, ty]) => Math.abs(tx - x) < 90 && Math.abs(ty - ly) < 13)) ly += 13;
          taken.push([x, ly]); html.push(anno(x + q, ly, G.labels[p.name]));
        }
      });
      notes.innerHTML = html.join("");
      hits = (mx, my) => {
        const col = Math.floor((mx - ox) / cs), row = Math.floor((my - oy) / cs);
        for (let c = 0; c < nc; c++) if (C.col[c] === col && C.row[c] === row) return `Cell ${col},${row}, mostly parcel ${line(C.id[c], C.sig[c], C["f" + sc] && C["f" + sc][c], sc)}`;
        return null;
      };
    }

    function drawB() {
      const LAB = 150, HEAD = 26, cols = ["0", "21", "36"], pw = (box.w - LAB) / 3, rh = (box.h - HEAD) / H;
      // one dot pitch for every panel, so equal dots mean equal land: the largest neighbourhood just fits its panel
      const big = Math.max(...units.map((u) => u.length)), inner = { w: pw - 46, h: rh - 8 };
      let p = Math.floor(Math.sqrt(inner.w * inner.h / big));
      while (p > 2 && Math.ceil(big / Math.floor(inner.h / p)) * p > inner.w) p--;
      const maxRows = Math.max(1, Math.floor(inner.h / p)), html = [], spots = [];
      cols.forEach((s, j) => html.push(anno(box.x + LAB + j * pw + 4, box.y + 10, SC_NAME[s], "head")));
      M.hoods.forEach((name, h) => {
        const us = units[h], y0 = box.y + HEAD + h * rh, kr = Math.min(maxRows, Math.max(1, Math.ceil(Math.sqrt(us.length)))), kc = Math.ceil(us.length / kr);
        html.push(anno(box.x + LAB - 12, y0 + rh / 2 - 4, name, "hood", "right"));
        // positions by anti-diagonal: the shore is the top-left corner, inland the bottom-right
        const pos = []; for (let i = 0; i < kc; i++) for (let r = 0; r < kr; r++) if (pos.length < kc * kr) pos.push([i, r]);
        pos.sort((a, b) => (a[0] / kc + a[1] / kr) - (b[0] / kc + b[1] / kr) || a[1] - b[1]);
        cols.forEach((s, j) => {
          const x0 = box.x + LAB + j * pw + 4;
          us.forEach((u, k) => {
            const [ci, ri] = pos[k], cx = x0 + ci * p + p / 2, cy = y0 + 4 + ri * p + p / 2;
            const flooded = s !== "0" && u["f" + s] / u.a >= THR;
            g.fillStyle = flooded ? P.water : P[u.cls];
            g.beginPath(); g.arc(cx, cy, p * 0.42 * Math.sqrt(u.a / U), 0, 2 * Math.PI); g.fill();
            spots.push([cx, cy, p / 2, h, k, s]);
          });
          html.push(anno(x0 + kc * p + 8, y0 + 4 + Math.min(kr * p, inner.h) / 2, Math.round(claim[s][h] * 100) + "%", s === sc ? "num on" : "num"));
        });
        g.strokeStyle = "rgba(0,0,0,.07)"; g.beginPath(); g.moveTo(box.x + LAB, y0 + rh - 0.5); g.lineTo(box.x + box.w, y0 + rh - 0.5); g.stroke();
      });
      notes.innerHTML = html.join("");
      hits = (mx, my) => {
        const s = spots.find(([x, y, r]) => Math.abs(mx - x) <= r && Math.abs(my - y) <= r); if (!s) return null;
        const u = units[s[3]][s[4]];
        return `${esc(M.hoods[s[3]])}, ${G.plot_unit_ha} ha unit ${s[4] + 1}, mostly parcel ${line(u.top, u.sig / u.a, u["f" + s[5]] / u.a, s[5])}`;
      };
    }

    function drawC() {
      const LAB = 150, HEAD = 26, rh = (box.h - HEAD) / H, sw = box.w - LAB - 8, bh = Math.min(30, rh * 0.5), html = [], rows = [];
      html.push(anno(box.x + LAB, box.y + 10, "Shore", "head"), anno(box.x + LAB + sw, box.y + 10, "Inland", "head", "right"));
      M.hoods.forEach((name, h) => {
        const y = box.y + HEAD + h * rh + (rh - bh) / 2 + 4, A = hoodArea[h], x0 = box.x + LAB;
        html.push(anno(x0 - 12, y + bh / 2, name, "hood", "right"));
        for (let i = first[h]; i <= last[h]; i++) {
          const x = x0 + cum[i] / A * sw, w = Math.max(PA.area[i] / A * sw, 0.35);
          g.fillStyle = css(sigRGB(PA.sig[i])); g.fillRect(x, y, w, bh);
          if (wet(PA["f" + sc] && PA["f" + sc][i], sc)) { g.fillStyle = "rgba(63,134,201,.9)"; g.fillRect(x, y, w, bh); }
          if (PA.pub[i]) { g.fillStyle = P.contested; g.fillRect(x + w / 2 - 0.6, y - 6, 1.2, 4.5); }
        }
        const bx = x0 + band[h] / A * sw;                          // edge of the nature band
        g.strokeStyle = "rgba(27,27,27,.45)"; g.lineWidth = 1; g.setLineDash([2, 2]);
        g.beginPath(); g.moveTo(Math.round(bx) + 0.5, y - 9); g.lineTo(Math.round(bx) + 0.5, y + bh + 3); g.stroke(); g.setLineDash([]);
        if (h === 0) html.push(anno(bx + 4, y - 12, `${M.nature_band_m} m`, "band"));
        rows.push([y, h]);
      });
      notes.innerHTML = html.join("");
      hits = (mx, my) => {
        const r = rows.find(([y]) => my >= y - 7 && my <= y + bh); if (!r) return null;
        const h = r[1], at = (mx - box.x - LAB) / sw * hoodArea[h]; if (at < 0 || at > hoodArea[h]) return null;
        let lo = first[h], hi = last[h];
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= at) lo = mid; else hi = mid - 1; }
        return `Parcel ${line(PA.id[lo], PA.sig[lo], PA["f" + sc] && PA["f" + sc][lo], sc)}`;
      };
    }

    // ---------------------------------------------------------------- hover: one line
    canvas.addEventListener("mousemove", (e) => {
      const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, t = hits && hits(x, y);
      tip.hidden = !t; if (!t) return;
      tip.innerHTML = t; tip.style.left = x + 14 + "px"; tip.style.top = y + 14 + "px";
    });
    canvas.addEventListener("mouseleave", () => { tip.hidden = true; });
    window.addEventListener("resize", () => { if (wrap.classList.contains("active")) { layout(); draw(); } });

    return {
      palette: P,
      show(e, s) {                       // e: A, B or C; s: "0", "21" or "36"
        const scChanged = s !== sc;
        exp = e; sc = s; layout();
        if (exp === "A" && scChanged) flood(sc);
        else { for (let c = 0; c < nc; c++) water[c] = wet(C["f" + sc] && C["f" + sc][c], sc) ? 1 : 0; draw(); }
      },
    };
  }
  return { create, EXPS };
})();
