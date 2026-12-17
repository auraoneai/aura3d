/**
 * Aura3D 6.4.0 — WP-04: GPU Screen-Space & Forward+ Clustered PBR Decal System.
 *
 * Dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) deferred/clustered OBB decals:
 * - Back-face-culled unit OBB cube with inverse depth test (camera-inside-box safe)
 * - Analytic `decalToWorld` & `worldToDecal` 4x4 column-major OBB matrices
 * - Grazing-angle normal fade (`fadeAngleDeg`, default 65 deg)
 * - Reoriented Normal Mapping (RNM) normal blending (Hill & Barre-Brisebois)
 * - Independent PBR channel masks (`albedo`, `normal`, `roughness`, `metallic`, `emissive`)
 * - Deterministic FIFO TTL ring-buffer eviction (`GpuDecalPool`) with zero steady-frame allocations
 * - Forward+ exponential-Z 3D frustum cluster binning supporting 1,000+ simultaneous decals
 *
 * Zero top-level side effects, zero Three.js dependencies, zero silent no-ops.
 */

export type GpuDecalVec3 = readonly [number, number, number];

export type GpuDecalMode = "auto" | "clustered-wgsl" | "screen-space";

export interface GpuDecalChannelMasks {
  readonly albedo?: number;
  readonly normal?: number;
  readonly roughness?: number;
  readonly metallic?: number;
  readonly emissive?: number;
}

export interface NormalizedGpuDecalChannelMasks {
  readonly albedo: number;
  readonly normal: number;
  readonly roughness: number;
  readonly metallic: number;
  readonly emissive: number;
}

export interface GpuDecalSpec {
  /** Texture key / URL / handle id for decal albedo. */
  readonly texture: string;
  /** Optional tangent-space normal map key / URL. */
  readonly normalMap?: string;
  /** Optional roughness map key / URL. */
  readonly roughnessMap?: string;
  /** World-space OBB center. */
  readonly position: GpuDecalVec3;
  /** Surface normal the decal projects along (normalized internally). */
  readonly normal: GpuDecalVec3;
  /** Full OBB dimensions `[width, height, depth]` in world units (must be > 0). */
  readonly size: GpuDecalVec3;
  /** In-plane rotation around `normal` in radians (default `0`). */
  readonly rotation?: number;
  /** Optional up-axis hint for tangent frame construction (default `[0, 1, 0]`). */
  readonly upHint?: GpuDecalVec3;
  /** Independent PBR channel blend weights in `[0, 1]`. */
  readonly channels?: GpuDecalChannelMasks;
  /** Grazing-angle cutoff in degrees in `(0, 90]` (default `65`). Fragments >= this angle fade to 0. */
  readonly fadeAngleDeg?: number;
  /** Smooth angular fade transition band width in degrees (default `min(15, fadeAngleDeg * 0.3)`). */
  readonly fadeSoftnessDeg?: number;
  /** Optional time-to-live in seconds (`Infinity` / omitted = permanent until ring eviction). */
  readonly ttlSeconds?: number;
  /** Optional end-of-life fade-out window in seconds (default `0`). */
  readonly fadeOutSeconds?: number;
  /** Base opacity multiplier in `(0, 1]` (default `1`). */
  readonly opacity?: number;
  /** Rendering mode (`"auto" | "clustered-wgsl" | "screen-space"`, default `"auto"`). */
  readonly mode?: GpuDecalMode;
}

export interface GpuDecalObbBasis {
  readonly right: GpuDecalVec3;
  readonly up: GpuDecalVec3;
  readonly normal: GpuDecalVec3;
}

export interface GpuDecalDescriptor {
  readonly texture: string;
  readonly normalMap?: string;
  readonly roughnessMap?: string;
  readonly position: GpuDecalVec3;
  readonly normal: GpuDecalVec3;
  readonly size: GpuDecalVec3;
  readonly rotation: number;
  readonly basis: GpuDecalObbBasis;
  /** Column-major 4x4 matrix mapping local unit cube `[-0.5, 0.5]^3` to world space. */
  readonly decalToWorld: Float32Array;
  /** Exact analytic column-major 4x4 inverse mapping world space to local OBB `[-0.5, 0.5]^3`. */
  readonly worldToDecal: Float32Array;
  readonly channels: NormalizedGpuDecalChannelMasks;
  readonly fadeAngleDeg: number;
  readonly fadeSoftnessDeg: number;
  /** `cos(radians(fadeAngleDeg))`: dot(surfaceNormal, decalNormal) <= cosCutoff yields 0. */
  readonly cosCutoff: number;
  /** `cos(radians(max(0, fadeAngleDeg - fadeSoftnessDeg)))`: full opacity above this alignment. */
  readonly cosStart: number;
  readonly ttlSeconds: number;
  readonly fadeOutSeconds: number;
  readonly opacity: number;
  readonly mode: GpuDecalMode;
  /** Conservative world-space bounding sphere radius `0.5 * |size|`. */
  readonly boundingRadius: number;
}

export interface GpuDecalProjectionSample {
  readonly local: readonly [number, number, number];
  readonly uv: readonly [number, number];
  readonly inside: boolean;
}

export interface GpuDecalRenderState {
  readonly cullMode: "front";
  readonly depthTest: true;
  readonly depthWrite: false;
  readonly depthCompare: "greater-equal" | "less-equal";
  readonly blend: true;
  readonly blendMode: "alpha";
}

export interface GpuDecalUnitCubeGeometry {
  /** 8 corner positions of `[-0.5, 0.5]^3` (24 floats). */
  readonly positions: Float32Array;
  /** 12 CCW outward-facing triangles (36 indices). */
  readonly indices: Uint16Array;
  readonly vertexCount: 8;
  readonly indexCount: 36;
}

export interface GpuDecalEntry {
  readonly id: number;
  readonly slotIndex: number;
  readonly descriptor: GpuDecalDescriptor;
  readonly spawnedAtSeconds: number;
  readonly ageSeconds: number;
  readonly ttlSeconds: number;
  readonly remainingTtlSeconds: number;
  readonly effectiveOpacity: number;
}

export interface GpuDecalStepResult {
  readonly expiredIds: readonly number[];
  readonly liveCount: number;
  readonly elapsedSeconds: number;
}

export interface GpuDecalClusterConfig {
  /** Screen-space tile size in pixels (`16 | 32 | 64`, default `64`). */
  readonly tileSize?: 16 | 32 | 64;
  /** Number of exponential-Z frustum depth slices (default `24`). */
  readonly depthSlices?: number;
  /** Maximum decal indices stored per cluster (default `64`). */
  readonly maxDecalsPerCluster?: number;
}

export interface GpuDecalPoolOptions {
  /** Maximum simultaneous live decals in the ring buffer (`[1, 16384]`, default `1024`). */
  readonly maxDecals?: number;
  /** Default rendering mode when spec omits `mode` (default `"auto"`). */
  readonly defaultMode?: GpuDecalMode;
  /** Default Forward+ cluster grid settings. */
  readonly clusterConfig?: GpuDecalClusterConfig;
}

export interface GpuDecalClusterBinParams {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  /** Column-major 4x4 camera view matrix (world -> view, right-handed `-Z` forward). */
  readonly viewMatrix: ArrayLike<number>;
  /** Column-major 4x4 camera projection matrix (view -> clip). */
  readonly projectionMatrix: ArrayLike<number>;
  /** Camera near clip plane distance (> 0). */
  readonly near: number;
  /** Camera far clip plane distance (> near). */
  readonly far: number;
  readonly tileSize?: 16 | 32 | 64;
  readonly depthSlices?: number;
  readonly maxDecalsPerCluster?: number;
}

export interface GpuDecalClusterGridResult {
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly depthSlices: number;
  readonly tileSize: number;
  readonly clusterCount: number;
  readonly near: number;
  readonly far: number;
  /** `depthSlices / ln(far / near)` used by WGSL/GLSL exponential-Z cluster lookup. */
  readonly zScale: number;
  /** `-(depthSlices * ln(near)) / ln(far / near)` used by WGSL/GLSL exponential-Z cluster lookup. */
  readonly zBias: number;
  /** Paired `(offset, count)` per cluster (`clusterCount * 2` uint32s). */
  readonly clusterHeaders: Uint32Array;
  /** Flat array of decal instance indices referenced by `clusterHeaders`. */
  readonly decalIndexList: Uint32Array;
  readonly totalDecals: number;
  readonly visibleDecals: number;
  readonly culledDecals: number;
  readonly totalReferences: number;
  readonly maxDecalsInCluster: number;
  readonly overBudgetClusters: number;
  /** Helper to read decal indices binned into `(tileX, tileY, sliceZ)`. */
  getClusterDecals(tileX: number, tileY: number, sliceZ: number): Uint32Array;
}

export interface GpuDecalPackedInstances {
  readonly data: Float32Array;
  readonly count: number;
  readonly strideFloats: number;
}

export interface DualShaderStagePair {
  readonly vertex: string;
  readonly fragment: string;
}

/** Per-instance packed float count: decalToWorld(16) + worldToDecal(16) + channelMask0(4) + params(4) = 40 floats (160 B). */
export const GPU_DECAL_INSTANCE_FLOATS = 40;
export const GPU_DECAL_DEFAULT_FADE_ANGLE_DEG = 65;
export const GPU_DECAL_DEFAULT_POOL_CAPACITY = 1024;
export const GPU_DECAL_MAX_POOL_CAPACITY = 16384;
export const GPU_DECAL_DEFAULT_TILE_SIZE = 64 as const;
export const GPU_DECAL_DEFAULT_DEPTH_SLICES = 24;
export const GPU_DECAL_DEFAULT_MAX_PER_CLUSTER = 64;

const VALID_DECAL_MODES: readonly GpuDecalMode[] = ["auto", "clustered-wgsl", "screen-space"] as const;
const VALID_TILE_SIZES = new Set<number>([16, 32, 64]);
const DEG_TO_RAD = Math.PI / 180;

/**
 * Unit OBB cube `[-0.5, 0.5]^3` with outward-facing CCW triangles.
 * Rendered with `cullMode: "front"` (back faces visible) + inverse depth test so the decal
 * remains intact even when the camera moves inside the OBB volume.
 */
