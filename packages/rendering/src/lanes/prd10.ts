/**
 * Lane prd10 barrel (CONTRACTS.md §3.8, PRD-10 §8.0): registers every
 * `a3d_prd10_*` C-02 ShaderChunk — GLSL ES 3.00 body + hand-written WGSL twin.
 */
import { registerPrd10RenderingLane } from "../lane-exports/prd10.js";

export * from "../lane-exports/prd10.js";

registerPrd10RenderingLane();
