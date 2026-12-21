/**
 * Aura3D 6.4.2 — WebGPU Neural Multigrid Deformables & 3D Mesh-to-SDF Collider Baker.
 *
 * Implements:
 *  - Compact FP16-weight 3-level multigrid V-cycle deformable solver (`NeuralDeformableSolver`)
 *    with native WGSL compute kernels (`NEURAL_DEFORMABLE_WGSL`) and deterministic CPU fallback:
 *      * `"softbody"`: Stable Neo-Hookean tetrahedral elasticity (hydrostatic + deviatoric XPBD/multigrid)
 *      * `"hairRods"`: Cosserat elastic rods with stretch-shear & Darboux bend-twist frame constraints
 *      * `"tearingCloth"`: Anisotropic warp/weft/shear/bend cloth (`"silk" | "linen" | "denim"`)
 *        with stress-energy `tearThreshold` edge splitting and dynamic topology updates
 *  - Exact BVH-accelerated 3D Mesh-to-SDF baker (`bakeMeshToSdf3D`, `32³` or `64³`) with trilinear
 *    distance & analytic gradient sampling, `rgba16float` GPU texture packing, and Planar-DAT
 *    contact safety + zero-readback two-way rigid impulse coupling.
 */

import { GpuDeformableDisplay, type GpuDeformableDisplayLayout, type GpuDisplayBuffer } from "./GpuDisplay.js";

export type DeformableVec3 = readonly [number, number, number];
/** vec4 words the uniform block holds for analytic world colliders (3 each, 16 colliders). */
const ND_WORLD_COLLIDER_VEC4S = 48;

export type DeformableMode = "softbody" | "hairRods" | "tearingCloth";
export type ClothWeavePreset = "silk" | "linen" | "denim";
export type SdfResolution = 32 | 64;

export const DEFORMABLE_MODES: readonly DeformableMode[] = [
  "softbody",
  "hairRods",
  "tearingCloth"
] as const;

export const CLOTH_WEAVE_PRESETS: readonly ClothWeavePreset[] = [
  "silk",
  "linen",
  "denim"
] as const;

export const SDF_RESOLUTIONS: readonly SdfResolution[] = [32, 64] as const;

export interface ClothWeaveMaterial {
  readonly warpStiffness: number;
  readonly weftStiffness: number;
  readonly shearStiffness: number;
  readonly bendStiffness: number;
  readonly densityKgM2: number;
  readonly defaultTearThreshold: number;
  readonly drag: number;
}

export const CLOTH_WEAVE_MATERIALS: Readonly<Record<ClothWeavePreset, ClothWeaveMaterial>> = Object.freeze({
  silk: Object.freeze({
    warpStiffness: 0.92,
    weftStiffness: 0.78,
    shearStiffness: 0.22,
    bendStiffness: 0.08,
    densityKgM2: 0.09,
    defaultTearThreshold: 0.22,
    drag: 0.045
  }),
  linen: Object.freeze({
    warpStiffness: 1.0,
    weftStiffness: 0.84,
    shearStiffness: 0.34,
    bendStiffness: 0.24,
    densityKgM2: 0.22,
    defaultTearThreshold: 0.36,
    drag: 0.032
  }),
  denim: Object.freeze({
    warpStiffness: 1.0,
    weftStiffness: 0.94,
    shearStiffness: 0.56,
    bendStiffness: 0.48,
    densityKgM2: 0.42,
    defaultTearThreshold: 0.58,
    drag: 0.024
  })
});

/* ========================================================================= */
/* Minimal Structural WebGPU Compute Device Interfaces (Zero DOM Lib Lock)   */
/* ========================================================================= */

export interface WebGpuComputeBufferLike {
  destroy?(): void;
  /** Optional `GPUBuffer.mapAsync` (MAP_READ staging buffers used for GPU -> CPU readback). */
  mapAsync?(mode: number, offset?: number, size?: number): Promise<void>;
  /** Optional `GPUBuffer.getMappedRange`; valid only while the buffer is mapped. */
  getMappedRange?(offset?: number, size?: number): ArrayBuffer;
  /** Optional `GPUBuffer.unmap`. */
  unmap?(): void;
}

export interface WebGpuComputeTextureLike {
  createView?(descriptor?: Record<string, unknown>): unknown;
  destroy?(): void;
}

export interface WebGpuComputePassEncoderLike {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}

export interface WebGpuComputeCommandEncoderLike {
  beginComputePass(descriptor?: { readonly label?: string }): WebGpuComputePassEncoderLike;
  /** Optional `GPUCommandEncoder.copyBufferToBuffer` (used to stage storage buffers for readback). */
  copyBufferToBuffer?(
    source: WebGpuComputeBufferLike,
    sourceOffset: number,
    destination: WebGpuComputeBufferLike,
    destinationOffset: number,
    size: number
  ): void;
  finish(): unknown;
}

export interface WebGpuComputeDeviceLike {
  readonly queue: {
    writeBuffer(buffer: WebGpuComputeBufferLike, offset: number, data: ArrayBuffer | ArrayBufferView, dataOffset?: number, size?: number): void;
    writeTexture?(destination: Record<string, unknown>, data: ArrayBuffer | ArrayBufferView, dataLayout: Record<string, unknown>, size: readonly [number, number, number]): void;
    submit(commands: readonly unknown[]): void;
  };
  createBuffer(descriptor: { readonly label?: string; readonly size: number; readonly usage: number }): WebGpuComputeBufferLike;
  createTexture?(descriptor: Record<string, unknown>): WebGpuComputeTextureLike;
  createShaderModule(descriptor: { readonly label?: string; readonly code: string }): unknown;
  createComputePipeline(descriptor: {
    readonly label?: string;
    readonly layout: "auto" | unknown;
    readonly compute: { readonly module: unknown; readonly entryPoint: string };
  }): unknown & { getBindGroupLayout?(index: number): unknown };
  createBindGroup?(descriptor: {
    readonly label?: string;
    readonly layout: unknown;
    readonly entries: readonly { readonly binding: number; readonly resource: unknown }[];
  }): unknown;
  createCommandEncoder(descriptor?: { readonly label?: string }): WebGpuComputeCommandEncoderLike;
  /** Optional `GPUDevice.createBindGroupLayout` (explicit layouts; required by `GpuAvbdSolver`). */
  createBindGroupLayout?(descriptor: {
    readonly label?: string;
    readonly entries: readonly {
      readonly binding: number;
      readonly visibility: number;
      readonly buffer?: { readonly type?: "uniform" | "storage" | "read-only-storage"; readonly hasDynamicOffset?: boolean; readonly minBindingSize?: number };
      /** Optional texture binding (`GPUTextureBindingLayout`), used for the `NeuralDeformableSolver` SDF volume. */
      readonly texture?: {
        readonly sampleType?: "float" | "unfilterable-float" | "depth" | "sint" | "uint";
        readonly viewDimension?: "1d" | "2d" | "2d-array" | "cube" | "cube-array" | "3d";
        readonly multisampled?: boolean;
      };
    }[];
  }): unknown;
  /** Optional `GPUDevice.createPipelineLayout` (explicit layouts; required by `GpuAvbdSolver`). */
  createPipelineLayout?(descriptor: { readonly label?: string; readonly bindGroupLayouts: readonly unknown[] }): unknown;
  /** Optional `GPUDevice.lost`; when it resolves, GPU-backed solvers fall back to their CPU path. */
  readonly lost?: Promise<{ readonly reason?: string; readonly message?: string }>;
  /** Optional `GPUDevice.pushErrorScope`, used to surface asynchronous validation errors. */
  pushErrorScope?(filter: "validation" | "out-of-memory" | "internal"): void;
  /** Optional `GPUDevice.popErrorScope`; resolves to the captured error or `null`. */
  popErrorScope?(): Promise<{ readonly message?: string } | null>;
}

// Standard WebGPU GPUBufferUsage & GPUTextureUsage flags (mirrored as constants for Node-safe usage)
const GPU_BUFFER_USAGE_STORAGE = 0x0080;
const GPU_BUFFER_USAGE_UNIFORM = 0x0040;
const GPU_BUFFER_USAGE_COPY_DST = 0x0008;
const GPU_BUFFER_USAGE_COPY_SRC = 0x0004;
const GPU_BUFFER_USAGE_MAP_READ = 0x0001;
const GPU_MAP_MODE_READ = 0x0001;
const GPU_SHADER_STAGE_COMPUTE = 0x4;
const GPU_TEXTURE_USAGE_TEXTURE_BINDING = 0x04;
const GPU_TEXTURE_USAGE_COPY_DST = 0x02;

/* ========================================================================= */
/* 1. IEEE-754 FP16 Packing & 26.8 KB 3-Level Multigrid Neural Weight Bank   */
/* ========================================================================= */

const f32Scratch = new Float32Array(1);
const u32Scratch = new Uint32Array(f32Scratch.buffer);

/** Convert a JS float64/float32 value to an IEEE-754 binary16 bit pattern (`uint16`). */
export function packFloat16(value: number): number {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return 0x7e00;
    return value < 0 ? 0xfc00 : 0x7c00;
  }
  f32Scratch[0] = value;
  const x = u32Scratch[0]!;
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) {
    return sign | 0x7c00;
  }
  return sign | (exp << 10) | ((mant + 0x00001000) >>> 13);
}

/** Decode an IEEE-754 binary16 bit pattern (`uint16`) back to float32/number. */
export function unpackFloat16(bits: number): number {
  const h = bits & 0xffff;
  const sign = (h & 0x8000) << 16;
  let exp = (h >>> 10) & 0x1f;
  let mant = h & 0x03ff;

  if (exp === 0) {
    if (mant === 0) {
      u32Scratch[0] = sign;
      return f32Scratch[0]!;
    }
    while ((mant & 0x0400) === 0) {
      mant <<= 1;
      exp -= 1;
    }
    exp += 1;
    mant &= ~0x0400;
  } else if (exp === 31) {
    u32Scratch[0] = sign | 0x7f800000 | (mant << 13);
    return f32Scratch[0]!;
  }

  u32Scratch[0] = sign | ((exp + (127 - 15)) << 23) | (mant << 13);
  return f32Scratch[0]!;
}

/** Target compact FP16 weight payload size (~26.8 KB = 13,722 FP16 weights = 27,444 bytes). */
export const NEURAL_MULTIGRID_WEIGHT_COUNT = 13_722;
export const NEURAL_MULTIGRID_TARGET_BYTES = NEURAL_MULTIGRID_WEIGHT_COUNT * 2; // 27,444 B ≈ 26.80 KiB

export interface NeuralMultigridWeightPack {
  readonly levels: 3;
  readonly hiddenDim: number;
  readonly fp16Weights: Uint16Array;
  readonly packedU32: Uint32Array;
  readonly byteLength: number;
  readonly levelOffsets: readonly [number, number, number];
  readonly levelRelaxationGains: readonly [number, number, number];
}

/**
 * Construct the deterministic 26.8 KB FP16 3-level multigrid V-cycle neural smoother weight bank.
 * Each level stores compact spectral-bounded residual smoothing kernels (`rho < 0.85`) packed into
 * IEEE-754 binary16 and pairs of `u32` words for zero-extension `unpack2x16float` WGSL execution.
 */
export function createNeuralMultigridWeights(seed = 0x64013): NeuralMultigridWeightPack {
  const count = NEURAL_MULTIGRID_WEIGHT_COUNT;
  const fp16 = new Uint16Array(count);
  const perLevel = Math.floor(count / 3); // 4574 weights per multigrid level
  const levelOffsets: [number, number, number] = [0, perLevel, perLevel * 2];

  // Deterministic Mulberry32 PRNG for reproducible spectral-bounded weights
  let s = seed >>> 0;
  const nextRand = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Diagonal-dominant contractive relaxation kernels per level (fine -> mid -> coarse)
  const levelBaseGain: [number, number, number] = [0.68, 0.78, 0.86];
  for (let lvl = 0; lvl < 3; lvl++) {
    const start = levelOffsets[lvl]!;
    const end = lvl === 2 ? count : levelOffsets[lvl + 1]!;
    const scale = 0.08 / (lvl + 1);
    for (let i = start; i < end; i++) {
      const local = i - start;
      // First 9 entries of each level encode the 3x3 residual preconditioner block
      let w: number;
      if (local < 9) {
        const row = Math.floor(local / 3);
        const col = local % 3;
        w = row === col ? levelBaseGain[lvl]! : (nextRand() - 0.5) * 0.03;
      } else {
        w = (nextRand() * 2 - 1) * scale;
      }
      fp16[i] = packFloat16(w);
    }
  }

  // Pack pairs of uint16 into uint32 for WGSL `unpack2x16float`
  const u32Count = Math.ceil(count / 2);
  const packedU32 = new Uint32Array(u32Count);
  for (let i = 0; i < u32Count; i++) {
    const lo = fp16[i * 2] ?? 0;
    const hi = fp16[i * 2 + 1] ?? 0;
    packedU32[i] = (lo | (hi << 16)) >>> 0;
  }

  return {
    levels: 3,
    hiddenDim: 32,
    fp16Weights: fp16,
    packedU32,
    byteLength: fp16.byteLength,
    levelOffsets,
    levelRelaxationGains: [
      unpackFloat16(fp16[levelOffsets[0]!]!),
      unpackFloat16(fp16[levelOffsets[1]!]!),
      unpackFloat16(fp16[levelOffsets[2]!]!)
    ]
  };
}

/* ========================================================================= */
/* 2. Exact BVH-Accelerated 3D Mesh-to-SDF Baker (`32³` / `64³`)             */
/* ========================================================================= */

export interface SdfVolume3D {
  readonly resolution: SdfResolution;
  readonly boundsMin: readonly [number, number, number];
  readonly boundsMax: readonly [number, number, number];
  readonly voxelSize: readonly [number, number, number];
  readonly distances: Float32Array;
  readonly gradients: Float32Array;
  readonly triangleCount: number;
  sample(point: DeformableVec3): number;
  sampleGradient(point: DeformableVec3): [number, number, number];
  toRgba16Float(): Uint16Array;
}

interface TriBvhNode {
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  left: number;   // negative => leaf: start = -left - 1
  right: number;  // leaf count when left < 0
}

/** Exact squared Euclidean distance from point P to triangle (A, B, C) (Ericson, Real-Time Collision Detection). */
function pointTriangleDistanceSq(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    return apx * apx + apy * apy + apz * apz;
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    return bpx * bpx + bpy * bpy + bpz * bpz;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const qx = ax + v * abx - px;
    const qy = ay + v * aby - py;
    const qz = az + v * abz - pz;
    return qx * qx + qy * qy + qz * qz;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    return cpx * cpx + cpy * cpy + cpz * cpz;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const qx = ax + w * acx - px;
    const qy = ay + w * acy - py;
    const qz = az + w * acz - pz;
    return qx * qx + qy * qy + qz * qz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const qx = bx + w * (cx - bx) - px;
    const qy = by + w * (cy - by) - py;
    const qz = bz + w * (cz - bz) - pz;
    return qx * qx + qy * qy + qz * qz;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const qx = ax + abx * v + acx * w - px;
  const qy = ay + aby * v + acy * w - py;
  const qz = az + abz * v + acz * w - pz;
  return qx * qx + qy * qy + qz * qz;
}

function pointAabbDistanceSq(
  px: number, py: number, pz: number,
  minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number
): number {
  const dx = px < minX ? minX - px : px > maxX ? px - maxX : 0;
  const dy = py < minY ? minY - py : py > maxY ? py - maxY : 0;
  const dz = pz < minZ ? minZ - pz : pz > maxZ ? pz - maxZ : 0;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Sample a baked `SdfVolume3D` via trilinear interpolation inside the padded volume
 * and exact exterior AABB distance extension outside the grid bounds.
 */
export function sampleSdf3D(volume: SdfVolume3D, point: DeformableVec3): number {
  const res = volume.resolution;
  const bMin = volume.boundsMin;
  const bMax = volume.boundsMax;
  const vs = volume.voxelSize;
  const px = point[0], py = point[1], pz = point[2];

  // Clamp into grid domain and track exterior distance beyond the baked grid box
  const cx = px < bMin[0] ? bMin[0] : px > bMax[0] ? bMax[0] : px;
  const cy = py < bMin[1] ? bMin[1] : py > bMax[1] ? bMax[1] : py;
  const cz = pz < bMin[2] ? bMin[2] : pz > bMax[2] ? bMax[2] : pz;
  const extDist = Math.hypot(px - cx, py - cy, pz - cz);

  const gx = Math.min(Math.max((cx - bMin[0]) / vs[0] - 0.5, 0), res - 1.00001);
  const gy = Math.min(Math.max((cy - bMin[1]) / vs[1] - 0.5, 0), res - 1.00001);
  const gz = Math.min(Math.max((cz - bMin[2]) / vs[2] - 0.5, 0), res - 1.00001);

  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);
  const ix1 = Math.min(ix + 1, res - 1);
  const iy1 = Math.min(iy + 1, res - 1);
  const iz1 = Math.min(iz + 1, res - 1);

  const tx = gx - ix;
  const ty = gy - iy;
  const tz = gz - iz;

  const d = volume.distances;
  const strideY = res;
  const strideZ = res * res;

  const c000 = d[ix + iy * strideY + iz * strideZ]!;
  const c100 = d[ix1 + iy * strideY + iz * strideZ]!;
  const c010 = d[ix + iy1 * strideY + iz * strideZ]!;
  const c110 = d[ix1 + iy1 * strideY + iz * strideZ]!;
  const c001 = d[ix + iy * strideY + iz1 * strideZ]!;
  const c101 = d[ix1 + iy * strideY + iz1 * strideZ]!;
  const c011 = d[ix + iy1 * strideY + iz1 * strideZ]!;
  const c111 = d[ix1 + iy1 * strideY + iz1 * strideZ]!;

  const c00 = c000 + (c100 - c000) * tx;
  const c10 = c010 + (c110 - c010) * tx;
  const c01 = c001 + (c101 - c001) * tx;
  const c11 = c011 + (c111 - c011) * tx;
  const c0 = c00 + (c10 - c00) * ty;
  const c1 = c01 + (c11 - c01) * ty;
  const interp = c0 + (c1 - c0) * tz;

  return extDist > 0 ? interp + extDist : interp;
}

/**
 * Sample the unit analytic gradient `∇SDF(p)` via exact trilinear derivatives (and exact
 * exterior normal vector when outside the baked AABB).
 */
export function sampleSdfGradient3D(volume: SdfVolume3D, point: DeformableVec3): [number, number, number] {
  const res = volume.resolution;
  const bMin = volume.boundsMin;
  const bMax = volume.boundsMax;
  const vs = volume.voxelSize;
  const px = point[0], py = point[1], pz = point[2];

  const cx = px < bMin[0] ? bMin[0] : px > bMax[0] ? bMax[0] : px;
  const cy = py < bMin[1] ? bMin[1] : py > bMax[1] ? bMax[1] : py;
  const cz = pz < bMin[2] ? bMin[2] : pz > bMax[2] ? bMax[2] : pz;
  const extX = px - cx;
  const extY = py - cy;
  const extZ = pz - cz;
  const extLen = Math.hypot(extX, extY, extZ);
  if (extLen > 1e-6) {
    return [extX / extLen, extY / extLen, extZ / extLen];
  }

  const gx = Math.min(Math.max((cx - bMin[0]) / vs[0] - 0.5, 0), res - 1.00001);
  const gy = Math.min(Math.max((cy - bMin[1]) / vs[1] - 0.5, 0), res - 1.00001);
  const gz = Math.min(Math.max((cz - bMin[2]) / vs[2] - 0.5, 0), res - 1.00001);

  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);
  const ix1 = Math.min(ix + 1, res - 1);
  const iy1 = Math.min(iy + 1, res - 1);
  const iz1 = Math.min(iz + 1, res - 1);

  const tx = gx - ix;
  const ty = gy - iy;
  const tz = gz - iz;
  const omtX = 1 - tx, omtY = 1 - ty, omtZ = 1 - tz;

  const d = volume.distances;
  const sy = res;
  const sz = res * res;

  const c000 = d[ix + iy * sy + iz * sz]!;
  const c100 = d[ix1 + iy * sy + iz * sz]!;
  const c010 = d[ix + iy1 * sy + iz * sz]!;
  const c110 = d[ix1 + iy1 * sy + iz * sz]!;
  const c001 = d[ix + iy * sy + iz1 * sz]!;
  const c101 = d[ix1 + iy * sy + iz1 * sz]!;
  const c011 = d[ix + iy1 * sy + iz1 * sz]!;
  const c111 = d[ix1 + iy1 * sy + iz1 * sz]!;

  // Analytic partial derivatives of trilinear interpolant
  let dx =
    ((c100 - c000) * omtY * omtZ +
      (c110 - c010) * ty * omtZ +
      (c101 - c001) * omtY * tz +
      (c111 - c011) * ty * tz) / vs[0];
  let dy =
    ((c010 - c000) * omtX * omtZ +
      (c110 - c100) * tx * omtZ +
      (c011 - c001) * omtX * tz +
      (c111 - c101) * tx * tz) / vs[1];
  let dz =
    ((c001 - c000) * omtX * omtY +
      (c101 - c100) * tx * omtY +
      (c011 - c010) * omtX * ty +
      (c111 - c110) * tx * ty) / vs[2];

  const len = Math.hypot(dx, dy, dz);
  if (len > 1e-8) {
    return [dx / len, dy / len, dz / len];
  }

  // Fallback to stored central-difference gradient at nearest voxel
  const idx = (Math.round(gx) + Math.round(gy) * sy + Math.round(gz) * sz) * 3;
  dx = volume.gradients[idx]!;
  dy = volume.gradients[idx + 1]!;
  dz = volume.gradients[idx + 2]!;
  const gLen = Math.hypot(dx, dy, dz);
  return gLen > 1e-8 ? [dx / gLen, dy / gLen, dz / gLen] : [0, 1, 0];
}

/**
 * Bake an arbitrary indexed triangle mesh into an exact `32³` or `64³` signed distance field volume.
 * Uses a fast triangle AABB BVH for exact unsigned point-to-mesh distance plus triple-jittered
 * +X scanline parity for watertight inside/outside sign determination without grazing-edge errors.
 */
