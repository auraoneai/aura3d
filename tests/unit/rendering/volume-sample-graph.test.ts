import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { volumeFragmentGlsl } from "../../../packages/rendering/src/VolumeRenderer";
import { volumeFragmentWgsl } from "../../../packages/rendering/src/webgpu/ScalarVolumePass";
import type { VolumeSampleGraph } from "../../../packages/rendering/src/program/VolumeSampleGraph";

const graph: VolumeSampleGraph = {
  nodes: [
    { id: "tint", type: "vec3", op: "add", inputs: ["position", "gradient"] },
    { id: "attenuation", type: "f32", op: "mul", inputs: ["density", "transmittance"] },
    { id: "extinction", type: "f32", op: "add", inputs: ["attenuation", "stepLength"] },
    { id: "rgba", type: "vec4", op: "construct", inputs: ["tint", "extinction"] }
  ],
  output: "rgba"
};

describe("R187-157 scalar volume sample graphs", () => {
  for (const compile of [volumeFragmentGlsl, volumeFragmentWgsl]) {
    it(`${compile.name} binds all five parameters inside the bounded march`, () => {
      const source = compile(graph);
      expect(source).toContain("i < 512");
      expect(source).toContain("auraGraph_fn_vvolumeSample(point, scalarAt(point), volumeGradient, stepSize, 1.0 - result.a)");
      expect(source).toContain("auraGraph_param_vposition + auraGraph_param_vgradient");
      expect(source).toContain("auraGraph_param_vdensity * auraGraph_param_vtransmittance");
      expect(source).toContain("+ auraGraph_param_vstepLength");
      expect(source).toContain("1.0 - exp(-max(color.a, 0.0) * stepSize");
      expect(source.match(/scalarAt\(point [+-]/g)).toHaveLength(6);
      expect(compile()).not.toContain("volumeGradient");
      expect(compile({ nodes: [{ id: "rgba", op: "construct", type: "vec4", inputs: ["position", "density"] }], output: "rgba" }))
        .not.toContain("voxelSpacing");
    });

    it(`${compile.name} rejects invalid, unbounded and out-of-scope graphs`, () => {
      expect(() => compile({ nodes: [], output: "density" })).toThrow(/type-mismatch/);
      expect(() => compile({ nodes: Array(129).fill(graph.nodes[0]), output: "rgba" })).toThrow(/128/);
      expect(() => compile({ ...graph, nodes: [...graph.nodes, { id: "bad", op: "dFdx", type: "f32", inputs: ["density"] }] }))
        .toThrow(/invalid-scope/);
    });
  }
  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles the complete graph fragment in GLSL ES", () => {
    const result = spawnSync("glslangValidator", ["--stdin", "-S", "frag"], { encoding: "utf8", input: volumeFragmentGlsl(graph) });
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });
});
