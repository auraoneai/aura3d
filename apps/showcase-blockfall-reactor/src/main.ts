// Blockfall Reactor: stack charged cells in the reactor well and discharge
// full rows through the cabinet vents. Stabilise the core (24 lines) before
// the stack reaches the spawn rows (overload).
//
// Rules live in ./sim.ts (pure, unit-tested); the falling-blocks kit owns the
// grid, bag and scoring. This module mounts the procedural reactor cabinet
// (./scene.ts), draws the board with bevelled two-part cells, and animates
// every moving part from the simulation: vents flare and sparks fly on
// discharge, the core pulses, coils spin with core heat, heat gauges rise and
// warning pylons pulse at overload.
import "../../showcase-port-shared/hud-tokens.css";
import "./reactor-hud.css";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import {
  audio,
  game,
  installQaHooks,
  material,
  camera,
  type AuraColor,
  type AuraRuntimeNodeHandle,
  type AuraTransformSpec
} from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag } from "@aura3d/engine/game";

/** ElevenLabs sample pack for this route; `{format}` is resolved by the sound engine's format probe. */
const packUrl = (id: string): string => `/packs/blockfall-reactor/${id}.{format}`;
/** Recorded variants per frequent cue; variant 1 keeps the base cue id. */
const CUE_VARIANTS: Partial<Record<string, number>> = { move: 3, rotate: 2, "tile-lock": 3 };
function variantOf<T extends string>(cue: T): T {
  const k = 1 + Math.floor(Math.random() * (CUE_VARIANTS[cue] ?? 1));
  return (k === 1 ? cue : `${cue}-${k}`) as T;
}
import { assets } from "./aura-assets.route";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  HIDDEN_ROWS,
  OVERLOAD_HEAT,
  RUN_SEED,
  STABILISE_LINES,
  VISIBLE_ROWS,
  coreHeat,
  createOpeningBoard,
  dropPosition,
  fullRows,
  nextBotAction,
  pieceCells,
  placePiece,
  runOutcome,
  type ActivePiece,
  type Board,
  type Piece,
  type RunOutcome
} from "./sim";
import {
  CORE_Z,
  HOUSING_FRONT,
  HOUSING_X,
  floorY,
  scanLineY,
  streakMaterial,
  GAUGE_MAX,
  gaugeFillPosition,
  FLASH_MS,
  HEAT_ORANGE,
  ION,
  LOOK_ID,
  NEXT_COUNT,
  OVERLOAD_RED,
  QUAD_GOLD,
  REACTOR_CONTAINMENT_MESHLETS,
  REACTOR_DISSOLVE_SWEEP_NODE,
  REACTOR_FORCE_FIELD,
  REACTOR_LINE_SHOCKWAVE,
  REACTOR_PARTS,
  REACTOR_STATUS_GPU_TEXT,
  REACTOR_STATUS_TEXT_NODE,
  SPARK_POOL,
  STREAKS,
  VENT_SLATS,
  WARM_WHITE,
  activeBodyMaterial,
  bayLayout,
  baySlotCell,
  baySlotCentre,
  boardCenterY,
  boardOrigin,
  boardTop,
  buildScene,
  cellPosition,
  framingFor,
  pieceColors,
  railSize,
  settledTransforms,
  SETTLED_SHADE,
  shade,
  wellWidth,
  cellSize,
  coreAmbient,
  ventMaterial,
  SHOCKWAVE_GAP_MS,
  type ReactorFraming
} from "./scene";
import { PIECE_GLIDE_S, createPieceGlide } from "./present";
import { CellRubble, RUBBLE_NODE, rubbleNode, rubbleTier } from "./rubble";
import type { DebrisHandle } from "../../showcase-port-shared/settlingDebris";

declare global {
  interface Window {
    __aura3dGameSnapshot?: BlockfallReactorEvidence;
  }
}

type KitState = ReturnType<typeof falling.snapshot>;

