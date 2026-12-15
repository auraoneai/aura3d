import { describe, expect, it } from "vitest";
import { Geometry, UnlitMaterial, type RenderItem } from "@aura3d/rendering";
import { createProductionLensFlares } from "../../../packages/engine/src/agent-api/compiler/lensFlare";
import { createFlareTapState, flareDepthVisibility, flareOccluders } from "../../../packages/engine/src/agent-api/compiler/lensFlareDepth";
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

  it("splits an instanced draw into one bounded occluder per instance (Apex Overdrive: 0.7 fps from unbounded pools)", () => {
    const { evaluate, dispose } = fixture();
    try {
      // Twenty instances: one covers the flare, nineteen sit far off its rays; same answer as the single wall.
      const transforms = new Float32Array(20 * 16);
      for (let i = 0; i < 20; i += 1) transforms.set(i === 7 ? at(1, 5) : at(-40 - i * 3, -20), i * 16);
      expect(evaluate({ instanceTransforms: transforms }, snapshot(), true)).toBe(0);
      transforms.set(at(-60, -20), 7 * 16);
      expect(evaluate({ instanceTransforms: transforms }, snapshot(), true)).toBe(1);
      // Model matrix applies after the instance transform, as on the GPU.
      const offset = new Float32Array(16); offset.set(at(-3, 5));
      const one = new Float32Array(at(4, 0));
      expect(evaluate({ instanceTransforms: one, modelMatrix: offset }, snapshot(), true)).toBe(0);
    } finally { dispose(); }
    const geometry = Geometry.litCube(1);
    try {
      const transforms = new Float32Array(3 * 16);
      [0, 10, 20].forEach((x, i) => transforms.set(at(x, 0), i * 16));
      const occluders = flareOccluders([{ geometry, instanceTransforms: transforms, instanceCount: 3 } as RenderItem]);
      expect(occluders).toHaveLength(3);
      expect(occluders.map((o) => o.bounds?.min[0])).toEqual([-0.5, 9.5, 19.5]);
      expect(occluders.every((o) => o.item.instanceCount === 1 && o.item.instanceTransforms!.length === 16)).toBe(true);
      // A morphed draw with no weighted displacement keeps its rest box.
      expect(flareOccluders([{ geometry, morphTargets: [{}] } as unknown as RenderItem])[0]!.bounds?.max[0]).toBe(0.5);
    } finally { geometry.dispose(); }
  });

  it("bounds skinned and morphed draws by their current pose (Gridlock Courier: 56 s of CPU skinning per ray)", () => {
    const geometry = Geometry.litCube(1);
    try {
      // Two joints: one moves the cube 10 m along +x, one lifts it 3 m; the posed box covers both, never the rest box only.
      const matrices = new Float32Array(32);
      matrices.set(at(10, 0), 0);
      matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 3, 0, 1], 16);
      const skinned = flareOccluders([{ geometry, skinning: { jointCount: 2, matrices }, modelMatrix: new Float32Array(at(0, -2)) } as unknown as RenderItem])[0]!;
      expect([...skinned.bounds!.min]).toEqual([-0.5, -0.5, -2.5]);
      expect([...skinned.bounds!.max]).toEqual([10.5, 3.5, -1.5]);
      // A half-weighted target that pushes vertices up to 4 m along y grows the box by 2 m on that axis.
      const morphed = flareOccluders([{ geometry, morphTargets: [{ positions: [[0, 4, 0], [0, -1, 0]] }], morphWeights: [0.5] } as unknown as RenderItem])[0]!;
      expect([...morphed.bounds!.min]).toEqual([-0.5, -2.5, -0.5]);
      expect([...morphed.bounds!.max]).toEqual([0.5, 2.5, 0.5]);
      // Non-finite palettes fall back to testing every triangle.
      expect(flareOccluders([{ geometry, skinning: { jointCount: 1, matrices: new Float32Array(16).fill(Number.NaN) } } as unknown as RenderItem])[0]!.bounds).toBeUndefined();
    } finally { geometry.dispose(); }
  });

  it("casts three of the nine rays on a steady frame and all of them when one changes (6.0)", () => {
    const geometry = Geometry.litCube(1);
    try {
      const basis = { forward: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0] } as never;
      let rays = 0, boxTests = 0;
      // A wall at x on the flare's ray bundle (x = 1 covers it); the item is read once per ray that reaches it.
      const wall = (x: number) => {
        const [occluder] = flareOccluders([{ geometry, modelMatrix: new Float32Array(at(x, 5)) } as RenderItem]);
        return [{ get item() { rays++; return occluder!.item; }, get bounds() { boxTests++; return occluder!.bounds; } }];
      };
      const taps = createFlareTapState();
      const measure = (x: number) => {
        rays = 0; boxTests = 0;
        const visible = flareDepthVisibility(wall(x), basis, [0, 0, 10], [2, 0, 0], 10, 0.1, 0.2, false, taps);
        return [visible, rays];
      };
      expect(measure(1)).toEqual([0, 9]);
      expect(measure(1)).toEqual([0, 3]);
      expect(measure(1)).toEqual([0, 3]);
      // Far off the bundle: one capsule test per occluder and no ray at all.
      expect(measure(-40)).toEqual([1, 0]);
      expect(boxTests).toBe(1);
      // Back over the light: the first taps cast see the change, so every tap is re-cast this frame.
      expect(measure(1)).toEqual([0, 9]);
    } finally { geometry.dispose(); }
  });
});
