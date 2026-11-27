// Skyline Runner: a side-on relay across three named districts (Steel Dawn,
// Hanging Grove, Crown Heights) racing your own best-run ghost. Collect
// relay shards, hit the district checkpoints, reach the Crown Heights
// finish gate. R resets.
//
// The simulation is pure (src/run-sim.ts: platformer kit, flow, autoplay
// driver, ghost) at a fixed 60 Hz; this module feeds input, draws state and
// publishes evidence. The scene is src/scene.ts (shared with the
// art-direction audit test). The hero plays real HY-Motion clips through
// createHumanoidAnimator; src/runner-motion.ts picks them by pose. First
// visible frame is gated on skylineGame.ready().then(...).
import {
  camera,
  game,
  gameFeel,
  installQaHooks,
  looks,
  type GamePlatformerEvent,
  type HudWidgetSpec,
  type GamePlatformerSnapshot
} from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
import { loadIdolHumanoid, type HumanoidDriver } from "@aura3d/engine/animation";
import { assets } from "./aura-assets.route";
import { installRouteA11y } from "./a11y-help";
import { RUNNER_CLIPS } from "./art/runner-motion.generated";
import { playerYawForFacing } from "./facing";
import type { SkylineFlowState } from "./flow";
import { districtAt, SKYLINE_CHECKPOINTS, SKYLINE_COLLECTIBLES, SKYLINE_DISTRICTS, SKYLINE_MOVING_PLATFORMS, SKYLINE_PLAYER_HEIGHT } from "./level";
import { autoplayInput, createRunSim, FIXED_STEP, gapLeapAt, LONGEST_GAP, movingPlatformCenterX, type RunInput } from "./run-sim";
import { createRunnerMotion } from "./runner-motion";
import { createHeroPoser } from "./hero-pose";
import { createRunnerPresenter, shownOf, type Shown } from "./present-motion";
import { DRONES, LOOK_ID, SIDE_CAMERA, buildSkylineScene, liftSideCameraPose } from "./scene";

declare global {
  interface Window {
    __aura3dGameSnapshot?: SkylineRunnerEvidence;
  }
}

interface SkylineRunnerEvidence {
  readonly framed: boolean;
  readonly state: string;
  readonly frame: number;
  readonly score: number;
  readonly deaths: number;
  readonly checkpointId: string;
  readonly district: string;
  readonly player: {
    readonly x: number;
    readonly y: number;
    readonly vx: number;
    readonly vy: number;
    readonly grounded: boolean;
    readonly airborne: boolean;
    readonly facing: number;
    readonly yaw: number;
  };
  readonly coins: { readonly collected: readonly string[]; readonly count: number };
  readonly flowScore: number;
  readonly flow: SkylineFlowState;
  readonly finished: boolean;
  readonly completion: { readonly completed: boolean; readonly finalTime: number | null };
  readonly ghost: { readonly bestTime: number | null; readonly visible: boolean };
  /** §6.1 signature inputs from the live sim: the gap the runner is leaping right now (null on a
   * roof or falling below the roofline), its width, and whether it is the relay's longest gap. */
  readonly leap: { readonly gapId: string | null; readonly gapWidth: number; readonly longestGap: boolean; readonly longestGapId: string };
  readonly feel: { readonly landings: number; readonly stumbles: number; readonly frozen: boolean; readonly effectsSpawned: number };
  readonly level: { readonly act: number };
  readonly character: {
    readonly assetId: string;
    readonly beat: string;
    readonly clip: string;
    readonly animatorClip: string;
    readonly derivedClip: boolean;
    readonly driverReady: boolean;
    readonly clips: readonly string[];
    readonly locomotionState: string;
  };
  readonly autoplay: { readonly enabled: boolean; readonly loops: number };
  readonly events: readonly string[];
  readonly look: { readonly id: string; readonly category: string };
  readonly drawCalls: number;
  readonly audio: {
    readonly requestedEvents: readonly string[];
    readonly playedEvents: readonly string[];
    readonly playedCueCount: number;
    readonly suppressedCueCount: number;
    readonly contextState: string;
    readonly unlocked: boolean;
  };
}

