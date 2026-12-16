/**
 * Aura3D Persistent Ground Trails & Surface Deformation Engine (6.3.0).
 *
 * Unified dual WebGPU (WGSL) + WebGL2 (GLSL 300 es) ground-trail systems with
 * zero top-level side effects (0 B minimal WebGL2 cube startup impact):
 *
 * 1. `PaintSurfaceField` — adapted from MIT `blendi/inkwave` / `DevFrancois/inkwave`:
 *    World-space RGBA8 paint coverage atlas (`R = team/color id`, `G = wetness [0..255]`,
 *    `B = tone variation`, `A = coverage`), C2 cubic B-spline smooth reconstruction,
 *    raised wet meniscus lip normal perturbation, 24-slot GPU expanding impact ripples,
 *    wall drip streaks, and wetness-driven glossy-to-satin clearcoat specular.
 *
 * 2. `DeformableGroundField` — adapted from MIT `Noniv/snowflow_demo`:
 *    Toroidally-addressed world-space RGBA8 + float ground deformation buffer
 *    (`uv = fract(worldXZ / span)`) encoding `R = depression depth`, `G = raised berm mass`,
 *    `B = compression/darkening`, `A = ice/wet glaze`, with footprint & tire-rut stamping,
 *    anisotropic slump / directional wind infill, and paired GLSL + WGSL displacement,
 *    snow micro-crystal sparkle, aeolian sand-dune ripples, and glossy mud-glaze shading.
 *
 * 3. `TireTrailRibbonBuffer` — adapted from MIT `patch/car`:
 *    Zero-allocation pre-allocated ring-buffer quad-ribbon generator for tire skidmarks
 *    and drift tracks keyed by surface (`"tarmac" | "gravel" | "grass" | "sand" | "snow"`),
 *    smooth age fade, and surface-keyed dust/smoke/mud emission descriptors.
 */

export type TrailRgb = readonly [number, number, number];

export interface DualShaderStagePair {
  readonly vertex: string;
  readonly fragment: string;
}

export interface DualTrailMaterialSpec {
  readonly glsl: DualShaderStagePair;
  readonly wgsl: DualShaderStagePair;
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly side?: "front" | "back" | "double";
}

// ============================================================================
// Shared deterministic math helpers (zero allocations, zero Math.random())
// ============================================================================

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function clamp(value: number, min: number, max: number): number {
  return value <= min ? min : value >= max ? max : value;
}

function fractPositive(value: number): number {
  const f = value - Math.floor(value);
  return f >= 1 ? 0 : f < 0 ? f + 1 : f;
}

function wrapIndex(index: number, size: number): number {
  const r = index % size;
  return r < 0 ? r + size : r;
}

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function srgbByteFromLinear(linear: number): number {
  const c = clamp01(linear);
  const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp01(srgb) * 255);
}

const WGSL_MARKER = "/* @aura3d-bindings */";

