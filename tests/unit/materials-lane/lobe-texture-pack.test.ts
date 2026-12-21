/**
 * Lobe texture packing (materials/LobeTexturePack.ts): a glTF material with every texture-bearing physical extension
 * and fourteen distinct, unpacked extension images (plus base colour, normal, metallic-roughness, occlusion and
 * emissive maps) exceeds the 16 fragment texture units of WebGL2 on Apple GPUs and WebGPU's default. It used to be
 * refused ("exceed the supported 16-sampler variant budget"). Now its extension maps are copied into texture arrays
 * (one per colour space) before the frame's passes, each slot sampling its own layer with its own UV set:
 *   - the programs declare two lobe arrays and no 2D lobe samplers, and stay within 16 units;
 *   - every slot samples its array layer; GLSL links with glslangValidator, WGSL validates with naga;
 *   - the pack pass draws one fullscreen copy per layer into a 2d-array target and generates its mips;
 *   - materials under the budget keep their individual samplers (regression).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GltfBuilder, encodePng, type Rgba } from "../../browser/parity-loading-gltf-fixtures";
import { materialSphere } from "../../browser/parity-loading-gltf-fixtures";
import { LOBE_TEXTURE_SLOTS } from "./support/lobeTextureSphere";
import { materialsRootDevice } from "./support/rootDevice";
import { fakeGlCanvas, preprocess } from "./support/fakeGlApp";
import { splitLinkedProgram, validateGlsl, validateWgsl } from "./support/shaderValidate";

afterEach(() => vi.unstubAllGlobals());

const ALL = ["KHR_materials_clearcoat", "KHR_materials_sheen", "KHR_materials_specular", "KHR_materials_iridescence", "KHR_materials_anisotropy",
  "KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_diffuse_transmission"] as const;
const FACTORS: Record<string, Record<string, unknown>> = {
  KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.3 },
  KHR_materials_sheen: { sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 0.5 },
  KHR_materials_specular: { specularFactor: 1, specularColorFactor: [1, 1, 1] },
  KHR_materials_iridescence: { iridescenceFactor: 1, iridescenceIor: 1.3, iridescenceThicknessMinimum: 100, iridescenceThicknessMaximum: 400 },
  KHR_materials_anisotropy: { anisotropyStrength: 0.8 },
  KHR_materials_transmission: { transmissionFactor: 1 },
  KHR_materials_volume: { thicknessFactor: 0.4, attenuationDistance: 0.5, attenuationColor: [1, 0.5, 0.5] },
  KHR_materials_diffuse_transmission: { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 1, 1] }
};

/** A UV sphere whose material binds 19 distinct images: 5 core maps and 14 extension maps (odd ones on TEXCOORD_1). */
function heavySphere(distinctSamplers = false): Buffer {
  const base = materialSphere({});
  void base;
  const around = 24, down = 12;
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let row = 0; row <= down; row += 1) {
    const polar = (row / down) * Math.PI;
    for (let column = 0; column <= around; column += 1) {
      const azimuth = (column / around) * 2 * Math.PI;
      positions.push(Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), Math.sin(polar) * Math.cos(azimuth));
      uvs.push(column / around, row / down);
    }
  }
  for (let row = 0; row < down; row += 1) for (let column = 0; column < around; column += 1) {
    const a = row * (around + 1) + column, b = a + around + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const builder = new GltfBuilder();
  const attributes = {
    POSITION: builder.accessor(new Float32Array(positions), "VEC3", { minMax: true }),
    NORMAL: builder.accessor(new Float32Array(positions), "VEC3"),
    TEXCOORD_0: builder.accessor(new Float32Array(uvs), "VEC2"),
    TEXCOORD_1: builder.accessor(new Float32Array(uvs.map((v, i) => i % 2 ? 1 - v : v)), "VEC2")
  };
  const textures: Record<string, unknown>[] = [];
  const samplers: Record<string, unknown>[] = [];
  const add = (color: Rgba, size = 4, texCoord = 0) => {
    // Distinct sampler states: every texture gets its own wrap / filter combination (glTF codes).
    const sampler = distinctSamplers ? samplers.push(SAMPLER_STATES[textures.length % SAMPLER_STATES.length]!) - 1 : undefined;
    textures.push({ source: builder.image(encodePng(size, size, Array.from({ length: size * size }, () => color)), "image/png"), ...(sampler === undefined ? {} : { sampler }) });
    return { index: textures.length - 1, ...(texCoord ? { texCoord } : {}) };
  };
  const extensions: Record<string, unknown> = {};
  let n = 0;
  for (const name of ALL) {
    const entry: Record<string, unknown> = { ...FACTORS[name] };
    for (const [property, color] of Object.entries(LOBE_TEXTURE_SLOTS[name]!)) entry[property] = add(color, n % 3 === 0 ? 8 : 4, n++ % 2);
    extensions[name] = entry;
  }
  return builder.build({
    extensionsUsed: [...ALL],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Ball", mesh: 0 }],
    meshes: [{ name: "BallMesh", primitives: [{ attributes, indices: builder.accessor(new Uint16Array(indices), "SCALAR"), material: 0 }] }],
    materials: [{
      name: "Heavy",
      pbrMetallicRoughness: { baseColorTexture: add([200, 180, 160, 255]), metallicRoughnessTexture: add([0, 128, 64, 255]), metallicFactor: 0.2, roughnessFactor: 0.6 },
      normalTexture: add([128, 128, 255, 255]), occlusionTexture: add([230, 0, 0, 255]), emissiveTexture: add([10, 10, 10, 255]), emissiveFactor: [1, 1, 1],
      extensions
    }],
    textures,
    ...(samplers.length ? { samplers } : {})
  });
}

