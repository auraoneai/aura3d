import type { AuraShadowOptions } from "../../contracts/lighting.js";

/** The per-light shadow settings of a spot / point descriptor, validated (`SHADOW_CAMERA_INVALID`). */
export function resolveLocalShadowSettings(options: {
  readonly mapSize?: unknown;
  readonly camera?: unknown;
  readonly autoUpdate?: unknown;
  readonly needsUpdate?: unknown;
} & Pick<AuraShadowOptions, "filter" | "softness" | "filterQuality" | "intensity" | "bias" | "normalBias" | "normalBiasUnits"> | undefined) {
  const camera = options?.camera as { readonly near?: unknown; readonly far?: unknown; readonly focus?: unknown } | undefined;
  const positive = (value: unknown, name: string): number | undefined => {
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new RangeError(`SHADOW_CAMERA_INVALID: shadow.camera.${name} must be a finite number > 0, got ${String(value)}`);
    }
    return value;
  };
  if (camera !== undefined && (camera === null || typeof camera !== "object")) {
    throw new RangeError(`SHADOW_CAMERA_INVALID: shadow.camera must be { near?, far? }, got ${String(camera)}`);
  }
  const near = positive(camera?.near, "near");
  const far = positive(camera?.far, "far");
  if (near !== undefined && far !== undefined && near >= far) {
    throw new RangeError(`SHADOW_CAMERA_INVALID: shadow.camera.near (${near}) must be less than far (${far})`);
  }
  const focus = positive(camera?.focus, "focus");
  if (focus !== undefined && focus > 1) throw new RangeError(`SHADOW_CAMERA_INVALID: shadow.camera.focus must be in (0, 1], got ${focus}`);
  const dimensions = options?.mapSize;
  const width = Array.isArray(dimensions) ? dimensions[0] : dimensions;
  const height = Array.isArray(dimensions) ? dimensions[1] : undefined;
  if (dimensions !== undefined && (!Number.isSafeInteger(width) || width <= 0 ||
      (Array.isArray(dimensions) && (dimensions.length !== 2 || !Number.isSafeInteger(height) || height <= 0)))) {
    throw new RangeError("SHADOW_MAP_SIZE_INVALID: expected a positive integer or [width, height]");
  }
  const { intensity, bias, normalBias, normalBiasUnits } = options ?? {};
  for (const value of [intensity, bias, normalBias]) {
    if (value !== undefined && !Number.isFinite(value)) throw new RangeError("SHADOW_RECEIVER_INVALID: expected finite receiver settings");
  }
  if (normalBiasUnits !== undefined && normalBiasUnits !== "world" && normalBiasUnits !== "texel") throw new RangeError("SHADOW_RECEIVER_INVALID: expected world or texel");
  const { filter, softness, filterQuality, autoUpdate, needsUpdate } = options ?? {};
  if (filter !== undefined && filter !== "pcf" && filter !== "pcss" && filter !== "hard" && filter !== "vsm") {
    throw new RangeError("SHADOW_FILTER_INVALID: expected pcf, pcss, hard, or vsm");
  }
  if (softness !== undefined && (!Number.isFinite(softness) || softness < 0)) throw new RangeError("SHADOW_SOFTNESS_INVALID: expected a finite nonnegative radius");
  if (filterQuality !== undefined && filterQuality !== "economy" && filterQuality !== "balanced" && filterQuality !== "quality") throw new RangeError("SHADOW_FILTER_QUALITY_INVALID");
  if (autoUpdate !== undefined && typeof autoUpdate !== "boolean") throw new TypeError("SHADOW_AUTO_UPDATE_INVALID: expected boolean");
  if (needsUpdate !== undefined && typeof needsUpdate !== "boolean") throw new TypeError("SHADOW_NEEDS_UPDATE_INVALID: expected boolean");
  return {
    ...(filter !== undefined ? { filter } : {}),
    ...(softness !== undefined ? { softness } : {}),
    ...(filterQuality !== undefined ? { filterQuality } : {}),
    ...(autoUpdate !== undefined ? { autoUpdate } : {}),
    ...(needsUpdate !== undefined ? { needsUpdate } : {}),
    ...(width !== undefined ? { mapSize: width as number } : {}),
    ...(height !== undefined ? { mapHeight: height as number } : {}),
    ...(near !== undefined ? { near } : {}),
    ...(far !== undefined ? { far } : {}),
    ...(focus !== undefined ? { focus } : {}),
    ...(intensity !== undefined ? { intensity: Math.max(0, Math.min(1, intensity)) } : {}),
    ...(bias !== undefined ? { bias } : {}),
    ...(normalBias !== undefined ? { normalBias: Math.max(0, normalBias) } : {}),
    ...(normalBiasUnits !== undefined ? { normalBiasUnits } : {})
  };
}
