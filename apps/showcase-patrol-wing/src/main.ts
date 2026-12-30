// Patrol Wing — B5 PORT: salvaged flight core on a fresh single-path scene.
// Single code path: every URL boots this module; the former legacy/v2
// dispatcher is deleted. Gameplay is the salvaged `src/gameplay` surface
// (flight/patrol/drones/weapons/ghost) plus the extracted course data and
// Rapier sensor layer; the scene, HUD, input, and evidence are new.
import { game, installQaHooks, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { installSafetyNet } from "@aura3d/debug";
// PRD-09: mounted via the shared runtime — createGame owns mount/lifecycle,
// the sci-fi-telemetry HUD theme, the flight touch preset, and sfx cues.
import { createAutoplayHarness, createGame, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";

/** ElevenLabs sample pack for this route; `{format}` is resolved by the sound engine's format probe. */
const packUrl = (id: string): string => `/packs/patrol-wing/${id}.{format}`;
import { assets } from "./aura-assets.route";
import { PAD_CENTER, RING_GATES, terrainSurface, worldHeight, type RingGate } from "./gameplay/course-data";
import { DEBRIS_COLOR, SPARKS, SPARK_COLOR, SPARK_KIND, carried, clearOfLens, flashSize } from "./hitFx";
import { SeaImpacts } from "./seaImpacts";
import { TurnComfort } from "./turnComfort";
import { detectSplashTier } from "../../../examples/shared/liquid-splash";
import { FLIGHT_DT, type FlightInput } from "./gameplay/flight";
import { GhostPlayer, GhostRecorder } from "./gameplay/ghost";
import { gradeRank, PATROL_COUNT, type GradeBreakdown, type PatrolGrade } from "./gameplay/patrol";
import { encodeControlFrame } from "./gameplay/weapons";
import { createFlightPresenter } from "./present-motion";
import { createLandedMotion, landedPose, leavePad, stepFlying, stepLanded } from "./landed-motion";
import { HULL_MAX, IMPACT_LIFE, LANDING, PatrolSortie, SPAWN, type SortieEvent, type SortieState } from "./gameplay/sortie";
import { createAccessibleHud } from "./a11y-hud";
import { eulerAlongY, eulerFromBasis as eulerFromBasisLocal, heroPose } from "./pose";
import { COASTAL_ATMO_IDS, stepPatrolSeabirdFlock, stepPatrolShockwaves, triggerPatrolShockwave } from "./coastalAtmosphere";
import {
  buildPatrolScene,
  createPatrolRig,
  DRONE_NODE_COUNT,
  getPatrolV64Runtime,
  IMPACT_NODE_COUNT,
  LOOK_CATEGORY,
  LOOK_ID,
  ORB_NODE_COUNT,
  RING_ACTIVE,
  RING_PASSED,
  RING_QUEUED,
  WORLD_VIEW_FAR,
  ROUND_NODE_COUNT,
  type PatrolRigState
} from "./scene";

declare global {
  interface Window {
    __gameEvidence?: unknown;
    __aura3dGameSnapshot?: PatrolWingEvidence;
    __AURA3D_SHOWCASE_PATROL_WING__?: PatrolWingEvidence;
  }
}

interface PatrolWingEvidence {
  readonly framed: boolean;
  readonly state: SortieState;
  readonly phase: PatrolSortie["phase"];
  readonly paused: boolean;
  readonly autoplay: boolean;
  readonly frame: number;
  readonly score: number;
  readonly patrol: number;
  readonly grade: PatrolGrade | null;
  readonly backend: string;
  readonly drawCalls: number;
  readonly look: { readonly id: string; readonly category: string };
  readonly flight: {
    readonly position: readonly [number, number, number];
    readonly altitude: number;
    readonly speed: number;
    readonly throttle: number;
    readonly stalled: boolean;
    readonly grounded: string;
    /** Sim bank (roll) angle in degrees, positive = right wing down (FlightModel.bank). */
    readonly bankDeg: number;
    readonly trajectoryHash: string;
  };
  readonly rings: {
    readonly nextRing: number;
    readonly gatesCleared: number;
    readonly validity: boolean;
    readonly complete: boolean;
  };
  readonly hull: { readonly value: number; readonly max: number; readonly fraction: number };
  readonly drones: {
    readonly liveCount: number;
    readonly downCount: number;
    readonly spawnedCount: number;
    readonly positions: readonly { readonly id: string; readonly position: readonly [number, number, number] }[];
  };
  readonly cannon: {
    readonly shotsFired: number;
    readonly shotsHit: number;
    readonly accuracy: number;
    readonly liveRounds: number;
    readonly roundsFired: number;
    readonly muzzleFlash: boolean;
    readonly impacts: number;
  };
  readonly ghost: { readonly recorded: boolean; readonly frames: number; readonly playing: boolean; readonly scriptHash: string | null };
  readonly fx: { readonly liveCount: number };
  readonly events: readonly string[];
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

// --------------------------------------------------------------------- sim ---
// The deterministic sortie core (flight, rings, waves, cannon rounds, hull,
// landing, grading, flight director) lives in gameplay/sortie.ts and is unit-
// tested headless; this module only turns its events into fx, sound and HUD.
const sortie = await PatrolSortie.createAsync(1);
// Draw between the last two flight steps (M1): see present-motion.ts.
const presenter = createFlightPresenter(() => sortie.flight);
const reducedMotion = new URL(location.href).searchParams.has("reducedMotion") || (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);
// Propeller and the landed roll-out/idle/camera swing (landed-motion.ts): keeps
// drawing motion through the graded hold and landed results, where the sim stops.
const landed = createLandedMotion(reducedMotion);
/** Splashes, spray, smoke and floating wreckage where shot-down drones and spent rounds come down. */
const impacts = new SeaImpacts(detectSplashTier(reducedMotion), worldHeight);
const ghostRecorder = new GhostRecorder();
let ghostPlayer: GhostPlayer | null = null;
let bestRun: { readonly grade: PatrolGrade; readonly script: readonly number[] } | null = null;
let lastScript: readonly number[] = [];
const routeEvents = game.eventLog({ label: "patrol wing events", maxEvents: 18 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:score", label: "score", source: "app-state", valuePath: "appState.score", format: "number", a11yLabel: "score" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

// Latest published snapshot, read by the createGame evidence section below.
let latestSnapshot: PatrolWingEvidence | undefined;

const readSnapshot = () => latestSnapshot;
Object.defineProperty(window, "__AURA3D_SHOWCASE_PATROL_WING__", {
  configurable: true,
  get: readSnapshot
});

// WebGPU by default: it draws 0.92 times the WebGL2 frames here (real GPU, 2026-12-24); WebGL2 is the fallback and ?backend=webgl2 opts out.
const { renderer, output, worker } = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
const patrolGame = createGame({
  ...(renderer ? { renderer } : {}),
  ...(output ? { output } : {}),
  ...(worker ? { worker } : {}),
  id: "showcase-patrol-wing",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildPatrolScene().addMany(impacts.nodes()),
  input: {
    actions: {
      // Arcade mapping: W/Up climbs, S/Down dives, A/D or Left/Right bank,
      // Q/E yaw, Shift/Ctrl throttle. On the pad any flight key spools the
      // engine (sortie.ts preflightInput), so the arrow keys alone fly.
      pitchUp: ["KeyW", "ArrowUp"],
      pitchDown: ["KeyS", "ArrowDown"],
      rollLeft: ["KeyA", "ArrowLeft"],
      rollRight: ["KeyD", "ArrowRight"],
      yawLeft: ["KeyQ"],
      yawRight: ["KeyE"],
      throttleUp: ["ShiftLeft", "ShiftRight"],
      throttleDown: ["ControlLeft", "ControlRight"],
      fire: ["Space"],
      reset: ["KeyR"],
      pause: ["KeyP", "Escape"]
    },
    bufferMs: 100
  },
  hud: {
    theme: "sci-fi-telemetry",
    // The meter widget reads `max` at runtime (HudMeterSpec) but the C-24
    // HudWidgetSpec contract type does not declare it (#1086), so the spec
    // list is widened at this one boundary. Hull max is 100 (> 0).
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "SCORE" },
      { id: "speed", kind: "speedometer", anchor: "bottom", label: "AIRSPEED" },
      { id: "objective", kind: "objective", anchor: "top", label: "MISSION" },
      { id: "hull", kind: "meter", max: 100, anchor: "top-right", label: "HULL" }
    ] as unknown as readonly { readonly id: string; readonly kind: string; readonly anchor: "top-left" | "bottom" | "top" | "top-right"; readonly label?: string }[]
  },
  touch: {
    preset: "flight",
    bindings: {
      "stick.up": "pitchUp",
      "stick.down": "pitchDown",
      "stick.left": "rollLeft",
      "stick.right": "rollRight",
      fire: "fire",
      throttle: "throttleUp",
      pause: "pause"
    }
  },
  sound: {
    request: { credentials: "omit" },
    cues: {
      // art/direction.ts audio[] events on ElevenLabs-made samples (audio/elevenlabs.spec.json,
      // assets/packs/patrol-wing); gunfire has numbered variants picked at random.
      // "wind-speed" is a continuous bed with no honest discrete cue point
      // in this rebuild and is never requested (see dispatch spec, S11).
      "engine-rpm": { id: "engine-rpm", asset: { url: packUrl("engine-rpm") }, volume: 0.2, loop: true },
      "wind-speed": { id: "wind-speed", asset: { url: sfxUrl("ambience.interior-hum") }, volume: 0.15, loop: true },
      music: { id: "music", bus: "music", asset: { url: packUrl("music-bed") }, volume: 0.28, loop: true },
      gunfire: { id: "gunfire", asset: { url: packUrl("gunfire-1") }, volume: 0.36 },
      "gunfire-2": { id: "gunfire-2", asset: { url: packUrl("gunfire-2") }, volume: 0.36 },
      "gunfire-3": { id: "gunfire-3", asset: { url: packUrl("gunfire-3") }, volume: 0.36 },
      "drone-destroyed": { id: "drone-destroyed", asset: { url: packUrl("drone-destroyed") }, volume: 0.65 },
      "ring-clear": { id: "ring-clear", asset: { url: packUrl("ring-clear") }, volume: 0.6 },
      "patrol-clear": { id: "patrol-clear", bus: "music", asset: { url: packUrl("sting-patrol-clear") }, volume: 0.55 },
      "patrol-failed": { id: "patrol-failed", bus: "music", asset: { url: packUrl("sting-patrol-failed") }, volume: 0.5 }
    }
  },
  juice: {
    // Faint: a wave starts at a gate, so this full-screen flash comes together with the first hits.
    "ring-clear": { flash: { color: "#59d7ff", peak: 0.06, ms: 320 }, punch: { fovDeg: 1.4, ms: 200 } },
    "drone-down": { shake: 0.2, rumble: { weak: 0.4, ms: 160 } },
    crashed: { flash: { color: "#ff5d4d", peak: 0.3, ms: 400 }, vignette: { amount: 0.6, ms: 900 } }
  },
  evidence: {
    schema: 1,
    sections: { patrolWing: () => latestSnapshot ?? { status: "unbound" } }
  }
});
const app = patrolGame.app;
const rawInput = patrolGame.input;
if (!rawInput) throw new Error("patrol-wing failed to create runtime-owned input.");
const input = rawInput;
// Drive the createGame lifecycle: start() transitions the session
// booting -> loading -> playing after the first presented draw.
patrolGame.start();
void patrolGame.sound?.cue("engine-rpm");
void patrolGame.sound?.cue("music");

// ------------------------------------------------------------------- state ---
const DIRECTION_AUDIO_EVENTS = new Set(["engine-rpm", "wind-speed", "gunfire", "drone-destroyed", "ring-clear"]);
const requestedAudioEvents = new Set<string>(["engine-rpm"]);
const playedAudioEvents = new Set<string>();
const handles = new Map<string, AuraRuntimeNodeHandle | undefined>();
const rigState: PatrolRigState = {
  position: [SPAWN.position[0], SPAWN.position[1], SPAWN.position[2]],
  forward: [-1, 0, 0],
  up: [0, 1, 0]
};
const rig = createPatrolRig(rigState);
app.camera?.use(rig);

// The mission line names the controls the player actually has: keys on a
// desktop, the on-screen stick once the touch controls are showing.
const usingTouch = (): boolean => patrolGame.touch?.visible === true;
const takeoffObjective = (): string =>
  usingTouch()
    ? "Push the stick up (or hold Boost) to take off. Steer through the amber ring."
    : "Hold ↑ (or W) to take off. Steer with the arrows through the amber ring.";

let frame = 0;
let atmoClock = 0;
let fixedAccumulator = 0;
let gradeTimer = 0;
let lastGrade: GradeBreakdown | null = null;
let paused = false;
let objective = takeoffObjective();

function handle(name: string): AuraRuntimeNodeHandle | undefined {
  if (!handles.has(name)) {
    try {
      handles.set(name, app.nodes.require(name));
    } catch {
      handles.set(name, undefined);
    }
  }
  return handles.get(name);
}

function cueDirectionEvent(event: "gunfire" | "drone-destroyed" | "ring-clear"): void {
  requestedAudioEvents.add(event);
  const k = event === "gunfire" ? 1 + Math.floor(Math.random() * 3) : 1;
  void patrolGame.sound?.cue(k === 1 ? event : `gunfire-${k}` as "gunfire-2" | "gunfire-3");
}

function pushEvent(type: string, label: string, severity: "info" | "success" | "warning" = "info"): void {
  routeEvents.push({ type, label, severity, frame });
}

const patrolParams = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(patrolParams) || patrolParams.get("autorun") === "1";

function rawFlightInput(): FlightInput {
  return {
    pitchUp: input.held("pitchUp"),
    pitchDown: input.held("pitchDown"),
    rollLeft: input.held("rollLeft"),
    rollRight: input.held("rollRight"),
    yawLeft: input.held("yawLeft"),
    yawRight: input.held("yawRight"),
    throttleUp: input.held("throttleUp"),
    throttleDown: input.held("throttleDown")
  };
}

function endRecording(): readonly number[] {
  const script = ghostRecorder.end();
  if (script.length > 0) lastScript = script;
  return script;
}

/** Presentation for one sortie step's events: fx, juice, sound, objective text, event log. */
function presentSortieEvents(events: readonly SortieEvent[]): void {
  const p = sortie.flight.position, ahead = carried(sortie.flight.forward, sortie.flight.speed);
  for (const event of events) {
    switch (event.type) {
      case "takeoff": {
        ghostRecorder.begin();
        // Ghost: replay the best graded sortie (or the last attempt) alongside.
        const script = bestRun?.script ?? lastScript;
        ghostPlayer = script.length > 0 ? new GhostPlayer(script, SPAWN) : null;
        ghostPlayer?.start();
        objective = usingTouch() ? "Airborne. Steer with the stick through the amber ring." : "Airborne. Steer with the arrow keys (or WASD) through the amber ring.";
        pushEvent("takeoff", "takeoff", "success");
        break;
      }
      case "ring": {
        if (event.entry === "advanced") {
          cueDirectionEvent("ring-clear");
          patrolGame.juice.fire("ring-clear");
          const clearedGate = RING_GATES[event.index];
          if (clearedGate) {
            patrolGame.fx.burst("ring", [clearedGate.position[0], clearedGate.position[1], clearedGate.position[2]], { count: 14, color: "#ffb14d" });
          }
          pushEvent("ring", `ring:${event.index}`, "success");
          objective = sortie.rings.complete
            ? "All rings flown. Clear the drones, then land on the pad."
            : `Ring ${event.index + 1} clear. Next: ring ${sortie.rings.nextRing + 1} of ${RING_GATES.length}.`;
          syncRingMaterials();
        } else {
          objective = `Skipped a ring — progress invalid until ring ${sortie.rings.nextRing + 1} is flown.`;
          pushEvent("ring-invalid", `ring-invalid:${event.index}`, "warning");
        }
        break;
      }
      case "orb-hit":
        pushEvent("orb-hit", "orb-hit", "warning");
        break;
      case "shot-down":
        endRecording();
        objective = "Shot down — hull failed. Press R to retry the patrol.";
        pushEvent("shot-down", "shot-down", "warning");
        void patrolGame.sound?.cue("patrol-failed");
        patrolGame.juice.fire("crashed");
        triggerPatrolShockwave(p, handle);
        break;
      case "wave":
        objective = `Drones inbound — wave ${event.wave + 1}. Space to fire.`;
        pushEvent("wave", `wave:${event.wave + 1}`);
        break;
      case "fired": {
        const round = sortie.rounds.rounds[sortie.rounds.rounds.length - 1];
        if (round) impacts.round(round.position, round.velocity);
        patrolGame.fx.burst(SPARK_KIND, [event.muzzle[0], event.muzzle[1], event.muzzle[2]], { ...ahead, count: SPARKS.shot, color: SPARK_COLOR });
        cueDirectionEvent("gunfire");
        break;
      }
      case "cannon-hit":
        // No shockwave here: hits come up to 8 times a second. A downed drone gets one.
        if (event.at) patrolGame.fx.burst(SPARK_KIND, clearOfLens(event.at, rig.eye, sortie.flight.forward), { ...ahead, count: SPARKS.hit, color: SPARK_COLOR });
        pushEvent("cannon-hit", `cannon-hit:${event.targetId}`);
        break;
      case "drone-down": {
        const next = RING_GATES[sortie.rings.nextRing]?.position ?? PAD_CENTER;
        impacts.wreck(event.at, [next[0] - event.at[0], 0, next[2] - event.at[2]], sortie.flight.speed);
        cueDirectionEvent("drone-destroyed");
        patrolGame.juice.fire("drone-down");
        const burstAt = clearOfLens(event.at, rig.eye, sortie.flight.forward);
        patrolGame.fx.burst("debris", burstAt, { ...ahead, count: 18, color: DEBRIS_COLOR });
        patrolGame.fx.burst(SPARK_KIND, burstAt, { ...ahead, count: SPARKS.down, color: SPARK_COLOR });
        triggerPatrolShockwave(event.at, handle);
        pushEvent("drone-down", `drone-down:${event.id}`, "success");
        if (sortie.swarm.liveCount === 0 && sortie.rings.complete) objective = "Sky clear. Land on the pad to grade the patrol.";
        break;
      }
      case "pad-bounce":
        objective = "Hard bounce off the pad — slow down, wings level, try again.";
        pushEvent("pad-bounce", "pad-bounce", "warning");
        break;
      case "graded": {
        lastGrade = event.grade;
        const script = endRecording();
        if (!bestRun || gradeRank(event.grade.grade) > gradeRank(bestRun.grade)) bestRun = { grade: event.grade.grade, script };
        gradeTimer = 4;
        objective = `Patrol ${sortie.patrol} clear — grade ${event.grade.grade} (${event.grade.total}).`;
        pushEvent("graded", `graded:${event.grade.grade}`, "success");
        void patrolGame.sound?.cue("patrol-clear");
        patrolGame.fx.burst("ring", [p[0], p[1], p[2]], { count: 14, color: "#39d7a8" });
        break;
      }
      case "incomplete":
        endRecording();
        objective = "Landed with the patrol incomplete. Press R to retry.";
        pushEvent("incomplete", "incomplete", "warning");
        break;
      case "crash":
        endRecording();
        objective = event.outcome === "crash-ocean" ? "Down in the sea. Press R to retry the patrol." : "Terrain impact. Press R to retry the patrol.";
        pushEvent(event.outcome, event.outcome, "warning");
        void patrolGame.sound?.cue("patrol-failed");
        patrolGame.juice.fire("crashed");
        patrolGame.fx.burst("spark", [p[0], p[1], p[2]], { count: 16, color: "#ff5d4d" });
        impacts.hit(p[0], p[2], 12);
        triggerPatrolShockwave(p, handle);
        break;
    }
  }
}

/** True while the plane sits on the pad after a touchdown (the sim no longer steps). */
function isLanded(): boolean {
  return sortie.state === "graded" || sortie.state === "complete" || sortie.state === "incomplete";
}

function advanceLanded(dt: number): void {
  if (isLanded()) stepLanded(landed, dt, sortie.flight.speed);
}

/** `snapCamera: false` lets the chase camera glide back from the landed pose (next patrol after a grade). */
function resetToPad(nextPatrol: number, snapCamera = true): void {
  sortie.reset(nextPatrol);
  presenter.reset();
  leavePad(landed, !snapCamera);
  gradeTimer = 0;
  objective = `Patrol ${sortie.patrol} of ${PATROL_COUNT}. ${takeoffObjective()}`;
  ghostRecorder.end();
  impacts.clear();
  ghostPlayer = null;
  rigState.position = [SPAWN.position[0], SPAWN.position[1], SPAWN.position[2]];
  rigState.forward = [-1, 0, 0];
  rigState.up = [0, 1, 0];
  if (snapCamera) rig.reset?.();
  syncRingMaterials();
  pushEvent("reset", `reset:patrol-${sortie.patrol}`);
}

const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => sortie.state === "complete" || sortie.state === "incomplete" || sortie.state === "crashed" || sortie.state === "shot-down",
  restartDelay: 2.5,
  onRestart: () => resetToPad(sortie.state === "complete" ? 1 : sortie.patrol)
});

function advanceAutoplayTerminal(dt: number): boolean {
  autoplayHarness.enabled = autoplayEnabled;
  const terminal = sortie.state === "complete" || sortie.state === "incomplete" || sortie.state === "crashed" || sortie.state === "shot-down";
  if (!terminal || !autoplayEnabled) return terminal;
  autoplayHarness.tick(dt);
  return true;
}

function syncRingMaterials(): void {
  for (const gate of RING_GATES) {
    const mat = gate.index < sortie.rings.nextRing ? RING_PASSED : gate.index === sortie.rings.nextRing ? RING_ACTIVE : RING_QUEUED;
    handle(`ring-${gate.index}`)?.setMaterial(mat);
  }
  const next: RingGate | undefined = RING_GATES[sortie.rings.nextRing];
  const beacon = handle("next-ring-beacon");
  if (beacon) {
    if (next) beacon.setVisible(true).setPosition(next.position[0], next.position[1] + 6, next.position[2]);
    else beacon.setVisible(false);
  }
}

/** Results hold after a graded landing, then the next patrol (or the campaign result). */
function advanceGraded(dt: number): void {
  if (sortie.state !== "graded") return;
  gradeTimer -= dt;
  if (gradeTimer > 0) return;
  if (sortie.patrol >= PATROL_COUNT) {
    sortie.state = "complete";
    objective = `All ${PATROL_COUNT} patrols clear. Press R to fly again.`;
    pushEvent("complete", "complete", "success");
  } else {
    resetToPad(sortie.patrol + 1, false);
  }
}

/** One fixed FLIGHT_DT step: the sortie core plus its presentation. */
function fixedStep(): void {
  const fireHeld = input.held("fire");
  const result = sortie.step(rawFlightInput(), fireHeld, autoplayEnabled);
  // Propeller turns with throttle; capped drawn rate (M20) so it never strobes.
  stepFlying(landed, FLIGHT_DT, sortie.flight.throttle);
  if (result.recorded) {
    ghostRecorder.record(encodeControlFrame(result.controls, fireHeld || autoplayEnabled));
    ghostPlayer?.step(terrainSurface, LANDING);
  }
  presentSortieEvents(result.events);
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

let qaReady = false;
const hooks = installQaHooks("patrol-wing", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      advanceLanded(FLIGHT_DT);
      if (advanceAutoplayTerminal(FLIGHT_DT)) continue;
      if (sortie.state === "graded") advanceGraded(FLIGHT_DT);
      else if (sortie.state === "preflight" || sortie.state === "patrol") {
        fixedStep();
        presenter.afterStep();
      }
    }
    syncVisuals();
    renderHud();
    publishEvidence();
  },
  reset: () => {
    resetToPad(sortie.state === "complete" ? 1 : sortie.patrol);
    syncVisuals();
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
    },
    /** QA only: hold a fixed camera (wide world shots), or `null` to return to the chase rig. */
    viewFrom: (pose: { position: [number, number, number]; target: [number, number, number]; fov?: number } | null) => {
      if (!pose) {
        app.camera?.use(rig);
        return;
      }
      app.camera?.use({
        id: "patrol-wing.qa-view",
        continuous: true,
        update: () => ({ position: pose.position, target: pose.target, up: [0, 1, 0], roll: 0, fov: pose.fov ?? 60, near: 0.5, far: WORLD_VIEW_FAR })
      });
    }
  }
});

