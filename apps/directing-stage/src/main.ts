import { createAuraApp, type AuraVec3 } from "@aura3d/engine";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { AudioContextManager } from "@aura3d/engine/audio";
import {
  SHRINE_POS,
  VIADUCT_Z,
  WATERFALL_Z,
  isInWater,
  isOnBridge,
  surfaceHeight,
  valleyHeight
} from "./geometry";
import {
  applyDirectingState,
  createDirectingStageWorld,
  type CameraMode,
  type DirectingState,
  type LightMode,
  type WeatherMode,
  type WindMode
} from "./world";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const viewport = el<HTMLCanvasElement>("viewport");
const backendBadge = el<HTMLElement>("backend-badge");
const fpsReadout = el<HTMLElement>("fps-readout");
const playHint = el<HTMLElement>("play-hint");
const playBtn = el<HTMLButtonElement>("play-live");
const playLabel = el<HTMLElement>("play-live-label");
const playIcon = playBtn.querySelector<HTMLElement>(".play-icon")!;
const statusEl = el<HTMLElement>("status");
const toggleButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-toggle][data-value]"));

const params = new URLSearchParams(location.search);
if (params.get("chrome") === "hidden") document.documentElement.dataset.chrome = "hidden";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function readParam<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const val = params.get(key) as T | null;
  return val && allowed.includes(val) ? val : fallback;
}

const state: DirectingState = {
  light: readParam<LightMode>("light", ["low-sun", "lantern"], "low-sun"),
  weather: readParam<WeatherMode>("weather", ["clear", "rain"], "clear"),
  wind: readParam<WindMode>("wind", ["still", "gust"], "still"),
  camera: readParam<CameraMode>("camera", ["close", "high", "orbit"], "close"),
  playLive: params.get("play") === "1"
};

const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
const requestedBackend = readParam<"auto" | "webgpu" | "webgl2">(
  "backend",
  ["auto", "webgpu", "webgl2"],
  hasWebGpu ? "webgpu" : "webgl2"
);

const CAMERA_PRESETS: Record<"close" | "high", { readonly pos: AuraVec3; readonly target: AuraVec3; readonly fov: number }> = {
  close: { pos: [-6.8, 5.1, 13.8], target: [1.0, 2.9, -7.2], fov: 46 },
  high: { pos: [-21.5, 20.5, 25.5], target: [0.0, 3.6, -12.5], fov: 48 }
};

const orbit = { yaw: -0.35, pitch: 0.42, distance: 16.2, target: [0.0, 3.1, -3.5] as [number, number, number], userInteracted: false };
const chase = { yaw: 1.22, pitch: 0.24, distance: 8.6 };
const camCurrent = {
  pos: [...CAMERA_PRESETS.close.pos] as [number, number, number],
  target: [...CAMERA_PRESETS.close.target] as [number, number, number],
  fov: CAMERA_PRESETS.close.fov
};

function orbitEye(yaw: number, pitch: number, dist: number, target: readonly [number, number, number]): [number, number, number] {
  const cp = Math.cos(pitch);
  return [target[0] + Math.sin(yaw) * cp * dist, target[1] + Math.sin(pitch) * dist, target[2] + Math.cos(yaw) * cp * dist];
}

function desiredCameraPose(time: number, explorer: { x: number; y: number; z: number }): { pos: [number, number, number]; target: [number, number, number]; fov: number } {
  if (state.playLive) {
    const tgt: [number, number, number] = [explorer.x, explorer.y + 1.05, explorer.z];
    const pos = orbitEye(chase.yaw + Math.PI, chase.pitch, chase.distance, tgt);
    pos[1] = Math.max(pos[1], surfaceHeight(pos[0], pos[2]) + 1.2);
    return { pos, target: tgt, fov: 50 };
  }
  if (state.camera === "orbit") {
    const yaw = orbit.userInteracted || reducedMotion.matches ? orbit.yaw : orbit.yaw + Math.sin(time * 0.24) * 0.58;
    const pos = orbitEye(yaw, orbit.pitch, orbit.distance, orbit.target);
    pos[1] = Math.max(pos[1], surfaceHeight(pos[0], pos[2]) + 4.2);
    return { pos, target: [...orbit.target], fov: 47 };
  }
  const preset = CAMERA_PRESETS[state.camera];
  const drift = reducedMotion.matches ? 0 : Math.sin(time * 0.35) * 0.22;
  return { pos: [preset.pos[0] + drift, preset.pos[1] + drift * 0.25, preset.pos[2]], target: [...preset.target], fov: preset.fov };
}