export const GPU_DECAL_UNIT_CUBE: GpuDecalUnitCubeGeometry = Object.freeze({
  positions: new Float32Array([
    -0.5, -0.5, -0.5, // 0
     0.5, -0.5, -0.5, // 1
     0.5,  0.5, -0.5, // 2
    -0.5,  0.5, -0.5, // 3
    -0.5, -0.5,  0.5, // 4
     0.5, -0.5,  0.5, // 5
     0.5,  0.5,  0.5, // 6
    -0.5,  0.5,  0.5  // 7
  ]),
  indices: new Uint16Array([
    // +Z front
    4, 5, 6, 4, 6, 7,
    // -Z back
    1, 0, 3, 1, 3, 2,
    // +X right
    5, 1, 2, 5, 2, 6,
    // -X left
    0, 4, 7, 0, 7, 3,
    // +Y top
    7, 6, 2, 7, 2, 3,
    // -Y bottom
    0, 1, 5, 0, 5, 4
  ]),
  vertexCount: 8,
  indexCount: 36
});

/**
 * Camera-inside-box safe render state for screen-space OBB deferred decals:
 * front faces are culled (`cullMode: "front"`) so back faces rasterize even if the camera
 * penetrates the box, and inverse depth comparison (`greater-equal` for standard `[0, 1]`
 * depth, `less-equal` for reversed-Z) passes only where scene geometry lies in front of the
 * back face.
 */
export function getGpuDecalRenderState(reversedDepth = false): GpuDecalRenderState {
  return {
    cullMode: "front",
    depthTest: true,
    depthWrite: false,
    depthCompare: reversedDepth ? "less-equal" : "greater-equal",
    blend: true,
    blendMode: "alpha"
  };
}

export const GPU_DECAL_SCREEN_SPACE_RENDER_STATE: GpuDecalRenderState = Object.freeze(
  getGpuDecalRenderState(false)
);

/* ========================================================================= */
/* Validation & Math Utilities                                               */
/* ========================================================================= */

function assertFiniteVec3(v: unknown, label: string): GpuDecalVec3 {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    typeof v[0] !== "number" ||
    typeof v[1] !== "number" ||
    typeof v[2] !== "number" ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new RangeError(`GpuDecalSystem: ${label} must be a tuple of 3 finite numbers.`);
  }
  return [v[0], v[1], v[2]];
}

function assertPositiveVec3(v: unknown, label: string): GpuDecalVec3 {
  const vec = assertFiniteVec3(v, label);
  if (vec[0] <= 0 || vec[1] <= 0 || vec[2] <= 0) {
    throw new RangeError(`GpuDecalSystem: ${label} components must all be finite and > 0.`);
  }
  return vec;
}

function normalizeVec3(v: GpuDecalVec3, label: string): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-8) {
    throw new RangeError(`GpuDecalSystem: ${label} must be non-zero.`);
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

function assertUnitRange(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(`GpuDecalSystem: ${label} must be finite and in [0, 1], received ${value}.`);
  }
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Construct orthonormal right-handed decal basis `(right, up, normal)` plus exact
 * column-major 4x4 `decalToWorld` and analytic inverse `worldToDecal` matrices.
 */
export function buildDecalObbMatrices(
  position: GpuDecalVec3,
  normal: GpuDecalVec3,
  size: GpuDecalVec3,
  rotation = 0,
  upHint: GpuDecalVec3 = [0, 1, 0]
): {
  readonly basis: GpuDecalObbBasis;
  readonly decalToWorld: Float32Array;
  readonly worldToDecal: Float32Array;
} {
  const pos = assertFiniteVec3(position, "position");
  const n = normalizeVec3(assertFiniteVec3(normal, "normal"), "normal");
  const sz = assertPositiveVec3(size, "size");
  if (!Number.isFinite(rotation)) {
    throw new RangeError("GpuDecalSystem: rotation must be finite.");
  }
  const hint = normalizeVec3(assertFiniteVec3(upHint, "upHint"), "upHint");

  // Pick a reference up vector guaranteed not collinear with normal
  const dotHint = Math.abs(n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2]);
  const ref: [number, number, number] =
    dotHint > 0.999
      ? Math.abs(n[0]) < 0.9
        ? [1, 0, 0]
        : [0, 0, 1]
      : hint;

  // baseRight = normalize(cross(ref, n))
  const brx = ref[1] * n[2] - ref[2] * n[1];
  const bry = ref[2] * n[0] - ref[0] * n[2];
  const brz = ref[0] * n[1] - ref[1] * n[0];
  const brLen = Math.hypot(brx, bry, brz);
  const r0x = brx / brLen;
  const r0y = bry / brLen;
  const r0z = brz / brLen;

  // baseUp = cross(n, baseRight) -> guarantees dot(cross(right, up), n) = +1
  const u0x = n[1] * r0z - n[2] * r0y;
  const u0y = n[2] * r0x - n[0] * r0z;
  const u0z = n[0] * r0y - n[1] * r0x;

  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const rx = c * r0x + s * u0x;
  const ry = c * r0y + s * u0y;
  const rz = c * r0z + s * u0z;

  const ux = -s * r0x + c * u0x;
  const uy = -s * r0y + c * u0y;
  const uz = -s * r0z + c * u0z;

  const nx = n[0];
  const ny = n[1];
  const nz = n[2];

  const [w, h, d] = sz;
  const invW = 1 / w;
  const invH = 1 / h;
  const invD = 1 / d;

  // Column-major decalToWorld = T(pos) * R * S(w, h, d)
  const decalToWorld = new Float32Array(16);
  decalToWorld[0] = rx * w;
  decalToWorld[1] = ry * w;
  decalToWorld[2] = rz * w;
  decalToWorld[3] = 0;

  decalToWorld[4] = ux * h;
  decalToWorld[5] = uy * h;
  decalToWorld[6] = uz * h;
  decalToWorld[7] = 0;

  decalToWorld[8] = nx * d;
  decalToWorld[9] = ny * d;
  decalToWorld[10] = nz * d;
  decalToWorld[11] = 0;

  decalToWorld[12] = pos[0];
  decalToWorld[13] = pos[1];
  decalToWorld[14] = pos[2];
  decalToWorld[15] = 1;

  // Exact analytic inverse: worldToDecal = S(1/w, 1/h, 1/d) * R^T * T(-pos)
  const dotR = rx * pos[0] + ry * pos[1] + rz * pos[2];
  const dotU = ux * pos[0] + uy * pos[1] + uz * pos[2];
  const dotN = nx * pos[0] + ny * pos[1] + nz * pos[2];

  const worldToDecal = new Float32Array(16);
  worldToDecal[0] = rx * invW;
  worldToDecal[1] = ux * invH;
  worldToDecal[2] = nx * invD;
  worldToDecal[3] = 0;

  worldToDecal[4] = ry * invW;
  worldToDecal[5] = uy * invH;
  worldToDecal[6] = ny * invD;
  worldToDecal[7] = 0;

  worldToDecal[8] = rz * invW;
  worldToDecal[9] = uz * invH;
  worldToDecal[10] = nz * invD;
  worldToDecal[11] = 0;

  worldToDecal[12] = -dotR * invW;
  worldToDecal[13] = -dotU * invH;
  worldToDecal[14] = -dotN * invD;
  worldToDecal[15] = 1;

  return {
    basis: {
      right: [rx, ry, rz],
      up: [ux, uy, uz],
      normal: [nx, ny, nz]
    },
    decalToWorld,
    worldToDecal
  };
}

/** Transform a 3D point by a column-major 4x4 affine matrix. */
export function transformPointMat4(m: ArrayLike<number>, p: GpuDecalVec3): [number, number, number] {
  const x = p[0];
  const y = p[1];
  const z = p[2];
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
  ];
}

/** Multiply two column-major 4x4 matrices `out = a * b`. */
export function multiplyMat4(a: ArrayLike<number>, b: ArrayLike<number>, out = new Float32Array(16)): Float32Array {
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4 + 0]!;
    const b1 = b[col * 4 + 1]!;
    const b2 = b[col * 4 + 2]!;
    const b3 = b[col * 4 + 3]!;
    out[col * 4 + 0] = a[0]! * b0 + a[4]! * b1 + a[8]! * b2 + a[12]! * b3;
    out[col * 4 + 1] = a[1]! * b0 + a[5]! * b1 + a[9]! * b2 + a[13]! * b3;
    out[col * 4 + 2] = a[2]! * b0 + a[6]! * b1 + a[10]! * b2 + a[14]! * b3;
    out[col * 4 + 3] = a[3]! * b0 + a[7]! * b1 + a[11]! * b2 + a[15]! * b3;
  }
  return out;
}

/** Project a world-space point into a decal's local OBB `[-0.5, 0.5]^3` and `[0, 1]^2` UV space. */
export function projectWorldPointToDecalUv(
  descriptor: Pick<GpuDecalDescriptor, "worldToDecal">,
  worldPoint: GpuDecalVec3
): GpuDecalProjectionSample {
  const local = transformPointMat4(descriptor.worldToDecal, worldPoint);
  const inside =
    Math.abs(local[0]) <= 0.5 + 1e-6 &&
    Math.abs(local[1]) <= 0.5 + 1e-6 &&
    Math.abs(local[2]) <= 0.5 + 1e-6;
  return {
    local,
    uv: [local[0] + 0.5, 0.5 - local[1]],
    inside
  };
}

/**
 * Evaluate grazing-angle fade weight in `[0, 1]` matching both GLSL and WGSL shaders.
 * Returns strictly `0` when the angle between `surfaceNormal` and `decalNormal` is >= `fadeAngleDeg`.
 */
export function computeDecalAngleFade(
  surfaceNormal: GpuDecalVec3,
  decalNormal: GpuDecalVec3,
  fadeAngleDeg = GPU_DECAL_DEFAULT_FADE_ANGLE_DEG,
  fadeSoftnessDeg?: number
): number {
  if (!Number.isFinite(fadeAngleDeg) || fadeAngleDeg <= 0 || fadeAngleDeg > 90) {
    throw new RangeError(`GpuDecalSystem: fadeAngleDeg must be in (0, 90], received ${fadeAngleDeg}.`);
  }
  const softness = fadeSoftnessDeg ?? Math.min(15, fadeAngleDeg * 0.3);
  if (!Number.isFinite(softness) || softness < 0 || softness > fadeAngleDeg) {
    throw new RangeError(`GpuDecalSystem: fadeSoftnessDeg must be in [0, fadeAngleDeg], received ${softness}.`);
  }
  const sn = normalizeVec3(assertFiniteVec3(surfaceNormal, "surfaceNormal"), "surfaceNormal");
  const dn = normalizeVec3(assertFiniteVec3(decalNormal, "decalNormal"), "decalNormal");
  const alignment = sn[0] * dn[0] + sn[1] * dn[1] + sn[2] * dn[2];
  const cosCutoff = Math.cos(fadeAngleDeg * DEG_TO_RAD);
  if (alignment <= cosCutoff + 1e-7) return 0;
  const startDeg = Math.max(0, fadeAngleDeg - softness);
  const cosStart = Math.cos(startDeg * DEG_TO_RAD);
  return smoothstep(cosCutoff, cosStart, alignment);
}

