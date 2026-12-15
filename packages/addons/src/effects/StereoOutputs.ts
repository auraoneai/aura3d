import { Scene, multiplyMat4, type Mat4 } from "@aura3d/scene";
import {
  createStereoCameraRig,
  type CameraLike,
  type RenderItem,
  type RenderSource,
  type RenderTarget,
  type Renderer
} from "@aura3d/rendering";

/** Pixel rectangles have a top-left origin, matching the returned image and 2D canvas. */
export interface StereoOutputView {
  readonly eye: "left" | "right";
  readonly viewport: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly camera: CameraLike;
  readonly cameraPosition: readonly [number, number, number];
}
export type StereoOutputMode = "side-by-side" | "over-under" | "anaglyph" | "parallax-barrier";
export interface StereoOutputOptions {
  readonly width: number;
  readonly height: number;
  readonly mode?: StereoOutputMode;
  readonly eyeSeparation?: number;
  readonly convergenceDistance?: number;
  readonly barrierAxis?: "x" | "y";
  /** The period of a left and right strip, in output pixels. */
  readonly stripPitchPx?: number;
  readonly dutyCycle?: number;
  /** Advance the strip pattern by this many physical pixels. */
  readonly phasePx?: number;
  /** Row-major 3x3 matrices applied to linear RGB. Defaults select left red and right green/blue. */
  readonly leftMatrix?: ArrayLike<number>;
  readonly rightMatrix?: ArrayLike<number>;
  /** Encoding of the eye textures and result. sRGB decodes before mixing and re-encodes afterwards. */
  readonly encoding?: "linear" | "srgb";
  /** Optional 2D output surface; the caller owns it. */
  readonly canvas?: HTMLCanvasElement | OffscreenCanvas;
}
export interface StereoPresentation {
  readonly width: number;
  readonly height: number;
  readonly views: readonly [StereoOutputView, StereoOutputView];
}
export interface StereoOutputFrame extends StereoPresentation {
  /** RGBA8 renderer readback, top row first; alpha association follows the source render. */
  readonly pixels: Uint8ClampedArray;
}
export interface StereoPointer {
  readonly eye: "left" | "right";
  /** Coordinates relative to the eye viewport, in output pixels. */
  readonly x: number;
  readonly y: number;
  /** Normalized device coordinates, with positive Y pointing upwards. */
  readonly ndc: readonly [number, number];
}
export type StereoSource = RenderSource | Iterable<RenderItem> | Scene;
/** A column-major perspective frame; arrays, readonly tuples, and typed arrays are accepted. */
export interface StereoFrameCamera {
  readonly cameraPosition: readonly [number, number, number];
  readonly near: number;
  readonly viewMatrix: ArrayLike<number>;
  readonly projectionMatrix: ArrayLike<number>;
}

const MAX_PIXELS = 4_194_304;

/**
 * Use present() for GPU-only display on the renderer canvas. Dimensions are
 * physical pixels and should match the drawing buffer. exportFrame() reads
 * the composite once and optionally paints a caller-owned 2D canvas.
 *
 * Each eye keeps a stable target, which scopes the renderer's temporal history.
 * Await each operation before using the renderer elsewhere.
 */
export class StereoOutput {
  private width: number;
  private height: number;
  private readonly mode: StereoOutputMode;
  private readonly eyeSeparation: number;
  private readonly convergenceDistance: number;
  private readonly axis: "x" | "y";
  private readonly pitch: number;
  private readonly duty: number;
  private readonly phase: number;
  private readonly leftMatrix: readonly number[];
  private readonly rightMatrix: readonly number[];
  private readonly encoding: "linear" | "srgb";
  private composite: RenderTarget | null = null;
  private readonly canvas?: HTMLCanvasElement | OffscreenCanvas;
  private targets: [RenderTarget, RenderTarget] | null = null;
  private busy = false;
  private disposed = false;

