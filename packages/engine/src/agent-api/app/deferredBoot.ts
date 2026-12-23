/**
 * The full runtime behind the lazily booting `createAuraApp` facade: this chunk, loaded next to the lane core, carries
 * the core app, mounts it for a facade and replays onto it what the caller did before it existed.
 */
import { createAuraAppWithPhysicsWorldAccess, mountedWorkerApp, workerRuntimeLoaded } from "./createAuraAppCore.js";
import { ensureEffectsLane, ensureOptionalLanesForScene } from "../../lanes/optionalLoader.js";
import type { AuraApp, AuraAppTarget, AuraCreateAppOptions } from "../nodes/types.js";
import type { PhysicsWorldAccess, PhysicsWorldConstructor } from "../physics/PhysicsWorldAccess.js";
import { PREMOUNT_ASSET_CHANNEL } from "../loading/appLoading.js";
import { formatDiagnosticError, sanitizeDiagnosticText } from "../sanitizeDiagnostics.js";
import { hasPendingGameEffects } from "../vfx/pendingGameEffectsSet.js";
import { COMPUTE_SURFACE_FACTORY } from "./computeSurfaceFactory.js";
import { adoptLiveAuraApp } from "./liveApps.js";
import { bindMountedAuraApp } from "./mountedApp.js";
import { readinessErrorCode } from "./readinessOutcome.js";
import { registeredPhysicsAccess } from "./registeredPhysicsAccess.js";
import type { DeferredAppState } from "./deferredState.js";

export { formatDiagnosticError };

/** Text of a premount failure: an error's own message, or the full accessor-safe format. */
export function premountErrorText(error: unknown): string {
  if (error instanceof Error) {
    try {
      const message: unknown = error.message;
      if (typeof message === "string") return sanitizeDiagnosticText(message);
    } catch { /* Fall through to the accessor-safe formatter. */ }
  }
  return formatDiagnosticError(error);
}

/** Register the compute surface factory, for `app.compute` before the app exists. */
export async function loadComputeSurface(): Promise<void> {
  const { createComputeSurface } = await import("../nodes/compute.js");
  (globalThis as Record<symbol, unknown>)[COMPUTE_SURFACE_FACTORY] = createComputeSurface;
}

/** World access that loads the static physics entry on first use. */
function createOnDemandPhysicsAccess(): PhysicsWorldAccess {
  let loaded: PhysicsWorldAccess | undefined;
  let pending: Promise<void> | undefined;
  return {
    loadMode: "on-demand",
    preload(): Promise<void> {
      const registered = registeredPhysicsAccess();
      if (registered) return (loaded = registered).preload();
      if (loaded) return loaded.preload();
      if (!pending) {
        pending = import("../../public/legacy-physics-access.js").then(async (mod) => {
          loaded = mod.legacyPhysicsWorldAccess;
          await loaded.preload();
        });
        void pending.catch(() => { pending = undefined; });
      }
      return pending;
    },
    requireReady(): PhysicsWorldConstructor {
      const active = registeredPhysicsAccess() ?? loaded;
      if (active) return active.requireReady();
      throw new Error("Physics is not preloaded. Await preloadPhysics() before constructing a physics world.");
    }
  };
}

/** The static access, once a scene that declares physics has loaded it. */
let staticPhysicsAccess: PhysicsWorldAccess | undefined;

/**
 * The core app of a page whose runtime is already loaded, created synchronously. `undefined` for a worker app whose own
 * runtime has not loaded: that one needs the facade, which queues calls until it has.
 */
export function createLoadedApp(target: AuraAppTarget, options: AuraCreateAppOptions, physicsAccess?: PhysicsWorldAccess): AuraApp | undefined {
  if (options.worker?.createWorker && !workerRuntimeLoaded()) return undefined;
  return createAuraAppWithPhysicsWorldAccess(physicsAccess ?? registeredPhysicsAccess() ?? staticPhysicsAccess ?? createOnDemandPhysicsAccess(), target, options);
}

/**
 * True when `qualityRebuild.flags` explicitly turns the VFX lane on (`["vfx"]`, `"vfx,..."`, `"all"`,
 * `{ A3D_QR_VFX: true }`): the caller asked for the effects system, scene content or not.
 */