/**
 * Reoriented Normal Mapping (RNM) normal blending (Hill & Barre-Brisebois 2012).
 * Exact CPU twin of `a3dBlendNormalsRnm` in the GLSL ES 3.00 and WGSL shaders.
 */
export function blendNormalsRnm(
  baseNormal: GpuDecalVec3,
  detailNormal: GpuDecalVec3,
  weight = 1
): [number, number, number] {
  assertUnitRange(weight, "RNM blend weight");
  const bn = normalizeVec3(assertFiniteVec3(baseNormal, "baseNormal"), "baseNormal");
  const dn = normalizeVec3(assertFiniteVec3(detailNormal, "detailNormal"), "detailNormal");
  if (weight <= 0) return bn;

  // Lerp detail normal toward identity [0, 0, 1] by weight before RNM rotation
  let dx = dn[0] * weight;
  let dy = dn[1] * weight;
  let dz = dn[2] * weight + (1 - weight);
  const dLen = Math.hypot(dx, dy, dz) || 1;
  dx /= dLen;
  dy /= dLen;
  dz /= dLen;

  const tx = bn[0];
  const ty = bn[1];
  const tz = bn[2] + 1;
  const ux = -dx;
  const uy = -dy;
  const uz = dz;

  const k = (tx * ux + ty * uy + tz * uz) / Math.max(tz, 1e-4);
  const rx = tx * k - ux;
  const ry = ty * k - uy;
  const rz = tz * k - uz;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  return [rx / rLen, ry / rLen, rz / rLen];
}

/**
 * Validate and create an immutable `GpuDecalDescriptor` with exact OBB inverse matrices,
 * grazing-angle fade cosines, and independent 5-channel PBR masks.
 */
export function createGpuDecalDescriptor(spec: GpuDecalSpec): GpuDecalDescriptor {
  if (!spec || typeof spec !== "object") {
    throw new RangeError("GpuDecalSystem: decal spec must be an object.");
  }
  if (typeof spec.texture !== "string" || spec.texture.trim().length === 0) {
    throw new RangeError("GpuDecalSystem: texture must be a non-empty string.");
  }
  if (spec.normalMap !== undefined && (typeof spec.normalMap !== "string" || spec.normalMap.trim().length === 0)) {
    throw new RangeError("GpuDecalSystem: normalMap must be a non-empty string when provided.");
  }
  if (spec.roughnessMap !== undefined && (typeof spec.roughnessMap !== "string" || spec.roughnessMap.trim().length === 0)) {
    throw new RangeError("GpuDecalSystem: roughnessMap must be a non-empty string when provided.");
  }

  const mode: GpuDecalMode = spec.mode ?? "auto";
  if (!VALID_DECAL_MODES.includes(mode)) {
    throw new RangeError(`GpuDecalSystem: unsupported mode "${String(mode)}". Expected ${VALID_DECAL_MODES.join(" | ")}.`);
  }

  const fadeAngleDeg = spec.fadeAngleDeg ?? GPU_DECAL_DEFAULT_FADE_ANGLE_DEG;
  if (!Number.isFinite(fadeAngleDeg) || fadeAngleDeg <= 0 || fadeAngleDeg > 90) {
    throw new RangeError(`GpuDecalSystem: fadeAngleDeg must be in (0, 90], received ${fadeAngleDeg}.`);
  }
  const fadeSoftnessDeg = spec.fadeSoftnessDeg ?? Math.min(15, fadeAngleDeg * 0.3);
  if (!Number.isFinite(fadeSoftnessDeg) || fadeSoftnessDeg < 0 || fadeSoftnessDeg > fadeAngleDeg) {
    throw new RangeError(`GpuDecalSystem: fadeSoftnessDeg must be in [0, fadeAngleDeg], received ${fadeSoftnessDeg}.`);
  }

  const ttlSeconds = spec.ttlSeconds ?? Number.POSITIVE_INFINITY;
  if (ttlSeconds !== Number.POSITIVE_INFINITY && (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0)) {
    throw new RangeError(`GpuDecalSystem: ttlSeconds must be positive or Infinity, received ${ttlSeconds}.`);
  }
  const fadeOutSeconds = spec.fadeOutSeconds ?? 0;
  if (!Number.isFinite(fadeOutSeconds) || fadeOutSeconds < 0) {
    throw new RangeError(`GpuDecalSystem: fadeOutSeconds must be finite and >= 0, received ${fadeOutSeconds}.`);
  }

  const opacity = spec.opacity ?? 1;
  if (!Number.isFinite(opacity) || opacity <= 0 || opacity > 1) {
    throw new RangeError(`GpuDecalSystem: opacity must be in (0, 1], received ${opacity}.`);
  }

  const rawChannels = spec.channels;
  const channels: NormalizedGpuDecalChannelMasks = {
    albedo: assertUnitRange(rawChannels?.albedo ?? 1, "channels.albedo"),
    normal: assertUnitRange(rawChannels?.normal ?? (spec.normalMap ? 1 : 0), "channels.normal"),
    roughness: assertUnitRange(rawChannels?.roughness ?? (spec.roughnessMap ? 1 : 0), "channels.roughness"),
    metallic: assertUnitRange(rawChannels?.metallic ?? 0, "channels.metallic"),
    emissive: assertUnitRange(rawChannels?.emissive ?? 0, "channels.emissive")
  };

  const rotation = spec.rotation ?? 0;
  const position = assertFiniteVec3(spec.position, "position");
  const size = assertPositiveVec3(spec.size, "size");
  const { basis, decalToWorld, worldToDecal } = buildDecalObbMatrices(
    position,
    spec.normal,
    size,
    rotation,
    spec.upHint
  );

  const cosCutoff = Math.cos(fadeAngleDeg * DEG_TO_RAD);
  const cosStart = Math.cos(Math.max(0, fadeAngleDeg - fadeSoftnessDeg) * DEG_TO_RAD);
  const boundingRadius = 0.5 * Math.hypot(size[0], size[1], size[2]);

  return {
    texture: spec.texture,
    ...(spec.normalMap !== undefined ? { normalMap: spec.normalMap } : {}),
    ...(spec.roughnessMap !== undefined ? { roughnessMap: spec.roughnessMap } : {}),
    position,
    normal: basis.normal,
    size,
    rotation,
    basis,
    decalToWorld,
    worldToDecal,
    channels,
    fadeAngleDeg,
    fadeSoftnessDeg,
    cosCutoff,
    cosStart,
    ttlSeconds,
    fadeOutSeconds,
    opacity,
    mode,
    boundingRadius
  };
}

/* ========================================================================= */
/* Forward+ Exponential-Z Frustum Cluster Binning                            */
/* ========================================================================= */

/** Compute the exponential-Z slice index in `[0, depthSlices - 1]` for positive view-space depth. */
export function computeExponentialZSlice(
  viewDepth: number,
  near: number,
  far: number,
  depthSlices = GPU_DECAL_DEFAULT_DEPTH_SLICES
): number {
  if (!Number.isFinite(near) || !Number.isFinite(far) || near <= 0 || far <= near) {
    throw new RangeError("GpuDecalSystem: cluster near/far must satisfy 0 < near < far.");
  }
  if (!Number.isInteger(depthSlices) || depthSlices <= 0) {
    throw new RangeError("GpuDecalSystem: depthSlices must be a positive integer.");
  }
  if (!Number.isFinite(viewDepth) || viewDepth <= near) return 0;
  if (viewDepth >= far) return depthSlices - 1;
  const ratio = Math.log(viewDepth / near) / Math.log(far / near);
  return Math.max(0, Math.min(depthSlices - 1, Math.floor(ratio * depthSlices)));
}

/** Return the `[zNear, zFar]` view-space depth bounds of exponential-Z slice `sliceIndex`. */
export function computeClusterSliceDepthRange(
  sliceIndex: number,
  near: number,
  far: number,
  depthSlices = GPU_DECAL_DEFAULT_DEPTH_SLICES
): readonly [number, number] {
  if (!Number.isFinite(near) || !Number.isFinite(far) || near <= 0 || far <= near) {
    throw new RangeError("GpuDecalSystem: cluster near/far must satisfy 0 < near < far.");
  }
  if (!Number.isInteger(depthSlices) || depthSlices <= 0) {
    throw new RangeError("GpuDecalSystem: depthSlices must be a positive integer.");
  }
  if (!Number.isInteger(sliceIndex) || sliceIndex < 0 || sliceIndex >= depthSlices) {
    throw new RangeError(`GpuDecalSystem: sliceIndex must be in [0, ${depthSlices - 1}].`);
  }
  const fOverN = far / near;
  const z0 = near * Math.pow(fOverN, sliceIndex / depthSlices);
  const z1 = near * Math.pow(fOverN, (sliceIndex + 1) / depthSlices);
  return [z0, z1];
}

/**
 * Bin an array of GPU decal descriptors into a Forward+ exponential-Z 3D frustum cluster grid.
 * Shares the exact exponential-Z frustum geometry of Aura3D Forward+ clustered lighting and
 * scales cleanly to 1,000+ simultaneous decals.
 */
