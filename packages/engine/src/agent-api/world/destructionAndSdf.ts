/**
 * Aura3D 6.4.2 — Package 13 Public Scene Builders:
 *   - `worldVoxelDestructible` (`world.voxelDestructible` + `.carve(shape, tool)`)
 *   - `physicsShatter`         (`physics.shatter` 3D/2.5D Voronoi fracturing)
 *   - `worldMetaballs`         (`world.metaballs` live smooth-min WebGPU/CPU Marching Cubes)
 *   - `worldSdfVolume`         (`world.sdfVolume` CSG SDF Marching Cubes / Surface Nets)
 *   - `physicsRope`            (`physics.rope` XPBD cables/chains/hoses/vines with Bishop-frame skinning)
 *   - `effectsShatterReform`   (`effects.shatterReform` Voronoi shatter-to-target morph VFX)
 *
 * Pure, tree-shakeable builders with zero top-level side effects.
 */

import {
  ShatterReformTransition,
  VoxelDestructibleVolume,
  XPBD_ROPE_STYLE_PRESETS,
  XpbdRopeSystem,
  shatterMeshVoronoi,
  type ShatterReformShaderSpec,
  type ShatterReformShardState,
  type SliceableMeshData,
  type VoronoiShard,
  type VoronoiShatterMode,
  type VoronoiShatterResult,
  type VoxelCarveResult,
  type VoxelCarveShape,
  type VoxelCarveTool,
  type VoxelDestructibleOptions,
  type VoxelSpec,
  type VoxelStepStats,
  type VoxelVolumeDimensions,
  type XpbdRopeBreakEvent,
  type XpbdRopeStepStats,
  type XpbdRopeStyle,
  type XpbdRopeTubeGeometry
} from "@aura3d/physics/solverless";
import {
  MARCHING_CUBES_WGSL,
  createWebGpuMarchingCubesPipelineSpec,
  extractMarchingCubesMesh,
  extractSurfaceNetsMesh,
  type AuraSdfOp,
  type MarchingCubesMeshResult,
  type MetaballSpec,
  type SdfBounds,
  type WebGpuMarchingCubesPipelineSpec
} from "@aura3d/rendering/world";
import {
  defineAuraCustomGeometry,
  defineAuraDynamicGeometry,
  normalizeGeometryAttributes,
  type AuraCustomGeometrySpec
} from "../RootGeometry.js";
import { auraColorToHex, parseAuraColorLinear } from "../color.js";
import { AuraNodeBuilder, toSceneNode } from "../nodes/builder.js";
import {
  MeshSimDriver,
  attachSimDriver,
  collidePointSet,
  defaultSimRuntimeId,
  type AuraSimColliderWorld,
  type AuraSimCollisionStats,
  type AuraSimDriveOptions,
  type MeshFrame,
  type SimTransform
} from "../physics/simDrivers.js";
import { group } from "../nodes/groups.js";
import { primitive } from "../nodes/primitives.js";
import type {
  AuraColor,
  AuraCustomMaterialSpec,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraSceneNode,
  AuraVec3
} from "../nodes/types.js";

/* ========================================================================= */
/* Shared geometry / color helpers                                           */
/* ========================================================================= */

export type ShatterMeshInput =
  | SliceableMeshData
  | AuraCustomGeometrySpec
  | AuraPrimitiveNode
  | AuraNodeBuilder<AuraPrimitiveNode>;

