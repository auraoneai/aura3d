#!/usr/bin/env node
// Real-GPU verification runner for the Bloodshot features (MPM colliders and materials, fluid surface and whitewater,
// mesh bevel, the Sobol path-trace sampler). It serves the built verify routes on 127.0.0.1, drives headless Chrome over
// loopback CDP (no Playwright, no Docker, no new dependency), runs each case on webgl2 and webgpu, and writes:
//   <out>/summary.json          the shape of evidence/gpu-verify/6.5.0/summary.json (schema aura3d.gpu-verify-summary/1)
//   <out>/cases/<name>.json     per case and backend: URL, GPU strings, console errors, fallback state, __diag, checks
//   <out>/shots/<name>*.png     page screenshots (and one per time of a fluid sequence)
// Exit codes: 3 on a software renderer (SwiftShader, llvmpipe, lavapipe, softpipe, WARP, Basic Render, or a WebGPU
// fallback adapter), 2 on bad arguments or a missing build, 1 when a case failed, 0 otherwise.
//
// Build the routes first (once each):
//   pnpm exec vite build --config examples/physics-fx-verify/vite.config.ts
//   pnpm exec vite build --config examples/instances-pathtrace-verify/vite.config.ts
// Then, on a machine with a real GPU (not on a laptop someone is using; it starts Chrome):
//   CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tools/real-gpu/verify-features.mjs \
//     --out evidence/gpu-verify/bloodshot --chrome-flag=--disable-frame-rate-limit
//   node tools/real-gpu/verify-features.mjs --chrome /usr/bin/google-chrome-stable --only mpm-wheel,fluid-splash
//
// Options:
//   --routes a,b        route directories under examples/ (default physics-fx-verify,instances-pathtrace-verify). Each
//                       needs dist/ and verify-cases.json; it is served at /<route>/.
//   --only a,b          run only cases whose name contains one of these strings (the references they compare to are kept)
//   --out DIR           output directory (default evidence/gpu-verify/features-<date>)
//   --chrome PATH       Chrome binary; otherwise $CHROME_PATH. There is no default.
//   --chrome-flag F     extra Chrome flag, repeatable (write --chrome-flag=--flag)
//   --backends a,b      default webgl2,webgpu
//   --help
// The GPU flags it always passes: --ignore-gpu-blocklist --enable-gpu-rasterization --enable-unsafe-webgpu, plus
// --use-angle=metal on macOS and --use-angle=vulkan --enable-features=Vulkan --disable-vulkan-surface on Linux.
//
// Case list (verify-cases.json): { "lane", "cases": [ { "name", "query", "lane"?, "backends"?, "timeoutMs"?, "size"?: [w, h],
// "sequence"?: [seconds...] (awaits window.__stepTo(s) and screenshots each), "pixels"?: "reference" | { "compareTo": name },
// "expect"?: { "<dot.path in __diag()>": { "eq" | "min" | "max" | "truthy" | "oneOf": value } }, "expectOn"?: { "webgpu": {
// ...same as expect } }, "mustShow"?: [...] } ] }.
// A case passes when the page reached data-aura3d-ready="true", __diag().backend is the requested backend, __diag().errors
// and page exceptions are empty, no solver fell back to the CPU on webgpu, and every "expect" rule holds. The images still need review against "mustShow".
// Pixel cases: the page exposes window.__ptPixels(i) (RGBA8 of its i-th run); this script computes the RMS error of every
// run against the reference case on the same backend, averages the runs, and applies the PRD rule for the sampler default.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MIME, RENDERER_PROBE, connectCdp, launchHeadlessChrome, openPage, pageDiagnostics, sleep } from "../release/render-gate/cdp-browser.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
export const DEFAULT_ROUTES = ["physics-fx-verify", "instances-pathtrace-verify"];
export const BACKENDS = ["webgl2", "webgpu"];

/* ------------------------------------------------------------------------- */
/* Pure helpers (unit tested in tests/unit/tools/verify-features.test.ts)    */
/* ------------------------------------------------------------------------- */

