import { hook, observeGL } from "./device-gl-ledger.mjs";
import { observeGPU } from "./device-gpu-ledger.mjs";
import manifest from "../visual/manifest.json" with { type: "json" };

const count = v => Number.isSafeInteger(v) && v >= 0;
function requireData(ok, field) {
  if (!ok) throw new Error("missing or invalid benchmark evidence: " + field);
}

// These are observed cell names. The runner must freeze them during device
// qualification. Never obtain hardware identity or quality from a job label.
function identify(view, canvas, gl, gpu) {
  const { innerWidth, innerHeight, devicePixelRatio: dpr, navigator } = view;
  const viewport = Object.keys(manifest.viewports).find(name => {
    const [w, h, scale] = manifest.viewports[name];
    return w === innerWidth && h === innerHeight && scale === dpr;
  });
  requireData(viewport && canvas.width === innerWidth * dpr && canvas.height === innerHeight * dpr, "viewport");
  const browser = navigator.userAgent;
  const ext = gl && gpu.getExtension("WEBGL_debug_renderer_info");
  const renderer = gl ? ext && gpu.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gpu.adapterInfo?.description;
  requireData(browser?.trim() && renderer?.trim() && !/swiftshader|llvmpipe|software|softpipe|microsoft basic render|subzero/i.test(renderer)
    && !gpu.adapterInfo?.isFallbackAdapter, "hardware renderer");
  const device = [navigator.platform, renderer].filter(Boolean).join(" / ");
  const backend = gl ? "webgl2" : "webgpu";
  requireData(!gl || gpu.drawingBufferWidth === canvas.width && gpu.drawingBufferHeight === canvas.height, "native drawable");
  const quality = "native";
  const cell = [device, browser, backend, viewport, quality].join(" | ");
  return { browser, device, renderer, viewport, quality, cell };
}

function transferBytes(performance) {
  const nav = performance.getEntriesByType("navigation");
  const resources = performance.getEntriesByType("resource");
  requireData(nav.length === 1 && resources.length, "resource timing");
  return [...nav, ...resources].reduce((total, entry) => {
    requireData(count(entry.transferSize), "transfer size");
    return total + entry.transferSize;
  }, 0);
}

function verifyMounted(canvas, context, arm) {
  const { app, renderer } = context;
  requireData(arm === "aura" ? app?.canvas === canvas && !renderer :
    arm === "three" && renderer?.domElement === canvas && !app, "mounted arm");
}

function rendererState(context, backend) {
  const { app, renderer } = context;
  if (app) {
    const d = app.diagnostics();
    const r = d.renderer;
    requireData(r && d.backend === backend && Array.isArray(d.errors) && Array.isArray(d.assets)
      && Array.isArray(d.renderSize) && typeof app.loading?.loading === "boolean", "app diagnostics");
    return {
      draws: d.drawCalls, errors: d.errors, size: d.renderSize, exposure: d.output?.exposure?.applied,
      mapsReady: !app.loading.loading && d.assets.every(asset => asset.status === "ready"),
      fallback: Boolean(r.backendSelection?.fallbackReason || r.drawingPath?.fallbackReason ||
        r.backendSelection?.deviceLost || d.output?.degraded || r.textureFallbacks),
      pending: r.pendingProgramDraws
    };
  }
  const { render, programs } = renderer.info;
  requireData(Array.isArray(programs) && programs.length && render, "renderer diagnostics");
  let mapsReady = true;
  context.scene.traverseVisible(node => {
    for (const material of [node.material].flat()) {
      if (!material) continue;
      for (const texture of Object.values(material)) {
        if (texture?.isTexture && !texture.isRenderTargetTexture &&
            (!texture.image || texture.image.complete === false || texture.source?.dataReady === false)) mapsReady = false;
      }
    }
  });
  return {
    draws: render.calls, errors: programs.filter(p => p.diagnostics?.runnable === false).map(p => p.id),
    size: [renderer.domElement.width, renderer.domElement.height],
    exposure: renderer.toneMappingExposure, mapsReady, fallback: renderer.getContext() !== context.renderer.domElement.getContext(backend)
  };
}

