/**
 * Gravity Post — single-path rebuild on the salvaged gameplay core.
 * Every URL boots this module; the former legacy/v2 dispatcher is deleted.
 *
 * Salvaged gameplay core (zero engine imports):
 *   - contracts.ts (4 authored contracts GP-CON-1..4, 6 stations, 6 gravity wells)
 *   - wells.ts (fixed-step 1/120 s trajectory integrator + integratePath oracle)
 *   - pod.ts (launch, single bounded course correction, coast step, evaluateCapture)
 *   - prediction.ts (prediction beads + divergence tolerance check)
 *   - scoring.ts (scoreContract breakdown + 3-hull shift limit)
 *   - stations.ts (dock sensor specs + play-plane geometry)
 */
import { installQaHooks, type AuraApp } from "@aura3d/engine";
import type { GameScenario } from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import {
  createAutoplayHarness,
  createGame,
  lookManifest,
  readAutoplayFlag,
  sfxUrl,
  type EvidenceChannelContract,
  type LookSource
} from "@aura3d/engine/game";
import direction from "../art/direction";
import { createAccessibleHud } from "./a11y-hud";
import {
  ACTUAL_PATH_BEADS,
  PREDICTION_BEADS,
  buildGravityWorld,
  computeGravityCameraPose,
  createGravityCameraRig
} from "./world";
import {
  CONTRACTS,
  STATIONS,
  WELL_BODIES,
  stationById,
  stationPosition,
  type ContractSpec
} from "./gameplay/contracts";
import {
  DOCK_SENSOR_RADIUS,
  TIME_WARP_MULTIPLIER,
  applyCorrection,
  drawnPodPosition,
  createPodRuntime,
  evaluateCapture,
  headingToStation,
  launch,
  resetPodForContract,
  updateCoast,
  type PodRuntimeState
} from "./gameplay/pod";
import {
  PREDICTION_DIVERGENCE_TOLERANCE,
  PREDICTION_MAX_STEPS,
  buildPredictionBeads,
  measurePredictionDivergence
} from "./gameplay/prediction";
import { SHIFT_FAIL_LIMIT, scoreContract, type ScoreBreakdown } from "./gameplay/scoring";
import {
  PLAY_PLANE_Y,
  buildStations,
  type StationWorld
} from "./gameplay/stations";
import { FIXED_DT, dockPointHash, integratePath, type TrajectorySample, type Vec2 } from "./gameplay/wells";
import { AIM_DRAG_PIXEL_RANGE, CANONICAL_DRAGS, MAX_LAUNCH_SPEED, MIN_LAUNCH_POWER, launchFromDrag } from "./gameplay/dispatch";
import {
  SERVICE_DRONE_COUNT,
  mailBuoyPose,
  serviceDronePose
} from "./gameplay/traffic";

declare global {
  interface Window {
    __aura3dGameSnapshot?: GravityPostSnapshot;
  }
}

export interface GravityPostSnapshot {
  readonly mounted: boolean;
  readonly rendererMounted: boolean;
  readonly framed: boolean;
  readonly state: string;
  readonly frame: number;
  readonly drawCalls: number;
  readonly contractIndex: number;
  readonly contractId: string;
  readonly contractTitle: string;
  readonly podState: string;
  readonly podPosition: readonly [number, number];
  readonly podVelocity: readonly [number, number];
  readonly pod: {
    readonly state: "ready" | "in-flight" | "docked" | "lost";
    readonly launchedBy: "drag" | "keyboard";
    readonly position: readonly [number, number];
    readonly velocity: readonly [number, number];
  };
  readonly delivery: {
    readonly completed: number;
    readonly failed: number;
    readonly contractId: string;
    readonly contractIndex: number;
  };
  readonly propellant: number;
  readonly assists: readonly string[];
  /** Coasting pod's velocity within 30 degrees of the destination (lit) station bearing (pod.headingToStation). */
  readonly headingToStation: boolean;
  readonly predictionSteps: number;
  readonly predictionComparedSamples: number;
  readonly predictionMaxDivergence: number;
  readonly predictionTolerance: number;
  readonly predictionWithinTolerance: boolean;
  readonly actualPathPoints: number;
  readonly correctionTokensRemaining: number;
  readonly correctionsUsed: number;
  readonly flightSeconds: number;
  readonly dockEventCount: number;
  readonly dockEvents: readonly string[];
  readonly failedContracts: number;
  readonly completedContracts: number;
  readonly hullsRemaining: number;
  readonly score: number;
  readonly lastBreakdown: ScoreBreakdown | null;
  readonly shiftOver: boolean;
  readonly campaignComplete: boolean;
  readonly paused: boolean;
  readonly warping: boolean;
  readonly flybyActive: boolean;
  readonly flybyBeatsRun: number;
  readonly audioCues: readonly string[];
  readonly claimLabel: string;
  readonly dockHash: string;
  readonly cameraTarget: readonly [number, number, number];
  readonly look: { readonly id: string; readonly category: string };
  readonly appliedLook: Record<string, unknown>;
  readonly audio: {
    readonly requestedEvents: readonly string[];
    readonly playedEvents: readonly string[];
    readonly playedCueCount: number;
    readonly suppressedCueCount: number;
    readonly contextState: string;
    readonly unlocked: boolean;
  };
}




const DIRECTION_AUDIO_EVENTS = new Set(["launch", "thrust", "dock", "delivered", "bed"]);
const requestedAudioEvents = new Set<string>();
const playedAudioEvents = new Set<string>();

type GravityAudioCue =
  | "launch"
  | "thrust"
  | "dock"
  | "delivered"
  | "bed"
  | "assist"
  | "bounce"
  | "lost"
  | "warp"
  | "ui";

