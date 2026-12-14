/** World-space shared authoring inputs. RGB triples are scene-linear, wind is in m/s. */
type Triple = readonly [number, number, number];
export interface AuraEnvironmentOptions {
  readonly sunDirection?: Triple;
  readonly sunIlluminanceLux?: number;
  readonly sunColor?: Triple;
  readonly sky?: Triple;
  readonly visibilityMeters?: number;
  readonly wind?: Triple;
  readonly heightAt?: (x: number, z: number) => number;
  readonly waterLevel?: number;
  readonly seed?: number;
}
export interface AuraEnvironmentProfile extends Required<AuraEnvironmentOptions> {
  readonly version: 1;
}
export interface AuraEnvironmentFrame extends AuraEnvironmentProfile {
  readonly timeSeconds: number;
  readonly previousTimeSeconds: number;
}

function triple(name: string, value: Triple, positive = false): Triple {
  if (value.length !== 3 || !value.every(x => Number.isFinite(x) && (!positive || x >= 0))) {
    throw new RangeError(`world.environmentProfile: invalid ${name}`);
  }
  return Object.freeze([value[0], value[1], value[2]]);
}

export function environmentProfile(options: AuraEnvironmentOptions = {}): AuraEnvironmentProfile {
  const direction = triple("sunDirection", options.sunDirection ?? [-0.68, 0.62, -0.39]);
  const length = Math.hypot(...direction);
  const visibilityMeters = options.visibilityMeters ?? 1200;
  const waterLevel = options.waterLevel ?? 0;
  const sunIlluminanceLux = options.sunIlluminanceLux ?? 10000;
  const seed = options.seed ?? 1414;
  if (length < 1e-8 || !Number.isFinite(length) || !(visibilityMeters > 0) ||
    ![visibilityMeters, waterLevel, sunIlluminanceLux].every(Number.isFinite) || sunIlluminanceLux < 0 ||
    !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError("world.environmentProfile: invalid profile");
  return Object.freeze({
    version: 1 as const,
    sunDirection: triple("sunDirection", [direction[0] / length, direction[1] / length, direction[2] / length]),
    sunIlluminanceLux, visibilityMeters, seed, waterLevel,
    sunColor: triple("sunColor", options.sunColor ?? [1, 1, 1], true),
    sky: triple("sky", options.sky ?? [0.42, 0.66, 0.82], true),
    wind: triple("wind", options.wind ?? [0, 0, 0]),
    heightAt: options.heightAt ?? (() => 0)
  });
}

/** Explicit time makes rewinding deterministic. No shared wall clock or mutable profile state. */
export function environmentFrame(profile: AuraEnvironmentProfile, timeSeconds: number, previousTimeSeconds = timeSeconds): AuraEnvironmentFrame {
  if (!Number.isFinite(timeSeconds) || !Number.isFinite(previousTimeSeconds)) throw new RangeError("world.environmentFrame: invalid time");
  return Object.freeze({ ...profile, timeSeconds, previousTimeSeconds });
}
