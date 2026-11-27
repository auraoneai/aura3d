// apps/showcase-rooftop-buckets/art/direction.ts — C-35 art direction (PRD-14 §6.9.6).
// Fantasy: dusk streetball on a city rooftop, skyline lights coming on.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-rooftop-buckets",
  genre: "basketball",
  fantasy: "Summer-night streetball on a city rooftop under warm sodium court light, deep blue skyline beyond.",
  rebuildTier: "S-world",
  wave: 2,
  references: [
    {
      file: "references/dusk-rooftop-hdri.json",
      source: "K1 dusk city-rooftop HDRI set (CC0)",
      licence: "reference-only",
      why: "Dusk skyline plate the open wall composition and warm-cool rim lighting target"
    },
    {
      file: "references/streetball-court.json",
      source: "shipped comparable: NBA Street / playground-court boards",
      licence: "reference-only",
      why: "Painted-concrete court wear, chain-link + parapet reads, dusk floodlight pools"
    },
    {
      file: "references/skinned-athletes.json",
      source: "admitted rooftopShooterA / rooftopDefenderA animated rigs (30k tris, HY-Motion clips)",
      licence: "reference-only",
      why: "The in-play athletes — clip set and joint budget drive the animation plan"
    }
  ],
  palette: {
    primary: ["#141b2e", "#2e3b52", "#6b4a2f", "#d98d4a"],
    accent: "#38d6ff",
    reservedObjective: "#ffd24d"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 7000, shadow: true },
    fill: "ibl",
    practicals: 2,
    environment: { hdri: "night-city", background: "sky" },
    exposureEV: -0.1
  },
  framing: { rig: "shoulder", subjectHeightFraction: [0.4, 0.6], fovDeg: [40, 55], mobile: "landscape" },
  // Assets src/scene.ts mounts, triangle counts measured from the source GLBs.
  // The animated generated rigs (rooftopShooterA / rooftopDefenderA, 30k tris,
  // HY-Motion clips) replace the older static athlete statues. The measured
  // rim/backboard meshes stay on the sim hoop because the generated hoop's ring
  // is 2.1x regulation against its board. The generated practice hoop and skyline
  // blocks are not mounted (torn edge; 0.02 texels/px): procedural water tanks,
  // HVAC units, a varied crowd and a cord net dress the roof instead.
  assets: [
    { role: "character", assetKey: "rooftopShooterA", maxTriangles: 32000, minTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 2048, animated: { clips: ["idle", "dribble", "jumpShot", "release", "rebound", "celebrate", "disappointment"] } },
    { role: "character", assetKey: "rooftopDefenderA", maxTriangles: 32000, minTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 2048, animated: { clips: ["idle", "defensiveSlide", "jumpBlock", "rebound", "contest", "celebrate"] } },
    { role: "world", assetKey: "rooftopCourt", maxTriangles: 80000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "rooftopBackboard", maxTriangles: 15000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "rooftopRim", maxTriangles: 15000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "rooftopBall", maxTriangles: 12000, textureSet: "BC+N", maxTextureSize: 1024 },
    { role: "prop", assetKey: "rooftopCourtProp", maxTriangles: 10000, minTriangles: 4000, textureSet: "BC+N+ORM", maxTextureSize: 1024 }
  ],
  vfx: [
    { event: "shot-arc", kind: "trail" },
    { event: "swish", kind: "ring", flipbook: "k9-confetti" },
    { event: "on-fire", kind: "flipbook", flipbook: "k9-flame" },
    { event: "net-ripple", kind: "vertex-anim" }
  ],
  audio: [
    { event: "bounce", cue: "ball-bounce-court", variants: 4 },
    { event: "rim", cue: "rim-hit", variants: 3 },
    { event: "swish", cue: "net-swish", variants: 2 },
    { event: "crowd", cue: "crowd-swell", variants: 2 },
    { event: "bed", cue: "city-dusk-bed", variants: 1 }
  ],
  signatureEffect: "Skinned athletes under dusk sky against a live skyline; tapered arc ribbon and net ripple sell every release.",
  // The ported scene claims only what it renders: a fixed broadcast rig
  // (real camera.rigs.static), the athletes' authored loop clips assigned
  // in the scene spec, and solver-synced ball/aim-guide nodes from the
  // typed ball GLB. No route-local substitute stands in for a missing
  // engine feature, so there are no stand-ins to track.
  standIns: [],
  criticalCategories: ["character_presentation", "animation_quality", "environment_world"],
  tiers: {
    low: { particles: 200, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    medium: { particles: 400, shadowMap: 2048, cascades: 2, textureMax: 2048 },
    high: { particles: 600, shadowMap: 2048, cascades: 2, textureMax: 2048 },
    ultra: { particles: 900, shadowMap: 4096, cascades: 3, textureMax: 4096 }
  }
});
