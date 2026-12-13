// r187 parity (Stream E): three's SunLight. One ephemeris drives both the sky disc and the key light.

import { createDayNightSky } from "@aura3d/rendering";
import type { AuraDirectionalShadowOptions } from "../../contracts/lighting.js";
import { AuraNodeBuilder } from "./builder.js";
import type { AuraColor, AuraLightNode, AuraVec3 } from "./types.js";

/** Sun position in the sky's terms: the `sun` object `sky.preetham` and `sky.gradient` read. */
export interface AuraSunPosition {
  readonly elevationDeg: number;
  readonly azimuthDeg: number;
}

/** Options of `lights.sun(...)`. */
export interface AuraSunLightOptions {
  readonly name?: string;
  /** Sun position; pass the same object to `sky.preetham({ sun })`. Wins over `hour`. */
  readonly sun?: AuraSunPosition;
  /** Hour of day in [0, 24) for the day-night ephemeris (`sky.dayNight`), used when `sun` is not given. Default 12. */
  readonly hour?: number;
  /** Illuminance at full height. Default 3. */
  readonly intensity?: number;
  readonly color?: AuraColor;
  /** Point the light looks at. Default `[0, 0, 0]`. */
  readonly target?: AuraVec3;
  /** Distance from `target` to the light position. Default 100. */
  readonly distance?: number;
  /**
   * Shadow of the sun. Default: two camera-fitted cascades blended over 15% of each split. `false` turns it off;
   * an options object replaces the default entirely (explicit options win).
   */
  readonly shadow?: boolean | AuraDirectionalShadowOptions;
}

/** Default sun shadow: two blended cascades fitted to the camera. */
export const SUN_DEFAULT_SHADOW: AuraDirectionalShadowOptions = { cascades: 2, blend: 0.15, bias: 0.002 };

/** Unit vector toward the sun, in the sky pass's convention: `[cos(el) sin(az), sin(el), cos(el) cos(az)]`. */
export function sunDirection(sun: AuraSunPosition): [number, number, number] {
  const az = (sun.azimuthDeg * Math.PI) / 180;
  const el = (sun.elevationDeg * Math.PI) / 180;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

/** The sun position of the day-night ephemeris at `hour`, as the sky reads it. */
export function sunPosition(hour = 12): AuraSunPosition {
  if (!Number.isFinite(hour)) throw new RangeError(`lights.sunPosition: hour must be finite, got ${String(hour)}`);
  const state = createDayNightSky({ hour });
  return {
    elevationDeg: (state.sun.elevationRadians * 180) / Math.PI,
    azimuthDeg: (state.sun.azimuthRadians * 180) / Math.PI
  };
}

/** `lights.sun(...)`: a directional key light placed along the sky's sun vector. */
export function sunLight(options: AuraSunLightOptions = {}): AuraNodeBuilder<AuraLightNode> {
  const sun = options.sun ?? sunPosition(options.hour ?? 12);
  if (!Number.isFinite(sun.elevationDeg) || !Number.isFinite(sun.azimuthDeg)) {
    throw new RangeError("lights.sun: sun.elevationDeg and sun.azimuthDeg must be finite");
  }
  const distance = options.distance ?? 100;
  if (!(Number.isFinite(distance) && distance > 0)) throw new RangeError(`lights.sun: distance must be positive, got ${String(distance)}`);
  const target = options.target ?? [0, 0, 0];
  const direction = sunDirection(sun);
  const up = sun.elevationDeg > 0;
  return new AuraNodeBuilder<AuraLightNode>({
    kind: "light",
    light: "directional",
    name: options.name ?? "sun",
    position: [target[0] + direction[0] * distance, target[1] + direction[1] * distance, target[2] + direction[2] * distance],
    target,
    // Below the horizon the sun neither lights nor shadows, so no stale shadow survives dusk.
    intensity: up ? options.intensity ?? 3 : 0,
    color: options.color ?? "#ffffff",
    shadow: up ? options.shadow ?? SUN_DEFAULT_SHADOW : false
  });
}
