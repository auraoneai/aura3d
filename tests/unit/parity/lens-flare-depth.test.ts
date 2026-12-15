import { describe, expect, it } from "vitest";
import { Geometry, UnlitMaterial, type RenderItem } from "@aura3d/rendering";
import { createProductionLensFlares } from "../../../packages/engine/src/agent-api/compiler/lensFlare";
import { createLensFlareNode, type AuraLensFlareOptions } from "../../../packages/engine/src/agent-api/nodes/lensFlare";
import type { AuraCameraSpec, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

const camera: AuraCameraSpec = { mode: "perspective", fov: 60, position: [0, 0, 10], target: [0, 0, 0] };
const snapshot = (options: AuraLensFlareOptions = {}, view = camera): AuraSceneSnapshot => ({
  schema: "aura3d-scene-snapshot/1.0",
  background: "#000000",
  diagnostics: { enabled: false },
  camera: view,
  nodes: [createLensFlareNode({
    position: [2, 0, 0], sourceRadius: 0.2,
    elements: [{ size: 100, distance: 0 }, { size: 40, distance: 1 }],
    ...options
  }).toJSON()]
});
const at = (x: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1];

function fixture() {
  const geometry = Geometry.litCube(1);
  const runtime = createProductionLensFlares(() => undefined);
  let time = 0;
  function evaluate(wall: Partial<RenderItem>, scene = snapshot(), cameraCut = false) {
    let collected = 0;
    const source = runtime.prepare({
      *collectRenderItems() {
        collected++;
        yield { geometry, ...wall };
      },
      ...(cameraCut ? { views: [{ cameraCut, camera: {}, viewport: { x: 0, y: 0, width: 600, height: 600 } }] } : {})
    }, scene, undefined, time += 16, 1, 600);
    const items = Array.from(source.collectRenderItems!());
    expect(items).toHaveLength(3);
    const node = scene.nodes[0]!;
    if (node.kind === "lensflare" && node.occlusion === "depth") {
      expect(Array.from(source.collectRenderItems!())).toEqual(items);
      expect(collected).toBe(1);
    }
    const colors = items.slice(1).map(item => ((item.material as UnlitMaterial).getParameter("u_baseColor") as number[])[0]!);
    expect(colors[0]).toBe(colors[1]);
    return colors[0]!;
  }
  return { evaluate, dispose() { runtime.dispose(); geometry.dispose(); } };
}

describe("R187-186 projected lens flare source depth", () => {
  it("sweeps a wall over a light and suppresses both the glow and mirrored ghost within three frames", () => {
    const { evaluate, dispose } = fixture();
    try {
      const baseline = evaluate({ modelMatrix: at(-1, 5) }); // wall over the ghost only
      expect(baseline).toBe(1);
      const partial = evaluate({ modelMatrix: at(1.56, 5) });
      expect(partial).toBeGreaterThan(0.2);
      expect(partial).toBeLessThan(0.95);
      const covered = { modelMatrix: at(1, 5) };
      expect(evaluate(covered)).toBeCloseTo(partial * 0.15);
      expect(evaluate(covered)).toBeGreaterThan(0);
      expect(evaluate(covered) / baseline).toBeLessThan(0.01);
      expect(evaluate({ modelMatrix: at(2, -1) }, snapshot(), true)).toBe(1);
      expect(evaluate(covered, snapshot({}, { ...camera, position: [0, 0, 16] }))).toBe(0);
    } finally { dispose(); }
  });

  it("tests parallel orthographic rays against moving instances and supports the legacy modes", () => {
    const { evaluate, dispose } = fixture();
    const view: AuraCameraSpec = { ...camera, mode: "orthographic", orthographicSize: 4 };
    try {
      const wall = { instanceTransforms: at(2, 5) };
      expect(evaluate(wall, snapshot({}, view))).toBe(0);
      expect(evaluate(wall, snapshot({ occlusion: "frustum" }, view))).toBe(1);
      expect(evaluate(wall, snapshot({ occlusion: "none" }, view))).toBe(1);
      expect(evaluate({ instanceTransforms: at(1, 5) }, snapshot({}, view))).toBe(1);
    } finally { dispose(); }
  });

  it("uses the active camera tile for frustum rejection and the default four-pixel source disc", () => {
    const { evaluate, dispose } = fixture();
    const view = { ...camera, viewOffset: { fullWidth: 1200, fullHeight: 600, x: 600, y: 0, width: 600, height: 600 } };
    try {
      const lamp = snapshot({ position: [8, 0, 0], sourceRadius: undefined }, view);
      // The source is outside a centred square frustum, but inside the right tile.
      expect(evaluate({ modelMatrix: at(4, 5) }, lamp)).toBe(0);
      const partial = evaluate({ modelMatrix: at(4.9, 5) }, lamp, true);
      expect(partial).toBeGreaterThan(0);
      expect(partial).toBeLessThan(1);
    } finally { dispose(); }
  });

  it("ignores transparent draws, inactive layers and geometry behind the lamp", () => {
    const { evaluate, dispose } = fixture();
    const material = new UnlitMaterial({ renderState: { blend: true, depthWrite: false } });
    try {
      expect(evaluate({ modelMatrix: at(1, 5), material })).toBe(1);
      expect(evaluate({ modelMatrix: at(1, 5), layerMask: 2 }, snapshot({}, { ...camera, layers: 1 }))).toBe(1);
      expect(evaluate({ modelMatrix: at(2, -2) })).toBe(1);
    } finally { dispose(); material.dispose(); }
  });
});
