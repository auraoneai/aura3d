/**
 * Packed `shadows.vsm` clipmaps (5..8 levels, two per texture) outside the cascade receivers:
 * - single-map receivers (legacy PBR / skinned GLSL, `a3d_shadow` author chunk and the catchers / visual materials built
 *   on it, the native WebGPU PBR programs) declare `u_shadowMapPacked` and clamp every tap to the level's half;
 * - the comparison lookup chunk (`a3d_prd02_shadow_lookup`) samples all eight levels with `A3D_CASCADE_COUNT` 5..8 and
 *   preprocesses to the same source as before for up to four cascades.
 * GLSL with glslangValidator, WGSL with naga, plus the WebGL2 mock ForwardPass binding and the shadow-system frame.
 */
import { describe, expect, it, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { ShaderModule } from "../../../packages/rendering/src/ShaderModule";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { causticsMaterial, strataMaterial } from "../../../packages/engine/src/agent-api/nodes/material.visual";
import { SHADOW_RECEIVE_CHUNK_GLSL, SHADOW_RECEIVE_SOFTNESS_CHUNK_GLSL } from "../../../packages/rendering/src/shaders/chunks/shadow_receive.glsl";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { Sampler } from "../../../packages/rendering/src/Sampler";
import { Material } from "../../../packages/rendering/src/Material";
import { createShadowSystem } from "../../../packages/rendering/src/shadows/ShadowSystem";
import { bindShadowFrameUniforms } from "../../../packages/rendering/src/shadows/ShadowFrameBinding";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { PerspectiveCamera } from "@aura3d/scene";

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"], { encoding: "utf8" }).status === 0;

function glslValid(sources: readonly { vertex?: string; fragment: string }[]): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-vsm-single-glsl-"));
  try {
    for (const [index, { vertex, fragment }] of sources.entries()) {
      const files = [];
      if (vertex) { writeFileSync(join(dir, `${index}.vert`), vertex); files.push(join(dir, `${index}.vert`)); }
      writeFileSync(join(dir, `${index}.frag`), fragment); files.push(join(dir, `${index}.frag`));
      const res = spawnSync("glslangValidator", vertex ? ["-l", ...files] : files, { encoding: "utf8" });
      expect(res.status, `${index}: ${res.stdout}${res.stderr}`).toBe(0);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function wgslValid(sources: readonly string[]): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-vsm-single-wgsl-"));
  try {
    for (const [index, source] of sources.entries()) {
      const file = join(dir, `${index}.wgsl`);
      writeFileSync(file, source);
      expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), source.slice(0, 120)).not.toThrow();
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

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

/** Every stock GLSL program that receives the sun map, preprocessed as the WebGL2 device sees it. */
function stockSunReceivers(): { name: string; vertex: string; fragment: string }[] {
  const library = createDefaultShaderLibrary();
  const device = new MockRenderDevice();
  const programs = vi.spyOn(device, "createShaderProgram");
  const out: { name: string; vertex: string; fragment: string }[] = [];
  for (const name of library.names()) {
    const pair = library.get(name);
    if (!pair.fragment.includes("u_shadowMapTexelSize")) continue;
    programs.mockClear();
    ShaderModule.fromLibrary(library, name).compile(device);
    const source = programs.mock.calls.at(-1)![0];
    out.push({ name, vertex: source.vertex, fragment: source.fragment });
  }
  device.dispose();
  return out;
}

const AUTHOR = {
  glsl: { fragment: "#include <a3d_shadow>\nout vec4 outColor;\nvoid main() { outColor = vec4(a3dSunShadow(vec3(0.0), vec3(0.0, 1.0, 0.0), vec3(0.0, 1.0, 0.0))); }" },
  wgsl: { fragment: "#include <a3d_shadow>\n@fragment fn fs_main() -> @location(0) vec4f { return vec4f(a3dSunShadow(vec3f(0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 1.0, 0.0))); }" }
};

describe("single-map sun receivers clamp taps to a packed level's half", () => {
  it("every stock GLSL sun receiver declares u_shadowMapPacked and routes its taps through a3dShadowPackedUv", () => {
    const receivers = stockSunReceivers();
    expect(receivers.length).toBeGreaterThanOrEqual(6);
    for (const { name, fragment } of receivers) {
      expect(fragment, name).toContain("uniform float u_shadowMapPacked;");
      expect(fragment, name).toContain("texture(u_shadowMapTexture, a3dShadowPackedUv(uv + offset))");
      expect(fragment, name).not.toMatch(/texture\(u_shadowMapTexture, uv \+/);
    }
  });

  it.runIf(glslang)("stock GLSL sun receivers compile and link", () => {
    glslValid(stockSunReceivers());
  });

  it("the a3d_shadow author chunk clamps its PCF and PCSS taps on both backends", () => {
    const material = createCustomShaderMaterial(AUTHOR);
    try {
      expect(material.sources.glsl.fragment).toContain("texture(u_shadowMapTexture, a3dShadowPackedUv(uv + offset))");
      expect(material.sources.glsl.fragment).toContain("texture(u_shadowMapTexture, a3dShadowPackedUv(uv + tap))");
      expect(material.sources.wgsl!.fragment).toContain("a3dShadowPackedUv(level, aura.u_shadowMapPacked, aura.u_shadowMapTexelSize.y)");
    } finally { material.dispose(); }
  });

  it.runIf(glslang)("a3d_shadow GLSL compiles", () => {
    const material = createCustomShaderMaterial(AUTHOR);
    try { glslValid([{ vertex: material.sources.glsl.vertex, fragment: material.sources.glsl.fragment }]); } finally { material.dispose(); }
  });

  it.runIf(naga)("a3d_shadow, strata and caustics WGSL and the native WebGPU PBR programs validate", async () => {
    const mock = nativeDevice();
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => mock.native }, device: mock.native });
    const materials = [createCustomShaderMaterial(AUTHOR), createCustomShaderMaterial(strataMaterial().custom!), createCustomShaderMaterial(causticsMaterial().custom!)];
    try {
      for (const material of materials) expect(material.compile(device).ok).toBe(true);
      const library = createDefaultShaderLibrary();
      for (const name of ["aura3d/pbr-direct", "aura3d/instanced-pbr"]) ShaderModule.fromLibrary(library, name).compile(device);
      const packed = mock.modules.filter((code) => code.includes("fn a3dShadowPackedUv("));
      expect(packed.some((code) => code.includes("aura.u_shadowMapPacked"))).toBe(true);
      expect(packed.some((code) => code.includes("u_draw.shadowParams1.y"))).toBe(true);
      expect(packed.length).toBeGreaterThanOrEqual(4);
      wgslValid(mock.modules);
    } finally { for (const material of materials) material.dispose(); device.dispose(); }
  });

  async function legacyDraw(packedHalf?: 0 | 1, stagesReadPacked = true) {
    const { createTrustedQrFlags } = await import("../../../packages/rendering/src/contracts/core");
    const { setRendererQrFlags } = await import("../../../packages/rendering/src/renderer/FrameGraph");
    const { createPrimitiveGeometry } = await import("../../../packages/rendering/src/geometry/Primitives");
    const { PBRMaterial } = await import("../../../packages/rendering/src/PBRMaterial");
    const { ForwardPass } = await import("../../../packages/rendering/src/ForwardPass");
    const { DirectionalLight } = await import("@aura3d/scene");
    const device = new MockRenderDevice();
    setRendererQrFlags(createTrustedQrFlags({}), device);
    if (!stagesReadPacked) {
      const create = device.createShaderProgram.bind(device);
      device.createShaderProgram = (sources) => Object.assign(create(sources), { clampsPackedSunMap: false });
    }
    const geometry = createPrimitiveGeometry("box", undefined, { primitiveSegments: "full" });
    const material = new PBRMaterial({ name: "legacy-receiver" });
    const texture = new Texture({ width: 128, height: 64, format: "rgba16f", label: "packed" });
    const matrix = new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.1, 0, 0.1, 0.2, 0, 1]);
    const shadowMap = {
      texture: new TextureBinding({ name: "u_shadowMapTexture", texture, sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }), required: true }),
      lightMatrix: matrix, strength: 1, bias: 0.001, slopeBias: 1, texelSize: [1 / 64, 1 / 64] as [number, number],
      ...(packedHalf !== undefined ? { packedHalf } : {})
    };
    const lights = [{ kind: "directional", color: [1, 1, 1], intensity: 3, position: [0, 0, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0,
      castsShadow: true, layerMask: 0xffffffff, source: new DirectionalLight("sun") }];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry, material }], lights, shadowMap } as never).execute({ device, width: 8, height: 8 });
      const command = device.drawCommands.at(-1)!;
      return { uniforms: command.uniforms!, matrix, warned: warn.mock.calls.some(([m]) => String(m).includes("SHADOW_PACKED_RECEIVER_UNCLAMPED")) };
    } finally { warn.mockRestore(); material.dispose(); geometry.dispose(); texture.dispose(); device.dispose(); }
  }

  it("WebGL2 mock: a legacy PBR draw gets the half code with its level-local matrix and texel size", async () => {
    for (const half of [0, 1] as const) {
      const { uniforms, matrix, warned } = await legacyDraw(half);
      expect(uniforms.get("u_shadowMapPacked")).toBe(half + 1);
      expect(Array.from(uniforms.get("u_shadowMapMatrix") as Float32Array)).toEqual(Array.from(matrix));
      expect(Array.from(uniforms.get("u_shadowMapTexelSize") as number[])).toEqual([1 / 64, 1 / 64]);
      expect(warned).toBe(false);
    }
    // A hand-written WGSL twin that never reads the uniform (Where the Wind Wanders) gets the remapped matrix instead.
    const twin = await legacyDraw(1, false);
    expect((twin.uniforms.get("u_shadowMapMatrix") as Float32Array)[0]).toBeCloseTo(0.25);
    expect((twin.uniforms.get("u_shadowMapTexelSize") as number[])[0]).toBeCloseTo(1 / 128);
    expect(twin.warned).toBe(true);
    const plain = await legacyDraw();
    expect(plain.uniforms.get("u_shadowMapPacked")).toBe(0);
  });
});

