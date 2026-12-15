import { measureMobileControl } from "./device-mobile.mjs";
import { glTimer, gpuTimer, readGL, readGPU } from "./device-gpu.mjs";

async function sha256(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function loadGraph(job) {
  // Hash exactly the bytes that execute, including the selected fixture,
  // telemetry instrumentation, engine and addons. Never refetch after hashing.
  const url = new URL(job.id + ".mjs", import.meta.url);
  const response = await fetch(url, { mode: "same-origin", redirect: "error" });
  if (!response.ok || response.url !== url.href) throw new Error("isolated graph unavailable");
  const bytes = await response.arrayBuffer();
  const graphSha256 = await sha256(bytes);
  const moduleURL = URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
  try {
    const { metadata, runtime, createProbe, createControlTargets, fixture, load } = await import(moduleURL);
    if (fixture?.id !== job.id || typeof createProbe !== "function" || typeof load !== "function" ||
        metadata?.id !== job.id || metadata.arm !== job.arm ||
        (job.arm === "aura" ? (!runtime.aura || runtime.three) :
          (runtime.aura || String(runtime.three?.REVISION) !== "187"))) throw new Error("isolated arm mismatch");
    return { metadata, graphSha256, runtime, createProbe, createControlTargets, fixture, load };
  } finally { URL.revokeObjectURL(moduleURL); }
}

// Copy the serializable fixture definition before mounting. Generated asset
// bytes are bound separately by fixtureIdentity at staging.
function definition(fixture) {
  if (!fixture) return undefined;
  return JSON.parse(JSON.stringify(fixture), (_, value) =>
    value && typeof value === "object" ? Object.freeze(value) : value);
}

function png(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob || blob.type !== "image/png") return reject(new Error("lossless display capture failed"));
      blob.arrayBuffer().then(bytes => resolve(new Uint8Array(bytes)), reject);
    }, "image/png");
  });
}

const useful = sample => sample.visible === true && sample.mapsReady === true &&
  sample.qualityReady === true && sample.inputAcknowledged === true;

