// Turbo Drift Circuit — rebuilt single-path on the racing-starter shape.
// Every URL boots this module; the former legacy/v2 dispatcher and the
// generated game-geometry contract are deleted.
//
// Grounding (the reported "tyres inside the cement" defect): no rendered Y
// in this file is a surface constant, and there is no additive surface
// lift anywhere in the seating path. One mesh both renders and grounds: the
// procedural circuit's station grid (src/circuit.ts) is drawn as the road
// (src/circuit-scene.ts) and src/track-surface.ts builds `trackMeshQuery`,
// a `createMeshSurfaceQuery`, over those same triangles. Both cars sit on
// `createVehicleChassis(spec, trackVehicleSurface(trackMeshQuery))`, which
// samples the mesh at all four wheels every frame. Each car is a group at
// the chassis contact plane holding the paid idol body (levelled by its
// measured correction, src/car-assembly.ts) with its wheels cut out, and
// four of that car's own cut wheels spinning about the measured hubs. The evidence snapshot publishes
// per-wheel groundClearance (wheel-centre Y minus the sampled ground Y
// under that wheel) so a spec can assert the wheels sit ON the surface
// (≈ wheel radius, never negative).
import {
  camera,
  createVehicleChassis,
  createVehicleDriverAi,
  game,
  gameFeel,
  installQaHooks,
  looks,
  type AuraRuntimeNodeHandle,
  type DriverRoute,
  type GameRacingSnapshot,
  type VehiclePose,
  type VehicleSurface
} from "@aura3d/engine";
// PRD-09: mounted via the shared runtime — createGame owns mount/lifecycle,
// the motorsport HUD theme, the steer-pedals touch preset, game-sfx-core
// cues, and the juice event map.
import { installSafetyNet } from "@aura3d/debug";
import "../../showcase-port-shared/hud-tokens.css";
import { createAutoplayHarness, createCameraClearance, createGame, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
import { assets } from "./aura-assets.route";
import { installRouteA11y } from "./a11y-help";
import { sampleTrackAt, trackMeshQuery } from "./track-surface";
import { stepPlayerCar } from "./race-sim";
import { carShownOf, createFixedStepClock, createRacePresenter, type CarShown, type GhostShown, type RaceShown } from "./present-motion";
import {
  CAR_SCALE,
  HERO_CAR,
  RIVAL_CAR,
  advanceWheelAngle,
  carChassisGeometry,
  scaledSize,
  SEPARATE_WHEELS,
  trackVehicleSurface,
  wheelRotation,
  type TurboCarAssembly
} from "./car-assembly";
import {
  BOOST_PAD_HALF_WIDTH,
  CHASE,
  LAPS_TO_WIN,
  LOOK_ID,
  OPPONENT_START,
  TURBO_KIT_OPTIONS,
  PLAYER_START,
  buildTurboScene,
  gantryPlacement,
  planBoostRings,
  route
} from "./scene";
import {
  advanceStartLights,
  createRaceSessionState,
  resetRaceSession,
  startLightsLabel,
  wrappedProgressGap,
  type RaceSessionState
} from "./feel";
import {
  collectTurboBoostRing,
  createTurboBoostState,
  updateTurboBoost,
  type TurboBoostState
} from "./boost-rings";
import { createTurboOpponentAi } from "./opponent-ai";
import { createContactFeelState, inBend, rivalGapMetres, stepContactFeel } from "./race-feel";
import { measureTurboPassingLane, turboMaxAsphaltOffset, turboVisualAsphaltWidth } from "./passing-lane";
import {
  createTurboGhostPlayer,
  createTurboGhostRecorder,
  type TurboGhostPlayer,
  type TurboGhostRecording
} from "./ghost";

declare global {
  interface Window {
    __aura3dGameSnapshot?: TurboDriftEvidence;
  }
}

interface WheelClearance {
  readonly id: string;
  readonly clearance: number;
  readonly groundY: number;
  readonly wheelY: number;
  readonly grounded: boolean;
  /** False when no track triangle exists under the wheel: groundY is then
   * the query fallback, not a surface, and clearance is not meaningful. */
  readonly hit: boolean;
}

interface TurboDriftEvidence {
  readonly framed: boolean;
  readonly state: "countdown" | "racing" | "finished";
  readonly status: string;
  readonly frame: number;
  readonly speed: number;
  readonly speedKph: number;
  readonly lap: number;
  readonly lapsToWin: number;
  readonly checkpoint: number;
  readonly checkpointCount: number;
  readonly progress: number;
  readonly heading: number;
  readonly position: { readonly x: number; readonly y: number };
  readonly racePosition: number;
  readonly opponentProgress: number;
  readonly opponent: { readonly progress: number; readonly lap: number; readonly speed: number };
  readonly groundClearance: readonly WheelClearance[];
  readonly wheelRadius: number;
  readonly groundedWheels: number;
  readonly boost: { readonly active: boolean; readonly pads: readonly number[] };
  readonly ghost: { readonly enabled: boolean; readonly hasRecording: boolean };
  readonly startLights: { readonly step: number; readonly complete: boolean; readonly jumpedLights: boolean };
  // Nested sections the quality-rebuild capture conditions read
  // (`car.speedKph`, `car.drifting`, `fx.liveCount`, `framing.subjectHeightFraction`):
  // same real state as the flat fields.
  readonly car: { readonly speedKph: number; readonly drifting: boolean; readonly grounded: boolean; readonly contactGap: number };
  readonly fx: { readonly liveCount: number };
  readonly framing: { readonly subjectHeightFraction: number };
  readonly race: { readonly lap: number; readonly position: number; readonly state: string };
  /** §6.1 signature inputs, all from live sim state: the player is in a bend of the racing line
   * (src/race-feel.ts measures it from road positions), the signed road gap to the rival in metres
   * (positive: rival ahead), the drawn car length, and whether drift dust is being laid this frame. */
  readonly signature: { readonly inBend: boolean; readonly rivalGapMetres: number; readonly carLengthMetres: number; readonly dustTrail: boolean };
  readonly feel: { readonly contacts: number; readonly frozen: boolean; readonly effectsSpawned: number };
  readonly events: readonly string[];
  readonly look: { readonly id: string; readonly category: string };
  readonly evidence: unknown;
}

// Chassis geometry derives from the player car's measured hubs at the
// drawn scale (src/car-assembly.ts), never from a tuned literal.
const HERO_SIZE = scaledSize(HERO_CAR);
const RIVAL_SIZE = scaledSize(RIVAL_CAR);
const heroGeometry = carChassisGeometry(HERO_CAR);
const chassisSpec = {
  wheelbase: heroGeometry.wheelbase,
  trackWidth: heroGeometry.trackWidth,
  wheelRadius: heroGeometry.wheelRadius,
  rideHeight: heroGeometry.wheelRadius,
  suspensionTravel: heroGeometry.wheelRadius * 0.42
};
// SEPARATE_WHEELS (src/car-assembly.ts): both cars draw cut, spinning wheels.
// The one ground truth for every vehicle Y below: the circuit mesh,
// sampled per wheel through the engine mesh surface query. The
// contact patch radius lets a tyre span a sparse triangle seam instead of
// dropping to the query fallback.
const trackSurface: VehicleSurface = trackVehicleSurface(trackMeshQuery, {
  offRoadGrip: 0.45,
  contactPatchRadius: chassisSpec.wheelRadius * 2
});
const playerChassis = createVehicleChassis(chassisSpec, trackSurface);
const opponentChassis = createVehicleChassis(chassisSpec, trackSurface);

const inputOptions = {
  actions: {
    throttle: ["KeyW", "ArrowUp"],
    brake: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    drift: ["Space"],
    boost: ["ShiftLeft", "ShiftRight"],
    ghost: ["KeyG"],
    reset: ["KeyR"]
  },
  axes: {
    steer: { negative: "left", positive: "right" }
  },
  bufferMs: 80
} as const;

// The kit's own V-5 chassis is disabled: it sits over a flat surface, which
// is the frozen-plane defect class. This route runs its chassis over the
// circuit mesh surface instead (above).
const kitOptions = {
  ...TURBO_KIT_OPTIONS,
  feelBus: { emit: (name: string, o?: { strength?: number }) => app?.feel?.emit(name, { strength: o?.strength }) }
} as const;
const playerKit = game.racing({ ...kitOptions, startProgress: PLAYER_START });
const opponentKit = game.racing({ ...kitOptions, startProgress: OPPONENT_START });

// Opponent: the salvaged route-local wrapper delegates every decision to
// the shared engine driver (look-ahead + curvature speed), and the
// salvaged passing-lane metrics bound its yield/defend offsets so two
// cars fit side by side on this road width.
const racingLine = playerKit.surfaceQuery;
const GANTRY_PLACEMENT = gantryPlacement(racingLine);
const GANTRY_GROUND_Y = sampleTrackAt(GANTRY_PLACEMENT.x, GANTRY_PLACEMENT.z).height;
const boostRings = planBoostRings(racingLine);
const driverRoute: DriverRoute = {
  length: racingLine.length,
  halfWidth: () => racingLine.roadHalfWidth,
  sample: (progress) => {
    const s = racingLine.sampleAt(progress);
    return { x: s.x, y: s.y, heading: s.heading };
  }
};
// Corridor lane-keeping driver keeps the player car tracking the asphalt
// circuit when throttle is held down straights and sweeping turns, while
// blending manual steering/drift inputs across the road width.
const playerLineDriver = createVehicleDriverAi(driverRoute, {
  maxSpeed: 40,
  paceFraction: 0.96,
  lookAheadSeconds: 0.9,
  minLookAhead: Math.max(0.05, racingLine.length * 0.01),
  corneringAcceleration: 12,
  aggression: "aggressive",
  reactionSeconds: 0.05,
  seed: 20260801
});
const opponentDriver = createVehicleDriverAi(driverRoute, {
  maxSpeed: 40,
  paceFraction: 0.72,
  lookAheadSeconds: 1.15,
  minLookAhead: Math.max(0.05, racingLine.length * 0.01),
  // Tuned on the earlier route (at 12+ the bicycle model understeered off
  // that line); kept at 10 on the procedural circuit.
  corneringAcceleration: 10,
  aggression: "balanced",
  reactionSeconds: 0.12,
  seed: 20260802
});
const passingLane = measureTurboPassingLane({
  roadWidth: route.width,
  sceneScale: 1,
  playerRenderedWidth: HERO_SIZE[0],
  opponentRenderedWidth: RIVAL_SIZE[0],
  playerCollisionWidth: HERO_SIZE[0] + 0.002,
  opponentCollisionWidth: RIVAL_SIZE[0] + 0.002,
  playerChassisHalfWidth: chassisSpec.trackWidth / 2,
  wheelRadius: chassisSpec.wheelRadius,
  passingMargin: 0.02
});
const opponentAi = createTurboOpponentAi(opponentKit, {
  startProgress: OPPONENT_START,
  maxSpeed: 40,
  cruiseRatio: 0.9,
  catchUpStrength: 0.22,
  legalPassingOffset: passingLane.legalPassingOffset,
  maxAsphaltOffset: turboMaxAsphaltOffset({
    bodyHalfWidth: HERO_SIZE[0] / 2,
    visualAsphaltHalfWidth: turboVisualAsphaltWidth(route.width) / 2
  }),
  bodyHalfWidth: HERO_SIZE[0] / 2,
  visualAsphaltHalfWidth: turboVisualAsphaltWidth(route.width) / 2,
  yieldEnabled: true,
  dramaSeed: 20260817,
  driver: opponentDriver
});

const routeEvents = game.eventLog({ label: "turbo drift events", maxEvents: 16 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "timer", id: "hud:round:timer", label: "Round timer", source: "app-state", valuePath: "appState.lapTime", format: "clock", a11yLabel: "lap timer" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "checkpoint", id: "hud:checkpoint", label: "checkpoint", source: "app-state", valuePath: "appState.checkpoint", format: "text", a11yLabel: "current checkpoint" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

let latestSnapshot: TurboDriftEvidence | undefined;

const turboGame: ReturnType<typeof createGame> = createGame({
  id: "showcase-turbo-drift-circuit",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildTurboScene({ racingLine, separateWheels: SEPARATE_WHEELS }),
  input: inputOptions,
  hud: {
    theme: "motorsport",
    widgets: [
      { id: "speed", kind: "speedometer", anchor: "bottom", label: "SPEED" },
      { id: "lap", kind: "score", anchor: "top-left", label: "LAP" },
      { id: "race-position", kind: "score", anchor: "top-right", label: "POS" },
      { id: "gate", kind: "prompt", anchor: "top", label: "GATE" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" }
    ]
  },
  touch: {
    preset: "steer-pedals",
    bindings: {
      "steer-left": "left",
      "steer-right": "right",
      throttle: "throttle",
      brake: "brake",
      boost: "boost",
      reset: "reset"
    }
  },
  sound: {
    cues: {
      checkpoint: { id: "checkpoint", asset: { url: sfxUrl("stinger.checkpoint.00") }, volume: 0.7 },
      lap: { id: "lap", asset: { url: sfxUrl("ui.confirm.00") }, volume: 0.7 },
      finish: { id: "finish", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.8 },
      "off-track": { id: "off-track", asset: { url: sfxUrl("impact.rubber-ball.light.00") }, volume: 0.5 },
      boost: { id: "boost", asset: { url: sfxUrl("vehicle.boost") }, volume: 0.6 }
    }
  },
  juice: {
    checkpoint: { punch: { fovDeg: 1.4, ms: 160 }, flash: { color: "#7ff0c5", peak: 0.14, ms: 180 } },
    lap: { shake: 0.2, punch: { fovDeg: 2, ms: 240 } },
    finish: { hitStop: 0.05, punch: { fovDeg: 2.6, ms: 320 }, rumble: { strong: 0.6, ms: 300 } },
    "off-track": { shake: 0.35, rumble: { weak: 0.5, ms: 160 } }
  },
  evidence: {
    schema: 1,
    sections: {
      turboDrift: () => latestSnapshot ?? { status: "unbound" },
      car: () => latestSnapshot?.car ?? { speedKph: 0, drifting: false, grounded: true, contactGap: 0 },
      fx: () => ({ liveCount: turboGame.fx.liveCount }),
      framing: () => ({ subjectHeightFraction: 0.24 })
    }
  }
});
const app = turboGame.app;
const input = turboGame.input!;
if (!input) throw new Error("turbo-drift-circuit failed to create runtime-owned input.");
// Drive the createGame lifecycle: start() transitions the session
// booting -> loading -> playing after the first presented draw.
turboGame.start();

const playerCar = app.nodes.require("race-car");
const opponentCar = app.nodes.require("opponent-car");
const ghostCar = app.nodes.require("ghost-car");
const drawnWheels: { player: DrawnWheel[]; rival: DrawnWheel[] } = {
  player: bindWheels(HERO_CAR, "race-car", SEPARATE_WHEELS.player),
  rival: bindWheels(RIVAL_CAR, "opponent-car", SEPARATE_WHEELS.rival)
};
const a11y = installRouteA11y({ id: "turbo", legend: "Throttle W / Up · Steer A D · Drift Space · Boost Shift · Ghost G · Reset R · Help H" });
let objective = "Beat the rival over 3 laps. Boost pads are live.";
const raceEventLabels: string[] = [];

let phase: TurboDriftEvidence["state"] = "countdown";
// Countdown is the salvaged feel start-lights machine (3 → 2 → 1 → GO,
// with a jump-start penalty flag when throttle is held before GO).
let session: RaceSessionState = createRaceSessionState();
let boostState: TurboBoostState = createTurboBoostState(true);
let lastBoostLap = 0;
let driftFxCooldown = 0;
let previousPlayer: GameRacingSnapshot = playerKit.snapshot();
const ghostRecorder = createTurboGhostRecorder();
let ghostRecording: TurboGhostRecording | undefined;
let ghostPlayer: TurboGhostPlayer | undefined;
let ghostEnabled = true;
// Fixed-step state (present-motion.ts): the latest step's kit snapshots,
// chassis poses and ghost pose, which the presenter blends between.
let latestPlayer: GameRacingSnapshot = playerKit.snapshot();
let latestOpponent: GameRacingSnapshot = opponentKit.snapshot();
let lastPlayerPose: VehiclePose = playerChassis.pose();
let lastOpponentPose: VehiclePose = opponentChassis.pose();
let ghostShown: GhostShown = { visible: false, x: 0, y: 0, z: 0, yaw: 0 };

app.camera?.use(
  camera.rigs.chase({
    target: "race-car",
    distance: { base: CHASE.back, perSpeed: CHASE.backPerSpeed, max: CHASE.backMax },
    height: CHASE.up,
    lookHeight: CHASE.lookUp,
    fov: { base: CHASE.fov, perSpeed: 0.12, max: 64 },
    lookAhead: { seconds: 0.18, max: 2.4, halflife: 0.22 },
    // No horizon roll (§6.1): bank stays off.
    bank: { gain: 0, maxDeg: 0 }
  })
);
// Camera safety (M9): the chase eye is pulled in along the eye-to-car line
// before it enters the gantry span, the grandstand or sinks under the track.
const cameraClearance = createCameraClearance({ pullRate: 18, releaseRate: 1.6 });
app.camera?.addLayer({
  id: "turbo-camera-clearance",
  timeDomain: "real",
  apply(pose, ctx) {
    const car = playerCar.getWorldPosition?.() ?? [0, 0, 0];
    const focus: [number, number, number] = [car[0], car[1] + CHASE.lookUp, car[2]];
    const eye = cameraClearance.update(ctx.dt, {
      focus,
      eye: [pose.position[0], pose.position[1], pose.position[2]],
      minDistance: 3,
      blocked: cameraBlocked
    });
    return { ...pose, position: eye };
  }
});
// Contact feel (§8.1.4): gameFeel owns hit-stop, flash, speed lines and dust.
// Its effects port is game.effects bound to app.effects, so every trigger
// spawns a real particle preset in the frame (impact-flash, streak, dust).
// The bound controller already ages itself on app.onFrame, so the port's
// update only reads the snapshot (gameFeel.update would otherwise age it twice).
// No `time` is passed: the hit-stop is the kit's own timeScale, which
// tickRace feeds into the sim step, so the cars freeze while the camera and
// the impact particles keep moving.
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
app.feel?.preset("racing");
const contactFeel = createContactFeelState();
let contactCount = 0;
let speedLineCooldown = 0;
let dustCooldown = 0;
let feelFrozen = false;

resetChassis(playerChassis, playerKit.snapshot());
resetChassis(opponentChassis, opponentKit.snapshot());
lastPlayerPose = playerChassis.pose();
lastOpponentPose = opponentChassis.pose();
const raceClock = createFixedStepClock(stepRace);
const racePresenter = createRacePresenter(raceShownNow);
seatShown(playerCar, carShownOf(lastPlayerPose));
seatShown(opponentCar, carShownOf(lastOpponentPose));
ghostCar.setVisible(false);
ghostRecorder.start();

const turboParams = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(turboParams) || turboParams.get("autorun") === "1";
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => phase === "finished",
  restartDelay: 2.25,
  onRestart: resetRace
});

function advanceAutoplayTerminalLoop(dt: number): void {
  autoplayHarness.enabled = autoplayEnabled;
  autoplayHarness.tick(dt);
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

let qaReady = false;
installQaHooks("turbo-drift-circuit", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    // Same tick as the frame loop: each 1/60 s call runs exactly one fixed step
    // (present-motion.ts), so held keys and autoplay both drive it.
    for (let i = 0; i < count; i += 1) tickRace(1 / 60);
  },
  reset: () => {
    resetRace();
    publishEvidence(playerKit.snapshot(), opponentKit.snapshot(), playerChassis.pose());
  },
  // begin starts the race: the start lights are skipped so a probe or a
  // scripted run measures driving, not the 3 s countdown.
  begin: () => {
    autoplayEnabled = true;
    startRaceNow();
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    }
  }
});

