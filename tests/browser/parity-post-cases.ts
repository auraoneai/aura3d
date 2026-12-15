/**
 * three.js r187 parity (s10): the post-processing cases shared by the WebGL2 and WebGPU runs. The harness
 * (`parity-post-harness.ts`) returns each case's whole 64x64 frame; the assertions here name the pixel values a
 * pass must produce, and are the same for both back ends.
 */
import { expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface CaseResult {
  readonly id: string;
  readonly backend: string;
  readonly width: number;
  readonly height: number;
  readonly pixels: string;
  readonly dataUrl: string;
  readonly errors: readonly string[];
  readonly shaderFailures: readonly string[];
  readonly stages: readonly string[];
  readonly skipped: readonly string[];
  readonly consoleWarnings: readonly string[];
  readonly antiAlias?: string;
  readonly actualPasses?: readonly string[];
  readonly failure?: string;
}
type HarnessResult = { readonly status: "ready"; readonly requested: string; readonly cases: readonly CaseResult[] } | { readonly status: "error"; readonly error: string };
export type Rgb = readonly [number, number, number];

/** A decoded frame with probes in normalised coordinates (origin top left, as in the saved screenshot). */
export class Frame {
  readonly data: Buffer;
  constructor(readonly result: CaseResult) { this.data = Buffer.from(result.pixels, "base64"); }
  get width(): number { return this.result.width; }
  get height(): number { return this.result.height; }
  pixel(x: number, y: number): Rgb {
    const offset = (Math.min(this.height - 1, Math.max(0, y)) * this.width + Math.min(this.width - 1, Math.max(0, x))) * 4;
    return [this.data[offset]!, this.data[offset + 1]!, this.data[offset + 2]!];
  }
  /** Mean of a 5x5 block centred at a normalised position. */
  probe(u: number, v: number): Rgb {
    const cx = Math.round(u * (this.width - 1)), cy = Math.round(v * (this.height - 1));
    const sum = [0, 0, 0];
    let count = 0;
    for (let y = cy - 2; y <= cy + 2; y += 1) for (let x = cx - 2; x <= cx + 2; x += 1) {
      if (x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
      const [r, g, b] = this.pixel(x, y);
      sum[0]! += r; sum[1]! += g; sum[2]! += b;
      count += 1;
    }
    return [Math.round(sum[0]! / count), Math.round(sum[1]! / count), Math.round(sum[2]! / count)];
  }
}

export const near = (actual: Rgb, expected: Rgb, tolerance: number): boolean => actual.every((value, index) => Math.abs(value - expected[index]!) <= tolerance);

export async function runHarness(page: Page, origin: string, backend: "webgl2" | "webgpu", set: "custom" | "chain" | "aa" = "custom"): Promise<ReadonlyMap<string, CaseResult>> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/tests/browser/parity-post-harness.html?backend=${backend}&set=${set}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S10__?: unknown }).__PARITY_S10__ !== undefined, undefined, { timeout: 240_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S10__: HarnessResult }).__PARITY_S10__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  if (result.status !== "ready") throw new Error("harness did not finish");

  const out = process.env.PARITY_S10_OUT;
  if (out) {
    const dir = join(out, backend, set);
    mkdirSync(dir, { recursive: true });
    for (const entry of result.cases) if (entry.dataUrl) writeFileSync(join(dir, `${entry.id}.png`), Buffer.from(entry.dataUrl.split(",")[1]!, "base64"));
    writeFileSync(join(dir, "report.json"), JSON.stringify(result.cases.map(({ dataUrl: _dataUrl, pixels: _pixels, ...rest }) => rest), null, 2));
  }
  return new Map(result.cases.map((entry) => [entry.id, entry]));
}

/** sRGB encoding of a linear value, as a byte. */
const encode = (linear: number): number => Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055));

export function frameOf(cases: ReadonlyMap<string, CaseResult>, id: string, backend: string, size: readonly [number, number] = [64, 64]): Frame {
  const entry = cases.get(id);
  if (!entry) throw new Error(`harness did not report case ${id}`);
  expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
  expect([entry.width, entry.height], `${backend} ${id}: frame size`).toEqual([...size]);
  expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
  expect(entry.shaderFailures, `${backend} ${id}: shader failures`).toEqual([]);
  expect(entry.consoleWarnings, `${backend} ${id}: custom pass warnings`).toEqual([]);
  expect(entry.backend, `${backend} ${id}: back end`).toBe(backend);
  return new Frame(entry);
}

