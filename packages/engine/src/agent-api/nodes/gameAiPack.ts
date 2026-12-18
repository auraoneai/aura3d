/**
 * Aura3D 6.4.2 — UE5 Pillar 6: Public Pure Builders for Game AI (`ai.*` namespace):
 *  - `aiNavMesh` (`ai.navMesh`): Pure-TS zero-WASM Recast/Detour NavMesh + BV-tree + Funnel
 *  - `aiCrowdAgents` (`ai.crowdAgents`): Exact 2D/3D ORCA crowd simulator + shared RTS flow fields
 *  - `aiPerception` (`ai.perception`): Multi-sense vision FOV/occlusion + hearing + memory decay
 *  - `aiQueryEnvironment` (`ai.queryEnvironment`): EQS-Lite generators, filters, scorers + CoverLockRegistry
 *  - `aiBehaviorTree` (`ai.behaviorTree`): Compiled Behavior Tree with UE5 reactive conditional aborts
 *  - `aiGoap` (`ai.goap`): Backward-chaining A* GOAP planner with dynamic action costs
 *
 * Pure, tree-shakeable, zero Three.js, zero WASM, zero top-level side effects.
 */

import {
  NavMeshQuery,
  OrcaCrowdSimulator,
  SpatialHashGrid2D,
  bakeNavMeshFromTriangles,
  buildDestinationFlowField,
  findStraightPathFromPortals,
  floodFillPruneIslands,
  linearProgram1,
  linearProgram2,
  linearProgram3,
  type DestinationFlowField,
  type FlowFieldOptions,
  type NavBvNode,
  type NavMeshBakeConfig,
  type NavMeshData,
  type NavMeshTriangleSoup,
  type NavPathQueryOptions,
  type NavPathResult,
  type NavPoly,
  type NavPolyNeighbor,
  type NavRaycastResult,
  type NavVec2,
  type NavVec3,
  type NearestPolyResult,
  type OffMeshLink,
  type OffMeshLinkInput,
  type OffMeshLinkKind,
  type OrcaAgentSpec,
  type OrcaAgentState,
  type OrcaCrowdOptions,
  type OrcaLine,
  type OrcaObstacleSegment
} from "../ai/NavMeshAndCrowds.js";
import {
  AiPerceptionSystem,
  BehaviorTree,
  Blackboard,
  CoverLockRegistry,
  GoapPlanner,
  HearingSensor,
  VisionSensor,
  queryEnvironment,
  type AiPerceptionOptions,
  type BtAbortEvent,
  type BtAbortMode,
  type BtNodeSpec,
  type BtStatus,
  type BtTickContext,
  type BtUtilityChildSpec,
  type EqsCandidate,
  type EqsCoverCandidate,
  type EqsFilterSpec,
  type EqsGeneratorSpec,
  type EqsQueryResult,
  type EqsQuerySpec,
  type EqsScoredCandidate,
  type EqsScorerSpec,
  type GoapAction,
  type GoapPlanOptions,
  type GoapPlanResult,
  type GoapValue,
  type GoapWorldState,
  type HearingEvaluation,
  type HearingSensorConfig,
  type MemoryRecord,
  type OcclusionCallback,
  type PerceptionObserverState,
  type PerceptionTarget,
  type SoundStimulus,
  type VisionEvaluation,
  type VisionSensorConfig
} from "../ai/PerceptionAndBrain.js";
import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import { AuraNodeBuilder } from "./builder.js";
import type { AuraPrimitiveNode } from "./types.js";

/* ========================================================================= */
/* 1. aiNavMesh                                                              */
/* ========================================================================= */

export type AiNavMeshInput =
  | NavMeshData
  | NavMeshTriangleSoup
  | AuraCustomGeometrySpec
  | AuraPrimitiveNode
  | AuraNodeBuilder<AuraPrimitiveNode>;

export interface AiNavMeshHandle {
  readonly kind: "aura-ai-navmesh";
  readonly data: NavMeshData;
  readonly query: NavMeshQuery;
  findNearestPoly(point: NavVec3, halfExtents?: NavVec3): NearestPolyResult | null;
  queryPolygonsInBounds(min: NavVec3, max: NavVec3): number[];
  findPath(start: NavVec3, end: NavVec3, options?: NavPathQueryOptions): NavPathResult;
  findStraightPath(
    start: NavVec3,
    end: NavVec3,
    corridor: readonly number[],
    corridorEdges?: readonly NavPolyNeighbor[]
  ): readonly NavVec3[];
  raycast(start: NavVec3, end: NavVec3, stepSize?: number): NavRaycastResult;
  pruneIslands(spawnSeeds: readonly NavVec3[], maxSnapDistance?: number): AiNavMeshHandle;
  buildFlowField(goals: NavVec3 | readonly NavVec3[], options?: { readonly cellSize?: number }): DestinationFlowField;
}

