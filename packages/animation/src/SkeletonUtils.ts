import { AnimationClip } from "./AnimationClip.js";
import { AnimationTrack } from "./AnimationTrack.js";
import { Bone } from "./Bone.js";
import { composeMat4, identityMat4, multiplyMat4, type Keyframe, type Mat4, type Quat, type Vec3 } from "./Keyframe.js";
import { Skeleton } from "./Skeleton.js";
import { decomposeAffineMat4, invertAffineMat4 } from "./affine.js";

/**
 * How bones of a target skeleton are matched to bones of a source skeleton and how the root of
 * the motion is carried over.
 *
 * @example
 * import { type RetargetOptions } from "@aura3d/engine/animation";
 *
 * const options: RetargetOptions = {
 *   names: { Hips: "mixamorig:Hips", Spine: "mixamorig:Spine" },
 *   hip: "mixamorig:Hips",
 *   scale: 0.01
 * };
 */
export interface RetargetOptions {
  /** Mesh-parent world transforms. If supplied, map through world into target skeleton space. */
  readonly sourceParentWorld?: Mat4;
  readonly targetParentWorld?: Mat4;
  /** Target bone name to source bone name. A target bone that is not listed is matched to the source bone with the same name. */
  readonly names?: Readonly<Record<string, string>>;
  /** Returns the source bone name for a target bone, or `undefined` to leave the bone alone. Takes precedence over `names`. */
  readonly getBoneName?: (bone: Bone) => string | undefined;
  /** Source name of the bone that carries the character's position (its translation is copied; other bones keep their own length). Default `"hip"`. */
  readonly hip?: string;
  /** Multiplies the hip position per axis, for example `[1, 0, 1]` to drop vertical motion. Default `[1, 1, 1]`. */
  readonly hipInfluence?: Vec3;
  /** Added to the hip position (before `scale`). */
  readonly hipPosition?: Vec3;
  /** Multiplies the hip position, for a target of a different size. Default 1. */
  readonly scale?: number;
  /** Keep the target's own bone offsets, so its proportions survive. Default `true`. With `false` the source's bone offsets are copied. */
  readonly preserveBonePositions?: boolean;
  /** Extra rotation per target bone name, applied in the bone's own frame after the source rotation. Use it where the two rigs' bones point along different axes. */
  readonly localOffsets?: Readonly<Record<string, Quat>>;
}

/**
 * Options for retargeting a whole clip.
 *
 * @example
 * import { type RetargetClipOptions } from "@aura3d/engine/animation";
 *
 * const options: RetargetClipOptions = { hip: "mixamorig:Hips", fps: 30, useFirstFramePosition: true };
 */
export interface RetargetClipOptions extends RetargetOptions {
  /**
   * Sampling rate. The result has `round(duration * fps)` samples spread evenly over the clip, the
   * first at 0 and the last at the end. Default: the highest keyframe count of the clip's tracks
   * divided by its duration, which puts the samples on the keyframes of a clip with evenly spaced
   * keys. The result is exact at its samples and interpolated between them, so a rate that does
   * not land on the clip's keyframes cuts the corner at each of them; the error shrinks in
   * proportion as the rate grows.
   */
  readonly fps?: number;
  /** Subtract the hip position of the first frame from every frame, so the motion starts at the origin. */
  readonly useFirstFramePosition?: boolean;
  /** Keep only the part between these two times in seconds. The result starts at 0. */
  readonly trim?: readonly [number, number];
}

/** Pass a Skeleton or a bound SkinnedMesh after its world transform has been updated. */
type RetargetRig = Skeleton | { readonly skeleton?: unknown; readonly matrixWorld: Mat4 };

function skeletonOf(rig: RetargetRig): Skeleton {
  const skeleton = rig instanceof Skeleton ? rig : rig.skeleton;
  if (!(skeleton instanceof Skeleton)) throw new Error("Retargeting requires a mesh bound to a Skeleton.");
  return skeleton;
}

function parentTransforms<T extends RetargetOptions>(target: RetargetRig, source: RetargetRig, options: T): T {
  if (target instanceof Skeleton && source instanceof Skeleton) return options;
  return {
    ...options,
    sourceParentWorld: options.sourceParentWorld ?? (source instanceof Skeleton ? undefined : source.matrixWorld),
    targetParentWorld: options.targetParentWorld ?? (target instanceof Skeleton ? undefined : target.matrixWorld)
  };
}

