// WP-3 minimal direct-path dispatcher + lazy full-core bootstrap (zero static physics/renderer edges).
import type { AuraApp, AuraAppTarget, AuraCreateAppOptions } from "../nodes/types.js";
import type { PhysicsWorldAccess } from "../physics/PhysicsWorldAccess.js";
import { tryCreateMinimalAuraApp } from "./minimalApp.js";
import { createFullAuraApp } from "./deferredFullApp.js";

export { createDirectWebGL2Kernel, isMinimalDirectWebGL2Scene } from "./directWebGL2Kernel.js";
export { registerDefaultPhysicsWorldAccess } from "./deferredFullApp.js";

export function createAuraApp(target: AuraAppTarget, options: AuraCreateAppOptions, _physicsAccess?: PhysicsWorldAccess): AuraApp {
  const { snapshot, app } = tryCreateMinimalAuraApp(target, options, _physicsAccess);
  return app ?? createFullAuraApp(target, snapshot, options, _physicsAccess);
}
