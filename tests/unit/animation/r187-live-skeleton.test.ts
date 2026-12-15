import { expect, it } from "vitest";
import {
  AnimationClip, CcdIkDebugLines, NodeSkeleton, Skeleton, SkeletonUtils,
  VectorKeyframeTrack, composeMat4, poseSkeletonFromClip, quatToEulerXYZ
} from "@aura3d/animation";
import { bindSkeleton } from "../../../packages/animation/src/pose/SkeletonBinding";
import { solveCcdIk } from "../../../packages/animation/src/pose/CcdIkConstraint";
import { Group, SkinnedMesh } from "@aura3d/scene";
import { SkinningPaletteTextureCache } from "../../../packages/rendering/src/SkinningPaletteTextureCache";
import { bindBoneTextureForSkinning, paletteKeyOf } from "../../../packages/rendering/src/SkinningUniforms";
import type { TextureBinding } from "../../../packages/rendering/src/TextureBinding";

const mesh = () => new SkinnedMesh({ renderable: { geometry: "body", material: "skin" } });

it("621 uses world tolerance under shear and draws the paused or clamped arm in actor space", () => {
  const binding = bindSkeleton({
    joints: [1, 0], parentIndices: [1, -1],
    resolveNode: i => ({ name: i ? "tip" : "shoulder", position: [i, 0, 0], scale: [1, 1, 1], rotation: [0, 0, 0, 1] })
  });
  const model = [-1, 0, 0, 0, -0.95, 0.1, 0, 0, 0, 0, 1, 0, 4, 3, 0, 1];
  const debug = new CcdIkDebugLines();
  const spec = { chain: ["shoulder", "tip"], drawSegment: debug.drawSegment };
  const pose = binding.restPose;
  const target = [3.05, 3.1, 0] as const;
  const result = solveCcdIk(pose, binding, model, spec, target);
  expect(result.tipError).toBeLessThan(0.001);
  expect(debug.lines.positions[1][0]).toBeCloseTo(target[0], 5);
  expect(debug.lines.positions[1][1]).toBeCloseTo(target[1], 5);
  const before = pose.rotations.slice();
  solveCcdIk(pose, binding, model, { ...spec, weight: 0 }, [8, 7, 0]);
  expect(pose.rotations).toEqual(before);
  expect(debug.lines.positions[3]).toEqual([8, 7, 0]);
  // The arm already points along the unreachable target direction. Its
  // initial animation is outside the limit, even without a corrective arc.
  const blocked = solveCcdIk(pose, binding, model, {
    ...spec, hinges: { shoulder: [0, 0, 1] },
    rotationMin: { shoulder: [0, 0, -0.2] }, rotationMax: { shoulder: [0, 0, 0.2] }
  }, [-5.5, 4, 0]);
  const angle = quatToEulerXYZ([pose.rotations[4], pose.rotations[5], pose.rotations[6], pose.rotations[7]])[2];
  expect(blocked.reached).toBe(false);
  expect(Math.abs(angle)).toBeLessThanOrEqual(0.200001);
  expect(debug.lines.positions[1][0]).toBeCloseTo(4 - Math.cos(angle) - 0.95 * Math.sin(angle), 5);
  expect(debug.lines.positions[1][1]).toBeCloseTo(3 + 0.1 * Math.sin(angle), 5);
});

it("622 remaps a planted foot through bound meshes over 120 samples and preserves hip offsets", () => {
  const source = new Skeleton([{ name: "hip", parentIndex: -1 }, { name: "foot", parentIndex: 0, translation: [0, -1, 0] }]);
  const target = new Skeleton([{ name: "base", parentIndex: -1 }, { name: "toe", parentIndex: 0 }]);
  const a = mesh().bind(source), b = mesh().bind(target);
  a.transform.setScale(-2, 2, 2).setPosition(2, 1, 0);
  b.transform.setScale(0.5, 0.5, 0.5).setPosition(-1, 1, 0);
  a.updateWorldTransform();
  b.updateWorldTransform();
  const original = source.matrixPaletteBuffer().slice();
  const stance = new AnimationClip({ name: "stance", tracks: [
    VectorKeyframeTrack("hip.translation", [0, 2], [0, 1, 0, 2, 1, 0]),
    VectorKeyframeTrack("foot.translation", [0, 2], [0, -1, 0, -2, -1, 0])
  ] });
  const mapped = SkeletonUtils.retargetClip(b, a, stance, {
    names: { base: "hip", toe: "foot" }, trim: [0.5, 1.5], fps: 120,
    hipPosition: [0.5, 0, 0], preserveBonePositions: false
  });
  for (let i = 0; i < 120; i++) {
    poseSkeletonFromClip(target, mapped, i * mapped.duration / 119);
    const foot = target.boneWorldPositions()[1];
    expect(Math.hypot(foot[0] * 0.5 - 1 - 2.25, foot[1] * 0.5, foot[2] * 0.5)).toBeLessThan(0.01);
  }
  expect(source.matrixPaletteBuffer()).toEqual(original);
});