  constructor(private readonly renderer: Pick<Renderer, "device" | "render" | "renderAsync">, options: StereoOutputOptions) {
    validateSize(options.width, options.height);
    this.width = options.width;
    this.height = options.height;
    this.mode = options.mode ?? "side-by-side";
    if (!["side-by-side", "over-under", "anaglyph", "parallax-barrier"].includes(this.mode)) throw new RangeError("Invalid stereo output mode");
    this.eyeSeparation = options.eyeSeparation ?? 0.064;
    this.convergenceDistance = options.convergenceDistance ?? 10;
    this.axis = options.barrierAxis ?? "x";
    this.pitch = options.stripPitchPx ?? 2;
    this.duty = options.dutyCycle ?? 0.5;
    if (!Number.isFinite(this.eyeSeparation) || this.eyeSeparation <= 0 || this.eyeSeparation > 1) throw new RangeError("eyeSeparation must be in (0, 1]");
    if (!Number.isFinite(this.convergenceDistance) || this.convergenceDistance <= 0) throw new RangeError("convergenceDistance must be positive");
    if (this.axis !== "x" && this.axis !== "y") throw new RangeError("barrierAxis must be x or y");
    if (!Number.isFinite(this.pitch) || this.pitch < 1 || !Number.isFinite(this.duty) || this.duty <= 0 || this.duty >= 1) throw new RangeError("Barrier pitch must be at least one pixel and dutyCycle must be in (0, 1)");
    const phase = options.phasePx ?? 0;
    if (!Number.isFinite(phase)) throw new RangeError("phasePx must be finite");
    this.phase = ((phase % this.pitch) + this.pitch) % this.pitch;
    this.leftMatrix = colorMatrix(options.leftMatrix ?? [1,0,0, 0,0,0, 0,0,0]);
    this.rightMatrix = colorMatrix(options.rightMatrix ?? [0,0,0, 0,1,0, 0,0,1]);
    this.encoding = options.encoding ?? "linear";
    if (this.encoding !== "linear" && this.encoding !== "srgb") throw new RangeError("Invalid stereo encoding");
    this.canvas = options.canvas;
    this.resizeCanvas();
  }

  setSize(width: number, height: number): void {
    this.assertUsable();
    if (this.busy) throw new Error("Cannot resize a stereo output during render");
    validateSize(width, height);
    if (this.width === width && this.height === height) return;
    this.releaseTargets();
    this.width = width;
    this.height = height;
    this.resizeCanvas();
  }

  /** Reset just the selected eye's temporal history on the next render. */
  cameraCut(eye: "left" | "right"): void {
    this.assertUsable();
    if (this.busy) throw new Error("Cannot cut during a stereo render");
    if (eye !== "left" && eye !== "right") throw new RangeError("Invalid stereo eye");
    if (!this.targets) return;
    const index = eye === "left" ? 0 : 1;
    const previous = this.targets[index];
    this.targets[index] = this.createEyeTarget(eye, previous);
    previous.dispose();
  }

  /** Present both eyes without any pixel readback. */
  present(source: StereoSource, frame: StereoFrameCamera): Promise<StereoPresentation> {
    return this.draw(source, frame, false);
  }

  /** Compatibility entry point for callers requesting pixels. */
  render(source: StereoSource, frame: StereoFrameCamera): Promise<StereoOutputFrame> {
    return this.exportFrame(source, frame);
  }

  exportFrame(source: StereoSource, frame: StereoFrameCamera): Promise<StereoOutputFrame> {
    return this.draw(source, frame, true);
  }

  private draw(source: StereoSource, frame: StereoFrameCamera, exporting: true): Promise<StereoOutputFrame>;
  private draw(source: StereoSource, frame: StereoFrameCamera, exporting: false): Promise<StereoPresentation>;
  private async draw(source: StereoSource, frame: StereoFrameCamera, exporting: boolean): Promise<StereoPresentation | StereoOutputFrame> {
    this.assertUsable();
    if (this.busy) throw new Error("A stereo render is already in progress");
    const device = this.renderer.device;
    if (!device.getRenderTarget || !device.compositeStereo || (!exporting && !device.presentRenderTarget)) {
      throw new Error("Stereo output requires device stereo composition and target restoration");
    }
    const normalized = normalizeSource(source);
    const views = this.createViews(frame);
    const previous = device.getRenderTarget();
    this.busy = true;
    try {
      const targets = this.ensureTargets(views);
      for (const index of [0, 1] as const) {
        if (this.disposed) throw new Error("Stereo output was disposed during render");
        const view = views[index];
        const eyeSource: RenderSource = { ...normalized, cameraPosition: view.cameraPosition, views: undefined };
        const input = { source: eyeSource, target: targets[index], camera: view.camera };
        if (device.kind === "webgpu") await this.renderer.renderAsync(input);
        else this.renderer.render(input);
      }
      if (this.disposed) throw new Error("Stereo output was disposed during render");
      const { width, height, mode, axis, phase, pitch, duty, leftMatrix, rightMatrix, encoding } = this;
      if (!this.composite || this.composite.disposed) this.composite = device.createRenderTarget({ width, height, format: "rgba8", depth: false, label: "a3d.stereo.composite" });
      const target = this.composite;
      device.setRenderTarget(null);
      device.beginFrame(width, height);
      try {
        device.compositeStereo(targets[0], targets[1], target, { mode, axis, phase, pitch, duty, leftMatrix, rightMatrix, encoding });
        if (!exporting) device.presentRenderTarget!(target);
      } finally {
        device.endFrame();
      }
      if (!exporting) return { width, height, views };
      const data = device.readRenderTargetPixels ? await device.readRenderTargetPixels({ target }) : await device.readRenderTarget?.({ target });
      if (!(data instanceof Uint8Array) || data.length !== width * height * 4) throw new Error("Invalid asynchronous stereo readback");
      if (this.disposed) throw new Error("Stereo output was disposed during render");
      const pixels = new Uint8ClampedArray(flipRows(data, width, height).buffer);
      this.paint(pixels);
      return { width, height, pixels, views };
    } finally {
      try { device.setRenderTarget(previous); }
      finally {
        this.busy = false;
        if (this.disposed) this.releaseTargets();
      }
    }
  }

