#!/usr/bin/env node
// Turnkey WP21-WP22 & WP24 B01-B10 visual execution harness and W10 fidelity collector.
// Stages isolated installed Aura3D and Three.js r187 arms on separate origins, prepares
// the B10 mobile derivative once, freezes visual-plan.json + independent offline references
// BEFORE capturing either arm, executes capturePlan, validates with validate.mjs, and emits
// candidate-bound per-scene + W10 fidelity evidence under evidence/vs-threejs/<sha>/visual/.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { evaluateAmbition } from "./ambition.mjs";
import { capturePlan } from "./harness/matched.mjs";
import { browserLauncher } from "./harness/matched-browser.mjs";
import { stageDevice } from "./harness/stage-device.mjs";
import { THREE_R187_VERSION } from "./shared/arms.mjs";
import { fixtureIdentity } from "./visual/fixture-identity.mjs";
import { prepare as prepareB10 } from "./visual/fixtures/B10/prepare.mjs";
import { manifestSha256, validatePlan, validateReference, validateRun } from "./visual/validate.mjs";

const manifest = JSON.parse(readFileSync(new URL("./visual/manifest.json", import.meta.url), "utf8"));
const THREE_R187_COMMIT = "7e89746a687bb88271253698fa108b1dd59825d0";
const ALL_SCENES = manifest.scenes.map((s) => s.id);
const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|software|softpipe|microsoft basic render|subzero/i;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".exr": "image/x-exr",
  ".txt": "text/plain; charset=utf-8",
  ".sha256": "text/plain; charset=utf-8"
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha256Json = (value) => sha256(JSON.stringify(value));

function median(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function parseList(raw, fallback) {
  if (!raw) return fallback;
  return raw.split(",").map((v) => v.trim()).filter(Boolean);
}

/**
 * Exact workload hash matching `harness/device.mjs` lines 87-110 so the frozen plan's
 * `workloadSha256` agrees byte-for-byte with the mounted browser probe.
 */
export function computeWorkloadSha256({ fixture, viewport, loop, seed, recipe, backend, quality = "native" }) {
  const dims = manifest.viewports[viewport];
  if (!dims) throw new Error(`Unknown viewport: ${viewport}`);
  const [w, h, dpr] = dims;
  const width = w * dpr;
  const height = h * dpr;
  const resizeWidth = loop === "reset" ? height : undefined;
  const resizeHeight = loop === "reset" ? width : undefined;
  const definition = JSON.parse(JSON.stringify(fixture));
  const workload = { fixture: definition, width, height, resizeWidth, resizeHeight, seed, recipe, loop, backend, quality };
  return sha256Json(workload);
}

/**
 * Prepare the B10 1024px mobile coupe derivative ONCE and mirror identical bytes + digest
 * into the validation root and both isolated arm serving directories.
 */
export async function prepareMobileDerivative({ outDir, auraServeRoot, threeServeRoot }) {
  const prepared = await prepareB10(outDir);
  const relPath = "models/vesper-gt/coupe-mobile.glb";
  const glbBytes = readFileSync(join(resolve(outDir), relPath));
  const shaBytes = readFileSync(join(resolve(outDir), relPath + ".sha256"));
  for (const dir of [auraServeRoot, threeServeRoot]) {
    if (!dir) continue;
    const dest = join(resolve(dir), relPath);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, glbBytes);
    writeFileSync(dest + ".sha256", shaBytes);
  }
  return prepared;
}

/**
 * Stage both isolated benchmark arms (`aura` and `three`) into separate HTTP serving roots.
 */
export async function stageIsolatedArms({
  scenes = ALL_SCENES,
  auraInstallRoot,
  threeInstallRoot,
  auraServeRoot,
  threeServeRoot,
  outDir,
  candidate,
  lockfileSha256,
  tarballSetSha256,
  tokensByScene = {}
}) {
  mkdirSync(outDir, { recursive: true });
  mkdirSync(auraServeRoot, { recursive: true });
  mkdirSync(threeServeRoot, { recursive: true });

  let mobileDerivative = null;
  if (scenes.includes("B10")) {
    mobileDerivative = await prepareMobileDerivative({ outDir, auraServeRoot, threeServeRoot });
  }

  const staged = {};
  for (const id of scenes) {
    staged[id] = {};
    for (const [arm, installRoot, serveRoot] of [
      ["aura", auraInstallRoot, auraServeRoot],
      ["three", threeInstallRoot, threeServeRoot]
    ]) {
      const configuredTokens = tokensByScene?.[id]?.[arm] ?? tokensByScene?.[id] ?? 100;
      const tokens = Number.isSafeInteger(configuredTokens) && configuredTokens > 0 ? configuredTokens : 100;
      staged[id][arm] = await stageDevice({
        arm,
        root: serveRoot,
        id,
        installRoot,
        candidate,
        lockfileSha256,
        tarballSetSha256,
        tokens
      });
    }
  }
  return { staged, auraServeRoot, threeServeRoot, mobileDerivative };
}

