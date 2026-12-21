/**
 * Aura3D 6.4.2 — UE5 Pillar 1 Public Pure Scene Builders:
 *  - `rendererVirtualGeometry` (`renderer.virtualGeometry`)
 *  - `lodMeshlets` (`lod.meshlets`)
 *
 * Pure, tree-shakeable, zero top-level side-effect builders importing core
 * Browser Nanite virtual-geometry symbols from `"@aura3d/rendering"`.
 * Supports native WebGPU (two-phase 4-mip LDS Hi-Z + 4-bucket `drawIndexedIndirect`)
 * and seamless WebGL2 (`GLSL ES 3.00` + `WEBGL_multi_draw`) sharing one binary DAG.
 */

import {
  CLUSTER_DAG_CULL_WGSL,
  GPU_CLUSTER_STRIDE_FLOATS,
  HIZ_BUILD_4MIP_WGSL,
  HIZ_MIPS_PER_PASS,
  INDIRECT_DRAW_BUCKET_COUNT,
  MESHLET_MAX_TRIANGLES,
  MESHLET_MAX_VERTICES,
  MICRO_INDEX_STRIDE_BYTES,
  QUANTIZED_VERTEX_STRIDE_BYTES,
  QUANTIZED_VERTEX_STRIDE_WORDS,
  VIRTUAL_GEOMETRY_GLSL_FRAG,
  VIRTUAL_GEOMETRY_GLSL_VERT,
  VIRTUAL_GEOMETRY_MAX_STORAGE_BUFFERS,
  buildClusterLodDag,
  buildHiZPyramid4Mip,
  buildMeshlets,
  buildWebGl2MultiDrawBatches,
  computeClusterProjectedErrorPx,
  computeMeshletNormalCone,
  isMeshletConeCulled,
  packClusterBoundsTexture,
  sampleHiZRectDepth,
  selectClusterDagCut,
  unpackQuantizedMeshletVertex,
  type BuildClusterLodDagOptions,
  type BuildMeshletsOptions,
  type BuildWebGl2MultiDrawOptions,
  type ClusterBoundsTextureData,
  type ClusterDagCamera,
  type ClusterDagCutResult,
  type ClusterDagNode,
  type ClusterLodDag,
  type ClusterLodGroup,
  type HiZMipLevel,
  type HiZPyramid,
  type MeshletBuildResult,
  type MeshletDescriptor,
  type MeshletNormalCone,
  type SelectClusterDagCutOptions,
  type UnpackedMeshletVertex,
  type VirtualGeometryBoundingSphere,
  type VirtualGeometryMeshInput,
  type VirtualGeometryVec3,
  type WebGl2MultiDrawBatch
} from "@aura3d/rendering";
import {
  defineAuraCustomGeometry,
  normalizeGeometryAttributes,
  type AuraCustomGeometrySpec
} from "../RootGeometry.js";
import { auraColorToHex } from "../color.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { primitive } from "../nodes/primitives.js";
import type {
  AuraColor,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraTransformSpec
} from "../nodes/types.js";

export type {
  BuildClusterLodDagOptions,
  BuildMeshletsOptions,
  BuildWebGl2MultiDrawOptions,
  ClusterBoundsTextureData,
  ClusterDagCamera,
  ClusterDagCutResult,
  ClusterDagNode,
  ClusterLodDag,
  ClusterLodGroup,
  HiZMipLevel,
  HiZPyramid,
  MeshletBuildResult,
  MeshletDescriptor,
  MeshletNormalCone,
  SelectClusterDagCutOptions,
  UnpackedMeshletVertex,
  VirtualGeometryBoundingSphere,
  VirtualGeometryMeshInput,
  VirtualGeometryVec3,
  WebGl2MultiDrawBatch
};

export type AuraVirtualGeometryBackend = "auto" | "webgpu" | "webgl2";
export type AuraVirtualGeometryDepthMode = "standard" | "reversed-z";
export type AuraVirtualGeometryDebugView = "shaded" | "clusters" | "lod";

