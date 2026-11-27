// apps/showcase-pulse-tunnel/art/direction.ts — C-35 art direction (PRD-14 §6.9.9).
// Fantasy: rhythm flight inside a synthwave tunnel — neon ribbons, gradient sky,
// a small drone riding the beat.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-pulse-tunnel",
  genre: "rhythm-runner",
  fantasy: "Rhythm flight inside a synthwave tunnel — neon ribbons, gradient sky, a small drone riding the beat.",
  rebuildTier: "S-world",
  wave: 2,
  references: [
    {
      file: "references/synthwave-tunnel.json",
      source: "shipped comparable: synthwave tunnel runners (Audiosurf / Sayonara Wild Hearts)",
      licence: "reference-only",
      why: "Neon ribbon tunnel reads, gradient sky and beat-synced lighting the art targets"
    },
    {
      file: "references/beam-drone.json",
      source: "admitted pulseTunnelBeamDrone GLB (14.4k tris, 4.7M verts, 65 maps)",
      licence: "reference-only",
      why: "The rider drone — its map set and emissive masks define the hero material"
    },
    {
      file: "references/beam-karn.json",
      source: "admitted pulseTunnelBeamKarn GLB (28.5k tris, 34 joints, 2 clips)",
      licence: "reference-only",
      why: "Second admitted vessel — alternate hero/rider stand-in for gate sequences"
    }
  ],
  palette: {
    primary: ["#07040f", "#2ee6ff", "#8b5cf6", "#ff2fb4", "#ffd166"],
    accent: "#ff2fb4",
    reservedObjective: "#3ff2ff"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 6500, shadow: true },
    fill: "ibl",
    practicals: 3,
    environment: { hdri: "k1-synthwave-dome", background: "hdri" },
    exposureEV: 0.0
  },
  framing: { rig: "chase", subjectHeightFraction: [0.1, 0.3], fovDeg: [55, 75], mobile: "landscape" },
  // Rebuilt scene (src/scene.ts). Paid idol assets: the gate frame, the
  // speaker pylons and the rider (craft C, chosen over A/B). Ribs, low/high
  // bars and beat pickups are flat saturated procedural shapes (PRD 4.2 #8);
  // pulseTunnelRib and pulseBeatPickup were rejected on their probe frames,
  // and pulseObstacle on the real-GPU pass (wall blocks are procedural)
  // (tests/reports/retired-17-rebuild/lanes/l6.json).
  assets: [
    { role: "hero", assetKey: "pulseRiderCraftC", minTriangles: 2000, maxTriangles: 150000, textureSet: "BC+N+ORM+E", maxTextureSize: 2048 },
    { role: "prop", assetKey: "pulseGate", maxTriangles: 60000, textureSet: "BC+N+ORM+E", maxTextureSize: 2048 },
    { role: "prop", assetKey: "pulseSpeakerPylon", maxTriangles: 60000, textureSet: "BC+N+ORM+E", maxTextureSize: 2048 }
  ],
  vfx: [
    { event: "perfect", kind: "burst", flipbook: "k9-flash" },
    { event: "graze", kind: "trail" },
    { event: "hit-wall", kind: "burst", flipbook: "k9-sparks" },
    { event: "speed-lines", kind: "post" }
  ],
  audio: [
    { event: "perfect", cue: "pulse-perfect", variants: 2 },
    { event: "graze", cue: "pulse-graze", variants: 2 },
    { event: "hit", cue: "pulse-hit", variants: 2 },
    { event: "music", cue: "pulse-track-stems", variants: 1 },
    { event: "bed", cue: "tunnel-wind-bed", variants: 1 }
  ],
  signatureEffect: "Graze through a gate on the drop: magenta ribs flare on the 120 BPM beat while the gold graze flash and FOV kick land on the pass.",
  standIns: [],
  criticalCategories: ["environment_world", "vfx", "atmospheric_effects"],
  tiers: {
    low: { particles: 200, shadowMap: 512, cascades: 1, textureMax: 1024 },
    medium: { particles: 400, shadowMap: 1024, cascades: 1, textureMax: 1024 },
    high: { particles: 600, shadowMap: 2048, cascades: 1, textureMax: 2048 },
    ultra: { particles: 900, shadowMap: 2048, cascades: 1, textureMax: 2048 }
  }
});
