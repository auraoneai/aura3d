// Aura3D 6.4.2 solver-free GPU physics, destruction, rope, and Pacejka vehicle extensions.
// Kept out of `physics-core.ts` so `createAuraAppCore` does not retain unused physics solvers.

import { physicsDeformable, physicsGpuAvbd, physicsMpm } from "./gpuPhysicsPack.js";
import { physicsRope, physicsShatter } from "../world/destructionAndSdf.js";
import { physicsVehicle } from "../packs/frontierSystems.js";

export const physicsV64Extensions = {
  /** WebGPU 3-level multigrid deformable mesh (`softbody | hairRods | tearingCloth`). */
  deformable: physicsDeformable,
  /** 100k-particle WebGPU MLS-MPM continuum solver (`snow | sand | jelly | ink | mud`). */
  mpm: physicsMpm,
  /** Graph-colored parallel GPU AVBD structural destruction solver. */
  gpuAvbd: physicsGpuAvbd,
  /** 3D/2.5D Voronoi mesh fracturing & rigid debris shatter solver. */
  shatter: physicsShatter,
  /** XPBD rope/cable/chain/hose/vine solver with Bishop-frame skinning. */
  rope: physicsRope,
  /** Pacejka Magic Formula tire & suspension vehicle dynamics kit. */
  vehicle: physicsVehicle
} as const;
