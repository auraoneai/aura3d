// apps/showcase-neon-swarm/src/scene.ts — the authored Neon Swarm scene (moved out of main.ts so the
// art-direction unit test builds the exact scene the route mounts). Live pools are passed in by main.ts.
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
  type AuraNodeInput,
  type AuraTransformSpec
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import type { ArenaLayout } from "./gameplay/arena";
import { PICKUP_DOORS } from "./gameplay/pickups";
import { ELITE_VARIANTS, type EliteVariant, type SwarmSimulation } from "./gameplay/swarm";
import { parkedEliteTransforms } from "./gameplay/eliteInstances";

export interface NeonSwarmSceneInputs {
  readonly arenaLayout: ArenaLayout;
  readonly swarm: Pick<SwarmSimulation, "gruntTransforms" | "gruntColors">;
  readonly sparkTransforms: readonly AuraTransformSpec[];
  readonly sparkColors: readonly string[];
  readonly pickupPosition: { readonly x: number; readonly z: number };
}


function buildLaneGridNodes(): AuraNodeInput[] {
  const cyanStripMat = material.neon({
    name: "neon-grid-cyan",
    color: "#082f49",
    emissive: "#38bdf8",
    emissiveIntensity: 2.8,
    practical: true
  });
  const magentaStripMat = material.neon({
    name: "neon-grid-magenta",
    color: "#4a044e",
    emissive: "#ec4899",
    emissiveIntensity: 2.6,
    practical: true
  });
  const xTransforms = Array.from({ length: 7 }, (_, idx) => {
    const i = idx - 3;
    return {
      position: [i * 6.5, 0.03, 0] as [number, number, number],
      scale: [0.24, 0.05, 32] as [number, number, number]
    };
  });
  const zTransforms = Array.from({ length: 5 }, (_, idx) => {
    const j = idx - 2;
    return {
      position: [0, 0.032, j * 6.2] as [number, number, number],
      scale: [48, 0.05, 0.24] as [number, number, number]
    };
  });
  return [
    instances
      .box({
        name: "plaza-grid-x-instanced",
        transforms: xTransforms,
        material: cyanStripMat
      })
      .toJSON(),
    instances
      .box({
        name: "plaza-grid-z-instanced",
        transforms: zTransforms,
        material: magentaStripMat
      })
      .toJSON(),
    primitives
      .torus({
        name: "plaza-inner-cyber-ring",
        material: cyanStripMat
      })
      .position(0, 0.04, 1.5)
      .rotate(Math.PI / 2, 0, 0)
      .scale([4.8, 4.8, 0.22])
      .toJSON(),
    primitives
      .torus({
        name: "plaza-outer-cyber-ring",
        material: magentaStripMat
      })
      .position(0, 0.038, 1.5)
      .rotate(Math.PI / 2, 0, 0)
      .scale([9.2, 9.2, 0.18])
      .toJSON()
  ];
}

