/**
 * Rendered fragments for the AVBD structure builders (`physics.destructible`, `physics.gpuAvbd`): one instanced
 * unit-box batch per block material, driven by {@link AvbdFragmentDriver} through `setInstanceMatrices`.
 */

import type { AvbdBodyState, AvbdMaterialPreset } from "@aura3d/physics/solverless";
import { FragmentSimDriver, writeFragmentMatrix as writeFragmentMatrixImpl, type AuraSimDriveOptions, type AuraSimFrameContext, type GpuSolverBinding, type RigidFragmentLike } from "../physics/simDrivers.js";
import { group } from "./groups.js";
import { instancedPrimitive } from "./instances.js";
import type { AuraGroupNode, AuraMaterialSpec, AuraRuntimeNodeHandle, AuraVec3 } from "./types.js";

/** One instanced unit-box node per block material; the driver streams each fragment's T·R·S into it. */
export interface FragmentBatch { readonly material: AvbdMaterialPreset; readonly bodyIndices: readonly number[]; readonly runtimeId: string }

/**
 * Drives an AVBD structure: steps it, collides fragments with the app's colliders, and writes every body pose to
 * the instanced fragment batches with `setInstanceMatrices` (one dense upload per batch, no node rebuild).
 */
export class AvbdFragmentDriver<TStats> extends FragmentSimDriver<TStats> {
  private readonly batchMatrices: Float32Array[];
  constructor(kind: string, solver: { readonly bodies: readonly AvbdBodyState[]; step(dt: number): TStats }, readonly batches: readonly FragmentBatch[], options: AuraSimDriveOptions | undefined, gpu?: GpuSolverBinding) {
    super(kind, solver, options, 2);
    this.batchMatrices = batches.map((batch) => new Float32Array(batch.bodyIndices.length * 16));
    this.gpu = gpu;
  }
  protected override publish(handle: AuraRuntimeNodeHandle, context: AuraSimFrameContext): void {
    void handle;
    const bodies = this.solver.bodies;
    const nodes = context.nodes;
    this.batches.forEach((batch, b) => {
      const matrices = this.batchMatrices[b]!;
      batch.bodyIndices.forEach((index, slot) => writeFragmentMatrixLocal(bodies[index]!, matrices, slot * 16));
      const target = nodes.get(batch.runtimeId) as (AuraRuntimeNodeHandle & { setInstanceMatrices?(m: Float32Array, count: number): unknown }) | undefined;
      if (!target || typeof target.setInstanceMatrices !== "function") throw new Error(`fragment batch "${batch.runtimeId}" is not mounted`);
      target.setInstanceMatrices(matrices, batch.bodyIndices.length);
    });
  }
}

/** Shared builder for `physics.destructible` and `physics.gpuAvbd`: group of instanced fragment batches. */
export function buildFragmentGroup(
  name: string,
  bodies: readonly AvbdBodyState[],
  pbr: Readonly<Record<AvbdMaterialPreset, AuraMaterialSpec>>,
  rootRuntimeId: string,
  position: AuraVec3 | undefined,
  userData: Record<string, unknown>
): { readonly node: AuraGroupNode; readonly batches: readonly FragmentBatch[] } {
  const byMaterial = new Map<AvbdMaterialPreset, number[]>();
  bodies.forEach((body, index) => {
    const list = byMaterial.get(body.material) ?? [];
    list.push(index);
    byMaterial.set(body.material, list);
  });
  const batches: FragmentBatch[] = [];
  const children = [...byMaterial].map(([materialName, indices]) => {
    const runtimeId = `${rootRuntimeId}-${materialName}`;
    batches.push({ material: materialName, bodyIndices: indices, runtimeId });
    return instancedPrimitive("box", {
      name: `${name}-${materialName}-fragments`,
      size: [1, 1, 1],
      transforms: indices.map((index) => {
        const body = bodies[index]!;
        return {
          position: [...body.position] as AuraVec3,
          quaternion: [...body.rotation] as [number, number, number, number],
          scale: [body.halfExtents[0] * 2, body.halfExtents[1] * 2, body.halfExtents[2] * 2] as AuraVec3
        };
      }),
      material: pbr[materialName],
      castShadow: materialName !== "glass",
      receiveShadow: true,
      // Fragments fly well outside the rest-pose bounds once welds break.
      frustumCulled: false
    }).runtime({ id: runtimeId }).toJSON();
  });
  const node = group(name, children, { position, userData }).runtime({ id: rootRuntimeId }).toJSON();
  return { node, batches };
}

function writeFragmentMatrixLocal(body: RigidFragmentLike, out: Float32Array, o: number): void {
  writeFragmentMatrixImpl(body, out, o);
}