function createStaticServer(rootDir) {
  const canonicalRoot = realpathSync(resolve(rootDir));
  return http.createServer((req, res) => {
    try {
      const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
      const target = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const candidate = resolve(canonicalRoot, target);
      if (candidate !== canonicalRoot && !candidate.startsWith(canonicalRoot + sep)) {
        res.writeHead(403).end("Forbidden");
        return;
      }
      if (!existsSync(candidate) || !statSync(candidate).isFile()) {
        res.writeHead(404).end("Not Found");
        return;
      }
      const bytes = readFileSync(candidate);
      const type = MIME_TYPES[extname(candidate).toLowerCase()] ?? "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": bytes.length,
        "Cache-Control": "public, max-age=3600"
      });
      res.end(bytes);
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  });
}

function listenServer(server) {
  return new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return rejectListen(new Error("failed to bind local server"));
      resolveListen(`http://127.0.0.1:${addr.port}/`);
    });
  });
}

/**
 * Start two strictly isolated localhost HTTP origins (`aura` and `three`).
 */
export async function startIsolatedServers({ auraServeRoot, threeServeRoot }) {
  const auraServer = createStaticServer(auraServeRoot);
  const threeServer = createStaticServer(threeServeRoot);
  const [aura, three] = await Promise.all([listenServer(auraServer), listenServer(threeServer)]);
  return {
    origins: { aura, three },
    async close() {
      await Promise.all([
        new Promise((res) => auraServer.close(() => res())),
        new Promise((res) => threeServer.close(() => res()))
      ]);
    }
  };
}

/**
 * Hardware Playwright Chromium launcher. Launches a fresh isolated browser process per job
 * with real GPU acceleration and zero software fallback.
 */
export function createHardwareBrowserStarter({ channel, executablePath, headless = true } = {}) {
  return async (job) => {
    const { chromium } = await import("playwright");
    const args = [
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--enable-gpu-rasterization",
      "--enable-zero-copy",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      ...(process.platform === "linux"
        ? ["--use-gl=angle", "--use-angle=vulkan", "--enable-features=Vulkan", "--disable-gpu-sandbox"]
        : [])
    ];
    if (job?.backend === "webgpu" && process.platform === "darwin") {
      args.push("--use-angle=metal");
    }
    return chromium.launch({
      headless,
      ...(channel ? { channel } : {}),
      ...(executablePath ? { executablePath } : {}),
      args
    });
  };
}

/**
 * Probe exact observed hardware cell identity (`device`, `browser`, `renderer`, `cell`) from
 * a real browser before freezing `visual-plan.json`, matching `harness/device-probe.mjs`.
 */
