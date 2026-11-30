import type { ProceduralCurve3 } from "./curves.js";
import type { ProceduralVec3 } from "./types.js";

// Named 3D curves (three.js r187 parity: examples/jsm/curves/CurveExtras.js). Each preset is the curve's
// published parametrisation (torus knots, the granny knot and the decorated torus knots as catalogued by
// Paul Bourke, Viviani's curve, the classic heart curve, the polynomial long knots), evaluated over t in
// [0, 1] and multiplied by `scale`. They plug into `sweepGeometry({ path })` and `sampleCurve`.

const TAU = Math.PI * 2;

function curve(closed: boolean, scale: number, at: (t: number) => ProceduralVec3): ProceduralCurve3 {
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError("procedural: curve preset scale must be a positive finite number");
  return {
    closed,
    point(t) {
      const p = at(Math.min(1, Math.max(0, t)));
      return [p[0] * scale, p[1] * scale, p[2] * scale];
    }
  };
}

function positiveInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`procedural: ${name} must be a positive integer`);
  return value;
}

/** A (p, q) torus knot on a torus of major radius 2 and minor radius 1: p turns around the axis, q through the hole. */
function torusKnotPoint(p: number, q: number, t: number): ProceduralVec3 {
  const a = t * TAU;
  const r = 2 + Math.cos(q * a);
  return [r * Math.cos(p * a), r * Math.sin(p * a), Math.sin(q * a)];
}

/** A torus knot whose radius is modulated by cosines: `turns` around the axis, radius 1 + sum(amplitude cos(frequency a)). */
function decorated(turns: number, radial: readonly (readonly [number, number])[], zAmplitude: number, zFrequency: number, t: number): ProceduralVec3 {
  const a = t * TAU;
  let r = 1;
  for (const [amplitude, frequency] of radial) r += amplitude * Math.cos(frequency * a);
  return [Math.cos(turns * a) * r, Math.sin(turns * a) * r, zAmplitude * Math.sin(zFrequency * a)];
}

/**
 * Named curve presets for `sweepGeometry`, `sampleCurve` and camera or object paths (three's `CurveExtras`).
 * Every preset takes an optional uniform `scale` (default 1) and returns a `ProceduralCurve3`.
 *
 * @example
 * import { geometry, material, scene } from "@aura3d/engine";
 * import { curvePresets, sweepGeometry } from "@aura3d/engine/procedural";
 *
 * const knot = sweepGeometry({ path: curvePresets.trefoilKnot(0.5), steps: 160, radius: 0.12, radialSegments: 10 });
 * scene().add(geometry.custom(knot, { name: "knot", material: material.pbr({ color: "#d9a441", roughness: 0.35 }) }));
 */