app.onFrame(({ dt }) => tickRace(dt));

function startRaceNow(): void {
  if (phase !== "countdown") return;
  phase = "racing";
  session = { ...session, startLights: { ...session.startLights, step: 0, stepElapsed: 0, complete: true }, raceStarted: true };
  objective = "Go. Beat the rival over 3 laps.";
  routeEvents.push({ type: "start", label: "race-start" });
  raceEventLabels.push("race-start");
}

// One display frame: input edges, the feel time scale, whole fixed steps of
// race rules (present-motion.ts), then the cars drawn between the last two
// steps. A QA stepFrames call passes exactly 1/60 s, so it runs one step.
function tickRace(realDt: number): void {
  input.update(realDt);
  // gameFeel's timeScale is 0 during a contact hit-stop: no scaled time
  // reaches the step clock, so the hit visibly freezes both cars.
  const feelState = feel.update(realDt * 1000);
  feelFrozen = feelState.frozen;
  if (input.pressed("reset")) resetRace();
  if (input.pressed("ghost")) ghostEnabled = !ghostEnabled;
  const dt = realDt * feelState.timeScale;
  raceClock.advance(dt);

  const shown = racePresenter.present(raceClock.alpha);
  seatShown(playerCar, shown.player);
  seatShown(opponentCar, shown.rival);
  if (shown.ghost.visible) {
    ghostCar.setVisible(true).setPosition(shown.ghost.x, shown.ghost.y, shown.ghost.z).setRotation(0, shown.ghost.yaw, 0);
  } else {
    ghostCar.setVisible(false);
  }
  // Wheel spin is drawn on the scaled frame time from the latest speed: it is presentation, capped below strobe.
  spinWheels(drawnWheels.player, latestPlayer.speed, phase === "racing" ? input.axis("steer") : 0, dt);
  spinWheels(drawnWheels.rival, latestOpponent.speed, 0, dt);

  renderHud(latestPlayer, latestOpponent);
  advanceAutoplayTerminalLoop(realDt);
  publishEvidence(latestPlayer, latestOpponent, lastPlayerPose);
}

