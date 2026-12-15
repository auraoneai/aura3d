/** Rotation is yaw in radians. These controls adjust the bound environment without replacing its textures. */
export interface SceneEnvironmentSettings {
  readonly intensity?: number;
  readonly rotation?: number;
}

export interface SceneBackgroundSettings extends SceneEnvironmentSettings {
  /** Fraction of the specular cube mip chain, from sharp (0) to fully blurred (1). */
  readonly blur?: number;
}

export interface SceneFogSettings {
  readonly mode: "linear" | "exponential" | "exponential-squared";
  readonly color: readonly [number, number, number];
  readonly near: number;
  readonly far: number;
  readonly density: number;
}

export function updateEnvironment<T extends SceneBackgroundSettings>(previous: T | undefined, patch: T): T {
  const value = { ...previous, ...patch };
  if (value.rotation !== undefined && !Number.isFinite(value.rotation)) throw new RangeError("Expected finite scene rotation");
  if (value.intensity !== undefined && (!Number.isFinite(value.intensity) || value.intensity < 0)) throw new RangeError("Invalid scene intensity");
  if (value.blur !== undefined && (!Number.isFinite(value.blur) || value.blur < 0 || value.blur > 1)) throw new RangeError("Scene blur must be in [0, 1]");
  return Object.freeze(value);
}

export function validatedFog(fog: SceneFogSettings): SceneFogSettings {
  if (!["linear", "exponential", "exponential-squared"].includes(fog.mode) || fog.color.length !== 3 ||
      ![...fog.color, fog.near, fog.far, fog.density].every(Number.isFinite) ||
      fog.near < 0 || fog.far <= fog.near || fog.density < 0) throw new RangeError("Invalid scene fog");
  return Object.freeze({ ...fog, color: Object.freeze([...fog.color] as [number, number, number]) });
}
