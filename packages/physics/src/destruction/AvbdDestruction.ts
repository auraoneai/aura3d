/**
 * Aura3D 6.3.0 — Augmented Vertex Block Descent (AVBD) Structural Destruction & Exact Solid Mesh Slicing.
 *
 * Adapted from MIT-licensed open-source systems into tier-0 deterministic TypeScript with zero external dependencies:
 *  - `AvbdStructureSolver`: adapted from `sbobyn/three-avbd` (MIT License) — 3D Augmented Vertex Block Descent
 *    rigid-body + load-bearing breakable weld constraint solver for brick walls, timber towers, concrete pillars,
 *    and glass panes collapsing progressively along structural load paths when yield stress is exceeded.
 *  - `sliceMeshByPlane`: adapted from `blendi/slice-anything` (MIT License) — exact triangle mesh plane-clipping
 *    with loop-chained ear-clipped planar cap triangulation and planar interior cap UVs.
 */

export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

/* ========================================================================= */
/* 1. AvbdStructureSolver — 3D AVBD Breakable Load-Bearing Structure Solver  */
/* ========================================================================= */

export type AvbdMaterialPreset = "timber" | "brick" | "concrete" | "glass";

export const AVBD_MATERIAL_NAMES: readonly AvbdMaterialPreset[] = [
  "timber",
  "brick",
  "concrete",
  "glass"
] as const;

export interface AvbdMaterialProperties {
  readonly density: number;
  readonly yieldForce: number;
  readonly yieldTorque: number;
  readonly stiffness: number;
  readonly friction: number;
  readonly restitution: number;
}

export const AVBD_MATERIALS: Readonly<Record<AvbdMaterialPreset, AvbdMaterialProperties>> = Object.freeze({
  timber: Object.freeze({
    density: 650,
    yieldForce: 380,
    yieldTorque: 210,
    stiffness: 24000,
    friction: 0.55,
    restitution: 0.14
  }),
  brick: Object.freeze({
    density: 1900,
    yieldForce: 720,
    yieldTorque: 280,
    stiffness: 42000,
    friction: 0.72,
    restitution: 0.08
  }),
  concrete: Object.freeze({
    density: 2400,
    yieldForce: 1650,
    yieldTorque: 680,
    stiffness: 68000,
    friction: 0.68,
    restitution: 0.05
  }),
  glass: Object.freeze({
    density: 2500,
    yieldForce: 95,
    yieldTorque: 40,
    stiffness: 48000,
    friction: 0.3,
    restitution: 0.1
  })
});

export interface AvbdBlockSpec {
  readonly id?: string;
  readonly position: Vec3;
  readonly halfExtents: Vec3;
  readonly rotation?: Quat;
  readonly mass?: number;
  readonly static?: boolean;
  readonly material?: AvbdMaterialPreset;
}

export interface AvbdWeldSpec {
  readonly bodyA: number;
  readonly bodyB: number;
  readonly anchorWorld?: Vec3;
  readonly localAnchorA?: Vec3;
  readonly localAnchorB?: Vec3;
  readonly yieldForce?: number;
  readonly yieldTorque?: number;
  readonly stiffness?: number;
}

export interface AvbdStructureConfig {
  readonly gravity?: Vec3;
  readonly iterations?: number;
  readonly substeps?: number;
  readonly groundY?: number;
  readonly damping?: number;
  readonly angularDamping?: number;
  readonly beta?: number;
  readonly gamma?: number;
  readonly material?: AvbdMaterialPreset;
  readonly breakThreshold?: number;
}

export interface AvbdBodyState {
  readonly index: number;
  readonly id: string;
  readonly isStatic: boolean;
  readonly material: AvbdMaterialPreset;
  readonly mass: number;
  readonly invMass: number;
  readonly halfExtents: [number, number, number];
  readonly inertiaDiag: [number, number, number];
  readonly position: [number, number, number];
  readonly rotation: [number, number, number, number];
  readonly velocity: [number, number, number];
  readonly angularVelocity: [number, number, number];
  // Internal AVBD scratch state
  prevPos: [number, number, number];
  prevRot: [number, number, number, number];
  inertialPos: [number, number, number];
  inertialRot: [number, number, number, number];
}

export interface AvbdWeldState {
  readonly index: number;
  readonly bodyA: number;
  readonly bodyB: number;
  readonly localAnchorA: [number, number, number];
  readonly localAnchorB: [number, number, number];
  readonly restRelRot: [number, number, number, number];
  readonly yieldForce: number;
  readonly yieldTorque: number;
  readonly baseStiffness: number;
  kLin: number;
  kAng: number;
  readonly lambdaLin: [number, number, number];
  readonly lambdaAng: [number, number, number];
  broken: boolean;
  lastStressRatio: number;
}

export interface AvbdFractureEvent {
  readonly step: number;
  readonly time: number;
  readonly weldIndex: number;
  readonly bodyA: number;
  readonly bodyB: number;
  readonly force: number;
  readonly torque: number;
  readonly stressRatio: number;
  readonly anchorWorld: [number, number, number];
}

export interface AvbdStepStats {
  readonly step: number;
  readonly time: number;
  readonly activeWelds: number;
  readonly brokenWelds: number;
  readonly fracturedThisStep: number;
  readonly maxStressRatio: number;
}

/* --- Quaternion & 3x3 linear algebra helpers (zero-allocation hot path) --- */

function normalizeQuatInPlace(q: [number, number, number, number]): void {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len > 1e-10) {
    const inv = 1 / len;
    q[0] *= inv;
    q[1] *= inv;
    q[2] *= inv;
    q[3] *= inv;
  } else {
    q[0] = 0;
    q[1] = 0;
    q[2] = 0;
    q[3] = 1;
  }
}

