/**
 * Aura3D 6.4.2 — WP-04 Public Engine Builders:
 *   - `effectsDecal(spec)` (`effects.decal`)
 *   - `decalsGpuPool(maxDecals)` (`decals.gpuPool`)
 *   - `effectsMeshPaint(targetNode, options?)` (`effects.meshPaint`)
 *
 * Pure, tree-shakeable builders with zero top-level side effects (0 B minimal cube overhead).
 * Core GPU screen-space/clustered OBB decal and O(1) UV-space mesh painting primitives are
 * imported from `@aura3d/rendering`.
 */

import {
  GPU_DECAL_CLUSTERED_GLSL,
  GPU_DECAL_CLUSTERED_WGSL,
  GPU_DECAL_CLUSTER_CULL_WGSL,
  GPU_DECAL_INSTANCE_FLOATS,
  GPU_DECAL_SCREEN_SPACE_GLSL,
  GPU_DECAL_SCREEN_SPACE_RENDER_STATE,
  GPU_DECAL_SCREEN_SPACE_WGSL,
  GPU_DECAL_UNIT_CUBE,
  GpuDecalPool,
  UV_MESH_PAINT_COMPOSITE_GLSL,
  UV_MESH_PAINT_COMPOSITE_WGSL,
  UV_MESH_PAINT_SEAM_DILATE_WGSL,
  UV_MESH_PAINT_STAMP_GLSL,
  UV_MESH_PAINT_STAMP_WGSL,
  UvMeshPaintSurface,
  binGpuDecalsToClusters,
  blendNormalsRnm,
  computeDecalAngleFade,
  createGpuDecalDescriptor,
  createUvMeshPaintSurface,
  getGpuDecalRenderState,
  type DualShaderStagePair,
  type GpuDecalChannelMasks,
  type GpuDecalClusterBinParams,
  type GpuDecalClusterGridResult,
  type GpuDecalDescriptor,
  type GpuDecalEntry,
  type GpuDecalMode,
  type GpuDecalPackedInstances,
  type GpuDecalPoolOptions,
  type GpuDecalRenderState,
  type GpuDecalStepResult,
  type UvMeshPaintChannel,
  type UvMeshPaintMode,
  type UvMeshPaintResolution,
  type UvMeshPaintStats,
  type UvPaintBrushKind,
  type UvPaintDualShaderStages,
  type UvPaintMeshData,
  type UvPaintRenderTargetDescriptor,
  type UvPaintStampCommand,
  type UvPaintTexelSample
} from "@aura3d/rendering";
import { AuraNodeBuilder, toSceneNode } from "../nodes/builder.js";
import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import { parsePureAuraColorLinear } from "../sceneMathCore.js";
import type {
  AuraAssetRef,
  AuraColor,
  AuraEffectNode,
  AuraGroupNode,
  AuraPrimitiveNode,
  AuraSceneNode,
  AuraTextureRef,
  AuraVec3
} from "../nodes/types.js";

export type {
  DualShaderStagePair,
  GpuDecalChannelMasks,
  GpuDecalClusterBinParams,
  GpuDecalClusterGridResult,
  GpuDecalDescriptor,
  GpuDecalEntry,
  GpuDecalMode,
  GpuDecalPackedInstances,
  GpuDecalPoolOptions,
  GpuDecalRenderState,
  GpuDecalStepResult,
  UvMeshPaintChannel,
  UvMeshPaintMode,
  UvMeshPaintResolution,
  UvMeshPaintStats,
  UvPaintBrushKind,
  UvPaintDualShaderStages,
  UvPaintMeshData,
  UvPaintRenderTargetDescriptor,
  UvPaintStampCommand,
  UvPaintTexelSample
};

export {
  GPU_DECAL_CLUSTERED_GLSL,
  GPU_DECAL_CLUSTERED_WGSL,
  GPU_DECAL_CLUSTER_CULL_WGSL,
  GPU_DECAL_INSTANCE_FLOATS,
  GPU_DECAL_SCREEN_SPACE_GLSL,
  GPU_DECAL_SCREEN_SPACE_RENDER_STATE,
  GPU_DECAL_SCREEN_SPACE_WGSL,
  GPU_DECAL_UNIT_CUBE,
  GpuDecalPool,
  UV_MESH_PAINT_COMPOSITE_GLSL,
  UV_MESH_PAINT_COMPOSITE_WGSL,
  UV_MESH_PAINT_SEAM_DILATE_WGSL,
  UV_MESH_PAINT_STAMP_GLSL,
  UV_MESH_PAINT_STAMP_WGSL,
  UvMeshPaintSurface,
  binGpuDecalsToClusters,
  blendNormalsRnm,
  computeDecalAngleFade,
  createGpuDecalDescriptor,
  createUvMeshPaintSurface,
  getGpuDecalRenderState
};

