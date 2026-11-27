// Blockfall Reactor: stack charged cells in the reactor well and discharge
// full rows through the cabinet vents. Stabilise the core (24 lines) before
// the stack reaches the spawn rows (overload).
//
// Rules live in ./sim.ts (pure, unit-tested); the falling-blocks kit owns the
// grid, bag and scoring. This module mounts the reactor cabinet assembly
// (typed idol assets), draws the board with procedural two-part cells, and
// animates every moving part from the simulation: vents flare on discharge,
// coils spin with core heat, warning pylons pulse at overload.
import "../../showcase-port-shared/hud-tokens.css";
import {
  game,
  installQaHooks,
  material,
  camera,
  type AuraColor,
  type AuraRuntimeNodeHandle,
  type AuraTransformSpec
} from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag, sfxUrl } from "@aura3d/engine/game";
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
  CABINET_ASSETS,
  CELL_BODY,
  FLASH_MS,
  HEAT_ORANGE,
  ION,
  LOOK_ID,
  ORTHOGRAPHIC_SIZE,
  OVERLOAD_RED,
  QUAD_GOLD,
  boardCenterY,
  boardOrigin,
  boardTop,
  buildScene,
  cellPosition,
  pieceColors,
  railSize,
  settledTransforms,
  shade,
  subjectWidth,
  cellSize,
  coreAmbient,
  ventMaterial
} from "./scene";
import { PIECE_GLIDE_S, createPieceGlide } from "./present";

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
    readonly drawCalls: number;
  };
  readonly cabinet: { readonly assets: readonly string[] };
  readonly flash: { readonly modelBased: boolean; readonly activeRows: readonly number[] };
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