/* ------------------------------------------------------------------------------------------ lookup chunk */

/** The registered chunk before packed levels: the published text plus the three 5.7.0 softness edits. */
const PRE_PACKED_CHUNK = [
  ["uniform float u_prd02ShadowStrength;                // 0..1 receive strength\n",
    "uniform float u_prd02ShadowStrength;                // 0..1 receive strength\nuniform float u_prd02ShadowSoftness;                // kernel scale in texels (shadow.softness); <= 0 reads as 1\n"],
  ["#elif A3D_SHADOW_FILTER == 2\n", "#elif A3D_SHADOW_FILTER == 2\n  texel *= u_prd02ShadowSoftness > 0.0 ? u_prd02ShadowSoftness : 1.0;\n"],
  ["  float radius = texel * 1.5;\n", "  float radius = texel * 1.5 * (u_prd02ShadowSoftness > 0.0 ? u_prd02ShadowSoftness : 1.0);\n"]
].reduce((source, [a, b]) => source.replace(a!, b!), SHADOW_RECEIVE_CHUNK_GLSL);

const lookupProgram = (chunk: string, count: number, filter: number) => `#version 300 es
precision highp float;
precision highp int;
#define A3D_CASCADE_COUNT ${count}
#define A3D_SHADOW_FILTER ${filter}
${chunk}
in vec3 v_world;
out vec4 color;
void main() { color = vec4(a3d_sunShadow(v_world, vec3(0.0, 1.0, 0.0), length(v_world)) * a3d_localShadow(0, v_world, vec3(0.0, 1.0, 0.0))); }
`;