/* ========================================================================= */
/* Section 3 Public Interfaces                                               */
/* ========================================================================= */

export type AuraGpuDecalTextureInput = AuraTextureRef | AuraAssetRef<"texture"> | string;

export interface AuraGpuDecalSpec {
  readonly texture: AuraGpuDecalTextureInput;
  readonly normalMap?: AuraGpuDecalTextureInput;
  readonly roughnessMap?: AuraGpuDecalTextureInput;
  readonly position: AuraVec3;
  readonly normal: AuraVec3;
  readonly size: AuraVec3; // OBB [w, h, depth]
  readonly rotation?: number;
  readonly channels?: {
    readonly albedo?: number;
    readonly normal?: number;
    readonly roughness?: number;
    readonly metallic?: number;
    readonly emissive?: number;
  };
  readonly fadeAngleDeg?: number; // default 65
  readonly fadeSoftnessDeg?: number;
  readonly ttlSeconds?: number;
  readonly fadeOutSeconds?: number;
  readonly opacity?: number;
  readonly upHint?: AuraVec3;
  readonly mode?: "auto" | "clustered-wgsl" | "screen-space";
  readonly name?: string;
}

export interface AuraMeshPaintOptions {
  readonly resolution?: 512 | 1024 | 2048;
  readonly channels?: readonly ("albedo" | "roughness" | "normal" | "emissive")[];
  readonly mode?: "uv-bake" | "decal";
}

export interface AuraMeshPaintBrush {
  readonly kind: "paint" | "mud" | "burn" | "blood" | "scratch";
  readonly radius: number;
  readonly color?: AuraColor;
  readonly hardness?: number;
  readonly wetness?: number;
  readonly opacity?: number;
  readonly allowBackface?: boolean;
}

export interface AuraMeshPaintHandle {
  readonly surface: UvMeshPaintSurface;
  readonly resolution: UvMeshPaintResolution;
  readonly channels: readonly UvMeshPaintChannel[];
  readonly mode: UvMeshPaintMode;
  readonly shaders: {
    readonly stampGlsl: UvPaintDualShaderStages;
    readonly stampWgsl: UvPaintDualShaderStages;
    readonly seamDilateWgsl: string;
    readonly compositeGlsl: UvPaintDualShaderStages;
    readonly compositeWgsl: UvPaintDualShaderStages;
  };
  splat(hitPoint: AuraVec3, normal: AuraVec3, brush: AuraMeshPaintBrush): void;
  clear(): void;
  coverage(): number; // [0, 1] painted fraction
  sampleAtUv(u: number, v: number): UvPaintTexelSample;
  getRenderTargetDescriptors(): readonly UvPaintRenderTargetDescriptor[];
  stats(): UvMeshPaintStats;
}

export type AuraMeshPaintTarget =
  | AuraNodeBuilder<AuraSceneNode>
  | AuraSceneNode
  | AuraCustomGeometrySpec
  | UvPaintMeshData;

/* ========================================================================= */
/* Internal Helpers                                                          */
/* ========================================================================= */

function resolveTextureKey(input: AuraGpuDecalTextureInput, label: string): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      throw new RangeError(`effectsDecal: ${label} must be a non-empty texture URL, asset ref, or AuraTextureRef.`);
    }
    return trimmed;
  }
  if (input && typeof input === "object") {
    if ("url" in input && typeof input.url === "string" && input.url.trim().length > 0) {
      return input.url.trim();
    }
    if ("id" in input && typeof input.id === "string" && input.id.trim().length > 0) {
      return input.id.trim();
    }
  }
  throw new RangeError(`effectsDecal: ${label} must be a non-empty texture URL, asset ref, or AuraTextureRef.`);
}

