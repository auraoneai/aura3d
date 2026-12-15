export interface MirrorReflectionOptions {
  /** Up to 16 runtime IDs (otherwise names) of horizontal surfaces.mirror receivers. An empty list selects none. */
  readonly mirrorIds?: readonly string[];
  /** Exponent applied to the distance fade. Zero disables attenuation. */
  readonly distanceFalloff?: number;
  /** Apply Schlick Fresnel (default true). */
  readonly fresnel?: boolean;
  /** Additional reflection weight, 0 to 1. */
  readonly opacity?: number;
}

export function reflectionFields(options: MirrorReflectionOptions): MirrorReflectionOptions {
  const { mirrorIds, distanceFalloff, fresnel, opacity } = options;
  if (mirrorIds !== undefined && (!Array.isArray(mirrorIds) || mirrorIds.some(id => typeof id !== "string" || !id.trim()))) {
    throw new TypeError("SSR mirrorIds must be an array of nonempty IDs");
  }
  const ids = mirrorIds && [...new Set(mirrorIds)];
  if (ids && ids.length > 16) throw new RangeError("SSR supports up to 16 mirror receivers per view");
  if (distanceFalloff !== undefined && (!Number.isFinite(distanceFalloff) || distanceFalloff < 0)) throw new RangeError("Invalid SSR distanceFalloff");
  if (opacity !== undefined && (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)) throw new RangeError("Invalid SSR opacity");
  if (fresnel !== undefined && typeof fresnel !== "boolean") throw new TypeError("Invalid SSR fresnel");
  return {
    ...(ids ? { mirrorIds: ids } : {}),
    ...(distanceFalloff !== undefined ? { distanceFalloff } : {}),
    ...(fresnel !== undefined ? { fresnel } : {}),
    ...(opacity !== undefined ? { opacity } : {})
  };
}

/** The actual visible top face of the textured mirror slab, in world space. */
export function mirrorReceiver(matrix: Float32Array): number[] {
  return [matrix[12]!, matrix[13]! + matrix[5]! / 2, matrix[14]!, Math.abs(matrix[0]!) / 2, Math.abs(matrix[10]!) / 2];
}
