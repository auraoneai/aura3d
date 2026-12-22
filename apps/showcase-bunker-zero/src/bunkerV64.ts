/**
 * Bunker Zero — Aura3D 6.4.1 Tactical Squad AI, Acoustics, VSM & VFX Material Pack.
 *
 * Strictly environment & tactical systems — ZERO enemy tinting and ZERO projectile alterations:
 * - `ai.navMesh` + `ai.crowdAgents` + `ai.behaviorTree` (baked walkable bunker floor navMesh,
 *   ORCA squad avoidance, and tactical advance / flank / seek-cover / suppress behavior tree)
 * - `shadows.vsm` (6-level directional Virtual Shadow Map clipmap + live controller)
 * - `audio.acoustics` + `audio.reverbZones` (ray-traced concrete corridor echo acoustics +
 *   multi-zone doorway-portal reverb evaluation shaping weapon & footstep audio)
 * - `material.dissolve` (dynamically driven tactical security barrier & kill-echo dissolve)
 * - `material.silhouetteRelief` (deep-parallax reinforced concrete bunker blast panels)
 * - `material.blueprintWireframe` (tactical command-table wireframe display with custom
 *   non-indexed `a_barycentric` attribute geometry — 100% WebGPU + WebGL2 safe)
 */
import {
  ai,
  audio,
  geometry,
  material,
  primitives,
  shadows,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraTransformSpec,
  type AuraVec3
} from "@aura3d/engine";
import { CELL, isSolid, parseFloor, type FloorDef } from "./maps";
import type { Door, Enemy } from "./sim";

/* ========================================================================== */
/* 1. Virtual Shadow Maps (`shadows.vsm`)                                     */
/* ========================================================================== */

type VsmBuilder = ReturnType<typeof shadows.vsm>;
type VsmController = ReturnType<VsmBuilder["createController"]>;

let activeBunkerVsm: {
  readonly builder: VsmBuilder;
  readonly controller: VsmController;
  readonly sunDirection: readonly [number, number, number];
} | null = null;

export function buildBunkerVsmNode(): AuraNodeBuilder<AuraSceneNode> {
  const sunDirection: readonly [number, number, number] = [0.24, 0.93, 0.27];
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "bz-bunker-vsm",
    sunDirection: [sunDirection[0], sunDirection[1], sunDirection[2]],
    intensity: 0.36,
    poolProfile: "desktop"
  });
  activeBunkerVsm = {
    builder: vsm,
    controller: vsm.createController(),
    sunDirection
  };
  return vsm as unknown as AuraNodeBuilder<AuraSceneNode>;
}

export function snapBunkerVsm(cameraPosition: AuraVec3): void {
  if (!activeBunkerVsm) return;
  activeBunkerVsm.builder.snapOrigin(cameraPosition, 0);
  activeBunkerVsm.controller.update({
    cameraPosition: [cameraPosition[0], cameraPosition[1], cameraPosition[2]],
    sunDirection: [
      activeBunkerVsm.sunDirection[0],
      activeBunkerVsm.sunDirection[1],
      activeBunkerVsm.sunDirection[2]
    ]
  });
}

/* ========================================================================== */
/* 2. Tactical Squad AI (`ai.navMesh` + `ai.crowdAgents` + `ai.behaviorTree`) */
/* ========================================================================== */

export type BunkerTactic = "advance" | "flank" | "seek-cover" | "suppress";

interface BtTickPayload {
  enemy: Enemy;
  playerX: number;
  playerZ: number;
  dist: number;
  sees: boolean;
  hpFrac: number;
  attackRange: number;
  chasingCount: number;
  tactic: BunkerTactic;
  targetX: number;
  targetZ: number;
}