function toCoreDecalSpec(spec: AuraGpuDecalSpec): Parameters<typeof createGpuDecalDescriptor>[0] {
  if (!spec || typeof spec !== "object") {
    throw new RangeError("effectsDecal: spec must be an object.");
  }
  return {
    texture: resolveTextureKey(spec.texture, "texture"),
    ...(spec.normalMap !== undefined ? { normalMap: resolveTextureKey(spec.normalMap, "normalMap") } : {}),
    ...(spec.roughnessMap !== undefined ? { roughnessMap: resolveTextureKey(spec.roughnessMap, "roughnessMap") } : {}),
    position: spec.position,
    normal: spec.normal,
    size: spec.size,
    ...(spec.rotation !== undefined ? { rotation: spec.rotation } : {}),
    ...(spec.upHint !== undefined ? { upHint: spec.upHint } : {}),
    ...(spec.channels !== undefined ? { channels: spec.channels } : {}),
    ...(spec.fadeAngleDeg !== undefined ? { fadeAngleDeg: spec.fadeAngleDeg } : {}),
    ...(spec.fadeSoftnessDeg !== undefined ? { fadeSoftnessDeg: spec.fadeSoftnessDeg } : {}),
    ...(spec.ttlSeconds !== undefined ? { ttlSeconds: spec.ttlSeconds } : {}),
    ...(spec.fadeOutSeconds !== undefined ? { fadeOutSeconds: spec.fadeOutSeconds } : {}),
    ...(spec.opacity !== undefined ? { opacity: spec.opacity } : {}),
    ...(spec.mode !== undefined ? { mode: spec.mode } : {})
  };
}

function resolveColorLinear(color: AuraColor | undefined): readonly [number, number, number] | undefined {
  if (color === undefined) return undefined;
  const [r, g, b] = parsePureAuraColorLinear(color);
  return [r, g, b];
}

/* ========================================================================= */
/* 1. effectsDecal (`effects.decal`)                                         */
/* ========================================================================= */

export interface AuraGpuDecalShaders {
  readonly screenSpaceGlsl: DualShaderStagePair;
  readonly screenSpaceWgsl: DualShaderStagePair;
  readonly clusteredGlsl: DualShaderStagePair;
  readonly clusteredWgsl: DualShaderStagePair;
  readonly clusterCullWgsl: string;
}

export class AuraGpuDecalNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly descriptor: GpuDecalDescriptor;
  readonly renderState: GpuDecalRenderState;
  readonly shaders: AuraGpuDecalShaders;

  constructor(node: AuraEffectNode, descriptor: GpuDecalDescriptor) {
    super(node);
    this.descriptor = descriptor;
    this.renderState = GPU_DECAL_SCREEN_SPACE_RENDER_STATE;
    this.shaders = {
      screenSpaceGlsl: GPU_DECAL_SCREEN_SPACE_GLSL,
      screenSpaceWgsl: GPU_DECAL_SCREEN_SPACE_WGSL,
      clusteredGlsl: GPU_DECAL_CLUSTERED_GLSL,
      clusteredWgsl: GPU_DECAL_CLUSTERED_WGSL,
      clusterCullWgsl: GPU_DECAL_CLUSTER_CULL_WGSL
    };
  }
}

/**
 * 1-line GPU screen-space / Forward+ clustered PBR OBB decal scene builder (`effects.decal`).
 */
