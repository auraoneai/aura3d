/**
 * Weighted OIT program variants for every material/frame feature the weighted
 * path now admits (shadows, image lighting with each environment kind, fog,
 * maps incl. emissive maps, skinning, morphs, instancing, vertex colours,
 * clipping, lobes). Every variant must generate and validate offline
 * (glslangValidator for GLSL ES 3.00, naga for WGSL) in both phases, and the
 * item gate refuses only semantics weighted blending cannot reproduce.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import { normalizeProgramFeatures, type ProgramGraphFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { generateProgramImpl, generateWeightedTransparencyWgslPreview } from "../../../packages/rendering/src/program/ProgramGenerator";
import { weightedItemIneligibility } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";

const flags: QrFlags = { values: {}, on: () => true };
const map0 = { uvSet: 0, transform: false } as const;
const map1 = { uvSet: 1, transform: true } as const;
const sun = { dir: 1, point: 0, spot: 0, rect: 0, clustered: false, hemisphere: false } as const;
const variants: readonly Partial<ProgramGraphFeatures>[] = [
  { lighting: "lit", lights: sun, shadows: { cascades: 2, pcfTaps: 4, localShadows: 0, contact: false },
    extensions: [{ lobe: "emissive-strength", maps: [], bits: { map: false } }],
    features: { "prd02.shadowFilter": 3, "a3d.shadowContactHardening": true } },
  { lighting: "lit", lights: sun, shadows: { cascades: 4, pcfTaps: 4, localShadows: 0, contact: false }, features: { "prd02.shadowFilter": 3 } },
  { lighting: "unlit", features: {} },
  { lighting: "unlit", vertexColors: true, fog: "exp2", maps: { baseColor: map0 }, instancing: { color: true }, features: { "a3d.clipping": true } },
  { lighting: "lit", lights: sun, environment: "equirect", fog: "linear", maps: { baseColor: map0, emissive: map1, normal: map0 }, features: {} },
  { lighting: "lit", lights: sun, environment: "pmrem-cube", features: { "prd02.ibl": true } },
  { lighting: "lit", lights: sun, environment: "equirect", features: { "prd02.ibl": true } },
  { lighting: "lit", lights: sun, environment: "none", features: { "prd02.ibl": true } },
  { lighting: "lit", lights: sun, fog: "height", vertexColors: true, skinning: { influences: 4, palette: "texture" },
    maps: { baseColor: map0, metallicRoughness: map0 }, features: { "prd06.deform": "skin4", "a3d.clipping": true } },
  { lighting: "lit", lights: sun, instancing: { color: true }, extensions: [{ lobe: "clearcoat", maps: [], bits: {} }], features: {} },
  { lighting: "lit", lights: sun, shadows: { cascades: 2, pcfTaps: 4, localShadows: 0, contact: true }, features: { "prd02.shadowFilter": 3 } },
  { lighting: "lit", lights: { ...sun, spot: 1 }, features: { "a3d.photometricProfile": true } },
  { lighting: "lit", lights: { ...sun, spot: 1 }, features: { "a3d.projectedSpot": true } },
  { lighting: "lit", lights: sun, features: { "a3d.nativeProbeGrid": true } },
  { lighting: "lit", lights: sun, features: { "a3d.nativeVoxelIndirect": true } },
  { lighting: "lit", lights: sun, features: { "a3d.nativeBakedLightmap": "add-indirect", "a3d.nativeLightmapUv": 0 } },
  { lighting: "lit", lights: sun, features: { "a3d.logarithmicDepth": true } },
  { lighting: "unlit", maps: { baseColor: map0 }, features: { "a3d.logarithmicDepth": true } }
];

const hasNaga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const hasGlslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const build = (v: Partial<ProgramGraphFeatures>, phase: string, target: "glsl300es" | "wgsl") =>
  normalizeProgramFeatures({ ...v, alphaMode: "blend", target, features: { ...v.features, "a3d.transparency": phase } } as never);

describe("weighted transparency shading variants", () => {
  it("refuses only items whose semantics weighted blending cannot reproduce", () => {
    const geometry = Geometry.box();
    const alpha = { blend: true, blendMode: "alpha" as const, depthWrite: false };
    const lit = new PBRMaterial({ baseColor: [1, 0, 0, 0.5], renderState: alpha } as never);
    const textured = new TexturedPBRMaterial({ renderState: alpha } as never);
    const additive = new UnlitMaterial({ color: [1, 1, 1, 0.5], renderState: { ...alpha, blendMode: "additive" } });
    try {
      expect(weightedItemIneligibility({ geometry, material: lit })).toBeUndefined();
      expect(weightedItemIneligibility({ geometry, material: textured })).toBeUndefined();
      expect(weightedItemIneligibility({ geometry, material: lit, renderOrder: 3 })).toBeUndefined();
      // Per-draw callbacks run once per frame on the weighted path (see native-weighted-renderer-integration).
      expect(weightedItemIneligibility({ geometry, material: lit, onBeforeRender: () => {} })).toBeUndefined();
      expect(weightedItemIneligibility({ geometry, material: additive })).toMatch(/blend/);
    } finally { geometry.dispose(); lit.dispose(); textured.dispose(); additive.dispose(); }
  });

  it.runIf(hasGlslang)("links every GLSL variant in both phases", () => {
    const dir = mkdtempSync(join(tmpdir(), "a3d-oit-glsl-"));
    try {
      for (const [i, v] of variants.entries()) for (const phase of ["accumulation", "revealage"]) {
        const result = generateProgramImpl(build(v, phase, "glsl300es"), { flags });
        expect(result.fragment).toContain("u_a3dOpaqueDepth");
        const vert = join(dir, `${i}-${phase}.vert`), frag = join(dir, `${i}-${phase}.frag`);
        writeFileSync(vert, result.vertex); writeFileSync(frag, result.fragment);
        expect(() => execFileSync("glslangValidator", ["-l", vert, frag], { encoding: "utf8" })).not.toThrow();
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.runIf(hasNaga)("validates every WGSL variant in both phases", () => {
    const dir = mkdtempSync(join(tmpdir(), "a3d-oit-wgsl-"));
    try {
      for (const [i, v] of variants.entries()) for (const phase of ["accumulation", "revealage"]) {
        const result = generateWeightedTransparencyWgslPreview(build(v, phase, "wgsl"), { flags });
        expect(result.fragment).toContain("u_a3dOpaqueDepth");
        for (const stage of ["vertex", "fragment"] as const) {
          const file = join(dir, `${i}-${phase}-${stage}.wgsl`);
          writeFileSync(file, result[stage]);
          expect(() => execFileSync("naga", [file], { encoding: "utf8" })).not.toThrow();
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