interface BlockfallReactorEvidence {
  readonly framed: boolean;
  readonly frame: number;
  readonly score: number;
  readonly lines: number;
  readonly level: number;
  readonly checksum: string;
  readonly active: { readonly kind: Piece; readonly x: number; readonly y: number; readonly rotation: number } | null;
  readonly hold: Piece | null;
  /** True for both terminal outcomes (stabilised or overload): the run has ended. */
  readonly gameOver: boolean;
  readonly outcome: RunOutcome;
  readonly resets: number;
  readonly objective: string;
  readonly heat: number;
  readonly discharge: { readonly count: number; readonly lastLines: number; readonly quads: number; readonly ventGlow: number };
  readonly ambient: { readonly corePhase: number; readonly coreSpin: number; readonly coreOrbit: number };
  readonly events: readonly string[];
  readonly look: { readonly id: string; readonly category: string };
  readonly board: {
    readonly width: number;
    readonly height: number;
    readonly visibleRows: number;
    readonly filledCells: number;
    readonly rendering: "instanced-procedural";
    readonly cell: { readonly parts: readonly string[]; readonly metres: number };
    readonly next: readonly Piece[];
    readonly drawCalls: number;
  };
  readonly cabinet: { readonly assets: readonly string[]; readonly procedural: readonly string[] };
  readonly flash: { readonly modelBased: boolean; readonly activeRows: readonly number[]; readonly liveSparks: number; readonly corePulse: number };
  readonly framing: { readonly rig: string; readonly subjectScreenHeightFraction: number | null };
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

const BOT_INTERVAL_FRAMES = 4;
const TICK_HZ = 30;

const inputOptions = {
  actions: {
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    rotateRight: ["KeyW", "ArrowUp", "KeyX"],
    rotateLeft: ["KeyQ", "KeyZ"],
    softDrop: ["KeyS", "ArrowDown"],
    hardDrop: ["Space"],
    hold: ["KeyC", "ShiftLeft", "ShiftRight"],
    pause: ["KeyP", "Escape"],
    reset: ["KeyR"]
  },
  bufferMs: 100
} as const;

// One row per 30 kit frames (1 s at the 30 Hz tick) with a 12-frame lock
// delay: a resting piece locks in 0.4 s instead of the former 24 gravity
// ticks (~2 minutes), so unattended pieces settle and the round progresses.
const falling = game.fallingBlocks({
  width: BOARD_WIDTH,
  height: BOARD_HEIGHT,
  hiddenRows: HIDDEN_ROWS,
  seed: RUN_SEED,
  gravityFrames: 30,
  lockDelayFrames: 12
});
const routeEvents = game.eventLog({ label: "blockfall reactor events", maxEvents: 18 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:score", label: "score", source: "app-state", valuePath: "appState.score", format: "number", a11yLabel: "score" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" }
] as const;

let latestSnapshot: BlockfallReactorEvidence | undefined;
setupOpeningBoard();

// WebGPU by default (real-GPU check 2026-12-23: same picture, frame rate at least 0.92x WebGL2); ?backend=webgl2 opts out.
const { renderer, output, worker } = labAppOptions(readLabFlags(), { backend: "auto", createWorker: createWorkerRendererWorker });
const blockfallGame = createGame({
  ...(renderer ? { renderer } : {}),
  ...(output ? { output } : {}),
  ...(worker ? { worker } : {}),
  id: "blockfall-reactor",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildScene(falling.snapshot().board).add(rubbleNode()),
  input: inputOptions,
  hud: {
    theme: "arcade-neon",
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "SCORE" },
      { id: "level", kind: "prompt", anchor: "top-left", label: "LEVEL" },
      { id: "lines", kind: "score", anchor: "top-right", label: "LINES" },
      { id: "heat", kind: "prompt", anchor: "top-right", label: "CORE HEAT" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" }
    ]
  },
  // Seven-button pad (glyphs drawn by reactor-hud.css): move, soft drop, both rotations, hard drop and hold.
  touch: {
    preset: "dpad-4btn",
    bindings: { left: "left", right: "right", block: "softDrop", light: "rotateRight", jump: "rotateLeft", heavy: "hardDrop", special: "hold" }
  },
  sound: {
    request: { credentials: "omit" },
    cues: {
      // ElevenLabs-made samples (audio/elevenlabs.spec.json, assets/packs/blockfall-reactor). Move, rotate
      // and lock fire on most inputs, so they have numbered variants picked at random.
      move: { id: "move", asset: { url: packUrl("move-1") }, volume: 0.22 },
      "move-2": { id: "move-2", asset: { url: packUrl("move-2") }, volume: 0.22 },
      "move-3": { id: "move-3", asset: { url: packUrl("move-3") }, volume: 0.22 },
      rotate: { id: "rotate", asset: { url: packUrl("rotate-1") }, volume: 0.28 },
      "rotate-2": { id: "rotate-2", asset: { url: packUrl("rotate-2") }, volume: 0.28 },
      "hard-drop": { id: "hard-drop", asset: { url: packUrl("hard-drop") }, volume: 0.55 },
      "line-clear": { id: "line-clear", asset: { url: packUrl("line-clear") }, volume: 0.65 },
      "game-over": { id: "game-over", asset: { url: packUrl("game-over") }, volume: 0.7 },
      "tile-lock": { id: "tile-lock", asset: { url: packUrl("tile-lock-1") }, volume: 0.4 },
      "tile-lock-2": { id: "tile-lock-2", asset: { url: packUrl("tile-lock-2") }, volume: 0.4 },
      "tile-lock-3": { id: "tile-lock-3", asset: { url: packUrl("tile-lock-3") }, volume: 0.4 },
      "quad-clear": { id: "quad-clear", asset: { url: packUrl("quad-clear") }, volume: 0.8 },
      "level-up": { id: "level-up", asset: { url: packUrl("level-up") }, volume: 0.65 },
      "reactor-hum": { id: "reactor-hum", bus: "ambience", asset: { url: packUrl("reactor-hum") }, volume: 0.16, loop: true },
      music: { id: "music", bus: "music", asset: { url: packUrl("music-bed") }, volume: 0.28, loop: true }
    }
  },
  juice: {
    "hard-drop": { hitStop: 0.03, shake: 0.18, rumble: { strong: 0.4, ms: 120 } },
    "line-clear": { flash: { color: ION, peak: 0.18, ms: 240 }, punch: { fovDeg: 1.2, ms: 220 }, rumble: { weak: 0.5, ms: 200 } },
    "quad-clear": { hitStop: 0.08, shake: 0.4, flash: { color: QUAD_GOLD, peak: 0.32, ms: 420 }, punch: { fovDeg: 2.4, ms: 320 } },
    "game-over": { shake: 0.12, flash: { color: OVERLOAD_RED, peak: 0.3, ms: 400 }, vignette: { amount: 0.6, ms: 900 } },
    stabilised: { flash: { color: QUAD_GOLD, peak: 0.25, ms: 600 } }
  },
  evidence: {
    schema: 1,
    sections: { blockfallReactor: () => latestSnapshot ?? { status: "unbound" } }
  }
});
const app = blockfallGame.app;
const maybeInput = blockfallGame.input;
if (!maybeInput) throw new Error("blockfall-reactor failed to create runtime-owned input.");
const input = maybeInput;
blockfallGame.start();
void blockfallGame.sound?.cue("reactor-hum");
void blockfallGame.sound?.cue("music");

// Framing follows the viewport aspect: the whole cabinet in landscape, the well lifted above the touch pad in portrait.
let framing: ReactorFraming = framingFor(viewportAspect());
function viewportAspect(): number {
  const el = document.querySelector<HTMLElement>("#app");
  const w = el?.clientWidth || window.innerWidth || 16;
  const h = el?.clientHeight || window.innerHeight || 9;
  return w / Math.max(1, h);
}
function applyFraming(): void {
  framing = framingFor(viewportAspect());
  app.camera?.use(camera.rigs.static({ position: framing.position, target: framing.target, orthographicSize: framing.orthographicSize }));
  const bays = bayLayout(framing.portrait);
  app.nodes.get("hold-bay")?.setPosition(...bays.hold.position).setScale(bays.hold.scale);
  app.nodes.get("next-bay")?.setPosition(...bays.next.position).setScale(bays.next.scale);
  // Aura3D 6.4.2 `lod.meshlets` — update active Cluster LOD DAG cut for the framed reactor camera pose
  REACTOR_CONTAINMENT_MESHLETS.selectCut({
    position: framing.position,
    fovYRad: Math.PI / 4,
    viewportHeightPx: Math.max(1, window.innerHeight || 720)
  });
}
let framingKey = "";
function maybeReframe(): void {
  const next = framingFor(viewportAspect());
  const key = `${next.portrait}|${next.orthographicSize.toFixed(2)}`;
  if (key === framingKey) return;
  framingKey = key;
  applyFraming();
}
// Feel is the createGame juice map above (hit-stop + gold flash on a four-line discharge, shake on hard drop and
// overload); no separate gameFeel instance.
app.feel?.preset("puzzle");

// ------------------------------------------------------------- run state --

const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let outcome: RunOutcome = null;
let objective = objectiveText(falling.snapshot());
let resets = 0;
let tickAccumulator = 0;
let settledSignature = "";
let previousBoard: Board = falling.snapshot().board;
let previousActive: ActivePiece | null = falling.snapshot().active;
let flashRows: { rows: readonly number[]; until: number; quad: boolean } = { rows: [], until: 0, quad: false };
let ventGlow = 0;
let coilAngle = 0;
let corePhase = 0;
let coreSpin = 0;
let coreOrbit = 0;
let dischargeCount = 0;
let lastDischargeLines = 0;
let quadCount = 0;
let previousLevel = 1;
let paused = false;
let simFrame = 0;
/** Bumps on every new active piece (spawn, hold swap, reset) so the glide snaps instead of sliding between pieces. */
let pieceSerial = 0;
const DIRECTION_AUDIO_EVENTS = new Set(["tile-lock", "line-clear", "quad-clear", "level-up", "reactor-hum"]);
const requestedAudioEvents = new Set<string>(["reactor-hum"]);
const playedAudioEvents = new Set<string>();
// Aura3D 6.4.2 `audio.graph` — procedural MetaSounds reactor hum & line-clear DSP synthesis graph
const reactorDspGraph = audio.graph({
  preset: "ambientDrone",
  frequency: 110,
  rt60: 2.8,
  gain: 0.55
});
const reactorDspScratch = new Float32Array(128);
let reactorDspEnergy = 0;
let lastReactorStatusSign = "CORE 00-24 L1";