/** Custom shader pass: app textures as inputs, and one GLSL source on both back ends. */
export function assertCustomPassCases(cases: ReadonlyMap<string, CaseResult>, backend: string): void {
  const at = (id: string): Frame => frameOf(cases, id, backend);
  const expectAt = (frame: Frame, u: number, v: number, expected: Rgb, label: string, tolerance = 6): void => {
    const actual = frame.probe(u, v);
    expect(near(actual, expected, tolerance), `${backend} ${frame.result.id} ${label}: got ${actual.join(",")}, expected ${expected.join(",")}`).toBe(true);
  };
  const ran = (frame: Frame, name: string): boolean => frame.result.stages.some((stage) => stage.includes(name));

  // Reference: no pass, the frame is the white quad.
  const plain = at("plain");
  expectAt(plain, 0.5, 0.5, [255, 255, 255], "centre");

  // Texture uniform: the 2x2 texture's bottom row is red, green and its top row blue, yellow.
  const textured = at("texture-uniform");
  expect(ran(textured, "s10-texture"), `${backend}: the texture pass must run (stages ${textured.result.stages.join(" ")}; skipped ${textured.result.skipped.join(" ")})`).toBe(true);
  expectAt(textured, 0.2, 0.8, [255, 0, 0], "bottom left");
  expectAt(textured, 0.8, 0.8, [0, 255, 0], "bottom right");
  expectAt(textured, 0.2, 0.2, [0, 0, 255], "top left");
  expectAt(textured, 0.8, 0.2, [255, 255, 0], "top right");

  // Per-pass enable: a disabled pass leaves the frame untouched.
  const disabled = at("texture-uniform-disabled");
  expectAt(disabled, 0.2, 0.8, [255, 255, 255], "bottom left");
  expect(ran(disabled, "s10-texture-off"), `${backend}: a disabled pass must not run`).toBe(false);

  // Runtime replacement of the texture.
  const replaced = at("texture-uniform-replaced");
  for (const [u, v] of [[0.2, 0.8], [0.8, 0.2], [0.5, 0.5]] as const) expectAt(replaced, u, v, [255, 0, 255], `(${u}, ${v})`);

  // A disposed texture skips the pass with a named reason; the frame passes through.
  const disposed = at("texture-uniform-disposed");
  expectAt(disposed, 0.5, 0.5, [255, 255, 255], "centre");
  expect(disposed.result.skipped.some((reason) => reason.includes("s10-texture-dead:texture:u_tex")), `${backend}: skip reason (${disposed.result.skipped.join(" ")})`).toBe(true);

  // GLSL only: white * 0.8 gain * tint (1, 0.5, 0.25); the right half swaps red and green.
  const auto = at("auto-wgsl");
  expect(ran(auto, "s10-auto"), `${backend}: the GLSL-only pass must run (stages ${auto.result.stages.join(" ")}; skipped ${auto.result.skipped.join(" ")})`).toBe(true);
  expectAt(auto, 0.25, 0.5, [204, 102, 51], "left half");
  expectAt(auto, 0.75, 0.5, [102, 204, 51], "right half");

  // Linear HDR anchor: white * (128/255, 1, 0) in linear light, then encoded for display.
  const hdr = at("auto-wgsl-hdr");
  expect(ran(hdr, "s10-auto-hdr"), `${backend}: the HDR pass must run (stages ${hdr.result.stages.join(" ")}; skipped ${hdr.result.skipped.join(" ")})`).toBe(true);
  expectAt(hdr, 0.5, 0.5, [encode(128 / 255), 255, 0], "centre", 8);

  // The screen-feel shape: the centre stays white; at uv (0.5, 0.05) the vignette factor is
  // 1 - 0.5 * smoothstep(0.35, 0.9, 0.45) = 0.957 (244).
  const feel = at("feel-shape");
  expect(ran(feel, "s10-feel"), `${backend}: the feel pass must run (stages ${feel.result.stages.join(" ")}; skipped ${feel.result.skipped.join(" ")})`).toBe(true);
  expectAt(feel, 0.5, 0.5, [255, 255, 255], "centre");
  expectAt(feel, 0.5, 0.95, [244, 244, 244], "bottom edge", 5);

  // Orientation: red = right half, green = top half, blue = gl_FragCoord.y >= 32 (top half).
  const orientation = at("orientation");
  expectAt(orientation, 0.2, 0.2, [0, 255, 255], "top left");
  expectAt(orientation, 0.8, 0.2, [255, 255, 255], "top right");
  expectAt(orientation, 0.2, 0.8, [0, 0, 0], "bottom left");
  expectAt(orientation, 0.8, 0.8, [255, 0, 0], "bottom right");

  // Depth input: the near quad is 2 units from the camera (51 = 0.2 * 255), the far one 5 units (128).
  const depth = at("depth-input");
  expect(ran(depth, "s10-depth"), `${backend}: the depth pass must run (stages ${depth.result.stages.join(" ")}; skipped ${depth.result.skipped.join(" ")})`).toBe(true);
  expectAt(depth, 0.25, 0.5, [51, 51, 51], "near quad", 8);
  expectAt(depth, 0.8, 0.5, [128, 128, 128], "far quad", 8);
}

/** Number of pixels of row `y` whose red channel is strictly between `low` and `high`. */
const intermediates = (frame: Frame, y: number, low = 20, high = 235): number => {
  let count = 0;
  for (let x = 0; x < frame.width; x += 1) { const value = frame.pixel(x, y)[0]; if (value > low && value < high) count += 1; }
  return count;
};
/** Sum of the red channel over the frame. */
const energy = (frame: Frame): number => {
  let sum = 0;
  for (let y = 0; y < frame.height; y += 1) for (let x = 0; x < frame.width; x += 1) sum += frame.pixel(x, y)[0];
  return sum;
};
/** Largest red-channel step between neighbouring pixels of row `y`. */
const steepest = (frame: Frame, y: number): number => {
  let best = 0;
  for (let x = 1; x < frame.width; x += 1) best = Math.max(best, Math.abs(frame.pixel(x, y)[0] - frame.pixel(x - 1, y)[0]));
  return best;
};

/**
 * Composed chain (order, per-pass enable, insert and remove, saved buffers, side buffers, mask, scale) and the
 * ready-made passes. Scenes: a white frame; "halves" (left half white, right half black, edge at x = 32); a white
 * 16 px square at pixels 24 to 39 on black; red left and green right.
 */
