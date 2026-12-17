import type { AuraTransformSpec, AuraVec3 } from "@aura3d/engine";
import type { Point } from "./kinematics";

// Live multi-segment XPBD / catenary flexible robotic umbilical dress-pack conduit solver.
// Drapes a corrugated black polyamide conduit from the fixed base bulkhead gland up through
// the J2 shoulder saddle, J2 upper-arm guide clamp, and J3 forearm bulkhead so it flexes
// realistically with gravity, bending stiffness, and pedestal clearance as the arm moves.

export const UMBILICAL_NODES = 25;
export const UMBILICAL_SEGMENTS = UMBILICAL_NODES - 1; // 24 segments
export const UMBILICAL_JOINTS = UMBILICAL_NODES - 2;   // 23 smooth interior knuckle spheres
export const UMBILICAL_CLAMPS = 4;                     // 4 machined stainless saddle clamps

const CONDUIT_DIAMETER = 0.027;
const CLAMP_DIAMETER = 0.036;
const CLAMP_LENGTH = 0.024;
const FLOOR_CLEARANCE_Y = 0.024;
const BASE_KEEP_OUT_R = 0.168;
const BASE_KEEP_OUT_H = 0.21;

const BASE_ANCHOR: Point = [-0.148, 0.044, -0.118];
const J2_SADDLE_LOCAL: Point = [-0.104, 0.148, 0.034];
const J2_UPPER_LOCAL: Point = [-0.080, 0.432, 0.024];
const J3_FORE_LOCAL: Point = [-0.060, 0.172, 0.018];

// Anchor node indices along the 25-node dress-pack chain:
// Span A (0..10): Base bulkhead -> J2 lower shoulder saddle (sweeping catenary service loop)
// Span B (10..16): J2 lower shoulder saddle -> J2 upper-arm spine clamp
// Span C (16..24): J2 upper-arm spine clamp -> J3 forearm bulkhead (arched flexing elbow loop)
const IDX_BASE = 0;
const IDX_J2_LO = 10;
const IDX_J2_HI = 16;
const IDX_J3 = 24;

function rotY(p: Point, a: number): Point {
  const c = Math.cos(a), s = Math.sin(a);
  return [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]];
}

function rotZ(p: Point, a: number): Point {
  const c = Math.cos(a), s = Math.sin(a);
  return [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2]];
}

function fkJ2(joints: readonly number[], local: Point): Point {
  const q0 = joints[0] ?? 0;
  const q1 = joints[1] ?? 0;
  const inJ1 = rotZ(local, q1);
  const w = rotY([inJ1[0], inJ1[1] + 0.19, inJ1[2]], q0);
  return [w[0], w[1] + 0.12, w[2]];
}

function fkJ3(joints: readonly number[], local: Point): Point {
  const q0 = joints[0] ?? 0;
  const q1 = joints[1] ?? 0;
  const q2 = joints[2] ?? 0;
  const inJ2 = rotZ(local, q2);
  const inJ1 = rotZ([inJ2[0], inJ2[1] + 0.55, inJ2[2]], q1);
  const w = rotY([inJ1[0], inJ1[1] + 0.19, inJ1[2]], q0);
  return [w[0], w[1] + 0.12, w[2]];
}

function dist3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return Math.hypot(bx - ax, by - ay, bz - az);
}