export interface AuraVirtualGeometryRendererOptions {
  readonly name?: string;
  readonly enabled?: boolean;
  readonly backend?: AuraVirtualGeometryBackend;
  /** Screen-space geometric error budget in pixels (default `1.0`, must be finite `> 0`). */
  readonly errorThresholdPx?: number;
  readonly twoPhaseOcclusion?: boolean;
  readonly frustumCulling?: boolean;
  readonly normalConeCulling?: boolean;
  readonly hizDepthMode?: AuraVirtualGeometryDepthMode;
  readonly maxDrawsPerBucket?: number;
  readonly supportsMultiDraw?: boolean;
  readonly debugView?: AuraVirtualGeometryDebugView;
}

export interface AuraVirtualGeometryRendererConfig {
  readonly enabled: boolean;
  readonly backend: AuraVirtualGeometryBackend;
  readonly errorThresholdPx: number;
  readonly twoPhaseOcclusion: boolean;
  readonly frustumCulling: boolean;
  readonly normalConeCulling: boolean;
  readonly hizDepthMode: AuraVirtualGeometryDepthMode;
  readonly maxDrawsPerBucket: number;
  readonly supportsMultiDraw: boolean;
  readonly debugView: AuraVirtualGeometryDebugView;
  readonly debugModeIndex: 0 | 1 | 2;
}

export interface AuraVirtualGeometryShaderBundle {
  readonly hizBuild4MipWgsl: string;
  readonly clusterDagCullWgsl: string;
  readonly webgl2VertexGlsl: string;
  readonly webgl2FragmentGlsl: string;
}

export interface AuraVirtualGeometryLimits {
  readonly maxVerticesPerMeshlet: typeof MESHLET_MAX_VERTICES;
  readonly maxTrianglesPerMeshlet: typeof MESHLET_MAX_TRIANGLES;
  readonly quantizedVertexStrideBytes: typeof QUANTIZED_VERTEX_STRIDE_BYTES;
  readonly microIndexStrideBytes: typeof MICRO_INDEX_STRIDE_BYTES;
  readonly hizMipsPerPass: typeof HIZ_MIPS_PER_PASS;
  readonly indirectDrawBucketCount: typeof INDIRECT_DRAW_BUCKET_COUNT;
  readonly maxStorageBuffersPerStage: typeof VIRTUAL_GEOMETRY_MAX_STORAGE_BUFFERS;
  readonly gpuClusterStrideFloats: typeof GPU_CLUSTER_STRIDE_FLOATS;
}

export interface AuraVirtualGeometryFrameOptions extends SelectClusterDagCutOptions {
  readonly errorThresholdPx?: number;
  readonly supportsMultiDraw?: boolean;
  readonly indexType?: "uint32" | "uint16";
  readonly webgpuAvailable?: boolean;
}

export interface AuraVirtualGeometryFramePlan {
  readonly activePath: "webgpu-indirect" | "webgl2-multi-draw" | "webgl2-draw-elements";
  readonly cut: ClusterDagCutResult;
  readonly webgl2Batches: readonly WebGl2MultiDrawBatch[];
  readonly debugModeIndex: 0 | 1 | 2;
}

export interface AuraVirtualGeometryHandle {
  readonly kind: "aura-virtual-geometry-renderer";
  readonly name: string;
  readonly config: AuraVirtualGeometryRendererConfig;
  readonly shaders: AuraVirtualGeometryShaderBundle;
  readonly limits: AuraVirtualGeometryLimits;
  buildMeshlets(source: AuraLodMeshletsSource, options?: BuildMeshletsOptions): MeshletBuildResult;
  buildDag(source: AuraLodMeshletsSource, options?: BuildClusterLodDagOptions): ClusterLodDag;
  selectCut(dag: ClusterLodDag, camera: ClusterDagCamera, errorThresholdPx?: number, options?: SelectClusterDagCutOptions): ClusterDagCutResult;
  buildHiZ(depthBuffer: Float32Array | readonly number[], width: number, height: number): HiZPyramid;
  sampleHiZ(pyramid: HiZPyramid, minU: number, minV: number, maxU: number, maxV: number): number;
  buildWebGl2Batches(dag: ClusterLodDag, cut: ClusterDagCutResult, options?: BuildWebGl2MultiDrawOptions): readonly WebGl2MultiDrawBatch[];
  packClusterBounds(dag: ClusterLodDag): ClusterBoundsTextureData;
  computeNormalCone(
    positions: Float32Array | readonly number[],
    triangleIndices: Uint32Array | Uint16Array | readonly number[],
    boundingSphere: VirtualGeometryBoundingSphere
  ): MeshletNormalCone;
  evaluateFrame(dag: ClusterLodDag, camera: ClusterDagCamera, options?: AuraVirtualGeometryFrameOptions): AuraVirtualGeometryFramePlan;
}