function createBoxSliceableMesh(sx: number, sy: number, sz: number): SliceableMeshData {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const faces: readonly { readonly n: readonly [number, number, number]; readonly v: readonly (readonly [number, number, number])[] }[] = [
    { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] }
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const qUv: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

  for (let f = 0; f < faces.length; f++) {
    const face = faces[f]!;
    const base = positions.length / 3;
    for (let i = 0; i < 4; i++) {
      const v = face.v[i]!;
      positions.push(v[0], v[1], v[2]);
      normals.push(face.n[0], face.n[1], face.n[2]);
      uvs.push(qUv[i]![0], qUv[i]![1]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices)
  };
}

function extractSliceableMesh(input: ShatterMeshInput, where: string): {
  readonly mesh: SliceableMeshData;
  readonly material?: AuraMaterialSpec;
  readonly position?: AuraVec3;
  readonly name?: string;
} {
  if (!input || typeof input !== "object") {
    throw new RangeError(`${where}: mesh input must be a geometry spec, SliceableMeshData, or primitive node.`);
  }
  // Unwrap AuraNodeBuilder or raw AuraPrimitiveNode
  if (input instanceof AuraNodeBuilder || ("kind" in input && input.kind === "primitive")) {
    const node = toSceneNode(input as AuraNodeBuilder<AuraSceneNode> | AuraSceneNode) as AuraPrimitiveNode;
    if (node.kind !== "primitive") {
      throw new RangeError(`${where}: expected a primitive mesh node.`);
    }
    if (node.geometry) {
      const norm = normalizeGeometryAttributes(node.geometry);
      return {
        mesh: {
          positions: norm.positions,
          normals: norm.normals,
          uvs: norm.uvs,
          indices: norm.indices
        },
        material: node.material,
        position: node.position,
        name: node.name
      };
    }
    const sz = node.size;
    const sx = Array.isArray(sz) ? sz[0] : typeof sz === "number" ? sz : 1;
    const sy = Array.isArray(sz) ? sz[1] : typeof sz === "number" ? sz : 1;
    const szZ = Array.isArray(sz) ? sz[2] : typeof sz === "number" ? sz : 1;
    return {
      mesh: createBoxSliceableMesh(sx, sy, szZ),
      material: node.material,
      position: node.position,
      name: node.name
    };
  }
  if ("kind" in input && input.kind === "aura-custom-geometry") {
    const norm = normalizeGeometryAttributes(input);
    return {
      mesh: {
        positions: norm.positions,
        normals: norm.normals,
        uvs: norm.uvs,
        indices: norm.indices
      }
    };
  }
  if ("positions" in input) {
    return { mesh: input };
  }
  throw new RangeError(`${where}: unsupported mesh input.`);
}

function toLinearRgb(color: AuraColor | undefined, fallback: readonly [number, number, number]): readonly [number, number, number] {
  if (color === undefined) return fallback;
  const rgba = parseAuraColorLinear(color as string | number);
  return [rgba[0], rgba[1], rgba[2]];
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ========================================================================= */
/* 1. worldVoxelDestructible                                                 */
/* ========================================================================= */

export interface WorldVoxelDestructibleOptions extends VoxelDestructibleOptions {
  readonly material?: AuraMaterialSpec;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraVoxelDestructibleNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly volume: VoxelDestructibleVolume;
  readonly voxelMaterial: AuraMaterialSpec;

  constructor(node: AuraGroupNode, volume: VoxelDestructibleVolume, voxelMaterial: AuraMaterialSpec) {
    super(node);
    this.volume = volume;
    this.voxelMaterial = voxelMaterial;
  }

  /** Carve voxels live (`sphere` / `box` / `ray`) and detach unsupported islands into falling AVBD rigid bodies. */
  carve(shape: VoxelCarveShape, tool: VoxelCarveTool = "blast"): VoxelCarveResult {
    return this.volume.carve(shape, tool);
  }

  /** Step falling voxel rubble islands, auto-freeze settled debris, and remesh dirty chunks within budget. */
  step(dt: number): VoxelStepStats {
    return this.volume.step(dt);
  }

  /** Rebuild a fresh custom geometry spec for the current carved static voxel volume. */
  rebuildGeometry(): AuraCustomGeometrySpec {
    const merged = this.volume.buildMergedMesh();
    return defineAuraDynamicGeometry({
      positions: merged.positions,
      normals: merged.normals,
      uvs: merged.uvs,
      colors: merged.colors,
      indices: merged.indices
    });
  }
}

/**
 * 1-line builder for Teardown-style 94k-voxel chunked destruction with greedy meshing,
 * live `.carve(shape, tool)`, 6-neighbor flood-fill island splitting, rubble freezing,
 * and frame-time auto-budgeting.
 */
export function worldVoxelDestructible(
  voxelSpec: VoxelSpec | VoxelVolumeDimensions,
  options: WorldVoxelDestructibleOptions = {}
): AuraVoxelDestructibleNodeBuilder {
  const volume = new VoxelDestructibleVolume(voxelSpec, options);
  const merged = volume.buildMergedMesh();
  const material: AuraMaterialSpec = options.material ?? {
    color: "#ffffff",
    roughness: 0.84,
    metallic: 0.04,
    vertexColors: "on"
  };

  const children = merged.vertexCount > 0
    ? [
        primitive("custom", {
          name: `${options.name ?? "voxel-destructible"}-static`,
          geometry: defineAuraDynamicGeometry({
            positions: merged.positions,
            normals: merged.normals,
            uvs: merged.uvs,
            colors: merged.colors,
            indices: merged.indices
          }),
          material,
          castShadow: true,
          receiveShadow: true
        })
      ]
    : [];

  const root = group(options.name ?? "voxel-destructible", children, {
    position: options.position,
    userData: {
      auraWorld: "voxel-destructible",
      dimensions: [volume.sizeX, volume.sizeY, volume.sizeZ],
      voxelSize: volume.voxelSize,
      solidVoxels: volume.solidVoxelCount,
      autoFreezeRubble: volume.autoFreezeRubble,
      splitDisconnectedIslands: volume.splitDisconnectedIslands
    }
  }).toJSON();

  return new AuraVoxelDestructibleNodeBuilder(root, volume, material);
}

/* ========================================================================= */
/* 2. physicsShatter                                                         */
/* ========================================================================= */

export interface PhysicsShatterOptions {
  readonly impactPoint: AuraVec3;
  readonly shards?: number;
  readonly mode?: VoronoiShatterMode;
  readonly innerMaterial?: AuraMaterialSpec;
  readonly outerMaterial?: AuraMaterialSpec;
  readonly impulse?: number;
  readonly refractureDepth?: number;
  readonly concentration?: number;
  readonly capUvScale?: number;
  readonly seed?: number;
  readonly planeNormal25D?: AuraVec3;
  readonly name?: string;
}

export class AuraShatterNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly result: VoronoiShatterResult;
  readonly shards: readonly VoronoiShard[];
  readonly innerMaterial: AuraMaterialSpec;
  readonly outerMaterial: AuraMaterialSpec;

  constructor(
    node: AuraGroupNode,
    result: VoronoiShatterResult,
    outerMaterial: AuraMaterialSpec,
    innerMaterial: AuraMaterialSpec
  ) {
    super(node);
    this.result = result;
    this.shards = result.shards;
    this.outerMaterial = outerMaterial;
    this.innerMaterial = innerMaterial;
  }

  /** Refracture a specific shard on secondary impact into further watertight sub-shards. */
  refracture(shardIndex: number, impactPoint: AuraVec3, shards = 4, impulse = 4.0): VoronoiShatterResult {
    const target = this.shards[shardIndex];
    if (!target) {
      throw new RangeError(`AuraShatterNodeBuilder.refracture: invalid shardIndex ${shardIndex}.`);
    }
    const worldPos = new Float32Array(target.positions.length);
    for (let i = 0; i < target.positions.length; i += 3) {
      worldPos[i] = target.positions[i]! + target.centroid[0];
      worldPos[i + 1] = target.positions[i + 1]! + target.centroid[1];
      worldPos[i + 2] = target.positions[i + 2]! + target.centroid[2];
    }
    return shatterMeshVoronoi(
      {
        positions: worldPos,
        normals: target.normals,
        uvs: target.uvs,
        indices: target.indices
      },
      {
        impactPoint,
        shards,
        mode: this.result.mode,
        impulse
      }
    );
  }
}

/**
 * 1-line real-time 3D/2.5D impact-concentrated Voronoi mesh shatter builder with
 * watertight planar interior caps, interior UVs (`innerMaterial`), volume conservation,
 * and optional multi-generation `refractureDepth`.
 */
export function physicsShatter(
  meshNode: ShatterMeshInput,
  options: PhysicsShatterOptions
): AuraShatterNodeBuilder {
  const extracted = extractSliceableMesh(meshNode, "physicsShatter");
  const result = shatterMeshVoronoi(extracted.mesh, {
    impactPoint: options.impactPoint,
    shards: options.shards,
    mode: options.mode,
    impulse: options.impulse,
    refractureDepth: options.refractureDepth,
    concentration: options.concentration,
    capUvScale: options.capUvScale,
    seed: options.seed,
    planeNormal25D: options.planeNormal25D
  });

  const outerMaterial: AuraMaterialSpec = options.outerMaterial ?? extracted.material ?? {
    color: "#9aa3ad",
    roughness: 0.65,
    metallic: 0.1
  };
  const innerMaterial: AuraMaterialSpec = options.innerMaterial ?? {
    color: "#6b5f58",
    roughness: 0.92,
    metallic: 0.02
  };

  const children = result.shards.map((shard) => {
    const geo = defineAuraCustomGeometry({
      positions: shard.positions,
      normals: shard.normals,
      uvs: shard.uvs,
      indices: shard.indices,
      groups: shard.groups.map((g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex }))
    });
    return primitive("custom", {
      name: shard.id,
      position: [shard.centroid[0], shard.centroid[1], shard.centroid[2]],
      geometry: geo,
      material: outerMaterial,
      castShadow: true,
      receiveShadow: true,
      userData: {
        auraPhysics: "voronoi-shard",
        volume: shard.volume,
        generation: shard.generation,
        initialVelocity: shard.initialVelocity,
        initialAngularVelocity: shard.initialAngularVelocity,
        innerMaterial
      }
    });
  });

  const root = group(options.name ?? `${extracted.name ?? "mesh"}-shattered`, children, {
    position: extracted.position,
    userData: {
      auraPhysics: "voronoi-shatter",
      mode: result.mode,
      shardCount: result.shards.length,
      sourceVolume: result.sourceVolume,
      totalShardVolume: result.totalShardVolume,
      volumeConservationRatio: result.volumeConservationRatio,
      innerMaterial
    }
  }).toJSON();

  return new AuraShatterNodeBuilder(root, result, outerMaterial, innerMaterial);
}

