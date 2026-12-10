import { defineArtDirection } from "@aura3d/engine/game/art";

export default defineArtDirection({
  id: "tidebound",
  genre: "vehicle-delivery",
  fantasy: "Pilot a survey skiff from an island tackle shack through a mangrove channel, cast into Echo Lagoon, and land luminous specimens.",
  rebuildTier: "S-world",
  wave: 0,
  references: [
    {
      file: "evidence/tidebound/review.md",
      source: "generic reference: high-angle coastal dioramas with a readable safe-hub to open-water route",
      licence: "reference-only",
      why: "The camera keeps the skiff, line, and lagoon legible while preserving the miniature island composition"
    },
    {
      file: "evidence/tidebound/review.md",
      source: "generic reference: small island tackle shacks, timber docks, and mangrove root silhouettes",
      licence: "reference-only",
      why: "The workshop and dock form a warm, human-scale anchor against the cool water"
    },
    {
      file: "evidence/tidebound/review.md",
      source: "generic reference: turquoise shallows, petrol-blue depth, and restrained warm daylight",
      licence: "reference-only",
      why: "Depth-colored water and a clear outdoor-day grade make the cast target and fish approach readable"
    }
  ],
  palette: {
    primary: ["#0b524f", "#12b9aa", "#e0c993", "#ff8a66"],
    accent: "#f4c86a",
    reservedObjective: "#79d6bd"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 5200, shadow: true },
    fill: "ibl+bounce",
    practicals: 1,
    environment: { hdri: "venice_sunset_1k", background: "hdri" },
    exposureEV: 0
  },
  framing: { rig: "chase", subjectHeightFraction: [0.08, 0.3], fovDeg: [20, 28], mobile: "both" },
  assets: [],
  vfx: [
    { event: "cast", kind: "line-and-bobber-flight" },
    { event: "splash", kind: "water-ring" },
    { event: "hook", kind: "camera-flash-and-ripple" },
    { event: "jump", kind: "fish-arc-and-splash" },
    { event: "catch", kind: "specimen-card-and-gold-flash" }
  ],
  audio: [
    { event: "cast", cue: "cast", variants: 1 },
    { event: "hook", cue: "hook", variants: 1 },
    { event: "catch", cue: "catch", variants: 1 },
    { event: "buy", cue: "buy", variants: 1 },
    { event: "miss", cue: "miss", variants: 1 }
  ],
  signatureEffect: "A clear turquoise lagoon with a visible fishing line, bobber ripples, and one luminous specimen jump that briefly reframes the camera.",
  criticalCategories: ["lighting", "environment_world", "gameplay_readability", "vfx"],
  tiers: {
    low: { particles: 12, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    medium: { particles: 18, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    high: { particles: 24, shadowMap: 2048, cascades: 1, textureMax: 1024 },
    ultra: { particles: 24, shadowMap: 2048, cascades: 1, textureMax: 2048 }
  }
});
