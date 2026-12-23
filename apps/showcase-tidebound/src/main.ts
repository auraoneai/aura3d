import "..\/..\/showcase-port-shared\/hud-tokens.css";
import "./styles.css";
import { createFixedStepLoop, installQaHooks, looks, readQaParams } from "@aura3d/engine";
import {
  createAutoplayHarness,
  createGame,
  createSnapshotInterpolator,
  mixNumber,
  readAutoplayFlag,
  sfxUrl
} from "@aura3d/engine/game";
import { labAppOptions, parseLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { installSafetyNet } from "@aura3d/debug";
import { buildScene, createArtRig, warmAngler } from "./game/art";
import {
  DEFAULT_SEED,
  EMPTY_INPUT,
  FIXED_DT,
  TUNING,
  WORLD,
  clamp,
  damp,
  type GameMode,
  type SimEvent,
  type SimInput,
  type SimState
} from "./game/contract";
import { mountTideboundHud } from "./game/hud";
import { createTideboundSim } from "./game/sim";

const qa = readQaParams({
  seed: { type: "number", default: DEFAULT_SEED },
  manual: { type: "flag" },
  warmup: { type: "number", default: 0 }
});

const sim = createTideboundSim(qa.seed);
const autoplayRequested = readAutoplayFlag(location.search);
if (autoplayRequested) sim.beginDemo();

function mixAngle(a: number, b: number, t: number): number {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
}

const presenter = createSnapshotInterpolator<SimState>({
  snapshot: () => sim.state(),
  blend: (a, b, t) => ({
    ...b,
    player: {
      ...b.player,
      x: mixNumber(a.player.x, b.player.x, t),
      y: mixNumber(a.player.y, b.player.y, t),
      z: mixNumber(a.player.z, b.player.z, t),
      heading: mixAngle(a.player.heading, b.player.heading, t),
      vx: mixNumber(a.player.vx, b.player.vx, t),
      vz: mixNumber(a.player.vz, b.player.vz, t)
    },
    boat: {
      ...b.boat,
      x: mixNumber(a.boat.x, b.boat.x, t),
      z: mixNumber(a.boat.z, b.boat.z, t),
      heading: mixAngle(a.boat.heading, b.boat.heading, t),
      speed: mixNumber(a.boat.speed, b.boat.speed, t),
      slip: mixNumber(a.boat.slip, b.boat.slip, t),
      throttle: mixNumber(a.boat.throttle, b.boat.throttle, t),
      steer: mixNumber(a.boat.steer, b.boat.steer, t),
      turn: mixNumber(a.boat.turn, b.boat.turn, t)
    },
    bobber: {
      ...b.bobber,
      x: mixNumber(a.bobber.x, b.bobber.x, t),
      y: mixNumber(a.bobber.y, b.bobber.y, t),
      z: mixNumber(a.bobber.z, b.bobber.z, t),
      dip: mixNumber(a.bobber.dip, b.bobber.dip, t)
    },
    fish: {
      ...b.fish,
      x: mixNumber(a.fish.x, b.fish.x, t),
      y: mixNumber(a.fish.y, b.fish.y, t),
      z: mixNumber(a.fish.z, b.fish.z, t),
      heading: mixAngle(a.fish.heading, b.fish.heading, t),
      pitch: mixNumber(a.fish.pitch, b.fish.pitch, t),
      roll: mixNumber(a.fish.roll, b.fish.roll, t),
      flash: mixNumber(a.fish.flash, b.fish.flash, t)
    },
    reel: mixNumber(a.reel, b.reel, t),
    tension: mixNumber(a.tension, b.tension, t)
  }),
  snap: { distance: 12, position: (state) => [state.player.x, state.player.y, state.player.z] }
});

let pendingBuy: string | null = null;
let ready = false;
let frames = 0;
let frameEvents: SimEvent[] = [];
let lastRenderAt = performance.now();
let qaView: { position: [number, number, number]; target: [number, number, number]; fov?: number } | null = null;
let renderEvidence: () => unknown = () => ({ status: "booting" });
let autoplayEvidence: () => unknown = () => ({ enabled: autoplayRequested, runs: 1, restarts: 0, holdSeconds: 0, restartDelay: 4 });

const hud = mountTideboundHud({
  onBuy: (key) => { pendingBuy = key; },
  onToggleAutoplay: () => toggleAutoplay(),
  onToggleMute: () => toggleMute()
});

const lookOptions = looks.appOptions("outdoor-day");
// WebGPU by default (real-GPU check 2026-12-23: same picture, frames about 19% shorter than on WebGL2, ready as fast); ?backend=webgl2 opts out.
const { renderer, output, worker } = labAppOptions(parseLabFlags(location.search), { backend: "auto", createWorker: createWorkerRendererWorker });
const game = createGame({
  id: "tidebound",
  target: "#app",
  ...lookOptions,
  ...(renderer ? { renderer: { ...lookOptions.renderer, ...renderer } } : {}),
  ...(output ? { output: { ...lookOptions.output, ...output } } : {}),
  ...(worker ? { worker } : {}),
  pixelRatio: 1,
  diagnostics: { overlay: false, performancePanel: false },
  scene: buildScene,
  input: {
    actions: {
      up: ["KeyW", "ArrowUp"],
      down: ["KeyS", "ArrowDown"],
      left: ["KeyA", "ArrowLeft"],
      right: ["KeyD", "ArrowRight"],
      run: ["ShiftLeft", "ShiftRight"],
      interact: ["KeyE"],
      cast: ["Space"],
      restart: ["KeyR"],
      hide: ["KeyH"],
      mute: ["KeyM"],
      autoplay: ["KeyO"],
      buy1: ["Digit1", "Numpad1"],
      buy2: ["Digit2", "Numpad2"],
      buy3: ["Digit3", "Numpad3"],
      buy4: ["Digit4", "Numpad4"]
    },
    bufferMs: 120
  },
  hud: {
    theme: "plain",
    widgets: [
      { id: "objective", kind: "objective", anchor: "top-left", label: "Objective" },
      { id: "catches", kind: "score", anchor: "top-right", label: "Echoes" },
      { id: "reel", kind: "meter", anchor: "bottom-left", label: "Reel" },
      { id: "prompt", kind: "prompt", anchor: "bottom" },
      { id: "speed", kind: "speedometer", anchor: "bottom-right", label: "Speed" }
    ]
  },
  touch: {
    preset: "dpad-4btn",
    bindings: {
      "stick.up": "up",
      "stick.down": "down",
      "stick.left": "left",
      "stick.right": "right",
      jump: "cast",
      light: "interact",
      heavy: "run"
    },
    haptics: { ms: 12 }
  },
  sound: {
    request: { credentials: "omit" },
    cues: {
      cast: { id: "tb-cast", asset: { url: sfxUrl("whoosh.swing-light.00") }, volume: 0.42 },
      splash: { id: "tb-splash", asset: { url: sfxUrl("whoosh.pass-by-small.00") }, volume: 0.32 },
      hook: { id: "tb-hook", asset: { url: sfxUrl("stinger.checkpoint.00") }, volume: 0.46 },
      reel: { id: "tb-reel", asset: { url: sfxUrl("whoosh.dash.00") }, volume: 0.12 },
      catch: { id: "tb-catch", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.52 },
      buy: { id: "tb-buy", asset: { url: sfxUrl("pickup.coin.00") }, volume: 0.4 },
      deny: { id: "tb-deny", asset: { url: sfxUrl("stinger.alarm.00") }, volume: 0.3 },
      miss: { id: "tb-miss", asset: { url: sfxUrl("stinger.lose.00") }, volume: 0.34 },
      board: { id: "tb-board", asset: { url: sfxUrl("whoosh.pass-by-large.00") }, volume: 0.34 }
    }
  },
  juice: {
    hook: { shake: 0.42, flash: { color: "#79d6bd", peak: 0.12, ms: 180 } },
    jump: { shake: 0.58 },
    catch: { punch: { fovDeg: 1.8, ms: 260 }, flash: { color: "#f4c86a", peak: 0.18, ms: 260 } },
    miss: { shake: 0.22 },
    bump: { shake: 0.3 }
  },
  evidence: {
    schema: 1,
    sections: { tidebound: () => qaSnapshot() }
  }
});

const app = game.app;
const art = createArtRig(app);
renderEvidence = () => art.evidence();
const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

const cameraTarget = {
  x: sim.state().player.x,
  z: sim.state().player.z,
  distance: 32
};

const cueForEvent: Partial<Record<SimEvent, string>> = {
  cast: "cast",
  splash: "splash",
  hook: "hook",
  reel: "reel",
  catch: "catch",
  buy: "buy",
  deny: "deny",
  miss: "miss",
  board: "board",
  disembark: "board"
};

function qaSnapshot(): Record<string, unknown> {
  return {
    ...sim.state(),
    ready,
    render: renderEvidence(),
    autoplay: autoplayEvidence()
  };
}

function readInput(): SimInput {
  const input = game.input;
  const buyKey = pendingBuy
    ?? (input?.consume("buy1") ? "1" : null)
    ?? (input?.consume("buy2") ? "2" : null)
    ?? (input?.consume("buy3") ? "3" : null)
    ?? (input?.consume("buy4") ? "4" : null);
  pendingBuy = null;
  return {
    moveX: Number(Boolean(input?.held("right"))) - Number(Boolean(input?.held("left"))),
    moveZ: Number(Boolean(input?.held("down"))) - Number(Boolean(input?.held("up"))),
    run: input?.held("run") ?? false,
    interact: input?.consume("interact") ?? false,
    cast: input?.consume("cast") ?? false,
    castHeld: input?.held("cast") ?? false,
    reset: input?.consume("restart") ?? false,
    buyKey
  };
}

function botInput(state: SimState): SimInput {
  if (state.phase === "free") return { ...EMPTY_INPUT, cast: true };
  return { ...EMPTY_INPUT, castHeld: true };
}

function handleEvent(event: SimEvent): void {
  const cue = cueForEvent[event];
  if (cue) void game.sound?.cue(cue);
  if (event === "hook" || event === "jump" || event === "catch" || event === "miss" || event === "bump") {
    game.juice?.fire(event);
  }
}

function stepOnce(input: SimInput): void {
  if (input.reset) {
    resetRun();
    return;
  }
  const events = sim.step(input);
  presenter.afterStep();
  for (const event of events) handleEvent(event);
  if (events.length > 0) frameEvents.push(...events);
}

function resetCamera(): void {
  const state = sim.state();
  const focus = state.mode === "boat" || state.mode === "boarding" ? state.boat : state.player;
  cameraTarget.x = focus.x;
  cameraTarget.z = focus.z;
  cameraTarget.distance = 32;
  updateCamera(state, 0, true);
}

function updateCamera(state: SimState, dt: number, snap = false): void {
  if (qaView) {
    app.camera?.setPose({ position: qaView.position, target: qaView.target, fov: qaView.fov ?? 24, up: [0, 1, 0] });
    return;
  }
  const fishing = state.phase !== "free";
  const hooked = state.phase === "hooked" || state.phase === "jump" || state.phase === "landing";
  const focus = fishing
    ? hooked ? state.fish : state.bobber
    : state.mode === "boat" || state.mode === "boarding" ? state.boat : state.player;
  let targetX = focus.x;
  let targetZ = focus.z;
  if (state.mode === "foot") {
    targetX += (WORLD.dock.b.x - state.player.x) * 0.52;
    targetZ += (WORLD.dock.b.z - state.player.z) * 0.52;
  }
  let distance = state.mode === "boat" || state.mode === "boarding" ? 38 + Math.abs(state.boat.speed) * 0.35 : 39;
  if (state.mode === "boat" && !fishing) {
    targetX += Math.cos(state.boat.heading) * state.boat.speed * 0.55;
    targetZ += Math.sin(state.boat.heading) * state.boat.speed * 0.55;
  }
  if (fishing) {
    targetX = targetX * 0.55 + focus.x * 0.45;
    targetZ = targetZ * 0.55 + focus.z * 0.45;
    distance = 34;
  }
  if (snap) {
    cameraTarget.x = targetX;
    cameraTarget.z = targetZ;
    cameraTarget.distance = distance;
  } else {
    cameraTarget.x = damp(cameraTarget.x, targetX, 2.4, dt);
    cameraTarget.z = damp(cameraTarget.z, targetZ, 2.4, dt);
    cameraTarget.distance = damp(cameraTarget.distance, distance, 1.8, dt);
  }
  const elevation = Math.PI * 55 / 180;
  const eye: [number, number, number] = [
    cameraTarget.x,
    Math.sin(elevation) * cameraTarget.distance,
    cameraTarget.z + Math.cos(elevation) * cameraTarget.distance
  ];
  const mobile = window.innerWidth < 640;
  app.camera?.setPose({
    position: eye,
    target: [cameraTarget.x, 0.35, cameraTarget.z],
    fov: mobile ? 28 : 24,
    up: [0, 1, 0]
  });
}

function present(state: SimState, dt: number, events: readonly SimEvent[], visual: SimState = state): void {
  art.update(visual, dt, events);
  updateCamera(visual, dt);
  game.hud.set("objective", state.objective);
  game.hud.set("catches", state.catches);
  game.hud.set("reel", Math.round(clamp(state.reel, 0, 1) * 100));
  document.body.dataset.tbReeling = String(state.phase === "hooked" || state.phase === "jump" || state.phase === "landing");
  game.hud.set("prompt", state.prompt?.text ?? "");
  game.hud.set("speed", Math.abs(state.boat.speed) * 3.6);
  hud.update(state);
  safetyNet.sample(++frames);
}

function resetRun(seed?: number): void {
  sim.reset(seed);
  if (autoplay.enabled) sim.beginDemo();
  autoplay.reset();
  presenter.reset();
  art.reset();
  hud.reset();
  frameEvents = [];
  resetCamera();
  present(sim.state(), 0, []);
}

function toggleMute(): void {
  const muted = !(game.sound?.evidence.muted ?? false);
  game.sound?.setMuted(muted);
  hud.setMuted(muted);
}

function releaseUserPause(): void {
  if (!game.session.paused) return;
  const session = game.session as typeof game.session & { releasePause?: (reason: "user") => void };
  if (typeof session.releasePause === "function") {
    session.releasePause("user");
  }
  if (game.session.paused) {
    game.session.resume();
  }
  (app as { resume?: () => void }).resume?.();
}

const UNPAUSE_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
  "KeyE"
]);

