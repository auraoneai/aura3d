// three.js r187 parity (s04): `flatShading` on the material spec.
//
// The chain is: spec flag -> `u_flatShading` on the material the primitive is drawn with -> `flatShading` in the
// material's program features -> the flat-normal variant in the generated GLSL (WebGL2) and WGSL (WebGPU) programs.
// Rendered pixels on both back ends are in tests/browser/parity-material-render-state*.spec.ts.
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { instances } from "../../../packages/engine/src/agent-api/nodes/instances";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { materialIgnoredOptions } from "../../../packages/engine/src/agent-api/nodes/optionDiagnostics";
import { applyMaterialShadingFlags, MATERIAL_FLAT_SHADING_PARAM } from "../../../packages/engine/src/agent-api/compiler/materialShadingFlags";
import {
  createProductionPrimitiveMaterial, createProductionRuntimePrimitiveEntries, productionPrimitiveMaterialPoolKey
} from "../../../packages/engine/src/agent-api/compiler/primitives";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraMaterialSpec, AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { Material } from "../../../packages/rendering/src/Material";

const flags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_MATERIALS: true });
/** The context a pass hands a material when it asks for its program features. */
const featureContext = { flags, tier: QUALITY_TIERS.high };

const boxNode = (spec: AuraMaterialSpec): AuraPrimitiveNode => primitives.box({ name: "probe", material: spec }).toJSON() as AuraPrimitiveNode;

/** The render item the compiler submits for one primitive node, with the material it is drawn with. */
function submittedItem(node: AuraPrimitiveNode): { item: RenderItem; dispose(): void } {
  const snapshot = scene().add(node).toJSON();
  const entries = createProductionRuntimePrimitiveEntries([node]);
  const input = createProductionRuntimeRendererInput(snapshot, { width: 320, height: 240 } as HTMLCanvasElement, [], entries, 0, undefined, new Set(), { color: [0, 0, 0], intensity: 0 }, []);
  const item = [...(input.source.collectRenderItems?.() ?? [])][0]!;
  return { item, dispose: () => { for (const entry of entries) for (const resource of entry.resources) { resource.material.dispose(); resource.geometry.dispose(); } } };
}

const flatFeature = (node: AuraPrimitiveNode): boolean => {
  const { item, dispose } = submittedItem(node);
  try {
    const drawn = item.material;
    // Primitive nodes submit the material itself (never a per-draw instance); assert it so the feature read is typed.
    if (!(drawn instanceof Material)) throw new TypeError("expected the primitive to be drawn with a Material");
    return drawn.programFeatures(featureContext).flatShading;
  } finally { dispose(); }
};

