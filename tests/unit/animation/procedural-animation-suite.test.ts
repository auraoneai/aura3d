import { describe, expect, it, vi } from "vitest";
import {
  ProceduralIkRig,
  createProceduralIkRig,
  enforceJointConstraint,
  measureJointConstraintViolation,
  type ProceduralIkJoint
} from "../../../packages/animation/src/ProceduralIkRig.js";
import {
  TerrainFootLockController,
  createTerrainFootLockController
} from "../../../packages/animation/src/TerrainFootLock.js";
import {
  VrmSpringBoneSystem,
  parseVrmSpringBoneExtension,
  resolveVrmCollider,
  type VrmGltfDocumentJson
} from "../../../packages/animation/src/VrmSpringBoneSystem.js";
import {
  ProceduralGaitController,
  TransformLocomotionController
} from "../../../packages/animation/src/ProceduralCreatureGait.js";
import {
  ActiveRagdollDriver
} from "../../../packages/animation/src/ActiveRagdollDriver.js";
import { createHeightFieldGround } from "../../../packages/animation/src/FootIk.js";
import { createPoseBuffer } from "../../../packages/animation/src/pose/PoseBuffer.js";
import { bindSkeleton } from "../../../packages/animation/src/pose/SkeletonBinding.js";
import type { Quat, Vec3 } from "../../../packages/animation/src/Keyframe.js";

// Bridge @aura3d/animation for proceduralAnimation.ts testing prior to WP-18 barrel wiring
// (and remains fully transparent after WP-18 wires packages/animation/src/index.ts).
vi.mock("@aura3d/animation", async (importOriginal) => {
  const base = await importOriginal<Record<string, unknown>>();
  const [ikMod, footMod, springMod, gaitMod, ragdollMod] = await Promise.all([
    import("../../../packages/animation/src/ProceduralIkRig.js"),
    import("../../../packages/animation/src/TerrainFootLock.js"),
    import("../../../packages/animation/src/VrmSpringBoneSystem.js"),
    import("../../../packages/animation/src/ProceduralCreatureGait.js"),
    import("../../../packages/animation/src/ActiveRagdollDriver.js")
  ]);
  return {
    ...base,
    ...ikMod,
    ...footMod,
    ...springMod,
    ...gaitMod,
    ...ragdollMod
  };
});

import {
  animationActiveRagdoll,
  animationFootLock,
  animationIk,
  animationProceduralGait,
  animationSpringBones,
  animationTransformLocomotion,
  proceduralAnimationBuilders
} from "../../../packages/engine/src/agent-api/nodes/proceduralAnimation.js";

function rotateVec(v: Vec3, q: Quat): Vec3 {
  const [qx, qy, qz, qw] = q;
  const ix = qw * v[0] + qy * v[2] - qz * v[1];
  const iy = qw * v[1] + qz * v[0] - qx * v[2];
  const iz = qw * v[2] + qx * v[1] - qy * v[0];
  const iw = -qx * v[0] - qy * v[1] - qz * v[2];
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ];
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function axisAngle(axis: Vec3, angleRad: number): Quat {
  const l = Math.hypot(axis[0], axis[1], axis[2]);
  const h = angleRad * 0.5;
  const s = Math.sin(h) / l;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
}

function makeChainJoints(segmentCount: number, segmentLen = 0.5): ProceduralIkJoint[] {
  const joints: ProceduralIkJoint[] = [
    { name: "j0", parentIndex: -1, localPosition: [0, 0, 0] }
  ];
  for (let i = 1; i <= segmentCount; i += 1) {
    joints.push({ name: `j${i}`, parentIndex: i - 1, localPosition: [0, segmentLen, 0] });
  }
  return joints;
}

