/**
 * Lane prd06 barrel — owned by lane 06 (CONTRACTS.md §3.8). Provides the C-18
 * real implementations (palette cache + morph texture) and registers the
 * `a3d_prd06_*` shader chunks and WGSL twins at import time.
 */
import { registerPrd06RenderingLane } from "../lane-exports/prd06.js";

export * from "../lane-exports/prd06.js";

registerPrd06RenderingLane();