export type AuraLodMeshletsSource =
  | AuraCustomGeometrySpec
  | VirtualGeometryMeshInput
  | AuraNodeBuilder<AuraPrimitiveNode>
  | AuraPrimitiveNode;

export interface AuraLodMeshletsOptions extends AuraTransformSpec {
  readonly name?: string;
  readonly material?: AuraMaterialSpec;
  readonly color?: AuraColor;
  readonly maxVertices?: number;
  readonly maxTriangles?: number;
  readonly maxLodLevels?: number;
  readonly groupSize?: number;
  readonly errorThresholdPx?: number;
  readonly doubleSided?: boolean;
  readonly debugView?: AuraVirtualGeometryDebugView;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

export interface AuraLodMeshletsInput extends AuraLodMeshletsOptions {
  readonly mesh: AuraLodMeshletsSource;
}

export interface AuraLodMeshletsSummary {
  readonly name: string;
  readonly clusterCount: number;
  readonly leafClusterCount: number;
  readonly rootClusterCount: number;
  readonly groupCount: number;
  readonly lodLevelCount: number;
  readonly totalLeafTriangles: number;
  readonly quantizedVertexBytes: number;
  readonly microIndexBytes: number;
  readonly globalIndexBytes: number;
  readonly gpuClusterBytes: number;
  readonly errorThresholdPx: number;
  readonly doubleSided: boolean;
  readonly debugView: AuraVirtualGeometryDebugView;
}

const VALID_BACKENDS = new Set<AuraVirtualGeometryBackend>(["auto", "webgpu", "webgl2"]);
const VALID_DEPTH_MODES = new Set<AuraVirtualGeometryDepthMode>(["standard", "reversed-z"]);
const VALID_DEBUG_VIEWS = new Set<AuraVirtualGeometryDebugView>(["shaded", "clusters", "lod"]);

export function virtualGeometryDebugModeToIndex(debugView: AuraVirtualGeometryDebugView): 0 | 1 | 2 {
  if (debugView === "shaded") return 0;
  if (debugView === "clusters") return 1;
  if (debugView === "lod") return 2;
  throw new RangeError(`virtualGeometry: unsupported debugView "${String(debugView)}".`);
}

function assertPositiveFinite(value: number, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite number > 0.`);
  }
  return value;
}

function assertIntegerInRange(value: number, min: number, max: number, label: string): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} must be an integer in [${min}, ${max}].`);
  }
  return value;
}

function resolveMeshInput(source: AuraLodMeshletsSource, label: string): VirtualGeometryMeshInput {
  if (!source || typeof source !== "object") {
    throw new RangeError(`${label}: mesh source must be a custom geometry spec, primitive node, or { positions, indices } input.`);
  }
  if (source instanceof AuraNodeBuilder) {
    return resolveMeshInput(source.toJSON(), label);
  }
  if ("kind" in source && source.kind === "primitive") {
    if (source.geometry) return resolveMeshInput(source.geometry, label);
    throw new RangeError(`${label}: primitive node must carry custom geometry for meshlet DAG construction.`);
  }
  if ("kind" in source && source.kind === "aura-custom-geometry") {
    const normalized = normalizeGeometryAttributes(source);
    const indices =
      normalized.indices ??
      Uint32Array.from({ length: Math.floor(normalized.vertexCount / 3) * 3 }, (_, i) => i);
    return {
      positions: normalized.positions,
      indices,
      ...(normalized.normals ? { normals: normalized.normals } : {}),
      ...(normalized.uvs ? { uvs: normalized.uvs } : {})
    };
  }
  if ("positions" in source) {
    return source;
  }
  throw new RangeError(`${label}: unsupported mesh source shape.`);
}

