import { Texture } from "@aura3d/rendering";
import type { AuraTextureRef } from "./types.js";
import type { TextureHandle } from "./texture.js";

export type TextureViewOptions = Partial<Omit<AuraTextureRef, "kind" | "id" | "needsUpdate" | "dispose">>;

export const sharedSourceOf = new WeakMap<TextureHandle, SharedTextureSource>();

/** Owns one decoded RGBA8 image. Release the source after creating views to transfer ownership to them. */
export class SharedTextureSource {
  private readonly views = new Set<Texture>();
  private released = false;
  private revision = 0;

  constructor(private readonly original: Texture, private readonly makeHandle: (texture: Texture) => TextureHandle, private refresh?: () => void) {
    if (original.disposed || original.format !== "rgba8" || original.dimension !== "2d" ||
        (!original.source && !original.data) || original.mipLevels.length) {
      throw new TypeError("texture.source requires a live, single-level RGBA8 image");
    }
  }

  get version(): number { return this.revision; }

  view(options: TextureViewOptions = {}): TextureHandle {
    const original = this.original;
    if (this.released || original.disposed) throw new Error("Texture source released");
    const texture = new Texture({
      width: original.width, height: original.height, colorSpace: original.colorSpace,
      ...(original.source ? { source: original.source } : { data: original.data!, copyCpuData: false }),
      dynamic: true, flipY: original.flipY, generateMipmaps: original.generateMipmaps, label: "texture.source.view"
    });
    try {
      const handle = this.makeHandle(texture);
      Object.assign(handle, options);
      sharedSourceOf.set(handle, this);
      this.views.add(texture);
      texture.onDispose(() => {
        sharedSourceOf.delete(handle);
        this.views.delete(texture);
        this.closeIfUnused();
      });
      return handle;
    } catch (error) {
      texture.dispose();
      throw error;
    }
  }

  /** Publish a complete replacement or signal a changed live image, synchronously across all views. */
  update(pixels?: Uint8Array | Uint8ClampedArray): void {
    if (this.original.disposed) throw new Error("Texture source closed");
    if (pixels !== undefined) {
      const retained = this.original.data;
      if (!(retained instanceof Uint8Array || retained instanceof Uint8ClampedArray) || pixels.length !== retained.length) {
        throw new RangeError("Texture source update requires a complete RGBA8 data image");
      }
      retained.set(pixels);
      this.refresh = undefined;
    } else this.refresh?.();
    this.revision++;
    for (const texture of this.views) texture.recordContentChange();
  }

  dispose(): void {
    this.released = true;
    this.closeIfUnused();
  }

  private closeIfUnused(): void {
    if (this.released && !this.views.size) {
      this.refresh = undefined;
      this.original.dispose();
    }
  }
}
