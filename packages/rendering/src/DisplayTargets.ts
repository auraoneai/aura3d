import type { Renderer } from "./Renderer";
import type { RenderDevice } from "./RenderDevice";

interface Extent { readonly width: number; readonly height: number }
interface EyeRect extends Extent { readonly x: number; readonly y: number }

function validateSize(width: number, height: number): void {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Expected positive integer display dimensions");
}

/** A secondary canvas uses its own renderer and device. The caller owns the DOM node. */
export class CanvasTarget {
  private released = false;

  constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    private readonly renderer: Renderer,
    readonly ownership: "owned" | "borrowed" = "borrowed"
  ) {
    if (renderer.canvas !== canvas) throw new Error("Canvas target must use its own renderer");
  }

  get width(): number { return this.canvas.width; }
  get height(): number { return this.canvas.height; }
  get lost(): boolean { return this.renderer.device.contextLost || this.renderer.device.disposed; }
  get disposed(): boolean { return this.released; }

  resize(width: number, height: number): void {
    validateSize(width, height);
    this.draw(renderer => renderer.resize(width, height));
  }

  draw<T>(draw: (renderer: Renderer) => T): T {
    if (this.released || this.lost) throw new Error("Canvas target is unavailable");
    return draw(this.renderer);
  }

  dispose(): void {
    if (this.released) return;
    this.released = true;
    if (this.ownership === "owned") this.renderer.dispose();
  }
}

const active = new WeakSet<RenderDevice>();

/** Synchronous WebGL layer lease. Size changes come from the compositor, never from GL storage allocation. */
export class XRRenderTarget {
  readonly ownership = "borrowed";
  private readonly generation: number | undefined;
  private handle: WebGLFramebuffer | null;
  private size: Extent;

  constructor(private readonly device: RenderDevice, framebuffer: WebGLFramebuffer, width: number, height: number) {
    validateSize(width, height);
    if (!framebuffer || device.contextLost || device.disposed || !device.setExternalFramebuffer || !device.setViewport || !device.resetViewport) {
      throw new Error("XR framebuffer is unavailable");
    }
    this.generation = device.generation;
    this.handle = framebuffer;
    this.size = { width, height };
  }

  get width(): number { return this.size.width; }
  get height(): number { return this.size.height; }
  get lost(): boolean { return this.device.disposed || this.device.contextLost || this.device.generation !== this.generation; }
  get disposed(): boolean { return this.handle === null; }

  private assertAvailable(): void {
    if (this.lost || this.disposed || active.has(this.device) || this.device.hasDefaultOutputOverride?.() || this.device.getRenderTarget?.()) {
      throw new Error("XR target is unavailable or already in use");
    }
  }

  resize(width: number, height: number): void {
    this.assertAvailable();
    validateSize(width, height);
    this.size = { width, height };
  }

  draw(viewport: EyeRect, render: () => void): void {
    this.assertAvailable();
    const { x, y, width, height } = viewport;
    validateSize(width, height);
    if (![x, y].every(n => Number.isSafeInteger(n) && n >= 0) || x + width > this.width || y + height > this.height) {
      throw new RangeError("Eye viewport exceeds XR framebuffer");
    }
    const device = this.device;
    active.add(device);
    try {
      device.setExternalFramebuffer!(this.handle, this.width, this.height);
      device.setViewport!(x, y, width, height, { persistent: true });
      render();
    } finally {
      try {
        if (!this.lost) {
          try { device.resetViewport!(); }
          finally { device.setExternalFramebuffer!(null, 0, 0); }
        }
      } finally { active.delete(device); }
    }
  }

  dispose(): void { this.handle = null; }
}
