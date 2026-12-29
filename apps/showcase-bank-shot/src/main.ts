// Bank Shot — single-path rebuild (Live Fix B4 PORT).
// Every URL boots this module; the former legacy/v2 dispatcher is deleted.
// Salvaged verbatim: src/gameplay/{table,rules,racks,cue,ball-visuals}.ts
// (physics + pure ShotRecord-fed 3-rack 8-ball rules) and src/audio-map.ts.
import { audio, game, installQaHooks, type AuraRuntimeNodeHandle } from "@aura3d/engine";
// PRD-09: createGame owns mount/lifecycle, HUD theme, touch preset and cues.
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag } from "@aura3d/engine/game";
import hdriUrl from "../assets/env/studio_small_08_1k.hdr?url";
import { prepareBankHall } from "./hall-warmup";
import { buildBankScene, BALL_DIAMETER, CHALK_MOTES_NODE, LAMP_NODE, NEON_LOUNGE_NODE, getBankLoungeAtmosphere } from "./scene";
import { AIM_STEP, SPIN_STEP, strikeSpeedFor } from "./gameplay/cue";
import { DRAG_DEG_PER_PX, FINE_AIM_SCALE, createBankCamera, rayToPlane, type CameraInputs, type CameraPhase } from "./camera-rig";
import { mountBankControls, type BankControls } from "./controls";
import type { ShotOutcome, ShotRecord } from "./gameplay/rules";
import { createBankSessionAsync } from "./gameplay/session";
import {
  BALL_RADIUS,
  PLAY_HALF_X,
  PLAY_HALF_Z,
} from "./gameplay/table";
import { ballEulerFromBody } from "./gameplay/ball-visuals";
import { CUE_BASE_ELEVATION, cueElevationFor, type CueClearanceTable } from "./gameplay/cue-clearance";
import { createLampGate } from "./steady";
import { ClothMarks } from "./clothMarks";
import { pageGroundFxTier } from "../../../examples/shared/ground-fx";
import { strikeAudioMap, type StrikeAudioParams } from "./audio-map";