function materializeCutToGeometrySpec(dag: ClusterLodDag, cut: ClusterDagCutResult): AuraCustomGeometrySpec {
  const clusterIds = cut.visibleClusterIds.length > 0 ? cut.visibleClusterIds : cut.cutClusterIds;
  let totalVerts = 0;
  let totalTris = 0;
  for (const cid of clusterIds) {
    const c = dag.clusters[cid];
    if (!c) throw new RangeError(`lodMeshlets.toCutGeometrySpec: invalid cluster id ${cid}.`);
    totalVerts += c.vertexCount;
    totalTris += c.triangleCount;
  }
  if (totalVerts < 3 || totalTris < 1) {
    throw new RangeError("lodMeshlets.toCutGeometrySpec: cut contains no triangles to materialize.");
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalTris * 3);

  let vCursor = 0;
  let iCursor = 0;
  for (const cid of clusterIds) {
    const c = dag.clusters[cid]!;
    for (let v = 0; v < c.vertexCount; v += 1) {
      const unpacked = unpackQuantizedMeshletVertex(
        dag.quantizedVertices,
        (c.vertexOffset + v) * QUANTIZED_VERTEX_STRIDE_WORDS,
        c.aabbMin,
        c.aabbMax
      );
      const dst = vCursor + v;
      positions[dst * 3 + 0] = unpacked.position[0];
      positions[dst * 3 + 1] = unpacked.position[1];
      positions[dst * 3 + 2] = unpacked.position[2];
      normals[dst * 3 + 0] = unpacked.normal[0];
      normals[dst * 3 + 1] = unpacked.normal[1];
      normals[dst * 3 + 2] = unpacked.normal[2];
      uvs[dst * 2 + 0] = unpacked.uv[0];
      uvs[dst * 2 + 1] = unpacked.uv[1];
    }
    const microEnd = c.microIndexOffset + c.triangleCount * MICRO_INDEX_STRIDE_BYTES;
    for (let m = c.microIndexOffset; m < microEnd; m += 1) {
      indices[iCursor] = vCursor + dag.microIndices[m]!;
      iCursor += 1;
    }
    vCursor += c.vertexCount;
  }

  return defineAuraCustomGeometry({ positions, normals, uvs, indices });
}

/* ========================================================================== */
/* 1. rendererVirtualGeometry (`renderer.virtualGeometry`)                    */
/* ========================================================================== */

/**
 * `renderer.virtualGeometry(options?)` — Configures Browser Nanite GPU Meshlets,
 * two-phase 4-mip LDS Hi-Z occlusion culling, 4-bucket `drawIndexedIndirect`
 * compaction, and automatic WebGL2 `WEBGL_multi_draw` fallback.
 */