const WGSL_CLIP_HELPERS = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
fn a3dMat3Mul(m: mat4x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return (m * vec4<f32>(v, 0.0)).xyz;
}
`;

const WGSL_POW_HELPERS = /* wgsl */ `
fn a3dPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-30), y); }
fn a3dPow3(x: vec3<f32>, y: vec3<f32>) -> vec3<f32> { return pow(max(abs(x), vec3<f32>(1e-30)), y); }
fn a3dSrgbToLin(c: vec3<f32>) -> vec3<f32> {
  return mix(c / 12.92, a3dPow3((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), step(vec3<f32>(0.04045), c));
}
`;

// ============================================================================
// 1. PaintSurfaceField (MIT blendi/inkwave / DevFrancois/inkwave)
// ============================================================================

export const MAX_PAINT_RIPPLES = 24;

export const DEFAULT_PAINT_PALETTE: readonly TrailRgb[] = [
  [0.98, 0.08, 0.42], // 1: neon magenta
  [0.02, 0.72, 0.86], // 2: electric cyan
  [1.0, 0.58, 0.02],  // 3: solar marigold
  [0.24, 0.82, 0.06], // 4: acid lime
  [0.42, 0.16, 0.96], // 5: ultraviolet
  [1.0, 0.22, 0.06]   // 6: signal vermilion
];

export interface PaintSurfaceFieldOptions {
  /** World-space X width in metres (default `32`). */
  readonly width?: number;
  /** World-space Z depth in metres (default `32`). */
  readonly depth?: number;
  /** World-space centre X (default `0`). */
  readonly originX?: number;
  /** World-space centre Z (default `0`). */
  readonly originZ?: number;
  /** Atlas texel resolution (scalar square or `[width, height]`, default `256`). */
  readonly resolution?: number | readonly [number, number];
  /** Seconds for freshly splatted wet paint to dry to satin acrylic (default `12`). */
  readonly drySeconds?: number;
  /** Raised wet-meniscus rim normal perturbation strength (default `1.0`). */
  readonly meniscusLip?: number;
  /** Enable 24-slot GPU expanding impact ripples (default `true`). */
  readonly ripples?: boolean;
  /** Duration in seconds of each expanding impact ripple (default `1.35`). */
  readonly rippleDurationSeconds?: number;
  /** Gravity-pulled wall drip streak strength on tilted/vertical surfaces (default `0.45`). */
  readonly wallDripStrength?: number;
  /** Team linear RGB palette (teamId 1..N maps to palette[teamId - 1]). */
  readonly palette?: readonly TrailRgb[];
}

export interface PaintSurfaceSample {
  readonly teamId: number;
  readonly wetness: number;
  readonly tone: number;
  readonly coverage: number;
}

export interface PaintRipplePack {
  /** `vec4[24]` packed `[worldX, worldZ, birthTime, radius]`. */
  readonly data: Float32Array;
  /** `vec4[24]` packed `[teamId, strength, maxRadius, age]`. */
  readonly meta: Float32Array;
  /** `24 x 1` RGBA8 texture bytes `[u*255, v*255, ageNorm*255, radiusNorm*255]` for dual GLSL+WGSL custom shaders. */
  readonly pixels: Uint8Array;
  readonly activeCount: number;
}

interface PaintRippleSlot {
  worldX: number;
  worldZ: number;
  birthTime: number;
  radius: number;
  maxRadius: number;
  teamId: number;
  strength: number;
  active: boolean;
}

export class PaintSurfaceField {
  readonly width: number;
  readonly depth: number;
  readonly originX: number;
  readonly originZ: number;
  readonly resolutionX: number;
  readonly resolutionZ: number;
  readonly drySeconds: number;
  readonly meniscusLip: number;
  readonly ripplesEnabled: boolean;
  readonly rippleDurationSeconds: number;
  readonly wallDripStrength: number;
  readonly palette: readonly TrailRgb[];

  /** World-space RGBA8 atlas (`R=teamId`, `G=wetness`, `B=tone`, `A=coverage`). */
  readonly pixels: Uint8Array;
  /** `256 x 1` RGBA8 palette lookup texture (`teamId` in `[1..255]`). */
  readonly palettePixels: Uint8Array;
  /** `vec4[24]` packed `[worldX, worldZ, birthTime, radius]`. */
  readonly rippleData: Float32Array;
  /** `vec4[24]` packed `[teamId, strength, maxRadius, age]`. */
  readonly rippleMeta: Float32Array;
  /** `24 x 1` RGBA8 ripple atlas `[u*255, v*255, ageNorm*255, radiusNorm*255]`. */
  readonly ripplePixels: Uint8Array;

  private readonly wetnessFloat: Float32Array;
  private readonly rippleSlots: PaintRippleSlot[];
  private readonly ripplePackView: PaintRipplePack;

  private rippleCursor = 0;
  private timeSeconds = 0;
  private hasWetTexels = false;
  private _dirty = true;
  private _ripplesDirty = true;
  private _revision = 0;
  private _activeRippleCount = 0;

  constructor(options: PaintSurfaceFieldOptions = {}) {
    const width = options.width ?? 32;
    const depth = options.depth ?? 32;
    if (!Number.isFinite(width) || width <= 0) throw new RangeError("PaintSurfaceField: width must be a positive finite number");
    if (!Number.isFinite(depth) || depth <= 0) throw new RangeError("PaintSurfaceField: depth must be a positive finite number");

    const originX = options.originX ?? 0;
    const originZ = options.originZ ?? 0;
    if (!Number.isFinite(originX) || !Number.isFinite(originZ)) {
      throw new RangeError("PaintSurfaceField: originX and originZ must be finite");
    }

    const resOpt = options.resolution ?? 256;
    const [resX, resZ] = typeof resOpt === "number" ? [resOpt, resOpt] : [resOpt[0], resOpt[1]];
    if (!Number.isInteger(resX) || resX < 8 || resX > 2048 || !Number.isInteger(resZ) || resZ < 8 || resZ > 2048) {
      throw new RangeError("PaintSurfaceField: resolution must be integers in [8, 2048]");
    }

    const drySeconds = options.drySeconds ?? 12;
    if (!Number.isFinite(drySeconds) || drySeconds <= 0) {
      throw new RangeError("PaintSurfaceField: drySeconds must be a positive finite number");
    }

    const meniscusLip = options.meniscusLip ?? 1.0;
    if (!Number.isFinite(meniscusLip) || meniscusLip < 0) {
      throw new RangeError("PaintSurfaceField: meniscusLip must be a non-negative finite number");
    }

    const rippleDurationSeconds = options.rippleDurationSeconds ?? 1.35;
    if (!Number.isFinite(rippleDurationSeconds) || rippleDurationSeconds <= 0) {
      throw new RangeError("PaintSurfaceField: rippleDurationSeconds must be positive");
    }

    this.width = width;
    this.depth = depth;
    this.originX = originX;
    this.originZ = originZ;
    this.resolutionX = resX;
    this.resolutionZ = resZ;
    this.drySeconds = drySeconds;
    this.meniscusLip = meniscusLip;
    this.ripplesEnabled = options.ripples ?? true;
    this.rippleDurationSeconds = rippleDurationSeconds;
    this.wallDripStrength = clamp(options.wallDripStrength ?? 0.45, 0, 2);
    this.palette = options.palette && options.palette.length > 0 ? options.palette.map((c) => [c[0], c[1], c[2]] as const) : DEFAULT_PAINT_PALETTE;

    const texelCount = resX * resZ;
    this.pixels = new Uint8Array(texelCount * 4);
    this.wetnessFloat = new Float32Array(texelCount);
    this.palettePixels = new Uint8Array(256 * 4);
    this.buildPaletteLut();

    this.rippleData = new Float32Array(MAX_PAINT_RIPPLES * 4);
    this.rippleMeta = new Float32Array(MAX_PAINT_RIPPLES * 4);
    this.ripplePixels = new Uint8Array(MAX_PAINT_RIPPLES * 4);
    this.rippleSlots = Array.from({ length: MAX_PAINT_RIPPLES }, () => ({
      worldX: 0,
      worldZ: 0,
      birthTime: -1000,
      radius: 0.5,
      maxRadius: 2.0,
      teamId: 0,
      strength: 0,
      active: false
    }));
    this.ripplePackView = {
      data: this.rippleData,
      meta: this.rippleMeta,
      pixels: this.ripplePixels,
      activeCount: 0
    };
  }

  get dirty(): boolean {
    return this._dirty;
  }

  get ripplesDirty(): boolean {
    return this._ripplesDirty;
  }

  get revision(): number {
    return this._revision;
  }

  get activeRippleCount(): number {
    return this._activeRippleCount;
  }

  get currentTimeSeconds(): number {
    return this.timeSeconds;
  }

  /** Converts world `(x, z)` into normalized `[u, v]` in `[0, 1]`. */
  worldToUv(x: number, z: number): readonly [number, number] {
    const u = (x - (this.originX - this.width * 0.5)) / this.width;
    const v = (z - (this.originZ - this.depth * 0.5)) / this.depth;
    return [u, v];
  }

  /**
   * Stamps an organic multi-lobe paint splat at world `(x, z)` with `radius` (metres) and `teamId` (`1..255`).
   * Sets full initial wetness (`G = 255`), deterministic pigment tone variation (`B`), and triggers a GPU impact ripple.
   */
  splat(x: number, z: number, radius: number, teamId: number, nowSeconds?: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius) || radius <= 0) return false;
    const clampedTeam = Math.round(clamp(Number.isFinite(teamId) ? teamId : 0, 0, 255));
    const stampTime = nowSeconds !== undefined && Number.isFinite(nowSeconds) ? nowSeconds : this.timeSeconds;
    if (nowSeconds !== undefined && Number.isFinite(nowSeconds) && nowSeconds > this.timeSeconds) {
      this.timeSeconds = nowSeconds;
    }

    const minX = this.originX - this.width * 0.5;
    const minZ = this.originZ - this.depth * 0.5;
    const texelsPerMeterX = this.resolutionX / this.width;
    const texelsPerMeterZ = this.resolutionZ / this.depth;
    const reachRadius = radius * 1.24; // accommodate organic outer droplets/lobes

    const txMin = Math.max(0, Math.floor((x - reachRadius - minX) * texelsPerMeterX));
    const txMax = Math.min(this.resolutionX - 1, Math.ceil((x + reachRadius - minX) * texelsPerMeterX));
    const tzMin = Math.max(0, Math.floor((z - reachRadius - minZ) * texelsPerMeterZ));
    const tzMax = Math.min(this.resolutionZ - 1, Math.ceil((z + reachRadius - minZ) * texelsPerMeterZ));
    if (txMin > txMax || tzMin > tzMax) return false;

    const seed = hash2d(Math.round(x * 13.7), Math.round(z * 17.3)) * Math.PI * 2;
    const lobeFreq = 5 + Math.floor(hash2d(seed, clampedTeam + 1.3) * 3);
    const invRadius = 1 / radius;
    const pixels = this.pixels;
    const wet = this.wetnessFloat;
    let paintedAny = false;

    for (let tz = tzMin; tz <= tzMax; tz += 1) {
      const wz = minZ + ((tz + 0.5) / this.resolutionZ) * this.depth;
      const dz = wz - z;
      const rowOffset = tz * this.resolutionX;
      for (let tx = txMin; tx <= txMax; tx += 1) {
        const wx = minX + ((tx + 0.5) / this.resolutionX) * this.width;
        const dx = wx - x;
        const dist = Math.hypot(dx, dz);
        const angle = Math.atan2(dz, dx);

        // Deterministic organic splash contour (inkwave multi-harmonic lobe modulation).
        const lobe =
          1.0 +
          0.11 * Math.sin(angle * lobeFreq + seed) +
          0.07 * Math.cos(angle * (lobeFreq * 2 - 1) - seed * 1.7) +
          0.04 * Math.sin(angle * 3.0 + seed * 2.3);
        const normDist = (dist * invRadius) / Math.max(0.55, lobe);
        if (normDist >= 1.12) continue;

        const edgeSoft = clamp01((1.08 - normDist) / 0.28);
        const coverage = edgeSoft * edgeSoft * (3 - 2 * edgeSoft);
        const covByte = Math.round(coverage * 255);
        if (covByte <= 0) continue;

        const texelIdx = rowOffset + tx;
        const byteIdx = texelIdx * 4;
        const prevTeam = pixels[byteIdx]!;
        const prevCov = pixels[byteIdx + 3]!;

        // Clear/erase when teamId === 0; otherwise paint or overwrite rival team cleanly.
        if (clampedTeam === 0) {
          const nextCov = Math.max(0, prevCov - covByte);
          pixels[byteIdx + 3] = nextCov;
          if (nextCov === 0) {
            pixels[byteIdx] = 0;
            pixels[byteIdx + 1] = 0;
            wet[texelIdx] = 0;
          }
          paintedAny = true;
          continue;
        }

        const toneHash = hash2d(tx * 0.73 + clampedTeam * 3.1, tz * 0.91 - clampedTeam * 1.7);
        const radialTone = 0.5 + (toneHash - 0.5) * 0.36 + (1.0 - clamp01(normDist)) * 0.14;
        const toneByte = Math.round(clamp01(radialTone) * 255);

        if (prevTeam === clampedTeam) {
          pixels[byteIdx] = clampedTeam;
          pixels[byteIdx + 1] = 255;
          pixels[byteIdx + 2] = toneByte;
          pixels[byteIdx + 3] = Math.max(prevCov, covByte);
          wet[texelIdx] = 1.0;
          paintedAny = true;
        } else if (covByte >= prevCov || covByte >= 140) {
          pixels[byteIdx] = clampedTeam;
          pixels[byteIdx + 1] = 255;
          pixels[byteIdx + 2] = toneByte;
          pixels[byteIdx + 3] = Math.max(prevCov, covByte);
          wet[texelIdx] = 1.0;
          paintedAny = true;
        }
      }
    }

    if (paintedAny) {
      this.hasWetTexels = true;
      this._dirty = true;
      this._revision += 1;
      if (this.ripplesEnabled && clampedTeam > 0) {
        this.addRipple(x, z, radius, clampedTeam, stampTime, 1.0);
      }
    }
    return paintedAny;
  }

  /** Inserts an expanding circular impact ripple into the 24-slot GPU ring buffer. */
  addRipple(
    x: number,
    z: number,
    radius = 1.2,
    teamId = 1,
    nowSeconds?: number,
    strength = 1.0
  ): void {
    if (!this.ripplesEnabled || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const clampedRadius = clamp(Number.isFinite(radius) ? radius : 1.2, 0.1, Math.max(this.width, this.depth));
    const clampedStrength = clamp(Number.isFinite(strength) ? strength : 1.0, 0, 2);
    if (clampedStrength <= 0) return;
    const birth = nowSeconds !== undefined && Number.isFinite(nowSeconds) ? nowSeconds : this.timeSeconds;

    let slotIndex = -1;
    for (let i = 0; i < MAX_PAINT_RIPPLES; i += 1) {
      if (!this.rippleSlots[i]!.active) {
        slotIndex = i;
        break;
      }
    }
    if (slotIndex < 0) {
      slotIndex = this.rippleCursor;
      this.rippleCursor = (this.rippleCursor + 1) % MAX_PAINT_RIPPLES;
    }

    const slot = this.rippleSlots[slotIndex]!;
    slot.worldX = x;
    slot.worldZ = z;
    slot.birthTime = birth;
    slot.radius = clampedRadius;
    slot.maxRadius = clampedRadius * 1.95;
    slot.teamId = Math.round(clamp(teamId, 0, 255));
    slot.strength = clampedStrength;
    slot.active = true;
    this.packRipples(Math.max(this.timeSeconds, birth));
  }

  /**
   * Advances wetness drying over `drySeconds` and updates the 24-slot expanding impact ripple buffer.
   * O(1) when all painted texels have fully dried and no ripples are active.
   */
  step(dt: number, nowSeconds?: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (nowSeconds !== undefined && Number.isFinite(nowSeconds)) {
      this.timeSeconds = nowSeconds;
    } else {
      this.timeSeconds += safeDt;
    }

    if (this.hasWetTexels && safeDt > 0) {
      const decay = safeDt / this.drySeconds;
      const wet = this.wetnessFloat;
      const pixels = this.pixels;
      let anyStillWet = false;
      let byteChanged = false;
      for (let i = 0; i < wet.length; i += 1) {
        const w = wet[i]!;
        if (w <= 0) continue;
        const next = w > decay ? w - decay : 0;
        wet[i] = next;
        if (next > 0) anyStillWet = true;
        const nextByte = Math.round(next * 255);
        const gIdx = i * 4 + 1;
        if (pixels[gIdx] !== nextByte) {
          pixels[gIdx] = nextByte;
          byteChanged = true;
        }
      }
      this.hasWetTexels = anyStillWet;
      if (byteChanged) {
        this._dirty = true;
        this._revision += 1;
      }
    }

    if (this._activeRippleCount > 0 || this._ripplesDirty) {
      this.packRipples(this.timeSeconds);
    }
  }

  /** Packs all 24 expanding impact ripple slots into zero-allocation Float32 + RGBA8 GPU buffers. */
  packRipples(nowSeconds?: number): PaintRipplePack {
    const now = nowSeconds !== undefined && Number.isFinite(nowSeconds) ? nowSeconds : this.timeSeconds;
    const minX = this.originX - this.width * 0.5;
    const minZ = this.originZ - this.depth * 0.5;
    const maxSpan = Math.max(this.width, this.depth, 1e-4);
    const invDuration = 1 / this.rippleDurationSeconds;
    let active = 0;

    for (let i = 0; i < MAX_PAINT_RIPPLES; i += 1) {
      const slot = this.rippleSlots[i]!;
      const o = i * 4;
      if (!slot.active) {
        this.rippleData[o] = 0;
        this.rippleData[o + 1] = 0;
        this.rippleData[o + 2] = -1000;
        this.rippleData[o + 3] = 0;
        this.rippleMeta[o] = 0;
        this.rippleMeta[o + 1] = 0;
        this.rippleMeta[o + 2] = 0;
        this.rippleMeta[o + 3] = 0;
        this.ripplePixels[o] = 0;
        this.ripplePixels[o + 1] = 0;
        this.ripplePixels[o + 2] = 0;
        this.ripplePixels[o + 3] = 0;
        continue;
      }

      const age = now - slot.birthTime;
      if (age < -0.05 || age >= this.rippleDurationSeconds) {
        slot.active = false;
        this.rippleData[o] = 0;
        this.rippleData[o + 1] = 0;
        this.rippleData[o + 2] = -1000;
        this.rippleData[o + 3] = 0;
        this.rippleMeta[o] = 0;
        this.rippleMeta[o + 1] = 0;
        this.rippleMeta[o + 2] = 0;
        this.rippleMeta[o + 3] = 0;
        this.ripplePixels[o] = 0;
        this.ripplePixels[o + 1] = 0;
        this.ripplePixels[o + 2] = 0;
        this.ripplePixels[o + 3] = 0;
        continue;
      }

      active += 1;
      const clampedAge = Math.max(0, age);
      const ageNorm = clamp01(clampedAge * invDuration);
      const u = clamp01((slot.worldX - minX) / this.width);
      const v = clamp01((slot.worldZ - minZ) / this.depth);
      const radiusNorm = clamp01(slot.maxRadius / maxSpan);

      this.rippleData[o] = slot.worldX;
      this.rippleData[o + 1] = slot.worldZ;
      this.rippleData[o + 2] = slot.birthTime;
      this.rippleData[o + 3] = slot.radius;
      this.rippleMeta[o] = slot.teamId;
      this.rippleMeta[o + 1] = slot.strength;
      this.rippleMeta[o + 2] = slot.maxRadius;
      this.rippleMeta[o + 3] = clampedAge;

      // Encode live ripple into RGBA8 (ageNorm byte strictly in [1..254] while alive so shader skips 0 quickly).
      this.ripplePixels[o] = Math.round(u * 255);
      this.ripplePixels[o + 1] = Math.round(v * 255);
      this.ripplePixels[o + 2] = Math.max(1, Math.min(254, Math.round(ageNorm * 253) + 1));
      this.ripplePixels[o + 3] = Math.max(1, Math.round(radiusNorm * 255));
    }

    this._activeRippleCount = active;
    this._ripplesDirty = true;
    (this.ripplePackView as { activeCount: number }).activeCount = active;
    return this.ripplePackView;
  }

  /** Returns the owning team ID (`1..255`) at world `(x, z)`, or `0` if unpainted / out of bounds. */
  sampleTeamAt(x: number, z: number): number {
    const s = this.sampleAt(x, z);
    return s.coverage >= 0.2 ? s.teamId : 0;
  }

  /** Samples exact team ID, wetness `[0..1]`, tone `[0..1]`, and coverage `[0..1]` at world `(x, z)`. */
  sampleAt(x: number, z: number): PaintSurfaceSample {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return { teamId: 0, wetness: 0, tone: 0.5, coverage: 0 };
    }
    const [u, v] = this.worldToUv(x, z);
    if (u < 0 || u >= 1 || v < 0 || v >= 1) {
      return { teamId: 0, wetness: 0, tone: 0.5, coverage: 0 };
    }
    const tx = Math.min(this.resolutionX - 1, Math.max(0, Math.floor(u * this.resolutionX)));
    const tz = Math.min(this.resolutionZ - 1, Math.max(0, Math.floor(v * this.resolutionZ)));
    const byteIdx = (tz * this.resolutionX + tx) * 4;
    return {
      teamId: this.pixels[byteIdx]!,
      wetness: this.pixels[byteIdx + 1]! / 255,
      tone: this.pixels[byteIdx + 2]! / 255,
      coverage: this.pixels[byteIdx + 3]! / 255
    };
  }

  /** Fraction `[0..1]` of the atlas painted (overall, or for a specific `teamId`). */
  coverageFraction(teamId?: number): number {
    const total = this.resolutionX * this.resolutionZ;
    let covered = 0;
    const pixels = this.pixels;
    for (let i = 0; i < total; i += 1) {
      const o = i * 4;
      if (pixels[o + 3]! < 52) continue;
      if (teamId === undefined || pixels[o]! === teamId) covered += 1;
    }
    return covered / total;
  }

  /** Resets all paint coverage, wetness, and ripples cleanly. */
  clear(): void {
    this.pixels.fill(0);
    this.wetnessFloat.fill(0);
    this.rippleData.fill(0);
    this.rippleMeta.fill(0);
    this.ripplePixels.fill(0);
    for (const slot of this.rippleSlots) {
      slot.active = false;
      slot.strength = 0;
      slot.birthTime = -1000;
    }
    this.hasWetTexels = false;
    this._activeRippleCount = 0;
    this._dirty = true;
    this._ripplesDirty = true;
    this._revision += 1;
  }

  /** Consumes and resets the dirty flag (returns `true` if pixels changed since last consume). */
  consumeDirty(): boolean {
    const wasDirty = this._dirty;
    this._dirty = false;
    return wasDirty;
  }

  /** Consumes and resets the ripple-dirty flag. */
  consumeRipplesDirty(): boolean {
    const wasDirty = this._ripplesDirty;
    this._ripplesDirty = false;
    return wasDirty;
  }

  private buildPaletteLut(): void {
    // Slot 0 = unpainted neutral
    this.palettePixels[0] = 235;
    this.palettePixels[1] = 232;
    this.palettePixels[2] = 226;
    this.palettePixels[3] = 255;
    for (let id = 1; id < 256; id += 1) {
      const color = this.palette[(id - 1) % this.palette.length]!;
      const o = id * 4;
      this.palettePixels[o] = srgbByteFromLinear(color[0]);
      this.palettePixels[o + 1] = srgbByteFromLinear(color[1]);
      this.palettePixels[o + 2] = srgbByteFromLinear(color[2]);
      this.palettePixels[o + 3] = 255;
    }
  }
}

// ---------------------------------------------------------------------------
// PaintSurfaceField Dual GLSL 300 es + WGSL Shaders (Cubic B-spline + Meniscus + 24 Ripples + Wall Drips)
// ---------------------------------------------------------------------------

export const PAINT_SURFACE_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const PAINT_SURFACE_VERTEX_WGSL = `${WGSL_MARKER}
${WGSL_CLIP_HELPERS}
struct PaintSurfaceVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> PaintSurfaceVarying {
  var out: PaintSurfaceVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`;

export const PAINT_SURFACE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

vec3 a3dSrgbToLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

// Fast 4-tap C2 cubic B-spline reconstruction (zero staircase artifacts on organic splat silhouettes).
vec4 samplePaintBSpline(vec2 uv, vec2 texSize) {
  vec2 invSize = 1.0 / max(texSize, vec2(1.0));
  vec2 coord = uv * texSize - 0.5;
  vec2 f = fract(coord);
  vec2 base = coord - f;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;

  vec2 w0 = (-f3 + 3.0 * f2 - 3.0 * f + 1.0) / 6.0;
  vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
  vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0;
  vec2 w3 = f3 / 6.0;

  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (base - 0.5 + w1 / max(g0, vec2(1e-5))) * invSize;
  vec2 h1 = (base + 1.5 + w3 / max(g1, vec2(1e-5))) * invSize;

  vec4 t00 = texture(paintAtlas, vec2(h0.x, h0.y));
  vec4 t10 = texture(paintAtlas, vec2(h1.x, h0.y));
  vec4 t01 = texture(paintAtlas, vec2(h0.x, h1.y));
  vec4 t11 = texture(paintAtlas, vec2(h1.x, h1.y));
  return mix(mix(t11, t01, g0.x), mix(t10, t00, g0.x), g0.y);
}

// Evaluates 24-slot GPU expanding impact ripples packed in rippleMap (24x1 RGBA8).
// Returns vec3(slopeU, slopeV, ringHighlight).
vec3 evalPaintRipples(vec2 uv, vec2 worldSpan) {
  vec2 slope = vec2(0.0);
  float shimmer = 0.0;
  float maxSpan = max(worldSpan.x, worldSpan.y);
  for (int i = 0; i < 24; i++) {
    float slotU = (float(i) + 0.5) / 24.0;
    vec4 slot = texture(rippleMap, vec2(slotU, 0.5));
    if (slot.z <= 0.002 || slot.w <= 0.002) continue;
    float ageNorm = clamp((slot.z * 255.0 - 1.0) / 253.0, 0.0, 1.0);
    float maxR = slot.w * maxSpan;
    vec2 rel = (uv - slot.xy) * worldSpan;
    float dist = length(rel);
    float front = maxR * (0.14 + 0.86 * sqrt(ageNorm));
    float bandW = max(0.14, maxR * (0.16 + 0.12 * ageNorm));
    float x = (dist - front) / bandW;
    float env = exp(-x * x);
    float decay = (1.0 - ageNorm) * (1.0 - ageNorm);
    float wave = sin((dist - front) * 18.0 / max(0.35, maxR) - ageNorm * 9.0);
    vec2 dir = rel / max(dist, 0.015);
    slope += dir * (wave * env * decay * 0.65);
    shimmer += env * decay * (0.5 + 0.5 * cos(x * 3.14159));
  }
  return vec3(slope, clamp(shimmer, 0.0, 1.0));
}

void main() {
  vec2 worldSpan = max(paintBounds.zw, vec2(0.001));
  vec2 atlasUv = clamp((vWorld.xz - paintBounds.xy) / worldSpan, vec2(0.0), vec2(1.0));
  vec2 texSize = max(atlasSize, vec2(8.0));
  vec2 invSize = 1.0 / texSize;

  // Gravity-pulled wall drip streaks on tilted or vertical surfaces.
  vec3 baseN = normalize(vNormal);
  float wallFactor = clamp(1.0 - abs(baseN.y), 0.0, 1.0);
  float dripSeed = sin(vWorld.x * 9.7 + vWorld.z * 8.3) * 0.5 + 0.5;
  float dripFinger = smoothstep(0.38, 0.92, 0.5 + 0.5 * sin(vWorld.x * 16.5 + dripSeed * 4.2) * cos(vWorld.z * 14.2 - dripSeed * 3.1));
  float dripOffset = wallFactor * paintParams.y * dripFinger * 0.045;
  vec2 sampleUv = clamp(atlasUv + vec2(0.0, dripOffset), vec2(0.0), vec2(1.0));

  // Smooth C2 cubic B-spline coverage + wetness reconstruction, paired with discrete nearest team ID lookup.
  vec4 smoothSample = samplePaintBSpline(sampleUv, texSize);
  vec4 discreteSample = texture(paintAtlas, (floor(sampleUv * texSize) + 0.5) * invSize);

  float cov = smoothSample.a;
  float covL = samplePaintBSpline(clamp(sampleUv - vec2(invSize.x, 0.0), vec2(0.0), vec2(1.0)), texSize).a;
  float covR = samplePaintBSpline(clamp(sampleUv + vec2(invSize.x, 0.0), vec2(0.0), vec2(1.0)), texSize).a;
  float covD = samplePaintBSpline(clamp(sampleUv - vec2(0.0, invSize.y), vec2(0.0), vec2(1.0)), texSize).a;
  float covU = samplePaintBSpline(clamp(sampleUv + vec2(0.0, invSize.y), vec2(0.0), vec2(1.0)), texSize).a;

  float fw = fwidth(cov) * 0.75 + 0.015;
  float paintMask = smoothstep(0.34 - fw, 0.42 + fw, cov);
  float wetness = clamp(smoothSample.g, 0.0, 1.0) * paintMask;

  // Raised 3D wet-paint meniscus lip around splat edges (texel B-spline gradient + screen-space ridge).
  float lipBell = paintMask * (1.0 - smoothstep(0.42, 0.88, cov));
  vec2 bsplineGrad = vec2(covR - covL, covU - covD);
  float meniscusScale = paintParams.x * (0.65 + 0.75 * wetness);
  vec3 rip = evalPaintRipples(sampleUv, worldSpan);
  vec2 totalSlope = bsplineGrad * (3.2 * meniscusScale) + rip.xy * (paintMask * (0.45 + 0.85 * wetness));

  float thickness = paintMask * (0.72 + 0.28 * smoothstep(0.38, 0.85, cov)) + lipBell * 0.22 * paintParams.x;
  vec2 screenGrad = vec2(dFdx(thickness), dFdy(thickness));
  vec3 N = normalize(baseN + vec3(-totalSlope.x - screenGrad.x * 2.1 * meniscusScale, 0.0, -totalSlope.y - screenGrad.y * 2.1 * meniscusScale));

  // Team colour lookup from 256x1 palette LUT with organic tone variation.
  float teamByte = floor(discreteSample.r * 255.0 + 0.5);
  vec3 teamColor = a3dSrgbToLin(texture(paletteMap, vec2((teamByte + 0.5) / 256.0, 0.5)).rgb);
  float toneShift = 0.88 + 0.24 * smoothSample.b;
  float lipDarken = 1.0 - 0.14 * lipBell * paintParams.x;
  vec3 paintAlbedo = teamColor * toneShift * lipDarken * (1.0 - 0.10 * wetness);
  vec3 albedo = mix(baseColor, paintAlbedo, paintMask);

  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = max(dot(N, V), 0.001);
  float ndoth = max(dot(N, H), 0.0);

  // Wetness-driven clearcoat specular: fresh liquid mirror (roughness ~0.05) drying into cured satin acrylic (~0.34).
  float coatFactor = mix(0.28, 1.0, wetness) * paintMask;
  float specPower = mix(24.0, mix(52.0, 210.0, wetness), paintMask);
  float specStrength = mix(0.06, mix(0.42, 1.55, wetness), paintMask);
  float clearcoat = pow(ndoth, specPower) * specStrength;
  float lipGlint = pow(ndoth, 96.0) * lipBell * paintParams.x * (0.35 + 0.65 * wetness);
  float rippleGlint = pow(ndoth, 110.0) * rip.z * paintMask * (0.35 + 0.65 * wetness);
  float fresnel = pow(1.0 - ndotv, 4.4) * coatFactor;

  vec3 skyFill = mix(vec3(0.46, 0.54, 0.68), vec3(0.95, 0.98, 1.0), 0.5 * N.y + 0.5);
  vec3 lit = albedo * (skyFill * 0.44 + sunColor * (0.72 * ndotl + 0.14))
    + sunColor * (clearcoat + lipGlint + rippleGlint)
    + skyColor * (fresnel * 0.48);

  outColor = vec4(lit, 1.0);
}`;

export const PAINT_SURFACE_FRAGMENT_WGSL = `${WGSL_MARKER}
${WGSL_POW_HELPERS}
fn samplePaintBSpline(uv: vec2<f32>, texSize: vec2<f32>) -> vec4<f32> {
  let invSize = vec2<f32>(1.0) / max(texSize, vec2<f32>(1.0));
  let coord = uv * texSize - vec2<f32>(0.5);
  let f = fract(coord);
  let base = coord - f;
  let f2 = f * f;
  let f3 = f2 * f;

  let w0 = (-f3 + 3.0 * f2 - 3.0 * f + vec2<f32>(1.0)) / 6.0;
  let w1 = (3.0 * f3 - 6.0 * f2 + vec2<f32>(4.0)) / 6.0;
  let w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + vec2<f32>(1.0)) / 6.0;
  let w3 = f3 / 6.0;

  let g0 = w0 + w1;
  let g1 = w2 + w3;
  let h0 = (base - vec2<f32>(0.5) + w1 / max(g0, vec2<f32>(1e-5))) * invSize;
  let h1 = (base + vec2<f32>(1.5) + w3 / max(g1, vec2<f32>(1e-5))) * invSize;

  let t00 = textureSample(u_paintAtlasTexture, u_paintAtlasSampler, vec2<f32>(h0.x, h0.y));
  let t10 = textureSample(u_paintAtlasTexture, u_paintAtlasSampler, vec2<f32>(h1.x, h0.y));
  let t01 = textureSample(u_paintAtlasTexture, u_paintAtlasSampler, vec2<f32>(h0.x, h1.y));
  let t11 = textureSample(u_paintAtlasTexture, u_paintAtlasSampler, vec2<f32>(h1.x, h1.y));
  return mix(mix(t11, t01, g0.x), mix(t10, t00, g0.x), g0.y);
}

fn evalPaintRipples(uv: vec2<f32>, worldSpan: vec2<f32>) -> vec3<f32> {
  var slope = vec2<f32>(0.0);
  var shimmer = 0.0;
  let maxSpan = max(worldSpan.x, worldSpan.y);
  for (var i: i32 = 0; i < 24; i = i + 1) {
    let slotU = (f32(i) + 0.5) / 24.0;
    let slot = textureSampleLevel(u_rippleMapTexture, u_rippleMapSampler, vec2<f32>(slotU, 0.5), 0.0);
    if (slot.z <= 0.002 || slot.w <= 0.002) { continue; }
    let ageNorm = clamp((slot.z * 255.0 - 1.0) / 253.0, 0.0, 1.0);
    let maxR = slot.w * maxSpan;
    let rel = (uv - slot.xy) * worldSpan;
    let dist = length(rel);
    let front = maxR * (0.14 + 0.86 * sqrt(ageNorm));
    let bandW = max(0.14, maxR * (0.16 + 0.12 * ageNorm));
    let x = (dist - front) / bandW;
    let env = exp(-x * x);
    let decay = (1.0 - ageNorm) * (1.0 - ageNorm);
    let wave = sin((dist - front) * 18.0 / max(0.35, maxR) - ageNorm * 9.0);
    let dir = rel / max(dist, 0.015);
    slope = slope + dir * (wave * env * decay * 0.65);
    shimmer = shimmer + env * decay * (0.5 + 0.5 * cos(x * 3.14159));
  }
  return vec3<f32>(slope, clamp(shimmer, 0.0, 1.0));
}

@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let worldSpan = max(aura.u_paintBounds.zw, vec2<f32>(0.001));
  let atlasUv = clamp((vWorld.xz - aura.u_paintBounds.xy) / worldSpan, vec2<f32>(0.0), vec2<f32>(1.0));
  let texSize = max(aura.u_atlasSize, vec2<f32>(8.0));
  let invSize = vec2<f32>(1.0) / texSize;

  let baseN = normalize(vNormal);
  let wallFactor = clamp(1.0 - abs(baseN.y), 0.0, 1.0);
  let dripSeed = sin(vWorld.x * 9.7 + vWorld.z * 8.3) * 0.5 + 0.5;
  let dripFinger = smoothstep(0.38, 0.92, 0.5 + 0.5 * sin(vWorld.x * 16.5 + dripSeed * 4.2) * cos(vWorld.z * 14.2 - dripSeed * 3.1));
  let dripOffset = wallFactor * aura.u_paintParams.y * dripFinger * 0.045;
  let sampleUv = clamp(atlasUv + vec2<f32>(0.0, dripOffset), vec2<f32>(0.0), vec2<f32>(1.0));

  let smoothSample = samplePaintBSpline(sampleUv, texSize);
  let discreteSample = textureSample(u_paintAtlasTexture, u_paintAtlasSampler, (floor(sampleUv * texSize) + vec2<f32>(0.5)) * invSize);

  let cov = smoothSample.a;
  let covL = samplePaintBSpline(clamp(sampleUv - vec2<f32>(invSize.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), texSize).a;
  let covR = samplePaintBSpline(clamp(sampleUv + vec2<f32>(invSize.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), texSize).a;
  let covD = samplePaintBSpline(clamp(sampleUv - vec2<f32>(0.0, invSize.y), vec2<f32>(0.0), vec2<f32>(1.0)), texSize).a;
  let covU = samplePaintBSpline(clamp(sampleUv + vec2<f32>(0.0, invSize.y), vec2<f32>(0.0), vec2<f32>(1.0)), texSize).a;

  let fw = fwidth(cov) * 0.75 + 0.015;
  let paintMask = smoothstep(0.34 - fw, 0.42 + fw, cov);
  let wetness = clamp(smoothSample.g, 0.0, 1.0) * paintMask;

  let lipBell = paintMask * (1.0 - smoothstep(0.42, 0.88, cov));
  let bsplineGrad = vec2<f32>(covR - covL, covU - covD);
  let meniscusScale = aura.u_paintParams.x * (0.65 + 0.75 * wetness);
  let rip = evalPaintRipples(sampleUv, worldSpan);
  let totalSlope = bsplineGrad * (3.2 * meniscusScale) + rip.xy * (paintMask * (0.45 + 0.85 * wetness));

  let thickness = paintMask * (0.72 + 0.28 * smoothstep(0.38, 0.85, cov)) + lipBell * 0.22 * aura.u_paintParams.x;
  let screenGrad = vec2<f32>(dpdx(thickness), dpdy(thickness));
  let N = normalize(baseN + vec3<f32>(-totalSlope.x - screenGrad.x * 2.1 * meniscusScale, 0.0, -totalSlope.y - screenGrad.y * 2.1 * meniscusScale));

  let teamByte = floor(discreteSample.r * 255.0 + 0.5);
  let teamColor = a3dSrgbToLin(textureSampleLevel(u_paletteMapTexture, u_paletteMapSampler, vec2<f32>((teamByte + 0.5) / 256.0, 0.5), 0.0).rgb);
  let toneShift = 0.88 + 0.24 * smoothSample.b;
  let lipDarken = 1.0 - 0.14 * lipBell * aura.u_paintParams.x;
  let paintAlbedo = teamColor * toneShift * lipDarken * (1.0 - 0.10 * wetness);
  let albedo = mix(aura.u_baseColor, paintAlbedo, paintMask);

  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);
  let H = normalize(L + V);
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = max(dot(N, V), 0.001);
  let ndoth = max(dot(N, H), 0.0);

  let coatFactor = mix(0.28, 1.0, wetness) * paintMask;
  let specPower = mix(24.0, mix(52.0, 210.0, wetness), paintMask);
  let specStrength = mix(0.06, mix(0.42, 1.55, wetness), paintMask);
  let clearcoat = a3dPow(ndoth, specPower) * specStrength;
  let lipGlint = a3dPow(ndoth, 96.0) * lipBell * aura.u_paintParams.x * (0.35 + 0.65 * wetness);
  let rippleGlint = a3dPow(ndoth, 110.0) * rip.z * paintMask * (0.35 + 0.65 * wetness);
  let fresnel = a3dPow(1.0 - ndotv, 4.4) * coatFactor;

  let skyFill = mix(vec3<f32>(0.46, 0.54, 0.68), vec3<f32>(0.95, 0.98, 1.0), 0.5 * N.y + 0.5);
  let lit = albedo * (skyFill * 0.44 + aura.u_sunColor * (0.72 * ndotl + 0.14))
    + aura.u_sunColor * (clearcoat + lipGlint + rippleGlint)
    + aura.u_skyColor * (fresnel * 0.48);

  return vec4<f32>(lit, 1.0);
}`;

export interface PaintSurfaceShaderOptions {
  readonly paintAtlas: unknown;
  readonly paletteMap: unknown;
  readonly rippleMap: unknown;
  readonly field: PaintSurfaceField;
  readonly baseColor?: TrailRgb;
  readonly sunDir?: TrailRgb;
  readonly sunColor?: TrailRgb;
  readonly skyColor?: TrailRgb;
}

export function createPaintSurfaceShaderSpec(options: PaintSurfaceShaderOptions): DualTrailMaterialSpec {
  const { field } = options;
  const minX = field.originX - field.width * 0.5;
  const minZ = field.originZ - field.depth * 0.5;
  return {
    glsl: { vertex: PAINT_SURFACE_VERTEX_GLSL, fragment: PAINT_SURFACE_FRAGMENT_GLSL },
    wgsl: { vertex: PAINT_SURFACE_VERTEX_WGSL, fragment: PAINT_SURFACE_FRAGMENT_WGSL },
    uniforms: {
      paintAtlas: { type: "texture2d", value: options.paintAtlas },
      paletteMap: { type: "texture2d", value: options.paletteMap },
      rippleMap: { type: "texture2d", value: options.rippleMap },
      paintBounds: { type: "vec4", value: [minX, minZ, field.width, field.depth] },
      atlasSize: { type: "vec2", value: [field.resolutionX, field.resolutionZ] },
      paintParams: { type: "vec2", value: [field.meniscusLip, field.wallDripStrength] },
      baseColor: { type: "color3", value: [...(options.baseColor ?? [0.88, 0.86, 0.82])] },
      sunDir: { type: "vec3", value: [...(options.sunDir ?? [0.45, 0.82, 0.35])] },
      sunColor: { type: "color3", value: [...(options.sunColor ?? [1.0, 0.96, 0.88])] },
      skyColor: { type: "color3", value: [...(options.skyColor ?? [0.64, 0.82, 1.0])] }
    }
  };
}

// ============================================================================
// 2. DeformableGroundField (MIT Noniv/snowflow_demo)
// ============================================================================

export type DeformableGroundMode = "snow" | "sand" | "mud";

export interface DeformableGroundFieldOptions {
  readonly mode?: DeformableGroundMode;
  /** Toroidal world-space span in metres (`uv = fract(worldXZ / span)`, default `48`). */
  readonly span?: number;
  /** Square toroidal buffer resolution in texels (default `256`). */
  readonly resolution?: number;
  /** Wind infill & relaxation rate per second (defaults by mode: snow 0.015, sand 0.045, mud 0.004). */
  readonly windInfill?: number;
  /** Micro-crystal snow sparkle / quartz grain glint strength `[0..2]` (defaults by mode). */
  readonly sparkle?: number;
  /** Maximum cavity depression depth in metres (default `0.24`). */
  readonly maxDepth?: number;
  /** Maximum raised shoulder berm height in metres (default `0.16`). */
  readonly bermHeight?: number;
  /** Anisotropic wind / slump direction azimuth in degrees (default `35`). */
  readonly windDirectionDeg?: number;
}

export interface DeformableGroundSample {
  readonly depression: number;
  readonly berm: number;
  readonly compression: number;
  readonly glaze: number;
  /** Net vertical displacement in metres (`berm * bermHeight - depression * maxDepth`). */
  readonly netDisplacement: number;
}

const DEFAULT_WIND_INFILL: Readonly<Record<DeformableGroundMode, number>> = {
  snow: 0.015,
  sand: 0.045,
  mud: 0.004
};

const DEFAULT_SPARKLE: Readonly<Record<DeformableGroundMode, number>> = {
  snow: 0.88,
  sand: 0.34,
  mud: 0.08
};

const MODE_SLUMP_RATE: Readonly<Record<DeformableGroundMode, number>> = {
  snow: 0.32,
  sand: 0.85,
  mud: 0.14
};

export class DeformableGroundField {
  readonly mode: DeformableGroundMode;
  readonly span: number;
  readonly resolution: number;
  readonly windInfill: number;
  readonly sparkle: number;
  readonly maxDepth: number;
  readonly bermHeight: number;
  readonly windDirX: number;
  readonly windDirZ: number;

  /** RGBA8 toroidal upload buffer (`R=depression`, `G=berm`, `B=compression`, `A=glaze`). */
  readonly pixels: Uint8Array;
  /** Float32 toroidal backing buffer (`R=depression`, `G=berm`, `B=compression`, `A=glaze` in `[0..1]`). */
  readonly floatPixels: Float32Array;

  private scratchPixels: Float32Array | null = null;
  private focusCellX = 0;
  private focusCellZ = 0;
  private focusInitialized = false;
  private hasActiveDeformation = false;
  private _dirty = true;
  private _revision = 0;

  constructor(options: DeformableGroundFieldOptions = {}) {
    const mode = options.mode ?? "snow";
    if (mode !== "snow" && mode !== "sand" && mode !== "mud") {
      throw new RangeError(`DeformableGroundField: invalid mode "${String(mode)}"`);
    }
    const span = options.span ?? 48;
    if (!Number.isFinite(span) || span <= 0) {
      throw new RangeError("DeformableGroundField: span must be a positive finite number");
    }
    const resolution = options.resolution ?? 256;
    if (!Number.isInteger(resolution) || resolution < 16 || resolution > 1024) {
      throw new RangeError("DeformableGroundField: resolution must be an integer in [16, 1024]");
    }
    const windInfill = options.windInfill ?? DEFAULT_WIND_INFILL[mode];
    if (!Number.isFinite(windInfill) || windInfill < 0) {
      throw new RangeError("DeformableGroundField: windInfill must be a non-negative finite number");
    }
    const sparkle = options.sparkle ?? DEFAULT_SPARKLE[mode];
    if (!Number.isFinite(sparkle) || sparkle < 0) {
      throw new RangeError("DeformableGroundField: sparkle must be a non-negative finite number");
    }
    const maxDepth = options.maxDepth ?? 0.24;
    const bermHeight = options.bermHeight ?? 0.16;
    if (!Number.isFinite(maxDepth) || maxDepth <= 0 || !Number.isFinite(bermHeight) || bermHeight < 0) {
      throw new RangeError("DeformableGroundField: maxDepth must be positive and bermHeight non-negative");
    }

    const windRad = ((options.windDirectionDeg ?? 35) * Math.PI) / 180;
    this.mode = mode;
    this.span = span;
    this.resolution = resolution;
    this.windInfill = windInfill;
    this.sparkle = sparkle;
    this.maxDepth = maxDepth;
    this.bermHeight = bermHeight;
    this.windDirX = Math.cos(windRad);
    this.windDirZ = Math.sin(windRad);

    const texelCount = resolution * resolution;
    this.pixels = new Uint8Array(texelCount * 4);
    this.floatPixels = new Float32Array(texelCount * 4);
  }

  get dirty(): boolean {
    return this._dirty;
  }

  get revision(): number {
    return this._revision;
  }

  get focusWorldX(): number {
    return (this.focusCellX * this.span) / this.resolution;
  }

  get focusWorldZ(): number {
    return (this.focusCellZ * this.span) / this.resolution;
  }

  /** Toroidal UV `fract(worldXZ / span)` strictly in `[0, 1)`. */
  worldToToroidalUv(x: number, z: number): readonly [number, number] {
    return [fractPositive(x / this.span), fractPositive(z / this.span)];
  }

  /**
   * Advances the active toroidal window around `(focusX, focusZ)` with zero buffer copy,
   * clearing only newly entered border strips so old tracks never ghost across the wrap seam.
   */
  recenter(focusX: number, focusZ: number): void {
    if (!Number.isFinite(focusX) || !Number.isFinite(focusZ)) return;
    const cellX = Math.floor((focusX / this.span) * this.resolution);
    const cellZ = Math.floor((focusZ / this.span) * this.resolution);

    if (!this.focusInitialized) {
      this.focusCellX = cellX;
      this.focusCellZ = cellZ;
      this.focusInitialized = true;
      return;
    }

    const dx = cellX - this.focusCellX;
    const dz = cellZ - this.focusCellZ;
    if (dx === 0 && dz === 0) return;

    const res = this.resolution;
    if (Math.abs(dx) >= res || Math.abs(dz) >= res) {
      this.clear();
      this.focusCellX = cellX;
      this.focusCellZ = cellZ;
      this.focusInitialized = true;
      return;
    }

    const half = res >> 1;
    // Clear newly entered columns along the leading X edge.
    if (dx !== 0) {
      const step = dx > 0 ? 1 : -1;
      const count = Math.abs(dx);
      const startWorldCol = dx > 0 ? this.focusCellX + half : this.focusCellX - half - 1;
      for (let k = 0; k < count; k += 1) {
        const col = wrapIndex(startWorldCol + k * step, res);
        this.clearColumn(col);
      }
    }
    // Clear newly entered rows along the leading Z edge.
    if (dz !== 0) {
      const step = dz > 0 ? 1 : -1;
      const count = Math.abs(dz);
      const startWorldRow = dz > 0 ? this.focusCellZ + half : this.focusCellZ - half - 1;
      for (let k = 0; k < count; k += 1) {
        const row = wrapIndex(startWorldRow + k * step, res);
        this.clearRow(row);
      }
    }

    this.focusCellX = cellX;
    this.focusCellZ = cellZ;
    this._dirty = true;
    this._revision += 1;
  }

  /**
   * Stamps a depression + displaced perimeter berm + compression + ice/wet glaze footprint
   * at world `(x, z)` using toroidal wraparound addressing.
   */
  stampFootprint(x: number, z: number, radius: number, depth = 0.72, headingRad = 0): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius) || radius <= 0) return;
    const clampedDepth = clamp01(Number.isFinite(depth) ? depth : 0.72);
    if (clampedDepth <= 0) return;

    const res = this.resolution;
    const cellSize = this.span / res;
    const outerRadius = radius * 1.65;
    const cellSpan = Math.min(res >> 1, Math.ceil(outerRadius / cellSize) + 1);
    const centerCellX = Math.floor(x / cellSize);
    const centerCellZ = Math.floor(z / cellSize);
    const cosH = Math.cos(headingRad);
    const sinH = Math.sin(headingRad);
    const fp = this.floatPixels;
    const px = this.pixels;
    const glazeScale = this.mode === "mud" ? 0.92 : this.mode === "snow" ? 0.72 : 0.25;

    for (let dzCell = -cellSpan; dzCell <= cellSpan; dzCell += 1) {
      const worldCellZ = centerCellZ + dzCell;
      const wz = (worldCellZ + 0.5) * cellSize;
      const relZ = wz - z;
      const tz = wrapIndex(worldCellZ, res);
      const rowOffset = tz * res;

      for (let dxCell = -cellSpan; dxCell <= cellSpan; dxCell += 1) {
        const worldCellX = centerCellX + dxCell;
        const wx = (worldCellX + 0.5) * cellSize;
        const relX = wx - x;

        // Slightly elongated footprint oval aligned with headingRad.
        const localAlong = relX * cosH + relZ * sinH;
        const localAcross = -relX * sinH + relZ * cosH;
        const dist = Math.hypot(localAlong * 0.85, localAcross * 1.12);
        const normR = dist / radius;
        if (normR >= 1.65) continue;

        const tx = wrapIndex(worldCellX, res);
        const o = (rowOffset + tx) * 4;

        let nextR = fp[o]!;
        let nextG = fp[o + 1]!;
        let nextB = fp[o + 2]!;
        let nextA = fp[o + 3]!;

        if (normR < 1.0) {
          // Smooth bowl depression in the core of the footprint.
          const bowl = Math.cos(normR * Math.PI * 0.5);
          const cavity = bowl * bowl * clampedDepth;
          nextR = Math.max(nextR, cavity);
          nextG = Math.max(0, nextG * (1.0 - cavity * 0.75));
          nextB = Math.max(nextB, clamp01(cavity * 1.12));
          nextA = Math.max(nextA, clamp01(cavity * glazeScale));
        } else {
          // Raised displaced shoulder berm around perimeter [1.0 .. 1.65].
          const ringT = (normR - 1.0) / 0.65;
          const berm = Math.sin(ringT * Math.PI) * clampedDepth * 0.72;
          nextG = clamp01(Math.max(nextG, nextG * 0.45 + berm));
          nextB = clamp01(Math.max(nextB, berm * 0.25));
        }

        fp[o] = nextR;
        fp[o + 1] = nextG;
        fp[o + 2] = nextB;
        fp[o + 3] = nextA;
        px[o] = Math.round(nextR * 255);
        px[o + 1] = Math.round(nextG * 255);
        px[o + 2] = Math.round(nextB * 255);
        px[o + 3] = Math.round(nextA * 255);
      }
    }

    this.hasActiveDeformation = true;
    this._dirty = true;
    this._revision += 1;
  }

  /**
   * Sweeps a continuous tire/ski rut capsule from `(x0, z0)` to `(x1, z1)` with central depression,
   * twin parallel displaced shoulder berms, tread compaction, and pressure-glaze sheen.
   */
  stampTireRut(x0: number, z0: number, x1: number, z1: number, width: number, depth = 0.78): void {
    if (
      !Number.isFinite(x0) || !Number.isFinite(z0) ||
      !Number.isFinite(x1) || !Number.isFinite(z1) ||
      !Number.isFinite(width) || width <= 0
    ) {
      return;
    }
    const clampedDepth = clamp01(Number.isFinite(depth) ? depth : 0.78);
    if (clampedDepth <= 0) return;

    const halfW = width * 0.5;
    const outerReach = halfW * 1.9;
    const segX = x1 - x0;
    const segZ = z1 - z0;
    const segLenSq = segX * segX + segZ * segZ;
    const segLen = Math.sqrt(segLenSq);

    const res = this.resolution;
    const cellSize = this.span / res;
    const minWorldX = Math.min(x0, x1) - outerReach;
    const maxWorldX = Math.max(x0, x1) + outerReach;
    const minWorldZ = Math.min(z0, z1) - outerReach;
    const maxWorldZ = Math.max(z0, z1) + outerReach;

    const minCellX = Math.floor(minWorldX / cellSize);
    const maxCellX = Math.ceil(maxWorldX / cellSize);
    const minCellZ = Math.floor(minWorldZ / cellSize);
    const maxCellZ = Math.ceil(maxWorldZ / cellSize);

    // Guard against huge teleport sweeps blowing out frame cost.
    if (maxCellX - minCellX > res * 2 || maxCellZ - minCellZ > res * 2) {
      this.stampFootprint(x1, z1, halfW, clampedDepth);
      return;
    }

    const fp = this.floatPixels;
    const px = this.pixels;
    const glazeScale = this.mode === "mud" ? 0.95 : this.mode === "snow" ? 0.78 : 0.22;

    for (let worldCellZ = minCellZ; worldCellZ <= maxCellZ; worldCellZ += 1) {
      const wz = (worldCellZ + 0.5) * cellSize;
      const tz = wrapIndex(worldCellZ, res);
      const rowOffset = tz * res;

      for (let worldCellX = minCellX; worldCellX <= maxCellX; worldCellX += 1) {
        const wx = (worldCellX + 0.5) * cellSize;
        const t = segLenSq > 1e-8 ? clamp01(((wx - x0) * segX + (wz - z0) * segZ) / segLenSq) : 0;
        const closestX = x0 + segX * t;
        const closestZ = z0 + segZ * t;
        const dist = Math.hypot(wx - closestX, wz - closestZ);
        const normD = dist / halfW;
        if (normD >= 1.9) continue;

        const tx = wrapIndex(worldCellX, res);
        const o = (rowOffset + tx) * 4;

        let nextR = fp[o]!;
        let nextG = fp[o + 1]!;
        let nextB = fp[o + 2]!;
        let nextA = fp[o + 3]!;

        if (normD < 1.0) {
          // Flat-bottomed tire trough with gentle tread-rib micro-modulation along travel axis.
          const profile = 1.0 - normD * normD * normD;
          const treadWave = segLen > 0.01 ? 0.9 + 0.1 * Math.sin((t * segLen) * 19.0) : 1.0;
          const cavity = clamp01(profile * clampedDepth * treadWave);
          nextR = Math.max(nextR, cavity);
          nextG = Math.max(0, nextG * (1.0 - cavity * 0.85));
          nextB = Math.max(nextB, clamp01(cavity * 1.15));
          nextA = Math.max(nextA, clamp01(cavity * glazeScale));
        } else {
          // Twin displaced shoulder berms on left & right banks [1.0 .. 1.9].
          const shoulderT = (normD - 1.0) / 0.9;
          const berm = Math.sin(shoulderT * Math.PI) * clampedDepth * 0.78;
          nextG = clamp01(Math.max(nextG, nextG * 0.5 + berm));
          nextB = clamp01(Math.max(nextB, berm * 0.22));
        }

        fp[o] = nextR;
        fp[o + 1] = nextG;
        fp[o + 2] = nextB;
        fp[o + 3] = nextA;
        px[o] = Math.round(nextR * 255);
        px[o + 1] = Math.round(nextG * 255);
        px[o + 2] = Math.round(nextB * 255);
        px[o + 3] = Math.round(nextA * 255);
      }
    }

    this.hasActiveDeformation = true;
    this._dirty = true;
    this._revision += 1;
  }

  /**
   * Advances anisotropic gravity slump and directional wind infill over `dt` seconds.
   * Reuses an internal pre-allocated scratch buffer (zero allocations per frame after warmup).
   */
  step(dt: number): void {
    if (!this.hasActiveDeformation || !Number.isFinite(dt) || dt <= 0) return;
    if (this.windInfill <= 0) return;

    const res = this.resolution;
    const fp = this.floatPixels;
    const px = this.pixels;
    if (!this.scratchPixels) {
      this.scratchPixels = new Float32Array(fp.length);
    }
    const scratch = this.scratchPixels;
    scratch.set(fp);

    const infill = Math.min(0.95, this.windInfill * dt);
    const slump = Math.min(0.24, infill * MODE_SLUMP_RATE[this.mode]);
    // Upwind texel offset for anisotropic wind-driven drift fill.
    const upwindDx = Math.round(-this.windDirX);
    const upwindDz = Math.round(-this.windDirZ);
    const mask = res - 1;
    const isPow2 = (res & mask) === 0;
    const wrap = (v: number): number => (isPow2 ? v & mask : wrapIndex(v, res));

    let anyActive = false;
    let byteChanged = false;

    for (let z = 0; z < res; z += 1) {
      const zUp = wrap(z + upwindDz);
      const zDown = wrap(z - upwindDz);
      const row = z * res;
      const rowUp = zUp * res;
      const rowDown = zDown * res;

      for (let x = 0; x < res; x += 1) {
        const o = (row + x) * 4;
        const r = scratch[o]!;
        const g = scratch[o + 1]!;
        const b = scratch[o + 2]!;
        const a = scratch[o + 3]!;
        if (r === 0 && g === 0 && b === 0 && a === 0) continue;

        const xUp = wrap(x + upwindDx);
        const xDown = wrap(x - upwindDx);
        const upwindIdx = (rowUp + xUp) * 4;
        const downwindIdx = (rowDown + xDown) * 4;

        // Wind blows berm mass from upwind shoulder into leeward depression cavity.
        const upwindBerm = scratch[upwindIdx + 1]!;
        const downwindCavity = scratch[downwindIdx]!;
        const windFill = upwindBerm * slump * 0.65 + infill * 0.85;
        const bermLoss = downwindCavity * slump * 0.55 + infill * 0.72;

        const nextR = Math.max(0, r * (1.0 - infill * 0.6) - windFill * r);
        const nextG = Math.max(0, g * (1.0 - infill * 0.5) - bermLoss * g);
        const nextB = Math.max(0, b * (1.0 - infill * 0.55));
        const nextA = Math.max(0, a * (1.0 - infill * 0.65));

        const cleanR = nextR < 1e-4 ? 0 : nextR;
        const cleanG = nextG < 1e-4 ? 0 : nextG;
        const cleanB = nextB < 1e-4 ? 0 : nextB;
        const cleanA = nextA < 1e-4 ? 0 : nextA;

        fp[o] = cleanR;
        fp[o + 1] = cleanG;
        fp[o + 2] = cleanB;
        fp[o + 3] = cleanA;

        if (cleanR > 0 || cleanG > 0 || cleanB > 0 || cleanA > 0) anyActive = true;

        const bR = Math.round(cleanR * 255);
        const bG = Math.round(cleanG * 255);
        const bB = Math.round(cleanB * 255);
        const bA = Math.round(cleanA * 255);
        if (px[o] !== bR || px[o + 1] !== bG || px[o + 2] !== bB || px[o + 3] !== bA) {
          px[o] = bR;
          px[o + 1] = bG;
          px[o + 2] = bB;
          px[o + 3] = bA;
          byteChanged = true;
        }
      }
    }

    this.hasActiveDeformation = anyActive;
    if (byteChanged) {
      this._dirty = true;
      this._revision += 1;
    }
  }

  /** Samples the toroidal field at world `(x, z)` and returns channels + net vertical displacement (m). */
  sampleAt(x: number, z: number): DeformableGroundSample {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return { depression: 0, berm: 0, compression: 0, glaze: 0, netDisplacement: 0 };
    }
    const [u, v] = this.worldToToroidalUv(x, z);
    const tx = Math.min(this.resolution - 1, Math.floor(u * this.resolution));
    const tz = Math.min(this.resolution - 1, Math.floor(v * this.resolution));
    const o = (tz * this.resolution + tx) * 4;
    const depression = this.floatPixels[o]!;
    const berm = this.floatPixels[o + 1]!;
    const compression = this.floatPixels[o + 2]!;
    const glaze = this.floatPixels[o + 3]!;
    return {
      depression,
      berm,
      compression,
      glaze,
      netDisplacement: berm * this.bermHeight - depression * this.maxDepth
    };
  }

  clear(): void {
    this.pixels.fill(0);
    this.floatPixels.fill(0);
    this.hasActiveDeformation = false;
    this._dirty = true;
    this._revision += 1;
  }

  consumeDirty(): boolean {
    const wasDirty = this._dirty;
    this._dirty = false;
    return wasDirty;
  }

  private clearColumn(col: number): void {
    const res = this.resolution;
    const fp = this.floatPixels;
    const px = this.pixels;
    for (let z = 0; z < res; z += 1) {
      const o = (z * res + col) * 4;
      fp[o] = 0; fp[o + 1] = 0; fp[o + 2] = 0; fp[o + 3] = 0;
      px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 0;
    }
  }

  private clearRow(row: number): void {
    const res = this.resolution;
    const start = row * res * 4;
    const end = start + res * 4;
    this.floatPixels.fill(0, start, end);
    this.pixels.fill(0, start, end);
  }
}

