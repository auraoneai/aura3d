/**
 * `shadows.vsm({ levels })` with five to eight levels: the levels pack two per cascade texture (twice as wide, level 2k
 * left, 2k + 1 right) so the generated WebGL2 / WebGPU programs and the portable graph receivers sample every level
 * without binding more than four sun shadow textures. Covers GLSL (glslangValidator) and WGSL (naga) validity of the
 * 5..8-cascade generated and graph receivers, the WebGL2 mock ForwardPass bindings, the WebGPU resource count, and the
 * regression that programs with four or fewer cascades are unchanged (GLSL byte-identical; WGSL identical apart from the
 * appended material fields).
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import type { ProgramFeatures } from "../../../packages/rendering/src/contracts/program";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram, GENERATED_PBR_MATERIAL_LAYOUT } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { cascadeTextureCount } from "../../../packages/rendering/src/shadows/CascadeReceiver";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { shaderGraph } from "../../../packages/engine/src/agent-api/nodes/shaderGraph";
import { globalShaderSource, ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { ShaderModule } from "../../../packages/rendering/src/ShaderModule";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { Sampler } from "../../../packages/rendering/src/Sampler";
import type { ForwardShadowCascadeOptions, ForwardShadowMapOptions } from "../../../packages/rendering/src/ForwardPass";

const flags: QrFlags = { values: {}, on: () => true };
const sun = { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 } as const;
const PCSS = "a3d.shadowContactHardening";
const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"], { encoding: "utf8" }).status === 0;

function generated(cascades: number, features: Record<string, unknown> = {}, localShadows = 0) {
  return generateProgramImpl(normalizeProgramFeatures({
    lighting: "lit", lights: sun, shadows: { cascades, pcfTaps: 4, localShadows, contact: false }, features
  } as Partial<ProgramFeatures>), { flags });
}

function glslValid(vertex: string, fragment: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-vsm8-glsl-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", ["-l", join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function wgslValid(sources: readonly string[]): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-vsm8-wgsl-"));
  try {
    for (const [index, source] of sources.entries()) {
      const file = join(dir, `${index}.wgsl`);
      writeFileSync(file, source);
      expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), source.slice(0, 200)).not.toThrow();
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/** The WGSL material fields this change appends (zero for programs with four or fewer cascades). */
const stripPacked = (source: string) => source.replace(/\n {2}(csmFar2|csmStart2|csmNormal2|csmRadius2|csmMatrices2): [^\n]*,/g, "");

