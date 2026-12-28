import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../packages/aura3d-cli/src/commands/registry.js";
import { parseRenderTakeArgs, runRenderTakeCommand } from "../../../packages/aura3d-cli/src/commands/renderTake.js";
import { cliCommandFor } from "../../../packages/aura3d-cli/src/contracts/commands.js";
import { filmQaCommand, parseFilmQaArgs } from "../../../packages/aura3d-cli/src/film-qa/command.js";
import { FilmScanner, type FilmQaOptions, type FilmQaReport } from "../../../packages/aura3d-cli/src/film-qa/scanner.js";
import { encodeRgbPng } from "../../../packages/aura3d-mcp/src/pngMetrics.js";

const WIDTH = 160;
const HEIGHT = 90;
const FPS = 30;

type Rgb = readonly [number, number, number];
interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly color: Rgb }

const gray = (v: number): Rgb => [v, v, v];

function frame(background: Rgb, rect?: Rect, width = WIDTH, height = HEIGHT): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
      rgb.set(inside ? rect.color : background, (y * width + x) * 3);
    }
  }
  return rgb;
}

function scan(frames: readonly Uint8Array[], options: FilmQaOptions = {}, fps = FPS): FilmQaReport {
  const scanner = new FilmScanner(WIDTH, HEIGHT, fps, options);
  for (const rgb of frames) scanner.push(rgb);
  return scanner.finish("synthetic");
}

/** Two seconds at 30 fps with `perSecond` two-frame flashes in each second. */
function flashing(perSecond: number, off: Uint8Array, on: Uint8Array): Uint8Array[] {
  const period = Math.floor(FPS / perSecond);
  return Array.from({ length: FPS * 2 }, (_, i) => {
    const phase = i % FPS;
    return Math.floor(phase / period) < perSecond && phase % period >= 2 && phase % period < 4 ? on : off;
  });
}

/** A bar moving two pixels per frame, so nothing is frozen. */
const moving = (i: number): Uint8Array => frame(gray(90), { x: (i * 2) % (WIDTH - 20), y: 20, w: 20, h: 40, color: gray(120) });

describe("FilmScanner flash detection", () => {
  it("passes three full-frame flashes per second and fails four", () => {
    const three = scan(flashing(3, frame(gray(20)), frame(gray(230))));
    expect(three.flash.peakGeneral).toBe(3);
    expect(three.flash.spans).toEqual([]);
    expect(three.passed).toBe(true);

    const four = scan(flashing(4, frame(gray(20)), frame(gray(230))));
    expect(four.passed).toBe(false);
    expect(four.flash.peakGeneral).toBe(4);
    expect(four.flash.spans[0]).toMatchObject({
      kind: "general", scope: "full-frame", peakFlashesPerSecond: 4, peakAreaFraction: 1, violation: true,
      box: { x: 0, y: 0, w: WIDTH, h: HEIGHT }
    });
    expect(scan(flashing(4, frame(gray(20)), frame(gray(230))), { maxFlashesPerSecond: 4 }).passed).toBe(true);
  });

  it("ignores changes that stay below the luminance limits", () => {
    // Relative luminance 0.21 to 0.29, and 0.83 to 1.0 where the darker state is above 0.80.
    expect(scan(flashing(6, frame(gray(127)), frame(gray(147)))).flash.peakGeneral).toBe(0);
    expect(scan(flashing(6, frame(gray(235)), frame(gray(255)))).flash.peakGeneral).toBe(0);
  });

  it("only warns about a flashing patch below a quarter of the local window", () => {
    const patch: Rect = { x: 40, y: 30, w: 15, h: 9, color: gray(255) };
    const report = scan(flashing(5, frame(gray(20)), frame(gray(20), patch)));
    expect(report.flash.spans.map((span) => [span.scope, span.violation])).toEqual([["small-patch", false]]);
    expect(report.warnings[0]).toContain("Small patch");
    expect(report.passed).toBe(true);
  });

  it("reports the local window in source pixels when frames were scaled down", () => {
    const patch: Rect = { x: 40, y: 30, w: 40, h: 30, color: gray(255) };
    const scanner = new FilmScanner(WIDTH, HEIGHT, FPS, {}, { width: 1920, height: 1080 });
    for (const rgb of flashing(5, frame(gray(20)), frame(gray(20), patch))) scanner.push(rgb);
    const report = scanner.finish("scaled");
    expect([report.width, report.height]).toEqual([1920, 1080]);
    const span = report.flash.spans[0]!;
    expect(span).toMatchObject({ scope: "local-window", violation: true });
    // One grid cell is 30 x 22.5 source pixels; the patch is 480x360 at 480,360.
    expect(Math.abs(span.box.x - 480)).toBeLessThanOrEqual(30);
    expect(Math.abs(span.box.y - 360)).toBeLessThanOrEqual(23);
    expect(Math.abs(span.box.w - 480)).toBeLessThanOrEqual(60);
    expect(Math.abs(span.box.h - 360)).toBeLessThanOrEqual(46);
  });

  it("finds saturated-red flashes that are too small in luminance for the general rule", () => {
    // Linear red 0.15: luminance changes by 0.03, the red measure by 49.
    const report = scan(flashing(4, frame([0, 0, 0]), frame([108, 0, 0])));
    expect(report.flash.peakGeneral).toBe(0);
    expect(report.flash.peakRed).toBe(4);
    expect(report.flash.spans[0]).toMatchObject({ kind: "saturated-red", scope: "full-frame", violation: true });
    expect(report.passed).toBe(false);
  });

  it("counts flashes in films shorter than one second", () => {
    const frames = Array.from({ length: 20 }, (_, i) => frame(gray(i % 4 < 2 ? 20 : 230)));
    expect(scan(frames).passed).toBe(false);
  });
});

