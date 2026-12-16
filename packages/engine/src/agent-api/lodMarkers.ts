// threejs-parity L7/SG-11: mixed-child LOD (three's `THREE.LOD` where every
// level is an arbitrary object). `groups.lod` tags each level's subtree with
// an `AuraLodMarker`; the production render input consults `lodLevelVisible`
// once per flattened node per frame and skips deselected subtrees. Selection
// state lives in a WeakMap keyed by the shared root spec object, so it is
// per-authored-LOD (stable across frames and across mounts).

import type { AuraSceneNode, AuraVec3 } from "./nodes/types.js";

export interface AuraRootLodThreshold {
  readonly maxDistance?: number;
}

export interface AuraRootLodSelection {
  readonly levelIndex: number;
  readonly reason: "initial-distance" | "farther-threshold" | "nearer-threshold" | "hysteresis-hold";
}

function firstLevelForDistance(distance: number, levels: readonly AuraRootLodThreshold[]): number {
  const found = levels.findIndex((level) => level.maxDistance === undefined || distance <= level.maxDistance);
  return found === -1 ? levels.length - 1 : found;
}

function validateLodLevels(levels: readonly AuraRootLodThreshold[]): void {
  let previous = -Infinity;
  levels.forEach((level, index) => {
    if (level.maxDistance === undefined) {
      if (index !== levels.length - 1) throw new Error("Only the final Aura3D LOD level may omit maxDistance.");
      return;
    }
    if (!Number.isFinite(level.maxDistance) || level.maxDistance < 0 || level.maxDistance <= previous) throw new Error("Aura3D LOD maxDistance values must be finite, non-negative, and strictly increasing.");
    previous = level.maxDistance;
  });
}

/** Select a distance LOD while preserving the previous level inside a symmetric hysteresis band. */
export function selectAuraRootLodLevel(
  distance: number,
  levels: readonly AuraRootLodThreshold[],
  previousLevelIndex?: number,
  hysteresis = 0
): AuraRootLodSelection {
  if (!Number.isFinite(distance) || distance < 0) throw new Error("Aura3D LOD distance must be finite and non-negative.");
  if (levels.length === 0) throw new Error("Aura3D LOD requires at least one level.");
  if (!Number.isFinite(hysteresis) || hysteresis < 0) throw new Error("Aura3D LOD hysteresis must be finite and non-negative.");
  validateLodLevels(levels);
  const initial = firstLevelForDistance(distance, levels);
  if (previousLevelIndex === undefined || !Number.isInteger(previousLevelIndex) || previousLevelIndex < 0 || previousLevelIndex >= levels.length) {
    return { levelIndex: initial, reason: "initial-distance" };
  }
  let selected = previousLevelIndex;
  while (selected < levels.length - 1) {
    const boundary = levels[selected]!.maxDistance;
    if (boundary === undefined || distance <= boundary + hysteresis) break;
    selected += 1;
  }
  if (selected > previousLevelIndex) return { levelIndex: selected, reason: "farther-threshold" };
  while (selected > 0) {
    const nearerBoundary = levels[selected - 1]!.maxDistance;
    if (nearerBoundary === undefined || distance >= Math.max(0, nearerBoundary - hysteresis)) break;
    selected -= 1;
  }
  if (selected < previousLevelIndex) return { levelIndex: selected, reason: "nearer-threshold" };
  return { levelIndex: selected, reason: "hysteresis-hold" };
}

export interface AuraLodRootSpec {
  readonly thresholds: readonly { readonly maxDistance?: number }[];
  readonly hysteresis: number;
  readonly position: AuraVec3;
  readonly name?: string;
}

export interface AuraLodMarker {
  readonly root: AuraLodRootSpec;
  readonly levelIndex: number;
}

type LodTagged = { readonly __lod?: AuraLodMarker };

export const lodMarkerOf = (node: unknown): AuraLodMarker | undefined =>
  (node as LodTagged).__lod;

/** Tag `node` (and its group descendants) with `marker`; an existing inner marker wins (nested LOD). */
export function tagLodLevel(node: AuraSceneNode, marker: AuraLodMarker): AuraSceneNode {
  const tagged = Object.assign({}, node, { __lod: lodMarkerOf(node) ?? marker }) as unknown as AuraSceneNode;
  if (node.kind === "group") {
    return Object.assign({}, tagged, { children: node.children.map((child) => tagLodLevel(child, marker)) }) as unknown as AuraSceneNode;
  }
  return tagged;
}

/** Optional live placement and hysteresis identity supplied by the renderer. */
export interface AuraLodVisibilityOptions {
  /** World-space origin of the LOD group, not of an individual level child. */
  readonly worldPosition?: AuraVec3;
  /** Identity of this particular mounted LOD group. */
  readonly owner?: object;
  /** Identity of the mounted scene or renderer using this selection. */
  readonly scope?: object;
}

// The same authored root can occur in multiple mounts or multiple group
// instances. Keep hysteresis private to the actual mount, authored LOD and
// group instance. Weak keys keep disposed mounts and group handles collectible.
const defaultScope = {};
const levelIndicesByScope = new WeakMap<object, WeakMap<AuraLodRootSpec, WeakMap<object, number>>>();

function indicesFor(root: AuraLodRootSpec, scope: object): WeakMap<object, number> {
  let roots = levelIndicesByScope.get(scope);
  if (!roots) {
    roots = new WeakMap();
    levelIndicesByScope.set(scope, roots);
  }
  let indices = roots.get(root);
  if (!indices) {
    indices = new WeakMap();
    roots.set(root, indices);
  }
  return indices;
}

/**
 * True when `node` is outside any LOD tag or its level is selected at the
 * current camera distance. Recomputing per node is idempotent within a frame
 * (hysteresis keeps the previous index until a threshold is crossed).
 */
export function lodLevelVisible(node: unknown, cameraPosition: AuraVec3, options?: AuraLodVisibilityOptions): boolean {
  const marker = lodMarkerOf(node);
  if (!marker) return true;
  const [x, y, z] = options?.worldPosition ?? marker.root.position;
  const distance = Math.hypot(cameraPosition[0] - x, cameraPosition[1] - y, cameraPosition[2] - z);
  const indices = indicesFor(marker.root, options?.scope ?? defaultScope);
  const owner = options?.owner ?? marker.root;
  const selection = selectAuraRootLodLevel(distance, marker.root.thresholds, indices.get(owner), marker.root.hysteresis);
  indices.set(owner, selection.levelIndex);
  return selection.levelIndex === marker.levelIndex;
}
