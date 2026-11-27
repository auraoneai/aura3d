// Pulse Tunnel scene: tunnel set, idol gate frames, procedural obstacle and
// pickup shapes, the rider craft. Side-effect free, so the art-direction test
// can audit the authored scene without mounting the game.
//
// Asset roles (see tests/reports/retired-17-rebuild/lanes/l6.json):
// - pulseGate (paid idol) is the drawn frame of every wall and pylon gate;
// - pulseSpeakerPylon (paid idol) lines the tunnel and pumps on the beat;
// - pulseRiderCraftC (paid idol) is the rider, chosen over A/B on probe and
//   in-frame readability (lower, wider silhouette with cyan/violet trim);
// - pulseTunnelRib and pulseBeatPickup were rejected (probe frames show
//   disconnected shards and a pickup-truck silhouette) and are replaced by
//   multi-part procedural shapes; the low/high bars are procedural too;
// - pulseObstacle was rejected on the real-GPU pass (its probe reads as a
//   hollow hut with an open doorway, not a lane block); wall gates use a
//   procedural dark block with a glowing face plate;
// - pulseReactorEncounterWorld and pulseTerminalSentry are no longer mounted.
import {
  camera,
  effects,
  environments,
  game as engineGame,
  instances,
  lights,
  material,
  model,
  primitives,
  scene,
  type AuraColor,
  type AuraNodeInput,
  type AuraTransformSpec
} from "@aura3d/engine";
import { PULSE_PLAYER_Z, PULSE_SPAWN_Z } from "./gameplay/gates";
import { PULSE_LANE_X } from "./gameplay/player";
import type { PulseSectionId } from "./gameplay/beat-clock";
import { assets } from "./aura-assets.route";
import { synthwaveDomeHdr } from "./vendored-env";

export const TUNNEL_BG = "#07040f";
export const TUNNEL_FLOOR_Y = -0.54;
/** Pool sizes, from the chart's measured peak (tests/unit/pools.test.ts). */
export const GATE_POOL_SIZE = 4;
export const PICKUP_POOL_SIZE = 3;
export const RIB_COUNT = 12;
export const RIB_SPACING = 1.35;
export const PYLON_COUNT = 6;

/** §6.1: cyan intro, violet build, magenta drop, white/gold finale. */
export const SECTION_PALETTE: Record<PulseSectionId, { readonly rib: AuraColor; readonly accent: AuraColor; readonly fog: AuraColor }> = {
  intro: { rib: "#2ee6ff", accent: "#7df3ff", fog: "#06121f" },
  build: { rib: "#8b5cf6", accent: "#c4a6ff", fog: "#0e0820" },
  drop: { rib: "#ff2fb4", accent: "#ff8ad8", fog: "#1a0618" },
  finale: { rib: "#ffd166", accent: "#fff6dc", fog: "#1a1408" }
};

export const GATE_COLORS = {
  wall: "#ff2fb4",
  pylon: "#2ee6ff",
  low: "#ff9a3d",
  high: "#a78bfa"
} as const;

export function ribMaterial(color: AuraColor, pulse: number) {
  return material.neon({ color, emissive: color, emissiveIntensity: 1.1 + pulse * 2.2 });
}

/** Tunnel ribs: a five-segment hex arch per rib, three parts per segment pair. */
export function ribTransforms(offsetZ: number): AuraTransformSpec[] {
  const out: AuraTransformSpec[] = [];
  const radius = 1.75;
  const segments = 7;
  for (let rib = 0; rib < RIB_COUNT; rib += 1) {
    let z = PULSE_SPAWN_Z + rib * RIB_SPACING + offsetZ;
    const span = RIB_COUNT * RIB_SPACING;
    while (z > PULSE_PLAYER_Z + 2.5) z -= span;
    for (let s = 0; s < segments; s += 1) {
      const a = Math.PI * (s + 0.5) / segments;
      const x = Math.cos(a) * radius;
      const y = TUNNEL_FLOOR_Y + Math.sin(a) * radius * 0.92;
      out.push({ position: [x, y, z], rotation: [0, 0, a + Math.PI / 2], scale: [0.78, 0.055, 0.06] });
    }
  }
  return out;
}