/** Parse the command line. Throws a RangeError naming the bad argument. */
export function parseArgs(argv, env = {}) {
  const out = { routes: [...DEFAULT_ROUTES], only: [], out: undefined, chrome: env.CHROME_PATH || undefined, chromeFlags: [], backends: [...BACKENDS], help: false };
  const list = (value) => value.split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") { out.help = true; continue; }
    if (!arg.startsWith("--")) throw new RangeError(`unexpected argument ${arg}`);
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined || (eq < 0 && value.startsWith("--") && name !== "chrome-flag")) throw new RangeError(`--${name} needs a value`);
    if (name === "routes") out.routes = list(value);
    else if (name === "only") out.only = list(value);
    else if (name === "out") out.out = value;
    else if (name === "chrome") out.chrome = value;
    else if (name === "chrome-flag") out.chromeFlags.push(value);
    else if (name === "backends") {
      out.backends = list(value);
      const bad = out.backends.filter((b) => !BACKENDS.includes(b));
      if (bad.length) throw new RangeError(`unknown backend ${bad.join(", ")}`);
    } else throw new RangeError(`unknown option --${name}`);
  }
  if (out.routes.length === 0) throw new RangeError("--routes is empty");
  if (out.backends.length === 0) throw new RangeError("--backends is empty");
  return out;
}

const SOFTWARE = /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render|microsoft basic|\bwarp\b|subzero/i;

/** Why a GPU is a software renderer, or null. Takes the WebGL2 unmasked renderer string and the WebGPU adapter info. */
export function softwareRendererReason({ webglRenderer, webgpu } = {}) {
  if (typeof webglRenderer !== "string" || webglRenderer === "" || webglRenderer === "n/a") return "no unmasked WebGL2 renderer string";
  if (SOFTWARE.test(webglRenderer)) return `WebGL2 renderer is software: ${webglRenderer}`;
  if (webgpu?.available) {
    if (webgpu.isFallbackAdapter) return "the WebGPU adapter is a fallback (software) adapter";
    const text = [webgpu.vendor, webgpu.architecture, webgpu.device, webgpu.description].filter(Boolean).join(" ");
    if (SOFTWARE.test(text)) return `WebGPU adapter is software: ${text}`;
  }
  return null;
}

const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });

/** RMS error over the RGB channels of two same-size RGBA8 images: as display values in [0, 1], and decoded to linear light. */
export function rmsError(a, b) {
  if (a.length !== b.length || a.length % 4 !== 0 || a.length === 0) throw new RangeError(`images differ in size (${a.length} and ${b.length} bytes)`);
  let display = 0, linear = 0;
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) {
    const d = (a[i + c] - b[i + c]) / 255;
    const l = SRGB_TO_LINEAR[a[i + c]] - SRGB_TO_LINEAR[b[i + c]];
    display += d * d;
    linear += l * l;
  }
  const n = (a.length / 4) * 3;
  return { display: Math.sqrt(display / n), linear: Math.sqrt(linear / n) };
}

/** Read "a.b.0.c" from an object. */
export function readPath(value, path) {
  return path.split(".").reduce((node, key) => (node === null || node === undefined ? undefined : node[key]), value);
}

/** Evaluate a case's "expect" block against __diag(); one row per rule. */
export function checkExpectations(diag, expect = {}) {
  return Object.entries(expect).map(([path, rule]) => {
    const actual = readPath(diag, path);
    let ok;
    if ("eq" in rule) ok = JSON.stringify(actual) === JSON.stringify(rule.eq);
    else if ("min" in rule) ok = typeof actual === "number" && actual >= rule.min;
    else if ("max" in rule) ok = typeof actual === "number" && actual <= rule.max;
    else if ("truthy" in rule) ok = Boolean(actual) === Boolean(rule.truthy);
    else if ("oneOf" in rule) ok = rule.oneOf.some((v) => JSON.stringify(v) === JSON.stringify(actual));
    else throw new RangeError(`expect["${path}"] needs eq, min, max, truthy or oneOf`);
    return { path, rule, actual: actual === undefined ? null : actual, ok };
  });
}

/** Cases matching --only plus the references they compare to, references first. Validates names and references. */
export function selectCases(cases, only = []) {
  const names = new Set();
  for (const c of cases) {
    if (!c.name || !c.query) throw new RangeError(`a case needs "name" and "query": ${JSON.stringify(c)}`);
    if (names.has(c.name)) throw new RangeError(`duplicate case ${c.name}`);
    names.add(c.name);
  }
  for (const c of cases) if (c.pixels?.compareTo && !names.has(c.pixels.compareTo)) throw new RangeError(`${c.name} compares to unknown case ${c.pixels.compareTo}`);
  const wanted = only.length === 0 ? cases : cases.filter((c) => only.some((part) => c.name.includes(part)));
  const needed = new Set(wanted.map((c) => c.name));
  for (const c of wanted) if (c.pixels?.compareTo) needed.add(c.pixels.compareTo);
  const picked = cases.filter((c) => needed.has(c.name));
  return [...picked.filter((c) => c.pixels === "reference"), ...picked.filter((c) => c.pixels !== "reference")];
}

