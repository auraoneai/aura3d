import { PENDING_RUNTIME_HANDLE_LIVE } from "./pendingHandleKey.js";
export { declarePendingAppFlags, pendingAppFlagDeclarations } from "./pendingAppFlags.js";
import { pendingDeclarations } from "./pendingAppFlags.js";

/**
 * The public `createAuraApp` returns a facade that boots the full core app asynchronously (WP04 lean
 * bundle). Per-app registries (the prd07 effect system, diagnostics sections) are keyed by the core
 * app, so a caller holding the facade resolves it through here. A core app resolves to itself.
 */
const mountedByFacade = new WeakMap<object, object>();

/** Record the core app a public facade mounted (called once, when the facade's boot creates it). */
export function bindMountedAuraApp(facade: object, mounted: object): void {
  mountedByFacade.set(facade, mounted);
  const waiting = mountListeners.get(facade);
  mountListeners.delete(facade);
  for (const listener of waiting ?? []) listener();
}

const mountListeners = new WeakMap<object, Set<() => void>>();

/** Run `listener` when the pending facade `app` gets its core app. Returns null when `app` is not a pending facade. */
export function onAuraAppMounted(app: object, listener: () => void): (() => void) | null {
  if (mountedByFacade.has(app) || !pendingDeclarations.has(app)) return null;
  let waiting = mountListeners.get(app);
  if (!waiting) mountListeners.set(app, (waiting = new Set()));
  waiting.add(listener);
  return () => { waiting.delete(listener); };
}

/** The core app behind `app`: the mounted app for a booted facade, otherwise `app` itself. */
export function mountedAuraApp<T extends object>(app: T): T {
  return (mountedByFacade.get(app) as T | undefined) ?? app;
}

/** The core handle behind a pre-boot facade handle once the app has mounted; any other handle is returned as is. */
export function liveRuntimeHandle<T extends object>(handle: T): T {
  const live = (handle as Record<symbol, unknown>)[PENDING_RUNTIME_HANDLE_LIVE];
  return live && typeof live === "object" ? live as T : handle;
}
