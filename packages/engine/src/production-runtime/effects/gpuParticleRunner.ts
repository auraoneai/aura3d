/**
 * The runner behind `effects.gpuParticles`, loaded only for scenes that have such a node: it brings the WebGPU compute
 * context, the scene kernel and the WebGL2 transform-feedback path. `ensureOptionalLanesForScene` awaits it before the
 * scene mounts; a node added later starts emitting once it has loaded.
 */
import type { GpuComputeParticleRunner } from "@aura3d/rendering";

let runnerClass: typeof GpuComputeParticleRunner | undefined;

/** The runner class, or `undefined` until `loadGpuParticleRunner` has resolved. */
export function gpuParticleRunner(): typeof GpuComputeParticleRunner | undefined {
  return runnerClass;
}

export async function loadGpuParticleRunner(): Promise<typeof GpuComputeParticleRunner> {
  return runnerClass ??= (await import("../../agent-api/lazy/gpuParticlesLazy.js")).GpuComputeParticleRunner;
}
