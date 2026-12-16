// Print exports for the book: high-resolution PNGs of the running site (localhost:8000), no app code changed.
//   node map/print_export.mjs            -> screenshots/print/*.png
// Headless Chrome over CDP. Panels, map controls and switches are hidden with CSS injected here; the legend stays,
// small, in its top-left corner. Grid views: 1500 px wide at 4x (canvas drawing, so 6000 px of real detail).
// Basemap: 3000 px wide at 2x, so the Esri tiles are fetched one zoom level deeper instead of being blown up 4x.
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "screenshots", "print");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9334;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const JOBS = [
  { file: "grid_pixel_field_today.png", qs: "?view=grid&exp=A&sc=0", w: 1500, h: 938, dpr: 4 },
  { file: "grid_pixel_field_36in.png", qs: "?view=grid&exp=A&sc=36", w: 1500, h: 938, dpr: 4 },
  { file: "grid_strips_36in.png", qs: "?view=grid&exp=C&sc=36", w: 1500, h: 938, dpr: 4 },
];
// every story step, by key: the page lists its steps (window.CedingGround.steps, docs/app.js STEPS), so new steps are exported too
const storyJob = (key, i) => ({ file: `story_${String(i + 1).padStart(2, "0")}_${key}.png`, qs: `?step=${i + 1}`, w: 3000, h: 1875, dpr: 2 });

// print styling: white page, no panels or controls, legend small in the corner
const PRINT_CSS = `
  #panel, .grid-ui, .grid-tip, #summary, #site-cards, #site-detail, .maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right, .info, .more { display: none !important; }
  html, body, #wrap-grid { background: #fff !important; }
  .anno { text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 2px #fff !important; }
  #legend-panel { box-shadow: none !important; border-color: #e4e2dd !important; width: auto !important; max-width: 300px; }
`;
// the Grid view paints its own paper colour on the canvas; make it white when the page creates the view
const WHITE_GRID = `(() => { let GV; Object.defineProperty(window, "GridView", { configurable: true, get: () => GV,
  set: (v) => { const make = v.create; v.create = (...a) => { const g = make(...a); g.palette.paper = "#ffffff"; return g; }; GV = v; } }); })();`;

const prof = mkdtempSync(join(tmpdir(), "print-chrome-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
  "--hide-scrollbars", `--user-data-dir=${prof}`, "about:blank"], { stdio: "ignore" });
let ws, id = 0;
const pend = {}, errors = [];
const send = (method, params = {}) => Promise.race([new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); }),
  sleep(90000).then(() => { throw new Error("timeout " + method); })]);
const ev = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.text); return r.result.result.value; };
const done = (code) => { try { ws.close(); } catch {} try { chrome.kill("SIGKILL"); } catch {} try { rmSync(prof, { recursive: true, force: true }); } catch {} process.exit(code); };
setTimeout(() => { console.error("global timeout"); done(2); }, 900000);

try {
  let tgt;
  for (let i = 0; i < 60 && !tgt; i++) { await sleep(300); try { tgt = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page"); } catch {} }
  ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const d = JSON.parse(m.data);
    if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; }
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map((a) => a.value || a.description).join(" "));
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: WHITE_GRID });
  mkdirSync(OUT, { recursive: true });
  await send("Page.navigate", { url: "http://localhost:8000/?step=1" });
  let keys = null;
  for (let i = 0; i < 120 && !keys; i++) { await sleep(500); try { keys = await ev("window.CedingGround && window.CedingGround.steps"); } catch {} }
  if (!keys) throw new Error("the page did not list its story steps (window.CedingGround.steps)");
  JOBS.push(...keys.map(storyJob));
  for (const j of JOBS) {
    await send("Emulation.setDeviceMetricsOverride", { width: j.w, height: j.h, deviceScaleFactor: j.dpr, mobile: false });
    await send("Page.navigate", { url: "http://localhost:8000/" + j.qs });
    for (let i = 0; i < 120; i++) { await sleep(500); try { if (await ev("!!document.querySelector('#legend') && document.querySelector('#legend').innerHTML.length > 0")) break; } catch {} }
    await ev(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(PRINT_CSS)}; document.head.appendChild(s); window.dispatchEvent(new Event('resize')); })(), 0`);
    // let the Basemap tiles arrive and draw, or the Grid flood transition finish
    await sleep(j.qs.includes("grid") ? 1500 : 9000);
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const path = join(OUT, j.file);
    writeFileSync(path, Buffer.from(shot.result.data, "base64"));
    console.log(`${j.file}  ${j.w * j.dpr} x ${j.h * j.dpr}`);
  }
  console.log(errors.length ? "console errors:\n" + errors.join("\n") : "no console errors");
  done(0);
} catch (e) { console.error(e); done(1); }
