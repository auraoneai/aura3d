// The weighted (order-independent) transparent group is drawn once per phase, so it asks whether the active shading
// providers can be replayed. With every lane the engine ships installed and no flag set, they can: the velocity feature
// moved to the A3D_QR_POST flag and the world lane became default-on, and each silently turned every weighted scene back
// to sorted transparency.
import { describe, expect, it } from "vitest";
import "../../../packages/engine/src/lanes/index";
import "../../../packages/rendering/src/lanes/index";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { potentiallyActiveShaderFeatures, registerShaderFeature } from "../../../packages/rendering/src/contracts/program";
import { forwardWeightedReplaySafe, forwardWeightedReplayUnsafeReason } from "../../../packages/rendering/src/ForwardPass";

describe("weighted transparency under the engine's default features", () => {
  it("replays every stock feature and lobe", () => {
    const flags = resolveQrFlags({});
    expect(potentiallyActiveShaderFeatures(flags).map((f) => f.id)).toEqual(expect.arrayContaining(["prd03.velocity", "prd10.caustics"]));
    expect(forwardWeightedReplayUnsafeReason([], flags)).toBeUndefined();
    expect(forwardWeightedReplaySafe([], flags)).toBe(true);
  });

  it("still refuses a feature the engine did not ship, and names it", () => {
    const unregister = registerShaderFeature({ id: "app.custom", owner: "app", flag: "A3D_QR_CORE", chunks: [], hooks: [], select: () => undefined } as never);
    try {
      expect(forwardWeightedReplayUnsafeReason([], resolveQrFlags({}))).toBe("provider feature:app.custom");
    } finally { unregister(); }
  });
});
