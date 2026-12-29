/**
 * Number Surge boot: loading bar → buildWorld → createAuraApp (production) → bind →
 * warmPrograms → createFixedStepLoop. Pointer/keyboard steering, pause/visibility,
 * adaptive DPR, QA hooks (`__AURA_NUMBER_SURGE__`), route health, localStorage
 * best/mute/motion/howtoSeen, and the How to play dialog (auto-opens on the first Play). The sim is pure; everything here is presentation.
 *
 * Query params: seed=N, manual=1, autoplay=1 (aliases autostart=1, autopilot=1: skip the title, the autopilot plays
 * through the normal input path, results hold ~3 s then the run restarts, forever), warmup=N, dpr=N,
 * motion=reduced|full. KeyO toggles the autopilot during play.
 */
import "../../showcase-port-shared/hud-tokens.css";
import { createAuraApp, createAuraRouteHealthSnapshot, createFixedStepLoop, installQaHooks, readQaParams, type AuraApp } from "@aura3d/engine";
import { createImpactRig, HUD_THEMES, warmPrograms } from "@aura3d/engine/game";
import { drainPopups } from "../../../examples/shared/runner-kit/index";
import { createLoadingProgress, followAppLoading } from "../../../examples/shared/loading-progress";
import { labAppOptions, readLabFlags } from "../../../examples/shared/lab-flags";
import { MotionComfort } from "../../../examples/shared/motion-comfort";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { CONFIG, IDLE, NumberSurgeSim, TRACE_COLUMNS, replay, type Input, type Phase } from "./sim";
import { ChaseCamera, SteadyCamera, createNumberSurgePresenter } from "./presentation";
import { buildWorld, type WorldRuntime } from "./world";
import { CYBER_NEON_LUT, LOOK } from "./look";
import { NumberSurgeHud } from "./hud";
import { FxDriver, diffFx } from "./fx";
import { createNumberSurgeSound, diffSounds, type AudioFrame } from "./audio";
import { AUTOPLAY_PILOT, Autopilot } from "./autopilot";
import { createHowto } from "./howto";

const PHASE_CODE: Record<Phase, number> = { splash: 0, playing: 1, bursting: 2, gameOver: 3 };

const config = readQaParams({
  seed: { type: "number", default: 20261103 },
  manual: { type: "flag" },
  autoplay: { type: "flag" },
  autostart: { type: "flag" },
  autopilot: { type: "flag" },
  warmup: { type: "number", default: 30 },
  dpr: { type: "number", default: 0 },
  motion: { type: "string", default: "" }
});

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`number-surge: #${id} is missing`);
  return el as T;
};
const canvas = $<HTMLCanvasElement>("app");

let sim = new NumberSurgeSim(config.seed);
let app: AuraApp | undefined;
let runtime: WorldRuntime | undefined;
let ready = false;
const lifetime = new AbortController();
const { signal } = lifetime;
let scoreFrame: number | undefined;
let steps = 0;
let renderFailed = false;
/** `?autoplay=1`, with `?autostart=1` and `?autopilot=1` kept as aliases. */
const autoplay = config.autoplay || config.autostart || config.autopilot;
let pilot: Autopilot | null = autoplay ? new Autopilot(AUTOPLAY_PILOT) : null;
const pending: Input = { ...IDLE };
let nextPopupSeq = 0;
let popupsShown = 0;
let fovPunch = 0;

const chase = new ChaseCamera();
const steady = new SteadyCamera();

/** Presentation-only jitter (camera shake visuals): never the gameplay RNG stream. */
let jitterSeed = 0x9e3779b9;
const jitter = (): number => {
  jitterSeed = (jitterSeed * 1664525 + 1013904223) >>> 0;
  return jitterSeed / 4294967296;
};

const sound = createNumberSurgeSound();
let fx: FxDriver | undefined;
let prevAudio: AudioFrame | null = null;
let prevEvents: import("./sim").EventCounters | null = null;
let lastPhase: Phase = "splash";
let keyDir = 0;
let paused = false;
let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage unavailable */
    }
  }
};
const howto = createHowto($("howto-screen"), $<HTMLButtonElement>("btn-howto-close"), store, signal);
let best = Number(store.get("splatSiblings.number-surge.best")) || 0;
let biggestSmash = Number(store.get("splatSiblings.number-surge.biggestSmash")) || 0;
sound.setMuted(store.get("splatSiblings.number-surge.mute") === "1");
const prefersReduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const storedMotion = config.motion || store.get("splatSiblings.number-surge.motion");
let reducedMotion = storedMotion === "reduced" ? true : storedMotion === "full" ? false : prefersReduced;
let impactRig = createImpactRig({ reducedMotion });
let impactState = impactRig.step(0);
// The presenter snapshots once at construction and reads `reducedMotion`, so it must be created after that
// declaration (creating it earlier is a temporal-dead-zone ReferenceError at module load).
const presenter = createNumberSurgePresenter(() => sim, () => (reducedMotion ? steady.cur : chase.cur));

