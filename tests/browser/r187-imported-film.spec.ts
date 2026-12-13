import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";
import { addQuad, GltfBuilder, NEAREST_REPEAT, solidPng } from "./parity-loading-gltf-fixtures";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-161 ${backend}: imported film thickness follows green through the material pipeline`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const server = await startExampleDevServer();
    try {
      const variants = [
        { range: [100, 400], texel: [255, 0, 255, 255] },
        { range: [100, 400], texel: [0, 128, 255, 255] },
        { range: [100, 400], texel: [0, 255, 0, 255] },
        { range: [100, 100] },
        { range: [100 + 300 * 128 / 255, 100 + 300 * 128 / 255] },
        { range: [400, 400] },
        { range: [100, 400], texel: [0, 255, 0, 255], strength: 0 },
        { range: [0, 0], bare: true }
      ] as const;
      for (const [i, variant] of variants.entries()) {
        const builder = new GltfBuilder();
        const quad = addQuad(builder, { half: 0.7 });
        const image = "texel" in variant ? builder.image(solidPng(variant.texel), "image/png") : undefined;
        const gltf = builder.build({
          scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
          meshes: [{ primitives: [{ ...quad, material: 0 }] }],
          ...(image === undefined ? {} : { samplers: [NEAREST_REPEAT], textures: [{ sampler: 0, source: image }] }),
          ...("bare" in variant ? {} : { extensionsUsed: ["KHR_materials_iridescence"] }),
          materials: [{
            pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 0.38 },
            ...("bare" in variant ? {} : { extensions: { KHR_materials_iridescence: {
              iridescenceFactor: "strength" in variant ? variant.strength : 1,
              iridescenceIor: 1.3,
              iridescenceThicknessMinimum: variant.range[0], iridescenceThicknessMaximum: variant.range[1],
              ...(image === undefined ? {} : { iridescenceThicknessTexture: { index: 0 } })
            } } })
          }]
        });
        await page.route(`**/r187-film-${i}.gltf`, route => route.fulfill({ contentType: "model/gltf+json", body: gltf }));
      }
      await page.goto(`${server.origin}?a3d-cold-start-look=0`);
      const result = await page.evaluate(async ({ backend, count }) => {
        const path = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, lights, model, scene } =
          await import(path) as typeof import("../../packages/engine/src/public/index");
        const results = [];
        for (let i = 0; i < count; i++) {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 32;
          document.body.append(canvas);
          const url = new URL(`/r187-film-${i}.gltf`, location.href).href;
          const asset = model.unverifiedUrl(url, { id: `r187-film-${i}`, format: "gltf", bounds: [1.4, 1.4, 0.01] });
          const app = createAuraApp(canvas, {
            autoStart: false, resize: false, pixelRatio: 1,
            qualityRebuild: { flags: { A3D_QR_MATERIALS: true } },
            renderer: { backend, allowFallback: false, shaderFailures: "throw", output: { toneMapping: "none", dither: false } },
            scene: scene().background("#000000")
              .camera(camera.orthographic({ position: [0, 0, 4], target: [0, 0, 0], orthographicSize: 1 }))
              .add(lights.directional({ position: [0, 0, 4], target: [0, 0, 0], intensity: 0.5 }))
              .add(model(asset, { scaleMode: "world" }).runtime({ id: "film" }))
          });
          try {
            await app.ready();
            const node = app.nodes.require("film");
            const deadline = performance.now() + 15_000;
            do {
              await app.stepAsync(1 / 60);
              if (node.importedAssetEvidence() && app.diagnostics().drawCalls > 0) break;
              if (performance.now() >= deadline) throw new Error(`Film variant ${i} did not submit imported geometry`);
              await new Promise(resolve => setTimeout(resolve, 30));
            } while (true);
            await app.stepAsync(1 / 60);
            const bitmap = await app.capture?.({ type: "image-bitmap" });
            if (!(bitmap instanceof ImageBitmap)) throw new Error("Expected film capture");
            try {
              const ctx = new OffscreenCanvas(32, 32).getContext("2d");
              if (!ctx) throw new Error("Expected capture context");
              ctx.drawImage(bitmap, 0, 0);
              results.push({ backend: app.backend, pixel: Array.from(ctx.getImageData(16, 16, 1, 1).data) });
            } finally { bitmap.close(); }
          } finally { await app.disposeAsync(); canvas.remove(); }
        }
        return results;
      }, { backend, count: variants.length });
      await reportR187Metric(testInfo, "imported-thickness", result);
      expect(result.map(row => row.backend)).toEqual(variants.map(() => backend));
      const colorDelta = (a: number, b: number) =>
        Math.max(...result[a]!.pixel.slice(0, 3).map((value, c) => Math.abs(value - result[b]!.pixel[c]!)));
      for (const i of [0, 1, 2]) expect(colorDelta(i, i + 3)).toBeLessThanOrEqual(1);
      expect(colorDelta(3, 4)).toBeGreaterThan(3);
      expect(colorDelta(4, 5)).toBeGreaterThan(3);
      expect(result[6]!.pixel).toEqual(result[7]!.pixel);
    } finally { await server.close(); }
  });
}
