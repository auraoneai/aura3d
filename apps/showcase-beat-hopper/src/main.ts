/**
 * Beat Hopper boot: loading bar → world → createAuraApp → warm programs → fixed-step loop. Three lanes: a horizontal
 * drag/swipe or ArrowLeft/ArrowRight/A/D steers, a tap (short, little movement) hops on release, Space/ArrowUp/W hop
 * on keydown, a still hold or held ArrowDown/S ducks (the sim tells a drag from a tap by travel; input.ts maps keys).
 * Music is scheduled from sim beat diffs (audio.ts), never a wall clock.
 *
 * Query parameters: `seed=N`, `manual=1` (sim advances only through QA stepFrames), `autoplay=1` (aliases
 * `autopilot=1`, `autostart=1`: skips the title and How to play, the computer plays through ordinary Inputs and, after
 * ~3 s of results, restarts forever; KeyO toggles the autopilot in play), `warmup=N` (idle splash frames before
 * autoplay starts, default 30), `dpr=N`, `motion=reduced|full`.
 * Settings persist under `splatSiblings.beat-hopper.best/.mute/.motion/.howtoSeen` (guarded localStorage). The How to
 * play dialog opens on the first Play press; while it is open the loop is held, so the run neither starts nor advances.
 */
import "../../showcase-port-shared/hud-tokens.css";
import { createAuraApp, createAuraRouteHealthSnapshot, createFixedStepLoop, installQaHooks, readQaParams, type AuraApp } from "@aura3d/engine";
import { createAutoplayHarness, createGradingLut, createImpactRig, HUD_THEMES, warmPrograms } from "@aura3d/engine/game";
import { createLoadingProgress, followAppLoading } from "../../../examples/shared/loading-progress";
import { labAppOptions, readLabFlags } from "../../../examples/shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { CONFIG, IDLE, BeatHopperSim, TRACE_COLUMNS, replay, type Input } from "./sim";
import { InputQueue, isGameKey } from "./input";
import { AUTOPLAY_PARAMS, AUTOPLAY_RESULTS_SECONDS, Autopilot, autoplayRequested } from "./autopilot";
import { BeatHopperSound, diffSounds, type FrameState } from "./audio";
import { ScreenFx, flashFor, flashStrength } from "./fx";
import { ChaseCamera, cardPose, createBeatPresenter, shownOf } from "./presentation";
import { BLOOM_BASE, buildWorld, type WorldRuntime } from "./world";
import { Hud, hudElements } from "./hud";
import { QA_CROPS, beatPulse } from "./look";

const config = readQaParams({
  seed: { type: "number", default: 20261101 },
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
  if (!el) throw new Error(`beat-hopper: #${id} is missing`);
  return el as T;
};
const canvas = $<HTMLCanvasElement>("app");

let sim = new BeatHopperSim(config.seed);
const rig = new ChaseCamera(sim);
const presenter = createBeatPresenter(() => shownOf(sim, rig.cur));
let app: AuraApp | undefined;
let runtime: WorldRuntime | undefined;
let ready = false;
let disposed = false;
let steps = 0;
// Align CSS tokens with `HUD_THEMES["arcade-neon"]`.
for (const [k, v] of Object.entries(HUD_THEMES["arcade-neon"])) {
  document.documentElement.style.setProperty(k, v);
}

/** `?autoplay=1` (or its aliases `?autopilot=1` / `?autostart=1`): hands-free play managed via `createAutoplayHarness`. */
const autoplay = autoplayRequested(location.search);
let pilot: Autopilot | null = autoplay ? new Autopilot(AUTOPLAY_PARAMS) : null;
const autoplayHarness = createAutoplayHarness<Input>({
  enabled: autoplay,
  restartDelay: AUTOPLAY_RESULTS_SECONDS,
  idle: IDLE,
  bot: {
    step: () => (pilot ? pilot.next(sim, steps) : IDLE)
  },
  isFinished: () => sim.o.phase === "gameOver",
  onRestart: () => restart()
});
/** KeyO turned the pilot off while it may have been holding a duck: release it on the next step. */
let pilotReleasePending = false;
let renderFailed = false;
const queue = new InputQueue();
/** Drop focus from any button so Space/Enter during play never activate it (keyboard input is window-level). */
const releaseFocus = (): void => {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) active.blur();
};

