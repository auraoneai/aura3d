import type { EnvironmentLightingOptions } from "./ForwardPass";
import type { RenderDevice, RenderTarget } from "./RenderDevice";
import { filterCapturedCube, filterCapturedCubeSync } from "./environment/CubeCaptureFilter";
import { Sampler } from "./Sampler";
import { Texture, type TextureCubeFace } from "./Texture";
import { TextureBinding } from "./TextureBinding";
import { PREFILTER_MIP_FLOOR, prefilterCubeGGX } from "./environment/workers/cpuPrefilter";

export interface ReflectionProbe {
  readonly id: string;
  readonly position: readonly [number, number, number];
  readonly radius: number;
  readonly intensity: number;
}

export interface CubeCameraReflectionCaptureOptions {
  /** Capture defaults to GPU HDR on single-sample real devices. */
  readonly captureMode?: "gpu" | "readback";
  readonly resolution?: number;
  readonly near?: number;
  readonly far?: number;
  readonly sampleCount?: number;
  readonly clearColor?: readonly [number, number, number, number];
}

export interface CubeCameraReflectionFace {
  readonly index: number;
  readonly face: TextureCubeFace;
  readonly direction: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly position: readonly [number, number, number];
  readonly viewMatrix: Float32Array;
  readonly projectionMatrix: Float32Array;
  readonly viewProjectionMatrix: Float32Array;
  readonly renderTarget: RenderTarget;
}

export interface CubeCameraReflectionCaptureResult {
  readonly probe: ReflectionProbe;
  readonly texture: Texture;
  readonly binding: TextureBinding;
  readonly environmentLighting: EnvironmentLightingOptions;
  readonly revision: number;
  /** GPU captures leave hashes empty and report -1 for unmeasured pixel changes. */
  readonly facePixelHashes: readonly string[];
  readonly changedFaceCount: number;
  readonly capturedPixelCount: number;
}

export type CubeCameraReflectionFaceRenderer = (face: CubeCameraReflectionFace) => void;

const CUBE_CAMERA_FACES: readonly {
  readonly face: TextureCubeFace;
  readonly direction: readonly [number, number, number];
  readonly up: readonly [number, number, number];
}[] = [
  { face: "px", direction: [1, 0, 0], up: [0, -1, 0] },
  { face: "nx", direction: [-1, 0, 0], up: [0, -1, 0] },
  { face: "py", direction: [0, 1, 0], up: [0, 0, 1] },
  { face: "ny", direction: [0, -1, 0], up: [0, 0, -1] },
  { face: "pz", direction: [0, 0, 1], up: [0, -1, 0] },
  { face: "nz", direction: [0, 0, -1], up: [0, -1, 0] }
];

export function createReflectionProbe(probe: ReflectionProbe): ReflectionProbe {
  if (!probe.id.trim()) throw new Error("ReflectionProbe id is required.");
  if (probe.position.length !== 3 || !probe.position.every(Number.isFinite)) {
    throw new Error("ReflectionProbe position must contain three finite values.");
  }
  if (!Number.isFinite(probe.radius) || probe.radius <= 0) throw new Error("ReflectionProbe radius must be positive.");
  if (!Number.isFinite(probe.intensity) || probe.intensity < 0) throw new Error("ReflectionProbe intensity must be non-negative.");
  return probe;
}

/**
 * Owns the six render targets and cubemap texture for a live reflection probe.
 *
 * The callback renders the scene once for each canonical cubemap camera. The
 * reflective object itself should be excluded from those renders to avoid
 * recursive feedback. Captured pixels are copied into a real cube Texture and
 * exposed through the same environment-cubemap binding consumed by PBR.
 */
export class CubeCameraReflectionCapture {
  private currentProbe: ReflectionProbe;
  public readonly resolution: number;
  public readonly near: number;
  public readonly far: number;
  public readonly sampleCount: number;

  private readonly device: RenderDevice;
  private targets?: readonly RenderTarget[];
  private readonly gpuCapture: boolean;
  private capturedCube?: RenderTarget;
  private capturing = false;
  private readonly clearColor: readonly [number, number, number, number];
  private texture: Texture | null = null;
  private previousFacePixelHashes: readonly string[] = [];
  private revision = 0;
  private disposed = false;

