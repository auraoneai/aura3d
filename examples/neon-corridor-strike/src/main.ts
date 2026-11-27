// Neon Corridor Strike — rebuilt single-path pointer-lock FPS.
// Every URL boots this module. Pure run rules live in ./rules (headless
// fire-kill-win sim); this file owns the scene, E5 raw-pointer look,
// pointer lock, HUD, and evidence. There is no game.fps kit: the hitscan
// is the rules module's ray-vs-target-spheres test.
import {
  camera,
  game,
  installQaHooks,
  type AuraRuntimeNodeHandle
} from "@aura3d/engine";
// PRD-09 shared runtime (Blockfall pilot pattern): createGame owns
// mount/lifecycle, the arcade-neon HUD theme, game-sfx-core cues, juice.
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, createImpactRig, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
import { createHumanoidAnimator, humanoidLocomotionTime, loadIdolHumanoid, type HumanoidAnimator, type HumanoidDriver } from "@aura3d/engine/animation";
import { WARDEN_CLIPS, type WardenClipName } from "./warden-motion.generated";
import { createWardenView, resetWardenView, stepWardenView, type WardenView } from "./wardens";
import { assets } from "./aura-assets.route";
import { buildCorridorScene, LOOK_ID, WARDEN_CENTRE_Y, WARDEN_HEIGHT, wardenScale } from "./scene";
import { createBot, resetBot, stepBot, type BotCommand } from "./autopilot";
import {
  EYE_HEIGHT,
  MAG_SIZE,
  PLAYER_MAX_HP,
  RELOAD_SECONDS,
  TARGETS,
  alarmRaised,
  applyLook,
  applyMove,
  createRun,
  eyePosition,
  lookDirection,
  resetRun,
  shouldApplyLook,
  startReload,
  targetsAlive,
  tickRun,
  tryFire,
  wardenInView,
  type RunState
} from "./rules";

declare global {
  interface Window {
    __aura3dGameSnapshot?: NeonCorridorEvidence;
  }
}

interface NeonCorridorEvidence {
  readonly framed: boolean;
  readonly frame: number;
  readonly status: string;
  readonly claimLabel: "prototype";
  readonly player: { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number; readonly pitch: number };
  readonly shotsFired: number;
  readonly hits: number;
  readonly targetsHit: number;
  readonly kills: number;
  readonly targetsAlive: number;
  readonly targetsTotal: number;
  readonly targets: readonly {
    readonly id: string;
    readonly alive: boolean;
    readonly hp: number;
    readonly position: readonly [number, number, number];
  }[];
  /** §6.1 signature inputs from the run rules: the alarm is raised (a living warden has noticed the
   * player), the nearest living warden in the view cone, and whether it stands in the red exit wash. */
  readonly alarm: { readonly raised: boolean; readonly enemyInView: string | null; readonly enemyInAlarmWash: boolean };
  readonly ammo: number;
  readonly reloading: boolean;
  readonly hp: number;
  readonly damageTaken: number;
  /** Autopilot state (null when a person is playing): mode, lane waypoint, run seconds. */
  readonly autopilot: { readonly mode: string; readonly waypoint: number } | null;
  readonly runSeconds: number;
  readonly score: number;
  readonly won: boolean;
  readonly resets: number;
  readonly pointerLockRequested: number;
  readonly pointerLockActive: boolean;
  readonly objective: string;
  readonly events: readonly string[];
  readonly look: { readonly id: string; readonly category: string };
  readonly typedAssets: readonly string[];
  readonly drawCalls: number;
  readonly readyError?: string;
  readonly canvas?: { readonly width: number; readonly height: number; readonly clientWidth: number; readonly clientHeight: number; readonly parentWidth: number; readonly parentHeight: number };
  readonly audio: {
    readonly requestedEvents: readonly string[];
    readonly playedEvents: readonly string[];
    readonly playedCueCount: number;
    readonly suppressedCueCount: number;
    readonly contextState: string;
    readonly unlocked: boolean;
  };
  readonly evidence: unknown;
}

const run: RunState = createRun();

const inputOptions = {
  actions: {
    forward: ["KeyW", "ArrowUp"],
    back: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    sprint: ["ShiftLeft", "ShiftRight"],
    // PointerPrimary is emitted by GameRuntime on pointerdown (LMB fire);
    // KeyJ/KeyF keep fire reachable without pointer lock (headless specs).
    fire: ["PointerPrimary", "KeyJ", "KeyF"],
    reload: ["KeyE"],
    reset: ["KeyR"]
  },
  bufferMs: 100
} as const;

