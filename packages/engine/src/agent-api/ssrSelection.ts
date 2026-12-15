export interface MirrorReflectionOptions {
  /** Up to 16 runtime IDs (otherwise names) of surfaces.mirror receivers. An empty list selects none. */
  readonly mirrorIds?: readonly string[];
  /** Exponent applied to the distance fade. Zero disables attenuation. */
  readonly distanceFalloff?: number;
  /** Apply Schlick Fresnel (default true). */
  readonly fresnel?: boolean;
  /** Additional reflection weight, 0 to 1. */
  readonly opacity?: number;
  /** Sample one spatially stratified GGX microfacet per pixel. */
  readonly stochastic?: boolean;
}

export function reflectionFields(options: MirrorReflectionOptions): MirrorReflectionOptions {
  const { mirrorIds, distanceFalloff, fresnel, opacity, stochastic } = options;
  if (mirrorIds !== undefined && (!Array.isArray(mirrorIds) || mirrorIds.some(id => typeof id !== "string" || !id.trim()))) {
    throw new TypeError("SSR mirrorIds must be an array of nonempty IDs");
  }
  const ids = mirrorIds && [...new Set(mirrorIds)];
  if (ids && ids.length > 16) throw new RangeError("SSR supports up to 16 mirror receivers per view");
  if (distanceFalloff !== undefined && (!Number.isFinite(distanceFalloff) || distanceFalloff < 0)) throw new RangeError("Invalid SSR distanceFalloff");
  if (opacity !== undefined && (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)) throw new RangeError("Invalid SSR opacity");
  if (fresnel !== undefined && typeof fresnel !== "boolean") throw new TypeError("Invalid SSR fresnel");
  if (stochastic !== undefined && typeof stochastic !== "boolean") throw new TypeError("Invalid SSR stochastic");
  return {
    ...(stochastic !== undefined ? { stochastic } : {}),
    ...(ids ? { mirrorIds: ids } : {}),
    ...(distanceFalloff !== undefined ? { distanceFalloff } : {}),
    ...(fresnel !== undefined ? { fresnel } : {}),
    ...(opacity !== undefined ? { opacity } : {})
  };
}

/** Reciprocal basis maps world offsets to signed distances along each
 * pane dimension, even for a skewed pane under nonuniform parent scale. */
export function mirrorReceiver(matrix: Float32Array): number[] {
  const x = Array.from(matrix.slice(0, 3));
  const y = Array.from(matrix.slice(4, 7));
  const w = Math.hypot(...x), h = Math.hypot(...y);
  const u = x.map(v => v / w), v = y.map(a => a / h);
  const c = u.reduce((sum, a, i) => sum + a * v[i]!, 0);
  const d = 1 - c * c;
  if (!(d > 1e-10)) throw new RangeError("Degenerate SSR receiver");
  return [matrix[12]!, matrix[13]!, matrix[14]!, w / 2, h / 2,
    ...u.map((a, i) => (a - c * v[i]!) / d), ...v.map((a, i) => (a - c * u[i]!) / d)];
}