/** Write a column-major TRS mat4 aligning local +Y to `dir` centered at `mid` with scale `[diam, len, diam]`. */
function writeAlignedCylinderMatrix(
  out: Float32Array,
  offset: number,
  midX: number,
  midY: number,
  midZ: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  diam: number,
  len: number
): void {
  const n = Math.hypot(dirX, dirY, dirZ) || 1;
  const uy = dirX / n, vy = dirY / n, wy = dirZ / n;
  // Choose a stable reference vector not collinear with Y-axis.
  const rx = Math.abs(vy) < 0.92 ? 0 : 1;
  const ry = Math.abs(vy) < 0.92 ? 1 : 0;
  const rz = 0;
  // X = normalize(cross(ref, Y))
  let ux = ry * wy - rz * vy;
  let vx = rz * uy - rx * wy;
  let wx = rx * vy - ry * uy;
  const xn = Math.hypot(ux, vx, wx) || 1;
  ux /= xn; vx /= xn; wx /= xn;
  // Z = cross(X, Y)
  const uz = vx * wy - wx * vy;
  const vz = wx * uy - ux * wy;
  const wz = ux * vy - vx * uy;

  out[offset + 0] = ux * diam;
  out[offset + 1] = vx * diam;
  out[offset + 2] = wx * diam;
  out[offset + 3] = 0;

  out[offset + 4] = uy * len;
  out[offset + 5] = vy * len;
  out[offset + 6] = wy * len;
  out[offset + 7] = 0;

  out[offset + 8] = uz * diam;
  out[offset + 9] = vz * diam;
  out[offset + 10] = wz * diam;
  out[offset + 11] = 0;

  out[offset + 12] = midX;
  out[offset + 13] = midY;
  out[offset + 14] = midZ;
  out[offset + 15] = 1;
}

function writeSphereMatrix(out: Float32Array, offset: number, x: number, y: number, z: number, diam: number): void {
  out[offset + 0] = diam; out[offset + 1] = 0; out[offset + 2] = 0; out[offset + 3] = 0;
  out[offset + 4] = 0; out[offset + 5] = diam; out[offset + 6] = 0; out[offset + 7] = 0;
  out[offset + 8] = 0; out[offset + 9] = 0; out[offset + 10] = diam; out[offset + 11] = 0;
  out[offset + 12] = x; out[offset + 13] = y; out[offset + 14] = z; out[offset + 15] = 1;
}

export class UmbilicalHarnessSolver {
  private readonly pos = new Float32Array(UMBILICAL_NODES * 3);
  private readonly prev = new Float32Array(UMBILICAL_NODES * 3);
  private readonly pinned = new Uint8Array(UMBILICAL_NODES);
  private readonly segLen = new Float32Array(UMBILICAL_SEGMENTS);
  private readonly bendLen = new Float32Array(UMBILICAL_NODES - 2);

  readonly segmentMatrices = new Float32Array(UMBILICAL_SEGMENTS * 16);
  readonly jointMatrices = new Float32Array(UMBILICAL_JOINTS * 16);
  readonly clampMatrices = new Float32Array(UMBILICAL_CLAMPS * 16);

  constructor(initialJoints: readonly number[]) {
    this.pinned[IDX_BASE] = 1;
    this.pinned[IDX_J2_LO] = 1;
    this.pinned[IDX_J2_HI] = 1;
    this.pinned[IDX_J3] = 1;

    // Calibrated rest lengths per span so service loops maintain authentic industrial dress-pack slack.
    // Span A (base -> J2 lower shoulder): ~0.58 m total conduit length across 10 segments.
    for (let i = IDX_BASE; i < IDX_J2_LO; i++) this.segLen[i] = 0.056;
    // Span B (J2 lower shoulder -> J2 upper arm clamp): ~0.295 m across 6 segments.
    for (let i = IDX_J2_LO; i < IDX_J2_HI; i++) this.segLen[i] = 0.049;
    // Span C (J2 upper arm clamp -> J3 forearm bulkhead): ~0.39 m arched loop across 8 segments.
    for (let i = IDX_J2_HI; i < IDX_J3; i++) this.segLen[i] = 0.049;

    for (let i = 0; i < UMBILICAL_NODES - 2; i++) {
      this.bendLen[i] = (this.segLen[i]! + this.segLen[i + 1]!) * 0.96;
    }

    this.initializeDrape(initialJoints);
    this.warmSettle(initialJoints, 48);
  }

  private setNode(i: number, p: Point): void {
    const o = i * 3;
    this.pos[o] = p[0]; this.pos[o + 1] = p[1]; this.pos[o + 2] = p[2];
    this.prev[o] = p[0]; this.prev[o + 1] = p[1]; this.prev[o + 2] = p[2];
  }

