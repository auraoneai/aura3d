import type { RenderDevice, RenderTarget } from "./RenderDevice";
import { createSsrPassDescriptor, type SsrPassDescriptor } from "./PlanarReflection";
import { invertSsrProjection } from "./ProjectionMath";
import { activeRayBudgetFromState, runtimeQualityDeviceStateFor } from "./quality/RuntimeQualityGovernor";
export { invertSsrProjection } from "./ProjectionMath";

export interface ReflectionSurfaceSsrInputs {
  /** Color and nonlinear WebGL depth from the same completed scene frame. */
  readonly scene: RenderTarget;
  /** View-space normals encoded to RGB [0,1]; A is roughness, zero excludes the surface. */
  readonly normalMask: RenderTarget;
  readonly projection: Float32Array;
  readonly frame: number;
  /** Optional hint that scene color, depth and normals are unchanged from the previous frame (enables temporal reuse). */
  readonly staticFrame?: boolean;
  /** Optional temporal history availability hint (e.g. TAA active), allowing a tighter adaptive raymarch budget. */
  readonly temporalHistoryAvailable?: boolean;
}
export interface ReflectionSurfaceSsrResult {
  readonly target: RenderTarget;
  readonly frame: number;
  readonly revision: number;
  readonly nativeDraws: number;
  readonly pixelBacked: true;
}
export interface ReflectionSurfaceSsrStats {
  readonly effectiveSteps: number;
  readonly traceWidth: number;
  readonly traceHeight: number;
  readonly halfResolution: boolean;
  readonly projectionCacheHits: number;
  readonly temporalReusedFrames: number;
}
export type ScreenSpaceReflectionPassOptions = Parameters<typeof createSsrPassDescriptor>[0] & {
  /** Enable adaptive ray-step scaling under high pixel counts or governor ray-budget pressure. Default `true`. */
  readonly adaptiveSteps?: boolean;
  /** Allow temporal output reuse when the caller marks an unchanged static frame. Default `true`. */
  readonly temporalReuse?: boolean;
};
interface SsrNativeDevice extends RenderDevice {
  executeReflectionSurfaceSsr?(source: RenderTarget, normalMask: RenderTarget, output: RenderTarget,
    options: { projection: Float32Array; inverseProjection: Float32Array; maxSteps: number; maxDistance: number; thickness: number; intensity: number }): void;
}

const ADAPTIVE_HIGH_RES_PIXELS = 900_000;
const ADAPTIVE_ULTRA_RES_PIXELS = 1_800_000;