describe("WP-06 ProceduralIkRig", () => {
  it("converges two-bone, FABRIK, CCD, and hybrid-CCD-FABRIK below 1e-3 error", () => {
    const target4: Vec3 = [0.85, 1.15, 0.45];

    // Two-bone analytic (3 joints, total reach 1.0)
    const twoBoneRig = new ProceduralIkRig(
      makeChainJoints(2, 0.5),
      [{ id: "arm", jointIndices: [0, 1, 2], target: [0.45, 0.65, 0.2], pole: [0, 0.5, 1] }],
      { solver: "two-bone", tolerance: 1e-4 }
    );
    const tb = twoBoneRig.solve();
    expect(tb.maxError).toBeLessThan(1e-3);
    expect(tb.converged).toBe(true);

    // 4-segment chain solved by FABRIK, CCD, and Hybrid-CCD-FABRIK
    for (const solver of ["fabrik", "ccd", "hybrid-ccd-fabrik"] as const) {
      const rig = createProceduralIkRig(
        makeChainJoints(4, 0.5),
        [{ id: "chain", jointIndices: [0, 1, 2, 3, 4], target: target4 }],
        { solver, maxIterations: 60, tolerance: 1e-4 }
      );
      const res = rig.solve();
      expect(res.maxError).toBeLessThan(1e-3);
      expect(res.converged).toBe(true);
      expect(res.chains[0]!.constraintViolations).toBe(0);
    }
  });

  it("solves 6-axis industrial arm & closed-chain-dls multi-effector prioritized tasks below 1e-3", () => {
    // 6-axis industrial arm alternating yaw (Y) and pitch (X/Z) hinge axes
    const sixAxisJoints: ProceduralIkJoint[] = [
      { name: "baseYaw", parentIndex: -1, localPosition: [0, 0, 0], constraint: { kind: "hinge", axis: [0, 1, 0], minAngleRad: -Math.PI, maxAngleRad: Math.PI } },
      { name: "shoulderPitch", parentIndex: 0, localPosition: [0, 0.4, 0], constraint: { kind: "hinge", axis: [1, 0, 0], minAngleRad: -2.2, maxAngleRad: 2.2 } },
      { name: "elbowPitch", parentIndex: 1, localPosition: [0, 0.6, 0], constraint: { kind: "hinge", axis: [1, 0, 0], minAngleRad: -2.4, maxAngleRad: 2.4 } },
      { name: "forearmRoll", parentIndex: 2, localPosition: [0, 0.5, 0], constraint: { kind: "hinge", axis: [0, 1, 0], minAngleRad: -Math.PI, maxAngleRad: Math.PI } },
      { name: "wristPitch", parentIndex: 3, localPosition: [0, 0.35, 0], constraint: { kind: "hinge", axis: [0, 0, 1], minAngleRad: -2.0, maxAngleRad: 2.0 } },
      { name: "wristYaw", parentIndex: 4, localPosition: [0, 0.25, 0], constraint: { kind: "hinge", axis: [1, 0, 0], minAngleRad: -2.0, maxAngleRad: 2.0 } },
      { name: "toolTip", parentIndex: 5, localPosition: [0, 0.2, 0] }
    ];

    const armRig = new ProceduralIkRig(
      sixAxisJoints,
      [{ id: "tool", jointIndices: [0, 1, 2, 3, 4, 5, 6], target: [0.65, 1.35, 0.72] }],
      { solver: "closed-chain-dls", maxIterations: 80, tolerance: 1e-4, damping: 0.03 }
    );
    const armRes = armRig.solve();
    expect(armRes.maxError).toBeLessThan(1e-3);
    expect(armRes.converged).toBe(true);
    expect(armRes.chains[0]!.constraintViolations).toBe(0);

    // Branched dual-effector closed-chain DLS with priority hierarchy
    const branchedJoints: ProceduralIkJoint[] = [
      { name: "pelvis", parentIndex: -1, localPosition: [0, 0, 0] },
      { name: "spine", parentIndex: 0, localPosition: [0, 0.5, 0] },
      { name: "leftShoulder", parentIndex: 1, localPosition: [-0.3, 0.3, 0] },
      { name: "leftHand", parentIndex: 2, localPosition: [-0.5, 0, 0] },
      { name: "rightShoulder", parentIndex: 1, localPosition: [0.3, 0.3, 0] },
      { name: "rightHand", parentIndex: 4, localPosition: [0.5, 0, 0] }
    ];

    const dualRig = new ProceduralIkRig(
      branchedJoints,
      [
        { id: "primaryHand", jointIndices: [0, 1, 2, 3], target: [-0.6, 0.95, 0.35], priority: 10 },
        { id: "secondaryHand", jointIndices: [0, 1, 4, 5], target: [0.7, 0.85, 0.25], priority: 1 }
      ],
      { solver: "closed-chain-dls", maxIterations: 90, tolerance: 1e-4, damping: 0.02 }
    );
    const dualRes = dualRig.solve();
    const primary = dualRes.chains.find((c) => c.chainId === "primaryHand")!;
    const secondary = dualRes.chains.find((c) => c.chainId === "secondaryHand")!;
    expect(primary.positionError).toBeLessThan(1e-3);
    expect(secondary.positionError).toBeLessThan(1e-3);

    // Conflicting targets: high priority goal must strictly dominate low priority goal
    const conflictRig = new ProceduralIkRig(
      branchedJoints,
      [
        { id: "high", jointIndices: [0, 1, 2, 3], target: [-0.95, 0.8, 0.2], priority: 10 },
        { id: "low", jointIndices: [0, 1, 4, 5], target: [1.6, 0.8, 0.2], priority: 1 }
      ],
      { solver: "closed-chain-dls", maxIterations: 60, tolerance: 1e-4, damping: 0.04 }
    );
    const conflictRes = conflictRig.solve();
    const highErr = conflictRes.chains.find((c) => c.chainId === "high")!.positionError;
    const lowErr = conflictRes.chains.find((c) => c.chainId === "low")!.positionError;
    expect(highErr).toBeLessThan(0.02);
    expect(highErr).toBeLessThan(lowErr);

    // Closed-loop anchor constraint: pin intermediate joint while steering end-effector
    const loopAnchor: Vec3 = [0, 0.5, 0];
    const loopRig = new ProceduralIkRig(
      makeChainJoints(4, 0.5),
      [
        {
          id: "closedArm",
          jointIndices: [0, 1, 2, 3, 4],
          target: [0.95, 1.35, 0.25],
          loopClosure: { jointIndex: 1, anchor: loopAnchor, weight: 8 }
        }
      ],
      { solver: "closed-chain-dls", maxIterations: 80, tolerance: 1e-4, damping: 0.03 }
    );
    const loopRes = loopRig.solve();
    expect(loopRes.chains[0]!.positionError).toBeLessThan(1e-3);
    expect(dist3(loopRes.jointPositions[1]!, loopAnchor)).toBeLessThan(1e-3);
  });

  it("strictly enforces ball-socket cone and hinge angular limits and writes PoseBuffer", () => {
    const maxCone = Math.PI / 6; // 30 deg
    const constrainedJoints: ProceduralIkJoint[] = [
      {
        name: "shoulder",
        parentIndex: -1,
        localPosition: [0, 0, 0],
        constraint: { kind: "cone", axis: [0, 1, 0], maxAngleRad: maxCone, maxTwistRad: 0.2 }
      },
      {
        name: "elbow",
        parentIndex: 0,
        localPosition: [0, 0.5, 0],
        constraint: { kind: "hinge", axis: [1, 0, 0], minAngleRad: 0, maxAngleRad: Math.PI / 3 }
      },
      { name: "wrist", parentIndex: 1, localPosition: [0, 0.5, 0] }
    ];

    // Target well behind/below to force maximum constraint engagement
    for (const solver of ["fabrik", "ccd", "hybrid-ccd-fabrik", "closed-chain-dls"] as const) {
      const rig = new ProceduralIkRig(
        constrainedJoints,
        [{ id: "arm", jointIndices: [0, 1, 2], target: [0.9, -0.5, -0.8] }],
        { solver, maxIterations: 40 }
      );
      const res = rig.solve();

      // Verify cone swing angle <= maxCone + 1e-4
      const shoulderRot = res.localRotations[0]!;
      const swungUp = rotateVec([0, 1, 0], shoulderRot);
      const swingAngle = Math.acos(Math.max(-1, Math.min(1, swungUp[1])));
      expect(swingAngle).toBeLessThanOrEqual(maxCone + 1e-4);
      expect(measureJointConstraintViolation(shoulderRot, constrainedJoints[0]!.constraint!, [0, 1, 0])).toBeLessThan(1e-4);

      // Verify hinge rotation strictly around [1, 0, 0] within [0, PI/3]
      const elbowRot = res.localRotations[1]!;
      expect(Math.abs(elbowRot[1])).toBeLessThan(1e-4);
      expect(Math.abs(elbowRot[2])).toBeLessThan(1e-4);
      const hingeAngle = 2 * Math.atan2(elbowRot[0], elbowRot[3]);
      expect(hingeAngle).toBeGreaterThanOrEqual(-1e-4);
      expect(hingeAngle).toBeLessThanOrEqual(Math.PI / 3 + 1e-4);
      expect(res.chains[0]!.constraintViolations).toBe(0);
    }

    // Standalone enforceJointConstraint sanity check
    const hugeTilt = axisAngle([0, 0, 1], Math.PI * 0.75);
    const clampedCone = enforceJointConstraint(hugeTilt, { kind: "cone", axis: [0, 1, 0], maxAngleRad: 0.4 });
    const dir = rotateVec([0, 1, 0], clampedCone);
    expect(Math.acos(dir[1])).toBeCloseTo(0.4, 5);

    // PoseBuffer write-back check
    const binding = bindSkeleton({
      joints: [0, 1, 2],
      parentIndices: [-1, 0, 1],
      resolveNode: (i) => ({
        name: constrainedJoints[i]!.name,
        position: constrainedJoints[i]!.localPosition,
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1]
      })
    });
    const pose = createPoseBuffer(3);
    const rig = new ProceduralIkRig(
      constrainedJoints,
      [{ id: "arm", jointIndices: [0, 1, 2], target: [0.3, 0.85, 0.35] }],
      { solver: "ccd" }
    );
    const res = rig.solve();
    rig.applyToPoseBuffer(pose, binding);
    expect(pose.rotations[0]).toBeCloseTo(res.localRotations[0]![0], 5);
    expect(pose.rotations[4]).toBeCloseTo(res.localRotations[1]![0], 5);
  });

  it("throws RangeError on invalid ProceduralIkRig configurations", () => {
    expect(() => new ProceduralIkRig([], [])).toThrow(RangeError);
    expect(
      () =>
        new ProceduralIkRig(
          makeChainJoints(2),
          [{ id: "c", jointIndices: [0, 1, 2], target: [0, 1, 0] }],
          { solver: "invalid" as never }
        )
    ).toThrow(RangeError);
    expect(
      () =>
        new ProceduralIkRig(
          [
            { name: "a", parentIndex: 1, localPosition: [0, 0, 0] },
            { name: "b", parentIndex: 0, localPosition: [0, 1, 0] }
          ],
          [{ id: "c", jointIndices: [0, 1], target: [0, 1, 0] }]
        )
    ).toThrow(RangeError);
    expect(
      () =>
        new ProceduralIkRig(
          [
            { name: "a", parentIndex: -1, localPosition: [0, 0, 0], constraint: { kind: "hinge", axis: [1, 0, 0], minAngleRad: 1, maxAngleRad: -1 } },
            { name: "b", parentIndex: 0, localPosition: [0, 1, 0] }
          ],
          [{ id: "c", jointIndices: [0, 1], target: [0, 1, 0] }]
        )
    ).toThrow(RangeError);
    expect(
      () =>
        new ProceduralIkRig(
          makeChainJoints(3),
          [{ id: "c", jointIndices: [0, 1, 2, 3], target: [0, 1, 0] }],
          { solver: "two-bone" }
        )
    ).toThrow(RangeError);
  });
});

