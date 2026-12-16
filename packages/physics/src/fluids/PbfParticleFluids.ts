/**
 * Aura3D 6.3.0 — Unified Spatial-Hash Position-Based Fluids (PBF) / XPBD Particle Solver.
 *
 * Adapted from `dgreenheck/threejs-particle-fluids` (MIT License) into tier-0 deterministic TypeScript
 * with zero per-frame heap allocations:
 *  - `"liquid"`: incompressible Macklin & Müller PBF splash/pour (Poly6 density, Spiky gradient,
 *    tensile instability `s_corr`, XSPH viscosity)
 *  - `"jelly"`: cohesive shape-matching XPBD soft body (Müller quaternion polar extraction + neighbor collisions)
 *  - `"smoke"`: buoyant turbulent plume (temperature-driven upward lift, 3D curl turbulence, drag)
 */

export type Vec3 = readonly [number, number, number];

export type PbfFluidMode = "liquid" | "jelly" | "smoke";

export const PBF_FLUID_MODES: readonly PbfFluidMode[] = ["liquid", "jelly", "smoke"] as const;

export interface PbfBounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface PbfSphereObstacle {
  readonly center: Vec3;
  readonly radius: number;
}

export interface PbfFluidOptions {
  readonly mode?: PbfFluidMode;
  readonly maxParticles?: number;
  readonly bounds?: PbfBounds;
  readonly smoothingRadius?: number;
  readonly restDensity?: number;
  readonly viscosity?: number;
  readonly gravity?: Vec3;
  readonly iterations?: number;
  readonly substeps?: number;
  /** Shape-matching stiffness in `[0.05, 1]` for `"jelly"` mode (default `0.42`). */
  readonly stiffness?: number;
  /** Upward buoyancy multiplier for `"smoke"` mode (default `1.35`). */
  readonly buoyancy?: number;
  /** Curl turbulence strength for `"smoke"` mode (default `2.2`). */
  readonly turbulence?: number;
  /** Wall bounce restitution `[0, 0.9]` (default `0.2`). */
  readonly restitution?: number;
  readonly obstacles?: readonly PbfSphereObstacle[];
}

export interface PbfStepMetrics {
  readonly activeParticles: number;
  readonly maxDensityRatio: number;
  readonly meanDensity: number;
  readonly maxSpeed: number;
}

const DEFAULT_BOUNDS: PbfBounds = Object.freeze({
  min: [-4, 0, -4] as const,
  max: [4, 6, 4] as const
});

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Spatial-hash Position-Based Fluids / XPBD unified solver (`liquid`, `jelly`, `smoke`).
 * All working buffers and hash tables are pre-allocated at construction for zero per-frame allocations.
 */
export class PbfFluidSolver {
  readonly mode: PbfFluidMode;
  readonly maxParticles: number;
  readonly bounds: { readonly min: [number, number, number]; readonly max: [number, number, number] };
  readonly smoothingRadius: number;
  readonly restDensity: number;
  readonly viscosity: number;

  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly densities: Float32Array;
  readonly temperatures: Float32Array;

  private readonly predicted: Float32Array;
  private readonly deltaPos: Float32Array;
  private readonly xsphVel: Float32Array;
  private readonly restOffsets: Float32Array;
  private readonly lambdas: Float32Array;

  // Pre-allocated open-chained spatial hash grid (zero allocations per step)
  private readonly hashSize: number;
  private readonly hashMask: number;
  private readonly cellHead: Int32Array;
  private readonly particleNext: Int32Array;

  // Pre-allocated scratch buffers for jelly shape-matching rotation extraction
  private readonly jellyQuat: Float64Array;
  private readonly jellyRotMat: Float64Array;
  private readonly jellyCov: Float64Array;

  private readonly gravity: [number, number, number];
  private readonly iterations: number;
  private readonly substeps: number;
  private readonly stiffness: number;
  private readonly buoyancy: number;
  private readonly turbulence: number;
  private readonly restitution: number;
  private readonly poly6Coeff: number;
  private readonly spikyGradCoeff: number;
  private readonly particleMass: number;
  private readonly sCorrDenom: number;
  private readonly h2: number;
  private readonly invH: number;
  private readonly cellMargin: number;

