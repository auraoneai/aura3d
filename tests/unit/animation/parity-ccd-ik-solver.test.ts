import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CcdIkSolver, Skeleton, clampEulerXYZ, eulerXYZToQuat, limitToHinge, quatToEulerXYZ,
  type CcdIkChain, type Quat, type Vec3
} from "@aura3d/animation";
import { bindSkeleton, createPoseBuffer, copyPose, solveCcdIk } from "@aura3d/animation/lanes";
import { GLTFLoader, LoadContext } from "../../../packages/assets/src";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** A two-segment arm along +Y: shoulder at the origin, elbow at (0, 1, 0), hand at (0, 2, 0). */
const arm = (root?: Quat, scale?: number): Skeleton => new Skeleton([
  { name: "upper", parentIndex: -1, ...(root ? { rotation: root } : {}), ...(scale ? { scale: [scale, scale, scale] as const } : {}) },
  { name: "fore", parentIndex: 0, translation: [0, 1, 0] },
  { name: "hand", parentIndex: 1, translation: [0, 1, 0] }
]);
const bothLinks = [{ bone: "fore" }, { bone: "upper" }] as const;
const hand = (skeleton: Skeleton): Vec3 => [...skeleton.boneWorldPositions()[2]!] as unknown as Vec3;
const boneLength = (skeleton: Skeleton, from: number, to: number): number => {
  const p = skeleton.boneWorldPositions();
  return Math.hypot(p[to]![0] - p[from]![0], p[to]![1] - p[from]![1], p[to]![2] - p[from]![2]);
};
const expectVec = (actual: ArrayLike<number>, expected: ArrayLike<number>, digits: number): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i], `component ${i}`).toBeCloseTo(expected[i]!, digits);
};
const zAngle = (q: Quat): number => 2 * Math.atan2(q[2], q[3]);

describe("CcdIkSolver: one step by hand", () => {
  it("turns a single joint straight at the target", () => {
    // One bone of length 1 along +Y, target on +X at distance 1: a quarter turn clockwise about Z.
    const skeleton = new Skeleton([{ name: "bone", parentIndex: -1 }, { name: "tip", parentIndex: 0, translation: [0, 1, 0] }]);
    const solver = new CcdIkSolver(skeleton, [{ effector: "tip", target: [1, 0, 0], links: [{ bone: "bone" }] }]);
    const [result] = solver.update();
    expectVec(skeleton.bones[0]!.rotation, [0, 0, -Math.SQRT1_2, Math.SQRT1_2], 12);
    expectVec(skeleton.boneWorldPositions()[1]!, [1, 0, 0], 6);
    expect(result!.reached).toBe(true);
    expect(result!.iterations).toBe(1);
  });

  it("visits the link nearest the effector first, then the next one", () => {
    // Arm along +Y, target (1, 1, 0), one pass.
    // 1. The forearm pivots at the elbow (0, 1, 0): the hand direction is +Y, the target direction
    //    is +X, so it turns -90 degrees about Z and the hand lands on (1, 1, 0).
    // 2. The upper arm pivots at the origin: the hand is already on the target, so it does not turn.
    const skeleton = arm();
    const [result] = new CcdIkSolver(skeleton, [{ effector: "hand", target: [1, 1, 0], links: bothLinks }]).update();
    expectVec(skeleton.bones[1]!.rotation, [0, 0, -Math.SQRT1_2, Math.SQRT1_2], 12);
    expectVec(skeleton.bones[0]!.rotation, [0, 0, 0, 1], 12);
    expectVec(hand(skeleton), [1, 1, 0], 6);
    expect(result!.reached).toBe(true);
  });

  it("gives the second link the angle left over by the first", () => {
    // Arm along +Y, target (2, 0, 0), one pass.
    // 1. Forearm at the elbow (0, 1, 0): hand direction (0, 1), target direction (2, -1) / sqrt 5.
    //    Angle = acos(-1 / sqrt 5) = 116.565 degrees clockwise. Hand = elbow + (2, -1) / sqrt 5.
    // 2. Upper arm at the origin: hand at (0.894427, 0.552786), target on +X.
    //    Angle = atan2(0.552786, 0.894427) = 31.717 degrees clockwise.
    const skeleton = arm();
    new CcdIkSolver(skeleton, [{ effector: "hand", target: [2, 0, 0], links: bothLinks }]).update();
    const elbowTurn = Math.acos(-1 / Math.sqrt(5));
    const shoulderTurn = Math.atan2(1 - 1 / Math.sqrt(5), 2 / Math.sqrt(5));
    expect(zAngle(skeleton.bones[1]!.rotation)).toBeCloseTo(-elbowTurn, 9);
    expect(zAngle(skeleton.bones[0]!.rotation)).toBeCloseTo(-shoulderTurn, 6);
    // The hand is now on the +X axis at the distance it had from the origin: |(0.894427, 0.552786)|.
    expectVec(hand(skeleton), [Math.hypot(2 / Math.sqrt(5), 1 - 1 / Math.sqrt(5)), 0, 0], 6);
  });
});