// ---------------------------------------------------------------- frame loop -
app.onFrame(({ dt }) => {
  frame += 1;
  // createGame's runtime already updates this input before frame callbacks; a second update here cleared the pressed/released edges, so Space (plunger, strike, hard drop) and pause/reset never fired.
  if (input.pressed("pause")) {
    paused = !paused;
    a11yHud.setPaused(paused);
  }
  if (paused) {
    publishEvidence();
    return;
  }
  if (input.pressed("reset")) resetToPad(sortie.state === "complete" ? 1 : sortie.patrol);

  const frameDt = Math.min(dt, 0.1);
  atmoClock += frameDt;
  for (const atmoId of COASTAL_ATMO_IDS) {
    handle(atmoId)?.setUniform?.("atmoTime", atmoClock);
  }
  stepPatrolSeabirdFlock(reducedMotion ? frameDt * 0.25 : frameDt, handle);
  stepPatrolShockwaves(frameDt, handle);
  impacts.frame(app.nodes, frameDt, !qaReady, rig.eye, app.camera?.presented());
  advanceLanded(Math.min(dt, 0.1));
  if (advanceAutoplayTerminal(dt)) {
    syncVisuals();
    renderHud();
    publishEvidence();
    return;
  }

  if (sortie.state === "graded") {
    advanceGraded(dt);
  } else if (sortie.state === "preflight" || sortie.state === "patrol") {
    fixedAccumulator += Math.min(dt, 0.1);
    let steps = 0;
    while (fixedAccumulator >= FLIGHT_DT && steps < 6) {
      fixedStep();
      presenter.afterStep();
      fixedAccumulator -= FLIGHT_DT;
      steps += 1;
      if (sortie.state !== "preflight" && sortie.state !== "patrol") break;
    }
    if (steps === 6) fixedAccumulator = 0;
  }

  syncVisuals(fixedAccumulator / FLIGHT_DT);
  renderHud();
  publishEvidence();
});