export function bakeMeshToSdf3D(
  positions: Float32Array | readonly number[],
  indices: Uint16Array | Uint32Array | readonly number[],
  resolution: SdfResolution = 32
): SdfVolume3D {
  if (resolution !== 32 && resolution !== 64) {
    throw new RangeError(`bakeMeshToSdf3D: resolution must be 32 or 64, received ${String(resolution)}.`);
  }
  if (!positions || positions.length < 9 || positions.length % 3 !== 0) {
    throw new RangeError("bakeMeshToSdf3D: positions must contain at least 3 vertices (length >= 9 and divisible by 3).");
  }
  if (!indices || indices.length < 3 || indices.length % 3 !== 0) {
    throw new RangeError("bakeMeshToSdf3D: indices must contain at least 1 triangle (length >= 3 and divisible by 3).");
  }

  const vertexCount = positions.length / 3;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new RangeError("bakeMeshToSdf3D: positions contain non-finite coordinates.");
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const triCount = indices.length / 3;
  const triData = new Float32Array(triCount * 9);
  const triAabb = new Float32Array(triCount * 6);
  const triCent = new Float32Array(triCount * 3);

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3]!;
    const i1 = indices[t * 3 + 1]!;
    const i2 = indices[t * 3 + 2]!;
    if (
      !Number.isInteger(i0) || !Number.isInteger(i1) || !Number.isInteger(i2) ||
      i0 < 0 || i1 < 0 || i2 < 0 ||
      i0 >= vertexCount || i1 >= vertexCount || i2 >= vertexCount
    ) {
      throw new RangeError(`bakeMeshToSdf3D: triangle ${t} index out of range [0, ${vertexCount}).`);
    }
    const ax = positions[i0 * 3]!, ay = positions[i0 * 3 + 1]!, az = positions[i0 * 3 + 2]!;
    const bx = positions[i1 * 3]!, by = positions[i1 * 3 + 1]!, bz = positions[i1 * 3 + 2]!;
    const cx = positions[i2 * 3]!, cy = positions[i2 * 3 + 1]!, cz = positions[i2 * 3 + 2]!;
    const o9 = t * 9;
    triData[o9] = ax; triData[o9 + 1] = ay; triData[o9 + 2] = az;
    triData[o9 + 3] = bx; triData[o9 + 4] = by; triData[o9 + 5] = bz;
    triData[o9 + 6] = cx; triData[o9 + 7] = cy; triData[o9 + 8] = cz;

    const o6 = t * 6;
    triAabb[o6] = Math.min(ax, bx, cx);
    triAabb[o6 + 1] = Math.min(ay, by, cy);
    triAabb[o6 + 2] = Math.min(az, bz, cz);
    triAabb[o6 + 3] = Math.max(ax, bx, cx);
    triAabb[o6 + 4] = Math.max(ay, by, cy);
    triAabb[o6 + 5] = Math.max(az, bz, cz);

    const o3 = t * 3;
    triCent[o3] = (ax + bx + cx) / 3;
    triCent[o3 + 1] = (ay + by + cy) / 3;
    triCent[o3 + 2] = (az + bz + cz) / 3;
  }

  // Pad domain by 20% of max extent so exterior gradients & margins are resolved cleanly
  const extX = Math.max(1e-3, maxX - minX);
  const extY = Math.max(1e-3, maxY - minY);
  const extZ = Math.max(1e-3, maxZ - minZ);
  const maxExt = Math.max(extX, extY, extZ);
  const pad = Math.max(maxExt * 0.22, 0.12);

  const boundsMin: [number, number, number] = [minX - pad, minY - pad, minZ - pad];
  const boundsMax: [number, number, number] = [maxX + pad, maxY + pad, maxZ + pad];
  const voxelSize: [number, number, number] = [
    (boundsMax[0] - boundsMin[0]) / resolution,
    (boundsMax[1] - boundsMin[1]) / resolution,
    (boundsMax[2] - boundsMin[2]) / resolution
  ];

  // Build compact flat BVH over triangles for O(log T) exact closest-point queries
  const triOrder = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) triOrder[i] = i;
  const nodes: TriBvhNode[] = [];

  const buildNode = (start: number, count: number): number => {
    let nMinX = Infinity, nMinY = Infinity, nMinZ = Infinity;
    let nMaxX = -Infinity, nMaxY = -Infinity, nMaxZ = -Infinity;
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

    for (let i = start; i < start + count; i++) {
      const t = triOrder[i]!;
      const o6 = t * 6;
      if (triAabb[o6]! < nMinX) nMinX = triAabb[o6]!;
      if (triAabb[o6 + 1]! < nMinY) nMinY = triAabb[o6 + 1]!;
      if (triAabb[o6 + 2]! < nMinZ) nMinZ = triAabb[o6 + 2]!;
      if (triAabb[o6 + 3]! > nMaxX) nMaxX = triAabb[o6 + 3]!;
      if (triAabb[o6 + 4]! > nMaxY) nMaxY = triAabb[o6 + 4]!;
      if (triAabb[o6 + 5]! > nMaxZ) nMaxZ = triAabb[o6 + 5]!;

      const o3 = t * 3;
      const cx = triCent[o3]!, cy = triCent[o3 + 1]!, cz = triCent[o3 + 2]!;
      if (cx < cMinX) cMinX = cx;
      if (cy < cMinY) cMinY = cy;
      if (cz < cMinZ) cMinZ = cz;
      if (cx > cMaxX) cMaxX = cx;
      if (cy > cMaxY) cMaxY = cy;
      if (cz > cMaxZ) cMaxZ = cz;
    }

    const nodeIdx = nodes.length;
    nodes.push({
      minX: nMinX, minY: nMinY, minZ: nMinZ,
      maxX: nMaxX, maxY: nMaxY, maxZ: nMaxZ,
      left: -start - 1,
      right: count
    });

    if (count <= 4) return nodeIdx;

    const spanX = cMaxX - cMinX;
    const spanY = cMaxY - cMinY;
    const spanZ = cMaxZ - cMinZ;
    let axis = 0;
    let mid = (cMinX + cMaxX) * 0.5;
    if (spanY >= spanX && spanY >= spanZ) {
      axis = 1;
      mid = (cMinY + cMaxY) * 0.5;
    } else if (spanZ >= spanX && spanZ >= spanY) {
      axis = 2;
      mid = (cMinZ + cMaxZ) * 0.5;
    }

    let leftEnd = start;
    let rightStart = start + count - 1;
    while (leftEnd <= rightStart) {
      const t = triOrder[leftEnd]!;
      if (triCent[t * 3 + axis]! < mid) {
        leftEnd++;
      } else {
        triOrder[leftEnd] = triOrder[rightStart]!;
        triOrder[rightStart] = t;
        rightStart--;
      }
    }

    const leftCount = leftEnd - start;
    if (leftCount === 0 || leftCount === count) {
      const half = count >> 1;
      const lIdx = buildNode(start, half);
      const rIdx = buildNode(start + half, count - half);
      nodes[nodeIdx]!.left = lIdx;
      nodes[nodeIdx]!.right = rIdx;
      return nodeIdx;
    }

    const lIdx = buildNode(start, leftCount);
    const rIdx = buildNode(leftEnd, count - leftCount);
    nodes[nodeIdx]!.left = lIdx;
    nodes[nodeIdx]!.right = rIdx;
    return nodeIdx;
  };

  buildNode(0, triCount);

  const bvhStack = new Int32Array(64);
  const queryUnsignedDist = (px: number, py: number, pz: number): number => {
    let bestSq = Infinity;
    let sp = 0;
    bvhStack[sp++] = 0;

    while (sp > 0) {
      const node = nodes[bvhStack[--sp]!]!;
      const boxSq = pointAabbDistanceSq(px, py, pz, node.minX, node.minY, node.minZ, node.maxX, node.maxY, node.maxZ);
      if (boxSq >= bestSq) continue;

      if (node.left < 0) {
        const start = -node.left - 1;
        const end = start + node.right;
        for (let i = start; i < end; i++) {
          const o9 = triOrder[i]! * 9;
          const dSq = pointTriangleDistanceSq(
            px, py, pz,
            triData[o9]!, triData[o9 + 1]!, triData[o9 + 2]!,
            triData[o9 + 3]!, triData[o9 + 4]!, triData[o9 + 5]!,
            triData[o9 + 6]!, triData[o9 + 7]!, triData[o9 + 8]!
          );
          if (dSq < bestSq) bestSq = dSq;
        }
      } else {
        const lNode = nodes[node.left]!;
        const rNode = nodes[node.right]!;
        const dl = pointAabbDistanceSq(px, py, pz, lNode.minX, lNode.minY, lNode.minZ, lNode.maxX, lNode.maxY, lNode.maxZ);
        const dr = pointAabbDistanceSq(px, py, pz, rNode.minX, rNode.minY, rNode.minZ, rNode.maxX, rNode.maxY, rNode.maxZ);
        if (dl < dr) {
          if (dr < bestSq) bvhStack[sp++] = node.right;
          if (dl < bestSq) bvhStack[sp++] = node.left;
        } else {
          if (dl < bestSq) bvhStack[sp++] = node.left;
          if (dr < bestSq) bvhStack[sp++] = node.right;
        }
      }
    }
    return Math.sqrt(bestSq);
  };

  // Collect exact +X ray hits for a single (py, pz) line via BVH traversal
  const rayHits: number[] = [];
  const collectXRayHits = (ry: number, rz: number): void => {
    rayHits.length = 0;
    let sp = 0;
    bvhStack[sp++] = 0;
    while (sp > 0) {
      const node = nodes[bvhStack[--sp]!]!;
      if (ry < node.minY || ry > node.maxY || rz < node.minZ || rz > node.maxZ) continue;
      if (node.left < 0) {
        const start = -node.left - 1;
        const end = start + node.right;
        for (let i = start; i < end; i++) {
          const o9 = triOrder[i]! * 9;
          const ax = triData[o9]!, ay = triData[o9 + 1]!, az = triData[o9 + 2]!;
          const bx = triData[o9 + 3]!, by = triData[o9 + 4]!, bz = triData[o9 + 5]!;
          const cx = triData[o9 + 6]!, cy = triData[o9 + 7]!, cz = triData[o9 + 8]!;
          // 2D barycentric intersection in YZ plane for ray along +X
          const e1y = by - ay, e1z = bz - az;
          const e2y = cy - ay, e2z = cz - az;
          const det = e1y * e2z - e1z * e2y;
          if (Math.abs(det) < 1e-12) continue;
          const invDet = 1 / det;
          const py0 = ry - ay, pz0 = rz - az;
          const u = (py0 * e2z - pz0 * e2y) * invDet;
          if (u < 0 || u > 1) continue;
          const v = (e1y * pz0 - e1z * py0) * invDet;
          if (v < 0 || u + v > 1) continue;
          const xHit = ax + u * (bx - ax) + v * (cx - ax);
          rayHits.push(xHit);
        }
      } else {
        bvhStack[sp++] = node.left;
        bvhStack[sp++] = node.right;
      }
    }
    rayHits.sort((a, b) => a - b);
  };

  // Three deterministic irrational-scale jitter offsets for robust majority-vote inside/outside parity
  const jitters: readonly (readonly [number, number])[] = [
    [-1.317e-5 * maxExt, 2.731e-5 * maxExt],
    [1.973e-5 * maxExt, -1.139e-5 * maxExt],
    [0.419e-5 * maxExt, 3.173e-5 * maxExt]
  ];

  const totalVoxels = resolution * resolution * resolution;
  const distances = new Float32Array(totalVoxels);
  const insideVotes = new Uint8Array(resolution);

  const vsX = voxelSize[0], vsY = voxelSize[1], vsZ = voxelSize[2];
  const ox = boundsMin[0] + vsX * 0.5;
  const oy = boundsMin[1] + vsY * 0.5;
  const oz = boundsMin[2] + vsZ * 0.5;

  for (let iz = 0; iz < resolution; iz++) {
    const pz = oz + iz * vsZ;
    const zBase = iz * resolution * resolution;
    for (let iy = 0; iy < resolution; iy++) {
      const py = oy + iy * vsY;
      const rowBase = zBase + iy * resolution;
      insideVotes.fill(0);

      // Compute exact row parity only when within the mesh YZ AABB
      if (py >= minY - 1e-4 && py <= maxY + 1e-4 && pz >= minZ - 1e-4 && pz <= maxZ + 1e-4) {
        for (let j = 0; j < 3; j++) {
          const [jy, jz] = jitters[j]!;
          collectXRayHits(py + jy, pz + jz);
          let hitIdx = 0;
          let inside = false;
          for (let ix = 0; ix < resolution; ix++) {
            const px = ox + ix * vsX;
            while (hitIdx < rayHits.length && rayHits[hitIdx]! < px) {
              inside = !inside;
              hitIdx++;
            }
            if (inside) insideVotes[ix] = insideVotes[ix]! + 1;
          }
        }
      }

      for (let ix = 0; ix < resolution; ix++) {
        const px = ox + ix * vsX;
        const unsignedDist = queryUnsignedDist(px, py, pz);
        const sign = insideVotes[ix]! >= 2 ? -1 : 1;
        distances[rowBase + ix] = sign * unsignedDist;
      }
    }
  }

  // Precompute central-difference unit gradients for GPU `rgba16float` upload
  const gradients = new Float32Array(totalVoxels * 3);
  const sy = resolution;
  const sz = resolution * resolution;
  const inv2X = 0.5 / vsX;
  const inv2Y = 0.5 / vsY;
  const inv2Z = 0.5 / vsZ;

  for (let iz = 0; iz < resolution; iz++) {
    const zm = Math.max(0, iz - 1);
    const zp = Math.min(resolution - 1, iz + 1);
    for (let iy = 0; iy < resolution; iy++) {
      const ym = Math.max(0, iy - 1);
      const yp = Math.min(resolution - 1, iy + 1);
      for (let ix = 0; ix < resolution; ix++) {
        const xm = Math.max(0, ix - 1);
        const xp = Math.min(resolution - 1, ix + 1);
        const gx = (distances[xp + iy * sy + iz * sz]! - distances[xm + iy * sy + iz * sz]!) * inv2X;
        const gy = (distances[ix + yp * sy + iz * sz]! - distances[ix + ym * sy + iz * sz]!) * inv2Y;
        const gz = (distances[ix + iy * sy + zp * sz]! - distances[ix + iy * sy + zm * sz]!) * inv2Z;
        const len = Math.hypot(gx, gy, gz);
        const out = (ix + iy * sy + iz * sz) * 3;
        if (len > 1e-8) {
          gradients[out] = gx / len;
          gradients[out + 1] = gy / len;
          gradients[out + 2] = gz / len;
        } else {
          gradients[out] = 0;
          gradients[out + 1] = 1;
          gradients[out + 2] = 0;
        }
      }
    }
  }

  const volume: SdfVolume3D = {
    resolution,
    boundsMin,
    boundsMax,
    voxelSize,
    distances,
    gradients,
    triangleCount: triCount,
    sample: (p) => sampleSdf3D(volume, p),
    sampleGradient: (p) => sampleSdfGradient3D(volume, p),
    toRgba16Float: () => packSdfToRgba16Float(volume)
  };
  return volume;
}

/** Pack a `32³` or `64³` `SdfVolume3D` into GPU `rgba16float` texel data (`[gx, gy, gz, d]`). */
export function packSdfToRgba16Float(volume: SdfVolume3D): Uint16Array {
  const n = volume.distances.length;
  const out = new Uint16Array(n * 4);
  const d = volume.distances;
  const g = volume.gradients;
  for (let i = 0; i < n; i++) {
    const o4 = i * 4;
    const o3 = i * 3;
    out[o4] = packFloat16(g[o3]!);
    out[o4 + 1] = packFloat16(g[o3 + 1]!);
    out[o4 + 2] = packFloat16(g[o3 + 2]!);
    out[o4 + 3] = packFloat16(d[i]!);
  }
  return out;
}

/* ========================================================================= */
/* 3. Native WebGPU WGSL Compute Shaders (`NEURAL_DEFORMABLE_WGSL`)          */
/* ========================================================================= */

/** FP16 weights per multigrid level in the weight bank (level `l` starts at FP16 index `l * NEURAL_LEVEL_STRIDE`). */
const NEURAL_LEVEL_STRIDE = Math.floor(NEURAL_MULTIGRID_WEIGHT_COUNT / 3);

/**
 * Native WebGPU WGSL for the 26.8 KB FP16 3-level multigrid V-cycle deformable solver (softbody
 * Stable Neo-Hookean tetrahedra, Cosserat hair rods, anisotropic tearing cloth) with ground and
 * 3D SDF collider contact and two-way rigid coupling. It is the GPU twin of the CPU reference in
 * `NeuralDeformableSolver`: one `step()` encodes, per substep, `predict_and_vcycle_fine` (phase 0:
 * external forces + prediction + fine residual), then `vCycles` x (fine residual again (phase 1,
 * from the second cycle on), `multigrid_restrict`, `multigrid_coarse_neural_solve`,
 * `multigrid_prolongate`, then `solve_constraints_and_sdf_contact` once per edge graph color
 * (phase 1), once per tet graph color (phase 2, softbody) or once over all strands (phase 3,
 * hairRods)), then `solve_constraints_and_sdf_contact` phase 0 (ground + SDF contact, coupling
 * accumulation, velocity derivation, commit).
 *
 * Differences from the CPU reference: edges and tets are solved per graph color (Jacobi across a
 * color, Gauss-Seidel across colors) instead of in array order; SDF distances/gradients are read
 * from `rgba16float` texels (binary16 precision) with the same texel-centre trilinear math and
 * exterior extension as `sampleSdf3D` / `sampleSdfGradient3D`; and the two-way coupling impulse
 * is accumulated per vertex (no float atomics) and summed on the CPU at readback.
 *
 * Bindings (group 0): 0 uniform `DeformableParams` (one 256-byte slot per pass family), 1-6
 * read_write storage (vertices, multigrid levels, edges, rod frames, per-vertex coupling
 * accumulators, atomic stats), 7 read-only storage (weights, color groups, tets, strands, rod rest
 * data, collider records), 8 `texture_3d<f32>` (`rgba16float` SDF colliders stacked along z,
 * read with `textureLoad`, no sampler).
 */
