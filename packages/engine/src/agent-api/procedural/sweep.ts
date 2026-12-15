import { catmullRomCurve, sampleCurve, type ProceduralCurve3 } from "./curves.js";
import { edgeNormals, finishGeometry, normalize3 } from "./finish.js";
import { assertFinite, assertInt, newBuffers, type ProceduralGeometry, type ProceduralVec2, type ProceduralVec3 } from "./types.js";

/**
 * Input for `sweepGeometry`: the path to follow and the cross-section to carry along it. Only `path` is
 * required; the default cross-section is a circle of radius 1 scaled by `radius`.
 *
 * @example
 * import { sweepGeometry, type SweepOptions } from "@aura3d/engine/procedural";
 *
 * // A rope that thins from 0.24 to 0.04 along a sagging path.
 * const options: SweepOptions = {
 *   path: [[0, 2, 0], [2, 1.2, 0], [4, 2, 1]],
 *   steps: 48,
 *   radius: (t) => 0.04 + 0.2 * (1 - t),
 *   radialSegments: 10
 * };
 * const rope = sweepGeometry(options);
 */
export interface SweepOptions {
  /** A curve, or control points (threaded by a centripetal Catmull-Rom spline). */
  readonly path: ProceduralCurve3 | readonly ProceduralVec3[];
  /** Rings along the path (arc-length spaced). Default 64. Use 1 for a straight two-point path. */
  readonly steps?: number;
  /** Profile scale, constant or a function of path fraction t in [0, 1]. Default 1. */
  readonly radius?: number | ((t: number) => number);
  /** Counter-clockwise closed polygon in the (normal, binormal) plane, unit scale. Default: a circle of `radialSegments`. */
  readonly profile?: readonly ProceduralVec2[];
  /** Points of the default circular profile. Default 12. */
  readonly radialSegments?: number;
  /** Turns sharper than this (radians) between profile edges stay hard edges. Default 0.9. */
  readonly creaseAngle?: number;
  /** Close open paths with flat caps (fan from the profile centre; star-shaped profiles only). Default true. */
  readonly caps?: boolean;
  /** Extra twist of the profile about the path, total radians. Default 0. */
  readonly twist?: number;
}

function circleProfile(n: number): ProceduralVec2[] {
  return Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2), Math.sin((i / n) * Math.PI * 2)] as const);
}

type SweepVector = [number, number, number];
const cross = (a: SweepVector, b: SweepVector): SweepVector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: SweepVector, b: SweepVector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function rotateAbout(v: SweepVector, axis: SweepVector, angle: number): SweepVector {
  const c = Math.cos(angle), s = Math.sin(angle), k = cross(axis, v), d = dot(axis, v) * (1 - c);
  return [v[0] * c + k[0] * s + axis[0] * d, v[1] * c + k[1] * s + axis[1] * d, v[2] * c + k[2] * s + axis[2] * d];
}