const PAN = 3;
const SCENE_FRAMES = 16;
const GLITCH = 8;

/** Smooth, non-repeating pattern (0-255) that stands in for a detailed background. */
function texture(x: number, y: number, channel: number): number {
  const lattice = (ix: number, iy: number): number => (Math.imul(Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ (channel + 1), 2654435761) >>> 24);
  const gx = x / 9, gy = y / 9;
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const tx = gx - x0, ty = gy - y0;
  const top = lattice(x0, y0) * (1 - tx) + lattice(x0 + 1, y0) * tx;
  const bottom = lattice(x0, y0 + 1) * (1 - tx) + lattice(x0 + 1, y0 + 1) * tx;
  return 30 + 0.6 * (top * (1 - ty) + bottom * ty);
}

/** The textured background seen by a camera at (cameraX, cameraY). */
function view(cameraX: number, cameraY = 0): Uint8Array {
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
  for (let at = 0; at < rgb.length; at++) {
    const pixel = Math.floor(at / 3);
    rgb[at] = texture((pixel % WIDTH) + cameraX, Math.floor(pixel / WIDTH) + cameraY, at % 3);
  }
  return rgb;
}

function paint(rgb: Uint8Array, area: Omit<Rect, "color">, color: (value: number, x: number, y: number, channel: number) => number): Uint8Array {
  const painted = Uint8Array.from(rgb);
  for (let y = area.y; y < area.y + area.h; y++) for (let x = area.x; x < area.x + area.w; x++) for (let c = 0; c < 3; c++) {
    const at = (y * WIDTH + x) * 3 + c;
    painted[at] = Math.max(0, Math.min(255, color(rgb[at]!, x, y, c)));
  }
  return painted;
}

const WHOLE = { x: 0, y: 0, w: WIDTH, h: HEIGHT };
/** 36 x 20 pixels: 5% of the frame. */
const REGION = { x: 60, y: 30, w: 36, h: 20 };

/** A panning camera with a bright object that crosses the view at 9 pixels per frame. */
const movingScene = (): Uint8Array[] => Array.from({ length: SCENE_FRAMES }, (_, i) =>
  paint(view(i * PAN), { x: 4 + i * 9, y: 50, w: 16, h: 24 }, (_value, x, y, c) => 120 + 0.5 * texture(x - i * 9 + 500, y, c)));