const sound = new BeatHopperSound();
let fx: ScreenFx | undefined;
let hud: Hud | undefined;
let prevFrame: FrameState | null = null;
let lastPhase = "splash";
let phaseStart = 0;
let paused = false;
let howtoOpen = false;
let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;

const store = {
  get(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } }
};
let best = Number(store.get("splatSiblings.beat-hopper.best")) || 0;
sound.setMuted(store.get("splatSiblings.beat-hopper.mute") === "1");
const prefersReduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const storedMotion = config.motion || store.get("splatSiblings.beat-hopper.motion") || "";
let reducedMotion = storedMotion === "reduced" ? true : storedMotion === "full" ? false : prefersReduced;
const IDLE_IMPACT = {
  simDt: 0,
  frozen: false,
  shakeOffset: [0, 0, 0] as readonly [number, number, number],
  shakeRoll: 0,
  fovDeltaDeg: 0
};
let impact = createImpactRig({ reducedMotion });
let impactState = IDLE_IMPACT;

const frameOf = (): FrameState => {
  const o = sim.o;
  // Dodges and orb pickups chime with the GOOD cue.
  return { phase: o.phase, beatIndex: o.beatIndex, pose: o.pose, combo: o.combo, mult: o.mult, perfect: o.perfect, good: o.good + o.dodges + o.orbs, miss: o.miss, milestones: o.milestones };
};

/* ------------------------------------------------------------------ results */

function showResults(): void {
  const o = sim.o;
  const final = o.score;
  const isBest = final > best;
  if (isBest) {
    best = final;
    store.set("splatSiblings.beat-hopper.best", String(best));
  }
  $("result-best").textContent = isBest ? `NEW BEST! ${best}` : `BEST ${best}`;
  $("result-perfect").textContent = String(o.perfect);
  $("result-good").textContent = String(o.good);
  $("result-miss").textContent = String(o.miss);
  $("result-combo").textContent = String(o.maxCombo);
  const out = $("result-score");
  if (config.manual) {
    out.textContent = String(final);
    return;
  }
  const startedAt = performance.now();
  const step = (): void => {
    if (document.hidden || document.visibilityState === "hidden") {
      out.textContent = String(final);
      return;
    }
    const t = Math.min(1, (performance.now() - startedAt) / 800);
    out.textContent = String(Math.floor(final * (1 - Math.pow(1 - t, 3))));
    if (t < 1 && sim.o.phase === "gameOver") requestAnimationFrame(step);
  };
  if (document.hidden || document.visibilityState === "hidden") {
    out.textContent = String(final);
    return;
  }
  step();
}

/* ------------------------------------------------------------------ audio + screen effects */

function reactToFrame(): void {
  const o = sim.o;
  fx ??= new ScreenFx();
  const frame = frameOf();
  sound.onFrame(prevFrame, frame);
  if (!config.manual) {
    for (const event of diffSounds(prevFrame, frame)) {
      const flash = flashFor(event);
      if (flash) fx.flash(flash.color, flashStrength(flash.strength, reducedMotion));
      if (event.sound === "perfect") impact.trigger({ fovKickDeg: 1.85, trauma: 0.08 });
      else if (event.sound === "good") impact.trigger({ fovKickDeg: 0.85 });
      else if (event.sound === "milestone") impact.trigger({ fovKickDeg: 2.25, trauma: 0.14 });
      else if (event.sound === "miss") impact.trigger({ freezeSeconds: 0.035, trauma: 0.52, fovKickDeg: -1.4 });
    }
  }
  prevFrame = frame;
  fx.vignette(o.mult, false, "#120926", o.t, reducedMotion);
  if (o.phase !== lastPhase) {
    phaseStart = o.t;
    if (o.phase === "playing") releaseFocus();
    if (o.phase === "gameOver") showResults();
    if (o.phase !== "playing" && o.phase !== "bursting") $("popups").replaceChildren();
    lastPhase = o.phase;
  }
  $("splash-screen").classList.toggle("hidden", o.phase !== "splash");
  $("gameover-screen").classList.toggle("hidden", o.phase !== "gameOver");
  $("splash-best").textContent = `BEST ${best}`;
}