describe("CcdIkSolver: reaching", () => {
  it("reaches a reachable target within a tolerance in a bounded number of passes", () => {
    const targets: readonly Vec3[] = [[1.2, 0.9, 0.5], [0.4, 1.1, -0.7], [-1, 0.5, 0.3], [0.2, -1.4, 0.6], [0.6, 0.6, 0.6]];
    for (const target of targets) {
      const skeleton = arm();
      const [result] = new CcdIkSolver(skeleton, [{ effector: "hand", target, links: bothLinks, iterations: 40, tolerance: 1e-4 }]).update();
      expect(result!.reached, `target ${target.join(", ")}`).toBe(true);
      expect(result!.distance).toBeLessThanOrEqual(1e-4);
      expect(result!.iterations).toBeLessThanOrEqual(40);
      expectVec(hand(skeleton), target, 3);
      // Only rotations changed: both segments keep their length.
      expect(boneLength(skeleton, 0, 1)).toBeCloseTo(1, 5);
      expect(boneLength(skeleton, 1, 2)).toBeCloseTo(1, 5);
    }
  });

  it("stops as soon as the target is reached and leaves a solved pose alone", () => {
    const skeleton = arm();
    const solver = new CcdIkSolver(skeleton, [{ effector: "hand", target: [1, 1, 0], links: bothLinks, iterations: 30 }]);
    expect(solver.update()[0]!.iterations).toBe(1);
    const solved = skeleton.bones.map(bone => [...bone.rotation]);
    const [again] = solver.update();
    expect(again!.iterations).toBe(0);
    expect(skeleton.bones.map(bone => [...bone.rotation])).toEqual(solved);
  });

  it("stretches straight at an unreachable target and never past full extension", () => {
    // Reach is 2. The target is 3 away on +X.
    const skeleton = arm();
    const solver = new CcdIkSolver(skeleton, [{ effector: "hand", target: [3, 0, 0], links: bothLinks, iterations: 60 }]);
    const [result] = solver.update();
    expect(result!.reached).toBe(false);
    const tip = hand(skeleton);
    expect(Math.hypot(tip[0], tip[1], tip[2])).toBeLessThanOrEqual(2 + 1e-5);
    expect(Math.hypot(tip[0], tip[1], tip[2])).toBeGreaterThan(1.999);
    // Fully extended along the line to the target: 1 short of it.
    expect(result!.distance).toBeCloseTo(1, 3);
    expectVec(tip, [2, 0, 0], 2);
    expect(boneLength(skeleton, 0, 1)).toBeCloseTo(1, 5);
    expect(boneLength(skeleton, 1, 2)).toBeCloseTo(1, 5);
    // More passes do not move it further.
    const before = hand(skeleton);
    solver.update();
    expectVec(hand(skeleton), before, 3);
  });

  it("solves a longer chain and a chain inside a turned, scaled parent", () => {
    const tail = new Skeleton([
      { name: "base", parentIndex: -1, rotation: [0, 0, Math.sin(0.3), Math.cos(0.3)], scale: [2, 2, 2] },
      ...[1, 2, 3, 4, 5, 6].map(i => ({ name: `seg${i}`, parentIndex: i - 1, translation: [0, 0.2, 0] as const }))
    ]);
    const links = [5, 4, 3, 2, 1, 0].map(bone => ({ bone }));
    const target: Vec3 = [0.9, 1.1, 0.6];
    const [result] = new CcdIkSolver(tail, [{ effector: 6, target, links, iterations: 40, tolerance: 1e-4 }]).update();
    expect(result!.reached).toBe(true);
    expectVec(tail.boneWorldPositions()[6]!, target, 3);
    // Segments keep their scaled length 0.4.
    for (let i = 0; i < 6; i++) expect(boneLength(tail, i, i + 1)).toBeCloseTo(0.4, 5);
  });

  it("follows a target bone and a moved target point", () => {
    const skeleton = new Skeleton([
      { name: "upper", parentIndex: -1 },
      { name: "fore", parentIndex: 0, translation: [0, 1, 0] },
      { name: "hand", parentIndex: 1, translation: [0, 1, 0] },
      { name: "goal", parentIndex: -1, translation: [1.1, 0.8, 0.4] }
    ]);
    const chain: CcdIkChain = { effector: "hand", target: "goal", links: bothLinks, iterations: 40, tolerance: 1e-4 };
    const solver = new CcdIkSolver(skeleton, [chain]);
    expect(solver.update()[0]!.reached).toBe(true);
    expectVec(skeleton.boneWorldPositions()[2]!, [1.1, 0.8, 0.4], 3);
    skeleton.bones[3]!.translation = [-0.5, 1.2, 0.9];
    expect(solver.update()[0]!.reached).toBe(true);
    expectVec(skeleton.boneWorldPositions()[2]!, [-0.5, 1.2, 0.9], 3);
    chain.target = [0.3, 0.3, 1.5];
    expect(solver.update()[0]!.reached).toBe(true);
    expectVec(skeleton.boneWorldPositions()[2]!, [0.3, 0.3, 1.5], 3);
  });
});

