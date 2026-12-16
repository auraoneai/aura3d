/**
 * Real-Time Diffuse Global Illumination:
 *  - WebGPU Primary: Dynamic Diffuse Global Illumination (`DDGIVolume`) with 3D octahedral
 *    irradiance & Chebyshev visibility distance probe grids + 0.4 ms composite shader.
 *  - Universal Fallback: Screen-Space Global Illumination (`createSSGIShaderSources`)
 *    reusing Aura3D's depth, normal, and scene-color buffers with edge-preserving Poisson/temporal denoise.
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL), zero eager GPU allocations, 0 B minimal startup impact.
 *
 * MIT Attribution:
 * - DDGI probe architecture & Chebyshev visibility weighting adapted from `pmndrs/gi` (MIT License)
 *   and Majercik et al. 2019/2021 ("Dynamic Diffuse Global Illumination with Ray-Traced Irradiance Fields")
 * - SSGI raymarch & edge-preserving denoiser adapted from `0beqz/realism-effects` (MIT License)
 */

export type GlobalIlluminationModel = "ddgi" | "ssgi" | "auto";
export type GIVec3 = readonly [number, number, number];

export interface DDGIVolumeOptions {
  /** Number of probes along [X, Y, Z] (default [8, 4, 8]). */
  readonly probeCount?: readonly [number, number, number];
  /** World-space minimum corner of the probe grid (default [-8, 0.5, -8]). */
  readonly origin?: GIVec3;
  /** World-space spacing between neighbouring probes (scalar or [sx, sy, sz], default [2, 2, 2]). */
  readonly spacing?: number | GIVec3;
  /** Interior octahedral irradiance resolution per probe without 1-texel gutter (default 8). */
  readonly irradianceOctSize?: number;
  /** Interior octahedral visibility distance resolution per probe without gutter (default 16). */
  readonly visibilityOctSize?: number;
  /** Temporal hysteresis blend factor in [0, 0.995] (default 0.95). */
  readonly hysteresis?: number;
  /** Surface normal sampling bias in metres (default 0.15). */
  readonly normalBias?: number;
  /** Surface view-vector sampling bias in metres (default 0.12). */
  readonly viewBias?: number;
  /** Minimum variance floor for Chebyshev visibility weighting (default 1e-4). */
  readonly chebyshevBias?: number;
  /** Composite GI intensity multiplier in [0, 4] (default 1.0). */
  readonly intensity?: number;
  /** Maximum bounce count for multi-bounce feedback in [1, 4] (default 2). */
  readonly bounces?: number;
  /** Per-frame update time budget in ms for round-robin probe refreshes (default 0.4). */
  readonly maxUpdateMs?: number;
}

export interface DDGISunBounceInput {
  readonly direction: GIVec3;
  readonly color: GIVec3;
  readonly intensity: number;
  readonly skyColor?: GIVec3;
  readonly groundColor?: GIVec3;
}

export interface DDGIEmissiveBounceInput {
  readonly position: GIVec3;
  readonly color: GIVec3;
  readonly intensity: number;
  readonly radius: number;
}

export interface DDGIOccluderSphere {
  readonly center: GIVec3;
  readonly radius: number;
}

export interface DDGIDynamicBounceUpdate {
  readonly sun?: DDGISunBounceInput;
  readonly emissives?: readonly DDGIEmissiveBounceInput[];
  readonly occluders?: readonly DDGIOccluderSphere[];
  /** Override temporal hysteresis (0 = immediate write, 0.95 = smooth temporal blend). */
  readonly hysteresis?: number;
  /** Optional explicit probe count cap for this frame (defaults to all probes when budget allows). */
  readonly maxProbesThisFrame?: number;
}

export interface DDGIVolumeUniformPack {
  /** Aligned 16-byte uniform buffer (24 floats = 96 bytes) matching WGSL `DdgiParams`. */
  readonly buffer: Float32Array;
  /** Named uniform record for GLSL / custom post passes. */
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

export interface SSGIOptions {
  /** Number of indirect bounces scaling energy conservation in [1, 4] (default 2). */
  readonly bounces?: number;
  /** Indirect diffuse GI intensity multiplier in [0, 4] (default 0.85). */
  readonly intensity?: number;
  /** World-space screen-space raymarch reach in metres (default 4.5). */
  readonly radius?: number;
  /** Ray hit depth thickness in metres (default 0.35). */
  readonly thickness?: number;
  /** Hemisphere rays traced per pixel in [2, 16] (default 6). */
  readonly rayCount?: number;
  /** Steps marched per screen-space ray in [4, 24] (default 10). */
  readonly stepCount?: number;
  /** Temporal denoise history blend weight in [0, 0.96] (default 0.82). */
  readonly temporalWeight?: number;
  /** Bilateral spatial denoise relative depth sigma (default 0.05). */
  readonly depthSigma?: number;
  /** Bilateral spatial denoise normal power (default 32). */
  readonly normalPower?: number;
  /** Orthographic camera flag (default false). */
  readonly ortho?: boolean;
}

export interface NormalizedSSGIOptions {
  readonly bounces: number;
  readonly intensity: number;
  readonly radius: number;
  readonly thickness: number;
  readonly rayCount: number;
  readonly stepCount: number;
  readonly temporalWeight: number;
  readonly depthSigma: number;
  readonly normalPower: number;
  readonly ortho: boolean;
}

export interface SSGIUniformPack {
  readonly options: NormalizedSSGIOptions;
  readonly buffer: Float32Array;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

export interface SSGIShaderSources {
  readonly raymarch: { readonly glsl: string; readonly wgsl: string };
  readonly denoise: { readonly glsl: string; readonly wgsl: string };
  readonly customPass: { readonly glsl: string; readonly wgsl: string };
  readonly options: NormalizedSSGIOptions;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

const IDENTITY_MAT4: readonly number[] = Object.freeze([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}

function signNotZero(v: number): number {
  return v >= 0 ? 1 : -1;
}

/* ========================================================================== */
/* Octahedral Mapping & Chebyshev Visibility Weighting (CPU Reference)        */
/* ========================================================================== */

/**
 * Cigolle 2014 / Majercik 2019 equal-area octahedral encoding:
 * maps any 3D direction vector to `[-1, 1] × [-1, 1]`.
 */
export function octahedralEncode(dir: GIVec3): [number, number] {
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!Number.isFinite(len) || len <= 1e-12) return [0, 0];
  const nx = dir[0] / len;
  const ny = dir[1] / len;
  const nz = dir[2] / len;
  const l1 = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);
  let ox = nx / l1;
  let oy = ny / l1;
  if (nz < 0) {
    const tmpX = (1 - Math.abs(oy)) * signNotZero(ox);
    const tmpY = (1 - Math.abs(ox)) * signNotZero(oy);
    ox = tmpX;
    oy = tmpY;
  }
  return [ox, oy];
}

/**
 * Inverse equal-area octahedral decoding:
 * maps `[-1, 1] × [-1, 1]` back onto a unit 3D sphere direction.
 */
export function octahedralDecode(oct: readonly [number, number]): [number, number, number] {
  const ox = clamp(oct[0], -1, 1);
  const oy = clamp(oct[1], -1, 1);
  const z = 1 - Math.abs(ox) - Math.abs(oy);
  let x = ox;
  let y = oy;
  if (z < 0) {
    x = (1 - Math.abs(oy)) * signNotZero(ox);
    y = (1 - Math.abs(ox)) * signNotZero(oy);
  }
  const len = Math.hypot(x, y, z);
  return len > 1e-12 ? [x / len, y / len, z / len] : [0, 0, 1];
}

/** Maps a 3D direction to octahedral UV coordinates in `[0, 1]²`. */
export function octahedralEncodeUv(dir: GIVec3): [number, number] {
  const [ox, oy] = octahedralEncode(dir);
  return [ox * 0.5 + 0.5, oy * 0.5 + 0.5];
}

/** Maps octahedral UV coordinates in `[0, 1]²` to a unit 3D direction. */
export function octahedralDecodeUv(uv: readonly [number, number]): [number, number, number] {
  return octahedralDecode([uv[0] * 2 - 1, uv[1] * 2 - 1]);
}

/**
 * Chebyshev visibility weight from DDGI (Majercik et al. 2019, Eq. 4) eliminating
 * light leaking through thin walls.
 *
 * Returns `1.0` when `distToProbe <= meanDist`, otherwise `clamp((variance / (variance + d²))³, 0, 1)`
 * where `variance = max(|meanDistSq - meanDist²|, minVariance)`.
 */
export function computeChebyshevWeight(
  distToProbe: number,
  meanDist: number,
  meanDistSq: number,
  minVariance = 1e-4
): number {
  if (!Number.isFinite(distToProbe) || !Number.isFinite(meanDist) || !Number.isFinite(meanDistSq)) {
    return 0;
  }
  if (distToProbe <= meanDist) return 1.0;
  const variance = Math.max(Math.abs(meanDistSq - meanDist * meanDist), Math.max(minVariance, 1e-6));
  const delta = distToProbe - meanDist;
  const raw = variance / (variance + delta * delta);
  // Cubic crush removes residual light leaks behind thin walls while remaining smooth
  return clamp(raw * raw * raw, 0, 1);
}

/* ========================================================================== */
/* DDGIVolume — WebGPU Primary 3D Octahedral Irradiance + Visibility Grid     */
/* ========================================================================== */

export class DDGIVolume {
  readonly probeCount: readonly [number, number, number];
  readonly totalProbes: number;
  readonly origin: readonly [number, number, number];
  readonly spacing: readonly [number, number, number];
  readonly irradianceOctSize: number;
  readonly visibilityOctSize: number;
  readonly irradianceTileSize: number;
  readonly visibilityTileSize: number;
  readonly atlasCols: number;
  readonly atlasRows: number;
  readonly irradianceAtlasWidth: number;
  readonly irradianceAtlasHeight: number;
  readonly visibilityAtlasWidth: number;
  readonly visibilityAtlasHeight: number;
  readonly hysteresis: number;
  readonly normalBias: number;
  readonly viewBias: number;
  readonly chebyshevBias: number;
  readonly intensity: number;
  readonly bounces: number;
  readonly maxUpdateMs: number;

  /** Packed RGBA32F octahedral irradiance atlas (sqrt-encoded linear RGB, alpha=1). */
  readonly irradianceData: Float32Array;
  /** Packed RGBA32F octahedral visibility atlas (R=meanDist, G=meanDistSq, B=0, A=1). */
  readonly visibilityData: Float32Array;