/* ------------------------------------------------------------------ frame */

let lastRenderMs = -1;

function render(live = false): void {
  if (!app || !runtime || renderFailed) return;
  try {
    const shown = live ? presenter.present(loop, true) : undefined;
    const card = config.manual ? null : cardPose(sim.o.phase, sim.o.t - phaseStart);
    const camera = card ?? rig.at(live ? loop.alpha : 1, sim, reducedMotion);
    if (!config.manual) {
      const pulse = reducedMotion ? 0 : beatPulse(shown?.t ?? sim.o.t, CONFIG.BEAT);
      try {
        app.post?.setEffect("bloom", { intensity: reducedMotion ? BLOOM_BASE : BLOOM_BASE + 0.14 * pulse });
      } catch {
        /* stub post surface */
      }
    }
    const fftBands = sound.sampleSpectrum(shown?.t ?? sim.o.t, sim.o.phase === "playing", sim.o.mult, reducedMotion);
    runtime.update(sim, canvas.clientWidth / Math.max(1, canvas.clientHeight), {
      ...(shown ? { shown } : {}),
      camera,
      reducedMotion,
      fovKickDeg: impactState.fovDeltaDeg,
      shakeOffset: impactState.shakeOffset,
      shakeRoll: impactState.shakeRoll,
      fftBands
    });
    // Idol wow pass: advance the engine clock by the real frame time. The skater-bot's GLB clips play on the engine's
    // pose mixer, which advances by engine dt; `step(0)` froze it at the crossfade start (weight 0: bind T-pose).
    const nowMs = typeof performance !== "undefined" ? performance.now() : 0;
    const frameDt = lastRenderMs < 0 ? 0 : Math.min(0.1, Math.max(0, (nowMs - lastRenderMs) / 1000));
    lastRenderMs = nowMs;
    app.step(frameDt);
  } catch (error) {
    renderFailed = true;
    qa.reportError(error);
    throw error;
  }
}

function advance(input: Input): void {
  sim.advance(input);
  rig.step(sim);
  pilot?.observe(sim);
  steps++;
}

let hudDuckHeld = false;
let hudDuckReleaseSimT = -1;

const loop = createFixedStepLoop({
  manual: config.manual,
  isActive: () => ready && !paused && !howtoOpen,
  step() {
    if (!config.manual && !pilot && impactState.frozen) return;
    if (!hudDuckHeld && hudDuckReleaseSimT >= 0 && sim.o.t >= hudDuckReleaseSimT) {
      hudDuckReleaseSimT = -1;
      queue.duckEnd("hud");
    }
    const typed = queue.take();
    let input: Input = pilot ? (autoplayHarness.step(CONFIG.DT) ?? IDLE) : typed;
    if (pilotReleasePending) {
      pilotReleasePending = false;
      input = { ...input, up: true };
    }
    // Autoplay loop: `createAutoplayHarness` handles results hold + restart; keep direct pilot start compatibility.
    if (pilot && sim.o.phase === "gameOver") {
      if (autoplayHarness.tick(CONFIG.DT) || input.start) {
        if (sim.o.phase === "gameOver") restart();
        return;
      }
    }
    advance(input);
    presenter.afterStep();
  },
  render(frameSeconds) {
    impactState = config.manual ? IDLE_IMPACT : impact.step(frameSeconds);
    render(!config.manual && sim.o.phase === "playing");
    hud?.update(sim, best, config.manual);
    reactToFrame();
    sampleQuality(frameSeconds);
  }
});