const routeEvents = game.eventLog({ label: "neon corridor events", maxEvents: 18 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:score", label: "score", source: "app-state", valuePath: "appState.score", format: "number", a11yLabel: "score" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

let latestSnapshot: NeonCorridorEvidence | undefined;
const START_OBJECTIVE = "Push down the service deck and drop all five wardens. Use the bulkheads for cover.";
let objective = START_OBJECTIVE;
let pointerLockRequested = 0;
let pointerLockActive = false;
let pointerDragActive = false;
let dragLastX = 0;
let dragLastY = 0;
let dragDeltaX = 0;
let dragDeltaY = 0;
// The click that acquires pointer lock must not also fire: suppress fire
// until that press is released.
let suppressFireUntilRelease = false;
let muzzleUntil = 0;
let sparkUntil = 0;
let sparkPoint: readonly [number, number, number] = [0, -50, 0];
let hitMarkerUntil = 0;
let recoil = 0;
let elapsed = 0;
let runSeconds = 0;
const flashUntil = new Map<string, number>();
const AUDIO_EVENTS = new Set(["fire", "hit", "kill", "win", "hurt", "corridor-hum"]);
const requestedAudioEvents = new Set<string>(["corridor-hum"]);
const playedAudioEvents = new Set<string>();

const neonGame = createGame({
  id: "neon-corridor-strike",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildCorridorScene(),
  input: inputOptions,
  touch: {
    preset: "twin-stick",
    bindings: {
      "stick.up": "forward", "stick.down": "back",
      "stick.left": "left", "stick.right": "right",
      confirm: "fire", cancel: "reload"
    }
  },
  hud: {
    theme: "arcade-neon",
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "SCORE" },
      { id: "targets", kind: "score", anchor: "top-right", label: "WARDENS LEFT" },
      { id: "health", kind: "prompt", anchor: "bottom-left", label: "HEALTH" },
      { id: "ammo", kind: "prompt", anchor: "bottom-right", label: "AMMO" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" }
    ]
  },
  sound: {
    cues: {
      fire: { id: "fire", asset: { url: sfxUrl("explosion.laser.00") }, volume: 0.5 },
      hit: { id: "hit", asset: { url: sfxUrl("impact.energy.light.00") }, volume: 0.55 },
      kill: { id: "kill", asset: { url: sfxUrl("explosion.small.00") }, volume: 0.7 },
      win: { id: "win", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.8 },
      hurt: { id: "hurt", asset: { url: sfxUrl("impact.energy.light.00") }, volume: 0.4 },
      "corridor-hum": { id: "corridor-hum", asset: { url: sfxUrl("ambience.interior-hum") }, volume: 0.22, loop: true }
    }
  },
  juice: {
    hit: { flash: { color: "#4de8ff", peak: 0.14, ms: 160 }, rumble: { weak: 0.35, ms: 90 } },
    // Hit-stop and camera trauma come from createImpactRig (one owner, no stacked shake: R14).
    kill: { flash: { color: "#ff3b30", peak: 0.2, ms: 220 } },
    win: { flash: { color: "#70f7c0", peak: 0.26, ms: 420 }, punch: { fovDeg: 2, ms: 300 } }
  },
  evidence: {
    schema: 1,
    sections: { neonCorridor: () => latestSnapshot ?? { status: "unbound" } }
  }
});
const app = neonGame.app;
const input = neonGame.input;
if (!input) throw new Error("neon-corridor-strike failed to create runtime-owned input.");
// Blockfall template lesson: start() drives booting -> loading -> playing;
// without it the session beacon never leaves "booting".
neonGame.start();
void neonGame.sound?.cue("corridor-hum");

const targetNodes = new Map<string, AuraRuntimeNodeHandle>(
  TARGETS.map((def) => [def.id, app.nodes.require(def.id)])
);
// Every warden plays the paid HY-Motion clips (patrol, alert, attack, hit, death; src/warden-motion.generated.ts,
// $0 local conversion) through createHumanoidAnimator onto its rigged GLB. The driver loads once per rig URL.
const wardenAnimators = new Map<string, HumanoidAnimator<WardenClipName>>(TARGETS.map((def) => [def.id, createHumanoidAnimator(WARDEN_CLIPS)]));
const wardenViews = new Map<string, WardenView>(TARGETS.map((def) => [def.id, createWardenView(def.maxHp)]));
let wardenDriver: HumanoidDriver | undefined;
let wardenDriverError: string | undefined;
void loadIdolHumanoid(assets.corridorWardenAA.url)
  .then((driver) => { wardenDriver = driver; })
  .catch((error: unknown) => { wardenDriverError = error instanceof Error ? error.message : String(error); });
// Hit-stop on real time + camera trauma + FOV kick on every contact (createImpactRig, lessons M2).
const impact = createImpactRig();
let shakeOffset: readonly [number, number, number] = [0, 0, 0];
let fovKick = 0;
const weaponNode = app.nodes.require("weapon-viewmodel");
const muzzleNode = app.nodes.require("muzzle-flash");
const sparkNode = app.nodes.require("hit-spark");
const hudRoot = createHud();
const crosshair = createCrosshair();
const helpPanel = createHelpPanel();
bindPointerLock();
bindPause();

// First-person eye: fromSpec pins the spawn pose; per-frame setPose below
// tracks the rules-owned player position and look direction.
app.camera?.use(
  camera.rigs.fromSpec({
    position: [run.x, EYE_HEIGHT, run.z],
    target: [run.x, 1.5, 2],
    fov: 60
  })
);

const neonParams = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(neonParams) || neonParams.get("autorun") === "1";

// The autopilot plays like a person through the same rules: it walks the deck, turns at a mouse-like rate, fires
// short bursts only at wardens it can see, and breaks line of sight behind bulkheads to reload (src/autopilot.ts).
const bot = createBot();
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => run.status !== "playing",
  restartDelay: 2.5,
  onRestart: () => restartRun()
});
function restartRun(): void {
  resetRun(run);
  resetBot(bot);
  resetWardens();
  runSeconds = 0;
  objective = START_OBJECTIVE;
}
/** One sim step for the bot or the person: look, move, clocks, reload, fire. */
function stepPlay(dt: number, human: BotCommand | null): void {
  if (run.status !== "playing") return;
  const cmd = autoplayEnabled || !human ? stepBot(bot, run, dt) : human;
  if (cmd.reload && startReload(run)) routeEvents.push({ type: "reload", label: "reload" });
  applyMove(run, cmd, dt);
  const hpBefore = run.hp;
  tickRun(run, dt);
  runSeconds += dt;
  if (run.hp < hpBefore) onHurt();
  if (cmd.fire) fireOnce();
}
function onHurt(): void {
  cueAudio("hurt");
  impact.trigger({ freezeSeconds: 0, trauma: 0.14, fovKickDeg: 0.4 });
  routeEvents.push({ type: "hurt", label: `hurt:${run.hp}`, severity: "warning" });
  if (run.status === "down") {
    objective = "You went down. Press R to run the deck again.";
    routeEvents.push({ type: "down", label: "down", severity: "error" });
    document.exitPointerLock?.();
  }
}
function stepNeon(dt:number){
  autoplayHarness.enabled = autoplayEnabled;
  if (run.status !== "playing" && autoplayEnabled) {
    autoplayHarness.tick(dt);
    stepWardenMotion(dt);
    return;
  }
  stepPlay(dt, null);
  stepWardenMotion(dt);
}
let qaReady=false;
let qaReadyError: string | undefined;
const safetyNet=installSafetyNet({safety:{selfHeal:true,panel:'query',watch:{isReady:()=>qaReady,getDrawCalls:()=>app.diagnostics().drawCalls}},canvas:document.querySelector<HTMLCanvasElement>('#app canvas')??undefined,app});
const qaHooks = installQaHooks('neon-corridor-strike',{ready:()=>qaReady,state:()=>latestSnapshot??{status:'booting'},input,stepFrames:(frames)=>{const count=Math.max(1,Math.min(2400,Math.floor(frames)));for(let i=0;i<count;i++)stepNeon(1/60);renderWorld();renderHud();publishEvidence()},reset:()=>{restartRun();renderWorld();renderHud();publishEvidence()},begin:()=>{autoplayEnabled=true},app:()=>app,extras:{enableAutoplay:()=>{autoplayEnabled=true}}});