function stepReactorDsp(heatRatio: number, boost = 0): void {
  reactorDspGraph.setParam("sub", "frequency", 55 + heatRatio * 95 + boost * 85);
  reactorDspGraph.setParam("flt", "frequency", 680 + heatRatio * 1350 + boost * 1100);
  reactorDspGraph.renderBlock(reactorDspScratch);
  let peak = 0;
  for (let i = 0; i < reactorDspScratch.length; i += 1) {
    const a = Math.abs(reactorDspScratch[i]!);
    if (a > peak) peak = a;
  }
  reactorDspEnergy = Math.min(1, peak);
}

function objectiveText(state: KitState): string {
  if (outcome === "stabilised") return `Core stabilised: ${state.lines} lines discharged. Press R to run again.`;
  if (outcome === "overload") return `Core overload at ${state.lines}/${STABILISE_LINES} lines. Press R to run again.`;
  return `Discharge ${Math.max(0, STABILISE_LINES - state.lines)} more lines to stabilise the core. Drop the I into the open column for a four-line discharge.`;
}

function setupOpeningBoard(): void {
  falling.reset(RUN_SEED);
  falling.setBoard(createOpeningBoard());
  falling.setActive({ kind: "I", x: 3, y: 0, rotation: 0 });
}

function resetBlockfallRun(): void {
  setupOpeningBoard();
  outcome = null;
  resets += 1;
  flashRows = { rows: [], until: 0, quad: false };
  ventGlow = 0;
  corePulse = 0;
  sparks.length = 0;
  rubble.clear();
  shockwave = { t: 1, y: 0, quad: false };
  lastShockwaveAt = Number.NEGATIVE_INFINITY;
  REACTOR_LINE_SHOCKWAVE.update(1.0);
  v64ShockwaveActive = false;
  h.v64Shockwave?.setUniform?.("u_shockParams", [0, 1, 0, REACTOR_LINE_SHOCKWAVE.shockwave.ringWidth]);
  REACTOR_FORCE_FIELD.effect.clearHits();
  dischargeCount = 0;
  lastDischargeLines = 0;
  quadCount = 0;
  previousLevel = 1;
  simFrame = 0;
  pieceSerial += 1;
  tickAccumulator = 0;
  previousBoard = falling.snapshot().board;
  previousActive = falling.snapshot().active;
  routeEvents.push({ type: "reset", label: "reset" });
  objective = objectiveText(falling.snapshot());
}

const params = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(params) || params.get("autorun") === "1";
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => outcome !== null,
  restartDelay: 3,
  onRestart: resetBlockfallRun
});

function applyKit(state: KitState): void {
  recordKitEvents(state);
  if (outcome === null) {
    const next = runOutcome(state);
    if (next !== null) {
      outcome = next;
      routeEvents.push({ type: next, label: next, severity: next === "stabilised" ? "success" : "warning" });
      if (next === "stabilised") blockfallGame.juice.fire("stabilised");
    }
  }
  objective = objectiveText(state);
}

/** Feeds one bot input every BOT_INTERVAL_FRAMES sim frames through the kit's normal actions. */
function botStep(): void {
  if (!autoplayEnabled || outcome !== null) return;
  const state = falling.snapshot();
  if (!state.active || simFrame % BOT_INTERVAL_FRAMES !== 0) return;
  const action = nextBotAction(state.board, state.active);
  if (action.type === "rotate") applyKit(falling.rotate(1));
  else if (action.type === "move") applyKit(falling.move(action.dx));
  else applyKit(falling.hardDrop());
}

/** One 30 Hz simulation step. */
function simStep(): void {
  if (outcome !== null) {
    autoplayHarness.enabled = autoplayEnabled;
    autoplayHarness.tick(1 / TICK_HZ);
    return;
  }
  simFrame += 1;
  botStep();
  if (outcome === null) applyKit(falling.tick(1));
}

function applyPlayerInput(): void {
  if (input.pressed("reset")) {
    resetBlockfallRun();
    return;
  }
  if (input.pressed("pause")) paused = !paused;
  if (paused || outcome !== null) return;
  if (input.pressed("left")) applyKit(falling.move(-1));
  if (input.pressed("right")) applyKit(falling.move(1));
  if (input.pressed("rotateRight")) applyKit(falling.rotate(1));
  if (input.pressed("rotateLeft")) applyKit(falling.rotate(-1));
  if (input.pressed("softDrop")) applyKit(falling.softDrop());
  if (input.pressed("hold")) applyKit(falling.hold());
  if (input.pressed("hardDrop")) applyKit(falling.hardDrop());
}

// --------------------------------------------------------------- scene --

// ------------------------------------------------------------ handles --

type InstancedHandle = AuraRuntimeNodeHandle & { setInstances?: (t: readonly AuraTransformSpec[], c?: readonly AuraColor[]) => void };
const h = {
  activeBody: Array.from({ length: 4 }, (_, i) => app.nodes.require(`active-body-${i}`)),
  activeCore: Array.from({ length: 4 }, (_, i) => app.nodes.require(`active-core-${i}`)),
  ghost: Array.from({ length: 4 }, (_, i) => app.nodes.require(`ghost-${i}`)),
  flash: Array.from({ length: 4 }, (_, i) => app.nodes.require(`flash-row-${i}`)),
  hold: Array.from({ length: 4 }, (_, i) => app.nodes.require(`hold-cell-${i}`)),
  next: Array.from({ length: NEXT_COUNT * 4 }, (_, i) => app.nodes.require(`next-cell-${i}`)),
  coils: [app.nodes.require("coil-left"), app.nodes.require("coil-right")],
  coilGlow: [app.nodes.require("coil-glow-left"), app.nodes.require("coil-glow-right")],
  housingBodies: [app.nodes.require("housing-body-left"), app.nodes.require("housing-body-right")],
  nixies: [app.nodes.require("nixie-left"), app.nodes.require("nixie-right")],
  gauges: [app.nodes.require("gauge-left"), app.nodes.require("gauge-right")],
  vents: [
    app.nodes.require("vent-left"),
    app.nodes.require("vent-right"),
    ...(["left", "right"] as const).flatMap((side) => Array.from({ length: VENT_SLATS }, (_, i) => app.nodes.require(`vent-${side}-${i}`)))
  ],
  beacons: [app.nodes.require("beacon-left"), app.nodes.require("beacon-right")],
  consoleDisplays: [app.nodes.require("console-display-left"), app.nodes.require("console-display-right")],
  coreVessel: app.nodes.require("core-vessel"),
  coreHeart: app.nodes.require("core-heart"),
  coreLight: app.nodes.require("core-light"),
  sparks: app.nodes.require("sparks") as InstancedHandle,
  shockwave: app.nodes.require("shockwave"),
  v64Shockwave: app.nodes.get("reactor-v64-shockwave"),
  containmentField: app.nodes.get("reactor-containment-field"),
  dissolveSweep: app.nodes.get(REACTOR_DISSOLVE_SWEEP_NODE),
  reactorStatus3d: app.nodes.get(REACTOR_STATUS_TEXT_NODE),
  scans: [app.nodes.require("scan-left"), app.nodes.require("scan-right")],
  streaks: Array.from({ length: STREAKS }, (_, i) => app.nodes.require(`streak-${i}`))
};