  constructor(device: RenderDevice, probe: ReflectionProbe, options: CubeCameraReflectionCaptureOptions = {}) {
    this.device = device;
    this.currentProbe = createReflectionProbe(probe);
    this.resolution = positiveInteger(options.resolution ?? 128, "cube reflection resolution");
    this.near = positiveFinite(options.near ?? 0.05, "cube reflection near plane");
    this.far = positiveFinite(options.far ?? this.probe.radius, "cube reflection far plane");
    if (this.far <= this.near) throw new RangeError("cube reflection far plane must be greater than near plane.");
    this.sampleCount = positiveInteger(options.sampleCount ?? 1, "cube reflection sample count");
    this.clearColor = validateClearColor(options.clearColor ?? [0, 0, 0, 1]);
    this.gpuCapture = options.captureMode === "gpu" || (options.captureMode === undefined && this.sampleCount === 1 && device.kind !== "mock");
    if (this.gpuCapture && this.sampleCount !== 1) throw new Error("GPU HDR cube capture requires a single-sample target.");
  }

  /** The capture origin and radius; `moveTo` replaces it. */
  get probe(): ReflectionProbe { return this.currentProbe; }

  /**
   * Moves the capture origin for the next capture. The published cube, its targets and the filter resources are kept,
   * so a cube camera that follows a moving object does not allocate a new capture (and re-capture at once) every frame.
   */
  moveTo(position: readonly [number, number, number]): void {
    this.assertAlive();
    this.currentProbe = createReflectionProbe({ ...this.currentProbe, position: [position[0], position[1], position[2]] });
  }

  private readbackTargets(): readonly RenderTarget[] {
    if (this.targets) return this.targets;
    const targets: RenderTarget[] = [];
    try {
      for (const { face } of CUBE_CAMERA_FACES) {
        targets.push(this.device.createRenderTarget({
          width: this.resolution, height: this.resolution, label: `${this.probe.id}-cube-${face}`,
          format: "rgba8", depth: "renderbuffer", sampleCount: this.sampleCount
        }));
      }
      return this.targets = targets;
    } catch (error) {
      for (const target of targets) target.dispose();
      throw error;
    }
  }

  /** Current GPU cube layers, including the filtered mip chain. */
  get filteredFaces(): readonly RenderTarget[] | undefined { return this.capturedCube?.layerTargets; }

  capture(renderFace: CubeCameraReflectionFaceRenderer): CubeCameraReflectionCaptureResult {
    this.assertAlive();
    if (this.capturing) throw new Error("Cube capture is already in progress.");
    this.capturing = true;
    try {
      if (this.gpuCapture) {
        if (!this.device.copyRenderTargetSync) throw new Error("GPU cube capture requires updateAsync() or captureAsync() on this backend.");
        const source = this.renderGpuFaces(renderFace);
        try {
          return this.publishFiltered(filterCapturedCubeSync(this.device, source));
        } finally { source.dispose(); }
      }
      const facePixels = CUBE_CAMERA_FACES.map((_, index) => this.withFaceTarget(index, renderFace, (target) => {
        this.device.setRenderTarget(target);
        return this.device.readPixels(0, 0, this.resolution, this.resolution);
      }));
      return this.publish(facePixels);
    } finally { this.capturing = false; }
  }

  /**
   * On WebGPU and WebGL2, renders directly into an HDR cube and filters roughness levels on
   * the GPU. Select readback mode for CPU face data, hashes and pixel change counts.
   *
   * @example
   * import { CubeCameraReflectionCapture, Renderer, type RenderItem } from "@aura3d/rendering";
   *
   * declare const renderer: Renderer;
   * declare const items: RenderItem[];
   * const capture = new CubeCameraReflectionCapture(renderer.device, { id: "probe", position: [0, 1, 0], radius: 50, intensity: 1 });
   * const result = await capture.captureAsync(face => {
   *   renderer.render({ renderItems: items, renderTarget: face.renderTarget, cameraPolicy: "require", cameraPosition: face.position },
   *     { viewProjectionMatrix: face.viewProjectionMatrix });
   * });
   */
  async captureAsync(renderFace: CubeCameraReflectionFaceRenderer, signal?: AbortSignal): Promise<CubeCameraReflectionCaptureResult> {
    this.assertAlive();
    if (this.capturing) throw new Error("Cube capture is already in progress.");
    this.capturing = true;
    try {
      return this.gpuCapture ? await this.captureGpu(renderFace, signal) : await this.captureReadback(renderFace, signal);
    } finally { this.capturing = false; }
  }