// The arm probe supplies raw native handles and counters unavailable from
// browser JS (e.g. the device allocation ledger). No successful defaults.
export async function connectDevice(job, graph, canvas, probe) {
  const { metadata, graphSha256, runtime, load } = graph;
  const { arm, id, candidate, comparator, manifestSha256, tarballSetSha256,
    lockfileSha256, assetsSha256, fixtureSha256 } = metadata;
  const identity = { arm, id, candidate, comparator, manifestSha256, tarballSetSha256,
    lockfileSha256, assetsSha256, fixtureSha256, graphSha256 };
  const visual = job.mode === "visual";
  const gl = job.backend === "webgl2";
  let nativeControl, pendingCapture;
  let timer, gpu, scene, start, elapsed, firstDrawMs, firstUsefulMs, peakBytes = 0;
  const samples = [];
  const mobile = (frame, context) => id === "B10" ? {
    mobileControl: measureMobileControl(canvas, scene.selector, frame, (context ?? scene.context()).dom, graph.fixture.pickTarget)
  } : {};
  const options = {
    captureMasks: visual,
    ...(visual && id === "B03" && job.roomPass ? { variant: job.roomPass } : {}),
    ...(visual && id === "B01" ? { coatPass: job.coatPass } : {}),
    ...(visual && id === "B02" ? { absorptionPass: job.absorptionPass } : {}),
    ...(visual && id === "B05" ? { waterIsolation: job.waterIsolation } : {}),
    ...(visual && id === "B06" ? { b06ShadowPass: job.b06ShadowPass } : {}),
    ...(visual && id === "B08" ? { revealEdge: job.revealEdge } : {}),
    ...(visual && id === "B10" ? { mobilePass: job.mobilePass } : {}),
    ...(visual && arm === "aura" ? {
      requestTargets(app, frame, objectIds, captureOptions) {
        if (pendingCapture || !app || app !== scene?.context().app || app.canvas !== canvas ||
            !(objectIds instanceof Map) || !objectIds.size) throw new Error("invalid attachment request");
        const maskCount = graph.fixture.masks.length;
        for (const id of objectIds.values()) {
          if (!Number.isInteger(id) || id < 0 || id > maskCount) throw new Error("unknown fixture region");
        }
        app.requestFrameCapture(frame, objectIds, captureOptions);
        pendingCapture = { app, frame };
      }
    } : {}),
    ...runtime, canvas, backend: job.backend, quality: job.quality,
    async load(params) {
      const { width, height, resizeWidth, resizeHeight, seed, recipe, loop, backend, quality } = params;
      const workload = Object.freeze({ fixture: definition(graph.fixture), width, height, resizeWidth, resizeHeight,
        seed, recipe, loop, backend, quality });
      const handle = await load(params);
      return Object.assign(handle, { workload });
    },
    assetUrl: path => new URL("/" + path.replace(/^marketing\/public\//, ""), location.origin).href,
    async mounted(handle) {
      scene = handle;
      const context = canvas.getContext(job.backend);
      gpu = gl ? context : context?.getConfiguration()?.device;
      if (!gpu || canvas.width !== job.width || canvas.height !== job.height) throw new Error("renderer backend or drawable mismatch");
      const observed = await probe.inspect({ scene, gpu });
      for (const field of ["cell", "device", "browser", "quality", "viewport", "recipe", "seed", "loop"]) {
        if (observed[field] == null || observed[field] !== job[field]) throw new Error("device mismatch: " + field);
        identity[field] = observed[field];
      }
      if (!observed.workload || !Object.keys(observed.workload).length ||
          !observed.renderer?.trim() || /swiftshader|llvmpipe|software|softpipe|microsoft basic render|subzero/i.test(observed.renderer)) {
        throw new Error("missing workload or hardware renderer");
      }
      identity.backend = job.backend;
      identity.renderer = observed.renderer;
      identity.workloadSha256 = await sha256(new TextEncoder().encode(JSON.stringify(observed.workload)));
      timer = gl ? glTimer(gpu) : gpuTimer(gpu);
    },
    async beforeFrame(index) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      start = performance.now();
      if (!visual && samples.length) samples.at(-1).frameMs = start - samples.at(-1).timestampMs;
      if (visual || index >= job.warmup) timer.begin();
    },
    afterFrame(index, frame) {
      elapsed = performance.now() - start;
      if (visual || index >= job.warmup) timer.end();
      if (canvas.width !== frame.width || canvas.height !== frame.height) throw new Error("native render dimensions changed");
      if (visual) return;
      const sample = { ...probe.sample({ index, frame, scene, gpu }), ...mobile(frame) };
      if (sample.missingDraws !== 0 || sample.fallback !== false || sample.errors?.length !== 0 ||
          !Number.isSafeInteger(sample.gpuBytes) || sample.gpuBytes <= 0 || !sample.passes?.some(p => p.draws > 0)) {
        throw new Error("missing or invalid device counters at frame " + index);
      }
      const now = performance.now(); // Navigation-relative, includes cold fetch, mount and uploads.
      firstDrawMs ??= now;
      if (useful(sample)) firstUsefulMs ??= now;
      peakBytes = Math.max(peakBytes, sample.gpuBytes);
      if (index >= job.warmup) {
        if (!useful(sample)) throw new Error("incomplete measured workload");
        samples.push({ ...sample, index: index - job.warmup, timestampMs: start, cpuMs: elapsed });
      }
    },
    async captureAttachments(context) {
      if (!visual || context.canvas !== canvas) throw new Error("unexpected attachment request");
      // Snapshot before yielding to the compositor (preserveDrawingBuffer may be false).
      const { width, height } = canvas;
      const sample = { ...probe.sample({ context, index: context.frame.index, frame: context.frame, scene, gpu }),
        ...mobile(context.frame, context) };
      const pairedMirror = id === "B03" && job.roomPass === "direct" && context.roomPass === "direct" &&
        context.unsupportedMasks?.length === 1 && context.unsupportedMasks[0] === "off-screen-chair";
      if (context.unsupportedMasks?.length && !pairedMirror) {
        throw new Error("unresolved projected masks for " + id + ": " + context.unsupportedMasks.join(", "));
      }
      let captured;
      if (arm === "aura") {
        if (pendingCapture?.app !== context.app || pendingCapture?.frame !== context.frame) {
          throw new Error("capture was not requested for this app and frame");
        }
        captured = context.app.getFrameCapture(context.frame);
        pendingCapture = undefined;
      } else {
        nativeControl ??= graph.createControlTargets({ ...context, canvas, three: runtime.three });
        captured = nativeControl.capture(context.frame);
      }
      const targets = probe.attachments({ ...context, targets: captured });
      const [display, planes, [gpuMs]] = await Promise.all([png(canvas),
        (gl ? readGL : readGPU)(gpu, targets, width, height), timer.resolve()]);
      const { taskMs, compileMs, heapBytes, gpuBytes, transferBytes, ...record } = sample;
      const variant = { B01: "coatPass", B02: "absorptionPass", B03: "roomPass", B05: "waterIsolation", B06: "b06ShadowPass", B08: "revealEdge", B10: "mobilePass" }[id];
      if (variant && job[variant] !== undefined) {
        if (context[variant] !== job[variant]) throw new Error("incorrect fixture pass: " + variant);
        record[variant] = context[variant];
      }
      if (id === "B05" && job.waterIsolation === "full") record.waterObservation = context.readWater(context.frame);
      return { ...record, ...planes, display, timing: { frameMs: elapsed, taskMs, compileMs,
        heapBytes, gpuBytes, transferBytes, gpuMs, gpuValid: true, timer: timer.timer } };
    },
    async resolveMeasurements() {
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (samples.length !== job.measure || !firstUsefulMs) throw new Error("incomplete timing load");
      samples.at(-1).frameMs = performance.now() - samples.at(-1).timestampMs;
      const times = await timer.resolve();
      if (times.length !== samples.length) throw new Error("missing GPU timestamps");
      return { firstDrawMs, firstUsefulMs, peakBytes, tokens: metadata.tokens, screenshots: 0, timer: timer.timer,
        samples: samples.map((sample, i) => ({ ...sample, gpuMs: times[i], gpuValid: true })) };
    }
  };
  return { options, identity, async dispose() {
    try { try { nativeControl?.dispose(); } finally { timer?.dispose(); } } finally {
      try { await probe.dispose?.(); } finally { canvas.remove(); }
    }
  } };
}

export async function createDevice(job) {
  if (!/^B(0[1-9]|10)$/.test(job.id) || !["aura", "three"].includes(job.arm) ||
      !["webgl2", "webgpu"].includes(job.backend) || !["visual", "timing"].includes(job.mode) ||
      (job.mode === "timing" && (job.warmup !== 120 || job.measure !== 600)) ||
      devicePixelRatio !== job.dpr || innerWidth * job.dpr !== job.width || innerHeight * job.dpr !== job.height) {
    throw new Error("invalid matched device job");
  }
  const graph = await loadGraph(job);
  const canvas = document.createElement("canvas");
  canvas.width = job.width;
  canvas.height = job.height;
  canvas.style.width = job.id === "B10" ? "100vw" : innerWidth + "px";
  canvas.style.height = job.id === "B10" ? "100vh" : innerHeight + "px";
  if (job.id === "B10") canvas.style.display = "block";
  document.body.style.margin = "0";
  document.body.append(canvas);
  try { return await connectDevice(job, graph, canvas, await graph.createProbe(canvas, job)); }
  catch (error) { canvas.remove(); throw error; }
}