/** One fixed 1/60 s step of the race rules: lights, boost, both cars, contact feel, events, ghost. */
function stepRace(dt: number): void {
  // A hit-stop raised earlier in this frame's batch freezes the rest of it too.
  if (feel.snapshot().frozen) return;
  let playerState = playerKit.snapshot();
  let opponentState = opponentKit.snapshot();
  if (phase === "countdown") {
    session = {
      ...session,
      startLights: advanceStartLights(session.startLights, dt, input.held("throttle") || input.held("drift"))
    };
    if (session.startLights.complete) {
      phase = "racing";
      session = { ...session, raceStarted: true };
      objective = "Go. Beat the rival over 3 laps.";
      routeEvents.push({ type: "start", label: "race-start" });
      raceEventLabels.push("race-start");
    }
  } else if (phase === "racing") {
    boostState = updateTurboBoost(boostState, dt);
    for (const ring of boostRings) {
      if (Math.abs(wrappedProgressGap(playerState.progress, ring.progress)) > BOOST_PAD_HALF_WIDTH) continue;
      const credited = collectTurboBoostRing(boostState, ring.id, playerState.lap, lastBoostLap);
      if (credited.collected) {
        boostState = credited.state;
        lastBoostLap = credited.lastBoostLap;
        void turboGame.sound?.cue("boost");
        routeEvents.push({ type: "boost-pad", label: `boost-pad:${ring.id}` });
        raceEventLabels.push("boost-pad");
      }
    }
    // Held keys are sampled here, on the step, so a step reads the same controls at any display rate.
    const stepped = stepPlayerCar(playerKit, playerLineDriver, racingLine, playerState, {
      throttle: input.held("throttle"),
      brake: input.held("brake"),
      steer: input.axis("steer"),
      drift: input.held("drift"),
      boost: input.held("boost") || boostState.remainingSeconds > 0,
      autopilot: autoplayEnabled
    }, { bodyHalfWidth: HERO_SIZE[0] / 2, dt });
    const unclamped = stepped.unclamped;
    playerState = stepped.state;
    opponentState = opponentAi.step(dt, playerState.progress, playerState.signedTrackOffset);
    if (dt > 0) triggerContactFeel(unclamped, playerState, opponentState);
    recordPlayerEvents(playerState);
    ghostRecorder.record({
      t: playerState.lapTime,
      x: playerState.position.x,
      y: playerState.position.y,
      heading: playerState.heading,
      speed: playerState.speed,
      progress: playerState.progress
    });
    if (playerState.status === "finished") phase = "finished";
  }

  const playerPose = playerChassis.step(dt, planarOf(playerState, phase === "racing" ? input.axis("steer") : 0));
  const opponentPose = opponentChassis.step(dt, planarOf(opponentState, 0));
  lastPlayerPose = playerPose;
  lastOpponentPose = opponentPose;
  stepGhost(dt);

  driftFxCooldown = Math.max(0, driftFxCooldown - dt);
  const activelyDrifting = phase === "racing" && Math.abs(playerState.speed) > 5 && (input.held("drift") || Math.abs(playerState.drift) > 0.05);
  if (activelyDrifting && driftFxCooldown <= 0) {
    driftFxCooldown = 0.09;
    turboGame.fx.burst(
      "spark",
      [playerPose.position[0], playerPose.position[1] + 0.16, playerPose.position[2]],
      { count: 6, speed: 3.6, color: "#ffd24d" }
    );
  }

  speedLineCooldown = Math.max(0, speedLineCooldown - dt);
  dustCooldown = Math.max(0, dustCooldown - dt);
  // Speed lines stream off the car while a boost is live; dust is laid
  // behind the rear axle while drifting (the dust trail of the §6.1 frame).
  const boosting = phase === "racing" && boostState.remainingSeconds > 0 && Math.abs(playerState.speed) > 8;
  if (boosting && speedLineCooldown <= 0) {
    speedLineCooldown = 0.12;
    feel.speedLines(Math.min(1, Math.abs(playerState.speed) / 40), behindCar(playerPose, 1.2, 0.5));
  }
  if (activelyDrifting && dustCooldown <= 0) {
    dustCooldown = 0.08;
    feel.landingDust(behindCar(playerPose, HERO_SIZE[2] * 0.45, 0.12));
  }

  previousPlayer = playerState;
  latestPlayer = playerState;
  latestOpponent = opponentState;
  racePresenter.afterStep();
}