/** Shared stations for profiles that must stay rigidly aligned across a bend. */
export function sampleSweepFrames(curve: ProceduralCurve3, steps: number, twist = 0) {
  const samples = sampleCurve(curve, steps);
  const T = samples.tangents.map((t) => [t[0], t[1], t[2]] as SweepVector);

  // Parallel transport of the normal.
  const ref: SweepVector = Math.abs(T[0]![1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const first = cross(cross(T[0]!, ref), T[0]!);
  const N: SweepVector[] = [normalize3(first[0], first[1], first[2])];
  for (let i = 1; i <= steps; i += 1) {
    const p = N[i - 1]!, t = T[i]!;
    const d = dot(p, t);
    N.push(normalize3(p[0] - t[0] * d, p[1] - t[1] * d, p[2] - t[2] * d));
  }
  if (curve.closed) {
    const last = N[steps]!;
    const theta = Math.atan2(dot(cross(last, N[0]!), T[0]!), dot(last, N[0]!));
    for (let i = 1; i <= steps; i += 1) N[i] = rotateAbout(N[i]!, T[i]!, (theta * i) / steps);
  }
  if (twist !== 0) for (let i = 0; i <= steps; i += 1) N[i] = rotateAbout(N[i]!, T[i]!, (twist * i) / steps);
  const B = N.map((n, i) => cross(T[i]!, n));

  return { samples, T, N, B, closed: curve.closed };
}

/**
 * Carries a 2D cross-section along a 3D path and returns the resulting tube or bar with normals and UVs
 * (`u` around the cross-section, `v` along the path). Rotation-minimising frames keep the cross-section
 * from spinning as the path bends: on a path that is not vertical its first axis starts out pointing up
 * (+Y), and `twist` adds a deliberate turn. Open paths get flat end caps unless `caps` is `false`, and a
 * closed curve joins up with no seam. Throws a `RangeError` for a path of fewer than two points or no
 * length, a profile of fewer than three points, a negative or non-finite radius, or `steps` below 1.
 *
 * @example
 * import { geometry, material } from "@aura3d/engine";
 * import { catmullRomCurve, sweepGeometry } from "@aura3d/engine/procedural";
 *
 * // A round pipe through three points.
 * const pipe = sweepGeometry({ path: [[0, 0, 0], [2, 1, 0], [4, 0, 1]], steps: 48, radius: 0.15 });
 * // A plank 2 long, 0.06 thick (Y) and 0.2 wide (Z): a rectangle along a straight path needs one step.
 * const plank = sweepGeometry({ path: [[-1, 0, 0], [1, 0, 0]], steps: 1, profile: [[-0.03, -0.1], [0.03, -0.1], [0.03, 0.1], [-0.03, 0.1]] });
 * // A closed hoop.
 * const hoop = sweepGeometry({ path: catmullRomCurve([[2, 0, 0], [0, 0, 2], [-2, 0, 0], [0, 0, -2]], { closed: true }), steps: 72, radius: 0.1 });
 * const node = geometry.custom(pipe, { material: material.metal({ color: "#b87333", roughness: 0.4 }) });
 */
export function sweepGeometry(options: SweepOptions): ProceduralGeometry {
  const curve: ProceduralCurve3 = Array.isArray(options.path) ? catmullRomCurve(options.path as readonly ProceduralVec3[]) : (options.path as ProceduralCurve3);
  const steps = options.steps ?? 64;
  assertInt(steps, "sweep steps", 1);
  const radialSegments = options.radialSegments ?? 12;
  assertInt(radialSegments, "sweep radialSegments", 3);
  const profile = options.profile ?? circleProfile(radialSegments);
  if (profile.length < 3) throw new RangeError("procedural: sweep profile needs at least three points");
  const twist = options.twist ?? 0;
  assertFinite(twist, "twist");
  const radiusAt = typeof options.radius === "function" ? options.radius : () => (options.radius as number | undefined) ?? 1;
  return sweepFrames(sampleSweepFrames(curve, steps, twist), profile, radiusAt, options);
}

export function sweepFrames(
  frames: ReturnType<typeof sampleSweepFrames>,
  profile: readonly ProceduralVec2[],
  radiusAt: (t: number) => number,
  options: Pick<SweepOptions, "caps" | "creaseAngle"> = {}
): ProceduralGeometry {
  const { samples, T, N, B } = frames;
  const steps = samples.points.length - 1;
  const edges = edgeNormals(profile, true, options.creaseAngle ?? 0.9);
  const perimeter: number[] = [0];
  for (let k = 0; k < profile.length; k += 1) {
    const a = profile[k]!, b2 = profile[(k + 1) % profile.length]!;
    perimeter.push(perimeter[k]! + Math.hypot(b2[0] - a[0], b2[1] - a[1]));
  }
  const perimeterTotal = perimeter[profile.length]!;
  const radii = Array.from({ length: steps + 1 }, (_, i) => radiusAt(i / steps));
  for (const r of radii) if (!(r >= 0) || !Number.isFinite(r)) throw new RangeError("procedural: sweep radius must be finite and >= 0");
  const slope = radii.map((_, i) => {
    const a = Math.max(0, i - 1), c = Math.min(steps, i + 1);
    const ds = samples.lengths[c]! - samples.lengths[a]!;
    return ds > 0 ? (radii[c]! - radii[a]!) / ds : 0;
  });

  const b = newBuffers();
  const m = profile.length;
  const ringAt = (i: number, p: ProceduralVec2): SweepVector => {
    const o = samples.points[i]!, r = radii[i]!;
    return [o[0] + (N[i]![0] * p[0] + B[i]![0] * p[1]) * r, o[1] + (N[i]![1] * p[0] + B[i]![1] * p[1]) * r, o[2] + (N[i]![2] * p[0] + B[i]![2] * p[1]) * r];
  };
  for (let k = 0; k < m; k += 1) {
    const base = b.positions.length / 3;
    for (const side of [0, 1] as const) {
      const p = profile[(k + side) % m]!;
      const n2 = side === 0 ? edges[k]!.start : edges[k]!.end;
      const v = (perimeter[k + side]! / perimeterTotal);
      for (let i = 0; i <= steps; i += 1) {
        const pos = ringAt(i, p);
        const nx = N[i]![0] * n2[0] + B[i]![0] * n2[1] - T[i]![0] * slope[i]!;
        const ny = N[i]![1] * n2[0] + B[i]![1] * n2[1] - T[i]![1] * slope[i]!;
        const nz = N[i]![2] * n2[0] + B[i]![2] * n2[1] - T[i]![2] * slope[i]!;
        b.positions.push(pos[0], pos[1], pos[2]);
        b.normals.push(...normalize3(nx, ny, nz));
        b.uvs.push(v, i / steps);
      }
    }
    const row = steps + 1;
    for (let i = 0; i < steps; i += 1) {
      const p00 = base + i, p10 = base + i + 1, p01 = base + row + i, p11 = base + row + i + 1;
      b.indices.push(p00, p01, p10, p01, p11, p10);
    }
  }
  if ((options.caps ?? true) && !frames.closed) {
    let cx = 0, cy = 0;
    for (const p of profile) { cx += p[0]; cy += p[1]; }
    const centre: ProceduralVec2 = [cx / m, cy / m];
    for (const end of [0, 1] as const) {
      const i = end === 0 ? 0 : steps;
      const dir = end === 0 ? -1 : 1;
      const base = b.positions.length / 3;
      const c3 = ringAt(i, centre);
      b.positions.push(c3[0], c3[1], c3[2]);
      b.normals.push(T[i]![0] * dir, T[i]![1] * dir, T[i]![2] * dir);
      b.uvs.push(0.5, 0.5);
      for (let k = 0; k < m; k += 1) {
        const p3 = ringAt(i, profile[k]!);
        b.positions.push(p3[0], p3[1], p3[2]);
        b.normals.push(T[i]![0] * dir, T[i]![1] * dir, T[i]![2] * dir);
        b.uvs.push(0.5 + profile[k]![0] * 0.5, 0.5 + profile[k]![1] * 0.5);
      }
      for (let k = 0; k < m; k += 1) {
        const a = base + 1 + k, c = base + 1 + ((k + 1) % m);
        if (end === 1) b.indices.push(base, a, c); else b.indices.push(base, c, a);
      }
    }
  }
  return finishGeometry(b);
}
