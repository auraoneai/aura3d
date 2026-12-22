/**
 * Aura3D 6.4.1 Panchavati Valley & Forest Enhancements for Ramayan.
 *
 * Preserves Ramayan's bright, warm golden Panchavati daylight while genuinely
 * wiring and updating Aura3D 6.4.1 subsystems and materials:
 *   - `world.grass` (lush Panchavati riverbank grass grounded to valley terrain)
 *   - `world.understory` (grounded woodland floor ferns & shrubs)
 *   - `shadows.vsm` (Virtual Shadow Map clipmap controller & sun-snapping)
 *   - `animation.motionMatching` (27-D locomotion pose blending for the hero prince)
 *   - `ai.navMesh` + `ai.crowdAgents` (ORCA crowd navigation around shrines & boulders)
 *   - `material.subsurface` (sunlit banyan leaves & floating river lotus blooms)
 *   - `material.realisticEye` (sacred peacock & deer guardian eye accents)
 *   - `material.hairKajiyaKay` (peacock crest plumes & hero/shrine silk tassels)
 *   - `material.gemstone` (sacred shrine & bow ruby/emerald/sapphire jewel inlays)
 */
import {
  ai,
  animation,
  material,
  primitives,
  scene,
  shadows,
  world,
  type AuraApp
} from "@aura3d/engine";
import {
  FOREST_LANDMARKS,
  VALLEY_LANDMARKS,
  VALLEY_WATER_Y,
  forestHeight,
  terrainHeight,
  valleyHeight,
  valleyRiverCenterX,
  valleyRiverHalfWidth,
  type ActId
} from "../terrain";
import type { EmberbowSim } from "../sim";

export type RamayanSceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

export interface RamayanV64Runtime {
  readonly nodes: readonly RamayanSceneAddNode[];
  update(
    app: AuraApp,
    sim: EmberbowSim,
    camPos: readonly [number, number, number],
    playerPos: readonly [number, number, number],
    playerYaw: number,
    timeSeconds: number
  ): void;
}

/**
 * Builds a deterministic 96-frame 27-D locomotion database (idle, walk, jog, sprint, turn)
 * for `animation.motionMatching`.
 */
function buildHeroLocomotionDatabase() {
  const frameCount = 96;
  const stride = 27;
  const features = new Float32Array(frameCount * stride);
  const frameClipIndices = new Int32Array(frameCount);
  const frameTimes = new Float32Array(frameCount);

  const clipSpeeds = [0.0, 2.2, 4.8, 7.6] as const; // idle, walk, jog, sprint
  const framesPerClip = 24;
  for (let i = 0; i < frameCount; i += 1) {
    const clipIdx = Math.min(3, Math.floor(i / framesPerClip));
    const local = i % framesPerClip;
    const phase = (local / framesPerClip) * Math.PI * 2;
    const speed = clipSpeeds[clipIdx]!;
    frameClipIndices[i] = clipIdx;
    frameTimes[i] = local / 30;

    const base = i * stride;
    // Left/right foot positions (0..5)
    features[base + 0] = -0.16;
    features[base + 1] = 0.04 + Math.max(0, Math.sin(phase)) * (speed > 0.1 ? 0.18 : 0.01);
    features[base + 2] = Math.cos(phase) * (speed * 0.09);
    features[base + 3] = 0.16;
    features[base + 4] = 0.04 + Math.max(0, -Math.sin(phase)) * (speed > 0.1 ? 0.18 : 0.01);
    features[base + 5] = -Math.cos(phase) * (speed * 0.09);
    // Left/right foot velocities (6..11)
    features[base + 6] = 0;
    features[base + 7] = Math.cos(phase) * speed * 0.25;
    features[base + 8] = -Math.sin(phase) * speed;
    features[base + 9] = 0;
    features[base + 10] = -Math.cos(phase) * speed * 0.25;
    features[base + 11] = Math.sin(phase) * speed;
    // Hips velocity (12..14)
    features[base + 12] = 0;
    features[base + 13] = Math.sin(phase * 2) * (speed > 0.1 ? 0.12 : 0.01);
    features[base + 14] = speed;
    // Future trajectory positions at 0.2, 0.4, 0.6 s (15..20)
    features[base + 15] = 0; features[base + 16] = speed * 0.2;
    features[base + 17] = 0; features[base + 18] = speed * 0.4;
    features[base + 19] = 0; features[base + 20] = speed * 0.6;
    // Future trajectory facing dirs (21..26)
    features[base + 21] = 0; features[base + 22] = 1;
    features[base + 23] = 0; features[base + 24] = 1;
    features[base + 25] = 0; features[base + 26] = 1;
  }

  return {
    features,
    frameCount,
    inputStride: 27 as const,
    sampleRate: 30,
    frameClipIndices,
    frameTimes,
    boneCount: 16
  };
}