function rebuildSettled(state: KitState): void {
  const signature = state.checksum + String(resets);
  if (signature === settledSignature) return;
  const bodies = app.nodes.get("settled-bodies") as InstancedHandle | undefined;
  const cores = app.nodes.get("settled-cores") as InstancedHandle | undefined;
  if (!bodies?.setInstances || !cores?.setInstances) return;
  const { body, core, colors } = settledTransforms(state.board);
  bodies.setInstances(body, colors.map((c) => shade(c, SETTLED_SHADE)));
  cores.setInstances(core, colors);
  settledSignature = signature;
}

let activeKind: Piece | null = null;
let holdKind: Piece | null = null;
let nextKey = "";
let lastVentKey = "";
let lastBeaconKey = "";
let lastCoreKey = "";
let lastGaugeKey = "";
let scanPhase = 0;
let shaderClock = 0;
// The rules move the piece in whole cells at the 30 Hz tick; the drawn piece glides to each new cell over
// PIECE_GLIDE_S so it presents at the display rate. Reduced motion snaps (duration 0).
const pieceGlide = createPieceGlide(reducedMotion ? 0 : PIECE_GLIDE_S);
const bayMaterials = new Map<Piece, ReturnType<typeof activeBodyMaterial>>();
function bayMaterial(kind: Piece) {
  let m = bayMaterials.get(kind);
  if (!m) {
    m = activeBodyMaterial(kind);
    bayMaterials.set(kind, m);
  }
  return m;
}

// ------------------------------------------------------------ effects --

/** Discharge sparks: a fixed pool drawn as one instanced mesh; each spark flies, falls and shrinks over its life. */
interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; color: AuraColor }
const sparks: Spark[] = [];
let sparkSeed = 1;
let sparksDrawn = false;
const rand = () => {
  sparkSeed = (sparkSeed * 16807) % 2147483647;
  return sparkSeed / 2147483647;
};
function emitSparks(rows: readonly number[], quad: boolean): void {
  if (reducedMotion) return;
  const perRow = quad ? 20 : 12;
  for (const row of rows) {
    const [, py] = cellPosition(0, row);
    for (let i = 0; i < perRow; i += 1) {
      if (sparks.length >= SPARK_POOL) sparks.shift();
      const fromLeft = i % 2 === 0;
      const x = fromLeft ? boardOrigin.x + rand() * wellWidth * 0.5 : -boardOrigin.x - rand() * wellWidth * 0.5;
      const speed = (quad ? 4.1 : 2.9) * (0.55 + rand());
      const max = 0.65 + rand() * (quad ? 0.65 : 0.45);
      const rColor = rand();
      const color: AuraColor = quad
        ? (rColor < 0.45 ? QUAD_GOLD : rColor < 0.78 ? HEAT_ORANGE : WARM_WHITE)
        : (rColor < 0.42 ? ION : rColor < 0.78 ? HEAT_ORANGE : WARM_WHITE);
      sparks.push({
        x, y: py, z: 0.28 + rand() * 0.16,
        vx: (fromLeft ? -1 : 1) * speed * (0.45 + rand() * 0.9),
        vy: (0.2 + rand() * 0.85) * speed,
        vz: 0.75 + rand() * 2.4,
        life: max, max,
        size: 0.048 + rand() * 0.055,
        color
      });
    }
  }
}
/** Cleared cells break into bevelled pieces that fall onto the deck (rubble.ts). */
const coarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const rubble = new CellRubble({
  resolve: () => app.nodes?.get(RUBBLE_NODE) as unknown as DebrisHandle | undefined,
  tier: () => rubbleTier({ webgpu: app.backend === "webgpu", coarse: coarsePointer, low: app.quality?.tier === "low" }),
  reducedMotion: () => reducedMotion
});
app.onRenderTermination?.(({ state }) => {
  if (state === "disposed") rubble.dispose();
});
function emitDropSparks(cells: readonly { x: number; y: number }[], color: AuraColor): void {
  if (reducedMotion) return;
  for (const cell of cells) {
    const [px, py] = cellPosition(cell.x, cell.y);
    for (let i = 0; i < 3; i += 1) {
      if (sparks.length >= SPARK_POOL) sparks.shift();
      const max = 0.35 + rand() * 0.28;
      sparks.push({
        x: px + (rand() - 0.5) * cellSize * 0.6,
        y: py - cellSize * 0.35,
        z: 0.24,
        vx: (rand() - 0.5) * 2.6,
        vy: 0.9 + rand() * 2.2,
        vz: 0.5 + rand() * 1.4,
        life: max, max,
        size: 0.036 + rand() * 0.032,
        color: rand() < 0.55 ? color : HEAT_ORANGE
      });
    }
  }
}
function renderSparks(dt: number): void {
  const step = paused ? 0 : dt;
  const deckY = floorY + 0.045;
  for (let i = sparks.length - 1; i >= 0; i -= 1) {
    const sp = sparks[i]!;
    sp.life -= step;
    if (sp.life <= 0) {
      sparks.splice(i, 1);
      continue;
    }
    sp.vy -= 8.5 * step;
    sp.x += sp.vx * step;
    sp.y += sp.vy * step;
    sp.z += sp.vz * step;
    // Depth-bouncing core sparks rebound elastically off the reactor floor deck & drag along Z
    if (sp.y < deckY && sp.vy < 0) {
      sp.y = deckY;
      sp.vy = Math.abs(sp.vy) * 0.58;
      sp.vx *= 0.84;
      sp.vz *= 0.84;
    }
  }
  if (!h.sparks.setInstances || (sparks.length === 0 && !sparksDrawn)) return;
  const transforms: AuraTransformSpec[] = [];
  const colors: AuraColor[] = [];
  for (let i = 0; i < SPARK_POOL; i += 1) {
    const sp = sparks[i];
    if (!sp) {
      transforms.push({ position: [0, -50, 0], scale: 0 });
      colors.push(ION);
      continue;
    }
    const k = sp.life / sp.max;
    const s = sp.size * (0.35 + 0.65 * k);
    const stretch = Math.min(3.6, 1 + Math.hypot(sp.vx, sp.vy) * 0.28);
    transforms.push({ position: [sp.x, sp.y, sp.z], rotation: [0, 0, Math.atan2(sp.vy, sp.vx)], scale: [s * stretch, s, s] });
    colors.push(sp.color);
  }
  h.sparks.setInstances(transforms, colors);
  sparksDrawn = sparks.length > 0;
}

