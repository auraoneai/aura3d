// Keep the browser subpath as complete as the default physics entry. The
// packed barrel itself imports #aura3d/ensure-physics, so that private import
// must resolve to the readiness leaf instead of looping through this facade.
export * from "@aura3d/physics";
export { ensurePhysics, physicsInitMode, physicsLoadMode } from "./browser-physics-init.js";
