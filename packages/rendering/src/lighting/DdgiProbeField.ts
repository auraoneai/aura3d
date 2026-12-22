/**
 * DDGI (dynamic diffuse global illumination) probe field: a 3D grid of probes, each storing octahedral
 * irradiance and Chebyshev visibility (mean and mean-squared hit distance) tiles, updated by ray tracing the
 * scene BVH (`SceneRayTracer`) on a per-frame time budget and sampled in the forward lighting of both backends.
 *
 * Per update a probe traces `raysPerProbe` rays on a randomly rotated spherical Fibonacci lattice. A ray that hits
 * a front face returns `emission + albedo / π · (direct irradiance + the field's own irradiance at the hit)`, so
 * every update adds one bounce (multi-bounce converges over updates). A ray that misses returns `skyRadiance`.
 * Irradiance texels store `sqrt(E)` (E = π · cosine-weighted mean radiance) blended with `hysteresis`; visibility
 * texels store the `cos^16`-weighted mean distance and squared distance. A probe whose rays hit back faces more
 * than 25 % of the time sits inside geometry: it is marked inactive (alpha 0) and shading ignores it.
 *
 * The packed RGBA32F texture holds the irradiance atlas in rows `[0, irradianceAtlasHeight)` and the visibility
 * atlas below it. Both atlases lay probes out with column `x + z · nx` and row `y`, each tile carrying a one-texel
 * octahedral border. Shaders fetch exact texels and filter manually (`DDGI_SAMPLE_GLSL` / `DDGI_SAMPLE_WGSL`).
 */
import { Texture } from "../Texture";
import { DDGIVolume, octahedralDecode, type DDGIVolumeOptions } from "./DiffuseGI";
import { NativeLightingResourceEvents, type NativeLightingResourceChange } from "./NativeLightingResourceEvents";
import { sphericalFibonacci, type SceneRayTracer, type SceneTraceLight, type TraceVec3 } from "./SceneRayTracer";

export interface DDGIProbeFieldOptions extends DDGIVolumeOptions {
  /** Rays traced per probe update in [16, 256] (default 64). */
  readonly raysPerProbe?: number;
  /** Radiance returned by rays that leave the scene (linear RGB, default `[0.25, 0.3, 0.38]`). */
  readonly skyRadiance?: TraceVec3;
}

/** Uploadable state of a probe field for a renderer consumer. */
export interface DDGIProbeFieldRenderData {
  readonly texture: Texture;
  readonly origin: TraceVec3;
  readonly spacing: TraceVec3;
  readonly probeCount: readonly [number, number, number];
  readonly irradianceOctSize: number;
  readonly visibilityOctSize: number;
  readonly irradianceAtlasHeight: number;
  readonly normalBias: number;
  readonly chebyshevBias: number;
  readonly revision: number;
}

/** Result of one budgeted update. */
export interface DDGIProbeUpdateSummary {
  readonly probesUpdated: number;
  readonly raysTraced: number;
  readonly milliseconds: number;
  readonly inactiveProbes: number;
}

const COS_POWER = 16;

export class DDGIProbeField {
  readonly volume: DDGIVolume;
  readonly raysPerProbe: number;
  skyRadiance: TraceVec3;
  private readonly updates: Uint32Array;
  private readonly active: Uint8Array;
  private cursor = 0;
  private frame = 0;
  private version = 0;
  private renderVersion = -1;
  private renderTexture: Texture | null = null;
  private disposed = false;
  private readonly changes = new NativeLightingResourceEvents();
  private changedSum = 0;
  private magnitudeSum = 0;
  private lastChange = 1;

  constructor(options: DDGIProbeFieldOptions = {}) {
    this.volume = new DDGIVolume(options);
    const rays = options.raysPerProbe ?? 64;
    if (!Number.isInteger(rays) || rays < 16 || rays > 256) throw new RangeError("DDGIProbeField raysPerProbe must be an integer in [16, 256].");
    this.raysPerProbe = rays;
    this.skyRadiance = options.skyRadiance ?? [0.25, 0.3, 0.38];
    this.updates = new Uint32Array(this.volume.totalProbes);
    this.active = new Uint8Array(this.volume.totalProbes).fill(1);
    // A fresh field has no light: start from zero irradiance, unoccluded visibility.
    this.volume.irradianceData.fill(0);
    for (let i = 3; i < this.volume.irradianceData.length; i += 4) this.volume.irradianceData[i] = 1;
  }

