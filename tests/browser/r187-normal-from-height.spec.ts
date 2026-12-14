import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.use({ launchOptions: { args: [
  "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  "--use-gl=angle", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader"
] } });

test.describe("R187-713 normal from height", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(backend, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.route("**/__r187_normals", route =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Height-derived normals</title>" }));
      await page.goto(`${server.origin}/__r187_normals`);
      const results = await page.evaluate(async requested => {
        const path = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, effects, primitives, scene, texture } =
          await import(path) as typeof import("../../packages/engine/src/public/index");
        const output = [];
        for (const [width, height] of [[11, 7], [7, 11]] as const) {
          const canvas = document.createElement("canvas");
          canvas.width = width; canvas.height = height;
          document.body.append(canvas);
          const app = createAuraApp(canvas, {
            scene: scene().background("#000000")
              .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1 }))
              .add(primitives.box({ name: "offscreen" }).position(99, 0, 0))
              .add(effects.antiAlias({ mode: "off" })),
            autoStart: false, resize: false, pixelRatio: 1, strict: true,
            renderer: { qualityProfile: "production", backend: requested, allowFallback: false, shaderFailures: "throw",
              output: { toneMapping: "none", dither: false } }
          });
          try {
            await app.ready();
            if (app.backend !== requested) throw new Error(`Unexpected backend: ${app.backend}`);
            if (!app.post?.addChain || !app.post.whenReady || !app.screenshotAsync) throw new Error("Post readback unavailable");
            for (const [fixture, handedness, border] of [
              ["flat", "y-up", "clamp"], ["x", "y-up", "clamp"], ["y", "y-up", "clamp"],
              ["y", "y-down", "clamp"], ["x", "y-up", "repeat"]
            ] as const) {
              const data = new Uint8Array(width * height * 4);
              for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                data[i] = 32 + 8 * (fixture === "x" ? x : fixture === "y" ? y : 0);
                data[i + 3] = 255;
              }
              const map = texture.data({ width, height, data, colorSpace: "linear" });
              const chain = app.post.addChain(effects.chain({ name: "r187-normals", passes: [
                effects.pass.normalFromHeight({ texture: map, scale: 20, handedness, border })
              ] }));
              try {
                await app.post.whenReady();
                await app.stepAsync(1 / 60);
                const shot = await app.screenshotAsync();
                const image = new Image();
                image.src = shot.dataUrl;
                await image.decode();
                const copy = document.createElement("canvas");
                copy.width = width; copy.height = height;
                const ctx = copy.getContext("2d")!;
                ctx.drawImage(image, 0, 0);
                const pixel = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
                const diagnostics = app.diagnostics();
                output.push({ width, height, fixture, handedness, border,
                  center: pixel(width >> 1, height >> 1), right: pixel(width - 1, height >> 1),
                  errors: diagnostics.errors, shaderFailures: diagnostics.shaderFailures ?? [] });
              } finally { chain.dispose(); map.dispose(); }
            }
          } finally { await app.disposeAsync(); canvas.remove(); }
        }
        return output;
      }, backend);
      await testInfo.attach("height-normals", { body: JSON.stringify(results), contentType: "application/json" });
      expect(results).toHaveLength(10);
      const angle = (rgba: number[], reference: number[]) => {
        expect(rgba[3]).toBe(255);
        const actual = rgba.slice(0, 3).map(value => value / 127.5 - 1);
        const dot = actual.reduce((sum, v, i) => sum + v * reference[i]!, 0);
        return Math.acos(Math.min(1, dot / (Math.hypot(...actual) * Math.hypot(...reference)))) * 180 / Math.PI;
      };
      for (const { width, fixture, handedness, border, center, right, errors, shaderFailures } of results) {
        expect(errors).toEqual([]);
        expect(shaderFailures).toEqual([]);
        const slope = -160 / 255;
        const reference = [fixture === "x" ? slope : 0, fixture === "y" ? slope * (handedness === "y-up" ? 1 : -1) : 0, 1];
        expect(angle(center, reference)).toBeLessThan(1);
        if (fixture === "x") expect(angle(right, [border === "repeat" ? -slope * (width - 1) : 0, 0, 1])).toBeLessThan(1);
      }
    });
  }
});
