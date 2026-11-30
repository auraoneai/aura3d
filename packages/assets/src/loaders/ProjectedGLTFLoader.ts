import type { AssetLoadRequest, AssetLoader } from "../AssetLoader.js";
import type { FormatAdapter } from "../FormatRegistry.js";
import { GLTFLoader, type GLTFAsset } from "../GLTFLoader.js";
import { createGLTFRenderResources } from "../GLTFRenderResources.js";
import type { LoadContext } from "../LoadContext.js";

/** A loader that projects a non-glTF source into the native glTF scene path. */
export class ProjectedGLTFLoader<S> implements AssetLoader<GLTFAsset> {
  private readonly sources = new WeakMap<GLTFAsset, S>();
  constructor(readonly type: string, private readonly source: AssetLoader<S>, private readonly project: (value: S) => Promise<GLTFAsset>) {}
  canLoad(request: AssetLoadRequest): boolean { return this.source.canLoad(request); }
  async load(request: AssetLoadRequest, context: LoadContext): Promise<GLTFAsset> {
    const value = await this.source.load(request, context);
    let projected: GLTFAsset;
    try { projected = await this.project(value); }
    catch (error) { await this.source.dispose?.(value); throw error; }
    const signal = context.signalFor(request.signal);
    if (signal?.aborted) {
      new GLTFLoader().dispose(projected);
      await this.source.dispose?.(value);
      throw signal.reason ?? new DOMException("Asset load aborted", "AbortError");
    }
    this.sources.set(projected, value);
    return projected;
  }
  /** The typed source record (for example the SVG document or MD2 frames). */
  sourceOf(asset: GLTFAsset): S | undefined { return this.sources.get(asset); }
  async dispose(asset: GLTFAsset): Promise<void> {
    const value = this.sources.get(asset);
    this.sources.delete(asset);
    new GLTFLoader().dispose(asset);
    if (value !== undefined) await this.source.dispose?.(value);
  }
}

/** SVG paint uses the painter's order; keep it in root render resources. */
export function withSVGPaintOrder(base: FormatAdapter<GLTFAsset>): FormatAdapter<GLTFAsset> {
  return {
    ...base,
    async buildGLTFResources(asset, options) {
      const resources = await createGLTFRenderResources(asset, options);
      try {
        resources.scene.traverse((node) => {
          if (!node.renderable) return;
          const order = /-(\d+)$/.exec(node.name);
          if (order) node.renderOrder = Number(order[1]) + 1;
          node.renderable.castShadow = false; node.renderable.receiveShadow = false;
        });
      } catch (error) { resources.dispose(); throw error; }
      return resources;
    }
  };
}
