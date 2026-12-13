import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-125 ${backend}: coplanar decals remain filled and do not bias the following draw`, async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const reports = await page.evaluate(async backend => {
        const path = "/packages/rendering/src/index.ts";
        const { Renderer, Geometry, UnlitMaterial, computeOrthographicCameraView, negotiateDepthConvention } =
          await import(path) as typeof import("../../packages/rendering/src");
        const size = 32;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const renderer = await Renderer.create({ backend, canvas, width: size, height: size, antialias: false, clearColor: [0, 0, 0, 1] });
        const device = renderer.device;
        const geometry = Geometry.litPlane();
        const green = new UnlitMaterial({ color: [0, 1, 0, 1], renderState: { cullMode: "none" } });
        const yellow = new UnlitMaterial({ color: [1, 1, 0, 1], renderState: { cullMode: "none" } });
        const red = new UnlitMaterial({ color: [1, 0, 0, 1], renderState: {
          cullMode: "none", depthCompareV2: "less", polygonOffset: { factor: -2, units: -4 }
        } });
        const blue = new UnlitMaterial({ color: [0, 0, 1, 1], renderState: { cullMode: "none", depthCompareV2: "less" } });
        const model = (x: number) => [0.78, 0, 0, 0, 0, 0, 1, 0, 0, -0.78, 0, 0, x, 0, 0, 1];
        const left = model(-0.48), right = model(0.48);
        try {
          if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
          const results = [];
          for (const mode of ["standard", "reversed"] as const) {
            const target = device.createRenderTarget({ width: size, height: size, depth: true,
              depthFormat: mode === "reversed" ? "depth32f" : "depth24" });
            let misses = 0, leaks = 0, interior = 0;
            try {
              const convention = negotiateDepthConvention({ mode }, { clipRange: "minus-one-to-one", reversed: true, logarithmic: false });
              const draw = async (camera: Parameters<typeof renderer.renderAsync>[1], testDecal: boolean) => {
                await renderer.renderAsync({ renderTarget: target, shadow: false, renderItems: [
                  { geometry, material: green, modelMatrix: left, renderOrder: 1 },
                  { geometry, material: yellow, modelMatrix: right, renderOrder: 2 },
                  ...(testDecal ? [
                    { geometry, material: red, modelMatrix: left, renderOrder: 3 },
                    { geometry, material: blue, modelMatrix: right, renderOrder: 4 }
                  ] : [])
                ] }, camera);
                return device.readRenderTargetPixels!({ target });
              };
              for (let frame = 0; frame < 240; frame++) {
                const angle = frame * Math.PI / 120;
                const camera = computeOrthographicCameraView({ left: -1, right: 1, bottom: -1, top: 1,
                  near: 0.1, far: 10, eye: [0.65 * Math.cos(angle), 0.65 * Math.sin(angle), 3] });
                if (mode === "reversed") {
                  for (const matrix of [camera.projectionMatrix, camera.viewProjectionMatrix])
                    for (const i of [2, 6, 10, 14]) matrix[i] = -matrix[i]!;
                }
                const input = { ...camera, depthConvention: convention };
                const baseline = await draw(input, false);
                const actual = await draw(input, true);
                for (let y = 1; y < size - 1; y++) {
                  for (let x = 1; x < size - 1; x++) {
                    const pixel = (y * size + x) * 4;
                    if (baseline[pixel + 1] !== 255) continue;
                    if (baseline[pixel] === 255) {
                      if (actual[pixel] !== 255 || actual[pixel + 1] !== 255 || actual[pixel + 2] !== 0) leaks++;
                    } else if ([-size - 1, -size, -size + 1, -1, 1, size - 1, size, size + 1].every(
                      offset => baseline[pixel + 4 * offset] === 0 && baseline[pixel + 4 * offset + 1] === 255
                    )) {
                      interior++;
                      if (actual[pixel] !== 255 || actual[pixel + 1] !== 0 || actual[pixel + 2] !== 0) misses++;
                    }
                  }
                }
              }
            } finally { target.dispose(); }
            results.push({ backend: device.kind, mode, interior, misses, leaks });
          }
          return results;
        } finally {
          renderer.dispose();
          geometry.dispose();
          for (const material of [green, yellow, red, blue]) material.dispose();
        }
      }, backend);
      await reportR187Metric(testInfo, "polygon-offset-orbit", reports);
      expect(reports.map(({ mode }) => mode)).toEqual(["standard", "reversed"]);
      for (const report of reports) {
        expect(report).toMatchObject({ backend, misses: 0, leaks: 0 });
        expect(report.interior).toBeGreaterThan(240 * 50);
      }
    } finally { await server.close(); }
  });
}