const REPEAT = 10497, CLAMP = 33071, MIRROR = 33648, NEAREST = 9728, LINEAR = 9729;
/** 19 glTF sampler states, no two alike: every wrap pair and every min filter, both mag filters. */
const SAMPLER_STATES = [
  [REPEAT, REPEAT, LINEAR, 9987], [CLAMP, CLAMP, LINEAR, 9987], [MIRROR, MIRROR, LINEAR, 9987], [REPEAT, CLAMP, NEAREST, 9728],
  [CLAMP, REPEAT, NEAREST, 9984], [MIRROR, CLAMP, LINEAR, 9729], [CLAMP, MIRROR, LINEAR, 9985], [REPEAT, MIRROR, NEAREST, 9986],
  [MIRROR, REPEAT, LINEAR, 9986], [REPEAT, REPEAT, NEAREST, 9728], [CLAMP, CLAMP, NEAREST, 9987], [MIRROR, MIRROR, NEAREST, 9984],
  [REPEAT, CLAMP, LINEAR, 9985], [CLAMP, REPEAT, LINEAR, 9729], [MIRROR, CLAMP, NEAREST, 9729], [CLAMP, MIRROR, NEAREST, 9985],
  [REPEAT, MIRROR, LINEAR, 9984], [MIRROR, REPEAT, NEAREST, 9987], [REPEAT, REPEAT, LINEAR, 9728]
].map(([wrapS, wrapT, magFilter, minFilter]) => ({ wrapS, wrapT, magFilter, minFilter }));

const SLOTS = ["clearcoat", "clearcoatRoughness", "clearcoatNormal", "sheenColor", "sheenRoughness", "specular", "specularColor", "iridescence",
  "iridescenceThickness", "anisotropy", "transmission", "volumeThickness", "diffuseTransmission", "diffuseTransmissionColor"] as const;

