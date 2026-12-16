/**
 * Interactive WebGPU + WebGL2 water wake & circular ripple field.
 *
 * Adapted from `rehan/sierra-water` (`src/wake.js` & `src/rain.js`, MIT License):
 * tracks up to 8 moving hulls (shedding a 16-segment ring of Kelvin V-wake & entrained-air
 * foam packets) and up to 16 expanding circular splash ripples, packing into pre-allocated
 * `vec4[16]` uniform buffers with zero per-frame heap allocations and zero extra FBO passes.
 */

export const MAX_WAKE_HULLS = 8;
export const MAX_WAKE_RIPPLES = 16;
export const MAX_WAKE_TRAILS = 16;

const RIPPLE_MAX_AGE_SECONDS = 4.5;
const WAKE_MAX_AGE_SECONDS = 6.0;

interface RippleSlot {
  x: number;
  z: number;
  birthTime: number;
  strength: number;
  radius: number;
  active: boolean;
}

interface HullSlot {
  id: string;
  active: boolean;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  beam: number;
  lastShedX: number;
  lastShedZ: number;
  lastShedTime: number;
  lastUpdateOrder: number;
  liveTrailIndex: number;
}

interface TrailSlot {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  beam: number;
  birthTime: number;
  active: boolean;
  isLiveHull: boolean;
  hullSlotIndex: number;
}

export interface WaterWakeUniforms {
  /** `vec4[16]`: `[x, z, birthTime, strength]` for expanding capillary-gravity ripples. */
  readonly wakeRipples: Float32Array;
  /** `vec4[16]`: `[x, z, dirX, dirZ]` for Kelvin V-wake hull & shed trail segments. */
  readonly wakeTrails: Float32Array;
  /** `vec4[16]`: `[speed, beam, age, active]` metadata paired with `wakeTrails`. */
  readonly wakeMeta: Float32Array;
}

export class WaterWakeField {
  private readonly ripples: RippleSlot[];
  private readonly hulls: HullSlot[];
  private readonly trails: TrailSlot[];
  private readonly packedRipples = new Float32Array(MAX_WAKE_RIPPLES * 4);
  private readonly packedTrails = new Float32Array(MAX_WAKE_TRAILS * 4);
  private readonly packedMeta = new Float32Array(MAX_WAKE_TRAILS * 4);
  private readonly uniformsView: WaterWakeUniforms;

  private rippleCursor = 0;
  private trailCursor = 0;
  private updateSeq = 0;
  private lastTimeSeconds = 0;

  constructor() {
    this.ripples = Array.from({ length: MAX_WAKE_RIPPLES }, () => ({
      x: 0,
      z: 0,
      birthTime: -1000,
      strength: 0,
      radius: 0.35,
      active: false
    }));
    this.hulls = Array.from({ length: MAX_WAKE_HULLS }, () => ({
      id: "",
      active: false,
      x: 0,
      z: 0,
      dirX: 0,
      dirZ: 1,
      speed: 0,
      beam: 1.5,
      lastShedX: 0,
      lastShedZ: 0,
      lastShedTime: -1000,
      lastUpdateOrder: 0,
      liveTrailIndex: -1
    }));
    this.trails = Array.from({ length: MAX_WAKE_TRAILS }, () => ({
      x: 0,
      z: 0,
      dirX: 0,
      dirZ: 1,
      speed: 0,
      beam: 1.5,
      birthTime: -1000,
      active: false,
      isLiveHull: false,
      hullSlotIndex: -1
    }));
    this.uniformsView = {
      wakeRipples: this.packedRipples,
      wakeTrails: this.packedTrails,
      wakeMeta: this.packedMeta
    };
  }

