import { expect, it, vi } from "vitest";
import { applyBroadcastLens } from "../../../apps/showcase-aura-links-3d/src/game/broadcastLens";

it("retains flyover targets through the sharp address view for the next cup camera", () => {
  const post = { setEffect: vi.fn(), setEffectEnabled: vi.fn() };
  applyBroadcastLens(post, true, "high", true, 70);
  applyBroadcastLens(post, true, "high", false);
  applyBroadcastLens(post, true, "high", true, 4);
  expect(post.setEffectEnabled.mock.calls).toEqual([true, false, true].map(on => ["depthOfField", on]));
  expect(post.setEffect.mock.calls).toEqual([
    ["depthOfField", { keepTargetsWarm: true }],
    ["depthOfField", { focusDistance: 70 }],
    ["depthOfField", { keepTargetsWarm: true }],
    ["depthOfField", { keepTargetsWarm: true }],
    ["depthOfField", { focusDistance: 4 }]
  ]);
});

it("does not request targets for the original look or the low tier", () => {
  const post = { setEffect: vi.fn(), setEffectEnabled: vi.fn() };
  applyBroadcastLens(post, false, "high", true, 4);
  applyBroadcastLens(post, true, "low", true, 4);
  expect(post.setEffect).not.toHaveBeenCalled();
  expect(post.setEffectEnabled).not.toHaveBeenCalled();
});

it("still sets focus and toggles the lens on a runtime without warm target support", () => {
  const post = {
    setEffect: vi.fn((_name: string, patch: Record<string, unknown>) => {
      if ("keepTargetsWarm" in patch) throw new Error("POST_FIELD_UNSUPPORTED");
    }),
    setEffectEnabled: vi.fn()
  };
  applyBroadcastLens(post, true, "high", true, 3);
  expect(post.setEffect).toHaveBeenLastCalledWith("depthOfField", { focusDistance: 3 });
  applyBroadcastLens(post, true, "high", false);
  expect(post.setEffectEnabled.mock.calls).toEqual([["depthOfField", true], ["depthOfField", false]]);
});
