/**
 * Gap rows 16 and 17: lit TSL node materials accept statements and the lighting / output slots.
 *
 * Row 17: a lit node material (normalNode / roughnessNode / metalnessNode or any lobe slot) used to reject TSL the
 * serializable shader graph cannot hold: Loop with a uniform bound, Fn with an early Return, Break, Switch, varying(),
 * texture sampling at an explicit level or with gradients, matrix truncation, and MaterialX noise (whose integer hash
 * expands past the graph's 512-node limit). These now compile through litStages.ts: the direct emitters produce the
 * slot code and the lit graph program splices it in. Every variant links with glslangValidator and validates with naga.
 *
 * Row 16: aoNode, envNode, lightsNode, shadowNode, outputNode, fragmentNode, vertexNode, depthNode and backdropNode
 * reach the lit program at the place their TSDoc describes, on both languages.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { tsl, type TslNode } from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource, ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { ShaderModule } from "../../../packages/rendering/src/ShaderModule";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import type { TslMaterialNodeOptions } from "../../../packages/engine/src/agent-api/nodes/tsl/emit";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";

const hasGlslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const hasNaga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const t = tsl as unknown as Record<string, any> & typeof tsl;
const image = () => texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 64, 255]) });

/** Row 17: constructs that the lit graph used to refuse. */
const STATEMENTS: Record<string, () => TslMaterialNodeOptions> = {
  "dynamic Loop bound": () => ({ roughnessNode: t.Fn(() => {
    const v = t.float(0).toVar();
    t.Loop({ start: 0, end: t.int(t.uniform(3, { type: "int", name: "steps" })) }, () => { v.addAssign(0.25); });
    return v;
  })() }),
  "Fn with early Return": () => ({ roughnessNode: t.Fn(() => {
    t.If(t.uv().x.greaterThan(0.5), () => { t.Return(t.float(0.9)); });
    return t.float(0.1);
  })() }),
  "Break inside Loop": () => ({ roughnessNode: t.Fn(() => {
    const v = t.float(0).toVar();
    t.Loop(8, () => { t.If(v.greaterThan(0.3), () => { t.Break(); }); v.addAssign(0.1); });
    return v;
  })() }),
  "Switch": () => ({ metalnessNode: t.Fn(() => {
    const v = t.float(0).toVar();
    t.Switch(t.int(t.uv().x.mul(3))).Case(0, () => { v.assign(0.2); }).Case(1, () => { v.assign(0.6); }).Default(() => { v.assign(1); });
    return v;
  })() }),
  "MaterialX noise": () => ({ roughnessNode: t.mx_noise_float(t.positionWorld.mul(4)).mul(0.5).add(0.5) }),
  "varying": () => ({ roughnessNode: t.varying(t.positionLocal.y).mul(0.5).add(0.5) }),
  "texture at a level": () => ({ roughnessNode: t.texture(image(), t.uv(), { level: 2, name: "rough" }).x }),
  "texture with gradients": () => ({ roughnessNode: t.texture(image(), t.uv(), { gradients: [t.vec2(0.01, 0), t.vec2(0, 0.01)], name: "rough" }).x }),
  "matrix truncation": () => ({ normalNode: t.mat3(t.modelWorldMatrix).mul(t.normalLocal).normalize() }),
  "screen, depth and facing accessors": () => ({ emissiveNode: t.vec3(t.screenUV, t.select(t.frontFacing, t.fragmentDepth, 0)), roughnessNode: 0.5 }),
  "dynamic loop in a lobe": () => ({ clearcoatNode: t.Fn(() => {
    const v = t.float(0).toVar();
    t.Loop({ start: 0, end: t.int(t.uniform(2, { type: "int", name: "coatSteps" })) }, () => { v.addAssign(0.4); });
    return v;
  })() })
};

/** Row 16: the slots that used to be "Unknown node material option". */
const SLOTS: Record<string, () => TslMaterialNodeOptions> = {
  aoNode: () => ({ roughnessNode: 0.5, aoNode: t.uv().x }),
  envNode: () => ({ roughnessNode: 0.2, envNode: t.vec3(0.2, 0.4, 1) }),
  lightsNode: () => ({ roughnessNode: 0.5, lightsNode: t.vec3(1, 0.2, 0.2) }),
  shadowNode: () => ({ roughnessNode: 0.5, shadowNode: t.float(0.3) }),
  outputNode: () => ({ roughnessNode: 0.5, outputNode: t.vec4(t.floor(t.output.rgb.mul(4)).div(4), t.output.a) }),
  "outputNode (unlit)": () => ({ outputNode: t.output.rgb.mul(0.5) }),
  fragmentNode: () => ({ fragmentNode: t.vec3(0, 1, 0) }),
  vertexNode: () => ({ roughnessNode: 0.5, vertexNode: t.cameraProjectionMatrix.mul(t.cameraViewMatrix).mul(t.modelWorldMatrix).mul(t.vec4(t.positionLocal.mul(1.2), 1)) }),
  depthNode: () => ({ roughnessNode: 0.5, depthNode: t.float(0.25) }),
  backdropNode: () => ({ transmissionNode: 1, thicknessNode: 0.5, backdropNode: t.vec3(1, 0, 0) }),
  "outputNode with statements": () => ({ roughnessNode: t.varying(t.positionLocal.y), outputNode: t.output.rgb.mul(t.varying(t.positionLocal.x)) })
};

