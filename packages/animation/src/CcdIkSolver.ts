import type { Quat, Vec3 } from "./Keyframe.js";
import { invertAffineMat4 } from "./affine.js";
import type { Skeleton } from "./Skeleton.js";

/**
 * One joint of an IK chain and the limits on how it may turn.
 *
 * @example
 * import { type CcdIkLink } from "@aura3d/engine/animation";
 *
 * const elbow: CcdIkLink = { bone: "forearm", hinge: [1, 0, 0], rotationMin: [0, 0, 0], rotationMax: [2.4, 0, 0] };
 */
export interface CcdIkLink {
  /** The bone to rotate, by name or by index in `skeleton.bones`. */
  readonly bone: string | number;
  /** `false` stops the solver at this link: it and the links after it are left alone. */
  readonly enabled?: boolean;
  /** Per-link cap in radians for a single sweep. */
  readonly maxAngle?: number;
  /**
   * Axis in the bone's own space. The bone then only turns about this axis, like an elbow or a
   * knee: after each step its rotation keeps its angle and takes this axis.
   */
  readonly hinge?: Vec3;
  /** Lowest allowed rotation as XYZ Euler angles in radians, in the bone's local space. */
  readonly rotationMin?: Vec3;
  /** Highest allowed rotation as XYZ Euler angles in radians, in the bone's local space. */
  readonly rotationMax?: Vec3;
}

/**
 * One IK chain: the bone that should reach the target, the target, and the joints that may turn.
 *
 * @example
 * import { type CcdIkChain } from "@aura3d/engine/animation";
 *
 * const arm: CcdIkChain = {
 *   effector: "hand",
 *   target: [0.4, 1.2, 0.3],
 *   links: [{ bone: "forearm" }, { bone: "upperArm" }],
 *   iterations: 10
 * };
 */
export interface CcdIkChain {
  /** The bone whose origin is pulled to the target, by name or index. */
  readonly effector: string | number;
  /**
   * Where the effector should go: a bone of the same skeleton (by name or index), or a point in
   * the skeleton's own space, the space `skeleton.boneWorldPositions()` reports. Assign a new
   * point to move the target between updates.
   */
  target: string | number | Vec3;
  /** The joints that may turn, ordered from the one nearest the effector towards the root. */
  readonly links: readonly CcdIkLink[];
  /** Passes over the links per update. Default 1. */
  readonly iterations?: number;
  /** Smallest turn of one joint in one pass, in radians. A smaller turn is raised to it. */
  readonly minAngle?: number;
  /** Largest turn of one joint in one pass, in radians. A larger turn is cut to it. */
  readonly maxAngle?: number;
  /** How much of the solved pose to apply: 0 keeps the pose from before the update, 1 applies it fully. */
  readonly blendFactor?: number;
  /** Optional affine transform for measuring error and tolerance in world units. */
  readonly distanceMatrix?: ArrayLike<number>;
  /** The solver stops early once the effector is this close to the target. Default 0.00001. */
  readonly tolerance?: number;
}

/**
 * What one chain did during an update.
 *
 * @example
 * import { CcdIkSolver } from "@aura3d/engine/animation";
 *
 * declare const solver: CcdIkSolver;
 * const [result] = solver.update();
 * if (!result.reached) console.log(`hand is ${result.distance} away`);
 */
export interface CcdIkChainResult {
  /** Passes over the links that were run. */
  readonly iterations: number;
  /** Distance from the effector to the target after the update. */
  readonly distance: number;
  /** True when `distance` is within the chain's tolerance. */
  readonly reached: boolean;
}

const quatMultiply = (a: Quat, b: Quat): Quat => [
  a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
  a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
  a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];

const quatNormalize = (q: Quat): Quat => {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  return length <= 1e-12 ? [0, 0, 0, 1] : [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
};

function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let wa = 1 - t, wb = t;
  if (cos < 0.9995) {
    const theta = Math.acos(cos);
    const sin = Math.sin(theta);
    wa = Math.sin((1 - t) * theta) / sin;
    wb = Math.sin(t * theta) / sin;
  }
  return quatNormalize([a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb]);
}

