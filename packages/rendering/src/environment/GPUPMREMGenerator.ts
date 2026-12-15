/**
 * GPUPMREMGenerator (PRD-02 §8.7): capture six RGBA16F cube faces on the GPU
 * (`renderFace` hook + `readFloatPixels`) and produce a PMREM `EnvironmentProbe`.
 *
 * A bounded WebGL2 draw per filtered face uses the native cube capture shader.
 * Synchronous callers on backends without float readback use CPU filtering.
 */

import { RenderDeviceError, type RenderDevice, type RenderTarget } from "../RenderDevice.js";
import { Texture } from "../Texture.js";
import type { EnvironmentProbe } from "../contracts/environment.js";
import { equirectRgbImage, equirectToCubeFaces } from "./HdrEquirect.js";
import {
  buildProbeFromLevels,
  cubeFaceViewProjection,
  CUBE_FACE_ORDER
} from "./probeBuild.js";
import { filterProbeSync } from "./CubeCaptureFilter.js";
import type { PrefilterCubeSource, PrefilterResult } from "./workers/cpuPrefilter.js";
import { prefilterCubeGGX, roughnessToLod, lodToRoughness } from "./workers/cpuPrefilter.js";

export { roughnessToLod, lodToRoughness };

export interface GPUPMREMOptions {
  readonly faceSize?: EnvironmentProbe["faceSize"];
  readonly sampleCount?: 16 | 32 | 64;
  readonly minFaceSize?: 16;
  readonly signal?: AbortSignal;
  /** Supply a changing revision for live captures. Scenes without a revision are never cached. */
  readonly generation?: number;
  readonly convolution?: "auto" | "cpu" | "gpu";
  readonly prefilter?: (source: PrefilterCubeSource, samples?: number) => PrefilterResult;
}

type FaceIndex = 0 | 1 | 2 | 3 | 4 | 5;

// Share the latest result on each device without retaining the source or any GPU resource.
interface CachedFilter {
  key: string;
  prefilter: GPUPMREMOptions["prefilter"];
  result: PrefilterResult;
}
const cache = new WeakMap<RenderDevice, WeakMap<object, CachedFilter>>();

export class GPUPMREMGenerator {
  private disposed = false;

  constructor(
    private readonly device: RenderDevice,
    private readonly options: GPUPMREMOptions = {}
  ) {}

  private filter(
    source: object, version: string | undefined, size: EnvironmentProbe["faceSize"],
    faces: () => readonly Float32Array[], options: GPUPMREMOptions | undefined,
    label: string, background?: () => Texture
  ): EnvironmentProbe {
    const settings = { ...this.options, ...options };
    const { signal, prefilter, sampleCount = 64, generation, convolution = "auto" } = settings;
    signal?.throwIfAborted();
    if (![64, 128, 256, 512, 1024].includes(size) || ![16, 32, 64].includes(sampleCount) ||
        (generation !== undefined && !Number.isSafeInteger(generation))) {
      throw new RangeError("Invalid PMREM size, sample count or generation");
    }
    const gpu = this.device.kind === "webgl2" && !!(this.device.probe?.floatColorBuffer || this.device.probe?.halfFloatColorBuffer)
      && !this.device.activeFrameToken;
    if (!prefilter && convolution === "gpu" && !gpu) {
      throw new RenderDeviceError("Synchronous GPU convolution requires idle WebGL2 float targets", "ENVIRONMENT_PROBE_GPU_UNAVAILABLE");
    }
    const useGpu = gpu && convolution !== "cpu";
    const key = [label, version, generation, size, sampleCount, useGpu].join("|");
    const previous = cache.get(this.device)?.get(source);
    let result: PrefilterResult;
    if (version !== undefined && previous?.key === key && previous.prefilter === prefilter) {
      result = previous.result;
    } else {
      const input = { faceSize: size, faces: faces() };
      signal?.throwIfAborted();
      this.assertAlive();
      result = prefilter ? prefilter(input, sampleCount)
        : useGpu ? filterProbeSync(this.device, input, sampleCount, signal)
        : prefilterCubeGGX(input, { samples: sampleCount, onProgress: () => signal?.throwIfAborted() });
      signal?.throwIfAborted();
      this.assertAlive();
      if (version !== undefined) {
        // A single weak entry bounds retained radiance even for a stream of live inputs.
        cache.set(this.device, new WeakMap([[source, { key, prefilter, result }]]));
      }
    }
    return buildProbeFromLevels(result.levels, size, {
      label, source: label === "env-capture" ? "capture" : "hdri", background: background?.()
    });
  }

  private assertAlive(): void {
    if (this.disposed || this.device.disposed || this.device.contextLost) throw new RenderDeviceError("GPUPMREMGenerator is disposed", "DISPOSED_RESOURCE");
  }