export const NEURAL_DEFORMABLE_WGSL = /* wgsl */ `
const LEVEL_OFFSET_MID: u32 = ${NEURAL_LEVEL_STRIDE}u;
const LEVEL_OFFSET_COARSE: u32 = ${NEURAL_LEVEL_STRIDE * 2}u;

// stats[] words (reset after every readback copy)
const STAT_MAX_STRAIN: u32 = 0u;   // atomicMax of bitcast<u32>(strain) (strain >= 0)
const STAT_MIN_VOLUME: u32 = 1u;   // atomicMin of orderable_key(det F); reset to 0xffffffff
const STAT_CLOCK_TIME: u32 = 2u;   // bitcast<u32>(time) of the substep being solved
const STAT_CLOCK_STEP: u32 = 3u;   // step() index of the substep being solved

// solve_constraints_and_sdf_contact sub-passes (params.phase)
const PASS_CONTACT: u32 = 0u; // default case
const PASS_EDGE_COLOR: u32 = 1u;
const PASS_TET_COLOR: u32 = 2u;
const PASS_RODS: u32 = 3u;

const MODE_SOFTBODY: u32 = 0u;
const MODE_HAIR_RODS: u32 = 1u;
const MODE_TEARING_CLOTH: u32 = 2u;

struct DeformableParams {
  dt: f32,
  invDt: f32,
  damping: f32,          // per-substep damping = damping^(1 / substeps)
  dragScale: f32,        // tearingCloth: max(0.85, 1 - drag * dt), else 1
  gravity: vec4<f32>,
  wind: vec4<f32>,
  contactMargin: f32,
  groundY: f32,
  tearThreshold: f32,
  time: f32,             // solver time at the end of this substep (phase 0 slots)
  alphaDeviatoric: f32,
  alphaHydrostatic: f32,
  gamma: f32,
  bendAlpha: f32,
  twistAlpha: f32,
  vertexCount: u32,
  midCount: u32,
  coarseCount: u32,
  mode: u32,             // 0 = softbody, 1 = hairRods, 2 = tearingCloth
  phase: u32,            // predict_and_vcycle_fine: 0 = predict + residual, 1 = residual; solve pass: PASS_*
  colorOffset: u32,      // absolute word offset of this color group in staticData
  colorCount: u32,
  colliderCount: u32,
  strandCount: u32,
  stepIndex: u32,
  worldColliderCount: u32,
  tetSection: u32,
  strandSection: u32,
  rodRestSection: u32,
  colliderSection: u32,
  _pad1: u32,
  _pad2: u32,
  _pad3: u32,
  _pad4: u32,
  // 3 per collider: (centre, shape: 0 sphere, 1 box, 2 capsule), rotation, dimensions
  worldColliders: array<vec4<f32>, ${ND_WORLD_COLLIDER_VEC4S}>,
};

struct VertexState {
  pos: vec4<f32>,       // xyz = position, w = inverse mass (0 = pinned)
  vel: vec4<f32>,       // xyz = velocity
  pred: vec4<f32>,      // xyz = predicted position
  residual: vec4<f32>,  // xyz = fine-level V-cycle residual
};

struct EdgeConstraint {
  a: u32,
  b: u32,
  restLen: f32,
  stiffness: f32,
  kind: u32,            // 0 = warp, 1 = weft, 2 = shear, 3 = bend, 4 = structural
  torn: u32,
  lastStrain: f32,
  tearTime: f32,
  tearX: f32,
  tearY: f32,
  tearZ: f32,
  tearStep: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  _pad3: u32,
};

struct SdfCollider {
  bmin: vec3<f32>,
  bmax: vec3<f32>,
  voxel: vec3<f32>,
  center: vec3<f32>,
  res: i32,
  zOffset: i32,
};

@group(0) @binding(0) var<uniform> params: DeformableParams;
@group(0) @binding(1) var<storage, read_write> vertices: array<VertexState>;
// [0, midCount) = mid level (xyz residual, w = member count); [midCount, midCount + coarseCount) = coarse level
@group(0) @binding(2) var<storage, read_write> levels: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> edges: array<EdgeConstraint>;
@group(0) @binding(4) var<storage, read_write> rodFrames: array<vec4<f32>>;
// 2 per vertex: [2i] = (linear impulse xyz, SDF contact count), [2i + 1] = (angular impulse xyz, 0)
@group(0) @binding(5) var<storage, read_write> coupling: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read_write> stats: array<atomic<u32>, 8>;
// FP16 weights, color index groups, tets, strands, rod rest data, collider records
@group(0) @binding(7) var<storage, read> staticData: array<u32>;
// All SDF colliders stacked along z: [gx, gy, gz, distance]
@group(0) @binding(8) var sdfVolume: texture_3d<f32>;

fn load_fp16_weight(idx: u32) -> f32 {
  let word = staticData[idx >> 1u];
  let pair = unpack2x16float(word);
  if ((idx & 1u) == 0u) {
    return pair.x;
  }
  return pair.y;
}

fn static_f32(idx: u32) -> f32 {
  return bitcast<f32>(staticData[idx]);
}

fn mid_of(i: u32) -> u32 {
  return min(params.midCount - 1u, i >> 2u);
}

fn coarse_of(i: u32) -> u32 {
  return min(params.coarseCount - 1u, i >> 4u);
}

/// Monotonic u32 key for any f32 so atomicMin/atomicMax order floats correctly.
fn orderable_key(x: f32) -> u32 {
  let b = bitcast<u32>(x);
  if ((b & 0x80000000u) != 0u) {
    return ~b;
  }
  return b | 0x80000000u;
}

fn normalize_quat(q: vec4<f32>) -> vec4<f32> {
  let len = length(q);
  if (len > 1e-9) {
    return q / len;
  }
  return vec4<f32>(0.0, 0.0, 0.0, 1.0);
}

/* ---------------------------- V-cycle (multigrid) ---------------------------- */

@compute @workgroup_size(64)
fn predict_and_vcycle_fine(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (params.phase == 0u && i == 0u) {
    atomicStore(&stats[STAT_CLOCK_TIME], bitcast<u32>(params.time));
    atomicStore(&stats[STAT_CLOCK_STEP], params.stepIndex);
  }
  if (i >= params.vertexCount) {
    return;
  }
  var v = vertices[i];
  let w = v.pos.w;
  if (params.phase == 0u) {
    if (w <= 0.0) {
      v.pred = vec4<f32>(v.pos.xyz, 0.0);
      v.vel = vec4<f32>(0.0);
      vertices[i] = v;
      return;
    }
    let vel = (v.vel.xyz + (params.gravity.xyz + params.wind.xyz * w) * params.dt) * params.damping * params.dragScale;
    v.vel = vec4<f32>(vel, 0.0);
    v.pred = vec4<f32>(v.pos.xyz + vel * params.dt, 0.0);
  } else if (w <= 0.0) {
    return;
  }
  v.residual = vec4<f32>((v.pred.xyz - v.pos.xyz) * load_fp16_weight(0u), 0.0);
  vertices[i] = v;
}

@compute @workgroup_size(64)
fn multigrid_restrict(@builtin(global_invocation_id) gid: vec3<u32>) {
  let m = gid.x;
  if (m >= params.midCount) {
    return;
  }
  let start = m * 4u;
  var stop = min(params.vertexCount, start + 4u);
  if (m + 1u == params.midCount) {
    stop = params.vertexCount;
  }
  var sum = vec3<f32>(0.0);
  var count: f32 = 0.0;
  for (var i: u32 = start; i < stop; i = i + 1u) {
    let v = vertices[i];
    if (v.pos.w > 0.0) {
      sum = sum + v.residual.xyz;
      count = count + 1.0;
    }
  }
  var r = vec3<f32>(0.0);
  if (count > 0.0) {
    r = sum * (load_fp16_weight(LEVEL_OFFSET_MID) / count);
  }
  levels[m] = vec4<f32>(r, count);
}

@compute @workgroup_size(64)
fn multigrid_coarse_neural_solve(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  if (c >= params.coarseCount) {
    return;
  }
  let stride = max(1u, (params.midCount + params.coarseCount - 1u) / params.coarseCount);
  let start = c * stride;
  var stop = min(params.midCount, start + stride);
  if (c + 1u == params.coarseCount) {
    stop = params.midCount;
  }
  var sum = vec3<f32>(0.0);
  var count: f32 = 0.0;
  for (var m: u32 = start; m < stop; m = m + 1u) {
    let mv = levels[m];
    if (mv.w > 0.0) {
      sum = sum + mv.xyz;
      count = count + 1.0;
    }
  }
  var r = vec3<f32>(0.0);
  if (count > 0.0) {
    r = sum * ((load_fp16_weight(LEVEL_OFFSET_COARSE) * 0.12) / count);
  }
  levels[params.midCount + c] = vec4<f32>(r, count);
}

@compute @workgroup_size(64)
fn multigrid_prolongate(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.vertexCount) {
    return;
  }
  var v = vertices[i];
  if (v.pos.w <= 0.0) {
    return;
  }
  let mid = levels[mid_of(i)].xyz;
  let coarse = levels[params.midCount + coarse_of(i)].xyz;
  let corr = (mid - v.residual.xyz) * 0.04 + coarse * 0.02;
  v.pred = vec4<f32>(v.pred.xyz + corr, 0.0);
  vertices[i] = v;
}

/* ------------------------ Edge constraints + tearing ------------------------ */

fn solve_edge(k: u32) {
  if (k >= params.colorCount) {
    return;
  }
  let e = staticData[params.colorOffset + k];
  var edge = edges[e];
  if (edge.torn != 0u) {
    return;
  }
  let wA = vertices[edge.a].pos.w;
  let wB = vertices[edge.b].pos.w;
  let wSum = wA + wB;
  if (wSum <= 0.0) {
    return;
  }
  let pa = vertices[edge.a].pred.xyz;
  let pb = vertices[edge.b].pred.xyz;
  let d = pb - pa;
  let len = length(d);
  if (len < 1e-8) {
    return;
  }
  let strain = max(0.0, (len - edge.restLen) / edge.restLen);
  edge.lastStrain = strain;
  atomicMax(&stats[STAT_MAX_STRAIN], bitcast<u32>(strain));

  if (params.mode == MODE_TEARING_CLOTH && edge.kind <= 2u && strain > params.tearThreshold) {
    let mid = (pa + pb) * 0.5;
    edge.torn = 1u;
    edge.tearTime = bitcast<f32>(atomicLoad(&stats[STAT_CLOCK_TIME]));
    edge.tearStep = atomicLoad(&stats[STAT_CLOCK_STEP]);
    edge.tearX = mid.x;
    edge.tearY = mid.y;
    edge.tearZ = mid.z;
    edges[e] = edge;
    return;
  }

  let diff = ((len - edge.restLen) / len) * edge.stiffness;
  let corrA = diff * (wA / wSum);
  let corrB = diff * (wB / wSum);
  vertices[edge.a].pred = vec4<f32>(pa + d * corrA, 0.0);
  vertices[edge.b].pred = vec4<f32>(pb - d * corrB, 0.0);
  edges[e] = edge;
}

/* ---------------------- Stable Neo-Hookean tetrahedra ---------------------- */

fn solve_tet(k: u32) {
  if (k >= params.colorCount) {
    return;
  }
  let t = staticData[params.colorOffset + k];
  let base = params.tetSection + t * 16u;
  let i0 = staticData[base];
  let i1 = staticData[base + 1u];
  let i2 = staticData[base + 2u];
  let i3 = staticData[base + 3u];
  // Row-major Dm^{-1}: dr0 = row 0, dr1 = row 1, dr2 = row 2
  let dr0 = vec3<f32>(static_f32(base + 4u), static_f32(base + 5u), static_f32(base + 6u));
  let dr1 = vec3<f32>(static_f32(base + 7u), static_f32(base + 8u), static_f32(base + 9u));
  let dr2 = vec3<f32>(static_f32(base + 10u), static_f32(base + 11u), static_f32(base + 12u));
  let restVol = static_f32(base + 13u);

  let w0 = vertices[i0].pos.w;
  let w1 = vertices[i1].pos.w;
  let w2 = vertices[i2].pos.w;
  let w3 = vertices[i3].pos.w;
  if (w0 + w1 + w2 + w3 <= 0.0) {
    return;
  }

  var p0 = vertices[i0].pred.xyz;
  var p1 = vertices[i1].pred.xyz;
  var p2 = vertices[i2].pred.xyz;
  var p3 = vertices[i3].pred.xyz;
  let c1 = p1 - p0;
  let c2 = p2 - p0;
  let c3 = p3 - p0;

  // F = Ds * Dm^{-1}; fRowR = c1[R] * dr0 + c2[R] * dr1 + c3[R] * dr2
  let fr0 = c1.x * dr0 + c2.x * dr1 + c3.x * dr2;
  let fr1 = c1.y * dr0 + c2.y * dr1 + c3.y * dr2;
  let fr2 = c1.z * dr0 + c2.z * dr1 + c3.z * dr2;
  let f00 = fr0.x; let f01 = fr0.y; let f02 = fr0.z;
  let f10 = fr1.x; let f11 = fr1.y; let f12 = fr1.z;
  let f20 = fr2.x; let f21 = fr2.y; let f22 = fr2.z;

  let detF = f00 * (f11 * f22 - f12 * f21) - f01 * (f10 * f22 - f12 * f20) + f02 * (f10 * f21 - f11 * f20);
  atomicMin(&stats[STAT_MIN_VOLUME], orderable_key(detF));

  let invDt2 = params.invDt * params.invDt;
  let vol = max(1e-6, restVol);

  // 1. Hydrostatic constraint C_H = det(F) - gamma; cofactor rows of F
  let cH = detF - params.gamma;
  let ph0 = vec3<f32>(f11 * f22 - f12 * f21, f21 * f02 - f22 * f01, f01 * f12 - f02 * f11);
  let ph1 = vec3<f32>(f12 * f20 - f10 * f22, f22 * f00 - f20 * f02, f02 * f10 - f00 * f12);
  let ph2 = vec3<f32>(f10 * f21 - f11 * f20, f20 * f01 - f21 * f00, f00 * f11 - f01 * f10);
  let g1 = vec3<f32>(dot(ph0, dr0), dot(ph1, dr0), dot(ph2, dr0));
  let g2 = vec3<f32>(dot(ph0, dr1), dot(ph1, dr1), dot(ph2, dr1));
  let g3 = vec3<f32>(dot(ph0, dr2), dot(ph1, dr2), dot(ph2, dr2));
  let g0 = -(g1 + g2 + g3);
  let denomH = w0 * dot(g0, g0) + w1 * dot(g1, g1) + w2 * dot(g2, g2) + w3 * dot(g3, g3)
    + (params.alphaHydrostatic / vol) * invDt2;
  if (denomH > 1e-10) {
    let lamH = -cH / denomH;
    p0 = p0 + w0 * lamH * g0;
    p1 = p1 + w1 * lamH * g1;
    p2 = p2 + w2 * lamH * g2;
    p3 = p3 + w3 * lamH * g3;
  }

  // 2. Deviatoric constraint C_D = |F|_F (gradients from the same F as the hydrostatic solve)
  let frobSq = dot(fr0, fr0) + dot(fr1, fr1) + dot(fr2, fr2);
  let cD = sqrt(max(1e-8, frobSq));
  let invCD = 1.0 / cD;
  let d1 = vec3<f32>(dot(fr0, dr0), dot(fr1, dr0), dot(fr2, dr0)) * invCD;
  let d2 = vec3<f32>(dot(fr0, dr1), dot(fr1, dr1), dot(fr2, dr1)) * invCD;
  let d3 = vec3<f32>(dot(fr0, dr2), dot(fr1, dr2), dot(fr2, dr2)) * invCD;
  let d0 = -(d1 + d2 + d3);
  let denomD = w0 * dot(d0, d0) + w1 * dot(d1, d1) + w2 * dot(d2, d2) + w3 * dot(d3, d3)
    + (params.alphaDeviatoric / vol) * invDt2;
  if (denomD > 1e-10) {
    let lamD = -cD / denomD;
    p0 = p0 + w0 * lamD * d0;
    p1 = p1 + w1 * lamD * d1;
    p2 = p2 + w2 * lamD * d2;
    p3 = p3 + w3 * lamD * d3;
  }

  vertices[i0].pred = vec4<f32>(p0, 0.0);
  vertices[i1].pred = vec4<f32>(p1, 0.0);
  vertices[i2].pred = vec4<f32>(p2, 0.0);
  vertices[i3].pred = vec4<f32>(p3, 0.0);
}

/* ------------------------ Cosserat hair rods (1 thread / strand) ------------------------ */

fn solve_rod_strand(s: u32) {
  if (s >= params.strandCount) {
    return;
  }
  let sb = params.strandSection + s * 4u;
  let startVertex = staticData[sb];
  let strandVerts = staticData[sb + 1u];
  let segBase = staticData[sb + 2u];
  if (strandVerts < 2u) {
    return;
  }
  let segs = strandVerts - 1u;

  // 1. Stretch-shear: align each frame's d3 axis with the segment tangent, feed back onto vertices
  for (var k: u32 = 0u; k < segs; k = k + 1u) {
    let ia = startVertex + k;
    let ib = ia + 1u;
    let pa = vertices[ia].pred.xyz;
    let pb = vertices[ib].pred.xyz;
    let t = pb - pa;
    let len = length(t);
    if (len < 1e-8) {
      continue;
    }
    let dir = t / len;
    let q = rodFrames[segBase + k];
    let d3 = vec3<f32>(
      -(2.0 * (q.x * q.y - q.w * q.z)),
      -(1.0 - 2.0 * (q.x * q.x + q.z * q.z)),
      -(2.0 * (q.y * q.z + q.w * q.x))
    );
    let c = cross(d3, dir);
    let cosA = clamp(dot(d3, dir), -1.0, 1.0);
    let cLen = length(c);
    if (cLen > 1e-7) {
      let halfAngle = 0.5 * atan2(cLen, cosA) * 0.5;
      let r = c * (sin(halfAngle) / cLen);
      let rw = cos(halfAngle);
      let nq = vec4<f32>(
        rw * q.x + r.x * q.w + r.y * q.z - r.z * q.y,
        rw * q.y - r.x * q.z + r.y * q.w + r.z * q.x,
        rw * q.z + r.x * q.y - r.y * q.x + r.z * q.w,
        rw * q.w - r.x * q.x - r.y * q.y - r.z * q.z
      );
      rodFrames[segBase + k] = normalize_quat(nq);
    }

    let wA = vertices[ia].pos.w;
    let wB = vertices[ib].pos.w;
    let wSum = wA + wB;
    if (wSum > 0.0) {
      let restL = static_f32(params.rodRestSection + (segBase + k) * 4u + 3u);
      let err = (t - d3 * restL) * 0.08;
      vertices[ia].pred = vec4<f32>(pa + err * (wA / wSum), 0.0);
      vertices[ib].pred = vec4<f32>(pb - err * (wB / wSum), 0.0);
    }
  }

  // 2. Darboux bend-twist relaxation between consecutive frames
  for (var k: u32 = 0u; k + 1u < segs; k = k + 1u) {
    let a = rodFrames[segBase + k];
    var b = rodFrames[segBase + k + 1u];
    if (dot(a, b) < 0.0) {
      b = -b;
    }
    let ox = a.w * b.x - a.x * b.w - a.y * b.z + a.z * b.y;
    let oy = a.w * b.y + a.x * b.z - a.y * b.w - a.z * b.x;
    let oz = a.w * b.z - a.x * b.y + a.y * b.x - a.z * b.w;
    let rb = params.rodRestSection + (segBase + k) * 4u;
    let dx = (ox - static_f32(rb)) * params.bendAlpha;
    let dy = (oy - static_f32(rb + 1u)) * params.twistAlpha;
    let dz = (oz - static_f32(rb + 2u)) * params.bendAlpha;
    rodFrames[segBase + k] = normalize_quat(vec4<f32>(
      a.x + 0.5 * (a.w * dx + a.y * dz - a.z * dy),
      a.y + 0.5 * (a.w * dy + a.z * dx - a.x * dz),
      a.z + 0.5 * (a.w * dz + a.x * dy - a.y * dx),
      a.w - 0.5 * (a.x * dx + a.y * dy + a.z * dz)
    ));
    rodFrames[segBase + k + 1u] = normalize_quat(vec4<f32>(
      b.x - 0.5 * (b.w * dx + b.y * dz - b.z * dy),
      b.y - 0.5 * (b.w * dy + b.z * dx - b.x * dz),
      b.z - 0.5 * (b.w * dz + b.x * dy - b.y * dx),
      b.w + 0.5 * (b.x * dx + b.y * dy + b.z * dz)
    ));
  }
}

/* --------------------- SDF sampling (mirrors sampleSdf3D / sampleSdfGradient3D) --------------------- */

fn load_collider(c: u32) -> SdfCollider {
  let b = params.colliderSection + c * 16u;
  var col: SdfCollider;
  col.bmin = vec3<f32>(static_f32(b), static_f32(b + 1u), static_f32(b + 2u));
  col.res = i32(staticData[b + 3u]);
  col.bmax = vec3<f32>(static_f32(b + 4u), static_f32(b + 5u), static_f32(b + 6u));
  col.zOffset = i32(staticData[b + 7u]);
  col.voxel = vec3<f32>(static_f32(b + 8u), static_f32(b + 9u), static_f32(b + 10u));
  col.center = vec3<f32>(static_f32(b + 12u), static_f32(b + 13u), static_f32(b + 14u));
  return col;
}

fn sdf_texel(col: SdfCollider, x: i32, y: i32, z: i32) -> vec4<f32> {
  return textureLoad(sdfVolume, vec3<i32>(x, y, col.zOffset + z), 0);
}

fn sdf_grid(col: SdfCollider, cp: vec3<f32>) -> vec3<f32> {
  return clamp((cp - col.bmin) / col.voxel - vec3<f32>(0.5), vec3<f32>(0.0), vec3<f32>(f32(col.res) - 1.00001));
}

fn sdf_distance(col: SdfCollider, p: vec3<f32>) -> f32 {
  let cp = clamp(p, col.bmin, col.bmax);
  let extDist = length(p - cp);
  let g = sdf_grid(col, cp);
  let f = floor(g);
  let i0 = vec3<i32>(f);
  let i1 = min(i0 + vec3<i32>(1), vec3<i32>(col.res - 1));
  let t = g - f;
  let c000 = sdf_texel(col, i0.x, i0.y, i0.z).w;
  let c100 = sdf_texel(col, i1.x, i0.y, i0.z).w;
  let c010 = sdf_texel(col, i0.x, i1.y, i0.z).w;
  let c110 = sdf_texel(col, i1.x, i1.y, i0.z).w;
  let c001 = sdf_texel(col, i0.x, i0.y, i1.z).w;
  let c101 = sdf_texel(col, i1.x, i0.y, i1.z).w;
  let c011 = sdf_texel(col, i0.x, i1.y, i1.z).w;
  let c111 = sdf_texel(col, i1.x, i1.y, i1.z).w;
  let c00 = c000 + (c100 - c000) * t.x;
  let c10 = c010 + (c110 - c010) * t.x;
  let c01 = c001 + (c101 - c001) * t.x;
  let c11 = c011 + (c111 - c011) * t.x;
  let c0 = c00 + (c10 - c00) * t.y;
  let c1 = c01 + (c11 - c01) * t.y;
  let interp = c0 + (c1 - c0) * t.z;
  if (extDist > 0.0) {
    return interp + extDist;
  }
  return interp;
}

fn sdf_normal(col: SdfCollider, p: vec3<f32>) -> vec3<f32> {
  let cp = clamp(p, col.bmin, col.bmax);
  let ext = p - cp;
  let extLen = length(ext);
  if (extLen > 1e-6) {
    return ext / extLen;
  }
  let g = sdf_grid(col, cp);
  let f = floor(g);
  let i0 = vec3<i32>(f);
  let i1 = min(i0 + vec3<i32>(1), vec3<i32>(col.res - 1));
  let t = g - f;
  let o = vec3<f32>(1.0) - t;
  let c000 = sdf_texel(col, i0.x, i0.y, i0.z).w;
  let c100 = sdf_texel(col, i1.x, i0.y, i0.z).w;
  let c010 = sdf_texel(col, i0.x, i1.y, i0.z).w;
  let c110 = sdf_texel(col, i1.x, i1.y, i0.z).w;
  let c001 = sdf_texel(col, i0.x, i0.y, i1.z).w;
  let c101 = sdf_texel(col, i1.x, i0.y, i1.z).w;
  let c011 = sdf_texel(col, i0.x, i1.y, i1.z).w;
  let c111 = sdf_texel(col, i1.x, i1.y, i1.z).w;
  let dx = ((c100 - c000) * o.y * o.z + (c110 - c010) * t.y * o.z + (c101 - c001) * o.y * t.z + (c111 - c011) * t.y * t.z) / col.voxel.x;
  let dy = ((c010 - c000) * o.x * o.z + (c110 - c100) * t.x * o.z + (c011 - c001) * o.x * t.z + (c111 - c101) * t.x * t.z) / col.voxel.y;
  let dz = ((c001 - c000) * o.x * o.y + (c101 - c100) * t.x * o.y + (c011 - c010) * o.x * t.y + (c111 - c110) * t.x * t.y) / col.voxel.z;
  let grad = vec3<f32>(dx, dy, dz);
  let len = length(grad);
  if (len > 1e-8) {
    return grad / len;
  }
  // Stored central-difference gradient at the nearest voxel (Math.round = floor(x + 0.5))
  let n = vec3<i32>(floor(g + vec3<f32>(0.5)));
  let stored = sdf_texel(col, n.x, n.y, n.z).xyz;
  let sLen = length(stored);
  if (sLen > 1e-8) {
    return stored / sLen;
  }
  return vec3<f32>(0.0, 1.0, 0.0);
}

/* ------------- Ground + SDF contact, two-way coupling, velocity derivation, commit ------------- */

fn rotate_by(q: vec4<f32>, v: vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

/// Outward normal (xyz, collider space) and signed distance (w) of point p in the collider's own frame.
fn world_collider_distance(shape: u32, dims: vec3<f32>, p: vec3<f32>) -> vec4<f32> {
  if (shape == 1u) {
    let q = abs(p) - dims;
    let s = select(vec3<f32>(-1.0), vec3<f32>(1.0), p >= vec3<f32>(0.0));
    let outside = max(q, vec3<f32>(0.0));
    let d = length(outside);
    if (d > 1e-7) {
      return vec4<f32>(s * outside / d, d);
    }
    if (q.x >= q.y && q.x >= q.z) { return vec4<f32>(s.x, 0.0, 0.0, q.x); }
    if (q.y >= q.z) { return vec4<f32>(0.0, s.y, 0.0, q.y); }
    return vec4<f32>(0.0, 0.0, s.z, q.z);
  }
  var axis = vec3<f32>(0.0);
  if (shape == 2u) {
    axis.y = clamp(p.y, -dims.y, dims.y);
  }
  let r = p - axis;
  let len = length(r);
  let n = select(vec3<f32>(0.0, 1.0, 0.0), r / max(len, 1e-7), len > 1e-7);
  return vec4<f32>(n, len - dims.x);
}

fn solve_contact(i: u32) {
  if (i >= params.vertexCount) {
    return;
  }
  var v = vertices[i];
  let w = v.pos.w;
  if (w <= 0.0) {
    return;
  }
  var p = v.pred.xyz;
  let mass = 1.0 / w;
  var lin = coupling[2u * i];
  var ang = coupling[2u * i + 1u];

  let floorY = params.groundY + params.contactMargin;
  if (p.y < floorY) {
    let pen = floorY - p.y;
    p.y = floorY;
    p.x = v.pos.x + (p.x - v.pos.x) * 0.85;
    p.z = v.pos.z + (p.z - v.pos.z) * 0.85;
    lin.y = lin.y - mass * pen * params.invDt;
  }

  for (var c: u32 = 0u; c < params.colliderCount; c = c + 1u) {
    let col = load_collider(c);
    let d = sdf_distance(col, p);
    if (d < params.contactMargin) {
      let n = sdf_normal(col, p);
      let pen = params.contactMargin - d;
      p = p + n * pen;
      let j = -n * (mass * pen * params.invDt);
      lin = vec4<f32>(lin.xyz + j, lin.w + 1.0);
      ang = vec4<f32>(ang.xyz + cross(p - col.center, j), 0.0);
    }
  }

  for (var c: u32 = 0u; c < params.worldColliderCount; c = c + 1u) {
    let centre = params.worldColliders[3u * c];
    let q = params.worldColliders[3u * c + 1u];
    let hit = world_collider_distance(u32(centre.w), params.worldColliders[3u * c + 2u].xyz, rotate_by(vec4<f32>(-q.xyz, q.w), p - centre.xyz));
    if (hit.w < params.contactMargin) {
      p = p + rotate_by(q, hit.xyz) * (params.contactMargin - hit.w);
      lin.w = lin.w + 1.0;
    }
  }

  var vel = (p - v.pos.xyz) * params.invDt;
  let speed = length(vel);
  if (speed > 45.0) {
    vel = vel * (45.0 / speed);
  }
  v.pos = vec4<f32>(p, w);
  v.vel = vec4<f32>(vel, 0.0);
  v.pred = vec4<f32>(p, 0.0);
  vertices[i] = v;
  coupling[2u * i] = lin;
  coupling[2u * i + 1u] = ang;
}

/// One entry point for every constraint sub-pass; params.phase is uniform per dispatch, so the
/// branch is uniform control flow. Edge and tet passes run one graph color per dispatch (no two
/// constraints of a color share a vertex), rods run one thread per strand, contact one per vertex.
@compute @workgroup_size(64)
fn solve_constraints_and_sdf_contact(@builtin(global_invocation_id) gid: vec3<u32>) {
  switch params.phase {
    case PASS_EDGE_COLOR: {
      solve_edge(gid.x);
    }
    case PASS_TET_COLOR: {
      solve_tet(gid.x);
    }
    case PASS_RODS: {
      solve_rod_strand(gid.x);
    }
    default: {
      solve_contact(gid.x);
    }
  }
}
`;

/* ========================================================================= */
/* 4. NeuralDeformableSolver — Softbody, Cosserat Hair Rods & Tearing Cloth  */
/* ========================================================================= */

/**
 * What a deformable simulates. `positions` + `indices` is any triangle mesh: `tearingCloth` weaves along its edges and
 * `softbody` fills it with elastic tetrahedra (or uses `tetrahedra`). Vertices at one point are welded, so a mesh with
 * split normals stays closed. Without `positions` the solver builds its own sheet (`gridCols` x `gridRows`), cube or
 * hair strands.
 */
export interface DeformableMeshInput {
  readonly positions?: Float32Array | readonly number[];
  readonly indices?: Uint16Array | Uint32Array | readonly number[];
  readonly uvs?: Float32Array | readonly number[];
  /** Four vertex indices per tetrahedron (`softbody`); without `indices` their outer faces are drawn. */
  readonly tetrahedra?: Uint32Array | readonly number[];
  readonly gridCols?: number;
  readonly gridRows?: number;
  readonly width?: number;
  readonly height?: number;
  readonly strandCount?: number;
  readonly segmentsPerStrand?: number;
  readonly strandLength?: number;
  readonly pinnedIndices?: readonly number[];
}

const AIR_DENSITY_KG_M3 = 1.2;

/** Most analytic colliders `NeuralDeformableSolver.setWorldColliders` accepts. */
export const ND_MAX_WORLD_COLLIDERS = 16;

/** A sphere, box or capsule (local Y axis) in the solver's space; see `NeuralDeformableSolver.setWorldColliders`. */
export interface DeformableWorldCollider {
  readonly shape: "sphere" | "box" | "capsule";
  readonly position: DeformableVec3;
  /** Quaternion xyzw. */
  readonly rotation: readonly [number, number, number, number];
  /** sphere: radius; box: half extents; capsule: radius, half height. */
  readonly dimensions: DeformableVec3;
}

interface WeldedMesh {
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: readonly number[];
  readonly pinned: ReadonlySet<number>;
  readonly tetrahedra?: readonly number[];
}

export interface NeuralDeformableOptions {
  readonly mode?: DeformableMode;
  readonly weave?: ClothWeavePreset;
  readonly tearThreshold?: number;
  readonly sdfColliders?: readonly SdfVolume3D[];
  readonly resolution?: SdfResolution;
  readonly gravity?: DeformableVec3;
  /** `tearingCloth`: air velocity in m/s, pushing each vertex in proportion to the cloth area it carries. Other modes: force per vertex in newtons. */
  readonly wind?: DeformableVec3;
  readonly substeps?: number;
  readonly vCycles?: number;
  readonly damping?: number;
  readonly youngsModulus?: number;
  readonly poissonsRatio?: number;
  readonly bendStiffness?: number;
  readonly twistStiffness?: number;
  readonly contactMargin?: number;
  readonly groundY?: number;
  readonly mesh?: DeformableMeshInput;
}

export interface ClothTearEvent {
  readonly step: number;
  readonly time: number;
  readonly edgeIndex: number;
  readonly vertexA: number;
  readonly vertexB: number;
  readonly edgeKind: "warp" | "weft" | "shear";
  readonly strain: number;
  readonly stressEnergy: number;
  readonly worldPosition: [number, number, number];
}

export interface TwoWayRigidCouplingImpulse {
  readonly linearImpulse: [number, number, number];
  readonly angularImpulse: [number, number, number];
  readonly contactCount: number;
}

export interface NeuralDeformableStepStats {
  readonly step: number;
  readonly time: number;
  readonly mode: DeformableMode;
  readonly backend: "webgpu" | "cpu";
  readonly vertexCount: number;
  readonly activeEdgeCount: number;
  readonly tornEdgeCount: number;
  readonly tornThisStep: number;
  readonly maxStrain: number;
  readonly sdfContactCount: number;
  readonly minTetVolumeRatio: number;
  readonly rigidCoupling: TwoWayRigidCouplingImpulse;
}

