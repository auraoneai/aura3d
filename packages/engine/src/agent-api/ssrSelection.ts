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
  /** Optional linear RGB lat-long map for misses. Use on receivers without
   * forward IBL. Increment revision after editing RGB in place. */
  readonly missEnvironment?: { readonly width: number; readonly height: number; readonly rgb: readonly number[]; readonly revision: number };
}

export function reflectionFields(options: MirrorReflectionOptions): MirrorReflectionOptions {
  const { mirrorIds, distanceFalloff, fresnel, opacity, stochastic, missEnvironment } = options;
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
    ...(missEnvironment !== undefined ? { missEnvironment } : {}),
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

/** For a custom cutout, test barycentric coordinates for each actual triangle.
 * The final scalar distinguishes a triangle from the default centred rectangle. */
export function mirrorFootprint(matrix: Float32Array, geometry?: readonly (readonly [number, number])[]): number[][] {
  if (!geometry) return [mirrorReceiver(matrix)];
  const result: number[][] = [];
  for (let i = 0; i < geometry.length; i += 3) {
    const [ax, ay] = geometry[i]!, [bx, by] = geometry[i + 1]!, [cx, cy] = geometry[i + 2]!;
    if (Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) < 1e-10) continue;
    const triangle = matrix.slice();
    for (let j = 0; j < 3; j++) {
      const x = matrix[j]!, y = matrix[j + 4]!;
      triangle[j] = x * (bx - ax) + y * (by - ay);
      triangle[j + 4] = x * (cx - ax) + y * (cy - ay);
      triangle[j + 12] = matrix[j + 12]! + x * (ax - 0.5) + y * (ay - 0.5);
    }
    result.push([...mirrorReceiver(triangle), 1]);
  }
  return result;
}