// Align CSS custom properties with `HUD_THEMES["arcade-neon"]` (licensed typography + neon tokens).
for (const [k, v] of Object.entries(HUD_THEMES["arcade-neon"])) {
  document.documentElement.style.setProperty(k, v);
}

const hud = new NumberSurgeHud({
  hud: $("hud"),
  score: $("hud-score"),
  best: $("hud-best"),
  comboFill: $("combo-fill"),
  mult: $("hud-mult"),
  number: $("hud-number"),
  wall: $("hud-wall"),
  bossPill: document.getElementById("hud-boss-pill"),
  shield: $("hud-shield"),
  x2: $("hud-x2"),
  laneRail: document.getElementById("lane-rail"),
  laneThumb: document.getElementById("lane-thumb")
});

/* ------------------------------------------------------------------ HUD, popups, results */

function drainPopupDom(): void {
  const drained = drainPopups(sim.popups, nextPopupSeq);
  nextPopupSeq = drained.nextSeq;
  const host = $("popups");
  if (config.manual && drained.fresh.length > 0) host.replaceChildren();
  for (const p of drained.fresh) {
    popupsShown += 1;
    const el = document.createElement("div");
    el.className = "popup";
    // Dual-coded decision feedback: gold `OPTIMAL!` on superior gate picks vs muted `SAFE` on suboptimal positive picks.
    const isGateOp = /^[+×−÷]/.test(p.text);
    const isPositiveOp = /^[+×]/.test(p.text);
    if (isGateOp && p.color === "#3ef2ff") {
      el.textContent = `${p.text} · OPTIMAL!`;
      el.style.color = "#ffd84d";
      el.classList.add("popup-optimal");
    } else if (isGateOp && isPositiveOp && p.color === "#ff4fd8") {
      el.textContent = `${p.text} · SAFE`;
      el.style.color = "#a9b8d8";
      el.classList.add("popup-safe");
    } else {
      el.textContent = p.text;
      el.style.color = p.color;
    }
    el.style.fontSize = `${Math.round(22 * p.size)}px`;
    host.appendChild(el);
    el.addEventListener("animationend", () => el.remove());
    while (host.children.length > 4) host.firstElementChild?.remove();
  }
}

const isPageHidden = (): boolean =>
  typeof document !== "undefined" && (document.visibilityState === "hidden" || document.hidden);

function showResults(): void {
  const o = sim.o;
  const final = Math.floor(o.score);
  const isBest = final > best;
  if (isBest) {
    best = final;
    store.set("splatSiblings.number-surge.best", String(best));
  }
  if (o.biggestSmash > biggestSmash) {
    biggestSmash = o.biggestSmash;
    store.set("splatSiblings.number-surge.biggestSmash", String(biggestSmash));
  }
  $("final-best").textContent = best.toLocaleString();
  $("final-distance").textContent = `${Math.floor(o.distance).toLocaleString()} m`;
  $("final-walls").textContent = String(o.wallsSmashed);
  $("final-smash").textContent = String(Math.max(o.biggestSmash, 0));
  $("new-best").hidden = !isBest;
  const out = $("final-score");
  if (config.manual || isPageHidden()) {
    out.textContent = final.toLocaleString();
    return;
  }
  if (scoreFrame !== undefined) cancelAnimationFrame(scoreFrame);
  const startedAt = performance.now();
  const step = (): void => {
    scoreFrame = undefined;
    if (signal.aborted) return;
    if (isPageHidden()) {
      out.textContent = final.toLocaleString();
      return;
    }
    const t = Math.min(1, (performance.now() - startedAt) / 800);
    out.textContent = Math.floor(final * (1 - Math.pow(1 - t, 3))).toLocaleString();
    if (t < 1 && sim.o.phase === "gameOver" && !isPageHidden()) scoreFrame = requestAnimationFrame(step);
  };
  step();
}

