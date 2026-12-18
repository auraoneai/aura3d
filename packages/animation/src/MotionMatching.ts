/**
 * Aura3D 6.4.2 — Pure-TS Motion Matching, Bollo/Holden Critically Damped Spring
 * Inertialization, Holden Capsule Trajectory Predictor & UE5-style BlendStack.
 *
 * Inspired by MIT `orangeduck/Motion-Matching` & `Siroko/kansei`.
 * Pure, deterministic, zero-Three.js, zero-WASM, zero steady-frame allocations.
 */

import type { Quat, Vec3 } from "./Keyframe.js";

const LN2 = Math.LN2;
const EPS = 1e-5;

/** Feature vector dimensionality (15 bone kinematics + 12 future trajectory). */
export const MOTION_FEATURE_DIM = 27;
/** Padded feature stride (28 floats = 7 × vec4 alignment). */
export const MOTION_FEATURE_STRIDE = 28;
/** Future trajectory sample horizons in seconds. */
export const TRAJECTORY_HORIZONS = [0.33, 0.67, 1.0] as const;
/** Inner BVH AABB leaf block size (frames). */
export const BOUND_SMALL = 16;
/** Outer BVH AABB super-block size (frames). */
export const BOUND_LARGE = 64;

/* ========================================================================= */
/* 1. Bollo / Holden Critically Damped Spring Math                           */
/* ========================================================================= */

export interface ScalarSpringState {
  x: number;
  v: number;
}

export interface QuatSpringState {
  readonly q: [number, number, number, number];
  readonly v: [number, number, number];
}

