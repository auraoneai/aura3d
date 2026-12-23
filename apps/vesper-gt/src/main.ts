import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { createAuraApp, type AuraVec3 } from "@aura3d/engine";
import { AudioContextManager } from "@aura3d/engine/audio";
import marketing from "../../../marketing/package.json";
import { assets } from "./aura-assets";
import {
  buildStudio, createVesperStudioAcoustics, createVesperStudioShaderSpecs, createVesperStudioVsm, eye, fov, lightSetups, views
} from "./stage";

const LAB = labAppOptions(readLabFlags(), { createWorker: createWorkerRendererWorker });

type View = keyof typeof views;
type Light = keyof typeof lightSetups;
const canvas = document.querySelector<HTMLCanvasElement>("#viewport")!;
const statusLine = document.querySelector<HTMLElement>("#status")!;
const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button"));
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const camera = { view: "body" as View, ...views.body, target: [...views.body.target] as AuraVec3, distance: 7 };
const state = {
  appId: "vesper-gt", enginePackage: "@aura3d/engine", engineVersion: marketing.dependencies["@aura3d/engine"],
  camera, light: "daylight" as Light, frameCount: 0, drawCalls: 0, triangles: 0, renderer: "",
  assetUrl: assets.coupe.url, assetHash: assets.coupe.hash, status: "loading", error: ""
};
Object.assign(window, { __auraShowcase: state });
if (new URLSearchParams(location.search).get("chrome") === "hidden") document.documentElement.dataset.chrome = "hidden";

function showRetry(message: string) {
  const retry = document.createElement("a");
  retry.href = location.href;
  retry.textContent = "Reload studio";
  retry.addEventListener("click", event => {
    event.preventDefault();
    location.reload();
  });
  statusLine.replaceChildren(message + " ", retry);
}

function watchOpening() {
  return window.setTimeout(() => {
    if (state.status === "loading") {
      state.status = "waiting";
      showRetry("The interactive view is taking longer to load.");
    }
  }, 15_000);
}

let openingTimer = watchOpening();

function fail(error: unknown) {
  if (state.status === "disposed") return;
  clearTimeout(openingTimer);
  state.error = error instanceof Error ? error.message : String(error);
  state.status = "error";
  delete document.body.dataset.sceneReady;
  showRetry("The interactive view could not open.");
  buttons.forEach(button => { button.disabled = true; });
}

function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

function createShowroomAcousticsAudio(acoustics: ReturnType<typeof createVesperStudioAcoustics>) {
  let ctx: AudioContext | null = null;
  // Output tap on the page-wide shared context; dispose detaches it instead of closing the shared context.
  let out: GainNode | null = null;
  let convolver: ConvolverNode | null = null;
  let master: GainNode | null = null;

  function ensureUnlocked(listenerPos: AuraVec3) {
    if (ctx || typeof window === "undefined") return;
    if (typeof window.AudioContext !== "function") return;
    try {
      const manager = AudioContextManager.shared();
      ctx = manager.context as unknown as AudioContext;
      void manager.unlock().catch(() => {});
      out = ctx.createGain();
      out.connect(ctx.destination);
      const ir = acoustics.traceImpulseResponse([0, 0.55, -1.8], listenerPos, { rayCount: 24, maxBounces: 3, seed: 641 });
      const rt60 = acoustics.computeEyringRt60({
        volumeM3: 16 * 5.2 * 16,
        surfaces: [
          { areaM2: 256, material: "concrete" },
          { areaM2: 256, material: "acousticFoam" },
          { areaM2: 180, material: "drywall" }
        ]
      });
      const decay = Math.max(0.24, Math.min(1.1, rt60.rt60MidSeconds));
      const len = Math.max(1024, Math.floor(ctx.sampleRate * decay));
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch += 1) {
        const d = buf.getChannelData(ch);
        for (const tap of ir.earlyReflections) {
          const idx = Math.min(len - 1, Math.max(0, Math.floor(tap.delaySeconds * ctx.sampleRate)));
          d[idx] += (tap.energyBands[1] ?? 0.06) * (ch === 0 ? 0.28 : 0.25);
        }
        let s = (ch + 1) * 4219;
        for (let i = 0; i < len; i += 1) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          d[i] += ((s / 4294967295) * 2 - 1) * Math.exp((-7.2 * i) / len) * 0.08;
        }
      }
      convolver = ctx.createConvolver();
      convolver.buffer = buf;
      master = ctx.createGain();
      master.gain.value = 0.28;
      const wet = ctx.createGain();
      wet.gain.value = 0.28;
      const dry = ctx.createGain();
      dry.gain.value = 0.72;
      master.connect(dry);
      master.connect(convolver);
      convolver.connect(wet);
      dry.connect(out);
      wet.connect(out);
    } catch {
      ctx = null;
    }
  }

  function triggerEnginePulse(listenerPos: AuraVec3) {
    ensureUnlocked(listenerPos);
    if (!ctx || !master || ctx.state === "suspended") return;
    const direct = acoustics.traceDirectPath([0, 0.45, -1.9], listenerPos);
    const now = ctx.currentTime;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(Math.min(480, direct.cutoffHz), now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.09 * Math.max(0.35, direct.combinedBands[1]), now + 0.09);
    g.gain.exponentialRampToValueAtTime(0.035, now + 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
    for (const [type, f0, f1, f2] of [["sawtooth", 56, 124, 62], ["triangle", 112, 248, 124]] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + 0.16);
      osc.frequency.exponentialRampToValueAtTime(f2, now + 0.95);
      osc.connect(lp);
      osc.start(now);
      osc.stop(now + 1.08);
    }
    lp.connect(g);
    g.connect(master);
  }

  function triggerStudioRelay(listenerPos: AuraVec3) {
    ensureUnlocked(listenerPos);
    if (!ctx || !master || ctx.state === "suspended") return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.035);
    g.gain.setValueAtTime(0.025, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  function dispose() {
    out?.disconnect();
    out = null;
    ctx = null;
    convolver = null;
    master = null;
  }

  return { triggerEnginePulse, triggerStudioRelay, dispose };
}

