import type { ParityMesh } from "./Support";

export interface TorusParityParams {
  /** Distance from the centre to the tube centre. Default .43, the unit-torus ratio. */
  readonly radius?: number;
  readonly tube?: number;
  /** Segments around the major ring (Aura naming; three calls this `tubularSegments`). */
  readonly radialSegments?: number;
  /** Segments around the tube cross-section (Aura naming; three calls this `radialSegments`). */
  readonly tubularSegments?: number;
  /** Major-ring start angle in the XY plane, from +X towards +Y. */
  readonly phiStart?: number;
  /** Major-ring sweep; three's `arc`. */
  readonly phiLength?: number;
  /** Tube start angle, 0 at the outer equator, towards +Z. */
  readonly thetaStart?: number;
  readonly thetaLength?: number;
}

/** Torus in the XY plane with independent major and tube arcs; open arcs get no closing faces. */
export function torusParityMesh(params: TorusParityParams = {}): ParityMesh {
  const radius = params.radius ?? 0.43;
  const tube = params.tube ?? 0.045;
  const phiStart = params.phiStart ?? 0;
  const phiLength = params.phiLength ?? Math.PI * 2;
  const thetaStart = params.thetaStart ?? 0;
  const thetaLength = params.thetaLength ?? Math.PI * 2;
  const values = [radius, tube, phiStart, phiLength, thetaStart, thetaLength, params.radialSegments ?? 64, params.tubularSegments ?? 16];
  if (!values.every(Number.isFinite) || radius <= 0 || tube <= 0) {
    throw new RangeError("torusParityMesh requires finite parameters with positive radius and tube");
  }
  const around = Math.max(3, Math.floor(params.radialSegments ?? 64));
  const across = Math.max(3, Math.floor(params.tubularSegments ?? 16));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring <= around; ring += 1) {
    const u = ring / around;
    const phi = phiStart + u * phiLength;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    for (let step = 0; step <= across; step += 1) {
      const v = step / across;
      const theta = thetaStart + v * thetaLength;
      const cosTheta = Math.cos(theta);
      const sinTheta = Math.sin(theta);
      const reach = radius + tube * cosTheta;
      positions.push(cosPhi * reach, sinPhi * reach, tube * sinTheta);
      normals.push(cosTheta * cosPhi, cosTheta * sinPhi, sinTheta);
      uvs.push(u, v);
    }
  }
  const stride = across + 1;
  for (let ring = 0; ring < around; ring += 1) {
    for (let step = 0; step < across; step += 1) {
      const a = ring * stride + step;
      const b = a + stride;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return { positions, normals, uvs, indices };
}
