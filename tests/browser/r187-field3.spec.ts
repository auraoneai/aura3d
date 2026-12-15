import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";
import type { Tier } from "./r187-field3-harness";

parityAdapter(true, /webgpu/i);
const tiers = {
  hard: { filter: "hard", taps: 1, blockerTaps: 0 },
  fixed: { filter: "pcf", taps: 9, blockerTaps: 0 },
  balanced: { filter: "pcss", taps: 20, blockerTaps: 8 },
  quality: { filter: "pcss", taps: 48, blockerTaps: 16 }
} as const;

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });

for (const backend of ["webgl2", "webgpu"] as const) {
  for (const count of [1, 2, 4]) {
    test(`F3 ${backend} ${count} shadowed lights at equal blocker coverage`, async ({ page }, info) => {
      test.setTimeout(300_000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(`${server.origin}/tests/browser/r187-field3-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!window.__field3, undefined, { timeout: 120_000 });

      const measure = async (tier: Tier) => {
        const { png, ...row } = await page.evaluate(
          ({ backend, count, tier }) => window.__field3(backend, count, tier), { backend, count, tier });
        await info.attach(`${backend}-${count}-${tier}.png`, { body: Buffer.from(png, "base64"), contentType: "image/png" });
        console.log("F3_SHADOWS", JSON.stringify(row));
        expect.soft(row.backend).toBe(backend);
        if (backend === "webgl2" && process.env.AURA3D_WEBGPU_VENDOR) {
          expect.soft(row.renderer?.toLowerCase()).toContain(process.env.AURA3D_WEBGPU_VENDOR.toLowerCase());
          expect.soft(row.renderer).not.toMatch(/swiftshader|software|llvmpipe/i);
        }
        expect.soft(row.errors).toEqual([]);
        expect.soft(row.dropped).toEqual([]);
        expect.soft(row.localShadowLights).toBe(count - 1);
        expect.soft(row.shadows).toHaveLength(count);
        expect.soft(row.shadows.find(s => s.light === "sun")).toMatchObject({ ...tiers[tier], sampled: true });
        for (let i = 0; i < count - 1; ++i) {
          expect.soft(row.shadows.find(s => s.light === `local-${i}`)).toMatchObject({ filter: "pcf", taps: 9, sampled: true });
        }
        expect.soft(row.drawCalls).toBeGreaterThan(0);
        expect.soft(row.stepMs?.samples).toBe(40);
        if (process.env.AURA3D_WEBGPU_VENDOR) {
          expect.soft(row.textureBytes).toBeGreaterThan(0);
          expect.soft(row.cpuMs?.p95 ?? 0).toBeGreaterThan(0);
          expect.soft(row.gpuMs?.p95 ?? 0, row.gpuReason ?? tier).toBeGreaterThan(0);
        }
        expect.soft(row.temporalEdgeErrorPx).toBeLessThanOrEqual(1);
        return row;
      };

      // Keep the wall sweep separate from the 720p B04 exterior frame budget.
      const hard = await measure("hard");
      const fixed = await measure("fixed");
      const balanced = await measure("balanced");
      const quality = await measure("quality");
      const widthErrorsPx = balanced.widths.map((width, i) => Math.abs(width - quality.widths[i]!));
      await info.attach(`f3-${backend}-${count}.json`, {
        body: JSON.stringify({ hard, fixed, balanced, quality, widthErrorsPx }, null, 2),
        contentType: "application/json"
      });
      expect(errors).toEqual([]);
      expect(Math.max(...fixed.widths) - Math.min(...fixed.widths)).toBeLessThanOrEqual(1);
      for (const row of [balanced, quality]) {
        expect(row.drawCalls).toBe(fixed.drawCalls);
        for (let i = 1; i < row.widths.length; ++i) {
          expect(row.widths[i - 1]!, `${row.tier} shadow must narrow toward the wall`).toBeGreaterThan(row.widths[i]!);
        }
      }
      expect(Math.max(...widthErrorsPx), `20 vs 48 tap errors at ${quality.columns}: ${widthErrorsPx}`).toBeLessThanOrEqual(1);
    });
  }
}