export function binGpuDecalsToClusters(
  descriptors: readonly GpuDecalDescriptor[],
  params: GpuDecalClusterBinParams
): GpuDecalClusterGridResult {
  const { viewportWidth, viewportHeight, viewMatrix, projectionMatrix, near, far } = params;
  if (!Number.isInteger(viewportWidth) || viewportWidth <= 0 || !Number.isInteger(viewportHeight) || viewportHeight <= 0) {
    throw new RangeError("GpuDecalSystem: viewportWidth and viewportHeight must be positive integers.");
  }
  if (!viewMatrix || viewMatrix.length < 16 || !projectionMatrix || projectionMatrix.length < 16) {
    throw new RangeError("GpuDecalSystem: viewMatrix and projectionMatrix must contain 16 finite numbers.");
  }
  if (!Number.isFinite(near) || !Number.isFinite(far) || near <= 0 || far <= near) {
    throw new RangeError("GpuDecalSystem: near and far must satisfy 0 < near < far.");
  }
  const tileSize = params.tileSize ?? GPU_DECAL_DEFAULT_TILE_SIZE;
  if (!VALID_TILE_SIZES.has(tileSize)) {
    throw new RangeError(`GpuDecalSystem: tileSize must be 16, 32, or 64, received ${tileSize}.`);
  }
  const depthSlices = params.depthSlices ?? GPU_DECAL_DEFAULT_DEPTH_SLICES;
  if (!Number.isInteger(depthSlices) || depthSlices < 1 || depthSlices > 128) {
    throw new RangeError(`GpuDecalSystem: depthSlices must be an integer in [1, 128], received ${depthSlices}.`);
  }
  const maxPerCluster = params.maxDecalsPerCluster ?? GPU_DECAL_DEFAULT_MAX_PER_CLUSTER;
  if (!Number.isInteger(maxPerCluster) || maxPerCluster < 1 || maxPerCluster > 512) {
    throw new RangeError(`GpuDecalSystem: maxDecalsPerCluster must be an integer in [1, 512], received ${maxPerCluster}.`);
  }

  const gridWidth = Math.max(1, Math.ceil(viewportWidth / tileSize));
  const gridHeight = Math.max(1, Math.ceil(viewportHeight / tileSize));
  const clusterCount = gridWidth * gridHeight * depthSlices;

  const logFarOverNear = Math.log(far / near);
  const zScale = depthSlices / logFarOverNear;
  const zBias = -(depthSlices * Math.log(near)) / logFarOverNear;

  const vp = multiplyMat4(projectionMatrix, viewMatrix);
  const buckets: number[][] = Array.from({ length: clusterCount }, () => []);
  const overBudgetSet = new Set<number>();

  let visibleDecals = 0;
  let culledDecals = 0;
  let totalReferences = 0;

  for (let dIdx = 0; dIdx < descriptors.length; dIdx += 1) {
    const d = descriptors[dIdx]!;
    const m = d.decalToWorld;

    let minSx = Number.POSITIVE_INFINITY;
    let maxSx = Number.NEGATIVE_INFINITY;
    let minSy = Number.POSITIVE_INFINITY;
    let maxSy = Number.NEGATIVE_INFINITY;
    let minViewDepth = Number.POSITIVE_INFINITY;
    let maxViewDepth = Number.NEGATIVE_INFINITY;
    let behindNearCount = 0;
    let behindEyeCount = 0;

    // Project all 8 OBB corners
    for (let c = 0; c < 8; c += 1) {
      const lx = (c & 1) ? 0.5 : -0.5;
      const ly = (c & 2) ? 0.5 : -0.5;
      const lz = (c & 4) ? 0.5 : -0.5;

      const wx = m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]!;
      const wy = m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]!;
      const wz = m[2]! * lx + m[6]! * ly + m[10]! * lz + m[14]!;

      // Right-handed camera view space: positive depth = -viewZ
      const vz = viewMatrix[2]! * wx + viewMatrix[6]! * wy + viewMatrix[10]! * wz + viewMatrix[14]!;
      const viewDepth = -vz;
      if (viewDepth < minViewDepth) minViewDepth = viewDepth;
      if (viewDepth > maxViewDepth) maxViewDepth = viewDepth;
      if (viewDepth <= near) behindNearCount += 1;
      if (viewDepth <= 1e-5) {
        behindEyeCount += 1;
        continue;
      }

      const cx = vp[0]! * wx + vp[4]! * wy + vp[8]! * wz + vp[12]!;
      const cy = vp[1]! * wx + vp[5]! * wy + vp[9]! * wz + vp[13]!;
      const cw = vp[3]! * wx + vp[7]! * wy + vp[11]! * wz + vp[15]!;
      if (cw <= 1e-6) {
        behindEyeCount += 1;
        continue;
      }
      const ndcX = cx / cw;
      const ndcY = cy / cw;
      const sx = (ndcX * 0.5 + 0.5) * viewportWidth;
      const sy = (ndcY * 0.5 + 0.5) * viewportHeight;
      if (sx < minSx) minSx = sx;
      if (sx > maxSx) maxSx = sx;
      if (sy < minSy) minSy = sy;
      if (sy > maxSy) maxSy = sy;
    }

    // Completely behind near plane or past far plane -> cull
    if (maxViewDepth <= near || minViewDepth >= far) {
      culledDecals += 1;
      continue;
    }

    let minTx: number;
    let maxTx: number;
    let minTy: number;
    let maxTy: number;

    if (behindEyeCount > 0 || behindNearCount > 0) {
      // Camera inside or straddling near plane: conservative full-tile coverage
      minTx = 0;
      maxTx = gridWidth - 1;
      minTy = 0;
      maxTy = gridHeight - 1;
    } else {
      if (maxSx < 0 || minSx >= viewportWidth || maxSy < 0 || minSy >= viewportHeight) {
        culledDecals += 1;
        continue;
      }
      minTx = Math.max(0, Math.min(gridWidth - 1, Math.floor(minSx / tileSize)));
      maxTx = Math.max(0, Math.min(gridWidth - 1, Math.floor(maxSx / tileSize)));
      minTy = Math.max(0, Math.min(gridHeight - 1, Math.floor(minSy / tileSize)));
      maxTy = Math.max(0, Math.min(gridHeight - 1, Math.floor(maxSy / tileSize)));
    }

    const minTz = computeExponentialZSlice(Math.max(near, minViewDepth), near, far, depthSlices);
    const maxTz = computeExponentialZSlice(Math.min(far, maxViewDepth), near, far, depthSlices);

    visibleDecals += 1;
    for (let tz = minTz; tz <= maxTz; tz += 1) {
      const zBase = tz * gridHeight;
      for (let ty = minTy; ty <= maxTy; ty += 1) {
        const rowBase = (zBase + ty) * gridWidth;
        for (let tx = minTx; tx <= maxTx; tx += 1) {
          const clusterIdx = rowBase + tx;
          const bucket = buckets[clusterIdx]!;
          if (bucket.length < maxPerCluster) {
            bucket.push(dIdx);
            totalReferences += 1;
          } else {
            overBudgetSet.add(clusterIdx);
          }
        }
      }
    }
  }

  const clusterHeaders = new Uint32Array(clusterCount * 2);
  const decalIndexList = new Uint32Array(totalReferences);
  let cursor = 0;
  let maxDecalsInCluster = 0;

  for (let i = 0; i < clusterCount; i += 1) {
    const bucket = buckets[i]!;
    const count = bucket.length;
    if (count > maxDecalsInCluster) maxDecalsInCluster = count;
    clusterHeaders[i * 2] = cursor;
    clusterHeaders[i * 2 + 1] = count;
    for (let j = 0; j < count; j += 1) {
      decalIndexList[cursor++] = bucket[j]!;
    }
  }

  return {
    gridWidth,
    gridHeight,
    depthSlices,
    tileSize,
    clusterCount,
    near,
    far,
    zScale,
    zBias,
    clusterHeaders,
    decalIndexList,
    totalDecals: descriptors.length,
    visibleDecals,
    culledDecals,
    totalReferences,
    maxDecalsInCluster,
    overBudgetClusters: overBudgetSet.size,
    getClusterDecals(tileX: number, tileY: number, sliceZ: number): Uint32Array {
      if (
        !Number.isInteger(tileX) || tileX < 0 || tileX >= gridWidth ||
        !Number.isInteger(tileY) || tileY < 0 || tileY >= gridHeight ||
        !Number.isInteger(sliceZ) || sliceZ < 0 || sliceZ >= depthSlices
      ) {
        throw new RangeError(
          `GpuDecalSystem: cluster coordinates (${tileX}, ${tileY}, ${sliceZ}) out of bounds (${gridWidth}x${gridHeight}x${depthSlices}).`
        );
      }
      const idx = (sliceZ * gridHeight + tileY) * gridWidth + tileX;
      const offset = clusterHeaders[idx * 2]!;
      const count = clusterHeaders[idx * 2 + 1]!;
      return decalIndexList.subarray(offset, offset + count);
    }
  };
}

/* ========================================================================= */
/* GpuDecalPool — Deterministic TTL Ring-Buffer Pool                         */
/* ========================================================================= */

interface InternalDecalSlot {
  active: boolean;
  id: number;
  slotIndex: number;
  descriptor: GpuDecalDescriptor | null;
  spawnedAtSeconds: number;
  ageSeconds: number;
}

/**
 * Fixed-capacity GPU decal ring-buffer pool with deterministic FIFO eviction on overflow,
 * exact TTL expiry in `step(dt)`, zero-allocation instance buffer packing, and Forward+
 * exponential-Z cluster binning.
 */
export class GpuDecalPool {
  readonly capacity: number;
  readonly defaultMode: GpuDecalMode;
  readonly clusterConfig: Required<GpuDecalClusterConfig>;

  private readonly slots: InternalDecalSlot[];
  private readonly liveOrder: number[] = []; // slot indices in strict FIFO insertion order
  private readonly idToSlot = new Map<number, number>();
  private readonly packedScratch: Float32Array;
  private readonly freeSlots: number[] = [];

  private nextId = 1;
  private elapsedSeconds = 0;
  private _evictedCount = 0;
  private _expiredCount = 0;
  private _revision = 0;

