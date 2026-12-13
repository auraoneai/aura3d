import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Dark linear values through the output path, on both back ends (software WebGL2 and software WebGPU, SwiftShader).
 *
 * `output: { toneMapping: "none", dither: false }` with a custom shader that writes a constant linear colour per band:
 * the byte on screen should be the sRGB encode of the linear value and nothing else.
 *
 * The darkest bands detect rounding to 8 bits before the display transfer.
 */

test.use({
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
      "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"
    ]
  }
});

interface Ramp { ready: boolean; errors: string[]; backend: string; renderPath: { path?: string } | null; linear: number[]; canvasBytes: number[]; captureBytes: number[] }

const srgbByte = (linear: number): number => 255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055);

async function ramp(page: Page, origin: string, query: string): Promise<Ramp> {
  await page.goto(`${origin}/tests/browser/output-dark-ramp-harness.html?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean((window as unknown as { __DARK_RAMP__?: unknown }).__DARK_RAMP__), undefined, { timeout: 120_000 });
  const result = await page.evaluate(() => (window as unknown as { __DARK_RAMP__: Ramp }).__DARK_RAMP__);
  const exact = result.linear.map((value) => Math.round(srgbByte(value) * 10) / 10);
  console.log(`DARK_RAMP ${JSON.stringify({ query, renderPath: result.renderPath?.path, linear: result.linear, exact, canvasBytes: result.canvasBytes, captureBytes: result.captureBytes, errors: result.errors })}`);
  return result;
}

const worstError = (result: Ramp, bytes: readonly number[]): number =>
  Math.max(...result.linear.map((linear, index) => Math.abs(bytes[index]! - srgbByte(linear))));

test.describe("output path: dark linear ramp, toneMapping none", () => {
  test.setTimeout(5 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("WebGPU encodes every band within 1 byte of the exact sRGB value", async ({ page }) => {
    const result = await ramp(page, server.origin, "backend=webgpu&profile=production&output=none");
    expect(result.errors).toEqual([]);
    expect(result.ready).toBe(true);
    expect(result.captureBytes).toHaveLength(result.linear.length);
    expect(worstError(result, result.captureBytes), "worst |byte - exact sRGB| over all bands").toBeLessThanOrEqual(1);
    // The four darkest bands are distinct from black and from each other: no rounding to 8 bits before the encode.
    expect(result.captureBytes.slice(0, 4)).toEqual([1, 2, 3, 6]);
  });

  for (const query of [
    "backend=webgl2&profile=production&output=none",
    "backend=webgl2&profile=none&quality=production&output=none",
    "backend=webgl2&profile=none&quality=auto&output=none",
    "backend=webgl2&profile=production&output=none&post=fxaa"
  ]) {
    test(`WebGL2 (${query}) encodes every band within 1 byte of the exact sRGB value`, async ({ page }) => {
      const result = await ramp(page, server.origin, query);
      expect(result.errors).toEqual([]);
      expect(result.ready).toBe(true);
      expect(result.renderPath?.path).toBe("hdr-msaa");
      expect(result.canvasBytes).toHaveLength(result.linear.length);
      expect(result.canvasBytes).toEqual(result.captureBytes);
      expect(worstError(result, result.canvasBytes), "worst |byte - exact sRGB| over all bands").toBeLessThanOrEqual(1);
      expect(result.canvasBytes.slice(0, 4)).toEqual([1, 2, 3, 6]);
    });
  }
});
