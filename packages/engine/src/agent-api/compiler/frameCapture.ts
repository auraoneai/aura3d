import type { Renderer } from "@aura3d/rendering";

/** Native attachments are borrowed only until the next submission, resize, loss or disposal. */
export interface MountedFrameCapture {
  /**
   * Arm the next main view before step/stepAsync.
   *
   * Without `objectIds` (or with an empty map) the capture is the linear HDR radiance alone. That works for every scene
   * the renderer draws through its HDR target, whether or not its nodes have runtime ids, and `ids` is all zero.
   *
   * With entries, keys are runtime IDs or "runtimeId#material:Name" for imported material overrides, and every
   * drawn node that has a runtime id must be listed. Zero marks occluders. Use "$background" to identify uncovered
   * pixels (default zero). Nodes without a runtime id are occluders too (ID 0); the capture's `unidentified` counts
   * them, including those the ID pass cannot draw (blended or custom-shader surfaces), which `ids` sees through.
   * The same opaque frame object must be passed to getFrameCapture after submission.
   */
  requestFrameCapture?(frame: object, objectIds?: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }): void;
  /** Borrow same-frame native attachments for a device probe without drawing again. */
  getFrameCapture?(frame: object): ReturnType<Renderer["getFrameCapture"]>;
  /** The presented (display-referred) image of the captured frame, copied in the submitting task. */
  getFrameCaptureDisplay?(frame: object): FrameCaptureDisplayImage;
}

type CaptureRenderer = Pick<Renderer, "requestFrameCapture" | "getFrameCapture" | "cancelFrameCapture">;

/** A 2D-drawable copy target (DOM canvas or OffscreenCanvas). */
export type CaptureDisplayCanvas = { width: number; height: number; getContext(type: "2d"): unknown };
/** Something `drawImage` accepts that also reports its size: the presenting canvas. */
export type CaptureDisplaySource = CanvasImageSource & { readonly width: number; readonly height: number };

/** The presented, display-referred image of a captured frame (see {@link FrameCaptureSession.recordDisplay}). */
export interface FrameCaptureDisplayImage {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/**
 * Read a recorded presented image back as straight-alpha RGBA8 (row 0 at the top). `draw` runs on the 2D
 * context after the image, before the read, so label burn-in can composite into the same pixels.
 */
export function frameCaptureDisplayPixels(
  display: FrameCaptureDisplayImage,
  draw?: (context: CanvasRenderingContext2D) => void,
  createCanvas: (width: number, height: number) => CaptureDisplayCanvas = createDisplayCanvas
): Uint8ClampedArray {
  const target = createCanvas(display.width, display.height);
  const context = target.getContext("2d") as CanvasRenderingContext2D | null;
  if (!context) throw new Error("FRAME_CAPTURE_DISPLAY_UNAVAILABLE: no 2D context for the display read");
  context.drawImage(display.image, 0, 0, display.width, display.height);
  draw?.(context);
  return context.getImageData(0, 0, display.width, display.height).data;
}

function createDisplayCanvas(width: number, height: number): CaptureDisplayCanvas {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height) as unknown as CaptureDisplayCanvas;
  throw new Error("FRAME_CAPTURE_DISPLAY_UNAVAILABLE: no canvas 2D implementation in this realm");
}

/** Stage separately from the GPU request so probe and mirror draws cannot consume it. */
export class FrameCaptureSession {
  private pending?: { frame: object; ids: ReadonlyMap<string, number>; includeNormals: boolean };
  private submitted?: object;
  private display?: { readonly frame: object; readonly image?: FrameCaptureDisplayImage; readonly error?: string };

  constructor(
    private readonly renderer: CaptureRenderer,
    private readonly createCanvas: (width: number, height: number) => CaptureDisplayCanvas = createDisplayCanvas
  ) {}

  request(frame: object, objectIds: ReadonlyMap<string, number> = new Map(), options?: { readonly includeNormals?: boolean }): void {
    if (!frame || typeof frame !== "object") throw new TypeError("Frame capture requires a frame object");
    if (this.pending) throw new Error("Frame capture already pending");
    const ids = new Map(objectIds);
    for (const [key, id] of ids) {
      if (typeof key !== "string" || !key.trim() || !Number.isInteger(id) || id < 0 || id > 0xffffffff) {
        throw new TypeError("Frame capture requires named uint32 object IDs");
      }
    }
    this.pending = { frame, ids, includeNormals: options?.includeNormals === true };
    this.submitted = undefined;
  }

  /** Consume the request even when frame preparation fails before the main pass. */
  begin(): (() => void) | undefined {
    const request = this.pending;
    this.pending = undefined;
    this.submitted = undefined;
    if (!request) return;
    return () => {
      if (request.includeNormals) this.renderer.requestFrameCapture(request.frame, request.ids, { includeNormals: true });
      else this.renderer.requestFrameCapture(request.frame, request.ids);
      this.submitted = request.frame;
    };
  }

  invalidate(): void {
    // Ordinary turnover reuses native storage. The renderer revokes its own
    // handles on the next submission, resize, loss or disposal.
    this.submitted = undefined;
    this.display = undefined;
  }

  /**
   * Copy the presented frame of the submission that resolved the capture, in the same task as that submission
   * (a WebGL drawing buffer is cleared once the browser composites it). The copy is the display-referred image the
   * canvas shows: the frame's own post chain, tone mapping, exposure and output encoding. It costs one canvas copy on
   * frames that resolved a capture request, and nothing on any other frame. A failed copy is remembered and reported
   * by {@link readDisplay}; it never fails the frame.
   */
  recordDisplay(source: CaptureDisplaySource): void {
    const frame = this.submitted;
    if (!frame) return;
    try {
      const width = Math.max(1, Math.floor(source.width));
      const height = Math.max(1, Math.floor(source.height));
      const copy = this.createCanvas(width, height);
      const context = copy.getContext("2d") as CanvasRenderingContext2D | null;
      if (!context) throw new Error("no 2D context for the display copy");
      context.drawImage(source, 0, 0, width, height);
      this.display = { frame, image: { image: copy as unknown as CanvasImageSource, width, height } };
    } catch (error) {
      this.display = { frame, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** The presented image recorded for `frame` by {@link recordDisplay}; throws when there is none. */
  readDisplay(frame: object): FrameCaptureDisplayImage {
    if (!this.submitted || this.submitted !== frame) throw new Error("No current capture for this frame");
    const display = this.display;
    if (!display || display.frame !== frame) throw new Error("FRAME_CAPTURE_DISPLAY_UNAVAILABLE: the capture's presented frame was not recorded");
    if (!display.image) throw new Error(`FRAME_CAPTURE_DISPLAY_UNAVAILABLE: ${display.error ?? "copy failed"}`);
    return display.image;
  }

  fail(): void {
    this.display = undefined;
    if (!this.submitted) return;
    this.submitted = undefined;
    this.renderer.cancelFrameCapture();
  }

  read(frame: object): ReturnType<Renderer["getFrameCapture"]> {
    if (!this.submitted || this.submitted !== frame) throw new Error("No current capture for this frame");
    return this.renderer.getFrameCapture(frame);
  }

  status() {
    if (this.pending) return "pending" as const;
    if (!this.submitted) return undefined;
    try {
      this.read(this.submitted);
      return "available" as const;
    } catch {
      return "unavailable" as const;
    }
  }
}
