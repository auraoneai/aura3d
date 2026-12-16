import type { AuraBatchedGeometryInput } from "./batchedState.js";
import type { AuraInstanceAttributeOptions } from "./instanceAttributes.js";
import type { AuraInstancedMeshHandle } from "./instancedMesh.js";
import type { AuraMaterialSpec } from "./types.js";

export type InstancedMeshFactory = (
  geometry: AuraBatchedGeometryInput,
  material: AuraMaterialSpec | undefined,
  count: number,
  options?: AuraInstanceAttributeOptions
) => AuraInstancedMeshHandle;

let instancedMeshFactoryImpl: InstancedMeshFactory | undefined;

export function registerInstancedMeshFactory(fn: InstancedMeshFactory): void {
  instancedMeshFactoryImpl = fn;
}

export function instancedMeshFactory(): InstancedMeshFactory {
  if (instancedMeshFactoryImpl === undefined) {
    throw new Error("aura3d: instances.mesh unavailable — the instancedMesh module was not loaded; import the engine entry.");
  }
  return instancedMeshFactoryImpl;
}
