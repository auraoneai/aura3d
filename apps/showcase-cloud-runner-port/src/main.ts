/**
 * Cumulus Dash showcase entry (`apps/showcase-cloud-runner-port`):
 * boots the shared simulation & world from `examples/kid-goku-beyond-the-clouds-port/`
 * and mounts the Aura3D 6.4.2 Living Sky layer (`world.flock`, `effects.lightning`, `sky.aurora`).
 */
import "../../showcase-port-shared/diag";
import "./lab";
import "../../showcase-port-shared/hud-tokens.css";
import { createAuraApp, createAuraRouteHealthSnapshot, createFixedStepLoop, installQaHooks, texture, type AuraApp } from "@aura3d/engine";
import { HUD_THEMES, createGradingLut, hudThemeFontFaces, readAutoplayFlag, registerGameFonts, warmPrograms } from "@aura3d/engine/game";
import { ACTIVE_LOOK } from "../../../examples/kid-goku-beyond-the-clouds-port/art/look";
import { warmOpening } from "../../../examples/kid-goku-beyond-the-clouds-port/openingWarmup";
import { stepCumulusFrame } from "../../../examples/kid-goku-beyond-the-clouds-port/art/vfx";
import { cumulusCrops } from "../../../examples/kid-goku-beyond-the-clouds-port/art/qa";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { Game, type Difficulty } from "../../../examples/kid-goku-beyond-the-clouds-port/game";
import { createGoPresenter, viewOf } from "../../../examples/kid-goku-beyond-the-clouds-port/presentation";
import { GameAudio } from "../../../examples/kid-goku-beyond-the-clouds-port/audio";
import { IDLE, SETTLE_FRAMES, createState, stepFrame, type StepInput } from "../../../examples/kid-goku-beyond-the-clouds-port/sim";
import { Ui } from "../../../examples/kid-goku-beyond-the-clouds-port/ui";
import { labAppOptions, readLabFlags } from "../../../examples/shared/lab-flags";
import { createLoadingProgress } from "../../../examples/shared/loading-progress";
import { buildWorld, type WorldRuntime } from "../../../examples/kid-goku-beyond-the-clouds-port/world";
import { createAutopilot } from "../../../examples/kid-goku-beyond-the-clouds-port/autopilot";
import { createCumulusLivingSky, type CumulusLivingSky } from "./livingSky";

const STEP = 1 / 60;
const CH = CUMULUS_RIDGE;
const STORE_KEY = "cloud-runner.v1";
const params = new URLSearchParams(location.search);
const manual = params.get("manual") === "1";
const autopilot = createAutopilot(!manual && readAutoplayFlag(location.search));
const canvas = document.getElementById("world") as HTMLCanvasElement;
const hudEl = document.getElementById("hud") as HTMLElement | null;
if (hudEl) hudEl.style.display = "none";

interface Saved { best: number; bestTime: number; bestPearls: number; sound: boolean; motion?: "reduced" | "full"; difficulty: Difficulty }
function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Partial<Saved>;
    return { best: Number(v.best) || 0, bestTime: Number(v.bestTime) || 0, bestPearls: Number(v.bestPearls) || 0, sound: v.sound !== false, ...(v.motion === "reduced" || v.motion === "full" ? { motion: v.motion } : {}), difficulty: v.difficulty === "easy" ? "easy" : "normal" };
  } catch { return { best: 0, bestTime: 0, bestPearls: 0, sound: true, difficulty: "normal" }; }
}
function save(): void { try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch { /* storage unavailable */ } }
const saved = load();

