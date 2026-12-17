import { describe, expect, it, vi } from "vitest";
import {
  BOUND_LARGE,
  BOUND_SMALL,
  BlendStack,
  InertializationBlender,
  MOTION_FEATURE_DIM,
  MOTION_FEATURE_STRIDE,
  MotionMatcher,
  MotionMatchingDatabase,
  TRAJECTORY_HORIZONS,
  decaySpringDamperExact,
  decaySpringDamperExactQuat,
  halflifeToDamping,
  predictCharacterTrajectory,
  springCharacterUpdate,
  type CharacterCapsuleState,
  type InertializationPoseView,
  type InertializationVelocityView
} from "../../../packages/animation/src/MotionMatching.js";
import {
  ARKIT_52_BLENDSHAPES,
  ARKIT_BLENDSHAPE_COUNT,
  ArkitFaceRigController,
  LIVELINK_BLEND_SHAPE_COUNT,
  OCULUS_15_VISEMES,
  OneEuroFilter,
  VRM_1_0_EXPRESSIONS,
  decodeLiveLinkFacePacket,
  encodeLiveLinkFacePacket,
  encodeVmcBlendBundle,
  encodeVmcBlendMessage,
  mapArkitToOculusVisemes,
  mapArkitToVrm,
  mapOculusVisemesToArkit,
  mapVrmToArkit,
  parseVmcBlendMessage,
  resolveArkitChannelIndex
} from "../../../packages/animation/src/ArkitFaceRig.js";
import { createPoseBuffer } from "../../../packages/animation/src/pose/PoseBuffer.js";
import type { Quat, Vec3 } from "../../../packages/animation/src/Keyframe.js";

// Bridge @aura3d/animation for motionMatchingFaceRig.ts prior to WP-18 barrel wiring
vi.mock("@aura3d/animation", async (importOriginal) => {
  const base = await importOriginal<Record<string, unknown>>();
  const [mmMod, faceMod] = await Promise.all([
    import("../../../packages/animation/src/MotionMatching.js"),
    import("../../../packages/animation/src/ArkitFaceRig.js")
  ]);
  return { ...base, ...mmMod, ...faceMod };
});

import {
  animationFaceRig,
  animationInertialization,
  animationMotionMatching,
  motionMatchingFaceRigBuilders
} from "../../../packages/engine/src/agent-api/nodes/motionMatchingFaceRig.js";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeAxisAngleQuat(axis: Vec3, angleRad: number): Quat {
  const inv = 1 / Math.hypot(axis[0], axis[1], axis[2]);
  const h = angleRad * 0.5;
  const s = Math.sin(h) * inv;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
}

function quatAngleBetween(a: Quat, b: Quat): number {
  // Numerically stable shortest-arc angle via 2 * atan2(|im(a * b^-1)|, |re(a * b^-1)|)
  const rx = a[3] * -b[0] + a[0] * b[3] + a[1] * -b[2] - a[2] * -b[1];
  const ry = a[3] * -b[1] - a[0] * -b[2] + a[1] * b[3] + a[2] * -b[0];
  const rz = a[3] * -b[2] + a[0] * -b[1] - a[1] * -b[0] + a[2] * b[3];
  const rw = a[3] * b[3] - a[0] * -b[0] - a[1] * -b[1] - a[2] * -b[2];
  return 2 * Math.atan2(Math.hypot(rx, ry, rz), Math.abs(rw));
}