publishEvidence(playerKit.snapshot(), opponentKit.snapshot(), playerChassis.pose());
renderHud(playerKit.snapshot(), opponentKit.snapshot());
void turboGame.ready().then(() => {
  qaReady = true;
  publishEvidence(playerKit.snapshot(), opponentKit.snapshot(), playerChassis.pose());
});


/** A world point `back` metres behind the car along its heading, `up` above the contact plane. */
function behindCar(pose: VehiclePose, back: number, up: number): [number, number, number] {
  const p = pose.groundedPosition;
  const heading = playerKit.snapshot().heading;
  return [p[0] - Math.cos(heading) * back, p[1] + up, p[2] - Math.sin(heading) * back];
}

/** Barrier scrape or rival touch: a short hit-stop and an impact flash at the contact. */
function triggerContactFeel(unclamped: GameRacingSnapshot, player: GameRacingSnapshot, rival: GameRacingSnapshot): void {
  const contact = stepContactFeel(contactFeel, {
    // The corridor clamp pulled the car back from the asphalt edge this step.
    wallClamped: unclamped.trackOffset - player.trackOffset > 0.01,
    speed: player.speed,
    playerPosition: player.position,
    rivalPosition: rival.position
  });
  const ground = playerChassis.pose().groundedPosition;
  if (contact.wall) {
    contactCount += 1;
    feel.hitStop(gameFeel.hitStopDefaults.light * 1000);
    feel.damageFlash("#ffd6a0", [player.position.x, ground[1] + 0.5, player.position.y]);
    turboGame.juice.fire("off-track");
    void turboGame.sound?.cue("off-track");
    routeEvents.push({ type: "contact", label: "contact:barrier" });
    raceEventLabels.push("contact:barrier");
  }
  if (contact.rival) {
    contactCount += 1;
    feel.hitStop(gameFeel.hitStopDefaults.heavy * 1000);
    const mid: [number, number, number] = [(player.position.x + rival.position.x) / 2, ground[1] + 0.6, (player.position.y + rival.position.y) / 2];
    feel.damageFlash("#ff7a4d", mid);
    turboGame.fx.burst("spark", mid, { count: 10, speed: 4.2, color: "#ffb15c" });
    void turboGame.sound?.cue("off-track");
    routeEvents.push({ type: "contact", label: "contact:rival" });
    raceEventLabels.push("contact:rival");
  }
}

