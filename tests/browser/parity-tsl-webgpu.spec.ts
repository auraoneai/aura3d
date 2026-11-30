import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import type { TslCaseResult } from "./parity-tsl-webgpu-harness";

/**
 * three.js r187 parity, step 12: one TSL source, two back ends. Every case renders the same `material.node(...)` on
 * WebGL2 (the GLSL the TSL emitter writes) and on WebGPU (the WGSL it writes), then
 *   1. compares the two frames with each other (RMSE over the whole frame, in 0..255 units), and
 *   2. compares both with the CPU value of the same node (`tsl.evaluate`) at fixed sample points. A node material
 *      writes linear colour and the renderer encodes it to sRGB, so the CPU value is sRGB-encoded before comparing.
 *      A sample is the mean of a 5 x 5 pixel block; the reference is the mean of the CPU value at those 25 pixels.
 * Frames are 128 x 128 with tone mapping off; the quad covers x and y 14..114; the background is #102040.
 *
 * Both back ends run on software here: WebGL2 on SwiftShader through ANGLE, WebGPU on the SwiftShader Vulkan adapter.
 * A run without a WebGPU adapter fails; it is never skipped into a pass.
 *
 * Launch flags: headless Chrome on a machine without a GPU hands out a software WebGPU adapter, but presenting a WebGPU
 * canvas destroys the device unless the compositor also runs on software Vulkan. The two Vulkan flags below are the
 * only addition to the project's default launch flags.
 */
test.use({
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-features=Vulkan",
      "--use-vulkan=swiftshader"
    ]
  }
});

type Backend = "webgl2" | "webgpu";
type Rgb = readonly [number, number, number];
interface Decoded { readonly frames: Readonly<Record<string, Buffer>>; readonly samples: TslCaseResult["samples"] }

const SIZE = 128;
const SHOTS = process.env.S12_SHOT_DIR ?? join(tmpdir(), "parity-s12-webgpu", "shots");
const REPORT = process.env.S12_REPORT ?? join(tmpdir(), "parity-s12-webgpu", "tsl-rmse.json");
const report: Record<string, { rmse: number; maxDiff: number; pixels: number; frameRmse: number; referenceMaxError?: number }> = {};

const px = (frame: Buffer, x: number, y: number): Rgb => {
  const offset = (y * SIZE + x) * 4;
  return [frame[offset]!, frame[offset + 1]!, frame[offset + 2]!];
};
/** Mean of a 5 x 5 block, so one pixel of edge filtering cannot decide an assertion. */
const mean = (frame: Buffer, cx: number, cy: number): Rgb => {
  const out = [0, 0, 0];
  for (let y = cy - 2; y <= cy + 2; y += 1) for (let x = cx - 2; x <= cx + 2; x += 1) {
    const value = px(frame, x, y);
    for (let c = 0; c < 3; c += 1) out[c]! += value[c]!;
  }
  return [out[0]! / 25, out[1]! / 25, out[2]! / 25];
};

/** The sRGB transfer function (IEC 61966-2-1) the renderer applies to a material's linear output, as an 8-bit value. */
const srgb8 = (linear: number): number => {
  const value = Math.min(1, Math.max(0, linear));
  return (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055) * 255;
};

interface Delta {
  /** RMSE of the RGB channels over the whole frame, 0..255 units. */
  readonly frameRmse: number;
  /** RMSE over the material's interior pixels only. */
  readonly rmse: number;
  /** Largest single-channel difference on an interior pixel. */
  readonly maxDiff: number;
  /** Interior pixels compared. */
  readonly pixels: number;
}

/**
 * Compares two frames of the same material. The headline number is the RMSE over the material's interior: the pixels
 * that differ from the frame's own background on both back ends, less a one-pixel rim. Two things outside the
 * material are left out of it, and both are still reported through `frameRmse`:
 *   - the scene background itself differs between the back ends by up to 2 / 255 (#102040 reads 34,50,75 on WebGL2
 *     and 36,49,76 on WebGPU here), which is a renderer difference and not a shader one;
 *   - silhouette pixels are antialiased with different coverage by the two software rasterizers.
 */