  /** Trigger an expanding circular splash/impact ripple at world `(x, z)`. */
  addRipple(x: number, z: number, strength = 1.0, radius = 0.35, nowSeconds?: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const clampedStrength = Number.isFinite(strength) ? Math.max(0, Math.min(4, strength)) : 1.0;
    if (clampedStrength <= 0) return;
    const clampedRadius = Number.isFinite(radius) ? Math.max(0.05, Math.min(8, radius)) : 0.35;

    // Prefer an inactive slot before overwriting the oldest active ring entry.
    let targetIndex = -1;
    for (let i = 0; i < MAX_WAKE_RIPPLES; i += 1) {
      if (!this.ripples[i]!.active) {
        targetIndex = i;
        break;
      }
    }
    if (targetIndex < 0) {
      targetIndex = this.rippleCursor;
      this.rippleCursor = (this.rippleCursor + 1) % MAX_WAKE_RIPPLES;
    }

    const slot = this.ripples[targetIndex]!;
    slot.x = x;
    slot.z = z;
    // NaN signals packUniforms() to stamp the current frame time on first upload.
    slot.birthTime = nowSeconds !== undefined && Number.isFinite(nowSeconds) ? nowSeconds : Number.NaN;
    slot.strength = clampedStrength;
    slot.radius = clampedRadius;
    slot.active = true;
  }

