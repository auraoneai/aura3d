/**
 * Aura3D 6.4.2 (UE5 Pillar 3) — Public Pure Builder for Composable PCG Biome
 * & Spline-Exclusion Graphs (`world.pcg` / `worldPcg` + `pcgField` AST helpers).
 *
 * Pure, deterministic, tree-shakeable TypeScript with zero Three.js and zero
 * top-level side effects.
 */

import type { AuraAssetRef, AuraVec3 } from "../nodes/types.js";
import type { AuraWorldNodeBase } from "./types.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";
import {
  DualOwnerExclusionMask,
  PcgBiomeGraph,
  buildInstanceMatrix3x4,
  buildShearedRailMatrix3x4,
  compilePcgFieldToWgsl,
  evaluatePcgField,
  hashPcgString,
  pcgHash2u,
  pcgNoise2D,
  validatePcgFieldNode,
  type CompilePcgWgslOptions,
  type CompiledPcgWgslResult,
  type PcgBiomeBandDef,
  type PcgBiomeGraphOptions,
  type PcgBlockerKind,
  type PcgBounds2D,
  type PcgCookOptions,
  type PcgCookResult,
  type PcgCookedChunk,
  type PcgExclusionQuery,
  type PcgFieldNode,
  type PcgFieldSampleContext,
  type PcgHeightSampler,
  type PcgMergedAssetBatch,
  type PcgMergedInstancedResult,
  type PcgMoistureSampler,
  type PcgNodeDefinition,
  type PcgPathScatterSide,
  type PcgPlacementEdit,
  type PcgScatteredPoint,
  type PcgStructureKind,
  type PcgVec2,
  type PcgVec3,
  type PcgWgslBindingDescriptor
} from "@aura3d/rendering/world";

export {
  DualOwnerExclusionMask,
  PcgBiomeGraph,
  buildInstanceMatrix3x4,
  buildShearedRailMatrix3x4,
  compilePcgFieldToWgsl,
  evaluatePcgField,
  hashPcgString,
  pcgHash2u,
  pcgNoise2D,
  validatePcgFieldNode
};

export type {
  CompilePcgWgslOptions,
  CompiledPcgWgslResult,
  PcgBiomeBandDef,
  PcgBiomeGraphOptions,
  PcgBlockerKind,
  PcgBounds2D,
  PcgCookOptions,
  PcgCookResult,
  PcgCookedChunk,
  PcgExclusionQuery,
  PcgFieldNode,
  PcgFieldSampleContext,
  PcgHeightSampler,
  PcgMergedAssetBatch,
  PcgMergedInstancedResult,
  PcgMoistureSampler,
  PcgNodeDefinition,
  PcgPathScatterSide,
  PcgPlacementEdit,
  PcgScatteredPoint,
  PcgStructureKind,
  PcgVec2,
  PcgVec3,
  PcgWgslBindingDescriptor
};

/* -------------------------------------------------------------------------- */
/* Public Option, Handle & Builder Types (`world.pcg`)                        */
/* -------------------------------------------------------------------------- */

export type AuraPcgAssetInput = AuraAssetRef<"model"> | string;

export interface AuraPcgBiomeLayerSpec {
  readonly id: string;
  readonly asset: AuraPcgAssetInput;
  readonly minDistance: number;
  readonly density?: number;
  readonly maxPointsPerChunk?: number;
  readonly elevation?: readonly [number, number];
  readonly slopeDeg?: readonly [number, number];
  readonly moisture?: readonly [number, number];
  readonly scaleRange?: readonly [number, number];
  readonly alignToNormal?: number;
  readonly sink?: number;
  readonly priority?: number;
  readonly exclusionRadius?: number;
  readonly predicate?: PcgFieldNode;
  readonly threshold?: number;
}

export interface AuraPcgRoadSpec {
  readonly id?: string;
  readonly points: readonly AuraVec3[];
  readonly halfWidth: number;
  readonly shoulderWidth?: number;
  readonly exclusionPadding?: number;
  readonly elevationMode?: "followTerrain" | "splineY";
  readonly blockerKind?: "road" | "river";
  readonly samplesPerSegment?: number;
}

