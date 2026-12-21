/**
 * Aura3D 6.4.2 (WP-20) — Persistent World Directing, Snapshots, Multi-System
 * Deformation Reset, Toggleable Scene Layers, Declarative `camera.takes(...)` Registry,
 * Bullet-Time Integration, and Post-Upload Static GPU Buffer Residency Release.
 *
 * Zero top-level side effects, zero Three.js.
 */

import {
  BulletTimeController,
  type AuraBulletTimeOptions,
  type BulletTimeStepResult
} from "@aura3d/rendering";
import type { AuraVec3 } from "../nodes/types.js";

export interface AuraWorldLayerSpec {
  readonly enable?: readonly string[];
  readonly disable?: readonly string[];
  readonly toggle?: string;
}

export interface AuraVirtualCameraShotSpec {
  readonly name?: string;
  readonly position?: AuraVec3;
  readonly target?: AuraVec3;
  readonly fov?: number;
  readonly damping?: number;
  readonly dollyProgress?: number;
  readonly priority?: number;
}

export interface AuraCameraTakeSpec {
  readonly name: string;
  readonly durationSeconds: number;
  readonly shot: string | AuraVirtualCameraShotSpec;
  readonly lightingOverride?: string;
  readonly weatherOverride?: "clear" | "rain" | "snow" | "fog";
  readonly windOverride?: number;
  readonly layers?: readonly string[];
}

export type DeformationResetCategory =
  | "impact-crumple"
  | "voronoi-shatter"
  | "voxel-crater"
  | "uv-paint"
  | "custom";

export interface WorldStateProvider {
  capture(): unknown;
  restore(snapshotData: unknown): void;
}

export interface WorldSnapshotRecord {
  readonly name: string;
  readonly capturedAtMs: number;
  readonly enabledLayers: readonly string[];
  readonly activeTake: string | null;
  readonly timeScale: number;
  readonly state: Readonly<Record<string, unknown>>;
}

export interface DeformationResetReport {
  readonly resetCount: number;
  readonly resetIds: readonly string[];
  readonly categoriesReset: readonly DeformationResetCategory[];
}

/** The parts of a mounted `AuraApp` that `PersistentWorldController.attach` drives. */
export interface PersistentWorldApp {
  readonly nodes: {
    all(): readonly PersistentWorldNodeHandle[];
    get(id: string): PersistentWorldNodeHandle | undefined;
  };
  readonly camera?: {
    setPose(pose: { readonly position?: AuraVec3; readonly target?: AuraVec3; readonly fov?: number }, options?: { readonly cut?: boolean }): void;
  };
}

/** The runtime node handle members `attach` uses. */
export interface PersistentWorldNodeHandle {
  readonly id: string;
  readonly tags: readonly string[];
  readonly position: AuraVec3;
  readonly rotation: AuraVec3;
  readonly scale: number | AuraVec3;
  readonly visible: boolean;
  setVisible(visible: boolean): unknown;
  setTransform(transform: { readonly position?: AuraVec3; readonly rotation?: AuraVec3; readonly scale?: number | AuraVec3 }): unknown;
}

export type WorldLayerChangeListener = (enabledLayers: readonly string[], spec: AuraWorldLayerSpec) => void;
export type WorldTakeActivatedListener = (take: AuraCameraTakeSpec) => void;

const ALLOWED_WEATHER_OVERRIDES = new Set(["clear", "rain", "snow", "fog"]);

function deepCloneSnapshotValue<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Float32Array) return new Float32Array(value) as unknown as T;
  if (value instanceof Float64Array) return new Float64Array(value) as unknown as T;
  if (value instanceof Uint32Array) return new Uint32Array(value) as unknown as T;
  if (value instanceof Uint16Array) return new Uint16Array(value) as unknown as T;
  if (value instanceof Uint8Array) return new Uint8Array(value) as unknown as T;
  if (value instanceof Int32Array) return new Int32Array(value) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => deepCloneSnapshotValue(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = deepCloneSnapshotValue(v);
  }
  return out as T;
}

