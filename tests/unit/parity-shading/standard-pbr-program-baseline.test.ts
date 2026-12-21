import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import type { ProgramFeatures } from "../../../packages/rendering/src/contracts/program";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { GENERATED_PBR_MATERIAL_LAYOUT } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";

/**
 * The original 14073d764 baseline predates the expanded light, clipping and shadow layouts.
 * Regenerated at 9debd557a after comparing all 42 programs against that generator, and again for the materials lane
 * (2026-12-21): the lit diffuse term became the energy-preserving Oren-Nayar of KHR_materials_diffuse_roughness. Each hash
 * covers vertex source, a NUL byte and fragment source. Slot-free variants must continue
 * to omit the three extra samplers, even when the shared lighting implementation changes.
 * Print with A3D_PRINT_PROGRAM_BASELINE=1 after reviewing shader and layout changes.
 */
const flags: QrFlags = { values: {}, on: () => true };
const noLights = { clustered: false, dir: 0, hemisphere: false, point: 0, rect: 0, spot: 0 } as const;
const sun = { ...noLights, dir: 1 } as const;
const map = { uvSet: 0, transform: false } as const;

const VARIANTS: Readonly<Record<string, Partial<ProgramFeatures>>> = {
  "lit-plain": { lighting: "lit", lights: sun },
  "lit-hemisphere": { lighting: "lit", lights: { ...sun, hemisphere: true } },
  "lit-base-map": { lighting: "lit", lights: sun, maps: { baseColor: map } },
  "lit-all-core-maps": {
    lighting: "lit", lights: sun,
    maps: { baseColor: map, normal: map, metallicRoughness: map, occlusion: { uvSet: 1, transform: false }, emissive: map }
  },
  "lit-detail-maps": { lighting: "lit", lights: sun, maps: { bump: map, diffuseRoughness: map } },
  "lit-mask": { lighting: "lit", lights: sun, alphaMode: "mask", maps: { baseColor: map } },
  "lit-blend": { lighting: "lit", lights: sun, alphaMode: "blend" },
  "lit-double-sided-flat": { lighting: "lit", lights: sun, doubleSided: true, flatShading: true },
  "lit-vertex-colors": { lighting: "lit", lights: sun, vertexColors: true },
  "lit-instanced": { lighting: "lit", lights: sun, instancing: { color: true } },
  "lit-skinned": { lighting: "lit", lights: sun, features: { "prd06.deform": "skin4" } },
  "lit-shadowed": { lighting: "lit", lights: sun, shadows: { cascades: 1, pcfTaps: 4, localShadows: 0, contact: false } },
  "lit-point-spot-rect": { lighting: "lit", lights: { ...noLights, point: 1, spot: 1, rect: 1 } },
  "lit-fog": { lighting: "lit", lights: sun, fog: "linear" },
  "lit-environment": { lighting: "lit", lights: sun, environment: "equirect" },
  "lit-ibl": { lighting: "lit", lights: sun, environment: "pmrem-cube", features: { "prd02.ibl": true } },
  "lit-rim": { lighting: "lit", lights: sun, features: { "prd04.rim": true } },
  "lit-clearcoat": { lighting: "lit", lights: sun, extensions: [{ lobe: "clearcoat", bits: {}, maps: [] }] },
  "lit-direct-output": { lighting: "lit", lights: sun, features: { "a3d.output.srgb": true } },
  "unlit-plain": { lighting: "unlit" },
  "unlit-base-map": { lighting: "unlit", maps: { baseColor: map } }
};