describe("CcdIkSolver: joint limits", () => {
  it("keeps a hinge joint on its axis", () => {
    // The elbow may only turn about its own X axis.
    const skeleton = arm();
    const links = [{ bone: "fore", hinge: [1, 0, 0] as const }, { bone: "upper" }];
    const [result] = new CcdIkSolver(skeleton, [{ effector: "hand", target: [1.2, 0.9, 0.5], links, iterations: 40, tolerance: 1e-4 }]).update();
    const elbow = skeleton.bones[1]!.rotation;
    expect(Math.abs(elbow[1])).toBeLessThan(1e-12);
    expect(Math.abs(elbow[2])).toBeLessThan(1e-12);
    expect(Math.abs(elbow[0])).toBeGreaterThan(0.1);
    // The shoulder is free, so the hand still gets there.
    expect(result!.reached).toBe(true);
    expectVec(hand(skeleton), [1.2, 0.9, 0.5], 3);
  });

  it("keeps Euler angles inside rotationMin and rotationMax", () => {
    const limit = 0.3;
    const skeleton = arm();
    const links = [{ bone: "fore", rotationMin: [-limit, -limit, -limit] as const, rotationMax: [limit, limit, limit] as const }, { bone: "upper" }];
    new CcdIkSolver(skeleton, [{ effector: "hand", target: [1.2, 0.9, 0.5], links, iterations: 30 }]).update();
    const euler = quatToEulerXYZ(skeleton.bones[1]!.rotation);
    for (const angle of euler) expect(Math.abs(angle)).toBeLessThanOrEqual(limit + 1e-9);
    // The free arm bends the elbow by about 98 degrees for this target, so the limit is active.
    const free = arm();
    new CcdIkSolver(free, [{ effector: "hand", target: [1.2, 0.9, 0.5], links: bothLinks, iterations: 30 }]).update();
    expect(2 * Math.acos(Math.min(1, Math.abs(free.bones[1]!.rotation[3])))).toBeGreaterThan(1);
  });

  it("makes a target out of reach of the limited joints unreachable, without breaking the limits", () => {
    // Elbow locked straight (all angles 0): the arm is a rigid stick of length 2 and cannot touch
    // a point at distance 1.
    const skeleton = arm();
    const links = [{ bone: "fore", rotationMin: [0, 0, 0] as const, rotationMax: [0, 0, 0] as const }, { bone: "upper" }];
    const [result] = new CcdIkSolver(skeleton, [{ effector: "hand", target: [1, 0, 0], links, iterations: 30 }]).update();
    expect(result!.reached).toBe(false);
    expectVec(skeleton.bones[1]!.rotation, [0, 0, 0, 1], 12);
    expectVec(hand(skeleton), [2, 0, 0], 4); // pointing at the target, 1 beyond it
    expect(result!.distance).toBeCloseTo(1, 4);
  });

  it("clamps a range that crosses plus or minus PI to the nearer limit", () => {
    // Range 2.8 to 3.6 radians about Z (160 to 206 degrees). -170 degrees is the same rotation as
    // 190 degrees (3.3161 radians), which is inside the range, so the rotation is unchanged.
    const turned = eulerXYZToQuat([0, 0, -2.9670597]);
    const inside = clampEulerXYZ(turned, [0, 0, 2.8], [0, 0, 3.6]);
    expect(Math.abs(inside[0] * turned[0] + inside[1] * turned[1] + inside[2] * turned[2] + inside[3] * turned[3])).toBeCloseTo(1, 9);
    expect(zAngle(inside)).toBeCloseTo(2 * Math.PI - 2.9670597, 6);
    // 90 degrees is below the range and nearer its lower end: it becomes 2.8.
    expect(zAngle(clampEulerXYZ(eulerXYZToQuat([0, 0, Math.PI / 2]), [0, 0, 2.8], [0, 0, 3.6]))).toBeCloseTo(2.8, 9);
    // One-sided limits clamp plainly.
    expect(zAngle(clampEulerXYZ(eulerXYZToQuat([0, 0, 1]), undefined, [0, 0, 0.25]))).toBeCloseTo(0.25, 9);
    expect(zAngle(clampEulerXYZ(eulerXYZToQuat([0, 0, -1]), [0, 0, -0.5], undefined))).toBeCloseTo(-0.5, 9);
  });

  it("caps and raises the turn per pass with maxAngle and minAngle", () => {
    // Target (2, 0, 0) needs a 116.6 degree elbow turn; with maxAngle 0.2 one pass turns each joint 0.2.
    const capped = arm();
    new CcdIkSolver(capped, [{ effector: "hand", target: [2, 0, 0], links: bothLinks, maxAngle: 0.2 }]).update();
    expect(zAngle(capped.bones[1]!.rotation)).toBeCloseTo(-0.2, 9);
    expect(zAngle(capped.bones[0]!.rotation)).toBeCloseTo(-0.2, 6);
    // A target nearly in line needs a tiny turn; minAngle 0.3 makes every turn at least 0.3.
    const raised = arm();
    new CcdIkSolver(raised, [{ effector: "hand", target: [0.05, 1.99, 0], links: bothLinks, minAngle: 0.3 }]).update();
    expect(Math.abs(zAngle(raised.bones[1]!.rotation))).toBeCloseTo(0.3, 9);
  });

  it("stops at a disabled link and skips the links after it", () => {
    const skeleton = arm();
    const links = [{ bone: "fore", enabled: false }, { bone: "upper" }];
    const [result] = new CcdIkSolver(skeleton, [{ effector: "hand", target: [1, 1, 0], links, iterations: 5 }]).update();
    expect(skeleton.bones.map(bone => [...bone.rotation])).toEqual([[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]]);
    expect(result!.reached).toBe(false);
  });
});

