import { redactAssetUrl, type AssetLoadRequest, type AssetLoader } from "./AssetLoader";

/**
 * The table of loaders an {@link AssetManager} chooses from, keyed by each loader's `type`. `find` uses
 * `request.type` when it is set and otherwise returns the first loader, in registration order, whose
 * `canLoad` accepts the request. `register`, `get` and `find` throw when the type is taken or nothing matches.
 *
 * @example
 * import { AssetRegistry, ImageLoader, ShaderLoader } from "@aura3d/engine/assets";
 *
 * const registry = new AssetRegistry();
 * registry.register(new ImageLoader());
 * registry.register(new ShaderLoader());
 * console.log(registry.list());                                   // ["image", "shader"]
 * console.log(registry.find({ url: "/shaders/water.wgsl" }).type); // "shader"
 */
export class AssetRegistry {
  private readonly loaders = new Map<string, AssetLoader>();

  /** Add a loader. Throws if a loader with the same `type` is already registered. */
  register(loader: AssetLoader): void {
    if (this.loaders.has(loader.type)) {
      throw new Error(`Asset loader type already registered: ${redactAssetUrl(loader.type)}`);
    }

    this.loaders.set(loader.type, loader);
  }

  /** Remove the loader of that type. Returns whether one was registered. Handles it already produced stay valid. */
  unregister(type: string): boolean {
    return this.loaders.delete(type);
  }

  /** The loader registered for `type`. Throws when there is none. */
  get(type: string): AssetLoader {
    const loader = this.loaders.get(type);
    if (!loader) {
      throw new Error(`No asset loader registered for type: ${redactAssetUrl(type)}`);
    }

    return loader;
  }

  /** The loader for a request: by `request.type` if set, otherwise the first whose `canLoad` returns true. Throws when none matches. */
  find(request: AssetLoadRequest): AssetLoader {
    if (request.type) {
      return this.get(request.type);
    }

    for (const loader of this.loaders.values()) {
      if (loader.canLoad(request)) {
        return loader;
      }
    }

    throw new Error(`No asset loader can load ${redactAssetUrl(request.url)}`);
  }

  /** Registered loader types in registration order. */
  list(): readonly string[] {
    return [...this.loaders.keys()];
  }
}
