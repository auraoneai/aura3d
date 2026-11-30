import { Frustum } from "./Frustum.js";
import { Matrix4, WebGLCoordinateSystem } from "./Matrix4.js";
import type { Vector3Like } from "./Vector3.js";
import type { Box3Like } from "./Box3.js";

type MatrixSource = ArrayLike<number> | { readonly elements: ArrayLike<number> };

/**
 * One view of a multi-view camera. Give either a combined view-projection
 * matrix, or a projection matrix with the inverse world (view) matrix.
 */
export interface FrustumArrayView {
  readonly viewProjectionMatrix?: MatrixSource;
  readonly projectionMatrix?: MatrixSource;
  readonly matrixWorldInverse?: MatrixSource;
  /** Aura3D scene cameras name the inverse world matrix `viewMatrix`. */
  readonly viewMatrix?: MatrixSource;
}

/** A camera made of several views, such as the two eyes of a headset. */
export interface FrustumArrayCameraLike {
  readonly cameras: readonly FrustumArrayView[];
  /** Clip-space convention of the projection matrices; overrides `FrustumArray.coordinateSystem` when set. */
  readonly coordinateSystem?: number;
  readonly reversedDepth?: boolean;
}

function elementsOf(source: MatrixSource): ArrayLike<number> {
  return "elements" in source ? source.elements : source;
}

/**
 * Frustums of several cameras, for culling in a multi-view render: an object
 * is visible when at least one of the cameras can see it. Call
 * `setFromArrayCamera` once per frame, then run the tests. With no cameras
 * set, every test returns false.
 *
 * @example
 * import { FrustumArray, Sphere, Vector3 } from "@aura3d/math/three";
 * const frustums = new FrustumArray().setFromArrayCamera({
 *   cameras: [
 *     { projectionMatrix: leftEye.projectionMatrix, viewMatrix: leftEye.viewMatrix },
 *     { projectionMatrix: rightEye.projectionMatrix, viewMatrix: rightEye.viewMatrix }
 *   ]
 * });
 * const visible = frustums.intersectsSphere(new Sphere(new Vector3(0, 1, -3), 0.5));
 */
export class FrustumArray {
  /** Clip-space convention used to read the projection matrices: `WebGLCoordinateSystem` or `WebGPUCoordinateSystem`. */
  coordinateSystem: number = WebGLCoordinateSystem;
  private readonly frustums: Frustum[] = [];
  private count = 0;

  /**
   * Number of views set by the last `setFromArrayCamera`.
   *
   * @example
   * frustums.length; // 2 for a stereo camera
   */
  get length(): number {
    return this.count;
  }

  /**
   * Compute one frustum per view of the camera array. Frustum objects are reused between calls.
   *
   * @example
   * frustums.setFromArrayCamera({ cameras: xrViews, coordinateSystem: WebGPUCoordinateSystem });
   */
  setFromArrayCamera(cameraArray: FrustumArrayCameraLike): this {
    const coordinateSystem = cameraArray.coordinateSystem ?? this.coordinateSystem;
    const reversedDepth = cameraArray.reversedDepth ?? false;
    const combined = new Matrix4();
    const cameras = cameraArray.cameras;
    for (let i = 0; i < cameras.length; i += 1) {
      const view = cameras[i]!;
      if (view.viewProjectionMatrix) {
        combined.fromArray(elementsOf(view.viewProjectionMatrix));
      } else {
        const inverseWorld = view.matrixWorldInverse ?? view.viewMatrix;
        if (!view.projectionMatrix || !inverseWorld) {
          throw new TypeError("FrustumArray view needs viewProjectionMatrix, or projectionMatrix with matrixWorldInverse");
        }
        combined.multiplyMatrices({ elements: elementsOf(view.projectionMatrix) }, { elements: elementsOf(inverseWorld) });
      }
      const frustum = this.frustums[i] ?? (this.frustums[i] = new Frustum());
      frustum.setFromProjectionMatrix(combined, coordinateSystem, reversedDepth);
    }
    this.count = cameras.length;
    return this;
  }

  /**
   * The frustum of the view at `index`, or undefined past the last view.
   *
   * @example
   * const leftEye = frustums.getFrustum(0);
   */
  getFrustum(index: number): Frustum | undefined {
    return index >= 0 && index < this.count ? this.frustums[index] : undefined;
  }

  /**
   * True when the object's bounding sphere is inside or crossing any view's frustum.
   *
   * @example
   * if (frustums.intersectsObject(mesh)) draw(mesh);
   */
  intersectsObject(object: Parameters<Frustum["intersectsObject"]>[0]): boolean {
    for (let i = 0; i < this.count; i += 1) if (this.frustums[i]!.intersectsObject(object)) return true;
    return false;
  }

  /**
   * True when the sprite is inside or crossing any view's frustum.
   *
   * @example
   * frustums.intersectsSprite(sprite);
   */
  intersectsSprite(sprite: Parameters<Frustum["intersectsSprite"]>[0]): boolean {
    for (let i = 0; i < this.count; i += 1) if (this.frustums[i]!.intersectsSprite(sprite)) return true;
    return false;
  }

  /**
   * True when the sphere is inside or crossing any view's frustum.
   *
   * @example
   * frustums.intersectsSphere(new Sphere(new Vector3(0, 0, -5), 1));
   */
  intersectsSphere(sphere: { readonly center: Vector3Like; readonly radius: number }): boolean {
    for (let i = 0; i < this.count; i += 1) if (this.frustums[i]!.intersectsSphere(sphere)) return true;
    return false;
  }

  /**
   * True when the box is inside or crossing any view's frustum.
   *
   * @example
   * frustums.intersectsBox(mesh.boundingBox);
   */
  intersectsBox(box: Box3Like): boolean {
    for (let i = 0; i < this.count; i += 1) if (this.frustums[i]!.intersectsBox(box)) return true;
    return false;
  }

  /**
   * True when the point is inside any view's frustum.
   *
   * @example
   * frustums.containsPoint(new Vector3(0, 0, -2));
   */
  containsPoint(point: Vector3Like): boolean {
    for (let i = 0; i < this.count; i += 1) if (this.frustums[i]!.containsPoint(point)) return true;
    return false;
  }

  /**
   * Copy the views and coordinate system of another frustum array.
   *
   * @example
   * snapshot.copy(frustums);
   */
  copy(source: FrustumArray): this {
    this.coordinateSystem = source.coordinateSystem;
    for (let i = 0; i < source.count; i += 1) {
      const frustum = this.frustums[i] ?? (this.frustums[i] = new Frustum());
      frustum.copy(source.frustums[i]!);
    }
    this.count = source.count;
    return this;
  }

  /**
   * A new frustum array with copies of every frustum.
   *
   * @example
   * const snapshot = frustums.clone();
   */
  clone(): this {
    return new (this.constructor as new () => this)().copy(this);
  }
}
