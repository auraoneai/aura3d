import { describe, expect, it } from "vitest";
import { trackStockFeature, unchangedStockRecord } from "../../../packages/rendering/src/materials/stockRecord";
import { stockFeatureVerifier } from "../../../packages/rendering/src/program/FeatureSelect";
import { PRD04_MATERIAL_LOBES, isStockPrd04Lobe } from "../../../packages/rendering/src/materials/lobes";
import { PRD04_SHADER_FEATURES } from "../../../packages/rendering/src/materials/features";

describe("stock registry mutation tracking", () => {
  it("revalidates a changed selector without invoking its getter, including after restoration", () => {
    const feature = trackStockFeature({ ...PRD04_SHADER_FEATURES[0]!, chunks: ["chunk"], hooks: ["fragment:pars"] });
    const verify = stockFeatureVerifier([feature]);
    expect(unchangedStockRecord(feature)).toBe(true);
    expect(verify(feature)).toBe(true);
    const original = Object.getOwnPropertyDescriptor(feature, "select")!;
    Object.defineProperty(feature, "select", { configurable: true, get() { throw Error("unexpected selector read"); } });
    expect(verify(feature)).toBe(false);
    Object.defineProperty(feature, "select", original);
    expect(unchangedStockRecord(feature)).toBe(false);
    expect(verify(feature)).toBe(true);
    (feature.hooks as string[])[0] = "vertex:end";
    expect(verify(feature)).toBe(false);
  });

  it("invalidates an untouched lobe when a nested sampler slot changes", () => {
    const entry = PRD04_MATERIAL_LOBES.find(lobe => lobe.id === "unlit")!;
    const slots = entry.samplerSlots as string[];
    const old = slots[0]!;
    expect(isStockPrd04Lobe(entry)).toBe(true);
    try {
      slots[0] = "changed";
      expect(isStockPrd04Lobe(entry)).toBe(false);
    } finally { slots[0] = old; }
    expect(isStockPrd04Lobe(entry)).toBe(true);
  });
});
