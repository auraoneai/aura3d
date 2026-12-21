/**
 * `instancing` chunk (PRD-01 §8.5) — attribute-matrix instancing.
 * Order is `world · instance · geometry` per C-07: `size ⊙ fit` folds into
 * `u_geometryMatrix` and never scales instance translation.
 */

function instancingVertexPars(firstLocation: 8 | 10): string {
  return /* glsl */ `
#ifdef USE_INSTANCING
layout(location = ${firstLocation}) in vec4 a_instanceMatrix0;
layout(location = ${firstLocation + 1}) in vec4 a_instanceMatrix1;
layout(location = ${firstLocation + 2}) in vec4 a_instanceMatrix2;
layout(location = ${firstLocation + 3}) in vec4 a_instanceMatrix3;
#ifdef USE_INSTANCING_COLOR
layout(location = ${firstLocation + 4}) in vec4 a_instanceColor;
#endif
#endif
`;
}

export const INSTANCING_VERTEX_PARS_GLSL = instancingVertexPars(8);
// JOINTS_1/WEIGHTS_1 keep their existing locations 8/9 in this variant.
export const INSTANCING_VERTEX_PARS_EIGHT_INFLUENCES_GLSL = instancingVertexPars(10);

/**
 * Instance data fetched from a texture instead of per-instance attributes (`A3D_INSTANCE_TEXTURE`). WebGL2 and WebGPU
 * expose 16 vertex attributes: eight-influence skinning (JOINTS_1/WEIGHTS_1 at 8/9), the instance block (matrix
 * 10..13, colour 14) and UV stream 2 (sets 2 and 6, location 13) need 17. This variant reads the instance matrix
 * columns and colour from an RGBA32F data texture (`u_a3dInstanceTexture`, {@link INSTANCE_TEXTURE_TEXELS_PER_INSTANCE}
 * texels per instance, laid out linearly row by row) indexed by `gl_InstanceID`, so the instance block takes no
 * attribute location at all. The names the attribute variant declares stay valid expressions, so every chunk that
 * reads `a_instanceMatrix3` or `a_instanceColor` is unchanged.
 */
export const INSTANCE_TEXTURE_UNIFORM = "u_a3dInstanceTexture";
/** Four matrix columns and the instance colour (white when the item carries none). */
export const INSTANCE_TEXTURE_TEXELS_PER_INSTANCE = 5;

export const INSTANCING_VERTEX_PARS_TEXTURE_GLSL = /* glsl */ `
#ifdef USE_INSTANCING
uniform highp sampler2D ${INSTANCE_TEXTURE_UNIFORM};
vec4 a3dInstanceTexel(int column) {
  int index = gl_InstanceID * ${INSTANCE_TEXTURE_TEXELS_PER_INSTANCE} + column;
  int width = textureSize(${INSTANCE_TEXTURE_UNIFORM}, 0).x;
  int row = index / width;
  return texelFetch(${INSTANCE_TEXTURE_UNIFORM}, ivec2(index - row * width, row), 0);
}
#define a_instanceMatrix0 a3dInstanceTexel(0)
#define a_instanceMatrix1 a3dInstanceTexel(1)
#define a_instanceMatrix2 a3dInstanceTexel(2)
#define a_instanceMatrix3 a3dInstanceTexel(3)
#define a_instanceColor a3dInstanceTexel(4)
#endif
`;

export const INSTANCING_VERTEX_BODY_GLSL = /* glsl */ `
  mat4 instanceMatrix = mat4(1.0);
#ifdef USE_INSTANCING
  instanceMatrix = mat4(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
#endif
  vec4 a3dLocal = u_geometryMatrix * vec4(transformed, 1.0);
  vec4 a3dWorld = u_modelMatrix * instanceMatrix * a3dLocal;
`;