const game = new Game(CH, 0, { best: saved.best, bestTime: saved.bestTime, bestPearls: saved.bestPearls }, saved.difficulty);
const prefersReduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
game.reducedMotion = saved.motion ? saved.motion === "reduced" : prefersReduced;
const presenter = createGoPresenter(() => game);
let lastPhase = game.phase;
const audio = new GameAudio();
audio.enabled = saved.sound;
const lifetime = new AbortController();
const { signal } = lifetime;
let app: AuraApp | undefined;
let runtime: WorldRuntime | undefined;
let livingSky: CumulusLivingSky | undefined;
let ui: Ui | undefined;
let ready = false;
let frames = 0;
const errors: string[] = [];
const held = new Set<string>();
let oneShot = { jump: false, pole: false, glider: false };
let last = 0;
let pending: string[] = [];
let lastFootsteps = 0;

function startRun(atPos = 0): void { audio.unlock(); audio.event("ui"); game.start(atPos); }
function toggleSound(): boolean { audio.unlock(); saved.sound = !audio.enabled; audio.setEnabled(saved.sound); save(); ui?.sound(saved.sound); return saved.sound; }
const startParam = Number(params.get("chapterStart"));
let glideTimer: number | undefined;
function applyStartMode(): void {
  if (Number.isFinite(startParam) && startParam > 0) game.start(startParam);
  else if ((manual || params.get("autostart") === "1") && params.get("menu") !== "1") game.start(0);
  if (params.get("qaglide") === "1") {
    glideTimer = window.setInterval(() => {
      const g = game.state.glider;
      if (game.phase === "playing" && !g.active && g.call <= 0) { g.charge = 1; oneShot.glider = true; }
    }, 250);
  }
}

function currentInput(): StepInput {
  const steer = (held.has("ArrowRight") || held.has("KeyD") ? 1 : 0) - (held.has("ArrowLeft") || held.has("KeyA") ? 1 : 0);
  const input: StepInput = { steer, jump: oneShot.jump, pole: oneShot.pole, glider: oneShot.glider, brake: held.has("ArrowDown") || held.has("KeyS") };
  oneShot = { jump: false, pole: false, glider: false };
  return autopilot.on ? autopilot.input(game) : input;
}

addEventListener("keydown", (e) => {
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(e.code)) e.preventDefault();
  audio.unlock();
  held.add(e.code);
  if (e.repeat) return;
  if (e.code === "KeyM") { toggleSound(); return; }
  if (e.code === "KeyO") { autopilot.on = !autopilot.on; game.say(autopilot.on ? "Autoplay on (O)" : "Autoplay off (O)", 1600); return; }
  const ph = game.phase;
  if (ph === "menu") { if (e.code === "Space" || e.code === "Enter") startRun(); return; }
  if (ph === "result") { if (e.code === "Enter" || e.code === "Space") { audio.event("ui"); game.retry(); } return; }
  if (e.code === "KeyP" || e.code === "Escape") { if (ph === "paused") game.resume(); else game.pause(); return; }
  if (ph === "paused") { if (e.code === "Enter" || e.code === "Space") game.resume(); return; }
  if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") oneShot.jump = true;
  if (e.code === "KeyE" || e.code === "KeyX" || e.code === "KeyK") oneShot.pole = true;
  if (e.code === "KeyQ" || e.code === "ShiftLeft" || e.code === "ShiftRight") oneShot.glider = true;
}, { signal });
const isCoarsePointer = (): boolean =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
const computeMaxPixelRatio = (): number => (isCoarsePointer() ? 1.35 : 1.5);
const isDocumentHidden = (): boolean =>
  typeof document !== "undefined" && (document.hidden || document.visibilityState === "hidden");

let rafId = 0;
function stopLoop(): void {
  if (rafId !== 0) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}
function scheduleLoop(): void {
  if (!signal.aborted && rafId === 0 && !isDocumentHidden()) {
    rafId = requestAnimationFrame(loop);
  }
}

