import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

/**
 * three.js r187 parity (s11): shared driver and assertions for the render-target and data-texture format cases.
 *
 * The harness (`parity-render-target-formats-harness.ts`) drives the render device directly: for every colour format
 * of the shared format table it clears a target, draws one constant value into it and reads it back in the format's
 * own number type. `parity-render-target-formats.spec.ts` runs the cases on WebGL2 and
 * `parity-render-target-formats-webgpu.spec.ts` runs the same cases, with the same assertions, on WebGPU.
 *
 * Set `PARITY_S11_OUT=<dir>` to save the raw values as JSON.
 */
type Pixel = readonly number[];
interface ErrorReport { readonly name: string; readonly code: string | null; readonly message: string; readonly format: string | null; readonly backend: string | null; readonly requires: string | null; readonly typed: boolean }
interface Support { readonly format: string; readonly renderable: boolean; readonly requires?: string; readonly maxSamples: number; readonly filterable: boolean; readonly blendable: boolean }
interface FormatCase {
  readonly format: string; readonly kind: string; readonly channels: number; readonly support: Support; readonly error?: ErrorReport;
  readonly written?: Pixel; readonly cleared?: Pixel; readonly clearPixel?: Pixel; readonly drawPixel?: Pixel; readonly syncPixel?: Pixel | null;
  readonly arrayType?: string; readonly length?: number; readonly uniform?: boolean;
}
type Attempt<T> = T | { readonly failure: ErrorReport };
export interface FormatsResult {
  readonly status: string; readonly error?: string; readonly backend: string; readonly renderer: string; readonly vendor: string; readonly lastError: unknown;
  readonly formats: readonly FormatCase[]; readonly unknownFormat: ErrorReport | null;
  readonly mrt: Attempt<{ readonly attachments: readonly Pixel[]; readonly formats: readonly string[] }>;
  readonly msaa: readonly { readonly format: string; readonly maxSamples: number; readonly renderable: boolean; readonly result: Attempt<{ readonly sampleCount: number; readonly pixel: Pixel }> }[];
  readonly depth: readonly { readonly depthFormat: string; readonly result: Attempt<{ readonly color: Pixel; readonly sampledDepth: number; readonly depthStorage: string; readonly hasDepthTexture: boolean; readonly retired: boolean; readonly stencilColors: readonly Pixel[]; readonly attachment: { format: string; stencil: boolean; precision: string } }> }[];
  readonly depthCube: Attempt<readonly { compare: string; pixels: readonly Pixel[] }[]>;
  readonly resizedVolume: Attempt<{ readonly before: readonly number[]; readonly after: readonly number[]; readonly rebound: boolean; readonly retired: boolean }>;
  readonly layered: readonly { readonly id: string; readonly result: Attempt<{ readonly layers: number; readonly dimension: string; readonly values: readonly Pixel[] }> }[];
  readonly data: readonly { readonly format: string; readonly result: Attempt<{ readonly pixels: readonly number[] }> }[];
  readonly dataLayered: readonly { readonly id: string; readonly result: Attempt<{ readonly pixels: readonly number[] }> }[];
  readonly targetSampling: readonly { readonly id: string; readonly result: Attempt<{ readonly pixel: readonly number[]; readonly dimension: string }> }[];
  readonly edges: readonly { readonly sampleCount: number; readonly result: Attempt<{ readonly sampleCount: number; readonly partial: number; readonly full: number; readonly empty: number; readonly levels: readonly number[] }> }[];
  readonly mips: { readonly r8: Attempt<{ readonly levels: number; readonly generated: number[]; readonly changed: number[]; readonly base: number }>; readonly r32ui: Attempt<{ readonly created: boolean }> };
  readonly partial: readonly { readonly format: string; readonly result: Attempt<{ readonly before: readonly number[]; readonly after: readonly number[] }> }[];
  readonly availability: {
    readonly webgl2: boolean; readonly webgpu: boolean; readonly webgpuAdapter: boolean; readonly webgl2After20: boolean;
    readonly messages: readonly { readonly tag: string; readonly id: string; readonly role: string | null; readonly text: string | null; readonly link: string | null }[];
  };
}

