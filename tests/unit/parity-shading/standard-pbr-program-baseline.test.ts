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
  "lit-plain:wgsl": "a832a04e7d47ec19814f9d6b8cbcb19c504cd8043aeefa55e0acc13ce8bfb32a",
  "lit-hemisphere:glsl300es": "0dc21a06606b768c5845737394ca3624d75ac6d32775edb33c6ad39ae98bfd37",
  "lit-hemisphere:wgsl": "766ea2e0343045a875dd42f390a5feb600607bb3c56b89ca31955615d183fc4d",
  "lit-base-map:glsl300es": "6379d3c69215ce241626da65a215d9109ddf64766023952d048de65ece044223",
  "lit-base-map:wgsl": "b29d512a4172b3b973ee0b91857a9c403c087b6a62e9058c614a0d39c79266e3",
  "lit-all-core-maps:glsl300es": "1909daa0b7f0dd7b126fb7164bc9f4ea773f6210b21d2585ab1e78118a0d6bbb",
  "lit-all-core-maps:wgsl": "aa97db254be036727ce6fcd8edb0de6b1f0083d1ba03bc388b305b1145687f5c",
  "lit-detail-maps:glsl300es": "07bda6336e0af5f1b6bdba40aab35815b7b54e30b803a646265f6e4c16bf235d",
  "lit-detail-maps:wgsl": "9cedf21462a20a9e2f9dd6de859e968b9ab51e32b9fddc1855094993d300a90e",
  "lit-mask:glsl300es": "6767d62c5c4e8dc34fd6a940e521b0d1b368f77ed2b060dc2c077fed87010cb6",
  "lit-mask:wgsl": "da9ddad7218d4d405af5c5d259b1273b331f0a1e9fd1bf73eaa891884c9b931b",
  "lit-blend:glsl300es": "c1414f10977f77e9ec6282f73fb143e29517c92615ca7db649d6cda0f962345d",
  "lit-blend:wgsl": "4cbedd9a7d3b8639db52c880c947cc1df14468d83b55710cca96dfa8a0d7118a",
  "lit-double-sided-flat:glsl300es": "0d5c5e607e206e650088fd0ac4ac82462e5995d399736f3d33147c9e09f4da43",
  "lit-double-sided-flat:wgsl": "c0e0540df9967368aa28fd7127bf86a26d2402f15ca30de969d543bf44e7eb54",
  "lit-vertex-colors:glsl300es": "e8088e19be71d164cdc9977c48389c9eb40f62eed81730e84cc86d5c9e892828",
  "lit-vertex-colors:wgsl": "b41030b215c9c91bf01f1331d95eb7340333f859f4668b29cbc5b94e9e01349d",
  "lit-instanced:glsl300es": "87ab8f2729ab027778f3c014e3917cc2bf5a8fad788f94515e47f4fb12efc45c",
  "lit-instanced:wgsl": "e4d9ac82e2b06b4dfe357eef6c42905107706ddc1b2e2072da5d57f58fd76cfd",
  "lit-skinned:glsl300es": "a4471711a9510261060e2bc675f1655c6eaef27aa87ce787dae2b17fcb69ff44",
  "lit-skinned:wgsl": "f983a786bfb877e57122aa8eff3b11d90f98a17476d022f5ef3af6289bd39309",
  "lit-shadowed:glsl300es": "fece64cf3436887661e883a60711070cc603ba4de529e6d1451a7d00c9a6ffb7",
  "lit-shadowed:wgsl": "876450133d53292883018ec1c3667ae322a296d9c150c9717a0d3ae049d5c6de",
  "lit-point-spot-rect:glsl300es": "7f5484c4706ce7ecf06142424fa22008ff27f0327e1c16d14f51f58668146672",
  "lit-point-spot-rect:wgsl": "60a422cbe56e5d2b82956793873e92972cf0aa66dc36cf7f3e9d1117632abbf3",
  "lit-fog:glsl300es": "f2f2fbc242c4e370cb204905f1abc6ec18b537c7a5a0a658d66102a6ece2e3c6",
  "lit-fog:wgsl": "6863b18279048f46cb6528b987cb1c187fa515164c314b1d4c33522fb122858c",
  "lit-environment:glsl300es": "5ea005878ea717805dd829a4459b70ccb8bce696f65926e8c18d9e78c572eeb0",
  "lit-environment:wgsl": "7751bee8c51191e88b5033a86e4de0eb9f0f5101499157021b51538a79c830c4",
  "lit-ibl:glsl300es": "0bef5c61e53dff4ac90169788b7fcd273bb5207d7c1fa7c0bd9ce2bdae4a2af7",
  "lit-ibl:wgsl": "65b9e6e2af3c611556afd6238d304c13a5af7d138007306e2c5aa3f6dbc49cae",
  "lit-rim:glsl300es": "e673a00ab701113fe1b127d53f34c874adfa2fecf9f70d375edceed9beb3f1f9",
  "lit-rim:wgsl": "169e3803c2dd7cb3987488ae4e9336ec1da90fc34b494f2a3ea421f905b26076",
  "lit-clearcoat:glsl300es": "6a0f4effdf11232f5a1b4555461f273a4ac6cf30d84572d416e1c98d0be930be",
  "lit-clearcoat:wgsl": "36b80503374df06cd0281cc5b0d249810c055ec9bf90c74fba332fa0f5670a26",
  "lit-direct-output:glsl300es": "a41065c55756fad345d8972175bee1e4896a8318addfa512ded9e47d4a0c7d3f",
  "lit-direct-output:wgsl": "71c8ac2795c346b11fddab1932bcf19a7ef43cb94be884b7724e4a6746ba81c7",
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
