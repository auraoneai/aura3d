/**
 * Lane prd05 barrel — owned by lane 05 (CONTRACTS.md §3.8). Registers C-16
 * compressed texture format resolution, LOD dither, and look-dev debug views.
 */
import { registerPrd05RenderingLane } from "../lane-exports/prd05.js";

export * from "../lane-exports/prd05.js";

registerPrd05RenderingLane();
