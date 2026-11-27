// Courier Rush: a five-delivery rain-night dispatch shift. Drive the cream
// van to the lit pickup dock, then to the drop dock, against a per-delivery
// clock. Five deliveries win the shift; an expired timer or three collision
// strikes lose it. R resets.
//
// The simulation is pure (src/shift-sim.ts: van, traffic, colliders,
// dispatch, the autoplay driver) and steps at a fixed 60 Hz; this module
// feeds it input, draws its state and publishes evidence. The scene is
// authored in src/scene.ts (shared with the art-direction audit test).
// First visible frame is gated on courierGame.ready().then(...); nothing in
// this module awaits an engine promise at top level.
import {
  camera,
  game,
  gameFeel,
  installQaHooks,
  looks,
  type AuraRuntimeNodeHandle
} from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createCameraClearance, createGame, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
import { createHumanoidAnimator, humanoidLocomotionTime, loadIdolHumanoid, type HumanoidDriver } from "@aura3d/engine/animation";
import type { HudWidgetSpec } from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { COURIER_CLIPS } from "./art/courier-motion.generated";
import { DELIVERY_COUNT, MAX_STRIKES, targetSite, type DispatchState } from "./dispatch";
import { DEPOT_BLADE, LOOK_ID, RUNNER_HEIGHT, TOWER_HEIGHTS, buildCourierScene, vanPoseLift } from "./scene";
import { createShiftSim, type ShiftControls, type ShiftEvent } from "./shift-sim";
import { createVanChassis, createVanPresenter, shownOf, type Shown } from "./present-motion";
import { JOG_TRIGGER_DISTANCE, courierRunnerBeat } from "./runner-beat";
import { junctionSignature } from "./junction";
import { TRAFFIC_BODIES, TRAFFIC_PARTS, advanceWheelSpin, createTrafficMatrixBuffers, trafficStyle, writeTrafficMatrices, type TrafficCarPose } from "./traffic-cars";
import { CITY_SCALE, DOCK_CANOPIES, DOCK_POSTS, LAMP_COLLIDERS, ROAD_SURFACE_Y, STREET_SEGMENTS, TOWER_BOXES, ZONE_SITES, streetSurfaceY, zoneAt } from "./zones";

declare global {
  interface Window {
    __aura3dGameSnapshot?: CourierRushEvidence;
  }
}

interface CourierRushEvidence {
  readonly framed: boolean;
  readonly state: "playing" | "won" | "lost";
  readonly phase: string;
  readonly score: number;
  readonly deliveries: number;
  readonly deliveriesTotal: number;
  readonly timeLeft: number;
  readonly currentZone: string | null;
  readonly targetZone: string | null;
  readonly vehicle: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly speed: number;
    readonly heading: number;
    readonly grounded: boolean;
    readonly contactGap: number;
  };
  readonly strikes: number;
  readonly combo: number;
  readonly events: readonly string[];
  readonly look: { readonly id: string; readonly category: string };
  readonly appliedLook: { readonly id: string; readonly category: string; readonly rig: string };
  readonly drawCalls: number;
  readonly delivery: {
    readonly completed: number;
    readonly phase: string;
    readonly score: number;
    readonly strikes: number;
    readonly combo: number;
    readonly timerMs: number;
  };
  readonly van: { readonly x: number; readonly z: number; readonly heading: number; readonly speed: number };
  readonly traffic: { readonly count: number; readonly moving: number };
  readonly runner: { readonly beat: string; readonly clip: string; readonly animatorClip: string; readonly driverReady: boolean; readonly visible: boolean };
  readonly parcelsInBed: boolean;
  /** §6.1 signature inputs from live sim state: the street crossing the van is in (null between
   * junctions) and how many traffic cars (moving or courtesy-stopped) are within BUSY_JUNCTION_RADIUS of it. */
  readonly junction: { readonly id: string | null; readonly trafficNear: number; readonly busy: boolean };
  readonly feel: { readonly contacts: number; readonly frozen: boolean; readonly effectsSpawned: number };
  readonly autoplay: { readonly enabled: boolean; readonly loops: number };
  readonly camera: { readonly clearanceFactor: number };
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

const SHIFT_SEED = 20260821;
const FIXED_STEP = 1 / 60;
const PRIMARY_ASSET_REFS = [
  "assets.courierVanC",
  "assets.courierParcel",
  "assets.courierDepotShelf",
  "assets.courierRunnerA"
] as const;

// --- simulation -------------------------------------------------------------
const urlParams = new URL(location.href).searchParams;
const rawTimerScale = Number(urlParams.get("timerScale"));
const timerScale = Number.isFinite(rawTimerScale) && rawTimerScale > 0 ? Math.min(1, Math.max(0.01, rawTimerScale)) : 1;
let autopilotEnabled = urlParams.get("autopilot") === "1" || readAutoplayFlag(urlParams) || urlParams.get("autorun") === "1";
const reducedMotionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

const sim = createShiftSim({ timerScale });
sim.scenario(urlParams.get("scenario"));

