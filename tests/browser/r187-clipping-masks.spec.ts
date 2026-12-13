import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import type { ClippingGroupInput, RenderItem } from "../../packages/rendering/src";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-050 / R187-116 ${backend}: animated forward, camera depth and shadow masks agree`, async ({ page }, testInfo) => {
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const report = await page.evaluate(async backend => {
        const path = "/packages/rendering/src/index.ts";
        const { DepthPass, Geometry, Renderer, UnlitMaterial, VertexFormat } =
          await import(path) as typeof import("../../packages/rendering/src");
        const size = 32;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const renderer = await Renderer.create({ backend, canvas, width: size, height: size, antialias: false, clearColor: [0, 0, 0, 1] });
        const device = renderer.device;
        const geometry = Geometry.litPlane();
        const material = new UnlitMaterial({ color: [1, 0, 0, 1], renderState: { cullMode: "none" } });
        const target = device.createRenderTarget({ width: size, height: size, depth: true });
        const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
        const buffer = device.createBuffer("vertex", vertices.byteLength, vertices);
        const marker = "@aura3d-shader:r187-clipping-witness";
        const shader = device.createShaderProgram({
          marker, label: "r187-clipping-witness",
          vertex: `#version 300 es\n// ${marker}\nin vec3 a_position;\nvoid main() { gl_Position = vec4(a_position.xy, 0.75, 1.0); }`,
          fragment: `#version 300 es\n// ${marker}\nprecision highp float;\nout vec4 color;\nvoid main() { color = vec4(1.0); }`,
          webgpu: {
            vertex: "@vertex fn vs_main(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(p.xy, 0.875, 1.0); }",
            fragment: "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }"
          }
        });
        try {
          if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
          const mask = async (depth: boolean) => {
            const pixels = await device.readRenderTargetPixels!({ target });
            return Array.from({ length: size * size }, (_, i) => depth ? pixels[i * 4] === 0 : pixels[i * 4] === 255);
          };
          const drawDepth = async (item: RenderItem & { materialClipping: ClippingGroupInput },
            clippingPass: "depth" | "shadow", clipShadows: boolean, globalClipping: ClippingGroupInput) => {
            device.setRenderTarget(target);
            device.beginFrame(size, size);
            try {
              device.clear([0, 0, 0, 1]);
              new DepthPass({ casters: [{ ...item, materialClipping: { ...item.materialClipping, clipShadows } }],
                globalClipping: { ...globalClipping, clipShadows }, clippingPass }).execute({ device, width: size, height: size });
              device.draw({ topology: "triangles", vertexFormat: VertexFormat.P3, vertexBuffer: buffer, vertexCount: 3, shader,
                renderState: { depthTest: true, depthWrite: false, cullMode: "none", blend: false, depthCompare: "less-equal" } });
            } finally { device.endFrame(); device.setRenderTarget(null); }
            return mask(true);
          };
          const near = (m: boolean[], index: number) => {
            const x = index % size, y = Math.floor(index / size);
            return [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => {
              const xx = x + dx!, yy = y + dy!;
              return xx >= 0 && xx < size && yy >= 0 && yy < size && m[yy * size + xx];
            });
          };
          const orphanCount = (a: boolean[], b: boolean[]) => a.filter((covered, i) => covered && !b[i] && !near(b, i)).length;
          const frames = [];
          for (const angle of [0, 0.28, 0.59, 0.88]) {
            const c = Math.cos(angle), s = Math.sin(angle);
            const item = { geometry, material, modelMatrix: [c, s, 0, 0, 0, 0, 1, 0, s, -c, 0, 0, 0, 0, 0, 1],
              materialClipping: { planes: [[1, 0, 0, -0.18 * s]] as const, space: "local" as const } };
            const globalClipping = { planes: [[s, 1, 0, 0.15 * c]] as const };
            await renderer.renderAsync({ cameraPolicy: "identity", renderTarget: target, shadow: { enabled: false }, renderItems: [item], globalClipping });
            const forward = await mask(false);
            const depth = await drawDepth(item, "depth", false, globalClipping);
            const shadow = await drawDepth(item, "shadow", true, globalClipping);
            const full = await drawDepth(item, "shadow", false, globalClipping);
            frames.push({ forward: forward.filter(Boolean).length, shadow: shadow.filter(Boolean).length, full: full.filter(Boolean).length,
              unmatchedDepth: orphanCount(forward, depth) + orphanCount(depth, forward),
              unmatchedShadow: orphanCount(forward, shadow) + orphanCount(shadow, forward) });
          }
          let overflow = "";
          try {
            await renderer.renderAsync({ cameraPolicy: "identity", renderTarget: target, shadow: { enabled: false }, renderItems: [{ geometry, material }],
              globalClipping: { planes: Array.from({ length: 9 }, () => [1, 0, 0, 0] as const) } });
          } catch (error) { overflow = String(error); }
          return { backend: device.kind, frames, overflow };
        } finally {
          renderer.dispose(); geometry.dispose(); material.dispose(); target.dispose(); buffer.dispose(); shader.dispose();
        }
      }, backend);
      await reportR187Metric(testInfo, "clipping-masks", report);
      expect(report.backend).toBe(backend);
      expect(report.overflow).toMatch(/plane count exceeds/i);
      for (const frame of report.frames) {
        expect(frame.forward).toBeGreaterThan(15);
        expect(frame.full - frame.shadow).toBeGreaterThan(20);
        expect(frame.unmatchedDepth).toBe(0);
        expect(frame.unmatchedShadow).toBe(0);
      }
    } finally { await server.close(); }
  });
}