export function assertChainCases(cases: ReadonlyMap<string, CaseResult>, backend: string): void {
  const at = (id: string): Frame => frameOf(cases, id, backend);
  // Tolerance 8: on the software WebGPU adapter a "#000000" scene background reads 6, 6, 6 before any post pass
  // runs (measured on the case with no chain), so a pass's input there is 6 where WebGL2 has 0.
  const expectAt = (frame: Frame, u: number, v: number, expected: Rgb, label: string, tolerance = 8): void => {
    const actual = frame.probe(u, v);
    expect(near(actual, expected, tolerance), `${backend} ${frame.result.id} ${label}: got ${actual.join(",")}, expected ${expected.join(",")}`).toBe(true);
  };
  const expectPixel = (frame: Frame, x: number, y: number, expected: Rgb, label: string, tolerance = 8): void => {
    const actual = frame.pixel(x, y);
    expect(near(actual, expected, tolerance), `${backend} ${frame.result.id} ${label} (${x}, ${y}): got ${actual.join(",")}, expected ${expected.join(",")}`).toBe(true);
  };
  const noSkips = (frame: Frame): void => {
    const skipped = frame.result.skipped.filter((reason) => !reason.startsWith("POSTPROCESS_LEGACY_ROUTE"));
    expect(skipped, `${backend} ${frame.result.id}: no pass may be skipped`).toEqual([]);
  };
  const stageNames = (frame: Frame): string[] => frame.result.stages.filter((stage) => stage.startsWith("custom:")).map((stage) => stage.replace("custom:prd03.custom.", "").replace(/@.*$/, ""));

  // Order: (white * 0.5) * (1, 0.5, 0.25); each pass reads the previous pass's output.
  const order = at("chain-order");
  noSkips(order);
  expect(stageNames(order), `${backend}: chain passes run in list order`).toEqual(["c1.half", "c1.tint"]);
  expectAt(order, 0.5, 0.5, [128, 64, 32], "centre");

  const passOff = at("chain-pass-disabled");
  expect(stageNames(passOff), `${backend}: a disabled pass does not run`).toEqual(["c2.tint"]);
  expectAt(passOff, 0.5, 0.5, [255, 128, 64], "centre");

  const chainOff = at("chain-disabled");
  expect(stageNames(chainOff), `${backend}: a disabled chain runs no pass`).toEqual([]);
  expectAt(chainOff, 0.5, 0.5, [255, 255, 255], "centre");

  // Inserted "middle" (0.2, 1, 1) before "last" (0.5), then removed "first" (which would have made the frame black).
  const edited = at("chain-edit");
  noSkips(edited);
  expect(stageNames(edited), `${backend}: order after insert and remove`).toEqual(["c4.middle", "c4.last"]);
  expectAt(edited, 0.5, 0.5, [26, 128, 128], "centre");

  // Built-in pixelation (6 px blocks) plus a chain: the edge moved from x = 32 to x = 30, and the white is tinted.
  const builtin = at("chain-with-builtin");
  expect(builtin.result.stages.some((stage) => stage.includes("pixelation")), `${backend}: pixelation ran (${builtin.result.stages.join(" ")})`).toBe(true);
  expectPixel(builtin, 27, 32, [255, 128, 64], "tinted white block");
  expectPixel(builtin, 30, 32, [0, 0, 0], "pixel moved to black by pixelation");
  expectPixel(builtin, 31, 32, [0, 0, 0], "pixel moved to black by pixelation");

  // Saved buffer: the blend reads the frame saved before the blur, so the edge is sharp again.
  const saved = at("chain-save-read");
  noSkips(saved);
  expectPixel(saved, 26, 32, [255, 255, 255], "left of the edge (a 16 px box blur alone would give about 178)");
  expectPixel(saved, 38, 32, [0, 0, 0], "right of the edge (the blur alone would give about 77)");

  // Side buffer: the red pass did not replace the frame (blue-only saw white), and its red was added afterwards.
  const side = at("chain-side-buffer");
  noSkips(side);
  expectAt(side, 0.5, 0.5, [255, 0, 255], "centre");

  // Mask: inverted where the mask is 1 (left), untouched where it is 0 (right).
  const mask = at("chain-mask");
  noSkips(mask);
  expectAt(mask, 0.15, 0.5, [0, 0, 0], "masked half");
  expectAt(mask, 0.85, 0.5, [255, 255, 255], "unmasked half");

  // Scale: the half-size pass really rendered at 32 px (the edge is interpolated on the way back up), and the
  // frame that reaches the canvas is full size.
  const scaled = at("chain-scale");
  noSkips(scaled);
  expectAt(scaled, 0.25, 0.5, [255, 255, 255], "left");
  expectAt(scaled, 0.75, 0.5, [0, 0, 0], "right");
  expectPixel(scaled, 31, 32, [191, 191, 191], "interpolated edge", 14);
  expectPixel(scaled, 32, 32, [64, 64, 64], "interpolated edge", 14);

  // Resize from 64x64 to 96x48 with the chain live: the frame is 96x48, the white half (left) is tinted by the
  // half-size pass and multiplied by the saved full-size frame, and the black half stays black. The view keeps its
  // 2-unit height, so the white quad's right edge (world x = 0) is at the middle column.
  const resized = frameOf(cases, "chain-resize", backend, [96, 48]);
  noSkips(resized);
  expect(stageNames(resized), `${backend}: chain passes after resize`).toEqual(["c11.save-scene", "c11.half-size", "c11.blend"]);
  expectPixel(resized, 40, 24, [255, 128, 64], "tinted white half");
  expectPixel(resized, 60, 24, [0, 0, 0], "black half");

  // Multiple render targets: three outputs of one pass, read back by the next pass.
  const mrt = at("chain-mrt");
  noSkips(mrt);
  expect(stageNames(mrt), `${backend}: the multi-output pass and its reader ran`).toEqual(["c12.split", "c12.join"]);
  expectAt(mrt, 0.25, 0.25, [255, 0, 255], "top left: red from output 0, blue from output 2");
  expectAt(mrt, 0.75, 0.25, [0, 255, 255], "top right: green from output 1, blue from output 2");
  expectAt(mrt, 0.25, 0.75, [255, 0, 0], "bottom left: red from output 0, no blue");
  expectAt(mrt, 0.75, 0.75, [0, 255, 0], "bottom right: green from output 1, no blue");
  // On its own the pass leaves the frame as it was: none of its outputs becomes the chain's colour.
  const mrtAlone = at("chain-mrt-untouched");
  noSkips(mrtAlone);
  expect(stageNames(mrtAlone), `${backend}: the multi-output pass ran`).toEqual(["c13.split"]);
  expectAt(mrtAlone, 0.5, 0.5, [255, 255, 255], "frame unchanged");
  // Per-output formats: the rgba16f output kept 2.0 (red 1.0 after halving), the rgba8 output clamped it to 1.0
  // (green 0.5 after halving, 188 once encoded for display).
  const mrtHdr = at("chain-mrt-hdr");
  noSkips(mrtHdr);
  expectAt(mrtHdr, 0.5, 0.5, [255, encode(0.5), 0], "float output above 1, 8-bit output clamped", 8);
  // Fewer declared outputs than listed: skipped, named, frame unchanged.
  const mrtBad = at("chain-mrt-mismatch");
  expect(mrtBad.result.skipped.some((reason) => reason === "POSTPROCESS_OUTPUTS_MISMATCH:prd03.custom.c15.bad"), `${backend}: mismatch reason (${mrtBad.result.skipped.join(" ")})`).toBe(true);
  expect(stageNames(mrtBad), `${backend}: a mismatched pass does not run`).toEqual([]);
  expectAt(mrtBad, 0.5, 0.5, [255, 255, 255], "frame unchanged");

  // Linear HDR anchor: white * 0.5 in linear light.
  const hdr = at("chain-hdr");
  noSkips(hdr);
  expectAt(hdr, 0.5, 0.5, [encode(0.5), encode(0.5), encode(0.5)], "centre", 8);

  // ---- Ready-made passes ----
  const squareOff = at("pass-blur-off");
  expect(intermediates(squareOff, 32), `${backend}: the unblurred square has a hard edge`).toBe(0);
  expectPixel(squareOff, 21, 32, [0, 0, 0], "outside the square");
  const floor = squareOff.pixel(2, 2)[0];

  // Blur: energy appears outside the source, the edge has many intermediate values, and the total is preserved.
  const blur = at("pass-blur");
  noSkips(blur);
  expect(stageNames(blur), `${backend}: blur is two passes`).toEqual(["p1.blur-h", "p1.blur-v"]);
  expect(blur.pixel(21, 32)[0], `${backend} blur: energy 3 px outside the square`).toBeGreaterThan(floor + 25);
  expect(intermediates(blur, 32), `${backend} blur: intermediate values along the row`).toBeGreaterThanOrEqual(8);
  expect(Math.abs(energy(blur) - energy(squareOff)) / energy(squareOff), `${backend} blur: total energy is preserved`).toBeLessThan(0.03);

  const blurScaled = at("pass-blur-scaled");
  noSkips(blurScaled);
  expect(stageNames(blurScaled), `${backend}: a scaled blur ends with a full-size copy`).toEqual(["p1s.blur-h", "p1s.blur-v", "p1s.blur-up"]);
  expect(blurScaled.pixel(21, 32)[0], `${backend} scaled blur: energy outside the square`).toBeGreaterThan(floor + 8);
  expect(Math.abs(energy(blurScaled) - energy(squareOff)) / energy(squareOff), `${backend} scaled blur: total energy is preserved`).toBeLessThan(0.06);

  // Kernels on a step edge at x = 32, radius 4 (nine taps). The share of white taps at pixel x gives the value:
  // box 1/9 per tap; triangle weights 1 - |i| / 5; gaussian exp(-i * i / 8) (sigma is half the radius).
  const ramp = (share: number): Rgb => { const value = Math.round(floor + (255 - floor) * share); return [value, value, value]; };
  const box = at("pass-blur-box");
  noSkips(box);
  expectPixel(box, 28, 32, ramp(8 / 9), "box, 8 of 9 taps white");
  expectPixel(box, 31, 32, ramp(5 / 9), "box, 5 of 9 taps white");
  expectPixel(box, 33, 32, ramp(3 / 9), "box, 3 of 9 taps white");
  expectPixel(box, 35, 32, ramp(1 / 9), "box, 1 of 9 taps white");
  expectPixel(box, 20, 32, ramp(1), "box, far left");
  expectPixel(box, 44, 32, ramp(0), "box, far right");
  const triangle = at("pass-blur-triangle");
  noSkips(triangle);
  expectPixel(triangle, 28, 32, ramp(4.8 / 5), "triangle");
  expectPixel(triangle, 31, 32, ramp(3 / 5), "triangle");
  expectPixel(triangle, 33, 32, ramp(1.2 / 5), "triangle");
  expectPixel(triangle, 35, 32, ramp(0.2 / 5), "triangle");
  const gaussianWeights = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((tap) => Math.exp(-(tap * tap) / 8));
  const gaussianTotal = gaussianWeights.reduce((sum, weight) => sum + weight, 0);
  const gaussianShare = (whiteTaps: number): number => gaussianWeights.slice(0, whiteTaps).reduce((sum, weight) => sum + weight, 0) / gaussianTotal;
  const gaussian = at("pass-blur-gaussian");
  noSkips(gaussian);
  expectPixel(gaussian, 28, 32, ramp(gaussianShare(8)), "gaussian");
  expectPixel(gaussian, 31, 32, ramp(gaussianShare(5)), "gaussian");
  expectPixel(gaussian, 33, 32, ramp(gaussianShare(3)), "gaussian");
  expectPixel(gaussian, 35, 32, ramp(gaussianShare(1)), "gaussian");
  // The box and triangle ramps differ where it matters: 3 of 9 taps is 0.333 for box and 0.24 for triangle.
  expect(box.pixel(33, 32)[0] - triangle.pixel(33, 32)[0], `${backend}: box and triangle kernels give different ramps`).toBeGreaterThan(15);

  const hash = at("pass-hash-blur");
  noSkips(hash);
  expect(hash.probe(20 / 63, 0.5)[0], `${backend} hash blur: energy outside the square`).toBeGreaterThan(floor + 25);
  expect(hash.probe(0.5, 0.5)[0], `${backend} hash blur: the centre stays bright`).toBeGreaterThan(225);
  expect(Math.abs(energy(hash) - energy(squareOff)) / energy(squareOff), `${backend} hash blur: total energy is about preserved`).toBeLessThan(0.12);

  // Radial blur towards (1, 0.5): at u = 0.25 the 32 taps run from 0.25 to 0.625 and 11 of them land on black.
  const radial = at("pass-radial-blur");
  noSkips(radial);
  expectAt(radial, 0.25, 0.5, [167, 167, 167], "left quarter", 14);
  expectAt(radial, 0.75, 0.5, [0, 0, 0], "right quarter");

  // With decay 0.5 the weights halve per tap, so the 21 white taps carry all but 0.5^21 of the weight: the left
  // quarter is white again, times the exposure of 0.5.
  const radialDecay = at("pass-radial-blur-decay");
  noSkips(radialDecay);
  expectAt(radialDecay, 0.25, 0.5, [128, 128, 128], "left quarter with decay and exposure 0.5");

  // Sobel: full response on both sides of the square's edge, none inside or far outside.
  const sobel = at("pass-sobel");
  noSkips(sobel);
  for (const x of [23, 24, 39, 40]) expectPixel(sobel, x, 32, [255, 255, 255], "vertical edge");
  for (const y of [23, 24, 39, 40]) expectPixel(sobel, 32, y, [255, 255, 255], "horizontal edge");
  expectPixel(sobel, 32, 32, [0, 0, 0], "inside the square");
  expectPixel(sobel, 10, 32, [0, 0, 0], "far outside");

  // Frei-Chen with overlay: red on the edge, the image elsewhere.
  const frei = at("pass-frei-chen");
  noSkips(frei);
  for (const x of [23, 24, 39, 40]) expectPixel(frei, x, 32, [255, 0, 0], "edge colour");
  expectPixel(frei, 32, 32, [255, 255, 255], "inside the square");
  expectPixel(frei, 10, 32, [0, 0, 0], "far outside");

  // Frei-Chen without gain: sqrt(M / S) is 0.707 on the dark side of a straight step (3 of 9 values lit) and 0.5
  // on the bright side (6 of 9 lit); flat areas score 0.
  const freiRaw = at("pass-frei-chen-raw");
  noSkips(freiRaw);
  expectPixel(freiRaw, 23, 32, [180, 180, 180], "dark side of the step");
  expectPixel(freiRaw, 24, 32, [128, 128, 128], "bright side of the step");
  expectPixel(freiRaw, 32, 32, [0, 0, 0], "inside the square");
  // The same score for an edge of one fifth the contrast (WebGL2 only: the software WebGPU adapter's raised black
  // level of 6 is a quarter of this square's brightness, which changes the ratio there).
  const freiFaint = at("pass-frei-chen-faint");
  noSkips(freiFaint);
  if (floor === 0) {
    expectPixel(freiFaint, 23, 32, [180, 180, 180], "dark side of a faint step");
    expectPixel(freiFaint, 24, 32, [128, 128, 128], "bright side of a faint step");
  } else {
    expect(freiFaint.pixel(24, 32)[0], `${backend}: a faint edge still scores high`).toBeGreaterThan(90);
  }
  expectPixel(freiFaint, 32, 32, [0, 0, 0], "inside the faint square");

  // Radial chromatic aberration, strength 0.25, square edge at x = 40: the red image is larger (red-only fringe
  // outside the edge) and the blue image smaller (no blue just inside the edge).
  const aberration = at("pass-chromatic-aberration");
  noSkips(aberration);
  expectPixel(aberration, 41, 32, [255, 0, 0], "red fringe outside the edge");
  expectPixel(aberration, 39, 32, [255, 255, 0], "no blue just inside the edge");
  expectPixel(aberration, 32, 32, [255, 255, 255], "centre");
  expectPixel(aberration, 22, 32, [255, 0, 0], "red fringe on the other side");

  // Scale 2: the square's edges move from x = 24 and 40 to x = 16 and 48.
  const aberrationScale = at("pass-chromatic-aberration-scale");
  noSkips(aberrationScale);
  expectPixel(aberrationScale, 18, 32, [255, 255, 255], "inside the enlarged square");
  expectPixel(aberrationScale, 46, 32, [255, 255, 255], "inside the enlarged square");
  expectPixel(aberrationScale, 13, 32, [0, 0, 0], "outside the enlarged square");
  expectPixel(aberrationScale, 51, 32, [0, 0, 0], "outside the enlarged square");

  // RGB shift by 4 px along x: red moves left, blue moves right.
  const shift = at("pass-rgb-shift");
  noSkips(shift);
  expectPixel(shift, 21, 32, [255, 0, 0], "red fringe");
  expectPixel(shift, 26, 32, [255, 255, 0], "red and green");
  expectPixel(shift, 32, 32, [255, 255, 255], "centre");
  expectPixel(shift, 37, 32, [0, 255, 255], "green and blue");
  expectPixel(shift, 42, 32, [0, 0, 255], "blue fringe");

  // Sharpen: the blurred edge gets steeper; flat areas do not change.
  const sharp = at("pass-sharpen"), soft = at("pass-sharpen-off");
  noSkips(sharp);
  expect(steepest(sharp, 32), `${backend} sharpen: steepest step ${steepest(sharp, 32)} vs ${steepest(soft, 32)} without`).toBeGreaterThan(steepest(soft, 32) * 1.3);
  expectAt(sharp, 0.1, 0.5, [255, 255, 255], "flat white");
  expectAt(sharp, 0.9, 0.5, [0, 0, 0], "flat black");
  // No ringing: every value on the sharpened row stays between the row's flat levels.
  for (let x = 0; x < sharp.width; x += 1) {
    expect(sharp.pixel(x, 32)[0], `${backend} sharpen: no undershoot at x = ${x}`).toBeGreaterThanOrEqual(soft.pixel(63, 32)[0] - 2);
  }
  // A hard edge has no room to sharpen: unchanged.
  const hardEdge = at("pass-sharpen-hard-edge");
  noSkips(hardEdge);
  expectPixel(hardEdge, 31, 32, [255, 255, 255], "white side of a hard edge");
  expectPixel(hardEdge, 32, 32, [0, 0, 0], "black side of a hard edge");

  // Colour filters: each value follows from the filter's formula.
  expectAt(at("pass-greyscale"), 0.25, 0.5, [54, 54, 54], "red as luminance 0.2126");
  expectAt(at("pass-greyscale"), 0.75, 0.5, [182, 182, 182], "green as luminance 0.7152");
  expectAt(at("pass-sepia"), 0.5, 0.5, [173, 154, 120], "grey 0.502 through the sepia matrix");
  expectAt(at("pass-technicolor"), 0.5, 0.5, [0, 128, 128], "green averaged into green and blue");
  expectAt(at("pass-bleach-bypass"), 0.5, 0.5, [194, 95, 46], "(0.8, 0.4, 0.2) through bleach bypass");
  expectAt(at("pass-colorify"), 0.5, 0.5, [51, 255, 102], "white luminance times (0.2, 1, 0.4)");
  expectAt(at("pass-hue"), 0.5, 0.5, [0, 255, 0], "red rotated 120 degrees");
  expectAt(at("pass-brightness"), 0.5, 0.5, [179, 179, 179], "0.502 + 0.2");
  expectAt(at("pass-contrast"), 0.5, 0.5, [193, 193, 193], "(0.627 - 0.5) / 0.5 + 0.5");
  expectAt(at("pass-saturation"), 0.5, 0.5, [120, 120, 120], "luminance of (0.8, 0.4, 0.2)");
  expectAt(at("pass-cdl"), 0.5, 0.5, [192, 153, 16], "slope, offset and power per channel");
  expectAt(at("pass-pow-mul-add"), 0.5, 0.5, [154, 64, 64], "mul * pow(colour + add, pow): 0.602, 0.502 squared, 0.502 halved");
  expectAt(at("pass-exposure"), 0.5, 0.5, [192, 192, 192], "0.502 * 1.5");

  // Film scanlines: 4 dark bands down the frame; with noise off the bright rows are untouched.
  const film = at("pass-film");
  noSkips(film);
  let bands = 0;
  for (let y = 1; y < film.height; y += 1) if (film.pixel(32, y)[0] < 64 && film.pixel(32, y - 1)[0] >= 64) bands += 1;
  if (film.pixel(32, 0)[0] < 64) bands += 1;
  expect(bands, `${backend} film: dark scanline bands`).toBe(4);
  expect(film.pixel(32, 59)[0], `${backend} film: dark row`).toBeLessThan(20);
  expect(film.pixel(32, 51)[0], `${backend} film: bright row`).toBeGreaterThan(235);

  // Film grain on grey: zero-mean noise (values 64 to 192, standard deviation about 37), and greyscale output.
  const grain = at("pass-film-grain");
  noSkips(grain);
  let sum = 0, squares = 0, coloured = 0;
  for (let y = 0; y < grain.height; y += 1) for (let x = 0; x < grain.width; x += 1) {
    const [r, g, b] = grain.pixel(x, y);
    sum += r; squares += r * r;
    if (Math.abs(r - g) > 2 || Math.abs(g - b) > 2) coloured += 1;
  }
  const count = grain.width * grain.height, mean = sum / count, deviation = Math.sqrt(squares / count - mean * mean);
  expect(Math.abs(mean - 128), `${backend} film grain: mean ${mean.toFixed(1)}`).toBeLessThan(8);
  expect(deviation, `${backend} film grain: standard deviation`).toBeGreaterThan(20);
  expect(deviation, `${backend} film grain: standard deviation`).toBeLessThan(50);
  expect(coloured, `${backend} film grain: greyscale pixels`).toBe(0);

  const adaptive = at("pass-adaptive");
  noSkips(adaptive);
  // Red spans 30, green spans 255 and blue sits on the local minimum.
  expectPixel(adaptive, 32, 32, [Math.round(120 + 0.5 * (1 - 30 / 255) * 10), 160, 96], "adaptive gain", 2);
  expectPixel(adaptive, 49, 32, [130, 255, 128], "transparent red neighbour ignored", 2);

  for (let i = 17; i <= 31; i++) {
    expectPixel(blurScaled, i, 32, blurScaled.pixel(32, i), "equal output-space blur radii", 2);
  }
  const disc = at("pass-hash-nine");
  noSkips(disc);
  const permute = (n: number): number => ((34 * n + 1) * n) % 289;
  for (let x = 27; x <= 36; x++) {
    const seed = permute((x + permute(31)) % 289);
    let coverage = 0;
    for (let k = 0; k < 9; k++) {
      const angle = 2 * Math.PI * seed / 289 + Math.PI * (3 - Math.sqrt(5)) * k;
      const sampleX = x + 4 * Math.sqrt((k + 0.5) / 9) * Math.cos(angle);
      coverage += Math.min(1, Math.max(0, 32 - sampleX));
    }
    expectPixel(disc, x, 32, ramp(coverage / 9), "nine disc taps", 2);
  }
  for (let x = 28; x <= 36; x++) {
    const white = 36 - x;
    const triangleShare = [1, 2, 3, 4, 5, 4, 3, 2, 1].slice(0, white).reduce((sum, n) => sum + n, 0) / 25;
    expectPixel(box, x, 32, ramp(white / 9), "box reference", 2);
    expectPixel(triangle, x, 32, ramp(triangleShare), "triangle reference", 2);
    expectPixel(gaussian, x, 32, ramp(gaussianShare(white)), "gaussian reference", 2);
  }
  for (const kernel of [box, triangle, gaussian, disc]) {
    expectPixel(kernel, 10, 32, ramp(1), "flat white field", 2);
    expectPixel(kernel, 53, 32, ramp(0), "flat dark field", 2);
  }

  const mirrored = at("pass-four-mirrors");
  noSkips(mirrored);
  const markers: [number, number][] = [];
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    if (mirrored.pixel(x, y)[0] > 128) markers.push([x, y]);
  }
  expect(markers).toEqual([[10, 21], [53, 21], [10, 42], [53, 42]]);

  const wedges = frameOf(cases, "pass-wedges", backend, [96, 48]);
  noSkips(wedges);
  // Coordinate colours identify the exact source texel on each side of every seam.
  for (let i = 0; i < 360; i++) {
    const theta = i * Math.PI / 180;
    const x = Math.floor(36 + 22 * Math.cos(theta)), y = Math.floor(24 + 22 * Math.sin(theta));
    const dx = x + 0.5 - 36, dy = 24 - y - 0.5;
    const angle = Math.atan2(dy, dx) + 0.2;
    const sector = Math.PI / 3;
    const folded = Math.abs(angle - (Math.floor(angle / sector) + 0.5) * sector);
    const r = Math.hypot(dx, dy);
    expectPixel(wedges, x, y, [255 * (36 + r * Math.cos(folded)) / 96, 255 * (24 + r * Math.sin(folded)) / 48, 0], "six sectors", 2);
  }
  for (const [shape, w, h] of [["wide", 96, 48], ["tall", 48, 96]] as const) {
    const field = frameOf(cases, "pass-vignette-" + shape, backend, [w, h]);
    noSkips(field);
    const center = field.pixel(w / 2, h / 2)[0];
    expect(Math.abs(center - 128)).toBeLessThanOrEqual(2);
    for (const distance of [4, 12, 20]) {
      const shade = center * (1 - 0.75 * ((distance + 0.5) ** 2 + 0.25) / (h / 2) ** 2);
      expectPixel(field, w / 2 + distance, h / 2, [shade, shade, shade], "horizontal radius", 2);
      expectPixel(field, w / 2, h / 2 + distance, [shade, shade, shade], "vertical radius", 2);
    }
  }

  // Mirror keeps the left (red) half; the kaleidoscope's wedges all sample the right (green) half.
  expectAt(at("pass-mirror"), 0.75, 0.5, [255, 0, 0], "right half shows the mirrored left");
  expectAt(at("pass-mirror"), 0.25, 0.5, [255, 0, 0], "left half");
  expectAt(at("pass-kaleidoscope"), 0.2, 0.3, [0, 255, 0], "left side");
  expectAt(at("pass-kaleidoscope"), 0.8, 0.7, [0, 255, 0], "right side");

  // CRT curvature 0.3: the picture ends at about x = 58.5 on the middle row, and the corners are black.
  const crt = at("pass-crt");
  noSkips(crt);
  expectPixel(crt, 32, 32, [255, 255, 255], "centre");
  expectPixel(crt, 55, 32, [255, 255, 255], "inside the curved edge");
  expectPixel(crt, 61, 32, [0, 0, 0], "outside the curved edge");
  expectAt(crt, 0.04, 0.04, [0, 0, 0], "corner");

  // LUT: a known colour maps to the LUT's value (the LUT inverts, so red becomes cyan), 3D and strip layouts.
  expectAt(at("pass-lut-3d"), 0.5, 0.5, [0, 255, 255], "red through the inverting 3D LUT");
  expectAt(at("pass-lut-strip"), 0.5, 0.5, [0, 255, 255], "red through the inverting strip LUT");

  // Texture pass: the frame becomes the 2x2 texture (bottom row red, green; top row blue, yellow).
  const image = at("pass-texture");
  noSkips(image);
  expectAt(image, 0.1, 0.9, [255, 0, 0], "bottom left");
  expectAt(image, 0.9, 0.9, [0, 255, 0], "bottom right");
  expectAt(image, 0.1, 0.1, [0, 0, 255], "top left");
  expectAt(image, 0.9, 0.1, [255, 255, 0], "top right");
  expectAt(at("pass-blend-texture"), 0.5, 0.5, [128, 0, 0], "grey multiplied by red");
  // mix(red, blue, 0.25) * 0.5 = (0.375, 0, 0.125).
  expectAt(at("pass-blend-two-textures"), 0.5, 0.5, [96, 0, 32], "two textures mixed 0.75 / 0.25 at opacity 0.5");

  // Custom tone-mapping operator: Reinhard maps linear 1.0 to 0.5.
  expectAt(at("pass-tone-map"), 0.5, 0.5, [encode(0.5), encode(0.5), encode(0.5)], "white through color / (1 + color)", 8);

  // Bloom: the source stays white, energy appears outside it and falls off with distance.
  const bloom = at("pass-bloom");
  noSkips(bloom);
  expect(stageNames(bloom), `${backend}: bloom passes`).toEqual(["p22.bloom-bright", "p22.bloom-h0", "p22.bloom-v0", "p22.bloom-h1", "p22.bloom-v1", "p22.bloom-composite"]);
  expectPixel(bloom, 32, 32, [255, 255, 255], "source");
  expect(bloom.pixel(20, 32)[0], `${backend} bloom: glow 4 px outside the source`).toBeGreaterThan(floor + 40);
  expect(bloom.pixel(20, 32)[0], `${backend} bloom: glow falls off`).toBeGreaterThan(bloom.pixel(8, 32)[0] + 5);
  expect(energy(bloom), `${backend} bloom: more total energy than the source alone`).toBeGreaterThan(energy(squareOff) * 1.2);
}