/* ========================================================================= */
/* 3. worldMetaballs                                                         */
/* ========================================================================= */

export interface WorldMetaballsOptions {
  readonly count?: number;
  readonly resolution?: 64 | 96 | 128 | number;
  readonly isoLevel?: number;
  readonly smoothBlend?: number;
  readonly balls?: readonly MetaballSpec[];
  readonly bounds?: SdfBounds;
  readonly seed?: number;
  readonly material?: AuraMaterialSpec;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraMetaballsNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly balls: { position: [number, number, number]; radius: number; strength: number }[];
  readonly resolution: number;
  readonly isoLevel: number;
  readonly smoothBlend: number;
  readonly bounds: SdfBounds;
  readonly wgslShader: string;
  readonly pipelineSpec: WebGpuMarchingCubesPipelineSpec;
  private meshResult: MarchingCubesMeshResult;

  constructor(
    node: AuraPrimitiveNode,
    balls: { position: [number, number, number]; radius: number; strength: number }[],
    resolution: number,
    isoLevel: number,
    smoothBlend: number,
    bounds: SdfBounds,
    initialMesh: MarchingCubesMeshResult
  ) {
    super(node);
    this.balls = balls;
    this.resolution = resolution;
    this.isoLevel = isoLevel;
    this.smoothBlend = smoothBlend;
    this.bounds = bounds;
    this.meshResult = initialMesh;
    this.wgslShader = MARCHING_CUBES_WGSL;
    this.pipelineSpec = createWebGpuMarchingCubesPipelineSpec(resolution, bounds);
  }