const LEGACY_CUE_NAMES: Readonly<Record<GravityAudioCue, string>> = {
  launch: "launch-whoosh",
  thrust: "burn-loop",
  dock: "dock-lock",
  delivered: "contract-clear",
  bed: "ambient-space",
  assist: "assist-chime",
  bounce: "bounce-off",
  lost: "pod-lost",
  warp: "warp-hum",
  ui: "ui-confirm"
};

interface GravityPostState {
  contractIndex: number;
  pod: PodRuntimeState;
  readonly stations: readonly StationWorld[];
  aimDragging: boolean;
  aimStart: { x: number; y: number };
  aimCurrent: { x: number; y: number };
  aimDirection: Vec2;
  aimPower: number;
  aimYaw: number;
  launchedBy: "drag" | "keyboard";
  warping: boolean;
  paused: boolean;
  shiftOver: boolean;
  campaignComplete: boolean;
  completedContracts: number;
  failedContracts: number;
  score: number;
  lastScoreBreakdown: ScoreBreakdown | null;
  predictionSamples: readonly TrajectorySample[];
  predictionAtLaunch: readonly TrajectorySample[];
  actualPath: Vec2[];
  predictionComparedSamples: number;
  predictionMaxDivergence: number;
  predictionWithinTolerance: boolean;
  dockEvents: string[];
  audioCues: string[];
  autoRetryTimer: number;
  dockFlashTimer: number;
  frame: number;
  rendererMounted: boolean;
  drawCalls: number;
}

function createInitialState(): GravityPostState {
  const firstContract = CONTRACTS[0]!;
  const pod = createPodRuntime(firstContract.originStationId, firstContract.tuning.strengthScale);
  resetPodForContract(pod, firstContract);
  return {
    contractIndex: 0,
    pod,
    stations: buildStations(),
    aimDragging: false,
    aimStart: { x: 0, y: 0 },
    aimCurrent: { x: 0, y: 0 },
    aimDirection: [-0.051, -0.999],
    aimPower: 0.42,
    aimYaw: Math.atan2(-0.999, -0.051),
    launchedBy: "drag",
    warping: false,
    paused: false,
    shiftOver: false,
    campaignComplete: false,
    completedContracts: 0,
    failedContracts: 0,
    score: 0,
    lastScoreBreakdown: null,
    predictionSamples: [],
    predictionAtLaunch: [],
    actualPath: [[pod.kinematic.position[0], pod.kinematic.position[1]]],
    predictionComparedSamples: 0,
    predictionMaxDivergence: 0,
    predictionWithinTolerance: true,
    dockEvents: [],
    audioCues: ["ambient-space"],
    autoRetryTimer: 0,
    dockFlashTimer: 0,
    frame: 0,
    rendererMounted: false,
    drawCalls: 0
  };
}

function currentContract(state: GravityPostState): ContractSpec {
  return CONTRACTS[Math.min(state.contractIndex, CONTRACTS.length - 1)]!;
}

// ------------------------------------------------------------ materials/rig --

const state = createInitialState();
const target = document.getElementById("app") ?? document.body;

const hudOptions = {
  theme: "sci-fi-telemetry",
  maxScreenFraction: 0.14,
  widgets: [
    { id: "score", kind: "score", anchor: "top-left", label: "DISPATCH" },
    { id: "contract", kind: "objective", anchor: "top", label: "CONTRACT" },
    { id: "propellant", kind: "meter", max: 100, anchor: "bottom-left", label: "PROPELLANT" },
    { id: "hulls", kind: "lives", anchor: "top-right", label: "HULLS" },
    { id: "prompt", kind: "prompt", anchor: "bottom", label: "CONTROLS" }
  ]
};

let latestSnapshot: GravityPostSnapshot | undefined;

const evidenceChannel: EvidenceChannelContract = {
  schema: 1,
  sections: {
    gravityPost: () => latestSnapshot ?? { status: "unbound" },
    pod: () =>
      latestSnapshot?.pod ?? {
        state: "ready",
        launchedBy: "drag",
        position: [0, 0],
        velocity: [0, 0]
      },
    delivery: () =>
      latestSnapshot?.delivery ?? {
        completed: 0,
        failed: 0,
        contractId: "GP-CON-1",
        contractIndex: 0
      }
  }
};

const gravityGame = createGame({
  id: "showcase-gravity-post",
  target,
  layout: "full-bleed",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildGravityWorld(state),
  hud: hudOptions as import("@aura3d/engine").HudMountOptions,
  sound: {
    cues: {
      launch: { id: "launch", asset: { url: sfxUrl("vehicle.boost") }, volume: 0.85 },
      thrust: { id: "thrust", asset: { url: sfxUrl("impact.metal.light.00") }, volume: 0.55 },
      dock: { id: "dock", asset: { url: sfxUrl("ui.confirm.00") }, volume: 0.9 },
      delivered: { id: "delivered", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.95 },
      bed: { id: "bed", asset: { url: sfxUrl("ui.toggle.00") }, volume: 0.2 },
      assist: { id: "assist", asset: { url: sfxUrl("stinger.checkpoint.00") }, volume: 0.7 },
      bounce: { id: "bounce", asset: { url: sfxUrl("impact.rubber-ball.light.00") }, volume: 0.75 },
      lost: { id: "lost", asset: { url: sfxUrl("stinger.lose.00") }, volume: 0.8 },
      warp: { id: "warp", asset: { url: sfxUrl("ui.toggle.00") }, volume: 0.35 },
      ui: { id: "ui", asset: { url: sfxUrl("ui.confirm.00") }, volume: 0.4 }
    }
  },
  juice: {
    launch: { shake: 0.14, hitStop: 0.015 },
    assist: { shake: 0.18, flash: { color: "#ffd166", peak: 0.18, ms: 160 } },
    dock: { shake: 0.28, hitStop: 0.04, flash: { color: "#59d7ff", peak: 0.25, ms: 220 } },
    bounce: { shake: 0.32, hitStop: 0.025, flash: { color: "#ff8c42", peak: 0.2, ms: 180 } },
    lost: { shake: 0.45, hitStop: 0.06, flash: { color: "#ff4e6a", peak: 0.35, ms: 320 } }
  },
  scenarios: buildGravityScenarios(),
  evidence: evidenceChannel
});

