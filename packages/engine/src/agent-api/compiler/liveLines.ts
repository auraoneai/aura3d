// Moved to contracts/liveLines.ts so nodes/ can reach it without value-importing compiler/ (layering gate).
// This module re-exports it, so existing compiler importers are unchanged.
export * from "../../contracts/liveLines.js";