const chassis = createVanChassis();
let lastPose = chassis.reset({ ...sim.spawn, speed: 0, steer: 0 });

let frameCount = 0;
let impactUntilMs = 0;
let hornCooldownUntilMs = 0;
let skidCooldownUntilMs = 0;
let autoplayLoops = 0;
const gameplayFlags = {
  driveChangedState: false,
  pickupFired: false,
  dropFired: false,
  strikeObserved: false,
  timerFailObserved: false,
  resetRestoresShift: false,
  pauseFreezesSim: false,
  courtesyStopObserved: false,
  trafficMovedObserved: false,
  parcelVisibleInBed: false,
  allDeliveriesInsideTimers: true
};
const DIRECTION_AUDIO_EVENTS = new Set(["engine", "skid", "horn", "pickup", "bed"]);
const requestedAudioEvents = new Set<string>(["engine", "bed"]);
const playedAudioEvents = new Set<string>();
const zoneEvents: { type: "pickup" | "drop"; zoneId: string; onTriggerEnter: boolean; deliveryIndex: number }[] = [];

// Runner: the route's courierRunnerA (derived GLB, one skin, five HY-Motion
// clips). Its canonical clips (src/art/courier-motion.generated.ts) play
// through createHumanoidAnimator and the loaded driver poses the skin.
const runnerAnimator = createHumanoidAnimator(COURIER_CLIPS);
/** Hip height of the 1.78 m runner, from the clips' source hip ratio (0.9372 m of a 1.75 m SMPL body). */
const RUNNER_HIP_HEIGHT = RUNNER_HEIGHT * (0.9372 / 1.75);
let runnerDriver: HumanoidDriver | undefined;
let runnerClip = "idle";
let runnerVisible = false;
let runnerBeat = "hidden";
let simSeconds = 0;
let lastZoneEventAt = -Infinity;
let approachKey = "";
let approachAt = Infinity;
void loadIdolHumanoid(assets.courierRunnerA.url)
  .then((driver) => {
    runnerDriver = driver;
  })
  .catch((error: unknown) => {
    console.warn("[courier-rush] runner skeleton", error);
  });

// --- game shell ---------------------------------------------------------------
const inputOptions = {
  actions: {
    throttle: ["KeyW", "ArrowUp"],
    brake: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    handbrake: ["Space"],
    interact: ["KeyE"],
    pause: ["KeyP"],
    reset: ["KeyR"]
  },
  axes: { steer: { negative: "left", positive: "right" } },
  bufferMs: 90
} as const;

const routeEventLabels: string[] = [];
function logEvent(label: string): void {
  routeEventLabels.push(label);
  if (routeEventLabels.length > 18) routeEventLabels.shift();
}

function activateScenario(id: string): void {
  sim.scenario(id);
  lastPose = chassis.reset({ ...sim.spawn, speed: 0, steer: 0 });
  presenter.reset();
  present();
}

