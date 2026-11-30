/**
 * three.js r187 parity (s11) harness: force a context loss and its restoration through the public app API, on the
 * back end named in the query string (`?backend=webgl2` or `?backend=webgpu`), and read the frame before and after.
 *
 * WebGL2: `app.forceContextLoss()` uses WEBGL_lose_context, so the browser dispatches the real `webglcontextlost`
 * event; `app.forceContextRestore()` brings the context back and the engine mounts the scene again.
 * WebGPU: `app.forceContextLoss()` destroys the device; the app mounts a replacement device on its own.
 */
import { camera, createAuraApp, material, primitives, scene } from "@aura3d/engine";
import { Geometry, Renderer, UnlitMaterial, onShaderFailure } from "@aura3d/engine/renderer";

const SIZE = 64;
type Rgba = readonly [number, number, number, number];

declare global {
  interface Window { __PARITY_S11_CONTEXT__?: Record<string, unknown> }
}

const requested = new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";

const build = (color = "#00ff00") => scene()
  .background("#000000")
  .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }))
  .add(primitives.plane({ name: "quad", size: [1.6, 1, 1.6], material: material.pbr({ color, unlit: true }) }).rotate(Math.PI / 2, 0, 0));

async function centre(app: { screenshotAsync(): Promise<{ readonly dataUrl: string; readonly width: number; readonly height: number }> }): Promise<Rgba> {
  const shot = await app.screenshotAsync();
  const image = new Image();
  image.src = shot.dataUrl;
  await image.decode();
  const copy = document.createElement("canvas");
  copy.width = shot.width;
  copy.height = shot.height;
  const context = copy.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D context is required to read the presented frame");
  context.drawImage(image, 0, 0);
  const pixel = context.getImageData(shot.width >> 1, shot.height >> 1, 1, 1).data;
  return [pixel[0]!, pixel[1]!, pixel[2]!, pixel[3]!];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  const started = performance.now();
  while (!condition()) {
    if (performance.now() - started > timeoutMs) return false;
    await sleep(20);
  }
  return true;
}

/**
 * A material the back end cannot build, beside a healthy quad: `app.onShaderError` must be told once, with the failing
 * material, and the healthy quad must still draw.
 *
 * The GLSL fragment stage names an undeclared identifier, so it fails to compile. WebGL2 only: see
 * `rendererShaderErrorCase` for WebGPU.
 */
async function shaderErrorCase(): Promise<Record<string, unknown>> {
  const stage = document.createElement("canvas");
  stage.width = stage.height = SIZE;
  Object.assign(stage.style, { width: `${SIZE}px`, height: `${SIZE}px`, display: "block" });
  document.body.append(stage);
  const broken = material.custom({ glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(notDeclaredAnywhere, 1.0); }" } });
  const healthy = primitives.plane({ name: "healthy", size: [1.6, 1, 1.6], material: material.pbr({ color: "#00ff00", unlit: true }) }).rotate(Math.PI / 2, 0, 0);
  const app = createAuraApp(stage, {
    scene: scene()
      .background("#000000")
      .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }))
      .add(healthy)
      .add(primitives.plane({ name: "broken", size: [0.4, 1, 0.4], material: broken }).rotate(Math.PI / 2, 0, 0).position(0.6, 0.6, 1)),
    autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  const failures: { code: string; material: string; stage: string; message: string; lines: number }[] = [];
  // Registered before the renderer has mounted.
  const stop = app.onShaderError?.((failure) => failures.push({ code: failure.code, material: failure.material, stage: failure.stage, message: failure.message.slice(0, 160), lines: failure.locations.length }));
  try {
    await app.ready();
    // Shader compilation can finish a few frames after the first draw (parallel compile).
    for (let frame = 0; frame < 12; frame += 1) { await app.stepAsync(1 / 60); await sleep(20); }
    const pixel = await centre(app);
    const diagnostics = app.diagnostics();
    const listed = (diagnostics.shaderFailures ?? []).length;
    stop?.();
    return { hasApi: typeof app.onShaderError === "function", failures, listed, pixel, errors: diagnostics.errors.slice(0, 4).map((line) => line.slice(0, 200)), drawCalls: diagnostics.drawCalls };
  } finally {
    await app.disposeAsync();
    stage.remove();
  }
}

/**
 * WebGPU: `onShaderFailure` on a renderer no app owns. The low-level `UnlitMaterial` has GLSL only, so the WebGPU back
 * end has no WGSL program for it: the renderer skips the item, records the failure and calls back once, however many
 * frames draw it. (Through `createAuraApp` the same condition fails the mount instead, before any callback could run.
 * A WGSL stage that is present but does not compile is a different case, described in the WebGPU spec's header.)
 */