/** Cyan/amber plasma discharge shockwave ring and core pulse; both decay on real time. */
let shockwave = { t: 1, y: 0, quad: false };
let v64ShockwaveActive = false;
let corePulse = 0;
const SHOCKWAVE_S = 0.62;
let lastShockwaveAt = Number.NEGATIVE_INFINITY;
function renderShockwave(dt: number): void {
  const step = paused ? 0 : Math.max(0, Math.min(0.1, dt));
  // Aura3D 6.4.2 reactor containment field ripple sync & refractive shockwave ring update.
  if (h.containmentField) {
    REACTOR_FORCE_FIELD.update(step);
    const ffU = REACTOR_FORCE_FIELD.effect.getUniforms();
    h.containmentField.setUniform?.("u_ffParams1", [...(ffU.u_ffParams1!.value as readonly number[])]);
    for (let hi = 0; hi < 4; hi += 1) {
      const ho = ffU[`u_hitOrigin${hi}`];
      const hp = ffU[`u_hitParam${hi}`];
      if (ho) h.containmentField.setUniform?.(`u_hitOrigin${hi}`, [...(ho.value as readonly number[])]);
      if (hp) h.containmentField.setUniform?.(`u_hitParam${hi}`, [...(hp.value as readonly number[])]);
    }
  }
  if (v64ShockwaveActive && h.v64Shockwave) {
    const progress = REACTOR_LINE_SHOCKWAVE.update(step);
    const sw = REACTOR_LINE_SHOCKWAVE.shockwave;
    h.v64Shockwave.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
    h.v64Shockwave.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
    if (progress >= 1) v64ShockwaveActive = false;
  }
  if (shockwave.t >= 1) {
    h.shockwave.setVisible(false);
    return;
  }
  shockwave.t = Math.min(1, shockwave.t + (paused ? 0 : dt) / (shockwave.quad ? SHOCKWAVE_S * 1.25 : SHOCKWAVE_S));
  const ease = 1 - (1 - shockwave.t) ** 3;
  const maxSpan = shockwave.quad ? 8.8 : 5.4;
  const size = 0.8 + ease * maxSpan;
  h.shockwave.setVisible(true).setPosition(0, shockwave.y, 0.34).setScale([size, 1, size]);
  h.shockwave.setUniform?.("uClock", shaderClock);
  h.shockwave.setUniform?.("uProgress", shockwave.t);
  h.shockwave.setUniform?.("uQuad", shockwave.quad ? 1 : 0);
}

/** Hard-drop streaks: a fading column from where the piece started to where it landed. */
let streak = { until: 0, color: ION as AuraColor, cells: [] as { x: number; top: number; bottom: number }[] };
const STREAK_MS = 160;
let lastStreakKey = "";
function renderStreaks(now: number): void {
  const live = now < streak.until && !reducedMotion;
  const k = live ? (streak.until - now) / STREAK_MS : 0;
  const key = `${streak.color}|${Math.round(k * 6)}`;
  if (live && key !== lastStreakKey) {
    lastStreakKey = key;
    const m = streakMaterial(streak.color, k);
    h.streaks.forEach((node) => node.setMaterial(m));
  }
  h.streaks.forEach((node, i) => {
    const c = streak.cells[i];
    if (!live || !c || c.top - c.bottom < 0.01) {
      node.setVisible(false);
      return;
    }
    node.setVisible(true).setPosition(c.x, (c.top + c.bottom) / 2, -0.02).setScale([cellSize * 0.5 * (0.4 + 0.6 * k), c.top - c.bottom, 0.01]);
  });
}

function renderPreview(nodes: readonly AuraRuntimeNodeHandle[], bay: "hold" | "next", slot: number, kind: Piece | null, offset = 0): void {
  if (!kind) {
    for (let i = 0; i < 4; i += 1) nodes[offset + i]!.setVisible(false);
    return;
  }
  const cells = pieceCells({ kind, x: 0, y: 0, rotation: 0 });
  const minX = Math.min(...cells.map((c) => c.x)), maxX = Math.max(...cells.map((c) => c.x));
  const minY = Math.min(...cells.map((c) => c.y)), maxY = Math.max(...cells.map((c) => c.y));
  const size = baySlotCell(bay, slot);
  const [cx, cy] = baySlotCentre(bay, slot);
  cells.forEach((cell, i) => {
    const node = nodes[offset + i]!;
    node.setVisible(true)
      .setPosition(cx + (cell.x - (minX + maxX) / 2) * size * 1.06, cy - (cell.y - (minY + maxY) / 2) * size * 1.06, 0.1)
      .setScale(size);
  });
}

