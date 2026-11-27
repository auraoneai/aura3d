// apps/showcase-skyline-runner/art/direction.ts — C-35 art direction (PRD-14 §6.9.15).
// Fantasy: side-on rooftop relay through three districts at sunrise (PRD §6.1/§6.2).
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-skyline-runner",
  genre: "platformer",
  fantasy: "Side-on rooftop relay at sunrise through Steel Dawn, Hanging Grove and Crown Heights, racing your own best-run ghost.",
  rebuildTier: "S-presentation",
  wave: 4,
  references: [
    {
      file: "references/winter-dusk-rooftops.json",
      source: "shipped comparable: winter dusk platformer skies (Celeste snowy ridgelines / INSIDE cold dusk gradients)",
      licence: "reference-only",
      why: "The five-act winter-dusk gradient bands and fog-matched parallax depth the backdrop re-cut targets"
    },
    {
      file: "references/painted-foreground.json",
      source: "shipped comparable: lit 3D foreground over painted backdrops (Rayman Legends stage layering / Ori environments)",
      licence: "reference-only",
      why: "Lit textured kit pieces floating over a 3-4 layer parallax painting with matched key direction"
    },
    {
      file: "references/runner-hero.json",
      source: "shipped comparable: compact runner hero readability (Celeste Madeline silhouette / Geometry Dash icon contrast)",
      licence: "reference-only",
      why: "A 0.44u hero that stays readable against dark blue at gameplay distance with jump/fall silhouettes"
    }
  ],
  // Steel Dawn cool steel, Hanging Grove warm terraces, Crown Heights gold (§6.1).
  palette: {
    primary: ["#3a4a5e", "#5a4634", "#4a3e2c", "#ffc78a"],
    accent: "#ffd27a",
    reservedObjective: "#62f8e7"
  },
  lighting: {
    // The engine golden-hour look (low warm key, shadowed) with its cool rim;
    // a stylised sunrise sky.gradient paints the background.
    key: { type: "directional", colorTemperatureK: 2800, shadow: true },
    fill: "ibl",
    practicals: 1,
    environment: { hdri: "golden-hour", background: "sky" },
    exposureEV: 0
  },
  // §6.1 side-on / three-quarter, leading the facing direction (follow2d + lift).
  framing: { rig: "follow2d", subjectHeightFraction: [0.1, 0.22], fovDeg: [42, 50], mobile: "landscape" },
  // The scene (src/scene.ts) renders the paid idol set: skylineRunnerA
  // (hero, 11 HY-Motion clips played through createHumanoidAnimator),
  // skylineRelayGate (district gates and the finish), skylineHvac (rooftop
  // units on the back of the roofs), skylineDrone (patrol drones over the
  // gaps) and skylineLandmark (the sunrise skyline). Roofs, shards and
  // hazards are procedural multi-material assemblies; the former Kenney
  // Oobi hero, Kenney star/key and Quaternius crate are removed. Ceilings
  // bound the measured derived GLBs (drone 59,762; runner 37,500).
  assets: [
    { role: "character", assetKey: "skylineRunnerA", maxTriangles: 40000, minTriangles: 5000, textureSet: "BC+N+ORM", maxTextureSize: 2048, animated: { clips: ["sprint", "jump", "fall", "land"] } },
    { role: "prop", assetKey: "skylineRelayGate", maxTriangles: 16000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "skylineHvac", maxTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "skylineDrone", maxTriangles: 62000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "world", assetKey: "skylineLandmark", maxTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 2048 }
  ],
  vfx: [
    { event: "pickup", kind: "flash" },
    { event: "checkpoint", kind: "ring" },
    { event: "hazard", kind: "flash" },
    { event: "ghost", kind: "trail" }
  ],
  audio: [
    { event: "footstep", cue: "snow-metal-steps", variants: 6 },
    { event: "jump", cue: "runner-jump", variants: 3 },
    { event: "land", cue: "runner-land", variants: 3 },
    { event: "pickup", cue: "shard-pickup", variants: 3 },
    { event: "act-ambience", cue: "winter-wind-bed", variants: 5 }
  ],
  signatureEffect: "Runner mid-leap across Crown Heights' 1.5 m gap against the sunrise skyline, best-run ghost a stride behind.",
  standIns: [],
  criticalCategories: ["animation_quality"],
  tiers: {
    low: { particles: 400, shadowMap: 1024, cascades: 2, textureMax: 1024 },
    medium: { particles: 800, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    high: { particles: 1200, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    ultra: { particles: 2000, shadowMap: 4096, cascades: 4, textureMax: 4096 }
  }
});
