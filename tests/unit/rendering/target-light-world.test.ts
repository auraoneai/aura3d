import { describe, expect, it } from "vitest";
import type { AuraLightNode, AuraSceneNode, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { createProductionRuntimeCollectedLights } from "../../../packages/engine/src/agent-api/compiler/observations";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import {
  bindAuthoredLight, createProductionRuntimeCollectedLight, physicalLightDescriptor,
  queueRuntimeLightPatch, updateRuntimeLight, updateRuntimePhotometricLights
} from "../../../packages/engine/src/agent-api/compiler/lights";
import { LightUniforms } from "../../../packages/rendering/src/LightUniforms";
import { createClusteredForwardLighting } from "../../../packages/rendering/src/ClusteredForwardLighting";

const snapshot = (nodes: readonly AuraSceneNode[]): AuraSceneSnapshot => ({
  schema: "aura3d-scene-snapshot/1.0", background: "#000000",
  camera: { mode: "orbit", position: [0, 2, 5], target: [0, 0, 0] },
  nodes, diagnostics: { enabled: false }
});

function mount(node: AuraLightNode) {
  const descriptor = physicalLightDescriptor(node, node.runtime?.id ?? "lamp")!;
  return bindAuthoredLight(createProductionRuntimeCollectedLight(descriptor, true), node, 0, () => descriptor.direction);
}

describe("world-space light targets", () => {
  it.each(["spot", "directional"] as const)("tracks independently animated parents for 120 frames (%s)", kind => {
    const lamp = lights[kind]({ position: [0, 2, 0], targetHandle: { id: "goal" } }).runtime({ id: "lamp" }).toJSON();
    const scene = snapshot([
      { kind: "group", runtime: { id: "rig" }, children: [lamp] },
      { kind: "group", runtime: { id: "track" }, children: [{ kind: "group", runtime: { id: "goal" }, children: [] }] }
    ]);
    const runtime = createAuraRuntimeNodeRegistry(scene);
    const collected = createProductionRuntimeCollectedLights(scene, resolveQrFlags({ options: { A3D_QR_COMPILER: true, A3D_QR_LIGHTING: true } }));
    const light = collected[0]!;
    for (let i = 0; i < 120; i++) {
      runtime.require("rig").setPosition(Math.sin(i / 20), 0, 0);
      runtime.require("track").setPosition(0, 0, Math.cos(i / 10));
      updateRuntimePhotometricLights([lamp], runtime, collected, i/60);
      const a = runtime.require("lamp").getWorldPosition(), b = runtime.require("goal").getWorldPosition();
      const delta = b.map((v, j) => v - a[j]!);
      const dot = delta.reduce((v, x, j) => v + x * light.direction[j]!, 0) / Math.hypot(...delta);
      expect(dot).toBeGreaterThan(Math.cos(Math.PI / 1800));
      expect(light.position).toEqual(a);
    }
    runtime.require("track").setPosition(...runtime.require("lamp").getWorldPosition());
    updateRuntimePhotometricLights([lamp], runtime, collected, 2);
    expect(light.direction[1]).toBeCloseTo(-1);
  });

  it("rejects missing, ambiguous and cyclic targets", () => {
    expect(() => lights.spot({ target: [0, 0, 0], targetHandle: { id: "x" } })).toThrow(/either/);
    const a = lights.spot({ targetHandle: { id: "b" } }).runtime({ id: "a" }).toJSON();
    const b = lights.directional({ targetHandle: { id: "a" } }).runtime({ id: "b" }).toJSON();
    for (const nodes of [[a], [a,b]]) {
      const runtime = createAuraRuntimeNodeRegistry(snapshot(nodes));
      expect(() => updateRuntimePhotometricLights(nodes, runtime, nodes.map(mount), 0)).toThrow(nodes.length === 1 ? /Missing/ : /Cyclic/);
    }
  });

  it("one-sided and two-sided panels cast through the local atlas when asked", () => {
    const twoSidedCaster = mount({ kind: "light", light: "rect", intensity: 1, twoSided: true, shadow: true });
    expect(twoSidedCaster.castsShadow).toBe(true);
    expect(twoSidedCaster.twoSided).toBe(true);
    // An unrequested panel never takes a caster slot: createProductionRuntimeCollectedLights filters rects without
    // `shadow` out of the caster selection (covered in area-shadow-pcss.test.ts).
    // Shadows-lights lane (row 13): a one-sided rect area light is a local-atlas caster.
    const oneSided = mount({ kind: "light", light: "rect", intensity: 1, twoSided: false, shadow: true });
    expect(oneSided.castsShadow).toBe(true);
    expect(oneSided.source.castsShadow).toBe(true);
  });

  it.each([0,1,2])("keeps point power precedence and decay %i through direct and tiled packing", decay => {
    const node = lights.point({ intensity: 99, power: 8*Math.PI, distance: 0, decay }).runtime({ id: "point" }).toJSON();
    const handle = createAuraRuntimeNodeRegistry(snapshot([node])).require("point");
    const light = mount(node);
    expect(light.intensity).toBeCloseTo(2);
    queueRuntimeLightPatch(handle, { intensity: 99, power: 12*Math.PI });
    updateRuntimeLight(node, handle, [light], 0);
    expect(light.intensity).toBeCloseTo(3);
    const cluster = createClusteredForwardLighting([light], 64, 64);
    try {
      const tile = cluster.lightData.texture!.textureLevels[0]!.data as Float32Array;
      for (const packet of [LightUniforms.pack([light]).data, tile]) {
        expect(packet[7]).toBe(0);
        const flux = (r: number) => packet[3]! / Math.pow(r, packet[16]!);
        expect(flux(4) / flux(2)).toBeCloseTo([1,0.5,0.25][decay]!, 6);
      }
    } finally { cluster.dispose(); }
  });
});