function quatRotateVec(q: Quat, v: Vec3, out: [number, number, number]): void {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function quatInvRotateVec(q: Quat, v: Vec3, out: [number, number, number]): void {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function quatMul(a: Quat, b: Quat, out: [number, number, number, number]): void {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
}

function quatConj(q: Quat, out: [number, number, number, number]): void {
  out[0] = -q[0];
  out[1] = -q[1];
  out[2] = -q[2];
  out[3] = q[3];
}

function integrateQuat(q: Quat, omega: Vec3, dt: number, out: [number, number, number, number]): void {
  const hx = 0.5 * omega[0] * dt;
  const hy = 0.5 * omega[1] * dt;
  const hz = 0.5 * omega[2] * dt;
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  out[0] = qx + (hx * qw + hy * qz - hz * qy);
  out[1] = qy + (hy * qw + hz * qx - hx * qz);
  out[2] = qz + (hz * qw + hx * qy - hy * qx);
  out[3] = qw - (hx * qx + hy * qy + hz * qz);
  normalizeQuatInPlace(out);
}

/** Small-angle world rotation vector taking `from` to `to`: `2 * vec(to * conj(from))` (sign-aligned). */
function quatAngleError(to: Quat, from: Quat, out: [number, number, number]): void {
  const fx = -from[0], fy = -from[1], fz = -from[2], fw = from[3];
  const tx = to[0], ty = to[1], tz = to[2], tw = to[3];
  const rx = tw * fx + tx * fw + ty * fz - tz * fy;
  const ry = tw * fy - tx * fz + ty * fw + tz * fx;
  const rz = tw * fz + tx * fy - ty * fx + tz * fw;
  const rw = tw * fw - tx * fx - ty * fy - tz * fz;
  const s = rw < 0 ? -2 : 2;
  out[0] = rx * s;
  out[1] = ry * s;
  out[2] = rz * s;
}

/** Solve 3x3 symmetric positive-definite linear system `A * x = b` analytically via Cramer/cofactors. */
function solveSpd3x3(
  a00: number, a01: number, a02: number,
  a11: number, a12: number,
  a22: number,
  b0: number, b1: number, b2: number,
  out: [number, number, number]
): void {
  const c00 = a11 * a22 - a12 * a12;
  const c01 = a02 * a12 - a01 * a22;
  const c02 = a01 * a12 - a02 * a11;
  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    out[0] = a00 > 1e-9 ? b0 / a00 : 0;
    out[1] = a11 > 1e-9 ? b1 / a11 : 0;
    out[2] = a22 > 1e-9 ? b2 / a22 : 0;
    return;
  }
  const c11 = a00 * a22 - a02 * a02;
  const c12 = a01 * a02 - a00 * a12;
  const c22 = a00 * a11 - a01 * a01;
  const invDet = 1 / det;
  out[0] = (c00 * b0 + c01 * b1 + c02 * b2) * invDet;
  out[1] = (c01 * b0 + c11 * b1 + c12 * b2) * invDet;
  out[2] = (c02 * b0 + c12 * b1 + c22 * b2) * invDet;
}

/** Lowest Y offset of an oriented box relative to its center (half-extent projection along world Y). */
function boxSupportY(rot: Quat, half: Vec3): number {
  const x = rot[0], y = rot[1], z = rot[2], w = rot[3];
  // Second row of rotation matrix R (dot with world Y)
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  return Math.abs(r10) * half[0] + Math.abs(r11) * half[1] + Math.abs(r12) * half[2];
}

/**
 * Deterministic 3D Augmented Vertex Block Descent (AVBD) structural destruction solver.
 * Maintains rock-solid static equilibrium for tall welded masonry/timber/concrete/glass structures
 * under gravity, and progressively fractures load-bearing welds when impulse/impact loads exceed yield stress.
 */
export class AvbdStructureSolver {
  readonly bodies: AvbdBodyState[] = [];
  readonly welds: AvbdWeldState[] = [];
  readonly fractureEvents: AvbdFractureEvent[] = [];

  private gravity: [number, number, number];
  private iterations: number;
  private substeps: number;
  private groundY: number;
  private damping: number;
  private angularDamping: number;
  private beta: number;
  private gamma: number;
  private defaultMaterial: AvbdMaterialPreset;
  private breakThreshold: number;
  private stepCount = 0;
  private elapsed = 0;

  // Per-body incident weld adjacency lists (rebuilt on addWeld)
  private bodyWelds: number[][] = [];

  // Reusable scratch buffers (zero allocations in step)
  private readonly tmpA: [number, number, number] = [0, 0, 0];
  private readonly tmpB: [number, number, number] = [0, 0, 0];
  private readonly tmpC: [number, number, number] = [0, 0, 0];
  private readonly tmpD: [number, number, number] = [0, 0, 0];
  private readonly tmpQ1: [number, number, number, number] = [0, 0, 0, 1];
  private readonly tmpQ2: [number, number, number, number] = [0, 0, 0, 1];

  constructor(config: AvbdStructureConfig = {}) {
    this.gravity = [...(config.gravity ?? [0, -9.81, 0])] as [number, number, number];
    this.iterations = Math.max(2, Math.floor(config.iterations ?? 10));
    this.substeps = Math.max(1, Math.floor(config.substeps ?? 2));
    this.groundY = config.groundY ?? 0;
    this.damping = config.damping ?? 0.992;
    this.angularDamping = config.angularDamping ?? 0.985;
    this.beta = config.beta ?? 12000;
    this.gamma = config.gamma ?? 0.99;
    this.defaultMaterial = config.material ?? "brick";
    this.breakThreshold = Math.max(0.05, config.breakThreshold ?? 1.0);
  }

  get activeWeldCount(): number {
    let n = 0;
    for (let i = 0; i < this.welds.length; i++) {
      if (!this.welds[i]!.broken) n++;
    }
    return n;
  }

  get brokenWeldCount(): number {
    return this.welds.length - this.activeWeldCount;
  }

  get time(): number {
    return this.elapsed;
  }

  /** Reset solver and construct a full destructible structure (auto-welding touching blocks if `welds` omitted). */
  createStructure(
    blocks: readonly AvbdBlockSpec[],
    welds?: readonly AvbdWeldSpec[],
    config?: Partial<AvbdStructureConfig>
  ): this {
    this.bodies.length = 0;
    this.welds.length = 0;
    this.fractureEvents.length = 0;
    this.bodyWelds.length = 0;
    this.stepCount = 0;
    this.elapsed = 0;

    if (config?.gravity) this.gravity = [...config.gravity] as [number, number, number];
    if (config?.iterations !== undefined) this.iterations = Math.max(2, Math.floor(config.iterations));
    if (config?.substeps !== undefined) this.substeps = Math.max(1, Math.floor(config.substeps));
    if (config?.groundY !== undefined) this.groundY = config.groundY;
    if (config?.damping !== undefined) this.damping = config.damping;
    if (config?.angularDamping !== undefined) this.angularDamping = config.angularDamping;
    if (config?.beta !== undefined) this.beta = config.beta;
    if (config?.gamma !== undefined) this.gamma = config.gamma;
    if (config?.material !== undefined) this.defaultMaterial = config.material;
    if (config?.breakThreshold !== undefined) this.breakThreshold = Math.max(0.05, config.breakThreshold);

    for (let i = 0; i < blocks.length; i++) {
      this.addBlock(blocks[i]!);
    }

    if (welds && welds.length > 0) {
      for (let i = 0; i < welds.length; i++) {
        this.addWeld(welds[i]!);
      }
    } else {
      this.autoWeldTouchingBlocks();
    }

    return this;
  }

  addBlock(spec: AvbdBlockSpec): number {
    const matName = spec.material ?? this.defaultMaterial;
    const mat = AVBD_MATERIALS[matName];
    if (!mat) {
      throw new RangeError(`Unsupported AVBD material "${String(matName)}".`);
    }
    const hx = Math.max(0.01, Math.abs(spec.halfExtents[0]));
    const hy = Math.max(0.01, Math.abs(spec.halfExtents[1]));
    const hz = Math.max(0.01, Math.abs(spec.halfExtents[2]));
    const volume = 8 * hx * hy * hz;
    const isStatic = spec.static === true;
    const mass = isStatic ? 0 : Math.max(0.05, spec.mass ?? Math.max(0.5, volume * mat.density * 0.01));
    const invMass = isStatic ? 0 : 1 / mass;

    const rot: [number, number, number, number] = spec.rotation
      ? [spec.rotation[0], spec.rotation[1], spec.rotation[2], spec.rotation[3]]
      : [0, 0, 0, 1];
    normalizeQuatInPlace(rot);

    // Box principal inertia tensor diagonal: (m/3) * (hy^2+hz^2, hx^2+hz^2, hx^2+hy^2)
    const ix = isStatic ? 0 : (mass / 3) * (hy * hy + hz * hz);
    const iy = isStatic ? 0 : (mass / 3) * (hx * hx + hz * hz);
    const iz = isStatic ? 0 : (mass / 3) * (hx * hx + hy * hy);

    const index = this.bodies.length;
    const pos: [number, number, number] = [spec.position[0], spec.position[1], spec.position[2]];
    this.bodies.push({
      index,
      id: spec.id ?? `block-${index}`,
      isStatic,
      material: matName,
      mass,
      invMass,
      halfExtents: [hx, hy, hz],
      inertiaDiag: [ix, iy, iz],
      position: [...pos],
      rotation: [...rot],
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      prevPos: [...pos],
      prevRot: [...rot],
      inertialPos: [...pos],
      inertialRot: [...rot]
    });
    this.bodyWelds.push([]);
    return index;
  }

  addWeld(spec: AvbdWeldSpec): number {
    const a = this.bodies[spec.bodyA];
    const b = this.bodies[spec.bodyB];
    if (!a || !b) {
      throw new RangeError(`Invalid weld body indices (${spec.bodyA}, ${spec.bodyB}) for ${this.bodies.length} bodies.`);
    }
    if (spec.bodyA === spec.bodyB) {
      throw new RangeError("Cannot weld a body to itself.");
    }
    const matA = AVBD_MATERIALS[a.material];
    const matB = AVBD_MATERIALS[b.material];

    let localAnchorA: [number, number, number];
    let localAnchorB: [number, number, number];
    if (spec.localAnchorA && spec.localAnchorB) {
      localAnchorA = [spec.localAnchorA[0], spec.localAnchorA[1], spec.localAnchorA[2]];
      localAnchorB = [spec.localAnchorB[0], spec.localAnchorB[1], spec.localAnchorB[2]];
    } else {
      const worldAnchor: Vec3 = spec.anchorWorld ?? [
        (a.position[0] + b.position[0]) * 0.5,
        (a.position[1] + b.position[1]) * 0.5,
        (a.position[2] + b.position[2]) * 0.5
      ];
      const relA: [number, number, number] = [0, 0, 0];
      const relB: [number, number, number] = [0, 0, 0];
      quatInvRotateVec(a.rotation, [worldAnchor[0] - a.position[0], worldAnchor[1] - a.position[1], worldAnchor[2] - a.position[2]], relA);
      quatInvRotateVec(b.rotation, [worldAnchor[0] - b.position[0], worldAnchor[1] - b.position[1], worldAnchor[2] - b.position[2]], relB);
      localAnchorA = relA;
      localAnchorB = relB;
    }

    const conjA: [number, number, number, number] = [0, 0, 0, 1];
    const restRelRot: [number, number, number, number] = [0, 0, 0, 1];
    quatConj(a.rotation, conjA);
    quatMul(conjA, b.rotation, restRelRot);
    normalizeQuatInPlace(restRelRot);

    const baseStiff = Math.max(100, spec.stiffness ?? Math.min(matA.stiffness, matB.stiffness));
    const yieldForce = Math.max(1, (spec.yieldForce ?? Math.min(matA.yieldForce, matB.yieldForce)) * this.breakThreshold);
    const yieldTorque = Math.max(1, (spec.yieldTorque ?? Math.min(matA.yieldTorque, matB.yieldTorque)) * this.breakThreshold);

    const weldIndex = this.welds.length;
    this.welds.push({
      index: weldIndex,
      bodyA: spec.bodyA,
      bodyB: spec.bodyB,
      localAnchorA,
      localAnchorB,
      restRelRot,
      yieldForce,
      yieldTorque,
      baseStiffness: baseStiff,
      kLin: baseStiff,
      kAng: baseStiff * 0.45,
      lambdaLin: [0, 0, 0],
      lambdaAng: [0, 0, 0],
      broken: false,
      lastStressRatio: 0
    });
    this.bodyWelds[spec.bodyA]!.push(weldIndex);
    this.bodyWelds[spec.bodyB]!.push(weldIndex);
    return weldIndex;
  }

  /** Automatically generate load-bearing welds between adjacent touching blocks within `tolerance`. */
  autoWeldTouchingBlocks(tolerance = 0.08, overrides: Partial<AvbdWeldSpec> = {}): number {
    let created = 0;
    const n = this.bodies.length;
    for (let i = 0; i < n; i++) {
      const a = this.bodies[i]!;
      for (let j = i + 1; j < n; j++) {
        const b = this.bodies[j]!;
        if (a.isStatic && b.isStatic) continue;

        const dx = Math.abs(b.position[0] - a.position[0]) - (a.halfExtents[0] + b.halfExtents[0]);
        const dy = Math.abs(b.position[1] - a.position[1]) - (a.halfExtents[1] + b.halfExtents[1]);
        const dz = Math.abs(b.position[2] - a.position[2]) - (a.halfExtents[2] + b.halfExtents[2]);

        // Touching along one face while overlapping meaningfully on the other two axes
        const maxGap = Math.max(dx, dy, dz);
        if (maxGap > tolerance) continue;
        const overlapAxes = (dx < -0.02 ? 1 : 0) + (dy < -0.02 ? 1 : 0) + (dz < -0.02 ? 1 : 0);
        if (overlapAxes < 2) continue;

        // Shared interface midpoint
        const minX = Math.max(a.position[0] - a.halfExtents[0], b.position[0] - b.halfExtents[0]);
        const maxX = Math.min(a.position[0] + a.halfExtents[0], b.position[0] + b.halfExtents[0]);
        const minY = Math.max(a.position[1] - a.halfExtents[1], b.position[1] - b.halfExtents[1]);
        const maxY = Math.min(a.position[1] + a.halfExtents[1], b.position[1] + b.halfExtents[1]);
        const minZ = Math.max(a.position[2] - a.halfExtents[2], b.position[2] - b.halfExtents[2]);
        const maxZ = Math.min(a.position[2] + a.halfExtents[2], b.position[2] + b.halfExtents[2]);

        this.addWeld({
          bodyA: i,
          bodyB: j,
          anchorWorld: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
          ...overrides
        });
        created++;
      }
    }
    return created;
  }

  /** Apply an instantaneous linear (and optional off-center angular) impulse `J` (N·s) to a dynamic block. */
  applyImpulse(bodyIndex: number, impulse: Vec3, worldPoint?: Vec3): void {
    const body = this.bodies[bodyIndex];
    if (!body || body.isStatic) return;
    if (!Number.isFinite(impulse[0]) || !Number.isFinite(impulse[1]) || !Number.isFinite(impulse[2])) return;

    body.velocity[0] += impulse[0] * body.invMass;
    body.velocity[1] += impulse[1] * body.invMass;
    body.velocity[2] += impulse[2] * body.invMass;

    if (worldPoint) {
      const rx = worldPoint[0] - body.position[0];
      const ry = worldPoint[1] - body.position[1];
      const rz = worldPoint[2] - body.position[2];
      const tx = ry * impulse[2] - rz * impulse[1];
      const ty = rz * impulse[0] - rx * impulse[2];
      const tz = rx * impulse[1] - ry * impulse[0];
      if (body.inertiaDiag[0] > 1e-8) body.angularVelocity[0] += tx / body.inertiaDiag[0];
      if (body.inertiaDiag[1] > 1e-8) body.angularVelocity[1] += ty / body.inertiaDiag[1];
      if (body.inertiaDiag[2] > 1e-8) body.angularVelocity[2] += tz / body.inertiaDiag[2];
    }
  }

  /** Apply a radial blast impulse to all dynamic blocks within `radius`. */
  applyExplosion(center: Vec3, radius: number, impulseStrength: number): void {
    if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(impulseStrength)) return;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]!;
      if (b.isStatic) continue;
      const dx = b.position[0] - center[0];
      const dy = b.position[1] - center[1];
      const dz = b.position[2] - center[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= radius) continue;
      const falloff = 1 - dist / radius;
      const invD = dist > 1e-5 ? 1 / dist : 0;
      const mag = impulseStrength * falloff;
      this.applyImpulse(i, [
        (dx * invD) * mag,
        (dy * invD + 0.25) * mag,
        (dz * invD) * mag
      ]);
    }
  }

  /** Advance the AVBD structural solver deterministically by `dt` seconds. */
  step(dt: number): AvbdStepStats {
    if (!Number.isFinite(dt) || dt <= 0) {
      return {
        step: this.stepCount,
        time: this.elapsed,
        activeWelds: this.activeWeldCount,
        brokenWelds: this.brokenWeldCount,
        fracturedThisStep: 0,
        maxStressRatio: 0
      };
    }

    const clampedDt = Math.min(dt, 0.05);
    const h = clampedDt / this.substeps;
    const invH = 1 / h;
    const invH2 = invH * invH;
    const kMax = 2e7;
    const gx = this.gravity[0], gy = this.gravity[1], gz = this.gravity[2];
    const linDamp = Math.pow(this.damping, 1 / this.substeps);
    const angDamp = Math.pow(this.angularDamping, 1 / this.substeps);

    let fracturedThisStep = 0;
    let maxStressRatio = 0;

    for (let sub = 0; sub < this.substeps; sub++) {
      this.elapsed += h;

      // 1. Warm-start AVBD dual multipliers & adaptive penalties
      for (let w = 0; w < this.welds.length; w++) {
        const weld = this.welds[w]!;
        if (weld.broken) continue;
        weld.lambdaLin[0] *= this.gamma;
        weld.lambdaLin[1] *= this.gamma;
        weld.lambdaLin[2] *= this.gamma;
        weld.lambdaAng[0] *= this.gamma;
        weld.lambdaAng[1] *= this.gamma;
        weld.lambdaAng[2] *= this.gamma;
        weld.kLin = Math.max(weld.baseStiffness, Math.min(kMax, weld.kLin * this.gamma));
        weld.kAng = Math.max(weld.baseStiffness * 0.45, Math.min(kMax, weld.kAng * this.gamma));
      }

      // 2. Inertial prediction for all dynamic bodies
      for (let i = 0; i < this.bodies.length; i++) {
        const b = this.bodies[i]!;
        b.prevPos[0] = b.position[0];
        b.prevPos[1] = b.position[1];
        b.prevPos[2] = b.position[2];
        b.prevRot[0] = b.rotation[0];
        b.prevRot[1] = b.rotation[1];
        b.prevRot[2] = b.rotation[2];
        b.prevRot[3] = b.rotation[3];
        if (b.isStatic) continue;

        b.inertialPos[0] = b.position[0] + b.velocity[0] * h + gx * h * h;
        b.inertialPos[1] = b.position[1] + b.velocity[1] * h + gy * h * h;
        b.inertialPos[2] = b.position[2] + b.velocity[2] * h + gz * h * h;
        integrateQuat(b.rotation, b.angularVelocity, h, b.inertialRot);

        b.position[0] = b.inertialPos[0];
        b.position[1] = b.inertialPos[1];
        b.position[2] = b.inertialPos[2];
        b.rotation[0] = b.inertialRot[0];
        b.rotation[1] = b.inertialRot[1];
        b.rotation[2] = b.inertialRot[2];
        b.rotation[3] = b.inertialRot[3];
      }

      // 3. Primal-Dual Vertex Block Descent iterations
      for (let iter = 0; iter < this.iterations; iter++) {
        // Primal pass: per-body 3x3 linear + 3x3 angular Gauss-Seidel block solve
        for (let i = 0; i < this.bodies.length; i++) {
          const b = this.bodies[i]!;
          if (b.isStatic) continue;

          const mInvH2 = b.mass * invH2;
          let h00 = mInvH2, h01 = 0, h02 = 0;
          let h11 = mInvH2, h12 = 0;
          let h22 = mInvH2;
          let g0 = mInvH2 * (b.position[0] - b.inertialPos[0]);
          let g1 = mInvH2 * (b.position[1] - b.inertialPos[1]);
          let g2 = mInvH2 * (b.position[2] - b.inertialPos[2]);

          const a00Base = Math.max(1e-4, b.inertiaDiag[0]) * invH2;
          const a11Base = Math.max(1e-4, b.inertiaDiag[1]) * invH2;
          const a22Base = Math.max(1e-4, b.inertiaDiag[2]) * invH2;
          let ah00 = a00Base, ah01 = 0, ah02 = 0;
          let ah11 = a11Base, ah12 = 0;
          let ah22 = a22Base;

          quatAngleError(b.rotation, b.inertialRot, this.tmpA);
          let ag0 = a00Base * this.tmpA[0];
          let ag1 = a11Base * this.tmpA[1];
          let ag2 = a22Base * this.tmpA[2];

          // Incident active weld constraints
          const incident = this.bodyWelds[i]!;
          for (let k = 0; k < incident.length; k++) {
            const weld = this.welds[incident[k]!]!;
            if (weld.broken) continue;

            const bodyA = this.bodies[weld.bodyA]!;
            const bodyB = this.bodies[weld.bodyB]!;
            const sign = weld.bodyA === i ? 1 : -1;

            quatRotateVec(bodyA.rotation, weld.localAnchorA, this.tmpA);
            quatRotateVec(bodyB.rotation, weld.localAnchorB, this.tmpB);

            const cx = (bodyA.position[0] + this.tmpA[0]) - (bodyB.position[0] + this.tmpB[0]);
            const cy = (bodyA.position[1] + this.tmpA[1]) - (bodyB.position[1] + this.tmpB[1]);
            const cz = (bodyA.position[2] + this.tmpA[2]) - (bodyB.position[2] + this.tmpB[2]);

            let fx = weld.lambdaLin[0] + weld.kLin * cx;
            let fy = weld.lambdaLin[1] + weld.kLin * cy;
            let fz = weld.lambdaLin[2] + weld.kLin * cz;
            let kLinEff = weld.kLin;
            const fNorm = Math.hypot(fx, fy, fz);
            if (fNorm > weld.yieldForce) {
              const s = weld.yieldForce / fNorm;
              fx *= s;
              fy *= s;
              fz *= s;
              kLinEff *= s;
            }

            g0 += sign * fx;
            g1 += sign * fy;
            g2 += sign * fz;
            h00 += kLinEff;
            h11 += kLinEff;
            h22 += kLinEff;

            // Lever arm torque on body i
            const r = sign > 0 ? this.tmpA : this.tmpB;
            const rx = r[0], ry = r[1], rz = r[2];
            ag0 += ry * (sign * fz) - rz * (sign * fy);
            ag1 += rz * (sign * fx) - rx * (sign * fz);
            ag2 += rx * (sign * fy) - ry * (sign * fx);

            const r2 = rx * rx + ry * ry + rz * rz;
            ah00 += kLinEff * (r2 - rx * rx);
            ah01 -= kLinEff * (rx * ry);
            ah02 -= kLinEff * (rx * rz);
            ah11 += kLinEff * (r2 - ry * ry);
            ah12 -= kLinEff * (ry * rz);
            ah22 += kLinEff * (r2 - rz * rz);

            // Relative angular lock C_ang = angleError(qA * restRelRot, qB)
            quatMul(bodyA.rotation, weld.restRelRot, this.tmpQ1);
            quatAngleError(this.tmpQ1, bodyB.rotation, this.tmpC);
            let tx = weld.lambdaAng[0] + weld.kAng * this.tmpC[0];
            let ty = weld.lambdaAng[1] + weld.kAng * this.tmpC[1];
            let tz = weld.lambdaAng[2] + weld.kAng * this.tmpC[2];
            let kAngEff = weld.kAng;
            const tNorm = Math.hypot(tx, ty, tz);
            if (tNorm > weld.yieldTorque) {
              const s = weld.yieldTorque / tNorm;
              tx *= s;
              ty *= s;
              tz *= s;
              kAngEff *= s;
            }
            ag0 += sign * tx;
            ag1 += sign * ty;
            ag2 += sign * tz;
            ah00 += kAngEff;
            ah11 += kAngEff;
            ah22 += kAngEff;
          }

          // Ground plane contact + Coulomb friction
          const supportY = boxSupportY(b.rotation, b.halfExtents);
          const pen = this.groundY - (b.position[1] - supportY);
          if (pen > 0) {
            const kGround = mInvH2 * 10;
            g1 -= kGround * pen;
            h11 += kGround;

            const mat = AVBD_MATERIALS[b.material];
            const kFric = Math.min(kGround * mat.friction, mInvH2 * 4);
            g0 += kFric * (b.position[0] - b.prevPos[0]);
            g2 += kFric * (b.position[2] - b.prevPos[2]);
            h00 += kFric;
            h22 += kFric;
          }

          // Non-welded debris AABB separation so falling fractured pieces stack on ground & each other
          for (let j = 0; j < this.bodies.length; j++) {
            if (j === i) continue;
            const other = this.bodies[j]!;
            const sx = b.halfExtents[0] + other.halfExtents[0];
            const sy = b.halfExtents[1] + other.halfExtents[1];
            const sz = b.halfExtents[2] + other.halfExtents[2];
            const dx = b.position[0] - other.position[0];
            const dy = b.position[1] - other.position[1];
            const dz = b.position[2] - other.position[2];
            const ox = sx - Math.abs(dx);
            const oy = sy - Math.abs(dy);
            const oz = sz - Math.abs(dz);
            if (ox <= 0 || oy <= 0 || oz <= 0) continue;

            // Skip pairs still joined by an intact weld
            let welded = false;
            for (let k = 0; k < incident.length; k++) {
              const ww = this.welds[incident[k]!]!;
              if (!ww.broken && (ww.bodyA === j || ww.bodyB === j)) {
                welded = true;
                break;
              }
            }
            if (welded) continue;

            const kCol = mInvH2 * 4;
            if (oy <= ox && oy <= oz) {
              const dir = dy >= 0 ? 1 : -1;
              g1 -= kCol * oy * dir;
              h11 += kCol;
            } else if (ox <= oz) {
              const dir = dx >= 0 ? 1 : -1;
              g0 -= kCol * ox * dir;
              h00 += kCol;
            } else {
              const dir = dz >= 0 ? 1 : -1;
              g2 -= kCol * oz * dir;
              h22 += kCol;
            }
          }

          // Solve 3x3 linear + 3x3 angular blocks
          solveSpd3x3(h00, h01, h02, h11, h12, h22, -g0, -g1, -g2, this.tmpD);
          const maxLinStep = 0.35;
          const dLen = Math.hypot(this.tmpD[0], this.tmpD[1], this.tmpD[2]);
          const linScale = dLen > maxLinStep ? maxLinStep / dLen : 1;
          b.position[0] += this.tmpD[0] * linScale;
          b.position[1] += this.tmpD[1] * linScale;
          b.position[2] += this.tmpD[2] * linScale;

          solveSpd3x3(ah00, ah01, ah02, ah11, ah12, ah22, -ag0, -ag1, -ag2, this.tmpD);
          const maxAngStep = 0.45;
          const aLen = Math.hypot(this.tmpD[0], this.tmpD[1], this.tmpD[2]);
          const angScale = aLen > maxAngStep ? maxAngStep / aLen : 1;
          this.tmpD[0] *= angScale;
          this.tmpD[1] *= angScale;
          this.tmpD[2] *= angScale;
          integrateQuat(b.rotation, this.tmpD, 1, this.tmpQ2);
          b.rotation[0] = this.tmpQ2[0];
          b.rotation[1] = this.tmpQ2[1];
          b.rotation[2] = this.tmpQ2[2];
          b.rotation[3] = this.tmpQ2[3];
        }

        // Dual pass: update AVBD Lagrange multipliers (clamped to structural yield strength to prevent unphysical spring-back)
        for (let w = 0; w < this.welds.length; w++) {
          const weld = this.welds[w]!;
          if (weld.broken) continue;

          const bodyA = this.bodies[weld.bodyA]!;
          const bodyB = this.bodies[weld.bodyB]!;
          quatRotateVec(bodyA.rotation, weld.localAnchorA, this.tmpA);
          quatRotateVec(bodyB.rotation, weld.localAnchorB, this.tmpB);

          const cx = (bodyA.position[0] + this.tmpA[0]) - (bodyB.position[0] + this.tmpB[0]);
          const cy = (bodyA.position[1] + this.tmpA[1]) - (bodyB.position[1] + this.tmpB[1]);
          const cz = (bodyA.position[2] + this.tmpA[2]) - (bodyB.position[2] + this.tmpB[2]);
          weld.lambdaLin[0] += weld.kLin * cx;
          weld.lambdaLin[1] += weld.kLin * cy;
          weld.lambdaLin[2] += weld.kLin * cz;

          const fMag = Math.hypot(weld.lambdaLin[0], weld.lambdaLin[1], weld.lambdaLin[2]);
          if (fMag > weld.yieldForce) {
            const clampScale = weld.yieldForce / fMag;
            weld.lambdaLin[0] *= clampScale;
            weld.lambdaLin[1] *= clampScale;
            weld.lambdaLin[2] *= clampScale;
          } else {
            const cMag = Math.hypot(cx, cy, cz);
            weld.kLin = Math.min(kMax, weld.kLin + this.beta * cMag);
          }

          quatMul(bodyA.rotation, weld.restRelRot, this.tmpQ1);
          quatAngleError(this.tmpQ1, bodyB.rotation, this.tmpC);
          weld.lambdaAng[0] += weld.kAng * this.tmpC[0];
          weld.lambdaAng[1] += weld.kAng * this.tmpC[1];
          weld.lambdaAng[2] += weld.kAng * this.tmpC[2];

          const tMag = Math.hypot(weld.lambdaAng[0], weld.lambdaAng[1], weld.lambdaAng[2]);
          if (tMag > weld.yieldTorque) {
            const clampScale = weld.yieldTorque / tMag;
            weld.lambdaAng[0] *= clampScale;
            weld.lambdaAng[1] *= clampScale;
            weld.lambdaAng[2] *= clampScale;
          } else {
            const aMag = Math.hypot(this.tmpC[0], this.tmpC[1], this.tmpC[2]);
            weld.kAng = Math.min(kMax, weld.kAng + this.beta * 0.5 * aMag);
          }
        }
      }

      // 4. Structural load-path yield fracture check (checks raw post-iteration load including penalty residual)
      for (let w = 0; w < this.welds.length; w++) {
        const weld = this.welds[w]!;
        if (weld.broken) continue;

        const bodyA = this.bodies[weld.bodyA]!;
        const bodyB = this.bodies[weld.bodyB]!;
        quatRotateVec(bodyA.rotation, weld.localAnchorA, this.tmpA);
        quatRotateVec(bodyB.rotation, weld.localAnchorB, this.tmpB);
        const cx = (bodyA.position[0] + this.tmpA[0]) - (bodyB.position[0] + this.tmpB[0]);
        const cy = (bodyA.position[1] + this.tmpA[1]) - (bodyB.position[1] + this.tmpB[1]);
        const cz = (bodyA.position[2] + this.tmpA[2]) - (bodyB.position[2] + this.tmpB[2]);
        const forceMag = Math.hypot(
          weld.lambdaLin[0] + weld.kLin * cx,
          weld.lambdaLin[1] + weld.kLin * cy,
          weld.lambdaLin[2] + weld.kLin * cz
        );

        quatMul(bodyA.rotation, weld.restRelRot, this.tmpQ1);
        quatAngleError(this.tmpQ1, bodyB.rotation, this.tmpC);
        const torqueMag = Math.hypot(
          weld.lambdaAng[0] + weld.kAng * this.tmpC[0],
          weld.lambdaAng[1] + weld.kAng * this.tmpC[1],
          weld.lambdaAng[2] + weld.kAng * this.tmpC[2]
        );

        const stressRatio = forceMag / weld.yieldForce + torqueMag / weld.yieldTorque;
        weld.lastStressRatio = stressRatio;
        if (stressRatio > maxStressRatio) maxStressRatio = stressRatio;

        if (stressRatio >= 1.0) {
          weld.broken = true;
          fracturedThisStep++;
          this.fractureEvents.push({
            step: this.stepCount + 1,
            time: this.elapsed,
            weldIndex: w,
            bodyA: weld.bodyA,
            bodyB: weld.bodyB,
            force: forceMag,
            torque: torqueMag,
            stressRatio,
            anchorWorld: [
              bodyA.position[0] + this.tmpA[0],
              bodyA.position[1] + this.tmpA[1],
              bodyA.position[2] + this.tmpA[2]
            ]
          });
        }
      }

      // 5. Velocity derivation from AVBD position update + ground clamp
      for (let i = 0; i < this.bodies.length; i++) {
        const b = this.bodies[i]!;
        if (b.isStatic) continue;

        const supportY = boxSupportY(b.rotation, b.halfExtents);
        if (b.position[1] - supportY < this.groundY) {
          b.position[1] = this.groundY + supportY;
        }

        b.velocity[0] = (b.position[0] - b.prevPos[0]) * invH * linDamp;
        b.velocity[1] = (b.position[1] - b.prevPos[1]) * invH * linDamp;
        b.velocity[2] = (b.position[2] - b.prevPos[2]) * invH * linDamp;

        quatAngleError(b.rotation, b.prevRot, this.tmpA);
        b.angularVelocity[0] = this.tmpA[0] * invH * angDamp;
        b.angularVelocity[1] = this.tmpA[1] * invH * angDamp;
        b.angularVelocity[2] = this.tmpA[2] * invH * angDamp;
      }
    }

    this.stepCount++;
    return {
      step: this.stepCount,
      time: this.elapsed,
      activeWelds: this.activeWeldCount,
      brokenWelds: this.brokenWeldCount,
      fracturedThisStep,
      maxStressRatio
    };
  }

  getBodyTransform(index: number): { readonly position: Vec3; readonly rotation: Quat } {
    const b = this.bodies[index];
    if (!b) throw new RangeError(`Unknown AVBD body index ${index}.`);
    return {
      position: [b.position[0], b.position[1], b.position[2]],
      rotation: [b.rotation[0], b.rotation[1], b.rotation[2], b.rotation[3]]
    };
  }
}