app.onFrame(({ dt }) => {
  input.update(dt);
  if (neonGame.session.paused) {
    renderHud();
    return;
  }
  const feel = impact.step(dt);
  shakeOffset = feel.shakeOffset;
  fovKick = feel.fovDeltaDeg;
  const step = Math.min(feel.simDt, 0.05);
  elapsed += step;

  // E5 raw-pointer look (never the 96x-dampened pointerDelta axes): under
  // pointer lock use runtime movementX/Y; when unlocked, only active drag
  // deltas accumulated after pointerdown rotate the camera so passive
  // cursor motion onto the canvas never disturbs the spawn aim.
  const pointer = input.snapshot().pointer;
  const hasUnlockedDrag = (pointerDragActive && pointer.active) || dragDeltaX !== 0 || dragDeltaY !== 0;
  if (shouldApplyLook(pointerLockActive, hasUnlockedDrag)) {
    const lookDx = pointerLockActive ? pointer.dx : dragDeltaX;
    const lookDy = pointerLockActive ? pointer.dy : dragDeltaY;
    dragDeltaX = 0;
    dragDeltaY = 0;
    applyLook(run, lookDx, lookDy);
  }

  let humanFire = false;
  if (suppressFireUntilRelease) {
    if (!input.held("fire")) suppressFireUntilRelease = false;
  } else humanFire = input.held("fire");
  if (autoplayEnabled) {
    autoplayHarness.enabled = true;
    if (run.status !== "playing") autoplayHarness.tick(step);
    else stepPlay(step, null);
  } else {
    stepPlay(step, {
      forward: (input.held("forward") ? 1 : 0) - (input.held("back") ? 1 : 0),
      strafe: (input.held("right") ? 1 : 0) - (input.held("left") ? 1 : 0),
      sprint: input.held("sprint"),
      fire: humanFire,
      reload: input.pressed("reload")
    });
    if (run.status !== "playing") tickRun(run, step);
  }

  if (input.pressed("reset")) {
    restartRun();
    autoplayHarness.reset();
    routeEvents.push({ type: "reset", label: "reset" });
  }

  recoil = Math.max(0, recoil - step * 6);
  stepWardenMotion(step);
  renderWorld();
  renderHud();
  publishEvidence();
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

renderWorld();
renderHud();
publishEvidence();
void neonGame.ready().then(
  () => { qaReady = true; qaReadyError = undefined; publishEvidence(); },
  (error) => {
    qaReadyError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    qaHooks.reportError(error);
    publishEvidence();
  }
);

function cueAudio(event: "fire" | "hit" | "kill" | "win" | "hurt"): void {
  requestedAudioEvents.add(event);
  void neonGame.sound?.cue(event);
}

function fireOnce(): void {
  const result = tryFire(run);
  if (!result.fired) {
    if (result.reason === "empty") routeEvents.push({ type: "reload", label: "reload:empty" });
    return;
  }
  const now = performance.now();
  muzzleUntil = now + 60;
  recoil = 1;
  cueAudio("fire");
  routeEvents.push({ type: "fire", label: `fire:${run.shotsFired}` });
  if (result.blockedBy && result.hitPoint) {
    // The round struck cover: spark on the bulkhead or crate, no damage (line of sight is real).
    sparkPoint = result.hitPoint;
    sparkUntil = now + 120;
    routeEvents.push({ type: "cover", label: `cover:${result.blockedBy}` });
  }
  if (result.hitTargetId) {
    sparkPoint = result.hitPoint ?? sparkPoint;
    sparkUntil = now + 150;
    hitMarkerUntil = now + 160;
    flashUntil.set(result.hitTargetId, now + 140);
    cueAudio("hit");
    neonGame.juice.fire("hit");
    impact.trigger({ freezeSeconds: 0.035, trauma: 0.18, fovKickDeg: 0.8 });
    routeEvents.push({ type: "hit", label: `hit:${result.hitTargetId}`, severity: "success" });
  }
  if (result.killedTargetId) {
    // The warden stays drawn and plays its death collapse (renderWorld hides it once the clip has landed).
    cueAudio("kill");
    impact.trigger({ freezeSeconds: 0.07, trauma: 0.32, fovKickDeg: 1.6 });
    neonGame.juice.fire("kill");
    objective = `${targetsAlive(run)} wardens left.`;
    routeEvents.push({ type: "kill", label: `kill:${result.killedTargetId}`, severity: "success" });
  }
  if (result.won) {
    objective = `Deck clear in ${runSeconds.toFixed(0)} s. Press R to run it again.`;
    cueAudio("win");
    neonGame.juice.fire("win");
    routeEvents.push({ type: "win", label: "win", severity: "success" });
    document.exitPointerLock?.();
  }
}

function resetWardens(): void {
  for (const def of TARGETS) {
    const view = wardenViews.get(def.id);
    if (view) resetWardenView(view, def.maxHp);
  }
  impact.reset();
}

/** Clip per warden from the rules state; the hips height of the 1.85 m body drives patrol stride so feet do not slide. */
function stepWardenMotion(dt: number): void {
  const hipHeight = WARDEN_HEIGHT * 0.584;
  for (const state of run.targets) {
    const view = wardenViews.get(state.id);
    const animator = wardenAnimators.get(state.id);
    const node = targetNodes.get(state.id);
    if (!view || !animator || !node) continue;
    stepWardenView(view, state, run, dt);
    const clip = WARDEN_CLIPS[view.clip];
    const pose = view.clip === "patrol" && state.patrol > 0 && !state.alerted
      ? animator.update(dt, { clip: "patrol", time: humanoidLocomotionTime(clip, state.patrolDistance, hipHeight), fade: 0.2 })
      : animator.update(dt, { clip: view.clip, loop: view.loop, rate: view.clip === "patrol" ? 0.35 : 1, fade: view.clip === "hit" ? 0.06 : 0.18 });
    if (wardenDriver) node.setAnimationPose(wardenDriver.pose(pose));
  }
}

function renderWorld(): void {
  const now = performance.now();
  const eye = eyePosition(run);
  const dir = lookDirection(run.yaw, run.pitch);
  const target: [number, number, number] = [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]];
  // Impact trauma: offset in the camera's right/up plane (zero under reduced motion), FOV kick from the impact rig.
  const shakeRight: [number, number, number] = [Math.cos(run.yaw) * shakeOffset[0], shakeOffset[1], -Math.sin(run.yaw) * shakeOffset[0]];
  app.camera?.setPose({
    position: [eye[0] + shakeRight[0], eye[1] + shakeRight[1], eye[2] + shakeRight[2]],
    target: [target[0] + shakeRight[0], target[1] + shakeRight[1], target[2] + shakeRight[2]],
    fov: 60 + fovKick
  }, { cut: true });

  for (const state of run.targets) {
    const node = targetNodes.get(state.id);
    if (!node) continue;
    // Dead wardens stay down on the deck holding the last death-clip frame until the run resets.
    const view = wardenViews.get(state.id);
    const flashing = state.alive && now < (flashUntil.get(state.id) ?? 0);
    node
      .setVisible(true)
      .setPosition(state.center[0], state.center[1] - WARDEN_CENTRE_Y, state.center[2])
      .setRotation(0, view?.yaw ?? 0, 0)
      .setScale(wardenScale * (flashing ? 1.03 : 1));
  }

  // Viewmodel rides the eye: forward + right + down, kicking back on fire.
  const right: [number, number, number] = [Math.cos(run.yaw), 0, -Math.sin(run.yaw)];
  // Reload: the rifle dips and tilts out of the sight line for the reload clock, then comes back up.
  const reloadDip = run.reloading ? Math.sin(Math.PI * Math.min(1, 1 - run.reloadClock / RELOAD_SECONDS)) : 0;
  const reach = 0.68 - recoil * 0.07 - reloadDip * 0.08;
  weaponNode
    .setVisible(true)
    .setPosition(
      eye[0] + dir[0] * reach + right[0] * 0.22,
      eye[1] + dir[1] * reach - 0.18 - reloadDip * 0.14,
      eye[2] + dir[2] * reach + right[2] * 0.22
    )
    .setRotation(-run.pitch - reloadDip * 0.5, run.yaw, reloadDip * 0.35);
  const muzzleLive = now < muzzleUntil;
  muzzleNode
    .setVisible(muzzleLive)
    .setPosition(
      eye[0] + dir[0] * 0.85 + right[0] * 0.22,
      eye[1] + dir[1] * 0.85 - 0.13,
      eye[2] + dir[2] * 0.85 + right[2] * 0.22
    );
  const sparkLive = now < sparkUntil;
  sparkNode.setVisible(sparkLive).setPosition(sparkPoint[0], sparkPoint[1], sparkPoint[2]);
}

function bindPointerLock(): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#app canvas");
  if (!canvas) return;
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    canvas.focus();
    pointerDragActive = true;
    dragLastX = event.clientX;
    dragLastY = event.clientY;
    if (document.pointerLockElement === canvas) return;
    pointerLockRequested += 1;
    suppressFireUntilRelease = true;
    routeEvents.push({ type: "pointer-lock", label: "pointer-lock:requested" });
    try {
      canvas.requestPointerLock();
    } catch {
      // Headless runners may refuse lock synchronously; drag-look and
      // KeyJ fire remain live, and evidence reports the request honestly.
    }
  });
  window.addEventListener("pointermove", (event) => {
    if (!pointerLockActive && pointerDragActive) {
      dragDeltaX += event.clientX - dragLastX;
      dragDeltaY += event.clientY - dragLastY;
      dragLastX = event.clientX;
      dragLastY = event.clientY;
    }
  });
  const endPointerDrag = (): void => {
    pointerDragActive = false;
  };
  window.addEventListener("pointerup", endPointerDrag);
  window.addEventListener("pointercancel", endPointerDrag);
  window.addEventListener("blur", endPointerDrag);
  document.addEventListener("pointerlockchange", () => {
    pointerLockActive = document.pointerLockElement === canvas;
    if (pointerLockActive) {
      pointerDragActive = false;
      dragDeltaX = 0;
      dragDeltaY = 0;
    }
  });
  document.addEventListener("pointerlockerror", () => {
    pointerLockActive = false;
  });
}