function makeSyntheticDatabase(frameCount: number, seed = 1337): {
  db: MotionMatchingDatabase;
  rawFeatures: Float32Array;
} {
  const rng = mulberry32(seed);
  const rawFeatures = new Float32Array(frameCount * MOTION_FEATURE_DIM);
  const frameTags = new Uint32Array(frameCount);
  const frameClipIndices = new Int32Array(frameCount);
  const frameTimes = new Float32Array(frameCount);

  const clipCount = 8;
  const framesPerClip = Math.ceil(frameCount / clipCount);

  // Clustered locomotion phases so AABB boxes are spatially coherent (like real mocap clips)
  for (let i = 0; i < frameCount; i += 1) {
    const clip = Math.floor(i / framesPerClip);
    const localIdx = i - clip * framesPerClip;
    const t = localIdx / 60;
    frameClipIndices[i] = clip;
    frameTimes[i] = t;
    // Assign bitmask tags: bit 0 = locomotion, bit 1 = fast, bit 2 = crouch, bit 3 = turn
    frameTags[i] = (1 << 0) | (clip % 2 === 1 ? 1 << 1 : 0) | (clip >= 6 ? 1 << 2 : 0) | (clip % 3 === 0 ? 1 << 3 : 0);

    const speed = 0.5 + clip * 0.65;
    const heading = (clip - 3.5) * 0.45 + Math.sin(t * 0.7) * 0.25;
    const stridePhase = t * (2.5 + speed * 0.9);
    const base = i * MOTION_FEATURE_DIM;

    // Left / right foot positions (0..5)
    rawFeatures[base + 0] = -0.14 + Math.sin(stridePhase) * 0.05;
    rawFeatures[base + 1] = Math.max(0, Math.sin(stridePhase)) * 0.18;
    rawFeatures[base + 2] = Math.cos(stridePhase) * 0.35 * speed;
    rawFeatures[base + 3] = 0.14 + Math.cos(stridePhase) * 0.05;
    rawFeatures[base + 4] = Math.max(0, -Math.sin(stridePhase)) * 0.18;
    rawFeatures[base + 5] = -Math.cos(stridePhase) * 0.35 * speed;

    // Left / right foot velocities (6..11) + hips vel (12..14)
    rawFeatures[base + 6] = Math.cos(stridePhase) * 0.2;
    rawFeatures[base + 7] = Math.cos(stridePhase) * 0.4;
    rawFeatures[base + 8] = -Math.sin(stridePhase) * 0.9 * speed;
    rawFeatures[base + 9] = -Math.sin(stridePhase) * 0.2;
    rawFeatures[base + 10] = -Math.cos(stridePhase) * 0.4;
    rawFeatures[base + 11] = Math.sin(stridePhase) * 0.9 * speed;
    rawFeatures[base + 12] = Math.sin(heading) * speed + (rng() - 0.5) * 0.04;
    rawFeatures[base + 13] = Math.sin(stridePhase * 2) * 0.15;
    rawFeatures[base + 14] = Math.cos(heading) * speed + (rng() - 0.5) * 0.04;

    // Future trajectory positions (15..20) & facing directions (21..26) at 0.33 / 0.67 / 1.0s
    for (let h = 0; h < 3; h += 1) {
      const dtH = TRAJECTORY_HORIZONS[h];
      const yawH = heading * dtH;
      rawFeatures[base + 15 + h * 2] = Math.sin(yawH) * speed * dtH + (rng() - 0.5) * 0.02;
      rawFeatures[base + 16 + h * 2] = Math.cos(yawH) * speed * dtH + (rng() - 0.5) * 0.02;
      rawFeatures[base + 21 + h * 2] = Math.sin(yawH);
      rawFeatures[base + 22 + h * 2] = Math.cos(yawH);
    }
  }

  const db = new MotionMatchingDatabase({
    features: rawFeatures,
    frameCount,
    inputStride: MOTION_FEATURE_DIM,
    frameTags,
    frameClipIndices,
    frameTimes,
    sampleRate: 60
  });
  return { db, rawFeatures };
}

/* ========================================================================= */
/* 1. Bollo / Holden Critically Damped Spring Inertialization                */
/* ========================================================================= */