export function rendererVirtualGeometry(
  options: AuraVirtualGeometryRendererOptions = {}
): AuraVirtualGeometryHandle {
  const backend = options.backend ?? "auto";
  if (!VALID_BACKENDS.has(backend)) {
    throw new RangeError(`rendererVirtualGeometry.backend must be "auto", "webgpu", or "webgl2" (got "${String(backend)}").`);
  }
  const hizDepthMode = options.hizDepthMode ?? "standard";
  if (!VALID_DEPTH_MODES.has(hizDepthMode)) {
    throw new RangeError(`rendererVirtualGeometry.hizDepthMode must be "standard" or "reversed-z".`);
  }
  const debugView = options.debugView ?? "shaded";
  if (!VALID_DEBUG_VIEWS.has(debugView)) {
    throw new RangeError(`rendererVirtualGeometry.debugView must be "shaded", "clusters", or "lod".`);
  }

  const errorThresholdPx = assertPositiveFinite(
    options.errorThresholdPx ?? 1.0,
    "rendererVirtualGeometry.errorThresholdPx"
  );
  const maxDrawsPerBucket = assertIntegerInRange(
    options.maxDrawsPerBucket ?? 65536,
    64,
    1_048_576,
    "rendererVirtualGeometry.maxDrawsPerBucket"
  );

  const config: AuraVirtualGeometryRendererConfig = Object.freeze({
    enabled: options.enabled !== false,
    backend,
    errorThresholdPx,
    twoPhaseOcclusion: options.twoPhaseOcclusion !== false,
    frustumCulling: options.frustumCulling !== false,
    normalConeCulling: options.normalConeCulling !== false,
    hizDepthMode,
    maxDrawsPerBucket,
    supportsMultiDraw: options.supportsMultiDraw !== false,
    debugView,
    debugModeIndex: virtualGeometryDebugModeToIndex(debugView)
  });

  const shaders: AuraVirtualGeometryShaderBundle = Object.freeze({
    hizBuild4MipWgsl: HIZ_BUILD_4MIP_WGSL,
    clusterDagCullWgsl: CLUSTER_DAG_CULL_WGSL,
    webgl2VertexGlsl: VIRTUAL_GEOMETRY_GLSL_VERT,
    webgl2FragmentGlsl: VIRTUAL_GEOMETRY_GLSL_FRAG
  });

  const limits: AuraVirtualGeometryLimits = Object.freeze({
    maxVerticesPerMeshlet: MESHLET_MAX_VERTICES,
    maxTrianglesPerMeshlet: MESHLET_MAX_TRIANGLES,
    quantizedVertexStrideBytes: QUANTIZED_VERTEX_STRIDE_BYTES,
    microIndexStrideBytes: MICRO_INDEX_STRIDE_BYTES,
    hizMipsPerPass: HIZ_MIPS_PER_PASS,
    indirectDrawBucketCount: INDIRECT_DRAW_BUCKET_COUNT,
    maxStorageBuffersPerStage: VIRTUAL_GEOMETRY_MAX_STORAGE_BUFFERS,
    gpuClusterStrideFloats: GPU_CLUSTER_STRIDE_FLOATS
  });

  const selectCut = (
    dag: ClusterLodDag,
    camera: ClusterDagCamera,
    overrideThresholdPx?: number,
    cutOptions: SelectClusterDagCutOptions = {}
  ): ClusterDagCutResult =>
    selectClusterDagCut(dag, camera, overrideThresholdPx ?? config.errorThresholdPx, {
      frustumCull: cutOptions.frustumCull ?? config.frustumCulling,
      coneCull: cutOptions.coneCull ?? config.normalConeCulling,
      ...(cutOptions.doubleSided !== undefined ? { doubleSided: cutOptions.doubleSided } : {}),
      ...(cutOptions.hizPyramid ? { hizPyramid: cutOptions.hizPyramid } : {}),
      ...(cutOptions.twoPhaseHiZ && config.twoPhaseOcclusion ? { twoPhaseHiZ: cutOptions.twoPhaseHiZ } : {})
    });

  const buildBatches = (
    dag: ClusterLodDag,
    cut: ClusterDagCutResult,
    batchOpts: BuildWebGl2MultiDrawOptions = {}
  ): readonly WebGl2MultiDrawBatch[] =>
    buildWebGl2MultiDrawBatches(dag, cut, {
      supportsMultiDraw: batchOpts.supportsMultiDraw ?? config.supportsMultiDraw,
      ...(batchOpts.indexType ? { indexType: batchOpts.indexType } : {}),
      maxDrawsPerBatch: batchOpts.maxDrawsPerBatch ?? Math.min(config.maxDrawsPerBucket, 65536)
    });

  return Object.freeze<AuraVirtualGeometryHandle>({
    kind: "aura-virtual-geometry-renderer" as const,
    name: options.name ?? "virtual-geometry-renderer",
    config,
    shaders,
    limits,
    buildMeshlets: (source, opts) => buildMeshlets(resolveMeshInput(source, "rendererVirtualGeometry.buildMeshlets"), opts),
    buildDag: (source, opts) => buildClusterLodDag(resolveMeshInput(source, "rendererVirtualGeometry.buildDag"), opts),
    selectCut,
    buildHiZ: (depthBuffer, width, height) =>
      buildHiZPyramid4Mip(depthBuffer, width, height, { reversedZ: config.hizDepthMode === "reversed-z" }),
    sampleHiZ: (pyramid, minU, minV, maxU, maxV) => sampleHiZRectDepth(pyramid, minU, minV, maxU, maxV),
    buildWebGl2Batches: buildBatches,
    packClusterBounds: (dag) => packClusterBoundsTexture(dag),
    computeNormalCone: (positions, triangleIndices, boundingSphere) =>
      computeMeshletNormalCone(positions, triangleIndices, boundingSphere),
    evaluateFrame: (dag, camera, frameOpts = {}) => {
      const cut = selectCut(dag, camera, frameOpts.errorThresholdPx, frameOpts);
      const supportsMultiDraw = frameOpts.supportsMultiDraw ?? config.supportsMultiDraw;
      const webgl2Batches = buildBatches(dag, cut, {
        supportsMultiDraw,
        ...(frameOpts.indexType ? { indexType: frameOpts.indexType } : {})
      });
      const useWebGpu =
        config.backend === "webgpu" ||
        (config.backend === "auto" && frameOpts.webgpuAvailable === true);
      const activePath = useWebGpu
        ? "webgpu-indirect"
        : supportsMultiDraw
          ? "webgl2-multi-draw"
          : "webgl2-draw-elements";
      return Object.freeze({
        activePath,
        cut,
        webgl2Batches,
        debugModeIndex: config.debugModeIndex
      });
    }
  });
}

