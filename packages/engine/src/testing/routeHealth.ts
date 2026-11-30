import type { AuraApp, AuraDiagnostics, AuraSceneSnapshot } from "../agent-api/index.js";

/**
 * A pass/fail reading of one mounted app for a route check. `status` is `"error"` when `diagnostics.errors` is not
 * empty; `drawCalls` is the draw-call count of the last rendered frame; `diagnostics` and `scene` are the app's
 * diagnostics and scene snapshot at the time of the reading.
 */
export interface AuraRouteHealth {
  readonly status: "ready" | "error";
  readonly drawCalls: number;
  readonly diagnostics: AuraDiagnostics;
  readonly scene: AuraSceneSnapshot;
}

/**
 * Reads `app.diagnostics()` once and summarizes it for a route check. Synchronous, with no rendering of its own: step
 * or run the app first, or `drawCalls` is 0.
 *
 * @example
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { assertAuraRouteReady, createAuraRouteHealth } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })), autoStart: false });
 * void app.ready().then(() => {
 *   app.step(1 / 60);
 *   const health = createAuraRouteHealth(app);
 *   console.log(health.status, health.drawCalls, health.diagnostics.backend);
 *   assertAuraRouteReady(health);
 * });
 */
export function createAuraRouteHealth(app: AuraApp): AuraRouteHealth {
  const diagnostics = app.diagnostics();
  return {
    status: diagnostics.errors.length === 0 ? "ready" : "error",
    drawCalls: diagnostics.drawCalls,
    diagnostics,
    scene: app.scene
  };
}

/**
 * Throws an `Error` when the reading has diagnostics errors (the message lists them) or when nothing was drawn
 * (`drawCalls <= 0`). Returns nothing on success, for use as a test assertion.
 *
 * @example
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { assertAuraRouteReady, createAuraRouteHealth } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })), autoStart: false });
 * void app.ready().then(() => {
 *   app.step(1 / 60);
 *   try {
 *     assertAuraRouteReady(createAuraRouteHealth(app));
 *   } catch (error) {
 *     console.error("route failed its health check:", error);
 *   }
 * });
 */
export function assertAuraRouteReady(health: AuraRouteHealth): void {
  if (health.status !== "ready") throw new Error(`Aura3D route is not ready: ${health.diagnostics.errors.join("; ")}`);
  if (health.drawCalls <= 0) throw new Error("Aura3D route did not draw any frames.");
}
