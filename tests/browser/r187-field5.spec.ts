import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";
import type {} from "./r187-field5";

parityAdapter(true, /webgpu/i);
const vendor = process.env.AURA3D_WEBGPU_VENDOR?.trim().toLowerCase();
let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });
test.setTimeout(180_000);

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`F5 ${backend} split road follows sun and both local shadows during a camera pan`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", entry => { if (entry.type() === "error") errors.push(entry.text()); });
    await page.goto(`${server.origin}/tests/browser/r187-field5.html?a3d-cold-start-look=0`);
    await page.waitForFunction(() => typeof window.__field5 === "function");
    const report = await page.evaluate(kind => window.__field5(kind), backend);
    await info.attach(`split-road-${backend}`, { body: JSON.stringify(report), contentType: "application/json" });
    expect(errors).toEqual([]);
    expect(report.diagnostics).toHaveLength(18);
    for (const frame of report.diagnostics) {
      if (vendor) {
        expect(frame.adapter.toLowerCase()).toContain(vendor);
        expect(frame.adapter).not.toMatch(/swiftshader|software|llvmpipe|fallback/i);
      }
      expect(frame.errors).toEqual([]);
      if (frame.mode === "clear") continue;
      expect(frame.dropped).toEqual([]);
      expect(frame.locals).toBe(2);
      expect(frame.blockers > 0).toBe(frame.mode === "pcss" || frame.mode === "near");
    }
    expect(report.frames).toHaveLength(3);
    const starts = report.frames.map(frame => frame.rows[0]!.traces[0]!.x);
    expect(starts[0]! - starts[2]!).toBeGreaterThan(18);
    for (const frame of report.frames) {
      expect(frame.rows).toHaveLength(12);
      for (const row of frame.rows) {
        const label = `${frame.x} ${row.family} ${row.light}`;
        expect.soft(row.missing, label).toBe(0);
        expect.soft(row.displacement, label).toBeLessThanOrEqual(1);
        expect.soft(row.maxError, label).toBeLessThanOrEqual(0.02);
        if (row.light === "sun") {
          expect.soft(row.filterDelta, label).toBeGreaterThan(0.02);
          expect.soft(row.width, label).toBeGreaterThan(row.nearWidth + 0.5);
        } else expect.soft(row.filterDelta, label).toBeLessThanOrEqual(0.02);
      }
    }
  });
}
