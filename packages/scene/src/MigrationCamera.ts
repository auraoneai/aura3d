// Constructor adapters for codemods. These remain native scene nodes: their
// transforms, cameras and stereo projection are evaluated by Aura3D.
import type { CameraViewOffset } from "./Camera.js";
import { Layers } from "./Layers.js";
import type { Mat4, Vec3 } from "./MathTypes.js";
import { Object3D } from "./Object3D.js";
import { OrthographicCamera } from "./OrthographicCamera.js";
import { PerspectiveCamera } from "./PerspectiveCamera.js";
import type { SceneNode } from "./SceneNode.js";
import { createStereoCamera } from "./StereoCamera.js";

type XYZ = { x: number; y: number; z: number };
class CameraUp {
  constructor(public x = 0, public y = 1, public z = 0) {}
  set(x: number, y: number, z: number): this { this.x = x; this.y = y; this.z = z; return this; }
  copy(v: XYZ): this { return this.set(v.x, v.y, v.z); }
  clone(): CameraUp { return new CameraUp(this.x, this.y, this.z); }
  toArray(): Vec3 { return [this.x, this.y, this.z]; }
}

type Point = Readonly<Vec3> | XYZ;
type Vector = Vec3 & XYZ & {
  set(x: number, y: number, z: number): Vector;
  copy(value: XYZ): Vector;
  toArray(): Vec3;
};
type Matrix = Mat4 & { readonly elements: Mat4 };
type XY = { set(x: number, y: number): unknown };

function vector(values: Vec3, write: (x: number, y: number, z: number) => void): Vector {
  if ("set" in values) return values as Vector;
  // Keep the tuple identity so native renderers, editor controls and animated
  // parents all see the same data. Writes through x/y/z mark the transform dirty.
  const result = values as Vector;
  function set(x: number, y: number, z: number): Vector {
    write(x, y, z);
    return result;
  }
  Object.defineProperties(values, {
    x: { get: () => values[0], set: (x: number) => set(x, values[1], values[2]) },
    y: { get: () => values[1], set: (y: number) => set(values[0], y, values[2]) },
    z: { get: () => values[2], set: (z: number) => set(values[0], values[1], z) },
    set: { value: set },
    copy: { value: (p: XYZ) => set(p.x, p.y, p.z) },
    toArray: { value: () => values.slice() },
  });
  return result;
}

function positionOf(node: SceneNode): Vector {
  return vector(node.transform.position, (x, y, z) => node.transform.setPosition(x, y, z));
}

function matrix(value: Mat4): Matrix {
  if (!("elements" in value)) Object.defineProperty(value, "elements", { value });
  return value as Matrix;
}

function point(p: Point): Vec3 {
  return "x" in p ? [p.x, p.y, p.z] : [p[0], p[1], p[2]];
}

function aim(target: Point | number, upOrY: Point | number, z: number | undefined, up: Point): [Vec3, Vec3] {
  if (typeof target !== "number" && typeof upOrY !== "number") return [point(target), point(upOrY)];
  if (typeof target === "number" && typeof upOrY === "number" && z !== undefined) return [[target, upOrY, z], point(up)];
  throw new TypeError("lookAt needs one target or three coordinates");
}

/** A native perspective camera with a degree-based constructor and positional camera controls. */
export class MigrationPerspectiveCamera extends PerspectiveCamera {
  readonly isCamera = true;
  readonly isPerspectiveCamera = true;
  readonly up = new CameraUp();
  declare projectionMatrix: Matrix;
  declare projectionMatrixInverse: Matrix;

  constructor(fov = 50, aspect = 1, near = 0.1, far = 2000) {
    super({ fovYRadians: fov * Math.PI / 180, aspect, near, far, filmOffsetMode: "film", name: "" });
  }

  get fov(): number { return this.fovYRadians * 180 / Math.PI; }
  set fov(value: number) { this.fovYRadians = value * Math.PI / 180; }
  get position(): Vector { return positionOf(this); }
  get matrixWorld(): Matrix { return matrix(this.transform.worldMatrix); }
  get matrixWorldInverse(): Matrix { return matrix(this.viewMatrix); }
  override lookAt(target: Point | number, upOrY: Point | number = this.up, z?: number): this {
    return super.lookAt(...aim(target, upOrY, z, this.up));
  }
  override updateCameraMatrices(): void {
    super.updateCameraMatrices();
    matrix(this.projectionMatrix);
    matrix(this.projectionMatrixInverse);
  }
  updateProjectionMatrix(): void { this.updateCameraMatrices(); }
  updateMatrixWorld(_force?: boolean): void { this.updateCameraMatrices(); }
  override getEffectiveFOV(): number { return super.getEffectiveFOV() * 180 / Math.PI; }
  override setFocalLength(length: number): void {
    super.setFocalLength(length);
    // The physical lens sets the authored FOV once. A subsequent change in
    // aspect must retain that FOV instead of re-evaluating the physical lens.
    const angle = this.fovYRadians;
    this.fovYRadians = angle;
  }
  override getViewBounds(distance: number, min?: XY, max?: XY): ReturnType<PerspectiveCamera["getViewBounds"]> {
    const bounds = super.getViewBounds(distance);
    min?.set(...bounds.min);
    max?.set(...bounds.max);
    return bounds;
  }
  override getViewSize(distance: number): [number, number];
  override getViewSize<T extends XY>(distance: number, target: T): T;
  override getViewSize(distance: number, target?: XY): [number, number] | XY {
    const size = super.getViewSize(distance);
    if (!target) return size;
    target.set(...size);
    return target;
  }
  override setViewOffset(offset: CameraViewOffset): void;
  override setViewOffset(fullWidth: number, fullHeight: number, x: number, y: number, width: number, height: number): void;
  override setViewOffset(offset: CameraViewOffset | number, height?: number, x?: number, y?: number, w?: number, h?: number): void {
    const view = typeof offset === "number"
      ? { fullWidth: offset, fullHeight: height!, x: x!, y: y!, width: w!, height: h! }
      : offset;
    super.setViewOffset(view);
    this.aspect = view.fullWidth / view.fullHeight;
  }
}

