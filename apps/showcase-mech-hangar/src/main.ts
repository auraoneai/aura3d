// Mech Hangar: assemble a heavy mech on the turntable from the measured idol parts (legs, torso, left arm, right
// arm), walk it into the pit, and duel the enemy mech for a rating. The rules live in ./sim (pure, fixed-step,
// unit-tested); the scene in ./scene (pure, audited). This module binds input, the fixed-step loop, interpolated
// presentation, procedural mech gait, feel, HUD and QA hooks.
import { camera, createFixedStepLoop, game, installQaHooks, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import {
  createAutoplayHarness,
  createGame,
  mixNumber,
  readAutoplayFlag,
  sfxUrl
} from "@aura3d/engine/game";
import {
  buildHangarScene,
  CRANE_LIFT,
  heroPartId,
  PILOT_POS,
  PIT_CRANE,
  SIGNATURE_CAMERA,
  SOCKETS,
  TURNTABLE_X,
  TURNTABLE_Z
} from "./scene";
import {
  autopilotInput,
  createHangar,
  drainEvents,
  ENEMY_HULL,
  ENEMY_START_X,
  FIXED_DT,
  HERO_HULL,
  HERO_START_X,
  NO_INPUT,
  resetHangar,
  SOCKET_ORDER,
  stepHangar,
  STRIKE_WINDUP,
  ENEMY_WINDUP,
  WALKOUT_SECONDS,
  type HangarInput,
  type HangarState,
  type SocketId
} from "./sim";
import { pitchAfter, quatToEulerZYX } from "./mechPose";
import { createHangarPresenter, idleServo, pitCraneX, type ServoPose, type Shown } from "./present-motion";

declare global {
  interface Window {
    __aura3dGameSnapshot?: MechHangarEvidence;
  }
}

interface MechHangarEvidence {
  readonly framed: boolean;
  readonly state: HangarState["phase"];
  readonly frame: number;
  readonly resets: number;
  readonly seated: readonly SocketId[];
  readonly seating: string | null;
  readonly hero: { readonly x: number; readonly hull: number; readonly stage: string; readonly guard: boolean };
  readonly enemy: { readonly x: number; readonly hull: number; readonly stage: string };
  readonly rating: string | null;
  readonly duelSeconds: number;
  readonly events: readonly string[];
  readonly look: { readonly id: string; readonly category: string };
  readonly drawCalls: number;
  readonly evidence: unknown;
}

/** Pit lane depth (world z) of the duel line. */
const PIT_Z = 0.6;

const inputOptions = {
  actions: {
    confirm: ["Enter", "Digit1", "Space"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    strike: ["KeyJ", "KeyK"],
    guard: ["KeyS", "ArrowDown", "ShiftLeft"],
    reset: ["KeyR"]
  },
  bufferMs: 100
} as const;

const routeEvents = game.eventLog({ label: "mech hangar events", maxEvents: 18 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:hull", label: "hull", source: "app-state", valuePath: "appState.hull", format: "number", a11yLabel: "hero hull" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

const sim: HangarState = createHangar();
let latestSnapshot: MechHangarEvidence | undefined;
let objective = "";

const hangarGame: ReturnType<typeof createGame> = createGame({
  id: "showcase-mech-hangar",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildHangarScene(),
  input: inputOptions,
  hud: {
    theme: "arcade-neon",
    widgets: [
      { id: "hull", kind: "meter", max: HERO_HULL, anchor: "top-left", label: "HULL" } as { id: string; kind: string; anchor: "top-left"; label: string },
      { id: "sockets", kind: "score", anchor: "top-left", label: "SOCKETS" },
      { id: "enemy", kind: "meter", max: ENEMY_HULL, anchor: "top-right", label: "RIVAL" } as { id: string; kind: string; anchor: "top-right"; label: string },
      { id: "rating", kind: "score", anchor: "top-right", label: "RATING" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" }
    ]
  },
  touch: {
    preset: "dpad-2btn",
    bindings: { left: "left", right: "right", dash: "guard", jump: "confirm", attack: "strike" }
  },
  sound: {
    cues: {
      seat: { id: "seat", asset: { url: sfxUrl("ui.confirm.00") }, volume: 0.6 },
      strike: { id: "strike", asset: { url: sfxUrl("ui.toggle.00") }, volume: 0.35 },
      hit: { id: "hit", asset: { url: sfxUrl("impact.metal.medium.00") }, volume: 0.75 },
      guarded: { id: "guarded", asset: { url: sfxUrl("impact.metal.medium.00") }, volume: 0.4 },
      ko: { id: "ko", asset: { url: sfxUrl("impact.metal.heavy.00") }, volume: 0.85 },
      rated: { id: "rated", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.8 }
    }
  },
  juice: {
    hit: { hitStop: 0.06, shake: 0.28, rumble: { strong: 0.5, ms: 140 } },
    guarded: { hitStop: 0.03, shake: 0.1 },
    ko: { hitStop: 0.14, shake: 0.4, flash: { color: "#ffb454", peak: 0.25, ms: 260 }, rumble: { strong: 0.8, ms: 260 } },
    seat: { shake: 0.06 }
  },
  evidence: {
    schema: 1,
    sections: {
      mechHangar: () => latestSnapshot ?? { status: "unbound" },
      loading: () => ({ sceneId: sim.phase === "assemble" ? "hangar" : "pit" }),
      combat: () => ({ heroHull: sim.hero.hull, enemyHull: sim.enemy.hull })
    }
  }
});
const app = hangarGame.app;
if (!hangarGame.input) throw new Error("mech-hangar failed to create runtime-owned input.");
const input = hangarGame.input;
hangarGame.start();

const heroNode = app.nodes.require("hero");
const partNodes = new Map<SocketId, AuraRuntimeNodeHandle>(SOCKET_ORDER.map((socket) => [socket, app.nodes.require(heroPartId(socket))]));
const enemyNode = app.nodes.require("enemy");
const deckNode = app.nodes.require("turntable-deck");
const trolleyNode = app.nodes.require("crane-trolley");
const cableNode = app.nodes.require("crane-cable");
const pilotNode = app.nodes.require("pilot");
const pitCraneNode = app.nodes.require("pit-crane");
const hudRoot = createHud();

// ---------------------------------------------------------------- presentation interpolation --
const presenter = createHangarPresenter(sim);
/** Hero idle servo pose this frame (body sway in present(), arm servo in armRotation()). */
let heroServo: ServoPose = idleServo(0, 0, 0);

// ---------------------------------------------------------------- input and loop --
const params = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(params) || params.get("autorun") === "1";
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => sim.phase === "rated",
  restartDelay: 3,
  onRestart: () => restart()
});

let pendingConfirm = false;
let pendingStrike = false;
function readPlayerInput(): HangarInput {
  const out: HangarInput = {
    left: input.held("left"),
    right: input.held("right"),
    guard: input.held("guard"),
    confirm: pendingConfirm,
    strike: pendingStrike
  };
  pendingConfirm = false;
  pendingStrike = false;
  return out;
}

function step(dt: number): void {
  if (sim.phase === "rated") {
    autoplayHarness.enabled = autoplayEnabled;
    if (autoplayEnabled) autoplayHarness.tick(dt);
    presenter.afterStep();
    return;
  }
  const controls = autoplayEnabled ? autopilotInput(sim) : readPlayerInput();
  stepHangar(sim, controls ?? NO_INPUT, dt);
  for (const event of drainEvents(sim)) onSimEvent(event.type, event.label);
  presenter.afterStep();
}

const loop = createFixedStepLoop({ stepSeconds: FIXED_DT, step: (dt) => step(dt) });
let loopClockMs = 0;

function restart(): void {
  resetHangar(sim);
  drainEvents(sim);
  presenter.reset();
  routeEvents.push({ type: "reset", label: "reset" });
}

function onSimEvent(type: string, label: string): void {
  routeEvents.push({ type, label, ...(type === "ko" || type === "rated" ? { severity: "success" as const } : {}) });
  const heroPos = (): [number, number, number] => [sim.hero.x + 1.2, 2.6, PIT_Z];
  const enemyPos = (): [number, number, number] => [sim.enemy.x - 1.2, 2.6, PIT_Z];
  switch (type) {
    case "seat":
      void hangarGame.sound?.cue("seat");
      hangarGame.juice.fire("seat");
      hangarGame.fx.burst("spark", [TURNTABLE_X, 2.4, TURNTABLE_Z + 0.6], { count: 26, color: "#ffb454" });
      break;
    case "strike":
      void hangarGame.sound?.cue("strike");
      break;
    case "hit": {
      void hangarGame.sound?.cue("hit");
      hangarGame.juice.fire("hit");
      const at = label.startsWith("hero") ? enemyPos() : heroPos();
      hangarGame.fx.burst("spark", at, { count: 34, color: "#ffcf7a" });
      break;
    }
    case "guarded": {
      void hangarGame.sound?.cue("guarded");
      hangarGame.juice.fire("guarded");
      const at = label.startsWith("hero") ? enemyPos() : heroPos();
      hangarGame.fx.burst("spark", at, { count: 12, color: "#62f8e7" });
      break;
    }
    case "ko":
      void hangarGame.sound?.cue("ko");
      hangarGame.juice.fire("ko");
      hangarGame.fx.burst("explosion-small", [sim.enemy.x, 2.2, PIT_Z], { count: 40, color: "#ff7a33" });
      break;
    case "scrapped":
      hangarGame.fx.burst("explosion-small", [sim.hero.x, 2.2, PIT_Z], { count: 40, color: "#ff4d38" });
      break;
    case "rated":
      void hangarGame.sound?.cue("rated");
      break;
  }
}

// ---------------------------------------------------------------- QA hooks --
let qaReady = false;
let frame = 0;
const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

installQaHooks("mech-hangar", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      captureEdges();
      step(FIXED_DT);
    }
    present(1, false);
    publishEvidence();
    return latestSnapshot;
  },
  reset: () => {
    restart();
    present(1, false);
    publishEvidence();
  },
  begin: () => {
    autoplayEnabled = true;
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    }
  }
});

