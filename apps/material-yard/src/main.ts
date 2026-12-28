import { createAuraApp, looks } from "@aura3d/engine";
import marketing from "../../../marketing/package.json";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { chooseBudget } from "./budgets";
import { createDemo, idleInput, keyAction, keyboardInput, nearBasin, steerTowards, type Demo, type DriveInput, type KeyAction } from "./drive";
import { bedAt, type BedMaterial } from "./layout";
import { createYardRuntime, type YardRuntime } from "./runtime";
import { buildYard } from "./stage";
import { cameraFocus, framePose, groundUnderPointer, type CameraPose } from "./view";

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = byId<HTMLCanvasElement>("viewport");
const pourButton = byId<HTMLButtonElement>("pour"), bladeButton = byId<HTMLButtonElement>("blade");
const demoButton = byId<HTMLButtonElement>("demo"), resetButton = byId<HTMLButtonElement>("reset");
const statusLine = byId("status"), place = byId("place"), note = byId("note");

const params = new URLSearchParams(location.search);
const capture = params.get("capture") === "1";
const flags = readLabFlags();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
if (capture || params.get("chrome") === "hidden") document.documentElement.dataset.chrome = "hidden";

const state = {
  appId: "material-yard", enginePackage: "@aura3d/engine", engineVersion: marketing.dependencies["@aura3d/engine"],
  status: "loading" as "loading" | "running" | "error" | "disposed", error: "", renderer: "", frameCount: 0, drawCalls: 0, triangles: 0,
  mode: "manual" as "manual" | "demo", demoStop: 0, demoLaps: 0, visited: [] as BedMaterial[], pouredSeconds: 0,
  dozer: { x: 0, z: 0, heading: 0 }, bed: "" as BedMaterial | "", pouring: false, bladeUp: false
};
Object.assign(window, { __auraShowcase: state });

const NOTES: Readonly<Record<BedMaterial, string>> = {
  sand: "Loose grains slump back into the track.",
  "wet-sand": "A dry crust over damp sand. The cut face stands up.",
  snow: "Snow packs down, and the mud below shows through.",
  mud: "Thick and slow. Ruts close up behind the tracks."
};

/** Frame-to-frame times in milliseconds, newest 240. */
const frameTimes: number[] = [];
function frameStats() {
  const sorted = [...frameTimes].sort((a, b) => a - b), at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
  const mean = sorted.reduce((sum, v) => sum + v, 0) / Math.max(1, sorted.length);
  return { samples: sorted.length, meanMs: mean, p50Ms: at(0.5), p95Ms: at(0.95), maxMs: at(1), fps: mean > 0 ? 1000 / mean : 0 };
}