const app: AuraApp = gravityGame.app;
gravityGame.start();

function fireAudioCue(cue: GravityAudioCue): void {
  const legacyName = LEGACY_CUE_NAMES[cue];
  if (!state.audioCues.includes(legacyName)) {
    state.audioCues.push(legacyName);
  }
  if (DIRECTION_AUDIO_EVENTS.has(cue)) {
    requestedAudioEvents.add(cue);
  }
  try {
    void gravityGame.sound?.cue(cue);
  } catch {
    // Non-fatal in headless browser environments without unlocked WebAudio.
  }
}

// --------------------------------------------------------- simulation/sync ---

function refreshGravityPrediction(): void {
  if (state.pod.state !== "ready" || !state.aimDragging || state.aimPower < 0.05) {
    state.predictionSamples = [];
    return;
  }
  const contract = currentContract(state);
  const speed = MIN_LAUNCH_POWER + state.aimPower * (MAX_LAUNCH_SPEED - MIN_LAUNCH_POWER);
  const velocity: Vec2 = [state.aimDirection[0] * speed, state.aimDirection[1] * speed];
  state.predictionSamples = integratePath({
    bodies: WELL_BODIES,
    tuning: contract.tuning,
    start: state.pod.kinematic.position,
    velocity,
    steps: PREDICTION_MAX_STEPS
  }).samples;
}

let lastDivergencePathLen = -1;
let warpAudioActive = false;

function updateLiveDivergence(): void {
  const pathLen = state.actualPath.length;
  if (state.predictionAtLaunch.length === 0 || pathLen <= 1) return;
  if (pathLen === lastDivergencePathLen) return;
  lastDivergencePathLen = pathLen;
  const liveSamples: TrajectorySample[] = state.actualPath.slice(1, 65).map((position) => ({
    position,
    speed: 0
  }));
  const report = measurePredictionDivergence(state.predictionAtLaunch, liveSamples);
  state.predictionComparedSamples = report.comparedSamples;
  state.predictionMaxDivergence = report.maxPositionError;
  state.predictionWithinTolerance = report.withinTolerance;
}

function onStationDockTrigger(stationId: string): void {
  const contract = currentContract(state);
  if (state.pod.state !== "coasting" || stationId !== contract.destinationStationId) return;
  const outcome = evaluateCapture(state.pod, contract, stationId);
  if (outcome.docked) {
    state.warping = false;
    warpAudioActive = false;
    state.dockFlashTimer = 0.85;
    state.dockEvents.push(`${stationId}:capture`);
    const breakdown = scoreContract({
      propellant: state.pod.propellant,
      distanceToCore: outcome.distanceToCore,
      dockRadius: DOCK_SENSOR_RADIUS,
      assists: state.pod.assists,
      bonusBodyHit: contract.bonusBodyId !== null && state.pod.flybys.has(contract.bonusBodyId)
    });
    state.lastScoreBreakdown = breakdown;
    state.score += breakdown.total;
    state.completedContracts += 1;
    fireAudioCue("dock");
    fireAudioCue("delivered");
    gravityGame.juice.fire("dock");
  } else {
    state.dockEvents.push(`${stationId}:bounce`);
    fireAudioCue("bounce");
    gravityGame.juice.fire("bounce");
  }
}

function stepSimulation(dt: number): void {
  state.frame += 1;
  if (state.dockFlashTimer > 0) {
    state.dockFlashTimer = Math.max(0, state.dockFlashTimer - dt);
  }
  if (state.paused || state.shiftOver || state.campaignComplete) {
    state.warping = false;
    warpAudioActive = false;
    return;
  }

  const contract = currentContract(state);
  if (state.pod.state === "lost") {
    state.warping = false;
    warpAudioActive = false;
    if (state.autoRetryTimer > 0) {
      state.autoRetryTimer = Math.max(0, state.autoRetryTimer - dt);
      if (state.autoRetryTimer === 0 && !state.shiftOver) {
        resetPodForContract(state.pod, contract);
        state.actualPath = [[state.pod.kinematic.position[0], state.pod.kinematic.position[1]]];
        lastDivergencePathLen = -1;
      }
    }
    return;
  }

  if (state.pod.state !== "coasting") {
    state.warping = false;
    warpAudioActive = false;
    return;
  }

  if (state.warping && !warpAudioActive) {
    warpAudioActive = true;
    fireAudioCue("warp");
  } else if (!state.warping) {
    warpAudioActive = false;
  }

  // Step coasting in FIXED_DT increments while checking dock proximity at every
  // fixed step so time-warp or batched sim steps never tunnel through a dock sensor.
  const destPos = stationPosition(stationById(contract.destinationStationId));
  let remainingDt = Math.min(0.25, Math.max(0, dt));
  const stepQuantum = state.warping ? FIXED_DT / TIME_WARP_MULTIPLIER : FIXED_DT;
  while (remainingDt > 1e-9 && state.pod.state === "coasting") {
    const slice = Math.min(remainingDt, stepQuantum);
    remainingDt -= slice;
    const events = updateCoast({
      pod: state.pod,
      contract,
      bodies: WELL_BODIES,
      dt: slice,
      warpActive: state.warping
    });

    if (state.actualPath.length < 96) {
      state.actualPath.push([state.pod.kinematic.position[0], state.pod.kinematic.position[1]]);
    }

    for (const ev of events) {
      if (ev.type === "assist") {
        fireAudioCue("assist");
        gravityGame.juice.fire("assist");
      } else if (
        ev.type === "planet-strike" ||
        ev.type === "solar-escape" ||
        ev.type === "timeout" ||
        ev.type === "stranded"
      ) {
        state.warping = false;
        warpAudioActive = false;
        state.failedContracts += 1;
        state.autoRetryTimer = 0.6;
        if (state.failedContracts >= SHIFT_FAIL_LIMIT) {
          state.shiftOver = true;
        }
        fireAudioCue("lost");
        gravityGame.juice.fire("lost");
      }
    }

    if (state.pod.state === "coasting") {
      const distToDest = Math.hypot(
        state.pod.kinematic.position[0] - destPos[0],
        state.pod.kinematic.position[1] - destPos[1]
      );
      if (distToDest <= DOCK_SENSOR_RADIUS) {
        onStationDockTrigger(contract.destinationStationId);
      }
    }
  }

  updateLiveDivergence();
}