/* ========================================================================== */
/* 2. lodMeshlets (`lod.meshlets`)                                            */
/* ========================================================================== */

export class AuraLodMeshletsBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly dag: ClusterLodDag;
  readonly errorThresholdPx: number;
  readonly doubleSided: boolean;
  readonly debugView: AuraVirtualGeometryDebugView;
  readonly boundsTexture: ClusterBoundsTextureData;

  constructor(
    node: AuraGroupNode,
    dag: ClusterLodDag,
    errorThresholdPx: number,
    doubleSided: boolean,
    debugView: AuraVirtualGeometryDebugView
  ) {
    super(node);
    this.dag = dag;
    this.errorThresholdPx = errorThresholdPx;
    this.doubleSided = doubleSided;
    this.debugView = debugView;
    this.boundsTexture = packClusterBoundsTexture(dag);
  }

  selectCut(
    camera: ClusterDagCamera,
    errorThresholdPx = this.errorThresholdPx,
    options: SelectClusterDagCutOptions = {}
  ): ClusterDagCutResult {
    return selectClusterDagCut(this.dag, camera, errorThresholdPx, {
      doubleSided: options.doubleSided ?? this.doubleSided,
      ...options
    });
  }

  buildWebGl2Batches(
    camera: ClusterDagCamera,
    errorThresholdPx = this.errorThresholdPx,
    options: SelectClusterDagCutOptions & BuildWebGl2MultiDrawOptions = {}
  ): readonly WebGl2MultiDrawBatch[] {
    const cut = this.selectCut(camera, errorThresholdPx, options);
    return buildWebGl2MultiDrawBatches(this.dag, cut, {
      ...(options.supportsMultiDraw !== undefined ? { supportsMultiDraw: options.supportsMultiDraw } : {}),
      ...(options.indexType ? { indexType: options.indexType } : {}),
      ...(options.maxDrawsPerBatch !== undefined ? { maxDrawsPerBatch: options.maxDrawsPerBatch } : {})
    });
  }

  evaluateClusterProjectedError(clusterId: number, camera: ClusterDagCamera): number {
    const cluster = this.dag.clusters[clusterId];
    if (!cluster) throw new RangeError(`lodMeshlets.evaluateClusterProjectedError: invalid clusterId ${clusterId}.`);
    return computeClusterProjectedErrorPx(cluster.lodBounds, cluster.ownError, camera);
  }

  isClusterConeCulled(clusterId: number, cameraPosition: VirtualGeometryVec3): boolean {
    const cluster = this.dag.clusters[clusterId];
    if (!cluster) throw new RangeError(`lodMeshlets.isClusterConeCulled: invalid clusterId ${clusterId}.`);
    if (this.doubleSided) return false;
    return isMeshletConeCulled(cluster.normalCone, cluster.boundingSphere, cameraPosition);
  }

  toCutGeometrySpec(cut: ClusterDagCutResult): AuraCustomGeometrySpec {
    return materializeCutToGeometrySpec(this.dag, cut);
  }

  getSummary(): AuraLodMeshletsSummary {
    return Object.freeze({
      name: this.toJSON().name ?? "lod-meshlets",
      clusterCount: this.dag.clusters.length,
      leafClusterCount: this.dag.leafClusterIds.length,
      rootClusterCount: this.dag.rootClusterIds.length,
      groupCount: this.dag.groups.length,
      lodLevelCount: this.dag.lodLevelCount,
      totalLeafTriangles: this.dag.totalLeafTriangles,
      quantizedVertexBytes: this.dag.quantizedVertices.byteLength,
      microIndexBytes: this.dag.microIndices.byteLength,
      globalIndexBytes: this.dag.globalIndices.byteLength,
      gpuClusterBytes: this.dag.gpuClusterBuffer.byteLength,
      errorThresholdPx: this.errorThresholdPx,
      doubleSided: this.doubleSided,
      debugView: this.debugView
    });
  }
}

