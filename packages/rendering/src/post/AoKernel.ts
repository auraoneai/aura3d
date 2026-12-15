/** Distances are measured in view-space metres, including the SSAO rejection interval. */
export interface AoKernelControls {
  readonly thickness?: number;
  readonly distanceExponent?: number;
  readonly normalSource?: "depth" | "shading";
  readonly output?: "raw" | "filtered" | "composite";
  readonly samples?: number;
  readonly noiseSeed?: number;
  readonly minDistance?: number;
  readonly maxDistance?: number;
}

export function resolveAoKernel(options: AoKernelControls & {
  mode?: string; directions?: number; steps?: number; radius?: number;
}) {
  const finite = (value: number | undefined, fallback: number) => Number.isFinite(value) ? value! : fallback;
  const ssao = options.mode === "ssao";
  const directions = options.directions === 2 ? 2 : 4;
  const steps = options.steps === 6 ? 6 : 4;
  const samples = ssao ? Math.max(1, Math.min(64, Math.round(finite(options.samples, 16)))) : directions * steps * 2;
  return {
    ssao, directions, steps, samples,
    label: ssao ? `ssao-${samples}` : `gtao-${directions}x${steps}`,
    thickness: Math.max(0, finite(options.thickness, 1)),
    exponent: Math.max(0.0001, finite(options.distanceExponent, 1)),
    seed: Math.trunc(finite(options.noiseSeed, 0)) & 0xffffff,
    min: Math.max(0, finite(options.minDistance, 0)),
    max: Math.max(0, finite(options.maxDistance, finite(options.radius, 0.35))),
    raw: options.output === "raw",
    visualize: options.output === "raw" || options.output === "filtered",
    shading: options.normalSource === "shading"
  };
}
