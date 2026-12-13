import { PhysicsDebugDraw, type DebugLine, type PhysicsWorld } from "@aura3d/physics/solverless";
import type { DebugRenderLine } from "./DebugLineCanvasRenderer.js";
import { DynamicSceneHelper } from "./SceneHelpers.js";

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

  bindRapier(world: {
    debugSnapshot(): { readonly vertices: Float32Array; readonly colors: Float32Array };
  }): DynamicSceneHelper<ReturnType<typeof world.debugSnapshot>> {
    return new DynamicSceneHelper(() => world.debugSnapshot(), rapierLines);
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

function rapierLines({ vertices, colors }: { readonly vertices: Float32Array; readonly colors: Float32Array }): readonly DebugRenderLine[] {
  if (vertices.length % 6 !== 0 || colors.length !== vertices.length / 3 * 4) {
    throw new RangeError("Rapier debug buffers must contain XYZ vertex pairs and one RGBA color per vertex.");
  }
  const count = vertices.length / 6;
  if (count > 262144) throw new RangeError("Rapier debug helper exceeds the 262144 line limit.");
  return Array.from({ length: count }, (_, line) => {
    const v = line * 6;
    const c = line * 8;
    return {
      from: [vertices[v]!, vertices[v + 1]!, vertices[v + 2]!],
      to: [vertices[v + 3]!, vertices[v + 4]!, vertices[v + 5]!],
      color: [colors[c]!, colors[c + 1]!, colors[c + 2]!, colors[c + 3]!]
    };
  });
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
