// apps/showcase-blockfall-reactor/art/direction.ts — C-35 art direction (PRD-14 §6.9.16).
// Fantasy: falling-blocks cabinet in a living arcade — jewel tiles catch
// reflections, clears detonate.
import { defineArtDirection } from "@aura3d/game/art";

export default defineArtDirection({
  id: "showcase-blockfall-reactor",
  genre: "falling-blocks",
  fantasy: "Reactor cabinet housing a falling-blocks core: charged cells stack in the well and full rows discharge through the cabinet vents.",
  rebuildTier: "S-presentation",
  wave: 4,
  references: [
    {
      file: "references/arcade-cabinet.json",
      source: "shipped comparable: arcade cabinet presentation (Tetris Effect: Connected stage framing / Arcade Paradise cabinet close-ups)",
      licence: "reference-only",
      why: "The cabinet-as-hero framing with marquee, bezel and floor reflections the room rebuild targets"
    },
    {
      file: "references/jewel-tiles.json",
      source: "shipped comparable: emissive jewel-block language (Tetris Effect particle tiles / Columns remaster glow)",
      licence: "reference-only",
      why: "Bevelled emissive tiles that catch HDRI reflections without clipping to white under bloom"
    },
    {
      file: "references/clear-detonation.json",
      source: "shipped comparable: line-clear detonation staging (Tetris Effect Zone clears / Lumines block sweeps)",
      licence: "reference-only",
      why: "Per-cell lock flash, hard-drop trail and GPU clear bursts replacing the single orange ring"
    }
  ],
  palette: {
    primary: ["#0a0c14", "#141a28", "#36c8ff", "#fff1d6"],
    accent: "#ffc934",
    reservedObjective: "#ff3048"
  },
  lighting: {
    key: { type: "directional", colorTemperatureK: 4200, shadow: true },
    fill: "ibl",
    practicals: 3,
    environment: { hdri: "neon-arcade-look-fill", background: "enclosed" },
    exposureEV: 0.1
  },
  framing: { rig: "static", subjectHeightFraction: [0.55, 0.75], fovDeg: [40, 50], mobile: "landscape" },
  // Procedural reactor set (src/scene.ts, PRD §7.8): two lacquered housings
  // with vent slats, heat gauges and spinning copper coil stacks, a glass
  // containment vessel with an ion heart and gyro rings, twin control consoles,
  // hazard-banded warning pylons, deck and ribbed bay wall, all multi-part and
  // multi-material. The generated idol GLBs drew as shattered shards on a real
  // GPU (PRD A.7 item 2) and are no longer mounted, so no model is contracted.
  assets: [],
  vfx: [
    { event: "lock-flash", kind: "burst" },
    { event: "hard-drop", kind: "trail" },
    { event: "line-clear", kind: "burst", flipbook: "k9-shockwave" },
    { event: "quad-detonation", kind: "explosion", flipbook: "k9-explosion" },
    { event: "danger-pulse", kind: "ring" }
  ],
  audio: [
    { event: "tile-lock", cue: "block-lock-thud", variants: 3 },
    { event: "line-clear", cue: "clear-sweep", variants: 3 },
    { event: "quad-clear", cue: "quad-detonation", variants: 2 },
    { event: "level-up", cue: "level-fanfare", variants: 1 },
    { event: "reactor-hum", cue: "arcade-ambience-bed", variants: 1 }
  ],
  signatureEffect: "Four-line discharge: gold bars sweep the cleared rows, sparks and a gold shockwave burst through the cabinet vents while the core pulses and the coils spin up with core heat.",
  standIns: [],
  criticalCategories: ["vfx", "camera", "polish_juice"],
  tiers: {
    low: { particles: 300, shadowMap: 1024, cascades: 2, textureMax: 1024 },
    medium: { particles: 600, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    high: { particles: 1000, shadowMap: 2048, cascades: 3, textureMax: 2048 },
    ultra: { particles: 1800, shadowMap: 4096, cascades: 4, textureMax: 4096 }
  }
});