/**
 * The PRD rule for making "sobol" the default: on all three scenes on both backends, its error is no higher than random's
 * at 16, 64 and 256 samples, and its time per frame is within 5%. Time is judged at 256 samples: a 16-sample run is only
 * four frames, too few to resolve 5%. Rows: { scene, backend, sampler, spp, rmsLinear, msPerFrame }.
 */
export function samplerVerdict(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.scene}|${row.backend}|${row.spp}`;
    if (!groups.has(key)) groups.set(key, {});
    groups.get(key)[row.sampler] = row;
  }
  const comparisons = [...groups].map(([key, pair]) => {
    const [scene, backend, spp] = key.split("|");
    if (!pair.random || !pair.sobol) return { scene, backend, spp: Number(spp), complete: false };
    const errorRatio = pair.sobol.rmsLinear / pair.random.rmsLinear;
    const timeRatio = pair.sobol.msPerFrame / pair.random.msPerFrame;
    return {
      scene, backend, spp: Number(spp), complete: true, rmsLinear: { random: pair.random.rmsLinear, sobol: pair.sobol.rmsLinear },
      msPerFrame: { random: pair.random.msPerFrame, sobol: pair.sobol.msPerFrame }, errorRatio, timeRatio,
      sobolNoWorse: errorRatio <= 1, timeWithin5Percent: timeRatio <= 1.05
    };
  });
  const scenes = [...new Set(comparisons.map((c) => c.scene))];
  const covered = scenes.length >= 3 && scenes.every((scene) => BACKENDS.every((backend) => [16, 64, 256].every((spp) =>
    comparisons.some((c) => c.complete && c.scene === scene && c.backend === backend && c.spp === spp))));
  const flipDefault = covered && comparisons.every((c) => c.complete && c.sobolNoWorse && (c.spp !== 256 || c.timeWithin5Percent));
  return {
    comparisons, coveredScenesBackendsAndCounts: covered, flipDefault,
    rule: "sobol becomes the default only if its RMS error is no higher than random's at 16, 64 and 256 samples on all three scenes on both backends, and its frame time (judged at 256 samples) is within 5%"
  };
}

/** The summary JSON, in the shape of evidence/gpu-verify/6.5.0/summary.json. */
export function buildSummary({ results, capturedOn, measurements = [], startedAt, finishedAt, note }) {
  const lanes = {};
  for (const r of results) {
    lanes[r.lane] ??= { cases: 0, passed: 0 };
    lanes[r.lane].cases += 1;
    if (r.passed) lanes[r.lane].passed += 1;
  }
  const failed = results.filter((r) => !r.passed).map((r) => ({ case: r.id, reasons: r.reasons }));
  return {
    schema: "aura3d.gpu-verify-summary/1",
    statusDate: (finishedAt ?? new Date().toISOString()).slice(0, 10),
    capturedOn,
    passedMeans: "automatic checks passed (ready, requested backend active, no errors, every expect rule held); the images still need review against each case's mustShow",
    note: note ?? "Captured from source builds of the verify routes by tools/real-gpu/verify-features.mjs.",
    lanes,
    total: { cases: results.length, passed: results.length - failed.length },
    notPassed: { failed, awaitingRecapture: [] },
    measurements,
    startedAt,
    finishedAt
  };
}

/* ------------------------------------------------------------------------- */
/* Browser                                                                   */
/* ------------------------------------------------------------------------- */

const ADAPTER_PROBE = `(async () => {
  if (!navigator.gpu) return { available: false, reason: "navigator.gpu is missing" };
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return { available: false, reason: "requestAdapter returned null" };
  const info = adapter.info ?? {};
  return { available: true, vendor: info.vendor ?? "", architecture: info.architecture ?? "", device: info.device ?? "", description: info.description ?? "",
    isFallbackAdapter: Boolean(info.isFallbackAdapter ?? adapter.isFallbackAdapter), features: [...adapter.features].sort() };
})()`;

export function gpuFlags(extra = [], os = platform()) {
  const base = ["--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--enable-unsafe-webgpu"];
  const native = os === "darwin" ? ["--use-angle=metal"] : os === "linux" ? ["--use-angle=vulkan", "--enable-features=Vulkan", "--disable-vulkan-surface"] : [];
  return [...base, ...native, ...extra];
}

async function evaluate(tab, expression, awaitPromise = false, timeoutMs = 60_000) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms: ${expression.slice(0, 80)}`)), timeoutMs); });
  try { return await Promise.race([tab.evalJs(expression, { awaitPromise }), timeout]); }
  finally { clearTimeout(timer); }
}

