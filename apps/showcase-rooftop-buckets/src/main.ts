// Rooftop Buckets — ported onto the salvaged deterministic core.
// Single code path: every URL (including ?scene=default) boots this module;
// the former legacy/v2 dispatcher is deleted. Gameplay truth lives in the
// salvaged modules under src/gameplay/ (court spots, Rapier hoop-sim, rim
// hoop modes, the pure five-heat scoring loop, and solver-driven shot
// flight); this file is only the fresh scene, input, HUD and evidence shell
// around them. No basketball kit is used or claimed.
import { camera, game, installQaHooks, type AuraRuntimeNodeHandle } from "@aura3d/engine";
// PRD-09: mounted via the shared runtime — createGame owns mount/lifecycle,
// the sports-broadcast HUD theme, the dpad-2btn touch preset, game-sfx-core
// cues, and the juice event map (no route-local hit-stop).
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
import { assets } from "./aura-assets.route";
import { AIM_DOTS, AIM_DOT_SCALE, ATHLETE_FLOOR_OFFSET, BALL_ORIGIN_DROP, CAMERA_FOV, CAMERA_POSITION, CAMERA_TARGET, LOOK_ID, buildCrowd, buildRooftopScene, crowdAt } from "./scene";
import { dribbleBallHeight, stepAutopilot } from "./gameplay/autopilot";
import { shooterClipFor, defenderClipFor, REACTION_SECONDS } from "./gameplay/athletes";
import { COURT_SPOTS, HOOP_BASE_POSITION } from "./gameplay/court";
import { initialHoopState, updateHoop, type HoopState } from "./gameplay/rim";
import {
  calculateLaunchVelocity,
  createBallAtSpot,
  drawnBallPosition,
  predictFirstFlight,
  stepBall,
  type BallState
} from "./gameplay/shot";
import {
  advanceHeat,
  heatConfig,
  heatProgress,
  initialBuzzerState,
  initialScoreState,
  recordShotOutcome,
  stepBuzzer,
  updateClocks,
  type BuzzerState,
  type GameScoreState
} from "./gameplay/scoring";

declare global {
  interface Window {
    __aura3dGameSnapshot?: RooftopBucketsEvidence;
  }
}

interface RooftopBucketsEvidence {
  readonly framed: boolean;
  readonly state: GameScoreState["state"] | "paused-local";
  readonly heat: number;
  readonly heatName: string;
  readonly score: number;
  /** Points banked across every heat this session (the HUD SCORE widget). */
  readonly sessionScore: number;
  /** The current heat's objective progress (points, spots made, streak or gold made). */
  readonly progress: { readonly value: number; readonly target: number; readonly unit: string };
  readonly target: number;
  readonly streak: number;
  readonly onFire: boolean;
  readonly shots: number;
  readonly makes: number;
  readonly misses: number;
  readonly madeSpotIds: readonly number[];
  readonly shotClock: number;
  readonly heatTimer: number;
  readonly spot: { readonly id: number; readonly name: string; readonly points: number };
  readonly charge: { readonly power: number; readonly pitch: number; readonly charging: boolean };
  readonly ball: {
    readonly inFlight: boolean;
    readonly settled: boolean;
    readonly hasScored: boolean;
    readonly result: string | null;
    readonly position: readonly [number, number, number];
  };
  readonly lastResult: string | null;
  /** Gold-Ball Finale horn (stepBuzzer): sounding for BUZZER_SECONDS from the step the finale is decided. */
  readonly buzzer: { readonly sounding: boolean; readonly count: number };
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
  readonly evidence: unknown;
}

const CHARGE_RATE = 1.6; // power units per second, ping-pong while held

// Authored basketball poses applied over the CC_Base humanoid rig so the
// athletes hold/load/follow-through the ball and guard the paint rather than
// remaining in bind T-pose.
const inputOptions = {
  actions: {
    spotLeft: ["KeyA", "ArrowLeft"],
    spotRight: ["KeyD", "ArrowRight"],
    aimUp: ["KeyW", "ArrowUp"],
    aimDown: ["KeyS", "ArrowDown"],
    shoot: ["Space"],
    pause: ["KeyP"],
    reset: ["KeyR"]
  },
  bufferMs: 100
} as const;