addEventListener("keyup", (e) => held.delete(e.code), { signal });
addEventListener("blur", () => { held.clear(); if (!autopilot.on) game.pause(); }, { signal });
document.addEventListener("visibilitychange", () => {
  if (isDocumentHidden()) {
    held.clear();
    if (!autopilot.on) game.pause();
    stopLoop();
  } else if (ready) {
    last = performance.now();
    stepper.resetAccumulator();
    scheduleLoop();
  }
}, { signal });
const syncPixelRatio = (): void => {
  const dpr = typeof window !== "undefined" && typeof window.devicePixelRatio === "number" && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
  app?.setPixelRatio?.(Math.max(1, Math.min(computeMaxPixelRatio(), dpr)));
};
addEventListener("resize", syncPixelRatio, { signal });
addEventListener("orientationchange", syncPixelRatio, { signal });
if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  window.matchMedia("(pointer: coarse)").addEventListener?.("change", syncPixelRatio, { signal });
}

function snapshot() {
  const st = game.state, n = st.glider;
  return {
    phase: game.phase === "result" ? "result" : st.dead ? "dead" : game.phase, chapter: st.chapter, name: CH.name,
    s: Math.round(st.s * 10) / 10, lane: st.lane, jump: st.jump, speed: st.speed, hearts: st.hearts,
    score: Math.round(st.score), combo: st.combo, balls: [...st.balls], meat: st.meat, fallen: st.falls,
    pole: st.pole?.start ?? null, finished: st.finished, glider: { charge: n.charge, active: n.active, call: n.call, time: n.time }
  };
}

function render(dt = STEP): void {
  if (!app || !runtime) return;
  try {
    const live = !manual && game.phase === "playing";
    runtime.update(live ? viewOf(game, presenter.present(stepper, true)) : game, dt, canvas.clientWidth / Math.max(1, canvas.clientHeight), pending);
    livingSky?.step(dt, {
      s: game.state.s,
      trackLength: CH.length,
      eye: runtime.view.eye,
      reducedMotion: game.reducedMotion
    });
    stepCumulusFrame(app, dt);
    frames++;
  } catch (error) {
    errors.push(String((error as Error)?.stack ?? error));
    throw error;
  }
  ui?.update(game);
  if (game.phase === "menu") ui?.titleBars(runtime.view.bars);
}

function consume(events: readonly string[]): void {
  for (const e of events) audio.event(e, game.state.orbs);
  if (game.result && (game.best > saved.best || game.bestTime !== saved.bestTime || game.bestPearls > saved.bestPearls)) {
    saved.best = Math.max(saved.best, game.best); saved.bestTime = game.bestTime; saved.bestPearls = Math.max(saved.bestPearls, game.bestPearls); save();
  }
}

const stepper = createFixedStepLoop({
  stepSeconds: STEP,
  maxFrameSeconds: 0.1,
  maxCatchUpSteps: 7,
  manual,
  isActive: () => ready,
  step() {
    pending.push(...game.frame(STEP, currentInput()));
    presenter.afterStep();
  }
});

function loop(now: number): void {
  rafId = 0;
  if (signal.aborted || isDocumentHidden()) return;
  scheduleLoop();
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  pending = [];
  if (ready && !manual) autopilot.tick(game, dt);
  if (game.phase !== lastPhase) { lastPhase = game.phase; presenter.reset(); }
  stepper.tick(now);
  if (!manual && ready) {
    consume(pending);
    const steps = runtime?.footsteps ?? 0;
    for (let i = lastFootsteps; i < steps && i < lastFootsteps + 4; i++) audio.event("footstep");
    lastFootsteps = steps;
    audio.update({ running: game.phase === "playing" || game.phase === "falling", speed: game.state.speed, s: game.state.s, grounded: game.state.jump < 0.1, playing: game.phase === "playing", menu: game.phase === "menu" });
  }
  render(manual ? STEP : dt);
}