/**
 * XYZ Euler angles (radians) of a unit quaternion: the rotation is X first, then Y, then Z about
 * the object's own axes. Used by the IK solver for `rotationMin` and `rotationMax`.
 *
 * @example
 * import { quatToEulerXYZ } from "@aura3d/engine/animation";
 *
 * quatToEulerXYZ([0, 0, Math.SQRT1_2, Math.SQRT1_2]); // [0, 0, Math.PI / 2]
 */
export function quatToEulerXYZ(q: Quat): Vec3 {
  const [x, y, z, w] = q;
  // Rotation matrix entries, row then column.
  const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w), m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w), m33 = 1 - 2 * (x * x + y * y);
  const ey = Math.asin(Math.max(-1, Math.min(1, m13)));
  if (Math.abs(m13) < 0.9999999) return [Math.atan2(-m23, m33), ey, Math.atan2(-m12, m11)];
  return [Math.atan2(m32, m22), ey, 0];
}

/**
 * The unit quaternion of XYZ Euler angles in radians (the inverse of `quatToEulerXYZ`).
 *
 * @example
 * import { eulerXYZToQuat } from "@aura3d/engine/animation";
 *
 * eulerXYZToQuat([0, 0, Math.PI / 2]); // [0, 0, 0.7071, 0.7071]
 */
export function eulerXYZToQuat(euler: Vec3): Quat {
  const c1 = Math.cos(euler[0] / 2), c2 = Math.cos(euler[1] / 2), c3 = Math.cos(euler[2] / 2);
  const s1 = Math.sin(euler[0] / 2), s2 = Math.sin(euler[1] / 2), s3 = Math.sin(euler[2] / 2);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3
  ];
}

/**
 * Makes `hinge` the axis of a rotation and keeps how far it turns, turning the way the rotation
 * leaned. This is the hinge limit of an IK link: an elbow or a knee keeps its full bend and only
 * loses the sideways part. `hinge` is in the bone's own space and need not be unit length.
 *
 * @example
 * import { limitToHinge } from "@aura3d/engine/animation";
 *
 * // A quarter turn about a tilted axis becomes a quarter turn about Z.
 * limitToHinge([0.5, 0, -0.5, Math.SQRT1_2], [0, 0, 1]); // [0, 0, -0.7071, 0.7071]
 */
export function limitToHinge(rotation: Quat, hinge: Vec3): Quat {
  const axis = normalize(hinge);
  if (axis === undefined) return rotation;
  const cosHalf = Math.max(-1, Math.min(1, rotation[3]));
  const along = rotation[0] * axis[0] + rotation[1] * axis[1] + rotation[2] * axis[2];
  const sinHalf = (along < 0 ? -1 : 1) * Math.sqrt(1 - cosHalf * cosHalf);
  return [axis[0] * sinHalf, axis[1] * sinHalf, axis[2] * sinHalf, cosHalf];
}

/**
 * Clamps a rotation to a range of XYZ Euler angles in radians. With both limits given, each angle
 * is first brought within half a turn of the middle of its range, so a range that crosses plus or
 * minus PI (for example 2.8 to 3.6) clamps to the nearer limit.
 *
 * @example
 * import { clampEulerXYZ } from "@aura3d/engine/animation";
 *
 * // A quarter turn about Z limited to 45 degrees either way becomes 45 degrees.
 * clampEulerXYZ([0, 0, Math.SQRT1_2, Math.SQRT1_2], [0, 0, -Math.PI / 4], [0, 0, Math.PI / 4]);
 */
export function clampEulerXYZ(rotation: Quat, min: Vec3 | undefined, max: Vec3 | undefined): Quat {
  const euler = quatToEulerXYZ(rotation);
  const clampAxis = (axisIndex: 0 | 1 | 2): number => {
    let angle = euler[axisIndex];
    const low = min?.[axisIndex], high = max?.[axisIndex];
    if (low !== undefined && high !== undefined) {
      const centre = (low + high) / 2;
      const turn = 2 * Math.PI;
      angle = centre + ((((angle - centre + Math.PI) % turn) + turn) % turn) - Math.PI;
    }
    if (low !== undefined) angle = Math.max(low, angle);
    if (high !== undefined) angle = Math.min(high, angle);
    return angle;
  };
  return eulerXYZToQuat([clampAxis(0), clampAxis(1), clampAxis(2)]);
}

