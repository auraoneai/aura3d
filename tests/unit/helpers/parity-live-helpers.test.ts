import { describe, expect, it } from "vitest";
import { Matrix4 } from "@aura3d/math/three";
import { PositionalEmitter } from "@aura3d/audio";
import { AnimationClip, AnimationMixer, VectorKeyframeTrack } from "@aura3d/animation";
import { clipping, group, helpers, lights, lines, primitives, raycastFirst, scene } from "../../../packages/engine/src/agent-api/index.js";
import type { AuraApp, AuraLineNode, AuraRuntimeNodeHandle, AuraVec3 } from "../../../packages/engine/src/agent-api/nodes/types.js";
import { lineNodeHandler } from "../../../packages/engine/src/agent-api/compiler/lines.js";
import { createProductionPrimitiveMaterial } from "../../../packages/engine/src/agent-api/compiler/primitives.js";
import { descriptorToAuraLightData, physicalLightDescriptor } from "../../../packages/engine/src/agent-api/compiler/lights.js";
import { publishActorPose, publishFrameCollected, type ActorPoseNode, type ActorPoseSource, type LiveRenderItem } from "../../../packages/engine/src/agent-api/compiler/liveLines.js";
import { createAuraRuntimeNodeRegistry, runtimeNodeQueryState, setRuntimeQueryRenderItems } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";
import type { SceneCompileContext } from "../../../packages/engine/src/contracts/compiler.js";
import { Geometry, MockRenderDevice, ScreenSpaceLineMaterial, VertexBuffer, VertexFormat } from "../../../packages/rendering/src";
import { FakeContext } from "../audio/fake-context";

// three.js r187 parity, helpers: a helper bound to a scene object follows it, rewrites one retained
// line buffer in place and releases that buffer when removed.

type Item = { readonly geometry: Geometry; readonly renderOrder?: number; readonly material: { readonly renderState: { readonly depthTest: boolean; readonly blend: boolean } } };

function harness(nodes: ReturnType<typeof scene>) {
  const registry = createAuraRuntimeNodeRegistry(nodes.toJSON());
  const app = { nodes: registry } as unknown as Pick<AuraApp, "nodes" | "camera" | "canvas">;
  const ctx = {
    renderer: null, assets: null, quality: { tier: "high" }, strict: false,
    flags: resolveQrFlags({ options: "A3D_PARITY_LINES" }),
    degrade: () => undefined,
    canvas: { width: 800, height: 600, clientWidth: 800 }
  } as unknown as SceneCompileContext;
  const device = new MockRenderDevice();
  /** One frame as the app runs it: line handlers first, then the frame-collected signal, then upload. */
  const frame = (helperHandles: readonly (AuraRuntimeNodeHandle | undefined)[], submitted = new Map<AuraRuntimeNodeHandle, LiveRenderItem[]>()) => {
    const items: Item[] = [];
    const out = { addItems: (next: readonly unknown[]) => { items.push(...(next as Item[])); }, addLights: () => undefined, set: () => undefined, feature: () => undefined };
    for (const handle of helperHandles) {
      if (!handle) continue;
      const node = nodeOf(handle);
      if (!compiled.has(node)) { lineNodeHandler.compile(node as never, ctx, out as never); compiled.add(node); }
      lineNodeHandler.update?.(node as never, handle, ctx, out as never, 0);
    }
    publishFrameCollected(registry, (handle) => submitted.get(handle as AuraRuntimeNodeHandle));
    for (const item of items) item.geometry.vertexBuffer.upload(device);
    return items;
  };
  const compiled = new Set<object>();
  // Resolved while the helper is visible and remembered: a hidden node has no query state.
  const known = new Map<string, AuraLineNode>();
  const nodeOf = (handle: AuraRuntimeNodeHandle): AuraLineNode => {
    let node = known.get(handle.id);
    if (!node) known.set(handle.id, node = runtimeNodeQueryState(handle)!.node as unknown as AuraLineNode);
    return node;
  };
  const release = (node: AuraLineNode) => lineNodeHandler.dispose?.(node as never);
  return { registry, app, device, frame, nodeOf, release };
}

const bounds = (positions: readonly AuraVec3[]) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) for (let i = 0; i < 3; i += 1) { min[i] = Math.min(min[i]!, p[i]!); max[i] = Math.max(max[i]!, p[i]!); }
  return { min, max };
};

