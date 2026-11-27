// Aurora Lander — 5.7 single-path Aura3D rebuild.
// The historical route's direct three.js renderer is replaced by public scene,
// model, custom-geometry, fixed-step, HUD, touch, autoplay and evidence APIs.
import { camera, createFixedStepLoop, installQaHooks, scene, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
import { createHumanoidAnimator, loadIdolHumanoid, type HumanoidDriver } from "@aura3d/engine/animation";
import { ASTRONAUT_CLIPS } from "./art/astronaut-motion.generated";
import { astronautAsset, buildScene } from "./scene";
import { createLanderPresenter, type ShownLander } from "./present-motion";
import { astronautBeat, astronautStation } from "./gameplay/crew";
import { computeAutopilotControls as computeSiteAutopilot } from "./gameplay/autopilot";
import {
  createLanderState,
  gustTelegraphActive,
  hspeedOf,
  stepLander,
  type Controls,
  type LanderState
} from "./gameplay/lander";
import { campaignScore, SITES, type LanderSite } from "./gameplay/sites";
import { createTerrainField, sampleGridHeight, type TerrainField } from "./gameplay/terrain";
import {
  gradeTouchdown,
  HARD_LANDING_HULL_DAMAGE,
  hullAfterTouchdown,
  LANDER_MAX_HULL,
  scoreTouchdown,
  type LandingGrade
} from "./gameplay/touchdown";
import { predictLanding, type LandingPrediction } from "./gameplay/prediction";
import {
  buildGhostPlan,
  exportBestRun,
  GHOST_FPS,
  loadBestRunRaw,
  saveBestRun,
  trajectoryHash,
  type GhostSample
} from "./gameplay/ghost";

const FOOT_DROP = 0.9;

const FIXED_STEP = 1 / GHOST_FPS;
const SITE_CLEAR_HOLD_SECONDS = 1.7;
const CRASH_HOLD_SECONDS = 1.4;

type Phase = "descent" | "site-clear" | "crashed" | "campaign-complete";
type EventSeverity = "info" | "success" | "warning" | "danger";

interface RunEvent {
  readonly type: string;
  readonly label: string;
  readonly severity: EventSeverity;
}

interface AttemptState {
  siteIndex: number;
  lander: LanderState;
  hull: number;
  siteScores: number[];
  phase: Phase;
  phaseTime: number;
  frame: number;
  events: RunEvent[];
  samples: GhostSample[];
  bestHash: string | null;
  lastGrade: LandingGrade | null;
  lastCrashReason: string;
  lastScore: number;
  prediction: LandingPrediction | null;
  autopilotControls: Controls;
  manualControls: Controls;
  replayExported: boolean;
}

const fields = new Map<number, TerrainField>(SITES.map((site) => [site.id, createTerrainField({ site })]));
const siteAt = (index: number): LanderSite => SITES[Math.max(0, Math.min(SITES.length - 1, index))]!;
const fieldAt = (index: number): TerrainField => fields.get(siteAt(index).id)!;
const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const round = (value: number, digits = 3): number => Number(value.toFixed(digits));

const inputOptions = {
  actions: {
    thrust: ["KeyW", "ArrowUp", "Space"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    reset: ["KeyR"],
    next: ["KeyN"],
    autopilot: ["KeyO"]
  },
  axes: {
    rotate: { negative: "left", positive: "right" }
  },
  bufferMs: 120
} as const;

function initialState(): AttemptState {
  const site = siteAt(0);
  return {
    siteIndex: 0,
    lander: createLanderState(site.spawn, site.fuelBudget),
    hull: LANDER_MAX_HULL,
    siteScores: [],
    phase: "descent",
    phaseTime: 0,
    frame: 0,
    events: [{ type: "start", label: `site:${site.id}:${site.name}`, severity: "info" }],
    samples: [],
    bestHash: loadBestRunRaw(site.id)?.trajectoryHash ?? null,
    lastGrade: null,
    lastCrashReason: "",
    lastScore: 0,
    prediction: null,
    autopilotControls: { thrust: 0, rotate: 0 },
    manualControls: { thrust: 0, rotate: 0 },
    replayExported: false
  };
}

let state = initialState();
let objective = "Descend onto the lit pad. W/↑ thrust, A/D rotate, R reset.";
let latestSnapshot: Record<string, unknown> = { status: "booting" };

function pushEvent(type: string, label: string, severity: EventSeverity = "info"): void {
  state.events.push({ type, label, severity });
  if (state.events.length > 32) state.events.shift();
}

const auroraGame: ReturnType<typeof createGame> = createGame({
  id: "showcase-aurora-lander",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => scene().addMany(buildScene(state.lander)),
  input: inputOptions,
  hud: {
    theme: "sci-fi-telemetry",
    // Meters read `max` at runtime (HudMeterSpec) but the HudWidgetSpec contract
    // type does not declare it (#1086), so the list is widened at this one
    // boundary (same as patrol-wing). Fuel and hull are percentages.
    widgets: [
      { id: "site", kind: "score", anchor: "top-left", label: "SITE" },
      // Explicit fill colours: the theme accent var is not applied to the HUD root
      // (HudKit sets custom properties via style[k], reported upstream), so a
      // var(--a3g-accent) fill paints transparent.
      { id: "fuel", kind: "meter", max: 100, color: "#7bd5ff", anchor: "top-left", label: "FUEL" },
      { id: "hull", kind: "meter", max: 100, color: "#39d7a8", anchor: "top-right", label: "HULL" },
      { id: "score", kind: "score", anchor: "top-right", label: "SCORE" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" }
    ] as unknown as readonly { readonly id: string; readonly kind: "score" | "objective"; readonly anchor: "top-left" | "top-right" | "bottom"; readonly label?: string }[]
  },
  touch: {
    preset: "dpad-2btn",
    bindings: { left: "left", right: "right", jump: "thrust", attack: "thrust", dash: "reset" }
  },
  sound: {
    cues: {
      thrust: { id: "thrust", asset: { url: sfxUrl("vehicle.boost") }, volume: 0.35, loop: true },
      touchdown: { id: "touchdown", asset: { url: sfxUrl("impact.wood.medium.00") }, volume: 0.72 },
      crash: { id: "crash", asset: { url: sfxUrl("impact.metal.heavy.00") }, volume: 0.9 },
      clear: { id: "clear", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.82 },
      warning: { id: "warning", asset: { url: sfxUrl("ui.toggle.00") }, volume: 0.5 }
    }
  },
  juice: {
    touchdown: { shake: 0.18, flash: { color: "#46e0a0", peak: 0.18, ms: 240 } },
    crash: { hitStop: 0.06, shake: 0.5, flash: { color: "#ff4e6a", peak: 0.3, ms: 340 } },
    clear: { punch: { fovDeg: 2, ms: 260 }, flash: { color: "#59d7ff", peak: 0.2, ms: 280 } }
  },
  evidence: {
    schema: 1,
    sections: {
      auroraLander: () => latestSnapshot,
      run: () => ({
        phase: state.phase,
        site: siteAt(state.siteIndex).id,
        frame: state.frame,
        hull: state.hull,
        fuel: state.lander.fuel,
        score: campaignScore(state.siteScores)
      }),
      ghost: () => ({
        bestHash: state.bestHash,
        samples: state.samples.length,
        replayExported: state.replayExported
      })
    }
  }
});

const app = auroraGame.app;
const input = auroraGame.input!;
if (!input) throw new Error("aurora-lander failed to create runtime-owned input");
auroraGame.start();

const landerNode = app.nodes.require("lander");
const ghostNode = app.nodes.require("ghost-lander");
const exhaustNode = app.nodes.require("exhaust-plume");
const predictionNode = app.nodes.require("prediction-marker");
const touchRingNode = app.nodes.require("touch-ring");
const astronautNode = app.nodes.require("astronaut");
const astronautAnimator = createHumanoidAnimator(ASTRONAUT_CLIPS);
let astronautDriver: HumanoidDriver | undefined;
let astronautClip = "idle";
void loadIdolHumanoid(astronautAsset.url)
  .then((driver) => {
    astronautDriver = driver;
  })
  .catch((error: unknown) => {
    console.warn("[aurora-lander] astronaut skeleton", error);
  });
const siteNodeIds = SITES.flatMap((site, index) => [
  `terrain-site-${site.id}`,
  `site-${site.id}-landing-deck`,
  `site-${site.id}-outer-pad-ring`,
  `site-${site.id}-inner-pad-ring`,
  ...Array.from({ length: 4 }, (_, i) => `site-${site.id}-beacon-${i}`),
  ...Array.from({ length: 6 }, (_, i) => `site-${site.id}-spire-${i}`),
  `site-${site.id}-research-module`,
  ...Array.from({ length: 2 }, (_, i) => `site-${site.id}-cargo-crate-${i}`)
]);

function setVisible(id: string, visible: boolean): void {
  const node = app.nodes.get(id) as AuraRuntimeNodeHandle | undefined;
  node?.setVisible(visible);
}

function syncSiteVisibility(): void {
  for (const id of siteNodeIds) {
    const siteId = Number(id.match(/site-(\d)/)?.[1] ?? 0);
    setVisible(id, siteId === siteAt(state.siteIndex).id);
  }
}

function currentControls(): Controls {
  if (autoplay.enabled) return state.autopilotControls;
  return {
    thrust: input.held("thrust") ? 1 : 0,
    rotate: clamp(input.axis("rotate"), -1, 1)
  };
}

function computeAutopilotControls(): Controls {
  const field = fieldAt(state.siteIndex);
  return computeSiteAutopilot(siteAt(state.siteIndex), state.lander, sampleGridHeight(field, state.lander.x, state.lander.z));
}

function terrainSlopeDeg(field: TerrainField, x: number, z: number): number {
  const e = 0.65;
  const dx = (sampleGridHeight(field, x + e, z) - sampleGridHeight(field, x - e, z)) / (2 * e);
  const dz = (sampleGridHeight(field, x, z + e) - sampleGridHeight(field, x, z - e)) / (2 * e);
  return Math.atan(Math.hypot(dx, dz)) * 180 / Math.PI;
}

function exportAttemptReplay(): void {
  if (state.replayExported || state.samples.length < 30) return;
  const events = input.recorded?.() ?? [];
  if (events.length === 0) return;
  const plan = buildGhostPlan(events, `aurora-site-${siteAt(state.siteIndex).id}-best`);
  const exported = exportBestRun({
    siteId: siteAt(state.siteIndex).id,
    events,
    samples: state.samples
  }, plan, state.lastGrade ?? "soft", state.lastScore);
  saveBestRun(siteAt(state.siteIndex).id, exported);
  state.bestHash = exported.trajectoryHash;
  state.replayExported = true;
}

function resolveTouchdown(): void {
  const site = siteAt(state.siteIndex);
  const field = fieldAt(state.siteIndex);
  const pad = site.pads[0]!;
  const lander = state.lander;
  const distPad = Math.hypot(lander.x - pad.x, lander.z - pad.z);
  const graded = gradeTouchdown({
    vspeed: Math.abs(lander.vy),
    hspeed: hspeedOf(lander),
    attitudeDeg: Math.abs(lander.tiltDeg),
    insidePadZone: distPad <= pad.radius,
    slopeDeg: terrainSlopeDeg(field, lander.x, lander.z)
  });
  state.lastGrade = graded.grade;
  state.lastCrashReason = graded.crashReason;
  if (graded.grade === "crash") {
    state.phase = "crashed";
    state.phaseTime = 0;
    state.hull = 0;
    objective = `Crash: ${graded.crashReason}. R retries the site.`;
    pushEvent("crash", graded.crashReason, "danger");
    auroraGame.sound?.cue("crash");
    auroraGame.juice?.fire("crash");
    auroraGame.fx.burst("debris", [lander.x, lander.y, lander.z], { count: 34, speed: 4.8, color: "#ff8a3d" });
    return;
  }
  state.hull = hullAfterTouchdown(state.hull, graded.grade);
  const fuelFraction = site.fuelBudget > 0 ? lander.fuel / site.fuelBudget : 0;
  const scored = scoreTouchdown({ grade: graded.grade, basePoints: graded.basePoints, fuelFraction, siteMultiplier: site.multiplier });
  state.lastScore = scored.total;
  state.siteScores[state.siteIndex] = scored.total;
  exportAttemptReplay();
  auroraGame.sound?.cue(graded.grade === "soft" ? "clear" : "touchdown");
  auroraGame.juice?.fire(graded.grade === "soft" ? "clear" : "touchdown");
  auroraGame.fx.burst("ring", [lander.x, lander.y - 0.4, lander.z], { count: 1, speed: 2.2, color: "#46e0a0" });
  pushEvent("touchdown", `${graded.grade}:${scored.total}`, graded.grade === "soft" ? "success" : "warning");
  if (state.siteIndex >= SITES.length - 1) {
    state.phase = "campaign-complete";
    objective = `Expedition complete — ${campaignScore(state.siteScores)} points. R flies again.`;
    pushEvent("campaign-complete", `score:${campaignScore(state.siteScores)}`, "success");
  } else {
    state.phase = "site-clear";
    objective = `${site.name} clear (${scored.total}). N or autopilot advances to the next site.`;
  }
  state.phaseTime = 0;
}

function resetAttempt(siteIndex = state.siteIndex, keepCampaign = true): void {
  const site = siteAt(siteIndex);
  const priorScores = keepCampaign ? state.siteScores : [];
  const hull = keepCampaign ? Math.max(HARD_LANDING_HULL_DAMAGE + 10, state.hull || LANDER_MAX_HULL) : LANDER_MAX_HULL;
  state = {
    ...initialState(),
    siteIndex,
    lander: createLanderState(site.spawn, site.fuelBudget),
    hull,
    siteScores: priorScores,
    bestHash: loadBestRunRaw(site.id)?.trajectoryHash ?? null
  };
  objective = `Site ${site.id}: ${site.name}. Descend onto the lit pad.`;
  simLoop.resetAccumulator();
  presenter.reset();
  syncSiteVisibility();
}

function advanceSite(): void {
  if (state.phase === "site-clear" && state.siteIndex < SITES.length - 1) resetAttempt(state.siteIndex + 1, true);
  else if (state.phase === "campaign-complete") resetAttempt(0, false);
  else if (state.phase === "crashed") resetAttempt(state.siteIndex, true);
}

function stepSimulation(dt: number): void {
  if (state.phase === "descent") {
    state.autopilotControls = computeAutopilotControls();
    const controls = currentControls();
    state.manualControls = controls;
    state.lander = stepLander(state.lander, controls, dt, siteAt(state.siteIndex).gust);
    state.frame += 1;
    state.samples.push({ frame: state.frame, x: state.lander.x, y: state.lander.y, z: state.lander.z });
    if (state.samples.length > GHOST_FPS * 240) state.samples.shift();
    const field = fieldAt(state.siteIndex);
    const ground = sampleGridHeight(field, state.lander.x, state.lander.z);
    if (state.lander.y - FOOT_DROP <= ground) resolveTouchdown();
  } else {
    state.phaseTime += dt;
    if (autoplay.enabled && state.phase === "site-clear" && state.phaseTime >= SITE_CLEAR_HOLD_SECONDS) advanceSite();
    autoplay.tick(dt);
  }
}

const presenter = createLanderPresenter(() => state.lander);
const simLoop = createFixedStepLoop({
  stepSeconds: FIXED_STEP,
  maxCatchUpSteps: 5,
  maxFrameSeconds: 0.06,
  step: (dt) => {
    stepSimulation(dt);
    presenter.afterStep();
  },
  // Draw between the last two steps (M1): see present-motion.ts.
  render: () => syncPresentation(simLoop.alpha)
});

const autoplay = createAutoplayHarness({
  enabled: readAutoplayFlag(window.location.search),
  isFinished: () => state.phase === "crashed" || state.phase === "campaign-complete",
  restartDelay: 2.5,
  onRestart: () => {
    if (state.phase === "campaign-complete") resetAttempt(0, false);
    else resetAttempt(state.siteIndex, true);
  }
});

function controlsForPrediction(): Controls {
  return autoplay.enabled ? computeAutopilotControls() : currentControls();
}

const camEye: [number, number, number] = [0, 0, 0];
const camTarget: [number, number, number] = [0, 0, 0];
let camPrimed = false;
let camLastFrame = -1;

/** Restrained three-quarter chase: damped, stable horizon, looking ahead to the predicted touchdown. */
function syncCamera(lander: ShownLander): void {
  const site = siteAt(state.siteIndex);
  const pad = site.pads[0]!;
  const altitude = Math.max(0, lander.y - sampleGridHeight(fieldAt(state.siteIndex), lander.x, lander.z));
  const distance = clamp(14 + altitude * 0.06, 14, 20);
  const ahead = state.prediction ?? { x: pad.x, z: pad.z };
  const targetX = lander.x * 0.72 + ahead.x * 0.14 + pad.x * 0.14;
  const targetZ = lander.z * 0.72 + ahead.z * 0.14 + pad.z * 0.14;
  const wantEye: [number, number, number] = [targetX + distance * 0.44, lander.y + 3.8, targetZ + distance];
  const wantTarget: [number, number, number] = [targetX, lander.y - 1.35, targetZ];
  const steps = camLastFrame < 0 ? 1 : Math.max(0, state.frame - camLastFrame);
  camLastFrame = state.frame;
  const k = !camPrimed || steps > 30 ? 1 : 1 - Math.pow(1 - 0.12, Math.max(1, steps));
  camPrimed = true;
  for (let i = 0; i < 3; i += 1) {
    camEye[i] += (wantEye[i]! - camEye[i]!) * k;
    camTarget[i] += (wantTarget[i]! - camTarget[i]!) * k;
  }
  app.camera?.use(camera.rigs.static({ position: [camEye[0], camEye[1], camEye[2]], target: [camTarget[0], camTarget[1], camTarget[2]], fov: 50 }));
}

let astronautLastTime = 0;
/** Crew beat from the run phase: idle/walk while waiting, plant the beacon and celebrate on touchdown. */
function syncAstronaut(): void {
  const site = siteAt(state.siteIndex);
  const field = fieldAt(state.siteIndex);
  const pad = site.pads[0]!;
  const beat = astronautBeat(state.phase, state.phaseTime, state.lander.time, state.lastGrade);
  const station = astronautStation(pad, beat);
  const y = sampleGridHeight(field, station.x, station.z);
  astronautNode.setVisible(true).setPosition(station.x, y, station.z).setRotation(0, station.yaw, 0);
  const now = state.phase === "descent" ? state.lander.time : 1000 + state.phaseTime;
  let dt = now - astronautLastTime;
  if (dt < 0 || dt > 0.25) dt = 1 / 60;
  astronautLastTime = now;
  astronautClip = beat.clip;
  const pose = astronautAnimator.update(dt, { clip: beat.clip, loop: beat.loop, fade: 0.25, ...(beat.time !== undefined ? { time: beat.time } : {}) });
  if (astronautDriver) astronautNode.setAnimationPose?.(astronautDriver.pose(pose));
}

function syncHud(): void {
  const site = siteAt(state.siteIndex);
  auroraGame.hud.set("site", site.id);
  auroraGame.hud.set("fuel", Math.round((state.lander.fuel / Math.max(1, site.fuelBudget)) * 100));
  auroraGame.hud.set("hull", Math.round(state.hull));
  auroraGame.hud.set("score", campaignScore(state.siteScores));
  auroraGame.hud.set("objective", objective);
}

function syncPresentation(alpha = 1): void {
  const lander = state.lander;
  const shown = presenter.present(alpha, state.phase === "descent");
  const field = fieldAt(state.siteIndex);
  const tiltRad = shown.tiltDeg * Math.PI / 180;
  landerNode.setPosition(shown.x, shown.y, shown.z);
  landerNode.setRotation(0, shown.yaw, -tiltRad);
  landerNode.setVisible(state.phase !== "crashed");
  const thrusting = state.phase === "descent" && state.manualControls.thrust > 0.05;
  exhaustNode.setVisible(thrusting);
  exhaustNode.setPosition(shown.x, shown.y - 1.55, shown.z);
  exhaustNode.setScale([0.5 + state.manualControls.thrust * 0.22, 1.7 + state.manualControls.thrust * 1.2, 0.5 + state.manualControls.thrust * 0.22]);
  if (state.phase === "descent") {
    state.prediction = predictLanding(lander, controlsForPrediction(), (x, z) => sampleGridHeight(field, x, z), FOOT_DROP, siteAt(state.siteIndex).gust);
  }
  if (state.prediction) {
    predictionNode.setVisible(state.phase === "descent");
    predictionNode.setPosition(state.prediction.x, state.prediction.y + 0.05, state.prediction.z);
  } else {
    predictionNode.setVisible(false);
  }
  const pad = siteAt(state.siteIndex).pads[0]!;
  const padY = field.padHeights[0] ?? sampleGridHeight(field, pad.x, pad.z);
  const telegraph = gustTelegraphActive(siteAt(state.siteIndex).gust, lander.time);
  touchRingNode.setVisible(telegraph || state.phase === "site-clear");
  touchRingNode.setPosition(pad.x, padY + 0.14, pad.z);
  touchRingNode.setScale([telegraph ? 3.1 : 2.2, telegraph ? 3.1 : 2.2, 0.08]);
  ghostNode.setVisible(false);
  syncAstronaut();
  syncCamera(shown);
  syncHud();
  publishEvidence();
}

function publishEvidence(): void {
  const site = siteAt(state.siteIndex);
  const field = fieldAt(state.siteIndex);
  const diagnostics = app.diagnostics();
  const lander = state.lander;
  const ground = sampleGridHeight(field, lander.x, lander.z);
  latestSnapshot = {
    framed: diagnostics.drawCalls > 0,
    drawCalls: diagnostics.drawCalls,
    state: state.phase,
    frame: state.frame,
    site: { id: site.id, name: site.name, index: state.siteIndex, count: SITES.length },
    position: [round(lander.x), round(lander.y), round(lander.z)],
    velocity: [round(lander.vx), round(lander.vy), round(lander.vz)],
    verticalSpeed: round(Math.abs(lander.vy)),
    horizontalSpeed: round(hspeedOf(lander)),
    altitude: round(lander.y - ground - FOOT_DROP),
    tiltDeg: round(lander.tiltDeg, 2),
    fuel: round(lander.fuel, 2),
    fuelBudget: site.fuelBudget,
    hull: state.hull,
    score: campaignScore(state.siteScores),
    siteScores: [...state.siteScores],
    objective,
    autopilot: autoplay.enabled,
    prediction: state.prediction ? {
      x: round(state.prediction.x),
      y: round(state.prediction.y),
      z: round(state.prediction.z),
      reachedSurface: state.prediction.reachedSurface,
      bounded: state.prediction.bounded
    } : null,
    ghost: {
      bestHash: state.bestHash,
      trajectoryHash: trajectoryHash(state.samples),
      samples: state.samples.length,
      replayExported: state.replayExported
    },
    touchdown: {
      lastGrade: state.lastGrade,
      crashReason: state.lastCrashReason,
      lastScore: state.lastScore
    },
    controls: {
      thrust: round(state.manualControls.thrust, 2),
      rotate: round(state.manualControls.rotate, 2),
      autopilotThrust: round(state.autopilotControls.thrust, 2),
      autopilotRotate: round(state.autopilotControls.rotate, 2)
    },
    events: state.events.slice(-12),
    look: { id: "polar-night", category: "night" },
    crew: { clip: astronautClip, animatorClip: astronautAnimator.current, driverReady: astronautDriver !== undefined },
    fixedStep: { seconds: FIXED_STEP, steps: simLoop.steps, alpha: round(simLoop.alpha, 3) }
  };
  (window as unknown as { __aura3dGameSnapshot: Record<string, unknown> }).__aura3dGameSnapshot = latestSnapshot;
}

let presentedFrames = 0;
const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

let qaReady = false;
installQaHooks("aurora-lander", {
  ready: () => qaReady,
  state: () => latestSnapshot,
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      stepSimulation(FIXED_STEP);
      presenter.afterStep();
    }
    syncPresentation();
  },
  reset: () => resetAttempt(0, false),
  begin: () => resetAttempt(0, false),
  app: () => app,
  extras: {
    enableAutopilot: () => {
      autoplay.enabled = true;
    },
    advanceSite
  }
});
void auroraGame.ready().then(() => {
  qaReady = true;
});

app.onFrame(({ dt }) => {
  input.update(dt);
  if (input.pressed("reset")) resetAttempt(state.phase === "campaign-complete" ? 0 : state.siteIndex, state.phase !== "campaign-complete");
  if (input.pressed("next")) advanceSite();
  if (input.pressed("autopilot")) autoplay.enabled = !autoplay.enabled;
  simLoop.tick(performance.now());
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
app.onRender?.(() => {
  presentedFrames += 1;
  safetyNet.sample(presentedFrames);
});

syncSiteVisibility();
syncPresentation();