describe("WP-06 TerrainFootLockController", () => {
  it("drops pelvis on a 30-degree slope so downhill stance foot never floats and aligns foot normal", () => {
    const slopeRad = Math.PI / 6; // 30 degrees
    const slopeTan = Math.tan(slopeRad);
    const expectedNormal: Vec3 = [-Math.sin(slopeRad), Math.cos(slopeRad), 0];

    const slopeTerrain = (x: number, _z: number) => ({
      height: x * slopeTan,
      normal: expectedNormal
    });

    const controller = createTerrainFootLockController({
      terrain: slopeTerrain,
      pelvisDrop: true,
      alignFootNormal: true,
      maxStepHeight: 0.6,
      nominalPelvisHeight: 0.92,
      feet: [
        { id: "left", hipOffset: [-0.25, 0, 0], upperLegLength: 0.46, lowerLegLength: 0.46, ankleHeight: 0.08, phaseOffset: 0 },
        { id: "right", hipOffset: [0.25, 0, 0], upperLegLength: 0.46, lowerLegLength: 0.46, ankleHeight: 0.08, phaseOffset: 0.5 }
      ]
    });

    const state = controller.update({
      rootPosition: [0, 0, 0],
      headingRad: 0,
      speed: 0,
      dt: 1 / 60
    });

    // Left foot sits downhill at x = -0.25 => y = -0.25 * tan(30°) ≈ -0.1443 m.
    // Pelvis must drop negatively so downhill foot stays grounded and reachable.
    expect(state.pelvisDropOffset).toBeLessThan(-0.1);
    expect(state.groundedCount).toBe(2);
    for (const foot of state.feet) {
      expect(foot.reached).toBe(true);
      expect(foot.slopeAngleRad).toBeCloseTo(slopeRad, 4);
      // Verify footRotation aligns local +Y with the 30° slope normal
      const alignedUp = rotateVec([0, 1, 0], foot.footRotation);
      expect(alignedUp[0]).toBeCloseTo(expectedNormal[0], 3);
      expect(alignedUp[1]).toBeCloseTo(expectedNormal[1], 3);
      expect(alignedUp[2]).toBeCloseTo(expectedNormal[2], 3);
    }

    // Compare against pelvisDrop: false
    const noDrop = new TerrainFootLockController({
      terrain: slopeTerrain,
      pelvisDrop: false
    });
    const noDropState = noDrop.update({ rootPosition: [0, 0, 0], headingRad: 0, speed: 0, dt: 1 / 60 });
    expect(noDropState.pelvisDropOffset).toBe(0);

    // Compare against flat ground (zero drop)
    const flat = new TerrainFootLockController({
      terrain: () => 0,
      pelvisDrop: true
    });
    const flatState = flat.update({ rootPosition: [0, 0, 0], headingRad: 0, speed: 0, dt: 1 / 60 });
    expect(flatState.pelvisDropOffset).toBe(0);
  });

  it("plans predictive stair steps and accepts GroundRaycaster adapters", () => {
    const stairGround = createHeightFieldGround((_x, z) => ({
      height: Math.floor(Math.max(0, z) / 0.35) * 0.18,
      normal: [0, 1, 0]
    }));

    const controller = new TerrainFootLockController({
      terrain: stairGround,
      maxStepHeight: 0.5,
      pelvisDrop: true
    });

    let sawSwing = false;
    let maxFootY = 0;
    let z = 0;
    for (let i = 0; i < 90; i += 1) {
      z += 1.2 * (1 / 60);
      const st = controller.update({
        rootPosition: [0, 0, z],
        headingRad: 0,
        speed: 1.2,
        dt: 1 / 60
      });
      for (const f of st.feet) {
        if (!f.inStance) sawSwing = true;
        if (f.footPosition[1] > maxFootY) maxFootY = f.footPosition[1];
      }
    }
    expect(sawSwing).toBe(true);
    expect(maxFootY).toBeGreaterThan(0.5);
  });

  it("throws RangeError on invalid TerrainFootLockController options or inputs", () => {
    expect(() => new TerrainFootLockController({ terrain: null as never })).toThrow(RangeError);
    expect(() => new TerrainFootLockController({ terrain: () => 0, maxStepHeight: -0.1 })).toThrow(RangeError);
    expect(() => new TerrainFootLockController({ terrain: () => 0, dutyFactor: 0.99 })).toThrow(RangeError);
    const ctrl = new TerrainFootLockController({ terrain: () => 0 });
    expect(() => ctrl.update({ rootPosition: [0, 0, 0], headingRad: 0, speed: -1, dt: 1 / 60 })).toThrow(RangeError);
    expect(() => ctrl.update({ rootPosition: [0, 0, 0], headingRad: 0, speed: 1, dt: 0 })).toThrow(RangeError);
  });
});