/**
 * `lod.meshlets(source, options?)` or `lod.meshlets({ mesh, ...options })` —
 * Partitions a mesh into deterministic 64-vert / 128-tri GPU meshlets and builds
 * a watertight Cluster LOD DAG scene node ready for WebGPU indirect draw or WebGL2
 * `WEBGL_multi_draw` submission.
 */
export function lodMeshlets(input: AuraLodMeshletsInput): AuraLodMeshletsBuilder;
export function lodMeshlets(source: AuraLodMeshletsSource, options?: AuraLodMeshletsOptions): AuraLodMeshletsBuilder;
export function lodMeshlets(
  sourceOrInput: AuraLodMeshletsSource | AuraLodMeshletsInput,
  maybeOptions?: AuraLodMeshletsOptions
): AuraLodMeshletsBuilder {
  const isSingleObject =
    maybeOptions === undefined &&
    typeof sourceOrInput === "object" &&
    sourceOrInput !== null &&
    "mesh" in sourceOrInput;

  const source = isSingleObject ? sourceOrInput.mesh : (sourceOrInput as AuraLodMeshletsSource);
  const options: AuraLodMeshletsOptions = isSingleObject ? sourceOrInput : (maybeOptions ?? {});

  const errorThresholdPx = assertPositiveFinite(
    options.errorThresholdPx ?? 1.0,
    "lodMeshlets.errorThresholdPx"
  );
  const debugView = options.debugView ?? "shaded";
  if (!VALID_DEBUG_VIEWS.has(debugView)) {
    throw new RangeError(`lodMeshlets.debugView must be "shaded", "clusters", or "lod".`);
  }
  const doubleSided = options.doubleSided === true;
  const meshInput = resolveMeshInput(source, "lodMeshlets");
  const dag = buildClusterLodDag(meshInput, {
    ...(options.maxVertices !== undefined ? { maxVertices: options.maxVertices } : {}),
    ...(options.maxTriangles !== undefined ? { maxTriangles: options.maxTriangles } : {}),
    ...(options.maxLodLevels !== undefined ? { maxLodLevels: options.maxLodLevels } : {}),
    ...(options.groupSize !== undefined ? { groupSize: options.groupSize } : {})
  });

  const name = options.name ?? "lod-meshlets";
  const resolvedMaterial: AuraMaterialSpec | undefined =
    options.material ??
    (options.color !== undefined
      ? { color: auraColorToHex(options.color, "lodMeshlets.color") as string, doubleSided }
      : doubleSided
        ? { doubleSided: true }
        : undefined);

  // Build root-level proxy geometry so standard scene inspection and fallback passes can render immediately
  const rootCut: ClusterDagCutResult = {
    errorThresholdPx,
    cutClusterIds: dag.rootClusterIds,
    visibleClusterIds: dag.rootClusterIds,
    phase1RetryClusterIds: [],
    phase2RescuedClusterIds: [],
    culledFrustum: 0,
    culledCone: 0,
    culledHiZ: 0,
    totalCutTriangles: dag.rootClusterIds.reduce((s, id) => s + dag.clusters[id]!.triangleCount, 0),
    totalVisibleTriangles: dag.rootClusterIds.reduce((s, id) => s + dag.clusters[id]!.triangleCount, 0),
    lodHistogram: []
  };
  const proxyGeometry = materializeCutToGeometrySpec(dag, rootCut);

  const proxyChild = primitive("custom", {
    name: `${name}:proxy`,
    geometry: proxyGeometry,
    ...(resolvedMaterial ? { material: resolvedMaterial } : {}),
    ...(options.castShadow !== undefined ? { castShadow: options.castShadow } : {}),
    ...(options.receiveShadow !== undefined ? { receiveShadow: options.receiveShadow } : {})
  }).toJSON();

  // Compute reference aggregate normal cone on root clusters for metadata diagnostics
  const rootConeSamples = dag.rootClusterIds.map((id) => ({
    clusterId: id,
    canCull: dag.clusters[id]!.normalCone.canCull,
    cutoff: dag.clusters[id]!.normalCone.cutoff
  }));

  const groupNode: AuraGroupNode = {
    kind: "group",
    name,
    ...(options.position ? { position: [...options.position] as [number, number, number] } : {}),
    ...(options.pivot ? { pivot: [...options.pivot] as [number, number, number] } : {}),
    ...(options.rotation ? { rotation: [...options.rotation] as [number, number, number] } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    ...(options.lookAt ? { lookAt: [...options.lookAt] as [number, number, number] } : {}),
    ...(options.rotationOrder !== undefined ? { rotationOrder: options.rotationOrder } : {}),
    ...(options.quaternion ? { quaternion: [...options.quaternion] as [number, number, number, number] } : {}),
    ...(options.renderOrder !== undefined ? { renderOrder: options.renderOrder } : {}),
    ...(options.frustumCulled !== undefined ? { frustumCulled: options.frustumCulled } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {}),
    children: [proxyChild],
    userData: {
      ...(options.userData ?? {}),
      auraVirtualGeometry: {
        kind: "cluster-lod-dag",
        clusterCount: dag.clusters.length,
        leafClusterCount: dag.leafClusterIds.length,
        rootClusterCount: dag.rootClusterIds.length,
        groupCount: dag.groups.length,
        lodLevelCount: dag.lodLevelCount,
        totalLeafTriangles: dag.totalLeafTriangles,
        maxVerticesPerMeshlet: dag.maxVerticesPerMeshlet,
        maxTrianglesPerMeshlet: dag.maxTrianglesPerMeshlet,
        quantizedVertexStrideBytes: QUANTIZED_VERTEX_STRIDE_BYTES,
        quantizedVertexBytes: dag.quantizedVertices.byteLength,
        microIndexBytes: dag.microIndices.byteLength,
        globalIndexBytes: dag.globalIndices.byteLength,
        gpuClusterBytes: dag.gpuClusterBuffer.byteLength,
        errorThresholdPx,
        doubleSided,
        debugView,
        debugModeIndex: virtualGeometryDebugModeToIndex(debugView),
        rootConeSamples
      }
    }
  };

  return new AuraLodMeshletsBuilder(groupNode, dag, errorThresholdPx, doubleSided, debugView);
}
