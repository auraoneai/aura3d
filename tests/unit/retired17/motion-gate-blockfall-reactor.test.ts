// PRD §8.1.4: the active piece the route draws (present.ts glide over the real
// falling-blocks kit steered by the route's autoplay bot at the 30 Hz tick)
// passes the motion gate at 60, 120 and 144 Hz. Mirrors main.ts: simStep()
// runs botStep() every BOT_INTERVAL_FRAMES ticks then falling.tick(1);
// renderBoard() feeds cellPosition() targets and the frame dt to the glide,
// with pieceSerial bumped on spawn/hold/reset events.
//
// Window: the opening I-piece slide (bot moves at ticks 8, 12, 16, 20; each
// glides over PIECE_GLIDE_S = 4 ticks, so the drawn piece slides without a
// break from 0.3 s to 0.78 s). Outside a slide the piece is held still by the
// rules (4 ticks after every spawn before the bot's first input) and a hard
// drop snaps the next piece in; over the whole first 8 s that reads 22% still
// frames and CV 3.1 at 60 Hz as well as at 144 Hz (rule holds, not stutter).
import { describe, expect, it } from "vitest";
import { game } from "@aura3d/engine";
import { BOARD_HEIGHT, BOARD_WIDTH, HIDDEN_ROWS, RUN_SEED, createOpeningBoard, nextBotAction, pieceCells } from "../../../apps/showcase-blockfall-reactor/src/sim";
import { cellPosition } from "../../../apps/showcase-blockfall-reactor/src/scene";
import { PIECE_GLIDE_S, createPieceGlide } from "../../../apps/showcase-blockfall-reactor/src/present";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

const TICK_HZ = 30;
const BOT_INTERVAL_FRAMES = 4;

function run(displayHz: number): GateRun {
  const falling = game.fallingBlocks({ width: BOARD_WIDTH, height: BOARD_HEIGHT, hiddenRows: HIDDEN_ROWS, seed: RUN_SEED, gravityFrames: 30, lockDelayFrames: 12 });
  falling.reset(RUN_SEED);
  falling.setBoard(createOpeningBoard());
  falling.setActive({ kind: "I", x: 3, y: 0, rotation: 0 });
  const glide = createPieceGlide(PIECE_GLIDE_S);
  let serial = 0;
  let simFrame = 0;
  const apply = (state: ReturnType<typeof falling.snapshot>) => {
    for (const event of state.events) if (event.type === "spawn" || event.type === "hold" || event.type === "reset") serial += 1;
  };
  const result = runGateWithTravel({
    displayHz,
    seconds: 23 / TICK_HZ,
    warmupSeconds: 9 / TICK_HZ,
    stepSeconds: 1 / TICK_HZ,
    step: () => {
      simFrame += 1;
      const state = falling.snapshot();
      if (state.active && simFrame % BOT_INTERVAL_FRAMES === 0) {
        const action = nextBotAction(state.board, state.active);
        if (action.type === "rotate") apply(falling.rotate(1));
        else if (action.type === "move") apply(falling.move(action.dx));
        else apply(falling.hardDrop());
      }
      apply(falling.tick(1));
    },
    drawn: () => {
      const active = falling.snapshot().active;
      if (!active) return [];
      const drawn = glide.update(pieceCells(active).map((c) => cellPosition(c.x, c.y)), serial, 1 / displayHz);
      return drawn.flat();
    }
  });
  return result;
}

describe("blockfall-reactor motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`active piece glide passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`blockfall-reactor ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`blockfall-reactor wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