  /**
   * Register or update a moving hull's Kelvin V-wake and entrained bubble-foam trail.
   * Shed segments retain their shed world position and heading even as the hull turns.
   */
  setWake(
    id: string,
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    speed: number,
    beam = 1.5,
    nowSeconds?: number
  ): void {
    if (!id || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const spd = Number.isFinite(speed) ? Math.max(0, Math.min(50, speed)) : 0;
    const bm = Number.isFinite(beam) ? Math.max(0.2, Math.min(25, beam)) : 1.5;
    const dLen = Math.hypot(Number.isFinite(dirX) ? dirX : 0, Number.isFinite(dirZ) ? dirZ : 1);
    const nx = dLen > 1e-6 ? dirX / dLen : 0;
    const nz = dLen > 1e-6 ? dirZ / dLen : 1;
    const stamp = nowSeconds !== undefined && Number.isFinite(nowSeconds) ? nowSeconds : Number.NaN;
    const approxTime = Number.isNaN(stamp) ? this.lastTimeSeconds : stamp;

    let hullIndex = -1;
    let freeIndex = -1;
    let oldestIndex = 0;
    let oldestOrder = Infinity;
    for (let i = 0; i < MAX_WAKE_HULLS; i += 1) {
      const h = this.hulls[i]!;
      if (h.active && h.id === id) {
        hullIndex = i;
        break;
      }
      if (!h.active && freeIndex < 0) freeIndex = i;
      if (h.lastUpdateOrder < oldestOrder) {
        oldestOrder = h.lastUpdateOrder;
        oldestIndex = i;
      }
    }

    const isNew = hullIndex < 0;
    if (isNew) {
      hullIndex = freeIndex >= 0 ? freeIndex : oldestIndex;
      const replaced = this.hulls[hullIndex]!;
      if (replaced.liveTrailIndex >= 0) {
        const oldLive = this.trails[replaced.liveTrailIndex]!;
        if (oldLive.hullSlotIndex === hullIndex) {
          oldLive.isLiveHull = false;
          oldLive.hullSlotIndex = -1;
        }
      }
      replaced.liveTrailIndex = -1;
    }

    const hull = this.hulls[hullIndex]!;
    const prevX = hull.x;
    const prevZ = hull.z;
    const prevDirX = hull.dirX;
    const prevDirZ = hull.dirZ;
    const prevSpeed = hull.speed;
    const prevBeam = hull.beam;

    hull.id = id;
    hull.active = true;
    hull.x = x;
    hull.z = z;
    hull.dirX = nx;
    hull.dirZ = nz;
    hull.speed = spd;
    hull.beam = bm;
    hull.lastUpdateOrder = ++this.updateSeq;

    // Ensure the hull has a live head segment in the trail table.
    if (hull.liveTrailIndex < 0 || this.trails[hull.liveTrailIndex]!.hullSlotIndex !== hullIndex) {
      hull.liveTrailIndex = this.claimTrailSlot(hullIndex);
    }
    const live = this.trails[hull.liveTrailIndex]!;
    live.x = x;
    live.z = z;
    live.dirX = nx;
    live.dirZ = nz;
    live.speed = spd;
    live.beam = bm;
    live.birthTime = stamp;
    live.active = spd > 0.05;
    live.isLiveHull = true;
    live.hullSlotIndex = hullIndex;

    if (isNew) {
      hull.lastShedX = x;
      hull.lastShedZ = z;
      hull.lastShedTime = approxTime;
      return;
    }

    // Shed a stationary Kelvin V-wake packet behind the moving hull once it has
    // travelled enough distance so turning hulls leave curved trailing wakes.
    const distFromLastShed = Math.hypot(x - hull.lastShedX, z - hull.lastShedZ);
    const shedSpacing = Math.max(0.65, bm * 0.65);
    if (spd > 0.15 && distFromLastShed >= shedSpacing) {
      const shedIdx = this.claimTrailSlot(-1);
      const shed = this.trails[shedIdx]!;
      shed.x = prevX;
      shed.z = prevZ;
      shed.dirX = prevDirX;
      shed.dirZ = prevDirZ;
      shed.speed = Math.max(prevSpeed, spd * 0.85);
      shed.beam = prevBeam;
      shed.birthTime = stamp;
      shed.active = true;
      shed.isLiveHull = false;
      shed.hullSlotIndex = -1;
      hull.lastShedX = x;
      hull.lastShedZ = z;
      hull.lastShedTime = approxTime;
    }
  }

  /** Stop tracking a hull wake by id (previously shed trail packets continue fading out). */
  clearWake(id: string): void {
    for (let i = 0; i < MAX_WAKE_HULLS; i += 1) {
      const hull = this.hulls[i]!;
      if (hull.active && hull.id === id) {
        hull.active = false;
        hull.id = "";
        if (hull.liveTrailIndex >= 0) {
          const live = this.trails[hull.liveTrailIndex]!;
          if (live.hullSlotIndex === i) {
            live.isLiveHull = false;
            live.hullSlotIndex = -1;
          }
          hull.liveTrailIndex = -1;
        }
        break;
      }
    }
  }

  /** Clear all active ripples, hulls, and shed wake segments immediately. */
  clear(): void {
    for (const r of this.ripples) {
      r.active = false;
      r.strength = 0;
      r.birthTime = -1000;
    }
    for (const h of this.hulls) {
      h.active = false;
      h.id = "";
      h.liveTrailIndex = -1;
    }
    for (const tr of this.trails) {
      tr.active = false;
      tr.isLiveHull = false;
      tr.hullSlotIndex = -1;
      tr.birthTime = -1000;
    }
    this.packedRipples.fill(0);
    this.packedTrails.fill(0);
    this.packedMeta.fill(0);
  }

  /** Number of currently active ripples (prior to next expiration sweep). */
  get activeRippleCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_WAKE_RIPPLES; i += 1) {
      if (this.ripples[i]!.active) count += 1;
    }
    return count;
  }

  /** Number of currently active wake trail segments (live hulls + shed packets). */
  get activeTrailCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_WAKE_TRAILS; i += 1) {
      if (this.trails[i]!.active) count += 1;
    }
    return count;
  }

  /**
   * Pack active ripples and Kelvin V-wake trail segments into pre-allocated `vec4[16]`
   * uniform arrays for both WebGL2 and WebGPU draws. Zero allocations per call.
   */
  packUniforms(timeSeconds: number): WaterWakeUniforms {
    const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
    this.lastTimeSeconds = t;

    // Pack circular ripples: [x, z, birthTime, strength]
    for (let i = 0; i < MAX_WAKE_RIPPLES; i += 1) {
      const slot = this.ripples[i]!;
      const o = i * 4;
      if (!slot.active) {
        this.packedRipples[o] = 0;
        this.packedRipples[o + 1] = 0;
        this.packedRipples[o + 2] = -1000;
        this.packedRipples[o + 3] = 0;
        continue;
      }
      if (Number.isNaN(slot.birthTime)) {
        // Offset birthTime slightly if caller requested a wider initial radius.
        slot.birthTime = t - Math.max(0, (slot.radius - 0.35) * 0.25);
      }
      const age = t - slot.birthTime;
      if (age < -0.05 || age > RIPPLE_MAX_AGE_SECONDS) {
        slot.active = false;
        this.packedRipples[o] = 0;
        this.packedRipples[o + 1] = 0;
        this.packedRipples[o + 2] = -1000;
        this.packedRipples[o + 3] = 0;
        continue;
      }
      this.packedRipples[o] = slot.x;
      this.packedRipples[o + 1] = slot.z;
      this.packedRipples[o + 2] = slot.birthTime;
      this.packedRipples[o + 3] = slot.strength;
    }

    // Pack Kelvin V-wake trails: u_wakeTrails = [x, z, dirX, dirZ], u_wakeMeta = [speed, beam, age, active]
    for (let i = 0; i < MAX_WAKE_TRAILS; i += 1) {
      const tr = this.trails[i]!;
      const o = i * 4;
      if (!tr.active) {
        this.packedTrails[o] = 0;
        this.packedTrails[o + 1] = 0;
        this.packedTrails[o + 2] = 0;
        this.packedTrails[o + 3] = 1;
        this.packedMeta[o] = 0;
        this.packedMeta[o + 1] = 0;
        this.packedMeta[o + 2] = 0;
        this.packedMeta[o + 3] = 0;
        continue;
      }
      if (Number.isNaN(tr.birthTime)) {
        tr.birthTime = t;
      }
      const age = tr.isLiveHull ? Math.max(0, Math.min(0.15, t - tr.birthTime)) : Math.max(0, t - tr.birthTime);
      if (!tr.isLiveHull && age > WAKE_MAX_AGE_SECONDS) {
        tr.active = false;
        this.packedTrails[o] = 0;
        this.packedTrails[o + 1] = 0;
        this.packedTrails[o + 2] = 0;
        this.packedTrails[o + 3] = 1;
        this.packedMeta[o] = 0;
        this.packedMeta[o + 1] = 0;
        this.packedMeta[o + 2] = 0;
        this.packedMeta[o + 3] = 0;
        continue;
      }
      const fade = tr.isLiveHull ? 1.0 : Math.max(0, 1 - age / WAKE_MAX_AGE_SECONDS);
      this.packedTrails[o] = tr.x;
      this.packedTrails[o + 1] = tr.z;
      this.packedTrails[o + 2] = tr.dirX;
      this.packedTrails[o + 3] = tr.dirZ;
      this.packedMeta[o] = tr.speed;
      this.packedMeta[o + 1] = tr.beam;
      this.packedMeta[o + 2] = age;
      this.packedMeta[o + 3] = fade;
    }

    return this.uniformsView;
  }

  private claimTrailSlot(forHullIndex: number): number {
    // 1. Prefer an inactive slot.
    for (let i = 0; i < MAX_WAKE_TRAILS; i += 1) {
      if (!this.trails[i]!.active) return i;
    }
    // 2. Otherwise overwrite the oldest non-live shed segment.
    for (let step = 0; step < MAX_WAKE_TRAILS; step += 1) {
      const idx = (this.trailCursor + step) % MAX_WAKE_TRAILS;
      if (!this.trails[idx]!.isLiveHull || this.trails[idx]!.hullSlotIndex === forHullIndex) {
        this.trailCursor = (idx + 1) % MAX_WAKE_TRAILS;
        return idx;
      }
    }
    const idx = this.trailCursor;
    this.trailCursor = (idx + 1) % MAX_WAKE_TRAILS;
    return idx;
  }
}