export function createProbe(canvas, job) {
  const view = canvas.ownerDocument.defaultView;
  const { performance } = view;
  const gl = job.backend === "webgl2";
  const undo = [];
  let gpu, scene, ledger, current, sampledVisual, taskMs, next = 0, disposed = false, error;
  function listen(object, name) {
    const fail = () => { error = name; };
    object.addEventListener(name, fail);
    undo.push(() => object.removeEventListener(name, fail));
  }
  function dispose() {
    disposed = true;
    while (undo.length) undo.pop()();
  }
  // Install before the first context request, without changing its attributes.
  hook(canvas, "getContext", request => (type, ...args) => {
    const context = request(type, ...args);
    if (context && gl && type === job.backend && !gpu) {
      gpu = context;
      ledger = observeGL(gpu, undo);
    }
    return context;
  }, undo);
  // The isolated arm owns this realm. Observe requestDevice before the
  // renderer allocates any resources and bind only the configured device.
  const ledgers = new WeakMap();
  if (!gl && view.GPUAdapter) {
    const request = view.GPUAdapter.prototype.requestDevice;
    hook(view.GPUAdapter.prototype, "requestDevice", () => async function (...args) {
      const device = await request.apply(this, args);
      if (!disposed) ledgers.set(device, observeGPU(device, undo));
      return device;
    }, undo);
  }
  listen(canvas, "webglcontextlost");
  listen(performance, "resourcetimingbufferfull");


  return {
    inspect({ scene: mounted, gpu: device }) {
      requireData(!disposed && !scene && device, "probe lifecycle");
      scene = mounted;
      verifyMounted(canvas, scene.context(), job.arm);
      const { workload } = scene;
      requireData(workload?.fixture?.id === job.id && workload.width === canvas.width && workload.height === canvas.height &&
        workload.backend === job.backend && count(workload.seed) && manifest.recipes.includes(workload.recipe) &&
        manifest.loops.includes(workload.loop), "fixture workload");
      if (gl) requireData(ledger && gpu === device && !gpu.isContextLost(), "instrumented GL context");
      else {
        requireData(job.backend === "webgpu" && canvas.getContext("webgpu")?.getConfiguration()?.device === device, "GPU device");
        gpu = device;
        ledger = ledgers.get(gpu);
        requireData(ledger, "instrumented GPU device");
        listen(device, "uncapturederror");
        device.lost.then(() => { error = "device lost"; });
      }
      const identity = identify(view, canvas, gl, device);
      requireData(identity.quality === workload.quality, "native quality");
      hook(scene, "frame", render => index => {
        requireData(!current && index === next % manifest.frames, "frame order");
        sampledVisual = undefined;
        ledger?.begin();
        const start = performance.now();
        current = render(index);
        taskMs = performance.now() - start;
        return current;
      }, undo);
      return { ...identity, workload, recipe: workload.recipe, seed: workload.seed, loop: workload.loop };
    },
    attachments(context) {
      // Sample counters before the comparison arm draws its diagnostic targets.
      // Keep the sampled frame identifiable only until the next render starts.
      const captureFrame = current ?? sampledVisual;
      requireData(!disposed && captureFrame && context.canvas === canvas && context.frame === captureFrame, "capture frame");
      const mounted = scene.context();
      requireData(context.app === mounted.app && context.renderer === mounted.renderer, "capture owner");
      // Only explicitly identified, resolved, pre-transfer linear color and
      // object-ID attachments qualify. Never guess from format or draw order.
      const targets = context.targets;
      requireData(targets?.frame === captureFrame && targets.gpu === gpu && targets.radiance && targets.ids,
        "resolved linear and ID targets");
      if (gl) {
        const { radiance, ids } = targets;
        requireData(gpu.isFramebuffer(radiance.framebuffer) && gpu.isFramebuffer(ids.framebuffer) &&
          (radiance.framebuffer !== ids.framebuffer ||
           (radiance.attachment ?? gpu.COLOR_ATTACHMENT0) !== (ids.attachment ?? gpu.COLOR_ATTACHMENT0)), "distinct GL attachments");
        const color = ledger.verifyTarget(radiance, canvas.width, canvas.height, gpu.RGBA32F);
        const mask = ledger.verifyTarget(ids, canvas.width, canvas.height, gpu.R32UI);
        requireData(color !== mask, "distinct GL texture storage");
        if (targets.normals) {
          const normals = ledger.verifyTarget(targets.normals, canvas.width, canvas.height, gpu.RGBA32F);
          requireData(normals !== color && normals !== mask, "distinct GL normal storage");
        }
      } else requireData(targets.ids !== targets.radiance && targets.normals !== targets.radiance &&
        targets.normals !== targets.ids, "distinct GPU attachments");
      return targets;
    },
    sample({ index, frame, scene: owner, gpu: device }) {
      requireData(!disposed && scene && scene === owner && gpu === device && current && frame === current &&
        frame.index === next % manifest.frames && index === next, "current frame");
      requireData(!error, error);
      const context = scene.context();
      verifyMounted(canvas, context, job.arm);
      const state = rendererState(context, job.backend);
      const counters = ledger.read();
      const { passes, gpuBytes, steadyBytes, compileMs } = counters;
      requireData(count(gpuBytes) && gpuBytes > 0 && count(steadyBytes) && steadyBytes > 0 && gpuBytes >= steadyBytes &&
        Number.isFinite(compileMs) && compileMs >= 0 && Number.isFinite(taskMs) && taskMs >= 0, "device counters");
      requireData(Array.isArray(passes) && passes.every(p => p.name?.trim() && count(p.draws) && count(p.triangles)) &&
        count(state.draws) && state.draws > 0, "draw counters");
      const draws = passes.reduce((n, p) => n + p.draws, 0);
      requireData(draws >= state.draws && !state.pending?.count && !state.pending?.presentationHeld, "missing draws");
      requireData(!state.errors.length && !state.fallback, "renderer errors or fallback");
      const [w, h] = state.size;
      requireData(w === frame.width && h === frame.height && w === canvas.width && h === canvas.height &&
        (!gl || gpu.drawingBufferWidth === w && gpu.drawingBufferHeight === h), "render scale");
      const visible = canvas.ownerDocument.visibilityState === "visible" && canvas.isConnected &&
        canvas.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      requireData(visible, "visible canvas");
      const heapBytes = performance.memory?.usedJSHeapSize;
      requireData(count(heapBytes) && heapBytes > 0, "heap bytes");
      const exposureEV = state.exposure > 0 ? Math.log2(state.exposure) : undefined;
      if (job.mode === "visual") requireData(exposureEV === 0 && state.mapsReady, "applied exposure or textures");
      // Verify the replayed camera input on the presented runtime, not the
      // fixture's returned frame index. B10 also replays the trim control.
      const position = context.app ? context.app.camera?.presented()?.position : context.camera?.position.toArray();
      const inputAcknowledged = position?.length === 3 && frame.camera?.position?.length === 3 &&
        frame.camera.position.every((v, i) => Math.abs(position[i] - v) < 1e-5) &&
        (job.id !== "B10" || scene.selector?.getAttribute("aria-pressed") === String(frame.trim));
      const sample = { visible, inputAcknowledged, mapsReady: state.mapsReady, qualityReady: !state.pending?.count && !state.fallback,
        missingDraws: Math.max(0, state.draws - draws), errors: state.errors, fallback: state.fallback,
        renderScale: w / frame.width, exposureEV, passes, gpuBytes, steadyBytes, heapBytes, taskMs, compileMs,
        transferBytes: transferBytes(performance), timeOrigin: performance.timeOrigin };
      sampledVisual = job.mode === "visual" ? frame : undefined;
      next++;
      current = undefined;
      return sample;
    },
    dispose
  };
}
