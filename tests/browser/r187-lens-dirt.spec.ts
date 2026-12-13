import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.use({ launchOptions: { args: [
  "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  "--use-gl=angle", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader"
] } });

test.describe("R187-665 lens dirt", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(backend, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.route("**/__r187_lens_dirt", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Lens dirt</title>" }));
      await page.goto(`${server.origin}/__r187_lens_dirt`);
      const result = await page.evaluate(async requested => {
        const path = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, effects, primitives, scene, texture } = await import(path) as typeof import("../../packages/engine/src/public/index");
        const pixels = new Uint8Array(40 * 40 * 4);
        for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
          const offset = (y * 40 + x) * 4;
          pixels.fill(Math.hypot(x - 19.5, y - 19.5) <= 12 ? 255 : 0, offset, offset + 3);
          pixels[offset + 3] = 255;
        }
        const dirt = texture.data({ width: 40, height: 40, data: pixels, colorSpace: "linear" });
        try {
          const samples = [];
          for (const [width, height] of [[80, 40], [40, 80]] as const) {
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            document.body.append(canvas);
            const app = createAuraApp(canvas, {
              scene: scene().background("#000000").camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1 }))
                .add(primitives.box({ name: "renderable" }).position(99, 0, 0)),
              autoStart: false, resize: false, pixelRatio: 1, strict: true,
              renderer: { qualityProfile: "production", backend: requested, allowFallback: false, shaderFailures: "throw",
                output: { toneMapping: "none", dither: false } }
            });
            try {
              await app.ready();
              if (!app.post?.addChain || !app.post.whenReady || !app.screenshotAsync) throw new Error("Post readback unavailable");
              app.post.addChain(effects.chain({ name: "lens-proof", passes: [
                effects.shaderPass({ name: "red-gaussian", insertAt: "after-tonemap", saveAs: "blurred-light", swap: false, glsl: `
                  void main() {
                    vec2 p = (v_uv - 0.5) * vec2(${width}.0, ${height}.0);
                    outColor = vec4(0.75 * exp(-dot(p, p) / 450.0), 0.0, 0.0, 1.0);
                  }` }),
                effects.pass.lensDirt({ texture: dirt, light: "blurred-light" })
              ] }));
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
              const output = ctx.getImageData(0, 0, width, height).data;
              const at = (x: number, y: number, c = 0) => output[(y * width + x) * 4 + c]!;
              const horizontal = Array.from({ length: width }, (_, x) => at(x, height / 2)).filter(v => v >= 100).length;
              const vertical = Array.from({ length: height }, (_, y) => at(width / 2, y)).filter(v => v >= 100).length;
              const diagnostics = app.diagnostics();
              samples.push({ backend: app.backend, horizontal, vertical, red: at(width / 2, height / 2),
                green: output.reduce((peak, value, index) => index % 4 === 1 ? Math.max(peak, value) : peak, 0),
                errors: diagnostics.errors, shaderFailures: diagnostics.shaderFailures ?? [] });
            } finally { await app.disposeAsync(); canvas.remove(); }
          }
          return samples;
        } finally { dirt.dispose(); }
      }, backend);
      await testInfo.attach("lens-dirt-footprint", { body: JSON.stringify(result), contentType: "application/json" });
      for (const frame of result) {
        expect(frame.backend).toBe(backend);
        expect(frame.errors).toEqual([]);
        expect(frame.shaderFailures).toEqual([]);
        expect(frame.red).toBeGreaterThan(180);
        expect(frame.green).toBe(0);
        expect(frame.horizontal).toBeGreaterThan(20);
        expect(Math.abs(frame.horizontal / frame.vertical - 1)).toBeLessThan(0.01);
      }
    });
  }
});
