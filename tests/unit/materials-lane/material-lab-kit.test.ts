/** `sceneKits.materialLab()` carries one swatch per physical material extension, with the shader inputs it needs. */
import { describe, expect, it } from "vitest";
import { sceneKits } from "../../../packages/engine/src/public/index";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import type { AuraPrimitiveNode, AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

const EXPECTED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "velvet sheen extension swatch": { u_sheenRoughnessFactor: 0.35 },
  "thin-film iridescence extension swatch": { u_iridescenceFactor: 1, u_iridescenceIor: 1.3 },
  "brushed anisotropy extension swatch": { u_anisotropyStrength: 0.85 },
  "amber specular-colour extension swatch": { u_specularFactor: 0.8 },
  "high-ior extension swatch": { u_ior: 2.4 },
  "dispersive glass extension swatch": { u_transmissionFactor: 1, u_dispersion: 6, u_ior: 1.6 },
  "amber volume glass extension swatch": { u_transmissionFactor: 1, u_volumeThicknessFactor: 1.2, u_volumeAttenuationDistance: 0.4 },
  "frosted transmission extension swatch": { u_transmissionFactor: 1 },
  "rough clay diffuse-roughness extension swatch": { u_diffuseRoughness: 1 }
};

describe("sceneKits.materialLab physical extension row", () => {
  const kit = sceneKits.materialLab();
  const nodes: readonly AuraSceneNode[] = kit.nodes;

  it("keeps the kit's own diagnostics clean and names every extension in its evidence", () => {
    expect(kit.diagnostics.problems).toEqual([]);
    expect(kit.diagnostics.structuralScore).toBe(5);
    const evidence = kit.evidence.join(" ");
    for (const name of ["sheen", "iridescence", "anisotropy", "specular", "ior", "dispersion", "volume", "transmission", "diffuse_roughness"]) {
      expect(evidence).toContain(`KHR_materials_${name}`);
    }
  });

  it.each(Object.entries(EXPECTED))("%s reaches the runtime material", (name, uniforms) => {
    const node = nodes.find((entry): entry is AuraPrimitiveNode => entry.kind === "primitive" && entry.name === name);
    expect(node, name).toBeDefined();
    const material = createProductionRuntimePrimitiveEntries([node!])[0]!.resources[0]!.material as { getParameter(name: string): unknown };
    for (const [uniform, value] of Object.entries(uniforms)) expect(material.getParameter(uniform), `${name} ${uniform}`).toBeCloseTo(value, 5);
  });
});