/**
 * Screen-reader mirror of the run state. The visible HUD is the kit `game.hud` (score, wardens, ammo, objective);
 * this node is visually hidden with a clip rect (not display:none) so assistive tech still reads it (aria-live polite).
 */
function createHud(): HTMLElement {
  const root = document.createElement("div");
  root.id = "neon-corridor-hud";
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  root.style.cssText = [
    "position:absolute",
    "width:1px",
    "height:1px",
    "margin:-1px",
    "padding:0",
    "border:0",
    "overflow:hidden",
    "clip:rect(0 0 0 0)",
    "clip-path:inset(50%)",
    "white-space:nowrap",
    "pointer-events:none"
  ].join(";");
  document.body.append(root);
  return root;
}

function createCrosshair(): HTMLElement {
  const el = document.createElement("div");
  el.id = "neon-crosshair";
  el.textContent = "+";
  el.style.cssText = [
    "position:absolute",
    "left:50%",
    "top:50%",
    "transform:translate(-50%,-50%)",
    "z-index:5",
    "font:300 26px/1 monospace",
    "color:#4de8ff",
    "text-shadow:0 0 6px rgba(77,232,255,0.8)",
    "pointer-events:none"
  ].join(";");
  document.body.append(el);
  return el;
}

/** Pause/help card: shown only while paused; the controls legend appears only on fine pointers (touch has its own pad). */
function createHelpPanel(): HTMLElement {
  const el = document.createElement("div");
  el.id = "neon-help";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Paused");
  el.style.cssText = [
    "position:absolute",
    "left:50%",
    "top:50%",
    "transform:translate(-50%,-50%)",
    "z-index:6",
    "display:none",
    "max-width:min(420px, calc(100vw - 48px))",
    "font:600 14px/1.45 var(--aura-hud-font, sans-serif)",
    "color:#f5fbff",
    "background:rgba(8,10,22,0.86)",
    "border:1px solid rgba(77,232,255,0.4)",
    "border-radius:8px",
    "padding:16px 20px",
    "text-align:center"
  ].join(";");
  const fine = window.matchMedia?.("(pointer: fine)").matches ?? true;
  el.innerHTML = [
    `<strong style="letter-spacing:0.12em">PAUSED</strong>`,
    fine
      ? `<div style="margin-top:8px">Click the corridor to lock aim. WASD move, mouse look, left click or J fire, E reload, R reset. Break line of sight behind bulkheads to reload. P or H resumes.</div>`
      : `<div style="margin-top:8px">Tap pause again to resume.</div>`
  ].join("");
  document.body.append(el);
  return el;
}