describe("WP-06 VrmSpringBoneSystem", () => {
  it("parses VRM 1.0 VRMC_springBone JSON and enforces outside/inside sphere, capsule, and plane colliders", () => {
    const vrmDoc: VrmGltfDocumentJson = {
      nodes: [
        { name: "head", translation: [0, 1.6, 0] },
        { name: "hair_root", translation: [0, 1.6, -0.1] },
        { name: "hair_mid", translation: [0, 1.35, -0.1] },
        { name: "hair_tip", translation: [0, 1.1, -0.1] }
      ],
      extensions: {
        VRMC_springBone: {
          specVersion: "1.0",
          colliders: [
            { node: 0, shape: { sphere: { offset: [0, -0.25, -0.05], radius: 0.22 } } },
            { node: 0, shape: { capsule: { offset: [0, -0.3, 0.05], tail: [0, -0.65, 0.05], radius: 0.16 } } },
            { node: 0, shape: { plane: { offset: [0, -0.6, 0], normal: [0, 1, 0] } } },
            {
              node: 0,
              shape: { sphere: { offset: [0, -0.35, -0.1], radius: 0.85 } },
              extensions: {
                VRMC_springBone_extended_collider: {
                  specVersion: "1.0",
                  shape: { sphereInside: { offset: [0, -0.35, -0.1], radius: 0.85 } }
                }
              }
            }
          ],
          colliderGroups: [{ name: "headBody", colliders: [0, 1, 2, 3] }],
          springs: [
            {
              name: "backHair",
              colliderGroups: [0],
              joints: [
                { node: 1, hitRadius: 0.04, stiffness: 0.8, dragForce: 0.35, gravityPower: 1 },
                { node: 2, hitRadius: 0.04, stiffness: 0.8, dragForce: 0.35, gravityPower: 1 },
                { node: 3, hitRadius: 0.04, stiffness: 0.8, dragForce: 0.35, gravityPower: 1 }
              ]
            }
          ]
        }
      }
    };

    const parsed = parseVrmSpringBoneExtension(vrmDoc);
    expect(parsed.specVersion).toBe("1.0");
    expect(parsed.colliders).toHaveLength(4);
    expect(parsed.colliders[3]!.inside).toBe(true);
    expect(parsed.chains).toHaveLength(1);

    // Push hair straight into the outside sphere & capsule with strong +Z wind
    const system = VrmSpringBoneSystem.fromVrmJson(vrmDoc, undefined, {
      wind: [0, 0, 28],
      substeps: 3
    });

    let snap = system.getSnapshot();
    for (let i = 0; i < 60; i += 1) {
      snap = system.step(1 / 60);
    }

    const sphereCenter = parsed.colliders[0]!.offset;
    const sphereR = parsed.colliders[0]!.radius!;
    const capsuleA = parsed.colliders[1]!.offset;
    const capsuleB = parsed.colliders[1]!.tail!;
    const capsuleR = parsed.colliders[1]!.radius!;
    const insideCenter = parsed.colliders[3]!.offset;
    const insideR = parsed.colliders[3]!.radius!;
    const hitR = 0.04;

    const pts = snap.chains[0]!.positions;
    for (let j = 1; j < pts.length; j += 1) {
      const p = pts[j]!;
      // Outside sphere separation
      expect(dist3(p, sphereCenter)).toBeGreaterThanOrEqual(sphereR + hitR - 1e-4);
      // Outside capsule separation
      const ab: Vec3 = [capsuleB[0] - capsuleA[0], capsuleB[1] - capsuleA[1], capsuleB[2] - capsuleA[2]];
      const ab2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
      const t = Math.max(0, Math.min(1, ((p[0] - capsuleA[0]) * ab[0] + (p[1] - capsuleA[1]) * ab[1] + (p[2] - capsuleA[2]) * ab[2]) / ab2));
      const closest: Vec3 = [capsuleA[0] + ab[0] * t, capsuleA[1] + ab[1] * t, capsuleA[2] + ab[2] * t];
      expect(dist3(p, closest)).toBeGreaterThanOrEqual(capsuleR + hitR - 1e-4);
      // Plane separation (y >= 1.0 + hitR)
      expect(p[1]).toBeGreaterThanOrEqual(parsed.colliders[2]!.offset[1] + hitR - 1e-4);
      // Inside sphere containment
      expect(dist3(p, insideCenter)).toBeLessThanOrEqual(insideR - hitR + 1e-4);
    }

    // Verify inside capsule containment explicitly
    const insideCap = resolveVrmCollider([2, 0, 0], 0.05, {
      kind: "capsule",
      offset: [0, 0, 0],
      tail: [0, 1, 0],
      radius: 0.4,
      inside: true
    });
    expect(insideCap.contacted).toBe(true);
    expect(dist3(insideCap.position, [0, 0, 0])).toBeCloseTo(0.35, 5);
  });

  it("enforces cone/hinge limits, wind deflection, and determinism", () => {
    const makeSys = () =>
      new VrmSpringBoneSystem({
        chains: [
          {
            name: "ribbon",
            joints: [
              { position: [0, 1, 0] },
              { position: [0, 0.7, 0], stiffness: 0.5, dragForce: 0.2, angleLimit: { kind: "cone", maxAngleRad: 0.35 } },
              { position: [0, 0.4, 0], stiffness: 0.5, dragForce: 0.2, angleLimit: { kind: "hinge", axis: [0, 0, 1], minAngleRad: -0.25, maxAngleRad: 0.25 } }
            ]
          }
        ],
        wind: [45, 0, 0]
      });

    const a = makeSys();
    const b = makeSys();
    let sa = a.getSnapshot();
    let sb = b.getSnapshot();
    for (let i = 0; i < 40; i += 1) {
      sa = a.step(1 / 60);
      sb = b.step(1 / 60);
    }

    // Exact determinism
    expect(sa.chains[0]!.positions).toEqual(sb.chains[0]!.positions);
    // Wind deflects chain in +X
    const p0 = sa.chains[0]!.positions[0]!;
    const p1 = sa.chains[0]!.positions[1]!;
    expect(p1[0]).toBeGreaterThan(0.05);
    // Cone limit on segment 0->1: angle from [0, -1, 0] <= 0.35 rad + tolerance
    const segLen = dist3(p0, p1);
    const cosAngle = Math.max(-1, Math.min(1, (p0[1] - p1[1]) / segLen));
    expect(Math.acos(cosAngle)).toBeLessThanOrEqual(0.35 + 1e-3);
  });

  it("throws RangeError on invalid VrmSpringBoneSystem parameters", () => {
    expect(() => new VrmSpringBoneSystem({ chains: [] })).toThrow(RangeError);
    expect(
      () =>
        new VrmSpringBoneSystem({
          chains: [{ name: "bad", joints: [{ position: [0, 1, 0] }, { position: [0, 0.5, 0], dragForce: 1.5 }] }]
        })
    ).toThrow(RangeError);
    expect(
      () =>
        new VrmSpringBoneSystem({
          chains: [{ name: "ok", joints: [{ position: [0, 1, 0] }, { position: [0, 0.5, 0] }] }],
          colliders: [{ kind: "sphere", offset: [0, 0, 0], radius: -1 }]
        })
    ).toThrow(RangeError);
  });
});