interface Segment { readonly steps: number; readonly input: StepInput }
const qa = installQaHooks("cumulus-dash", {
  ready: () => ready,
  state: snapshot,
  app: () => app,
  routeHealth: () => (app ? createAuraRouteHealthSnapshot(app, { parityIds: ["SG-05"] }) : null),
  reset() { game.start(CHAPTER_ZERO()); stepper.resetAccumulator(); presenter.reset(); },
  begin() { game.start(0); for (let i = 0; i < SETTLE_FRAMES; i++) stepFrame(game.state, IDLE, STEP, CH); stepper.resetAccumulator(); presenter.reset(); },
  extras: {
    get ready() { return ready; },
    snapshot,
    stepFrames(n: number, input: StepInput = IDLE): string[] {
      const events: string[] = [];
      for (let i = 0; i < n; i++) events.push(...stepFrame(game.state, i === 0 ? input : { ...input, jump: false, pole: false, glider: false }, STEP, CH));
      presenter.reset();
      return events;
    },
    play(n: number, input: StepInput = IDLE): string[] {
      const events: string[] = [];
      for (let i = 0; i < n; i++) events.push(...game.frame(STEP, i === 0 ? input : { ...input, jump: false, pole: false, glider: false }));
      pending = events;
      presenter.reset();
      return events;
    },
    replay(segments: readonly Segment[], every = 5): { steps: number; trace: ReturnType<typeof snapshot>[] } {
      const trace: ReturnType<typeof snapshot>[] = [];
      let step = 0;
      for (const seg of segments) {
        for (let i = 0; i < seg.steps; i++) {
          stepFrame(game.state, seg.input, STEP, CH);
          step++;
          if ((step - 1) % every === 0) trace.push(snapshot());
        }
      }
      presenter.reset();
      return { steps: step, trace };
    },
    place(s: number, opts: { lane?: number; glider?: boolean; phase?: "playing" | "menu" } = {}) {
      if (opts.phase === "menu") { game.menu(); runtime?.cutCamera(); return snapshot(); }
      game.start(0);
      const st = game.state;
      st.s = s; st.lane = opts.lane ?? 0; st.speed = CH.speed; st.invincible = 0;
      for (const b of CH.balls) if (b.s < s - 2) st.balls.push(b.star);
      for (const o of game.orbs) if (o.s < s) st.collected.add(o.id);
      for (const m of CH.meat) if (m.s < s) st.eaten.add(m.s);
      if (opts.glider) { st.glider.charge = 1; st.glider.active = true; st.glider.time = 7; st.jump = 3.2; }
      game.enc.rewind(s);
      presenter.reset();
      runtime?.cutCamera();
      return snapshot();
    },
    settle(n = 30, sim = false) { for (let i = 0; i < n; i++) { if (sim) game.frame(STEP, IDLE); presenter.reset(); render(STEP); } return snapshot(); },
    render,
    raw: () => game.state,
    game: () => game,
    async capture(): Promise<string> {
      if (!app?.capture) throw new Error("capture unavailable");
      const blob = (await app.capture({ type: "png-blob" })) as Blob;
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (const b of buf) bin += String.fromCharCode(b);
      return btoa(bin);
    },
    async pixels(): Promise<{ width: number; height: number; data: number[] }> {
      if (!app?.capture) throw new Error("capture unavailable");
      render(STEP);
      const blob = (await app.capture({ type: "png-blob" })) as Blob;
      const bitmap = await createImageBitmap(blob);
      const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = surface.getContext("2d");
      if (!ctx) throw new Error("no 2d context for readback");
      ctx.drawImage(bitmap, 0, 0);
      const image = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return { width: image.width, height: image.height, data: Array.from(image.data) };
    },
    async frame(w = 480, h = 270, q = 0.6): Promise<string> {
      if (!app?.capture) throw new Error("capture unavailable");
      render(STEP);
      const blob = (await app.capture({ type: "png-blob" })) as Blob;
      const bitmap = await createImageBitmap(blob);
      const surface = new OffscreenCanvas(w, h);
      const ctx = surface.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(bitmap, 0, 0, w, h);
      const jpeg = await surface.convertToBlob({ type: "image/jpeg", quality: q });
      const buf = new Uint8Array(await jpeg.arrayBuffer());
      let bin = "";
      for (const b of buf) bin += String.fromCharCode(b);
      return btoa(bin);
    },
    stats: () => runtime?.stats ?? null,
    crops: () => cumulusCrops(runtime ? runtime.view : null),
    vfx: () => runtime?.vfx() ?? null,
    post: () => runtime?.post() ?? null,
    view: () => (runtime ? JSON.parse(JSON.stringify(runtime.view)) as typeof runtime.view : null),
    warm: () => warmResult,
    gait: () => (runtime ? { ...runtime.gait } : null),
    errors: () => errors.slice()
  }
});
const CHAPTER_ZERO = (): number => (Number.isFinite(startParam) && startParam > 0 ? startParam : 0);
void createState;
void frames;