function compare(a: Buffer, b: Buffer): Delta {
  const material = (frame: Buffer): Uint8Array => {
    const background = px(frame, 1, 1);
    const mask = new Uint8Array(SIZE * SIZE);
    for (let i = 0; i < SIZE * SIZE; i += 1) {
      for (let c = 0; c < 3; c += 1) if (Math.abs(frame[i * 4 + c]! - background[c]!) > 4) mask[i] = 1;
    }
    return mask;
  };
  const inA = material(a);
  const inB = material(b);
  let frameSum = 0;
  let sum = 0;
  let maxDiff = 0;
  let pixels = 0;
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const i = y * SIZE + x;
    let interior = x > 0 && y > 0 && x < SIZE - 1 && y < SIZE - 1;
    for (let dy = -1; interior && dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const n = (y + dy) * SIZE + x + dx;
      if (!inA[n] || !inB[n]) interior = false;
    }
    if (interior) pixels += 1;
    for (let c = 0; c < 3; c += 1) {
      const diff = Math.abs(a[i * 4 + c]! - b[i * 4 + c]!);
      frameSum += diff * diff;
      if (!interior) continue;
      sum += diff * diff;
      if (diff > maxDiff) maxDiff = diff;
    }
  }
  return { frameRmse: Math.sqrt(frameSum / (SIZE * SIZE * 3)), rmse: pixels ? Math.sqrt(sum / (pixels * 3)) : Number.POSITIVE_INFINITY, maxDiff, pixels };
}

