// Parity step 3b (frame cost, first frame): a primitive material that authors no sheen is built without sheen factors.
//
// The renderer selects the sheen lobe for any material that is given a sheen colour factor, whatever its value, and the
// compiler used to pass a black colour and the 0.3 roughness default for every `material.pbr`. A plain cube therefore
// compiled 10.6 KB of shader (the sheen lobe with its 256-entry albedo table, and the shared lobe state only it needed)
// that adds exactly nothing: both sheen blocks are guarded by `max3(sheenColor) > 0.0`. These cases pin the cut and
// what it must leave alone.
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { instances } from "../../../packages/engine/src/agent-api/nodes/instances";
import { createProductionPrimitiveMaterial, productionPrimitiveMaterialPoolKey } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { primitiveCarriesSheen } from "../../../packages/engine/src/agent-api/compiler/sheenOptions";
import type { AuraMaterialSpec, AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { Material } from "../../../packages/rendering/src/Material";

const flags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_MATERIALS: true });
const featureContext = { flags, tier: QUALITY_TIERS.high };

const boxNode = (spec: AuraMaterialSpec): AuraPrimitiveNode => primitives.box({ name: "probe", material: spec }).toJSON() as AuraPrimitiveNode;

/** The lobes and sheen uniforms of the material a primitive node is drawn with. */
function built(node: AuraPrimitiveNode): { lobes: string[]; sheenColor: unknown; sheenRoughness: unknown; fragmentBytes: number; fragment: string } {
  const drawn = createProductionPrimitiveMaterial(node);
  try {
    if (!(drawn instanceof Material)) throw new TypeError("expected a Material");
    const features = drawn.programFeatures(featureContext);
    const program = generateProgramImpl(normalizeProgramFeatures({ ...features, target: "glsl300es" }), { flags });
    return {
      lobes: features.extensions.map((extension) => extension.lobe),
      sheenColor: drawn.getParameter("u_sheenColorFactor"),
      sheenRoughness: drawn.getParameter("u_sheenRoughnessFactor"),
      fragmentBytes: program.fragment.length,
      fragment: program.fragment
    };
  } finally { drawn.dispose(); }
}

describe("primitive materials: the sheen lobe is selected only when sheen is authored", () => {
  it("a plain pbr material carries no sheen lobe and compiles no sheen shader", () => {
    const plain = built(boxNode(material.pbr({ color: "#d86a3a" })));
    expect(plain.lobes).not.toContain("sheen");
    expect(plain.fragment).not.toContain("A3D_LOBE_SHEEN");
    expect(plain.fragment).not.toContain("a3dPrd04SheenAlbedo");
    // The uniforms the classic (non-generated) shaders read keep their neutral values: black colour multiplies the lobe to zero.
    expect(Array.from(plain.sheenColor as ArrayLike<number>)).toEqual([0, 0, 0]);
    expect(plain.sheenRoughness).toBe(0);
  });

  it("the same holds for metal, for an explicit sheen of zero, and for an instanced primitive", () => {
    expect(built(boxNode(material.metal({ color: "#c8ccd4" }))).lobes).not.toContain("sheen");
    expect(built(boxNode(material.pbr({ color: "#d86a3a", sheen: 0 }))).lobes).not.toContain("sheen");
    // A sheen colour with no sheen strength resolves to black (colour times strength).
    expect(built(boxNode(material.pbr({ color: "#d86a3a", sheenColor: "#ff0000" }))).lobes).not.toContain("sheen");
    const instanced = instances.box({ transforms: [{ position: [0, 0, 0] }, { position: [2, 0, 0] }], material: material.pbr({ color: "#d86a3a" }) }).toJSON() as AuraPrimitiveNode;
    expect(built(instanced).lobes).not.toContain("sheen");
  });

  it("an authored sheen still selects the lobe, with the same factors as before", () => {
    const sheen = built(boxNode(material.pbr({ color: "#d86a3a", sheen: 0.6 })));
    expect(sheen.lobes).toContain("sheen");
    expect(sheen.fragment).toContain("A3D_LOBE_SHEEN");
    expect(Array.from(sheen.sheenColor as ArrayLike<number>).map((v) => Math.round(v * 1000) / 1000)).toEqual([0.6, 0.6, 0.6]);
    expect(sheen.sheenRoughness).toBeCloseTo(0.3, 6);
    const tinted = built(boxNode(material.pbr({ color: "#d86a3a", sheen: 1, sheenColor: "#ff0000", sheenRoughness: 0.7 })));
    expect(tinted.lobes).toContain("sheen");
    expect(Array.from(tinted.sheenColor as ArrayLike<number>)).toEqual([1, 0, 0]);
    expect(tinted.sheenRoughness).toBeCloseTo(0.7, 6);
    const instanced = instances.box({ transforms: [{ position: [0, 0, 0] }, { position: [2, 0, 0] }], material: material.pbr({ color: "#d86a3a", sheen: 0.5 }) }).toJSON() as AuraPrimitiveNode;
    expect(built(instanced).lobes).toContain("sheen");
  });

  it("an authored sheenRoughness alone keeps its uniform and the lobe (no authored value is dropped)", () => {
    const rough = built(boxNode(material.pbr({ color: "#d86a3a", sheenRoughness: 0.7 })));
    expect(rough.sheenRoughness).toBeCloseTo(0.7, 6);
    expect(rough.lobes).toContain("sheen");
  });

  it("the plain program is smaller by the sheen lobe and differs from the sheen program in nothing else it selects", () => {
    const plain = built(boxNode(material.pbr({ color: "#d86a3a" })));
    const sheen = built(boxNode(material.pbr({ color: "#d86a3a", sheen: 0.6 })));
    expect(sheen.fragmentBytes - plain.fragmentBytes).toBeGreaterThan(4000);
    expect(sheen.lobes.filter((lobe) => lobe !== "sheen")).toEqual(plain.lobes);
  });

  it("materials that differ only in sheen keep different pool keys", () => {
    const plain = productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#d86a3a" })));
    const sheen = productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#d86a3a", sheen: 0.6 })));
    const rough = productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ color: "#d86a3a", sheenRoughness: 0.7 })));
    expect(new Set([plain, sheen, rough]).size).toBe(3);
  });

  it("primitiveCarriesSheen: black and unauthored is the only case without sheen", () => {
    expect(primitiveCarriesSheen([0, 0, 0], undefined)).toBe(false);
    expect(primitiveCarriesSheen([0, 0, 0], 0.3)).toBe(true);
    expect(primitiveCarriesSheen([0, 0, 0], 0)).toBe(true);
    expect(primitiveCarriesSheen([0.2, 0, 0], undefined)).toBe(true);
    expect(primitiveCarriesSheen([0, 0, 0.01], undefined)).toBe(true);
  });
});
