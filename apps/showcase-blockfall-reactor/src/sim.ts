// Blockfall Reactor simulation rules: pure, deterministic, DOM-free.
//
// The falling-blocks kit (game.fallingBlocks) owns the grid, the 7-bag, the
// kicks and the scoring. This module adds what the reactor needs on top of the
// kit and keeps it testable without a renderer:
// - the kit's own piece shape table (the drawn piece must match the cells the
//   kit locks; the previous route-local table differed for L rotation 2 and
//   Z rotation 0, so those pieces were drawn in one shape and locked in another);
// - the run outcome: stabilise the core by discharging STABILISE_LINES lines,
//   or overload when the stack reaches the spawn rows (kit game-over);
// - core heat from stack height, which drives the vents, coils and HUD;
// - a deterministic placement bot for ?autoplay=1 that feeds the normal
//   move/rotate/hardDrop actions.

export type Piece = "I" | "J" | "L" | "O" | "S" | "T" | "Z";
export type Cell = Piece | null;
export type Board = readonly (readonly Cell[])[];
export type Rotation = 0 | 1 | 2 | 3;
export interface ActivePiece {
  readonly kind: Piece;
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
}

export const BOARD_WIDTH = 10;
export const BOARD_HEIGHT = 22;
export const HIDDEN_ROWS = 2;
export const VISIBLE_ROWS = BOARD_HEIGHT - HIDDEN_ROWS;
/** Lines the player must discharge to stabilise the core (win). */
export const STABILISE_LINES = 24;
/** Seed every run starts from, so a reset replays the same bag. */
export const RUN_SEED = 7;

/** Same table as GameGenreKits FALLING_BLOCK_SHAPES (verified by the parity test). */
export const PIECE_SHAPES: Record<Piece, readonly (readonly { readonly x: number; readonly y: number }[])[]> = {
  I: [
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }],
    [{ x: 2, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 3 }],
    [{ x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }]
  ],
  J: [
    [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }]
  ],
  L: [
    [{ x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 0, y: 2 }],
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }]
  ],
  O: [
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }]
  ],
  S: [
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }],
    [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
    [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }]
  ],
  T: [
    [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
    [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }]
  ],
  Z: [
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
    [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 2 }]
  ]
};

export function pieceCells(piece: ActivePiece): { x: number; y: number }[] {
  const shape = PIECE_SHAPES[piece.kind][piece.rotation & 3] ?? PIECE_SHAPES[piece.kind][0]!;
  return shape.map((cell) => ({ x: piece.x + cell.x, y: piece.y + cell.y }));
}

export function canPlace(board: Board, piece: ActivePiece): boolean {
  for (const cell of pieceCells(piece)) {
    if (cell.x < 0 || cell.x >= BOARD_WIDTH || cell.y < 0 || cell.y >= BOARD_HEIGHT) return false;
    if (board[cell.y]?.[cell.x]) return false;
  }
  return true;
}

/** Row the piece lands on when hard-dropped from its current position. */
export function dropPosition(board: Board, piece: ActivePiece): ActivePiece {
  let landed = piece;
  while (canPlace(board, { ...landed, y: landed.y + 1 })) landed = { ...landed, y: landed.y + 1 };
  return landed;
}

export function fullRows(board: Board): number[] {
  const rows: number[] = [];
  for (let y = 0; y < BOARD_HEIGHT; y += 1) {
    if (board[y]?.every((cell) => cell !== null)) rows.push(y);
  }
  return rows;
}

/**
 * The opening board: four charged rows with one open column on the right, so
 * the first I piece dropped into it is a four-line discharge (the signature
 * frame), plus two loose cells so the well never reads as a solved puzzle.
 */
export function createOpeningBoard(): Cell[][] {
  const board = Array.from({ length: BOARD_HEIGHT }, () => Array.from({ length: BOARD_WIDTH }, () => null as Cell));
  const fill: Piece[] = ["O", "S", "Z", "T", "J", "L", "O", "S", "Z"];
  for (let row = 0; row < 4; row += 1) {
    const y = BOARD_HEIGHT - 1 - row;
    for (let x = 0; x < BOARD_WIDTH - 1; x += 1) board[y]![x] = fill[(x + row) % fill.length]!;
  }
  board[BOARD_HEIGHT - 5]![0] = "J";
  board[BOARD_HEIGHT - 5]![1] = "J";
  return board;
}

/** Stack height in visible rows (0 = empty well, VISIBLE_ROWS = overflowing). */
export function stackHeight(board: Board): number {
  for (let y = 0; y < BOARD_HEIGHT; y += 1) {
    if (board[y]?.some((cell) => cell !== null)) return BOARD_HEIGHT - y;
  }
  return 0;
}