describe("FilmScanner one-frame pops in moving scenes", () => {
  const glitches: readonly (readonly [string, Omit<Rect, "color">, (value: number, x: number, y: number, channel: number) => number])[] = [
    ["a full-frame flash", WHOLE, (value) => value + 90],
    ["a white frame", WHOLE, () => 255],
    ["a black frame", WHOLE, () => 0],
    ["a black region", REGION, () => 0],
    ["a flat gray region", REGION, () => 128],
    ["an inverted region", REGION, (value) => 255 - value],
    ["a region of block noise", REGION, (_value, x, y, c) => Math.imul(Math.imul(x >> 2, 73856093) ^ Math.imul(y >> 2, 19349663) ^ (c + 7), 2654435761) >>> 24]
  ];
  it.each(glitches)("finds %s and only that frame", (_name, area, color) => {
    const frames = movingScene();
    frames[GLITCH] = paint(frames[GLITCH]!, area, color);
    const report = scan(frames);
    expect(report.pops.map((pop) => pop.frame)).toEqual([GLITCH]);
    // The box covers the glitch to within one 8-cell block (16 pixels here).
    const { box } = report.pops[0]!;
    expect(box.x).toBeLessThanOrEqual(area.x + 16);
    expect(box.y).toBeLessThanOrEqual(area.y + 16);
    expect(box.x + box.w).toBeGreaterThanOrEqual(area.x + area.w - 16);
    expect(box.y + box.h).toBeGreaterThanOrEqual(area.y + area.h - 16);
    expect(box.w * box.h).toBeLessThanOrEqual((area.w + 32) * (area.h + 32));
  });

  it("finds a blank region in a still scene", () => {
    const still = view(0);
    expect(scan(Array.from({ length: 6 }, (_, i) => (i === 3 ? paint(still, REGION, () => 0) : still))).pops.map((pop) => pop.frame)).toEqual([3]);
  });

  it("does not flag motion, camera shake, cuts, particles or longer flashes", () => {
    const replace = (change: (rgb: Uint8Array, i: number) => Uint8Array): Uint8Array[] => movingScene().map(change);
    const spark = (i: number, k: number): Omit<Rect, "color"> => ({ x: (k * 37 + i * 11) % (WIDTH - 3), y: (k * 23 + i * 7) % (HEIGHT - 3), w: 3, h: 3 });
    const scenes: Readonly<Record<string, readonly Uint8Array[]>> = {
      motion: movingScene(),
      "whip pan faster than the search range": Array.from({ length: SCENE_FRAMES }, (_, i) => view(i * 40)),
      "one-frame camera kick": Array.from({ length: SCENE_FRAMES }, (_, i) => view(i * PAN + (i === GLITCH ? 6 : 0), i === GLITCH ? -5 : 0)),
      "camera shake": Array.from({ length: SCENE_FRAMES }, (_, i) => view(i * PAN + (i % 2) * 5, (i % 3) * 4)),
      cut: replace((rgb, i) => (i < GLITCH ? rgb : view(900 + i * PAN, 400))),
      particles: replace((rgb, i) => Array.from({ length: 12 }, (_, k) => k).reduce((image, k) => paint(image, spark(i, k), () => 250), rgb)),
      "two-frame hit flash": replace((rgb, i) => (i === GLITCH || i === GLITCH + 1 ? paint(rgb, REGION, () => 255) : rgb)),
      "two-frame full flash": replace((rgb, i) => (i === GLITCH || i === GLITCH + 1 ? paint(rgb, WHOLE, (value) => value + 90) : rgb))
    };
    for (const [name, frames] of Object.entries(scenes)) expect(scan(frames).pops, name).toEqual([]);
  });
});

