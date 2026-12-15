/**
 * Lane prd11 barrel — owned by lane 11 (CONTRACTS.md §3.8). Registers frame
 * telemetry, render-target pool, resource registry, batching, quality governor,
 * and context-restore contributors at import time.
 */
import { registerPrd11RenderingLane } from "../lane-exports/prd11.js";

export * from "../lane-exports/prd11.js";

registerPrd11RenderingLane();