  get revision(): number { return this.version; }
  get isDisposed(): boolean { return this.disposed; }
  /** World-space box spanned by the probe centres. */
  get bounds(): { readonly min: TraceVec3; readonly max: TraceVec3 } {
    const { origin, spacing, probeCount } = this.volume;
    return { min: origin as TraceVec3, max: [0, 1, 2].map((a) => origin[a]! + spacing[a]! * (probeCount[a]! - 1)) as unknown as TraceVec3 };
  }

  onChange(listener: (change: NativeLightingResourceChange) => void): () => void { return this.changes.subscribe(listener); }

  /**
   * Relative irradiance change of the last update: `Σ|E'−E| / Σ|E'|` over the updated irradiance texels (sqrt-encoded
   * values, as stored). Converged probes change by less than 0.02 per update.
   */
  get lastRelativeChange(): number { return this.lastChange; }

  /** Probes updated at least once. */
  get convergedProbes(): number { let n = 0; for (const u of this.updates) if (u > 0) n += 1; return n; }

  /**
   * Trace probes round-robin until `budgetMs` is spent (at least one probe per call, `maxProbes` at most), then
   * publish the new atlases. Returns what was done. `evenStart` averages a probe's first updates evenly instead of
   * blending them by the hysteresis, so a field that updates few probes a frame does not keep its first noisy samples.
   */
  update(tracer: SceneRayTracer, lights: readonly SceneTraceLight[], budgetMs: number, maxProbes = this.volume.totalProbes, evenStart = false): DDGIProbeUpdateSummary {
    if (this.disposed) throw new Error("DDGIProbeField is disposed");
    const started = performance.now();
    const v = this.volume;
    const rays = this.raysPerProbe;
    this.frame += 1;
    const directions = sphericalFibonacci(rays, (this.frame * 2.399963) % (2 * Math.PI));
    const radiance = new Float32Array(rays * 3);
    const distance = new Float32Array(rays);
    const maxDistance = Math.hypot(v.spacing[0], v.spacing[1], v.spacing[2]) * 1.5;
    // Bounces read the previous update's published atlas, like the GPU shading does.
    const layout = this.renderData();
    const atlasWidth = layout.texture.width;
    const atlas = (layout.texture.getMipLevel(0)!.data as Float32Array).slice();
    let probes = 0;
    this.changedSum = 0; this.magnitudeSum = 0;
    while (probes < Math.min(maxProbes, v.totalProbes)) {
      const index = this.cursor;
      this.cursor = (this.cursor + 1) % v.totalProbes;
      const [ix, iy, iz] = v.probeCoords(index);
      const position = v.probeWorldPosition(ix, iy, iz);
      let backfaces = 0;
      for (let r = 0; r < rays; r += 1) {
        const dir: TraceVec3 = [directions[r * 3]!, directions[r * 3 + 1]!, directions[r * 3 + 2]!];
        const hit = tracer.trace(position, dir);
        if (!hit) {
          radiance.set(this.skyRadiance, r * 3);
          distance[r] = 1e6;
          continue;
        }
        if (hit.backface) {
          backfaces += 1;
          radiance.fill(0, r * 3, r * 3 + 3);
          distance[r] = hit.distance * 0.2;
          continue;
        }
        const direct = tracer.directIrradiance(hit.point, hit.normal, lights);
        const indirect = sampleDdgiAtlas(atlas, atlasWidth, layout, hit.point, hit.normal);
        for (let c = 0; c < 3; c += 1) {
          radiance[r * 3 + c] = hit.emission[c]! + hit.albedo[c]! / Math.PI * (direct[c]! + indirect[c]! * indirect[3]!);
        }
        distance[r] = hit.distance;
      }
      this.active[index] = backfaces / rays > 0.25 ? 0 : 1;
      this.blendProbe(ix, iy, iz, index, directions, radiance, distance, maxDistance, evenStart);
      probes += 1;
      if (performance.now() - started >= budgetMs) break;
    }
    this.lastChange = this.magnitudeSum > 0 ? this.changedSum / this.magnitudeSum : 0;
    this.version += 1;
    this.changes.emit(this.version);
    let inactive = 0;
    for (const a of this.active) if (!a) inactive += 1;
    return { probesUpdated: probes, raysTraced: probes * rays, milliseconds: performance.now() - started, inactiveProbes: inactive };
  }