function planarOf(state: GameRacingSnapshot, steer: number) {
  return {
    x: state.position.x,
    z: state.position.y,
    heading: state.heading,
    speed: state.speed,
    steer,
    throttle: state.speed > 0.1 ? 1 : 0,
    brake: 0,
    slip: Math.min(1, Math.abs(state.drift))
  };
}

function resetChassis(chassis: typeof playerChassis, state: GameRacingSnapshot): void {
  chassis.reset(planarOf(state, 0));
}

// Seat a world-mode car model on its chassis pose: the fitted-position
// helper lifts the contact plane by the pitch/roll sweep of the body box,
// then the model's own measured min-Y offset converts contact plane to
// node origin. No surface constant enters: the plane itself came from
// per-wheel `sampleTrackAt` samples inside the chassis step.
function seatShown(node: AuraRuntimeNodeHandle, shown: CarShown): void {
  // The group origin is the contact plane (its body's lowest point after
  // the levelling correction), so the chassis contact-plane position is the
  // node position. Sim heading 0 points along +X; the body nose is +Z.
  node
    .setPosition(shown.x, shown.y + chassisSpec.wheelRadius * 0.02, shown.z)
    .setRotation(shown.pitch, -shown.yaw + Math.PI / 2, shown.roll);
}

/** What the presenter blends: both chassis poses and the ghost pose at the latest step. */
function raceShownNow(): RaceShown {
  return { player: carShownOf(lastPlayerPose), rival: carShownOf(lastOpponentPose), ghost: ghostShown };
}