describe("live helpers: in-place updates and resource lifetime", () => {
  it("R187-793 encloses skinned vertices under scaling and drops a removed instance", () => {
    const h = harness(scene().add(primitives.box().runtime({ id: "target" })));
    const target = h.registry.require("target");
    const exact = helpers.boxOf(h.app, target, { bounds: "exact" });
    const conservative = helpers.boxOf(h.app, target, { bounds: "conservative" });
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    for (const [i, p] of [[0, 0, 0], [2, 0, 0], [0, 1, 0]].entries()) {
      vertices.setAttribute(i, "position", p);
      vertices.setAttribute(i, "joints", [0, 0, 0, 0]);
      vertices.setAttribute(i, "weights", [1, 0, 0, 0]);
    }
    const geometry = new Geometry(vertices);
    const nodes = [h.nodeOf(exact.handle!), h.nodeOf(conservative.handle!)];
    const item = {
      geometry, modelMatrix: new Matrix4().makeScale(2, 3, 1).elements,
      skinning: { jointCount: 1, matrices: Float32Array.from(new Matrix4().makeRotationZ(Math.PI / 4).elements) },
      instanceTransforms: [...new Matrix4().elements, ...new Matrix4().makeTranslation(10, 0, 0).elements]
    };
    try {
      const draw = (instanceCount: number) => h.frame([exact.handle, conservative.handle], new Map([[target, [{ ...item, instanceCount }]]]));
      draw(2);
      expect(bounds(exact.positions).max[0]).toBeCloseTo(20 + 2 * Math.SQRT2, 5);
      draw(1);
      expect(bounds(exact.positions).max[0]).toBeCloseTo(2 * Math.SQRT2, 5);
      expect(bounds(exact.positions).max[1]).toBeCloseTo(3 * Math.SQRT2, 5);
      expect(bounds(conservative.positions).max[0]).toBeCloseTo(2 * Math.SQRT2, 5);
      expect(h.device.getDiagnostics().buffers).toBe(2);
      exact.dispose(); conservative.dispose();
      nodes.forEach(h.release);
      expect(h.device.getDiagnostics().buffers).toBe(0);
    } finally { exact.dispose(); conservative.dispose(); geometry.dispose(); }
  });
  it("R187-782 uses frame morphs and the animated skin under mirrored and nonuniform transforms", () => {
    const h = harness(scene().add(primitives.box().runtime({ id: "target" })));
    const target = h.registry.require("target");
    const helper = helpers.vertexNormalsOf(h.app, "target", { length: 1 });
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    const points = [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as const;
    for (const [i, point] of points.entries()) {
      vertices.setAttribute(i, "position", point);
      vertices.setAttribute(i, "normal", [1, 0, 1]);
      vertices.setAttribute(i, "joints", [0, 0, 0, 0]);
      vertices.setAttribute(i, "weights", [1, 0, 0, 0]);
    }
    const geometry = new Geometry(vertices);
    try {
      for (const [sx, t] of [[2, 0.25], [-2, 0.75]] as const) {
        setRuntimeQueryRenderItems(target, [{
          geometry, modelMatrix: new Matrix4().makeScale(sx, 1, 0.5).elements,
          skinning: { jointCount: 1, matrices: Float32Array.from([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, t, 0, 0, 1]) },
          morphTargets: [{ positions: points.map(() => [0, 0, 1]), normals: points.map(() => [0, 1, 0]) }],
          morphWeights: [t]
        }]);
        h.frame([helper.handle]);
        expect(helper.segmentCount).toBe(3);
        const expected = [-t / sx, 1, 2], norm = Math.hypot(...expected);
        for (const [i, [x, y]] of points.entries()) {
          const a = helper.positions[2 * i]!, b = helper.positions[2 * i + 1]!;
          expect(a).toEqual([(t - y) * sx, x, 0.5 * t]);
          expect(Math.hypot(...expected.map((n, axis) => b[axis]! - a[axis]! - n / norm))).toBeLessThan(1e-5);
        }
      }
      expect(() => helpers.vertexNormals({
        positions: [[0, 0, 0]], normals: [[1, 0, 0]], transform: new Matrix4().makeScale(0, 1, 1).elements
      })).toThrow(/invertible/);
      target.setVisible(false);
      h.frame([helper.handle]);
      expect(helper.segmentCount).toBe(0);
    } finally { helper.dispose(); geometry.dispose(); }
  });

  it("R187-774 samples 100 segments and four pixel-sized keys without moving the target", () => {
    const h = harness(scene().add(group("parent", [
      primitives.box({ position: [0, 0.1, 0] }).runtime({ id: "box" })
    ]).runtime({ id: "parent" })));
    const box = h.registry.require("box"), parent = h.registry.require("parent");
    const clip = new AnimationClip({ name: "move", tracks: [VectorKeyframeTrack("box.position", [0, 1, 2, 3], [
      [-0.25, 0, 0], [0, 0, 0], [0.125, 0, 0], [0.25, 0, 0]
    ])] });
    const app = { ...h.app, canvas: { width: 200, height: 100 }, camera: { evidence: () => ({
      viewProjection: new Matrix4().toArray()
    }) } } as unknown as typeof h.app;
    const mixer = new AnimationMixer({ setAnimationValue: (_target, value) => {
      const [x, y, z] = value as AuraVec3;
      box.setPosition(x, y, z);
    } });
    const action = mixer.play(clip);
    const helper = helpers.animationPathOf(app, "box", clip);
    try {
      for (const x of [0.25, -0.125]) {
        parent.setTransform({ position: [x, 0, 0], scale: [2, 1, 1] });
        mixer.update(0.5);
        const time = action.time, position = box.position;
        helper.update();
        expect(helper.segmentCount).toBe(108);
        const keyPositions = [-0.25, 0, 0.125, 0.25];
        for (let i = 0; i < 200; i++) {
          const t = Math.ceil(i / 2) * 3 / 100;
          const interval = Math.min(Math.floor(t), 2);
          const value = keyPositions[interval]! + (keyPositions[interval + 1]! - keyPositions[interval]!) * (t - interval);
          const p = helper.positions[i]!;
          expect(Math.hypot((p[0] - (x + 2 * value)) * 100, p[1] * 50)).toBeLessThan(1);
        }
        for (const [i, key] of [-0.5, 0, 0.25, 0.5].entries()) {
          const p = helper.positions.slice(200 + i * 4, 204 + i * 4);
          expect((p[1]![0] - p[0]![0]) * 100).toBeCloseTo(6);
          expect((p[3]![1] - p[2]![1]) * 50).toBeCloseTo(6);
          expect((p[0]![0] + p[1]![0]) / 2).toBeCloseTo(x + key);
        }
        expect(box.position).toEqual(position);
        expect(action.time).toBe(time);
      }
    } finally { helper.dispose(); }
  });

  it("R187-794 draws a double-sided blend face without writing depth and tracks clipping edits", () => {
    const surface = helpers.planeSurface({ normal: [0, 2, 0], constant: -6 }).toJSON();
    const face = surface.children[1];
    if (face?.kind !== "primitive") throw new Error("Missing plane face");
    expect(Array.from<number | AuraVec3>(face.geometry!.positions).flat().filter((_, i) => i % 3 === 1)).toEqual([3, 3, 3, 3]);
    const material = createProductionPrimitiveMaterial(face);
    try {
      expect(material.renderState).toMatchObject({ blend: true, cullMode: "none", depthTest: true, depthWrite: false });
      expect(material.getParameter("u_baseColor")).toEqual([1, 1, 0, 0.2]);
    } finally { material.dispose(); }
    const h = harness(scene());
    const clip = clipping.global({ planes: [[0, 2, 0, -6]] });
    const binding = helpers.planeOf(h.app, clip, { id: "clip" });
    expect(h.registry.has(binding.id)).toBe(true);
    clip.update({ planes: [[0, 1, 0, -4]] });
    const node = runtimeNodeQueryState(h.registry.require(binding.id))?.node;
    if (node?.kind !== "group" || node.children[1]?.kind !== "primitive") throw new Error("Missing bound plane face");
    expect(Array.from<number | AuraVec3>(node.children[1].geometry!.positions).flat().filter((_, i) => i % 3 === 1)).toEqual([4, 4, 4, 4]);
    clip.setEnabled(false);
    expect(h.registry.has(binding.id)).toBe(false);
    clip.setEnabled(true);
    expect(h.registry.has(binding.id)).toBe(true);
    binding.dispose();
    clip.update({ planes: [[0, 1, 0, 0]] });
    expect(h.registry.has(binding.id)).toBe(false);
  });

  it("R187-778 rotates both fan boundaries with the emitter and its cone gain", () => {
    const h = harness(scene());
    const emitter = new PositionalEmitter({
      context: new FakeContext(), position: { x: 1, y: 2, z: 3 },
      cone: { innerAngle: 60, outerAngle: 120, outerGain: 0.2 }
    });
    const helper = helpers.audioOf(h.app, emitter, { range: 2 });
    const node = h.nodeOf(helper.handle!);
    try {
      for (const [axis, inside, outside] of [
        [[1, 0, 0], { x: 3, y: 2, z: 3 }, { x: 1, y: 2, z: 5 }],
        [[0, 0, 1], { x: 1, y: 2, z: 5 }, { x: 3, y: 2, z: 3 }]
      ] as const) {
        emitter.setOrientation({ x: axis[0], y: axis[1], z: axis[2] });
        h.frame([helper.handle]);
        const attribute = h.frame([helper.handle])[0]!.geometry.getAttribute("position")!;
        const boundaries: number[] = [];
        for (let i = 0; i < attribute.count; i += 2) {
          if (attribute.getX(i) !== 1 || attribute.getY(i) !== 2 || attribute.getZ(i) !== 3) continue;
          const delta = [attribute.getX(i + 1) - 1, attribute.getY(i + 1) - 2, attribute.getZ(i + 1) - 3];
          const cosine = (axis[0] * delta[0]! + axis[1] * delta[1]! + axis[2] * delta[2]!) / Math.hypot(...delta);
          boundaries.push(Math.acos(cosine) * 180 / Math.PI);
        }
        expect(boundaries).toHaveLength(4);
        boundaries.sort((a, b) => a - b).forEach((angle, i) => expect(Math.abs(angle - (i < 2 ? 30 : 60))).toBeLessThan(0.5));
        expect(emitter.update(inside).coneGain).toBe(1);
        expect(emitter.update(outside).coneGain).toBe(0.2);
      }
    } finally {
      helper.dispose();
      h.release(node);
      emitter.dispose();
    }
  });

  it("R187-785 reaims and resizes the same arrow, recoloring both children", () => {
    const h = harness(scene());
    const origin: AuraVec3 = [1, 2, 3];
    const arrow = helpers.arrowLive(h.app, { id: "arrow", dir: [0, 1, 0], origin });
    const shaft = h.registry.require("arrow/shaft"), head = h.registry.require("arrow/head");
    const shaftNode = h.nodeOf(shaft);
    const frame = h.frame([shaft]);
    try {
      for (const [dir, length] of [[[0, -1, 0], 2], [[1, 2, -3], 3], [[0, 1, 0], 4]] as const) {
        arrow.setDirection(dir);
        arrow.setLength(length, 0.5, 0.25);
        const [x, y, z, w] = head.getWorldQuaternion();
        const up = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
        const tip = head.getWorldPosition().map((value, i) => value + 0.25 * up[i]!);
        const distance = Math.hypot(...dir);
        tip.forEach((value, i) => expect(Math.abs(value - origin[i]! - length * dir[i]! / distance)).toBeLessThan(1e-5));
      }
      arrow.setColor("#ff0000");
      expect(runtimeNodeQueryState(head)?.node.material?.color).toBe("#ff0000");
      const updated = h.frame([shaft]);
      expect(updated[0]?.geometry).toBe(frame[0]?.geometry);
      const color = updated[0]!.geometry.getAttribute("color")!;
      expect([0, 1].map((i) => [color.getX(i), color.getY(i), color.getZ(i), color.getW(i)])).toEqual([[1, 0, 0, 1], [1, 0, 0, 1]]);
      expect(h.registry.require("arrow/head")).toBe(head);
    } finally {
      arrow.dispose();
      h.release(shaftNode);
    }
    expect(h.registry.ids()).toEqual([]);
  });

  it("R187-725 boxes current instance matrices under a mirrored parent, ignoring empty children", () => {
    const h = harness(scene().add(group("root", [
      primitives.box().runtime({ id: "mesh" }),
      group("empty", [], { position: [100, 100, 100] })
    ]).runtime({ id: "root" })));
    const helper = helpers.boxOf(h.app, "root");
    const mesh = h.registry.require("mesh");
    const modelMatrix = new Matrix4().makeScale(-2, 3, 1).setPosition(10, 0, 0).elements;
    const geometry = { bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] } };
    const placements = new Float32Array([
      ...new Matrix4().makeTranslation(1, 0, 0).elements,
      ...new Matrix4().makeTranslation(3, 1, 0).elements
    ]);
    const submitted = new Map([[mesh, [{ geometry, modelMatrix, instanceTransforms: placements }]]]);
    h.frame([helper.handle], submitted);
    expect(bounds(helper.positions)).toEqual({ min: [3, -1.5, -0.5], max: [9, 4.5, 0.5] });
    placements[28] = 6;
    h.frame([helper.handle], submitted);
    expect(bounds(helper.positions)).toEqual({ min: [-3, -1.5, -0.5], max: [9, 4.5, 0.5] });
    helper.dispose();
  });

  it("boxOf follows its target, keeps one GPU buffer and releases it on dispose", () => {
    const h = harness(scene().add(primitives.box({ name: "crate", size: [2, 1, 4], position: [0, 0, 0] }).runtime({ id: "crate" })));
    const outline = helpers.boxOf(h.app, "crate");
    expect(outline.segmentCount).toBe(12);
    expect(bounds(outline.positions)).toEqual({ min: [-1, -0.5, -2], max: [1, 0.5, 2] });

    const node = h.nodeOf(outline.handle!);
    const first = h.frame([outline.handle]);
    expect(first).toHaveLength(1);
    expect(first[0]!.geometry.topology).toBe("lines");
    expect(h.device.getDiagnostics().buffers).toBe(1);
    const geometry = first[0]!.geometry;
    const vertexBuffer = geometry.vertexBuffer;

    for (let step = 1; step <= 20; step += 1) {
      h.registry.require("crate").setPosition(step, 0, 0);
      const items = h.frame([outline.handle]);
      expect(items[0]!.geometry).toBe(geometry);
      expect(items[0]!.geometry.vertexBuffer).toBe(vertexBuffer);
    }
    expect(bounds(outline.positions)).toEqual({ min: [19, -0.5, -2], max: [21, 0.5, 2] });
    // The 24 vertices were rewritten in the buffer the first frame uploaded.
    expect(vertexBuffer.getAttribute(0, "position")[0]).toBe(19);
    expect(h.device.getDiagnostics().buffers).toBe(1);

    outline.dispose();
    outline.dispose();
    h.release(node);
    expect(outline.disposed).toBe(true);
    expect(h.registry.has(outline.id)).toBe(false);
    expect(geometry.disposed).toBe(true);
    expect(h.device.getDiagnostics().buffers).toBe(0);
    expect(() => outline.update()).toThrow(/disposed/);
    // A removed helper no longer listens to frames.
    h.registry.require("crate").setPosition(50, 0, 0);
    h.frame([]);
    expect(outline.positions).toEqual([]);
  });

  it("boxOf measures what the target drew this frame and unions descendants", () => {
    const h = harness(scene().add(primitives.sphere({ name: "ball" }).runtime({ id: "ball" })));
    const outline = helpers.boxOf(h.app, h.registry.require("ball"), { color: "#ff0000" });
    const drawn = new Map<AuraRuntimeNodeHandle, LiveRenderItem[]>([[h.registry.require("ball"), [
      { geometry: { bounds: { min: [-1, -1, -1], max: [1, 1, 1] } }, modelMatrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1] },
      { geometry: { bounds: { min: [0, 0, 0], max: [1, 5, 1] } } }
    ]]]);
    h.frame([outline.handle], drawn);
    expect(bounds(outline.positions)).toEqual({ min: [0, -1, -1], max: [12, 5, 1] });
    outline.dispose();
  });

  it("boxOf on a group encloses children that have no runtime id, under the group's transform", () => {
    const h = harness(scene().add(group("rig", [
      primitives.box({ name: "a", size: [1, 2, 1], position: [3, 0, 0] }),
      group("inner", [primitives.sphere({ name: "b", size: 2, position: [0, 5, 0] })], { position: [0, 0, -4] })
    ], { position: [10, 0, 0], rotation: [0, Math.PI / 2, 0] }).runtime({ id: "rig" })));
    const outline = helpers.boxOf(h.app, "rig");
    // A quarter turn about Y takes local +X to world -Z and local -Z to world -X.
    // Box: centre (10, 0, -3), 1 x 2 x 1. Sphere (diameter 2): centre (6, 5, 0).
    const box = bounds(outline.positions);
    const expected = { min: [5, -1, -3.5], max: [10.5, 6, 1] };
    box.min.forEach((value, axis) => expect(value).toBeCloseTo(expected.min[axis]!, 6));
    box.max.forEach((value, axis) => expect(value).toBeCloseTo(expected.max[axis]!, 6));
    // Moving and turning the group moves the box with it.
    h.registry.require("rig").setPosition(0, 0, 0).setRotation(0, 0, 0);
    h.frame([outline.handle]);
    const moved = bounds(outline.positions);
    const local = { min: [-1, -1, -5], max: [3.5, 6, 0.5] };
    moved.min.forEach((value, axis) => expect(value).toBeCloseTo(local.min[axis]!, 6));
    moved.max.forEach((value, axis) => expect(value).toBeCloseTo(local.max[axis]!, 6));
    // A rotated box child is measured by its rotated corners, not as an axis-aligned box.
    const tilted = harness(scene().add(group("g", [primitives.box({ size: [2, 2, 2], rotation: [0, 0, Math.PI / 4] })]).runtime({ id: "g" })));
    const diamond = bounds(helpers.boxOf(tilted.app, "g").positions);
    expect(diamond.max[0]).toBeCloseTo(Math.SQRT2, 6);
    expect(diamond.max[1]).toBeCloseTo(Math.SQRT2, 6);
    expect(diamond.max[2]).toBeCloseTo(1, 6);
    outline.dispose();
  });

  it("skeletonOf draws one line per bone from the pose the model is rendered with", () => {
    // The group stands for the model node: the helper clears its bones when its target is hidden or gone.
    const h = harness(scene().add(group("robot", []).runtime({ id: "robot" })));
    const joint = (name: string, index: number, parent: ActorPoseNode | null, at: AuraVec3): ActorPoseNode & { transform: { worldMatrix: number[] } } =>
      ({ name, parent, userData: { gltfNodeIndex: index }, transform: { worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, at[0], at[1], at[2], 1] } });
    const mesh = joint("mesh", 0, null, [9, 9, 9]);
    const hips = joint("hips", 1, null, [0, 1, 0]);
    const spine = joint("spine", 2, hips, [0, 2, 0]);
    const head = joint("head", 3, spine, [0, 3, 0]);
    const arm = joint("arm", 4, spine, [1, 2, 0]);
    let refreshed = 0;
    const actor: ActorPoseSource = {
      id: "robot",
      pipeline: {
        asset: { skins: [{ joints: [1, 2, 3, 4] }] },
        resources: { scene: { traverse: (visit) => { for (const node of [mesh, hips, spine, head, arm]) visit(node); }, updateWorldTransforms: () => { refreshed += 1; } } }
      }
    };
    const bones = helpers.skeletonOf(h.app, "robot");
    expect(bones.segmentCount).toBe(0);
    const node = h.nodeOf(bones.handle!);
    h.frame([bones.handle]);
    expect(h.device.getDiagnostics().buffers).toBe(0);

    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    publishActorPose(h.registry, actor, identity);
    // 4 joints, one root: 3 bones. The non-joint mesh node is not drawn.
    expect(bones.segmentCount).toBe(3);
    expect(bones.positions).toEqual([[0, 2, 0], [0, 1, 0], [0, 3, 0], [0, 2, 0], [1, 2, 0], [0, 2, 0]]);
    expect(refreshed).toBeGreaterThan(0);

    const items = h.frame([bones.handle]);
    const geometry = items[0]!.geometry;
    // three's SkeletonHelper draws over the mesh: no depth test, drawn after opaque geometry.
    expect(items[0]!.material.renderState.depthTest).toBe(false);
    expect(items[0]!.material.renderState.blend).toBe(true);
    // Joint end blue, parent end green (linear RGBA in the vertex buffer).
    expect(geometry.vertexBuffer.getAttribute(0, "color")).toEqual([0, 0, 1, 1]);
    expect(geometry.vertexBuffer.getAttribute(1, "color")).toEqual([0, 1, 0, 1]);

    // Animate a bone and move the model: both reach the helper through the published pose.
    const originalEndpoints = bones.positions;
    head.transform.worldMatrix[12] = 0.5;
    const moved = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 10, 0, 0, 1];
    for (let i = 0; i < 10; i += 1) {
      publishActorPose(h.registry, actor, moved);
      expect(h.frame([bones.handle])[0]!.geometry).toBe(geometry);
    }
    expect(bones.positions.slice(0, 4)).toEqual([[10, 4, 0], [10, 2, 0], [11, 6, 0], [10, 4, 0]]);
    expect(originalEndpoints[2]).toEqual([0, 3, 0]);
    expect(h.device.getDiagnostics().buffers).toBe(1);

    // Another model's pose does not reach this helper.
    publishActorPose(h.registry, { ...actor, id: "other" }, identity);
    expect(bones.positions[0]).toEqual([10, 4, 0]);

    // A hidden model publishes no pose: the bones are cleared on the next frame, and return with it.
    h.registry.require("robot").setVisible(false);
    // The line was submitted before the frame signal cleared it: it draws an empty range this frame
    // and is not submitted at all from the next one.
    expect(h.frame([bones.handle])[0]!.geometry.drawRange).toEqual({ start: 0, count: 0 });
    expect(bones.segmentCount).toBe(0);
    expect(h.frame([bones.handle])).toHaveLength(0);
    h.registry.require("robot").setVisible(true);
    publishActorPose(h.registry, actor, identity);
    expect(h.frame([bones.handle])[0]!.geometry).toBe(geometry);
    expect(bones.segmentCount).toBe(3);

    bones.dispose();
    h.release(node);
    expect(h.device.getDiagnostics().buffers).toBe(0);
    publishActorPose(h.registry, actor, identity);
    expect(bones.positions).toEqual([]);
  });

  it.each([0.9, 0.98, 1])("aligns a rectangular light helper with its rendered width and height axes at y = %s", (y) => {
    const panel = lights.rect({
      position: [0, 0, 0], target: [0, y, Math.sqrt(1 - y * y)], width: 4, height: 1
    }).runtime({ id: "panel" });
    const descriptor = physicalLightDescriptor(panel.toJSON(), "panel")!;
    const packed = descriptorToAuraLightData(descriptor);
    const h = harness(scene().add(panel));
    const helper = helpers.lightOf(h.app, "panel");
    try {
      const projectedLength = (edge: number, axis: AuraVec3) => Math.abs(
        axis.reduce((sum, value, i) => sum + value * (helper.positions[edge + 1]![i]! - helper.positions[edge]![i]!), 0)
      );
      expect(projectedLength(0, packed.right!)).toBeCloseTo(4, 6);
      expect(projectedLength(2, packed.up!)).toBeCloseTo(1, 6);
    } finally {
      helper.dispose();
    }
  });

  it("lightOf draws the glyph of the light's kind and follows the light", () => {
    const h = harness(scene()
      .add(lights.spot({ position: [0, 4, 0], target: [0, 0, 0], angle: Math.PI / 4, distance: 4 }).runtime({ id: "spot" }))
      .add(lights.point({ position: [3, 1, 0] }).runtime({ id: "point" }))
      .add(lights.hemisphere({ position: [0, 2, 0], skyColor: "#0000ff", groundColor: "#00ff00" }).runtime({ id: "hemi" }))
      .add(lights.directional({ position: [0, 5, 0], target: [0, 0, 0] }).runtime({ id: "sun" }))
      .add(lights.rect({ position: [0, 2, 2], target: [0, 2, 0], width: 2, height: 1 }).runtime({ id: "panel" })));

    const spot = helpers.lightOf(h.app, "spot");
    // 32 ring segments + 4 edges + axis; the cone opens to radius tan(45°)·4 = 4 on the ground.
    expect(spot.segmentCount).toBe(37);
    const cone = bounds(spot.positions);
    expect(cone.min[1]).toBeCloseTo(0, 6);
    expect(cone.max[1]).toBeCloseTo(4, 6);
    expect(cone.max[0]).toBeCloseTo(4, 5);
    expect(cone.min[2]).toBeCloseTo(-4, 5);

    // A moved spot light re-aims at its authored target, as the renderer does: the cone's apex is at the
    // new position and its axis (the last segment) ends 4 units along the line to the target.
    h.registry.require("spot").setPosition(3, 4, 0);
    h.frame([spot.handle]);
    expect(spot.positions[72]).toEqual([3, 4, 0]);
    expect(spot.positions[73]![0]).toBeCloseTo(3 - 4 * 0.6, 6);
    expect(spot.positions[73]![1]).toBeCloseTo(4 - 4 * 0.8, 6);

    const point = helpers.lightOf(h.app, "point", { size: 0.25 });
    expect(point.segmentCount).toBe(72);
    expect(bounds(point.positions)).toEqual({ min: [2.75, 0.75, -0.25], max: [3.25, 1.25, 0.25] });

    const hemi = helpers.lightOf(h.app, "hemi", { size: 0.5 });
    expect(hemi.segmentCount).toBe(12);
    expect(bounds(hemi.positions)).toEqual({ min: [-0.5, 1.5, -0.5], max: [0.5, 2.5, 0.5] });

    // The sky half points along the light's authored position, the renderer's sky direction. Authored on +X:
    // the sky-coloured apex is at +X of the light and the ground-coloured apex at -X.
    const side = harness(scene().add(lights.hemisphere({ position: [3, 0, 0], skyColor: "#0000ff" }).runtime({ id: "side" })));
    const tilted = helpers.lightOf(side.app, "side", { size: 1 });
    expect(tilted.positions[0]).toEqual([4, 0, 0]);
    expect(tilted.positions[2]).toEqual([2, 0, 0]);
    const node = side.nodeOf(tilted.handle!);
    const [item] = side.frame([tilted.handle]);
    expect(item!.geometry.vertexBuffer.getAttribute(0, "color")).toEqual([0, 0, 1, 1]);
    // No groundColor authored: the renderer's default ground (#352f28), not the sky colour.
    const groundColor = item!.geometry.vertexBuffer.getAttribute(2, "color");
    expect(groundColor[0]).toBeGreaterThan(groundColor[2]!);
    expect(groundColor[2]).toBeLessThan(0.05);
    tilted.dispose();
    side.release(node);

    const sun = helpers.lightOf(h.app, "sun", { size: 2 });
    expect(sun.segmentCount).toBe(5);
    // The aim line reaches the authored target.
    expect(sun.positions[9]![1]).toBeCloseTo(0, 6);

    const panel = helpers.lightOf(h.app, "panel");
    expect(panel.segmentCount).toBe(7);
    const rect = bounds(panel.positions.slice(0, 8));
    expect(rect.max[0]! - rect.min[0]!).toBeCloseTo(2, 6);
    expect(rect.max[1]! - rect.min[1]!).toBeCloseTo(1, 6);

    // A hidden light draws nothing; showing it again restores the glyph.
    h.registry.require("point").setVisible(false);
    h.frame([point.handle]);
    expect(point.segmentCount).toBe(0);
    h.registry.require("point").setVisible(true);
    h.frame([point.handle]);
    expect(point.segmentCount).toBe(72);

    expect(() => helpers.lightOf(h.app, "point", { size: 0 })).toThrow(/size/);
    for (const helper of [spot, point, hemi, sun, panel]) helper.dispose();
  });

  it("R187-795 shares a four-by-two sphere between static and moving lights and clears it when hidden", () => {
    const h = harness(scene().add(lights.point({ position: [0, 0, 0] }).runtime({ id: "bulb" })));
    const helper = helpers.lightOf(h.app, "bulb", { size: 1, pointShape: "wire-sphere" });
    const snapshot = helpers.pointLight({ sphereSize: 1, pointShape: "wire-sphere" }).toJSON().positions;
    expect(helper.segmentCount).toBe(12);
    expect(helper.positions).toEqual(snapshot);
    const unique = new Set(helper.positions.map((p) => p.join(",")));
    expect(unique).toEqual(new Set(["1,0,0", "-1,0,0", "0,1,0", "0,-1,0", "0,0,1", "0,0,-1"]));
    const bulb = h.registry.require("bulb");
    bulb.setPosition(3, 2, -4);
    h.frame([helper.handle]);
    expect(helper.positions.map(([x, y, z]) => [x - 3, y - 2, z + 4])).toEqual(snapshot);
    bulb.setVisible(false);
    h.frame([helper.handle]);
    expect(helper.segmentCount).toBe(0);
    helper.dispose();
  });

  it("R187-798 shows unlimited spot length with the migration preset and tracks the apex", () => {
    const angle = Math.PI / 8;
    const h = harness(scene().add(lights.spot({ position: [0, 2, 0], target: [0, 0, 0], distance: 0, angle }).runtime({ id: "torch" })));
    const helper = helpers.lightOf(h.app, "torch", { unlimitedSpotLength: "three" });
    expect(helper.positions[72]).toEqual([0, 2, 0]);
    expect(helper.positions[73]).toEqual([0, -998, 0]);
    const radius = 1000 * Math.tan(angle);
    expect(Math.abs(bounds(helper.positions).max[0]! - radius)).toBeLessThanOrEqual(1e-5);
    h.registry.require("torch").setPosition(0, 3, 0);
    h.frame([helper.handle]);
    expect(helper.positions[72]).toEqual([0, 3, 0]);
    expect(helper.positions[73]).toEqual([0, -997, 0]);
    helper.dispose();
  });

  it("lightOf rejects a target that is not a light without failing the frame", () => {
    const h = harness(scene().add(primitives.box().runtime({ id: "crate" })));
    const helper = helpers.lightOf(h.app, "crate");
    expect(helper.segmentCount).toBe(0);
    expect(() => h.frame([helper.handle])).not.toThrow();
    helper.dispose();
  });

  it("cameraOf follows a camera pose and draws three's CameraHelper line set", () => {
    const h = harness(scene());
    let x = 0;
    const frustum = helpers.cameraOf(h.app, { camera: () => ({ position: [x, 0, 5], target: [x, 0, 0], fov: 90, aspect: 2, near: 1, far: 3 }) });
    // 4 near + 4 far + 4 sides + 4 cone + 3 up + 1 axis + 4 cross.
    expect(frustum.segmentCount).toBe(24);
    const box = bounds(frustum.positions);
    // tan(45°) = 1: the far plane is 3 high and 6 wide on each side of the axis.
    expect(box.max[0]).toBeCloseTo(6, 6);
    expect(box.min[2]).toBeCloseTo(2, 6);
    expect(box.max[2]).toBeCloseTo(5, 6);
    x = 4;
    h.frame([frustum.handle]);
    expect(bounds(frustum.positions).max[0]).toBeCloseTo(10, 6);

    const presented = helpers.cameraOf({
      nodes: h.registry,
      canvas: { width: 400, height: 200 },
      camera: { presented: () => ({ position: [0, 0, 2], target: [0, 0, 0], up: [0, 1, 0], roll: 0, fov: 90, near: 1, far: 2 }) }
    } as unknown as Pick<AuraApp, "nodes" | "camera" | "canvas">);
    expect(bounds(presented.positions).max[0]).toBeCloseTo(4, 6);
    frustum.dispose();
    presented.dispose();
  });

  it("live rewrites any helper in place, hides, and ignores a throwing reader", () => {
    const h = harness(scene());
    let size = 1;
    let fail = false;
    const arrow = helpers.live(h.app, () => {
      if (fail) throw new Error("reader failed");
      return helpers.arrow({ dir: [0, 1, 0], length: size });
    }, { id: "velocity", renderOrder: 7 });
    expect(arrow.id).toBe("velocity");
    expect(() => helpers.live(h.app, () => helpers.axes(), { id: "velocity" })).toThrow(/already in use/);
    const node = h.nodeOf(arrow.handle!);
    const items = h.frame([arrow.handle]);
    expect(items[0]!.renderOrder).toBe(7);
    expect(items[0]!.material.renderState.depthTest).toBe(true);
    const geometry = items[0]!.geometry;
    size = 3;
    expect(h.frame([arrow.handle])[0]!.geometry).toBe(geometry);
    expect(arrow.positions[1]).toEqual([0, 3, 0]);

    // More segments than the buffer holds: the geometry is kept and its buffer grows once.
    const grown = helpers.live(h.app, () => size === 3 ? helpers.axes() : helpers.grid({ divisions: 4 }));
    const grownNode = h.nodeOf(grown.handle!);
    const grownGeometry = h.frame([arrow.handle, grown.handle])[1]!.geometry;
    size = 5;
    expect(h.frame([arrow.handle, grown.handle])[1]!.geometry).toBe(grownGeometry);
    expect(grown.segmentCount).toBe(10);
    expect(h.device.getDiagnostics().buffers).toBe(2);

    fail = true;
    expect(() => h.frame([arrow.handle])).not.toThrow();
    expect(arrow.positions[1]).toEqual([0, 5, 0]);
    fail = false;

    arrow.setVisible(false);
    size = 9;
    expect(h.frame([arrow.handle])).toHaveLength(0);
    expect(arrow.positions[1]).toEqual([0, 5, 0]);
    arrow.setVisible(true);
    h.frame([arrow.handle]);
    expect(arrow.positions[1]).toEqual([0, 9, 0]);

    arrow.dispose();
    grown.dispose();
    h.release(node);
    h.release(grownNode);
    expect(h.device.getDiagnostics().buffers).toBe(0);
  });

  it("retains a live wide stroke and applies later changes to its units and width", () => {
    const h = harness(scene());
    let width: number | undefined = 0.25;
    let worldUnits = true;
    let end = 1;
    const helper = helpers.live(h.app, () => lines.segments({
      points: [[0, 0, 0], [end, 0, 0]], width, ...(width === undefined ? {} : { worldUnits })
    }));
    const node = h.nodeOf(helper.handle!);
    const first = h.frame([helper.handle])[0]!;
    expect(first.geometry.topology).toBe("triangles");
    expect(first.material).toBeInstanceOf(ScreenSpaceLineMaterial);
    const material = first.material as ScreenSpaceLineMaterial;
    expect(material.width).toBe(0.25);
    expect(material.getParameter("u_lineWorldUnits")).toBe(1);
    const camera = { position: [0, 0, 4], target: [0, 0, 0], fov: 90 } as const;
    const pick = (ndc: readonly [number, number], lineThreshold?: number) => raycastFirst({ camera, ndc }, {
      handles: [helper.handle!], mode: "mesh", lineViewport: [200, 200],
      ...(lineThreshold === undefined ? {} : { lineThreshold })
    });
    expect(pick([0.125, 0.02], 0)?.index).toBe(0);
    expect(pick([0.375, 0.02], 0)).toBeUndefined();

    width = 6;
    worldUnits = false;
    end = 2;
    const second = h.frame([helper.handle])[0]!;
    expect(second.geometry).toBe(first.geometry);
    expect(second.material).toBe(material);
    expect(material.width).toBe(6);
    expect(material.getParameter("u_lineWorldUnits")).toBe(0);
    expect(second.geometry.vertexBuffer.getAttribute(0, "lineEnd")[0]).toBe(2);
    expect(pick([0.375, 0.02])?.nodeId).toBe(helper.id);
    expect(pick([0.375, 0.04])).toBeUndefined();

    width = undefined;
    h.frame([helper.handle]);
    expect(h.frame([helper.handle])[0]!.geometry.topology).toBe("lines");
    expect(pick([0.375, 0.02])).toBeUndefined();
    expect(first.geometry.disposed).toBe(true);
    helper.dispose();
    h.release(node);
    expect(h.device.getDiagnostics().buffers).toBe(0);
  });

  it("refuses a worker app and a registry without add/remove", () => {
    const h = harness(scene());
    expect(() => helpers.boxOf({ nodes: h.registry, execution: { active: "worker" } } as never, "x")).toThrow(/main-thread/);
    expect(() => helpers.boxOf({ nodes: { has: () => false, get: () => undefined } } as never, "x")).toThrow(/add and remove/);
    expect(() => helpers.skeletonOf(h.app, "")).toThrow(/target/);
  });
});