function bindPause(): void {
  const toggle = (): void => {
    if (neonGame.session.paused) neonGame.session.resume();
    else neonGame.session.pause("user");
  };
  window.addEventListener("keydown", (ev) => {
    if (ev.code === "KeyP" || ev.code === "KeyH") toggle();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) neonGame.session.pause("visibility");
  });
}

function renderHud(): void {
  neonGame.hud.set("score", run.score);
  neonGame.hud.set("targets", targetsAlive(run));
  neonGame.hud.set("objective", objective);
  neonGame.hud.set("ammo", run.reloading ? "RELOADING" : `${run.ammo}/${MAG_SIZE}`);
  neonGame.hud.set("health", run.status === "down" ? "DOWN" : `${run.hp}/${PLAYER_MAX_HP}`);
  const live = `Neon Corridor Strike. Score ${run.score}. Health ${run.hp} of ${PLAYER_MAX_HP}. Wardens ${targetsAlive(run)} of ${run.targets.length}. Ammo ${run.reloading ? "reloading" : `${run.ammo} of ${MAG_SIZE}`}. ${objective}`;
  if (hudRoot.textContent !== live) hudRoot.textContent = live;
  const hitLive = performance.now() < hitMarkerUntil;
  crosshair.textContent = hitLive ? "×" : "+";
  crosshair.style.color = hitLive ? "#ff9d12" : "#4de8ff";
  crosshair.style.display = neonGame.session.paused ? "none" : "block";
  helpPanel.style.display = neonGame.session.paused ? "block" : "none";
}