function assertNonEmptyName(value: string, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RangeError(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

export function validateCameraTakeSpec(spec: AuraCameraTakeSpec): AuraCameraTakeSpec {
  const name = assertNonEmptyName(spec.name, "take.name");
  if (typeof spec.durationSeconds !== "number" || !Number.isFinite(spec.durationSeconds) || spec.durationSeconds <= 0) {
    throw new RangeError(`take "${name}" durationSeconds must be a finite number > 0 (got ${String(spec.durationSeconds)}).`);
  }
  if (typeof spec.shot === "string") {
    assertNonEmptyName(spec.shot, `take "${name}" shot`);
  } else if (!spec.shot || typeof spec.shot !== "object") {
    throw new RangeError(`take "${name}" shot must be a shot name or AuraVirtualCameraShotSpec object.`);
  }
  if (spec.weatherOverride !== undefined && !ALLOWED_WEATHER_OVERRIDES.has(spec.weatherOverride)) {
    throw new RangeError(`take "${name}" invalid weatherOverride "${String(spec.weatherOverride)}".`);
  }
  if (spec.windOverride !== undefined && (!Number.isFinite(spec.windOverride) || spec.windOverride < 0)) {
    throw new RangeError(`take "${name}" windOverride must be finite and >= 0 (got ${String(spec.windOverride)}).`);
  }
  return {
    ...spec,
    name,
    layers: spec.layers ? [...spec.layers] : undefined
  };
}

/**
 * Persistent world directing controller:
 *  - Named `snapshot(name)` / `restore(name)` state checkpoints
 *  - Single-call `resetDeformations()` across dents, shatters, voxel craters, & UV paint splats
 *  - Toggleable scene `layers({ enable, disable, toggle })`
 *  - Declarative `camera.takes(...)` registry & activation
 *  - Smooth sub-stepped bullet-time clock (`setTimeScale` / `stepTime`)
 */
export class PersistentWorldController {
  private readonly snapshots = new Map<string, WorldSnapshotRecord>();
  private readonly stateProviders = new Map<string, WorldStateProvider>();
  private readonly deformationResets = new Map<
    string,
    { readonly category: DeformationResetCategory; readonly reset: () => void }
  >();
  private readonly enabledLayers = new Set<string>();
  private readonly takes = new Map<string, AuraCameraTakeSpec>();
  private readonly layerListeners = new Set<WorldLayerChangeListener>();
  private readonly takeListeners = new Set<WorldTakeActivatedListener>();
  private readonly bulletTime: BulletTimeController;
  private currentTake: string | null = null;

  constructor(options: { readonly initialLayers?: readonly string[]; readonly bulletTime?: Partial<AuraBulletTimeOptions> } = {}) {
    if (options.initialLayers) {
      for (const layer of options.initialLayers) {
        this.enabledLayers.add(assertNonEmptyName(layer, "layer"));
      }
    }
    this.bulletTime = new BulletTimeController(options.bulletTime);
  }

  get activeTake(): string | null {
    return this.currentTake;
  }

  get timeScale(): number {
    return this.bulletTime.currentScale;
  }

  registerStateProvider(id: string, provider: WorldStateProvider): () => void {
    const key = assertNonEmptyName(id, "stateProvider id");
    this.stateProviders.set(key, provider);
    return () => {
      this.stateProviders.delete(key);
    };
  }

  registerDeformationReset(
    id: string,
    category: DeformationResetCategory,
    resetFn: () => void
  ): () => void {
    const key = assertNonEmptyName(id, "deformationReset id");
    if (typeof resetFn !== "function") {
      throw new RangeError(`deformationReset "${key}" requires a reset callback function.`);
    }
    this.deformationResets.set(key, { category, reset: resetFn });
    return () => {
      this.deformationResets.delete(key);
    };
  }

  snapshot(name: string): WorldSnapshotRecord {
    const key = assertNonEmptyName(name, "snapshot name");
    const state: Record<string, unknown> = {};
    for (const [id, provider] of this.stateProviders) {
      state[id] = deepCloneSnapshotValue(provider.capture());
    }
    const record: WorldSnapshotRecord = {
      name: key,
      capturedAtMs: Date.now(),
      enabledLayers: [...this.enabledLayers].sort(),
      activeTake: this.currentTake,
      timeScale: this.bulletTime.currentScale,
      state
    };
    this.snapshots.set(key, record);
    return record;
  }

  restore(name: string): WorldSnapshotRecord {
    const key = assertNonEmptyName(name, "snapshot name");
    const record = this.snapshots.get(key);
    if (!record) {
      throw new RangeError(`Unknown world snapshot "${key}".`);
    }
    this.enabledLayers.clear();
    for (const layer of record.enabledLayers) {
      this.enabledLayers.add(layer);
    }
    this.currentTake = record.activeTake;
    this.bulletTime.setScale(record.timeScale, 0);

    for (const [id, provider] of this.stateProviders) {
      if (id in record.state) {
        provider.restore(deepCloneSnapshotValue(record.state[id]));
      }
    }
    this.emitLayerChange({ enable: record.enabledLayers });
    return record;
  }

  listSnapshots(): readonly string[] {
    return [...this.snapshots.keys()];
  }

  deleteSnapshot(name: string): boolean {
    return this.snapshots.delete(assertNonEmptyName(name, "snapshot name"));
  }

  resetDeformations(categories?: readonly DeformationResetCategory[]): DeformationResetReport {
    const filter = categories ? new Set(categories) : null;
    const resetIds: string[] = [];
    const categorySet = new Set<DeformationResetCategory>();

    for (const [id, entry] of this.deformationResets) {
      if (filter && !filter.has(entry.category)) continue;
      entry.reset();
      resetIds.push(id);
      categorySet.add(entry.category);
    }

    return {
      resetCount: resetIds.length,
      resetIds,
      categoriesReset: [...categorySet]
    };
  }

  layers(spec: AuraWorldLayerSpec): readonly string[] {
    if (spec.enable) {
      for (const layer of spec.enable) {
        this.enabledLayers.add(assertNonEmptyName(layer, "layers.enable entry"));
      }
    }
    if (spec.disable) {
      for (const layer of spec.disable) {
        this.enabledLayers.delete(assertNonEmptyName(layer, "layers.disable entry"));
      }
    }
    if (spec.toggle !== undefined) {
      const toggled = assertNonEmptyName(spec.toggle, "layers.toggle");
      if (this.enabledLayers.has(toggled)) {
        this.enabledLayers.delete(toggled);
      } else {
        this.enabledLayers.add(toggled);
      }
    }
    const sorted = this.getEnabledLayers();
    this.emitLayerChange(spec);
    return sorted;
  }

  isLayerEnabled(layer: string): boolean {
    return this.enabledLayers.has(layer);
  }

  getEnabledLayers(): readonly string[] {
    return [...this.enabledLayers].sort();
  }

  onLayerChange(listener: WorldLayerChangeListener): () => void {
    this.layerListeners.add(listener);
    return () => {
      this.layerListeners.delete(listener);
    };
  }

  registerTakes(specs: readonly AuraCameraTakeSpec[]): readonly AuraCameraTakeSpec[] {
    if (!Array.isArray(specs) || specs.length === 0) {
      throw new RangeError("camera.takes requires a non-empty array of take specifications.");
    }
    const seen = new Set<string>();
    const normalized: AuraCameraTakeSpec[] = [];
    for (const spec of specs) {
      const valid = validateCameraTakeSpec(spec);
      if (seen.has(valid.name)) {
        throw new RangeError(`Duplicate camera take name "${valid.name}".`);
      }
      seen.add(valid.name);
      normalized.push(valid);
    }
    for (const take of normalized) {
      this.takes.set(take.name, take);
    }
    return normalized;
  }

  getTake(name: string): AuraCameraTakeSpec | undefined {
    return this.takes.get(name);
  }

  listTakes(): readonly AuraCameraTakeSpec[] {
    return [...this.takes.values()];
  }

  activateTake(name: string): AuraCameraTakeSpec {
    const key = assertNonEmptyName(name, "take name");
    const take = this.takes.get(key);
    if (!take) {
      throw new RangeError(`Unknown camera take "${key}".`);
    }
    this.currentTake = take.name;
    if (take.layers) {
      this.enabledLayers.clear();
      for (const layer of take.layers) {
        this.enabledLayers.add(layer);
      }
      this.emitLayerChange({ enable: take.layers });
    }
    for (const listener of this.takeListeners) {
      listener(take);
    }
    return take;
  }

  onTakeActivated(listener: WorldTakeActivatedListener): () => void {
    this.takeListeners.add(listener);
    return () => {
      this.takeListeners.delete(listener);
    };
  }

  setTimeScale(scale: number, rampSeconds?: number): void {
    this.bulletTime.setScale(scale, rampSeconds);
  }

  stepTime(
    rawDt: number,
    onSubstep?: (substepDt: number, substepIndex: number, alpha: number) => void
  ): BulletTimeStepResult {
    return this.bulletTime.step(rawDt, onSubstep);
  }

  /**
   * Bind this controller to a mounted app so its commands act on the scene:
   * - layers: every runtime node tagged `layer:<name>` is shown while `<name>` is enabled and hidden otherwise
   *   (applied now and on every `layers`, `activateTake` and `restore`);
   * - takes: `activateTake` moves the app camera to the take's shot (`position`, `target`, `fov`) with a cut;
   * - snapshots: `snapshot` / `restore` also capture and restore every runtime node's transform and visibility.
   * Returns a function that detaches the app again.
   */
  attach(app: PersistentWorldApp): () => void {
    const applyLayers = (): void => {
      for (const handle of app.nodes.all()) {
        const layerTags = handle.tags.filter((tag) => tag.startsWith("layer:"));
        if (layerTags.length === 0) continue;
        const shown = layerTags.some((tag) => this.enabledLayers.has(tag.slice(6)));
        if (handle.visible !== shown) handle.setVisible(shown);
      }
    };
    const offLayers = this.onLayerChange(applyLayers);
    const offTakes = this.onTakeActivated((take) => {
      if (typeof take.shot === "string" || !app.camera) return;
      const { position, target, fov } = take.shot;
      app.camera.setPose({ ...(position ? { position } : {}), ...(target ? { target } : {}), ...(fov !== undefined ? { fov } : {}) }, { cut: true });
    });
    const offState = this.registerStateProvider("aura.runtimeNodes", {
      capture: () => app.nodes.all().map((handle) => ({
        id: handle.id,
        position: [...handle.position],
        rotation: [...handle.rotation],
        scale: Array.isArray(handle.scale) ? [...handle.scale] : handle.scale,
        visible: handle.visible
      })),
      restore: (data) => {
        for (const entry of data as readonly { id: string; position: AuraVec3; rotation: AuraVec3; scale: number | AuraVec3; visible: boolean }[]) {
          const handle = app.nodes.get(entry.id);
          if (!handle) continue;
          handle.setTransform({ position: entry.position, rotation: entry.rotation, scale: entry.scale });
          handle.setVisible(entry.visible);
        }
        applyLayers();
      }
    });
    applyLayers();
    return () => {
      offLayers();
      offTakes();
      offState();
    };
  }

  private emitLayerChange(spec: AuraWorldLayerSpec): void {
    const snapshot = this.getEnabledLayers();
    for (const listener of this.layerListeners) {
      listener(snapshot, spec);
    }
  }
}

/* ========================================================================= */
/* Post-Upload Static GPU Buffer Residency Release                           */
/* ========================================================================= */

export interface StaticBufferResidencyOptions {
  /** Release static CPU typed arrays immediately after GPU buffer upload. Default `true`. */
  readonly releaseCpuBuffersAfterUpload?: boolean;
  /** Retain `positions` on meshes flagged `hasCollider: true` for physics raycasts. Default `true`. */
  readonly preserveCollisionPositions?: boolean;
}

export interface UploadableStaticMeshBuffer {
  readonly id: string;
  readonly hasCollider?: boolean;
  readonly isDynamic?: boolean;
  positions?: Float32Array | null;
  normals?: Float32Array | null;
  uvs?: Float32Array | null;
  tangents?: Float32Array | null;
  colors?: Float32Array | null;
  indices?: Uint16Array | Uint32Array | null;
}

export interface StaticBufferUploadReceipt {
  readonly id: string;
  readonly uploadedBytes: number;
  readonly reclaimedBytes: number;
  readonly retainedBytes: number;
  readonly releasedFields: readonly string[];
  readonly preservedPositionCollider: boolean;
}

export interface StaticBufferResidencyStats {
  readonly trackedMeshes: number;
  readonly releasedMeshes: number;
  readonly totalUploadedBytes: number;
  readonly reclaimedCpuBytes: number;
  readonly retainedCpuBytes: number;
  readonly reclaimedRatio: number;
}

const RELEASABLE_NON_POSITION_FIELDS = ["normals", "uvs", "tangents", "colors", "indices"] as const;

/**
 * Tracks static GPU geometry uploads and releases redundant CPU typed arrays right after upload
 * so static world meshes drop 40–100% of JS heap RAM while optionally preserving collider positions.
 */
export class StaticBufferResidencyTracker {
  readonly releaseCpuBuffersAfterUpload: boolean;
  readonly preserveCollisionPositions: boolean;

  private readonly receipts = new Map<string, StaticBufferUploadReceipt>();

  constructor(options: StaticBufferResidencyOptions = {}) {
    this.releaseCpuBuffersAfterUpload = options.releaseCpuBuffersAfterUpload ?? true;
    this.preserveCollisionPositions = options.preserveCollisionPositions ?? true;
  }

  markUploaded(mesh: UploadableStaticMeshBuffer): StaticBufferUploadReceipt {
    const id = assertNonEmptyName(mesh.id, "mesh.id");
    const posBytes = mesh.positions?.byteLength ?? 0;
    let otherBytes = 0;
    for (const field of RELEASABLE_NON_POSITION_FIELDS) {
      otherBytes += mesh[field]?.byteLength ?? 0;
    }
    const uploadedBytes = posBytes + otherBytes;
    const releasedFields: string[] = [];
    let reclaimedBytes = 0;
    let preservedPositionCollider = false;

    if (this.releaseCpuBuffersAfterUpload && !mesh.isDynamic) {
      for (const field of RELEASABLE_NON_POSITION_FIELDS) {
        const arr = mesh[field];
        if (arr) {
          reclaimedBytes += arr.byteLength;
          mesh[field] = null;
          releasedFields.push(field);
        }
      }
      if (mesh.positions) {
        if (this.preserveCollisionPositions && mesh.hasCollider) {
          preservedPositionCollider = true;
        } else {
          reclaimedBytes += mesh.positions.byteLength;
          mesh.positions = null;
          releasedFields.push("positions");
        }
      }
    }

    const retainedBytes = Math.max(0, uploadedBytes - reclaimedBytes);
    const receipt: StaticBufferUploadReceipt = {
      id,
      uploadedBytes,
      reclaimedBytes,
      retainedBytes,
      releasedFields,
      preservedPositionCollider
    };
    this.receipts.set(id, receipt);
    return receipt;
  }

  getReceipt(id: string): StaticBufferUploadReceipt | undefined {
    return this.receipts.get(id);
  }

  getStats(): StaticBufferResidencyStats {
    let trackedMeshes = 0;
    let releasedMeshes = 0;
    let totalUploadedBytes = 0;
    let reclaimedCpuBytes = 0;
    let retainedCpuBytes = 0;

    for (const receipt of this.receipts.values()) {
      trackedMeshes++;
      if (receipt.reclaimedBytes > 0) releasedMeshes++;
      totalUploadedBytes += receipt.uploadedBytes;
      reclaimedCpuBytes += receipt.reclaimedBytes;
      retainedCpuBytes += receipt.retainedBytes;
    }

    const reclaimedRatio = totalUploadedBytes > 0 ? reclaimedCpuBytes / totalUploadedBytes : 0;
    return {
      trackedMeshes,
      releasedMeshes,
      totalUploadedBytes,
      reclaimedCpuBytes,
      retainedCpuBytes,
      reclaimedRatio
    };
  }

  reset(): void {
    this.receipts.clear();
  }
}
