import type { WebXRLightSample } from "@aura3d/input";
import type { AuraLightPatch } from "../nodes/types/runtime.js";
import type { AuraXRRuntime } from "./types.js";

/** Anything that can be retuned with a light patch, such as a light node handle from `app.nodes`. */
export interface AuraXRLightTarget {
  setLight?(patch: AuraLightPatch): unknown;
}

export interface AuraXREstimatedLightOptions {
  /** Receives the primary light: aim direction, colour and intensity. */
  readonly directional?: AuraXRLightTarget;
  /** Apply linear SH coefficients and the native reflection texture before drawing. */
  readonly environment?: {
    capture(): unknown;
    bind(sphericalHarmonics: readonly number[], reflectionCubeMap: unknown): void;
    restore(previous: unknown): void;
  };
  /** Receives the uniform (band 0) irradiance of the spherical harmonics as colour and intensity. */
  readonly ambient?: AuraXRLightTarget;
  /** Values written back when the estimate is lost, the reference space resets, the session ends or the helper is disposed. */
  readonly authored?: { readonly directional?: AuraLightPatch; readonly ambient?: AuraLightPatch };
  readonly onEstimationStart?: () => void;
  readonly onEstimationEnd?: () => void;
}

/** A light estimate converted to the units a light patch takes. Colours are sRGB hex strings. */
export interface AuraXRLightEstimate {
  /** Unit vector the primary light shines along (from the light towards the scene); null when the device reports none. */
  readonly direction: readonly [number, number, number] | null;
  readonly color: string | null;
  readonly intensity: number | null;
  readonly ambientColor: string | null;
  readonly ambientIntensity: number | null;
  /** The nine RGB coefficients (27 numbers) as the device reported them. */
  readonly sphericalHarmonics: readonly number[];
}

export interface AuraXREstimatedLight {
  /** True while the latest frame carried a usable estimate. */
  readonly estimating: boolean;
  readonly estimate: AuraXRLightEstimate | null;
  update(light: WebXRLightSample | null, reflectionCubeMap?: unknown): void;
  /** Write the authored values back and stop estimating until the next estimate. */
  restore(): void;
  dispose(): void;
}

/** Band-0 irradiance factor of an SH9 probe (three's `SphericalHarmonics3.getIrradianceAt`). */
const SH_IRRADIANCE_L0 = 0.886227;

/**
 * three.js `XREstimatedLight` conversion: the intensity is the largest RGB
 * channel (at least 1) and the colour is the RGB divided by it, so a bright
 * estimate keeps its hue. The WebXR direction points from the scene to the
 * light, so the aim is its negation.
 */
export function resolveXRLightEstimate(light: WebXRLightSample): AuraXRLightEstimate | null {
  const primary = light.intensity ? splitIntensity(light.intensity) : null;
  const sh = light.sphericalHarmonics;
  const ambient = sh.length >= 3 ? splitIntensity([sh[0]! * SH_IRRADIANCE_L0, sh[1]! * SH_IRRADIANCE_L0, sh[2]! * SH_IRRADIANCE_L0]) : null;
  const direction = light.direction ? unitAim(light.direction) : null;
  if (!primary && !ambient) return null;
  return {
    direction,
    color: primary?.color ?? null,
    intensity: primary?.intensity ?? null,
    ambientColor: ambient?.color ?? null,
    ambientIntensity: ambient?.intensity ?? null,
    sphericalHarmonics: [...sh]
  };
}

/**
 * Applies the AR light estimate of each frame to light targets and restores
 * the authored values when the estimate goes away. Use `attachXREstimatedLight`
 * to drive it from `app.xr`.
 *
 * @example
 * import { xr } from "@aura3d/engine";
 *
 * declare const sun: { setLight?(patch: { intensity?: number; color?: string; direction?: readonly [number, number, number] }): void };
 * const light = xr.createEstimatedLight({ directional: sun, authored: { directional: { intensity: 1, color: "#ffffff" } } });
 * light.update({ direction: [0, 1, 0], intensity: [2, 2, 1], sphericalHarmonics: [] }); // sun aims straight down
 * light.update(null); // estimate lost: the sun is restored
 */