export function effectsDecal(spec: AuraGpuDecalSpec): AuraGpuDecalNodeBuilder {
  const descriptor = createGpuDecalDescriptor(toCoreDecalSpec(spec));
  const node = {
    kind: "effect" as const,
    effect: "gpu-decal" as unknown as AuraEffectNode["effect"],
    name: spec.name ?? "gpu-decal",
    position: [...descriptor.position] as AuraVec3,
    size: [...descriptor.size] as AuraVec3,
    ...(typeof spec.texture === "object" && "kind" in spec.texture && spec.texture.kind === "aura-texture-ref"
      ? { texture: spec.texture }
      : {}),
    userData: {
      auraGpuDecal: {
        mode: descriptor.mode,
        texture: descriptor.texture,
        normalMap: descriptor.normalMap,
        roughnessMap: descriptor.roughnessMap,
        position: descriptor.position,
        normal: descriptor.normal,
        size: descriptor.size,
        rotation: descriptor.rotation,
        channels: descriptor.channels,
        fadeAngleDeg: descriptor.fadeAngleDeg,
        ttlSeconds: descriptor.ttlSeconds,
        decalToWorld: Array.from(descriptor.decalToWorld),
        worldToDecal: Array.from(descriptor.worldToDecal),
        renderState: GPU_DECAL_SCREEN_SPACE_RENDER_STATE
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraGpuDecalNodeBuilder(node, descriptor);
}

/* ========================================================================= */
/* 2. decalsGpuPool (`decals.gpuPool`)                                       */
/* ========================================================================= */

export interface AuraGpuDecalPoolHandle {
  readonly pool: GpuDecalPool;
  readonly capacity: number;
  readonly size: number;
  readonly evictedCount: number;
  readonly expiredCount: number;
  readonly shaders: AuraGpuDecalShaders;
  add(spec: AuraGpuDecalSpec): GpuDecalEntry;
  remove(id: number): boolean;
  has(id: number): boolean;
  get(id: number): GpuDecalEntry | undefined;
  step(dt: number): GpuDecalStepResult;
  clear(): void;
  entries(): readonly GpuDecalEntry[];
  packInstanceBuffer(target?: Float32Array): GpuDecalPackedInstances;
  binToClusters(params: GpuDecalClusterBinParams): GpuDecalClusterGridResult;
  toNode(name?: string): AuraNodeBuilder<AuraEffectNode>;
}

/**
 * Create a fixed-capacity GPU decal ring-buffer pool (`decals.gpuPool(maxDecals)`) supporting
 * 1,000+ simultaneous OBB screen-space and Forward+ WGSL clustered decals with deterministic TTL eviction.
 */
export function decalsGpuPool(maxDecals?: number | GpuDecalPoolOptions): AuraGpuDecalPoolHandle {
  const pool = new GpuDecalPool(maxDecals);
  const shaders: AuraGpuDecalShaders = {
    screenSpaceGlsl: GPU_DECAL_SCREEN_SPACE_GLSL,
    screenSpaceWgsl: GPU_DECAL_SCREEN_SPACE_WGSL,
    clusteredGlsl: GPU_DECAL_CLUSTERED_GLSL,
    clusteredWgsl: GPU_DECAL_CLUSTERED_WGSL,
    clusterCullWgsl: GPU_DECAL_CLUSTER_CULL_WGSL
  };

  return {
    pool,
    get capacity() { return pool.capacity; },
    get size() { return pool.size; },
    get evictedCount() { return pool.evictedCount; },
    get expiredCount() { return pool.expiredCount; },
    shaders,
    add: (spec) => pool.add(toCoreDecalSpec(spec)),
    remove: (id) => pool.remove(id),
    has: (id) => pool.has(id),
    get: (id) => pool.get(id),
    step: (dt) => pool.step(dt),
    clear: () => pool.clear(),
    entries: () => pool.entries(),
    packInstanceBuffer: (target) => pool.packInstanceBuffer(target),
    binToClusters: (params) => pool.binToClusters(params),
    toNode(name = "gpu-decal-pool"): AuraNodeBuilder<AuraEffectNode> {
      const node = {
        kind: "effect" as const,
        effect: "gpu-decal-pool" as unknown as AuraEffectNode["effect"],
        name,
        userData: {
          auraGpuDecalPool: {
            capacity: pool.capacity,
            defaultMode: pool.defaultMode,
            clusterConfig: pool.clusterConfig,
            renderState: GPU_DECAL_SCREEN_SPACE_RENDER_STATE
          }
        }
      } as unknown as AuraEffectNode;
      return new AuraNodeBuilder(node);
    }
  };
}

/* ========================================================================= */
/* 3. effectsMeshPaint (`effects.meshPaint`)                                 */
/* ========================================================================= */

interface MutableMeshBuffers {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

function resolveScaleVec(
  size: number | AuraVec3 | undefined,
  scale: number | AuraVec3 | undefined
): [number, number, number] {
  const s0 = typeof size === "number" ? [size, size, size] : size ? [size[0], size[1], size[2]] : [1, 1, 1];
  const s1 = typeof scale === "number" ? [scale, scale, scale] : scale ? [scale[0], scale[1], scale[2]] : [1, 1, 1];
  return [s0[0]! * s1[0]!, s0[1]! * s1[1]!, s0[2]! * s1[2]!];
}

function appendTransformedMesh(
  dst: MutableMeshBuffers,
  positions: ArrayLike<number>,
  normals: ArrayLike<number> | undefined,
  uvs: ArrayLike<number>,
  indices: ArrayLike<number> | undefined,
  offset: AuraVec3,
  scale: readonly [number, number, number]
): void {
  const baseVert = dst.positions.length / 3;
  const vertCount = positions.length / 3;
  for (let i = 0; i < vertCount; i += 1) {
    dst.positions.push(
      positions[i * 3]! * scale[0] + offset[0],
      positions[i * 3 + 1]! * scale[1] + offset[1],
      positions[i * 3 + 2]! * scale[2] + offset[2]
    );
    if (normals && normals.length >= (i + 1) * 3) {
      dst.normals.push(normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!);
    } else {
      dst.normals.push(0, 1, 0);
    }
    dst.uvs.push(uvs[i * 2]!, uvs[i * 2 + 1]!);
  }
  if (indices && indices.length > 0) {
    for (let i = 0; i < indices.length; i += 1) {
      dst.indices.push(baseVert + indices[i]!);
    }
  } else {
    for (let i = 0; i < vertCount; i += 1) {
      dst.indices.push(baseVert + i);
    }
  }
}

function buildPlaneMesh(): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  return {
    positions: new Float32Array([
      -0.5, 0,  0.5,
       0.5, 0,  0.5,
       0.5, 0, -0.5,
      -0.5, 0, -0.5
    ]),
    normals: new Float32Array([
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0
    ]),
    uvs: new Float32Array([
      0, 0,
      1, 0,
      1, 1,
      0, 1
    ]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3])
  };
}

function buildAtlasBoxMesh(): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  // 6 non-overlapping faces packed into a 3x2 UV atlas so painting one face never bleeds to another
  const faces: readonly {
    readonly n: readonly [number, number, number];
    readonly v: readonly (readonly [number, number, number])[];
    readonly col: number;
    readonly row: number;
  }[] = [
    { n: [0, 0, 1],  v: [[-0.5, -0.5,  0.5], [ 0.5, -0.5,  0.5], [ 0.5,  0.5,  0.5], [-0.5,  0.5,  0.5]], col: 0, row: 0 },
    { n: [0, 0, -1], v: [[ 0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5,  0.5, -0.5], [ 0.5,  0.5, -0.5]], col: 1, row: 0 },
    { n: [1, 0, 0],  v: [[ 0.5, -0.5,  0.5], [ 0.5, -0.5, -0.5], [ 0.5,  0.5, -0.5], [ 0.5,  0.5,  0.5]], col: 2, row: 0 },
    { n: [-1, 0, 0], v: [[-0.5, -0.5, -0.5], [-0.5, -0.5,  0.5], [-0.5,  0.5,  0.5], [-0.5,  0.5, -0.5]], col: 0, row: 1 },
    { n: [0, 1, 0],  v: [[-0.5,  0.5,  0.5], [ 0.5,  0.5,  0.5], [ 0.5,  0.5, -0.5], [-0.5,  0.5, -0.5]], col: 1, row: 1 },
    { n: [0, -1, 0], v: [[-0.5, -0.5, -0.5], [ 0.5, -0.5, -0.5], [ 0.5, -0.5,  0.5], [-0.5, -0.5,  0.5]], col: 2, row: 1 }
  ];

  const positions = new Float32Array(24 * 3);
  const normals = new Float32Array(24 * 3);
  const uvs = new Float32Array(24 * 2);
  const indices = new Uint32Array(36);

  const cellW = 1 / 3;
  const cellH = 1 / 2;
  const pad = 0.01;
  const quadUvs: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

  for (let f = 0; f < 6; f += 1) {
    const face = faces[f]!;
    const vBase = f * 4;
    const u0 = face.col * cellW + pad;
    const v0 = face.row * cellH + pad;
    const uw = cellW - pad * 2;
    const vh = cellH - pad * 2;

    for (let k = 0; k < 4; k += 1) {
      const vi = vBase + k;
      const p = face.v[k]!;
      positions[vi * 3] = p[0];
      positions[vi * 3 + 1] = p[1];
      positions[vi * 3 + 2] = p[2];
      normals[vi * 3] = face.n[0];
      normals[vi * 3 + 1] = face.n[1];
      normals[vi * 3 + 2] = face.n[2];
      uvs[vi * 2] = u0 + quadUvs[k]![0] * uw;
      uvs[vi * 2 + 1] = v0 + quadUvs[k]![1] * vh;
    }

    const iBase = f * 6;
    indices[iBase] = vBase;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase;
    indices[iBase + 4] = vBase + 2;
    indices[iBase + 5] = vBase + 3;
  }

  return { positions, normals, uvs, indices };
}

function buildUvSphereMesh(segsU = 16, segsV = 12): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  const verts = (segsU + 1) * (segsV + 1);
  const positions = new Float32Array(verts * 3);
  const normals = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const indices: number[] = [];

  let ptr = 0;
  for (let iy = 0; iy <= segsV; iy += 1) {
    const v = iy / segsV;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    for (let ix = 0; ix <= segsU; ix += 1) {
      const u = ix / segsU;
      const theta = u * Math.PI * 2;
      const nx = -Math.cos(theta) * sinPhi;
      const ny = cosPhi;
      const nz = Math.sin(theta) * sinPhi;
      positions[ptr * 3] = nx * 0.5;
      positions[ptr * 3 + 1] = ny * 0.5;
      positions[ptr * 3 + 2] = nz * 0.5;
      normals[ptr * 3] = nx;
      normals[ptr * 3 + 1] = ny;
      normals[ptr * 3 + 2] = nz;
      uvs[ptr * 2] = u;
      uvs[ptr * 2 + 1] = 1 - v;
      ptr += 1;
    }
  }

  const rowStride = segsU + 1;
  for (let iy = 0; iy < segsV; iy += 1) {
    for (let ix = 0; ix < segsU; ix += 1) {
      const a = iy * rowStride + ix;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      if (iy !== 0) indices.push(a, c, b);
      if (iy !== segsV - 1) indices.push(b, c, d);
    }
  }

  return { positions, normals, uvs, indices: new Uint32Array(indices) };
}