function preprocess(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "a3d-vsm-lookup-pp-"));
  try {
    writeFileSync(join(dir, "s.frag"), source);
    return execFileSync("glslangValidator", ["-E", join(dir, "s.frag")], { encoding: "utf8" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("comparison lookup chunk with a packed clipmap", () => {
  it("declares levels 4..7, clamps taps per half and selects among eight levels only for A3D_CASCADE_COUNT > 4", () => {
    expect(SHADOW_RECEIVE_SOFTNESS_CHUNK_GLSL).toContain("#if A3D_CASCADE_COUNT > 4\nuniform mat4 u_prd02CascadeMatrix2[4];");
    expect(SHADOW_RECEIVE_SOFTNESS_CHUNK_GLSL).toContain("proj.xy = vec2((clamp(proj.x, edge, 1.0 - edge) + float(a3d_packedHalf)) * 0.5, proj.y);");
    expect(SHADOW_RECEIVE_SOFTNESS_CHUNK_GLSL).toContain("float a3d_cascadeFar(int c)");
    // The published constant is unchanged.
    expect(SHADOW_RECEIVE_CHUNK_GLSL).not.toContain("u_prd02CascadeMatrix2");
  });

  it.runIf(glslang)("compiles for 1..8 cascades and every filter", () => {
    const sources = [];
    for (let count = 1; count <= 8; count += 1) for (const filter of [1, 2, 3]) sources.push({ fragment: lookupProgram(SHADOW_RECEIVE_SOFTNESS_CHUNK_GLSL, count, filter) });
    glslValid(sources);
  });

  it.runIf(glslang)("up to four cascades preprocess to exactly the pre-packed chunk", () => {
    for (let count = 1; count <= 4; count += 1) for (const filter of [1, 2, 3]) {
      expect(preprocess(lookupProgram(SHADOW_RECEIVE_SOFTNESS_CHUNK_GLSL, count, filter)).replace(/\s+/g, " "))
        .toBe(preprocess(lookupProgram(PRE_PACKED_CHUNK, count, filter)).replace(/\s+/g, " "));
    }
  });

  it("the shadow system publishes 8 packed levels for the lookup chunk and the binding uploads levels 4..7", () => {
    const device = new MockRenderDevice();
    const system = createShadowSystem(device, {
      enabled: true, mapSize: 1024, cascades: 8, maxDistance: 300, splitLambda: 0.6, filter: "pcf", strength: 1, bias: 0, normalBias: 0.02,
      vsm: { levels: 8, level0ExtentMeters: 16, levelScaleFactor: 3, pageTexels: 128 }
    });
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 16 / 9, near: 0.1, far: 300 });
    camera.transform.setPosition(0, 6, 24);
    camera.updateCameraMatrices();
    const caster = { geometry: Geometry.box(), modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.5, 0, 1], label: "box" } as unknown as RenderItem;
    try {
      device.beginFrame(256, 256);
      const uniforms = system.update({
        camera: { viewProjectionMatrix: camera.viewProjectionMatrix, near: 0.1, far: 300 }, cameraPosition: [0, 6, 24],
        sun: { direction: [-0.4, -0.8, -0.45] }, casters: [caster], flags: resolveQrFlags({ options: { A3D_QR_LIGHTING: true } }), tier: QUALITY_TIERS.high
      });
      device.endFrame();
      expect(uniforms.cascadeTextures.filter(Boolean)).toHaveLength(4);
      expect(uniforms.cascadeTextures[0]!.width).toBe(2048);
      expect(uniforms.packedCascades?.levels).toBe(8);
      const fits = system.cascadeFits();
      expect(Array.from(uniforms.cascadeSplits)).toEqual(fits.slice(0, 4).map((fit) => Math.fround(fit.splitFar)));
      expect(Array.from(uniforms.packedCascades!.splits)).toEqual(fits.slice(4).map((fit) => Math.fround(fit.splitFar)));
      expect(Array.from(uniforms.packedCascades!.matrices.subarray(48, 64))).toEqual(Array.from(fits[7]!.viewProjection));
      expect(system.diagnostics().droppedFeatures.some((entry) => entry.startsWith("shadow.vsm.levels"))).toBe(false);
      const material = new Material({ name: "lookup-receiver", shaderKey: "aura3d/unlit" } as never);
      bindShadowFrameUniforms(material, uniforms, { normalBias: 0.02, strength: 1, softness: undefined });
      expect(material.getParameter("u_prd02CascadeSplits2")).toEqual(uniforms.packedCascades!.splits);
      expect(material.getParameter("u_prd02CascadeMatrix2")).toEqual(uniforms.packedCascades!.matrices);
      expect(material.getParameter("u_prd02CascadeTexelWorld2")).toEqual(uniforms.packedCascades!.texelWorld);
      material.dispose();
    } finally { system.dispose(); device.dispose(); }
  });
});
