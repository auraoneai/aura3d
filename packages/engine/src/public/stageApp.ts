// The app factory `defineStage` mounts with. Mounting a stage is already asynchronous, so a stage the direct WebGL2
// kernel draws carries only the kernel in its startup bundle; any other stage imports the full-runtime facade
// (`deferredFullApp.ts`) when it mounts. Same options and results as `createAuraApp`.
import { tryCreateMinimalAuraApp } from "../agent-api/app/minimalApp.js";
import type { AuraApp, AuraAppTarget, AuraCreateAppOptions } from "../agent-api/nodes/types.js";

export async function createStageApp(target: AuraAppTarget, options: AuraCreateAppOptions): Promise<AuraApp> {
  const { snapshot, app } = tryCreateMinimalAuraApp(target, options);
  if (app) return app;
  const { createFullAuraApp } = await import("../agent-api/app/deferredFullApp.js");
  return createFullAuraApp(target, snapshot, options);
}
