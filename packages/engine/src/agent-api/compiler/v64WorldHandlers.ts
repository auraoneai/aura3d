/**
 * Aura3D 6.4.2 — Scene-Compiler Bridge Handlers for 6.4.0 Declarative World,
 * Urban, Weather, and PCG Builders.
 *
 * Compiles all 11 declarative 6.4.0 node kinds (+ `"pcg"` alias for
 * `"pcg-biome-graph"`) into real, animated, high-craft GPU geometry and
 * instanced batches on BOTH WebGPU (WGSL) and WebGL2 (GLSL ES 3.00) using
 * `@aura3d/rendering`'s native `PBRMaterial` / `InstancedPBRMaterial` and
 * `VertexFormat` contracts (zero WebGPU shader validation warnings, zero
 * impact on the minimal `one-cube` WebGL2 direct-path kernel).
 */

import { livingCrowdHandler, livingFirefliesHandler, livingFlockHandler, livingLeavesHandler, livingUnderstoryHandler } from "./v64World/living.js";
import { pcgAliasHandler, pcgBiomeGraphHandler } from "./v64World/pcg.js";
import { flowerMeadowHandler, neonSignHandler } from "./v64World/urban.js";
import { aeolianSurfaceHandler, branchingLightningHandler, snowCoverHandler } from "./v64World/weather.js";
import { V64_WORLD_NODE_KINDS } from "./v64World/core.js";
import { nodeHandlerFor, registerNodeHandler, type NodeHandler } from "../../contracts/compiler.js";

export { V64_WORLD_NODE_KINDS, type V64WorldNodeKind } from "./v64World/core.js";
export { livingCrowdHandler, livingFirefliesHandler, livingFlockHandler, livingLeavesHandler, livingUnderstoryHandler } from "./v64World/living.js";
export { pcgAliasHandler, pcgBiomeGraphHandler } from "./v64World/pcg.js";
export { flowerMeadowHandler, neonSignHandler } from "./v64World/urban.js";
export { aeolianSurfaceHandler, branchingLightningHandler, snowCoverHandler } from "./v64World/weather.js";

/* -------------------------------------------------------------------------- */
/* Unified Table Export for `compiler/handlers.ts`                            */
/* -------------------------------------------------------------------------- */

export const v64WorldNodeHandlers = {
  "living-flock": livingFlockHandler,
  "living-fireflies": livingFirefliesHandler,
  "living-leaves": livingLeavesHandler,
  "living-understory": livingUnderstoryHandler,
  "living-crowd": livingCrowdHandler,
  flowerMeadow: flowerMeadowHandler,
  "neon-sign": neonSignHandler,
  branchingLightning: branchingLightningHandler,
  snowCover: snowCoverHandler,
  aeolianSurface: aeolianSurfaceHandler,
  "pcg-biome-graph": pcgBiomeGraphHandler,
  pcg: pcgAliasHandler
} as const;

export function registerV64WorldNodeHandlers(): void {
  for (const kind of V64_WORLD_NODE_KINDS) {
    if (!nodeHandlerFor(kind)) {
      registerNodeHandler(v64WorldNodeHandlers[kind] as NodeHandler<{ readonly kind: typeof kind }>);
    }
  }
}

registerV64WorldNodeHandlers();
