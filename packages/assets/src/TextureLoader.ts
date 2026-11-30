import { AssetLoadError, mergeAssetRequestOptions, type AssetLoadRequest, type AssetLoader } from "./AssetLoader";
import type { LoadContext } from "./LoadContext";
import type { ImageAsset } from "./ImageLoader";
import type { AssetHandle } from "./AssetHandle";

/** A decoded image tagged for use as a texture: pixel size, the image source, and a `colorSpace` that this loader always sets to `"srgb"`. */
export interface TextureDescriptorAsset {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly colorSpace: "srgb" | "linear";
  readonly source: ImageAsset["source"];
}

/**
 * Asset loader of type `"texture"`. It only answers requests that name `type: "texture"`, and it loads the
 * image as a dependency of type `"image"`, so an {@link ImageLoader} must be registered on the same manager.
 * It creates no GPU texture. Releasing the handle releases the underlying image.
 *
 * @example
 * import { AssetManager, ImageLoader, TextureLoader, type TextureDescriptorAsset } from "@aura3d/engine/assets";
 *
 * const manager = new AssetManager({ credentials: "omit" });
 * manager.register(new ImageLoader());
 * manager.register(new TextureLoader());
 * const albedo = await manager.load<TextureDescriptorAsset>("/textures/brick.webp", { type: "texture" });
 * console.log(albedo.value.width, albedo.value.colorSpace); // e.g. 1024 "srgb"
 */
export class TextureLoader implements AssetLoader<TextureDescriptorAsset> {
  readonly type = "texture";
  private readonly detachedImages = new WeakMap<TextureDescriptorAsset, AssetHandle<ImageAsset>>();

  canLoad(request: AssetLoadRequest): boolean {
    return request.type === this.type && (/\.(?:png|jpg|jpeg|webp|gif|avif)(?:[?#].*)?$/i.test(request.url) || request.url.startsWith("data:image/"));
  }

  async load(request: AssetLoadRequest, context: LoadContext): Promise<TextureDescriptorAsset> {
    const signal = context.signalFor(request.signal);
    const image = await context.loadDependency<ImageAsset>(request.url, "image", {
      ...mergeAssetRequestOptions(context.requestOptionsFor(request.url), request),
      format: request.format,
      signal,
      ...(request.onProgress ? { onProgress: request.onProgress } : {})
    });
    try {
      if (signal?.aborted) throw new AssetLoadError("Asset load aborted", request.url, context.dependencyChain, signal.reason);
      context.throwIfAborted(request.url);
      const texture: TextureDescriptorAsset = {
        url: request.url,
        width: image.value.width,
        height: image.value.height,
        colorSpace: "srgb",
        source: image.value.source
      };
      // When invoked directly, the loader has no enclosing handle to own the
      // image. Keep that acquisition until dispose(texture); a manager-owned
      // context instead transfers it to the manager's dependency graph.
      if (!context.tracksDependencies) this.detachedImages.set(texture, image);
      return texture;
    } catch (error) {
      if (!context.tracksDependencies) await image.release();
      throw error;
    }
  }

  async dispose(texture: TextureDescriptorAsset): Promise<void> {
    const image = this.detachedImages.get(texture);
    if (!image) return;
    this.detachedImages.delete(texture);
    await image.release();
  }
}
