import type { ParityMesh } from "./Support";

/**
 * Unit plane in XY facing +Z (three's PlaneGeometry layout): U grows with +X,
 * V grows with +Y, so an upright texture reads upright on a wall without the
 * V flip a rotated XZ ground plane needs.
 */
export function planeXYParityMesh(widthSegments = 1, heightSegments = 1): ParityMesh {
  if (!Number.isFinite(widthSegments) || !Number.isFinite(heightSegments)) {
    throw new RangeError("planeXYParityMesh requires finite segment counts");
  }
  const columns = Math.max(1, Math.floor(widthSegments));
  const rows = Math.max(1, Math.floor(heightSegments));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= columns; col += 1) {
      positions.push(col / columns - 0.5, row / rows - 0.5, 0);
      normals.push(0, 0, 1);
      uvs.push(col / columns, row / rows);
    }
  }
  const stride = columns + 1;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const a = row * stride + col;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }
  return { positions, normals, uvs, indices };
}
