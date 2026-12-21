// WP-3 minimal direct path: the dispatch `createAuraApp` and `defineStage` share. A scene the direct WebGL2 kernel can
// draw mounts with no renderer, physics or full-core import; anything else goes to the full runtime
// (`deferredFullApp.ts`), which `createAuraApp` imports statically and `defineStage` imports on demand.
import type { AuraApp, AuraAppTarget, AuraCreateAppOptions, AuraSceneSnapshot } from "../nodes/types.js";
import type { PhysicsWorldAccess } from "../physics/PhysicsWorldAccess.js";
import { assertNoRemovedRendererSurface } from "../../contracts/runtimeError.js";
import { createDirectWebGL2Kernel, isMinimalDirectWebGL2Scene, normalizeMinimalSnapshot } from "./directWebGL2Kernel.js";
import { snapshotAuraAssetsOption } from "./assetsOptionSnapshot.js";
import { resolveAppOutputColorPolicy } from "./colorManagement.js";
import { normalizeAppToneMapping } from "./toneMappingNames.js";

/**
 * The option checks the core app runs before it acquires a canvas, run here so every `createAuraApp` path (direct
 * kernel, lazily booting facade, cached core) rejects an invalid asset generation, output policy or tone-mapping name
 * synchronously, before any canvas, context or mount exists. Dependency-free leaves only: the startup graph stays lean.
 */
function assertCreateAppOptions(options: AuraCreateAppOptions): void {
  const normalized = normalizeAppToneMapping(options);
  resolveAppOutputColorPolicy({ ...normalized.renderer?.output, ...normalized.output });
  snapshotAuraAssetsOption(options.assets);
}

/**
 * Validate `options` and mount the direct WebGL2 kernel when it can draw the scene. `app` is absent when the scene
 * needs the full runtime; `snapshot` is the normalized scene either way.
 */
export function tryCreateMinimalAuraApp(
  target: AuraAppTarget,
  options: AuraCreateAppOptions,
  physicsAccess?: PhysicsWorldAccess
): { readonly snapshot: AuraSceneSnapshot; readonly app?: AuraApp } {
  // T4.5: an explicit `strict: true` caller gets the migration error synchronously, before the
  // lazy-boot facade would raise it inside the async core import. `A3D_QR_STRICT` (flag/URL)
  // callers are checked by the core mount with the same helper.
  if (options.strict === true) assertNoRemovedRendererSurface(options.renderer);
  assertCreateAppOptions(options);
  const snapshot = normalizeMinimalSnapshot(options.scene);
  if (!physicsAccess && target != null && isMinimalDirectWebGL2Scene(snapshot, options)) {
    return { snapshot, app: createDirectWebGL2Kernel(target, snapshot, options) };
  }
  return { snapshot };
}
