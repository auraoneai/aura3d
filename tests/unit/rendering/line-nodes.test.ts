import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lines } from "../../../packages/engine/src/agent-api/nodes/lines";
import { TslNode, construct } from "../../../packages/engine/src/agent-api/nodes/tsl/ir";
import { evaluateTsl } from "../../../packages/engine/src/agent-api/nodes/tsl/interpret";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { DepthPass } from "../../../packages/rendering/src/DepthPass";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice, type DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { ScreenSpaceLineMaterial } from "../../../packages/rendering/src/ScreenSpaceLineMaterial";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME } from "../../../packages/rendering/src/ShaderLibraryCore";
import { applyLineNodes, compileLineNodes } from "../../../packages/rendering/src/forward/LineNodes";
import { createClippedScreenSpaceLineShader } from "../../../packages/rendering/src/forward/ScreenSpaceLineClipping";
import { createSpecializedLineDepthShader } from "../../../packages/rendering/src/shadows/SpecializedDepthShader";

const time = new TslNode("float", { k: "builtin", name: "time" });
const point = new TslNode("vec3", { k: "builtin", name: "positionLocal" });
const distance = lines.distance();
const nodes = {
  positionNode: point.add(construct("vec3", [0, time.sin(), 0])),
  widthNode: time.cos().add(3),
  lineDistanceNode: distance.sub(time),
  fragmentNode: construct("vec3", [distance.fract(), 0, 1]),
  opacityNode: distance.fract(),
  alphaTest: 0.1
};
const points = [[0, 0, 0], [2, 0, 0]] as const;

