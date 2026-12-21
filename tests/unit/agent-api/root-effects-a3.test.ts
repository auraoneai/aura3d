import { describe, expect, test } from "vitest";
import { effects, primitives, renderer, scene } from "@aura3d/engine";
import type { AuraEffectNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { createRendererDiagnosticReport, legacyChainUnreadGradeFields } from "../../../packages/engine/src/agent-api/rendererDiagnostics";

/** muse3jsparity-PRD A3: new root effect nodes are constructible and honest. */
describe("root effects A3 nodes", () => {
  test("all six nodes construct from @aura3d/engine only", () => {
    const nodes = [
      effects.colorGrade({ exposure: 1.1, contrast: 1.2, saturation: 1.1 }).toJSON(),
      effects.antiAlias({ mode: "fxaa" }).toJSON(),
      effects.outline({ color: "#ff9822", width: 3 }).toJSON(),
      effects.screenSpaceReflections({ intensity: 0.9 }).toJSON(),
      effects.depthOfField({ focus: 0.42, aperture: 0.35, maxBlur: 4 }).toJSON(),
      effects.motionBlur({ intensity: 0.5 }).toJSON()
    ];
    expect(nodes.map((node) => (node as { effect: string }).effect)).toEqual([
      "color-grade", "anti-alias", "outline",
      "screen-space-reflections", "depth-of-field", "motion-blur"
    ]);
  });

  test("submittable passes appear in requestedPasses unmounted", () => {
    const diagnostics = renderer.diagnostics(
      scene()
        .add(primitives.box({ name: "a3 grade subject" }))
        .add(effects.colorGrade({ contrast: 1.2, saturation: 1.1 }))
        .add(effects.antiAlias({ mode: "fxaa" }))
        .add(effects.outline({ width: 3 }))
        .add(effects.screenSpaceReflections({ intensity: 0.9 }))
        .add(effects.depthOfField({ focus: 0.42, aperture: 0.35, maxBlur: 4 }))
    );
    expect(diagnostics.postprocess.requested).toBe(true);
    for (const pass of ["color-grade", "ssr", "depth-of-field", "outline", "fxaa"]) {
      expect(diagnostics.postprocess.requestedPasses).toContain(pass);
    }
    expect(diagnostics.postprocess.actualPasses).toEqual([]);
  });

  test("temporal intents are requested without claiming unmounted GPU execution", () => {
    const diagnostics = renderer.diagnostics(
      scene()
        .add(primitives.box({ name: "a3 withheld subject" }))
        .add(effects.motionBlur({ intensity: 0.5 }))
        .add(effects.antiAlias({ mode: "taa" }))
    );
    expect(diagnostics.postprocess.requestedPasses).toContain("motion-blur");
    expect(diagnostics.postprocess.requestedPasses).toContain("taa");
    const warnings = diagnostics.warnings.join(" ");
    expect(warnings).not.toContain("withheld");
    expect(diagnostics.postprocess.actualPasses).toEqual([]);
    expect(diagnostics.postprocess.pixelBacked).toBe(false);
  });

  test("anti-alias off submits nothing and warns nothing", () => {
    const diagnostics = renderer.diagnostics(
      scene()
        .add(primitives.box({ name: "a3 aa off subject" }))
        .add(effects.antiAlias({ mode: "off" }))
    );
    expect(diagnostics.postprocess.requestedPasses).not.toContain("fxaa");
    expect(diagnostics.warnings.join(" ")).not.toContain("withheld");
  });

  test("grade params the default chain consumes raise no warning (row 29)", () => {
    const diagnostics = renderer.diagnostics(
      scene()
        .add(primitives.box({ name: "a3 grade params subject" }))
        .add(effects.colorGrade({ exposure: 1.2, shadows: 0.1, highlights: 0.1, lut: "warm-table" }))
    );
    const warnings = diagnostics.warnings.join(" ");
    expect(warnings).not.toContain("color-grade");
    expect(warnings).not.toContain("COLOR_GRADE_LEGACY_CHAIN");
  });

  test("a mounted legacy chain names exactly the grade fields it drops", () => {
    const grade = effects.colorGrade({ exposure: 1.2, contrast: 1.1, shadows: 0.1, highlights: 0.1, lut: "warm-table" }).toJSON() as AuraEffectNode;
    expect(legacyChainUnreadGradeFields(grade, "v2")).toEqual([]);
    expect(legacyChainUnreadGradeFields(grade, undefined)).toEqual([]);
    // compat.post "3.0" still multiplies exposure into tone mapping (postFlagOn), so only the S10/S10b fields drop.
    expect(legacyChainUnreadGradeFields(grade, "compat-legacy")).toEqual(["shadows", "highlights", "lut"]);
    expect(legacyChainUnreadGradeFields(grade, "flag-off-legacy")).toEqual(["exposure", "shadows", "highlights", "lut"]);
    const snapshot = scene().add(primitives.box({ name: "legacy grade subject" })).add(effects.colorGrade({ shadows: 0.2 })).toJSON();
    const observation = (postChain: "v2" | "compat-legacy") => ({
      mounted: true, backend: "production-runtime" as const, postChain,
      postprocess: { renderPass: true, outputPass: true, bloomPass: false, ambientOcclusionPass: false, contactOcclusionReceiver: false,
        pixelBacked: true, actualPasses: ["tone-mapping", "color-grade"], fallbackPasses: [], executionMode: "unknown" as const }
    });
    expect(createRendererDiagnosticReport(snapshot, observation("v2")).warnings.join(" ")).not.toContain("COLOR_GRADE_LEGACY_CHAIN");
    expect(createRendererDiagnosticReport(snapshot, observation("compat-legacy")).warnings.join(" "))
      .toContain("COLOR_GRADE_LEGACY_CHAIN: color-grade shadows is not read by the compat.post \"3.0\" legacy post chain");
  });
});
