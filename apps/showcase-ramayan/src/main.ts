/**
 * Emberbow — Aura3D 5.7.2 bootstrap, input controller, fixed-step interpolated loop,
 * `?autoplay=1` 4-act harness, QA hooks, game beacon, and safety net.
 */
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import "../../showcase-port-shared/quickbar.css";
import {
  createAuraApp,
  createFixedStepLoop,
  installQaHooks,
  readQaParams,
  type AuraApp
} from "@aura3d/engine";
import {
  ScreenFx,
  createAutoplayHarness,
  createImpactRig,
  drainPopups,
  flashStrength,
  installGameBeacon,
  warmPrograms
} from "@aura3d/engine/game";
import { installSafetyNet } from "@aura3d/debug";
import { warmValleyActors } from "./valleyWarmup";
import { EmberbowSound } from "./audio";
import { AUTOPLAY_RESULTS_SECONDS, EmberbowAutopilot, autoplayRequested } from "./autopilot";
import { createHudController } from "./hud";
import { ActVeil } from "./actVeil";
import { ChaseComfort, ScreenFlashLimiter } from "./motionComfort";
import { EmberbowCameraRig, createEmberbowPresenter, shownOf } from "./presentation";
import { EmberbowSim, FIXED_DT, IDLE_INPUT, type ArrowKind, type GameInput, type SimEvent } from "./sim";
import type { ActId } from "./terrain";
import {
  preloadRamayanDrivers,
  resetRamayanAnimators,
  resetWildlifeClipCache
} from "./art/idolRuntime";
import { buildActScene, syncWorldHandles, type ActWorldMeta } from "./world";

const qa = readQaParams({
  seed: { type: "number", default: 20261122 },
  manual: { type: "flag" },
  act: { type: "string", default: "" },
  dpr: { type: "number", default: 0 }
});

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`emberbow: missing #${id}`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>("app");
const splashScreen = $("splash-screen");
const pauseScreen = $("pause-screen");
const loadFill = $("load-fill");
const loadNote = $("load-note");
const btnBegin = $<HTMLButtonElement>("btn-begin");
const btnAutoToggle = $<HTMLButtonElement>("btn-auto");
const btnMute = $<HTMLButtonElement>("btn-mute");

const sim = new EmberbowSim(qa.seed);
const initialAct = (["valley", "forest", "crag", "flight"] as const).find((a) => a === qa.act);
if (initialAct && initialAct !== "valley") {
  sim.loadAct(initialAct, true);
}

const camRig = new EmberbowCameraRig();
camRig.snap(sim);
const presenter = createEmberbowPresenter(() => shownOf(sim, camRig.cur));
const pilot = new EmberbowAutopilot();
const sound = new EmberbowSound();
const screenFx = new ScreenFx();
const actVeil = new ActVeil();
const flashes = new ScreenFlashLimiter((color, strength) => screenFx.flash(color, strength));
const flash = (color: string, strength: number): void => { flashes.flash(color, flashStrength(strength, reducedMotion), performance.now() / 1000); };
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const impact = createImpactRig({ reducedMotion });

let app: AuraApp | undefined;
let worldMeta: ActWorldMeta | undefined;
let mountedAct: ActId = sim.act;
let ready = false;
let paused = false;
let frames = 0;
let firstFrameAt: number | null = null;
let popupSeq = 0;
let scriptedInput: Partial<GameInput> | undefined;
let pendingJumpAct: ActId | null = null;
let pendingSelectArrow: ArrowKind | null = null;
let pendingStart = false;
let pendingRestart = false;

const autoplayOn = autoplayRequested(location.search);
let autoEnabled = autoplayOn;
const autoplayHarness = createAutoplayHarness<GameInput>({
  enabled: autoplayOn,
  restartDelay: AUTOPLAY_RESULTS_SECONDS,
  idle: IDLE_INPUT,
  bot: { step: () => pilot.next(sim) },
  isFinished: () => sim.phase === "victory" || sim.phase === "defeat",
  onRestart: () => {
    pilot.reset();
    restartGame();
  }
});

