import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.use({ launchOptions: { args: [
  "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  "--use-gl=angle", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader"
] } });

test.describe("R187-673 display vignette", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(backend, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.route("**/__r187_vignette", route =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Vignette</title>" }));
      await page.goto(`${server.origin}/__r187_vignette`);
      const results = await page.evaluate(async requested => {
        const api = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, effects, primitives, scene } = await import(api) as typeof import("../../packages/engine/src/public/index");
        async function sample(width: number, height: number, intensity: number, aa: "off" | "fxaa") {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          document.body.append(canvas);
          const app = createAuraApp(canvas, {
            scene: scene().background("#808080")
              .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1 }))
              .add(primitives.box({ name: "offscreen" }).position(99, 0, 0))
              .add(effects.antiAlias({ mode: aa }))
              .add(effects.vignette({ intensity, roundness: 1, smoothness: 1, color: "#4080bf" })),
            autoStart: false, resize: false, pixelRatio: 1, strict: true,
            renderer: { qualityProfile: "production", backend: requested, allowFallback: false, shaderFailures: "throw",
              output: { toneMapping: "none", dither: false } },
            qualityRebuild: { flags: ["post"] }
          });
          try {
            await app.ready();
            if (!app.screenshotAsync) throw new Error("Post readback unavailable");
            await app.stepAsync(1 / 60);
            const shot = await app.screenshotAsync();
            const image = new Image();
            image.src = shot.dataUrl;
            await image.decode();
            const copy = document.createElement("canvas");
            copy.width = width;
            copy.height = height;
            const ctx = copy.getContext("2d")!;
            ctx.drawImage(image, 0, 0);
            const diagnostics = app.diagnostics();
            const x = Math.floor(width / 2), y = Math.floor(height / 2);
            const pixel = (px: number, py: number) => [...ctx.getImageData(px, py, 1, 1).data].slice(0, 3);
            return { backend: app.backend, errors: diagnostics.errors, shaderFailures: diagnostics.shaderFailures ?? [],
              size: [shot.width, shot.height], center: pixel(x, y),
              horizontal: [8, 16, 24].map(r => pixel(x + r, y)),
              vertical: [8, 16, 24].map(r => pixel(x, y + r)) };
          } finally { await app.disposeAsync(); canvas.remove(); }
        }
        const frames = [];
        for (const [width, height] of [[129, 65], [65, 129]] as const) {
          frames.push({ size: [width, height], base: await sample(width, height, 0, "off"),
            vignette: await sample(width, height, 1, "off"), fxaa: await sample(width, height, 1, "fxaa") });
        }
        return frames;
      }, backend);
      await testInfo.attach("vignette-radial-profile", { body: JSON.stringify(results), contentType: "application/json" });
      for (const { size, base, vignette, fxaa } of results) {
        for (const frame of [base, vignette, fxaa]) {
          expect(frame.backend).toBe(backend);
          expect(frame.size).toEqual(size);
          expect(frame.errors).toEqual([]);
          expect(frame.shaderFailures).toEqual([]);
        }
        for (const [channel, center] of base.center.entries()) {
          expect(center).toBeGreaterThan(0);
          expect(vignette.center[channel]).toBe(center);
          expect(Math.abs(fxaa.center[channel]! - center)).toBeLessThanOrEqual(2);
          let previous = center;
          for (const [i, sample] of vignette.horizontal.entries()) {
            expect(sample[channel]).toBeLessThan(previous);
            expect(Math.abs(sample[channel]! - vignette.vertical[i]![channel]!)).toBeLessThanOrEqual(2);
            expect(Math.abs(sample[channel]! - fxaa.horizontal[i]![channel]!)).toBeLessThanOrEqual(2);
            expect(Math.abs(vignette.vertical[i]![channel]! - fxaa.vertical[i]![channel]!)).toBeLessThanOrEqual(2);
            previous = sample[channel]!;
          }
        }
      }
    });
  }
});