function synthesizePlanarUvs(positions: Float32Array): Float32Array {
  const count = positions.length / 3;
  let minX = Number.POSITIVE_INFINITY, maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY, maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i += 1) {
    const x = positions[i * 3]!;
    const z = positions[i * 3 + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanX = Math.max(maxX - minX, 1e-5);
  const spanZ = Math.max(maxZ - minZ, 1e-5);
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    uvs[i * 2] = (positions[i * 3]! - minX) / spanX;
    uvs[i * 2 + 1] = (positions[i * 3 + 2]! - minZ) / spanZ;
  }
  return uvs;
}

function collectNodeGeometry(
  node: AuraSceneNode,
  dst: MutableMeshBuffers,
  parentOffset: AuraVec3,
  parentScale: readonly [number, number, number]
): void {
  const localPos = "position" in node && node.position ? node.position : ([0, 0, 0] as const);
  const offset: AuraVec3 = [
    parentOffset[0] + localPos[0] * parentScale[0],
    parentOffset[1] + localPos[1] * parentScale[1],
    parentOffset[2] + localPos[2] * parentScale[2]
  ];

  if (node.kind === "group") {
    const grp = node as AuraGroupNode;
    const gs = resolveScaleVec(undefined, grp.scale);
    const mergedScale: [number, number, number] = [
      parentScale[0] * gs[0],
      parentScale[1] * gs[1],
      parentScale[2] * gs[2]
    ];
    for (const child of grp.children) {
      collectNodeGeometry(child, dst, offset, mergedScale);
    }
    return;
  }

  if (node.kind === "primitive") {
    const prim = node as AuraPrimitiveNode;
    const localScale = resolveScaleVec(prim.size, prim.scale);
    const totalScale: [number, number, number] = [
      parentScale[0] * localScale[0],
      parentScale[1] * localScale[1],
      parentScale[2] * localScale[2]
    ];

    if (prim.primitive === "custom" && prim.geometry) {
      const normalized = normalizeGeometryAttributes(prim.geometry);
      const uvs = normalized.uvs ?? synthesizePlanarUvs(normalized.positions);
      appendTransformedMesh(dst, normalized.positions, normalized.normals, uvs, normalized.indices, offset, totalScale);
      return;
    }

    const base =
      prim.primitive === "plane"
        ? buildPlaneMesh()
        : prim.primitive === "sphere"
          ? buildUvSphereMesh()
          : buildAtlasBoxMesh();
    appendTransformedMesh(dst, base.positions, base.normals, base.uvs, base.indices, offset, totalScale);
  }
}