let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;

const STORM = ACTIVE_LOOK.id === "storm-washed";
function registerHudFonts(): void {
  const urls: Readonly<Record<string, string>> = {
    "roobert-400.woff2": new URL("../../../examples/kid-goku-beyond-the-clouds-port/assets/fonts/roobert-400.woff2", import.meta.url).pathname,
    "roobert-700.woff2": new URL("../../../examples/kid-goku-beyond-the-clouds-port/assets/fonts/roobert-700.woff2", import.meta.url).pathname
  };
  const registry = { fonts: document.fonts, FontFace: window.FontFace } as unknown as Parameters<typeof registerGameFonts>[1];
  void registerGameFonts("", registry, hudThemeFontFaces("sky-expedition").map((face) => ({ ...face, file: urls[face.file] ?? face.file }))).catch(() => undefined);
}

async function boot(): Promise<void> {
  ui = new Ui(CH, {
    play: () => startRun(),
    retry: () => { audio.unlock(); audio.event("ui"); game.retry(); },
    menu: () => { audio.event("ui"); game.menu(); },
    pause: () => game.pause(),
    resume: () => game.resume(),
    restart: () => { game.start(0); },
    toggleSound,
    toggleMotion: () => { game.reducedMotion = !game.reducedMotion; saved.motion = game.reducedMotion ? "reduced" : "full"; save(); return game.reducedMotion; },
    toggleDifficulty: () => { game.setDifficulty(game.difficulty === "easy" ? "normal" : "easy"); saved.difficulty = game.difficulty; save(); return game.difficulty; },
    touch: (key, down) => {
      audio.unlock();
      if (key === "left") { if (down) held.add("ArrowLeft"); else held.delete("ArrowLeft"); }
      else if (key === "right") { if (down) held.add("ArrowRight"); else held.delete("ArrowRight"); }
      else if (down) { if (game.phase === "paused") game.resume(); else if (key === "jump") oneShot.jump = true; else if (key === "pole") oneShot.pole = true; else oneShot.glider = true; }
    }
  }, { soundOn: saved.sound, reducedMotion: game.reducedMotion, difficulty: game.difficulty, best: saved.best, bestTime: saved.bestTime, bestPearls: saved.bestPearls, storm: STORM });
  if (STORM) {
    for (const [k, v] of Object.entries(HUD_THEMES["sky-expedition"])) document.documentElement.style.setProperty(k, v);
    registerHudFonts();
  }
  const progress = createLoadingProgress({ onProgress: (f) => ui?.progress(f) });
  const rockMap = await progress.track(texture.load(new URL("../../../examples/kid-goku-beyond-the-clouds-port/assets/textures/rock-color.jpg", import.meta.url).pathname, { colorSpace: "srgb", flipY: false }), 1);
  rockMap.wrapS = "repeat"; rockMap.wrapT = "repeat";
  const grassMap = await progress.track(texture.load(new URL("../../../examples/kid-goku-beyond-the-clouds-port/assets/textures/grass-color.jpg", import.meta.url).pathname, { colorSpace: "srgb", flipY: false }), 1);
  grassMap.wrapS = "repeat"; grassMap.wrapT = "repeat";
  const world = buildWorld(CH, rockMap, grassMap);
  livingSky = createCumulusLivingSky();
  for (const node of livingSky.nodes) world.scene.add(node);

  const fallbackLab = labAppOptions(readLabFlags(), { backend: "auto" });
  const lab = (window as unknown as { __AURA_LAB_APP_OPTIONS__?: { renderer?: Record<string, unknown>; output?: Record<string, unknown>; worker?: { fallback: "main-thread"; createWorker?: () => Worker } } }).__AURA_LAB_APP_OPTIONS__ ?? fallbackLab;
  const lut = STORM ? createGradingLut("cinema-warm", 16) : null;
  const releaseRouteReady = holdRouteReadyMarker();
  app = createAuraApp(canvas, {
    autoStart: false,
    pixelRatio: { max: computeMaxPixelRatio(), min: 1 },
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic", ...lab.renderer },
    output: {
      toneMapping: "agx",
      exposure: 1.0,
      dither: true,
      ...(lut ? { lut: { texture: lut.texture, size: lut.size, intensity: 0.22 } } : {}),
      ...lab.output
    },
    ...(lab.worker?.createWorker ? { worker: { fallback: lab.worker.fallback, createWorker: lab.worker.createWorker } } : {}),
    scene: world.scene
  });
  app.onRenderTermination?.(event => {
    if (event.state !== "disposed") return;
    lifetime.abort();
    ready = false;
    runtime = undefined;
    livingSky?.unbind();
    livingSky = undefined;
    app = undefined;
    qa.uninstall();
    stopLoop();
    held.clear();
    window.clearInterval(glideTimer);
    releaseRouteReady();
    ui?.dispose();
    ui = undefined;
    audio.dispose();
  });
  await app.ready();
  if (signal.aborted) return;
  progress.set(0.6, "Compiling");
  runtime = world.bind(app);
  livingSky.bind(app);
  applyStartMode();
  render(STEP);
  const renderer = app;
  if (renderer.camera) {
    await warmOpening(CH, renderer.camera, id => renderer.nodes.get(id),
      (kind, position) => STORM ? renderer.effects?.burst(kind, position, { camera: false }) : undefined,
      dt => stepCumulusFrame(renderer, dt), () => renderer.precompile?.(undefined, { signal }), signal);
    if (signal.aborted) return;
    stepCumulusFrame(renderer, 0);
  }
  warmResult = await warmPrograms(app, { environmentTimeoutMs: 15_000, textureTimeoutMs: 15_000 });
  if (signal.aborted) return;
  progress.done();
  last = performance.now();
  stepper.tick(last);
  ready = true;
  scheduleLoop();
  await ui.ready();
  if (signal.aborted) return;
  releaseRouteReady();
}