  constructor(options?: number | GpuDecalPoolOptions) {
    const opts: GpuDecalPoolOptions = typeof options === "number" ? { maxDecals: options } : (options ?? {});
    const maxDecals = opts.maxDecals ?? GPU_DECAL_DEFAULT_POOL_CAPACITY;
    if (!Number.isInteger(maxDecals) || maxDecals < 1 || maxDecals > GPU_DECAL_MAX_POOL_CAPACITY) {
      throw new RangeError(
        `GpuDecalPool: maxDecals must be an integer in [1, ${GPU_DECAL_MAX_POOL_CAPACITY}], received ${maxDecals}.`
      );
    }
    const defaultMode = opts.defaultMode ?? "auto";
    if (!VALID_DECAL_MODES.includes(defaultMode)) {
      throw new RangeError(`GpuDecalPool: unsupported defaultMode "${String(defaultMode)}".`);
    }
    const tileSize = opts.clusterConfig?.tileSize ?? GPU_DECAL_DEFAULT_TILE_SIZE;
    if (!VALID_TILE_SIZES.has(tileSize)) {
      throw new RangeError(`GpuDecalPool: clusterConfig.tileSize must be 16, 32, or 64, received ${tileSize}.`);
    }
    const depthSlices = opts.clusterConfig?.depthSlices ?? GPU_DECAL_DEFAULT_DEPTH_SLICES;
    if (!Number.isInteger(depthSlices) || depthSlices < 1 || depthSlices > 128) {
      throw new RangeError(`GpuDecalPool: clusterConfig.depthSlices must be in [1, 128], received ${depthSlices}.`);
    }
    const maxDecalsPerCluster = opts.clusterConfig?.maxDecalsPerCluster ?? GPU_DECAL_DEFAULT_MAX_PER_CLUSTER;
    if (!Number.isInteger(maxDecalsPerCluster) || maxDecalsPerCluster < 1 || maxDecalsPerCluster > 512) {
      throw new RangeError(`GpuDecalPool: clusterConfig.maxDecalsPerCluster must be in [1, 512], received ${maxDecalsPerCluster}.`);
    }

    this.capacity = maxDecals;
    this.defaultMode = defaultMode;
    this.clusterConfig = { tileSize, depthSlices, maxDecalsPerCluster };
    this.slots = Array.from({ length: maxDecals }, (_, slotIndex) => ({
      active: false,
      id: 0,
      slotIndex,
      descriptor: null,
      spawnedAtSeconds: 0,
      ageSeconds: 0
    }));
    // Pre-fill free slot stack so slot 0 is handed out first
    for (let i = maxDecals - 1; i >= 0; i -= 1) {
      this.freeSlots.push(i);
    }
    this.packedScratch = new Float32Array(maxDecals * GPU_DECAL_INSTANCE_FLOATS);
  }

  get size(): number {
    return this.liveOrder.length;
  }

  get evictedCount(): number {
    return this._evictedCount;
  }

  get expiredCount(): number {
    return this._expiredCount;
  }

  get revision(): number {
    return this._revision;
  }

  get elapsed(): number {
    return this.elapsedSeconds;
  }

  /** Add a decal to the pool; evicts the oldest live decal deterministically when at capacity. */
  add(spec: GpuDecalSpec): GpuDecalEntry {
    const descriptor = createGpuDecalDescriptor({
      ...spec,
      mode: spec.mode ?? this.defaultMode
    });

    let slotIndex: number;
    if (this.freeSlots.length > 0) {
      slotIndex = this.freeSlots.pop()!;
    } else {
      // Ring-buffer FIFO eviction: evict the oldest live decal
      slotIndex = this.liveOrder.shift()!;
      const evicted = this.slots[slotIndex]!;
      this.idToSlot.delete(evicted.id);
      this._evictedCount += 1;
    }

    const id = this.nextId++;
    const slot = this.slots[slotIndex]!;
    slot.active = true;
    slot.id = id;
    slot.descriptor = descriptor;
    slot.spawnedAtSeconds = this.elapsedSeconds;
    slot.ageSeconds = 0;

    this.liveOrder.push(slotIndex);
    this.idToSlot.set(id, slotIndex);
    this._revision += 1;

    return this.toEntry(slot);
  }

  /** Remove a specific decal by id. Returns true if it was live. */
  remove(id: number): boolean {
    const slotIndex = this.idToSlot.get(id);
    if (slotIndex === undefined) return false;
    const slot = this.slots[slotIndex]!;
    slot.active = false;
    slot.descriptor = null;
    this.idToSlot.delete(id);
    const orderIdx = this.liveOrder.indexOf(slotIndex);
    if (orderIdx >= 0) this.liveOrder.splice(orderIdx, 1);
    this.freeSlots.push(slotIndex);
    this._revision += 1;
    return true;
  }

  has(id: number): boolean {
    return this.idToSlot.has(id);
  }

  get(id: number): GpuDecalEntry | undefined {
    const slotIndex = this.idToSlot.get(id);
    if (slotIndex === undefined) return undefined;
    return this.toEntry(this.slots[slotIndex]!);
  }

  /**
   * Advance pool clock by `dt` seconds and deterministically evict every decal whose
   * `ageSeconds >= ttlSeconds`.
   */
  step(dt: number): GpuDecalStepResult {
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`GpuDecalPool.step: dt must be finite and >= 0, received ${dt}.`);
    }
    this.elapsedSeconds += dt;
    const expiredIds: number[] = [];

    if (dt > 0 && this.liveOrder.length > 0) {
      let writeCursor = 0;
      for (let i = 0; i < this.liveOrder.length; i += 1) {
        const slotIndex = this.liveOrder[i]!;
        const slot = this.slots[slotIndex]!;
        const desc = slot.descriptor!;
        slot.ageSeconds += dt;
        if (Number.isFinite(desc.ttlSeconds) && slot.ageSeconds >= desc.ttlSeconds - 1e-9) {
          slot.active = false;
          slot.descriptor = null;
          this.idToSlot.delete(slot.id);
          this.freeSlots.push(slotIndex);
          expiredIds.push(slot.id);
          this._expiredCount += 1;
        } else {
          this.liveOrder[writeCursor++] = slotIndex;
        }
      }
      this.liveOrder.length = writeCursor;
      if (expiredIds.length > 0) {
        this._revision += 1;
      }
    }

    return {
      expiredIds,
      liveCount: this.liveOrder.length,
      elapsedSeconds: this.elapsedSeconds
    };
  }

  /** Remove all live decals from the pool. */
  clear(): void {
    for (let i = 0; i < this.liveOrder.length; i += 1) {
      const slotIndex = this.liveOrder[i]!;
      const slot = this.slots[slotIndex]!;
      slot.active = false;
      slot.descriptor = null;
    }
    this.liveOrder.length = 0;
    this.idToSlot.clear();
    this.freeSlots.length = 0;
    for (let i = this.capacity - 1; i >= 0; i -= 1) {
      this.freeSlots.push(i);
    }
    this._revision += 1;
  }

  /** Return live decal entries in deterministic FIFO insertion order (oldest -> newest). */
  entries(): readonly GpuDecalEntry[] {
    const out: GpuDecalEntry[] = new Array(this.liveOrder.length);
    for (let i = 0; i < this.liveOrder.length; i += 1) {
      out[i] = this.toEntry(this.slots[this.liveOrder[i]!]!);
    }
    return out;
  }

  /**
   * Pack live decals into a tightly aligned GPU instance / storage buffer (`40` floats = `160 B` per decal).
   * Reuses the pool's pre-allocated scratch buffer when `target` is omitted (zero steady-frame allocations).
   */
  packInstanceBuffer(target?: Float32Array): GpuDecalPackedInstances {
    const count = this.liveOrder.length;
    const required = count * GPU_DECAL_INSTANCE_FLOATS;
    const buf = target ?? this.packedScratch;
    if (buf.length < required) {
      throw new RangeError(`GpuDecalPool.packInstanceBuffer: target buffer length ${buf.length} < required ${required}.`);
    }

    for (let i = 0; i < count; i += 1) {
      const slot = this.slots[this.liveOrder[i]!]!;
      const d = slot.descriptor!;
      const base = i * GPU_DECAL_INSTANCE_FLOATS;

      buf.set(d.decalToWorld, base);
      buf.set(d.worldToDecal, base + 16);

      buf[base + 32] = d.channels.albedo;
      buf[base + 33] = d.channels.normal;
      buf[base + 34] = d.channels.roughness;
      buf[base + 35] = d.channels.metallic;

      buf[base + 36] = d.channels.emissive;
      buf[base + 37] = d.cosCutoff;
      buf[base + 38] = d.cosStart;
      buf[base + 39] = this.computeEffectiveOpacity(slot);
    }

    return {
      data: buf.subarray(0, required),
      count,
      strideFloats: GPU_DECAL_INSTANCE_FLOATS
    };
  }

  /** Bin all currently live decals into a Forward+ exponential-Z frustum cluster grid. */
  binToClusters(params: GpuDecalClusterBinParams): GpuDecalClusterGridResult {
    const descriptors: GpuDecalDescriptor[] = new Array(this.liveOrder.length);
    for (let i = 0; i < this.liveOrder.length; i += 1) {
      descriptors[i] = this.slots[this.liveOrder[i]!]!.descriptor!;
    }
    return binGpuDecalsToClusters(descriptors, {
      ...params,
      tileSize: params.tileSize ?? this.clusterConfig.tileSize,
      depthSlices: params.depthSlices ?? this.clusterConfig.depthSlices,
      maxDecalsPerCluster: params.maxDecalsPerCluster ?? this.clusterConfig.maxDecalsPerCluster
    });
  }

  private computeEffectiveOpacity(slot: InternalDecalSlot): number {
    const d = slot.descriptor!;
    if (!Number.isFinite(d.ttlSeconds) || d.fadeOutSeconds <= 0) {
      return d.opacity;
    }
    const remaining = Math.max(0, d.ttlSeconds - slot.ageSeconds);
    if (remaining >= d.fadeOutSeconds) return d.opacity;
    return d.opacity * Math.max(0, Math.min(1, remaining / d.fadeOutSeconds));
  }

  private toEntry(slot: InternalDecalSlot): GpuDecalEntry {
    const d = slot.descriptor!;
    const remainingTtlSeconds = Number.isFinite(d.ttlSeconds)
      ? Math.max(0, d.ttlSeconds - slot.ageSeconds)
      : Number.POSITIVE_INFINITY;
    return {
      id: slot.id,
      slotIndex: slot.slotIndex,
      descriptor: d,
      spawnedAtSeconds: slot.spawnedAtSeconds,
      ageSeconds: slot.ageSeconds,
      ttlSeconds: d.ttlSeconds,
      remainingTtlSeconds,
      effectiveOpacity: this.computeEffectiveOpacity(slot)
    };
  }
}

/* ========================================================================= */
/* Dual Shaders — 1. Screen-Space Instanced OBB PBR Decals (GLSL + WGSL)     */
/* ========================================================================= */