describe("animated line graphs", () => {
  it("round trips thin, dashed and wide strokes with one distance coordinate", () => {
    for (const line of [lines.line({ points, nodes }), lines.segments({ points, nodes, dashed: true, gapSize: 1 }), lines.fat({ points, nodes, width: 8 })]) {
      const restored = JSON.parse(JSON.stringify(line.toJSON()));
      expect(compileLineNodes(restored.nodes)).toEqual(compileLineNodes(nodes));
    }
    expect(lines.conditional({ points, controls: points }).toJSON().nodes).toBeUndefined();
    for (const scale of [32, 128]) {
      const t = 0.25;
      const samples = Array.from({ length: scale * 2 }, (_, pixel) => {
        const coordinate = evaluateTsl(nodes.lineDistanceNode, { uv: [(pixel + 0.5) / scale, 0], time: t }).value[0]!;
        const tint = evaluateTsl(nodes.fragmentNode, { uv: [coordinate, 0] }).value[0]!;
        return { dash: coordinate - Math.floor(coordinate) < 0.5, tint };
      });
      expect(samples.findIndex(s => s.dash)).toBe(scale / 4);
      expect(samples[scale * 3 / 4]!.dash).toBe(false);
      expect(samples[scale / 2]!.tint).toBeCloseTo(0.25 + 0.5 / scale);
    }
  });

  it("rejects unsupported accessors and incorrect slot types", () => {
    expect(() => compileLineNodes({ widthNode: point })).toThrow(/float/);
    expect(() => compileLineNodes({ fragmentNode: point })).toThrow(/positionLocal/);
    expect(() => compileLineNodes({ alphaTest: NaN })).toThrow(/alphaTest/);
  });

  it.each([false, true])("binds one animated mask in forward and depth (clipped=%s)", clipped => {
    const device = new MockRenderDevice();
    const shaderLibrary = createDefaultShaderLibrary();
    const geometry = Geometry.screenSpaceLineSegments([{ start: points[0], end: points[1] }]);
    const material = new ScreenSpaceLineMaterial({ nodes, width: 2, dashSize: 0.5, gapSize: 0.5 });
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;
    const item = { geometry, material, clippingRasterCamera: { viewMatrix: matrix, projectionMatrix: matrix },
      ...(clipped ? { globalClipping: { planes: [[1, 0, 0, 0] as const], clipShadows: true } } : {}) };
    const draws: DrawCommand[] = [];
    const draw = device.draw.bind(device);
    device.draw = command => { draws.push(command); draw(command); };
    try {
      for (const value of [0.25, 1.25]) {
        material.setParameter("u_lineTime", value);
        device.beginFrame(32, 32);
        new ForwardPass({ items: [item], shaderLibrary }).execute({ device, width: 32, height: 32 });
        new DepthPass({ casters: [item], shaderLibrary, clippingPass: "depth" }).execute({ device, width: 32, height: 32 });
        device.endFrame();
        expect(draws.slice(-2).map(c => c.uniforms?.get("u_lineTime"))).toEqual([value, value]);
      }
      expect(draws).toHaveLength(4);
      expect(draws[0]!.shader!.label).toBe("aura3d/screen-space-line" + (clipped ? ":clipped" : "") + ":nodes");
      expect(draws[1]!.shader!.label).toContain(":depth:nodes");
      expect(draws[2]!.shader).toBe(draws[0]!.shader);
      expect(draws[3]!.shader).toBe(draws[1]!.shader);
    } finally { geometry.dispose(); material.dispose(); device.dispose(); }
  });

  it("binds time and emits native WGSL for the visible and depth programs", async () => {
    const modules: string[] = [];
    const native: WebGPUDeviceLike = {
      queue: { writeBuffer() {}, submit() {} },
      createBuffer() { return { destroy() {} }; },
      createShaderModule(descriptor) { modules.push(descriptor.code); return {}; },
      destroy() {}
    };
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
    const base = createDefaultShaderLibrary().compileSource(DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME);
    const clipped = createClippedScreenSpaceLineShader(base);
    const program = compileLineNodes(nodes);
    const directory = mkdtempSync(join(tmpdir(), "aura-line-wgsl-"));
    try {
      for (const core of [base, clipped, createSpecializedLineDepthShader(clipped), createSpecializedLineDepthShader(clipped, { logarithmic: true })]) {
        device.createShaderProgram(applyLineNodes(core, program));
      }
      expect(modules).toHaveLength(8);
      for (const code of modules) {
        expect(code).toContain("u_lineTime: f32");
        expect(code).not.toContain("/* @aura3d-bindings */");
        if (spawnSync("naga", ["--version"]).status === 0) {
          const file = join(directory, "line.wgsl");
          writeFileSync(file, code);
          execFileSync("naga", ["line.wgsl"], { cwd: directory, encoding: "utf8" });
        }
      }
    } finally { device.dispose(); rmSync(directory, { recursive: true, force: true }); }
  });

  it("preserves both shader stages through clipping and linear/logarithmic depth", () => {
    const base = createDefaultShaderLibrary().compileSource(DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME);
    const clipped = createClippedScreenSpaceLineShader(base);
    const program = compileLineNodes(nodes);
    const directory = mkdtempSync(join(tmpdir(), "aura-line-nodes-"));
    try {
      for (const core of [base, clipped, createSpecializedLineDepthShader(clipped), createSpecializedLineDepthShader(clipped, { logarithmic: true })]) {
        const source = applyLineNodes(core, program);
        for (const stage of [source, source.webgpu!]) {
          expect(stage.vertex).toContain("nodeDistanceStart");
          expect(stage.vertex).toContain("nodeWidth *");
          expect(stage.fragment).toContain("lineResult.a < 0.1");
          expect(stage.fragment).toContain("lineArc");
          expect(stage.fragment).toContain("u_lineDashOffset");
        }
        if (spawnSync("glslangValidator", ["--version"]).status === 0) {
          const vertex = join(directory, "line.vert");
          const fragment = join(directory, "line.frag");
          writeFileSync(vertex, source.vertex);
          writeFileSync(fragment, source.fragment);
          execFileSync("glslangValidator", ["-l", vertex, fragment], { encoding: "utf8" });
        }
      }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