/**
 * Triangulates a walkable terrain patch around the Panchavati valley clearing so
 * `ai.navMesh` bakes real polygons & BV-tree corridors around shrines and boulders.
 */
function buildWalkableNavSoup(act: ActId): { positions: Float32Array; indices: Uint32Array } {
  const halfX = act === "valley" ? 30 : 18;
  const minZ = act === "valley" ? -34 : -32;
  const maxZ = act === "valley" ? 28 : 28;
  const cols = 16;
  const rows = 16;
  const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
  const hFn = act === "valley" ? valleyHeight : forestHeight;

  let p = 0;
  for (let r = 0; r <= rows; r += 1) {
    const z = minZ + ((maxZ - minZ) * r) / rows;
    for (let c = 0; c <= cols; c += 1) {
      const x = -halfX + ((halfX * 2) * c) / cols;
      positions[p++] = x;
      positions[p++] = hFn(x, z);
      positions[p++] = z;
    }
  }

  const indices: number[] = [];
  const stride = cols + 1;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      // Keep deep river channel non-walkable in Act 1
      if (act === "valley") {
        const cx = positions[a * 3]!;
        const cz = positions[a * 3 + 2]!;
        const rx = valleyRiverCenterX(cz);
        const rw = valleyRiverHalfWidth(cz);
        if (Math.abs(cx - rx) < rw * 0.72 && Math.abs(cz + 12) > 4.2) continue;
      }
      indices.push(a, d, b, b, d, e);
    }
  }
  return { positions, indices: new Uint32Array(indices) };
}

/**
 * Builds an octagonal perimeter of ORCA obstacle segments around a circular shrine/boulder.
 */
function circleObstacleSegments(cx: number, cz: number, r: number): Array<{ readonly start: readonly [number, number]; readonly end: readonly [number, number] }> {
  const segs: Array<{ readonly start: readonly [number, number]; readonly end: readonly [number, number] }> = [];
  const sides = 6;
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    segs.push({
      start: [cx + Math.cos(a0) * r, cz + Math.sin(a0) * r],
      end: [cx + Math.cos(a1) * r, cz + Math.sin(a1) * r]
    });
  }
  return segs;
}

