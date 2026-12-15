/**
 * KHR_texture_transform matrix per PRD-04 §8.9: `T · R · S` with
 * `R = [[c, -s], [s, c]]`, matching TextureBinding.transformUV and the
 * generated shaders. Returned column-major for a GLSL `mat3` uniform.
 */
export function uvTransformMatrix(
  offset: readonly [number, number],
  rotation: number,
  scale: readonly [number, number]
): Float32Array {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const [sx, sy] = scale;
  // Matrix rows (column-vector apply M · uv):
  //   [ c*sx, -s*sy, ox ]
  //   [ s*sx,  c*sy, oy ]
  //   [ 0,     0,    1  ]
  return new Float32Array([
    c * sx, s * sx, 0,
    -s * sy, c * sy, 0,
    offset[0], offset[1], 1
  ]);
}
