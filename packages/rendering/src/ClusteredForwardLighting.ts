import { areaLightNeedsShapes, packedAreaLightFlags, packedAreaLightUp } from "./lighting/AreaLightShapes";
import { type CollectedLight } from "./LightCollector";
import { packedLightRightX, packedLocalShadowSlot, packedRectSampleBudget } from "./LightUniforms";
import { registerClusterBins } from "./webgpu/ClusterBins";
import { Sampler } from "./Sampler";
import { Texture } from "./Texture";
import { TextureBinding } from "./TextureBinding";

export const CLUSTER_TILE_SIZE = 64;
export const MAX_LIGHTS_PER_CLUSTER = 64;

export type ClusteredForwardFallbackPolicy = "none" | "projected-contribution" | "nearest-observer" | "input-order-no-observer";

export interface ClusteredLightingPolicy {
  readonly enabled?: boolean;
  readonly maxLights?: number;
  readonly maxLightsPerCluster?: number;
  readonly depthSlices?: number;
  readonly dynamic?: boolean;
  readonly fallback?: "forward" | "error";
}

export interface ClusteredForwardLightingOptions {
  readonly enabled?: boolean;
  readonly maxLights?: number;
  readonly maxLightsPerCluster?: number;
  readonly depthSlices?: number;
  readonly dynamic?: boolean;
  readonly fallback?: "forward" | "error";
  readonly scheduler?: DynamicLightScheduler;
  readonly maxTextureSize?: number;
  readonly zeroToOne?: boolean;
  /** Used for inverse-distance weighting when ranking projected contributions. */
  readonly observerPosition?: readonly [number, number, number];
  /**
   * Warning sink for the over-budget fallback. A custom sink is always called
   * when the fallback applies; the default `console.warn` is deduplicated per
   * grid configuration so per-frame clustered builds do not spam the console.
   */
  readonly onWarning?: (message: string) => void;
  /**
   * Optional renderer-owned pool for WebGPU frames so per-pass clustered light
   * textures update in-place via `Texture.update()` instead of allocating and
   * fence-retiring two `GPUTexture`s on every forward pass.
   */
  readonly pool?: ClusteredForwardTexturePool;
}

interface ClusteredForwardPoolSlot {
  inUse: boolean;
  lightTexture: Texture | null;
  indexTexture: Texture | null;
  lightBinding: TextureBinding | null;
  indexBinding: TextureBinding | null;
  readonly sampler: Sampler;
}

export class ClusteredForwardTexturePool {
  private readonly slots: ClusteredForwardPoolSlot[] = [];
  private disposed = false;

  acquire(
    lightHeight: number,
    lightPixels: Float32Array,
    clusterCount: number,
    indexPixels: Float32Array,
    snapshot = false
  ): { readonly lightData: TextureBinding; readonly lightIndices: TextureBinding; release(): void } {
    let slot = this.slots.find((candidate) => !candidate.inUse);
    if (!slot) {
      slot = {
        inUse: false,
        lightTexture: null,
        indexTexture: null,
        lightBinding: null,
        indexBinding: null,
        sampler: new Sampler({
          minFilter: "nearest",
          magFilter: "nearest",
          addressU: "clamp-to-edge",
          addressV: "clamp-to-edge"
        })
      };
      this.slots.push(slot);
    }
    slot.inUse = true;
    if (slot.lightTexture && !slot.lightTexture.disposed && slot.lightTexture.width === 6 && slot.lightTexture.height === lightHeight) {
      slot.lightTexture.update(snapshot ? lightPixels.slice() : lightPixels);
    } else {
      slot.lightTexture?.dispose();
      slot.lightTexture = new Texture({
        width: 6,
        height: lightHeight,
        format: "rgba32f",
        colorSpace: "linear",
        dynamic: true,
        label: "clustered-forward-light-data",
        data: lightPixels
      });
      slot.lightBinding = new TextureBinding({ name: "u_clusterLightData", texture: slot.lightTexture, sampler: slot.sampler, required: true });
    }
    if (slot.indexTexture && !slot.indexTexture.disposed && slot.indexTexture.width === MAX_LIGHTS_PER_CLUSTER && slot.indexTexture.height === clusterCount) {
      slot.indexTexture.update(snapshot ? indexPixels.slice() : indexPixels);
    } else {
      slot.indexTexture?.dispose();
      slot.indexTexture = new Texture({
        width: MAX_LIGHTS_PER_CLUSTER,
        height: clusterCount,
        format: "rgba32f",
        colorSpace: "linear",
        dynamic: true,
        label: "clustered-forward-light-indices",
        data: indexPixels
      });
      slot.indexBinding = new TextureBinding({ name: "u_clusterLightIndices", texture: slot.indexTexture, sampler: slot.sampler, required: true });
    }
    const targetSlot = slot;
    return {
      lightData: targetSlot.lightBinding!,
      lightIndices: targetSlot.indexBinding!,
      release: () => {
        targetSlot.inUse = false;
        if (this.disposed) {
          targetSlot.lightTexture?.dispose();
          targetSlot.indexTexture?.dispose();
          targetSlot.lightTexture = null;
          targetSlot.indexTexture = null;
          targetSlot.lightBinding = null;
          targetSlot.indexBinding = null;
        }
      }
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const slot of this.slots) {
      slot.inUse = false;
      slot.lightTexture?.dispose();
      slot.indexTexture?.dispose();
      slot.lightTexture = null;
      slot.indexTexture = null;
      slot.lightBinding = null;
      slot.indexBinding = null;
    }
    this.slots.length = 0;
  }
}