export async function runFormatsHarness(page: Page, origin: string, backend: "webgl2" | "webgpu"): Promise<FormatsResult> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/tests/browser/parity-render-target-formats-harness.html?backend=${backend}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S11_FORMATS__?: unknown }).__PARITY_S11_FORMATS__ !== undefined, undefined, { timeout: 240_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S11_FORMATS__: FormatsResult }).__PARITY_S11_FORMATS__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  const out = process.env.PARITY_S11_OUT;
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(`${out}/formats-${backend}.json`, JSON.stringify(result, null, 1));
  }
  return result;
}

function ok<T>(attempt: Attempt<T>, label: string): T {
  const failure = (attempt as { failure?: ErrorReport }).failure;
  expect(failure ? `${failure.name} ${failure.code}: ${failure.message}` : "", `${label} must not fail`).toBe("");
  return attempt as T;
}

/** Largest value an unsigned normalized channel of `bits` bits stores, as a rounded 0..max integer. */
const quantize = (value: number, max: number): number => Math.round(Math.min(1, Math.max(0, value)) * max);
const srgbEncode = (linear: number): number => Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));
const NEVER_RENDERABLE = new Set(["rgb9e5"]);

/** What a readback must return for `value` written into `entry`'s format: the format's own storage rule, channel by channel. */
function expected(entry: FormatCase, value: Pixel): { readonly pixel: number[]; readonly tolerance: number } {
  const stored = (channel: number): boolean => channel < entry.channels;
  if (entry.kind === "uint" || entry.kind === "sint") {
    // Integer formats: exact integers; missing channels read 0 and alpha 1.
    return { pixel: [0, 1, 2, 3].map((channel) => stored(channel) ? value[channel]! : channel === 3 ? 1 : 0), tolerance: 0 };
  }
  if (entry.kind === "float") {
    // Float formats keep values above 1 and (except the unsigned packed format) negative values.
    return { pixel: [0, 1, 2, 3].map((channel) => stored(channel) ? value[channel]! : channel === 3 ? 1 : 0), tolerance: entry.format === "r11f_g11f_b10f" ? 0.02 : 1e-6 };
  }
  if (entry.format === "rgb10a2") {
    return { pixel: [quantize(value[0]!, 1023) / 1023, quantize(value[1]!, 1023) / 1023, quantize(value[2]!, 1023) / 1023, quantize(value[3]!, 3) / 3], tolerance: 1.5 / 1023 };
  }
  // 8-bit normalized: clamped to 0..1 and rounded to a byte; sRGB stores the encoded value.
  const byte = (channel: number): number => entry.kind === "srgb" && channel < 3 ? srgbEncode(Math.min(1, Math.max(0, value[channel]!))) : quantize(value[channel]!, 255);
  return { pixel: [0, 1, 2, 3].map((channel) => stored(channel) ? byte(channel) : channel === 3 ? 255 : 0), tolerance: 1 };
}

function expectPixel(actual: Pixel | undefined | null, wanted: { readonly pixel: readonly number[]; readonly tolerance: number }, label: string): void {
  expect(actual, `${label}: a pixel was read`).toBeTruthy();
  for (let channel = 0; channel < 4; channel += 1) {
    expect(Math.abs(actual![channel]! - wanted.pixel[channel]!), `${label}: channel ${channel} of [${actual!.join(", ")}] should be ${wanted.pixel[channel]}`).toBeLessThanOrEqual(wanted.tolerance);
  }
}

