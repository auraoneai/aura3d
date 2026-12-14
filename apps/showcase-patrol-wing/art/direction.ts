// apps/showcase-patrol-wing/art/direction.ts — C-35 art direction (PRD-14 §6.9.11).
// Fantasy: evening coastal patrol — sunset over the ocean, island cliffs,
// drones to intercept, rings to thread.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-patrol-wing",
  genre: "flight",
  fantasy: "Evening coastal patrol: sunset over the ocean, island cliffs, drones to intercept, rings to thread.",
  rebuildTier: "S-world",
  wave: 3,
  references: [
    {
      file: "references/sunset-ocean.json",
      source: "shipped comparable: sunset coastal flight scenes (Microsoft Flight Simulator golden-hour coastline / Ace Combat dusk missions)",
      licence: "reference-only",
      why: "Low warm sun over open water with island silhouettes reads the K1 sunset-ocean lighting targets"
    },
    {
      file: "references/patrol-aircraft.json",
      source: "route-local CC0 patrolWingPlane / drone family (scripts/build-models.mjs) staged in aura.assets.json",
      licence: "reference-only",
      why: "The authored +X-forward stunt plane and the procedural quad-rotor / delta drone silhouettes the scene flies"
    },
    {
      file: "references/ring-gates.json",
      source: "extracted ring course in src/gameplay/course-data.ts (RING_GATES) + racing-style slalom gate language",
      licence: "reference-only",
      why: "Emissive torus gates the patrol route threads — objective ring treatment across the sortie"
    }
  ],
  palette: {
    primary: ["#0d2237", "#1e4a5f", "#d98e4a", "#f4e3c2"],
    accent: "#ffb454",
    reservedObjective: "#59d7ff"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 3200, shadow: true },
    fill: "ibl",
    practicals: 2,
    environment: { hdri: "k1-sunset-ocean", background: "hdri" },
    exposureEV: 0.1
  },
  framing: { rig: "flight", subjectHeightFraction: [0.12, 0.3], fovDeg: [65, 73], mobile: "landscape" },
  // Every model src/scene.ts mounts, all route-local assets admitted in
  // apps/showcase-patrol-wing/aura.assets.json: the hero patrolPlaneB
  // (curated over A/C on measured axes), the parked wingman A, the fuel
  // service prop and the procedural pad beacon. The drones, radar tower,
  // hangar, fuel depot, sea stacks and terrain are multi-part procedural
  // assemblies (src/structures.ts, src/scene.ts); the generated drone, radar
  // and landing-pad GLBs read as shard meshes at gameplay distance and are
  // no longer mounted.
  assets: [
    { role: "vehicle", assetKey: "patrolPlaneB", minTriangles: 2000, maxTriangles: 30000, textureSet: "BC+N", maxTextureSize: 2048 },
    { role: "prop", assetKey: "patrolPlaneA", minTriangles: 2000, maxTriangles: 30000, textureSet: "BC+N", maxTextureSize: 2048 },
    { role: "prop", assetKey: "patrolFuelProp", maxTriangles: 30000, textureSet: "BC+N", maxTextureSize: 2048 },
    { role: "prop", assetKey: "patrolWingPadBeacon", maxTriangles: 300, textureSet: "BC", maxTextureSize: 512 },
    // Island and harbour dressing from src/meshy-assets.ts (Meshy-6 PBR GLBs, 1024 px BC+N+ORM; triangle ceilings from
    // the shipped files: cottages 49k-68k, boats 27k-44k, lighthouse 33k, radar bunker 76k). The pine and cypress are
    // instanced ~1,400 times with shadows, so they ship simplified to ~3k triangles (the raw ~156k Meshy meshes drew
    // ~220M triangles a frame and took the route from 54 to 6.5 fps on Apple Metal).
    { role: "set-dressing", assetKey: "pwPineTree", maxTriangles: 3000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwCypressTree", maxTriangles: 3000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwCottageA", maxTriangles: 70000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwCottageB", maxTriangles: 70000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwCottageC", maxTriangles: 70000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwFishingBoat", maxTriangles: 45000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwSailboat", maxTriangles: 45000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwLighthouse", maxTriangles: 35000, textureSet: "BC+N+ORM", maxTextureSize: 1024 },
    { role: "set-dressing", assetKey: "pwRadarBunker", maxTriangles: 80000, textureSet: "BC+N+ORM", maxTextureSize: 1024 }
  ],
  vfx: [
    { event: "wingtip-contrail", kind: "trail" },
    { event: "engine-heat-haze", kind: "shimmer" },
    { event: "drone-kill", kind: "burst", flipbook: "k9-explosion" },
    { event: "tracer-fire", kind: "trail" },
    { event: "ring-pass", kind: "ring" }
  ],
  audio: [
    { event: "engine-rpm", cue: "prop-plane-rpm", variants: 3 },
    { event: "wind-speed", cue: "airspeed-wind-bed", variants: 1 },
    { event: "gunfire", cue: "cannon-burst", variants: 3 },
    { event: "drone-destroyed", cue: "air-burst", variants: 2 },
    { event: "ring-clear", cue: "gate-chime", variants: 2 }
  ],
  signatureEffect: "Low golden-hour sun over a Gerstner ocean with sandstone sea stacks, a noise-textured island airbase, and emissive ring gates threading the sortie.",
  standIns: [
    { feature: "K1 sunset-ocean HDRI (golden-hour look HDRI + stylised sunset sky stand in)", file: "src/scene.ts", request: "R-14-13", removeWhen: "sunset-ocean HDRI admitted" },
    { feature: "K3 island splat terrain (procedural grass/rock/sand ground shader stands in)", file: "src/world-materials.ts", request: "R-14-13", removeWhen: "K3 terrain splat admitted" },
    { feature: "K9 explosion clips (pool fx bursts stand in)", file: "src/main.ts", request: "R-14-07", removeWhen: "K9 flipbooks admitted" },
    { feature: "K8 prop-plane RPM set (sfx-pack ambience loop stands in)", file: "src/main.ts", request: "R-14-09", removeWhen: "K8 engine loops admitted" }
  ],
  criticalCategories: ["environment_world", "camera", "atmospheric_effects"],
  tiers: {
    low: { particles: 400, shadowMap: 1024, cascades: 2, textureMax: 1024 },
    medium: { particles: 800, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    high: { particles: 1400, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    ultra: { particles: 2400, shadowMap: 4096, cascades: 4, textureMax: 4096 }
  }
});
