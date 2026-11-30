import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AnimationClip, Bone, QuaternionKeyframeTrack, Skeleton, SkeletonUtils, VectorKeyframeTrack,
  cloneSkinnedHierarchy, parallelTraverse, poseSkeletonFromClip, retargetClip, retargetPose,
  type Quat, type Vec3
} from "@aura3d/animation";
import { Group, Object3D } from "@aura3d/scene";
import { GLTFLoader, LoadContext } from "../../../packages/assets/src";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const quat = (axis: Vec3, angle: number): Quat => {
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  const s = Math.sin(angle / 2) / length;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
const expectVec = (actual: ArrayLike<number>, expected: ArrayLike<number>, digits: number, label = ""): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i], `${label} component ${i}`).toBeCloseTo(expected[i]!, digits);
};
/** Same rotation: q and -q describe one orientation. */
const expectSameRotation = (actual: Quat, expected: ArrayLike<number>, digits: number, label = ""): void => {
  const dot = actual[0] * expected[0]! + actual[1] * expected[1]! + actual[2] * expected[2]! + actual[3] * expected[3]!;
  expect(Math.abs(dot), label).toBeCloseTo(1, digits);
};
const rotationOf = (matrix: ArrayLike<number>): number[] => [0, 1, 2, 4, 5, 6, 8, 9, 10].map(i => matrix[i]!);

/** hip, spine above it, arm to the side, forearm further out. `lengths` are the four bone offsets. */
const rig = (names: readonly string[], lengths: readonly [number, number, number, number]): Skeleton => new Skeleton([
  { name: names[0]!, parentIndex: -1, translation: [0, lengths[0], 0] },
  { name: names[1]!, parentIndex: 0, translation: [0, lengths[1], 0] },
  { name: names[2]!, parentIndex: 1, translation: [lengths[2], 0, 0] },
  { name: names[3]!, parentIndex: 2, translation: [lengths[3], 0, 0] }
]);
const sourceRig = (): Skeleton => rig(["hip", "spine", "arm", "forearm"], [1, 0.5, 0.4, 0.3]);
const targetRig = (): Skeleton => rig(["Hips", "Spine", "Arm", "ForeArm"], [2, 0.8, 0.9, 0.2]);
const names = { Hips: "hip", Spine: "spine", Arm: "arm", ForeArm: "forearm" };

