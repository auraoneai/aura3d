/**
 * Weighted OIT variants admitted for ordinary lit scenes: sun shadow receive
 * (cascades, filter, contact hardening) and map-free emissive strength. Every
 * variant must generate and validate offline (glslangValidator for GLSL ES
 * 3.00, naga for WGSL) in both phases, and the shared eligibility helpers must
 * accept exactly these shading features.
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
import { weightedExtensionsSupported, weightedProgramFeaturesSupported } from "../../../packages/rendering/src/transparency/WeightedTransparency";

const flags: QrFlags = { values: {}, on: () => true };
const sun = { dir: 1, point: 0, spot: 0, rect: 0, clustered: false, hemisphere: false } as const;
const variants: readonly Partial<ProgramGraphFeatures>[] = [
  { lighting: "lit", lights: sun, shadows: { cascades: 2, pcfTaps: 4, localShadows: 0, contact: false },
    extensions: [{ lobe: "emissive-strength", maps: [], bits: { map: false } }],
    features: { "prd02.shadowFilter": 3, "a3d.shadowContactHardening": true } },
  { lighting: "lit", lights: sun, shadows: { cascades: 4, pcfTaps: 4, localShadows: 0, contact: false }, features: { "prd02.shadowFilter": 3 } },
  { lighting: "unlit", features: {} }
];
const hasNaga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const hasGlslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const build = (v: Partial<ProgramGraphFeatures>, phase: string, target: "glsl300es" | "wgsl") =>
  normalizeProgramFeatures({ ...v, alphaMode: "blend", target, features: { ...v.features, "a3d.transparency": phase } } as never);

describe("weighted transparency shading variants", () => {
  it("accepts shading-only features and map-free emissive strength, refusing others", () => {
    expect(weightedProgramFeaturesSupported({ "a3d.transparency": "accumulation", "prd02.shadowFilter": 3, "a3d.shadowContactHardening": true, "prd02.ibl": true })).toBe(true);
    expect(weightedProgramFeaturesSupported({ "a3d.transparency": "accumulation", "a3d.nativePrimitive": "triangles" })).toBe(true);
    expect(weightedProgramFeaturesSupported({ "a3d.transparency": "accumulation", "a3d.nativePrimitive": "points" })).toBe(false);
    expect(weightedProgramFeaturesSupported({ "a3d.transparency": "accumulation", "prd15.parityPoints": 2 })).toBe(false);
    expect(weightedProgramFeaturesSupported({ "a3d.transparency": "accumulation", "a3d.clipping": true })).toBe(false);
    expect(weightedExtensionsSupported([{ lobe: "emissive-strength", maps: [] }])).toBe(true);
    expect(weightedExtensionsSupported([{ lobe: "emissive-strength", maps: ["emissive"] }])).toBe(false);
    expect(weightedExtensionsSupported([{ lobe: "clearcoat", maps: [] }])).toBe(false);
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