export interface PendingFrame { readonly frame: number; readonly ran: boolean; readonly reasons: readonly string[] }
export interface PendingWindow { readonly backend: string; readonly before: readonly PendingFrame[]; readonly after: PendingFrame }

/**
 * Frames an app draws right after adding a GLSL-only pass, without waiting for `app.post.whenReady()`, and the
 * first frame after waiting. The number of frames before the pass draws depends on timing, so it is reported and
 * not asserted. What is asserted: a frame without the pass says why, the pass never stops drawing once it has
 * started, and the frame after `whenReady()` always has it.
 */
export async function runPendingWindow(page: Page, origin: string, backend: "webgl2" | "webgpu"): Promise<PendingWindow> {
  await page.goto(`${origin}/tests/browser/parity-post-harness.html?backend=${backend}&set=pending`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S10_PENDING__?: unknown }).__PARITY_S10_PENDING__ !== undefined, undefined, { timeout: 240_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S10_PENDING__: PendingWindow | { status: "error"; error: string } }).__PARITY_S10_PENDING__);
  if ("status" in result) throw new Error(result.error);
  expect(result.backend, "back end").toBe(backend);
  let started = false;
  for (const frame of result.before) {
    if (frame.ran) started = true;
    else {
      expect(started, `${backend} frame ${frame.frame}: the pass must keep drawing once it has started`).toBe(false);
      if (backend === "webgpu") {
        expect(frame.reasons, `${backend} frame ${frame.frame}: a frame without the pass names the running check`).toContain("WGSL_TRANSLATION_PENDING:prd03.custom.s10-pending");
      }
    }
    if (frame.ran) expect(frame.reasons.filter((reason) => reason.includes("s10-pending")), `${backend} frame ${frame.frame}: no stale skip reason once the pass draws`).toEqual([]);
  }
  expect(result.after.ran, `${backend}: the frame after whenReady() has the pass (reasons ${result.after.reasons.join(" ")})`).toBe(true);
  expect(result.after.reasons.filter((reason) => reason.includes("s10-pending")), `${backend}: no skip reason after whenReady()`).toEqual([]);
  return result;
}