describe("CcdIkSolver: blending and validation", () => {
  it("blends between the pose before the update and the solved pose", () => {
    // Solved elbow turn for target (1, 1, 0) is -90 degrees about Z; half of it is -45 degrees.
    const half = arm();
    new CcdIkSolver(half, [{ effector: "hand", target: [1, 1, 0], links: bothLinks, blendFactor: 0.5 }]).update();
    expect(zAngle(half.bones[1]!.rotation)).toBeCloseTo(-Math.PI / 4, 9);
    const none = arm();
    new CcdIkSolver(none, [{ effector: "hand", target: [1, 1, 0], links: bothLinks, blendFactor: 0 }]).update();
    expectVec(none.bones[1]!.rotation, [0, 0, 0, 1], 12);
    // The argument of update() applies to chains without their own factor.
    const viaUpdate = arm();
    new CcdIkSolver(viaUpdate, [{ effector: "hand", target: [1, 1, 0], links: bothLinks }]).update(0.5);
    expect(zAngle(viaUpdate.bones[1]!.rotation)).toBeCloseTo(-Math.PI / 4, 9);
  });

  it("solves several chains and updates one on request", () => {
    const skeleton = new Skeleton([
      { name: "root", parentIndex: -1 },
      { name: "leftUpper", parentIndex: 0, translation: [-1, 0, 0] },
      { name: "leftFore", parentIndex: 1, translation: [0, 1, 0] },
      { name: "leftHand", parentIndex: 2, translation: [0, 1, 0] },
      { name: "rightUpper", parentIndex: 0, translation: [1, 0, 0] },
      { name: "rightFore", parentIndex: 4, translation: [0, 1, 0] },
      { name: "rightHand", parentIndex: 5, translation: [0, 1, 0] }
    ]);
    const solver = new CcdIkSolver(skeleton, [
      { effector: "leftHand", target: [-2, 1, 0.5], links: [{ bone: "leftFore" }, { bone: "leftUpper" }], iterations: 40, tolerance: 1e-4 },
      { effector: "rightHand", target: [2.2, 0.6, -0.4], links: [{ bone: "rightFore" }, { bone: "rightUpper" }], iterations: 40, tolerance: 1e-4 }
    ]);
    const only = solver.updateOne(solver.chains[1]!);
    expect(only.reached).toBe(true);
    expectVec(skeleton.boneWorldPositions()[6]!, [2.2, 0.6, -0.4], 3);
    expectVec(skeleton.boneWorldPositions()[3]!, [-1, 2, 0], 6); // the left arm has not moved yet
    const results = solver.update();
    expect(results.map(result => result.reached)).toEqual([true, true]);
    expectVec(skeleton.boneWorldPositions()[3]!, [-2, 1, 0.5], 3);
  });

  it("describes the chains for drawing", () => {
    const skeleton = arm();
    const solver = new CcdIkSolver(skeleton, [{ effector: "hand", target: [1, 1, 0], links: bothLinks }]);
    const before = solver.describe();
    expect(before.effectors).toEqual([[0, 2, 0]]);
    expect(before.targets).toEqual([[1, 1, 0]]);
    expect(before.links).toEqual([[0, 1, 0], [0, 0, 0]]);
    // forearm to hand, upper arm to forearm, hand to target
    expect(before.segments).toEqual([[[0, 1, 0], [0, 2, 0]], [[0, 0, 0], [0, 1, 0]], [[0, 2, 0], [1, 1, 0]]]);
    solver.update();
    expectVec(solver.describe().effectors[0]!, [1, 1, 0], 6);
  });

  it("rejects bones that are missing or not on the effector's chain", () => {
    const skeleton = arm();
    expect(() => new CcdIkSolver(skeleton, [{ effector: "wrist", target: [0, 0, 0], links: bothLinks }])).toThrow(/effector bone "wrist"/);
    expect(() => new CcdIkSolver(skeleton, [{ effector: "hand", target: "goal", links: bothLinks }])).toThrow(/target bone "goal"/);
    expect(() => new CcdIkSolver(skeleton, [{ effector: "hand", target: [0, 0, 0], links: [{ bone: 9 }] }])).toThrow(/link bone "9"/);
    expect(() => new CcdIkSolver(skeleton, [{ effector: "hand", target: [0, 0, 0], links: [] }])).toThrow(/at least one link/);
    expect(() => new CcdIkSolver(skeleton, [{ effector: "fore", target: [0, 0, 0], links: [{ bone: "hand" }] }])).toThrow(/not an ancestor/);
  });
});

