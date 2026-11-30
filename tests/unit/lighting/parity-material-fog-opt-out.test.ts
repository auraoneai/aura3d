/**
 * three.js r187 parity, step 9: `material.fog = false` on a PBR material.
 *
 * The opt-out reached the legacy fog uniforms but not the scene fog feature (`prd07.fog`), whose selector looked only
 * at the flags and the quality tier. A `material.pbr({ fog: false })` surface was therefore fogged like its
 * neighbours, while a classic material with `fog: false` was not. The selector now skips an item whose material opts
 * out. Rendered pixels on both back ends are in tests/browser/parity-lights-shadows.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MaterialInstance } from "../../../packages/rendering/src/MaterialInstance";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { prd07FeatureBits, prd07FogSelect, prd07MaterialFogOptOut } from "../../../packages/rendering/src/vfx/prd07FeaturePars";

const FOG_ON = resolveQrFlags({ options: { A3D_QR_VFX_FOG: true } });
const FOG_OFF = resolveQrFlags({ options: ["none"] });
const item = (material: RenderItem["material"]): RenderItem => ({ geometry: Geometry.triangle(), material, label: "probe" }) as RenderItem;

describe("scene fog skips a material that opts out", () => {
  const fogged = new PBRMaterial({});
  const clear = new PBRMaterial({ fog: false });

  it("selects the fog program for a material that keeps fog, on every tier model", () => {
    expect(prd07FogSelect({ flags: FOG_ON, tier: QUALITY_TIERS.low, item: item(fogged) })).toBe(QUALITY_TIERS.low.volumetricFog === "analytic" ? "height" : "volumetric");
    expect(prd07FogSelect({ flags: FOG_ON, tier: QUALITY_TIERS.high, item: item(fogged) })).toBeDefined();
    // A caller that passes no item (program warm-up) is unchanged.
    expect(prd07FogSelect({ flags: FOG_ON, tier: QUALITY_TIERS.high })).toBeDefined();
  });

  it("selects no fog for a material with fog: false, including through a material instance", () => {
    expect(prd07FogSelect({ flags: FOG_ON, tier: QUALITY_TIERS.high, item: item(clear) })).toBeUndefined();
    expect(prd07FogSelect({ flags: FOG_ON, tier: QUALITY_TIERS.high, item: item(new MaterialInstance(clear)) })).toBeUndefined();
    expect(prd07FogSelect({ flags: FOG_ON, tier: QUALITY_TIERS.high, item: item(new MaterialInstance(fogged)) })).toBeDefined();
    expect(prd07MaterialFogOptOut(item(clear))).toBe(true);
    expect(prd07MaterialFogOptOut(item(fogged))).toBe(false);
    expect(prd07MaterialFogOptOut(undefined)).toBe(false);
    expect(prd07MaterialFogOptOut({ geometry: Geometry.triangle(), label: "no material" } as RenderItem)).toBe(false);
  });

  it("the per-item feature bits carry no fog bit for the opted-out material", () => {
    const input = { pass: "forward" as const, tier: QUALITY_TIERS.high, flags: FOG_ON };
    expect(prd07FeatureBits({ ...input, item: item(fogged) })["prd07.fog"]).toBeDefined();
    expect(prd07FeatureBits({ ...input, item: item(clear) })["prd07.fog"]).toBeUndefined();
  });

  it("with the fog flag off nothing is selected for either material", () => {
    expect(prd07FogSelect({ flags: FOG_OFF, tier: QUALITY_TIERS.high, item: item(fogged) })).toBeUndefined();
    expect(prd07FogSelect({ flags: FOG_OFF, tier: QUALITY_TIERS.high, item: item(clear) })).toBeUndefined();
  });
});