/** Native orthographic camera preserving asymmetric planes and positional constructor order. */
export class MigrationOrthographicCamera extends OrthographicCamera {
  readonly isCamera = true;
  readonly isOrthographicCamera = true;
  readonly up = new CameraUp();
  declare projectionMatrix: Matrix;
  declare projectionMatrixInverse: Matrix;

  constructor(left = -1, right = 1, top = 1, bottom = -1, near = 0.1, far = 2000) {
    super({ left, right, top, bottom, near, far, name: "" });
  }
  get position(): Vector { return positionOf(this); }
  get matrixWorld(): Matrix { return matrix(this.transform.worldMatrix); }
  get matrixWorldInverse(): Matrix { return matrix(this.viewMatrix); }
  override lookAt(target: Point | number, upOrY: Point | number = this.up, z?: number): this {
    return super.lookAt(...aim(target, upOrY, z, this.up));
  }
  override updateCameraMatrices(): void {
    super.updateCameraMatrices();
    matrix(this.projectionMatrix);
    matrix(this.projectionMatrixInverse);
  }
  updateProjectionMatrix(): void { this.updateCameraMatrices(); }
  updateMatrixWorld(_force?: boolean): void { this.updateCameraMatrices(); }
}

/** Eye separation and per-eye layers over the native off-axis stereo pair. */
export class MigrationStereoCamera {
  private readonly pair = createStereoCamera();
  readonly isStereoCamera = true;
  readonly cameraL = this.pair.left;
  readonly cameraR = this.pair.right;
  constructor() {
    this.cameraL.layers.enable(1);
    this.cameraR.layers.enable(2);
  }
  get aspect(): number { return this.pair.aspect; }
  set aspect(value: number) { this.pair.aspect = value; }
  get eyeSep(): number { return this.pair.eyeSeparation; }
  set eyeSep(value: number) { this.pair.eyeSeparation = value; }
  update(camera: PerspectiveCamera): void { this.pair.update(camera); }
}

/** A camera array keeps the caller's camera identities and bottom-left pixel viewports. */
export class MigrationArrayCamera extends MigrationPerspectiveCamera {
  readonly isArrayCamera = true;
  constructor(public cameras: PerspectiveCamera[] = []) { super(); }
  views() {
    return this.cameras.map((camera, id) => {
      const v = camera.viewport as { x: number; y: number; width?: number; height?: number; z?: number; w?: number };
      const width = v.width ?? v.z;
      const height = v.height ?? v.w;
      if (width === undefined || height === undefined || ![v.x, v.y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
        throw new RangeError("Expected a positive pixel viewport");
      }
      camera.updateCameraMatrices();
      return { id, camera, viewport: { x: v.x, y: v.y, width, height } };
    });
  }
}

/** Mutable position and hierarchy spellings over native scene node ownership. */
export class MigrationObject3D extends Object3D {
  constructor() { super({ name: "" }); }
  override get position(): Vector { return positionOf(this); }
  override get scale(): Vector { return vector(this.transform.scale, (x, y, z) => this.transform.setScale(x, y, z)); }
  override get matrixWorld(): Matrix { return matrix(super.matrixWorld); }
  override get matrix(): Matrix { return matrix(super.matrix); }
  add(...nodes: SceneNode[]): this { for (const node of nodes) this.addChild(node); return this; }
  remove(...nodes: SceneNode[]): this { for (const node of nodes) this.removeChild(node); return this; }
  updateMatrixWorld(force?: boolean): void { this.updateWorldTransform(force); }
}

/** An empty transform group whose children inherit its local matrix. */
export class MigrationGroup extends MigrationObject3D {
  readonly isGroup = true;
}

/** Preserve the signed mask of enableAll and unsigned high-bit assignment of set. */
export class MigrationLayers extends Layers {
  override set(channel: number): void { super.set(channel); this.mask >>>= 0; }
  override enableAll(): void { this.mask = -1; }
}