/** Captured from 038c77cd06 (before packed cascades) with the same feature axes. */
const BASELINE: Readonly<Record<string, string>> = {
  "2::0:glsl": "ecd74ee3ed1e00d14893cc3502ed402a3816e78ee4eab48f7d652fce9b4915e6",
  "2::0:wgsl": "6edf5f5128ee416161d2259da4074144a0ae0617487e6db08cccfaec7810874d",
  "2::6:glsl": "545de33a95c5170cfb4364289736328f93bf642d72cd7bab6b3fcfbc745e8426",
  "2::6:wgsl": "e2ef13794c525daaba00866d263273c1e2cc94d89d90682997320ea6fba3685d",
  "2:pcss:0:glsl": "22281b7df1b28dcc96209d7cfabf2a9232266be8f129d70be1a6a6f5f43bcde0",
  "2:pcss:0:wgsl": "14883ef0e162967d6f667415271ec2a6dcf5c966c6707368a3bdf43e93b89f51",
  "2:pcss:6:glsl": "4f75e899b87b04a4bab7cc09341ab4800ebd80ea83fa1c34280c4036a07d2580",
  "2:pcss:6:wgsl": "70702810291a8d31ca58bd6cae9ec3c2dfc53fae1c14d19a9a3feff51a7bebe8",
  "3::0:glsl": "381d4561ea362f41da77fbf3371f2408b45bafc7fe63041b2907c629083cceb1",
  "3::0:wgsl": "017c12215f6f07de649de63d129ca24ce1d904c5e3192f2d36551a4b3989e8b7",
  "3::6:glsl": "d05e9ab9d70e1af3b77e9288417744a3fdd10a7250c74ce8f7da82a9d3b78917",
  "3::6:wgsl": "43e3533622020e1b053b883951dc13d985806b3d7b42c8ea4873a1f5da23d0e9",
  "3:pcss:0:glsl": "e079d983ad86e0923be6f053d2ff8114275dbd3fad0ffe0e207c30c0b0c80018",
  "3:pcss:0:wgsl": "07401e7113ec53e3ba5c411badfae6ddabb018f172788303a28bb70eb447ef37",
  "3:pcss:6:glsl": "286ca6ca035fba0f6fe53e93a99339794ab00f086ece9d1dd923a3c1af809d84",
  "3:pcss:6:wgsl": "6cfd6c066f9b0c1dbfde1604fae4780eb52c22b60ed2196c7e4f67fb61e94aa7",
  "4::0:glsl": "15780ce02548c70805d877b8f21d8bbad6f3618579c401f0dc16c989fb52e249",
  "4::0:wgsl": "d4df12172e514e0d5ac2a715930c4bd3dc0ea82837bddbaa50bfbb9c299e3e86",
  "4::6:glsl": "0d2a9797c329ab05121ae2eb391006481ccd84e5b621007130d154bf244ff97f",
  "4::6:wgsl": "534db76051c9ac160a260d60f0aba737b9eb929a16bafc7abdcaaeb60ca75994",
  "4:pcss:0:glsl": "5fa0be206976081cc485ce017a374bee8e8eb1a92a1be7940ff8947bd71f36e5",
  "4:pcss:0:wgsl": "eb8ce9ec87fd006414d4cfc6f90b08c085c996c20aab528ef5990a26d40b797d",
  "4:pcss:6:glsl": "b3ac76f2c7a8714021172f5693b1e4a18c9a563d9068e0fa87493a3cbc9b224f",
  "4:pcss:6:wgsl": "ae678b6d3bd80f104864dfccb600669baf0aa5bb3ac70afa6c50f1cdc58a4e9a",
  // Graph receivers: shadow variant sources with the template-hash shader key normalised to custom-X.
  "graph:16": "e0047a931d69e874e6797065c118bf795389a096754dd58e7bab5a233fbda9bb",
  "graph:48": "91420b95971e5d8bcb6cad9e3dadf0f0eae9e2159508b42d5fb295d53e577b2e",
  "graph:80": "a484d9969b370c46ca2e4684d75f0823a7747e24b12fdbd0450d8a7fdcc5868f",
  "graph:112": "c23ffba0bed509d14985178ae70e029c58e46a65fa71c46324dc57c40e0af47b",
  "graph:24": "67148e7fe98d80ea4b2e6c14e541af554327e9f563f1c48e235d31d73cd34b5e",
  "graph:242": "30c7b0affdbb8fd885b98260e34824fda8f6f48d8659bbf0ff23227dbac88581"
};

const GRAPH = {
  version: 1, stage: "material", resources: [], nodes: [
    { id: "c", op: "constant", type: "vec4", value: [1, 1, 1, 1] }, { id: "n", op: "input", type: "vec3", name: "normalWorld" },
    { id: "m", op: "constant", type: "f32", value: 0.5 }, { id: "p", op: "input", type: "vec3", name: "positionLocal" }
  ], outputs: { color: "c", normal: "n", metalness: "m", position: "p" }
};
/** ForwardPass graph mask bits: 16 sun cascades, bits 5-6 (count - 1) & 3, 256 packed 5..8 levels. */
const graphMask = (count: number) => 16 | (((count - 1) & 3) << 5) | (count > 4 ? 256 : 0);

