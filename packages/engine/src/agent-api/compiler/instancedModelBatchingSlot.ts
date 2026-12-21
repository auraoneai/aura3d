/**
 * Lazy slot for the `instances.model` draw-option runtime (`instances-model/InstancedModelBatching.ts`). The module
 * loads only when a mounted scene has a model node with `instanceLod` or `instanceBatching`; the per-frame render
 * input reads the loaded module synchronously.
 */
import type { AuraModelNode, AuraSceneNode } from "../nodes/types.js";

type BatchingModule = typeof import("../../instances-model/InstancedModelBatching.js");

let loaded: BatchingModule | undefined;
let loading: Promise<BatchingModule> | undefined;

export function instancedModelBatchingModule(): BatchingModule | undefined {
  return loaded;
}

export function nodeUsesInstancedModelBatching(node: AuraSceneNode | AuraModelNode): boolean {
  return node.kind === "model" && Array.isArray((node as AuraModelNode).instances)
    && ((node as AuraModelNode).instanceLod !== undefined || (node as AuraModelNode).instanceBatching !== undefined);
}

export function ensureInstancedModelBatching(): Promise<BatchingModule> {
  return loading ??= import("../../instances-model/InstancedModelBatching.js").then((module) => (loaded = module));
}

/** Release a retired actor's batch resources (no-op when the module never loaded). */
export function retireInstancedModelBatch(key: object): void {
  loaded?.disposeInstancedModelBatch(key);
}
