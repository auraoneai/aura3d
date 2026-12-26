import { defineArtDirection } from "@aura3d/engine/game/art";

export default defineArtDirection({
  id: "kitewake", genre: "platformer", rebuildTier: "S-world", wave: 0,
  fantasy: "A clockwork fox outruns a squall across a chain of windmill islands.",
  references: [
    { file: "src/art.ts", source: "Folded paper kites", licence: "reference-only",
      why: "Triangular panels give the courier and the storm bird strong silhouettes." },
    { file: "src/art.ts", source: "Dutch tower mills", licence: "reference-only",
      why: "Turning sails show wind speed behind the route without obscuring the jump." },
    { file: "src/view.ts", source: "Cloud seas at sunset", licence: "reference-only",
      why: "Sky colour separates the bright opening from the dark storm ridge." }
  ],
  palette: { primary: ["#137987", "#fff2cc", "#142438"], accent: "#fb5317", reservedObjective: "#ffdb54" },
  lighting: {
    key: { type: "directional", colorTemperatureK: 5500, shadow: true }, fill: "ibl",
    practicals: 0, environment: { preset: "outdoor-day", background: "sky" }, exposureEV: -0.55
  },
  framing: { rig: "follow2d", subjectHeightFraction: [0.035, 0.22], fovDeg: [50, 50], mobile: "both" },
  assets: [{ role: "prop", assetKey: "kitewakeShard", maxTriangles: 12, textureSet: "BC", maxTextureSize: 512 }],
  vfx: [
    { event: "storm", kind: "slanted rain" }, { event: "flare", kind: "gold projectile" },
    { event: "unlock", kind: "mint lantern" }, { event: "expose", kind: "mint core" },
    { event: "attack", kind: "red projectile" }
  ],
  audio: [
    { event: "jump", cue: "boost", variants: 1 }, { event: "shot", cue: "whoosh", variants: 1 },
    { event: "shard", cue: "pickup", variants: 1 }, { event: "fall", cue: "impact", variants: 1 },
    { event: "crossing", cue: "perfect", variants: 1 }
  ],
  signatureEffect: "Windmill sails spin faster in the squall as a folded storm bird exposes its mint core between volleys.",
  criticalCategories: ["lighting", "environment_world", "gameplay_readability", "vfx"],
  tiers: {
    low: { particles: 180, shadowMap: 512, cascades: 1, textureMax: 1024 },
    medium: { particles: 180, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    high: { particles: 180, shadowMap: 2048, cascades: 1, textureMax: 1024 },
    ultra: { particles: 180, shadowMap: 2048, cascades: 1, textureMax: 2048 }
  }
});
