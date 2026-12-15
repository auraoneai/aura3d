import { expect, it, vi } from "vitest";
import { snapshotAppScene } from "../../packages/engine/src/agent-api/app/exportScene";
import { exportGLTF } from "../../packages/assets/src/exporters/GLTFExporter";
import { Geometry } from "../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../packages/rendering/src/PBRMaterial";
import { readIndependentGLTF, transformPoint } from "../support/independent-interchange-readers";

// Keep the renderer, scene builder, and optional app extensions out of this
// resource-level test. Camera, compiler transform math, materials and geometry
// all come from the production modules.
vi.mock("../../packages/engine/src/agent-api/nodes/geometry", () => ({}));
vi.mock("../../packages/engine/src/agent-api/nodes/instances", () => ({}));
vi.mock("../../packages/engine/src/agent-api/nodes/groups", () => ({}));
vi.mock("../../packages/engine/src/agent-api/nodes/scene", () => ({}));
vi.mock("../../packages/engine/src/agent-api/compiler/observations", () => ({}));
vi.mock("../../packages/engine/src/agent-api/compiler/actors", () => ({}));
vi.mock("../../packages/engine/src/agent-api/compiler/animation", () => ({}));
vi.mock("../../packages/engine/src/agent-api/compiler/primitives", () => ({}));
vi.mock("../../packages/engine/src/agent-api/app/runtimeNodes", () => ({ runtimeNodeHandleForSceneNode: () => undefined }));

it("captures mounted CPU geometry under its live group before any draw", () => {
  const geometry = Geometry.box();
  const material = new PBRMaterial({ baseColor: [0.25, 0.5, 1, 1] });
  const node = { kind: "primitive", primitive: "box", name: "Cube", position: [1,0,0] } as const;
  const scene = { schema: "aura3d-scene-snapshot/1.0", background: "#000000", diagnostics: { enabled: false },
    camera: { mode: "perspective", position: [0,0,5], target: [0,0,0], fov: 60 },
    nodes: [{ kind: "group", name: "Stage", runtime: { id: "stage" }, children: [
      node, { kind: "light", light: "point", name: "Light", intensity: 2, position: [0,3,0] }
    ] }]
  } as const;
  const resources = { actors: [], primitives: [{ node, currentLodIndex: 0, resources: [{ geometry, material, name: "Geometry",
    bounds: { min: [-0.5,-0.5,-0.5], max: [0.5,0.5,0.5] }, textureStatus: "none" }] }] } as unknown as Parameters<typeof snapshotAppScene>[1];
  const registry = { get: (id: string) => id === "stage" ? { snapshot: () => ({ position: [4,0,0], scale: 2 }) } : undefined } as unknown as Parameters<typeof snapshotAppScene>[2];
  try {
    const snapshot = snapshotAppScene(scene, resources, registry, 2, 0);
    const doc = readIndependentGLTF(exportGLTF(snapshot, { binary: true }).data as Uint8Array);
    expect(doc.findNode("Cube").parent).toBe(doc.findNode("Stage").index);
    expect(transformPoint(doc.findNode("Geometry").world, [0,0,0])).toEqual([6,0,0]);
    expect(transformPoint(doc.findNode("Light").world, [0,0,0])).toEqual([4,6,0]);
    expect(doc.json.cameras[0].perspective.yfov).toBeCloseTo(Math.PI / 3);
    expect(doc.json.extensions.KHR_lights_punctual.lights[0].intensity).toBe(2);
    expect(doc.materials[0]!.pbrMetallicRoughness.baseColorFactor).toEqual([0.25,0.5,1,1]);
    expect(() => snapshotAppScene(scene, resources, registry, 2, 0, AbortSignal.abort())).toThrow(/cancel/i);
  } finally { material.dispose(); geometry.dispose(); }
});
