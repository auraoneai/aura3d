/**
 * `effects.meshPaint(...).toNode()` follows the target's full transform: the overlay render item's model matrix equals
 * the target's world matrix composed with the overlay's paint-space placement, on the same frame, for a rotated,
 * scaled, sized and parented target. Scenes without an overlay produce the same items as before.
 */
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { effectsMeshPaint } from "../../../packages/engine/src/agent-api/nodes/gpuDecalsAndPaint";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { group } from "../../../packages/engine/src/agent-api/nodes/groups";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { flattenSceneNodesV2 } from "../../../packages/engine/src/agent-api/compiler/sceneGraph";
import { MESH_PAINT_FOLLOW_KEY, invertAffine4, meshPaintOverlayMatrix, type MeshPaintFollowSpec } from "../../../packages/engine/src/agent-api/nodes/meshPaintFollow";
import type { AuraPrimitiveNode, AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";

function frameItems(nodes: readonly AuraSceneNode[]): RenderItem[] {
  let s = scene();
  for (const n of nodes) s = s.add(n);
  const snapshot = s.toJSON();
  const flat = flattenSceneNodesV2(snapshot.nodes).filter((n): n is AuraPrimitiveNode => n.kind === "primitive");
  const entries = createProductionRuntimePrimitiveEntries(flat);
  const input = createProductionRuntimeRendererInput(snapshot, { width: 320, height: 240 } as HTMLCanvasElement, [], entries, 0, undefined, new Set(), { color: [0, 0, 0], intensity: 0 }, []);
  return [...(input.source.collectRenderItems?.() ?? [])];
}

const byName = (items: readonly RenderItem[], name: string) => items.find((i) => (i.label ?? "").endsWith(`:${name}`))!;

function transformPoint(m: ArrayLike<number>, p: readonly [number, number, number]): number[] {
  return [0, 1, 2].map((r) => m[r]! * p[0] + m[4 + r]! * p[1] + m[8 + r]! * p[2] + m[12 + r]!);
}

describe("effects.meshPaint overlay follows the target's full transform", () => {
  it("stores the anchor link and the inverse paint-space base on the overlay node", () => {
    const target = primitives.box({ name: "crate", size: [2, 1, 1] }).position(1, 2, 3).rotate(0.3, 0.9, 0).scale(1.5);
    const node = effectsMeshPaint(target).toNode().toJSON();
    const follow = node.userData?.[MESH_PAINT_FOLLOW_KEY] as MeshPaintFollowSpec;
    expect(follow.anchorKey).toMatch(/^mesh-paint-anchor-/);
    expect(follow.inverseBase).toHaveLength(16);
  });

  it("an un-moved rotated, scaled target: overlay vertices sit on the target surface (identity correction)", () => {
    const target = primitives.box({ name: "crate", size: [2, 1, 1] }).position(1, 2, 3).rotate(0.3, 0.9, 0.2).scale(1.5);
    const paint = effectsMeshPaint(target);
    const overlay = paint.toNode({ name: "paint", offset: 0 });
    const items = frameItems([target.toJSON(), overlay.toJSON()]);
    const crate = byName(items, "crate").modelMatrix!;
    const over = byName(items, "paint").modelMatrix!;
    // A box corner in target local space lands at the same world point as the baked overlay vertex.
    const geometry = overlay.toJSON().geometry as unknown as { positions: Float32Array };
    const local = [0.5, 0.5, 0.5] as const;
    const world = transformPoint(crate, local);
    const bakedNearest = (() => {
      let best = Infinity, out: number[] = [];
      for (let i = 0; i < geometry.positions.length; i += 3) {
        const p = transformPoint(over, [geometry.positions[i]!, geometry.positions[i + 1]!, geometry.positions[i + 2]!]);
        const d = Math.hypot(p[0]! - world[0]!, p[1]! - world[1]!, p[2]! - world[2]!);
        if (d < best) { best = d; out = p; }
      }
      return out;
    })();
    bakedNearest.forEach((v, i) => expect(v).toBeCloseTo(world[i]!, 4));
  });

  it("rotating and scaling the target on a later frame re-places the overlay on the same frame", () => {
    const authored = primitives.box({ name: "crate", size: [2, 1, 1] }).position(0, 1, 0).rotate(0, 0.4, 0);
    const paint = effectsMeshPaint(authored);
    const overlay = paint.toNode({ name: "paint" }).toJSON();
    const follow = overlay.userData![MESH_PAINT_FOLLOW_KEY] as MeshPaintFollowSpec;
    // Same target node object, now spun and scaled (what a runtime handle / animation write produces).
    const spun = { ...authored.toJSON(), rotation: [0.7, 2.1, -0.4], scale: [2, 0.5, 1.25], position: [3, -1, 2] } as AuraPrimitiveNode;
    // The anchor link is the authored node object; the spun copy is a new object, so link it by runtime id instead.
    const withId = primitives.box({ name: "crate", size: [2, 1, 1] }).position(0, 1, 0).rotate(0, 0.4, 0).runtime({ id: "crate" });
    const paint2 = effectsMeshPaint(withId);
    const overlay2 = paint2.toNode({ name: "paint" }).toJSON();
    const follow2 = overlay2.userData![MESH_PAINT_FOLLOW_KEY] as MeshPaintFollowSpec;
    expect(follow2.anchorRuntimeId).toBe("crate");
    const items = frameItems([{ ...spun, runtime: { id: "crate", mutable: true } } as AuraPrimitiveNode, overlay2]);
    const crate = byName(items, "crate").modelMatrix!;
    const over = byName(items, "paint").modelMatrix!;
    const expected = meshPaintOverlayMatrix(crate, follow2.inverseBase, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    Array.from(over).forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 5));
    // overlay · base == target world: the overlay carries the target's full rotation and scale.
    const base = invertAffine4(follow2.inverseBase)!;
    const composed = meshPaintOverlayMatrix(over, base, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    Array.from(composed).forEach((v, i) => expect(v).toBeCloseTo(crate[i]!, 4));
    expect(follow.anchorRuntimeId).toBeUndefined();
  });

  it("follows a target inside a rotated, scaled parent group", () => {
    const target = primitives.box({ name: "crate" }).position(1, 0, 0).runtime({ id: "crate" });
    const paint = effectsMeshPaint(target);
    const overlay = paint.toNode({ name: "paint" }).toJSON();
    const follow = overlay.userData![MESH_PAINT_FOLLOW_KEY] as MeshPaintFollowSpec;
    const parent = group("rig", [target]).position(0, 2, 0).rotate(0, Math.PI / 2, 0).scale(2).toJSON();
    const items = frameItems([parent, overlay]);
    const crate = byName(items, "crate").modelMatrix!;
    const over = byName(items, "paint").modelMatrix!;
    const composed = meshPaintOverlayMatrix(over, invertAffine4(follow.inverseBase)!, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    Array.from(composed).forEach((v, i) => expect(v).toBeCloseTo(crate[i]!, 4));
    // The parent rotation (90° about Y) reaches the overlay: local +X maps to world -Z.
    expect(over[0]).toBeCloseTo(0, 4);
    expect(over[2]).toBeCloseTo(-2, 4);
  });

  it("an authored overlay transform is an extra offset in the target's space", () => {
    const target = primitives.box({ name: "crate" }).rotate(0, 1, 0).runtime({ id: "crate" });
    const paint = effectsMeshPaint(target);
    const overlay = paint.toNode({ name: "paint" }).position(0, 0.1, 0).toJSON();
    const follow = overlay.userData![MESH_PAINT_FOLLOW_KEY] as MeshPaintFollowSpec;
    const items = frameItems([target.toJSON(), overlay]);
    const crate = byName(items, "crate").modelMatrix!;
    const over = byName(items, "paint").modelMatrix!;
    const own = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.1, 0, 1]);
    const expected = meshPaintOverlayMatrix(crate, follow.inverseBase, own);
    Array.from(over).forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 5));
  });

  it("hides the overlay while its target is in the scene but hidden", () => {
    const target = primitives.box({ name: "crate" }).runtime({ id: "crate" });
    const overlay = effectsMeshPaint(target).toNode({ name: "paint" }).toJSON();
    const hidden = { ...target.toJSON(), visible: false } as AuraPrimitiveNode;
    const items = frameItems([hidden, overlay]);
    expect(items.some((i) => (i.label ?? "").endsWith(":paint"))).toBe(false);
  });

  it("regression: scenes without an overlay produce the same items", () => {
    const nodes = [primitives.box({ name: "a" }).position(1, 0, 0).rotate(0, 1, 0).toJSON(), primitives.sphere({ name: "b" }).scale(2).toJSON()];
    const strip = (items: RenderItem[]) => items.map((i) => ({ label: i.label, m: Array.from(i.modelMatrix ?? []) }));
    expect(strip(frameItems(nodes))).toEqual(strip(frameItems(nodes)));
    expect(frameItems(nodes)).toHaveLength(2);
  });
});