  private blendProbe(ix: number, iy: number, iz: number, index: number, directions: Float32Array, radiance: Float32Array,
    distance: Float32Array, maxDistance: number, evenStart: boolean): void {
    const v = this.volume;
    const rays = this.raysPerProbe;
    const first = this.updates[index] === 0;
    const blend = first ? 1 : Math.max(1 - v.hysteresis, evenStart ? 1 / (this.updates[index]! + 1) : 0);
    const activeAlpha = this.active[index] ? 1 : 0;
    const writeTile = (data: Float32Array, atlasWidth: number, tileSize: number, oct: number, irradiance: boolean) => {
      const [tx, ty] = v.probeAtlasTileOrigin(ix, iy, iz, tileSize);
      for (let y = 0; y < oct; y += 1) for (let x = 0; x < oct; x += 1) {
        const d = octahedralDecode([((x + 0.5) / oct) * 2 - 1, ((y + 0.5) / oct) * 2 - 1]);
        let w = 0, a = 0, b = 0, c = 0;
        for (let r = 0; r < rays; r += 1) {
          const cos = d[0] * directions[r * 3]! + d[1] * directions[r * 3 + 1]! + d[2] * directions[r * 3 + 2]!;
          if (cos <= 0) continue;
          if (irradiance) {
            w += cos; a += cos * radiance[r * 3]!; b += cos * radiance[r * 3 + 1]!; c += cos * radiance[r * 3 + 2]!;
          } else {
            const weight = cos ** COS_POWER;
            const dist = Math.min(distance[r]!, maxDistance);
            w += weight; a += weight * dist; b += weight * dist * dist;
          }
        }
        const off = ((ty + y + 1) * atlasWidth + (tx + x + 1)) * 4;
        if (w <= 1e-8) { data[off + 3] = irradiance ? activeAlpha : 1; continue; }
        const next = irradiance
          ? [Math.sqrt(Math.PI * a / w), Math.sqrt(Math.PI * b / w), Math.sqrt(Math.PI * c / w)]
          : [a / w, b / w, 0];
        for (let k = 0; k < 3; k += 1) {
          const value = data[off + k]! * (1 - blend) + next[k]! * blend;
          if (irradiance) { this.changedSum += Math.abs(value - data[off + k]!); this.magnitudeSum += Math.abs(value); }
          data[off + k] = value;
        }
        data[off + 3] = irradiance ? activeAlpha : 1;
      }
      copyGutter(data, atlasWidth, tx, ty, oct);
    };
    writeTile(v.irradianceData, v.irradianceAtlasWidth, v.irradianceTileSize, v.irradianceOctSize, true);
    writeTile(v.visibilityData, v.visibilityAtlasWidth, v.visibilityTileSize, v.visibilityOctSize, false);
    this.updates[index] += 1;
  }

