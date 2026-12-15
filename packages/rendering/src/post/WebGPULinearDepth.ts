import { RenderDeviceError, type RenderTarget, type RenderTargetDescriptor } from "../RenderDevice";
import { INDEPENDENT_LINEAR_DEPTH_COVERAGE_WGSL, INDEPENDENT_LINEAR_DEPTH_WGSL } from "./shaders/independentLinearDepth.wgsl";
import {
  linearizeWebGPUDepthSample,
  prepareLinearDepthProjection,
  type PreparedLinearDepthProjection,
  type WebGPULinearDepthProjection
} from "./WebGPULinearDepthMath";
export { linearizeWebGPUDepthSample, type WebGPULinearDepthProjection };

const MAX_DIMENSION = 16384;
const DEFAULT_BYTE_LIMIT = 512 * 1024 * 1024;
const MAX_BYTE_LIMIT = 2 * 1024 * 1024 * 1024;

export interface WebGPULinearDepthDraw {
  readonly label: string;
  readonly fragment: string;
  readonly entryPoint: string;
  readonly source: RenderTarget;
  /** Bind a non-comparison texture_depth_2d view of the depth aspect only. */
  readonly sourceAspect: "depth-only";
  /** Binding 2, present only in the coverage shader variant. */
  readonly coverage?: {
    readonly target: RenderTarget;
    readonly colorAttachment: number;
    readonly binding: 2;
    readonly sampleType: "float";
  };
  readonly target: RenderTarget;
  /** Binding 0 is this 32-byte uniform; binding 1 is the depth view. */
  readonly uniforms: Uint8Array;
}

/**
 * A native host checks ownership, generation and subresources, submits in
 * order, declares its depth/coverage reads and output write, and retains all
 * submitted resources through GPU use. It must reject native read/write
 * aliases even when distinct wrappers refer to the same native texture.
 * Target disposal must defer native destruction until submitted use completes.
 * A lost device invalidates its generation, disposes the driver, and retires
 * any device-owned allocation that could not pass the ownership check.
 */
export interface WebGPULinearDepthHost {
  createTarget(descriptor: RenderTargetDescriptor): RenderTarget;
  /** Reject a foreign, stale, lost target or any of its foreign attachments. */
  assertTargetOwned(target: RenderTarget): void;
  draw(pass: WebGPULinearDepthDraw): void;
  deviceGeneration(): unknown;
  isDeviceLost(): boolean;
}

export interface WebGPULinearDepthCoverage {
  readonly target: RenderTarget;
  /** Index within target.colorTextures; zero is target.colorTexture. */
  readonly colorAttachment: number;
  /**
   * Caller asserts the selected rgba8 attachment was cleared to red 0 and
   * written with red 1, without blending, exactly for depth-updating samples
   * of this same frame, viewport and scissor. It must not be stale or receive
   * writes from fragments that did not update the corresponding depth.
   */
  readonly encoding: "depth-coverage-red8";
}

interface WebGPULinearDepthInputBase {
  /** Single-sample 2D target with a live sampleable depth24 attachment. */
  readonly source: RenderTarget;
  readonly projection: WebGPULinearDepthProjection;
  /**
   * Conservative upper bound including projection/quantization arithmetic.
   * It must cover the camera far plane with an f32 margin and remain strictly
   * below skyDepthMeters after f32 rounding.
   */
  readonly maxGeometryDepthMeters: number;
  readonly skyDepthMeters: number;
  readonly signal?: AbortSignal;
}

/**
 * Depth must be projection-derived with the supplied viewport and convention;
 * depth bias, custom depth or depth clamping cannot change that mapping.
 * Either supply a matching coverage attachment or guarantee that geometry can
 * never quantize to the clear value. A clear value alone cannot prove coverage.
 */
export type WebGPULinearDepthInput = WebGPULinearDepthInputBase & (
  | { readonly coverage: WebGPULinearDepthCoverage; readonly clearValueIsBackground?: false }
  | { readonly coverage?: undefined; readonly clearValueIsBackground: true }
);

