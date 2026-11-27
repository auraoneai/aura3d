// apps/showcase-turbo-drift-circuit/art/direction.ts — C-35 art direction (PRD-14 §6.9.2).
// Fantasy: dusk club circuit — amber low sun, long shadows, vermilion vs cobalt duel.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-turbo-drift-circuit",
  genre: "racing",
  fantasy: "Dusk club circuit: amber low sun, long shadows, vermilion open-wheeler duelling a cobalt rival.",
  rebuildTier: "S-world",
  wave: 1,
  references: [
    {
      file: "references/sunset-alpine-hdri.json",
      source: "Poly Haven sunset/alpine HDRI set (K1, CC0)",
      licence: "reference-only",
      why: "Golden low sun as sky and IBL source; long-shadow direction for the CSM"
    },
    {
      file: "references/trackmania-webgl.json",
      source: "TrackMania / WebGL racing comparables board",
      licence: "reference-only",
      why: "Shipped-target chase framing and speed readability"
    },
    {
      file: "references/asphalt-circuit.json",
      source: "K3 circuit-surface reference set",
      licence: "reference-only",
      why: "UV'd asphalt with rubbered racing line, kerb and run-off decals"
    }
  ],
  palette: {
    primary: ["#35452e", "#5a4632", "#8c6a3f", "#d98d4a"],
    accent: "#f2a65a",
    reservedObjective: "#ffd24d"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 2400, shadow: true },
    fill: "ibl",
    // The look's cool rim (a second directional, no shadow) separates the hero from the road (R23).
    practicals: 1,
    environment: { hdri: "k1-sunset", background: "sky" },
    exposureEV: 0
  },
  framing: { rig: "chase", subjectHeightFraction: [0.2, 0.28], fovDeg: [55, 68], mobile: "landscape" },
  // The scene (src/main.ts) renders the paid idol set on an original
  // procedural club circuit (src/circuit.ts, src/circuit-scene.ts: banked
  // asphalt, painted edge lines, chequered start line, red/white kerbs and
  // gravel run-off on the bends, dusty tan verge, turboWheel tyre walls, a
  // grandstand, pit boxes, distant hills and poplars). Its drivable surface
  // query is built from the same station grid (src/track-surface.ts), so
  // every car rides the drawn road. The
  // vermilion turboHeroCarC is the player, the cobalt turboRivalCarA the
  // rival (both levelled by the measured correction in
  // src/car-assembly.ts), turboHeroCarA and turboRivalCarB stand in the
  // pit, a procedural start-finish gantry spans the start line (the
  // generated turboPitGantry stays contracted but is not mounted until its
  // re-derive passes; src/scene.ts), turboCornerMarker marks the
  // apexes and turboWheel instances form the bend tyre walls. The race cars
  // draw as turboHeroCarCBody / turboRivalCarABody (wheels cut out, 17,982
  // and 17,365 tris) with four of their own cut wheel each,
  // turboHeroCarCWheel / turboRivalCarAWheel (4,102 and 2,704 tris), the
  // spinning wheels. Those four derivatives carry base colour and normal
  // maps only (BC+N, measured). Triangle budgets bound the measured GLBs
  // (cars about 30,000 tris each). The circuit is procedural geometry, not a
  // contracted asset; the retired CC-BY kart-circuit GLB is gone
  // (assets/retired/trackModel-2026-11-26/README.md).
  assets: [
    { role: "hero", assetKey: "turboHeroCarC", minTriangles: 2000, maxTriangles: 32000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "vehicle", assetKey: "turboRivalCarA", minTriangles: 2000, maxTriangles: 32000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "turboHeroCarA", maxTriangles: 32000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "turboRivalCarB", maxTriangles: 32000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "turboPitGantry", maxTriangles: 32000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "turboCornerMarker", maxTriangles: 16000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "prop", assetKey: "turboWheel", maxTriangles: 16000, textureSet: "BC+N+ORM", maxTextureSize: 2048 },
    { role: "vehicle", assetKey: "turboHeroCarCBody", minTriangles: 2000, maxTriangles: 32000, textureSet: "BC+N", maxTextureSize: 2048 },
    { role: "vehicle", assetKey: "turboRivalCarABody", minTriangles: 2000, maxTriangles: 32000, textureSet: "BC+N", maxTextureSize: 2048 },
    { role: "prop", assetKey: "turboHeroCarCWheel", maxTriangles: 16000, textureSet: "BC+N", maxTextureSize: 2048 },
    { role: "prop", assetKey: "turboRivalCarAWheel", maxTriangles: 16000, textureSet: "BC+N", maxTextureSize: 2048 }
  ],
  vfx: [
    { event: "tyre-slip", kind: "trail", flipbook: "k9-smoke-lit" },
    { event: "wall-scrape", kind: "burst", flipbook: "k9-sparks" },
    { event: "off-track", kind: "trail", flipbook: "k9-dust" }
  ],
  audio: [
    { event: "engine", cue: "car-sport-rpm", variants: 1 },
    { event: "skid", cue: "skid-loop", variants: 1 },
    { event: "wind", cue: "speed-wind", variants: 1 },
    { event: "bed", cue: "crowd-bed", variants: 1 },
    { event: "music", cue: "turbo-music", variants: 1 }
  ],
  signatureEffect: "Golden-hour sun with 3-cascade CSM over a banked procedural club circuit; drift dust trails through the bends.",
  standIns: [],
  criticalCategories: ["environment_world", "shadows", "vfx"],
  tiers: {
    low: { particles: 400, shadowMap: 1024, cascades: 2, textureMax: 1024 },
    medium: { particles: 800, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    high: { particles: 1200, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    ultra: { particles: 1800, shadowMap: 4096, cascades: 4, textureMax: 4096 }
  }
});