/** Build a classic running-bond brick wall (`cols x rows`) with grounded static footing or dynamic base. */
export function buildBrickWallSpec(
  cols = 5,
  rows = 4,
  options: { readonly brickSize?: Vec3; readonly material?: AvbdMaterialPreset; readonly staticBase?: boolean } = {}
): AvbdBlockSpec[] {
  const [bw, bh, bd] = options.brickSize ?? [0.8, 0.36, 0.4];
  const material = options.material ?? "brick";
  const staticBase = options.staticBase ?? true;
  const blocks: AvbdBlockSpec[] = [];
  for (let r = 0; r < rows; r++) {
    const stagger = (r % 2) * (bw * 0.5);
    const y = (r + 0.5) * bh;
    for (let c = 0; c < cols; c++) {
      const x = (c - (cols - 1) * 0.5) * bw + stagger;
      blocks.push({
        id: `brick-${r}-${c}`,
        position: [x, y, 0],
        halfExtents: [bw * 0.5, bh * 0.5, bd * 0.5],
        static: staticBase && r === 0,
        material
      });
    }
  }
  return blocks;
}

/* ========================================================================= */
/* 2. sliceMeshByPlane — Exact Plane Clipping + Ear-Clipped Planar Caps      */
/* ========================================================================= */

export interface SliceableMeshData {
  readonly positions: Float32Array | readonly number[];
  readonly normals?: Float32Array | readonly number[];
  readonly uvs?: Float32Array | readonly number[];
  readonly indices?: Uint16Array | Uint32Array | readonly number[];
}