/* ------------------------------------------------------------------ adaptive DPR */

const isCoarsePointer = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const isDocumentHidden = (): boolean =>
  document.hidden || document.visibilityState === "hidden";
const computeMaxPixelRatio = (): number => {
  const dprNow = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return config.dpr > 0 ? config.dpr : Math.min(isCoarsePointer() ? 1.35 : 2, dprNow);
};
let pixelRatio = computeMaxPixelRatio();
let qualityCappedToOne = false;
const syncViewportPixelRatio = (): void => {
  if (disposed || qualityCappedToOne) return;
  const next = computeMaxPixelRatio();
  if (Math.abs(next - pixelRatio) > 0.01) {
    pixelRatio = next;
    app?.setPixelRatio?.(Math.max(1, pixelRatio));
  }
};
if (typeof matchMedia === "function") {
  const coarseMql = matchMedia("(pointer: coarse)");
  coarseMql.addEventListener?.("change", syncViewportPixelRatio);
}
addEventListener("resize", syncViewportPixelRatio, { passive: true });
const frameSamples: number[] = [];
function sampleQuality(frameSeconds: number): void {
  if (config.dpr > 0 || config.manual || pixelRatio <= 1 || sim.o.phase !== "playing" || frameSamples.length >= 90) return;
  frameSamples.push(frameSeconds);
  if (frameSamples.length < 90) return;
  const median = [...frameSamples].sort((a, b) => a - b)[45] as number;
  if (median > 0.028) {
    qualityCappedToOne = true;
    pixelRatio = 1;
    app?.setPixelRatio?.(1);
  }
}

/* ------------------------------------------------------------------ boot */

async function boot(): Promise<void> {
  const startButton = $("btn-start");
  const loading = createLoadingProgress({
    element: $("load-bar"),
    onProgress: (fraction) => { $("load-fill").style.width = `${Math.round(fraction * 100)}%`; }
  });
  startButton.setAttribute("aria-busy", "true");
  loading.set(0.1);
  const world = buildWorld({ sim, aspect: canvas.clientWidth / Math.max(1, canvas.clientHeight) });
  // WebGPU by default (backend "auto", WebGL2 fallback kept; real-GPU check 2026-11-08 after WebGPU perf round 2: same frame, >= 0.9x WebGL2 fps); ?backend=webgl2 opts out.
  const lab = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
  const cyberLut = createGradingLut("cyber-neon", 16);
  app = createAuraApp(canvas, {
    autoStart: false,
    resize: true,
    pixelRatio: { max: pixelRatio, min: 1 },
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic", ...lab.renderer },
    output: {
      preset: "neon-night",
      toneMapping: "agx",
      exposure: 0.98,
      lut: { texture: cyberLut.texture, size: cyberLut.size, intensity: 0.2 },
      dither: true,
      ...lab.output
    } as never,
    ...(lab.worker ? { worker: lab.worker } : {}),
    scene: world.scene
  });
  // Host disposal can happen while the game still owns a scheduled frame or is warming up.
  app.onRenderTermination?.(({ state }) => {
    if (state !== "disposed") return;
    disposed = true;
    ready = false;
    loop.stop();
    runtime = undefined;
    qa.uninstall();
    sound.dispose();
  });
  // 5.8.0 `app.loading`: the bar follows the scene model loads while `app.ready()` is pending.
  const stopFollowingModels = followAppLoading(loading, app.loading, 0.1, 0.5);
  await loading.track(app.ready(), 1);
  stopFollowingModels();
  if (disposed) return;
  loading.set(0.5);
  runtime = world.bind(app);
  hud = new Hud(hudElements(document));
  runtime.update(sim, canvas.clientWidth / Math.max(1, canvas.clientHeight));
  runtime.warm(true);
  loading.set(0.65);
  try {
    warmResult = await warmPrograms(app, { maxFrames: 6 });
  } catch (error) {
    qa.reportError(error);
  }
  if (disposed) return;
  runtime.warm(false);
  ready = true;
  loading.done();
  const loadBar = document.getElementById("load-bar");
  if (loadBar) loadBar.classList.add("hidden");
  startButton.removeAttribute("aria-busy");
  if (autoplay) {
    for (let i = 0; i < config.warmup; i++) advance(IDLE);
    steps = 0;
    if (!pilot) pilot = new Autopilot(AUTOPLAY_PARAMS);
  }
  render();
  hud.update(sim, best, config.manual);
  reactToFrame();
}