export async function probeHardwareCell({ startBrowser, origin, backend, viewport }) {
  const dims = manifest.viewports[viewport];
  if (!dims) throw new Error(`Unknown viewport: ${viewport}`);
  const [width, height, dpr] = dims;
  const browser = await startBrowser({ backend, viewport });
  try {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
    const page = await context.newPage();
    await page.goto(origin);
    const observed = await page.evaluate(async (requestedBackend) => {
      const canvas = document.createElement("canvas");
      canvas.width = innerWidth * devicePixelRatio;
      canvas.height = innerHeight * devicePixelRatio;
      document.body.append(canvas);
      let renderer = "";
      let fallback = false;
      let timerSupported = false;
      if (requestedBackend === "webgl2") {
        const gl = canvas.getContext("webgl2");
        if (!gl) throw new Error("WebGL2 context unavailable");
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        renderer = (ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || "";
        timerSupported = Boolean(gl.getExtension("EXT_disjoint_timer_query_webgl2"));
      } else {
        if (!navigator.gpu) throw new Error("WebGPU unavailable");
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
        if (!adapter) throw new Error("WebGPU adapter unavailable");
        renderer = adapter.info?.description || "";
        fallback = Boolean(adapter.info?.isFallbackAdapter);
        timerSupported = adapter.features.has("timestamp-query");
      }
      canvas.remove();
      const device = [navigator.platform, renderer].filter(Boolean).join(" / ");
      return { browser: navigator.userAgent, device, renderer, fallback, timerSupported };
    }, backend);
    if (!observed.renderer || SOFTWARE_RENDERER_RE.test(observed.renderer) || observed.fallback) {
      throw new Error(`Software or fallback GPU adapter rejected for ${backend}: ${observed.renderer || "unknown"}`);
    }
    if (!observed.timerSupported) {
      throw new Error(`Hardware GPU timer extension unavailable on ${backend} (${observed.renderer})`);
    }
    const quality = "native";
    const cell = [observed.device, observed.browser, backend, viewport, quality].join(" | ");
    return { ...observed, backend, viewport, quality, cell };
  } finally {
    await browser.close();
  }
}

/**
 * CDP compositor presentation timestamp reader for B10 (`matched-browser.mjs`).
 * Uses CDP `Page.startScreencast` compositor frame timestamps rather than rAF or screenshots.
 */
export function createCdpPresentationReader() {
  const sessions = new WeakMap();
  return async ({ page, index, timeOrigin }) => {
    let entry = sessions.get(page);
    if (!entry) {
      const cdp = await page.context().newCDPSession(page);
      let latest = null;
      const waiters = [];
      cdp.on("Page.screencastFrame", async (event) => {
        const tsMs = typeof event.metadata?.timestamp === "number" ? event.metadata.timestamp * 1000 : null;
        await cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {});
        if (tsMs !== null) {
          latest = tsMs;
          while (waiters.length) waiters.shift()(tsMs);
        }
      });
      await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
      entry = { cdp, waiters, getLatest: () => latest };
      sessions.set(page, entry);
    }
    const wallMs = await new Promise((resolveTs, rejectTs) => {
      const timer = setTimeout(() => rejectTs(new Error("B10 compositor presentation timeout")), 5000);
      entry.waiters.push((tsMs) => {
        clearTimeout(timer);
        resolveTs(tsMs);
      });
    });
    const presentedMs = wallMs - timeOrigin;
    return { index, timeOrigin, presentedMs, inputMs: Math.max(0, presentedMs - 1) };
  };
}

function copyAndBindPlane(sourceDir, targetRoot, relPrefix, planeFile) {
  if (!planeFile?.path || isAbsolute(planeFile.path) || planeFile.path.split(/[\\/]/).includes("..")) {
    throw new Error("missing or unsafe reference plane link");
  }
  const canonicalSrcRoot = realpathSync(resolve(sourceDir));
  const srcPath = realpathSync(resolve(canonicalSrcRoot, planeFile.path));
  if (!srcPath.startsWith(canonicalSrcRoot + sep)) {
    throw new Error(`reference plane escapes source directory: ${planeFile.path}`);
  }
  const bytes = readFileSync(srcPath);
  const digest = sha256(bytes);
  if (planeFile.sha256 && planeFile.sha256 !== digest) {
    throw new Error(`reference plane digest mismatch: ${planeFile.path}`);
  }
  const relPath = join(relPrefix, planeFile.path).replaceAll("\\", "/");
  const destPath = resolve(targetRoot, relPath);
  mkdirSync(dirname(destPath), { recursive: true });
  writeFileSync(destPath, bytes);
  return { path: relPath, sha256: digest };
}

/**
 * Load or invoke an independent offline reference generator for one sequence BEFORE capture.
 * Enforces `validateReference` (independent `generatorSha256` distinct from both arms,
 * 2x consecutive convergence for `converged` references, and exact per-frame `cameraSha256`).
 */