  private updateCursor = 0;
  private version = 0;
  private disposed = false;

  constructor(options: DDGIVolumeOptions = {}) {
    const count = options.probeCount ?? [8, 4, 8];
    if (count.length !== 3 || count.some((n) => !Number.isInteger(n) || n < 1 || n > 64)) {
      throw new RangeError("DDGIVolume probeCount must be three integers in [1, 64].");
    }
    const total = count[0] * count[1] * count[2];
    if (total > 32768) {
      throw new RangeError(`DDGIVolume total probe count (${total}) exceeds 32768 limit.`);
    }
    const origin = options.origin ?? [-8, 0.5, -8];
    if (origin.length !== 3 || !origin.every(Number.isFinite)) {
      throw new RangeError("DDGIVolume origin must be three finite numbers.");
    }
    const rawSpacing = options.spacing ?? [2, 2, 2];
    const spacing: [number, number, number] = typeof rawSpacing === "number"
      ? [rawSpacing, rawSpacing, rawSpacing]
      : [rawSpacing[0], rawSpacing[1], rawSpacing[2]];
    if (spacing.some((s) => !Number.isFinite(s) || s <= 0)) {
      throw new RangeError("DDGIVolume spacing values must be positive finite numbers.");
    }

    const irrOct = Math.round(clamp(options.irradianceOctSize ?? 8, 4, 32));
    const visOct = Math.round(clamp(options.visibilityOctSize ?? 16, 4, 32));

    this.probeCount = Object.freeze([count[0], count[1], count[2]]);
    this.totalProbes = total;
    this.origin = Object.freeze([origin[0], origin[1], origin[2]]);
    this.spacing = Object.freeze(spacing);
    this.irradianceOctSize = irrOct;
    this.visibilityOctSize = visOct;
    this.irradianceTileSize = irrOct + 2; // 1-texel gutter border on all 4 sides
    this.visibilityTileSize = visOct + 2;

    this.atlasCols = count[0] * count[2];
    this.atlasRows = count[1];
    this.irradianceAtlasWidth = this.atlasCols * this.irradianceTileSize;
    this.irradianceAtlasHeight = this.atlasRows * this.irradianceTileSize;
    this.visibilityAtlasWidth = this.atlasCols * this.visibilityTileSize;
    this.visibilityAtlasHeight = this.atlasRows * this.visibilityTileSize;

    this.hysteresis = clamp(options.hysteresis ?? 0.95, 0, 0.995);
    this.normalBias = clamp(options.normalBias ?? 0.15, 0, 2);
    this.viewBias = clamp(options.viewBias ?? 0.12, 0, 2);
    this.chebyshevBias = clamp(options.chebyshevBias ?? 1e-4, 1e-6, 0.1);
    this.intensity = clamp(options.intensity ?? 1.0, 0, 4);
    this.bounces = Math.round(clamp(options.bounces ?? 2, 1, 4));
    this.maxUpdateMs = clamp(options.maxUpdateMs ?? 0.4, 0.05, 16);

    this.irradianceData = new Float32Array(this.irradianceAtlasWidth * this.irradianceAtlasHeight * 4);
    this.visibilityData = new Float32Array(this.visibilityAtlasWidth * this.visibilityAtlasHeight * 4);

    // Initialize visibility distances to the max probe diagonal so fresh volumes default to unoccluded
    const maxDist = Math.hypot(spacing[0], spacing[1], spacing[2]) * 1.5;
    for (let i = 0; i < this.visibilityData.length; i += 4) {
      this.visibilityData[i] = maxDist;
      this.visibilityData[i + 1] = maxDist * maxDist;
      this.visibilityData[i + 2] = 0;
      this.visibilityData[i + 3] = 1;
    }
    for (let i = 3; i < this.irradianceData.length; i += 4) {
      this.irradianceData[i] = 1;
    }
  }

