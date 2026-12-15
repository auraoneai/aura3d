import { describe, expect, it } from "vitest";
import { InstanceBuffer } from "../../packages/rendering/src/resources/InstanceBuffer";
import { fxKindCapacity } from "../../packages/game/src/juice/fx";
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
      expect(pose).toHaveLength(16 * fxKindCapacity("high"));
      for (let offset = 0; offset < pose.length; offset += 16) {
        expect(pose[offset + 13]! + pose[offset + 5]!).toBeLessThan(0);
      }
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

  it("keeps vertex buffer bytes flat when overlapping impacts pass the initial 16 slots", () => {
    let bytes = 0;
    const device = {
      createBuffer(_kind: string, size: number) {
        bytes += size;
        return { dispose() { bytes -= size; } };
      },
      updateBuffer() {}
    } as unknown as ConstructorParameters<typeof InstanceBuffer>[0];
    const buffer = new InstanceBuffer(device, 64, { colors: true });
    const submit = (count: number) => {
      buffer.setMatrices(new Float32Array(count * 16), count);
      buffer.setColors(new Float32Array(count * 4));
    };
    const initial = bytes;
    submit(18);
    expect(bytes - initial).toBe(1056);
    buffer.dispose();

    for (const { kind, color, count } of Object.values(IMPACT_FX)) {
      const table = tableFx();
      warmImpactFx(table.fx);
      table.fx.tick(1 / 60);
      const mesh = new InstanceBuffer(device, 64, { colors: true });
      const draw = () => {
        const pose = table.draws.get(fxPoolNodeName(kind))!;
        mesh.setMatrices(new Float32Array(pose), pose.length / 16);
        mesh.setColors(new Float32Array(pose.length / 4));
      };
      draw();
      const warmed = bytes;
      for (let i = 0; i < 32; i++) table.fx.tick(1 / 60);
      for (let i = 0; i < 4; i++) {
        table.fx.burst(kind, [0, 0.42, 0], { count, color });
        table.fx.tick(1 / 60);
        draw();
        expect(bytes).toBe(warmed);
      }
      mesh.dispose();
      expect(bytes).toBe(0);
    }
  });
});