describe("MotionMatching — Bollo/Holden Spring Inertialization", () => {
  it("matches exact closed-form critically damped decay and satisfies semigroup invariance", () => {
    const x0 = 1.75;
    const v0 = -2.4;
    const hl = 0.15;
    const dt1 = 0.04;
    const dt2 = 0.07;

    // Exact analytical check
    const y = halflifeToDamping(hl) * 0.5;
    const j1 = v0 + y * x0;
    const e = Math.exp(-y * (dt1 + dt2));
    const expectedX = e * (x0 + j1 * (dt1 + dt2));
    const expectedV = e * (v0 - j1 * y * (dt1 + dt2));

    const direct = decaySpringDamperExact(x0, v0, hl, dt1 + dt2);
    expect(direct.x).toBeCloseTo(expectedX, 10);
    expect(direct.v).toBeCloseTo(expectedV, 10);

    // Semigroup property: stepping dt1 then dt2 matches direct dt1 + dt2
    const s = { x: x0, v: v0 };
    decaySpringDamperExact(s.x, s.v, hl, dt1, s);
    decaySpringDamperExact(s.x, s.v, hl, dt2, s);
    expect(s.x).toBeCloseTo(direct.x, 10);
    expect(s.v).toBeCloseTo(direct.v, 10);

    // Quaternion offset decays smoothly to identity with unit norm
    const q0 = makeAxisAngleQuat([0, 1, 0], 1.4);
    const qState = { q: [...q0] as [number, number, number, number], v: [0.3, -1.2, 0.4] as [number, number, number] };
    for (let i = 0; i < 60; i += 1) {
      decaySpringDamperExactQuat(qState.q, qState.v, 0.1, 1 / 60, qState);
      const norm = Math.hypot(qState.q[0], qState.q[1], qState.q[2], qState.q[3]);
      expect(norm).toBeCloseTo(1, 6);
    }
    expect(quatAngleBetween(qState.q, [0, 0, 0, 1])).toBeLessThan(1e-3);
  });

  it("decays smoothly to destination pose with C1 continuity across chained mid-transition switches", () => {
    const boneCount = 4;
    const blender = new InertializationBlender(boneCount, { halfLife: 0.14 });
    const dt = 1 / 240;

    // Synthetic moving clips A, B, C with distinct positions, rotations, and velocities
    const sampleClip = (clip: "A" | "B" | "C", t: number): { pose: InertializationPoseView; vel: InertializationVelocityView } => {
      const pose = createPoseBuffer(boneCount);
      const vel: InertializationVelocityView = {
        positions: new Float32Array(boneCount * 3),
        rotations: new Float32Array(boneCount * 3),
        scales: new Float32Array(boneCount * 3)
      };
      const basePos = clip === "A" ? 0 : clip === "B" ? 2.5 : -1.8;
      const vx = clip === "A" ? 1.5 : clip === "B" ? -0.9 : 2.2;
      const axis: Vec3 = clip === "A" ? [0.2, 1.0, -0.3] : clip === "B" ? [-0.5, 0.7, 0.6] : [0.4, -0.8, 0.5];
      const axisNorm = Math.hypot(axis[0], axis[1], axis[2]);
      const omega = clip === "A" ? 1.8 : clip === "B" ? -1.4 : 2.1;
      const baseAngle = clip === "A" ? 0.3 : clip === "B" ? 1.6 : -1.1;
      for (let i = 0; i < boneCount; i += 1) {
        const p = i * 3;
        const q = i * 4;
        pose.positions[p] = basePos + vx * t + i * 0.25;
        pose.positions[p + 1] = 1.0 + 0.5 * vx * t;
        pose.positions[p + 2] = -0.3 * basePos;
        vel.positions[p] = vx;
        vel.positions[p + 1] = 0.5 * vx;
        vel.positions[p + 2] = 0;
        const rot = makeAxisAngleQuat(axis, baseAngle + omega * t + i * 0.15);
        pose.rotations[q] = rot[0];
        pose.rotations[q + 1] = rot[1];
        pose.rotations[q + 2] = rot[2];
        pose.rotations[q + 3] = rot[3];
        vel.rotations[p] = (axis[0] / axisNorm) * omega;
        vel.rotations[p + 1] = (axis[1] / axisNorm) * omega;
        vel.rotations[p + 2] = (axis[2] / axisNorm) * omega;
      }
      return { pose, vel };
    };

    const outPrev = createPoseBuffer(boneCount);
    const outSwitch = createPoseBuffer(boneCount);
    const outNext = createPoseBuffer(boneCount);

    // 1. Trigger A -> B at t = 0
    const a0 = sampleClip("A", 0);
    const b0 = sampleClip("B", 0);
    blender.transition(a0.pose, a0.vel, b0.pose, b0.vel);

    // Advance partway through A -> B (0.05s, still well mid-transition!)
    let tB = 0;
    for (let step = 0; step < 12; step += 1) {
      tB += dt;
      blender.update(sampleClip("B", tB).pose, dt, outSwitch);
    }
    expect(blender.getOffsetMagnitude()).toBeGreaterThan(0.5); // Definitely mid-blend!

    // Probe incoming C1 blended velocity right before the chained switch (eps = 1e-4s)
    const eps = 1e-4;
    outPrev.positions.set(outSwitch.positions);
    outPrev.rotations.set(outSwitch.rotations);
    tB += eps;
    const bProbe = sampleClip("B", tB);
    blender.update(bProbe.pose, eps, outSwitch);
    const preAnalyticVelX = bProbe.vel.positions[0] + blender.posVelocity[0];
    const preSwitchVelX = (outSwitch.positions[0] - outPrev.positions[0]) / eps;
    const preSwitchAngleRate = quatAngleBetween(
      [outPrev.rotations[0], outPrev.rotations[1], outPrev.rotations[2], outPrev.rotations[3]],
      [outSwitch.rotations[0], outSwitch.rotations[1], outSwitch.rotations[2], outSwitch.rotations[3]]
    ) / eps;

    // 2. Chained mid-transition switch B -> C while A->B offset is still large
    const c0 = sampleClip("C", 0);
    blender.transition(bProbe.pose, bProbe.vel, c0.pose, c0.vel);
    const postAnalyticVelX = c0.vel.positions[0] + blender.posVelocity[0];
    expect(postAnalyticVelX).toBeCloseTo(preAnalyticVelX, 5);

    // Check C0 continuity at dt = 0
    blender.update(c0.pose, 0, outNext);
    expect(outNext.positions[0]).toBeCloseTo(outSwitch.positions[0], 5);
    expect(
      quatAngleBetween(
        [outNext.rotations[0], outNext.rotations[1], outNext.rotations[2], outNext.rotations[3]],
        [outSwitch.rotations[0], outSwitch.rotations[1], outSwitch.rotations[2], outSwitch.rotations[3]]
      )
    ).toBeLessThan(1e-5);

    // Check C1 continuity across the chained switch over fine probe eps = 1e-4s
    const cEps = sampleClip("C", eps);
    blender.update(cEps.pose, eps, outNext);
    const postSwitchVelX = (outNext.positions[0] - outSwitch.positions[0]) / eps;
    const postSwitchAngleRate = quatAngleBetween(
      [outSwitch.rotations[0], outSwitch.rotations[1], outSwitch.rotations[2], outSwitch.rotations[3]],
      [outNext.rotations[0], outNext.rotations[1], outNext.rotations[2], outNext.rotations[3]]
    ) / eps;

    expect(Math.abs(postSwitchVelX - preSwitchVelX)).toBeLessThan(0.05);
    expect(Math.abs(postSwitchAngleRate - preSwitchAngleRate)).toBeLessThan(0.05);

    // 3. Continue decaying on clip C until fully settled onto destination pose
    let tC = eps;
    for (let step = 0; step < 360; step += 1) {
      tC += 1 / 60;
      const cNow = sampleClip("C", tC);
      blender.update(cNow.pose, 1 / 60, outNext);
    }
    const cFinal = sampleClip("C", tC);
    expect(blender.isSettled(1e-3)).toBe(true);
    expect(outNext.positions[0]).toBeCloseTo(cFinal.pose.positions[0], 3);
    expect(
      quatAngleBetween(
        [outNext.rotations[0], outNext.rotations[1], outNext.rotations[2], outNext.rotations[3]],
        [cFinal.pose.rotations[0], cFinal.pose.rotations[1], cFinal.pose.rotations[2], cFinal.pose.rotations[3]]
      )
    ).toBeLessThan(1e-3);
  });
});

