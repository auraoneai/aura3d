import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";
import type {} from "./native-frame-capture-harness";

const vendor = process.env.AURA3D_WEBGPU_VENDOR?.trim().toLowerCase();
parityAdapter(true, /webgpu/i);

test.describe("WP20/24 mounted native frame capture", () => {
  let server: ExampleDevServer;
  test.setTimeout(180_000);
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server?.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(`${backend} returns linear HDR and uint32 IDs from the submitted frame`, async ({ browser, page }, testInfo) => {
      // Chromium can redact the WebGPU model. Check the primary hardware adapter
      // independently, then verify the actual context on the mounted canvas.
      if (vendor === "nvidia") {
        const cdp = await browser.newBrowserCDPSession();
        const info = await cdp.send("SystemInfo.getInfo").finally(() => cdp.detach());
        const primary = info.gpu.devices[0]!;
        await testInfo.attach("primary-adapter", { body: JSON.stringify(primary), contentType: "application/json" });
        expect(primary.vendorId).toBe(0x10de);
        expect(primary.deviceId === 0x1eb8 || /\bT4\b/i.test(primary.deviceString), JSON.stringify(primary)).toBe(true);
      }
      const failures: string[] = [];
      page.on("pageerror", error => failures.push(error.message));
      page.on("console", entry => { if (entry.type() === "error") failures.push(entry.text()); });
      await page.goto(`${server.origin}/tests/browser/native-frame-capture-harness.html`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => typeof window.__nativeFrameCapture === "function");
      const result = await page.evaluate(({ kind, physical }) => window.__nativeFrameCapture!(kind, physical), { kind: backend, physical: !!vendor });
      await testInfo.attach(`capture-${backend}`, { body: JSON.stringify(result), contentType: "application/json" });
      console.log("NATIVE_FRAME_CAPTURE", JSON.stringify({ result }));
      expect(result.backend).toBe(backend);
      if (vendor) {
        expect(result.adapter.toLowerCase()).toContain(vendor);
        expect(result.adapter).not.toMatch(/swiftshader|software|llvmpipe|fallback/i);
      }
      expect(failures).toEqual([]);
      expect(result.errors).toEqual([]);
      // A non-aligned width exercises padded rows for both WebGPU formats.
      expect([result.width, result.height]).toEqual([131, 97]);
      expect(result.frames).toHaveLength(2);
      for (const [index, frame] of result.frames.entries()) {
        const upper = index === 0 ? 0xfedcba98 : 0x12345678;
        const lower = index === 0 ? 0x12345678 : 0xfedcba98;
        expect([frame.upper.id, frame.lower.id, frame.corner]).toEqual([upper, lower, 7]);
        // A negative component distinguishes signed world space from a
        // clamped color texture or an unchanged local-space face normal.
        for (const [sample, yaw] of [[frame.upper, 0], [frame.lower, -Math.PI / 6]] as const) {
          expect(sample.normal[0]).toBeCloseTo(Math.sin(yaw), 5);
          expect(sample.normal[1]).toBeCloseTo(0, 5);
          expect(sample.normal[2]).toBeCloseTo(Math.cos(yaw), 5);
        }
        expect(Object.keys(frame.counts)).toHaveLength(3);
        expect(frame.counts[upper]).toBeGreaterThan(100);
        expect(frame.counts[lower]).toBeGreaterThan(100);
        // Exposure is 0.5 and ACES is enabled. Only pre-transfer HDR preserves
        // these emissive factors in linear space at the centers of both boxes.
        expect(frame.upper.linear[0]).toBeCloseTo(4, 1);
        expect(frame.lower.linear[2]).toBeCloseTo(2, 1);
        expect(Math.max(frame.upper.linear[1]!, frame.upper.linear[2]!, frame.lower.linear[0]!, frame.lower.linear[1]!)).toBeLessThan(0.05);
      }
    });
  }
});