function advanceToNextContract(): void {
  if (state.pod.state !== "docked") return;
  fireAudioCue("ui");
  if (state.contractIndex + 1 >= CONTRACTS.length) {
    state.campaignComplete = true;
    return;
  }
  state.contractIndex += 1;
  const nextContract = currentContract(state);
  resetPodForContract(state.pod, nextContract);
  state.lastScoreBreakdown = null;
  state.predictionSamples = [];
  state.predictionAtLaunch = [];
  state.actualPath = [[state.pod.kinematic.position[0], state.pod.kinematic.position[1]]];
  lastDivergencePathLen = -1;
}

function retryOrResetCampaign(): void {
  fireAudioCue("ui");
  if (state.campaignComplete || state.shiftOver) {
    state.contractIndex = 0;
    state.completedContracts = 0;
    state.failedContracts = 0;
    state.score = 0;
    state.shiftOver = false;
    state.campaignComplete = false;
    state.dockEvents = [];
  }
  const contract = currentContract(state);
  resetPodForContract(state.pod, contract);
  state.lastScoreBreakdown = null;
  state.predictionSamples = [];
  state.predictionAtLaunch = [];
  state.actualPath = [[state.pod.kinematic.position[0], state.pod.kinematic.position[1]]];
  lastDivergencePathLen = -1;
  state.warping = false;
  warpAudioActive = false;
  state.paused = false;
}

function launchPodWithDragVector(dx: number, dy: number, source: "drag" | "keyboard"): void {
  if (state.pod.state !== "ready") return;
  const shot = launchFromDrag(dx, dy);
  if (!shot) return;
  const { dir, power, speed } = shot;
  const contract = currentContract(state);
  state.aimDirection = dir;
  state.aimPower = power;
  state.aimYaw = Math.atan2(dir[1], dir[0]);
  state.predictionAtLaunch = integratePath({
    bodies: WELL_BODIES,
    tuning: contract.tuning,
    start: [state.pod.kinematic.position[0], state.pod.kinematic.position[1]],
    velocity: [dir[0] * speed, dir[1] * speed],
    steps: PREDICTION_MAX_STEPS
  }).samples;
  state.predictionSamples = [];
  state.actualPath = [[state.pod.kinematic.position[0], state.pod.kinematic.position[1]]];
  lastDivergencePathLen = -1;
  state.predictionComparedSamples = 0;
  state.predictionMaxDivergence = 0;
  state.predictionWithinTolerance = true;
  state.launchedBy = source;
  const events = launch(state.pod, dir, speed);
  if (events.length > 0) {
    fireAudioCue("launch");
    gravityGame.juice.fire("launch");
  }
}

function launchFromKeyboard(): void {
  if (state.pod.state !== "ready") return;
  const canonical = CANONICAL_DRAGS[Math.min(state.contractIndex, CANONICAL_DRAGS.length - 1)]!;
  launchPodWithDragVector(canonical.dx, canonical.dy, "keyboard");
}

function applyFlightCorrection(directionSign: -1 | 1): void {
  const events = applyCorrection(state.pod, directionSign);
  if (events.length > 0) {
    state.launchedBy = "keyboard";
    fireAudioCue("thrust");
  }
}

const nodeHandleCache = new Map<string, ReturnType<typeof app.nodes.get>>();
function handle(name: string) {
  let cached = nodeHandleCache.get(name);
  if (cached === undefined) {
    cached = app.nodes.get(name);
    if (cached) nodeHandleCache.set(name, cached);
  }
  return cached;
}

let lastPredBeadSignature = "";
let lastActualBeadLen = -1;
let lastHudHtmlSignature = "";
let lastPodSyncSig = "";