const GPU_DECAL_SCREEN_SPACE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in mat4 a_decalToWorld;
layout(location = 5) in mat4 a_worldToDecal;
layout(location = 9) in vec4 a_channelMask0;
layout(location = 10) in vec4 a_decalParams;

uniform mat4 u_viewProjection;

flat out mat4 v_worldToDecal;
flat out vec3 v_decalRight;
flat out vec3 v_decalUp;
flat out vec3 v_decalNormal;
flat out vec4 v_channelMask0;
flat out vec4 v_decalParams;

void main() {
  vec4 worldPos = a_decalToWorld * vec4(a_position, 1.0);
  v_worldToDecal = a_worldToDecal;
  v_decalRight = normalize(a_decalToWorld[0].xyz);
  v_decalUp = normalize(a_decalToWorld[1].xyz);
  v_decalNormal = normalize(a_decalToWorld[2].xyz);
  v_channelMask0 = a_channelMask0;
  v_decalParams = a_decalParams;
  gl_Position = u_viewProjection * worldPos;
}
`;

const GPU_DECAL_SCREEN_SPACE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

flat in mat4 v_worldToDecal;
flat in vec3 v_decalRight;
flat in vec3 v_decalUp;
flat in vec3 v_decalNormal;
flat in vec4 v_channelMask0; // albedo, normal, roughness, metallic
flat in vec4 v_decalParams;  // emissive, cosCutoff, cosStart, opacity

uniform mat4 u_invViewProjection;
uniform vec2 u_invViewport;
uniform float u_zeroToOneDepth;
uniform float u_useNormalBuffer;

uniform sampler2D u_sceneDepth;
uniform sampler2D u_sceneNormal;
uniform sampler2D u_albedoMap;
uniform sampler2D u_normalMap;
uniform sampler2D u_roughnessMap;

layout(location = 0) out vec4 o_albedo;
layout(location = 1) out vec4 o_normal;
layout(location = 2) out vec4 o_rmet;

// Reoriented Normal Mapping (Hill & Barre-Brisebois 2012)
vec3 a3dBlendNormalsRnm(vec3 baseN, vec3 detailN) {
  vec3 t = baseN + vec3(0.0, 0.0, 1.0);
  vec3 u = detailN * vec3(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

vec3 a3dReconstructWorldPos(vec2 screenUv, float rawDepth) {
  float clipZ = u_zeroToOneDepth > 0.5 ? rawDepth : rawDepth * 2.0 - 1.0;
  vec4 clipPos = vec4(screenUv * 2.0 - 1.0, clipZ, 1.0);
  vec4 worldH = u_invViewProjection * clipPos;
  return worldH.xyz / max(abs(worldH.w), 1e-6) * sign(worldH.w);
}

void main() {
  vec2 screenUv = gl_FragCoord.xy * u_invViewport;
  float rawDepth = texture(u_sceneDepth, screenUv).r;
  vec3 worldPos = a3dReconstructWorldPos(screenUv, rawDepth);

  // Transform reconstructed world point into local unit OBB [-0.5, 0.5]^3
  vec3 localPos = (v_worldToDecal * vec4(worldPos, 1.0)).xyz;
  if (abs(localPos.x) > 0.5 || abs(localPos.y) > 0.5 || abs(localPos.z) > 0.5) {
    discard;
  }

  vec2 decalUv = vec2(localPos.x + 0.5, 0.5 - localPos.y);

  // Surface normal via prepass or screen-space derivatives (dFdx/dFdy)
  vec3 derivN = cross(dFdx(worldPos), dFdy(worldPos));
  float derivLen = length(derivN);
  vec3 surfaceNormal = derivLen > 1e-6 ? derivN / derivLen : v_decalNormal;
  if (u_useNormalBuffer > 0.5) {
    surfaceNormal = normalize(texture(u_sceneNormal, screenUv).xyz * 2.0 - 1.0);
  }

  // Grazing-angle fade cutoff (default 65 deg)
  float alignment = dot(surfaceNormal, v_decalNormal);
  float angleFade = smoothstep(v_decalParams.y, v_decalParams.z, alignment);
  if (angleFade <= 0.001) {
    discard;
  }

  vec4 albedoSample = texture(u_albedoMap, decalUv);
  float alpha = albedoSample.a * v_decalParams.w * angleFade;
  if (alpha <= 0.001) {
    discard;
  }

  // Reoriented Normal Mapping in decal tangent space -> world space
  mat3 decalTbn = mat3(v_decalRight, v_decalUp, v_decalNormal);
  vec3 baseLocalN = normalize(transpose(decalTbn) * surfaceNormal);
  vec3 detailTexN = normalize(texture(u_normalMap, decalUv).xyz * 2.0 - 1.0);
  float normalWeight = v_channelMask0.y * alpha;
  vec3 weightedDetailN = normalize(mix(vec3(0.0, 0.0, 1.0), detailTexN, normalWeight));
  vec3 blendedLocalN = a3dBlendNormalsRnm(baseLocalN, weightedDetailN);
  vec3 blendedWorldN = normalize(decalTbn * blendedLocalN);

  vec4 rmetSample = texture(u_roughnessMap, decalUv);
  float roughnessOut = rmetSample.g;
  float metallicOut = rmetSample.b * v_channelMask0.w;
  float emissiveOut = v_decalParams.x * alpha;

  o_albedo = vec4(albedoSample.rgb, alpha * v_channelMask0.x);
  o_normal = vec4(blendedWorldN * 0.5 + 0.5, normalWeight);
  o_rmet = vec4(roughnessOut, metallicOut, emissiveOut, alpha * max(v_channelMask0.z, v_channelMask0.w));
}
`;

export const GPU_DECAL_SCREEN_SPACE_GLSL: DualShaderStagePair = Object.freeze({
  vertex: GPU_DECAL_SCREEN_SPACE_VERTEX_GLSL,
  fragment: GPU_DECAL_SCREEN_SPACE_FRAGMENT_GLSL
});

const GPU_DECAL_SCREEN_SPACE_VERTEX_WGSL = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;

struct GpuDecalCameraUniforms {
  viewProjection: mat4x4<f32>,
  invViewProjection: mat4x4<f32>,
  invViewport: vec2<f32>,
  zeroToOneDepth: f32,
  useNormalBuffer: f32,
};

struct GpuDecalInstance {
  decalToWorld: mat4x4<f32>,
  worldToDecal: mat4x4<f32>,
  channelMask0: vec4<f32>,
  params: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_camera: GpuDecalCameraUniforms;
@group(0) @binding(1) var<storage, read> u_decals: array<GpuDecalInstance>;

struct GpuDecalVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) instanceIdx: u32,
};

fn a3dRasterClip(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @builtin(instance_index) instanceIdx: u32
) -> GpuDecalVarying {
  let inst = u_decals[instanceIdx];
  let worldPos = inst.decalToWorld * vec4<f32>(a_position, 1.0);
  var out: GpuDecalVarying;
  out.position = a3dRasterClip(u_camera.viewProjection * worldPos);
  out.instanceIdx = instanceIdx;
  return out;
}
`;

const GPU_DECAL_SCREEN_SPACE_FRAGMENT_WGSL = /* wgsl */ `
struct GpuDecalCameraUniforms {
  viewProjection: mat4x4<f32>,
  invViewProjection: mat4x4<f32>,
  invViewport: vec2<f32>,
  zeroToOneDepth: f32,
  useNormalBuffer: f32,
};

struct GpuDecalInstance {
  decalToWorld: mat4x4<f32>,
  worldToDecal: mat4x4<f32>,
  channelMask0: vec4<f32>, // albedo, normal, roughness, metallic
  params: vec4<f32>,       // emissive, cosCutoff, cosStart, opacity
};

@group(0) @binding(0) var<uniform> u_camera: GpuDecalCameraUniforms;
@group(0) @binding(1) var<storage, read> u_decals: array<GpuDecalInstance>;
@group(0) @binding(2) var u_linearSampler: sampler;
@group(0) @binding(3) var u_sceneDepth: texture_2d<f32>;
@group(0) @binding(4) var u_sceneNormal: texture_2d<f32>;
@group(0) @binding(5) var u_albedoMap: texture_2d<f32>;
@group(0) @binding(6) var u_normalMap: texture_2d<f32>;
@group(0) @binding(7) var u_roughnessMap: texture_2d<f32>;

struct GpuDecalVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) instanceIdx: u32,
};

struct GpuDecalMrtOutput {
  @location(0) albedo: vec4<f32>,
  @location(1) normal: vec4<f32>,
  @location(2) rmet: vec4<f32>,
};