async function run(page: Page, origin: string, id: string, backend: Backend): Promise<Decoded> {
  const errors: string[] = [];
  const onPageError = (error: Error): void => { errors.push(error.message); };
  page.on("pageerror", onPageError);
  // A scene without lights gets the cold-start look (floor, lights, grade); these frames must render as authored.
  await page.goto(`${origin}/tests/browser/parity-tsl-webgpu-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__S12_TSL__ !== undefined, undefined, { timeout: 120_000 });
  const result = await page.evaluate(async ([caseId, requested]) => {
    try {
      return await window.__S12_TSL__!.run(caseId!, requested as "webgl2" | "webgpu");
    } catch (error) {
      return { backend: "none", frames: {}, samples: {}, errors: [error instanceof Error ? error.stack ?? error.message : String(error)] };
    }
  }, [id, backend] as const) as TslCaseResult;
  page.off("pageerror", onPageError);
  mkdirSync(SHOTS, { recursive: true });
  const frames: Record<string, Buffer> = {};
  for (const [name, frame] of Object.entries(result.frames)) {
    frames[name] = Buffer.from(frame.rgba, "base64");
    writeFileSync(join(SHOTS, `${backend}-${id}-${name}.png`), Buffer.from(frame.png.split(",")[1]!, "base64"));
  }
  expect([...result.errors, ...errors], `${backend} ${id}`).toEqual([]);
  expect(result.backend).toBe(backend);
  return { frames, samples: result.samples };
}

/**
 * Renders a case on both back ends. Every frame must match between them (interior RMSE at most `rmse`, 1 by default;
 * whole-frame RMSE at most `frameRmse`), and every frame that carries CPU reference samples must match those on both
 * back ends within `tolerance` (3 of 255 by default). `minPixels` is the least number of interior pixels a frame must
 * offer for the comparison to count (1500 by default; lower for a case whose material is small by design).
 */
async function both(
  page: Page, origin: string, id: string,
  limits: { readonly rmse?: number; readonly frameRmse?: number; readonly tolerance?: number; readonly minPixels?: number } = {}
): Promise<Record<Backend, Decoded>> {
  const webgl2 = await run(page, origin, id, "webgl2");
  const webgpu = await run(page, origin, id, "webgpu");
  expect(Object.keys(webgpu.frames).sort()).toEqual(Object.keys(webgl2.frames).sort());
  for (const name of Object.keys(webgl2.frames)) {
    const delta = compare(webgl2.frames[name]!, webgpu.frames[name]!);
    let referenceMaxError: number | undefined;
    const samples = webgl2.samples[name.replace(/After$/, "")];
    if (samples && !name.endsWith("After")) {
      referenceMaxError = 0;
      for (const sample of samples) {
        const expected = sample.srgb8;
        for (const backend of ["webgl2", "webgpu"] as const) {
          const actual = mean((backend === "webgl2" ? webgl2 : webgpu).frames[name]!, sample.x, sample.y);
          for (let c = 0; c < 3; c += 1) {
            const error = Math.abs(actual[c]! - expected[c]!);
            referenceMaxError = Math.max(referenceMaxError, error);
            expect(error, `${id}/${name} ${backend} ${sample.label} channel ${c}: drew ${actual[c]!.toFixed(1)}, CPU reference ${expected[c]!.toFixed(1)}`).toBeLessThanOrEqual(limits.tolerance ?? 3);
          }
        }
      }
    }
    report[`${id}/${name}`] = {
      rmse: Number(delta.rmse.toFixed(4)), maxDiff: delta.maxDiff, pixels: delta.pixels, frameRmse: Number(delta.frameRmse.toFixed(4)),
      ...(referenceMaxError !== undefined ? { referenceMaxError: Number(referenceMaxError.toFixed(3)) } : {})
    };
    // A mask that covers almost nothing would pass on no evidence.
    expect(delta.pixels, `${id}/${name}: material interior pixels compared`).toBeGreaterThan(limits.minPixels ?? 1500);
    expect(delta.rmse, `${id}/${name}: WebGL2 and WebGPU differ inside the material (RMSE ${delta.rmse.toFixed(3)}, largest difference ${delta.maxDiff})`).toBeLessThanOrEqual(limits.rmse ?? 1);
    expect(delta.frameRmse, `${id}/${name}: WebGL2 and WebGPU frames differ (whole-frame RMSE ${delta.frameRmse.toFixed(3)})`).toBeLessThanOrEqual(limits.frameRmse ?? 2);
  }
  return { webgl2, webgpu };
}

test.describe("parity: TSL node materials draw the same picture on WebGL2 and WebGPU", () => {
  test.setTimeout(300_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => {
    await server.close();
    mkdirSync(join(REPORT, ".."), { recursive: true });
    writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  });

  test("a uv gradient lands the same way up on both back ends and matches the CPU value", async ({ page }) => {
    const { webgl2, webgpu } = await both(page, server.origin, "uvGradient");
    for (const frames of [webgl2.frames, webgpu.frames]) {
      const frame = frames.gradient!;
      // Red grows to the right, green grows upward (smaller y), blue is constant.
      expect(mean(frame, 100, 64)[0] - mean(frame, 28, 64)[0]).toBeGreaterThan(120);
      expect(mean(frame, 64, 28)[1] - mean(frame, 64, 100)[1]).toBeGreaterThan(120);
      expect(Math.abs(mean(frame, 64, 64)[2] - srgb8(0.25))).toBeLessThan(3);
      // Outside the quad the background is untouched: one flat colour, corner to corner.
      expect(px(frame, 4, 4)).toEqual(px(frame, 123, 123));
      expect(px(frame, 4, 4)).toEqual(px(frame, 64, 6));
    }
  });

  test("arithmetic, common and transcendental functions match the CPU value on both back ends", async ({ page }) => {
    await both(page, server.origin, "subsetMath");
  });

  test("the added math functions match the CPU value on both back ends", async ({ page }) => {
    const { webgl2, webgpu } = await both(page, server.origin, "mathFunctions");
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      // The quad is 100.04 px wide: u and v change by 1 / 100.04 per pixel, so 50 times the derivative is 0.4998.
      // dFdy is positive on both back ends: v grows upward on screen, whichever way the framebuffer's y axis runs.
      const derivatives = mean(frames.derivatives!, 64, 64);
      for (let c = 0; c < 3; c += 1) {
        expect(Math.abs(derivatives[c]! - srgb8(0.5)), `${backend} derivative channel ${c}: ${derivatives}`).toBeLessThan(3);
      }
      // The hash channel of the noise field is a 16 x 16 grid of unrelated values: neighbouring cells differ.
      const field = frames.noiseField!;
      const cells = new Set<number>();
      for (let cell = 0; cell < 14; cell += 1) cells.add(px(field, 18 + Math.round(cell * 6.25), 64)[2]);
      expect(cells.size, `${backend} distinct hash cells in one row`).toBeGreaterThan(10);
    }
  });

  test("position, normal and camera accessors match on both back ends", async ({ page }) => {
    // The sphere's silhouette is antialiased differently by the two rasterizers, which shows in the whole-frame number.
    const { webgl2, webgpu } = await both(page, server.origin, "subsetAccessors", { frameRmse: 4 });
    for (const frames of [webgl2.frames, webgpu.frames]) {
      // The sphere shows its world normal: +x is red on the right, +y is green on top, +z is blue in the centre.
      const sphere = frames.sphere!;
      expect(mean(sphere, 100, 64)[0]).toBeGreaterThan(mean(sphere, 28, 64)[0] + 100);
      expect(mean(sphere, 64, 28)[1]).toBeGreaterThan(mean(sphere, 64, 100)[1] + 100);
      expect(mean(sphere, 64, 64)[2]).toBeGreaterThan(245);
    }
  });

  test("the added accessors match the CPU value on both back ends", async ({ page }) => {
    const { webgl2, webgpu } = await both(page, server.origin, "accessors");
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      // Moved to (0.3, -0.2, -1) and scaled by 0.8, the quad covers x 42..106 and y 38.7..102.7: centre (74, 70).
      // Facing: green in front, red (and darker, faceDirection -1) from behind.
      const front = mean(frames.front!, 74, 70);
      const back = mean(frames.back!, 74, 70);
      expect(front[1], `${backend} front ${front}`).toBeGreaterThan(front[0] + 100);
      expect(back[0], `${backend} back ${back}`).toBeGreaterThan(back[1] + 100);
      // screenUV is measured from the top-left corner on both back ends: green (its y) is larger lower down.
      expect(mean(frames.screen!, 74, 92)[1], `${backend} screenUV.y`).toBeGreaterThan(mean(frames.screen!, 74, 50)[1] + 40);
      expect(mean(frames.screen!, 96, 70)[0], `${backend} screenUV.x`).toBeGreaterThan(mean(frames.screen!, 52, 70)[0] + 40);
      // The second UV set is mirrored against the first: its x is larger on the left.
      expect(mean(frames.attributes!, 52, 70)[0], `${backend} uv(1).x`).toBeGreaterThan(mean(frames.attributes!, 96, 70)[0] + 60);
      // Vertex colours: red at the bottom-left corner, green bottom right, blue top right, white top left.
      const colour = frames.vertexColour!;
      expect(px(colour, 45, 99)[0], `${backend} red corner ${px(colour, 45, 99)}`).toBeGreaterThan(220);
      expect(px(colour, 103, 99)[1], `${backend} green corner ${px(colour, 103, 99)}`).toBeGreaterThan(220);
      expect(px(colour, 103, 42)[2], `${backend} blue corner ${px(colour, 103, 42)}`).toBeGreaterThan(220);
      expect(Math.min(...px(colour, 45, 42)), `${backend} white corner ${px(colour, 45, 42)}`).toBeGreaterThan(220);
    }
  });

  test("the added utility, colour, tone-mapping and blend functions match the CPU value on both back ends", async ({ page }) => {
    await both(page, server.origin, "utilities");
  });

  test("the derivative-based tangent frame and normal mapping agree on both back ends", async ({ page }) => {
    // On the quad the two back ends agree exactly. On the sphere the frame is built from screen-space derivatives,
    // which the two software rasterizers evaluate differently where the surface turns away from the camera: 164
    // pixels within 4 px of the silhouette differ by more than 8 / 255 (interior RMSE 1.30), so that frame's limit is
    // 2. The silhouette itself is antialiased differently too (whole-frame number).
    const { webgl2, webgpu } = await both(page, server.origin, "tangents", { rmse: 2, frameRmse: 4 });
    for (const name of ["tangent", "bitangent", "flatNormal", "mapped", "halfStrength"]) {
      expect(report[`tangents/${name}`]!.rmse, `quad frame ${name} is identical on both back ends`).toBeLessThanOrEqual(0.5);
    }
    const encoded = (x: number, y: number, z: number): Rgb => [srgb8(x * 0.5 + 0.5), srgb8(y * 0.5 + 0.5), srgb8(z * 0.5 + 0.5)];
    const near = (actual: Rgb, expected: Rgb): boolean => actual.every((channel, index) => Math.abs(channel - expected[index]!) < 4);
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      const centre = (name: string, x = 64): Rgb => mean(frames[name]!, x, 64);
      // The tangent points where u grows (+x) and the bitangent where v grows (+y, up), on both back ends.
      expect(near(centre("tangent"), encoded(1, 0, 0)), `${backend} tangent ${centre("tangent")}`).toBe(true);
      expect(near(centre("bitangent"), encoded(0, 1, 0)), `${backend} bitangent ${centre("bitangent")}`).toBe(true);
      // A flat normal map sample leaves the geometric normal (+z).
      expect(near(centre("flatNormal"), encoded(0, 0, 1)), `${backend} flat ${centre("flatNormal")}`).toBe(true);
      // Texel (255, 128, 128) decodes to (1, 0.004, 0.004): the normal tilts onto the tangent; the other onto the bitangent.
      expect(near(centre("mapped", 38), encoded(1, 0.004, 0.004)), `${backend} mapped left ${centre("mapped", 38)}`).toBe(true);
      expect(near(centre("mapped", 90), encoded(0.004, 1, 0.004)), `${backend} mapped right ${centre("mapped", 90)}`).toBe(true);
      // Sample (1, 0.5, 0.75) decodes to (1, 0, 0.5); at half strength it is (0.5, 0, 0.5), normalized (0.7071, 0, 0.7071).
      expect(near(centre("halfStrength"), encoded(Math.SQRT1_2, 0, Math.SQRT1_2)), `${backend} half ${centre("halfStrength")}`).toBe(true);
      // The matcap coordinate of a sphere runs 0..1 left to right and bottom to top.
      const matcap = frames.sphereMatcap!;
      expect(mean(matcap, 100, 64)[0] - mean(matcap, 28, 64)[0], `${backend} matcap u`).toBeGreaterThan(120);
      expect(mean(matcap, 64, 28)[1] - mean(matcap, 64, 100)[1], `${backend} matcap v`).toBeGreaterThan(120);
    }
  });

  test("normalNode, roughnessNode and metalnessNode light a node material the same way on both back ends", async ({ page }) => {
    // Lit frames have a sphere silhouette (antialiased differently by the two rasterizers) and dark regions, where
    // WebGL2 stores the linear colour in 8 bits before encoding it and WebGPU does not: both raise the numbers.
    const { webgl2, webgpu } = await both(page, server.origin, "litSlots", { rmse: 4, frameRmse: 5 });
    /** Pixels of the sphere (those that differ from the background), their mean colour and their brightest luma. */
    const stats = (frame: Buffer): { readonly pixels: number; readonly mean: Rgb; readonly brightest: number } => {
      const background = px(frame, 1, 1);
      const sum = [0, 0, 0];
      let pixels = 0;
      let brightest = 0;
      for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
        const value = px(frame, x, y);
        if (Math.abs(value[0] - background[0]) + Math.abs(value[1] - background[1]) + Math.abs(value[2] - background[2]) < 12) continue;
        pixels += 1;
        for (let c = 0; c < 3; c += 1) sum[c]! += value[c]!;
        brightest = Math.max(brightest, (value[0] + value[1] + value[2]) / 3);
      }
      return { pixels, mean: [sum[0]! / pixels, sum[1]! / pixels, sum[2]! / pixels], brightest };
    };
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      const of = (name: string) => stats(frames[name]!);
      // Roughness: a smooth surface has a saturated highlight, a rough one has none.
      expect(of("smooth").brightest, `${backend} smooth highlight`).toBeGreaterThan(250);
      expect(of("rough").brightest, `${backend} rough highlight`).toBeLessThan(200);
      // Metalness: a metal has no diffuse reflection, so the sphere is far darker, and it keeps its highlight.
      expect(of("metal").mean[0], `${backend} metal mean`).toBeLessThan(of("smooth").mean[0] * 0.4);
      expect(of("metal").brightest, `${backend} metal highlight`).toBeGreaterThan(250);
      // Normal: pulled away from the light, the surface darkens.
      expect(of("normal").mean[0], `${backend} tilted normal mean`).toBeLessThan(of("rough").mean[0] * 0.4);
      // Emissive adds green everywhere and leaves red alone.
      expect(of("emissive").mean[1] - of("rough").mean[1], `${backend} emissive green`).toBeGreaterThan(60);
      expect(Math.abs(of("emissive").mean[0] - of("rough").mean[0]), `${backend} emissive red`).toBeLessThan(3);
      // Position: scaled to 0.6, the sphere covers 0.36 of the area.
      const ratio = of("displaced").pixels / of("rough").pixels;
      expect(ratio, `${backend} displaced area ratio`).toBeGreaterThan(0.31);
      expect(ratio, `${backend} displaced area ratio`).toBeLessThan(0.41);
      // A uniform drives a lit slot, and a runtime write changes it: 0.25 is the smooth frame, 0.95 the rough one.
      expect(of("uniform").brightest, `${backend} uniform roughness before`).toBeGreaterThan(250);
      expect(of("uniformAfter").brightest, `${backend} uniform roughness after`).toBeLessThan(200);
    }
  });

  test("a lit node material can use the functions that are rewritten for the shader graph", async ({ page }) => {
    // `both` checks every frame against the CPU value: `unlit` (the direct emitter, the shading language's own asin,
    // tanh, round ...) and `lit` (the shader graph adapter, with those functions rewritten into operations it has).
    // The reference for `lit` is the function value plus the light the same surface draws without it (`base`).
    const { webgl2, webgpu } = await both(page, server.origin, "litFunctions");
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      // The base frame is one flat value, so adding one measured pixel of it to the reference is sound.
      const base = frames.base!;
      for (const [x, y] of [[20, 20], [64, 64], [108, 108], [20, 108]] as const) {
        expect(Math.abs(px(base, x, y)[0] - px(base, 64, 64)[0]), `${backend} base frame is flat at ${x},${y}`).toBeLessThanOrEqual(1);
      }
      // And the lit frame really carries the function values: it is not the flat base.
      expect(compare(base, frames.lit!).rmse, `${backend} lit frame differs from its base`).toBeGreaterThan(40);
    }
    expect(report["litFunctions/lit"]!.referenceMaxError, "lit frame checked against the CPU value").toBeDefined();
  });

  test("a displaced node material casts the shadow of its displaced shape with castShadow, on both back ends", async ({ page }) => {
    /** The rows a shadow covers: floor pixels (bright in the `floor` frame) that are darker and not the orange caster. */
    const shadowRows = (floor: Buffer, frame: Buffer): { readonly height: number; readonly pixels: number } => {
      let top = SIZE;
      let bottom = -1;
      let pixels = 0;
      for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
        const before = px(floor, x, y);
        const now = px(frame, x, y);
        if (before[0] < 150 || now[0] > now[2] + 40 || before[0] - now[0] <= 60) continue;
        pixels += 1;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      return { height: bottom - top + 1, pixels };
    };
    // Seen from straight above with the light from the left, the shadow falls to the right of the sphere. Its height
    // on screen is the sphere's diameter: 24 px undisplaced, 1.6 times that (38 px) when the sphere is scaled by 1.6.
    for (const backend of ["webgl2", "webgpu"] as const) {
      const { frames } = await run(page, server.origin, "shadows", backend);
      const of = (name: string) => shadowRows(frames.floor!, frames[name]!);
      const plain = of("plain");
      expect(plain.pixels, `${backend} plain node material casts a shadow`).toBeGreaterThan(300);
      // A built-in material of the same shape casts a shadow of the same height.
      expect(Math.abs(plain.height - of("builtIn").height), `${backend} node shadow ${plain.height} against built-in ${of("builtIn").height}`).toBeLessThanOrEqual(3);
      // Default: the shadow keeps the undisplaced size (the behaviour before the option existed).
      expect(Math.abs(of("displacedDefault").height - plain.height), `${backend} default displaced shadow height ${of("displacedDefault").height}`).toBeLessThanOrEqual(2);
      // castShadow: true: the shadow grows with the displaced sphere, by the displacement factor.
      const casting = of("displacedCasting");
      expect(casting.height / plain.height, `${backend} displaced shadow ${casting.height} px against ${plain.height} px`).toBeGreaterThan(1.45);
      expect(casting.height / plain.height, `${backend} displaced shadow ${casting.height} px against ${plain.height} px`).toBeLessThan(1.75);
      expect(casting.pixels, `${backend} displaced shadow area`).toBeGreaterThan(plain.pixels * 1.4);
      // A lit node material already cast its displaced shadow.
      expect(of("litDisplaced").height / plain.height, `${backend} lit displaced shadow ${of("litDisplaced").height} px`).toBeGreaterThan(1.45);
      report[`shadows/${backend} shadow height in px`] = { rmse: plain.height, maxDiff: of("displacedDefault").height, pixels: casting.height, frameRmse: of("litDisplaced").height };
    }
  });

  test("a node material on an instanced mesh draws every instance on both back ends", async ({ page }) => {
    // The shrunk boxes are three 22 x 22 px squares: about 1060 interior pixels.
    const { webgl2, webgpu } = await both(page, server.origin, "instancing", { frameRmse: 2.5, minPixels: 900 });
    /** Runs of material pixels along the middle row, as [first, last] columns. */
    const runsOf = (frame: Buffer): [number, number][] => {
      const background = px(frame, 1, 1);
      const runs: [number, number][] = [];
      let start = -1;
      for (let x = 0; x < SIZE; x += 1) {
        const value = px(frame, x, 64);
        const material = Math.abs(value[0] - background[0]) + Math.abs(value[1] - background[1]) + Math.abs(value[2] - background[2]) > 12;
        if (material && start < 0) start = x;
        if (!material && start >= 0) { runs.push([start, x - 1]); start = -1; }
      }
      if (start >= 0) runs.push([start, SIZE - 1]);
      return runs;
    };
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      for (const name of ["flat", "varyings", "displaced"]) {
        // Three separate boxes: one per instance, the middle one centred on the frame.
        const runs = runsOf(frames[name]!);
        expect(runs.length, `${backend} ${name} instances on the middle row: ${JSON.stringify(runs)}`).toBe(3);
        expect(Math.abs((runs[1]![0] + runs[1]![1]) / 2 - 63.5), `${backend} ${name} middle instance centre`).toBeLessThan(2);
        expect(runs[0]![1], `${backend} ${name} left instance ends before the middle one`).toBeLessThan(runs[1]![0] - 4);
        expect(runs[2]![0], `${backend} ${name} right instance starts after the middle one`).toBeGreaterThan(runs[1]![1] + 4);
      }
      // positionNode scales each instance about its own centre: every box is narrower and stays where it was.
      const full = runsOf(frames.flat!);
      const shrunk = runsOf(frames.displaced!);
      for (let i = 0; i < 3; i += 1) {
        const width = (run: [number, number]): number => run[1] - run[0] + 1;
        expect(width(shrunk[i]!) / width(full[i]!), `${backend} instance ${i} width ratio`).toBeGreaterThan(0.5);
        expect(width(shrunk[i]!) / width(full[i]!), `${backend} instance ${i} width ratio`).toBeLessThan(0.7);
        expect(Math.abs((shrunk[i]![0] + shrunk[i]![1]) / 2 - (full[i]![0] + full[i]![1]) / 2), `${backend} instance ${i} centre`).toBeLessThan(2);
      }
    }
  });

  test("Fn, If, Loop and local variables run the same on both back ends", async ({ page }) => {
    await both(page, server.origin, "controlFlow");
  });

  test("uniforms, a node-indexed uniform array and a runtime write reach both back ends", async ({ page }) => {
    const { webgl2, webgpu } = await both(page, server.origin, "uniforms");
    for (const frames of [webgl2.frames, webgpu.frames]) {
      // After `setUniform("uFlag", false)` the select takes its white branch, so the frame saturates.
      const before = mean(frames.uniforms!, 64, 64);
      const after = mean(frames.uniformsAfter!, 64, 64);
      // Before: tint * gain = (0.1, 0.3, 0.5) plus 0.4 of the green palette entry at the centre.
      expect(Math.abs(before[0] - srgb8(0.1))).toBeLessThan(3);
      expect(Math.abs(before[1] - srgb8(0.7))).toBeLessThan(3);
      expect(after[0]).toBeGreaterThan(250);
      expect(after[2]).toBeGreaterThan(250);
    }
  });

  test("a texture node samples the same texels on both back ends", async ({ page }) => {
    const { webgl2, webgpu } = await both(page, server.origin, "textures");
    const near = (value: Rgb, target: Rgb): boolean => value.every((channel, index) => Math.abs(channel - target[index]!) < 6);
    for (const frames of [webgl2.frames, webgpu.frames]) {
      // The texture's first row is the bottom of the quad: red bottom left, green bottom right, blue top left, white top right.
      const frame = frames.sampled!;
      expect(near(mean(frame, 38, 90), [255, 0, 0]), `bottom left ${mean(frame, 38, 90)}`).toBe(true);
      expect(near(mean(frame, 90, 90), [0, 255, 0]), `bottom right ${mean(frame, 90, 90)}`).toBe(true);
      expect(near(mean(frame, 38, 38), [0, 0, 255]), `top left ${mean(frame, 38, 38)}`).toBe(true);
      expect(near(mean(frame, 90, 38), [255, 255, 255]), `top right ${mean(frame, 90, 38)}`).toBe(true);
      // uv * 0.5 keeps every fragment inside the first (red) texel.
      expect(near(mean(frames.scaled!, 64, 64), [255, 0, 0]), `scaled ${mean(frames.scaled!, 64, 64)}`).toBe(true);
    }
  });

  test("positionNode, emissiveNode, opacityNode and alphaTest behave the same on both back ends", async ({ page }) => {
    // The sheared quad has slanted edges, antialiased differently by the two rasterizers (whole-frame number only).
    const { webgl2, webgpu } = await both(page, server.origin, "outputs", { frameRmse: 4 });
    for (const frames of [webgl2.frames, webgpu.frames]) {
      // Displacement shears the quad: the top edge moves right, the bottom edge moves left.
      const displaced = frames.displaced!;
      expect(px(displaced, 122, 24)[0]).toBeGreaterThan(200);
      expect(px(displaced, 20, 24)).toEqual(px(displaced, 1, 1));
      expect(px(displaced, 6, 104)[0]).toBeGreaterThan(200);
      expect(px(displaced, 108, 104)).toEqual(px(displaced, 1, 1));
      // Emissive adds to the colour: red stays 0.2, green follows v.
      const emissive = frames.emissive!;
      expect(Math.abs(mean(emissive, 64, 64)[0] - srgb8(0.2))).toBeLessThan(3);
      expect(mean(emissive, 64, 28)[1] - mean(emissive, 64, 100)[1]).toBeGreaterThan(120);
      // The alpha test discards the left half (alpha = u < 0.5), leaving the blue background.
      const cutout = frames.cutout!;
      expect(px(cutout, 38, 64)[2]).toBeGreaterThan(245);
      expect(px(cutout, 38, 64)[0]).toBeLessThan(10);
      expect(px(cutout, 90, 64)[0]).toBeGreaterThan(245);
      // Half-opaque red: more red than the background, less than opaque red, and the two back ends agree (RMSE above).
      const blended = mean(frames.blended!, 64, 64);
      expect(blended[0]).toBeGreaterThan(150);
      expect(blended[0]).toBeLessThan(230);
    }
  });

  test("a node material sorts against other geometry by depth on both back ends", async ({ page }) => {
    // The green quad's edges fall between pixel centres and the two back ends antialias them differently (268 edge
    // pixels here, up to 137 / 255 apart), so the frame comparison is loose and the pixel assertions below decide.
    const { webgl2, webgpu } = await both(page, server.origin, "depth", { rmse: 12, frameRmse: 12 });
    const red = (value: Rgb): boolean => value[0] > 245 && value[1] < 10 && value[2] < 10;
    const green = (value: Rgb): boolean => value[0] < 10 && value[1] > 245 && value[2] < 10;
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      for (const kind of ["fragmentOnly", "ownVertex"] as const) {
        // In front of the probe the green quad covers its centre; behind it, the probe hides it completely.
        expect(green(px(frames[`${kind}Front`]!, 64, 64)), `${backend} ${kind} front centre ${px(frames[`${kind}Front`]!, 64, 64)}`).toBe(true);
        expect(red(px(frames[`${kind}Front`]!, 22, 64)), `${backend} ${kind} front edge ${px(frames[`${kind}Front`]!, 22, 64)}`).toBe(true);
        expect(red(px(frames[`${kind}Behind`]!, 64, 64)), `${backend} ${kind} behind centre ${px(frames[`${kind}Behind`]!, 64, 64)}`).toBe(true);
      }
    }
  });

  test("scene fog reaches a node material with fog: true on both back ends", async ({ page }) => {
    const { webgl2, webgpu } = await both(page, server.origin, "fog");
    for (const [backend, frames] of [["webgl2", webgl2.frames], ["webgpu", webgpu.frames]] as const) {
      const centre = (name: string): Rgb => mean(frames[name]!, 64, 64);
      // Without fog (opted out, or no fog in the scene) the quad is pure red.
      for (const name of ["optedOut", "noSceneFog"]) {
        expect(centre(name)[0], `${backend} ${name} ${centre(name)}`).toBeGreaterThan(250);
        expect(centre(name)[1], `${backend} ${name} ${centre(name)}`).toBeLessThan(5);
      }
      // With fog the white fog colour is mixed in: green and blue rise well above zero, red stays high.
      for (const name of ["plain", "ownVertex", "varyings"]) {
        expect(centre(name)[1], `${backend} ${name} ${centre(name)}`).toBeGreaterThan(60);
        expect(centre(name)[2], `${backend} ${name} ${centre(name)}`).toBeGreaterThan(60);
        expect(centre(name)[0], `${backend} ${name} ${centre(name)}`).toBeGreaterThan(200);
      }
      // `effects.fog({ density })` is exponential-squared fog: at distance 4 the factor is 1 - exp(-(0.2 * 4)^2) = 0.473,
      // so white is mixed into red by that much.
      const expected = srgb8(1 - Math.exp(-0.64));
      expect(Math.abs(centre("plain")[1] - expected), `${backend} fog amount ${centre("plain")} against ${expected.toFixed(1)}`).toBeLessThan(3);
      // The three ways of supplying the vertex stage fog identically.
      for (let c = 0; c < 3; c += 1) {
        expect(Math.abs(centre("plain")[c]! - centre("ownVertex")[c]!), `${backend} channel ${c}`).toBeLessThan(2);
        expect(Math.abs(centre("plain")[c]! - centre("varyings")[c]!), `${backend} channel ${c}`).toBeLessThan(2);
      }
    }
  });

  test("time advances on both back ends", async ({ page }) => {
    // `time` is each renderer's own wall clock, so a frame is compared with a later frame of the same back end.
    for (const backend of ["webgl2", "webgpu"] as const) {
      const { frames } = await run(page, server.origin, "time", backend);
      const first = mean(frames.clock!, 64, 64);
      const later = mean(frames.clockAfter!, 64, 64);
      expect(Math.abs(first[2] - srgb8(0.5)), `${backend} constant channel`).toBeLessThan(3);
      expect(Math.abs(later[2] - srgb8(0.5)), `${backend} constant channel`).toBeLessThan(3);
      expect(Math.abs(first[0] - later[0]) + Math.abs(first[1] - later[1]), `${backend}: ${first} then ${later}`).toBeGreaterThan(8);
    }
  });
});