export interface BunkerTacticalAI {
  readonly navMesh: ReturnType<typeof ai.navMesh>;
  readonly crowd: ReturnType<typeof ai.crowdAgents>;
  readonly behaviorTree: ReturnType<typeof ai.behaviorTree>;
  readonly navPolyCount: number;
  steerEnemy(
    enemy: Enemy,
    enemies: readonly Enemy[],
    playerX: number,
    playerZ: number,
    sees: boolean,
    attackRange: number,
    maxSpeed: number,
    dt: number
  ): { readonly vx: number; readonly vz: number; readonly tactic: BunkerTactic };
  telemetry(): {
    readonly navPolygons: number;
    readonly crowdAgents: number;
    readonly lastTactic: BunkerTactic;
    readonly activeBtNodes: readonly string[];
  };
}

export function createBunkerTacticalAI(def: FloorDef): BunkerTacticalAI {
  const { w, h, at } = parseFloor(def);
  const walkable = (cx: number, cz: number): boolean => {
    const ch = at(cx, cz);
    return !isSolid(ch) && ch !== "o";
  };

  // Build clean walkable floor triangle soup excluding solid walls & structural pillars
  const posList: number[] = [];
  const idxList: number[] = [];
  const obstacles: { readonly start: readonly [number, number]; readonly end: readonly [number, number] }[] = [];

  for (let cz = 0; cz < h; cz += 1) {
    for (let cx = 0; cx < w; cx += 1) {
      if (!walkable(cx, cz)) continue;
      const x0 = cx * CELL;
      const z0 = cz * CELL;
      const x1 = x0 + CELL;
      const z1 = z0 + CELL;
      const base = posList.length / 3;
      posList.push(x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1);
      idxList.push(base, base + 2, base + 1, base, base + 3, base + 2);

      // Add ORCA wall obstacle boundary segments on adjacent solid cells
      if (!walkable(cx, cz - 1)) obstacles.push({ start: [x0, z0], end: [x1, z0] });
      if (!walkable(cx, cz + 1)) obstacles.push({ start: [x1, z1], end: [x0, z1] });
      if (!walkable(cx - 1, cz)) obstacles.push({ start: [x0, z1], end: [x0, z0] });
      if (!walkable(cx + 1, cz)) obstacles.push({ start: [x1, z0], end: [x1, z1] });
    }
  }

  const navMesh = ai.navMesh(
    { positions: new Float32Array(posList), indices: new Uint32Array(idxList) },
    { cellSize: 0.75, walkableRadius: 0.45, walkableClimb: 0.4, walkableHeight: 1.8 }
  );

  const crowd = ai.crowdAgents({
    mode: "2d",
    cellSize: 3.0,
    defaultRadius: 0.42,
    defaultMaxSpeed: 3.4,
    defaultNeighborDist: 4.5,
    defaultTimeHorizon: 1.2,
    defaultTimeHorizonObst: 0.6,
    obstacles
  });

  // Compiled squad tactical Behavior Tree: suppress -> seek-cover -> flank -> advance
  const behaviorTree = ai.behaviorTree(
    {
      kind: "selector",
      name: "squad-tactics-root",
      children: [
        {
          kind: "sequence",
          name: "suppress-branch",
          children: [
            {
              kind: "condition",
              name: "in-suppress-band",
              check: (ctx) => {
                const d = ctx.data as BtTickPayload | undefined;
                return Boolean(d && d.sees && d.dist <= d.attackRange * 0.78 && d.hpFrac >= 0.35);
              }
            },
            {
              kind: "action",
              name: "hold-and-suppress",
              run: (ctx) => {
                const d = ctx.data as BtTickPayload | undefined;
                if (!d) return "failure";
                d.tactic = "suppress";
                // Strafe slightly perpendicular to line of fire to maintain fire discipline
                const dx = d.playerX - d.enemy.x;
                const dz = d.playerZ - d.enemy.z;
                const inv = 1 / Math.max(0.01, Math.hypot(dx, dz));
                const sign = (d.enemy.sx + d.enemy.sz) % 2 === 0 ? 1 : -1;
                d.targetX = d.enemy.x + -dz * inv * 0.85 * sign;
                d.targetZ = d.enemy.z + dx * inv * 0.85 * sign;
                ctx.blackboard.set("lastTactic", "suppress");
                return "success";
              }
            }
          ]
        },
        {
          kind: "sequence",
          name: "seek-cover-branch",
          children: [
            {
              kind: "condition",
              name: "low-health-or-pain",
              check: (ctx) => {
                const d = ctx.data as BtTickPayload | undefined;
                return Boolean(d && d.hpFrac < 0.38 && d.dist < d.attackRange * 0.9);
              }
            },
            {
              kind: "action",
              name: "evasive-cover-sidestep",
              run: (ctx) => {
                const d = ctx.data as BtTickPayload | undefined;
                if (!d) return "failure";
                d.tactic = "seek-cover";
                const dx = d.enemy.x - d.playerX;
                const dz = d.enemy.z - d.playerZ;
                const inv = 1 / Math.max(0.01, Math.hypot(dx, dz));
                const side = (d.enemy.sx % 2 === 0 ? 1 : -1);
                d.targetX = d.enemy.x + (dx * 0.55 - dz * 0.85 * side) * inv * 2.2;
                d.targetZ = d.enemy.z + (dz * 0.55 + dx * 0.85 * side) * inv * 2.2;
                ctx.blackboard.set("lastTactic", "seek-cover");
                return "success";
              }
            }
          ]
        },
        {
          kind: "sequence",
          name: "flank-branch",
          children: [
            {
              kind: "condition",
              name: "squad-flank-opportunity",
              check: (ctx) => {
                const d = ctx.data as BtTickPayload | undefined;
                return Boolean(d && d.chasingCount >= 2 && d.dist > 3.0 && d.dist < 12.0 && (d.enemy.sx + d.enemy.sz) % 2 === 1);
              }
            },
            {
              kind: "action",
              name: "flank-around-player",
              run: (ctx) => {
                const d = ctx.data as BtTickPayload | undefined;
                if (!d) return "failure";
                d.tactic = "flank";
                const dx = d.playerX - d.enemy.x;
                const dz = d.playerZ - d.enemy.z;
                const inv = 1 / Math.max(0.01, Math.hypot(dx, dz));
                const side = d.enemy.sx % 2 === 0 ? 1 : -1;
                d.targetX = d.playerX - dz * inv * 2.1 * side;
                d.targetZ = d.playerZ + dx * inv * 2.1 * side;
                ctx.blackboard.set("lastTactic", "flank");
                return "success";
              }
            }
          ]
        },
        {
          kind: "action",
          name: "advance-via-navmesh",
          run: (ctx) => {
            const d = ctx.data as BtTickPayload | undefined;
            if (!d) return "failure";
            d.tactic = "advance";
            d.targetX = d.playerX;
            d.targetZ = d.playerZ;
            ctx.blackboard.set("lastTactic", "advance");
            return "success";
          }
        }
      ]
    },
    { blackboard: { lastTactic: "advance" } }
  );

  const registered = new Set<string>();
  const pathCache = new Map<string, { nextX: number; nextZ: number; cooldown: number }>();
  let lastTactic: BunkerTactic = "advance";
  let lastCrowdStepStamp = -1;
  let simClock = 0;

  return {
    navMesh,
    crowd,
    behaviorTree,
    navPolyCount: navMesh.data.polygons.length,

    steerEnemy(enemy, enemies, playerX, playerZ, sees, attackRange, maxSpeed, dt) {
      simClock += dt;
      // Sync live enemy registry into ORCA crowd simulator
      let chasingCount = 0;
      for (const other of enemies) {
        if (other.state === "dead") {
          if (registered.has(other.id)) {
            crowd.removeAgent(other.id);
            registered.delete(other.id);
          }
          continue;
        }
        if (other.state === "chase" || other.state === "attack") chasingCount += 1;
        if (!registered.has(other.id)) {
          crowd.addAgent({
            id: other.id,
            position: [other.x, 0, other.z],
            radius: other.kind === "boss" ? 0.62 : 0.38,
            maxSpeed: Math.max(1.0, maxSpeed)
          });
          registered.add(other.id);
        }
      }

      const maxHp = enemy.kind === "boss" ? 480 : enemy.kind === "gunner" ? 70 : enemy.kind === "dog" ? 18 : 26;
      const dist = Math.hypot(playerX - enemy.x, playerZ - enemy.z);
      const payload: BtTickPayload = {
        enemy,
        playerX,
        playerZ,
        dist,
        sees,
        hpFrac: Math.max(0, Math.min(1, enemy.hp / maxHp)),
        attackRange,
        chasingCount,
        tactic: "advance",
        targetX: playerX,
        targetZ: playerZ
      };
      behaviorTree.tick(Math.max(1 / 240, dt), payload);
      lastTactic = payload.tactic;

      // Resolve NavMesh corridor waypoint (throttled per enemy for crisp 60fps perf)
      let cached = pathCache.get(enemy.id);
      if (!cached) {
        cached = { nextX: payload.targetX, nextZ: payload.targetZ, cooldown: 0 };
        pathCache.set(enemy.id, cached);
      }
      cached.cooldown -= dt;
      if (cached.cooldown <= 0) {
        cached.cooldown = 0.28;
        const result = navMesh.findPath([enemy.x, 0, enemy.z], [payload.targetX, 0, payload.targetZ]);
        if (result.found && result.path.length >= 2) {
          const wp = result.path[1]!;
          cached.nextX = wp[0];
          cached.nextZ = wp[2];
        } else {
          cached.nextX = payload.targetX;
          cached.nextZ = payload.targetZ;
        }
      }

      crowd.setTarget(enemy.id, [cached.nextX, 0, cached.nextZ]);
      const dx = cached.nextX - enemy.x;
      const dz = cached.nextZ - enemy.z;
      const len = Math.hypot(dx, dz);
      const desiredSpeed = payload.tactic === "suppress" ? maxSpeed * 0.45 : maxSpeed;
      if (len > 0.05) {
        crowd.setPreferredVelocity(enemy.id, [(dx / len) * desiredSpeed, 0, (dz / len) * desiredSpeed]);
      } else {
        crowd.setPreferredVelocity(enemy.id, [0, 0, 0]);
      }

      // Step ORCA crowd once per sim tick wave
      if (Math.abs(simClock - lastCrowdStepStamp) > 1e-4) {
        lastCrowdStepStamp = simClock;
        crowd.step(Math.max(1 / 240, Math.min(0.05, dt)));
      }

      const st = crowd.getAgent(enemy.id);
      if (st) {
        return { vx: st.velocity[0], vz: st.velocity[2], tactic: payload.tactic };
      }
      return {
        vx: len > 0.05 ? (dx / len) * desiredSpeed : 0,
        vz: len > 0.05 ? (dz / len) * desiredSpeed : 0,
        tactic: payload.tactic
      };
    },

    telemetry() {
      return {
        navPolygons: navMesh.data.polygons.length,
        crowdAgents: crowd.count,
        lastTactic,
        activeBtNodes: behaviorTree.activeNodeNames
      };
    }
  };
}