const sourceName = (bone: Bone, options: RetargetOptions): string | undefined =>
  options.getBoneName !== undefined ? options.getBoneName(bone) : options.names?.[bone.name] ?? bone.name;

const quatMultiply = (a: Quat, b: Quat): Quat => [
  a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
  a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
  a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];

/**
 * Copies the pose of one skeleton onto another with different proportions. Every target bone that
 * has a matching source bone takes that bone's orientation in skeleton space, so joint angles are
 * kept; the target keeps its own bone lengths (unless `preserveBonePositions` is `false`); the hip
 * bone also takes the source's position, scaled. A bone without a match keeps its local transform
 * and so follows its parent (a finger with no counterpart moves with the hand).
 * Both skeletons are read in their own space, the space `boneWorldPositions()` reports, and their
 * bones are expected to point along the same axes at rest (use `localOffsets` where they do not).
 *
 * @example
 * import { Skeleton, retargetPose } from "@aura3d/engine/animation";
 *
 * const source = new Skeleton([
 *   { name: "hip", parentIndex: -1, translation: [0, 1, 0] },
 *   { name: "leg", parentIndex: 0, translation: [0, -0.5, 0], rotation: [0.3, 0, 0, 0.954] }
 * ]);
 * const target = new Skeleton([
 *   { name: "Hips", parentIndex: -1, translation: [0, 2, 0] },
 *   { name: "Leg", parentIndex: 0, translation: [0, -0.9, 0] }
 * ]);
 * retargetPose(target, source, { names: { Hips: "hip", Leg: "leg" }, scale: 2 });
 * // target leg: same bend as the source leg, still 0.9 long; target hip at twice the source height
 */
export function retargetPose(targetRig: RetargetRig, sourceRig: RetargetRig, options: RetargetOptions = {}): void {
  const target = skeletonOf(targetRig), source = skeletonOf(sourceRig);
  options = parentTransforms(targetRig, sourceRig, options);
  const hip = options.hip ?? "hip";
  const scale = options.scale ?? 1;
  const influence = options.hipInfluence ?? [1, 1, 1];
  const preserve = options.preserveBonePositions ?? true;
  const inverseTarget = options.targetParentWorld ? invertAffineMat4(options.targetParentWorld) : identityMat4();
  if (!inverseTarget) throw new Error("retargetPose: singular target parent matrix.");
  const conversion = options.sourceParentWorld || options.targetParentWorld
    ? multiplyMat4(inverseTarget, options.sourceParentWorld ?? identityMat4()) : undefined;
  const sourceWorlds = source.worldMatrices().map(matrix =>
    conversion ? multiplyMat4(conversion, matrix) : [...matrix] as unknown as Mat4);
  // World matrices of the target as they are rebuilt, parents before children.
  const worlds: Mat4[] = new Array(target.bones.length);
  // Carry hip offsets through descendants when copying translations. Otherwise
  // each child's absolute source position cancels its parent's hip adjustment.
  const shifts: (Vec3 | undefined)[] = [];
  for (let index = 0; index < target.bones.length; index += 1) {
    const bone = target.bones[index]!;
    const parentWorld = bone.parentIndex >= 0 ? worlds[bone.parentIndex]! : undefined;
    const shift = shifts[bone.parentIndex];
    shifts[index] = shift;
    const name = sourceName(bone, options);
    const from = name === undefined ? -1 : source.getBoneIndex(name);
    if (from < 0) {
      // No match: the bone keeps its local transform and follows its parent.
      const local = composeMat4(bone.translation, bone.rotation, bone.scale);
      worlds[index] = parentWorld ? multiplyMat4(parentWorld, local) : local;
      continue;
    }
    const sourceWorld = sourceWorlds[from]!;
    const pose = decomposeAffineMat4(sourceWorld);
    let rotation = pose.rotation;
    const offset = options.localOffsets?.[bone.name];
    if (offset !== undefined) rotation = quatMultiply(rotation, offset);
    let position: Vec3 = [sourceWorld[12], sourceWorld[13], sourceWorld[14]];
    if (name === hip) {
      const origin = position;
      position = [
        position[0] * scale * influence[0] + (options.hipPosition?.[0] ?? 0) * scale,
        position[1] * scale * influence[1] + (options.hipPosition?.[1] ?? 0) * scale,
        position[2] * scale * influence[2] + (options.hipPosition?.[2] ?? 0) * scale
      ];
      shifts[index] = [position[0] - origin[0], position[1] - origin[1], position[2] - origin[2]];
    } else if (shift) {
      position = [position[0] + shift[0], position[1] + shift[1], position[2] + shift[2]];
    }
    // The source bone's orientation without its scale, at the source bone's position.
    const world = composeMat4(position, rotation, [1, 1, 1]);
    worlds[index] = world;
    let local = world;
    if (parentWorld) {
      const inverse = invertAffineMat4(parentWorld);
      if (!inverse) throw new Error(`retargetPose: the parent of bone ${bone.name} has a singular world matrix.`);
      local = multiplyMat4(inverse, world);
    }
    const parts = decomposeAffineMat4(local);
    // NodeSkeleton exposes live mutable TRS arrays. Saving and restoring the
    // old array reference would retain the new translation as well.
    if (!preserve || name === hip) bone.translation = parts.translation;
    bone.rotation = parts.rotation;
    bone.scale = parts.scale;
  }
}

