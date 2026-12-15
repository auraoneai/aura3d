/**
 * Lane prd02 barrel — owned by lane 02 (CONTRACTS.md §3.8). Registers the
 * lane's C-02 shader chunks and C-09/C-11 lighting, shadow, and probe providers
 * at import time and re-exports the lane's public modules.
 */
import { registerPrd02RenderingLane } from "../lane-exports/prd02.js";

export * from "../lane-exports/prd02.js";

registerPrd02RenderingLane();