const turnComfort = new TurnComfort(app);
app.onFrame(({ dt }) => {
  turnComfort.update(dt, window.innerWidth / Math.max(1, window.innerHeight), rigState.position, sortie.swarm.liveDrones());
});

let presentedFrames = 0;
// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
app.onRender?.(() => {
  presentedFrames += 1;
  safetyNet.sample(presentedFrames);
});

function syncVisuals(alpha = 1): void {
  const flown = presenter.present(alpha, sortie.active);
  // On the pad after touchdown: roll-out, nose settling level, camera swing.
  const shown = landedPose(landed, flown.position, flown.forward, flown.up);
  const p = shown.position;
  // Afterburner and contrails are Y-axis primitives laid along the flight path.
  const trailRot = eulerAlongY(shown.forward);
  const f = shown.forward;
  const u = shown.up;
  const onPad = landed.landedTime >= 0;
  const r = sortie.flight.right;
  const hero = heroPose(p, f, u);
  handle("patrol-plane")
    ?.setVisible(true)
    .setPosition(hero.position[0], hero.position[1], hero.position[2])
    .setRotation(hero.rotation[0], hero.rotation[1], hero.rotation[2]);
  // Propeller about the measured hub: disc axis (+Y local) along the nose,
  // blades spin in the disc plane.
  const [hx, hy, hz] = hero.basis;
  const nose = hz;
  const hubAhead: [number, number, number] = [hero.hub[0] + nose[0] * 0.04, hero.hub[1] + nose[1] * 0.04, hero.hub[2] + nose[2] * 0.04];
  const discRot = eulerAlongY(nose);
  handle("prop-disc")?.setVisible(onPad ? landed.propRate > 30 : sortie.flight.throttle > 0.05).setPosition(hubAhead[0], hubAhead[1], hubAhead[2]).setRotation(discRot[0], discRot[1], discRot[2]);
  const ca = Math.cos(landed.propAngle);
  const sa = Math.sin(landed.propAngle);
  const bladeX: [number, number, number] = [hx[0] * ca + hy[0] * sa, hx[1] * ca + hy[1] * sa, hx[2] * ca + hy[2] * sa];
  const bladeY: [number, number, number] = [-hx[0] * sa + hy[0] * ca, -hx[1] * sa + hy[1] * ca, -hx[2] * sa + hy[2] * ca];
  const bladeRot = eulerFromBasisLocal(bladeX, bladeY, nose);
  handle("prop-blades")?.setVisible(true).setPosition(hubAhead[0], hubAhead[1], hubAhead[2]).setRotation(bladeRot[0], bladeRot[1], bladeRot[2]);
  rigState.position = [p[0], p[1], p[2]];
  rigState.forward = [shown.cameraForward[0], shown.cameraForward[1], shown.cameraForward[2]];
  rigState.up = [u[0], u[1], u[2]];
  const spd = sortie.flight.speed;
  getPatrolV64Runtime()?.step(
    [p[0], p[1], p[2]],
    [f[0] * spd, f[1] * spd, f[2] * spd],
    atmoClock
  );

  const afterburner = handle("plane-afterburner");
  if (afterburner) {
    afterburner
      .setVisible((!onPad && sortie.flight.throttle > 0.05) || sortie.state === "preflight")
      .setPosition(p[0] - f[0] * 1.75 + u[0] * 0.05, p[1] - f[1] * 1.75 + u[1] * 0.05, p[2] - f[2] * 1.75 + u[2] * 0.05)
      .setRotation(trailRot[0], trailRot[1], trailRot[2]);
  }

  const showContrails = sortie.flight.grounded === "airborne" && sortie.flight.speed > 7;
  const contrailLeft = handle("contrail-left");
  const contrailRight = handle("contrail-right");
  if (contrailLeft && contrailRight) {
    if (showContrails) {
      contrailLeft
        .setVisible(true)
        .setPosition(
          p[0] - f[0] * 2.1 - r[0] * 1.65 + u[0] * 0.05,
          p[1] - f[1] * 2.1 - r[1] * 1.65 + u[1] * 0.05,
          p[2] - f[2] * 2.1 - r[2] * 1.65 + u[2] * 0.05
        )
        .setRotation(trailRot[0], trailRot[1], trailRot[2]);
      contrailRight
        .setVisible(true)
        .setPosition(
          p[0] - f[0] * 2.1 + r[0] * 1.65 + u[0] * 0.05,
          p[1] - f[1] * 2.1 + r[1] * 1.65 + u[1] * 0.05,
          p[2] - f[2] * 2.1 + r[2] * 1.65 + u[2] * 0.05
        )
        .setRotation(trailRot[0], trailRot[1], trailRot[2]);
    } else {
      contrailLeft.setVisible(false).setPosition(0, -65, 0);
      contrailRight.setVisible(false).setPosition(0, -65, 0);
    }
  }

  const live = sortie.rounds.rounds;
  for (let index = 0; index < ROUND_NODE_COUNT; index += 1) {
    const node = handle(`cannon-round-${index}`);
    if (!node) continue;
    const round = live[index];
    if (round) {
      const rot = eulerAlongY(round.velocity);
      node.setVisible(true).setPosition(round.position[0], round.position[1], round.position[2]).setRotation(rot[0], rot[1], rot[2]);
    } else {
      node.setVisible(false).setPosition(0, -65 - index, 0);
    }
  }
  const muzzle = handle("muzzle-flash");
  if (muzzle) {
    if (sortie.muzzleTimer > 0) {
      // One size: a flash that changes every frame flickers at 20 a second.
      const s = 0.34;
      muzzle.setVisible(true).setPosition(hubAhead[0] + nose[0] * 0.35, hubAhead[1] + nose[1] * 0.35, hubAhead[2] + nose[2] * 0.35).setScale([s, s, s]);
    } else {
      muzzle.setVisible(false).setPosition(0, -66, 0);
    }
  }
  for (let index = 0; index < IMPACT_NODE_COUNT; index += 1) {
    const node = handle(`round-impact-${index}`);
    if (!node) continue;
    const impact = sortie.impacts[index];
    if (impact) {
      const { eye } = rig;
      const k = flashSize(impact.life / IMPACT_LIFE, Math.hypot(impact.position[0] - eye[0], impact.position[1] - eye[1], impact.position[2] - eye[2]));
      node.setVisible(true).setPosition(impact.position[0], impact.position[1], impact.position[2]).setScale([k, k, k]);
    } else {
      node.setVisible(false).setPosition(0, -80 - index, 0);
    }
  }

  const ghostNode = handle("patrol-ghost");
  if (ghostNode) {
    if (ghostPlayer?.playing) {
      const gp = ghostPlayer.flight.position;
      const ghostPose = heroPose(gp, ghostPlayer.flight.forward, ghostPlayer.flight.up);
      ghostNode
        .setVisible(true)
        .setPosition(ghostPose.position[0], ghostPose.position[1], ghostPose.position[2])
        .setRotation(ghostPose.rotation[0], ghostPose.rotation[1], ghostPose.rotation[2]);
    } else {
      ghostNode.setVisible(false);
    }
  }

  // Camera clearance (M9): the chase eye trails the plane through each gate;
  // hide a ring for the moments the eye is inside its tube so it never fills
  // the frame. Purely presentational: ring sensors are unaffected.
  const eye = rig.eye;
  for (const gate of RING_GATES) {
    const d = Math.hypot(eye[0] - gate.position[0], eye[1] - gate.position[1], eye[2] - gate.position[2]);
    handle(`ring-${gate.index}`)?.setVisible(d > gate.radius * 1.7);
  }

  const liveDrones = sortie.swarm.liveDrones();
  for (let index = 0; index < DRONE_NODE_COUNT; index += 1) {
    const node = handle(`drone-${index}`);
    if (!node) continue;
    const drone = liveDrones[index];
    if (drone) {
      const yawToPlayer = Math.atan2(-(p[2] - drone.position[2]), p[0] - drone.position[0]);
      node
        .setVisible(true)
        .setPosition(drone.position[0], drone.position[1], drone.position[2])
        .setRotation(0, yawToPlayer, Math.sin(frame * 0.08 + index) * 0.22);
    } else {
      node.setVisible(false).setPosition(0, -60 - index, 0);
    }
  }
  const orbs = sortie.arena.orbStates();
  for (let index = 0; index < ORB_NODE_COUNT; index += 1) {
    const node = handle(`orb-${index}`);
    if (!node) continue;
    const orb = orbs[index];
    if (orb?.active) node.setVisible(true).setPosition(orb.position[0], orb.position[1], orb.position[2]);
    else node.setVisible(false).setPosition(0, -70 - index, 0);
  }
}