describe("WP-06 ProceduralGaitController & TransformLocomotionController", () => {
  it("synthesizes a deterministic 6-leg spider alternating-tripod cycle with >= 3 grounded legs", () => {
    const runSpider = () => {
      const spider = new ProceduralGaitController({
        legs: 6,
        gait: "alternating-tripod",
        stepHeight: 0.25,
        stepTriggerDistance: 0.28,
        stepDuration: 0.18,
        bodyFlex: 0.4
      });
      const groupSequence: number[] = [];
      let minGrounded = 6;
      let lastState = spider.step({
        bodyPosition: [0, 0.55, 0],
        bodyVelocity: [0, 0, 1.8],
        headingRad: 0,
        dt: 1 / 60
      });

      for (let i = 1; i < 180; i += 1) {
        const z = (i / 60) * 1.8;
        lastState = spider.step({
          bodyPosition: [0, 0.55, z],
          bodyVelocity: [0, 0, 1.8],
          headingRad: 0,
          dt: 1 / 60
        });
        if (lastState.groundedLegCount < minGrounded) minGrounded = lastState.groundedLegCount;
        if (lastState.activeGroup !== null) {
          if (groupSequence[groupSequence.length - 1] !== lastState.activeGroup) {
            groupSequence.push(lastState.activeGroup);
          }
        }
      }
      return { groupSequence, minGrounded, lastState };
    };

    const runA = runSpider();
    const runB = runSpider();

    // Bit-identical deterministic step cycle
    expect(runA.groupSequence).toEqual(runB.groupSequence);
    expect(runA.lastState.legs.map((l) => l.foot)).toEqual(runB.lastState.legs.map((l) => l.foot));

    // Alternating tripod invariants: strictly alternates 0 <-> 1, never < 3 legs grounded
    expect(runA.minGrounded).toBeGreaterThanOrEqual(3);
    expect(runA.groupSequence.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < runA.groupSequence.length; i += 1) {
      expect(runA.groupSequence[i]).not.toBe(runA.groupSequence[i - 1]);
    }
    expect(runA.lastState.totalSteps).toBeGreaterThanOrEqual(12);
  });

  it("supports quadruped, alternating-tetrapod, biped-mech, obstacle knee-swivel, and wall climbing", () => {
    // Wall-climbing alignment onto a vertical wall (normal [-1, 0, 0])
    const wallSpider = new ProceduralGaitController({
      legs: 6,
      gait: "alternating-tripod",
      climbWalls: true,
      bodyFlex: 0.3
    });
    let st = wallSpider.step({
      bodyPosition: [0, 2, 0],
      bodyVelocity: [0, 1, 0],
      headingRad: 0,
      dt: 1 / 60,
      surfaceQuery: (p) => ({ point: [0.5, p[1], p[2]], normal: [-1, 0, 0] })
    });
    for (let i = 0; i < 60; i += 1) {
      st = wallSpider.step({
        bodyPosition: [0, 2 + i * 0.02, 0],
        bodyVelocity: [0, 1.2, 0],
        headingRad: 0,
        dt: 1 / 60,
        surfaceQuery: (p) => ({ point: [0.5, p[1], p[2]], normal: [-1, 0, 0] }),
        obstacles: [{ center: [-0.4, 2.3, 0.3], radius: 0.35 }]
      });
    }
    // Body up vector aligns closely with vertical wall normal [-1, 0, 0]
    expect(st.bodyUp[0]).toBeLessThan(-0.9);

    // Quadruped, tetrapod, and biped-mech all step cleanly
    for (const cfg of [
      { legs: 4, gait: "quadruped" as const },
      { legs: 6, gait: "alternating-tetrapod" as const },
      { legs: 2, gait: "biped-mech" as const }
    ]) {
      const ctrl = new ProceduralGaitController(cfg);
      let s = ctrl.step({ bodyPosition: [0, 0.6, 0], bodyVelocity: [0, 0, 1.5], headingRad: 0, dt: 1 / 60 });
      for (let k = 1; k < 60; k += 1) {
        s = ctrl.step({ bodyPosition: [0, 0.6, k * 0.025], bodyVelocity: [0, 0, 1.5], headingRad: 0, dt: 1 / 60 });
      }
      expect(s.legs).toHaveLength(cfg.legs);
      expect(s.totalSteps).toBeGreaterThan(0);
    }
  });

  it("transitions TransformLocomotionController at 100 Hz across run -> climb -> crestVault -> fly", () => {
    const loco = new TransformLocomotionController({
      modes: ["run", "drift", "climb", "glide", "fly"],
      fixedHz: 100,
      wallLatchAngleDeg: 45,
      crestVault: true,
      wingFoldRig: "aeroWings",
      crestVaultDuration: 0.25
    });

    // 1. Run forward and build speed
    let state = loco.getState();
    expect(state.mode).toBe("run");
    for (let i = 0; i < 20; i += 1) {
      state = loco.step({ dt: 0.02, moveForward: 1, surface: { grounded: true, groundHeight: 0 } });
    }
    expect(state.mode).toBe("run");
    expect(state.fixedStepsExecuted).toBe(40); // 0.40s @ 100 Hz = 40 fixed steps
    expect(state.wingFoldWeight).toBeLessThan(0.05);

    // 2. Drift briefly then return to run
    for (let i = 0; i < 10; i += 1) {
      state = loco.step({ dt: 0.02, moveForward: 1, moveRight: 0.8, drift: true, surface: { grounded: true } });
    }
    expect(state.mode).toBe("drift");
    expect(Math.abs(state.driftSlipAngleRad)).toBeGreaterThan(0.05);

    // 3. Latch onto vertical wall -> magnetic climb
    for (let i = 0; i < 25; i += 1) {
      state = loco.step({
        dt: 0.02,
        moveForward: 1,
        surface: { grounded: false, wallContact: true, wallNormal: [0, 0, -1] }
      });
    }
    expect(state.mode).toBe("climb");
    expect(state.magneticSurfaceNormal[2]).toBeLessThan(-0.8);
    expect(state.wingFoldWeight).toBeLessThan(0.05);

    // 4. Detect ledge rim -> crestVault
    state = loco.step({
      dt: 0.05,
      moveForward: 1,
      surface: { grounded: false, wallContact: true, wallNormal: [0, 0, -1], rimDetected: true, rimTopPoint: [0, 6, 2] }
    });
    expect(state.mode).toBe("crestVault");
    expect(state.vaultProgress).toBeGreaterThan(0);

    // 5. Complete crestVault while deploying wings + boost -> fly
    for (let i = 0; i < 25; i += 1) {
      state = loco.step({
        dt: 0.02,
        moveForward: 1,
        deployWings: true,
        boost: true,
        pitchInput: -0.4, // dive
        rollInput: 0.6, // bank & roll
        surface: { grounded: false, groundHeight: 0 }
      });
    }
    expect(state.mode).toBe("fly");
    expect(state.wingFoldRig).toBe("aeroWings");
    expect(state.wingFoldWeight).toBeGreaterThan(0.85);
    expect(state.diveFactor).toBeGreaterThan(0.2);
    expect(state.boostFactor).toBeGreaterThan(0.8);
    expect(Math.abs(state.bankAngleRad)).toBeGreaterThan(0.1);

    // Verify full transition history includes run -> climb -> crestVault -> fly
    expect(state.transitionHistory).toEqual(["run", "drift", "climb", "crestVault", "fly"]);

    // Verify normalized poseWeights sum to 1
    const weightSum = Object.values(state.poseWeights).reduce((acc, v) => acc + v, 0);
    expect(weightSum).toBeCloseTo(1, 5);
    expect(state.poseWeights.fly).toBeGreaterThan(0.8);
  });

  it("throws RangeError on invalid ProceduralGaitController & TransformLocomotionController inputs", () => {
    expect(() => new ProceduralGaitController({ legs: 4, gait: "alternating-tripod" })).toThrow(RangeError);
    expect(() => new ProceduralGaitController({ legs: 4, gait: "bad" as never })).toThrow(RangeError);
    expect(() => new ProceduralGaitController({ legs: 4, gait: "quadruped", stepHeight: 0 })).toThrow(RangeError);

    expect(() => new TransformLocomotionController({ modes: [] })).toThrow(RangeError);
    expect(() => new TransformLocomotionController({ modes: ["run"], fixedHz: 2 })).toThrow(RangeError);
    expect(() => new TransformLocomotionController({ modes: ["run"], wallLatchAngleDeg: 95 })).toThrow(RangeError);
    const loco = new TransformLocomotionController({ modes: ["run"] });
    expect(() => loco.step({ dt: -0.01 })).toThrow(RangeError);
  });
});

