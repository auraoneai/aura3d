/**
 * Leaf seam for reading a mounted runtime node's effective visibility and world matrix from compiler
 * handlers without importing `app/runtimeNodes.ts` (layering: compiler/ may not value-import app/).
 *
 * `app/runtimeNodes.ts` registers the implementation when it evaluates. Only that module creates the
 * mounted handles these queries answer for, so before it registers no such handle exists, and the
 * defaults (the handle's own `visible` flag, no query state) are the exact answer.
 */
import type { AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry, AuraSceneNode } from "./nodes/types.js";

interface RuntimeNodeQueryProvider {
  effectiveVisibility(handle: AuraRuntimeNodeHandle): boolean;
  worldMatrix(handle: AuraRuntimeNodeHandle): Float32Array | undefined;
  handleForSceneNode(registry: AuraRuntimeNodeRegistry | undefined, node: AuraSceneNode): AuraRuntimeNodeHandle | undefined;
}

let provider: RuntimeNodeQueryProvider | undefined;

/** Called once by `app/runtimeNodes.ts`, the owner of mounted-node state. */
export function registerRuntimeNodeQueryProvider(next: RuntimeNodeQueryProvider): void {
  provider = next;
}

/** False when the handle or any live parent is hidden or disposed (same as `app/runtimeNodes.ts`). */
export function runtimeNodeEffectiveVisibility(handle: AuraRuntimeNodeHandle): boolean {
  return provider ? provider.effectiveVisibility(handle) : handle.visible !== false;
}

/** World matrix of a visible mounted handle, or `undefined` when hidden or not a mounted handle. */
export function runtimeNodeQueryState(handle: AuraRuntimeNodeHandle): { readonly worldMatrix: Float32Array } | undefined {
  const worldMatrix = provider?.worldMatrix(handle);
  return worldMatrix ? { worldMatrix } : undefined;
}

/** Live (not disposed) runtime handle the registry mounted for a scene node, or `undefined`. */
export function runtimeNodeHandleForSceneNode(registry: AuraRuntimeNodeRegistry | undefined, node: AuraSceneNode): AuraRuntimeNodeHandle | undefined {
  return provider?.handleForSceneNode(registry, node);
}