/* ------------------------------------------------------------------ input: immediate jump, boost jump, swipe steer & duck */

let dragging = false;
let lastX = 0;
let startX = 0;
let startY = 0;
let swipeAccX = 0;
let swipedDown = false;
let lastTapMs = -1000;

addEventListener("contextmenu", (e) => {
  if (sim.o.phase === "playing" && !paused && !howtoOpen) e.preventDefault();
});

addEventListener("pointerdown", (e) => {
  void sound.unlock();
  if (config.manual || pilot || paused || howtoOpen) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest?.(".no-steer")) return;
  if (sim.o.phase === "splash") requestStart();
  else if (sim.o.phase === "playing") {
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    const isBoost = e.button === 2 || e.shiftKey || now - lastTapMs <= 280;
    if (e.button === 0 || e.button === undefined) lastTapMs = now;
    if (isBoost) queue.boostJump();
    else queue.jump();
    dragging = true;
    lastX = e.clientX;
    startX = e.clientX;
    startY = e.clientY;
    swipeAccX = 0;
    swipedDown = false;
    if (!target?.closest?.("button")) {
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* the pointer is already gone */ }
    }
  }
});
addEventListener("pointermove", (e) => {
  if (config.manual || pilot || !dragging) return;
  const dx = e.clientX - lastX;
  lastX = e.clientX;
  swipeAccX += dx;
  while (Math.abs(swipeAccX) >= CONFIG.LANE_SWIPE_PX) {
    const dir = Math.sign(swipeAccX);
    queue.steer(dir);
    swipeAccX -= dir * CONFIG.LANE_SWIPE_PX;
  }
  if (!swipedDown && e.clientY - startY >= 30 && Math.abs(e.clientX - startX) < 44) {
    swipedDown = true;
    queue.duckStart("swipe");
  }
});
const release = (): void => {
  if (config.manual || pilot) return;
  dragging = false;
  swipeAccX = 0;
  if (swipedDown) {
    swipedDown = false;
    queue.duckEnd("swipe");
  }
};
addEventListener("pointerup", release);
addEventListener("pointercancel", release);
canvas.addEventListener("lostpointercapture", () => { if (dragging) release(); });

function dropInput(): void {
  dragging = false;
  swipeAccX = 0;
  swipedDown = false;
  hudDuckHeld = false;
  hudDuckReleaseSimT = -1;
  queue.drop();
}
addEventListener("blur", dropInput);

/* On-screen HUD action pills: JUMP [SPACE], BIG JUMP [SHIFT/W], DUCK [S/↓] */
const btnJump = document.getElementById("btn-jump");
const btnBigJump = document.getElementById("btn-big-jump");
const btnDuck = document.getElementById("btn-duck");

btnJump?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  void sound.unlock();
  if (config.manual || pilot || paused || howtoOpen || sim.o.phase !== "playing") return;
  queue.jump();
  releaseFocus();
});

btnBigJump?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  void sound.unlock();
  if (config.manual || pilot || paused || howtoOpen || sim.o.phase !== "playing") return;
  queue.boostJump();
  releaseFocus();
});