/**
 * Share of each pixel covered by the test quad: a square of half-size 0.55 world units turned 20 degrees about the
 * view axis, in a view 2 units across (32 pixels per unit). Computed by 12x12 supersampling.
 */
function slantedQuadCoverage(size: number): Float64Array {
  const samples = 12, angle = Math.PI / 9, cos = Math.cos(angle), sin = Math.sin(angle);
  const coverage = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    let inside = 0;
    for (let j = 0; j < samples; j += 1) for (let i = 0; i < samples; i += 1) {
      const wx = ((x + (i + 0.5) / samples) - size / 2) / (size / 2), wy = -((y + (j + 0.5) / samples) - size / 2) / (size / 2);
      if (Math.abs(cos * wx + sin * wy) <= 0.55 && Math.abs(-sin * wx + cos * wy) <= 0.55) inside += 1;
    }
    coverage[y * size + x] = inside / (samples * samples);
  }
  return coverage;
}
const decode = (byte: number): number => { const c = byte / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };

/** How a frame of the slanted quad compares with the quad's true coverage, in linear light. */
function edgeQuality(frame: Frame, coverage: Float64Array, floor: number): { readonly error: number; readonly intermediate: number; readonly wrong: number } {
  const black = decode(floor);
  let error = 0, intermediate = 0, wrong = 0;
  for (let y = 0; y < frame.height; y += 1) for (let x = 0; x < frame.width; x += 1) {
    const value = frame.pixel(x, y)[0], truth = coverage[y * frame.width + x]!;
    const difference = Math.abs((decode(value) - black) / (1 - black) - truth);
    error += difference;
    if (value > floor + 20 && value < 235) intermediate += 1;
    // A pixel the shape covers fully or not at all must keep its colour.
    if ((truth === 0 || truth === 1) && difference > 0.02) wrong += 1;
  }
  return { error: error / (frame.width * frame.height), intermediate, wrong };
}