  get currentMesh(): MarchingCubesMeshResult {
    return this.meshResult;
  }

  /** Re-extract the live smooth-min metaball isosurface after updating ball positions/radii. */
  rebuildMesh(): MarchingCubesMeshResult {
    this.meshResult = extractMarchingCubesMesh(
      {
        kind: "metaballs",
        balls: this.balls,
        smoothBlend: this.smoothBlend,
        isoLevel: this.isoLevel
      },
      {
        resolution: this.resolution,
        bounds: this.bounds,
        isoLevel: this.isoLevel
      }
    );
    return this.meshResult;
  }

  /** Animate metaballs deterministically along smooth Lissajous orbits at `timeSeconds` and re-extract mesh. */
  animateAt(timeSeconds: number): MarchingCubesMeshResult {
    if (!Number.isFinite(timeSeconds)) {
      throw new RangeError(`AuraMetaballsNodeBuilder.animateAt requires finite timeSeconds.`);
    }
    const spanX = (this.bounds.max[0] - this.bounds.min[0]) * 0.24;
    const spanY = (this.bounds.max[1] - this.bounds.min[1]) * 0.24;
    const spanZ = (this.bounds.max[2] - this.bounds.min[2]) * 0.24;
    const cx = (this.bounds.min[0] + this.bounds.max[0]) * 0.5;
    const cy = (this.bounds.min[1] + this.bounds.max[1]) * 0.5;
    const cz = (this.bounds.min[2] + this.bounds.max[2]) * 0.5;

    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i]!;
      const phase = i * 1.6180339887 * Math.PI;
      b.position[0] = cx + Math.sin(timeSeconds * (0.9 + i * 0.13) + phase) * spanX;
      b.position[1] = cy + Math.cos(timeSeconds * (0.75 + i * 0.17) + phase * 0.7) * spanY;
      b.position[2] = cz + Math.sin(timeSeconds * (1.1 + i * 0.11) + phase * 1.3) * spanZ;
    }
    return this.rebuildMesh();
  }
}

