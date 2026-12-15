import { expect, it, vi } from "vitest";
import { createAuraRuntimeNodeRegistry, primitiveFrameState } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitive } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";

function fixture() {
  const object = primitive("sphere", { material: material.pbr({ color: "#778899" }) }).runtime({ id: "object" });
  return createAuraRuntimeNodeRegistry(scene().add(object).toJSON());
}

it("projects current transform and material without copying the public diagnostic snapshot", () => {
  const registry = fixture();
  try {
    const handle = registry.require("object");
    const first = primitiveFrameState(handle);
    expect(first).not.toHaveProperty("effects");
    expect(first).not.toHaveProperty("morphTargets");
    expect(handle.snapshot()).toMatchObject({ effects: [], morphTargets: {} });
    const version = handle.version;
    handle.setRotation(0.2, 0.4, 0.1);
    expect(handle.version).toBe(version + 1);
    handle.setPivot(1, 0, 0).setPosition(4, 3, 2).setScale(2);
    const next = material.pbr({ color: "#123456" });
    handle.setMaterial(next);
    handle.visible = false;
    const frame = primitiveFrameState(handle);
    expect(frame).toMatchObject({
      position: [4, 3, 2], rotation: [0.2, 0.4, 0.1], pivot: [1, 0, 0],
      scale: 2, visible: false, material: next
    });
    expect(first.rotation).toEqual([0, 0, 0]);
    handle.setRotation(1, 2, 3);
    expect(frame.rotation).toEqual([0.2, 0.4, 0.1]);
    expect(primitiveFrameState(handle).rotation).toEqual([1, 2, 3]);
  } finally { registry.dispose(); }
});

it("retains overridden snapshots and observes transitions to dense instance buffers", () => {
  const registry = fixture();
  try {
    const handle = registry.require("object");
    const snapshot = handle.snapshot();
    const spy = vi.spyOn(handle, "snapshot").mockReturnValue({ ...snapshot, visible: false });
    try {
      expect(primitiveFrameState(handle).visible).toBe(false);
      expect(spy).toHaveBeenCalledOnce();
    } finally { spy.mockRestore(); }
    handle.setInstances([{ position: [1, 2, 3] }], ["#abcdef"]);
    expect(primitiveFrameState(handle).instanceColors).toEqual(["#abcdef"]);
    const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 5, 6, 1]);
    const colors = new Float32Array([1, 0, 0, 1]);
    handle.setInstanceMatrices(matrix, 1, colors);
    expect(primitiveFrameState(handle)).toMatchObject({ instanceMatrices: matrix, instanceRgba: colors });
    handle.setInstances([{ position: [7, 8, 9] }]);
    expect(primitiveFrameState(handle).instanceMatrices).toBeUndefined();
  } finally { registry.dispose(); }
});