function extractTargetMeshData(target: AuraMeshPaintTarget): UvPaintMeshData {
  if (!target || typeof target !== "object") {
    throw new RangeError("effectsMeshPaint: targetNode must be a valid scene node, builder, geometry spec, or UvPaintMeshData.");
  }

  // Direct UvPaintMeshData
  if ("positions" in target && "uvs" in target && !("kind" in target)) {
    return target as UvPaintMeshData;
  }

  // AuraCustomGeometrySpec
  if ("kind" in target && target.kind === "aura-custom-geometry") {
    const normalized = normalizeGeometryAttributes(target as AuraCustomGeometrySpec);
    return {
      positions: normalized.positions,
      normals: normalized.normals,
      uvs: normalized.uvs ?? synthesizePlanarUvs(normalized.positions),
      indices: normalized.indices
    };
  }

  // AuraNodeBuilder or AuraSceneNode
  const sceneNode = toSceneNode(target as AuraNodeBuilder<AuraSceneNode> | AuraSceneNode);
  const dst: MutableMeshBuffers = { positions: [], normals: [], uvs: [], indices: [] };
  collectNodeGeometry(sceneNode, dst, [0, 0, 0], [1, 1, 1]);
  if (dst.positions.length === 0 || dst.indices.length === 0) {
    throw new RangeError(
      `effectsMeshPaint: target node "${sceneNode.kind}" did not yield paintable triangle geometry.`
    );
  }
  return {
    positions: new Float32Array(dst.positions),
    normals: new Float32Array(dst.normals),
    uvs: new Float32Array(dst.uvs),
    indices: new Uint32Array(dst.indices)
  };
}

