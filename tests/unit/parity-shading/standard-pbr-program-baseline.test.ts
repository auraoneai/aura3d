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
 * The rect WGSL entry was re-recorded when punctual shadows moved out of the area-light sample loop.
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
  "lit-plain:glsl300es": "f70e4c9c77dffedc546a7c05d971b6057751be60bb2fdd4eba169a512c37bf6d",
  "lit-plain:wgsl": "376257703cde582921856e230356b7137777a714b96a41f029d4339ec1993e34",
  "lit-hemisphere:glsl300es": "d387fa83e2932c823908b513011dd3321917bfb9221bd1a1748d1f69ffb15793",
  "lit-hemisphere:wgsl": "37c4814c0c62c4e2892eb392d0119786c7336134f695c8ac770949e790c9cafc",
  "lit-base-map:glsl300es": "19d51cd88ef54b3e06125c08806c50ea6c098ceda9bd2e81059333f7989a6c39",
  "lit-base-map:wgsl": "6ecc92bf5b57d8594c74843d499ca1b8204a5170f8ca7d3ffaa6a9b4e816f566",
  "lit-all-core-maps:glsl300es": "454174a6a4f7c914d1cba14f971feea0c3525da2c6659392f689165649ec9b83",
  "lit-all-core-maps:wgsl": "4b38cd787798bfd3cc31bb5713065d4616596583ff0ab77b36d1c7815c069057",
  "lit-detail-maps:glsl300es": "426610e12f39a7a762a590000b80e3ed699636d0a15298b27f110739a852140f",
  "lit-detail-maps:wgsl": "45d0fae2657b16ee18ca0a4567ea968ca51099c468dc3e26ed1da338454a70f7",
  "lit-mask:glsl300es": "524c51140b8dc9a294e8bb2d38db713980f7ff117e8a074ed035ca17f0d2a58a",
  "lit-mask:wgsl": "478f9326053635e1f344802865354887181c017d5c88224d2bbe686b09db543c",
  "lit-blend:glsl300es": "db9043027df5bdb259aa6c4ffacc04b9707ec5eab8d061173fc01bd6d44df7b7",
  "lit-blend:wgsl": "4ae50c4da458f9f7f7a04682fcd2d7ee375425e4c52ba5c2c6c65d16acc97808",
  "lit-double-sided-flat:glsl300es": "f622ad16c87b1f32ad8494a1bac0ffe79295748f04d33602a07c5a144136f380",
  "lit-double-sided-flat:wgsl": "e372f04ec5d37470e45283f556f3c17ee560a27652c8844ec9071c9aa88fcbba",
  "lit-vertex-colors:glsl300es": "9a016a130e3f70c14fd40bd5f66ce54498e03fd88b050b51f28405bd0f354125",
  "lit-vertex-colors:wgsl": "0b17d7fc6388fb742d223609a7c714d994fe1bdf0ac1c9a5011cfc2972132713",
  "lit-instanced:glsl300es": "a9f60f0499ddd14af6bb33224cf5f50a881aa7ef24db019a6e85df3b11d001da",
  "lit-instanced:wgsl": "2e8eaee9c5c9c3afcdfa340b1066f029a818374e5b605dfdaec58dff5b921641",
  "lit-skinned:glsl300es": "297753b9f5757374c28f295e9a066f755ca2d209c7f2dabb54d4331debb7e81a",
  "lit-skinned:wgsl": "6db51fc89924de6a96757aa6ec19977c65d815654a4c9dbced29f1831af2124f",
  "lit-shadowed:glsl300es": "08fccb5c00056016aaa7aa3db6196783a024be38db863037cf5dcdcac3ef3e4e",
  "lit-shadowed:wgsl": "3af20ed923ea420fa9aa08097adcc3c7ff3631c7da1379d3536bdaebada97eaa",
  "lit-point-spot-rect:glsl300es": "68bea40608ac76e5a4bc2971da0366dfcec28331f4934408a2e0259847d72869",
  "lit-point-spot-rect:wgsl": "1d2144943dc84739ff56fbb6449d1b795f83e8a9b6b23ae725297f5f87e6d067",
  "lit-fog:glsl300es": "38b50cdefad9ea96082cce9110e96c0ee93e174364e0dcf7b6545222cc5134d2",
  "lit-fog:wgsl": "cecad48296e4f34dc99f73e8bae421f0a9748b3dff37cf0bac6908d1be4695ac",
  "lit-environment:glsl300es": "6d5a3ac9deacb0a83ed2b23e30f4b7978e224b06ac0c3b7f2507aaf1a6f33674",
  "lit-environment:wgsl": "f5988666fa86f00812e516baff028bfb90ffa55ec5267827e3ceb2b4cca8f438",
  "lit-ibl:glsl300es": "53dd418eca49a056caa89901b7ec38798ec7493598169553fca9fc034c9746a7",
  "lit-ibl:wgsl": "7663461698ba4cea6420bbd740f44f382ac4975ebd3cbe0dde71587f6ac7380f",
  "lit-rim:glsl300es": "94b5b51c09dceba61c8c41a8f6b41dc0e7aaa760faac8274725510fca86b2f8e",
  "lit-rim:wgsl": "579a3f6826779d4904b724c5a9a2dae3f290e7dff800e17f4b39b086705714ad",
  "lit-clearcoat:glsl300es": "67809e46a44fd2266901d3b8a308cfd0e139bac1033ab90e509f2f43084c38f2",
  "lit-clearcoat:wgsl": "5d9bb62677869eadb6e6f3c7e921c03a2ffd6eee90f76a6e7eb7b44864cf6364",
  "lit-direct-output:glsl300es": "ebba31cfb509d5eb05c8b330c2d9a0ba99da97183f874cdf2c562674e7ebf6e6",
  "lit-direct-output:wgsl": "936ba51fcc74cc6586b2d8e86d1afa70995f97f685129cbd1bc45e05ac70aa03",
  "unlit-plain:glsl300es": "07b441e67b68ed365aa6cb60ac5d18ac6e69e05c193d6888883751e8e22fd347",
  "unlit-plain:wgsl": "e943cc917ad3aac7c5db2773ee9c1a95bcbef9079ed85b6ed7b663c4087f105c",
  "unlit-base-map:glsl300es": "3ea23c50bc3a7b7959757363c5e6a5004bfbaf5dd00599521a6e57a14b77d13e",
  "unlit-base-map:wgsl": "5dc2930a1661dee6443dda2ad992a12696d7f0124c6e4007f745ebcb8b761d2f"
};

// Additional 16-byte rows since 14073d764: base mapping (2), light SH (7), local receivers (6),
// clip groups (6), projectors (16), photometry (96), cascades (21), environment and scene
// history (10), character and normal controls (6). No standard slot bindings in this block.
// +12 vec4: localShadowPcss (area-light PCSS, appended).
// +20 vec4: csmFar2 / csmStart2 / csmNormal2 / csmRadius2 + csmMatrices2 (packed 5..8-level vsm clipmap, appended).
// +11 vec4: voxelReflMin / Max / Resolution / Config + voxelReflLevels[7] (effects.voxelReflections).
// Shader hashes re-recorded after lighting.clustered moved cluster slices to exponential depth (-log2(1 - z) / 16),
// combined with the materials lane's Oren-Nayar diffuse term.
// WGSL hashes re-recorded for the Kulla-Conty switch (material.direct.w = -1) in PHYSICAL_LIGHTING_WGSL.
// +17 vec4: contactLayout + contactSlots[16] (per-light contact-shadow mask atlas; only contact receivers declare them).
const EXPECTED_MATERIAL_BLOCK_BYTES = 8144 + 230 * 16;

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
