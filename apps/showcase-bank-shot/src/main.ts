// Bank Shot — single-path rebuild (Live Fix B4 PORT).
// Every URL boots this module; the former legacy/v2 dispatcher is deleted.
// Salvaged verbatim: src/gameplay/{table,rules,racks,cue,ball-visuals}.ts
// (physics + pure ShotRecord-fed 3-rack 8-ball rules) and src/audio-map.ts.
import { game, installQaHooks, type AuraRuntimeNodeHandle } from "@aura3d/engine";
// PRD-09: createGame owns mount/lifecycle, HUD theme, touch preset and cues.
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag } from "@aura3d/engine/game";
import hdriUrl from "../assets/env/studio_small_08_1k.hdr?url";
import {
  buildBankScene,
  BALL_DIAMETER,
  BANK_AIM_CAMERA_POSITION,
  BANK_AIM_CAMERA_TARGET,
  BANK_CAMERA_FOV,
  BANK_CAMERA_POSITION,
  BANK_CAMERA_TARGET,
  BANK_PORTRAIT_CAMERA_FOV,
  BANK_PORTRAIT_CAMERA_POSITION,
  BANK_PORTRAIT_CAMERA_TARGET,
  KEY_SPOT_INTENSITY,
  KEY_SPOT_NODE,
  KEY_SPOT_PORTRAIT_INTENSITY,
  KEY_SPOT_PORTRAIT_POSITION,
  KEY_SPOT_POSITION,
  LAMP_NODE
} from "./scene";
import { AIM_STEP, SPIN_STEP, strikeSpeedFor } from "./gameplay/cue";
import type { ShotOutcome, ShotRecord } from "./gameplay/rules";
import { createBankSession } from "./gameplay/session";
import {
  BALL_RADIUS,
  PLAY_HALF_X,
  PLAY_HALF_Z,
} from "./gameplay/table";
import { ballEulerFromBody } from "./gameplay/ball-visuals";
import { strikeAudioMap, type StrikeAudioParams } from "./audio-map";