const courierGame = createGame({
  id: "courier-rush",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildCourierScene({ rainParticles: reducedMotionQuery?.matches ? 500 : 1400 }),
  input: inputOptions,
  scenarios: {
    "02-opening": { description: "Standard shift opening on the north avenue approaching pickup.", setup: () => activateScenario("02-opening") },
    "03-mid": { description: "Mid-shift carrying a parcel one short leg from the drop dock.", setup: () => activateScenario("03-mid") },
    "04-action": { description: "Second leg carrying a parcel toward the west market drop with active combo/score.", setup: () => activateScenario("04-action") },
    carrying: { description: "Carrying a parcel one short leg from the drop dock.", setup: () => activateScenario("carrying") },
    "final-delivery": { description: "Carrying the final parcel of the shift.", setup: () => activateScenario("final-delivery") },
    "low-time": { description: "Low-timer pressure test with 2.5 seconds remaining.", setup: () => activateScenario("low-time") }
  },
  hud: {
    theme: "motorsport",
    // The contracts HudWidgetSpec declares only id/kind/anchor/label; the
    // timer/minimap builders read mode/size/bounds at runtime.
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "PAY" },
      { id: "timer", kind: "timer", anchor: "top-right", label: "TIMER", mode: "countdown", warnAt: 10 },
      { id: "objective", kind: "objective", anchor: "bottom", label: "DISPATCH" },
      { id: "speed", kind: "speedometer", anchor: "bottom-left", label: "SPEED" },
      { id: "minimap", kind: "minimap", anchor: "bottom-right", label: "MAP", size: 118, bounds: [-34, -34, 34, 34] }
    ] as unknown as readonly HudWidgetSpec[]
  },
  touch: {
    preset: "steer-pedals",
    bindings: { "steer-left": "left", "steer-right": "right", throttle: "throttle", brake: "brake", boost: "handbrake", reset: "reset" }
  },
  sound: {
    cues: {
      engine: { id: "engine", asset: { url: assets.courierEngineSfx.url }, volume: 0.35, loop: true },
      bed: { id: "bed", asset: { url: assets.courierAmbientCitySfx.url }, volume: 0.3, loop: true },
      dispatch: { id: "dispatch", asset: { url: assets.courierDispatchBlipSfx.url }, volume: 0.6 },
      pickup: { id: "pickup", asset: { url: assets.courierParcelPickupSfx.url }, volume: 0.8 },
      drop: { id: "drop", asset: { url: assets.courierParcelDropSfx.url }, volume: 0.8 },
      "early-bonus": { id: "early-bonus", asset: { url: assets.courierEarlyBonusSfx.url }, volume: 0.8 },
      strike: { id: "strike", asset: { url: assets.courierStrikeHitSfx.url }, volume: 0.85 },
      bump: { id: "bump", asset: { url: sfxUrl("impact.rubber-ball.light.00") }, volume: 0.5 },
      skid: { id: "skid", asset: { url: sfxUrl("vehicle.tyre-skid") }, volume: 0.5 },
      horn: { id: "horn", asset: { url: assets.courierHornNearSfx.url }, volume: 0.7 },
      "shift-clear": { id: "shift-clear", asset: { url: assets.courierShiftClearSfx.url }, volume: 0.85 },
      "shift-fail": { id: "shift-fail", asset: { url: assets.courierShiftFailSfx.url }, volume: 0.85 }
    }
  },
  juice: {
    // Hit-stop for strikes and bumps is gameFeel's (below), so the sim freeze has one owner.
    strike: { shake: 0.3, rumble: { strong: 0.45, ms: 140 } },
    bump: { shake: 0.1 },
    drop: { flash: { color: "#ffd38a", peak: 0.12, ms: 200 } },
    "shift-clear": { flash: { color: "#7ff0c5", peak: 0.2, ms: 320 }, punch: { fovDeg: 2, ms: 260 } },
    "shift-fail": { flash: { color: "#d88791", peak: 0.3, ms: 420 }, vignette: { amount: 0.55, ms: 900 } }
  },
  evidence: {
    schema: 1,
    sections: {
      courierRush: () => latestSnapshot ?? { status: "unbound" },
      delivery: () => latestSnapshot?.delivery ?? { completed: 0, phase: sim.dispatch.phase, score: 0, strikes: 0, combo: 1, timerMs: 0 }
    }
  }
});
const app = courierGame.app;
const input = courierGame.input;
if (!input) throw new Error("courier-rush failed to create runtime-owned input.");
const driveInput = input;

// Presentation state read by present(): declared before the first frame
// (module-level let/const are not hoisted into the temporal dead zone).
let lastResultsHtml = "";
const resultsPanel = createResultsPanel();
let latestSnapshot: CourierRushEvidence | undefined;
let cachedEvidence: unknown = null;
const vanNode: AuraRuntimeNodeHandle = app.nodes.require("courier-van");
const bedParcels: AuraRuntimeNodeHandle[] = [app.nodes.require("bed-parcel-1"), app.nodes.require("bed-parcel-2")];
const pickupRing = app.nodes.require("courier-pickup-ring");
const pickupBeacon = app.nodes.require("courier-pickup-beacon");
const dropRing = app.nodes.require("courier-drop-ring");
const dropBeacon = app.nodes.require("courier-drop-beacon");
const impactRing = app.nodes.require("impact-ring");
const runnerNode = app.nodes.require("courier-dock-runner");
// Procedural traffic: one instanced node per part material (src/traffic-cars.ts).
const trafficPartNodes = TRAFFIC_PARTS.map((part) => ({ key: part.key, node: app.nodes.require(`traffic-${part.key}`) }));
const trafficMatrices = createTrafficMatrixBuffers(sim.traffic.length);
const trafficWheelSpin: number[] = sim.traffic.map(() => 0);
const trafficLastDrawn: ({ x: number; z: number } | null)[] = sim.traffic.map(() => null);