function buildPerimeterAndPylonNodes(live: NeonSwarmSceneInputs): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  const wallMetalMat = material.brushedMetal({
    name: "arena-wall-brushed-metal",
    color: "#1e293b",
    roughness: 0.24,
    anisotropy: 0.85
  });
  const cyberTrimCyanMat = material.neon({
    name: "arena-cyber-trim-cyan",
    color: "#082f49",
    emissive: "#38bdf8",
    emissiveIntensity: 2.9,
    practical: true
  });
  const cyberTrimMagentaMat = material.neon({
    name: "arena-cyber-trim-magenta",
    color: "#4a044e",
    emissive: "#ec4899",
    emissiveIntensity: 2.8,
    practical: true
  });
  const pylonChromeMat = material.chrome({
    name: "swarm-arena-pylon-chrome",
    color: "#38bdf8"
  });

  const wallSpecs = [
    { id: "north", x: 0, z: -16.8, sx: 53.2, sz: 0.9, trimMat: cyberTrimCyanMat },
    { id: "south", x: 0, z: 16.8, sx: 53.2, sz: 0.9, trimMat: cyberTrimMagentaMat },
    { id: "west", x: -25.8, z: 0, sx: 0.9, sz: 34.4, trimMat: cyberTrimCyanMat },
    { id: "east", x: 25.8, z: 0, sx: 0.9, sz: 34.4, trimMat: cyberTrimMagentaMat }
  ] as const;

  for (const w of wallSpecs) {
    nodes.push(
      primitives
        .box({
          name: `arena-perimeter-wall-${w.id}`,
          material: wallMetalMat
        })
        .position(w.x, 0.75, w.z)
        .scale([w.sx, 1.5, w.sz])
        .toJSON(),
      primitives
        .box({
          name: `arena-perimeter-trim-${w.id}`,
          material: w.trimMat
        })
        .position(w.x, 1.54, w.z)
        .scale([w.sx, 0.18, Math.max(0.36, w.sz * 0.55)])
        .toJSON()
    );
  }

  const bumperCoords = [
    [-23.5, -14.5],
    [23.5, -14.5],
    [-23.5, 14.5],
    [23.5, 14.5],
    [-16.5, 0],
    [16.5, 0]
  ] as const;
  const bumperTransforms = bumperCoords.map(([bx, bz]) => ({
    position: [bx, 0.85, bz] as [number, number, number],
    scale: [2.2, 1.7, 2.2] as [number, number, number]
  }));
  const pylonBaseTransforms = live.arenaLayout.obstacles.map((obstacle) => ({
    position: [obstacle.x, 0.28, obstacle.z] as [number, number, number],
    scale: [2.15, 0.56, 2.15] as [number, number, number]
  }));
  const pylonCoreTransforms = live.arenaLayout.obstacles.map((obstacle) => ({
    position: [obstacle.x, 0, obstacle.z] as [number, number, number],
    scale: [1.1, 1.4, 1.1] as [number, number, number]
  }));

  nodes.push(
    instances
      .cylinder({
        name: "arena-octagonal-bumpers",
        transforms: [...bumperTransforms, ...pylonBaseTransforms],
        material: wallMetalMat
      })
      .toJSON(),
    instances
      .model(assets.swarmArenaPylon, {
        name: "swarm-arena-pylon-cores",
        scaleMode: "world",
        instancingAware: true,
        transforms: pylonCoreTransforms,
        castShadow: false,
        receiveShadow: false
      })
      .toJSON()
  );

  return nodes;
}

/** Elite pool drawn by the three generated enemy variants (see gameplay/eliteInstances.ts). */
const ELITE_VARIANT_ASSETS = {
  bulwark: assets.swarmEnemyBulwark,
  needle: assets.swarmEnemyNeedle,
  splitter: assets.swarmEnemySplitter
} as const;
export const eliteVariantNodeId = (variant: EliteVariant): string => `neon-elite-${variant}-pool`;

function eliteVariantPoolNodes(): AuraNodeInput[] {
  // §4.2.8 flat saturated arcade read: a uniform emissive lift tinted per instance (instanceColorTarget "both")
  // keeps each role's hue readable from the top-down camera on the near-black floor.
  return ELITE_VARIANTS.map((variant) =>
    instances
      .model(ELITE_VARIANT_ASSETS[variant], {
        name: `swarm-elite-${variant}-pool`,
        scaleMode: "world",
        transforms: parkedEliteTransforms(),
        instanceColorTarget: "both",
        castShadow: true,
        receiveShadow: false,
        materialOverrides: [{ emissive: "#ffffff", emissiveIntensity: 0.55, roughness: 0.42, rim: { color: "#ffe1f6", intensity: 0.9, power: 2.4 } }]
      })
      .runtime(engineGame.runtimeNode(eliteVariantNodeId(variant), { tags: ["enemy-pool", "instanced", "elite", variant] }))
      .toJSON()
  );
}

