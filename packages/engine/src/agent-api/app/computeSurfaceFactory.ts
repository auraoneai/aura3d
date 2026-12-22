import type { AuraBackend } from "../nodes/types.js";
import type { AuraComputeDeviceSource, AuraComputeSurface } from "../nodes/compute.js";

/** Global registry slot nodes/compute.ts fills with `createComputeSurface` when it is evaluated. */
export const COMPUTE_SURFACE_FACTORY = Symbol.for("aura3d.compute.surfaceFactory");

export type ComputeSurfaceFactory = (
  backend: () => AuraBackend | "unmounted",
  selectedDevice?: () => AuraComputeDeviceSource | undefined
) => AuraComputeSurface;