export interface ClusteredForwardLightingDiagnostics {
  readonly source: "createClusteredForwardLighting";
  readonly mode: "screen-tile-texture-grid";
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly clusterCount: number;
  readonly depthSlices?: number;
  readonly dirtyClusters?: number;
  readonly repackedLights?: number;
  readonly droppedPerCluster?: readonly number[];
  readonly selectedIds?: readonly (readonly string[])[];
  readonly binMilliseconds?: number;
  readonly packetMilliseconds?: number;
  /** CPU time spent submitting the WebGPU bin dispatch. Null until submitted. */
  readonly computeSubmitMilliseconds?: number | null;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly requestedLightCount: number;
  readonly indexedLightCount: number;
  readonly maxLightsPerCluster: number;
  readonly maxIndexedLightsInCluster: number;
  readonly totalLightReferences: number;
  readonly culledLightCount: number;
  readonly droppedLightCount: number;
  readonly overBudgetClusterCount: number;
  readonly maxRequestedLightsInCluster: number;
  readonly requestedPerCluster: readonly number[];
  readonly indexedPerCluster: readonly number[];
  readonly fallbackPolicy: ClusteredForwardFallbackPolicy;
  readonly warnings: readonly string[];
}

export interface ClusteredForwardLightingResources {
  readonly lightData: TextureBinding;
  readonly lightIndices: TextureBinding;
  readonly diagnostics: ClusteredForwardLightingDiagnostics;
  dispose(): void;
}

