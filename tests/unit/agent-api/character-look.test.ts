import { describe, expect, it } from "vitest";
import { material, primitives } from "../../../packages/engine/src";
import { createProductionPrimitiveMaterial, productionPrimitiveMaterialPoolKey } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { resolveToonPass, toonInkWeights } from "../../../packages/engine/src/agent-api/nodes/effects.toon";

describe("opt-in character looks", () => {
  it("attenuates skin diffuse backlighting by thickness and leaves the oil lobe alone", () => {
    const makeSkin = (thicknessMm: number) => primitives.sphere({ material: material.skin({ thicknessMm }) }).toJSON();
    const thin = createProductionPrimitiveMaterial(makeSkin(0));
    const thick = createProductionPrimitiveMaterial(makeSkin(2));
    expect(thin.getParameter("u_diffuseTransmissionColorFactor")).toEqual([1, 1, 1]);
    const tint = thick.getParameter("u_diffuseTransmissionColorFactor") as readonly number[];
    expect(tint[0]).toBeGreaterThan(tint[1]!);
    expect(tint[1]).toBeGreaterThan(tint[2]!);
    expect(thick.getParameter("u_specularFactor")).toBe(0.46);
    expect(thick.getParameter("u_transmissionFactor")).toBe(0);
    expect(productionPrimitiveMaterialPoolKey(makeSkin(0))).not.toBe(productionPrimitiveMaterialPoolKey(makeSkin(2)));
    expect(() => material.skin({ thicknessMm: -1 })).toThrow(/thicknessMm/);
  });

  it("makes hair an anisotropic masked surface with a separate sheen", () => {
    const hair = createProductionPrimitiveMaterial(primitives.plane({
      material: material.hairCards({ anisotropyRotation: 0.6, alphaCutoff: 0.35 })
    }).toJSON());
    expect(hair.getParameter("u_anisotropyStrength")).toBe(0.78);
    expect(hair.getParameter("u_anisotropyRotation")).toBe(0.6);
    expect(hair.getParameter("u_sheenRoughnessFactor")).toBe(0.48);
    expect(hair.getParameter("u_alphaCutoff")).toBe(0.35);
    expect(hair.renderState).toMatchObject({ blend: false, depthWrite: true, cullMode: "none", alphaToCoverage: true });
  });

  it("adds directional weave and fuzz without changing the legacy fabric preset", () => {
    const cloth = material.textile({ anisotropyRotation: 1.2 });
    expect(cloth.normal).toMatchObject({ texture: "fabric-normal" });
    expect(cloth).toMatchObject({ anisotropy: 0.28, anisotropyRotation: 1.2, sheen: 0.62, sheenRoughness: 0.64 });
    expect(material.fabric()).toMatchObject({ sheen: 0.45, sheenRoughness: 0.78 });
  });

  it("widens the depth ink in display pixels", () => {
    const frame = { width: 5, height: 1, luma: [0.5, 0.5, 0.5, 0.5, 0.5], viewZ: [1, 1, 1, 4, 4] };
    const options = { inkSource: "depth", outline: 1, size: [10, 2] } as const;
    expect(toonInkWeights(frame, options)[1]).toBe(0);
    expect(toonInkWeights(frame, { ...options, outlineWidthPx: 4 })[1]).toBe(1);
    expect(resolveToonPass({ ...options, outlineWidthPx: 4 }).uniforms.u_depth_texel).toEqual([0.4, 2]);
  });
});