  private anchorsFor(joints: readonly number[]): readonly [Point, Point, Point, Point] {
    return [
      BASE_ANCHOR,
      fkJ2(joints, J2_SADDLE_LOCAL),
      fkJ2(joints, J2_UPPER_LOCAL),
      fkJ3(joints, J3_FORE_LOCAL)
    ];
  }

  private initializeDrape(joints: readonly number[]): void {
    const [a0, a1, a2, a3] = this.anchorsFor(joints);
    const lerpSpan = (i0: number, i1: number, p0: Point, p1: Point, bowOut: Point) => {
      const count = i1 - i0;
      for (let k = 0; k <= count; k++) {
        const t = k / count;
        const arch = Math.sin(t * Math.PI);
        this.setNode(i0 + k, [
          p0[0] + (p1[0] - p0[0]) * t + bowOut[0] * arch,
          p0[1] + (p1[1] - p0[1]) * t + bowOut[1] * arch,
          p0[2] + (p1[2] - p0[2]) * t + bowOut[2] * arch
        ]);
      }
    };
    lerpSpan(IDX_BASE, IDX_J2_LO, a0, a1, [-0.14, -0.05, -0.07]);
    lerpSpan(IDX_J2_LO, IDX_J2_HI, a1, a2, [-0.025, 0.0, 0.01]);
    lerpSpan(IDX_J2_HI, IDX_J3, a2, a3, [-0.09, 0.09, -0.04]);
  }

  warmSettle(joints: readonly number[], iterations = 36): void {
    for (let k = 0; k < iterations; k++) {
      this.step(joints, 1 / 90);
    }
  }

