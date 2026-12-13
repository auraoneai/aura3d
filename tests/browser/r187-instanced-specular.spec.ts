import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-163 ${backend}: instanced environment reflection retains IOR, tint and intensity`, async ({ page }, testInfo) => {
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async backend => {
        const path = "/packages/rendering/src/index.ts";
        const { Geometry, InstancedPBRMaterial, Renderer, computeOrthographicCameraView } =
          await import(path) as typeof import("../../packages/rendering/src");
        const size = 64;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const renderer = await Renderer.create({ backend, canvas, width: size, height: size, antialias: false, clearColor: [0, 0, 0, 1] });
        const device = renderer.device;
        const target = device.createRenderTarget({ width: size, height: size, format: "rgba16f", depth: true });
        const geometry = Geometry.litPlane();
        const camera = computeOrthographicCameraView({ left: -1, right: 1, bottom: -1, top: 1, eye: [0, 0, 8], near: 0.1, far: 10 });
        const instanceTransforms = new Float32Array([-0.45, 0.45].flatMap(x => [
          0.65, 0, 0, 0, 0, 0, 1, 0, 0, -0.65, 0, 0, x, 0, 0, 1
        ]));
        const black = [0, 0, 0] as const, white = [1, 1, 1] as const;
        const specular = async (ior: number, specularFactor: number, specularColorFactor: readonly [number, number, number], environment: boolean) => {
          const material = new InstancedPBRMaterial({ ior, specularFactor, specularColorFactor, baseColor: [0, 0, 0, 1],
            roughness: 0.27, metallic: 0, environmentIntensity: 0, renderState: { cullMode: "none" } });
          try {
            const diagnostics = await renderer.renderAsync({
              renderTarget: target, renderItems: [{ geometry, material, instanceTransforms }], collectedLights: [], shadow: { enabled: false },
              environmentLighting: environment ? { color: black, intensity: 0, proceduralMap: {
                skyColor: white, horizonColor: white, groundColor: white, specularColor: white, intensity: 1, specularIntensity: 1
              } } : false
            }, camera);
            const pixels = [];
            for (const x of [17, 46]) {
              pixels.push(Array.from(await device.readRenderTargetPixels!({ target, x, y: 32, width: 1, height: 1 })));
            }
            return { pixels, draws: diagnostics.drawCalls, instanced: diagnostics.nativeInstancedSubmissions ?? null };
          } finally { material.dispose(); }
        };
        try {
          if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
          return { backend: device.kind, full: await specular(1.5, 1, white, true),
            half: await specular(1.5, 0.5, white, true), tint: await specular(1.5, 1, [1, 0.25, 0.5], true),
            matched: await specular(1, 1, white, true), dark: await specular(1.5, 1, white, false) };
        } finally { renderer.dispose(); geometry.dispose(); target.dispose(); }
      }, backend);
      await reportR187Metric(testInfo, "instanced-environment-specular", result);
      expect(result.backend).toBe(backend);
      for (const row of [result.full, result.half, result.tint, result.matched, result.dark]) {
        expect(row.draws).toBe(1);
        if (backend === "webgpu") expect(row.instanced).toBe(1);
      }
      for (const i of [0, 1]) {
        const full = result.full.pixels[i]!;
        const half = result.half.pixels[i]!;
        const tint = result.tint.pixels[i]!;
        const matched = result.matched.pixels[i]!;
        const dark = result.dark.pixels[i]!;
        for (const [c, factor] of [1, 0.25, 0.5].entries()) {
          const signal = full[c]! - matched[c]!;
          expect(signal).toBeGreaterThan(0.001);
          expect(dark[c]).toBe(0);
          expect(Math.abs(2 * half[c]! - full[c]!)).toBeLessThanOrEqual(0.001);
          expect(Math.abs((tint[c]! - matched[c]!) / signal - factor)).toBeLessThanOrEqual(0.03);
        }
      }
    } finally { await server.close(); }
  });
}
