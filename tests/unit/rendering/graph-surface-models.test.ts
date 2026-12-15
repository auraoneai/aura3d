import { spawnSync } from "node:child_process";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { dfgLutTexture } from "../../../packages/rendering/src/program/DFGLut";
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

  it("binds the generated physical DFG texture for standard and layered graph draws", () => {
    const device = new MockRenderDevice();
    const geometry = Geometry.litCube(1);
    const materials = [material.node({ lightingModel: "standard", roughnessNode: 0.4 }),
      material.node({ lightingModel: "physical", clearcoatNode: tsl.time.sin(), sheenNode: 0.3 })]
      .map(spec => createCustomShaderMaterial(spec.custom!));
    try {
      device.beginFrame(16, 16);
      new ForwardPass({ items: materials.map(material => ({ geometry, material })), cameraPosition: [0, 0, 2] })
        .execute({ device, width: 16, height: 16 });
      device.endFrame();
      expect(device.drawCommands).toHaveLength(2);
      for (const draw of device.drawCommands) {
        expect((draw.uniforms?.get("u_dfgLut") as { texture: unknown }).texture).toBe(dfgLutTexture());
      }
    } finally {
      for (const instance of materials) instance.dispose();
      geometry.dispose();
      device.dispose();
    }
  });

  it("uses paired physical functions for each animated lobe, with a single portable binding set", () => {
    const weight = tsl.uniform(0.45, { name: "weight" });
    const spec = material.node({ lightingModel: "physical", colorNode: [0.9, 0.4, 0.2],
      clearcoatNode: weight, clearcoatNormalNode: [0, 1, 0], clearcoatRoughnessNode: weight,
      anisotropyNode: weight, anisotropyTangentNode: [1, 0, 0], anisotropyRotationNode: tsl.time,
      iridescenceNode: weight, iridescenceIORNode: 1.3, iridescenceThicknessNode: 270,
      sheenNode: weight, sheenRoughnessNode: weight, specularIntensityNode: weight,
      transmissionNode: weight, thicknessNode: 0.4, attenuationDistanceNode: 2,
      attenuationColorNode: [0.5, 0.8, 0.9], dispersionNode: weight }).custom!;
    for (const stage of [spec.glsl.fragment, spec.wgsl!.fragment!]) {
      for (const fn of ["a3dPrd04AnisotropyDirect", "a3dPrd04SheenDirect", "a3dPrd04ComposeClearcoat",
        "a3dPrd04IridescenceInit", "a3dGetIBLVolumeRefractionDispersion", "a3dVolumeAttenuation"]) {
        expect(stage.split(fn + "(").length).toBeGreaterThanOrEqual(3);
      }
      expect(stage).toContain("surfaceDiffuse = mix(surfaceDiffuse, surfaceRefracted");
      expect(stage).toContain("u_dfgLut");
      expect(stage).not.toContain("a3d_prd04_transmissionTex");
    }
    expect(spec.glsl.fragment).toContain("a3dDirectLight(surfaceLight.direction");
    expect(spec.wgsl?.fragment).toContain("a3dPhysicalDirect(auraGraph_normal");
    expect(spec.wgsl?.fragment).not.toContain("@group(1)");
    expect(() => material.node({ clearcoatNormalNode: 1 })).toThrow(/clearcoatNormal/);
    expect(() => material.node({ anisotropyRotationNode: [0, 1, 0] })).toThrow(/anisotropyRotation/);
  });

  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles the baked GLSL surface models", () => {
    for (const lightingModel of ["phong", "lambert", "toon", "sss", "physical"] as const) {
      const custom = material.node({ lightingModel, colorNode: tsl.vec3(0.3, 0.4, 0.5),
        ...(lightingModel === "physical" ? { transmissionNode: 0.5, clearcoatNode: 0.1, iridescenceNode: 0.8,
          anisotropyNode: 0.5, anisotropyRotationNode: 0.3, clearcoatNormalNode: [0, 1, 0],
          sheenNode: 0.2, dispersionNode: 0.3, diffuseTransmissionNode: 0.4 } : {}) }).custom!;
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
    const source = applyLineNodes(createDefaultShaderLibrary().compileSource(DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME), program);
    for (const shader of [source, source.webgpu!]) {
      expect(shader.vertex).toContain("nodeWidth = mix(lineWidth(");
      expect(shader.fragment).toContain("nodeDashScale + nodeDashOffset");
      expect(shader.fragment).toContain("phase >= nodeDashSize");
      expect(shader.fragment).toContain("sin(");
    }
  });
});