describe("IK rotation helpers", () => {
  it("converts between XYZ Euler angles and quaternions", () => {
    expectVec(eulerXYZToQuat([0, 0, Math.PI / 2]), [0, 0, Math.SQRT1_2, Math.SQRT1_2], 12);
    expectVec(eulerXYZToQuat([Math.PI / 2, 0, 0]), [Math.SQRT1_2, 0, 0, Math.SQRT1_2], 12);
    // X then Y then Z about the object's own axes: a quarter turn about X then about Y.
    // q = qx * qy = (s, 0, 0, c)(0, s, 0, c) with s = c = sqrt(1/2): (0.5, 0.5, 0.5, 0.5).
    expectVec(eulerXYZToQuat([Math.PI / 2, Math.PI / 2, 0]), [0.5, 0.5, 0.5, 0.5], 12);
    for (const euler of [[0.3, -0.4, 1.1], [-1.2, 0.9, -2.5], [2.8, 0.1, 0.2]] as const) {
      expectVec(quatToEulerXYZ(eulerXYZToQuat(euler)), euler, 9);
    }
    // Straight up on Y (gimbal lock): the rotation is still reproduced.
    const locked = eulerXYZToQuat([0.4, Math.PI / 2, 0]);
    expectVec(eulerXYZToQuat(quatToEulerXYZ(locked)), locked, 6);
  });

  it("limitToHinge keeps the angle and takes the hinge axis", () => {
    // 90 degrees about the axis (1, 0, -1) / sqrt 2 becomes 90 degrees about -Z.
    expectVec(limitToHinge([0.5, 0, -0.5, Math.SQRT1_2], [0, 0, 1]), [0, 0, -Math.SQRT1_2, Math.SQRT1_2], 12);
    expectVec(limitToHinge([0.5, 0, 0.5, Math.SQRT1_2], [0, 0, 3]), [0, 0, Math.SQRT1_2, Math.SQRT1_2], 12);
    expectVec(limitToHinge([0, 0, 0, 1], [1, 0, 0]), [0, 0, 0, 1], 12);
  });
});

