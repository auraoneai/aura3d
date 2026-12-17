/**
 * Aura3D 6.4.0 — Continuous Float64→Float32 Floating-Origin Recentering Controller.
 *
 * Keeps GPU-bound local coordinates within `recenterDistance` of `[0, 0, 0]` so
 * large planetary, orbital, and open-world scenes (10^6–10^9 m) retain full
 * float32 mantissa precision with zero vertex jitter while accumulating exact
 * float64 world coordinates and emitting temporal-history invalidation hooks
 * (TAA / SSR / DDGI / motion vectors) on recenter frames.
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

export type Float64Vec3 = readonly [number, number, number];

export interface FloatingOriginOptions {
  /** Radial distance threshold in local world units triggering a recenter (default 1000, must be > 0). */
  readonly recenterDistance?: number;
  /** Automatically track and recenter around camera updates (default true). */
  readonly trackCamera?: boolean;
  /** Optional initial float64 world origin offset (default `[0, 0, 0]`). */
  readonly initialOrigin?: Float64Vec3;
  /** Optional grid snap quantum (e.g. terrain texel size) for shift deltas; 0 = exact (default 0). */
  readonly gridSnap?: number;
}

export interface FloatingOriginRecenterEvent {
  /** Delta applied to all local scene coordinates (`localNew = localOld + delta`). */
  readonly delta: readonly [number, number, number];
  /** Float64 world origin prior to recentering. */
  readonly previousOrigin: Float64Vec3;
  /** Float64 world origin after recentering (`newOrigin = previousOrigin - delta`). */
  readonly newOrigin: Float64Vec3;
  /** Monotonic 1-based recenter counter. */
  readonly recenterIndex: number;
  /** Signals temporal passes (TAA, Hush denoiser, SSR, DDGI) to reset or offset motion history. */
  readonly invalidateTemporalHistory: true;
  readonly reason: "floating-origin-recenter";
}

export interface FloatingOriginState {
  readonly origin: Float64Vec3;
  readonly recenterDistance: number;
  readonly trackCamera: boolean;
  readonly gridSnap: number;
  readonly recenterCount: number;
  readonly lastEvent: FloatingOriginRecenterEvent | null;
}

export type FloatingOriginRecenterListener = (event: FloatingOriginRecenterEvent) => void;
export type TemporalHistoryInvalidationListener = (reason: "floating-origin-recenter", event: FloatingOriginRecenterEvent) => void;

function assertFiniteVec3(v: Float64Vec3, label: string): [number, number, number] {
  if (!Array.isArray(v) || v.length !== 3) {
    throw new RangeError(`${label} must be a 3-element numeric tuple.`);
  }
  const x = v[0];
  const y = v[1];
  const z = v[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new RangeError(`${label} must contain only finite numbers.`);
  }
  return [x, y, z];
}

function snapComponent(value: number, quantum: number): number {
  if (quantum <= 0) return value;
  return Math.trunc(value / quantum) * quantum;
}

export class FloatingOriginController {
  private readonly recenterDistance: number;
  private readonly trackCamera: boolean;
  private readonly gridSnap: number;
  private readonly initialOrigin: [number, number, number];
  private origin: [number, number, number];
  private recenterCount = 0;
  private lastEvent: FloatingOriginRecenterEvent | null = null;
  private readonly recenterListeners = new Set<FloatingOriginRecenterListener>();
  private readonly temporalListeners = new Set<TemporalHistoryInvalidationListener>();

  constructor(options: FloatingOriginOptions = {}) {
    const recenterDistance = options.recenterDistance ?? 1000;
    if (typeof recenterDistance !== "number" || !Number.isFinite(recenterDistance) || recenterDistance <= 0) {
      throw new RangeError(
        `FloatingOriginController: recenterDistance must be a finite positive number (got ${recenterDistance}).`
      );
    }
    const gridSnap = options.gridSnap ?? 0;
    if (typeof gridSnap !== "number" || !Number.isFinite(gridSnap) || gridSnap < 0) {
      throw new RangeError(`FloatingOriginController: gridSnap must be finite and >= 0 (got ${gridSnap}).`);
    }
    const init = options.initialOrigin ? assertFiniteVec3(options.initialOrigin, "initialOrigin") : [0, 0, 0] as [number, number, number];
    this.recenterDistance = recenterDistance;
    this.trackCamera = options.trackCamera ?? true;
    this.gridSnap = gridSnap;
    this.initialOrigin = [init[0], init[1], init[2]];
    this.origin = [init[0], init[1], init[2]];
  }

  /** Subscribes a scene-object shift callback invoked on every recenter event. Returns unsubscribe function. */
  subscribeRecenter(listener: FloatingOriginRecenterListener): () => void {
    this.recenterListeners.add(listener);
    return () => {
      this.recenterListeners.delete(listener);
    };
  }