/* ========================================================================= */
/* 2. 2-Level AABB BVH Motion Matching, Trajectory Predictor & BlendStack    */
/* ========================================================================= */

describe("MotionMatching — 2-Level AABB BVH & Trajectory Predictor", () => {
  it("matches exhaustive brute-force search bit-exactly across 1,280+ synthetic poses with significant pruning", () => {
    expect(BOUND_SMALL).toBe(16);
    expect(BOUND_LARGE).toBe(64);
    expect(MOTION_FEATURE_DIM).toBe(27);
    expect(MOTION_FEATURE_STRIDE).toBe(28);

    // Test both exact multiple (1280 = 20 * 64) and partial tail block (1037)
    for (const frameCount of [1280, 1037]) {
      const { db, rawFeatures } = makeSyntheticDatabase(frameCount, frameCount);
      const rng = mulberry32(frameCount + 99);
      const query = new Float32Array(MOTION_FEATURE_DIM);
      let totalBvhFrames = 0;

      for (let qIdx = 0; qIdx < 60; qIdx += 1) {
        // Perturb a random frame from the database to form realistic queries
        const baseFrame = Math.floor(rng() * frameCount);
        const fOff = baseFrame * MOTION_FEATURE_DIM;
        const noise = qIdx % 3 === 0 ? 0.0 : qIdx % 3 === 1 ? 0.15 : 0.65;
        for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
          query[d] = rawFeatures[fOff + d] + (rng() - 0.5) * noise;
        }

        const currentFrame = qIdx % 4 === 0 ? Math.floor(rng() * frameCount) : -1;
        const searchOpts = {
          currentFrame,
          continuingBias: qIdx % 4 === 0 ? 0.08 : 0,
          ignoreNear: qIdx % 4 === 0 ? 8 : 0,
          filter:
            qIdx % 5 === 1
              ? { requiredTags: 1 << 1 }
              : qIdx % 5 === 2
                ? { excludedTags: 1 << 2 }
                : qIdx % 5 === 3
                  ? { anyOfTags: (1 << 2) | (1 << 3) }
                  : qIdx % 5 === 4
                    ? { clipIndex: qIdx % 8 }
                    : undefined
        };

        const bvh = db.search(query, searchOpts);
        const brute = db.searchBruteForce(query, searchOpts);

        expect(bvh.frameIndex).toBe(brute.frameIndex);
        expect(bvh.clipIndex).toBe(brute.clipIndex);
        expect(bvh.cost).toBe(brute.cost);
        totalBvhFrames += bvh.framesEvaluated;
      }

      // Prove 2-level AABB BVH prunes a large fraction of the database
      const avgEvaluated = totalBvhFrames / 60;
      expect(avgEvaluated).toBeLessThan(frameCount * 0.45);
    }
  });

  it("predicts smooth Holden capsule trajectories and switches MotionMatcher with BlendStack fallback", () => {
    const capsule: CharacterCapsuleState = {
      posX: 0, posZ: 0, velX: 0, velZ: 0, accX: 0, accZ: 0, facingYaw: 0, angularVel: 0
    };
    for (let i = 0; i < 120; i += 1) {
      springCharacterUpdate(capsule, 0, 3.5, 0.5, 0.2, 0.15, 1 / 60, capsule);
    }
    expect(capsule.velZ).toBeCloseTo(3.5, 2);
    expect(capsule.facingYaw).toBeCloseTo(0.5, 2);

    const feat = new Float32Array(MOTION_FEATURE_STRIDE);
    predictCharacterTrajectory(capsule, 0, 3.5, 0.5, 0.2, 0.15, feat);
    // Monotonically increasing trajectory distance along 0.33s -> 0.67s -> 1.0s
    const d1 = Math.hypot(feat[15], feat[16]);
    const d2 = Math.hypot(feat[17], feat[18]);
    const d3 = Math.hypot(feat[19], feat[20]);
    expect(d1).toBeGreaterThan(0.5);
    expect(d2).toBeGreaterThan(d1);
    expect(d3).toBeGreaterThan(d2);

    // BlendStack fallback standalone & inside MotionMatcher
    const boneCount = 2;
    const stack = new BlendStack(boneCount, { maxLayers: 4, defaultBlendTime: 0.2 });
    const sampleClipPose = (clipIdx: number, _time: number, out: InertializationPoseView) => {
      out.positions.fill(clipIdx * 10);
      for (let b = 0; b < boneCount; b += 1) {
        const rot = makeAxisAngleQuat([0, 1, 0], clipIdx * 0.5);
        out.rotations[b * 4] = rot[0];
        out.rotations[b * 4 + 1] = rot[1];
        out.rotations[b * 4 + 2] = rot[2];
        out.rotations[b * 4 + 3] = rot[3];
      }
      out.scales?.fill(1);
    };

    const poseOut = createPoseBuffer(boneCount);
    stack.push(0, 0, 0);
    stack.push(1, 0, 0.2);
    expect(stack.activeLayerCount).toBe(2);
    stack.advance(0.1);
    stack.evaluate(sampleClipPose, poseOut);
    expect(poseOut.positions[0]).toBeCloseTo(5.0, 2); // midpoint of smoothstep at 0.5
    stack.advance(0.25);
    expect(stack.activeLayerCount).toBe(1); // older layer culled once fully faded out
    stack.evaluate(sampleClipPose, poseOut);
    expect(poseOut.positions[0]).toBeCloseTo(10.0, 4);

    // End-to-end MotionMatcher driving BlendStack fallback
    const { db } = makeSyntheticDatabase(256, 42);
    const dbWithPose = new MotionMatchingDatabase({
      features: db.normalizedFeatures,
      frameCount: db.frameCount,
      inputStride: MOTION_FEATURE_STRIDE,
      frameTags: db.frameTags,
      frameClipIndices: db.frameClipIndices,
      frameTimes: db.frameTimes,
      boneCount,
      samplePose: sampleClipPose
    });
    const matcher = new MotionMatcher(dbWithPose, {
      boneCount,
      blendMode: "blend-stack",
      searchInterval: 0.05
    });
    const step1 = matcher.update({ dt: 0.06, desiredVelX: 2.5, desiredVelZ: 2.5, forceSearch: true }, poseOut);
    expect(step1.blendMode).toBe("blend-stack");
    expect(step1.frameIndex).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(poseOut.positions[0])).toBe(true);
  });
});