function reactToFrame(): void {
  const o = sim.o;
  fx ??= new FxDriver(document.body, () => reducedMotion);
  const frame: AudioFrame = { phase: o.phase, events: { ...o.events } };
  for (const event of diffSounds(prevAudio, frame)) sound.play(event.sound, event.level);
  prevAudio = frame;
  const bursts = diffFx(prevEvents, o.events);
  prevEvents = { ...o.events };
  fovPunch = fx.apply(bursts);
  if (!reducedMotion) {
    for (const b of bursts) {
      if (b.shake > 0) chase.addShake(b.shake);
      if (!config.manual && !pilot) {
        if (b.cue === "smash") {
          impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.54, fovKickDeg: 4.2 });
          breachSlowMoTimer = 0.24;
          breachStepBudget = 0;
        } else if (b.cue === "wallBlock") {
          impactRig.trigger({ freezeSeconds: 0.028, trauma: 0.32, fovKickDeg: 1.8 });
        } else if (
          b.cue === "milestone" ||
          b.cue === "powerup" ||
          (b.cue === "pickGood" && o.combo > 0 && o.combo % CONFIG.COMBO_PER_MULT === 0)
        ) {
          impactRig.trigger({ freezeSeconds: 0.024, trauma: 0.22, fovKickDeg: 2.2 });
        } else if (b.cue === "pickGood") {
          impactRig.trigger({ freezeSeconds: 0, trauma: 0.08, fovKickDeg: 1.0 });
        }
      }
    }
  }
  fx.vignette(o.mult, o.scoreX2Timer > 0, performance.now() / 1000);
  if (o.phase !== lastPhase) {
    if (o.phase === "bursting") fx.reveal(true);
    // The red burst disc covers the frame only while bursting; it fades on the results screen so the city shows through the translucent panel.
    if (o.phase === "splash" || o.phase === "playing" || o.phase === "gameOver") fx.reveal(false);
    $("splash-screen").hidden = o.phase !== "splash";
    $("gameover-screen").hidden = o.phase !== "gameOver";
    if (o.phase === "gameOver") showResults();
    if (o.phase !== "playing") $("popups").replaceChildren();
    sound.setIntensity(o.phase === "playing" || o.phase === "bursting" ? "play" : o.phase === "gameOver" ? "over" : "title");
    lastPhase = o.phase;
  }
  $("splash-best").textContent = `best ${best.toLocaleString()}`;
}

function updateHud(): void {
  hud.update(sim.o, best);
  drainPopupDom();
  reactToFrame();
}

/* ------------------------------------------------------------------ frame */

let lastRenderMs = -1;
/** Brief punchy slow-mo breach timer (s) triggered when smashing through a boss wall. */
let breachSlowMoTimer = 0;
let breachStepBudget = 0;

/** Smears what sweeps across the screen (flash safety, WCAG 2.3.1). The road scrolls past a camera that keeps its place, so the
 * road's speed is passed on as the camera's travel. */
let comfort: MotionComfort | undefined;
const comfortTravel: [number, number, number] = [0, 0, 0];

function render(live = false): void {
  if (!app || !runtime || renderFailed || isPageHidden()) return;
  try {
    const shown = live ? presenter.present(loop, true) : undefined;
    if (shown && reducedMotion) shown.cam = steady.at(loop.alpha);
    runtime.update(sim, canvas.clientWidth / Math.max(1, canvas.clientHeight), {
      ...(shown ? { shown } : {}),
      reducedMotion,
      fovPunch: fovPunch + impactState.fovDeltaDeg,
      shakeOffset: impactState.shakeOffset,
      shakeRoll: impactState.shakeRoll
    });
    // Idol wow pass: advance the engine clock by the real frame time; the rigged squad / guard clips play on the
    // engine's pose mixer, which advances by engine dt (`step(0)` would hold them at the crossfade start: bind T-pose).
    const nowMs = typeof performance !== "undefined" ? performance.now() : 0;
    const frameDt = lastRenderMs < 0 ? 0 : Math.min(0.1, Math.max(0, (nowMs - lastRenderMs) / 1000));
    lastRenderMs = nowMs;
    comfortTravel[2] = sim.o.phase === "playing" ? -sim.o.speed : 0;
    comfort?.update(frameDt, canvas.clientWidth / Math.max(1, canvas.clientHeight), {
      x: shown?.laneOffset ?? sim.o.laneOffset, y: 0.7, z: 0, halfWidth: 1.4, halfHeight: 1.3, halfDepth: 1.3
    }, comfortTravel);
    app.step(frameDt);
  } catch (error) {
    renderFailed = true;
    qa.reportError(error);
    $("render-error").hidden = false;
    $("render-error-msg").textContent = error instanceof Error ? error.message : String(error);
    throw error;
  }
}