describe("material flatShading: spec to program feature", () => {
  it("keeps the flag on the spec and no longer reports it as an ignored option", () => {
    expect(material.pbr({ flatShading: true }).flatShading).toBe(true);
    expect(material.standard({ flatShading: true }).flatShading).toBe(true);
    expect(material.pbr({}).flatShading).toBeUndefined();
    expect(materialIgnoredOptions(material.pbr({ flatShading: true }))).toEqual([]);
    expect(materialIgnoredOptions(material.metal({ flatShading: true }))).toEqual([]);
  });

  it("selects the flat-normal program feature on the material the primitive is drawn with", () => {
    expect(flatFeature(boxNode(material.pbr({ flatShading: true })))).toBe(true);
    expect(flatFeature(boxNode(material.pbr({ flatShading: false })))).toBe(false);
    expect(flatFeature(boxNode(material.pbr({})))).toBe(false);
    expect(flatFeature(boxNode(material.metal({ flatShading: true })))).toBe(true);
    expect(flatFeature(boxNode(material.clearcoat({ flatShading: true })))).toBe(true);
    const instanced = instances.box({ transforms: [{ position: [0, 0, 0] }, { position: [2, 0, 0] }], material: material.pbr({ flatShading: true }) }).toJSON() as AuraPrimitiveNode;
    expect(flatFeature(instanced)).toBe(true);
  });

  it("writes the parameter only on change and clears it again", () => {
    const built = createProductionPrimitiveMaterial(boxNode(material.pbr({})));
    try {
      expect(built.getParameter(MATERIAL_FLAT_SHADING_PARAM)).toBeUndefined();
      expect(applyMaterialShadingFlags(built, material.pbr({}))).toBe(false);
      // A material that never asked for flat shading gains no parameter, so its program key is unchanged.
      expect(built.getParameter(MATERIAL_FLAT_SHADING_PARAM)).toBeUndefined();
      expect(applyMaterialShadingFlags(built, material.pbr({ flatShading: true }))).toBe(true);
      expect(built.getParameter(MATERIAL_FLAT_SHADING_PARAM)).toBe(1);
      expect(built.programFeatures(featureContext).flatShading).toBe(true);
      const revision = built.getFeatureRevision();
      expect(applyMaterialShadingFlags(built, material.pbr({ flatShading: true }))).toBe(false);
      expect(built.getFeatureRevision()).toBe(revision);
      expect(applyMaterialShadingFlags(built, material.pbr({}))).toBe(true);
      expect(built.getParameter(MATERIAL_FLAT_SHADING_PARAM)).toBe(0);
      expect(built.programFeatures(featureContext).flatShading).toBe(false);
    } finally { built.dispose(); }
  });

  it("leaves unlit and custom-shader materials alone", () => {
    const unlit = createProductionPrimitiveMaterial(boxNode(material.pbr({ unlit: true, flatShading: true })));
    const custom = createCustomShaderMaterial({ glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(1.0); }" } }, "probe");
    try {
      expect(applyMaterialShadingFlags(unlit, material.pbr({ unlit: true, flatShading: true }))).toBe(false);
      expect(unlit.getParameter(MATERIAL_FLAT_SHADING_PARAM)).toBeUndefined();
      expect(applyMaterialShadingFlags(custom, material.pbr({ flatShading: true }))).toBe(false);
      expect(applyMaterialShadingFlags(undefined, material.pbr({ flatShading: true }))).toBe(false);
    } finally { unlit.dispose(); custom.dispose(); }
  });

  it("does not pool a flat material with a smooth one", () => {
    const key = (options: AuraMaterialSpec) => productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#336699", ...options })));
    expect(key({ flatShading: true })).not.toBe(key({}));
    expect(key({ flatShading: false })).toBe(key({}));
    expect(key({ flatShading: true })).toBe(key({ flatShading: true }));
  });
});

describe("material flatShading: both program generators have the variant", () => {
  const lit = (target: "glsl300es" | "wgsl", flatShading: boolean) =>
    generateProgramImpl(normalizeProgramFeatures({ target, lighting: "lit", flatShading }), { flags });

  it("GLSL (WebGL2): the flat variant derives the normal from screen-space derivatives of the world position", () => {
    const flat = lit("glsl300es", true);
    const smooth = lit("glsl300es", false);
    expect(flat.key).not.toBe(smooth.key);
    expect(flat.fragment).toContain("a3dFlatNormal(v_worldPosition)");
    expect(smooth.fragment).not.toContain("geometryNormal = a3dFlatNormal(");
    expect(smooth.fragment).toContain("normalize(v_normal)");
  });

  it("WGSL (WebGPU): the flat variant uses the derivative cross product in place of the interpolated normal", () => {
    const flat = lit("wgsl", true);
    const smooth = lit("wgsl", false);
    expect(flat.key).not.toBe(smooth.key);
    expect(flat.fragment).toContain("normalize(cross(dpdy(input.worldPosition), dpdx(input.worldPosition)))");
    expect(smooth.fragment).not.toContain("cross(dpdy(input.worldPosition), dpdx(input.worldPosition))");
    expect(smooth.fragment).toContain("normalize(input.normal)");
  });
});