  /**
   * Route top-left-origin output pixels to the correct eye and its NDC. In a
   * composite, a barrier chooses the displayed strip; an anaglyph defaults to
   * the left eye and may be overridden. Points outside the image return null.
   */
  mapPointer(x: number, y: number, eye?: "left" | "right"): StereoPointer | null {
    this.assertUsable();
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("Pointer coordinates must be finite");
    if (eye !== undefined && eye !== "left" && eye !== "right") throw new RangeError("Pointer eye must be left or right");
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    const rects = this.viewRectangles();
    let index: 0 | 1;
    if (this.mode === "side-by-side") index = x < rects[0].width ? 0 : 1;
    else if (this.mode === "over-under") index = y < rects[0].height ? 0 : 1;
    else if (eye) index = eye === "left" ? 0 : 1;
    else if (this.mode === "parallax-barrier") index = (Math.floor(this.axis === "x" ? x : y) + this.phase) % this.pitch < this.pitch * this.duty ? 0 : 1;
    else index = 0;
    const rect = rects[index];
    const localX = x - rect.x;
    const localY = y - rect.y;
    return { eye: index === 0 ? "left" : "right", x: localX, y: localY, ndc: [2 * localX / rect.width - 1, 1 - 2 * localY / rect.height] };
  }

  /** Convert client/CSS coordinates using the displayed canvas rectangle. */
  mapClientPointer(clientX: number, clientY: number, rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }, eye?: "left" | "right"): StereoPointer | null {
    if (![clientX, clientY, rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) throw new RangeError("Pointer rectangle must be finite with positive dimensions");
    return this.mapPointer((clientX - rect.left) * this.width / rect.width, (clientY - rect.top) * this.height / rect.height, eye);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.busy) this.releaseTargets();
  }

  private createViews(frame: StereoFrameCamera): [StereoOutputView, StereoOutputView] {
    if (!Number.isFinite(frame.near) || frame.near <= 0 || this.convergenceDistance <= frame.near) throw new RangeError("Stereo convergenceDistance must exceed a positive near plane");
    if (frame.viewMatrix.length !== 16 || frame.projectionMatrix.length !== 16 || frame.cameraPosition.length !== 3 || [...Array.from(frame.viewMatrix), ...Array.from(frame.projectionMatrix), ...frame.cameraPosition].some((value) => !Number.isFinite(value))) throw new RangeError("Stereo frame must contain finite camera matrices and position");
    const rigFrame = {
      cameraPosition: [...frame.cameraPosition] as [number, number, number],
      near: frame.near,
      viewMatrix: Array.from(frame.viewMatrix) as Mat4,
      projectionMatrix: Array.from(frame.projectionMatrix) as Mat4
    };
    const rig = createStereoCameraRig({ frame: rigFrame, viewport: { x: 0, y: 0, width: this.width, height: this.height }, eyeSeparation: this.eyeSeparation, convergenceDistance: this.convergenceDistance });
    const rectangles = this.viewRectangles();
    const views = rig.views.map((eye, index) => {
      const viewport = rectangles[index]!;
      const projection = Array.from(frame.projectionMatrix) as Mat4;
      // The supplied projection describes the whole output; compensate for the
      // eye viewport aspect and shift the frustum so its convergence plane aligns.
      projection[0] *= (this.width / this.height) / (viewport.width / viewport.height);
      projection[8] -= projection[0] * eye.eyeOffset / this.convergenceDistance;
      const vp = multiplyMat4(projection, eye.viewMatrix);
      return { eye: eye.eye, viewport, cameraPosition: eye.cameraPosition, camera: { viewMatrix: eye.viewMatrix, projectionMatrix: projection, viewProjectionMatrix: vp } };
    });
    return [views[0]!, views[1]!];
  }

  private viewRectangles(): [StereoOutputView["viewport"], StereoOutputView["viewport"]] {
    const leftWidth = Math.floor(this.width / 2);
    const topHeight = Math.floor(this.height / 2);
    return this.mode === "side-by-side"
      ? [{ x: 0, y: 0, width: leftWidth, height: this.height }, { x: leftWidth, y: 0, width: this.width - leftWidth, height: this.height }]
      : this.mode === "over-under"
        ? [{ x: 0, y: 0, width: this.width, height: topHeight }, { x: 0, y: topHeight, width: this.width, height: this.height - topHeight }]
        : [{ x: 0, y: 0, width: this.width, height: this.height }, { x: 0, y: 0, width: this.width, height: this.height }];
  }

  private ensureTargets(views: readonly [StereoOutputView, StereoOutputView]): [RenderTarget, RenderTarget] {
    if (this.targets && !this.targets.some((target) => target.disposed)) return this.targets;
    this.releaseTargets();
    const created: RenderTarget[] = [];
    try {
      for (const view of views) created.push(this.createEyeTarget(view.eye, view.viewport));
    } catch (error) {
      for (const target of created) target.dispose();
      throw error;
    }
    this.targets = [created[0]!, created[1]!];
    return this.targets;
  }

  private createEyeTarget(eye: "left" | "right", { width, height }: { width: number; height: number }): RenderTarget {
    return this.renderer.device.createRenderTarget({ width, height, format: "rgba8", depth: true, label: `a3d.stereo.${eye}` });
  }

  private paint(pixels: Uint8ClampedArray): void {
    if (!this.canvas) return;
    const context = this.canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!context) throw new Error("Stereo output canvas has no 2D context");
    const image = context.createImageData(this.width, this.height);
    image.data.set(pixels);
    context.putImageData(image, 0, 0);
  }
  private resizeCanvas(): void { if (this.canvas) { this.canvas.width = this.width; this.canvas.height = this.height; } }
  private releaseTargets(): void {
    this.targets?.forEach((target) => target.dispose());
    this.targets = null;
    this.composite?.dispose();
    this.composite = null;
  }
  private assertUsable(): void { if (this.disposed) throw new Error("Stereo output is disposed"); }
}