describe("generated forward programs with 5..8 cascades", () => {
  it.each([5, 6, 7, 8])("%i cascades bind ceil(n / 2) sun textures and read the second split lane", (count) => {
    const program = generated(count);
    const textures = cascadeTextureCount(count);
    for (let i = 1; i < 4; i += 1) expect(program.fragment.includes(`uniform sampler2D u_csmMap${i};`)).toBe(i < textures);
    expect(program.fragment).toContain("uniform vec4 u_csmFar2;");
    expect(program.fragment).toContain(`a3dCascadeIndex8(d, u_csmFar, u_csmFar2, ${count})`);
    expect(program.fragment).toContain("clamp(uv.x, edge, 1.0 - edge)");
    const wgsl = createGeneratedPbrProgram(program.descriptor!);
    const sunMaps = wgsl.resources.filter((resource) => resource.uniform === "u_shadowMapTexture" || resource.uniform.startsWith("u_csmMap"));
    expect(sunMaps).toHaveLength(textures);
    expect(wgsl.fragment).toContain(`a3dCascadeIndex8(d, material.csmFar, material.csmFar2, ${count})`);
    expect(wgsl.fragment).toContain("csmMatrices2: array<mat4x4f, 4>");
  });

  it("WebGPU: a packed program with every map type stays inside 16 sampled textures per stage", () => {
    const map = { uvSet: 0, transform: false } as const;
    const program = generateProgramImpl(normalizeProgramFeatures({
      lighting: "lit", lights: sun, environment: "pmrem-cube",
      maps: { baseColor: map, normal: map, metallicRoughness: map, occlusion: map, emissive: map },
      shadows: { cascades: 8, pcfTaps: 4, localShadows: 6, contact: true }, features: { "prd02.ibl": true }
    } as Partial<ProgramFeatures>), { flags });
    const wgsl = createGeneratedPbrProgram(program.descriptor!);
    const sampled = wgsl.resources.filter((resource) => resource.textureBinding !== undefined);
    expect(sampled.filter((resource) => resource.uniform === "u_shadowMapTexture" || resource.uniform.startsWith("u_csmMap"))).toHaveLength(4);
    expect(sampled.length).toBeLessThanOrEqual(16);
  });

  const VARIANTS = [5, 6, 7, 8].flatMap((count) => [
    [`${count} cascades pcf`, count, {}, 0],
    [`${count} cascades pcss + local`, count, { [PCSS]: true }, 6]
  ] as const);
  it.runIf(glslang).each(VARIANTS)("GLSL compiles and links: %s", (_label, count, features, local) => {
    const program = generated(count, features, local);
    glslValid(program.vertex, program.fragment);
  });
  it.runIf(naga).each(VARIANTS)("WGSL validates: %s", (_label, count, features, local) => {
    const program = createGeneratedPbrProgram(generated(count, features, local).descriptor!);
    wgslValid([program.vertex, program.fragment]);
  });

  it("the WGSL material block appends the packed fields at the end; earlier offsets are unchanged", () => {
    const members = GENERATED_PBR_MATERIAL_LAYOUT.members!;
    expect(members.slice(-5).map((member) => member.name)).toEqual(["csmFar2", "csmStart2", "csmNormal2", "csmRadius2", "csmMatrices2"]);
    const pcss = members.find((member) => member.name === "localShadowPcss")!;
    expect(members.find((member) => member.name === "csmFar2")!.offset).toBe(pcss.offset + 12 * 16);
    expect(members.at(-1)!.offset + 4 * 64).toBe(GENERATED_PBR_MATERIAL_LAYOUT.size);
  });
});

describe("programs with four or fewer cascades are unchanged (regression)", () => {
  it("generated GLSL is byte-identical and WGSL differs only by the appended material fields", () => {
    for (const cascades of [2, 3, 4]) for (const pcss of [false, true]) for (const local of [0, 6]) {
      const key = `${cascades}:${pcss ? "pcss" : ""}:${local}`;
      const program = generated(cascades, pcss ? { [PCSS]: true } : {}, local);
      expect(sha(`${program.vertex}\0${program.fragment}`), `${key}:glsl`).toBe(BASELINE[`${key}:glsl`]);
      const wgsl = createGeneratedPbrProgram(program.descriptor!);
      expect(sha(stripPacked(`${wgsl.vertex}\0${wgsl.fragment}`)), `${key}:wgsl`).toBe(BASELINE[`${key}:wgsl`]);
      expect(program.fragment).not.toContain("u_csmFar2");
    }
  });

  it("graph shadow variants with 1..4 cascades emit the same sources", () => {
    const material = createCustomShaderMaterial(shaderGraph.material({ graph: GRAPH } as never).custom!);
    try {
      for (const mask of [16, 48, 80, 112, 24, 242]) {
        const src = globalShaderSource(material.graphShadowVariant(material.shaderKey, mask)!)!;
        const text = `${src.vertex}\0${src.fragment}\0${src.webgpu?.vertex ?? ""}\0${src.webgpu?.fragment ?? ""}`.replace(/custom-[0-9a-f]+/g, "custom-X");
        expect(sha(text), `graph:${mask}`).toBe(BASELINE[`graph:${mask}`]);
        expect(text).not.toContain("u_graphCascadeSplits2");
      }
    } finally { material.dispose(); }
  });
});