function assertNonNegFinite(v: number, label: string): void {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${label} must be finite and non-negative.`);
}

/** Convert spring half-life (s) to critically damped stiffness-damping `d = 2 * omega`. */
export function halflifeToDamping(halflife: number, eps = EPS): number {
  assertNonNegFinite(halflife, "halflifeToDamping: halflife");
  return (4 * LN2) / (halflife + eps);
}

/** Closed-form Bollo/Holden critically damped spring decay of scalar offset `x` & velocity `v` -> 0. */
export function decaySpringDamperExact(
  x: number,
  v: number,
  halflife: number,
  dt: number,
  out?: ScalarSpringState
): ScalarSpringState {
  assertNonNegFinite(dt, "decaySpringDamperExact: dt");
  assertNonNegFinite(halflife, "decaySpringDamperExact: halflife");
  const dst = out ?? { x: 0, v: 0 };
  if (dt === 0) { dst.x = x; dst.v = v; return dst; }
  if (halflife === 0) { dst.x = 0; dst.v = 0; return dst; }
  const y = (2 * LN2) / (halflife + EPS);
  const j1 = v + x * y;
  const eydt = Math.exp(-y * dt);
  dst.x = eydt * (x + j1 * dt);
  dst.v = eydt * (v - j1 * y * dt);
  return dst;
}

function quatToScaledAxisInto(
  qx: number, qy: number, qz: number, qw: number,
  out: Float64Array, off: number
): void {
  const inv = 1 / (Math.hypot(qx, qy, qz, qw) || 1);
  const sgn = qw < 0 ? -inv : inv;
  const nx = qx * sgn, ny = qy * sgn, nz = qz * sgn, nw = qw * sgn;
  const vLen = Math.hypot(nx, ny, nz);
  const sc = vLen < 1e-8 ? 2 : (2 * Math.atan2(vLen, nw)) / vLen;
  out[off] = nx * sc; out[off + 1] = ny * sc; out[off + 2] = nz * sc;
}

function scaledAxisToQuatInto(
  rx: number, ry: number, rz: number,
  out: Float32Array | number[], off: number
): void {
  const ang = Math.hypot(rx, ry, rz);
  if (ang < 1e-8) {
    const hx = 0.5 * rx, hy = 0.5 * ry, hz = 0.5 * rz;
    const inv = 1 / Math.hypot(hx, hy, hz, 1);
    out[off] = hx * inv; out[off + 1] = hy * inv; out[off + 2] = hz * inv; out[off + 3] = inv;
  } else {
    const s = Math.sin(0.5 * ang) / ang;
    out[off] = rx * s; out[off + 1] = ry * s; out[off + 2] = rz * s; out[off + 3] = Math.cos(0.5 * ang);
  }
}

/** Closed-form Bollo/Holden critically damped spring decay of quaternion offset `q` & angular vel `v`. */
export function decaySpringDamperExactQuat(
  q: Quat,
  v: Vec3,
  halflife: number,
  dt: number,
  out?: QuatSpringState
): QuatSpringState {
  assertNonNegFinite(dt, "decaySpringDamperExactQuat: dt");
  assertNonNegFinite(halflife, "decaySpringDamperExactQuat: halflife");
  const dst: QuatSpringState = out ?? { q: [0, 0, 0, 1], v: [0, 0, 0] };
  if (dt === 0) {
    const inv = 1 / (Math.hypot(q[0], q[1], q[2], q[3]) || 1);
    const sgn = q[3] < 0 ? -inv : inv;
    dst.q[0] = q[0] * sgn; dst.q[1] = q[1] * sgn; dst.q[2] = q[2] * sgn; dst.q[3] = q[3] * sgn;
    dst.v[0] = v[0]; dst.v[1] = v[1]; dst.v[2] = v[2];
    return dst;
  }
  if (halflife === 0) {
    dst.q[0] = 0; dst.q[1] = 0; dst.q[2] = 0; dst.q[3] = 1;
    dst.v[0] = 0; dst.v[1] = 0; dst.v[2] = 0;
    return dst;
  }
  const inv = 1 / (Math.hypot(q[0], q[1], q[2], q[3]) || 1);
  const sgn = q[3] < 0 ? -inv : inv;
  const qx = q[0] * sgn, qy = q[1] * sgn, qz = q[2] * sgn, qw = q[3] * sgn;
  const vLen = Math.hypot(qx, qy, qz);
  const sc = vLen < 1e-8 ? 2 : (2 * Math.atan2(vLen, qw)) / vLen;
  const j0x = qx * sc, j0y = qy * sc, j0z = qz * sc;
  const y = (2 * LN2) / (halflife + EPS);
  const j1x = v[0] + j0x * y, j1y = v[1] + j0y * y, j1z = v[2] + j0z * y;
  const eydt = Math.exp(-y * dt);
  dst.v[0] = eydt * (v[0] - j1x * y * dt);
  dst.v[1] = eydt * (v[1] - j1y * y * dt);
  dst.v[2] = eydt * (v[2] - j1z * y * dt);
  scaledAxisToQuatInto(eydt * (j0x + j1x * dt), eydt * (j0y + j1y * dt), eydt * (j0z + j1z * dt), dst.q, 0);
  return dst;
}

/* ========================================================================= */
/* 2. Zero-Allocation SoA InertializationBlender                             */
/* ========================================================================= */

/** Flat per-bone TRS pose view (structurally compatible with `PoseBuffer`). */
export interface InertializationPoseView {
  readonly boneCount: number;
  readonly positions: Float32Array;
  readonly rotations: Float32Array;
  readonly scales?: Float32Array;
}

/** Flat per-bone velocity view (`positions`: 3*N, `rotations`: 3*N rad/s, `scales`: optional 3*N). */
export interface InertializationVelocityView {
  readonly positions: Float32Array;
  readonly rotations: Float32Array;
  readonly scales?: Float32Array;
}

export interface InertializationBlenderOptions {
  /** Critically damped spring half-life in seconds (default `0.12`). */
  readonly halfLife?: number;
}

/**
 * Bollo/Holden spring inertializer over preallocated flat `Float32Array` SoA buffers
 * (0 steady-frame heap allocations) with $C^1$-continuous chained mid-transition switches.
 */
export class InertializationBlender {
  readonly boneCount: number;
  halfLife: number;
  readonly posOffset: Float32Array;
  readonly posVelocity: Float32Array;
  readonly rotOffset: Float32Array;
  readonly rotVelocity: Float32Array;
  readonly scaleOffset: Float32Array;
  readonly scaleVelocity: Float32Array;

  private readonly lastDstPos: Float32Array;
  private readonly lastDstRot: Float32Array;
  private readonly lastDstScale: Float32Array;
  private readonly lastDstPosVel: Float32Array;
  private readonly lastDstRotVel: Float32Array;
  private readonly lastDstScaleVel: Float32Array;
  private readonly tmp = new Float64Array(12);
  private hasLastDst = false;
  private hasLastVel = false;

  constructor(boneCount: number, options: InertializationBlenderOptions = {}) {
    if (!Number.isInteger(boneCount) || boneCount <= 0) {
      throw new RangeError("InertializationBlender: boneCount must be a positive integer.");
    }
    const halfLife = options.halfLife ?? 0.12;
    assertNonNegFinite(halfLife, "InertializationBlender: halfLife");
    this.boneCount = boneCount;
    this.halfLife = halfLife;
    this.posOffset = new Float32Array(boneCount * 3);
    this.posVelocity = new Float32Array(boneCount * 3);
    this.rotOffset = new Float32Array(boneCount * 4);
    this.rotVelocity = new Float32Array(boneCount * 3);
    this.scaleOffset = new Float32Array(boneCount * 3);
    this.scaleVelocity = new Float32Array(boneCount * 3);
    this.lastDstPos = new Float32Array(boneCount * 3);
    this.lastDstRot = new Float32Array(boneCount * 4);
    this.lastDstScale = new Float32Array(boneCount * 3);
    this.lastDstPosVel = new Float32Array(boneCount * 3);
    this.lastDstRotVel = new Float32Array(boneCount * 3);
    this.lastDstScaleVel = new Float32Array(boneCount * 3);
    this.reset();
  }

  /** Record a $C^1$-continuous transition chaining onto any active mid-transition residual offsets. */
  transition(
    srcPose: InertializationPoseView,
    srcVel: InertializationVelocityView | null,
    dstPose: InertializationPoseView,
    dstVel: InertializationVelocityView | null,
    halfLife?: number
  ): void {
    this.assertPose(srcPose, "srcPose");
    this.assertPose(dstPose, "dstPose");
    if (halfLife !== undefined) {
      assertNonNegFinite(halfLife, "InertializationBlender.transition: halfLife");
      this.halfLife = halfLife;
    }

    const n = this.boneCount;
    const pOff = this.posOffset, pVel = this.posVelocity;
    const rOff = this.rotOffset, rVel = this.rotVelocity;
    const sOff = this.scaleOffset, sVel = this.scaleVelocity;
    const srcP = srcPose.positions, dstP = dstPose.positions;
    const srcR = srcPose.rotations, dstR = dstPose.rotations;
    const srcS = srcPose.scales, dstS = dstPose.scales;
    const srcPV = srcVel?.positions, dstPV = dstVel?.positions;
    const srcRV = srcVel?.rotations, dstRV = dstVel?.rotations;
    const srcSV = srcVel?.scales, dstSV = dstVel?.scales;
    const tmp = this.tmp;

    for (let i = 0; i < n; i += 1) {
      const p = i * 3, q = i * 4;
      for (let a = 0; a < 3; a += 1) {
        const k = p + a;
        pOff[k] = srcP[k] + pOff[k] - dstP[k];
        pVel[k] = (srcPV ? srcPV[k] : 0) + pVel[k] - (dstPV ? dstPV[k] : 0);
        sOff[k] = (srcS ? srcS[k] : 1) + sOff[k] - (dstS ? dstS[k] : 1);
        sVel[k] = (srcSV ? srcSV[k] : 0) + sVel[k] - (dstSV ? dstSV[k] : 0);
      }

      // Current blended rotation q_cur = rOff_old * q_src
      const ox = rOff[q], oy = rOff[q + 1], oz = rOff[q + 2], ow = rOff[q + 3];
      const sx = srcR[q], sy = srcR[q + 1], sz = srcR[q + 2], sw = srcR[q + 3];
      let cx = ow * sx + ox * sw + oy * sz - oz * sy;
      let cy = ow * sy - ox * sz + oy * sw + oz * sx;
      let cz = ow * sz + ox * sy - oy * sx + oz * sw;
      let cw = ow * sw - ox * sx - oy * sy - oz * sz;
      const cInv = 1 / (Math.hypot(cx, cy, cz, cw) || 1);
      cx *= cInv; cy *= cInv; cz *= cInv; cw *= cInv;

      // Exact spatial angular velocity w_cur = dexp(j_old, rVel_old) + R(rOff_old) * w_src
      quatToScaledAxisInto(ox, oy, oz, ow, tmp, 0);
      const jx = tmp[0], jy = tmp[1], jz = tmp[2];
      const vx = rVel[p], vy = rVel[p + 1], vz = rVel[p + 2];
      const j2 = jx * jx + jy * jy + jz * jz, th = Math.sqrt(j2);
      const d1 = th < 1e-5 ? 0.5 - j2 / 24 : (1 - Math.cos(th)) / j2;
      const d2 = th < 1e-5 ? 1 / 6 - j2 / 120 : (th - Math.sin(th)) / (j2 * th);
      const t1x = jy * vz - jz * vy, t1y = jz * vx - jx * vz, t1z = jx * vy - jy * vx;
      let wCurX = vx + d1 * t1x + d2 * (jy * t1z - jz * t1y);
      let wCurY = vy + d1 * t1y + d2 * (jz * t1x - jx * t1z);
      let wCurZ = vz + d1 * t1z + d2 * (jx * t1y - jy * t1x);
      if (srcRV) {
        const swx = srcRV[p], swy = srcRV[p + 1], swz = srcRV[p + 2];
        const rx = 2 * (oy * swz - oz * swy), ry = 2 * (oz * swx - ox * swz), rz = 2 * (ox * swy - oy * swx);
        wCurX += swx + ow * rx + (oy * rz - oz * ry);
        wCurY += swy + ow * ry + (oz * rx - ox * rz);
        wCurZ += swz + ow * rz + (ox * ry - oy * rx);
      }

      // New shortest-arc offset o_new = abs(q_cur * q_dst^-1)
      const dx = dstR[q], dy = dstR[q + 1], dz = dstR[q + 2], dw = dstR[q + 3];
      const dInv = 1 / (Math.hypot(dx, dy, dz, dw) || 1);
      const ndx = -dx * dInv, ndy = -dy * dInv, ndz = -dz * dInv, ndw = dw * dInv;
      let nx = cw * ndx + cx * ndw + cy * ndz - cz * ndy;
      let ny = cw * ndy - cx * ndz + cy * ndw + cz * ndx;
      let nz = cw * ndz + cx * ndy - cy * ndx + cz * ndw;
      let nw = cw * ndw - cx * ndx - cy * ndy - cz * ndz;
      const nInv = 1 / (Math.hypot(nx, ny, nz, nw) || 1);
      const nSgn = nw < 0 ? -nInv : nInv;
      nx *= nSgn; ny *= nSgn; nz *= nSgn; nw *= nSgn;
      rOff[q] = nx; rOff[q + 1] = ny; rOff[q + 2] = nz; rOff[q + 3] = nw;

      // Exact new tangent velocity rVel_new = dexpInv(j_new, w_cur - R(o_new) * w_dst)
      let wOffX = wCurX, wOffY = wCurY, wOffZ = wCurZ;
      if (dstRV) {
        const dwx = dstRV[p], dwy = dstRV[p + 1], dwz = dstRV[p + 2];
        const rx = 2 * (ny * dwz - nz * dwy), ry = 2 * (nz * dwx - nx * dwz), rz = 2 * (nx * dwy - ny * dwx);
        wOffX -= dwx + nw * rx + (ny * rz - nz * ry);
        wOffY -= dwy + nw * ry + (nz * rx - nx * rz);
        wOffZ -= dwz + nw * rz + (nx * ry - ny * rx);
      }
      quatToScaledAxisInto(nx, ny, nz, nw, tmp, 3);
      const njx = tmp[3], njy = tmp[4], njz = tmp[5];
      const nj2 = njx * njx + njy * njy + njz * njz, nTh = Math.sqrt(nj2);
      const invC2 = nTh < 1e-5
        ? 1 / 12 + nj2 / 720
        : (1 - (0.5 * nTh * Math.cos(0.5 * nTh)) / Math.sin(0.5 * nTh)) / nj2;
      const u1x = njy * wOffZ - njz * wOffY, u1y = njz * wOffX - njx * wOffZ, u1z = njx * wOffY - njy * wOffX;
      rVel[p] = wOffX - 0.5 * u1x + invC2 * (njy * u1z - njz * u1y);
      rVel[p + 1] = wOffY - 0.5 * u1y + invC2 * (njz * u1x - njx * u1z);
      rVel[p + 2] = wOffZ - 0.5 * u1z + invC2 * (njx * u1y - njy * u1x);
    }

    this.lastDstPos.set(dstP.subarray(0, n * 3));
    this.lastDstRot.set(dstR.subarray(0, n * 4));
    if (dstS) this.lastDstScale.set(dstS.subarray(0, n * 3));
    else this.lastDstScale.fill(1);
    if (dstPV) this.lastDstPosVel.set(dstPV.subarray(0, n * 3)); else this.lastDstPosVel.fill(0);
    if (dstRV) this.lastDstRotVel.set(dstRV.subarray(0, n * 3)); else this.lastDstRotVel.fill(0);
    if (dstSV) this.lastDstScaleVel.set(dstSV.subarray(0, n * 3)); else this.lastDstScaleVel.fill(0);
    this.hasLastDst = true;
    this.hasLastVel = Boolean(dstVel);
  }

  /** Transition directly from the last updated destination pose & tracked velocities to `dstPose`. */
  transitionFromCurrent(
    dstPose: InertializationPoseView,
    dstVel: InertializationVelocityView | null = null,
    halfLife?: number
  ): void {
    this.assertPose(dstPose, "dstPose");
    if (!this.hasLastDst) {
      this.lastDstPos.set(dstPose.positions.subarray(0, this.boneCount * 3));
      this.lastDstRot.set(dstPose.rotations.subarray(0, this.boneCount * 4));
      if (dstPose.scales) this.lastDstScale.set(dstPose.scales.subarray(0, this.boneCount * 3));
      this.hasLastDst = true;
      return;
    }
    this.transition(
      { boneCount: this.boneCount, positions: this.lastDstPos, rotations: this.lastDstRot, scales: this.lastDstScale },
      this.hasLastVel
        ? { positions: this.lastDstPosVel, rotations: this.lastDstRotVel, scales: this.lastDstScaleVel }
        : null,
      dstPose,
      dstVel,
      halfLife
    );
  }

  /** Decay all SoA offsets by `dt` seconds and write into `outPose` (`outPose` may alias `dstPose`; 0 allocs). */
  update(
    dstPose: InertializationPoseView,
    dt: number,
    outPose: InertializationPoseView,
    halfLife = this.halfLife
  ): InertializationPoseView {
    this.assertPose(dstPose, "dstPose");
    this.assertPose(outPose, "outPose");
    assertNonNegFinite(dt, "InertializationBlender.update: dt");
    assertNonNegFinite(halfLife, "InertializationBlender.update: halfLife");

    const n = this.boneCount;
    const pOff = this.posOffset, pVel = this.posVelocity;
    const rOff = this.rotOffset, rVel = this.rotVelocity;
    const sOff = this.scaleOffset, sVel = this.scaleVelocity;
    const dstP = dstPose.positions, dstR = dstPose.rotations, dstS = dstPose.scales;
    const outP = outPose.positions, outR = outPose.rotations, outS = outPose.scales;
    const tmp = this.tmp;

    const instant = dt > 0 && halfLife === 0;
    const y = (2 * LN2) / (halfLife + EPS);
    const eydt = dt > 0 && !instant ? Math.exp(-y * dt) : 1;
    const trackVel = dt > 1e-7 && this.hasLastDst;
    const invDt = trackVel ? 1 / dt : 0;

    for (let i = 0; i < n; i += 1) {
      const p = i * 3, q = i * 4;
      const dpx = dstP[p], dpy = dstP[p + 1], dpz = dstP[p + 2];
      const dsx = dstS ? dstS[p] : 1, dsy = dstS ? dstS[p + 1] : 1, dsz = dstS ? dstS[p + 2] : 1;
      const dqx = dstR[q], dqy = dstR[q + 1], dqz = dstR[q + 2], dqw = dstR[q + 3];

      if (trackVel) {
        this.lastDstPosVel[p] = (dpx - this.lastDstPos[p]) * invDt;
        this.lastDstPosVel[p + 1] = (dpy - this.lastDstPos[p + 1]) * invDt;
        this.lastDstPosVel[p + 2] = (dpz - this.lastDstPos[p + 2]) * invDt;
        this.lastDstScaleVel[p] = (dsx - this.lastDstScale[p]) * invDt;
        this.lastDstScaleVel[p + 1] = (dsy - this.lastDstScale[p + 1]) * invDt;
        this.lastDstScaleVel[p + 2] = (dsz - this.lastDstScale[p + 2]) * invDt;
        const pqx = -this.lastDstRot[q], pqy = -this.lastDstRot[q + 1];
        const pqz = -this.lastDstRot[q + 2], pqw = this.lastDstRot[q + 3];
        quatToScaledAxisInto(
          dqw * pqx + dqx * pqw + dqy * pqz - dqz * pqy,
          dqw * pqy - dqx * pqz + dqy * pqw + dqz * pqx,
          dqw * pqz + dqx * pqy - dqy * pqx + dqz * pqw,
          dqw * pqw - dqx * pqx - dqy * pqy - dqz * pqz,
          tmp,
          0
        );
        this.lastDstRotVel[p] = tmp[0] * invDt;
        this.lastDstRotVel[p + 1] = tmp[1] * invDt;
        this.lastDstRotVel[p + 2] = tmp[2] * invDt;
      }

      this.lastDstPos[p] = dpx; this.lastDstPos[p + 1] = dpy; this.lastDstPos[p + 2] = dpz;
      this.lastDstScale[p] = dsx; this.lastDstScale[p + 1] = dsy; this.lastDstScale[p + 2] = dsz;
      this.lastDstRot[q] = dqx; this.lastDstRot[q + 1] = dqy; this.lastDstRot[q + 2] = dqz; this.lastDstRot[q + 3] = dqw;

      if (instant) {
        pOff[p] = pOff[p + 1] = pOff[p + 2] = 0; pVel[p] = pVel[p + 1] = pVel[p + 2] = 0;
        sOff[p] = sOff[p + 1] = sOff[p + 2] = 0; sVel[p] = sVel[p + 1] = sVel[p + 2] = 0;
        rOff[q] = rOff[q + 1] = rOff[q + 2] = 0; rOff[q + 3] = 1;
        rVel[p] = rVel[p + 1] = rVel[p + 2] = 0;
      } else if (dt > 0) {
        for (let a = 0; a < 3; a += 1) {
          const k = p + a;
          const j1p = pVel[k] + pOff[k] * y;
          pOff[k] = eydt * (pOff[k] + j1p * dt);
          pVel[k] = eydt * (pVel[k] - j1p * y * dt);
          const j1s = sVel[k] + sOff[k] * y;
          sOff[k] = eydt * (sOff[k] + j1s * dt);
          sVel[k] = eydt * (sVel[k] - j1s * y * dt);
        }
        quatToScaledAxisInto(rOff[q], rOff[q + 1], rOff[q + 2], rOff[q + 3], tmp, 0);
        const j1x = rVel[p] + tmp[0] * y, j1y = rVel[p + 1] + tmp[1] * y, j1z = rVel[p + 2] + tmp[2] * y;
        rVel[p] = eydt * (rVel[p] - j1x * y * dt);
        rVel[p + 1] = eydt * (rVel[p + 1] - j1y * y * dt);
        rVel[p + 2] = eydt * (rVel[p + 2] - j1z * y * dt);
        scaledAxisToQuatInto(eydt * (tmp[0] + j1x * dt), eydt * (tmp[1] + j1y * dt), eydt * (tmp[2] + j1z * dt), rOff, q);
      }

      outP[p] = dpx + pOff[p]; outP[p + 1] = dpy + pOff[p + 1]; outP[p + 2] = dpz + pOff[p + 2];
      if (outS) { outS[p] = dsx + sOff[p]; outS[p + 1] = dsy + sOff[p + 1]; outS[p + 2] = dsz + sOff[p + 2]; }

      const ox = rOff[q], oy = rOff[q + 1], oz = rOff[q + 2], ow = rOff[q + 3];
      const fx = ow * dqx + ox * dqw + oy * dqz - oz * dqy;
      const fy = ow * dqy - ox * dqz + oy * dqw + oz * dqx;
      const fz = ow * dqz + ox * dqy - oy * dqx + oz * dqw;
      const fw = ow * dqw - ox * dqx - oy * dqy - oz * dqz;
      const fInv = 1 / (Math.hypot(fx, fy, fz, fw) || 1);
      outR[q] = fx * fInv; outR[q + 1] = fy * fInv; outR[q + 2] = fz * fInv; outR[q + 3] = fw * fInv;
    }

    this.hasLastDst = true;
    if (trackVel) this.hasLastVel = true;
    return outPose;
  }

  getOffsetMagnitude(): number {
    let maxMag = 0;
    for (let i = 0; i < this.boneCount; i += 1) {
      const p = i * 3, q = i * 4;
      const pMag = Math.hypot(this.posOffset[p], this.posOffset[p + 1], this.posOffset[p + 2]);
      const sMag = Math.hypot(this.scaleOffset[p], this.scaleOffset[p + 1], this.scaleOffset[p + 2]);
      const rMag = 2 * Math.atan2(Math.hypot(this.rotOffset[q], this.rotOffset[q + 1], this.rotOffset[q + 2]), Math.abs(this.rotOffset[q + 3]));
      const total = pMag + sMag + rMag;
      if (total > maxMag) maxMag = total;
    }
    return maxMag;
  }

  isSettled(epsilon = 1e-3): boolean {
    return this.getOffsetMagnitude() <= epsilon;
  }

  reset(): void {
    this.posOffset.fill(0); this.posVelocity.fill(0);
    this.rotOffset.fill(0); this.rotVelocity.fill(0);
    this.scaleOffset.fill(0); this.scaleVelocity.fill(0);
    this.lastDstPos.fill(0); this.lastDstRot.fill(0); this.lastDstScale.fill(1);
    this.lastDstPosVel.fill(0); this.lastDstRotVel.fill(0); this.lastDstScaleVel.fill(0);
    for (let i = 0; i < this.boneCount; i += 1) {
      this.rotOffset[i * 4 + 3] = 1;
      this.lastDstRot[i * 4 + 3] = 1;
    }
    this.hasLastDst = false;
    this.hasLastVel = false;
  }

  private assertPose(pose: InertializationPoseView, label: string): void {
    if (!pose || pose.boneCount !== this.boneCount) {
      throw new RangeError(`InertializationBlender: ${label}.boneCount must equal ${this.boneCount}.`);
    }
    if (pose.positions.length < this.boneCount * 3 || pose.rotations.length < this.boneCount * 4) {
      throw new RangeError(`InertializationBlender: ${label} typed arrays are too small.`);
    }
  }
}

/* ========================================================================= */
/* 3. UE5-Style BlendStack Fallback                                          */
/* ========================================================================= */

export interface BlendStackOptions {
  readonly maxLayers?: number;
  readonly defaultBlendTime?: number;
}

export interface BlendStackLayerState {
  readonly clipIndex: number;
  readonly clipTime: number;
  readonly weight: number;
  readonly blendTime: number;
}

/** UE5-style `BlendStack` fallback with preallocated pose buffers and smoothstep layer culling. */
export class BlendStack {
  readonly boneCount: number;
  readonly maxLayers: number;
  readonly defaultBlendTime: number;
  private readonly clipIndices: Int32Array;
  private readonly clipTimes: Float32Array;
  private readonly blendElapsed: Float32Array;
  private readonly blendDurations: Float32Array;
  private readonly layerWeights: Float32Array;
  private readonly sampleView: InertializationPoseView;
  private count = 0;

  constructor(boneCount: number, options: BlendStackOptions = {}) {
    if (!Number.isInteger(boneCount) || boneCount <= 0) {
      throw new RangeError("BlendStack: boneCount must be a positive integer.");
    }
    const maxLayers = options.maxLayers ?? 4;
    const defaultBlendTime = options.defaultBlendTime ?? 0.2;
    if (!Number.isInteger(maxLayers) || maxLayers <= 0) {
      throw new RangeError("BlendStack: maxLayers must be a positive integer.");
    }
    assertNonNegFinite(defaultBlendTime, "BlendStack: defaultBlendTime");
    this.boneCount = boneCount;
    this.maxLayers = maxLayers;
    this.defaultBlendTime = defaultBlendTime;
    this.clipIndices = new Int32Array(maxLayers);
    this.clipTimes = new Float32Array(maxLayers);
    this.blendElapsed = new Float32Array(maxLayers);
    this.blendDurations = new Float32Array(maxLayers);
    this.layerWeights = new Float32Array(maxLayers);
    this.sampleView = {
      boneCount,
      positions: new Float32Array(boneCount * 3),
      rotations: new Float32Array(boneCount * 4),
      scales: new Float32Array(boneCount * 3)
    };
  }

  get activeLayerCount(): number { return this.count; }

  push(clipIndex: number, clipTime: number, blendTime = this.defaultBlendTime): void {
    if (!Number.isInteger(clipIndex) || clipIndex < 0) {
      throw new RangeError("BlendStack.push: clipIndex must be a non-negative integer.");
    }
    assertNonNegFinite(clipTime, "BlendStack.push: clipTime");
    assertNonNegFinite(blendTime, "BlendStack.push: blendTime");
    const nextCount = Math.min(this.count + 1, this.maxLayers);
    for (let i = nextCount - 1; i >= 1; i -= 1) {
      this.clipIndices[i] = this.clipIndices[i - 1];
      this.clipTimes[i] = this.clipTimes[i - 1];
      this.blendElapsed[i] = this.blendElapsed[i - 1];
      this.blendDurations[i] = this.blendDurations[i - 1];
      this.layerWeights[i] = this.layerWeights[i - 1];
    }
    this.clipIndices[0] = clipIndex;
    this.clipTimes[0] = clipTime;
    this.blendElapsed[0] = 0;
    this.blendDurations[0] = this.count === 0 ? 0 : blendTime;
    this.layerWeights[0] = this.count === 0 || blendTime === 0 ? 1 : 0;
    this.count = nextCount;
    this.recomputeWeights();
  }

  advance(dt: number): void {
    assertNonNegFinite(dt, "BlendStack.advance: dt");
    for (let i = 0; i < this.count; i += 1) {
      this.clipTimes[i] += dt;
      this.blendElapsed[i] += dt;
    }
    this.recomputeWeights();
  }

  private recomputeWeights(): void {
    if (this.count === 0) return;
    let remaining = 1, keep = 0;
    for (let i = 0; i < this.count; i += 1) {
      const dur = this.blendDurations[i];
      const a = dur <= 1e-6 ? 1 : Math.min(1, this.blendElapsed[i] / dur);
      const w = i === this.count - 1 ? remaining : remaining * (a * a * (3 - 2 * a));
      this.layerWeights[i] = w;
      remaining -= w;
      keep = i + 1;
      if (remaining <= 1e-4) { this.layerWeights[i] += remaining; break; }
    }
    this.count = keep;
  }

  evaluate(
    sampleClipPose: (clipIndex: number, clipTime: number, outPose: InertializationPoseView) => void,
    outPose: InertializationPoseView
  ): InertializationPoseView {
    if (this.count === 0) return outPose;
    const n = this.boneCount;
    const sPos = this.sampleView.positions, sRot = this.sampleView.rotations, sScale = this.sampleView.scales!;
    outPose.positions.fill(0);
    outPose.rotations.fill(0);
    outPose.scales?.fill(0);

    for (let l = 0; l < this.count; l += 1) {
      const w = this.layerWeights[l];
      if (w <= 1e-6) continue;
      sampleClipPose(this.clipIndices[l], this.clipTimes[l], this.sampleView);
      for (let i = 0; i < n; i += 1) {
        const p = i * 3, q = i * 4;
        outPose.positions[p] += sPos[p] * w;
        outPose.positions[p + 1] += sPos[p + 1] * w;
        outPose.positions[p + 2] += sPos[p + 2] * w;
        if (outPose.scales) {
          outPose.scales[p] += sScale[p] * w;
          outPose.scales[p + 1] += sScale[p + 1] * w;
          outPose.scales[p + 2] += sScale[p + 2] * w;
        }
        const dot =
          outPose.rotations[q] * sRot[q] + outPose.rotations[q + 1] * sRot[q + 1] +
          outPose.rotations[q + 2] * sRot[q + 2] + outPose.rotations[q + 3] * sRot[q + 3];
        const sw = dot < 0 ? -w : w;
        outPose.rotations[q] += sRot[q] * sw;
        outPose.rotations[q + 1] += sRot[q + 1] * sw;
        outPose.rotations[q + 2] += sRot[q + 2] * sw;
        outPose.rotations[q + 3] += sRot[q + 3] * sw;
      }
    }
    for (let i = 0; i < n; i += 1) {
      const q = i * 4;
      const len = Math.hypot(outPose.rotations[q], outPose.rotations[q + 1], outPose.rotations[q + 2], outPose.rotations[q + 3]);
      if (len > 1e-8) {
        const inv = 1 / len;
        outPose.rotations[q] *= inv; outPose.rotations[q + 1] *= inv;
        outPose.rotations[q + 2] *= inv; outPose.rotations[q + 3] *= inv;
      } else {
        outPose.rotations[q + 3] = 1;
      }
    }
    return outPose;
  }

  getLayers(): BlendStackLayerState[] {
    const out: BlendStackLayerState[] = [];
    for (let i = 0; i < this.count; i += 1) {
      out.push({ clipIndex: this.clipIndices[i], clipTime: this.clipTimes[i], weight: this.layerWeights[i], blendTime: this.blendDurations[i] });
    }
    return out;
  }

  reset(): void { this.count = 0; }
}

/* ========================================================================= */
/* 4. Holden Capsule Trajectory Predictor (`springCharacterUpdate`)          */
/* ========================================================================= */

export interface CharacterCapsuleState {
  posX: number; posZ: number; velX: number; velZ: number;
  accX: number; accZ: number; facingYaw: number; angularVel: number;
}

function wrapAngle(rad: number): number {
  let a = (rad + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** Closed-form Daniel Holden critically damped capsule updater (`spring_character_update`). */
export function springCharacterUpdate(
  state: CharacterCapsuleState,
  desiredVelX: number, desiredVelZ: number, desiredYaw: number,
  velocityHalflife: number, rotationHalflife: number, dt: number,
  out?: CharacterCapsuleState
): CharacterCapsuleState {
  assertNonNegFinite(dt, "springCharacterUpdate: dt");
  assertNonNegFinite(velocityHalflife, "springCharacterUpdate: velocityHalflife");
  assertNonNegFinite(rotationHalflife, "springCharacterUpdate: rotationHalflife");
  const dst = out ?? { ...state };
  if (dt === 0) {
    dst.posX = state.posX; dst.posZ = state.posZ; dst.velX = state.velX; dst.velZ = state.velZ;
    dst.accX = state.accX; dst.accZ = state.accZ; dst.facingYaw = state.facingYaw; dst.angularVel = state.angularVel;
    return dst;
  }
  const yv = (2 * LN2) / (velocityHalflife + EPS), invYv = 1 / yv, invYv2 = invYv * invYv;
  const j0x = state.velX - desiredVelX, j0z = state.velZ - desiredVelZ;
  const j1x = state.accX + j0x * yv, j1z = state.accZ + j0z * yv;
  const eyv = Math.exp(-yv * dt);
  dst.posX = eyv * (-j1x * invYv2 - (j0x + j1x * dt) * invYv) + j1x * invYv2 + j0x * invYv + desiredVelX * dt + state.posX;
  dst.posZ = eyv * (-j1z * invYv2 - (j0z + j1z * dt) * invYv) + j1z * invYv2 + j0z * invYv + desiredVelZ * dt + state.posZ;
  dst.velX = eyv * (j0x + j1x * dt) + desiredVelX;
  dst.velZ = eyv * (j0z + j1z * dt) + desiredVelZ;
  dst.accX = eyv * (state.accX - j1x * yv * dt);
  dst.accZ = eyv * (state.accZ - j1z * yv * dt);

  const yr = (2 * LN2) / (rotationHalflife + EPS);
  const dYaw = wrapAngle(state.facingYaw - desiredYaw);
  const j1r = state.angularVel + dYaw * yr;
  const eyr = Math.exp(-yr * dt);
  dst.facingYaw = wrapAngle(desiredYaw + eyr * (dYaw + j1r * dt));
  dst.angularVel = eyr * (state.angularVel - j1r * yr * dt);
  return dst;
}

/** Predict character-local XZ trajectory positions (15..20) & facing vectors (21..26) at 0.33/0.67/1.0s. */
export function predictCharacterTrajectory(
  state: CharacterCapsuleState,
  desiredVelX: number, desiredVelZ: number, desiredYaw: number,
  velocityHalflife: number, rotationHalflife: number, outFeatures: Float32Array
): Float32Array {
  if (outFeatures.length < MOTION_FEATURE_DIM) {
    throw new RangeError(`predictCharacterTrajectory: outFeatures requires length >= ${MOTION_FEATURE_DIM}.`);
  }
  const cos0 = Math.cos(-state.facingYaw), sin0 = Math.sin(-state.facingYaw);
  const tmp: CharacterCapsuleState = { ...state };
  for (let h = 0; h < 3; h += 1) {
    springCharacterUpdate(state, desiredVelX, desiredVelZ, desiredYaw, velocityHalflife, rotationHalflife, TRAJECTORY_HORIZONS[h], tmp);
    const dx = tmp.posX - state.posX, dz = tmp.posZ - state.posZ;
    outFeatures[15 + h * 2] = dx * cos0 - dz * sin0;
    outFeatures[16 + h * 2] = dx * sin0 + dz * cos0;
    const relYaw = tmp.facingYaw - state.facingYaw;
    outFeatures[21 + h * 2] = Math.sin(relYaw);
    outFeatures[22 + h * 2] = Math.cos(relYaw);
  }
  return outFeatures;
}

/* ========================================================================= */
/* 5. MotionMatchingDatabase (27-D Stride-28 + 2-Level AABB BVH)             */
/* ========================================================================= */

export interface FeatureWeights {
  readonly footPos?: number;
  readonly footVel?: number;
  readonly hipsVel?: number;
  readonly trajectoryPos?: number;
  readonly trajectoryDir?: number;
  readonly perFeature?: Readonly<ArrayLike<number>>;
}

export interface SearchFilter {
  readonly requiredTags?: number;
  readonly anyOfTags?: number;
  readonly excludedTags?: number;
  readonly clipIndex?: number;
}

export interface MotionSearchOptions {
  readonly filter?: SearchFilter;
  readonly currentFrame?: number;
  readonly continuingBias?: number;
  readonly ignoreNear?: number;
  readonly queryIsNormalized?: boolean;
}

export interface MotionSearchResult {
  readonly frameIndex: number;
  readonly clipIndex: number;
  readonly clipTime: number;
  readonly cost: number;
  readonly largeBlocksVisited: number;
  readonly smallBlocksVisited: number;
  readonly framesEvaluated: number;
}

export interface MotionMatchingDatabaseConfig {
  readonly features: Float32Array;
  readonly frameCount: number;
  readonly inputStride?: 27 | 28;
  readonly sampleRate?: number;
  readonly frameTags?: Uint32Array;
  readonly frameClipIndices?: Int32Array;
  readonly frameTimes?: Float32Array;
  readonly weights?: FeatureWeights;
  readonly minStdDev?: number;
  readonly samplePose?: (clipIndex: number, clipTime: number, outPose: InertializationPoseView) => void;
  readonly boneCount?: number;
}

function buildWeightVector(weights?: FeatureWeights): Float32Array {
  const out = new Float32Array(MOTION_FEATURE_DIM);
  if (weights?.perFeature) {
    if (weights.perFeature.length < MOTION_FEATURE_DIM) {
      throw new RangeError(`FeatureWeights.perFeature requires at least ${MOTION_FEATURE_DIM} entries.`);
    }
    for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
      assertNonNegFinite(weights.perFeature[d], `FeatureWeights.perFeature[${d}]`);
      out[d] = weights.perFeature[d];
    }
    return out;
  }
  const fp = weights?.footPos ?? 0.75, fv = weights?.footVel ?? 1.0, hv = weights?.hipsVel ?? 1.0;
  const tp = weights?.trajectoryPos ?? 1.0, td = weights?.trajectoryDir ?? 1.5;
  for (const w of [fp, fv, hv, tp, td]) assertNonNegFinite(w, "FeatureWeights");
  out.fill(fp, 0, 6); out.fill(fv, 6, 12); out.fill(hv, 12, 15); out.fill(tp, 15, 21); out.fill(td, 21, 27);
  return out;
}

function frameDistSq(q: Float32Array, feats: Float32Array, base: number): number {
  let sum = 0;
  for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) { const diff = q[d] - feats[base + d]; sum += diff * diff; }
  return sum;
}

function aabbDistSq(q: Float32Array, bMin: Float32Array, bMax: Float32Array, base: number): number {
  let sum = 0;
  for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
    const qv = q[d], mn = bMin[base + d], mx = bMax[base + d];
    const diff = qv - (qv < mn ? mn : qv > mx ? mx : qv);
    sum += diff * diff;
  }
  return sum;
}

/** 27-D stride-28 feature database with 2-level AABB BVH (`BOUND_SMALL=16`, `BOUND_LARGE=64`). */
export class MotionMatchingDatabase {
  readonly frameCount: number;
  readonly sampleRate: number;
  readonly boneCount: number;
  readonly featureMean = new Float32Array(MOTION_FEATURE_DIM);
  readonly featureStd = new Float32Array(MOTION_FEATURE_DIM);
  readonly featureInvScale = new Float32Array(MOTION_FEATURE_DIM);
  readonly featureWeights: Float32Array;
  readonly normalizedFeatures: Float32Array;
  readonly frameTags: Uint32Array;
  readonly frameClipIndices: Int32Array;
  readonly frameTimes: Float32Array;
  readonly smallBlockCount: number;
  readonly largeBlockCount: number;
  readonly boundSmallMin: Float32Array;
  readonly boundSmallMax: Float32Array;
  readonly boundLargeMin: Float32Array;
  readonly boundLargeMax: Float32Array;
  private readonly boundSmallOrMask: Uint32Array;
  private readonly boundSmallAndMask: Uint32Array;
  private readonly boundLargeOrMask: Uint32Array;
  private readonly boundLargeAndMask: Uint32Array;
  private readonly queryScratch = new Float32Array(MOTION_FEATURE_STRIDE);
  readonly samplePose?: (clipIndex: number, clipTime: number, outPose: InertializationPoseView) => void;

  constructor(config: MotionMatchingDatabaseConfig) {
    if (!config || !Number.isInteger(config.frameCount) || config.frameCount <= 0) {
      throw new RangeError("MotionMatchingDatabase: frameCount must be a positive integer.");
    }
    const n = config.frameCount;
    const stride = config.inputStride ?? (config.features.length === n * 28 ? 28 : config.features.length === n * 27 ? 27 : 0);
    if ((stride !== 27 && stride !== 28) || config.features.length < n * stride) {
      throw new RangeError(`MotionMatchingDatabase: features length (${config.features.length}) incompatible with frameCount (${n}).`);
    }
    const sampleRate = config.sampleRate ?? 60;
    const minStdDev = config.minStdDev ?? 1e-4;
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError("MotionMatchingDatabase: sampleRate must be positive.");
    if (!Number.isFinite(minStdDev) || minStdDev <= 0) throw new RangeError("MotionMatchingDatabase: minStdDev must be positive.");

    this.frameCount = n;
    this.sampleRate = sampleRate;
    this.boneCount = config.boneCount ?? 0;
    this.samplePose = config.samplePose;
    this.featureWeights = buildWeightVector(config.weights);
    this.frameTags = config.frameTags ? new Uint32Array(config.frameTags.subarray(0, n)) : new Uint32Array(n);
    this.frameClipIndices = config.frameClipIndices ? new Int32Array(config.frameClipIndices.subarray(0, n)) : new Int32Array(n);
    this.frameTimes = config.frameTimes ? new Float32Array(config.frameTimes.subarray(0, n)) : new Float32Array(n);
    if (!config.frameTimes) for (let i = 0; i < n; i += 1) this.frameTimes[i] = i / sampleRate;

    this.normalizedFeatures = new Float32Array(n * MOTION_FEATURE_STRIDE);
    const sum = new Float64Array(MOTION_FEATURE_DIM);
    const sq = new Float64Array(MOTION_FEATURE_DIM);
    for (let i = 0; i < n; i += 1) {
      const base = i * stride;
      for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) sum[d] += config.features[base + d];
    }
    for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) this.featureMean[d] = sum[d] / n;
    for (let i = 0; i < n; i += 1) {
      const base = i * stride;
      for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
        const diff = config.features[base + d] - this.featureMean[d];
        sq[d] += diff * diff;
      }
    }
    for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
      const std = Math.sqrt(sq[d] / n);
      const safe = std > minStdDev ? std : 1.0;
      this.featureStd[d] = safe;
      this.featureInvScale[d] = this.featureWeights[d] / safe;
    }
    for (let i = 0; i < n; i += 1) {
      const sb = i * stride, db = i * MOTION_FEATURE_STRIDE;
      for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
        this.normalizedFeatures[db + d] = (config.features[sb + d] - this.featureMean[d]) * this.featureInvScale[d];
      }
    }

    this.smallBlockCount = Math.ceil(n / BOUND_SMALL);
    this.largeBlockCount = Math.ceil(n / BOUND_LARGE);
    this.boundSmallMin = new Float32Array(this.smallBlockCount * MOTION_FEATURE_STRIDE);
    this.boundSmallMax = new Float32Array(this.smallBlockCount * MOTION_FEATURE_STRIDE);
    this.boundLargeMin = new Float32Array(this.largeBlockCount * MOTION_FEATURE_STRIDE);
    this.boundLargeMax = new Float32Array(this.largeBlockCount * MOTION_FEATURE_STRIDE);
    this.boundSmallOrMask = new Uint32Array(this.smallBlockCount);
    this.boundSmallAndMask = new Uint32Array(this.smallBlockCount);
    this.boundLargeOrMask = new Uint32Array(this.largeBlockCount);
    this.boundLargeAndMask = new Uint32Array(this.largeBlockCount);
    this.buildBounds();
  }

  private buildBounds(): void {
    const feats = this.normalizedFeatures, n = this.frameCount;
    for (let sb = 0; sb < this.smallBlockCount; sb += 1) {
      const start = sb * BOUND_SMALL, end = Math.min(n, start + BOUND_SMALL), bBase = sb * MOTION_FEATURE_STRIDE;
      let orM = 0, andM = 0xffffffff >>> 0;
      for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
        const v = feats[start * MOTION_FEATURE_STRIDE + d];
        this.boundSmallMin[bBase + d] = v; this.boundSmallMax[bBase + d] = v;
      }
      for (let i = start; i < end; i += 1) {
        orM = (orM | this.frameTags[i]) >>> 0;
        andM = (andM & this.frameTags[i]) >>> 0;
        const fBase = i * MOTION_FEATURE_STRIDE;
        for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
          const v = feats[fBase + d];
          if (v < this.boundSmallMin[bBase + d]) this.boundSmallMin[bBase + d] = v;
          if (v > this.boundSmallMax[bBase + d]) this.boundSmallMax[bBase + d] = v;
        }
      }
      this.boundSmallOrMask[sb] = orM; this.boundSmallAndMask[sb] = andM;
    }
    const perL = BOUND_LARGE / BOUND_SMALL;
    for (let lb = 0; lb < this.largeBlockCount; lb += 1) {
      const sStart = lb * perL, sEnd = Math.min(this.smallBlockCount, sStart + perL), lBase = lb * MOTION_FEATURE_STRIDE;
      let orM = 0, andM = 0xffffffff >>> 0;
      for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
        this.boundLargeMin[lBase + d] = this.boundSmallMin[sStart * MOTION_FEATURE_STRIDE + d];
        this.boundLargeMax[lBase + d] = this.boundSmallMax[sStart * MOTION_FEATURE_STRIDE + d];
      }
      for (let sb = sStart; sb < sEnd; sb += 1) {
        orM = (orM | this.boundSmallOrMask[sb]) >>> 0;
        andM = (andM & this.boundSmallAndMask[sb]) >>> 0;
        const sBase = sb * MOTION_FEATURE_STRIDE;
        for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) {
          if (this.boundSmallMin[sBase + d] < this.boundLargeMin[lBase + d]) this.boundLargeMin[lBase + d] = this.boundSmallMin[sBase + d];
          if (this.boundSmallMax[sBase + d] > this.boundLargeMax[lBase + d]) this.boundLargeMax[lBase + d] = this.boundSmallMax[sBase + d];
        }
      }
      this.boundLargeOrMask[lb] = orM; this.boundLargeAndMask[lb] = andM;
    }
  }

  normalizeQuery(rawQuery: ArrayLike<number>, out = new Float32Array(MOTION_FEATURE_STRIDE)): Float32Array {
    if (!rawQuery || rawQuery.length < MOTION_FEATURE_DIM) {
      throw new RangeError(`MotionMatchingDatabase.normalizeQuery: requires >= ${MOTION_FEATURE_DIM} values.`);
    }
    for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) out[d] = (rawQuery[d] - this.featureMean[d]) * this.featureInvScale[d];
    if (out.length >= MOTION_FEATURE_STRIDE) out[27] = 0;
    return out;
  }

  copyNormalizedFrame(frameIndex: number, out: Float32Array): Float32Array {
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= this.frameCount) {
      throw new RangeError(`MotionMatchingDatabase: frameIndex ${frameIndex} out of bounds.`);
    }
    out.set(this.normalizedFeatures.subarray(frameIndex * MOTION_FEATURE_STRIDE, frameIndex * MOTION_FEATURE_STRIDE + MOTION_FEATURE_DIM));
    return out;
  }

  /** 2-level AABB BVH search rejecting blocks when squared AABB dist >= `bestCost` (bit-exact with brute force). */
  search(query: ArrayLike<number>, options: MotionSearchOptions = {}): MotionSearchResult {
    return this.runSearch(query, options, true);
  }

  /** Exhaustive brute-force reference oracle sharing exact filter/bias/ignoreNear semantics. */
  searchBruteForce(query: ArrayLike<number>, options: MotionSearchOptions = {}): MotionSearchResult {
    return this.runSearch(query, options, false);
  }

  private runSearch(query: ArrayLike<number>, options: MotionSearchOptions, useBvh: boolean): MotionSearchResult {
    if (!query || query.length < MOTION_FEATURE_DIM) {
      throw new RangeError(`MotionMatchingDatabase: query requires >= ${MOTION_FEATURE_DIM} features.`);
    }
    const q = this.queryScratch;
    if (options.queryIsNormalized) {
      for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) q[d] = query[d];
    } else {
      for (let d = 0; d < MOTION_FEATURE_DIM; d += 1) q[d] = (query[d] - this.featureMean[d]) * this.featureInvScale[d];
    }
    q[27] = 0;

    const f = options.filter;
    const req = (f?.requiredTags ?? 0) >>> 0, anyOf = (f?.anyOfTags ?? 0) >>> 0, excl = (f?.excludedTags ?? 0) >>> 0;
    const clipF = f?.clipIndex;
    const cur = options.currentFrame ?? -1;
    const bias = options.continuingBias ?? 0;
    const ignoreNear = options.ignoreNear ?? 0;
    assertNonNegFinite(bias, "MotionMatchingDatabase.search: continuingBias");
    if (!Number.isInteger(ignoreNear) || ignoreNear < 0) {
      throw new RangeError("MotionMatchingDatabase.search: ignoreNear must be a non-negative integer.");
    }

    const feats = this.normalizedFeatures;
    let bestFrame = -1, bestCost = Number.POSITIVE_INFINITY;
    let largeVisited = 0, smallVisited = 0, framesEvaluated = 0;
    const curClip = cur >= 0 && cur < this.frameCount ? this.frameClipIndices[cur] : -1;

    if (cur >= 0 && cur < this.frameCount && this.passesFilter(cur, req, anyOf, excl, clipF)) {
      bestFrame = cur;
      bestCost = frameDistSq(q, feats, cur * MOTION_FEATURE_STRIDE) - bias;
      framesEvaluated += 1;
    }

    if (!useBvh) {
      for (let i = 0; i < this.frameCount; i += 1) {
        if (i === cur) continue;
        if (ignoreNear > 0 && cur >= 0 && this.frameClipIndices[i] === curClip && Math.abs(i - cur) <= ignoreNear) continue;
        if (!this.passesFilter(i, req, anyOf, excl, clipF)) continue;
        framesEvaluated += 1;
        const c = frameDistSq(q, feats, i * MOTION_FEATURE_STRIDE);
        if (c < bestCost) { bestCost = c; bestFrame = i; }
      }
      return {
        frameIndex: bestFrame, clipIndex: bestFrame >= 0 ? this.frameClipIndices[bestFrame] : -1,
        clipTime: bestFrame >= 0 ? this.frameTimes[bestFrame] : 0, cost: bestFrame >= 0 ? bestCost : Number.POSITIVE_INFINITY,
        largeBlocksVisited: this.largeBlockCount, smallBlocksVisited: this.smallBlockCount, framesEvaluated
      };
    }

    const perL = BOUND_LARGE / BOUND_SMALL;
    for (let lb = 0; lb < this.largeBlockCount; lb += 1) {
      if (this.blockPruned(this.boundLargeOrMask[lb], this.boundLargeAndMask[lb], req, anyOf, excl)) continue;
      if (aabbDistSq(q, this.boundLargeMin, this.boundLargeMax, lb * MOTION_FEATURE_STRIDE) >= bestCost) continue;
      largeVisited += 1;
      const sStart = lb * perL, sEnd = Math.min(this.smallBlockCount, sStart + perL);
      for (let sb = sStart; sb < sEnd; sb += 1) {
        if (this.blockPruned(this.boundSmallOrMask[sb], this.boundSmallAndMask[sb], req, anyOf, excl)) continue;
        if (aabbDistSq(q, this.boundSmallMin, this.boundSmallMax, sb * MOTION_FEATURE_STRIDE) >= bestCost) continue;
        smallVisited += 1;
        const fStart = sb * BOUND_SMALL, fEnd = Math.min(this.frameCount, fStart + BOUND_SMALL);
        for (let i = fStart; i < fEnd; i += 1) {
          if (i === cur) continue;
          if (ignoreNear > 0 && cur >= 0 && this.frameClipIndices[i] === curClip && Math.abs(i - cur) <= ignoreNear) continue;
          if (!this.passesFilter(i, req, anyOf, excl, clipF)) continue;
          framesEvaluated += 1;
          const c = frameDistSq(q, feats, i * MOTION_FEATURE_STRIDE);
          if (c < bestCost) { bestCost = c; bestFrame = i; }
        }
      }
    }
    return {
      frameIndex: bestFrame, clipIndex: bestFrame >= 0 ? this.frameClipIndices[bestFrame] : -1,
      clipTime: bestFrame >= 0 ? this.frameTimes[bestFrame] : 0, cost: bestFrame >= 0 ? bestCost : Number.POSITIVE_INFINITY,
      largeBlocksVisited: largeVisited, smallBlocksVisited: smallVisited, framesEvaluated
    };
  }

  private passesFilter(i: number, req: number, anyOf: number, excl: number, clipF?: number): boolean {
    if (clipF !== undefined && this.frameClipIndices[i] !== clipF) return false;
    const tag = this.frameTags[i];
    if (req !== 0 && ((tag & req) >>> 0) !== req) return false;
    if (anyOf !== 0 && ((tag & anyOf) >>> 0) === 0) return false;
    if (excl !== 0 && ((tag & excl) >>> 0) !== 0) return false;
    return true;
  }

  private blockPruned(orM: number, andM: number, req: number, anyOf: number, excl: number): boolean {
    return (req !== 0 && ((orM & req) >>> 0) !== req) ||
      (anyOf !== 0 && ((orM & anyOf) >>> 0) === 0) ||
      (excl !== 0 && ((andM & excl) >>> 0) !== 0);
  }
}

/* ========================================================================= */
/* 6. MotionMatcher Controller (BVH + Inertialization + BlendStack Fallback) */
/* ========================================================================= */

export type MotionBlendMode = "inertialization" | "blend-stack";

export interface MotionMatcherOptions {
  readonly boneCount?: number;
  readonly blendMode?: MotionBlendMode;
  readonly searchInterval?: number;
  readonly halfLife?: number;
  readonly blendTime?: number;
  readonly maxBlendStackLayers?: number;
  readonly continuingBias?: number;
  readonly ignoreNear?: number;
  readonly velocityHalflife?: number;
  readonly rotationHalflife?: number;
  readonly initialFrame?: number;
}

export interface MotionMatcherInput {
  readonly dt: number;
  readonly desiredVelX: number;
  readonly desiredVelZ: number;
  readonly desiredYaw?: number;
  readonly filter?: SearchFilter;
  readonly forceSearch?: boolean;
  readonly poseFeatures?: ArrayLike<number>;
}

export interface MotionMatcherStepResult {
  readonly frameIndex: number;
  readonly clipIndex: number;
  readonly clipTime: number;
  readonly switched: boolean;
  readonly searchCost: number;
  readonly blendMode: MotionBlendMode;
  readonly activeBlendLayers: number;
  readonly capsule: Readonly<CharacterCapsuleState>;
}

/** End-to-end Motion Matching controller with Holden trajectory, BVH, inertialization & BlendStack. */
export class MotionMatcher {
  readonly database: MotionMatchingDatabase;
  readonly inertializer: InertializationBlender | null;
  readonly blendStack: BlendStack | null;
  blendMode: MotionBlendMode;

  private readonly searchInterval: number;
  private readonly halfLife: number;
  private readonly blendTime: number;
  private readonly continuingBias: number;
  private readonly ignoreNear: number;
  private readonly velocityHalflife: number;
  private readonly rotationHalflife: number;
  private readonly capsule: CharacterCapsuleState = {
    posX: 0, posZ: 0, velX: 0, velZ: 0, accX: 0, accZ: 0, facingYaw: 0, angularVel: 0
  };
  private readonly queryBuf = new Float32Array(MOTION_FEATURE_STRIDE);
  private readonly scratchPose: InertializationPoseView | null;
  private currentFrame: number;
  private currentClipIndex: number;
  private currentClipTime: number;
  private timeSinceSearch = 0;
  private lastCost = 0;

  constructor(database: MotionMatchingDatabase, options: MotionMatcherOptions = {}) {
    if (!database) throw new RangeError("MotionMatcher: database is required.");
    this.database = database;
    const boneCount = options.boneCount ?? database.boneCount;
    this.blendMode = options.blendMode ?? "inertialization";
    this.searchInterval = options.searchInterval ?? 0.1;
    this.halfLife = options.halfLife ?? 0.12;
    this.blendTime = options.blendTime ?? 0.2;
    this.continuingBias = options.continuingBias ?? 0.05;
    this.ignoreNear = options.ignoreNear ?? 6;
    this.velocityHalflife = options.velocityHalflife ?? 0.25;
    this.rotationHalflife = options.rotationHalflife ?? 0.18;
    assertNonNegFinite(this.searchInterval, "MotionMatcher: searchInterval");
    const initFrame = options.initialFrame ?? 0;
    if (!Number.isInteger(initFrame) || initFrame < 0 || initFrame >= database.frameCount) {
      throw new RangeError("MotionMatcher: initialFrame out of database range.");
    }
    this.currentFrame = initFrame;
    this.currentClipIndex = database.frameClipIndices[initFrame];
    this.currentClipTime = database.frameTimes[initFrame];
    if (boneCount > 0) {
      this.inertializer = new InertializationBlender(boneCount, { halfLife: this.halfLife });
      this.blendStack = new BlendStack(boneCount, { maxLayers: options.maxBlendStackLayers ?? 4, defaultBlendTime: this.blendTime });
      this.scratchPose = { boneCount, positions: new Float32Array(boneCount * 3), rotations: new Float32Array(boneCount * 4), scales: new Float32Array(boneCount * 3) };
      this.blendStack.push(this.currentClipIndex, this.currentClipTime, 0);
    } else {
      this.inertializer = null; this.blendStack = null; this.scratchPose = null;
    }
  }

  getCapsule(): Readonly<CharacterCapsuleState> { return this.capsule; }

  update(input: MotionMatcherInput, outPose?: InertializationPoseView): MotionMatcherStepResult {
    assertNonNegFinite(input.dt, "MotionMatcher.update: dt");
    const speed = Math.hypot(input.desiredVelX, input.desiredVelZ);
    const desiredYaw = input.desiredYaw ?? (speed > 1e-4 ? Math.atan2(input.desiredVelX, input.desiredVelZ) : this.capsule.facingYaw);
    springCharacterUpdate(this.capsule, input.desiredVelX, input.desiredVelZ, desiredYaw, this.velocityHalflife, this.rotationHalflife, input.dt, this.capsule);

    this.currentClipTime += input.dt;
    this.timeSinceSearch += input.dt;
    const stepF = Math.round(input.dt * this.database.sampleRate);
    if (stepF > 0 && this.currentFrame + stepF < this.database.frameCount && this.database.frameClipIndices[this.currentFrame + stepF] === this.currentClipIndex) {
      this.currentFrame += stepF;
    }

    let switched = false;
    if (input.forceSearch || this.timeSinceSearch >= this.searchInterval) {
      this.timeSinceSearch = 0;
      const q = this.queryBuf;
      if (input.poseFeatures && input.poseFeatures.length >= 15) {
        for (let d = 0; d < 15; d += 1) q[d] = input.poseFeatures[d];
      } else {
        const base = this.currentFrame * MOTION_FEATURE_STRIDE;
        for (let d = 0; d < 15; d += 1) {
          const invS = this.database.featureInvScale[d];
          q[d] = invS > 0 ? this.database.normalizedFeatures[base + d] / invS + this.database.featureMean[d] : this.database.featureMean[d];
        }
      }
      predictCharacterTrajectory(this.capsule, input.desiredVelX, input.desiredVelZ, desiredYaw, this.velocityHalflife, this.rotationHalflife, q);
      const res = this.database.search(q, { filter: input.filter, currentFrame: this.currentFrame, continuingBias: this.continuingBias, ignoreNear: this.ignoreNear });
      if (res.frameIndex >= 0) {
        this.lastCost = res.cost;
        if (res.frameIndex !== this.currentFrame) {
          switched = true;
          this.currentFrame = res.frameIndex;
          this.currentClipIndex = res.clipIndex;
          this.currentClipTime = res.clipTime;
          this.blendStack?.push(res.clipIndex, res.clipTime, this.blendTime);
          if (this.blendMode === "inertialization" && this.inertializer && this.database.samplePose && this.scratchPose) {
            this.database.samplePose(res.clipIndex, res.clipTime, this.scratchPose);
            this.inertializer.transitionFromCurrent(this.scratchPose, null, this.halfLife);
          }
        }
      }
    }

    this.blendStack?.advance(input.dt);
    if (outPose && this.database.samplePose) {
      if (this.blendMode === "blend-stack" && this.blendStack) {
        this.blendStack.evaluate(this.database.samplePose, outPose);
      } else if (this.inertializer && this.scratchPose) {
        this.database.samplePose(this.currentClipIndex, this.currentClipTime, this.scratchPose);
        this.inertializer.update(this.scratchPose, input.dt, outPose, this.halfLife);
      } else {
        this.database.samplePose(this.currentClipIndex, this.currentClipTime, outPose);
      }
    }

    return {
      frameIndex: this.currentFrame, clipIndex: this.currentClipIndex, clipTime: this.currentClipTime,
      switched, searchCost: this.lastCost, blendMode: this.blendMode,
      activeBlendLayers: this.blendStack ? this.blendStack.activeLayerCount : 0, capsule: this.capsule
    };
  }

  reset(initialFrame = 0): void {
    if (!Number.isInteger(initialFrame) || initialFrame < 0 || initialFrame >= this.database.frameCount) {
      throw new RangeError("MotionMatcher.reset: initialFrame out of range.");
    }
    this.capsule.posX = this.capsule.posZ = this.capsule.velX = this.capsule.velZ = 0;
    this.capsule.accX = this.capsule.accZ = this.capsule.facingYaw = this.capsule.angularVel = 0;
    this.currentFrame = initialFrame;
    this.currentClipIndex = this.database.frameClipIndices[initialFrame];
    this.currentClipTime = this.database.frameTimes[initialFrame];
    this.timeSinceSearch = 0;
    this.lastCost = 0;
    this.inertializer?.reset();
    this.blendStack?.reset();
    this.blendStack?.push(this.currentClipIndex, this.currentClipTime, 0);
  }
}