export interface AuraPcgFenceSpec {
  readonly id?: string;
  readonly points: readonly AuraVec3[];
  readonly structureKind?: PcgStructureKind;
  readonly postSpacing: number;
  readonly postHeight?: number;
  readonly railCount?: number;
  readonly railHeights?: readonly number[];
  readonly railWidth?: number;
  readonly railThickness?: number;
  readonly lateralOffset?: number;
  readonly side?: PcgPathScatterSide;
  readonly deckElevation?: number;
  readonly postAsset?: AuraPcgAssetInput;
  readonly railAsset?: AuraPcgAssetInput;
  readonly samplesPerSegment?: number;
}

export interface AuraPcgPathScatterSpec {
  readonly id?: string;
  readonly points: readonly AuraVec3[];
  readonly spacing: number;
  readonly asset: AuraPcgAssetInput;
  readonly biomeId?: string;
  readonly lateralOffset?: number;
  readonly side?: PcgPathScatterSide;
  readonly jitter?: number;
  readonly scaleRange?: readonly [number, number];
  readonly alignToPath?: boolean;
  readonly samplesPerSegment?: number;
}

export interface AuraPcgBlockerSpec {
  readonly id: string;
  readonly kind: PcgBlockerKind;
  readonly shape:
    | { readonly type: "box"; readonly bounds: PcgBounds2D; readonly padding?: number }
    | { readonly type: "circle"; readonly x: number; readonly z: number; readonly radius: number }
    | { readonly type: "spline"; readonly points: readonly AuraVec3[]; readonly halfWidth: number; readonly padding?: number };
}

export interface AuraPcgOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly seed?: number;
  readonly bounds: PcgBounds2D;
  readonly chunkSize?: number;
  readonly heightAt?: PcgHeightSampler;
  readonly moistureAt?: PcgMoistureSampler;
  readonly waterLevel?: number;
  readonly shoreMargin?: number;
  readonly biomes?: readonly AuraPcgBiomeLayerSpec[];
  readonly roads?: readonly AuraPcgRoadSpec[];
  readonly fences?: readonly AuraPcgFenceSpec[];
  readonly pathScatters?: readonly AuraPcgPathScatterSpec[];
  readonly blockers?: readonly AuraPcgBlockerSpec[];
  readonly nodes?: readonly PcgNodeDefinition[];
  readonly predicate?: PcgFieldNode;
  readonly predicateThreshold?: number;
  readonly placementEdits?: readonly PcgPlacementEdit[];
  readonly wgslOptions?: CompilePcgWgslOptions;
  readonly compileWgsl?: boolean;
  readonly autoCook?: boolean;
  readonly position?: AuraVec3;
}

export interface AuraPcgInstancedLayerSpec {
  readonly assetId: string;
  readonly assetRef: AuraAssetRef<"model"> | null;
  readonly layout: "matrix48";
  readonly cellSize: number;
  readonly instanceCount: number;
  readonly matrices: Float32Array;
  readonly chunkKeys: readonly string[];
  readonly aabb: Float32Array;
}

export interface AuraPcgNode extends AuraWorldNodeBase {
  readonly kind: "pcg-biome-graph";
  readonly id: string;
  readonly options: AuraPcgOptions;
  readonly position?: AuraVec3;
}

export interface AuraPcgHandle {
  readonly id: string;
  readonly seed: number;
  readonly bounds: PcgBounds2D;
  readonly chunkSize: number;
  readonly graph: PcgBiomeGraph;
  readonly exclusionMask: DualOwnerExclusionMask;
  readonly assetMap: Readonly<Record<string, AuraAssetRef<"model">>>;
  readonly wgsl: CompiledPcgWgslResult | null;
  readonly lastCook: PcgCookResult | null;
  cook(options?: PcgCookOptions): PcgCookResult;
  partialCook(dirtyBounds?: PcgBounds2D | readonly PcgBounds2D[], options?: PcgCookOptions): PcgCookResult;
  editPlacement(edit: PcgPlacementEdit, recook?: boolean): PcgCookResult | null;
  compileField(ast: PcgFieldNode, options?: CompilePcgWgslOptions): CompiledPcgWgslResult;
  toInstanceChunkSpecs(): readonly AuraPcgInstancedLayerSpec[];
}