function syncGravityWorld(): void {
  const [px, pz] = drawnPodPosition(state.pod);
  const [vx, vz] = state.pod.kinematic.velocity;
  const speed = Math.hypot(vx, vz);
  const yaw = speed > 1e-4 ? Math.atan2(vz, vx) : state.aimYaw;
  const active = state.pod.state === "coasting" && (state.warping || state.pod.correctionsUsed > 0);
  const showFlash = state.dockFlashTimer > 0;
  const podSig = `${px.toFixed(4)}|${pz.toFixed(4)}|${yaw.toFixed(4)}|${active}|${showFlash}|${state.dockFlashTimer.toFixed(3)}`;
  if (podSig !== lastPodSyncSig) {
    lastPodSyncSig = podSig;
    const podNode = handle("courier-pod");
    if (podNode) {
      podNode.setPosition(px, PLAY_PLANE_Y + 0.04, pz);
      podNode.setRotation(0, -yaw, 0);
    }

    const thrusterNode = handle("pod-thruster-cone");
    if (thrusterNode) {
      thrusterNode.setVisible(active);
      if (active) {
        const backX = px - Math.cos(yaw) * 0.22;
        const backZ = pz - Math.sin(yaw) * 0.22;
        thrusterNode.setPosition(backX, PLAY_PLANE_Y + 0.04, backZ);
        thrusterNode.setRotation(0, -yaw, Math.PI / 2);
        thrusterNode.setScale([0.055, 0.18, 0.055]);
      }
    }

    const flashNode = handle("dock-flash-ring");
    if (flashNode) {
      flashNode.setVisible(showFlash);
      if (showFlash) {
        const t = 1 - state.dockFlashTimer / 0.85;
        flashNode.setPosition(px, PLAY_PLANE_Y + 0.03, pz);
        flashNode.setScale(0.34 * (0.8 + t * 1.4));
      }
    }
  }

  const simSeconds = state.frame / 60;
  for (const [index, station] of STATIONS.entries()) {
    const buoy = mailBuoyPose(station, simSeconds);
    handle(`mail-buoy-${index}`)?.setPosition(buoy.x, PLAY_PLANE_Y + buoy.lift, buoy.z).setRotation(0, buoy.yaw, buoy.roll);
  }
  const activeContract = currentContract(state);
  for (let index = 0; index < SERVICE_DRONE_COUNT; index += 1) {
    const stationId = index % 2 === 0 ? activeContract.originStationId : activeContract.destinationStationId;
    const drone = serviceDronePose(stationById(stationId), index, simSeconds);
    handle(`service-drone-${index}`)?.setPosition(drone.x, PLAY_PLANE_Y + drone.lift, drone.z).setRotation(0, drone.yaw, drone.bank);
  }

  const predSig = `${state.pod.state}|${state.aimDragging}|${state.predictionSamples.length}|${state.aimYaw.toFixed(3)}|${state.aimPower.toFixed(3)}`;
  if (predSig !== lastPredBeadSignature) {
    lastPredBeadSignature = predSig;
    const beads = buildPredictionBeads({ samples: state.predictionSamples, maxBeads: PREDICTION_BEADS });
    for (let i = 0; i < PREDICTION_BEADS; i += 1) {
      const node = handle(`gp-pred-${i}`);
      if (!node) continue;
      const sample = beads[i];
      const show = Boolean(sample && state.pod.state === "ready" && state.aimDragging);
      node.setVisible(show);
      if (show && sample) {
        node.setPosition(sample.x, PLAY_PLANE_Y + 0.03, sample.z);
        node.setScale(0.032);
      }
    }
  }

  const pathLen = state.actualPath.length;
  if (pathLen !== lastActualBeadLen) {
    lastActualBeadLen = pathLen;
    const stride = Math.max(1, Math.floor(pathLen / ACTUAL_PATH_BEADS));
    for (let i = 0; i < ACTUAL_PATH_BEADS; i += 1) {
      const node = handle(`gp-path-${i}`);
      if (!node) continue;
      const sampleIdx = i * stride;
      const pt = sampleIdx < pathLen ? state.actualPath[sampleIdx] : undefined;
      const show = Boolean(pt && pathLen > 1);
      node.setVisible(show);
      if (show && pt) {
        node.setPosition(pt[0], PLAY_PLANE_Y + 0.015, pt[1]);
        node.setScale(0.025);
      }
    }
  }

  computeGravityCameraPose(state);
}

// ----------------------------------------------------------------- input -----

const gravityInputTracker = {
  frame: 0,
  heldKeys: new Set<string>(),
  pointerActive: false,
  launches: 0,
  warps: 0,
  drags: 0
};
const gravityQaInput = {
  snapshot: () => ({
    frame: gravityInputTracker.frame,
    activeBindings: [...gravityInputTracker.heldKeys],
    actions: {
      launch: { held: gravityInputTracker.heldKeys.has("Space"), pressed: false },
      warp: { held: gravityInputTracker.heldKeys.has("Space"), pressed: false },
      aimDrag: { held: gravityInputTracker.pointerActive, pressed: false }
    },
    counters: {
      launches: gravityInputTracker.launches,
      warps: gravityInputTracker.warps,
      drags: gravityInputTracker.drags
    }
  })
};