export function buildNeonSwarmScene(live: NeonSwarmSceneInputs) {
  const floorMat = material.reflectiveFloor({
    name: "night-plaza-asphalt",
    color: "#060b16",
    roughness: 0.1,
    metallic: 0.48,
    clearcoat: 0.9,
    clearcoatRoughness: 0.04
  });
  const outerApronMat = material.brushedMetal({
    name: "night-plaza-apron",
    color: "#1e293b",
    roughness: 0.24,
    anisotropy: 0.85
  });
  const boundaryMat = material.neon({
    name: "arena-pressure-rail",
    color: "#3c162b",
    emissive: "#f97316",
    emissiveIntensity: 2.8,
    practical: true
  });
  const pickupMat = material.neon({
    name: "risk-pickup-beacon",
    color: "#422006",
    emissive: "#ffc857",
    emissiveIntensity: 3.0,
    practical: true
  });
  const doorMat = material.neon({
    name: "upgrade-door-ring",
    color: "#4a044e",
    emissive: "#ff8ae0",
    emissiveIntensity: 2.8,
    practical: true
  });
  const pulseRingMat = material.neon({
    name: "courier-pulse-ring",
    color: "#082f49",
    emissive: "#35e0ff",
    emissiveIntensity: 2.6,
    practical: true
  });
  const burstWaveMat = material.neon({
    name: "courier-burst-wave",
    color: "#422006",
    emissive: "#ffc857",
    emissiveIntensity: 3.2,
    practical: true
  });
  const aimVectorMat = material.neon({
    name: "courier-aim-vector",
    color: "#082f49",
    emissive: "#38bdf8",
    emissiveIntensity: 2.8,
    practical: true
  });
  const playerShipCoreMat = material.neon({
    name: "swarm-player-ship-core",
    color: "#082f49",
    emissive: "#38bdf8",
    emissiveIntensity: 3.0,
    practical: true
  });

  const barricadeNodes: AuraNodeInput[] = live.arenaLayout.obstacles.slice(0, 2).map((obstacle, index) =>
    model(assets.neonBarricadeProp, {
      name: `street-barricade-${index}`,
      role: "primaryWorld",
      scaleMode: "fit",
      targetMaxDimension: 3.1,
      castShadow: false,
      receiveShadow: false
    })
      .position(obstacle.x, 0, obstacle.z)
      .rotate(0, obstacle.rotationY, 0)
      .runtime(engineGame.runtimeNode(`neon-barricade-${index}`, { tags: ["obstacle", "typed-asset"] }))
      .toJSON()
  );

  const doorNodes: AuraNodeInput[] = PICKUP_DOORS.map((door) =>
    primitives
      .torus({
        name: `pickup-portal-${door.kind === "fire-rate" ? "cadence" : door.kind}`,
        material: doorMat
      })
      .position(door.x, -8, door.z)
      .rotate(Math.PI / 2, 0, 0)
      .scale([1.25, 1.25, 0.42])
      .runtime(engineGame.runtimeNode(`pickup-gate-${door.kind}`, { tags: ["pickup-sensor", "upgrade-door"] }))
      .toJSON()
  );

  const boundaryNodes: AuraNodeInput[] = (["north", "south", "east", "west"] as const).map((edge) =>
    primitives
      .box({
        name: `arena-pressure-${edge}`,
        material: boundaryMat
      })
      .position(0, 0.22, 0)
      .scale([1, 0.36, 1])
      .runtime(engineGame.runtimeNode(`arena-pressure-${edge}`, { tags: ["arena-boundary", "danger"] }))
      .toJSON()
  );

  return scene()
    .background("#0f172a")
    .camera(
      camera.perspective({
        position: [0, 13.5, 11.5],
        target: [0, 0.45, 0.8],
        fov: 40
      })
    )
    .add(
      effects.fog({
        name: "cyber-noir-exp-fog",
        color: "#0f172a",
        density: 0.014,
        intensity: 0.58
      })
    )
    .add(
      primitives
        .box({
          name: "night-plaza-apron-slab",
          material: outerApronMat
        })
        .position(0, -0.32, 0)
        .scale([82, 0.4, 60])
    )
    .add(
      primitives
        .box({
          name: "night-plaza-floor",
          material: floorMat
        })
        .position(0, -0.12, 0)
        .scale([52, 0.24, 34])
    )
    .addMany(buildLaneGridNodes())
    .addMany(buildPerimeterAndPylonNodes(live))
    .addMany(barricadeNodes)
    .addMany(doorNodes)
    .addMany(boundaryNodes)
    .add(
      model(assets.swarmBurstPickup, {
        name: "risk-pickup-node",
        role: "setDressing",
        scaleMode: "fit",
        targetMaxDimension: 1.05,
        castShadow: false,
        receiveShadow: false,
        // §6.1 gold pickups.
        materialOverrides: [{ color: "#ffd166", colorMode: "multiply", emissive: "#ffc857", emissiveIntensity: 0.9 }]
      })
        .position(live.pickupPosition.x, 0.45, live.pickupPosition.z)
        .runtime(engineGame.runtimeNode("swarm-pickup", { tags: ["pickup", "collectible", "gameplay-state"] }))
    )
    .add(
      // Hero: swarmHeroDroneA (A/B/C compared 2026-11-26: B derived is 252k tris / 17.9 MB, unusable; A and C are
      // the same white-shell/cyan-core family, A keeps the clearer twin-barrel silhouette from overhead). White shell
      // plus a cyan rim separates it from the magenta swarm by value (R23, §6.1 white/cyan player).
      model(assets.swarmHeroDroneA, {
        name: "courier-avatar",
        role: "primaryVehicle",
        scaleMode: "fit",
        targetMaxDimension: 1.7,
        castShadow: true,
        receiveShadow: false,
        materialOverrides: [{ rim: { color: "#7cf3ff", intensity: 1.4, power: 2 }, emissive: "#bff8ff", emissiveIntensity: 0.25 }]
      })
        .position(0, 0.18, 3)
        .runtime(engineGame.runtimeNode("neon-player", { tags: ["primary-actor", "typed-primary-asset"] }))
    )
    .add(
      primitives
        .torus({
          name: "courier-craft-core",
          material: playerShipCoreMat
        })
        .position(0, 0.52, 3)
        .rotate(Math.PI / 2, 0, 0)
        .scale([1.15, 1.15, 0.26])
        .runtime(engineGame.runtimeNode("swarm-player-ship-core", { tags: ["player-readability", "craft-core"] }))
    )
    .add(
      primitives
        .torus({
          name: "courier-pulse-radius-ring",
          material: pulseRingMat
        })
        .position(0, 0.16, 3)
        .rotate(Math.PI / 2, 0, 0)
        .scale([1.45, 1.45, 0.22])
        .runtime(engineGame.runtimeNode("neon-player-burst-radius", { tags: ["player-readability", "burst-radius"] }))
    )
    .add(
      primitives
        .torus({
          name: "courier-burst-event-ring",
          material: burstWaveMat
        })
        .position(0, -8, 3)
        .rotate(Math.PI / 2, 0, 0)
        .scale([0.65, 0.65, 0.26])
        .runtime(engineGame.runtimeNode("neon-burst-event-ring", { tags: ["actual-event-feedback", "burst"] }))
    )
    .add(
      primitives
        .box({
          name: "courier-aim-vector-bar",
          material: aimVectorMat
        })
        .position(0, 0.28, 1.4)
        .scale([0.16, 0.1, 2.1])
        .runtime(engineGame.runtimeNode("neon-player-aim-vector", { tags: ["player-readability", "aim-vector"] }))
    )
    .add(
      instances
        .capsule({
          name: "swarm-grunt-pool",
          transforms: live.swarm.gruntTransforms as unknown as readonly AuraTransformSpec[],
          colors: live.swarm.gruntColors,
          // §4.2.8 flat saturated arcade shape. The palette lives in the instance colours only (R5: a coloured
          // material times an instance colour squares the tint), and "both" tints the small emissive lift too.
          instanceColorTarget: "both",
          material: material.pbr({
            name: "swarm-chaser-drone-flat",
            color: "#ffffff",
            roughness: 0.38,
            metalness: 0.05,
            emissive: "#ffffff",
            emissiveIntensity: 0.6,
            practical: true
          }),
          size: [1.05, 1.95, 1.05]
        })
        .runtime(engineGame.runtimeNode("neon-grunt-pool", { tags: ["enemy-pool", "instanced", "grunt"] }))
    )
    .addMany(eliteVariantPoolNodes())
    .add(
      instances
        .sphere({
          name: "swarm-debris-pool",
          transforms: live.sparkTransforms,
          colors: live.sparkColors,
          material: material.neon({
            name: "swarm-spark-material",
            color: "#422006",
            emissive: "#ffd166",
            emissiveIntensity: 2.8,
            practical: true
          }),
          size: 0.28
        })
        .runtime(engineGame.runtimeNode("neon-spark-pool", { tags: ["fx-pool", "instanced"] }))
    )
    .addMany([
      lights
        .directional({
          name: "neon-plaza-key",
          color: "#b8dcff",
          intensity: 2.4,
          position: [8, 22, 9],
          // Arena-pinned shadow box (5.7 shadow.fit): the 52 x 34 m plaza, soft edge so 320 drones do not shimmer.
          shadow: { mapSize: 2048, softness: 3, normalBias: 1.5, fit: { center: [0, 0, 0], extent: [27, 18], depth: 60 } }
        })
        .toJSON(),
      lights
        .point({
          name: "neon-plaza-practical-west",
          color: "#38bdf8",
          intensity: 6.2,
          position: [-12, 4.2, -5]
        })
        .toJSON(),
      lights
        .point({
          name: "neon-plaza-practical-east",
          color: "#ec4899",
          intensity: 6.2,
          position: [12, 4.2, -5]
        })
        .toJSON(),
      lights
        .point({
          name: "neon-plaza-practical-south",
          color: "#f97316",
          intensity: 5.8,
          position: [0, 4.4, 9]
        })
        .toJSON(),
      environments
        .preset("night", {
          name: "neon-plaza-night-ibl",
          intensity: 1.15
        })
        .toJSON()
    ]);
}