/** Core heat 0..1 from stack height; above OVERLOAD_HEAT the cabinet reads red. */
export function coreHeat(board: Board): number {
  return Math.max(0, Math.min(1, stackHeight(board) / VISIBLE_ROWS));
}
export const OVERLOAD_HEAT = 0.7;

export type RunOutcome = "stabilised" | "overload" | null;

export function runOutcome(state: { readonly lines: number; readonly gameOver: boolean }): RunOutcome {
  if (state.lines >= STABILISE_LINES) return "stabilised";
  if (state.gameOver) return "overload";
  return null;
}

// ------------------------------------------------------------------ bot --

interface Placement {
  readonly rotation: Rotation;
  readonly x: number;
  readonly score: number;
}

/** Board with the piece written in, before any full rows are removed. */
export function placePiece(board: Board, piece: ActivePiece): Cell[][] {
  const next = board.map((row) => [...row]);
  for (const cell of pieceCells(piece)) if (next[cell.y]) next[cell.y]![cell.x] = piece.kind;
  return next;
}

function placeOnBoard(board: Board, piece: ActivePiece): { board: Cell[][]; cleared: number } {
  const next = placePiece(board, piece);
  const kept = next.filter((row) => row.some((cell) => cell === null));
  const cleared = BOARD_HEIGHT - kept.length;
  while (kept.length < BOARD_HEIGHT) kept.unshift(Array.from({ length: BOARD_WIDTH }, () => null as Cell));
  return { board: kept, cleared };
}

function boardFeatures(board: Board): { aggregate: number; holes: number; bumpiness: number; maxHeight: number } {
  const heights: number[] = [];
  let holes = 0;
  for (let x = 0; x < BOARD_WIDTH; x += 1) {
    let height = 0;
    let seenBlock = false;
    for (let y = 0; y < BOARD_HEIGHT; y += 1) {
      if (board[y]?.[x]) {
        if (!seenBlock) height = BOARD_HEIGHT - y;
        seenBlock = true;
      } else if (seenBlock) {
        holes += 1;
      }
    }
    heights.push(height);
  }
  let bumpiness = 0;
  for (let x = 1; x < BOARD_WIDTH; x += 1) bumpiness += Math.abs(heights[x]! - heights[x - 1]!);
  return { aggregate: heights.reduce((a, b) => a + b, 0), holes, bumpiness, maxHeight: Math.max(...heights) };
}

/**
 * Best landing (rotation, x) for the active piece under a standard
 * height/holes/bumpiness heuristic. Quads are weighted far above singles so
 * the bot banks the open column for a discharge when it can.
 */
export function chooseBotPlacement(board: Board, piece: ActivePiece): Placement | null {
  let best: Placement | null = null;
  for (let rotation = 0 as Rotation; rotation < 4; rotation = (rotation + 1) as Rotation) {
    for (let x = -3; x < BOARD_WIDTH; x += 1) {
      const start = { kind: piece.kind, x, y: 0, rotation };
      if (!canPlace(board, start)) continue;
      const landed = dropPosition(board, start);
      const { board: after, cleared } = placeOnBoard(board, landed);
      const f = boardFeatures(after);
      const clearScore = cleared === 4 ? 8 : cleared * 0.76;
      const score = clearScore - 0.51 * f.aggregate - 0.36 * f.holes - 0.18 * f.bumpiness - (f.maxHeight > 14 ? 2 : 0);
      if (!best || score > best.score + 1e-9) best = { rotation, x, score };
    }
    if (piece.kind === "O") break;
  }
  return best;
}

export type BotAction = { readonly type: "rotate" } | { readonly type: "move"; readonly dx: -1 | 1 } | { readonly type: "hardDrop" };

/**
 * One input for this bot tick: rotate toward the target rotation, then slide
 * toward the target column, then hard drop. Re-planned every tick from the
 * live piece, so kicks that shift x never strand it.
 */
export function nextBotAction(board: Board, piece: ActivePiece): BotAction {
  const plan = chooseBotPlacement(board, piece);
  if (!plan) return { type: "hardDrop" };
  if ((piece.rotation & 3) !== plan.rotation && piece.kind !== "O") return { type: "rotate" };
  if (piece.x < plan.x && canPlace(board, { ...piece, x: piece.x + 1 })) return { type: "move", dx: 1 };
  if (piece.x > plan.x && canPlace(board, { ...piece, x: piece.x - 1 })) return { type: "move", dx: -1 };
  return { type: "hardDrop" };
}
