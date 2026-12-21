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
  "lit-plain:glsl300es": "e7849da1be7445914276966ec581517b30098e99929aa146028f7ccbb71d30a0",
  "lit-plain:wgsl": "865ec1506b6f152d9481ae1b15c39a29e5ec5eab50f2b39697526e078df2eafc",
  "lit-hemisphere:glsl300es": "0dc21a06606b768c5845737394ca3624d75ac6d32775edb33c6ad39ae98bfd37",
  "lit-hemisphere:wgsl": "90b82dc5846d985573173f6d8ac31dc094eadfc338049a6c0d4a6021a3e9d36e",
  "lit-base-map:glsl300es": "6379d3c69215ce241626da65a215d9109ddf64766023952d048de65ece044223",
  "lit-base-map:wgsl": "62f985108a8a0f718f4b01913e804c657e81474e245f997798d244f809f44aea",
  "lit-all-core-maps:glsl300es": "1909daa0b7f0dd7b126fb7164bc9f4ea773f6210b21d2585ab1e78118a0d6bbb",
  "lit-all-core-maps:wgsl": "113d0c3c9d05db834e5e2f6856f281688cf595408634e285cc57ebc28aa2db9d",
  "lit-detail-maps:glsl300es": "07bda6336e0af5f1b6bdba40aab35815b7b54e30b803a646265f6e4c16bf235d",
  "lit-detail-maps:wgsl": "c339741fe403b33336b52299746ae1e9b07048111e2a5984fd5698fbe689db76",
  "lit-mask:glsl300es": "6767d62c5c4e8dc34fd6a940e521b0d1b368f77ed2b060dc2c077fed87010cb6",
  "lit-mask:wgsl": "b91487491234aa0183e60179872c8ee887bd6086998be06c7c79dd111c4764ac",
  "lit-blend:glsl300es": "c1414f10977f77e9ec6282f73fb143e29517c92615ca7db649d6cda0f962345d",
  "lit-blend:wgsl": "5956805fa7e019d80d8810745bd063dfc20d82840fe9cbb89e5a7540394033f1",
  "lit-double-sided-flat:glsl300es": "0d5c5e607e206e650088fd0ac4ac82462e5995d399736f3d33147c9e09f4da43",
  "lit-double-sided-flat:wgsl": "54c9617ea44dccfb9e6663f727675d69629efd9f7660165f8e724619b0a8a67e",
  "lit-vertex-colors:glsl300es": "e8088e19be71d164cdc9977c48389c9eb40f62eed81730e84cc86d5c9e892828",
  "lit-vertex-colors:wgsl": "721d6914c2ef559adb89c58e056afc6a3f2d92631cbbd9af23b7b5536321d798",
  "lit-instanced:glsl300es": "87ab8f2729ab027778f3c014e3917cc2bf5a8fad788f94515e47f4fb12efc45c",
  "lit-instanced:wgsl": "5d19191f8ae5552293520c6e31e797a09a4c0c964eb2d372c47a0cbe68a42562",
  "lit-skinned:glsl300es": "a4471711a9510261060e2bc675f1655c6eaef27aa87ce787dae2b17fcb69ff44",
  "lit-skinned:wgsl": "1b67628bcd8b73bbe897fcd463fedb800e53adb8beca49baf62582a14c06931e",
  "lit-shadowed:glsl300es": "fece64cf3436887661e883a60711070cc603ba4de529e6d1451a7d00c9a6ffb7",
  "lit-shadowed:wgsl": "b1c43968a07ddbc5a4b962f99a1096074dc95014615c5867a08938169527923d",
  "lit-point-spot-rect:glsl300es": "7f5484c4706ce7ecf06142424fa22008ff27f0327e1c16d14f51f58668146672",
  "lit-point-spot-rect:wgsl": "218886b5ce2099fb50688057ea8c83f8624baf84394068af6b17401e3945ff06",
  "lit-fog:glsl300es": "f2f2fbc242c4e370cb204905f1abc6ec18b537c7a5a0a658d66102a6ece2e3c6",
  "lit-fog:wgsl": "358da485a455b9073ea85e3e66858eed31f34e70c26940020ad1dc86c1c1a0db",
  "lit-environment:glsl300es": "5ea005878ea717805dd829a4459b70ccb8bce696f65926e8c18d9e78c572eeb0",
  "lit-environment:wgsl": "a59b33ebae1d44edbae044412cc1b6588afab2f3a2f7935bc8a2fb15cc2fd694",
  "lit-ibl:glsl300es": "0bef5c61e53dff4ac90169788b7fcd273bb5207d7c1fa7c0bd9ce2bdae4a2af7",
  "lit-ibl:wgsl": "9714df5b85d1e3dc15d9d01c59af0dafacc78aca3192224645953b6af93451ce",
  "lit-rim:glsl300es": "e673a00ab701113fe1b127d53f34c874adfa2fecf9f70d375edceed9beb3f1f9",
  "lit-rim:wgsl": "a9bb0307a993cbbe425ed04fcc7f3f302a415ea4c6def8d44ba9aa3054e7cd57",
  "lit-clearcoat:glsl300es": "6a0f4effdf11232f5a1b4555461f273a4ac6cf30d84572d416e1c98d0be930be",
  "lit-clearcoat:wgsl": "4ebcaaec0d6a2b0de22e21191cacf71ca01c975909f7c959b48f4ee982b02db2",
  "lit-direct-output:glsl300es": "a41065c55756fad345d8972175bee1e4896a8318addfa512ded9e47d4a0c7d3f",
  "lit-direct-output:wgsl": "65d918383a1475603eb721ab3465c1e4c0b1c073ce296165c399596f341d19d0",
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
const EXPECTED_MATERIAL_BLOCK_BYTES = 8144 + 202 * 16;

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