async function rendererShaderErrorCase(): Promise<Record<string, unknown>> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  document.body.append(canvas);
  const failures: { code: string; material: string; stage: string; message: string; lines: number }[] = [];
  const stop = onShaderFailure((failure) => failures.push({ code: failure.code, material: failure.material, stage: failure.stage, message: failure.message.slice(0, 160), lines: failure.locations.length }));
  const renderer = await Renderer.create({ backend: "webgpu", canvas, width: 16, height: 16, clearColor: [0, 0, 0, 1] });
  try {
    const item = { geometry: Geometry.triangle(), material: new UnlitMaterial({ name: "broken-unlit", color: [1, 0, 0, 1] }), modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], label: "broken" };
    let drawError = "";
    try { for (let frame = 0; frame < 3; frame += 1) renderer.render([item]); } catch (error) { drawError = error instanceof Error ? error.message.slice(0, 200) : String(error); }
    const afterThreeFrames = failures.length;
    stop();
    renderer.render([{ ...item, material: new UnlitMaterial({ name: "broken-unlit-2", color: [0, 1, 0, 1] }) }]);
    return { hasApi: true, backend: renderer.device.kind, failures, afterThreeFrames, afterUnsubscribe: failures.length, drawError };
  } finally {
    stop();
    renderer.dispose();
    canvas.remove();
  }
}

async function main(): Promise<void> {
  const stage = document.createElement("canvas");
  stage.width = SIZE;
  stage.height = SIZE;
  Object.assign(stage.style, { width: `${SIZE}px`, height: `${SIZE}px`, display: "block" });
  document.body.append(stage);
  // The browser's own events, counted beside the app's: a forced loss must look like a real one.
  const native = { lost: 0, restored: 0 };
  stage.addEventListener("webglcontextlost", () => { native.lost += 1; });
  stage.addEventListener("webglcontextrestored", () => { native.restored += 1; });

  const app = createAuraApp(stage, {
    scene: build(), autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  const events: string[] = [];
  app.onDeviceLost(() => events.push("lost"));
  app.onDeviceRestored(() => events.push("restored"));
  const supportBeforeMount = app.contextLossSupport?.();
  const lossBeforeMount = app.forceContextLoss?.();

  await app.ready();
  for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
  const before = await centre(app);
  const support = app.contextLossSupport?.();

  const lossResult = app.forceContextLoss?.();
  const lostObserved = await waitFor(() => events.includes("lost"), 5000);
  const lostState = app.deviceLost();
  const secondLoss = app.forceContextLoss?.();
  // A frame while the context is lost must not throw out of the app and must not report a rendered frame as healthy.
  let lostStep = "ok";
  try { await app.stepAsync(1 / 60); } catch (error) { lostStep = error instanceof Error ? error.message.slice(0, 120) : String(error); }

  let restoreResult: unknown = null;
  let restoreError: string | null = null;
  if (support?.restore) {
    restoreResult = app.forceContextRestore?.();
  } else {
    // WebGPU: no forced restore exists; the call says so, and the app replaces the device by itself.
    try { app.forceContextRestore?.(); } catch (error) { restoreError = (error as { code?: string }).code ?? String(error); }
  }
  const restoredObserved = await waitFor(() => events.includes("restored"), 20000);
  const readiness = await app.readiness?.({ timeoutMs: 20000 }).catch((error: unknown) => ({ state: "rejected", message: String(error) }));
  for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
  const restoredState = app.deviceLost();
  const after = await centre(app);
  // Read now: mounting another scene starts a new diagnostics list.
  const recoveryWarnings = app.diagnostics().warnings.filter((warning) => warning.includes("DEVICE"));
  // New content after the recovery: a stale frame from before the loss cannot produce this colour.
  app.setScene(build("#ff0000"));
  await app.ready();
  for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
  const afterNewScene = await centre(app);
  // A second cycle on the recovered renderer (WebGL2 only: it is the back end with a forced restore).
  let secondCycle: unknown = null;
  if (support?.restore) {
    const lostAgain = app.forceContextLoss?.();
    await waitFor(() => events.filter((event) => event === "lost").length === 2, 5000);
    const restoredAgain = app.forceContextRestore?.();
    await waitFor(() => events.filter((event) => event === "restored").length === 2, 20000);
    await app.readiness?.({ timeoutMs: 20000 }).catch(() => undefined);
    for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
    secondCycle = { lostAgain, restoredAgain, pixel: await centre(app), lost: app.deviceLost() };
  }
  const diagnostics = app.diagnostics();

  const lossResults = {
    status: "ready", requested, backend: String(app.backend), supportBeforeMount, lossBeforeMount, support, before, lossResult, lostObserved, lostState, secondLoss,
    lostStep, restoreResult, restoreError, restoredObserved, restoredState, after, afterNewScene, secondCycle, events, native, readiness,
    errors: [...diagnostics.errors], warnings: recoveryWarnings
  };
  await app.disposeAsync();
  let shaderError: Record<string, unknown>;
  try { shaderError = requested === "webgpu" ? await rendererShaderErrorCase() : await shaderErrorCase(); } catch (error) { shaderError = { failure: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) }; }
  // Published once, when every case has run.
  window.__PARITY_S11_CONTEXT__ = { ...lossResults, shaderError };
}

void main().catch((error: unknown) => {
  window.__PARITY_S11_CONTEXT__ = { status: "error", error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) };
});
