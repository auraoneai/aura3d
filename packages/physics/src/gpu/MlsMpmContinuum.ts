/**
 * Aura3D 6.4.2 — WebGPU 100k-Particle Moving Least Squares Material Point Method (MLS-MPM) Continuum Solver.
 *
 * Implements:
 *  - Native WGSL compute kernels (`MLS_MPM_WGSL`) with 4-pass fixed-point atomic P2G / Grid-Update / G2P
 *    supporting up to 100,000 particles on WebGPU.
 *  - Deterministic zero-allocation CPU reference step (scaled particle cap for WebGL2/CPU fallback)
 *    with exact quadratic B-spline partition-of-unity weights, APIC affine momentum transfer, and
 *    3x3 Jacobi SVD / polar decomposition supporting all 6 continuum material models:
 *      * `"snow"`: Cam-Clay / singular-value plasticity + exponential hardening
 *      * `"sand"`: Drucker-Prager yield cone return mapping in principal Hencky log-strain space
 *      * `"jelly"`: Neo-Hookean / Fixed-Corotated hyperelastic soft continuum
 *      * `"ink"`: Low-yield weakly compressible shear-thinning Herschel-Bulkley fluid
 *      * `"mud"`: High-yield viscoplastic Herschel-Bulkley paste
 *      * `"wet-sand"`: `"sand"` with the yield cone's apex shifted into tension by cohesion (Klar et al. 2016,
 *        "Drucker-Prager Elastoplasticity for Sand Animation")
 *  - Moving sphere / box / capsule colliders with Coulomb friction resolved on the grid nodes and again on the
 *    particles (Stomakhin et al. 2013, "A Material Point Method for Snow Simulation")
 *  - Several materials in one solver (a material id per particle) and CFL-based automatic substeps
 *
 * The colliders, cohesion and automatic substeps were written after anomalyco/bloodshot (MIT).
 */

import type {
  WebGpuComputeBufferLike,
  WebGpuComputeDeviceLike
} from "./NeuralDeformables.js";
import { GpuMpmDisplay, type GpuDisplayBuffer, type GpuMpmDisplayLook } from "./GpuDisplay.js";

export type MpmVec3 = readonly [number, number, number];
export type MlsMpmMaterialPreset = "snow" | "sand" | "jelly" | "ink" | "mud" | "wet-sand";
export type MlsMpmBoundaryMode = "sticky" | "slip" | "separate";

/** Material presets in `materialId` order. */
export const MLS_MPM_MATERIAL_NAMES: readonly MlsMpmMaterialPreset[] = [
  "snow",
  "sand",
  "jelly",
  "ink",
  "mud",
  "wet-sand"
] as const;

export const MLS_MPM_MAX_GPU_PARTICLES = 100_000;
export const MLS_MPM_CPU_FALLBACK_PARTICLE_CAP = 8_192;
/** Most colliders `MlsMpmSolver.setColliders` accepts. */
export const MLS_MPM_MAX_COLLIDERS = 16;

export interface MlsMpmMaterialProperties {
  readonly materialId: number;
  readonly density: number;
  readonly youngsModulus: number;
  readonly poissonsRatio: number;
  readonly hardening: number;
  readonly criticalCompression: number;
  readonly criticalStretch: number;
  readonly frictionAngleDeg: number;
  readonly yieldStress: number;
  readonly consistency: number;
  readonly flowIndex: number;
  readonly bulkModulus: number;
  /** Cohesion of sand-type materials (same stress unit as `youngsModulus`); `0` is dry. */
  readonly cohesion?: number;
  readonly defaultColor: string;
}

/**
 * Largest velocity change one substep of stress may give a grid node, in grid cells per substep. A fixed 0.4 m/s cap
 * ignored the cell size and the step: it held about 1.5 Pa, less than the weight of a snow block, so piles sank flat.
 */
const MLS_MPM_STRESS_CFL = 0.25;

export const MLS_MPM_MATERIALS: Readonly<Record<MlsMpmMaterialPreset, MlsMpmMaterialProperties>> = Object.freeze({
  snow: Object.freeze({
    materialId: 0,
    density: 0.45,
    youngsModulus: 180,
    poissonsRatio: 0.22,
    hardening: 8.5,
    criticalCompression: 0.025,
    criticalStretch: 0.0075,
    frictionAngleDeg: 0,
    yieldStress: 0,
    consistency: 0.05,
    flowIndex: 1.0,
    bulkModulus: 110,
    cohesion: 0,
    defaultColor: "#f1f6fb"
  }),
  sand: Object.freeze({
    materialId: 1,
    density: 1.55,
    youngsModulus: 240,
    poissonsRatio: 0.28,
    hardening: 0,
    criticalCompression: 0,
    criticalStretch: 0,
    frictionAngleDeg: 32,
    yieldStress: 0,
    consistency: 0.04,
    flowIndex: 1.0,
    bulkModulus: 160,
    cohesion: 0,
    defaultColor: "#d9b37c"
  }),
  jelly: Object.freeze({
    materialId: 2,
    density: 1.05,
    youngsModulus: 220,
    poissonsRatio: 0.35,
    hardening: 0,
    criticalCompression: 0,
    criticalStretch: 0,
    frictionAngleDeg: 0,
    yieldStress: 0,
    consistency: 0.02,
    flowIndex: 1.0,
    bulkModulus: 240,
    cohesion: 0,
    defaultColor: "#ff4f9a"
  }),
  ink: Object.freeze({
    materialId: 3,
    density: 1.0,
    youngsModulus: 80,
    poissonsRatio: 0.42,
    hardening: 0,
    criticalCompression: 0,
    criticalStretch: 0,
    frictionAngleDeg: 0,
    yieldStress: 0.015,
    consistency: 0.04,
    flowIndex: 0.88,
    bulkModulus: 115,
    cohesion: 0,
    defaultColor: "#1b2845"
  }),
  mud: Object.freeze({
    materialId: 4,
    density: 1.65,
    youngsModulus: 140,
    poissonsRatio: 0.38,
    hardening: 0,
    criticalCompression: 0,
    criticalStretch: 0,
    frictionAngleDeg: 0,
    yieldStress: 5.2,
    consistency: 2.9,
    flowIndex: 0.55,
    bulkModulus: 150,
    cohesion: 0,
    defaultColor: "#5c4330"
  }),
  "wet-sand": Object.freeze({
    materialId: 5,
    density: 1.9,
    youngsModulus: 240,
    poissonsRatio: 0.28,
    hardening: 0,
    criticalCompression: 0,
    criticalStretch: 0,
    frictionAngleDeg: 37,
    yieldStress: 0,
    consistency: 0.04,
    flowIndex: 1.0,
    bulkModulus: 160,
    cohesion: 2.0,
    defaultColor: "#a5834f"
  })
});

/** A preset with the derived parameters both backends evaluate. */
interface MlsMpmConstitutive extends MlsMpmMaterialProperties {
  readonly mu: number;
  readonly lambda: number;
  /** Drucker-Prager cone slope. */
  readonly alphaDp: number;
  /** Volumetric Hencky strain the cone's apex is shifted by (Klar et al. 2016); `0` without cohesion. */
  readonly cohesionStrain: number;
  /** Compression wave speed at rest, for the automatic substep count. */
  readonly waveSpeed: number;
}

function deriveConstitutive(props: MlsMpmMaterialProperties): MlsMpmConstitutive {
  const E = props.youngsModulus;
  const nu = props.poissonsRatio;
  const mu = E / (2 * (1 + nu));
  const lambda = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const phiRad = (props.frictionAngleDeg * Math.PI) / 180;
  const sinPhi = Math.sin(phiRad);
  const alphaDp = Math.sqrt(2 / 3) * (2 * sinPhi) / (3 - sinPhi);
  const cohesion = props.cohesion ?? 0;
  const cohesionStrain = cohesion > 0 && sinPhi > 0
    ? Math.min(Math.max((3 * cohesion * Math.cos(phiRad)) / ((3 * lambda + 2 * mu) * sinPhi), 0), 0.2)
    : 0;
  return { ...props, mu, lambda, alphaDp, cohesionStrain, waveSpeed: Math.sqrt((lambda + 2 * mu) / props.density) };
}

export interface MlsMpmBounds {
  readonly min: MpmVec3;
  readonly max: MpmVec3;
}

/** A moving sphere, box or capsule (local Y axis) in the solver's space; see `MlsMpmSolver.setColliders`. */
export interface MlsMpmCollider {
  readonly shape: "sphere" | "box" | "capsule";
  readonly position: MpmVec3;
  /** Quaternion xyzw (normalised by the solver). */
  readonly rotation: readonly [number, number, number, number];
  /** sphere: radius; box: half extents; capsule: radius, half height. */
  readonly dimensions: MpmVec3;
  /** Velocity of `position`. Default 0. */
  readonly linearVelocity?: MpmVec3;
  /** Angular velocity about `position` in rad/s. Default 0. */
  readonly angularVelocity?: MpmVec3;
  /** Coulomb friction coefficient, `>= 0`. Default 0.5; `0` slips freely. */
  readonly friction?: number;
}

export interface MlsMpmOptions {
  readonly material?: MlsMpmMaterialPreset;
  /** Requested particle budget (up to 100,000+ on WebGPU; scaled cleanly on CPU fallback). */
  readonly particles?: number;
  /** Optional explicit CPU reference cap (default `4096`, max `MLS_MPM_CPU_FALLBACK_PARTICLE_CAP`). */
  readonly cpuParticleCap?: number;
  /** Cubic grid resolution along largest domain axis (`[8, 128]`, default `20`). */
  readonly gridResolution?: number;
  readonly bounds?: MlsMpmBounds;
  readonly gravity?: MpmVec3;
  /**
   * Substeps per `step()`: an integer in [1, 64] (default `4`), or `"auto"` to choose 1 to 32 each step from the
   * cell size, the stiffness of the live materials and the fastest particle or collider.
   */
  readonly substeps?: number | "auto";
  readonly boundaryMode?: MlsMpmBoundaryMode;
}

export interface MlsMpmStepMetrics {
  readonly step: number;
  readonly time: number;
  readonly material: MlsMpmMaterialPreset;
  readonly backend: "webgpu" | "cpu";
  readonly activeParticles: number;
  readonly requestedParticles: number;
  readonly totalMass: number;
  readonly totalMomentum: [number, number, number];
  readonly kineticEnergy: number;
  readonly maxSpeed: number;
  readonly meanJp: number;
  readonly centerOfMass: [number, number, number];
  /** Substeps this step ran (`0` when nothing was stepped). */
  readonly substeps?: number;
  /**
   * Simulated seconds this step covered. Less than `dt` when `dt` was over 0.04 s, or when a budget caps
   * `substeps: "auto"` below what the live materials need: the solver then runs slower than real time instead of becoming unstable.
   */
  readonly advancedSeconds?: number;
}

/** Metrics derived from the particle arrays alone. */
type MlsMpmStateMetrics = Omit<MlsMpmStepMetrics, "step" | "time" | "backend" | "requestedParticles" | "substeps" | "advancedSeconds">;

const DEFAULT_MPM_BOUNDS: MlsMpmBounds = Object.freeze({
  min: [-2, 0, -2] as const,
  max: [2, 4, 2] as const
});

const GPU_BUFFER_USAGE_MAP_READ = 0x0001;
const GPU_BUFFER_USAGE_STORAGE = 0x0080;
const GPU_BUFFER_USAGE_UNIFORM = 0x0040;
const GPU_BUFFER_USAGE_COPY_DST = 0x0008;
const GPU_BUFFER_USAGE_COPY_SRC = 0x0004;
const GPU_MAP_MODE_READ = 0x0001;
const GPU_SHADER_STAGE_COMPUTE = 0x4;

/** Material presets in the uniform material table, and vec4s per preset. */
const MLS_MPM_MATERIAL_COUNT = 6;
const MLS_MPM_MATERIAL_VEC4S = 3;
/** vec4s per collider: position + shape, rotation, dimensions + friction, linear velocity, angular velocity. */
const MLS_MPM_COLLIDER_VEC4S = 5;
const MLS_MPM_COLLIDER_FLOATS = MLS_MPM_COLLIDER_VEC4S * 4;
const MLS_MPM_COLLIDER_SHAPES = ["sphere", "box", "capsule"] as const;
/** Byte size of the `MpmUniforms` block in `MLS_MPM_WGSL`: 9 x vec4. */
export const MLS_MPM_UNIFORM_BYTES = 144;
/** Float offset of the colliders in the `MpmTables` block, after the material table, and the block's byte size. */
const MLS_MPM_TABLE_COLLIDERS_AT = MLS_MPM_MATERIAL_COUNT * MLS_MPM_MATERIAL_VEC4S * 4;
const MLS_MPM_TABLE_BYTES = (MLS_MPM_TABLE_COLLIDERS_AT + MLS_MPM_MAX_COLLIDERS * MLS_MPM_COLLIDER_FLOATS) * 4;
/** Share of a cell that the fastest signal may cross per automatic substep. */
const MLS_MPM_AUTO_CFL = 0.35;
const MLS_MPM_AUTO_MAX_SUBSTEPS = 32;
/** Extra automatic substeps on WebGPU, where particle speed is known only from the last landed readback. */
const MLS_MPM_AUTO_GPU_MARGIN = 1.25;
/**
 * Share of the automatic substep count each material needs to stay calm, by material id. Measured by dragging a box
 * through a bed for 5 s on 20 and 32 cell grids: with fewer substeps the bed keeps moving and swells.
 */
const MLS_MPM_STABLE_SHARE = [0.6, 0.35, 0.6, 0.8, 0.85, 0.45] as const;
/** Compute entry points in `MLS_MPM_WGSL`, dispatched in this order once per substep. */
export const MLS_MPM_ENTRY_POINTS = ["clear_grid", "p2g_scatter", "grid_update", "g2p_gather"] as const;
/** Bytes read back per particle: `posMass` (vec4) + `velJp` (vec4). */
export const MLS_MPM_READBACK_BYTES_PER_PARTICLE = 32;
/**
 * Largest per-cell momentum (in units of the heaviest particle's mass times m/s) the i32 fixed-point
 * grid can hold; sets `fixedPointScale = 2^31 / (maxParticleMass * MLS_MPM_FIXED_POINT_HEADROOM)`.
 */
const MLS_MPM_FIXED_POINT_HEADROOM = 20_000;

/** Budget accepted by `MlsMpmSolver.setSolverBudget`. */
export interface MlsMpmSolverBudget {
  /** Substeps per `step()` on either backend, integer in [1, 64]. With `substeps: "auto"` it is the ceiling (at most 32). */
  readonly substeps?: number;
  /** CPU-path particle cap, integer in [1, `maxParticles`]. Ignored on the WebGPU path. */
  readonly particleCap?: number;
}

interface MlsMpmGpuResources {
  readonly device: WebGpuComputeDeviceLike;
  readonly capacity: number;
  readonly pipelines: readonly unknown[];
  readonly bindGroup: unknown;
  readonly uniformBuf: WebGpuComputeBufferLike;
  readonly tableBuf: WebGpuComputeBufferLike;
  readonly posMassBuf: WebGpuComputeBufferLike;
  readonly velJpBuf: WebGpuComputeBufferLike;
  readonly affineBuf: WebGpuComputeBufferLike;
  readonly deformBuf: WebGpuComputeBufferLike;
  readonly gridAtomicBuf: WebGpuComputeBufferLike;
  readonly gridVelBuf: WebGpuComputeBufferLike;
  readonly stagingBuf: WebGpuComputeBufferLike;
  readonly uniformBytes: ArrayBuffer;
  readonly uniformF32: Float32Array;
  readonly uniformU32: Uint32Array;
  readonly tableF32: Float32Array;
  /** Reused upload scratch (12 floats per particle, the widest per-particle record). */
  readonly uploadScratch: Float32Array;
  validateNextSubmit: boolean;
}

function missingMpmDeviceApis(device: WebGpuComputeDeviceLike | null | undefined): string[] {
  if (!device || typeof device !== "object") return ["a device object"];
  const missing: string[] = [];
  const required = [
    "createShaderModule",
    "createComputePipeline",
    "createBindGroupLayout",
    "createPipelineLayout",
    "createBindGroup",
    "createBuffer",
    "createCommandEncoder"
  ] as const;
  for (const name of required) {
    if (typeof (device as unknown as Record<string, unknown>)[name] !== "function") missing.push(name);
  }
  if (!device.queue || typeof device.queue.writeBuffer !== "function" || typeof device.queue.submit !== "function") {
    missing.push("queue.writeBuffer/queue.submit");
  }
  return missing;
}

function discardMpmErrorScope(device: WebGpuComputeDeviceLike): void {
  try {
    const popped = device.popErrorScope?.();
    if (popped && typeof popped.then === "function") popped.then(() => {}, () => {});
  } catch {
    // The scope stack is already unbalanced; nothing more to do.
  }
}

function describeMpmError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

/* ========================================================================= */
/* 1. Native WebGPU WGSL 100k-Particle MLS-MPM Compute Kernels               */
/* ========================================================================= */

/**
 * Native WebGPU WGSL compute shader suite for MLS-MPM continuum simulation. It is a line-by-line port
 * of the CPU reference step in `MlsMpmSolver` (same quadratic B-spline weights, same Jacobi SVD, same
 * constitutive models, clamps, stress cap, boundary rules and position containment), in f32 with
 * fixed-point i32 atomics for the scatter. Four entry points run once per substep, in order:
 *  - `clear_grid`: zeroes the fixed-point atomic grid (momentum xyz + mass per cell) and grid velocities
 *  - `p2g_scatter`: updates `F` / `Jp` and evaluates each particle's Kirchhoff stress for its own material
 *    (Cam-Clay snow, Drucker-Prager sand with optional cohesion, Neo-Hookean jelly, Tait + Herschel-Bulkley
 *    ink/mud), caps it, then scatters APIC momentum and mass with `atomicAdd`
 *  - `grid_update`: momentum / mass -> velocity, gravity, collider contact with Coulomb friction, wall handling
 *    per `boundaryMode` (0 = sticky, 1 = slip, 2 = separate) with ground friction for snow, sand and mud
 *  - `g2p_gather`: gathers velocity and the APIC affine matrix `C`, advects, pushes positions out of
 *    colliders and contains them
 *
 * Bindings (group 0): 0 uniform `MpmUniforms` (144 bytes), 1 `posMass` (xyz, mass), 2 `velJp`
 * (xyz, Jp), 3 `affineRows` (3 row vec4s of `C` per particle), 4 `deformRows` (3 row vec4s of `F`; the
 * first row's w is the particle's material id),
 * 5 `gridAtomic` (4 i32 per cell), 6 `gridVel` (xyz velocity, w mass), 7 uniform
 * `MpmTables` (materials and colliders). Every storage binding is
 * `read_write`. `posMass` and `velJp` are the only buffers read back to the CPU.
 */
