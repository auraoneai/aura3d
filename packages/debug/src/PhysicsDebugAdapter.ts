import { PhysicsDebugDraw, type DebugLine, type PhysicsWorld } from "@aura3d/physics/solverless";
import type { DebugRenderLine } from "./DebugLineCanvasRenderer.js";
import { DynamicSceneHelper } from "./SceneHelpers.js";

/** Structural boundary so the debug package never loads the optional Rapier runtime. */
export interface RapierDebugSource {
  readonly disposed: boolean;
  debugSnapshot(): { readonly vertices: Float32Array; readonly colors: Float32Array };
}

function rapierLines(world: RapierDebugSource): readonly DebugRenderLine[] {
  if (world.disposed) return [];
  const { vertices, colors } = world.debugSnapshot();
  if (vertices.length % 6 !== 0 || colors.length !== vertices.length / 3 * 4) {
    throw new RangeError("Rapier debug lines require paired XYZ endpoints and RGBA colors per vertex.");
  }
  if (vertices.length / 6 > 262144) throw new RangeError("Debug helper exceeds the 262144 line limit.");
  const lines: DebugRenderLine[] = [];
  for (let v = 0, c = 0; v < vertices.length; v += 6, c += 8) {
    const x0 = vertices[v]!, y0 = vertices[v + 1]!, z0 = vertices[v + 2]!;
    const x1 = vertices[v + 3]!, y1 = vertices[v + 4]!, z1 = vertices[v + 5]!;
    const r = colors[c]!, g = colors[c + 1]!, b = colors[c + 2]!, a = colors[c + 3]!;
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(z0) ||
        !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(z1) ||
        !Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) {
      throw new RangeError("Rapier debug lines require finite coordinates and colors.");
    }
    // Rapier assigns the same color to both endpoints of each segment.
    lines.push({
      from: [x0, y0, z0],
      to: [x1, y1, z1],
      color: [r, g, b, a]
    });
  }
  return lines;
}

export type PhysicsDebugSnapshot = {
  readonly bodyCount: number;
  readonly colliderCount: number;
  readonly contactCount: number;
  readonly lines: readonly DebugLine[];
};

export type PhysicsStackEvidence = {
  readonly bodyCount: number;
  readonly dynamicBodyCount: number;
  readonly contactCount: number;
  readonly lineCount: number;
  readonly minY: number;
  readonly maxY: number;
  readonly settledCount: number;
  readonly bodyPositions: readonly {
    readonly id: number;
    readonly type: string;
    readonly position: readonly [number, number, number];
  }[];
  readonly stableHash: string;
};

export class PhysicsDebugAdapter {
  private readonly draw = new PhysicsDebugDraw();

  /**
   * Bind a live Rapier world. Call helper.update() after each physics tick or edit,
   * pass its result to DebugLineCanvasRenderer, and dispose the helper on teardown.
   * No extra simulation loop runs and the binding never owns the world.
   */
  bindRapier(world: RapierDebugSource): DynamicSceneHelper<RapierDebugSource> {
    return new DynamicSceneHelper(() => world, rapierLines, true);
  }

  buildLines(world: Pick<PhysicsWorld, "colliders" | "getBody">): readonly DebugLine[] {
    return this.draw.buildLines(world);
  }

  snapshot(world: Pick<PhysicsWorld, "colliders" | "bodies" | "getBody" | "snapshot">): PhysicsDebugSnapshot {
    return {
      bodyCount: world.bodies().length,
      colliderCount: world.colliders().length,
      contactCount: world.snapshot().contacts.length,
      lines: this.buildLines(world)
    };
  }

  stackEvidence(world: Pick<PhysicsWorld, "colliders" | "bodies" | "getBody" | "snapshot">, velocityEpsilon = 0.05): PhysicsStackEvidence {
    const snapshot = world.snapshot();
    const lines = this.buildLines(world);
    const bodyPositions = snapshot.bodies.map((body) => ({
      id: body.id,
      type: body.type,
      position: roundVec3(body.position)
    }));
    const dynamicBodies = snapshot.bodies.filter((body) => body.type === "dynamic");
    const settledCount = dynamicBodies.filter((body) => Math.hypot(body.velocity[0], body.velocity[1], body.velocity[2]) <= velocityEpsilon).length;
    const ys = snapshot.bodies.map((body) => body.position[1]);
    const evidenceWithoutHash = {
      bodyCount: snapshot.stats.bodies,
      dynamicBodyCount: dynamicBodies.length,
      contactCount: snapshot.contacts.length,
      lineCount: lines.length,
      minY: roundNumber(ys.length > 0 ? Math.min(...ys) : 0),
      maxY: roundNumber(ys.length > 0 ? Math.max(...ys) : 0),
      settledCount,
      bodyPositions
    };
    return {
      ...evidenceWithoutHash,
      stableHash: stableHash(evidenceWithoutHash)
    };
  }
}

function roundNumber(value: number, places = 6): number {
  return Number(value.toFixed(places));
}

function roundVec3(value: readonly [number, number, number]): [number, number, number] {
  return [roundNumber(value[0]), roundNumber(value[1]), roundNumber(value[2])];
}

function stableHash(value: unknown): string {
  const input = JSON.stringify(value);
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