function tunnelNodes(): AuraNodeInput[] {
  return [
    primitives.plane({ name: "tunnel deck", material: material.reflectiveFloor({ color: "#05060d", roughness: 0.12, metallic: 0.55, clearcoat: 0.8 }), castShadow: false, receiveShadow: true })
      .position(0, TUNNEL_FLOOR_Y, -5.5)
      .scale([4, 1, 18]),
    ...PULSE_LANE_X.map((x, i) =>
      primitives.box({ name: `lane line ${i + 1}`, material: material.neon({ color: "#2ee6ff", emissive: "#2ee6ff", emissiveIntensity: 0.7, opacity: 0.6 }), castShadow: false })
        .position(x, TUNNEL_FLOOR_Y + 0.012, -5.5)
        .scale([0.03, 0.01, 18])
    ),
    ...[-1, 1].map((side) =>
      primitives.box({ name: `tunnel edge rail ${side < 0 ? "left" : "right"}`, material: material.brushedMetal({ color: "#151a2a", roughness: 0.3, anisotropy: 0.8 }), castShadow: false, receiveShadow: true })
        .position(side * 1.42, TUNNEL_FLOOR_Y + 0.06, -5.5)
        .scale([0.14, 0.12, 18])
    ),
    // Ribs: instanced emissive arch segments, recoloured per section and
    // pulsed on every beat; the conveyor offset streams them past the rider.
    instances.box({ name: "tunnel ribs", material: ribMaterial(SECTION_PALETTE.intro.rib, 0), castShadow: false, transforms: ribTransforms(0) })
      .runtime(engineGame.runtimeNode("pulse-ribs", { tags: ["rib", "beat-synced"] })),
    // Speaker pylons line the walls and pump on the beat.
    ...Array.from({ length: PYLON_COUNT }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      return model(assets.pulseSpeakerPylon, { name: `speaker pylon ${i + 1}`, role: "setDressing", scaleMode: "fit", targetHeight: 1.5, castShadow: false, receiveShadow: true })
        .position(side * 1.95, TUNNEL_FLOOR_Y, -1.5 - i * 2.1)
        .rotation(0, side < 0 ? Math.PI / 2 : -Math.PI / 2, 0)
        .runtime(engineGame.runtimeNode(`pulse-pylon-${i + 1}`, { tags: ["pylon", "beat-synced"] }));
    }),
    primitives.box({ name: "tunnel horizon glow", material: material.neon({ color: SECTION_PALETTE.intro.accent, emissive: SECTION_PALETTE.intro.accent, emissiveIntensity: 1.2, opacity: 0.55 }), castShadow: false })
      .position(0, 0.6, PULSE_SPAWN_Z - 2)
      .scale([3.6, 2.4, 0.05])
      .runtime(engineGame.runtimeNode("pulse-horizon", { tags: ["section", "renderer-owned"] }))
  ];
}

/**
 * Gate pool. Each slot has the idol gate frame (wall/pylon) plus a
 * procedural bar (low: amber floor bar to jump; high: violet lintel to
 * slide under) and a two-part core for walls and pylons. The sim positions
 * and shows only the parts the slot's gate kind uses.
 */
function gatePoolNodes(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  for (let i = 1; i <= GATE_POOL_SIZE; i += 1) {
    nodes.push(
      model(assets.pulseGate, { name: `gate frame ${i}`, role: "setDressing", scaleMode: "fit", targetHeight: 1.25, castShadow: false })
        .position(0, -30, -30)
        .runtime(engineGame.runtimeNode(`pulse-gate-frame-${i}`, { tags: ["gate", "sim-synced"] })),
      // Wall gates: a procedural solid block fills the blocked lane (the paid
      // pulseObstacle was rejected: its probe reads as a hollow hut, not a block).
      primitives.box({ name: `gate block ${i}`, material: material.pbr({ color: "#1a1430", roughness: 0.3, metalness: 0.55 }), castShadow: false })
        .position(0, -30, -30)
        .runtime(engineGame.runtimeNode(`pulse-gate-block-${i}`, { tags: ["gate", "sim-synced"] })),
      primitives.box({ name: `gate core ${i}`, material: material.neon({ color: GATE_COLORS.wall, emissive: GATE_COLORS.wall, emissiveIntensity: 1.6, opacity: 0.78 }), castShadow: false })
        .position(0, -30, -30)
        .runtime(engineGame.runtimeNode(`pulse-gate-core-${i}`, { tags: ["gate", "sim-synced"] })),
      primitives.box({ name: `gate bar ${i}`, material: material.neon({ color: GATE_COLORS.low, emissive: GATE_COLORS.low, emissiveIntensity: 1.8 }), castShadow: false })
        .position(0, -30, -30)
        .runtime(engineGame.runtimeNode(`pulse-gate-bar-${i}`, { tags: ["gate", "sim-synced"] })),
      primitives.box({ name: `gate bar trim ${i}`, material: material.chrome({ color: "#dfe7f5", roughness: 0.08 }), castShadow: false })
        .position(0, -30, -30)
        .runtime(engineGame.runtimeNode(`pulse-gate-trim-${i}`, { tags: ["gate", "sim-synced"] }))
    );
  }
  return nodes;
}