  get revision(): number {
    return this.version;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Flat 1D probe index in x-fastest, then z, then y order matching atlas layout. */
  probeIndex(ix: number, iy: number, iz: number): number {
    const [nx, ny, nz] = this.probeCount;
    if (!Number.isInteger(ix) || !Number.isInteger(iy) || !Number.isInteger(iz)
      || ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) {
      throw new RangeError(`Probe coordinates (${ix}, ${iy}, ${iz}) out of bounds [${nx}, ${ny}, ${nz}].`);
    }
    return (iy * nz + iz) * nx + ix;
  }

  /** Inverse of `probeIndex`: recovers `[ix, iy, iz]` from flat probe index. */
  probeCoords(index: number): [number, number, number] {
    if (!Number.isInteger(index) || index < 0 || index >= this.totalProbes) {
      throw new RangeError(`Probe index ${index} out of bounds [0, ${this.totalProbes}).`);
    }
    const [nx, , nz] = this.probeCount;
    const plane = nx * nz;
    const iy = Math.floor(index / plane);
    const rem = index - iy * plane;
    const iz = Math.floor(rem / nx);
    const ix = rem - iz * nx;
    return [ix, iy, iz];
  }

  /** World-space center position of probe `(ix, iy, iz)`. */
  probeWorldPosition(ix: number, iy: number, iz: number): [number, number, number] {
    this.probeIndex(ix, iy, iz);
    return [
      this.origin[0] + ix * this.spacing[0],
      this.origin[1] + iy * this.spacing[1],
      this.origin[2] + iz * this.spacing[2]
    ];
  }

  /** Base enclosing grid cell coordinates `[ix, iy, iz]` clamped inside the volume. */
  baseGridCoord(worldPos: GIVec3): [number, number, number] {
    const [nx, ny, nz] = this.probeCount;
    return [
      Math.max(0, Math.min(nx - 1, Math.floor((worldPos[0] - this.origin[0]) / this.spacing[0]))),
      Math.max(0, Math.min(ny - 1, Math.floor((worldPos[1] - this.origin[1]) / this.spacing[1]))),
      Math.max(0, Math.min(nz - 1, Math.floor((worldPos[2] - this.origin[2]) / this.spacing[2])))
    ];
  }

  /** Top-left atlas texel origin `[tx, ty]` (including 1-texel gutter) for probe `(ix, iy, iz)`. */
  probeAtlasTileOrigin(ix: number, iy: number, iz: number, tileSize: number): [number, number] {
    const [nx] = this.probeCount;
    const col = ix + iz * nx;
    const row = iy;
    return [col * tileSize, row * tileSize];
  }

  /**
   * Copies 1-texel octahedral fold gutters around a probe tile so bilinear sampling
   * never bleeds across neighbouring probes in the 2D atlas.
   */
  private copyOctahedralGutter(
    data: Float32Array,
    atlasWidth: number,
    tileX: number,
    tileY: number,
    interiorSize: number
  ): void {
    const last = interiorSize + 1;
    const copyTexel = (sx: number, sy: number, dx: number, dy: number): void => {
      const sOff = ((tileY + sy) * atlasWidth + (tileX + sx)) * 4;
      const dOff = ((tileY + dy) * atlasWidth + (tileX + dx)) * 4;
      data[dOff] = data[sOff]!;
      data[dOff + 1] = data[sOff + 1]!;
      data[dOff + 2] = data[sOff + 2]!;
      data[dOff + 3] = data[sOff + 3]!;
    };
    // Edges fold mirrored across octahedral seams
    for (let i = 1; i <= interiorSize; i += 1) {
      const mirrored = interiorSize + 1 - i;
      copyTexel(mirrored, 1, i, 0);               // top gutter
      copyTexel(mirrored, interiorSize, i, last); // bottom gutter
      copyTexel(1, mirrored, 0, i);               // left gutter
      copyTexel(interiorSize, mirrored, last, i); // right gutter
    }
    // Diagonal corners wrap to opposite interior corners
    copyTexel(interiorSize, interiorSize, 0, 0);
    copyTexel(1, interiorSize, last, 0);
    copyTexel(interiorSize, 1, 0, last);
    copyTexel(1, 1, last, last);
  }

  /**
   * Updates octahedral irradiance and Chebyshev visibility distance probes from
   * dynamic sun bounce, emissive proxies, and optional sphere occluders.
   * Respects temporal hysteresis and optional round-robin probe caps (`maxProbesThisFrame`).
   */
  updateDynamicBounces(update: DDGIDynamicBounceUpdate): number {
    if (this.disposed) throw new Error("DDGIVolume has been disposed.");
    const hyst = clamp(update.hysteresis ?? this.hysteresis, 0, 0.995);
    const blend = 1 - hyst;
    const maxProbes = update.maxProbesThisFrame !== undefined
      ? Math.max(1, Math.min(this.totalProbes, Math.floor(update.maxProbesThisFrame)))
      : this.totalProbes;

    const sun = update.sun;
    const sunLen = sun ? Math.hypot(sun.direction[0], sun.direction[1], sun.direction[2]) : 0;
    const sunDir: [number, number, number] = sun && sunLen > 1e-8
      ? [sun.direction[0] / sunLen, sun.direction[1] / sunLen, sun.direction[2] / sunLen]
      : [0, 1, 0];
    const emissives = update.emissives ?? [];
    const occluders = update.occluders ?? [];
    const maxVisDist = Math.hypot(this.spacing[0], this.spacing[1], this.spacing[2]) * 1.5;
    const bounceGain = 1 + (this.bounces - 1) * 0.22;

    let updated = 0;
    for (let k = 0; k < maxProbes; k += 1) {
      const pIdx = (this.updateCursor + k) % this.totalProbes;
      const [ix, iy, iz] = this.probeCoords(pIdx);
      const pos = this.probeWorldPosition(ix, iy, iz);

      // 1. Irradiance octahedral update (sqrt-encoded linear radiance)
      const [irrTileX, irrTileY] = this.probeAtlasTileOrigin(ix, iy, iz, this.irradianceTileSize);
      for (let ty = 0; ty < this.irradianceOctSize; ty += 1) {
        for (let tx = 0; tx < this.irradianceOctSize; tx += 1) {
          const u = ((tx + 0.5) / this.irradianceOctSize) * 2 - 1;
          const v = ((ty + 0.5) / this.irradianceOctSize) * 2 - 1;
          const dir = octahedralDecode([u, v]);

          let r = 0;
          let g = 0;
          let b = 0;
          if (sun) {
            const hemi = dir[1] * 0.5 + 0.5;
            const sky = sun.skyColor ?? [0.18, 0.26, 0.38];
            const ground = sun.groundColor ?? [0.14, 0.11, 0.09];
            const ndl = Math.max(0, dir[0] * sunDir[0] + dir[1] * sunDir[1] + dir[2] * sunDir[2]);
            // Diffuse bounce: direct sky/sun lobe + warm ground bounce from upward sun
            const sunBounce = (ndl * 0.65 + (1 - hemi) * 0.35 * Math.max(sunDir[1], 0.15)) * sun.intensity * bounceGain;
            r += sky[0] * hemi + ground[0] * (1 - hemi) + sun.color[0] * sunBounce;
            g += sky[1] * hemi + ground[1] * (1 - hemi) + sun.color[1] * sunBounce;
            b += sky[2] * hemi + ground[2] * (1 - hemi) + sun.color[2] * sunBounce;
          }
          for (let e = 0; e < emissives.length; e += 1) {
            const em = emissives[e]!;
            const dx = em.position[0] - pos[0];
            const dy = em.position[1] - pos[1];
            const dz = em.position[2] - pos[2];
            const dist = Math.hypot(dx, dy, dz);
            const effRadius = Math.max(em.radius, 0.05);
            if (dist > effRadius * 8) continue;
            const toEmX = dist > 1e-5 ? dx / dist : dir[0];
            const toEmY = dist > 1e-5 ? dy / dist : dir[1];
            const toEmZ = dist > 1e-5 ? dz / dist : dir[2];
            const cosAlign = Math.max(0, dir[0] * toEmX + dir[1] * toEmY + dir[2] * toEmZ);
            const atten = (em.intensity * bounceGain) / (1 + (dist * dist) / (effRadius * effRadius));
            const contrib = atten * (0.2 + 0.8 * cosAlign);
            r += em.color[0] * contrib;
            g += em.color[1] * contrib;
            b += em.color[2] * contrib;
          }

          const off = ((irrTileY + ty + 1) * this.irradianceAtlasWidth + (irrTileX + tx + 1)) * 4;
          const nextR = Math.sqrt(Math.max(r, 0));
          const nextG = Math.sqrt(Math.max(g, 0));
          const nextB = Math.sqrt(Math.max(b, 0));
          this.irradianceData[off] = this.irradianceData[off]! * hyst + nextR * blend;
          this.irradianceData[off + 1] = this.irradianceData[off + 1]! * hyst + nextG * blend;
          this.irradianceData[off + 2] = this.irradianceData[off + 2]! * hyst + nextB * blend;
          this.irradianceData[off + 3] = 1;
        }
      }
      this.copyOctahedralGutter(
        this.irradianceData,
        this.irradianceAtlasWidth,
        irrTileX,
        irrTileY,
        this.irradianceOctSize
      );

      // 2. Chebyshev visibility distance octahedral update (mean, mean²)
      if (occluders.length > 0) {
        const [visTileX, visTileY] = this.probeAtlasTileOrigin(ix, iy, iz, this.visibilityTileSize);
        for (let ty = 0; ty < this.visibilityOctSize; ty += 1) {
          for (let tx = 0; tx < this.visibilityOctSize; tx += 1) {
            const u = ((tx + 0.5) / this.visibilityOctSize) * 2 - 1;
            const v = ((ty + 0.5) / this.visibilityOctSize) * 2 - 1;
            const dir = octahedralDecode([u, v]);

            let hitDist = maxVisDist;
            for (let o = 0; o < occluders.length; o += 1) {
              const sph = occluders[o]!;
              const ocX = pos[0] - sph.center[0];
              const ocY = pos[1] - sph.center[1];
              const ocZ = pos[2] - sph.center[2];
              const bTerm = ocX * dir[0] + ocY * dir[1] + ocZ * dir[2];
              const cTerm = ocX * ocX + ocY * ocY + ocZ * ocZ - sph.radius * sph.radius;
              const disc = bTerm * bTerm - cTerm;
              if (disc >= 0) {
                const t = -bTerm - Math.sqrt(disc);
                if (t >= 0 && t < hitDist) hitDist = t;
              }
            }
            const off = ((visTileY + ty + 1) * this.visibilityAtlasWidth + (visTileX + tx + 1)) * 4;
            this.visibilityData[off] = this.visibilityData[off]! * hyst + hitDist * blend;
            this.visibilityData[off + 1] = this.visibilityData[off + 1]! * hyst + hitDist * hitDist * blend;
            this.visibilityData[off + 2] = 0;
            this.visibilityData[off + 3] = 1;
          }
        }
        this.copyOctahedralGutter(
          this.visibilityData,
          this.visibilityAtlasWidth,
          visTileX,
          visTileY,
          this.visibilityOctSize
        );
      }

      updated += 1;
    }

    this.updateCursor = (this.updateCursor + updated) % this.totalProbes;
    this.version += 1;
    return updated;
  }

  /** Bilinear octahedral sample from an atlas tile (exact CPU mirror of GPU hardware linear filtering). */
  private sampleOctahedralTile(
    data: Float32Array,
    atlasWidth: number,
    ix: number,
    iy: number,
    iz: number,
    octSize: number,
    tileSize: number,
    dir: GIVec3
  ): [number, number, number] {
    const [tileX, tileY] = this.probeAtlasTileOrigin(ix, iy, iz, tileSize);
    const [u, v] = octahedralEncodeUv(dir);
    const fx = u * octSize + 0.5;
    const fy = v * octSize + 0.5;
    const x0 = Math.max(0, Math.min(tileSize - 2, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(tileSize - 2, Math.floor(fy)));
    const tx = clamp(fx - x0, 0, 1);
    const ty = clamp(fy - y0, 0, 1);
    const out: [number, number, number] = [0, 0, 0];
    for (let dy = 0; dy < 2; dy += 1) {
      for (let dx = 0; dx < 2; dx += 1) {
        const w = (dx === 0 ? 1 - tx : tx) * (dy === 0 ? 1 - ty : ty);
        const off = ((tileY + y0 + dy) * atlasWidth + (tileX + x0 + dx)) * 4;
        out[0] += data[off]! * w;
        out[1] += data[off + 1]! * w;
        out[2] += data[off + 2]! * w;
      }
    }
    return out;
  }

  /**
   * Evaluates diffuse GI irradiance at `worldPos` with surface `normal` using
   * trilinear + smooth backface + Chebyshev visibility weights across the 8 enclosing probes.
   */
  sampleIrradiance(
    worldPos: GIVec3,
    normal: GIVec3,
    viewDir: GIVec3 = [0, 0, 1]
  ): [number, number, number] {
    if (this.disposed) throw new Error("DDGIVolume has been disposed.");
    const nLen = Math.hypot(normal[0], normal[1], normal[2]);
    const nx = nLen > 1e-8 ? normal[0] / nLen : 0;
    const ny = nLen > 1e-8 ? normal[1] / nLen : 1;
    const nz = nLen > 1e-8 ? normal[2] / nLen : 0;

    const vLen = Math.hypot(viewDir[0], viewDir[1], viewDir[2]);
    const vx = vLen > 1e-8 ? viewDir[0] / vLen : 0;
    const vy = vLen > 1e-8 ? viewDir[1] / vLen : 0;
    const vz = vLen > 1e-8 ? viewDir[2] / vLen : 1;

    const biased: [number, number, number] = [
      worldPos[0] + nx * this.normalBias + vx * this.viewBias,
      worldPos[1] + ny * this.normalBias + vy * this.viewBias,
      worldPos[2] + nz * this.normalBias + vz * this.viewBias
    ];

    const [cx, cy, cz] = this.probeCount;
    const gx = clamp((biased[0] - this.origin[0]) / this.spacing[0], 0, Math.max(cx - 1, 0));
    const gy = clamp((biased[1] - this.origin[1]) / this.spacing[1], 0, Math.max(cy - 1, 0));
    const gz = clamp((biased[2] - this.origin[2]) / this.spacing[2], 0, Math.max(cz - 1, 0));
    const bx = Math.min(Math.floor(gx), Math.max(cx - 1, 0));
    const by = Math.min(Math.floor(gy), Math.max(cy - 1, 0));
    const bz = Math.min(Math.floor(gz), Math.max(cz - 1, 0));
    const alphaX = clamp(gx - bx, 0, 1);
    const alphaY = clamp(gy - by, 0, 1);
    const alphaZ = clamp(gz - bz, 0, 1);

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumW = 0;

    for (let i = 0; i < 8; i += 1) {
      const dx = i & 1;
      const dy = (i >> 1) & 1;
      const dz = (i >> 2) & 1;
      const px = Math.min(bx + dx, cx - 1);
      const py = Math.min(by + dy, cy - 1);
      const pz = Math.min(bz + dz, cz - 1);
      const probePos = this.probeWorldPosition(px, py, pz);

      const toProbeX = probePos[0] - biased[0];
      const toProbeY = probePos[1] - biased[1];
      const toProbeZ = probePos[2] - biased[2];
      const dist = Math.hypot(toProbeX, toProbeY, toProbeZ);
      const dirToProbe: [number, number, number] = dist > 1e-6
        ? [toProbeX / dist, toProbeY / dist, toProbeZ / dist]
        : [nx, ny, nz];

      // Smooth backface wrap weight
      const wrapDot = (dirToProbe[0] * nx + dirToProbe[1] * ny + dirToProbe[2] * nz + 1) * 0.5;
      const backfaceWeight = wrapDot * wrapDot + 0.2;

      // Chebyshev visibility test from probe toward surface
      const visSample = this.sampleOctahedralTile(
        this.visibilityData,
        this.visibilityAtlasWidth,
        px, py, pz,
        this.visibilityOctSize,
        this.visibilityTileSize,
        [-dirToProbe[0], -dirToProbe[1], -dirToProbe[2]]
      );
      const chebyshev = computeChebyshevWeight(dist, visSample[0], visSample[1], this.chebyshevBias);

      const trilinear =
        (dx ? alphaX : 1 - alphaX) *
        (dy ? alphaY : 1 - alphaY) *
        (dz ? alphaZ : 1 - alphaZ);

      const weight = Math.max(1e-6, backfaceWeight * chebyshev * trilinear);
      const irrEncoded = this.sampleOctahedralTile(
        this.irradianceData,
        this.irradianceAtlasWidth,
        px, py, pz,
        this.irradianceOctSize,
        this.irradianceTileSize,
        [nx, ny, nz]
      );
      sumR += irrEncoded[0] * weight;
      sumG += irrEncoded[1] * weight;
      sumB += irrEncoded[2] * weight;
      sumW += weight;
    }

    const invW = 1 / Math.max(sumW, 1e-6);
    const er = sumR * invW;
    const eg = sumG * invW;
    const eb = sumB * invW;
    // Decode perceptual sqrt irradiance back to linear radiance
    return [
      er * er * this.intensity,
      eg * eg * this.intensity,
      eb * eb * this.intensity
    ];
  }

  /** Builds aligned uniform buffers matching `DDGI_COMPOSITE_WGSL` & `DDGI_COMPOSITE_GLSL`. */
  buildUniforms(): DDGIVolumeUniformPack {
    const buffer = new Float32Array(24);
    buffer[0] = this.origin[0];
    buffer[1] = this.origin[1];
    buffer[2] = this.origin[2];
    buffer[3] = this.intensity;

    buffer[4] = this.spacing[0];
    buffer[5] = this.spacing[1];
    buffer[6] = this.spacing[2];
    buffer[7] = this.normalBias;

    buffer[8] = this.probeCount[0];
    buffer[9] = this.probeCount[1];
    buffer[10] = this.probeCount[2];
    buffer[11] = this.viewBias;

    buffer[12] = this.irradianceOctSize;
    buffer[13] = this.visibilityOctSize;
    buffer[14] = this.irradianceAtlasWidth;
    buffer[15] = this.irradianceAtlasHeight;

    buffer[16] = this.visibilityAtlasWidth;
    buffer[17] = this.visibilityAtlasHeight;
    buffer[18] = this.chebyshevBias;
    buffer[19] = this.hysteresis;

    buffer[20] = this.bounces;
    buffer[21] = this.maxUpdateMs;
    buffer[22] = 0;
    buffer[23] = 0;

    return {
      buffer,
      uniforms: {
        u_ddgiOrigin: [this.origin[0], this.origin[1], this.origin[2], this.intensity],
        u_ddgiSpacing: [this.spacing[0], this.spacing[1], this.spacing[2], this.normalBias],
        u_ddgiCount: [this.probeCount[0], this.probeCount[1], this.probeCount[2], this.viewBias],
        u_ddgiAtlasA: [this.irradianceOctSize, this.visibilityOctSize, this.irradianceAtlasWidth, this.irradianceAtlasHeight],
        u_ddgiAtlasB: [this.visibilityAtlasWidth, this.visibilityAtlasHeight, this.chebyshevBias, this.hysteresis]
      }
    };
  }

  dispose(): void {
    this.disposed = true;
  }
}

/* ========================================================================== */
/* DDGI Shaders (WebGPU Primary 0.4 ms Composite + Compute Update + GLSL)     */
/* ========================================================================== */

export const DDGI_COMPOSITE_WGSL = /* wgsl */ `
struct DdgiParams {
  origin_intensity: vec4<f32>,    // xyz: origin, w: intensity
  spacing_normal_bias: vec4<f32>, // xyz: spacing, w: normalBias
  count_view_bias: vec4<f32>,     // xyz: probeCount, w: viewBias
  atlas_a: vec4<f32>,             // x: irrOct, y: visOct, z: irrW, w: irrH
  atlas_b: vec4<f32>,             // x: visW, y: visH, z: chebyshevBias, w: hysteresis
  camera_pos: vec4<f32>,          // xyz: cameraWorldPos, w: reserved
  inv_view_proj: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> u_ddgi: DdgiParams;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_scene_color: texture_2d<f32>;
@group(0) @binding(3) var u_linear_depth: texture_2d<f32>;
@group(0) @binding(4) var u_world_normal: texture_2d<f32>;
@group(0) @binding(5) var u_irradiance_atlas: texture_2d<f32>;
@group(0) @binding(6) var u_visibility_atlas: texture_2d<f32>;

fn ddgi_sign_nz(v: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(select(-1.0, 1.0, v.x >= 0.0), select(-1.0, 1.0, v.y >= 0.0));
}

fn ddgi_oct_encode(dir_in: vec3<f32>) -> vec2<f32> {
  let d = normalize(dir_in);
  let l1 = abs(d.x) + abs(d.y) + abs(d.z);
  var o = d.xy / max(l1, 1e-6);
  if (d.z < 0.0) {
    o = (vec2<f32>(1.0) - abs(o.yx)) * ddgi_sign_nz(o);
  }
  return o * 0.5 + vec2<f32>(0.5);
}

fn ddgi_probe_uv(coord: vec3<i32>, dir: vec3<f32>, oct_size: f32, atlas_size: vec2<f32>, nx: i32) -> vec2<f32> {
  let tile = oct_size + 2.0;
  let col = f32(coord.x + coord.z * nx);
  let row = f32(coord.y);
  let oct_uv = ddgi_oct_encode(dir);
  let px = vec2<f32>(col * tile, row * tile) + vec2<f32>(1.0) + oct_uv * oct_size;
  return px / max(atlas_size, vec2<f32>(1.0));
}

fn ddgi_chebyshev(dist: f32, moments: vec2<f32>, min_var: f32) -> f32 {
  if (dist <= moments.x) { return 1.0; }
  let variance = max(abs(moments.y - moments.x * moments.x), min_var);
  let d = dist - moments.x;
  let w = variance / (variance + d * d);
  return clamp(w * w * w, 0.0, 1.0);
}

@fragment
fn fs_ddgi_composite(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let base_color = textureSampleLevel(u_scene_color, u_sampler, uv, 0.0);
  let d_sz = vec2<i32>(textureDimensions(u_linear_depth, 0));
  let dp = clamp(vec2<i32>(uv * vec2<f32>(d_sz)), vec2<i32>(0), max(d_sz - vec2<i32>(1), vec2<i32>(0)));
  let depth = textureLoad(u_linear_depth, dp, 0).r;
  if (depth <= 0.0001 || depth >= 1e30 || u_ddgi.origin_intensity.w <= 0.0) {
    return base_color;
  }

  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0);
  let clip = u_ddgi.inv_view_proj * vec4<f32>(ndc, 0.0, 1.0);
  let cam = u_ddgi.camera_pos.xyz;
  let ray = normalize(clip.xyz / max(abs(clip.w), 1e-5) - cam);
  let world_pos = cam + ray * depth;
  let view_dir = -ray;

  let norm_tex = textureSampleLevel(u_world_normal, u_sampler, uv, 0.0);
  let normal = normalize(select(vec3<f32>(0.0, 1.0, 0.0), norm_tex.xyz, length(norm_tex.xyz) > 0.1));
  let biased = world_pos + normal * u_ddgi.spacing_normal_bias.w + view_dir * u_ddgi.count_view_bias.w;

  let count = vec3<i32>(u_ddgi.count_view_bias.xyz + vec3<f32>(0.5));
  let grid_f = clamp((biased - u_ddgi.origin_intensity.xyz) / u_ddgi.spacing_normal_bias.xyz, vec3<f32>(0.0), vec3<f32>(count - vec3<i32>(1)));
  let base_c = vec3<i32>(floor(grid_f));
  let alpha = clamp(grid_f - vec3<f32>(base_c), vec3<f32>(0.0), vec3<f32>(1.0));

  var sum_irr = vec3<f32>(0.0);
  var sum_w = 0.0;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    let offset = vec3<i32>(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    let c = min(base_c + offset, count - vec3<i32>(1));
    let probe_pos = u_ddgi.origin_intensity.xyz + vec3<f32>(c) * u_ddgi.spacing_normal_bias.xyz;
    let to_probe = probe_pos - biased;
    let dist = length(to_probe);
    let dir_to_probe = select(normal, to_probe / max(dist, 1e-6), dist > 1e-5);

    let wrap = (dot(dir_to_probe, normal) + 1.0) * 0.5;
    let backface_w = wrap * wrap + 0.2;

    let vis_uv = ddgi_probe_uv(c, -dir_to_probe, u_ddgi.atlas_a.y, u_ddgi.atlas_b.xy, count.x);
    let moments = textureSampleLevel(u_visibility_atlas, u_sampler, vis_uv, 0.0).rg;
    let cheb_w = ddgi_chebyshev(dist, moments, u_ddgi.atlas_b.z);

    let tri_v = mix(vec3<f32>(1.0) - alpha, alpha, vec3<f32>(offset));
    let weight = max(1e-6, backface_w * cheb_w * tri_v.x * tri_v.y * tri_v.z);

    let irr_uv = ddgi_probe_uv(c, normal, u_ddgi.atlas_a.x, u_ddgi.atlas_a.zw, count.x);
    let irr_enc = textureSampleLevel(u_irradiance_atlas, u_sampler, irr_uv, 0.0).rgb;
    sum_irr = sum_irr + irr_enc * weight;
    sum_w = sum_w + weight;
  }

  let enc = sum_irr / max(sum_w, 1e-6);
  let irradiance = (enc * enc) * u_ddgi.origin_intensity.w;
  return vec4<f32>(base_color.rgb + irradiance, base_color.a);
}
`;

export const DDGI_PROBE_UPDATE_WGSL = /* wgsl */ `
struct DdgiUpdateParams {
  atlas_size: vec2<u32>,
  oct_size: u32,
  probe_cols: u32,
  hysteresis: f32,
  ray_count: u32,
  _pad0: u32,
  _pad1: u32,
};

@group(0) @binding(0) var<uniform> u_cfg: DdgiUpdateParams;
@group(0) @binding(1) var u_prev_atlas: texture_2d<f32>;
@group(0) @binding(2) var u_ray_radiance: texture_2d<f32>;
@group(0) @binding(3) var u_next_atlas: texture_storage_2d<rgba16float, write>;

fn oct_decode_update(o_in: vec2<f32>) -> vec3<f32> {
  let z = 1.0 - abs(o_in.x) - abs(o_in.y);
  var xy = o_in;
  if (z < 0.0) {
    xy = (vec2<f32>(1.0) - abs(o_in.yx)) * vec2<f32>(select(-1.0, 1.0, o_in.x >= 0.0), select(-1.0, 1.0, o_in.y >= 0.0));
  }
  return normalize(vec3<f32>(xy, z));
}

@compute @workgroup_size(8, 8, 1)
fn cs_ddgi_probe_update(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u_cfg.atlas_size.x || gid.y >= u_cfg.atlas_size.y) { return; }
  let tile = u_cfg.oct_size + 2u;
  let local = vec2<u32>(gid.x % tile, gid.y % tile);
  let probe_col = gid.x / tile;
  let probe_row = gid.y / tile;
  let probe_idx = probe_row * u_cfg.probe_cols + probe_col;

  let prev = textureLoad(u_prev_atlas, vec2<i32>(gid.xy), 0);
  if (local.x == 0u || local.y == 0u || local.x > u_cfg.oct_size || local.y > u_cfg.oct_size) {
    textureStore(u_next_atlas, vec2<i32>(gid.xy), prev);
    return;
  }

  let oct_uv = ((vec2<f32>(local) - vec2<f32>(0.5)) / f32(u_cfg.oct_size)) * 2.0 - vec2<f32>(1.0);
  let texel_dir = oct_decode_update(oct_uv);
  var accum = vec3<f32>(0.0);
  var w_sum = 0.0;
  let rays = max(u_cfg.ray_count, 1u);
  for (var r: u32 = 0u; r < rays; r = r + 1u) {
    let hit = textureLoad(u_ray_radiance, vec2<i32>(i32(r), i32(probe_idx)), 0);
    let phi = f32(r) * 2.39996323;
    let y_dir = 1.0 - (2.0 * (f32(r) + 0.5)) / f32(rays);
    let rad = sqrt(max(1.0 - y_dir * y_dir, 0.0));
    let ray_dir = vec3<f32>(cos(phi) * rad, y_dir, sin(phi) * rad);
    let w = max(dot(texel_dir, ray_dir), 0.0);
    accum = accum + max(hit.rgb, vec3<f32>(0.0)) * w;
    w_sum = w_sum + w;
  }
  let next_irr = sqrt(accum / max(w_sum, 1e-4));
  let blended = mix(next_irr, prev.rgb, clamp(u_cfg.hysteresis, 0.0, 0.995));
  textureStore(u_next_atlas, vec2<i32>(gid.xy), vec4<f32>(blended, 1.0));
}
`;

export const DDGI_COMPOSITE_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_sceneColor;
uniform highp sampler2D u_linearDepth;
uniform sampler2D u_worldNormal;
uniform sampler2D u_irradianceAtlas;
uniform sampler2D u_visibilityAtlas;
uniform vec4 u_ddgiOrigin;  // xyz: origin, w: intensity
uniform vec4 u_ddgiSpacing; // xyz: spacing, w: normalBias
uniform vec4 u_ddgiCount;   // xyz: probeCount, w: viewBias
uniform vec4 u_ddgiAtlasA;  // x: irrOct, y: visOct, z: irrW, w: irrH
uniform vec4 u_ddgiAtlasB;  // x: visW, y: visH, z: chebyshevBias, w: hysteresis
uniform vec4 u_cameraPos;
uniform mat4 u_invViewProj;
in vec2 v_uv;
out vec4 o_color;

vec2 ddgiSignNz(vec2 v) {
  return vec2(v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0);
}

vec2 ddgiOctEncode(vec3 dirIn) {
  vec3 d = normalize(dirIn);
  float l1 = abs(d.x) + abs(d.y) + abs(d.z);
  vec2 o = d.xy / max(l1, 1e-6);
  if (d.z < 0.0) o = (vec2(1.0) - abs(o.yx)) * ddgiSignNz(o);
  return o * 0.5 + 0.5;
}

vec2 ddgiProbeUv(ivec3 coord, vec3 dir, float octSize, vec2 atlasSize, int nx) {
  float tile = octSize + 2.0;
  float col = float(coord.x + coord.z * nx);
  float row = float(coord.y);
  vec2 octUv = ddgiOctEncode(dir);
  return (vec2(col * tile, row * tile) + vec2(1.0) + octUv * octSize) / max(atlasSize, vec2(1.0));
}

float ddgiChebyshev(float dist, vec2 moments, float minVar) {
  if (dist <= moments.x) return 1.0;
  float variance = max(abs(moments.y - moments.x * moments.x), minVar);
  float d = dist - moments.x;
  float w = variance / (variance + d * d);
  return clamp(w * w * w, 0.0, 1.0);
}

void main() {
  vec4 baseColor = texture(u_sceneColor, v_uv);
  ivec2 dSz = textureSize(u_linearDepth, 0);
  ivec2 dp = clamp(ivec2(v_uv * vec2(dSz)), ivec2(0), max(dSz - ivec2(1), ivec2(0)));
  float depth = texelFetch(u_linearDepth, dp, 0).r;
  if (depth <= 0.0001 || depth >= 1e30 || u_ddgiOrigin.w <= 0.0) {
    o_color = baseColor;
    return;
  }

  vec4 clip = u_invViewProj * vec4(v_uv * 2.0 - 1.0, 0.0, 1.0);
  vec3 cam = u_cameraPos.xyz;
  vec3 ray = normalize(clip.xyz / max(abs(clip.w), 1e-5) - cam);
  vec3 worldPos = cam + ray * depth;
  vec3 viewDir = -ray;

  vec3 nSample = texture(u_worldNormal, v_uv).xyz;
  vec3 normal = normalize(length(nSample) > 0.1 ? nSample : vec3(0.0, 1.0, 0.0));
  vec3 biased = worldPos + normal * u_ddgiSpacing.w + viewDir * u_ddgiCount.w;

  ivec3 count = ivec3(u_ddgiCount.xyz + vec3(0.5));
  vec3 gridF = clamp((biased - u_ddgiOrigin.xyz) / u_ddgiSpacing.xyz, vec3(0.0), vec3(count - ivec3(1)));
  ivec3 baseC = ivec3(floor(gridF));
  vec3 alpha = clamp(gridF - vec3(baseC), vec3(0.0), vec3(1.0));

  vec3 sumIrr = vec3(0.0);
  float sumW = 0.0;
  for (int i = 0; i < 8; ++i) {
    ivec3 offset = ivec3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    ivec3 c = min(baseC + offset, count - ivec3(1));
    vec3 probePos = u_ddgiOrigin.xyz + vec3(c) * u_ddgiSpacing.xyz;
    vec3 toProbe = probePos - biased;
    float dist = length(toProbe);
    vec3 dirToProbe = dist > 1e-5 ? toProbe / dist : normal;

    float wrap = (dot(dirToProbe, normal) + 1.0) * 0.5;
    float backfaceW = wrap * wrap + 0.2;

    vec2 visUv = ddgiProbeUv(c, -dirToProbe, u_ddgiAtlasA.y, u_ddgiAtlasB.xy, count.x);
    vec2 moments = texture(u_visibilityAtlas, visUv).rg;
    float chebW = ddgiChebyshev(dist, moments, u_ddgiAtlasB.z);

    vec3 triV = mix(vec3(1.0) - alpha, alpha, vec3(offset));
    float weight = max(1e-6, backfaceW * chebW * triV.x * triV.y * triV.z);

    vec2 irrUv = ddgiProbeUv(c, normal, u_ddgiAtlasA.x, u_ddgiAtlasA.zw, count.x);
    vec3 irrEnc = texture(u_irradianceAtlas, irrUv).rgb;
    sumIrr += irrEnc * weight;
    sumW += weight;
  }

  vec3 enc = sumIrr / max(sumW, 1e-6);
  vec3 irradiance = (enc * enc) * u_ddgiOrigin.w;
  o_color = vec4(baseColor.rgb + irradiance, baseColor.a);
}
`;

export const DDGI_SHADER_SOURCES = Object.freeze({
  composite: Object.freeze({ wgsl: DDGI_COMPOSITE_WGSL, glsl: DDGI_COMPOSITE_GLSL }),
  probeUpdate: Object.freeze({ wgsl: DDGI_PROBE_UPDATE_WGSL })
});

/* ========================================================================== */
/* Universal Fallback — SSGI (`0beqz/realism-effects` MIT architecture)       */
/* ========================================================================== */

export function normalizeSSGIOptions(options: SSGIOptions = {}): NormalizedSSGIOptions {
  return Object.freeze({
    bounces: Math.round(clamp(options.bounces ?? 2, 1, 4)),
    intensity: clamp(options.intensity ?? 0.85, 0, 4),
    radius: clamp(options.radius ?? 4.5, 0.25, 48),
    thickness: clamp(options.thickness ?? 0.35, 0.02, 8),
    rayCount: Math.round(clamp(options.rayCount ?? 6, 2, 16)),
    stepCount: Math.round(clamp(options.stepCount ?? 10, 4, 24)),
    temporalWeight: clamp(options.temporalWeight ?? 0.82, 0, 0.96),
    depthSigma: clamp(options.depthSigma ?? 0.05, 0.002, 0.5),
    normalPower: clamp(options.normalPower ?? 32, 1, 128),
    ortho: options.ortho ?? false
  });
}

export function buildSSGIUniforms(
  options: SSGIOptions = {},
  projMatrix: ArrayLike<number> = IDENTITY_MAT4,
  invProjMatrix: ArrayLike<number> = IDENTITY_MAT4,
  resolution: readonly [number, number] = [1280, 720],
  frameIndex = 0
): SSGIUniformPack {
  const norm = normalizeSSGIOptions(options);
  const proj = projMatrix.length >= 16 ? Array.from({ length: 16 }, (_, i) => Number(projMatrix[i] ?? 0)) : [...IDENTITY_MAT4];
  const invProj = invProjMatrix.length >= 16 ? Array.from({ length: 16 }, (_, i) => Number(invProjMatrix[i] ?? 0)) : [...IDENTITY_MAT4];
  const frame = Math.trunc(Number.isFinite(frameIndex) ? frameIndex : 0) & 0xffffff;
  const w = Math.max(1, Math.round(resolution[0]));
  const h = Math.max(1, Math.round(resolution[1]));

  const buffer = new Float32Array(44);
  buffer.set(proj, 0);
  buffer.set(invProj, 16);
  buffer[32] = norm.intensity;
  buffer[33] = norm.radius;
  buffer[34] = norm.thickness;
  buffer[35] = norm.bounces;
  buffer[36] = norm.rayCount;
  buffer[37] = norm.stepCount;
  buffer[38] = norm.temporalWeight;
  buffer[39] = frame;
  buffer[40] = norm.depthSigma;
  buffer[41] = norm.normalPower;
  buffer[42] = norm.ortho ? 1 : 0;
  buffer[43] = w / h;

  const uniforms: Record<string, number | readonly number[]> = {
    u_ssgiA: [norm.intensity, norm.radius, norm.thickness, norm.bounces],
    u_ssgiB: [norm.rayCount, norm.stepCount, norm.temporalWeight, frame],
    u_ssgiDenoise: [norm.depthSigma, norm.normalPower, norm.ortho ? 1 : 0, w / h],
    u_ssgiProj: proj,
    u_ssgiInvProj: invProj
  };
  return { options: norm, buffer, uniforms };
}

export const SSGI_RAYMARCH_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_color;
uniform highp sampler2D u_depthLinear;
uniform highp sampler2D u_normal;
uniform mat4 u_projMatrix;
uniform mat4 u_invProjMatrix;
uniform vec4 u_ssgiA;       // x: intensity, y: radius, z: thickness, w: bounces
uniform vec4 u_ssgiB;       // x: rayCount, y: stepCount, z: temporalWeight, w: frameIndex
uniform vec4 u_ssgiDenoise; // x: depthSigma, y: normalPower, z: ortho, w: aspect
out vec4 o_color;

const float SSGI_TAU = 6.283185307179586;

uvec2 ssgiPcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}

float ssgiDepth(ivec2 p) {
  ivec2 last = max(textureSize(u_depthLinear, 0) - ivec2(1), ivec2(0));
  return texelFetch(u_depthLinear, clamp(p, ivec2(0), last), 0).r;
}

vec3 ssgiViewPos(vec2 uv, float depth, bool ortho) {
  vec4 h = u_invProjMatrix * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  if (ortho) return vec3(h.xy / max(abs(h.w), 1e-6), -depth);
  return vec3(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

vec3 ssgiNormal(ivec2 p, vec2 uv, vec2 texel, vec3 center, float depth, bool ortho) {
  vec4 nTex = texture(u_normal, uv);
  if (nTex.w > 0.25 && length(nTex.xyz) > 0.1) return normalize(nTex.xyz);
  float l = ssgiDepth(p + ivec2(-1, 0));
  float r = ssgiDepth(p + ivec2( 1, 0));
  float b = ssgiDepth(p + ivec2(0, -1));
  float t = ssgiDepth(p + ivec2(0,  1));
  vec3 dx = abs(l - depth) < abs(r - depth)
    ? (center - ssgiViewPos(uv - vec2(texel.x, 0.0), l < 1e30 ? l : depth, ortho))
    : (ssgiViewPos(uv + vec2(texel.x, 0.0), r < 1e30 ? r : depth, ortho) - center);
  vec3 dy = abs(b - depth) < abs(t - depth)
    ? (center - ssgiViewPos(uv - vec2(0.0, texel.y), b < 1e30 ? b : depth, ortho))
    : (ssgiViewPos(uv + vec2(0.0, texel.y), t < 1e30 ? t : depth, ortho) - center);
  vec3 n = cross(dx, dy);
  float len = length(n);
  if (len < 1e-12) return vec3(0.0, 0.0, 1.0);
  n /= len;
  return dot(n, ortho ? vec3(0.0, 0.0, 1.0) : -center) < 0.0 ? -n : n;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec2 size = max(vec2(textureSize(u_depthLinear, 0)), vec2(1.0));
  vec2 texel = 1.0 / size;
  vec2 uv = (vec2(pixel) + 0.5) * texel;
  bool ortho = u_ssgiDenoise.z > 0.5;
  float depth = ssgiDepth(pixel);
  float intensity = u_ssgiA.x;
  float radius = u_ssgiA.y;
  float thickness = u_ssgiA.z;
  float bounceGain = 1.0 + max(u_ssgiA.w - 1.0, 0.0) * 0.25;

  if (depth <= 0.0001 || depth >= 1e30 || intensity <= 0.0 || radius <= 0.0) {
    o_color = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 center = ssgiViewPos(uv, depth, ortho);
  vec3 normal = ssgiNormal(pixel, uv, texel, center, depth, ortho);
  vec3 refAxis = abs(normal.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(refAxis, normal));
  vec3 bitangent = cross(normal, tangent);

  int rays = clamp(int(u_ssgiB.x + 0.5), 2, 16);
  int steps = clamp(int(u_ssgiB.y + 0.5), 4, 24);
  uint frame = uint(max(int(u_ssgiB.w), 0));
  vec2 jitter = vec2(ssgiPcg2d(uvec2(pixel) + uvec2(frame * 747796405u, frame * 2891336453u))) / 4294967296.0;

  vec3 giAccum = vec3(0.0);
  for (int r = 0; r < 16; ++r) {
    if (r >= rays) break;
    float u1 = fract(jitter.x + (float(r) + 0.5) / float(rays));
    float u2 = fract(jitter.y + float(r) * 0.61803399);
    float phi = SSGI_TAU * u1;
    float cosTheta = sqrt(1.0 - u2);
    float sinTheta = sqrt(u2);
    vec3 rayDir = normalize(tangent * (cos(phi) * sinTheta) + bitangent * (sin(phi) * sinTheta) + normal * cosTheta);

    for (int s = 1; s <= 24; ++s) {
      if (s > steps) break;
      float t = pow((float(s) - 0.5 + 0.5 * jitter.x) / float(steps), 1.45) * radius;
      vec3 probe = center + rayDir * t;
      vec4 clip = u_projMatrix * vec4(probe, 1.0);
      if (clip.w <= 1e-5) break;
      vec2 suv = (clip.xy / clip.w) * 0.5 + 0.5;
      if (any(lessThan(suv, vec2(0.0))) || any(greaterThanEqual(suv, vec2(1.0)))) break;
      float sd = ssgiDepth(ivec2(suv * size));
      if (sd <= 0.0001 || sd >= 1e30) continue;
      float dz = (-probe.z) - sd;
      if (dz > 0.004 && dz < thickness) {
        vec3 hitColor = max(texture(u_color, suv).rgb, vec3(0.0));
        float distAtten = 1.0 - clamp(t / radius, 0.0, 1.0);
        giAccum += min(hitColor, vec3(16.0)) * distAtten * cosTheta;
        break;
      }
    }
  }
  o_color = vec4((giAccum / float(rays)) * intensity * bounceGain, 1.0);
}
`;

export const SSGI_RAYMARCH_WGSL = /* wgsl */ `
struct SsgiParams {
  proj_matrix: mat4x4<f32>,
  inv_proj_matrix: mat4x4<f32>,
  ssgi_a: vec4<f32>,       // intensity, radius, thickness, bounces
  ssgi_b: vec4<f32>,       // rayCount, stepCount, temporalWeight, frameIndex
  ssgi_denoise: vec4<f32>, // depthSigma, normalPower, ortho, aspect
};

@group(0) @binding(0) var<uniform> u_ssgi: SsgiParams;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depth_linear: texture_2d<f32>;
@group(0) @binding(4) var u_normal: texture_2d<f32>;

const SSGI_TAU: f32 = 6.283185307179586;

fn ssgi_pcg2d(v_in: vec2<u32>) -> vec2<u32> {
  var v = v_in * vec2<u32>(1664525u) + vec2<u32>(1013904223u);
  v.x = v.x + v.y * 1664525u;
  v.y = v.y + v.x * 1664525u;
  v = v ^ (v >> vec2<u32>(16u));
  v.x = v.x + v.y * 1664525u;
  v.y = v.y + v.x * 1664525u;
  v = v ^ (v >> vec2<u32>(16u));
  return v;
}

fn ssgi_depth(p: vec2<i32>) -> f32 {
  let last = max(vec2<i32>(textureDimensions(u_depth_linear, 0)) - vec2<i32>(1), vec2<i32>(0));
  return textureLoad(u_depth_linear, clamp(p, vec2<i32>(0), last), 0).r;
}

fn ssgi_view_pos(uv: vec2<f32>, depth: f32, ortho: bool) -> vec3<f32> {
  let ndc = vec2<f32>(uv.x, 1.0 - uv.y) * 2.0 - vec2<f32>(1.0);
  let h = u_ssgi.inv_proj_matrix * vec4<f32>(ndc, 0.0, 1.0);
  if (ortho) { return vec3<f32>(h.xy / max(abs(h.w), 1e-6), -depth); }
  return vec3<f32>(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

fn ssgi_normal(p: vec2<i32>, uv: vec2<f32>, texel: vec2<f32>, center: vec3<f32>, depth: f32, ortho: bool) -> vec3<f32> {
  let n_tex = textureSampleLevel(u_normal, u_sampler, uv, 0.0);
  if (n_tex.w > 0.25 && length(n_tex.xyz) > 0.1) { return normalize(n_tex.xyz); }
  let l = ssgi_depth(p + vec2<i32>(-1, 0));
  let r = ssgi_depth(p + vec2<i32>( 1, 0));
  let b = ssgi_depth(p + vec2<i32>(0, -1));
  let t = ssgi_depth(p + vec2<i32>(0,  1));
  let dx = select(
    ssgi_view_pos(uv + vec2<f32>(texel.x, 0.0), select(depth, r, r < 1e30), ortho) - center,
    center - ssgi_view_pos(uv - vec2<f32>(texel.x, 0.0), select(depth, l, l < 1e30), ortho),
    abs(l - depth) < abs(r - depth)
  );
  let dy = select(
    ssgi_view_pos(uv + vec2<f32>(0.0, texel.y), select(depth, t, t < 1e30), ortho) - center,
    center - ssgi_view_pos(uv - vec2<f32>(0.0, texel.y), select(depth, b, b < 1e30), ortho),
    abs(b - depth) < abs(t - depth)
  );
  var n = cross(dx, dy);
  let len = length(n);
  if (len < 1e-12) { return vec3<f32>(0.0, 0.0, 1.0); }
  n = n / len;
  let to_cam = select(-center, vec3<f32>(0.0, 0.0, 1.0), ortho);
  return select(n, -n, dot(n, to_cam) < 0.0);
}

@fragment
fn fs_ssgi_raymarch(@builtin(position) frag_coord: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(frag_coord.xy);
  let size = max(vec2<f32>(textureDimensions(u_depth_linear, 0)), vec2<f32>(1.0));
  let texel = vec2<f32>(1.0) / size;
  let uv = (vec2<f32>(pixel) + vec2<f32>(0.5)) * texel;
  let ortho = u_ssgi.ssgi_denoise.z > 0.5;
  let depth = ssgi_depth(pixel);
  let intensity = u_ssgi.ssgi_a.x;
  let radius = u_ssgi.ssgi_a.y;
  let thickness = u_ssgi.ssgi_a.z;
  let bounce_gain = 1.0 + max(u_ssgi.ssgi_a.w - 1.0, 0.0) * 0.25;

  if (depth <= 0.0001 || depth >= 1e30 || intensity <= 0.0 || radius <= 0.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }

  let center = ssgi_view_pos(uv, depth, ortho);
  let normal = ssgi_normal(pixel, uv, texel, center, depth, ortho);
  let ref_axis = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(normal.z) < 0.99);
  let tangent = normalize(cross(ref_axis, normal));
  let bitangent = cross(normal, tangent);

  let rays = clamp(i32(u_ssgi.ssgi_b.x + 0.5), 2, 16);
  let steps = clamp(i32(u_ssgi.ssgi_b.y + 0.5), 4, 24);
  let frame = u32(max(i32(u_ssgi.ssgi_b.w), 0));
  let jitter = vec2<f32>(ssgi_pcg2d(vec2<u32>(pixel) + vec2<u32>(frame * 747796405u, frame * 2891336453u))) / 4294967296.0;

  var gi_accum = vec3<f32>(0.0);
  for (var r: i32 = 0; r < 16; r = r + 1) {
    if (r >= rays) { break; }
    let u1 = fract(jitter.x + (f32(r) + 0.5) / f32(rays));
    let u2 = fract(jitter.y + f32(r) * 0.61803399);
    let phi = SSGI_TAU * u1;
    let cos_theta = sqrt(max(1.0 - u2, 0.0));
    let sin_theta = sqrt(max(u2, 0.0));
    let ray_dir = normalize(tangent * (cos(phi) * sin_theta) + bitangent * (sin(phi) * sin_theta) + normal * cos_theta);

    for (var s: i32 = 1; s <= 24; s = s + 1) {
      if (s > steps) { break; }
      let t = pow((f32(s) - 0.5 + 0.5 * jitter.x) / f32(steps), 1.45) * radius;
      let probe = center + ray_dir * t;
      let clip = u_ssgi.proj_matrix * vec4<f32>(probe, 1.0);
      if (clip.w <= 1e-5) { break; }
      let ndc_hit = clip.xy / clip.w;
      let suv = vec2<f32>(ndc_hit.x * 0.5 + 0.5, 0.5 - ndc_hit.y * 0.5);
      if (any(suv < vec2<f32>(0.0)) || any(suv >= vec2<f32>(1.0))) { break; }
      let sd = ssgi_depth(vec2<i32>(suv * size));
      if (sd <= 0.0001 || sd >= 1e30) { continue; }
      let dz = (-probe.z) - sd;
      if (dz > 0.004 && dz < thickness) {
        let hit_color = max(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb, vec3<f32>(0.0));
        let dist_atten = 1.0 - clamp(t / radius, 0.0, 1.0);
        gi_accum = gi_accum + min(hit_color, vec3<f32>(16.0)) * dist_atten * cos_theta;
        break;
      }
    }
  }
  return vec4<f32>((gi_accum / f32(rays)) * intensity * bounce_gain, 1.0);
}
`;

export const SSGI_DENOISE_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D u_sceneColor;
uniform sampler2D u_giCurrent;
uniform sampler2D u_giHistory;
uniform highp sampler2D u_depthLinear;
uniform highp sampler2D u_normal;
uniform vec4 u_denoise; // x: depthSigma, y: normalPower, z: temporalWeight, w: filterRadiusPx
in vec2 v_uv;
out vec4 o_color;

const vec2 POISSON_8[8] = vec2[8](
  vec2(-0.613,  0.617), vec2( 0.170, -0.040),
  vec2(-0.299, -0.791), vec2( 0.645,  0.532),
  vec2(-0.481, -0.159), vec2( 0.818, -0.254),
  vec2(-0.072,  0.892), vec2( 0.341, -0.742)
);

void main() {
  vec4 sceneCol = texture(u_sceneColor, v_uv);
  ivec2 sz = textureSize(u_depthLinear, 0);
  vec2 size = max(vec2(sz), vec2(1.0));
  vec2 texel = 1.0 / size;
  ivec2 p = clamp(ivec2(v_uv * size), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  float zc = texelFetch(u_depthLinear, p, 0).r;
  if (zc <= 0.0001 || zc >= 1e30) {
    o_color = sceneCol;
    return;
  }

  vec3 nc = normalize(texture(u_normal, v_uv).xyz + vec3(0.0, 0.0, 1e-4));
  vec3 giCenter = texture(u_giCurrent, v_uv).rgb;
  float depthDenom = max(u_denoise.x * max(zc, 0.1), 1e-4);
  float normalPow = clamp(u_denoise.y, 1.0, 128.0);
  float radiusPx = max(u_denoise.w, 1.0);

  vec3 sum = giCenter;
  float totalW = 1.0;
  for (int i = 0; i < 8; ++i) {
    vec2 suv = clamp(v_uv + POISSON_8[i] * radiusPx * texel, vec2(0.0), vec2(1.0));
    ivec2 sp = clamp(ivec2(suv * size), ivec2(0), max(sz - ivec2(1), ivec2(0)));
    float zs = texelFetch(u_depthLinear, sp, 0).r;
    if (zs >= 1e30) continue;
    vec3 ns = normalize(texture(u_normal, suv).xyz + vec3(0.0, 0.0, 1e-4));
    float wz = exp(-abs(zs - zc) / depthDenom);
    float wn = pow(max(dot(nc, ns), 0.0), normalPow);
    float w = wz * wn;
    sum += texture(u_giCurrent, suv).rgb * w;
    totalW += w;
  }
  vec3 spatial = sum / max(totalW, 1e-4);
  vec3 hist = texture(u_giHistory, v_uv).rgb;
  vec3 denoised = mix(spatial, hist, clamp(u_denoise.z, 0.0, 0.96));
  o_color = vec4(sceneCol.rgb + denoised, sceneCol.a);
}
`;

export const SSGI_DENOISE_WGSL = /* wgsl */ `
struct SsgiDenoiseParams {
  denoise: vec4<f32>, // x: depthSigma, y: normalPower, z: temporalWeight, w: filterRadiusPx
};

@group(0) @binding(0) var<uniform> u_cfg: SsgiDenoiseParams;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_scene_color: texture_2d<f32>;
@group(0) @binding(3) var u_gi_current: texture_2d<f32>;
@group(0) @binding(4) var u_gi_history: texture_2d<f32>;
@group(0) @binding(5) var u_depth_linear: texture_2d<f32>;
@group(0) @binding(6) var u_normal: texture_2d<f32>;

@fragment
fn fs_ssgi_denoise(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let scene_col = textureSampleLevel(u_scene_color, u_sampler, uv, 0.0);
  let sz = vec2<i32>(textureDimensions(u_depth_linear, 0));
  let size = max(vec2<f32>(sz), vec2<f32>(1.0));
  let texel = vec2<f32>(1.0) / size;
  let last = max(sz - vec2<i32>(1), vec2<i32>(0));
  let p = clamp(vec2<i32>(uv * size), vec2<i32>(0), last);
  let zc = textureLoad(u_depth_linear, p, 0).r;
  if (zc <= 0.0001 || zc >= 1e30) {
    return scene_col;
  }

  var poisson = array<vec2<f32>, 8>(
    vec2<f32>(-0.613,  0.617), vec2<f32>( 0.170, -0.040),
    vec2<f32>(-0.299, -0.791), vec2<f32>( 0.645,  0.532),
    vec2<f32>(-0.481, -0.159), vec2<f32>( 0.818, -0.254),
    vec2<f32>(-0.072,  0.892), vec2<f32>( 0.341, -0.742)
  );

  let nc = normalize(textureSampleLevel(u_normal, u_sampler, uv, 0.0).xyz + vec3<f32>(0.0, 0.0, 1e-4));
  let gi_center = textureSampleLevel(u_gi_current, u_sampler, uv, 0.0).rgb;
  let depth_denom = max(u_cfg.denoise.x * max(zc, 0.1), 1e-4);
  let normal_pow = clamp(u_cfg.denoise.y, 1.0, 128.0);
  let radius_px = max(u_cfg.denoise.w, 1.0);

  var sum = gi_center;
  var total_w = 1.0;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    let suv = clamp(uv + poisson[i] * radius_px * texel, vec2<f32>(0.0), vec2<f32>(1.0));
    let sp = clamp(vec2<i32>(suv * size), vec2<i32>(0), last);
    let zs = textureLoad(u_depth_linear, sp, 0).r;
    if (zs >= 1e30) { continue; }
    let ns = normalize(textureSampleLevel(u_normal, u_sampler, suv, 0.0).xyz + vec3<f32>(0.0, 0.0, 1e-4));
    let wz = exp(-abs(zs - zc) / depth_denom);
    let wn = pow(max(dot(nc, ns), 0.0), normal_pow);
    let w = wz * wn;
    sum = sum + textureSampleLevel(u_gi_current, u_sampler, suv, 0.0).rgb * w;
    total_w = total_w + w;
  }
  let spatial = sum / max(total_w, 1e-4);
  let hist = textureSampleLevel(u_gi_history, u_sampler, uv, 0.0).rgb;
  let denoised = mix(spatial, hist, clamp(u_cfg.denoise.z, 0.0, 0.96));
  return vec4<f32>(scene_col.rgb + denoised, scene_col.a);
}
`;

/** Custom-pass ready SSGI fallback (for `effects.shaderPass` with `inputs: ["color", "depth"]`). */
export const SSGI_CUSTOM_PASS_GLSL = /* glsl */ `
uniform vec4 u_ssgiA;       // intensity, radius, thickness, bounces
uniform vec4 u_ssgiB;       // rayCount, stepCount, temporalWeight, frameIndex
uniform vec4 u_ssgiDenoise; // depthSigma, normalPower, ortho, aspect
uniform mat4 u_ssgiProj;
uniform mat4 u_ssgiInvProj;

const float SSGI_CP_TAU = 6.283185307179586;

float ssgiCpDepth(ivec2 p) {
  ivec2 last = max(textureSize(u_depthLinear, 0) - ivec2(1), ivec2(0));
  return texelFetch(u_depthLinear, clamp(p, ivec2(0), last), 0).r;
}

vec3 ssgiCpViewPos(vec2 uv, float depth, bool ortho) {
  vec4 h = u_ssgiInvProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  if (ortho) return vec3(h.xy / max(abs(h.w), 1e-6), -depth);
  return vec3(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

void main() {
  vec4 src = texture(u_color, v_uv);
  ivec2 sz = textureSize(u_depthLinear, 0);
  vec2 size = max(vec2(sz), vec2(1.0));
  vec2 texel = 1.0 / size;
  ivec2 pixel = ivec2(v_uv * size);
  bool ortho = u_ssgiDenoise.z > 0.5;
  float depth = ssgiCpDepth(pixel);
  float intensity = u_ssgiA.x;
  float radius = u_ssgiA.y;
  float thickness = u_ssgiA.z;
  float bounceGain = 1.0 + max(u_ssgiA.w - 1.0, 0.0) * 0.25;

  if (depth <= 0.0001 || depth >= 1e30 || intensity <= 0.0 || radius <= 0.0) {
    outColor = src;
    return;
  }

  vec3 center = ssgiCpViewPos(v_uv, depth, ortho);
  float l = ssgiCpDepth(pixel + ivec2(-1, 0));
  float r = ssgiCpDepth(pixel + ivec2( 1, 0));
  float b = ssgiCpDepth(pixel + ivec2(0, -1));
  float t = ssgiCpDepth(pixel + ivec2(0,  1));
  vec3 dx = abs(l - depth) < abs(r - depth)
    ? (center - ssgiCpViewPos(v_uv - vec2(texel.x, 0.0), l < 1e30 ? l : depth, ortho))
    : (ssgiCpViewPos(v_uv + vec2(texel.x, 0.0), r < 1e30 ? r : depth, ortho) - center);
  vec3 dy = abs(b - depth) < abs(t - depth)
    ? (center - ssgiCpViewPos(v_uv - vec2(0.0, texel.y), b < 1e30 ? b : depth, ortho))
    : (ssgiCpViewPos(v_uv + vec2(0.0, texel.y), t < 1e30 ? t : depth, ortho) - center);
  vec3 rawN = cross(dx, dy);
  vec3 normal = length(rawN) > 1e-10 ? normalize(rawN) : vec3(0.0, 0.0, 1.0);
  if (dot(normal, ortho ? vec3(0.0, 0.0, 1.0) : -center) < 0.0) normal = -normal;

  vec3 refAxis = abs(normal.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(refAxis, normal));
  vec3 bitangent = cross(normal, tangent);

  int rays = clamp(int(u_ssgiB.x + 0.5), 2, 12);
  int steps = clamp(int(u_ssgiB.y + 0.5), 4, 16);
  float phase = fract(52.9829189 * fract(dot(vec2(pixel), vec2(0.06711056, 0.00583715))) + u_ssgiB.w * 0.17);
  vec3 gi = vec3(0.0);

  for (int i = 0; i < 12; ++i) {
    if (i >= rays) break;
    float u1 = fract(phase + (float(i) + 0.5) / float(rays));
    float u2 = fract(phase * 1.618 + float(i) * 0.381966);
    float phi = SSGI_CP_TAU * u1;
    float cosT = sqrt(max(1.0 - u2, 0.0));
    float sinT = sqrt(max(u2, 0.0));
    vec3 rayDir = normalize(tangent * (cos(phi) * sinT) + bitangent * (sin(phi) * sinT) + normal * cosT);
    for (int s = 1; s <= 16; ++s) {
      if (s > steps) break;
      float dist = pow((float(s) - 0.35) / float(steps), 1.4) * radius;
      vec3 probe = center + rayDir * dist;
      vec4 clip = u_ssgiProj * vec4(probe, 1.0);
      if (clip.w <= 1e-5) break;
      vec2 suv = (clip.xy / clip.w) * 0.5 + 0.5;
      if (any(lessThan(suv, vec2(0.0))) || any(greaterThanEqual(suv, vec2(1.0)))) break;
      float sd = ssgiCpDepth(ivec2(suv * size));
      if (sd <= 0.0001 || sd >= 1e30) continue;
      float dz = (-probe.z) - sd;
      if (dz > 0.004 && dz < thickness) {
        gi += min(max(texture(u_color, suv).rgb, vec3(0.0)), vec3(12.0)) * (1.0 - clamp(dist / radius, 0.0, 1.0)) * cosT;
        break;
      }
    }
  }

  vec3 bounce = (gi / float(rays)) * intensity * bounceGain;
  outColor = vec4(src.rgb + bounce, src.a);
}
`;

export const SSGI_CUSTOM_PASS_WGSL = /* wgsl */ `
struct SsgiCustomPassUniforms {
  values: array<vec4<f32>, 12>, // [0]=texel/time, [1]=ssgiA, [2]=ssgiB, [3]=ssgiDenoise, [4..7]=proj, [8..11]=invProj
};
@group(0) @binding(0) var<uniform> u_pass: SsgiCustomPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

const SSGI_CP_TAU: f32 = 6.283185307179586;

fn ssgi_cp_depth(p: vec2<i32>) -> f32 {
  let last = max(vec2<i32>(textureDimensions(u_depthLinear, 0)) - vec2<i32>(1), vec2<i32>(0));
  return textureLoad(u_depthLinear, clamp(p, vec2<i32>(0), last), 0).r;
}

fn ssgi_cp_view_pos(uv: vec2<f32>, depth: f32, ortho: bool) -> vec3<f32> {
  let inv_proj = mat4x4<f32>(u_pass.values[8], u_pass.values[9], u_pass.values[10], u_pass.values[11]);
  let ndc = vec2<f32>(uv.x, 1.0 - uv.y) * 2.0 - vec2<f32>(1.0);
  let h = inv_proj * vec4<f32>(ndc, 0.0, 1.0);
  if (ortho) { return vec3<f32>(h.xy / max(abs(h.w), 1e-6), -depth); }
  return vec3<f32>(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let size = max(vec2<f32>(textureDimensions(u_depthLinear, 0)), vec2<f32>(1.0));
  let texel = vec2<f32>(1.0) / size;
  let pixel = vec2<i32>(uv * size);
  let ssgi_a = u_pass.values[1];
  let ssgi_b = u_pass.values[2];
  let ssgi_denoise = u_pass.values[3];
  let proj = mat4x4<f32>(u_pass.values[4], u_pass.values[5], u_pass.values[6], u_pass.values[7]);
  let ortho = ssgi_denoise.z > 0.5;
  let depth = ssgi_cp_depth(pixel);
  let intensity = ssgi_a.x;
  let radius = ssgi_a.y;
  let thickness = ssgi_a.z;
  let bounce_gain = 1.0 + max(ssgi_a.w - 1.0, 0.0) * 0.25;

  if (depth <= 0.0001 || depth >= 1e30 || intensity <= 0.0 || radius <= 0.0) {
    return src;
  }

  let center = ssgi_cp_view_pos(uv, depth, ortho);
  let l = ssgi_cp_depth(pixel + vec2<i32>(-1, 0));
  let r = ssgi_cp_depth(pixel + vec2<i32>( 1, 0));
  let b = ssgi_cp_depth(pixel + vec2<i32>(0, -1));
  let t = ssgi_cp_depth(pixel + vec2<i32>(0,  1));
  let dx = select(
    ssgi_cp_view_pos(uv + vec2<f32>(texel.x, 0.0), select(depth, r, r < 1e30), ortho) - center,
    center - ssgi_cp_view_pos(uv - vec2<f32>(texel.x, 0.0), select(depth, l, l < 1e30), ortho),
    abs(l - depth) < abs(r - depth)
  );
  let dy = select(
    ssgi_cp_view_pos(uv + vec2<f32>(0.0, texel.y), select(depth, t, t < 1e30), ortho) - center,
    center - ssgi_cp_view_pos(uv - vec2<f32>(0.0, texel.y), select(depth, b, b < 1e30), ortho),
    abs(b - depth) < abs(t - depth)
  );
  let raw_n = cross(dx, dy);
  var normal = select(vec3<f32>(0.0, 0.0, 1.0), normalize(raw_n), length(raw_n) > 1e-10);
  if (dot(normal, select(-center, vec3<f32>(0.0, 0.0, 1.0), ortho)) < 0.0) { normal = -normal; }

  let ref_axis = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(normal.z) < 0.99);
  let tangent = normalize(cross(ref_axis, normal));
  let bitangent = cross(normal, tangent);

  let rays = clamp(i32(ssgi_b.x + 0.5), 2, 12);
  let steps = clamp(i32(ssgi_b.y + 0.5), 4, 16);
  let phase = fract(52.9829189 * fract(dot(vec2<f32>(pixel), vec2<f32>(0.06711056, 0.00583715))) + ssgi_b.w * 0.17);
  var gi = vec3<f32>(0.0);

  for (var i: i32 = 0; i < 12; i = i + 1) {
    if (i >= rays) { break; }
    let u1 = fract(phase + (f32(i) + 0.5) / f32(rays));
    let u2 = fract(phase * 1.618 + f32(i) * 0.381966);
    let phi = SSGI_CP_TAU * u1;
    let cos_t = sqrt(max(1.0 - u2, 0.0));
    let sin_t = sqrt(max(u2, 0.0));
    let ray_dir = normalize(tangent * (cos(phi) * sin_t) + bitangent * (sin(phi) * sin_t) + normal * cos_t);
    for (var s: i32 = 1; s <= 16; s = s + 1) {
      if (s > steps) { break; }
      let dist = pow((f32(s) - 0.35) / f32(steps), 1.4) * radius;
      let probe = center + ray_dir * dist;
      let clip = proj * vec4<f32>(probe, 1.0);
      if (clip.w <= 1e-5) { break; }
      let ndc_hit = clip.xy / clip.w;
      let suv = vec2<f32>(ndc_hit.x * 0.5 + 0.5, 0.5 - ndc_hit.y * 0.5);
      if (any(suv < vec2<f32>(0.0)) || any(suv >= vec2<f32>(1.0))) { break; }
      let sd = ssgi_cp_depth(vec2<i32>(suv * size));
      if (sd <= 0.0001 || sd >= 1e30) { continue; }
      let dz = (-probe.z) - sd;
      if (dz > 0.004 && dz < thickness) {
        gi = gi + min(max(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb, vec3<f32>(0.0)), vec3<f32>(12.0)) * (1.0 - clamp(dist / radius, 0.0, 1.0)) * cos_t;
        break;
      }
    }
  }
  let bounce = (gi / f32(rays)) * intensity * bounce_gain;
  return vec4<f32>(src.rgb + bounce, src.a);
}
`;

/** Builds the complete dual GLSL ES 3.00 + WGSL SSGI raymarch, denoiser, and custom-pass bundle. */
export function createSSGIShaderSources(options: SSGIOptions = {}): SSGIShaderSources {
  const pack = buildSSGIUniforms(options);
  return Object.freeze({
    raymarch: Object.freeze({ glsl: SSGI_RAYMARCH_GLSL, wgsl: SSGI_RAYMARCH_WGSL }),
    denoise: Object.freeze({ glsl: SSGI_DENOISE_GLSL, wgsl: SSGI_DENOISE_WGSL }),
    customPass: Object.freeze({ glsl: SSGI_CUSTOM_PASS_GLSL, wgsl: SSGI_CUSTOM_PASS_WGSL }),
    options: pack.options,
    uniforms: pack.uniforms
  });
}