// ---------------------------------------------------------------------------
// DeformableGroundField Dual GLSL 300 es + WGSL Shaders (Toroidal Displacement + Snow Sparkle / Sand Dunes / Mud Glaze)
// ---------------------------------------------------------------------------

export const DEFORMABLE_GROUND_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  float span = max(groundParams.x, 0.001);
  vec2 toroidalUv = fract(worldPos.xz / span);
  vec4 deform = textureLod(trailMap, toroidalUv, 0.0);
  float disp = deform.g * groundParams.z - deform.r * groundParams.y;
  vec3 worldN = normalize(normalMatrix * normal);
  worldPos.xyz += worldN * disp;
  vWorld = worldPos.xyz;
  vNormal = worldN;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}`;

export const DEFORMABLE_GROUND_VERTEX_WGSL = `${WGSL_MARKER}
${WGSL_CLIP_HELPERS}
struct DeformGroundVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> DeformGroundVarying {
  var out: DeformGroundVarying;
  out.vUv = a_uv;
  var worldPos = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let span = max(aura.u_groundParams.x, 0.001);
  let toroidalUv = fract(worldPos.xz / span);
  let deform = textureSampleLevel(u_trailMapTexture, u_trailMapSampler, toroidalUv, 0.0);
  let disp = deform.g * aura.u_groundParams.z - deform.r * aura.u_groundParams.y;
  let worldN = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  worldPos = vec4<f32>(worldPos.xyz + worldN * disp, 1.0);
  out.vWorld = worldPos.xyz;
  out.vNormal = worldN;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * worldPos);
  return out;
}`;

export const DEFORMABLE_GROUND_FRAGMENT_GLSL = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float span = max(groundParams.x, 0.001);
  float maxDepth = groundParams.y;
  float bermHeight = groundParams.z;
  float texelStep = 1.0 / max(groundParams.w, 16.0);
  float mode = surfaceStyle.x;      // 0 = snow, 1 = sand, 2 = mud
  float sparkleAmt = surfaceStyle.y;
  vec2 windDir = normalize(surfaceStyle.zw + vec2(1e-5, 0.0));

  vec2 uvT = fract(vWorld.xz / span);
  vec4 center = texture(trailMap, uvT);
  vec4 sL = texture(trailMap, fract(uvT - vec2(texelStep, 0.0)));
  vec4 sR = texture(trailMap, fract(uvT + vec2(texelStep, 0.0)));
  vec4 sD = texture(trailMap, fract(uvT - vec2(0.0, texelStep)));
  vec4 sU = texture(trailMap, fract(uvT + vec2(0.0, texelStep)));

  float hL = sL.g * bermHeight - sL.r * maxDepth;
  float hR = sR.g * bermHeight - sR.r * maxDepth;
  float hD = sD.g * bermHeight - sD.r * maxDepth;
  float hU = sU.g * bermHeight - sU.r * maxDepth;
  float cellMeters = max(span * texelStep, 0.01);
  vec2 slope = vec2((hR - hL) / (2.0 * cellMeters), (hU - hD) / (2.0 * cellMeters));

  // Aeolian wind-rippled sand dune micro-normal bands when mode == 1 (sand).
  float isSand = smoothstep(0.4, 0.6, mode) * (1.0 - smoothstep(1.4, 1.6, mode));
  float isMud = smoothstep(1.4, 1.6, mode);
  float isSnow = 1.0 - smoothstep(0.4, 0.6, mode);

  float duneCoord = dot(vWorld.xz, windDir) * 7.5 + sin(dot(vWorld.xz, vec2(-windDir.y, windDir.x)) * 1.4) * 1.6;
  float duneGrad = cos(duneCoord) * 0.16 * isSand * (1.0 - 0.85 * center.r);
  slope += windDir * duneGrad;

  vec3 N = normalize(vNormal + vec3(-slope.x * 2.2, 0.0, -slope.y * 2.2));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = max(dot(N, V), 0.001);
  float ndoth = max(dot(N, H), 0.0);

  // Mode-specific base + compressed cavity tinting.
  vec3 snowBase = mix(vec3(0.92, 0.96, 1.0), vec3(0.58, 0.72, 0.92), clamp(center.b * 0.85 + center.r * 0.35, 0.0, 1.0));
  snowBase += vec3(0.05, 0.05, 0.06) * center.g;
  vec3 sandBase = mix(vec3(0.84, 0.70, 0.46), vec3(0.54, 0.38, 0.22), clamp(center.b * 0.82 + center.r * 0.32, 0.0, 1.0));
  sandBase += vec3(0.06, 0.04, 0.02) * center.g;
  vec3 mudBase = mix(vec3(0.28, 0.20, 0.14), vec3(0.10, 0.07, 0.05), clamp(center.b * 0.9 + center.a * 0.4, 0.0, 1.0));
  vec3 albedo = snowBase * isSnow + sandBase * isSand + mudBase * isMud;

  // View-dependent snow micro-crystal sparkle & dry quartz sand glint.
  vec2 cell = floor(vWorld.xz * mix(46.0, 34.0, isSand));
  vec3 facet = normalize(vec3(hash21(cell) - 0.5, 0.65 + 0.35 * hash21(cell + 19.3), hash21(cell + 7.1) - 0.5));
  float microGlint = pow(max(dot(facet, H), 0.0), mix(92.0, 48.0, isSand));
  float sparkleMask = step(0.82, hash21(cell + 41.7)) * (1.0 - 0.65 * center.b);
  float sparkle = microGlint * sparkleMask * sparkleAmt * (isSnow * 1.4 + isSand * 0.75 + isMud * 0.12);

  // Pressure-melted ice glaze (snow) or glossy wet puddle sheen (mud).
  float glaze = clamp(center.a, 0.0, 1.0);
  float specPow = mix(mix(28.0, 140.0, glaze), 180.0, isMud * glaze);
  float specAmp = mix(0.08, 0.95, glaze * (isSnow * 0.75 + isSand * 0.2 + isMud * 1.15));
  float spec = pow(ndoth, specPow) * specAmp;
  float fresnel = pow(1.0 - ndotv, 4.0) * glaze * (isSnow * 0.32 + isMud * 0.58 + isSand * 0.08);

  vec3 skyFill = mix(vec3(0.42, 0.54, 0.76), vec3(0.92, 0.96, 1.0), 0.5 * N.y + 0.5);
  vec3 lit = albedo * (skyFill * 0.44 + sunColor * (0.76 * ndotl + 0.12))
    + sunColor * (spec + sparkle)
    + skyColor * fresnel;

  outColor = vec4(lit, 1.0);
}`;