let hudDuckStartSimT = -1;
btnDuck?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  void sound.unlock();
  if (config.manual || pilot || paused || howtoOpen || sim.o.phase !== "playing") return;
  hudDuckHeld = true;
  hudDuckStartSimT = sim.o.t;
  hudDuckReleaseSimT = -1;
  queue.duckStart("hud");
  releaseFocus();
  try { btnDuck.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
});
const endHudDuck = (): void => {
  if (!hudDuckHeld) return;
  hudDuckHeld = false;
  if (config.manual || pilot || sim.o.phase !== "playing") {
    hudDuckReleaseSimT = -1;
    queue.duckEnd("hud");
    return;
  }
  const minHoldUntil = hudDuckStartSimT + 0.36;
  if (sim.o.t < minHoldUntil) {
    hudDuckReleaseSimT = minHoldUntil;
  } else {
    hudDuckReleaseSimT = -1;
    queue.duckEnd("hud");
  }
};
btnDuck?.addEventListener("pointerup", endHudDuck);
btnDuck?.addEventListener("pointercancel", endHudDuck);
btnDuck?.addEventListener("lostpointercapture", endHudDuck);

addEventListener("keydown", (e) => {
  void sound.unlock();
  if (config.manual || pilot) return;
  if (howtoOpen) {
    if (e.code === "Escape" || e.code === "Enter" || e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) closeHowto();
    } else if (e.code === "Tab") {
      e.preventDefault();
      $("btn-howto-close").focus();
    }
    return;
  }
  const playing = sim.o.phase === "playing";
  // During play the game owns Space/Enter and the game keys: never scroll, never activate a focused button.
  if (playing && (isGameKey(e.code) || e.code === "Enter")) {
    e.preventDefault();
    releaseFocus();
  }
  if (e.repeat) {
    if (isGameKey(e.code) || e.code === "Enter") e.preventDefault();
    return;
  }
  if (e.code === "KeyM") { toggleMute(); return; }
  if (e.code === "KeyP" || e.code === "Escape") { setPaused(!paused); return; }
  if (e.code === "KeyO" && !paused && !config.manual) { toggleAutopilot(); return; }
  if (paused) return;
  if (e.code === "Enter" || (e.code === "Space" && !playing)) {
    e.preventDefault();
    if (sim.o.phase === "splash") requestStart();
    else if (sim.o.phase === "gameOver") restart();
    return;
  }
  if (queue.keyDown(e.code, false, playing, e.shiftKey)) e.preventDefault();
});
addEventListener("keyup", (e) => {
  if (!queue.keyUp(e.code)) return;
  // A focused button would fire its Space click on keyup.
  if (sim.o.phase === "playing" && !howtoOpen) e.preventDefault();
});

/* ------------------------------------------------------------------ pause, settings, restart */

/** KeyO: hand the run to the autopilot (autoplay rules: big jumps, loops through game over) or take it back. */
function toggleAutopilot(): void {
  dropInput();
  if (pilot) {
    pilot = null;
    autoplayHarness.enabled = false;
    pilotReleasePending = true;
  } else {
    pilot = new Autopilot(AUTOPLAY_PARAMS);
    pilot.observe(sim);
    autoplayHarness.enabled = true;
    autoplayHarness.reset();
    pilotReleasePending = false;
  }
}

function setPaused(on: boolean): void {
  if (on && sim.o.phase !== "playing") on = false;
  paused = on;
  $("pause-screen").classList.toggle("hidden", !paused);
  if (paused) dropInput();
  if (paused || document.hidden) void sound.suspend();
  else void sound.resume();
  loop.resetAccumulator();
}
document.addEventListener("visibilitychange", () => {
  if (disposed) return;
  if (isDocumentHidden()) {
    loop.stop();
    dropInput();
    if (!config.manual && !pilot) setPaused(true);
    void sound.suspend();
  } else {
    if (!paused) void sound.resume();
    if (!config.manual) {
      loop.resetAccumulator();
      loop.start();
    }
  }
});
$("btn-resume").addEventListener("click", () => { setPaused(false); releaseFocus(); });

