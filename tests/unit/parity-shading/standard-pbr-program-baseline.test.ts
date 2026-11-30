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
 * three.js r187 parity, step 8 (second pass): the displacement, alpha-map, light-map and object-space-normal slots
 * are program variants of the standard PBR program. A material that sets none of them must compile to exactly the
 * program it compiled to before the slots existed.
 *
 * The hashes below were recorded from the generator BEFORE the slots were added (delivery branch head 14073d764).
 * Each is the SHA-256 of the generated vertex source, a NUL byte, and the generated fragment source, for one feature
 * record on one target. A change to any of them means a material without the new slots draws with different shader
 * text. Print the current values with `A3D_PRINT_PROGRAM_BASELINE=1`.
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
  "lit-plain:glsl300es": "9c203d0220d0081131abf18e5ea33fc120982d3b9e047dbd7703e501b38e53c0",
  "lit-plain:wgsl": "7381d24275f4e834997b18a842c2cd24d8238e23598ae22093034fb109f8b3e7",
  "lit-hemisphere:glsl300es": "04a76b4a2e28676164cf5391a08593bc181509101cf5f8342da8ae2d985c2e76",
  "lit-hemisphere:wgsl": "fb5641e8dc8f9ad5b5fdb4ccd33d5bf825270078c556778f6d546f0027479b36",
  "lit-base-map:glsl300es": "b407568256bee0ed66ce5175096083da5a7d330a160f385d7117609bda913331",
  "lit-base-map:wgsl": "fe7f55eab5ff29bac979f2a60d46f5339da1c2a4f8acb47f298b40b6de801c7e",
  "lit-all-core-maps:glsl300es": "5fe29c690e1e714e8b1845c3e65622c8cf55d8a68fa92f2f3b3e2aade2f6ad10",
  "lit-all-core-maps:wgsl": "02f4b64ceb4f0b55a22a1388e408a4898faa38ca0e78ab8dc7c914208e07ff1a",
  "lit-detail-maps:glsl300es": "9f5fd7582f0dc8def8c6389f3a96d2702761876b8bc53d466322a72ae6aab5f0",
  "lit-detail-maps:wgsl": "14f654146874134fe310d020e3abed52276e7e80e3e069290e2dc025a147c30f",
  "lit-mask:glsl300es": "6246d08b6e2696d3aa5e378776c71121ef40d2d79bc67e39e469528cc8541df2",
  "lit-mask:wgsl": "45c41b59e2cbca8d31e369bba6b77ed64c62fe78ca7796d47183d3a0cd4154c4",
  "lit-blend:glsl300es": "7fd7478828906e1efa47b3db08b4d905f25b5f27576d2618c595b6b121f13f11",
  "lit-blend:wgsl": "af289151ebe6eccec83fb7838dd72878df6b4c51f07a645375fb2cd61bb87019",
  "lit-double-sided-flat:glsl300es": "a8f1099ff388982ad321baa129bc460cb96d1b4273b58d6486936627b9e0a437",
  "lit-double-sided-flat:wgsl": "cf8169b57fe35c694c9e619011711cde78e3ff1b92fee5829e7b8ccd046d5673",
  "lit-vertex-colors:glsl300es": "3375f8460f899e339591320629ebf9524d557fa1afdd8ccc148956f92a076e8c",
  "lit-vertex-colors:wgsl": "2f8b0117beb02214beb8e0afdc7be0881ba046cd09cbf9f093527dc585210882",
  "lit-instanced:glsl300es": "1d0333d483253aaead885ef6c5ef71fff91156e3656e038bca8f214078e2e283",
  "lit-instanced:wgsl": "53d081dd325b8244f3930f18e948c0dd374b343818262fe4bda0bc702b72a0bc",
  "lit-skinned:glsl300es": "29fb933f6e88554c57d579741a1c31e9d04059e6523ef2d440307995eb02f4d9",
  "lit-skinned:wgsl": "6f400d47463b762239e0ab5ec9ddbcb272851a34b4668e6d432348e00930ec4a",
  "lit-shadowed:glsl300es": "42f8bae89b8356af829e73ebb2328d24812459d195fbb05fb40d259833913ff0",
  "lit-shadowed:wgsl": "afb21344ce7a88909437b6cf1be0a648634526be7dbe2f41b5701f9d41efeafe",
  "lit-point-spot-rect:glsl300es": "6c1246d87d9319888cf208736255bdd98f8e106a492b16306b545dc12f762e85",
  "lit-point-spot-rect:wgsl": "6a12d3d5a5d14fa5445e84d8c2cb47d1651614aa28e642928a684c195f05bf43",
  "lit-fog:glsl300es": "f3d28bbeee8885f3845cc2f516a107e85492e26b2182fef0b5e5d332082c34e6",
  "lit-fog:wgsl": "da5b0eb6c410dfe44cf1b3998da638eb7fd71ed97e80a1b81a1b37fe03a040de",
  "lit-environment:glsl300es": "7cd7ad721af698189575e98574dce7a02688211be8e2d5dcd32e9845efa291f8",
  "lit-environment:wgsl": "d633c1e8c861821accd4dfdbf49ac6ff8ff3330139e3aca041202a06584b093f",
  "lit-ibl:glsl300es": "2805f0fa149b2e9414be675939fa8d1a38729d653db78eab78ee89868e696976",
  "lit-ibl:wgsl": "1c4d315962de05d3f0680ec79fc0df3af1f65b9597a9c7d693e8b7e0145693d3",
  "lit-rim:glsl300es": "72896974001a2635fcd4240a427f6e79ccd0ff72db0f7a3749d7e0486c26f0a4",
  "lit-rim:wgsl": "b4e487ac21c77f929de6fb07ea5a0eedeabb96289f52573185cca611899080df",
  "lit-clearcoat:glsl300es": "51be8f4dbc1f81f11be8b663b6120c104cc196e8434ae1e153ee0e2f52598012",
  "lit-clearcoat:wgsl": "6c9244a428a334d46cb295956a4ca53da6e333022a572117f6035697d9c04eb4",
  "lit-direct-output:glsl300es": "14f8d80029af792757b5f58c934b1ac3d828f0cba3442cbf9c2cc900c0ba5034",
  "lit-direct-output:wgsl": "2f32e8d1e139ec89f8093da5ff1e2d8dbdaef800cce599abf8645649b1eb3dd2",
  "unlit-plain:glsl300es": "cac9efb7de010ec46f0d18181824b56084df828f723f9a646053348d033b2f60",
  "unlit-plain:wgsl": "45d5b620a46b34dad57f347053d53b583f868872d0dd41826dd37cbc811c5316",
  "unlit-base-map:glsl300es": "bacb4a2aeea6d9d7e4674ce6e94180c2b749de4ac2e1e43fdbfde9e99aca8062",
  "unlit-base-map:wgsl": "849b4d1c6f239f8f7ec5b8deff3f54b4f9660026e726bc923520a7714ac42c1f"
};