describe("retargetPose", () => {
  it("keeps joint angles and the target's bone lengths (hand-computed)", () => {
    // Source: hip at height 1 turned 90 degrees about Z, leg 0.5 below it bent 30 degrees about X.
    const source = new Skeleton([
      { name: "hip", parentIndex: -1, translation: [0, 1, 0], rotation: quat([0, 0, 1], Math.PI / 2) },
      { name: "leg", parentIndex: 0, translation: [0, -0.5, 0], rotation: quat([1, 0, 0], Math.PI / 6) }
    ]);
    const target = new Skeleton([
      { name: "Hips", parentIndex: -1, translation: [0, 2, 0] },
      { name: "Leg", parentIndex: 0, translation: [0, -0.9, 0] }
    ]);
    retargetPose(target, source, { names: { Hips: "hip", Leg: "leg" }, scale: 2 });
    // Same local rotations: the joint angles are the source's.
    expectVec(target.bones[0]!.rotation, quat([0, 0, 1], Math.PI / 2), 6);
    expectVec(target.bones[1]!.rotation, quat([1, 0, 0], Math.PI / 6), 6);
    // The hip takes the source position times the scale; the leg keeps its own length.
    expectVec(target.bones[0]!.translation, [0, 2, 0], 6);
    expectVec(target.bones[1]!.translation, [0, -0.9, 0], 12);
    // The hip's 90 degree turn about Z maps -Y to +X: the knee is 0.9 to the side of the hip.
    expectVec(target.boneWorldPositions()[1]!, [0.9, 2, 0], 5);
    expectVec(source.boneWorldPositions()[1]!, [0.5, 1, 0], 5);
  });

  it("gives every matched bone the source bone's orientation", () => {
    const source = sourceRig();
    source.bones[0]!.translation = [0.2, 1.1, -0.3];
    source.bones[0]!.rotation = quat([0, 1, 0], 0.4);
    source.bones[1]!.rotation = quat([1, 0, 0], 0.3);
    source.bones[2]!.rotation = quat([0, 0, 1], -0.7);
    source.bones[3]!.rotation = quat([0, 1, 1], 0.9);
    const target = targetRig();
    retargetPose(target, source, { names });
    const sourceWorlds = source.worldMatrices().map(matrix => [...matrix]);
    const targetWorlds = target.worldMatrices();
    for (let i = 0; i < 4; i++) expectVec(rotationOf(targetWorlds[i]!), rotationOf(sourceWorlds[i]!), 5, `bone ${i}`);
    // Proportions are the target's own.
    expect(target.bones.slice(1).map(bone => [...bone.translation])).toEqual([[0, 0.8, 0], [0.9, 0, 0], [0.2, 0, 0]]);
  });

  it("matches three.js r187 SkeletonUtils.retarget", () => {
    // Bone position, quaternion and scale printed by three.js 0.187.0 for the same two rigs and
    // source pose, with options { names, hip: "hip" } plus the ones named per case.
    const pose = (): Skeleton => {
      const source = sourceRig();
      source.bones[0]!.translation = [0.2, 1.1, -0.3];
      source.bones[0]!.rotation = quat([0, 1, 0], 0.4);
      source.bones[1]!.rotation = quat([1, 0, 0], 0.3);
      source.bones[2]!.rotation = quat([0, 0, 1], -0.7);
      source.bones[3]!.rotation = quat([0, 1, 1], 0.9);
      return source;
    };
    const rotations = [[0, 0.19867, 0, 0.98007], [0.14944, 0, 0, 0.98877], [0, 0, -0.3429, 0.93937], [0, 0.30757, 0.30757, 0.90045]];
    const cases: readonly (readonly [string, Parameters<typeof retargetPose>[2], readonly (readonly number[])[]])[] = [
      ["default", {}, [[0.2, 1.1, -0.3], [0, 0.8, 0], [0.9, 0, 0], [0.2, 0, 0]]],
      ["scale, hipInfluence, hipPosition", { scale: 2, hipInfluence: [1, 0.5, 1], hipPosition: [0.1, 0, 0.2] }, [[0.6, 1.1, -0.2], [0, 0.8, 0], [0.9, 0, 0], [0.2, 0, 0]]],
      ["preserveBonePositions: false", { preserveBonePositions: false }, [[0.2, 1.1, -0.3], [0, 0.5, 0], [0.4, 0, 0], [0.3, 0, 0]]]
    ];
    for (const [label, options, positions] of cases) {
      const target = targetRig();
      retargetPose(target, pose(), { names, hip: "hip", ...options });
      target.bones.forEach((bone, index) => {
        expectVec(bone.translation, positions[index]!, 5, `${label} position ${index}`);
        expectVec(bone.rotation, rotations[index]!, 4, `${label} rotation ${index}`);
        expectVec(bone.scale, [1, 1, 1], 5, `${label} scale ${index}`);
      });
    }
  });

  it("leaves unmatched bones on their parent and applies local offsets", () => {
    const source = sourceRig();
    source.bones[2]!.rotation = quat([0, 0, 1], -0.7);
    const target = new Skeleton([
      { name: "hip", parentIndex: -1, translation: [0, 2, 0] },
      { name: "spine", parentIndex: 0, translation: [0, 0.8, 0] },
      { name: "arm", parentIndex: 1, translation: [0.9, 0, 0] },
      { name: "finger", parentIndex: 2, translation: [0.2, 0, 0], rotation: quat([0, 1, 0], 0.5) }
    ]);
    retargetPose(target, source);
    // The finger has no counterpart: its local transform is untouched, so it swings with the arm.
    expectVec(target.bones[3]!.rotation, quat([0, 1, 0], 0.5), 12);
    expectVec(target.bones[3]!.translation, [0.2, 0, 0], 12);
    // The hip takes the source hip's position (0, 1, 0); the spine is 0.8 above it and the arm 0.9
    // to the side: arm origin (0.9, 1.8, 0).
    // Finger origin = arm origin + R(z, -0.7) * (0.2, 0, 0) = (0.9, 1.8, 0) + (0.2 cos 0.7, -0.2 sin 0.7, 0).
    expectVec(target.boneWorldPositions()[2]!, [0.9, 1.8, 0], 5);
    expectVec(target.boneWorldPositions()[3]!, [0.9 + 0.2 * Math.cos(0.7), 1.8 - 0.2 * Math.sin(0.7), 0], 5);

    // getBoneName wins over names, and returning undefined skips a bone.
    const skipped = targetRig();
    retargetPose(skipped, source, { getBoneName: bone => bone.name === "Arm" ? undefined : names[bone.name as keyof typeof names] });
    expectVec(skipped.bones[2]!.rotation, [0, 0, 0, 1], 12);

    // A local offset is applied in the bone's own frame after the source rotation.
    const offset = targetRig();
    retargetPose(offset, source, { names, localOffsets: { Arm: quat([1, 0, 0], Math.PI / 2) } });
    const expected = quat([0, 0, 1], -0.7);
    const twist = quat([1, 0, 0], Math.PI / 2);
    // q = qz(-0.7) * qx(pi / 2)
    expectSameRotation(offset.bones[2]!.rotation, [
      expected[3] * twist[0], expected[2] * twist[0], expected[2] * twist[3], expected[3] * twist[3]
    ], 6);
  });
});