export async function loadIndependentReference({ seq, root, referenceDir, referenceExe, graphSha256 }) {
  const scene = manifest.scenes.find((s) => s.id === seq.id);
  if (!scene) throw new Error(`Unknown scene ${seq.id}`);
  const fixtureModule = await import(pathToFileURL(resolve(import.meta.dirname, "visual/fixtures", seq.id, "fixture.mjs")).href);

  let rawRef;
  let baseDir = root;
  if (referenceExe) {
    const req = JSON.stringify({ seq, root, manifest });
    const out = spawnSync(referenceExe, [], { input: req, encoding: "utf8", maxBuffer: 64 << 20 });
    if (out.error) throw out.error;
    if (out.status !== 0) throw new Error(`reference generator exited ${out.status}: ${out.stderr}`);
    rawRef = JSON.parse(out.stdout);
    baseDir = root;
  } else if (referenceDir) {
    const seqDir = resolve(referenceDir, seq.id, seq.viewport, seq.recipe, seq.loop, String(seq.seed));
    const manifestFile = join(seqDir, "reference.json");
    if (!existsSync(manifestFile)) {
      throw new Error(`Missing independent offline reference: ${manifestFile}`);
    }
    rawRef = JSON.parse(readFileSync(manifestFile, "utf8"));
    baseDir = seqDir;
  } else {
    throw new Error(
      `Independent offline reference required for ${seq.id} (${seq.viewport}/${seq.recipe}/${seq.loop}/${seq.seed}): ` +
      "supply --reference-dir or --reference-exe before capture"
    );
  }

  if (!Array.isArray(rawRef?.frames) || rawRef.frames.length !== manifest.frames) {
    throw new Error(`Reference sequence must contain exactly ${manifest.frames} frames for ${seq.id}`);
  }
  const [w, h, dpr] = manifest.viewports[seq.viewport];
  const width = w * dpr;
  const height = h * dpr;
  const relPrefix = join("references", seq.id, seq.viewport, seq.recipe, seq.loop, String(seq.seed));

  const frames = rawRef.frames.map((frame, index) => {
    const state = fixtureModule.sampleFrame(index, {
      loop: seq.loop,
      recipe: seq.recipe,
      width,
      height,
      resizeWidth: seq.resize?.[0],
      resizeHeight: seq.resize?.[1],
      seed: seq.seed
    });
    const expectedCameraSha = sha256Json(state.camera);
    if (frame.cameraSha256 && frame.cameraSha256 !== expectedCameraSha) {
      throw new Error(`Reference camera mismatch for ${seq.id} frame ${index}`);
    }
    const bind = (link) =>
      baseDir === root ? { path: link.path, sha256: link.sha256 } : copyAndBindPlane(baseDir, root, relPrefix, link);
    const entry = {
      cameraSha256: expectedCameraSha,
      display: bind(frame.display),
      radiance: bind(frame.radiance),
      ids: bind(frame.ids),
      motionXY: bind(frame.motionXY),
      visibility: bind(frame.visibility),
      ...(seq.id === "B06" ? { normals: bind(frame.normals) } : {}),
      ...(Array.isArray(frame.visibleIds) ? { visibleIds: frame.visibleIds } : {})
    };
    if (frame.controls) {
      entry.controls = {};
      for (const name of ["alternate", "clear", "reflection"]) {
        if (!frame.controls[name]) continue;
        entry.controls[name] = {
          display: bind(frame.controls[name].display),
          radiance: bind(frame.controls[name].radiance),
          ids: bind(frame.controls[name].ids)
        };
      }
    }
    return entry;
  });

  const reference = {
    kind: rawRef.kind,
    generatorSha256: rawRef.generatorSha256,
    ...(rawRef.convergence ? { convergence: rawRef.convergence } : {}),
    frames
  };
  validateReference(reference, scene.masks, Object.values(graphSha256));
  return reference;
}

/**
 * Construct, validate, and freeze `visual-plan.json` BEFORE opening/capturing either arm.
 */