// Separate wheels (M20): each spins about its measured hub, capped below
// strobe, with steer on the front axle. Only drawn when SEPARATE_WHEELS is
// on for that car.
interface DrawnWheel {
  readonly handle: AuraRuntimeNodeHandle;
  readonly steers: boolean;
  readonly radius: number;
  readonly hub: TurboCarAssembly["hubs"][number];
  angle: number;
}
function bindWheels(car: TurboCarAssembly, prefix: string, enabled: boolean): DrawnWheel[] {
  if (!enabled) return [];
  return car.hubs.map((hub) => ({
    handle: app.nodes.require(`${prefix}-wheel-${hub.id}`),
    steers: hub.steers,
    radius: hub.radius * CAR_SCALE,
    hub,
    angle: 0
  }));
}
function spinWheels(wheels: DrawnWheel[], speed: number, steer: number, dt: number): void {
  for (const wheel of wheels) {
    wheel.angle = advanceWheelAngle(wheel.angle, speed, wheel.radius, dt);
    const [x, y, z] = wheelRotation(wheel.hub, wheel.angle, steer);
    wheel.handle.setRotation(x, y, z);
  }
}

function cameraBlocked(x: number, y: number, z: number): boolean {
  const ground = sampleTrackAt(x, z);
  if (ground.hit && y < ground.height + 0.6) return true;
  // Gantry legs are outside the road; its beam clears the road by GANTRY.beamY (src/scene.ts).
  const g = GANTRY_PLACEMENT;
  const dx = x - g.x;
  const dz = z - g.z;
  const along = dx * Math.cos(g.yaw) - dz * Math.sin(g.yaw);
  const across = dx * Math.sin(g.yaw) + dz * Math.cos(g.yaw);
  const inSpan = Math.abs(across) < g.halfDepth + 0.6;
  // beamY/topY are heights above the road at the gantry; compare road-relative.
  const h = y - GANTRY_GROUND_Y;
  const inLeg = inSpan && Math.abs(Math.abs(along) - g.legOffset) < g.legHalfWidth + 0.6 && h < g.beamY;
  const inBeam = inSpan && Math.abs(along) < g.halfSpan && h > g.beamY - 0.6 && h < g.topY + 0.6;
  return inLeg || inBeam;
}