/** ElevenLabs sample pack for this table; `{format}` is resolved by the sound engine's format probe. */
const packUrl = (id: string): string => `/packs/bank-shot/${id}.{format}`;
/** Number of recorded variants per frequent cue; variant 1 keeps the base cue id. */
const CUE_VARIANTS: Partial<Record<string, number>> = { "ball-impact": 3, cushion: 2 };
/** Seeded variant picker (mulberry32): deterministic per session, no Math.random in a file that fires juice. */
let variantSeed = 0x9e3779b9;
function variantRoll(): number {
  variantSeed = (variantSeed + 0x6d2b79f5) | 0;
  let t = Math.imul(variantSeed ^ (variantSeed >>> 15), 1 | variantSeed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function variantOf<T extends string>(cue: T): T {
  const k = 1 + Math.floor(variantRoll() * (CUE_VARIANTS[cue] ?? 1));
  return (k === 1 ? cue : `${cue}-${k}`) as T;
}
import { applyBankShotScenario } from "./scenarios";


declare global {
  interface Window {
    __aura3dGameSnapshot?: BankShotEvidence;
  }
}

interface BankShotEvidence {
  readonly framed: boolean;
  readonly frame: number;
  readonly state: string;
  readonly look: { readonly id: string };
  readonly table: {
    readonly rack: number;
    readonly phase: string;
    readonly score: number;
    readonly suit: string | null;
    readonly fouls: number;
    readonly ballsRemaining: number;
    readonly clockMs: number;
    readonly potted: readonly number[];
    readonly pottedThisShot: number;
    readonly sessionComplete: boolean;
    readonly shotCount: number;
    readonly backend: string;
  };
  readonly balls: {
    readonly liveCount: number;
    readonly ballsPocketed: number;
    readonly maxAngularSpeed: number;
    readonly cue: { readonly x: number; readonly z: number; readonly speed: number } | null;
  };
  readonly aim: { readonly aimAngle: number; readonly spin: number; readonly charge: number; readonly charging: boolean };
  readonly currentShot: { readonly inFlight: boolean; readonly frames: number };
  readonly camera: {
    readonly mode: string;
    readonly yawDeg: number;
    readonly pitchDeg: number;
    readonly distance: number;
    readonly lookOffsetDeg: number;
    readonly userPitchDeg: number;
    readonly userDistance: number;
    readonly eye: readonly number[];
    readonly target: readonly number[];
    readonly clearance: string;
    readonly lampHidden: boolean;
    readonly gesture: string;
  };
  /** What the route drew this frame: the interpolated cue ball pose and the fastest live ball (m/s). */
  readonly drawn: { readonly cue: readonly [number, number] | null; readonly maxSpeed: number; readonly alpha: number };
  readonly lastShotRecord: (ShotRecord & { readonly hash: string }) | null;
  readonly poseHash: string;
  readonly freshRackHash: string;
  readonly drawCalls: number;
  readonly events: readonly string[];
  readonly audio: {
    readonly requestedEvents: readonly string[];
    readonly playedEvents: readonly string[];
    readonly playedCueCount: number;
    readonly suppressedCueCount: number;
    readonly synthCues: number;
    readonly contextState: string;
    readonly unlocked: boolean;
    readonly lastStrike: StrikeAudioParams | null;
  };
  readonly evidence: unknown;
}

// Authored look recipe (one 3000K pendant spot + pool-hall HDRI IBL).
const LOOK_ID = "bank-shot-pendant" as const;

// One session loop (src/gameplay/session.ts) drives play, the QA stepFrames hook
// and the headless tests; the route only maps its hooks onto audio/HUD/juice.
const session = await createBankSessionAsync({
  onStrike: (command) => {
    lastStrikeAudio = strikeAudioMap(strikeSpeedFor(command.power));
    cueDirection("cue-strike");
    bankShotGame.juice.fire("cue-strike");
    routeEvents.push({ type: "strike", label: "strike", frame });
    objective = say("Shot in flight.");
    strikePose = { x: cuePose()?.position[0] ?? 0, z: cuePose()?.position[2] ?? 0, angle: cueController.aimAngle, at: performance.now() };
    clothMarks.strike(strikePose.x, strikePose.z, strikePose.angle, command.power);
  },
  onShotFact: (fact) => cueDirection(fact.type === "cue-first-contact" ? "ball-impact" : "cushion"),
  onImpact: (impact) => {
    if (impact.kind === "ball-ball" && impact.speed > 0.6) cueDirection("ball-impact");
    if (impact.kind !== "ball-felt") {
      const at = sim.ballInfos().find((b) => b.number === impact.ball);
      if (at?.live) clothMarks.impact(at.x, at.z, impact.speed);
    }
  },
  onPot: (pot) => {
    sinkingBalls.set(pot.ball, performance.now());
    cueDirection("pocket");
    bankShotGame.juice.fire("pocket");
    routeEvents.push({ type: "pocket", label: `pocket:${pot.ball}`, frame });
  },
  onOutcome: (outcome) => applyOutcome(outcome),
  onClockExpired: () => {
    objective = say("Clock expired — rack lost. Press R to rerack.", "Clock expired — rack lost. Tap STRIKE to rerack.");
    void bankShotGame.hud.banner("RACK LOST", { holdMs: 2200 });
    void bankShotGame.sound?.cue("rack-lost");
  }
});
const sim = session.sim;
const rules = session.rules;
const cueController = session.cue;
const freshRackHash = sim.poseHash();
const routeEvents = game.eventLog({ label: "bank shot events", maxEvents: 18 });

const inputOptions = {
  actions: {
    aimLeft: ["KeyA", "ArrowLeft"],
    aimRight: ["KeyD", "ArrowRight"],
    aimFineLeft: ["KeyQ"],
    aimFineRight: ["KeyE"],
    spinUp: ["KeyW", "ArrowUp"],
    spinDown: ["KeyS", "ArrowDown"],
    strike: ["Space"],
    reset: ["KeyR"],
    pause: ["KeyP", "Escape"],
    recenter: ["KeyC"]
  },
  bufferMs: 100
} as const;

const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:score", label: "score", source: "app-state", valuePath: "appState.score", format: "number", a11yLabel: "score" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

let latestSnapshot: BankShotEvidence | undefined;
/** Objective copy in keyboard and touch wording; the HUD shows the touch line while the touch controls are visible. */
interface Objective { readonly keys: string; readonly touch: string }
const say = (keys: string, touch = keys): Objective => ({ keys, touch });
const AIM_OBJECTIVE = say("Drag or A/D to aim, hold the mouse or Space to charge, release to strike.", "Drag to aim, hold STRIKE, release to shoot.");
let objective: Objective = AIM_OBJECTIVE;
const touchActive = (): boolean => bankShotGame.touch?.visible === true;
const objectiveText = (): string => (touchActive() ? objective.touch : objective.keys);
/** Where the last stroke was played: the cue follows through and lifts off the line while the balls run. */
let strikePose: { readonly x: number; readonly z: number; readonly angle: number; readonly at: number } | null = null;
const cuePose = () => sim.poses().find((p) => p.name === "ball-00");

let lastStrikeAudio: StrikeAudioParams | null = null;
const ghost = session.ghost;
const sinkingBalls = new Map<number, number>();
let frame = 0;
let maxAngularSpeed = 0;
const prevQuat = new Map<string, readonly [number, number, number, number]>();
const DIRECTION_AUDIO_EVENTS = new Set(["ball-impact", "cushion", "pocket", "cue-strike", "bed"]);
const requestedAudioEvents = new Set<string>();
const playedAudioEvents = new Set<string>();

// WebGPU by default (real-GPU check 2026-12-23: same picture, frame rate at least 0.92x WebGL2); ?backend=webgl2 opts out.
const { renderer, output, worker } = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
const bankShotGame = createGame({
  ...(renderer ? { renderer } : {}),
  ...(output ? { output } : {}),
  ...(worker ? { worker } : {}),
  id: "showcase-bank-shot",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildBankScene(hdriUrl),
  input: inputOptions,
  hud: {
    theme: "tabletop",
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "SCORE" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" },
      { id: "rack", kind: "prompt", anchor: "top-right", label: "RACK" }
    ]
  },
  // One AIM stick (drag left/right to turn the cue, up/down for spin) and one STRIKE hold button (hold to draw the
  // cue back, release to shoot; tap to place ball in hand or continue). The preset's confirm/cancel pulses and second
  // stick stay unbound so they are not rendered: the unbound cancel used to sit as an empty box under SCORE.
  // index.html styles and labels both controls and places them below the table.
  touch: {
    preset: "aim-drag",
    bindings: {
      charge: "strike",
      "stick.left": "aimLeft",
      "stick.right": "aimRight",
      "stick.up": "spinUp",
      "stick.down": "spinDown"
    }
  },
  sound: {
    request: { credentials: "omit" },
    cues: {
      // ElevenLabs-made samples (audio/elevenlabs.spec.json, assets/packs/bank-shot). Ball and cushion
      // contacts fire many times a shot, so they have numbered variants picked at random.
      "ball-impact": { id: "ball-impact", asset: { url: packUrl("ball-impact-1") }, volume: 0.42 },
      "ball-impact-2": { id: "ball-impact-2", asset: { url: packUrl("ball-impact-2") }, volume: 0.42 },
      "ball-impact-3": { id: "ball-impact-3", asset: { url: packUrl("ball-impact-3") }, volume: 0.42 },
      "cushion": { id: "cushion", asset: { url: packUrl("cushion-1") }, volume: 0.3 },
      "cushion-2": { id: "cushion-2", asset: { url: packUrl("cushion-2") }, volume: 0.3 },
      "pocket": { id: "pocket", asset: { url: packUrl("pocket") }, volume: 0.6 },
      "cue-strike": { id: "cue-strike", asset: { url: packUrl("cue-strike") }, volume: 0.7 },
      "rack-won": { id: "rack-won", bus: "music", asset: { url: packUrl("sting-rack-clear") }, volume: 0.55 },
      "rack-lost": { id: "rack-lost", bus: "music", asset: { url: packUrl("sting-rack-lost") }, volume: 0.5 },
      "bed": { id: "bed", bus: "music", asset: { url: packUrl("music-bed") }, volume: 0.26, loop: true }
    }
  },
  juice: {
    "cue-strike": { hitStop: 0.02, shake: 0.12 },
    "pocket": { flash: { color: "#e8b45a", peak: 0.18, ms: 220 } }
  },
  evidence: {
    schema: 1,
    sections: {
      bankShot: () => latestSnapshot ?? { status: "unbound" },
      table: () => latestSnapshot?.table ?? { pottedThisShot: 0, score: 0 },
      balls: () => latestSnapshot?.balls ?? { maxAngularSpeed: 0, liveCount: 0, ballsPocketed: 0, cue: null }
    }
  }
});
const app = bankShotGame.app;
/** Tracks, chalk and dust on the baize (clothMarks.ts); brushed off for every new rack. */
const clothMarks = new ClothMarks(app);
let rackOver = false;
const input = bankShotGame.input;
if (!input) throw new Error("bank-shot failed to create runtime-owned input.");
bankShotGame.start();
// No "cinematic-film" preset: its depth-of-field, AO, grain and vignette washed the table in a grey haze on the real GPU.
// 6.1.4 broadcast billiard hall: clean AgX tone mapping with balanced exposure across the emerald felt & warm hall.
app.setOutput?.({ toneMapping: "agx", exposure: 0.98 });
requestedAudioEvents.add("bed");
void bankShotGame.sound?.cue("bed");

// ?debug=keys: on-screen readout of what the browser delivers versus what the game reads, for diagnosing
// "no keys work" reports from a real browser (headless checks cannot reproduce a user's devices or extensions).
if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("debug") === "keys") {
  const panel = document.createElement("pre");
  panel.style.cssText = "position:fixed;left:8px;top:64px;z-index:9999;margin:0;padding:8px 10px;font:12px/1.4 ui-monospace,monospace;color:#e8ffe8;background:rgba(0,0,0,.78);border-radius:6px;pointer-events:none;white-space:pre";
  document.body.appendChild(panel);
  const seen: string[] = [];
  const note = (type: string) => (e: KeyboardEvent) => {
    seen.push(`${type} ${e.code}${e.defaultPrevented ? " (prevented)" : ""}`);
    if (seen.length > 6) seen.shift();
  };
  window.addEventListener("keydown", note("down"), true);
  window.addEventListener("keyup", note("up"), true);
  const errors: string[] = [];
  window.addEventListener("error", (e) => { errors.push(String(e.message).slice(0, 90)); if (errors.length > 3) errors.shift(); });
  window.addEventListener("unhandledrejection", (e) => { errors.push(String((e as PromiseRejectionEvent).reason).slice(0, 90)); if (errors.length > 3) errors.shift(); });
  let renders = 0;
  app.onRender?.(() => { renders += 1; });
  const gpuName = (() => {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)).slice(0, 70) : "n/a";
    } catch { return "n/a"; }
  })();
  const tick = () => {
    const pads = typeof navigator.getGamepads === "function" ? [...navigator.getGamepads()].filter(Boolean).length : 0;
    panel.textContent = [
      `build: ${document.querySelector<HTMLScriptElement>("script[src*='showcase-bank-shot']")?.src.split("/").pop() ?? "?"}`,
      `frames: ${frame}  renders: ${renders}  aim: ${cueController.aimAngle.toFixed(2)}`,
      `gpu: ${gpuName}`,
      `errors: ${errors.length ? errors.join(" | ") : "none"}`,
      `session: ${bankShotGame.session.state}  paused: ${bankShotGame.session.paused}`,
      `focus: ${document.hasFocus()}  visible: ${document.visibilityState}  gamepads: ${pads}`,
      `held aimLeft ${input.held("aimLeft")}  aimRight ${input.held("aimRight")}  strike ${input.held("strike")}`,
      `phase: ${rules.phase}  charge: ${cueController.state().charge.toFixed(2)}`,
      `browser keys:`,
      ...seen.map((s) => `  ${s}`)
    ].join("\n");
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// Aura3D 6.4.2 `audio.acoustics` — intimate billiard hall clack acoustics tracing table-to-camera direct path & Eyring RT60
const hallAcoustics = audio.acoustics({
  walls: [
    { id: "hall-north", center: [0.1, 0.91, -2.85], normal: [0, 0, 1], widthMeters: 11, heightMeters: 3.4, material: "brick" },
    { id: "hall-south", center: [0.1, 0.91, 3.85], normal: [0, 0, -1], widthMeters: 11, heightMeters: 3.4, material: "wood" },
    { id: "hall-west", center: [-3.75, 0.91, 0.5], normal: [1, 0, 0], widthMeters: 9, heightMeters: 3.4, material: "wood" },
    { id: "hall-east", center: [3.9, 0.91, 0.5], normal: [-1, 0, 0], widthMeters: 9, heightMeters: 3.4, material: "brick" },
    { id: "hall-floor", center: [0.1, -0.79, 0.5], normal: [0, 1, 0], widthMeters: 11, heightMeters: 9, material: "carpet" },
    { id: "hall-ceiling", center: [0.1, 2.61, 0.5], normal: [0, -1, 0], widthMeters: 11, heightMeters: 9, material: "wood" }
  ],
  rayCount: 24,
  maxBounces: 3
});
const hallRt60 = hallAcoustics.computeEyringRt60({
  volumeM3: 7.65 * 6.7 * 3.4,
  surfaces: [
    { areaM2: 37.4, material: "brick" },
    { areaM2: 68.0, material: "wood" },
    { areaM2: 51.3, material: "carpet" },
    { areaM2: 14.7, material: "acousticFoam" }
  ]
});
let lastAcousticsDistanceM = 3.2;

function cueDirection(event: "ball-impact" | "cushion" | "pocket" | "cue-strike"): void {
  requestedAudioEvents.add(event);
  const cue = cuePose();
  const src: [number, number, number] = [cue?.position[0] ?? 0, BALL_RADIUS, cue?.position[2] ?? 0];
  const listener = bankCamera.pose.position;
  const direct = hallAcoustics.traceDirectPath(src, listener);
  lastAcousticsDistanceM = direct.directDistanceMeters;
  const roomTailFactor = Math.min(1, Math.max(0.72, 1.0 - (hallRt60.rt60MidSeconds - 0.55) * 0.08));
  const distGain = Math.min(1, Math.max(0.55, (2.2 / Math.max(1.4, direct.directDistanceMeters)) * roomTailFactor));
  bankShotGame.sound?.setListenerPosition({ x: listener[0], y: listener[1], z: listener[2] });
  bankShotGame.sound?.setBusVolume("sfx", distGain);
  const chosenCue = variantOf(event);
  void bankShotGame.sound?.cue(chosenCue);
  bankShotGame.sound?.setOcclusion(chosenCue, Math.min(0.65, direct.occlusionFactor));
}
void lastAcousticsDistanceM;

// ---- runtime node handles --------------------------------------------------
const handles = new Map<string, AuraRuntimeNodeHandle | undefined>();
function handle(name: string): AuraRuntimeNodeHandle | undefined {
  if (!handles.has(name)) {
    try { handles.set(name, app.nodes.require(name)); } catch { handles.set(name, undefined); }
  }
  return handles.get(name);
}
function park(h: AuraRuntimeNodeHandle | undefined): void {
  h?.setVisible(false).setPosition(0, -30, 0);
}
function poseLine(h: AuraRuntimeNodeHandle | undefined, x0: number, z0: number, x1: number, z1: number): void {
  if (!h) return;
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
  if (len < 0.01) { park(h); return; }
  h.setVisible(true).setPosition((x0 + x1) / 2, BALL_RADIUS, (z0 + z1) / 2)
    .setRotation(0, Math.atan2(-dz, dx), 0).setScale([len, 0.006, 0.006]);
}

// ---- shot flow ---------------------------------------------------------------
function doStrike(): void {
  session.strike();
}

function applyOutcome(outcome: ShotOutcome): void {
  if (outcome.rackWon) {
    objective = rules.snapshot().sessionComplete
      ? say("Session clear. Press R to replay.", "Session clear. Tap STRIKE to replay.")
      : say("Rack clear. Press Space for the next rack.", "Rack clear. Tap STRIKE for the next rack.");
    void bankShotGame.hud.banner(rules.snapshot().sessionComplete ? "SESSION CLEAR" : "RACK CLEAR", { holdMs: 2600 });
    void bankShotGame.sound?.cue("rack-won");
  } else if (outcome.rackLost) {
    objective = say("Rack lost. Press R to rerack.", "Rack lost. Tap STRIKE to rerack.");
    void bankShotGame.hud.banner("RACK LOST", { holdMs: 2200 });
    void bankShotGame.sound?.cue("rack-lost");
  } else if (outcome.foul) {
    objective = say("Foul — ball in hand. Drag or A/D/W/S to move it, click or Space to place.", "Foul — ball in hand. Drag to move it, tap STRIKE to place.");
  } else if (outcome.pottedLegal.length > 0) {
    objective = say(`Potted ${outcome.pottedLegal.join(", ")}. Aim the next shot.`);
  } else {
    objective = AIM_OBJECTIVE;
  }
  routeEvents.push({ type: outcome.foul ? "foul" : "resolve", label: outcome.foul ? "foul" : "resolve", frame });
}

function resetSession(): void {
  session.reset();
  clothMarks.brush();
  maxAngularSpeed = 0;
  strikePose = null;
  objective = AIM_OBJECTIVE;
  routeEvents.push({ type: "reset", label: "reset", frame });
}

// ---- visual sync -------------------------------------------------------------
// Butt rise so the drawn cue clears the cushion and rail (it used to run level through them and under the table when
// the cue ball sat near a cushion). Rail values mirror scene.ts: RAIL_TOP 0.052, rail outer edge 0.23 m past the cloth.
const CUE_TABLE: CueClearanceTable = { playHalfX: PLAY_HALF_X, playHalfZ: PLAY_HALF_Z, railOuterX: PLAY_HALF_X + 0.23, railOuterZ: PLAY_HALF_Z + 0.23, railTop: 0.052, shaftRadius: 0.0108 };
const CUE_LENGTH = 1.472;
let cueElevation = CUE_BASE_ELEVATION;
/** Eases the cue's elevation toward what the current stroke line needs, so the butt lifts smoothly over a rail. */
function cueTiltFor(tipX: number, tipZ: number, dirX: number, dirZ: number): number {
  const want = cueElevationFor({ tipX, tipZ, tipY: BALL_RADIUS, dirX, dirZ, length: CUE_LENGTH }, CUE_TABLE);
  cueElevation += (want - cueElevation) * 0.35;
  if (Math.abs(want - cueElevation) < 1e-4) cueElevation = want;
  // The turned cue already carries CUE_BASE_ELEVATION; a negative Z turn raises the butt further.
  return -(cueElevation - CUE_BASE_ELEVATION);
}

function syncVisuals(): void {
  const snap = rules.snapshot();
  for (const pose of sim.poses()) {
    const h = handle(pose.name);
    if (!h) continue;
    const number = Number(pose.name.slice(5));
    if (snap.potted.includes(number) || pose.position[1] < -1) {
      const t0 = sinkingBalls.get(number);
      if (t0 !== undefined && pose.position[1] > -1) {
        const t = (performance.now() - t0) / 120;
        if (t < 1) h.setVisible(true).setPosition(pose.position[0], pose.position[1] - 0.06 * t, pose.position[2]);
        else { park(h); sinkingBalls.delete(number); }
      } else park(h);
      prevQuat.delete(pose.name);
      continue;
    }
    h.setVisible(true).setScale(BALL_DIAMETER)
      .setPosition(pose.position[0], pose.position[1], pose.position[2])
      .setRotation(...ballEulerFromBody(pose.rotation));
    const prev = prevQuat.get(pose.name);
    if (prev) {
      const dot = Math.abs(prev[0] * pose.rotation[0] + prev[1] * pose.rotation[1] + prev[2] * pose.rotation[2] + prev[3] * pose.rotation[3]);
      const speed = 2 * Math.acos(Math.min(1, dot)) * 60;
      if (speed > maxAngularSpeed) maxAngularSpeed = speed;
    }
    prevQuat.set(pose.name, pose.rotation);
  }
  const cueInfo = sim.ballInfos().find((b) => b.number === 0);
  const cueBall = cuePose();
  const cueStick = handle("cue-stick"), aimLine = handle("aim-line"), aimBank = handle("aim-bank"), cueGhost = handle("cue-ghost");
  const aimGhost = handle("aim-ghost"), aimObject = handle("aim-object"), aimTangent = handle("aim-tangent");
  const parkGuide = () => { park(aimLine); park(aimBank); park(aimGhost); park(aimObject); park(aimTangent); };
  if (rules.phase === "shooting" && strikePose) {
    // Follow-through: the tip stays on the stroke line where the cue ball sat and eases back off it while the balls
    // run, so the player's cue stays on the table between strike and rest.
    parkGuide(); park(cueGhost);
    const t = Math.min(1, (performance.now() - strikePose.at) / 600);
    const back = BALL_RADIUS * 0.2 + (t * t * (3 - 2 * t)) * 0.16;
    const fx = Math.cos(strikePose.angle), fz = Math.sin(strikePose.angle);
    const tipX = strikePose.x - fx * back, tipZ = strikePose.z - fz * back;
    cueStick?.setVisible(true)
      .setPosition(tipX, BALL_RADIUS, tipZ)
      .setRotation(0, -strikePose.angle, cueTiltFor(tipX, tipZ, fx, fz));
    return;
  }
  if (rules.phase === "ball-in-hand") {
    park(cueStick); parkGuide();
    cueGhost?.setVisible(true).setScale(BALL_DIAMETER).setPosition(ghost.x, BALL_RADIUS, ghost.z);
    return;
  }
  if (!cueInfo?.live || rules.phase === "rack-won" || rules.phase === "rack-lost" || rules.phase === "shooting") {
    park(cueStick); parkGuide(); park(cueGhost);
    return;
  }
  park(cueGhost);
  const angle = cueController.aimAngle;
  const dirX = Math.cos(angle), dirZ = Math.sin(angle);
  const pullback = 0.012 + cueController.state().charge * 0.26;
  const cx = cueBall?.position[0] ?? cueInfo.x, cz = cueBall?.position[2] ?? cueInfo.z;
  // Turned cue group: tip at the group origin, shaft along -X raised 4 degrees, strike axis +X. The tip sits at the
  // ball's centre height behind the ball and draws back with the charge.
  const tipX = cx - dirX * (BALL_RADIUS + pullback), tipZ = cz - dirZ * (BALL_RADIUS + pullback);
  cueStick?.setVisible(true)
    .setPosition(tipX, BALL_RADIUS, tipZ)
    .setRotation(0, -angle, cueTiltFor(tipX, tipZ, dirX, dirZ));
  // The sweep is a physics sphereCast: only re-cast when the aim or the cue ball moved.
  if (angle !== sweepAngle || cueInfo.x !== sweepX || cueInfo.z !== sweepZ) {
    sweep = sim.sweepFromCue(angle);
    sweepAngle = angle; sweepX = cueInfo.x; sweepZ = cueInfo.z;
  }
  const hit = sweep!;
  poseLine(aimLine, cueInfo.x, cueInfo.z, hit.ghostX, hit.ghostZ);
  if (hit.kind === "cushion") {
    park(aimGhost); park(aimObject); park(aimTangent);
    const dot = dirX * hit.normalX + dirZ * hit.normalZ;
    poseLine(aimBank, hit.ghostX, hit.ghostZ,
      hit.ghostX + (dirX - 2 * dot * hit.normalX) * 0.45,
      hit.ghostZ + (dirZ - 2 * dot * hit.normalZ) * 0.45);
  } else if (hit.kind === "ball") {
    park(aimBank);
    // Ghost ball at contact; the object ball leaves along the line of centres (ghost -> object = -normal), the cue
    // ball along the tangent (its aim with the normal component removed), both scaled by how much of the hit each takes.
    let nx = -hit.normalX, nz = -hit.normalZ;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const cosCut = Math.max(0, dirX * nx + dirZ * nz);
    aimGhost?.setVisible(true).setScale(BALL_DIAMETER).setPosition(hit.ghostX, BALL_RADIUS, hit.ghostZ);
    const objLen = 0.08 + 0.42 * cosCut;
    const ox = hit.ghostX + nx * BALL_DIAMETER, oz = hit.ghostZ + nz * BALL_DIAMETER;
    poseLine(aimObject, ox, oz, ox + nx * objLen, oz + nz * objLen);
    const tx = dirX - cosCut * nx, tz = dirZ - cosCut * nz;
    const tl = Math.hypot(tx, tz);
    if (tl > 0.05) {
      const tanLen = 0.06 + 0.3 * tl;
      poseLine(aimTangent, hit.ghostX, hit.ghostZ, hit.ghostX + (tx / tl) * tanLen, hit.ghostZ + (tz / tl) * tanLen);
    } else park(aimTangent);
  } else {
    park(aimBank); park(aimGhost); park(aimObject); park(aimTangent);
  }
}
let sweep: ReturnType<typeof sim.sweepFromCue> | null = null;
let sweepAngle = Number.NaN, sweepX = Number.NaN, sweepZ = Number.NaN;

// ---- camera: free orbit behind the cue ball (src/camera-rig.ts) -------------------------
// Aim-coupled orbit round the cue ball, an independent look, wheel/pinch zoom, a raised view over the moving balls
// after each strike, and clearance against the hall box, the table and the furniture. The canopy hides while the
// eye or the sightline passes near it.
const viewAspect = (): number => (typeof window === "undefined" ? 16 / 9 : Math.max(0.2, window.innerWidth / Math.max(1, window.innerHeight)));
const bankCamera = createBankCamera({ aimAngle: cueController.aimAngle, aspect: viewAspect() });
let cameraMode = "aim";
let lampHidden = false;
const lampGate = createLampGate();
let qaCameraFreeze = false;
const cameraInputs: { -readonly [K in keyof CameraInputs]: CameraInputs[K] } = { aimAngle: 0, phase: "aim", focusX: 0, focusZ: 0, shotX: 0, shotZ: 0, aspect: 16 / 9 };
function cameraPhase(): CameraPhase {
  switch (rules.phase) {
    case "aiming": return session.inFlight || !sim.allAtRest(0.05) ? "shot" : "aim";
    case "ball-in-hand": return "place";
    case "shooting": return "shot";
    default: return "overview";
  }
}
function setLampVisible(visible: boolean): void {
  if (lampHidden === !visible) return;
  lampHidden = !visible;
  // The canopy geometry hides; its key spot stays put, so the cloth keeps the same light from every angle.
  handle(LAMP_NODE)?.setVisible(visible);
}
function syncCamera(dt: number): void {
  const phase = cameraPhase();
  cameraInputs.aimAngle = cueController.aimAngle;
  cameraInputs.phase = phase;
  cameraInputs.aspect = viewAspect();
  if (phase === "place") {
    cameraInputs.focusX = 0; cameraInputs.focusZ = 0;
  } else {
    const cue = cuePose();
    if (cue && cue.position[1] > -1) { cameraInputs.focusX = cue.position[0]; cameraInputs.focusZ = cue.position[2]; }
  }
  if (phase === "shot") {
    // Centroid of the moving balls (fallback: keep the last one), so the camera follows the action.
    let sx = 0, sz = 0, n = 0;
    for (const b of sim.ballInfos()) if (b.live && b.speed > 0.05) { sx += b.x; sz += b.z; n += 1; }
    if (n > 0) { cameraInputs.shotX = sx / n; cameraInputs.shotZ = sz / n; }
  } else { cameraInputs.shotX = 0; cameraInputs.shotZ = 0; }
  cameraMode = phase === "aim" ? (bankCamera.looking ? "look" : "aim") : phase;
  if (qaCameraFreeze) return;
  const pose = bankCamera.update(dt, cameraInputs);
  setLampVisible(lampGate(bankCamera.lampOccluding, dt));
  app.camera?.setPose(pose);
}

// ---- pointer, wheel and touch controls (src/controls.ts, src/gestures.ts) ---------------------------
let controls: BankControls | null = null;
/** Pointer charge in progress (mouse hold), so a Space release does not strike it twice. */
let pointerCharging = false;
function placeGhostAt(clientX: number, clientY: number): void {
  const rect = controls?.canvasRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return;
  const pose = bankCamera.pose;
  const hit = rayToPlane(pose.position, pose.target, pose.fov, rect.width / rect.height,
    ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2, BALL_RADIUS);
  if (!hit) return;
  const m = BALL_RADIUS + 0.02;
  ghost.x = Math.min(PLAY_HALF_X - m, Math.max(-PLAY_HALF_X + m, hit.x));
  ghost.z = Math.min(PLAY_HALF_Z - m, Math.max(-PLAY_HALF_Z + m, hit.z));
}
function confirmPlacement(): void {
  if (rules.phase === "ball-in-hand" && sim.canPlaceCue(ghost.x, ghost.z) && session.placeBallInHand()) {
    objective = say("Ball in hand placed. Aim the next shot.");
  }
}
function mountControls(): void {
  const canvas = typeof document === "undefined" ? null : document.querySelector<HTMLCanvasElement>("#app canvas");
  if (!canvas || controls) return;
  controls = mountBankControls(canvas, {
    phase: () => (bankShotGame.session.paused ? "view" : rules.phase === "aiming" ? (session.canStrike() ? "aim" : "view") : rules.phase === "ball-in-hand" ? "place" : "view"),
    canCharge: () => !bankShotGame.session.paused && session.canStrike() && !cueController.charging,
    lookMode: () => false,
    aim: (dx, dy, fine) => {
      if (rules.phase !== "aiming") return;
      // Drag right swings the view (and the cue) to the right: the camera stays behind the cue line.
      cueController.aimBy(dx * DRAG_DEG_PER_PX * (Math.PI / 180) * (fine ? FINE_AIM_SCALE : 1));
      bankCamera.pitchBy(dy);
    },
    fineAim: (dx) => { if (rules.phase === "aiming") cueController.aimBy(dx * DRAG_DEG_PER_PX * (Math.PI / 180) * FINE_AIM_SCALE); },
    look: (dx, dy) => bankCamera.lookBy(dx, dy),
    zoom: (f) => bankCamera.zoomBy(f),
    recenter: () => bankCamera.recenter(),
    place: (x, y) => { if (rules.phase === "ball-in-hand") placeGhostAt(x, y); },
    tap: () => {
      if (rules.phase === "ball-in-hand") confirmPlacement();
    },
    chargeStart: () => {
      if (session.canStrike() && !cueController.charging) { cueController.beginCharge(); pointerCharging = true; }
    },
    chargeRelease: () => {
      if (pointerCharging && cueController.charging) doStrike();
      pointerCharging = false;
    },
    chargeCancel: () => {
      if (pointerCharging) cueController.cancelCharge();
      pointerCharging = false;
    },
    strikeCancel: () => {
      // STRIKE dragged off: drop the charge; the release that follows finds nothing to strike.
      if (cueController.charging) cueController.cancelCharge();
      bankShotGame.input?.setAction("strike", false);
    }
  });
}
if (typeof window !== "undefined") {
  // Esc during a mouse or Space charge cancels the stroke only; it is stopped in the capture phase so the session
  // lifecycle's Esc pause does not also fire. Outside a charge Esc pauses as before.
  window.addEventListener("keydown", (e) => {
    if (e.code !== "Escape" || !cueController.charging) return;
    e.stopPropagation();
    controls?.cancelPointerCharge();
    cueController.cancelCharge();
    pointerCharging = false;
  }, true);
}

// ---- HUD + evidence ------------------------------------------------------------
function syncHud(): void {
  const snap = rules.snapshot();
  bankShotGame.hud.set("score", snap.score);
  bankShotGame.hud.set("objective", objectiveText());
  // index.html's touch layout (labelled AIM/STRIKE controls under the table, wrapped objective above them).
  if (typeof document !== "undefined") document.documentElement.classList.toggle("bank-touch", touchActive());
  bankShotGame.hud.set("rack", `RACK ${snap.rack} · ${snap.phase.toUpperCase()} · SUNK ${snap.potted.join(" ") || "-"}`);
}

function drawnCue(): readonly [number, number] | null {
  const pose = sim.poses().find((p) => p.name === "ball-00");
  return pose && pose.position[1] > -1 ? [Number(pose.position[0].toFixed(4)), Number(pose.position[2].toFixed(4))] : null;
}
function maxBallSpeed(): number {
  let max = 0;
  for (const b of sim.ballInfos()) if (b.live && b.speed > max) max = b.speed;
  return Number(max.toFixed(4));
}

function publishEvidence(): void {
  const snap = rules.snapshot();
  const cueInfo = sim.ballInfos().find((b) => b.number === 0);
  const diagnostics = app.diagnostics();
  const sound = bankShotGame.sound?.evidence;
  for (const node of sound?.playingNodes ?? []) {
    const event = node.cue.replace(/-\d$/, "");
    if (DIRECTION_AUDIO_EVENTS.has(event)) playedAudioEvents.add(event);
  }
  const evidence = app.evidence({
    input,
    events: routeEvents,
    hud: hudBindings,
    appState: {
      score: snap.score,
      objective: objectiveText(),
      events: routeEvents.events().map((e: { readonly label: string }) => e.label)
    },
    assets: { typedAssets: 3, missingAssets: [] },
    source: { expectsGame: true }
  });
  const snapshot: BankShotEvidence = {
    framed: diagnostics.drawCalls > 0 && sim.liveBallCount() > 0,
    frame,
    state: snap.phase,
    look: { id: LOOK_ID },
    table: {
      rack: snap.rack, phase: snap.phase, score: snap.score, suit: snap.suit,
      fouls: snap.fouls, ballsRemaining: snap.ballsRemaining, clockMs: snap.clockMs,
      potted: snap.potted, pottedThisShot: session.pendingPots.length,
      sessionComplete: snap.sessionComplete, shotCount: snap.shotCount, backend: sim.backend
    },
    balls: {
      liveCount: sim.liveBallCount(),
      ballsPocketed: snap.potted.length,
      maxAngularSpeed,
      cue: cueInfo ? { x: cueInfo.x, z: cueInfo.z, speed: cueInfo.speed } : null
    },
    aim: cueController.state(),
    currentShot: { inFlight: session.inFlight, frames: session.shootingFrames },
    camera: (() => {
      const c = bankCamera.snapshot();
      return { mode: cameraMode, yawDeg: c.yawDeg, pitchDeg: c.pitchDeg, distance: c.distance, lookOffsetDeg: c.lookOffsetDeg, userPitchDeg: c.userPitchDeg, userDistance: c.userDistance, eye: c.eye, target: c.target, clearance: c.clearance, lampHidden, gesture: controls?.gestureMode ?? "none" };
    })(),
    drawn: { cue: drawnCue(), maxSpeed: maxBallSpeed(), alpha: session.alpha },
    lastShotRecord: session.lastShotRecord,
    poseHash: sim.poseHash(),
    freshRackHash,
    drawCalls: diagnostics.drawCalls,
    events: routeEvents.events().map((e: { readonly label: string }) => e.label),
    audio: {
      requestedEvents: [...requestedAudioEvents].sort(),
      playedEvents: [...playedAudioEvents].sort(),
      playedCueCount: sound?.playedCueCount ?? 0,
      suppressedCueCount: sound?.suppressedCueCount ?? 0,
      synthCues: 0,
      contextState: sound?.contextState ?? "none",
      unlocked: sound?.unlocked ?? false,
      lastStrike: lastStrikeAudio
    },
    evidence
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
}

// ---- QA/autoplay -----------------------------------------------------------------
const bankParams = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(bankParams) || bankParams.get("autorun") === "1";

const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => rules.phase === "rack-won" || rules.phase === "rack-lost",
  restartDelay: 2.5,
  onRestart: () => {
    const won = rules.phase === "rack-won" && !rules.sessionComplete;
    session.continueAfterRack();
    objective = won ? say(`Rack ${rules.snapshot().rack}. Aim the break.`) : AIM_OBJECTIVE;
    routeEvents.push({ type: "autoplay-restart", label: won ? "next-rack" : "rerack", frame });
  }
});