/* ========================================================================= */
/* 3. ARKit-52 Face Rig, One-Euro Filter, LiveLinkFace & VMC/OSC             */
/* ========================================================================= */

describe("ArkitFaceRig — ARKit-52, One-Euro, LiveLinkFace, VMC & Retargeting", () => {
  it("defines 52 unique canonical ARKit channels with case-insensitive alias lookup", () => {
    expect(ARKIT_52_BLENDSHAPES.length).toBe(52);
    expect(ARKIT_BLENDSHAPE_COUNT).toBe(52);
    expect(new Set(ARKIT_52_BLENDSHAPES).size).toBe(52);
    expect(VRM_1_0_EXPRESSIONS.length).toBe(18);
    expect(OCULUS_15_VISEMES.length).toBe(15);

    expect(resolveArkitChannelIndex("eyeBlinkLeft")).toBe(0);
    expect(resolveArkitChannelIndex("EyeBlinkLeft")).toBe(0);
    expect(resolveArkitChannelIndex("eyeBlink_L")).toBe(0);
    expect(resolveArkitChannelIndex("jawOpen")).toBe(17);
    expect(resolveArkitChannelIndex("tongueOut")).toBe(51);
    expect(resolveArkitChannelIndex("unknownBlendshape")).toBe(-1);
  });

  it("One-Euro filter suppresses high-frequency jitter while tracking rapid step blinks", () => {
    const rng = mulberry32(777);
    const dt = 1 / 60;
    const euro = new OneEuroFilter({ minCutoff: 0.8, beta: 2.5, dCutoff: 1.0 });
    const fixedLowPass = new OneEuroFilter({ minCutoff: 0.8, beta: 0.0, dCutoff: 1.0 });

    // Stationary noisy signal around 0.25 with ±0.08 jitter
    let rawSqErr = 0;
    let filtSqErr = 0;
    for (let i = 0; i < 180; i += 1) {
      const noisy = 0.25 + (rng() - 0.5) * 0.16;
      const f = euro.filter(noisy, dt);
      fixedLowPass.filter(noisy, dt);
      if (i >= 30) {
        rawSqErr += (noisy - 0.25) ** 2;
        filtSqErr += (f - 0.25) ** 2;
      }
    }
    const rawRms = Math.sqrt(rawSqErr / 150);
    const filtRms = Math.sqrt(filtSqErr / 150);
    expect(filtRms).toBeLessThan(rawRms * 0.45); // >55% jitter reduction

    // Rapid step blink 0.25 -> 1.0: adaptive beta tracks much faster than fixed low-pass!
    let euroBlink = 0;
    let fixedBlink = 0;
    for (let i = 0; i < 3; i += 1) {
      euroBlink = euro.filter(1.0, dt);
      fixedBlink = fixedLowPass.filter(1.0, dt);
    }
    expect(euroBlink).toBeGreaterThan(0.8);
    expect(euroBlink).toBeGreaterThan(fixedBlink + 0.3);
  });

  it("calibrates neutral resting baseline while preserving full 1.0 peak headroom", () => {
    const rig = new ArkitFaceRigController({ smoothing: false });
    const resting = new Float32Array(52);
    resting[0] = 0.15; // resting eyeBlinkLeft offset
    resting[17] = 0.1; // resting jawOpen offset
    rig.calibrateNeutral(resting);

    // At neutral input -> output zeroes cleanly
    rig.setWeights(resting);
    rig.step(1 / 60);
    expect(rig.weights[0]).toBeCloseTo(0, 5);
    expect(rig.weights[17]).toBeCloseTo(0, 5);

    // At peak input 1.0 -> still reaches full 1.0
    rig.setWeight("eyeBlinkLeft", 1.0);
    rig.setWeight("jawOpen", 1.0);
    rig.step(1 / 60);
    expect(rig.weights[0]).toBeCloseTo(1.0, 5);
    expect(rig.weights[17]).toBeCloseTo(1.0, 5);

    // Multi-frame average calibration
    rig.clearCalibration();
    rig.beginCalibration();
    const s1 = new Float32Array(52); s1[0] = 0.10;
    const s2 = new Float32Array(52); s2[0] = 0.20;
    rig.addCalibrationSample(s1);
    rig.addCalibrationSample(s2);
    rig.finishCalibration();
    expect(rig.neutralBaseline[0]).toBeCloseTo(0.15, 5);
  });

  it("round-trips UE5 LiveLinkFace 61-float big-endian binary packets (framed & raw)", () => {
    const blendShapes = new Float32Array(52);
    for (let i = 0; i < 52; i += 1) blendShapes[i] = ((i * 17) % 100) / 100;
    const headEuler: Vec3 = [0.25, -0.15, 0.08];
    const leftEyeGaze: Vec3 = [0.12, -0.04, 0.0];
    const rightEyeGaze: Vec3 = [0.11, -0.05, 0.01];

    const packet = encodeLiveLinkFacePacket({
      version: 6,
      uuid: "$12345678-1234-1234-1234-123456789abc",
      subjectName: "Hero_iPhone",
      timecode: { frameNumber: 420, subFrame: 0.5, fpsNumerator: 60, fpsDenominator: 1 },
      blendShapes,
      headEuler,
      leftEyeGaze,
      rightEyeGaze
    });

    const decoded = decodeLiveLinkFacePacket(packet);
    expect(decoded.version).toBe(6);
    expect(decoded.uuid).toBe("$12345678-1234-1234-1234-123456789abc");
    expect(decoded.subjectName).toBe("Hero_iPhone");
    expect(decoded.timecode).toEqual({ frameNumber: 420, subFrame: 0.5, fpsNumerator: 60, fpsDenominator: 1 });
    expect(decoded.rawValues.length).toBe(LIVELINK_BLEND_SHAPE_COUNT);
    for (let i = 0; i < 52; i += 1) {
      expect(decoded.blendShapes[i]).toBeCloseTo(blendShapes[i], 5);
    }
    expect(decoded.headEuler[0]).toBeCloseTo(headEuler[0], 5);
    expect(decoded.headEuler[1]).toBeCloseTo(headEuler[1], 5);
    expect(decoded.headEuler[2]).toBeCloseTo(headEuler[2], 5);
    expect(decoded.leftEyeGaze[0]).toBeCloseTo(leftEyeGaze[0], 5);
    expect(decoded.rightEyeGaze[1]).toBeCloseTo(rightEyeGaze[1], 5);

    // Raw 244-byte big-endian payload round-trip + controller ingest
    const rawPkt = encodeLiveLinkFacePacket({ blendShapes, headEuler, leftEyeGaze, rightEyeGaze, format: "raw" });
    expect(rawPkt.byteLength).toBe(61 * 4);
    const rig = new ArkitFaceRigController({ smoothing: false });
    rig.applyLiveLinkFacePacket(rawPkt, 1 / 60);
    expect(rig.weights[17]).toBeCloseTo(blendShapes[17], 5);
    expect(Math.hypot(rig.headRotation[0], rig.headRotation[1], rig.headRotation[2], rig.headRotation[3])).toBeCloseTo(1, 5);
  });

  it("parses binary OSC /VMC/Ext/Blend/Val messages, bundles, text lines & maps VRM/Oculus visemes", () => {
    const single = encodeVmcBlendMessage("EyeBlinkLeft", 0.85);
    const parsedSingle = parseVmcBlendMessage(single);
    expect(parsedSingle.apply).toBe(false);
    expect(parsedSingle.values).toHaveLength(1);
    expect(parsedSingle.values[0].arkitIndex).toBe(0);
    expect(parsedSingle.values[0].value).toBeCloseTo(0.85, 5);

    const bundle = encodeVmcBlendBundle(
      [
        { name: "mouthSmileLeft", value: 0.9 },
        { name: "mouthSmileRight", value: 0.8 },
        { name: "Joy", value: 0.7 }
      ],
      true
    );
    const parsedBundle = parseVmcBlendMessage(bundle);
    expect(parsedBundle.apply).toBe(true);
    expect(parsedBundle.values).toHaveLength(3);
    expect(parsedBundle.values[2].vrmExpression).toBe("happy");

    const parsedText = parseVmcBlendMessage("/VMC/Ext/Blend/Val jawOpen 0.65");
    expect(parsedText.values[0].arkitIndex).toBe(17);
    expect(parsedText.values[0].value).toBeCloseTo(0.65, 5);

    // Bidirectional ARKit <-> VRM 1.0 <-> Oculus 15 Visemes
    const arkitSmile = mapVrmToArkit({ happy: 1.0, blinkLeft: 0.9, aa: 0.8 });
    expect(arkitSmile[resolveArkitChannelIndex("mouthSmileLeft")]).toBeCloseTo(1.0, 5);
    expect(arkitSmile[resolveArkitChannelIndex("eyeBlinkLeft")]).toBeCloseTo(0.9, 5);
    expect(arkitSmile[resolveArkitChannelIndex("jawOpen")]).toBeGreaterThan(0.5);

    const vrmBack = mapArkitToVrm(arkitSmile);
    expect(vrmBack.happy).toBeCloseTo(1.0, 5);
    expect(vrmBack.blinkLeft).toBeCloseTo(0.9, 5);
    expect(vrmBack.aa).toBeGreaterThan(0.5);

    const arkitPlosive = mapOculusVisemesToArkit({ viseme_PP: 1.0 });
    expect(arkitPlosive[resolveArkitChannelIndex("mouthClose")]).toBeGreaterThan(0.7);
    expect(arkitPlosive[resolveArkitChannelIndex("mouthPressLeft")]).toBeGreaterThan(0.5);
    const visemesBack = mapArkitToOculusVisemes(arkitPlosive);
    expect(visemesBack.viseme_PP).toBeGreaterThan(0.7);
    expect(visemesBack.viseme_sil).toBeLessThan(0.3);

    // Neutral ARKit produces viseme_sil = 1.0
    const silent = mapArkitToOculusVisemes(new Float32Array(52));
    expect(silent.viseme_sil).toBeCloseTo(1.0, 5);
  });
});