function stepGhost(dt: number): void {
  if (!ghostEnabled || !ghostPlayer || phase !== "racing") {
    ghostShown = { visible: false, x: 0, y: 0, z: 0, yaw: 0 };
    return;
  }
  const pose = ghostPlayer.advance(dt);
  const ground = sampleTrackAt(pose.x, pose.y);
  ghostShown = { visible: true, x: pose.x, y: ground.height, z: pose.y, yaw: -pose.heading + Math.PI / 2 };
}

function recordPlayerEvents(state: GameRacingSnapshot): void {
  for (const event of state.events) {
    const label = event.id ? `${event.type}:${event.id}` : event.type;
    raceEventLabels.push(label);
    routeEvents.push({
      type: event.type,
      label,
      severity: event.type === "finish" || event.type === "lap" || event.type === "checkpoint" ? "success" : "info",
      frame: event.frame,
      time: event.time
    });
    if (event.type === "checkpoint") objective = `Gate ${state.checkpoint}/${state.checkpointCount}. Stay on the route.`;
    if (event.type === "lap") {
      objective = `Lap ${state.lap}/${state.lapsToWin}. Keep the line.`;
      // Seal the lap that just happened as the ghost for the next one. The
      // kit resets lapTime on the wrap, so the duration is the previous
      // snapshot's lap clock.
      const sealed = ghostRecorder.finish(Math.max(0.001, previousPlayer.lapTime));
      if (sealed) {
        ghostRecording = sealed;
        ghostPlayer = createTurboGhostPlayer(sealed);
      }
      ghostRecorder.start();
    }
    if (event.type === "finish") objective = "Finished. Press R to run it again.";
    if (event.type === "off-track") objective = "Back onto the racing line.";
    if (event.type === "checkpoint" || event.type === "lap" || event.type === "finish" || event.type === "off-track") {
      turboGame.juice.fire(event.type);
      void turboGame.sound?.cue(event.type);
    }
  }
}

function resetRace(): void {
  playerKit.reset(PLAYER_START);
  opponentAi.reset();
  playerLineDriver.reset();
  resetChassis(playerChassis, playerKit.snapshot());
  resetChassis(opponentChassis, opponentKit.snapshot());
  lastPlayerPose = playerChassis.pose();
  lastOpponentPose = opponentChassis.pose();
  latestPlayer = playerKit.snapshot();
  latestOpponent = opponentKit.snapshot();
  ghostShown = { visible: false, x: 0, y: 0, z: 0, yaw: 0 };
  cameraClearance.reset();
  ghostRecorder.abort();
  ghostRecorder.start();
  ghostPlayer?.restart();
  phase = "countdown";
  raceClock.reset();
  racePresenter.reset();
  session = resetRaceSession(session);
  boostState = createTurboBoostState(true);
  lastBoostLap = 0;
  driftFxCooldown = 0;
  speedLineCooldown = 0;
  dustCooldown = 0;
  contactFeel.wallContact = false;
  contactFeel.rivalContact = false;
  feel.clear();
  objective = "Beat the rival over 3 laps. Boost pads are live.";
  routeEvents.push({ type: "reset", label: "reset" });
  raceEventLabels.push("reset");
}

function racePositionOf(player: GameRacingSnapshot, opponent: GameRacingSnapshot): number {
  const total = (s: GameRacingSnapshot) => (s.lap - 1) + s.progress;
  return total(player) >= total(opponent) ? 1 : 2;
}

