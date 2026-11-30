import type { ProceduralVec3 } from "./types.js";

// Surface functions for `parametricSurface({ fn })` (three.js r187 parity: examples/jsm/geometries/
// ParametricFunctions.js). Each maps (u, v) in [0, 1]^2 to a point, from the surface's standard
// parametrisation.

const TAU = Math.PI * 2;
type SurfaceFunction = (u: number, v: number) => ProceduralVec3;

function finitePositive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`procedural: ${name} must be a positive finite number`);
  return value;
}

/**
 * Ready-made surface functions for `parametricSurface` (three's `ParametricFunctions`). The comment on
 * each one names the `wrapU` / `wrapV` flags that close its seams.
 *
 * @example
 * import { geometry, material, scene } from "@aura3d/engine";
 * import { parametricSurface, surfacePresets } from "@aura3d/engine/procedural";
 *
 * const strip = parametricSurface({ fn: surfacePresets.mobius(), uSegments: 8, vSegments: 96 });
 * scene().add(geometry.custom(strip, { name: "strip", material: material.pbr({ color: "#5b8def", side: "double" }) }));
 */
export const surfacePresets = {
  /** A flat rectangle in the XZ plane, u along X and v along Z, from the origin. */
  plane: (width = 1, height = 1): SurfaceFunction => {
    finitePositive(width, "plane width"); finitePositive(height, "plane height");
    return (u, v) => [u * width, 0, v * height];
  },
  /** A sphere of `radius`: u is the longitude, v the latitude from the north pole. Use `wrapU`. */
  sphere: (radius = 1): SurfaceFunction => {
    finitePositive(radius, "sphere radius");
    return (u, v) => {
      const theta = u * TAU, phi = v * Math.PI;
      return [radius * Math.sin(phi) * Math.cos(theta), radius * Math.cos(phi), radius * Math.sin(phi) * Math.sin(theta)];
    };
  },
  /** A torus about +Y with major `radius` and `tube` radius. Use `wrapU` and `wrapV`. */
  torus: (radius = 1, tube = 0.4): SurfaceFunction => {
    finitePositive(radius, "torus radius"); finitePositive(tube, "torus tube");
    return (u, v) => {
      const theta = u * TAU, phi = v * TAU;
      const r = radius + tube * Math.cos(phi);
      return [r * Math.cos(theta), tube * Math.sin(phi), r * Math.sin(theta)];
    };
  },
  /**
   * The Klein bottle in its classic "bottle" immersion (it passes through itself at the neck). u runs around
   * the tube and v along the bottle, the parameter order of three's `ParametricFunctions.klein`. Use `wrapU`,
   * and render it double-sided: the surface has one side.
   */
  klein: (): SurfaceFunction => (u, v) => {
    const a = v * TAU, b = u * TAU;
    const r = 2 * (1 - Math.cos(a) / 2);
    const x = a < Math.PI
      ? 3 * Math.cos(a) * (1 + Math.sin(a)) + r * Math.cos(a) * Math.cos(b)
      : 3 * Math.cos(a) * (1 + Math.sin(a)) + r * Math.cos(b + Math.PI);
    const z = a < Math.PI ? -8 * Math.sin(a) - r * Math.sin(a) * Math.cos(b) : -8 * Math.sin(a);
    return [x, -r * Math.sin(b), z];
  },
  /**
   * A flat Mobius strip of `radius` and `width`: u runs across the strip, v once around it. The strip joins
   * itself with a half twist, so its two v edges meet with u reversed; render it double-sided.
   */
  mobius: (radius = 2, width = 1): SurfaceFunction => {
    finitePositive(radius, "mobius radius"); finitePositive(width, "mobius width");
    return (u, v) => {
      const s = (u - 0.5) * width, a = v * TAU;
      const r = radius + s * Math.cos(a / 2);
      return [r * Math.cos(a), r * Math.sin(a), s * Math.sin(a / 2)];
    };
  },
  /**
   * A solid Mobius band: an elliptical tube (semi-axes `thickness` and `width`) swept around a circle of
   * `radius` while turning half a turn. u runs around the circle, v around the tube. A closed surface; use `wrapV`.
   */
  mobius3d: (radius = 2.25, thickness = 0.125, width = 0.65): SurfaceFunction => {
    finitePositive(radius, "mobius3d radius"); finitePositive(thickness, "mobius3d thickness"); finitePositive(width, "mobius3d width");
    return (u, v) => {
      const a = u * TAU, b = v * TAU, half = a / 2;
      const offset = thickness * Math.cos(b) * Math.cos(half) - width * Math.sin(b) * Math.sin(half);
      const z = thickness * Math.cos(b) * Math.sin(half) + width * Math.sin(b) * Math.cos(half);
      return [(radius + offset) * Math.cos(a), (radius + offset) * Math.sin(a), z];
    };
  }
} as const;