  private renderGpuFaces(renderFace: CubeCameraReflectionFaceRenderer, signal?: AbortSignal): RenderTarget {
    signal?.throwIfAborted();
    const source = this.device.createRenderTarget({ width: this.resolution, height: this.resolution, format: "rgba16f",
      dimension: "cube", depth: "renderbuffer", label: this.probe.id + "-cube-source",
      ...(this.device.generateRenderTargetMipmaps && this.resolution > 1 ? { mipLevelCount: 1 + Math.floor(Math.log2(this.resolution)) } : {}) });
    try {
      if (source.layerTargets?.length !== 6) throw new Error("GPU cube capture requires six renderable layers.");
      for (const [index, target] of source.layerTargets.entries()) {
        signal?.throwIfAborted();
        this.assertAlive();
        this.withFaceTarget(index, renderFace, () => undefined, target);
      }
      this.assertAlive();
      return source;
    } catch (error) {
      source.dispose();
      throw error;
    }
  }

  private publishFiltered(filtered: RenderTarget, signal?: AbortSignal): CubeCameraReflectionCaptureResult {
    try {
      this.assertAlive();
      signal?.throwIfAborted();
      return this.commitTexture(filtered.colorTexture, [], -1, filtered);
    } catch (error) {
      filtered.dispose();
      throw error;
    }
  }

  private async captureGpu(renderFace: CubeCameraReflectionFaceRenderer, signal?: AbortSignal): Promise<CubeCameraReflectionCaptureResult> {
    const source = this.renderGpuFaces(renderFace, signal);
    try {
      return this.publishFiltered(await filterCapturedCube(this.device, source, signal), signal);
    } finally { source.dispose(); }
  }

  private async captureReadback(renderFace: CubeCameraReflectionFaceRenderer, signal?: AbortSignal): Promise<CubeCameraReflectionCaptureResult> {
    const facePixels: Uint8Array[] = [];
    for (let index = 0; index < CUBE_CAMERA_FACES.length; index += 1) {
      signal?.throwIfAborted();
      facePixels.push(await this.withFaceTarget(index, renderFace, (target) => {
        if (this.device.kind === "webgpu" && this.sampleCount === 1 && this.device.readRenderTarget) {
          return this.device.readRenderTarget({ target, signal });
        }
        this.device.setRenderTarget(target);
        if (this.device.readPixelsAsync) return this.device.readPixelsAsync(0, 0, this.resolution, this.resolution);
        return this.device.readPixels(0, 0, this.resolution, this.resolution);
      }));
      this.assertAlive();
    }
    signal?.throwIfAborted();
    return this.publish(facePixels);
  }

  private withFaceTarget<T>(index: number, renderFace: CubeCameraReflectionFaceRenderer, read: (target: RenderTarget) => T, target = this.readbackTargets()[index]!): T {
    const previousTarget = this.device.getRenderTarget?.() ?? null;
    const previousDepth = this.device.getDepthConvention?.();
    try {
      return read(this.renderFaceInto(index, renderFace, target));
    } finally {
      if (!this.device.disposed) {
        this.device.setRenderTarget(previousTarget);
        if (previousDepth) this.device.setDepthConvention?.(previousDepth);
      }
    }
  }

  /** Clears one face target and lets the caller draw the scene into it. */
  private renderFaceInto(index: number, renderFace: CubeCameraReflectionFaceRenderer, target: RenderTarget): RenderTarget {
    const descriptor = CUBE_CAMERA_FACES[index]!;
    const projectionMatrix = perspectiveMatrix(Math.PI / 2, 1, this.near, this.far);
    const targetPosition = add3(this.probe.position, descriptor.direction);
    const viewMatrix = lookAtMatrix(this.probe.position, targetPosition, descriptor.up);
    const previousTarget = this.device.getRenderTarget?.() ?? null;
    this.device.beginFrame(this.resolution, this.resolution);
    try {
      this.device.setRenderTarget(target);
      if (this.device.clearRenderTarget) this.device.clearRenderTarget(this.clearColor);
      else this.device.clear(this.clearColor);
    } finally {
      this.device.endFrame();
      this.device.setRenderTarget(previousTarget);
    }
    renderFace({
      index,
      ...descriptor,
      position: this.probe.position,
      viewMatrix,
      projectionMatrix,
      viewProjectionMatrix: multiplyMatrix(projectionMatrix, viewMatrix),
      renderTarget: target
    });
    return target;
  }