function sameMatrix16(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== 16 || b.length !== 16) return false;
  for (let i = 0; i < 16; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Owns only output; borrows current scene/G-buffer targets from the existing renderer. */
export class ScreenSpaceReflectionPass {
  private output: RenderTarget | undefined;
  private disposed = false;
  private revision = 0;
  private lastFrame = -1;
  private latest: ReflectionSurfaceSsrResult | undefined;
  private readonly adaptiveSteps: boolean;
  private readonly temporalReuse: boolean;
  private readonly cachedProjection = new Float32Array(16);
  private readonly cachedInverseProjection = new Float32Array(16);
  private hasCachedProjection = false;
  private lastScene: RenderTarget | undefined;
  private lastNormalMask: RenderTarget | undefined;
  private lastIntensity = -1;
  private lastEffectiveSteps = 0;
  private projectionCacheHits = 0;
  private temporalReusedFrames = 0;
  private readonly execOptions: {
    projection: Float32Array;
    inverseProjection: Float32Array;
    maxSteps: number;
    maxDistance: number;
    thickness: number;
    intensity: number;
  };
  readonly descriptor: SsrPassDescriptor;

  constructor(private readonly device: SsrNativeDevice, options: ScreenSpaceReflectionPassOptions) {
    this.descriptor = createSsrPassDescriptor(options);
    this.adaptiveSteps = options?.adaptiveSteps !== false;
    this.temporalReuse = options?.temporalReuse !== false;
    this.execOptions = {
      projection: this.cachedProjection,
      inverseProjection: this.cachedInverseProjection,
      maxSteps: this.descriptor.maxSteps,
      maxDistance: this.descriptor.maxDistance,
      thickness: this.descriptor.thickness,
      intensity: 0.8
    };
  }

  private resolveEffectiveSteps(sceneWidth: number, sceneHeight: number, temporalHistoryAvailable: boolean): number {
    const base = this.descriptor.maxSteps;
    if (!this.adaptiveSteps) return base;
    const governorRay = activeRayBudgetFromState(runtimeQualityDeviceStateFor(this.device));
    let steps = base;
    if (governorRay.reducedRayBudget && governorRay.ssrMaxSteps !== undefined) {
      steps = Math.min(steps, governorRay.ssrMaxSteps);
    }
    const pixels = sceneWidth * sceneHeight;
    if (pixels >= ADAPTIVE_ULTRA_RES_PIXELS) {
      steps = Math.min(steps, 16);
    } else if (pixels >= ADAPTIVE_HIGH_RES_PIXELS) {
      steps = Math.min(steps, temporalHistoryAvailable ? 16 : 24);
    }
    return Math.max(4, steps);
  }

  execute(inputs: ReflectionSurfaceSsrInputs, intensity = 0.8): ReflectionSurfaceSsrResult {
    this.latest = undefined;
    if (this.disposed) throw new Error("SSR pass is disposed.");
    if (!this.device.executeReflectionSurfaceSsr) throw new Error("SSR requires native renderer execution; CPU/mock fallback is unavailable.");
    const { scene, normalMask, frame, projection } = inputs;
    if (!scene || !normalMask || scene.disposed || normalMask.disposed || !scene.depthTexture || scene.depthTexture.disposed)
      throw new Error("SSR requires live scene color, sampleable depth, and normal-mask targets.");
    if (scene.width !== normalMask.width || scene.height !== normalMask.height)
      throw new Error("SSR input dimensions must match.");
    if (!Number.isSafeInteger(frame) || frame <= this.lastFrame) throw new Error("SSR requires a new completed frame.");
    if (!Number.isFinite(intensity) || intensity < 0 || intensity > 2) throw new RangeError("SSR intensity must be in [0, 2].");

    let projectionMatched = false;
    if (this.hasCachedProjection && sameMatrix16(projection, this.cachedProjection)) {
      projectionMatched = true;
      this.projectionCacheHits += 1;
    } else {
      const inverted = invertSsrProjection(projection);
      this.cachedProjection.set(projection);
      this.cachedInverseProjection.set(inverted);
      this.hasCachedProjection = true;
    }

    const effectiveSteps = this.resolveEffectiveSteps(scene.width, scene.height, inputs.temporalHistoryAvailable === true);
    const width = Math.max(1, Math.ceil(scene.width * this.descriptor.resolutionScale));
    const height = Math.max(1, Math.ceil(scene.height * this.descriptor.resolutionScale));
    const targetReused = Boolean(this.output && !this.output.disposed && this.output.width === width && this.output.height === height);
    if (!targetReused) {
      this.output?.dispose();
      this.output = undefined;
      this.output = this.device.createRenderTarget({ width, height, format: scene.colorTexture.format === "rgba16f" ? "rgba16f" : "rgba8", depth: false, label: "reflection-surface-ssr" });
    }

    if (
      this.temporalReuse &&
      inputs.staticFrame === true &&
      targetReused &&
      projectionMatched &&
      this.lastScene === scene &&
      this.lastNormalMask === normalMask &&
      this.lastIntensity === intensity &&
      this.lastEffectiveSteps === effectiveSteps
    ) {
      this.temporalReusedFrames += 1;
      this.lastFrame = frame;
      this.latest = Object.freeze({ target: this.output!, frame, revision: ++this.revision, nativeDraws: 0, pixelBacked: true });
      return this.latest;
    }

    this.execOptions.projection = projection;
    this.execOptions.inverseProjection = this.cachedInverseProjection;
    this.execOptions.intensity = intensity;
    this.execOptions.maxSteps = effectiveSteps;
    this.execOptions.maxDistance = this.descriptor.maxDistance;
    this.execOptions.thickness = this.descriptor.thickness;
    this.device.executeReflectionSurfaceSsr(scene, normalMask, this.output!, this.execOptions);
    this.lastScene = scene;
    this.lastNormalMask = normalMask;
    this.lastIntensity = intensity;
    this.lastEffectiveSteps = effectiveSteps;
    this.lastFrame = frame;
    this.latest = Object.freeze({ target: this.output!, frame, revision: ++this.revision, nativeDraws: 1, pixelBacked: true });
    return this.latest;
  }

  get result(): ReflectionSurfaceSsrResult | undefined {
    return this.latest?.target.disposed ? undefined : this.latest;
  }

  get stats(): ReflectionSurfaceSsrStats {
    return {
      effectiveSteps: this.lastEffectiveSteps || this.descriptor.maxSteps,
      traceWidth: this.output?.width ?? 0,
      traceHeight: this.output?.height ?? 0,
      halfResolution: this.descriptor.resolutionScale <= 0.5,
      projectionCacheHits: this.projectionCacheHits,
      temporalReusedFrames: this.temporalReusedFrames
    };
  }

  dispose(): void {
    this.disposed = true;
    this.latest = undefined;
    this.lastScene = undefined;
    this.lastNormalMask = undefined;
    this.hasCachedProjection = false;
    this.output?.dispose();
    this.output = undefined;
  }
}
