import { renderer as baseRenderer } from "../rendererDiagnostics.js";
import { rendererUpscaler } from "../packs/upscalerAndDenoiser.js";
import { rendererPathTrace } from "../packs/frontierSystems.js";
import { rendererResidency } from "../packs/directingPack.js";
import { rendererVirtualGeometry } from "../packs/virtualGeometry.js";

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
