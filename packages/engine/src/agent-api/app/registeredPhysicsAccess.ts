import type { PhysicsWorldAccess } from "../physics/PhysicsWorldAccess.js";

const KEY = Symbol.for("aura3d.physics.defaultAccess");
const slot = globalThis as Record<symbol, PhysicsWorldAccess | undefined>;

/** The physics world access a full entry or the caller registered for this page. */
export const registeredPhysicsAccess = (): PhysicsWorldAccess | undefined => slot[KEY];

/** Register a custom/synchronous physics world access hook without adding a static import edge to `createAuraApp`. */
export function registerDefaultPhysicsWorldAccess(access: PhysicsWorldAccess): void {
  slot[KEY] = access;
}