it("631 reconnects cloned live joints, shares 128 matrices across passes and stops writes immediately on pause", () => {
  const root = new Group();
  const joints = Array.from({ length: 128 }, (_, index) => {
    const node = new Group({ name: String(index) });
    node.transform.setPosition(index / 8, 0, 0);
    root.addChild(node);
    return node;
  });
  const rig = new NodeSkeleton(joints);
  const body = mesh().bind(rig, composeMat4());
  root.addChild(body);
  const copy = SkeletonUtils.clone(root).clone();
  const twin = copy.children[128] as SkinnedMesh;
  copy.children[7].transform.setPosition(10, 0, 0);
  twin.updateSkinning();
  expect(twin.skinning!.matrices[7 * 16 + 12]).toBeCloseTo(10 - 7 / 8);
  expect(rig.bones[7].translation[0]).toBe(7 / 8);
  expect(paletteKeyOf(twin.skinning!)).not.toBe(paletteKeyOf(body.skinning!));

  const cache = new SkinningPaletteTextureCache();
  const bind = () => {
    const values = new Map<string, TextureBinding>();
    bindBoneTextureForSkinning((key, value) => values.set(key, value as TextureBinding), cache, body.skinning!);
    return { current: values.get("u_boneTexture")!.texture!, previous: values.get("u_prevBoneTexture")!.texture! };
  };
  const rest = bind();
  joints.forEach((node, i) => node.transform.setRotation(0, 0, Math.sin(i / 256), Math.cos(i / 256)));
  body.updateSkinning();
  cache.beginFrame();
  const moving = bind();
  expect(moving.previous).toBe(rest.current);
  expect(moving.current).not.toBe(moving.previous);
  const data = moving.current.data!;
  for (let i = 0; i < joints.length; i++) {
    // A vertex one unit right of its bind joint rotates around that joint.
    const x = i / 8 + 1;
    expect(data[16 * i] * x + data[16 * i + 12]).toBeCloseTo(i / 8 + Math.cos(i / 128), 4);
    expect(data[16 * i + 1] * x + data[16 * i + 13]).toBeCloseTo(Math.sin(i / 128), 4);
  }
  const revisions = [moving.current.revision, moving.previous.revision];
  for (let i = 0; i < 120; i++) {
    cache.beginFrame();
    body.updateSkinning();
    const color = bind(), shadow = bind();
    expect(color.current).toBe(shadow.current);
    expect(color.previous).toBe(color.current);
  }
  expect([moving.current.revision, moving.previous.revision]).toEqual(revisions);
  expect(cache.diagnostics().textures).toBe(2);
  joints[0].transform.setPosition(1, 0, 0);
  body.updateSkinning();
  cache.beginFrame();
  const resumed = bind();
  expect(resumed.previous.data![12]).toBe(0);
  expect(resumed.current.data![12]).toBe(1);
  body.dispose();
  cache.beginFrame();
  expect(cache.diagnostics().textures).toBe(0);
});

it("622 preserves a live target's own limb lengths while applying hip motion", () => {
  const hip = new Group({ name: "hip" }), knee = new Group({ name: "knee" });
  hip.addChild(knee);
  knee.transform.setPosition(0, -2, 0);
  const live = new NodeSkeleton([hip, knee]);
  const source = new Skeleton([
    { name: "hip", parentIndex: -1, translation: [1, 2, 0] },
    { name: "knee", parentIndex: 0, translation: [0, -1, 0] }
  ]);
  SkeletonUtils.retarget(live, source);
  expect(knee.position).toEqual([0, -2, 0]);
  expect(hip.position).toEqual([1, 2, 0]);
});