describe("CcdIkSolver compared with three.js r187 CCDIKSolver", () => {
  // Bone rotations and the hand position printed by three.js 0.187.0 for the same arm (bones at
  // (0, 0, 0), (0, 1, 0), (0, 2, 0); the target is a fourth bone) after one solver.update().
  // The skeleton here stores world matrices as 32-bit floats, so agreement is to about 2e-7.
  const reference: Record<string, { upper: readonly number[]; fore: readonly number[]; hand: readonly number[] }> = {
    free3: { upper: [0.047990859, 0, -0.115178061, 0.992184908], fore: [0.252174214, 0, -0.605218113, 0.755062382], hand: [1.146104114, 0.859578085, 0.477543381] },
    free1: { upper: [0.027182619, 0, -0.065238285, 0.997499409], fore: [0.282200842, 0, -0.67728202, 0.679449594], hand: [1.03133197, 0.773498978, 0.429721654] },
    rootTurned: { upper: [0.000885725, 0.000133864, 0.150332855, 0.988635034], fore: [-0.51448842, 0, -0.519785316, 0.682000653], hand: [0.400053713, 1.10014771, -0.700093997] },
    eulerLimits: { upper: [0.107738369, 0.052223388, -0.352574183, 0.928092995], fore: [0.168181911, -0.124019923, -0.168181911, 0.963352868], hand: [1.474334428, 1.105750821, 0.614306012] },
    maxAngle: { upper: [0.076411281, 0, -0.183387075, 0.980066578], fore: [0.076411281, 0, -0.183387075, 0.980066578], hand: [1.021637938, 1.617767703, 0.425682474] },
    minAngle: { upper: [0, 0, 0.149438132, 0.988771078], fore: [0, 0, -0.149438132, 0.988771078], hand: [-0.295520207, 1.955336489, 0] },
    blend: { upper: [0.019238476, 0, -0.046172342, 0.998748214], fore: [0.108513475, 0, -0.260432339, 0.959374704], hand: [0.666979145, 1.777499723, 0.277907977] },
    hinge: { upper: [-0.063643334, 0.293450607, -0.302983979, 0.904453966], fore: [0.655652956, 0, 0, 0.755062382], hand: [1.146104114, 0.859578085, 0.477543381] },
    unreachable: { upper: [0, 0, -0.695883587, 0.718154603], fore: [0, 0, -0.031492067, 0.999504002], hand: [1.999008004, 0, 0] },
    scaled: { upper: [-0.015903617, 0, 0.023855426, 0.999588912], fore: [0.349697923, 0, -0.524546884, 0.776248626], hand: [1.511089864, 2.518483106, 1.007393242] },
    wrapLimits: { upper: [0, 0, 0.246309822, 0.969191143], fore: [0, 0, 0.995929262, -0.090138256], hand: [0.149999124, 0.099999416, 0] }
  };
  const cases: Record<string, { chain: Omit<CcdIkChain, "effector">; root?: Quat; scale?: number }> = {
    free3: { chain: { target: [1.2, 0.9, 0.5], links: bothLinks, iterations: 3 } },
    free1: { chain: { target: [1.2, 0.9, 0.5], links: bothLinks, iterations: 1 } },
    rootTurned: { chain: { target: [0.4, 1.1, -0.7], links: bothLinks, iterations: 4 }, root: [0, 0, Math.sin(0.15), Math.cos(0.15)] },
    eulerLimits: { chain: { target: [1.2, 0.9, 0.5], links: [{ bone: "fore", rotationMin: [-0.3, -0.3, -0.3], rotationMax: [0.3, 0.3, 0.3] }, { bone: "upper" }], iterations: 4 } },
    maxAngle: { chain: { target: [1.2, 0.9, 0.5], links: bothLinks, iterations: 2, maxAngle: 0.2 } },
    minAngle: { chain: { target: [0.05, 1.99, 0], links: bothLinks, iterations: 1, minAngle: 0.3 } },
    blend: { chain: { target: [1.2, 0.9, 0.5], links: bothLinks, iterations: 3, blendFactor: 0.4 } },
    hinge: { chain: { target: [1.2, 0.9, 0.5], links: [{ bone: "fore", hinge: [1, 0, 0] }, { bone: "upper" }], iterations: 3 } },
    unreachable: { chain: { target: [3, 0, 0], links: bothLinks, iterations: 12 } },
    scaled: { chain: { target: [1.5, 2.5, 1], links: bothLinks, iterations: 4 }, scale: 2 },
    wrapLimits: { chain: { target: [0.15, 0.1, 0], links: [{ bone: "fore", rotationMin: [0, 0, 2.8], rotationMax: [0, 0, 3.6] }, { bone: "upper" }], iterations: 3 } }
  };

  for (const [name, { chain, root, scale }] of Object.entries(cases)) {
    it(`gives the same pose: ${name}`, () => {
      const skeleton = arm(root, scale);
      // tolerance 0: three.js has no early exit on distance, so every pass runs here too.
      new CcdIkSolver(skeleton, [{ effector: "hand", tolerance: 0, ...chain }]).update();
      const expected = reference[name]!;
      expectVec(skeleton.bones[0]!.rotation, expected.upper, 6);
      expectVec(skeleton.bones[1]!.rotation, expected.fore, 6);
      expectVec(hand(skeleton), expected.hand, 5);
    });
  }
});

