import type { Renderer } from "@aura3d/rendering";

/** Native attachments are borrowed only until the next submission, resize, loss or disposal. */
export interface MountedFrameCapture {
  /**
   * Arm the next main view before step/stepAsync. Keys are runtime IDs or
   * "runtimeId#material:Name" for imported material overrides. Zero marks occluders.
   * Use "$background" to identify uncovered pixels (default zero).
   * The same opaque frame object must be passed to getFrameCapture after submission.
   */
  requestFrameCapture?(frame: object, objectIds: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }): void;
  /** Borrow same-frame native attachments for a device probe without drawing again. */
  getFrameCapture?(frame: object): ReturnType<Renderer["getFrameCapture"]>;
}

type CaptureRenderer = Pick<Renderer, "requestFrameCapture" | "getFrameCapture" | "cancelFrameCapture">;

/** Stage separately from the GPU request so probe and mirror draws cannot consume it. */
export class FrameCaptureSession {
  private pending?: { frame: object; ids: ReadonlyMap<string, number>; includeNormals: boolean };
  private submitted?: object;

  constructor(private readonly renderer: CaptureRenderer) {}

  request(frame: object, objectIds: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }): void {
    if (!frame || typeof frame !== "object") throw new TypeError("Frame capture requires a frame object");
    if (this.pending) throw new Error("Frame capture already pending");
    const ids = new Map(objectIds);
    if (!ids.size) throw new Error("Frame capture requires object IDs");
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
  }

  fail(): void {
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