/** ElevenLabs sample pack for this table; `{format}` is resolved by the sound engine's format probe. */
const packUrl = (id: string): string => `/packs/bank-shot/${id}.{format}`;
/** Number of recorded variants per frequent cue; variant 1 keeps the base cue id. */
const CUE_VARIANTS: Partial<Record<string, number>> = { "ball-impact": 3, cushion: 2 };
function variantOf<T extends string>(cue: T): T {
  const k = 1 + Math.floor(Math.random() * (CUE_VARIANTS[cue] ?? 1));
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
  readonly camera: { readonly mode: string; readonly aimBlend: number };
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
const session = createBankSession({
  onStrike: (command) => {
    lastStrikeAudio = strikeAudioMap(strikeSpeedFor(command.power));
    cueDirection("cue-strike");
    bankShotGame.juice.fire("cue-strike");
    routeEvents.push({ type: "strike", label: "strike", frame });
    objective = say("Shot in flight.");
    strikePose = { x: cuePose()?.position[0] ?? 0, z: cuePose()?.position[2] ?? 0, angle: cueController.aimAngle, at: performance.now() };
  },
  onShotFact: (fact) => cueDirection(fact.type === "cue-first-contact" ? "ball-impact" : "cushion"),
  onImpact: (impact) => {
    if (impact.kind === "ball-ball" && impact.speed > 0.6) cueDirection("ball-impact");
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
    pause: ["KeyP", "Escape"]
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
const AIM_OBJECTIVE = say("Aim with A/D, hold Space to charge, release to strike.", "Drag to aim, hold the strike button, release to shoot.");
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

const bankShotGame = createGame({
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
const input = bankShotGame.input;
if (!input) throw new Error("bank-shot failed to create runtime-owned input.");
bankShotGame.start();
// No "cinematic-film" preset: its depth-of-field, AO, grain and vignette washed the table in a grey haze on the real GPU.
app.setOutput?.({ toneMapping: "agx", exposure: 0.9 });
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

function cueDirection(event: "ball-impact" | "cushion" | "pocket" | "cue-strike"): void {
  requestedAudioEvents.add(event);
  void bankShotGame.sound?.cue(variantOf(event));
}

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
    objective = say("Foul — ball in hand. Move with A/D/W/S, Space to place.", "Foul — ball in hand. Drag to move it, tap STRIKE to place.");
  } else if (outcome.pottedLegal.length > 0) {
    objective = say(`Potted ${outcome.pottedLegal.join(", ")}. Aim the next shot.`);
  } else {
    objective = AIM_OBJECTIVE;
  }
  routeEvents.push({ type: outcome.foul ? "foul" : "resolve", label: outcome.foul ? "foul" : "resolve", frame });
}

function resetSession(): void {
  session.reset();
  maxAngularSpeed = 0;
  strikePose = null;
  objective = AIM_OBJECTIVE;
  routeEvents.push({ type: "reset", label: "reset", frame });
}

// ---- visual sync -------------------------------------------------------------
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
  // From straight above a 13 mm cue is a hairline on a phone: the portrait pose thickens it (group-local y/z, the
  // shaft runs along x) so it reads at 390 px. Desktop keeps the true diameter.
  cueStick?.setScale(portraitView ? [1, CUE_PORTRAIT_THICKNESS, CUE_PORTRAIT_THICKNESS] : 1);
  if (rules.phase === "shooting" && strikePose) {
    // Follow-through: the tip stays on the stroke line where the cue ball sat and eases back off it while the balls
    // run, so the player's cue stays on the table between strike and rest.
    park(aimLine); park(aimBank); park(cueGhost);
    const t = Math.min(1, (performance.now() - strikePose.at) / 600);
    const back = BALL_RADIUS * 0.2 + (t * t * (3 - 2 * t)) * 0.16;
    const fx = Math.cos(strikePose.angle), fz = Math.sin(strikePose.angle);
    cueStick?.setVisible(true)
      .setPosition(strikePose.x - fx * back, BALL_RADIUS, strikePose.z - fz * back)
      .setRotation(0, -strikePose.angle, 0);
    return;
  }
  if (!cueInfo?.live || rules.phase === "rack-won" || rules.phase === "rack-lost" || rules.phase === "shooting") {
    park(cueStick); park(aimLine); park(aimBank); park(cueGhost);
    return;
  }
  if (rules.phase === "ball-in-hand") {
    park(cueStick); park(aimLine); park(aimBank);
    cueGhost?.setVisible(true).setScale(BALL_DIAMETER).setPosition(ghost.x, BALL_RADIUS, ghost.z);
    return;
  }
  park(cueGhost);
  const angle = cueController.aimAngle;
  const dirX = Math.cos(angle), dirZ = Math.sin(angle);
  const pullback = 0.012 + cueController.state().charge * 0.26;
  const cx = cueBall?.position[0] ?? cueInfo.x, cz = cueBall?.position[2] ?? cueInfo.z;
  // Turned cue group: tip at the group origin, shaft along -X raised 4 degrees, strike axis +X. The tip sits at the
  // ball's centre height behind the ball and draws back with the charge.
  cueStick?.setVisible(true)
    .setPosition(cx - dirX * (BALL_RADIUS + pullback), BALL_RADIUS, cz - dirZ * (BALL_RADIUS + pullback))
    .setRotation(0, -angle, 0);
  const sweep = sim.sweepFromCue(angle);
  poseLine(aimLine, cueInfo.x, cueInfo.z, sweep.ghostX, sweep.ghostZ);
  if (sweep.kind === "cushion") {
    const dot = dirX * sweep.normalX + dirZ * sweep.normalZ;
    poseLine(aimBank, sweep.ghostX, sweep.ghostZ,
      sweep.ghostX + (dirX - 2 * dot * sweep.normalX) * 0.45,
      sweep.ghostZ + (dirZ - 2 * dot * sweep.normalZ) * 0.45);
  } else park(aimBank);
}

// ---- camera: §6.1 high three-quarter that tightens while aiming ---------------------
// Eased 0..1 blend toward the aim pose while the cue is drawn (aiming), back to the
// wide pose for the roll-out. Portrait viewports keep a near top-down pose.
let aimBlend = 0;
let cameraMode = "rest";
// Idle "breathing" drift: position and target translate together around an 8 cm
// circle every 10 s (constant ~5 cm/s, never a bounce). Off under reduced motion.
const DRIFT_RADIUS = 0.08;
const DRIFT_PERIOD_S = 10;
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let driftClock = 0;
// The portrait camera looks straight down from above the pendant, so the lamp would
// fill the frame: hide it there (the downlight still lights the cloth).
let lampHidden = false;
let portraitView = false;
/** Cue diameter multiplier in the portrait top-down pose. */
const CUE_PORTRAIT_THICKNESS = 2.2;
function setLampVisible(visible: boolean): void {
  if (lampHidden === !visible) return;
  lampHidden = !visible;
  handle(LAMP_NODE)?.setVisible(visible);
  // With the canopy hidden the key spot rises and strengthens: the cloth lights evenly edge to edge from above
  // instead of a hot, desaturated centre under a dark vignette at the 1 m lamp height.
  handle(KEY_SPOT_NODE)?.setLight?.(visible
    ? { position: [...KEY_SPOT_POSITION], intensity: KEY_SPOT_INTENSITY }
    : { position: [...KEY_SPOT_PORTRAIT_POSITION], intensity: KEY_SPOT_PORTRAIT_INTENSITY });
}
function syncCamera(dt: number): void {
  driftClock += Math.max(0, dt);
  const phase = (driftClock / DRIFT_PERIOD_S) * Math.PI * 2;
  const drift: [number, number, number] = reducedMotion ? [0, 0, 0] : [Math.cos(phase) * DRIFT_RADIUS, Math.sin(phase) * DRIFT_RADIUS * 0.4, Math.sin(phase) * DRIFT_RADIUS];
  const portrait = typeof window !== "undefined" && window.innerHeight > window.innerWidth * 1.15;
  portraitView = portrait;
  const aiming = rules.phase === "aiming" && session.canStrike();
  const goal = aiming ? 1 : 0;
  // ~0.35 s half-life ease in both directions.
  aimBlend += (goal - aimBlend) * (1 - Math.pow(0.5, Math.max(0, dt) / 0.35));
  if (Math.abs(goal - aimBlend) < 1e-4) aimBlend = goal;
  const k = aimBlend * aimBlend * (3 - 2 * aimBlend);
  cameraMode = portrait ? "portrait" : k > 0.5 ? "aim" : "rest";
  setLampVisible(!portrait);
  if (portrait) {
    const add = (v: readonly number[]): [number, number, number] => [v[0]! + drift[0], v[1]!, v[2]! + drift[2]];
    app.camera?.setPose({ position: add(BANK_PORTRAIT_CAMERA_POSITION), target: add(BANK_PORTRAIT_CAMERA_TARGET), fov: BANK_PORTRAIT_CAMERA_FOV });
    return;
  }
  const mix = (a: readonly number[], b: readonly number[]): [number, number, number] =>
    [a[0]! + (b[0]! - a[0]!) * k + drift[0], a[1]! + (b[1]! - a[1]!) * k + drift[1], a[2]! + (b[2]! - a[2]!) * k + drift[2]];
  app.camera?.setPose({
    position: mix(BANK_CAMERA_POSITION, BANK_AIM_CAMERA_POSITION),
    target: mix(BANK_CAMERA_TARGET, BANK_AIM_CAMERA_TARGET),
    fov: BANK_CAMERA_FOV
  });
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
    camera: { mode: cameraMode, aimBlend },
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
    }
  }
});