/* ========================================================================== */
/* 3. Concrete Corridor Acoustics (`audio.acoustics` + `audio.reverbZones`)   */
/* ========================================================================== */

export interface BunkerAcousticsSnapshot {
  readonly wetMix: number;
  readonly occlusionGain: number;
  readonly cutoffHz: number;
  readonly rt60Seconds: number;
  readonly dominantZoneId: string;
  readonly earlyReflectionCount: number;
}

export interface BunkerAcousticsRuntime {
  evaluate(
    listenerPos: readonly [number, number, number],
    sourcePos: readonly [number, number, number],
    doors: readonly Door[],
    triggerImpulse?: boolean
  ): BunkerAcousticsSnapshot;
  lastSnapshot(): BunkerAcousticsSnapshot;
}

export function createBunkerAcousticsRuntime(def: FloorDef): BunkerAcousticsRuntime {
  const { w, h, at, spawns } = parseFloor(def);
  const wallH = def.id === 5 ? 5.4 : 3.0;
  const wallMat = def.id === 4 ? "metal" : def.id === 0 ? "stone" : "concrete";

  // Extract representative concrete corridor walls (capped for crisp CPU raytracing)
  const walls: {
    readonly id: string;
    readonly center: readonly [number, number, number];
    readonly normal: readonly [number, number, number];
    readonly widthMeters: number;
    readonly heightMeters: number;
    readonly material: "concrete" | "stone" | "metal";
  }[] = [];

  for (let cz = 1; cz < h - 1 && walls.length < 36; cz += 2) {
    for (let cx = 1; cx < w - 1 && walls.length < 36; cx += 2) {
      if (isSolid(at(cx, cz))) continue;
      const wx = (cx + 0.5) * CELL;
      const wz = (cz + 0.5) * CELL;
      const dirs: readonly (readonly [number, number])[] = [[0, -1], [0, 1], [-1, 0], [1, 0]];
      for (const [dx, dz] of dirs) {
        if (isSolid(at(cx + dx, cz + dz))) {
          walls.push({
            id: `bz-w-${cx}-${cz}-${dx}-${dz}`,
            center: [wx + dx * (CELL * 0.5), wallH * 0.5, wz + dz * (CELL * 0.5)],
            normal: [-dx, 0, -dz],
            widthMeters: CELL,
            heightMeters: wallH,
            material: wallMat
          });
          break;
        }
      }
    }
  }

  const acoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 32,
    maxBounces: 3,
    walls
  });

  const midX = w * CELL * 0.5;
  const midZ = h * CELL * 0.5;
  const maxX = w * CELL;
  const maxZ = h * CELL;

  // Partition floor into volumetric concrete bunker reverb zones linked by real doorway portals
  const doorSpawns = spawns.filter((s) => s.ch === "D").slice(0, 6);
  const portals = doorSpawns.map((d, i) => {
    const px = (d.cx + 0.5) * CELL;
    const pz = (d.cz + 0.5) * CELL;
    const fromZoneId = px < midX ? "entry-corridor" : "east-wing";
    const toZoneId = pz < midZ ? "central-chamber" : "vault-corridor";
    return {
      id: `door-${d.cx}-${d.cz}`,
      center: [px, 1.4, pz] as const,
      normal: [i % 2 === 0 ? 1 : 0, 0, i % 2 === 0 ? 0 : 1] as const,
      widthMeters: 2.2,
      heightMeters: 2.6,
      fromZoneId,
      toZoneId,
      openness: 0.12
    };
  });

  const reverbZones = audio.reverbZones({
    zones: [
      {
        id: "entry-corridor",
        preset: "hallway",
        priority: 1,
        fadeDistanceMeters: 2.2,
        shape: { kind: "box", min: [0, 0, 0], max: [midX, wallH, midZ] }
      },
      {
        id: "central-chamber",
        preset: def.id === 5 ? "cavern" : "courtyard",
        priority: 2,
        fadeDistanceMeters: 2.8,
        wallMaterial: wallMat,
        wetMix: def.id === 5 ? 0.54 : 0.36,
        shape: { kind: "box", min: [midX * 0.5, 0, midZ * 0.35], max: [maxX * 0.78, wallH, maxZ * 0.78] }
      },
      {
        id: "east-wing",
        preset: "hallway",
        priority: 1,
        fadeDistanceMeters: 2.2,
        shape: { kind: "box", min: [midX, 0, 0], max: [maxX, wallH, midZ] }
      },
      {
        id: "vault-corridor",
        preset: "hallway",
        priority: 1,
        fadeDistanceMeters: 2.4,
        wetMix: 0.48,
        shape: { kind: "box", min: [0, 0, midZ], max: [maxX, wallH, maxZ] }
      }
    ],
    portals
  });

  const rt60 = acoustics.computeEyringRt60({
    volumeM3: Math.max(120, w * h * CELL * CELL * wallH * 0.45),
    surfaces: [
      { areaM2: w * h * CELL * CELL * 0.9, material: wallMat },
      { areaM2: (w + h) * CELL * wallH * 1.4, material: "concrete" }
    ]
  });

  let last: BunkerAcousticsSnapshot = {
    wetMix: 0.42,
    occlusionGain: 1,
    cutoffHz: 14000,
    rt60Seconds: rt60.rt60MidSeconds,
    dominantZoneId: "entry-corridor",
    earlyReflectionCount: 0
  };

  return {
    evaluate(listenerPos, sourcePos, doors, triggerImpulse = false) {
      for (const d of doors) {
        const pid = `door-${d.cx}-${d.cz}`;
        if (reverbZones.portalIds.includes(pid)) {
          reverbZones.setPortalOpenness(pid, Math.max(0.08, Math.min(1, d.open)));
        }
      }
      const zoneEval = reverbZones.evaluate(listenerPos, sourcePos);
      const direct = acoustics.traceDirectPath(sourcePos, listenerPos);
      let earlyCount = zoneEval.earlyReflections.length;
      if (triggerImpulse) {
        const ir = acoustics.traceImpulseResponse(sourcePos, listenerPos, { rayCount: 24, maxBounces: 2 });
        earlyCount = ir.earlyReflections.length;
      }
      last = {
        wetMix: zoneEval.wetMix,
        occlusionGain: Math.max(0.22, Math.min(1, direct.combinedBands[1])),
        cutoffHz: direct.cutoffHz,
        rt60Seconds: zoneEval.rt60Bands[1] || rt60.rt60MidSeconds,
        dominantZoneId: zoneEval.dominantZoneId ?? "entry-corridor",
        earlyReflectionCount: earlyCount
      };
      return last;
    },
    lastSnapshot() {
      return last;
    }
  };
}

