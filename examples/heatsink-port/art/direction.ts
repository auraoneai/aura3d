// examples/heatsink-port/art/direction.ts — GU47 WP-29 (G19) art direction for Ion Circuit (heatsink-port).
// Fantasy: an anti-gravity drone race along an obsidian causeway through an alien blue-hour canyon.
import { defineArtDirection } from "@aura3d/engine/game/art";

export default defineArtDirection({
  id: "heatsink-port",
  genre: "racing",
  fantasy: "Anti-gravity drone race on an obsidian causeway through an alien blue-hour canyon under a ringed planet.",
  rebuildTier: "S-presentation",
  wave: 4,
  references: [
    {
      file: "references/blue-hour-canyon.json",
      source: "generic reference: desert canyon photographed in the twenty minutes after sunset (violet zenith, warm band on the horizon)",
      licence: "reference-only",
      why: "The two-tone twilight sky the dome reproduces: a magenta-to-amber band at the sun azimuth under a violet zenith, rock lit from the sky"
    },
    {
      file: "references/anti-gravity-racer.json",
      source: "shipped comparable: anti-gravity racing presentation (WipEout HD / Redout chase framing and engine trails)",
      licence: "reference-only",
      why: "Low chase camera, bank roll on corners and a coloured engine wake that reads speed and boost state at a glance"
    },
    {
      file: "references/wet-obsidian.json",
      source: "generic reference: polished black volcanic glass and wet basalt reflecting a coloured sky",
      licence: "reference-only",
      why: "A dark glossy road that mirrors the sky at grazing angles (fresnel) so the causeway is bright at the horizon and dark underfoot"
    },
    {
      file: "references/bioluminescent-mineral.json",
      source: "generic reference: fluorescent mineral veins and glowing cave lichen under UV light",
      licence: "reference-only",
      why: "Thin cyan veins and lichen patches that glow above HDR white and light the rock, the only local colour in the dark canyon"
    }
  ],
  palette: {
    primary: ["#0f3a40", "#9f8cff", "#ff5ab4", "#ffb02e"],
    accent: "#c8743a",
    reservedObjective: "#40e0ff"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 3600, shadow: true },
    fill: "ibl+bounce",
    practicals: 3,
    environment: { preset: "aurora-planet-dome", background: "sky" },
    exposureEV: 0.07
  },
  framing: { rig: "chase", subjectHeightFraction: [0.08, 0.16], fovDeg: [62, 84], mobile: "both" },
  assets: [
    // Idol wow pass (Nov 2026): image-to-3D GLBs (speridlabs/idol/max, tools/idol/specs/heatsink-port.json) for the craft,
    // strike targets, gate pylons, canyon scenery, barrels and pickups; road, rails, sky and VFX stay procedural.
    { role: "vehicle", assetKey: "ioncDrone", kit: "K2", maxTriangles: 60000, minTriangles: 2000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    ...(["ioncSentry", "ioncHeavy"] as const).map((assetKey) => (
      { role: "vehicle" as const, assetKey, kit: "K2" as const, maxTriangles: 60000, minTriangles: 2000, textureSet: "BC+N+ORM" as const, maxTextureSize: 1024 as const }
    )),
    ...(["ioncGatePylon", "ioncMesa", "ioncCryoVent", "ioncCoolantTower", "ioncBoostArch"] as const).map((assetKey) => (
      { role: "world" as const, assetKey, kit: "K4" as const, maxTriangles: 60000, textureSet: "BC+N+ORM" as const, maxTextureSize: 1024 as const }
    )),
    ...(["ioncBarrel", "ioncPickupShield", "ioncPickupRepair"] as const).map((assetKey) => (
      { role: "prop" as const, assetKey, kit: "K2" as const, maxTriangles: 20000, textureSet: "BC+N+ORM" as const, maxTextureSize: 1024 as const }
    )),
    // Meshy-6 PBR pass (apps/showcase-heatsink-port/src/meshy-assets.ts): instanced canyon scenery pools mounted by
    // idolSceneryNodes in art/idolModels.ts. Measured GLB triangles: ioncMesaRock 43,154, ioncCrystalSpire 30,636,
    // ioncHoloBeacon 45,546, ioncReactorTower 106,234, ioncCanyonArch 108,866; 1024 px BC+N+ORM maps.
    ...(["ioncMesaRock", "ioncCrystalSpire", "ioncHoloBeacon"] as const).map((assetKey) => (
      { role: "set-dressing" as const, assetKey, maxTriangles: 60000, textureSet: "BC+N+ORM" as const, maxTextureSize: 1024 as const }
    )),
    ...(["ioncReactorTower", "ioncCanyonArch"] as const).map((assetKey) => (
      { role: "set-dressing" as const, assetKey, maxTriangles: 120000, textureSet: "BC+N+ORM" as const, maxTextureSize: 1024 as const }
    ))
  ],
  vfx: [
    { event: "cruise", kind: "trail" },
    { event: "afterburner", kind: "trail" },
    { event: "boost-pad", kind: "burst" },
    { event: "target-hit", kind: "burst" },
    { event: "target-kill", kind: "explosion" },
    { event: "barrel-blast", kind: "explosion" },
    { event: "checkpoint", kind: "ring" },
    { event: "ambient-spores", kind: "emitter" }
  ],
  audio: [
    { event: "engine", cue: "drone-engine-voice", variants: 1 },
    { event: "target-hit", cue: "bolt-hit", variants: 1 },
    { event: "target-kill", cue: "sentry-kill", variants: 1 },
    { event: "boost-pad", cue: "boost-whoosh", variants: 1 },
    { event: "countdown", cue: "countdown-beep", variants: 2 }
  ],
  signatureEffect: "ion-wake: a 60-segment cyan-to-violet ribbon trailing the drone's last 1.2 s, turning amber under the afterburner.",
  standIns: [],
  criticalCategories: ["lighting", "atmospheric_effects", "vfx"],
  tiers: {
    low: { particles: 240, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    medium: { particles: 420, shadowMap: 2048, cascades: 2, textureMax: 2048 },
    high: { particles: 720, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    ultra: { particles: 960, shadowMap: 4096, cascades: 3, textureMax: 2048 }
  }
});
