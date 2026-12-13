/**
 * Progressive lightmap accumulation (three.js r187 `ProgressiveLightMap`, rows R187-187/277): each `addSamples` call
 * bakes one jittered light configuration with `NativeSceneBake` (shadow rays, chart dilation from each chart's own
 * samples) and adds it into ping-pong running sums with per-texel weights, so `current()` converges to the
 * soft-shadow reference. A scene edit calls `reset()`, which drops every accumulated sample; `dispose()` releases the
 * buffers. Sample positions come from a Halton sequence, so the result for a given sample count is deterministic.
 */

import type { NativeBakeLight, NativeBakeVec3, NativeBakedLightmap } from "./NativeLightBaking";
import { NativeSceneBake, type NativeSceneBakeOptions } from "./NativeSceneBake";

/** A light whose sampled position or direction is jittered within `radius` (point) or `angle` radians (directional). */
export type ProgressiveLightmapLight =
  | (Extract<NativeBakeLight, { type: "point" }> & { readonly radius?: number })
  | (Extract<NativeBakeLight, { type: "directional" }> & { readonly angle?: number })
  | Extract<NativeBakeLight, { type: "ambient" }>;

export interface ProgressiveLightmapOptions extends Omit<NativeSceneBakeOptions, "lights" | "signal"> {
  readonly lights: readonly ProgressiveLightmapLight[];
  /** Upper bound on accumulated samples; further `addSamples` calls are ignored. Default 4096. */
  readonly maxSamples?: number;
}

export interface ProgressiveLightmapState {
  readonly samples: number;
  /** Increments on every `reset()`; results from an earlier epoch never mix into a later one. */
  readonly epoch: number;
  readonly width: number;
  readonly height: number;
}

function halton(index: number, base: number): number {
  let result = 0, fraction = 1 / base, i = index;
  while (i > 0) { result += fraction * (i % base); i = Math.floor(i / base); fraction /= base; }
  return result;
}

function normalize(v: NativeBakeVec3): NativeBakeVec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** Uniform point on the unit disk perpendicular to `axis`, from two numbers in [0,1). */
function diskOffset(axis: NativeBakeVec3, a: number, b: number): NativeBakeVec3 {
  const n = normalize(axis);
  const helper: NativeBakeVec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t = normalize([helper[1] * n[2] - helper[2] * n[1], helper[2] * n[0] - helper[0] * n[2], helper[0] * n[1] - helper[1] * n[0]]);
  const s: NativeBakeVec3 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  const r = Math.sqrt(a), phi = 2 * Math.PI * b;
  const x = r * Math.cos(phi), y = r * Math.sin(phi);
  return [t[0] * x + s[0] * y, t[1] * x + s[1] * y, t[2] * x + s[2] * y];
}

export class ProgressiveLightmap {
  private sums: [Float32Array, Float32Array];
  private weights: Float32Array;
  private coverage: Uint8Array;
  private front = 0;
  private sampleCount = 0;
  private epochValue = 0;
  private disposed = false;
  private readonly maxSamples: number;

  constructor(private options: ProgressiveLightmapOptions) {
    const texels = options.atlas.width * options.atlas.height;
    this.sums = [new Float32Array(texels * 3), new Float32Array(texels * 3)];
    this.weights = new Float32Array(texels);
    this.coverage = new Uint8Array(texels);
    this.maxSamples = options.maxSamples ?? 4096;
    if (!Number.isSafeInteger(this.maxSamples) || this.maxSamples < 1) throw new RangeError("maxSamples must be a positive integer");
  }

  get state(): ProgressiveLightmapState {
    return { samples: this.sampleCount, epoch: this.epochValue, width: this.options.atlas.width, height: this.options.atlas.height };
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("ProgressiveLightmap is disposed");
  }

  /** The light configuration for sample `index` (deterministic). */
  sampleLights(index: number): NativeBakeLight[] {
    const a = halton(index + 1, 2), b = halton(index + 1, 3);
    return this.options.lights.map((light): NativeBakeLight => {
      if (light.type === "point") {
        const { radius = 0, ...rest } = light;
        if (radius <= 0) return rest;
        const toCenter: NativeBakeVec3 = [rest.position[0], rest.position[1] - 1, rest.position[2]];
        const offset = diskOffset(toCenter, a, b);
        return { ...rest, position: [rest.position[0] + offset[0] * radius, rest.position[1] + offset[1] * radius, rest.position[2] + offset[2] * radius] };
      }
      if (light.type === "directional") {
        const { angle = 0, ...rest } = light;
        if (angle <= 0) return rest;
        const offset = diskOffset(rest.directionToLight, a, b);
        const t = Math.tan(angle);
        const d = normalize(rest.directionToLight);
        return { ...rest, directionToLight: normalize([d[0] + offset[0] * t, d[1] + offset[1] * t, d[2] + offset[2] * t]) };
      }
      return light;
    });
  }

  /** Bake and accumulate up to `count` more samples; returns how many were added. */
  addSamples(count = 1): number {
    this.assertAlive();
    let added = 0;
    while (added < count && this.sampleCount < this.maxSamples) {
      const { lights: _lights, maxSamples: _max, ...rest } = this.options;
      const bake = new NativeSceneBake({ ...rest, lights: this.sampleLights(this.sampleCount) });
      while (bake.status !== "complete") {
        bake.step(1 << 16);
        if (bake.status === "failed" || bake.status === "cancelled") throw new Error(`progressive lightmap sample ${this.sampleCount} ${bake.status}`);
      }
      this.accumulate(bake.result());
      added += 1;
    }
    return added;
  }

  private accumulate(sample: NativeBakedLightmap): void {
    const source = this.sums[this.front]!;
    const target = this.sums[1 - this.front]!;
    for (let texel = 0; texel < this.weights.length; texel += 1) {
      const covered = sample.coverage[texel]! !== 0;
      for (let channel = 0; channel < 3; channel += 1) {
        const index = texel * 3 + channel;
        target[index] = source[index]! + (covered ? sample.irradiance[index]! : 0);
      }
      if (covered) { this.weights[texel]! += 1; this.coverage[texel] = sample.coverage[texel]!; }
    }
    this.front = 1 - this.front;
    this.sampleCount += 1;
  }

  /** Weighted mean irradiance (linear RGB per texel) and coverage over the samples so far. */
  current(): { readonly irradiance: Float32Array; readonly coverage: Uint8Array; readonly samples: number } {
    this.assertAlive();
    const sums = this.sums[this.front]!;
    const irradiance = new Float32Array(sums.length);
    for (let texel = 0; texel < this.weights.length; texel += 1) {
      const weight = this.weights[texel]!;
      if (weight === 0) continue;
      for (let channel = 0; channel < 3; channel += 1) irradiance[texel * 3 + channel] = sums[texel * 3 + channel]! / weight;
    }
    return { irradiance, coverage: this.coverage.slice(), samples: this.sampleCount };
  }

  /** Drop every accumulated sample, optionally replacing the scene (a moved light or occluder). */
  reset(scene?: Partial<Omit<ProgressiveLightmapOptions, "atlas" | "maxSamples">>): void {
    this.assertAlive();
    if (scene) this.options = { ...this.options, ...scene };
    for (const sums of this.sums) sums.fill(0);
    this.weights.fill(0);
    this.coverage.fill(0);
    this.sampleCount = 0;
    this.front = 0;
    this.epochValue += 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sums = [new Float32Array(0), new Float32Array(0)];
    this.weights = new Float32Array(0);
    this.coverage = new Uint8Array(0);
  }
}
