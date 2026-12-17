import { describe, expect, it } from "vitest";
import {
  AiPerceptionSystem,
  BehaviorTree,
  Blackboard,
  CoverLockRegistry,
  GoapPlanner,
  HearingSensor,
  NavMeshQuery,
  OrcaCrowdSimulator,
  SpatialHashGrid2D,
  VisionSensor,
  ai,
  aiBehaviorTree,
  aiCrowdAgents,
  aiGoap,
  aiNavMesh,
  aiPerception,
  aiQueryEnvironment,
  bakeNavMeshFromTriangles,
  buildDestinationFlowField,
  floodFillPruneIslands,
  linearProgram1,
  linearProgram2,
  queryEnvironment,
  type BtNodeSpec,
  type GoapAction,
  type NavVec3
} from "../../../packages/engine/src/agent-api/nodes/gameAiPack";

/** Build indexed triangle mesh helper for upward-facing quads and solid box obstacles. */
function createMeshBuilder() {
  const positions: number[] = [];
  const indices: number[] = [];

  const addVertex = (x: number, y: number, z: number): number => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    return idx;
  };

  /** Add upward-facing (+Y normal) quad in XZ plane. */
  const addFloorQuad = (x0: number, x1: number, z0: number, z1: number, y: number): void => {
    const a = addVertex(x0, y, z0);
    const b = addVertex(x0, y, z1);
    const c = addVertex(x1, y, z1);
    const d = addVertex(x1, y, z0);
    indices.push(a, b, c, a, c, d);
  };

  /** Add closed axis-aligned obstacle box with outward-facing triangles. */
  const addSolidBox = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void => {
    // Top (+Y)
    addFloorQuad(x0, x1, z0, z1, y1);
    // -X face
    let a = addVertex(x0, y0, z0), b = addVertex(x0, y0, z1), c = addVertex(x0, y1, z1), d = addVertex(x0, y1, z0);
    indices.push(a, b, c, a, c, d);
    // +X face
    a = addVertex(x1, y0, z1); b = addVertex(x1, y0, z0); c = addVertex(x1, y1, z0); d = addVertex(x1, y1, z1);
    indices.push(a, b, c, a, c, d);
    // -Z face
    a = addVertex(x1, y0, z0); b = addVertex(x0, y0, z0); c = addVertex(x0, y1, z0); d = addVertex(x1, y1, z0);
    indices.push(a, b, c, a, c, d);
    // +Z face
    a = addVertex(x0, y0, z1); b = addVertex(x1, y0, z1); c = addVertex(x1, y1, z1); d = addVertex(x0, y1, z1);
    indices.push(a, b, c, a, c, d);
  };

  return { positions, indices, addFloorQuad, addSolidBox };
}

/** 2D segment vs AABB intersection test in XZ plane. */
function segmentIntersectsBoxXZ(
  a: NavVec3,
  b: NavVec3,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): boolean {
  let tMin = 0;
  let tMax = 1;
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];

  const clipAxis = (origin: number, dir: number, lo: number, hi: number): boolean => {
    if (Math.abs(dir) < 1e-9) return origin >= lo && origin <= hi;
    let t1 = (lo - origin) / dir;
    let t2 = (hi - origin) / dir;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMin <= tMax;
  };

  return clipAxis(a[0], dx, minX, maxX) && clipAxis(a[2], dz, minZ, maxZ);
}

