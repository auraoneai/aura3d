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

export async function runHarness(page: Page, origin: string, backend: "webgl2" | "webgpu"): Promise<ReadonlyMap<string, CaseResult>> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/tests/browser/parity-post-harness.html?backend=${backend}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S10__?: unknown }).__PARITY_S10__ !== undefined, undefined, { timeout: 240_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S10__: HarnessResult }).__PARITY_S10__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  if (result.status !== "ready") throw new Error("harness did not finish");

  const out = process.env.PARITY_S10_OUT;
  if (out) {
    const dir = join(out, backend);
    mkdirSync(dir, { recursive: true });
    for (const entry of result.cases) if (entry.dataUrl) writeFileSync(join(dir, `${entry.id}.png`), Buffer.from(entry.dataUrl.split(",")[1]!, "base64"));
    writeFileSync(join(dir, "report.json"), JSON.stringify(result.cases.map(({ dataUrl: _dataUrl, pixels: _pixels, ...rest }) => rest), null, 2));
  }
  return new Map(result.cases.map((entry) => [entry.id, entry]));
}

/** sRGB encoding of a linear value, as a byte. */
const encode = (linear: number): number => Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055));

export function frameOf(cases: ReadonlyMap<string, CaseResult>, id: string, backend: string): Frame {
  const entry = cases.get(id);
  if (!entry) throw new Error(`harness did not report case ${id}`);
  expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
  expect([entry.width, entry.height], `${backend} ${id}: frame size`).toEqual([64, 64]);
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