// Keyboard + mouse + touch state
const heldKeys = new Set<string>();
const edgeKeys = new Set<string>();
let lookYawAccum = 0;
let lookPitchAccum = 0;
let mouseLeftHeld = false;
let mouseRightHeld = false;
let pendingFireTap = false;
let draggingLook = false;
let lastPointerX = 0;
let lastPointerY = 0;
let rDownAt = 0;
let rHeld = false;
let wheelWasOpen = false;
let touchMoveX = 0;
let touchMoveZ = 0;
let touchFireHeld = false;
let touchJump = false;
let touchRoll = false;
let touchStrike = false;
let touchAct = false;

const hud = createHudController((kind) => {
  pendingSelectArrow = kind;
  rHeld = false;
});

const isCoarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
hud.setTouchVisible(isCoarsePointer || location.search.includes("touch=1"));

function blurActive(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) active.blur();
}

function updateTopBarActive(): void {
  for (const act of ["valley", "forest", "crag", "flight"] as const) {
    const btn = document.getElementById(`act-${act}`);
    btn?.classList.toggle("active", sim.act === act);
  }
  btnAutoToggle.classList.toggle("on", autoEnabled);
  btnAutoToggle.setAttribute("aria-pressed", String(autoEnabled));
  btnAutoToggle.textContent = autoEnabled ? "Auto: On" : "Auto";
}

function restartGame(): void {
  sim.reset(qa.seed);
  sim.phase = "playing";
  pilot.reset();
  hud.hideResults();
  splashScreen.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  paused = false;
  sound.setPaused(false);
  sound.setAct(sim.act);
  impact.reset();
  syncMountedAct();
  worldMeta?.groundFx?.reset();
  camRig.snap(sim);
  presenter.reset();
  updateTopBarActive();
  syncAimHint();
}

function startPlay(): void {
  sound.install();
  sound.setPaused(false);
  sound.setAct(sim.act);
  splashScreen.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  hud.hideResults();
  paused = false;
  pendingStart = true;
  blurActive();
  // Defer aim hint sync until sim.phase flips to "playing" on next tick
  setTimeout(syncAimHint, 80);
}

function setPaused(next: boolean): void {
  if (sim.phase !== "playing") return;
  paused = next;
  sound.setPaused(paused);
  pauseScreen.classList.toggle("hidden", !paused);
  if (paused && document.pointerLockElement) {
    try { document.exitPointerLock(); } catch { /* ignore */ }
  }
  blurActive();
  syncAimHint();
}

function syncMountedAct(): void {
  if (!app || sim.act === mountedAct) return;
  resetRamayanAnimators();
  resetWildlifeClipCache();
  const built = buildActScene(sim);
  worldMeta = built.meta;
  mountedAct = sim.act;
  actVeil.cover(app);
  app.setScene(built.scene);
  sound.setAct(sim.act);
  camRig.snap(sim);
  presenter.reset();
  updateTopBarActive();
}

