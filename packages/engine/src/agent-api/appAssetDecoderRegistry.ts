import type { AssetDecoderRegistry } from "@aura3d/assets/browser";

const appAssetDecoders = new WeakMap<object, AssetDecoderRegistry>();

/** Associates a decoder registry with an app instance (Q-15-1 exposure slot). */
export function attachAppAssetDecoders(app: object, registry: AssetDecoderRegistry): void {
  appAssetDecoders.set(app, registry);
}

/** The per-app registry created by `createAppAssetDecoders`, or `undefined`. */
export function getAppAssetDecoders(app: object): AssetDecoderRegistry | undefined {
  return appAssetDecoders.get(app);
}
