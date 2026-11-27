import { describe, expect, it } from "vitest";
import { PIECE_GLIDE_S, createPieceGlide, type Point } from "../../src/present";

const piece = (dx: number, dy = 0): Point[] => [[dx, dy], [dx + 1, dy], [dx + 2, dy], [dx + 3, dy]];
const frame = 1 / 60;

describe("active piece glide (presentation only; rules stay on whole cells at 30 Hz)", () => {
  it("first draw and a new piece snap to the logical cells", () => {
    const glide = createPieceGlide();
    expect(glide.update(piece(0), 1, frame)).toEqual(piece(0));
    glide.update(piece(1), 1, frame);
    expect(glide.update(piece(5, 3), 2, frame)).toEqual(piece(5, 3));
    expect(glide.moving).toBe(false);
  });

  it("a one-cell move presents on every 60 Hz frame and lands exactly on the logical cell", () => {
    const glide = createPieceGlide();
    glide.update(piece(0), 1, frame);
    const xs: number[] = [];
    for (let i = 0; i < Math.ceil(PIECE_GLIDE_S / frame) + 2; i += 1) xs.push(glide.update(piece(1), 1, frame)[0]![0]);
    const frames = Math.round(PIECE_GLIDE_S / frame);
    for (let i = 1; i < frames; i += 1) expect(xs[i]!).toBeGreaterThan(xs[i - 1]!);
    expect(xs[0]!).toBeGreaterThan(0);
    expect(xs[0]!).toBeLessThan(1);
    expect(xs.at(-1)).toBe(1);
    expect(glide.moving).toBe(false);
  });

  it("retargeting mid-glide continues from the drawn position, never jumping back", () => {
    const glide = createPieceGlide();
    glide.update(piece(0), 1, frame);
    const mid = glide.update(piece(1), 1, frame * 3)[0]![0];
    const next = glide.update(piece(2), 1, frame)[0]![0];
    expect(next).toBeGreaterThan(mid);
    expect(next).toBeLessThan(2);
  });

  it("zero dt (paused) holds the drawn piece still; duration 0 (reduced motion) snaps", () => {
    const glide = createPieceGlide();
    glide.update(piece(0), 1, frame);
    const held = glide.update(piece(1), 1, 0)[0]![0];
    expect(glide.update(piece(1), 1, 0)[0]![0]).toBe(held);
    const snap = createPieceGlide(0);
    snap.update(piece(0), 1, frame);
    expect(snap.update(piece(1), 1, frame)).toEqual(piece(1));
  });
});