function readLiveInput(): GameInput {
  if (scriptedInput) {
    return { ...IDLE_INPUT, ...scriptedInput };
  }
  if (autoEnabled && sim.phase !== "victory" && sim.phase !== "defeat") {
    const botIn = autoplayHarness.step(FIXED_DT) ?? IDLE_INPUT;
    const jump = pendingJumpAct;
    pendingJumpAct = null;
    const restart = pendingRestart;
    pendingRestart = false;
    return { ...botIn, jumpToAct: jump, restart };
  }

  const moveX =
    touchMoveX +
    ((heldKeys.has("KeyD") || heldKeys.has("ArrowRight") ? 1 : 0) -
      (heldKeys.has("KeyA") || heldKeys.has("ArrowLeft") ? 1 : 0));
  const moveZ =
    touchMoveZ +
    ((heldKeys.has("KeyW") || heldKeys.has("ArrowUp") ? 1 : 0) -
      (heldKeys.has("KeyS") || heldKeys.has("ArrowDown") ? 1 : 0));

  const yawDelta =
    lookYawAccum +
    ((heldKeys.has("Comma") || heldKeys.has("BracketLeft") ? 0.052 : 0) -
      (heldKeys.has("Period") || heldKeys.has("BracketRight") ? 0.052 : 0));
  const pitchDelta = lookPitchAccum;
  lookYawAccum = 0;
  lookPitchAccum = 0;

  const nowMs = performance.now();
  const wheelOpen = rHeld && nowMs - rDownAt > 200;
  if (wheelOpen) wheelWasOpen = true;

  const jump = edgeKeys.has("Space") || touchJump;
  const roll = edgeKeys.has("KeyE") || touchRoll;
  const strike = edgeKeys.has("KeyQ") || touchStrike;
  const act = edgeKeys.has("KeyF") || touchAct;
  const cycleArrow = edgeKeys.has("KeyR_tap");
  const toggleMarkers = edgeKeys.has("KeyN");
  const lockToggle = edgeKeys.has("Tab");

  let selectArrow = pendingSelectArrow;
  pendingSelectArrow = null;
  if (edgeKeys.has("Digit1")) selectArrow = "plain";
  else if (edgeKeys.has("Digit2")) selectArrow = "rope";
  else if (edgeKeys.has("Digit3")) selectArrow = "wind";
  else if (edgeKeys.has("Digit4")) selectArrow = "fire";

  const start = pendingStart || (sim.phase === "title" && edgeKeys.has("Enter"));
  const restart = pendingRestart;
  const jumpToAct = pendingJumpAct;
  pendingStart = false;
  pendingRestart = false;
  pendingJumpAct = null;
  edgeKeys.clear();
  touchJump = false;
  touchRoll = false;
  touchStrike = false;
  touchAct = false;

  const keyFireHeld =
    heldKeys.has("KeyJ") ||
    heldKeys.has("KeyC") ||
    (sim.phase === "playing" && heldKeys.has("Enter"));
  const fireHeld = mouseLeftHeld || keyFireHeld || touchFireHeld;
  const fireTap = pendingFireTap && !fireHeld;
  pendingFireTap = false;

  return {
    moveX: Math.max(-1, Math.min(1, moveX)),
    moveZ: Math.max(-1, Math.min(1, moveZ)),
    lookYawDelta: yawDelta,
    lookPitchDelta: pitchDelta,
    sprint: heldKeys.has("ShiftLeft") || heldKeys.has("ShiftRight"),
    jump,
    roll,
    strike,
    act,
    aim: mouseRightHeld || heldKeys.has("KeyC"),
    fireHeld,
    fireTap,
    cycleArrow,
    wheelOpen,
    selectArrow,
    toggleMarkers,
    lockToggle,
    start,
    restart,
    jumpToAct
  };
}

function handleEvents(events: readonly SimEvent[]): void {
  if (events.length === 0) return;
  sound.playEvents(events);
  for (const ev of events) {
    if (ev.kind === "fireBlast" || ev.kind === "thornBurn") {
      impact.trigger({ freezeSeconds: 0.04, trauma: 0.45, fovKickDeg: 3.5 });
      flash("#ff8a2b", 0.26);
    } else if (ev.kind === "eagleAssault") {
      impact.trigger({ freezeSeconds: 0.055, trauma: 0.6, fovKickDeg: 6.0 });
      flash("#ffe380", 0.32);
    } else if (ev.kind === "bossSlam") {
      impact.trigger({ freezeSeconds: 0.035, trauma: 0.55, fovKickDeg: -2.5 });
      flash("#ff5b2e", 0.22);
    } else if (ev.kind === "headshot" || ev.kind === "stealthTakedown" || ev.kind === "bossStagger") {
      impact.trigger({ freezeSeconds: 0.035, trauma: 0.28, fovKickDeg: 2.0 });
      flash("#ffe799", 0.16);
    } else if (ev.kind === "playerHurt") {
      impact.trigger({ freezeSeconds: 0.04, trauma: 0.5, fovKickDeg: -3.0 });
      flash("#ff3828", 0.3);
    } else if (ev.kind === "ringPass" || ev.kind === "pray" || ev.kind === "hearthLit") {
      impact.trigger({ fovKickDeg: 2.2, trauma: 0.14 });
      flash(ev.kind === "pray" ? "#72dcff" : "#ffd66b", 0.18);
    } else if (ev.kind === "victory") {
      hud.showResults(sim.snapshot());
    }
  }
}