function onControlKeyDown(event: KeyboardEvent): void {
  // Tidebound has no pause overlay; prevent KeyP/Escape from silently freezing the session & renderer.
  if (event.code === "KeyP" || event.code === "Escape") {
    event.stopImmediatePropagation();
    releaseUserPause();
    return;
  }
  if (UNPAUSE_KEYS.has(event.code)) {
    releaseUserPause();
  }
}
window.addEventListener("keydown", onControlKeyDown, { capture: true });

function toggleAutoplay(): void {
  releaseUserPause();
  const enabled = autoplay.toggle();
  if (enabled) {
    sim.reset();
    sim.beginDemo();
    presenter.reset();
    art.reset();
    hud.reset();
    frameEvents = [];
    resetCamera();
  } else {
    autoplay.reset();
  }
  hud.setAutoplay(enabled);
}

const autoplay = createAutoplayHarness<SimInput>({
  enabled: autoplayRequested,
  idle: EMPTY_INPUT,
  bot: { step: () => botInput(sim.state()) },
  isFinished: () => sim.state().catches > 0,
  restartDelay: 4,
  onRestart: () => resetRun()
});
autoplayEvidence = () => autoplay.diag();

const loop = createFixedStepLoop({
  stepSeconds: FIXED_DT,
  manual: qa.manual,
  isActive: () => ready && !game.session.paused,
  step: () => {
    if (game.input?.consume("hide")) game.hud.setVisible(!hud.toggle());
    if (game.input?.consume("mute")) toggleMute();
    if (game.input?.consume("autoplay")) toggleAutoplay();
    const input = autoplay.enabled ? autoplay.step(FIXED_DT) ?? EMPTY_INPUT : readInput();
    stepOnce(input);
  },
  render: () => {
    const now = performance.now();
    const dt = clamp((now - lastRenderAt) / 1000, 0, 0.05);
    lastRenderAt = now;
    const restarted = autoplay.tick(dt);
    if (!restarted) {
      const events = frameEvents;
      frameEvents = [];
      present(sim.state(), dt, events, presenter.present(loop, ready));
    }
  }
});