export const DEFORMABLE_GROUND_FRAGMENT_WGSL = `${WGSL_MARKER}
${WGSL_POW_HELPERS}
fn hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, vec3<f32>(p3.y, p3.z, p3.x) + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}

@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let span = max(aura.u_groundParams.x, 0.001);
  let maxDepth = aura.u_groundParams.y;
  let bermHeight = aura.u_groundParams.z;
  let texelStep = 1.0 / max(aura.u_groundParams.w, 16.0);
  let mode = aura.u_surfaceStyle.x;
  let sparkleAmt = aura.u_surfaceStyle.y;
  let windDir = normalize(aura.u_surfaceStyle.zw + vec2<f32>(1e-5, 0.0));

  let uvT = fract(vWorld.xz / span);
  let center = textureSampleLevel(u_trailMapTexture, u_trailMapSampler, uvT, 0.0);
  let sL = textureSampleLevel(u_trailMapTexture, u_trailMapSampler, fract(uvT - vec2<f32>(texelStep, 0.0)), 0.0);
  let sR = textureSampleLevel(u_trailMapTexture, u_trailMapSampler, fract(uvT + vec2<f32>(texelStep, 0.0)), 0.0);
  let sD = textureSampleLevel(u_trailMapTexture, u_trailMapSampler, fract(uvT - vec2<f32>(0.0, texelStep)), 0.0);
  let sU = textureSampleLevel(u_trailMapTexture, u_trailMapSampler, fract(uvT + vec2<f32>(0.0, texelStep)), 0.0);

  let hL = sL.g * bermHeight - sL.r * maxDepth;
  let hR = sR.g * bermHeight - sR.r * maxDepth;
  let hD = sD.g * bermHeight - sD.r * maxDepth;
  let hU = sU.g * bermHeight - sU.r * maxDepth;
  let cellMeters = max(span * texelStep, 0.01);
  var slope = vec2<f32>((hR - hL) / (2.0 * cellMeters), (hU - hD) / (2.0 * cellMeters));

  let isSand = smoothstep(0.4, 0.6, mode) * (1.0 - smoothstep(1.4, 1.6, mode));
  let isMud = smoothstep(1.4, 1.6, mode);
  let isSnow = 1.0 - smoothstep(0.4, 0.6, mode);

  let duneCoord = dot(vWorld.xz, windDir) * 7.5 + sin(dot(vWorld.xz, vec2<f32>(-windDir.y, windDir.x)) * 1.4) * 1.6;
  let duneGrad = cos(duneCoord) * 0.16 * isSand * (1.0 - 0.85 * center.r);
  slope = slope + windDir * duneGrad;

  let N = normalize(vNormal + vec3<f32>(-slope.x * 2.2, 0.0, -slope.y * 2.2));
  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);
  let H = normalize(L + V);
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = max(dot(N, V), 0.001);
  let ndoth = max(dot(N, H), 0.0);

  let snowBase = mix(vec3<f32>(0.92, 0.96, 1.0), vec3<f32>(0.58, 0.72, 0.92), clamp(center.b * 0.85 + center.r * 0.35, 0.0, 1.0))
    + vec3<f32>(0.05, 0.05, 0.06) * center.g;
  let sandBase = mix(vec3<f32>(0.84, 0.70, 0.46), vec3<f32>(0.54, 0.38, 0.22), clamp(center.b * 0.82 + center.r * 0.32, 0.0, 1.0))
    + vec3<f32>(0.06, 0.04, 0.02) * center.g;
  let mudBase = mix(vec3<f32>(0.28, 0.20, 0.14), vec3<f32>(0.10, 0.07, 0.05), clamp(center.b * 0.9 + center.a * 0.4, 0.0, 1.0));
  let albedo = snowBase * isSnow + sandBase * isSand + mudBase * isMud;

  let cell = floor(vWorld.xz * mix(46.0, 34.0, isSand));
  let facet = normalize(vec3<f32>(hash21(cell) - 0.5, 0.65 + 0.35 * hash21(cell + vec2<f32>(19.3)), hash21(cell + vec2<f32>(7.1)) - 0.5));
  let microGlint = a3dPow(max(dot(facet, H), 0.0), mix(92.0, 48.0, isSand));
  let sparkleMask = step(0.82, hash21(cell + vec2<f32>(41.7))) * (1.0 - 0.65 * center.b);
  let sparkle = microGlint * sparkleMask * sparkleAmt * (isSnow * 1.4 + isSand * 0.75 + isMud * 0.12);

  let glaze = clamp(center.a, 0.0, 1.0);
  let specPow = mix(mix(28.0, 140.0, glaze), 180.0, isMud * glaze);
  let specAmp = mix(0.08, 0.95, glaze * (isSnow * 0.75 + isSand * 0.2 + isMud * 1.15));
  let spec = a3dPow(ndoth, specPow) * specAmp;
  let fresnel = a3dPow(1.0 - ndotv, 4.0) * glaze * (isSnow * 0.32 + isMud * 0.58 + isSand * 0.08);

  let skyFill = mix(vec3<f32>(0.42, 0.54, 0.76), vec3<f32>(0.92, 0.96, 1.0), 0.5 * N.y + 0.5);
  let lit = albedo * (skyFill * 0.44 + aura.u_sunColor * (0.76 * ndotl + 0.12))
    + aura.u_sunColor * (spec + sparkle)
    + aura.u_skyColor * fresnel;

  return vec4<f32>(lit, 1.0);
}`;