  /** Subscribes a temporal history reset callback (TAA/SSR/Hush) invoked on every recenter. */
  subscribeTemporalInvalidation(listener: TemporalHistoryInvalidationListener): () => void {
    this.temporalListeners.add(listener);
    return () => {
      this.temporalListeners.delete(listener);
    };
  }

  /**
   * Evaluates whether `localCameraPos` exceeds `recenterDistance`. When it does,
   * shifts the origin in float64, notifies all listeners and temporal-history
   * invalidation hooks, and returns the recenter event; otherwise returns `null`.
   */
  update(localCameraPos: Float64Vec3): FloatingOriginRecenterEvent | null {
    const [cx, cy, cz] = assertFiniteVec3(localCameraPos, "localCameraPos");
    if (!this.trackCamera) return null;
    const dist = Math.hypot(cx, cy, cz);
    if (dist < this.recenterDistance) return null;

    const shiftX = snapComponent(cx, this.gridSnap);
    const shiftY = snapComponent(cy, this.gridSnap);
    const shiftZ = snapComponent(cz, this.gridSnap);
    if (shiftX === 0 && shiftY === 0 && shiftZ === 0) return null;

    return this.recenterByShift([shiftX, shiftY, shiftZ]);
  }

  /** Forces an explicit origin shift by `shiftWorld` (`origin += shiftWorld`, `local -= shiftWorld`). */
  recenterByShift(shiftWorld: Float64Vec3): FloatingOriginRecenterEvent {
    const [sx, sy, sz] = assertFiniteVec3(shiftWorld, "shiftWorld");
    const previousOrigin: Float64Vec3 = Object.freeze([this.origin[0], this.origin[1], this.origin[2]] as const);
    this.origin[0] += sx;
    this.origin[1] += sy;
    this.origin[2] += sz;
    const newOrigin: Float64Vec3 = Object.freeze([this.origin[0], this.origin[1], this.origin[2]] as const);
    const delta: readonly [number, number, number] = Object.freeze([-sx, -sy, -sz] as const);
    this.recenterCount += 1;

    const event: FloatingOriginRecenterEvent = Object.freeze({
      delta,
      previousOrigin,
      newOrigin,
      recenterIndex: this.recenterCount,
      invalidateTemporalHistory: true,
      reason: "floating-origin-recenter"
    });
    this.lastEvent = event;

    for (const fn of this.recenterListeners) {
      fn(event);
    }
    for (const fn of this.temporalListeners) {
      fn(event.reason, event);
    }
    return event;
  }

  /** Converts a float64 absolute world position into float32-safe local coordinates. */
  worldToLocal(worldPos: Float64Vec3): [number, number, number] {
    const [wx, wy, wz] = assertFiniteVec3(worldPos, "worldPos");
    return [
      Math.fround(wx - this.origin[0]),
      Math.fround(wy - this.origin[1]),
      Math.fround(wz - this.origin[2])
    ];
  }

  /** Converts local scene coordinates back into exact float64 absolute world coordinates. */
  localToWorld(localPos: Float64Vec3): [number, number, number] {
    const [lx, ly, lz] = assertFiniteVec3(localPos, "localPos");
    return [
      this.origin[0] + lx,
      this.origin[1] + ly,
      this.origin[2] + lz
    ];
  }

  /** Applies a recenter `delta` directly to an interleaved Float32Array position buffer in place. */
  applyShiftToBuffer(
    positions: Float32Array,
    delta: readonly [number, number, number],
    stride = 3,
    offset = 0
  ): void {
    if (!Number.isInteger(stride) || stride < 3) {
      throw new RangeError("applyShiftToBuffer: stride must be an integer >= 3.");
    }
    if (!Number.isInteger(offset) || offset < 0 || offset + 3 > stride) {
      throw new RangeError("applyShiftToBuffer: offset must fit 3 floats inside stride.");
    }
    const [dx, dy, dz] = assertFiniteVec3(delta, "delta");
    for (let i = offset; i + 2 < positions.length; i += stride) {
      positions[i] = positions[i]! + dx;
      positions[i + 1] = positions[i + 1]! + dy;
      positions[i + 2] = positions[i + 2]! + dz;
    }
  }

  /** Resets accumulated world origin and counters back to initial configuration. */
  reset(): void {
    this.origin[0] = this.initialOrigin[0];
    this.origin[1] = this.initialOrigin[1];
    this.origin[2] = this.initialOrigin[2];
    this.recenterCount = 0;
    this.lastEvent = null;
  }

  /** Returns an immutable snapshot of current float64 origin state. */
  getState(): FloatingOriginState {
    return Object.freeze({
      origin: Object.freeze([this.origin[0], this.origin[1], this.origin[2]] as const),
      recenterDistance: this.recenterDistance,
      trackCamera: this.trackCamera,
      gridSnap: this.gridSnap,
      recenterCount: this.recenterCount,
      lastEvent: this.lastEvent
    });
  }
}