function isNavMeshData(value: unknown): value is NavMeshData {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as NavMeshData).polygons) &&
    Array.isArray((value as NavMeshData).bvTree) &&
    typeof (value as NavMeshData).cellSize === "number"
  );
}

function resolveTriangleSoup(input: AiNavMeshInput): NavMeshTriangleSoup {
  if (input instanceof AuraNodeBuilder) {
    return resolveTriangleSoup(input.toJSON());
  }
  if (typeof input === "object" && input !== null && "kind" in input) {
    if (input.kind === "aura-custom-geometry") {
      const norm = normalizeGeometryAttributes(input);
      return { positions: norm.positions, ...(norm.indices ? { indices: norm.indices } : {}) };
    }
    if (input.kind === "primitive" && input.geometry) {
      const norm = normalizeGeometryAttributes(input.geometry);
      return { positions: norm.positions, ...(norm.indices ? { indices: norm.indices } : {}) };
    }
    throw new RangeError("aiNavMesh: primitive node must contain custom geometry positions.");
  }
  if (typeof input === "object" && input !== null && "positions" in input) {
    return input as NavMeshTriangleSoup;
  }
  throw new RangeError("aiNavMesh requires NavMeshData, { positions, indices? }, AuraCustomGeometrySpec, or AuraPrimitiveNode.");
}

function wrapNavMeshHandle(data: NavMeshData): AiNavMeshHandle {
  const query = new NavMeshQuery(data);
  return {
    kind: "aura-ai-navmesh",
    data,
    query,
    findNearestPoly: (point, halfExtents) => query.findNearestPoly(point, halfExtents),
    queryPolygonsInBounds: (min, max) => query.queryPolygonsInBounds(min, max),
    findPath: (start, end, options) => query.findPath(start, end, options),
    findStraightPath: (start, end, corridor, corridorEdges) =>
      query.findStraightPath(start, end, corridor, corridorEdges),
    raycast: (start, end, stepSize) => query.raycast(start, end, stepSize),
    pruneIslands: (spawnSeeds, maxSnapDistance) =>
      wrapNavMeshHandle(floodFillPruneIslands(data, spawnSeeds, maxSnapDistance)),
    buildFlowField: (goals, opts) => {
      const cs = opts?.cellSize ?? data.cellSize;
      const minX = data.boundsMin[0];
      const minZ = data.boundsMin[2];
      const width = Math.max(1, Math.ceil((data.boundsMax[0] - minX) / cs));
      const depth = Math.max(1, Math.ceil((data.boundsMax[2] - minZ) / cs));
      const blocked = new Uint8Array(width * depth).fill(1);
      for (let i = 0; i < data.polygons.length; i++) {
        const p = data.polygons[i]!;
        const gx0 = Math.max(0, Math.floor((p.boundsMin[0] - minX) / cs));
        const gx1 = Math.min(width - 1, Math.ceil((p.boundsMax[0] - minX) / cs) - 1);
        const gz0 = Math.max(0, Math.floor((p.boundsMin[2] - minZ) / cs));
        const gz1 = Math.min(depth - 1, Math.ceil((p.boundsMax[2] - minZ) / cs) - 1);
        for (let gz = gz0; gz <= gz1; gz++) {
          for (let gx = gx0; gx <= gx1; gx++) blocked[gz * width + gx] = 0;
        }
      }
      return buildDestinationFlowField({ minX, minZ, width, depth, cellSize: cs, blocked }, goals);
    }
  };
}

/** `ai.navMesh(geometryOrBaked, config?)` — bake & query a Pure-TS Recast-style NavMesh with BV-tree & funnel. */
export function aiNavMesh(input: AiNavMeshInput, config?: NavMeshBakeConfig): AiNavMeshHandle {
  if (isNavMeshData(input)) {
    const data = config?.spawnSeeds?.length
      ? floodFillPruneIslands(input, config.spawnSeeds, config.spawnSnapDistance)
      : input;
    return wrapNavMeshHandle(data);
  }
  const soup = resolveTriangleSoup(input);
  const baked = bakeNavMeshFromTriangles(soup, config);
  return wrapNavMeshHandle(baked);
}

/* ========================================================================= */
/* 2. aiCrowdAgents                                                          */
/* ========================================================================= */

export interface AiCrowdAgentsOptions extends OrcaCrowdOptions {
  readonly agents?: readonly OrcaAgentSpec[];
  readonly obstacles?: readonly OrcaObstacleSegment[];
  readonly flowField?: DestinationFlowField;
}

