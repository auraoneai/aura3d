import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";
import { addQuad, GltfBuilder } from "./parity-loading-gltf-fixtures";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-117 ${backend}: imported named colorWrite restores color without changing depth writes`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const server = await startExampleDevServer();
    try {
      const builder = new GltfBuilder();
      const quad = addQuad(builder, { half: 0.3 });
      const gltf = builder.build({
        scene: 0, scenes: [{ nodes: [0, 1] }],
        nodes: [{ mesh: 0, translation: [-0.45, 0, 0] }, { mesh: 1, translation: [0.45, 0, 0] }],
        meshes: [0, 1].map((material) => ({ primitives: [{ ...quad, material }] })),
        extensionsUsed: ["KHR_materials_unlit"],
        materials: ["A", "B"].map((name) => ({
          name, pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 1] }, extensions: { KHR_materials_unlit: {} }
        }))
      });
      await page.route("**/r187-masks.gltf", (route) => route.fulfill({ contentType: "model/gltf+json", body: gltf }));
      await page.goto(server.origin);
      const result = await page.evaluate(async (backend) => {
        const enginePath = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, material, model, primitives, scene } = await import(enginePath) as typeof import("../../packages/engine/src/public/index");
        const asset = model.unverifiedUrl(new URL("/r187-masks.gltf", location.href).href, { id: "r187-masks", format: "gltf", bounds: [1.5, 0.6, 1] });
        const draw = async (depthWrite: boolean) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 96;
          document.body.append(canvas);
          const app = createAuraApp(canvas, {
            autoStart: false, resize: false, pixelRatio: 1,
            renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw", output: { toneMapping: "none", dither: false } },
            scene: scene().background("#000000").camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }))
              .add(model(asset, {
                name: "masks", scaleMode: "world", renderOrder: 1, material: material.pbr({ colorWrite: false, depthWrite }),
                materialOverrides: [{ target: "A", colorWrite: true }]
              }))
              .add(primitives.plane({ name: "background-test", renderOrder: 2, size: [1.8, 1, 1.2], material: material.basic({ color: "#ff0000" }) })
                .rotate(Math.PI / 2, 0, 0).position(0, 0, -1))
          });
          try {
            await app.ready();
            const sample = async () => {
              await app.stepAsync(1 / 60);
              if (app.diagnostics().drawCalls < 3) return undefined;
              const blob = await app.capture?.({ type: "png-blob" });
              if (!(blob instanceof Blob)) throw new Error("Expected a PNG capture");
              const image = await createImageBitmap(blob);
              const ctx = new OffscreenCanvas(96, 96).getContext("2d");
              if (!ctx) throw new Error("Expected a 2D capture context");
              ctx.drawImage(image, 0, 0);
              image.close();
              return { backend: app.backend, pixels: [26, 70, 48].map((x) => Array.from(ctx.getImageData(x, 48, 1, 1).data)) };
            };
            const deadline = performance.now() + 10_000;
            do {
              const result = await sample();
              if (result) return result;
              await new Promise((resolve) => setTimeout(resolve, 50));
            } while (performance.now() < deadline);
            throw new Error("Imported model never submitted both material draws");
          } finally {
            app.dispose();
            canvas.remove();
          }
        };
        return { withDepth: await draw(true), withoutDepth: await draw(false) };
      }, backend);
      await reportR187Metric(testInfo, "model-color-write", result);
      const red = [255, 0, 0, 255];
      expect(result.withDepth).toEqual({ backend, pixels: [[0, 255, 0, 255], [0, 0, 0, 255], red] });
      expect(result.withoutDepth).toEqual({ backend, pixels: [red, red, red] });
    } finally {
      await server.close();
    }
  });
}
