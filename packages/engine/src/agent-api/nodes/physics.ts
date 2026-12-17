/** Compatibility bindings for the 4.x synchronous physics entry and 6.1.3 transparent lazy async Rapier boot. */
import type { AuraSceneSnapshot } from "./types.js";
import type { PhysicsWorldAccess } from "../physics/PhysicsWorldProvider.js";
import { legacyPhysicsWorldAccess } from "../../public/legacy-physics-access.js";
import { createPhysicsWithAccess, createRuntimeScenePhysicsWithAccess, type AuraRuntimeScenePhysics } from "./physics-core.js";
import { physicsV64Extensions } from "./physicsExtensions.js";

export * from "./physics-core.js";

let physicsPreloaded = false;
let physicsPreloadPending: Promise<void> | undefined;

/** True once {@link preloadPhysics} (or an auto-preloading {@link physics.worldAsync} call) has resolved. */
export function isPhysicsPreloaded(): boolean {
  return physicsPreloaded;
}

/**
 * Initialize the optional Rapier solver before using synchronous physics APIs in a browser build.
 * Deduplicated across concurrent callers; in 6.1.3, `physics.worldAsync()` and `physics.worldFromSceneAsync()`
 * invoke this transparently on first use so physics games need zero manual preload boilerplate.
 */
export function preloadPhysics(): Promise<void> {
  if (physicsPreloaded) return Promise.resolve();
  if (!physicsPreloadPending) {
    physicsPreloadPending = legacyPhysicsWorldAccess.preload().then(() => {
      physicsPreloaded = true;
    }).catch((error: unknown) => {
      physicsPreloadPending = undefined;
      throw error;
    });
  }
  return physicsPreloadPending;
}

// 6.1.3 transparent async bootstrap: `physics.worldAsync()` / `physics.worldFromSceneAsync()` automatically invoke
// `preloadPhysics()` on first use while preserving the 4.x dynamic `@aura3d/physics/world` ensurePhysics contract.
const legacyNamespaceAccess: PhysicsWorldAccess = {
  requireReady: () => legacyPhysicsWorldAccess.requireReady(),
  async preload() {
    await preloadPhysics();
    if (legacyPhysicsWorldAccess.loadMode === "on-demand") {
      return;
    }
    const { ensurePhysics } = await import("@aura3d/physics/world");
    await ensurePhysics();
  }
};

// Annotated explicitly: an inferred type would let tsc spell the physics types through the `@aura3d/physics` root barrel, whose
// declarations reach the optional Rapier peer. `physics-core` names them from the solver-free `@aura3d/physics/solverless`.
export const physics: ReturnType<typeof createPhysicsWithAccess> & typeof physicsV64Extensions = {
  ...createPhysicsWithAccess(legacyNamespaceAccess),
  ...physicsV64Extensions
};

export function createRuntimeScenePhysics(snapshot: AuraSceneSnapshot): AuraRuntimeScenePhysics | undefined {
  return createRuntimeScenePhysicsWithAccess(legacyPhysicsWorldAccess, snapshot);
}