export type AuraPcgBuilder = AuraWorldNodeBuilder<AuraPcgNode> & {
  readonly handle: AuraPcgHandle;
  readonly graph: PcgBiomeGraph;
  readonly cookResult: PcgCookResult | null;
  readonly wgsl: CompiledPcgWgslResult | null;
  partialCook(dirtyBounds?: PcgBounds2D | readonly PcgBounds2D[], options?: PcgCookOptions): PcgCookResult;
  editPlacement(edit: PcgPlacementEdit, recook?: boolean): PcgCookResult | null;
};

/* -------------------------------------------------------------------------- */
/* Serializable Field-AST Helper Namespace (`pcgField`)                       */
/* -------------------------------------------------------------------------- */

/** Pure factory helpers for composing serializable `PcgFieldNode` predicate ASTs. */
export const pcgField = Object.freeze({
  elevation(min?: number, max?: number): PcgFieldNode {
    return { kind: "elevation", ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  },
  slope(minDeg?: number, maxDeg?: number): PcgFieldNode {
    return { kind: "slope", ...(minDeg !== undefined ? { minDeg } : {}), ...(maxDeg !== undefined ? { maxDeg } : {}) };
  },
  moisture(min?: number, max?: number): PcgFieldNode {
    return { kind: "moisture", ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  },
  splineSdf(minDistance?: number, maxDistance?: number): PcgFieldNode {
    return {
      kind: "splineSdf",
      ...(minDistance !== undefined ? { minDistance } : {}),
      ...(maxDistance !== undefined ? { maxDistance } : {})
    };
  },
  noise(frequency: number, options?: { readonly seed?: number; readonly octaves?: number; readonly threshold?: number }): PcgFieldNode {
    return {
      kind: "noise",
      frequency,
      ...(options?.seed !== undefined ? { seed: options.seed } : {}),
      ...(options?.octaves !== undefined ? { octaves: options.octaves } : {}),
      ...(options?.threshold !== undefined ? { threshold: options.threshold } : {})
    };
  },
  smoothstep(edge0: number, edge1: number, input: PcgFieldNode): PcgFieldNode {
    return { kind: "smoothstep", edge0, edge1, input };
  },
  and(...children: PcgFieldNode[]): PcgFieldNode {
    return { kind: "and", children };
  },
  or(...children: PcgFieldNode[]): PcgFieldNode {
    return { kind: "or", children };
  }
});

/* -------------------------------------------------------------------------- */
/* Internal Pure Lowering Helpers                                             */
/* -------------------------------------------------------------------------- */

function sanitizeId(raw: string): string {
  const clean = raw.toLowerCase().replace(/[^a-z0-9_]+/g, "-").replace(/^-+|-+$/g, "");
  return clean.length > 0 ? clean.slice(0, 40) : "pcg";
}

function registerAssetInput(
  input: AuraPcgAssetInput,
  fallbackId: string,
  assetMap: Record<string, AuraAssetRef<"model">>
): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) throw new RangeError(`worldPcg: asset id for "${fallbackId}" must be non-empty.`);
    return trimmed;
  }
  if (!input || typeof input !== "object" || typeof input.id !== "string" || !input.id.trim()) {
    throw new RangeError(`worldPcg: invalid AuraAssetRef for "${fallbackId}".`);
  }
  const id = input.id.trim();
  assetMap[id] = input;
  return id;
}