function holdRouteReadyMarker(): () => void {
  const body = document.body;
  const page = window as unknown as { __AURA3D_ROUTE_READY__?: unknown };
  let heldVal: unknown;
  let engineReady = false;
  let released = false;
  const take = (): void => {
    if (body.dataset.aura3dReady !== "true") return;
    engineReady = true;
    heldVal = page.__AURA3D_ROUTE_READY__ ?? heldVal;
    delete body.dataset.aura3dReady;
    delete page.__AURA3D_ROUTE_READY__;
  };
  const observer = typeof MutationObserver === "function" ? new MutationObserver(take) : null;
  observer?.observe(body, { attributes: true, attributeFilter: ["data-aura3d-ready"] });
  take();
  return () => {
    if (released) return;
    released = true;
    observer?.disconnect();
    if (signal.aborted) return;
    take();
    if (body.dataset.aura3dReady === "error") return;
    if (!engineReady) return;
    body.dataset.aura3dReady = "true";
    if (heldVal !== undefined) page.__AURA3D_ROUTE_READY__ = heldVal;
  };
}

boot().catch((error) => {
  if (signal.aborted) return;
  errors.push(String((error as Error)?.stack ?? error));
  if (ui) ui.fail(String((error as Error)?.message ?? error));
  else if (hudEl) { hudEl.style.display = ""; hudEl.textContent = `error: ${String(error)}`; }
});
