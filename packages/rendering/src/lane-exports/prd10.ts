/**
 * Side-effect-free exports and explicit registrar for rendering lane prd10
 * (world/terrain/water/vegetation shader chunks).
 */
import { registerPrd10Chunks } from "../world/chunks.js";

export { prd10ShaderChunks, registerPrd10Chunks } from "../world/chunks.js";

let registered = false;

export function registerPrd10RenderingLane(): void {
  if (registered) return;
  registered = true;
  registerPrd10Chunks();
}
