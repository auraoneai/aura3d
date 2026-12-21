/** pcg-biome-graph handler and its `pcg` alias. */
import { Geometry, InstancedPBRMaterial, type RenderItem, type RenderMaterial } from "@aura3d/rendering";
import { PcgBiomeGraph, type PcgBounds2D, type PcgNodeDefinition, type PcgScatteredPoint } from "@aura3d/rendering/world";
import { type NodeHandler } from "../../../contracts/compiler.js";
import { type AuraRuntimeNodeHandle } from "../../nodes/types.js";
import { type AuraPcgNode, type AuraPcgOptions } from "../../world/pcgWorld.js";
import { drawStateOf } from "../../sceneMath.js";
import { V64_OWNER } from "./core.js";
import { createBiomeTreeGeometry, createBoulderGeometry, createShrubClusterGeometry, createUnitPostGeometry } from "./geometry.js";
import { type Rgb3, clamp01, isVisible, mulberry32, nodeLabel, resolveNodeWorldMatrix, writeRowMajor3x4AsColMajor4x4 } from "./shared.js";

/* -------------------------------------------------------------------------- */
/* 11. pcg-biome-graph & pcg alias (`world.pcg`)                              */
/* -------------------------------------------------------------------------- */

export type PcgArchetype = "boulder" | "shrub" | "tree" | "post" | "rail";

export interface PcgArchetypeBatch {
  readonly archetype: PcgArchetype;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
}

export interface PcgRecord {
  readonly batches: readonly PcgArchetypeBatch[];
  dispose(): void;
}

export const pcgRecords = new WeakMap<object, PcgRecord>();

export function classifyPcgArchetype(point: PcgScatteredPoint): PcgArchetype {
  if (point.kind === "rail" || point.kind === "deck") return "rail";
  if (point.kind === "post") return "post";
  const key = `${point.assetId} ${point.biomeId}`.toLowerCase();
  if (/rock|boulder|stone|cliff|pebble|cairn|mineral/.test(key)) return "boulder";
  if (/bush|shrub|fern|grass|meadow|flower|moss|herb|heather/.test(key)) return "shrub";
  if (/fence|post|lamp|pole|pillar|pier|beam|rail/.test(key)) return "post";
  return "tree";
}

export function pcgAssetId(input: unknown, fallback: string): string {
  if (typeof input === "string" && input.trim().length > 0) return input.trim();
  if (input && typeof input === "object" && typeof (input as { id?: unknown }).id === "string") {
    const id = (input as { id: string }).id.trim();
    if (id.length > 0) return id;
  }
  return fallback;
}

