import type { EnvironmentLightingOptions, RenderItem } from "./ForwardPass";
import { CubeCameraReflectionCapture, type CubeCameraReflectionCaptureResult, type CubeCameraReflectionFace, type CubeCameraReflectionFaceRenderer } from "./ReflectionProbe";
import type { RenderDeviceDiagnostics, RenderTarget } from "./RenderDevice";
import type { RenderSource } from "./contracts/renderSource";
import type { Texture } from "./Texture";

/**
 * Options of {@link createCubeCamera}.
 *
 * @example
 * import { type CubeCameraOptions } from "@aura3d/rendering";
 *
 * const options: CubeCameraOptions = { position: [0, 1, 0], resolution: 256, near: 0.1, far: 100 };
 */
export interface CubeCameraOptions {
  /** Where the six cameras stand, in world space. Default the origin. */
  readonly position?: readonly [number, number, number];
  /** Width and height of each cube face in pixels. Default 128. */
  readonly resolution?: number;
  /** Near plane. Default 0.05. */
  readonly near?: number;
  /** Far plane. Default 1000. */
  readonly far?: number;
  /** Colour of the faces where nothing is drawn. Default opaque black. */
  readonly clearColor?: readonly [number, number, number, number];
  /** Strength of the captured cube when it lights a material. Default 1. */
  readonly intensity?: number;
  /** Anti-aliasing samples of each face. Default 1. */
  readonly sampleCount?: number;
  /** Name used in labels and diagnostics. Default "cube-camera". */
  readonly name?: string;
}

/** The part of a renderer a cube camera needs: its device and `render`. Any `Renderer` fits. */
interface CubeCameraRenderer {
  readonly device: ConstructorParameters<typeof CubeCameraReflectionCapture>[0];
  render(source: RenderSource, camera?: Pick<CubeCameraReflectionFace, "viewProjectionMatrix" | "viewMatrix" | "projectionMatrix">): RenderDeviceDiagnostics;
}

/**
 * Six cameras at one point that render the scene into a cube texture. See {@link createCubeCamera}.
 *
 * @example
 * import { createCubeCamera, type CubeCamera, Renderer } from "@aura3d/rendering";
 *
 * declare const renderer: Renderer;
 * const probe: CubeCamera = createCubeCamera(renderer, { position: [0, 1, 0] });
 */
export interface CubeCamera {
  /** Where the six cameras stand. Assign a new position, then call `update`. */
  position: readonly [number, number, number];
  /** Width and height of each face in pixels. */
  readonly resolution: number;
  /** The captured cube texture, or `undefined` before the first `update`. */
  readonly texture: Texture | undefined;
  /**
   * The captured cube as environment lighting, or `undefined` before the first `update`. Pass it
   * as `environmentLighting` when rendering the objects that should reflect the surroundings.
   */
  readonly environmentLighting: EnvironmentLightingOptions | undefined;
  /** The six face render targets, in the order +X, -X, +Y, -Y, +Z, -Z. Empty before the first `update`. */
  readonly renderTargets: readonly RenderTarget[];
  /** How many times `update` has run. */
  readonly revision: number;
  /**
   * Renders `items` six times from the current position into the cube faces and refreshes
   * `texture` and `environmentLighting`. Leave the reflecting object itself out of `items`,
   * or it will see itself. `source` adds anything else the render needs, such as lights.
   */
  update(items: Iterable<RenderItem>, source?: Omit<RenderSource, "renderItems" | "renderTarget" | "cameraPolicy" | "cameraPosition">): CubeCameraReflectionCaptureResult;
  /**
   * The same as `update`, reading the faces back asynchronously. Use it on the WebGPU back end,
   * which has no synchronous pixel read (`update` throws there); it also works on WebGL2.
   *
   * @example
   * import { createCubeCamera, Renderer, type RenderItem } from "@aura3d/rendering";
   *
   * declare const renderer: Renderer;
   * declare const surroundingItems: RenderItem[];
   * const probe = createCubeCamera(renderer, { position: [0, 1, 0], resolution: 256 });
   * await probe.updateAsync(surroundingItems);
   * const lighting = probe.environmentLighting;
   */
  updateAsync(items: Iterable<RenderItem>, source?: Omit<RenderSource, "renderItems" | "renderTarget" | "cameraPolicy" | "cameraPosition">): Promise<CubeCameraReflectionCaptureResult>;
  /** Frees the face targets and the cube texture. */
  dispose(): void;
}