const sim = createRunSim();
const runnerMotion = createRunnerMotion();
const heroPoser = createHeroPoser();
const runnerAnimator = heroPoser.animator;
let heroDriver: HumanoidDriver | undefined;
let heroBeat = "idle";
let heroClip = "idle";
let heroDerived = false;
void loadIdolHumanoid(assets.skylineRunnerA.url)
  .then((driver) => {
    heroDriver = driver;
  })
  .catch((error: unknown) => {
    console.warn("[skyline-runner] hero skeleton", error);
  });

const routeEvents: string[] = [];
const inputOptions = {
  actions: {
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    jump: ["Space", "KeyW", "ArrowUp"],
    dash: ["ShiftLeft", "ShiftRight"],
    down: ["KeyS", "ArrowDown"],
    reset: ["KeyR"]
  },
  axes: { moveX: { negative: "left", positive: "right" } },
  bufferMs: 140
} as const;

let latestSnapshot: SkylineRunnerEvidence | undefined;

const skylineGame = createGame({
  id: "showcase-skyline-runner",
  target: "#app",
  autoStart: true,
  scene: () => buildSkylineScene(),
  input: inputOptions,
  diagnostics: { overlay: false, performancePanel: false },
  hud: {
    theme: "tabletop",
    // The contracts HudWidgetSpec declares only id/kind/anchor/label; the
    // timer builder reads `mode` at runtime (a run clock counts up).
    widgets: [
      { id: "stars", kind: "score", anchor: "top-left", label: "SHARDS" },
      { id: "timer", kind: "timer", anchor: "top", label: "TIME", mode: "stopwatch" },
      { id: "grade", kind: "score", anchor: "top-right", label: "FLOW" },
      { id: "deaths", kind: "score", anchor: "bottom-left", label: "FALLS" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "RELAY" },
      { id: "district", kind: "prompt", anchor: "top-left", label: "DISTRICT" },
      { id: "best", kind: "prompt", anchor: "top-right", label: "BEST" }
    ] as unknown as readonly HudWidgetSpec[]
  },
  touch: {
    preset: "dpad-2btn",
    bindings: { left: "left", right: "right", dash: "dash", jump: "jump", attack: "down" }
  },
  sound: {
    cues: {
      jump: { id: "jump", asset: { url: sfxUrl("ui.toggle.00") }, volume: 0.4 },
      land: { id: "land", asset: { url: sfxUrl("impact.rubber-ball.light.00") }, volume: 0.35 },
      pickup: { id: "pickup", asset: { url: sfxUrl("pickup.coin.00") }, volume: 0.7 },
      footstep: { id: "footstep", asset: { url: sfxUrl("impact.wood.light.00") }, volume: 0.25 },
      "act-ambience": { id: "act-ambience", asset: { url: sfxUrl("ambience.interior-hum") }, volume: 0.2, loop: true },
      checkpoint: { id: "checkpoint", asset: { url: sfxUrl("stinger.checkpoint.00") }, volume: 0.7 },
      complete: { id: "complete", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.8 },
      hazard: { id: "hazard", asset: { url: sfxUrl("impact.rubber-ball.heavy.00") }, volume: 0.7 }
    }
  },
  juice: {
    collect: { punch: { fovDeg: 1.2, ms: 140 }, flash: { color: "#ffd27a", peak: 0.12, ms: 160 } },
    checkpoint: { punch: { fovDeg: 1.6, ms: 200 }, flash: { color: "#62f8e7", peak: 0.16, ms: 220 } },
    complete: { hitStop: 0.06, punch: { fovDeg: 2.4, ms: 360 }, rumble: { strong: 0.7, ms: 320 } },
    // The stumble hit-stop is gameFeel's (onEvent), so the sim freeze has one owner.
    hazard: { shake: 0.45, flash: { color: "#f06b7a", peak: 0.28, ms: 240 }, rumble: { strong: 0.5, ms: 200 } },
    land: {},
    jump: {}
  },
  evidence: {
    schema: 1,
    sections: { skylineRunner: () => latestSnapshot ?? { status: "unbound" } }
  }
});
const app = skylineGame.app;
const input = skylineGame.input;
if (!input) throw new Error("skyline-runner failed to create runtime-owned input.");