export interface WebGPULinearDepthResult {
  /** Full-size, single-sample rgba32f color target; caller releases its lease. */
  readonly target: RenderTarget;
  release(): void;
}

type PreparedProjection = PreparedLinearDepthProjection;

function failure(message: string, code = "WEBGPU_LINEAR_DEPTH_INVALID"): never {
  throw new RenderDeviceError(message, code);
}

const prepareProjection = prepareLinearDepthProjection;

function validateCoverage(coverage: WebGPULinearDepthCoverage, source: RenderTarget): NonNullable<RenderTarget["colorTexture"]> {
  const target = coverage?.target;
  const attachment = coverage?.colorAttachment;
  if (!coverage || coverage.encoding !== "depth-coverage-red8" || !target || target.disposed
    || !Number.isSafeInteger(attachment) || attachment < 0 || attachment > 7
    || target.width !== source.width || target.height !== source.height
    || (target.sampleCount ?? 1) !== 1 || (target.dimension ?? "2d") !== "2d" || target.depthOnly
    || (target.attachmentMipLevel ?? 0) !== 0 || (target.attachmentLayer ?? 0) !== 0) {
    failure("Linear depth requires a matching single-sample 2D coverage attachment", "WEBGPU_LINEAR_DEPTH_COVERAGE_UNSUPPORTED");
  }
  const attachments = target.colorTextures;
  if (attachments !== undefined && (!Array.isArray(attachments) || attachments[0] !== target.colorTexture)) {
    failure("Linear depth coverage attachment metadata is invalid", "WEBGPU_LINEAR_DEPTH_COVERAGE_UNSUPPORTED");
  }
  const texture = attachments === undefined ? (attachment === 0 ? target.colorTexture : undefined) : attachments[attachment];
  if (!texture || texture.disposed || texture.dimension !== "2d" || texture.format !== "rgba8" || texture.colorSpace !== "linear"
    || texture.width !== source.width || texture.height !== source.height || !Array.isArray(texture.usage)
    || !texture.usage.includes("sampled") || !texture.usage.includes("render-attachment")
    || texture === source.colorTexture || texture === source.depthTexture) {
    failure("Linear depth coverage must use a distinct live linear rgba8 attachment", "WEBGPU_LINEAR_DEPTH_COVERAGE_UNSUPPORTED");
  }
  return texture;
}

function validateSource(source: RenderTarget): void {
  const depth = source?.depthTexture;
  if (!source || source.disposed || (source.sampleCount ?? 1) !== 1 || (source.dimension ?? "2d") !== "2d"
    || (source.attachmentMipLevel ?? 0) !== 0 || (source.attachmentLayer ?? 0) !== 0
    || !depth || depth.disposed || depth.dimension !== "2d" || depth.format !== "depth24"
    || depth.width !== source.width || depth.height !== source.height
    || !Array.isArray(depth.usage) || !depth.usage.includes("sampled") || !depth.usage.includes("render-attachment")) {
    failure("Linear depth requires a live single-sample sampleable 2D depth attachment", "WEBGPU_LINEAR_DEPTH_TARGET_UNSUPPORTED");
  }
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1
    || source.width > MAX_DIMENSION || source.height > MAX_DIMENSION) {
    failure("Linear depth target dimensions exceed the supported bounds", "WEBGPU_LINEAR_DEPTH_SIZE_UNSUPPORTED");
  }
}

function validateOutput(target: RenderTarget, width: number, height: number): void {
  const color = target?.colorTexture;
  if (!target || target.disposed || target.width !== width || target.height !== height
    || (target.sampleCount ?? 1) !== 1 || (target.dimension ?? "2d") !== "2d" || target.depthOnly || target.depthTexture
    || (target.attachmentMipLevel ?? 0) !== 0 || (target.attachmentLayer ?? 0) !== 0
    || !color || color.disposed || color.format !== "rgba32f" || color.colorSpace !== "linear" || color.dimension !== "2d"
    || color.width !== width || color.height !== height || !Array.isArray(color.usage)
    || !color.usage.includes("sampled") || !color.usage.includes("render-attachment")) {
    failure("Linear depth host must return a matching single-sample rgba32f color target", "WEBGPU_LINEAR_DEPTH_TARGET_UNSUPPORTED");
  }
}