function effectsLaneRequested(options: AuraCreateAppOptions): boolean {
  const flags = (options as { readonly qualityRebuild?: { readonly flags?: unknown } }).qualityRebuild?.flags;
  const tokenOn = (token: string): boolean => {
    const t = token.trim();
    return t === "all" || t === "vfx" || t.startsWith("vfx.");
  };
  if (typeof flags === "string") return flags.split(",").some(tokenOn);
  if (Array.isArray(flags)) return flags.some((token) => typeof token === "string" && tokenOn(token));
  if (flags && typeof flags === "object") {
    const value = (flags as Record<string, unknown>).A3D_QR_VFX;
    return value === true || value === "on" || value === "1" || value === 1;
  }
  return false;
}

/**
 * Mount the core app of a facade. `undefined` when the facade was disposed first. Construction errors the core app
 * throws synchronously (scene validation, physics staging) reject here; the facade reports them from `ready()`.
 */
export async function bootDeferredApp(state: DeferredAppState): Promise<AuraApp | undefined> {
  const { options, channel } = state;
  state.errors.format(premountErrorText);
  const given = await state.physicsAccess;
  if (given && state.physicsAccess instanceof Promise) staticPhysicsAccess = given;
  // Optional lanes the scene needs (effects, world, looks, ...) register their app extensions and per-app systems at
  // core-app creation. The renderer mount loads them too, but a headless app never mounts one. A caller that reached
  // for `app.effects` before the boot, or created a `createGameEffects()` controller waiting for an app to adopt it,
  // gets the effects lane too, so its queued calls replay on the pooled API.
  if (!state.disposed) {
    await Promise.all([
      ensureOptionalLanesForScene(state.nodes),
      state.effects || hasPendingGameEffects() || effectsLaneRequested(options) ? ensureEffectsLane() : undefined
    ]);
  }
  if (state.disposed) return undefined;
  const created = createAuraAppWithPhysicsWorldAccess(given ?? registeredPhysicsAccess() ?? createOnDemandPhysicsAccess(), state.target, {
    ...options,
    scene: state.scene,
    ...(channel ? { [PREMOUNT_ASSET_CHANNEL]: channel } : {})
  });
  // A worker app loads its runtime first; what was queued here has to reach that app and its node handles.
  const app = await mountedWorkerApp(created) ?? created;
  if (state.disposed) {
    await created.disposeAsync();
    return undefined;
  }
  adopt(state, app);
  return app;
}

/** Bind the core app to its facade and replay the calls, node changes and waiters that were queued before it. */
function adopt(state: DeferredAppState, app: AuraApp): void {
  const { facade, errors, waiters } = state;
  state.app = app;
  bindMountedAuraApp(facade, app);
  // The live-app registry keeps listing the handle the caller holds.
  adoptLiveAuraApp(facade, app);
  state.releaseFlags();
  // A queued call that throws on the core app would have thrown at its call site on a booted app. It is reported and
  // the rest of the queue still replays, so one bad call cannot leave the app half adopted.
  const replay = (run: () => void): void => {
    try { run(); } catch (error) { errors.report("Queued call failed when the app mounted", error); }
  };
  for (const call of state.nodeCalls.splice(0)) replay(() => call(app));
  // Re-parent first; each child's local transform (already relative to its parent) is applied below.
  for (const [parent, child] of state.attaches.splice(0)) {
    const liveParent = app.nodes.get(parent.id!), liveChild = app.nodes.get(child.id!);
    if (liveParent && liveChild) replay(() => { liveParent.attach(liveChild); });
  }
  for (const [id, entry] of state.index) {
    const target = app.nodes.get(id);
    if (!target) continue;
    // From here on the pending handle is this core handle (identity-bound, so a later id reuse is not followed).
    entry.live = target;
    const { position, rotation, scale, pivot, instances } = entry;
    if (entry.moved) replay(() => { target.setTransform({ position, rotation, scale, pivot }); });
    if (instances) replay(() => { (target[instances.method] as (...args: readonly unknown[]) => unknown)(...instances.args); });
    if (Object.keys(entry.userData).length > 0) Object.assign(target.userData, entry.userData);
    for (const effect of entry.effects) replay(() => { target.attachEffect(effect); });
    for (const call of entry.calls.splice(0)) replay(() => call(target));
  }
  for (const call of state.appCalls.splice(0)) replay(() => call(app));
  replay(() => state.flushPhysics());
  for (const callback of state.frameCallbacks) app.onFrame(callback);
  if (state.paused !== undefined) { if (state.paused) app.pause(); else app.resume(); }
  for (const waiter of [...waiters]) {
    waiters.delete(waiter);
    app.readiness(waiter.options).then(waiter.settle, (error: unknown) => {
      waiter.settle({ state: "failed", code: readinessErrorCode(error), message: formatDiagnosticError(error) });
    });
  }
}