/* ========================================================================== */
/* 4. Deep-Parallax Concrete Blast Wall Panels (`material.silhouetteRelief`)  */
/* ========================================================================== */

function appendWallPanelQuad(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  cx: number,
  cy: number,
  cz: number,
  width: number,
  height: number,
  yaw: number
): void {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const nx = s;
  const nz = c;
  // Right vector in panel space: (c, 0, -s)
  const base = positions.length / 3;
  const corners: readonly (readonly [number, number, number, number])[] = [
    [-hw, -hh, 0, 0],
    [hw, -hh, 1, 0],
    [hw, hh, 1, 1],
    [-hw, hh, 0, 1]
  ];
  for (const [lx, ly, u, v] of corners) {
    positions.push(cx + lx * c, cy + ly, cz - lx * s);
    normals.push(nx, 0, nz);
    uvs.push(u, v);
  }
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

export function buildBunkerSilhouetteReliefWalls(
  slot: number,
  wallCandidates: readonly AuraTransformSpec[],
  wallColor: string,
  staticTag: (suffix: string) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode> | null {
  if (wallCandidates.length === 0) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const maxPanels = Math.min(20, wallCandidates.length);
  const stride = Math.max(1, Math.floor(wallCandidates.length / maxPanels));
  for (let i = 0; i < maxPanels; i += 1) {
    const w = wallCandidates[Math.min(wallCandidates.length - 1, i * stride)];
    if (!w?.position) continue;
    const yaw = w.rotation?.[1] ?? 0;
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);
    // Offset +0.024 m cleanly in front of the masonry wall face (behind +0.044 m armor & +0.048 m LED)
    const px = w.position[0] + nx * 0.024;
    const pz = w.position[2] + nz * 0.024;
    appendWallPanelQuad(positions, normals, uvs, indices, px, 1.88, pz, 2.15, 1.24, yaw);
  }
  if (positions.length === 0) return null;

  const reliefMat = material.silhouetteRelief({
    baseColor: wallColor,
    depth: 0.065,
    steps: 14,
    refinementSteps: 5,
    tileScale: 2.4,
    selfShadow: true,
    roughness: 0.78
  });

  return geometry
    .custom(geometry.define({ positions, normals, uvs, indices }), {
      name: `f${slot} reinforced bunker relief panels`,
      material: reliefMat,
      castShadow: false,
      receiveShadow: true
    })
    .runtime(staticTag("silhouette-relief-walls")) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/* ========================================================================== */
/* 5. Tactical Command-Table Wireframe (`material.blueprintWireframe` +       */
/*    custom non-indexed `a_barycentric` attribute — 100% WebGPU+WebGL2 safe) */
/* ========================================================================== */

function appendBaryBox(
  positions: number[],
  normals: number[],
  uvs: number[],
  bary: number[],
  indices: number[],
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const faces: readonly {
    n: readonly [number, number, number];
    pts: readonly (readonly [number, number, number])[];
  }[] = [
    { n: [0, 0, 1], pts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], pts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    { n: [1, 0, 0], pts: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], pts: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], pts: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], pts: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] }
  ];
  const triUvs: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
  const triBary: readonly (readonly [number, number, number])[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  for (const face of faces) {
    const [p0, p1, p2, p3] = face.pts;
    const tris = [
      [p0!, p1!, p2!],
      [p0!, p2!, p3!]
    ] as const;
    for (let t = 0; t < 2; t += 1) {
      const tri = tris[t]!;
      for (let v = 0; v < 3; v += 1) {
        const pt = tri[v]!;
        const idx = positions.length / 3;
        positions.push(cx + pt[0], cy + pt[1], cz + pt[2]);
        normals.push(face.n[0], face.n[1], face.n[2]);
        const uv = triUvs[t * 3 + v]!;
        uvs.push(uv[0], uv[1]);
        const b = triBary[v]!;
        bary.push(b[0], b[1], b[2]);
        indices.push(idx);
      }
    }
  }
}

