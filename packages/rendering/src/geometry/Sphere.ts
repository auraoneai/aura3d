import type { ParityMesh } from "./Support";

export interface SphereParityParams {
  readonly radius?: number;
  readonly widthSegments?: number;
  readonly heightSegments?: number;
  readonly phiStart?: number;
  readonly phiLength?: number;
  readonly thetaStart?: number;
  readonly thetaLength?: number;
}

/**
 * Partial sphere with three's SphereGeometry angle convention: phi is the
 * longitude measured from -X towards +Z, theta the colatitude from +Y. Cells
 * that touch a pole emit one triangle instead of a collapsed pair, and pole
 * vertices take the cell-centre U so derived tangents stay finite.
 */
export function sphereParityMesh(params: SphereParityParams = {}): ParityMesh {
  const radius = params.radius ?? 0.5;
  const phiStart = params.phiStart ?? 0;
  const phiLength = params.phiLength ?? Math.PI * 2;
  const thetaStart = params.thetaStart ?? 0;
  const thetaLength = params.thetaLength ?? Math.PI;
  const values = [radius, phiStart, phiLength, thetaStart, thetaLength, params.widthSegments ?? 32, params.heightSegments ?? 16];
  if (!values.every(Number.isFinite) || radius <= 0) {
    throw new RangeError("sphereParityMesh requires finite parameters and a positive radius");
  }
  const columns = Math.max(3, Math.floor(params.widthSegments ?? 32));
  const rows = Math.max(2, Math.floor(params.heightSegments ?? 16));
  const thetaEnd = Math.min(thetaStart + thetaLength, Math.PI);
  const touchesNorth = thetaStart <= 0;
  const touchesSouth = thetaEnd >= Math.PI;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    const v = row / rows;
    const theta = thetaStart + v * thetaLength;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    let uShift = 0;
    if (row === 0 && touchesNorth) uShift = 0.5 / columns;
    else if (row === rows && touchesSouth) uShift = -0.5 / columns;
    for (let col = 0; col <= columns; col += 1) {
      const u = col / columns;
      const phi = phiStart + u * phiLength;
      const nx = -Math.cos(phi) * sinTheta;
      const ny = cosTheta;
      const nz = Math.sin(phi) * sinTheta;
      positions.push(radius * nx, radius * ny, radius * nz);
      const length = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / length, ny / length, nz / length);
      uvs.push(u + uShift, 1 - v);
    }
  }
  const stride = columns + 1;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const upperLeft = row * stride + col;
      const upperRight = upperLeft + 1;
      const lowerLeft = upperLeft + stride;
      const lowerRight = lowerLeft + 1;
      if (row > 0 || !touchesNorth) indices.push(upperRight, upperLeft, lowerRight);
      if (row < rows - 1 || !touchesSouth) indices.push(upperLeft, lowerLeft, lowerRight);
    }
  }
  return { positions, normals, uvs, indices };
}