const player = app.nodes.require("skyline-player");
const ghostNode = app.nodes.require("best-run-ghost");
const lift = app.nodes.require("platform-bonus-lift");
const goal = app.nodes.require("goal");
const coins = SKYLINE_COLLECTIBLES.map((coin) => [coin.id, app.nodes.require(`coin-${coin.id}`)] as const);
const checkpointNodes = SKYLINE_CHECKPOINTS.map(({ id }) => id).map((id) => [id, app.nodes.require(`checkpoint-${id}`)] as const);
const droneNodes = DRONES.map((d) => [d, app.nodes.require(d.id)] as const);

const a11y = installRouteA11y({ id: "skyline", legend: "Move A D / arrows · Jump Space / W · Dash Shift · Reset R · Help H" });
let objective = "Run the relay: Steel Dawn to Crown Heights.";
const DIRECTION_AUDIO_EVENTS = new Set(["footstep", "jump", "land", "pickup", "act-ambience"]);
const requestedAudioEvents = new Set<string>(["act-ambience"]);
const playedAudioEvents = new Set<string>();
let footstepTimer = 0;
let autoplayLoops = 0;
let lastDistrict = SKYLINE_DISTRICTS[0]!.id;

// Side-on camera (§6.1): follow2d looks along -z at the play plane, leading
// the facing direction, with the eye lifted for a slight three-quarter.
app.camera?.use(
  camera.rigs.follow2d({ target: "skyline-player", distance: SIDE_CAMERA.distance, lead: SIDE_CAMERA.lookAhead, fov: SIDE_CAMERA.fov, deadZone: { x: 0.3, y: 0.5 } })
);
app.camera?.addLayer({
  id: "skyline-three-quarter-lift",
  timeDomain: "real",
  // Eye lifted for the three-quarter and the frame raised so the runner reads in the lower-middle third (scene.ts).
  apply(pose) {
    return liftSideCameraPose(pose);
  }
});
// Contact feel (§8.1.4): gameFeel owns landing dust, the stumble hit-stop and
// dash speed lines. Its effects port is game.effects bound to app.effects, so
// every trigger spawns a real particle preset in the frame. The bound
// controller ages itself on app.onFrame, so the port's update only reads the
// snapshot. No `time` is passed: the hit-stop is the kit's timeScale, which
// the frame loop multiplies into the fixed-step accumulator.
const feelEffects = game.effects({ app });
const feel = gameFeel.create({
  effects: {
    spawn: feelEffects.spawn,
    update: () => feelEffects.snapshot(),
    snapshot: feelEffects.snapshot,
    nodes: feelEffects.nodes,
    clear: feelEffects.clear
  }
});
app.feel?.preset("platformer");
/** Fall speed (m/s) above which a landing throws dust; a step down onto the next roof stays quiet. */
const DUST_LANDING_SPEED = 2.5;
let landings = 0;
let stumbles = 0;
let feelFrozen = false;
let fallSpeed = 0;

const params = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(params) || params.get("autorun") === "1";
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => sim.state.status === "completed",
  restartDelay: 3,
  onRestart: () => {
    autoplayLoops += 1;
    resetRun();
  }
});

function cueDirectionEvent(event: "footstep" | "jump" | "land" | "pickup"): void {
  requestedAudioEvents.add(event);
  void skylineGame.sound?.cue(event);
}