function nativeDevice() {
  const modules: string[] = [];
  const native: WebGPUDeviceLike = {
    queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: async () => {} },
    createBuffer({ label, size, usage }) { return { label, size, usage, destroy() {} }; },
    createTexture({ label }) { return { label, createView: (descriptor) => ({ label, descriptor }), destroy() {} }; },
    createSampler() { return {}; },
    createShaderModule({ code }) { modules.push(code); return {}; },
    createBindGroupLayout() { return {}; },
    createPipelineLayout() { return {}; },
    createRenderPipeline() { return { getBindGroupLayout: () => ({}) }; },
    createBindGroup() { return {}; },
    createCommandEncoder() {
      return { beginRenderPass: () => ({ setPipeline() {}, setVertexBuffer() {}, setIndexBuffer() {}, setBindGroup() {}, draw() {}, drawIndexed() {}, end() {} }), finish: () => ({}) };
    },
    destroy() {}
  };
  return { native, modules };
}

describe("portable graph receivers with 5..8 cascades", () => {
  it.each([5, 6, 7, 8])("%i cascades: packed variant declares ceil(n / 2) textures, one shared kernel and the second split lane", (count) => {
    const material = createCustomShaderMaterial(shaderGraph.material({ graph: GRAPH } as never).custom!);
    try {
      const key = material.graphShadowVariant(material.shaderKey, graphMask(count))!;
      expect(key).toBeDefined();
      const src = globalShaderSource(key)!;
      const textures = Math.ceil(count / 2);
      for (let i = 0; i < 4; i += 1) expect(src.fragment.includes(`uniform sampler2D u_graphCascadeTexture${i};`)).toBe(i < textures);
      expect(src.fragment).toContain(`@aura3d-graph-cascades:${count}`);
      expect(src.fragment).toContain(`uniform mat4 u_graphCascadeMatrices[${count}];`);
      expect(src.fragment).toContain("uniform vec4 u_graphCascadeSamples[32];");
      expect(src.fragment).toContain("uniform vec4 u_graphCascadeSplits2;");
      expect(src.fragment).toContain("auraGraphCascadeIndex8(viewDepth, count)");
      expect(src.webgpu!.fragment).toContain("aura.u_graphCascadeSplits2");
      expect(src.fragment).not.toContain("@graph-shadow");
    } finally { material.dispose(); }
  });

  it("rejects the packed bit without sun cascades", () => {
    const material = createCustomShaderMaterial(shaderGraph.material({ graph: GRAPH } as never).custom!);
    try { expect(material.graphShadowVariant(material.shaderKey, 256)).toBeUndefined(); } finally { material.dispose(); }
  });

  it.runIf(glslang)("graph GLSL links for 5..8 cascades (with local and contact shadows)", () => {
    const material = createCustomShaderMaterial(shaderGraph.material({ graph: GRAPH } as never).custom!);
    try {
      for (const count of [5, 6, 7, 8]) for (const extra of [0, 8 | 128]) {
        const src = globalShaderSource(material.graphShadowVariant(material.shaderKey, graphMask(count) | extra)!)!;
        glslValid(src.vertex, src.fragment);
      }
    } finally { material.dispose(); }
  });

  it.runIf(naga)("graph WGSL validates for 5..8 cascades (through the WebGPU binding injector)", async () => {
    const mock = nativeDevice();
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => mock.native }, device: mock.native });
    const material = createCustomShaderMaterial(shaderGraph.material({ graph: GRAPH } as never).custom!);
    try {
      for (const count of [5, 6, 7, 8]) for (const extra of [0, 8 | 128]) {
        ShaderModule.fromLibrary(new ShaderLibrary(), material.graphShadowVariant(material.shaderKey, graphMask(count) | extra)!).compile(device);
      }
      expect(mock.modules.length).toBe(16);
      expect(mock.modules.some((code) => code.includes("u_graphCascadeSplits2: vec4"))).toBe(true);
      wgslValid(mock.modules);
    } finally { material.dispose(); device.dispose(); }
  });
});