function showPopupText(text: string, color: string): void {
  const host = document.getElementById("popups");
  if (!host) return;
  const el = document.createElement("div");
  el.className = "popup-toast";
  el.textContent = text;
  el.style.color = color;
  host.appendChild(el);
  setTimeout(() => el.remove(), 1150);
}

// ---------------------------------------------------------------------------
// Input listeners (Keyboard, Mouse Look + Bow Draw, Touch Virtual Stick & Buttons)
// ---------------------------------------------------------------------------

window.addEventListener("keydown", (e) => {
  if (e.code === "KeyP" || (e.code === "Escape" && document.pointerLockElement !== canvas)) {
    if (sim.phase === "playing") {
      e.preventDefault();
      setPaused(!paused);
    }
    return;
  }
  if (e.code === "Tab") {
    e.preventDefault();
    if (!e.repeat) edgeKeys.add("Tab");
    return;
  }
  if (e.code === "KeyO" && !e.repeat) {
    autoEnabled = !autoEnabled;
    autoplayHarness.enabled = autoEnabled;
    updateTopBarActive();
    return;
  }
  if (e.code === "KeyM" && !e.repeat) {
    sound.setMuted(!sound.isMuted());
    btnMute.textContent = sound.isMuted() ? "Sound: Off" : "Sound: On";
    return;
  }
  if (e.code === "KeyR" && !e.repeat) {
    rHeld = true;
    rDownAt = performance.now();
    wheelWasOpen = false;
    return;
  }
  if (!heldKeys.has(e.code)) {
    edgeKeys.add(e.code);
    if (e.code === "KeyJ" || e.code === "KeyC" || (sim.phase === "playing" && e.code === "Enter")) {
      pendingFireTap = true;
    }
    // Pressing any gameplay key automatically hands control back from Autopilot!
    if (
      autoEnabled &&
      ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "KeyJ", "KeyC", "KeyQ", "KeyE", "KeyF"].includes(e.code)
    ) {
      autoEnabled = false;
      autoplayHarness.enabled = false;
      updateTopBarActive();
    }
  }
  heldKeys.add(e.code);
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
    e.preventDefault();
  }
});

window.addEventListener("keyup", (e) => {
  heldKeys.delete(e.code);
  if (e.code === "KeyR") {
    rHeld = false;
    if (!wheelWasOpen) edgeKeys.add("KeyR_tap");
  }
});

const aimHintEl = document.getElementById("aim-hint");
function syncAimHint(): void {
  if (!aimHintEl) return;
  const locked = document.pointerLockElement === canvas;
  const show = sim.phase === "playing" && !paused && !locked && !isCoarsePointer;
  aimHintEl.classList.toggle("hidden", !show);
}
document.addEventListener("pointerlockchange", syncAimHint);

canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  if (sim.phase !== "playing" || paused) return;
  sound.install();
  if (autoEnabled) {
    autoEnabled = false;
    autoplayHarness.enabled = false;
    updateTopBarActive();
  }
  if (e.pointerType === "mouse") {
    // Request Pointer Lock on first canvas click so moving mouse freely aims 360°!
    if (document.pointerLockElement !== canvas && !autoEnabled && typeof canvas.requestPointerLock === "function") {
      try {
        const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === "function") res.catch(() => {});
      } catch { /* fallback to drag/trackpad look */ }
    }
    if (e.button === 0) {
      mouseLeftHeld = true;
      pendingFireTap = true;
    }
    if (e.button === 2) {
      mouseRightHeld = true;
      draggingLook = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    }
  } else {
    draggingLook = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  }
});