  /** Equirectangular float texture (`data` = Float32 RGBA) → PMREM probe. */
  fromEquirect(source: Texture, options?: GPUPMREMOptions): EnvironmentProbe {
    this.assertAlive();
    const faceSize = options?.faceSize ?? this.options.faceSize ?? 256;
    const data = source.getMipLevel(0)?.data;
    if (source.disposed || !(data instanceof Float32Array)) {
      throw new RenderDeviceError(
        "fromEquirect requires a Texture carrying Float32 RGBA pixels (decode .hdr/.ktx2 first)",
        "ENVIRONMENT_EQUIRECT_SOURCE_UNSUPPORTED",
        { format: source.format, hasSource: source.source != null }
      );
    }
    // #1153: the texture holds RGBA (rgba32f); the projection reads RGB.
    return this.filter(source, String(source.revision), faceSize,
      () => equirectToCubeFaces(equirectRgbImage(source.width, source.height, data), faceSize),
      options, "env-equirect", () => new Texture({ width: source.width, height: source.height,
        format: "rgba32f", data: data.slice(), flipY: source.flipY }));
  }

  /** Cube texture with Float32 mip-0 faces → PMREM probe. */
  fromCube(source: Texture, options?: GPUPMREMOptions): EnvironmentProbe {
    this.assertAlive();
    const faceSize = options?.faceSize ?? this.options.faceSize ?? (source.width as EnvironmentProbe["faceSize"]);
    if (source.disposed || faceSize !== source.width || source.height !== faceSize || source.dimension !== "cube" || source.cubeFaces.length !== 6) {
      throw new RenderDeviceError("fromCube requires a cube Texture with 6 faces", "ENVIRONMENT_CUBE_SOURCE_INVALID");
    }
    const faces: Float32Array[] = [];
    for (const name of CUBE_FACE_ORDER) {
      const level = source.getMipLevel(0, name);
      if (!(level?.data instanceof Float32Array)) {
        throw new RenderDeviceError("fromCube requires Float32 RGBA face pixels", "ENVIRONMENT_CUBE_SOURCE_UNSUPPORTED", { face: name });
      }
      faces.push(level.data);
    }
    return this.filter(source, String(source.revision), faceSize, () => faces, options, "env-cube");
  }

  /**
   * Render the scene into six RGBA16F faces through the caller's `renderFace`
   * hook (2D targets while Q-01-5 cube render targets are open), then prefilter.
   */
  fromScene(
    renderFace: (face: FaceIndex, target: RenderTarget, viewProjection: Float32Array) => void,
    options?: GPUPMREMOptions & {
      readonly position?: readonly [number, number, number];
      readonly near?: number;
      readonly far?: number;
    }
  ): EnvironmentProbe {
    this.assertAlive();
    const near = options?.near ?? 0.05;
    const far = options?.far ?? 100;
    if (!Number.isFinite(near) || near <= 0 || !Number.isFinite(far) || far <= near) {
      throw new RenderDeviceError(
        "Environment capture expects finite near > 0 and far > near",
        "ENVIRONMENT_CAPTURE_RANGE_INVALID",
        { near, far }
      );
    }
    const probe = this.device.probe;
    if (!probe?.floatColorBuffer && !probe?.halfFloatColorBuffer) {
      throw new RenderDeviceError(
        "Environment scene capture requires float color buffers (EXT_color_buffer_float); use neutral()/prebaked probes instead",
        "ENVIRONMENT_PROBE_GPU_UNAVAILABLE"
      );
    }
    const size = options?.faceSize ?? this.options.faceSize ?? 128;
    const generation = options?.generation ?? this.options.generation;
    const version = generation === undefined ? undefined : [near, far, ...(options?.position ?? [0, 0, 0])].join(",");
    return this.filter(renderFace, version, size, () => {
      const faces: Float32Array[] = [];
      for (let f = 0; f < 6; f += 1) {
        (options?.signal ?? this.options.signal)?.throwIfAborted();
        const target = this.device.createRenderTarget({ width: size, height: size, format: "rgba16f", label: `env-capture-f${f}` });
        const prevTarget = this.device.getRenderTarget?.() ?? null;
        try {
          this.device.setRenderTarget(target);
          renderFace(f as FaceIndex, target, cubeFaceViewProjection(f as FaceIndex, options?.position, near, far));
          faces.push(this.device.readFloatPixels(0, 0, size, size));
        } finally {
          this.device.setRenderTarget(prevTarget);
          target.dispose();
        }
      }
      return faces;
    }, options, "env-capture");
  }

  dispose(): void {
    this.disposed = true;
  }
}