function build(options: TslMaterialNodeOptions): AuraCustomMaterialSpec {
  return material.node({ colorNode: t.vec3(1, 0.2, 0.1), ...options }).custom!;
}

function nativeDevice() {
  const modules: string[] = [];
  const native: WebGPUDeviceLike = {
    queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: async () => {} },
    createBuffer({ label, size, usage }: { label?: string; size: number; usage: number }) { return { label, size, usage, destroy() {} }; },
    createTexture({ label }: { label?: string }) { return { label, createView: () => ({}), destroy() {} }; },
    createSampler() { return {}; },
    createShaderModule({ code }: { code: string }) { modules.push(code); return {}; },
    createBindGroupLayout() { return {}; },
    createPipelineLayout() { return {}; },
    createRenderPipeline() { return { getBindGroupLayout: () => ({}) }; },
    createBindGroup() { return {}; },
    createCommandEncoder() {
      return { beginRenderPass: () => ({ setPipeline() {}, setVertexBuffer() {}, setIndexBuffer() {}, setBindGroup() {}, draw() {}, drawIndexed() {}, end() {} }), finish: () => ({}) };
    },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  return { native, modules };
}

/** Link every GLSL program of the material (forward, shadow, skinning) and naga-validate every WGSL module. */
async function validate(spec: AuraCustomMaterialSpec): Promise<void> {
  const runtime = createCustomShaderMaterial(spec);
  const dir = mkdtempSync(join(tmpdir(), "aura3d-tsl-lit-"));
  try {
    const keys = [runtime.shaderKey, ...(runtime.customDepthShaderKey ? [runtime.customDepthShaderKey] : []),
      ...Object.values(runtime.graphSkinningShaderKeys ?? {})];
    if (hasGlslang) for (const key of keys) {
      const pair = globalShaderSource(key)!;
      writeFileSync(join(dir, "s.vert"), pair.vertex);
      writeFileSync(join(dir, "s.frag"), pair.fragment);
      try { execFileSync("glslangValidator", ["-l", join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" }); }
      catch (error) { throw new Error(`GLSL ${key}: ${String((error as { stdout?: string }).stdout ?? error).slice(0, 1500)}`); }
    }
    if (hasNaga) {
      const mock = nativeDevice();
      const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => mock.native }, device: mock.native } as never);
      try {
        expect(runtime.compile(device).ok).toBe(true);
        for (const key of keys.slice(1)) ShaderModule.fromLibrary(new ShaderLibrary(), key).compile(device);
        for (const [index, source] of mock.modules.entries()) {
          const file = join(dir, `${index}.wgsl`);
          writeFileSync(file, source);
          try { execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }); }
          catch (error) { throw new Error(`WGSL module ${index}: ${String((error as { stderr?: string }).stderr ?? error).slice(0, 1500)}`); }
        }
      } finally { device.dispose(); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); runtime.dispose(); }
}