export interface DeformableGroundShaderOptions {
  readonly trailMap: unknown;
  readonly field: DeformableGroundField;
  readonly sunDir?: TrailRgb;
  readonly sunColor?: TrailRgb;
  readonly skyColor?: TrailRgb;
}

export function createDeformableGroundShaderSpec(options: DeformableGroundShaderOptions): DualTrailMaterialSpec {
  const { field } = options;
  const modeIndex = field.mode === "snow" ? 0 : field.mode === "sand" ? 1 : 2;
  return {
    glsl: { vertex: DEFORMABLE_GROUND_VERTEX_GLSL, fragment: DEFORMABLE_GROUND_FRAGMENT_GLSL },
    wgsl: { vertex: DEFORMABLE_GROUND_VERTEX_WGSL, fragment: DEFORMABLE_GROUND_FRAGMENT_WGSL },
    uniforms: {
      trailMap: { type: "texture2d", value: options.trailMap },
      groundParams: { type: "vec4", value: [field.span, field.maxDepth, field.bermHeight, field.resolution] },
      surfaceStyle: { type: "vec4", value: [modeIndex, field.sparkle, field.windDirX, field.windDirZ] },
      sunDir: { type: "vec3", value: [...(options.sunDir ?? [0.42, 0.78, 0.46])] },
      sunColor: { type: "color3", value: [...(options.sunColor ?? [1.0, 0.96, 0.89])] },
      skyColor: { type: "color3", value: [...(options.skyColor ?? [0.62, 0.80, 1.0])] }
    }
  };
}