/**
 * 1-line builder for live WebGPU WGSL + CPU/WebGL2 smooth-min organic Marching Cubes metaballs.
 */
export function worldMetaballs(options: WorldMetaballsOptions = {}): AuraMetaballsNodeBuilder {
  const resolution = options.resolution ?? 64;
  if (!Number.isFinite(resolution) || !Number.isInteger(resolution) || resolution < 4 || resolution > 256) {
    throw new RangeError(`worldMetaballs: resolution must be an integer in [4, 256], got ${String(resolution)}.`);
  }
  const isoLevel = options.isoLevel ?? 0;
  const smoothBlend = options.smoothBlend ?? 0.35;
  const bounds: SdfBounds = options.bounds ?? { min: [-1.6, -1.6, -1.6], max: [1.6, 1.6, 1.6] };

  let balls: { position: [number, number, number]; radius: number; strength: number }[];
  if (options.balls) {
    if (options.balls.length === 0) {
      throw new RangeError("worldMetaballs: balls array must contain at least one MetaballSpec.");
    }
    balls = options.balls.map((b) => ({
      position: [b.position[0], b.position[1], b.position[2]],
      radius: b.radius,
      strength: b.strength ?? 1.0
    }));
  } else {
    const count = options.count ?? 6;
    if (!Number.isFinite(count) || !Number.isInteger(count) || count < 1 || count > 256) {
      throw new RangeError(`worldMetaballs: count must be an integer in [1, 256], got ${String(count)}.`);
    }
    const rng = createMulberry32(options.seed ?? 7331);
    balls = [];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const ring = count === 1 ? 0 : 0.42 + rng() * 0.25;
      balls.push({
        position: [Math.cos(angle) * ring, (rng() - 0.5) * 0.55, Math.sin(angle) * ring],
        radius: 0.36 + rng() * 0.14,
        strength: 1.0
      });
    }
  }

  const mesh = extractMarchingCubesMesh(
    { kind: "metaballs", balls, smoothBlend, isoLevel },
    { resolution, bounds, isoLevel }
  );

  const geo = defineAuraDynamicGeometry({
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    indices: mesh.indices
  });

  const material: AuraMaterialSpec = options.material ?? {
    color: "#38bdf8",
    roughness: 0.14,
    metallic: 0.85
  };

  const node = primitive("custom", {
    name: options.name ?? "world-metaballs",
    position: options.position,
    geometry: geo,
    material,
    castShadow: true,
    receiveShadow: true,
    userData: {
      auraWorld: "metaballs",
      count: balls.length,
      resolution,
      isoLevel,
      smoothBlend
    }
  }).toJSON();

  return new AuraMetaballsNodeBuilder(node, balls, resolution, isoLevel, smoothBlend, bounds, mesh);
}

/* ========================================================================= */
/* 4. worldSdfVolume                                                         */
/* ========================================================================= */

export type SdfVolumeExtractionMode = "marching-cubes" | "surface-nets";

export interface WorldSdfVolumeOptions {
  readonly resolution?: number;
  readonly ops: readonly AuraSdfOp[];
  readonly mode?: SdfVolumeExtractionMode;
  readonly bounds?: SdfBounds;
  readonly isoLevel?: number;
  readonly material?: AuraMaterialSpec;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraSdfVolumeNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly ops: AuraSdfOp[];
  readonly resolution: number;
  readonly mode: SdfVolumeExtractionMode;
  readonly bounds: SdfBounds;
  readonly isoLevel: number;
  readonly wgslShader: string;
  private meshResult: MarchingCubesMeshResult;

  constructor(
    node: AuraPrimitiveNode,
    ops: AuraSdfOp[],
    resolution: number,
    mode: SdfVolumeExtractionMode,
    bounds: SdfBounds,
    isoLevel: number,
    initialMesh: MarchingCubesMeshResult
  ) {
    super(node);
    this.ops = ops;
    this.resolution = resolution;
    this.mode = mode;
    this.bounds = bounds;
    this.isoLevel = isoLevel;
    this.meshResult = initialMesh;
    this.wgslShader = MARCHING_CUBES_WGSL;
  }

