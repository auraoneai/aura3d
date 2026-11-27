// apps/showcase-mech-hangar/art/direction.ts — C-35 art direction (PRD-14 §6.9.17).
// Fantasy: assemble a heavy mech from modular parts on the hangar turntable, then duel a rival mech in the pit.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-mech-hangar",
  genre: "fighting",
  fantasy: "Assemble a heavy mech part by part on the hangar turntable, then walk it into the pit to duel a rival mech.",
  rebuildTier: "S-world",
  wave: 4,
  references: [
    {
      file: "references/hangar-set.json",
      source: "shipped comparable: industrial hangar dressing (MechWarrior 5 mech bay / Titanfall 2 assembly floors)",
      licence: "reference-only",
      why: "Catwalks, gantries, crates, cables and decals at workshop scale — the set dressing the hangar set targets"
    },
    {
      file: "references/fight-pit.json",
      source: "shipped comparable: floodlit fighting arena (Pacific Rim shatterdome floor / Real Steel ring pit)",
      licence: "reference-only",
      why: "Floodlit lane framing a heavy mech — the arena read the test-drive lane targets"
    },
    {
      file: "references/rigged-mechs.json",
      source: "shipped comparable: rigged modular mechs (ZOIDS articulated kits / Armored Core VI assemblies)",
      licence: "reference-only",
      why: "Modular mech bodies bolted from separate legs, torso and arm modules: the socketed assembly the idol parts build"
    }
  ],
  palette: {
    primary: ["#0b1016", "#1c2836", "#3a4c60", "#c9d8e4"],
    accent: "#ffb454",
    reservedObjective: "#62f8e7"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 6500, shadow: true },
    fill: "ibl",
    practicals: 2,
    environment: { hdri: "k1-hangar", background: "enclosed" },
    exposureEV: 0
  },
  framing: { rig: "fighting", subjectHeightFraction: [0.28, 0.42], fovDeg: [45, 55], mobile: "landscape" },
  // src/scene.ts mounts only the paid idol parts from apps/showcase-mech-hangar/aura.assets.json: the hero mech is
  // assembled from mechLegs + mechTorso + mechArmLeft + mechArmRight on measured sockets (tests/unit/assembly.test.ts),
  // mechWeapon is the maintenance gantry over the turntable (its prompt is a maintenance armature), enemyMech is the
  // pit opponent, hangarToolCart and the rigged mechPilotA (operate/celebrate clips) dress the bay. The shell (floor,
  // ribbed walls, catwalk, turntable, crane, lamp stands) is multi-material procedural architecture. No kit is claimed.
  assets: [
    { role: "hero", assetKey: "mechLegs", maxTriangles: 30000, minTriangles: 2000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "hero", assetKey: "mechTorso", maxTriangles: 30000, minTriangles: 2000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "hero", assetKey: "mechArmLeft", maxTriangles: 30000, minTriangles: 2000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "hero", assetKey: "mechArmRight", maxTriangles: 30000, minTriangles: 2000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "enemy", assetKey: "enemyMech", maxTriangles: 30000, minTriangles: 2000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "character", assetKey: "mechPilotA", maxTriangles: 30000, minTriangles: 2000, textureSet: "BC+N", maxTextureSize: 2048 },
    { role: "world", assetKey: "mechWeapon", maxTriangles: 10000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "hangarToolCart", maxTriangles: 10000, textureSet: "BC+N+ORM", maxTextureSize: 2048 }
  ],
  vfx: [
    { event: "impact-sparks", kind: "burst" },
    { event: "muzzle-flash", kind: "flash" },
    { event: "tracers", kind: "spark" },
    { event: "smoke-flipbooks", kind: "ambient" },
    { event: "impact-lights", kind: "flash" },
    { event: "footstep-dust", kind: "burst" }
  ],
  audio: [
    { event: "metal-impact", cue: "mech-hit-metal", variants: 5 },
    { event: "servo", cue: "mech-servo", variants: 4 },
    { event: "footstep", cue: "mech-footstep-thud", variants: 4 },
    { event: "hangar-bed", cue: "hangar-ambience", variants: 1 },
    { event: "pit-music", cue: "pit-fight-loop", variants: 1 }
  ],
  signatureEffect: "Crane-seated socket assembly: a heavy mech built part by part on a turning turntable under warm inspection lamps, then walked into the pit to duel.",
  standIns: [],
  criticalCategories: ["animation_quality", "environment_world"],
  tiers: {
    low: { particles: 300, shadowMap: 1024, cascades: 2, textureMax: 1024 },
    medium: { particles: 600, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    high: { particles: 1000, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    ultra: { particles: 1600, shadowMap: 4096, cascades: 4, textureMax: 4096 }
  }
});