const EXPECTED: Readonly<Record<string, string>> = {
  "lit-plain:glsl300es": "117cb4516f1dc5dfdb7371dab2cda27d91125292756795dedeb84f47a32e23e5",
  "lit-plain:wgsl": "c05765b6c9d8fafce4c006d1b9211382df3caeee258ec72bc99a0d07864fc370",
  "lit-hemisphere:glsl300es": "9c94755fb02e37d7ac187f746cec6dfa682116212f0046b30b1afa9a6f57830b",
  "lit-hemisphere:wgsl": "8526a220a526c454ed4b385df165e4fc29288aefc428a2f7cfaa076a0bbe2e3b",
  "lit-base-map:glsl300es": "37baf3a78e1d063ef89b7c1b54fcee8c8e8f5f24470e3615c7d992f54201f7d8",
  "lit-base-map:wgsl": "c15d0a77f075023789fc3bad1548c4762a503060fa4321bae8908eaa04cc85ae",
  "lit-all-core-maps:glsl300es": "719ac20e3480a56c2b2ff9cbb1a02b8be098db21d1660ea9290c96aca39052d7",
  "lit-all-core-maps:wgsl": "01663dd9922cfe87da1cacd6e58fcf4e236921334178a10838e9fdeee1bf7b8b",
  "lit-detail-maps:glsl300es": "4cfda5c563222baf503df4336fa8a9456d321df98f6d8cbf4ca18f9faf48be20",
  "lit-detail-maps:wgsl": "75ec0f16b790430a5c8a10c828bf8076d22ba6ce5741fd37e4fe13db05e9374f",
  "lit-mask:glsl300es": "c034d5e01d52840a5753964c4ddc18bb1448b9333725bf4aa8890aa5b3389bdd",
  "lit-mask:wgsl": "35c6b24d2a6048411ae67cece2add0b902f006290951deeaafc4b2223baf9b18",
  "lit-blend:glsl300es": "0cf6a636377f99e433d9cb175cba844d4322dda05b97ab4d3f310746d9324d20",
  "lit-blend:wgsl": "c8e57d63f431365bb87eebd5339a0d1e593b2c953a063be78c8172a880a48e05",
  "lit-double-sided-flat:glsl300es": "a3534a11a090877826d78a663bc11e8787e8e2762edb5bfeb58718a3935fa9de",
  "lit-double-sided-flat:wgsl": "cb538f102cc3b4fc2f440dea777e987dbd87a7bc7d0b3388ca614e4e53461c20",
  "lit-vertex-colors:glsl300es": "7899e1cc37467ec3ee61e99615bcc85f208e6d2bcccb995003f7db2b3e38c1da",
  "lit-vertex-colors:wgsl": "049fd55a0d335b26c1916778becf58f07dc41c0d07c1b020b2f11c02b829b507",
  "lit-instanced:glsl300es": "3382dcc87cd855ed77147fcc2bc76f5095abcd708e25444c696f31eb68862977",
  "lit-instanced:wgsl": "3adb5bd8f6c770908648d2fe8ddc526e9c10933b7090a11b2a1ac2f4a9a81a2c",
  "lit-skinned:glsl300es": "74e5bc4a161e3680a6b7515344b4f8556befc8db5c2412d80655066d9566469e",
  "lit-skinned:wgsl": "49875976e197dc3e5984ecfc92c7cb0543ee7a8e4447ab926c9b97a44451e37f",
  "lit-shadowed:glsl300es": "490fb7cd57f1429242973e6aabea52321a20d1462d1f442ab96ac25f6de8e9fe",
  "lit-shadowed:wgsl": "437a6dfd923590c30cc4a143b4fd13b6f0980ccc6f42aa3e4bb1cf079e0c32d8",
  "lit-point-spot-rect:glsl300es": "21c24e883002e18c73ac6bfd30f8dbb2e59e3bebb7a2870a36ef52671c2f0aee",
  "lit-point-spot-rect:wgsl": "3a6bb46caeaaf1e2f4f6f854f2befa53b940872372981ccb0a7793c2c8a49ff8",
  "lit-fog:glsl300es": "ea21466a732025ee596f5bd54ad43432308c896afc24a18574531db18dc761f4",
  "lit-fog:wgsl": "f241fbc3739e47f4de2c16253cdd6c4a8a60ca7cd60c5d663379dddf6cb4a9b3",
  "lit-environment:glsl300es": "f8ead0bc2fddc734d45b7a54c409731065c6e692b8868f1317aa8894e490284d",
  "lit-environment:wgsl": "a770d014c700759b9718dc9afaff2cbb2c27f06c6c9e5829cefc02e0ba4bac0a",
  "lit-ibl:glsl300es": "d9e112153fb3eb4b30fb7acb88e1c27424478734edef0def934bd7f000741536",
  "lit-ibl:wgsl": "9c1fb0aed4569919721cd3b28f87fba9455fe32c37898f6a8c8ea8a5aa979405",
  "lit-rim:glsl300es": "e23c87e9a86791e0998791c5421d839aadd765ae4cbc9cd2db8c14c7dfb8cd36",
  "lit-rim:wgsl": "63bfbd4a5b3dcb89335089719d2f0a24d32a9289aa5385171291777f29ffb710",
  "lit-clearcoat:glsl300es": "765cc8790dd4d37c9dafbed52db7578b7d97d0b7bc3286a4a9600a215005f42b",
  "lit-clearcoat:wgsl": "23c36de8f1ce2753f4c370502a0756ca023710e4c86b2118cddd3660aa43bf9f",
  "lit-direct-output:glsl300es": "cb27afdf015d668c82bf8f4bd216ed7f013dc1757b89267f96f93828cb9b3b20",
  "lit-direct-output:wgsl": "ebc219b6dedb0f1011b7df2f26d363eef26f0242b14073e369d2c3e4debac9b2",
  "unlit-plain:glsl300es": "07b441e67b68ed365aa6cb60ac5d18ac6e69e05c193d6888883751e8e22fd347",
  "unlit-plain:wgsl": "e943cc917ad3aac7c5db2773ee9c1a95bcbef9079ed85b6ed7b663c4087f105c",
  "unlit-base-map:glsl300es": "3ea23c50bc3a7b7959757363c5e6a5004bfbaf5dd00599521a6e57a14b77d13e",
  "unlit-base-map:wgsl": "5dc2930a1661dee6443dda2ad992a12696d7f0124c6e4007f745ebcb8b761d2f"
};