function resetRun(): void {
  sim.reset();
  feel.clear();
  fallSpeed = 0;
  presenter.reset();
  runnerMotion.reset();
  routeEvents.push("reset:Route reset");
  objective = "Run the relay: Steel Dawn to Crown Heights.";
  lastDistrict = SKYLINE_DISTRICTS[0]!.id;
}

let jumpLatch = false;
let dashLatch = false;
function playerInput(): RunInput {
  return {
    moveX: input!.axis("moveX"),
    jumpPressed: jumpLatch,
    jumpHeld: input!.held("jump"),
    dashPressed: dashLatch,
    fastFall: input!.held("down")
  };
}

function tick(dt: number): GamePlatformerSnapshot {
  autoplayHarness.enabled = autoplayEnabled;
  if (sim.state.status === "completed" && autoplayEnabled) autoplayHarness.tick(dt);
  const manual = Math.abs(input!.axis("moveX")) > 0.05 || input!.held("jump");
  const stepInput = autoplayEnabled && !manual ? autoplayInput(sim.state) : playerInput();
  jumpLatch = false;
  dashLatch = false;
  const state = sim.step(stepInput, dt);
  for (const event of state.events) onEvent(event);
  // Track the fall speed into the next landing (the land event carries no speed).
  fallSpeed = state.player.grounded ? 0 : Math.max(fallSpeed, -state.player.vy);
  const district = districtAt(state.player.x);
  if (district.id !== lastDistrict) {
    lastDistrict = district.id;
    routeEvents.push(`district:${district.id}`);
    objective = `${district.label}: keep the relay moving.`;
  }
  if (state.player.grounded && Math.abs(state.player.vx) > 0.4) {
    footstepTimer -= dt;
    if (footstepTimer <= 0) {
      cueDirectionEvent("footstep");
      footstepTimer = 0.32;
    }
  }
  return state;
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

// Black-frame watch reads the canvas right after the engine draws it
// (onRender); sampling in onFrame runs before the draw and reads a cleared
// buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

// 60 Hz sim drawn between its last two steps (M1): see present-motion.ts.
const presenter = createRunnerPresenter(sim);
let accumulator = 0;
app.onFrame(({ dt }) => {
  input.update(dt);
  if (input.pressed("reset")) resetRun();
  if (input.buffered("jump")) jumpLatch = true;
  if (input.pressed("dash")) dashLatch = true;
  // A stumble's hit-stop sets the feel timeScale to 0: the run holds for the
  // window while the camera, clips and dust keep moving.
  const feelState = feel.update(Math.min(0.25, Math.max(0, dt)) * 1000);
  feelFrozen = feelState.frozen;
  accumulator = Math.min(accumulator + Math.min(0.25, Math.max(0, dt)) * feelState.timeScale, FIXED_STEP * 5);
  while (accumulator >= FIXED_STEP - 1e-9) {
    tick(FIXED_STEP);
    presenter.afterStep();
    accumulator -= FIXED_STEP;
  }
  present(dt, presenter.present(accumulator / FIXED_STEP));
});


let qaReady = false;
installQaHooks("skyline-runner", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      input.update(FIXED_STEP);
      if (input.pressed("jump")) jumpLatch = true;
      tick(FIXED_STEP);
      presenter.afterStep();
    }
    present(FIXED_STEP);
  },
  reset: () => {
    resetRun();
    present(0);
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

// Start the shell only once every module binding above exists: start() and
// the frames it schedules read them (a late binding is a temporal-dead-zone throw).
skylineGame.start();
void skylineGame.sound?.cue("act-ambience");
present(0);
void skylineGame.ready().then(() => {
  qaReady = true;
  const diagnostics = app.diagnostics();
  document.body.dataset.aura3dReady = "true";
  document.body.dataset.aura3dRuntimeBackend = diagnostics.backend;
  (window as unknown as { __AURA3D_ROUTE_READY__?: unknown }).__AURA3D_ROUTE_READY__ = { ready: true, diagnostics };
}).catch((error: unknown) => {
  document.body.dataset.aura3dError = error instanceof Error ? error.message : String(error);
});

function onEvent(event: GamePlatformerEvent): void {
  routeEvents.push(event.id ? `${event.type}:${event.id}` : event.type);
  if (routeEvents.length > 16) routeEvents.shift();
  if (event.type === "collect") {
    skylineGame.juice.fire("collect");
    cueDirectionEvent("pickup");
  }
  if (event.type === "checkpoint") {
    const district = SKYLINE_DISTRICTS.find((d) => event.id && d.id.startsWith(event.id));
    objective = district ? `${district.label} relay gate reached.` : "Relay gate reached.";
    skylineGame.juice.fire("checkpoint");
    void skylineGame.sound?.cue("checkpoint");
  }
  if (event.type === "complete") {
    const best = sim.ghost.bestTime;
    objective = best !== null ? `Relay complete in ${sim.completedAt?.toFixed(1)} s (best ${best.toFixed(1)} s).` : "Relay complete.";
    skylineGame.juice.fire("complete");
    void skylineGame.sound?.cue("complete");
  }
  if (event.type === "hazard") {
    stumbles += 1;
    feel.hitStop(gameFeel.hitStopDefaults.heavy * 1000);
    feel.damageFlash("#f06b7a", [event.x, event.y + SKYLINE_PLAYER_HEIGHT * 0.6, 0.3]);
    skylineGame.juice.fire("hazard");
    void skylineGame.sound?.cue("hazard");
  }
  if (event.type === "land") {
    if (fallSpeed > DUST_LANDING_SPEED) {
      landings += 1;
      feel.landingDust([event.x, event.y + 0.05, 0.2]);
    }
    fallSpeed = 0;
    skylineGame.juice.fire("land");
    cueDirectionEvent("land");
  }
  if (event.type === "jump") cueDirectionEvent("jump");
  // Dash is the sprint burst: speed lines stream off the runner.
  if (event.type === "dash") feel.speedLines(0.8, [event.x - sim.state.player.facing * 0.6, event.y + SKYLINE_PLAYER_HEIGHT * 0.5, 0.3]);
  if (event.type === "respawn") objective = "Back on the relay. Take the safer line.";
}

function present(realDt: number, shown: Shown = shownOf(sim)): void {
  const state = sim.state;
  const facing: 1 | -1 = Math.abs(state.player.vx) > 0.05 ? (state.player.vx >= 0 ? 1 : -1) : state.player.facing;
  player.setPosition(shown.x, shown.y, 0).setRotation(0, playerYawForFacing(facing), 0);
  presentHero(state, realDt);

  const ghost = sim.ghost.at(shown.t);
  const ghostVisible = ghost !== null && state.status !== "completed";
  ghostNode.setVisible(ghostVisible);
  if (ghost && ghostVisible) ghostNode.setPosition(ghost.x, ghost.y + SKYLINE_PLAYER_HEIGHT * 0.5, 0.2);

  const mover = SKYLINE_MOVING_PLATFORMS[0];
  lift.setPosition(movingPlatformCenterX(shown.t), mover.y + mover.height / 2, 0);
  for (const [id, node] of coins) {
    const spin = state.time * 2.4;
    node.setVisible(!state.collected.includes(id)).setRotation(0, spin, 0);
  }
  for (const [id, node] of checkpointNodes) node.setVisible(!state.activatedCheckpoints.includes(id)).setRotation(0, state.time * 1.5, 0);
  // Drones: a slow figure-eight bob (rotors are baked into the idol mesh).
  for (const [d, node] of droneNodes) {
    const t = state.time + d.x * 0.1;
    node.setPosition(d.x + Math.sin(t * 0.9) * 0.6, d.y + Math.sin(t * 1.8) * 0.18, d.z).setRotation(Math.sin(t * 1.8) * 0.08, Math.cos(t * 0.9) * 0.4, 0);
  }
  goal.setScale(state.status === "completed" ? 1.12 : 1);
  renderHud(state);
  publishEvidence(state);
}

function presentHero(state: GamePlatformerSnapshot, realDt: number): void {
  const frame = runnerMotion.update(state, Math.min(0.25, Math.max(0, realDt)));
  heroBeat = frame.beat;
  heroClip = frame.clip;
  heroDerived = frame.derived;
  const pose = heroPoser.update(frame, realDt);
  if (heroDriver) player.setAnimationPose?.(heroDriver.pose(pose));
}

function renderHud(state: GamePlatformerSnapshot): void {
  const flow = sim.flow;
  skylineGame.hud.set("stars", state.collected.length);
  skylineGame.hud.set("timer", flow.elapsedSeconds);
  skylineGame.hud.set("grade", Math.round(flow.flowScore));
  skylineGame.hud.set("deaths", state.deaths);
  skylineGame.hud.set("objective", objective);
  // Visible readouts are the kit HUD widgets; this is their screen-reader mirror.
  const district = districtAt(state.player.x);
  const best = sim.ghost.bestTime;
  skylineGame.hud.set("district", district.label);
  skylineGame.hud.set("best", best !== null ? `${best.toFixed(1)} s` : "none");
  const done = state.status === "completed";
  a11y.status(`${district.label}. ${state.collected.length} shards, flow ${Math.round(flow.flowScore)}, time ${flow.elapsedSeconds.toFixed(1)} seconds${best !== null ? `, best ${best.toFixed(1)}` : ""}. ${done ? `Relay complete, score ${flow.challengeScore}.` : objective}`);
}

function publishEvidence(state: GamePlatformerSnapshot): void {
  const diagnostics = app.diagnostics();
  const flow = sim.flow;
  const snapshot: SkylineRunnerEvidence = {
    framed: diagnostics.drawCalls > 0,
    state: state.status,
    frame: state.frame,
    score: state.score,
    deaths: state.deaths,
    checkpointId: state.checkpointId,
    district: districtAt(state.player.x).id,
    player: {
      x: state.player.x,
      y: state.player.y,
      vx: state.player.vx,
      vy: state.player.vy,
      grounded: state.player.grounded,
      airborne: !state.player.grounded,
      facing: state.player.facing,
      yaw: playerYawForFacing(state.player.facing)
    },
    coins: { collected: state.collected, count: state.collected.length },
    flowScore: Math.round(flow.flowScore * 10) / 10,
    flow,
    finished: state.status === "completed",
    completion: { completed: sim.completedAt !== null, finalTime: sim.completedAt },
    ghost: { bestTime: sim.ghost.bestTime, visible: sim.ghost.hasBest && state.status !== "completed" },
    leap: (() => {
      const gap = gapLeapAt(state.player);
      return { gapId: gap?.id ?? null, gapWidth: gap?.width ?? 0, longestGap: gap?.id === LONGEST_GAP.id, longestGapId: LONGEST_GAP.id };
    })(),
    feel: { landings, stumbles, frozen: feelFrozen, effectsSpawned: feel.snapshot().effectsSpawned },
    level: { act: state.activatedCheckpoints.length + 1 },
    character: {
      assetId: "skylineRunnerA",
      beat: heroBeat,
      clip: heroClip,
      animatorClip: runnerAnimator.current,
      derivedClip: heroDerived,
      driverReady: heroDriver !== undefined,
      clips: Object.keys(RUNNER_CLIPS),
      locomotionState: heroBeat
    },
    autoplay: { enabled: autoplayEnabled, loops: autoplayLoops },
    events: [...routeEvents],
    look: { id: LOOK_ID, category: looks.describe(LOOK_ID).category },
    drawCalls: diagnostics.drawCalls,
    audio: audioEvidence()
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
}

function audioEvidence(): SkylineRunnerEvidence["audio"] {
  const sound = skylineGame.sound?.evidence;
  for (const node of sound?.playingNodes ?? []) {
    if (DIRECTION_AUDIO_EVENTS.has(node.cue)) playedAudioEvents.add(node.cue);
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

