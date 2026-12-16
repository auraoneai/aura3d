import type { EnvironmentProbe } from "../contracts/environment.js";

/** Embedded environment preset names that may be registered without static bundle edges. */
export type EmbeddedEnvironmentPresetName = "neutral" | "softbox";

/** Async factory returning a decoded embedded environment probe. */
export type EmbeddedEnvironmentProbeLoader = () => Promise<EnvironmentProbe>;

const EMBEDDED_ENV_REGISTRY_KEY = Symbol.for("aura3d.rendering.embeddedEnvironmentLoaders");

function registry(): Map<string, EmbeddedEnvironmentProbeLoader> {
  const store = globalThis as Record<symbol, Map<string, EmbeddedEnvironmentProbeLoader> | undefined>;
  let map = store[EMBEDDED_ENV_REGISTRY_KEY];
  if (!map) {
    map = new Map<string, EmbeddedEnvironmentProbeLoader>();
    store[EMBEDDED_ENV_REGISTRY_KEY] = map;
  }
  return map;
}

/**
 * Register a lazy embedded probe loader for `preset` (e.g. `"neutral"` or `"softbox"`).
 * Keeping embedded payloads behind this registry prevents minimal WebGL2 consumers
 * from statically pulling ~261 KB gzip of baked HDRI data into their bundles.
 */
export function registerEmbeddedEnvironmentLoader(
  preset: EmbeddedEnvironmentPresetName | string,
  loader: EmbeddedEnvironmentProbeLoader
): void {
  registry().set(preset, loader);
}

/** Remove a previously registered embedded probe loader. */
export function unregisterEmbeddedEnvironmentLoader(preset: EmbeddedEnvironmentPresetName | string): void {
  registry().delete(preset);
}

/** Look up a registered embedded probe loader for `preset`, if any. */
export function getEmbeddedEnvironmentLoader(preset: string): EmbeddedEnvironmentProbeLoader | undefined {
  return registry().get(preset);
}

/** True when an embedded probe loader has been registered for `preset`. */
export function hasEmbeddedEnvironmentLoader(preset: string): boolean {
  return registry().has(preset);
}
