import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import type { RenderCommandState } from "../../packages/rendering/src/RenderDevice";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-034 ${backend}: stencil replacement is confined to the mask and independent of depth`, async ({ page }, testInfo) => {
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async (backend) => {
        const path = "/packages/rendering/src/index.ts";
        const { createRenderDevice, RenderTargetFormatError, VertexFormat } = await import(path) as typeof import("../../packages/rendering/src");
        const canvas = document.createElement("canvas");
        canvas.width = 8;
        canvas.height = 4;
        const device = await createRenderDevice(backend === "webgpu" ? { backend } : { backend, canvas });
        const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
        const buffer = device.createBuffer("vertex", vertices.byteLength, vertices);
        const marker = "@aura3d-shader:r187-depth-stencil";
        const shader = device.createShaderProgram({
          marker,
          label: "r187-depth-stencil",
          vertex: `#version 300 es
// ${marker}
in vec3 a_position;
uniform float u_depth;
void main() { gl_Position = vec4(a_position.xy, 2.0 * u_depth - 1.0, 1.0); }`,
          fragment: `#version 300 es
// ${marker}
precision highp float;
uniform vec4 u_color;
out vec4 color;
void main() { color = u_color; }`,
          portableBindings: [{ name: "u_depth", kind: "float" }, { name: "u_color", kind: "vec4" }],
          webgpu: {
            vertex: `/* @aura3d-bindings */
@vertex fn vs_main(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(p.xy, aura.u_depth, 1.0); }`,
            fragment: `/* @aura3d-bindings */
@fragment fn fs_main() -> @location(0) vec4f { return aura.u_color; }`
          }
        });
        const draw = (depth: number, color: readonly [number, number, number, number],
          state: Partial<RenderCommandState> = {}) => {
          const uniforms = new Map<string, number | typeof color>([["u_color", color], ["u_depth", depth]]);
          device.draw({ topology: "triangles", vertexFormat: VertexFormat.P3, vertexBuffer: buffer, vertexCount: 3, shader, uniforms,
            renderState: { depthTest: true, depthWrite: false, depthCompare: "less-equal", cullMode: "none", blend: false, ...state } });
        };
        try {
          const formats = [];
          for (const depthFormat of ["depth24-stencil8", "depth32f-stencil8"] as const) {
            let target: ReturnType<typeof device.createRenderTarget>;
            try {
              target = device.createRenderTarget({ width: 8, height: 4, depth: "texture", depthFormat });
            } catch (error) {
              if (backend === "webgpu" && depthFormat === "depth32f-stencil8" && error instanceof RenderTargetFormatError &&
                 error.requires === "depth32float-stencil8") {
                formats.push({ depthFormat, requires: error.requires });
                continue;
              }
              throw error;
            }
            try {
              device.setRenderTarget(target);
              device.beginFrame(8, 4);
              try {
                device.clear([0, 0, 0, 1]);
                draw(0.25, [1, 0, 0, 1], { depthWrite: true });
                draw(0.125, [0, 0, 0, 1], {
                  colorWrite: [false, false, false, false], scissor: { x: 2, y: 0, width: 4, height: 4 },
                  stencil: { reference: 7, depthPass: "replace" }
                });
                const stencil = { compare: "equal", reference: 7, writeMask: 0 } as const;
                draw(0.75, [0, 0, 1, 1], { stencil });
                draw(0.25, [0, 1, 0, 1], { stencil });
              } finally {
                device.endFrame();
                device.setRenderTarget(null);
              }
              if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
              formats.push({ depthFormat, row: Array.from(await device.readRenderTargetPixels({ target, x: 0, y: 2, width: 8, height: 1 })) });
            } finally { target.dispose(); }
          }
          const portal = device.createRenderTarget({ width: 8, height: 4, depth: "texture", depthFormat: "depth24-stencil8" });
          const pipelineCount = () => (shader as typeof shader & { renderPipelines?: ReadonlyMap<string, unknown> }).renderPipelines?.size ?? device.getDiagnostics().shaders;
          let portalPipelines: number[];
          let portalRow: number[];
          try {
            device.setRenderTarget(portal);
            device.beginFrame(8, 4);
            try {
              device.clear([0, 0, 0, 1]);
              const hidden = [false, false, false, false] as const;
              draw(0.25, [0, 0, 0, 1], { depthWrite: true, colorWrite: hidden });
              draw(0.125, [0, 0, 0, 1], {
                colorWrite: hidden, scissor: { x: 1, y: 0, width: 6, height: 4 },
                stencil: { reference: 1, writeMask: 1, depthPass: "replace" }
              });
              draw(0.75, [0, 0, 0, 1], {
                colorWrite: hidden, scissor: { x: 3, y: 0, width: 2, height: 4 },
                stencil: { compare: "equal", reference: 3, readMask: 1, writeMask: 2, depthFail: "replace" }
              });
              draw(0.125, [0, 0, 0, 1], { colorWrite: hidden, stencil: { reference: 7, writeMask: 0, depthPass: "replace" } });
              const paint = (reference: number, color: readonly [number, number, number, number]) =>
                draw(0.125, color, { stencil: { compare: "equal", reference, writeMask: 0 } });
              paint(1, [1, 0, 0, 1]);
              portalPipelines = [pipelineCount()];
              paint(3, [0, 1, 0, 1]);
              portalPipelines.push(pipelineCount());
            } finally {
              device.endFrame();
              device.setRenderTarget(null);
            }
            if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
            portalRow = Array.from(await device.readRenderTargetPixels({ target: portal, x: 0, y: 2, width: 8, height: 1 }));
          } finally { portal.dispose(); }
          let multisampleDepth: string;
          try {
            const target = device.createRenderTarget({ width: 8, height: 4, depth: "texture", sampleCount: 4 });
            multisampleDepth = target.depthTexture ? "sampleable" : "missing";
            target.dispose();
          } catch (error) {
            multisampleDepth = (error as { code?: string }).code ?? String(error);
          }
          return { backend: device.kind, formats, multisampleDepth, portalRow, portalPipelines };
        } finally {
          shader.dispose();
          buffer.dispose();
          device.dispose();
        }
      }, backend);
      await reportR187Metric(testInfo, "depth-stencil-mask", result);
      expect(result.backend).toBe(backend);
      expect(result.multisampleDepth).toBe(backend === "webgpu" ? "MULTISAMPLE_DEPTH_RESOLVE_UNSUPPORTED" : "sampleable");
      const expected = Array.from({ length: 8 }, (_, x) => x >= 2 && x < 6 ? [0, 255, 0, 255] : [255, 0, 0, 255]).flat();
      expect(result.formats.map(({ depthFormat }) => depthFormat)).toEqual(["depth24-stencil8", "depth32f-stencil8"]);
      for (const format of result.formats) {
        if (backend === "webgpu" && format.depthFormat === "depth32f-stencil8" && format.requires !== undefined) {
          expect(format.requires).toBe("depth32float-stencil8");
        } else {
          expect(format.row).toEqual(expected);
        }
      }
      expect(result.portalRow, "R187-127 nested portal mask").toEqual(Array.from({ length: 8 }, (_, x) =>
        x === 0 || x === 7 ? [0, 0, 0, 255] : x >= 3 && x <= 4 ? [0, 255, 0, 255] : [255, 0, 0, 255]).flat());
      expect(result.portalPipelines[0]).toBeGreaterThan(0);
      expect(result.portalPipelines[1]).toBe(result.portalPipelines[0]);
    } finally { await server.close(); }
  });
}