/** Byte size of the WebGPU material block every standard PBR draw uploaded before the slots existed. */
const EXPECTED_MATERIAL_BLOCK_BYTES = 8144;

function hashOf(name: string, target: ProgramFeatures["target"]): string {
  const program = generateProgramImpl(normalizeProgramFeatures({ ...VARIANTS[name]!, target }), { flags });
  return createHash("sha256").update(program.vertex).update("\0").update(program.fragment).digest("hex");
}

describe("standard PBR programs without the new texture slots", () => {
  const cases = Object.keys(VARIANTS).flatMap((name) => (["glsl300es", "wgsl"] as const).map((target) => [name, target] as const));

  it("covers both targets of every recorded variant", () => {
    if (process.env.A3D_PRINT_PROGRAM_BASELINE) {
      console.log(`PROGRAM_BASELINE ${JSON.stringify(Object.fromEntries(cases.map(([name, target]) => [`${name}:${target}`, hashOf(name, target)])), null, 2)}`);
      console.log(`PROGRAM_BASELINE_BYTES ${GENERATED_PBR_MATERIAL_LAYOUT.size}`);
      return;
    }
    expect(Object.keys(EXPECTED).sort()).toEqual(cases.map(([name, target]) => `${name}:${target}`).sort());
  });

  it("keeps the WebGPU material block of a default program at its recorded size", () => {
    expect(GENERATED_PBR_MATERIAL_LAYOUT.size).toBe(EXPECTED_MATERIAL_BLOCK_BYTES);
  });

  it.each(cases)("%s on %s generates the recorded shader text", (name, target) => {
    if (process.env.A3D_PRINT_PROGRAM_BASELINE) return;
    expect(hashOf(name, target)).toBe(EXPECTED[`${name}:${target}`]);
  });
});
