/**
 * Lane prd04 barrel — owned by lane 04 (CONTRACTS.md §3.8). Registers the
 * lane's physical material shader chunks, lobes, features, and transmission
 * contributor at import time.
 */
import { registerPrd04RenderingLane } from "../lane-exports/prd04.js";

export * from "../lane-exports/prd04.js";

registerPrd04RenderingLane();