export interface SliceMeshOptions {
  /** World-space scale multiplier for planar interior cap UVs (default `1`). */
  readonly capUvScale?: number;
  /** Signed-distance snap threshold for plane-coincident vertices (default `1e-6`). */
  readonly epsilon?: number;
  /** Spatial weld tolerance when chaining cut boundary loops (default `1e-4`). */
  readonly weldTolerance?: number;
}

export interface SlicedMeshGroup {
  readonly start: number;
  readonly count: number;
  readonly materialIndex: number;
}

export interface SlicedMeshHalf {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly groups: readonly SlicedMeshGroup[];
  readonly outerTriangleCount: number;
  readonly capTriangleCount: number;
}

export interface SliceMeshResult {
  readonly positive: SlicedMeshHalf;
  readonly negative: SlicedMeshHalf;
  readonly cutLoopCount: number;
  readonly planeNormal: [number, number, number];
  readonly planeOffset: number;
}

interface VertexData {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly u: number;
  readonly v: number;
}

interface CutSegment {
  readonly a: [number, number, number];
  readonly b: [number, number, number];
}

class HalfMeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  outerIndexCount = 0;

  pushVertex(v: VertexData): number {
    const idx = this.positions.length / 3;
    this.positions.push(v.x, v.y, v.z);
    this.normals.push(v.nx, v.ny, v.nz);
    this.uvs.push(v.u, v.v);
    return idx;
  }

  pushTriangle(a: VertexData, b: VertexData, c: VertexData): void {
    const i0 = this.pushVertex(a);
    const i1 = this.pushVertex(b);
    const i2 = this.pushVertex(c);
    this.indices.push(i0, i1, i2);
  }

  markOuterEnd(): void {
    this.outerIndexCount = this.indices.length;
  }

  finish(): SlicedMeshHalf {
    const capIndexCount = this.indices.length - this.outerIndexCount;
    const groups: SlicedMeshGroup[] = [];
    if (this.outerIndexCount > 0) {
      groups.push({ start: 0, count: this.outerIndexCount, materialIndex: 0 });
    }
    if (capIndexCount > 0) {
      groups.push({ start: this.outerIndexCount, count: capIndexCount, materialIndex: 1 });
    }
    return {
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
      uvs: Float32Array.from(this.uvs),
      indices: Uint32Array.from(this.indices),
      groups,
      outerTriangleCount: this.outerIndexCount / 3,
      capTriangleCount: capIndexCount / 3
    };
  }
}