describe("static helper glyphs", () => {
  const json = (builder: { toJSON(): AuraLineNode }) => builder.toJSON();

  it("hemisphereLight: 12 edges of an octahedron, sky colour above and ground colour below", () => {
    const node = json(helpers.hemisphereLight({ size: 2, skyColor: "#0000ff", groundColor: "#00ff00" }));
    const positions = node.positions as AuraVec3[];
    expect(positions).toHaveLength(24);
    expect(bounds(positions)).toEqual({ min: [-2, -2, -2], max: [2, 2, 2] });
    positions.forEach((p, i) => {
      if (p[1] > 0) expect(node.colors![i]).toBe("#0000ff");
      if (p[1] < 0) expect(node.colors![i]).toBe("#00ff00");
    });
    expect(() => helpers.hemisphereLight({ size: -1 })).toThrow(/size/);
  });

  it("plane: a square on the plane normal·p + constant = 0 with a normal tick", () => {
    const node = json(helpers.plane({ normal: [0, 2, 0], constant: -6, size: 4 }));
    const positions = node.positions as AuraVec3[];
    expect(positions).toHaveLength(14);
    // normal (0,2,0), constant -6 is the plane y = 3.
    for (const p of positions.slice(0, 12)) expect(p[1]).toBeCloseTo(3, 9);
    expect(bounds(positions.slice(0, 8))).toEqual({ min: [-2, 3, -2], max: [2, 3, 2] });
    expect(positions[13]).toEqual([0, 5, 0]);
    expect(() => helpers.plane({ normal: [0, 0, 0] })).toThrow(/normal/);
  });

  it("cameraFrustum: perspective and orthographic frusta from a pose", () => {
    const perspective = json(helpers.cameraFrustum({ camera: { position: [0, 0, 0], target: [0, 0, -1], fov: 90, aspect: 1, near: 1, far: 10 } })).positions as AuraVec3[];
    expect(perspective).toHaveLength(48);
    const far = bounds(perspective.slice(0, 32)).min;
    for (const value of far) expect(value).toBeCloseTo(-10, 9);
    const ortho = json(helpers.cameraFrustum({ camera: { position: [0, 0, 0], target: [0, 0, -1], orthographicSize: 2, aspect: 2, near: 1, far: 10 } })).positions as AuraVec3[];
    // near and far rectangles have the same size: a box.
    const nearRect = bounds([ortho[0]!, ortho[1]!]), farRect = bounds([ortho[2]!, ortho[3]!]);
    expect(nearRect.max[0]! - nearRect.min[0]!).toBeCloseTo(farRect.max[0]! - farRect.min[0]!, 9);
    expect(nearRect.max[0]! - nearRect.min[0]!).toBeCloseTo(8, 9);
    expect(() => helpers.cameraFrustum({ camera: { position: [0, 0, 0], target: [0, 0, 0] } })).toThrow(/target/);
    expect(() => helpers.cameraFrustum({ camera: { position: [0, 0, 0], target: [0, 0, 1], near: 2, far: 1 } })).toThrow(/near/);
  });

  it("cameraFrustum: a view-projection matrix is drawn by unprojecting the clip cube, off-axis included", () => {
    // Column-major OpenGL frustum(left, right, bottom, top, near, far): off-axis when left != -right.
    const frustum = (l: number, r: number, b: number, t: number, n: number, f: number) => [
      (2 * n) / (r - l), 0, 0, 0, 0, (2 * n) / (t - b), 0, 0, (r + l) / (r - l), (t + b) / (t - b), -(f + n) / (f - n), -1, 0, 0, (-2 * f * n) / (f - n), 0
    ];
    // Camera at the origin looking down -Z (view = identity), near 1, far 4, window x 0..2, y -1..1 on the near plane.
    const positions = json(helpers.cameraFrustum({ camera: { viewProjection: frustum(0, 2, -1, 1, 1, 4) } })).positions as AuraVec3[];
    expect(positions).toHaveLength(48);
    const close = (actual: AuraVec3, expected: readonly number[]) => expected.forEach((value, axis) => expect(actual[axis]).toBeCloseTo(value, 9));
    // First segment: near bottom-left to near bottom-right; second: the same edge on the far plane (4x larger).
    close(positions[0]!, [0, -1, -1]);
    close(positions[1]!, [2, -1, -1]);
    close(positions[2]!, [0, -4, -4]);
    close(positions[3]!, [8, -4, -4]);
    // The whole frustum lies at x >= 0: nothing is drawn left of the view axis.
    for (const p of positions) expect(p[0]).toBeGreaterThanOrEqual(-1e-9);
    // The same symmetric frustum as a pose and as a matrix has the same near, far and side edges. Segments
    // come in fours per corner (near edge, far edge, side edge, cone line); the cone line starts at the eye
    // for a pose and at the near plane's centre for a matrix, so it is left out.
    const edges = (all: readonly AuraVec3[]) => all.slice(0, 32).filter((_, i) => Math.floor(i / 2) % 4 !== 3);
    const pose = bounds(edges(json(helpers.cameraFrustum({ camera: { position: [0, 0, 0], target: [0, 0, -1], fov: 90, aspect: 1, near: 1, far: 4 } })).positions as AuraVec3[]));
    const matrix = bounds(edges(json(helpers.cameraFrustum({ camera: { viewProjection: frustum(-1, 1, -1, 1, 1, 4) } })).positions as AuraVec3[]));
    pose.min.forEach((value, axis) => expect(matrix.min[axis]).toBeCloseTo(value, 9));
    pose.max.forEach((value, axis) => expect(matrix.max[axis]).toBeCloseTo(value, 9));
    // Orthographic: a box. Column-major ortho(-2, 2, -1, 1, 1, 5).
    const ortho = [0.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, -0.5, 0, 0, 0, -1.5, 1];
    const box = bounds(json(helpers.cameraFrustum({ camera: { viewProjection: ortho } })).positions.slice(0, 24) as AuraVec3[]);
    close(box.min as unknown as AuraVec3, [-2, -1, -5]);
    close(box.max as unknown as AuraVec3, [2, 1, -1]);
    expect(() => helpers.cameraFrustum({ camera: { viewProjection: new Array(16).fill(0) } })).toThrow(/singular/);
    expect(() => helpers.cameraFrustum({ camera: { viewProjection: [1, 2, 3] } })).toThrow(/16 numbers/);
  });

  it("positionalAudio: inner and outer cone fans at the given range", () => {
    const node = json(helpers.positionalAudio({ origin: [1, 0, 0], direction: [0, 0, -2], innerAngle: 90, outerAngle: 180, range: 2, divisionsInnerAngle: 8, divisionsOuterAngle: 3 }));
    const positions = node.positions as AuraVec3[];
    // 8 inner arc + 2 inner edges + 2·3 outer arc + 2 outer edges.
    expect(positions).toHaveLength((8 + 2 + 6 + 2) * 2);
    for (const p of positions) {
      const d = Math.hypot(p[0] - 1, p[1], p[2]);
      expect(d < 1e-9 || Math.abs(d - 2) < 1e-9).toBe(true);
      expect(p[1]).toBeCloseTo(0, 9);
    }
    // The inner cone's edge is 45° off the forward axis; the outer reaches 90°.
    expect(positions.some((p) => Math.abs(p[0] - 1 - Math.SQRT2) < 1e-9 && Math.abs(p[2] + Math.SQRT2) < 1e-9)).toBe(true);
    expect(positions.some((p) => Math.abs(p[0] - 3) < 1e-9 && Math.abs(p[2]) < 1e-9)).toBe(true);
    expect(node.colors!.slice(0, 20).every((c) => c === "#00ff00")).toBe(true);
    expect(node.colors!.slice(20).every((c) => c === "#ffff00")).toBe(true);
    // Equal angles draw the inner fan only.
    expect((json(helpers.positionalAudio({ innerAngle: 60, outerAngle: 60 })).positions as AuraVec3[])).toHaveLength((16 + 2) * 2);
    expect(() => helpers.positionalAudio({ innerAngle: 400 })).toThrow(/angles/);
  });

  it("arrowMesh: a shaft line and an unlit cone head aligned with dir", () => {
    const arrow = helpers.arrowMesh({ origin: [1, 0, 0], dir: [0, 0, -4], length: 2, headLength: 0.5, headWidth: 0.25, color: "#ff0000" }).toJSON();
    expect(arrow.kind).toBe("group");
    const [shaft, head] = arrow.children as [AuraLineNode, { kind: string; primitive: string; position: AuraVec3; quaternion: readonly number[]; params: { radius: number; height: number }; material: { unlit: boolean; color: string } }];
    expect(shaft.positions).toEqual([[1, 0, 0], [1, 0, -1.5]]);
    expect(head.primitive).toBe("cone");
    expect(head.position).toEqual([1, 0, -1.75]);
    expect(head.params).toMatchObject({ radius: 0.125, height: 0.5 });
    expect(head.material).toMatchObject({ unlit: true, color: "#ff0000" });
    // The quaternion takes the cone's +Y axis onto dir.
    const [qx, qy, qz, qw] = head.quaternion as [number, number, number, number];
    const rotatedY = [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)];
    expect(rotatedY[0]).toBeCloseTo(0, 9);
    expect(rotatedY[1]).toBeCloseTo(0, 9);
    expect(rotatedY[2]).toBeCloseTo(-1, 9);
    // three's defaults: head length 20% of the arrow, head width 20% of the head length.
    const defaults = helpers.arrowMesh({ dir: [0, -1, 0], length: 10 }).toJSON().children[1] as unknown as { params: { radius: number; height: number }; quaternion: readonly number[] };
    expect(defaults.params).toMatchObject({ height: 2, radius: 0.2 });
    expect(defaults.quaternion).toEqual([1, 0, 0, 0]);
    expect(() => helpers.arrowMesh({ dir: [0, 0, 0] })).toThrow(/dir/);
  });
});