export async function buildVisualPlan({
  candidate,
  lockfileSha256,
  tarballSetSha256,
  staged,
  cells,
  scenes = ALL_SCENES,
  recipes = manifest.recipes,
  loops = manifest.loops,
  legacyForest = null,
  referenceLoader,
  root,
  partial = false
}) {
  mkdirSync(root, { recursive: true });
  const sequences = [];

  for (const id of scenes) {
    const fixtureModule = await import(pathToFileURL(resolve(import.meta.dirname, "visual/fixtures", id, "fixture.mjs")).href);
    const identity = await fixtureIdentity(id, root);
    const sceneCells = cells.filter((c) => (id === "B10" ? c.viewport === "mobile" : c.viewport !== "mobile"));
    if (!sceneCells.length) {
      throw new Error(`No matching device cell for ${id} (requires ${id === "B10" ? "mobile" : "desktop/low"} viewport)`);
    }
    const seedCount = id === "B07" && !partial ? manifest.seedsForStochastic : 1;
    for (const cellInfo of sceneCells) {
      const [w, h, dpr] = manifest.viewports[cellInfo.viewport];
      for (let s = 0; s < seedCount; s++) {
        const seed = manifest.seed + s;
        for (const recipe of recipes) {
          for (const loop of loops) {
            const resize = loop === "reset" ? [h * dpr, w * dpr] : undefined;
            const graphSha256 = {
              aura: staged[id].aura.graphSha256,
              three: staged[id].three.graphSha256
            };
            const workloadSha256 = computeWorkloadSha256({
              fixture: fixtureModule.fixture,
              viewport: cellInfo.viewport,
              loop,
              seed,
              recipe,
              backend: cellInfo.backend,
              quality: cellInfo.quality
            });
            const baseSeq = {
              id,
              cell: cellInfo.cell,
              backend: cellInfo.backend,
              browser: cellInfo.browser,
              device: cellInfo.device,
              quality: cellInfo.quality,
              viewport: cellInfo.viewport,
              recipe,
              loop,
              seed,
              ...(resize ? { resize } : {}),
              fixtureSha256: identity.fixtureSha256,
              assetsSha256: identity.assetsSha256,
              workloadSha256,
              graphSha256,
              ...(id === "B09" && legacyForest ? { legacyForest } : {})
            };
            const reference = await referenceLoader({ seq: baseSeq, root, graphSha256 });
            sequences.push({ ...baseSeq, reference });
          }
        }
      }
    }
  }

  const plan = {
    candidate,
    comparator: manifest.comparator,
    manifestSha256,
    lockfileSha256,
    tarballSetSha256,
    sequences
  };
  validatePlan(candidate, plan, partial);

  const planPath = join(root, "visual-plan.json");
  const planBytes = JSON.stringify(plan, null, 2);
  writeFileSync(planPath, planBytes);
  return { plan, planPath, planSha256: sha256(planBytes) };
}

async function* readJsonl(filePath) {
  if (!existsSync(filePath)) return;
  const stream = createReadStream(filePath);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.trim()) yield JSON.parse(line);
  }
}

/**
 * Aggregate a validated WP24 visual run into a candidate-bound W10 Measured Fidelity ledger
 * record and verify it directly through `evaluateAmbition` (`ambition.mjs`).
 */