function lerpVertex(a: VertexData, b: VertexData, t: number): VertexData {
  const s = 1 - t;
  let nx = a.nx * s + b.nx * t;
  let ny = a.ny * s + b.ny * t;
  let nz = a.nz * s + b.nz * t;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-8) {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  } else {
    nx = 0;
    ny = 1;
    nz = 0;
  }
  return {
    x: a.x * s + b.x * t,
    y: a.y * s + b.y * t,
    z: a.z * s + b.z * t,
    nx,
    ny,
    nz,
    u: a.u * s + b.u * t,
    v: a.v * s + b.v * t
  };
}

function buildPlaneBasis(normal: Vec3): { readonly u: [number, number, number]; readonly v: [number, number, number] } {
  const nx = normal[0], ny = normal[1], nz = normal[2];
  const refX = Math.abs(ny) < 0.9 ? 0 : 1;
  const refY = Math.abs(ny) < 0.9 ? 1 : 0;
  const refZ = 0;
  let ux = refY * nz - refZ * ny;
  let uy = refZ * nx - refX * nz;
  let uz = refX * ny - refY * nx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  // v = normal x u so (u, v, normal) is right-handed (CCW in (u, v) faces +normal!)
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  return { u: [ux, uy, uz], v: [vx, vy, vz] };
}