  step(joints: readonly number[], dtSeconds: number): void {
    const dt = Math.min(Math.max(dtSeconds, 1 / 240), 1 / 30);
    const [a0, a1, a2, a3] = this.anchorsFor(joints);
    const pos = this.pos;
    const prev = this.prev;

    // 1. Update pinned kinematic anchors and compute outward guide hints at J2/J3 joints.
    const j2Center = fkJ2(joints, [0, 0.28, 0]);
    const j3Center = fkJ3(joints, [0, 0.0, 0]);

    // 2. Verlet integration with gravity & taut industrial conduit damping.
    const damping = 0.80;
    const gravY = -9.81 * dt * dt;
    for (let i = 0; i < UMBILICAL_NODES; i++) {
      if (this.pinned[i]) continue;
      const o = i * 3;
      const vx = (pos[o]! - prev[o]!) * damping;
      const vy = (pos[o + 1]! - prev[o + 1]!) * damping;
      const vz = (pos[o + 2]! - prev[o + 2]!) * damping;
      prev[o] = pos[o]!;
      prev[o + 1] = pos[o + 1]!;
      prev[o + 2] = pos[o + 2]!;
      pos[o] = pos[o]! + vx;
      pos[o + 1] = pos[o + 1]! + vy + gravY;
      pos[o + 2] = pos[o + 2]! + vz;

      // Gentle elbow-loop outward spring stiffness keeps Span C arched above/outboard of J3 gear.
      if (i > IDX_J2_HI && i < IDX_J3) {
        const dx = pos[o]! - j3Center[0];
        const dy = pos[o + 1]! - j3Center[1];
        const dz = pos[o + 2]! - j3Center[2];
        const d = Math.hypot(dx, dy, dz) || 1;
        if (d < 0.135) {
          const push = (0.135 - d) * 0.45;
          pos[o] = pos[o]! + (dx / d) * push;
          pos[o + 1] = pos[o + 1]! + (dy / d) * push;
          pos[o + 2] = pos[o + 2]! + (dz / d) * push;
        }
      }
      // Keep Span A outboard of the lower J2 casting as J1 sweeps.
      if (i > IDX_BASE && i < IDX_J2_LO) {
        const dx = pos[o]! - j2Center[0];
        const dz = pos[o + 2]! - j2Center[2];
        const r = Math.hypot(dx, dz) || 1;
        if (r < 0.145 && pos[o + 1]! > 0.16 && pos[o + 1]! < 0.48) {
          const push = (0.145 - r) * 0.35;
          pos[o] = pos[o]! + (dx / r) * push;
          pos[o + 2] = pos[o + 2]! + (dz / r) * push;
        }
      }
    }

    const pin = (idx: number, p: Point) => {
      const o = idx * 3;
      pos[o] = p[0]; pos[o + 1] = p[1]; pos[o + 2] = p[2];
      prev[o] = p[0]; prev[o + 1] = p[1]; prev[o + 2] = p[2];
    };
    pin(IDX_BASE, a0);
    pin(IDX_J2_LO, a1);
    pin(IDX_J2_HI, a2);
    pin(IDX_J3, a3);

    // 3. XPBD constraint relaxation (stretch + 2-hop bending stiffness + tabletop/pedestal collisions).
    for (let iter = 0; iter < 12; iter++) {
      // Exact segment stretch constraints.
      for (let i = 0; i < UMBILICAL_SEGMENTS; i++) {
        const oa = i * 3;
        const ob = (i + 1) * 3;
        const dx = pos[ob]! - pos[oa]!;
        const dy = pos[ob + 1]! - pos[oa + 1]!;
        const dz = pos[ob + 2]! - pos[oa + 2]!;
        const d = Math.hypot(dx, dy, dz);
        if (d < 1e-6) continue;
        const diff = (d - this.segLen[i]!) / d;
        const pinA = this.pinned[i] === 1;
        const pinB = this.pinned[i + 1] === 1;
        if (pinA && pinB) continue;
        const wA = pinA ? 0 : pinB ? 1 : 0.5;
        const wB = pinB ? 0 : pinA ? 1 : 0.5;
        pos[oa] = pos[oa]! + dx * diff * wA;
        pos[oa + 1] = pos[oa + 1]! + dy * diff * wA;
        pos[oa + 2] = pos[oa + 2]! + dz * diff * wA;
        pos[ob] = pos[ob]! - dx * diff * wB;
        pos[ob + 1] = pos[ob + 1]! - dy * diff * wB;
        pos[ob + 2] = pos[ob + 2]! - dz * diff * wB;
      }

      // 2-hop bending stiffness constraints give smooth corrugated hose arcs without sharp kinks.
      for (let i = 0; i < UMBILICAL_NODES - 2; i++) {
        const oa = i * 3;
        const oc = (i + 2) * 3;
        const dx = pos[oc]! - pos[oa]!;
        const dy = pos[oc + 1]! - pos[oa + 1]!;
        const dz = pos[oc + 2]! - pos[oa + 2]!;
        const d = Math.hypot(dx, dy, dz);
        const minBend = this.bendLen[i]! * 0.86;
        if (d < 1e-6 || d >= minBend) continue;
        const corr = ((d - minBend) / d) * 0.24;
        const pinA = this.pinned[i] === 1;
        const pinC = this.pinned[i + 2] === 1;
        if (pinA && pinC) continue;
        const wA = pinA ? 0 : pinC ? 1 : 0.5;
        const wC = pinC ? 0 : pinA ? 1 : 0.5;
        pos[oa] = pos[oa]! + dx * corr * wA;
        pos[oa + 1] = pos[oa + 1]! + dy * corr * wA;
        pos[oa + 2] = pos[oa + 2]! + dz * corr * wA;
        pos[oc] = pos[oc]! - dx * corr * wC;
        pos[oc + 1] = pos[oc + 1]! - dy * corr * wC;
        pos[oc + 2] = pos[oc + 2]! - dz * corr * wC;
      }

      // Collision projection: keep conduit above milled fixture table and clear of robot pedestal.
      for (let i = 0; i < UMBILICAL_NODES; i++) {
        if (this.pinned[i]) continue;
        const o = i * 3;
        if (pos[o + 1]! < FLOOR_CLEARANCE_Y) pos[o + 1] = FLOOR_CLEARANCE_Y;
        if (pos[o + 1]! < BASE_KEEP_OUT_H) {
          const r = Math.hypot(pos[o]!, pos[o + 2]!);
          if (r < BASE_KEEP_OUT_R && r > 1e-5) {
            const s = BASE_KEEP_OUT_R / r;
            pos[o] = pos[o]! * s;
            pos[o + 2] = pos[o + 2]! * s;
          }
        }
      }

      pin(IDX_BASE, a0);
      pin(IDX_J2_LO, a1);
      pin(IDX_J2_HI, a2);
      pin(IDX_J3, a3);
    }

    this.packMatrices();
  }