function attachInputHandlers(): void {
  const stage = document.querySelector<HTMLElement>("[data-testid='gravity-post-stage']") ?? document.body;
  // Drag-to-aim is the touch control: keep the browser from claiming the
  // gesture as a scroll/pan (which fires pointercancel and drops the launch).
  stage.style.touchAction = "none";

  const updateAimFromPointer = (clientX: number, clientY: number): void => {
    state.aimCurrent = { x: clientX, y: clientY };
    const dx = state.aimCurrent.x - state.aimStart.x;
    const dy = state.aimCurrent.y - state.aimStart.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 4) {
      state.aimPower = 0;
      state.predictionSamples = [];
      return;
    }
    state.aimDirection = [dx / dist, dy / dist];
    state.aimPower = Math.min(1, Math.max(0.05, dist / AIM_DRAG_PIXEL_RANGE));
    state.aimYaw = Math.atan2(state.aimDirection[1], state.aimDirection[0]);
    refreshGravityPrediction();
  };

  stage.addEventListener("pointerdown", (event: PointerEvent) => {
    if (state.pod.state !== "ready" || state.paused || state.shiftOver || state.campaignComplete) return;
    state.aimDragging = true;
    gravityInputTracker.pointerActive = true;
    gravityInputTracker.drags += 1;
    state.aimStart = { x: event.clientX, y: event.clientY };
    state.aimCurrent = { x: event.clientX, y: event.clientY };
    state.aimPower = 0;
    state.predictionSamples = [];
  });

  window.addEventListener("pointermove", (event: PointerEvent) => {
    if (!state.aimDragging) return;
    updateAimFromPointer(event.clientX, event.clientY);
  });

  const finishPointerAim = (event: PointerEvent): void => {
    if (!state.aimDragging) return;
    updateAimFromPointer(event.clientX, event.clientY);
    const dx = state.aimCurrent.x - state.aimStart.x;
    const dy = state.aimCurrent.y - state.aimStart.y;
    state.aimDragging = false;
    gravityInputTracker.pointerActive = false;
    if (Math.hypot(dx, dy) >= 4 && state.pod.state === "ready") {
      launchPodWithDragVector(dx, dy, "drag");
    } else {
      state.predictionSamples = [];
    }
  };

  window.addEventListener("pointerup", finishPointerAim);
  window.addEventListener("pointercancel", () => {
    state.aimDragging = false;
    gravityInputTracker.pointerActive = false;
    state.predictionSamples = [];
  });

  window.addEventListener("keydown", (event: KeyboardEvent) => {
    gravityInputTracker.heldKeys.add(event.code);
    if (event.code === "KeyP") {
      state.paused = !state.paused;
      a11yHud.setPaused(state.paused);
      if (state.paused) {
        state.warping = false;
        gravityGame.session.pause();
      } else {
        gravityGame.session.resume();
      }
      fireAudioCue("ui");
      return;
    }
    if (event.code === "KeyR") {
      retryOrResetCampaign();
      return;
    }
    if (event.code === "KeyN" || (event.code === "Enter" && state.pod.state === "docked")) {
      advanceToNextContract();
      return;
    }
    if (event.code === "Space") {
      if (state.pod.state === "ready" && !state.paused) {
        gravityInputTracker.launches += 1;
        launchFromKeyboard();
      } else if (state.pod.state === "coasting" && !state.paused) {
        gravityInputTracker.warps += 1;
        state.warping = true;
      }
      return;
    }
    if (event.code === "Enter" && state.pod.state === "ready" && !state.paused) {
      launchFromKeyboard();
      return;
    }
    if (event.code === "ArrowLeft" || event.code === "KeyA") {
      if (state.pod.state === "ready") {
        state.aimYaw -= 0.08;
        state.aimDirection = [Math.cos(state.aimYaw), Math.sin(state.aimYaw)];
        state.aimDragging = true;
        refreshGravityPrediction();
      }
      return;
    }
    if (event.code === "ArrowRight" || event.code === "KeyD") {
      if (state.pod.state === "ready") {
        state.aimYaw += 0.08;
        state.aimDirection = [Math.cos(state.aimYaw), Math.sin(state.aimYaw)];
        state.aimDragging = true;
        refreshGravityPrediction();
      }
      return;
    }
    if (event.code === "KeyW" || event.code === "ArrowUp") {
      if (state.pod.state === "coasting") {
        state.launchedBy = "keyboard";
        applyFlightCorrection(1);
      } else if (state.pod.state === "docked") {
        advanceToNextContract();
        if ((state.pod.state as string) === "ready") {
          launchFromKeyboard();
        }
      } else if (state.pod.state === "ready") {
        launchFromKeyboard();
      }
      return;
    }
    if (event.code === "KeyS" || event.code === "ArrowDown") {
      if (state.pod.state === "coasting") {
        state.launchedBy = "keyboard";
        applyFlightCorrection(-1);
      } else if (state.pod.state === "ready") {
        state.aimPower = Math.max(0.08, state.aimPower - 0.06);
        state.aimDragging = true;
        refreshGravityPrediction();
      }
    }
  });

  window.addEventListener("keyup", (event: KeyboardEvent) => {
    gravityInputTracker.heldKeys.delete(event.code);
    if (event.code === "Space") {
      state.warping = false;
    }
  });
}

// ------------------------------------------------------------------ HUD ------

// The kit HUD (createGame `hud`) is the only visible HUD. The route adds a
// screen-reader mirror (which also carries the docked score card for tests
// and assistive tech) and a pause/help card with the controls legend.
const a11yHud = createAccessibleHud({
  id: "gravity-post",
  title: "Gravity Post",
  controls: [
    "Drag from the pod (or Space): aim and launch the mail pod",
    "W/S: burn a correction token while coasting",
    "Hold Space: time warp",
    "N: next contract · P: pause · R: reset"
  ]
});
const scoreCard = document.createElement("div");
scoreCard.id = "gp-score-card";
scoreCard.dataset.testid = "gp-score-card";
scoreCard.style.cssText = "position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0";
let lastScoreCardTotal = -1;

