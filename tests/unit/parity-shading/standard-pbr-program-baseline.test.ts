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
  "lit-plain:wgsl": "2aa75418c4a192763074d92d531099313d84d5be4589a437e22305cf4fe9bff1",
  "lit-hemisphere:glsl300es": "0dc21a06606b768c5845737394ca3624d75ac6d32775edb33c6ad39ae98bfd37",
  "lit-hemisphere:wgsl": "a3a2e26cf90e38c09e7882d17a567214033371f6779cc4221d6dee25cc9813ca",
  "lit-base-map:glsl300es": "6379d3c69215ce241626da65a215d9109ddf64766023952d048de65ece044223",
  "lit-base-map:wgsl": "e706c39b8b54b3ea46398af2f76245c3d6c9a05104ed58b78b1733ab1ad3129e",
  "lit-all-core-maps:glsl300es": "1909daa0b7f0dd7b126fb7164bc9f4ea773f6210b21d2585ab1e78118a0d6bbb",
  "lit-all-core-maps:wgsl": "c0aa5b13c614ebe87e79fc863d9ddbe822b625be78f7817071f69add1455faff",
  "lit-detail-maps:glsl300es": "07bda6336e0af5f1b6bdba40aab35815b7b54e30b803a646265f6e4c16bf235d",
  "lit-detail-maps:wgsl": "5c86c4c32232c7ba16a183a308b5e0776c9b0dd7ccb8b8cc78ba286f4332f2fb",
  "lit-mask:glsl300es": "6767d62c5c4e8dc34fd6a940e521b0d1b368f77ed2b060dc2c077fed87010cb6",
  "lit-mask:wgsl": "17bd0c4b0e1309402c9d6a0555c2a0e9cbde185b99285aa2db177e8446d12469",
  "lit-blend:glsl300es": "c1414f10977f77e9ec6282f73fb143e29517c92615ca7db649d6cda0f962345d",
  "lit-blend:wgsl": "68438d979f4dd35344e9ea3dbde677a52e0b55c80269a373365b531042570b5b",
  "lit-double-sided-flat:glsl300es": "0d5c5e607e206e650088fd0ac4ac82462e5995d399736f3d33147c9e09f4da43",
  "lit-double-sided-flat:wgsl": "bae45f66e94d213c309aa788399fe5834c9639c60c7aea90522fbf9f7194db98",
  "lit-vertex-colors:glsl300es": "e8088e19be71d164cdc9977c48389c9eb40f62eed81730e84cc86d5c9e892828",
  "lit-vertex-colors:wgsl": "f5c214b875452f71c880f93f2e0e0e1cc19b85d337502f4cfb4ac8d8532ad743",
  "lit-instanced:glsl300es": "87ab8f2729ab027778f3c014e3917cc2bf5a8fad788f94515e47f4fb12efc45c",
  "lit-instanced:wgsl": "46c7d5dafc3a06e805b9b0be7a99b7054f79b479ba305034e27e95957ba81a8e",
  "lit-skinned:glsl300es": "a4471711a9510261060e2bc675f1655c6eaef27aa87ce787dae2b17fcb69ff44",
  "lit-skinned:wgsl": "070140f02ee3b39d5c27e1584023281af80b0d49437ca83134eed9f9a9b0a988",
  "lit-shadowed:glsl300es": "fece64cf3436887661e883a60711070cc603ba4de529e6d1451a7d00c9a6ffb7",
  "lit-shadowed:wgsl": "0491547da6c1956fcbd1047b44da16fd8c0a8d73717fddc13e0f8a4bb3d2e5d3",
  "lit-point-spot-rect:glsl300es": "7f5484c4706ce7ecf06142424fa22008ff27f0327e1c16d14f51f58668146672",
  "lit-point-spot-rect:wgsl": "9cf059cbaa0664cd7940ea0c31543acb177ffb1106d9989f500045ab16b1a6df",
  "lit-fog:glsl300es": "f2f2fbc242c4e370cb204905f1abc6ec18b537c7a5a0a658d66102a6ece2e3c6",
  "lit-fog:wgsl": "9bbd75515990850e38dc9de5177c8a92701fb06f8fda2029ffe19f39f9a357db",
  "lit-environment:glsl300es": "5ea005878ea717805dd829a4459b70ccb8bce696f65926e8c18d9e78c572eeb0",
  "lit-environment:wgsl": "1530a7561f5f8103a7da172535d6368c3c4df97f0cf8290f1ad2935bd6d99ef4",
  "lit-ibl:glsl300es": "0bef5c61e53dff4ac90169788b7fcd273bb5207d7c1fa7c0bd9ce2bdae4a2af7",
  "lit-ibl:wgsl": "c9cf2451847a16f341cc294e583b777d42e273eb0823710219f48a11ef21dde0",
  "lit-rim:glsl300es": "e673a00ab701113fe1b127d53f34c874adfa2fecf9f70d375edceed9beb3f1f9",
  "lit-rim:wgsl": "ad600a7cdb7c6731f42fb7bef624cda6e3393d218d08532a432df9021a8ed3c3",
  "lit-clearcoat:glsl300es": "6a0f4effdf11232f5a1b4555461f273a4ac6cf30d84572d416e1c98d0be930be",
  "lit-clearcoat:wgsl": "803d9f8fb6748c859b4047ac7ae1b9f77e4ed8550090dda27bb6cd441f1e520e",
  "lit-direct-output:glsl300es": "a41065c55756fad345d8972175bee1e4896a8318addfa512ded9e47d4a0c7d3f",
  "lit-direct-output:wgsl": "66c5537e3e6f340ae8c41a976994cfced8b425297a9ee9013cedf801bb8cdebb",
  "unlit-plain:glsl300es": "07b441e67b68ed365aa6cb60ac5d18ac6e69e05c193d6888883751e8e22fd347",
  "unlit-plain:wgsl": "e943cc917ad3aac7c5db2773ee9c1a95bcbef9079ed85b6ed7b663c4087f105c",
  "unlit-base-map:glsl300es": "3ea23c50bc3a7b7959757363c5e6a5004bfbaf5dd00599521a6e57a14b77d13e",
  "unlit-base-map:wgsl": "5dc2930a1661dee6443dda2ad992a12696d7f0124c6e4007f745ebcb8b761d2f"
};

// Additional 16-byte rows since 14073d764: base mapping (2), light SH (7), local receivers (6),
// clip groups (6), projectors (16), photometry (96), cascades (21), environment and scene
// history (10), character and normal controls (6). No standard slot bindings in this block.
// +12 vec4: localShadowPcss (area-light PCSS, appended).
const EXPECTED_MATERIAL_BLOCK_BYTES = 8144 + 182 * 16;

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
