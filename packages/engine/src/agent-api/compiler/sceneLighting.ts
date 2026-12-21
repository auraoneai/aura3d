/**
 * Scene-lighting systems authored as scene nodes and consumed by the production renderer's forward
 * lighting: `lighting.clustered` (froxel light-culling options read at mount). The ray-traced systems
 * (`effects.globalIllumination` DDGI, `lighting.radianceCache`, `lighting.bakeLightMap`,
 * `effects.voxelReflections`) are driven per frame by `sceneLightingDriver.ts`, which is loaded lazily.
 */
import type { AuraClusteredLightingOptions } from "../../contracts/lighting.js";
import type { AuraSceneNode } from "../nodes/types.js";

/** The renderer's froxel tile is fixed: every clustered GLSL/WGSL light loop divides by 64 px. */
export const SCENE_CLUSTER_TILE_SIZE = 64;
/** Index rows hold at most 64 light references (`MAX_LIGHTS_PER_CLUSTER`). */
const SCENE_CLUSTER_MAX_PER_CLUSTER = 64;

interface ClusteredNodeConfig {
  readonly maxLights?: number;
  readonly tileSize?: number;
  readonly depthSlices?: number;
  readonly maxLightsPerCluster?: number;
  readonly shadows?: string;
  readonly backend?: string;
}

/** Effect nodes of the scene-lighting kinds, in scene order. */
export function sceneLightingNodes(nodes: readonly AuraSceneNode[], effect: string): readonly AuraSceneNode[] {
  return nodes.filter((node) => node.kind === "effect" && (node as { readonly effect?: string }).effect === effect
    && (node as { readonly visible?: boolean }).visible !== false);
}

/**
 * Resolve the renderer's clustered-lighting policy from `lighting.clustered(...)` nodes merged over the
 * app's `lighting.clustered` option (the app option wins field by field). A clustered node always
 * enables clustering, also for 16 or fewer lights, with the dynamic per-cluster scheduler.
 * Options the renderer serves differently are reported in `warnings`, never dropped silently.
 */
export function resolveSceneClusteredLighting(
  nodes: readonly AuraSceneNode[],
  appOption: AuraClusteredLightingOptions | undefined
): { readonly options: AuraClusteredLightingOptions | undefined; readonly warnings: readonly string[] } {
  const clusteredNodes = sceneLightingNodes(nodes, "clustered-lighting");
  if (clusteredNodes.length === 0) return { options: appOption, warnings: [] };
  const warnings: string[] = [];
  if (clusteredNodes.length > 1) {
    warnings.push(`CLUSTERED_LIGHTING_DUPLICATE: ${clusteredNodes.length} lighting.clustered nodes; the first one configures the renderer.`);
  }
  const config = ((clusteredNodes[0] as { readonly userData?: { readonly auraClusteredLighting?: ClusteredNodeConfig } }).userData
    ?.auraClusteredLighting ?? {}) as ClusteredNodeConfig;
  if (config.tileSize !== undefined && config.tileSize !== SCENE_CLUSTER_TILE_SIZE) {
    warnings.push(`CLUSTERED_LIGHTING_TILE_SIZE: lighting.clustered tileSize ${config.tileSize} is served with the renderer's fixed ${SCENE_CLUSTER_TILE_SIZE} px froxel tiles.`);
  }
  if (config.maxLightsPerCluster !== undefined && config.maxLightsPerCluster > SCENE_CLUSTER_MAX_PER_CLUSTER) {
    warnings.push(`CLUSTERED_LIGHTING_PER_CLUSTER_CAP: lighting.clustered maxLightsPerCluster ${config.maxLightsPerCluster} is capped at ${SCENE_CLUSTER_MAX_PER_CLUSTER}; over-budget froxels keep their strongest lights.`);
  }
  const fromNode: AuraClusteredLightingOptions = {
    enabled: true,
    dynamic: true,
    ...(config.maxLights !== undefined ? { maxLights: config.maxLights } : {}),
    ...(config.depthSlices !== undefined ? { depthSlices: config.depthSlices } : {}),
    ...(config.maxLightsPerCluster !== undefined ? { maxLightsPerCluster: Math.min(SCENE_CLUSTER_MAX_PER_CLUSTER, config.maxLightsPerCluster) } : {})
  };
  return { options: { ...fromNode, ...appOption }, warnings };
}

const ssgiFallbackTargets = new WeakSet<object>();

/**
 * Mark a mount whose renderer cannot sample ray-traced probes (no generated forward program): its
 * `effects.globalIllumination({ model: "auto" | "ddgi" })` node is then served by the screen-space GI pass.
 */
export function setGlobalIlluminationSsgiFallback(target: object, on: boolean): void {
  if (on) ssgiFallbackTargets.add(target); else ssgiFallbackTargets.delete(target);
}

export function globalIlluminationSsgiFallback(target: object | undefined): boolean {
  return target !== undefined && ssgiFallbackTargets.has(target);
}

/** True when the scene authors a node the per-frame scene-lighting driver serves. */
export function sceneLightingDriverNeeded(nodes: readonly AuraSceneNode[]): boolean {
  return sceneLightingNodes(nodes, "global-illumination").length > 0 || sceneLightingNodes(nodes, "lightmap-bake").length > 0
    || sceneLightingNodes(nodes, "radiance-cache").length > 0
    || voxelReflectionNodes(nodes).length > 0;
}

/** `effects.voxelReflections` nodes: SSR nodes carrying voxel config, or standalone `voxel-reflections` nodes. */
export function voxelReflectionNodes(nodes: readonly AuraSceneNode[]): readonly AuraSceneNode[] {
  return nodes.filter((node) => node.kind === "effect" && (node as { readonly visible?: boolean }).visible !== false
    && (node as { readonly userData?: { readonly auraVoxelReflections?: unknown } }).userData?.auraVoxelReflections !== undefined);
}