/** Beat pickups: gold octahedral core inside a spinning white ring. */
function pickupPoolNodes(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  for (let i = 1; i <= PICKUP_POOL_SIZE; i += 1) {
    nodes.push(
      primitives.polyhedron({ name: `beat pickup core ${i}`, material: material.neon({ color: "#ffd166", emissive: "#ffc934", emissiveIntensity: 2.2 }), castShadow: false, params: { variant: "octahedron" } })
        .position(0, -30, -30)
        .scale(0.16)
        .runtime(engineGame.runtimeNode(`pulse-pickup-core-${i}`, { tags: ["pickup", "beat-synced"] })),
      primitives.torus({ name: `beat pickup ring ${i}`, material: material.neon({ color: "#fff6dc", emissive: "#fff6dc", emissiveIntensity: 1.4 }), castShadow: false })
        .position(0, -30, -30)
        .scale([0.26, 0.26, 0.26])
        .runtime(engineGame.runtimeNode(`pulse-pickup-ring-${i}`, { tags: ["pickup", "beat-synced"] }))
    );
  }
  return nodes;
}

function riderNodes(): AuraNodeInput[] {
  return [
    model(assets.pulseRiderCraftC, { name: "rider craft", role: "primaryVehicle", scaleMode: "fit", targetMaxDimension: 0.95, castShadow: true })
      .position(0, 0.05, PULSE_PLAYER_Z)
      .rotation(0, Math.PI, 0)
      .runtime(engineGame.runtimeNode("pulse-runner-craft", { tags: ["player", "craft", "typed-primary"] })),
    primitives.sphere({ name: "rider engine glow", material: material.neon({ color: "#2ee6ff", emissive: "#7df3ff", emissiveIntensity: 2.4 }), castShadow: false })
      .position(0, 0.12, PULSE_PLAYER_Z + 0.42)
      .scale([0.11, 0.08, 0.16])
      .runtime(engineGame.runtimeNode("pulse-craft-glow", { tags: ["player", "renderer-owned"] })),
    primitives.torus({ name: "rider shield", material: material.emissive({ color: "#2ee6ff", emissive: "#7df3ff", emissiveIntensity: 0.7, opacity: 0.35 }), castShadow: false })
      .position(0, 0.2, PULSE_PLAYER_Z)
      .scale([0.55, 0.4, 0.55])
      .runtime(engineGame.runtimeNode("pulse-shield-plane", { tags: ["player", "shield"] })),
    primitives.sphere({ name: "graze flash", material: material.neon({ color: "#ffd166", emissive: "#ffd166", emissiveIntensity: 2.6 }), castShadow: false })
      .position(0, -20, -20)
      .scale(0.2)
      .runtime(engineGame.runtimeNode("pulse-graze-flash", { tags: ["event-feedback"] }))
  ];
}

export function lightingNodes(): AuraNodeInput[] {
  return [
    lights.directional({
      name: "tunnel key",
      color: "#cfe9ff",
      intensity: 1.6,
      position: [1.5, 5, 4],
      target: [0, 0, -4],
      shadow: { softness: 3, fit: { center: [0, 0, PULSE_PLAYER_Z - 1], extent: [2.5, 3], depth: 10 } }
    }),
    lights.point({ name: "cyan wall practical", color: "#2ee6ff", intensity: 2.4, position: [-1.4, 0.6, -2] }),
    lights.point({ name: "magenta wall practical", color: "#ff2fb4", intensity: 2.4, position: [1.4, 0.6, -4] }),
    lights.point({ name: "rider rim", color: "#b8ecff", intensity: 2, position: [0, 0.9, PULSE_PLAYER_Z - 1.2] }),
    environments.hdri({ name: "deep space reflections", texture: synthwaveDomeHdr, intensity: 0.55 })
  ];
}

export const EYE = { y: 0.78, z: PULSE_PLAYER_Z + 2.3 } as const;
export const LOOK = { y: 0.25, z: -8 } as const;
export const FOV = 64;

export function buildScene() {
  return scene()
    .background(TUNNEL_BG)
    .camera(camera.perspective({ position: [0, EYE.y, EYE.z], target: [0, LOOK.y, LOOK.z], fov: FOV }))
    .addMany([
      ...tunnelNodes(),
      ...gatePoolNodes(),
      ...pickupPoolNodes(),
      ...riderNodes(),
      effects.fog({ density: 0.07, color: SECTION_PALETTE.intro.fog }),
      effects.bloom({ intensity: 0.5, threshold: 0.72, radius: 0.35, maxIntensity: 0.65 })
    ])
    .addMany(lightingNodes());
}