  /** Synchronize and return the packed atlas texture. The field owns the texture. */
  renderData(): DDGIProbeFieldRenderData {
    if (this.disposed) throw new Error("DDGIProbeField is disposed");
    const v = this.volume;
    if (!this.renderTexture || this.renderTexture.disposed || this.renderVersion !== this.version) {
      const width = Math.max(v.irradianceAtlasWidth, v.visibilityAtlasWidth);
      const height = v.irradianceAtlasHeight + v.visibilityAtlasHeight;
      const packed = new Float32Array(width * height * 4);
      for (let y = 0; y < v.irradianceAtlasHeight; y += 1) {
        packed.set(v.irradianceData.subarray(y * v.irradianceAtlasWidth * 4, (y + 1) * v.irradianceAtlasWidth * 4), y * width * 4);
      }
      for (let y = 0; y < v.visibilityAtlasHeight; y += 1) {
        packed.set(v.visibilityData.subarray(y * v.visibilityAtlasWidth * 4, (y + 1) * v.visibilityAtlasWidth * 4), (v.irradianceAtlasHeight + y) * width * 4);
      }
      if (!this.renderTexture || this.renderTexture.disposed) {
        this.renderTexture = new Texture({ width, height, format: "rgba32f", colorSpace: "linear", data: packed, dynamic: true,
          generateMipmaps: false, label: "ddgi-probe-atlas" });
      } else this.renderTexture.updateMip(0, packed);
      this.renderVersion = this.version;
    }
    return {
      texture: this.renderTexture,
      origin: v.origin as TraceVec3,
      spacing: v.spacing as TraceVec3,
      probeCount: v.probeCount,
      irradianceOctSize: v.irradianceOctSize,
      visibilityOctSize: v.visibilityOctSize,
      irradianceAtlasHeight: v.irradianceAtlasHeight,
      normalBias: v.normalBias,
      chebyshevBias: v.chebyshevBias,
      revision: this.renderVersion
    };
  }

  /**
   * CPU mirror of `DDGI_SAMPLE_GLSL` over the published texture: irradiance E (linear RGB, before `intensity`) and
   * the influence weight in `[3]`. Inactive probes are skipped, as in the shaders.
   */
  sample(position: TraceVec3, normal: TraceVec3): [number, number, number, number] {
    const data = this.renderData();
    const level = data.texture.getMipLevel(0)!;
    return sampleDdgiAtlas(level.data as Float32Array, data.texture.width, data, position, normal);
  }

  isProbeActive(index: number): boolean { return this.active[index] === 1; }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderTexture?.dispose();
    this.renderTexture = null;
    this.version += 1;
    this.changes.emit(this.version, true);
  }
}

function fetchBilinear(data: Float32Array, width: number, height: number, x: number, y: number, out: number[]): void {
  const px = x - 0.5, py = y - 0.5;
  const ix = Math.floor(px), iy = Math.floor(py);
  const fx = px - ix, fy = py - iy;
  out[0] = out[1] = out[2] = out[3] = 0;
  for (let dy = 0; dy < 2; dy += 1) for (let dx = 0; dx < 2; dx += 1) {
    const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
    const cx = Math.min(width - 1, Math.max(0, ix + dx)), cy = Math.min(height - 1, Math.max(0, iy + dy));
    const o = (cy * width + cx) * 4;
    for (let c = 0; c < 4; c += 1) out[c]! += data[o + c]! * w;
  }
}

function octEncodeUv(n: TraceVec3): [number, number] {
  const l1 = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]);
  let x = n[0] / l1, y = n[1] / l1;
  if (n[2] / l1 < 0) {
    const tx = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1);
    const ty = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1);
    x = tx; y = ty;
  }
  return [x * 0.5 + 0.5, y * 0.5 + 0.5];
}