function uniforms(prepared: PreparedProjection): Uint8Array {
  const data = new DataView(new ArrayBuffer(32));
  [prepared.nearValue, prepared.farValue, prepared.maxGeometryDepth, prepared.skyDepth, prepared.clearDepth]
    .forEach((value, index) => data.setFloat32(index * 4, value, true));
  data.setUint32(20, prepared.perspective ? 1 : 0, true);
  data.setUint32(24, prepared.reversed ? 1 : 0, true);
  return new Uint8Array(data.buffer);
}

/** Internal preparation building block; it requires a renderer/device host. */
export class WebGPULinearDepth {
  private readonly generation: unknown;
  private readonly outputs = new Map<RenderTarget, number>();
  private outputBytes = 0;
  private disposed = false;
  private executing = false;
  private readonly byteLimit: number;

  constructor(private readonly host: WebGPULinearDepthHost, options: { readonly maxBytes?: number } = {}) {
    if (!host || typeof host.assertTargetOwned !== "function" || typeof host.createTarget !== "function"
      || typeof host.draw !== "function" || typeof host.deviceGeneration !== "function" || typeof host.isDeviceLost !== "function") {
      failure("Linear depth requires a host with ownership and generation checks", "WEBGPU_LINEAR_DEPTH_HOST_UNSUPPORTED");
    }
    this.byteLimit = options.maxBytes ?? DEFAULT_BYTE_LIMIT;
    if (!Number.isSafeInteger(this.byteLimit) || this.byteLimit < 1 || this.byteLimit > MAX_BYTE_LIMIT) failure("Linear depth memory budget is invalid");
    this.generation = host.deviceGeneration();
    if (host.isDeviceLost()) failure("Linear depth device is lost", "WEBGPU_LINEAR_DEPTH_DEVICE_LOST");
  }