fn a3dBlendNormalsRnm(baseN: vec3<f32>, detailN: vec3<f32>) -> vec3<f32> {
  let t = baseN + vec3<f32>(0.0, 0.0, 1.0);
  let u = detailN * vec3<f32>(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

fn a3dReconstructWorldPos(screenUv: vec2<f32>, rawDepth: f32) -> vec3<f32> {
  let ndcXY = vec2<f32>(screenUv.x * 2.0 - 1.0, 1.0 - screenUv.y * 2.0);
  let clipZ = select(rawDepth * 2.0 - 1.0, rawDepth, u_camera.zeroToOneDepth > 0.5);
  let worldH = u_camera.invViewProjection * vec4<f32>(ndcXY, clipZ, 1.0);
  return worldH.xyz / max(abs(worldH.w), 1e-6) * sign(worldH.w);
}

@fragment fn fs_main(v: GpuDecalVarying) -> GpuDecalMrtOutput {
  let inst = u_decals[v.instanceIdx];
  let screenUv = v.position.xy * u_camera.invViewport;
  let rawDepth = textureSampleLevel(u_sceneDepth, u_linearSampler, screenUv, 0.0).r;
  let worldPos = a3dReconstructWorldPos(screenUv, rawDepth);

  let localPos = (inst.worldToDecal * vec4<f32>(worldPos, 1.0)).xyz;
  if (abs(localPos.x) > 0.5 || abs(localPos.y) > 0.5 || abs(localPos.z) > 0.5) {
    discard;
  }

  let decalUv = vec2<f32>(localPos.x + 0.5, 0.5 - localPos.y);
  let decalRight = normalize(inst.decalToWorld[0].xyz);
  let decalUp = normalize(inst.decalToWorld[1].xyz);
  let decalNormal = normalize(inst.decalToWorld[2].xyz);

  let derivN = cross(dpdx(worldPos), dpdy(worldPos));
  let derivLen = length(derivN);
  var surfaceNormal = select(decalNormal, derivN / max(derivLen, 1e-6), derivLen > 1e-6);
  if (u_camera.useNormalBuffer > 0.5) {
    surfaceNormal = normalize(textureSampleLevel(u_sceneNormal, u_linearSampler, screenUv, 0.0).xyz * 2.0 - vec3<f32>(1.0));
  }

  let alignment = dot(surfaceNormal, decalNormal);
  let angleFade = smoothstep(inst.params.y, inst.params.z, alignment);
  if (angleFade <= 0.001) {
    discard;
  }

  let albedoSample = textureSample(u_albedoMap, u_linearSampler, decalUv);
  let alpha = albedoSample.a * inst.params.w * angleFade;
  if (alpha <= 0.001) {
    discard;
  }

  let decalTbn = mat3x3<f32>(decalRight, decalUp, decalNormal);
  let baseLocalN = normalize(transpose(decalTbn) * surfaceNormal);
  let detailTexN = normalize(textureSample(u_normalMap, u_linearSampler, decalUv).xyz * 2.0 - vec3<f32>(1.0));
  let normalWeight = inst.channelMask0.y * alpha;
  let weightedDetailN = normalize(mix(vec3<f32>(0.0, 0.0, 1.0), detailTexN, normalWeight));
  let blendedLocalN = a3dBlendNormalsRnm(baseLocalN, weightedDetailN);
  let blendedWorldN = normalize(decalTbn * blendedLocalN);

  let rmetSample = textureSample(u_roughnessMap, u_linearSampler, decalUv);
  var out: GpuDecalMrtOutput;
  out.albedo = vec4<f32>(albedoSample.rgb, alpha * inst.channelMask0.x);
  out.normal = vec4<f32>(blendedWorldN * 0.5 + vec3<f32>(0.5), normalWeight);
  out.rmet = vec4<f32>(
    rmetSample.g,
    rmetSample.b * inst.channelMask0.w,
    inst.params.x * alpha,
    alpha * max(inst.channelMask0.z, inst.channelMask0.w)
  );
  return out;
}
`;

export const GPU_DECAL_SCREEN_SPACE_WGSL: DualShaderStagePair = Object.freeze({
  vertex: GPU_DECAL_SCREEN_SPACE_VERTEX_WGSL,
  fragment: GPU_DECAL_SCREEN_SPACE_FRAGMENT_WGSL
});

/* ========================================================================= */
/* Dual Shaders — 2. Forward+ Clustered Decals (WGSL Compute + WGSL + GLSL)  */
/* ========================================================================= */

/**
 * WebGPU WGSL Compute shader binning 1,000+ OBB decals into exponential-Z 3D frustum clusters
 * sharing WP-03's Forward+ cluster grid (`gridWidth x gridHeight x depthSlices`).
 */
export const GPU_DECAL_CLUSTER_CULL_WGSL = /* wgsl */ `
struct DecalClusterCullUniforms {
  viewMatrix: mat4x4<f32>,
  invProjection: mat4x4<f32>,
  gridDims: vec4<u32>,      // gridWidth, gridHeight, depthSlices, decalCount
  frustumParams: vec4<f32>, // near, far, tileSize, maxPerCluster
};

struct GpuDecalInstance {
  decalToWorld: mat4x4<f32>,
  worldToDecal: mat4x4<f32>,
  channelMask0: vec4<f32>,
  params: vec4<f32>,
};

struct DecalClusterHeader {
  offset: u32,
  count: u32,
};

@group(0) @binding(0) var<uniform> u_cull: DecalClusterCullUniforms;
@group(0) @binding(1) var<storage, read> u_decals: array<GpuDecalInstance>;
@group(0) @binding(2) var<storage, read_write> u_clusterHeaders: array<DecalClusterHeader>;
@group(0) @binding(3) var<storage, read_write> u_decalIndexList: array<u32>;
@group(0) @binding(4) var<storage, read_write> u_globalCounter: atomic<u32>;

fn a3dUnprojectView(ndcXY: vec2<f32>, viewDepth: f32) -> vec3<f32> {
  let clip = u_cull.invProjection * vec4<f32>(ndcXY, 0.5, 1.0);
  let ray = clip.xyz / max(abs(clip.w), 1e-6);
  let scale = viewDepth / max(-ray.z, 1e-5);
  return ray * scale;
}

fn a3dAabbOverlap(minA: vec3<f32>, maxA: vec3<f32>, minB: vec3<f32>, maxB: vec3<f32>) -> bool {
  return all(minA <= maxB) && all(maxA >= minB);
}

@compute @workgroup_size(4, 4, 4)
fn cs_bin_decals(@builtin(global_invocation_id) gid: vec3<u32>) {
  let gridW = u_cull.gridDims.x;
  let gridH = u_cull.gridDims.y;
  let slices = u_cull.gridDims.z;
  if (gid.x >= gridW || gid.y >= gridH || gid.z >= slices) {
    return;
  }

  let nearP = u_cull.frustumParams.x;
  let farP = u_cull.frustumParams.y;
  let maxPerCluster = u32(u_cull.frustumParams.w);
  let fOverN = farP / nearP;
  let zNear = nearP * pow(fOverN, f32(gid.z) / f32(slices));
  let zFar = nearP * pow(fOverN, f32(gid.z + 1u) / f32(slices));

  let ndcMin = vec2<f32>(
    (f32(gid.x) / f32(gridW)) * 2.0 - 1.0,
    (f32(gid.y) / f32(gridH)) * 2.0 - 1.0
  );
  let ndcMax = vec2<f32>(
    (f32(gid.x + 1u) / f32(gridW)) * 2.0 - 1.0,
    (f32(gid.y + 1u) / f32(gridH)) * 2.0 - 1.0
  );

  let p00n = a3dUnprojectView(vec2<f32>(ndcMin.x, ndcMin.y), zNear);
  let p11n = a3dUnprojectView(vec2<f32>(ndcMax.x, ndcMax.y), zNear);
  let p00f = a3dUnprojectView(vec2<f32>(ndcMin.x, ndcMin.y), zFar);
  let p11f = a3dUnprojectView(vec2<f32>(ndcMax.x, ndcMax.y), zFar);

  let cMin = min(min(p00n, p11n), min(p00f, p11f));
  let cMax = max(max(p00n, p11n), max(p00f, p11f));

  var localIndices: array<u32, 64>;
  var count = 0u;
  let decalCount = u_cull.gridDims.w;
  let cap = min(maxPerCluster, 64u);

  for (var i = 0u; i < decalCount; i += 1u) {
    let inst = u_decals[i];
    let centerV = (u_cull.viewMatrix * vec4<f32>(inst.decalToWorld[3].xyz, 1.0)).xyz;
    let axisX = (u_cull.viewMatrix * vec4<f32>(inst.decalToWorld[0].xyz, 0.0)).xyz * 0.5;
    let axisY = (u_cull.viewMatrix * vec4<f32>(inst.decalToWorld[1].xyz, 0.0)).xyz * 0.5;
    let axisZ = (u_cull.viewMatrix * vec4<f32>(inst.decalToWorld[2].xyz, 0.0)).xyz * 0.5;
    let ext = abs(axisX) + abs(axisY) + abs(axisZ);

    if (a3dAabbOverlap(centerV - ext, centerV + ext, cMin, cMax)) {
      if (count < cap) {
        localIndices[count] = i;
        count += 1u;
      }
    }
  }

  let offset = atomicAdd(&u_globalCounter, count);
  let clusterIdx = (gid.z * gridH + gid.y) * gridW + gid.x;
  u_clusterHeaders[clusterIdx] = DecalClusterHeader(offset, count);
  for (var j = 0u; j < count; j += 1u) {
    u_decalIndexList[offset + j] = localIndices[j];
  }
}
`;

const GPU_DECAL_CLUSTERED_VERTEX_WGSL = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;

struct ClusteredDecalUniforms {
  modelMatrix: mat4x4<f32>,
  viewMatrix: mat4x4<f32>,
  projectionMatrix: mat4x4<f32>,
  gridDims: vec4<u32>,       // gridWidth, gridHeight, depthSlices, tileSize
  zParams: vec4<f32>,        // zScale, zBias, near, far
};

@group(0) @binding(0) var<uniform> u_frame: ClusteredDecalUniforms;

struct ClusteredDecalVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) viewDepth: f32,
  @location(3) uv: vec2<f32>,
};

fn a3dRasterClip(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ClusteredDecalVarying {
  let world = u_frame.modelMatrix * vec4<f32>(a_position, 1.0);
  let view = u_frame.viewMatrix * world;
  var out: ClusteredDecalVarying;
  out.worldPos = world.xyz;
  out.worldNormal = normalize((u_frame.modelMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.viewDepth = max(-view.z, u_frame.zParams.z);
  out.uv = a_uv;
  out.position = a3dRasterClip(u_frame.projectionMatrix * view);
  return out;
}
`;

const GPU_DECAL_CLUSTERED_FRAGMENT_WGSL = /* wgsl */ `
struct ClusteredDecalUniforms {
  modelMatrix: mat4x4<f32>,
  viewMatrix: mat4x4<f32>,
  projectionMatrix: mat4x4<f32>,
  gridDims: vec4<u32>,
  zParams: vec4<f32>,
};

struct GpuDecalInstance {
  decalToWorld: mat4x4<f32>,
  worldToDecal: mat4x4<f32>,
  channelMask0: vec4<f32>,
  params: vec4<f32>,
};

struct DecalClusterHeader {
  offset: u32,
  count: u32,
};

@group(0) @binding(0) var<uniform> u_frame: ClusteredDecalUniforms;
@group(0) @binding(1) var<storage, read> u_decals: array<GpuDecalInstance>;
@group(0) @binding(2) var<storage, read> u_clusterHeaders: array<DecalClusterHeader>;
@group(0) @binding(3) var<storage, read> u_decalIndexList: array<u32>;
@group(0) @binding(4) var u_linearSampler: sampler;
@group(0) @binding(5) var u_albedoMap: texture_2d<f32>;
@group(0) @binding(6) var u_normalMap: texture_2d<f32>;
@group(0) @binding(7) var u_roughnessMap: texture_2d<f32>;

struct ClusteredDecalVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) viewDepth: f32,
  @location(3) uv: vec2<f32>,
};

fn a3dBlendNormalsRnm(baseN: vec3<f32>, detailN: vec3<f32>) -> vec3<f32> {
  let t = baseN + vec3<f32>(0.0, 0.0, 1.0);
  let u = detailN * vec3<f32>(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

@fragment fn fs_main(v: ClusteredDecalVarying) -> @location(0) vec4<f32> {
  let tileSize = f32(u_frame.gridDims.w);
  let tx = min(u32(v.position.x / tileSize), u_frame.gridDims.x - 1u);
  let ty = min(u32(v.position.y / tileSize), u_frame.gridDims.y - 1u);
  let sliceF = floor(log(max(v.viewDepth, u_frame.zParams.z)) * u_frame.zParams.x + u_frame.zParams.y);
  let tz = u32(clamp(sliceF, 0.0, f32(u_frame.gridDims.z - 1u)));
  let clusterIdx = (tz * u_frame.gridDims.y + ty) * u_frame.gridDims.x + tx;
  let header = u_clusterHeaders[clusterIdx];

  var albedo = vec3<f32>(0.75);
  var normalW = normalize(v.worldNormal);
  var roughness = 0.6;
  var metallic = 0.0;
  var emissive = vec3<f32>(0.0);

  let count = min(header.count, 64u);
  for (var i = 0u; i < count; i += 1u) {
    let decalIdx = u_decalIndexList[header.offset + i];
    let inst = u_decals[decalIdx];
    let localPos = (inst.worldToDecal * vec4<f32>(v.worldPos, 1.0)).xyz;
    if (abs(localPos.x) > 0.5 || abs(localPos.y) > 0.5 || abs(localPos.z) > 0.5) {
      continue;
    }

    let decalRight = normalize(inst.decalToWorld[0].xyz);
    let decalUp = normalize(inst.decalToWorld[1].xyz);
    let decalNormal = normalize(inst.decalToWorld[2].xyz);
    let angleFade = smoothstep(inst.params.y, inst.params.z, dot(normalW, decalNormal));
    if (angleFade <= 0.001) {
      continue;
    }

    let decalUv = vec2<f32>(localPos.x + 0.5, 0.5 - localPos.y);
    let sampleA = textureSampleLevel(u_albedoMap, u_linearSampler, decalUv, 0.0);
    let alpha = sampleA.a * inst.params.w * angleFade;
    if (alpha <= 0.001) {
      continue;
    }

    albedo = mix(albedo, sampleA.rgb, alpha * inst.channelMask0.x);

    let decalTbn = mat3x3<f32>(decalRight, decalUp, decalNormal);
    let baseLocalN = normalize(transpose(decalTbn) * normalW);
    let detailN = normalize(textureSampleLevel(u_normalMap, u_linearSampler, decalUv, 0.0).xyz * 2.0 - vec3<f32>(1.0));
    let nWeight = alpha * inst.channelMask0.y;
    let wDetail = normalize(mix(vec3<f32>(0.0, 0.0, 1.0), detailN, nWeight));
    normalW = normalize(decalTbn * a3dBlendNormalsRnm(baseLocalN, wDetail));

    let sampleR = textureSampleLevel(u_roughnessMap, u_linearSampler, decalUv, 0.0);
    roughness = mix(roughness, sampleR.g, alpha * inst.channelMask0.z);
    metallic = mix(metallic, sampleR.b, alpha * inst.channelMask0.w);
    emissive += sampleA.rgb * (alpha * inst.params.x);
  }

  let lightDir = normalize(vec3<f32>(0.45, 0.82, 0.35));
  let ndl = max(dot(normalW, lightDir), 0.0);
  let lit = albedo * (0.22 + 0.78 * ndl) * (1.0 - 0.35 * metallic) + vec3<f32>(pow(ndl, max(2.0, 32.0 * (1.0 - roughness))) * 0.25) + emissive;
  return vec4<f32>(lit, 1.0);
}
`;

export const GPU_DECAL_CLUSTERED_WGSL: DualShaderStagePair = Object.freeze({
  vertex: GPU_DECAL_CLUSTERED_VERTEX_WGSL,
  fragment: GPU_DECAL_CLUSTERED_FRAGMENT_WGSL
});

const GPU_DECAL_CLUSTERED_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_projectionMatrix;
uniform vec4 u_zParams; // zScale, zBias, near, far

out vec3 v_worldPos;
out vec3 v_worldNormal;
out float v_viewDepth;
out vec2 v_uv;

void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  vec4 view = u_viewMatrix * world;
  v_worldPos = world.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * a_normal);
  v_viewDepth = max(-view.z, u_zParams.z);
  v_uv = a_uv;
  gl_Position = u_projectionMatrix * view;
}
`;

const GPU_DECAL_CLUSTERED_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in float v_viewDepth;
in vec2 v_uv;

uniform uvec4 u_gridDims; // gridWidth, gridHeight, depthSlices, tileSize
uniform vec4 u_zParams;   // zScale, zBias, near, far

// WebGL2 compute-less clustered lookup textures (texelFetch):
// u_clusterHeaders: RG32UI (offset, count) width=gridWidth*gridHeight, height=depthSlices
// u_decalIndexList: R32UI flat list width=1024, height=ceil(totalRefs/1024)
// u_decalData: RGBA32F width=10 (40 floats/decal), height=maxDecals
uniform highp usampler2D u_clusterHeaders;
uniform highp usampler2D u_decalIndexList;
uniform highp sampler2D u_decalData;

uniform sampler2D u_albedoMap;
uniform sampler2D u_normalMap;
uniform sampler2D u_roughnessMap;

layout(location = 0) out vec4 o_color;

vec3 a3dBlendNormalsRnm(vec3 baseN, vec3 detailN) {
  vec3 t = baseN + vec3(0.0, 0.0, 1.0);
  vec3 u = detailN * vec3(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

void main() {
  float tileSize = float(u_gridDims.w);
  uint tx = min(uint(gl_FragCoord.x / tileSize), u_gridDims.x - 1u);
  uint ty = min(uint(gl_FragCoord.y / tileSize), u_gridDims.y - 1u);
  float sliceF = floor(log(max(v_viewDepth, u_zParams.z)) * u_zParams.x + u_zParams.y);
  uint tz = uint(clamp(sliceF, 0.0, float(u_gridDims.z - 1u)));

  ivec2 headerCoord = ivec2(int(ty * u_gridDims.x + tx), int(tz));
  uvec2 header = texelFetch(u_clusterHeaders, headerCoord, 0).rg;

  vec3 albedo = vec3(0.75);
  vec3 normalW = normalize(v_worldNormal);
  float roughness = 0.6;
  float metallic = 0.0;
  vec3 emissive = vec3(0.0);

  uint count = min(header.y, 64u);
  for (uint i = 0u; i < 64u; ++i) {
    if (i >= count) break;
    uint refIdx = header.x + i;
    int decalIdx = int(texelFetch(u_decalIndexList, ivec2(int(refIdx & 1023u), int(refIdx >> 10u)), 0).r);

    mat4 decalToWorld = mat4(
      texelFetch(u_decalData, ivec2(0, decalIdx), 0),
      texelFetch(u_decalData, ivec2(1, decalIdx), 0),
      texelFetch(u_decalData, ivec2(2, decalIdx), 0),
      texelFetch(u_decalData, ivec2(3, decalIdx), 0)
    );
    mat4 worldToDecal = mat4(
      texelFetch(u_decalData, ivec2(4, decalIdx), 0),
      texelFetch(u_decalData, ivec2(5, decalIdx), 0),
      texelFetch(u_decalData, ivec2(6, decalIdx), 0),
      texelFetch(u_decalData, ivec2(7, decalIdx), 0)
    );
    vec4 channelMask0 = texelFetch(u_decalData, ivec2(8, decalIdx), 0);
    vec4 params = texelFetch(u_decalData, ivec2(9, decalIdx), 0);

    vec3 localPos = (worldToDecal * vec4(v_worldPos, 1.0)).xyz;
    if (abs(localPos.x) > 0.5 || abs(localPos.y) > 0.5 || abs(localPos.z) > 0.5) {
      continue;
    }

    vec3 decalRight = normalize(decalToWorld[0].xyz);
    vec3 decalUp = normalize(decalToWorld[1].xyz);
    vec3 decalNormal = normalize(decalToWorld[2].xyz);
    float angleFade = smoothstep(params.y, params.z, dot(normalW, decalNormal));
    if (angleFade <= 0.001) continue;

    vec2 decalUv = vec2(localPos.x + 0.5, 0.5 - localPos.y);
    vec4 sampleA = textureLod(u_albedoMap, decalUv, 0.0);
    float alpha = sampleA.a * params.w * angleFade;
    if (alpha <= 0.001) continue;

    albedo = mix(albedo, sampleA.rgb, alpha * channelMask0.x);

    mat3 decalTbn = mat3(decalRight, decalUp, decalNormal);
    vec3 baseLocalN = normalize(transpose(decalTbn) * normalW);
    vec3 detailN = normalize(textureLod(u_normalMap, decalUv, 0.0).xyz * 2.0 - 1.0);
    float nWeight = alpha * channelMask0.y;
    vec3 wDetail = normalize(mix(vec3(0.0, 0.0, 1.0), detailN, nWeight));
    normalW = normalize(decalTbn * a3dBlendNormalsRnm(baseLocalN, wDetail));

    vec4 sampleR = textureLod(u_roughnessMap, decalUv, 0.0);
    roughness = mix(roughness, sampleR.g, alpha * channelMask0.z);
    metallic = mix(metallic, sampleR.b, alpha * channelMask0.w);
    emissive += sampleA.rgb * (alpha * params.x);
  }

  vec3 lightDir = normalize(vec3(0.45, 0.82, 0.35));
  float ndl = max(dot(normalW, lightDir), 0.0);
  vec3 lit = albedo * (0.22 + 0.78 * ndl) * (1.0 - 0.35 * metallic) + vec3(pow(ndl, max(2.0, 32.0 * (1.0 - roughness))) * 0.25) + emissive;
  o_color = vec4(lit, 1.0);
}
`;

export const GPU_DECAL_CLUSTERED_GLSL: DualShaderStagePair = Object.freeze({
  vertex: GPU_DECAL_CLUSTERED_VERTEX_GLSL,
  fragment: GPU_DECAL_CLUSTERED_FRAGMENT_GLSL
});
