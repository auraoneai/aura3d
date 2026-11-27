// Blockfall Reactor simulation: grid rules, kit parity, objective, fail/win,
// reset determinism and the autoplay bot, all against the real
// game.fallingBlocks kit the route mounts.
import { describe, expect, it } from "vitest";
import { game } from "@aura3d/engine";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  HIDDEN_ROWS,
  PIECE_SHAPES,
  RUN_SEED,
  STABILISE_LINES,
  coreHeat,
  createOpeningBoard,
  dropPosition,
  fullRows,
  nextBotAction,
  pieceCells,
  placePiece,
  runOutcome,
  type Piece
} from "../../src/sim";

const kitOptions = { width: BOARD_WIDTH, height: BOARD_HEIGHT, hiddenRows: HIDDEN_ROWS, seed: RUN_SEED, gravityFrames: 30, lockDelayFrames: 12 };
const PIECES: Piece[] = ["I", "J", "L", "O", "S", "T", "Z"];
const BOT_INTERVAL = 4;

function emptyBoard() {
  return Array.from({ length: BOARD_HEIGHT }, () => Array.from({ length: BOARD_WIDTH }, () => null as Piece | null));
}

/** Plays the route's autoplay loop headlessly: one bot input every BOT_INTERVAL ticks, then a kit tick. */
function autoplay(seed: number, maxTicks = 20_000) {
  const kit = game.fallingBlocks({ ...kitOptions, seed });
  kit.reset(seed);
  kit.setBoard(createOpeningBoard());
  kit.setActive({ kind: "I", x: 3, y: 0, rotation: 0 });
  let state = kit.snapshot();
  let ticks = 0;
  let quads = 0;
  while (runOutcome(state) === null && ticks < maxTicks) {
    ticks += 1;
    if (state.active && ticks % BOT_INTERVAL === 0) {
      const action = nextBotAction(state.board, state.active);
      state = action.type === "rotate" ? kit.rotate(1) : action.type === "move" ? kit.move(action.dx) : kit.hardDrop();
      quads += state.events.filter((event) => event.type === "line-clear" && event.lines === 4).length;
    }
    if (runOutcome(state) === null) state = kit.tick(1);
  }
  return { state, ticks, quads, outcome: runOutcome(state) };
}

describe("blockfall reactor grid rules", () => {
  it("draws exactly the cells the kit locks for every piece and rotation", () => {
    // Lock each piece/rotation on an empty kit board and compare the locked
    // cells with the route's drawn cells (this caught L rot 2 and Z rot 0).
    for (const kind of PIECES) {
      for (let rotation = 0; rotation < 4; rotation += 1) {
        const kit = game.fallingBlocks(kitOptions);
        kit.setBoard(emptyBoard());
        const piece = { kind, x: 3, y: 5, rotation: rotation as 0 | 1 | 2 | 3 };
        kit.setActive(piece);
        const landed = dropPosition(emptyBoard(), piece);
        const after = kit.hardDrop();
        const locked: string[] = [];
        after.board.forEach((row, y) => row.forEach((cell, x) => { if (cell) locked.push(`${x},${y}`); }));
        const drawn = pieceCells(landed).map((cell) => `${cell.x},${cell.y}`);
        expect(locked.sort(), `${kind} rotation ${rotation}`).toEqual(drawn.sort());
      }
    }
  });

  it("every shape has four cells inside a 4x4 box", () => {
    for (const kind of PIECES) for (const shape of PIECE_SHAPES[kind]) {
      expect(shape).toHaveLength(4);
      for (const cell of shape) expect(cell.x >= 0 && cell.x < 4 && cell.y >= 0 && cell.y < 4).toBe(true);
    }
  });

  it("the opening board is a primed four-line discharge for the first I", () => {
    const board = createOpeningBoard();
    expect(fullRows(board)).toEqual([]);
    const dropped = dropPosition(board, { kind: "I", x: 7, y: 0, rotation: 1 });
    expect(fullRows(placePiece(board, dropped))).toEqual([18, 19, 20, 21]);
    const kit = game.fallingBlocks(kitOptions);
    kit.setBoard(board);
    kit.setActive({ kind: "I", x: 7, y: 0, rotation: 1 });
    const after = kit.hardDrop();
    expect(after.events.find((event) => event.type === "line-clear")?.lines).toBe(4);
    expect(after.lines).toBe(4);
  });

  it("core heat follows stack height", () => {
    expect(coreHeat(emptyBoard())).toBe(0);
    const board = emptyBoard();
    board[BOARD_HEIGHT - 10]![0] = "O";
    expect(coreHeat(board)).toBeCloseTo(10 / 20);
  });
});

describe("blockfall reactor outcome", () => {
  it("stabilises at the line objective and overloads on kit game-over", () => {
    expect(runOutcome({ lines: STABILISE_LINES - 1, gameOver: false })).toBeNull();
    expect(runOutcome({ lines: STABILISE_LINES, gameOver: false })).toBe("stabilised");
    expect(runOutcome({ lines: 3, gameOver: true })).toBe("overload");
  });

  it("an unattended well overloads: resting pieces lock and the stack tops out", () => {
    const kit = game.fallingBlocks(kitOptions);
    kit.setBoard(createOpeningBoard());
    let state = kit.snapshot();
    let ticks = 0;
    while (!state.gameOver && ticks < 30_000) { state = kit.tick(1); ticks += 1; }
    expect(runOutcome(state)).toBe("overload");
    // 30 frames per row and a 12-frame lock delay: well under 10 minutes at 30 Hz.
    expect(ticks).toBeLessThan(30 * 600);
  });

  it("reset replays the same run bit for bit", () => {
    const a = autoplay(RUN_SEED);
    const b = autoplay(RUN_SEED);
    expect(a.state.checksum).toBe(b.state.checksum);
    expect(a.ticks).toBe(b.ticks);
  });
});

describe("blockfall reactor autoplay bot", () => {
  it.each([RUN_SEED, 11, 99, 2026])("stabilises the core on seed %i within the 10800-frame QA budget", (seed) => {
    const run = autoplay(seed);
    expect(run.outcome).toBe("stabilised");
    expect(run.state.lines).toBeGreaterThanOrEqual(STABILISE_LINES);
    // QA steps 60 Hz frames, the sim ticks at 30 Hz: 10800 QA frames = 5400 ticks.
    expect(run.ticks).toBeLessThan(5400);
    // The opening discharge is taken: at least one four-line clear per run.
    expect(run.quads).toBeGreaterThanOrEqual(1);
  });
});