/**
 * Inverse kinematics by cyclic coordinate descent: each pass visits the links of a chain from the
 * effector towards the root and turns each joint so the effector swings towards the target. Joints
 * can be limited to a hinge axis and to a range of Euler angles, turns per pass can be capped, and
 * the result can be blended with the pose from before the update. Bone lengths never change: only
 * `bone.rotation` of the links is written.
 *
 * Positions are in the skeleton's own space. To aim at a point in world space, first transform it
 * by the inverse of the world matrix of the object that carries the skeleton.
 *
 * @example
 * import { CcdIkSolver, Skeleton } from "@aura3d/engine/animation";
 *
 * const skeleton = new Skeleton([
 *   { name: "upperArm", parentIndex: -1 },
 *   { name: "forearm", parentIndex: 0, translation: [0, 1, 0] },
 *   { name: "hand", parentIndex: 1, translation: [0, 1, 0] }
 * ]);
 * const solver = new CcdIkSolver(skeleton, [{
 *   effector: "hand",
 *   target: [1, 1, 0],
 *   links: [{ bone: "forearm" }, { bone: "upperArm" }],
 *   iterations: 20
 * }]);
 * const [result] = solver.update(); // result.reached === true, the hand is at [1, 1, 0]
 */
export class CcdIkSolver {
  /**
   * The chains this solver updates. Assign `chain.target` to move a target.
   *
   * @example
   * import { CcdIkSolver } from "@aura3d/engine/animation";
   *
   * declare const solver: CcdIkSolver;
   * solver.chains[0]!.target = [0.2, 1.5, 0];
   */
  readonly chains: readonly CcdIkChain[];
  private readonly skeleton: Skeleton;

  /** Checks that every bone a chain names exists and that each chain has at least one link. */
  constructor(skeleton: Skeleton, chains: readonly CcdIkChain[]) {
    this.skeleton = skeleton;
    this.chains = chains;
    for (const chain of chains) {
      this.boneIndex(chain.effector, "effector");
      if (typeof chain.target === "string" || typeof chain.target === "number") this.boneIndex(chain.target, "target");
      if (chain.links.length === 0) throw new Error("CcdIkSolver: a chain needs at least one link.");
      const effector = this.boneIndex(chain.effector, "effector");
      for (const link of chain.links) {
        const index = this.boneIndex(link.bone, "link");
        if (!this.isAncestor(index, effector)) {
          throw new Error(`CcdIkSolver: link "${String(link.bone)}" is not an ancestor of effector "${String(chain.effector)}".`);
        }
      }
    }
  }

  /**
   * Solves every chain once. `blendFactor` applies to chains that do not set their own.
   *
   * @example
   * import { CcdIkSolver } from "@aura3d/engine/animation";
   *
   * declare const solver: CcdIkSolver;
   * const results = solver.update();      // full strength
   * solver.update(0.5);                   // half-way between the current pose and the solved one
   */
  update(blendFactor = 1): CcdIkChainResult[] {
    return this.chains.map(chain => this.updateOne(chain, blendFactor));
  }