async function webgpuAvailable(): Promise<boolean> {
  if (flags.backend === "webgl2") return false;
  const gpu = (navigator as Navigator & { readonly gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  return gpu ? gpu.requestAdapter().then(Boolean, () => false) : false;
}

function fail(error: unknown): void {
  if (state.status === "disposed") return;
  state.status = "error";
  state.error = error instanceof Error ? error.message : String(error);
  delete document.body.dataset.sceneReady;
  statusLine.textContent = "Interactive graphics are unavailable here, so this is a still preview.";
  syncButtons();
}

function syncButtons(): void {
  const ready = state.status === "running";
  for (const button of [pourButton, bladeButton, demoButton, resetButton]) button.disabled = !ready;
  bladeButton.setAttribute("aria-pressed", String(state.bladeUp));
  bladeButton.querySelector("span")!.textContent = state.bladeUp ? "Lower blade" : "Raise blade";
  pourButton.setAttribute("aria-pressed", String(state.pouring));
  demoButton.setAttribute("aria-pressed", String(state.mode === "demo"));
  demoButton.textContent = state.mode === "demo" ? "Stop demo" : "Watch demo";
}

async function start(): Promise<void> {
  const smallScreen = Math.min(screen.width, screen.height) < 600;
  const planned = chooseBudget({ webgpu: await webgpuAvailable(), smallScreen });
  let yard = buildYard(planned, { reducedMotion: reducedMotion.matches });
  const look = looks.appOptions("golden-hour"), lab = labAppOptions(flags, { backend: "auto" });
  const app = createAuraApp(canvas, {
    scene: yard.world, ...look, renderer: { ...look.renderer, ...lab.renderer }, ...(lab.output ? { output: lab.output } : {}),
    pixelRatio: { max: planned.pixelRatio }, physics: { bindNodes: true }, diagnostics: false,
    // The yard is matte apart from the mud and the tank, which reflect the sky: screen-space reflections cost more than they show.
    effects: { screenSpaceReflections: false }
  });
  const lifetime = new AbortController(), { signal } = lifetime;
  let runtime: YardRuntime | undefined, demo: Demo | undefined, input: DriveInput = idleInput;
  let pointer: { readonly id: number; u: number; v: number } | undefined, pourHeld = false;
  let aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight), focus = { x: 0, z: 0 };
  let cameraPose: CameraPose = framePose(aspect, focus, true), framesReady = -1, nextHud = 0, lastFrame = 0;
  const held = new Set<KeyAction>();

  Object.assign(window, { __diag: () => {
    const d = app.diagnostics();
    return {
      app: state.appId, status: state.status, error: state.error || null, backend: app.backend, tier: yard.budget.id,
      renderer: { info: app.info ?? null, drawCalls: d.drawCalls, triangles: d.triangles ?? null, renderSize: d.renderSize, path: d.renderPath ?? null, visualDefaults: d.visualDefaults ?? null, selection: d.backendSelection ?? null },
      simulation: runtime?.report() ?? null,
      fallbackReasons: [
        ...(app.backend === "webgpu" ? [] : [`Renderer runs on ${app.backend}; material simulation runs on the CPU with the ${yard.budget.id} budget.`]),
        ...(runtime?.report().beds.flatMap((bed) => (bed.fallbackReason ? [`${bed.id}: ${bed.fallbackReason}`] : [])) ?? [])
      ],
      frame: { ...frameStats(), count: state.frameCount, fixedStep: capture },
      demo: { active: state.mode === "demo", stop: state.demoStop, laps: state.demoLaps, visited: state.visited, pouredSeconds: state.pouredSeconds },
      dozer: state.dozer, bed: state.bed || null, settled: runtime?.settled ?? false, reducedMotion: reducedMotion.matches,
      warnings: d.warnings, errors: d.errors, shaderFailures: d.shaderFailures ?? [], degradations: d.degradations ?? []
    };
  } });

  const resize = new ResizeObserver(() => { aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight); });
  resize.observe(canvas);

  function setDemo(on: boolean): void {
    demo = on ? createDemo() : undefined;
    state.mode = on ? "demo" : "manual";
    if (on) Object.assign(state, { demoStop: 0, demoLaps: 0, visited: [], pouredSeconds: 0 });
    statusLine.textContent = on ? "The demo drives every bed, then pours. Any control takes over." : "You are driving.";
    syncButtons();
  }
  const takeOver = (): void => { if (demo) setDemo(false); };
  function resetYard(): void {
    if (!runtime) return;
    runtime.reset();
    state.bladeUp = false;
    if (demo) setDemo(true);
    else statusLine.textContent = "The yard is raked level again.";
    syncButtons();
  }

  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || state.status !== "running") return;
    const action = keyAction(event.code);
    // Space on a focused button or link keeps its normal meaning.
    if (!action || (event.code === "Space" && (event.target as Element).closest("button, a"))) return;
    event.preventDefault();
    if (event.repeat) return;
    if (action === "reset") return resetYard();
    takeOver();
    if (action === "blade") state.bladeUp = !state.bladeUp;
    else held.add(action);
    syncButtons();
  }, { signal });
  window.addEventListener("keyup", (event) => {
    const action = keyAction(event.code);
    if (action) held.delete(action);
  }, { signal });
  const release = (): void => { held.clear(); pointer = undefined; pourHeld = false; };
  window.addEventListener("blur", release, { signal });
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(); }, { signal });

  const track = (event: PointerEvent): { u: number; v: number } => {
    const box = canvas.getBoundingClientRect();
    return { u: (2 * (event.clientX - box.left)) / box.width - 1, v: 1 - (2 * (event.clientY - box.top)) / box.height };
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (pointer || event.button !== 0 || state.status !== "running") return;
    takeOver();
    pointer = { id: event.pointerId, ...track(event) };
    canvas.setPointerCapture(event.pointerId);
  }, { signal });
  canvas.addEventListener("pointermove", (event) => { if (pointer?.id === event.pointerId) Object.assign(pointer, track(event)); }, { signal });
  canvas.addEventListener("lostpointercapture", (event) => { if (pointer?.id === event.pointerId) pointer = undefined; }, { signal });

  const pour = (on: boolean): void => { if (on) takeOver(); pourHeld = on; };
  pourButton.addEventListener("pointerdown", (event) => { pourButton.setPointerCapture(event.pointerId); pour(true); }, { signal });
  pourButton.addEventListener("lostpointercapture", () => pour(false), { signal });
  pourButton.addEventListener("keydown", (event) => { if (event.code === "Space" || event.code === "Enter") { event.preventDefault(); pour(true); } }, { signal });
  pourButton.addEventListener("keyup", () => pour(false), { signal });
  pourButton.addEventListener("blur", () => pour(false), { signal });
  bladeButton.addEventListener("click", () => { takeOver(); state.bladeUp = !state.bladeUp; syncButtons(); }, { signal });
  demoButton.addEventListener("click", () => setDemo(!demo), { signal });
  resetButton.addEventListener("click", resetYard, { signal });

  function readInput(dt: number): DriveInput {
    if (!runtime) return idleInput;
    if (demo) return demo.input(runtime.dozer, dt);
    const target = pointer && groundUnderPointer(cameraPose, aspect, pointer.u, pointer.v);
    const move = target ? steerTowards(runtime.dozer, target, 0.35) : keyboardInput(held);
    return { ...move, bladeUp: state.bladeUp, pour: pourHeld || held.has("pour") };
  }

  /** The solvers attach to the GPU one frame after the renderer mounts; the beds are filled once that is decided. */
  function backendDecided(): boolean {
    return framesReady > 4 && (app.backend !== "webgpu" || framesReady > 90 || yard.beds.every(({ sim }) => sim.solver.backend === "webgpu" || sim.solver.gpuFallbackReason));
  }

  function hud(): void {
    const { dozer } = runtime!, bed = bedAt(dozer.x, dozer.z), report = app.diagnostics();
    if (report.errors.length) return fail(report.errors.join(" · "));
    Object.assign(state, {
      drawCalls: report.drawCalls, triangles: report.triangles ?? 0, renderer: app.backend, bed: bed?.id ?? "", pouring: input.pour,
      dozer: { x: dozer.x, z: dozer.z, heading: dozer.heading }
    });
    if (demo) Object.assign(state, { demoStop: demo.stop, demoLaps: demo.laps, visited: [...demo.visited], pouredSeconds: demo.pouredSeconds, bladeUp: input.bladeUp });
    place.textContent = bed?.label ?? (nearBasin(dozer) ? "Water tank" : "Yard");
    note.textContent = bed ? NOTES[bed.id] : nearBasin(dozer) ? "Pour to run the pump. Foam gathers where the stream lands." : "Drive into a bed with the blade down.";
    syncButtons();
  }

  app.onFrame(({ dt }) => {
    const now = performance.now();
    if (lastFrame > 0 && !document.hidden) {
      frameTimes.push(now - lastFrame);
      if (frameTimes.length > 240) frameTimes.shift();
    }
    lastFrame = now;
    if (framesReady < 0 || state.status === "error" || state.status === "disposed") return;
    framesReady += 1;
    state.frameCount += 1;
    if (!runtime) return;
    if (!runtime.filled) {
      if (!backendDecided()) return;
      runtime.reset();
    }
    // A slow device runs the yard in slow motion instead of taking unstable steps; captures always advance 1/60 s per frame.
    const elapsed = capture ? 1 / 60 : Math.min(dt, 1 / 30), step = runtime.yardStep(elapsed);
    input = readInput(step);
    runtime.step(input, step);
    const aim = cameraFocus(runtime.dozer, input.pour), ease = 1 - Math.exp(-elapsed * 1.8);
    focus = { x: focus.x + (aim.x - focus.x) * ease, z: focus.z + (aim.z - focus.z) * ease };
    cameraPose = framePose(aspect, focus, reducedMotion.matches);
    app.camera?.setPose({ position: cameraPose.position, target: cameraPose.target, fov: cameraPose.fov });
    if (state.status === "loading" && framesReady > 12 && app.diagnostics().drawCalls > 0) {
      state.status = "running";
      document.body.dataset.sceneReady = "true";
      setDemo(params.get("autoplay") === "1");
      if (!demo) statusLine.textContent = "Ready. Drive into the sand.";
    }
    if (state.status === "running" && now >= nextHud) {
      nextHud = now + 120;
      hud();
    }
  });
  app.onDeviceLost(() => { statusLine.textContent = "The graphics device was lost. Restoring the yard."; });
  app.onDeviceRestored(() => { runtime?.reset(); statusLine.textContent = "Graphics restored. The yard was reset."; });
  app.onRenderTermination?.((event) => {
    if (event.state !== "disposed") return;
    lifetime.abort();
    resize.disconnect();
    state.status = "disposed";
    delete document.body.dataset.sceneReady;
    syncButtons();
  });
  window.addEventListener("pagehide", (event) => { if (!event.persisted) app.dispose(); }, { signal });

  await app.readyStrict({ stage: "first-frame" });
  if (app.backend !== "webgpu" && yard.budget.id !== "fallback") {
    // The adapter was there but the renderer fell back: the GPU-sized beds would be far too heavy for the CPU.
    yard = buildYard(chooseBudget({ webgpu: false, smallScreen }), { reducedMotion: reducedMotion.matches });
    app.setScene(yard.world);
    await app.readyStrict({ stage: "first-frame" });
  }
  await app.physics.ready?.();
  runtime = createYardRuntime(app, yard);
  framesReady = 0;
}
void start().catch(fail);