// ============================================================================
// 3. TireTrailRibbonBuffer (MIT patch/car)
// ============================================================================

export type TireTrailSurface = "tarmac" | "gravel" | "grass" | "sand" | "snow";
export type TireEmissionKind = "smoke" | "dust" | "mud" | "sand-spray" | "snow-roost";

export interface TireEmissionProfile {
  readonly particleKind: TireEmissionKind;
  readonly color: TrailRgb;
  readonly secondaryColor: TrailRgb;
  readonly ratePerSlip: number;
  readonly speedScale: number;
  readonly sizeRange: readonly [number, number];
  readonly lifetimeSeconds: number;
  readonly drag: number;
  readonly gravity: number;
}

export interface TireSurfaceStyle {
  readonly color: TrailRgb;
  readonly baseOpacity: number;
  readonly treadContrast: number;
  readonly roughness: number;
  readonly widthScale: number;
  readonly emission: TireEmissionProfile;
}

export const TIRE_SURFACE_STYLES: Readonly<Record<TireTrailSurface, TireSurfaceStyle>> = {
  tarmac: {
    color: [0.06, 0.06, 0.07],
    baseOpacity: 0.84,
    treadContrast: 0.55,
    roughness: 0.52,
    widthScale: 1.0,
    emission: {
      particleKind: "smoke",
      color: [0.78, 0.80, 0.84],
      secondaryColor: [0.56, 0.58, 0.62],
      ratePerSlip: 34,
      speedScale: 0.35,
      sizeRange: [0.22, 0.72],
      lifetimeSeconds: 1.1,
      drag: 1.8,
      gravity: 0.45
    }
  },
  gravel: {
    color: [0.34, 0.30, 0.25],
    baseOpacity: 0.72,
    treadContrast: 0.42,
    roughness: 0.88,
    widthScale: 1.15,
    emission: {
      particleKind: "dust",
      color: [0.68, 0.62, 0.52],
      secondaryColor: [0.46, 0.41, 0.34],
      ratePerSlip: 42,
      speedScale: 0.52,
      sizeRange: [0.18, 0.64],
      lifetimeSeconds: 0.95,
      drag: 1.4,
      gravity: -2.4
    }
  },
  grass: {
    color: [0.18, 0.16, 0.09],
    baseOpacity: 0.76,
    treadContrast: 0.48,
    roughness: 0.82,
    widthScale: 1.12,
    emission: {
      particleKind: "mud",
      color: [0.24, 0.18, 0.11],
      secondaryColor: [0.22, 0.36, 0.14],
      ratePerSlip: 36,
      speedScale: 0.64,
      sizeRange: [0.10, 0.34],
      lifetimeSeconds: 0.72,
      drag: 0.9,
      gravity: -6.8
    }
  },
  sand: {
    color: [0.56, 0.43, 0.25],
    baseOpacity: 0.68,
    treadContrast: 0.38,
    roughness: 0.92,
    widthScale: 1.25,
    emission: {
      particleKind: "sand-spray",
      color: [0.85, 0.72, 0.48],
      secondaryColor: [0.68, 0.55, 0.34],
      ratePerSlip: 48,
      speedScale: 0.7,
      sizeRange: [0.14, 0.52],
      lifetimeSeconds: 0.85,
      drag: 1.2,
      gravity: -4.2
    }
  },
  snow: {
    color: [0.62, 0.74, 0.90],
    baseOpacity: 0.74,
    treadContrast: 0.5,
    roughness: 0.62,
    widthScale: 1.18,
    emission: {
      particleKind: "snow-roost",
      color: [0.94, 0.97, 1.0],
      secondaryColor: [0.76, 0.86, 0.98],
      ratePerSlip: 52,
      speedScale: 0.75,
      sizeRange: [0.16, 0.58],
      lifetimeSeconds: 0.9,
      drag: 1.5,
      gravity: -3.2
    }
  }
};

