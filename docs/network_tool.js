/* Ceding Ground: the protect tool. The reader chooses what to protect; this recomputes what it costs and what it saves.
   Every input comes from docs/data/network.js (map/network.py through map/export_web.py) and weights.json protect_tool.

   Stations: the same graph and trip model as map/network.py trips_lost(). Trips from i to j = starts_i * starts_j /
   (total starts - starts_i); a trip is lost if either end is closed or the two ends fall in different pieces of the network.
   A station is cut off when it is open but outside the largest piece. A protected station is simply not closed.
   Facilities: precomputed in map/network.py. A protected facility keeps its own households' routes, so its households
   with no dry route are reconnected and the households it sent to each dry fallback no longer load that fallback.
   Cost: each protection cedes the contested parcels export_web.py listed for it; a parcel claimed twice counts once. */
window.NetworkTool = (function () {
  function create(N, W) {
    const G = N.graph, cfg = W.protect_tool;
    const ids = G.nodes.map((n) => n[0]), idx = new Map(ids.map((id, i) => [id, i]));
    const starts = G.nodes.map((n) => n[1] || 0), n = ids.length;
    const total = starts.reduce((a, b) => a + b, 0);
    const adj = ids.map(() => []);
    G.edges.forEach(([a, b]) => { const i = idx.get(a), j = idx.get(b); if (i == null || j == null || i === j) return; adj[i].push(j); adj[j].push(i); });
    const ha = new Map(N.claim_parcels.features.map((f) => [f.properties.pid, f.properties.ha]));

    function trips(closed) {                        // closed: Set of station ids
      const lab = new Array(n).fill(-1), sizes = [];
      for (let i = 0; i < n; i++) {
        if (lab[i] !== -1 || closed.has(ids[i])) continue;
        const c = sizes.length, stack = [i]; lab[i] = c; let k = 0;
        while (stack.length) { const u = stack.pop(); k++; adj[u].forEach((v) => { if (lab[v] === -1 && !closed.has(ids[v])) { lab[v] = c; stack.push(v); } }); }
        sizes.push(k);
      }
      let big = -1; sizes.forEach((k, c) => { if (big < 0 || k > sizes[big]) big = c; });
      let lost = 0; const by = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        const den = Math.max(total - starts[i], 1);
        for (let j = 0; j < n; j++) {
          if (i === j || !(lab[i] === -1 || lab[j] === -1 || lab[i] !== lab[j])) continue;
          const t = starts[i] * starts[j] / den; lost += t; by[i] += t; by[j] += t;
        }
      }
      const status = {};
      ids.forEach((id, i) => { status[id] = lab[i] === -1 ? "flooded" : lab[i] === big ? "open" : "cut off"; });
      return { lost, by: Object.fromEntries(ids.map((id, i) => [id, by[i]])), status };
    }

    // keys: "s:<station id>" or "f:<network.py facility name>"
    const protectable = (sc, key) => !!(N.claims[sc] && key in N.claims[sc]);

    function compute(sc, keys) {
      const prot = new Set(keys.filter((k) => protectable(sc, k)));
      const sp = new Set([...prot].filter((k) => k.startsWith("s:")).map((k) => k.slice(2)));
      const closed = new Set((G.closed[sc] || []).filter((id) => !sp.has(id)));
      const base = trips(new Set(G.closed[sc] || [])), now = trips(closed);
      sp.forEach((id) => { now.status[id] = "protected"; });
      const count = (st, v) => Object.values(st).filter((x) => x === v).length;
      // facilities
      const F = N.facilities[sc] || {}, nodryBase = {}, nodry = {}, moved = {};
      Object.entries(F).forEach(([name, f]) => {
        nodryBase[f.group] = (nodryBase[f.group] || 0) + f.nodry;
        const kept = prot.has("f:" + name);
        nodry[f.group] = (nodry[f.group] || 0) + (kept ? 0 : f.nodry);
        if (kept) f.moves.forEach(([g, to, hh]) => { moved[g + "|" + to] = (moved[g + "|" + to] || 0) + hh; });
      });
      const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
      // cost: contested ground claimed, each parcel once
      const pids = new Set(), byKey = {};
      prot.forEach((k) => { const list = N.claims[sc][k]; list.forEach((p) => pids.add(p));
        byKey[k] = { parcels: list.length, ha: list.reduce((a, p) => a + (ha.get(p) || 0), 0) }; });
      return {
        protected: [...prot], status: now.status, tripsByStation: now.by,
        tripsLost: now.lost, tripsLostBase: base.lost, tripsSaved: base.lost - now.lost, allTrips: total,
        flooded: count(now.status, "flooded"), cutOff: count(now.status, "cut off"),
        nodry, nodryBase, reconnected: sum(nodryBase) - sum(nodry),
        movedBack: moved,                               // "group|to" -> households no longer sent to that fallback
        parcels: [...pids], haCeded: [...pids].reduce((a, p) => a + (ha.get(p) || 0), 0), byKey,
      };
    }
    return { compute, protectable, budget: cfg.budget, radius: cfg.claim_radius_m };
  }
  return { create };
})();