/* ========================================================================= */
/* 4. Public Builders (`motionMatchingFaceRig.ts`) & RangeError Guards       */
/* ========================================================================= */

describe("Public Builders & RangeError Guards", () => {
  it("constructs pure animation.motionMatching, animation.inertialization, and animation.faceRig handles", () => {
    expect(motionMatchingFaceRigBuilders.motionMatching).toBe(animationMotionMatching);
    expect(motionMatchingFaceRigBuilders.inertialization).toBe(animationInertialization);
    expect(motionMatchingFaceRigBuilders.faceRig).toBe(animationFaceRig);

    const { rawFeatures } = makeSyntheticDatabase(128, 7);
    const mm = animationMotionMatching("hero", {
      database: { features: rawFeatures, frameCount: 128, inputStride: 27, boneCount: 3 },
      blendMode: "inertialization"
    });
    expect(mm.kind).toBe("aura-animation-motion-matching");
    expect(mm.featureDim).toBe(27);
    expect(mm.featureStride).toBe(28);
    const res = mm.update({ dt: 1 / 60, desiredVelX: 0, desiredVelZ: 2.0, forceSearch: true });
    expect(res.frameIndex).toBeGreaterThanOrEqual(0);
    mm.setBlendMode("blend-stack");
    expect(mm.matcher.blendMode).toBe("blend-stack");

    const inert = animationInertialization("hero", { boneCount: 3, halfLife: 0.12, blendStack: true });
    expect(inert.kind).toBe("aura-animation-inertialization");
    expect(inert.blendStack).not.toBeNull();
    const pA = createPoseBuffer(3);
    const pB = createPoseBuffer(3);
    pB.positions.fill(2);
    inert.transition(pA, null, pB, null);
    inert.update(pB, 0.5, pA);
    expect(pA.positions[0]).toBeGreaterThan(1.5);

    const face = animationFaceRig("hero", { smoothing: false });
    expect(face.kind).toBe("aura-animation-face-rig");
    expect(face.channelNames.length).toBe(52);
    face.applyVmcMessage(encodeVmcBlendMessage("jawOpen", 0.72), 1 / 60);
    expect(face.weights[17]).toBeCloseTo(0.72, 5);
    const morphs = new Float32Array(4);
    face.writeMorphTargets(morphs, [{ arkitIndex: 17, morphIndex: 2 }]);
    expect(morphs[2]).toBeCloseTo(0.72, 5);
  });

  it("enforces RangeError guards on invalid parameters, truncated packets, and malformed messages", () => {
    expect(() => halflifeToDamping(-0.1)).toThrow(RangeError);
    expect(() => decaySpringDamperExact(1, 0, 0.1, -0.01)).toThrow(RangeError);
    expect(() => new InertializationBlender(0)).toThrow(RangeError);
    expect(() => new InertializationBlender(4, { halfLife: -1 })).toThrow(RangeError);
    expect(() => new BlendStack(0)).toThrow(RangeError);
    expect(() => new MotionMatchingDatabase({ features: new Float32Array(10), frameCount: 0 })).toThrow(RangeError);
    expect(() => new MotionMatchingDatabase({ features: new Float32Array(10), frameCount: 2 })).toThrow(RangeError);

    expect(() => new OneEuroFilter({ minCutoff: 0 })).toThrow(RangeError);
    expect(() => new OneEuroFilter({ beta: -0.5 })).toThrow(RangeError);
    expect(() => new OneEuroFilter().filter(0.5, 0)).toThrow(RangeError);
    expect(() => new ArkitFaceRigController().setWeight("notARealChannel" as never, 0.5)).toThrow(RangeError);
    expect(() => new ArkitFaceRigController().step(-0.01)).toThrow(RangeError);

    expect(() => decodeLiveLinkFacePacket(new Uint8Array(100))).toThrow(RangeError);
    expect(() => decodeLiveLinkFacePacket(new Uint8Array(260))).toThrow(RangeError);
    const badCount = encodeLiveLinkFacePacket({ subjectName: "bad" });
    badCount[badCount.length - 61 * 4 - 1] = 52; // corrupt count byte != 61
    expect(() => decodeLiveLinkFacePacket(badCount)).toThrow(RangeError);

    expect(() => parseVmcBlendMessage(new Uint8Array(4))).toThrow(RangeError);
    expect(() => parseVmcBlendMessage("/VMC/Other/Addr foo 1.0")).toThrow(RangeError);
    expect(() => encodeVmcBlendMessage("", 0.5)).toThrow(RangeError);

    expect(() => animationMotionMatching("", { database: null as never })).toThrow(RangeError);
    expect(() => animationInertialization("hero", { boneCount: -2 })).toThrow(RangeError);
    expect(() => animationFaceRig("   ")).toThrow(RangeError);
  });
});
