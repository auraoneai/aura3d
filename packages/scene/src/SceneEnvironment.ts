/** Radians. Scalar yaw is shorthand for [0, yaw, 0]. Applied to the environment in X, Y, Z order. */
export type EnvironmentRotation = number | readonly [pitch: number, yaw: number, roll: number];

export function validateEnvironmentRotation(value: EnvironmentRotation): EnvironmentRotation {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value) && value.length === 3 && [value[0], value[1], value[2]].every(Number.isFinite)) {
    return Object.freeze([value[0], value[1], value[2]] as [number, number, number]);
  }
  throw new RangeError("Expected finite scene rotation in radians (yaw or [pitch, yaw, roll])");
}

/** Inverse Euler rotation for world-to-probe lookups. Column-major homogeneous matrix. */
export function environmentLookupMatrix(rotation: EnvironmentRotation): Float32Array {
  const [x, y, z] = typeof rotation === "number" ? [0, rotation, 0] as const : rotation;
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  return new Float32Array([
    cy*cz, -cx*sz + sx*sy*cz, sx*sz + cx*sy*cz, 0,
    cy*sz, cx*cz + sx*sy*sz, -sx*cz + cx*sy*sz, 0,
    -sy, sx*cy, cx*cy, 0,
    0, 0, 0, 1
  ]);
}

export interface SceneEnvironmentSettings {
  readonly intensity?: number;
  readonly rotation?: EnvironmentRotation;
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
  const rotation = value.rotation === undefined ? undefined : validateEnvironmentRotation(value.rotation);
  if (value.intensity !== undefined && (!Number.isFinite(value.intensity) || value.intensity < 0)) throw new RangeError("Invalid scene intensity");
  if (value.blur !== undefined && (!Number.isFinite(value.blur) || value.blur < 0 || value.blur > 1)) throw new RangeError("Scene blur must be in [0, 1]");
  return Object.freeze(rotation === undefined ? value : { ...value, rotation });
}

export function validatedFog(fog: SceneFogSettings): SceneFogSettings {
  if (!["linear", "exponential", "exponential-squared"].includes(fog.mode) || fog.color.length !== 3 ||
      ![...fog.color, fog.near, fog.far, fog.density].every(Number.isFinite) ||
      fog.near < 0 || fog.far <= fog.near || fog.density < 0) throw new RangeError("Invalid scene fog");
  return Object.freeze({ ...fog, color: Object.freeze([...fog.color] as [number, number, number]) });
}