const hooks = installQaHooks("tidebound", {
  ready: () => ready,
  seed: qa.seed,
  state: () => qaSnapshot(),
  input: { snapshot: readInput },
  stepFrames: (count, scripted) => {
    const steps = Math.max(1, Math.min(2400, Math.floor(count)));
    for (let i = 0; i < steps; i++) {
      const input = scripted ? { ...EMPTY_INPUT, ...scripted } : readInput();
      stepOnce(input);
    }
    const events = frameEvents;
    frameEvents = [];
    present(sim.state(), FIXED_DT, events);
  },
  reset: (seed) => resetRun(seed),
  begin: () => {
    if (!autoplay.enabled) autoplay.toggle();
    sim.reset();
    sim.beginDemo();
    presenter.reset();
    art.reset();
    hud.reset();
    resetCamera();
    hud.setAutoplay(true);
  },
  app: () => app,
  extras: {
    placeBoat: (x: number, z: number, heading: number) => {
      sim.placeBoat(x, z, heading);
      presenter.reset();
      art.reset();
      resetCamera();
      present(sim.state(), 0, []);
    },
    enableAutoplay: () => {
      if (!autoplay.enabled) toggleAutoplay();
    },
    stepAutoplay: (count: number) => {
      const steps = Math.max(1, Math.min(2400, Math.floor(count)));
      for (let i = 0; i < steps; i++) {
        stepOnce(autoplay.step(FIXED_DT) ?? EMPTY_INPUT);
        autoplay.tick(FIXED_DT);
      }
      const events = frameEvents;
      frameEvents = [];
      present(sim.state(), FIXED_DT, events);
    },
    viewFrom: (pose: { position: [number, number, number]; target: [number, number, number]; fov?: number } | null) => {
      qaView = pose;
      updateCamera(sim.state(), 0, true);
    },
    mode: (): GameMode => sim.state().mode,
    tuning: TUNING
  }
});

