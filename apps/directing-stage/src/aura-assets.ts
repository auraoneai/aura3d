import { defineAuraAssets } from "@aura3d/engine";

export const assets = defineAuraAssets({
  supercar: {
    type: "model",
    format: "glb",
    url: "/models/directing-stage/gt-supercar.glb?v=e9ca2d7d1a86",
    hash: "sha256-e9ca2d7d1a8650410becddaaf833e79246c391def5482914f497009f7b170076"
  }
} as const);
