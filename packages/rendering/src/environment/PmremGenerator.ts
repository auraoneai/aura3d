/**
 * Public PMREM generator: turns an equirectangular image, a cube map or a
 * rendered scene into a prefiltered environment (a mip chain of GGX-blurred
 * radiance, one roughness per mip) that image-based lighting samples.
 *
 * It is the same prefilter the engine uses for its own environments
 * (`workers/cpuPrefilter.ts`, GGX importance sampling against a source
 * pyramid). Async runs use a module worker where available. Scene capture
 * reads linear radiance from WebGL2 or WebGPU before filtering.
 */

import { RenderDeviceError, type RenderDevice, type RenderTarget } from "../RenderDevice.js";
import { Texture } from "../Texture.js";
import type { EnvironmentProbe } from "../contracts/environment.js";
import { equirectRgbImage, equirectToCubeFaces } from "./HdrEquirect.js";
import { buildProbeFromFaces, cubeFaceCamera, halfToFloat, Prd02EnvironmentProbe, sh9ToTexture } from "./probeBuild.js";
import { PmremExecutor } from "./workers/pmremExecutor.js";
import type { FilterRequest, FilteredRadiance } from "./workers/pmremFilter.js";
import { lodToRoughness, mipCountForFaceSize, roughnessToLod } from "./workers/cpuPrefilter.js";

/**
 * Cube face edge lengths a prefiltered environment can have.
 *
 * @example
 * ```ts
 * import { pmremMipCount } from "@aura3d/engine/renderer";
 * import type { PmremFaceSize } from "@aura3d/engine/renderer";
 *
 * const sizes: readonly PmremFaceSize[] = [64, 128, 256, 512, 1024];
 * sizes.map((size) => pmremMipCount(size)); // [3, 4, 5, 6, 7]
 * ```
 */
export type PmremFaceSize = EnvironmentProbe["faceSize"];

/**
 * Equirectangular radiance: `width * height` linear RGB or RGBA float texels, row 0 at the top (+Y).
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PmremEquirectSource } from "@aura3d/engine/renderer";
 *
 * const sky: PmremEquirectSource = { width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(0.5) };
 * const environment = createPmremGenerator().fromEquirectangular(sky, { faceSize: 64 });
 * ```
 */
