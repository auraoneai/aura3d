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
 * Regenerated at 9debd557a after comparing all 42 programs against that generator. Each hash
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
  "lit-plain:glsl300es": "0b7ec172c5621c87f9a2958b918d7695200b2507cb160097d58b28e9207e9bdf",
  "lit-plain:wgsl": "19b0851e0296880ba220d93172763c9adbbb647f26f4de8167023c6bd8cd5e9e",
  "lit-hemisphere:glsl300es": "58732d76f49bdebbdac4050bf4ea3983584305445c1e06d1cc8033e261b65cc3",
  "lit-hemisphere:wgsl": "a349fb862da8b558a25324ed78ec123be8604ed2b07427086398c7c11516abe3",
  "lit-base-map:glsl300es": "9cccf22e73741731f88f765b67beba4d11f0380f817ce5ee0794914a885f48bd",
  "lit-base-map:wgsl": "e763055f312b39283cf3078ac719a0d33bdcd48f89fc6698bdc85114f201ab67",
  "lit-all-core-maps:glsl300es": "843caf2ec701b88324a98c78e20d6147508257b4cbae7140f19c4cddcc5a3ee0",
  "lit-all-core-maps:wgsl": "6ea644fe54601863a7facf779c216727974fd9670328ac6be08cb6e5f72ab8e3",
  "lit-detail-maps:glsl300es": "b90ca27145dcfedd2b8afae195a7f2c9f24b5668e8717ef8c1807c6f1f1d5168",
  "lit-detail-maps:wgsl": "8ac088329ca6e70c3044303a5fb785cfc93bb5facf6cd39003243177c3f08050",
  "lit-mask:glsl300es": "ed5abeaf7659cd72f2ba549573de0bdd15655348624aaaa8fa761e8950d3dd1d",
  "lit-mask:wgsl": "fbfb5928eb56a740ab4a438873daab5b3be879cfdf5e19ea081c64b74bcd5832",
  "lit-blend:glsl300es": "d7c9c98dc57e9056616c607bccd3710fbbffeffc2de915d809787d975731038a",
  "lit-blend:wgsl": "52c96a0026d6cec97dcadc2b31c2e39b0adf216bac4017ae92d5a1a94a998c31",
  "lit-double-sided-flat:glsl300es": "2e31683425fac23016c232994ecfa3ae4a20e5393259c40d6e5659df9b20df45",
  "lit-double-sided-flat:wgsl": "bc10c6a614506660e480286d8aa4881db2247241c5ff0a9134ef836bb9b2681f",
  "lit-vertex-colors:glsl300es": "6d4eb2085c55d13cb5721941819637dbce89462393d78635b566f5cb65b25e23",
  "lit-vertex-colors:wgsl": "d1de899aacfbb6d86a390683e918dc0b59bc587f22500d8494b02a239df20f04",
  "lit-instanced:glsl300es": "a4c8c956fa802ba89ba1539de38a6e62ffeeafb82e360900d9d7429189014e8c",
  "lit-instanced:wgsl": "e21490fd009fbbf5629d0398755e97cf2296b5eb595bf3c020250d955799777d",
  "lit-skinned:glsl300es": "2f290ec8f652b0d0e98af8689dbc4cb1c1061867031ff83773f033e5d58b2837",
  "lit-skinned:wgsl": "9047907dba81742bd1f7dec106120c37f25a27b56f2fa29121876d2bac60ce18",
  "lit-shadowed:glsl300es": "7320e666f51db136424cca527f3aade983abdbf9c262c9fd6c9607c24097df89",
  "lit-shadowed:wgsl": "de46c04c36195d1c8c97507214d426e01f25ee7056d721187ac1ac17bbae9e85",
  "lit-point-spot-rect:glsl300es": "97a9e50e7e6b38124a8af7b3a670a396e7c915c687170ccc885098f6eec46c89",
  "lit-point-spot-rect:wgsl": "635237887eddd2aeb1dd578ac7c3405d012f60b5a46485a54b5bb3489b4f3995",
  "lit-fog:glsl300es": "48487ddd6c63dc248d5eedda755f86a1e8e8923d3ce1804a49aac8c4d5c1fb54",
  "lit-fog:wgsl": "6785ccec40130abee3c30ffa94cc98a7f5fc543bc9c0ec5a9387bd9aed91cfa3",
  "lit-environment:glsl300es": "ae8f6005fd77ccd63b5bc0e25515ff80676b4637552a71f64c60241a86a0019d",
  "lit-environment:wgsl": "3ea3d13b6e58ffd2ff894b4b495aeca2d75919511f6190633413dd4e0d7876ad",
  "lit-ibl:glsl300es": "bc29a15e3fab950501aba25026e0f6010ad670530dc2ef88d0d2fdd26cd19ff1",
  "lit-ibl:wgsl": "1738680c74388b9b89f1f7dbfdd42ca0f126b0cb23428a1aa3095663d2415cef",
  "lit-rim:glsl300es": "8a8ddb88212fda5e04e4e4c11a2f7da5effb04b7f0df82b871736f57494cb013",
  "lit-rim:wgsl": "54cbe2fd40500bb917a6bab3cae7f15700398fffaa06fd5c3601b55bf110c99d",
  "lit-clearcoat:glsl300es": "50a459bed56f400445879394993a17cfc85c1dc7d0cf6d321a076ecd250390bb",
  "lit-clearcoat:wgsl": "15de5ea2aafc42def07e33c3f7d4ed0914c59651b900231dee84e9b921080b70",
  "lit-direct-output:glsl300es": "2372f904df10777f6db20925644cbc4accc671836e0e290c6294aa3c16a2522b",
  "lit-direct-output:wgsl": "d097f370d6cf1269da4c5b9d30786d41c7338ee225c9053e1c1db85a693151f6",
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
// Shader hashes re-recorded after lighting.clustered moved cluster slices to exponential depth (-log2(1 - z) / 16).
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