/** CPU implementation of `a3dDdgiIrradiance` over a packed atlas (same texel math as the shaders). */
export function sampleDdgiAtlas(data: Float32Array, width: number, layout: Omit<DDGIProbeFieldRenderData, "texture" | "revision">,
  world: TraceVec3, normal: TraceVec3): [number, number, number, number] {
  const len = Math.hypot(normal[0], normal[1], normal[2]);
  if (!(len > 1e-10)) return [0, 0, 0, 0];
  const n: TraceVec3 = [normal[0] / len, normal[1] / len, normal[2] / len];
  const { origin, spacing, probeCount: count } = layout;
  const height = data.length / 4 / width;
  let influence = 1;
  for (let a = 0; a < 3; a += 1) {
    const max = origin[a]! + spacing[a]! * (count[a]! - 1);
    const out = Math.max(origin[a]! - world[a]!, world[a]! - max, 0) / Math.max(spacing[a]!, 1e-4);
    influence = Math.min(influence, Math.min(1, Math.max(0, 2 - out)));
  }
  if (influence <= 0) return [0, 0, 0, 0];
  const biased = [0, 1, 2].map((a) => world[a]! + n[a]! * layout.normalBias);
  const g = [0, 1, 2].map((a) => Math.min(count[a]! - 1, Math.max(0, (biased[a]! - origin[a]!) / spacing[a]!)));
  const base = g.map((v, a) => Math.min(Math.floor(v), count[a]! - 1));
  const alpha = g.map((v, a) => Math.min(1, Math.max(0, v - base[a]!)));
  const irrTile = layout.irradianceOctSize + 2, visTile = layout.visibilityOctSize + 2;
  const sample = [0, 0, 0, 0];
  let r = 0, gg = 0, b = 0, wsum = 0;
  for (let i = 0; i < 8; i += 1) {
    const off = [i & 1, (i >> 1) & 1, (i >> 2) & 1];
    const probe = off.map((o, a) => Math.min(base[a]! + o, count[a]! - 1));
    const to = [0, 1, 2].map((a) => origin[a]! + probe[a]! * spacing[a]! - biased[a]!);
    const dist = Math.hypot(to[0]!, to[1]!, to[2]!);
    const dir: TraceVec3 = dist > 1e-6 ? [to[0]! / dist, to[1]! / dist, to[2]! / dist] : n;
    const wrap = (dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2] + 1) * 0.5;
    let weight = wrap * wrap + 0.2;
    const tx = probe[0]! + probe[2]! * count[0]!, ty = probe[1]!;
    const vuv = octEncodeUv([-dir[0], -dir[1], -dir[2]]);
    fetchBilinear(data, width, height, tx * visTile + vuv[0] * layout.visibilityOctSize + 1,
      ty * visTile + vuv[1] * layout.visibilityOctSize + 1 + layout.irradianceAtlasHeight, sample);
    let cheb = 1;
    if (dist > sample[0]!) {
      const variance = Math.max(sample[1]! - sample[0]! * sample[0]!, layout.chebyshevBias);
      const delta = dist - sample[0]!;
      cheb = Math.max(variance / (variance + delta * delta), 0) ** 3;
    }
    weight *= Math.max(cheb, 0.05);
    weight *= (off[0] ? alpha[0]! : 1 - alpha[0]!) * (off[1] ? alpha[1]! : 1 - alpha[1]!) * (off[2] ? alpha[2]! : 1 - alpha[2]!);
    const iuv = octEncodeUv(n);
    fetchBilinear(data, width, height, tx * irrTile + iuv[0] * layout.irradianceOctSize + 1, ty * irrTile + iuv[1] * layout.irradianceOctSize + 1, sample);
    const active = data[((ty * irrTile + 1) * width + tx * irrTile + 1) * 4 + 3]!;
    weight = Math.max(weight, 1e-6) * active;
    r += sample[0]! * weight; gg += sample[1]! * weight; b += sample[2]! * weight; wsum += weight;
  }
  if (wsum <= 1e-6) return [0, 0, 0, 0];
  const er = r / wsum, eg = gg / wsum, eb = b / wsum;
  return [er * er, eg * eg, eb * eb, influence];
}

function copyGutter(data: Float32Array, atlasWidth: number, tileX: number, tileY: number, n: number): void {
  const last = n + 1;
  const copy = (sx: number, sy: number, dx: number, dy: number) => {
    const s = ((tileY + sy) * atlasWidth + tileX + sx) * 4, d = ((tileY + dy) * atlasWidth + tileX + dx) * 4;
    data[d] = data[s]!; data[d + 1] = data[s + 1]!; data[d + 2] = data[s + 2]!; data[d + 3] = data[s + 3]!;
  };
  for (let i = 1; i <= n; i += 1) {
    const m = n + 1 - i;
    copy(m, 1, i, 0); copy(m, n, i, last); copy(1, m, 0, i); copy(n, m, last, i);
  }
  copy(n, n, 0, 0); copy(1, n, last, 0); copy(n, 1, 0, last); copy(1, 1, last, last);
}

export { DDGI_SAMPLE_GLSL, DDGI_SAMPLE_WGSL } from "../shaders/advanced-lighting/native-ddgi";