// ----------------------------------------------------------------------- hud -
// The kit HUD (createGame `hud`) is the only visible HUD. The route adds a
// screen-reader mirror and a pause/help card with the controls legend.
const a11yHud = createAccessibleHud({
  id: "patrol-wing",
  title: "Patrol Wing",
  controls: [
    "Hold ↑ or W (or Shift) on the pad: take off",
    "↑/↓ or W/S: climb / dive · ←/→ or A/D: bank · Q/E: yaw",
    "Shift: more throttle · Ctrl: less throttle",
    "Space: fire cannon",
    "P or Esc: pause · R: reset patrol"
  ],
  legend: [
    [["↑", "W"], "hold to take off / climb"],
    [["↓", "S"], "dive"],
    [["←", "→"], "bank"],
    [["Space"], "fire"],
    [["Shift"], "throttle"],
    [["R"], "reset"]
  ]
});

function scoreValue(): number {
  return sortie.rings.passedCount * 100 + sortie.swarm.downCount * 250 + (lastGrade ? Math.round(lastGrade.total * 10) : 0);
}

let airborneTime = 0;
function renderHud(): void {
  airborneTime = sortie.state === "preflight" ? 0 : airborneTime + 1 / 60;
  a11yHud.setLegendVisible(sortie.state === "preflight" || (sortie.state === "patrol" && airborneTime < 4));
  if (sortie.state === "preflight" && sortie.patrol === 1) {
    objective = sortie.phase === "run-up"
      ? usingTouch() ? "Keep holding Boost to lift off." : "Keep holding ↑ or W to lift off."
      : takeoffObjective();
  }
  const score = scoreValue();
  patrolGame.hud.set("score", score);
  patrolGame.hud.set("speed", Math.round(sortie.flight.speed * 3.6));
  patrolGame.hud.set("objective", objective);
  patrolGame.hud.set("hull", Math.round(sortie.hull));
  a11yHud.announce(`Patrol ${sortie.patrol} of ${PATROL_COUNT}. Score ${score}. Hull ${Math.round(sortie.hull)} percent. Rings ${sortie.rings.passedCount} of ${RING_GATES.length}. Drones ${sortie.swarm.liveCount} live. ${objective}`);
}

