// apps/showcase-ramayan/src/art/direction.ts — Four-act mythic solar-hearth art direction for Ramayan.
import { defineArtDirection } from "@aura3d/engine/game/art";

export default defineArtDirection({
  id: "ramayan",
  genre: "stealth",
  fantasy: "Wield a mythic bow across a sunlit valley, slay a shadow-wood fiend, and soar beneath a golden eagle through canyon rings.",
  rebuildTier: "S-presentation",
  wave: 4,
  references: [
    {
      file: "apps/showcase-ramayan/README.md",
      source: "generic reference: golden-hour Deccan river valley with saffron attire, verdant banyan canopy, and warm terracotta cliffs",
      licence: "reference-only",
      why: "Warm saffron-gold hero silhouette pops against rich forest greens and misty indigo-rose distance haze"
    },
    {
      file: "apps/showcase-ramayan/README.md",
      source: "generic reference: misty ancient rainforest canopy with sun shafts, flickering torches, and bioluminescent floor fungi",
      licence: "reference-only",
      why: "Cool emerald-teal atmospheric shadow wood contrasts sharply with warm torch flames and ember arrow bursts"
    },
    {
      file: "apps/showcase-ramayan/README.md",
      source: "generic reference: rose-terracotta sandstone canyon pillars above a sunset cloud sea with golden flight rings",
      licence: "reference-only",
      why: "High-contrast rose canyon pillars and radiant gold rings give clear aerial sightlines during tethered flight"
    }
  ],
  palette: {
    primary: ["#1a1410", "#e67e22", "#3a7d34", "#d9825b"],
    accent: "#f2c96b",
    reservedObjective: "#5ec8ff"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 4800, shadow: true },
    fill: "ibl+bounce",
    practicals: 2,
    environment: { preset: "neutral", background: "sky" },
    exposureEV: 0.0
  },
  framing: { rig: "chase", subjectHeightFraction: [0.16, 0.34], fovDeg: [46, 68], mobile: "both" },
  assets: [],
  vfx: [
    { event: "fireBlast", kind: "burst" },
    { event: "windGust", kind: "ring" },
    { event: "eagleAssault", kind: "ring" },
    { event: "hearthLit", kind: "burst" }
  ],
  audio: [
    { event: "arrowLoose", cue: "bowLoose", variants: 1 },
    { event: "arrowHit", cue: "arrowHit", variants: 1 },
    { event: "fireBlast", cue: "fireBlast", variants: 1 },
    { event: "windGust", cue: "windGust", variants: 1 },
    { event: "pray", cue: "prayerBowl", variants: 1 },
    { event: "bossSlam", cue: "bossSlam", variants: 1 },
    { event: "ringPass", cue: "ringChime", variants: 1 },
    { event: "eagleAssault", cue: "eagleCry", variants: 1 }
  ],
  signatureEffect: "Four-act mythic solar hearth progression: golden-hour valley mist and blue shrine pillars transition into emerald shadow-wood sun shafts, sunset crag embers, and twin-rope golden eagle flight through luminous canyon rings.",
  criticalCategories: ["lighting", "environment_world", "vfx", "gameplay_readability"],
  tiers: {
    low: { particles: 64, shadowMap: 512, cascades: 1, textureMax: 1024 },
    medium: { particles: 96, shadowMap: 1024, cascades: 2, textureMax: 1024 },
    high: { particles: 128, shadowMap: 2048, cascades: 2, textureMax: 1024 },
    ultra: { particles: 160, shadowMap: 2048, cascades: 2, textureMax: 1024 }
  }
});