describe("WebGL2 mock device: ForwardPass binds a 6-level packed clipmap", () => {
  const nearest = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });
  const matrix = (k: number) => new Float32Array([1 / (k + 1), 0, 0, 0, 0, 1 / (k + 1), 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 1]);
  function packedShadow(count: number, textures: readonly Texture[], halves = true): ForwardShadowMapOptions {
    const cascades: ForwardShadowCascadeOptions[] = Array.from({ length: count }, (_, index) => ({
      index, near: index * 10, far: (index + 1) * 10, blendStart: (index + 1) * 10,
      shadowMap: {
        texture: new TextureBinding({ name: "u_shadowMapTexture", texture: textures[index >> 1]!, sampler: nearest, required: true }),
        lightMatrix: matrix(index), strength: 1, bias: 0.001, slopeBias: 1, normalBias: 0.01 * (index + 1), texelSize: [1 / 64, 1 / 64],
        ...(halves ? { packedHalf: (index & 1) as 0 | 1 } : {})
      }
    }));
    return { ...cascades[0]!.shadowMap, cascades };
  }

  async function draw(shadowMap: ForwardShadowMapOptions) {
    const { createTrustedQrFlags } = await import("../../../packages/rendering/src/contracts/core");
    const { setRendererQrFlags } = await import("../../../packages/rendering/src/renderer/FrameGraph");
    const { createPrimitiveGeometry } = await import("../../../packages/rendering/src/geometry/Primitives");
    const { PBRMaterial } = await import("../../../packages/rendering/src/PBRMaterial");
    const { ForwardPass } = await import("../../../packages/rendering/src/ForwardPass");
    const { DirectionalLight } = await import("@aura3d/scene");
    const device = new MockRenderDevice();
    setRendererQrFlags(createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_MATERIALS: true, A3D_QR_LIGHTING: true }), device);
    const geometry = createPrimitiveGeometry("box", undefined, { primitiveSegments: "full" });
    const material = new PBRMaterial({ name: "packed-receiver" });
    const lights = [{ kind: "directional", color: [1, 1, 1], intensity: 3, position: [0, 0, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0,
      castsShadow: true, layerMask: 0xffffffff, source: new DirectionalLight("sun") }];
    try {
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry, material, receiveShadow: true }], lights, shadowMap, cameraPosition: [0, 0, 5] } as never).execute({ device, width: 8, height: 8 });
      return device.drawCommands.at(-1)!;
    } finally { material.dispose(); geometry.dispose(); device.dispose(); }
  }

  it("binds three textures and sizes the split / matrix uniforms for six levels", async () => {
    const textures = [0, 1, 2].map((i) => new Texture({ width: 128, height: 64, format: "rgba16f", label: `packed-${i}` }));
    try {
      const command = await draw(packedShadow(6, textures));
      const uniforms = command.uniforms!;
      expect((uniforms.get("u_shadowMapTexture") as TextureBinding).texture).toBe(textures[0]);
      expect((uniforms.get("u_csmMap1") as TextureBinding).texture).toBe(textures[1]);
      expect((uniforms.get("u_csmMap2") as TextureBinding).texture).toBe(textures[2]);
      expect(uniforms.has("u_csmMap3")).toBe(false);
      expect(Array.from(uniforms.get("u_csmFar") as Float32Array)).toEqual([10, 20, 30, 40]);
      expect(Array.from(uniforms.get("u_csmFar2") as Float32Array)).toEqual([50, 60, 0, 0]);
      expect((uniforms.get("u_csmMatrices") as Float32Array).length).toBe(64);
      expect((uniforms.get("u_csmMatrices2") as Float32Array).length).toBe(64);
      expect((uniforms.get("u_csmMatrices2") as Float32Array)[16]).toBeCloseTo(1 / 6, 6);
      expect((uniforms.get("u_csmNormal2") as Float32Array)[1]).toBeCloseTo(0.06, 6);
      // The receiver keeps level-local texel size: taps are mapped into the half per sample.
      expect(Array.from(uniforms.get("u_shadowMapTexelSize") as Float32Array | number[])).toEqual([1 / 64, 1 / 64]);
    } finally { for (const texture of textures) texture.dispose(); }
  });

  it("rejects 5..8 cascades that do not pack two levels per texture", async () => {
    const textures = [0, 1, 2, 3, 4, 5].map((i) => new Texture({ width: 64, height: 64, format: "rgba16f", label: `flat-${i}` }));
    try {
      await expect(draw(packedShadow(6, textures, false))).rejects.toThrow(/pack two levels/);
    } finally { for (const texture of textures) texture.dispose(); }
  });
});
