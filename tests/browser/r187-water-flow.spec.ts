import { expect, test } from "@playwright/test";
import type { DrawCommand, ShaderSources, UniformValue } from "../../packages/rendering/src/RenderDevice";
import { flowBindings, flowingWater, lowerFlowingWater } from "../../packages/rendering/src/world/water/shaders/flowingWater";
import { startExampleDevServer } from "./example-dev-server";

// Capture one row per 1/60 s sample. Use the actual lowered fragment node, isolated
// from lighting, foam and displacement. Blue encodes the row for readback orientation.
const marker = "r187.water-flow";
const sources: ShaderSources = {
  label: marker, marker,
  portableBindings: flowBindings(flowingWater),
  vertex: `#version 300 es
// ${marker}
layout(location=0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`,
  fragment: `#version 300 es
// ${marker}
precision highp float;
${lowerFlowingWater(flowingWater, "glsl")}
out vec4 color;
void main() {
  float frame = floor(gl_FragCoord.y);
  vec2 flow = a3dWaterFlow(vec2(gl_FragCoord.x / 16.0), frame / 60.0);
  color = vec4(flow * 0.5 + 0.5, frame / 255.0, 1.0);
}`,
  webgpu: {
    vertex: `/* @aura3d-bindings */
// ${marker}
@vertex fn vs_main(@location(0) p: vec2f) -> @builtin(position) vec4f { return vec4f(p, 0.0, 1.0); }`,
    fragment: `/* @aura3d-bindings */
// ${marker}
${lowerFlowingWater(flowingWater, "wgsl")}
@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let frame = floor(p.y);
  let flow = a3dWaterFlow(vec2f(p.x / 16.0), frame / 60.0);
  return vec4f(flow * 0.5 + 0.5, frame / 255.0, 1.0);
}`
  }
};

test("R187-297/298 regional flow moves opposing tracers through both phase wraps", async ({ page }, info) => {
  test.setTimeout(120_000);
  const server = await startExampleDevServer();
  try {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
    const results = await page.evaluate(async shaderSources => {
      const root = "/packages/rendering/src/";
      const { WebGL2Device, VertexFormat, Texture, TextureBinding, Sampler } = await import(root + "index.ts");
      const { WebGPUDevice } = await import(root + "webgpu.ts");
      const width = 128, height = 248;
      const results = [];
      for (const backend of ["webgl2", "webgpu"]) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const device = backend === "webgl2" ? WebGL2Device.create({ canvas, antialias: false, errorCheckMode: "strict" })
          : await WebGPUDevice.create({ canvas, requireNativeRendering: true });
        try {
          const target = device.createRenderTarget({ width, height, depth: false, format: "rgba8" });
          const shader = device.createShaderProgram(shaderSources);
          const vertexFormat = new VertexFormat([{ semantic: "position", components: 2, offset: 0, shaderName: "a_position" }]);
          const triangle = new Float32Array([-1, -1, 3, -1, -1, 3]);
          const vertexBuffer = device.createBuffer("vertex", triangle.byteLength, triangle);
          const sampler = new Sampler({ addressU: "repeat", addressV: "repeat" });
          function binding(name: string, w: number, h: number, texel: (x: number, z: number) => number[]) {
            const data = new Uint8Array(Array.from({ length: w * h }, (_, i) => texel(i % w, Math.floor(i / w))).flat());
            const texture = new Texture({ width: w, height: h, colorSpace: "linear", data });
            return new TextureBinding({ name, texture, sampler });
          }
          // Read the diagonal of a tile. Red varies only in X and green only in
          // Z, so the two peaks measure independent displacement components.
          // Half-cycle offsets align peaks. Different amplitudes expose seams.
          const normal = (layer: number) => binding("u_normal" + layer, 64, 64, (x, z) => [
            Math.round(128 + (110 - 25 * layer) * Math.cos((x + 16 * layer) * Math.PI / 16)),
            Math.round(128 + (80 + 30 * layer) * Math.cos((z + 16 * layer) * Math.PI / 16)), 255, 255
          ]);
          const uniforms = new Map<string, UniformValue>([
            ["u_flowMap", binding("u_flowMap", 8, 1, x => [x < 4 ? 255 : 0, x < 4 ? 0 : 255, 0, 255])],
            ["u_normal0", normal(0)], ["u_normal1", normal(1)],
            ["u_flowMapSize", 8], ["u_detailSize", 4], ["u_flow0", new Float32Array([-0.5, 0.5])]
          ]);
          for (const mapped of [true, false]) {
            uniforms.set("u_flow1", new Float32Array([Number(mapped), 0.5]));
            device.beginFrame(width, height);
            device.setRenderTarget(target);
            device.clear([0, 0, 0, 0]);
            const command: DrawCommand = {
              label: shaderSources.label, topology: "triangles", vertexFormat, vertexBuffer, vertexCount: 3,
              shader, uniforms,
              renderState: { depthTest: false, depthWrite: false, depthCompare: "always", cullMode: "none", blend: false }
            };
            device.draw(command);
            device.endFrame();
            const pixels: Uint8Array = await device.readRenderTarget({ target });
            const rows = Array.from({ length: height }, (_, y) => pixels.slice(y * width * 4, (y + 1) * width * 4))
              .sort((a, b) => a[2]! - b[2]!);
            if (rows.some((row, i) => row[2] !== i)) throw Error("Missing water tracer frame");
            const displacement = [16, 80].map(start => [0, 1].map(channel => {
              const peak = (frame: number) => {
                const samples = Array.from({ length: 32 }, (_, x) => rows[frame]![(start + x) * 4 + channel]!);
                return samples.indexOf(Math.max(...samples));
              };
              return peak(60) - peak(0);
            }));
            const difference = (frame: number) => rows[frame]!.reduce((sum, value, i) =>
              sum + (i % 4 < 2 ? Math.abs(value - rows[frame - 1]![i]!) : 0), 0);
            const wraps = [120, 240].map(frame => {
              const nearby = [-2, -1, 1, 2].map(i => difference(frame + i)).sort((a, b) => a - b);
              return { delta: difference(frame), median: (nearby[1]! + nearby[2]!) / 2 };
            });
            results.push({ backend, mapped, displacement, wraps });
          }
        } finally { device.dispose(); }
      }
      return results;
    }, sources);
    await info.attach("water-flow", { body: JSON.stringify(results), contentType: "application/json" });
    for (const result of results) {
      const peer = results.find(r => r.backend !== result.backend && r.mapped === result.mapped)!;
      result.displacement.forEach(([dx, dz], i) => {
        const expected = result.mapped && i === 0 ? 8 : -8;
        const other = peer.displacement[i]!;
        expect(Math.hypot(dx! - expected, dz! + expected)).toBeLessThanOrEqual(1);
        expect(Math.hypot(dx! - other[0]!, dz! - other[1]!)).toBeLessThanOrEqual(1);
      });
      for (const { delta, median } of result.wraps) {
        expect(median).toBeGreaterThan(0);
        expect(delta).toBeLessThanOrEqual(2 * median);
      }
    }
  } finally { await server.close(); }
});