export function createClusteredForwardLighting(
  lights: readonly CollectedLight[],
  viewportWidth: number,
  viewportHeight: number,
  viewProjectionMatrix?: Float32Array | readonly number[],
  options: ClusteredForwardLightingOptions = {}
): ClusteredForwardLightingResources & {
  readonly diagnostics: Required<ClusteredForwardLightingDiagnostics>;
} {
  if (!Number.isInteger(viewportWidth) || viewportWidth <= 0 || !Number.isInteger(viewportHeight) || viewportHeight <= 0) {
    throw new RangeError("Clustered-forward viewport dimensions must be positive integers.");
  }
  if (viewProjectionMatrix && viewProjectionMatrix.length < 16) {
    throw new RangeError("Clustered-forward view-projection matrix must contain 16 values.");
  }
  const observerPosition = options.observerPosition;
  if (
    observerPosition !== undefined &&
    (observerPosition.length !== 3 || observerPosition.some((component) => !Number.isFinite(component)))
  ) {
    throw new RangeError("Clustered-forward observerPosition must be three finite numbers.");
  }
  const gridWidth = Math.max(1, Math.ceil(viewportWidth / CLUSTER_TILE_SIZE));
  const gridHeight = Math.max(1, Math.ceil(viewportHeight / CLUSTER_TILE_SIZE));
  const started = performance.now();
  const { depthSlices, budget } = clusterCapacity(lights.length, viewportWidth, viewportHeight, options, !!viewProjectionMatrix);
  const clusterCount = gridWidth * gridHeight * depthSlices;
  const state = (options.scheduler ?? new DynamicLightScheduler()).begin(gridWidth, gridHeight, depthSlices, lights.length, budget);
  const { lightPixels, indexPixels, clusterLists, dirty, scratch } = state;
  // Preserve the legacy tie policy only for homogeneous, unprojected packets.
  const first = lights[0];
  const projected = !!viewProjectionMatrix || options.maxLightsPerCluster !== undefined || !!options.scheduler
    || lights.some(light => light.photometricProfile || light.intensity !== first?.intensity ||
      light.color.some((component, i) => component !== first?.color[i]));
  let repackedLights = 0;
  let culled = 0;
  for (const [index, light] of lights.entries()) {
    const full = { minX: 0, maxX: gridWidth - 1, minY: 0, maxY: gridHeight - 1, minZ: 0, maxZ: depthSlices - 1 };
    const bounds = light.kind === "directional" || light.range <= 0 || !viewProjectionMatrix
      ? full : projectedLightTileBounds(light, viewProjectionMatrix, viewportWidth, viewportHeight, gridWidth, gridHeight, depthSlices, !!options.zeroToOne, full);
    if (!bounds) culled++;
    const area = bounds ? (bounds.maxX - bounds.minX + 1) * (bounds.maxY - bounds.minY + 1) : 0;
    const distance = observerPosition && light.kind !== "directional" ? distanceSquaredToObserver(light.position, observerPosition) : 0;
    // Measured candela replaces the scalar, including when authored intensity is zero.
    const profile = light.photometricProfile;
    const intensity = profile && light.photometricVisible
      ? profile.profile.candela.reduce((peak, value) => Math.max(peak, value), 0) * (profile.scale ?? 1) * (light.photometricDimmer ?? 1)
      : Math.max(0, light.intensity);
    const brightness = intensity * (0.2126 * light.color[0] + 0.7152 * light.color[1] + 0.0722 * light.color[2]);
    const score = projected ? brightness * area / (1 + distance) : -distance;
    const id = light.source.id;
    const old = state.bounds[index];
    const moved = old === undefined || !sameBounds(old, bounds);
    if (moved || score !== state.scores[index] || id !== state.ids[index]) {
      if (moved && old) visit(old, gridWidth, gridHeight, tile => {
        clusterLists[tile]!.delete(index);
        dirty.add(tile);
      });
      if (bounds) visit(bounds, gridWidth, gridHeight, tile => {
        clusterLists[tile]!.add(index);
        dirty.add(tile);
      });
      state.bounds[index] = bounds;
      state.scores[index] = score;
      state.ids[index] = id;
    }
    // One reusable row for numeric change detection, including in-place light edits.
    scratch.set(light.color, 0);
    scratch[3] = light.intensity;
    scratch.set(light.position, 4);
    scratch[7] = light.range;
    scratch.set(light.direction, 8);
    scratch[11] = lightKind(light.kind);
    scratch[12] = light.kind === "rect-area" ? light.width ?? 1 : light.spotAngle;
    scratch[13] = light.kind === "rect-area" ? light.height ?? 1 : light.penumbra;
    scratch[14] = light.kind === "rect-area" ? packedRectSampleBudget(light) : light.castsShadow ? 1 : 0;
    scratch[15] = light.layerMask;
    scratch[16] = packedLightRightX(light);
    scratch[17] = light.right?.[1] ?? 0;
    scratch[18] = light.right?.[2] ?? 0;
    scratch[19] = packedLocalShadowSlot(light);
    const up = light.up && areaLightNeedsShapes(light) ? packedAreaLightUp(light) : light.up;
    scratch[20] = up?.[0] ?? 0;
    scratch[21] = up?.[1] ?? 1;
    scratch[22] = up?.[2] ?? 0;
    // Same layout as LightUniforms: up.w carries the area-light shape and texture flags (lighting/AreaLightShapes.ts).
    scratch[23] = packedAreaLightFlags(light);
    const offset = index * 24;
    for (let component = 0; component < 24; component++) {
      if (scratch[component] === lightPixels[offset + component]) continue;
      lightPixels.set(scratch, offset);
      repackedLights++;
      break;
    }
  }
  const compare = (a: number, b: number) => state.scores[b]! - state.scores[a]!
    || (projected && state.ids[a] !== state.ids[b] ? (state.ids[a]! < state.ids[b]! ? -1 : 1) : a - b);
  const selectedIds: string[][] = [];
  const droppedPerCluster: number[] = [];
  const referencedLights = new Set<number>();
  let totalLightReferences = 0;
  let maxIndexedLightsInCluster = 0;
  let overBudgetClusterCount = 0;
  let maxRequestedLightsInCluster = 0;
  let fallbackPolicy: ClusteredForwardFallbackPolicy = "none";
  const requestedPerCluster: number[] = [];
  const indexedPerCluster: number[] = [];
  for (let cluster = 0; cluster < clusterCount; cluster += 1) {
    const candidates = clusterLists[cluster]!;
    requestedPerCluster.push(candidates.size);
    maxRequestedLightsInCluster = Math.max(maxRequestedLightsInCluster, candidates.size);
    if (candidates.size > budget) {
      overBudgetClusterCount++;
      fallbackPolicy = projected ? "projected-contribution" : observerPosition ? "nearest-observer" : "input-order-no-observer";
    }
    if (dirty.has(cluster)) {
      const selected = Array.from(candidates).sort(candidates.size > budget ? compare : (a,b) => a-b).slice(0, budget);
      state.selected[cluster] = selected;
      const start = cluster * MAX_LIGHTS_PER_CLUSTER * 4;
      indexPixels.fill(0, start, start + MAX_LIGHTS_PER_CLUSTER * 4);
      for (const [slot, index] of selected.entries()) {
        indexPixels[start + slot * 4] = index;
        indexPixels[start + slot * 4 + 1] = selected.length;
      }
    }
    const selected = state.selected[cluster]!;
    selectedIds.push(selected.map(index => state.ids[index]!));
    droppedPerCluster.push(candidates.size - selected.length);
    indexedPerCluster.push(selected.length);
    maxIndexedLightsInCluster = Math.max(maxIndexedLightsInCluster, selected.length);
    totalLightReferences += selected.length;
    for (const index of selected) referencedLights.add(index);
  }
  const binned = performance.now();
  const warnings: string[] = [];
  if (overBudgetClusterCount > 0) {
    const basis = projected ? `top ${budget} by projected contribution per over-budget cluster` : observerPosition
      ? `nearest ${MAX_LIGHTS_PER_CLUSTER} to the observer per over-budget cluster`
      : `first ${MAX_LIGHTS_PER_CLUSTER} in input order per over-budget cluster (no observerPosition supplied; pass the camera position for distance-ranked fallback)`;
    warnings.push(
      `Clustered-forward light budget exceeded: ${overBudgetClusterCount} of ${clusterCount} clusters ` +
      `requested more than ${budget} lights (peak ${maxRequestedLightsInCluster}); kept the ${basis}.`
    );
    if (options.fallback === "error") throw new RangeError(warnings[0]);
    emitClusteredForwardWarning(warnings[0]!, options.onWarning, gridWidth, gridHeight, maxRequestedLightsInCluster, fallbackPolicy);
  }
  const lightHeight = Math.max(1, lights.length);
  let packetMilliseconds = 0;
  let computeSubmitMilliseconds: number | null = null;
  const diagnostics: Required<ClusteredForwardLightingDiagnostics> = {
    source: "createClusteredForwardLighting",
    mode: "screen-tile-texture-grid",
    gridWidth,
    gridHeight,
    clusterCount,
    viewportWidth,
    viewportHeight,
    requestedLightCount: lights.length,
    indexedLightCount: referencedLights.size,
    maxLightsPerCluster: budget,
    depthSlices, dirtyClusters: dirty.size, repackedLights, droppedPerCluster, selectedIds,
    binMilliseconds: binned - started,
    get packetMilliseconds() { return packetMilliseconds; },
    get computeSubmitMilliseconds() { return computeSubmitMilliseconds; },
    maxIndexedLightsInCluster,
    totalLightReferences,
    culledLightCount: culled,
    droppedLightCount: lights.length - culled - referencedLights.size,
    overBudgetClusterCount,
    maxRequestedLightsInCluster,
    requestedPerCluster,
    indexedPerCluster,
    fallbackPolicy,
    warnings
  };
  function ready(texture: Texture): void {
    if (options.scheduler) {
      registerClusterBins(texture, state.bounds, gridWidth, gridHeight, budget, compare, elapsed => {
        computeSubmitMilliseconds = elapsed;
      });
    }
    packetMilliseconds = performance.now() - binned;
  }
  if (options.pool) {
    const lease = options.pool.acquire(lightHeight, lightPixels, clusterCount, indexPixels, !!options.scheduler);
    ready(lease.lightIndices.texture!);
    return {
      lightData: lease.lightData,
      lightIndices: lease.lightIndices,
      diagnostics,
      dispose() {
        lease.release();
      }
    };
  }
  const lightTexture = new Texture({
    width: 6,
    height: lightHeight,
    format: "rgba32f",
    colorSpace: "linear",
    label: "clustered-forward-light-data",
    mipLevels: [{ width: 6, height: lightHeight, data: lightPixels }]
  });
  const indexTexture = new Texture({
    width: MAX_LIGHTS_PER_CLUSTER,
    height: clusterCount,
    format: "rgba32f",
    colorSpace: "linear",
    label: "clustered-forward-light-indices",
    mipLevels: [{ width: MAX_LIGHTS_PER_CLUSTER, height: clusterCount, data: indexPixels }]
  });
  ready(indexTexture);
  const sampler = new Sampler({
    minFilter: "nearest",
    magFilter: "nearest",
    addressU: "clamp-to-edge",
    addressV: "clamp-to-edge"
  });
  return {
    lightData: new TextureBinding({ name: "u_clusterLightData", texture: lightTexture, sampler, required: true }),
    lightIndices: new TextureBinding({ name: "u_clusterLightIndices", texture: indexTexture, sampler, required: true }),
    diagnostics,
    dispose() {
      lightTexture.dispose();
      indexTexture.dispose();
    }
  };
}