export interface AiCrowdHandle {
  readonly kind: "aura-ai-crowd";
  readonly simulator: OrcaCrowdSimulator;
  readonly count: number;
  addAgent(spec: OrcaAgentSpec): string;
  removeAgent(id: string): boolean;
  setTarget(id: string, target: NavVec3 | null): void;
  setPreferredVelocity(id: string, velocity: NavVec3): void;
  addObstacleSegment(start: NavVec2, end: NavVec2): void;
  setFlowField(field: DestinationFlowField | null): void;
  step(dt: number): readonly OrcaAgentState[];
  agents(): readonly OrcaAgentState[];
  getAgent(id: string): OrcaAgentState | undefined;
}

/** `ai.crowdAgents(options?)` — exact 2D/3D ORCA crowd avoidance simulator with spatial hash & optional flow field. */
export function aiCrowdAgents(options: AiCrowdAgentsOptions = {}): AiCrowdHandle {
  const simulator = new OrcaCrowdSimulator(options);
  if (options.obstacles) {
    for (let i = 0; i < options.obstacles.length; i++) {
      const seg = options.obstacles[i]!;
      simulator.addObstacleSegment(seg.start, seg.end);
    }
  }
  if (options.flowField) {
    simulator.setFlowField(options.flowField);
  }
  if (options.agents) {
    for (let i = 0; i < options.agents.length; i++) {
      simulator.addAgent(options.agents[i]!);
    }
  }
  return {
    kind: "aura-ai-crowd",
    simulator,
    get count() {
      return simulator.count;
    },
    addAgent: (spec) => simulator.addAgent(spec),
    removeAgent: (id) => simulator.removeAgent(id),
    setTarget: (id, target) => simulator.setTarget(id, target),
    setPreferredVelocity: (id, velocity) => simulator.setPreferredVelocity(id, velocity),
    addObstacleSegment: (start, end) => simulator.addObstacleSegment(start, end),
    setFlowField: (field) => simulator.setFlowField(field),
    step: (dt) => simulator.step(dt),
    agents: () => simulator.agents(),
    getAgent: (id) => simulator.getAgent(id)
  };
}

/* ========================================================================= */
/* 3. aiPerception                                                           */
/* ========================================================================= */

export interface AiPerceptionHandle {
  readonly kind: "aura-ai-perception";
  readonly system: AiPerceptionSystem;
  reportSound(sound: SoundStimulus): void;
  update(
    dt: number,
    observer: PerceptionObserverState,
    targets?: readonly PerceptionTarget[],
    sounds?: readonly SoundStimulus[]
  ): readonly MemoryRecord[];
  getMemory(targetId: string): MemoryRecord | undefined;
  getAllMemories(): readonly MemoryRecord[];
  getHighestThreat(): MemoryRecord | undefined;
  clear(): void;
}

/** `ai.perception(options?)` — multi-sense Vision (FOV/occlusion) + Hearing + decaying MemoryRecord system. */
export function aiPerception(options: AiPerceptionOptions = {}): AiPerceptionHandle {
  const system = new AiPerceptionSystem(options);
  return {
    kind: "aura-ai-perception",
    system,
    reportSound: (sound) => system.reportSound(sound),
    update: (dt, observer, targets, sounds) => system.update(dt, observer, targets, sounds),
    getMemory: (targetId) => system.getMemory(targetId),
    getAllMemories: () => system.getAllMemories(),
    getHighestThreat: () => system.getHighestThreat(),
    clear: () => system.clear()
  };
}

/* ========================================================================= */
/* 4. aiQueryEnvironment & CoverLockRegistry                                 */
/* ========================================================================= */

/** `ai.queryEnvironment(spec)` — EQS-Lite Generator → Filter → Weighted Scorer query with optional CoverLockRegistry. */
export function aiQueryEnvironment(spec: EqsQuerySpec): EqsQueryResult {
  return queryEnvironment(spec);
}

export function createCoverLockRegistry(options?: { readonly minAgentSpacing?: number }): CoverLockRegistry {
  return new CoverLockRegistry(options);
}

/* ========================================================================= */
/* 5. aiBehaviorTree                                                         */
/* ========================================================================= */

export interface AiBehaviorTreeOptions {
  readonly blackboard?: Blackboard | Readonly<Record<string, unknown>>;
}

export interface AiBehaviorTreeHandle {
  readonly kind: "aura-ai-behavior-tree";
  readonly tree: BehaviorTree;
  readonly blackboard: Blackboard;
  readonly lastStatus: BtStatus;
  readonly lastAborts: readonly BtAbortEvent[];
  readonly activeNodeNames: readonly string[];
  tick(dt: number, data?: unknown): BtStatus;
  reset(data?: unknown): void;
}