export const MLS_MPM_WGSL = /* wgsl */ `
struct MpmUniforms {
  boundsMin: vec4<f32>,  // xyz = domain min, w = dx
  boundsMax: vec4<f32>,  // xyz = domain max, w = invDx
  gravity: vec4<f32>,    // xyz = gravity, w = substep dt
  gridDims: vec4<u32>,   // x = nx, y = ny, z = nz, w = active particle count
  // material0, material1, material2.xy and step0.y hold the primary material; the kernels read the table below instead.
  material0: vec4<f32>,  // x = mu0, y = lambda0, z = hardening, w = bulkModulus
  material1: vec4<f32>,  // x = criticalCompression, y = criticalStretch, z = yieldStress, w = consistency
  material2: vec4<f32>,  // x = flowIndex, y = alphaDp, z = fixedPointScale, w = restVol
  step0: vec4<f32>,      // x = forceCoeff, y = max Herschel-Bulkley viscosity, z = wallMargin, w = posEps
  flags: vec4<u32>,      // x = primary materialId (floor friction), y = boundaryMode, z = collider count
};

struct MpmTables {
  // Per material id (0 snow, 1 sand, 2 jelly, 3 ink, 4 mud, 5 wet sand):
  // [mu, lambda, hardening, bulk], [critCompression, critStretch, yieldStress, consistency],
  // [flowIndex, alphaDp, cohesionStrain, viscosityCap]
  materials: array<vec4<f32>, ${MLS_MPM_MATERIAL_COUNT * MLS_MPM_MATERIAL_VEC4S}>,
  // Per collider: [position, shape (0 sphere, 1 box, 2 capsule)], [rotation xyzw], [dimensions, friction],
  // [linearVelocity, 0], [angularVelocity, 0]
  colliders: array<vec4<f32>, ${MLS_MPM_MAX_COLLIDERS * MLS_MPM_COLLIDER_VEC4S}>,
};

struct Svd3 {
  U: array<f32, 9>,
  V: array<f32, 9>,
  s: vec3<f32>,
};

@group(0) @binding(0) var<uniform> u: MpmUniforms;
@group(0) @binding(1) var<storage, read_write> posMass: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> velJp: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> affineRows: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> deformRows: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> gridAtomic: array<atomic<i32>>;
@group(0) @binding(6) var<storage, read_write> gridVel: array<vec4<f32>>;
@group(0) @binding(7) var<uniform> tables: MpmTables;

fn bspline_weights(f: f32) -> vec3<f32> {
  return vec3<f32>(0.5 * (1.5 - f) * (1.5 - f), 0.75 - (f - 1.0) * (f - 1.0), 0.5 * (f - 0.5) * (f - 0.5));
}

// Cyclic Jacobi SVD of a row-major 3x3 F (same algorithm as the CPU svd3x3).
fn svd3(Fin: array<f32, 9>) -> Svd3 {
  var F = Fin;
  var S: array<f32, 9>;
  S[0] = F[0] * F[0] + F[3] * F[3] + F[6] * F[6];
  S[1] = F[0] * F[1] + F[3] * F[4] + F[6] * F[7];
  S[2] = F[0] * F[2] + F[3] * F[5] + F[6] * F[8];
  S[3] = S[1];
  S[4] = F[1] * F[1] + F[4] * F[4] + F[7] * F[7];
  S[5] = F[1] * F[2] + F[4] * F[5] + F[7] * F[8];
  S[6] = S[2];
  S[7] = S[5];
  S[8] = F[2] * F[2] + F[5] * F[5] + F[8] * F[8];
  var V = array<f32, 9>(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);

  for (var sweep = 0u; sweep < 6u; sweep = sweep + 1u) {
    for (var pair = 0u; pair < 3u; pair = pair + 1u) {
      var p = 0u;
      var q = 1u;
      if (pair == 1u) {
        q = 2u;
      } else if (pair == 2u) {
        p = 1u;
        q = 2u;
      }
      let spq = S[p * 3u + q];
      if (abs(spq) < 1e-12) {
        continue;
      }
      let spp = S[p * 3u + p];
      let sqq = S[q * 3u + q];
      let tau = (sqq - spp) / (2.0 * spq);
      var t: f32;
      if (tau >= 0.0) {
        t = 1.0 / (tau + sqrt(1.0 + tau * tau));
      } else {
        t = -1.0 / (-tau + sqrt(1.0 + tau * tau));
      }
      let c = 1.0 / sqrt(1.0 + t * t);
      let s = t * c;
      for (var r = 0u; r < 3u; r = r + 1u) {
        if (r == p || r == q) {
          continue;
        }
        let srp = S[r * 3u + p];
        let srq = S[r * 3u + q];
        let np = c * srp - s * srq;
        let nq = s * srp + c * srq;
        S[r * 3u + p] = np;
        S[p * 3u + r] = np;
        S[r * 3u + q] = nq;
        S[q * 3u + r] = nq;
      }
      S[p * 3u + p] = c * c * spp - 2.0 * s * c * spq + s * s * sqq;
      S[q * 3u + q] = s * s * spp + 2.0 * s * c * spq + c * c * sqq;
      S[p * 3u + q] = 0.0;
      S[q * 3u + p] = 0.0;
      for (var r = 0u; r < 3u; r = r + 1u) {
        let vrp = V[r * 3u + p];
        let vrq = V[r * 3u + q];
        V[r * 3u + p] = c * vrp - s * vrq;
        V[r * 3u + q] = s * vrp + c * vrq;
      }
    }
  }

  let detV = V[0] * (V[4] * V[8] - V[5] * V[7]) - V[1] * (V[3] * V[8] - V[5] * V[6]) + V[2] * (V[3] * V[7] - V[4] * V[6]);
  if (detV < 0.0) {
    V[2] = -V[2];
    V[5] = -V[5];
    V[8] = -V[8];
  }

  // M = F * V
  var M: array<f32, 9>;
  for (var r = 0u; r < 3u; r = r + 1u) {
    let r3 = r * 3u;
    let fr0 = F[r3];
    let fr1 = F[r3 + 1u];
    let fr2 = F[r3 + 2u];
    M[r3] = fr0 * V[0] + fr1 * V[3] + fr2 * V[6];
    M[r3 + 1u] = fr0 * V[1] + fr1 * V[4] + fr2 * V[7];
    M[r3 + 2u] = fr0 * V[2] + fr1 * V[5] + fr2 * V[8];
  }

  let n0 = length(vec3<f32>(M[0], M[3], M[6]));
  let n1 = length(vec3<f32>(M[1], M[4], M[7]));
  let n2 = length(vec3<f32>(M[2], M[5], M[8]));
  var U: array<f32, 9>;
  if (n0 > 1e-8) {
    U[0] = M[0] / n0;
    U[3] = M[3] / n0;
    U[6] = M[6] / n0;
  } else {
    U[0] = 1.0;
    U[3] = 0.0;
    U[6] = 0.0;
  }

  var refX = 0.0;
  var refY = 1.0;
  if (abs(U[0]) < 0.9) {
    refX = 1.0;
    refY = 0.0;
  }
  var needFallback = true;
  if (n1 > 1e-8) {
    let d01 = U[0] * M[1] + U[3] * M[4] + U[6] * M[7];
    let u1v = vec3<f32>(M[1] - d01 * U[0], M[4] - d01 * U[3], M[7] - d01 * U[6]);
    let l1 = length(u1v);
    if (l1 > 1e-8) {
      U[1] = u1v.x / l1;
      U[4] = u1v.y / l1;
      U[7] = u1v.z / l1;
      needFallback = false;
    }
  }
  if (needFallback) {
    // cross(U col 0, ref) with ref = (refX, refY, 0)
    let fb = vec3<f32>(-U[6] * refY, U[6] * refX, U[0] * refY - U[3] * refX);
    var rl = length(fb);
    if (rl == 0.0) {
      rl = 1.0;
    }
    U[1] = fb.x / rl;
    U[4] = fb.y / rl;
    U[7] = fb.z / rl;
  }

  // Third column = col0 x col1 so det(U) = +1
  U[2] = U[3] * U[7] - U[6] * U[4];
  U[5] = U[6] * U[1] - U[0] * U[7];
  U[8] = U[0] * U[4] - U[3] * U[1];

  var sig = vec3<f32>(0.0);
  if (n0 > 1e-8) {
    sig.x = M[0] * U[0] + M[3] * U[3] + M[6] * U[6];
  }
  if (n1 > 1e-8) {
    sig.y = M[1] * U[1] + M[4] * U[4] + M[7] * U[7];
  }
  if (n2 > 1e-8) {
    sig.z = M[2] * U[2] + M[5] * U[5] + M[8] * U[8];
  }
  return Svd3(U, V, sig);
}

// F = U * diag(s) * V^T (row-major)
fn svd_reconstruct(Uin: array<f32, 9>, s: vec3<f32>, Vin: array<f32, 9>) -> array<f32, 9> {
  var U = Uin;
  var V = Vin;
  var F: array<f32, 9>;
  for (var r = 0u; r < 3u; r = r + 1u) {
    let u0 = U[r * 3u] * s.x;
    let u1 = U[r * 3u + 1u] * s.y;
    let u2 = U[r * 3u + 2u] * s.z;
    for (var c = 0u; c < 3u; c = c + 1u) {
      F[r * 3u + c] = u0 * V[c * 3u] + u1 * V[c * 3u + 1u] + u2 * V[c * 3u + 2u];
    }
  }
  return F;
}

// tau = U * diag(d) * U^T (row-major)
fn rotate_diag(Uin: array<f32, 9>, d: vec3<f32>) -> array<f32, 9> {
  var U = Uin;
  var T: array<f32, 9>;
  for (var r = 0u; r < 3u; r = r + 1u) {
    for (var c = 0u; c < 3u; c = c + 1u) {
      T[r * 3u + c] = U[r * 3u] * d.x * U[c * 3u] + U[r * 3u + 1u] * d.y * U[c * 3u + 1u] + U[r * 3u + 2u] * d.z * U[c * 3u + 2u];
    }
  }
  return T;
}

fn cell_index(ix: u32, iy: u32, iz: u32) -> u32 {
  return ix + iy * u.gridDims.x + iz * u.gridDims.x * u.gridDims.y;
}

fn rotate_by(q: vec4<f32>, v: vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

// Outward normal (xyz, solver space) and signed distance (w, negative inside) of p to collider c.
// Outside a box the distance is only a positive lower bound: contact needs the inside alone.
fn collider_distance(c: u32, p: vec3<f32>) -> vec4<f32> {
  let centre = tables.colliders[c * ${MLS_MPM_COLLIDER_VEC4S}u];
  let q = tables.colliders[c * ${MLS_MPM_COLLIDER_VEC4S}u + 1u];
  let dims = tables.colliders[c * ${MLS_MPM_COLLIDER_VEC4S}u + 2u].xyz;
  let l = rotate_by(vec4<f32>(-q.xyz, q.w), p - centre.xyz);
  let shape = u32(centre.w + 0.5);
  if (shape == 1u) {
    let e = abs(l) - dims;
    let s = select(vec3<f32>(-1.0), vec3<f32>(1.0), l >= vec3<f32>(0.0));
    if (e.x >= e.y && e.x >= e.z) {
      return vec4<f32>(rotate_by(q, vec3<f32>(s.x, 0.0, 0.0)), e.x);
    }
    if (e.y >= e.z) {
      return vec4<f32>(rotate_by(q, vec3<f32>(0.0, s.y, 0.0)), e.y);
    }
    return vec4<f32>(rotate_by(q, vec3<f32>(0.0, 0.0, s.z)), e.z);
  }
  var r = l;
  if (shape == 2u) {
    r.y = l.y - clamp(l.y, -dims.y, dims.y);
  }
  let len = length(r);
  var n = vec3<f32>(0.0, 1.0, 0.0);
  if (len > 1e-7) {
    n = r / len;
  }
  return vec4<f32>(rotate_by(q, n), len - dims.x);
}

// Coulomb contact: velocity v at point p after touching collider c with outward normal n.
fn collider_contact(c: u32, p: vec3<f32>, n: vec3<f32>, v: vec3<f32>) -> vec3<f32> {
  let friction = tables.colliders[c * ${MLS_MPM_COLLIDER_VEC4S}u + 2u].w;
  let linear = tables.colliders[c * ${MLS_MPM_COLLIDER_VEC4S}u + 3u].xyz;
  let angular = tables.colliders[c * ${MLS_MPM_COLLIDER_VEC4S}u + 4u].xyz;
  let vc = linear + cross(angular, p - tables.colliders[c * ${MLS_MPM_COLLIDER_VEC4S}u].xyz);
  let vr = v - vc;
  let vn = dot(vr, n);
  if (vn >= 0.0) {
    return v;
  }
  let vt = vr - vn * n;
  let slide = length(vt);
  let grip = -friction * vn;
  if (slide <= grip) {
    return vc;
  }
  return vc + vt * (1.0 - grip / slide);
}

@compute @workgroup_size(64)
fn clear_grid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let total = u.gridDims.x * u.gridDims.y * u.gridDims.z;
  let idx = gid.x;
  if (idx >= total) {
    return;
  }
  atomicStore(&gridAtomic[idx * 4u], 0);
  atomicStore(&gridAtomic[idx * 4u + 1u], 0);
  atomicStore(&gridAtomic[idx * 4u + 2u], 0);
  atomicStore(&gridAtomic[idx * 4u + 3u], 0);
  gridVel[idx] = vec4<f32>(0.0);
}

@compute @workgroup_size(64)
fn p2g_scatter(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u.gridDims.w) {
    return;
  }
  let pmv = posMass[i];
  let vj = velJp[i];
  let pos = pmv.xyz;
  let pm = pmv.w;
  let vel = vj.xyz;
  var jp = vj.w;
  let dx = u.boundsMin.w;
  let invDx = u.boundsMax.w;
  let subDt = u.gravity.w;
  let matRow = deformRows[i * 3u].w;
  let matId = min(u32(matRow + 0.5), ${MLS_MPM_MATERIAL_COUNT - 1}u);
  let mat0 = tables.materials[matId * ${MLS_MPM_MATERIAL_VEC4S}u];
  let mat1 = tables.materials[matId * ${MLS_MPM_MATERIAL_VEC4S}u + 1u];
  let mat2 = tables.materials[matId * ${MLS_MPM_MATERIAL_VEC4S}u + 2u];
  let mu0 = mat0.x;
  let lam0 = mat0.y;

  let cr0 = affineRows[i * 3u].xyz;
  let cr1 = affineRows[i * 3u + 1u].xyz;
  let cr2 = affineRows[i * 3u + 2u].xyz;
  var C = array<f32, 9>(cr0.x, cr0.y, cr0.z, cr1.x, cr1.y, cr1.z, cr2.x, cr2.y, cr2.z);
  var stress: array<f32, 9>;

  if (matId == 3u || matId == 4u) {
    // Ink & mud: weakly compressible Tait pressure + regularized Herschel-Bulkley viscosity
    let divV = C[0] + C[4] + C[8];
    let J = clamp(jp * (1.0 + subDt * divV), 0.55, 1.8);
    jp = J;
    let invJ = 1.0 / J;
    let pressure = mat0.w * (invJ * invJ * invJ - 1.0);
    let d01 = 0.5 * (C[1] + C[3]);
    let d02 = 0.5 * (C[2] + C[6]);
    let d12 = 0.5 * (C[5] + C[7]);
    let trD3 = (C[0] + C[4] + C[8]) / 3.0;
    let dev00 = C[0] - trD3;
    let dev11 = C[4] - trD3;
    let dev22 = C[8] - trD3;
    let frobSq = dev00 * dev00 + dev11 * dev11 + dev22 * dev22 + 2.0 * (d01 * d01 + d02 * d02 + d12 * d12);
    let gammaDot = sqrt(max(1e-6, 2.0 * frobSq));
    let muEff = min(mat1.z / gammaDot + mat1.w * pow(gammaDot, mat2.x - 1.0), mat2.w);
    let twoMu = 2.0 * muEff;
    stress = array<f32, 9>(
      -pressure + twoMu * dev00, twoMu * d01, twoMu * d02,
      twoMu * d01, -pressure + twoMu * dev11, twoMu * d12,
      twoMu * d02, twoMu * d12, -pressure + twoMu * dev22
    );
  } else {
    // Snow, sand, jelly: F_new = (I + subDt * C) * F, then SVD-based plasticity / hyperelasticity
    let fr0 = deformRows[i * 3u].xyz;
    let fr1 = deformRows[i * 3u + 1u].xyz;
    let fr2 = deformRows[i * 3u + 2u].xyz;
    var Fo = array<f32, 9>(fr0.x, fr0.y, fr0.z, fr1.x, fr1.y, fr1.z, fr2.x, fr2.y, fr2.z);
    var F: array<f32, 9>;
    for (var r = 0u; r < 3u; r = r + 1u) {
      for (var c = 0u; c < 3u; c = c + 1u) {
        var acc = 0.0;
        for (var k = 0u; k < 3u; k = k + 1u) {
          var a = subDt * C[r * 3u + k];
          if (r == k) {
            a = a + 1.0;
          }
          acc = acc + a * Fo[k * 3u + c];
        }
        F[r * 3u + c] = acc;
      }
    }
    let svd = svd3(F);
    var s = svd.s;
    var d: vec3<f32>;
    if (matId == 0u) {
      let lo = 1.0 - mat1.x;
      let hi = 1.0 + mat1.y;
      let old = max(s, vec3<f32>(0.1));
      s = clamp(old, vec3<f32>(lo), vec3<f32>(hi));
      let jpRatio = (old.x * old.y * old.z) / (s.x * s.y * s.z);
      jp = clamp(jp * jpRatio, 0.2, 5.0);
      let harden = clamp(exp(mat0.z * (1.0 - jp)), 0.15, 14.0);
      let mu = mu0 * harden;
      let lam = lam0 * harden;
      let J = s.x * s.y * s.z;
      d = 2.0 * mu * (s - vec3<f32>(1.0)) * s + vec3<f32>(lam * (J - 1.0) * J);
    } else if (matId == 1u || matId == 5u) {
      var e = log(clamp(s, vec3<f32>(0.15), vec3<f32>(3.0)));
      let tr = e.x + e.y + e.z;
      let trShifted = tr - mat2.z;
      if (trShifted > 0.0) {
        e = vec3<f32>(0.0);
      } else {
        let h = e - vec3<f32>(tr / 3.0);
        let hNorm = length(h);
        let deltaGamma = hNorm + ((3.0 * lam0 + 2.0 * mu0) / (2.0 * mu0)) * trShifted * mat2.y;
        if (deltaGamma > 0.0 && hNorm > 1e-8) {
          e = e - h * (deltaGamma / hNorm);
        }
      }
      s = exp(e);
      jp = s.x * s.y * s.z;
      let trProj = e.x + e.y + e.z;
      d = 2.0 * mu0 * e + vec3<f32>(lam0 * trProj);
    } else {
      s = clamp(s, vec3<f32>(0.25), vec3<f32>(3.0));
      let J = s.x * s.y * s.z;
      jp = J;
      let logJ = log(max(1e-4, J));
      d = mu0 * (s * s - vec3<f32>(1.0)) + vec3<f32>(lam0 * logJ);
    }
    F = svd_reconstruct(svd.U, s, svd.V);
    stress = rotate_diag(svd.U, d);
    deformRows[i * 3u] = vec4<f32>(F[0], F[1], F[2], matRow);
    deformRows[i * 3u + 1u] = vec4<f32>(F[3], F[4], F[5], 0.0);
    deformRows[i * 3u + 2u] = vec4<f32>(F[6], F[7], F[8], 0.0);
  }
  velJp[i] = vec4<f32>(vel, jp);

  // Uniform stress cap (CFL safety) and affine momentum matrix Q = forceCoeff * stress + m * C
  let forceCoeff = u.step0.x;
  var maxAbsS = 0.0;
  for (var k = 0u; k < 9u; k = k + 1u) {
    maxAbsS = max(maxAbsS, abs(stress[k]));
  }
  let stressLimit = (${MLS_MPM_STRESS_CFL} * pm) / max(abs(forceCoeff) * subDt, 1e-8);
  var sScale = 1.0;
  if (maxAbsS > stressLimit) {
    sScale = stressLimit / maxAbsS;
  }
  var Q: array<f32, 9>;
  for (var k = 0u; k < 9u; k = k + 1u) {
    Q[k] = forceCoeff * stress[k] * sScale + pm * C[k];
  }

  let gp = (pos - u.boundsMin.xyz) * invDx + vec3<f32>(1.5);
  let baseF = floor(gp - vec3<f32>(0.5));
  let fx = gp - baseF;
  let base = vec3<i32>(baseF);
  let wx = bspline_weights(fx.x);
  let wy = bspline_weights(fx.y);
  let wz = bspline_weights(fx.z);
  let mv = pm * vel;
  let fpScale = u.material2.z;
  let nx = i32(u.gridDims.x);
  let ny = i32(u.gridDims.y);
  let nz = i32(u.gridDims.z);

  for (var oz = 0; oz < 3; oz = oz + 1) {
    let iz = base.z + oz;
    if (iz < 0 || iz >= nz) {
      continue;
    }
    let dz = (f32(oz) - fx.z) * dx;
    for (var oy = 0; oy < 3; oy = oy + 1) {
      let iy = base.y + oy;
      if (iy < 0 || iy >= ny) {
        continue;
      }
      let dy = (f32(oy) - fx.y) * dx;
      let wyz = wy[oy] * wz[oz];
      for (var ox = 0; ox < 3; ox = ox + 1) {
        let ix = base.x + ox;
        if (ix < 0 || ix >= nx) {
          continue;
        }
        let dpx = (f32(ox) - fx.x) * dx;
        let w = wx[ox] * wyz;
        let cell = cell_index(u32(ix), u32(iy), u32(iz)) * 4u;
        let momX = w * (mv.x + Q[0] * dpx + Q[1] * dy + Q[2] * dz);
        let momY = w * (mv.y + Q[3] * dpx + Q[4] * dy + Q[5] * dz);
        let momZ = w * (mv.z + Q[6] * dpx + Q[7] * dy + Q[8] * dz);
        atomicAdd(&gridAtomic[cell], i32(round(momX * fpScale)));
        atomicAdd(&gridAtomic[cell + 1u], i32(round(momY * fpScale)));
        atomicAdd(&gridAtomic[cell + 2u], i32(round(momZ * fpScale)));
        atomicAdd(&gridAtomic[cell + 3u], i32(round(w * pm * fpScale)));
      }
    }
  }
}

@compute @workgroup_size(64)
fn grid_update(@builtin(global_invocation_id) gid: vec3<u32>) {
  let nx = u.gridDims.x;
  let ny = u.gridDims.y;
  let total = nx * ny * u.gridDims.z;
  let idx = gid.x;
  if (idx >= total) {
    return;
  }
  let mi = atomicLoad(&gridAtomic[idx * 4u + 3u]);
  if (mi <= 0) {
    gridVel[idx] = vec4<f32>(0.0);
    return;
  }
  let invM = 1.0 / f32(mi);
  let subDt = u.gravity.w;
  var v = vec3<f32>(
    f32(atomicLoad(&gridAtomic[idx * 4u])),
    f32(atomicLoad(&gridAtomic[idx * 4u + 1u])),
    f32(atomicLoad(&gridAtomic[idx * 4u + 2u]))
  ) * invM + u.gravity.xyz * subDt;

  let iz = idx / (nx * ny);
  let rem = idx - iz * nx * ny;
  let iy = rem / nx;
  let ix = rem - iy * nx;
  let dx = u.boundsMin.w;
  let cell = u.boundsMin.xyz + (vec3<f32>(f32(ix), f32(iy), f32(iz)) - vec3<f32>(1.5)) * dx;
  for (var c = 0u; c < u.flags.z; c = c + 1u) {
    let hit = collider_distance(c, cell);
    if (hit.w < 0.0) {
      v = collider_contact(c, cell, hit.xyz, v);
    }
  }
  let margin = u.step0.z;
  let lo = u.boundsMin.xyz + vec3<f32>(margin);
  let hi = u.boundsMax.xyz - vec3<f32>(margin);
  let hitX = (cell.x <= lo.x && v.x < 0.0) || (cell.x >= hi.x && v.x > 0.0);
  let hitY = (cell.y <= lo.y && v.y < 0.0) || (cell.y >= hi.y && v.y > 0.0);
  let hitZ = (cell.z <= lo.z && v.z < 0.0) || (cell.z >= hi.z && v.z > 0.0);

  if (u.flags.y == 0u) {
    if (hitX || hitY || hitZ) {
      v = vec3<f32>(0.0);
    }
  } else {
    if (hitX) {
      v.x = 0.0;
    }
    if (hitY) {
      v.y = 0.0;
      let matId = u.flags.x;
      if (matId == 0u || matId == 1u || matId == 4u || matId == 5u) {
        var tangScale = 0.78;
        if (matId == 4u) {
          tangScale = 0.55;
        } else if (matId == 1u || matId == 5u) {
          tangScale = 0.72;
        }
        v.x = v.x * tangScale;
        v.z = v.z * tangScale;
      }
    }
    if (hitZ) {
      v.z = 0.0;
    }
  }
  gridVel[idx] = vec4<f32>(v, f32(mi) / u.material2.z);
}

@compute @workgroup_size(64)
fn g2p_gather(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u.gridDims.w) {
    return;
  }
  let pmv = posMass[i];
  let pos = pmv.xyz;
  let dx = u.boundsMin.w;
  let invDx = u.boundsMax.w;
  let subDt = u.gravity.w;
  let gp = (pos - u.boundsMin.xyz) * invDx + vec3<f32>(1.5);
  let baseF = floor(gp - vec3<f32>(0.5));
  let fx = gp - baseF;
  let base = vec3<i32>(baseF);
  let wx = bspline_weights(fx.x);
  let wy = bspline_weights(fx.y);
  let wz = bspline_weights(fx.z);
  let nx = i32(u.gridDims.x);
  let ny = i32(u.gridDims.y);
  let nz = i32(u.gridDims.z);

  var nv = vec3<f32>(0.0);
  var b0 = vec3<f32>(0.0);
  var b1 = vec3<f32>(0.0);
  var b2 = vec3<f32>(0.0);
  for (var oz = 0; oz < 3; oz = oz + 1) {
    let iz = base.z + oz;
    if (iz < 0 || iz >= nz) {
      continue;
    }
    let dz = (f32(oz) - fx.z) * dx;
    for (var oy = 0; oy < 3; oy = oy + 1) {
      let iy = base.y + oy;
      if (iy < 0 || iy >= ny) {
        continue;
      }
      let dy = (f32(oy) - fx.y) * dx;
      let wyz = wy[oy] * wz[oz];
      for (var ox = 0; ox < 3; ox = ox + 1) {
        let ix = base.x + ox;
        if (ix < 0 || ix >= nx) {
          continue;
        }
        let dpx = (f32(ox) - fx.x) * dx;
        let w = wx[ox] * wyz;
        let gv = gridVel[cell_index(u32(ix), u32(iy), u32(iz))].xyz;
        nv = nv + w * gv;
        let wd = w * vec3<f32>(dpx, dy, dz);
        b0 = b0 + gv.x * wd;
        b1 = b1 + gv.y * wd;
        b2 = b2 + gv.z * wd;
      }
    }
  }

  var np = pos + nv * subDt;
  for (var c = 0u; c < u.flags.z; c = c + 1u) {
    let hit = collider_distance(c, np);
    if (hit.w < 0.0) {
      np = np - hit.xyz * hit.w;
      nv = collider_contact(c, np, hit.xyz, nv);
    }
  }

  // Hard domain containment: clamp and zero the velocity component pushing into the wall
  let eps = u.step0.w;
  let lo = u.boundsMin.xyz + vec3<f32>(eps);
  let hi = u.boundsMax.xyz - vec3<f32>(eps);
  if (np.x < lo.x) { np.x = lo.x; if (nv.x < 0.0) { nv.x = 0.0; } } else if (np.x > hi.x) { np.x = hi.x; if (nv.x > 0.0) { nv.x = 0.0; } }
  if (np.y < lo.y) { np.y = lo.y; if (nv.y < 0.0) { nv.y = 0.0; } } else if (np.y > hi.y) { np.y = hi.y; if (nv.y > 0.0) { nv.y = 0.0; } }
  if (np.z < lo.z) { np.z = lo.z; if (nv.z < 0.0) { nv.z = 0.0; } } else if (np.z > hi.z) { np.z = hi.z; if (nv.z > 0.0) { nv.z = 0.0; } }

  let cScale = 4.0 * invDx * invDx;
  posMass[i] = vec4<f32>(np, pmv.w);
  velJp[i] = vec4<f32>(nv, velJp[i].w);
  affineRows[i * 3u] = vec4<f32>(b0 * cScale, 0.0);
  affineRows[i * 3u + 1u] = vec4<f32>(b1 * cScale, 0.0);
  affineRows[i * 3u + 2u] = vec4<f32>(b2 * cScale, 0.0);
}
`;