/**
 * Whether a page can be read. The engine marks the page ready at its first complete frame, long before a scripted case
 * ends, so a case whose `__diag()` has a `done` field is finished only when that is true.
 */
export function caseSettled(state) {
  if (state?.ready === "error") return "error";
  return state?.ready === "true" && state.done !== false ? "true" : null;
}

async function waitForReady(tab, timeoutMs) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const state = caseSettled(await evaluate(tab, "({ ready: document.body?.dataset?.aura3dReady ?? null, done: window.__diag?.()?.done ?? null })").catch(() => null));
    if (state) return state;
    if (Date.now() > until) return "timeout";
    await sleep(500);
  }
}

/** Serve a route's dist under /<route>/ on 127.0.0.1 (the pages use relative asset URLs). */
async function serveRoute(dist, route) {
  const root = normalize(dist);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (!path.startsWith(`/${route}/`)) { res.writeHead(404).end(); return; }
    let file = normalize(join(root, path.slice(route.length + 2) || "index.html"));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && !extname(file)) file = join(file, "index.html");
    if (!existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections?.(); } };
}

async function runCase(cdp, origin, route, c, backend, outDir) {
  const [width, height] = c.size ?? [1280, 720];
  const tab = await openPage(cdp, { width, height });
  const id = `${c.name}_${backend}`;
  const url = `${origin}/${route}/${c.query}${c.query.includes("?") ? "&" : "?"}backend=${backend}`;
  const timeoutMs = c.timeoutMs ?? 180_000;
  const record = { id, case: c.name, lane: c.lane, backend, url, shots: [], mustShow: c.mustShow ?? [] };
  try {
    await tab.cmd("Page.navigate", { url });
    record.ready = await waitForReady(tab, timeoutMs);
    record.v = await evaluate(tab, "window.__v ?? null").catch((e) => `unreadable: ${e.message}`);
    const shot = async (label) => {
      const file = join(outDir, "shots", `${id}${label}.png`);
      writeFileSync(file, await tab.shot("png"));
      record.shots.push(file);
    };
    await shot("");
    if (record.ready === "true" && c.sequence) {
      record.sequence = [];
      for (const seconds of c.sequence) {
        const diag = await evaluate(tab, `window.__stepTo(${Number(seconds)})`, true, timeoutMs);
        await shot(`-t${Number(seconds).toFixed(2)}s`);
        record.sequence.push({ seconds, sim: diag?.sim ?? null });
      }
    }
    record.diag = await evaluate(tab, "window.__diag ? window.__diag() : null").catch((e) => ({ unreadable: e.message }));
    if (record.ready === "true" && c.pixels) {
      record.pixels = [];
      for (let i = 0; ; i++) {
        const capture = await evaluate(tab, `window.__ptPixels ? window.__ptPixels(${i}) : null`);
        if (!capture) break;
        const { base64, ...rest } = capture;
        record.pixels.push({ ...rest, bytes: Buffer.from(base64, "base64") });
      }
    }
  } catch (error) {
    record.runnerError = String(error?.stack ?? error);
  } finally {
    const diagnostics = pageDiagnostics(cdp, tab.sessionId);
    record.consoleErrors = [...diagnostics.consoleAll.filter((m) => m.type === "error").map((m) => m.text), ...diagnostics.logAll.filter((m) => m.level === "error").map((m) => m.text)].slice(0, 50);
    record.exceptions = diagnostics.exceptions.slice(0, 20);
    record.netFailures = diagnostics.netFailures.slice(0, 20);
    await tab.closeTab();
  }
  const diag = record.diag ?? {};
  record.fallback = { backendSelection: diag.backendSelection ?? null, warnings: (diag.warnings ?? []).filter((w) => /FALLBACK/.test(w)) };
  record.checks = checkExpectations(diag, { ...c.expect, ...c.expectOn?.[backend] });
  const reasons = [];
  if (backend === "webgpu" && record.fallback.warnings.some((w) => w.startsWith("PHYSICS_FX_"))) reasons.push(`solver fallback: ${record.fallback.warnings.join(" | ")}`);
  if (record.ready !== "true") reasons.push(`ready=${record.ready}`);
  if (record.runnerError) reasons.push(`runner: ${record.runnerError.split("\n")[0]}`);
  if (diag.backend !== backend) reasons.push(`diag.backend=${diag.backend ?? "missing"}`);
  if (diag.error) reasons.push(`case error: ${String(diag.error).split("\n")[0]}`);
  if ((diag.errors ?? []).length) reasons.push(`diag.errors: ${diag.errors.slice(0, 3).join(" | ")}`);
  if (record.exceptions.length) reasons.push(`page exceptions: ${record.exceptions.length}`);
  for (const check of record.checks) if (!check.ok) reasons.push(`expect ${check.path} ${JSON.stringify(check.rule)} got ${JSON.stringify(check.actual)}`);
  record.reasons = reasons;
  record.passed = reasons.length === 0;
  return record;
}