function buildBunkerBlueprintGeometry() {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const bary: number[] = [];
  const indices: number[] = [];

  // Mini 3D architectural tactical bunker map: outer citadel base + central command spire + 4 corner turrets
  appendBaryBox(positions, normals, uvs, bary, indices, 0, 0.03, 0, 0.78, 0.06, 0.56);
  appendBaryBox(positions, normals, uvs, bary, indices, 0, 0.16, 0, 0.28, 0.22, 0.22);
  appendBaryBox(positions, normals, uvs, bary, indices, 0, 0.31, 0, 0.12, 0.12, 0.12);
  for (const [tx, tz] of [[-0.28, -0.18], [0.28, -0.18], [-0.28, 0.18], [0.28, 0.18]] as const) {
    appendBaryBox(positions, normals, uvs, bary, indices, tx, 0.12, tz, 0.12, 0.14, 0.12);
  }
  appendBaryBox(positions, normals, uvs, bary, indices, -0.18, 0.1, 0, 0.16, 0.08, 0.08);
  appendBaryBox(positions, normals, uvs, bary, indices, 0.18, 0.1, 0, 0.16, 0.08, 0.08);

  return geometry.define({
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    attributes: {
      barycentric: { itemSize: 3, data: new Float32Array(bary) }
    }
  });
}