function syncHud() {
  for (const btn of toggleButtons) {
    const group = btn.dataset.toggle as keyof Omit<DirectingState, "playLive">;
    const active = state[group] === btn.dataset.value;
    btn.setAttribute("aria-pressed", String(active));
  }
  playBtn.setAttribute("aria-pressed", String(state.playLive));
  playLabel.textContent = state.playLive ? "Exit Play" : "Play Live";
  playIcon.textContent = state.playLive ? "■" : "▶";
  playHint.hidden = !state.playLive;
}

function shortestAngle(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function canExplorerStand(x: number, z: number): boolean {
  if (x < -28 || x > 28 || z < WATERFALL_Z + 0.8 || z > 26) return false;
  if (Math.hypot(x - SHRINE_POS[0], z - SHRINE_POS[2]) < 2.25) return false;
  // Pass smoothly through every stone viaduct arch while colliding with the 6 masonry piers
  if (Math.abs(z - VIADUCT_Z) < 1.85) {
    for (const pierX of [-30, -18, -6, 6, 18, 30]) {
      if (Math.abs(x - pierX) < 1.85) return false;
    }
  }
  if (isOnBridge(x, z)) return true;
  if (isInWater(x, z)) return true;
  const h = valleyHeight(x, z);
  return h < 7.5;
}

const showcaseState = {
  appId: "directing-stage",
  status: "loading",
  error: "",
  renderer: "",
  fps: 60,
  frameCount: 0,
  drawCalls: 0,
  triangles: 0,
  state
};
Object.assign(window, { __auraShowcase: showcaseState });

function createGorgeSpatialSoundscape(
  acoustics: ReturnType<typeof createDirectingStageWorld>["acoustics"],
  waterfallPos: readonly [number, number, number]
) {
  let ctx: AudioContext | null = null;
  // Output tap on the page-wide shared context; dispose detaches it instead of closing the shared context.
  let out: GainNode | null = null;
  const loops: AudioScheduledSourceNode[] = [];
  let waterfallGain: GainNode | null = null;
  let windGain: GainNode | null = null;
  let rainGain: GainNode | null = null;
  let wfFilter: BiquadFilterNode | null = null;
  let windFilter: BiquadFilterNode | null = null;
  let wfPanner: StereoPannerNode | null = null;

  function unlock(listenerPos: readonly [number, number, number]) {
    if (ctx || typeof window === "undefined") return;
    if (typeof window.AudioContext !== "function") return;
    try {
      const manager = AudioContextManager.shared();
      ctx = manager.context as unknown as AudioContext;
      void manager.unlock().catch(() => {});
      out = ctx.createGain();
      out.connect(ctx.destination);
      const ir = acoustics.traceImpulseResponse(waterfallPos, listenerPos, { rayCount: 24, maxBounces: 3, seed: 707 });
      const rt60 = acoustics.computeEyringRt60({
        volumeM3: 56 * 22 * 68,
        surfaces: [
          { areaM2: 2800, material: "stone" },
          { areaM2: 3800, material: { name: "meadow-soil", absorption: [0.18, 0.36, 0.58], transmission: [0.06, 0.03, 0.01], scattering: 0.55 } }
        ]
      });
      const decay = Math.max(0.45, Math.min(2.1, rt60.rt60MidSeconds));
      const irLen = Math.max(2048, Math.floor(ctx.sampleRate * decay));
      const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch += 1) {
        const d = irBuf.getChannelData(ch);
        for (const tap of ir.earlyReflections) {
          const idx = Math.min(irLen - 1, Math.max(0, Math.floor(tap.delaySeconds * ctx.sampleRate)));
          d[idx] += (tap.energyBands[1] ?? 0.08) * (ch === 0 ? 0.34 : 0.30);
        }
        let s = (ch + 1) * 9091;
        for (let i = 0; i < irLen; i += 1) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          d[i] += ((s / 4294967295) * 2 - 1) * Math.exp((-6.9 * i) / irLen) * 0.14;
        }
      }
      const noiseLen = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const nd = noiseBuf.getChannelData(0);
      let ns = 64109;
      for (let i = 0; i < noiseLen; i += 1) {
        ns = (Math.imul(ns, 1664525) + 1013904223) >>> 0;
        nd[i] = (ns / 4294967295) * 2 - 1;
      }

      const convolver = ctx.createConvolver();
      convolver.buffer = irBuf;
      const wet = ctx.createGain();
      wet.gain.value = 0.32;
      const dry = ctx.createGain();
      dry.gain.value = 0.68;
      const bus = ctx.createGain();
      bus.gain.value = 0.55;
      bus.connect(dry);
      bus.connect(convolver);
      convolver.connect(wet);
      dry.connect(out);
      wet.connect(out);

      // Rushing waterfall spatial stem
      const wfSrc = ctx.createBufferSource();
      wfSrc.buffer = noiseBuf;
      wfSrc.loop = true;
      wfFilter = ctx.createBiquadFilter();
      wfFilter.type = "lowpass";
      wfFilter.frequency.value = 540;
      waterfallGain = ctx.createGain();
      waterfallGain.gain.value = 0.018;
      wfPanner = ctx.createStereoPanner();
      wfSrc.connect(wfFilter);
      wfFilter.connect(waterfallGain);
      waterfallGain.connect(wfPanner);
      wfPanner.connect(bus);
      wfSrc.start();
      loops.push(wfSrc);

      // Highland gorge wind stem
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      windFilter = ctx.createBiquadFilter();
      windFilter.type = "bandpass";
      windFilter.frequency.value = 280;
      windFilter.Q.value = 2.6;
      windGain = ctx.createGain();
      windGain.gain.value = 0.008;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(bus);
      windSrc.start();
      loops.push(windSrc);

      // Rain shower stem
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = "highpass";
      rainFilter.frequency.value = 1800;
      rainGain = ctx.createGain();
      rainGain.gain.value = 0.0001;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(bus);
      rainSrc.start();
      loops.push(rainSrc);
    } catch {
      ctx = null;
    }
  }

  function update(listenerPos: readonly [number, number, number], rain: number, wind: number) {
    if (!ctx || !waterfallGain || !windGain || !rainGain || !wfFilter || !windFilter || !wfPanner) return;
    if (ctx.state === "suspended") return;
    const direct = acoustics.traceDirectPath(waterfallPos, listenerPos);
    const now = ctx.currentTime;
    const distScale = Math.max(0.18, Math.min(1.0, 26 / Math.max(8, direct.directDistanceMeters)));
    waterfallGain.gain.setTargetAtTime((0.022 + rain * 0.012) * distScale, now, 0.12);
    wfFilter.frequency.setTargetAtTime(Math.max(320, Math.min(1400, direct.cutoffHz * 0.16 + 380)), now, 0.12);
    wfPanner.pan.setTargetAtTime(Math.max(-0.6, Math.min(0.6, (waterfallPos[0] - listenerPos[0]) * 0.02)), now, 0.1);
    windGain.gain.setTargetAtTime(0.006 + wind * 0.024, now, 0.15);
    windFilter.frequency.setTargetAtTime(240 + wind * 320, now, 0.15);
    rainGain.gain.setTargetAtTime(0.0001 + rain * 0.018, now, 0.15);
  }

  function dispose() {
    for (const loop of loops.splice(0)) {
      try { loop.stop(); } catch { /* already stopped */ }
    }
    out?.disconnect();
    out = null;
    ctx = null;
    waterfallGain = null;
    windGain = null;
    rainGain = null;
    wfFilter = null;
    windFilter = null;
    wfPanner = null;
  }

  return { unlock, update, dispose };
}