  /** Builds the cube texture and the lighting binding from six faces of pixels. */
  private publish(facePixels: readonly Uint8Array[]): CubeCameraReflectionCaptureResult {
    const hashes = facePixels.map(hashPixels);
    const changedFaceCount = this.previousFacePixelHashes.length === 0
      ? hashes.length
      : hashes.reduce((count, hash, index) => count + (hash === this.previousFacePixelHashes[index] ? 0 : 1), 0);
    const mipFloor = Math.max(1, Math.min(PREFILTER_MIP_FLOOR, this.resolution >> 1));
    const roughMips = this.resolution > 1
      ? prefilterCubeGGX({
        faceSize: this.resolution,
        faces: facePixels.map((pixels) => Float32Array.from(pixels, (value) => value / 255))
      }, { mipFloor }).levels.slice(1)
      : [];
    const texture = new Texture({
      width: this.resolution,
      height: this.resolution,
      dimension: "cube",
      format: "rgba8",
      colorSpace: "linear",
      label: `${this.probe.id}-cube-capture-r${this.revision + 1}`,
      cubeFaces: CUBE_CAMERA_FACES.map(({ face }, index) => ({
        face,
        mipLevels: [
          { width: this.resolution, height: this.resolution, data: facePixels[index]! },
          ...roughMips.map((mip) => ({
            width: mip.faceSize,
            height: mip.faceSize,
            data: Uint8Array.from(mip.faces[index]!, (value) => Math.round(value * 255))
          }))
        ]
      }))
    });
    return this.commitTexture(texture, hashes, changedFaceCount);
  }

  private commitTexture(texture: Texture, hashes: readonly string[], changedFaceCount: number, cube?: RenderTarget): CubeCameraReflectionCaptureResult {
    const binding = new TextureBinding({
      name: "u_environmentCubeMapTexture",
      texture,
      sampler: new Sampler({
        minFilter: texture.mipLevelCount > 1 ? "linear-mipmap-linear" : "linear",
        magFilter: "linear",
        addressU: "clamp-to-edge",
        addressV: "clamp-to-edge"
      }),
      required: true,
      ready: true,
      expectedColorSpace: "linear",
      expectedDimension: "cube"
    });
    const environmentLighting: EnvironmentLightingOptions = {
      color: [0, 0, 0],
      intensity: 0,
      environmentCubeMapTexture: binding,
      environmentMapIntensity: this.probe.intensity,
      environmentMapSpecularIntensity: this.probe.intensity,
      environmentMapMipCount: texture.mipLevelCount,
      environmentMapEncoding: "linear"
    };
    if (this.capturedCube) this.capturedCube.dispose();
    else this.texture?.dispose();
    this.capturedCube = cube;
    this.texture = texture;
    this.previousFacePixelHashes = hashes;
    this.revision += 1;
    return {
      probe: this.probe,
      texture,
      binding,
      environmentLighting,
      revision: this.revision,
      facePixelHashes: hashes,
      changedFaceCount,
      capturedPixelCount: this.resolution * this.resolution * CUBE_CAMERA_FACES.length
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.capturedCube) this.capturedCube.dispose();
    else this.texture?.dispose();
    for (const target of this.targets ?? []) target.dispose();
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error(`Cube camera reflection capture ${this.probe.id} is disposed.`);
  }
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(`${label} must be a positive integer.`);
  return value;
}

function positiveFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${label} must be finite and positive.`);
  return value;
}

function validateClearColor(value: readonly [number, number, number, number]): readonly [number, number, number, number] {
  if (value.length !== 4 || !value.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1)) {
    throw new RangeError("cube reflection clear color must contain four finite values in [0, 1].");
  }
  return value;
}

function add3(a: readonly [number, number, number], b: readonly [number, number, number]): readonly [number, number, number] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function perspectiveMatrix(fovY: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovY / 2);
  const range = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * range, -1,
    0, 0, 2 * far * near * range, 0
  ]);
}

function lookAtMatrix(
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  up: readonly [number, number, number]
): Float32Array {
  const z = normalize3([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
  const x = normalize3(cross3(up, z));
  const y = cross3(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot3(x, eye), -dot3(y, eye), -dot3(z, eye), 1
  ]);
}

function multiplyMatrix(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let value = 0;
      for (let index = 0; index < 4; index += 1) value += a[index * 4 + row]! * b[column * 4 + index]!;
      out[column * 4 + row] = value;
    }
  }
  return out;
}

function normalize3(value: readonly [number, number, number]): readonly [number, number, number] {
  const length = Math.hypot(value[0], value[1], value[2]);
  if (length <= 1e-8) throw new Error("Cube camera direction vectors must not be parallel.");
  return [value[0] / length, value[1] / length, value[2] / length];
}

function cross3(a: readonly [number, number, number], b: readonly [number, number, number]): readonly [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function dot3(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function hashPixels(pixels: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const value of pixels) {
    hash ^= value;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
