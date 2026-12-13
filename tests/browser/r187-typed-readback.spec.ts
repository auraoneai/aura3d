import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-056 ${backend}: exact typed offset readback with padded rows`, async ({ page }, testInfo) => {
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async (backend) => {
        const renderingPath = "/packages/rendering/src/index.ts";
        const { createRenderDevice, VertexFormat } = await import(renderingPath) as typeof import("../../packages/rendering/src");
        const canvas = document.createElement("canvas");
        canvas.width = 11;
        canvas.height = 7;
        const device = await createRenderDevice(backend === "webgpu" ? { backend } : { backend, canvas });
        try {
          const target = device.createRenderTarget({ width: 11, height: 7, depth: false, colorAttachments: [{ format: "r32ui" }, { format: "rg16f" }] });
          const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
          const buffer = device.createBuffer("vertex", vertices.byteLength, vertices);
          const shader = device.createShaderProgram({
            label: "r187-typed-readback",
            marker: "@aura3d-shader:r187-typed-readback",
            vertex: "#version 300 es\n// @aura3d-shader:r187-typed-readback\nin vec3 a_position;\nvoid main() { gl_Position = vec4(a_position, 1.0); }",
            fragment: `#version 300 es
// @aura3d-shader:r187-typed-readback
precision highp float;
precision highp int;
layout(location = 0) out uvec4 ids;
layout(location = 1) out vec4 hdr;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ids = uvec4(uint(1000 + p.y * 11 + p.x), 0u, 0u, 1u);
  hdr = vec4(2.0 + float(p.x) * 0.5, -1.0 - float(p.y) * 0.25, 0.0, 1.0);
}`,
            webgpu: {
              vertex: "@vertex fn vs_main(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(p, 1.0); }",
              fragment: `struct Out { @location(0) ids: vec4u, @location(1) hdr: vec4f };
@fragment fn fs_main(@builtin(position) p: vec4f) -> Out {
  let x = u32(p.x);
  let y = 6u - u32(p.y);
  return Out(vec4u(1000u + y * 11u + x, 0u, 0u, 1u), vec4f(2.0 + f32(x) * 0.5, -1.0 - f32(y) * 0.25, 0.0, 1.0));
}`
            }
          });
          try {
            device.setRenderTarget(target);
            device.beginFrame(11, 7);
            try {
              device.draw({ topology: "triangles", vertexBuffer: buffer, vertexFormat: VertexFormat.P3, vertexCount: 3, shader,
                renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" }, uniforms: new Map() });
            } finally {
              device.endFrame();
              device.setRenderTarget(null);
            }
            if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
            const options = { target, x: 2, y: 3, width: 5, height: 2 };
            return await Promise.all([0, 1].map(async (attachment) => {
              const pixels = await device.readRenderTargetPixels!({ ...options, attachment });
              const sync = device.readRenderTargetPixelsSync?.({ ...options, attachment });
              return { type: pixels.constructor.name, values: Array.from(pixels), sync: sync ? Array.from(sync) : null };
            }));
          } finally {
            shader.dispose();
            buffer.dispose();
            target.dispose();
          }
        } finally {
          device.dispose();
        }
      }, backend);
      await reportR187Metric(testInfo, "typed-readback", result);
      const ids: number[] = [], hdr: number[] = [];
      for (const y of [3, 4]) for (const x of [2, 3, 4, 5, 6]) {
        ids.push(1000 + y * 11 + x, 0, 0, 1);
        hdr.push(2 + x * 0.5, -1 - y * 0.25, 0, 1);
      }
      expect(result).toEqual([
        { type: "Uint32Array", values: ids, sync: backend === "webgl2" ? ids : null },
        { type: "Float32Array", values: hdr, sync: backend === "webgl2" ? hdr : null }
      ]);
    } finally {
      await server.close();
    }
  });
}
