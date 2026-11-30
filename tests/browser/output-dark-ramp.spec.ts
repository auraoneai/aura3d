import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Dark linear values through the output path, on both back ends (software WebGL2 and software WebGPU, SwiftShader).
 *
 * `output: { toneMapping: "none", dither: false }` with a custom shader that writes a constant linear colour per band:
 * the byte on screen should be the sRGB encode of the linear value and nothing else.
 *
 * Known defect, recorded here and not yet fixed (parity step 3b): on WebGL2 this route draws the scene into an 8-bit
 * target (`rgba8`, chosen for `toneMapping: "none"` in `packages/engine/src/agent-api/compiler/postprocess.ts`), so the
 * linear value is rounded to 1/255 before the encode. Everything below linear 0.002 reads 0 and the dark bands are up
 * to 6 bytes off (measured 5.7). WebGPU draws the same scene into a float target and is within 1 byte everywhere.
 * WEBGL2_DARK_TOLERANCE is the measured defect, not the goal: the correct bound is 1, and it must drop to 1 with the fix.
 *
 * Prints DARK_RAMP lines with the bytes read back.
 */
const WEBGL2_DARK_TOLERANCE = 6;
/** Bands at or above this linear value are not affected by the 8-bit rounding (the encode is flat enough there). */
const DARK_BELOW = 0.02;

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

const worstError = (result: Ramp, bytes: readonly number[], pick: (linear: number) => boolean): number =>
  Math.max(0, ...result.linear.map((linear, index) => (pick(linear) ? Math.abs(bytes[index]! - srgbByte(linear)) : 0)));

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
    expect(worstError(result, result.captureBytes, () => true), "worst |byte - exact sRGB| over all bands").toBeLessThanOrEqual(1);
    // The four darkest bands are distinct from black and from each other: no rounding to 8 bits before the encode.
    expect(result.captureBytes.slice(0, 4)).toEqual([1, 2, 3, 6]);
  });

  for (const query of ["backend=webgl2&profile=production&output=none", "backend=webgl2&profile=none&quality=production&output=none", "backend=webgl2&profile=none&quality=auto&output=none"]) {
    test(`WebGL2 (${query}): bands from linear ${DARK_BELOW} up are exact; darker bands are within the recorded defect`, async ({ page }) => {
      const result = await ramp(page, server.origin, query);
      expect(result.errors).toEqual([]);
      expect(result.ready).toBe(true);
      expect(result.renderPath?.path).toBe("hdr-msaa");
      // The canvas and `app.capture()` agree: the bytes are what the page shows, not a capture artefact.
      expect(result.canvasBytes).toEqual(result.captureBytes);
      expect(worstError(result, result.canvasBytes, (linear) => linear >= DARK_BELOW), `worst error from linear ${DARK_BELOW} up`).toBeLessThanOrEqual(1);
      expect(worstError(result, result.canvasBytes, (linear) => linear < DARK_BELOW), "worst error in the dark bands (known defect; the goal is 1)").toBeLessThanOrEqual(WEBGL2_DARK_TOLERANCE);
      // Brighter linear never reads darker.
      for (let index = 1; index < result.canvasBytes.length; index += 1) expect(result.canvasBytes[index]!).toBeGreaterThanOrEqual(result.canvasBytes[index - 1]!);
    });
  }
});