/**
 * Puts a skeleton in the pose a clip has at `time`. Tracks are matched to bones by name:
 * `"<bone>.translation"`, `"<bone>.rotation"` and `"<bone>.scale"` (also `position` and
 * `quaternion`). Returns the number of tracks that found a bone.
 *
 * @example
 * import { AnimationClip, QuaternionKeyframeTrack, Skeleton, poseSkeletonFromClip } from "@aura3d/engine/animation";
 *
 * const skeleton = new Skeleton([{ name: "arm", parentIndex: -1 }]);
 * const clip = new AnimationClip({ name: "raise", tracks: [
 *   QuaternionKeyframeTrack("arm.rotation", [0, 1], [0, 0, 0, 1, 0, 0, 0.7071, 0.7071])
 * ] });
 * poseSkeletonFromClip(skeleton, clip, 0.5); // the arm is half-way up
 */
export function poseSkeletonFromClip(skeleton: Skeleton, clip: AnimationClip, time: number): number {
  let applied = 0;
  for (const track of clip.tracks) {
    const dot = track.target.lastIndexOf(".");
    if (dot <= 0) continue;
    const bone = skeleton.getBoneByName(track.target.slice(0, dot));
    if (!bone) continue;
    const property = track.target.slice(dot + 1);
    const value = track.sample(time);
    if ((property === "translation" || property === "position") && track.valueType === "vector3") bone.translation = value as Vec3;
    else if ((property === "rotation" || property === "quaternion") && track.valueType === "quaternion") bone.rotation = value as Quat;
    else if (property === "scale" && track.valueType === "vector3") bone.scale = value as Vec3;
    else continue;
    applied += 1;
  }
  return applied;
}

/**
 * Converts a clip made for one skeleton into a clip for another with different proportions. The
 * clip is sampled at `fps`, each sample is carried over with `retargetPose`, and the result holds
 * one rotation track per matched target bone plus a translation track for the hip. Neither
 * skeleton is changed: the target's pose at the time of the call is the pose its unmatched bones
 * and its bone lengths are taken from.
 *
 * @example
 * import { AnimationClip, Skeleton, retargetClip } from "@aura3d/engine/animation";
 *
 * declare const soldier: Skeleton;
 * declare const robot: Skeleton;
 * declare const walk: AnimationClip;
 * const robotWalk = retargetClip(robot, soldier, walk, {
 *   names: { Hips: "mixamorig:Hips", LeftUpLeg: "mixamorig:LeftUpLeg" },
 *   hip: "mixamorig:Hips",
 *   scale: 0.01,
 *   fps: 30
 * });
 */