export interface PmremEquirectSource {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

/**
 * Cube radiance: six square RGBA float faces in the order +X, -X, +Y, -Y, +Z, -Z, each `faceSize * faceSize * 4` values.
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PmremCubeSource } from "@aura3d/engine/renderer";
 *
 * const face = (radiance: number) => new Float32Array(64 * 64 * 4).fill(radiance);
 * const cube: PmremCubeSource = { faceSize: 64, faces: [face(4), face(0.1), face(1), face(0.1), face(0.5), face(0.5)] };
 * const environment = createPmremGenerator().fromCubemap(cube);
 * ```
 */
export interface PmremCubeSource {
  readonly faceSize: number;
  readonly faces: readonly Float32Array[];
}

/**
 * Options for one prefilter run, or the defaults given to `createPmremGenerator`: the cube face size,
 * the number of samples per texel and a label for the resulting textures.
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PmremOptions } from "@aura3d/engine/renderer";
 *
 * const quality: PmremOptions = { faceSize: 128, samples: 128, label: "studio" };
 * const pmrem = createPmremGenerator(quality);
 * const sky = new Float32Array(16 * 8 * 3).fill(0.5);
 * const environment = pmrem.fromEquirectangular({ width: 16, height: 8, data: sky });
 * console.log(environment.faceSize); // 128
 * environment.dispose();
 * ```
 */
export interface PmremOptions {
  /** Edge of mip 0 in texels (64, 128, 256, 512 or 1024). Defaults to 256 for an equirect, the source size for a cube, 128 for a scene. */
  readonly faceSize?: PmremFaceSize;
  /** GGX samples per output texel (default 64). More samples cost time in proportion and lower the noise of rough mips. */
  readonly samples?: number;
  readonly label?: string;
  /** Advance after changing raw arrays or scene content in place. Texture.revision is tracked automatically. */
  readonly generation?: number;
  /** Cancels asynchronous capture and filtering. */
  readonly signal?: AbortSignal;
}

/**
 * Options of `PmremGenerator.fromScene` and `fromSceneAsync`: the `PmremOptions` plus where the six-face
 * capture is taken from. `near` defaults to 0.05 and `far` to 100, in world units.
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PmremSceneOptions, Renderer, RenderSource } from "@aura3d/engine/renderer";
 *
 * async function captureRoom(renderer: Renderer, room: RenderSource) {
 *   const options: PmremSceneOptions = { position: [0, 1.5, 0], near: 0.1, far: 30, faceSize: 128 };
 *   return createPmremGenerator().fromSceneAsync(renderer, room, options); // dispose() the result when done
 * }
 * ```
 */
export interface PmremSceneOptions extends PmremOptions {
  /** World position of the capture (default the origin). */
  readonly position?: readonly [number, number, number];
  readonly near?: number;
  readonly far?: number;
}

/**
 * What `fromScene` needs from a renderer: its device and its cube-face capture. `Renderer` satisfies it.
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PmremSceneRenderer, Renderer, RenderSource } from "@aura3d/engine/renderer";
 *
 * async function capture(renderer: Renderer, source: RenderSource) {
 *   const host: PmremSceneRenderer<RenderSource> = renderer; // a Renderer is one
 *   return createPmremGenerator().fromSceneAsync(host, source);
 * }
 * ```
 */
export interface PmremSceneRenderer<TSource = unknown> {
  readonly device: RenderDevice;
  renderProbeFace(source: TSource, face: 0 | 1 | 2 | 3 | 4 | 5, target: RenderTarget, viewProjection: Float32Array | readonly number[],
    options?: { cameraPosition: readonly [number, number, number]; cameraMatrices: ReturnType<typeof cubeFaceCamera> }): unknown;
}

/**
 * One mip of a prefiltered environment, decoded to floats: six RGBA faces in the order +X, -X, +Y, -Y, +Z, -Z.
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PmremMipLevel } from "@aura3d/engine/renderer";
 *
 * const environment = createPmremGenerator().fromEquirectangular({ width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(1) }, { faceSize: 64 });
 * const roughest: PmremMipLevel = environment.readMip(environment.mipCount - 1);
 * console.log(roughest.faceSize, roughest.roughness, roughest.faces.length); // 16 1 6
 * ```
 */
export interface PmremMipLevel {
  readonly level: number;
  readonly faceSize: number;
  /** Roughness this mip was integrated for (0 at mip 0, 1 at the last mip). */
  readonly roughness: number;
  readonly faces: readonly Float32Array[];
}

/**
 * A prefiltered environment. Use it as a scene's environment with
 * `environments.prefiltered(environment)`, or sample `texture` (an `rgba16f`
 * cube with `mipCount` levels) in a custom material at
 * `lod = mipOfRoughness(roughness)`. The caller owns it: `dispose()` releases
 * its textures.
 *
 * @example
 * ```ts
 * import { environments, scene } from "@aura3d/engine";
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PrefilteredEnvironment } from "@aura3d/engine/renderer";
 *
 * const environment: PrefilteredEnvironment = createPmremGenerator().fromEquirectangular(
 *   { width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(0.8) }, { faceSize: 64 });
 * const lit = scene().add(environments.prefiltered(environment));
 * console.log(environment.mipOfRoughness(0.5)); // the mip a material of roughness 0.5 samples
 * // When no scene uses it any more: environment.dispose();
 * ```
 */
export interface PrefilteredEnvironment {
  readonly kind: "aura-prefiltered-environment";
  /** Unique per environment; a scene re-binds its lighting when this changes. */
  readonly id: string;
  /** Engine probe: the cube, its spherical-harmonic diffuse term and metadata. */
  readonly probe: EnvironmentProbe;
  /** The prefiltered cube (`rgba16f`, linear radiance, `mipCount` mip levels). */
  readonly texture: Texture;
  readonly faceSize: PmremFaceSize;
  readonly mipCount: number;
  readonly source: "equirect" | "cube" | "scene";
  readonly disposed: boolean;
  /** Roughness a mip level holds. */
  roughnessOfMip(level: number): number;
  /** Fractional mip level to sample for a roughness in 0..1. */
  mipOfRoughness(roughness: number): number;
  /** Decode one mip level to floats (for tests, export and inspection). */
  readMip(level: number): PmremMipLevel;
  dispose(): void;
}

/**
 * Builds prefiltered environments. Create one with {@link createPmremGenerator}.
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 * import type { PmremGenerator } from "@aura3d/engine/renderer";
 *
 * const pmrem: PmremGenerator = createPmremGenerator({ faceSize: 128 });
 * const environment = pmrem.fromEquirectangular({ width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(0.5) });
 * pmrem.dispose(); // the environment stays valid until its own dispose()
 * ```
 */
export interface PmremGenerator {
  /** Prefilter an equirectangular (latitude / longitude) radiance image. */
  fromEquirectangular(source: PmremEquirectSource | Texture, options?: PmremOptions): PrefilteredEnvironment;
  /** Warm the worker module without allocating capture targets or filtering a dummy scene. */
  warmUpAsync?(signal?: AbortSignal): Promise<void>;
  /** Reuse filtered radiance by source identity, revision, generation and settings. Each call owns its textures. */
  fromEquirectangularAsync?(source: PmremEquirectSource | Texture, options?: PmremOptions): Promise<PrefilteredEnvironment>;
  fromCubemapAsync?(source: PmremCubeSource | Texture, options?: PmremOptions): Promise<PrefilteredEnvironment>;
  /** Filter and cache counters cover async work. Capture time and decoded RGBA bytes include blocking and async reads. */
  readonly diagnostics?: { readonly filters: number; readonly workerFilters: number; readonly cacheHits: number; readonly readbackBytes: number; readonly captureMs: number };
  /** Prefilter a cube map. */
  fromCubemap(source: PmremCubeSource | Texture, options?: PmremOptions): PrefilteredEnvironment;
  /** Render a scene into six faces and prefilter it. Blocks on the GPU readback, so it needs the WebGL2 back end. */
  fromScene<TSource>(renderer: PmremSceneRenderer<TSource>, source: TSource, options?: PmremSceneOptions): PrefilteredEnvironment;
  /** Render a scene into six faces and prefilter it without blocking. Works on WebGL2 and WebGPU. */
  fromSceneAsync<TSource>(renderer: PmremSceneRenderer<TSource>, source: TSource, options?: PmremSceneOptions): Promise<PrefilteredEnvironment>;
  /** Refuse further work. Environments already produced stay valid until they are disposed themselves. */
  dispose(): void;
}

const CUBE_FACE_NAMES = ["px", "nx", "py", "ny", "pz", "nz"] as const;
const FACE_SIZES: readonly number[] = [64, 128, 256, 512, 1024];
let nextEnvironmentId = 1;

function invalid(message: string, details: Readonly<Record<string, unknown>> = {}): never {
  throw new RenderDeviceError(message, "PMREM_SOURCE_INVALID", details);
}

function requireFaceSize(value: number | undefined, fallback: number): PmremFaceSize {
  const size = value ?? fallback;
  if (!FACE_SIZES.includes(size)) invalid("PMREM faceSize must be 64, 128, 256, 512 or 1024", { faceSize: size });
  return size as PmremFaceSize;
}

function requireSamples(samples: number | undefined): number | undefined {
  if (samples !== undefined && (!Number.isInteger(samples) || samples < 1 || samples > 4096)) invalid("PMREM samples must be an integer from 1 to 4096", { samples });
  return samples;
}

function isTexture(value: unknown): value is Texture {
  return typeof value === "object" && value !== null && "dimension" in value && "format" in value;
}

function equirectangularTexturePixels(texture: Texture): PmremEquirectSource {
  const { width, height, dimension, colorSpace, format } = texture;
  const pixels = texture.getMipLevel(0)?.data;
  if (dimension !== "2d" || colorSpace !== "linear") {
    invalid("fromEquirectangular needs a linear 2D texture", { dimension, colorSpace });
  }
  const half = format === "rgba16f" && pixels instanceof Uint16Array;
  const full = format === "rgba32f" && pixels instanceof Float32Array;
  if ((!half && !full) || pixels.length !== width * height * 4) {
    invalid("fromEquirectangular needs rgba32f or rgba16f texture pixels", { format });
  }
  // Textures store the bottom row first. The equirectangular sampler takes
  // top-first RGB, as do the plain float inputs.
  const data = new Float32Array(width * height * 3);
  const stride = width * 4;
  let target = 0;
  for (let y = height - 1; y >= 0; y -= 1) {
    const rowEnd = (y + 1) * stride;
    for (let source = y * stride; source < rowEnd; source += 4) {
      const r = pixels[source]!, g = pixels[source + 1]!, b = pixels[source + 2]!;
      data[target++] = half ? halfToFloat(r) : r;
      data[target++] = half ? halfToFloat(g) : g;
      data[target++] = half ? halfToFloat(b) : b;
    }
  }
  return { width, height, data };
}

/** Bilinear resample of six cube faces to another face size (each face on its own; used only to match the requested size). */
function resizeCubeFaces(faces: readonly Float32Array[], from: number, to: number): Float32Array[] {
  if (from === to) return faces.map((face) => face);
  return faces.map((face) => {
    const out = new Float32Array(to * to * 4);
    for (let y = 0; y < to; y += 1) {
      const sy = Math.min(from - 1, Math.max(0, (y + 0.5) * from / to - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(from - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < to; x += 1) {
        const sx = Math.min(from - 1, Math.max(0, (x + 0.5) * from / to - 0.5));
        const x0 = Math.floor(sx), x1 = Math.min(from - 1, x0 + 1), fx = sx - x0;
        for (let channel = 0; channel < 4; channel += 1) {
          const top = face[(y0 * from + x0) * 4 + channel]! * (1 - fx) + face[(y0 * from + x1) * 4 + channel]! * fx;
          const bottom = face[(y1 * from + x0) * 4 + channel]! * (1 - fx) + face[(y1 * from + x1) * 4 + channel]! * fx;
          out[(y * to + x) * 4 + channel] = top * (1 - fy) + bottom * fy;
        }
      }
    }
    return out;
  });
}

function validateRadiance(data: Float32Array): void {
  for (let index = 0; index < data.length; index++) {
    const value = data[index]!;
    if (!(value >= 0 && value <= 65504)) invalid("PMREM radiance must be finite, nonnegative and representable in rgba16f", { index, value });
  }
}

// Readback starts at the bottom of the render target. Cube row 0 points along -V (camera up).
function capturedPixels(pixels: unknown, size: number): Float32Array {
  if (!(pixels instanceof Float32Array) || pixels.length !== size * size * 4) invalid("PMREM capture requires RGBA float readback");
  validateRadiance(pixels);
  const face = new Float32Array(pixels.length);
  const stride = size * 4;
  for (let y = 0; y < size; y++) face.set(pixels.subarray(y * stride, (y + 1) * stride), (size - y - 1) * stride);
  return face;
}

function wrap(probe: EnvironmentProbe, source: PrefilteredEnvironment["source"]): PrefilteredEnvironment {
  let disposed = false;
  const requireLevel = (level: number): void => {
    if (!Number.isInteger(level) || level < 0 || level >= probe.mipCount) invalid("PMREM mip level is out of range", { level, mipCount: probe.mipCount });
  };
  return {
    kind: "aura-prefiltered-environment",
    id: `pmrem-${nextEnvironmentId++}`,
    probe,
    texture: probe.specularCube,
    faceSize: probe.faceSize,
    mipCount: probe.mipCount,
    source,
    get disposed() { return disposed; },
    roughnessOfMip(level: number): number {
      requireLevel(level);
      return lodToRoughness(level, probe.mipCount);
    },
    mipOfRoughness(roughness: number): number {
      return roughnessToLod(roughness, probe.mipCount);
    },
    readMip(level: number): PmremMipLevel {
      requireLevel(level);
      if (disposed) throw new RenderDeviceError("Prefiltered environment is disposed", "DISPOSED_RESOURCE");
      const faces: Float32Array[] = [];
      let faceSize = 0;
      for (const name of CUBE_FACE_NAMES) {
        const mip = probe.specularCube.getMipLevel(level, name);
        if (!mip) throw new RenderDeviceError("Prefiltered environment no longer retains its texel data", "PMREM_DATA_RELEASED", { level, face: name });
        faceSize = mip.width;
        const decoded = new Float32Array(mip.data.length);
        for (let index = 0; index < decoded.length; index += 1) decoded[index] = halfToFloat((mip.data as Uint16Array)[index]!);
        faces.push(decoded);
      }
      return { level, faceSize, roughness: lodToRoughness(level, probe.mipCount), faces };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      probe.dispose();
    }
  };
}

/**
 * Create a PMREM generator (three's `PMREMGenerator`): it produces prefiltered
 * environments from an equirectangular image, a cube map or a rendered scene.
 * `defaults` apply to every call that does not override them.
 *
 * @example
 * ```ts
 * import { createPmremGenerator } from "@aura3d/engine/renderer";
 *
 * // A 64 x 32 equirect: dim grey with one bright row band (a strip light).
 * const width = 64, height = 32;
 * const data = new Float32Array(width * height * 3).fill(0.05);
 * for (let x = 0; x < width; x += 1) data.set([20, 18, 15], (8 * width + x) * 3);
 *
 * const pmrem = createPmremGenerator();
 * const environment = pmrem.fromEquirectangular({ width, height, data }, { faceSize: 128 });
 * console.log(environment.mipCount, environment.roughnessOfMip(environment.mipCount - 1)); // 4 1
 * environment.dispose();
 * pmrem.dispose();
 * ```
 */
export function createPmremGenerator(defaults: PmremOptions = {}): PmremGenerator & Required<Pick<PmremGenerator, "warmUpAsync" | "fromEquirectangularAsync" | "fromCubemapAsync" | "diagnostics">> {
  let disposed = false;
  const assertAlive = (): void => {
    if (disposed) throw new RenderDeviceError("PMREM generator is disposed", "DISPOSED_RESOURCE");
  };
  const build = (faces: readonly Float32Array[], faceSize: PmremFaceSize, options: PmremOptions | undefined, source: PrefilteredEnvironment["source"]): PrefilteredEnvironment => {
    const samples = requireSamples(options?.samples ?? defaults.samples);
    return wrap(buildProbeFromFaces(faces, faceSize, {
      ...(samples === undefined ? {} : { samples }),
      source: source === "scene" ? "capture" : "hdri",
      label: options?.label ?? defaults.label ?? `pmrem-${source}`
    }), source);
  };
  const sceneSetup = (options: PmremSceneOptions | undefined) => {
    const near = options?.near ?? 0.05, far = options?.far ?? 100;
    if (!Number.isFinite(near) || near <= 0 || !Number.isFinite(far) || far <= near) {
      throw new RenderDeviceError("PMREM scene capture expects finite near > 0 and far > near", "ENVIRONMENT_CAPTURE_RANGE_INVALID", { near, far });
    }
    if (options?.position && (options.position.length !== 3 || !options.position.every(Number.isFinite))) invalid("PMREM capture needs a finite position");
    return { near, far, size: requireFaceSize(options?.faceSize ?? defaults.faceSize, 128) };
  };
  const captureFace = <TSource>(renderer: PmremSceneRenderer<TSource>, source: TSource, face: number, setup: ReturnType<typeof sceneSetup>, options: PmremSceneOptions | undefined): RenderTarget => {
    // Throws RenderTargetFormatError on a device that cannot render into half-float targets.
    const target = renderer.device.createRenderTarget({ width: setup.size, height: setup.size, format: "rgba16f", label: `pmrem-scene-face-${face}` });
    try {
      const index = face as 0 | 1 | 2 | 3 | 4 | 5;
      const cameraPosition = options?.position ?? [0, 0, 0];
      const cameraMatrices = cubeFaceCamera(index, cameraPosition, setup.near, setup.far);
      renderer.renderProbeFace(source, index, target, cameraMatrices.viewProjection, { cameraPosition, cameraMatrices });
    } catch (error) {
      target.dispose();
      throw error;
    }
    return target;
  };

  const imageInput = (source: PmremEquirectSource | Texture) => {
    const image = isTexture(source)
      ? equirectangularTexturePixels(source)
      : source;
    if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 2 || image.height < 1 || !(image.data instanceof Float32Array)
      || (image.data.length !== image.width * image.height * 3 && image.data.length !== image.width * image.height * 4)) {
      invalid("fromEquirectangular needs width, height and width * height RGB or RGBA floats", { width: image.width, height: image.height, length: image.data?.length });
    }
    validateRadiance(image.data);
    return image;
  };
  const cubeInput = (source: PmremCubeSource | Texture, size: number) => {
    let faces: readonly Float32Array[];
    let sourceSize: number;
    if (isTexture(source)) {
      if (source.dimension !== "cube" || source.colorSpace !== "linear") invalid("fromCubemap needs a cube texture", { dimension: source.dimension });
      sourceSize = source.width;
      faces = CUBE_FACE_NAMES.map((name) => {
        const data = source.getMipLevel(0, name)?.data;
        if (data instanceof Float32Array && source.format === "rgba32f") return data;
        if (data instanceof Uint16Array && source.format === "rgba16f") return Float32Array.from(data, halfToFloat);
        return invalid("fromCubemap needs rgba32f or rgba16f face texels", { face: name, format: source.format });
      });
    } else {
      sourceSize = source.faceSize;
      faces = source.faces;
    }
    if (!Number.isInteger(sourceSize) || sourceSize < 1 || faces.length !== 6 || faces.some((face) => !(face instanceof Float32Array) || face.length !== sourceSize * sourceSize * 4)) {
      invalid("fromCubemap needs six faces of faceSize * faceSize RGBA floats", { faceSize: sourceSize, faces: faces.length });
    }
    faces.forEach(validateRadiance);
    return resizeCubeFaces(faces, sourceSize, size);
  };
  const cubeSize = (source: PmremCubeSource | Texture, options?: PmremOptions) => {
    const size = isTexture(source) ? source.width : source.faceSize;
    return requireFaceSize(options?.faceSize ?? defaults.faceSize, FACE_SIZES.includes(size) ? size : 256);
  };
  const executor = new PmremExecutor();
  const diagnostics = { filters: 0, cacheHits: 0, readbackBytes: 0, captureMs: 0 };
  type Entry = {
    key: string; device?: RenderDevice; signal?: AbortSignal; pending: Promise<FilteredRadiance>;
    ready: boolean; unsubscribe?: () => void;
  };
  // Only the most recent variant per source. Cache packed data, never a disposable public handle.
  let cache = new WeakMap<object, Entry>();
  const filtered = async (
    kind: PrefilteredEnvironment["source"], source: unknown, size: PmremFaceSize, options: PmremOptions | undefined,
    input: (signal: AbortSignal) => FilterRequest["input"] | Promise<FilterRequest["input"]>,
    device?: RenderDevice, view?: readonly number[]
  ): Promise<PrefilteredEnvironment> => {
    assertAlive();
    const signal = options?.signal ?? defaults.signal;
    signal?.throwIfAborted();
    const samples = requireSamples(options?.samples ?? defaults.samples) ?? 64;
    const generation = options?.generation ?? defaults.generation;
    if (generation !== undefined && !Number.isSafeInteger(generation)) invalid("PMREM generation must be a safe integer");
    const texture = kind !== "scene" && isTexture(source) ? source : undefined;
    const revision = texture?.revision;
    const deviceGeneration = device?.generation;
    const checkSource = () => {
      assertAlive();
      if (texture?.disposed || texture?.revision !== revision || device?.contextLost || device?.disposed || device?.generation !== deviceGeneration) {
        throw new RenderDeviceError("PMREM source or device changed during filtering", "PMREM_SOURCE_CHANGED");
      }
    };
    checkSource();
    // Mutable scenes require an explicit generation to opt in.
    const identity = source && typeof source === "object" && (kind !== "scene" || generation !== undefined) ? source : undefined;
    const key = JSON.stringify([kind, size, samples, generation, revision, deviceGeneration, view]);
    let entry = identity && cache.get(identity);
    if (entry && entry.key === key && entry.device === device && (entry.ready || entry.signal === signal)) {
      diagnostics.cacheHits++;
    } else {
      entry?.unsubscribe?.();
      const pending = executor.task(async running => {
        const pixels = await input(running);
        running.throwIfAborted();
        checkSource();
        diagnostics.filters++;
        const data = await executor.run({ faceSize: size, samples, input: pixels }, running);
        checkSource();
        return data!;
      }, signal);
      entry = { key, device, signal, pending, ready: false };
      if (identity) {
        cache.set(identity, entry);
        if (texture) {
          const entries = new WeakRef(cache);
          entry.unsubscribe = texture.onDispose(() => entries.deref()?.delete(identity));
        }
      }
    }
    let result: FilteredRadiance;
    try {
      result = await entry.pending;
      entry.ready = true;
      entry.signal = undefined;
    } catch (error) {
      if (identity && cache.get(identity) === entry) {
        cache.delete(identity);
        entry.unsubscribe?.();
      }
      throw error;
    }
    signal?.throwIfAborted();
    checkSource();
    const specularCube = new Texture({
      width: size, height: size, format: "rgba16f", label: options?.label ?? defaults.label ?? `pmrem-${kind}`,
      cubeFaces: CUBE_FACE_NAMES.map((face, index) => ({
        face, mipLevels: result.levels.map(level => ({ width: level.size, height: level.size, data: level.faces[index]! }))
      }))
    });
    const sh9 = result.sh9.slice();
    return wrap(new Prd02EnvironmentProbe({
      specularCube, faceSize: size, mipCount: result.levels.length, source: kind === "scene" ? "capture" : "hdri",
      sh9, shTexture: sh9ToTexture(sh9), background: null
    }), kind);
  };

  return {
    get diagnostics() { return { ...diagnostics, workerFilters: executor.workerFilters }; },
    async warmUpAsync(signal) {
      assertAlive();
      await executor.task(running => executor.run(null, running), signal ?? defaults.signal);
    },
    fromEquirectangular(source, options) {
      assertAlive();
      const size = requireFaceSize(options?.faceSize ?? defaults.faceSize, 256);
      const image = imageInput(source);
      return build(equirectToCubeFaces(equirectRgbImage(image.width, image.height, image.data), size), size, options, "equirect");
    },
    async fromEquirectangularAsync(source, options) {
      const size = requireFaceSize(options?.faceSize ?? defaults.faceSize, 256);
      return filtered("equirect", source, size, options, () => imageInput(source));
    },
    fromCubemap(source, options) {
      assertAlive();
      const size = cubeSize(source, options);
      return build(cubeInput(source, size), size, options, "cube");
    },
    async fromCubemapAsync(source, options) {
      const size = cubeSize(source, options);
      return filtered("cube", source, size, options, () => ({ faces: cubeInput(source, size) }));
    },

    fromScene(renderer, source, options) {
      assertAlive();
      const read = renderer.device.readRenderTargetPixelsSync;
      if (!read) {
        throw new RenderDeviceError("fromScene blocks on a GPU readback, which this back end cannot do; use fromSceneAsync", "PMREM_SYNC_CAPTURE_UNSUPPORTED", { backend: renderer.device.kind });
      }
      const setup = sceneSetup(options);
      const faces: Float32Array[] = [];
      const start = performance.now();
      try {
        for (let face = 0; face < 6; face += 1) {
          const target = captureFace(renderer, source, face, setup, options);
          try {
            const pixels = read.call(renderer.device, { target });
            diagnostics.readbackBytes += pixels.byteLength;
            faces.push(capturedPixels(pixels, setup.size));
          } finally { target.dispose(); }
        }
      } finally { diagnostics.captureMs += performance.now() - start; }
      return build(faces, setup.size, options, "scene");
    },

    async fromSceneAsync(renderer, source, options) {
      assertAlive();
      const read = renderer.device.readRenderTargetPixels;
      if (!read) throw new RenderDeviceError("This render device has no typed render-target readback", "RENDER_TARGET_READBACK_UNSUPPORTED", { backend: renderer.device.kind });
      const setup = sceneSetup(options);
      return filtered("scene", source, setup.size, options, async signal => {
        const start = performance.now();
        try {
          // Submit every face before awaiting the first read. Drain failed batches before returning.
          const reads = CUBE_FACE_NAMES.map(async (_, face) => {
            signal.throwIfAborted();
            const target = captureFace(renderer, source, face, setup, options);
            try {
              const pixels = await read.call(renderer.device, { target, signal });
              diagnostics.readbackBytes += pixels.byteLength;
              signal.throwIfAborted();
              return capturedPixels(pixels, setup.size);
            } finally { target.dispose(); }
          });
          const results = await Promise.allSettled(reads);
          const faces = results.map(result => {
            if (result.status === "rejected") throw result.reason;
            return result.value;
          });
          return { faces };
        } finally { diagnostics.captureMs += performance.now() - start; }
      }, renderer.device, [setup.near, setup.far, ...(options?.position ?? [0, 0, 0])]);
    },

    dispose(): void {
      executor.dispose();
      cache = new WeakMap();
      disposed = true;
    }
  };
}

/**
 * Number of mip levels a prefiltered environment of a face size has
 * (the chain stops at 16 texels, where one texel already spans the widest lobe).
 *
 * @example
 * ```ts
 * import { pmremMipCount } from "@aura3d/engine/renderer";
 *
 * pmremMipCount(256); // 5 levels: 256, 128, 64, 32, 16
 * ```
 */
export function pmremMipCount(faceSize: number): number {
  return mipCountForFaceSize(faceSize);
}