/** RMS of every captured run against the reference, averaged over the runs. */
export function comparePixels(runs, reference) {
  const errors = runs.map((p) => {
    if (p.width !== reference.width || p.height !== reference.height) throw new RangeError(`a ${p.width}x${p.height} run against a ${reference.width}x${reference.height} reference`);
    return { seedIndex: p.seedIndex, ...rmsError(p.bytes, reference.bytes) };
  });
  const mean = (key) => errors.reduce((sum, e) => sum + e[key], 0) / errors.length;
  return { runs: errors, rmsDisplay: mean("display"), rmsLinear: mean("linear") };
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2), process.env); }
  catch (error) { console.error(String(error.message)); process.exit(2); }
  if (args.help) {
    const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n");
    console.log(lines.slice(1, lines.findIndex((l) => l.startsWith("import "))).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    return;
  }
  if (!args.chrome) { console.error("Pass --chrome PATH or set CHROME_PATH: this runner has no default browser."); process.exit(2); }
  const routes = args.routes.map((route) => {
    const dir = join(repoRoot, "examples", route);
    const dist = join(dir, "dist"), list = join(dir, "verify-cases.json");
    if (!existsSync(join(dist, "index.html"))) { console.error(`${route}: build it first (pnpm exec vite build --config examples/${route}/vite.config.ts)`); process.exit(2); }
    if (!existsSync(list)) { console.error(`${route}: ${list} is missing`); process.exit(2); }
    const file = JSON.parse(readFileSync(list, "utf8"));
    return { route, dist, cases: selectCases(file.cases.map((c) => ({ lane: file.lane, ...c })), args.only) };
  });
  if (routes.every(({ cases }) => cases.length === 0)) { console.error("No case matches --only."); process.exit(2); }
  const outDir = resolve(args.out ?? join("evidence", "gpu-verify", `features-${new Date().toISOString().slice(0, 10)}`));
  mkdirSync(join(outDir, "shots"), { recursive: true });
  mkdirSync(join(outDir, "cases"), { recursive: true });
  const startedAt = new Date().toISOString();

  const flags = gpuFlags(args.chromeFlags);
  const browser = await launchHeadlessChrome({ chrome: args.chrome, width: 1280, height: 720, extraArgs: flags });
  const servers = [];
  const cleanup = () => { browser.kill(); for (const s of servers) s.close(); };
  process.on("exit", cleanup);
  process.on("SIGINT", () => process.exit(130));
  process.on("SIGTERM", () => process.exit(143));
  const cdp = await connectCdp(browser.wsUrl);
  const version = await cdp.send("Browser.getVersion");

  // Probe the GPU before any case runs, on a loopback page: about:blank is not a secure context and has no navigator.gpu.
  const blank = createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>GPU probe</title>"); });
  await new Promise((done) => blank.listen(0, "127.0.0.1", done));
  servers.push({ close: () => { blank.close(); blank.closeAllConnections?.(); } });
  const probe = await openPage(cdp, { width: 320, height: 200 });
  await probe.cmd("Page.navigate", { url: `http://127.0.0.1:${blank.address().port}/` });
  for (let i = 0; i < 50 && !(await probe.evalJs("location.protocol === 'http:' && document.readyState === 'complete'").catch(() => false)); i++) await sleep(100);
  const webglRenderer = await probe.evalJs(RENDERER_PROBE);
  const webgpu = await probe.evalJs(ADAPTER_PROBE, { awaitPromise: true });
  await probe.closeTab();
  console.log(`WebGL2: ${webglRenderer}`);
  console.log(`WebGPU: ${webgpu.available ? `${webgpu.vendor} ${webgpu.architecture} ${webgpu.description} fallback=${webgpu.isFallbackAdapter}` : webgpu.reason}`);
  const software = softwareRendererReason({ webglRenderer, webgpu });
  if (software) {
    console.error(`REFUSING: ${software}. Run this on a machine with a real GPU.`);
    writeFileSync(join(outDir, "refused.json"), JSON.stringify({ refused: software, webglRenderer, webgpu, browser: version.product }, null, 2) + "\n");
    cdp.close();
    process.exit(3);
  }
  if (args.backends.includes("webgpu") && !webgpu.available) console.warn(`WebGPU is unavailable (${webgpu.reason}); webgpu cases will fail.`);

  const results = [], references = new Map(), samplerRows = [], measurements = [];
  for (const { route, dist, cases } of routes) {
    const server = await serveRoute(dist, route);
    servers.push(server);
    for (const c of cases) for (const backend of c.backends ?? args.backends) {
      if (!args.backends.includes(backend)) continue;
      process.stdout.write(`== ${c.name} ${backend} ... `);
      const started = Date.now();
      const record = await runCase(cdp, server.origin, route, c, backend, outDir);
      if (c.pixels === "reference" && record.pixels?.length) references.set(`${c.name}|${backend}`, { ...record.pixels[0] }); // a copy: the record drops its bytes below
      if (c.pixels?.compareTo && record.passed) {
        const reference = references.get(`${c.pixels.compareTo}|${backend}`);
        if (!reference) { record.passed = false; record.reasons.push(`no reference pixels from ${c.pixels.compareTo} on ${backend}`); }
        else if (!record.pixels?.length) { record.passed = false; record.reasons.push("the page returned no pixels"); }
        else {
          try {
            record.rms = comparePixels(record.pixels, reference);
            const runs = record.diag?.runs ?? [];
            const msPerFrame = runs.reduce((sum, r) => sum + r.msPerFrame, 0) / Math.max(1, runs.length);
            const row = { scene: record.diag?.case, backend, sampler: record.diag?.sampler, spp: record.diag?.samplesPerPixel, rmsLinear: record.rms.rmsLinear, rmsDisplay: record.rms.rmsDisplay, msPerFrame };
            samplerRows.push(row);
            measurements.push({ case: record.id, compared: record.diag?.compared, seeds: record.rms.runs.length, ...row });
          } catch (error) { record.passed = false; record.reasons.push(String(error.message)); }
        }
      }
      if (record.diag?.measurement) measurements.push({ case: record.id, ...record.diag.measurement });
      for (const p of record.pixels ?? []) delete p.bytes;
      record.seconds = Math.round((Date.now() - started) / 100) / 10;
      writeFileSync(join(outDir, "cases", `${record.id}.json`), JSON.stringify(record, null, 2) + "\n");
      results.push(record);
      console.log(record.passed ? `ok (${record.seconds} s)` : `FAILED: ${record.reasons.join("; ")}`);
    }
  }
  for (const backend of args.backends) {
    const [on, off] = ["mpm-wheel", "mpm-wheel-off"].map((name) => results.find((r) => r.case === name && r.backend === backend)?.diag?.measurement);
    if (on && off) measurements.push({ case: `mpm-wheel-collider-cost_${backend}`, stepToReadbackMsMedian: { collidersOn: on.stepToReadbackMs?.median, collidersOff: off.stepToReadbackMs?.median }, frameIntervalMsMedian: { collidersOn: on.frameTime?.frameIntervalMs?.median, collidersOff: off.frameTime?.frameIntervalMs?.median } });
  }
  if (samplerRows.length) measurements.push({ case: "pathtrace-sampler-default", ...samplerVerdict(samplerRows) });
  const capturedOn = {
    machine: `${cpus()[0]?.model ?? "unknown CPU"}, ${cpus().length} cores, ${Math.round(totalmem() / 2 ** 30)} GB, ${platform()} ${release()}`,
    browser: `${version.product}, headless`,
    webglRenderer,
    webgpuAdapter: webgpu,
    chromeFlags: flags,
    backends: args.backends
  };
  const summary = buildSummary({ results, capturedOn, measurements, startedAt, finishedAt: new Date().toISOString() });
  writeFileSync(join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`done: ${summary.total.passed} of ${summary.total.cases} passed; ${join(outDir, "summary.json")}`);
  cdp.close();
  // The browser and the local servers keep the event loop alive, and both are only stopped on exit.
  process.exit(summary.total.passed === summary.total.cases ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