// Two-finger trackpad swipe (MacBook!) or scroll smoothly orbits the 360° camera without firing
canvas.addEventListener(
  "wheel",
  (e) => {
    if (sim.phase !== "playing" || paused) return;
    e.preventDefault();
    lookYawAccum -= e.deltaX * 0.0045;
    lookPitchAccum += e.deltaY * 0.003;
  },
  { passive: false }
);

// Clicking the bottom-right Arrow Diamond cycles unlocked arrows (or fires quick shot if only Ash unlocked)
document.getElementById("arrow-slot")?.addEventListener("click", (e) => {
  e.stopPropagation();
  if (sim.phase !== "playing" || paused) return;
  if (sim.player.unlockedArrows.length > 1) {
    edgeKeys.add("KeyR_tap");
  } else {
    mouseLeftHeld = true;
    setTimeout(() => { mouseLeftHeld = false; }, 140);
  }
  blurActive();
});

window.addEventListener("pointermove", (e) => {
  if (sim.phase !== "playing" || paused) return;
  if (document.pointerLockElement === canvas) {
    lookYawAccum -= e.movementX * 0.0032;
    lookPitchAccum += e.movementY * 0.0026;
  } else if (draggingLook) {
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    lookYawAccum -= dx * 0.0042;
    lookPitchAccum += dy * 0.0034;
  }
});

window.addEventListener("pointerup", (e) => {
  if (e.pointerType === "mouse") {
    if (e.button === 0) mouseLeftHeld = false;
    if (e.button === 2) mouseRightHeld = false;
  }
  draggingLook = false;
});
window.addEventListener("pointercancel", () => {
  mouseLeftHeld = false;
  mouseRightHeld = false;
  draggingLook = false;
  touchFireHeld = false;
  touchMoveX = 0;
  touchMoveZ = 0;
});

// Touch controls wiring (virtual joystick + right-hand action diamonds)
const stickZone = document.getElementById("touch-stick");
const stickKnob = document.getElementById("touch-knob");
let stickPointerId: number | null = null;
stickZone?.addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  stickPointerId = e.pointerId;
  stickZone.setPointerCapture(e.pointerId);
  updateStick(e.clientX, e.clientY);
});
stickZone?.addEventListener("pointermove", (e) => {
  if (e.pointerId !== stickPointerId) return;
  e.stopPropagation();
  updateStick(e.clientX, e.clientY);
});
const resetStick = (e: PointerEvent): void => {
  if (e.pointerId !== stickPointerId) return;
  stickPointerId = null;
  touchMoveX = 0;
  touchMoveZ = 0;
  if (stickKnob) stickKnob.style.transform = "translate(0px, 0px)";
};
stickZone?.addEventListener("pointerup", resetStick);
stickZone?.addEventListener("pointercancel", resetStick);

function updateStick(cx: number, cy: number): void {
  if (!stickZone) return;
  const r = stickZone.getBoundingClientRect();
  const maxR = r.width * 0.36;
  const dx = cx - (r.left + r.width * 0.5);
  const dy = cy - (r.top + r.height * 0.5);
  const d = Math.hypot(dx, dy) || 1;
  const clamped = Math.min(maxR, d);
  const nx = (dx / d) * (clamped / maxR);
  const ny = (dy / d) * (clamped / maxR);
  touchMoveX = nx;
  touchMoveZ = -ny;
  if (stickKnob) stickKnob.style.transform = `translate(${(nx * maxR).toFixed(1)}px, ${(ny * maxR).toFixed(1)}px)`;
}

