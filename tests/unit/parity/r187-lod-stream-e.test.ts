import "@aura3d/engine";
import { expect, it } from "vitest";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { tagLodLevel, type AuraLodRootSpec } from "../../../packages/engine/src/agent-api/lodMarkers";
import type { AuraPrimitiveNode, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

it("R187-431 holds two production LOD selections for 60 frames and starts fresh on remount", () => {
  const roots: readonly AuraLodRootSpec[] = [
    { position: [0, 0, 0], thresholds: [{ maxDistance: 10 }, {}], hysteresis: 2 },
    { position: [20, 0, 0], thresholds: [{ maxDistance: 10 }, {}], hysteresis: 2 }
  ];
  const nodes = roots.flatMap((root, i) => ["near", "far"].map((level, levelIndex) => {
    const id = `${i}-${level}`;
    return tagLodLevel({ kind: "primitive", primitive: "box", name: id, runtime: { id } } as AuraPrimitiveNode,
      { root, levelIndex }) as AuraPrimitiveNode;
  }));
  const snapshot = {
    schema: "aura3d-scene-snapshot/1.0", nodes, background: "#000000", diagnostics: { enabled: false },
    camera: { mode: "orbit", position: [9, 0, 0], target: [0, 0, 0] }
  } as unknown as AuraSceneSnapshot;
  const canvas = { width: 800, height: 600 } as HTMLCanvasElement;
  const entries = createProductionRuntimePrimitiveEntries(nodes);
  const original = createAuraRuntimeNodeRegistry(snapshot);
  const replacementSnapshot = { ...snapshot, nodes: [...nodes] };
  const replacement = createAuraRuntimeNodeRegistry(replacementSnapshot);
  const warnings = new Set<string>();
  const frame = (x: number, registry = original, scene = snapshot) => {
    const live = { ...scene, camera: { ...scene.camera, position: [x, 0, 0] as const } };
    const { source } = createProductionRuntimeRendererInput(live, canvas, [], entries, 0, registry, warnings,
      { color: [0, 0, 0], intensity: 0 }, []);
    return [...(source.collectRenderItems?.() ?? [])].map(item => item.label?.split(":").at(-1));
  };
  try {
    expect(frame(9)).toEqual(["0-near", "1-far"]);
    for (let i = 0; i < 60; i++) expect(frame(i % 2 === 0 ? 11 : 9)).toEqual(["0-near", "1-far"]);
    expect(frame(12.1)).toEqual(["0-far", "1-near"]);
    expect(frame(9)).toEqual(["0-far", "1-near"]);
    expect(frame(9, replacement, replacementSnapshot)).toEqual(["0-near", "1-far"]);
  } finally {
    original.dispose();
    replacement.dispose();
    for (const entry of entries) for (const resource of entry.resources) resource.geometry.dispose();
  }
});