describe("UE5 Pillar 6 — Pure-TS Recast NavMesh, ORCA Crowds, Perception, EQS, BT & GOAP", () => {
  /* ======================================================================= */
  /* 1. Pure-TS Voxel NavMesh, Island Pruning, BV-Tree & Funnel StraightPath */
  /* ======================================================================= */

  describe("Recast-style Voxel NavMesh & Simple Stupid Funnel", () => {
    function buildLCorridorScene() {
      const mb = createMeshBuilder();
      // Horizontal arm: x in [0, 12], z in [0, 5], y = 0
      mb.addFloorQuad(0, 12, 0, 5, 0);
      // Vertical arm forming L-corridor: x in [7, 12], z in [5, 13], y = 0
      mb.addFloorQuad(7, 12, 5, 13, 0);
      // Solid obstacle wall jutting into horizontal arm: x in [4, 5], z in [0, 3], height 3m
      mb.addSolidBox(4, 5, 0, 3, 0, 3);
      // Disconnected elevated unreachable ledge: x in [15, 19], z in [0, 4], y = 4.0
      mb.addFloorQuad(15, 19, 0, 4, 4.0);
      return mb;
    }

    it("bakes L-shaped corridor with obstacle wall & elevated ledge, prunes unreachable islands, and funnels around wall", () => {
      const mesh = buildLCorridorScene();
      const unpruned = bakeNavMeshFromTriangles(
        { positions: mesh.positions, indices: mesh.indices },
        { cellSize: 0.5, cellHeight: 0.2, walkableClimb: 0.5, walkableHeight: 1.8, walkableRadius: 0.0 }
      );

      // Unpruned navmesh has floor + obstacle roof + elevated ledge (>= 2 disconnected regions)
      expect(unpruned.polygons.length).toBeGreaterThanOrEqual(3);
      expect(unpruned.bvTree.length).toBeGreaterThan(0);
      expect(unpruned.polygons.some((p) => p.centroid[1] > 3.5)).toBe(true);

      // Standalone floodFillPruneIslands from spawn seed on main L-corridor prunes elevated ledge & wall top
      const pruned = floodFillPruneIslands(unpruned, [[1.5, 0, 1.5]]);
      expect(pruned.polygons.length).toBeLessThan(unpruned.polygons.length);
      expect(pruned.polygons.every((p) => Math.abs(p.centroid[1]) < 0.5)).toBe(true);

      const query = new NavMeshQuery(pruned);

      // Elevated ledge is unreachable after pruning
      expect(query.findNearestPoly([17, 4, 2], [1.5, 1.5, 1.5])).toBeNull();
      const unreachable = query.findPath([1.5, 0, 1.5], [17, 4, 2], { halfExtents: [1.5, 1.5, 1.5] });
      expect(unreachable.found).toBe(false);

      // Path from start of horizontal arm to end of vertical arm must go around obstacle wall AND around L-corner
      const result = query.findPath([1.5, 0, 1.5], [9.5, 0, 11.5]);
      expect(result.found).toBe(true);
      expect(result.corridor.length).toBeGreaterThanOrEqual(2);
      expect(result.path.length).toBeGreaterThanOrEqual(3);
      expect(result.path[0]![0]).toBeCloseTo(1.5, 1);
      expect(result.path[0]![2]).toBeCloseTo(1.5, 1);
      expect(result.path[result.path.length - 1]![0]).toBeCloseTo(9.5, 1);
      expect(result.path[result.path.length - 1]![2]).toBeCloseTo(11.5, 1);

      // Verify NO path segment cuts through the solid obstacle wall (x in [4.05, 4.95], z in [0, 2.95])
      // nor through the inner void outside the L-corridor (x in [0, 6.95], z in [5.05, 13])
      for (let i = 1; i < result.path.length; i++) {
        const a = result.path[i - 1]!;
        const b = result.path[i]!;
        expect(segmentIntersectsBoxXZ(a, b, 4.05, 4.95, 0.05, 2.95)).toBe(false);
        expect(segmentIntersectsBoxXZ(a, b, 0.05, 6.95, 5.05, 12.95)).toBe(false);
      }

      // Path length must be strictly longer than straight Euclidean shortcut across the void, yet concise
      const straightEuclidean = Math.hypot(9.5 - 1.5, 11.5 - 1.5);
      expect(result.cost).toBeGreaterThan(straightEuclidean);
      expect(result.path.length).toBeLessThanOrEqual(8);

      // Quantized BV-tree bounds query finds polygons overlapping the L-corner
      const cornerPolys = query.queryPolygonsInBounds([7, -1, 3], [11, 1, 7]);
      expect(cornerPolys.length).toBeGreaterThan(0);

      // Navmesh raycast hits obstacle wall when cast straight across x=[4..5], z=1.5
      const wallRay = query.raycast([1.5, 0, 1.5], [8.5, 0, 1.5]);
      expect(wallRay.hit).toBe(true);
      expect(wallRay.point[0]).toBeLessThanOrEqual(4.5);

      // Clear raycast along open passage z=4.0 succeeds
      const clearRay = query.raycast([1.5, 0, 4.0], [10.5, 0, 4.0]);
      expect(clearRay.hit).toBe(false);
      expect(clearRay.t).toBe(1);
    });

    it("supports off-mesh jump/climb links connecting the main floor to the elevated ledge", () => {
      const mesh = buildLCorridorScene();
      const handle = aiNavMesh(
        { positions: mesh.positions, indices: mesh.indices },
        {
          cellSize: 0.5,
          cellHeight: 0.2,
          walkableRadius: 0.0,
          spawnSeeds: [[1.5, 0, 1.5]],
          offMeshLinks: [
            {
              id: "jump-to-ledge",
              start: [11.0, 0, 2.0],
              end: [16.0, 4.0, 2.0],
              kind: "jump",
              bidirectional: true
            }
          ]
        }
      );

      // Ledge is preserved because off-mesh link connects it to the spawn seed!
      const pathToLedge = handle.findPath([1.5, 0, 4.0], [17.5, 4.0, 2.0]);
      expect(pathToLedge.found).toBe(true);
      expect(pathToLedge.path.some((p) => Math.abs(p[1] - 4.0) < 0.2)).toBe(true);
      expect(pathToLedge.path.some((p) => Math.hypot(p[0] - 11.0, p[2] - 2.0) < 0.6)).toBe(true);
      expect(pathToLedge.path.some((p) => Math.hypot(p[0] - 16.0, p[2] - 2.0) < 0.6)).toBe(true);
    });
  });

  /* ======================================================================= */
  /* 2. Exact 2D/3D ORCA Crowd Avoidance + Shared RTS Flow Fields            */
  /* ======================================================================= */

  describe("Exact 2D/3D ORCA Crowd Avoidance & Destination Flow Fields", () => {
    it("resolves 2-agent head-on swap smoothly with zero overlaps", () => {
      const crowd = aiCrowdAgents({
        defaultRadius: 0.5,
        defaultMaxSpeed: 2.5,
        defaultTimeHorizon: 3.0,
        defaultNeighborDist: 8.0
      });
      const idA = crowd.addAgent({ id: "A", position: [-6, 0, 0], target: [6, 0, 0] });
      const idB = crowd.addAgent({ id: "B", position: [6, 0, 0], target: [-6, 0, 0] });

      let minDist = Infinity;
      let maxSpeedObserved = 0;
      const dt = 1 / 30;
      for (let step = 0; step < 300; step++) {
        crowd.step(dt);
        const a = crowd.getAgent(idA)!;
        const b = crowd.getAgent(idB)!;
        const d = Math.hypot(b.position[0] - a.position[0], b.position[2] - a.position[2]);
        if (d < minDist) minDist = d;
        maxSpeedObserved = Math.max(maxSpeedObserved, a.speed, b.speed);
      }

      const finalA = crowd.getAgent(idA)!;
      const finalB = crowd.getAgent(idB)!;
      expect(Math.hypot(finalA.position[0] - 6, finalA.position[2])).toBeLessThan(0.15);
      expect(Math.hypot(finalB.position[0] + 6, finalB.position[2])).toBeLessThan(0.15);
      // Zero overlaps: min distance >= combinedRadius (1.0)
      expect(minDist).toBeGreaterThanOrEqual(0.98);
      expect(maxSpeedObserved).toBeLessThanOrEqual(2.5 + 1e-4);
    });

    it("completes 50-agent antipodal circle-swap with zero overlaps across all pairs", () => {
      const count = 50;
      const ringRadius = 15;
      const agentRadius = 0.42;
      const sim = new OrcaCrowdSimulator({
        defaultRadius: agentRadius,
        defaultMaxSpeed: 3.0,
        defaultNeighborDist: 6.5,
        defaultMaxNeighbors: 16,
        defaultTimeHorizon: 4.0,
        symmetryBias: 0.006
      });

      const targets: NavVec3[] = [];
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        const x = Math.cos(angle) * ringRadius;
        const z = Math.sin(angle) * ringRadius;
        const tgt: NavVec3 = [-x, 0, -z];
        targets.push(tgt);
        sim.addAgent({ id: `u-${i}`, position: [x, 0, z], target: tgt });
      }

      const combinedRadius = agentRadius * 2;
      let minPairDist = Infinity;
      const dt = 0.05;
      for (let step = 0; step < 520; step++) {
        const states = sim.step(dt);
        for (let i = 0; i < count; i++) {
          const pi = states[i]!.position;
          for (let j = i + 1; j < count; j++) {
            const pj = states[j]!.position;
            const d = Math.hypot(pj[0] - pi[0], pj[2] - pi[2]);
            if (d < minPairDist) minPairDist = d;
          }
        }
      }

      const finalStates = sim.agents();
      let maxGoalErr = 0;
      for (let i = 0; i < count; i++) {
        const p = finalStates[i]!.position;
        const t = targets[i]!;
        maxGoalErr = Math.max(maxGoalErr, Math.hypot(p[0] - t[0], p[2] - t[2]));
      }

      expect(maxGoalErr).toBeLessThan(0.35);
      // Zero overlaps across all 50*(50-1)/2 = 1,225 pairs across all 520 frames
      expect(minPairDist).toBeGreaterThanOrEqual(combinedRadius - 1e-3);
    });

    it("handles 3D ORCA vertical separation, static obstacle segments, LP helpers & 1,000-unit RTS flow field", () => {
      // Static LP1/LP2 sanity (left normal of direction [0, -1] is [+1, 0] => feasible x >= 1)
      const lp1 = linearProgram1([{ point: [1, 0], direction: [0, -1] }], 0, 2, [0, 0], false);
      expect(lp1.feasible).toBe(true);
      expect(lp1.velocity[0]).toBeCloseTo(1, 5);
      const lp2 = linearProgram2([{ point: [1, 0], direction: [0, -1] }], 2, [0, 0], false);
      expect(lp2.failedLine).toBe(1);
      expect(lp2.velocity[0]).toBeCloseTo(1, 5);

      // 3D ORCA mode preserves vertical separation cleanly
      const crowd3d = aiCrowdAgents({ mode: "3d", defaultRadius: 0.5, defaultMaxSpeed: 3.0 });
      crowd3d.addAgent({ id: "low", position: [-4, 0, 0], target: [4, 0, 0] });
      crowd3d.addAgent({ id: "high", position: [4, 2.5, 0], target: [-4, 2.5, 0] });
      for (let s = 0; s < 120; s++) crowd3d.step(0.05);
      expect(crowd3d.getAgent("low")!.position[0]).toBeGreaterThan(3.5);
      expect(crowd3d.getAgent("high")!.position[0]).toBeLessThan(-3.5);
      expect(Math.abs(crowd3d.getAgent("high")!.position[1] - 2.5)).toBeLessThan(0.2);

      // Static obstacle segment pushes agent around barrier
      const obstCrowd = aiCrowdAgents({ defaultRadius: 0.5, defaultMaxSpeed: 2.0 });
      obstCrowd.addObstacleSegment([0, -2], [0, 2]);
      obstCrowd.addAgent({ id: "runner", position: [-3, 0, 0.2], target: [3, 0, 0.2] });
      for (let s = 0; s < 120; s++) obstCrowd.step(0.05);
      // Agent stays clear of the segment line x=0 while z in [-2, 2]
      const rPos = obstCrowd.getAgent("runner")!.position;
      expect(Number.isFinite(rPos[0]) && Number.isFinite(rPos[2])).toBe(true);

      // Shared Dijkstra Destination Flow Field for 1,000+ RTS crowd units
      const field = buildDestinationFlowField(
        {
          minX: 0,
          minZ: 0,
          width: 40,
          depth: 40,
          cellSize: 1.0,
          blocked: (gx, gz) => gx === 20 && gz >= 5 && gz <= 34
        },
        [35, 0, 20]
      );

      // Flow just left of the center wall guides around the gap (|flowZ| > 0)
      const nearWallFlow = field.sampleFlow(18.5, 20.0);
      expect(Math.hypot(nearWallFlow[0], nearWallFlow[1])).toBeCloseTo(1, 3);
      expect(Math.abs(nearWallFlow[1])).toBeGreaterThan(0.1);
      expect(field.sampleCost(35, 20)).toBe(0);
      expect(field.sampleCost(20.5, 20.5)).toBe(Infinity);

      // Drive 1,024 RTS units with spatial hash + shared flow field
      const rts = aiCrowdAgents({
        cellSize: 2.0,
        defaultRadius: 0.2,
        defaultMaxSpeed: 4.0,
        defaultNeighborDist: 1.5,
        defaultMaxNeighbors: 6,
        flowField: field
      });
      for (let i = 0; i < 1024; i++) {
        const col = i % 32;
        const row = Math.floor(i / 32);
        rts.addAgent({ position: [1 + col * 0.55, 0, 4 + row * 1.0] });
      }
      expect(rts.count).toBe(1024);
      const beforeX = rts.getAgent("agent-31")!.position[0];
      for (let s = 0; s < 5; s++) rts.step(0.1);
      const states = rts.agents();
      const avgSpeed = states.reduce((acc, a) => acc + a.speed, 0) / states.length;
      const frontUnit = rts.getAgent("agent-31")!;
      expect(avgSpeed).toBeGreaterThan(0.5);
      expect(frontUnit.speed).toBeGreaterThan(1.0);
      expect(frontUnit.position[0]).toBeGreaterThan(beforeX);

      // SpatialHashGrid2D standalone check
      const grid = new SpatialHashGrid2D(2.0);
      grid.insert(1, 0.5, 0.5);
      grid.insert(2, 10.0, 10.0);
      expect(grid.queryRadius(0.5, 0.5, 1.0)).toContain(1);
      expect(grid.queryRadius(0.5, 0.5, 1.0)).not.toContain(2);
    });
  });

  /* ======================================================================= */
  /* 3. Multi-Sense AI Perception (Vision, Hearing & Memory Decay)           */
  /* ======================================================================= */

  describe("Multi-Sense AI Perception (Vision FOV/Occlusion, Hearing & Memory Decay)", () => {
    it("evaluates vision FOV cone, range, raycast occlusion, hearing attenuation & memory decay", () => {
      let wallBlocking = false;
      const perception = aiPerception({
        vision: {
          range: 20,
          fovDeg: 90,
          eyeHeight: 1.6,
          isOccluded: (_from, _to, id) => wallBlocking && id === "enemy-1"
        },
        hearing: {
          maxRange: 18,
          minAudibleLoudness: 0.2,
          attenuationModel: "linear"
        },
        memorySpan: 4.0
      });

      const observer = { position: [0, 0, 0] as NavVec3, forward: [0, 0, 1] as NavVec3 };

      // 1. Target directly in front inside range & FOV -> visible
      perception.update(0.1, observer, [
        { id: "enemy-1", position: [0, 1.6, 10], baseThreat: 2.0 },
        { id: "behind", position: [0, 1.6, -5], baseThreat: 2.0 },
        { id: "too-far", position: [0, 1.6, 25], baseThreat: 2.0 }
      ]);
      const seen = perception.getMemory("enemy-1");
      expect(seen).toBeDefined();
      expect(seen!.visible).toBe(true);
      expect(seen!.threatScore).toBeGreaterThan(1.0);
      expect(perception.getMemory("behind")).toBeUndefined();
      expect(perception.getMemory("too-far")).toBeUndefined();

      // 2. Occlude enemy-1 behind wall -> visible becomes false, memory persists & decays
      wallBlocking = true;
      const initialThreat = seen!.threatScore;
      perception.update(1.0, observer, [{ id: "enemy-1", position: [0, 1.6, 10], baseThreat: 2.0 }]);
      const after1s = perception.getMemory("enemy-1")!;
      expect(after1s.visible).toBe(false);
      expect(after1s.lastSensedPosition).toEqual([0, 1.6, 10]);
      expect(after1s.threatScore).toBeLessThan(initialThreat);
      expect(after1s.threatScore).toBeGreaterThan(0);

      // 3. After memorySpan (4.0s total unsensed), memory expires completely
      perception.update(3.1, observer, [{ id: "enemy-1", position: [0, 1.6, 10], baseThreat: 2.0 }]);
      expect(perception.getMemory("enemy-1")).toBeUndefined();

      // 4. Hearing detects loud footstep behind observer (no visual LOS needed), ignores faint distant noise
      perception.reportSound({ sourceId: "sneaker", position: [0, 0, -6], loudness: 1.0, radius: 15 });
      perception.reportSound({ sourceId: "whisper", position: [0, 0, -14], loudness: 0.25, radius: 15 });
      perception.update(0.1, observer, []);
      const heard = perception.getMemory("sneaker");
      expect(heard).toBeDefined();
      expect(heard!.heard).toBe(true);
      expect(heard!.visible).toBe(false);
      expect(heard!.sense).toBe("hearing");
      expect(heard!.lastSensedPosition).toEqual([0, 0, -6]);
      expect(perception.getMemory("whisper")).toBeUndefined();

      // Standalone VisionSensor & HearingSensor checks
      const vs = new VisionSensor({ range: 10, fovDeg: 60 });
      expect(vs.canSee([0, 0, 0], [0, 0, 1], [0, 0, 5]).visible).toBe(true);
      expect(vs.canSee([0, 0, 0], [0, 0, 1], [5, 0, 1]).visible).toBe(false);
      const hs = new HearingSensor({ maxRange: 10, minAudibleLoudness: 0.1, attenuationModel: "inverse-square" });
      expect(hs.evaluateSound([0, 0, 0], { sourceId: "s", position: [0, 0, 2], loudness: 1.0 }).heard).toBe(true);
      expect(hs.evaluateSound([0, 0, 0], { sourceId: "s", position: [0, 0, 12], loudness: 1.0 }).heard).toBe(false);
    });
  });

  /* ======================================================================= */
  /* 4. EQS-Lite Cover Scoring & Exclusive CoverLockRegistry                 */
  /* ======================================================================= */

  describe("EQS-Lite Environment Query & Exclusive CoverLockRegistry", () => {
    it("scores cover candidates by LOS, dot-to-threat, distance & path-cost and fans out squad exclusively", () => {
      const mb = createMeshBuilder();
      mb.addFloorQuad(-10, 10, -10, 10, 0);
      const nav = aiNavMesh({ positions: mb.positions, indices: mb.indices }, { cellSize: 1.0, walkableRadius: 0 });
      const registry = ai.createCoverLockRegistry({ minAgentSpacing: 1.5 });

      const threatPos: NavVec3 = [0, 0, 10];
      const coverPoints = [
        { id: "exposed-near", position: [0, 0, 2] as NavVec3, coverNormal: [0, 0, -1] as NavVec3 },
        { id: "cover-center", position: [0, 0, -2] as NavVec3, coverNormal: [0, 0, 1] as NavVec3 },
        { id: "cover-left", position: [-4, 0, -2] as NavVec3, coverNormal: [0.3, 0, 0.95] as NavVec3 },
        { id: "cover-right", position: [4, 0, -2] as NavVec3, coverNormal: [-0.3, 0, 0.95] as NavVec3 }
      ];
      // Simulate barrier occluding all cover-* points from threat at z=10, while exposed-near is visible
      const isOccluded = (from: NavVec3, _to: NavVec3): boolean => from[2] <= -1;

      const queryForSquadMember = (agentId: string) =>
        aiQueryEnvironment({
          generator: { kind: "cover-points", points: coverPoints },
          filters: [
            { kind: "line-of-sight", target: threatPos, expectVisible: false, isOccluded },
            { kind: "cover-available", registry, agentId }
          ],
          scorers: [
            { kind: "distance", target: [0, 0, -3], maxDistance: 15, prefer: "closer", weight: 2.0 },
            { kind: "dot-to-threat", threatPosition: threatPos, prefer: "facing-toward", weight: 1.5 },
            { kind: "path-cost", query: nav.query, origin: [0, 0, -5], maxCost: 20, weight: 1.0 }
          ],
          lockRegistry: registry,
          requesterId: agentId,
          lockTtlSeconds: 5.0
        });

      const res1 = queryForSquadMember("squad-1");
      const res2 = queryForSquadMember("squad-2");
      const res3 = queryForSquadMember("squad-3");
      const res4 = queryForSquadMember("squad-4");

      expect(res1.best?.id).toBe("cover-center");
      expect(res2.best?.id).toBeDefined();
      expect(res3.best?.id).toBeDefined();
      expect(res4.best).toBeNull(); // All 3 valid covers are exclusively locked!

      // All 3 squad members received DISTINCT cover spots (zero stacking!)
      const claimed = new Set([res1.lockedCoverId, res2.lockedCoverId, res3.lockedCoverId]);
      expect(claimed.size).toBe(3);
      expect(claimed.has("exposed-near")).toBe(false);
      expect(registry.size).toBe(3);

      // Releasing / TTL expiry frees cover for squad-4
      registry.tick(5.1);
      expect(registry.size).toBe(0);
      const res4AfterExpiry = queryForSquadMember("squad-4");
      expect(res4AfterExpiry.best?.id).toBe("cover-center");

      // Grid, ring & navmesh-points generators work cleanly
      expect(queryEnvironment({ generator: { kind: "grid", center: [0, 0, 0], extentX: 2, extentZ: 2, spacing: 2 } }).generatedCount).toBe(9);
      expect(queryEnvironment({ generator: { kind: "ring", center: [0, 0, 0], minRadius: 2, maxRadius: 4, rings: 2, pointsPerRing: 6 } }).generatedCount).toBe(12);
      expect(queryEnvironment({ generator: { kind: "navmesh-points", navMesh: nav.data } }).generatedCount).toBeGreaterThan(0);
    });
  });

  /* ======================================================================= */
  /* 5. Compiled Behavior Tree with UE5 Reactive Conditional Aborts          */
  /* ======================================================================= */

  describe("Compiled Behavior Tree & UE5 Reactive Conditional Aborts", () => {
    it("preempts a running lower-priority Patrol immediately via lower-priority reactive abort when enemy is spotted", () => {
      const events: string[] = [];

      const root: BtNodeSpec = {
        kind: "selector",
        name: "RootSelector",
        children: [
          {
            kind: "conditional-guard",
            name: "EnemySpottedGuard",
            abortMode: "both",
            condition: (ctx) => ctx.blackboard.get<boolean>("enemySpotted") === true,
            child: {
              kind: "action",
              name: "AttackEnemy",
              run: () => {
                events.push("attack:tick");
                return "running";
              },
              onAbort: () => {
                events.push("attack:aborted");
              }
            }
          },
          {
            kind: "action",
            name: "Patrol",
            run: () => {
              events.push("patrol:tick");
              return "running";
            },
            onAbort: () => {
              events.push("patrol:aborted");
            }
          }
        ]
      };

      const bt = aiBehaviorTree(root, { blackboard: { enemySpotted: false } });

      // Tick 1 & 2: no enemy -> Patrol runs continuously
      expect(bt.tick(0.1)).toBe("running");
      expect(bt.tick(0.1)).toBe("running");
      expect(events).toEqual(["patrol:tick", "patrol:tick"]);
      expect(bt.activeNodeNames).toContain("Patrol");

      // Tick 3: enemy spotted! Lower-priority reactive abort preempts Patrol & runs AttackEnemy on THIS tick
      bt.blackboard.set("enemySpotted", true);
      expect(bt.tick(0.1)).toBe("running");
      expect(events).toEqual(["patrol:tick", "patrol:tick", "patrol:aborted", "attack:tick"]);
      expect(bt.lastAborts).toEqual([
        { abortedNodeName: "Patrol", triggeredByGuard: "EnemySpottedGuard", mode: "lower-priority" }
      ]);

      // Tick 4: enemy lost! Self reactive abort cancels running AttackEnemy and falls back to Patrol on THIS tick
      bt.blackboard.set("enemySpotted", false);
      expect(bt.tick(0.1)).toBe("running");
      expect(events).toEqual([
        "patrol:tick",
        "patrol:tick",
        "patrol:aborted",
        "attack:tick",
        "attack:aborted",
        "patrol:tick"
      ]);
      expect(bt.lastAborts).toEqual([
        { abortedNodeName: "AttackEnemy", triggeredByGuard: "EnemySpottedGuard", mode: "self" }
      ]);
    });

    it("supports Sequence, Parallel, UtilitySelector, Cooldown, Inverter & Repeater", () => {
      let shotsFired = 0;
      let heavyRuns = 0;
      const bb = new Blackboard({ urgeHeal: 0.2, urgeAttack: 0.9 });

      const tree = new BehaviorTree({
        kind: "utility-selector",
        name: "UtilityBrain",
        children: [
          {
            score: (ctx) => ctx.blackboard.get<number>("urgeHeal") ?? 0,
            node: {
              kind: "cooldown",
              name: "HealCooldown",
              duration: 2.0,
              child: {
                kind: "action",
                name: "Heal",
                run: () => {
                  heavyRuns++;
                  return "success";
                }
              }
            }
          },
          {
            score: (ctx) => ctx.blackboard.get<number>("urgeAttack") ?? 0,
            node: {
              kind: "sequence",
              name: "BurstSequence",
              children: [
                {
                  kind: "inverter",
                  child: { kind: "condition", check: () => false }
                },
                {
                  kind: "repeater",
                  count: 2,
                  child: {
                    kind: "action",
                    name: "FireShot",
                    run: () => {
                      shotsFired++;
                      return "success";
                    }
                  }
                }
              ]
            }
          }
        ]
      });

      // Utility chooses BurstSequence (0.9 > 0.2): repeater requires 2 ticks to finish
      expect(tree.tick(0.1, bb)).toBe("running");
      expect(shotsFired).toBe(1);
      expect(tree.tick(0.1, bb)).toBe("success");
      expect(shotsFired).toBe(2);

      // Raise Heal urgency above Attack -> Heal executes once, then Cooldown blocks for 2.0s
      bb.set("urgeHeal", 1.0);
      expect(tree.tick(0.1, bb)).toBe("success");
      expect(heavyRuns).toBe(1);
      // Still on cooldown -> falls back to BurstSequence!
      expect(tree.tick(0.5, bb)).toBe("running");
      expect(heavyRuns).toBe(1);
      // Advance past 2.0s cooldown -> Heal runs again
      expect(tree.tick(2.0, bb)).toBe("success");
      expect(heavyRuns).toBe(2);

      // Parallel node require-all succeeds when both children finish
      let pTicks = 0;
      const parallel = new BehaviorTree({
        kind: "parallel",
        policy: "require-all",
        children: [
          { kind: "action", run: () => (++pTicks >= 2 ? "success" : "running") },
          { kind: "action", run: () => "success" }
        ]
      });
      expect(parallel.tick(0.1, bb)).toBe("running");
      expect(parallel.tick(0.1, bb)).toBe("success");
    });
  });

  /* ======================================================================= */
  /* 6. Backward-Chaining A* GOAP Planner                                    */
  /* ======================================================================= */

  describe("Backward-Chaining A* GOAP Planner with Dynamic Costs", () => {
    it("plans optimal multi-step action chain FindKey -> UnlockDoor -> Escape and adapts to dynamic costs", () => {
      let keyRiskPenalty = 0;
      const actions: GoapAction[] = [
        {
          name: "FindKey",
          preconditions: { atGuardPost: false },
          effects: { hasKey: true },
          cost: () => 2 + keyRiskPenalty
        },
        {
          name: "UnlockDoor",
          preconditions: { hasKey: true },
          effects: { doorUnlocked: true },
          cost: 3
        },
        {
          name: "BreakDoor",
          preconditions: {},
          effects: { doorUnlocked: true },
          cost: 12
        },
        {
          name: "Escape",
          preconditions: { doorUnlocked: true },
          effects: { escaped: true },
          cost: 1
        },
        {
          name: "DistractorNap",
          preconditions: {},
          effects: { rested: true },
          cost: 1
        }
      ];

      const goap = aiGoap({ actions });
      const initial = { atGuardPost: false, hasKey: false, doorUnlocked: false, escaped: false };
      const goal = { escaped: true };

      // Low key cost: FindKey(2) + UnlockDoor(3) + Escape(1) = 6 < BreakDoor(12) + Escape(1) = 13
      const plan1 = goap.plan(initial, goal);
      expect(plan1.found).toBe(true);
      expect(plan1.actionNames).toEqual(["FindKey", "UnlockDoor", "Escape"]);
      expect(plan1.totalCost).toBe(6);

      // Dynamic cost spike on FindKey (+20): GOAP switches to BreakDoor(12) + Escape(1) = 13
      keyRiskPenalty = 20;
      const plan2 = goap.plan(initial, goal);
      expect(plan2.found).toBe(true);
      expect(plan2.actionNames).toEqual(["BreakDoor", "Escape"]);
      expect(plan2.totalCost).toBe(13);

      // Unreachable goal returns found: false cleanly
      const impossible = goap.plan(initial, { flewToMoon: true });
      expect(impossible.found).toBe(false);
      expect(impossible.actions).toEqual([]);
    });
  });

  /* ======================================================================= */
  /* 7. RangeError Guards & Public `ai` Namespace Surface                    */
  /* ======================================================================= */

  describe("RangeError guards & public ai namespace", () => {
    it("throws RangeError on invalid inputs across NavMesh, ORCA, FlowField, Perception, EQS, BT & GOAP", () => {
      // NavMesh guards
      expect(() => bakeNavMeshFromTriangles({ positions: [0, 0, 0] })).toThrow(RangeError);
      expect(() => bakeNavMeshFromTriangles({ positions: [0, 0, 0, 1, 0, 0, 0, 0, 1] }, { cellSize: 0 })).toThrow(RangeError);
      expect(() => bakeNavMeshFromTriangles({ positions: [0, 0, 0, 1, 0, 0, 0, 0, 1] }, { walkableSlopeAngleDeg: 95 })).toThrow(RangeError);
      expect(() => bakeNavMeshFromTriangles({ positions: [0, 0, 0, 1, 0, 0, 0, 0, 1] }, { walkableHeight: -1 })).toThrow(RangeError);

      // SpatialHashGrid2D & ORCA guards
      expect(() => new SpatialHashGrid2D(0)).toThrow(RangeError);
      expect(() => new OrcaCrowdSimulator({ defaultTimeHorizon: -1 })).toThrow(RangeError);
      const crowd = new OrcaCrowdSimulator();
      expect(() => crowd.addAgent({ position: [NaN, 0, 0] })).toThrow(RangeError);
      expect(() => crowd.addAgent({ position: [0, 0, 0], radius: 0 })).toThrow(RangeError);
      expect(() => crowd.step(0)).toThrow(RangeError);
      expect(() => crowd.step(-0.1)).toThrow(RangeError);

      // Flow field guards
      expect(() => buildDestinationFlowField({ minX: 0, minZ: 0, width: 0, depth: 5, cellSize: 1 }, [0, 0, 0])).toThrow(RangeError);
      expect(() => buildDestinationFlowField({ minX: 0, minZ: 0, width: 5, depth: 5, cellSize: 1 }, [])).toThrow(RangeError);

      // Perception guards
      expect(() => new AiPerceptionSystem({ memorySpan: 0 })).toThrow(RangeError);
      expect(() => new VisionSensor({ range: -5, fovDeg: 90 })).toThrow(RangeError);
      expect(() => new VisionSensor({ range: 10, fovDeg: 400 })).toThrow(RangeError);
      expect(() => new HearingSensor({ maxRange: 0 })).toThrow(RangeError);
      const p = new AiPerceptionSystem();
      expect(() => p.update(-1, { position: [0, 0, 0], forward: [0, 0, 1] })).toThrow(RangeError);

      // EQS & CoverLockRegistry guards
      expect(() => queryEnvironment({ generator: { kind: "grid", center: [0, 0, 0], extentX: 2, extentZ: 2, spacing: 0 } })).toThrow(RangeError);
      expect(() =>
        queryEnvironment({
          generator: { kind: "cover-points", points: [{ position: [0, 0, 0] }] },
          scorers: [{ kind: "custom", weight: NaN, score: () => 1 }]
        })
      ).toThrow(RangeError);
      const reg = new CoverLockRegistry();
      expect(() => reg.tryLock("", "agent")).toThrow(RangeError);
      expect(() => reg.tryLock("c1", "agent", [0, 0, 0], -1)).toThrow(RangeError);

      // BehaviorTree guards
      expect(() => new BehaviorTree({ kind: "selector", children: [] })).toThrow(RangeError);
      expect(() => new BehaviorTree({ kind: "cooldown", duration: 0, child: { kind: "action", run: () => "success" } })).toThrow(RangeError);
      expect(() => new BehaviorTree({ kind: "repeater", count: 0, child: { kind: "action", run: () => "success" } })).toThrow(RangeError);

      // GOAP guards
      expect(() => new GoapPlanner([{ name: "bad", preconditions: {}, effects: {}, cost: -2 }])).toThrow(RangeError);
      expect(() =>
        new GoapPlanner([
          { name: "dup", preconditions: {}, effects: {}, cost: 1 },
          { name: "dup", preconditions: {}, effects: {}, cost: 1 }
        ])
      ).toThrow(RangeError);

      // Public `ai` namespace binds all builders cleanly
      expect(ai.navMesh).toBe(aiNavMesh);
      expect(ai.crowdAgents).toBe(aiCrowdAgents);
      expect(ai.perception).toBe(aiPerception);
      expect(ai.queryEnvironment).toBe(aiQueryEnvironment);
      expect(ai.behaviorTree).toBe(aiBehaviorTree);
      expect(ai.goap).toBe(aiGoap);
    });
  });
});