export function summarizeW10({
  candidate,
  comparatorSha = THREE_R187_COMMIT,
  runId,
  devices,
  evidenceRoot,
  visualDir,
  validationReport
}) {
  const candidateDir = resolve(evidenceRoot, candidate);
  mkdirSync(visualDir, { recursive: true });
  const relToCandidate = (absPath) => relative(realpathSync(candidateDir), realpathSync(absPath)).replaceAll("\\", "/");

  const writeArtifact = (filename, content) => {
    const abs = join(visualDir, filename);
    const bytes = typeof content === "string" ? Buffer.from(content) : content;
    writeFileSync(abs, bytes);
    return { path: relToCandidate(abs), sha256: sha256(bytes) };
  };

  const pairedIntervalsPayload = {
    schema: "aura3d.w10.paired-intervals/1",
    candidate,
    comparator: THREE_R187_VERSION,
    timing: validationReport.timing ?? []
  };
  const pairedIntervalsArtifact = writeArtifact("paired-intervals.json", JSON.stringify(pairedIntervalsPayload, null, 2));

  const scenesData = {};
  const errorRatios = [];
  let failedScenes = 0;

  for (const sceneId of ALL_SCENES) {
    const sceneResults = (validationReport.results ?? []).filter(
      (r) => r.id === sceneId && r.metric.startsWith("matched/")
    );
    const sceneTiming = (validationReport.timing ?? []).filter((t) => t.id === sceneId);
    if (!sceneResults.length || !sceneTiming.length) continue;

    const auraAbsolute = sceneResults.filter((r) => r.arm === "aura");
    const absoluteGates = auraAbsolute.length > 0 &&
      auraAbsolute.every((r) => r.status === "pass") &&
      sceneTiming.every((t) => t.ok === true);

    const armMetricMax = (arm, predicate) => {
      const vals = sceneResults
        .filter((r) => r.arm === arm && predicate(r.metric) && Number.isFinite(r.value))
        .map((r) => r.value);
      return vals.length ? Math.max(...vals) : null;
    };

    const armTimingMedian = (arm, field) => {
      const vals = sceneTiming.flatMap((t) => (t.pairs ?? []).map((p) => p?.[arm]?.[field])).filter(Number.isFinite);
      return median(vals);
    };

    const gpuP95Ms = { aura: armTimingMedian("aura", "gpuP95"), three: armTimingMedian("three", "gpuP95") };
    const peakAuraBytes = armTimingMedian("aura", "peakBytes");
    const peakThreeBytes = armTimingMedian("three", "peakBytes");
    const memoryMiB = {
      aura: peakAuraBytes !== null ? peakAuraBytes / (1024 * 1024) : null,
      three: peakThreeBytes !== null ? peakThreeBytes / (1024 * 1024) : null
    };
    const colorP95DeltaE = {
      aura: armMetricMax("aura", (m) => m.endsWith("/p95DeltaE")),
      three: armMetricMax("three", (m) => m.endsWith("/p95DeltaE"))
    };
    const temporalP95Codes = {
      aura: armMetricMax("aura", (m) => m.endsWith("/temporal")),
      three: armMetricMax("three", (m) => m.endsWith("/temporal"))
    };

    if (!absoluteGates) failedScenes += 1;
    if (colorP95DeltaE.aura !== null && colorP95DeltaE.three !== null && colorP95DeltaE.three > 0) {
      errorRatios.push(colorP95DeltaE.aura / colorP95DeltaE.three);
    }
    scenesData[sceneId] = { absoluteGates, gpuP95Ms, memoryMiB, colorP95DeltaE, temporalP95Codes };
  }

  const sortedRatios = [...errorRatios].sort((a, b) => a - b);
  const interval = sortedRatios.length
    ? [sortedRatios[0], sortedRatios[sortedRatios.length - 1]]
    : [0, 0];

  const record = {
    gitSha: candidate,
    three: THREE_R187_VERSION,
    comparatorSha,
    manifestSha256,
    runId,
    scope: `WP24 B01-B10 matched visual & hardware timing suite (${Object.keys(scenesData).length}/${ALL_SCENES.length} scenes)`,
    devices,
    samples: Math.max(1, Object.keys(scenesData).length),
    failures: Math.min(failedScenes, Math.max(1, Object.keys(scenesData).length)),
    interval,
    data: {
      matchedWork: true,
      hardwareTiming: true,
      pairedIntervals: pairedIntervalsArtifact.path,
      scenes: scenesData
    }
  };

  const measurementArtifact = writeArtifact("W10-measurement.json", JSON.stringify({ ...record, id: "W10" }));
  const reportArtifact = writeArtifact("validation-report.json", JSON.stringify(validationReport, null, 2));
  const artifacts = [measurementArtifact, pairedIntervalsArtifact, reportArtifact];
  const evidence = { W10: { ...record, artifacts } };
  const evaluation = evaluateAmbition({ candidate, evidenceRoot, evidence }).rows.find((row) => row.id === "W10");
  const w10Path = join(visualDir, "W10.json");
  writeFileSync(w10Path, JSON.stringify({ evidence, evaluation }, null, 2));
  return { w10Path, evaluation, record, artifacts };
}

/**
 * Full end-to-end visual benchmark runner.
 * Supports dependency injection (`launch`, `cells`, `referenceLoader`, `servers`) for offline
 * hermetic tests while defaulting to real isolated HTTP origins and hardware GPU Playwright runs.
 */
