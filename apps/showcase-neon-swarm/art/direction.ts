// apps/showcase-neon-swarm/art/direction.ts — C-35 art direction (PRD-14 §6.9.8).
// Fantasy: neon plaza at night overrun by a swarm — readable silhouettes on a
// reflective grid.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-neon-swarm",
  genre: "twin-stick",
  fantasy: "Neon plaza at night overrun by a swarm — readable silhouettes on a reflective grid.",
  rebuildTier: "S-world",
  wave: 2,
  references: [
    {
      file: "references/night-plaza.json",
      source: "shipped comparable: neon-lit plaza arenas (Geometry Wars / Ghostrunner plaza)",
      licence: "reference-only",
      why: "Overhead readability, baked emissive grid and night-atmosphere the arena targets"
    },
    {
      file: "references/drone-swarm.json",
      source: "instanced grunt capsule + elite box swarm pools (360 + 96 capacity)",
      licence: "reference-only",
      why: "Two instanced drone pools with deterministic seek/separation/orbit/flee/telegraph steering"
    },
    {
      file: "references/references.json",
      source: "generated swarmHeroDroneA + swarmEnemyBulwark/Needle/Splitter Idol set (route-local, fal.ai provenance)",
      licence: "reference-only",
      why: "White/cyan hero drone against three magenta-family enemy roles, each with its own silhouette and hue from overhead"
    }
  ],
  // PRD §6.1: near-black floor, white/cyan player, magenta enemies by role, gold pickups, red-orange danger.
  palette: {
    primary: ["#060b16", "#0f172a", "#1e293b", "#25345c"],
    accent: "#35e0ff",
    reservedObjective: "#ffc857"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 3200, shadow: true },
    fill: "ibl",
    practicals: 3,
    environment: { hdri: "night-city", background: "enclosed" },
    exposureEV: 0.0
  },
  framing: { rig: "topDown", subjectHeightFraction: [0.3, 0.45], fovDeg: [35, 45], mobile: "landscape" },
  // Every model src/scene.ts mounts (triangle counts: derived LOD0 in public/aura-assets, 2026-11-26). Grunts are a
  // native instanced capsule pool (flat saturated arcade shape, §4.2.8); elites are the three generated variants,
  // one instances.model batch each, so the 320-drone finale stays at a handful of draws.
  assets: [
    { role: "vehicle", assetKey: "swarmHeroDroneA", minTriangles: 2000, maxTriangles: 30000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "enemy", assetKey: "swarmEnemyBulwark", minTriangles: 2000, maxTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "enemy", assetKey: "swarmEnemyNeedle", minTriangles: 2000, maxTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "enemy", assetKey: "swarmEnemySplitter", minTriangles: 2000, maxTriangles: 20000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "swarmArenaPylon", maxTriangles: 10000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "swarmBurstPickup", maxTriangles: 10000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "prop", assetKey: "neonBarricadeProp", maxTriangles: 15000, textureSet: "BC+N+ORM+E", maxTextureSize: 1024 },
    { role: "prop", assetKey: "neonStreetLampProp", maxTriangles: 25000, textureSet: "BC+N+ORM+E", maxTextureSize: 1024 }
  ],
  vfx: [
    { event: "muzzle", kind: "burst", flipbook: "k9-muzzle" },
    { event: "drone-death", kind: "flipbook", flipbook: "k9-explosion" },
    { event: "beam", kind: "tracer" },
    { event: "dash", kind: "trail" },
    { event: "pickup", kind: "ring" }
  ],
  audio: [
    { event: "fire", cue: "energy-fire", variants: 4 },
    { event: "hit", cue: "drone-hit", variants: 4 },
    { event: "explosion", cue: "drone-explode", variants: 3 },
    { event: "pickup", cue: "energy-pickup", variants: 2 },
    { event: "bed", cue: "neon-night-bed", variants: 1 }
  ],
  signatureEffect: "Gold burst cascade clearing an encirclement of 300+ magenta drones while the white/cyan hero drone stays silhouette-crisp from overhead.",
  standIns: [],
  criticalCategories: ["environment_world", "lighting", "vfx"],
  tiers: {
    low: { particles: 300, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    medium: { particles: 800, shadowMap: 2048, cascades: 1, textureMax: 2048 },
    high: { particles: 1400, shadowMap: 2048, cascades: 1, textureMax: 2048 },
    ultra: { particles: 2000, shadowMap: 4096, cascades: 2, textureMax: 4096 }
  }
});