// Additional 16-byte rows since 14073d764: base mapping (2), light SH (7), local receivers (6),
// clip groups (6), projectors (16), photometry (96), cascades (21), environment and scene
// history (10), character and normal controls (6). No standard slot bindings in this block.
const EXPECTED_MATERIAL_BLOCK_BYTES = 8144 + 170 * 16;

function programFor(name: string, target: ProgramFeatures["target"]) {
  return generateProgramImpl(normalizeProgramFeatures({ ...VARIANTS[name]!, target }), { flags });
}

function hashOf(program: ReturnType<typeof programFor>): string {
  return createHash("sha256").update(program.vertex).update("\0").update(program.fragment).digest("hex");
}

describe("standard PBR programs without the new texture slots", () => {
  const cases = Object.keys(VARIANTS).flatMap((name) => (["glsl300es", "wgsl"] as const).map((target) => [name, target] as const));

  it("covers both targets of every recorded variant", () => {
    if (process.env.A3D_PRINT_PROGRAM_BASELINE) {
      console.log(`PROGRAM_BASELINE ${JSON.stringify(Object.fromEntries(cases.map(([name, target]) => [`${name}:${target}`, hashOf(programFor(name, target))])), null, 2)}`);
      console.log(`PROGRAM_BASELINE_BYTES ${GENERATED_PBR_MATERIAL_LAYOUT.size}`);
    }
    expect(Object.keys(EXPECTED).sort()).toEqual(cases.map(([name, target]) => `${name}:${target}`).sort());
  });

  it("keeps the WebGPU material block of a default program at its recorded size", () => {
    expect(GENERATED_PBR_MATERIAL_LAYOUT.size).toBe(EXPECTED_MATERIAL_BLOCK_BYTES);
  });

  it.each(cases)("%s on %s generates the recorded shader text", (name, target) => {
    const program = programFor(name, target);
    for (const stage of [program.vertex, program.fragment]) {
      expect(stage).not.toMatch(/u_(?:displacement|alphaMap|lightMap)Texture/);
    }
    expect(hashOf(program)).toBe(EXPECTED[`${name}:${target}`]);
  });
});
