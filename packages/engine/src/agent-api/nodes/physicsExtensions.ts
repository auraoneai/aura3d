// Aura3D 6.4.0 solver-free GPU physics, destruction, rope, and Pacejka vehicle extensions.
// Kept out of `physics-core.ts` so `createAuraAppCore` does not retain unused physics solvers.

import { physicsDeformable, physicsGpuAvbd, physicsMpm } from "./gpuPhysicsPack.js";
import { physicsRope, physicsShatter } from "../world/destructionAndSdf.js";
import { physicsVehicle } from "./frontierSystems.js";

export const physicsV64Extensions = {
  /** Aura3D 6.4.0 — WebGPU 3-level multigrid deformable mesh (`softbody | hairRods | tearingCloth`). */
  deformable: physicsDeformable,
  /** Aura3D 6.4.0 — 100k-particle WebGPU MLS-MPM continuum solver (`snow | sand | jelly | ink | mud`). */
  mpm: physicsMpm,
  /** Aura3D 6.4.0 — Graph-colored parallel GPU AVBD structural destruction solver. */
  gpuAvbd: physicsGpuAvbd,
  /** Aura3D 6.4.0 — 3D/2.5D Voronoi mesh fracturing & rigid debris shatter solver. */
  shatter: physicsShatter,
  /** Aura3D 6.4.0 — XPBD rope/cable/chain/hose/vine solver with Bishop-frame skinning. */
  rope: physicsRope,
  /** Aura3D 6.4.0 — Pacejka Magic Formula tire & suspension vehicle dynamics kit. */
  vehicle: physicsVehicle
} as const;