export function buildPcgGraphNodes(options: Partial<AuraPcgOptions>): readonly PcgNodeDefinition[] {
  const nodes: PcgNodeDefinition[] = [];
  const roadIds: string[] = [];
  const leafIds: string[] = [];

  const roads = options.roads ?? [];
  for (let i = 0; i < roads.length; i += 1) {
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

  const hasBiomes = (options.biomes?.length ?? 0) > 0;
  if (hasBiomes || roadIds.length > 0) {
    nodes.push({
      id: "heightfield",
      kind: "heightfieldSample",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {})
    });
  }

  if (hasBiomes) {
    const bands = options.biomes!.map((b) => ({
      id: b.id,
      ...(b.elevation ? { minElevation: b.elevation[0], maxElevation: b.elevation[1] } : {}),
      ...(b.slopeDeg ? { minSlopeDeg: b.slopeDeg[0], maxSlopeDeg: b.slopeDeg[1] } : {}),
      ...(b.moisture ? { minMoisture: b.moisture[0], maxMoisture: b.moisture[1] } : {}),
      ...(b.priority !== undefined ? { priority: b.priority } : {}),
      ...(b.exclusionRadius !== undefined ? { exclusionRadius: b.exclusionRadius } : {})
    }));
    nodes.push({ id: "biome_bands", kind: "biomeBands", inputs: ["heightfield"], bands });

    const scatterIds: string[] = [];
    for (let i = 0; i < options.biomes!.length; i += 1) {
      const b = options.biomes![i]!;
      const scatterId = `scatter_${i}`;
      nodes.push({
        id: scatterId,
        kind: "poissonScatter",
        inputs: ["biome_bands"],
        assetId: pcgAssetId(b.asset, b.id),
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
        const filterId = `filter_${i}`;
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

    let stageInputs = scatterIds;
    if (options.waterLevel !== undefined) {
      nodes.push({
        id: "water_exclude",
        kind: "waterExclude",
        inputs: stageInputs,
        waterLevel: options.waterLevel,
        ...(options.shoreMargin !== undefined ? { shoreMargin: options.shoreMargin } : {})
      });
      stageInputs = ["water_exclude"];
    }
    if (options.predicate) {
      nodes.push({
        id: "global_predicate",
        kind: "slopeMoistureFilter",
        inputs: stageInputs,
        predicate: options.predicate,
        ...(options.predicateThreshold !== undefined ? { threshold: options.predicateThreshold } : {})
      });
      stageInputs = ["global_predicate"];
    }
    leafIds.push(...stageInputs);
  }

  for (let i = 0; i < (options.pathScatters?.length ?? 0); i += 1) {
    const ps = options.pathScatters![i]!;
    const id = ps.id?.trim() || `path_scatter_${i}`;
    nodes.push({
      id,
      kind: "pointScatterOnPath",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {}),
      points: ps.points,
      spacing: ps.spacing,
      assetId: pcgAssetId(ps.asset, id),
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

  for (let i = 0; i < (options.fences?.length ?? 0); i += 1) {
    const f = options.fences![i]!;
    const id = f.id?.trim() || `fence_${i}`;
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
      ...(f.postAsset !== undefined ? { postAssetId: pcgAssetId(f.postAsset, `${id}_post`) } : {}),
      ...(f.railAsset !== undefined ? { railAssetId: pcgAssetId(f.railAsset, `${id}_rail`) } : {}),
      ...(f.samplesPerSegment !== undefined ? { samplesPerSegment: f.samplesPerSegment } : {})
    });
    leafIds.push(id);
  }

  if (options.nodes && options.nodes.length > 0) {
    nodes.push(...options.nodes);
  } else if (leafIds.length > 0) {
    nodes.push({ id: "merge_chunks", kind: "mergeInstancedChunks", inputs: leafIds });
  } else {
    // Minimal `world.pcg({ bounds })` fallback: deterministic multi-prop biome scatter.
    nodes.push(
      { id: "default_boulders", kind: "poissonScatter", assetId: "boulder", biomeId: "rock", minDistance: 5.5, density: 0.04, scaleRange: [0.65, 1.35], seedOffset: 1 },
      { id: "default_shrubs", kind: "poissonScatter", assetId: "shrub", biomeId: "understory", minDistance: 4.0, density: 0.06, scaleRange: [0.7, 1.3], seedOffset: 2 },
      { id: "default_trees", kind: "poissonScatter", assetId: "pine_tree", biomeId: "forest", minDistance: 7.0, density: 0.03, scaleRange: [0.85, 1.35], seedOffset: 3 },
      { id: "merge_chunks", kind: "mergeInstancedChunks", inputs: ["default_boulders", "default_shrubs", "default_trees"] }
    );
  }

  return nodes;
}

export function geometryForPcgArchetype(archetype: PcgArchetype): Geometry {
  switch (archetype) {
    case "boulder":
      return createBoulderGeometry();
    case "shrub":
      return createShrubClusterGeometry();
    case "post":
      return createUnitPostGeometry(0.16, 1.45, 0.16, false);
    case "rail":
      return createUnitPostGeometry(1, 1, 1, true);
    case "tree":
    default:
      return createBiomeTreeGeometry();
  }
}

export function paletteForPcgArchetype(archetype: PcgArchetype): readonly Rgb3[] {
  switch (archetype) {
    case "boulder":
      return [[0.42, 0.43, 0.41], [0.36, 0.39, 0.34], [0.48, 0.46, 0.43]];
    case "shrub":
      return [[0.22, 0.46, 0.16], [0.28, 0.52, 0.18], [0.18, 0.38, 0.14]];
    case "post":
    case "rail":
      return [[0.44, 0.30, 0.18], [0.38, 0.26, 0.16], [0.50, 0.35, 0.21]];
    case "tree":
    default:
      return [[0.14, 0.36, 0.15], [0.18, 0.42, 0.16], [0.22, 0.38, 0.13]];
  }
}

export function compilePcgNode(rawNode: { readonly kind: string }, out: { feature(f: `world.${string}`): void }): void {
  const node = rawNode as unknown as AuraPcgNode & { readonly options?: Partial<AuraPcgOptions> };
  const opts = node.options ?? {};
  const bounds: PcgBounds2D = opts.bounds ?? { minX: -24, minZ: -24, maxX: 24, maxZ: 24 };
  const nodes = buildPcgGraphNodes(opts);

  const graph = new PcgBiomeGraph({
    seed: opts.seed,
    bounds,
    chunkSize: opts.chunkSize,
    heightAt: opts.heightAt,
    moistureAt: opts.moistureAt,
    nodes,
    placementEdits: opts.placementEdits
  });

  if (opts.blockers) {
    const mask = graph.getExclusionMask();
    for (const blk of opts.blockers) {
      if (blk.shape.type === "box") {
        mask.registerBoxBlocker(blk.id, blk.kind, blk.shape.bounds, blk.shape.padding ?? 0);
      } else if (blk.shape.type === "circle") {
        mask.registerCircleBlocker(blk.id, blk.kind, blk.shape.x, blk.shape.z, blk.shape.radius);
      } else if (blk.shape.type === "spline") {
        mask.registerSplineBlocker(blk.id, blk.kind, blk.shape.points, blk.shape.halfWidth, blk.shape.padding ?? 0);
      }
    }
  }

  const cooked = graph.cook();
  const grouped = new Map<PcgArchetype, PcgScatteredPoint[]>();
  const MAX_TOTAL_INSTANCES = 512;
  let total = 0;

  for (const chunk of cooked.chunks.values()) {
    for (const pt of chunk.points) {
      if (total >= MAX_TOTAL_INSTANCES) break;
      const arch = classifyPcgArchetype(pt);
      let bucket = grouped.get(arch);
      if (!bucket) {
        bucket = [];
        grouped.set(arch, bucket);
      }
      if (bucket.length < 256) {
        bucket.push(pt);
        total += 1;
      }
    }
    if (total >= MAX_TOTAL_INSTANCES) break;
  }

  const baseLabel = nodeLabel(node);
  const batches: PcgArchetypeBatch[] = [];
  const rng = mulberry32((graph.seed >>> 0) ^ 0x50434731);

  for (const [archetype, points] of grouped) {
    if (points.length === 0) continue;
    const geometry = geometryForPcgArchetype(archetype);
    const material = new InstancedPBRMaterial({
      name: `${baseLabel}.${archetype}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.03,
      roughness: archetype === "boulder" ? 0.88 : 0.76
    });
    const instanceTransforms = new Float32Array(points.length * 16);
    const instanceColors = new Float32Array(points.length * 4);
    const palette = paletteForPcgArchetype(archetype);

    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      writeRowMajor3x4AsColMajor4x4(instanceTransforms, i * 16, pt.matrix, 0, 1);
      const col = palette[i % palette.length]!;
      const tint = 0.86 + rng() * 0.26;
      const c = i * 4;
      instanceColors[c] = clamp01(col[0] * tint);
      instanceColors[c + 1] = clamp01(col[1] * tint);
      instanceColors[c + 2] = clamp01(col[2] * tint);
      instanceColors[c + 3] = 1;
    }

    batches.push({
      archetype,
      geometry,
      material,
      instanceTransforms,
      instanceColors,
      label: `${baseLabel}.${archetype}`
    });
  }

  const record: PcgRecord = {
    batches,
    dispose() {
      for (const b of batches) {
        b.geometry.dispose();
        b.material.dispose();
      }
    }
  };
  pcgRecords.set(rawNode, record);
  out.feature("world.pcg");
}

export function updatePcgNode(
  rawNode: { readonly kind: string },
  handle: AuraRuntimeNodeHandle | undefined,
  out: { addItems(items: readonly RenderItem[]): void }
): void {
  const record = pcgRecords.get(rawNode);
  if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle) || record.batches.length === 0) return;
  const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
  const draw = drawStateOf(rawNode as never);
  const items: RenderItem[] = record.batches.map((b) => ({
    geometry: b.geometry,
    material: b.material as RenderMaterial,
    ...draw,
    modelMatrix,
    instanceTransforms: b.instanceTransforms,
    instanceColors: b.instanceColors,
    castShadow: true,
    receiveShadow: true,
    frustumCulled: false,
    label: b.label
  }));
  out.addItems(items);
}

export function disposePcgNode(rawNode: object): void {
  const record = pcgRecords.get(rawNode);
  if (record) {
    record.dispose();
    pcgRecords.delete(rawNode);
  }
}

export const pcgBiomeGraphHandler: NodeHandler<{ readonly kind: "pcg-biome-graph" }> = {
  kind: "pcg-biome-graph",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    compilePcgNode(rawNode, out);
  },
  update(rawNode, handle, _ctx, out) {
    updatePcgNode(rawNode, handle, out);
  },
  dispose(rawNode) {
    disposePcgNode(rawNode);
  }
};

export const pcgAliasHandler: NodeHandler<{ readonly kind: "pcg" }> = {
  kind: "pcg",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    compilePcgNode(rawNode, out);
  },
  update(rawNode, handle, _ctx, out) {
    updatePcgNode(rawNode, handle, out);
  },
  dispose(rawNode) {
    disposePcgNode(rawNode);
  }
};