function renderBoard(state: KitState, dt: number): void {
  const now = performance.now();
  if (state.active && outcome === null) {
    const kind = state.active.kind;
    if (kind !== activeKind) {
      const body = activeBodyMaterial(kind);
      h.activeBody.forEach((node) => node.setMaterial(body));
      const ghost = material.neon({ color: pieceColors[kind], emissive: pieceColors[kind], emissiveIntensity: 0.3, opacity: 0.2 });
      h.ghost.forEach((node) => node.setMaterial(ghost));
      activeKind = kind;
    }
    const cells = pieceCells(state.active);
    const ghostCells = pieceCells(dropPosition(state.board, state.active));
    const drawn = pieceGlide.update(cells.map((cell) => cellPosition(cell.x, cell.y)), pieceSerial, paused ? 0 : dt);
    cells.forEach((cell, index) => {
      const [px, py] = drawn[index]!;
      const visible = cell.y >= HIDDEN_ROWS;
      h.activeBody[index]!.setVisible(visible).setPosition(px, py, 0.12);
      h.activeCore[index]!.setVisible(visible).setPosition(px, py, 0.12 + CORE_Z);
      const ghost = ghostCells[index]!;
      const [gx, gy] = cellPosition(ghost.x, ghost.y);
      h.ghost[index]!.setVisible(ghost.y >= HIDDEN_ROWS && ghost.y !== cell.y).setPosition(gx, gy, -0.06);
    });
  } else {
    [...h.activeBody, ...h.activeCore, ...h.ghost].forEach((node) => node.setVisible(false));
  }

  const step = paused ? 0 : dt;
  shaderClock += reducedMotion ? 0 : step;
  const flashing = now < flashRows.until;
  const flashT = flashing ? (flashRows.until - now) / (FLASH_MS * (flashRows.quad ? 1.6 : 1)) : 0;
  const burnProgress = flashing ? Math.max(0, Math.min(1, 1 - flashT)) : 1;
  h.flash.forEach((node, index) => {
    const row = flashRows.rows[index];
    if (!flashing || row === undefined) {
      node.setVisible(false);
      return;
    }
    const [, py] = cellPosition(0, row);
    const widen = reducedMotion ? 1 : 1 + burnProgress * (flashRows.quad ? 0.52 : 0.24);
    node.setVisible(true).setPosition(0, py, 0.22).setScale([wellWidth * widen, cellSize * (1.02 + burnProgress * 0.25), 0.05]);
    node.setUniform?.("uClock", shaderClock);
    node.setUniform?.("uProgress", burnProgress);
    node.setUniform?.("uQuad", flashRows.quad ? 1 : 0);
  });
  // Aura3D 6.4.2 `material.dissolve` — vertical edge-burn dissolve sweep synced to active line-clear flash
  if (h.dissolveSweep) {
    if (flashing && flashRows.rows.length > 0) {
      const ys = flashRows.rows.map((r) => cellPosition(0, r)[1]);
      const avgY = ys.reduce((a, b) => a + b, 0) / ys.length;
      const bandH = Math.max(cellSize * 1.4, cellSize * (flashRows.rows.length + 0.8));
      h.dissolveSweep.setVisible(true).setPosition(0, avgY, 0.26).setScale([wellWidth * 1.06, 1, bandH]);
      h.dissolveSweep.setUniform?.("u_disParams0", [burnProgress, 1, 0.14, flashRows.quad ? 6.4 : 4.8]);
    } else {
      h.dissolveSweep.setVisible(false);
    }
  }
  renderSparks(dt);
  // Until the game is ready the empty pool stays drawn (at no visible size), so its shader compiles behind the loading screen.
  if (qaReady || rubble.debris.live > 0) rubble.step(paused ? 0 : dt);
  renderShockwave(dt);
  renderStreaks(now);

  // Hold and next previews: each piece in its own hue inside the bays.
  if (state.hold !== holdKind) {
    holdKind = state.hold;
    if (holdKind) h.hold.forEach((node) => node.setMaterial(bayMaterial(holdKind!)));
  }
  renderPreview(h.hold, "hold", 0, state.hold);
  const queue = state.queue.slice(0, NEXT_COUNT);
  const key = queue.join("");
  if (key !== nextKey) {
    nextKey = key;
    for (let slot = 0; slot < NEXT_COUNT; slot += 1) {
      const kind = queue[slot] ?? null;
      if (kind) for (let i = 0; i < 4; i += 1) h.next[slot * 4 + i]!.setMaterial(bayMaterial(kind));
      renderPreview(h.next, "next", slot, kind, slot * 4);
    }
  }

  // Sim-driven cabinet motion. Vents flare on discharge and decay; the core pulses; coils spin faster with core
  // heat; gauges rise with the stack; pylon beacons pulse orange then red.
  const heat = coreHeat(state.board);
  ventGlow = Math.max(0, ventGlow - step * 1.6);
  corePulse = Math.max(0, corePulse - step * 1.8);
  const ambient = coreAmbient(corePhase, coreSpin, heat, step, reducedMotion, coreOrbit);
  corePhase = ambient.phase;
  coreSpin = ambient.spin;
  coreOrbit = ambient.orbit;
  h.coreVessel.setRotation(coreSpin * 0.6, coreSpin, 0);
  h.coreLight.setLight?.({ intensity: ambient.light * (1 + corePulse * 1.6), position: ambient.lightPosition });
  const heartScale = 0.34 * (1 + corePulse * (reducedMotion ? 0.1 : 0.45) + ambient.shimmer * 0.06 + reactorDspEnergy * 0.04);
  h.coreHeart.setScale(heartScale);
  // Aura3D 6.4.2 `text.gpu` — reshape live 3D reactor readout when lines, level, or outcome updates
  const nextReactorSign =
    outcome === "stabilised"
      ? "CORE STABLE"
      : outcome === "overload"
        ? "OVERLOAD"
        : `CORE ${String(state.lines).padStart(2, "0")}-${STABILISE_LINES} L${state.level}`;
  if (nextReactorSign !== lastReactorStatusSign) {
    lastReactorStatusSign = nextReactorSign;
    const reshaped = REACTOR_STATUS_GPU_TEXT.reshape(nextReactorSign);
    h.reactorStatus3d?.setText?.(reshaped.content);
  }
  if (simFrame % 12 === 0 && !paused) {
    stepReactorDsp(heat, ventGlow);
    REACTOR_CONTAINMENT_MESHLETS.selectCut({
      position: framing.position,
      fovYRad: Math.PI / 4,
      viewportHeightPx: Math.max(1, window.innerHeight || 720)
    });
  }
  const quadFlash = flashRows.quad && flashing;
  const overload = heat >= OVERLOAD_HEAT || outcome === "overload";
  const coreColor = quadFlash ? QUAD_GOLD : overload ? OVERLOAD_RED : heat > 0.45 ? HEAT_ORANGE : ION;
  const coreKey = `${coreColor}|${Math.round((corePulse + ambient.shimmer * 0.3) * 20)}`;
  if (coreKey !== lastCoreKey) {
    lastCoreKey = coreKey;
    h.coreHeart.setMaterial(material.neon({ color: coreColor, emissive: coreColor, emissiveIntensity: 1.3 + corePulse * 2.2 + ambient.shimmer * 0.4 }));
  }
  const ventKey = `${Math.round(ventGlow * 20)}|${quadFlash}|${Math.round(ambient.shimmer * 40)}`;
  if (ventKey !== lastVentKey) {
    lastVentKey = ventKey;
    const m = ventMaterial(ventGlow, quadFlash, ambient.shimmer);
    h.vents.forEach((node) => node.setMaterial(m));
  }
  const gaugeKey = `${Math.round(heat * 40)}|${overload}`;
  if (gaugeKey !== lastGaugeKey) {
    lastGaugeKey = gaugeKey;
    const fill = Math.max(0.06, Math.min(1, heat / OVERLOAD_HEAT)) * GAUGE_MAX;
    const color = overload ? OVERLOAD_RED : heat > 0.45 ? HEAT_ORANGE : ION;
    const gm = material.neon({ color, emissive: color, emissiveIntensity: 1.1 });
    h.gauges.forEach((node, i) => node.setMaterial(gm).setScale([0.11, fill, 0.11]).setPosition(...gaugeFillPosition(i === 0 ? -1 : 1, fill)));
  }
  scanPhase = (scanPhase + step * (reducedMotion ? 0.05 : 0.32 + heat * 0.4)) % 1;
  h.scans.forEach((node, i) => node.setPosition(i === 0 ? -HOUSING_X : HOUSING_X, scanLineY((scanPhase + i * 0.5) % 1), HOUSING_FRONT + 0.08));
  if (!paused) coilAngle += dt * (reducedMotion ? 0.3 : 0.6 + heat * 5 + ventGlow * 6);
  h.coils[0]!.setRotation(0, coilAngle, 0);
  h.coils[1]!.setRotation(0, -coilAngle, 0);
  const pulse = reducedMotion ? 1 : 0.5 + 0.5 * Math.sin(now / (overload ? 120 : 420));
  const beaconKey = `${overload}|${Math.round(pulse * 8)}|${Math.round(ventGlow * 6)}`;
  if (beaconKey !== lastBeaconKey) {
    lastBeaconKey = beaconKey;
    const color = overload ? OVERLOAD_RED : HEAT_ORANGE;
    const m = material.neon({ color, emissive: color, emissiveIntensity: 0.4 + pulse * (overload ? 2.6 : 0.9) });
    h.beacons.forEach((node) => node.setMaterial(m));
    const sm = material.neon({ color: overload ? "#3a0c14" : "#0b2236", emissive: overload ? OVERLOAD_RED : "#3fb6ff", emissiveIntensity: 0.55 + pulse * 0.3 + ventGlow * 0.8 });
    h.consoleDisplays.forEach((node) => node.setMaterial(sm));
  }
  // 6.4.2 shader uniforms: heat-tempered metallic housings & warm Nixie-tube filaments react live to heat & discharges
  for (const body of h.housingBodies) {
    body.setUniform?.("uHeat", heat);
    body.setUniform?.("uVentGlow", ventGlow);
  }
  for (const tube of [...h.nixies, ...h.coilGlow]) {
    tube.setUniform?.("uClock", shaderClock);
    tube.setUniform?.("uHeat", heat);
    tube.setUniform?.("uVentGlow", ventGlow);
  }
}

