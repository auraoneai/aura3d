/**
 * T3.4 (PRD-06 §7.1/7.2) — `CcdIkConstraint`: cyclic coordinate descent over a
 * named joint chain — each iteration sweeps tip-to-root rotating every joint so
 * the tip's direction toward the target maximally closes. Cone limits per bone
 * (`coneLimitDeg`), hard cap `iterations ≤ 8`, early-out at `tolerance`
 * (default 1 mm).
 *
 * Pose-space like the rest of the lane: the target arrives world-space and is
 * transformed into model space by `invertAffineMat4(modelMatrix)` before the sweep.
 */

import type { PoseBuffer } from "./PoseBuffer.js";
import type { SkeletonBinding } from "./SkeletonBinding.js";
import { invertAffineMat4 } from "../affine.js";
import { Skeleton } from "../Skeleton.js";
import { CcdIkSolver } from "../CcdIkSolver.js";

export interface CcdIkConstraintSpec {
  /** Ordered joint names root→tip. */
  readonly chain: readonly string[];
  /** Optional world-space line sink for joint segments and the tip-to-target error. */
  readonly drawSegment?: (start: Vec3, end: Vec3, kind: "link" | "error") => void;
  /** Max sweep iterations — clamped to 8 (default 8). */
  readonly iterations?: number;
  /** Early-out distance in metres (default 1 mm). */
  readonly tolerance?: number;
  /** Per-bone cone limits (degrees) — caps each joint's per-iteration rotation. */
  readonly coneLimitDeg?: Readonly<Record<string, number>>;
  /** Blend of the solve into the pose (1 = full, 0 = no-op). */
  readonly weight?: number;
  /**
   * Raises the cap on `iterations`. Without it the cap is 8.
   *
   * @example
   * import { type CcdIkConstraintSpec } from "@aura3d/animation/lanes";
   *
   * const spec: CcdIkConstraintSpec = { chain: ["hip", "knee", "foot"], iterations: 20, iterationCap: 20 };
   */
  readonly iterationCap?: number;
  /**
   * Hinge axis per bone name, in the bone's own space: the bone then only turns about this axis,
   * like an elbow or a knee.
   *
   * @example
   * import { type CcdIkConstraintSpec } from "@aura3d/animation/lanes";
   *
   * const spec: CcdIkConstraintSpec = { chain: ["hip", "knee", "foot"], hinges: { knee: [1, 0, 0] } };
   */
  readonly hinges?: Readonly<Record<string, readonly [number, number, number]>>;
  /**
   * Lowest allowed local rotation per bone name, as XYZ Euler angles in radians.
   *
   * @example
   * import { type CcdIkConstraintSpec } from "@aura3d/animation/lanes";
   *
   * const spec: CcdIkConstraintSpec = { chain: ["hip", "knee", "foot"], rotationMin: { knee: [0, 0, 0] }, rotationMax: { knee: [2.4, 0, 0] } };
   */
  readonly rotationMin?: Readonly<Record<string, readonly [number, number, number]>>;
  /**
   * Highest allowed local rotation per bone name, as XYZ Euler angles in radians.
   *
   * @example
   * import { type CcdIkConstraintSpec } from "@aura3d/animation/lanes";
   *
   * const spec: CcdIkConstraintSpec = { chain: ["neck", "head"], rotationMax: { head: [0.5, 1.2, 0.3] } };
   */
  readonly rotationMax?: Readonly<Record<string, readonly [number, number, number]>>;
}

type Vec3 = readonly [number, number, number];
function jointIndex(skeleton: SkeletonBinding, name: string): number {
  const indices = skeleton.jointIndicesByName.get(name);
  if (!indices || indices.length === 0) throw new Error(`CcdIkConstraint: unknown bone "${name}".`);
  return indices[0]!;
}

export interface CcdIkResult {
  readonly iterations: number;
  readonly tipError: number;
  readonly reached: boolean;
}