function chainSegmentsIntoLoops(segments: readonly CutSegment[], weldTol: number): [number, number, number][][] {
  if (segments.length < 3) return [];
  const invTol = 1 / Math.max(weldTol, 1e-6);
  const keyOf = (p: readonly [number, number, number]): string =>
    `${Math.round(p[0] * invTol)},${Math.round(p[1] * invTol)},${Math.round(p[2] * invTol)}`;

  const points: [number, number, number][] = [];
  const keyToId = new Map<string, number>();
  const getId = (p: readonly [number, number, number]): number => {
    const k = keyOf(p);
    const existing = keyToId.get(k);
    if (existing !== undefined) return existing;
    const id = points.length;
    points.push([p[0], p[1], p[2]]);
    keyToId.set(k, id);
    return id;
  };

  // Directed half-edges from oriented slice segments (drop degenerate zero-length edges)
  const edges: { from: number; to: number; used: boolean }[] = [];
  const outgoing = new Map<number, number[]>();
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const from = getId(seg.a);
    const to = getId(seg.b);
    if (from === to) continue;
    const edgeIdx = edges.length;
    edges.push({ from, to, used: false });
    let list = outgoing.get(from);
    if (!list) {
      list = [];
      outgoing.set(from, list);
    }
    list.push(edgeIdx);
  }

  const loops: [number, number, number][][] = [];
  for (let eIdx = 0; eIdx < edges.length; eIdx++) {
    const startEdge = edges[eIdx]!;
    if (startEdge.used) continue;

    const loopIds: number[] = [startEdge.from];
    startEdge.used = true;
    let curr = startEdge.to;
    const guardLimit = edges.length + 2;
    let steps = 0;

    while (curr !== startEdge.from && steps < guardLimit) {
      steps++;
      loopIds.push(curr);
      const nextList = outgoing.get(curr);
      let picked = -1;
      if (nextList) {
        for (let j = 0; j < nextList.length; j++) {
          const candIdx = nextList[j]!;
          if (!edges[candIdx]!.used) {
            picked = candIdx;
            break;
          }
        }
      }
      if (picked === -1) {
        // Fallback: find nearest unused edge start within 8 * weldTol
        let bestDist = weldTol * 8;
        const cp = points[curr]!;
        for (let j = 0; j < edges.length; j++) {
          if (edges[j]!.used) continue;
          const sp = points[edges[j]!.from]!;
          const d = Math.hypot(sp[0] - cp[0], sp[1] - cp[1], sp[2] - cp[2]);
          if (d < bestDist) {
            bestDist = d;
            picked = j;
          }
        }
      }
      if (picked === -1) break;
      edges[picked]!.used = true;
      curr = edges[picked]!.to;
    }

    if (loopIds.length >= 3) {
      loops.push(loopIds.map((id) => points[id]!));
    }
  }

  return loops;
}

