// apps/showcase-vault-breakers/art/direction.ts — C-35 art direction (PRD-14 §6.9.5).
// Fantasy: heist-themed pinball cabinet in a dark arcade — chrome ball, lit
// inserts, printed playfield.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-vault-breakers",
  genre: "pinball",
  fantasy: "Heist-themed pinball cabinet in a dark arcade: chrome ball, lit inserts, printed playfield.",
  rebuildTier: "S-world",
  wave: 2,
  references: [
    {
      file: "references/dark-arcade-hdri.json",
      source: "K1 dark-arcade / bar-interior HDRI set (CC0)",
      licence: "reference-only",
      why: "Dim arcade reflections the chrome ball and clearcoat playfield need to read metallic"
    },
    {
      file: "references/pinball-playfield-art.json",
      source: "shipped comparable: licensed pinball playfield boards (AFM/Medieval Madness era)",
      licence: "reference-only",
      why: "Printed playfield art density, lane markings and insert layout the 4k texture targets"
    },
    {
      file: "references/vault-breakers-cabinet.json",
      source: "route-local premium cabinet (vaultPremiumTable) and mechanism assembly (vaultBreakersMechanisms) in aura.assets.json",
      licence: "reference-only",
      why: "The mechanism/bumper/lane language the fresh single-path scene renders over the physics box"
    }
  ],
  palette: {
    primary: ["#0c0a12", "#241a2e", "#3d2c1f", "#8a6b3f"],
    accent: "#ffd24d",
    reservedObjective: "#39d6ff"
  },
  lighting: {
    // The shadowed key is the look preset's directional (src/scene.ts); the playfield spot is an unshadowed practical.
    key: { type: "directional", colorTemperatureK: 3800, shadow: true },
    fill: "ibl",
    practicals: 4,
    environment: { hdri: "k1-dark-arcade", background: "enclosed" },
    exposureEV: -0.2
  },
  framing: { rig: "static", subjectHeightFraction: [0.55, 0.75], fovDeg: [38, 48], mobile: "landscape" },
  // Assets src/scene.ts mounts, with triangle counts measured from the source GLBs: the generated premium cabinet
  // body sits under the procedural cabinet top, generated brass trims ride the solver flipper bats, the generated
  // strongroom door (in satin steel) stands in front of the backglass and generated gold bars wait in the vault
  // mouth. The playfield print, pop bumpers, drop targets, slingshots, lane guides, wire ramp and the swinging vault
  // door and the in-play ball are procedural multi-material assemblies (§7.8) where the physics needs exact
  // silhouettes (the typed ball GLB is wound inside out, so only the shooter-lane ball uses it, mirrored); the flipper
  // bat stays on its typed GLB. No shared kit is claimed.
  assets: [
    { role: "world", assetKey: "vaultPremiumTable", maxTriangles: 24000, minTriangles: 12000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "vaultBreakersFlipperReal", maxTriangles: 2000, textureSet: "BC+N", maxTextureSize: 1024 },
    { role: "prop", assetKey: "vaultFlipperTrim", maxTriangles: 10000, minTriangles: 4000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "vaultBreakersBall", maxTriangles: 2000, textureSet: "BC", maxTextureSize: 512 },
    { role: "prop", assetKey: "vaultDoorMassive", maxTriangles: 10000, minTriangles: 4000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "vaultGoldBars", maxTriangles: 10000, minTriangles: 4000, textureSet: "BC+N+ORM", maxTextureSize: 1024 }
  ],
  vfx: [
    { event: "bumper-hit", kind: "ring", flipbook: "k9-flash" },
    { event: "slingshot", kind: "burst", flipbook: "k9-sparks" },
    { event: "mission-start", kind: "emissive-chase" },
    { event: "vault-open", kind: "burst", flipbook: "k9-light" },
    { event: "ball-speed", kind: "trail" }
  ],
  audio: [
    { event: "flipper", cue: "pinball-flipper", variants: 3 },
    { event: "bumper", cue: "pinball-bumper", variants: 4 },
    { event: "plunger", cue: "pinball-plunger", variants: 2 },
    { event: "ball-roll", cue: "rubber-ball-loop", variants: 1 },
    { event: "mission", cue: "vault-stinger", variants: 3 },
    { event: "bed", cue: "arcade-ambience", variants: 1 }
  ],
  signatureEffect: "Steel-and-gold vault door swings open on its hinge as multiball releases, over a printed black-lacquer bank-vault playfield with chasing insert lamps.",
  standIns: [
    { feature: "rect area key over playfield (the look's shadowed directional key plus an unshadowed playfield spot stand in)", file: "src/scene.ts", request: "R-14-14", removeWhen: "PRD 02 area-light integrator real" },
    { feature: "plastics transmission (opaque PBR inserts stand in)", file: "src/scene.ts", request: "R-14-14", removeWhen: "PRD 04 transmission real" },
    { feature: "4k playfield art (procedural canvas print, src/playfield-art.ts, stands in)", file: "src/playfield-art.ts", request: "R-14-07", removeWhen: "K4 playfield texture authored + admitted" },
    { feature: "DMD backglass (HUD score/objective widgets stand in)", file: "src/main.ts", request: "R-14-15", removeWhen: "text3D dot-matrix material (§6.9.5 HUD) real" },
    { feature: "recorded pinball cue set (sfx-pack cues stand in)", file: "src/main.ts", request: "R-14-09", removeWhen: "route-recorded pinball cues admitted as typed audio assets" }
  ],
  criticalCategories: ["material_quality", "lighting", "modeling_assets"],
  tiers: {
    low: { particles: 150, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    medium: { particles: 250, shadowMap: 2048, cascades: 1, textureMax: 2048 },
    high: { particles: 400, shadowMap: 2048, cascades: 2, textureMax: 4096 },
    ultra: { particles: 600, shadowMap: 4096, cascades: 2, textureMax: 4096 }
  }
});
