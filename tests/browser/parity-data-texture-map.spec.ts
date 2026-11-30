import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity (s11): data textures in the single channel, two channel, half-float and packed formats work as
 * the colour map of an ordinary material through the public engine entry, on WebGL2 and on WebGPU
 * (`parity-data-texture-map-harness.ts`).
 *
 * The launch flags are the ones that give this machine a working software WebGPU adapter; the WebGL2 case runs under
 * the same flags. Both renderers are software (SwiftShader): a pass is not evidence for a hardware GPU.
 * Set `PARITY_S11_OUT=<dir>` to save the raw values as JSON.
 */
test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

interface FitResult { readonly fit: string; readonly repeat?: readonly number[]; readonly offset?: readonly number[]; readonly pixels?: readonly (readonly number[])[]; readonly errors?: readonly string[]; readonly failure?: string }
interface CaseResult { readonly id: string; readonly backend: string; readonly format?: string; readonly linear: readonly number[]; readonly pixel?: readonly number[]; readonly errors?: readonly string[]; readonly failure?: string }
const srgb = (linear: number): number => Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));

async function run(page: Page, origin: string, backend: "webgl2" | "webgpu"): Promise<void> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/tests/browser/parity-data-texture-map-harness.html?backend=${backend}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S11_DATA_MAP__?: unknown }).__PARITY_S11_DATA_MAP__ !== undefined, undefined, { timeout: 240_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S11_DATA_MAP__: { status: string; error?: string; cases: CaseResult[]; fits: FitResult[]; dataUrl: { prefix: string; size: number[]; pixels: number[] }; srgbCanvas: { isNewCanvas: boolean; size: number[]; converted: number[]; source: number[] } } }).__PARITY_S11_DATA_MAP__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  const out = process.env.PARITY_S11_OUT;
  if (out) { mkdirSync(out, { recursive: true }); writeFileSync(`${out}/data-texture-map-${backend}.json`, JSON.stringify(result, null, 1)); }
  expect(result.cases.map((entry) => entry.id), "every format case is reported").toEqual(["rgba8", "r8", "rg8", "r16f", "rg16f", "rgb10a2", "r11f_g11f_b10f"]);
  for (const entry of result.cases) {
    const label = `${backend} ${entry.id}`;
    expect(entry.failure ?? "", `${label}: the case must mount and draw`).toBe("");
    expect(entry.backend, `${label}: back end`).toBe(backend);
    expect(entry.errors, `${label}: renderer errors`).toEqual([]);
    // The GPU stores the format that was asked for (r8 is not expanded to RGBA8 here).
    expect(entry.format, `${label}: stored format`).toBe(entry.id);
    const wanted = [...entry.linear.map(srgb), 255];
    wanted.forEach((value, channel) => expect(Math.abs(entry.pixel![channel]! - value), `${label}: channel ${channel} of [${entry.pixel!.join(", ")}] should be ${value}`).toBeLessThanOrEqual(3));
  }

  // texture.cover: a 4 x 1 strip (red, green, blue, white) on a square quad. Stretched, the quad's outer eighths show
  // the outer texels (red and white). Fitted with cover, only the middle quarter of the strip is shown (green and blue).
  const fit = (name: string): FitResult => {
    const entry = result.fits.find((candidate) => candidate.fit === name)!;
    expect(entry.failure ?? "", `${backend} ${name}: the case must mount and draw`).toBe("");
    expect(entry.errors, `${backend} ${name}: renderer errors`).toEqual([]);
    return entry;
  };
  const colours = (entry: FitResult): string[] => entry.pixels!.map((pixel) => pixel.slice(0, 3).join(",")).sort();
  expect(colours(fit("fill")), `${backend}: a stretched strip shows its outer texels`).toEqual(["255,0,0", "255,255,255"]);
  expect([fit("cover").repeat, fit("cover").offset], `${backend}: cover of a 4:1 image on a square`).toEqual([[0.25, 1], [0.375, 0]]);
  expect(colours(fit("cover")), `${backend}: cover crops to the middle of the strip`).toEqual(["0,0,255", "0,255,0"]);

  // texture.toDataURL: a PNG data URL that decodes back to the same pixels.
  expect(result.dataUrl.prefix, "data URL type").toBe("data:image/png;base64,");
  expect([result.dataUrl.size, result.dataUrl.pixels], "data URL decodes to the source pixels").toEqual([[2, 1], [255, 0, 0, 255, 0, 0, 255, 255]]);

  // texture.srgbToLinear on a canvas: a new canvas of the same size with linear values; the source is unchanged.
  expect([result.srgbCanvas.isNewCanvas, result.srgbCanvas.size], "a new canvas of the same size").toEqual([true, [2, 1]]);
  expect(result.srgbCanvas.converted, "sRGB 188, 128, 0 is linear 128, 55, 0").toEqual([128, 55, 0, 255]);
  expect(result.srgbCanvas.source, "the source canvas keeps its pixels").toEqual([188, 128, 0, 255]);
}

test.describe("r187 parity s11: data textures as material maps", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGL2: r8, rg8, r16f, rg16f, rgb10a2 and r11f_g11f_b10f data textures colour an unlit material", async ({ page }) => {
    test.setTimeout(300_000);
    await run(page, server.origin, "webgl2");
  });

  test("WebGPU: r8, rg8, r16f, rg16f, rgb10a2 and r11f_g11f_b10f data textures colour an unlit material", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      return gpu ? (await gpu.requestAdapter()) !== null : false;
    });
    test.skip(!adapter, "this browser returns no WebGPU adapter; the WebGPU side is then covered by the unit tests only");
    await run(page, server.origin, "webgpu");
  });
});