function runBankAutopilot(dt = 1 / 60): void {
  autoplayHarness.enabled = autoplayEnabled;
  if (!autoplayEnabled) return;
  if (rules.phase === "rack-won" || rules.phase === "rack-lost") {
    autoplayHarness.tick(dt);
    return;
  }
  session.autopilotTick(dt);
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

let qaReady = false;
installQaHooks("bank-shot", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      frame += 1;
      runBankAutopilot();
      session.stepFrame(1 / 60);
    }
    syncCamera(count / 60);
    syncVisuals();
    syncHud();
    publishEvidence();
  },
  reset: () => {
    resetSession();
    syncVisuals();
    syncHud();
    publishEvidence();
  },
  begin: () => {
    autoplayEnabled = true;
    runBankAutopilot();
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    },
    /** QA: move the resting cue ball (aiming phase) so the cue-over-rail pose can be checked against a cushion. */
    placeCueBall: (x: number, z: number) => {
      const placed = sim.placeCue(x, z);
      syncVisuals();
      publishEvidence();
      return placed;
    },
    /** QA: the cue stick's current butt elevation (radians above horizontal). */
    cueElevation: () => cueElevation,
    /** Clipping sweep: set the camera goals (degrees, metres) and settle them; returns the solved eye. */
    cameraGoal: (goal: { yawDeg?: number; pitchDeg?: number; distance?: number; snap?: boolean; settleFrames?: number }) => {
      bankCamera.setGoal(goal);
      for (let i = 0; i < (goal.settleFrames ?? 90); i += 1) syncCamera(1 / 60);
      syncVisuals();
      return bankCamera.snapshot();
    }
  }
});