export function retargetClip(targetRig: RetargetRig, sourceRig: RetargetRig, clip: AnimationClip, options: RetargetClipOptions = {}): AnimationClip {
  const target = skeletonOf(targetRig), source = skeletonOf(sourceRig);
  options = parentTransforms(targetRig, sourceRig, options);
  const hip = options.hip ?? "hip";
  const duration = clip.duration;
  const fps = options.fps ?? (duration > 0 ? Math.max(...clip.tracks.map(track => track.keyframes.length), 2) / duration : 30);
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("retargetClip: fps must be a positive number.");
  const frames = Math.max(2, Math.round(duration * fps));
  const delta = duration > 0 ? duration / (frames - 1) : 0;
  let startTime = 0, count = frames;
  if (options.trim !== undefined) {
    // The kept part starts exactly at trim[0] and is sampled at the same step as the whole clip.
    if (!options.trim.every(Number.isFinite)) throw new Error("retargetClip: trim must contain finite times.");
    startTime = Math.max(0, options.trim[0]);
    count = Math.min(Math.round(options.trim[1] * fps), frames) - Math.max(0, Math.round(options.trim[0] * fps));
    if (count < 1) throw new Error("retargetClip: trim leaves no frame.");
  }
  const sourcePose = source.clone();
  const targetPose = target.clone();
  const rest = targetPose.bones.map(bone => ({ translation: bone.translation, rotation: bone.rotation, scale: bone.scale }));
  const matched = targetPose.bones.map(bone => {
    const name = sourceName(bone, options);
    return name !== undefined && source.getBoneIndex(name) >= 0 ? name : undefined;
  });
  const rotations: Keyframe<Quat>[][] = targetPose.bones.map(() => []);
  const positions: Keyframe<Vec3>[][] = targetPose.bones.map(() => []);
  let firstHip: Vec3 | undefined;
  for (let frame = 0; frame < count; frame += 1) {
    const time = frame * delta;
    poseSkeletonFromClip(sourcePose, clip, Math.min(duration, startTime + time));
    targetPose.bones.forEach((bone, index) => {
      bone.translation = rest[index]!.translation;
      bone.rotation = rest[index]!.rotation;
      bone.scale = rest[index]!.scale;
    });
    retargetPose(targetPose, sourcePose, options);
    targetPose.bones.forEach((bone, index) => {
      const name = matched[index];
      if (name === undefined) return;
      if (name === hip || options.preserveBonePositions === false) {
        let position = bone.translation;
        if (name === hip && options.useFirstFramePosition) {
          firstHip ??= position;
          position = [position[0] - firstHip[0], position[1] - firstHip[1], position[2] - firstHip[2]];
        }
        positions[index]!.push({ time, value: position });
      }
      // Keep neighbouring samples on the same side of the quaternion sphere.
      let rotation = bone.rotation;
      const previous = rotations[index]!.at(-1)?.value;
      if (previous && previous[0] * rotation[0] + previous[1] * rotation[1] + previous[2] * rotation[2] + previous[3] * rotation[3] < 0) {
        rotation = [-rotation[0], -rotation[1], -rotation[2], -rotation[3]];
      }
      rotations[index]!.push({ time, value: rotation });
    });
  }
  const tracks: AnimationTrack[] = [];
  targetPose.bones.forEach((bone, index) => {
    if (positions[index]!.length > 0) tracks.push(new AnimationTrack<Vec3>({ target: `${bone.name}.translation`, valueType: "vector3", keyframes: dropRepeatedTimes(positions[index]!) }));
    if (rotations[index]!.length > 0) tracks.push(new AnimationTrack<Quat>({ target: `${bone.name}.rotation`, valueType: "quaternion", keyframes: dropRepeatedTimes(rotations[index]!) }));
  });
  return new AnimationClip({ name: clip.name, duration: (count - 1) * delta, tracks });
}

/** A clip of zero length samples every frame at time 0; a track needs strictly increasing times. */
function dropRepeatedTimes<T extends Vec3 | Quat>(keys: Keyframe<T>[]): Keyframe<T>[] {
  return keys.filter((key, index) => index === 0 || key.time > keys[index - 1]!.time);
}

/**
 * A node of a hierarchy that may carry a skeleton: either a `Skeleton`, or an object whose
 * `bones` are nodes of the same hierarchy.
 *
 * @example
 * import { Skeleton, type SkinnedHierarchyNode } from "@aura3d/engine/animation";
 *
 * const body: SkinnedHierarchyNode = { name: "body", skeleton: new Skeleton([{ name: "root", parentIndex: -1 }]) };
 * const character: SkinnedHierarchyNode = { name: "character", children: [body] };
 */
export interface SkinnedHierarchyNode {
  readonly name?: string;
  readonly children?: readonly SkinnedHierarchyNode[];
  skeleton?: Skeleton | { bones: readonly SkinnedHierarchyNode[] } | undefined;
  clone?(recursive?: boolean): SkinnedHierarchyNode;
}

