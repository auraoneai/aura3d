import { describe, expect, it } from "vitest";
import { materialEmission } from "../../../packages/engine/src/agent-api/compiler/materialEnergy";
import { packMetalRough } from "../../../packages/engine/src/agent-api/compiler/metalRoughPacking";
import { displacementBounds } from "../../../packages/rendering/src/materials/displacementBounds";
import { normalOptions } from "../../../packages/rendering/src/materials/normalOptions";
import { prd02DepthWgsl, prd02DepthVariantDefines } from "../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary";
import type { ShadowCasterVariantKey } from "../../../packages/rendering/src/contracts/shadows";

const rough = { width: 2, height: 1, data: new Uint8Array([0, 30, 0, 0, 0, 50, 0, 0]) };
const metal = { width: 1, height: 2, data: new Uint8Array([0, 0, 40, 0, 0, 0, 80, 0]) };
describe("R187 material slots", () => {
  it("resamples unrelated dimensions, baking only the independent offsets", () => {
    const result = packMetalRough(rough, metal, { offset: [0.5, 0] });
    expect(result.transform).toBeUndefined();
    expect([...result.data]).toEqual([255,50,40,255,255,30,40,255,255,50,80,255,255,30,80,255]);
    const common = { rotation: 0.75 };
    expect(packMetalRough(rough, metal, common, common).transform).toBe(common);
  });
  it("preserves an absent multiplier at unity", () => {
    expect([...packMetalRough(rough, undefined).data]).toEqual([255,30,255,255,255,50,255,255]);
    expect([...packMetalRough(undefined, metal).data]).toEqual([255,255,40,255,255,255,80,255]);
  });
  it("uses linear emission by default and preserves explicit darkness", () => {
    expect(materialEmission(undefined, true)).toBe(1);
    expect(materialEmission({ emissiveProfile: "legacy-6.0" }, true)).toBe(1.35);
    expect(materialEmission({ emissiveIntensity: 0 }, true)).toBe(0);
  });
  it("keeps independent signed axes and validates both components", () => {
    expect(normalOptions([1, -1])).toEqual({ u_normalScale: 1, u_normalAxes: [-1, 1, 0, 0] });
    expect(normalOptions(0.5, "object").u_normalAxes[2]).toBe(1);
    expect(() => normalOptions([0, NaN])).toThrow(/normalScale/);
  });
  it.each([0.4, 1.7, -1.7])("encloses both displacement endpoints at scale %s", scale => {
    const bounds = { min: [0,0,0], max: [1,1,1] } as const;
    const fields = new Map<string, unknown>([["u_displacementTexture", { texture: {} }], ["u_displacementScale", scale], ["u_displacementBias", -0.1]]);
    const result = displacementBounds(bounds, { getParameter: name => fields.get(name) });
    expect(result.min[0]).toBe(-Math.max(0.1, Math.abs(scale - 0.1)));
    expect(result.max[2]).toBe(1 - result.min[0]);
    expect(bounds.min[0]).toBe(0);
  });
  it.each([undefined, 0, 1])("uses one UV declaration per set for base %s with a separate UV1 green mask", base => {
    const key: ShadowCasterVariantKey = { skinning: 0, skinningTexture: false, morphTargets: false, instanced: false,
      batched: false, alphaTest: true, alphaHash: false, doubleSided: false,
      features: { "prd02.depthGreenMask": 1, ...(base === undefined ? {} : { "prd02.depthAlphaMap": base }) } };
    const { webgpu, portableBindings } = prd02DepthWgsl(key);
    expect(webgpu.vertex.match(/@location\(7\)/g)).toHaveLength(1);
    expect(webgpu.fragment).toContain("u_alphaMapTextureSampler, maskUv).g");
    expect(portableBindings.some(b => b.name === "u_alphaMapTexture")).toBe(true);
    expect(prd02DepthVariantDefines(key).A3D_DEPTH_MASK_OWN_UV).toBe(base === 1 ? 0 : 1);
  });
});