const routeEvents = game.eventLog({ label: "rooftop buckets events", maxEvents: 18 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:score", label: "score", source: "app-state", valuePath: "appState.score", format: "number", a11yLabel: "score" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

let latestSnapshot: RooftopBucketsEvidence | undefined;

// ------------------------------------------------------------ game state ----
let scoreState: GameScoreState = initialScoreState(1);
let buzzerState: BuzzerState = initialBuzzerState();
let hoopState: HoopState = initialHoopState(1);
let spotIndex = 1;
let ballState: BallState = createBallAtSpot(COURT_SPOTS[spotIndex]!, false);
let charge = { power: 0, pitch: 0, charging: false, direction: 1 };
let paused = false;
let elapsed = 0;
let frameCounter = 0;
let objective = heatObjective();
let aimCacheKey = "";
let aimPoints: readonly { readonly x: number; readonly y: number; readonly z: number }[] = [];
let lastShooterPoseKey = "";
/** Seconds left on the shooter's celebrate/disappointment reaction after a settled shot. */
let reactionTimer = 0;
let reactionMade = false;
let flightTime = 0;
/** Points from heats already cleared; the HUD shows banked + current heat. */
let bankedScore = 0;
/** Seconds the parked ball has been held since the last reaction (autopilot pacing). */
let autopilotHeld = 0;
/** Dribble phase clock for the parked ball. */
let dribbleClock = 0;
let lastBallGold = false;
let lastDefenderPoseKey = "";
let lastHudSignature = "";
let cachedDrawCalls = 0;
let cachedEvidenceKey = "";
let cachedRuntimeEvidence: unknown = null;

function heatObjective(): string {
  const config = heatConfig(scoreState.heat);
  return `Heat ${config.heat} — ${config.name}: ${config.objective}. Hold Space to charge, release to shoot.`;
}

const bucketsGame = createGame({
  id: "rooftop-buckets",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildRooftopScene(COURT_SPOTS[spotIndex]!),
  input: inputOptions,
  hud: {
    theme: "sports-broadcast",
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "SCORE" },
      { id: "clock", kind: "timer", anchor: "top-right", label: "SHOT CLOCK" },
      { id: "heat", kind: "prompt", anchor: "top", label: "HEAT" },
      { id: "charge", kind: "meter", anchor: "bottom", label: "CHARGE" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" }
    ]
  },
  touch: {
    preset: "dpad-2btn",
    bindings: { left: "spotLeft", right: "spotRight", dash: "aimDown", jump: "aimUp", attack: "shoot" }
  },
  sound: {
    cues: {
      bounce: { id: "bounce", asset: { url: sfxUrl("impact.wood.light.00") }, volume: 0.5 },
      rim: { id: "rim", asset: { url: sfxUrl("impact.wood.medium.00") }, volume: 0.6 },
      swish: { id: "swish", asset: { url: sfxUrl("pickup.coin.00") }, volume: 0.8 },
      crowd: { id: "crowd", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.7 },
      buzzer: { id: "buzzer", asset: { url: sfxUrl("stinger.alarm.00") }, volume: 0.6 },
      bed: { id: "bed", asset: { url: sfxUrl("ambience.interior-hum") }, volume: 0.25, loop: true }
    }
  },
  juice: {
    swish: { flash: { color: "#ffd24d", peak: 0.18, ms: 220 }, punch: { fovDeg: 1.5, ms: 200 }, rumble: { weak: 0.4, ms: 160 } },
    rim: { shake: 0.12, rumble: { weak: 0.3, ms: 100 } },
    "game-over": { flash: { color: "#d88791", peak: 0.3, ms: 400 }, vignette: { amount: 0.6, ms: 900 } }
  },
  evidence: {
    schema: 1,
    sections: { rooftopBuckets: () => latestSnapshot ?? { status: "unbound" } }
  }
});
const app = bucketsGame.app;
if (!bucketsGame.input) throw new Error("rooftop-buckets failed to create runtime-owned input.");
const input = bucketsGame.input;
bucketsGame.start();
void bucketsGame.sound?.cue("bed");

const streetBallNode: AuraRuntimeNodeHandle = app.nodes.require("ball");
const goldBallNode: AuraRuntimeNodeHandle = app.nodes.require("gold-ball");
/** The drawn ball: the textured streetball GLB, or the untextured gold sphere in heat 5. */
let ballNode: AuraRuntimeNodeHandle = streetBallNode;
/** The gold sphere's origin is its centre; the GLB's is its bottom. */
let ballDrop = BALL_ORIGIN_DROP;
const shooterNode: AuraRuntimeNodeHandle = app.nodes.require("shooter");
const defenderNode: AuraRuntimeNodeHandle = app.nodes.require("defender");
const aimNodes: AuraRuntimeNodeHandle[] = Array.from({ length: AIM_DOTS }, (_, i) => app.nodes.require(`aim-dot-${i}`));
const hudRoot = createHud();
const crowdBodiesNode: AuraRuntimeNodeHandle = app.nodes.require("crowd-bodies");
const crowdHeadsNode: AuraRuntimeNodeHandle = app.nodes.require("crowd-heads");
const crowd = buildCrowd();
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let crowdClock = 0;

const DIRECTION_AUDIO_EVENTS = new Set(["bounce", "rim", "swish", "crowd", "bed"]);
const requestedAudioEvents = new Set<string>(["bed"]);
const playedAudioEvents = new Set<string>();

function cueDirectionEvent(event: "bounce" | "rim" | "swish" | "crowd"): void {
  requestedAudioEvents.add(event);
  void bucketsGame.sound?.cue(event);
}

app.camera?.use(
  camera.rigs.static({
    position: [...CAMERA_POSITION],
    target: [...CAMERA_TARGET],
    fov: CAMERA_FOV
  })
);

const rooftopParams = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(rooftopParams) || rooftopParams.get("autorun") === "1";

// Dribble, gather, release (gameplay/autopilot.ts). Releasing on the step the ball was
// re-spotted kept the ball in the air or at the rim almost all the time and left the
// shooter clamped in the jump-shot pose with empty hands between shots.
function runRooftopAutopilot(dt: number): void {
  if (!autoplayEnabled || ballState.inFlight || scoreState.state !== "playing") return;
  const spot = COURT_SPOTS[spotIndex]!;
  if (scoreState.madeSpotIds.includes(spot.id)) {
    spotIndex = (spotIndex + 1) % COURT_SPOTS.length;
    resetBallToSpot();
  }
  const step = stepAutopilot(autopilotHeld, reactionTimer, dt);
  autopilotHeld = step.heldSeconds;
  const sweet = COURT_SPOTS[spotIndex]!.sweetPower;
  if (step.action === "gather") charge = { power: sweet * step.gather, pitch: 0, charging: true, direction: 1 };
  if (step.action === "release") {
    releaseShot(sweet, 0);
    charge = { power: 0, pitch: 0, charging: false, direction: 1 };
    autopilotHeld = 0;
  }
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

let qaReady = false;
installQaHooks("rooftop-buckets", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) stepGame(1 / 60);
    syncNodes();
    renderHud();
    publishEvidence();
  },
  reset: () => {
    fullReset();
    syncNodes();
    renderHud();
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

app.onFrame(({ dt: rawDt }) => {
  input.update(rawDt);
  frameCounter += 1;
  const dt = Math.min(Math.max(rawDt, 0), 0.1);
  if (input.pressed("reset")) fullReset();
  if (input.pressed("pause")) {
    paused = !paused;
    routeEvents.push({ type: paused ? "pause" : "resume", label: paused ? "pause" : "resume" });
  }
  if (!paused && dt > 0) stepGame(dt);
  if (!paused && !reducedMotion) {
    crowdClock += dt;
    const pose = crowdAt(crowd, crowdClock);
    crowdBodiesNode.setInstances(pose.bodies, crowd.shirts);
    crowdHeadsNode.setInstances(pose.heads, crowd.skins);
  }
  syncNodes();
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

syncNodes();
renderHud();
publishEvidence();
void bucketsGame.ready().then(() => {
  qaReady = true;
  publishEvidence();
});

// ------------------------------------------------------------- game flow ----

const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => scoreState.state === "victory" || scoreState.state === "game-over",
  restartDelay: 2.5,
  onRestart: fullReset
});

function stepGame(dt: number): void {
  autoplayHarness.enabled = autoplayEnabled;
  const terminal = scoreState.state === "victory" || scoreState.state === "game-over";
  if (terminal && autoplayEnabled) {
    buzzerState = stepBuzzer(buzzerState, scoreState.heat, false, false, dt).buzzer;
    autoplayHarness.tick(1 / 60);
    return;
  }
  elapsed += dt;
  reactionTimer = Math.max(0, reactionTimer - dt);
  flightTime = ballState.inFlight ? flightTime + dt : 0;
  const spot = COURT_SPOTS[spotIndex]!;

  if (!ballState.inFlight && !charge.charging) dribbleClock += dt;
  if (!ballState.inFlight && scoreState.state === "playing") {
    if (autoplayEnabled) runRooftopAutopilot(dt);
    if (input.pressed("spotLeft")) changeSpot(-1);
    if (input.pressed("spotRight")) changeSpot(1);
    if (input.held("aimUp")) charge.pitch = Math.min(1, charge.pitch + dt * 1.4);
    if (input.held("aimDown")) charge.pitch = Math.max(-1, charge.pitch - dt * 1.4);

    if (input.pressed("shoot")) {
      charge = { power: 0, pitch: charge.pitch, charging: true, direction: 1 };
    }
    if (charge.charging && input.held("shoot")) {
      charge.power += charge.direction * dt * CHARGE_RATE;
      if (charge.power >= 1) { charge.power = 1; charge.direction = -1; }
      else if (charge.power <= 0) { charge.power = 0; charge.direction = 1; }
    }
    if (charge.charging && input.released("shoot")) {
      releaseShot(charge.power, charge.pitch);
      charge.charging = false;
    }
  }

  if (scoreState.state === "heat-cleared") {
    bankedScore += scoreState.score;
    scoreState = advanceHeat(scoreState);
    if (scoreState.heat === 2) spotIndex = 0;
    hoopState = initialHoopState(scoreState.heat);
    routeEvents.push({ type: "heat-advance", label: `heat:${scoreState.heat}`, severity: "success" });
    cueDirectionEvent("crowd");
    objective = heatObjective();
    resetBallToSpot();
  }

  hoopState = updateHoop(hoopState, scoreState.heat, elapsed, COURT_SPOTS[spotIndex]!.x);

  let goldScoredNow = false;
  if (ballState.inFlight) {
    const hadScored = ballState.hasScored;
    const { ball: next, events } = stepBall(ballState, hoopState, dt);
    ballState = next;
    if (events.clankedRim) {
      cueDirectionEvent("rim");
      bucketsGame.juice.fire("rim");
      routeEvents.push({ type: "rim", label: "rim" });
    }
    if (events.thuddedBoard) routeEvents.push({ type: "board", label: "board" });
    goldScoredNow = ballState.isGold && !hadScored && ballState.hasScored;
    if (events.swishedNet && !hadScored && ballState.hasScored) {
      cueDirectionEvent("swish");
      bucketsGame.juice.fire("swish");
    }
    if (events.settled) settleShot();
  }

  const heatBeforeClock = scoreState.heat;
  const { state: clockNext, event: clockEvent } = updateClocks(scoreState, dt, ballState.inFlight);
  scoreState = clockNext;
  const buzzerStep = stepBuzzer(buzzerState, heatBeforeClock, goldScoredNow, clockEvent.isGameOver || clockEvent.isGoldWin, dt);
  buzzerState = buzzerStep.buzzer;
  if (buzzerStep.fired) {
    void bucketsGame.sound?.cue("buzzer");
    routeEvents.push({ type: "buzzer", label: "buzzer" });
  }
  if (clockEvent.isClockViolation) {
    routeEvents.push({ type: "violation", label: "shot-clock violation", severity: "warning" });
    objective = "Shot-clock violation. Ball re-spotted — shoot sooner.";
    if (scoreState.state === "playing") resetBallToSpot();
  }
  if (clockEvent.isGameOver) onTerminal(false);
  if (clockEvent.isGoldWin) onTerminal(true);
  if (clockEvent.isHeatCleared) objective = heatObjective();
  void spot;
}

function changeSpot(delta: number): void {
  spotIndex = Math.max(0, Math.min(COURT_SPOTS.length - 1, spotIndex + delta));
  resetBallToSpot();
  routeEvents.push({ type: "spot", label: `spot:${COURT_SPOTS[spotIndex]!.id}` });
}

function releaseShot(power: number, pitch: number): void {
  if (ballState.inFlight || scoreState.state !== "playing") return;
  const spot = COURT_SPOTS[spotIndex]!;
  const vel = calculateLaunchVelocity(spot, power, pitch, hoopState);
  ballState = { ...ballState, vx: vel.vx, vy: vel.vy, vz: vel.vz, inFlight: true, settled: false, flightTimer: 0 };
  routeEvents.push({ type: "release", label: `release:${spot.id}` });
}

function settleShot(): void {
  const spot = COURT_SPOTS[spotIndex]!;
  const { state: next, event } = recordShotOutcome(
    scoreState,
    ballState.result ?? "brick",
    spot.points,
    scoreState.heat === 5,
    spot.id
  );
  scoreState = next;
  routeEvents.push({
    type: ballState.result ?? "brick",
    label: `${ballState.result ?? "brick"}:+${event.pointsEarned}`,
    severity: event.pointsEarned > 0 ? "success" : "info"
  });
  reactionTimer = REACTION_SECONDS;
  reactionMade = event.pointsEarned > 0;
  if (event.pointsEarned > 0) {
    objective = `${ballState.result} — +${event.pointsEarned}. ${heatObjective()}`;
    if (event.isFireIgnited) objective = `On fire! Makes pay double. ${heatObjective()}`;
  } else {
    cueDirectionEvent("bounce");
    objective = `Miss (${ballState.result ?? "brick"}). ${heatObjective()}`;
  }
  if (event.isGoldWin) onTerminal(true);
  else if (event.isGameOver) onTerminal(false);
  else if (scoreState.state === "playing") resetBallToSpot();
}

function onTerminal(won: boolean): void {
  objective = won
    ? "Victory — all five heats cleared. Press R to run it back."
    : "Game over. Press R to reset the session.";
  routeEvents.push({ type: won ? "victory" : "game-over", label: won ? "victory" : "game-over", severity: won ? "success" : "warning" });
  if (won) cueDirectionEvent("crowd");
  else bucketsGame.juice.fire("game-over");
}

function resetBallToSpot(): void {
  ballState = createBallAtSpot(COURT_SPOTS[spotIndex]!, scoreState.heat === 5);
  charge = { power: 0, pitch: charge.pitch, charging: false, direction: 1 };
  aimCacheKey = "";
}

function fullReset(): void {
  scoreState = initialScoreState(1);
  buzzerState = initialBuzzerState();
  hoopState = initialHoopState(1);
  spotIndex = 1;
  elapsed = 0;
  paused = false;
  charge = { power: 0, pitch: 0, charging: false, direction: 1 };
  objective = heatObjective();
  reactionTimer = 0;
  flightTime = 0;
  bankedScore = 0;
  autopilotHeld = 0;
  dribbleClock = 0;
  resetBallToSpot();
  routeEvents.push({ type: "reset", label: "reset" });
}

// ------------------------------------------------------------------ scene ----

function syncNodes(): void {
  const spot = COURT_SPOTS[spotIndex]!;
  const dx = HOOP_BASE_POSITION.x - spot.x;
  const dz = HOOP_BASE_POSITION.z - spot.z;
  const dist = Math.hypot(dx, dz) || 1;
  const nx = dx / dist;
  const nz = dz / dist;
  // Local +Z is the character's forward axis; Math.atan2(dx, dz) rotates +Z
  // to face the hoop (Math.PI at the free-throw line).
  const yaw = Math.atan2(dx, dz);
  shooterNode.setPosition(spot.x, ATHLETE_FLOOR_OFFSET, spot.z).setRotation(0, yaw, 0);

  const shooter = shooterClipFor({
    inFlight: ballState.inFlight,
    flightTime,
    charging: charge.charging,
    reactionTimer,
    reactionMade,
    terminal: scoreState.state === "victory" ? "victory" : scoreState.state === "game-over" ? "game-over" : null
  });
  if (shooter.clip !== lastShooterPoseKey) {
    lastShooterPoseKey = shooter.clip;
    shooterNode.play?.(shooter.clip, { loop: shooter.loop, speed: 1 });
  }
  if (ballState.isGold !== lastBallGold) {
    lastBallGold = ballState.isGold;
    const hidden = ballState.isGold ? streetBallNode : goldBallNode;
    hidden.setVisible(false).setPosition(0, -50, 0);
    ballNode = ballState.isGold ? goldBallNode : streetBallNode;
    ballNode.setVisible(true);
    ballDrop = ballState.isGold ? 0 : BALL_ORIGIN_DROP;
  }

  // Launched: follow the Rapier solver (the GLB origin is the ball's bottom, so drop by
  // the radius). Gathering: rise in both hands to the release point. Otherwise the
  // ball is dribbled off the deck at the shooter's right hand, so it is never still.
  if (ballState.inFlight) {
    const [bx, by, bz] = drawnBallPosition(ballState);
    ballNode.setPosition(bx, by - ballDrop, bz);
  } else if (charge.charging) {
    const handLift = 0.14 + charge.power * 0.22;
    ballNode.setPosition(spot.x + nx * 0.26, 1.38 + handLift - ballDrop, spot.z + nz * 0.26);
  } else {
    // Right of a shooter facing (nx, nz) is (-nz, nx).
    const rx = -nz;
    const rz = nx;
    ballNode.setPosition(spot.x + nx * 0.34 + rx * 0.26, dribbleBallHeight(dribbleClock) - ballDrop, spot.z + nz * 0.34 + rz * 0.26);
  }

  // Show the perimeter defender actively contesting in Heat 3 (hide in open shooting heats).
  if (hoopState.defenderActive) {
    const defX = hoopState.defenderX;
    const defY = ATHLETE_FLOOR_OFFSET + Math.max(0, hoopState.defenderY - 0.9);
    const defZ = hoopState.defenderZ;
    const defYaw = Math.atan2(spot.x - defX, spot.z - defZ);
    defenderNode.setVisible(true).setPosition(defX, defY, defZ).setRotation(0, defYaw, 0);
    const defender = defenderClipFor(hoopState.defenderTelegraph, ballState.inFlight);
    if (defender.clip !== lastDefenderPoseKey) {
      lastDefenderPoseKey = defender.clip;
      defenderNode.play?.(defender.clip, { loop: defender.loop, speed: 1 });
    }
  } else {
    defenderNode.setVisible(false);
  }

  syncAimGuide();
}

function syncAimGuide(): void {
  if (ballState.inFlight || scoreState.state !== "playing") {
    aimNodes.forEach((node) => node.setVisible(false));
    return;
  }
  const spot = COURT_SPOTS[spotIndex]!;
  const power = charge.charging ? charge.power : spot.sweetPower;
  const key = `${spotIndex}|${Math.round(power * 50)}|${Math.round(charge.pitch * 20)}|${scoreState.heat}`;
  if (key !== aimCacheKey) {
    aimCacheKey = key;
    aimPoints = predictFirstFlight(spot, power, charge.pitch, hoopState, 48, 8);
  }
  aimNodes.forEach((node, i) => {
    const point = aimPoints[i + 1];
    if (!point) {
      node.setVisible(false);
      return;
    }
    node.setVisible(true).setPosition(point.x, point.y - BALL_ORIGIN_DROP * AIM_DOT_SCALE, point.z);
  });
}

// -------------------------------------------------------------------- HUD ----

// The kit widgets (declared in the createGame `hud` option) are the only visible HUD. This element is the screen-reader
// mirror of the same state: visually hidden, never drawn over the kit's top-left score widget.
function createHud(): HTMLElement {
  const root = document.createElement("aside");
  root.id = "rooftop-buckets-hud";
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  root.style.cssText = [
    "position:absolute",
    "width:1px",
    "height:1px",
    "padding:0",
    "margin:-1px",
    "overflow:hidden",
    "clip:rect(0 0 0 0)",
    "white-space:nowrap",
    "border:0"
  ].join(";");
  document.body.append(root);
  return root;
}

function renderHud(): void {
  const spot = COURT_SPOTS[spotIndex]!;
  const clockCeil = Math.max(0, Math.ceil(scoreState.shotClock));
  const clockTenth = Math.max(0, Math.round(scoreState.shotClock * 5) / 5).toFixed(1);
  const heatCeil = Math.max(0, Math.ceil(scoreState.heatTimer));
  const chargePct = Math.round(charge.power * 100);
  const progress = heatProgress(scoreState);
  const sessionScore = bankedScore + scoreState.score;
  const sig = `${sessionScore}|${progress.value}|${scoreState.heat}|${scoreState.score}|${scoreState.target}|${scoreState.streak}|${scoreState.onFire}|${spot.id}|${scoreState.makes}|${scoreState.misses}|${clockTenth}|${heatCeil}|${chargePct}|${paused}|${objective}`;
  if (sig === lastHudSignature) return;
  lastHudSignature = sig;

  // SCORE is the session total; the per-heat objective progress sits in the objective line.
  bucketsGame.hud.set("score", sessionScore);
  bucketsGame.hud.set("clock", clockCeil);
  bucketsGame.hud.set("heat", `HEAT ${scoreState.heat}`);
  bucketsGame.hud.set("charge", chargePct);
  bucketsGame.hud.set("objective", `${paused ? "Paused. " : ""}${objective}  ${progress.value}/${progress.target} ${progress.unit}${scoreState.onFire ? "  ON FIRE" : ""}`);
  hudRoot.textContent = `Rooftop Buckets. Heat ${scoreState.heat} ${heatConfig(scoreState.heat).name}. Session score ${sessionScore}. Heat progress ${progress.value} of ${progress.target} ${progress.unit}. Streak ${scoreState.streak}${scoreState.onFire ? ", on fire" : ""}. ${spot.name}. Makes ${scoreState.makes}, misses ${scoreState.misses}. Shot clock ${clockCeil} seconds, heat ${heatCeil} seconds. ${paused ? "Paused. " : ""}${objective}`;
}

// --------------------------------------------------------------- evidence ----

function publishEvidence(): void {
  const spot = COURT_SPOTS[spotIndex]!;
  const eventLabels = routeEvents.events().map((event: { readonly label: string }) => event.label);
  const evKey = `${scoreState.score}|${objective}|${eventLabels.length}|${eventLabels[eventLabels.length - 1] ?? ""}`;
  if (evKey !== cachedEvidenceKey || cachedRuntimeEvidence === null) {
    cachedEvidenceKey = evKey;
    cachedRuntimeEvidence = app.evidence({
      input,
      events: routeEvents,
      hud: hudBindings,
      appState: {
        score: scoreState.score,
        objective,
        events: eventLabels
      },
      assets: {
        typedAssets: Object.keys(assets).length,
        missingAssets: []
      },
      source: { expectsGame: true }
    });
  }
  if (cachedDrawCalls === 0 || frameCounter % 15 === 0) {
    cachedDrawCalls = app.diagnostics().drawCalls;
  }
  const snapshot: RooftopBucketsEvidence = {
    framed: cachedDrawCalls > 0,
    state: paused ? "paused-local" : scoreState.state,
    heat: scoreState.heat,
    heatName: heatConfig(scoreState.heat).name,
    score: scoreState.score,
    sessionScore: bankedScore + scoreState.score,
    progress: heatProgress(scoreState),
    target: scoreState.target,
    streak: scoreState.streak,
    onFire: scoreState.onFire,
    shots: scoreState.makes + scoreState.misses,
    makes: scoreState.makes,
    misses: scoreState.misses,
    madeSpotIds: scoreState.madeSpotIds,
    shotClock: scoreState.shotClock,
    heatTimer: scoreState.heatTimer,
    spot: { id: spot.id, name: spot.name, points: spot.points },
    charge: { power: charge.power, pitch: charge.pitch, charging: charge.charging },
    ball: {
      inFlight: ballState.inFlight,
      settled: ballState.settled,
      hasScored: ballState.hasScored,
      result: ballState.result,
      position: [ballState.x, ballState.y, ballState.z]
    },
    lastResult: scoreState.lastShotResult,
    buzzer: { sounding: buzzerState.sounding, count: buzzerState.count },
    events: eventLabels,
    look: { id: LOOK_ID, category: "outdoor" },
    drawCalls: cachedDrawCalls,
    audio: audioEvidence(),
    evidence: cachedRuntimeEvidence
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
}

function audioEvidence(): RooftopBucketsEvidence["audio"] {
  const sound = bucketsGame.sound?.evidence;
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

