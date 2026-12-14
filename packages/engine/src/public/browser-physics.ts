import { ensurePhysics as ensureSolver, physicsLoadMode, physicsInitMode } from "@aura3d/physics-rapier/runtime";
import { legacyPhysicsWorldAccess } from "./legacy-physics-access.js";

export { physicsInitMode, physicsLoadMode };

/** Initialize the solver and publish readiness to the packed browser root. */
export async function ensurePhysics(): ReturnType<typeof ensureSolver> {
  const backend = await ensureSolver();
  // The stock browser root defers access even though an explicit solver
  // import uses the eager adapter. Explicit bundler conditions keep their access.
  if (backend !== null && physicsLoadMode === "eager" && legacyPhysicsWorldAccess.loadMode === "on-demand") {
    await legacyPhysicsWorldAccess.preload();
  }
  return backend;
}
