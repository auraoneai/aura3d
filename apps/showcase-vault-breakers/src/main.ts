// Vault Breakers — B4 PORT: salvaged pinball sim on a fresh single-path scene.
// Single code path: every URL boots this module; the former legacy/v2
// dispatcher is deleted. Gameplay is the salvaged `src/gameplay` tree surface
// verbatim (table/ball-flow/flippers/plunger/missions/scoring, one widened
// asset-id type at the port cut); the scene, HUD, input and evidence are new.
import { audio, game, installQaHooks, type AuraMaterialSpec, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import { installSafetyNet } from "@aura3d/debug";
// PRD-09: mounted via the shared runtime — createGame owns mount/lifecycle,
// the arcade-neon HUD theme, the flippers touch preset, and game-sfx cues.
import { createAutoplayHarness, createGame, readAutoplayFlag } from "@aura3d/engine/game";

/** ElevenLabs sample pack for this table; `{format}` is resolved by the sound engine's format probe. */
const packUrl = (id: string): string => `/packs/vault-breakers/${id}.{format}`;
/** A cue or one of its numbered variants (`bumper`, `bumper-2`, ...), picked at random so repeats do not machine-gun. */
function variantOf<T extends string>(cue: T, count: number): T {
  const k = 1 + Math.floor(Math.random() * count);
  return (k === 1 ? cue : `${cue}-${k}`) as T;
}
import { assets } from "./aura-assets.route";
import { IMPACT_FX, warmImpactFx } from "./impact-fx";
import { BANK_IDS, createTableSimulationAsync } from "./gameplay/table";
import { VaultFlow, type VaultGameEvent } from "./gameplay/ball-flow";
import { FlipperController } from "./gameplay/flippers";
import { PlungerController } from "./gameplay/plunger";
import { VaultAutopilot } from "./gameplay/autopilot";
import { advanceVaultFrame, createVaultFrameClock, resetVaultFrameClock, type VaultFrameClock } from "./gameplay/frame-clock";
import {
  BANK_LAMP_OFF,
  BANK_LAMP_ON,
  BUMPER_COORDS,
  buildVaultScene,
  CABINET_LACQUER,
  DECK_PRACTICAL_ID,
  FLIPPER_CAR_PAINT,
  FLIPPER_TIP_RUBBER,
  GI_LAMP_POSITION,
  GI_RIGHT_PRACTICAL_ID,
  GUIDE_RAMP_GLASS,
  LOOK_ID,
  PINBALL_CHROME,
  PLAYFIELD_BED,
  ROUTE_OUTPUT,
  STRONGROOM_ID,
  TARGET_DOWN,
  TARGET_DROP_DEPTH,
  TARGET_FACE_Y,
  TARGET_ON,
  VAULT_BLUEPRINT_NODE,
  VAULT_BRASS_RAIL,
  VAULT_BREACH_SHOCKWAVE,
  VAULT_DISSOLVE_SHIELD_NODE,
  VAULT_FORCE_FIELD,
  VAULT_MULTIPLIER_GPU_TEXT,
  VAULT_MULTIPLIER_TEXT_NODE,
  VAULT_SDF_DIORAMA_NODE,
  LAMP_MATERIALS,
  advanceVaultDoor,
  giLampPlacement,
  lowestBallZ,
  tableCameraPose,
  tableLamps,
  vaultPoseTransforms
} from "./scene";

export {
  CABINET_LACQUER,
  FLIPPER_CAR_PAINT,
  FLIPPER_TIP_RUBBER,
  GUIDE_RAMP_GLASS,
  PINBALL_CHROME,
  PLAYFIELD_BED,
  VAULT_BRASS_RAIL
};

declare global {
  interface Window {
    __aura3dGameSnapshot?: VaultBreakersEvidence;
    __AURA3D_GAME_EVIDENCE__?: Record<string, unknown>;
  }
}

interface VaultBreakersEvidence {
  readonly framed: boolean;
  readonly state: string;
  readonly frame: number;
  readonly score: number;
  readonly ballsLeft: number;
  readonly drains: number;
  readonly flipperActivations: number;
  readonly bumperHits: number;
  readonly backend: string;
  readonly look: { readonly id: string; readonly category: string };
  readonly ball: {
    readonly inPlay: boolean;
    readonly activeBalls: number;
    readonly ball: number;
    readonly ballsRemaining: number;
  };
  readonly table: {
    readonly phase: string;
    readonly score: number;
    readonly multiplier: number;
    readonly banksDown: number;
    readonly vaultOpen: boolean;
    readonly multiball: boolean;
    /** Drawn vault door swing (advanceVaultDoor): open 0 shut .. 1 fully open; swinging while 0 < open < 1. */
    readonly vaultDoor: { readonly open: number; readonly swinging: boolean };
    readonly tiltLocked: boolean;
    readonly tiltStrikes: number;
    readonly missionLine: string;
    readonly orbitLoops: number;
    readonly bumperHitsThisBall: number;
    readonly sensorEventCount: number;
    readonly poseHash: string;
    readonly backend: string;
    readonly drawCalls: number;
  };
  readonly fx: { readonly liveCount: number };
  readonly events: readonly string[];
  // S11-style audio evidence, read from the real GameAudio object: requested
  // direction events vs those its evidence reports as actually-played nodes.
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
const sim = await createTableSimulationAsync();
const flippers = new FlipperController(sim.flippers);
const flow = new VaultFlow(flippers, sim);
const frameClock = createVaultFrameClock(sim);
const plunger = new PlungerController();
const routeEvents = game.eventLog({ label: "vault breakers events", maxEvents: 18 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:score", label: "score", source: "app-state", valuePath: "appState.score", format: "number", a11yLabel: "score" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

// Latest published snapshot, read by the createGame evidence section and
// compatibility globals (`__aura3dGameSnapshot`, `__VAULT_BREAKERS_EVIDENCE__`).
let latestSnapshot: VaultBreakersEvidence | undefined;

// WebGPU by default (real-GPU check 2026-12-23: same picture, frame rate at least 0.92x WebGL2); ?backend=webgl2 opts out.
const { renderer, output, worker } = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
const vaultGame = createGame({
  ...(renderer ? { renderer } : {}),
  ...(worker ? { worker } : {}),
  id: "showcase-vault-breakers",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  // Sports/table grade (product-studio): the interior-warm look's own default is cinematic-film.
  output: { ...ROUTE_OUTPUT, ...output },
  scene: () => buildVaultScene(sim),
  input: {
    actions: {
      leftFlipper: ["KeyA", "ArrowLeft"],
      rightFlipper: ["KeyD", "ArrowRight"],
      serve: ["Space"],
      nudge: ["KeyS"],
      reset: ["KeyR"],
      pause: ["KeyP", "Escape"]
    },
    bufferMs: 100
  },
  hud: {
    theme: "arcade-neon",
    // The meter widget reads `max` at runtime (HudMeterSpec) but the C-24
    // HudWidgetSpec contract type does not declare it (#1086), so the spec
    // list is widened at this one boundary.
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "SCORE" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "MISSION" },
      { id: "plunger", kind: "meter", max: 1, anchor: "top-right", label: "PLUNGER" }
    ] as unknown as readonly { readonly id: string; readonly kind: string; readonly anchor: "top-left" | "bottom" | "top-right"; readonly label?: string }[]
  },
  touch: {
    preset: "flippers",
    bindings: { "flip-left": "leftFlipper", "flip-right": "rightFlipper", plunger: "serve", tilt: "nudge" }
  },
  sound: {
    request: { credentials: "omit" },
    cues: {
      // art/direction.ts audio[] events on ElevenLabs-made samples (audio/elevenlabs.spec.json,
      // assets/packs/vault-breakers). Frequent cues have numbered variants picked at random.
      // "ball-roll" has no honest discrete cue point and is never requested.
      flipper: { id: "flipper", asset: { url: packUrl("flipper-1") }, volume: 0.32 },
      "flipper-2": { id: "flipper-2", asset: { url: packUrl("flipper-2") }, volume: 0.32 },
      "flipper-3": { id: "flipper-3", asset: { url: packUrl("flipper-3") }, volume: 0.32 },
      bumper: { id: "bumper", asset: { url: packUrl("bumper-1") }, volume: 0.5 },
      "bumper-2": { id: "bumper-2", asset: { url: packUrl("bumper-2") }, volume: 0.5 },
      "bumper-3": { id: "bumper-3", asset: { url: packUrl("bumper-3") }, volume: 0.5 },
      plunger: { id: "plunger", asset: { url: packUrl("plunger") }, volume: 0.55 },
      mission: { id: "mission", asset: { url: packUrl("mission") }, volume: 0.7 },
      bed: { id: "bed", bus: "music", asset: { url: packUrl("music-bed") }, volume: 0.3, loop: true },
      drain: { id: "drain", asset: { url: packUrl("drain") }, volume: 0.6 }
    }
  },
  juice: {
    "vault-open": { flash: { color: "#ffd24d", peak: 0.25, ms: 320 }, punch: { fovDeg: 1.6, ms: 240 } },
    "ball-drain": { vignette: { amount: 0.5, ms: 500 } }
  },
  evidence: {
    schema: 1,
    sections: {
      vaultBreakers: () => currentEvidence() ?? { status: "unbound" },
      ball: () => currentEvidence()?.ball ?? null,
      table: () => currentEvidence()?.table ?? null,
      fx: () => currentEvidence()?.fx ?? null
    }
  }
});
const app = vaultGame.app;
const input = vaultGame.input;
if (!input) throw new Error("vault-breakers failed to create runtime-owned input.");
// Drive the createGame lifecycle: start() transitions the session
// booting -> loading -> playing after the first presented draw.
vaultGame.start();
void vaultGame.sound?.cue("bed");

// ------------------------------------------------------------------- state ---
const DIRECTION_AUDIO_EVENTS = new Set(["flipper", "bumper", "plunger", "mission", "bed"]);
const requestedAudioEvents = new Set<string>(["bed"]);
const playedAudioEvents = new Set<string>();
const handles = new Map<string, AuraRuntimeNodeHandle | undefined>();
const downTargets = new Set<string>();
/** Seeded aiming computer player for `?autoplay=1`; emits flipper buttons only. */
const autopilot = new VaultAutopilot();
function autopilotFlippers(): { leftHeld: boolean; rightHeld: boolean } {
  return autopilot.update(sim, { downTargets, vaultOpen: flow.snapshot().vaultOpen });
}
let frame = 0;
let drains = 0;
let bumperHits = 0;
let bumperHitsThisBall = 0;
let nudgeFlip = false;
let objective = "Hold Space to charge the plunger, release to serve.";
/** Vault door swing progress 0..1 (real time, so hit-stop never freezes the payoff). */
let vaultDoorOpen = 0;
let vaultDoorOpening = false;
/** Real-time clock for the table lamps, plus the last bumper/sling contact (lamp flash). */
let lampClock = 0;
let lastBumperAt = -Infinity;
let lastSlingAt = -Infinity;
const bumperBurstAt: Record<string, number> = { left: -Infinity, right: -Infinity, center: -Infinity };
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let vaultShockwaveActive = false;
let lastMultiplierSign = "VAULT 1X";
let heistDspEnergy = 0;
// Aura3D 6.4.2 `audio.graph` — MetaSounds procedural heist synth/impact DSP graph triggered on bumper hits, bank clears & vault breach
const heistSynthGraph = audio.graph({
  preset: "pluck",
  frequency: 330,
  rt60: 1.5,
  gain: 0.65
});
const heistDspScratch = new Float32Array(128);

function triggerHeistSynth(frequencyHz: number, drive = 2.4): void {
  heistSynthGraph.setParam("osc", "frequency", frequencyHz);
  heistSynthGraph.setParam("fold", "drive", drive);
  heistSynthGraph.triggerGate("env", true);
  heistSynthGraph.renderBlock(heistDspScratch);
  let peak = 0;
  for (let i = 0; i < heistDspScratch.length; i += 1) {
    const a = Math.abs(heistDspScratch[i]!);
    if (a > peak) peak = a;
  }
  heistDspEnergy = Math.min(1, peak);
  heistSynthGraph.triggerGate("env", false);
}

function triggerVaultShockwave(origin: readonly [number, number, number]): void {
  if (reducedMotion) return;
  VAULT_BREACH_SHOCKWAVE.trigger(origin);
  vaultShockwaveActive = true;
  const swNode = handle("vault-breach-shockwave");
  const sw = VAULT_BREACH_SHOCKWAVE.shockwave;
  swNode?.setPosition(origin[0], origin[1], origin[2]);
  swNode?.setUniform?.("u_shockOrigin", [origin[0], origin[1], origin[2]]);
  swNode?.setUniform?.("u_shockParams", [Math.max(0.08, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
}

function pulseVaultForceField(origin: readonly [number, number, number], strength = 1.2): void {
  VAULT_FORCE_FIELD.hit(origin, strength);
}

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

function cueDirectionEvent(event: "flipper" | "bumper" | "plunger" | "mission"): void {
  requestedAudioEvents.add(event);
  void vaultGame.sound?.cue(event === "flipper" || event === "bumper" ? variantOf(event, 3) : event);
}

function recordEvents(events: readonly VaultGameEvent[]): void {
  for (const event of events) {
    const label = event.type === "target-down" ? `target-down:${event.id}`
      : event.type === "bank-clear" ? `bank-clear:${event.bank}`
        : event.type;
    routeEvents.push({
      type: event.type,
      label,
      severity: event.type === "vault-open" || event.type === "multiball-start" ? "success"
        : event.type === "tilt-lock" || event.type === "game-over" ? "warning" : "info",
      frame
    });
    switch (event.type) {
      case "serve":
        bumperHitsThisBall = 0;
        objective = "Ball in play. A/D flippers, S nudge.";
        cueDirectionEvent("plunger");
        break;
      case "bumper": {
        bumperHits += 1;
        bumperHitsThisBall += 1;
        lastBumperAt = lampClock;
        cueDirectionEvent("bumper");
        const hitPos = fastestBallPosition() ?? [0, 0.42, -1.7];
        vaultGame.fx.burst(IMPACT_FX.bumper.kind, hitPos, IMPACT_FX.bumper);
        // Vivid molten-gold radial sparks using the already-warmed spark pool
        vaultGame.fx.burst("spark", hitPos, { color: "#ffdf5a", count: 14 });
        // Trigger nearest bumper jewel flash & molten-gold burst wave
        let nearest: (typeof BUMPER_COORDS)[number] = BUMPER_COORDS[0];
        let bestD = Infinity;
        for (const b of BUMPER_COORDS) {
          const d = Math.hypot(hitPos[0] - b.x, hitPos[2] - b.z);
          if (d < bestD) { bestD = d; nearest = b; }
        }
        bumperBurstAt[nearest.tag] = lampClock;
        triggerVaultShockwave([nearest.x, 0.36, nearest.z]);
        pulseVaultForceField([nearest.x, 0.56, -3.26], 0.9);
        triggerHeistSynth(310 + (bumperHits % 5) * 65, 2.6);
        break;
      }
      case "sling":
        lastSlingAt = lampClock;
        vaultGame.fx.burst(IMPACT_FX.sling.kind, fastestBallPosition() ?? [0, 0.42, 2.1], IMPACT_FX.sling);
        break;
      case "target-down":
        downTargets.add(event.id);
        handle(`target:${event.id}`)?.setMaterial(TARGET_DOWN);
        setTargetDrop(event.id, true);
        break;
      case "bank-clear":
        objective = `Bank clear. ${flow.snapshot().missionLine}`;
        cueDirectionEvent("mission");
        triggerVaultShockwave([0, 0.38, -2.4]);
        pulseVaultForceField([0, 0.58, -3.26], 1.5);
        triggerHeistSynth(520, 3.1);
        break;
      case "vault-open":
        objective = "Vault is open — shoot the vault for multiball.";
        vaultDoorOpening = true;
        vaultGame.juice.fire("vault-open");
        cueDirectionEvent("mission");
        triggerVaultShockwave([0, 0.42, -3.35]);
        pulseVaultForceField([0, 0.58, -3.26], 2.2);
        triggerHeistSynth(660, 3.6);
        break;
      case "multiball-start":
        objective = "Multiball! Keep every ball alive.";
        triggerVaultShockwave([0, 0.42, -3.25]);
        break;
      case "ball-drain":
        drains += 1;
        void vaultGame.sound?.cue("drain");
        vaultGame.juice.fire("ball-drain");
        break;
      case "ball-end":
        objective = event.nextBall === null ? "Game over. Press R to play again." : `Ball ${event.nextBall}. Hold Space to serve.`;
        break;
      case "tilt-strike":
        objective = `Tilt strike ${event.strikes} of 3.`;
        break;
      case "tilt-lock":
        objective = "TILT — flippers locked until the ball ends.";
        break;
      case "game-over":
        objective = `Game over at ${event.score}. Press R to reset.`;
        break;
      case "reset":
        objective = "Hold Space to charge the plunger, release to serve.";
        break;
      default:
        break;
    }
  }
}

/** Drop targets sink into the playfield when hit (only the lamp face stays visible as a lit slot) and rise on reset. */
const targetHome = new Map(sim.visuals.filter((v) => v.name.startsWith("target:")).map((v) => [v.name, v.position] as const));
function setTargetDrop(id: string, down: boolean): void {
  const at = targetHome.get(`target:${id}`);
  if (!at) return;
  handle(`target:${id}`)?.setPosition(at[0], TARGET_FACE_Y - (down ? TARGET_DROP_DEPTH : 0), at[2]);
}

function fastestBallPosition(): readonly [number, number, number] | undefined {
  let best: readonly [number, number, number] | undefined;
  let bestSpeed = -1;
  for (const k of sim.kinematics()) {
    if (k.state === "play" && k.speed > bestSpeed) {
      bestSpeed = k.speed;
      best = [k.position[0], k.position[1] + 0.28, k.position[2]];
    }
  }
  return best;
}

function resetTable(): void {
  plunger.cancelCharge();
  flow.reset();
  resetVaultFrameClock(frameClock);
  recordEvents(flow.drainEvents());
  drains = 0;
  bumperHitsThisBall = 0;
  downTargets.clear();
  autopilot.reset();
  vaultDoorOpen = 0;
  vaultDoorOpening = false;
  // Target inserts relight: restore the lit material the builder authored.
  for (const id of sim.targetIds) {
    handle(`target:${id}`)?.setMaterial(TARGET_ON);
    setTargetDrop(id, false);
  }
  lampSent.clear();
  lastBumperAt = lastSlingAt = -Infinity;
  bumperBurstAt.left = bumperBurstAt.right = bumperBurstAt.center = -Infinity;
  VAULT_BREACH_SHOCKWAVE.update(1.0);
  vaultShockwaveActive = false;
  handle("vault-breach-shockwave")?.setUniform?.("u_shockParams", [0, 1, 0, VAULT_BREACH_SHOCKWAVE.shockwave.ringWidth]);
  VAULT_FORCE_FIELD.effect.clearHits();
}

// ---------------------------------------------------------------- frame loop -
const vaultParams = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(vaultParams) || vaultParams.get("autorun") === "1";

const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => flow.phase === "game-over",
  restartDelay: 2.5,
  onRestart: resetTable
});

function autopilotServe(): void {
  autoplayHarness.enabled = autoplayEnabled;
  if (!autoplayEnabled) return;
  if (flow.phase === "game-over") {
    autoplayHarness.tick(1 / 60);
    return;
  }
  if ((flow.phase === "attract" || flow.phase === "await-serve") && flow.serve(autopilot.serveCharge())) {
    recordEvents(flow.drainEvents());
  }
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

let qaReady = false;
installQaHooks("vault-breakers", {
  ready: () => qaReady,
  state: () => currentEvidence() ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      autopilotServe();
      if (autoplayEnabled) flippers.update(autopilotFlippers());
      recordEvents(flow.update(1));
      vaultDoorOpen = advanceVaultDoor(vaultDoorOpen, vaultDoorOpening, 1 / 60);
      lampClock += 1 / 60;
    }
    syncVisuals();
    renderHud();
    publishEvidence();
  },
  reset: () => {
    resetTable();
    syncVisuals();
    renderHud();
    publishEvidence();
  },
  begin: () => {
    autoplayEnabled = true;
    autopilotServe();
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    }
  }
});

app.onFrame(({ dt: rawDt }) => {
  // createGame's runtime already updates this input before frame callbacks; a second update here cleared the pressed/released edges, so Space (plunger, strike, hard drop) and pause/reset never fired.
  lampClock += Math.max(0, rawDt);
  vaultDoorOpen = advanceVaultDoor(vaultDoorOpen, vaultDoorOpening, rawDt);
  const dt = vaultGame.session.scaledDt(rawDt);
  frame += 1;
  if (dt <= 0 || vaultGame.session.paused) {
    sampleAudioEvidence();
    return;
  }
  if (input.pressed("reset")) resetTable();
  autopilotServe();

  // Plunger: hold to charge, release to serve (salvaged PlungerController).
  if (input.pressed("serve") && (flow.phase === "attract" || flow.phase === "await-serve")) plunger.beginCharge();
  plunger.update(dt);
  if (input.released("serve") && plunger.charging) {
    const charge = plunger.release();
    if (charge !== null && flow.serve(charge)) recordEvents(flow.drainEvents());
  }

  const activationsBefore = flippers.activationCount;
  const autoFlippers = autoplayEnabled ? autopilotFlippers() : { leftHeld: false, rightHeld: false };
  flippers.update({
    leftHeld: input.held("leftFlipper") || autoFlippers.leftHeld,
    rightHeld: input.held("rightFlipper") || autoFlippers.rightHeld
  });
  if (flippers.activationCount > activationsBefore) cueDirectionEvent("flipper");

  if (input.pressed("nudge")) {
    nudgeFlip = !nudgeFlip;
    flow.nudge(nudgeFlip ? -1 : 1);
    recordEvents(flow.drainEvents());
  }

  // Real-time table: whole 1/60 s steps from frame time, balls drawn between the last two (M1, frame-clock.ts).
  recordEvents(advanceVaultFrame(frameClock, flow, dt));
  syncVisuals(frameClock, rawDt);
  renderHud();
  // Evidence is built when read (window globals, QA state, app evidence), not every frame: app.evidence() plus
  // app.diagnostics() cost ~7 ms of CPU per frame on the 6.1.0 real-GPU gate. Only the audio sample is per frame.
  sampleAudioEvidence();
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

function syncVisuals(clock?: VaultFrameClock, cameraDt = 1 / 60): void {
  const transforms = vaultPoseTransforms(sim, vaultDoorOpen, clock);
  for (const pose of transforms) {
    const h = handle(pose.name);
    if (!h) continue;
    h.setPosition(pose.position[0], pose.position[1], pose.position[2])
      .setRotation(pose.rotation.x, pose.rotation.y, pose.rotation.z)
      .setVisible(pose.visible);
  }
  followLowestBall(lowestBallZ(transforms), cameraDt);
  const snap = flow.snapshot();
  // The waiting ball shows only while a serve is awaited; once served the
  // solver ball is the only ball on the table.
  handle("plunger-captive-ball")?.setVisible(snap.phase === "attract" || snap.phase === "await-serve");
  const lamps = tableLamps({
    time: lampClock,
    phase: snap.phase,
    banksDown: snap.banksDown,
    vaultOpen: snap.vaultOpen,
    multiball: snap.multiball,
    sinceBumper: lampClock - lastBumperAt,
    sinceSling: lampClock - lastSlingAt,
    reducedMotion
  });
  for (const [name, intensity] of Object.entries(lamps.emissive)) {
    const base = LAMP_MATERIALS[name];
    if (base) setLampMaterial(name, { ...base, emissiveIntensity: intensity });
  }
  for (let index = 0; index < 5; index += 1) {
    const lit = index < snap.banksDown;
    const material = lit ? BANK_LAMP_ON : BANK_LAMP_OFF;
    setLampMaterial(`bank-status-${index}`, { ...material, emissiveIntensity: lamps.banks[index] });
  }
  const nextBank = BANK_IDS.find((bank) => ![0, 1, 2].every((t) => downTargets.has(`${bank}:t${t}`)));
  for (const id of sim.targetIds) {
    if (downTargets.has(id)) continue;
    const [bank, target] = id.split(":");
    const level = bank === nextBank ? lamps.nextBankInserts[Number(target?.slice(1) ?? 0)] ?? 1.8 : 1.8;
    setLampMaterial(`target:${id}`, { ...TARGET_ON, emissiveIntensity: level });
  }
  for (const [id, intensity] of Object.entries(lamps.practicals)) {
    const gain = id === DECK_PRACTICAL_ID || id === GI_RIGHT_PRACTICAL_ID ? giLamps.gain : 1;
    const quantised = (Math.round(intensity * 4) / 4) * gain;
    if (lampSent.get(id) === quantised) continue;
    lampSent.set(id, quantised);
    const node = handle(id);
    try {
      node?.setLight?.({ intensity: quantised });
    } catch {
      // Runtime light control off for this build: the emissive lamps still carry the table's life.
    }
  }
  // 6.4.2 shader uniforms: warm brass sconce sheen, dispersive crystal bumper jewels, golden beams & molten spark bursts.
  const tClock = reducedMotion ? 0 : lampClock;
  const beamBoost = snap.multiball ? 0.19 : snap.vaultOpen ? 0.16 : 0.125;
  const beamPulse = reducedMotion ? 1 : 0.92 + 0.08 * Math.sin(lampClock * 1.6);
  for (const side of ["left", "right"] as const) {
    const beam = handle(`vault-beam-${side}`);
    beam?.setUniform?.("uClock", tClock);
    beam?.setUniform?.("uBeamIntensity", beamBoost * beamPulse);
  }
  // Aura3D 6.4.2 vault containment force-field barrier, dissolve security shield, blueprint schematic, SDF diorama & GPU multiplier text.
  const barrier = handle("vault-laser-barrier");
  if (barrier) {
    barrier.setVisible(!snap.vaultOpen);
    if (!snap.vaultOpen) {
      VAULT_FORCE_FIELD.update(Math.max(0, Math.min(0.1, cameraDt)));
      const ffUniforms = VAULT_FORCE_FIELD.effect.getUniforms();
      barrier.setUniform?.("u_ffParams1", [...(ffUniforms.u_ffParams1!.value as readonly number[])]);
      for (let hi = 0; hi < 4; hi += 1) {
        const ho = ffUniforms[`u_hitOrigin${hi}`];
        const hp = ffUniforms[`u_hitParam${hi}`];
        if (ho) barrier.setUniform?.(`u_hitOrigin${hi}`, [...(ho.value as readonly number[])]);
        if (hp) barrier.setUniform?.(`u_hitParam${hi}`, [...(hp.value as readonly number[])]);
      }
    }
  }
  const dissolveShield = handle(VAULT_DISSOLVE_SHIELD_NODE);
  if (dissolveShield) {
    const bumperSpike = Number.isFinite(lampClock - lastBumperAt) ? Math.max(0, 1 - (lampClock - lastBumperAt) / 0.45) * 0.28 : 0;
    const baseDissolve = snap.vaultOpen ? Math.min(1, 0.35 + vaultDoorOpen * 0.65) : Math.min(0.88, 0.08 + (snap.banksDown / 5) * 0.58 + bumperSpike);
    dissolveShield.setVisible(baseDissolve < 0.99);
    dissolveShield.setUniform?.("u_disParams0", [baseDissolve, 0, 0.12, 4.8 + heistDspEnergy * 1.4]);
  }
  const nextSign = snap.multiball
    ? `MULTIBALL ${snap.multiplier}X`
    : snap.vaultOpen
      ? `BREACH ${snap.multiplier}X`
      : `VAULT ${snap.multiplier}X`;
  if (nextSign !== lastMultiplierSign) {
    lastMultiplierSign = nextSign;
    const reshaped = VAULT_MULTIPLIER_GPU_TEXT.reshape(nextSign);
    handle(VAULT_MULTIPLIER_TEXT_NODE)?.setText?.(reshaped.content);
  }
  if (!reducedMotion) {
    handle(VAULT_BLUEPRINT_NODE)?.setRotation(0.28, 0.36 + tClock * 0.42, 0);
    handle(VAULT_SDF_DIORAMA_NODE)?.setRotation(0, -tClock * 0.65, 0);
  }
  heistDspEnergy *= Math.exp(-Math.max(0, cameraDt) * 6);
  if (vaultShockwaveActive) {
    const progress = VAULT_BREACH_SHOCKWAVE.update(Math.max(0, Math.min(0.1, cameraDt)));
    const sw = VAULT_BREACH_SHOCKWAVE.shockwave;
    const swNode = handle("vault-breach-shockwave");
    swNode?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
    swNode?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
    if (progress >= 1) vaultShockwaveActive = false;
  }
  const sconceGlow = 0.58 + (snap.vaultOpen ? 0.24 : 0) + (reducedMotion ? 0 : 0.08 * Math.sin(lampClock * 1.8));
  for (let i = 0; i < 4; i += 1) {
    const s = handle(`sconce-brass-${i}`);
    s?.setUniform?.("uClock", tClock);
    s?.setUniform?.("uWarmGlow", sconceGlow);
  }
  for (const b of BUMPER_COORDS) {
    const since = lampClock - (bumperBurstAt[b.tag] ?? -Infinity);
    const burstProgress = reducedMotion || !Number.isFinite(since) || since < 0 || since > 0.34 ? 1 : since / 0.34;
    const hitFlash = burstProgress < 1 ? Math.pow(1 - burstProgress, 1.5) : 0;
    const jewel = handle(`bumper-jewel-${b.tag}`);
    jewel?.setUniform?.("uClock", tClock);
    jewel?.setUniform?.("uHitFlash", hitFlash);
    const crown = handle(`bumper-crown-${b.tag}`);
    crown?.setUniform?.("uClock", tClock);
    crown?.setUniform?.("uWarmGlow", 0.5 + hitFlash * 0.6);
    const burst = handle(`bumper-burst-${b.tag}`);
    if (burst) {
      burst.setVisible(burstProgress < 1);
      if (burstProgress < 1) burst.setUniform?.("uProgress", burstProgress);
    }
  }
}

/**
 * §6.1 camera: fixed high-angle table view with a small vertical follow of the lowest active ball. The ball z
 * comes from the drawn (frame-clock alpha blended) pose, so the follow is as smooth as the ball; a 0.35 s
 * exponential ease on top keeps a serve or drain from jerking the view. Portrait viewports get the top-down pose.
 */
/** Where the GI lamps hang now; the scene starts with the wide-screen place. */
let giLamps = giLampPlacement(16 / 9);
function placeGiLamps(aspect: number): void {
  const next = giLampPlacement(aspect);
  if (next.x === giLamps.x) return;
  giLamps = next;
  try {
    handle(DECK_PRACTICAL_ID)?.setLight?.({ position: [-next.x, GI_LAMP_POSITION[1], GI_LAMP_POSITION[2]] });
    handle(GI_RIGHT_PRACTICAL_ID)?.setLight?.({ position: [next.x, GI_LAMP_POSITION[1], GI_LAMP_POSITION[2]] });
  } catch {
    // Runtime light control off for this build: the lamps keep their authored place.
  }
}

let cameraFollowZ = 0;
let lastCameraKey = "";
function followLowestBall(ballZ: number | undefined, dt: number): void {
  const goal = ballZ ?? 0;
  const k = reducedMotion ? 1 : 1 - Math.exp(-Math.max(0, dt) / 0.35);
  cameraFollowZ += (goal - cameraFollowZ) * k;
  const host = document.getElementById("app");
  const w = host?.clientWidth || window.innerWidth;
  const h = host?.clientHeight || window.innerHeight;
  const aspect = h > 0 ? w / h : 16 / 9;
  placeGiLamps(aspect);
  const pose = tableCameraPose(aspect, cameraFollowZ);
  const key = `${pose.position.map((v) => v.toFixed(4)).join(",")}|${pose.fov}`;
  if (key === lastCameraKey) return;
  lastCameraKey = key;
  // Portrait frames the backglass art whole; the generated strongroom in front of it is only a few pixels there.
  handle(STRONGROOM_ID)?.setVisible(aspect >= 1);
  app.camera?.setPose({ position: pose.position, target: pose.target, fov: pose.fov });
}

/** Last value sent per lamp; skips redundant material patches (quantised to 0.05). */
const lampSent = new Map<string, number>();
function setLampMaterial(name: string, next: AuraMaterialSpec): void {
  const intensity = (next as { readonly emissiveIntensity?: number }).emissiveIntensity ?? 0;
  const quantised = Math.round(intensity * 20) / 20;
  const key = `${name}|${(next as { readonly name?: string }).name ?? ""}`;
  if (lampSent.get(key) === quantised) return;
  lampSent.set(key, quantised);
  handle(name)?.setMaterial({ ...next, emissiveIntensity: quantised } as AuraMaterialSpec);
}

// ----------------------------------------------------------------------- hud -
/**
 * Route skin for the kit's flippers touch preset and HUD (the kit sheets use zero-specificity `:where()` / single
 * classes, and control rects are inline styles, so these rules use !important where they move a control):
 * - flipper zones are invisible tap areas over the lower half of the screen, each half of the width, with a small
 *   LEFT / RIGHT hint pill at the screen edge (never drawn over the flippers or slingshots);
 * - the plunger pulse becomes a labelled LAUNCH key and the tilt pulse a labelled NUDGE key, both on the screen edges
 *   above the hints (the bare tilt box used to sit under SCORE);
 * - on phones the MISSION strip spans the full safe width and wraps, and the Aura3D credit moves under the top HUD row (above the backbox).
 */
const ROUTE_SKIN_CSS = `
.a3g-touch-flippers .a3g-tc[data-control="flip-left"],
.a3g-touch-flippers .a3g-tc[data-control="flip-right"] {
  top: 50% !important; height: 50% !important; width: 50% !important;
  background: transparent !important; border: 0 !important; border-radius: 0 !important;
}
.a3g-touch-flippers .a3g-tc[data-control="flip-left"] { left: 0 !important; }
.a3g-touch-flippers .a3g-tc[data-control="flip-right"] { left: 50% !important; }
.a3g-touch-flippers .a3g-tc[data-control="flip-left"].a3g-tc-down,
.a3g-touch-flippers .a3g-tc[data-control="flip-right"].a3g-tc-down { background: rgba(255,61,240,.06) !important; }
.a3g-touch-flippers .a3g-tc[data-control^="flip-"]::after {
  position: absolute; bottom: 132px; padding: 3px 7px; border-radius: 999px;
  font: 700 10px/1.2 system-ui, sans-serif; letter-spacing: .1em; color: rgba(255,255,255,.78);
  background: rgba(10,8,16,.55); border: 1px solid rgba(255,210,77,.45); pointer-events: none;
}
.a3g-touch-flippers .a3g-tc[data-control="flip-left"]::after { content: "\\25C0  LEFT"; left: 4px; }
.a3g-touch-flippers .a3g-tc[data-control="flip-right"]::after { content: "RIGHT  \\25B6"; right: 4px; }
.a3g-touch-flippers .a3g-tc[data-control="plunger"],
.a3g-touch-flippers .a3g-tc[data-control="tilt"] {
  top: auto !important; bottom: 168px !important; width: 58px !important; height: 50px !important;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
  background: rgba(10,8,16,.6) !important; border: 1px solid rgba(255,210,77,.6) !important; border-radius: 12px !important;
  font: 800 9px/1.1 system-ui, sans-serif; letter-spacing: .08em; color: #ffe7a0;
}
.a3g-touch-flippers .a3g-tc[data-control="plunger"] { left: auto !important; right: 4px !important; }
.a3g-touch-flippers .a3g-tc[data-control="tilt"] { left: 4px !important; }
.a3g-touch-flippers .a3g-tc[data-control="plunger"]::before { content: "\\25B2"; font-size: 16px; color: #ffd24d; }
.a3g-touch-flippers .a3g-tc[data-control="plunger"]::after { content: "LAUNCH"; }
.a3g-touch-flippers .a3g-tc[data-control="tilt"]::before { content: "\\21C4"; font-size: 16px; color: #38e1ff; }
.a3g-touch-flippers .a3g-tc[data-control="tilt"]::after { content: "NUDGE"; }
.a3g-touch-flippers .a3g-tc[data-control="plunger"].a3g-tc-down,
.a3g-touch-flippers .a3g-tc[data-control="tilt"].a3g-tc-down { background: rgba(255,210,77,.28) !important; }
@media (orientation: portrait) and (max-width: 480px) {
  .a3g-hud .a3g-a-bottom { grid-column: 1 / -1; padding-bottom: 6px; }
  .a3g-hud .a3g-w-objective { white-space: normal; max-width: 100%; box-sizing: border-box; text-align: center; overflow-wrap: anywhere; font-size: 12px; }
  .a3d-credit { right: auto !important; left: 50% !important; bottom: auto !important; top: calc(58px + env(safe-area-inset-top, 0px)) !important; transform: translateX(-50%); font-size: 9px !important; }
}
`;
function installRouteSkin(): void {
  if (typeof document === "undefined" || document.getElementById("vault-breakers-skin")) return;
  const style = document.createElement("style");
  style.id = "vault-breakers-skin";
  style.textContent = ROUTE_SKIN_CSS;
  document.head.append(style);
}
installRouteSkin();

// The kit widgets (declared in the createGame `hud` option) are the only visible HUD. This element is the screen-reader
// mirror of the same state: visually hidden, never drawn over the kit's top-left score widget.
const hudRoot = createHud();
function createHud(): HTMLElement {
  const root = document.createElement("aside");
  root.id = "vault-breakers-hud";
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
  const snap = flow.snapshot();
  vaultGame.hud.set("score", snap.score);
  vaultGame.hud.set("objective", `${objective}  Ball ${snap.ball}, ${snap.ballsRemaining} left, x${snap.multiplier}, banks ${snap.banksDown}/5`);
  vaultGame.hud.set("plunger", plunger.state().charge);
  hudRoot.textContent = `Vault Breakers. Score ${snap.score}. Ball ${snap.ball}, ${snap.ballsRemaining} left, multiplier ${snap.multiplier}. Banks ${snap.banksDown} of 5. ${snap.missionLine}. ${objective}`;
}

// ------------------------------------------------------------------ evidence -
/** The frame `latestSnapshot` was built on; a read on a later frame builds it again. */
let latestSnapshotFrame = -1;

let publishingEvidence = false;

function currentEvidence(): VaultBreakersEvidence | undefined {
  // app.evidence() reads the evidence sections below while a snapshot is being built: they see the previous one.
  if (!publishingEvidence && (!latestSnapshot || latestSnapshotFrame !== frame)) publishEvidence();
  return latestSnapshot;
}

const EVIDENCE_GLOBALS = ["__aura3dGameSnapshot", "__VAULT_BREAKERS" + "_EVIDENCE__", "__AURA3D_SHOWCASE" + "_VAULT_BREAKERS__"] as const;
let evidenceGlobalsInstalled = false;

/** Window evidence globals are getters over `currentEvidence()`; a harness that assigns one replaces the getter. */
function installEvidenceGlobal(target: object, name: string): void {
  Object.defineProperty(target, name, {
    configurable: true,
    enumerable: true,
    get: currentEvidence,
    set(value: unknown) { Object.defineProperty(target, name, { configurable: true, enumerable: true, writable: true, value }); }
  });
}

function publishEvidence(): void {
  if (publishingEvidence) return;
  publishingEvidence = true;
  try { buildEvidence(); } finally { publishingEvidence = false; }
}

function buildEvidence(): void {
  latestSnapshotFrame = frame;
  const snap = flow.snapshot();
  const evidence = app.evidence({
    input,
    events: routeEvents,
    hud: hudBindings,
    appState: {
      score: snap.score,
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
  const snapshot: VaultBreakersEvidence = {
    // Framed once the renderer submits draw calls for the mounted table.
    framed: diagnostics.drawCalls > 0,
    state: snap.phase,
    frame,
    score: snap.score,
    ballsLeft: snap.ballsRemaining,
    drains,
    flipperActivations: flippers.activationCount,
    bumperHits,
    backend: snap.backend,
    look: { id: LOOK_ID, category: "interior" },
    ball: {
      inPlay: snap.phase === "play",
      activeBalls: snap.activeBalls,
      ball: snap.ball,
      ballsRemaining: snap.ballsRemaining
    },
    table: {
      phase: snap.phase,
      score: snap.score,
      multiplier: snap.multiplier,
      banksDown: snap.banksDown,
      vaultOpen: snap.vaultOpen,
      multiball: snap.multiball,
      vaultDoor: { open: Number(vaultDoorOpen.toFixed(3)), swinging: vaultDoorOpening && vaultDoorOpen < 1 },
      tiltLocked: snap.tiltLocked,
      tiltStrikes: snap.tiltStrikes,
      missionLine: snap.missionLine,
      orbitLoops: snap.orbitLoops,
      bumperHitsThisBall,
      sensorEventCount: snap.sensorEventCount,
      poseHash: sim.poseHash(),
      backend: snap.backend,
      drawCalls: diagnostics.drawCalls
    },
    fx: { liveCount: vaultGame.fx.liveCount },
    events: routeEvents.events().map((event: { readonly label: string }) => event.label),
    audio: audioEvidence(),
    evidence
  };
  latestSnapshot = snapshot;
  if (!evidenceGlobalsInstalled) {
    evidenceGlobalsInstalled = true;
    for (const name of EVIDENCE_GLOBALS) installEvidenceGlobal(window, name);
  }
  const registry = window.__AURA3D_GAME_EVIDENCE__;
  if (registry && Object.getOwnPropertyDescriptor(registry, "showcase-vault-breakers")?.get !== currentEvidence) {
    installEvidenceGlobal(registry, "showcase-vault-breakers");
  }
}

/** Records which direction cues are playing this frame (cues end between evidence reads). */
function sampleAudioEvidence(): void {
  for (const node of vaultGame.sound?.evidence?.playingNodes ?? []) {
    const event = node.cue.replace(/-\d$/, "");
    if (DIRECTION_AUDIO_EVENTS.has(event)) playedAudioEvents.add(event);
  }
}

function audioEvidence(): VaultBreakersEvidence["audio"] {
  const sound = vaultGame.sound?.evidence;
  sampleAudioEvidence();
  return {
    requestedEvents: [...requestedAudioEvents].sort(),
    playedEvents: [...playedAudioEvents].sort(),
    playedCueCount: sound?.playedCueCount ?? 0,
    suppressedCueCount: sound?.suppressedCueCount ?? 0,
    contextState: sound?.contextState ?? "none",
    unlocked: sound?.unlocked ?? false
  };
}

// Deterministic capture fixtures (games.json scenarios): drive the real
// salvaged flow at fixed plunger charges, the old route's scenario charges.
const scenario = new URL(location.href).searchParams.get("scenario");
if (scenario === "in-play" || scenario === "03-mid") {
  if (flow.serve(0.62)) recordEvents(flow.drainEvents());
  recordEvents(flow.update(30));
} else if (scenario === "bumper-hit" || scenario === "04-action") {
  if (flow.serve(0.78)) recordEvents(flow.drainEvents());
  for (let batch = 0; batch < 60 && bumperHitsThisBall === 0; batch += 1) recordEvents(flow.update(10));
} else if (scenario === "drained") {
  if (flow.serve(0.5)) recordEvents(flow.drainEvents());
  for (let batch = 0; batch < 120 && flow.phase === "play"; batch += 1) recordEvents(flow.update(10));
}

syncVisuals();
renderHud();
publishEvidence();
void vaultGame.ready().then(() => {
  warmImpactFx(vaultGame.fx);
  qaReady = true;
  publishEvidence();
});