export const curvePresets = {
  /** The granny knot: two trefoils of the same handedness joined. Closed, about 3.6 wide at scale 1. */
  grannyKnot: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => {
    const a = t * TAU;
    return [
      -0.22 * Math.cos(a) - 1.28 * Math.sin(a) - 0.44 * Math.cos(3 * a) - 0.78 * Math.sin(3 * a),
      -0.1 * Math.cos(2 * a) - 0.27 * Math.sin(2 * a) + 0.38 * Math.cos(4 * a) + 0.46 * Math.sin(4 * a),
      0.7 * Math.cos(3 * a) - 0.4 * Math.sin(3 * a)
    ];
  }),
  /** The heart curve in the XY plane: x = 16 sin^3, y = 13 cos - 5 cos 2 - 2 cos 3 - cos 4. Closed, 32 wide at scale 1. */
  heart: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => {
    const a = t * TAU;
    return [16 * Math.sin(a) ** 3, 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a), 0];
  }),
  /** Viviani's curve: where a sphere of radius 2 meets a cylinder of radius 1 through its centre. A closed figure of eight on the sphere. */
  viviani: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => {
    const a = t * Math.PI * 4;
    return [1 + Math.cos(a), Math.sin(a), 2 * Math.sin(a / 2)];
  }),
  /**
   * A loop that winds once around the X axis while its radius swings through zero (a limacon swept about
   * the axis): x = sin a, (y, z) = (0.2 + cos a)(cos a, sin a). Closed, 2 wide at scale 1.
   */
  knot: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => {
    const a = t * TAU, r = 0.2 + Math.cos(a);
    return [Math.sin(a), Math.cos(a) * r, Math.sin(a) * r];
  }),
  /** A helix about +Z: `radius`, total `height` and `turns`. Open. */
  helix: (options: { readonly radius?: number; readonly height?: number; readonly turns?: number; readonly scale?: number } = {}): ProceduralCurve3 => {
    const radius = options.radius ?? 1, height = options.height ?? 5, turns = options.turns ?? 5;
    if (![radius, height, turns].every(Number.isFinite) || radius <= 0 || turns <= 0) throw new RangeError("procedural: helix needs a positive finite radius and turns, and a finite height");
    return curve(false, options.scale ?? 1, (t) => [radius * Math.cos(t * turns * TAU), radius * Math.sin(t * turns * TAU), height * t]);
  },
  /** The trefoil: the (2, 3) torus knot, the simplest knot. Closed, 6 wide at scale 1. */
  trefoilKnot: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => torusKnotPoint(2, 3, t)),
  /** A (p, q) torus knot: p turns around the axis and q through the hole. A knot when p and q share no factor. Default (3, 4). */
  torusKnot: (options: { readonly p?: number; readonly q?: number; readonly scale?: number } = {}): ProceduralCurve3 => {
    const p = positiveInt(options.p ?? 3, "torusKnot p"), q = positiveInt(options.q ?? 4, "torusKnot q");
    return curve(true, options.scale ?? 1, (t) => torusKnotPoint(p, q, t));
  },
  /** The cinquefoil: the (2, 5) torus knot, five crossings. Closed. */
  cinquefoilKnot: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => torusKnotPoint(2, 5, t)),
  /** The trefoil as a polynomial long knot: x = s^3 - 3s, y = s^4 - 4s^2, z = s^5/5 - 2s for s in [-2, 2]. Open. */
  trefoilPolynomialKnot: (scale = 1): ProceduralCurve3 => curve(false, scale, (t) => {
    const s = t * 4 - 2;
    return [s ** 3 - 3 * s, s ** 4 - 4 * s * s, s ** 5 / 5 - 2 * s];
  }),
  /**
   * The figure-eight knot as a polynomial long knot for s in [-4, 4]: x = (2/5) s (s^2 - 7)(s^2 - 10),
   * y = s^4 - 13 s^2, z = (1/10) s (s^2 - 4)(s^2 - 9)(s^2 - 12). Open.
   */
  figureEightPolynomialKnot: (scale = 1): ProceduralCurve3 => curve(false, scale, (t) => {
    const s = t * 8 - 4, s2 = s * s;
    return [0.4 * s * (s2 - 7) * (s2 - 10), s2 * s2 - 13 * s2, 0.1 * s * (s2 - 4) * (s2 - 9) * (s2 - 12)];
  }),
  /** Decorated torus knot 4a: 2 turns, radius 1 + 0.6 (cos 5a + 0.75 cos 10a), height 0.35 sin 5a. Closed. */
  decoratedTorusKnot4a: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => decorated(2, [[0.6, 5], [0.45, 10]], 0.35, 5, t)),
  /** Decorated torus knot 4b: 2 turns, radius 1 + 0.45 cos 3a + 0.4 cos 9a, height 0.2 sin 9a. Closed. */
  decoratedTorusKnot4b: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => decorated(2, [[0.45, 3], [0.4, 9]], 0.2, 9, t)),
  /** Decorated torus knot 5a: 3 turns, radius 1 + 0.3 cos 5a + 0.5 cos 10a, height 0.2 sin 20a. Closed. */
  decoratedTorusKnot5a: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => decorated(3, [[0.3, 5], [0.5, 10]], 0.2, 20, t)),
  /** Decorated torus knot 5c: 4 turns, radius 1 + 0.5 (cos 5a + 0.4 cos 20a), height 0.35 sin 15a. Closed. */
  decoratedTorusKnot5c: (scale = 1): ProceduralCurve3 => curve(true, scale, (t) => decorated(4, [[0.5, 5], [0.2, 20]], 0.35, 15, t))
} as const;