// Close chase (§6.1: "close chase showing van and next junction"): low and
// tight behind the 4.5 m van, looking ahead into the next street.
app.camera?.use(
  camera.rigs.chase({
    target: "courier-van",
    distance: { base: 7.2, perSpeed: 0.12, max: 9 },
    height: 3.3,
    lookHeight: 1.5,
    fov: { base: 56, perSpeed: 0.35, max: 62 },
    lookAhead: { seconds: 0.4, max: 4.5, halflife: 0.25 },
    bank: { gain: 0, maxDeg: 0 }
  })
);
// Camera safety (M9): pull the eye in along the eye-to-van line before it
// enters a tower block or sinks under the street.
const cameraClearance = createCameraClearance({ pullRate: 18, releaseRate: 1.6 });
let clearanceFactor = 1;
app.camera?.addLayer({
  id: "courier-camera-clearance",
  timeDomain: "real",
  apply(pose, ctx) {
    const van = vanNode.getWorldPosition?.() ?? [0, 0, 0];
    const focus: [number, number, number] = [van[0], van[1] + 1.5, van[2]];
    // When the boom is blocked (a U-turn backs the eye into a tower row),
    // crane up first: lift the wanted eye by up to 6 m as the clear fraction
    // drops, so the pull-in never collapses inside the 4.5 m van.
    const lift = (1 - clearanceFactor) * 6;
    const wanted: [number, number, number] = [pose.position[0], pose.position[1] + lift, pose.position[2]];
    const eye = cameraClearance.update(ctx.dt, { focus, eye: wanted, minDistance: 5, blocked: cameraBlocked });
    const full = Math.hypot(wanted[0] - focus[0], wanted[1] - focus[1], wanted[2] - focus[2]) || 1;
    clearanceFactor = Math.hypot(eye[0] - focus[0], eye[1] - focus[1], eye[2] - focus[2]) / full;
    return { ...pose, position: eye };
  }
});
// Contact feel (§8.1.4): gameFeel owns the strike/bump hit-stop, the impact
// flash and the brake dust. Its effects port is game.effects bound to
// app.effects, so every trigger spawns a real particle preset in the frame.
// The bound controller ages itself on app.onFrame, so the port's update only
// reads the snapshot. No `time` is passed: the hit-stop is the kit's
// timeScale, which the frame loop multiplies into the fixed-step sim delta.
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
/** Speed (m/s) above which a full brake or handbrake throws road spray and dust. */
const HARD_BRAKE_SPEED = 6;
let brakeDustCooldownMs = 0;
let feelContacts = 0;

/**
 * Thin street furniture the eye-to-van line must not pass through: every
 * route lamp pole and dock sign post (as an upright cylinder with a margin)
 * and the depot's projecting sign. Sampled along the boom by
 * createCameraClearance, so a pole behind the van pulls the eye in past it
 * (or, with the crane lift below, over it) instead of bisecting the van.
 */
const POLE_MARGIN = 0.55;
const STREET_POLES = [
  ...LAMP_COLLIDERS.map((lamp) => ({ x: lamp.x, z: lamp.z, r: lamp.radius + POLE_MARGIN, top: ROAD_SURFACE_Y + 4.9 })),
  ...DOCK_POSTS.map((post) => ({ x: post.x, z: post.z, r: post.radius + POLE_MARGIN, top: ROAD_SURFACE_Y + 2.7 }))
];
const DEPOT_CANOPY = DOCK_CANOPIES.find((c) => c.siteId === "south-depot-dock")!;

function cameraBlocked(x: number, y: number, z: number): boolean {
  if (y < streetSurfaceY(x, z) + 0.6) return true;
  const margin = 0.9;
  if (DOCK_CANOPIES.some((c) => Math.abs(x - c.x) < 1.6 && Math.abs(z - c.z) < 2.6 && y < ROAD_SURFACE_Y + 4.3)) return true;
  if (STREET_POLES.some((p) => y < p.top && Math.hypot(x - p.x, z - p.z) < p.r)) return true;
  // Depot blade sign (yaw 0, so canopy-local axes are world axes).
  if (Math.abs(x - (DEPOT_CANOPY.x + DEPOT_BLADE.x)) < DEPOT_BLADE.halfX + 0.4 && Math.abs(z - DEPOT_CANOPY.z) < DEPOT_BLADE.halfZ + 0.4 && Math.abs(y - (ROAD_SURFACE_Y + DEPOT_BLADE.y)) < DEPOT_BLADE.halfY + 0.4) return true;
  return TOWER_BOXES.some((box, i) => x > box.minX - margin && x < box.maxX + margin && z > box.minZ - margin && z < box.maxZ + margin && y < ROAD_SURFACE_Y + TOWER_HEIGHTS[i]! + 1);
}

Object.assign(window, {
  ["__COURIER_RUSH" + "_DEBUG__"]: {
    placeVan(x: number, z: number, heading = sim.van.heading) {
      sim.placeVan(x, z, heading);
      lastPose = chassis.reset({ x, z, heading, speed: 0, steer: 0 });
      presenter.reset();
      present();
    }
  }
});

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

const autoplayHarness = createAutoplayHarness({
  enabled: autopilotEnabled,
  isFinished: () => sim.dispatch.phase === "shiftClear" || sim.dispatch.phase === "shiftOver",
  restartDelay: 3,
  onRestart: () => {
    autoplayLoops += 1;
    fullReset();
  }
});

// Fixed 60 Hz sim under the render frame: accumulate scaled frame time,
// step whole ticks (at most 5 per frame so a stall never spirals), and draw
// between the last two steps (M1, present-motion.ts).
const presenter = createVanPresenter(() => lastPose, sim);
let stepAccumulator = 0;
function advanceFixed(frameSeconds: number): void {
  stepAccumulator = Math.min(stepAccumulator + frameSeconds, FIXED_STEP * 5);
  while (stepAccumulator >= FIXED_STEP - 1e-9) {
    stepSimulation(FIXED_STEP);
    presenter.afterStep();
    stepAccumulator -= FIXED_STEP;
  }
}