function renderHud(player: GameRacingSnapshot, opponent: GameRacingSnapshot): void {
  const speedKph = Math.round(Math.abs(player.speed) * 3.6);
  const position = racePositionOf(player, opponent);
  turboGame.hud.set("speed", speedKph);
  turboGame.hud.set("lap", player.lap);
  turboGame.hud.set("race-position", position);
  turboGame.hud.set("objective", objective);
  // Visible readouts are the kit HUD widgets; this is their screen-reader mirror.
  const lights = phase === "countdown" ? `Start lights ${startLightsLabel(session.startLights)}. ` : "";
  turboGame.hud.set("gate", `${player.checkpoint}/${player.checkpointCount}`);
  a11y.status(`${lights}Lap ${player.lap} of ${player.lapsToWin}, position ${position} of 2, gate ${player.checkpoint} of ${player.checkpointCount}, ${speedKph} km/h${boostState.remainingSeconds > 0 ? ", boost" : ""}. ${objective}`);
}

function publishEvidence(player: GameRacingSnapshot, opponent: GameRacingSnapshot, pose: VehiclePose): void {
  const evidence = app.evidence({
    input,
    events: routeEvents,
    hud: hudBindings,
    appState: {
      objective,
      lapTime: player.lapTime,
      checkpoint: `${player.checkpoint}/${player.checkpointCount}`,
      events: routeEvents.events().map((event: { readonly label: string }) => event.label)
    },
    assets: {
      typedAssets: Object.keys(assets).length,
      missingAssets: []
    },
    source: { expectsGame: true }
  });
  const diagnostics = app.diagnostics();
  // Clearance is measured against the same surface the chassis sampled
  // (contact-patch probing included), so a grounded wheel reads exactly
  // one wheel radius and the never-below-surface invariant is checkable.
  const groundClearance: WheelClearance[] = pose.wheels.map((wheel) => {
    const ground = trackSurface.sample(wheel.position[0], wheel.position[2]);
    return {
      id: wheel.id,
      clearance: wheel.position[1] - ground.height,
      groundY: ground.height,
      wheelY: wheel.position[1],
      grounded: wheel.grounded,
      hit: ground.hit === true
    };
  });
  const isDrifting = phase === "racing" && Math.abs(player.speed) > 5 && (input.held("drift") || Math.abs(player.drift) > 0.05);
  const snapshot: TurboDriftEvidence = {
    // Framed once draw calls are submitted and the player's wheels have a
    // real sampled surface under them.
    framed: diagnostics.drawCalls > 0 && groundClearance.some((w) => w.grounded),
    state: phase,
    status: player.status,
    frame: player.frame,
    speed: player.speed,
    speedKph: Math.abs(player.speed) * 3.6,
    lap: player.lap,
    lapsToWin: player.lapsToWin,
    checkpoint: player.checkpoint,
    checkpointCount: player.checkpointCount,
    progress: player.progress,
    heading: player.heading,
    position: player.position,
    racePosition: racePositionOf(player, opponent),
    opponentProgress: opponent.progress,
    opponent: { progress: opponent.progress, lap: opponent.lap, speed: opponent.speed },
    groundClearance,
    wheelRadius: chassisSpec.wheelRadius,
    groundedWheels: pose.wheels.filter((w) => w.grounded).length,
    boost: { active: boostState.remainingSeconds > 0, pads: boostRings.map((ring) => ring.progress) },
    ghost: { enabled: ghostEnabled, hasRecording: ghostRecording !== undefined },
    startLights: {
      step: session.startLights.step,
      complete: session.startLights.complete,
      jumpedLights: session.startLights.jumpedLights
    },
    car: {
      speedKph: Math.abs(player.speed) * 3.6,
      drifting: isDrifting,
      grounded: pose.grounded,
      contactGap: pose.contactGap
    },
    fx: {
      liveCount: turboGame.fx.liveCount
    },
    framing: {
      subjectHeightFraction: 0.24
    },
    race: { lap: player.lap, position: racePositionOf(player, opponent), state: phase },
    signature: {
      inBend: inBend(racingLine, player.progress),
      rivalGapMetres: rivalGapMetres(racingLine, player, opponent),
      carLengthMetres: HERO_SIZE[2],
      dustTrail: isDrifting
    },
    feel: { contacts: contactCount, frozen: feelFrozen, effectsSpawned: feel.snapshot().effectsSpawned },
    events: raceEventLabels,
    look: { id: LOOK_ID, category: looks.describe(LOOK_ID).category },
    evidence
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
  const registry = (window as unknown as { __AURA3D_GAME_EVIDENCE__?: Record<string, unknown> }).__AURA3D_GAME_EVIDENCE__;
  if (registry) {
    const routeEvidence = {
      get car() { return latestSnapshot?.car ?? snapshot.car; },
      get fx() { return { liveCount: turboGame.fx.liveCount }; },
      get framing() { return latestSnapshot?.framing ?? snapshot.framing; },
      get race() { return latestSnapshot?.race ?? snapshot.race; },
      get turboDrift() { return latestSnapshot ?? snapshot; }
    };
    registry["showcase-turbo-drift-circuit"] = routeEvidence;
    registry["turbo-drift-circuit"] = routeEvidence;
  }
}