  private obstacles: readonly PbfSphereObstacle[];
  private activeCount = 0;
  private elapsed = 0;

  constructor(options: PbfFluidOptions = {}) {
    const mode: PbfFluidMode = options.mode ?? "liquid";
    if (!PBF_FLUID_MODES.includes(mode)) {
      throw new RangeError(`Unsupported PBF fluid mode "${String(mode)}"; expected one of ${PBF_FLUID_MODES.join(", ")}.`);
    }
    this.mode = mode;
    this.maxParticles = Math.max(8, Math.floor(options.maxParticles ?? 1024));

    const b = options.bounds ?? DEFAULT_BOUNDS;
    if (b.min[0] >= b.max[0] || b.min[1] >= b.max[1] || b.min[2] >= b.max[2]) {
      throw new RangeError("PBF fluid bounds.min must be strictly less than bounds.max on every axis.");
    }
    this.bounds = {
      min: [b.min[0], b.min[1], b.min[2]],
      max: [b.max[0], b.max[1], b.max[2]]
    };

    this.smoothingRadius = Math.max(0.05, options.smoothingRadius ?? 0.36);
    this.restDensity = Math.max(1, options.restDensity ?? 1000);
    this.viscosity = clamp(options.viscosity ?? (mode === "liquid" ? 0.025 : mode === "jelly" ? 0.08 : 0.04), 0, 0.5);
    this.gravity = [...(options.gravity ?? [0, -9.81, 0])] as [number, number, number];
    this.iterations = Math.max(1, Math.floor(options.iterations ?? (mode === "liquid" ? 4 : mode === "jelly" ? 3 : 2)));
    this.substeps = Math.max(1, Math.floor(options.substeps ?? 2));
    this.stiffness = clamp(options.stiffness ?? 0.42, 0.05, 1.0);
    this.buoyancy = Math.max(0, options.buoyancy ?? 1.35);
    this.turbulence = Math.max(0, options.turbulence ?? 2.2);
    this.restitution = clamp(options.restitution ?? (mode === "jelly" ? 0.38 : 0.18), 0, 0.9);
    this.obstacles = options.obstacles ? [...options.obstacles] : [];

    const h = this.smoothingRadius;
    this.h2 = h * h;
    this.invH = 1 / h;
    this.cellMargin = Math.min(h * 0.15, 0.05);

    const h3 = h * h * h;
    const h6 = h3 * h3;
    const h9 = h6 * h3;
    this.poly6Coeff = 315 / (64 * Math.PI * h9);
    this.spikyGradCoeff = -45 / (Math.PI * h6);

    // Calibrate per-particle mass so a close-packed resting cluster sits right at `restDensity`
    const poly6Zero = this.poly6Coeff * h6;
    this.particleMass = this.restDensity / (3.85 * poly6Zero);

    // Reference distance for Macklin & Müller tensile instability correction s_corr (dq = 0.25 * h)
    const dq = 0.25 * h;
    const diffDq = this.h2 - dq * dq;
    this.sCorrDenom = Math.max(1e-12, this.poly6Coeff * diffDq * diffDq * diffDq);

    // Pre-allocate all SoA particle arrays
    this.positions = new Float32Array(this.maxParticles * 3);
    this.predicted = new Float32Array(this.maxParticles * 3);
    this.velocities = new Float32Array(this.maxParticles * 3);
    this.deltaPos = new Float32Array(this.maxParticles * 3);
    this.xsphVel = new Float32Array(this.maxParticles * 3);
    this.restOffsets = new Float32Array(this.maxParticles * 3);
    this.densities = new Float32Array(this.maxParticles);
    this.lambdas = new Float32Array(this.maxParticles);
    this.temperatures = new Float32Array(this.maxParticles);

    // Spatial hash table
    this.hashSize = nextPowerOfTwo(Math.max(256, this.maxParticles * 2));
    this.hashMask = this.hashSize - 1;
    this.cellHead = new Int32Array(this.hashSize);
    this.particleNext = new Int32Array(this.maxParticles);

    // Jelly shape-matching scratch
    this.jellyQuat = new Float64Array([0, 0, 0, 1]);
    this.jellyRotMat = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    this.jellyCov = new Float64Array(9);
  }