  get currentMesh(): MarchingCubesMeshResult {
    return this.meshResult;
  }

  /** Append a live CSG SDF operation (`union` / `subtract` / `smoothUnion`) and re-polygonize. */
  addOp(op: AuraSdfOp): MarchingCubesMeshResult {
    this.ops.push(op);
    return this.rebuildMesh();
  }

  rebuildMesh(): MarchingCubesMeshResult {
    const extractor = this.mode === "surface-nets" ? extractSurfaceNetsMesh : extractMarchingCubesMesh;
    this.meshResult = extractor(
      { kind: "sdfVolume", ops: this.ops, isoLevel: this.isoLevel },
      { resolution: this.resolution, bounds: this.bounds, isoLevel: this.isoLevel }
    );
    return this.meshResult;
  }
}

/**
 * 1-line builder for CSG SDF volumes (`sphere`, `box`, `cylinder` with `union`,
 * `subtract`, `smoothUnion`) extracted via WebGPU/CPU Marching Cubes or Dual Surface Nets.
 */
export function worldSdfVolume(options: WorldSdfVolumeOptions): AuraSdfVolumeNodeBuilder {
  const mode: SdfVolumeExtractionMode = options.mode ?? "marching-cubes";
  if (mode !== "marching-cubes" && mode !== "surface-nets") {
    throw new RangeError(`worldSdfVolume: unsupported mode "${String(mode)}".`);
  }
  const resolution = options.resolution ?? 48;
  const isoLevel = options.isoLevel ?? 0;
  const bounds: SdfBounds = options.bounds ?? { min: [-2, -2, -2], max: [2, 2, 2] };
  const ops = [...options.ops];

  const extractor = mode === "surface-nets" ? extractSurfaceNetsMesh : extractMarchingCubesMesh;
  const mesh = extractor(
    { kind: "sdfVolume", ops, isoLevel },
    { resolution, bounds, isoLevel }
  );

  const geo = defineAuraDynamicGeometry({
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    indices: mesh.indices
  });

  const material: AuraMaterialSpec = options.material ?? {
    color: "#cbd5e1",
    roughness: 0.62,
    metallic: 0.08
  };

  const node = primitive("custom", {
    name: options.name ?? `sdf-volume-${mode}`,
    position: options.position,
    geometry: geo,
    material,
    castShadow: true,
    receiveShadow: true,
    userData: {
      auraWorld: "sdf-volume",
      mode,
      resolution,
      opCount: ops.length
    }
  }).toJSON();

  return new AuraSdfVolumeNodeBuilder(node, ops, resolution, mode, bounds, isoLevel, mesh);
}

/* ========================================================================= */
/* 5. physicsRope                                                            */
/* ========================================================================= */

export interface PhysicsRopeOptions extends AuraSimDriveOptions {
  readonly from: AuraVec3;
  readonly to: AuraVec3;
  readonly segments?: number;
  readonly compliance?: number;
  readonly bendCompliance?: number;
  readonly radius?: number;
  readonly style?: XpbdRopeStyle;
  readonly breakForce?: number;
  readonly pinStart?: boolean;
  readonly pinEnd?: boolean;
  readonly restLength?: number;
  readonly gravity?: AuraVec3;
  readonly wind?: AuraVec3;
  readonly groundY?: number;
  readonly radialSegments?: number;
  readonly color?: AuraColor;
  readonly material?: AuraMaterialSpec;
  readonly name?: string;
}

const ROPE_SLICE_SECONDS = 1 / 240;
const ROPE_MAX_SLICES = 12;

/**
 * Drives an XPBD rope into its tube node: each frame the Bishop-frame tube is rebuilt from the node positions and
 * written with `updateAttribute` (same vertex count) or `setGeometry` (a segment snapped, so the tube splits).
 */
class RopeSimDriver extends MeshSimDriver<XpbdRopeStepStats> {
  readonly kind = "physics.rope";
  private tube: XpbdRopeTubeGeometry;
  private indices: Uint32Array;
  private brokenKey: number;

  constructor(readonly rope: XpbdRopeSystem, initialTube: XpbdRopeTubeGeometry, options: AuraSimDriveOptions | undefined) {
    super(options, 0.05);
    this.tube = initialTube;
    this.indices = initialTube.indices;
    this.brokenKey = rope.segments - rope.intactSegmentCount;
    this.seedPublished(this.meshFrame());
  }