/**
 * Evaluate a CCD chain: sweeps `spec.chain` tip→root up to `iterations` times,
 * rotating each joint by the minimal arc that pulls the tip toward `target`,
 * cone-capped per bone. Writes local rotations back into `pose`.
 */
export function solveCcdIk(
  pose: PoseBuffer,
  skeleton: SkeletonBinding,
  modelMatrix: Float32Array | readonly number[],
  spec: CcdIkConstraintSpec,
  target: Vec3
): CcdIkResult {
  const weight = spec.weight ?? 1;
  if (spec.chain.length === 0) return { iterations: 0, tipError: Infinity, reached: false };
  const maxIterations = weight <= 0 ? 0 : Math.min(spec.iterationCap ?? 8, spec.iterations ?? 8);
  const tolerance = spec.tolerance ?? 0.001;

  const inverse = invertAffineMat4(modelMatrix);
  if (!inverse) throw new Error("CcdIkConstraint: singular model matrix.");
  const transform = (m: ArrayLike<number>, [x, y, z]: Vec3): Vec3 => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
  ];
  // glTF joint order is arbitrary. Build only the effector ancestry in parent-first order.
  const joints = spec.chain.map(name => jointIndex(skeleton, name));
  const ancestors: number[] = [];
  const seen = new Set<number>();
  for (let j = joints.at(-1)!; j >= 0; j = skeleton.parentIndices[j] ?? -1) {
    if (seen.has(j) || j >= skeleton.boneCount) throw new Error("Invalid CCD ancestry.");
    seen.add(j);
    ancestors.push(j);
  }
  ancestors.reverse();
  const rig = new Skeleton(ancestors.map((j, i) => ({
    name: skeleton.jointNames[j] || String(j), parentIndex: i - 1,
    translation: [pose.positions[j * 3]!, pose.positions[j * 3 + 1]!, pose.positions[j * 3 + 2]!],
    rotation: [pose.rotations[j * 4]!, pose.rotations[j * 4 + 1]!, pose.rotations[j * 4 + 2]!, pose.rotations[j * 4 + 3]!],
    scale: [pose.scales[j * 3]!, pose.scales[j * 3 + 1]!, pose.scales[j * 3 + 2]!]
  })));
  const links = joints.slice(0, -1).map((j, i) => {
    const name = spec.chain[i]!;
    const cone = spec.coneLimitDeg?.[name];
    return {
      bone: ancestors.indexOf(j), hinge: spec.hinges?.[name],
      rotationMin: spec.rotationMin?.[name], rotationMax: spec.rotationMax?.[name],
      maxAngle: cone === undefined ? undefined : cone * Math.PI / 180
    };
  }).reverse();
  const effector = ancestors.length - 1;
  const solver = new CcdIkSolver(rig, links.length ? [{
    effector, target: transform(inverse, target), links, iterations: maxIterations, tolerance, distanceMatrix: modelMatrix
  }] : []);
  const iterations = solver.update(weight)[0]?.iterations ?? 0;
  for (const { bone } of links) {
    const offset = ancestors[bone]! * 4;
    if (weight > 0) pose.rotations.set(rig.bones[bone]!.rotation, offset);
    // Draw the quantized pose consumed by the actor, including paused poses.
    rig.bones[bone]!.rotation = [pose.rotations[offset]!, pose.rotations[offset + 1]!, pose.rotations[offset + 2]!, pose.rotations[offset + 3]!];
  }
  const tip = transform(modelMatrix, rig.boneWorldPositions()[effector]!);
  const tipError = Math.hypot(tip[0] - target[0], tip[1] - target[1], tip[2] - target[2]);
  if (spec.drawSegment) {
    const { segments } = solver.describe();
    for (const [a, b] of segments.slice(0, links.length)) spec.drawSegment(transform(modelMatrix, a), transform(modelMatrix, b), "link");
    spec.drawSegment(tip, target, "error");
  }
  return { iterations, tipError, reached: tipError <= tolerance };
}