function advance(input: Input): void {
  sim.advance(input);
  chase.step(sim.o, jitter);
  steady.step(sim.o);
  fovPunch = fx ? fx.step() : 0;
  steps += 1;
}

const loop = createFixedStepLoop({
  manual: config.manual,
  isActive: () => ready && !paused && !howto.isOpen && !isPageHidden(),
  schedule: (cb) => (isPageHidden() ? 0 : requestAnimationFrame(cb)),
  cancel: (id) => cancelAnimationFrame(Number(id)),
  step() {
    if (isPageHidden()) return;
    if (impactState.frozen && !config.manual && !pilot) return;
    // Brief punchy slow-mo breach (~0.32x for 0.24 s) while Voronoi boss-wall debris explodes across camera
    if (breachSlowMoTimer > 0 && !config.manual && !pilot && !reducedMotion) {
      breachSlowMoTimer = Math.max(0, breachSlowMoTimer - CONFIG.DT);
      breachStepBudget += 0.34;
      if (breachStepBudget < 1) return;
      breachStepBudget -= 1;
    }
    if (keyDir !== 0 && sim.o.phase === "playing") pending.dx += keyDir * 0.22;
    const input: Input = pilot ? pilot.next(sim, steps) : { ...pending };
    pending.start = pending.down = pending.up = false;
    pending.dx = 0;
    advance(input);
    presenter.afterStep();
  },
  render(frameSeconds) {
    if (isPageHidden()) return;
    impactState = impactRig.step(frameSeconds);
    render(!config.manual && sim.o.phase === "playing");
    updateHud();
    sampleQuality(frameSeconds);
  }
});

/* ------------------------------------------------------------------ adaptive DPR */

const coarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const defaultMaxDpr = coarsePointer ? 1.35 : 2;
const deviceRatio = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
let pixelRatio = config.dpr > 0 ? config.dpr : Math.min(defaultMaxDpr, deviceRatio);
const frameSamples: number[] = [];
function sampleQuality(frameSeconds: number): void {
  if (config.dpr > 0 || config.manual || pixelRatio <= 1 || sim.o.phase !== "playing" || frameSamples.length >= 90) return;
  frameSamples.push(frameSeconds);
  if (frameSamples.length < 90) return;
  const median = [...frameSamples].sort((a, b) => a - b)[45] as number;
  if (median > 0.028) {
    pixelRatio = 1;
    app?.setPixelRatio?.(1);
  }
}

/* ------------------------------------------------------------------ boot */