let cachedBlueprintGeo: ReturnType<typeof buildBunkerBlueprintGeometry> | null = null;

export const BZ_BLUEPRINT_SUFFIX = "v64-blueprint-holo";
export const BZ_DISSOLVE_BARRIER_SUFFIX = "v64-dissolve-barrier";
export const BZ_KILL_DISSOLVE_ID = "bz-v64-kill-dissolve";

export function buildBunkerBlueprintHologramNode(
  slot: number,
  consolePlacement: { readonly x: number; readonly z: number; readonly yaw: number } | null,
  fallbackPos: readonly [number, number, number],
  staticTag: (suffix: string) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode> {
  if (!cachedBlueprintGeo) cachedBlueprintGeo = buildBunkerBlueprintGeometry();
  const rawBpMat = material.blueprintWireframe({
    lineColor: "#38e8ff",
    fillColor: "#062138",
    thickness: 1.45,
    dash: false,
    glow: 1.65,
    fillOpacity: 0.24
  });
  const bpMat: AuraMaterialSpec =
    rawBpMat.kind === "custom" && rawBpMat.custom?.glsl?.vertex
      ? {
          ...rawBpMat,
          custom: {
            ...rawBpMat.custom,
            glsl: {
              ...rawBpMat.custom.glsl,
              vertex: rawBpMat.custom.glsl.vertex.replaceAll("a_barycentric", "barycentric")
            }
          }
        }
      : rawBpMat;
  const px = consolePlacement ? consolePlacement.x : fallbackPos[0];
  const py = consolePlacement ? 0.84 : fallbackPos[1];
  const pz = consolePlacement ? consolePlacement.z : fallbackPos[2];
  const yaw = consolePlacement ? consolePlacement.yaw : 0;

  return geometry
    .custom(cachedBlueprintGeo, {
      name: `f${slot} tactical blueprint wireframe`,
      material: bpMat,
      castShadow: false,
      receiveShadow: false
    })
    .position(px, py, pz)
    .rotate(0, yaw, 0)
    .runtime(staticTag(BZ_BLUEPRINT_SUFFIX)) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/* ========================================================================== */
/* 6. Dynamic Tactical Barrier & Kill-Echo Dissolve (`material.dissolve`)     */
/* ========================================================================== */

export function buildBunkerDissolveBarrierNode(
  slot: number,
  consolePlacement: { readonly x: number; readonly z: number; readonly yaw: number } | null,
  fallbackPos: readonly [number, number, number],
  staticTag: (suffix: string) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode> {
  const dissolveMat = material.dissolve({
    progress: 0.14,
    mode: "noise",
    baseColor: "#2d6a7a",
    edgeColor: "#ff6d24",
    edgeWidth: 0.09,
    emberIntensity: 4.4,
    noiseScale: 4.8
  });
  const px = consolePlacement ? consolePlacement.x + Math.sin(consolePlacement.yaw) * 0.42 : fallbackPos[0];
  const py = consolePlacement ? 1.18 : fallbackPos[1] + 0.35;
  const pz = consolePlacement ? consolePlacement.z + Math.cos(consolePlacement.yaw) * 0.42 : fallbackPos[2];
  const yaw = consolePlacement ? consolePlacement.yaw : 0;

  return primitives
    .box({
      name: `f${slot} security holo barrier dissolve`,
      size: [0.96, 0.56, 0.036],
      material: dissolveMat,
      castShadow: false,
      receiveShadow: false
    })
    .position(px, py, pz)
    .rotate(0, yaw, 0)
    .runtime(staticTag(BZ_DISSOLVE_BARRIER_SUFFIX)) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

export function buildKillDissolveEchoNode(
  runtimeTag: (id: string, opts: { readonly tags: readonly string[] }) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode> {
  const killMat = material.dissolve({
    progress: 0.96,
    mode: "vertical",
    baseColor: "#54636b",
    edgeColor: "#ff7228",
    edgeWidth: 0.11,
    emberIntensity: 5.2,
    noiseScale: 5.5,
    verticalRange: [0, 1.85]
  });
  return primitives
    .cylinder({
      name: "bz tactical kill dissolve echo",
      size: [0.72, 1.65, 0.72],
      material: killMat,
      castShadow: false,
      receiveShadow: false
    })
    .position(0, -50, 0)
    .runtime(runtimeTag(BZ_KILL_DISSOLVE_ID, { tags: ["vfx", "dissolve"] })) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

type UniformHandle = AuraRuntimeNodeHandle & { setUniform?(name: string, value: readonly number[] | number): void };

export function updateBunkerDissolveUniform(
  handle: AuraRuntimeNodeHandle | null | undefined,
  progress: number,
  modeCode: 0 | 1 | 2,
  edgeWidth = 0.09,
  emberIntensity = 4.5
): void {
  const clamped = Math.max(0.02, Math.min(0.99, progress));
  (handle as UniformHandle | null | undefined)?.setUniform?.("u_disParams0", [clamped, modeCode, edgeWidth, emberIntensity]);
}