async function openStudio() {
  function distanceFor(view: View, width: number) {
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const minDist = view === "wheel" ? 1.8 : view === "tail" ? 2.85 : 5.7;
    const pad = view === "wheel" ? 0.12 : view === "tail" ? 0.25 : 0.65;
    return Math.max(minDist, width / (2 * Math.tan(fov * Math.PI / 360) * Math.max(0.35, aspect)) + pad);
  }
  function fitDistance() {
    camera.distance = distanceFor(camera.view, camera.width);
  }
  fitDistance();
  const studioVsm = createVesperStudioVsm();
  const studioAcoustics = createVesperStudioAcoustics();
  const studioAudio = createShowroomAcousticsAudio(studioAcoustics);
  const initialEye = eye(camera.yaw, camera.pitch, camera.distance, camera.target);
  const app = createAuraApp(canvas, {
    scene: buildStudio(initialEye, studioVsm),
    renderer: LAB.renderer ?? { backend: "auto" }, ...(LAB.worker ? { worker: LAB.worker } : {}), pixelRatio: { max: 1.75 },
    output: { toneMapping: "aces", exposure: 1.04, dither: true },
    diagnostics: false
  });
  const releaseVsm = app.post?.addPostPass?.(studioVsm.postPass);
  const releaseAnamorphic = app.post?.addPostPass?.(createVesperStudioShaderSpecs().anamorphic);
  studioVsm.snapOrigin(initialEye, 0);
  function positionCamera() {
    const camPos = eye(camera.yaw, camera.pitch, camera.distance, camera.target);
    app.camera?.setPose({ position: camPos, target: camera.target, fov });
    studioVsm.snapOrigin(camPos, 0);
  }

  let cameraGoal: { yaw: number; pitch: number; target: AuraVec3; distance: number } | null = null;
  let currentWetness = lightSetups.daylight.cyclorama.wetness;
  let targetWetness = currentWetness;
  let currentTop: [number, number, number] = [...lightSetups.daylight.cyclorama.backdropTop];
  let targetTop: readonly [number, number, number] = lightSetups.daylight.cyclorama.backdropTop;
  let currentHorizon: [number, number, number] = [...lightSetups.daylight.cyclorama.backdropHorizon];
  let targetHorizon: readonly [number, number, number] = lightSetups.daylight.cyclorama.backdropHorizon;
  let currentFloor: [number, number, number] = [...lightSetups.daylight.cyclorama.floorColor];
  let targetFloor: readonly [number, number, number] = lightSetups.daylight.cyclorama.floorColor;
  let currentAccent: [number, number, number] = [...lightSetups.daylight.cyclorama.accentTint];
  let targetAccent: readonly [number, number, number] = lightSetups.daylight.cyclorama.accentTint;
  let moodTransitioning = false;

  function applyCycloramaUniforms() {
    const cyclo = app.nodes.require("cyclorama");
    cyclo.setUniform?.("backdropTop", [...currentTop]);
    cyclo.setUniform?.("backdropHorizon", [...currentHorizon]);
    cyclo.setUniform?.("floorColor", [...currentFloor]);
    cyclo.setUniform?.("accentTint", [...currentAccent]);
    cyclo.setUniform?.("studioParams", [currentWetness, 0, 0, 0]);
    // Synchronize the wetCarPaint inspection speedform's rain beading with the showroom wetness mood.
    app.nodes.get("wet-paint-swatch")?.setUniform?.("u_paintParams", [0.12 + currentWetness * 0.72, 0.04 + currentWetness * 0.14, 1.0, 1.0]);
  }

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const resize = new ResizeObserver(() => {
    if (cameraGoal) {
      cameraGoal.distance = distanceFor(camera.view, camera.width);
    } else {
      fitDistance();
      positionCamera();
    }
  });
  resize.observe(canvas);
  function orbit(dx: number, dy: number) {
    cameraGoal = null;
    camera.yaw += dx;
    camera.pitch = Math.max(0.045, Math.min(1.15, camera.pitch + dy));
    positionCamera();
  }
  let drag: { id: number; x: number; y: number } | undefined;
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag || state.status !== "running") return;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }, { signal });
  canvas.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId || !drag) return;
    orbit((drag.x - event.clientX) * 0.007, (event.clientY - drag.y) * 0.005);
    drag.x = event.clientX;
    drag.y = event.clientY;
  }, { signal });
  canvas.addEventListener("lostpointercapture", () => { drag = undefined; }, { signal });
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowDown: [0, -0.075], ArrowUp: [0, 0.075] };
  canvas.addEventListener("keydown", event => {
    if (state.status !== "running") return;
    if (arrows[event.key]) { event.preventDefault(); orbit(...arrows[event.key]); }
    else if (event.key.toLowerCase() === "e") {
      studioAudio.triggerEnginePulse(eye(camera.yaw, camera.pitch, camera.distance, camera.target));
    }
  }, { signal });
  buttons.forEach(button => button.addEventListener("click", () => {
    const view = button.dataset.view as View | undefined;
    const light = button.dataset.light as Light | undefined;
    const listenerPos = eye(camera.yaw, camera.pitch, camera.distance, camera.target);
    if (view) {
      if (view === "tail") studioAudio.triggerEnginePulse(listenerPos);
      else studioAudio.triggerStudioRelay(listenerPos);
      const preset = views[view];
      camera.view = view;
      camera.width = preset.width;
      const goalDist = distanceFor(view, preset.width);
      if (reducedMotion.matches) {
        cameraGoal = null;
        camera.yaw = preset.yaw;
        camera.pitch = preset.pitch;
        camera.target = [...preset.target];
        camera.distance = goalDist;
        positionCamera();
      } else {
        cameraGoal = { yaw: preset.yaw, pitch: preset.pitch, target: [...preset.target], distance: goalDist };
      }
    }
    if (light) {
      studioAudio.triggerStudioRelay(listenerPos);
      state.light = light;
      const setup = lightSetups[light];
      const options = { transitionSeconds: reducedMotion.matches ? 0 : 0.4 };
      app.nodes.require("key").setLight?.(setup.key, options);
      app.nodes.require("overhead").setLight?.(setup.overhead, options);
      app.nodes.require("rim").setLight?.(setup.rim, options);
      app.nodes.require("side").setLight?.(setup.side, options);
      app.nodes.require("bounce").setLight?.(setup.bounce, options);
      app.nodes.require("wash").setLight?.(setup.wash, options);
      app.nodes.require("kicker").setLight?.(setup.kicker, options);
      app.nodes.require("ceiling-strip").setEmissive?.(setup.ceilingStrip.color, setup.ceilingStrip.intensity);
      targetTop = setup.cyclorama.backdropTop;
      targetHorizon = setup.cyclorama.backdropHorizon;
      targetFloor = setup.cyclorama.floorColor;
      targetAccent = setup.cyclorama.accentTint;
      targetWetness = setup.cyclorama.wetness;
      if (reducedMotion.matches) {
        currentTop = [...targetTop];
        currentHorizon = [...targetHorizon];
        currentFloor = [...targetFloor];
        currentAccent = [...targetAccent];
        currentWetness = targetWetness;
        moodTransitioning = false;
        applyCycloramaUniforms();
      } else {
        moodTransitioning = true;
      }
    }
    for (const option of buttons) {
      option.setAttribute("aria-pressed", String(option.dataset.view === camera.view || option.dataset.light === state.light));
    }
  }, { signal }));
  let firstFrame = false;
  let nextSample = 0;
  app.onFrame(({ frame, dt, time }) => {
    state.frameCount = frame;
    const stepDt = Math.min(dt, 0.1);
    if (cameraGoal && state.status === "running") {
      const k = 1 - Math.exp(-stepDt * 6.5);
      const dyaw = shortestAngleDelta(camera.yaw, cameraGoal.yaw);
      const dpitch = cameraGoal.pitch - camera.pitch;
      const ddist = cameraGoal.distance - camera.distance;
      const dtx = cameraGoal.target[0] - camera.target[0];
      const dty = cameraGoal.target[1] - camera.target[1];
      const dtz = cameraGoal.target[2] - camera.target[2];
      if (Math.abs(dyaw) < 1e-4 && Math.abs(dpitch) < 1e-4 && Math.abs(ddist) < 1e-3 && Math.hypot(dtx, dty, dtz) < 1e-3) {
        camera.yaw = cameraGoal.yaw;
        camera.pitch = cameraGoal.pitch;
        camera.distance = cameraGoal.distance;
        camera.target = [...cameraGoal.target];
        cameraGoal = null;
      } else {
        camera.yaw += dyaw * k;
        camera.pitch += dpitch * k;
        camera.distance += ddist * k;
        camera.target = [camera.target[0] + dtx * k, camera.target[1] + dty * k, camera.target[2] + dtz * k];
      }
      positionCamera();
    }
    if (moodTransitioning && state.status === "running") {
      const k = 1 - Math.exp(-stepDt * 5.2);
      const lerp3 = (cur: [number, number, number], dst: readonly [number, number, number]) => {
        cur[0] += (dst[0] - cur[0]) * k;
        cur[1] += (dst[1] - cur[1]) * k;
        cur[2] += (dst[2] - cur[2]) * k;
      };
      lerp3(currentTop, targetTop);
      lerp3(currentHorizon, targetHorizon);
      lerp3(currentFloor, targetFloor);
      lerp3(currentAccent, targetAccent);
      currentWetness += (targetWetness - currentWetness) * k;
      if (Math.abs(currentWetness - targetWetness) < 1e-3
        && Math.hypot(currentHorizon[0] - targetHorizon[0], currentHorizon[1] - targetHorizon[1], currentHorizon[2] - targetHorizon[2]) < 2e-4) {
        currentTop = [...targetTop];
        currentHorizon = [...targetHorizon];
        currentFloor = [...targetFloor];
        currentAccent = [...targetAccent];
        currentWetness = targetWetness;
        moodTransitioning = false;
      }
      applyCycloramaUniforms();
    }
    if (!firstFrame || state.status === "error" || time < nextSample) return;
    nextSample = time + 0.2;
    const diagnostics = app.diagnostics();
    if (diagnostics.errors.length) { fail(diagnostics.errors.join(" · ")); return; }
    // Diagnostics redact URL queries. The manifest ID and digest identify the actual loaded coupe.
    const coupe = diagnostics.assets.find(asset => asset.id === assets.coupe.id && asset.hash === assets.coupe.hash);
    if (coupe?.status === "error") { fail(coupe.message ?? "The coupe could not load."); return; }
    if (diagnostics.drawCalls < 1 || coupe?.status !== "ready") return;
    state.renderer = diagnostics.backend;
    state.drawCalls = diagnostics.drawCalls;
    state.triangles = diagnostics.triangles ?? 0;
    if (state.status !== "running") {
      clearTimeout(openingTimer);
      state.status = "running";
      document.body.dataset.sceneReady = "true";
      statusLine.textContent = "";
      buttons.forEach(button => { button.disabled = false; });
    }
  });
  app.onDeviceLost(() => fail("Graphics device lost."));
  app.onDeviceRestored(() => {
    state.status = "loading";
    state.error = "";
    statusLine.textContent = "Restoring studio…";
    clearTimeout(openingTimer);
    openingTimer = watchOpening();
  });
  app.onRenderTermination?.(event => {
    if (event.state !== "disposed") return;
    lifetime.abort();
    releaseVsm?.();
    releaseAnamorphic?.();
    studioAudio.dispose();
    clearTimeout(openingTimer);
    resize.disconnect();
    state.status = "disposed";
    delete document.body.dataset.sceneReady;
    buttons.forEach(button => { button.disabled = true; });
  });
  window.addEventListener("pagehide", event => {
    if (!event.persisted) app.dispose();
  }, { signal });
  await app.readyStrict({ stage: "first-frame" });
  firstFrame = true;
}
void openStudio().catch(fail);