function cross2D(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointInTriangle2D(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number
): boolean {
  const c1 = cross2D(ax, ay, bx, by, px, py);
  const c2 = cross2D(bx, by, cx, cy, px, py);
  const c3 = cross2D(cx, cy, ax, ay, px, py);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

/** Deterministic ear-clipping triangulator for simple 2D CCW polygons (handles concave loops). */
function earClipPolygon2D(pts: readonly (readonly [number, number])[]): [number, number, number][] {
  const n = pts.length;
  if (n < 3) return [];

  // Ensure CCW order via shoelace signed area
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % n]!;
    area2 += p[0] * q[1] - q[0] * p[1];
  }
  const ring: number[] = [];
  if (area2 >= 0) {
    for (let i = 0; i < n; i++) ring.push(i);
  } else {
    for (let i = n - 1; i >= 0; i--) ring.push(i);
  }

  const triangles: [number, number, number][] = [];
  let guard = n * n + 16;

  while (ring.length > 3 && guard-- > 0) {
    const m = ring.length;
    let clipped = false;
    for (let i = 0; i < m; i++) {
      const iPrev = ring[(i - 1 + m) % m]!;
      const iCurr = ring[i]!;
      const iNext = ring[(i + 1) % m]!;
      const a = pts[iPrev]!;
      const b = pts[iCurr]!;
      const c = pts[iNext]!;
      const area = cross2D(a[0], a[1], b[0], b[1], c[0], c[1]);
      if (area <= 1e-9) continue;

      let containsOther = false;
      for (let j = 0; j < m; j++) {
        const idx = ring[j]!;
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        const p = pts[idx]!;
        if (pointInTriangle2D(p[0], p[1], a[0], a[1], b[0], b[1], c[0], c[1])) {
          containsOther = true;
          break;
        }
      }
      if (containsOther) continue;

      triangles.push([iPrev, iCurr, iNext]);
      ring.splice(i, 1);
      clipped = true;
      break;
    }

    if (!clipped) {
      // Degenerate/collinear fallback: snip the vertex with largest positive cross product
      let bestIdx = 0;
      let bestArea = -Infinity;
      for (let i = 0; i < m; i++) {
        const a = pts[ring[(i - 1 + m) % m]!]!;
        const b = pts[ring[i]!]!;
        const c = pts[ring[(i + 1) % m]!]!;
        const area = cross2D(a[0], a[1], b[0], b[1], c[0], c[1]);
        if (area > bestArea) {
          bestArea = area;
          bestIdx = i;
        }
      }
      const iPrev = ring[(bestIdx - 1 + m) % m]!;
      const iCurr = ring[bestIdx]!;
      const iNext = ring[(bestIdx + 1) % m]!;
      if (Math.abs(bestArea) > 1e-12) {
        triangles.push([iPrev, iCurr, iNext]);
      }
      ring.splice(bestIdx, 1);
    }
  }

  if (ring.length === 3) {
    triangles.push([ring[0]!, ring[1]!, ring[2]!]);
  }
  return triangles;
}

/**
 * Exact triangle mesh plane-clipping + ear-clipped planar cap triangulation.
 * Splits along `dot(planeNormal, p) - planeOffset = 0` returning closed `{ positive, negative }`
 * meshes with outer/cap material groups and planar cap UVs ready for 3D solid interior materials.
 */