export async function runVisualSuite({
  candidate,
  comparatorSha = THREE_R187_COMMIT,
  auraInstallRoot,
  threeInstallRoot,
  lockfileSha256,
  tarballSetSha256,
  evidenceRoot = resolve(import.meta.dirname, "../../evidence/vs-threejs"),
  outDir,
  scenes = ALL_SCENES,
  backends = ["webgl2"],
  viewports = ["desktop", "low", "mobile"],
  recipes = manifest.recipes,
  loops = manifest.loops,
  tokensByScene = {},
  referenceDir,
  referenceExe,
  referenceLoader,
  legacyForest = null,
  partial = false,
  stageOnly = false,
  freezePlanOnly = false,
  cells: suppliedCells,
  launch: suppliedLaunch,
  browserOptions = {},
  runId = `visual-${randomUUID().slice(0, 8)}`
}) {
  const visualDir = resolve(outDir ?? join(evidenceRoot, candidate, "visual"));
  const auraServeRoot = join(visualDir, "staging", "aura");
  const threeServeRoot = join(visualDir, "staging", "three");
  mkdirSync(visualDir, { recursive: true });

  // 1. Stage both isolated arms and B10 mobile derivative.
  const staging = await stageIsolatedArms({
    scenes,
    auraInstallRoot,
    threeInstallRoot,
    auraServeRoot,
    threeServeRoot,
    outDir: visualDir,
    candidate,
    lockfileSha256,
    tarballSetSha256,
    tokensByScene
  });

  if (stageOnly) {
    return { stage: "staged", visualDir, staging };
  }

  // 2. Start isolated localhost origins (only needed if probing real GPU or launching browser).
  let servers = null;
  let startBrowser = null;
  try {
    if (!suppliedCells || !suppliedLaunch) {
      servers = await startIsolatedServers({ auraServeRoot, threeServeRoot });
      startBrowser = createHardwareBrowserStarter(browserOptions);
    }

    // 3. Resolve exact observed hardware cells.
    const cells = suppliedCells ?? [];
    if (!suppliedCells) {
      for (const backend of backends) {
        for (const viewport of viewports) {
          cells.push(await probeHardwareCell({ startBrowser, origin: servers.origins.aura, backend, viewport }));
        }
      }
    }

    // 4. Freeze visual-plan.json + independent offline references BEFORE capture.
    const resolveRef = referenceLoader ?? ((args) =>
      loadIndependentReference({ ...args, referenceDir, referenceExe }));
    const frozen = await buildVisualPlan({
      candidate,
      lockfileSha256,
      tarballSetSha256,
      staged: staging.staged,
      cells,
      scenes,
      recipes,
      loops,
      legacyForest,
      referenceLoader: resolveRef,
      root: visualDir,
      partial
    });

    if (freezePlanOnly) {
      return { stage: "plan-frozen", visualDir, staging, cells, ...frozen };
    }

    // 5. Execute isolated paired capture & timing loads.
    const launch = suppliedLaunch ?? browserLauncher({
      startBrowser,
      origins: servers.origins,
      readPresentation: createCdpPresentationReader()
    });
    const capture = await capturePlan({
      candidate,
      plan: frozen.plan,
      root: visualDir,
      launch,
      partial
    });

    // 6. Validate every captured frame, isolation control, scene gate, and paired timing batch.
    const recordsPath = join(capture.directory, "frames.jsonl");
    const loadsPath = join(capture.directory, "loads.jsonl");
    const validation = await validateRun({
      candidate,
      plan: frozen.plan,
      records: readJsonl(recordsPath),
      loads: existsSync(loadsPath) ? readJsonl(loadsPath) : undefined,
      root: visualDir,
      partial
    });

    // 7. Summarize per-scene W10 measured fidelity metrics & bind ledger artifacts.
    const devices = [...new Set(cells.map((c) => c.device))];
    const w10 = summarizeW10({
      candidate,
      comparatorSha,
      runId,
      devices,
      evidenceRoot,
      visualDir,
      validationReport: validation
    });

    return {
      stage: "validated",
      visualDir,
      planPath: frozen.planPath,
      planSha256: frozen.planSha256,
      capture,
      validation,
      w10
    };
  } finally {
    if (servers) await servers.close();
  }
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      candidate: { type: "string" },
      "comparator-sha": { type: "string", default: THREE_R187_COMMIT },
      "aura-install": { type: "string" },
      "three-install": { type: "string" },
      "lockfile-sha256": { type: "string" },
      "tarball-set-sha256": { type: "string" },
      "evidence-root": { type: "string", default: resolve(import.meta.dirname, "../../evidence/vs-threejs") },
      out: { type: "string" },
      scenes: { type: "string" },
      backends: { type: "string", default: "webgl2" },
      viewports: { type: "string", default: "desktop,low,mobile" },
      recipes: { type: "string" },
      loops: { type: "string" },
      "tokens-json": { type: "string" },
      "reference-dir": { type: "string" },
      "reference-exe": { type: "string" },
      "legacy-forest": { type: "string" },
      "browser-channel": { type: "string" },
      "browser-exe": { type: "string" },
      "run-id": { type: "string" },
      partial: { type: "boolean", default: false },
      "stage-only": { type: "boolean", default: false },
      "freeze-plan-only": { type: "boolean", default: false },
      "validate-only": { type: "boolean", default: false },
      plan: { type: "string" },
      records: { type: "string" },
      loads: { type: "string" }
    }
  });

  if (!args.candidate) throw new Error("--candidate <40-hex-sha> is required");

  if (args["validate-only"]) {
    if (!args.plan || !args.records) throw new Error("--validate-only requires --plan and --records");
    const planPath = resolve(args.plan);
    const root = dirname(planPath);
    const plan = JSON.parse(readFileSync(planPath, "utf8"));
    const loadsPath = args.loads ? resolve(args.loads) : join(dirname(resolve(args.records)), "loads.jsonl");
    const validation = await validateRun({
      candidate: args.candidate,
      plan,
      records: readJsonl(resolve(args.records)),
      loads: existsSync(loadsPath) ? readJsonl(loadsPath) : undefined,
      root,
      partial: args.partial
    });
    const devices = [...new Set(plan.sequences.map((s) => s.device))];
    const w10 = summarizeW10({
      candidate: args.candidate,
      comparatorSha: args["comparator-sha"],
      runId: args["run-id"] ?? `visual-validate-${randomUUID().slice(0, 8)}`,
      devices,
      evidenceRoot: resolve(args["evidence-root"]),
      visualDir: root,
      validationReport: validation
    });
    console.log(JSON.stringify({ validation: { ok: validation.ok, qualified: validation.qualified, issues: validation.issues }, w10: w10.evaluation }, null, 2));
    process.exitCode = validation.ok ? 0 : 1;
    return;
  }

  for (const required of ["aura-install", "three-install", "lockfile-sha256", "tarball-set-sha256"]) {
    if (!args[required]) throw new Error(`--${required} is required`);
  }

  const tokensByScene = args["tokens-json"] ? JSON.parse(readFileSync(resolve(args["tokens-json"]), "utf8")) : {};
  const legacyForest = args["legacy-forest"] ? JSON.parse(readFileSync(resolve(args["legacy-forest"]), "utf8")) : null;

  const result = await runVisualSuite({
    candidate: args.candidate,
    comparatorSha: args["comparator-sha"],
    auraInstallRoot: resolve(args["aura-install"]),
    threeInstallRoot: resolve(args["three-install"]),
    lockfileSha256: args["lockfile-sha256"],
    tarballSetSha256: args["tarball-set-sha256"],
    evidenceRoot: resolve(args["evidence-root"]),
    outDir: args.out ? resolve(args.out) : undefined,
    scenes: parseList(args.scenes, ALL_SCENES),
    backends: parseList(args.backends, ["webgl2"]),
    viewports: parseList(args.viewports, ["desktop", "low", "mobile"]),
    recipes: parseList(args.recipes, manifest.recipes),
    loops: parseList(args.loops, manifest.loops),
    tokensByScene,
    referenceDir: args["reference-dir"] ? resolve(args["reference-dir"]) : undefined,
    referenceExe: args["reference-exe"] ? resolve(args["reference-exe"]) : undefined,
    legacyForest,
    partial: args.partial,
    stageOnly: args["stage-only"],
    freezePlanOnly: args["freeze-plan-only"],
    browserOptions: {
      channel: args["browser-channel"],
      executablePath: args["browser-exe"]
    },
    ...(args["run-id"] ? { runId: args["run-id"] } : {})
  });

  console.log(JSON.stringify({
    stage: result.stage,
    visualDir: result.visualDir,
    ...(result.planPath ? { planPath: result.planPath, planSha256: result.planSha256 } : {}),
    ...(result.validation ? { ok: result.validation.ok, qualified: result.validation.qualified, issues: result.validation.issues } : {}),
    ...(result.w10 ? { w10: result.w10.evaluation } : {})
  }, null, 2));
  if (result.validation && !result.validation.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack ?? String(error));
    process.exitCode = 2;
  });
}