export interface TireTrailRibbonOptions {
  /** Pre-allocated ring-buffer quad capacity (default `512`). */
  readonly maxSegments?: number;
  /** Default tire contact width in metres (default `0.28`). */
  readonly width?: number;
  /** Seconds until a laid skidmark quad fades cleanly to alpha 0 (default `18`). */
  readonly fadeSeconds?: number;
  /** Surface normal offset in metres to avoid z-fighting (default `0.015`). */
  readonly liftY?: number;
  /** Minimum travel distance in metres before emitting a new quad (default `0.08`). */
  readonly minSegmentLength?: number;
  /** Maximum travel distance before breaking ribbon continuity on teleport (default `4.0`). */
  readonly maxSegmentLength?: number;
  /** Optional per-surface visual & particle overrides. */
  readonly surfaces?: Partial<Record<TireTrailSurface, Partial<TireSurfaceStyle>>>;
}

export interface TireTrailSample {
  /** Independent wheel/track identifier (default `"default"`). */
  readonly trackId?: string;
  readonly x: number;
  readonly y?: number;
  readonly z: number;
  readonly normalX?: number;
  readonly normalY?: number;
  readonly normalZ?: number;
  readonly width?: number;
  /** Tire slip ratio `[0..1+]` controlling mark opacity and particle emission rate. */
  readonly slip: number;
  /** Linear wheel/ground speed in m/s (default `8`). */
  readonly speed?: number;
  readonly surface: TireTrailSurface;
}

export interface TireEmissionDescriptor {
  readonly surface: TireTrailSurface;
  readonly particleKind: TireEmissionKind;
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
  readonly rate: number;
  readonly intensity: number;
  readonly color: TrailRgb;
  readonly secondaryColor: TrailRgb;
  readonly sizeRange: readonly [number, number];
  readonly lifetimeSeconds: number;
  readonly drag: number;
  readonly gravity: number;
}

export interface TireTrailGeometryBuffers {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly activeSegments: number;
  readonly maxSegments: number;
  readonly revision: number;
}

interface TrackAnchor {
  active: boolean;
  x: number;
  y: number;
  z: number;
  leftX: number;
  leftY: number;
  leftZ: number;
  rightX: number;
  rightY: number;
  rightZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  vAccum: number;
  hasEdge: boolean;
  surface: TireTrailSurface;
}

export class TireTrailRibbonBuffer {
  readonly maxSegments: number;
  readonly defaultWidth: number;
  readonly fadeSeconds: number;
  readonly liftY: number;
  readonly minSegmentLength: number;
  readonly maxSegmentLength: number;
  readonly surfaceStyles: Readonly<Record<TireTrailSurface, TireSurfaceStyle>>;

  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;

  private readonly segmentAges: Float32Array;
  private readonly segmentBaseAlpha: Float32Array;
  private readonly segmentActive: Uint8Array;
  private readonly tracks = new Map<string, TrackAnchor>();

  private writeCursor = 0;
  private _activeSegments = 0;
  private _totalEmitted = 0;
  private _revision = 0;

  constructor(options: TireTrailRibbonOptions = {}) {
    const maxSegments = options.maxSegments ?? 512;
    if (!Number.isInteger(maxSegments) || maxSegments < 4 || maxSegments > 8192) {
      throw new RangeError("TireTrailRibbonBuffer: maxSegments must be an integer in [4, 8192]");
    }
    const width = options.width ?? 0.28;
    if (!Number.isFinite(width) || width <= 0) {
      throw new RangeError("TireTrailRibbonBuffer: width must be a positive finite number");
    }
    const fadeSeconds = options.fadeSeconds ?? 18;
    if (!Number.isFinite(fadeSeconds) || fadeSeconds <= 0) {
      throw new RangeError("TireTrailRibbonBuffer: fadeSeconds must be a positive finite number");
    }
    const liftY = options.liftY ?? 0.015;
    if (!Number.isFinite(liftY)) {
      throw new RangeError("TireTrailRibbonBuffer: liftY must be finite");
    }

    this.maxSegments = maxSegments;
    this.defaultWidth = width;
    this.fadeSeconds = fadeSeconds;
    this.liftY = liftY;
    this.minSegmentLength = Math.max(1e-3, options.minSegmentLength ?? 0.08);
    this.maxSegmentLength = Math.max(this.minSegmentLength * 2, options.maxSegmentLength ?? 4.0);

    // Merge optional per-surface overrides cleanly without mutating defaults.
    const merged = {} as Record<TireTrailSurface, TireSurfaceStyle>;
    for (const surface of ["tarmac", "gravel", "grass", "sand", "snow"] as const) {
      const base = TIRE_SURFACE_STYLES[surface];
      const override = options.surfaces?.[surface];
      merged[surface] = override
        ? {
            color: override.color ?? base.color,
            baseOpacity: override.baseOpacity ?? base.baseOpacity,
            treadContrast: override.treadContrast ?? base.treadContrast,
            roughness: override.roughness ?? base.roughness,
            widthScale: override.widthScale ?? base.widthScale,
            emission: override.emission ? { ...base.emission, ...override.emission } : base.emission
          }
        : base;
    }
    this.surfaceStyles = merged;

    // Pre-allocate all vertex & index buffers once (4 vertices, 6 indices per independent quad segment).
    const vertexCount = maxSegments * 4;
    this.positions = new Float32Array(vertexCount * 3);
    this.normals = new Float32Array(vertexCount * 3);
    this.uvs = new Float32Array(vertexCount * 2);
    this.colors = new Float32Array(vertexCount * 4);
    this.indices = new Uint32Array(maxSegments * 6);
    this.segmentAges = new Float32Array(maxSegments);
    this.segmentBaseAlpha = new Float32Array(maxSegments);
    this.segmentActive = new Uint8Array(maxSegments);

    // Static index topology and default up normals so even inactive quads are valid finite geometry.
    for (let i = 0; i < maxSegments; i += 1) {
      const vBase = i * 4;
      const iBase = i * 6;
      this.indices[iBase] = vBase;
      this.indices[iBase + 1] = vBase + 1;
      this.indices[iBase + 2] = vBase + 2;
      this.indices[iBase + 3] = vBase + 1;
      this.indices[iBase + 4] = vBase + 3;
      this.indices[iBase + 5] = vBase + 2;
      for (let k = 0; k < 4; k += 1) {
        this.normals[(vBase + k) * 3 + 1] = 1;
      }
    }
  }

  get activeSegments(): number {
    return this._activeSegments;
  }

  get totalEmitted(): number {
    return this._totalEmitted;
  }

  get revision(): number {
    return this._revision;
  }

  /** Starts or resets continuity for a named wheel track (e.g. `"rl"`, `"rr"`). */
  beginTrack(trackId = "default"): void {
    const existing = this.tracks.get(trackId);
    if (existing) {
      existing.active = false;
      existing.hasEdge = false;
    }
  }

  /** Breaks continuity for a wheel that left the ground or stopped slipping. */
  breakTrack(trackId = "default"): void {
    const existing = this.tracks.get(trackId);
    if (existing) {
      existing.active = false;
      existing.hasEdge = false;
    }
  }

  /**
   * Adds a ground contact sample for a slipping tire. Emits a ring-buffer quad segment with zero
   * allocations and returns a surface-keyed dust/smoke/mud emission descriptor when slipping.
   */
  addSample(sample: TireTrailSample): TireEmissionDescriptor | null {
    const x = sample.x;
    const y = sample.y ?? 0;
    const z = sample.z;
    const slip = sample.slip;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(slip)) {
      return null;
    }
    const style = this.surfaceStyles[sample.surface] ?? this.surfaceStyles.tarmac;
    const trackId = sample.trackId ?? "default";
    const clampedSlip = clamp(slip, 0, 1.5);

    if (clampedSlip < 0.05) {
      this.breakTrack(trackId);
      return null;
    }