interface InternalEdge {
  readonly a: number;
  readonly b: number;
  readonly restLen: number;
  readonly stiffness: number;
  readonly kind: "warp" | "weft" | "shear" | "bend" | "structural";
  torn: boolean;
  lastStrain: number;
}

interface InternalTet {
  readonly i0: number;
  readonly i1: number;
  readonly i2: number;
  readonly i3: number;
  readonly restVol: number;
  // Column-major 3x3 inverse rest shape matrix Dm^{-1}
  readonly dmInv: Float32Array;
}

interface InternalRodStrand {
  readonly startVertex: number;
  readonly vertexCount: number;
  readonly segmentLengths: Float32Array;
  // Per-segment quaternion material frames [qx, qy, qz, qw]
  readonly frames: Float32Array;
  // Rest Darboux bend-twist vectors per adjacent pair
  readonly restDarboux: Float32Array;
}

function assertFiniteVec3(v: DeformableVec3, label: string): [number, number, number] {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite 3-element vector.`);
  }
  return [v[0], v[1], v[2]];
}

function invert3x3(m: readonly number[]): Float32Array | null {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!;
  const a10 = m[3]!, a11 = m[4]!, a12 = m[5]!;
  const a20 = m[6]!, a21 = m[7]!, a22 = m[8]!;
  const c00 = a11 * a22 - a12 * a21;
  const c01 = -(a10 * a22 - a12 * a20);
  const c02 = a10 * a21 - a11 * a20;
  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-10) return null;
  const inv = 1 / det;
  return new Float32Array([
    c00 * inv,
    -(a01 * a22 - a02 * a21) * inv,
    (a01 * a12 - a02 * a11) * inv,
    c01 * inv,
    (a00 * a22 - a02 * a20) * inv,
    -(a00 * a12 - a02 * a10) * inv,
    c02 * inv,
    -(a00 * a21 - a01 * a20) * inv,
    (a00 * a11 - a01 * a10) * inv
  ]);
}

function normalizeQuatSlice(arr: Float32Array, off: number): void {
  const x = arr[off]!, y = arr[off + 1]!, z = arr[off + 2]!, w = arr[off + 3]!;
  const len = Math.hypot(x, y, z, w);
  if (len > 1e-9) {
    const inv = 1 / len;
    arr[off] = x * inv;
    arr[off + 1] = y * inv;
    arr[off + 2] = z * inv;
    arr[off + 3] = w * inv;
  } else {
    arr[off] = 0; arr[off + 1] = 0; arr[off + 2] = 0; arr[off + 3] = 1;
  }
}

/* ------------------------- WebGPU path: layout constants & helpers ------------------------- */

/** Bytes of one `DeformableParams` uniform block (see `NEURAL_DEFORMABLE_WGSL`). */
const ND_PARAMS_BYTES = 160 + ND_WORLD_COLLIDER_VEC4S * 16;
/** Uniform slot stride; 256 is the WebGPU default `minUniformBufferOffsetAlignment`. */
const ND_PARAMS_SLOT_STRIDE = 1024;
const ND_VERTEX_FLOATS = 16;
const ND_EDGE_WORDS = 16;
const ND_TET_WORDS = 16;
const ND_STRAND_WORDS = 4;
const ND_ROD_REST_WORDS = 4;
const ND_COLLIDER_WORDS = 16;
const ND_STATS_WORDS = 8;
const ND_MAX_SUBSTEPS = 64;
/** WebGPU default `maxTextureDimension3D`; stacked SDF colliders must fit in this depth. */
const ND_MAX_TEXTURE_3D = 2048;
const ND_EDGE_KIND_CODES: Readonly<Record<InternalEdge["kind"], number>> = {
  warp: 0,
  weft: 1,
  shear: 2,
  bend: 3,
  structural: 4
};
const ND_ENTRY_POINTS = [
  "predict_and_vcycle_fine",
  "multigrid_restrict",
  "multigrid_coarse_neural_solve",
  "multigrid_prolongate",
  "solve_constraints_and_sdf_contact"
] as const;
/** `solve_constraints_and_sdf_contact` sub-passes (`DeformableParams.phase`). */
const ND_PASS_CONTACT = 0;
const ND_PASS_EDGE_COLOR = 1;
const ND_PASS_TET_COLOR = 2;
const ND_PASS_RODS = 3;
type NdEntryPoint = (typeof ND_ENTRY_POINTS)[number];

interface NdColorGroup {
  readonly offset: number;
  readonly count: number;
}

interface NdStaticLayout {
  readonly words: Uint32Array;
  readonly edgeColors: readonly NdColorGroup[];
  readonly tetColors: readonly NdColorGroup[];
  readonly tetSection: number;
  readonly strandSection: number;
  readonly rodRestSection: number;
  readonly colliderSection: number;
  readonly colliderCount: number;
}

interface NdGpuResources {
  readonly device: WebGpuComputeDeviceLike;
  readonly bindGroupLayout: unknown;
  readonly pipelines: Readonly<Record<NdEntryPoint, unknown>>;
  readonly vertexBuf: WebGpuComputeBufferLike;
  readonly levelBuf: WebGpuComputeBufferLike;
  readonly edgeBuf: WebGpuComputeBufferLike;
  readonly rodBuf: WebGpuComputeBufferLike;
  readonly couplingBuf: WebGpuComputeBufferLike;
  readonly statsBuf: WebGpuComputeBufferLike;
  readonly staging: WebGpuComputeBufferLike;
  readonly vertexBytes: number;
  readonly edgeBytes: number;
  readonly rodBytes: number;
  readonly couplingBytes: number;
  /** Staging section offsets (bytes); `-1` when the section is not read back in this mode. */
  readonly stagingCoupling: number;
  readonly stagingStats: number;
  readonly stagingEdges: number;
  readonly stagingRods: number;
  readonly stagingBytes: number;
  readonly vertexData: Float32Array;
  readonly edgeData: ArrayBuffer;
  readonly rodData: Float32Array;
  readonly couplingZero: Float32Array;
  readonly statsInit: Uint32Array;
  paramsBuf: WebGpuComputeBufferLike | null;
  paramsBytes: ArrayBuffer;
  paramsF32: Float32Array;
  paramsU32: Uint32Array;
  paramsSlotCapacity: number;
  staticBuf: WebGpuComputeBufferLike | null;
  sdfTexture: WebGpuComputeTextureLike | null;
  layout: NdStaticLayout | null;
  bindGroups: unknown[];
  validateNextSubmit: boolean;
}

function missingNeuralDeformableDeviceApis(device: WebGpuComputeDeviceLike | null | undefined): string[] {
  if (!device || typeof device !== "object") return ["a device object"];
  const missing: string[] = [];
  const required = [
    "createShaderModule",
    "createComputePipeline",
    "createBindGroupLayout",
    "createPipelineLayout",
    "createBindGroup",
    "createBuffer",
    "createTexture",
    "createCommandEncoder"
  ] as const;
  for (const name of required) {
    if (typeof (device as unknown as Record<string, unknown>)[name] !== "function") missing.push(name);
  }
  if (!device.queue || typeof device.queue.writeBuffer !== "function" || typeof device.queue.submit !== "function") {
    missing.push("queue.writeBuffer/queue.submit");
  } else if (typeof device.queue.writeTexture !== "function") {
    missing.push("queue.writeTexture");
  }
  return missing;
}

function ndDiscardErrorScope(device: WebGpuComputeDeviceLike): void {
  try {
    const popped = device.popErrorScope?.();
    if (popped && typeof popped.then === "function") popped.then(() => {}, () => {});
  } catch {
    // The scope stack is already unbalanced; nothing more to do.
  }
}

function ndDescribeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

/** Inverse of the WGSL `orderable_key` (monotonic u32 key of an f32). */
function ndDecodeOrderableKey(key: number): number {
  const bits = (key & 0x80000000) !== 0 ? (key ^ 0x80000000) >>> 0 : ~key >>> 0;
  u32Scratch[0] = bits;
  return f32Scratch[0]!;
}

/**
 * Greedy graph coloring of constraints (each a list of vertex indices) so that no two
 * constraints in one color share a vertex; each color can then be solved in parallel.
 */
function ndColorConstraints(count: number, vertexCount: number, verticesOf: (k: number, out: number[]) => void): number[][] {
  const used: Set<number>[] = [];
  for (let i = 0; i < vertexCount; i++) used.push(new Set());
  const groups: number[][] = [];
  const verts: number[] = [];
  for (let k = 0; k < count; k++) {
    verts.length = 0;
    verticesOf(k, verts);
    let color = 0;
    while (verts.some((v) => used[v]!.has(color))) color++;
    for (const v of verts) used[v]!.add(color);
    (groups[color] ??= []).push(k);
  }
  return groups;
}

/**
 * 3-level multigrid FP16 neural deformable solver supporting Neo-Hookean softbodies,
 * Cosserat hair rods, and tearing anisotropic cloth with 3D SDF Planar-DAT contact safety.
 */
export class NeuralDeformableSolver {
  readonly mode: DeformableMode;
  readonly weave: ClothWeavePreset;
  readonly tearThreshold: number;
  readonly resolution: SdfResolution;
  readonly weights: NeuralMultigridWeightPack;
  readonly wgsl = NEURAL_DEFORMABLE_WGSL;

  readonly positions: Float32Array;
  readonly restPositions: Float32Array;
  readonly velocities: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly invMasses: Float32Array;
  indices: Uint32Array;

  readonly tearEvents: ClothTearEvent[] = [];

  private readonly predicted: Float32Array;
  private readonly residuals: Float32Array;
  private readonly midClusterOf: Int32Array;
  private readonly coarseClusterOf: Int32Array;
  private readonly midResiduals: Float32Array;
  private readonly midCounts: Int32Array;
  private readonly coarseResiduals: Float32Array;
  private readonly coarseCounts: Int32Array;

  private readonly edges: InternalEdge[] = [];
  private readonly tets: InternalTet[] = [];
  private readonly strands: InternalRodStrand[] = [];
  private readonly triangleActive: Uint8Array;
  private readonly baseIndices: Uint32Array;
  private readonly triEdgeMap: Map<string, number[]> = new Map();

  private readonly gravity: [number, number, number];
  /** Force per vertex in newtons (the shaders and the CPU step multiply it by the inverse mass). */
  private readonly wind: [number, number, number];
  private substeps: number;
  private vCycles: number;
  private readonly damping: number;
  private readonly contactMargin: number;
  private readonly groundY: number;
  private readonly muLame: number;
  private readonly lambdaLame: number;
  private readonly bendStiffness: number;
  private readonly twistStiffness: number;

  private sdfColliders: SdfVolume3D[];
  private gpu: NdGpuResources | null = null;
  private _gpuFallbackReason: string | undefined = undefined;
  private _gpuReadbacksLanded = 0;
  private displayLayout: GpuDeformableDisplayLayout | null = null;
  private display: { readonly res: NdGpuResources; readonly pack: GpuDeformableDisplay } | null = null;
  private _gpuDisplayStep = -1;
  /** Bumped on every CPU-side state change; readbacks scheduled under an older value are dropped. */
  private worldColliders: readonly DeformableWorldCollider[] = [];
  private gpuGeneration = 0;
  /** CPU vertex/edge/rod state must be uploaded before the next GPU dispatch. */
  private gpuUploadDirty = true;
  /** Static data (colors, tets, strands, colliders), SDF texture and bind groups must be rebuilt. */
  private gpuLayoutDirty = true;
  /** SDF collider texture must be re-created and re-uploaded (implies `gpuLayoutDirty`). */
  private gpuSdfDirty = true;
  private gpuReadback: { readonly generation: number; readonly done: Promise<void> } | null = null;
  /** Edge / tet color groups, computed once (topology is static; torn edges are skipped in-shader). */
  private edgeColorGroups: number[][] | null = null;
  private tetColorGroups: number[][] | null = null;
  /** Results of landed readbacks, reported by the next `step()` (event-like fields are consumed once). */
  private gpuLanded = {
    tornThisStep: 0,
    sdfContactCount: 0,
    maxStrain: 0,
    minTetVolumeRatio: 1,
    linear: [0, 0, 0] as [number, number, number],
    angular: [0, 0, 0] as [number, number, number]
  };

  private stepCount = 0;
  private elapsed = 0;
  private tornEdgeCount = 0;
  private _activeTriangleCount = 0;

  constructor(options: NeuralDeformableOptions = {}) {
    const mode: DeformableMode = options.mode ?? "softbody";
    if (!DEFORMABLE_MODES.includes(mode)) {
      throw new RangeError(`NeuralDeformableSolver: unsupported mode "${String(mode)}"; expected ${DEFORMABLE_MODES.join(", ")}.`);
    }
    this.mode = mode;

    const weave: ClothWeavePreset = options.weave ?? "linen";
    if (!CLOTH_WEAVE_PRESETS.includes(weave)) {
      throw new RangeError(`NeuralDeformableSolver: unsupported weave "${String(weave)}"; expected ${CLOTH_WEAVE_PRESETS.join(", ")}.`);
    }
    this.weave = weave;
    const weaveMat = CLOTH_WEAVE_MATERIALS[weave];

    const tearThreshold = options.tearThreshold ?? weaveMat.defaultTearThreshold;
    if (!Number.isFinite(tearThreshold) || tearThreshold <= 0) {
      throw new RangeError(`NeuralDeformableSolver: tearThreshold must be positive and finite, received ${String(tearThreshold)}.`);
    }
    this.tearThreshold = tearThreshold;

    const resolution: SdfResolution = options.resolution ?? 32;
    if (resolution !== 32 && resolution !== 64) {
      throw new RangeError(`NeuralDeformableSolver: resolution must be 32 or 64, received ${String(resolution)}.`);
    }
    this.resolution = resolution;

    this.gravity = assertFiniteVec3(options.gravity ?? [0, -9.81, 0], "NeuralDeformableSolver.gravity");
    this.wind = assertFiniteVec3(options.wind ?? [0, 0, 0], "NeuralDeformableSolver.wind");

    const substeps = options.substeps ?? 4;
    if (!Number.isInteger(substeps) || substeps < 1 || substeps > 64) {
      throw new RangeError("NeuralDeformableSolver: substeps must be an integer in [1, 64].");
    }
    this.substeps = substeps;

    const vCycles = options.vCycles ?? 2;
    if (!Number.isInteger(vCycles) || vCycles < 1 || vCycles > 16) {
      throw new RangeError("NeuralDeformableSolver: vCycles must be an integer in [1, 16].");
    }
    this.vCycles = vCycles;

    const damping = options.damping ?? 0.992;
    if (!Number.isFinite(damping) || damping < 0 || damping > 1) {
      throw new RangeError("NeuralDeformableSolver: damping must be in [0, 1].");
    }
    this.damping = damping;

    const contactMargin = options.contactMargin ?? 0.02;
    if (!Number.isFinite(contactMargin) || contactMargin < 0) {
      throw new RangeError("NeuralDeformableSolver: contactMargin must be >= 0 and finite.");
    }
    this.contactMargin = contactMargin;

    const groundY = options.groundY ?? 0;
    if (!Number.isFinite(groundY)) {
      throw new RangeError("NeuralDeformableSolver: groundY must be finite.");
    }
    this.groundY = groundY;

    const youngs = options.youngsModulus ?? 8000;
    const nu = options.poissonsRatio ?? 0.38;
    if (!Number.isFinite(youngs) || youngs <= 0) {
      throw new RangeError("NeuralDeformableSolver: youngsModulus must be positive and finite.");
    }
    if (!Number.isFinite(nu) || nu <= -1 || nu >= 0.4995) {
      throw new RangeError("NeuralDeformableSolver: poissonsRatio must lie in (-1, 0.4995).");
    }
    this.muLame = youngs / (2 * (1 + nu));
    this.lambdaLame = (youngs * nu) / ((1 + nu) * (1 - 2 * nu));

    const bendStiffness = options.bendStiffness ?? 0.65;
    const twistStiffness = options.twistStiffness ?? 0.45;
    if (!Number.isFinite(bendStiffness) || bendStiffness < 0 || !Number.isFinite(twistStiffness) || twistStiffness < 0) {
      throw new RangeError("NeuralDeformableSolver: bendStiffness and twistStiffness must be non-negative and finite.");
    }
    this.bendStiffness = bendStiffness;
    this.twistStiffness = twistStiffness;

    this.sdfColliders = options.sdfColliders ? [...options.sdfColliders] : [];
    this.weights = createNeuralMultigridWeights(0x64013);

    // Construct mode-specific geometry & constraint topology
    const built = this.buildModeTopology(options.mesh);
    this.positions = built.positions;
    this.restPositions = built.positions.slice();
    this.velocities = new Float32Array(built.positions.length);
    this.normals = built.normals;
    this.uvs = built.uvs;
    this.invMasses = built.invMasses;
    this.baseIndices = built.indices;
    this.indices = built.indices.slice();

    if (mode === "tearingCloth") {
      // Drag of moving air on the cloth area one vertex carries: 1/2 rho |v| v A.
      let area = 0;
      for (let t = 0; t < this.baseIndices.length; t += 3) {
        const p = this.positions, a = this.baseIndices[t]! * 3, b = this.baseIndices[t + 1]! * 3, c = this.baseIndices[t + 2]! * 3;
        const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
        const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
        area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      }
      const drag = 0.5 * AIR_DENSITY_KG_M3 * Math.hypot(...this.wind) * area / this.vertexCount;
      this.wind = [this.wind[0] * drag, this.wind[1] * drag, this.wind[2] * drag];
    }

    const triCount = Math.floor(this.baseIndices.length / 3);
    this.triangleActive = new Uint8Array(triCount);
    this.triangleActive.fill(1);
    this._activeTriangleCount = triCount;

    // Index triangle-to-edge adjacency for clean tearing cloth mesh updates
    for (let t = 0; t < triCount; t++) {
      const i0 = this.baseIndices[t * 3]!;
      const i1 = this.baseIndices[t * 3 + 1]!;
      const i2 = this.baseIndices[t * 3 + 2]!;
      this.registerTriEdge(i0, i1, t);
      this.registerTriEdge(i1, i2, t);
      this.registerTriEdge(i2, i0, t);
    }

    // Pre-allocate 3-level multigrid V-cycle hierarchy buffers (zero per-step allocations)
    const vCount = this.vertexCount;
    this.predicted = new Float32Array(vCount * 3);
    this.residuals = new Float32Array(vCount * 3);
    const midCount = Math.max(1, Math.ceil(vCount / 4));
    const coarseCount = Math.max(1, Math.ceil(midCount / 4));
    this.midClusterOf = new Int32Array(vCount);
    this.coarseClusterOf = new Int32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      this.midClusterOf[i] = Math.min(midCount - 1, i >> 2);
      this.coarseClusterOf[i] = Math.min(coarseCount - 1, i >> 4);
    }
    this.midResiduals = new Float32Array(midCount * 3);
    this.midCounts = new Int32Array(midCount);
    this.coarseResiduals = new Float32Array(coarseCount * 3);
    this.coarseCounts = new Int32Array(coarseCount);

    this.recomputeNormals();
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get edgeCount(): number {
    return this.edges.length;
  }

  get activeEdgeCount(): number {
    return this.edges.length - this.tornEdgeCount;
  }

  get tornEdges(): number {
    return this.tornEdgeCount;
  }

  get activeTriangleCount(): number {
    return this._activeTriangleCount;
  }

  get tetrahedronCount(): number {
    return this.tets.length;
  }

  get strandCount(): number {
    return this.strands.length;
  }

  /**
   * `"webgpu"` only while the GPU path is live (device attached and no fallback has happened);
   * `"cpu"` otherwise, including after `detachWebGpuDevice()` or an automatic fallback.
   */
  get backend(): "webgpu" | "cpu" {
    return this.gpu !== null ? "webgpu" : "cpu";
  }

  get time(): number {
    return this.elapsed;
  }

  /**
   * Replace the SDF colliders. While a WebGPU device is attached this re-uploads the collider
   * texture and records on the next `step()` and discards any in-flight readback.
   */
  setSdfColliders(colliders: readonly SdfVolume3D[]): void {
    this.sdfColliders = [...colliders];
    this.gpuLayoutDirty = true;
    this.gpuSdfDirty = true;
    this.markCpuStateDirty();
  }

  /** Add one SDF collider; same GPU upload / readback-invalidation behaviour as `setSdfColliders`. */
  addSdfCollider(collider: SdfVolume3D): void {
    this.sdfColliders.push(collider);
    this.gpuLayoutDirty = true;
    this.gpuSdfDirty = true;
    this.markCpuStateDirty();
  }

  isPinned(vertexIndex: number): boolean {
    if (vertexIndex < 0 || vertexIndex >= this.vertexCount) {
      throw new RangeError(`NeuralDeformableSolver: vertexIndex ${vertexIndex} out of range [0, ${this.vertexCount}).`);
    }
    return this.invMasses[vertexIndex] === 0;
  }

  /**
   * Pin (inverse mass 0) or unpin (inverse mass `1 / mass`) a vertex. While a WebGPU device is
   * attached, the change is uploaded before the next dispatch and any in-flight readback is
   * discarded (see `markCpuStateDirty`).
   */
  setPinned(vertexIndex: number, pinned: boolean, mass = 1.0): void {
    if (vertexIndex < 0 || vertexIndex >= this.vertexCount) {
      throw new RangeError(`NeuralDeformableSolver: vertexIndex ${vertexIndex} out of range [0, ${this.vertexCount}).`);
    }
    if (!Number.isFinite(mass) || mass <= 0) {
      throw new RangeError("NeuralDeformableSolver: mass must be positive and finite.");
    }
    this.invMasses[vertexIndex] = pinned ? 0 : 1 / mass;
    this.markCpuStateDirty();
  }

  /**
   * Move a vertex directly (ideal for pinned anchors or scripted pulling). While a WebGPU device
   * is attached, the edit is uploaded before the next dispatch and any in-flight readback is
   * discarded (see `markCpuStateDirty`).
   */
  setVertexPosition(vertexIndex: number, position: DeformableVec3): void {
    if (vertexIndex < 0 || vertexIndex >= this.vertexCount) {
      throw new RangeError(`NeuralDeformableSolver: vertexIndex ${vertexIndex} out of range [0, ${this.vertexCount}).`);
    }
    const [x, y, z] = assertFiniteVec3(position, "setVertexPosition");
    const o = vertexIndex * 3;
    this.positions[o] = x;
    this.positions[o + 1] = y;
    this.positions[o + 2] = z;
    this.markCpuStateDirty();
  }

  /**
   * Apply an instantaneous velocity impulse to a single non-pinned vertex. While a WebGPU device
   * is attached, the impulse is uploaded before the next dispatch and any in-flight readback is
   * discarded (see `markCpuStateDirty`).
   */
  applyVertexImpulse(vertexIndex: number, impulse: DeformableVec3): void {
    if (vertexIndex < 0 || vertexIndex >= this.vertexCount) {
      throw new RangeError(`NeuralDeformableSolver: vertexIndex ${vertexIndex} out of range [0, ${this.vertexCount}).`);
    }
    const invM = this.invMasses[vertexIndex]!;
    if (invM <= 0) return;
    const [ix, iy, iz] = assertFiniteVec3(impulse, "applyVertexImpulse");
    const o = vertexIndex * 3;
    this.velocities[o] = this.velocities[o]! + ix * invM;
    this.velocities[o + 1] = this.velocities[o + 1]! + iy * invM;
    this.velocities[o + 2] = this.velocities[o + 2]! + iz * invM;
    this.markCpuStateDirty();
  }

  /** Return all Cosserat rod frame quaternions (`[qx, qy, qz, qw]` per segment) for inspection. */
  getRodFrames(): Float32Array[] {
    return this.strands.map((s) => s.frames.slice());
  }

  /** Inspect weave stiffness parameters active on the solver. */
  getWeaveProperties(): ClothWeaveMaterial {
    return CLOTH_WEAVE_MATERIALS[this.weave];
  }

  /**
   * `true` while a GPU -> CPU readback (vertices, coupling, stats, plus edges for tearingCloth and
   * rod frames for hairRods) is mapped asynchronously. Steps taken meanwhile still dispatch but do
   * not schedule another readback.
   */
  get gpuPendingReadback(): boolean {
    return this.gpuReadback !== null;
  }

  /**
   * Number of GPU readbacks that have landed in `positions`/`velocities`/`normals` since
   * construction. Code that edits vertex state from the CPU while attached (the engine's collision
   * projection) should do so only on frames where this advanced, then call `markCpuStateDirty()`;
   * editing every frame while a readback is in flight would discard every readback.
   */
  get gpuReadbacksLanded(): number {
    return this._gpuReadbacksLanded;
  }

  /**
   * Why the solver last left (or could not enter) the WebGPU path: missing device APIs, an
   * initialisation/encode/submit exception, a validation error, a failed readback, or device
   * loss. `undefined` while the GPU path is live, and after a successful `attachWebGpuDevice`.
   */
  get gpuFallbackReason(): string | undefined {
    return this._gpuFallbackReason;
  }

  /**
   * Analytic colliders every WebGPU substep pushes the vertices out of, in the solver's space (at most
   * `ND_MAX_WORLD_COLLIDERS`). They may move every frame. The CPU path ignores them: its caller edits the vertices.
   */
  setWorldColliders(colliders: readonly DeformableWorldCollider[]): void {
    if (colliders.length > ND_MAX_WORLD_COLLIDERS) throw new RangeError(`NeuralDeformableSolver.setWorldColliders takes at most ${ND_MAX_WORLD_COLLIDERS} colliders, received ${colliders.length}.`);
    this.worldColliders = colliders;
  }

  /** Current solver budget (`substeps` per `step()`, multigrid `vCycles` per substep); see `setSolverBudget`. */
  get solverBudget(): { readonly substeps: number; readonly vCycles: number } {
    return { substeps: this.substeps, vCycles: this.vCycles };
  }

  /**
   * Change the solver budget used by subsequent `step()` calls on either backend. `substeps` must
   * be an integer in [1, 64] (default 4), `vCycles` (multigrid V-cycles + constraint sweeps per
   * substep) an integer in [1, 16] (default 2). Omitted fields keep their current value. Lower
   * budgets trade stiffness and contact accuracy for time; the intended use is the CPU fallback
   * on WebGL2. On the WebGPU path a new `substeps` value rebuilds the uniform slots and bind
   * groups on the next `step()`.
   */
  setSolverBudget(budget: { readonly substeps?: number; readonly vCycles?: number }): void {
    const { substeps, vCycles } = budget ?? {};
    if (substeps !== undefined && (!Number.isInteger(substeps) || substeps < 1 || substeps > ND_MAX_SUBSTEPS)) {
      throw new RangeError(`NeuralDeformableSolver.setSolverBudget: substeps must be an integer in [1, ${ND_MAX_SUBSTEPS}], received ${String(substeps)}.`);
    }
    if (vCycles !== undefined && (!Number.isInteger(vCycles) || vCycles < 1 || vCycles > 16)) {
      throw new RangeError(`NeuralDeformableSolver.setSolverBudget: vCycles must be an integer in [1, 16], received ${String(vCycles)}.`);
    }
    if (substeps !== undefined && substeps !== this.substeps) {
      this.substeps = substeps;
      this.gpuLayoutDirty = true;
    }
    if (vCycles !== undefined) this.vCycles = vCycles;
  }

  /**
   * Attach a WebGPU compute device and move stepping onto the GPU.
   *
   * Creates an explicit bind group layout matching `NEURAL_DEFORMABLE_WGSL` (binding 0 uniform
   * params, 1-6 read_write storage, 7 read-only storage, 8 unfilterable-float 3D texture), an
   * explicit pipeline layout, the 5 compute pipelines, every storage buffer, the MAP_READ staging
   * buffer, the stacked SDF collider texture and one bind group per uniform slot, then uploads the
   * current CPU state (positions, velocities, inverse masses, edges, rod frames). Steady frames
   * allocate nothing.
   *
   * Returns `false` (and records `gpuFallbackReason`) when the device lacks an API the GPU path
   * needs (`createBindGroupLayout`, `createPipelineLayout`, `createBindGroup`, `createTexture`,
   * `queue.writeTexture`, buffer `mapAsync`/`getMappedRange`/`unmap`) or when creation throws;
   * the solver then keeps the CPU path. Attaching while a device is attached detaches the old
   * one first. If the device exposes `lost`, the solver falls back to the CPU when it resolves.
   */
  attachWebGpuDevice(device: WebGpuComputeDeviceLike): boolean {
    if (this.gpu) this.detachWebGpuDevice();
    const missing = missingNeuralDeformableDeviceApis(device);
    if (missing.length > 0) {
      this._gpuFallbackReason = `WebGPU device lacks ${missing.join(", ")}`;
      return false;
    }

    const useErrorScope = typeof device.pushErrorScope === "function" && typeof device.popErrorScope === "function";
    let res: NdGpuResources | null = null;
    let scopeOpen = false;
    const created: WebGpuComputeBufferLike[] = [];
    try {
      if (useErrorScope) {
        device.pushErrorScope!("validation");
        scopeOpen = true;
      }
      const shaderModule = device.createShaderModule({ label: "aura3d-neural-deformable-wgsl", code: NEURAL_DEFORMABLE_WGSL });
      const storageEntry = (binding: number) => ({ binding, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "storage" as const } });
      const bindGroupLayout = device.createBindGroupLayout!({
        label: "aura3d-deformable-bind-group-layout",
        entries: [
          { binding: 0, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "uniform", minBindingSize: ND_PARAMS_BYTES } },
          storageEntry(1),
          storageEntry(2),
          storageEntry(3),
          storageEntry(4),
          storageEntry(5),
          storageEntry(6),
          { binding: 7, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "read-only-storage" } },
          { binding: 8, visibility: GPU_SHADER_STAGE_COMPUTE, texture: { sampleType: "unfilterable-float", viewDimension: "3d" } }
        ]
      });
      const pipelineLayout = device.createPipelineLayout!({
        label: "aura3d-deformable-pipeline-layout",
        bindGroupLayouts: [bindGroupLayout]
      });
      const pipelines = {} as Record<NdEntryPoint, unknown>;
      for (const entryPoint of ND_ENTRY_POINTS) {
        pipelines[entryPoint] = device.createComputePipeline({
          label: `aura3d-deformable-${entryPoint}`,
          layout: pipelineLayout,
          compute: { module: shaderModule, entryPoint }
        });
      }

      const vCount = this.vertexCount;
      const levelCount = this.midCounts.length + this.coarseCounts.length;
      const segCount = this.totalRodSegments();
      const vertexBytes = vCount * ND_VERTEX_FLOATS * 4;
      const edgeBytes = Math.max(1, this.edges.length) * ND_EDGE_WORDS * 4;
      const rodBytes = Math.max(1, segCount) * 16;
      const couplingBytes = vCount * 32;
      const statsBytes = ND_STATS_WORDS * 4;
      const storageUsage = GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST | GPU_BUFFER_USAGE_COPY_SRC;
      const make = (label: string, size: number, usage: number) => {
        const buf = device.createBuffer({ label, size, usage });
        created.push(buf);
        return buf;
      };
      const vertexBuf = make("aura3d-deformable-vertices", vertexBytes, storageUsage);
      const levelBuf = make("aura3d-deformable-levels", levelCount * 16, GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST);
      const edgeBuf = make("aura3d-deformable-edges", edgeBytes, storageUsage);
      const rodBuf = make("aura3d-deformable-rod-frames", rodBytes, storageUsage);
      const couplingBuf = make("aura3d-deformable-coupling", couplingBytes, storageUsage);
      const statsBuf = make("aura3d-deformable-stats", statsBytes, storageUsage);

      // Staging layout: vertices | coupling | stats | edges (tearingCloth) | rod frames (hairRods)
      let cursor = vertexBytes;
      const stagingCoupling = cursor;
      cursor += couplingBytes;
      const stagingStats = cursor;
      cursor += statsBytes;
      const stagingEdges = this.mode === "tearingCloth" && this.edges.length > 0 ? cursor : -1;
      if (stagingEdges >= 0) cursor += edgeBytes;
      const stagingRods = this.mode === "hairRods" && segCount > 0 ? cursor : -1;
      if (stagingRods >= 0) cursor += rodBytes;
      const staging = make("aura3d-deformable-readback", cursor, GPU_BUFFER_USAGE_MAP_READ | GPU_BUFFER_USAGE_COPY_DST);
      if (typeof staging.mapAsync !== "function" || typeof staging.getMappedRange !== "function" || typeof staging.unmap !== "function") {
        throw new Error("MAP_READ staging buffer lacks mapAsync/getMappedRange/unmap");
      }

      const statsInit = new Uint32Array(ND_STATS_WORDS);
      f32Scratch[0] = 1; // minTetVolumeRatio starts at 1, like the CPU reference
      statsInit[1] = ((u32Scratch[0]! | 0x80000000) >>> 0);

      res = {
        device,
        bindGroupLayout,
        pipelines,
        vertexBuf,
        levelBuf,
        edgeBuf,
        rodBuf,
        couplingBuf,
        statsBuf,
        staging,
        vertexBytes,
        edgeBytes,
        rodBytes,
        couplingBytes,
        stagingCoupling,
        stagingStats,
        stagingEdges,
        stagingRods,
        stagingBytes: cursor,
        vertexData: new Float32Array(vCount * ND_VERTEX_FLOATS),
        edgeData: new ArrayBuffer(edgeBytes),
        rodData: new Float32Array(rodBytes / 4),
        couplingZero: new Float32Array(couplingBytes / 4),
        statsInit,
        paramsBuf: null,
        paramsBytes: new ArrayBuffer(0),
        paramsF32: new Float32Array(0),
        paramsU32: new Uint32Array(0),
        paramsSlotCapacity: 0,
        staticBuf: null,
        sdfTexture: null,
        layout: null,
        bindGroups: [],
        validateNextSubmit: true
      };
      this.gpu = res;
      this.gpuUploadDirty = true;
      this.gpuLayoutDirty = true;
      this.gpuSdfDirty = true;
      this.gpuGeneration++;
      this.gpuLanded.tornThisStep = 0;
      this.gpuLanded.sdfContactCount = 0;
      this.gpuLanded.maxStrain = 0;
      this.gpuLanded.minTetVolumeRatio = 1;
      this.gpuLanded.linear.fill(0);
      this.gpuLanded.angular.fill(0);
      this.prepareGpuResources(res);
      if (scopeOpen) {
        scopeOpen = false;
        this.watchGpuErrorScope(res, "pipeline creation");
      }
    } catch (error) {
      if (scopeOpen) ndDiscardErrorScope(device);
      if (res) this.releaseGpuResources(res);
      else for (const buf of created) buf.destroy?.();
      this.gpu = null;
      this._gpuFallbackReason = `WebGPU deformable initialisation failed: ${ndDescribeError(error)}`;
      return false;
    }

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
   * Detach the WebGPU device, destroy every GPU buffer and texture the solver created, and return
   * to the CPU path. The CPU state continues from the most recent readback that landed, so up to
   * one frame of GPU simulation that had not been read back yet is dropped. Does not set
   * `gpuFallbackReason`. Safe to call when no device is attached.
   */
  detachWebGpuDevice(): void {
    this.destroyDisplay();
    const res = this.gpu;
    this.gpu = null;
    if (res) this.releaseGpuResources(res);
    this.gpuUploadDirty = true;
    this.gpuLayoutDirty = true;
  }

  /**
   * Tell the solver that code outside it edited `positions`, `velocities` or `invMasses`
   * directly (for example the engine's Rapier collision projection).
   *
   * On the WebGPU path this re-uploads the CPU vertex, edge and rod state before the next
   * dispatch and discards any readback already in flight, so the stale GPU result cannot
   * overwrite the edit. Because the CPU state is the last landed readback, the upload rewinds the
   * GPU by the frames that had not been read back yet (normally one). Call it only on frames
   * where you changed state (see `gpuReadbacksLanded`). The solver's own mutators
   * (`setPinned`, `setVertexPosition`, `applyVertexImpulse`, `setSdfColliders`,
   * `addSdfCollider`) call it for you. On the CPU path it only bumps the state generation.
   */
  markCpuStateDirty(): void {
    this.gpuGeneration++;
    this.gpuUploadDirty = true;
  }

  /**
   * Resolves once no GPU readback is in flight (immediately on the CPU path). Never rejects.
   * Intended for tests and tools that need the landed GPU state before inspecting `positions`.
   */
  whenGpuIdle(): Promise<void> {
    return this.gpuReadback ? this.gpuReadback.done : Promise.resolve();
  }

  /* -------------------------------- WebGPU path -------------------------------- */

  private totalRodSegments(): number {
    let n = 0;
    for (const strand of this.strands) n += Math.max(0, strand.vertexCount - 1);
    return n;
  }

  /** Pack weights, color groups, tets, strands, rod rest data and collider records into one u32 array. */
  private buildStaticLayout(): NdStaticLayout {
    if (!this.edgeColorGroups) {
      this.edgeColorGroups = ndColorConstraints(this.edges.length, this.vertexCount, (k, out) => {
        out.push(this.edges[k]!.a, this.edges[k]!.b);
      });
    }
    if (!this.tetColorGroups) {
      this.tetColorGroups = ndColorConstraints(this.tets.length, this.vertexCount, (k, out) => {
        const t = this.tets[k]!;
        out.push(t.i0, t.i1, t.i2, t.i3);
      });
    }
    const weights = this.weights.packedU32;
    let cursor = weights.length;
    const edgeColors: NdColorGroup[] = [];
    for (const g of this.edgeColorGroups) {
      edgeColors.push({ offset: cursor, count: g.length });
      cursor += g.length;
    }
    const tetColors: NdColorGroup[] = [];
    for (const g of this.tetColorGroups) {
      tetColors.push({ offset: cursor, count: g.length });
      cursor += g.length;
    }
    const tetSection = cursor;
    cursor += this.tets.length * ND_TET_WORDS;
    const strandSection = cursor;
    cursor += this.strands.length * ND_STRAND_WORDS;
    const rodRestSection = cursor;
    cursor += this.totalRodSegments() * ND_ROD_REST_WORDS;
    const colliderSection = cursor;
    cursor += this.sdfColliders.length * ND_COLLIDER_WORDS;

    const words = new Uint32Array(Math.max(4, cursor));
    const asF32 = new Float32Array(words.buffer);
    words.set(weights, 0);
    for (let c = 0; c < edgeColors.length; c++) words.set(this.edgeColorGroups[c]!, edgeColors[c]!.offset);
    for (let c = 0; c < tetColors.length; c++) words.set(this.tetColorGroups[c]!, tetColors[c]!.offset);
    for (let t = 0; t < this.tets.length; t++) {
      const tet = this.tets[t]!;
      const o = tetSection + t * ND_TET_WORDS;
      words[o] = tet.i0;
      words[o + 1] = tet.i1;
      words[o + 2] = tet.i2;
      words[o + 3] = tet.i3;
      for (let k = 0; k < 9; k++) asF32[o + 4 + k] = tet.dmInv[k]!;
      asF32[o + 13] = tet.restVol;
    }
    let segBase = 0;
    for (let s = 0; s < this.strands.length; s++) {
      const strand = this.strands[s]!;
      const o = strandSection + s * ND_STRAND_WORDS;
      const segs = Math.max(0, strand.vertexCount - 1);
      words[o] = strand.startVertex;
      words[o + 1] = strand.vertexCount;
      words[o + 2] = segBase;
      for (let k = 0; k < segs; k++) {
        const r = rodRestSection + (segBase + k) * ND_ROD_REST_WORDS;
        if (k < segs - 1) {
          asF32[r] = strand.restDarboux[k * 3]!;
          asF32[r + 1] = strand.restDarboux[k * 3 + 1]!;
          asF32[r + 2] = strand.restDarboux[k * 3 + 2]!;
        }
        asF32[r + 3] = strand.segmentLengths[k]!;
      }
      segBase += segs;
    }
    let zOffset = 0;
    for (let c = 0; c < this.sdfColliders.length; c++) {
      const sdf = this.sdfColliders[c]!;
      const o = colliderSection + c * ND_COLLIDER_WORDS;
      asF32[o] = sdf.boundsMin[0]; asF32[o + 1] = sdf.boundsMin[1]; asF32[o + 2] = sdf.boundsMin[2];
      words[o + 3] = sdf.resolution;
      asF32[o + 4] = sdf.boundsMax[0]; asF32[o + 5] = sdf.boundsMax[1]; asF32[o + 6] = sdf.boundsMax[2];
      words[o + 7] = zOffset;
      asF32[o + 8] = sdf.voxelSize[0]; asF32[o + 9] = sdf.voxelSize[1]; asF32[o + 10] = sdf.voxelSize[2];
      asF32[o + 12] = (sdf.boundsMin[0] + sdf.boundsMax[0]) * 0.5;
      asF32[o + 13] = (sdf.boundsMin[1] + sdf.boundsMax[1]) * 0.5;
      asF32[o + 14] = (sdf.boundsMin[2] + sdf.boundsMax[2]) * 0.5;
      zOffset += sdf.resolution;
    }
    return { words, edgeColors, tetColors, tetSection, strandSection, rodRestSection, colliderSection, colliderCount: this.sdfColliders.length };
  }

  /** Upload all SDF colliders into one `rgba16float` 3D texture, stacked along z. */
  private uploadSdfTexture(res: NdGpuResources): WebGpuComputeTextureLike {
    const device = res.device;
    let width = 1;
    let depth = 0;
    for (const sdf of this.sdfColliders) {
      width = Math.max(width, sdf.resolution);
      depth += sdf.resolution;
    }
    if (depth > ND_MAX_TEXTURE_3D) {
      throw new Error(`${this.sdfColliders.length} SDF colliders need a 3D texture depth of ${depth} (> ${ND_MAX_TEXTURE_3D})`);
    }
    const size: [number, number, number] = [width, width, Math.max(1, depth)];
    const texture = device.createTexture!({
      label: "aura3d-deformable-sdf-3d",
      dimension: "3d",
      format: "rgba16float",
      size,
      usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_COPY_DST
    });
    if (typeof texture.createView !== "function") {
      texture.destroy?.();
      throw new Error("GPUTexture lacks createView");
    }
    let zOffset = 0;
    for (const sdf of this.sdfColliders) {
      const r = sdf.resolution;
      device.queue.writeTexture!(
        { texture, origin: [0, 0, zOffset] },
        sdf.toRgba16Float(),
        { offset: 0, bytesPerRow: r * 8, rowsPerImage: r },
        [r, r, r]
      );
      zOffset += r;
    }
    return texture;
  }

  /** Rebuild static data, SDF texture, uniform slots and bind groups, and upload dirty CPU state. */
  private prepareGpuResources(res: NdGpuResources): void {
    const device = res.device;
    if (this.gpuLayoutDirty) {
      const layout = this.buildStaticLayout();
      if (!res.staticBuf || !res.layout || res.layout.words.byteLength !== layout.words.byteLength) {
        res.staticBuf?.destroy?.();
        res.staticBuf = device.createBuffer({
          label: "aura3d-deformable-static",
          size: layout.words.byteLength,
          usage: GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST
        });
      }
      device.queue.writeBuffer(res.staticBuf, 0, layout.words);
      res.layout = layout;

      if (this.gpuSdfDirty || !res.sdfTexture) {
        res.sdfTexture?.destroy?.();
        res.sdfTexture = null;
        res.sdfTexture = this.uploadSdfTexture(res);
        this.gpuSdfDirty = false;
      }

      const slotTotal = this.gpuSlotTotal(layout);
      if (!res.paramsBuf || slotTotal > res.paramsSlotCapacity) {
        res.paramsBuf?.destroy?.();
        const capacity = slotTotal + 8;
        res.paramsBuf = device.createBuffer({
          label: "aura3d-deformable-params",
          size: capacity * ND_PARAMS_SLOT_STRIDE,
          usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST
        });
        res.paramsSlotCapacity = capacity;
        res.paramsBytes = new ArrayBuffer(capacity * ND_PARAMS_SLOT_STRIDE);
        res.paramsF32 = new Float32Array(res.paramsBytes);
        res.paramsU32 = new Uint32Array(res.paramsBytes);
      }
      const view = res.sdfTexture.createView!({ dimension: "3d" });
      const bindGroups: unknown[] = [];
      for (let slot = 0; slot < slotTotal; slot++) {
        bindGroups.push(
          device.createBindGroup!({
            label: `aura3d-deformable-bind-group-slot${slot}`,
            layout: res.bindGroupLayout,
            entries: [
              { binding: 0, resource: { buffer: res.paramsBuf, offset: slot * ND_PARAMS_SLOT_STRIDE, size: ND_PARAMS_BYTES } },
              { binding: 1, resource: { buffer: res.vertexBuf } },
              { binding: 2, resource: { buffer: res.levelBuf } },
              { binding: 3, resource: { buffer: res.edgeBuf } },
              { binding: 4, resource: { buffer: res.rodBuf } },
              { binding: 5, resource: { buffer: res.couplingBuf } },
              { binding: 6, resource: { buffer: res.statsBuf } },
              { binding: 7, resource: { buffer: res.staticBuf } },
              { binding: 8, resource: view }
            ]
          })
        );
      }
      res.bindGroups = bindGroups;
      this.gpuLayoutDirty = false;
    }

    if (this.gpuUploadDirty) {
      const vd = res.vertexData;
      const pos = this.positions;
      const vel = this.velocities;
      for (let i = 0; i < this.vertexCount; i++) {
        const o = i * ND_VERTEX_FLOATS;
        const p = i * 3;
        vd[o] = pos[p]!; vd[o + 1] = pos[p + 1]!; vd[o + 2] = pos[p + 2]!; vd[o + 3] = this.invMasses[i]!;
        vd[o + 4] = vel[p]!; vd[o + 5] = vel[p + 1]!; vd[o + 6] = vel[p + 2]!; vd[o + 7] = 0;
        vd[o + 8] = pos[p]!; vd[o + 9] = pos[p + 1]!; vd[o + 10] = pos[p + 2]!; vd[o + 11] = 0;
        vd[o + 12] = 0; vd[o + 13] = 0; vd[o + 14] = 0; vd[o + 15] = 0;
      }
      device.queue.writeBuffer(res.vertexBuf, 0, vd);

      const eu = new Uint32Array(res.edgeData);
      const ef = new Float32Array(res.edgeData);
      eu.fill(0);
      for (let e = 0; e < this.edges.length; e++) {
        const edge = this.edges[e]!;
        const o = e * ND_EDGE_WORDS;
        eu[o] = edge.a;
        eu[o + 1] = edge.b;
        ef[o + 2] = edge.restLen;
        ef[o + 3] = edge.stiffness;
        eu[o + 4] = ND_EDGE_KIND_CODES[edge.kind];
        eu[o + 5] = edge.torn ? 1 : 0;
        ef[o + 6] = edge.lastStrain;
      }
      device.queue.writeBuffer(res.edgeBuf, 0, res.edgeData);

      let seg = 0;
      for (const strand of this.strands) {
        const segs = Math.max(0, strand.vertexCount - 1);
        res.rodData.set(strand.frames.subarray(0, segs * 4), seg * 4);
        seg += segs;
      }
      device.queue.writeBuffer(res.rodBuf, 0, res.rodData);
      device.queue.writeBuffer(res.couplingBuf, 0, res.couplingZero);
      device.queue.writeBuffer(res.statsBuf, 0, res.statsInit);
      this.gpuUploadDirty = false;
    }
  }

  /** Uniform slots: one per substep (predict + contact), residual, rods, then edge and tet colors. */
  private gpuSlotTotal(layout: NdStaticLayout): number {
    return this.substeps + 2 + layout.edgeColors.length + layout.tetColors.length;
  }

  /** Encode + submit one `step()` worth of GPU work. */
  private encodeGpuStep(res: NdGpuResources, clampedDt: number): void {
    const device = res.device;
    // Capture asynchronous validation errors on the first submit and whenever bind groups /
    // buffers are rebuilt, without paying for an error scope every steady frame.
    const watch =
      (res.validateNextSubmit || this.gpuLayoutDirty) &&
      typeof device.pushErrorScope === "function" &&
      typeof device.popErrorScope === "function";
    if (watch) {
      res.validateNextSubmit = false;
      device.pushErrorScope!("validation");
    }
    try {
      this.encodeGpuStepInScope(res, clampedDt, watch);
    } catch (error) {
      if (watch) ndDiscardErrorScope(device);
      throw error;
    }
  }

  private encodeGpuStepInScope(res: NdGpuResources, clampedDt: number, watch: boolean): void {
    const device = res.device;
    this.prepareGpuResources(res);
    const layout = res.layout!;
    const subDt = clampedDt / this.substeps;
    const weaveMat = CLOTH_WEAVE_MATERIALS[this.weave];
    const vCount = this.vertexCount;
    const midCount = this.midCounts.length;
    const coarseCount = this.coarseCounts.length;
    const modeCode = this.mode === "softbody" ? 0 : this.mode === "hairRods" ? 1 : 2;

    const f32 = res.paramsF32;
    const u32 = res.paramsU32;
    const writeSlot = (slot: number, phase: number, colorOffset: number, colorCount: number, time: number) => {
      const o = (slot * ND_PARAMS_SLOT_STRIDE) >> 2;
      f32[o] = subDt;
      f32[o + 1] = 1 / subDt;
      f32[o + 2] = Math.pow(this.damping, 1 / this.substeps);
      f32[o + 3] = this.mode === "tearingCloth" ? Math.max(0.85, 1 - weaveMat.drag * subDt) : 1;
      f32[o + 4] = this.gravity[0]; f32[o + 5] = this.gravity[1]; f32[o + 6] = this.gravity[2]; f32[o + 7] = 0;
      f32[o + 8] = this.wind[0]; f32[o + 9] = this.wind[1]; f32[o + 10] = this.wind[2]; f32[o + 11] = 0;
      f32[o + 12] = this.contactMargin;
      f32[o + 13] = this.groundY;
      f32[o + 14] = this.tearThreshold;
      f32[o + 15] = time;
      f32[o + 16] = 1 / Math.max(1e-4, this.muLame);
      f32[o + 17] = 1 / Math.max(1e-4, this.lambdaLame);
      f32[o + 18] = 1 + this.muLame / Math.max(1e-4, this.lambdaLame);
      f32[o + 19] = Math.min(0.85, this.bendStiffness * 0.25);
      f32[o + 20] = Math.min(0.85, this.twistStiffness * 0.25);
      u32[o + 21] = vCount;
      u32[o + 22] = midCount;
      u32[o + 23] = coarseCount;
      u32[o + 24] = modeCode;
      u32[o + 25] = phase;
      u32[o + 26] = colorOffset;
      u32[o + 27] = colorCount;
      u32[o + 28] = layout.colliderCount;
      u32[o + 29] = this.strands.length;
      u32[o + 30] = this.stepCount + 1;
      u32[o + 31] = this.worldColliders.length;
      u32[o + 32] = layout.tetSection;
      u32[o + 33] = layout.strandSection;
      u32[o + 34] = layout.rodRestSection;
      u32[o + 35] = layout.colliderSection;
      for (let k = 36; k < ND_PARAMS_BYTES / 4; k++) u32[o + k] = 0;
      this.worldColliders.forEach((collider, c) => {
        const at = o + 40 + c * 12;
        f32.set(collider.position, at); f32[at + 3] = collider.shape === "sphere" ? 0 : collider.shape === "box" ? 1 : 2;
        f32.set(collider.rotation, at + 4);
        f32.set(collider.dimensions, at + 8);
      });
    };

    // Slot map: [0, substeps) per-substep (predict phase 0 / contact phase 0, carries the substep
    // end time), substeps = fine residual (phase 1; also used by restrict/coarse/prolongate),
    // substeps + 1 = rods, then one slot per edge color, then one per tet color.
    const residualSlot = this.substeps;
    const rodSlot = this.substeps + 1;
    const edgeSlot0 = this.substeps + 2;
    const tetSlot0 = edgeSlot0 + layout.edgeColors.length;
    let t = this.elapsed;
    for (let sub = 0; sub < this.substeps; sub++) {
      t += subDt;
      writeSlot(sub, ND_PASS_CONTACT, 0, 0, t);
    }
    writeSlot(residualSlot, 1, 0, 0, t);
    writeSlot(rodSlot, ND_PASS_RODS, 0, 0, t);
    for (let c = 0; c < layout.edgeColors.length; c++) {
      writeSlot(edgeSlot0 + c, ND_PASS_EDGE_COLOR, layout.edgeColors[c]!.offset, layout.edgeColors[c]!.count, t);
    }
    for (let c = 0; c < layout.tetColors.length; c++) {
      writeSlot(tetSlot0 + c, ND_PASS_TET_COLOR, layout.tetColors[c]!.offset, layout.tetColors[c]!.count, t);
    }
    device.queue.writeBuffer(res.paramsBuf!, 0, res.paramsBytes, 0, this.gpuSlotTotal(layout) * ND_PARAMS_SLOT_STRIDE);

    const groups = (count: number) => Math.ceil(Math.max(1, count) / 64);
    const wgVerts = groups(vCount);
    const p = res.pipelines;
    const bg = res.bindGroups;
    const solveTets = this.mode === "softbody" && layout.tetColors.length > 0;
    const solveRods = this.mode === "hairRods" && this.strands.length > 0;

    const encoder = device.createCommandEncoder({ label: "aura3d-neural-deformable-step" });
    const pass = encoder.beginComputePass({ label: "aura3d-deformable-step" });
    for (let sub = 0; sub < this.substeps; sub++) {
      pass.setPipeline(p.predict_and_vcycle_fine); pass.setBindGroup(0, bg[sub]); pass.dispatchWorkgroups(wgVerts);
      for (let vc = 0; vc < this.vCycles; vc++) {
        if (vc > 0) {
          pass.setPipeline(p.predict_and_vcycle_fine); pass.setBindGroup(0, bg[residualSlot]); pass.dispatchWorkgroups(wgVerts);
        }
        pass.setPipeline(p.multigrid_restrict); pass.setBindGroup(0, bg[residualSlot]); pass.dispatchWorkgroups(groups(midCount));
        pass.setPipeline(p.multigrid_coarse_neural_solve); pass.setBindGroup(0, bg[residualSlot]); pass.dispatchWorkgroups(groups(coarseCount));
        pass.setPipeline(p.multigrid_prolongate); pass.setBindGroup(0, bg[residualSlot]); pass.dispatchWorkgroups(wgVerts);
        pass.setPipeline(p.solve_constraints_and_sdf_contact);
        for (let c = 0; c < layout.edgeColors.length; c++) {
          pass.setBindGroup(0, bg[edgeSlot0 + c]);
          pass.dispatchWorkgroups(groups(layout.edgeColors[c]!.count));
        }
        if (solveTets) {
          for (let c = 0; c < layout.tetColors.length; c++) {
            pass.setBindGroup(0, bg[tetSlot0 + c]);
            pass.dispatchWorkgroups(groups(layout.tetColors[c]!.count));
          }
        } else if (solveRods) {
          pass.setBindGroup(0, bg[rodSlot]);
          pass.dispatchWorkgroups(groups(this.strands.length));
        }
      }
      pass.setPipeline(p.solve_constraints_and_sdf_contact); pass.setBindGroup(0, bg[sub]); pass.dispatchWorkgroups(wgVerts);
    }
    pass.end();
    if (this.displayLayout) {
      if (!this.display || this.display.res !== res) {
        this.destroyDisplay();
        this.display = { res, pack: new GpuDeformableDisplay(device, res.vertexBuf, vCount, this.uvs, this.displayLayout) };
      }
      this.display.pack.encode(encoder, this.indices);
      this._gpuDisplayStep = this.stepCount + 1;
    }

    const scheduleReadback = this.gpuReadback === null;
    if (scheduleReadback) {
      if (typeof encoder.copyBufferToBuffer !== "function") {
        throw new Error("GPUCommandEncoder lacks copyBufferToBuffer");
      }
      encoder.copyBufferToBuffer(res.vertexBuf, 0, res.staging, 0, res.vertexBytes);
      encoder.copyBufferToBuffer(res.couplingBuf, 0, res.staging, res.stagingCoupling, res.couplingBytes);
      encoder.copyBufferToBuffer(res.statsBuf, 0, res.staging, res.stagingStats, ND_STATS_WORDS * 4);
      if (res.stagingEdges >= 0) encoder.copyBufferToBuffer(res.edgeBuf, 0, res.staging, res.stagingEdges, res.edgeBytes);
      if (res.stagingRods >= 0) encoder.copyBufferToBuffer(res.rodBuf, 0, res.staging, res.stagingRods, res.rodBytes);
    }
    device.queue.submit([encoder.finish()]);
    if (scheduleReadback) {
      // Queue-ordered after the submit: restart the coupling / stats accumulation window.
      device.queue.writeBuffer(res.couplingBuf, 0, res.couplingZero);
      device.queue.writeBuffer(res.statsBuf, 0, res.statsInit);
    }
    if (watch) this.watchGpuErrorScope(res, "step dispatch");
    // Past this point nothing may throw: the error scope has been popped.
    if (scheduleReadback) this.startGpuReadback(res);
  }

  /**
   * Same-frame GPU display. While the solver runs on WebGPU, every `step()` appends a pack pass to its submit that
   * writes the custom-geometry vertex record of every vertex (position, area-weighted normal over the current
   * triangles, uv when `layout.uvOffsetBytes` is set) into `gpuDisplayBuffers()` (usage `VERTEX | STORAGE`,
   * `vertexCount * layout.strideBytes` bytes). A renderer on the same device binds it as the mesh's vertex stream and
   * draws the vertices solved that frame. Topology (`indices`) changes from tears are picked up on the next step.
   * Returns `false` when no WebGPU device is attached; the request is kept and applied when one is.
   */
  enableGpuDisplay(layout: GpuDeformableDisplayLayout): boolean {
    this.displayLayout = { ...layout };
    this.destroyDisplay();
    return this.gpu !== null;
  }

  /** Stop writing the display buffer and destroy it. */
  disableGpuDisplay(): void {
    this.displayLayout = null;
    this.destroyDisplay();
  }

  /** The vertex buffer written by the latest GPU step, or `undefined` on the CPU path / before the first packed step. */
  gpuDisplayBuffers(): GpuDisplayBuffer | undefined {
    const display = this.gpu && this.display?.res === this.gpu ? this.display : null;
    return display && this._gpuDisplayStep >= 0 ? display.pack.vertices : undefined;
  }

  /** `step` count whose result the display buffer holds (`-1` before the first packed GPU step). */
  get gpuDisplayStep(): number {
    return this.gpu && this.display ? this._gpuDisplayStep : -1;
  }

  private destroyDisplay(): void {
    this.display?.pack.destroy();
    this.display = null;
    this._gpuDisplayStep = -1;
  }

  private startGpuReadback(res: NdGpuResources): void {
    const generation = this.gpuGeneration;
    let mapped: Promise<unknown>;
    try {
      mapped = res.staging.mapAsync!(GPU_MAP_MODE_READ);
    } catch (error) {
      // Surface synchronous mapAsync failures through the async path (the submit already happened).
      mapped = Promise.reject(error);
    }
    const done = mapped.then(
      () => {
        const live = this.gpu === res;
        try {
          if (live && generation === this.gpuGeneration) {
            this.unpackGpuReadback(res, res.staging.getMappedRange!());
          }
        } finally {
          if (live) res.staging.unmap!();
        }
      },
      (error: unknown) => {
        if (this.gpu === res) this.fallBackToCpu(`WebGPU deformable readback failed: ${ndDescribeError(error)}`);
      }
    ).then(
      () => {
        if (this.gpuReadback?.done === done) this.gpuReadback = null;
      },
      (error: unknown) => {
        if (this.gpuReadback?.done === done) this.gpuReadback = null;
        if (this.gpu === res) this.fallBackToCpu(`WebGPU deformable readback failed: ${ndDescribeError(error)}`);
      }
    );
    this.gpuReadback = { generation, done };
  }

  /**
   * Land one readback: positions / velocities (inverse masses stay CPU-owned), rod frames,
   * coupling impulses + contact counts, strain / volume stats, and GPU tears. Tears are evaluated
   * on the GPU (an edge whose strain exceeds `tearThreshold` stops being solved in the same
   * sweep, as on the CPU); here the CPU applies the same topology logic as the CPU path
   * (deactivate adjacent triangles, `rebuildIndicesAfterTear`, `tearEvents`) and recomputes
   * normals from the landed positions and current indices.
   */
  private unpackGpuReadback(res: NdGpuResources, bytes: ArrayBuffer): void {
    this._gpuReadbacksLanded += 1;
    const vd = new Float32Array(bytes, 0, res.vertexBytes / 4);
    const pos = this.positions;
    const vel = this.velocities;
    for (let i = 0; i < this.vertexCount; i++) {
      const o = i * ND_VERTEX_FLOATS;
      const p = i * 3;
      pos[p] = vd[o]!; pos[p + 1] = vd[o + 1]!; pos[p + 2] = vd[o + 2]!;
      vel[p] = vd[o + 4]!; vel[p + 1] = vd[o + 5]!; vel[p + 2] = vd[o + 6]!;
    }

    const cp = new Float32Array(bytes, res.stagingCoupling, res.couplingBytes / 4);
    const landed = this.gpuLanded;
    let contacts = 0;
    for (let i = 0; i < this.vertexCount; i++) {
      const o = i * 8;
      landed.linear[0] += cp[o]!; landed.linear[1] += cp[o + 1]!; landed.linear[2] += cp[o + 2]!;
      contacts += cp[o + 3]!;
      landed.angular[0] += cp[o + 4]!; landed.angular[1] += cp[o + 5]!; landed.angular[2] += cp[o + 6]!;
    }
    landed.sdfContactCount += Math.round(contacts);

    const st = new Uint32Array(bytes, res.stagingStats, ND_STATS_WORDS);
    u32Scratch[0] = st[0]!;
    landed.maxStrain = f32Scratch[0]!;
    landed.minTetVolumeRatio = ndDecodeOrderableKey(st[1]!);

    if (res.stagingRods >= 0) {
      const rf = new Float32Array(bytes, res.stagingRods, res.rodBytes / 4);
      let seg = 0;
      for (const strand of this.strands) {
        const segs = Math.max(0, strand.vertexCount - 1);
        strand.frames.set(rf.subarray(seg * 4, (seg + segs) * 4));
        seg += segs;
      }
    }

    if (res.stagingEdges >= 0) {
      const eu = new Uint32Array(bytes, res.stagingEdges, res.edgeBytes / 4);
      const ef = new Float32Array(bytes, res.stagingEdges, res.edgeBytes / 4);
      let topologyDirty = false;
      for (let e = 0; e < this.edges.length; e++) {
        const edge = this.edges[e]!;
        const o = e * ND_EDGE_WORDS;
        if (edge.torn) continue; // tears are permanent; CPU-side state wins
        edge.lastStrain = ef[o + 6]!;
        if (eu[o + 5] === 0 || (edge.kind !== "warp" && edge.kind !== "weft" && edge.kind !== "shear")) continue;
        edge.torn = true;
        this.tornEdgeCount++;
        landed.tornThisStep++;
        topologyDirty = true;
        const key = edge.a < edge.b ? `${edge.a}:${edge.b}` : `${edge.b}:${edge.a}`;
        const tris = this.triEdgeMap.get(key);
        if (tris) for (const tri of tris) this.triangleActive[tri] = 0;
        const strain = edge.lastStrain;
        this.tearEvents.push({
          step: eu[o + 11]!,
          time: ef[o + 7]!,
          edgeIndex: e,
          vertexA: edge.a,
          vertexB: edge.b,
          edgeKind: edge.kind,
          strain,
          stressEnergy: 0.5 * edge.stiffness * strain * strain,
          worldPosition: [ef[o + 8]!, ef[o + 9]!, ef[o + 10]!]
        });
      }
      if (topologyDirty) this.rebuildIndicesAfterTear();
    }
    this.recomputeNormals();
  }

  private fallBackToCpu(reason: string): void {
    this._gpuFallbackReason = reason;
    this.detachWebGpuDevice();
  }

  private releaseGpuResources(res: NdGpuResources): void {
    for (const buf of [res.vertexBuf, res.levelBuf, res.edgeBuf, res.rodBuf, res.couplingBuf, res.statsBuf, res.staging]) {
      buf.destroy?.();
    }
    res.paramsBuf?.destroy?.();
    res.paramsBuf = null;
    res.staticBuf?.destroy?.();
    res.staticBuf = null;
    res.sdfTexture?.destroy?.();
    res.sdfTexture = null;
    res.bindGroups = [];
    this.gpuReadback = null;
  }

  private watchGpuErrorScope(res: NdGpuResources, label: string): void {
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

  private registerTriEdge(a: number, b: number, triIndex: number): void {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    let list = this.triEdgeMap.get(key);
    if (!list) {
      list = [];
      this.triEdgeMap.set(key, list);
    }
    list.push(triIndex);
  }

  private buildModeTopology(mesh?: DeformableMeshInput): {
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    invMasses: Float32Array;
    indices: Uint32Array;
  } {
    if (this.mode === "tearingCloth") {
      return this.buildTearingClothTopology(mesh);
    }
    if (this.mode === "hairRods") {
      return this.buildHairRodsTopology(mesh);
    }
    return this.buildSoftbodyTopology(mesh);
  }

  /** Weld the vertices of a caller mesh (render meshes split them at normals and uv seams) and remap its indices and pins. */
  private weldMesh(mesh: DeformableMeshInput): WeldedMesh | undefined {
    const source = mesh.positions;
    if (!source || source.length < 9) return undefined;
    if (source.length % 3 !== 0) throw new RangeError("NeuralDeformableSolver: mesh.positions must hold x, y, z triples.");
    const count = source.length / 3;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < source.length; i++) {
      const v = source[i]!;
      if (!Number.isFinite(v)) throw new RangeError("NeuralDeformableSolver: mesh.positions must be finite.");
      if (v < lo[i % 3]!) lo[i % 3] = v;
      if (v > hi[i % 3]!) hi[i % 3] = v;
    }
    const cell = Math.max(1e-7, Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) * 1e-5);
    const remap = new Uint32Array(count);
    const seen = new Map<string, number>();
    const kept: number[] = [];
    for (let i = 0; i < count; i++) {
      const key = `${Math.round(source[i * 3]! / cell)},${Math.round(source[i * 3 + 1]! / cell)},${Math.round(source[i * 3 + 2]! / cell)}`;
      let id = seen.get(key);
      if (id === undefined) {
        id = kept.length;
        seen.set(key, id);
        kept.push(i);
      }
      remap[i] = id;
    }
    const mapped = (index: number, what: string): number => {
      if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError(`NeuralDeformableSolver: mesh.${what} refers to vertex ${index} of ${count}.`);
      return remap[index]!;
    };
    const indices: number[] = [];
    if (mesh.indices) {
      for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
        const a = mapped(mesh.indices[t]!, "indices"), b = mapped(mesh.indices[t + 1]!, "indices"), c = mapped(mesh.indices[t + 2]!, "indices");
        if (a !== b && b !== c && c !== a) indices.push(a, b, c);
      }
    } else if (!mesh.tetrahedra) {
      for (let i = 0; i + 2 < count; i += 3) {
        const a = remap[i]!, b = remap[i + 1]!, c = remap[i + 2]!;
        if (a !== b && b !== c && c !== a) indices.push(a, b, c);
      }
    }
    const positions = new Float32Array(kept.length * 3);
    const uvs = new Float32Array(kept.length * 2);
    kept.forEach((from, id) => {
      for (let c = 0; c < 3; c++) positions[id * 3 + c] = source[from * 3 + c]!;
      uvs[id * 2] = mesh.uvs?.[from * 2] ?? (hi[0]! > lo[0]! ? (source[from * 3]! - lo[0]!) / (hi[0]! - lo[0]!) : 0);
      const axis = hi[1]! - lo[1]! > hi[2]! - lo[2]! ? 1 : 2;
      uvs[id * 2 + 1] = mesh.uvs?.[from * 2 + 1] ?? (hi[axis]! > lo[axis]! ? (source[from * 3 + axis]! - lo[axis]!) / (hi[axis]! - lo[axis]!) : 0);
    });
    const pinned = new Set<number>();
    for (const index of mesh.pinnedIndices ?? []) if (index >= 0 && index < count) pinned.add(remap[index]!);
    const tetrahedra = mesh.tetrahedra ? Array.from(mesh.tetrahedra, (index) => mapped(index, "tetrahedra")) : undefined;
    return { positions, uvs, indices, pinned, ...(tetrahedra ? { tetrahedra } : {}) };
  }

  /** Cloth over an arbitrary triangle mesh: warp and weft along the sheet's axes, shear across them, bend over each shared edge. */
  private buildClothFromMesh(mesh: WeldedMesh) {
    const { positions, uvs, indices, pinned } = mesh;
    const weaveMat = CLOTH_WEAVE_MATERIALS[this.weave];
    const vCount = positions.length / 3;
    const areas = new Float32Array(vCount);
    const normals = new Float32Array(vCount * 3);
    const mean: [number, number, number] = [0, 0, 0];
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
      const ux = positions[b]! - positions[a]!, uy = positions[b + 1]! - positions[a + 1]!, uz = positions[b + 2]! - positions[a + 2]!;
      const vx = positions[c]! - positions[a]!, vy = positions[c + 1]! - positions[a + 1]!, vz = positions[c + 2]! - positions[a + 2]!;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      mean[0] += nx; mean[1] += ny; mean[2] += nz;
      for (let k = 0; k < 3; k++) areas[indices[t + k]!] = areas[indices[t + k]!]! + Math.hypot(nx, ny, nz) / 6;
    }
    // Warp follows world X in the sheet's mean plane, or world Z where X is its normal.
    const length = Math.hypot(...mean) || 1;
    const n = mean.map((v) => v / length) as [number, number, number];
    const seed: [number, number, number] = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    const along = seed[0] * n[0] + seed[1] * n[1] + seed[2] * n[2];
    const warp = seed.map((v, i) => v - n[i]! * along) as [number, number, number];
    const warpLength = Math.hypot(...warp) || 1;

    const invMasses = new Float32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      normals[i * 3] = n[0]; normals[i * 3 + 1] = n[1]; normals[i * 3 + 2] = n[2];
      invMasses[i] = pinned.has(i) ? 0 : 1 / Math.max(0.01, areas[i]! * weaveMat.densityKgM2);
    }

    const seen = new Set<string>();
    const addEdge = (a: number, b: number, kind?: "bend" | "shear"): InternalEdge["kind"] | undefined => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (a === b || seen.has(key)) return undefined;
      seen.add(key);
      const dx = positions[b * 3]! - positions[a * 3]!, dy = positions[b * 3 + 1]! - positions[a * 3 + 1]!, dz = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
      const restLen = Math.hypot(dx, dy, dz);
      if (restLen <= 1e-6) return undefined;
      const cos = Math.abs(dx * warp[0] + dy * warp[1] + dz * warp[2]) / (restLen * warpLength);
      const resolved = kind ?? (cos > 0.924 ? "warp" : cos < 0.383 ? "weft" : "shear");
      const stiffness = resolved === "warp" ? weaveMat.warpStiffness : resolved === "weft" ? weaveMat.weftStiffness
        : resolved === "shear" ? weaveMat.shearStiffness : weaveMat.bendStiffness;
      this.edges.push({ a, b, restLen, stiffness, kind: resolved, torn: false, lastStrain: 0 });
      return resolved;
    };
    const shared = new Map<string, { readonly a: number; readonly b: number; readonly opposite: number[] }>();
    for (let t = 0; t < indices.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = indices[t + k]!, b = indices[t + ((k + 1) % 3)]!, c = indices[t + ((k + 2) % 3)]!;
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        const entry = shared.get(key);
        if (entry) entry.opposite.push(c);
        else shared.set(key, { a, b, opposite: [c] });
      }
    }
    const diagonals: [number, number, "bend" | "shear"][] = [];
    for (const { a, b, opposite } of shared.values()) {
      const kind = addEdge(a, b);
      // Across a quad's drawn diagonal lies its other diagonal; across a warp or weft edge the pair resists folding.
      if (opposite.length === 2) diagonals.push([opposite[0]!, opposite[1]!, kind === "shear" ? "shear" : "bend"]);
    }
    for (const [a, b, kind] of diagonals) addEdge(a, b, kind);

    return { positions, normals, uvs, invMasses, indices: Uint32Array.from(indices) };
  }

  private buildTearingClothTopology(mesh?: DeformableMeshInput) {
    const isGrid = mesh?.gridCols !== undefined && mesh.gridRows !== undefined;
    const welded = mesh?.positions && !isGrid ? this.weldMesh(mesh) : undefined;
    if (welded) return this.buildClothFromMesh(welded);
    const cols = Math.max(3, Math.floor(mesh?.gridCols ?? 8));
    const rows = Math.max(3, Math.floor(mesh?.gridRows ?? 8));
    const width = mesh?.width ?? 1.6;
    const height = mesh?.height ?? 1.6;
    const weaveMat = CLOTH_WEAVE_MATERIALS[this.weave];

    const vCount = cols * rows;
    const positions = new Float32Array(vCount * 3);
    const normals = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const invMasses = new Float32Array(vCount);

    const cellArea = (width / (cols - 1)) * (height / (rows - 1));
    const vertMass = Math.max(0.01, cellArea * weaveMat.densityKgM2);
    const pinnedSet = new Set<number>(mesh?.pinnedIndices ?? []);
    if (!mesh?.pinnedIndices) {
      // Pin top row by default
      for (let c = 0; c < cols; c++) pinnedSet.add(c);
    }

    const useCustomPos = mesh?.positions && mesh.positions.length === vCount * 3;
    for (let r = 0; r < rows; r++) {
      const v = r / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const idx = r * cols + c;
        if (useCustomPos) {
          positions[idx * 3] = mesh.positions![idx * 3]!;
          positions[idx * 3 + 1] = mesh.positions![idx * 3 + 1]!;
          positions[idx * 3 + 2] = mesh.positions![idx * 3 + 2]!;
        } else {
          positions[idx * 3] = (u - 0.5) * width;
          positions[idx * 3 + 1] = 2.0 - v * height;
          positions[idx * 3 + 2] = 0;
        }
        normals[idx * 3 + 2] = 1;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = 1 - v;
        invMasses[idx] = pinnedSet.has(idx) ? 0 : 1 / vertMass;
      }
    }

    const addEdge = (a: number, b: number, stiffness: number, kind: InternalEdge["kind"]): void => {
      const dx = positions[b * 3]! - positions[a * 3]!;
      const dy = positions[b * 3 + 1]! - positions[a * 3 + 1]!;
      const dz = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
      const restLen = Math.hypot(dx, dy, dz);
      if (restLen > 1e-6) {
        this.edges.push({ a, b, restLen, stiffness, kind, torn: false, lastStrain: 0 });
      }
    };

    const indicesList: number[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (c + 1 < cols) addEdge(i, i + 1, weaveMat.warpStiffness, "warp");
        if (r + 1 < rows) addEdge(i, i + cols, weaveMat.weftStiffness, "weft");
        if (c + 1 < cols && r + 1 < rows) {
          addEdge(i, i + cols + 1, weaveMat.shearStiffness, "shear");
          addEdge(i + 1, i + cols, weaveMat.shearStiffness, "shear");
          indicesList.push(i, i + cols, i + 1);
          indicesList.push(i + 1, i + cols, i + cols + 1);
        }
        if (c + 2 < cols) addEdge(i, i + 2, weaveMat.bendStiffness, "bend");
        if (r + 2 < rows) addEdge(i, i + 2 * cols, weaveMat.bendStiffness, "bend");
      }
    }

    return {
      positions,
      normals,
      uvs,
      invMasses,
      indices: Uint32Array.from(indicesList)
    };
  }

  private buildHairRodsTopology(mesh?: DeformableMeshInput) {
    const strandCount = Math.max(1, Math.floor(mesh?.strandCount ?? 6));
    const segs = Math.max(2, Math.floor(mesh?.segmentsPerStrand ?? 8));
    const vertsPerStrand = segs + 1;
    const strandLen = mesh?.strandLength ?? 1.2;
    const segLen = strandLen / segs;

    const vCount = strandCount * vertsPerStrand;
    const positions = new Float32Array(vCount * 3);
    const normals = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const invMasses = new Float32Array(vCount);
    const indicesList: number[] = [];

    for (let s = 0; s < strandCount; s++) {
      const startVertex = s * vertsPerStrand;
      const rootX = (s - (strandCount - 1) * 0.5) * 0.16;
      const rootY = 2.0;
      const rootZ = 0;
      const segLengths = new Float32Array(segs);
      const frames = new Float32Array(segs * 4);
      const restDarboux = new Float32Array(Math.max(1, segs - 1) * 3);

      for (let k = 0; k < vertsPerStrand; k++) {
        const idx = startVertex + k;
        positions[idx * 3] = rootX + k * 0.015; // slight natural hang offset
        positions[idx * 3 + 1] = rootY - k * segLen;
        positions[idx * 3 + 2] = rootZ;
        normals[idx * 3 + 2] = 1;
        uvs[idx * 2] = s / Math.max(1, strandCount - 1);
        uvs[idx * 2 + 1] = k / segs;
        // Root pinned, tapered mass down strand
        const segMass = Math.max(0.01, 0.04 * (1 - 0.5 * (k / vertsPerStrand)));
        invMasses[idx] = k === 0 ? 0 : 1 / segMass;

        if (k < segs) {
          segLengths[k] = segLen;
          // Initial material frame aligned with -Y tangent: q = identity (d3 = (0, -1, 0) convention)
          frames[k * 4] = 0;
          frames[k * 4 + 1] = 0;
          frames[k * 4 + 2] = 0;
          frames[k * 4 + 3] = 1;
          this.edges.push({
            a: idx,
            b: idx + 1,
            restLen: segLen,
            stiffness: 0.96,
            kind: "structural",
            torn: false,
            lastStrain: 0
          });
        }
        if (k >= 2) {
          this.edges.push({
            a: idx - 2,
            b: idx,
            restLen: segLen * 2,
            stiffness: Math.min(0.9, this.bendStiffness),
            kind: "bend",
            torn: false,
            lastStrain: 0
          });
        }
      }

      this.strands.push({
        startVertex,
        vertexCount: vertsPerStrand,
        segmentLengths: segLengths,
        frames,
        restDarboux
      });

      // Emit degenerate-safe triangle strip proxy indices per strand pair if >= 2 strands
      if (s + 1 < strandCount) {
        const nextStart = (s + 1) * vertsPerStrand;
        for (let k = 0; k < segs; k++) {
          const a = startVertex + k;
          const b = startVertex + k + 1;
          const c = nextStart + k;
          const d = nextStart + k + 1;
          indicesList.push(a, b, c, c, b, d);
        }
      }
    }

    // Fallback triangle for single strand so index buffer is never empty
    if (indicesList.length === 0 && vCount >= 3) {
      indicesList.push(0, 1, 2);
    }

    return {
      positions,
      normals,
      uvs,
      invMasses,
      indices: Uint32Array.from(indicesList)
    };
  }

  /**
   * Soft body over a caller mesh. Without `tetrahedra` every surface triangle spans a tetrahedron to an added vertex at
   * the centroid, which holds the volume of a closed, roughly convex mesh.
   */
  private buildSoftbodyFromMesh(mesh: WeldedMesh) {
    let { positions, uvs } = mesh;
    const surface = mesh.indices.slice();
    const tets = mesh.tetrahedra?.slice() ?? [];
    const surfaceVertices = positions.length / 3;
    if (!mesh.tetrahedra) {
      const centre = [0, 0, 0];
      for (let i = 0; i < positions.length; i++) centre[i % 3] = centre[i % 3]! + positions[i]! / surfaceVertices;
      positions = Float32Array.from([...positions, ...centre]);
      uvs = Float32Array.from([...uvs, 0.5, 0.5]);
      for (let t = 0; t < surface.length; t += 3) tets.push(surfaceVertices, surface[t]!, surface[t + 1]!, surface[t + 2]!);
    } else if (surface.length === 0) {
      // Outer faces: the ones a single tetrahedron owns, wound away from its fourth vertex.
      const faces = new Map<string, [number, number, number, number] | null>();
      for (let t = 0; t + 3 < tets.length; t += 4) {
        for (let k = 0; k < 4; k++) {
          const face = [0, 1, 2, 3].filter((j) => j !== k).map((j) => tets[t + j]!);
          const key = face.slice().sort((x, y) => x - y).join(":");
          faces.set(key, faces.has(key) ? null : [face[0]!, face[1]!, face[2]!, tets[t + k]!]);
        }
      }
      for (const face of faces.values()) {
        if (!face) continue;
        const [a, b, c, inner] = face;
        surface.push(...(this.signedVolume6(positions, inner, a, b, c) > 0 ? [a, b, c] : [a, c, b]));
      }
    }
    const vCount = positions.length / 3;
    const invMasses = new Float32Array(vCount);
    // 6.75 kg in total like the built-in cube, so mass and stiffness defaults carry over to any resolution.
    for (let i = 0; i < vCount; i++) invMasses[i] = mesh.pinned.has(i) ? 0 : vCount / 6.75;
    const seen = new Set<string>();
    for (let t = 0; t + 3 < tets.length; t += 4) {
      const [i0, i1, i2, i3] = [tets[t]!, tets[t + 1]!, tets[t + 2]!, tets[t + 3]!];
      this.pushTetrahedron(positions, i0, i1, i2, i3);
      for (const [a, b] of [[i0, i1], [i0, i2], [i0, i3], [i1, i2], [i1, i3], [i2, i3]] as const) this.pushStructuralEdge(positions, seen, a, b);
    }
    for (let t = 0; t < surface.length; t += 3) {
      for (let k = 0; k < 3; k++) this.pushStructuralEdge(positions, seen, surface[t + k]!, surface[t + ((k + 1) % 3)]!);
    }
    if (this.tets.length === 0) throw new RangeError("NeuralDeformableSolver: the softbody mesh encloses no volume; pass a closed mesh or `tetrahedra`.");
    return { positions, normals: new Float32Array(vCount * 3), uvs, invMasses, indices: Uint32Array.from(surface) };
  }

  /** Six times the signed volume of the tetrahedron `i0 i1 i2 i3`. */
  private signedVolume6(p: Float32Array, i0: number, i1: number, i2: number, i3: number): number {
    const x = p[i0 * 3]!, y = p[i0 * 3 + 1]!, z = p[i0 * 3 + 2]!;
    const ax = p[i1 * 3]! - x, ay = p[i1 * 3 + 1]! - y, az = p[i1 * 3 + 2]! - z;
    const bx = p[i2 * 3]! - x, by = p[i2 * 3 + 1]! - y, bz = p[i2 * 3 + 2]! - z;
    const cx = p[i3 * 3]! - x, cy = p[i3 * 3 + 1]! - y, cz = p[i3 * 3 + 2]! - z;
    return ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }

  /** Add one rest-pose tetrahedron with positive orientation; a flat one is skipped. */
  private pushTetrahedron(positions: Float32Array, i0: number, i1: number, i2: number, i3: number): void {
    const volume = this.signedVolume6(positions, i0, i1, i2, i3);
    const [c, d] = volume < 0 ? [i3, i2] : [i2, i3];
    if (Math.abs(volume) < 1e-8) return;
    const e = (i: number, axis: number): number => positions[i * 3 + axis]! - positions[i0 * 3 + axis]!;
    // Row-major Dm = [c1 c2 c3]
    const dmInv = invert3x3([e(i1, 0), e(c, 0), e(d, 0), e(i1, 1), e(c, 1), e(d, 1), e(i1, 2), e(c, 2), e(d, 2)]);
    if (dmInv) this.tets.push({ i0, i1, i2: c, i3: d, restVol: Math.abs(volume) / 6, dmInv });
  }

  private pushStructuralEdge(positions: Float32Array, seen: Set<string>, a: number, b: number): void {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    const restLen = Math.hypot(positions[b * 3]! - positions[a * 3]!, positions[b * 3 + 1]! - positions[a * 3 + 1]!, positions[b * 3 + 2]! - positions[a * 3 + 2]!);
    if (restLen > 1e-6) this.edges.push({ a, b, restLen, stiffness: 0.72, kind: "structural", torn: false, lastStrain: 0 });
  }

  private buildSoftbodyTopology(mesh?: DeformableMeshInput) {
    const welded = mesh?.positions ? this.weldMesh(mesh) : undefined;
    if (welded) return this.buildSoftbodyFromMesh(welded);
    // Default 3x3x3 tetrahedralized elastic cube (27 vertices, 40 Kuhn/5-split tetrahedra)
    const nx = 3, ny = 3, nz = 3;
    const size = mesh?.width ?? 0.8;
    const vCount = nx * ny * nz;
    const positions = new Float32Array(vCount * 3);
    const normals = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const invMasses = new Float32Array(vCount);
    const pinnedSet = new Set<number>(mesh?.pinnedIndices ?? []);

    const vertIdx = (ix: number, iy: number, iz: number): number => ix + iy * nx + iz * nx * ny;
    for (let iz = 0; iz < nz; iz++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const id = vertIdx(ix, iy, iz);
          positions[id * 3] = (ix / (nx - 1) - 0.5) * size;
          positions[id * 3 + 1] = 1.6 + (iy / (ny - 1) - 0.5) * size;
          positions[id * 3 + 2] = (iz / (nz - 1) - 0.5) * size;
          uvs[id * 2] = ix / (nx - 1);
          uvs[id * 2 + 1] = iy / (ny - 1);
          invMasses[id] = pinnedSet.has(id) ? 0 : 1 / 0.25;
        }
      }
    }

    const addTet = (i0: number, i1: number, i2: number, i3: number): void => this.pushTetrahedron(positions, i0, i1, i2, i3);
    const edgeSeen = new Set<string>();
    const addStructEdge = (a: number, b: number): void => this.pushStructuralEdge(positions, edgeSeen, a, b);

    for (let iz = 0; iz < nz - 1; iz++) {
      for (let iy = 0; iy < ny - 1; iy++) {
        for (let ix = 0; ix < nx - 1; ix++) {
          const v000 = vertIdx(ix, iy, iz);
          const v100 = vertIdx(ix + 1, iy, iz);
          const v010 = vertIdx(ix, iy + 1, iz);
          const v110 = vertIdx(ix + 1, iy + 1, iz);
          const v001 = vertIdx(ix, iy, iz + 1);
          const v101 = vertIdx(ix + 1, iy, iz + 1);
          const v011 = vertIdx(ix, iy + 1, iz + 1);
          const v111 = vertIdx(ix + 1, iy + 1, iz + 1);

          // 5-tetrahedron parity-alternating decomposition of each cube cell
          if (((ix + iy + iz) & 1) === 0) {
            addTet(v000, v100, v110, v101);
            addTet(v000, v110, v010, v011);
            addTet(v000, v001, v101, v011);
            addTet(v111, v110, v101, v011);
            addTet(v000, v110, v101, v011);
          } else {
            addTet(v100, v110, v010, v111);
            addTet(v000, v100, v010, v001);
            addTet(v100, v101, v001, v111);
            addTet(v010, v011, v001, v111);
            addTet(v100, v010, v001, v111);
          }

          addStructEdge(v000, v100); addStructEdge(v000, v010); addStructEdge(v000, v001);
          addStructEdge(v100, v110); addStructEdge(v100, v101); addStructEdge(v010, v110);
          addStructEdge(v010, v011); addStructEdge(v001, v101); addStructEdge(v001, v011);
          addStructEdge(v110, v111); addStructEdge(v101, v111); addStructEdge(v011, v111);
        }
      }
    }

    // Outer boundary surface triangles (CCW outward)
    const indicesList: number[] = [];
    const pushQuad = (a: number, b: number, c: number, d: number): void => {
      indicesList.push(a, b, c, a, c, d);
    };
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        // +Z front
        pushQuad(vertIdx(ix, iy, nz - 1), vertIdx(ix + 1, iy, nz - 1), vertIdx(ix + 1, iy + 1, nz - 1), vertIdx(ix, iy + 1, nz - 1));
        // -Z back
        pushQuad(vertIdx(ix + 1, iy, 0), vertIdx(ix, iy, 0), vertIdx(ix, iy + 1, 0), vertIdx(ix + 1, iy + 1, 0));
      }
    }
    for (let iz = 0; iz < nz - 1; iz++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        // +Y top
        pushQuad(vertIdx(ix, ny - 1, iz + 1), vertIdx(ix + 1, ny - 1, iz + 1), vertIdx(ix + 1, ny - 1, iz), vertIdx(ix, ny - 1, iz));
        // -Y bottom
        pushQuad(vertIdx(ix, 0, iz), vertIdx(ix + 1, 0, iz), vertIdx(ix + 1, 0, iz + 1), vertIdx(ix, 0, iz + 1));
      }
    }
    for (let iz = 0; iz < nz - 1; iz++) {
      for (let iy = 0; iy < ny - 1; iy++) {
        // +X right
        pushQuad(vertIdx(nx - 1, iy, iz + 1), vertIdx(nx - 1, iy, iz), vertIdx(nx - 1, iy + 1, iz), vertIdx(nx - 1, iy + 1, iz + 1));
        // -X left
        pushQuad(vertIdx(0, iy, iz), vertIdx(0, iy, iz + 1), vertIdx(0, iy + 1, iz + 1), vertIdx(0, iy + 1, iz));
      }
    }

    return {
      positions,
      normals,
      uvs,
      invMasses,
      indices: Uint32Array.from(indicesList)
    };
  }

  /** Apply one 3-level multigrid V-cycle using the FP16 neural preconditioner weights. */
  private runMultigridVCycle(): void {
    const vCount = this.vertexCount;
    const pred = this.predicted;
    const pos = this.positions;
    const res = this.residuals;
    const midRes = this.midResiduals;
    const midCnt = this.midCounts;
    const coarseRes = this.coarseResiduals;
    const coarseCnt = this.coarseCounts;
    const [g0, g1, g2] = this.weights.levelRelaxationGains;

    // 1. Fine residual computation + FP16 pre-smooth
    midRes.fill(0);
    midCnt.fill(0);
    coarseRes.fill(0);
    coarseCnt.fill(0);

    for (let i = 0; i < vCount; i++) {
      if (this.invMasses[i]! <= 0) continue;
      const o = i * 3;
      const rx = (pred[o]! - pos[o]!) * g0;
      const ry = (pred[o + 1]! - pos[o + 1]!) * g0;
      const rz = (pred[o + 2]! - pos[o + 2]!) * g0;
      res[o] = rx;
      res[o + 1] = ry;
      res[o + 2] = rz;

      // Restrict Fine -> Mid
      const m = this.midClusterOf[i]!;
      const mo = m * 3;
      midRes[mo] = midRes[mo]! + rx;
      midRes[mo + 1] = midRes[mo + 1]! + ry;
      midRes[mo + 2] = midRes[mo + 2]! + rz;
      midCnt[m] = midCnt[m]! + 1;
    }

    // 2. Mid-level neural smooth & Restrict Mid -> Coarse
    const midLen = midCnt.length;
    const coarseLen = coarseCnt.length;
    const stride = Math.max(1, Math.ceil(midLen / coarseLen));
    for (let m = 0; m < midLen; m++) {
      const cnt = midCnt[m]!;
      if (cnt === 0) continue;
      const mo = m * 3;
      const scale = g1 / cnt;
      const mx = midRes[mo]! * scale;
      const my = midRes[mo + 1]! * scale;
      const mz = midRes[mo + 2]! * scale;
      midRes[mo] = mx;
      midRes[mo + 1] = my;
      midRes[mo + 2] = mz;

      const c = Math.min(coarseLen - 1, Math.floor(m / stride));
      const co = c * 3;
      coarseRes[co] = coarseRes[co]! + mx;
      coarseRes[co + 1] = coarseRes[co + 1]! + my;
      coarseRes[co + 2] = coarseRes[co + 2]! + mz;
      coarseCnt[c] = coarseCnt[c]! + 1;
    }

    // 3. Coarse level solve
    for (let c = 0; c < coarseLen; c++) {
      const cnt = coarseCnt[c]!;
      if (cnt === 0) continue;
      const co = c * 3;
      const scale = (g2 * 0.12) / cnt;
      coarseRes[co] = coarseRes[co]! * scale;
      coarseRes[co + 1] = coarseRes[co + 1]! * scale;
      coarseRes[co + 2] = coarseRes[co + 2]! * scale;
    }

    // 4. Prolongate Coarse -> Mid -> Fine damped correction (bounded for absolute stability)
    for (let i = 0; i < vCount; i++) {
      if (this.invMasses[i]! <= 0) continue;
      const o = i * 3;
      const mo = this.midClusterOf[i]! * 3;
      const co = this.coarseClusterOf[i]! * 3;
      const dx = (midRes[mo]! - res[o]!) * 0.04 + coarseRes[co]! * 0.02;
      const dy = (midRes[mo + 1]! - res[o + 1]!) * 0.04 + coarseRes[co + 1]! * 0.02;
      const dz = (midRes[mo + 2]! - res[o + 2]!) * 0.04 + coarseRes[co + 2]! * 0.02;
      pred[o] = pred[o]! + dx;
      pred[o + 1] = pred[o + 1]! + dy;
      pred[o + 2] = pred[o + 2]! + dz;
    }
  }

  /** Solve XPBD Stable Neo-Hookean tetrahedral hydrostatic + deviatoric elasticity constraints. */
  private solveNeoHookeanTets(subDt: number): number {
    const pred = this.predicted;
    const invM = this.invMasses;
    const invDt2 = 1 / (subDt * subDt);
    const alphaD = 1 / Math.max(1e-4, this.muLame);
    const alphaH = 1 / Math.max(1e-4, this.lambdaLame);
    const gamma = 1 + this.muLame / Math.max(1e-4, this.lambdaLame);
    let minVolRatio = 1.0;

    for (let t = 0; t < this.tets.length; t++) {
      const tet = this.tets[t]!;
      const o0 = tet.i0 * 3, o1 = tet.i1 * 3, o2 = tet.i2 * 3, o3 = tet.i3 * 3;
      const w0 = invM[tet.i0]!, w1 = invM[tet.i1]!, w2 = invM[tet.i2]!, w3 = invM[tet.i3]!;
      if (w0 + w1 + w2 + w3 <= 0) continue;

      const x0 = pred[o0]!, y0 = pred[o0 + 1]!, z0 = pred[o0 + 2]!;
      const ds00 = pred[o1]! - x0, ds10 = pred[o1 + 1]! - y0, ds20 = pred[o1 + 2]! - z0;
      const ds01 = pred[o2]! - x0, ds11 = pred[o2 + 1]! - y0, ds21 = pred[o2 + 2]! - z0;
      const ds02 = pred[o3]! - x0, ds12 = pred[o3 + 1]! - y0, ds22 = pred[o3 + 2]! - z0;

      // Deformation gradient F = Ds * Dm^{-1}
      const d = tet.dmInv;
      const f00 = ds00 * d[0]! + ds01 * d[3]! + ds02 * d[6]!;
      const f01 = ds00 * d[1]! + ds01 * d[4]! + ds02 * d[7]!;
      const f02 = ds00 * d[2]! + ds01 * d[5]! + ds02 * d[8]!;

      const f10 = ds10 * d[0]! + ds11 * d[3]! + ds12 * d[6]!;
      const f11 = ds10 * d[1]! + ds11 * d[4]! + ds12 * d[7]!;
      const f12 = ds10 * d[2]! + ds11 * d[5]! + ds12 * d[8]!;

      const f20 = ds20 * d[0]! + ds21 * d[3]! + ds22 * d[6]!;
      const f21 = ds20 * d[1]! + ds21 * d[4]! + ds22 * d[7]!;
      const f22 = ds20 * d[2]! + ds21 * d[5]! + ds22 * d[8]!;

      const detF =
        f00 * (f11 * f22 - f12 * f21) -
        f01 * (f10 * f22 - f12 * f20) +
        f02 * (f10 * f21 - f11 * f20);
      if (detF < minVolRatio) minVolRatio = detF;

      // 1. Hydrostatic constraint C_H = det(F) - gamma
      const cH = detF - gamma;
      // Cofactor columns of F: P_H = [f1 x f2, f2 x f0, f0 x f1]
      const ph00 = f11 * f22 - f12 * f21, ph10 = f12 * f20 - f10 * f22, ph20 = f10 * f21 - f11 * f20;
      const ph01 = f21 * f02 - f22 * f01, ph11 = f22 * f00 - f20 * f02, ph21 = f20 * f01 - f21 * f00;
      const ph02 = f01 * f12 - f02 * f11, ph12 = f02 * f10 - f00 * f12, ph22 = f00 * f11 - f01 * f10;

      // Gradients w.r.t. x1, x2, x3: G = P_H * (Dm^{-1})^T
      const g1x = ph00 * d[0]! + ph01 * d[1]! + ph02 * d[2]!;
      const g1y = ph10 * d[0]! + ph11 * d[1]! + ph12 * d[2]!;
      const g1z = ph20 * d[0]! + ph21 * d[1]! + ph22 * d[2]!;

      const g2x = ph00 * d[3]! + ph01 * d[4]! + ph02 * d[5]!;
      const g2y = ph10 * d[3]! + ph11 * d[4]! + ph12 * d[5]!;
      const g2z = ph20 * d[3]! + ph21 * d[4]! + ph22 * d[5]!;

      const g3x = ph00 * d[6]! + ph01 * d[7]! + ph02 * d[8]!;
      const g3y = ph10 * d[6]! + ph11 * d[7]! + ph12 * d[8]!;
      const g3z = ph20 * d[6]! + ph21 * d[7]! + ph22 * d[8]!;

      const g0x = -(g1x + g2x + g3x);
      const g0y = -(g1y + g2y + g3y);
      const g0z = -(g1z + g2z + g3z);

      const denomH =
        w0 * (g0x * g0x + g0y * g0y + g0z * g0z) +
        w1 * (g1x * g1x + g1y * g1y + g1z * g1z) +
        w2 * (g2x * g2x + g2y * g2y + g2z * g2z) +
        w3 * (g3x * g3x + g3y * g3y + g3z * g3z) +
        (alphaH / Math.max(1e-6, tet.restVol)) * invDt2;

      if (denomH > 1e-10) {
        const lamH = -cH / denomH;
        pred[o0] = pred[o0]! + w0 * lamH * g0x;
        pred[o0 + 1] = pred[o0 + 1]! + w0 * lamH * g0y;
        pred[o0 + 2] = pred[o0 + 2]! + w0 * lamH * g0z;

        pred[o1] = pred[o1]! + w1 * lamH * g1x;
        pred[o1 + 1] = pred[o1 + 1]! + w1 * lamH * g1y;
        pred[o1 + 2] = pred[o1 + 2]! + w1 * lamH * g1z;

        pred[o2] = pred[o2]! + w2 * lamH * g2x;
        pred[o2 + 1] = pred[o2 + 1]! + w2 * lamH * g2y;
        pred[o2 + 2] = pred[o2 + 2]! + w2 * lamH * g2z;

        pred[o3] = pred[o3]! + w3 * lamH * g3x;
        pred[o3 + 1] = pred[o3 + 1]! + w3 * lamH * g3y;
        pred[o3 + 2] = pred[o3 + 2]! + w3 * lamH * g3z;
      }

      // 2. Deviatoric constraint C_D = sqrt(tr(F^T F)) (Macklin & Mueller 2021; the rest state is
      //    kept by gamma = 1 + mu / lambda in C_H, so no -sqrt(3) offset)
      const frobSq =
        f00 * f00 + f01 * f01 + f02 * f02 +
        f10 * f10 + f11 * f11 + f12 * f12 +
        f20 * f20 + f21 * f21 + f22 * f22;
      const cD = Math.sqrt(Math.max(1e-8, frobSq));
      const invCD = 1 / cD;

      const d1x = (f00 * d[0]! + f01 * d[1]! + f02 * d[2]!) * invCD;
      const d1y = (f10 * d[0]! + f11 * d[1]! + f12 * d[2]!) * invCD;
      const d1z = (f20 * d[0]! + f21 * d[1]! + f22 * d[2]!) * invCD;

      const d2x = (f00 * d[3]! + f01 * d[4]! + f02 * d[5]!) * invCD;
      const d2y = (f10 * d[3]! + f11 * d[4]! + f12 * d[5]!) * invCD;
      const d2z = (f20 * d[3]! + f21 * d[4]! + f22 * d[5]!) * invCD;

      const d3x = (f00 * d[6]! + f01 * d[7]! + f02 * d[8]!) * invCD;
      const d3y = (f10 * d[6]! + f11 * d[7]! + f12 * d[8]!) * invCD;
      const d3z = (f20 * d[6]! + f21 * d[7]! + f22 * d[8]!) * invCD;

      const d0x = -(d1x + d2x + d3x);
      const d0y = -(d1y + d2y + d3y);
      const d0z = -(d1z + d2z + d3z);

      const denomD =
        w0 * (d0x * d0x + d0y * d0y + d0z * d0z) +
        w1 * (d1x * d1x + d1y * d1y + d1z * d1z) +
        w2 * (d2x * d2x + d2y * d2y + d2z * d2z) +
        w3 * (d3x * d3x + d3y * d3y + d3z * d3z) +
        (alphaD / Math.max(1e-6, tet.restVol)) * invDt2;

      if (denomD > 1e-10) {
        const lamD = -cD / denomD;
        pred[o0] = pred[o0]! + w0 * lamD * d0x;
        pred[o0 + 1] = pred[o0 + 1]! + w0 * lamD * d0y;
        pred[o0 + 2] = pred[o0 + 2]! + w0 * lamD * d0z;

        pred[o1] = pred[o1]! + w1 * lamD * d1x;
        pred[o1 + 1] = pred[o1 + 1]! + w1 * lamD * d1y;
        pred[o1 + 2] = pred[o1 + 2]! + w1 * lamD * d1z;

        pred[o2] = pred[o2]! + w2 * lamD * d2x;
        pred[o2 + 1] = pred[o2 + 1]! + w2 * lamD * d2y;
        pred[o2 + 2] = pred[o2 + 2]! + w2 * lamD * d2z;

        pred[o3] = pred[o3]! + w3 * lamD * d3x;
        pred[o3 + 1] = pred[o3 + 1]! + w3 * lamD * d3y;
        pred[o3 + 2] = pred[o3 + 2]! + w3 * lamD * d3z;
      }
    }

    return minVolRatio;
  }

  /** Solve Cosserat rod stretch-shear + Darboux bend-twist constraints across all hair strands. */
  private solveCosseratHairRods(): void {
    const pred = this.predicted;
    const invM = this.invMasses;
    const bendAlpha = Math.min(0.85, this.bendStiffness * 0.25);
    const twistAlpha = Math.min(0.85, this.twistStiffness * 0.25);

    for (let s = 0; s < this.strands.length; s++) {
      const strand = this.strands[s]!;
      const segs = strand.vertexCount - 1;
      const frames = strand.frames;

      // 1. Align each segment's Cosserat frame d3 axis with the segment tangent (stretch-shear coupling)
      for (let k = 0; k < segs; k++) {
        const ia = strand.startVertex + k;
        const ib = ia + 1;
        const oa = ia * 3, ob = ib * 3;
        const tx = pred[ob]! - pred[oa]!;
        const ty = pred[ob + 1]! - pred[oa + 1]!;
        const tz = pred[ob + 2]! - pred[oa + 2]!;
        const len = Math.hypot(tx, ty, tz);
        if (len < 1e-8) continue;

        const dirX = tx / len, dirY = ty / len, dirZ = tz / len;
        const qOff = k * 4;
        const qx = frames[qOff]!, qy = frames[qOff + 1]!, qz = frames[qOff + 2]!, qw = frames[qOff + 3]!;
        // Current local -Y axis (d3) rotated by quaternion q
        const d3x = -(2 * (qx * qy - qw * qz));
        const d3y = -(1 - 2 * (qx * qx + qz * qz));
        const d3z = -(2 * (qy * qz + qw * qx));

        // Incremental rotation bringing d3 toward dir
        const cx = d3y * dirZ - d3z * dirY;
        const cy = d3z * dirX - d3x * dirZ;
        const cz = d3x * dirY - d3y * dirX;
        const dot = Math.max(-1, Math.min(1, d3x * dirX + d3y * dirY + d3z * dirZ));
        const cLen = Math.hypot(cx, cy, cz);
        if (cLen > 1e-7) {
          const halfAngle = 0.5 * Math.atan2(cLen, dot) * 0.5;
          const sc = Math.sin(halfAngle) / cLen;
          const rx = cx * sc, ry = cy * sc, rz = cz * sc, rw = Math.cos(halfAngle);
          // q_new = r * q
          frames[qOff] = rw * qx + rx * qw + ry * qz - rz * qy;
          frames[qOff + 1] = rw * qy - rx * qz + ry * qw + rz * qx;
          frames[qOff + 2] = rw * qz + rx * qy - ry * qx + rz * qw;
          frames[qOff + 3] = rw * qw - rx * qx - ry * qy - rz * qz;
          normalizeQuatSlice(frames, qOff);
        }

        // Restoring shear feedback onto vertices
        const wA = invM[ia]!, wB = invM[ib]!;
        const wSum = wA + wB;
        if (wSum > 0) {
          const restL = strand.segmentLengths[k]!;
          const errX = (tx - d3x * restL) * 0.08;
          const errY = (ty - d3y * restL) * 0.08;
          const errZ = (tz - d3z * restL) * 0.08;
          pred[oa] = pred[oa]! + errX * (wA / wSum);
          pred[oa + 1] = pred[oa + 1]! + errY * (wA / wSum);
          pred[oa + 2] = pred[oa + 2]! + errZ * (wA / wSum);
          pred[ob] = pred[ob]! - errX * (wB / wSum);
          pred[ob + 1] = pred[ob + 1]! - errY * (wB / wSum);
          pred[ob + 2] = pred[ob + 2]! - errZ * (wB / wSum);
        }
      }

      // 2. Darboux bend-twist relaxation between consecutive frames q_k, q_{k+1}
      for (let k = 0; k < segs - 1; k++) {
        const o0 = k * 4, o1 = (k + 1) * 4;
        const ax = frames[o0]!, ay = frames[o0 + 1]!, az = frames[o0 + 2]!, aw = frames[o0 + 3]!;
        let bx = frames[o1]!, by = frames[o1 + 1]!, bz = frames[o1 + 2]!, bw = frames[o1 + 3]!;
        // Sign align shortest arc
        if (ax * bx + ay * by + az * bz + aw * bw < 0) {
          bx = -bx; by = -by; bz = -bz; bw = -bw;
        }
        // Darboux error Omega = Im(conj(q0) * q1)
        const ox = aw * bx - ax * bw - ay * bz + az * by;
        const oy = aw * by + ax * bz - ay * bw - az * bx;
        const oz = aw * bz - ax * by + ay * bx - az * bw;
        const dx = (ox - strand.restDarboux[k * 3]!) * bendAlpha;
        const dy = (oy - strand.restDarboux[k * 3 + 1]!) * twistAlpha;
        const dz = (oz - strand.restDarboux[k * 3 + 2]!) * bendAlpha;

        // Symmetric frame update
        frames[o0] = ax + 0.5 * (aw * dx + ay * dz - az * dy);
        frames[o0 + 1] = ay + 0.5 * (aw * dy + az * dx - ax * dz);
        frames[o0 + 2] = az + 0.5 * (aw * dz + ax * dy - ay * dx);
        frames[o0 + 3] = aw - 0.5 * (ax * dx + ay * dy + az * dz);
        normalizeQuatSlice(frames, o0);

        frames[o1] = bx - 0.5 * (bw * dx + by * dz - bz * dy);
        frames[o1 + 1] = by - 0.5 * (bw * dy + bz * dx - bx * dz);
        frames[o1 + 2] = bz - 0.5 * (bw * dz + bx * dy - by * dx);
        frames[o1 + 3] = bw + 0.5 * (bx * dx + by * dy + bz * dz);
        normalizeQuatSlice(frames, o1);
      }
    }
  }

  /** Rebuild active triangle index buffer after cloth edges tear. */
  private rebuildIndicesAfterTear(): void {
    let activeCount = 0;
    for (let t = 0; t < this.triangleActive.length; t++) {
      if (this.triangleActive[t] === 1) activeCount++;
    }
    this._activeTriangleCount = activeCount;
    const nextIndices = new Uint32Array(activeCount * 3);
    let cursor = 0;
    for (let t = 0; t < this.triangleActive.length; t++) {
      if (this.triangleActive[t] !== 1) continue;
      nextIndices[cursor++] = this.baseIndices[t * 3]!;
      nextIndices[cursor++] = this.baseIndices[t * 3 + 1]!;
      nextIndices[cursor++] = this.baseIndices[t * 3 + 2]!;
    }
    this.indices = nextIndices;
  }

  private recomputeNormals(): void {
    this.normals.fill(0);
    const p = this.positions;
    const n = this.normals;
    const idx = this.indices;
    for (let i = 0; i < idx.length; i += 3) {
      const i0 = idx[i]! * 3;
      const i1 = idx[i + 1]! * 3;
      const i2 = idx[i + 2]! * 3;
      const e1x = p[i1]! - p[i0]!, e1y = p[i1 + 1]! - p[i0 + 1]!, e1z = p[i1 + 2]! - p[i0 + 2]!;
      const e2x = p[i2]! - p[i0]!, e2y = p[i2 + 1]! - p[i0 + 1]!, e2z = p[i2 + 2]! - p[i0 + 2]!;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      n[i0] = n[i0]! + nx; n[i0 + 1] = n[i0 + 1]! + ny; n[i0 + 2] = n[i0 + 2]! + nz;
      n[i1] = n[i1]! + nx; n[i1 + 1] = n[i1 + 1]! + ny; n[i1 + 2] = n[i1 + 2]! + nz;
      n[i2] = n[i2]! + nx; n[i2 + 1] = n[i2 + 1]! + ny; n[i2 + 2] = n[i2 + 2]! + nz;
    }
    for (let i = 0; i < n.length; i += 3) {
      const len = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!);
      if (len > 1e-8) {
        n[i] = n[i]! / len;
        n[i + 1] = n[i + 1]! / len;
        n[i + 2] = n[i + 2]! / len;
      } else {
        n[i] = 0; n[i + 1] = 1; n[i + 2] = 0;
      }
    }
  }

  /**
   * Advance the deformable solver by `dt` seconds (clamped to 0.04 s, split into `substeps`).
   *
   * CPU path (no device, WebGL2, or after a GPU fallback): runs the reference solver
   * synchronously; `positions`, `velocities`, `normals`, `indices` and `tearEvents` are current
   * when this returns.
   *
   * WebGPU path: does NOT run the CPU solver. It encodes the same model per substep (prediction
   * with gravity / wind / damping / weave drag, `vCycles` x (multigrid V-cycle, graph-colored edge
   * constraints with tearing, Neo-Hookean tets or Cosserat rods), ground + SDF contact with
   * two-way coupling, velocity derivation; pinned vertices stay put) into one submit, then copies
   * the results to a MAP_READ staging buffer, with at most one readback in flight (while one is
   * pending, steps still dispatch but schedule no new readback). `positions`, `velocities`,
   * `normals` (recomputed on the CPU), `indices`, rod frames and `tearEvents` update when a
   * readback lands, so they lag the GPU by at least one frame. The returned stats describe what
   * landed since the previous `step()`: `tornThisStep`, `sdfContactCount` and `rigidCoupling` sum
   * every substep covered by those readbacks and are reported once (zero on frames where nothing
   * landed); `maxStrain` and `minTetVolumeRatio` come from the latest landed readback. `step` and
   * `time` advance immediately. If encoding or submitting throws, the solver detaches, records
   * `gpuFallbackReason`, and runs this step on the CPU.
   */
  step(dt: number): NeuralDeformableStepStats {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`NeuralDeformableSolver.step: dt must be non-negative and finite, received ${String(dt)}.`);
    }
    const rigidLin: [number, number, number] = [0, 0, 0];
    const rigidAng: [number, number, number] = [0, 0, 0];
    if (dt === 0) {
      return {
        step: this.stepCount,
        time: this.elapsed,
        mode: this.mode,
        backend: this.backend,
        vertexCount: this.vertexCount,
        activeEdgeCount: this.activeEdgeCount,
        tornEdgeCount: this.tornEdgeCount,
        tornThisStep: 0,
        maxStrain: 0,
        sdfContactCount: 0,
        minTetVolumeRatio: 1,
        rigidCoupling: { linearImpulse: rigidLin, angularImpulse: rigidAng, contactCount: 0 }
      };
    }

    const clampedDt = Math.min(dt, 0.04);
    const res = this.gpu;
    if (res) {
      let encoded = false;
      try {
        this.encodeGpuStep(res, clampedDt);
        encoded = true;
      } catch (error) {
        this.fallBackToCpu(`WebGPU deformable step failed: ${ndDescribeError(error)}`);
      }
      if (encoded) {
        const h = clampedDt / this.substeps;
        for (let sub = 0; sub < this.substeps; sub++) this.elapsed += h;
        this.stepCount++;
        const landed = this.gpuLanded;
        const stats: NeuralDeformableStepStats = {
          step: this.stepCount,
          time: this.elapsed,
          mode: this.mode,
          backend: "webgpu",
          vertexCount: this.vertexCount,
          activeEdgeCount: this.activeEdgeCount,
          tornEdgeCount: this.tornEdgeCount,
          tornThisStep: landed.tornThisStep,
          maxStrain: landed.maxStrain,
          sdfContactCount: landed.sdfContactCount,
          minTetVolumeRatio: landed.minTetVolumeRatio,
          rigidCoupling: {
            linearImpulse: [landed.linear[0], landed.linear[1], landed.linear[2]],
            angularImpulse: [landed.angular[0], landed.angular[1], landed.angular[2]],
            contactCount: landed.sdfContactCount
          }
        };
        landed.tornThisStep = 0;
        landed.sdfContactCount = 0;
        landed.linear.fill(0);
        landed.angular.fill(0);
        return stats;
      }
    }
    return this.stepCpu(clampedDt);
  }

  private stepCpu(clampedDt: number): NeuralDeformableStepStats {
    const rigidLin: [number, number, number] = [0, 0, 0];
    const rigidAng: [number, number, number] = [0, 0, 0];
    const subDt = clampedDt / this.substeps;
    const invSubDt = 1 / subDt;
    const damp = Math.pow(this.damping, 1 / this.substeps);
    const vCount = this.vertexCount;
    const pos = this.positions;
    const pred = this.predicted;
    const vel = this.velocities;
    const invM = this.invMasses;
    const [gx, gy, gz] = this.gravity;
    const [wx, wy, wz] = this.wind;
    const weaveMat = CLOTH_WEAVE_MATERIALS[this.weave];

    let tornThisStep = 0;
    let maxStrain = 0;
    let sdfContactCount = 0;
    let minTetVolRatio = 1.0;
    let topologyDirty = false;

    for (let sub = 0; sub < this.substeps; sub++) {
      this.elapsed += subDt;

      // 1. Symplectic external force integration & prediction
      for (let i = 0; i < vCount; i++) {
        const o = i * 3;
        const w = invM[i]!;
        if (w <= 0) {
          pred[o] = pos[o]!;
          pred[o + 1] = pos[o + 1]!;
          pred[o + 2] = pos[o + 2]!;
          vel[o] = 0;
          vel[o + 1] = 0;
          vel[o + 2] = 0;
          continue;
        }
        const dragScale = this.mode === "tearingCloth" ? Math.max(0.85, 1 - weaveMat.drag * subDt) : 1;
        const vx = (vel[o]! + (gx + wx * w) * subDt) * damp * dragScale;
        const vy = (vel[o + 1]! + (gy + wy * w) * subDt) * damp * dragScale;
        const vz = (vel[o + 2]! + (gz + wz * w) * subDt) * damp * dragScale;
        vel[o] = vx;
        vel[o + 1] = vy;
        vel[o + 2] = vz;
        pred[o] = pos[o]! + vx * subDt;
        pred[o + 1] = pos[o + 1]! + vy * subDt;
        pred[o + 2] = pos[o + 2]! + vz * subDt;
      }

      // 2. 3-level Multigrid V-cycle + Mode-specific constraint solves
      for (let vc = 0; vc < this.vCycles; vc++) {
        this.runMultigridVCycle();

        // Edge constraints (warp/weft/shear/bend for tearingCloth, structural for softbody & hairRods)
        for (let eIdx = 0; eIdx < this.edges.length; eIdx++) {
          const edge = this.edges[eIdx]!;
          if (edge.torn) continue;

          const oa = edge.a * 3;
          const ob = edge.b * 3;
          const wA = invM[edge.a]!;
          const wB = invM[edge.b]!;
          const wSum = wA + wB;
          if (wSum <= 0) continue;

          const dx = pred[ob]! - pred[oa]!;
          const dy = pred[ob + 1]! - pred[oa + 1]!;
          const dz = pred[ob + 2]! - pred[oa + 2]!;
          const len = Math.hypot(dx, dy, dz);
          if (len < 1e-8) continue;

          const strain = Math.max(0, (len - edge.restLen) / edge.restLen);
          edge.lastStrain = strain;
          if (strain > maxStrain) maxStrain = strain;

          // Anisotropic stress-energy tearing check for tearingCloth
          if (
            this.mode === "tearingCloth" &&
            (edge.kind === "warp" || edge.kind === "weft" || edge.kind === "shear")
          ) {
            const stressEnergy = 0.5 * edge.stiffness * strain * strain;
            if (strain > this.tearThreshold) {
              edge.torn = true;
              this.tornEdgeCount++;
              tornThisStep++;
              topologyDirty = true;
              const key = edge.a < edge.b ? `${edge.a}:${edge.b}` : `${edge.b}:${edge.a}`;
              const tris = this.triEdgeMap.get(key);
              if (tris) {
                for (let k = 0; k < tris.length; k++) {
                  this.triangleActive[tris[k]!] = 0;
                }
              }
              this.tearEvents.push({
                step: this.stepCount + 1,
                time: this.elapsed,
                edgeIndex: eIdx,
                vertexA: edge.a,
                vertexB: edge.b,
                edgeKind: edge.kind,
                strain,
                stressEnergy,
                worldPosition: [
                  (pred[oa]! + pred[ob]!) * 0.5,
                  (pred[oa + 1]! + pred[ob + 1]!) * 0.5,
                  (pred[oa + 2]! + pred[ob + 2]!) * 0.5
                ]
              });
              continue;
            }
          }

          const diff = ((len - edge.restLen) / len) * edge.stiffness;
          const corrA = diff * (wA / wSum);
          const corrB = diff * (wB / wSum);
          pred[oa] = pred[oa]! + dx * corrA;
          pred[oa + 1] = pred[oa + 1]! + dy * corrA;
          pred[oa + 2] = pred[oa + 2]! + dz * corrA;
          pred[ob] = pred[ob]! - dx * corrB;
          pred[ob + 1] = pred[ob + 1]! - dy * corrB;
          pred[ob + 2] = pred[ob + 2]! - dz * corrB;
        }

        if (this.mode === "softbody" && this.tets.length > 0) {
          const r = this.solveNeoHookeanTets(subDt);
          if (r < minTetVolRatio) minTetVolRatio = r;
        } else if (this.mode === "hairRods" && this.strands.length > 0) {
          this.solveCosseratHairRods();
        }
      }

      // 3. Planar-DAT Contact Safety (Ground + 3D SDF Colliders + Two-Way Rigid Coupling)
      const floorY = this.groundY + this.contactMargin;
      for (let i = 0; i < vCount; i++) {
        const w = invM[i]!;
        if (w <= 0) continue;
        const o = i * 3;
        let px = pred[o]!, py = pred[o + 1]!, pz = pred[o + 2]!;
        const mass = 1 / w;

        if (py < floorY) {
          const pen = floorY - py;
          py = floorY;
          // Tangential friction on floor
          px = pos[o]! + (px - pos[o]!) * 0.85;
          pz = pos[o + 2]! + (pz - pos[o + 2]!) * 0.85;
          rigidLin[1] -= mass * pen * invSubDt;
        }

        for (let c = 0; c < this.sdfColliders.length; c++) {
          const sdf = this.sdfColliders[c]!;
          const d = sampleSdf3D(sdf, [px, py, pz]);
          if (d < this.contactMargin) {
            const [nx, ny, nz] = sampleSdfGradient3D(sdf, [px, py, pz]);
            const pen = this.contactMargin - d;
            px += nx * pen;
            py += ny * pen;
            pz += nz * pen;
            sdfContactCount++;

            // Accumulate two-way reaction impulse & torque on the SDF collider
            const jMag = mass * pen * invSubDt;
            const jx = -nx * jMag, jy = -ny * jMag, jz = -nz * jMag;
            rigidLin[0] += jx;
            rigidLin[1] += jy;
            rigidLin[2] += jz;

            const cx = (sdf.boundsMin[0] + sdf.boundsMax[0]) * 0.5;
            const cy = (sdf.boundsMin[1] + sdf.boundsMax[1]) * 0.5;
            const cz = (sdf.boundsMin[2] + sdf.boundsMax[2]) * 0.5;
            const rx = px - cx, ry = py - cy, rz = pz - cz;
            rigidAng[0] += ry * jz - rz * jy;
            rigidAng[1] += rz * jx - rx * jz;
            rigidAng[2] += rx * jy - ry * jx;
          }
        }

        pred[o] = px;
        pred[o + 1] = py;
        pred[o + 2] = pz;

        // Derive velocities & clamp for absolute stability
        let vx = (px - pos[o]!) * invSubDt;
        let vy = (py - pos[o + 1]!) * invSubDt;
        let vz = (pz - pos[o + 2]!) * invSubDt;
        const speed = Math.hypot(vx, vy, vz);
        if (speed > 45) {
          const sc = 45 / speed;
          vx *= sc; vy *= sc; vz *= sc;
        }
        vel[o] = vx;
        vel[o + 1] = vy;
        vel[o + 2] = vz;
        pos[o] = px;
        pos[o + 1] = py;
        pos[o + 2] = pz;
      }
    }

    if (topologyDirty) {
      this.rebuildIndicesAfterTear();
    }
    this.recomputeNormals();

    this.stepCount++;
    return {
      step: this.stepCount,
      time: this.elapsed,
      mode: this.mode,
      backend: this.backend,
      vertexCount: this.vertexCount,
      activeEdgeCount: this.activeEdgeCount,
      tornEdgeCount: this.tornEdgeCount,
      tornThisStep,
      maxStrain,
      sdfContactCount,
      minTetVolumeRatio: minTetVolRatio,
      rigidCoupling: {
        linearImpulse: rigidLin,
        angularImpulse: rigidAng,
        contactCount: sdfContactCount
      }
    };
  }
}
