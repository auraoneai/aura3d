import { spawnSync } from "node:child_process";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { describe, expect, it } from "vitest";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { createCustomShaderMaterial, customMaterialCacheKey } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { compileLineNodes, applyLineNodes } from "../../../packages/rendering/src/forward/LineNodes";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME } from "../../../packages/rendering/src/ShaderLibraryCore";
import { lines } from "../../../packages/engine/src/agent-api/nodes/lines";
import { itemReportsTransmissionLobe } from "../../../packages/rendering/src/forward/transmissionTargetStore";

describe("graph lighting and draw properties", () => {
  it("shares compiled stages across 100 isolated tint overrides", () => {
    const base = material.node({ graph: {
      version: 1, stage: "material", resources: [{ kind: "uniform", name: "tint", type: "vec3" }],
      nodes: [{ id: "color", op: "uniform", type: "vec3", resource: "tint" }], outputs: { color: "color" }
    }, uniforms: { tint: [1, 1, 1] } });
    const instances = Array.from({ length: 100 }, (_, i) => material.nodeInstance(base, { tint: [i / 100, 0, 1] }).custom!);
    expect(new Set(instances.map(customMaterialCacheKey)).size).toBe(1);
    expect(instances.every(instance => instance.glsl === base.custom!.glsl && instance.wgsl === base.custom!.wgsl)).toBe(true);
    const tint = (i: number) => (Object.values(instances[i]!.uniforms!)[0] as { value: number[] }).value;
    tint(0)[0] = 7;
    for (let i = 1; i < 100; i++) expect(tint(i)[0]).toBe(i / 100);
    expect(() => material.nodeInstance(base, { tint: [1] })).toThrow();
    expect(() => material.nodeInstance(base, { typo: 1 })).toThrow();
  });

  it("validates slots and applies a shared animated branch under each lighting model", () => {
    const colorNode = tsl.select(tsl.time.sin().greaterThan(0), tsl.vec3(1, 0, 0), tsl.vec3(0, 1, 0));
    const keys = new Set<string>();
    for (const lightingModel of ["basic", "lambert", "phong", "toon", "standard"] as const) {
      const spec = material.node({ lightingModel, colorNode, ...(lightingModel === "standard" ? { roughnessNode: 0.2 } : {}),
        ...(lightingModel === "phong" ? { specularNode: [0.1, 0.2, 0.3], shininessNode: 5 } : {}),
        ...(lightingModel === "toon" ? { rampNode: 4 } : {}) }).custom!;
      keys.add(customMaterialCacheKey(spec));
      for (const source of [spec.glsl.fragment, spec.wgsl!.fragment!]) {
        expect(source).toContain("sin(");
        if (lightingModel === "phong") expect(source).toContain("surfaceHalf");
        if (lightingModel === "toon") expect(source).toContain("floor(clamp(surfaceNL");
      }
    }
    expect(keys.size).toBe(5);
    expect(() => material.node({ colorNode, typoNode: 1 } as never)).toThrow(/typoNode/);
    expect(() => material.node({ lightingModel: "lambert", rampNode: 2 })).toThrow(/ramp/);
  });

  it("preserves bounded branches, derivatives and vertex displacement with lit slots", () => {
    const weight = tsl.Fn(x => {
      const y = x.toVar();
      tsl.Loop(2, () => tsl.If(x.greaterThan(0.2), () => y.addAssign(0.1)));
      return y;
    })(tsl.time.sin());
    const spec = material.node({ roughnessNode: weight, colorNode: tsl.vec3(tsl.fwidth(tsl.uv().x)),
      positionNode: tsl.positionLocal.mul(weight), clearcoatNode: weight }).custom!;
    expect(spec.castShadow).toBe(true);
    for (const source of [spec.glsl.fragment, spec.wgsl!.fragment!]) {
      expect(source).toContain(source === spec.glsl.fragment ? "abs(dFdx(" : "abs(dpdx(");
      expect(source).toContain(source === spec.glsl.fragment ? "abs(dFdy(" : "abs((-dpdy(");
      expect(source).toContain("surfaceCoat");
      expect(source).toContain("sin(");
    }
    expect(material.node({ transmissionNode: 0 }).custom!.glsl.fragment).not.toContain("u_graphBackdrop");
  });

  it("uses thickness and shadowed radiance for scattering and requests a backdrop only for refraction", () => {
    const skin = material.node({ lightingModel: "sss", thicknessNode: tsl.uv().x, scatteringColorNode: [1, 0.4, 0.2],
      distortionNode: 0.2, scaleNode: 2, powerNode: 3, attenuationNode: 0.7 }).custom!;
    const glass = material.node({ lightingModel: "physical", clearcoatNode: 0.2, transmissionNode: tsl.time.sin(), iorNode: 1.5 }).custom!;
    for (const source of [skin.glsl.fragment, skin.wgsl!.fragment!]) {
      expect(source).toContain("scatterProfile = exp(-max(");
      expect(source).toContain("surfaceLight.radiance * surfaceLight.visibility");
      expect(source).not.toContain("u_graphBackdrop");
    }
    for (const source of [glass.glsl.fragment, glass.wgsl!.fragment!]) {
      expect(source).toContain("surfaceCoat");
      expect(source).toContain("u_graphBackdrop");
    }
    for (const spec of [skin, glass]) {
      const instance = createCustomShaderMaterial(spec);
      const geometry = Geometry.box();
      try {
        expect(itemReportsTransmissionLobe({ geometry, material: instance })).toBe(spec === glass);
      } finally { instance.dispose(); geometry.dispose(); }
    }
  });

  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles the baked GLSL surface models", () => {
    for (const lightingModel of ["phong", "lambert", "toon", "sss", "physical"] as const) {
      const custom = material.node({ lightingModel, colorNode: tsl.vec3(0.3, 0.4, 0.5),
        ...(lightingModel === "physical" ? { transmissionNode: 0.5, clearcoatNode: 0.1, iridescenceNode: 0.8,
          anisotropyNode: 0.5, sheenNode: 0.2, diffuseTransmissionNode: 0.4 } : {}) }).custom!;
      const instance = createCustomShaderMaterial(custom);
      try {
        const result = spawnSync("glslangValidator", ["--stdin", "-S", "frag"], { input: instance.sources.glsl.fragment, encoding: "utf8" });
        expect(result.status, lightingModel + ": " + result.stdout + result.stderr).toBe(0);
      } finally { instance.dispose(); }
    }
  });

  it("retains quad expansion while animating tint, width and dash phase", () => {
    const nodes = { widthNode: lines.distance().mul(4).add(4), dashSizeNode: tsl.time.cos().add(2), gapSizeNode: tsl.float(1),
      dashScaleNode: tsl.float(2), dashOffsetNode: tsl.time, colorNode: tsl.vec3(tsl.time.sin(), 0, 1) };
    const line = lines.fat({ points: [[0, 0, 0], [1, 0, 0]], width: 8, nodes });
    const program = compileLineNodes(JSON.parse(JSON.stringify(line.toJSON())).nodes);
    const source = applyLineNodes(createDefaultShaderLibrary().get(DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME)!, program);
    for (const shader of [source, source.webgpu!]) {
      expect(shader.vertex).toContain("nodeWidth = mix(lineWidth(");
      expect(shader.fragment).toContain("nodeDashScale + nodeDashOffset");
      expect(shader.fragment).toContain("phase >= nodeDashSize");
      expect(shader.fragment).toContain("sin(");
    }
  });
});