function lowerDeclarativeNodes(
  options: AuraPcgOptions,
  assetMap: Record<string, AuraAssetRef<"model">>
): { readonly nodes: readonly PcgNodeDefinition[]; readonly defaultPredicate: PcgFieldNode | null } {
  const nodes: PcgNodeDefinition[] = [];
  const roadIds: string[] = [];
  const leafIds: string[] = [];

  const roads = options.roads ?? [];
  for (let i = 0; i < roads.length; i++) {
    const r = roads[i]!;
    const id = r.id?.trim() || `road_${i}`;
    roadIds.push(id);
    nodes.push({
      id,
      kind: "splineRoadCarve",
      points: r.points,
      halfWidth: r.halfWidth,
      ...(r.shoulderWidth !== undefined ? { shoulderWidth: r.shoulderWidth } : {}),
      ...(r.exclusionPadding !== undefined ? { exclusionPadding: r.exclusionPadding } : {}),
      ...(r.elevationMode !== undefined ? { elevationMode: r.elevationMode } : {}),
      ...(r.blockerKind !== undefined ? { blockerKind: r.blockerKind } : {}),
      ...(r.samplesPerSegment !== undefined ? { samplesPerSegment: r.samplesPerSegment } : {})
    });
  }

  const hasDeclarativeBiomes = (options.biomes?.length ?? 0) > 0;
  if (hasDeclarativeBiomes || roadIds.length > 0) {
    nodes.push({
      id: "heightfield",
      kind: "heightfieldSample",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {})
    });
  }

  if (hasDeclarativeBiomes) {
    const bands: PcgBiomeBandDef[] = options.biomes!.map((b) => ({
      id: b.id,
      ...(b.elevation ? { minElevation: b.elevation[0], maxElevation: b.elevation[1] } : {}),
      ...(b.slopeDeg ? { minSlopeDeg: b.slopeDeg[0], maxSlopeDeg: b.slopeDeg[1] } : {}),
      ...(b.moisture ? { minMoisture: b.moisture[0], maxMoisture: b.moisture[1] } : {}),
      ...(b.priority !== undefined ? { priority: b.priority } : {}),
      ...(b.exclusionRadius !== undefined ? { exclusionRadius: b.exclusionRadius } : {})
    }));
    nodes.push({ id: "biome_bands", kind: "biomeBands", inputs: ["heightfield"], bands });

    const scatterIds: string[] = [];
    for (let i = 0; i < options.biomes!.length; i++) {
      const b = options.biomes![i]!;
      const assetId = registerAssetInput(b.asset, b.id, assetMap);
      const scatterId = `scatter_${sanitizeId(b.id)}_${i}`;
      nodes.push({
        id: scatterId,
        kind: "poissonScatter",
        inputs: ["biome_bands"],
        assetId,
        biomeId: b.id,
        minDistance: b.minDistance,
        ...(b.density !== undefined ? { density: b.density } : {}),
        ...(b.maxPointsPerChunk !== undefined ? { maxPointsPerChunk: b.maxPointsPerChunk } : {}),
        ...(b.scaleRange !== undefined ? { scaleRange: b.scaleRange } : {}),
        ...(b.alignToNormal !== undefined ? { alignToNormal: b.alignToNormal } : {}),
        ...(b.sink !== undefined ? { sink: b.sink } : {}),
        seedOffset: i + 1
      });
      let currentId = scatterId;
      if (b.predicate || b.slopeDeg || b.moisture || b.elevation) {
        const filterId = `filter_${sanitizeId(b.id)}_${i}`;
        nodes.push({
          id: filterId,
          kind: "slopeMoistureFilter",
          inputs: [currentId],
          ...(b.slopeDeg ? { minSlopeDeg: b.slopeDeg[0], maxSlopeDeg: b.slopeDeg[1] } : {}),
          ...(b.moisture ? { minMoisture: b.moisture[0], maxMoisture: b.moisture[1] } : {}),
          ...(b.elevation ? { minElevation: b.elevation[0], maxElevation: b.elevation[1] } : {}),
          ...(b.predicate ? { predicate: b.predicate } : {}),
          ...(b.threshold !== undefined ? { threshold: b.threshold } : {})
        });
        currentId = filterId;
      }
      scatterIds.push(currentId);
    }

    let biomeStageInputs = scatterIds;
    if (options.waterLevel !== undefined) {
      nodes.push({
        id: "water_exclude",
        kind: "waterExclude",
        inputs: biomeStageInputs,
        waterLevel: options.waterLevel,
        ...(options.shoreMargin !== undefined ? { shoreMargin: options.shoreMargin } : {})
      });
      biomeStageInputs = ["water_exclude"];
    }
    if (options.predicate) {
      nodes.push({
        id: "global_predicate_filter",
        kind: "slopeMoistureFilter",
        inputs: biomeStageInputs,
        predicate: options.predicate,
        ...(options.predicateThreshold !== undefined ? { threshold: options.predicateThreshold } : {})
      });
      biomeStageInputs = ["global_predicate_filter"];
    }
    leafIds.push(...biomeStageInputs);
  } else if (options.waterLevel !== undefined && (!options.nodes || !options.nodes.some((n) => n.kind === "waterExclude"))) {
    nodes.push({
      id: "water_exclude",
      kind: "waterExclude",
      waterLevel: options.waterLevel,
      ...(options.shoreMargin !== undefined ? { shoreMargin: options.shoreMargin } : {})
    });
  }

  const pathScatters = options.pathScatters ?? [];
  for (let i = 0; i < pathScatters.length; i++) {
    const ps = pathScatters[i]!;
    const id = ps.id?.trim() || `path_scatter_${i}`;
    const assetId = registerAssetInput(ps.asset, id, assetMap);
    nodes.push({
      id,
      kind: "pointScatterOnPath",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {}),
      points: ps.points,
      spacing: ps.spacing,
      assetId,
      ...(ps.biomeId !== undefined ? { biomeId: ps.biomeId } : {}),
      ...(ps.lateralOffset !== undefined ? { lateralOffset: ps.lateralOffset } : {}),
      ...(ps.side !== undefined ? { side: ps.side } : {}),
      ...(ps.jitter !== undefined ? { jitter: ps.jitter } : {}),
      ...(ps.scaleRange !== undefined ? { scaleRange: ps.scaleRange } : {}),
      ...(ps.alignToPath !== undefined ? { alignToPath: ps.alignToPath } : {}),
      ...(ps.samplesPerSegment !== undefined ? { samplesPerSegment: ps.samplesPerSegment } : {})
    });
    leafIds.push(id);
  }

  const fences = options.fences ?? [];
  for (let i = 0; i < fences.length; i++) {
    const f = fences[i]!;
    const id = f.id?.trim() || `fence_${i}`;
    const postAssetId = f.postAsset !== undefined ? registerAssetInput(f.postAsset, `${id}_post`, assetMap) : undefined;
    const railAssetId = f.railAsset !== undefined ? registerAssetInput(f.railAsset, `${id}_rail`, assetMap) : undefined;
    nodes.push({
      id,
      kind: "terrainFittedFence",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {}),
      points: f.points,
      postSpacing: f.postSpacing,
      ...(f.structureKind !== undefined ? { structureKind: f.structureKind } : {}),
      ...(f.postHeight !== undefined ? { postHeight: f.postHeight } : {}),
      ...(f.railCount !== undefined ? { railCount: f.railCount } : {}),
      ...(f.railHeights !== undefined ? { railHeights: f.railHeights } : {}),
      ...(f.railWidth !== undefined ? { railWidth: f.railWidth } : {}),
      ...(f.railThickness !== undefined ? { railThickness: f.railThickness } : {}),
      ...(f.lateralOffset !== undefined ? { lateralOffset: f.lateralOffset } : {}),
      ...(f.side !== undefined ? { side: f.side } : {}),
      ...(f.deckElevation !== undefined ? { deckElevation: f.deckElevation } : {}),
      ...(postAssetId !== undefined ? { postAssetId } : {}),
      ...(railAssetId !== undefined ? { railAssetId } : {}),
      ...(f.samplesPerSegment !== undefined ? { samplesPerSegment: f.samplesPerSegment } : {})
    });
    leafIds.push(id);
  }

  if (options.nodes && options.nodes.length > 0) {
    nodes.push(...options.nodes);
  } else if (leafIds.length > 0) {
    nodes.push({ id: "merge_chunks", kind: "mergeInstancedChunks", inputs: leafIds });
  }

  const defaultPredicate: PcgFieldNode | null =
    options.predicate ??
    (options.waterLevel !== undefined || roadIds.length > 0
      ? pcgField.and(
          ...(options.waterLevel !== undefined ? [pcgField.elevation(options.waterLevel + (options.shoreMargin ?? 0))] : []),
          ...(roadIds.length > 0 ? [pcgField.splineSdf(0)] : [])
        )
      : (options.biomes?.find((b) => b.predicate !== undefined)?.predicate ?? null));

  return { nodes, defaultPredicate };
}