const bindTouchHold = (id: string, onDown: () => void, onUp?: () => void): void => {
  const el = document.getElementById(id);
  el?.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    e.preventDefault();
    onDown();
  });
  if (onUp) {
    el?.addEventListener("pointerup", (e) => { e.stopPropagation(); onUp(); });
    el?.addEventListener("pointercancel", (e) => { e.stopPropagation(); onUp(); });
  }
};
bindTouchHold("t-bow", () => { touchFireHeld = true; }, () => { touchFireHeld = false; });
bindTouchHold("t-jump", () => { touchJump = true; });
bindTouchHold("t-roll", () => { touchRoll = true; });
bindTouchHold("t-strike", () => { touchStrike = true; });
bindTouchHold("t-act", () => { touchAct = true; });
bindTouchHold("t-arrow", () => { edgeKeys.add("KeyR_tap"); });

// Top bar & overlay buttons
btnBegin.addEventListener("click", () => startPlay());
$("btn-resume").addEventListener("click", () => setPaused(false));
$("btn-restart-pause").addEventListener("click", () => restartGame());
$("btn-play-again").addEventListener("click", () => restartGame());
btnAutoToggle.addEventListener("click", () => {
  autoEnabled = !autoEnabled;
  autoplayHarness.enabled = autoEnabled;
  if (autoEnabled && sim.phase === "title") startPlay();
  updateTopBarActive();
  blurActive();
});
btnMute.addEventListener("click", () => {
  sound.install();
  sound.setMuted(!sound.isMuted());
  btnMute.textContent = sound.isMuted() ? "Sound: Off" : "Sound: On";
  blurActive();
});
for (const act of ["valley", "forest", "crag", "flight"] as const) {
  document.getElementById(`act-${act}`)?.addEventListener("click", () => {
    sound.install();
    splashScreen.classList.add("hidden");
    pauseScreen.classList.add("hidden");
    hud.hideResults();
    paused = false;
    pendingJumpAct = act;
    blurActive();
  });
}

// ---------------------------------------------------------------------------
// Mount Aura3D App, Warm Programs, Start Fixed-Step Interpolated Loop
// ---------------------------------------------------------------------------

loadFill.style.width = "35%";
loadNote.textContent = "Sculpting valley & canyon worlds…";

const initialBuilt = buildActScene(sim);
worldMeta = initialBuilt.meta;
mountedAct = sim.act;

// WebGPU by default: it drew 1.40 times the frames WebGL2 did (real GPU, 2026-12-23); ?backend=webgl2 opts out.
const { renderer, output, worker } = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
app = createAuraApp(canvas, {
  ...(renderer ? { renderer } : {}),
  ...(output ? { output } : {}),
  ...(worker ? { worker } : {}),
  scene: initialBuilt.scene,
  quality: "auto",
  resize: true,
  pixelRatio: qa.dpr > 0 ? qa.dpr : { max: 2 }
});

const comfort = new ChaseComfort(app);

const safetyNet = installSafetyNet({
  safety: new URLSearchParams(location.search).has("safety"),
  canvas,
  app
});

const beacon = installGameBeacon({
  route: "/apps/showcase-ramayan/",
  getState: () => (sim.phase === "playing" ? (paused ? "paused" : "playing") : sim.phase === "victory" ? "results" : "title"),
  getFrame: () => frames,
  getFirstFrameAt: () => firstFrameAt,
  getApp: () => (app ? { diagnostics: () => app!.diagnostics() as unknown as Record<string, unknown> } : undefined)
});

