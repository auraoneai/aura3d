import { describe, expect, it } from "vitest";
import { AnimationClip, QuaternionKeyframeTrack, Skeleton, VectorKeyframeTrack, poseSkeletonFromClip, retargetClip } from "@aura3d/animation";
import type { RenderItem } from "@aura3d/rendering";
import { createAuraApp, game, raycast, scene } from "../../../packages/engine/src/index.js";
import {
  registerActorBoneAttachment, registerActorBoneMatrixSource, resolveActorBoneAttachments
} from "../../../packages/engine/src/agent-api/app/actorAnimationHandle.js";
import { lineNodeHandler } from "../../../packages/engine/src/agent-api/compiler/lines.js";
import { intersectLineNode } from "../../../packages/engine/src/agent-api/SceneQueryGraphPrimitives.js";
import { lineSegmentPairs } from "../../../packages/engine/src/agent-api/LineSegmentPairs.js";
import { computeLineDistances, lines } from "../../../packages/engine/src/agent-api/nodes/lines.js";
import type { SceneCompileContext } from "../../../packages/engine/src/contracts/compiler.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe("r187 rig and line acceptance", () => {
  it("R187-400 remaps a stride without mutating the source palette", () => {
    const source = new Skeleton([
      { name: "hip", parentIndex: -1, translation: [0, 1, 0] },
      { name: "leg", parentIndex: 0, translation: [0, -0.5, 0] }
    ]);
    const target = new Skeleton([
      { name: "pelvis", parentIndex: -1, translation: [0, 2, 0] },
      { name: "thigh", parentIndex: 0, translation: [0, -0.9, 0] }
    ]);
    const half = Math.PI / 8;
    const stride = new AnimationClip({ name: "stride", duration: 1, tracks: [
      VectorKeyframeTrack("hip.translation", [0, 0.5, 1], [0, 1, 1, 0, 1, 2, 0, 1, 3]),
      QuaternionKeyframeTrack("leg.rotation", [0, 0.5, 1], [
        -Math.sin(half), 0, 0, Math.cos(half), Math.sin(half), 0, 0, Math.cos(half), -Math.sin(half), 0, 0, Math.cos(half)
      ])
    ] });
    source.bones[0]!.translation = [0, 1.25, -1];
    const palette = source.matrixPaletteBuffer().slice();
    const clip = retargetClip(target, source, stride, {
      names: { pelvis: "hip", thigh: "leg" }, hip: "hip", fps: 3, useFirstFramePosition: true
    });
    expect(source.matrixPaletteBuffer()).toEqual(palette);
    for (const time of [0, 0.25, 0.5, 0.75, 1]) {
      const reference = source.clone();
      poseSkeletonFromClip(reference, stride, time);
      poseSkeletonFromClip(target, clip, time);
      const expected = reference.bones[1]!.rotation;
      const actual = target.bones[1]!.rotation;
      const sign = actual[3] * expected[3] < 0 ? -1 : 1;
      expect(Math.hypot(...actual.map((value, index) => value - sign * expected[index]!))).toBeLessThan(1e-4);
      expect(target.bones[1]!.translation).toEqual([0, -0.9, 0]);
      expect(target.bones[0]!.translation).toEqual([0, 0, 2 * time]);
    }
    expect(source.matrixPaletteBuffer()).toEqual(palette);
  });

  it("R187-417 picks only the closing edge in indexed and unindexed loops", () => {
    const positions = [[0, 0, 0], [3, 0, 0], [3, 4, 0]] as const;
    expect(lineSegmentPairs("loop", positions.length)).toEqual([[0, 1], [1, 2], [2, 0]]);
    expect(computeLineDistances(positions, "loop")).toEqual([0, 3, 7, 12]);
    const pick = (positions: readonly (readonly [number, number, number])[], indices?: number[]) =>
      intersectLineNode({ line: "loop", positions }, identity, [1.5, 2, 1], [0, 0, -1], 0, 2, 1e-6, indices);
    for (const hits of [pick(positions), pick([positions[2], positions[0], positions[1]], [1, 2, 0])]) {
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({ index: 2, distance: 1, pointOnPrimitive: [1.5, 2, 0] });
    }
  });

  it("R187-419 keeps indexed segment pairs disconnected", () => {
    const positions = [[0, 0, 0], [10, 4, 0], [3, 0, 0], [10, 0, 0]] as const;
    const order = [0, 2, 3, 1];
    expect(lineSegmentPairs("segments", order.length)).toEqual([[0, 1], [2, 3]]);
    expect(computeLineDistances(order.map(index => positions[index]!), "segments")).toEqual([0, 3, 3, 7]);
    const hitAt = (x: number, y: number) =>
      intersectLineNode({ line: "segments", positions }, identity, [x, y, 1], [0, 0, -1], 0, 2, 1e-6, order);
    expect(hitAt(1.5, 0).map(hit => hit.index)).toEqual([0]);
    expect(hitAt(10, 2).map(hit => hit.index)).toEqual([1]);
    expect(hitAt(6.5, 0)).toEqual([]);
    expect(() => lines.segments({ points: positions.slice(0, 3) })).toThrow(/even/);
  });

  it("R187-414 updates rendered edges and picks together after replacing live indices", () => {
    const line = lines.line({ points: [], runtime: game.runtimeNode("wire") });
    const node = line.toJSON() as never;
    const app = createAuraApp(null, { autoStart: false, scene: scene().add(line) });
    const items: RenderItem[] = [];
    const out = { feature() {}, addItems(next: readonly RenderItem[]) { items.push(...next); } } as never;
    const ctx = {
      flags: resolveQrFlags({ options: "A3D_PARITY_LINES" }), canvas: { width: 16, height: 16 }, degrade() {}
    } as unknown as SceneCompileContext;
    const positions = [[0, 0, -5], [2, 0, -5], [0, 2, -5]] as const;
    const handle = app.nodes.require("wire");
    try {
      lineNodeHandler.compile(node, ctx, out);
      for (const order of [[0, 2, 1], [0, 1, 2]]) {
        handle.setGeometry!({ positions, indices: new Uint16Array(order) });
        items.length = 0;
        lineNodeHandler.update!(node, handle, ctx, out, 0);
        const buffer = items[0]!.geometry.vertexBuffer;
        expect([0, 1, 2, 3].map(index => buffer.getAttribute(index, "position"))).toEqual(
          [order[0], order[1], order[1], order[2]].map(index => positions[index!])
        );
        const cast = (x: number, y: number) => raycast({ origin: [x, y, 0], direction: [0, 0, -1] }, {
          handles: [handle], mode: "mesh", lineThreshold: 0.01
        }).map(hit => hit.index);
        expect(cast(0, 1)).toEqual(order[1] === 2 ? [0] : []);
        expect(cast(1, 0)).toEqual(order[1] === 1 ? [0] : []);
        expect(cast(1, 1)).toEqual([1]);
      }
    } finally {
      lineNodeHandler.dispose!(node);
      app.dispose();
    }
  });

  it.each([1, 2])("R187-415 picks stroke width at DPR %s", (dpr) => {
    const camera = { position: [0, 0, 0], target: [0, 0, -1], orthographicSize: 2, aspect: 1 } as const;
    const cssSize = 200;
    const canvas = { width: cssSize * dpr, height: cssSize * dpr, clientWidth: cssSize };
    const ctx = { flags: resolveQrFlags({ options: "A3D_PARITY_LINES" }), canvas } as unknown as SceneCompileContext;
    const cast = (width: number, worldUnits: boolean, ndc: readonly [number, number]) =>
      raycast({ camera, ndc }, {
        nodes: [lines.fat({ points: [[-0.5, 0, -5], [0.5, 0, -5]], width, worldUnits }).toJSON()],
        mode: "mesh", lineViewport: [canvas.clientWidth, canvas.clientWidth], ...(worldUnits ? { lineThreshold: 0.01 } : {})
      });
    const stroke = lines.fat({ points: [[-0.5, 0, -5], [0.5, 0, -5]], width: 2 }).toJSON() as never;
    const items: RenderItem[] = [];
    const out = { feature() {}, addItems(next: readonly RenderItem[]) { items.push(...next); } } as never;
    lineNodeHandler.compile(stroke, ctx, out);
    try {
      lineNodeHandler.update!(stroke, undefined as never, ctx, out, 0);
      const material = items[0]?.material;
      expect(material?.getParameter("u_linePixelRatio")).toBe(dpr);
      expect(material?.getParameter("u_lineResolution")).toEqual([canvas.width, canvas.height]);
    } finally {
      lineNodeHandler.dispose!(stroke);
    }
    expect(cast(0.2, true, [0, 0.25])).toEqual([]);
    expect(cast(2, true, [0, 0.25])).toHaveLength(1);
    expect(cast(0.2, false, [0, 0.0025])).toEqual([]);
    expect(cast(2, false, [0, 0.0025])).toHaveLength(1);
    expect(cast(2, false, [0.75, 0])).toEqual([]);
  });

  it("R187-426 recalculates the rendered dash distances after transform and geometry edits", () => {
    const node = lines.line({ points: [[0, 0, 0], [3, 0, 0], [3, 4, 0]], dashed: true, gapSize: 1 }).toJSON() as never;
    const ctx = {
      flags: resolveQrFlags({ options: "A3D_PARITY_LINES" }), canvas: { width: 16, height: 16 }
    } as unknown as SceneCompileContext;
    const items: RenderItem[] = [];
    const out = { feature() {}, addItems(next: readonly RenderItem[]) { items.push(...next); } } as never;
    const distances = (handle?: object) => {
      items.length = 0;
      lineNodeHandler.update!(node, handle as never, ctx, out, 0);
      const buffer = items[0]!.geometry.vertexBuffer;
      return [0, 2, 4, 6].map(index => buffer.getAttribute(index, "lineDistance")[0]);
    };
    lineNodeHandler.compile(node, ctx, out);
    try {
      expect(distances()).toEqual([0, 3, 3, 7]);
      expect(distances({ scale: 2 })).toEqual([0, 6, 6, 14]);
      const geometry = { kind: "aura-custom-geometry", topology: "lines", positions: [0, 0, 0, 5, 0, 0, 5, 12, 0] };
      expect(distances({ scale: 2, __parityL2Geometry: geometry })).toEqual([0, 10, 10, 34]);
    } finally {
      lineNodeHandler.dispose!(node);
    }
  });

  it("R187-428 places a child attachment at the current animated world pose", () => {
    const owner = {};
    const skeleton = new Skeleton([
      { name: "upper", parentIndex: -1, translation: [0, 1, 0] },
      { name: "lower", parentIndex: 0, translation: [2, 0, 0] }
    ]);
    const clip = new AnimationClip({ name: "raise", duration: 1, tracks: [
      QuaternionKeyframeTrack("upper.rotation", [0, 1], [0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2])
    ] });
    const offset = identity.slice();
    offset[12] = 1;
    const detachSource = registerActorBoneMatrixSource("actor", name => {
      const index = skeleton.getBoneIndex(name);
      return index < 0 ? null : skeleton.worldMatrices()[index]!;
    }, owner);
    const detach = registerActorBoneAttachment("actor", { targetId: "socket", bone: "lower", offset, scale: 1 }, owner);
    let position: number[] = [];
    const handles = new Map([["socket", {
      setPosition: (...xyz: number[]) => { position = xyz; }, setRotation() {}, setScale() {}
    }]]);
    try {
      for (const [time, expected] of [[0, [3, 1, 0]], [1, [0, 4, 0]]] as const) {
        poseSkeletonFromClip(skeleton, clip, time);
        expect(resolveActorBoneAttachments("actor", identity, handles, owner)).toBe(1);
        expect(position).toHaveLength(3);
        expected.forEach((value, axis) => expect(Math.abs(position[axis]! - value)).toBeLessThanOrEqual(1e-5));
      }
    } finally {
      detach();
      detachSource();
    }
  });
});
