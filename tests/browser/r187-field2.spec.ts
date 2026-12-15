import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";

type Replay = { capture: boolean; evict: boolean };
type Result = {
  frames: Array<{
    index: number; specials: number; submissions: number; draws: number; visible: { player: number; rival: number };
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
  const entry = `tests/browser/r187-field2-${randomUUID()}.ts`;
  test.beforeAll(async () => {
    server = await startExampleDevServer();
    // The server bundles app entries. Build the game and probe in the same
    // module graph so they share ForwardPass, Renderer and the shader cache.
    const source = await readFile("apps/showcase-iron-crown/src/main.ts", "utf8");
    expect(source).toContain("const reducedFlash = reducedMotion;");
    expect(source).toContain("appReady = true;");
    const driver = source
      .replace(/((?:from|import) ")\.(?=\.?\/)/g, "$1../../apps/showcase-iron-crown/src/.")
      .replace("const reducedFlash = reducedMotion;",
        'const reducedFlash = new URLSearchParams(location.search).has("toggleFlash") ? !reducedMotion : reducedMotion;')
      .replace("appReady = true;", "fightingGame.runtime.pause(); appReady = true;");
    await writeFile(entry, driver + `
      import { run as fieldReplay } from "./r187-field2-probe.mjs";
      window.__field2 = {
        get backend() { return app.backend; }, reducedMotion, reducedFlash,
        run(options) {
          if (fightingGame.runtime.running) throw new Error("Game loop still owns manual replay");
          state.config = { ...state.config, mode: "lab" };
          return fieldReplay({
            app, count: () => state.stats.specials,
            crops: vp => fightCrops(vp, [
              { id: "p1", position: P1.body.position },
              { id: "p2", position: CPU.body.position }
            ]),
            special() {
              combat.setActor(P1.nodeId, { meter: METER_MAX });
              snap();
              tryAttack(P1, CPU, "special");
            }
          }, options);
        }
      };`, { flag: "wx" });
  });
  test.afterAll(async () => {
    await server?.close();
    await unlink(entry);
  });
  test.beforeEach(async ({ page }) => {
    // Mirror Vite's app-local public directory for relative font imports.
    await page.route("**/showcase-iron-crown/fonts/**", route =>
      route.continue({ url: route.request().url().replace("/fonts/", "/public/fonts/") }));
  });

  if (vendor === "nvidia") test("T4 mount without instrumentation", async ({ browser, page }, info) => {
    const cdp = await browser.newBrowserCDPSession();
    const system = await cdp.send("SystemInfo.getInfo").finally(() => cdp.detach());
    const adapter = system.gpu.devices[0]!;
    await info.attach("primary-adapter", { body: JSON.stringify(adapter), contentType: "application/json" });
    expect(adapter.vendorId).toBe(0x10de);
    expect(adapter.deviceId === 0x1eb8 || /\bT4\b/i.test(adapter.deviceString)).toBe(true);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", entry => { if (entry.type() === "error") errors.push(entry.location().url + " " + entry.text()); });
    page.on("response", res => { if (res.status() >= 400) errors.push(res.status() + " " + res.url()); });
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
      // Only the instrumented replay needs to read the presented texture.
      await page.addInitScript(() => {
        const gpu = globalThis as typeof globalThis & {
          GPUCanvasContext: { prototype: { configure(config: { usage?: number }): void } };
          GPUTextureUsage: { COPY_SRC: number; RENDER_ATTACHMENT: number };
        };
        const proto = gpu.GPUCanvasContext.prototype;
        const original = proto.configure;
        proto.configure = function(config) {
          const usage = (config.usage ?? gpu.GPUTextureUsage.RENDER_ATTACHMENT) | gpu.GPUTextureUsage.COPY_SRC;
          return original.call(this, { ...config, usage });
        };
      });
      await page.emulateMedia({ reducedMotion: scenario.motion ? "reduce" : "no-preference" });
      await page.route("**/showcase-iron-crown/src/main.ts", route =>
        route.continue({ url: server.origin + "/" + entry }));
      const toggle = scenario.motion === scenario.flash ? "" : "&toggleFlash=1";
      await page.goto(server.origin + path + toggle, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.dataset.aura3dReady === "true", undefined, { timeout: 150_000 });
      expect(await page.evaluate(() => {
        const { backend, reducedMotion, reducedFlash } = window.__field2;
        return [backend, reducedMotion, reducedFlash];
      })).toEqual(["webgpu", scenario.motion, scenario.flash]);
      const { sheet, ...result } = await page.evaluate(options => window.__field2.run(options), scenario);
      console.log("F2_REPLAY", scenario.name, JSON.stringify({
        frames: result.frames.length, dark: result.frames.filter(f => Math.min(...f.lit) === 0).length,
        samples: [0, 1, 19, 20, 21, 239].map(index => {
          const frame = result.frames[index]!;
          return { ...frame, programs: frame.programs.length, reports: frame.reports.map(report => report?.count ?? 0) };
        })
      }));
      await info.attach("fighter-crops", { body: Buffer.from(sheet, "base64"), contentType: "image/png" });
      await info.attach("frame-sequence", { body: JSON.stringify(result), contentType: "application/json" });
      expect([...errors, ...result.errors]).toEqual([]);
      expect(result.frames).toHaveLength(240);
      expect(result.evicted.length > 0).toBe(scenario.evict);
      let held = 0;
      for (const frame of result.frames) {
        const message = JSON.stringify({ ...frame, programs: frame.programs.length, reports: frame.reports.map(report => report?.count ?? 0) });
        expect(frame.specials, message).toBe(frame.index < 20 ? 0 : 1);
        expect(frame.reports.length, message).toBe(1);
        expect(Math.min(...frame.lit), message).toBeGreaterThan(0);
        if (scenario.capture) expect(frame.bytes, message).toBeGreaterThan(0);
        const misses = frame.reports.filter(report => report && report.count > 0);
        if (misses.length) {
          expect(misses.every(report => report?.presentationHeld), message).toBe(true);
          expect(scenario.evict && frame.index === 20, message).toBe(true);
          held++;
          continue;
        }
        expect(frame.submissions, message).toBeGreaterThan(0);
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
