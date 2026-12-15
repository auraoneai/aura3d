import { CurveBase, Vector3 } from "@aura3d/math";
import type { AuraCustomGeometrySpec } from "../RootGeometry.js";
import {
  curveVector, deformWithCurveFrames,
  type AuraMeshCurve, type AuraMeshDeformOptions, type AuraMeshModifierResult
} from "./MeshModifiers.js";

export interface AuraCurveFlowOptions extends Omit<AuraMeshDeformOptions, "curve"> {
  /** Static paths. Coincident endpoints imply a loop unless closed is explicitly false. */
  readonly curves: readonly (AuraMeshCurve & { readonly closed?: boolean })[];
  /** Number of transported frame intervals per path. Defaults to 256. */
  readonly segments?: number;
}

export interface AuraCurveFlowInstance {
  /** Zero-based path index. */
  readonly curve: number;
  /** Start distance in path lengths. Wraps on closed paths and clamps on open ones. */
  readonly phase: number;
  /** Positive fraction of the path covered by the source range. Defaults to one. */
  readonly span?: number;
}

export interface AuraCurveFlow {
  /** Produce fresh deformed meshes in instance order, always from the original source. */
  update(instances: readonly AuraCurveFlowInstance[]): AuraMeshModifierResult[];
}

// Adapt both tuple and vector paths to the shared arc-length and parallel transport implementation.
class FlowPath extends CurveBase<Vector3> {
  readonly closed: boolean;

  constructor(private readonly curve: AuraCurveFlowOptions["curves"][number], segments: number) {
    super();
    this.arcLengthDivisions = Math.max(200, segments);
    const joined = this.getPoint(0).distanceTo(this.getPoint(1)) <= 1e-8;
    this.closed = curve.closed ?? joined;
    if (this.closed && !joined) throw new RangeError("Closed flow path endpoints must coincide.");
  }

  getPoint(t: number): Vector3 {
    return new Vector3(...curveVector(this.curve.getPoint(t)));
  }

  override getTangent(t: number): Vector3 {
    const tangent = this.curve.getTangent
      ? new Vector3(...curveVector(this.curve.getTangent(t))).normalize()
      : super.getTangent(t);
    if (!tangent.length()) throw new RangeError("Curve flow requires nonzero tangents.");
    return tangent;
  }
}

/** Cache transported frames once and animate multiple meshes by changing their arc-length phases. */
export function curveFlow(source: AuraCustomGeometrySpec, options: AuraCurveFlowOptions): AuraCurveFlow {
  const { curves, segments = 256, axis = "z" } = options;
  if (!curves.length) throw new RangeError("Curve flow requires at least one path.");
  if (!Number.isInteger(segments) || segments < 3 || segments > 65536) throw new RangeError("Invalid curve flow segment count.");
  const up = new Vector3(...curveVector(options.up ?? [0, 1, 0])).normalize();
  if (!up.length()) throw new RangeError("Curve flow up must be nonzero.");
  const paths = curves.map(curve => {
    const path = new FlowPath(curve, segments);
    const { normals, tangents, binormals } = path.computeFrenetFrames(segments, path.closed)!;
    // Apply the same initial roll to every transported frame. Reprojecting up at
    // each vertex would flip the section wherever the tangent crosses vertical.
    const x = up.dot(normals[0]!);
    const y = up.dot(binormals[0]!);
    const roll = Math.hypot(x, y) < 1e-12 ? 0 : Math.atan2(y, x);
    const directions = normals.map((n, i) => n.multiplyScalar(Math.cos(roll)).addScaled(binormals[i]!, Math.sin(roll)));
    if (path.closed) {
      directions[segments] = directions[0]!;
      tangents[segments] = tangents[0]!;
    }
    return (distance: number) => {
      const u = path.closed ? distance - Math.floor(distance) : Math.max(0, Math.min(1, distance));
      const f = u * segments;
      const i = Math.min(segments - 1, Math.floor(f));
      const tangent = tangents[i]!.lerp(tangents[i + 1]!, f - i).normalize();
      const normal = directions[i]!.lerp(directions[i + 1]!, f - i);
      const lateral = normal.cross(tangent).normalize();
      if (!lateral.length()) throw new RangeError("Degenerate curve flow frame. Increase segments.");
      const vertical = tangent.cross(lateral);
      return {
        origin: path.getPointAt(u).toArray(),
        tangent: tangent.toArray(),
        first: (axis === "z" ? lateral : vertical).toArray(),
        second: (axis === "z" ? vertical : axis === "x" ? lateral.negate() : lateral).toArray()
      };
    };
  });
  return {
    update(instances) {
      return instances.map(({ curve, phase, span = 1 }) => {
        const sample = paths[curve];
        if (!Number.isInteger(curve) || !sample) throw new RangeError("Invalid curve flow path index.");
        if (!(span > 0) || !Number.isFinite(phase) || !Number.isFinite(phase + span)) {
          throw new RangeError("Curve flow requires a finite phase and a positive finite span.");
        }
        return deformWithCurveFrames(source, options, t => sample(phase + t * span));
      });
    }
  };
}