hud.setMuted(game.sound?.evidence.muted ?? false);
hud.setAutoplay(autoplay.enabled);

// The host can dispose the app directly. Both the fixed-step presenter and
// the game runtime own animation callbacks outside the renderer's frame loop.
let disposed = false;
let bootFrame: number | undefined;
app.onRenderTermination?.(({ state }) => {
  if (state !== "disposed") return;
  disposed = true;
  ready = false;
  if (bootFrame !== undefined) cancelAnimationFrame(bootFrame);
  window.removeEventListener("keydown", onControlKeyDown, { capture: true });
  loop.stop();
  hooks.uninstall();
  safetyNet.dispose();
  void game.dispose();
});

game.start();
game.ready().then(async () => {
  if (disposed) return;
  resetCamera();
  art.update(sim.state(), 0);
  await Promise.race([
    warmAngler(app).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, 1200))
  ]);
  if (disposed) return;
  bootFrame = requestAnimationFrame(() => {
    bootFrame = requestAnimationFrame(finishBoot);
  });
  function finishBoot() {
    bootFrame = undefined;
    if (disposed) return;
    ready = true;
    resetCamera();
    present(sim.state(), 0, []);
    loop.start();
    const gate = document.getElementById("boot-gate");
    if (gate) gate.dataset.ready = "true";
  }
}).catch((error: unknown) => {
  if (disposed) return;
  hooks.reportError(error);
  const gate = document.getElementById("boot-gate");
  if (gate) gate.textContent = "The tide could not be read. Check the console and reload.";
  throw error;
});