    let nx = Number.isFinite(sample.normalX) ? sample.normalX! : 0;
    let ny = Number.isFinite(sample.normalY) ? sample.normalY! : 1;
    let nz = Number.isFinite(sample.normalZ) ? sample.normalZ! : 0;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-6) {
      nx /= nLen; ny /= nLen; nz /= nLen;
    } else {
      nx = 0; ny = 1; nz = 0;
    }

    const px = x + nx * this.liftY;
    const py = y + ny * this.liftY;
    const pz = z + nz * this.liftY;
    const speed = Number.isFinite(sample.speed) ? Math.max(0, sample.speed!) : 8;

    let anchor = this.tracks.get(trackId);
    if (!anchor) {
      anchor = {
        active: false,
        x: px, y: py, z: pz,
        leftX: px, leftY: py, leftZ: pz,
        rightX: px, rightY: py, rightZ: pz,
        normalX: nx, normalY: ny, normalZ: nz,
        vAccum: 0,
        hasEdge: false,
        surface: sample.surface
      };
      this.tracks.set(trackId, anchor);
    }

    if (!anchor.active) {
      anchor.active = true;
      anchor.x = px;
      anchor.y = py;
      anchor.z = pz;
      anchor.normalX = nx;
      anchor.normalY = ny;
      anchor.normalZ = nz;
      anchor.hasEdge = false;
      anchor.surface = sample.surface;
      return this.emitDescriptorFor(sample.surface, px, py, pz, 0, 1, clampedSlip, speed);
    }

    const dx = px - anchor.x;
    const dy = py - anchor.y;
    const dz = pz - anchor.z;
    const segLen = Math.hypot(dx, dy, dz);

    if (segLen < this.minSegmentLength) {
      return null;
    }
    if (segLen > this.maxSegmentLength) {
      // Teleport / large gap: restart anchor cleanly without creating a giant bridge quad.
      anchor.x = px;
      anchor.y = py;
      anchor.z = pz;
      anchor.normalX = nx;
      anchor.normalY = ny;
      anchor.normalZ = nz;
      anchor.hasEdge = false;
      anchor.surface = sample.surface;
      return this.emitDescriptorFor(sample.surface, px, py, pz, dx / segLen, dz / segLen, clampedSlip, speed);
    }

    const dirX = dx / segLen;
    const dirY = dy / segLen;
    const dirZ = dz / segLen;

    // Lateral right vector = normalize(dir x normal) with safe fallback if parallel.
    let rx = dirY * nz - dirZ * ny;
    let ry = dirZ * nx - dirX * nz;
    let rz = dirX * ny - dirY * nx;
    let rLen = Math.hypot(rx, ry, rz);
    if (rLen < 1e-5) {
      rx = 1; ry = 0; rz = 0;
      rLen = 1;
    }
    rx /= rLen; ry /= rLen; rz /= rLen;

    const baseWidth = Number.isFinite(sample.width) && sample.width! > 0 ? sample.width! : this.defaultWidth;
    const halfWidth = baseWidth * style.widthScale * 0.5;

    const prevLeftX = anchor.hasEdge && anchor.surface === sample.surface ? anchor.leftX : anchor.x - rx * halfWidth;
    const prevLeftY = anchor.hasEdge && anchor.surface === sample.surface ? anchor.leftY : anchor.y - ry * halfWidth;
    const prevLeftZ = anchor.hasEdge && anchor.surface === sample.surface ? anchor.leftZ : anchor.z - rz * halfWidth;
    const prevRightX = anchor.hasEdge && anchor.surface === sample.surface ? anchor.rightX : anchor.x + rx * halfWidth;
    const prevRightY = anchor.hasEdge && anchor.surface === sample.surface ? anchor.rightY : anchor.y + ry * halfWidth;
    const prevRightZ = anchor.hasEdge && anchor.surface === sample.surface ? anchor.rightZ : anchor.z + rz * halfWidth;

    const currLeftX = px - rx * halfWidth;
    const currLeftY = py - ry * halfWidth;
    const currLeftZ = pz - rz * halfWidth;
    const currRightX = px + rx * halfWidth;
    const currRightY = py + ry * halfWidth;
    const currRightZ = pz + rz * halfWidth;

    const v0 = anchor.vAccum;
    const v1 = v0 + segLen / Math.max(0.05, baseWidth);
    const alpha = clamp01(style.baseOpacity * clamp01(clampedSlip));

    const slot = this.writeCursor;
    this.writeCursor = (this.writeCursor + 1) % this.maxSegments;
    if (this.segmentActive[slot] === 0) {
      this.segmentActive[slot] = 1;
      this._activeSegments += 1;
    }
    this.segmentAges[slot] = 0;
    this.segmentBaseAlpha[slot] = alpha;
    this._totalEmitted += 1;

    const vBase = slot * 4;
    const p = this.positions;
    const n = this.normals;
    const uv = this.uvs;
    const c = this.colors;

    // Quad vertices: 0=prevLeft, 1=prevRight, 2=currLeft, 3=currRight
    const pBase = vBase * 3;
    p[pBase] = prevLeftX;      p[pBase + 1] = prevLeftY;      p[pBase + 2] = prevLeftZ;
    p[pBase + 3] = prevRightX; p[pBase + 4] = prevRightY;     p[pBase + 5] = prevRightZ;
    p[pBase + 6] = currLeftX;  p[pBase + 7] = currLeftY;      p[pBase + 8] = currLeftZ;
    p[pBase + 9] = currRightX; p[pBase + 10] = currRightY;    p[pBase + 11] = currRightZ;

    n[pBase] = anchor.normalX;      n[pBase + 1] = anchor.normalY;  n[pBase + 2] = anchor.normalZ;
    n[pBase + 3] = anchor.normalX;  n[pBase + 4] = anchor.normalY;  n[pBase + 5] = anchor.normalZ;
    n[pBase + 6] = nx;              n[pBase + 7] = ny;              n[pBase + 8] = nz;
    n[pBase + 9] = nx;              n[pBase + 10] = ny;             n[pBase + 11] = nz;

    const uvBase = vBase * 2;
    uv[uvBase] = 0;     uv[uvBase + 1] = v0;
    uv[uvBase + 2] = 1; uv[uvBase + 3] = v0;
    uv[uvBase + 4] = 0; uv[uvBase + 5] = v1;
    uv[uvBase + 6] = 1; uv[uvBase + 7] = v1;

    const cr = style.color[0];
    const cg = style.color[1];
    const cb = style.color[2];
    const cBase = vBase * 4;
    for (let k = 0; k < 4; k += 1) {
      const ck = cBase + k * 4;
      c[ck] = cr;
      c[ck + 1] = cg;
      c[ck + 2] = cb;
      c[ck + 3] = alpha;
    }

    // Advance track anchor for seamless next segment.
    anchor.x = px; anchor.y = py; anchor.z = pz;
    anchor.leftX = currLeftX; anchor.leftY = currLeftY; anchor.leftZ = currLeftZ;
    anchor.rightX = currRightX; anchor.rightY = currRightY; anchor.rightZ = currRightZ;
    anchor.normalX = nx; anchor.normalY = ny; anchor.normalZ = nz;
    anchor.vAccum = v1;
    anchor.hasEdge = true;
    anchor.surface = sample.surface;

    this._revision += 1;
    return this.emitDescriptorFor(sample.surface, px, py, pz, dirX, dirZ, clampedSlip, speed);
  }

  /** Builds a surface-keyed dust/smoke/mud/sand-spray/snow-roost particle emission descriptor. */
  emitDescriptorFor(
    surface: TireTrailSurface,
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    slip: number,
    speed: number
  ): TireEmissionDescriptor {
    const style = this.surfaceStyles[surface] ?? this.surfaceStyles.tarmac;
    const em = style.emission;
    const clampedSlip = clamp(Number.isFinite(slip) ? slip : 0, 0, 1.5);
    const clampedSpeed = clamp(Number.isFinite(speed) ? speed : 0, 0, 100);
    const dLen = Math.hypot(Number.isFinite(dirX) ? dirX : 0, Number.isFinite(dirZ) ? dirZ : 1);
    const fx = dLen > 1e-6 ? dirX / dLen : 0;
    const fz = dLen > 1e-6 ? dirZ / dLen : 1;
    const intensity = clamp01(clampedSlip * (0.4 + 0.6 * Math.min(1, clampedSpeed / 12)));
    const kick = clampedSpeed * em.speedScale * (0.35 + 0.65 * clampedSlip);

    return {
      surface,
      particleKind: em.particleKind,
      position: [x, y + 0.04, z],
      velocity: [-fx * kick, 0.55 + kick * 0.28, -fz * kick],
      rate: em.ratePerSlip * clampedSlip,
      intensity,
      color: em.color,
      secondaryColor: em.secondaryColor,
      sizeRange: em.sizeRange,
      lifetimeSeconds: em.lifetimeSeconds,
      drag: em.drag,
      gravity: em.gravity
    };
  }

  /** Ages all active tire-track quads smoothly over `fadeSeconds` with zero heap allocations. */
  step(dt: number): void {
    if (this._activeSegments === 0 || !Number.isFinite(dt) || dt <= 0) return;

    const invFade = 1 / this.fadeSeconds;
    const colors = this.colors;
    const positions = this.positions;
    let changed = false;

    for (let i = 0; i < this.maxSegments; i += 1) {
      if (this.segmentActive[i] === 0) continue;
      const nextAge = this.segmentAges[i]! + dt;
      this.segmentAges[i] = nextAge;
      const cBase = i * 16;

      if (nextAge >= this.fadeSeconds) {
        this.segmentActive[i] = 0;
        this.segmentAges[i] = 0;
        this.segmentBaseAlpha[i] = 0;
        this._activeSegments -= 1;
        // Collapse expired quad to zero area + zero alpha with finite coordinates.
        const pBase = i * 12;
        for (let k = 0; k < 12; k += 1) positions[pBase + k] = 0;
        for (let k = 0; k < 4; k += 1) colors[cBase + k * 4 + 3] = 0;
        changed = true;
      } else {
        const life = clamp01(1 - nextAge * invFade);
        const smoothFade = life * life * (3 - 2 * life);
        const nextAlpha = this.segmentBaseAlpha[i]! * smoothFade;
        for (let k = 0; k < 4; k += 1) {
          colors[cBase + k * 4 + 3] = nextAlpha;
        }
        changed = true;
      }
    }

    if (changed) {
      this._revision += 1;
    }
  }

  clear(): void {
    this.positions.fill(0);
    this.uvs.fill(0);
    this.colors.fill(0);
    this.segmentAges.fill(0);
    this.segmentBaseAlpha.fill(0);
    this.segmentActive.fill(0);
    this.tracks.clear();
    this.writeCursor = 0;
    this._activeSegments = 0;
    this._revision += 1;
  }

  getGeometryBuffers(): TireTrailGeometryBuffers {
    return {
      positions: this.positions,
      normals: this.normals,
      uvs: this.uvs,
      colors: this.colors,
      indices: this.indices,
      activeSegments: this._activeSegments,
      maxSegments: this.maxSegments,
      revision: this._revision
    };
  }
}

// ---------------------------------------------------------------------------
// TireTrailRibbonBuffer Dual GLSL 300 es + WGSL Shaders
// ---------------------------------------------------------------------------

export const TIRE_TRAIL_VERTEX_GLSL = /* glsl */ `
// @aura3d-tsl-attributes:a_color
layout(location = 4) in vec4 a_color;
out vec2 vUv;
out vec4 vColor;
out vec3 vNormal;
void main() {
  vUv = uv;
  vColor = a_color;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const TIRE_TRAIL_VERTEX_WGSL = `${WGSL_MARKER}
${WGSL_CLIP_HELPERS}
struct TireTrailVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vColor: vec4<f32>,
  @location(2) vNormal: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(4) a_color: vec4<f32>
) -> TireTrailVarying {
  var out: TireTrailVarying;
  out.vUv = a_uv;
  out.vColor = a_color;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`;

export const TIRE_TRAIL_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec4 vColor;
in vec3 vNormal;
out vec4 outColor;
void main() {
  // Feathered lateral shoulder + dual-rib tire tread groove pattern.
  float edge = 1.0 - smoothstep(0.32, 0.5, abs(vUv.x - 0.5));
  float grooves = 0.5 + 0.5 * cos((vUv.x - 0.5) * 25.13274);
  float chev = 0.5 + 0.5 * sin(vUv.y * 14.0 + abs(vUv.x - 0.5) * 9.0);
  float tread = mix(1.0, 0.62 + 0.38 * grooves * (0.75 + 0.25 * chev), clamp(treadContrast, 0.0, 1.0));
  float alpha = clamp(vColor.a * edge * tread * trailOpacity, 0.0, 1.0);
  if (alpha < 0.004) discard;
  float shade = 0.72 + 0.28 * max(dot(normalize(vNormal), normalize(sunDir)), 0.0);
  outColor = vec4(vColor.rgb * shade, alpha);
}`;

export const TIRE_TRAIL_FRAGMENT_WGSL = `${WGSL_MARKER}
@fragment fn fs_main(
  @location(0) vUv: vec2<f32>,
  @location(1) vColor: vec4<f32>,
  @location(2) vNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  let edge = 1.0 - smoothstep(0.32, 0.5, abs(vUv.x - 0.5));
  let grooves = 0.5 + 0.5 * cos((vUv.x - 0.5) * 25.13274);
  let chev = 0.5 + 0.5 * sin(vUv.y * 14.0 + abs(vUv.x - 0.5) * 9.0);
  let tread = mix(1.0, 0.62 + 0.38 * grooves * (0.75 + 0.25 * chev), clamp(aura.u_treadContrast, 0.0, 1.0));
  let alpha = clamp(vColor.a * edge * tread * aura.u_trailOpacity, 0.0, 1.0);
  if (alpha < 0.004) { discard; }
  let shade = 0.72 + 0.28 * max(dot(normalize(vNormal), normalize(aura.u_sunDir)), 0.0);
  return vec4<f32>(vColor.rgb * shade, alpha);
}`;

export interface TireTrailShaderOptions {
  readonly treadContrast?: number;
  readonly opacity?: number;
  readonly sunDir?: TrailRgb;
}

export function createTireTrailShaderSpec(options: TireTrailShaderOptions = {}): DualTrailMaterialSpec {
  return {
    glsl: { vertex: TIRE_TRAIL_VERTEX_GLSL, fragment: TIRE_TRAIL_FRAGMENT_GLSL },
    wgsl: { vertex: TIRE_TRAIL_VERTEX_WGSL, fragment: TIRE_TRAIL_FRAGMENT_WGSL },
    uniforms: {
      treadContrast: { type: "f32", value: clamp01(options.treadContrast ?? 0.52) },
      trailOpacity: { type: "f32", value: clamp01(options.opacity ?? 0.92) },
      sunDir: { type: "vec3", value: [...(options.sunDir ?? [0.45, 0.82, 0.35])] }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}
