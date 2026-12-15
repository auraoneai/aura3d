import type { RenderBackendKind, RenderDevice, RenderTarget } from "./RenderDevice";
import { listColorTextureFormats, type RenderTargetFormatSupport } from "./textures/TextureFormatInfo";

export interface DeviceCapabilities {
  readonly generation: number;
  readonly limits: Readonly<Record<string, number>>;
  readonly requestedFeatures: readonly string[];
  readonly enabledFeatures: readonly string[];
  readonly formats: Readonly<Record<string, RenderTargetFormatSupport>>;
}

export function deviceCapabilities(device: RenderDevice, limits: Record<string, number>, requested: readonly string[], enabled: readonly string[]): DeviceCapabilities {
  const formats: Record<string, RenderTargetFormatSupport> = {};
  for (const { format } of listColorTextureFormats()) {
    try {
      const support = device.getRenderTargetFormatSupport?.(format);
      if (support) formats[format] = Object.freeze(support);
    } catch (error) {
      // Partial WebGL implementations can omit constants. Do not advertise those formats.
      if ((error as { code?: string })?.code !== "UNSUPPORTED_TEXTURE_FORMAT") throw error;
    }
  }
  return Object.freeze({ generation: device.generation ?? 0, limits: Object.freeze(limits),
    requestedFeatures: Object.freeze([...requested]), enabledFeatures: Object.freeze([...enabled]), formats: Object.freeze(formats) });
}

export interface PassSurface {
  readonly pass: string;
  readonly target: string;
  readonly backend: RenderBackendKind;
  readonly generation: number;
  readonly unsupportedFeatures: readonly string[];
  readonly requestedSamples: number;
  readonly effectiveSamples: number;
  /** Samples per pixel in the resolved image. Null until a multisample resolve is issued. */
  readonly resolvedSamples: number | null;
}

const requested = new WeakMap<RenderTarget, number>();
const effective = new WeakMap<RenderTarget, number>();
export function noteRequestedSamples(target: RenderTarget, samples: number): void { requested.set(target, samples); }
export function noteEffectiveSamples(target: RenderTarget, samples: number): void {
  if (Number.isInteger(samples) && samples > 0) effective.set(target, samples);
}

const none: readonly string[] = Object.freeze([]);
/** A graph pass can write multiple targets, including intermediate HDR attachments. */
export class PassSurfaces {
  private readonly records: PassSurface[] = [];
  private readonly unresolved = new Map<RenderTarget, number[]>();
  private name = "";
  private canvasSamples = 1;
  private canvasRequested = 1;
  private observed = false;

  beginFrame(samples = 1, requested = samples): void {
    this.records.length = 0;
    this.unresolved.clear();
    this.canvasSamples = samples;
    this.canvasRequested = requested;
    this.name = "";
  }

  beginPass(device: RenderDevice, name: string): (failed: boolean) => void {
    const previous = this.name, observed = this.observed;
    const start = this.records.length;
    this.name = name;
    this.observed = false;
    return failed => {
      if (!this.observed && !failed) this.bind(device, device.getRenderTarget?.() ?? null);
      if (failed) {
        this.records.length = start;
        for (const [target, indices] of this.unresolved) this.unresolved.set(target, indices.filter(i => i < start));
      }
      this.name = previous;
      this.observed = observed;
    };
  }

  bind(device: RenderDevice, target: RenderTarget | null): void {
    if (!this.name || (this.observed && !target)) return;
    const samples = target ? effective.get(target) ?? target.sampleCount ?? 1 : this.canvasSamples;
    this.observed = true;
    if (samples > 1 && target && device.kind === "webgl2") {
      const pending = this.unresolved.get(target) ?? [];
      pending.push(this.records.length);
      this.unresolved.set(target, pending);
    }
    this.records.push({ pass: this.name, target: target?.label ?? "canvas", backend: device.kind,
      generation: device.generation ?? 0, unsupportedFeatures: none,
      requestedSamples: target ? requested.get(target) ?? target.sampleCount ?? 1 : this.canvasRequested, effectiveSamples: samples,
      resolvedSamples: samples > 1 && target && device.kind === "webgl2" ? null : 1 });
  }

  resolve(target: RenderTarget): void {
    for (const i of this.unresolved.get(target) ?? []) this.records[i] = { ...this.records[i], resolvedSamples: 1 };
    this.unresolved.delete(target);
  }

  snapshot(): readonly PassSurface[] { return this.records.slice(); }
}
