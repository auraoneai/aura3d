import { createAuraApp } from "../../../packages/engine/src/agent-api/app/createAuraApp";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";

/**
 * Since 6.1.3 the first non-minimal `createAuraApp` of a page returns a facade that loads the full runtime and mounts
 * the core app asynchronously; once the runtime is cached, `createAuraApp` returns the core app synchronously. Suites
 * that assert the core app's synchronous behaviour (mount requests started by `createAuraApp`, construction errors it
 * throws, core-only members read right after creation) load the runtime first, as a page does after its first app.
 */
export async function loadFullAppRuntime(options: { readonly physics?: boolean } = {}): Promise<void> {
  // `physics: true` warms with an app that declares a physics world, so the synchronous physics access is cached as
  // well: later apps then stage their bodies while `createAuraApp` runs, as on a page whose first app used physics.
  const warm = createAuraApp(null, { scene: scene(), autoStart: false, ...(options.physics ? { physics: {} } : {}) });
  await warm.ready();
  warm.dispose();
}

/** The core app a lazily booting facade mounted (`undefined` before the mount, and for a core app itself). */
export function deferredRealApp(app: object): object | undefined {
  const read = Reflect.get(app, Symbol.for("a3d.deferredRealApp")) as (() => object | undefined) | undefined;
  return read?.();
}

/** True when `app` is the lazily booting facade (the runtime was not cached when it was created). */
export function isDeferredFacade(app: object): boolean {
  return typeof Reflect.get(app, Symbol.for("a3d.deferredRealApp")) === "function";
}