/**
 * Anti-aliasing on a white quad turned 20 degrees on black. The reference is the quad's true coverage per pixel.
 *
 * Before the repair, `smaa` blended both pixels of every edge pair by the same amount: it changed 100 pixels that
 * the shape covers fully or not at all, and its mean error against true coverage (8.86e-3) was no better than
 * with anti-aliasing off (8.65e-3). The repaired pass blends only the pixel the boundary crosses, by the area it
 * cuts off (2.53e-3 on software WebGL2), and keeps the corners of a shape sharp.
 */
export function assertAntiAliasCases(cases: ReadonlyMap<string, CaseResult>, backend: string): void {
  const coverage = slantedQuadCoverage(64);
  const off = frameOf(cases, "aa-off", backend);
  const floor = off.pixel(2, 2)[0];
  const offQuality = edgeQuality(off, coverage, floor);
  expect(offQuality.intermediate, `${backend}: without anti-aliasing the edge has no intermediate values`).toBe(0);
  expect(offQuality.error, `${backend}: the aliased frame matches the coverage reference to within its stair steps`).toBeLessThan(0.012);

  const smaa = frameOf(cases, "aa-smaa", backend);
  expect(smaa.result.stages.some((stage) => stage === "S11:smaa"), `${backend}: effects.antiAlias({ mode: "smaa" }) runs the SMAA stage (${smaa.result.stages.join(" ")})`).toBe(true);
  expect(JSON.parse(smaa.result.antiAlias ?? "null"), `${backend}: resolved anti-aliasing mode`).toMatchObject({ mode: "smaa", sampleCount: 1 });
  const smaaQuality = edgeQuality(smaa, coverage, floor);
  expect(smaaQuality.intermediate, `${backend} smaa: the edge gradient gets intermediate values`).toBeGreaterThan(80);
  expect(smaaQuality.wrong, `${backend} smaa: pixels changed where the shape covers a pixel fully or not at all`).toBe(0);
  expect(smaaQuality.error, `${backend} smaa: mean error against true coverage ${smaaQuality.error.toFixed(5)} vs ${offQuality.error.toFixed(5)} without`).toBeLessThan(offQuality.error * 0.55);
  // The interior and the far background are untouched.
  expect(smaa.pixel(32, 32)[0], `${backend} smaa: interior`).toBeGreaterThanOrEqual(253);
  expect(smaa.pixel(3, 3)[0], `${backend} smaa: background`).toBeLessThanOrEqual(floor + 1);

  // An FXAA request at the default tier is answered with 4x MSAA and says so; the edge still gains intermediates.
  const requested = frameOf(cases, "aa-fxaa-request", backend);
  expect(JSON.parse(requested.result.antiAlias ?? "null"), `${backend}: an FXAA request on an MSAA-capable tier`).toMatchObject({ mode: "msaa", sampleCount: 4, reason: "FXAA_OVERRIDDEN_BY_MSAA" });
  const msaaQuality = edgeQuality(requested, coverage, floor);
  expect(msaaQuality.intermediate, `${backend} msaa: intermediate values`).toBeGreaterThan(60);
  expect(msaaQuality.wrong, `${backend} msaa: no pixel changed away from the edge`).toBe(0);
  // On this one shape (four long straight edges) the repaired SMAA is at least as close to true coverage as 4x MSAA.
  expect(smaaQuality.error, `${backend}: smaa error ${smaaQuality.error.toFixed(5)} against msaa ${msaaQuality.error.toFixed(5)}`).toBeLessThan(msaaQuality.error * 1.15);

  // Edges that lie on pixel boundaries are left exactly as they are.
  const aligned = frameOf(cases, "aa-smaa-axis-aligned", backend);
  expect(aligned.result.stages.some((stage) => stage === "S11:smaa"), `${backend}: SMAA ran on the axis-aligned quad`).toBe(true);
  let soft = 0;
  for (let y = 0; y < aligned.height; y += 1) for (let x = 0; x < aligned.width; x += 1) { const value = aligned.pixel(x, y)[0]; if (value > floor + 20 && value < 235) soft += 1; }
  // Straight edges on pixel boundaries and the square's four corners all stay sharp.
  expect(soft, `${backend} smaa: intermediate pixels on an axis-aligned square`).toBe(0);
}