  get currentTube(): XpbdRopeTubeGeometry { return this.tube; }

  /**
   * Collide every 1/240 s, not once per frame: a contact resolved after a whole frame moved nodes by centimetres in one
   * go, which the distance constraints read as kilonewtons of tension and snapped a hose that carries its own weight.
   */
  protected advance(dt: number): XpbdRopeStepStats {
    const slices = Math.min(ROPE_MAX_SLICES, Math.max(1, Math.ceil(dt / ROPE_SLICE_SECONDS - 1e-6)));
    const slice = dt / slices;
    let stats = this.rope.step(slice);
    for (let k = 1; k < slices; k += 1) {
      this.collide(this.lastWorld, this.lastTransform, slice);
      const next = this.rope.step(slice);
      stats = { ...next, maxTension: Math.max(stats.maxTension, next.maxTension), brokeThisStep: stats.brokeThisStep + next.brokeThisStep };
    }
    return stats;
  }

  protected collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats {
    const rope = this.rope;
    return collidePointSet({ positions: rope.positions, velocities: rope.velocities, inverseMass: rope.invMasses, count: rope.nodeCount, radius: rope.radius }, world, transform, this.coupling, dt);
  }

  /** Rebuild the tube from the current node positions (called once per step and before publishing). */
  rebuildTube(): XpbdRopeTubeGeometry {
    this.tube = this.rope.buildTubeGeometry();
    const broken = this.rope.segments - this.rope.intactSegmentCount;
    // Same partition of intact segments ⇒ identical index contents: keep one index array so the publish stays an
    // attribute update. A new break changes the vertex count and is published with setGeometry.
    if (broken !== this.brokenKey || this.tube.indices.length !== this.indices.length) {
      this.indices = this.tube.indices;
      this.brokenKey = broken;
    }
    return this.tube;
  }

  protected meshFrame(): MeshFrame {
    return { positions: this.tube.positions, normals: this.tube.normals, uvs: this.tube.uvs, indices: this.indices };
  }

  protected override publish(handle: Parameters<MeshSimDriver<XpbdRopeStepStats>["frame"]>[0]["handle"]): void {
    this.rebuildTube();
    super.publish(handle);
  }
}

export class AuraRopeNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly rope: XpbdRopeSystem;
  /** @internal App-loop driver. */
  readonly driver: RopeSimDriver;

  constructor(node: AuraPrimitiveNode, rope: XpbdRopeSystem, driver: RopeSimDriver) {
    super(node);
    this.rope = rope;
    this.driver = driver;
  }

  /** The tube mesh for the latest rope state (rebuilt after every `step`). */
  get currentTubeGeometry(): XpbdRopeTubeGeometry {
    return this.driver.currentTube;
  }

  get breakEvents(): readonly XpbdRopeBreakEvent[] {
    return this.rope.breakEvents;
  }

  /** Advance the rope now (replaces this frame's automatic step when called during a frame). */
  step(dt: number): XpbdRopeStepStats {
    const stats = this.driver.manualStep(dt);
    this.driver.rebuildTube();
    return stats;
  }

  setPinPosition(nodeIndex: number, position: AuraVec3): void {
    this.rope.setPinPosition(nodeIndex, position);
    this.driver.markDirty();
  }
}

/**
 * 1-line builder for framerate-independent XPBD ropes, cables, chains, hoses, and vines
 * with distance + bending compliance, `breakForce` snapping, and twist-free Bishop-frame skinning.
 *
 * Mounted in `createAuraApp`, the rope steps every frame (`autoStep`) and its tube is re-skinned and streamed into the
 * node (`updateAttribute`, or `setGeometry` when a segment snaps). Rope nodes collide with every non-sensor collider of
 * the app's physics world (`coupling`); `coupling.twoWay` lets a swinging rope push dynamic bodies. `from` / `to` are
 * world positions (the node has no transform of its own).
 */