describe("CcdIkSolver on the rigged soldier fixture", () => {
  it("brings the left hand to a point in front of the chest and keeps the arm's bone lengths", async () => {
    const bytes = readFileSync(resolve(repoRoot, "fixtures/threejs-parity/assets/character/soldier.glb"));
    const asset = await new GLTFLoader().load({ url: `data:model/gltf-binary;base64,${bytes.toString("base64")}`, type: "gltf" }, new LoadContext());
    const skeleton = asset.skins[0]!.skeleton;
    const index = (name: string): number => skeleton.getBoneIndex(`mixamorig:${name}`);
    const [arm_, fore, wrist] = [index("LeftArm"), index("LeftForeArm"), index("LeftHand")];
    expect([arm_, fore, wrist].every(value => value >= 0)).toBe(true);
    const rest = skeleton.boneWorldPositions().map(position => [...position]);
    const upperLength = boneLength(skeleton, arm_, fore);
    const foreLength = boneLength(skeleton, fore, wrist);
    // A point 30 units from the shoulder, well inside the arm's reach (about 47 units).
    const shoulder = rest[arm_]!;
    const target: Vec3 = [shoulder[0]! - 12, shoulder[1]! - 22, shoulder[2]! - 16];
    expect(Math.hypot(12, 22, 16)).toBeLessThan(upperLength + foreLength);
    const solver = new CcdIkSolver(skeleton, [{
      effector: "mixamorig:LeftHand", target, links: [{ bone: "mixamorig:LeftForeArm" }, { bone: "mixamorig:LeftArm" }], iterations: 40, tolerance: 0.01
    }]);
    const [result] = solver.update();
    expect(result!.reached).toBe(true);
    const solved = skeleton.boneWorldPositions();
    expectVec(solved[wrist]!, target, 1);
    expect(boneLength(skeleton, arm_, fore)).toBeCloseTo(upperLength, 3);
    expect(boneLength(skeleton, fore, wrist)).toBeCloseTo(foreLength, 3);
    // The hand moved a long way; bones outside the chain did not move at all.
    expect(Math.hypot(solved[wrist]![0] - rest[wrist]![0]!, solved[wrist]![1] - rest[wrist]![1]!, solved[wrist]![2] - rest[wrist]![2]!)).toBeGreaterThan(20);
    for (const name of ["Hips", "Spine2", "Head", "RightHand", "LeftFoot", "LeftShoulder"]) {
      expectVec(solved[index(name)]!, rest[index(name)]!, 4);
    }
    // The fingers follow the hand.
    const finger = index("LeftHandIndex1");
    expect(Math.hypot(solved[finger]![0] - rest[finger]![0]!, solved[finger]![1] - rest[finger]![1]!, solved[finger]![2] - rest[finger]![2]!)).toBeGreaterThan(20);
  });
});