/**
 * 1-line persistent O(1) UV-space GPU mesh painting builder (`effects.meshPaint(targetNode, options?)`).
 * Stamps `paint`, `mud`, `burn`, `blood`, and `scratch` brushes directly into off-screen UV
 * `RenderTarget` / `StorageTexture` PBR channels with BVH-accelerated contact and live `.coverage()`.
 */
export function effectsMeshPaint(
  targetNode: AuraMeshPaintTarget,
  options: AuraMeshPaintOptions = {}
): AuraMeshPaintHandle {
  const meshData = extractTargetMeshData(targetNode);
  const surface = createUvMeshPaintSurface(meshData, {
    ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    ...(options.channels !== undefined ? { channels: options.channels } : {}),
    ...(options.mode !== undefined ? { mode: options.mode } : {})
  });

  const shaders = {
    stampGlsl: UV_MESH_PAINT_STAMP_GLSL,
    stampWgsl: UV_MESH_PAINT_STAMP_WGSL,
    seamDilateWgsl: UV_MESH_PAINT_SEAM_DILATE_WGSL,
    compositeGlsl: UV_MESH_PAINT_COMPOSITE_GLSL,
    compositeWgsl: UV_MESH_PAINT_COMPOSITE_WGSL
  };

  return {
    surface,
    resolution: surface.resolution,
    channels: surface.channels,
    mode: surface.mode,
    shaders,
    splat(hitPoint: AuraVec3, normal: AuraVec3, brush: AuraMeshPaintBrush): void {
      const linearColor = resolveColorLinear(brush.color);
      surface.splat(hitPoint, normal, {
        kind: brush.kind,
        radius: brush.radius,
        ...(linearColor !== undefined ? { color: linearColor } : {}),
        ...(brush.hardness !== undefined ? { hardness: brush.hardness } : {}),
        ...(brush.wetness !== undefined ? { wetness: brush.wetness } : {}),
        ...(brush.opacity !== undefined ? { opacity: brush.opacity } : {}),
        ...(brush.allowBackface !== undefined ? { allowBackface: brush.allowBackface } : {})
      });
    },
    clear(): void {
      surface.clear();
    },
    coverage(): number {
      return surface.coverage();
    },
    sampleAtUv(u: number, v: number): UvPaintTexelSample {
      return surface.sampleAtUv(u, v);
    },
    getRenderTargetDescriptors(): readonly UvPaintRenderTargetDescriptor[] {
      return surface.getRenderTargetDescriptors();
    },
    stats(): UvMeshPaintStats {
      return surface.stats();
    }
  };
}