export function sliceMeshByPlane(
  mesh: SliceableMeshData,
  planeNormal: Vec3,
  planeOffset: number,
  options: SliceMeshOptions = {}
): SliceMeshResult {
  const nLen = Math.hypot(planeNormal[0], planeNormal[1], planeNormal[2]);
  if (!Number.isFinite(nLen) || nLen < 1e-8) {
    throw new RangeError("sliceMeshByPlane requires a finite non-zero planeNormal.");
  }
  if (!Number.isFinite(planeOffset)) {
    throw new RangeError("sliceMeshByPlane requires a finite planeOffset.");
  }

  const nx = planeNormal[0] / nLen;
  const ny = planeNormal[1] / nLen;
  const nz = planeNormal[2] / nLen;
  const eps = options.epsilon ?? 1e-6;
  const weldTolerance = options.weldTolerance ?? 1e-4;
  const capUvScale = options.capUvScale ?? 1.0;

  const pos = mesh.positions;
  const vertCount = Math.floor(pos.length / 3);
  const norm = mesh.normals;
  const uv = mesh.uvs;

  const readVertex = (index: number, fallbackNormal: Vec3): VertexData => ({
    x: pos[index * 3]!,
    y: pos[index * 3 + 1]!,
    z: pos[index * 3 + 2]!,
    nx: norm && index * 3 + 2 < norm.length ? norm[index * 3]! : fallbackNormal[0],
    ny: norm && index * 3 + 2 < norm.length ? norm[index * 3 + 1]! : fallbackNormal[1],
    nz: norm && index * 3 + 2 < norm.length ? norm[index * 3 + 2]! : fallbackNormal[2],
    u: uv && index * 2 + 1 < uv.length ? uv[index * 2]! : 0,
    v: uv && index * 2 + 1 < uv.length ? uv[index * 2 + 1]! : 0
  });

  const triCount = mesh.indices ? Math.floor(mesh.indices.length / 3) : Math.floor(vertCount / 3);
  const posHalf = new HalfMeshBuilder();
  const negHalf = new HalfMeshBuilder();
  const cutSegments: CutSegment[] = [];

  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices ? mesh.indices[t * 3]! : t * 3;
    const i1 = mesh.indices ? mesh.indices[t * 3 + 1]! : t * 3 + 1;
    const i2 = mesh.indices ? mesh.indices[t * 3 + 2]! : t * 3 + 2;

    const p0x = pos[i0 * 3]!, p0y = pos[i0 * 3 + 1]!, p0z = pos[i0 * 3 + 2]!;
    const p1x = pos[i1 * 3]!, p1y = pos[i1 * 3 + 1]!, p1z = pos[i1 * 3 + 2]!;
    const p2x = pos[i2 * 3]!, p2y = pos[i2 * 3 + 1]!, p2z = pos[i2 * 3 + 2]!;

    // Compute fallback face normal if normals omitted
    let fnx = (p1y - p0y) * (p2z - p0z) - (p1z - p0z) * (p2y - p0y);
    let fny = (p1z - p0z) * (p2x - p0x) - (p1x - p0x) * (p2z - p0z);
    let fnz = (p1x - p0x) * (p2y - p0y) - (p1y - p0y) * (p2x - p0x);
    const fLen = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= fLen;
    fny /= fLen;
    fnz /= fLen;
    const fNorm: Vec3 = [fnx, fny, fnz];

    const v0 = readVertex(i0, fNorm);
    const v1 = readVertex(i1, fNorm);
    const v2 = readVertex(i2, fNorm);

    const rawD0 = nx * v0.x + ny * v0.y + nz * v0.z - planeOffset;
    const rawD1 = nx * v1.x + ny * v1.y + nz * v1.z - planeOffset;
    const rawD2 = nx * v2.x + ny * v2.y + nz * v2.z - planeOffset;

    const d0 = Math.abs(rawD0) <= eps ? 0 : rawD0;
    const d1 = Math.abs(rawD1) <= eps ? 0 : rawD1;
    const d2 = Math.abs(rawD2) <= eps ? 0 : rawD2;

    const s0 = d0 > 0 ? 1 : d0 < 0 ? -1 : 0;
    const s1 = d1 > 0 ? 1 : d1 < 0 ? -1 : 0;
    const s2 = d2 > 0 ? 1 : d2 < 0 ? -1 : 0;

    // Entirely on positive side (or coplanar facing positive)
    if (s0 >= 0 && s1 >= 0 && s2 >= 0) {
      if (s0 > 0 || s1 > 0 || s2 > 0 || fnx * nx + fny * ny + fnz * nz >= 0) {
        posHalf.pushTriangle(v0, v1, v2);
      } else {
        negHalf.pushTriangle(v0, v1, v2);
      }
      continue;
    }

    // Entirely on negative side
    if (s0 <= 0 && s1 <= 0 && s2 <= 0) {
      negHalf.pushTriangle(v0, v1, v2);
      continue;
    }

    // Triangle strictly straddles the slice plane — rotate vertices canonically so handling is uniform
    const verts: [VertexData, VertexData, VertexData] = [v0, v1, v2];
    const dists: [number, number, number] = [d0, d1, d2];
    const signs: [number, number, number] = [s0, s1, s2];

    const zeroIdx = signs.indexOf(0);
    if (zeroIdx !== -1) {
      // One vertex lies on the plane; the other two lie on strictly opposite sides
      const va = verts[zeroIdx]!;
      const vb = verts[(zeroIdx + 1) % 3]!;
      const vc = verts[(zeroIdx + 2) % 3]!;
      const db = dists[(zeroIdx + 1) % 3]!;
      const dc = dists[(zeroIdx + 2) % 3]!;
      const tCross = db / (db - dc);
      const vCross = lerpVertex(vb, vc, tCross);

      if (db > 0) {
        // Positive: (va, vb, vCross) -> cut edge vCross -> va
        posHalf.pushTriangle(va, vb, vCross);
        negHalf.pushTriangle(va, vCross, vc);
        cutSegments.push({ a: [vCross.x, vCross.y, vCross.z], b: [va.x, va.y, va.z] });
      } else {
        // Positive: (va, vCross, vc) -> cut edge va -> vCross
        posHalf.pushTriangle(va, vCross, vc);
        negHalf.pushTriangle(va, vb, vCross);
        cutSegments.push({ a: [va.x, va.y, va.z], b: [vCross.x, vCross.y, vCross.z] });
      }
      continue;
    }

    // No vertex on plane: 1 vertex isolated on one side, 2 on the other
    const posCount = (s0 > 0 ? 1 : 0) + (s1 > 0 ? 1 : 0) + (s2 > 0 ? 1 : 0);
    const loneSide = posCount === 1 ? 1 : -1;
    const loneIdx = signs.indexOf(loneSide);
    const va = verts[loneIdx]!;
    const vb = verts[(loneIdx + 1) % 3]!;
    const vc = verts[(loneIdx + 2) % 3]!;
    const da = dists[loneIdx]!;
    const db = dists[(loneIdx + 1) % 3]!;
    const dc = dists[(loneIdx + 2) % 3]!;

    const pAB = lerpVertex(va, vb, da / (da - db));
    const pAC = lerpVertex(va, vc, da / (da - dc));

    if (loneSide === 1) {
      // Positive gets 1 triangle (va, pAB, pAC) -> cut edge pAB -> pAC
      posHalf.pushTriangle(va, pAB, pAC);
      negHalf.pushTriangle(pAB, vb, vc);
      negHalf.pushTriangle(pAB, vc, pAC);
      cutSegments.push({ a: [pAB.x, pAB.y, pAB.z], b: [pAC.x, pAC.y, pAC.z] });
    } else {
      // Negative gets 1 triangle (va, pAB, pAC); positive gets quad -> cut edge pAC -> pAB
      negHalf.pushTriangle(va, pAB, pAC);
      posHalf.pushTriangle(pAB, vb, vc);
      posHalf.pushTriangle(pAB, vc, pAC);
      cutSegments.push({ a: [pAC.x, pAC.y, pAC.z], b: [pAB.x, pAB.y, pAB.z] });
    }
  }

  posHalf.markOuterEnd();
  negHalf.markOuterEnd();

  // Chain oriented boundary segments into closed loops & triangulate planar caps via ear-clipping
  const loops = chainSegmentsIntoLoops(cutSegments, weldTolerance);
  const basis = buildPlaneBasis([nx, ny, nz]);

  for (let l = 0; l < loops.length; l++) {
    const loop = loops[l]!;
    if (loop.length < 3) continue;

    // Loop centroid for centered planar UVs
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < loop.length; i++) {
      cx += loop[i]![0];
      cy += loop[i]![1];
      cz += loop[i]![2];
    }
    cx /= loop.length;
    cy /= loop.length;
    cz /= loop.length;

    const pts2D: [number, number][] = [];
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i]!;
      const rx = p[0] - cx;
      const ry = p[1] - cy;
      const rz = p[2] - cz;
      const u = rx * basis.u[0] + ry * basis.u[1] + rz * basis.u[2];
      const v = rx * basis.v[0] + ry * basis.v[1] + rz * basis.v[2];
      pts2D.push([u, v]);
    }

    const capTris = earClipPolygon2D(pts2D);
    for (let t = 0; t < capTris.length; t++) {
      const [ia, ib, ic] = capTris[t]!;
      const pa = loop[ia]!, pb = loop[ib]!, pc = loop[ic]!;
      const uva = pts2D[ia]!, uvb = pts2D[ib]!, uvc = pts2D[ic]!;

      // Negative half cap faces +planeNormal (CCW in basis (u, v))
      const negA: VertexData = { x: pa[0], y: pa[1], z: pa[2], nx, ny, nz, u: uva[0] * capUvScale + 0.5, v: uva[1] * capUvScale + 0.5 };
      const negB: VertexData = { x: pb[0], y: pb[1], z: pb[2], nx, ny, nz, u: uvb[0] * capUvScale + 0.5, v: uvb[1] * capUvScale + 0.5 };
      const negC: VertexData = { x: pc[0], y: pc[1], z: pc[2], nx, ny, nz, u: uvc[0] * capUvScale + 0.5, v: uvc[1] * capUvScale + 0.5 };
      negHalf.pushTriangle(negA, negB, negC);

      // Positive half cap faces -planeNormal (reversed winding)
      const posA: VertexData = { x: pa[0], y: pa[1], z: pa[2], nx: -nx, ny: -ny, nz: -nz, u: uva[0] * capUvScale + 0.5, v: uva[1] * capUvScale + 0.5 };
      const posB: VertexData = { x: pc[0], y: pc[1], z: pc[2], nx: -nx, ny: -ny, nz: -nz, u: uvc[0] * capUvScale + 0.5, v: uvc[1] * capUvScale + 0.5 };
      const posC: VertexData = { x: pb[0], y: pb[1], z: pb[2], nx: -nx, ny: -ny, nz: -nz, u: uvb[0] * capUvScale + 0.5, v: uvb[1] * capUvScale + 0.5 };
      posHalf.pushTriangle(posA, posB, posC);
    }
  }

  return {
    positive: posHalf.finish(),
    negative: negHalf.finish(),
    cutLoopCount: loops.length,
    planeNormal: [nx, ny, nz],
    planeOffset
  };
}