/* ========================================================================= */
/* 2. Zero-Allocation 3x3 Symmetric Jacobi SVD for Snow / Sand / Jelly       */
/* ========================================================================= */

/**
 * Exact 3x3 Singular Value Decomposition `F = U * diag(sigma) * V^T` using cyclic Jacobi
 * eigendecomposition of `F^T F`. Writes into caller-provided flat 9-element row-major scratch
 * arrays (`U`, `V`) and 3-element `sigma` with `det(U) = det(V) = +1` and zero allocations.
 */
function svd3x3(
  F: Float64Array,
  U: Float64Array,
  sigma: Float64Array,
  V: Float64Array,
  S: Float64Array,
  M: Float64Array
): void {
  const f00 = F[0]!, f01 = F[1]!, f02 = F[2]!;
  const f10 = F[3]!, f11 = F[4]!, f12 = F[5]!;
  const f20 = F[6]!, f21 = F[7]!, f22 = F[8]!;

  // Symmetric Gram matrix S = F^T * F
  S[0] = f00 * f00 + f10 * f10 + f20 * f20;
  S[1] = f00 * f01 + f10 * f11 + f20 * f21;
  S[2] = f00 * f02 + f10 * f12 + f20 * f22;
  S[3] = S[1]!;
  S[4] = f01 * f01 + f11 * f11 + f21 * f21;
  S[5] = f01 * f02 + f11 * f12 + f21 * f22;
  S[6] = S[2]!;
  S[7] = S[5]!;
  S[8] = f02 * f02 + f12 * f12 + f22 * f22;

  // V = I
  V[0] = 1; V[1] = 0; V[2] = 0;
  V[3] = 0; V[4] = 1; V[5] = 0;
  V[6] = 0; V[7] = 0; V[8] = 1;

  // 6 cyclic Jacobi sweeps on symmetric 3x3 S
  for (let sweep = 0; sweep < 6; sweep++) {
    for (let pair = 0; pair < 3; pair++) {
      const p = pair === 0 ? 0 : pair === 1 ? 0 : 1;
      const q = pair === 0 ? 1 : pair === 1 ? 2 : 2;
      const spq = S[p * 3 + q]!;
      if (Math.abs(spq) < 1e-12) continue;

      const spp = S[p * 3 + p]!;
      const sqq = S[q * 3 + q]!;
      const tau = (sqq - spp) / (2 * spq);
      const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
      const c = 1 / Math.sqrt(1 + t * t);
      const s = t * c;

      // Update S = G^T S G
      for (let r = 0; r < 3; r++) {
        if (r === p || r === q) continue;
        const srp = S[r * 3 + p]!;
        const srq = S[r * 3 + q]!;
        const np = c * srp - s * srq;
        const nq = s * srp + c * srq;
        S[r * 3 + p] = np; S[p * 3 + r] = np;
        S[r * 3 + q] = nq; S[q * 3 + r] = nq;
      }
      S[p * 3 + p] = c * c * spp - 2 * s * c * spq + s * s * sqq;
      S[q * 3 + q] = s * s * spp + 2 * s * c * spq + c * c * sqq;
      S[p * 3 + q] = 0;
      S[q * 3 + p] = 0;

      // Accumulate eigenvectors V = V * G
      for (let r = 0; r < 3; r++) {
        const vrp = V[r * 3 + p]!;
        const vrq = V[r * 3 + q]!;
        V[r * 3 + p] = c * vrp - s * vrq;
        V[r * 3 + q] = s * vrp + c * vrq;
      }
    }
  }

  // Ensure det(V) = +1
  const detV =
    V[0]! * (V[4]! * V[8]! - V[5]! * V[7]!) -
    V[1]! * (V[3]! * V[8]! - V[5]! * V[6]!) +
    V[2]! * (V[3]! * V[7]! - V[4]! * V[6]!);
  if (detV < 0) {
    V[2] = -V[2]!;
    V[5] = -V[5]!;
    V[8] = -V[8]!;
  }

  // M = F * V (columns are orthogonal with lengths = singular values)
  for (let r = 0; r < 3; r++) {
    const r3 = r * 3;
    const fr0 = F[r3]!, fr1 = F[r3 + 1]!, fr2 = F[r3 + 2]!;
    M[r3] = fr0 * V[0]! + fr1 * V[3]! + fr2 * V[6]!;
    M[r3 + 1] = fr0 * V[1]! + fr1 * V[4]! + fr2 * V[7]!;
    M[r3 + 2] = fr0 * V[2]! + fr1 * V[5]! + fr2 * V[8]!;
  }

  // Normalize columns of M into U; recover rank-deficient axes via cross products
  const n0 = Math.hypot(M[0]!, M[3]!, M[6]!);
  const n1 = Math.hypot(M[1]!, M[4]!, M[7]!);
  const n2 = Math.hypot(M[2]!, M[5]!, M[8]!);

  if (n0 > 1e-8) {
    U[0] = M[0]! / n0; U[3] = M[3]! / n0; U[6] = M[6]! / n0;
  } else {
    U[0] = 1; U[3] = 0; U[6] = 0;
  }

  if (n1 > 1e-8) {
    // Orthogonalize against col 0
    const d01 = U[0]! * M[1]! + U[3]! * M[4]! + U[6]! * M[7]!;
    let u10 = M[1]! - d01 * U[0]!;
    let u11 = M[4]! - d01 * U[3]!;
    let u12 = M[7]! - d01 * U[6]!;
    const l1 = Math.hypot(u10, u11, u12);
    if (l1 > 1e-8) {
      U[1] = u10 / l1; U[4] = u11 / l1; U[7] = u12 / l1;
    } else {
      const refX = Math.abs(U[0]!) < 0.9 ? 1 : 0;
      const refY = Math.abs(U[0]!) < 0.9 ? 0 : 1;
      u10 = U[3]! * 0 - U[6]! * refY;
      u11 = U[6]! * refX - U[0]! * 0;
      u12 = U[0]! * refY - U[3]! * refX;
      const rl = Math.hypot(u10, u11, u12) || 1;
      U[1] = u10 / rl; U[4] = u11 / rl; U[7] = u12 / rl;
    }
  } else {
    const refX = Math.abs(U[0]!) < 0.9 ? 1 : 0;
    const refY = Math.abs(U[0]!) < 0.9 ? 0 : 1;
    const u10 = -U[6]! * refY;
    const u11 = U[6]! * refX;
    const u12 = U[0]! * refY - U[3]! * refX;
    const rl = Math.hypot(u10, u11, u12) || 1;
    U[1] = u10 / rl; U[4] = u11 / rl; U[7] = u12 / rl;
  }

  // Third column via right-handed cross product => det(U) = +1 guaranteed
  U[2] = U[3]! * U[7]! - U[6]! * U[4]!;
  U[5] = U[6]! * U[1]! - U[0]! * U[7]!;
  U[8] = U[0]! * U[4]! - U[3]! * U[1]!;

  // Signed singular values sigma_k = dot(M_col_k, U_col_k)
  sigma[0] = n0 > 1e-8 ? M[0]! * U[0]! + M[3]! * U[3]! + M[6]! * U[6]! : 0;
  sigma[1] = n1 > 1e-8 ? M[1]! * U[1]! + M[4]! * U[4]! + M[7]! * U[7]! : 0;
  sigma[2] = n2 > 1e-8 ? M[2]! * U[2]! + M[5]! * U[5]! + M[8]! * U[8]! : 0;
}

/* ========================================================================= */
/* 3. MlsMpmSolver — Dual WebGPU / CPU Continuum Physics Engine              */
/* ========================================================================= */