/**
 * Creates a cube camera: six cameras at one point, looking along the six axes with a 90 degree
 * lens, that render the scene into the faces of a cube texture. Use the result as live
 * surroundings for a reflective object, or read the texture yourself.
 *
 * @example
 * import { createCubeCamera, Renderer, type RenderItem } from "@aura3d/rendering";
 *
 * declare const renderer: Renderer;
 * declare const surroundingItems: RenderItem[];
 * declare const mirrorBall: RenderItem;
 * const probe = createCubeCamera(renderer, { position: [0, 1, 0], resolution: 256 });
 * probe.update(surroundingItems);                    // six renders into the cube
 * renderer.render({ renderItems: [mirrorBall], environmentLighting: probe.environmentLighting, cameraPolicy: "auto-frame" });
 */
export function createCubeCamera(renderer: CubeCameraRenderer, options: CubeCameraOptions = {}): CubeCamera {
  const name = options.name ?? "cube-camera";
  const far = options.far ?? 1000;
  const intensity = options.intensity ?? 1;
  const captureOptions = {
    resolution: options.resolution ?? 128,
    near: options.near ?? 0.05,
    far,
    sampleCount: options.sampleCount ?? 1,
    clearColor: options.clearColor ?? [0, 0, 0, 1] as const
  };
  let position: readonly [number, number, number] = [...(options.position ?? [0, 0, 0])] as [number, number, number];
  // The capture owns the face targets. Its probe position is fixed, so a moved cube camera
  // gets a new capture on its next update; the old one is disposed.
  let capture = new CubeCameraReflectionCapture(renderer.device, { id: name, position, radius: far, intensity }, captureOptions);
  let capturedAt = position;
  let latest: CubeCameraReflectionCaptureResult | undefined;
  let revision = 0;
  let disposed = false;
  let faceTargets: RenderTarget[] = [];

  /** The capture for the current position: a moved cube camera gets a new one. */
  const prepare = (): CubeCameraReflectionCapture => {
    if (disposed) throw new Error(`Cube camera ${name} is disposed.`);
    if (capturedAt[0] !== position[0] || capturedAt[1] !== position[1] || capturedAt[2] !== position[2]) {
      capture.dispose();
      capture = new CubeCameraReflectionCapture(renderer.device, { id: name, position, radius: far, intensity }, captureOptions);
      capturedAt = position;
    }
    return capture;
  };
  const faceRenderer = (
    renderItems: RenderItem[], source: Omit<RenderSource, "renderItems" | "renderTarget" | "cameraPolicy" | "cameraPosition">, targets: RenderTarget[]
  ): CubeCameraReflectionFaceRenderer => face => {
    targets[face.index] = face.renderTarget;
    renderer.render({
      environmentLighting: false,
      frustumCulling: false,
      ...source,
      renderItems,
      renderTarget: face.renderTarget,
      cameraPolicy: "require",
      cameraPosition: face.position
    }, {
      viewProjectionMatrix: face.viewProjectionMatrix,
      viewMatrix: face.viewMatrix,
      projectionMatrix: face.projectionMatrix
    });
  };

  return {
    get position() { return position; },
    set position(value: readonly [number, number, number]) {
      if (value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError("Cube camera position must be three finite numbers.");
      position = [value[0], value[1], value[2]];
    },
    resolution: capture.resolution,
    get texture() { return latest?.texture; },
    get environmentLighting() { return latest?.environmentLighting; },
    get renderTargets() { return faceTargets; },
    get revision() { return revision; },
    update(items, source = {}) {
      const targets: RenderTarget[] = [];
      latest = prepare().capture(faceRenderer([...items], source, targets));
      faceTargets = targets;
      revision += 1;
      return latest;
    },
    async updateAsync(items, source = {}) {
      const targets: RenderTarget[] = [];
      const result = await prepare().captureAsync(faceRenderer([...items], source, targets));
      if (disposed) throw new Error(`Cube camera ${name} is disposed.`);
      latest = result;
      faceTargets = targets;
      revision += 1;
      return result;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      latest = undefined;
      faceTargets = [];
      capture.dispose();
    }
  };
}