export function physicsRope(options: PhysicsRopeOptions): AuraRopeNodeBuilder {
  const rope = new XpbdRopeSystem({
    from: options.from,
    to: options.to,
    segments: options.segments,
    compliance: options.compliance,
    bendCompliance: options.bendCompliance,
    radius: options.radius,
    style: options.style,
    breakForce: options.breakForce,
    pinStart: options.pinStart,
    pinEnd: options.pinEnd,
    restLength: options.restLength,
    gravity: options.gravity,
    wind: options.wind,
    groundY: options.groundY,
    radialSegments: options.radialSegments
  });

  const preset = XPBD_ROPE_STYLE_PRESETS[rope.style];
  const tube = rope.buildTubeGeometry();
  const geo = defineAuraDynamicGeometry({
    positions: tube.positions,
    normals: tube.normals,
    uvs: tube.uvs,
    indices: tube.indices
  });

  const colorHex = options.color !== undefined
    ? (auraColorToHex(options.color, "physicsRope({ color })") as string)
    : preset.defaultColor;

  const material: AuraMaterialSpec = options.material ?? {
    color: colorHex,
    roughness: preset.roughness,
    metallic: preset.metallic
  };

  const driver = new RopeSimDriver(rope, tube, options);
  const node = attachSimDriver(primitive("custom", {
    name: options.name ?? `xpbd-rope-${rope.style}`,
    geometry: geo,
    material,
    castShadow: true,
    receiveShadow: true,
    frustumCulled: false,
    userData: {
      auraPhysics: "xpbd-rope",
      style: rope.style,
      segments: rope.segments,
      compliance: rope.compliance,
      breakForce: rope.breakForce
    }
  }).runtime({ id: defaultSimRuntimeId("rope") }).toJSON(), driver);

  return new AuraRopeNodeBuilder(node, rope, driver);
}

/* ========================================================================= */
/* 6. effectsShatterReform                                                   */
/* ========================================================================= */

export interface EffectsShatterReformOptions {
  readonly shards?: number;
  readonly duration?: number;
  readonly glowColor?: AuraColor;
  readonly scatterRadius?: number;
  readonly mode?: VoronoiShatterMode;
  readonly seed?: number;
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraShatterReformNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly transition: ShatterReformTransition;
  readonly shaderSpec: ShatterReformShaderSpec;

  constructor(node: AuraGroupNode, transition: ShatterReformTransition) {
    super(node);
    this.transition = transition;
    this.shaderSpec = transition.shaderSpec;
  }

  step(dt: number): readonly ShatterReformShardState[] {
    return this.transition.step(dt);
  }

  evaluate(progress: number): readonly ShatterReformShardState[] {
    return this.transition.evaluate(progress);
  }

  reset(): void {
    this.transition.reset();
  }
}

/**
 * 1-line Voronoi shatter-to-reform morph VFX builder animating shards exploding from
 * `fromMesh`, swirling with emissive `glowColor`, and locking seamlessly into `toMesh`.
 */
export function effectsShatterReform(
  fromMesh: ShatterMeshInput,
  toMesh: ShatterMeshInput,
  options: EffectsShatterReformOptions = {}
): AuraShatterReformNodeBuilder {
  const src = extractSliceableMesh(fromMesh, "effectsShatterReform(fromMesh)");
  const dst = extractSliceableMesh(toMesh, "effectsShatterReform(toMesh)");
  const glowRgb = toLinearRgb(options.glowColor, [0.25, 0.78, 1.0]);

  const transition = new ShatterReformTransition(src.mesh, dst.mesh, {
    shards: options.shards,
    duration: options.duration,
    glowColor: glowRgb,
    scatterRadius: options.scatterRadius,
    mode: options.mode,
    seed: options.seed
  });

  const customMat: AuraMaterialSpec = {
    kind: "custom",
    custom: transition.shaderSpec as unknown as AuraCustomMaterialSpec
  };

  const children = transition.fromShards.map((shard) => {
    const geo = defineAuraCustomGeometry({
      positions: shard.positions,
      normals: shard.normals,
      uvs: shard.uvs,
      indices: shard.indices
    });
    return primitive("custom", {
      name: `reform-${shard.id}`,
      position: [shard.centroid[0], shard.centroid[1], shard.centroid[2]],
      geometry: geo,
      material: customMat,
      castShadow: true,
      receiveShadow: true
    });
  });

  const root = group(options.name ?? "shatter-reform", children, {
    position: options.position ?? src.position,
    userData: {
      auraVfx: "shatter-reform",
      shards: transition.fromShards.length,
      duration: transition.duration,
      glowColor: glowRgb
    }
  }).toJSON();

  return new AuraShatterReformNodeBuilder(root, transition);
}
