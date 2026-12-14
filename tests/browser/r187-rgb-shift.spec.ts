import type {} from "./r187-rgb-shift";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { referenceVibranceBytes, vibranceSwatches } from "./r187-vibrance-reference";
import { referenceRcas, sharpenRamp } from "./r187-sharpen-reference";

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

    test(`R187-671 adaptive sharpening on ${backend}`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const source = (x: number) => {
        if (x === 144) return [255, 0, 0, 0];
        if (x >= 128) return [77, 102, 128, 255];
        if (x >= 115) return [0, 0, 255, 255];
        if (x >= 100) return [255, 0, 0, 255];
        const v = sharpenRamp[Math.min(7, Math.max(0, x - 80))]!;
        return [v, v, v, 255];
      };
      for (const amount of [0.2, 2]) {
        await page.goto(`${server.origin}/tests/browser/r187-rgb-shift.html?backend=${backend}&effect=adaptive-sharpen&amount=${amount}`);
        await page.waitForFunction(() => typeof window.r187RgbShift !== "undefined");
        const receipt = await page.evaluate(() => window.r187RgbShift);
        await testInfo.attach(`adaptive-sharpen-${amount}`, { body: JSON.stringify(receipt), contentType: "application/json" });
        expect(receipt.backend).toBe(backend);
        expect(receipt.errors).toEqual([]);
        expect(receipt.shaderFailures).toEqual([]);
        expect(receipt.stages).toContainEqual(expect.stringContaining(".sharpen"));
        for (const x of [81, 82, 83, 84, 85, 114, 115, 143, 145]) {
          const c = source(x);
          const reference = referenceRcas(c, [c, source(x - 1), source(x + 1), c], amount);
          reference.rgb.forEach((v, i) => expect(Math.abs(receipt.row[x * 4 + i]! - v)).toBeLessThanOrEqual(2));
        }
        if (amount === 0.2) {
          expect(Math.abs(receipt.row[83 * 4]! - source(83)[0]!)).toBeGreaterThan(1);
          expect(receipt.row[114 * 4]).toBe(255);
        }
      }
    });
  }
});
