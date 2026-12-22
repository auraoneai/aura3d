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

/**
 * `qualityRebuild` declarations of public facades that have not booted yet. World builders called right
 * after `createAuraApp` (before `await app.ready()`) read them, so they decide with the app's flags as
 * they would with a booted core app (`world/flags.ts`). Released when the core app takes over or the
 * facade is disposed.
 */
const pendingDeclarations = new Map<object, unknown>();

export function declarePendingAppFlags(facade: object, source: unknown): () => void {
  pendingDeclarations.set(facade, source ?? null);
  return () => { pendingDeclarations.delete(facade); };
}

/** The pending facades and their `qualityRebuild` declarations (`null` = none declared). */
export function pendingAppFlagDeclarations(): ReadonlyMap<object, unknown> {
  return pendingDeclarations;
}

/**
 * A runtime node handle the facade returned before the boot (`app.nodes.require(id)` on a cold app) answers this key
 * with the core handle it was bound to at mount, so internals keyed by core handles (scene queries) resolve it.
 */
export const PENDING_RUNTIME_HANDLE_LIVE = Symbol.for("aura3d.pendingRuntimeHandle.live");

/** The core handle behind a pre-boot facade handle once the app has mounted; any other handle is returned as is. */
export function liveRuntimeHandle<T extends object>(handle: T): T {
  const live = (handle as Record<symbol, unknown>)[PENDING_RUNTIME_HANDLE_LIVE];
  return live && typeof live === "object" ? live as T : handle;
}
