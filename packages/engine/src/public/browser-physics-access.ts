import { createPhysicsWorldProvider } from "../agent-api/physics/PhysicsWorldProvider.js";
import type { PhysicsWorldAccess } from "../agent-api/physics/PhysicsWorldAccess.js";

/** Physics access for the packed root's standard browser condition. */
export const legacyPhysicsWorldAccess: PhysicsWorldAccess = {
  ...createPhysicsWorldProvider(),
  loadMode: "on-demand"
};
