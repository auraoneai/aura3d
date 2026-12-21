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
// Re-recorded after lighting.clustered moved cluster slices to exponential depth (GLSL/WGSL cluster lookup changed);
// graph:242 (a contact receiver) re-recorded for the per-light contact-shadow mask atlas. The packed-level code is
// still absent from every 1..4-cascade program (asserted below).
const BASELINE: Readonly<Record<string, string>> = {
  "2::0:glsl": "342872192fb6e219bdf2587fc82c147b4619b465ad4f6e2a4fd7068b6ec28a0d",
  "2::0:wgsl": "edd1b66e54da45a0b48eda837a2be1582a708224a91c95fad444353c23774ee5",
  "2::6:glsl": "cc19761baa6dcd1aa928b7fad0f1e1de54fb7fa1439bdc9799eddbe77ab212af",
  "2::6:wgsl": "77338e7c265833a1c4b12c7704ba04b719cc26998a19ae4eb57e9d97c33a67a3",
  "2:pcss:0:glsl": "da371a621afb40bd28636adada79de84adbfbe10b7f8b82b975299ef3656f701",
  "2:pcss:0:wgsl": "67ebf4ea193b3d738cd4a9852873ee602ea168e57c5c184db92c892f3bd58bf2",
  "2:pcss:6:glsl": "ec11fe92b222f0722a9c26e8d2f1da18902ce4d9391d1a59a9a3419cb9a9b949",
  "2:pcss:6:wgsl": "74fc70acb93a51850c011ae48c410eaf80076d8b680dd88c5f301a87e9da57e0",
  "3::0:glsl": "3cbfd41f15c3f9f58798463188ac1d4c4a33697776fc3969f137305891ca23ad",
  "3::0:wgsl": "ac687d9aed89d3c2f849ddb954867dd11fd524c2dc2d22d20564b9b492eb39a2",
  "3::6:glsl": "de162ce1d56ed2d3df370224fdff2e962e8c58f46d084dfbe405a28a342fa719",
  "3::6:wgsl": "c6cfc1ca6b1de4ce05cdfa06b28927ebb1a4bdc69281336df2d4e3dbeb643692",
  "3:pcss:0:glsl": "12d40e4fb3d40a57688598cf0adebebbacf94c7e8402b368810559a7ac1feabd",
  "3:pcss:0:wgsl": "37c46893761bc58ab8a37730b95f36ee14dfcb31486d36f124c57c12b41100b0",
  "3:pcss:6:glsl": "b544afbe0e00a139db53dde44050c261ea9d5a7fa627c24f193407fef3784117",
  "3:pcss:6:wgsl": "b94d828a68adec27c91b1851b2b4aab9c697a9f55758a29f3d4534e272aa7eeb",
  "4::0:glsl": "b0a40b02ad1d0d4dd2eaa29b823e24027d61ec234b5f6832ff695befbcf5d58e",
  "4::0:wgsl": "e78730fbf66da235eb48724c02bb752dd03c0ada0ba3bd98e5837b7edbc324be",
  "4::6:glsl": "0e8f911fbbc2864e682ab08ad2468bb83df81838ffc236a66c2c98e777274018",
  "4::6:wgsl": "db0dff87507dce1f62c97240f63d467fce6f7b743d702b8c3943bd87350e9932",
  "4:pcss:0:glsl": "58391775df721b71ac8402a483e6eb06122ddf4406fb37d25552442a7e33b862",
  "4:pcss:0:wgsl": "63107b4a6dafa219b2b3a8cc66911125382b0016279ccc279dbe4f9768de4deb",
  "4:pcss:6:glsl": "64be826e598ccea8bf7987c5b7cef13b9bbba605eef2ecf7c410e041b91e27ec",
  "4:pcss:6:wgsl": "25fe09e10ad53f27c9da44ecc7913e8af2e8ccc17c3849f07e8388d05d2887be",
  // Graph receivers: shadow variant sources with the template-hash shader key normalised to custom-X.
  "graph:16": "5ed9658012a2ce13309174744e0decb446750f1b6d074964c886f75f3c05640a",
  "graph:48": "7660f674226058b9ecc27d7b7d3832e78a952f6fcfb7e00336f742f4b5d21ae0",
  "graph:80": "a5a3e27a594fde83d8370a96dd466f3eb7e968f6bb197c869124cabbf6780d7b",
  "graph:112": "5581d900c2687fc4e6e491a8d88d2d263131fafd97e78c581281ef16bca3c083",
  "graph:24": "fcf94d9b7e9c8ce2aff3ec4d61b9b0ab503994d8ab2e113aa87284e9daccfc4c",
  "graph:242": "e6c93f81ec909bbf53cae0e7a86df5b2922c98fcccefc9cf431f43febfcb3ed3"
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
    // The contact-shadow mask fields (declared only by programs that receive the mask) trail the packed fields.
    expect(members.slice(-7).map((member) => member.name)).toEqual(["csmFar2", "csmStart2", "csmNormal2", "csmRadius2", "csmMatrices2", "contactLayout", "contactSlots"]);
    const pcss = members.find((member) => member.name === "localShadowPcss")!;
    expect(members.find((member) => member.name === "csmFar2")!.offset).toBe(pcss.offset + 12 * 16);
    const matrices = members.find((member) => member.name === "csmMatrices2")!;
    expect(members.find((member) => member.name === "contactLayout")!.offset).toBe(matrices.offset + 4 * 64);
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