/**
 * Visits two hierarchies of the same shape together: `callback(a, b)` for the roots, then for
 * each pair of children in order. Use it to pair every node of a hierarchy with its clone.
 *
 * @example
 * import { parallelTraverse } from "@aura3d/engine/animation";
 *
 * const original = { name: "arm", children: [{ name: "hand" }] };
 * const copy = { name: "arm copy", children: [{ name: "hand copy" }] };
 * parallelTraverse(original, copy, (a, b) => console.log(a.name, "->", b.name));
 */
export function parallelTraverse(a: SkinnedHierarchyNode, b: SkinnedHierarchyNode, callback: (a: SkinnedHierarchyNode, b: SkinnedHierarchyNode) => void): void {
  const first = a.children ?? [], second = b.children ?? [];
  if (first.length !== second.length) throw new Error("parallelTraverse: the two hierarchies do not have the same shape.");
  callback(a, b);
  for (let index = 0; index < first.length; index += 1) {
    const other = second[index];
    if (other === undefined) throw new Error("parallelTraverse: the two hierarchies do not have the same shape.");
    parallelTraverse(first[index]!, other, callback);
  }
}

/**
 * Clones a hierarchy that contains skinned nodes so that the copy can be posed on its own. Every
 * node of the copy that carried a skeleton gets a skeleton of its own: a `Skeleton` is cloned,
 * and a skeleton whose bones are nodes of the hierarchy points at the copied nodes. Scene nodes
 * (anything with a `clone()` method) are cloned by their own method; plain objects are copied
 * with their own properties.
 *
 * @example
 * import { Skeleton, cloneSkinnedHierarchy } from "@aura3d/engine/animation";
 *
 * const skeleton = new Skeleton([{ name: "root", parentIndex: -1 }, { name: "head", parentIndex: 0, translation: [0, 1, 0] }]);
 * const character = { name: "character", children: [{ name: "body", skeleton }] };
 * const twin = cloneSkinnedHierarchy(character);
 * twin.children[0]!.skeleton.bones[1]!.translation = [0, 2, 0]; // the original's head stays at 1
 */
export function cloneSkinnedHierarchy<T extends SkinnedHierarchyNode>(source: T): T {
  const copy = (typeof source.clone === "function" ? source.clone(true) : clonePlain(source)) as T;
  const copies = new Map<SkinnedHierarchyNode, SkinnedHierarchyNode>();
  parallelTraverse(source, copy, (from, to) => { copies.set(from, to); });
  for (const [from, to] of copies) {
    const skeleton = from.skeleton;
    if (skeleton === undefined || skeleton === null) continue;
    if (skeleton instanceof Skeleton) {
      // A scene node's own clone already made a separate skeleton; a plain copy still shares it.
      if (to.skeleton === skeleton || !(to.skeleton instanceof Skeleton)) to.skeleton = skeleton.clone();
    } else {
      to.skeleton = { ...skeleton, bones: skeleton.bones.map(bone => copies.get(bone) ?? bone) };
    }
  }
  return copy;
}

function clonePlain(node: SkinnedHierarchyNode): SkinnedHierarchyNode {
  const copy = Object.create(Object.getPrototypeOf(node) as object | null) as Record<string, unknown>;
  for (const [key, value] of Object.entries(node)) {
    if (key === "children") copy[key] = (value as readonly SkinnedHierarchyNode[]).map(child => typeof child.clone === "function" ? child.clone(true) : clonePlain(child));
    else if (key === "parent") continue; // the copy's parent is set by whoever attaches it
    else copy[key] = Array.isArray(value) && value.every(entry => typeof entry === "number") ? [...value] : value;
  }
  return copy as SkinnedHierarchyNode;
}

/**
 * Skeleton helpers by name: `SkeletonUtils.clone`, `retarget`, `retargetClip` and
 * `parallelTraverse`.
 *
 * @example
 * import { Skeleton, SkeletonUtils } from "@aura3d/engine/animation";
 *
 * const source = new Skeleton([{ name: "hip", parentIndex: -1, rotation: [0, 0.3, 0, 0.954] }]);
 * const target = new Skeleton([{ name: "hip", parentIndex: -1 }]);
 * SkeletonUtils.retarget(target, source);
 */
export const SkeletonUtils = {
  clone: cloneSkinnedHierarchy,
  retarget: retargetPose,
  retargetClip,
  parallelTraverse
} as const;