// ------------------------------------------------------------------ evidence -
function publishEvidence(): void {
  const score = scoreValue();
  const evidence = app.evidence({
    input,
    events: routeEvents,
    hud: hudBindings,
    appState: {
      score,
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
  const p = sortie.flight.position;
  const snapshot: PatrolWingEvidence = {
    // Framed once the renderer submits draw calls for the mounted island.
    framed: diagnostics.drawCalls > 0,
    state: sortie.state,
    phase: sortie.phase,
    paused,
    autoplay: autoplayEnabled,
    frame,
    score,
    patrol: sortie.patrol,
    grade: lastGrade?.grade ?? null,
    backend: sortie.arena.backend,
    drawCalls: diagnostics.drawCalls,
    look: { id: LOOK_ID, category: LOOK_CATEGORY },
    flight: {
      position: [p[0], p[1], p[2]],
      altitude: Math.max(0, p[1] - terrainSurface(p[0], p[2])),
      speed: sortie.flight.speed,
      throttle: sortie.flight.throttle,
      stalled: sortie.flight.stalled,
      grounded: sortie.flight.grounded,
      bankDeg: Number(((sortie.flight.bank * 180) / Math.PI).toFixed(2)),
      trajectoryHash: sortie.flight.trajectoryHash()
    },
    rings: {
      nextRing: sortie.rings.nextRing,
      gatesCleared: sortie.rings.passedCount,
      validity: sortie.rings.validity,
      complete: sortie.rings.complete
    },
    hull: { value: Math.round(sortie.hull), max: HULL_MAX, fraction: sortie.hull / HULL_MAX },
    drones: {
      liveCount: sortie.swarm.liveCount,
      downCount: sortie.swarm.downCount,
      spawnedCount: sortie.swarm.spawnedCount,
      positions: sortie.swarm.liveDrones().map((d) => ({ id: d.id, position: [d.position[0], d.position[1], d.position[2]] as const }))
    },
    cannon: {
      shotsFired: sortie.cannon.shotsFired,
      shotsHit: sortie.cannon.shotsHit,
      accuracy: sortie.cannon.accuracy,
      liveRounds: sortie.rounds.rounds.length,
      roundsFired: sortie.rounds.fired,
      muzzleFlash: sortie.muzzleTimer > 0,
      impacts: sortie.impactCount
    },
    ghost: {
      recorded: ghostRecorder.frameCount > 0 || lastScript.length > 0,
      frames: ghostRecorder.frameCount,
      playing: ghostPlayer?.playing ?? false,
      scriptHash: ghostRecorder.frameCount > 0 ? ghostRecorder.scriptHash() : null
    },
    fx: { liveCount: patrolGame.fx.liveCount },
    events: routeEvents.events().map((event: { readonly label: string }) => event.label),
    audio: audioEvidence(),
    evidence
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
  window.__gameEvidence = snapshot;
}

function audioEvidence(): PatrolWingEvidence["audio"] {
  const sound = patrolGame.sound?.evidence;
  for (const node of sound?.playingNodes ?? []) {
    const event = node.cue.replace(/-\d$/, "");
    if (DIRECTION_AUDIO_EVENTS.has(event)) playedAudioEvents.add(event);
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

syncRingMaterials();
syncVisuals();
renderHud();
publishEvidence();
// Loading veil (index.html): lift it once the app is ready and two frames
// have been drawn behind it, so the first thing the player sees is the lit
// airbase, never a black canvas. A timeout lifts it even if ready() stalls.
const veil = document.getElementById("pw-veil");
let disposed = false;
let veilFrame = 0;
let removeTimer: number | undefined;
const liftVeil = (): void => {
  if (!veil || veil.classList.contains("pw-gone")) return;
  veil.classList.add("pw-gone");
  removeTimer = window.setTimeout(() => veil.remove(), 700);
};
const veilTimeout = window.setTimeout(liftVeil, 15000);
app.onRenderTermination?.(({ state }) => {
  if (state !== "disposed" || disposed) return;
  disposed = true;
  qaReady = false;
  window.clearTimeout(veilTimeout);
  window.clearTimeout(removeTimer);
  cancelAnimationFrame(veilFrame);
  veil?.remove();
  safetyNet.dispose();
  a11yHud.dispose();
  impacts.dispose();
  turnComfort.dispose();
  handles.clear();
  hooks.uninstall();
  if (window.__gameEvidence === latestSnapshot) delete window.__gameEvidence;
  if (window.__aura3dGameSnapshot === latestSnapshot) delete window.__aura3dGameSnapshot;
  if (Object.getOwnPropertyDescriptor(window, "__AURA3D_SHOWCASE_PATROL_WING__")?.get === readSnapshot) {
    delete window.__AURA3D_SHOWCASE_PATROL_WING__;
  }
  latestSnapshot = undefined;
});
void patrolGame.ready().then(() => {
  if (disposed) return;
  qaReady = true;
  publishEvidence();
  veilFrame = requestAnimationFrame(() => { veilFrame = requestAnimationFrame(liftVeil); });
}, (error: unknown) => {
  if (!disposed) throw error;
});
