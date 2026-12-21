/**
 * Shared per-frame helpers for the lazily loaded world-system handlers (`worldSystemHandlers.ts`,
 * `worldFieldHandlers.ts`): frame deltas, visibility, world matrices and runtime-node positions.
 */
import type { SceneCompileContext } from "../../contracts/compiler.js";
import type { AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry, AuraTransformSpec, AuraVec3 } from "../nodes/types.js";
import { runtimeNodeEffectiveVisibility, runtimeNodeQueryState } from "../runtimeNodeQuerySeam.js";
import { localMatrixOf } from "../sceneGraph.js";
import { worldTransformOf } from "./sceneGraph.js";

export interface TimeTracker { last: number | null }

/** Compiler time arrives in milliseconds; returns a clamped frame delta in seconds. */
export function frameDelta(tracker: TimeTracker, timeMs: number): number {
  const now = Number.isFinite(timeMs) ? Math.max(0, timeMs / 1000) : 0;
  const previous = tracker.last;
  tracker.last = now;
  if (previous === null) return 0;
  const dt = now - previous;
  return dt > 0 ? Math.min(dt, 0.1) : 0;
}

export type TransformNode = AuraTransformSpec & { readonly visible?: boolean; readonly options?: { readonly position?: AuraVec3 } };

export function visible(node: TransformNode, handle: AuraRuntimeNodeHandle | undefined): boolean {
  if (handle && "snapshot" in handle) return runtimeNodeEffectiveVisibility(handle);
  return node.visible !== false;
}

export function worldMatrixOf(node: TransformNode, handle: AuraRuntimeNodeHandle | undefined): Float32Array {
  if (handle && "snapshot" in handle) {
    const world = runtimeNodeQueryState(handle)?.worldMatrix;
    if (world) return world;
  }
  const flattened = !handle ? worldTransformOf(node)?.matrix : undefined;
  if (flattened) return Float32Array.from(flattened);
  return localMatrixOf({
    ...node,
    position: handle?.position ?? node.position ?? node.options?.position,
    rotation: handle?.rotation ?? node.rotation,
    scale: handle?.scale ?? node.scale
  }, new Float32Array(16));
}

export function registryOf(ctx: SceneCompileContext): AuraRuntimeNodeRegistry | undefined {
  return (ctx as SceneCompileContext & { readonly runtimeNodes?: AuraRuntimeNodeRegistry }).runtimeNodes;
}

/** World position of a runtime node id, or `undefined` when it is not mounted. */
export function runtimeWorldPosition(ctx: SceneCompileContext, id: string): AuraVec3 | undefined {
  const handle = registryOf(ctx)?.get(id) as (AuraRuntimeNodeHandle & { getWorldPosition?: () => AuraVec3 }) | undefined;
  if (!handle) return undefined;
  return handle.getWorldPosition ? handle.getWorldPosition() : handle.position;
}

