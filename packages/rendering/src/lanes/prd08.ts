/**
 * Lane prd08 barrel — owned by lane 08 (CONTRACTS.md §3.8). Registers the
 * `prd08.cameraFade` C-02 chunk + feature and `prd08.cameraFadeOffset` contributor.
 */
import { registerPrd08RenderingLane } from "../lane-exports/prd08.js";

export * from "../lane-exports/prd08.js";

registerPrd08RenderingLane();