describe("pose-space solveCcdIk: added limits", () => {
  const binding = () => {
    const nodes = [
      { name: "upper", position: [0, 0, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat, scale: [1, 1, 1] as Vec3 },
      { name: "fore", position: [0, 1, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat, scale: [1, 1, 1] as Vec3 },
      { name: "hand", position: [0, 1, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat, scale: [1, 1, 1] as Vec3 }
    ];
    return bindSkeleton({ joints: [0, 1, 2], resolveNode: (i: number) => nodes[i], parentIndices: [-1, 0, 1] });
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  it("keeps a hinge bone on its axis and Euler limits inside their range", () => {
    const skeleton = binding();
    const hinged = copyPose(createPoseBuffer(3), skeleton.restPose);
    solveCcdIk(hinged, skeleton, identity, { chain: ["upper", "fore", "hand"], hinges: { fore: [1, 0, 0] } }, [1.2, 0.9, 0.5]);
    expect(Math.abs(hinged.rotations[4 + 1]!)).toBeLessThan(1e-6);
    expect(Math.abs(hinged.rotations[4 + 2]!)).toBeLessThan(1e-6);
    expect(Math.abs(hinged.rotations[4]!)).toBeGreaterThan(0.1);

    const limited = copyPose(createPoseBuffer(3), skeleton.restPose);
    solveCcdIk(limited, skeleton, identity, {
      chain: ["upper", "fore", "hand"], rotationMin: { fore: [-0.3, -0.3, -0.3] }, rotationMax: { fore: [0.3, 0.3, 0.3] }
    }, [1.2, 0.9, 0.5]);
    const euler = quatToEulerXYZ([limited.rotations[4]!, limited.rotations[5]!, limited.rotations[6]!, limited.rotations[7]!]);
    for (const angle of euler) expect(Math.abs(angle)).toBeLessThanOrEqual(0.3 + 1e-6);
  });

  it("keeps the cap of 8 passes unless iterationCap raises it", () => {
    const skeleton = binding();
    // Out of reach, so every allowed pass runs.
    const capped = solveCcdIk(copyPose(createPoseBuffer(3), skeleton.restPose), skeleton, identity, { chain: ["upper", "fore", "hand"], iterations: 20 }, [3, 0, 0]);
    expect(capped.iterations).toBe(8);
    const raised = solveCcdIk(copyPose(createPoseBuffer(3), skeleton.restPose), skeleton, identity, { chain: ["upper", "fore", "hand"], iterations: 20, iterationCap: 20 }, [3, 0, 0]);
    expect(raised.iterations).toBe(20);
  });
});