async function boot(): Promise<void> {
  const startButton = $<HTMLButtonElement>("btn-start");
  const loading = createLoadingProgress({
    element: $("load-bar"),
    onProgress: (fraction) => {
      $("load-fill").style.width = `${Math.round(fraction * 100)}%`;
    }
  });
  startButton.setAttribute("aria-busy", "true");
  loading.set(0.1);
  try {
    await Promise.allSettled([
      document.fonts.load('500 32px "DIN Pro"'),
      document.fonts.load('600 24px "Whitney"')
    ]);
  } catch {
    /* the canvas labels fall back to the default face */
  }
  loading.set(0.25);
  const world = buildWorld({ sim, aspect: canvas.clientWidth / Math.max(1, canvas.clientHeight), look: LOOK });
  // WebGPU by default: it draws 0.98 times the WebGL2 frames here (real GPU, 2026-12-24); WebGL2 is the fallback and ?backend=webgl2 opts out.
  const lab = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
  app = createAuraApp(canvas, {
    autoStart: false,
    resize: true,
    pixelRatio: { max: pixelRatio, min: 1 },
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic", ...lab.renderer },
    output: {
      preset: "neon-night",
      toneMapping: "agx",
      exposure: 1.05,
      lut: { texture: CYBER_NEON_LUT.texture, size: CYBER_NEON_LUT.size, intensity: 0.22 },
      dither: true,
      ...lab.output
    } as never,
    ...(lab.worker ? { worker: lab.worker } : {}),
    scene: world.scene
  });
  // 5.8.0 `app.loading`: the bar follows the scene model loads while `app.ready()` is pending.
  const stopFollowingModels = followAppLoading(loading, app.loading, 0.25, 0.5);
  // A host can dispose the app while loading or while the game owns its own RAF.
  app.onRenderTermination?.(({ state }) => {
    if (state !== "disposed") return;
    ready = false;
    lifetime.abort();
    loop.stop();
    if (scoreFrame !== undefined) cancelAnimationFrame(scoreFrame);
    runtime = undefined;
    comfort?.dispose();
    comfort = undefined;
    app = undefined;
    dropInput();
    qa.uninstall();
    sound.dispose();
  });
  try {
    await loading.track(app.ready(), 1);
  } finally {
    stopFollowingModels();
  }
  if (signal.aborted) return;
  loading.set(0.5);
  runtime = world.bind(app);
  comfort = new MotionComfort(app);
  runtime.update(sim, canvas.clientWidth / Math.max(1, canvas.clientHeight));
  runtime.warm(true);
  loading.set(0.65);
  try {
    // Exercise the skinned guard poses before the compiler settles at zero delta.
    app.step(1 / 60);
    warmResult = await warmPrograms(app, { maxFrames: 6 });
  } catch (error) {
    if (!signal.aborted) qa.reportError(error);
  }
  if (signal.aborted) return;
  runtime.warm(false);
  ready = true;
  loading.done();
  const loadBar = document.getElementById("load-bar");
  if (loadBar) loadBar.hidden = true;
  startButton.removeAttribute("aria-busy");
  if (autoplay) {
    for (let i = 0; i < config.warmup; i += 1) advance(IDLE);
    steps = 0;
    if (!pilot) pilot = new Autopilot(AUTOPLAY_PILOT);
  }
  render();
  updateHud();
}

/* ------------------------------------------------------------------ pointer + keyboard input */

let lastX = 0;
let dragging = false;
/** Pixels of drag per world unit of steering target. */
const DRAG_GAIN = 1 / 90;

addEventListener("pointerdown", (e) => {
  void sound.unlock();
  if (config.manual || pilot) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest?.(".no-steer")) return;
  if (paused) return;
  if (sim.o.phase === "splash") {
    requestStart();
    if (howto.isOpen) return;
  } else if (sim.o.phase === "playing") pending.down = true;
  dragging = true;
  lastX = e.clientX;
  try {
    canvas.setPointerCapture?.(e.pointerId);
  } catch {
    /* the pointer is already gone */
  }
}, { signal });
addEventListener("pointermove", (e) => {
  if (config.manual || pilot || !dragging) return;
  pending.dx += (e.clientX - lastX) * DRAG_GAIN;
  lastX = e.clientX;
}, { signal });
const release = (): void => {
  if (config.manual || pilot) return;
  dragging = false;
  pending.up = true;
};
addEventListener("pointerup", release, { signal });
addEventListener("pointercancel", release, { signal });
canvas.addEventListener("lostpointercapture", () => {
  if (dragging) release();
}, { signal });

const KEY_DIR: Record<string, number> = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
const held = new Set<string>();
function dropInput(): void {
  held.clear();
  keyDir = 0;
  if (dragging) pending.up = true;
  dragging = false;
}
addEventListener("blur", dropInput, { signal });
addEventListener("keydown", (e) => {
  void sound.unlock();
  if (config.manual || e.repeat) return;
  if (e.code === "KeyO") {
    toggleAutopilot();
    return;
  }
  if (e.code === "KeyM") {
    toggleMute();
    return;
  }
  if (e.code === "KeyP" || e.code === "Escape") {
    setPaused(!paused);
    return;
  }
  if (paused || pilot) return;
  if (e.code === "Space" || e.code === "Enter") {
    e.preventDefault();
    if (sim.o.phase === "splash") requestStart();
    else if (sim.o.phase === "gameOver") restart();
    return;
  }
  if (e.code in KEY_DIR) {
    e.preventDefault();
    held.add(e.code);
    keyDir = [...held].reduce((sum, k) => sum + (KEY_DIR[k] ?? 0), 0);
  }
}, { signal });
addEventListener("keyup", (e) => {
  if (!(e.code in KEY_DIR)) return;
  held.delete(e.code);
  keyDir = [...held].reduce((sum, k) => sum + (KEY_DIR[k] ?? 0), 0);
}, { signal });