  get count(): number {
    return this.activeCount;
  }

  get time(): number {
    return this.elapsed;
  }

  setObstacles(obstacles: readonly PbfSphereObstacle[]): void {
    this.obstacles = [...obstacles];
  }

  clear(): void {
    this.activeCount = 0;
    this.elapsed = 0;
    this.jellyQuat[0] = 0;
    this.jellyQuat[1] = 0;
    this.jellyQuat[2] = 0;
    this.jellyQuat[3] = 1;
  }

  addParticle(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0, temperature = 1): number {
    if (this.activeCount >= this.maxParticles) return -1;
    const i = this.activeCount++;
    const o = i * 3;
    const min = this.bounds.min;
    const max = this.bounds.max;
    const m = this.cellMargin;
    const px = clamp(x, min[0] + m, max[0] - m);
    const py = clamp(y, min[1] + m, max[1] - m);
    const pz = clamp(z, min[2] + m, max[2] - m);
    this.positions[o] = px;
    this.positions[o + 1] = py;
    this.positions[o + 2] = pz;
    this.predicted[o] = px;
    this.predicted[o + 1] = py;
    this.predicted[o + 2] = pz;
    this.velocities[o] = Number.isFinite(vx) ? vx : 0;
    this.velocities[o + 1] = Number.isFinite(vy) ? vy : 0;
    this.velocities[o + 2] = Number.isFinite(vz) ? vz : 0;
    this.densities[i] = this.restDensity;
    this.temperatures[i] = clamp(temperature, 0.05, 3.0);
    return i;
  }