describe("FilmScanner picture health", () => {
  it("treats a cut as clean and a one-frame flash as a pop", () => {
    const cut = [...Array.from({ length: 10 }, () => frame(gray(40))), ...Array.from({ length: 10 }, () => frame(gray(200)))];
    expect(scan(cut).popCount).toBe(0);

    const flash = Array.from({ length: 20 }, (_, i) => frame(gray(i === 9 ? 200 : 40)));
    const report = scan(flash);
    expect(report.popCount).toBe(1);
    expect(report.pops[0]).toMatchObject({ frame: 9, box: { x: 0, y: 0, w: WIDTH, h: HEIGHT } });
    expect(report.passed).toBe(true);
    expect(scan(flash, { strict: true }).passed).toBe(false);
  });

  it("reports a frozen span unless it is a declared hold", () => {
    const frames = [
      ...Array.from({ length: 30 }, (_, i) => moving(i)),
      ...Array.from({ length: 45 }, () => frame(gray(90))),
      ...Array.from({ length: 30 }, (_, i) => moving(i))
    ];
    expect(scan(frames).frozenSpans).toEqual([{ startFrame: 30, endFrame: 74, frames: 45 }]);
    expect(scan(frames, { strict: true }).passed).toBe(false);
    const held = scan(frames, { strict: true, holds: [{ startSeconds: 1, endSeconds: 2.5 }] });
    expect(held.frozenSpans).toEqual([]);
    expect(held.passed).toBe(true);
    // A hold over the first 10 frozen frames leaves 35, which are still reported.
    expect(scan(frames, { holds: [{ startSeconds: 1, endSeconds: 4 / 3 }] }).frozenSpans).toEqual([{ startFrame: 40, endFrame: 74, frames: 35 }]);
  });

  it("does not call slow motion frozen", () => {
    // A small dim bar creeping one pixel every third frame: each step is under the still limit, the sum is not.
    const creeping = Array.from({ length: 180 }, (_, i) => frame(gray(90), { x: 20 + Math.floor(i / 3), y: 30, w: 8, h: 12, color: gray(120) }));
    expect(scan(creeping).frozenSpans).toEqual([]);
  });

  it("counts black frames at the head and tail and dark spans", () => {
    const frames = [
      ...Array.from({ length: 16 }, () => frame(gray(0))),
      ...Array.from({ length: 20 }, (_, i) => moving(i)),
      ...Array.from({ length: 5 }, () => frame(gray(0)))
    ];
    const report = scan(frames);
    expect([report.blackHeadFrames, report.blackTailFrames]).toEqual([16, 5]);
    expect(report.darkSpans).toEqual([{ startFrame: 0, endFrame: 15, frames: 16 }]);
    expect(report.warnings.some((w) => w.includes("starts with 16 black frames"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("ends with"))).toBe(false);
  });

  it("compares the loop seam with the steps around it", () => {
    const ramp = (i: number): Uint8Array => frame(gray(100 + i));
    // Up 100..110 and back down to 101: the step to the first frame is like every other step.
    const good = scan(Array.from({ length: 20 }, (_, i) => ramp(i <= 10 ? i : 20 - i)), { loop: true });
    expect(good.seam).toEqual({ stepRatio: 1, ok: true });
    const bad = scan(Array.from({ length: 20 }, (_, i) => ramp(i)), { loop: true });
    expect(bad.seam).toEqual({ stepRatio: 19, ok: false });
    expect(bad.passed).toBe(true);
    const jump = scan([40, 40, 200, 200].map((v) => frame(gray(v))), { loop: true });
    expect(jump.seam).toEqual({ stepRatio: null, ok: false });
    const short = scan([ramp(0), ramp(1), ramp(2)], { loop: true });
    expect(short.seam).toBeUndefined();
    expect(short.warnings.some((w) => w.includes("Loop seam not checked"))).toBe(true);
  });

  it("rejects frames of the wrong length and invalid options", () => {
    const scanner = new FilmScanner(WIDTH, HEIGHT, FPS);
    expect(() => scanner.push(new Uint8Array(WIDTH * HEIGHT * 3 - 1))).toThrow(RangeError);
    expect(() => scanner.push(new Uint8Array(WIDTH * HEIGHT * 4))).toThrow(RangeError);
    expect(() => new FilmScanner(0, HEIGHT, FPS)).toThrow(RangeError);
    expect(() => new FilmScanner(WIDTH, HEIGHT, 0)).toThrow(RangeError);
    expect(() => new FilmScanner(WIDTH, HEIGHT, FPS, { maxFlashesPerSecond: 2.5 })).toThrow(RangeError);
    expect(() => new FilmScanner(WIDTH, HEIGHT, FPS, { holds: [{ startSeconds: 2, endSeconds: 1 }] })).toThrow(RangeError);
    expect(scanner.finish("empty").passed).toBe(false);
  });

  it("is the same file in the CLI and in the animation-studio template", () => {
    // invariant: a scaffolded studio project cannot import the CLI, so it ships its own copy of the scanner, and both must judge a film alike.
    const read = (path: string): string => readFileSync(new URL(`../../../packages/${path}`, import.meta.url), "utf8");
    expect(read("create-aura3d/templates/animation-studio/src/qc/film-scanner.ts")).toBe(read("aura3d-cli/src/film-qa/scanner.ts"));
  });
});

describe("aura3d film qa", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "aura3d-film-qa-")); });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  const writeFrames = (name: string, values: readonly number[]): void => {
    mkdirSync(join(dir, name));
    values.forEach((v, i) => {
      // Unpadded names: natural order puts frame-2 before frame-10.
      writeFileSync(join(dir, name, `frame-${i}.png`), encodeRgbPng({ width: 16, height: 12, rgb: frame(gray(v), undefined, 16, 12) }));
    });
  };
  const run = async (...argv: string[]): Promise<{ readonly code: number; readonly out: string; readonly err: string }> => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await filmQaCommand(argv, { cwd: dir, stdout: (s) => out.push(s), stderr: (s) => err.push(s) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };

  it("is registered as a two-word command", () => {
    expect(cliCommandFor("film qa")?.usage).toContain("--max-flashes");
  });

  it("scans a frame directory in natural order and exits 0, or 1 on a violation", async () => {
    writeFrames("ramp", Array.from({ length: 24 }, (_, i) => 60 + i * 4));
    const pass = await run("ramp", "--fps", "24", "--json", "--strict");
    expect(pass.err).toBe("");
    expect(pass.code).toBe(0);
    expect(JSON.parse(pass.out)).toMatchObject({ schema: "aura3d.film-qa/1", frames: 24, fps: 24, width: 16, height: 12, passed: true, popCount: 0 });

    writeFrames("strobe", Array.from({ length: 24 }, (_, i) => (i % 4 < 2 ? 20 : 230)));
    const fail = await run("strobe", "--fps=24");
    expect(fail.code).toBe(1);
    expect(fail.out).toContain("film qa: FAIL");
    expect(fail.out).toContain("general full-frame");
  });

  it("exits 2 on bad arguments and unusable input", async () => {
    writeFrames("frames", [10, 20]);
    mkdirSync(join(dir, "empty"));
    writeFileSync(join(dir, "clip.mp4"), "not a film");
    for (const argv of [[], ["frames"], ["missing.mp4"], ["empty", "--fps", "24"], ["clip.mp4", "--fps", "24"], ["frames", "--fps", "0"], ["frames", "--fps", "24", "--wat"], ["frames", "--fps", "24", "--hold", "3..2"], ["frames", "--fps", "24", "--max-flashes", "1.5"]]) {
      const result = await run(...argv);
      expect(result.code, argv.join(" ")).toBe(2);
      expect(result.err, argv.join(" ")).not.toBe("");
    }
    writeFileSync(join(dir, "frames", "frame-2.png"), encodeRgbPng({ width: 8, height: 8, rgb: frame(gray(0), undefined, 8, 8) }));
    expect((await run("frames", "--fps", "24")).err).toContain("Mixed frame sizes");
  });

  it("names the missing binary when FFmpeg is not installed", async () => {
    writeFileSync(join(dir, "clip.mp4"), "not a film");
    vi.stubEnv("PATH", join(dir, "nowhere"));
    const result = await run("clip.mp4");
    expect(result.code).toBe(2);
    expect(result.err).toContain("ffprobe");
  });

  it("parses repeated holds and options", () => {
    expect(parseFilmQaArgs(["a.mp4", "--hold", "2..3.5", "--hold=5..6", "--loop", "--max-flashes", "2"])).toEqual({
      input: "a.mp4",
      json: false,
      options: { loop: true, strict: false, maxFlashesPerSecond: 2, holds: [{ startSeconds: 2, endSeconds: 3.5 }, { startSeconds: 5, endSeconds: 6 }] }
    });
  });

  it("wires --no-qa and --qa-loop into render take and leaves dry runs alone", async () => {
    const args = ["scene", "--mp4", join(dir, "take.mp4"), "--duration", "0.1"];
    expect(parseRenderTakeArgs(args)).toMatchObject({ qa: true, qaLoop: false });
    expect(parseRenderTakeArgs([...args, "--no-qa", "--qa-loop"])).toMatchObject({ target: "scene", qa: false, qaLoop: true });
    const report = await runRenderTakeCommand([...args, "--dry-run"]);
    expect(report.ok).toBe(true);
    expect(report).not.toHaveProperty("qa");
    expect(report).not.toHaveProperty("qaSkippedReason");
    expect(existsSync(join(dir, "take.mp4"))).toBe(false);
  });
});