const blockfallGame = createGame({
  id: "blockfall-reactor",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildScene(falling.snapshot().board),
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
  touch: {
    preset: "dpad-2btn",
    bindings: { left: "left", right: "right", dash: "softDrop", jump: "rotateRight", attack: "hardDrop" }
  },
  sound: {
    cues: {
      move: { id: "move", asset: { url: sfxUrl("ui.toggle.00") }, volume: 0.3 },
      rotate: { id: "rotate", asset: { url: sfxUrl("ui.toggle.01") }, volume: 0.35 },
      "hard-drop": { id: "hard-drop", asset: { url: sfxUrl("impact.wood.medium.00") }, volume: 0.6 },
      "line-clear": { id: "line-clear", asset: { url: sfxUrl("pickup.coin.00") }, volume: 0.8 },
      "game-over": { id: "game-over", asset: { url: sfxUrl("stinger.lose.00") }, volume: 0.8 },
      "tile-lock": { id: "tile-lock", asset: { url: sfxUrl("impact.wood.light.00") }, volume: 0.5 },
      "quad-clear": { id: "quad-clear", asset: { url: sfxUrl("stinger.win.00") }, volume: 0.85 },
      "level-up": { id: "level-up", asset: { url: sfxUrl("stinger.level-start.00") }, volume: 0.7 },
      "reactor-hum": { id: "reactor-hum", asset: { url: sfxUrl("ambience.interior-hum") }, volume: 0.25, loop: true }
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

app.camera?.use(
  camera.rigs.static({
    position: [2.6, boardCenterY + 1.55, 9.2],
    target: [0, boardCenterY - 0.1, 0],
    orthographicSize: ORTHOGRAPHIC_SIZE
  })
);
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

const h = {
  activeBody: Array.from({ length: 4 }, (_, i) => app.nodes.require(`active-body-${i}`)),
  activeCore: Array.from({ length: 4 }, (_, i) => app.nodes.require(`active-core-${i}`)),
  ghost: Array.from({ length: 4 }, (_, i) => app.nodes.require(`ghost-${i}`)),
  flash: Array.from({ length: 4 }, (_, i) => app.nodes.require(`flash-row-${i}`)),
  hold: Array.from({ length: 4 }, (_, i) => app.nodes.require(`hold-cell-${i}`)),
  coils: [app.nodes.require("coil-left"), app.nodes.require("coil-right")],
  vents: [app.nodes.require("vent-left"), app.nodes.require("vent-right")],
  beacons: [app.nodes.require("beacon-left"), app.nodes.require("beacon-right")],
  coreVessel: app.nodes.require("core-vessel"),
  coreLight: app.nodes.require("core-light")
};
type InstancedHandle = AuraRuntimeNodeHandle & { setInstances?: (t: readonly AuraTransformSpec[], c?: readonly AuraColor[]) => void };

function rebuildSettled(state: KitState): void {
  const signature = state.checksum + String(resets);
  if (signature === settledSignature) return;
  const bodies = app.nodes.get("settled-bodies") as InstancedHandle | undefined;
  const cores = app.nodes.get("settled-cores") as InstancedHandle | undefined;
  if (!bodies?.setInstances || !cores?.setInstances) return;
  const { body, core, colors } = settledTransforms(state.board);
  bodies.setInstances(body, colors.map(shade));
  cores.setInstances(core, colors);
  settledSignature = signature;
}

let activeKind: Piece | null = null;
let holdKind: Piece | null = null;
let lastVentKey = "";
let lastBeaconKey = "";
// The rules move the piece in whole cells at the 30 Hz tick; the drawn piece glides to each new cell over
// PIECE_GLIDE_S so it presents at the display rate. Reduced motion snaps (duration 0).
const pieceGlide = createPieceGlide(reducedMotion ? 0 : PIECE_GLIDE_S);

function renderBoard(state: KitState, dt: number): void {
  if (state.active && outcome === null) {
    const kind = state.active.kind;
    if (kind !== activeKind) {
      const body = material.pbr({ color: shade(pieceColors[kind]), roughness: 0.25, metalness: 0.4 });
      h.activeBody.forEach((node) => node.setMaterial(body));
      activeKind = kind;
    }
    const cells = pieceCells(state.active);
    const ghostCells = pieceCells(dropPosition(state.board, state.active));
    const drawn = pieceGlide.update(cells.map((cell) => cellPosition(cell.x, cell.y)), pieceSerial, paused ? 0 : dt);
    cells.forEach((cell, index) => {
      const [px, py] = drawn[index]!;
      const visible = cell.y >= HIDDEN_ROWS;
      h.activeBody[index]!.setVisible(visible).setPosition(px, py, 0.12);
      h.activeCore[index]!.setVisible(visible).setPosition(px, py, 0.12 + CELL_BODY * 0.42);
      const ghost = ghostCells[index]!;
      const [gx, gy] = cellPosition(ghost.x, ghost.y);
      h.ghost[index]!.setVisible(ghost.y >= HIDDEN_ROWS && ghost.y !== cell.y).setPosition(gx, gy, -0.08);
    });
  } else {
    [...h.activeBody, ...h.activeCore, ...h.ghost].forEach((node) => node.setVisible(false));
  }

  const now = performance.now();
  const flashing = now < flashRows.until;
  const flashT = flashing ? (flashRows.until - now) / FLASH_MS : 0;
  h.flash.forEach((node, index) => {
    const row = flashRows.rows[index];
    if (!flashing || row === undefined) {
      node.setVisible(false);
      return;
    }
    const [, py] = cellPosition(0, row);
    const widen = reducedMotion ? 1 : 1 + (1 - flashT) * 0.25;
    node.setVisible(true).setPosition(0, py, 0.18).setScale([(subjectWidth + 0.5) * widen, cellSize * 0.82 * Math.max(0.2, flashT), 0.08]);
  });

  // Hold preview: the held piece's own shape in the hold bay.
  if (state.hold) {
    if (state.hold !== holdKind) {
      holdKind = state.hold;
      const m = material.neon({ color: pieceColors[holdKind], emissive: pieceColors[holdKind], emissiveIntensity: 0.9 });
      h.hold.forEach((node) => node.setMaterial(m));
    }
    pieceCells({ kind: state.hold, x: 0, y: 0, rotation: 0 }).forEach((cell, index) => {
      h.hold[index]!.setVisible(true).setPosition(boardOrigin.x - 0.95 + (cell.x - 1.5) * 0.12, boardTop - 0.45 - (cell.y - 0.5) * 0.12, 0.36);
    });
  } else {
    h.hold.forEach((node) => node.setVisible(false));
  }

  // Sim-driven cabinet motion. Vents flare on discharge and decay; coils
  // spin faster with core heat; pylon beacons pulse orange then red.
  const heat = coreHeat(state.board);
  ventGlow = Math.max(0, ventGlow - dt * 1.6);
  // Core vessel turns, its practical light sweeps and breathes with core heat; the vents shimmer on the same phase.
  const ambient = coreAmbient(corePhase, coreSpin, heat, paused ? 0 : dt, reducedMotion, coreOrbit);
  corePhase = ambient.phase;
  coreSpin = ambient.spin;
  coreOrbit = ambient.orbit;
  h.coreVessel.setRotation(0, coreSpin, 0);
  h.coreLight.setLight?.({ intensity: ambient.light, position: ambient.lightPosition });
  const ventKey = `${Math.round(ventGlow * 20)}|${flashRows.quad && flashing}|${Math.round(ambient.shimmer * 40)}`;
  if (ventKey !== lastVentKey) {
    lastVentKey = ventKey;
    const m = ventMaterial(ventGlow, flashRows.quad && flashing, ambient.shimmer);
    h.vents.forEach((node) => node.setMaterial(m));
  }
  if (!paused) coilAngle += dt * (reducedMotion ? 0.3 : 0.6 + heat * 5 + ventGlow * 6);
  h.coils[0]!.setRotation(0, coilAngle, 0);
  h.coils[1]!.setRotation(0, -coilAngle, 0);
  const overload = heat >= OVERLOAD_HEAT || outcome === "overload";
  const pulse = reducedMotion ? 1 : 0.5 + 0.5 * Math.sin(now / (overload ? 120 : 420));
  const beaconKey = `${overload}|${Math.round(pulse * 8)}`;
  if (beaconKey !== lastBeaconKey) {
    lastBeaconKey = beaconKey;
    const color = overload ? OVERLOAD_RED : HEAT_ORANGE;
    const m = material.neon({ color, emissive: color, emissiveIntensity: 0.4 + pulse * (overload ? 2.6 : 0.9) });
    h.beacons.forEach((node) => node.setMaterial(m));
  }
}

// --------------------------------------------------------------- events --

function cueDirectionEvent(event: "tile-lock" | "quad-clear" | "level-up"): void {
  requestedAudioEvents.add(event);
  void blockfallGame.sound?.cue(event);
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
      if (quad) {
        quadCount += 1;
        cueDirectionEvent("quad-clear");
        blockfallGame.juice.fire("quad-clear");
      }
    }
    if (event.type === "move" || event.type === "rotate") void blockfallGame.sound?.cue(event.type);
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

function publishEvidence(state: KitState): void {
  const diagnostics = app.diagnostics();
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
      drawCalls: diagnostics.drawCalls
    },
    cabinet: { assets: CABINET_ASSETS },
    flash: { modelBased: true, activeRows: performance.now() < flashRows.until ? flashRows.rows : [] },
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
  input.update(dt);
  applyPlayerInput();
  if (!paused && app.diagnostics().drawCalls > 0) {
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
void blockfallGame.ready().then(() => {
  qaReady = true;
  rebuildSettled(falling.snapshot());
  publishEvidence(falling.snapshot());
});
