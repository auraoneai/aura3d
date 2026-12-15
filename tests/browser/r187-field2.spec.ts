import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";

type Replay = { capture: boolean; evict: boolean };
type Result = {
  frames: Array<{
    index: number; specials: number; draws: number; visible: { player: number; rival: number };
    lit: [number, number]; programs: string[]; reports: Array<null | { count: number; presentationHeld?: boolean }>; bytes?: number;
  }>;
  sheet: string;
  evicted: string[];
  errors: string[];
};
declare global {
  interface Window {
    __field2: { backend: string; reducedFlash: boolean; reducedMotion: boolean; run(options: Replay): Promise<Result> };
  }
}

const vendor = process.env.AURA3D_WEBGPU_VENDOR?.trim().toLowerCase();
const path = "/apps/showcase-iron-crown/?backend=webgpu&warm=1";
parityAdapter(false);
test.describe("F2 Iron Crown WebGPU", () => {
  test.skip(!vendor, "Requires AURA3D_WEBGPU_VENDOR and a physical WebGPU adapter");
  test.setTimeout(360_000);
  test.use({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server?.close(); });

  if (vendor === "nvidia") test("T4 mount without instrumentation", async ({ browser, page }, info) => {
    const cdp = await browser.newBrowserCDPSession();
    const system = await cdp.send("SystemInfo.getInfo").finally(() => cdp.detach());
    const adapter = system.gpu.devices[0]!;
    await info.attach("primary-adapter", { body: JSON.stringify(adapter), contentType: "application/json" });
    expect(adapter.vendorId).toBe(0x10de);
    expect(adapter.deviceId === 0x1eb8 || /\bT4\b/i.test(adapter.deviceString)).toBe(true);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", entry => { if (entry.type() === "error") errors.push(entry.text()); });
    try {
      await page.goto(server.origin + path, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.dataset.aura3dReady === "true", undefined, { timeout: 150_000 });
      expect(await page.evaluate(() => Array.from(document.querySelectorAll("canvas")).some(canvas => {
        const context = canvas.getContext("webgpu") as unknown as { getConfiguration(): { device: unknown } | null } | null;
        return canvas.clientWidth && canvas.clientHeight && !!context?.getConfiguration()?.device;
      }))).toBe(true);
    } finally {
      await info.attach("mount-errors", { body: errors.join("\n"), contentType: "text/plain" });
    }
    expect(errors).toEqual([]);
  });

  for (const scenario of [
    { name: "warm", motion: false, flash: false, evict: false, capture: false },
    { name: "eviction", motion: false, flash: false, evict: true, capture: false },
    { name: "reduced motion", motion: true, flash: false, evict: false, capture: false },
    { name: "reduced flash", motion: false, flash: true, evict: false, capture: false },
    { name: "both reduced", motion: true, flash: true, evict: false, capture: false },
    { name: "concurrent capture", motion: false, flash: false, evict: false, capture: true }
  ]) {
    test(`first special keeps both fighters visible for 240 frames — ${scenario.name}`, async ({ page }, info) => {
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.emulateMedia({ reducedMotion: scenario.motion ? "reduce" : "no-preference" });
      // Only the served test response gets a driver. Keep the shipped preference
      // for matched cases, decoupling flash only for the two cross-cases.
      await page.route("**/showcase-iron-crown/src/main.ts", async route => {
        const response = await route.fetch();
        let source = await response.text();
        if (scenario.motion !== scenario.flash) {
          source = source.replace("const reducedFlash = reducedMotion;", `const reducedFlash = ${scenario.flash};`);
        }
        expect(source).toContain("appReady = true;");
        source = source.replace("appReady = true;", "app.pause(); appReady = true;");
        await route.fulfill({ response, body: source + `
          import { run as fieldReplay } from "/tests/browser/r187-field2-probe.mjs";
          window.__field2 = {
            get backend() { return app.backend; }, reducedMotion, reducedFlash,
            run(options) {
              state.config = { ...state.config, mode: "lab" };
              return fieldReplay({
                app, count: () => state.stats.specials,
                special() {
                  combat.setActor(P1.nodeId, { meter: METER_MAX });
                  snap();
                  tryAttack(P1, CPU, "special");
                }
              }, options);
            }
          };` });
      });
      await page.goto(server.origin + path, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.dataset.aura3dReady === "true", undefined, { timeout: 150_000 });
      expect(await page.evaluate(() => {
        const { backend, reducedMotion, reducedFlash } = window.__field2;
        return [backend, reducedMotion, reducedFlash];
      })).toEqual(["webgpu", scenario.motion, scenario.flash]);
      const { sheet, ...result } = await page.evaluate(options => window.__field2.run(options), scenario);
      await info.attach("fighter-crops", { body: Buffer.from(sheet, "base64"), contentType: "image/png" });
      await info.attach("frame-sequence", { body: JSON.stringify(result), contentType: "application/json" });
      expect([...errors, ...result.errors]).toEqual([]);
      expect(result.frames).toHaveLength(240);
      expect(result.evicted.length > 0).toBe(scenario.evict);
      let held = 0;
      for (const frame of result.frames) {
        const message = JSON.stringify(frame);
        expect(frame.specials, message).toBe(frame.index < 20 ? 0 : 1);
        expect(frame.reports.length, message).toBeGreaterThan(0);
        expect(Math.min(...frame.lit), message).toBeGreaterThan(0);
        if (scenario.capture) expect(frame.bytes, message).toBeGreaterThan(0);
        const misses = frame.reports.filter(report => report && report.count > 0);
        if (misses.length) {
          expect(misses.every(report => report?.presentationHeld), message).toBe(true);
          expect(scenario.evict && frame.index === 20, message).toBe(true);
          held++;
          continue;
        }
        expect(frame.programs.length, message).toBeGreaterThan(0);
        expect(frame.visible.player, message).toBeGreaterThan(0);
        expect(frame.visible.rival, message).toBeGreaterThan(0);
      }
      expect(held).toBeLessThanOrEqual(scenario.evict ? 1 : 0);
      if (scenario.evict) {
        const restored = result.frames.slice(20).flatMap(frame => frame.programs);
        expect(restored.some(key => result.evicted.includes(key))).toBe(true);
      }
    });
  }
});