/* ------------------------------------------------------------------ how to play */

const HOWTO_KEY = "splatSiblings.beat-hopper.howtoSeen";
/** Start the run once the dialog closes (the first-Play path), instead of returning to the screen it opened from. */
let startAfterHowto = false;
let howtoReturnFocus: HTMLElement | null = null;
function openHowto(thenStart: boolean): void {
  if (howtoOpen) return;
  howtoOpen = true;
  startAfterHowto = thenStart;
  dropInput();
  queue.start(false);
  howtoReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  $("btn-howto-close").textContent = thenStart ? "GOT IT \u2014 PLAY" : "GOT IT";
  $("howto-screen").classList.remove("hidden");
  $("howto-card").scrollTop = 0;
  $("btn-howto-close").focus({ preventScroll: true });
}
function closeHowto(): void {
  if (!howtoOpen) return;
  howtoOpen = false;
  store.set(HOWTO_KEY, "1");
  $("howto-screen").classList.add("hidden");
  loop.resetAccumulator();
  if (startAfterHowto && sim.o.phase === "splash") {
    queue.start();
    releaseFocus();
  } else if (sim.o.phase === "splash") {
    howtoReturnFocus?.focus?.({ preventScroll: true });
  } else {
    // Back to a run (paused): keep focus off the buttons so Space hops instead of clicking one.
    releaseFocus();
  }
  startAfterHowto = false;
  howtoReturnFocus = null;
}
/** Every Play press goes through here: the first one ever shows How to play and starts the run when it closes. */
function requestStart(): void {
  if (store.get(HOWTO_KEY) !== "1" && !autoplay) openHowto(true);
  else queue.start();
}
$("btn-howto-close").addEventListener("click", closeHowto);
$("btn-howto-splash").addEventListener("click", () => { if (!config.manual && !pilot) openHowto(false); });
$("btn-howto-pause").addEventListener("click", () => { if (paused) openHowto(false); });
$("btn-pause").addEventListener("click", () => { if (!config.manual && !pilot) setPaused(!paused); releaseFocus(); });

function restart(): void {
  sim.begin();
  rig.reset(sim);
  presenter.reset();
  impact.reset();
  impactState = IDLE_IMPACT;
  prevFrame = null;
  lastPhase = "playing";
  phaseStart = 0;
  hud?.reset();
}
$("btn-start").addEventListener("click", () => {
  void sound.unlock();
  if (!ready || config.manual || pilot) return;
  requestStart();
});
$("btn-restart").addEventListener("click", () => {
  void sound.unlock();
  if (config.manual || pilot) return;
  restart();
});

const muteButton = $("btn-mute");
const paintMute = (): void => {
  muteButton.textContent = sound.muted ? "SOUND OFF" : "SOUND ON";
  muteButton.setAttribute("aria-pressed", String(!sound.muted));
  $<HTMLInputElement>("toggle-sound").checked = !sound.muted;
};
const toggleMute = (): void => {
  sound.setMuted(!sound.muted);
  store.set("splatSiblings.beat-hopper.mute", sound.muted ? "1" : "0");
  paintMute();
};
muteButton.addEventListener("click", () => { toggleMute(); if (sim.o.phase === "playing") releaseFocus(); });
$("toggle-sound").addEventListener("change", (e) => {
  const on = (e.target as HTMLInputElement).checked;
  if (on === sound.muted) toggleMute();
});
paintMute();

const motionToggle = $<HTMLInputElement>("toggle-motion");
motionToggle.checked = reducedMotion;
motionToggle.addEventListener("change", () => {
  reducedMotion = motionToggle.checked;
  impact = createImpactRig({ reducedMotion });
  impactState = IDLE_IMPACT;
  store.set("splatSiblings.beat-hopper.motion", reducedMotion ? "reduced" : "full");
  render();
});

/* ------------------------------------------------------------------ QA hooks */