export function createXREstimatedLight(options: AuraXREstimatedLightOptions = {}): AuraXREstimatedLight {
  let estimate: AuraXRLightEstimate | null = null;
  let disposed = false;
  let previousEnvironment: unknown;
  const restore = (): void => {
    const wasEstimating = estimate !== null;
    estimate = null;
    if (!wasEstimating) return;
    if (options.authored?.directional) options.directional?.setLight?.(options.authored.directional);
    if (options.authored?.ambient) options.ambient?.setLight?.(options.authored.ambient);
    options.environment?.restore(previousEnvironment);
    previousEnvironment = undefined;
    options.onEstimationEnd?.();
  };
  return {
    get estimating() { return estimate !== null; },
    get estimate() { return estimate; },
    update(light, reflectionCubeMap) {
      if (disposed) return;
      const next = light ? resolveXRLightEstimate(light) : null;
      if (!next) { restore(); return; }
      const starting = estimate === null;
      if (starting) previousEnvironment = options.environment?.capture();
      estimate = next;
      options.environment?.bind(next.sphericalHarmonics, reflectionCubeMap ?? null);
      if (options.directional && next.intensity !== null && next.color !== null) {
        options.directional.setLight?.({ intensity: next.intensity, color: next.color, ...(next.direction ? { direction: next.direction } : {}) });
      }
      if (options.ambient && next.ambientIntensity !== null && next.ambientColor !== null) {
        options.ambient.setLight?.({ intensity: next.ambientIntensity, color: next.ambientColor });
      }
      if (starting) options.onEstimationStart?.();
    },
    restore,
    dispose() {
      if (disposed) return;
      restore();
      disposed = true;
    }
  };
}

/** Drive an estimated light from a runtime: estimate on each pose, restore on reset, hidden visibility and session end. */
export function attachXREstimatedLight(runtime: AuraXRRuntime, options: AuraXREstimatedLightOptions = {}): AuraXREstimatedLight {
  const light = createXREstimatedLight(options);
  let poseTime: number | undefined;
  const removers = [
    runtime.on("pose", (event) => { if (event) { poseTime = event.time; light.update(event.sample.light, event.reflectionCubeMap); } }),
    runtime.on("frame", ({ sample, time }) => { if (time !== poseTime) light.update(sample.light); poseTime = undefined; }),
    runtime.on("reset", () => { poseTime = undefined; light.restore(); }),
    runtime.on("sessionend", () => { poseTime = undefined; light.restore(); }),
    runtime.on("visibilitychange", ({ visibilityState }) => { if (visibilityState === "hidden") { poseTime = undefined; light.restore(); } })
  ];
  return {
    get estimating() { return light.estimating; },
    get estimate() { return light.estimate; },
    update: (sample, reflection) => light.update(sample, reflection),
    restore: () => light.restore(),
    dispose() { for (const remove of removers) remove(); light.dispose(); }
  };
}

function splitIntensity(rgb: readonly [number, number, number]): { readonly color: string; readonly intensity: number } | null {
  const [r, g, b] = rgb.map((value) => Number.isFinite(value) ? Math.max(0, value) : 0) as [number, number, number];
  const intensity = Math.max(1, r, g, b);
  return { color: linearToSrgbHex(r / intensity, g / intensity, b / intensity), intensity };
}

function unitAim(direction: readonly [number, number, number]): readonly [number, number, number] | null {
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  if (!(length > 0) || !Number.isFinite(length)) return null;
  return [-direction[0] / length || 0, -direction[1] / length || 0, -direction[2] / length || 0];
}

function linearToSrgbHex(r: number, g: number, b: number): string {
  const channel = (linear: number): string => {
    const v = Math.min(1, Math.max(0, linear));
    const encoded = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(encoded * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}