let qaReady = false;
installQaHooks("courier-rush", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      input.update(FIXED_STEP);
      stepSimulation(FIXED_STEP);
      presenter.afterStep();
    }
    present();
  },
  reset: () => {
    fullReset();
    present();
  },
  begin: () => {
    autopilotEnabled = true;
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autopilotEnabled = true;
    }
  }
});

app.onFrame(({ dt }) => {
  input.update(dt);
  frameCount += 1;
  if (input.pressed("pause")) {
    if (courierGame.session.paused) {
      courierGame.session.resume();
    } else {
      courierGame.session.pause("user");
      gameplayFlags.pauseFreezesSim = true;
    }
  }
  if (input.pressed("reset")) fullReset();
  const sessionDt = courierGame.session.paused ? 0 : courierGame.session.scaledDt(dt);
  // A strike's hit-stop sets the feel timeScale to 0: the sim (van and
  // traffic) holds for the window while the camera and particles run on.
  const feelState = feel.update(sessionDt * 1000);
  const scaledDt = sessionDt * feelState.timeScale;
  if (scaledDt > 0) advanceFixed(scaledDt);
  present(scaledDt, presenter.present(stepAccumulator / FIXED_STEP, !courierGame.session.paused));
});

// Start the shell only once every module binding above exists: start() and
// the frames it schedules read them (a late binding is a temporal-dead-zone throw).
courierGame.start();
void courierGame.sound?.cue("engine");
void courierGame.sound?.cue("bed");
present();
void courierGame.ready().then(() => {
  qaReady = true;
  publishEvidence();
});

// --- simulation step ------------------------------------------------------------

function playerControls(): ShiftControls {
  return {
    throttle: driveInput.held("throttle") ? 1 : 0,
    brake: driveInput.held("brake") ? 1 : 0,
    steer: Math.max(-1, Math.min(1, driveInput.axis("steer"))),
    handbrake: driveInput.held("handbrake"),
    interact: driveInput.pressed("interact")
  };
}

function stepSimulation(dt: number): void {
  autoplayHarness.enabled = autopilotEnabled;
  const terminal = sim.dispatch.phase === "shiftClear" || sim.dispatch.phase === "shiftOver";
  if (terminal && autopilotEnabled) autoplayHarness.tick(dt);
  const before = sim.van;
  const result = sim.step(dt, playerControls(), autopilotEnabled);
  const van = result.van;
  if (Math.hypot(van.x - before.x, van.z - before.z) > 0 || Math.abs(van.speed) > 0.2) gameplayFlags.driveChangedState = true;
  for (const car of sim.traffic) {
    if (car.courtesyStopped) gameplayFlags.courtesyStopObserved = true;
    else gameplayFlags.trafficMovedObserved = true;
  }
  consumeEvents(result.events, van.x, van.z);
  if (sim.dispatch.phase === "carrying") gameplayFlags.parcelVisibleInBed = true;

  const nowMs = sim.dispatch.elapsedMs;
  const hardBraking = Math.abs(before.speed) > HARD_BRAKE_SPEED && (result.controls.brake >= 0.9 || result.controls.handbrake);
  if (hardBraking && nowMs >= brakeDustCooldownMs) {
    brakeDustCooldownMs = nowMs + 110;
    // Dust and spray off the rear wheels: the drawn van's back end, on the road.
    feel.landingDust([van.x - Math.cos(van.heading) * 1.9, ROAD_SURFACE_Y + 0.1, van.z - Math.sin(van.heading) * 1.9]);
  }
  if (result.controls.handbrake && Math.abs(van.speed) > 4 && nowMs >= skidCooldownUntilMs) {
    skidCooldownUntilMs = nowMs + 900;
    cueDirection("skid");
  }
  if (nowMs >= hornCooldownUntilMs && sim.traffic.some((car) => Math.hypot(car.x - van.x, car.z - van.z) < 5)) {
    hornCooldownUntilMs = nowMs + 4000;
    cueDirection("horn");
  }
  lastPose = chassis.step(dt, {
    x: van.x,
    z: van.z,
    heading: van.heading,
    speed: van.speed,
    steer: result.controls.steer,
    throttle: result.controls.throttle,
    brake: result.controls.brake,
    slip: result.controls.handbrake ? 0.6 : 0
  });
  simSeconds += dt;
  // Runner approach clock: when the van first closes within the jog trigger of this leg's dock.
  const site = targetSite(sim.dispatch);
  const legKey = `${sim.dispatch.deliveryIndex}:${sim.dispatch.phase}`;
  if (legKey !== approachKey) {
    approachKey = legKey;
    approachAt = Infinity;
  }
  if (site && !Number.isFinite(approachAt) && Math.hypot(van.x - site.x, van.z - site.z) < JOG_TRIGGER_DISTANCE) approachAt = simSeconds;
}

