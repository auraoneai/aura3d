import { describe, expect, it, vi } from "vitest";
import { CellRubble, RUBBLE_LIMIT, piecesPerCell, rubbleFloor, rubbleTier, type RubbleTier } from "../../src/rubble";
import { cellPosition, floorY } from "../../src/scene";
import { BOARD_HEIGHT, BOARD_WIDTH, createOpeningBoard, dropPosition, fullRows, placePiece } from "../../src/sim";

const setup = (tier: RubbleTier = "full") => {
  const node = { setInstanceMatrices: vi.fn(), setVisible: vi.fn() };
  return { node, rubble: new CellRubble({ resolve: () => node, tier: () => tier, reducedMotion: () => false }) };
};
const run = (rubble: CellRubble, seconds: number) => { for (let i = 0; i < seconds * 60; i += 1) rubble.step(1 / 60); };
/** The opening move: the I piece stands in the open column and clears four rows. */
const before = createOpeningBoard();
const quad = placePiece(before, dropPosition(before, { kind: "I", x: BOARD_WIDTH - 3, y: 0, rotation: 1 }));

describe("blockfall reactor cell rubble", () => {
  it("breaks every cell of the cleared rows within the tier's limit", () => {
    expect(rubbleTier({ webgpu: true, coarse: false, low: false })).toBe("full");
    expect(rubbleTier({ webgpu: false, coarse: false, low: false })).toBe("mobile");
    expect(rubbleTier({ webgpu: true, coarse: false, low: true })).toBe("low");
    const rows = fullRows(quad);
    expect(rows).toHaveLength(4);
    for (const tier of ["full", "mobile", "low"] as const) {
      const { rubble } = setup(tier);
      const thrown = rubble.shatter(quad, rows);
      expect(thrown).toBe(piecesPerCell(40, RUBBLE_LIMIT[tier]) * 40);
      expect(rubble.debris.live).toBe(thrown);
      expect(thrown).toBeLessThanOrEqual(RUBBLE_LIMIT[tier]);
      for (let i = 0; i < 6; i += 1) rubble.shatter(quad, rows);
      expect(rubble.debris.live).toBeLessThanOrEqual(RUBBLE_LIMIT[tier]);
    }
  });

  it("falls out of the well, lies on the deck or the plinth, then costs nothing", () => {
    const { node, rubble } = setup();
    const row = BOARD_HEIGHT - 1;
    expect(rubble.shatter(quad, [row])).toBe(50);
    run(rubble, 3);
    expect(rubble.debris.live).toBe(50);
    expect(rubble.debris.flying).toBe(0);
    const matrices = node.setInstanceMatrices.mock.lastCall![0] as Float32Array;
    for (let i = 0; i < 50; i += 1) {
      const [x, y, z] = [matrices[i * 16 + 12]!, matrices[i * 16 + 13]!, matrices[i * 16 + 14]!];
      expect(z).toBeGreaterThan(0.2);
      expect(y).toBeGreaterThan(rubbleFloor(x, z));
      expect(y).toBeLessThan(cellPosition(0, row)[1]);
    }
    run(rubble, 6);
    expect(rubble.debris.live).toBe(0);
    expect(node.setVisible).toHaveBeenLastCalledWith(false);
    const idle = node.setInstanceMatrices.mock.calls.length;
    run(rubble, 1);
    expect(node.setInstanceMatrices).toHaveBeenCalledTimes(idle);
    expect(rubbleFloor(0, 1)).toBe(floorY);
  });

  it("empties on a restart and stays empty after disposal", () => {
    const { rubble } = setup();
    rubble.shatter(quad, [BOARD_HEIGHT - 1]);
    rubble.clear();
    expect(rubble.debris.live).toBe(0);
    rubble.dispose();
    expect(rubble.shatter(quad, [BOARD_HEIGHT - 1])).toBe(0);
  });
});