export function assertFormats(result: FormatsResult, backend: "webgl2" | "webgpu"): void {
  expect(result.backend, "back end").toBe(backend);
  expect(result.lastError, "the device reports no error after the run").toBeNull();
  expect(result.formats.length, "every colour format of the table is reported").toBe(32);

  for (const entry of result.formats) {
    const label = `${backend} ${entry.format}`;
    if (NEVER_RENDERABLE.has(entry.format)) {
      // Feature detection plus an explicit typed error: the support query says no, and createRenderTarget throws the typed error.
      expect(entry.support.renderable, `${label}: support query`).toBe(false);
      expect(entry.error, `${label}: createRenderTarget must throw`).toBeTruthy();
      expect(entry.error!.typed, `${label}: the error is a RenderTargetFormatError`).toBe(true);
      expect([entry.error!.name, entry.error!.code, entry.error!.format, entry.error!.backend, entry.error!.requires], `${label}: typed error fields`)
        .toEqual(["RenderTargetFormatError", "RENDER_TARGET_FORMAT_NOT_RENDERABLE", entry.format, backend, null]);
      continue;
    }
    expect(entry.error ? `${entry.error.name} ${entry.error.code}: ${entry.error.message}` : "", `${label}: the format must be renderable on this device`).toBe("");
    expect(entry.support.renderable, `${label}: support query agrees`).toBe(true);
    const integer = entry.kind === "uint" || entry.kind === "sint";
    expect(entry.support.blendable, `${label}: integer formats are never blendable`).toBe(integer ? false : entry.support.blendable);
    if (integer) expect([entry.support.filterable, entry.support.maxSamples], `${label}: integer formats are neither filterable nor multisampled`).toEqual([false, 1]);
    expect(entry.arrayType, `${label}: readback number type`).toBe(
      entry.kind === "uint" ? "Uint32Array" : entry.kind === "sint" ? "Int32Array" : entry.kind === "float" || entry.format === "rgb10a2" ? "Float32Array" : "Uint8Array");
    expect(entry.length, `${label}: four channels per pixel`).toBe(8 * 8 * 4);
    expect(entry.uniform, `${label}: every pixel holds the drawn value`).toBe(true);
    expectPixel(entry.clearPixel, expected(entry, entry.cleared!), `${label} after clear`);
    expectPixel(entry.drawPixel, expected(entry, entry.written!), `${label} after draw`);
    // WebGL2 has a blocking readback and it must agree with the asynchronous one; WebGPU has none.
    if (backend === "webgl2") expect(entry.syncPixel, `${label}: blocking readback equals the asynchronous readback`).toEqual(entry.drawPixel);
    else expect(entry.syncPixel, `${label}: WebGPU has no blocking readback`).toBeNull();
  }

  // The task's named checks, spelled out: a value above 1 survives in rgba16f and clamps in rgba8; an integer target returns exact integers.
  const at = (format: string): FormatCase => result.formats.find((entry) => entry.format === format)!;
  expect(at("rgba16f").drawPixel, "rgba16f keeps 4.5 and a negative value").toEqual([4.5, -2.25, 0.125, 1]);
  expect(at("rgba8").drawPixel![0], "rgba8 clamps 4.5 to 255").toBe(255);
  expect(at("rgba32ui").drawPixel, "rgba32ui returns the exact integers").toEqual([3, 16000000, 77, 100000]);
  expect(at("rgba16i").drawPixel, "rgba16i returns exact signed integers").toEqual([-3, 30000, -32768, 77]);
  expect(at("r11f_g11f_b10f").drawPixel![0], "r11f_g11f_b10f keeps 4.5").toBeCloseTo(4.5, 2);
  expect(at("rgba8-srgb").drawPixel![0], "an sRGB target stores linear 0.5 as its sRGB encoding (188), not 128").toBe(188);

  expect(result.unknownFormat, "an unknown format name is rejected").toBeTruthy();
  expect([result.unknownFormat!.code, result.unknownFormat!.typed], "an unknown name is an invalid descriptor, not a not-renderable format").toEqual(["INVALID_RENDER_TARGET_FORMAT", false]);

  // Multiple colour attachments of three number types written by one pass.
  const mrt = ok(result.mrt, `${backend} MRT`);
  expect(mrt.formats, "MRT attachment formats").toEqual(["rgba8", "r32ui", "rg16f"]);
  expect(mrt.attachments[0], "MRT attachment 0 (rgba8)").toEqual([64, 128, 191, 255]);
  expect(mrt.attachments[1], "MRT attachment 1 (r32ui, exact)").toEqual([4000000, 0, 0, 1]);
  expect(mrt.attachments[2], "MRT attachment 2 (rg16f, above 1 and negative)").toEqual([6.5, -1.5, 0, 1]);

  // Multisampling: the resolved image holds the drawn value; an integer format refuses a multisample request.
  for (const entry of result.msaa) {
    const label = `${backend} MSAA ${entry.format}`;
    if (entry.format === "r32ui") {
      expect(entry.maxSamples, `${label}: support query`).toBe(1);
      const failure = (entry.result as { failure?: ErrorReport }).failure;
      expect(failure?.code, `${label}: a 4x request is refused with a typed code`).toBe(backend === "webgl2" ? "INVALID_RENDER_TARGET_SAMPLE_COUNT" : "WEBGPU_MULTISAMPLE_FORMAT_UNSUPPORTED");
      continue;
    }
    expect(entry.maxSamples, `${label}: support query`).toBeGreaterThanOrEqual(4);
    const resolved = ok(entry.result, label);
    expect(resolved.sampleCount, `${label}: sample count`).toBe(4);
    const source = at(entry.format);
    expectPixel(resolved.pixel, expected(source, source.written!), `${label} resolved`);
  }

  // Depth formats: the depth test keeps the nearer surface, and the depth texture is sampleable in a later pass.
  expect(result.depth.map((entry) => entry.depthFormat), "depth formats").toEqual(["depth16", "depth24", "depth32f", "depth24-stencil8", "depth32f-stencil8"]);
  for (const entry of result.depth) {
    const label = `${backend} ${entry.depthFormat}`;
    const failure = (entry.result as { failure?: ErrorReport }).failure;
    if (failure && backend === "webgpu" && entry.depthFormat === "depth32f-stencil8") {
      // A device without the feature must say so with the typed error.
      expect([failure.typed, failure.requires], `${label}: typed error names the missing feature`).toEqual([true, "depth32float-stencil8"]);
      continue;
    }
    const depth = ok(entry.result, label);
    expect(depth.color, `${label}: the nearer red surface wins the depth test`).toEqual([255, 0, 0, 255]);
    expect(depth.hasDepthTexture, `${label}: depth texture`).toBe(true);
    expect(depth.sampledDepth, `${label}: the sampled depth is the nearer surface (0.25)`).toBeCloseTo(0.25, entry.depthFormat === "depth16" ? 4 : 6);
    expect(depth.retired, `${label}: resize retires the old attachment`).toBe(true);
    const stencil = entry.depthFormat.includes("stencil");
    expect(depth.attachment).toMatchObject({ format: entry.depthFormat, stencil, precision: depth.depthStorage, aspect: "depth-only" });
    expect(depth.stencilColors, `${label}: stencil rejects 6 and accepts 7 after resize`).toEqual(stencil ? [[0, 0, 255, 255], [0, 0, 255, 255], [255, 0, 0, 255]] : []);
    expect(depth.depthStorage, `${label}: storage class`).toBe(entry.depthFormat.startsWith("depth32f") ? "float" : "fixed");
  }
  const cube = ok(result.depthCube, `${backend} depth cube`);
  // Each string compares reference 0.5 to six faces storing 1/8 through 6/8.
  const predicates: Record<string, string> = { never: "000000", less: "000011", equal: "000100", "less-equal": "000111",
    greater: "111000", "not-equal": "111011", "greater-equal": "111100", always: "111111" };
  expect(cube.map(entry => entry.compare)).toEqual(Object.keys(predicates));
  for (const { compare, pixels } of cube) {
    expect(pixels).toHaveLength(6);
    pixels.forEach((pixel, face) => {
      expect(Math.abs(pixel[0]! - (face + 1) / 8), `${backend} depth cube face ${face}`).toBeLessThanOrEqual(2 ** -24);
      expect(pixel[1], `${backend} ${compare} face ${face}`).toBe(Number(predicates[compare]![face]));
    });
  }


  // Cube, array and 3D targets: each face, layer and slice keeps its own value after all were written.
  const rgb = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]];
  expect(ok(result.resizedVolume, `${backend} sample all RGB slices across resize`)).toEqual({
    before: rgb.flat(), after: [rgb[1], rgb[2], rgb[0]].flat(), retired: true, rebound: true
  });
  const layered = new Map(result.layered.map((entry) => [entry.id, entry.result]));
  expect(ok(layered.get("cube-r16f")!, `${backend} cube r16f`).values, "cube faces").toEqual([1.5, 2.5, 3.5, 4.5, 5.5, 6.5].map((value) => [value, 0, 0, 1]));
  expect(ok(layered.get("array-rg8")!, `${backend} array rg8`).values, "array layers").toEqual([[51, 26, 0, 255], [102, 51, 0, 255], [153, 76, 0, 255]]);
  expect(ok(layered.get("array-r32ui")!, `${backend} array r32ui`).values, "integer array layers").toEqual([[100, 0, 0, 1], [101, 0, 0, 1]]);
  expect(ok(layered.get("volume-r8")!, `${backend} volume r8`).values, "3D slices").toEqual([[51, 0, 0, 255], [102, 0, 0, 255], [153, 0, 0, 255], [204, 0, 0, 255]]);

  // Data textures: every texel that was uploaded is what a shader fetches (rows are 3, 6 and 9 bytes wide, so row padding would show).
  const data = new Map(result.data.map((entry) => [entry.format, entry.result]));
  const texels = (format: string): readonly number[] => ok(data.get(format)!, `${backend} data ${format}`).pixels;
  const rows = (row: readonly number[]): number[] => [...row, ...row];
  const close = (actual: readonly number[], wanted: readonly number[], label: string): void => {
    expect(actual.length, `${label}: length`).toBe(wanted.length);
    wanted.forEach((value, index) => expect(Math.abs(actual[index]! - value), `${label}: element ${index} of [${actual.join(", ")}]`).toBeLessThanOrEqual(Math.max(1e-6, Math.abs(value) * 1e-6)));
  };
  close(texels("r8"), rows([10 / 255, 0, 0, 1, 128 / 255, 0, 0, 1, 1, 0, 0, 1]), "r8 data");
  close(texels("rg8"), rows([10 / 255, 20 / 255, 0, 1, 128 / 255, 64 / 255, 0, 1, 1, 0, 0, 1]), "rg8 data");
  close(texels("r16f"), rows([0.5, 0, 0, 1, 4.25, 0, 0, 1, -3, 0, 0, 1]), "r16f data");
  close(texels("rg16f"), rows([0.5, 1.5, 0, 1, 4.25, -2, 0, 1, -3, 100, 0, 1]), "rg16f data");
  close(texels("rg32f"), rows([0.5, 1.5, 0, 1, 123456.75, -2, 0, 1, -3, 1e-6, 0, 1]), "rg32f data");
  expect(texels("r8ui"), "r8ui data (exact)").toEqual(rows([1, 0, 0, 1, 200, 0, 0, 1, 255, 0, 0, 1]));
  expect(texels("rgba16ui"), "rgba16ui data (exact)").toEqual(rows([1, 2, 3, 4, 60000, 5, 6, 7, 65535, 0, 9, 10]));
  expect(texels("r32ui"), "r32ui data (exact, above 2^31)").toEqual(rows([1, 0, 0, 1, 4000000000, 0, 0, 1, 7, 0, 0, 1]));

  // Packed formats, one 32-bit word per texel. rgb9e5 is the texture-only format: not renderable, but it uploads and samples.
  close(texels("rgb10a2"), rows([1, 0, 512 / 1023, 1, 0, 1, 0, 0, 256 / 1023, 767 / 1023, 1, 1]), "rgb10a2 data");
  close(texels("r11f_g11f_b10f"), rows([4.5, 0.25, 0.125, 1, 0, 1, 8, 1, 100, 0.5, 2, 1]), "r11f_g11f_b10f data");
  close(texels("rgb9e5"), rows([2, 0.5, 0.125, 1, 0, 0, 0, 1, 8, 4, 1, 1]), "rgb9e5 data");
  // Signed integer textures through an isampler / texture_2d<i32> binding.
  expect(texels("rgba8i"), "rgba8i data (exact, signed)").toEqual(rows([-1, 2, -128, 127, 0, -5, 6, -7, 100, -100, 1, -1]));
  expect(texels("rg16i"), "rg16i data (exact, signed)").toEqual(rows([-32768, 32767, 0, 1, -3, 4, 0, 1, 5, -6, 0, 1]));

  // Array and 3D data textures: the second layer or slice comes back, never the first (filled with 9).
  const layeredData = new Map(result.dataLayered.map((entry) => [entry.id, entry.result]));
  const layerTexels = (id: string): readonly number[] => ok(layeredData.get(id)!, `${backend} data ${id}`).pixels;
  close(layerTexels("array-rg16f"), [0.5, 1.5, 0, 1, 4.25, -2, 0, 1, -3, 100, 0, 1], "rg16f array layer 1");
  close(layerTexels("array-r8"), [10 / 255, 0, 0, 1, 128 / 255, 0, 0, 1, 1, 0, 0, 1], "r8 array layer 1");
  expect(layerTexels("array-r32ui"), "r32ui array layer 1 (exact)").toEqual([1, 0, 0, 1, 4000000000, 0, 0, 1, 7, 0, 0, 1]);
  close(layerTexels("volume-rg8"), [10 / 255, 20 / 255, 0, 1, 128 / 255, 64 / 255, 0, 1, 1, 0, 0, 1], "rg8 volume slice 1");
  close(layerTexels("volume-r16f"), [0.5, 0, 0, 1, 4.25, 0, 0, 1, -3, 0, 0, 1], "r16f volume slice 1");

  // An array target and a 3D target are sampled as textures by a later pass: layer 1 and slice 1 hold what was drawn into them.
  const sampled = new Map(result.targetSampling.map((entry) => [entry.id, entry.result]));
  const arraySample = ok(sampled.get("array-rg8")!, `${backend} sampled array target`);
  expect(arraySample.dimension, "array target texture dimension").toBe("2d-array");
  close(arraySample.pixel, [153 / 255, 102 / 255, 0, 1], "array target layer 1 sampled");
  const volumeSample = ok(sampled.get("volume-r16f")!, `${backend} sampled 3D target`);
  expect(volumeSample.dimension, "3D target texture dimension").toBe("3d");
  expect(Math.abs(volumeSample.pixel[0]! - 0.6), "3D target slice 1 sampled (half-float precision)").toBeLessThan(1e-3);
  expect(volumeSample.pixel.slice(1), "3D target slice 1 missing channels").toEqual([0, 0, 1]);

  // Anti-aliasing: the same diagonal edge has only full and empty pixels at 1x, and partly covered pixels after a 4x resolve.
  const edge = (sampleCount: number) => ok(result.edges.find((entry) => entry.sampleCount === sampleCount)!.result, `${backend} ${sampleCount}x edge`);
  expect([edge(1).sampleCount, edge(1).partial, edge(1).levels], "1x edge: no intermediate coverage").toEqual([1, 0, [0, 255]]);
  expect(edge(4).sampleCount, "4x edge: sample count").toBe(4);
  expect(edge(4).partial, "4x edge: the 16 pixels on the diagonal are partly covered").toBe(16);
  expect(edge(4).levels.some((level) => level > 0 && level < 255), "4x edge: an intermediate coverage level exists").toBe(true);
  expect(edge(4).full, "4x edge: interior pixels are unchanged").toBe(edge(1).full);

  // Partial updates: the rectangle (columns 1 and 2 of row 1) holds the new texels, every other texel is unchanged.
  const partial = new Map(result.partial.map((entry) => [entry.format, entry.result]));
  const red = (pixels: readonly number[]): number[] => pixels.filter((_, index) => index % 4 === 0);
  const r8Update = ok(partial.get("r8")!, `${backend} partial r8`);
  close(red(r8Update.before), [10, 20, 30, 40, 50, 60].map((value) => value / 255), "r8 before the update");
  close(red(r8Update.after), [10, 20, 30, 40, 200, 250].map((value) => value / 255), "r8 after the update");
  const halfUpdate = ok(partial.get("rg16f")!, `${backend} partial rg16f`);
  const redGreen = (pixels: readonly number[]): number[] => pixels.filter((_, index) => index % 4 < 2);
  expect(redGreen(halfUpdate.before), "rg16f before the update").toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(redGreen(halfUpdate.after), "rg16f after the update").toEqual([1, 2, 3, 4, 5, 6, 7, 8, 100, -100, 200, -200]);
  const integerUpdate = ok(partial.get("r32ui")!, `${backend} partial r32ui`);
  expect(red(integerUpdate.before), "r32ui before the update").toEqual([1, 2, 3, 4, 5, 6]);
  expect(red(integerUpdate.after), "r32ui after the update (exact)").toEqual([1, 2, 3, 4, 4000000000, 7]);

  // Stand-alone availability checks in a real browser, and the message elements a page shows when one is false.
  expect([result.availability.webgl2, result.availability.webgl2After20], "isWebGL2Available, also after 20 calls").toEqual([true, true]);
  if (backend === "webgpu") expect([result.availability.webgpu, result.availability.webgpuAdapter], "WebGPU is present and returns an adapter").toEqual([true, true]);
  else expect(result.availability.webgpuAdapter, "an adapter implies the API").toBe(result.availability.webgpu && result.availability.webgpuAdapter);
  const [webglMessage, webgpuMessage] = result.availability.messages;
  expect([webglMessage!.tag, webglMessage!.id, webglMessage!.role, webglMessage!.link], "WebGL 2 message element").toEqual(["DIV", "aura3d-webgl2-message", "alert", "https://get.webgl.org/webgl2/"]);
  expect(webglMessage!.text, "WebGL 2 message text").toContain("WebGL 2");
  expect([webgpuMessage!.tag, webgpuMessage!.id, webgpuMessage!.role], "WebGPU message element").toEqual(["DIV", "aura3d-webgpu-message", "alert"]);
  expect(webgpuMessage!.text, "WebGPU message text").toContain("WebGPU");

  // Mip chains: generated for a filterable single-channel format, refused for an integer format.
  const mip = ok(result.mips.r8, `${backend} r8 mips`);
  expect(mip.levels).toBe(4);
  expect(mip.generated).toHaveLength(4);
  expect(mip.generated.every(value => Math.abs(value - 127.5) <= 0.5)).toBe(true);
  expect(mip.changed).toEqual([mip.generated[0], 255, mip.generated[2], mip.generated[3]]);
  expect(Math.abs(mip.base - 127.5)).toBeLessThanOrEqual(0.5);
  expect((result.mips.r32ui as { failure?: ErrorReport }).failure?.code, "an integer target cannot have generated mips").toBe("RENDER_TARGET_MIPMAP_UNSUPPORTED");
}