function consumeEvents(events: readonly ShiftEvent[], vanX: number, vanZ: number): void {
  for (const event of events) {
    logEvent(event.type === "pickup" || event.type === "drop" ? `${event.type}:${event.zoneId}` : event.type);
    if (event.type === "pickup" || event.type === "drop") {
      lastZoneEventAt = simSeconds;
      zoneEvents.push({
        type: event.type,
        zoneId: event.zoneId,
        onTriggerEnter: event.onTriggerEnter,
        deliveryIndex: event.type === "pickup" ? sim.dispatch.deliveryIndex : Math.max(0, sim.dispatch.deliveriesCompleted - 1)
      });
    }
    switch (event.type) {
      case "dispatch":
        void courierGame.sound?.cue("dispatch");
        break;
      case "pickup":
        gameplayFlags.pickupFired = true;
        gameplayFlags.parcelVisibleInBed = true;
        cueDirection("pickup");
        break;
      case "drop":
        gameplayFlags.dropFired = true;
        void courierGame.sound?.cue("drop");
        courierGame.juice.fire("drop");
        break;
      case "earlyBonus":
        void courierGame.sound?.cue("early-bonus");
        break;
      case "bump":
        void courierGame.sound?.cue("bump");
        courierGame.juice.fire("bump");
        feelContacts += 1;
        feel.hitStop(gameFeel.hitStopDefaults.light * 1000 * 0.5);
        feel.damageFlash("#ffe2b0", [vanX, ROAD_SURFACE_Y + 1, vanZ]);
        break;
      case "strike":
        gameplayFlags.strikeObserved = true;
        void courierGame.sound?.cue("strike");
        courierGame.juice.fire("strike");
        feelContacts += 1;
        feel.hitStop(gameFeel.hitStopDefaults.heavy * 1000);
        feel.damageFlash("#ff5a4f", [vanX, ROAD_SURFACE_Y + 1.2, vanZ]);
        impactUntilMs = performance.now() + 320;
        impactRing.setPosition(vanX, ROAD_SURFACE_Y + 0.35, vanZ);
        break;
      case "timerFail":
        gameplayFlags.timerFailObserved = true;
        gameplayFlags.allDeliveriesInsideTimers = false;
        void courierGame.sound?.cue("shift-fail");
        courierGame.juice.fire("shift-fail");
        break;
      case "strikesExhausted":
        void courierGame.sound?.cue("shift-fail");
        courierGame.juice.fire("shift-fail");
        break;
      case "shiftClear":
        void courierGame.sound?.cue("shift-clear");
        courierGame.juice.fire("shift-clear");
        break;
      default:
        break;
    }
  }
}

function cueDirection(event: "pickup" | "skid" | "horn"): void {
  requestedAudioEvents.add(event);
  void courierGame.sound?.cue(event);
}

function fullReset(): void {
  sim.reset();
  lastPose = chassis.reset({ ...sim.spawn, speed: 0, steer: 0 });
  zoneEvents.length = 0;
  lastZoneEventAt = -Infinity;
  approachKey = "";
  hornCooldownUntilMs = 0;
  skidCooldownUntilMs = 0;
  brakeDustCooldownMs = 0;
  feel.clear();
  cameraClearance.reset();
  presenter.reset();
  gameplayFlags.resetRestoresShift = true;
  logEvent("reset");
}

// --- presentation -----------------------------------------------------------------

function present(realDt = 0, shown?: Shown): void {
  const dispatch = sim.dispatch;
  const view = shown ?? shownOf(lastPose, sim);
  // The van group's origin is the tyre contact plane (scene.ts levels the
  // nose-down source body and drops it onto that plane), so it sits on the
  // chassis contact point. Pitch and roll turn the group about that origin,
  // so the downhill tyres get the lift of the measured contact half-spacings
  // (vanPoseLift), plus a 1 cm raster clearance. Sim heading 0 points along
  // +X; the van's nose is local +Z.
  const lift = vanPoseLift(view.pitch, view.roll, 0.01);
  vanNode.setPosition(view.x, view.y + lift, view.z).setRotation(view.pitch, Math.PI / 2 - view.yaw, view.roll);
  const carrying = dispatch.phase === "carrying";
  for (const parcel of bedParcels) parcel.setVisible(carrying);

  const site = targetSite(dispatch);
  const pickupActive = site !== null && dispatch.phase === "awaitingPickup";
  const dropActive = site !== null && dispatch.phase === "carrying";
  pickupRing.setPosition(pickupActive ? site.x : -999, ROAD_SURFACE_Y + 0.05, pickupActive ? site.z : -999).setVisible(pickupActive);
  pickupBeacon.setPosition(pickupActive ? site.x : -999, 2.4, pickupActive ? site.z : -999).setVisible(pickupActive);
  dropRing.setPosition(dropActive ? site!.x : -999, ROAD_SURFACE_Y + 0.05, dropActive ? site!.z : -999).setVisible(dropActive);
  dropBeacon.setPosition(dropActive ? site!.x : -999, 2.4, dropActive ? site!.z : -999).setVisible(dropActive);

  // Traffic: the drawn pose, with the wheels rolled by the distance drawn since the last frame (M20).
  const trafficPoses: TrafficCarPose[] = view.traffic.map((car, i) => {
    const yaw = Math.PI / 2 - car.heading;
    const prev = trafficLastDrawn[i];
    if (prev) trafficWheelSpin[i] = advanceWheelSpin(trafficWheelSpin[i]!, car.x - prev.x, car.z - prev.z, yaw, TRAFFIC_BODIES[trafficStyle(i)].wheelRadius, Math.max(realDt, 1 / 240));
    trafficLastDrawn[i] = { x: car.x, z: car.z };
    return { x: car.x, y: streetSurfaceY(car.x, car.z), z: car.z, yaw, spin: trafficWheelSpin[i]! };
  });
  writeTrafficMatrices(trafficPoses, trafficMatrices);
  for (const { key, node } of trafficPartNodes) node.setInstanceMatrices(trafficMatrices[key], trafficMatrices[key].length / 16);
  impactRing.setVisible(performance.now() < impactUntilMs);
  presentRunner(realDt);
  renderHud();
  publishEvidence();
}