/* ------------------------------------------------------------------ pause, settings, buttons */

/** KeyO: hand the run to the autopilot (from the real steering target) or take it back. */
function toggleAutopilot(): void {
  dropInput();
  if (pilot) {
    pilot = null;
    return;
  }
  if (howto.isOpen) howto.close();
  pilot = new Autopilot(AUTOPLAY_PILOT);
  pilot.sync(sim);
  // Step 0 means "press start"; mid-run the autopilot must steer, not restart.
  if (sim.o.phase !== "splash") steps = Math.max(1, steps);
  if (paused) setPaused(false);
}

function setPaused(on: boolean): void {
  if (on && sim.o.phase !== "playing") on = false;
  paused = on;
  $("pause-screen").hidden = !paused;
  if (paused) dropInput();
  if (paused || document.hidden) void sound.suspend();
  else void sound.resume();
  loop.resetAccumulator();
}
document.addEventListener("visibilitychange", () => {
  if (isPageHidden()) {
    dropInput();
    loop.stop();
    if (!config.manual && !pilot) setPaused(true);
    void sound.suspend();
  } else {
    loop.resetAccumulator();
    if (!config.manual) loop.start();
    if (!paused) {
      void sound.resume();
      render(!config.manual && sim.o.phase === "playing");
    }
  }
}, { signal });
$("btn-resume").addEventListener("click", () => setPaused(false), { signal });
$("btn-pause").addEventListener("click", () => {
  if (!config.manual && !pilot) setPaused(!paused);
}, { signal });

/**
 * Start from the splash. The very first Play (no `howtoSeen` in storage) opens the How to play
 * dialog instead; its "Got it - Play" button (or Esc/Enter/Space) closes it and starts the run.
 */
function requestStart(): void {
  if (howto.isOpen) return;
  if (!howto.seen && !config.manual && !pilot) {
    openHowto("GOT IT — PLAY", () => {
      if (sim.o.phase === "splash") pending.start = true;
    });
    return;
  }
  pending.start = true;
}
function openHowto(primaryLabel = "GOT IT", then?: () => void): void {
  if (config.manual || pilot) return;
  dropInput();
  howto.open({
    primaryLabel,
    onClose: () => {
      loop.resetAccumulator();
      then?.();
    }
  });
}
$("btn-howto").addEventListener("click", () => openHowto(), { signal });
$("btn-howto-pause").addEventListener("click", () => openHowto(), { signal });

function restart(): void {
  sim.begin();
  presenter.reset();
  chase.reset();
  steady.reset();
  impactRig.reset();
  impactState = impactRig.step(0);
  prevAudio = null;
  prevEvents = null;
  pilot?.reset();
}
$("btn-start").addEventListener("click", () => {
  void sound.unlock();
  if (config.manual || pilot) return;
  if (ready && sim.o.phase === "splash") requestStart();
}, { signal });
$("btn-restart").addEventListener("click", () => {
  if (config.manual || pilot) return;
  restart();
}, { signal });

const muteButton = $<HTMLButtonElement>("btn-mute");
const paintMute = (): void => {
  muteButton.textContent = sound.muted ? "sound off" : "sound on";
  muteButton.setAttribute("aria-pressed", String(sound.muted));
};
const toggleMute = (): void => {
  sound.setMuted(!sound.muted);
  store.set("splatSiblings.number-surge.mute", sound.muted ? "1" : "0");
  paintMute();
};
muteButton.addEventListener("click", toggleMute, { signal });
paintMute();

const motionToggle = $<HTMLInputElement>("toggle-motion");
motionToggle.checked = reducedMotion;
motionToggle.addEventListener("change", () => {
  reducedMotion = motionToggle.checked;
  impactRig = createImpactRig({ reducedMotion });
  impactState = impactRig.step(0);
  store.set("splatSiblings.number-surge.motion", reducedMotion ? "reduced" : "full");
  render();
}, { signal });

/* ------------------------------------------------------------------ QA hooks */

function snapshotState() {
  const o = sim.o;
  return {
    ...o,
    phaseCode: PHASE_CODE[o.phase],
    steps,
    rngCount: sim.rngCount,
    rows: o.rows.length,
    gates: o.gates.length,
    walls: o.walls.length,
    powerups: o.powerups.length,
    particles: o.particles.length,
    shards: o.shards.length
  };
}