/** `ai.behaviorTree(root, options?)` — compiled Behavior Tree with UE5 reactive conditional aborts & Blackboard. */
export function aiBehaviorTree(root: BtNodeSpec, options: AiBehaviorTreeOptions = {}): AiBehaviorTreeHandle {
  const tree = new BehaviorTree(root);
  const blackboard = options.blackboard instanceof Blackboard
    ? options.blackboard
    : new Blackboard(options.blackboard);
  return {
    kind: "aura-ai-behavior-tree",
    tree,
    blackboard,
    get lastStatus() {
      return tree.lastStatus;
    },
    get lastAborts() {
      return tree.lastAborts;
    },
    get activeNodeNames() {
      return tree.activeNodeNames;
    },
    tick: (dt, data) => tree.tick(dt, blackboard, data),
    reset: (data) => tree.reset(blackboard, data)
  };
}

/* ========================================================================= */
/* 6. aiGoap                                                                 */
/* ========================================================================= */

export interface AiGoapOptions {
  readonly actions?: readonly GoapAction[];
  readonly defaultPlanOptions?: GoapPlanOptions;
}

export interface AiGoapHandle {
  readonly kind: "aura-ai-goap";
  readonly planner: GoapPlanner;
  readonly actions: readonly GoapAction[];
  addAction(action: GoapAction): AiGoapHandle;
  removeAction(name: string): boolean;
  plan(currentState: GoapWorldState, goal: GoapWorldState, options?: GoapPlanOptions): GoapPlanResult;
}

/** `ai.goap(options?)` — backward-chaining A* GOAP planner over typed WorldState with dynamic costs. */
export function aiGoap(options: AiGoapOptions = {}): AiGoapHandle {
  const planner = new GoapPlanner(options.actions);
  const defaults = options.defaultPlanOptions;
  const handle: AiGoapHandle = {
    kind: "aura-ai-goap",
    planner,
    get actions() {
      return planner.actions;
    },
    addAction: (action) => {
      planner.addAction(action);
      return handle;
    },
    removeAction: (name) => planner.removeAction(name),
    plan: (currentState, goal, planOptions) =>
      planner.plan(currentState, goal, planOptions ? { ...defaults, ...planOptions } : defaults)
  };
  return handle;
}

/* ========================================================================= */
/* Public `ai` Namespace Object & Core Re-exports                            */
/* ========================================================================= */

export const ai = {
  navMesh: aiNavMesh,
  crowdAgents: aiCrowdAgents,
  perception: aiPerception,
  queryEnvironment: aiQueryEnvironment,
  behaviorTree: aiBehaviorTree,
  goap: aiGoap,
  createCoverLockRegistry,
  buildDestinationFlowField,
  floodFillPruneIslands
} as const;

export {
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
  bakeNavMeshFromTriangles,
  buildDestinationFlowField,
  findStraightPathFromPortals,
  floodFillPruneIslands,
  linearProgram1,
  linearProgram2,
  linearProgram3,
  queryEnvironment
};

export type {
  AiPerceptionOptions,
  BtAbortEvent,
  BtAbortMode,
  BtNodeSpec,
  BtStatus,
  BtTickContext,
  BtUtilityChildSpec,
  DestinationFlowField,
  EqsCandidate,
  EqsCoverCandidate,
  EqsFilterSpec,
  EqsGeneratorSpec,
  EqsQueryResult,
  EqsQuerySpec,
  EqsScoredCandidate,
  EqsScorerSpec,
  FlowFieldOptions,
  GoapAction,
  GoapPlanOptions,
  GoapPlanResult,
  GoapValue,
  GoapWorldState,
  HearingEvaluation,
  HearingSensorConfig,
  MemoryRecord,
  NavBvNode,
  NavMeshBakeConfig,
  NavMeshData,
  NavMeshTriangleSoup,
  NavPathQueryOptions,
  NavPathResult,
  NavPoly,
  NavPolyNeighbor,
  NavRaycastResult,
  NavVec2,
  NavVec3,
  NearestPolyResult,
  OcclusionCallback,
  OffMeshLink,
  OffMeshLinkInput,
  OffMeshLinkKind,
  OrcaAgentSpec,
  OrcaAgentState,
  OrcaCrowdOptions,
  OrcaLine,
  OrcaObstacleSegment,
  PerceptionObserverState,
  PerceptionTarget,
  SoundStimulus,
  VisionEvaluation,
  VisionSensorConfig
};