describe("retargetClip", () => {
  const swing = (): AnimationClip => new AnimationClip({ name: "swing", duration: 2, tracks: [
    QuaternionKeyframeTrack("arm.rotation", [0, 2], [...quat([0, 0, 1], 0), ...quat([0, 0, 1], -1.2)]),
    QuaternionKeyframeTrack("spine.rotation", [0, 1, 2], [...quat([0, 0, 1], 0), ...quat([1, 0, 0], 0.6), ...quat([0, 0, 1], 0)]),
    VectorKeyframeTrack("hip.translation", [0, 2], [0, 1, 0, 0.5, 1.2, 0.1])
  ] });

  it("keeps joint angles on a skeleton with different bone lengths", () => {
    const source = sourceRig();
    const target = targetRig();
    const clip = swing();
    const result = retargetClip(target, source, clip, { names, fps: 30 });
    expect(result.name).toBe("swing");
    expect(result.duration).toBeCloseTo(2, 9);
    expect(result.tracks.map(track => track.target)).toEqual([
      "Hips.translation", "Hips.rotation", "Spine.rotation", "Arm.rotation", "ForeArm.rotation"
    ]);
    // Neither skeleton was changed by the call.
    expect(target.bones.map(bone => [...bone.rotation])).toEqual([[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]]);
    expect(source.bones.map(bone => [...bone.rotation])).toEqual([[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]]);

    const frame = result.duration / 59; // the result has 60 samples
    for (const index of [0, 7, 20, 31, 44, 59]) {
      const time = index * frame;
      poseSkeletonFromClip(source, clip, time);
      poseSkeletonFromClip(target, result, time);
      // Every joint has the source's angle...
      for (let bone = 0; bone < 4; bone++) expectSameRotation(target.bones[bone]!.rotation, source.bones[bone]!.rotation, 6, `t ${time} bone ${bone}`);
      // ...and every target bone still has its own length.
      const positions = target.boneWorldPositions();
      const length = (a: number, b: number) => Math.hypot(positions[b]![0] - positions[a]![0], positions[b]![1] - positions[a]![1], positions[b]![2] - positions[a]![2]);
      expect(length(0, 1)).toBeCloseTo(0.8, 5);
      expect(length(1, 2)).toBeCloseTo(0.9, 5);
      expect(length(2, 3)).toBeCloseTo(0.2, 5);
    }
    // Hand value at the end: the arm is turned -1.2 radians about Z, so the forearm joint sits
    // 0.9 from the arm joint in the direction (cos 1.2, -sin 1.2).
    poseSkeletonFromClip(target, result, 2);
    const end = target.boneWorldPositions();
    expectVec([end[3]![0] - end[2]![0], end[3]![1] - end[2]![1], end[3]![2] - end[2]![2]], [0.2 * Math.cos(1.2), -0.2 * Math.sin(1.2), 0], 5);
  });

  it("matches three.js r187 SkeletonUtils.retargetClip", () => {
    // Track times and values printed by three.js 0.187.0 for the same rigs and clip. three.js names
    // the tracks ".bones[Hips].position" and ".bones[Hips].quaternion"; here they are
    // "Hips.translation" and "Hips.rotation". Order and values are the same.
    type Reference = { options: Parameters<typeof retargetClip>[3]; duration: number; times: readonly number[]; values: readonly (readonly number[])[] };
    const identity4 = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
    const references: Record<string, Reference> = {
      "fps 2, scale 2": {
        options: { fps: 2, scale: 2 }, duration: 2, times: [0, 0.666667, 1.333333, 2],
        values: [
          [0, 2, 0, 0.333333, 2.133333, 0.066667, 0.666667, 2.266667, 0.133333, 1, 2.4, 0.2],
          identity4,
          [0, 0, 0, 1, 0.198669, 0, 0, 0.980067, 0.198669, 0, 0, 0.980067, 0, 0, 0, 1],
          [0, 0, 0, 1, 0, 0, -0.198669, 0.980067, 0, 0, -0.389418, 0.921061, 0, 0, -0.564643, 0.825336],
          identity4
        ]
      },
      "fps 4, trim 0.5 to 1.5": {
        options: { fps: 4, trim: [0.5, 1.5] }, duration: 0.857143, times: [0, 0.285714, 0.571429, 0.857143],
        values: [
          [0.125, 1.05, 0.025, 0.196429, 1.078571, 0.039286, 0.267857, 1.107143, 0.053571, 0.339286, 1.135714, 0.067857],
          identity4,
          [0.149438, 0, 0, 0.988771, 0.233538, 0, 0, 0.972348, 0.274982, 0, 0, 0.961449, 0.191664, 0, 0, 0.981461],
          [0, 0, -0.149438, 0.988771, 0, 0, -0.233538, 0.972348, 0, 0, -0.315922, 0.948785, 0, 0, -0.395987, 0.918256],
          identity4
        ]
      },
      "fps 2, useFirstFramePosition": {
        options: { fps: 2, useFirstFramePosition: true }, duration: 2, times: [0, 0.666667, 1.333333, 2],
        values: [
          [0, 0, 0, 0.166667, 0.066667, 0.033333, 0.333333, 0.133333, 0.066667, 0.5, 0.2, 0.1],
          identity4,
          [0, 0, 0, 1, 0.198669, 0, 0, 0.980067, 0.198669, 0, 0, 0.980067, 0, 0, 0, 1],
          [0, 0, 0, 1, 0, 0, -0.198669, 0.980067, 0, 0, -0.389418, 0.921061, 0, 0, -0.564642, 0.825336],
          identity4
        ]
      },
      "default fps (3 keys over 2 s)": {
        options: {}, duration: 2, times: [0, 1, 2],
        values: [
          [0, 1, 0, 0.25, 1.1, 0.05, 0.5, 1.2, 0.1],
          [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
          [0, 0, 0, 1, 0.29552, 0, 0, 0.955337, 0, 0, 0, 1],
          [0, 0, 0, 1, 0, 0, -0.29552, 0.955337, 0, 0, -0.564642, 0.825336],
          [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]
        ]
      }
    };
    for (const [label, reference] of Object.entries(references)) {
      const result = retargetClip(targetRig(), sourceRig(), swing(), { names, hip: "hip", ...reference.options });
      expect(result.duration, label).toBeCloseTo(reference.duration, 5);
      expect(result.tracks.length, label).toBe(5);
      result.tracks.forEach((track, index) => {
        expectVec(track.times, reference.times, 5, `${label} ${track.target} times`);
        expectVec(track.values as number[], reference.values[index]!, 5, `${label} ${track.target} values`);
      });
    }
  });

  it("retargets the soldier's Walk clip onto a rig with other proportions and bone names", async () => {
    const bytes = readFileSync(resolve(repoRoot, "fixtures/threejs-parity/assets/character/soldier.glb"));
    const asset = await new GLTFLoader().load({ url: `data:model/gltf-binary;base64,${bytes.toString("base64")}`, type: "gltf" }, new LoadContext());
    const source = asset.skins[0]!.skeleton;
    const walk = asset.animations.find(clip => clip.name === "Walk")!;
    expect(source.bones.length).toBe(49);
    // The target: the same hierarchy with short names, legs 0.7 times and arms 1.5 times as long.
    const short = (name: string): string => name.replace("mixamorig:", "");
    const factor = (name: string): number => /Leg|Foot|Toe/.test(name) ? 0.7 : /Arm|Hand/.test(name) ? 1.5 : 1;
    const target = new Skeleton(source.bones.map(bone => new Bone({
      name: short(bone.name), parentIndex: bone.parentIndex, rotation: [...bone.rotation] as unknown as Quat,
      translation: [bone.translation[0] * factor(bone.name), bone.translation[1] * factor(bone.name), bone.translation[2] * factor(bone.name)]
    })));
    const targetLengths = target.bones.map(bone => Math.hypot(...bone.translation));
    const options = { getBoneName: (bone: Bone) => `mixamorig:${bone.name}`, hip: "mixamorig:Hips", scale: 0.5 };
    const sourcePose = source.clone();
    const targetPose = target.clone();
    /** Largest difference between a target bone's orientation and its source bone's, over all bones and the given times. */
    const worstOrientationError = (result: AnimationClip, times: readonly number[]): number => {
      let worst = 0;
      for (const time of times) {
        poseSkeletonFromClip(sourcePose, walk, time);
        poseSkeletonFromClip(targetPose, result, time);
        const sourceWorlds = sourcePose.worldMatrices().map(matrix => [...matrix]);
        const targetWorlds = targetPose.worldMatrices();
        for (let bone = 0; bone < 49; bone++) {
          // The source world matrix carries the clip's scale (0.99999994 on some bones), divided out here.
          const scale = Math.hypot(sourceWorlds[bone]![0]!, sourceWorlds[bone]![1]!, sourceWorlds[bone]![2]!);
          const expected = rotationOf(sourceWorlds[bone]!), actual = rotationOf(targetWorlds[bone]!);
          for (let entry = 0; entry < 9; entry++) worst = Math.max(worst, Math.abs(actual[entry]! - expected[entry]! / scale));
        }
      }
      return worst;
    };
    const sampleTimes = (result: AnimationClip): number[] => result.tracks[1]!.times;
    const midpoints = (result: AnimationClip): number[] => sampleTimes(result).slice(1).map((time, index) => (time + sampleTimes(result)[index]!) / 2);

    // Default rate: the clip has 32 keys over 1.0333 s, so the result has 32 samples at the clip's own key times.
    const result = retargetClip(target, source, walk, options);
    expect(result.tracks.length).toBe(50); // one rotation track per bone and one translation track for the hips
    expect(result.tracks.filter(track => track.target.endsWith(".translation")).map(track => track.target)).toEqual(["Hips.translation"]);
    expect(result.duration).toBeCloseTo(walk.duration, 5);
    expect(sampleTimes(result).length).toBe(32);
    // Every bone has the source bone's orientation in skeleton space, at the samples and between them.
    expect(worstOrientationError(result, sampleTimes(result))).toBeLessThan(1e-5);
    expect(worstOrientationError(result, midpoints(result))).toBeLessThan(1e-5);
    expect(worstOrientationError(result, [0.2, 0.45, 0.8])).toBeLessThan(1e-5);
    // This target has the source's rest orientations, so each joint's local rotation is the source's.
    for (const track of result.tracks.filter(entry => entry.target.endsWith(".rotation"))) {
      const sourceTrack = walk.tracks.find(entry => entry.target === `mixamorig:${track.target}`)!;
      for (const key of [track.keyframes[0]!, track.keyframes[11]!, track.keyframes[31]!]) {
        expectSameRotation(key.value as Quat, sourceTrack.sample(key.time) as Quat, 6, `${track.target} at ${key.time}`);
      }
    }
    // The target keeps its own bone lengths, and the hips follow the source at half the size.
    let kneeBend = 0;
    for (const time of [0, 0.2, 0.45, 0.8, result.duration]) {
      poseSkeletonFromClip(sourcePose, walk, time);
      poseSkeletonFromClip(targetPose, result, time);
      for (let bone = 1; bone < 49; bone++) expect(Math.hypot(...targetPose.bones[bone]!.translation), target.bones[bone]!.name).toBeCloseTo(targetLengths[bone]!, 5);
      expectVec(targetPose.bones[0]!.translation, sourcePose.bones[0]!.translation.map(value => value * 0.5), 3);
      const knee = target.getBoneIndex("LeftLeg");
      kneeBend = Math.max(kneeBend, Math.abs(targetPose.bones[knee]!.rotation[0] - target.bones[knee]!.rotation[0]));
    }
    expect(kneeBend).toBeGreaterThan(0.1); // the walk really bends the knee

    // An explicit rate that does not land on the clip's keys: fps 30 gives round(1.0333 * 30) = 31
    // samples spread over the clip, so they drift off the clip's 32 key times. The result is exact
    // at its own samples and interpolates between them, cutting the corner at each key of the clip.
    // Measured on this clip: up to 0.136 in a rotation matrix entry at fps 30 and 0.033 at fps 120.
    const coarse = retargetClip(target, source, walk, { ...options, fps: 30 });
    const fine = retargetClip(target, source, walk, { ...options, fps: 120 });
    expect(sampleTimes(coarse).length).toBe(31);
    expect(sampleTimes(fine).length).toBe(124);
    expect(worstOrientationError(coarse, sampleTimes(coarse))).toBeLessThan(1e-5);
    expect(worstOrientationError(fine, sampleTimes(fine))).toBeLessThan(1e-5);
    const coarseBetween = worstOrientationError(coarse, midpoints(coarse));
    const fineBetween = worstOrientationError(fine, midpoints(fine));
    expect(coarseBetween).toBeGreaterThan(0.05);
    expect(coarseBetween).toBeLessThan(0.2);
    // Four times the rate, about a quarter of the error.
    expect(coarseBetween / fineBetween).toBeGreaterThan(3);
    expect(coarseBetween / fineBetween).toBeLessThan(5.5);
  });

  it("rejects an unusable frame rate or trim", () => {
    const clip = new AnimationClip({ name: "c", duration: 2, tracks: [QuaternionKeyframeTrack("arm.rotation", [0, 2], [0, 0, 0, 1, 0, 0, 0, 1])] });
    expect(() => retargetClip(targetRig(), sourceRig(), clip, { fps: 0 })).toThrow(/fps/);
    expect(() => retargetClip(targetRig(), sourceRig(), clip, { fps: 10, trim: [1.5, 1] })).toThrow(/trim/);
  });
});

describe("poseSkeletonFromClip", () => {
  it("applies translation, rotation and scale tracks by bone name and counts them", () => {
    const skeleton = sourceRig();
    const clip = new AnimationClip({ name: "c", duration: 1, tracks: [
      VectorKeyframeTrack("hip.translation", [0, 1], [0, 1, 0, 2, 1, 0]),
      QuaternionKeyframeTrack("arm.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 1, 0]),
      VectorKeyframeTrack("spine.scale", [0, 1], [1, 1, 1, 3, 3, 3]),
      VectorKeyframeTrack("tail.translation", [0, 1], [0, 0, 0, 1, 1, 1])
    ] });
    expect(poseSkeletonFromClip(skeleton, clip, 0.5)).toBe(3);
    expect([...skeleton.bones[0]!.translation]).toEqual([1, 1, 0]);
    expect([...skeleton.bones[1]!.scale]).toEqual([2, 2, 2]);
    expectVec(skeleton.bones[2]!.rotation, [0, 0, Math.SQRT1_2, Math.SQRT1_2], 9);
  });
});

describe("cloneSkinnedHierarchy and parallelTraverse", () => {
  it("visits two hierarchies of the same shape together", () => {
    interface Named { name: string; children?: Named[] }
    const a: Named = { name: "a", children: [{ name: "a1", children: [{ name: "a11" }] }, { name: "a2" }] };
    const b: Named = { name: "b", children: [{ name: "b1", children: [{ name: "b11" }] }, { name: "b2" }] };
    const pairs: string[] = [];
    parallelTraverse(a, b, (x, y) => pairs.push(`${x.name}-${y.name}`));
    expect(pairs).toEqual(["a-b", "a1-b1", "a11-b11", "a2-b2"]);
    const shorter: Named = { name: "b", children: [] };
    expect(() => parallelTraverse(a, shorter, () => {})).toThrow(/same shape/);
  });

  it("gives the copy of a plain hierarchy its own skeleton", () => {
    const skeleton = new Skeleton([{ name: "root", parentIndex: -1 }, { name: "head", parentIndex: 0, translation: [0, 1, 0] }]);
    const character = { name: "character", children: [{ name: "body", skeleton }, { name: "hat", tint: [1, 0, 0] }] };
    const twin = cloneSkinnedHierarchy(character);
    expect(twin).not.toBe(character);
    expect(twin.children[0]).not.toBe(character.children[0]);
    expect(twin.children.map(child => child.name)).toEqual(["body", "hat"]);
    const copy = twin.children[0]!.skeleton!;
    expect(copy).toBeInstanceOf(Skeleton);
    expect(copy).not.toBe(skeleton);
    // Posing the copy leaves the original where it was.
    copy.bones[1]!.translation = [0, 2, 0];
    expect([...skeleton.bones[1]!.translation]).toEqual([0, 1, 0]);
    expect([...copy.boneWorldPositions()[1]!]).toEqual([0, 2, 0]);
    expect([...skeleton.boneWorldPositions()[1]!]).toEqual([0, 1, 0]);
    expect(SkeletonUtils.clone).toBe(cloneSkinnedHierarchy);
  });

  it("points a skeleton made of hierarchy nodes at the copied nodes", () => {
    const hand = { name: "hand", position: [0, 1, 0] };
    const arm = { name: "arm", position: [0, 0, 0], children: [hand] };
    const skin = { name: "skin", skeleton: { bones: [arm, hand] } };
    const character = { name: "character", children: [arm, skin] };
    const twin = cloneSkinnedHierarchy(character);
    const twinArm = twin.children[0] as typeof arm;
    const twinSkin = twin.children[1] as typeof skin;
    expect(twinSkin.skeleton.bones[0]).toBe(twinArm);
    expect(twinSkin.skeleton.bones[1]).toBe(twinArm.children[0]);
    expect(twinSkin.skeleton.bones[0]).not.toBe(arm);
    // Moving a copied bone does not move the original.
    twinArm.children[0]!.position[1] = 5;
    expect(hand.position).toEqual([0, 1, 0]);
    expect(skin.skeleton.bones).toEqual([arm, hand]);
  });

  it("clones scene nodes with their own clone method and separates their skeletons", () => {
    const root = new Group({ name: "character" });
    const body = new Object3D({ name: "body" }) as Object3D & { skeleton?: Skeleton };
    root.addChild(body);
    body.skeleton = new Skeleton([{ name: "root", parentIndex: -1 }, { name: "head", parentIndex: 0, translation: [0, 1, 0] }]);
    const twin = cloneSkinnedHierarchy(root as unknown as { name: string; children: (Object3D & { skeleton?: Skeleton })[] });
    const twinBody = twin.children[0]!;
    expect(twinBody).toBeInstanceOf(Object3D);
    expect(twinBody).not.toBe(body);
    expect(twinBody.name).toBe("body");
    expect(twinBody.skeleton).toBeInstanceOf(Skeleton);
    expect(twinBody.skeleton).not.toBe(body.skeleton);
    twinBody.skeleton!.bones[1]!.rotation = [0, 0, 1, 0];
    expect([...body.skeleton.bones[1]!.rotation]).toEqual([0, 0, 0, 1]);
  });

  it("Bone.clone copies the pose without sharing it", () => {
    const bone = new Bone({ name: "hand", parentIndex: 2, translation: [0, 1, 0], rotation: [0, 0, 1, 0], scale: [2, 2, 2], springChain: true });
    const copy = bone.clone();
    expect(copy).not.toBe(bone);
    expect({ ...copy }).toEqual({ ...bone });
    copy.translation = [9, 9, 9];
    expect([...bone.translation]).toEqual([0, 1, 0]);
    expect(copy.inverseBindMatrix).not.toBe(bone.inverseBindMatrix);
  });
});