function renderHud(): void {
  const contract = currentContract(state);
  const hullsRemaining = Math.max(0, SHIFT_FAIL_LIMIT - state.failedContracts);
  const fuelPct = Math.round(state.pod.propellant);
  const hudSig = `${state.contractIndex}|${state.score}|${fuelPct}|${hullsRemaining}|${state.pod.state}|${state.pod.correctionTokensRemaining}|${state.campaignComplete}|${state.shiftOver}|${state.lastScoreBreakdown?.total ?? -1}`;
  if (hudSig === lastHudHtmlSignature) return;
  lastHudHtmlSignature = hudSig;

  gravityGame.hud.set("score", state.score);
  gravityGame.hud.set("contract", `${state.contractIndex + 1}/${CONTRACTS.length} · ${contract.title}`);
  gravityGame.hud.set("propellant", fuelPct);
  gravityGame.hud.set("hulls", hullsRemaining);

  const promptText = state.campaignComplete
    ? "SHIFT COMPLETE — PRESS R TO REPLAY"
    : state.shiftOver
      ? "SHIFT OVER — PRESS R TO RESET"
      : state.pod.state === "docked"
        ? `DOCKED (+${state.lastScoreBreakdown?.total ?? 0}) — PRESS N FOR NEXT`
        : state.pod.state === "coasting"
          ? `COASTING · TOKENS ${state.pod.correctionTokensRemaining} (W/S) · HOLD SPACE WARP`
          : "DRAG OR SPACE TO LAUNCH MAIL POD";
  gravityGame.hud.set("prompt", promptText);

  const breakdown = state.pod.state === "docked" ? state.lastScoreBreakdown : null;
  if (breakdown) {
    scoreCard.textContent = `Docked +${breakdown.total} (Fuel +${breakdown.fuelPoints}, Assist +${breakdown.assistPoints})`;
    if (!scoreCard.isConnected) a11yHud.liveRegion.after(scoreCard);
    if (breakdown.total !== lastScoreCardTotal) {
      lastScoreCardTotal = breakdown.total;
      gravityGame.hud.toast(`Docked +${breakdown.total} · fuel +${breakdown.fuelPoints} · assist +${breakdown.assistPoints}`, { ms: 2600 });
    }
  } else {
    scoreCard.remove();
    lastScoreCardTotal = -1;
  }
  a11yHud.announce(`Contract ${state.contractIndex + 1} of ${CONTRACTS.length}: ${contract.title}. Score ${state.score}. Propellant ${fuelPct} percent. Hulls ${hullsRemaining} of ${SHIFT_FAIL_LIMIT}. ${promptText}`);
}

// --------------------------------------------------------------- scenarios ---

function buildGravityScenarios(): Readonly<Record<string, GameScenario & { readonly id: string; apply(options?: { readonly seed?: number }): void }>> {
  const applyOpening = (): void => {
    retryOrResetCampaign();
    launchPodWithDragVector(-4, -79, "drag");
    for (let i = 0; i < 18; i += 1) stepSimulation(1 / 30);
    syncGravityWorld();
  };

  const applyMidFlight = (): void => {
    retryOrResetCampaign();
    launchPodWithDragVector(-4, -79, "drag");
    for (let i = 0; i < 48; i += 1) stepSimulation(1 / 30);
    syncGravityWorld();
  };

  const applyAction = (): void => {
    retryOrResetCampaign();
    launchPodWithDragVector(-4, -79, "keyboard");
    for (let i = 0; i < 42; i += 1) stepSimulation(1 / 30);
    applyFlightCorrection(1);
    state.launchedBy = "keyboard";
    syncGravityWorld();
  };

  const applyLateCoast = (): void => {
    retryOrResetCampaign();
    launchPodWithDragVector(-4, -79, "keyboard");
    for (let i = 0; i < 75; i += 1) stepSimulation(1 / 30);
    syncGravityWorld();
  };

  const scenario = (id: string, apply: () => void) => ({
    id,
    description: `Gravity Post capture scenario ${id}`,
    setup: () => apply(),
    apply: () => apply()
  });
  return {
    "02-opening": scenario("02-opening", applyOpening),
    "03-mid": scenario("03-mid", applyMidFlight),
    "04-action": scenario("04-action", applyAction),
    "05-late-coast": scenario("05-late-coast", applyLateCoast),
    "quality-medium": scenario("quality-medium", applyMidFlight),
    "delivery-1": scenario("delivery-1", applyMidFlight),
    "hazard-mail": scenario("hazard-mail", () => {
      retryOrResetCampaign();
      state.contractIndex = 3;
      resetPodForContract(state.pod, currentContract(state));
      launchPodWithDragVector(38, -24, "drag");
      for (let i = 0; i < 36; i += 1) stepSimulation(1 / 30);
      syncGravityWorld();
    }),
    "dock-approach": scenario("dock-approach", applyLateCoast)
  };
}

// --------------------------------------------------------------- evidence ----