describe("WP-06 ActiveRagdollDriver", () => {
  it("tracks target poses, decays stiffness on heavy hit impulse, and recovers smoothly in both modes", () => {
    for (const mode of ["pd-motor", "kinematic-blend"] as const) {
      const driver = new ActiveRagdollDriver({
        mode,
        stiffness: 220,
        damping: 26,
        integralGain: 8,
        hitReactImpulseDecay: 0.6,
        minStiffnessRatio: 0.08,
        recoverSeconds: 0.8
      });

      const targetPose: Record<string, Quat> = {
        torso: axisAngle([0, 1, 0], 0.35),
        rightArm: axisAngle([1, 0, 0], 0.6)
      };
      driver.setTargetPose(targetPose);

      // Converge to target pose before impact
      let snap = driver.getSnapshot();
      for (let i = 0; i < 60; i += 1) {
        snap = driver.step(1 / 60);
      }
      const armBefore = driver.getLimbState("rightArm");
      expect(armBefore.angularErrorRad).toBeLessThan(0.03);
      expect(armBefore.stiffnessRatio).toBe(1);

      // Deliver a heavy hit impulse to rightArm
      driver.applyHitImpulse("rightArm", [3.5, 0, 1.5]);
      const immediatelyAfterHit = driver.getLimbState("rightArm");
      expect(immediatelyAfterHit.stiffnessRatio).toBeLessThan(0.35);
      expect(immediatelyAfterHit.impactIntensity).toBeGreaterThan(0.6);

      // Step a couple frames: physical deflection must visibly knock limb off target
      snap = driver.step(1 / 60);
      snap = driver.step(1 / 60);
      const staggered = driver.getLimbState("rightArm");
      expect(staggered.angularErrorRad).toBeGreaterThan(0.15);

      // Step through recovery window (~1.8s > recoverSeconds): stiffness & pose must recover
      let prevRatio = staggered.stiffnessRatio;
      for (let i = 0; i < 110; i += 1) {
        snap = driver.step(1 / 60);
        const curRatio = driver.getLimbState("rightArm").stiffnessRatio;
        expect(curRatio).toBeGreaterThanOrEqual(prevRatio - 1e-6);
        prevRatio = curRatio;
      }
      const recovered = driver.getLimbState("rightArm");
      expect(recovered.stiffnessRatio).toBeGreaterThan(0.98);
      expect(recovered.angularErrorRad).toBeLessThan(0.05);
      expect(snap.overallStiffnessRatio).toBeGreaterThan(0.98);
    }
  });

  it("throws RangeError on invalid ActiveRagdollDriver config or hit impulse calls", () => {
    expect(() => new ActiveRagdollDriver({ mode: "bad" as never })).toThrow(RangeError);
    expect(() => new ActiveRagdollDriver({ stiffness: -10 })).toThrow(RangeError);
    expect(() => new ActiveRagdollDriver({ recoverSeconds: 0 })).toThrow(RangeError);
    const driver = new ActiveRagdollDriver();
    expect(() => driver.applyHitImpulse("nonexistent", [1, 0, 0])).toThrow(RangeError);
    expect(() => driver.applyHitImpulse("torso", [Number.NaN, 0, 0])).toThrow(RangeError);
    expect(() => driver.step(0)).toThrow(RangeError);
  });
});