describe("row 17: lit TSL node materials accept statements", () => {
  for (const [name, options] of Object.entries(STATEMENTS)) {
    it(`${name}: builds a scene-lit program on both languages and validates`, async () => {
      const spec = build(options());
      expect(spec.glsl.vertex).toContain("@aura3d-graph-lighting:metallic-roughness");
      for (const source of [spec.glsl.fragment, spec.wgsl!.fragment!]) expect(source).toContain("auraGraphSampleLight");
      await validate(spec);
    }, 60_000);
  }

  it("keeps the statement semantics: the dynamic loop bound is the uniform and early return guards the result", () => {
    const loop = build(STATEMENTS["dynamic Loop bound"]!());
    expect(loop.glsl.fragment).toMatch(/for \(int tslLoopI\d+ = 0; tslLoopI\d+ < auraGraph_resource_steps; tslLoopI\d+\+\+\)/);
    expect(loop.wgsl!.fragment).toMatch(/for \(var tslLoopI\d+: i32 = 0; tslLoopI\d+ < aura\.u_auraGraph_resource_steps;/);
    expect(Object.keys(loop.uniforms ?? {})).toContain("auraGraph_resource_steps");
    const early = build(STATEMENTS["Fn with early Return"]!());
    for (const source of [early.glsl.fragment, early.wgsl!.fragment!]) expect(source).toMatch(/tslRetDone\d+ = true;/);
    const varying = build(STATEMENTS.varying!());
    expect(varying.glsl.vertex).toMatch(/out float vTslVarying0;[\s\S]*vTslVarying0 = auraGraph_positionLocal\.y;/);
    expect(varying.glsl.fragment).toContain("in float vTslVarying0;");
    expect(varying.wgsl!.vertex).toContain("output.vTslVarying0 = auraGraph_positionLocal.y;");
    expect(varying.wgsl!.fragment).toContain("let vTslVarying0 = input.vTslVarying0;");
    const level = build(STATEMENTS["texture at a level"]!());
    expect(level.glsl.fragment).toContain("textureLod(auraGraph_resource_rough, ");
    expect(level.wgsl!.fragment).toContain("textureSampleLevel(u_auraGraph_resource_roughTexture, u_auraGraph_resource_roughSampler");
  });

  it("a lit material that the graph already expresses produces the same source as before (no spliced code)", () => {
    const plain = build({ roughnessNode: t.uv().x, metalnessNode: 0.2 });
    expect(plain.glsl.fragment).not.toContain("tslLoopI");
    expect(plain.glsl.fragment).not.toContain("auraGraph_materialOutput");
    expect(plain.glsl.fragment).not.toContain("gl_FragDepth");
    expect(plain.wgsl!.fragment).toContain("-> @location(0) vec4<f32>");
    expect(plain.wgsl!.fragment).toContain("let auraGraph_ambient = ");
  });
});

describe("row 16: node material slots reach the lit program", () => {
  for (const [name, options] of Object.entries(SLOTS)) {
    it(`${name}: compiles and validates on both languages`, async () => {
      await validate(build(options()));
    }, 60_000);
  }

  const both = (spec: AuraCustomMaterialSpec) => [spec.glsl.fragment, spec.wgsl!.fragment!];
  it("aoNode scales ambient, environment diffuse and specular only", () => {
    for (const source of both(build(SLOTS.aoNode!()))) {
      expect(source).toMatch(/auraGraph_ao = clamp\(/);
      for (const term of ["auraGraph_ambient", "auraGraph_envDiffuse", "auraGraph_envSpecular"]) expect(source).toContain(`${term} = ${term} * auraGraph_ao;`);
      expect(source).not.toMatch(/surfaceRadiance = [^;]*auraGraph_ao/);
    }
  });
  it("envNode replaces the environment radiance", () => {
    for (const source of both(build(SLOTS.envNode!()))) expect(source).toMatch(/auraGraph_envSpecular = max\(/);
  });
  it("lightsNode scales every direct light and shadowNode the shadow visibility", () => {
    for (const source of both(build(SLOTS.lightsNode!()))) expect(source).toMatch(/surfaceRadiance = surfaceLight\.radiance \* surfaceLight\.visibility \* max\(/);
    for (const source of both(build(SLOTS.shadowNode!()))) expect(source).toMatch(/surfaceRadiance = surfaceLight\.radiance \* mix\(1\.0, surfaceLight\.visibility, clamp\(/);
  });
  it("outputNode reads the lit colour through tsl.output", () => {
    const spec = build(SLOTS.outputNode!());
    expect(spec.glsl.fragment).toMatch(/vec4 auraGraph_materialOutput = vec4\([\s\S]*outColor = /);
    expect(spec.wgsl!.fragment).toMatch(/let auraGraph_materialOutput = vec4<f32>\([\s\S]*return /);
    expect(() => build({ roughnessNode: t.output.r })).toThrow(/output/);
    expect(() => build({ outputNode: t.output, fragmentNode: t.vec3(1) })).toThrow(/outputNode or fragmentNode/);
  });
  it("fragmentNode replaces the colour of an unlit material", () => {
    const spec = build(SLOTS.fragmentNode!());
    expect(spec.glsl.fragment).toContain("outColor = vec4(vec3(0.0, 1.0, 0.0), ");
  });
  it("vertexNode replaces the clip position and casts its shadow through it", () => {
    const spec = build(SLOTS.vertexNode!());
    expect(spec.glsl.vertex).not.toContain("gl_Position = modelViewProjectionMatrix * auraGraph_geometryLocal;");
    expect(spec.wgsl!.vertex).toContain("let auraGraph_vertexClip = ");
    expect(spec.castShadow).toBe(true);
  });
  it("depthNode writes the fragment depth", () => {
    const spec = build(SLOTS.depthNode!());
    expect(spec.glsl.fragment).toContain("gl_FragDepth = clamp(");
    expect(spec.wgsl!.fragment).toContain("@builtin(frag_depth) depth: f32");
  });
  it("backdropNode replaces the refracted sample and keeps the volume attenuation", () => {
    for (const source of both(build(SLOTS.backdropNode!()))) {
      expect(source).toContain("surfaceRay = a3dVolumeTransmissionRay(");
      expect(source).toContain("a3dVolumeAttenuation(length(surfaceRay)");
      expect(source).not.toMatch(/surfaceRefracted = a3dGetIBLVolumeRefraction/);
    }
    expect(() => build({ backdropNode: t.vec3(1, 0, 0), roughnessNode: 0.5 })).toThrow(/transmission/);
    expect(() => build({ transmissionNode: 1, dispersionNode: 1, backdropNode: t.vec3(1) })).toThrow(/dispersion/);
  });
});

void (null as unknown as TslNode);
