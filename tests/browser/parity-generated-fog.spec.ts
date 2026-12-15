import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.describe("generated forward fog follows r187 view depth", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(`${backend} matches the linear, exponential and FogExp2 response across a wall`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      const url = `${server.origin}/__parity_generated_fog__.html`;
      await page.route(url, (route) => route.fulfill({
        contentType: "text/html", body: "<!doctype html><html><body></body></html>"
      }));
      await page.goto(url);

      const result = await page.evaluate(async (backend) => {
        const renderingPath = "/packages/rendering/src/index.ts";
        const scenePath = "/packages/scene/src/index.ts";
        const flagsPath = "/packages/engine/src/contracts/flags.ts";
        const { Geometry, PBRMaterial, Renderer, Texture, TexturedUnlitMaterial, UnlitMaterial } =
          await import(renderingPath) as typeof import("../../packages/rendering/src/index");
        const { OrthographicCamera, PerspectiveCamera } =
          await import(scenePath) as typeof import("../../packages/scene/src/index");
        const { resolveQrFlags } = await import(flagsPath) as typeof import("../../packages/engine/src/contracts/flags");
        const width = 96;
        const height = 64;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        document.body.append(canvas);
        const renderer = await Renderer.create({
          backend, canvas, width, height, antialias: false,
          clearColor: [0, 0, 0, 1],
          output: { toneMapping: "none", dithering: false },
          qrFlags: resolveQrFlags({ options: ["core", "materials", "strict"], env: {} })
        });
        const target = renderer.device.createRenderTarget({ width, height, format: "rgba8", depth: true });
        const cameras = {
          perspective: new PerspectiveCamera({ fovYRadians: 105 * Math.PI / 180, aspect: width / height, near: 0.2, far: 20 }),
          orthographic: new OrthographicCamera({ left: -9, right: 9, bottom: -6, top: 6, near: 0.2, far: 20 })
        };
        const white = new Texture({ width: 1, height: 1, format: "rgba8", data: new Uint8Array([255, 255, 255, 255]) });
        const materials = {
          optedOutTextured: new TexturedUnlitMaterial({ texture: white, fog: false }),
          unlit: new UnlitMaterial({ color: [1, 1, 1, 1] }),
          optedOut: new UnlitMaterial({ fog: false, color: [1, 1, 1, 1] }),
          standard: new PBRMaterial({ baseColor: [0, 0, 0, 1], emissiveColor: [1, 1, 1], emissiveStrength: 1 })
        };
        const wall = Geometry.litCube(1);
        // The front face is 4 units down the view axis at every sampled column.
        const modelMatrix = new Float32Array([
          20, 0, 0, 0, 0, 20, 0, 0, 0, 0, 0.02, 0, 0, 0, -1.01, 1
        ]);
        const samples: { projection: string; material: string; mode: string; color: number[] }[] = [];
        try {
          for (const [projection, camera] of Object.entries(cameras)) {
            camera.transform.setPosition(0, 0, 3);
            camera.updateCameraMatrices();
            for (const [name, material] of Object.entries(materials)) {
              for (const mode of ["none", "linear", "linear75", "uneased", "exponential", "exponential-squared", "radial"] as const) {
                const fogMode = mode === "radial" ? "exponential-squared" : mode === "linear75" || mode === "uneased" ? "linear" : mode;
                const source = {
                  renderItems: [{ geometry: wall, material, modelMatrix, label: name }],
                  renderTarget: target,
                  postprocess: false as const,
                  shadow: false as const,
                  environmentLighting: false as const,
                  environmentFog: fogMode === "none" ? false as const : {
                    mode: fogMode, color: [0, 0, 0] as const,
                    near: 1, far: mode === "linear75" ? 5 : 13, density: 0.25,
                    depth: mode === "radial" ? "radial" as const : "view" as const,
                    interpolation: mode === "uneased" ? "linear" as const : "smooth" as const
                  }
                };
                const diagnostics = await renderer.renderAsync(source, camera);
                if (diagnostics.visibleObjects !== 1 || diagnostics.drawCalls < 1 || diagnostics.lastError || diagnostics.pendingProgramDraws?.count) {
                  throw new Error(`${projection} ${name} ${mode}: ${JSON.stringify(diagnostics)}`);
                }
                renderer.device.setRenderTarget(target);
                const pixels = renderer.device.readPixelsAsync
                  ? await renderer.device.readPixelsAsync(0, 0, width, height)
                  : renderer.device.readPixels(0, 0, width, height);
                samples.push({
                  projection, material: name, mode,
                  color: [8, width / 2, width - 9].map((x) => pixels[(height / 2 * width + x) * 4]!)
                });
                renderer.device.setRenderTarget(null);
              }
            }
          }
          return { backend: renderer.device.kind, samples };
        } finally {
          for (const material of Object.values(materials)) material.dispose();
          white.dispose();
          wall.dispose();
          target.dispose();
          renderer.dispose();
        }
      }, backend);

      console.log(`GENERATED_FOG_R187 ${JSON.stringify(result)}`);
      await testInfo.attach("generated-fog-r187", { body: JSON.stringify(result), contentType: "application/json" });
      expect(result.backend).toBe(backend);
      expect(errors).toEqual([]);
      // Evaluate the r187 fog factor at view depth 4. Aura3D blends before
      // presentation encoding, so convert the resulting linear value to sRGB.
      const t = (4 - 1) / (13 - 1);
      const toSrgbByte = (linear: number) => 255 * (1.055 * linear ** (1 / 2.4) - 0.055);
      const expected = {
        none: 255,
        linear: toSrgbByte(1 - t * t * (3 - 2 * t)),
        linear75: toSrgbByte(0.15625),
        uneased: toSrgbByte(0.75),
        exponential: toSrgbByte(Math.exp(-1)),
        "exponential-squared": toSrgbByte(Math.exp(-1))
      };
      expect(result.samples).toHaveLength(56);
      for (const sample of result.samples) {
        if (sample.material.startsWith("optedOut")) {
          for (const channel of sample.color) expect(Math.abs(channel - 255)).toBeLessThanOrEqual(1);
          continue;
        }
        if (sample.mode === "radial") {
          const [left, center, right] = sample.color;
          expect(Math.abs(center! - expected["exponential-squared"])).toBeLessThanOrEqual(2);
          expect(Math.max(left!, right!)).toBeLessThan(center! - 10);
          continue;
        }
        for (const channel of sample.color) {
          const label = `${sample.projection} ${sample.material} ${sample.mode}`;
          expect(Math.abs(channel - expected[sample.mode as keyof typeof expected]), label).toBeLessThanOrEqual(2);
        }
      }
    });
  }
});