// --------------------------------------------------------------- events --

function cueDirectionEvent(event: "tile-lock" | "quad-clear" | "level-up"): void {
  requestedAudioEvents.add(event);
  void blockfallGame.sound?.cue(variantOf(event));
}

function recordKitEvents(state: KitState): void {
  for (const event of state.events) {
    if (event.type === "spawn" || event.type === "hold" || event.type === "reset") pieceSerial += 1;
    routeEvents.push({
      type: event.type,
      label: event.piece ? `${event.type}:${event.piece}` : event.type,
      severity: event.type === "line-clear" ? "success" : event.type === "game-over" ? "warning" : "info",
      frame: event.frame
    });
    if (event.type === "line-clear") {
      const cleared = clearedRows(previousBoard, previousActive).filter((row) => row >= HIDDEN_ROWS);
      const quad = event.lines === 4;
      flashRows = { rows: cleared, until: performance.now() + FLASH_MS * (quad ? 1.6 : 1), quad };
      ventGlow = quad ? 1 : 0.35 + 0.15 * (event.lines ?? 1);
      dischargeCount += 1;
      lastDischargeLines = event.lines ?? cleared.length;
      requestedAudioEvents.add("line-clear");
      emitSparks(cleared, quad);
      if (previousActive) rubble.shatter(placePiece(previousBoard, dropPosition(previousBoard, previousActive)), cleared);
      stepReactorDsp(coreHeat(state.board), quad ? 1.4 : 0.8);
      corePulse = quad ? 1 : 0.35 + 0.12 * (event.lines ?? 1);
      if (!reducedMotion) {
        const ys = cleared.map((row) => cellPosition(0, row)[1]);
        const clearY = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : boardCenterY;
        // Back-to-back clears share one ring: restarting it every clear stacked bright fronts over the stack faster than
        // three times a second. The row burn, sparks and vents still answer every clear.
        const now = performance.now();
        if (now - lastShockwaveAt >= SHOCKWAVE_GAP_MS) {
          shockwave = { t: 0, y: clearY, quad };
          lastShockwaveAt = now;
          REACTOR_LINE_SHOCKWAVE.trigger([0, clearY, 0.36]);
          v64ShockwaveActive = true;
        }
        REACTOR_FORCE_FIELD.hit([0, clearY, -0.44], quad ? 2.2 : 1.25);
        if (h.v64Shockwave && lastShockwaveAt === now) {
          const sw = REACTOR_LINE_SHOCKWAVE.shockwave;
          h.v64Shockwave.setPosition(0, clearY, 0.36);
          h.v64Shockwave.setUniform?.("u_shockTint", quad ? [1.0, 0.8, 0.22] : [0.22, 0.78, 1.0]);
          h.v64Shockwave.setUniform?.("u_shockOrigin", [0, clearY, 0.36]);
          h.v64Shockwave.setUniform?.("u_shockParams", [Math.max(0.12, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
        }
      }
      if (quad) {
        quadCount += 1;
        cueDirectionEvent("quad-clear");
        blockfallGame.juice.fire("quad-clear");
      }
    }
    if (event.type === "hard-drop" && previousActive) {
      const landed = pieceCells(dropPosition(previousBoard, previousActive));
      const start = pieceCells(previousActive);
      streak = {
        until: performance.now() + STREAK_MS,
        color: pieceColors[previousActive.kind],
        // A short tail (at most 4 cells) above each landed cell, so the streak reads as motion, not as a column.
        cells: start.map((c, i) => {
          const bottom = cellPosition(landed[i]!.x, landed[i]!.y)[1];
          const top = Math.min(cellPosition(c.x, Math.max(HIDDEN_ROWS, c.y))[1], bottom + cellSize * 4);
          return { x: cellPosition(c.x, c.y)[0], top, bottom };
        })
      };
      emitDropSparks(landed, pieceColors[previousActive.kind]);
    }
    if (event.type === "move" || event.type === "rotate") void blockfallGame.sound?.cue(variantOf(event.type));
    if (event.type === "hard-drop" || event.type === "line-clear" || event.type === "game-over") {
      blockfallGame.juice.fire(event.type);
      void blockfallGame.sound?.cue(event.type);
    }
    if (event.type === "lock") cueDirectionEvent("tile-lock");
  }
  if (state.level > previousLevel) cueDirectionEvent("level-up");
  previousLevel = state.level;
  previousBoard = state.board;
  previousActive = state.active;
}

/** Rows cleared by the lock: the previous board plus the piece at its landing row. */
function clearedRows(before: Board, piece: ActivePiece | null): number[] {
  if (!piece) return [];
  return fullRows(placePiece(before, dropPosition(before, piece)));
}

// ----------------------------------------------------------------- HUD --

// The kit HUD owns every visible value. The route adds only (1) a visually
// hidden aria-live mirror of the same state for screen readers and (2) a
// controls card, shown on fine pointers while paused, centred clear of the
// kit's corner and bottom widgets.
const VISUALLY_HIDDEN = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";
const CONTROLS_LEGEND = "A/D move · W/Q rotate · S soft drop · Space hard drop · C hold · P pause · R reset";
const finePointer = typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;
const hudMirror = createHudMirror();
const controlsCard = createControlsCard();

function createHudMirror(): HTMLElement {
  const root = document.createElement("div");
  root.id = "blockfall-reactor-hud";
  root.setAttribute("aria-live", "polite");
  root.setAttribute("role", "status");
  root.style.cssText = VISUALLY_HIDDEN;
  document.body.append(root);
  return root;
}

function createControlsCard(): HTMLElement {
  const card = document.createElement("div");
  card.id = "blockfall-reactor-controls";
  card.setAttribute("aria-hidden", "true");
  card.style.cssText = [
    "position:absolute",
    "left:50%",
    "top:50%",
    "transform:translate(-50%,-50%)",
    "z-index:45",
    "display:none",
    "max-width:min(520px, 80vw)",
    "text-align:center",
    "font:500 13px/1.45 var(--font-ui)",
    "color:#f5fbff",
    "background:rgba(6,8,16,0.86)",
    "border:1px solid rgba(54,200,255,0.4)",
    "border-radius:8px",
    "padding:12px 16px",
    "pointer-events:none"
  ].join(";");
  const title = document.createElement("strong");
  title.textContent = "PAUSED";
  const legend = document.createElement("div");
  legend.textContent = CONTROLS_LEGEND;
  card.append(title, legend);
  document.body.append(card);
  return card;
}

let lastMirror = "";
let lastCard = "";
function renderHud(state: KitState): void {
  const heat = Math.round(coreHeat(state.board) * 100);
  // Heat state is spelled out (not colour only): NOMINAL / HOT / OVERLOAD.
  const heatLabel = outcome === "overload" ? "OVERLOAD" : heat >= OVERLOAD_HEAT * 100 ? "HOT" : "NOMINAL";
  blockfallGame.hud.set("score", state.score);
  blockfallGame.hud.set("level", `${state.level}`);
  blockfallGame.hud.set("lines", `${state.lines}/${STABILISE_LINES}`);
  blockfallGame.hud.set("heat", `${heat}% ${heatLabel}${paused ? " · PAUSED" : ""}`);
  blockfallGame.hud.set("objective", objective);
  const mirror = `Blockfall Reactor. Score ${state.score}. Lines ${state.lines} of ${STABILISE_LINES}. Level ${state.level}. Core heat ${heat}% ${heatLabel}${paused ? ". Paused" : ""}. ${objective}`;
  if (mirror !== lastMirror) {
    lastMirror = mirror;
    hudMirror.textContent = mirror;
  }
  const card = finePointer && paused ? "block" : "none";
  if (card !== lastCard) {
    lastCard = card;
    controlsCard.style.display = card;
  }
}

// ------------------------------------------------------------ evidence --

function audioEvidence(): BlockfallReactorEvidence["audio"] {
  const sound = blockfallGame.sound?.evidence;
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

function framingEvidence(): BlockfallReactorEvidence["framing"] {
  const cam = app.camera?.evidence?.();
  const vp = cam?.viewProjection;
  if (!cam || !vp || vp.length !== 16) return { rig: cam?.rig ?? "unavailable", subjectScreenHeightFraction: null };
  let ndcMin = Infinity;
  let ndcMax = -Infinity;
  for (const x of [boardOrigin.x - railSize, -boardOrigin.x + railSize]) {
    for (const y of [boardOrigin.y - railSize, boardTop + railSize]) {
      for (const z of [-0.19, 0.1]) {
        const clipY = vp[1]! * x + vp[5]! * y + vp[9]! * z + vp[13]!;
        const clipW = vp[3]! * x + vp[7]! * y + vp[11]! * z + vp[15]!;
        if (!Number.isFinite(clipY) || !Number.isFinite(clipW) || clipW === 0) return { rig: cam.rig, subjectScreenHeightFraction: null };
        ndcMin = Math.min(ndcMin, clipY / clipW);
        ndcMax = Math.max(ndcMax, clipY / clipW);
      }
    }
  }
  return { rig: cam.rig, subjectScreenHeightFraction: (ndcMax - ndcMin) / 2 };
}

function filledCellCount(board: Board): number {
  let count = 0;
  for (let y = HIDDEN_ROWS; y < BOARD_HEIGHT; y += 1) for (let x = 0; x < BOARD_WIDTH; x += 1) if (board[y]?.[x]) count += 1;
  return count;
}

/*
 * app.diagnostics() assembles and sanitizes the full renderer report (about 5 ms on the gate Mac). This route only needs
 * its draw count, and onFrame runs once per fixed substep: reading it twice per substep cost ~10 ms a substep, enough to
 * push the fixed-step loop into extra catch-up substeps (45 -> 25 fps on the 6.0.0 gate). Read it at most every 250 ms.
 */
let cachedDrawCalls = 0;
let drawCallsReadAt = Number.NEGATIVE_INFINITY;
function currentDrawCalls(): number {
  const now = performance.now();
  if (cachedDrawCalls === 0 || now - drawCallsReadAt >= 250) {
    cachedDrawCalls = app.diagnostics().drawCalls;
    drawCallsReadAt = now;
  }
  return cachedDrawCalls;
}

function publishEvidence(state: KitState): void {
  const diagnostics = { drawCalls: currentDrawCalls() };
  let cachedEvidence: unknown;
  const snapshot: BlockfallReactorEvidence = {
    framed: diagnostics.drawCalls > 0 && filledCellCount(state.board) > 0,
    frame: state.frame,
    score: state.score,
    lines: state.lines,
    level: state.level,
    checksum: state.checksum,
    active: state.active,
    hold: state.hold,
    gameOver: outcome !== null,
    outcome,
    resets,
    objective,
    heat: coreHeat(state.board),
    discharge: { count: dischargeCount, lastLines: lastDischargeLines, quads: quadCount, ventGlow },
    ambient: { corePhase, coreSpin, coreOrbit },
    events: routeEvents.events().map((event: { readonly label: string }) => event.label),
    look: { id: LOOK_ID, category: "studio" },
    board: {
      width: BOARD_WIDTH,
      height: BOARD_HEIGHT,
      visibleRows: VISIBLE_ROWS,
      filledCells: filledCellCount(state.board),
      rendering: "instanced-procedural",
      cell: { parts: ["bevel-body", "emissive-core"], metres: cellSize },
      next: state.queue.slice(0, NEXT_COUNT),
      drawCalls: diagnostics.drawCalls
    },
    cabinet: { assets: [], procedural: REACTOR_PARTS },
    flash: { modelBased: true, activeRows: performance.now() < flashRows.until ? flashRows.rows : [], liveSparks: sparks.length, corePulse },
    get framing() {
      return framingEvidence();
    },
    audio: audioEvidence(),
    get evidence() {
      cachedEvidence ??= app.evidence({
        input,
        events: routeEvents,
        hud: hudBindings,
        appState: { score: state.score, objective },
        assets: { typedAssets: Object.keys(assets).length, missingAssets: [] },
        source: { expectsGame: true }
      });
      return cachedEvidence;
    }
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
}

// ---------------------------------------------------------------- loop --

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

let qaReady = false;
let presentedFrames = 0;
installQaHooks("blockfall-reactor", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    // QA frames are 60 Hz; the sim ticks at 30 Hz.
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      tickAccumulator += 1 / 60;
      while (tickAccumulator >= 1 / TICK_HZ - 1e-9) {
        simStep();
        tickAccumulator -= 1 / TICK_HZ;
      }
    }
    const state = falling.snapshot();
    rebuildSettled(state);
    renderBoard(state, count / 60);
    renderHud(state);
    publishEvidence(state);
    return latestSnapshot;
  },
  reset: () => {
    resetBlockfallRun();
    const state = falling.snapshot();
    rebuildSettled(state);
    renderBoard(state, 0);
    renderHud(state);
    publishEvidence(state);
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

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling before the draw reads a
// cleared buffer and walks the self-heal ladder down on a healthy frame.
app.onRender?.(() => {
  presentedFrames += 1;
  safetyNet.sample(presentedFrames);
});

app.onFrame(({ dt }) => {
  maybeReframe();
  // createGame's runtime already updates this input before frame callbacks; a second update here cleared the pressed/released edges, so Space (plunger, strike, hard drop) and pause/reset never fired.
  applyPlayerInput();
  if (!paused && currentDrawCalls() > 0) {
    tickAccumulator += Math.min(dt, 0.1);
    while (tickAccumulator >= 1 / TICK_HZ) {
      simStep();
      tickAccumulator -= 1 / TICK_HZ;
    }
  }
  const state = falling.snapshot();
  rebuildSettled(state);
  renderBoard(state, dt);
  renderHud(state);
  publishEvidence(state);
});

renderBoard(falling.snapshot(), 0);
renderHud(falling.snapshot());
publishEvidence(falling.snapshot());
maybeReframe();
void blockfallGame.ready().then(() => {
  maybeReframe();
  qaReady = true;
  rebuildSettled(falling.snapshot());
  publishEvidence(falling.snapshot());
});