/* Script text for QA replay: `<steps>x[SDU T]*|- dx=<n>` per line (# comments allowed), or a JSON/input array. */
function parseSurgeScript(text: string | readonly Partial<Input>[]): Input[] {
  if (typeof text !== "string") {
    if (!Array.isArray(text)) throw new Error("number-surge: replay script must be an array or string");
    return text.map((r) => ({ ...IDLE, ...r }));
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) {
    return (JSON.parse(trimmed) as Partial<Input>[]).map((r) => ({ ...IDLE, ...r }));
  }
  const out: Input[] = [];
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.replace(/#.*$/, "").trim();
    if (line === "") continue;
    const m = /^(\d+)x([SDUT]*|-)\s+dx=(-?\d+(?:\.\d+)?)$/.exec(line);
    if (!m) throw new Error(`number-surge script line ${i + 1}: cannot parse "${line}"`);
    const flags = m[2] === "-" ? "" : (m[2] as string);
    const frame: Input = {
      start: flags.includes("S"),
      down: flags.includes("D"),
      up: flags.includes("U"),
      tap: flags.includes("T"),
      dx: Number(m[3])
    };
    for (let s = 0; s < Number(m[1]); s += 1) out.push({ ...frame });
  }
  return out;
}

const qa = installQaHooks("number-surge", {
  ready: () => ready,
  seed: config.seed,
  state: snapshotState,
  traceRow: () => sim.traceRow(steps),
  traceColumns: TRACE_COLUMNS,
  app: () => app,
  routeHealth: () => (app ? createAuraRouteHealthSnapshot(app, { parityIds: [] }) : null),
  nodeCount: () => runtime?.nodeCount ?? 0,
  begin() {
    advance({ ...IDLE, start: true });
    render();
    updateHud();
  },
  stepFrames(n: number, input?: Partial<Input>) {
    for (let i = 0; i < n; i += 1) advance(i === 0 ? { ...IDLE, ...input } : IDLE);
    render();
    updateHud();
    return snapshotState();
  },
  replay(text: string | readonly Partial<Input>[], warmup = config.warmup, seed = config.seed) {
    return replay(seed, warmup, parseSurgeScript(text)).trace;
  },
  reset(seed = config.seed) {
    sim = new NumberSurgeSim(seed);
    presenter.reset();
    chase.reset();
    steady.reset();
    impactRig = createImpactRig({ reducedMotion });
    impactState = impactRig.step(0);
    steps = 0;
    nextPopupSeq = 0;
    prevAudio = null;
    prevEvents = null;
    lastPhase = "splash";
    pilot = autoplay ? new Autopilot(AUTOPLAY_PILOT) : null;
    render();
    updateHud();
  },
  extras: {
    get booted(): boolean {
      return ready;
    },
    runAutopilot(n: number, reckless = false) {
      const driver = new Autopilot({ maxDx: 0.35, reckless });
      for (let i = 0; i < n; i += 1) {
        if (reckless && sim.o.phase === "gameOver") break;
        advance(driver.next(sim, sim.o.phase === "playing" ? i + 1 : i));
      }
      render();
      updateHud();
      return snapshotState();
    },
    autopilot(on: boolean) {
      pilot = on ? new Autopilot(AUTOPLAY_PILOT) : null;
      steps = 0;
    },
    restart() {
      restart();
      render();
      updateHud();
      return snapshotState();
    },
    presentation() {
      return {
        popupsShown,
        nextPopupSeq,
        uploadedVertices: runtime?.uploadedVertices ?? 0,
        pixelRatio,
        paused,
        howtoOpen: howto.isOpen,
        howtoSeen: howto.seen,
        reducedMotion,
        warm: warmResult,
        look: LOOK.id,
        biggestSmashPersisted: biggestSmash
      };
    },
    setting(which: "motion", on: boolean) {
      reducedMotion = on;
      impactRig = createImpactRig({ reducedMotion });
      impactState = impactRig.step(0);
      motionToggle.checked = on;
      render();
      updateHud();
    },
    pause(on: boolean) {
      setPaused(on);
      return paused;
    }
  }
});

if (!isPageHidden()) loop.start();
boot().catch((error) => {
  if (signal.aborted) return;
  qa.reportError(error);
  $("render-error").hidden = false;
  $("render-error-msg").textContent = error instanceof Error ? error.message : String(error);
});