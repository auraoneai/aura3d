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
import { registerEffectHandle } from "../../production-runtime/effects/EffectHandleRegistry.js";
import { defineAuraCustomGeometry, normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import { primitive } from "../nodes/primitives.js";
import { texture as textureNamespace } from "../nodes/texture.js";
import { primitiveSize } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";
import { localMatrixOf, multiplyMat4Into } from "../sceneGraph.js";
import { MESH_PAINT_FOLLOW_KEY, invertAffine4, meshPaintAnchorKey, type MeshPaintFollowSpec } from "../nodes/meshPaintFollow.js";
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

/** Options of {@link AuraMeshPaintHandle.toNode}. */
export interface AuraMeshPaintOverlayOptions {
  readonly name?: string;
  /** Metres the overlay floats off the target along its vertex normals (default `0.003`). */
  readonly offset?: number;
  /** Roughness of the painted layer (default `0.6`). */
  readonly roughness?: number;
  /** Metallic of the painted layer (default `0`). */
  readonly metallic?: number;
}

export interface AuraMeshPaintHandle {
  readonly surface: UvMeshPaintSurface;
  /**
   * Live RGBA8 texture of the paint (linear colour, alpha = coverage) at the surface's CPU shadow resolution
   * (`min(resolution, 256)`²), addressed by the target's UVs. Re-uploaded after every `splat()` and `clear()`. Bind
   * it in your own material, or use {@link toNode} for a ready overlay.
   */
  readonly texture: AuraTextureRef;
  /**
   * Addable scene node that shows the paint: the target's extracted mesh (its UVs, positions pushed `offset` metres
   * along the normals) with a transparent lit PBR material whose base colour is {@link texture} and whose alpha is the
   * paint coverage (depth write off, so it never hides the target). Add it to the scene root. Every frame the overlay
   * takes the target's live world matrix (position, rotation, quaternion, scale, size, pivot, parent groups, runtime
   * handle writes and transform animation), so it stays glued when the target moves, spins or scales; a transform you
   * give the overlay itself is an extra offset in the target's authored space. While the target is in the scene but not
   * drawn (hidden, LOD-culled) the overlay is hidden too; when the target is not in the scene at all, the overlay stays
   * at the target's authored placement. For a group target the overlay follows the group's first primitive.
   * Splat points are in the target's authored space (where it was when `effects.meshPaint` was called).
   */
  toNode(options?: AuraMeshPaintOverlayOptions): AuraNodeBuilder<AuraPrimitiveNode>;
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
 * GPU OBB decal scene node (`effects.decal`). Adding the node to a scene draws the decal through the engine's merged
 * decal pass on both WebGL2 and WebGPU: a lit, depth-tested quad at `position`, oriented by `normal` (+ `rotation` /
 * `upHint`), `size[0]` × `size[1]` metres, sampling `texture` (an asset ref, URL or live texture handle; a flat white
 * mark until the texture has loaded). `opacity`, the incidence fade (`fadeAngleDeg`, `fadeSoftnessDeg`), `ttlSeconds`
 * and `fadeOutSeconds` apply. The decal floats 1.2 cm off the surface along `normal`, so place it on the surface it
 * marks. `descriptor`, `renderState` and `shaders` expose the OBB data and the WGSL/GLSL screen-space and clustered
 * shader sources for custom renderers.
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
        fadeSoftnessDeg: descriptor.fadeSoftnessDeg,
        ttlSeconds: descriptor.ttlSeconds,
        fadeOutSeconds: descriptor.fadeOutSeconds,
        opacity: descriptor.opacity,
        basis: { right: descriptor.basis.right, up: descriptor.basis.up, normal: descriptor.basis.normal },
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
  /**
   * Scene node that draws every live decal of this pool through the engine's merged decal pass (WebGL2 and WebGPU),
   * each as a lit quad at its OBB position with its texture, opacity and TTL fade. Decals added or removed after the
   * node is mounted appear and disappear on the next frame. With `autoStep` (default `true`) the mounted node advances
   * the pool's TTL clock by the frame delta, so do not also call `step(dt)`; pass `{ autoStep: false }` to keep
   * stepping it yourself. Decals beyond the quality tier's decal capacity (64 low … 512 ultra) are evicted oldest-first.
   */
  toNode(name?: string, options?: { readonly autoStep?: boolean }): AuraNodeBuilder<AuraEffectNode>;
}

/**
 * Create a fixed-capacity GPU decal ring-buffer pool (`decals.gpuPool(maxDecals)`) supporting
 * 1,000+ simultaneous OBB screen-space and Forward+ WGSL clustered decals with deterministic TTL eviction.
 */
export function decalsGpuPool(maxDecals?: number | GpuDecalPoolOptions): AuraGpuDecalPoolHandle {
  const pool = new GpuDecalPool(maxDecals);
  // Live texture handles added to the pool, by the key the descriptor stores (the handle id); the mounted node samples them.
  const textures = new Map<string, AuraTextureRef>();
  const rememberTextures = (spec: AuraGpuDecalSpec): void => {
    for (const input of [spec.texture, spec.normalMap, spec.roughnessMap]) {
      if (input && typeof input === "object" && "kind" in input && input.kind === "aura-texture-ref") textures.set(input.id, input as AuraTextureRef);
    }
  };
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
    add: (spec) => {
      const entry = pool.add(toCoreDecalSpec(spec));
      rememberTextures(spec);
      return entry;
    },
    remove: (id) => pool.remove(id),
    has: (id) => pool.has(id),
    get: (id) => pool.get(id),
    step: (dt) => pool.step(dt),
    clear: () => pool.clear(),
    entries: () => pool.entries(),
    packInstanceBuffer: (target) => pool.packInstanceBuffer(target),
    binToClusters: (params) => pool.binToClusters(params),
    toNode(name = "gpu-decal-pool", options = {}): AuraNodeBuilder<AuraEffectNode> {
      const record: Record<string, unknown> = {};
      const node = {
        kind: "effect" as const,
        effect: "gpu-decal-pool" as unknown as AuraEffectNode["effect"],
        name,
        userData: {
          auraGpuDecalPool: Object.assign(record, {
            handleId: registerEffectHandle("gpu-decal-pool", { pool, textures }, record),
            autoStep: options.autoStep !== false,
            capacity: pool.capacity,
            defaultMode: pool.defaultMode,
            clusterConfig: pool.clusterConfig,
            renderState: GPU_DECAL_SCREEN_SPACE_RENDER_STATE
          })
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

/** Column-major 4×4 product `a · b`. */
function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  multiplyMat4Into(out, a, b);
  return out;
}

function scaleMat4(s: readonly [number, number, number]): Float32Array {
  return new Float32Array([s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]);
}

/** Append `positions` transformed by `matrix` (normals by its inverse transpose, renormalised). */
function appendTransformedMesh(
  dst: MutableMeshBuffers,
  positions: ArrayLike<number>,
  normals: ArrayLike<number> | undefined,
  uvs: ArrayLike<number>,
  indices: ArrayLike<number> | undefined,
  matrix: Float32Array
): void {
  const m = matrix;
  const inv = invertAffine4(m);
  const baseVert = dst.positions.length / 3;
  const vertCount = positions.length / 3;
  for (let i = 0; i < vertCount; i += 1) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!;
    dst.positions.push(
      m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
      m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
      m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    );
    if (normals && normals.length >= (i + 1) * 3) {
      const nx = normals[i * 3]!, ny = normals[i * 3 + 1]!, nz = normals[i * 3 + 2]!;
      // Inverse transpose: n' = (M⁻¹)ᵀ n, i.e. row i of M⁻¹ dotted with n.
      const tx = inv ? inv[0]! * nx + inv[1]! * ny + inv[2]! * nz : nx;
      const ty = inv ? inv[4]! * nx + inv[5]! * ny + inv[6]! * nz : ny;
      const tz = inv ? inv[8]! * nx + inv[9]! * ny + inv[10]! * nz : nz;
      const len = Math.hypot(tx, ty, tz) || 1;
      dst.normals.push(tx / len, ty / len, tz / len);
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

/** The primitive the overlay follows: its authored node and its model matrix in paint space. */
interface PaintAnchor {
  readonly node: AuraPrimitiveNode;
  readonly base: Float32Array;
}

/**
 * Bake `node` (and a group's descendants) into paint space with the full authored transform chain (position,
 * rotation / quaternion / rotationOrder, pivot, scale and primitive size). The first primitive becomes the anchor.
 */
function collectNodeGeometry(
  node: AuraSceneNode,
  dst: MutableMeshBuffers,
  parentMatrix: Float32Array,
  anchor: { value: PaintAnchor | null }
): void {
  if (node.kind === "group") {
    const grp = node as AuraGroupNode;
    const world = mulMat4(parentMatrix, localMatrixOf(grp, new Float32Array(16)));
    for (const child of grp.children) collectNodeGeometry(child, dst, world, anchor);
    return;
  }

  if (node.kind === "primitive") {
    const prim = node as AuraPrimitiveNode;
    const base = mulMat4(mulMat4(parentMatrix, localMatrixOf(prim, new Float32Array(16))), scaleMat4(primitiveSize(prim)));
    if (!anchor.value) anchor.value = { node: prim, base };

    if (prim.primitive === "custom" && prim.geometry) {
      const normalized = normalizeGeometryAttributes(prim.geometry);
      const uvs = normalized.uvs ?? synthesizePlanarUvs(normalized.positions);
      appendTransformedMesh(dst, normalized.positions, normalized.normals, uvs, normalized.indices, base);
      return;
    }

    const mesh =
      prim.primitive === "plane"
        ? buildPlaneMesh()
        : prim.primitive === "sphere"
          ? buildUvSphereMesh()
          : buildAtlasBoxMesh();
    appendTransformedMesh(dst, mesh.positions, mesh.normals, mesh.uvs, mesh.indices, base);
  }
}

/** Flat Float32Array of a paint-mesh attribute given flat or as tuples. */
function flattenPaintAttribute(values: Float32Array | readonly number[] | readonly (readonly number[])[]): Float32Array {
  if (values instanceof Float32Array) return Float32Array.from(values);
  const out: number[] = [];
  for (const entry of values as readonly (number | readonly number[])[]) {
    if (typeof entry === "number") out.push(entry);
    else out.push(...entry);
  }
  return Float32Array.from(out);
}

function extractTargetMeshData(target: AuraMeshPaintTarget): { readonly mesh: UvPaintMeshData; readonly anchor: PaintAnchor | null } {
  if (!target || typeof target !== "object") {
    throw new RangeError("effectsMeshPaint: targetNode must be a valid scene node, builder, geometry spec, or UvPaintMeshData.");
  }

  // Direct UvPaintMeshData
  if ("positions" in target && "uvs" in target && !("kind" in target)) {
    return { mesh: target as UvPaintMeshData, anchor: null };
  }

  // AuraCustomGeometrySpec
  if ("kind" in target && target.kind === "aura-custom-geometry") {
    const normalized = normalizeGeometryAttributes(target as AuraCustomGeometrySpec);
    return {
      mesh: {
        positions: normalized.positions,
        normals: normalized.normals,
        uvs: normalized.uvs ?? synthesizePlanarUvs(normalized.positions),
        indices: normalized.indices
      },
      anchor: null
    };
  }

  // AuraNodeBuilder or AuraSceneNode
  const sceneNode = toSceneNode(target as AuraNodeBuilder<AuraSceneNode> | AuraSceneNode);
  const dst: MutableMeshBuffers = { positions: [], normals: [], uvs: [], indices: [] };
  const anchor: { value: PaintAnchor | null } = { value: null };
  collectNodeGeometry(sceneNode, dst, IDENTITY_MAT4, anchor);
  if (dst.positions.length === 0 || dst.indices.length === 0) {
    throw new RangeError(
      `effectsMeshPaint: target node "${sceneNode.kind}" did not yield paintable triangle geometry.`
    );
  }
  return {
    mesh: {
      positions: new Float32Array(dst.positions),
      normals: new Float32Array(dst.normals),
      uvs: new Float32Array(dst.uvs),
      indices: new Uint32Array(dst.indices)
    },
    anchor: anchor.value
  };
}

const IDENTITY_MAT4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/**
 * Persistent UV-space mesh painting (`effects.meshPaint(targetNode, options?)`). `splat(hit, normal, brush)` stamps a
 * `paint`, `mud`, `burn`, `blood` or `scratch` brush into the target's UV space (BVH contact over the extracted mesh,
 * exact `.coverage()`, `.sampleAtUv()`). The result is visible through `handle.texture` (a live RGBA8 paint texture
 * re-uploaded after each splat) and `handle.toNode()` (an addable overlay node that draws it on the target).
 * `shaders` and `getRenderTargetDescriptors()` describe the GPU stamp/composite programs for custom renderers.
 */
export function effectsMeshPaint(
  targetNode: AuraMeshPaintTarget,
  options: AuraMeshPaintOptions = {}
): AuraMeshPaintHandle {
  const { mesh: meshData, anchor } = extractTargetMeshData(targetNode);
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

  const paintSize = surface.shadowResolution;
  const paintPixels = surface.writeAlbedoCoverage(new Uint8Array(paintSize * paintSize * 4));
  const paintTexture = textureNamespace.data({ data: paintPixels, width: paintSize, height: paintSize, colorSpace: "linear" });
  paintTexture.minFilter = "linear";
  paintTexture.magFilter = "linear";
  const refreshPaint = (): void => {
    surface.writeAlbedoCoverage(paintPixels);
    paintTexture.needsUpdate = true;
  };

  return {
    surface,
    resolution: surface.resolution,
    channels: surface.channels,
    mode: surface.mode,
    shaders,
    texture: paintTexture,
    toNode(overlay: AuraMeshPaintOverlayOptions = {}): AuraNodeBuilder<AuraPrimitiveNode> {
      const offset = overlay.offset ?? 0.003;
      if (!Number.isFinite(offset) || offset < 0) throw new RangeError("effectsMeshPaint.toNode: offset must be finite and >= 0.");
      const positions = flattenPaintAttribute(meshData.positions);
      const normals = meshData.normals ? flattenPaintAttribute(meshData.normals) : undefined;
      if (normals && offset > 0) {
        for (let i = 0; i + 2 < positions.length; i += 3) {
          const nx = normals[i]!, ny = normals[i + 1]!, nz = normals[i + 2]!;
          const len = Math.hypot(nx, ny, nz) || 1;
          positions[i] += (nx / len) * offset;
          positions[i + 1] += (ny / len) * offset;
          positions[i + 2] += (nz / len) * offset;
        }
      }
      const indices = meshData.indices
        ? Uint32Array.from(meshData.indices)
        : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
      const spec: Parameters<typeof defineAuraCustomGeometry>[0] = { positions, uvs: flattenPaintAttribute(meshData.uvs), indices };
      if (normals) Object.assign(spec, { normals });
      const geometry = defineAuraCustomGeometry(spec);
      const inverseBase = anchor ? invertAffine4(anchor.base) : null;
      const follow: MeshPaintFollowSpec | undefined = anchor && inverseBase
        ? {
            anchorKey: meshPaintAnchorKey(anchor.node),
            ...(anchor.node.runtime?.id ? { anchorRuntimeId: anchor.node.runtime.id } : {}),
            inverseBase: Array.from(inverseBase)
          }
        : undefined;
      return primitive("custom", {
        name: overlay.name ?? "mesh-paint-overlay",
        geometry,
        ...(follow ? { userData: { [MESH_PAINT_FOLLOW_KEY]: follow } } : {}),
        castShadow: false,
        receiveShadow: true,
        material: {
          color: "#ffffff",
          texture: paintTexture,
          roughness: overlay.roughness ?? 0.6,
          metallic: overlay.metallic ?? 0,
          alphaMode: "blend",
          transparent: true,
          depthWrite: false
        }
      });
    },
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
      refreshPaint();
    },
    clear(): void {
      surface.clear();
      refreshPaint();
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
