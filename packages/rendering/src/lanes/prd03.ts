/**
 * Lane prd03 barrel — owned by lane 03 (CONTRACTS.md §3.8). Registers the
 * lane's C-13/C-14 post-processing and velocity providers at import time.
 */
import { registerPrd03RenderingLane } from "../lane-exports/prd03.js";

export * from "../lane-exports/prd03.js";

registerPrd03RenderingLane();