async function boot() {
  syncHud();
  const worldRuntime = createDirectingStageWorld();
  Object.assign(showcaseState, { explorer: worldRuntime.explorer });
  worldRuntime.snapBlend(state);

  const initialPose = desiredCameraPose(0, worldRuntime.explorer);
  camCurrent.pos = [...initialPose.pos];
  camCurrent.target = [...initialPose.target];
  camCurrent.fov = initialPose.fov;

  const gorgeAudio = createGorgeSpatialSoundscape(worldRuntime.acoustics, worldRuntime.waterfallPos);

  const LAB = labAppOptions(readLabFlags(), { createWorker: createWorkerRendererWorker });
  const app = createAuraApp(viewport, {
    scene: worldRuntime.sceneBuilder,
    renderer: { backend: requestedBackend, allowFallback: requestedBackend !== "webgl2" },
    ...(LAB.worker ? { worker: LAB.worker } : {}),
    effects: { ambientOcclusion: false, screenSpaceReflections: false },
    qualityRebuild: { flags: ["A3D_QR_WORLD_TERRAIN"] },
    pixelRatio: { max: 1.75 },
    output: { toneMapping: "aces", exposure: 1.04, dither: true },
    diagnostics: false
  });
  const releaseVsm = app.post?.addPostPass?.(worldRuntime.vsm.postPass);
  worldRuntime.vsm.snapOrigin(camCurrent.pos, 0);

  function syncBackendBadge() {
    const active = app.backend === "webgpu" ? "webgpu" : "webgl2";
    backendBadge.textContent = active === "webgpu" ? "WebGPU" : "WebGL2";
    backendBadge.dataset.backend = active;
    showcaseState.renderer = active;
  }

  app.onShaderError?.((failure) => {
    console.warn(`[directing-stage shader] ${failure.code} (${failure.material}/${failure.stage}): ${failure.message}`);
  });

  const keys = new Set<string>();
  const ac = new AbortController();
  const { signal } = ac;
  const unlockGorgeAudio = () => gorgeAudio.unlock(camCurrent.pos);
  window.addEventListener("pointerdown", unlockGorgeAudio, { once: true, signal });
  window.addEventListener("keydown", unlockGorgeAudio, { once: true, signal });

  for (const btn of toggleButtons) {
    btn.addEventListener("click", () => {
      const group = btn.dataset.toggle as "light" | "weather" | "wind" | "camera";
      const val = btn.dataset.value!;
      if (group === "light") state.light = val as LightMode;
      else if (group === "weather") state.weather = val as WeatherMode;
      else if (group === "wind") state.wind = val as WindMode;
      else if (group === "camera") {
        state.camera = val as CameraMode;
        if (state.playLive) state.playLive = false;
        if (val === "orbit") orbit.userInteracted = false;
      }
      syncHud();
    }, { signal });
  }

  playBtn.addEventListener("click", () => {
    state.playLive = !state.playLive;
    if (state.playLive) {
      chase.yaw = worldRuntime.explorer.yaw;
      viewport.focus({ preventScroll: true });
    }
    syncHud();
  }, { signal });

  window.addEventListener("keydown", (e) => {
    keys.add(e.code);
    if (e.code === "Escape" && state.playLive) {
      state.playLive = false;
      syncHud();
    }
  }, { signal });
  window.addEventListener("keyup", (e) => keys.delete(e.code), { signal });
  window.addEventListener("blur", () => keys.clear(), { signal });

  // Pointer drag orbit (in Orbit or promoted from Close/High) + third-person steer in Play Live
  let drag: { id: number; x: number; y: number } | null = null;
  viewport.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || drag) return;
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (!state.playLive && state.camera !== "orbit") {
      const dx = camCurrent.pos[0] - orbit.target[0];
      const dy = camCurrent.pos[1] - orbit.target[1];
      const dz = camCurrent.pos[2] - orbit.target[2];
      orbit.distance = Math.max(10, Math.min(22, Math.hypot(dx, dy, dz)));
      orbit.yaw = Math.atan2(dx, dz);
      orbit.pitch = Math.max(0.24, Math.min(1.22, Math.asin(Math.max(-1, Math.min(1, dy / orbit.distance)))));
      orbit.userInteracted = true;
      state.camera = "orbit";
      syncHud();
    }
  }, { signal });

  viewport.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (state.playLive) {
      chase.yaw -= dx * 0.0065;
      chase.pitch = Math.max(0.10, Math.min(0.88, chase.pitch + dy * 0.0045));
    } else {
      orbit.userInteracted = true;
      orbit.yaw -= dx * 0.0065;
      orbit.pitch = Math.max(0.22, Math.min(1.24, orbit.pitch + dy * 0.0048));
    }
  }, { signal });

  const endDrag = () => { drag = null; };
  viewport.addEventListener("pointerup", endDrag, { signal });
  viewport.addEventListener("lostpointercapture", endDrag, { signal });

  viewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (state.playLive) {
      chase.distance = Math.max(4.5, Math.min(14.0, chase.distance + e.deltaY * 0.008));
    } else {
      if (state.camera !== "orbit") { state.camera = "orbit"; orbit.userInteracted = true; syncHud(); }
      orbit.distance = Math.max(9.5, Math.min(48.0, orbit.distance + e.deltaY * 0.016));
    }
  }, { passive: false, signal });

  let firstFrame = false;
  let fpsFrames = 0;
  let fpsStamp = performance.now();

  app.onFrame(({ frame, dt, time }) => {
    const stepDt = Math.min(dt, 0.08);
    showcaseState.frameCount = frame;

    // Play Live WASD/Arrow Explorer Rover steering & grass trampling
    const ex = worldRuntime.explorer;
    if (state.playLive) {
      const fwd = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
      const strafe = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
      if (fwd !== 0 || strafe !== 0) {
        const moveAng = chase.yaw + Math.atan2(-strafe, fwd);
        const inWater = isInWater(ex.x, ex.z);
        const baseSpeed = inWater ? 8.2 : 9.4;
        const speed = keys.has("ShiftLeft") || keys.has("ShiftRight") ? baseSpeed * 1.58 : baseSpeed;
        const mx = Math.sin(moveAng) * speed;
        const mz = Math.cos(moveAng) * speed;
        const nx = ex.x + mx * stepDt;
        const nz = ex.z + mz * stepDt;
        const onDeckNow = ex.y > 1.35 && isOnBridge(ex.x, ex.z);
        const allowMove = (tx: number, tz: number) => {
          if (!canExplorerStand(tx, tz)) return false;
          // Keep car inside stone parapets while crossing bridge span; ramp freely at either abutment
          if (onDeckNow && Math.abs(tx) < 7.6 && Math.abs(tz - 2.5) > 1.18) return false;
          return true;
        };
        let moved = 0;
        if (allowMove(nx, nz)) { ex.x = nx; ex.z = nz; moved = speed * stepDt; }
        else if (allowMove(nx, ex.z)) { ex.x = nx; moved = Math.abs(mx) * stepDt; }
        else if (allowMove(ex.x, nz)) { ex.z = nz; moved = Math.abs(mz) * stepDt; }
        const underBridgeInRiver = !onDeckNow && ex.y < 1.1 && valleyHeight(ex.x, ex.z) < -0.10;
        const baseY = underBridgeInRiver ? Math.max(valleyHeight(ex.x, ex.z), -0.44) : surfaceHeight(ex.x, ex.z);
        const waterBob = (underBridgeInRiver || isInWater(ex.x, ex.z)) ? Math.sin(time * 3.8) * 0.028 : 0;
        ex.y = baseY + waterBob;
        const deltaYaw = shortestAngle(ex.yaw, moveAng);
        ex.yaw += deltaYaw * Math.min(1, stepDt * 8.5);
        const targetSteer = Math.max(-0.46, Math.min(0.46, deltaYaw * 1.15));
        ex.steerAngle += (targetSteer - ex.steerAngle) * Math.min(1, stepDt * 12);
        if (!drag && fwd > 0) chase.yaw += shortestAngle(chase.yaw, ex.yaw) * Math.min(1, stepDt * 1.8);
        ex.vx = mx; ex.vz = mz;
        const dirSign = (Math.sin(ex.yaw) * mx + Math.cos(ex.yaw) * mz) >= 0 ? 1 : -1;
        ex.wheelSpin += (dirSign * moved) / 0.352;
      } else {
        ex.vx *= 0.8; ex.vz *= 0.8;
        ex.steerAngle *= Math.max(0, 1 - stepDt * 8);
      }
    } else {
      ex.vx = 0; ex.vz = 0;
      ex.steerAngle *= Math.max(0, 1 - stepDt * 8);
    }

    applyDirectingState(app, state, time, stepDt);

    const goal = desiredCameraPose(time, ex);
    const ck = firstFrame ? 1 - Math.exp(-stepDt * (state.playLive ? 9.0 : 5.5)) : 1;
    for (let i = 0; i < 3; i += 1) {
      camCurrent.pos[i] += (goal.pos[i]! - camCurrent.pos[i]!) * ck;
      camCurrent.target[i] += (goal.target[i]! - camCurrent.target[i]!) * ck;
    }
    camCurrent.fov += (goal.fov - camCurrent.fov) * ck;
    app.camera?.setPose({ position: [...camCurrent.pos], target: [...camCurrent.target], fov: camCurrent.fov });
    worldRuntime.vsm.snapOrigin(camCurrent.pos, 0);
    gorgeAudio.update(camCurrent.pos, worldRuntime.blend.rain, worldRuntime.blend.wind);

    if (!firstFrame) {
      firstFrame = true;
      syncBackendBadge();
      showcaseState.status = "running";
      statusEl.textContent = "";
      document.body.dataset.sceneReady = "true";
    }

    fpsFrames += 1;
    const now = performance.now();
    if (now - fpsStamp >= 350) {
      const fps = Math.max(1, Math.round((fpsFrames * 1000) / (now - fpsStamp)));
      showcaseState.fps = fps;
      fpsReadout.textContent = `${fps} FPS`;
      syncBackendBadge();
      if (app.info?.render) {
        showcaseState.drawCalls = app.info.render.calls;
        showcaseState.triangles = app.info.render.triangles;
      }
      fpsFrames = 0;
      fpsStamp = now;
    }
  });

  await app.ready();
  syncBackendBadge();
  window.addEventListener("pagehide", () => {
    ac.abort();
    releaseVsm?.();
    gorgeAudio.dispose();
    app.dispose();
  }, { once: true });
}

void boot().catch((err: unknown) => {
  showcaseState.status = "error";
  showcaseState.error = err instanceof Error ? err.message : String(err);
  statusEl.textContent = `Stage error: ${showcaseState.error}`;
});