function captureEdges(): void {
  if (input.pressed("confirm")) pendingConfirm = true;
  if (input.pressed("strike")) pendingStrike = true;
}

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

app.onFrame(({ dt }) => {
  input.update(dt);
  if (input.pressed("reset")) restart();
  captureEdges();
  // Drive the fixed-step loop from the app's frame clock (the app owns RAF); alpha feeds the interpolator.
  loopClockMs += Math.min(dt, 0.1) * 1000;
  loop.tick(loopClockMs);
  frame += 1;
  present(loop.alpha, true);
  publishEvidence();
});

void hangarGame.ready().then(() => {
  qaReady = true;
  publishEvidence();
});

// ---------------------------------------------------------------- presentation --
/** Procedural heavy-mech gait: legs bob and the torso counter-sways with stride phase (sim-driven distance). */
function gait(stride: number, moving: boolean): { bob: number; sway: number; lean: number } {
  if (!moving) return { bob: 0, sway: 0, lean: 0 };
  const phase = (stride / 1.6) * Math.PI * 2;
  return { bob: Math.abs(Math.sin(phase)) * 0.07, sway: Math.sin(phase) * 0.035, lean: 0.05 };
}

let lastHeroStride = 0;
let lastEnemyStride = 0;

function present(alpha: number, live: boolean): void {
  const shown = presenter.present(alpha, live);
  const heroMoving = shown.heroStride - lastHeroStride > 1e-4;
  const enemyMoving = shown.enemyStride - lastEnemyStride > 1e-4;
  lastHeroStride = shown.heroStride;
  lastEnemyStride = shown.enemyStride;

  // Turntable spins during assembly; the hero rides it, then walks out to the pit.
  deckNode.setRotation(0, shown.yaw, 0);
  if (sim.phase === "assemble") {
    heroNode.setPosition(TURNTABLE_X, 0.18, TURNTABLE_Z).setRotation(0, shown.yaw + 0.6, 0);
  } else if (sim.phase === "walkout") {
    const t = Math.min(1, shown.walkout / WALKOUT_SECONDS);
    const x = mixNumber(TURNTABLE_X, HERO_START_X, t);
    const z = mixNumber(TURNTABLE_Z, PIT_Z, t);
    const g = gait(t * 6, true);
    heroNode.setPosition(x, (t < 0.12 ? 0.18 * (1 - t / 0.12) : 0) + g.bob, z).setRotation(g.lean, Math.PI / 2, g.sway);
  } else {
    const g = gait(shown.heroStride, heroMoving);
    const flinch = sim.hero.sinceHit < 0.2 ? (0.2 - sim.hero.sinceHit) * 0.6 : 0;
    // Between strikes the standing mech holds its frame on live servos: weight shift, torso scan, hydraulic settle.
    heroServo = idleServo(shown.time, 0, sim.hero.stage === "idle" && !heroMoving ? 1 : 0.35);
    heroNode.setPosition(shown.heroX, g.bob + heroServo.settleY, PIT_Z + heroServo.shiftX).setRotation(g.lean - flinch, Math.PI / 2 + heroServo.torsoYaw * 0.4, g.sway + heroServo.roll);
  }

  // Parts: seated parts sit in their socket; the part on the crane lowers from CRANE_LIFT; unseated parts hidden.
  for (const socket of SOCKET_ORDER) {
    const node = partNodes.get(socket)!;
    const pose = SOCKETS[socket];
    const seated = sim.seated.includes(socket);
    const lowering = sim.seating?.socket === socket;
    node.setVisible(seated || lowering || sim.phase !== "assemble");
    const lift = lowering ? CRANE_LIFT * (1 - easeOut(shown.seat)) : 0;
    node.setTransform({ position: [pose.position[0], pose.position[1] + lift, pose.position[2]], rotation: armRotation(socket) });
  }

  // Pit crane traverses the back of the pit on the sim clock; the bay turntable keeps turning slowly after assembly.
  pitCraneNode.setPosition(pitCraneX(shown.time, PIT_CRANE.centre, PIT_CRANE.span), 0, PIT_CRANE.z);
  if (sim.phase !== "assemble") deckNode.setRotation(0, shown.yaw + shown.time * 0.12, 0);

  // Crane cable tracks the lowering part.
  const lowering = sim.seating?.socket;
  const hookY = lowering ? SOCKETS[lowering].position[1] + 1.2 + CRANE_LIFT * (1 - easeOut(shown.seat)) : 5.6;
  const cableLen = Math.max(0.4, 7.0 - hookY);
  cableNode.setPosition(TURNTABLE_X, 7.0 - cableLen / 2, TURNTABLE_Z).setScale([0.05, cableLen, 0.05]);
  trolleyNode.setPosition(TURNTABLE_X, 7.1, TURNTABLE_Z);

  // Enemy: walks toward the hero, lunges on its active frame, recoils when hit.
  const eg = gait(shown.enemyStride, enemyMoving);
  const lunge = sim.enemy.stage === "windup" ? -Math.min(1, sim.enemy.stageTime / ENEMY_WINDUP) * 0.12 : sim.enemy.stage === "active" ? 0.18 : 0;
  const recoil = sim.enemy.sinceHit < 0.2 ? (0.2 - sim.enemy.sinceHit) * 0.7 : 0;
  const down = sim.enemy.hull <= 0 ? Math.min(1, (sim.duelTime > 0 ? 1 : 0)) * 0.5 : 0;
  const es = idleServo(shown.time, 1.7, sim.enemy.hull <= 0 ? 0 : sim.enemy.stage === "idle" && !enemyMoving ? 1 : 0.35);
  enemyNode.setPosition((sim.phase === "assemble" || sim.phase === "walkout" ? ENEMY_START_X : shown.enemyX), eg.bob + es.settleY, PIT_Z - es.shiftX)
    .setRotation(eg.lean + lunge - recoil - down, -Math.PI / 2 + es.torsoYaw * 0.5, eg.sway + es.roll);

  // Pilot: operates the cart during assembly, celebrates a win, idles otherwise.
  const pilotClip = sim.phase === "assemble" ? "operate" : sim.phase === "rated" && sim.rating !== "scrapped" ? "celebrate" : "idle";
  if (pilotClip !== lastPilotClip) {
    lastPilotClip = pilotClip;
    pilotNode.play(pilotClip, { loop: true });
  }
  pilotNode.setPosition(PILOT_POS[0], 0, PILOT_POS[2]);

  syncCamera(shown);
  renderHud();
}
let lastPilotClip = "operate";