// ---- frame loop ------------------------------------------------------------------
app.onFrame(({ dt }) => {
  // createGame's runtime already updates this input before frame callbacks; a second update here cleared the pressed/released edges, so Space (plunger, strike, hard drop) and pause/reset never fired.
  frame += 1;
  (bankShotGame.touch as { update?: () => void } | null)?.update?.();
  const paused = bankShotGame.session.paused;
  if (!paused) {
    if (input.pressed("reset")) resetSession();
    runBankAutopilot(dt);
    cueController.updateCharge(dt);
    if (rules.phase === "aiming") {
      if (input.held("aimLeft")) cueController.aimBy(-AIM_STEP);
      if (input.held("aimRight")) cueController.aimBy(AIM_STEP);
      if (input.held("aimFineLeft")) cueController.aimBy(-AIM_STEP * 0.25);
      if (input.held("aimFineRight")) cueController.aimBy(AIM_STEP * 0.25);
      if (input.held("spinUp")) cueController.spinBy(SPIN_STEP);
      if (input.held("spinDown")) cueController.spinBy(-SPIN_STEP);
      if (input.pressed("strike") && !cueController.charging && session.canStrike()) cueController.beginCharge();
      if (input.released("strike") && cueController.charging) doStrike();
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
  syncCamera(paused ? 0 : dt);
  syncVisuals();
  if (frame % 6 === 0) syncHud();
  publishEvidence();
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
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
void bankShotGame.ready().then(() => {
  qaReady = true;
  publishEvidence();
});