function snapshotState() {
  const o = sim.o;
  return {
    ...o, steps, obstacles: o.obstacles.filter((s) => s.active).map((s) => ({ ...s })),
    orbSlots: o.orbSlots.filter((s) => s.active).map((s) => ({ ...s })),
    plans: o.plans.map((p) => ({ index: p.index, cells: p.cells.map((c) => (c ? { ...c } : null)), orbs: p.orbs.slice() }))
  };
}

const qa = installQaHooks("beat-hopper", {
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
    hud?.update(sim, best, config.manual);
    reactToFrame();
  },
  stepFrames(n: number, input?: Partial<Input>) {
    for (let i = 0; i < n; i++) advance(i === 0 ? { ...IDLE, ...input } : IDLE);
    render();
    hud?.update(sim, best, config.manual);
    reactToFrame();
  },
  replay(inputs: string | readonly Partial<Input>[], warmup = config.warmup, seed = config.seed) {
    const list = typeof inputs === "string" ? (JSON.parse(inputs) as Partial<Input>[]) : inputs;
    return replay(seed, warmup, list.map((i) => ({ ...IDLE, ...i }))).trace;
  },
  reset(seed = config.seed) {
    sim = new BeatHopperSim(seed);
    rig.reset(sim);
    presenter.reset();
    impact.reset();
    impactState = IDLE_IMPACT;
    steps = 0;
    prevFrame = null;
    lastPhase = "splash";
    phaseStart = 0;
    pilot = autoplay ? new Autopilot(AUTOPLAY_PARAMS) : null;
    hud?.reset();
    render();
    hud?.update(sim, best, config.manual);
    reactToFrame();
  },
  extras: {
    get booted(): boolean {
      return ready;
    },
    /** Drive n steps with the closed-loop rhythm pilot; returns the final state incl. perfect/good/miss counts. */
    runAutopilot(n: number, mistakeObstacles: number[] = []) {
      const driver = new Autopilot({ mistakeObstacles });
      for (let i = 0; i < n; i++) {
        advance(driver.next(sim, i));
        driver.observe(sim);
      }
      render();
      hud?.update(sim, best, config.manual);
      reactToFrame();
      return snapshotState();
    },
    /** Headless deterministic replay on a fresh sim: returns the trace rows. */
    replay(inputs: Partial<Input>[], warmup = config.warmup, seed = config.seed) {
      return replay(seed, warmup, inputs.map((i) => ({ ...IDLE, ...i }))).trace;
    },
    /** The live run's trace row (for scripted-replay equality checks). */
    liveTraceRow() {
      return sim.traceRow(steps);
    },
    autopilot(on: boolean) {
      pilot = on ? new Autopilot() : null;
      steps = 0;
    },
    restart() {
      restart();
      render();
      hud?.update(sim, best, config.manual);
      reactToFrame();
      return snapshotState();
    },
    presentation() {
      return { popupsShown: hud?.popupsShown ?? 0, uploadedVertices: runtime?.uploadedVertices ?? 0, pixelRatio, paused, reducedMotion, warm: warmResult, beatsScheduled: sound.beatsScheduled };
    },
    setting(which: "motion", on: boolean) {
      void which;
      reducedMotion = on;
      impact = createImpactRig({ reducedMotion });
      impactState = IDLE_IMPACT;
      motionToggle.checked = on;
      render();
    },
    pause(on: boolean) {
      setPaused(on);
      return paused;
    }
  }
});

{
  const qaGlobal = (globalThis as { __AURA_QA__?: Record<string, unknown> }).__AURA_QA__;
  if (qaGlobal) qaGlobal.crops = QA_CROPS;
}

if (!config.manual && !isDocumentHidden()) {
  loop.start();
}
boot().catch((error) => {
  qa.reportError(error);
  const card = document.getElementById("render-error");
  if (card) {
    card.classList.remove("hidden");
    card.textContent = `Beat Hopper could not start: ${error instanceof Error ? error.message : String(error)}. WebGL2 is required.`;
  }
  throw error;
});