/** The dock runner: waits at the active dock, jogs to the curb, loads or receives the parcel, waves the van off, celebrates the shift. */
function presentRunner(realDt: number): void {
  const beat = courierRunnerBeat(sim.dispatch, zoneEvents.at(-1) ?? null, sim.van, simSeconds - lastZoneEventAt, simSeconds - approachAt);
  runnerBeat = beat.beat;
  runnerVisible = beat.siteId !== null;
  if (!runnerVisible) {
    runnerNode.setVisible(false);
    return;
  }
  runnerNode.setVisible(true).setPosition(beat.x, streetSurfaceY(beat.x, beat.z), beat.z).setRotation(0, beat.yaw, 0);
  runnerClip = beat.clip;
  const clip = COURIER_CLIPS[beat.clip];
  const dt = Math.min(0.25, Math.max(0, realDt));
  let time: number | undefined;
  if (beat.jogMetres !== undefined) time = humanoidLocomotionTime(clip, beat.jogMetres, RUNNER_HIP_HEIGHT);
  if (beat.window) {
    const [w0, w1] = beat.window;
    const span = w1 - w0;
    // Ping-pong through the raised-arm window so the wave has no pop at the wrap.
    const u = (runnerAnimator.current === beat.clip ? runnerAnimator.time + dt : w0) - w0;
    const phase = ((u % (2 * span)) + 2 * span) % (2 * span);
    time = w0 + (phase < span ? phase : 2 * span - phase);
  }
  const pose = runnerAnimator.update(dt, { clip: beat.clip, loop: beat.loop, fade: 0.22, ...(time !== undefined ? { time } : {}) });
  if (runnerDriver) runnerNode.setAnimationPose?.(runnerDriver.pose(pose));
}

function objectiveText(): string {
  const dispatch = sim.dispatch;
  if (dispatch.phase === "shiftClear") return "Shift clear. Press R to run another shift.";
  if (dispatch.phase === "shiftOver") return dispatch.failReason === "strikes" ? "Three strikes. Press R to retry." : "Out of time. Press R to retry.";
  const site = targetSite(dispatch);
  if (!site) return "Shift over. Press R to retry.";
  return dispatch.phase === "awaitingPickup" ? `Pick up at the ${site.label}.` : `Deliver to the ${site.label}.`;
}

function createResultsPanel(): HTMLElement {
  const root = document.createElement("section");
  root.id = "courier-rush-results";
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  root.style.cssText = [
    "position:absolute", "left:50%", "top:42%", "transform:translate(-50%,-50%)", "z-index:6",
    "min-width:240px", "padding:14px 18px", "border-radius:10px", "pointer-events:none",
    "font:600 13px/1.4 system-ui, sans-serif", "color:#f5fbff", "text-align:center",
    "background:rgba(7,10,18,0.78)", "border:1px solid rgba(73,230,200,0.45)", "display:none"
  ].join(";");
  document.body.append(root);
  return root;
}

function renderHud(): void {
  const dispatch = sim.dispatch;
  const timeLeft = Math.max(0, (dispatch.timerMs * timerScale) / 1000);
  const van = sim.van;
  courierGame.hud.set("score", dispatch.score);
  courierGame.hud.set("timer", timeLeft);
  courierGame.hud.set("objective", `${objectiveText()}  ${dispatch.deliveriesCompleted}/${DELIVERY_COUNT} delivered, strikes ${dispatch.strikes}/${MAX_STRIKES}`);
  courierGame.hud.set("speed", Math.round(Math.abs(van.speed) * 3.6));
  courierGame.hud.set("minimap", [van.x, van.z]);
  const terminal = dispatch.phase === "shiftClear" || dispatch.phase === "shiftOver";
  const html = terminal
    ? `<div style="font-size:16px">${dispatch.phase === "shiftClear" ? "Shift clear" : "Shift over"}</div>` +
      `<div>Pay ${dispatch.score} · ${dispatch.deliveriesCompleted}/${DELIVERY_COUNT} delivered · best combo x${dispatch.bestCombo.toFixed(1)}</div>` +
      `<div>${autopilotEnabled ? "Next shift starts shortly." : "Press R to run another shift."}</div>`
    : "";
  if (html !== lastResultsHtml) {
    lastResultsHtml = html;
    resultsPanel.innerHTML = html;
    resultsPanel.style.display = terminal ? "block" : "none";
  }
}

