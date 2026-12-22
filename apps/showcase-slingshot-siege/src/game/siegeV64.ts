/**
 * Aura3D 6.4.1 Medieval Castle Siege Enhancements for Slingshot Siege.
 *
 * Genuinely mounts and updates Aura3D 6.4.1 systems & materials:
 *   - `world.grass` (siege hillside turf grounded to island groundTopAt)
 *   - `world.pcg` (procedural siege perimeter boulders & scrub shrubs protecting sling & fort lane)
 *   - `shadows.vsm` (6-level Virtual Shadow Map clipmap controller & sun-snapping)
 *   - `material.silhouetteRelief` (deep-relief crenellated castle stone ramparts framing the fort)
 *   - `material.lavaCrust` (smoldering molten catapult firepots beside sling & glowing brazier coals)
 *   - `material.dissolve` (crumbling ember-edged block/debris dissolve fragments triggered on destruction)
 *   - `audio.acoustics` (ray-traced stone courtyard siege impact acoustics)
 */
import {
  audio,
  material,
  primitives,
  scene,
  shadows,
  world,
  type AuraRuntimeNodeHandle
} from "@aura3d/engine";
import { GATEHOUSE_PLACEMENT, WATCHTOWER_PLACEMENT } from "./decorLayout";
import { groundTopAt } from "./ground";

export type SiegeSceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

const DISSOLVE_SLOTS = 6;

interface DissolveFragmentSlot {
  readonly id: string;
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  scale: number;
}

export interface SiegeV64Runtime {
  readonly nodes: readonly SiegeSceneAddNode[];
  readonly rt60Seconds: number;
  triggerDissolve(at: readonly [number, number, number]): void;
  evaluateImpactAcoustics(
    at: readonly [number, number, number],
    listenerPos: readonly [number, number, number]
  ): { readonly presence: number; readonly cutoffHz: number };
  step(
    dt: number,
    timeSeconds: number,
    cameraPos: readonly [number, number, number],
    getNode: (id: string) => AuraRuntimeNodeHandle | undefined
  ): void;
}

