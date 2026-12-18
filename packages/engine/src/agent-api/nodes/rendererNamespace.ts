import { renderer as baseRenderer } from "../rendererDiagnostics.js";
import { rendererUpscaler } from "./upscalerAndDenoiser.js";
import { rendererPathTrace } from "./frontierSystems.js";
import { rendererResidency } from "./directingPack.js";
import { rendererVirtualGeometry } from "./virtualGeometry.js";

export const renderer = {
  ...baseRenderer,
  /** Aura3D 6.4.2 — Temporal super-resolution upscaler (`FSR3` / `TAAU` / `DLSS-hook` / `WebGL2` fallback). */
  upscaler: rendererUpscaler,
  /** Aura3D 6.4.2 — Progressive WebGPU compute path tracer with BVH, MIS & SVGF denoiser. */
  pathTrace: rendererPathTrace,
  /** Aura3D 6.4.2 — Static GPU mesh buffer residency tracker & VRAM budget enforcer. */
  residency: rendererResidency,
  /** Aura3D 6.4.2 — Virtualized Nanite-class meshlet DAG & hardware/software visibility buffer pipeline. */
  virtualGeometry: rendererVirtualGeometry
} as const;