/** Strike swing on the right arm and guard raise on the left, layered on the measured socket orientation. */
function armRotation(socket: SocketId): [number, number, number] {
  let pitch = 0;
  if (sim.phase === "duel" || sim.phase === "rated") {
    const h = sim.hero;
    if (socket === "armRight") {
      pitch = h.stage === "windup" ? -0.55 * Math.min(1, h.stageTime / STRIKE_WINDUP) : h.stage === "active" ? 0.65 : h.stage === "recover" ? 0.3 : heroServo.armPitch;
    } else if (socket === "armLeft") {
      pitch = h.guard ? -0.7 : -heroServo.armPitch * 0.8;
    }
  }
  return quatToEulerZYX(pitchAfter(SOCKETS[socket].quaternion, pitch));
}

function easeOut(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

let cameraMode = "";
function syncCamera(shown: Shown): void {
  if (sim.phase === "assemble") {
    if (cameraMode !== "assemble") {
      cameraMode = "assemble";
      app.camera?.use(camera.rigs.static({ position: [...SIGNATURE_CAMERA.position], target: [...SIGNATURE_CAMERA.target] }));
    }
    return;
  }
  // Arena framing sized for heavy machines: both mechs, full body, stable ground line.
  const mid = sim.phase === "walkout" ? mixNumber(TURNTABLE_X, (HERO_START_X + ENEMY_START_X) / 2, Math.min(1, shown.walkout / WALKOUT_SECONDS)) : (shown.heroX + shown.enemyX) / 2;
  const span = sim.phase === "walkout" ? 8 : Math.abs(shown.enemyX - shown.heroX) + 4.5;
  const dist = Math.max(8.5, span * 1.15);
  cameraMode = "pit";
  app.camera?.setPose({ position: [mid - 0.8, 3.4, PIT_Z + dist], target: [mid, 2.0, PIT_Z] });
  if (!pitRigInstalled) {
    pitRigInstalled = true;
    app.camera?.use(camera.rigs.static({ position: [mid - 0.8, 3.4, PIT_Z + dist], target: [mid, 2.0, PIT_Z] }));
  }
}
let pitRigInstalled = false;

function objectiveText(): string {
  switch (sim.phase) {
    case "assemble": {
      const next = sim.seating ? null : SOCKET_ORDER[sim.seated.length];
      if (sim.seating) return `Crane seating ${label(sim.seating.socket)}...`;
      return next ? `Assemble: confirm (Enter / tap) to seat the ${label(next)} (${sim.seated.length}/4).` : "Mech assembled. Confirm to walk it into the pit.";
    }
    case "walkout":
      return "Walking out to the pit.";
    case "duel":
      return "Duel: A/D move, J strike, S guard. Knock out the rival mech.";
    case "rated":
      return sim.rating === "scrapped" ? "Scrapped. Press R to rebuild." : `Rival down. Rating ${sim.rating} in ${sim.duelTime.toFixed(1)}s. Press R to rebuild.`;
  }
}

function label(socket: SocketId): string {
  return socket === "armLeft" ? "left arm" : socket === "armRight" ? "right arm" : socket;
}

/**
 * Screen-reader mirror of the game state (visually hidden by clip-rect; the visible HUD is the kit `game.hud`), plus
 * a controls legend shown only on fine pointers, bottom-right where no kit widget sits, hidden while touch controls
 * are in use.
 */
function createHud(): HTMLElement {
  const root = document.createElement("div");
  root.id = "mech-hangar-hud";
  root.setAttribute("aria-live", "polite");
  root.setAttribute("role", "status");
  root.style.cssText = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0";
  document.body.append(root);
  const style = document.createElement("style");
  style.textContent = [
    ".l5-legend{position:fixed;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));z-index:4;",
    "font:500 11px/1.35 system-ui,sans-serif;color:rgba(245,251,255,0.72);background:rgba(7,9,13,0.55);border-radius:6px;padding:5px 8px;pointer-events:none;display:none}",
    "@media (pointer: fine){.l5-legend{display:block}}"
  ].join("");
  const legend = document.createElement("div");
  legend.className = "l5-legend";
  legend.setAttribute("aria-hidden", "true");
  legend.textContent = "Enter seat/confirm · A/D move · J strike · S guard · R reset";
  document.head.append(style);
  document.body.append(legend);
  return root;
}

let lastHud = "";
function renderHud(): void {
  objective = objectiveText();
  hangarGame.hud.set("hull", sim.hero.hull);
  hangarGame.hud.set("enemy", sim.enemy.hull);
  hangarGame.hud.set("objective", objective);
  hangarGame.hud.set("sockets", `${sim.seated.length}/4`);
  hangarGame.hud.set("rating", sim.rating ?? "--");
  const text = `Mech Hangar ${sim.phase}. Sockets ${sim.seated.length} of 4. Hull ${sim.hero.hull}. Rival ${sim.enemy.hull}.${sim.rating ? ` Rating ${sim.rating}.` : ""} ${objective}`;
  if (text !== lastHud) {
    lastHud = text;
    hudRoot.textContent = text;
  }
}

let cachedEvidence: unknown = null;
function publishEvidence(): void {
  if (cachedEvidence === null || frame % 8 === 0) {
    cachedEvidence = app.evidence({
      input,
      events: routeEvents,
      hud: hudBindings,
      appState: { hull: sim.hero.hull, objective, events: routeEvents.events().map((e: { readonly label: string }) => e.label) },
      assets: { typedAssets: 8, missingAssets: [] },
      source: { expectsGame: true }
    });
  }
  const snapshot: MechHangarEvidence = {
    framed: app.diagnostics().drawCalls > 0,
    state: sim.phase,
    frame: sim.step,
    resets: sim.resets,
    seated: [...sim.seated],
    seating: sim.seating?.socket ?? null,
    hero: { x: +sim.hero.x.toFixed(3), hull: sim.hero.hull, stage: sim.hero.stage, guard: sim.hero.guard },
    enemy: { x: +sim.enemy.x.toFixed(3), hull: sim.enemy.hull, stage: sim.enemy.stage },
    rating: sim.rating,
    duelSeconds: +sim.duelTime.toFixed(2),
    events: sim.events.map((e) => e.label),
    look: { id: "interior-industrial", category: "interior" },
    drawCalls: app.diagnostics().drawCalls,
    evidence: cachedEvidence
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
}
