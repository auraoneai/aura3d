import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-163 ${backend}: neutral IOR 1.5 gives F0 0.04 and half intensity halves F0`, async ({ page }, testInfo) => {
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async backend => {
        const renderingPath = "/packages/rendering/src/index.ts";
        const chunkPath = "/packages/rendering/src/shaders/physical/specular_ior.glsl.ts";
        const { createRenderDevice, VertexFormat } = await import(renderingPath) as typeof import("../../packages/rendering/src");
        const { A3D_PRD04_SPECULAR_IOR: chunk } = await import(chunkPath) as typeof import("../../packages/rendering/src/shaders/physical/specular_ior.glsl");
        const canvas = document.createElement("canvas");
        canvas.width = 2;
        canvas.height = 1;
        const device = await createRenderDevice(backend === "webgpu" ? { backend } : { backend, canvas });
        try {
          const target = device.createRenderTarget({ width: 2, height: 1, format: "rgba16f", depth: false });
          const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
          const buffer = device.createBuffer("vertex", vertices.byteLength, vertices);
          const marker = "@aura3d-shader:r187-specular-f0";
          const shader = device.createShaderProgram({
            marker, label: "r187-specular-f0",
            vertex: `#version 300 es\n// ${marker}\nin vec3 a_position;\nvoid main() { gl_Position = vec4(a_position, 1.0); }`,
            fragment: `#version 300 es\n// ${marker}\nprecision highp float;
${chunk.glsl}
out vec4 result;
void main() {
  float intensity = gl_FragCoord.x < 1.0 ? 1.0 : 0.5;
  result = vec4(a3dPrd04SpecIorSpecularColor(1.5, vec3(1.0), intensity), 1.0);
}`,
            webgpu: {
              vertex: "@vertex fn vs_main(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(p, 1.0); }",
              fragment: `${chunk.wgsl}
@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let intensity = select(0.5, 1.0, p.x < 1.0);
  return vec4f(a3dPrd04SpecIorSpecularColor(1.5, vec3f(1.0), intensity), 1.0);
}`
            }
          });
          try {
            device.setRenderTarget(target);
            device.beginFrame(2, 1);
            try {
              device.draw({ topology: "triangles", vertexFormat: VertexFormat.P3, vertexBuffer: buffer, vertexCount: 3, shader,
                renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" } });
            } finally {
              device.endFrame();
              device.setRenderTarget(null);
            }
            if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
            return { backend: device.kind, pixels: Array.from(await device.readRenderTargetPixels({ target })) };
          } finally { shader.dispose(); buffer.dispose(); target.dispose(); }
        } finally { device.dispose(); }
      }, backend);
      await reportR187Metric(testInfo, "specular-f0", result);
      expect(result.backend).toBe(backend);
      expect(result.pixels).toHaveLength(8);
      for (let channel = 0; channel < 3; channel++) {
        expect(Math.abs(result.pixels[channel]! - 0.04)).toBeLessThanOrEqual(0.001);
        expect(result.pixels[channel + 4]! * 2).toBe(result.pixels[channel]);
      }
    } finally { await server.close(); }
  });
}