const loop = createFixedStepLoop({
  stepSeconds: FIXED_DT,
  manual: qa.manual,
  isActive: () => ready && !paused,
  step: () => {
    const input = readLiveInput();
    const events = sim.step(input);
    if (app && sim.act === mountedAct) worldMeta?.groundFx?.events(app, sim, events);
    if (sim.act !== mountedAct) syncMountedAct();
    camRig.step(sim, FIXED_DT);
    presenter.afterStep();
    handleEvents(events);
  },
  render: (frameDt) => {
    if (!app || !worldMeta) return;
    if (autoEnabled && !paused) autoplayHarness.tick(frameDt);
    const imp = impact.step(frameDt);
    const live = sim.phase === "playing" && !paused && !qa.manual;
    const shown = presenter.present(loop, live);
    syncWorldHandles(app, sim, shown, worldMeta, imp.shakeOffset, imp.fovDeltaDeg);
    worldMeta.groundFx?.frame(app, sim, frameDt);
    worldMeta.groundCover?.frame(app, frameDt);
    comfort.update(shown, imp.shakeOffset, imp.fovDeltaDeg, canvas.width / Math.max(1, canvas.height), frameDt);
    const snap = sim.snapshot();
    hud.update(snap, shown.camera, window.innerWidth, window.innerHeight);

    const { fresh, nextSeq } = drainPopups(snap.popups, popupSeq);
    popupSeq = nextSeq;
    for (const pop of fresh) showPopupText(pop.text, pop.color);

    frames++;
    if (firstFrameAt === null) firstFrameAt = performance.now();
    safetyNet.sample(frames);
    beacon.refresh();
  }
});

const hooks = installQaHooks<ReturnType<typeof sim.snapshot>, Partial<GameInput>>("ramayan", {
  ready: () => ready,
  seed: qa.seed,
  state: () => sim.snapshot(),
  stepFrames: (n, input) => {
    scriptedInput = input;
    loop.advance(n);
    scriptedInput = undefined;
  },
  reset: (seed) => {
    sim.reset(seed ?? qa.seed);
    resetRamayanAnimators();
    resetWildlifeClipCache();
    syncMountedAct();
    worldMeta?.groundFx?.reset();
    camRig.snap(sim);
    presenter.reset();
  },
  app: () => app
});

updateTopBarActive();

let disposed = false;
app.onRenderTermination?.(({ state }) => {
  if (state !== "disposed" || disposed) return;
  disposed = true;
  ready = false;
  loop.stop();
  hooks.uninstall();
  beacon.dispose();
  safetyNet.dispose();
  comfort.dispose();
  actVeil.dispose();
  sound.dispose();
});

Promise.all([app.ready(), preloadRamayanDrivers()])
  .then(async () => {
    if (disposed || !app || !worldMeta) return;
    loadFill.style.width = "78%";
    loadNote.textContent = "Warming shaders & skeletal rigs…";
    // Replace static GLB rest poses with the live loop’s animated poses before warmup.
    syncWorldHandles(app, sim, shownOf(sim, camRig.cur), worldMeta, [0, 0, 0], 0);
    if (app.backend === "webgpu" && worldMeta.act === "valley" && worldMeta.useIdol) {
      const renderer = app;
      const valley = worldMeta;
      const opening = shownOf(sim, camRig.cur);
      await warmValleyActors(renderer, opening.camera, canvas.width / Math.max(1, canvas.height), (offset) => {
        if (offset === 0) resetRamayanAnimators();
        syncWorldHandles(renderer, sim, { ...opening, t: opening.t + offset }, valley, [0, 0, 0], 0);
      });
      if (disposed) return;
    }
    await warmPrograms(app, { waitForEnvironment: false, waitForTextures: false });
    if (disposed) return;
    loadFill.style.width = "100%";
    loadNote.textContent = "Ready";
    ready = true;
    document.documentElement.dataset.aura3dReady = "true";
    btnBegin.disabled = false;
    btnBegin.textContent = "Begin Journey";
    $("load-wrap").classList.add("hidden");
    $("splash-actions").classList.remove("hidden");

    if (autoplayOn || initialAct) {
      startPlay();
    }
    loop.start();
  })
  .catch((err: unknown) => {
    if (disposed) return;
    hooks.reportError(err);
    loadNote.textContent = `Renderer error: ${String(err)}`;
  });