function publishEvidence(): void {
  const evidence = app.evidence({
    input,
    events: routeEvents,
    hud: hudBindings,
    appState: {
      score: run.score,
      objective,
      events: routeEvents.events().map((event: { readonly label: string }) => event.label)
    },
    assets: {
      typedAssets: Object.keys(assets).length,
      missingAssets: []
    },
    source: { expectsGame: true }
  });
  const diagnostics = app.diagnostics();
  const snapshot: NeonCorridorEvidence = {
    // Framed once the renderer submits draw calls for the corridor scene.
    framed: diagnostics.drawCalls > 0,
    frame: run.frame,
    status: run.status,
    claimLabel: "prototype",
    player: { x: run.x, y: EYE_HEIGHT, z: run.z, yaw: run.yaw, pitch: run.pitch },
    shotsFired: run.shotsFired,
    hits: run.hits,
    targetsHit: run.hits,
    kills: run.kills,
    targetsAlive: targetsAlive(run),
    targetsTotal: run.targets.length,
    targets: run.targets.map((state) => ({
      id: state.id,
      alive: state.alive,
      hp: state.hp,
      position: state.center
    })),
    alarm: (() => {
      const seen = wardenInView(run);
      return { raised: alarmRaised(run), enemyInView: seen?.id ?? null, enemyInAlarmWash: seen?.inAlarmWash ?? false };
    })(),
    ammo: run.ammo,
    reloading: run.reloading,
    hp: run.hp,
    damageTaken: run.damageTaken,
    autopilot: autoplayEnabled ? { mode: bot.mode, waypoint: bot.waypoint } : null,
    runSeconds,
    score: run.score,
    won: run.status === "won",
    resets: run.resets,
    pointerLockRequested,
    pointerLockActive,
    objective,
    events: routeEvents.events().map((event: { readonly label: string }) => event.label),
    look: { id: LOOK_ID, category: "interior" },
    typedAssets: Object.keys(assets),
    drawCalls: diagnostics.drawCalls,
    readyError: qaReadyError,
    canvas: (() => { const c = document.querySelector<HTMLCanvasElement>("#app canvas"); const r = c?.getBoundingClientRect(); const pr = c?.parentElement?.getBoundingClientRect(); return c ? { width: c.width, height: c.height, clientWidth: Math.round(r?.width ?? 0), clientHeight: Math.round(r?.height ?? 0), parentWidth: Math.round(pr?.width ?? 0), parentHeight: Math.round(pr?.height ?? 0) } : undefined; })(),
    audio: audioEvidence(),
    evidence
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
}

function audioEvidence(): NeonCorridorEvidence["audio"] {
  const sound = neonGame.sound?.evidence;
  for (const node of sound?.playingNodes ?? []) {
    if (AUDIO_EVENTS.has(node.cue)) playedAudioEvents.add(node.cue);
  }
  return {
    requestedEvents: [...requestedAudioEvents].sort(),
    playedEvents: [...playedAudioEvents].sort(),
    playedCueCount: sound?.playedCueCount ?? 0,
    suppressedCueCount: sound?.suppressedCueCount ?? 0,
    contextState: sound?.contextState ?? "none",
    unlocked: sound?.unlocked ?? false
  };
}