export function clusterCapacity(count: number, width: number, height: number, options: ClusteredForwardLightingOptions, hasProjection: boolean) {
  const limit = options.maxTextureSize ?? 8192;
  const rows = Math.ceil(width / CLUSTER_TILE_SIZE) * Math.ceil(height / CLUSTER_TILE_SIZE);
  const budget = options.maxLightsPerCluster ?? MAX_LIGHTS_PER_CLUSTER;
  const slices = options.depthSlices ?? 1;
  const maxLights = options.maxLights ?? limit;
  if (![limit, budget, slices, maxLights].every(n => Number.isSafeInteger(n) && n > 0)
      || budget > MAX_LIGHTS_PER_CLUSTER || limit < MAX_LIGHTS_PER_CLUSTER || rows > limit || count > Math.min(limit, maxLights)) {
    throw new RangeError("Clustered-forward capacity exceeds device or configured limits");
  }
  const depthSlices = hasProjection ? Math.min(slices, Math.floor(limit / rows)) : 1;
  if (options.fallback === "error" && depthSlices < slices) throw new RangeError("Clustered-forward depth slices unavailable");
  return { budget, depthSlices };
}

interface Bounds { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
function sameBounds(a: Bounds | null, b: Bounds | null): boolean {
  return a === b || !!a && !!b && a.minX === b.minX && a.maxX === b.maxX && a.minY === b.minY
    && a.maxY === b.maxY && a.minZ === b.minZ && a.maxZ === b.maxZ;
}
function visit(bounds: Bounds, width: number, height: number, apply: (tile: number) => void): void {
  for (let z = bounds.minZ; z <= bounds.maxZ; z++)
    for (let y = bounds.minY; y <= bounds.maxY; y++)
      for (let x = bounds.minX; x <= bounds.maxX; x++) apply((z * height + y) * width + x);
}

function createGrid(key: string, rows: number, lights: number) {
  return {
    key, lightPixels: new Float32Array(Math.max(1, lights) * 24),
    indexPixels: new Float32Array(MAX_LIGHTS_PER_CLUSTER * rows * 4),
    clusterLists: Array.from({ length: rows }, () => new Set<number>()),
    selected: Array.from({ length: rows }, () => [] as number[]),
    bounds: new Array<Bounds | null>(lights), ids: new Array<string>(lights),
    scores: new Float64Array(lights), scratch: new Float32Array(24), dirty: new Set<number>()
  };
}

/** One scheduler per view. Changing grid shape or occurrence count discards obsolete rows. */
export class DynamicLightScheduler {
  private grid?: ReturnType<typeof createGrid>;
  begin(width: number, height: number, slices: number, lights: number, budget: number) {
    const key = [width, height, slices, lights, budget].join("/");
    if (this.grid?.key !== key) this.grid = createGrid(key, width * height * slices, lights);
    this.grid.dirty.clear();
    return this.grid;
  }
}

function projectedLightTileBounds(
  light: CollectedLight, matrix: Float32Array | readonly number[], viewportWidth: number, viewportHeight: number,
  gridWidth: number, gridHeight: number, depthSlices: number, zeroToOne: boolean, full: Bounds
): Bounds | null {
  // Extrema of a perspective-divided box occur at vertices unless it crosses the eye plane.
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let behind = 0;
  for (let i = 0; i < 8; i++) {
    const x = light.position[0] + (i & 1 ? light.range : -light.range);
    const y = light.position[1] + (i & 2 ? light.range : -light.range);
    const z = light.position[2] + (i & 4 ? light.range : -light.range);
    const w = matrix[3]! * x + matrix[7]! * y + matrix[11]! * z + matrix[15]!;
    if (w <= 0) { behind++; continue; }
    const sx = ((matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!) / w * 0.5 + 0.5) * viewportWidth;
    const sy = ((matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!) / w * 0.5 + 0.5) * viewportHeight;
    const ndc = (matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!) / w;
    const sz = zeroToOne ? ndc : ndc * 0.5 + 0.5;
    minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
    minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
    minZ = Math.min(minZ, sz); maxZ = Math.max(maxZ, sz);
  }
  if (behind) return behind === 8 ? null : full;
  if (maxX < 0 || minX >= viewportWidth || maxY < 0 || minY >= viewportHeight || (depthSlices > 1 && (maxZ < 0 || minZ > 1))) return null;
  return {
    minX: clampTile(Math.floor(minX / CLUSTER_TILE_SIZE), gridWidth),
    maxX: clampTile(Math.floor(maxX / CLUSTER_TILE_SIZE), gridWidth),
    minY: clampTile(Math.floor(minY / CLUSTER_TILE_SIZE), gridHeight),
    maxY: clampTile(Math.floor(maxY / CLUSTER_TILE_SIZE), gridHeight),
    // Slices are exponential in view depth (see `clusterDepthSlice01`), the same mapping every clustered
    // shader applies to its fragment depth. The small margin keeps boundary fragments conservative.
    minZ: clampTile(Math.floor((clusterDepthSlice01(minZ) - 1e-4) * depthSlices), depthSlices),
    maxZ: clampTile(Math.floor((clusterDepthSlice01(maxZ) + 1e-4) * depthSlices), depthSlices)
  };
}

/**
 * Froxel depth coordinate in [0, 1] for a window-space depth `z` (0 near, 1 far). For a perspective
 * projection `1 - z` is close to `near / viewDepth`, so `-log2(1 - z) / 16` places slice boundaries at
 * exponentially growing view depths: with 8 slices each slice spans two doublings of distance from the
 * near plane (0.1 m near plane: 0.1, 0.4, 1.6, 6.4, 25.6, 102 m, ...). The constant 16 covers a
 * 65536 : 1 depth ratio. Uniform slicing of `z` itself put everything beyond about 1 m into the last
 * slice, so depth slices culled nothing. Every clustered GLSL and WGSL light loop uses this expression:
 * `clamp(-log2(max(1.0 - z, 1.52587890625e-5)) * 0.0625, 0.0, 1.0)`.
 */
export function clusterDepthSlice01(z: number): number {
  const v = -Math.log2(Math.max(1 - z, 1.52587890625e-5)) * 0.0625;
  return Math.min(1, Math.max(0, v));
}

function clampTile(value: number, size: number): number {
  return Math.max(0, Math.min(size - 1, value));
}

function lightKind(kind: CollectedLight["kind"]): number {
  return kind === "directional" ? 0 : kind === "point" ? 1 : kind === "spot" ? 2 : 3;
}

function distanceSquaredToObserver(
  position: readonly [number, number, number],
  observerPosition: readonly [number, number, number]
): number {
  const dx = position[0] - observerPosition[0];
  const dy = position[1] - observerPosition[1];
  const dz = position[2] - observerPosition[2];
  const squared = dx * dx + dy * dy + dz * dz;
  return Number.isFinite(squared) ? squared : Number.POSITIVE_INFINITY;
}

const warnedClusterConfigurations = new Set<string>();

/** Clears the once-per-configuration warning memory (tests + device reset). */
export function resetClusteredForwardLightingWarnings(): void {
  warnedClusterConfigurations.clear();
}

function emitClusteredForwardWarning(
  message: string,
  onWarning: ((message: string) => void) | undefined,
  gridWidth: number,
  gridHeight: number,
  maxRequestedLightsInCluster: number,
  fallbackPolicy: ClusteredForwardFallbackPolicy
): void {
  if (onWarning) {
    onWarning(message);
    return;
  }
  const signature = `${gridWidth}x${gridHeight}|peak${maxRequestedLightsInCluster}|${fallbackPolicy}`;
  if (warnedClusterConfigurations.has(signature)) return;
  warnedClusterConfigurations.add(signature);
  if (typeof console !== "undefined" && typeof console.warn === "function") console.warn(message);
}