  /**
   * Solves one chain. `blendFactor` is used when the chain does not set its own.
   *
   * @example
   * import { CcdIkSolver } from "@aura3d/engine/animation";
   *
   * declare const solver: CcdIkSolver;
   * const result = solver.updateOne(solver.chains[0]!);
   */
  updateOne(chain: CcdIkChain, blendFactor = 1): CcdIkChainResult {
    const bones = this.skeleton.bones;
    const effector = this.boneIndex(chain.effector, "effector");
    const blend = Math.max(0, Math.min(1, chain.blendFactor ?? blendFactor));
    const tolerance = chain.tolerance ?? 1e-5;
    const iterations = Math.max(0, Math.floor(chain.iterations ?? 1));
    const links = chain.links.map(link => ({ link, index: this.boneIndex(link.bone, "link") }));
    const initial = blend < 1 ? links.map(({ index }) => [...bones[index]!.rotation] as unknown as Quat) : undefined;
    const target = this.targetPosition(chain);

    if (blend === 0) {
      const distance = this.distanceTo(effector, target, chain.distanceMatrix);
      return { iterations: 0, distance, reached: distance <= tolerance };
    }

    // Even a collinear target can arrive with an out-of-range animated pose.
    // Enforce active limits before the first early-out or zero-angle sweep.
    if (iterations > 0) {
      for (const { link, index } of links) {
        if (link.enabled === false) break;
        if (link.hinge || link.rotationMin || link.rotationMax) {
          bones[index]!.rotation = constrainRotation(quatNormalize(bones[index]!.rotation), link);
        }
      }
    }
    let passes = 0;
    for (let pass = 0; pass < iterations; pass += 1) {
      if (this.distanceTo(effector, target, chain.distanceMatrix) <= tolerance) break;
      passes += 1;
      let rotated = false;
      for (const { link, index } of links) {
        if (link.enabled === false) break;
        const worlds = this.skeleton.worldMatricesBuffer();
        const o = index * 16;
        // Undo the full parent affine transform, including reflections and shear.
        // Multiplying by the link scale cancels its own inverse scale so the
        // delta applies in the link's rotation frame before local scaling.
        const inverse = invertAffineMat4(worlds, o);
        if (!inverse) continue;
        const scale = bones[index]!.scale;
        const direction = ([x, y, z]: Vec3) => normalize([
          scale[0] * (inverse[0] * x + inverse[4] * y + inverse[8] * z),
          scale[1] * (inverse[1] * x + inverse[5] * y + inverse[9] * z),
          scale[2] * (inverse[2] * x + inverse[6] * y + inverse[10] * z)
        ]);
        const origin: Vec3 = [worlds[o + 12]!, worlds[o + 13]!, worlds[o + 14]!];
        const e = effector * 16;
        const toEffector: Vec3 = [worlds[e + 12]! - origin[0], worlds[e + 13]! - origin[1], worlds[e + 14]! - origin[2]];
        const toTarget: Vec3 = [target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]];
        // Both directions in the link's own frame, so the turn can be appended to its local rotation.
        const a = direction(toEffector);
        const b = direction(toTarget);
        if (a === undefined || b === undefined) continue;
        let angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
        if (angle < 1e-5) continue;
        if (chain.minAngle !== undefined && angle < chain.minAngle) angle = chain.minAngle;
        if (chain.maxAngle !== undefined && angle > chain.maxAngle) angle = chain.maxAngle;
        if (link.maxAngle !== undefined) angle = Math.min(angle, link.maxAngle);
        const axis = normalize(cross(a, b)) ?? (dot(a, b) < 0
          ? normalize(link.hinge ?? cross(a, Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]))
          : undefined);
        if (axis === undefined) continue;
        const half = angle / 2, s = Math.sin(half);
        const bone = bones[index]!;
        const rotation = quatMultiply(quatNormalize(bone.rotation), [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)]);
        bone.rotation = constrainRotation(rotation, link);
        rotated = true;
      }
      if (!rotated) break;
    }

    if (initial !== undefined) {
      links.forEach(({ index }, at) => {
        bones[index]!.rotation = quatSlerp(initial[at]!, quatNormalize(bones[index]!.rotation), blend);
      });
    }
    const distance = this.distanceTo(effector, target, chain.distanceMatrix);
    return { iterations: passes, distance, reached: distance <= tolerance };
  }

  /**
   * Line segments and joint points for drawing the chains: one segment per bone from each link to
   * the next joint towards the effector, the effector and target positions, and a segment from the
   * effector to the target. Positions are in the skeleton's own space. Feed `segments` to a line
   * node and the points to markers to see what the solver is doing.
   *
   * @example
   * import { CcdIkSolver } from "@aura3d/engine/animation";
   *
   * declare const solver: CcdIkSolver;
   * const { segments, effectors, targets } = solver.describe();
   */
  describe(): { readonly segments: readonly (readonly [Vec3, Vec3])[]; readonly links: readonly Vec3[]; readonly effectors: readonly Vec3[]; readonly targets: readonly Vec3[] } {
    const worlds = this.skeleton.worldMatricesBuffer();
    const at = (index: number): Vec3 => [worlds[index * 16 + 12]!, worlds[index * 16 + 13]!, worlds[index * 16 + 14]!];
    const segments: (readonly [Vec3, Vec3])[] = [];
    const links: Vec3[] = [], effectors: Vec3[] = [], targets: Vec3[] = [];
    for (const chain of this.chains) {
      const effector = at(this.boneIndex(chain.effector, "effector"));
      const target = this.targetPosition(chain);
      let previous = effector;
      for (const link of chain.links) {
        const position = at(this.boneIndex(link.bone, "link"));
        segments.push([position, previous]);
        links.push(position);
        previous = position;
      }
      segments.push([effector, target]);
      effectors.push(effector);
      targets.push(target);
    }
    return { segments, links, effectors, targets };
  }

  private targetPosition(chain: CcdIkChain): Vec3 {
    if (typeof chain.target !== "string" && typeof chain.target !== "number") return chain.target;
    const index = this.boneIndex(chain.target, "target");
    const worlds = this.skeleton.worldMatricesBuffer();
    return [worlds[index * 16 + 12]!, worlds[index * 16 + 13]!, worlds[index * 16 + 14]!];
  }

  private distanceTo(bone: number, target: Vec3, matrix?: ArrayLike<number>): number {
    const worlds = this.skeleton.worldMatricesBuffer();
    const x = worlds[bone * 16 + 12]! - target[0], y = worlds[bone * 16 + 13]! - target[1], z = worlds[bone * 16 + 14]! - target[2];
    if (!matrix) return Math.hypot(x, y, z);
    return Math.hypot(
      matrix[0]! * x + matrix[4]! * y + matrix[8]! * z,
      matrix[1]! * x + matrix[5]! * y + matrix[9]! * z,
      matrix[2]! * x + matrix[6]! * y + matrix[10]! * z
    );
  }

  private boneIndex(bone: string | number, role: string): number {
    const index = typeof bone === "number" ? bone : this.skeleton.getBoneIndex(bone);
    if (!Number.isInteger(index) || index < 0 || index >= this.skeleton.bones.length) {
      throw new Error(`CcdIkSolver: ${role} bone "${String(bone)}" is not in the skeleton.`);
    }
    return index;
  }

  private isAncestor(ancestor: number, bone: number): boolean {
    for (let current = this.skeleton.bones[bone]!.parentIndex; current >= 0; current = this.skeleton.bones[current]!.parentIndex) {
      if (current === ancestor) return true;
    }
    return false;
  }
}