  execute(input: WebGPULinearDepthInput): WebGPULinearDepthResult {
    if (this.executing) failure("Linear depth execution cannot be reentered", "WEBGPU_LINEAR_DEPTH_REENTRANT");
    this.checkpoint(input?.signal);
    if (!input) failure("Linear depth input is required");
    const suppliedCoverage = input.coverage;
    // Snapshot the binding metadata before invoking host callbacks.
    const coverage: WebGPULinearDepthCoverage | undefined = suppliedCoverage ? { target: suppliedCoverage.target, colorAttachment: suppliedCoverage.colorAttachment,
      encoding: suppliedCoverage.encoding } : suppliedCoverage;
    const clearGuarantee: unknown = input.clearValueIsBackground;
    if (coverage !== undefined) {
      if (!coverage || (clearGuarantee !== undefined && clearGuarantee !== false)) {
        failure("Linear depth requires one unambiguous coverage or clear-value route", "WEBGPU_LINEAR_DEPTH_CLEAR_UNSUPPORTED");
      }
    } else if (clearGuarantee !== true) {
      failure("Linear depth requires coverage or an explicit noncolliding clear-value guarantee", "WEBGPU_LINEAR_DEPTH_CLEAR_UNSUPPORTED");
    }
    const source = input.source;
    const signal = input.signal;
    const prepared = prepareProjection(input.projection, input.maxGeometryDepthMeters, input.skyDepthMeters);
    validateSource(source);
    const sourceDepth = source.depthTexture;
    const coverageTexture = coverage ? validateCoverage(coverage, source) : undefined;
    const width = source.width, height = source.height;
    const outputBytes = width * height * 16;
    if (!Number.isSafeInteger(outputBytes) || outputBytes + this.outputBytes > this.byteLimit) {
      failure("Linear depth output exceeds the configured memory budget", "WEBGPU_LINEAR_DEPTH_BUDGET_EXCEEDED");
    }
    const readTargets = [...new Set([source, ...(coverage ? [coverage.target] : [])])];
    const borrowed = [...readTargets, ...this.outputs.keys()];
    const textures = (target: RenderTarget) => [target.colorTexture, target.depthTexture, target.multisampledDepthTexture,
      ...(Array.isArray(target.colorTextures) ? target.colorTextures : [])].filter(Boolean);
    // Include all pre-callback attachments even if a host callback swaps a
    // wrapper's current references before returning a candidate target.
    const borrowedSnapshot = borrowed.flatMap(textures);

    this.executing = true;
    let output: RenderTarget | undefined;
    try {
      this.checkpoint(signal);
      for (const target of readTargets) {
        this.host.assertTargetOwned(target);
        this.checkpoint(signal);
      }
      const candidate = this.host.createTarget({ width, height, format: "rgba32f", depth: false, sampleCount: 1, label: "webgpu-linear-depth" });
      // Never dispose a host-provided alias: doing so could destroy borrowed
      // source or an output still leased to another submission.
      const borrowedTextures = new Set([...borrowedSnapshot, ...borrowed.flatMap(textures)]);
      if (candidate && (borrowed.includes(candidate) || textures(candidate).some(texture => borrowedTextures.has(texture)))) {
        failure("Linear depth output cannot alias a borrowed resource", "POSTPROCESS_INPUT_OUTPUT_ALIAS");
      }
      if (!candidate || typeof candidate.dispose !== "function") {
        failure("Linear depth host returned an invalid target", "WEBGPU_LINEAR_DEPTH_TARGET_UNSUPPORTED");
      }
      this.host.assertTargetOwned(candidate);
      output = candidate;
      this.checkpoint(signal);
      validateOutput(candidate, width, height);
      validateSource(source);
      if (source.width !== width || source.height !== height || source.depthTexture !== sourceDepth) {
        failure("Linear depth source changed during submission", "WEBGPU_LINEAR_DEPTH_TARGET_UNSUPPORTED");
      }
      if (coverage && validateCoverage(coverage, source) !== coverageTexture) {
        failure("Linear depth coverage changed during submission", "WEBGPU_LINEAR_DEPTH_COVERAGE_UNSUPPORTED");
      }
      const pass: WebGPULinearDepthDraw = { label: "webgpu-linear-depth",
        fragment: coverage ? INDEPENDENT_LINEAR_DEPTH_COVERAGE_WGSL : INDEPENDENT_LINEAR_DEPTH_WGSL,
        entryPoint: "fs_linear_depth", source, sourceAspect: "depth-only", target: candidate,
        uniforms: uniforms(prepared), ...(coverage ? { coverage: {
          target: coverage.target, colorAttachment: coverage.colorAttachment, binding: 2 as const, sampleType: "float" as const
        } } : {}) };
      this.host.draw(pass);
      this.checkpoint(signal);
      this.outputs.set(candidate, outputBytes);
      this.outputBytes += outputBytes;
      output = undefined;
      return { target: candidate, release: () => this.release(candidate) };
    } catch (error) {
      if (output && !output.disposed) {
        try { output.dispose(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], "Linear depth execution and cleanup failed"); }
      }
      throw error;
    } finally {
      this.executing = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const targets = [...this.outputs.keys()];
    this.outputs.clear();
    this.outputBytes = 0;
    const errors: unknown[] = [];
    for (const target of targets) {
      try { if (!target.disposed) target.dispose(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Linear depth disposal failed");
  }

  private release(target: RenderTarget): void {
    const bytes = this.outputs.get(target);
    if (bytes === undefined) return;
    this.outputs.delete(target);
    this.outputBytes -= bytes;
    if (!target.disposed) target.dispose();
  }

  private checkpoint(signal?: AbortSignal): void {
    if (this.disposed) failure("Linear depth driver is disposed", "WEBGPU_LINEAR_DEPTH_DISPOSED");
    if (this.host.isDeviceLost() || !Object.is(this.host.deviceGeneration(), this.generation)) {
      try { this.dispose(); } catch { /* Preserve the device-loss error. */ }
      failure("Linear depth device was lost or replaced", "WEBGPU_LINEAR_DEPTH_DEVICE_LOST");
    }
    if (signal?.aborted) failure("Linear depth execution was cancelled", "WEBGPU_LINEAR_DEPTH_CANCELLED");
  }
}
