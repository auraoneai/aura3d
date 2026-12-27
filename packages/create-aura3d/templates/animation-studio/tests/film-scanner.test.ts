import { describe, expect, it } from "vitest";
import { analyzeFlashSequence, WcagFlashTracker } from "../scripts/qc-broadcast";
import { FilmScanner } from "../src/qc/film-scanner";

const WIDTH = 160;
const HEIGHT = 90;
const FPS = 30;

/** Dark frame; when `lit`, a white patch of `w` x `h` pixels. */
function frame(lit: boolean, w: number, h: number): Uint8Array {
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3).fill(20);
  if (lit) for (let y = 30; y < 30 + h; y++) rgb.fill(240, (y * WIDTH + 50) * 3, (y * WIDTH + 50 + w) * 3);
  return rgb;
}

/** Two seconds with five flashes in each. */
const strobe = (w: number, h: number): Uint8Array[] => Array.from({ length: FPS * 2 }, (_, i) => frame(i % 6 >= 3, w, h));

describe("one-frame pops", () => {
  /** Diagonal gradient bars moving three pixels per frame. */
  const moving = (i: number): Uint8Array =>
    Uint8Array.from({ length: WIDTH * HEIGHT * 3 }, (_, at) => {
      const pixel = Math.floor(at / 3);
      return 110 + 70 * Math.sin(((pixel % WIDTH) - i * 3) / 11 + Math.floor(pixel / WIDTH) / 7);
    });
  const popsOf = (frames: readonly Uint8Array[]): number[] => {
    const scanner = new FilmScanner(WIDTH, HEIGHT, FPS);
    for (const rgb of frames) scanner.push(rgb);
    return scanner.finish("moving").pops.map((pop) => pop.frame);
  };

  it("finds a corrupt region over 5% of a moving picture and leaves the motion alone", () => {
    const frames = Array.from({ length: 12 }, (_, i) => moving(i));
    expect(popsOf(frames)).toEqual([]);
    for (let y = 30; y < 50; y++) frames[6]!.fill(0, (y * WIDTH + 50) * 3, (y * WIDTH + 86) * 3);
    expect(popsOf(frames)).toEqual([6]);
  });
});

describe("broadcast gate 6 (flashSafetyWcag)", () => {
  it("fails a local flash over 5% of the frame that the whole-frame tracker passes", () => {
    const frames = strobe(36, 20);
    const tracker = new WcagFlashTracker(WIDTH, HEIGHT, FPS);
    const scanner = new FilmScanner(WIDTH, HEIGHT, FPS);
    for (const rgb of frames) {
      tracker.pushRgb24Frame(rgb);
      scanner.push(rgb);
    }
    expect(tracker.finish().passed).toBe(true);
    expect(scanner.finish("patch").passed).toBe(false);

    const gate = analyzeFlashSequence(frames, { width: WIDTH, height: HEIGHT, fps: FPS });
    expect(gate.passed).toBe(false);
    expect(gate.maxGeneralFlashesPerSec).toBeGreaterThan(3);
    expect(gate.spans?.[0]).toMatchObject({ kind: "general", scope: "local-window", violation: true });
  });

  it("keeps passing a small patch and lists it as a warning span", () => {
    const gate = analyzeFlashSequence(strobe(12, 8), { width: WIDTH, height: HEIGHT, fps: FPS });
    expect(gate.passed).toBe(true);
    expect(gate.maxGeneralFlashesPerSec).toBe(0);
    expect(gate.spans?.every((span) => span.scope === "small-patch" && !span.violation)).toBe(true);
  });

  it("adds no spans to a clean film", () => {
    const gate = analyzeFlashSequence(Array.from({ length: 30 }, () => frame(false, 0, 0)), { width: WIDTH, height: HEIGHT, fps: FPS });
    expect(gate.passed).toBe(true);
    expect(gate).not.toHaveProperty("spans");
  });
});
