import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-070 ${backend}: nested chunks, scoped replacement and cycle diagnostics`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async (backend) => {
        const enginePath = "/packages/engine/src/public/index.ts";
        const rendererPath = "/packages/engine/src/public/renderer.ts";
        const shaderPath = "/packages/engine/src/agent-api/compiler/customMaterial.ts";
        const { camera, createAuraApp, material, primitives, scene } = await import(enginePath) as typeof import("../../packages/engine/src/public/index");
        const { registerShaderChunk } = await import(rendererPath) as typeof import("../../packages/engine/src/public/renderer");
        const { createCustomShaderMaterial, DEPTH_REMAPPED_WGSL_VERTEX } = await import(shaderPath) as typeof import("../../packages/engine/src/agent-api/compiler/customMaterial");
        const name = "r187ChunkColor";
        const color = (red: number, green: number) => backend === "webgl2"
          ? `vec4 ${name}() { return vec4(${red}.0, ${green}.0, 0.0, 1.0); }`
          : `fn ${name}() -> vec4f { return vec4f(${red}.0, ${green}.0, 0.0, 1.0); }`;
        registerShaderChunk("r187_inner", "vec4 r187ChunkColor() { return vec4(1.0, 0.0, 0.0, 1.0); }",
          "fn r187ChunkColor() -> vec4f { return vec4f(1.0, 0.0, 0.0, 1.0); }");
        registerShaderChunk("r187_outer", "#include <r187_inner>", "#include <r187_inner>");
        const include = "#include <r187_outer>";
        const stages = {
          glsl: { fragment: `${include}\nout vec4 outputColor;\nvoid main() { outputColor = ${name}(); }` },
          ...(backend === "webgpu" ? { wgsl: { vertex: DEPTH_REMAPPED_WGSL_VERTEX, fragment: `${include}\n@fragment fn fs_main() -> @location(0) vec4f { return ${name}(); }` } } : {})
        };
        const draw = async (patch?: Record<string, string>) => {
          const spec = backend === "webgpu" && patch ? { ...stages, glsl: { fragment: "out vec4 outputColor; void main() { outputColor = vec4(1.0); }" }, patch } : { ...stages, patch };
          const compiled = createCustomShaderMaterial(spec);
          const fragment = compiled.sources[backend === "webgl2" ? "glsl" : "wgsl"]!.fragment;
          compiled.dispose();
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 64;
          document.body.append(canvas);
          const app = createAuraApp(canvas, {
            autoStart: false, resize: false, pixelRatio: 1,
            renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw", output: { toneMapping: "none", dither: false } },
            scene: scene().camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }))
              .add(primitives.plane({ size: [1, 1, 1], material: material.custom(spec) }).rotate(Math.PI / 2, 0, 0))
          });
          try {
            await app.ready();
            await app.stepAsync(1 / 60);
            const blob = await app.capture?.({ type: "png-blob" });
            if (!(blob instanceof Blob)) throw new Error("Expected a PNG capture");
            const image = await createImageBitmap(blob);
            const ctx = new OffscreenCanvas(64, 64).getContext("2d");
            if (!ctx) throw new Error("Expected a 2D capture context");
            ctx.drawImage(image, 0, 0);
            image.close();
            return { backend: app.backend, pixel: Array.from(ctx.getImageData(32, 32, 1, 1).data), expansions: fragment.split(backend === "webgl2" ? "vec4 r187ChunkColor()" : "fn r187ChunkColor()").length - 1 };
          } finally {
            app.dispose();
            canvas.remove();
          }
        };
        const original = await draw();
        const replacement = await draw({ r187_inner: color(0, 1) });
        let cycle = "";
        try {
          const cycleStages = backend === "webgpu" ? { ...stages, glsl: { fragment: "out vec4 outputColor; void main() { outputColor = vec4(1.0); }" } } : stages;
          createCustomShaderMaterial({ ...cycleStages, patch: { r187_inner: include } }).dispose();
        } catch (error) {
          cycle = String(error);
        }
        return { original, replacement, cycle };
      }, backend);
      await reportR187Metric(testInfo, "shader-chunks", result);
      expect(result.original).toEqual({ backend, pixel: [255, 0, 0, 255], expansions: 1 });
      expect(result.replacement).toEqual({ backend, pixel: [0, 255, 0, 255], expansions: 1 });
      expect(result.cycle).toContain("r187_outer -> r187_inner -> r187_outer");
    } finally {
      await server.close();
    }
  });
}