  private packMatrices(): void {
    const pos = this.pos;
    for (let i = 0; i < UMBILICAL_SEGMENTS; i++) {
      const oa = i * 3;
      const ob = (i + 1) * 3;
      const ax = pos[oa]!, ay = pos[oa + 1]!, az = pos[oa + 2]!;
      const bx = pos[ob]!, by = pos[ob + 1]!, bz = pos[ob + 2]!;
      const len = Math.max(1e-4, dist3(ax, ay, az, bx, by, bz));
      writeAlignedCylinderMatrix(
        this.segmentMatrices,
        i * 16,
        (ax + bx) * 0.5,
        (ay + by) * 0.5,
        (az + bz) * 0.5,
        bx - ax,
        by - ay,
        bz - az,
        CONDUIT_DIAMETER,
        len * 1.04
      );
    }
    for (let i = 0; i < UMBILICAL_JOINTS; i++) {
      const o = (i + 1) * 3;
      writeSphereMatrix(this.jointMatrices, i * 16, pos[o]!, pos[o + 1]!, pos[o + 2]!, CONDUIT_DIAMETER * 0.99);
    }
    const clampIndices = [IDX_BASE, IDX_J2_LO, IDX_J2_HI, IDX_J3] as const;
    for (let c = 0; c < UMBILICAL_CLAMPS; c++) {
      const idx = clampIndices[c]!;
      const prevIdx = Math.max(0, idx - 1);
      const nextIdx = Math.min(UMBILICAL_NODES - 1, idx + 1);
      const oc = idx * 3;
      const op = prevIdx * 3;
      const on = nextIdx * 3;
      writeAlignedCylinderMatrix(
        this.clampMatrices,
        c * 16,
        pos[oc]!,
        pos[oc + 1]!,
        pos[oc + 2]!,
        pos[on]! - pos[op]!,
        pos[on + 1]! - pos[op + 1]!,
        pos[on + 2]! - pos[op + 2]!,
        CLAMP_DIAMETER,
        CLAMP_LENGTH
      );
    }
  }

  /** Initial transform specs sized to reserve exact GPU instance capacity at scene build time. */
  initialSegmentTransforms(): AuraTransformSpec[] {
    const out: AuraTransformSpec[] = [];
    for (let i = 0; i < UMBILICAL_SEGMENTS; i++) {
      const o = i * 16;
      out.push({
        position: [this.segmentMatrices[o + 12]!, this.segmentMatrices[o + 13]!, this.segmentMatrices[o + 14]!] as AuraVec3,
        scale: [CONDUIT_DIAMETER, this.segLen[i]!, CONDUIT_DIAMETER] as AuraVec3
      });
    }
    return out;
  }

  initialJointTransforms(): AuraTransformSpec[] {
    const out: AuraTransformSpec[] = [];
    for (let i = 0; i < UMBILICAL_JOINTS; i++) {
      const o = (i + 1) * 3;
      out.push({
        position: [this.pos[o]!, this.pos[o + 1]!, this.pos[o + 2]!] as AuraVec3,
        scale: CONDUIT_DIAMETER * 0.99
      });
    }
    return out;
  }

  initialClampTransforms(): AuraTransformSpec[] {
    const clampIndices = [IDX_BASE, IDX_J2_LO, IDX_J2_HI, IDX_J3] as const;
    return clampIndices.map(idx => {
      const o = idx * 3;
      return {
        position: [this.pos[o]!, this.pos[o + 1]!, this.pos[o + 2]!] as AuraVec3,
        scale: [CLAMP_DIAMETER, CLAMP_LENGTH, CLAMP_DIAMETER] as AuraVec3
      };
    });
  }
}

export const UMBILICAL_BASE_GLAND: Point = [BASE_ANCHOR[0], 0.022, BASE_ANCHOR[2]];