function constrainRotation(rotation: Quat, link: CcdIkLink): Quat {
  const hinged = link.hinge ? limitToHinge(rotation, link.hinge) : rotation;
  return link.rotationMin || link.rotationMax ? clampEulerXYZ(hinged, link.rotationMin, link.rotationMax) : hinged;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (v: Vec3): Vec3 | undefined => {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length <= 1e-12 ? undefined : [v[0] / length, v[1] / length, v[2] / length];
};

/**
 * One retained line helper for one actor constraint. Pass drawSegment to the
 * constraint and mount with helpers.live(app, () => debug.lines). The final
 * error segment publishes the entire pose at once. Links are cyan, error red.
 */
export class CcdIkDebugLines {
  private pending: Vec3[] = [];
  private published: Vec3[] = [];
  readonly drawSegment = (a: Vec3, b: Vec3, kind: "link" | "error"): void => {
    this.pending.push(a, b);
    if (kind === "error") {
      this.published = this.pending;
      this.pending = [];
    }
  };

  get lines() {
    const positions: readonly Vec3[] = this.published.length ? this.published : [[0, 0, 0], [0, 0, 0]];
    return {
      kind: "line", line: "segments", positions,
      colors: positions.map((_, index) => index < positions.length - 2 ? "#00e5ff" as const : "#ff4050" as const)
    } as const;
  }
}
