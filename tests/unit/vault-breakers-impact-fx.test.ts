import { describe, expect, it } from "vitest";
import { IMPACT_FX, warmImpactFx } from "../../apps/showcase-vault-breakers/src/impact-fx";
import { createPoolFxLayer, fxPoolNodeName } from "../../packages/game/src/juice/fxPoolLayer";

function tableFx() {
  const draws = new Map<string, number[]>();
  const fx = createPoolFxLayer({
    seed: 17,
    node: id => ({
      setInstanceTransforms(matrices, count) {
        if (count) draws.set(id, Array.from(matrices.slice(0, count * 16)));
      }
    })
  });
  return { fx, draws };
}

describe("Vault Breakers impact effects", () => {
  it("warms both impact meshes under the bed and leaves the first real burst unchanged", () => {
    const warm = tableFx();
    const cold = tableFx();
    warmImpactFx(warm.fx);
    warm.fx.tick(1 / 60);
    expect(warm.draws.size).toBe(2);
    for (const { kind } of Object.values(IMPACT_FX)) {
      const pose = warm.draws.get(fxPoolNodeName(kind))!;
      expect(pose).toHaveLength(16);
      expect(pose[13]! + pose[5]!).toBeLessThan(0);
    }
    for (let i = 0; i < 32; i++) warm.fx.tick(1 / 60);
    expect(warm.fx.liveCount).toBe(0);
    for (const { kind, color, count } of Object.values(IMPACT_FX)) {
      for (const { fx } of [warm, cold]) fx.burst(kind, [0, 0.42, 0], { count, color });
    }
    warm.fx.tick(1 / 60);
    cold.fx.tick(1 / 60);
    expect(warm.draws).toEqual(cold.draws);
  });
});