/* -------------------------------------------------------------------------- */
/* Public Pure Builder (`world.pcg` / `worldPcg`)                             */
/* -------------------------------------------------------------------------- */

/**
 * Composable PCG Biome & Spline-Exclusion Graph builder (`world.pcg`).
 *
 * Constructs a deterministic hash-keyed `PcgBiomeGraph` DAG with road carving,
 * dual-owner exclusion masks, water/slope/moisture filtering, terrain-fitted
 * spline fences/lamps/bridges, incremental `partialCook(dirtyBounds)`, sparse
 * `placementEdits`, and an optional WebGPU WGSL `@compute` field shader.
 */
export function worldPcg(options: AuraPcgOptions): AuraPcgBuilder {
  if (!options || typeof options !== "object") {
    throw new RangeError("worldPcg: options object is required.");
  }

  const assetMap: Record<string, AuraAssetRef<"model">> = {};
  const { nodes, defaultPredicate } = lowerDeclarativeNodes(options, assetMap);
  const graph = new PcgBiomeGraph({
    seed: options.seed,
    bounds: options.bounds,
    chunkSize: options.chunkSize,
    heightAt: options.heightAt,
    moistureAt: options.moistureAt,
    nodes,
    placementEdits: options.placementEdits
  });

  if (options.blockers) {
    const mask = graph.getExclusionMask();
    for (const blk of options.blockers) {
      if (blk.shape.type === "box") {
        mask.registerBoxBlocker(blk.id, blk.kind, blk.shape.bounds, blk.shape.padding ?? 0);
      } else if (blk.shape.type === "circle") {
        mask.registerCircleBlocker(blk.id, blk.kind, blk.shape.x, blk.shape.z, blk.shape.radius);
      } else if (blk.shape.type === "spline") {
        mask.registerSplineBlocker(blk.id, blk.kind, blk.shape.points, blk.shape.halfWidth, blk.shape.padding ?? 0);
      } else {
        throw new RangeError(`worldPcg: unsupported blocker shape for "${blk.id}".`);
      }
    }
  }

  const shouldCompileWgsl = options.compileWgsl ?? defaultPredicate !== null;
  const wgsl =
    shouldCompileWgsl && defaultPredicate !== null
      ? compilePcgFieldToWgsl(defaultPredicate, {
          ...(options.predicateThreshold !== undefined ? { threshold: options.predicateThreshold } : {}),
          ...options.wgslOptions
        })
      : null;

  let currentCook: PcgCookResult | null = options.autoCook === false ? null : graph.cook();

  const runCook = (cookOpts?: PcgCookOptions): PcgCookResult => {
    currentCook = graph.cook(cookOpts);
    return currentCook;
  };
  const runPartialCook = (
    dirtyBounds?: PcgBounds2D | readonly PcgBounds2D[],
    cookOpts?: PcgCookOptions
  ): PcgCookResult => {
    currentCook = graph.partialCook(dirtyBounds, cookOpts);
    return currentCook;
  };
  const editPlacement = (edit: PcgPlacementEdit, recook = true): PcgCookResult | null => {
    graph.addPlacementEdit(edit);
    if (!recook) return currentCook;
    currentCook = graph.partialCook();
    return currentCook;
  };
  const toInstanceChunkSpecs = (): readonly AuraPcgInstancedLayerSpec[] => {
    const result = currentCook ?? runCook();
    return Object.values(result.merged.batches).map((batch) => ({
      assetId: batch.assetId,
      assetRef: assetMap[batch.assetId] ?? null,
      layout: "matrix48" as const,
      cellSize: graph.chunkSize,
      instanceCount: batch.instanceCount,
      matrices: batch.matrices,
      chunkKeys: batch.chunkKeys,
      aabb: batch.aabb
    }));
  };

  const id = options.id?.trim() || `pcg-${sanitizeId(options.name ?? "biome")}-${graph.seed >>> 0}`;
  const frozenAssets = Object.freeze({ ...assetMap });

  const handle: AuraPcgHandle = {
    id,
    seed: graph.seed,
    bounds: graph.bounds,
    chunkSize: graph.chunkSize,
    graph,
    exclusionMask: graph.getExclusionMask(),
    assetMap: frozenAssets,
    wgsl,
    get lastCook() {
      return currentCook;
    },
    cook: runCook,
    partialCook: runPartialCook,
    editPlacement,
    compileField: (ast, compileOpts) => graph.compileField(ast, compileOpts),
    toInstanceChunkSpecs
  };

  const node: AuraPcgNode = {
    kind: "pcg-biome-graph",
    id,
    name: options.name ?? id,
    options,
    ...(options.position ? { position: options.position } : {}),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  const builder = new AuraWorldNodeBuilder<AuraPcgNode>({ ...node }) as AuraPcgBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    graph: { value: graph, enumerable: true },
    cookResult: {
      get() {
        return currentCook;
      },
      enumerable: true
    },
    wgsl: { value: wgsl, enumerable: true },
    partialCook: { value: runPartialCook, enumerable: true },
    editPlacement: { value: editPlacement, enumerable: true }
  });
  return builder;
}