function audioEvidence(): GravityPostSnapshot["audio"] {
  const sound = gravityGame.sound?.evidence;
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

const appliedLook: Record<string, unknown> = Object.freeze({
  ...lookManifest(gravityGame.lookSource() as LookSource),
  postPreset: "space-orbit",
  exposureEV: direction.lighting.exposureEV,
  hdri: direction.lighting.environment.hdri,
  rig: "gravity-post.orbit"
});

function publishEvidence(): void {
  if (state.drawCalls === 0 || state.frame <= 5 || state.frame % 30 === 0) {
    const diagnostics = app.diagnostics();
    state.drawCalls = diagnostics.drawCalls;
    if (diagnostics.drawCalls > 0) {
      state.rendererMounted = true;
    }
  }
  const contract = currentContract(state);
  const destPos = stationPosition(stationById(contract.destinationStationId));
  const pose = computeGravityCameraPose(state);
  const hullsRemaining = Math.max(0, SHIFT_FAIL_LIMIT - state.failedContracts);

  const snapshot: GravityPostSnapshot = {
    mounted: true,
    rendererMounted: state.rendererMounted,
    framed: state.rendererMounted && state.drawCalls > 0,
    state: gravityGame.session.state,
    frame: state.frame,
    drawCalls: state.drawCalls,
    contractIndex: state.contractIndex,
    contractId: contract.id,
    contractTitle: contract.title,
    podState: state.pod.state,
    podPosition: [
      Number(state.pod.kinematic.position[0].toFixed(4)),
      Number(state.pod.kinematic.position[1].toFixed(4))
    ],
    podVelocity: [
      Number(state.pod.kinematic.velocity[0].toFixed(4)),
      Number(state.pod.kinematic.velocity[1].toFixed(4))
    ],
    pod: {
      state: state.pod.state === "coasting" ? "in-flight" : state.pod.state,
      launchedBy: state.launchedBy,
      position: [
        Number(state.pod.kinematic.position[0].toFixed(3)),
        Number(state.pod.kinematic.position[1].toFixed(3))
      ],
      velocity: [
        Number(state.pod.kinematic.velocity[0].toFixed(3)),
        Number(state.pod.kinematic.velocity[1].toFixed(3))
      ]
    },
    delivery: {
      completed: state.completedContracts,
      failed: state.failedContracts,
      contractId: contract.id,
      contractIndex: state.contractIndex
    },
    propellant: state.pod.propellant,
    assists: [...state.pod.assists],
    headingToStation: headingToStation(state.pod, contract),
    predictionSteps: state.predictionSamples.length,
    predictionComparedSamples: state.predictionComparedSamples,
    predictionMaxDivergence: Number(state.predictionMaxDivergence.toFixed(5)),
    predictionTolerance: PREDICTION_DIVERGENCE_TOLERANCE,
    predictionWithinTolerance: state.predictionWithinTolerance,
    actualPathPoints: state.actualPath.length,
    correctionTokensRemaining: state.pod.correctionTokensRemaining,
    correctionsUsed: state.pod.correctionsUsed,
    flightSeconds: Number(state.pod.flightSeconds.toFixed(3)),
    dockEventCount: state.dockEvents.length,
    dockEvents: [...state.dockEvents],
    failedContracts: state.failedContracts,
    completedContracts: state.completedContracts,
    hullsRemaining,
    score: state.score,
    lastBreakdown: state.lastScoreBreakdown,
    shiftOver: state.shiftOver,
    campaignComplete: state.campaignComplete,
    paused: state.paused,
    warping: state.warping,
    flybyActive: false,
    flybyBeatsRun: 0,
    audioCues: [...state.audioCues],
    claimLabel: "prototype",
    dockHash: String(dockPointHash(destPos)),
    cameraTarget: [
      Number(pose.target[0].toFixed(3)),
      Number(pose.target[1].toFixed(3)),
      Number(pose.target[2].toFixed(3))
    ],
    look: { id: "space-orbit", category: "space" },
    appliedLook,
    audio: audioEvidence()
  };

  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
}

// -------------------------------------------------------------- frame loop ---

const params = new URL(location.href).searchParams;
let autorunEnabled = params.get("autorun") === "1" || readAutoplayFlag(params);
let autorunCooldown = 0.25;
const autoplayHarness = createAutoplayHarness({
  enabled: autorunEnabled,
  isFinished: () => state.shiftOver || state.campaignComplete,
  restartDelay: 2.5,
  onRestart: retryOrResetCampaign
});

const scenarioParam = params.get("scenario");
if (scenarioParam) {
  const scenarios = buildGravityScenarios();
  scenarios[scenarioParam]?.apply({ seed: Number(params.get("seed") ?? 1) });
}

attachInputHandlers();
fireAudioCue("bed");

function applyGravityAutorun(dt: number): void {
  if (!autorunEnabled || state.paused) return;
  autoplayHarness.enabled = autorunEnabled;
  if (state.shiftOver || state.campaignComplete) {
    autoplayHarness.tick(dt);
    return;
  }
  if (state.pod.state === "ready") {
    autorunCooldown -= dt;
    if (autorunCooldown <= 0) {
      autorunCooldown = 0.35;
      const canonical = CANONICAL_DRAGS[Math.min(state.contractIndex, CANONICAL_DRAGS.length - 1)]!;
      launchPodWithDragVector(canonical.dx, canonical.dy, "keyboard");
      state.warping = true;
    }
  } else if (state.pod.state === "coasting") {
    state.warping = true;
  } else if (state.pod.state === "docked") {
    autorunCooldown -= dt;
    if (autorunCooldown <= 0) {
      autorunCooldown = 0.8;
      advanceToNextContract();
    }
  }
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

let qaReady = false;
installQaHooks("gravity-post", {
  ready: () => qaReady,
  input: gravityQaInput,
  state: () => latestSnapshot ?? { status: "booting" },
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      applyGravityAutorun(1 / 60);
      stepSimulation(1 / 60);
    }
    syncGravityWorld();
    renderHud();
    publishEvidence();
  },
  reset: () => {
    retryOrResetCampaign();
    syncGravityWorld();
    renderHud();
    publishEvidence();
  },
  // Begin starts the round at the player's decision point: the pod waits at
  // the origin dock for a drag or Space. It does not launch on the player's
  // behalf (that is autoplay's job: ?autoplay=1 or extras.enableAutoplay).
  begin: () => {
    state.paused = false;
    syncGravityWorld();
    renderHud();
    publishEvidence();
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autorunEnabled = true;
    },
    advanceToNextContract
  }
});

let presentedFrames = 0;
app.onFrame(({ dt: rawDt }) => {
  const baseDt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(0.05, rawDt) : 1 / 60;
  const scaled = gravityGame.session.scaledDt(baseDt);
  const effectiveDt = state.paused ? 0 : scaled > 0 ? Math.min(0.05, scaled) : baseDt;

  gravityInputTracker.frame += 1;
  applyGravityAutorun(effectiveDt);
  stepSimulation(effectiveDt);
  syncGravityWorld();
  renderHud();
  publishEvidence();
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
app.onRender?.(() => {
  presentedFrames += 1;
  safetyNet.sample(presentedFrames);
});

syncGravityWorld();
renderHud();
publishEvidence();

void gravityGame.ready().then(() => {
  qaReady = true;
  state.rendererMounted = true;
  app.camera?.use?.(createGravityCameraRig(state), { blend: 0.4 });
  app.setOutput?.({ preset: "space", exposure: Math.pow(2, direction.lighting.exposureEV) });
  publishEvidence();
});