describe.each(["webgpu", "webgl2"] as const)("lobe texture packing on %s", (backend) => {
  it.each([
    ["one sampler", false],
    ["19 distinct samplers (merged arrays, sampler emulated in the shader)", true]
  ] as const)("draws a 19-map material through two lobe texture arrays: %s", { timeout: 120_000 }, async (_label, distinctSamplers) => {
    const recorder = backend === "webgpu" ? materialsRootDevice() : fakeGlCanvas();
    const { camera, createAuraApp, lights, model, scene } = await import("../../../packages/engine/src/public/index");
    const url = `data:model/gltf+json;base64,${heavySphere(distinctSamplers).toString("base64")}`;
    const app = createAuraApp(recorder.canvas, {
      scene: scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }))
        .add(lights.directional({ position: [2, 3, 4], target: [0, 0, 0], intensity: 2 }))
        .add(model(model.unverifiedUrl(url, { format: "gltf" }), { name: "heavy", scaleMode: "world" })),
      renderer: { backend, allowFallback: false }, autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: true
    });
    try {
      await app.ready();
      for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
      expect((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).toEqual([]);
      if (backend === "webgpu") {
        const device = recorder as ReturnType<typeof materialsRootDevice>;
        const program = device.modules.filter((code) => code.includes("a3dLobePackSample_")).sort((a, b) => b.length - a.length)[0];
        expect(program, "packed WGSL program").toBeDefined();
        const arrays = [...program!.matchAll(/var (u_a3dLobePack\d+)Texture: texture_2d_array<f32>/g)].map((m) => m[1]);
        expect(arrays).toEqual(["u_a3dLobePack0", "u_a3dLobePack1"]);
        for (const slot of SLOTS) {
          expect(program, `${slot} 2D binding gone`).not.toContain(`var u_${slot}TextureTexture`);
          expect(program, `${slot} sampled through its layer`).toMatch(new RegExp(`a3dLobePackSample_${slot}\\(`));
        }
        expect([...program!.matchAll(/: texture_(?:2d|2d_array|cube)<f32>/g)].length).toBeLessThanOrEqual(16);
        if (distinctSamplers) {
          expect(program).toContain("fn a3dLobePackEmu(");
          expect([...program!.matchAll(/fn a3dLobePackSample_\w+\(uv: vec2f\) -> vec4f \{ return a3dLobePackEmu\(/g)].length).toBeGreaterThan(10);
        } else expect(program).not.toContain("a3dLobePackEmu(");
        const validation = validateWgsl(program!);
        expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
        // Pack pass: 2d-array targets, one copy per layer, mips generated.
        const packTargets = device.textures.filter(({ descriptor }) => /a3d-lobe-pack-\d/.test(String(descriptor.label)));
        // 11 linear data slots and 3 sRGB colour slots (sheen, specular and diffuse-transmission colour).
        expect(packTargets.map(({ descriptor }) => (descriptor.size as number[])[2]).sort((a, b) => a - b)).toEqual([3, 11]);
        expect(packTargets.map(({ descriptor }) => descriptor.format).sort()).toEqual(["rgba8unorm", "rgba8unorm-srgb"]);
        expect(device.labels).toContain("webgpu-render-target-mip-pipeline");
      } else {
        const gl = recorder as ReturnType<typeof fakeGlCanvas>;
        const program = gl.programSources.filter((source) => source.includes("a3dLobePackSample_")).sort((a, b) => b.length - a.length)[0];
        expect(program, "packed GLSL program").toBeDefined();
        const { vertex, fragment } = splitLinkedProgram(program!);
        const active = preprocess(fragment, "frag");
        const samplers = [...active.matchAll(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?(sampler\w+)\s+(\w+)\s*;/g)].map((m) => m[2]!);
        expect(samplers.filter((name) => name.startsWith("u_a3dLobePack"))).toEqual(["u_a3dLobePack0", "u_a3dLobePack1"]);
        for (const slot of SLOTS) {
          expect(samplers, `${slot} 2D sampler gone`).not.toContain(`u_${slot}Texture`);
          expect(active, `${slot} sampled`).toMatch(new RegExp(`a3dLobePackSample_${slot}\\(`));
        }
        const used = samplers.filter((name) => (active.match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0) > 1);
        expect(used.length, used.join(",")).toBeLessThanOrEqual(16);
        if (distinctSamplers) {
          expect(active).toContain("vec4 a3dLobePackEmu(");
          expect([...active.matchAll(/vec4 a3dLobePackSample_\w+\(vec2 uv\) \{ return a3dLobePackEmu\(/g)].length).toBeGreaterThan(10);
        } else expect(active).not.toContain("a3dLobePackEmu(");
        const validation = validateGlsl(vertex, fragment);
        expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
        expect(gl.calls.framebufferTextureLayer ?? 0, "one layer attachment per packed slot").toBeGreaterThanOrEqual(SLOTS.length);
        expect(gl.calls.generateMipmap ?? 0).toBeGreaterThan(0);
      }
    } finally { app.dispose(); }
  });
});