function colorMatrix(matrix: ArrayLike<number>): readonly number[] {
  if (matrix.length !== 9) throw new RangeError("Stereo color matrix must contain nine entries");
  const entries = Array.from(matrix);
  if (!entries.every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n)))) throw new RangeError("Stereo matrix entries must be finite");
  return entries;
}

function normalizeSource(source: StereoSource): RenderSource {
  if (source instanceof Scene) return { scene: source };
  if (Symbol.iterator in Object(source)) return { renderItems: boundedArray(source as Iterable<RenderItem>, 100_000, "render items") };
  const base = source as RenderSource;
  // Snapshot explicit iterables once so one-shot generators and collectors do
  // not produce a different scene for each eye.
  const renderItems = boundedArray(base.collectRenderItems?.() ?? [], 100_000, "render items");
  for (const item of base.renderItems ?? []) {
    if (renderItems.length >= 100_000) throw new RangeError("Stereo render item budget exceeded");
    renderItems.push(item);
  }
  return { ...base, collectRenderItems: undefined, renderItems, ...(base.collectedLights ? { collectedLights: boundedArray(base.collectedLights, 4096, "lights") } : {}) };
}
function boundedArray<T>(source: Iterable<T>, max: number, label: string): T[] {
  const result: T[] = [];
  for (const item of source) {
    if (result.length >= max) throw new RangeError(`Stereo ${label} budget exceeded`);
    result.push(item);
  }
  return result;
}
function flipRows(data: Uint8Array, width: number, height: number): Uint8Array {
  const row = width * 4;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return out;
}
function validateSize(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2 || width * height > MAX_PIXELS) throw new RangeError(`Stereo output dimensions must be at least 2x2 and at most ${MAX_PIXELS} pixels`);
}