describe("WP-06 Public animation.* builders (proceduralAnimation.ts)", () => {
  it("constructs and executes all 6 PRD Section 3 animation.* builders cleanly", () => {
    const ik = animationIk("relayArm", {
      solver: "closed-chain-dls",
      joints: makeChainJoints(4, 0.5),
      chains: [{ id: "reach", jointIndices: [0, 1, 2, 3, 4], target: [0.6, 1.3, 0.4] }],
      damping: 0.03
    });
    expect(ik.kind).toBe("aura-animation-ik");
    expect(ik.solve().maxError).toBeLessThan(1e-3);

    const footLock = animationFootLock("courier", {
      terrain: (x) => x * Math.tan(Math.PI / 6),
      maxStepHeight: 0.5,
      pelvisDrop: true,
      alignFootNormal: true
    });
    expect(footLock.kind).toBe("aura-animation-foot-lock");
    expect(footLock.update({ rootPosition: [0, 0, 0], headingRad: 0, speed: 0, dt: 1 / 60 }).pelvisDropOffset).toBeLessThan(0);

    const springs = animationSpringBones("avatar", {
      chains: ["hairL", "hairR"],
      stiffness: 1.2,
      drag: 0.35,
      wind: [6, 0, 0]
    });
    expect(springs.kind).toBe("aura-animation-spring-bones");
    expect(springs.step(1 / 60).chains).toHaveLength(2);

    const gait = animationProceduralGait("hexSpider", {
      legs: 6,
      gait: "alternating-tripod",
      climbWalls: true,
      stepHeight: 0.25,
      bodyFlex: 0.4
    });
    expect(gait.kind).toBe("aura-animation-procedural-gait");
    expect(gait.step({ bodyPosition: [0, 0.55, 0], bodyVelocity: [0, 0, 1.2], headingRad: 0, dt: 1 / 60 }).legs).toHaveLength(6);

    const ragdoll = animationActiveRagdoll("fighter", {
      mode: "pd-motor",
      stiffness: 200,
      hitReactImpulseDecay: 0.5,
      recoverSeconds: 1.0
    });
    expect(ragdoll.kind).toBe("aura-animation-active-ragdoll");
    ragdoll.applyHitImpulse("torso", [2, 0, 0]);
    expect(ragdoll.step(1 / 60).overallStiffnessRatio).toBeLessThan(1);

    const loco = animationTransformLocomotion("dragonMech", {
      modes: ["run", "drift", "climb", "glide", "fly"],
      fixedHz: 100,
      wallLatchAngleDeg: 45,
      crestVault: true,
      wingFoldRig: "wings"
    });
    expect(loco.kind).toBe("aura-animation-transform-locomotion");
    expect(loco.step({ dt: 0.02, moveForward: 1, deployWings: true, boost: true }).mode).toBe("fly");

    expect(Object.keys(proceduralAnimationBuilders).sort()).toEqual([
      "activeRagdoll",
      "footLock",
      "ik",
      "proceduralGait",
      "springBones",
      "transformLocomotion"
    ]);
  });

  it("validates actor references and options with RangeError", () => {
    expect(() => animationIk("", { chains: [] })).toThrow(RangeError);
    expect(() => animationSpringBones("a", { chains: [] })).toThrow(RangeError);
    expect(() => animationSpringBones("a", { chains: ["hair"], drag: 2 })).toThrow(RangeError);
  });
});