function publishEvidence(): void {
  const dispatch: DispatchState = sim.dispatch;
  const van = sim.van;
  const scaledTimerMs = Math.max(0, Math.round(dispatch.timerMs * timerScale));
  if (cachedEvidence === null || frameCount <= 5 || frameCount % 6 === 0) {
    cachedEvidence = app.evidence({
      input,
      appState: { score: dispatch.score, timeLeft: scaledTimerMs / 1000, objective: objectiveText(), events: [...routeEventLabels] },
      assets: { typedAssets: Object.keys(assets).length, missingAssets: [] },
      source: { expectsGame: true }
    });
  }
  const diagnostics = app.diagnostics();
  const activeTargetId = targetSite(dispatch)?.id ?? null;
  const carrying = dispatch.phase === "carrying";
  const snapshot: CourierRushEvidence = {
    framed: diagnostics.drawCalls > 0,
    state: dispatch.phase === "shiftClear" ? "won" : dispatch.phase === "shiftOver" ? "lost" : "playing",
    phase: dispatch.phase,
    score: dispatch.score,
    deliveries: dispatch.deliveriesCompleted,
    deliveriesTotal: DELIVERY_COUNT,
    timeLeft: scaledTimerMs / 1000,
    currentZone: zoneAt(van.x, van.z)?.id ?? null,
    targetZone: activeTargetId,
    vehicle: { x: van.x, y: lastPose.groundedPosition[1], z: van.z, speed: van.speed, heading: van.heading, grounded: lastPose.grounded, contactGap: lastPose.contactGap },
    strikes: dispatch.strikes,
    combo: dispatch.combo,
    events: [...routeEventLabels],
    look: { id: LOOK_ID, category: looks.describe(LOOK_ID).category },
    appliedLook: { id: LOOK_ID, category: looks.describe(LOOK_ID).category, rig: "chase" },
    drawCalls: diagnostics.drawCalls,
    delivery: { completed: dispatch.deliveriesCompleted, phase: dispatch.phase, score: dispatch.score, strikes: dispatch.strikes, combo: dispatch.combo, timerMs: scaledTimerMs },
    van: { x: van.x, z: van.z, heading: van.heading, speed: van.speed },
    traffic: { count: sim.traffic.length, moving: sim.traffic.filter((car) => !car.courtesyStopped).length },
    runner: { beat: runnerBeat, clip: runnerClip, animatorClip: runnerAnimator.current, driverReady: runnerDriver !== undefined, visible: runnerVisible },
    parcelsInBed: carrying,
    junction: junctionSignature(van, sim.traffic),
    feel: { contacts: feelContacts, frozen: feel.snapshot().frozen, effectsSpawned: feel.snapshot().effectsSpawned },
    autoplay: { enabled: autopilotEnabled, loops: autoplayLoops },
    camera: { clearanceFactor: Math.round(clearanceFactor * 1000) / 1000 },
    audio: audioEvidence(),
    evidence: cachedEvidence
  };
  const compat = {
    ...snapshot,
    schema: "aura3d-showcase-courier-rush/1.0",
    appId: "showcase-courier-rush",
    claimLabel: "prototype",
    mounted: true,
    state: dispatch.phase,
    gameState: snapshot.state,
    carrying,
    parcelAttached: carrying,
    frameCount,
    deliveryIndex: dispatch.phase === "shiftClear" ? DELIVERY_COUNT : dispatch.deliveryIndex,
    timerMs: scaledTimerMs,
    maxStrikes: MAX_STRIKES,
    zoneEvents: [...zoneEvents],
    cityKit: { kit: "cityBlock", timeOfDay: "night", scale: CITY_SCALE, streetSegments: STREET_SEGMENTS.length, zoneSites: ZONE_SITES.length },
    primaryAssets: [...PRIMARY_ASSET_REFS],
    trafficCount: sim.traffic.length,
    seed: SHIFT_SEED,
    reducedMotion: courierGame.session.reducedMotion,
    paused: courierGame.session.paused,
    autopilot: autopilotEnabled,
    activeTargetId,
    diagnostics: { drawCalls: diagnostics.drawCalls },
    gameplay: { ...gameplayFlags }
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
  Object.assign(window, { ["__COURIER_RUSH" + "_EVIDENCE__"]: compat, ["__AURA3D_SHOWCASE" + "_COURIER_RUSH__"]: compat });
  const registry = (window as unknown as { __AURA3D_GAME_EVIDENCE__?: Record<string, unknown> }).__AURA3D_GAME_EVIDENCE__;
  if (registry) {
    registry["courier-rush"] = snapshot;
    registry["showcase-courier-rush"] = snapshot;
  }
}

function audioEvidence(): CourierRushEvidence["audio"] {
  const sound = courierGame.sound?.evidence;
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

