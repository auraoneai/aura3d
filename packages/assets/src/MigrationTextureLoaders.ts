import { ImageLoader, type ImageAsset } from "./ImageLoader";
import { LoadContext } from "./LoadContext";
import { CallbackLoader } from "./MigrationLoaders";

const decoder = new ImageLoader();
type ImageSource = ImageAsset["source"];
type ErrorCallback = (error: unknown) => void;

/** An owned image acquisition. Pass image to texture.canvas or images to texture.cube after completion. */
class LoadedImages {
  private readonly assets: ImageAsset[] = [];
  private released = false;
  version = 0;
  readonly isTexture = true;
  readonly generateMipmaps = true;
  readonly depth = 0;

  set needsUpdate(update: boolean) { if (update) this.version++; }

  acquire(asset: ImageAsset): ImageSource {
    if (this.released) {
      decoder.dispose(asset);
      throw new DOMException("Texture disposed during decode", "AbortError");
    }
    this.assets.push(asset);
    return asset.source;
  }

  dispose(): void {
    this.released = true;
    for (const asset of this.assets.splice(0)) decoder.dispose(asset);
  }
}

class LoadedImage extends LoadedImages {
  image: ImageSource | null = null;
  colorSpace = "";
  flipY = true;
  get width(): number { return this.image?.width ?? 0; }
  get height(): number { return this.image?.height ?? 0; }
}

class LoadedCube extends LoadedImages {
  readonly isCubeTexture = true;
  readonly image: ImageSource[] = [];
  get images(): ImageSource[] { return this.image; }
  colorSpace = "srgb";
  flipY = false;
  // Dimensions belong to individual face images.
  readonly width = 0;
  readonly height = 0;
}

abstract class ImageAcquisition<T, Url> extends CallbackLoader<T, Url> {
  protected decode(path: string, receive: (asset: ImageAsset) => void, fail?: ErrorCallback): void {
    const { manager } = this;
    const url = manager.resolveURL(this.path + path);
    const options = this.requestOptions();
    if (this.crossOrigin === "use-credentials") options.credentials = "include";
    const context = new LoadContext({ signal: this.signal() });
    manager.itemStart(url);
    void decoder.load({ ...options, url }, context).then(receive).catch((error: unknown) => {
      try { fail?.(context.signal?.aborted ? context.signal.reason : error); }
      finally { manager.itemError(url); }
    }).finally(() => manager.itemEnd(url));
  }
}

/** Loads a 2D image through Aura's bounded decoder. Dispose the result after the last use of its image. */
export class MigratedTextureLoader extends ImageAcquisition<LoadedImage, string> {
  load(url: string, onLoad?: (value: LoadedImage) => void, _progress?: (event: ProgressEvent) => void, onError?: ErrorCallback): LoadedImage {
    const result = new LoadedImage();
    this.decode(url, asset => {
      result.image = result.acquire(asset);
      result.needsUpdate = true;
      onLoad?.(result);
    }, onError);
    return result;
  }
}

/** Loads six images in px,nx,py,ny,pz,nz order. Completion order never changes face attribution. */
export class MigratedCubeTextureLoader extends ImageAcquisition<LoadedCube, readonly string[]> {
  load(urls: readonly string[], onLoad?: (value: LoadedCube) => void, _progress?: (event: ProgressEvent) => void, onError?: ErrorCallback): LoadedCube {
    if (!Array.isArray(urls) || urls.length !== 6 || Array.from(urls).some(url => typeof url !== "string")) {
      throw new TypeError("Expected six cube face URLs in px,nx,py,ny,pz,nz order");
    }
    const result = new LoadedCube();
    let completed = 0;
    let failed = false;
    for (const [index, url] of urls.entries()) {
      this.decode(url, asset => {
        if (failed) { decoder.dispose(asset); return; }
        result.images[index] = result.acquire(asset);
        if (++completed === 6) {
          result.needsUpdate = true;
          onLoad?.(result);
        }
      }, error => {
        failed = true;
        result.dispose();
        onError?.(error);
      });
    }
    return result;
  }
}
