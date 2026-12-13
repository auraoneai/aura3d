import type {} from "./r187-rgb-shift";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { referenceVibranceBytes, vibranceSwatches } from "./r187-vibrance-reference";

test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("R187-670 RGB shift and radial aberration", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(`R187-668 r187 linear vibrance on ${backend}`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const measured: number[][][] = [];
      for (const amount of [0, 0.5, 1]) {
        await page.goto(`${server.origin}/tests/browser/r187-rgb-shift.html?backend=${backend}&effect=vibrance&amount=${amount}`);
        await page.waitForFunction(() => typeof window.r187RgbShift !== "undefined");
        const receipt = await page.evaluate(() => window.r187RgbShift);
        const patches = [42, 128, 214].map(x => receipt.row.slice(x * 4, x * 4 + 4));
        await testInfo.attach(`vibrance-${amount}`, { body: JSON.stringify({ ...receipt, row: undefined, patches }), contentType: "application/json" });
        expect(receipt.backend).toBe(backend);
        expect(receipt.errors).toEqual([]);
        expect(receipt.shaderFailures).toEqual([]);
        expect(receipt.stages).toContainEqual(expect.stringContaining(".color-correction"));
        expect(patches.map(patch => patch[3])).toEqual([255, 255, 255]);
        const expected = vibranceSwatches.map(swatch => referenceVibranceBytes(swatch, amount));
        patches.forEach((patch, i) => expected[i]!.forEach((value, channel) => expect(Math.abs(patch[channel]! - value)).toBeLessThanOrEqual(1)));
        expect(patches[0]![0]).toBe(patches[0]![1]);
        expect(patches[0]![1]).toBe(patches[0]![2]);
        measured.push(patches);
      }
      for (const patch of [1, 2]) {
        expect(Math.abs(measured[2]![patch]![0]! - measured[0]![patch]![0]!)).toBeLessThanOrEqual(1);
        expect(measured[2]![patch]![1]).toBeLessThan(measured[0]![patch]![1]!);
      }
    });

    test(backend, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      for (const effect of ["shift", "radial"] as const) {
        await page.goto(`${server.origin}/tests/browser/r187-rgb-shift.html?backend=${backend}&effect=${effect}`);
        await page.waitForFunction(() => typeof window.r187RgbShift !== "undefined");
        const receipt = await page.evaluate(() => window.r187RgbShift);
        await testInfo.attach(effect, { body: JSON.stringify(receipt), contentType: "application/json" });
        expect(receipt.backend).toBe(backend);
        expect(receipt.width).toBe(256);
        expect(receipt.errors).toEqual([]);
        expect(receipt.shaderFailures).toEqual([]);
        expect(receipt.stages).toContainEqual(expect.stringContaining(effect === "shift" ? ".rgb-shift" : ".chromatic-aberration"));
        const bars = [[], [], []] as number[][];
        for (let x = 0; x < receipt.width; x++) {
          for (let c = 0; c < 3; c++) {
            const value = receipt.row[x * 4 + c]!;
            if (value >= 128) bars[c]!.push(x);
            if (effect === "radial") expect(Math.abs(value - receipt.row[(255 - x) * 4 + c]!)).toBeLessThanOrEqual(1);
          }
          expect(receipt.row[x * 4 + 1]).toBe(x >= 64 && x < 192 ? 255 : 0);
        }
        const span = (lo: number, hi: number) => Array.from({ length: hi - lo }, (_, n) => lo + n);
        expect(bars).toEqual(effect === "shift"
          ? [span(62, 190), span(64, 192), span(66, 194)]
          : [span(43, 213), span(64, 192), span(77, 179)]);
      }
    });
  }
});