function assertFiniteMpmVec3(v: MpmVec3, label: string): [number, number, number] {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite 3-element vector.`);
  }
  return [v[0], v[1], v[2]];
}

function assertMpmMaterial(material: MlsMpmMaterialPreset, label: string): MlsMpmMaterialProperties {
  const props = MLS_MPM_MATERIAL_NAMES.includes(material) ? MLS_MPM_MATERIALS[material] : undefined;
  if (!props) {
    throw new RangeError(`${label}: unsupported material "${String(material)}"; expected one of ${MLS_MPM_MATERIAL_NAMES.join(", ")}.`);
  }
  return props;
}

function assertMpmCollider(collider: MlsMpmCollider): void {
  const where = "MlsMpmSolver.setColliders";
  const { shape, rotation: q, dimensions: d, friction = 0.5 } = collider;
  if (!MLS_MPM_COLLIDER_SHAPES.includes(shape)) {
    throw new RangeError(`${where}: shape must be one of ${MLS_MPM_COLLIDER_SHAPES.join(", ")}, received "${String(shape)}".`);
  }
  assertFiniteMpmVec3(collider.position, `${where}: position`);
  assertFiniteMpmVec3(d, `${where}: dimensions`);
  if (collider.linearVelocity) assertFiniteMpmVec3(collider.linearVelocity, `${where}: linearVelocity`);
  if (collider.angularVelocity) assertFiniteMpmVec3(collider.angularVelocity, `${where}: angularVelocity`);
  if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite) || !(Math.hypot(q[0], q[1], q[2], q[3]) > 1e-8)) {
    throw new RangeError(`${where}: rotation must be a finite, non-zero quaternion.`);
  }
  if (!(d[0] > 0) || (shape !== "sphere" && !(d[1] > 0)) || (shape === "box" && !(d[2] > 0))) {
    throw new RangeError(`${where}: ${shape} dimensions must be positive.`);
  }
  if (!Number.isFinite(friction) || friction < 0) {
    throw new RangeError(`${where}: friction must be finite and non-negative, received ${String(friction)}.`);
  }
}

/**
 * WebGPU 100k-particle / CPU-fallback Moving Least Squares Material Point Method solver.
 *
 * Without a device (or on WebGL2) `step()` runs the deterministic CPU reference for up to
 * `maxParticles` (the CPU cap) particles. After `attachWebGpuDevice()` succeeds, `step()` runs the same
 * model on the GPU (`MLS_MPM_WGSL`) for up to `requestedParticles` particles and reads positions and
 * velocities back asynchronously, so `positions` / `velocities` lag the GPU by at least one frame.
 * Rendering does not have to lag: `enableGpuDisplay` packs same-frame instance buffers on the GPU.
 * Particle SoA arrays and grid arrays are pre-allocated (grown once at attach to GPU capacity), so steady
 * steps allocate nothing on either path.
 */
export class MlsMpmSolver {
  readonly material: MlsMpmMaterialPreset;
  readonly materialProps: MlsMpmMaterialProperties;
  readonly requestedParticles: number;
  readonly maxParticles: number;
  readonly bounds: { readonly min: [number, number, number]; readonly max: [number, number, number] };
  readonly gridDims: readonly [number, number, number];
  readonly dx: number;
  readonly boundaryMode: MlsMpmBoundaryMode;
  readonly wgsl = MLS_MPM_WGSL;

  // SoA particle state buffers (zero allocations in step; grown once to GPU capacity at attach)
  private _positions: Float32Array;
  private _velocities: Float32Array;
  private _masses: Float32Array;
  private _jp: Float32Array;
  private _affineC: Float32Array; // 9 floats/particle (row-major 3x3)
  private _deformF: Float32Array; // 9 floats/particle (row-major 3x3)
  private _materialIds: Uint8Array;

  private readonly gravity: [number, number, number];
  /** Substeps per step, or their ceiling when `autoSubsteps` is on. */
  private substeps: number;
  private readonly autoSubsteps: boolean;
  private cpuParticleCapCurrent: number;
  private readonly invDx: number;
  private readonly restVol: number;
  /** Derived parameters of the primary material, for the uniform header. */
  private readonly mu0: number;
  private readonly lambda0: number;
  private readonly alphaDp: number;
  /** Every preset's parameters, indexed by material id. */
  private readonly constitutive: readonly MlsMpmConstitutive[];

  /** Colliders in the uniform block's layout (`MLS_MPM_COLLIDER_FLOATS` each). */
  private readonly colliderData = new Float64Array(MLS_MPM_MAX_COLLIDERS * MLS_MPM_COLLIDER_FLOATS);
  private colliderCount = 0;
  private colliderMaxSpeed = 0;

  // Grid arrays (Float64 for exact momentum conservation without catastrophic cancellation)
  private readonly gridMass: Float64Array;
  private readonly gridMomX: Float64Array;
  private readonly gridMomY: Float64Array;
  private readonly gridMomZ: Float64Array;
  private readonly gridVelX: Float64Array;
  private readonly gridVelY: Float64Array;
  private readonly gridVelZ: Float64Array;
  private readonly activeGridCells: Int32Array;

  // Reusable scratch arrays for SVD / constitutive math
  private readonly scratchF = new Float64Array(9);
  private readonly scratchU = new Float64Array(9);
  private readonly scratchV = new Float64Array(9);
  private readonly scratchS = new Float64Array(9);
  private readonly scratchM = new Float64Array(9);
  private readonly scratchSigma = new Float64Array(3);
  private readonly scratchStress = new Float64Array(9);
  private readonly scratchWx = new Float64Array(3);
  private readonly scratchWy = new Float64Array(3);
  private readonly scratchWz = new Float64Array(3);
  private readonly scratchNormal = new Float64Array(3);
  private readonly scratchVelocity = new Float64Array(3);

  private activeCount = 0;
  private stepCount = 0;
  private elapsed = 0;
  private maxParticleMass = 0;

  private gpu: MlsMpmGpuResources | null = null;
  private _gpuFallbackReason: string | undefined = undefined;
  private _gpuReadbacksLanded = 0;
  private displayLook: GpuMpmDisplayLook | null = null;
  private display: { readonly res: MlsMpmGpuResources; readonly pack: GpuMpmDisplay } | null = null;
  private _gpuDisplayStep = -1;
  private _gpuDisplayCount = 0;
  /** Bumped by every CPU-side state edit; a readback started under an older generation is discarded. */
  private gpuGeneration = 0;
  /** Particle index range `[gpuDirtyLo, gpuDirtyHi)` whose CPU state must be uploaded before the next dispatch. */
  private gpuDirtyLo = 0;
  private gpuDirtyHi = 0;
  /** Range of newly emitted particles that also need `C` / `F` uploaded (never read back from the GPU). */
  private gpuFullLo = 0;
  private gpuFullHi = 0;
  /** In-flight readback: covers particles `[0, count)` as of the submit that scheduled it. */
  private gpuReadback: { readonly generation: number; readonly count: number; readonly done: Promise<void> } | null = null;
  /** True once the GPU advanced state the CPU-only fields (`affineC`, `deformF`) do not reflect. */
  private gpuAdvancedSinceUpload = false;
  private landedMetrics: MlsMpmStateMetrics | null = null;

  constructor(options: MlsMpmOptions = {}) {
    const material: MlsMpmMaterialPreset = options.material ?? "snow";
    const props = MLS_MPM_MATERIALS[material];
    if (!props) {
      throw new RangeError(
        `MlsMpmSolver: unsupported material "${String(material)}"; expected one of ${MLS_MPM_MATERIAL_NAMES.join(", ")}.`
      );
    }
    this.material = material;
    this.materialProps = props;

    const requested = options.particles ?? MLS_MPM_MAX_GPU_PARTICLES;
    if (!Number.isFinite(requested) || requested < 1 || requested > 1_000_000) {
      throw new RangeError(`MlsMpmSolver: particles must be finite in [1, 1000000], received ${String(requested)}.`);
    }
    this.requestedParticles = Math.floor(requested);

    const cpuCap = options.cpuParticleCap ?? 4096;
    if (!Number.isFinite(cpuCap) || cpuCap < 1 || cpuCap > MLS_MPM_CPU_FALLBACK_PARTICLE_CAP) {
      throw new RangeError(
        `MlsMpmSolver: cpuParticleCap must be in [1, ${MLS_MPM_CPU_FALLBACK_PARTICLE_CAP}], received ${String(cpuCap)}.`
      );
    }
    this.maxParticles = Math.min(this.requestedParticles, Math.floor(cpuCap));

    const b = options.bounds ?? DEFAULT_MPM_BOUNDS;
    const bMin = assertFiniteMpmVec3(b.min, "MlsMpmSolver.bounds.min");
    const bMax = assertFiniteMpmVec3(b.max, "MlsMpmSolver.bounds.max");
    if (bMin[0] >= bMax[0] || bMin[1] >= bMax[1] || bMin[2] >= bMax[2]) {
      throw new RangeError("MlsMpmSolver: bounds.min must be strictly less than bounds.max on every axis.");
    }
    this.bounds = { min: bMin, max: bMax };

    this.gravity = assertFiniteMpmVec3(options.gravity ?? [0, -9.81, 0], "MlsMpmSolver.gravity");

    const gridRes = options.gridResolution ?? 20;
    if (!Number.isInteger(gridRes) || gridRes < 8 || gridRes > 128) {
      throw new RangeError(`MlsMpmSolver: gridResolution must be an integer in [8, 128], received ${String(gridRes)}.`);
    }

    const substeps = options.substeps ?? 4;
    if (substeps !== "auto" && (!Number.isInteger(substeps) || substeps < 1 || substeps > 64)) {
      throw new RangeError("MlsMpmSolver: substeps must be an integer in [1, 64] or \"auto\".");
    }
    this.autoSubsteps = substeps === "auto";
    this.substeps = substeps === "auto" ? MLS_MPM_AUTO_MAX_SUBSTEPS : substeps;

    const boundaryMode: MlsMpmBoundaryMode = options.boundaryMode ?? "separate";
    if (boundaryMode !== "sticky" && boundaryMode !== "slip" && boundaryMode !== "separate") {
      throw new RangeError(`MlsMpmSolver: unsupported boundaryMode "${String(boundaryMode)}".`);
    }
    this.boundaryMode = boundaryMode;

    // Isotropic cubic cells covering bounds with 2-cell safe halo on each side
    const spanX = bMax[0] - bMin[0];
    const spanY = bMax[1] - bMin[1];
    const spanZ = bMax[2] - bMin[2];
    const maxSpan = Math.max(spanX, spanY, spanZ);
    this.dx = maxSpan / (gridRes - 4);
    this.invDx = 1 / this.dx;

    const nx = Math.ceil(spanX * this.invDx) + 4;
    const ny = Math.ceil(spanY * this.invDx) + 4;
    const nz = Math.ceil(spanZ * this.invDx) + 4;
    this.gridDims = [nx, ny, nz];

    const totalCells = nx * ny * nz;
    this.gridMass = new Float64Array(totalCells);
    this.gridMomX = new Float64Array(totalCells);
    this.gridMomY = new Float64Array(totalCells);
    this.gridMomZ = new Float64Array(totalCells);
    this.gridVelX = new Float64Array(totalCells);
    this.gridVelY = new Float64Array(totalCells);
    this.gridVelZ = new Float64Array(totalCells);
    this.activeGridCells = new Int32Array(totalCells);

    // Constitutive Lamé & Drucker-Prager parameters
    this.constitutive = MLS_MPM_MATERIAL_NAMES.map((name) => deriveConstitutive(MLS_MPM_MATERIALS[name]));
    const primary = this.constitutive[props.materialId]!;
    this.mu0 = primary.mu;
    this.lambda0 = primary.lambda;
    this.alphaDp = primary.alphaDp;

    // Reference particle volume calibrated to cubic grid cell spacing
    this.restVol = (this.dx * this.dx * this.dx) * 0.125;

    this.cpuParticleCapCurrent = this.maxParticles;

    // Pre-allocate SoA particle state buffers (CPU cap; grown to requestedParticles at WebGPU attach)
    this._positions = new Float32Array(this.maxParticles * 3);
    this._velocities = new Float32Array(this.maxParticles * 3);
    this._masses = new Float32Array(this.maxParticles);
    this._jp = new Float32Array(this.maxParticles);
    this._affineC = new Float32Array(this.maxParticles * 9);
    this._deformF = new Float32Array(this.maxParticles * 9);
    this._materialIds = new Uint8Array(this.maxParticles);
  }

  /**
   * Particle positions, 3 floats per particle; the first `count * 3` entries are live. Holds
   * `maxParticles` particles until a WebGPU device is attached, then `requestedParticles` (the array is
   * replaced once at attach, so re-read this property rather than caching the array across an attach).
   * On the WebGPU path it holds the latest landed readback (one or more frames behind the GPU). Code that
   * writes into it must call `markCpuStateDirty()`.
   */
  get positions(): Float32Array {
    return this._positions;
  }

  /** Particle velocities, 3 floats per particle; same sizing, latency and edit rules as `positions`. */
  get velocities(): Float32Array {
    return this._velocities;
  }

  /** Particle masses, 1 float per particle (CPU-owned; the GPU never changes them). */
  get masses(): Float32Array {
    return this._masses;
  }

  /**
   * Material id per particle (index into `MLS_MPM_MATERIAL_NAMES`), set when it is emitted. Same sizing as
   * `positions`. Read-only: the solver does not watch it for edits.
   */
  get materialIds(): Uint8Array {
    return this._materialIds;
  }

  /** Plastic volume ratio `Jp` (or volume `J` for ink / mud / jelly) per particle; read back with velocities. */
  get jp(): Float32Array {
    return this._jp;
  }

  /**
   * APIC affine matrix `C`, 9 floats per particle (row-major). Not read back on the WebGPU path: it holds
   * the last uploaded or CPU-computed value and is reset to zero when the solver leaves the GPU path.
   */
  get affineC(): Float32Array {
    return this._affineC;
  }

  /**
   * Deformation gradient `F`, 9 floats per particle (row-major). Not read back on the WebGPU path: it
   * holds the last uploaded or CPU-computed value and is reset to identity when the solver leaves the GPU
   * path (elastic rest shape is forgotten, plastic `Jp` is kept).
   */
  get deformF(): Float32Array {
    return this._deformF;
  }

  /**
   * Live particle count. On the WebGPU path this is the GPU active count (up to `requestedParticles`);
   * on the CPU path it is at most the CPU cap (`maxParticles`, or a lower `setSolverBudget` particle cap).
   */
  get count(): number {
    return this.activeCount;
  }

  /** Particle capacity of the active backend: `requestedParticles` on WebGPU, the CPU cap otherwise. */
  get particleCapacity(): number {
    return this.gpu ? this.gpu.capacity : this.cpuParticleCapCurrent;
  }

  get time(): number {
    return this.elapsed;
  }

  /**
   * `"webgpu"` only while the GPU path is live (device attached, no fallback); `"cpu"` otherwise,
   * including after `detachWebGpuDevice()` or an automatic fallback.
   */
  get backend(): "webgpu" | "cpu" {
    return this.gpu !== null ? "webgpu" : "cpu";
  }

  /** `true` while a GPU -> CPU readback is mapped asynchronously (at most one is in flight). */
  get gpuPendingReadback(): boolean {
    return this.gpuReadback !== null;
  }

  /**
   * Number of GPU readbacks that have landed in `positions` / `velocities` / `jp` since construction.
   * Callers that edit particle state from the CPU (collision projection) should do so only on frames where
   * this counter advanced, then call `markCpuStateDirty()`; editing every frame while a readback is in
   * flight would discard every readback.
   */
  get gpuReadbacksLanded(): number {
    return this._gpuReadbacksLanded;
  }

  /**
   * Why the solver last left (or could not enter) the WebGPU path: missing device APIs, an
   * initialisation / encode / submit exception, a validation error, a failed readback, or device loss.
   * `undefined` while the GPU path is live, and after a successful `attachWebGpuDevice`.
   */
  get gpuFallbackReason(): string | undefined {
    return this._gpuFallbackReason;
  }

  /**
   * Current solver budget (`substeps` per `step()`, or their ceiling with `substeps: "auto"`; CPU-path
   * `particleCap`); see `setSolverBudget`.
   */
  get solverBudget(): { readonly substeps: number; readonly particleCap: number } {
    return { substeps: this.substeps, particleCap: this.cpuParticleCapCurrent };
  }

  /**
   * Change the budget used by subsequent `step()` calls. `substeps` (integer in [1, 64]) applies to both
   * backends; with `substeps: "auto"` it sets the ceiling of the automatic count, which never exceeds 32. `particleCap` (integer in [1, `maxParticles`]) caps the CPU path only, intended for a cheaper
   * CPU fallback on WebGL2: if more particles are live on the CPU path, the highest-index ones are dropped
   * (deterministic, lowest indices kept). On the WebGPU path the cap is stored and applied when the solver
   * falls back to the CPU. Omitted fields keep their current value. Throws `RangeError` on invalid values.
   */
  setSolverBudget(budget: MlsMpmSolverBudget): void {
    const { substeps, particleCap } = budget ?? {};
    if (substeps !== undefined && (!Number.isInteger(substeps) || substeps < 1 || substeps > 64)) {
      throw new RangeError(`MlsMpmSolver.setSolverBudget: substeps must be an integer in [1, 64], received ${String(substeps)}.`);
    }
    if (particleCap !== undefined && (!Number.isInteger(particleCap) || particleCap < 1 || particleCap > this.maxParticles)) {
      throw new RangeError(
        `MlsMpmSolver.setSolverBudget: particleCap must be an integer in [1, ${this.maxParticles}], received ${String(particleCap)}.`
      );
    }
    if (substeps !== undefined) this.substeps = this.autoSubsteps ? Math.min(substeps, MLS_MPM_AUTO_MAX_SUBSTEPS) : substeps;
    if (particleCap !== undefined) {
      this.cpuParticleCapCurrent = particleCap;
      if (!this.gpu && this.activeCount > particleCap) this.activeCount = particleCap;
    }
  }

  /**
   * Set the moving solids the continuum collides with, in the solver's space. They replace the previous list and
   * stay until the next call (also across `clear()` and WebGPU attach / detach); pass `[]` to remove them.
   *
   * Grid nodes inside a collider lose the velocity into its surface and are dragged along it by Coulomb friction, on
   * either backend; particles that still end up inside are moved to the surface. The solver does not advance the
   * poses: call this before each `step()` for a moving collider, with its velocities. A collider thinner than about
   * 1.5 grid cells (`dx`) can leak material between nodes; raise `gridResolution` for thin blades.
   *
   * Throws `RangeError`, leaving the previous list in place, for more than `MLS_MPM_MAX_COLLIDERS` colliders, an
   * unknown shape, non-finite values, a zero rotation, non-positive dimensions or negative friction.
   */
  setColliders(colliders: readonly MlsMpmCollider[]): void {
    if (colliders.length > MLS_MPM_MAX_COLLIDERS) {
      throw new RangeError(`MlsMpmSolver.setColliders takes at most ${MLS_MPM_MAX_COLLIDERS} colliders, received ${colliders.length}.`);
    }
    for (const collider of colliders) assertMpmCollider(collider);
    const data = this.colliderData;
    let maxSpeed = 0;
    colliders.forEach((collider, c) => {
      const { shape, position: p, rotation: q, dimensions: d, linearVelocity: v, angularVelocity: w } = collider;
      const o = c * MLS_MPM_COLLIDER_FLOATS;
      const qn = 1 / Math.hypot(q[0], q[1], q[2], q[3]);
      data[o] = p[0]; data[o + 1] = p[1]; data[o + 2] = p[2]; data[o + 3] = MLS_MPM_COLLIDER_SHAPES.indexOf(shape);
      data[o + 4] = q[0] * qn; data[o + 5] = q[1] * qn; data[o + 6] = q[2] * qn; data[o + 7] = q[3] * qn;
      data[o + 8] = d[0]; data[o + 9] = d[1]; data[o + 10] = d[2]; data[o + 11] = collider.friction ?? 0.5;
      data[o + 12] = v?.[0] ?? 0; data[o + 13] = v?.[1] ?? 0; data[o + 14] = v?.[2] ?? 0;
      data[o + 16] = w?.[0] ?? 0; data[o + 17] = w?.[1] ?? 0; data[o + 18] = w?.[2] ?? 0;
      const reach = shape === "sphere" ? d[0] : shape === "box" ? Math.hypot(d[0], d[1], d[2]) : d[0] + d[1];
      const speed = Math.hypot(data[o + 12]!, data[o + 13]!, data[o + 14]!) + Math.hypot(data[o + 16]!, data[o + 17]!, data[o + 18]!) * reach;
      if (speed > maxSpeed) maxSpeed = speed;
    });
    this.colliderCount = colliders.length;
    this.colliderMaxSpeed = maxSpeed;
  }

  /**
   * Remove every particle and reset `step` / `time`. On the WebGPU path this also discards any readback
   * in flight (nothing needs uploading: the GPU simply sees zero active particles).
   */
  clear(): void {
    this.activeCount = 0;
    this.stepCount = 0;
    this.elapsed = 0;
    this.maxParticleMass = 0;
    this.landedMetrics = null;
    this.gpuGeneration++;
    this.gpuDirtyLo = 0;
    this.gpuDirtyHi = 0;
  }

  /**
   * Tell the solver that code outside it edited `positions`, `velocities`, `masses` or `jp` directly, e.g. a
   * collision projection pass. (`affineC` / `deformF` are not re-uploaded: on the WebGPU path the GPU owns
   * them and the CPU copies are stale.)
   *
   * On the WebGPU path this re-uploads every live particle before the next dispatch and discards any
   * readback already in flight, so a stale GPU result cannot overwrite the edit. Because the CPU state is
   * the last landed readback, the upload rewinds the GPU by the frames that had not been read back yet
   * (normally one). Call it only on frames where you changed state (see `gpuReadbacksLanded`). On the CPU
   * path it only bumps the state generation.
   */
  markCpuStateDirty(): void {
    this.gpuGeneration++;
    this.markParticleRangeDirty(0, this.activeCount);
  }

  /**
   * Resolves once no GPU readback is in flight (immediately on the CPU path). Never rejects. Intended for
   * tests and tools that need the landed GPU state before inspecting `positions`.
   */
  whenGpuIdle(): Promise<void> {
    return this.gpuReadback ? this.gpuReadback.done : Promise.resolve();
  }

  /**
   * Record that CPU particles `[lo, hi)` changed. An in-flight readback is discarded only when the range
   * overlaps the particles it covers: appending particles past its range (emission) keeps it, because
   * landing it cannot overwrite the new particles.
   */
  private markParticleRangeDirty(lo: number, hi: number, includeDeformation = false): void {
    if (this.gpuReadback === null || lo < this.gpuReadback.count) this.gpuGeneration++;
    this.landedMetrics = null;
    if (hi <= lo) return;
    if (this.gpuDirtyHi <= this.gpuDirtyLo) {
      this.gpuDirtyLo = lo;
      this.gpuDirtyHi = hi;
    } else {
      this.gpuDirtyLo = Math.min(this.gpuDirtyLo, lo);
      this.gpuDirtyHi = Math.max(this.gpuDirtyHi, hi);
    }
    if (!includeDeformation) return;
    if (this.gpuFullHi <= this.gpuFullLo) {
      this.gpuFullLo = lo;
      this.gpuFullHi = hi;
    } else {
      this.gpuFullLo = Math.min(this.gpuFullLo, lo);
      this.gpuFullHi = Math.max(this.gpuFullHi, hi);
    }
  }

  /**
   * Append one particle (position clamped 1 mm inside the bounds, `F = I`, `C = 0`, `Jp = 1`) and return its
   * index, or `-1` when the active backend's capacity (`particleCapacity`) is full. `material` defaults to the
   * solver's own, and `mass` to that material's density times the rest volume. On the WebGPU path the
   * particle is uploaded (all fields) before the next dispatch. A readback in flight is kept, because it only
   * covers particles that existed when it was scheduled and cannot overwrite the new one; this keeps
   * readbacks landing while an emitter spawns every frame.
   */
  addParticle(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0, mass?: number, material: MlsMpmMaterialPreset = this.material): number {
    const i = this.writeParticle(x, y, z, vx, vy, vz, mass, material);
    if (i >= 0) this.markParticleRangeDirty(i, i + 1, true);
    return i;
  }

  private writeParticle(x: number, y: number, z: number, vx: number, vy: number, vz: number, mass: number | undefined, material: MlsMpmMaterialPreset): number {
    const props = assertMpmMaterial(material, "MlsMpmSolver.addParticle");
    if (this.activeCount >= this.particleCapacity) return -1;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new RangeError("MlsMpmSolver.addParticle: position coordinates must be finite.");
    }
    const pMassChecked = mass !== undefined ? mass : props.density * this.restVol;
    if (!Number.isFinite(pMassChecked) || pMassChecked <= 0) {
      throw new RangeError("MlsMpmSolver.addParticle: particle mass must be positive and finite.");
    }
    const i = this.activeCount++;
    const o3 = i * 3;
    const o9 = i * 9;
    const eps = 1e-3;
    this._positions[o3] = Math.min(Math.max(x, this.bounds.min[0] + eps), this.bounds.max[0] - eps);
    this._positions[o3 + 1] = Math.min(Math.max(y, this.bounds.min[1] + eps), this.bounds.max[1] - eps);
    this._positions[o3 + 2] = Math.min(Math.max(z, this.bounds.min[2] + eps), this.bounds.max[2] - eps);

    this._velocities[o3] = Number.isFinite(vx) ? vx : 0;
    this._velocities[o3 + 1] = Number.isFinite(vy) ? vy : 0;
    this._velocities[o3 + 2] = Number.isFinite(vz) ? vz : 0;

    this._masses[i] = pMassChecked;
    if (pMassChecked > this.maxParticleMass) this.maxParticleMass = pMassChecked;
    this._jp[i] = 1.0;
    this._materialIds[i] = props.materialId;

    this._affineC.fill(0, o9, o9 + 9);
    // Identity deformation gradient F = I
    this._deformF[o9] = 1; this._deformF[o9 + 1] = 0; this._deformF[o9 + 2] = 0;
    this._deformF[o9 + 3] = 0; this._deformF[o9 + 4] = 1; this._deformF[o9 + 5] = 0;
    this._deformF[o9 + 6] = 0; this._deformF[o9 + 7] = 0; this._deformF[o9 + 8] = 1;
    return i;
  }

  /**
   * Spawn a 3D lattice block of particles centered at `center` with optional initial velocity; returns the
   * number added (stops early when `particleCapacity` is full). `material` (default: the solver's) lets one solver
   * hold several materials. On the WebGPU path the new index range is uploaded before the next dispatch (see
   * `addParticle` for how an in-flight readback is treated).
   */
  emitBlock(
    center: MpmVec3,
    counts: readonly [number, number, number],
    spacing?: number,
    velocity: MpmVec3 = [0, 0, 0],
    material: MlsMpmMaterialPreset = this.material
  ): number {
    assertFiniteMpmVec3(center, "MlsMpmSolver.emitBlock.center");
    assertFiniteMpmVec3(velocity, "MlsMpmSolver.emitBlock.velocity");
    assertMpmMaterial(material, "MlsMpmSolver.emitBlock");
    const step = spacing ?? this.dx * 0.5;
    if (!Number.isFinite(step) || step <= 0) {
      throw new RangeError("MlsMpmSolver.emitBlock: spacing must be positive and finite.");
    }
    const [nx, ny, nz] = counts;
    const start = this.activeCount;
    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let iz = 0; iz < nz; iz++) {
          const px = center[0] + (ix - (nx - 1) * 0.5) * step;
          const py = center[1] + (iy - (ny - 1) * 0.5) * step;
          const pz = center[2] + (iz - (nz - 1) * 0.5) * step;
          if (this.addParticle(px, py, pz, velocity[0], velocity[1], velocity[2], undefined, material) === -1) {
            return this.activeCount - start;
          }
        }
      }
    }
    return this.activeCount - start;
  }

  /**
   * Spawn a deterministic sphere of particles centered at `center` with given `radius`; returns the number
   * added. Same `material`, capacity and WebGPU upload behaviour as `emitBlock`.
   */
  emitSphere(center: MpmVec3, radius: number, spacing?: number, velocity: MpmVec3 = [0, 0, 0], material: MlsMpmMaterialPreset = this.material): number {
    assertFiniteMpmVec3(center, "MlsMpmSolver.emitSphere.center");
    assertFiniteMpmVec3(velocity, "MlsMpmSolver.emitSphere.velocity");
    assertMpmMaterial(material, "MlsMpmSolver.emitSphere");
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new RangeError("MlsMpmSolver.emitSphere: radius must be positive and finite.");
    }
    const step = spacing ?? this.dx * 0.5;
    const halfN = Math.max(1, Math.floor(radius / step));
    const r2 = radius * radius;
    const start = this.activeCount;
    for (let ix = -halfN; ix <= halfN; ix++) {
      for (let iy = -halfN; iy <= halfN; iy++) {
        for (let iz = -halfN; iz <= halfN; iz++) {
          const ox = ix * step, oy = iy * step, oz = iz * step;
          if (ox * ox + oy * oy + oz * oz > r2) continue;
          if (this.addParticle(center[0] + ox, center[1] + oy, center[2] + oz, velocity[0], velocity[1], velocity[2], undefined, material) === -1) {
            return this.activeCount - start;
          }
        }
      }
    }
    return this.activeCount - start;
  }

  /**
   * Apply a radial-falloff velocity impulse to particles within `radius` of `center`. On the WebGPU path
   * this acts on the last landed readback; the touched index range is re-uploaded before the next dispatch
   * and any readback in flight is discarded (the touched particles rewind by the frames not yet read back).
   */
  applyImpulse(center: MpmVec3, radius: number, impulse: MpmVec3): void {
    assertFiniteMpmVec3(center, "MlsMpmSolver.applyImpulse.center");
    assertFiniteMpmVec3(impulse, "MlsMpmSolver.applyImpulse.impulse");
    if (!Number.isFinite(radius) || radius <= 0) return;
    const r2 = radius * radius;
    let lo = -1;
    let hi = -1;
    for (let i = 0; i < this.activeCount; i++) {
      const o = i * 3;
      const dx = this._positions[o]! - center[0];
      const dy = this._positions[o + 1]! - center[1];
      const dz = this._positions[o + 2]! - center[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const w = 1 - Math.sqrt(d2) / radius;
      this._velocities[o] = this._velocities[o]! + impulse[0] * w;
      this._velocities[o + 1] = this._velocities[o + 1]! + impulse[1] * w;
      this._velocities[o + 2] = this._velocities[o + 2]! + impulse[2] * w;
      if (lo < 0) lo = i;
      hi = i + 1;
    }
    if (lo >= 0) this.markParticleRangeDirty(lo, hi);
  }

  computeTotalMass(): number {
    let m = 0;
    for (let i = 0; i < this.activeCount; i++) m += this._masses[i]!;
    return m;
  }

  computeTotalMomentum(): [number, number, number] {
    let px = 0, py = 0, pz = 0;
    for (let i = 0; i < this.activeCount; i++) {
      const m = this._masses[i]!;
      const o = i * 3;
      px += m * this._velocities[o]!;
      py += m * this._velocities[o + 1]!;
      pz += m * this._velocities[o + 2]!;
    }
    return [px, py, pz];
  }

  computeKineticEnergy(): number {
    let ke = 0;
    for (let i = 0; i < this.activeCount; i++) {
      const m = this._masses[i]!;
      const o = i * 3;
      const vx = this._velocities[o]!, vy = this._velocities[o + 1]!, vz = this._velocities[o + 2]!;
      ke += 0.5 * m * (vx * vx + vy * vy + vz * vz);
    }
    return ke;
  }

  /**
   * Attach a WebGPU compute device and move the simulation onto it.
   *
   * Creates an explicit bind group layout matching `MLS_MPM_WGSL` (binding 0 uniform `MpmUniforms`,
   * 1-6 read_write storage), an explicit pipeline layout, the 4 compute pipelines, the particle storage
   * buffers for `requestedParticles` particles, the fixed-point atomic grid, the uniform buffer, a MAP_READ
   * staging buffer (positions + velocities packed as `[posMass x n][velJp x n]`, 32 bytes per live particle;
   * only the live prefix is copied and mapped) and one bind group, then grows the
   * public particle arrays to `requestedParticles` (so `positions` / `velocities` can hold every GPU
   * particle) and uploads every live particle. All of this happens once; steady steps allocate nothing.
   *
   * Returns `false` (and records `gpuFallbackReason`) when the device lacks an API the GPU path needs
   * (`createBindGroupLayout`, `createPipelineLayout`, `createBindGroup`, buffer `mapAsync` /
   * `getMappedRange` / `unmap`, encoder `copyBufferToBuffer`) or when creation throws; the solver then
   * keeps the CPU path. Attaching while a device is attached detaches the previous one first. If the device
   * exposes `lost`, the solver falls back to the CPU path when it resolves.
   */
  attachWebGpuDevice(device: WebGpuComputeDeviceLike): boolean {
    if (this.gpu) this.detachWebGpuDevice();
    const missing = missingMpmDeviceApis(device);
    if (missing.length > 0) {
      this._gpuFallbackReason = `WebGPU device lacks ${missing.join(", ")}`;
      return false;
    }

    const useErrorScope = typeof device.pushErrorScope === "function" && typeof device.popErrorScope === "function";
    const created: WebGpuComputeBufferLike[] = [];
    let scopeOpen = false;
    let res: MlsMpmGpuResources;
    try {
      if (useErrorScope) {
        device.pushErrorScope!("validation");
        scopeOpen = true;
      }
      const capacity = Math.max(this.requestedParticles, this.maxParticles);
      const totalCells = this.gridDims[0] * this.gridDims[1] * this.gridDims[2];
      const shaderModule = device.createShaderModule({ label: "aura3d-mls-mpm-wgsl", code: MLS_MPM_WGSL });
      const storageEntry = (binding: number) => ({ binding, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "storage" as const } });
      const bindGroupLayout = device.createBindGroupLayout!({
        label: "aura3d-mpm-bind-group-layout",
        entries: [
          { binding: 0, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "uniform", minBindingSize: MLS_MPM_UNIFORM_BYTES } },
          storageEntry(1),
          storageEntry(2),
          storageEntry(3),
          storageEntry(4),
          storageEntry(5),
          storageEntry(6),
          { binding: 7, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "uniform", minBindingSize: MLS_MPM_TABLE_BYTES } }
        ]
      });
      const pipelineLayout = device.createPipelineLayout!({
        label: "aura3d-mpm-pipeline-layout",
        bindGroupLayouts: [bindGroupLayout]
      });
      const pipelines = MLS_MPM_ENTRY_POINTS.map((entryPoint) =>
        device.createComputePipeline({
          label: `aura3d-mpm-${entryPoint}`,
          layout: pipelineLayout,
          compute: { module: shaderModule, entryPoint }
        })
      );
      const make = (label: string, size: number, usage: number) => {
        const buf = device.createBuffer({ label, size, usage });
        created.push(buf);
        return buf;
      };
      const storageUsage = GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST;
      const uniformBuf = make("aura3d-mpm-uniforms", MLS_MPM_UNIFORM_BYTES, GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST);
      const tableBuf = make("aura3d-mpm-tables", MLS_MPM_TABLE_BYTES, GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST);
      const posMassBuf = make("aura3d-mpm-pos-mass", capacity * 16, storageUsage | GPU_BUFFER_USAGE_COPY_SRC);
      const velJpBuf = make("aura3d-mpm-vel-jp", capacity * 16, storageUsage | GPU_BUFFER_USAGE_COPY_SRC);
      const affineBuf = make("aura3d-mpm-affine-c", capacity * 48, storageUsage);
      const deformBuf = make("aura3d-mpm-deform-f", capacity * 48, storageUsage);
      const gridAtomicBuf = make("aura3d-mpm-grid-atomic", totalCells * 16, storageUsage);
      const gridVelBuf = make("aura3d-mpm-grid-vel", totalCells * 16, storageUsage);
      const stagingBuf = make(
        "aura3d-mpm-readback",
        capacity * MLS_MPM_READBACK_BYTES_PER_PARTICLE,
        GPU_BUFFER_USAGE_MAP_READ | GPU_BUFFER_USAGE_COPY_DST
      );
      if (
        typeof stagingBuf.mapAsync !== "function" ||
        typeof stagingBuf.getMappedRange !== "function" ||
        typeof stagingBuf.unmap !== "function"
      ) {
        throw new Error("GPUBuffer lacks mapAsync/getMappedRange/unmap");
      }
      const bindGroup = device.createBindGroup!({
        label: "aura3d-mpm-bind-group",
        layout: bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: uniformBuf, offset: 0, size: MLS_MPM_UNIFORM_BYTES } },
          { binding: 1, resource: { buffer: posMassBuf } },
          { binding: 2, resource: { buffer: velJpBuf } },
          { binding: 3, resource: { buffer: affineBuf } },
          { binding: 4, resource: { buffer: deformBuf } },
          { binding: 5, resource: { buffer: gridAtomicBuf } },
          { binding: 6, resource: { buffer: gridVelBuf } },
          { binding: 7, resource: { buffer: tableBuf, offset: 0, size: MLS_MPM_TABLE_BYTES } }
        ]
      });
      const uniformBytes = new ArrayBuffer(MLS_MPM_UNIFORM_BYTES);
      res = {
        device,
        capacity,
        pipelines,
        bindGroup,
        uniformBuf,
        tableBuf,
        posMassBuf,
        velJpBuf,
        affineBuf,
        deformBuf,
        gridAtomicBuf,
        gridVelBuf,
        stagingBuf,
        uniformBytes,
        uniformF32: new Float32Array(uniformBytes),
        uniformU32: new Uint32Array(uniformBytes),
        tableF32: new Float32Array(MLS_MPM_TABLE_BYTES / 4),
        uploadScratch: new Float32Array(capacity * 12),
        validateNextSubmit: true
      };
      if (scopeOpen) {
        scopeOpen = false;
        this.watchGpuErrorScope(res, "pipeline creation");
      }
    } catch (error) {
      if (scopeOpen) discardMpmErrorScope(device);
      for (const buf of created) buf.destroy?.();
      this._gpuFallbackReason = `WebGPU MLS-MPM initialisation failed: ${describeMpmError(error)}`;
      return false;
    }

    this.growParticleArrays(res.capacity);
    this.gpu = res;
    this.gpuReadback = null;
    this.gpuAdvancedSinceUpload = false;
    this.gpuDirtyLo = 0;
    this.gpuDirtyHi = 0;
    this.gpuFullLo = 0;
    this.gpuFullHi = 0;
    this.markParticleRangeDirty(0, this.activeCount, true);
    this._gpuFallbackReason = undefined;
    const lost = device.lost;
    if (lost && typeof lost.then === "function") {
      lost.then(
        (info) => {
          if (this.gpu === res) {
            this.fallBackToCpu(`WebGPU device lost: ${info?.message || info?.reason || "unknown reason"}`);
          }
        },
        () => {}
      );
    }
    return true;
  }

  /**
   * Detach the WebGPU device, destroy every GPU buffer the solver created, and return to the CPU path.
   * The CPU state continues from the most recent readback that landed (up to one frame of unread GPU
   * simulation is dropped), the live count is clamped to the CPU cap (highest-index particles dropped),
   * and, if the GPU advanced since the last upload, `affineC` is reset to zero and `deformF` to identity
   * because they are never read back (`jp` is kept). Does not set `gpuFallbackReason`. Safe to call when
   * no device is attached.
   */
  detachWebGpuDevice(): void {
    this.destroyDisplay();
    const res = this.gpu;
    this.gpu = null;
    this.gpuReadback = null;
    if (res) {
      res.uniformBuf.destroy?.();
      res.tableBuf.destroy?.();
      res.posMassBuf.destroy?.();
      res.velJpBuf.destroy?.();
      res.affineBuf.destroy?.();
      res.deformBuf.destroy?.();
      res.gridAtomicBuf.destroy?.();
      res.gridVelBuf.destroy?.();
      res.stagingBuf.destroy?.();
    }
    if (this.activeCount > this.cpuParticleCapCurrent) this.activeCount = this.cpuParticleCapCurrent;
    if (this.gpuAdvancedSinceUpload) {
      const n = this.activeCount;
      this._affineC.fill(0, 0, n * 9);
      for (let i = 0; i < n; i++) {
        const o9 = i * 9;
        this._deformF.fill(0, o9, o9 + 9);
        this._deformF[o9] = 1;
        this._deformF[o9 + 4] = 1;
        this._deformF[o9 + 8] = 1;
      }
      this.gpuAdvancedSinceUpload = false;
    }
    this.gpuGeneration++;
    this.landedMetrics = null;
    this.gpuDirtyLo = 0;
    this.gpuDirtyHi = 0;
    this.gpuFullLo = 0;
    this.gpuFullHi = 0;
  }

  private growParticleArrays(capacity: number): void {
    if (this._masses.length >= capacity) return;
    const grow = (src: Float32Array, stride: number) => {
      const dst = new Float32Array(capacity * stride);
      dst.set(src);
      return dst;
    };
    this._positions = grow(this._positions, 3);
    this._velocities = grow(this._velocities, 3);
    this._masses = grow(this._masses, 1);
    this._jp = grow(this._jp, 1);
    this._affineC = grow(this._affineC, 9);
    this._deformF = grow(this._deformF, 9);
    const materialIds = new Uint8Array(capacity);
    materialIds.set(this._materialIds);
    this._materialIds = materialIds;
  }

  private fallBackToCpu(reason: string): void {
    this.detachWebGpuDevice();
    this._gpuFallbackReason = reason;
  }

  private watchGpuErrorScope(res: MlsMpmGpuResources, label: string): void {
    const popped = res.device.popErrorScope?.();
    if (!popped || typeof popped.then !== "function") return;
    popped.then(
      (error) => {
        if (error && this.gpu === res) {
          this.fallBackToCpu(`WebGPU validation error during ${label}: ${error.message ?? "unknown error"}`);
        }
      },
      () => {}
    );
  }

  /** Upload dirty particle ranges: `[full)` gets every field, `[dirty)` only pos/mass + vel/Jp. */
  private uploadDirtyParticles(res: MlsMpmGpuResources): void {
    const queue = res.device.queue;
    const scratch = res.uploadScratch;
    const n = this.activeCount;
    const lo = Math.min(this.gpuDirtyLo, n);
    const hi = Math.min(this.gpuDirtyHi, n);
    if (hi > lo) {
      const pos = this._positions, vel = this._velocities, mass = this._masses, jp = this._jp;
      let maxMass = this.maxParticleMass;
      for (let i = lo; i < hi; i++) {
        const o = (i - lo) * 4;
        scratch[o] = pos[i * 3]!; scratch[o + 1] = pos[i * 3 + 1]!; scratch[o + 2] = pos[i * 3 + 2]!;
        const m = mass[i]!;
        scratch[o + 3] = m;
        if (m > maxMass) maxMass = m;
      }
      this.maxParticleMass = maxMass;
      queue.writeBuffer(res.posMassBuf, lo * 16, scratch, 0, (hi - lo) * 4);
      for (let i = lo; i < hi; i++) {
        const o = (i - lo) * 4;
        scratch[o] = vel[i * 3]!; scratch[o + 1] = vel[i * 3 + 1]!; scratch[o + 2] = vel[i * 3 + 2]!; scratch[o + 3] = jp[i]!;
      }
      queue.writeBuffer(res.velJpBuf, lo * 16, scratch, 0, (hi - lo) * 4);
    }
    const flo = Math.min(this.gpuFullLo, n);
    const fhi = Math.min(this.gpuFullHi, n);
    if (fhi > flo) {
      const materialIds = this._materialIds;
      const packRows = (src: Float32Array, firstRowW: Uint8Array | null) => {
        for (let i = flo; i < fhi; i++) {
          const o = (i - flo) * 12;
          const s9 = i * 9;
          scratch[o] = src[s9]!; scratch[o + 1] = src[s9 + 1]!; scratch[o + 2] = src[s9 + 2]!; scratch[o + 3] = firstRowW ? firstRowW[i]! : 0;
          scratch[o + 4] = src[s9 + 3]!; scratch[o + 5] = src[s9 + 4]!; scratch[o + 6] = src[s9 + 5]!; scratch[o + 7] = 0;
          scratch[o + 8] = src[s9 + 6]!; scratch[o + 9] = src[s9 + 7]!; scratch[o + 10] = src[s9 + 8]!; scratch[o + 11] = 0;
        }
      };
      packRows(this._affineC, null);
      queue.writeBuffer(res.affineBuf, flo * 48, scratch, 0, (fhi - flo) * 12);
      packRows(this._deformF, materialIds);
      queue.writeBuffer(res.deformBuf, flo * 48, scratch, 0, (fhi - flo) * 12);
    }
    this.gpuDirtyLo = 0;
    this.gpuDirtyHi = 0;
    this.gpuFullLo = 0;
    this.gpuFullHi = 0;
  }

  /** Write the `MpmUniforms` block for one substep of length `subDt` (identical for all 4 passes). */
  private writeGpuUniforms(res: MlsMpmGpuResources, subDt: number): void {
    const f = res.uniformF32;
    const u = res.uniformU32;
    const props = this.constitutive[this.materialProps.materialId]!;
    const [nx, ny, nz] = this.gridDims;
    const fixedPointScale = 2_147_483_648 / (Math.max(this.maxParticleMass, 1e-12) * MLS_MPM_FIXED_POINT_HEADROOM);
    f[0] = this.bounds.min[0]; f[1] = this.bounds.min[1]; f[2] = this.bounds.min[2]; f[3] = this.dx;
    f[4] = this.bounds.max[0]; f[5] = this.bounds.max[1]; f[6] = this.bounds.max[2]; f[7] = this.invDx;
    f[8] = this.gravity[0]; f[9] = this.gravity[1]; f[10] = this.gravity[2]; f[11] = subDt;
    u[12] = nx; u[13] = ny; u[14] = nz; u[15] = this.activeCount;
    f[16] = this.mu0; f[17] = this.lambda0; f[18] = props.hardening; f[19] = props.bulkModulus;
    f[20] = props.criticalCompression; f[21] = props.criticalStretch; f[22] = props.yieldStress; f[23] = props.consistency;
    f[24] = props.flowIndex; f[25] = this.alphaDp; f[26] = fixedPointScale; f[27] = this.restVol;
    f[28] = -subDt * this.restVol * 4 * this.invDx * this.invDx; // forceCoeff
    const viscosityCap = (0.35 * this.dx * this.dx) / Math.max(subDt, 1e-4); // times density
    f[29] = viscosityCap * props.density;
    f[30] = this.dx * 0.2; // wall margin
    f[31] = 1e-3; // position containment epsilon
    u[32] = props.materialId;
    u[33] = this.boundaryMode === "sticky" ? 0 : this.boundaryMode === "slip" ? 1 : 2;
    u[34] = this.colliderCount;
    u[35] = 0;
    const t = res.tableF32;
    for (const m of this.constitutive) {
      const o = m.materialId * MLS_MPM_MATERIAL_VEC4S * 4;
      t[o] = m.mu; t[o + 1] = m.lambda; t[o + 2] = m.hardening; t[o + 3] = m.bulkModulus;
      t[o + 4] = m.criticalCompression; t[o + 5] = m.criticalStretch; t[o + 6] = m.yieldStress; t[o + 7] = m.consistency;
      t[o + 8] = m.flowIndex; t[o + 9] = m.alphaDp; t[o + 10] = m.cohesionStrain; t[o + 11] = viscosityCap * m.density;
    }
    t.set(this.colliderData, MLS_MPM_TABLE_COLLIDERS_AT);
    res.device.queue.writeBuffer(res.uniformBuf, 0, res.uniformBytes, 0, MLS_MPM_UNIFORM_BYTES);
    res.device.queue.writeBuffer(res.tableBuf, 0, t);
  }

  private encodeGpuStep(res: MlsMpmGpuResources, subDt: number, substeps: number): void {
    const device = res.device;
    const watch = res.validateNextSubmit && typeof device.pushErrorScope === "function" && typeof device.popErrorScope === "function";
    if (watch) {
      res.validateNextSubmit = false;
      device.pushErrorScope!("validation");
    }
    try {
      this.encodeGpuStepInScope(res, subDt, substeps, watch);
    } catch (error) {
      if (watch) discardMpmErrorScope(device);
      throw error;
    }
  }

  private encodeGpuStepInScope(res: MlsMpmGpuResources, subDt: number, substeps: number, watch: boolean): void {
    const device = res.device;
    const n = this.activeCount;
    this.uploadDirtyParticles(res);
    this.writeGpuUniforms(res, subDt);

    const [nx, ny, nz] = this.gridDims;
    const wgGrid = Math.ceil((nx * ny * nz) / 64);
    const wgParticles = Math.ceil(n / 64);
    const [pClear, pP2g, pGrid, pG2p] = res.pipelines;
    const encoder = device.createCommandEncoder({ label: "aura3d-mls-mpm-step" });
    const pass = encoder.beginComputePass({ label: "aura3d-mls-mpm-substeps" });
    for (let sub = 0; sub < substeps; sub++) {
      pass.setPipeline(pClear); pass.setBindGroup(0, res.bindGroup); pass.dispatchWorkgroups(wgGrid);
      pass.setPipeline(pP2g); pass.setBindGroup(0, res.bindGroup); pass.dispatchWorkgroups(wgParticles);
      pass.setPipeline(pGrid); pass.setBindGroup(0, res.bindGroup); pass.dispatchWorkgroups(wgGrid);
      pass.setPipeline(pG2p); pass.setBindGroup(0, res.bindGroup); pass.dispatchWorkgroups(wgParticles);
    }
    pass.end();
    if (this.displayLook) {
      if (!this.display || this.display.res !== res) {
        this.destroyDisplay();
        this.display = { res, pack: new GpuMpmDisplay(device, res.posMassBuf, res.velJpBuf, res.capacity, this.displayLook, res.deformBuf) };
      }
      this.display.pack.encode(encoder, n);
      this._gpuDisplayStep = this.stepCount + 1;
      this._gpuDisplayCount = n;
    }

    const scheduleReadback = this.gpuReadback === null;
    if (scheduleReadback) {
      if (typeof encoder.copyBufferToBuffer !== "function") {
        throw new Error("GPUCommandEncoder lacks copyBufferToBuffer");
      }
      // Packed staging layout for the live prefix only: [posMass x n][velJp x n] = n * 32 bytes.
      encoder.copyBufferToBuffer(res.posMassBuf, 0, res.stagingBuf, 0, n * 16);
      encoder.copyBufferToBuffer(res.velJpBuf, 0, res.stagingBuf, n * 16, n * 16);
    }
    device.queue.submit([encoder.finish()]);
    this.gpuAdvancedSinceUpload = true;
    if (watch) this.watchGpuErrorScope(res, "step dispatch");
    // Past this point nothing may throw: the error scope has been popped.
    if (scheduleReadback) this.startGpuReadback(res, n);
  }

  /**
   * Same-frame GPU display. While the solver runs on WebGPU, every `step()` appends a pack pass to its submit that
   * writes, for each live particle, a `T * S(look.diameter)` instance matrix (an instanced unit sphere draws it) and a
   * linear RGBA colour ramped from `look.base` to `look.fast` by speed / `look.foamSpeed`, into
   * `gpuDisplayBuffers()` (usage `VERTEX | STORAGE`, one slot per particle of the GPU capacity). A renderer on the
   * same device binds them directly and draws the state solved that frame. Returns `false` when no WebGPU device is
   * attached; the request is kept and applied when one is. The buffers are destroyed on detach.
   */
  enableGpuDisplay(look: GpuMpmDisplayLook): boolean {
    if (!(look.diameter > 0) || !Number.isFinite(look.diameter) || !(look.foamSpeed > 0)) throw new RangeError("MlsMpmSolver.enableGpuDisplay: diameter and foamSpeed must be positive.");
    this.displayLook = { ...look, base: [...look.base] as [number, number, number], fast: [...look.fast] as [number, number, number] };
    this.destroyDisplay();
    return this.gpu !== null;
  }

  /** Stop writing display buffers and destroy them. */
  disableGpuDisplay(): void {
    this.displayLook = null;
    this.destroyDisplay();
  }

  /**
   * Instance matrices / colours written by the latest GPU step and the particle count they hold, or `undefined` on
   * the CPU path, before the first packed GPU step, or without `enableGpuDisplay`.
   */
  gpuDisplayBuffers(): { readonly matrices: GpuDisplayBuffer; readonly colors: GpuDisplayBuffer; readonly count: number } | undefined {
    const display = this.gpu && this.display?.res === this.gpu ? this.display : null;
    return display && this._gpuDisplayStep >= 0 ? { matrices: display.pack.matrices, colors: display.pack.colors, count: this._gpuDisplayCount } : undefined;
  }

  /** `step` count whose result the display buffers hold (`-1` before the first packed GPU step). */
  get gpuDisplayStep(): number {
    return this.gpu && this.display ? this._gpuDisplayStep : -1;
  }

  private destroyDisplay(): void {
    this.display?.pack.destroy();
    this.display = null;
    this._gpuDisplayStep = -1;
    this._gpuDisplayCount = 0;
  }

  private startGpuReadback(res: MlsMpmGpuResources, n: number): void {
    const generation = this.gpuGeneration;
    let mapped: Promise<void>;
    try {
      mapped = res.stagingBuf.mapAsync!(GPU_MAP_MODE_READ, 0, n * MLS_MPM_READBACK_BYTES_PER_PARTICLE);
    } catch (error) {
      mapped = Promise.reject(error);
    }
    const done = mapped.then(
      () => {
        const live = this.gpu === res;
        try {
          if (live && generation === this.gpuGeneration && n <= this.activeCount) {
            const mappedRange = res.stagingBuf.getMappedRange!(0, n * MLS_MPM_READBACK_BYTES_PER_PARTICLE);
            this.unpackGpuReadback(new Float32Array(mappedRange, 0, n * 8), n);
          }
        } finally {
          if (live) res.stagingBuf.unmap!();
        }
      },
      (error: unknown) => {
        if (this.gpu === res) this.fallBackToCpu(`WebGPU MLS-MPM readback failed: ${describeMpmError(error)}`);
      }
    ).then(
      () => {
        if (this.gpuReadback?.done === done) this.gpuReadback = null;
      },
      (error: unknown) => {
        if (this.gpuReadback?.done === done) this.gpuReadback = null;
        if (this.gpu === res) this.fallBackToCpu(`WebGPU MLS-MPM readback failed: ${describeMpmError(error)}`);
      }
    );
    this.gpuReadback = { generation, count: n, done };
  }

  private unpackGpuReadback(data: Float32Array, n: number): void {
    const pos = this._positions, vel = this._velocities, jp = this._jp;
    const velBase = n * 4;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const v = velBase + i * 4;
      const o = i * 3;
      pos[o] = data[p]!; pos[o + 1] = data[p + 1]!; pos[o + 2] = data[p + 2]!;
      vel[o] = data[v]!; vel[o + 1] = data[v + 1]!; vel[o + 2] = data[v + 2]!;
      jp[i] = data[v + 3]!;
    }
    this._gpuReadbacksLanded += 1;
    // Particles appended after this readback was scheduled keep their CPU (spawn) state.
    this.landedMetrics = this.computeMetricsFromCpuArrays(this.activeCount);
  }

  private computeMetricsFromCpuArrays(n: number): MlsMpmStateMetrics {
    const pos = this._positions, vel = this._velocities, massArr = this._masses, jp = this._jp;
    let totalMass = 0;
    let momX = 0, momY = 0, momZ = 0;
    let cmX = 0, cmY = 0, cmZ = 0;
    let ke = 0;
    let maxSpeed = 0;
    let jpSum = 0;
    for (let i = 0; i < n; i++) {
      const m = massArr[i]!;
      const o = i * 3;
      const vx = vel[o]!, vy = vel[o + 1]!, vz = vel[o + 2]!;
      totalMass += m;
      momX += m * vx; momY += m * vy; momZ += m * vz;
      cmX += m * pos[o]!; cmY += m * pos[o + 1]!; cmZ += m * pos[o + 2]!;
      const sp2 = vx * vx + vy * vy + vz * vz;
      ke += 0.5 * m * sp2;
      const sp = Math.sqrt(sp2);
      if (sp > maxSpeed) maxSpeed = sp;
      jpSum += jp[i]!;
    }
    const invTotalM = totalMass > 0 ? 1 / totalMass : 0;
    return {
      material: this.material,
      activeParticles: n,
      totalMass,
      totalMomentum: [momX, momY, momZ],
      kineticEnergy: ke,
      maxSpeed,
      meanJp: n > 0 ? jpSum / n : 1,
      centerOfMass: [cmX * invTotalM, cmY * invTotalM, cmZ * invTotalM]
    };
  }

  /**
   * Evaluate the Cauchy/Kirchhoff stress tensor `tau` (`scratchStress`, 3x3 row-major) of particle `i`'s material
   * and update its deformation gradient `F` / plastic hardening `Jp`.
   */
  private evaluateConstitutiveStress(i: number, subDt: number): void {
    const o9 = i * 9;
    const C = this._affineC;
    const FArr = this._deformF;
    const stress = this.scratchStress;
    const props = this.constitutive[this._materialIds[i]!]!;
    const { materialId, mu: mu0, lambda: lambda0 } = props;

    const c00 = C[o9]!, c01 = C[o9 + 1]!, c02 = C[o9 + 2]!;
    const c10 = C[o9 + 3]!, c11 = C[o9 + 4]!, c12 = C[o9 + 5]!;
    const c20 = C[o9 + 6]!, c21 = C[o9 + 7]!, c22 = C[o9 + 8]!;

    if (materialId === 3 || materialId === 4) {
      // Ink & mud: weakly compressible Tait equation of state + Herschel-Bulkley viscoplastic stress
      const divV = c00 + c11 + c22;
      let J = this._jp[i]! * (1 + subDt * divV);
      if (J < 0.55) J = 0.55;
      else if (J > 1.8) J = 1.8;
      this._jp[i] = J;

      const pressure = props.bulkModulus * (Math.pow(1 / J, 3) - 1);

      // Symmetric rate-of-deformation tensor D = 0.5 * (C + C^T)
      const d00 = c00, d11 = c11, d22 = c22;
      const d01 = 0.5 * (c01 + c10);
      const d02 = 0.5 * (c02 + c20);
      const d12 = 0.5 * (c12 + c21);
      const trD3 = (d00 + d11 + d22) / 3;
      const dev00 = d00 - trD3, dev11 = d11 - trD3, dev22 = d22 - trD3;

      const frobSq =
        dev00 * dev00 + dev11 * dev11 + dev22 * dev22 +
        2 * (d01 * d01 + d02 * d02 + d12 * d12);
      const gammaDot = Math.sqrt(Math.max(1e-6, 2 * frobSq));

      // Regularized Herschel-Bulkley effective viscosity: tau_y / gammaDot + K * gammaDot^(n - 1)
      let muEff = props.yieldStress / gammaDot + props.consistency * Math.pow(gammaDot, props.flowIndex - 1);
      const maxMu = (0.35 * props.density * this.dx * this.dx) / Math.max(subDt, 1e-4);
      if (muEff > maxMu) muEff = maxMu;

      const twoMu = 2 * muEff;
      stress[0] = -pressure + twoMu * dev00;
      stress[1] = twoMu * d01;
      stress[2] = twoMu * d02;
      stress[3] = twoMu * d01;
      stress[4] = -pressure + twoMu * dev11;
      stress[5] = twoMu * d12;
      stress[6] = twoMu * d02;
      stress[7] = twoMu * d12;
      stress[8] = -pressure + twoMu * dev22;
      return;
    }

    // Solid / granular materials (snow, sand, jelly): F_new = (I + subDt * C) * F
    const a00 = 1 + subDt * c00, a01 = subDt * c01, a02 = subDt * c02;
    const a10 = subDt * c10, a11 = 1 + subDt * c11, a12 = subDt * c12;
    const a20 = subDt * c20, a21 = subDt * c21, a22 = 1 + subDt * c22;

    const f00 = FArr[o9]!, f01 = FArr[o9 + 1]!, f02 = FArr[o9 + 2]!;
    const f10 = FArr[o9 + 3]!, f11 = FArr[o9 + 4]!, f12 = FArr[o9 + 5]!;
    const f20 = FArr[o9 + 6]!, f21 = FArr[o9 + 7]!, f22 = FArr[o9 + 8]!;

    const F = this.scratchF;
    F[0] = a00 * f00 + a01 * f10 + a02 * f20;
    F[1] = a00 * f01 + a01 * f11 + a02 * f21;
    F[2] = a00 * f02 + a01 * f12 + a02 * f22;
    F[3] = a10 * f00 + a11 * f10 + a12 * f20;
    F[4] = a10 * f01 + a11 * f11 + a12 * f21;
    F[5] = a10 * f02 + a11 * f12 + a12 * f22;
    F[6] = a20 * f00 + a21 * f10 + a22 * f20;
    F[7] = a20 * f01 + a21 * f11 + a22 * f21;
    F[8] = a20 * f02 + a21 * f12 + a22 * f22;

    // 3x3 SVD: F = U * diag(sigma) * V^T
    const U = this.scratchU;
    const V = this.scratchV;
    const sig = this.scratchSigma;
    svd3x3(F, U, sig, V, this.scratchS, this.scratchM);

    let s0 = sig[0]!, s1 = sig[1]!, s2 = sig[2]!;

    if (materialId === 0) {
      // Snow: Stomakhin Cam-Clay / singular-value plasticity clamping & exponential hardening
      const lo = 1 - props.criticalCompression;
      const hi = 1 + props.criticalStretch;
      const old0 = Math.max(0.1, s0), old1 = Math.max(0.1, s1), old2 = Math.max(0.1, s2);
      s0 = Math.min(Math.max(old0, lo), hi);
      s1 = Math.min(Math.max(old1, lo), hi);
      s2 = Math.min(Math.max(old2, lo), hi);

      const jpRatio = (old0 * old1 * old2) / (s0 * s1 * s2);
      const nextJp = Math.min(Math.max(this._jp[i]! * jpRatio, 0.2), 5.0);
      this._jp[i] = nextJp;

      // Reconstruct elastic F = U * diag(s) * V^T
      for (let r = 0; r < 3; r++) {
        const r3 = r * 3;
        const u0 = U[r3]! * s0, u1 = U[r3 + 1]! * s1, u2 = U[r3 + 2]! * s2;
        F[r3] = u0 * V[0]! + u1 * V[1]! + u2 * V[2]!;
        F[r3 + 1] = u0 * V[3]! + u1 * V[4]! + u2 * V[5]!;
        F[r3 + 2] = u0 * V[6]! + u1 * V[7]! + u2 * V[8]!;
      }

      const harden = Math.min(Math.max(Math.exp(props.hardening * (1 - nextJp)), 0.15), 14.0);
      const mu = mu0 * harden;
      const lam = lambda0 * harden;
      const J = s0 * s1 * s2;

      // Fixed-Corotated Kirchhoff stress tau = U * diag(2*mu*(s_k - 1)*s_k + lam*(J - 1)*J) * U^T
      const d0 = 2 * mu * (s0 - 1) * s0 + lam * (J - 1) * J;
      const d1 = 2 * mu * (s1 - 1) * s1 + lam * (J - 1) * J;
      const d2 = 2 * mu * (s2 - 1) * s2 + lam * (J - 1) * J;
      for (let r = 0; r < 3; r++) {
        const r3 = r * 3;
        for (let c = 0; c < 3; c++) {
          const c3 = c * 3;
          stress[r3 + c] =
            U[r3]! * d0 * U[c3]! +
            U[r3 + 1]! * d1 * U[c3 + 1]! +
            U[r3 + 2]! * d2 * U[c3 + 2]!;
        }
      }
    } else if (materialId === 1 || materialId === 5) {
      // Sand & wet sand: Klár et al. Drucker-Prager return mapping in principal Hencky log-strain space
      let e0 = Math.log(Math.max(0.15, Math.min(3.0, s0)));
      let e1 = Math.log(Math.max(0.15, Math.min(3.0, s1)));
      let e2 = Math.log(Math.max(0.15, Math.min(3.0, s2)));
      const tr = e0 + e1 + e2;
      // Cohesion moves the cone's apex to a positive (tensile) volumetric strain; 0 when dry
      const trShifted = tr - props.cohesionStrain;

      if (trShifted > 0) {
        // Tension past the apex -> break into stress-free grains
        e0 = 0; e1 = 0; e2 = 0;
      } else {
        const tr3 = tr / 3;
        const h0 = e0 - tr3, h1 = e1 - tr3, h2 = e2 - tr3;
        const hNorm = Math.hypot(h0, h1, h2);
        const deltaGamma = hNorm + ((3 * lambda0 + 2 * mu0) / (2 * mu0)) * trShifted * props.alphaDp;
        if (deltaGamma > 0 && hNorm > 1e-8) {
          const scale = deltaGamma / hNorm;
          e0 -= h0 * scale;
          e1 -= h1 * scale;
          e2 -= h2 * scale;
        }
      }

      s0 = Math.exp(e0);
      s1 = Math.exp(e1);
      s2 = Math.exp(e2);
      this._jp[i] = s0 * s1 * s2;

      for (let r = 0; r < 3; r++) {
        const r3 = r * 3;
        const u0 = U[r3]! * s0, u1 = U[r3 + 1]! * s1, u2 = U[r3 + 2]! * s2;
        F[r3] = u0 * V[0]! + u1 * V[1]! + u2 * V[2]!;
        F[r3 + 1] = u0 * V[3]! + u1 * V[4]! + u2 * V[5]!;
        F[r3 + 2] = u0 * V[6]! + u1 * V[7]! + u2 * V[8]!;
      }

      // Kirchhoff stress tau = U * diag(2*mu*e_k + lam*tr(e)) * U^T
      const trProj = e0 + e1 + e2;
      const d0 = 2 * mu0 * e0 + lambda0 * trProj;
      const d1 = 2 * mu0 * e1 + lambda0 * trProj;
      const d2 = 2 * mu0 * e2 + lambda0 * trProj;
      for (let r = 0; r < 3; r++) {
        const r3 = r * 3;
        for (let c = 0; c < 3; c++) {
          const c3 = c * 3;
          stress[r3 + c] =
            U[r3]! * d0 * U[c3]! +
            U[r3 + 1]! * d1 * U[c3 + 1]! +
            U[r3 + 2]! * d2 * U[c3 + 2]!;
        }
      }
    } else {
      // Jelly: Pure Neo-Hookean hyperelasticity (regularize extreme inversion safely)
      s0 = Math.max(0.25, Math.min(3.0, s0));
      s1 = Math.max(0.25, Math.min(3.0, s1));
      s2 = Math.max(0.25, Math.min(3.0, s2));
      const J = s0 * s1 * s2;
      this._jp[i] = J;

      for (let r = 0; r < 3; r++) {
        const r3 = r * 3;
        const u0 = U[r3]! * s0, u1 = U[r3 + 1]! * s1, u2 = U[r3 + 2]! * s2;
        F[r3] = u0 * V[0]! + u1 * V[1]! + u2 * V[2]!;
        F[r3 + 1] = u0 * V[3]! + u1 * V[4]! + u2 * V[5]!;
        F[r3 + 2] = u0 * V[6]! + u1 * V[7]! + u2 * V[8]!;
      }

      // Neo-Hookean Kirchhoff stress tau = U * diag(mu * (s_k^2 - 1) + lambda * ln(J)) * U^T
      const logJ = Math.log(Math.max(1e-4, J));
      const d0 = mu0 * (s0 * s0 - 1) + lambda0 * logJ;
      const d1 = mu0 * (s1 * s1 - 1) + lambda0 * logJ;
      const d2 = mu0 * (s2 * s2 - 1) + lambda0 * logJ;
      for (let r = 0; r < 3; r++) {
        const r3 = r * 3;
        for (let c = 0; c < 3; c++) {
          const c3 = c * 3;
          stress[r3 + c] =
            U[r3]! * d0 * U[c3]! +
            U[r3 + 1]! * d1 * U[c3 + 1]! +
            U[r3 + 2]! * d2 * U[c3 + 2]!;
        }
      }
    }

    // Store updated F back to SoA buffer
    for (let k = 0; k < 9; k++) FArr[o9 + k] = F[k]!;
  }

  /**
   * Signed distance (negative inside) of a point to collider `c`; writes the outward normal in solver space into
   * `scratchNormal`. Outside a box the distance is only a positive lower bound: contact needs the inside alone.
   */
  private colliderDistance(c: number, x: number, y: number, z: number): number {
    const d = this.colliderData;
    const n = this.scratchNormal;
    const o = c * MLS_MPM_COLLIDER_FLOATS;
    const shape = d[o + 3]!;
    const qx = d[o + 4]!, qy = d[o + 5]!, qz = d[o + 6]!, qw = d[o + 7]!;
    const dimX = d[o + 8]!, dimY = d[o + 9]!, dimZ = d[o + 10]!;
    // Into the collider's frame: rotate by the conjugate quaternion
    const rx = x - d[o]!, ry = y - d[o + 1]!, rz = z - d[o + 2]!;
    let tx = 2 * (qz * ry - qy * rz), ty = 2 * (qx * rz - qz * rx), tz = 2 * (qy * rx - qx * ry);
    const lx = rx + qw * tx + (qz * ty - qy * tz);
    let ly = ry + qw * ty + (qx * tz - qz * tx);
    const lz = rz + qw * tz + (qy * tx - qx * ty);

    let nx = 0, ny = 0, nz = 0, distance: number;
    if (shape === 1) {
      const ex = Math.abs(lx) - dimX, ey = Math.abs(ly) - dimY, ez = Math.abs(lz) - dimZ;
      if (ex >= ey && ex >= ez) { nx = lx >= 0 ? 1 : -1; distance = ex; }
      else if (ey >= ez) { ny = ly >= 0 ? 1 : -1; distance = ey; }
      else { nz = lz >= 0 ? 1 : -1; distance = ez; }
    } else {
      if (shape === 2) ly -= Math.min(Math.max(ly, -dimY), dimY);
      const len = Math.sqrt(lx * lx + ly * ly + lz * lz);
      if (len > 1e-7) { nx = lx / len; ny = ly / len; nz = lz / len; } else ny = 1;
      distance = len - dimX;
    }
    tx = 2 * (qy * nz - qz * ny); ty = 2 * (qz * nx - qx * nz); tz = 2 * (qx * ny - qy * nx);
    n[0] = nx + qw * tx + (qy * tz - qz * ty);
    n[1] = ny + qw * ty + (qz * tx - qx * tz);
    n[2] = nz + qw * tz + (qx * ty - qy * tx);
    return distance;
  }

  /**
   * Coulomb contact (Stomakhin et al. 2013) of `scratchVelocity` at a point touching collider `c` with the outward
   * normal in `scratchNormal`: sticks to the surface velocity within the friction cone, slides against it outside.
   */
  private colliderContact(c: number, x: number, y: number, z: number): void {
    const d = this.colliderData;
    const v = this.scratchVelocity;
    const n = this.scratchNormal;
    const o = c * MLS_MPM_COLLIDER_FLOATS;
    const friction = d[o + 11]!;
    const wx = d[o + 16]!, wy = d[o + 17]!, wz = d[o + 18]!;
    const rx = x - d[o]!, ry = y - d[o + 1]!, rz = z - d[o + 2]!;
    const vcx = d[o + 12]! + (wy * rz - wz * ry);
    const vcy = d[o + 13]! + (wz * rx - wx * rz);
    const vcz = d[o + 14]! + (wx * ry - wy * rx);
    const vrx = v[0]! - vcx, vry = v[1]! - vcy, vrz = v[2]! - vcz;
    const vn = vrx * n[0]! + vry * n[1]! + vrz * n[2]!;
    if (vn >= 0) return;
    const vtx = vrx - vn * n[0]!, vty = vry - vn * n[1]!, vtz = vrz - vn * n[2]!;
    const slide = Math.sqrt(vtx * vtx + vty * vty + vtz * vtz);
    const grip = -friction * vn;
    const keep = slide <= grip ? 0 : 1 - grip / slide;
    v[0] = vcx + vtx * keep;
    v[1] = vcy + vty * keep;
    v[2] = vcz + vtz * keep;
  }

  /**
   * Substeps for a step of `dt` seconds, and the seconds they may cover. The count is the fixed one, or with
   * `substeps: "auto"` enough that neither the stiffest live material's wave nor the fastest particle or collider crosses
   * more than `MLS_MPM_AUTO_CFL` cells per substep. On WebGPU `vmax` is as old as the last landed readback, hence the
   * margin. When the budget caps the automatic count below what the live materials need, the step covers less time.
   */
  private planStep(dt: number, vmax: number): { readonly substeps: number; readonly seconds: number } {
    if (!this.autoSubsteps) return { substeps: this.substeps, seconds: dt };
    const ids = this._materialIds;
    let live = 0;
    for (let i = 0; i < this.activeCount; i++) live |= 1 << ids[i]!;
    let wave = 0, share = 0;
    for (const m of this.constitutive) {
      if (!(live & (1 << m.materialId))) continue;
      wave = Math.max(wave, m.waveSpeed);
      share = Math.max(share, MLS_MPM_STABLE_SHARE[m.materialId]!);
    }
    const [gx, gy, gz] = this.gravity;
    const speed = wave + Math.max(vmax, this.colliderMaxSpeed) + Math.hypot(gx, gy, gz) * dt;
    const wanted = (dt * speed) / (MLS_MPM_AUTO_CFL * this.dx);
    const count = Math.ceil(wanted);
    const substeps = Math.min(Math.max(this.gpu ? Math.ceil(count * MLS_MPM_AUTO_GPU_MARGIN) : count, 1), this.substeps);
    const least = wanted * share;
    return { substeps, seconds: least > substeps ? (dt * substeps) / least : dt };
  }

  private maxParticleSpeed(): number {
    const vel = this._velocities;
    let max2 = 0;
    for (let o = 0; o < this.activeCount * 3; o += 3) {
      const s2 = vel[o]! * vel[o]! + vel[o + 1]! * vel[o + 1]! + vel[o + 2]! * vel[o + 2]!;
      if (s2 > max2) max2 = s2;
    }
    return Math.sqrt(max2);
  }

  /**
   * Advance the MLS-MPM continuum solver by `dt` seconds (clamped to 0.04 s, split into `substeps`
   * substeps, or as many as the CFL rule asks for with `substeps: "auto"`). Throws `RangeError` for a negative or non-finite `dt`; `dt === 0` or no particles is a no-op.
   *
   * CPU path (no device, WebGL2, or after a GPU fallback): runs the deterministic CPU reference for up to the
   * CPU cap; `positions` / `velocities` and the returned metrics are current when this returns.
   *
   * WebGPU path: does NOT run the CPU solver and does not touch the CPU particle arrays. It uploads any dirty
   * particle ranges, writes the uniforms, and encodes `clear_grid`, `p2g_scatter`, `grid_update`, `g2p_gather`
   * once per substep (every dispatch with its pipeline and bind group) into one submit for every live GPU
   * particle. When no readback is in flight it also copies positions + velocities into the MAP_READ staging
   * buffer and maps it (at most one readback in flight). `positions`, `velocities` and `jp` update when that
   * readback lands, so they lag the GPU by at least one frame (typically exactly one). The returned metrics
   * describe the latest landed readback (or the uploaded state before the first one lands); `step` and `time`
   * advance immediately. If encoding or submitting throws, the solver detaches, records `gpuFallbackReason`,
   * clamps the live count to the CPU cap and runs this step on the CPU.
   */
  step(dt: number): MlsMpmStepMetrics {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`MlsMpmSolver.step: dt must be non-negative and finite, received ${String(dt)}.`);
    }
    const n = this.activeCount;
    if (n === 0 || dt === 0) {
      return {
        step: this.stepCount,
        time: this.elapsed,
        material: this.material,
        backend: this.backend,
        activeParticles: n,
        requestedParticles: this.requestedParticles,
        totalMass: this.computeTotalMass(),
        totalMomentum: this.computeTotalMomentum(),
        kineticEnergy: this.computeKineticEnergy(),
        maxSpeed: 0,
        meanJp: 1,
        centerOfMass: [0, 0, 0],
        substeps: 0,
        advancedSeconds: 0
      };
    }

    const clampedDt = Math.min(dt, 0.04);
    const res = this.gpu;
    if (res) {
      if (this.autoSubsteps && !this.landedMetrics) this.landedMetrics = this.computeMetricsFromCpuArrays(n);
      const { substeps, seconds } = this.planStep(clampedDt, this.landedMetrics?.maxSpeed ?? 0);
      const subDt = seconds / substeps;
      let ok = false;
      try {
        this.encodeGpuStep(res, subDt, substeps);
        ok = true;
      } catch (error) {
        this.fallBackToCpu(`WebGPU MLS-MPM step failed: ${describeMpmError(error)}`);
      }
      if (ok) {
        for (let sub = 0; sub < substeps; sub++) this.elapsed += subDt;
        this.stepCount++;
        if (!this.landedMetrics) this.landedMetrics = this.computeMetricsFromCpuArrays(n);
        return {
          ...this.landedMetrics,
          step: this.stepCount,
          time: this.elapsed,
          backend: "webgpu",
          requestedParticles: this.requestedParticles,
          substeps,
          advancedSeconds: seconds
        };
      }
    }
    return this.stepCpu(clampedDt);
  }

  private stepCpu(clampedDt: number): MlsMpmStepMetrics {
    const n = this.activeCount;
    if (n === 0) {
      this.stepCount++;
      return { ...this.computeMetricsFromCpuArrays(0), step: this.stepCount, time: this.elapsed, backend: "cpu", requestedParticles: this.requestedParticles, substeps: 0, advancedSeconds: 0 };
    }
    const { substeps, seconds } = this.planStep(clampedDt, this.autoSubsteps ? this.maxParticleSpeed() : 0);
    const subDt = seconds / substeps;
    const dx = this.dx;
    const invDx = this.invDx;
    const cScale = 4 * invDx * invDx;
    const forceCoeff = -subDt * this.restVol * cScale;

    const [nx, ny, nz] = this.gridDims;
    const strideY = nx;
    const strideZ = nx * ny;
    const bMinX = this.bounds.min[0], bMinY = this.bounds.min[1], bMinZ = this.bounds.min[2];
    const bMaxX = this.bounds.max[0], bMaxY = this.bounds.max[1], bMaxZ = this.bounds.max[2];
    const [gxAcc, gyAcc, gzAcc] = this.gravity;
    const wallMargin = dx * 0.2;
    const posEps = 1e-3;

    const pos = this._positions;
    const vel = this._velocities;
    const massArr = this._masses;
    const affineC = this._affineC;
    const gMass = this.gridMass;
    const gMomX = this.gridMomX;
    const gMomY = this.gridMomY;
    const gMomZ = this.gridMomZ;
    const gVelX = this.gridVelX;
    const gVelY = this.gridVelY;
    const gVelZ = this.gridVelZ;
    const activeCells = this.activeGridCells;
    const wx = this.scratchWx;
    const wy = this.scratchWy;
    const wz = this.scratchWz;
    const stress = this.scratchStress;
    const colliderCount = this.colliderCount;
    const normal = this.scratchNormal;
    const contactV = this.scratchVelocity;

    for (let sub = 0; sub < substeps; sub++) {
      this.elapsed += subDt;
      let activeCellCount = 0;

      // 1. P2G Scatter (exact partition-of-unity quadratic B-spline weights -> conserves linear momentum!)
      for (let i = 0; i < n; i++) {
        this.evaluateConstitutiveStress(i, subDt);

        const o3 = i * 3;
        const o9 = i * 9;
        const pm = massArr[i]!;
        const px = pos[o3]!, py = pos[o3 + 1]!, pz = pos[o3 + 2]!;
        const vx = vel[o3]!, vy = vel[o3 + 1]!, vz = vel[o3 + 2]!;

        // Cap stress norm uniformly to maintain CFL stability while strictly preserving sum_i w_ip * dpos = 0
        let maxAbsS = 0;
        for (let k = 0; k < 9; k++) {
          const a = Math.abs(stress[k]!);
          if (a > maxAbsS) maxAbsS = a;
        }
        const stressLimit = (MLS_MPM_STRESS_CFL * pm) / Math.max(Math.abs(forceCoeff) * subDt, 1e-8);
        const sScale = maxAbsS > stressLimit ? stressLimit / maxAbsS : 1.0;

        // Affine momentum matrix Q = forceCoeff * stress + m * C
        const q00 = forceCoeff * stress[0]! * sScale + pm * affineC[o9]!;
        const q01 = forceCoeff * stress[1]! * sScale + pm * affineC[o9 + 1]!;
        const q02 = forceCoeff * stress[2]! * sScale + pm * affineC[o9 + 2]!;
        const q10 = forceCoeff * stress[3]! * sScale + pm * affineC[o9 + 3]!;
        const q11 = forceCoeff * stress[4]! * sScale + pm * affineC[o9 + 4]!;
        const q12 = forceCoeff * stress[5]! * sScale + pm * affineC[o9 + 5]!;
        const q20 = forceCoeff * stress[6]! * sScale + pm * affineC[o9 + 6]!;
        const q21 = forceCoeff * stress[7]! * sScale + pm * affineC[o9 + 7]!;
        const q22 = forceCoeff * stress[8]! * sScale + pm * affineC[o9 + 8]!;

        const gpx = (px - bMinX) * invDx + 1.5;
        const gpy = (py - bMinY) * invDx + 1.5;
        const gpz = (pz - bMinZ) * invDx + 1.5;

        const bx = Math.floor(gpx - 0.5);
        const by = Math.floor(gpy - 0.5);
        const bz = Math.floor(gpz - 0.5);

        const fx = gpx - bx;
        const fy = gpy - by;
        const fz = gpz - bz;

        wx[0] = 0.5 * (1.5 - fx) * (1.5 - fx);
        wx[1] = 0.75 - (fx - 1.0) * (fx - 1.0);
        wx[2] = 0.5 * (fx - 0.5) * (fx - 0.5);

        wy[0] = 0.5 * (1.5 - fy) * (1.5 - fy);
        wy[1] = 0.75 - (fy - 1.0) * (fy - 1.0);
        wy[2] = 0.5 * (fy - 0.5) * (fy - 0.5);

        wz[0] = 0.5 * (1.5 - fz) * (1.5 - fz);
        wz[1] = 0.75 - (fz - 1.0) * (fz - 1.0);
        wz[2] = 0.5 * (fz - 0.5) * (fz - 0.5);

        const mvx = pm * vx, mvy = pm * vy, mvz = pm * vz;

        for (let oz = 0; oz < 3; oz++) {
          const iz = bz + oz;
          if (iz < 0 || iz >= nz) continue;
          const dz = (oz - fz) * dx;
          const wzo = wz[oz]!;
          const zBase = iz * strideZ;
          for (let oy = 0; oy < 3; oy++) {
            const iy = by + oy;
            if (iy < 0 || iy >= ny) continue;
            const dy = (oy - fy) * dx;
            const wyz = wy[oy]! * wzo;
            const yzBase = zBase + iy * strideY;
            for (let ox = 0; ox < 3; ox++) {
              const ix = bx + ox;
              if (ix < 0 || ix >= nx) continue;
              const dpx = (ox - fx) * dx;
              const w = wx[ox]! * wyz;
              const cellIdx = yzBase + ix;
              if (gMass[cellIdx] === 0) {
                activeCells[activeCellCount++] = cellIdx;
              }
              gMass[cellIdx] = gMass[cellIdx]! + w * pm;
              gMomX[cellIdx] = gMomX[cellIdx]! + w * (mvx + q00 * dpx + q01 * dy + q02 * dz);
              gMomY[cellIdx] = gMomY[cellIdx]! + w * (mvy + q10 * dpx + q11 * dy + q12 * dz);
              gMomZ[cellIdx] = gMomZ[cellIdx]! + w * (mvz + q20 * dpx + q21 * dy + q22 * dz);
            }
          }
        }
      }

      // 2. Grid Velocity Update, Gravity Integration, Collider Contact & Domain Boundary Enforcement
      for (let k = 0; k < activeCellCount; k++) {
        const cellIdx = activeCells[k]!;
        const m = gMass[cellIdx]!;
        if (m <= 0) {
          gVelX[cellIdx] = 0;
          gVelY[cellIdx] = 0;
          gVelZ[cellIdx] = 0;
          continue;
        }
        const invM = 1 / m;
        let vx = gMomX[cellIdx]! * invM + gxAcc * subDt;
        let vy = gMomY[cellIdx]! * invM + gyAcc * subDt;
        let vz = gMomZ[cellIdx]! * invM + gzAcc * subDt;

        const iz = Math.floor(cellIdx / strideZ);
        const rem = cellIdx - iz * strideZ;
        const iy = Math.floor(rem / strideY);
        const ix = rem - iy * strideY;

        const cx = bMinX + (ix - 1.5) * dx;
        const cy = bMinY + (iy - 1.5) * dx;
        const cz = bMinZ + (iz - 1.5) * dx;

        if (colliderCount > 0) {
          contactV[0] = vx; contactV[1] = vy; contactV[2] = vz;
          for (let c = 0; c < colliderCount; c++) {
            if (this.colliderDistance(c, cx, cy, cz) < 0) this.colliderContact(c, cx, cy, cz);
          }
          vx = contactV[0]!; vy = contactV[1]!; vz = contactV[2]!;
        }

        const hitX = (cx <= bMinX + wallMargin && vx < 0) || (cx >= bMaxX - wallMargin && vx > 0);
        const hitY = (cy <= bMinY + wallMargin && vy < 0) || (cy >= bMaxY - wallMargin && vy > 0);
        const hitZ = (cz <= bMinZ + wallMargin && vz < 0) || (cz >= bMaxZ - wallMargin && vz > 0);

        if (this.boundaryMode === "sticky") {
          if (hitX || hitY || hitZ) {
            vx = 0; vy = 0; vz = 0;
          }
        } else {
          if (hitX) vx = 0;
          if (hitY) {
            vy = 0;
            // Ground tangential friction for granular/viscoplastic materials
            if (this.material === "sand" || this.material === "wet-sand" || this.material === "mud" || this.material === "snow") {
              const tangScale = this.material === "mud" ? 0.55 : this.material === "snow" ? 0.78 : 0.72;
              vx *= tangScale;
              vz *= tangScale;
            }
          }
          if (hitZ) vz = 0;
        }

        gVelX[cellIdx] = vx;
        gVelY[cellIdx] = vy;
        gVelZ[cellIdx] = vz;
      }

      // 3. G2P Gather (velocity + APIC affine C matrix + position advection + collider push-out)
      for (let i = 0; i < n; i++) {
        const o3 = i * 3;
        const o9 = i * 9;
        const px = pos[o3]!, py = pos[o3 + 1]!, pz = pos[o3 + 2]!;

        const gpx = (px - bMinX) * invDx + 1.5;
        const gpy = (py - bMinY) * invDx + 1.5;
        const gpz = (pz - bMinZ) * invDx + 1.5;

        const bx = Math.floor(gpx - 0.5);
        const by = Math.floor(gpy - 0.5);
        const bz = Math.floor(gpz - 0.5);

        const fx = gpx - bx;
        const fy = gpy - by;
        const fz = gpz - bz;

        wx[0] = 0.5 * (1.5 - fx) * (1.5 - fx);
        wx[1] = 0.75 - (fx - 1.0) * (fx - 1.0);
        wx[2] = 0.5 * (fx - 0.5) * (fx - 0.5);

        wy[0] = 0.5 * (1.5 - fy) * (1.5 - fy);
        wy[1] = 0.75 - (fy - 1.0) * (fy - 1.0);
        wy[2] = 0.5 * (fy - 0.5) * (fy - 0.5);

        wz[0] = 0.5 * (1.5 - fz) * (1.5 - fz);
        wz[1] = 0.75 - (fz - 1.0) * (fz - 1.0);
        wz[2] = 0.5 * (fz - 0.5) * (fz - 0.5);

        let nvx = 0, nvy = 0, nvz = 0;
        let b00 = 0, b01 = 0, b02 = 0;
        let b10 = 0, b11 = 0, b12 = 0;
        let b20 = 0, b21 = 0, b22 = 0;

        for (let oz = 0; oz < 3; oz++) {
          const iz = bz + oz;
          if (iz < 0 || iz >= nz) continue;
          const dz = (oz - fz) * dx;
          const wzo = wz[oz]!;
          const zBase = iz * strideZ;
          for (let oy = 0; oy < 3; oy++) {
            const iy = by + oy;
            if (iy < 0 || iy >= ny) continue;
            const dy = (oy - fy) * dx;
            const wyz = wy[oy]! * wzo;
            const yzBase = zBase + iy * strideY;
            for (let ox = 0; ox < 3; ox++) {
              const ix = bx + ox;
              if (ix < 0 || ix >= nx) continue;
              const dpx = (ox - fx) * dx;
              const w = wx[ox]! * wyz;
              const cellIdx = yzBase + ix;
              const cvx = gVelX[cellIdx]!;
              const cvy = gVelY[cellIdx]!;
              const cvz = gVelZ[cellIdx]!;

              nvx += w * cvx;
              nvy += w * cvy;
              nvz += w * cvz;

              const wdx = w * dpx, wdy = w * dy, wdz = w * dz;
              b00 += cvx * wdx; b01 += cvx * wdy; b02 += cvx * wdz;
              b10 += cvy * wdx; b11 += cvy * wdy; b12 += cvy * wdz;
              b20 += cvz * wdx; b21 += cvz * wdy; b22 += cvz * wdz;
            }
          }
        }

        let npx = px + nvx * subDt;
        let npy = py + nvy * subDt;
        let npz = pz + nvz * subDt;

        if (colliderCount > 0) {
          contactV[0] = nvx; contactV[1] = nvy; contactV[2] = nvz;
          for (let c = 0; c < colliderCount; c++) {
            const distance = this.colliderDistance(c, npx, npy, npz);
            if (distance >= 0) continue;
            npx -= normal[0]! * distance;
            npy -= normal[1]! * distance;
            npz -= normal[2]! * distance;
            this.colliderContact(c, npx, npy, npz);
          }
          nvx = contactV[0]!; nvy = contactV[1]!; nvz = contactV[2]!;
        }

        // Hard domain containment & bounce-free wall clamping
        if (npx < bMinX + posEps) { npx = bMinX + posEps; if (nvx < 0) nvx = 0; }
        else if (npx > bMaxX - posEps) { npx = bMaxX - posEps; if (nvx > 0) nvx = 0; }

        if (npy < bMinY + posEps) { npy = bMinY + posEps; if (nvy < 0) nvy = 0; }
        else if (npy > bMaxY - posEps) { npy = bMaxY - posEps; if (nvy > 0) nvy = 0; }

        if (npz < bMinZ + posEps) { npz = bMinZ + posEps; if (nvz < 0) nvz = 0; }
        else if (npz > bMaxZ - posEps) { npz = bMaxZ - posEps; if (nvz > 0) nvz = 0; }

        pos[o3] = npx;
        pos[o3 + 1] = npy;
        pos[o3 + 2] = npz;
        vel[o3] = nvx;
        vel[o3 + 1] = nvy;
        vel[o3 + 2] = nvz;

        affineC[o9] = b00 * cScale;
        affineC[o9 + 1] = b01 * cScale;
        affineC[o9 + 2] = b02 * cScale;
        affineC[o9 + 3] = b10 * cScale;
        affineC[o9 + 4] = b11 * cScale;
        affineC[o9 + 5] = b12 * cScale;
        affineC[o9 + 6] = b20 * cScale;
        affineC[o9 + 7] = b21 * cScale;
        affineC[o9 + 8] = b22 * cScale;
      }

      // 4. Clear only touched grid cells (O(activeCells) instead of O(nx*ny*nz))
      for (let k = 0; k < activeCellCount; k++) {
        const cellIdx = activeCells[k]!;
        gMass[cellIdx] = 0;
        gMomX[cellIdx] = 0;
        gMomY[cellIdx] = 0;
        gMomZ[cellIdx] = 0;
        gVelX[cellIdx] = 0;
        gVelY[cellIdx] = 0;
        gVelZ[cellIdx] = 0;
      }
    }

    // Gather exact step telemetry
    this.stepCount++;
    return {
      ...this.computeMetricsFromCpuArrays(n),
      step: this.stepCount,
      time: this.elapsed,
      backend: "cpu",
      requestedParticles: this.requestedParticles,
      substeps,
      advancedSeconds: seconds
    };
  }
}