// ---- frame loop ------------------------------------------------------------------
let warmingHall = false;
app.onFrame(({ dt }) => {
  if (warmingHall) return;
  // createGame's runtime already updates this input before frame callbacks; a second update here cleared the pressed/released edges, so Space (plunger, strike, hard drop) and pause/reset never fired.
  frame += 1;
  (bankShotGame.touch as { update?: () => void } | null)?.update?.();
  const paused = bankShotGame.session.paused;
  if (!paused) {
    if (input.pressed("reset")) resetSession();
    if (input.pressed("recenter")) bankCamera.recenter();
    // Keep the initial rack and aiming view intact until their materials are
    // ready. Otherwise the break can happen before the first presented frame.
    if (qaReady) runBankAutopilot(dt);
    cueController.updateCharge(dt);
    if (rules.phase === "aiming") {
      if (input.held("aimLeft")) cueController.aimBy(-AIM_STEP);
      if (input.held("aimRight")) cueController.aimBy(AIM_STEP);
      if (input.held("aimFineLeft")) cueController.aimBy(-AIM_STEP * 0.25);
      if (input.held("aimFineRight")) cueController.aimBy(AIM_STEP * 0.25);
      if (input.held("spinUp")) cueController.spinBy(SPIN_STEP);
      if (input.held("spinDown")) cueController.spinBy(-SPIN_STEP);
      if (input.pressed("strike") && !cueController.charging && session.canStrike()) { cueController.beginCharge(); pointerCharging = false; }
      if (input.released("strike") && cueController.charging && !pointerCharging) doStrike();
    } else if (rules.phase === "ball-in-hand") {
      const step = 0.03, m = BALL_RADIUS + 0.02;
      if (input.held("aimLeft") || input.held("aimFineLeft")) ghost.x = Math.max(-PLAY_HALF_X + m, ghost.x - step);
      if (input.held("aimRight") || input.held("aimFineRight")) ghost.x = Math.min(PLAY_HALF_X - m, ghost.x + step);
      if (input.held("spinUp")) ghost.z = Math.max(-PLAY_HALF_Z + m, ghost.z - step);
      if (input.held("spinDown")) ghost.z = Math.min(PLAY_HALF_Z - m, ghost.z + step);
      if (input.pressed("strike") && sim.canPlaceCue(ghost.x, ghost.z) && session.placeBallInHand()) {
        objective = say("Ball in hand placed. Aim the next shot.");
      }
    } else if (rules.phase === "rack-won" && input.pressed("strike")) {
      session.continueAfterRack();
      objective = say(`Rack ${rules.snapshot().rack}. Aim the break.`);
    } else if (rules.phase === "rack-lost" && input.pressed("strike")) {
      // Touch has no R key: STRIKE reracks a lost rack (R still works on a keyboard).
      session.continueAfterRack();
      objective = AIM_OBJECTIVE;
    }
    // Real time: the session runs one fixed 1/60 s step per 1/60 s of dt (capped) and
    // syncVisuals draws the interpolated poses, so 60/120/144 Hz play at the same speed.
    session.stepFrame(Math.min(Math.max(dt, 0), 0.1));
  }
  const over = rules.phase === "rack-won" || rules.phase === "rack-lost";
  if (rackOver && !over) clothMarks.brush();
  rackOver = over;
  if (!paused && clothMarks.mounted) clothMarks.update(sim.ballInfos(), dt);
  syncCamera(paused ? 0 : dt);
  syncVisuals();
  getBankLoungeAtmosphere()?.step(
    paused ? 0 : dt,
    performance.now() * 0.001,
    app.nodes.get(NEON_LOUNGE_NODE),
    app.nodes.get(CHALK_MOTES_NODE),
    bankCamera.pose.position
  );
  if (!controls) mountControls();
  const aimState = cueController.state();
  controls?.update(performance.now(), aimState.charge, aimState.charging);
  if (frame % 6 === 0) syncHud();
  publishEvidence();
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
  if (warmingHall) return;
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

// Optional deterministic fixtures (?scenario=pocket|foul|eight-finish|rack-fail)
// resolve fixed ShotRecords through the real RulesEngine (salvaged scenarios).
const scenario = new URL(location.href).searchParams.get("scenario");
if (scenario) {
  applyBankShotScenario(scenario, {
    rules, sim, applyOutcome,
    sync: () => { syncVisuals(); syncHud(); publishEvidence(); }
  });
}
syncVisuals();
syncHud();
publishEvidence();
void bankShotGame.ready().then(async () => {
  if (bankShotGame.runtime.disposed) return;
  if (app.camera) {
    const { runtime } = bankShotGame;
    const wasRunning = runtime.running;
    const lampVisible = !lampHidden;
    warmingHall = true;
    if (wasRunning) runtime.pause();
    try {
      clothMarks.mount(pageGroundFxTier(app.diagnostics().backend), matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (error) {
      clothMarks.dispose();
      console.warn("[bank-shot] cloth marks unavailable", error);
    }
    try {
      const warmDynamicIds = [
        ...Array.from({ length: 16 }, (_, i) => `ball-${String(i).padStart(2, "0")}`),
        "cue-stick", "cue-ghost", "aim-line", "aim-bank", "aim-ghost", "aim-object", "aim-tangent"
      ];
      await prepareBankHall(app, () => runtime.disposed, viewAspect(), bankCamera.pose, lampVisible, setLampVisible,
        warmDynamicIds.map(handle));
      if (runtime.disposed) return;
    } catch (error) {
      if (!runtime.disposed) throw error;
      return;
    } finally {
      warmingHall = false;
      if (!runtime.disposed) {
        setLampVisible(lampVisible);
        if (wasRunning && !bankShotGame.session.paused) runtime.resume();
      }
    }
  }
  qaReady = true;
  publishEvidence();
});
