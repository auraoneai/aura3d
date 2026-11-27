// apps/showcase-neon-corridor-strike/art/direction.ts — art direction for the production wrapper of the source route
// examples/neon-corridor-strike (the scene lives in examples/neon-corridor-strike/src/main.ts buildScene).
// PRD §6.1: interior-industrial; charcoal and steel, sodium pools, cyan friendly, red enemy and alarm, green health,
// amber ammo; first person with the weapon lower right; signature frame: alarm corridor in red with an enemy silhouette.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-neon-corridor-strike",
  genre: "arena-shooter",
  fantasy: "Short service-deck run: clear five armoured wardens down one alarm-lit industrial corridor.",
  rebuildTier: "S-world",
  wave: 2,
  references: [
    {
      file: "../../examples/neon-corridor-strike/assets/look-brief.json",
      source: "route look brief: interior-industrial service deck, first-person alarm corridor",
      licence: "reference-only",
      why: "Signature frame: a dark warden silhouette against the red exit alarm wash, read from the first-person eye"
    },
    {
      file: "../../examples/neon-corridor-strike/assets/art-direction/neon-corridor-industrial-pbr.json",
      source: "route asset art direction: worn industrial PBR equipment with small functional emissive accents",
      licence: "reference-only",
      why: "Painted-metal walls, scuffed crates, blast door and alarm plastics; emissive only on conduits and lenses"
    },
    {
      file: "../../examples/neon-corridor-strike/assets/idol-spec.json",
      source: "generated Idol set: corridorWardenAA, corridorPulseRifle, corridorBlastDoor, corridorCrate, corridorAlarmBeacon",
      licence: "reference-only",
      why: "Red-visor armoured warden at 1.85 m, compact pulse rifle in the lower right, blast door and crates at deck scale"
    }
  ],
  palette: {
    primary: ["#11182c", "#182038", "#0d1326", "#5f6b73"],
    accent: "#4de8ff",
    reservedObjective: "#ff2d2d"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 2700, shadow: true },
    fill: "ibl",
    practicals: 4,
    environment: { hdri: "studio_small_08_1k", background: "enclosed" },
    exposureEV: -0.2
  },
  framing: { rig: "static", subjectHeightFraction: [0.25, 0.7], fovDeg: [55, 65], mobile: "landscape" },
  assets: [
    { role: "enemy", assetKey: "corridorWardenAA", minTriangles: 2000, maxTriangles: 30000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "corridorPulseRifle", maxTriangles: 10000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "corridorBlastDoor", maxTriangles: 10000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "corridorCrate", maxTriangles: 10000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "corridorAlarmBeacon", maxTriangles: 10000, textureSet: "BC+N+ORM+E", maxTextureSize: 1024 }
  ],
  vfx: [
    { event: "muzzle", kind: "burst" },
    { event: "hit", kind: "burst" },
    { event: "kill", kind: "ring" }
  ],
  audio: [
    { event: "fire", cue: "explosion.laser.00", variants: 1 },
    { event: "hit", cue: "impact.energy.light.00", variants: 1 },
    { event: "kill", cue: "explosion.small.00", variants: 1 },
    { event: "win", cue: "stinger.win.00", variants: 1 },
    { event: "bed", cue: "ambience.interior-hum", variants: 1 }
  ],
  signatureEffect: "Red exit-alarm wash behind the last wardens: dark armoured silhouettes against red, cyan rifle conduits lower right.",
  standIns: [],
  criticalCategories: ["lighting", "animation_quality", "camera"],
  tiers: {
    low: { particles: 200, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    medium: { particles: 400, shadowMap: 2048, cascades: 1, textureMax: 2048 },
    high: { particles: 800, shadowMap: 2048, cascades: 1, textureMax: 2048 },
    ultra: { particles: 1200, shadowMap: 2048, cascades: 1, textureMax: 2048 }
  }
});