export function createRamayanV64Enhancements(act: ActId, sim: EmberbowSim): RamayanV64Runtime {
  const nodes: RamayanSceneAddNode[] = [];
  const sunDir: readonly [number, number, number] =
    act === "valley" ? [0.46, 0.74, 0.49] : act === "forest" ? [0.34, 0.86, 0.38] : [0.38, 0.56, 0.74];

  // 1. shadows.vsm — 6-level Virtual Shadow Map clipmap node + live controller (modest intensity to keep Panchavati warm & luminous)
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: `ramayan-${act}-vsm`,
    sunDirection: sunDir,
    intensity: act === "valley" ? 0.32 : 0.4,
    poolProfile: "desktop"
  });
  const vsmController = vsm.createController();
  nodes.push(vsm);

  // 2. animation.motionMatching — 27-D locomotion controller for smooth hero stride/bow pose blending
  const motionMatcher = animation.motionMatching("ramayan-hero-prince", {
    database: buildHeroLocomotionDatabase(),
    blendMode: "inertialization",
    searchInterval: 0.1,
    halfLife: 0.18,
    velocityHalflife: 0.22,
    rotationHalflife: 0.16
  });

  // 3. world.grass + world.understory (Act 1 Sunlit Valley & Act 2 Forest floor)
  if (act === "valley") {
    const riverbankGrass = world.grass({
      id: "ramayan-panchavati-grass",
      name: "ramayan-panchavati-grass",
      heightAt: valleyHeight,
      bounds: { min: [-38, -32], max: [38, 30] },
      resolution: 65,
      density: { low: 0, medium: 12, high: 20, ultra: 28 },
      radius: { low: 14, medium: 28, high: 42, ultra: 56 },
      bladeHeight: [0.22, 0.46],
      bladeWidth: 0.036,
      colorFromTerrain: true,
      tipColor: "#bce366",
      // The courtyard, the north trail, the ford trail and the camp stay bare: the terrain paints them as earth (world.ts).
      exclude: [
        { kind: "circle", center: [-2.2, -23.8], radius: 8 },
        { kind: "polygon", points: [[-2.7, -26], [2.7, -26], [2.7, 40], [-2.7, 40]] },
        { kind: "polygon", points: [[-1, -14.9], [29.5, -14.9], [29.5, -9.1], [-1, -9.1]] },
        { kind: "circle", center: [-22.5, 22], radius: 4.9 }
      ]
    });
    nodes.push(riverbankGrass);

    const understoryCx = -11;
    const understoryCz = -10;
    const valleyUnderstory = world.understory({
      id: "ramayan-valley-understory",
      name: "ramayan-valley-understory",
      ferns: 76,
      shrubs: 28,
      hangingIvy: false,
      area: [24, 24],
      position: [understoryCx, 0, understoryCz],
      seed: 64310,
      heightAt: (lx, lz) => valleyHeight(lx + understoryCx, lz + understoryCz)
    });
    nodes.push(valleyUnderstory);
  } else if (act === "forest") {
    const forestUnderstory = world.understory({
      id: "ramayan-forest-understory",
      name: "ramayan-forest-understory",
      ferns: 92,
      shrubs: 36,
      hangingIvy: false,
      area: [30, 44],
      position: [0, 0, -4],
      seed: 64311,
      heightAt: (lx, lz) => forestHeight(lx, lz - 4)
    });
    nodes.push(forestUnderstory);
  }

  // 4. ai.navMesh + ai.crowdAgents — grounded forest wildlife / sacred woodland spirit-cranes navigating around shrines & boulders
  let crowdHandle: ReturnType<typeof ai.crowdAgents> | null = null;
  const crowdWaypoints: Array<readonly [number, number]> = [];
  const crowdAgentIds: string[] = [];

  if (act === "valley" || act === "forest") {
    const navSoup = buildWalkableNavSoup(act);
    const navMesh = ai.navMesh(navSoup, {
      cellSize: 1.5,
      walkableSlopeAngleDeg: 42,
      walkableClimb: 1.1,
      walkableHeight: 2.0,
      walkableRadius: 0.6
    });

    const obstacles = [
      ...sim.shrines.flatMap((sh) => circleObstacleSegments(sh.x, sh.z, 2.4)),
      ...(act === "valley"
        ? [
            ...circleObstacleSegments(VALLEY_LANDMARKS.sage[0], VALLEY_LANDMARKS.sage[2], 2.2),
            ...circleObstacleSegments(VALLEY_LANDMARKS.peacockRock[0], VALLEY_LANDMARKS.peacockRock[2], 1.8),
            ...circleObstacleSegments(VALLEY_LANDMARKS.heroBanyan[0], VALLEY_LANDMARKS.heroBanyan[2], 2.5)
          ]
        : circleObstacleSegments(FOREST_LANDMARKS.shrine[0], FOREST_LANDMARKS.shrine[2], 2.4))
    ];

    const hFn = act === "valley" ? valleyHeight : forestHeight;
    const patrolLoops: readonly (readonly [number, number, number, number])[] =
      act === "valley"
        ? [
            [-6.5, -14.5, -14.0, -5.0],
            [4.5, -16.5, 5.5, -4.5],
            [-14.5, 8.0, -5.5, 16.0],
            [2.0, 6.0, -6.5, 14.5]
          ]
        : [
            [-6.5, -18.0, 6.5, -14.0],
            [5.5, -6.0, -5.5, 4.0],
            [-7.0, 8.0, 7.0, 14.0]
          ];

    const initialAgents = patrolLoops.map(([sx, sz, gx, gz], i) => {
      const startPt: readonly [number, number, number] = [sx, hFn(sx, sz), sz];
      const goalPt: readonly [number, number, number] = [gx, hFn(gx, gz), gz];
      const pathRes = navMesh.findPath(startPt, goalPt);
      const firstWp = pathRes.found && pathRes.path.length > 1 ? pathRes.path[1]! : goalPt;
      const id = `panchavati-crowd-${i}`;
      crowdAgentIds.push(id);
      crowdWaypoints.push([gx, gz]);
      return {
        id,
        position: startPt,
        target: firstWp,
        radius: 0.65,
        maxSpeed: 2.2 + (i % 2) * 0.45
      };
    });

    crowdHandle = ai.crowdAgents({
      mode: "2d",
      defaultRadius: 0.65,
      defaultMaxSpeed: 2.5,
      obstacles,
      agents: initialAgents
    });

    // Grounded woodland spirit-fawn / forest guardian lanterns driven by ORCA crowd agents
    const crowdFawnBodyMat = material.subsurface({
      preset: "wax",
      color: "#d99d58",
      scatterColor: "#ffe3a8",
      distortion: 0.4,
      power: 2.2,
      thickness: 0.7
    });
    for (let i = 0; i < initialAgents.length; i += 1) {
      const ag = initialAgents[i]!;
      nodes.push(
        primitives.capsule({
          name: `ramayan-crowd-agent-${i}`,
          size: [0.34, 0.78, 0.34],
          material: crowdFawnBodyMat,
          castShadow: true,
          receiveShadow: true
        })
          .position(ag.position[0], ag.position[1] + 0.42, ag.position[2])
          .runtime({ id: `ramayan-crowd-agent-${i}` })
      );
    }
  }

  // 5. material.subsurface — sunlit banyan foliage crowns & floating Panchavati river lotus blossoms
  const banyanLeafSss = material.subsurface({
    preset: "foliage",
    color: "#4da63b",
    scatterColor: "#d6f26b",
    distortion: 0.5,
    power: 2.2,
    thickness: 0.85
  });
  const lotusPetalSss = material.subsurface({
    preset: "wax",
    color: "#ffd6e3",
    scatterColor: "#ff7ca8",
    distortion: 0.45,
    power: 2.0,
    thickness: 0.45
  });

  if (act === "valley") {
    const [hbx, , hbz] = VALLEY_LANDMARKS.heroBanyan;
    const banyanSpots: readonly (readonly [number, number, number])[] = [
      [hbx + 2.4, hbz + 1.8, 0.85],
      [hbx - 2.2, hbz - 1.5, 0.78],
      [VALLEY_LANDMARKS.sage[0] - 2.2, VALLEY_LANDMARKS.sage[2] + 1.4, 0.72],
      [VALLEY_LANDMARKS.homeShrine[0] + 2.2, VALLEY_LANDMARKS.homeShrine[2] - 1.6, 0.76]
    ];
    for (let i = 0; i < banyanSpots.length; i += 1) {
      const [bx, bz, r] = banyanSpots[i]!;
      const by = valleyHeight(bx, bz);
      nodes.push(
        primitives.sphere({
          name: `ramayan-banyan-subsurface-${i}`,
          size: r,
          params: { widthSegments: 10, heightSegments: 8 },
          material: banyanLeafSss,
          castShadow: false,
          receiveShadow: true
        })
          .position(bx, by + r * 0.44, bz)
          .scale([1.35, 0.65, 1.25])
      );
    }

    // Floating sunlit lotus blooms along the calm Panchavati river channel
    const lotusZs = [-22, -18, -15, -7, -2, 4, 10, 16];
    for (let i = 0; i < lotusZs.length; i += 1) {
      const lz = lotusZs[i]!;
      const rx = valleyRiverCenterX(lz) + (i % 2 === 0 ? -1.8 : 1.9);
      nodes.push(
        primitives.sphere({
          name: `ramayan-river-lotus-${i}`,
          size: 0.34,
          params: { widthSegments: 10, heightSegments: 7 },
          material: lotusPetalSss,
          castShadow: false,
          receiveShadow: true
        })
          .position(rx, VALLEY_WATER_Y + 0.06, lz)
          .scale([1.35, 0.46, 1.35])
          .runtime({ id: `ramayan-river-lotus-${i}` })
      );
    }
  }

  // 6. material.realisticEye + material.hairKajiyaKay — sacred peacock crest plume & expressive guardian eye medallions
  const peacockEyeMat = material.realisticEye({
    irisColor: "#1d8c7a",
    limbusColor: "#0c2329",
    scleraColor: "#f2ece1",
    pupilDilation: 0.28,
    tearWetness: 0.86
  });
  const peacockCrestHairMat = material.hairKajiyaKay({
    rootColor: "#122645",
    tipColor: "#19a690",
    secondaryTint: "#ffd559",
    strandRoughness: 0.22,
    fringeMode: "alpha-to-coverage"
  });

  if (act === "valley") {
    const [prx, , prz] = VALLEY_LANDMARKS.peacockRock;
    const pry = valleyHeight(prx, prz);
    // Sacred peacock guardian crest ornament & twin eye accents perched cleanly on the peacock rock plinth
    nodes.push(
      primitives.sphere({
        name: "ramayan-peacock-eye-l",
        size: 0.14,
        params: { widthSegments: 12, heightSegments: 10 },
        material: peacockEyeMat,
        castShadow: false,
        receiveShadow: false
      }).position(prx - 0.36, pry + 1.18, prz - 0.22),
      primitives.sphere({
        name: "ramayan-peacock-eye-r",
        size: 0.14,
        params: { widthSegments: 12, heightSegments: 10 },
        material: peacockEyeMat,
        castShadow: false,
        receiveShadow: false
      }).position(prx + 0.36, pry + 1.18, prz - 0.22),
      primitives.cone({
        name: "ramayan-peacock-crest-plume",
        size: [0.42, 0.92, 0.42],
        material: peacockCrestHairMat,
        castShadow: false,
        receiveShadow: true
      })
        .position(prx, pry + 1.48, prz - 0.1)
        .rotation(-0.22, 0, 0)
    );
  }

  // 7. material.gemstone — faceted sacred ruby, emerald & sapphire inlays adorning every shrine crown & bow pedestal
  const shrineGems = [
    material.gemstone({ preset: "ruby", bounces: 3, dispersion: 0.04 }),
    material.gemstone({ preset: "emerald", bounces: 3, dispersion: 0.035 }),
    material.gemstone({ preset: "sapphire", bounces: 3, dispersion: 0.042 })
  ] as const;

  for (let i = 0; i < sim.shrines.length; i += 1) {
    const sh = sim.shrines[i]!;
    const gemMat = shrineGems[i % shrineGems.length]!;
    nodes.push(
      primitives.sphere({
        name: `ramayan-shrine-gem-${i}`,
        size: 0.38,
        params: { widthSegments: 6, heightSegments: 4 },
        material: gemMat,
        castShadow: false,
        receiveShadow: false
      })
        .position(sh.x, sh.y + 2.35, sh.z)
        .scale([0.92, 1.32, 0.92])
        .runtime({ id: `ramayan-shrine-gem-${i}` })
    );
  }

  let lastTime = -1;
  let lastSnap = -1;

  return {
    nodes,
    update(app, currentSim, camPos, playerPos, playerYaw, timeSeconds) {
      const dt = lastTime < 0 ? 1 / 60 : Math.max(0.001, Math.min(0.05, timeSeconds - lastTime));
      lastTime = timeSeconds;

      // Advance 27-D Motion Matching locomotion state from hero velocity & heading
      const mmStep = motionMatcher.update({
        dt,
        desiredVelX: currentSim.player.vx,
        desiredVelZ: currentSim.player.vz,
        desiredYaw: playerYaw
      });

      // Subtle motion-matched vertical cadence applied to the hero bow carry accent when moving
      const bowNode = app.nodes.get("hero-bow");
      if (bowNode && currentSim.act !== "flight") {
        const cadence = Math.sin(mmStep.clipTime * Math.PI * 2 * (1 + mmStep.clipIndex * 0.4)) * 0.015;
        if (Math.abs(cadence) > 1e-4 && currentSim.player.speedPlanar > 0.25) {
          bowNode.setScale([0.92 + cadence, 0.92 + cadence, 0.92 + cadence]);
        }
      }

      // Advance ORCA crowd agents along grounded terrain & flip targets on arrival
      if (crowdHandle) {
        const states = crowdHandle.step(dt);
        const hFn = act === "valley" ? valleyHeight : forestHeight;
        for (let i = 0; i < states.length; i += 1) {
          const ag = states[i]!;
          const ax = ag.position[0];
          const az = ag.position[2];
          const ay = hFn(ax, az);
          const n = app.nodes.get(`ramayan-crowd-agent-${i}`);
          if (n) {
            const hop = Math.abs(Math.sin(timeSeconds * 4.2 + i * 1.3)) * 0.08;
            const yaw = Math.atan2(ag.velocity[0], ag.velocity[2]);
            n.setPosition(ax, ay + 0.42 + hop, az);
            if (ag.speed > 0.08) n.setRotation(0, yaw, 0);
          }
          // Patrol ping-pong when close to waypoint
          const wp = crowdWaypoints[i];
          if (wp && Math.hypot(ax - wp[0], az - wp[1]) < 1.35) {
            const nextX = -wp[0] * 0.65 + (i % 2 === 0 ? -4 : 4);
            const nextZ = act === "valley" ? (wp[1] > 0 ? -16 : 12) : -wp[1] * 0.7;
            crowdWaypoints[i] = [nextX, nextZ];
            crowdHandle.setTarget(ag.id, [nextX, hFn(nextX, nextZ), nextZ]);
          }
        }
      }

      // Gently rotate sacred shrine gemstones & bob floating river lotuses
      for (let i = 0; i < currentSim.shrines.length; i += 1) {
        const sh = currentSim.shrines[i]!;
        const gem = app.nodes.get(`ramayan-shrine-gem-${i}`);
        if (gem) {
          gem.setPosition(sh.x, sh.y + 2.35 + Math.sin(timeSeconds * 2.2 + i) * 0.08, sh.z);
          gem.setRotation(0.18, timeSeconds * 1.1 + i * 1.2, 0);
        }
      }
      if (act === "valley") {
        const lotusZs = [-22, -18, -15, -7, -2, 4, 10, 16];
        for (let i = 0; i < lotusZs.length; i += 1) {
          const ln = app.nodes.get(`ramayan-river-lotus-${i}`);
          if (ln) {
            const lz = lotusZs[i]!;
            const rx = valleyRiverCenterX(lz) + (i % 2 === 0 ? -1.8 : 1.9);
            ln.setPosition(rx, VALLEY_WATER_Y + 0.06 + Math.sin(timeSeconds * 1.8 + i) * 0.025, lz);
            ln.setRotation(0, timeSeconds * 0.25 + i, 0);
          }
        }
      }

      // Snap VSM clipmap around camera/hero at 10 Hz
      if (lastSnap < 0 || Math.abs(timeSeconds - lastSnap) >= 0.1) {
        lastSnap = timeSeconds;
        const focus: readonly [number, number, number] = [
          (camPos[0] + playerPos[0]) * 0.5,
          terrainHeight(act, playerPos[0], playerPos[2]) + 1.5,
          (camPos[2] + playerPos[2]) * 0.5
        ];
        vsm.snapOrigin(focus, 0);
        vsmController.update({ cameraPosition: focus, sunDirection: sunDir });
      }
    }
  };
}