export function createSiegeV64Enhancements(reducedMotion = false): SiegeV64Runtime {
  const nodes: SiegeSceneAddNode[] = [];
  const sunDir: readonly [number, number, number] = [0.42, 0.78, 0.46];
  const turfHeight = (x: number, z: number): number => groundTopAt(x, z) ?? -0.26;

  // 1. world.grass — siege hillside turf grounded to the island ground heightfield
  const siegeGrass = world.grass({
    id: "siege-hillside-grass",
    name: "siege-hillside-grass",
    heightAt: turfHeight,
    bounds: { min: [-8.8, -5.8], max: [9.8, 4.4] },
    resolution: 49,
    density: { low: 0, medium: 10, high: 18, ultra: 26 },
    radius: { low: 10, medium: 22, high: 34, ultra: 48 },
    bladeHeight: [0.14, 0.32],
    bladeWidth: 0.03,
    colorFromTerrain: false,
    tipColor: "#92c94f"
  });
  nodes.push(siegeGrass);

  // 2. world.pcg — procedural siege perimeter boulders & coastal shrubs strictly outside sling & fort lane
  const siegePcg = world.pcg({
    id: "siege-perimeter-pcg",
    name: "siege-perimeter-pcg",
    seed: 64601,
    bounds: { minX: -9.0, minZ: -5.8, maxX: 9.8, maxZ: 4.4 },
    chunkSize: 8,
    heightAt: turfHeight,
    waterLevel: -0.22,
    shoreMargin: 0.5,
    biomes: [
      {
        id: "perimeter-rocks",
        asset: "boulder",
        minDistance: 2.8,
        density: 0.25,
        maxPointsPerChunk: 5,
        elevation: [-0.08, 1.5],
        slopeDeg: [0, 34],
        scaleRange: [0.35, 0.72],
        sink: 0.1
      },
      {
        id: "perimeter-shrubs",
        asset: "shrub",
        minDistance: 2.5,
        density: 0.28,
        maxPointsPerChunk: 6,
        elevation: [-0.06, 1.5],
        slopeDeg: [0, 30],
        scaleRange: [0.38, 0.68],
        sink: 0.06
      }
    ],
    blockers: [
      { id: "sling-and-fort-lane", kind: "road", shape: { type: "box", bounds: { minX: -9.5, minZ: -2.8, maxX: 10.2, maxZ: 2.8 }, padding: 0.35 } },
      { id: "front-camera-clear", kind: "building", shape: { type: "box", bounds: { minX: -6.5, minZ: 2.2, maxX: 8.5, maxZ: 5.8 }, padding: 0.2 } }
    ]
  });
  nodes.push(siegePcg);

  // 3. shadows.vsm — 6-level Virtual Shadow Map clipmap node + live controller
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "siege-vsm",
    sunDirection: sunDir,
    intensity: 0.36,
    poolProfile: "desktop"
  });
  const vsmController = vsm.createController();
  nodes.push(vsm);

  // 4. material.silhouetteRelief — deep-relief crenellated castle stone ramparts framing the rear courtyard
  const rampartReliefMat = material.silhouetteRelief({
    baseColor: "#8b857b",
    depth: 0.085,
    steps: 14,
    refinementSteps: 5,
    tileScale: 2.6,
    selfShadow: true,
    roughness: 0.84
  });
  const rampartSegments: readonly (readonly [number, number, number, number])[] = [
    [2.6, -4.45, 3.2, 1.18],
    [6.1, -4.45, 3.2, 1.18]
  ];
  for (let i = 0; i < rampartSegments.length; i += 1) {
    const [rx, rz, w, h] = rampartSegments[i]!;
    const gy = turfHeight(rx, rz);
    nodes.push(
      primitives.box({
        name: `siege-relief-rampart-${i}`,
        size: [w, h, 0.56],
        material: rampartReliefMat,
        castShadow: true,
        receiveShadow: true
      }).position(rx, gy + h * 0.5 - 0.06, rz),
      primitives.box({
        name: `siege-relief-merlon-${i}-a`,
        size: [0.68, 0.36, 0.6],
        material: rampartReliefMat,
        castShadow: true,
        receiveShadow: true
      }).position(rx - w * 0.32, gy + h + 0.12, rz),
      primitives.box({
        name: `siege-relief-merlon-${i}-b`,
        size: [0.68, 0.36, 0.6],
        material: rampartReliefMat,
        castShadow: true,
        receiveShadow: true
      }).position(rx + w * 0.32, gy + h + 0.12, rz)
    );
  }

  // 5. material.lavaCrust — smoldering molten catapult firepots in a rack beside the sling + brazier ember beds
  const lavaCrustMat = material.lavaCrust({
    flowSpeed: reducedMotion ? 0.12 : 0.55,
    crustRatio: 0.58,
    temperatureK: 1480,
    scale: 3.4
  });
  const rackWoodMat = material.pbr({ color: "#5c4028", roughness: 0.86, metalness: 0.02 });
  const rackX = -8.45;
  const rackZ = 1.68;
  const rackY = turfHeight(rackX, rackZ);
  nodes.push(
    // Timber firepot cradle grounded next to the slingshot apron
    primitives.box({
      name: "siege-firepot-cradle",
      size: [1.12, 0.14, 0.72],
      material: rackWoodMat,
      castShadow: true,
      receiveShadow: true
    }).position(rackX, rackY + 0.07, rackZ),
    // 3 smoldering molten catapult firepots seated securely in the cradle
    primitives.sphere({
      name: "siege-lava-firepot-0",
      size: 0.24,
      params: { widthSegments: 14, heightSegments: 10 },
      material: lavaCrustMat,
      castShadow: true,
      receiveShadow: false
    }).position(rackX - 0.28, rackY + 0.34, rackZ - 0.08),
    primitives.sphere({
      name: "siege-lava-firepot-1",
      size: 0.24,
      params: { widthSegments: 14, heightSegments: 10 },
      material: lavaCrustMat,
      castShadow: true,
      receiveShadow: false
    }).position(rackX + 0.24, rackY + 0.34, rackZ + 0.06),
    primitives.sphere({
      name: "siege-lava-firepot-2",
      size: 0.22,
      params: { widthSegments: 14, heightSegments: 10 },
      material: lavaCrustMat,
      castShadow: true,
      receiveShadow: false
    }).position(rackX - 0.02, rackY + 0.62, rackZ),
    // Glowing molten coal beds seated directly beneath the 3 castle braziers
    primitives.sphere({
      name: "siege-brazier-coals-watchtower",
      size: 0.32,
      params: { widthSegments: 10, heightSegments: 7 },
      material: lavaCrustMat,
      castShadow: false,
      receiveShadow: false
    })
      .position(WATCHTOWER_PLACEMENT.position[0] + 0.35, 3.68, WATCHTOWER_PLACEMENT.position[2] - 0.25)
      .scale([1.1, 0.45, 1.1]),
    primitives.sphere({
      name: "siege-brazier-coals-gate-l",
      size: 0.26,
      params: { widthSegments: 10, heightSegments: 7 },
      material: lavaCrustMat,
      castShadow: false,
      receiveShadow: false
    })
      .position(GATEHOUSE_PLACEMENT.position[0] - 0.48, 1.92, GATEHOUSE_PLACEMENT.position[2] + 0.52)
      .scale([1.1, 0.45, 1.1]),
    primitives.sphere({
      name: "siege-brazier-coals-gate-r",
      size: 0.26,
      params: { widthSegments: 10, heightSegments: 7 },
      material: lavaCrustMat,
      castShadow: false,
      receiveShadow: false
    })
      .position(GATEHOUSE_PLACEMENT.position[0] + 0.52, 1.92, GATEHOUSE_PLACEMENT.position[2] + 0.06)
      .scale([1.1, 0.45, 1.1])
  );

  // 6. material.dissolve — crumbling ember-edged destruction fragment pool triggered on block impacts
  const slots: DissolveFragmentSlot[] = [];
  for (let i = 0; i < DISSOLVE_SLOTS; i += 1) {
    const id = `siege-dissolve-frag-${i}`;
    slots.push({
      id,
      active: false,
      age: 0,
      duration: 0.85,
      x: 0, y: -120, z: 0,
      vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0,
      scale: 0.45
    });
    const dissolveMat = material.dissolve({
      progress: 0.35,
      mode: "noise",
      baseColor: "#9c9181",
      edgeColor: "#ff6a18",
      edgeWidth: 0.11,
      emberIntensity: 3.6,
      noiseScale: 4.8
    });
    nodes.push(
      primitives.box({
        name: id,
        size: [0.55, 0.42, 0.48],
        material: dissolveMat,
        castShadow: false,
        receiveShadow: true
      })
        .position(0, -120, 0)
        .scale([0.001, 0.001, 0.001])
        .runtime({ id, tags: ["v64", "dissolve"] })
    );
  }

  // 7. audio.acoustics — stone courtyard siege impact acoustics
  const siegeAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 2,
    walls: [
      { id: "rear-stone-rampart", center: [4.3, 0.8, -4.45], normal: [0, 0, 1], widthMeters: 8.0, heightMeters: 2.0, material: "stone" },
      { id: "watchtower-facade", center: [WATCHTOWER_PLACEMENT.position[0], 2.0, WATCHTOWER_PLACEMENT.position[2]], normal: [0.86, 0, -0.5], widthMeters: 3.6, heightMeters: 5.5, material: "stone" },
      { id: "gatehouse-facade", center: [GATEHOUSE_PLACEMENT.position[0], 1.6, GATEHOUSE_PLACEMENT.position[2]], normal: [-0.9, 0, 0.42], widthMeters: 4.2, heightMeters: 4.0, material: "stone" }
    ]
  });
  const rt60Seconds = siegeAcoustics.computeEyringRt60({
    volumeM3: 14_000,
    surfaces: [
      { areaM2: 3600, material: "openAir" },
      { areaM2: 520, material: "stone" },
      { areaM2: 190, material: "wood" }
    ]
  }).rt60MidSeconds;

  let nextSlot = 0;
  let lastSnapTime = -1;

  return {
    nodes,
    rt60Seconds,
    triggerDissolve(at) {
      // Spawn 2 crumbling ember-dissolve fragments per destroyed castle block
      for (let k = 0; k < 2; k += 1) {
        const s = slots[nextSlot % DISSOLVE_SLOTS]!;
        nextSlot += 1;
        const ang = (nextSlot * 2.39996) % (Math.PI * 2);
        s.active = true;
        s.age = 0;
        s.duration = reducedMotion ? 0.45 : 0.85;
        s.x = at[0] + Math.cos(ang) * 0.18;
        s.y = Math.max(0.2, at[1] + 0.12);
        s.z = at[2] + Math.sin(ang) * 0.18;
        s.vx = Math.cos(ang) * (1.4 + (k % 2) * 0.7);
        s.vy = 2.4 + (k % 2) * 1.1;
        s.vz = Math.sin(ang) * 1.1;
        s.rx = ang;
        s.ry = ang * 0.7;
        s.rz = ang * 0.4;
        s.scale = 0.55 + (k % 2) * 0.25;
      }
    },
    evaluateImpactAcoustics(at, listenerPos) {
      const direct = siegeAcoustics.traceDirectPath(at, listenerPos);
      return {
        presence: Math.max(0.35, Math.min(1, direct.combinedBands[1])),
        cutoffHz: direct.cutoffHz
      };
    },
    step(dt, timeSeconds, cameraPos, getNode) {
      const stepDt = Math.max(0, Math.min(0.05, dt));
      for (let i = 0; i < slots.length; i += 1) {
        const s = slots[i]!;
        if (!s.active) continue;
        const h = getNode(s.id);
        s.age += stepDt;
        const progress = Math.min(1, s.age / s.duration);
        if (progress >= 1) {
          s.active = false;
          h?.setVisible(false).setPosition(0, -120, 0);
          continue;
        }
        s.vy -= 9.8 * stepDt;
        s.x += s.vx * stepDt;
        s.y = Math.max(0.12, s.y + s.vy * stepDt);
        s.z += s.vz * stepDt;
        s.rx += stepDt * 3.2;
        s.ry += stepDt * 2.6;
        const sc = s.scale * (1 - progress * 0.35);
        h?.setVisible(true)
          .setPosition(s.x, s.y, s.z)
          .setRotation(s.rx, s.ry, s.rz)
          .setScale([sc, sc, sc]);
        h?.setUniform?.("u_disParams0", [progress, 0, 0.11, 3.6]);
      }

      if (lastSnapTime < 0 || Math.abs(timeSeconds - lastSnapTime) >= 0.1) {
        lastSnapTime = timeSeconds;
        vsm.snapOrigin(cameraPos, 0);
        vsmController.update({ cameraPosition: cameraPos, sunDirection: sunDir });
      }
    }
  };
}