  /** Spawn a 3D lattice block of particles centered at `center` and record rest offsets for `"jelly"` mode. */
  emitBlock(center: Vec3, counts: readonly [number, number, number], spacing?: number): number {
    const step = spacing ?? this.smoothingRadius * 0.55;
    const [nx, ny, nz] = counts;
    let added = 0;
    const startIdx = this.activeCount;
    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let iz = 0; iz < nz; iz++) {
          const ox = (ix - (nx - 1) * 0.5) * step;
          const oy = (iy - (ny - 1) * 0.5) * step;
          const oz = (iz - (nz - 1) * 0.5) * step;
          const id = this.addParticle(center[0] + ox, center[1] + oy, center[2] + oz);
          if (id === -1) break;
          added++;
        }
      }
    }
    if (added > 0 && this.mode === "jelly") {
      this.captureRestShape();
    }
    return this.activeCount - startIdx;
  }

  /** Record current particle offsets from their center of mass as the target `"jelly"` soft-body rest shape. */
  captureRestShape(): void {
    const n = this.activeCount;
    if (n === 0) return;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      cx += this.positions[o]!;
      cy += this.positions[o + 1]!;
      cz += this.positions[o + 2]!;
    }
    const invN = 1 / n;
    cx *= invN;
    cy *= invN;
    cz *= invN;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      this.restOffsets[o] = this.positions[o]! - cx;
      this.restOffsets[o + 1] = this.positions[o + 1]! - cy;
      this.restOffsets[o + 2] = this.positions[o + 2]! - cz;
    }
    this.jellyQuat[0] = 0;
    this.jellyQuat[1] = 0;
    this.jellyQuat[2] = 0;
    this.jellyQuat[3] = 1;
  }

  /** Apply radial velocity impulse to particles within `radius` of `center`. */
  applyImpulse(center: Vec3, radius: number, impulse: Vec3): void {
    if (!Number.isFinite(radius) || radius <= 0) return;
    const r2 = radius * radius;
    for (let i = 0; i < this.activeCount; i++) {
      const o = i * 3;
      const dx = this.positions[o]! - center[0];
      const dy = this.positions[o + 1]! - center[1];
      const dz = this.positions[o + 2]! - center[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const w = 1 - Math.sqrt(d2) / radius;
      this.velocities[o] = this.velocities[o]! + impulse[0] * w;
      this.velocities[o + 1] = this.velocities[o + 1]! + impulse[1] * w;
      this.velocities[o + 2] = this.velocities[o + 2]! + impulse[2] * w;
    }
  }

  copyPositionsTo(target: Float32Array): number {
    const count = Math.min(this.activeCount, Math.floor(target.length / 3));
    target.set(this.positions.subarray(0, count * 3), 0);
    return count;
  }

  private hashCell(cx: number, cy: number, cz: number): number {
    const h = (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) >>> 0;
    return h & this.hashMask;
  }

  private rebuildSpatialHash(): void {
    const n = this.activeCount;
    const pred = this.predicted;
    const invH = this.invH;
    const head = this.cellHead;
    const next = this.particleNext;
    head.fill(-1);

    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const cx = Math.floor(pred[o]! * invH);
      const cy = Math.floor(pred[o + 1]! * invH);
      const cz = Math.floor(pred[o + 2]! * invH);
      const bucket = this.hashCell(cx, cy, cz);
      next[i] = head[bucket]!;
      head[bucket] = i;
    }
  }

  private clampParticleToBounds(i: number, pred: Float32Array): void {
    const o = i * 3;
    const min = this.bounds.min;
    const max = this.bounds.max;
    const m = this.cellMargin;

    const minX = min[0] + m, maxX = max[0] - m;
    const minY = min[1] + m, maxY = max[1] - m;
    const minZ = min[2] + m, maxZ = max[2] - m;

    if (pred[o]! < minX) pred[o] = minX;
    else if (pred[o]! > maxX) pred[o] = maxX;
    if (pred[o + 1]! < minY) pred[o + 1] = minY;
    else if (pred[o + 1]! > maxY) pred[o + 1] = maxY;
    if (pred[o + 2]! < minZ) pred[o + 2] = minZ;
    else if (pred[o + 2]! > maxZ) pred[o + 2] = maxZ;

    // Optional sphere obstacles
    for (let k = 0; k < this.obstacles.length; k++) {
      const obs = this.obstacles[k]!;
      const dx = pred[o]! - obs.center[0];
      const dy = pred[o + 1]! - obs.center[1];
      const dz = pred[o + 2]! - obs.center[2];
      const rMin = obs.radius + m;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < rMin * rMin) {
        const d = Math.sqrt(d2);
        const nx = d > 1e-6 ? dx / d : 0;
        const ny = d > 1e-6 ? dy / d : 1;
        const nz = d > 1e-6 ? dz / d : 0;
        pred[o] = obs.center[0] + nx * rMin;
        pred[o + 1] = obs.center[1] + ny * rMin;
        pred[o + 2] = obs.center[2] + nz * rMin;
      }
    }
  }

  /** Fast Müller iterative quaternion rotation extraction from 3x3 covariance matrix `A` (zero allocations). */
  private applyJellyShapeMatching(): void {
    const n = this.activeCount;
    if (n < 3) return;
    const pred = this.predicted;
    const rest = this.restOffsets;

    let cmx = 0, cmy = 0, cmz = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      cmx += pred[o]!;
      cmy += pred[o + 1]!;
      cmz += pred[o + 2]!;
    }
    const invN = 1 / n;
    cmx *= invN;
    cmy *= invN;
    cmz *= invN;

    // Covariance matrix A = sum_i (p_i - cm) * q_i^T (row-major 3x3)
    const A = this.jellyCov;
    A.fill(0);
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const px = pred[o]! - cmx;
      const py = pred[o + 1]! - cmy;
      const pz = pred[o + 2]! - cmz;
      const qx = rest[o]!;
      const qy = rest[o + 1]!;
      const qz = rest[o + 2]!;
      A[0] = A[0]! + px * qx; A[1] = A[1]! + px * qy; A[2] = A[2]! + px * qz;
      A[3] = A[3]! + py * qx; A[4] = A[4]! + py * qy; A[5] = A[5]! + py * qz;
      A[6] = A[6]! + pz * qx; A[7] = A[7]! + pz * qy; A[8] = A[8]! + pz * qz;
    }

    const q = this.jellyQuat;
    const R = this.jellyRotMat;

    for (let iter = 0; iter < 5; iter++) {
      const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!;
      // Rotation matrix from quaternion
      R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w);     R[2] = 2 * (x * z + y * w);
      R[3] = 2 * (x * y + z * w);     R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
      R[6] = 2 * (x * z - y * w);     R[7] = 2 * (y * z + x * w);     R[8] = 1 - 2 * (x * x + y * y);

      // Cross product of columns of R with columns of A: omega = (sum_c R_c x A_c) / (|sum_c R_c . A_c| + eps)
      const ox =
        (R[3]! * A[6]! - R[6]! * A[3]!) +
        (R[4]! * A[7]! - R[7]! * A[4]!) +
        (R[5]! * A[8]! - R[8]! * A[5]!);
      const oy =
        (R[6]! * A[0]! - R[0]! * A[6]!) +
        (R[7]! * A[1]! - R[1]! * A[7]!) +
        (R[8]! * A[2]! - R[2]! * A[8]!);
      const oz =
        (R[0]! * A[3]! - R[3]! * A[0]!) +
        (R[1]! * A[4]! - R[4]! * A[1]!) +
        (R[2]! * A[5]! - R[5]! * A[2]!);

      const denom =
        Math.abs(
          R[0]! * A[0]! + R[3]! * A[3]! + R[6]! * A[6]! +
          R[1]! * A[1]! + R[4]! * A[4]! + R[7]! * A[7]! +
          R[2]! * A[2]! + R[5]! * A[5]! + R[8]! * A[8]!
        ) + 1e-9;

      const wx = ox / denom;
      const wy = oy / denom;
      const wz = oz / denom;
      const angle = Math.hypot(wx, wy, wz);
      if (angle < 1e-7) break;

      const half = 0.5 * angle;
      const s = Math.sin(half) / angle;
      const dqX = wx * s, dqY = wy * s, dqZ = wz * s, dqW = Math.cos(half);
      const nx = dqW * x + dqX * w + dqY * z - dqZ * y;
      const ny = dqW * y - dqX * z + dqY * w + dqZ * x;
      const nz = dqW * z + dqX * y - dqY * x + dqZ * w;
      const nw = dqW * w - dqX * x - dqY * y - dqZ * z;
      const qLen = Math.hypot(nx, ny, nz, nw) || 1;
      q[0] = nx / qLen;
      q[1] = ny / qLen;
      q[2] = nz / qLen;
      q[3] = nw / qLen;
    }

    // Final rotation matrix & pull each particle smoothly toward cm + R * restOffset
    const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!;
    const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w),     r02 = 2 * (x * z + y * w);
    const r10 = 2 * (x * y + z * w),     r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
    const r20 = 2 * (x * z - y * w),     r21 = 2 * (y * z + x * w),     r22 = 1 - 2 * (x * x + y * y);
    const k = this.stiffness;

    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const rx = rest[o]!, ry = rest[o + 1]!, rz = rest[o + 2]!;
      const gx = cmx + r00 * rx + r01 * ry + r02 * rz;
      const gy = cmy + r10 * rx + r11 * ry + r12 * rz;
      const gz = cmz + r20 * rx + r21 * ry + r22 * rz;
      pred[o] = pred[o]! + (gx - pred[o]!) * k;
      pred[o + 1] = pred[o + 1]! + (gy - pred[o + 1]!) * k;
      pred[o + 2] = pred[o + 2]! + (gz - pred[o + 2]!) * k;
      this.clampParticleToBounds(i, pred);
    }
  }

  /** Advance particle fluid/softbody/smoke solver deterministically by `dt` seconds (zero per-frame allocations). */
  step(dt: number): PbfStepMetrics {
    const n = this.activeCount;
    if (n === 0 || !Number.isFinite(dt) || dt <= 0) {
      return { activeParticles: n, maxDensityRatio: 0, meanDensity: 0, maxSpeed: 0 };
    }

    const clampedDt = Math.min(dt, 0.04);
    const subDt = clampedDt / this.substeps;
    const invSubDt = 1 / subDt;
    const h = this.smoothingRadius;
    const h2 = this.h2;
    const invH = this.invH;
    const invRho0 = 1 / this.restDensity;
    const mass = this.particleMass;
    const poly6 = this.poly6Coeff;
    const spiky = this.spikyGradCoeff;
    const sCorrDenom = this.sCorrDenom;
    const sCorrK = this.mode === "liquid" ? 0.0008 : 0.0002;
    const lambdaEps = 120;

    const pos = this.positions;
    const pred = this.predicted;
    const vel = this.velocities;
    const dPos = this.deltaPos;
    const xsph = this.xsphVel;
    const rhoArr = this.densities;
    const lamArr = this.lambdas;
    const tempArr = this.temperatures;
    const head = this.cellHead;
    const next = this.particleNext;

    const gx = this.gravity[0];
    const gy = this.gravity[1];
    const gz = this.gravity[2];
    const smokeLift = Math.abs(gy) * this.buoyancy;

    for (let sub = 0; sub < this.substeps; sub++) {
      this.elapsed += subDt;
      const t = this.elapsed;

      // 1. Apply external forces (gravity, smoke buoyancy + deterministic 3D curl turbulence) & predict positions
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        let ax = gx;
        let ay = gy;
        let az = gz;

        if (this.mode === "smoke") {
          const px = pos[o]!, py = pos[o + 1]!, pz = pos[o + 2]!;
          const temp = tempArr[i]!;
          // Net buoyant upward lift + divergence-free swirling plume turbulence
          ay = smokeLift * temp;
          ax = this.turbulence * (Math.sin(py * 2.1 + t * 2.4 + pz * 1.3) * 0.65 + Math.cos(pz * 3.1 - t * 1.7) * 0.35);
          az = this.turbulence * (Math.cos(py * 2.3 - t * 2.1 + px * 1.5) * 0.65 + Math.sin(px * 2.9 + t * 1.9) * 0.35);
        }

        const vx = vel[o]! + ax * subDt;
        const vy = vel[o + 1]! + ay * subDt;
        const vz = vel[o + 2]! + az * subDt;
        vel[o] = vx;
        vel[o + 1] = vy;
        vel[o + 2] = vz;

        pred[o] = pos[o]! + vx * subDt;
        pred[o + 1] = pos[o + 1]! + vy * subDt;
        pred[o + 2] = pos[o + 2]! + vz * subDt;
        this.clampParticleToBounds(i, pred);
      }

      // 2. Build spatial hash on predicted positions
      this.rebuildSpatialHash();

      // 3. PBF / XPBD Density Constraint Solver Iterations
      const pressureScale = this.mode === "smoke" ? 0.35 : 1.0;

      for (let iter = 0; iter < this.iterations; iter++) {
        // 3a. Compute Poly6 density and Spiky Lagrange multiplier lambda_i for every particle
        for (let i = 0; i < n; i++) {
          const o = i * 3;
          const pix = pred[o]!, piy = pred[o + 1]!, piz = pred[o + 2]!;
          const cx0 = Math.floor(pix * invH);
          const cy0 = Math.floor(piy * invH);
          const cz0 = Math.floor(piz * invH);

          let rho = mass * poly6 * h2 * h2 * h2; // self contribution
          let gradIX = 0, gradIY = 0, gradIZ = 0;
          let sumGradSq = 0;

          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dz = -1; dz <= 1; dz++) {
                let j = head[this.hashCell(cx0 + dx, cy0 + dy, cz0 + dz)]!;
                while (j !== -1) {
                  if (j !== i) {
                    const oj = j * 3;
                    const rx = pix - pred[oj]!;
                    const ry = piy - pred[oj + 1]!;
                    const rz = piz - pred[oj + 2]!;
                    const r2 = rx * rx + ry * ry + rz * rz;
                    if (r2 < h2) {
                      const diff = h2 - r2;
                      rho += mass * poly6 * diff * diff * diff;
                      if (r2 > 1e-12) {
                        const r = Math.sqrt(r2);
                        const hr = h - r;
                        const gFactor = (mass * spiky * hr * hr * invRho0) / r;
                        const gxJ = rx * gFactor;
                        const gyJ = ry * gFactor;
                        const gzJ = rz * gFactor;
                        gradIX += gxJ;
                        gradIY += gyJ;
                        gradIZ += gzJ;
                        sumGradSq += gxJ * gxJ + gyJ * gyJ + gzJ * gzJ;
                      }
                    }
                  }
                  j = next[j]!;
                }
              }
            }
          }

          rhoArr[i] = rho;
          const C = rho * invRho0 - 1;
          if (C > 0) {
            sumGradSq += gradIX * gradIX + gradIY * gradIY + gradIZ * gradIZ;
            lamArr[i] = (-C / (sumGradSq + lambdaEps)) * pressureScale;
          } else {
            lamArr[i] = 0;
          }
        }

        // 3b. Compute position corrections deltaPos_i with tensile instability s_corr
        dPos.fill(0, 0, n * 3);
        for (let i = 0; i < n; i++) {
          const o = i * 3;
          const pix = pred[o]!, piy = pred[o + 1]!, piz = pred[o + 2]!;
          const lamI = lamArr[i]!;
          const cx0 = Math.floor(pix * invH);
          const cy0 = Math.floor(piy * invH);
          const cz0 = Math.floor(piz * invH);

          let corrX = 0, corrY = 0, corrZ = 0;

          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dz = -1; dz <= 1; dz++) {
                let j = head[this.hashCell(cx0 + dx, cy0 + dy, cz0 + dz)]!;
                while (j !== -1) {
                  if (j !== i) {
                    const oj = j * 3;
                    const rx = pix - pred[oj]!;
                    const ry = piy - pred[oj + 1]!;
                    const rz = piz - pred[oj + 2]!;
                    const r2 = rx * rx + ry * ry + rz * rz;
                    if (r2 > 1e-12 && r2 < h2) {
                      const r = Math.sqrt(r2);
                      const diff = h2 - r2;
                      const wRatio = (poly6 * diff * diff * diff) / sCorrDenom;
                      const w2 = wRatio * wRatio;
                      const sCorr = -sCorrK * w2 * w2;
                      const hr = h - r;
                      const coeff = (mass * (lamI + lamArr[j]! + sCorr) * spiky * hr * hr * invRho0) / r;
                      corrX += rx * coeff;
                      corrY += ry * coeff;
                      corrZ += rz * coeff;
                    }
                  }
                  j = next[j]!;
                }
              }
            }
          }

          // Clamp correction magnitude to preserve stability under extreme compression
          const maxCorr = h * 0.45;
          const cLen = Math.hypot(corrX, corrY, corrZ);
          if (cLen > maxCorr) {
            const sc = maxCorr / cLen;
            corrX *= sc;
            corrY *= sc;
            corrZ *= sc;
          }
          dPos[o] = corrX;
          dPos[o + 1] = corrY;
          dPos[o + 2] = corrZ;
        }

        // 3c. Apply position updates & boundary clamping
        for (let i = 0; i < n; i++) {
          const o = i * 3;
          pred[o] = pred[o]! + dPos[o]!;
          pred[o + 1] = pred[o + 1]! + dPos[o + 1]!;
          pred[o + 2] = pred[o + 2]! + dPos[o + 2]!;
          this.clampParticleToBounds(i, pred);
        }

        // 3d. Jelly shape matching projection inside constraint loop
        if (this.mode === "jelly") {
          this.applyJellyShapeMatching();
        }
      }

      // 4. Derive velocities from position deltas + wall restitution damping
      const maxVel = 35;
      const drag = this.mode === "smoke" ? Math.exp(-1.4 * subDt) : 0.998;
      const min = this.bounds.min;
      const max = this.bounds.max;
      const epsWall = this.cellMargin + 1e-4;

      for (let i = 0; i < n; i++) {
        const o = i * 3;
        let vx = (pred[o]! - pos[o]!) * invSubDt * drag;
        let vy = (pred[o + 1]! - pos[o + 1]!) * invSubDt * drag;
        let vz = (pred[o + 2]! - pos[o + 2]!) * invSubDt * drag;

        // Soft wall bounce damping when resting against walls
        if ((pred[o]! <= min[0] + epsWall && vx < 0) || (pred[o]! >= max[0] - epsWall && vx > 0)) vx *= -this.restitution;
        if ((pred[o + 1]! <= min[1] + epsWall && vy < 0) || (pred[o + 1]! >= max[1] - epsWall && vy > 0)) vy *= -this.restitution;
        if ((pred[o + 2]! <= min[2] + epsWall && vz < 0) || (pred[o + 2]! >= max[2] - epsWall && vz > 0)) vz *= -this.restitution;

        const speed = Math.hypot(vx, vy, vz);
        if (speed > maxVel) {
          const sc = maxVel / speed;
          vx *= sc;
          vy *= sc;
          vz *= sc;
        }
        vel[o] = vx;
        vel[o + 1] = vy;
        vel[o + 2] = vz;
      }

      // 5. XSPH Viscosity Smoothing (zero allocations)
      if (this.viscosity > 0) {
        const visc = this.viscosity;
        for (let i = 0; i < n; i++) {
          const o = i * 3;
          const pix = pred[o]!, piy = pred[o + 1]!, piz = pred[o + 2]!;
          const vix = vel[o]!, viy = vel[o + 1]!, viz = vel[o + 2]!;
          const cx0 = Math.floor(pix * invH);
          const cy0 = Math.floor(piy * invH);
          const cz0 = Math.floor(piz * invH);

          let sx = 0, sy = 0, sz = 0;
          let wSum = 0;

          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dz = -1; dz <= 1; dz++) {
                let j = head[this.hashCell(cx0 + dx, cy0 + dy, cz0 + dz)]!;
                while (j !== -1) {
                  if (j !== i) {
                    const oj = j * 3;
                    const rx = pix - pred[oj]!;
                    const ry = piy - pred[oj + 1]!;
                    const rz = piz - pred[oj + 2]!;
                    const r2 = rx * rx + ry * ry + rz * rz;
                    if (r2 < h2) {
                      const diff = h2 - r2;
                      const w = poly6 * diff * diff * diff;
                      sx += (vel[oj]! - vix) * w;
                      sy += (vel[oj + 1]! - viy) * w;
                      sz += (vel[oj + 2]! - viz) * w;
                      wSum += w;
                    }
                  }
                  j = next[j]!;
                }
              }
            }
          }

          if (wSum > 1e-12) {
            const scale = visc / wSum;
            xsph[o] = vix + sx * scale;
            xsph[o + 1] = viy + sy * scale;
            xsph[o + 2] = viz + sz * scale;
          } else {
            xsph[o] = vix;
            xsph[o + 1] = viy;
            xsph[o + 2] = viz;
          }
        }
        vel.set(xsph.subarray(0, n * 3), 0);
      }

      // 6. Commit predicted positions
      pos.set(pred.subarray(0, n * 3), 0);
    }

    // Compute step telemetry
    let maxRatio = 0;
    let rhoSum = 0;
    let maxSpeed = 0;
    for (let i = 0; i < n; i++) {
      const r = rhoArr[i]!;
      rhoSum += r;
      const ratio = r * invRho0;
      if (ratio > maxRatio) maxRatio = ratio;
      const o = i * 3;
      const sp = Math.hypot(vel[o]!, vel[o + 1]!, vel[o + 2]!);
      if (sp > maxSpeed) maxSpeed = sp;
    }

    return {
      activeParticles: n,
      maxDensityRatio: maxRatio,
      meanDensity: rhoSum / n,
      maxSpeed
    };
  }
}
