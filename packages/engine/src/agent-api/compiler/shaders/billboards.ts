export const pointVertexPars = `#ifdef A3D_POINT_QUAD
out vec2 a3dPointUv;
#endif`;

export const pointVertexEnd = `{
  float a3dPointPx = u_pointSize;
#ifdef A3D_PARITY_POINT_ATTENUATION
  a3dPointPx *= (0.5 * u_resolutionFarTime.y) / max(gl_Position.w, 1e-3);
  if (gl_Position.w < 0.05) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
#endif
#ifdef A3D_POINT_QUAD
#if defined(A3D_PARITY_POINT_ATTENUATION) && !defined(A3D_POINT_UNCAPPED)
  a3dPointPx = min(a3dPointPx, u_pointMaxScreen * u_resolutionFarTime.y);
#endif
  int corner = gl_VertexID & 3;
  a3dPointUv = vec2(corner == 1 || corner == 2 ? 1.0 : 0.0, corner < 2 ? 1.0 : 0.0);
  gl_Position.xy += vec2(a3dPointUv.x - 0.5, 0.5 - a3dPointUv.y) * (2.0 * a3dPointPx / u_resolutionFarTime.xy) * gl_Position.w;
#elif defined(A3D_PARITY_POINT_ATTENUATION)
  gl_PointSize = min(a3dPointPx, u_pointMaxScreen * u_resolutionFarTime.y);
#endif
}`;

export const billboardPars = `
#ifdef A3D_POINT_QUAD
in vec2 a3dPointUv;
#define A3D_BILLBOARD_UV a3dPointUv
#elif defined(A3D_PARITY_SPRITE)
#define A3D_BILLBOARD_UV v_uv
#else
#define A3D_BILLBOARD_UV gl_PointCoord
#endif
vec2 a3dBillboardUv(vec2 uv, vec2 offset, vec2 scale, float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, s, -s, c) * (uv * scale) + offset;
}
#ifdef A3D_PARITY_POINT_MAP
uniform sampler2D u_pointMap;
uniform vec2 u_pointMapScale;
uniform vec2 u_pointMapOffset;
uniform float u_pointMapRotation;
#endif
#ifdef A3D_BILLBOARD_MASK
uniform sampler2D u_billboardMask;
uniform vec2 u_billboardMaskScale;
uniform vec2 u_billboardMaskOffset;
uniform float u_billboardMaskRotation;
#endif`;

export const billboardMaterial = `
#ifdef A3D_PARITY_POINT_MAP
#if defined(A3D_POINT_TRANSFORM) || defined(A3D_POINT_QUAD)
a3dBaseColor *= texture(u_pointMap, a3dBillboardUv(A3D_BILLBOARD_UV, u_pointMapOffset, u_pointMapScale, u_pointMapRotation));
#else
a3dBaseColor *= texture(u_pointMap, gl_PointCoord);
#endif
#endif
#ifdef A3D_BILLBOARD_MASK
a3dBaseColor.a *= texture(u_billboardMask, a3dBillboardUv(A3D_BILLBOARD_UV, u_billboardMaskOffset, u_billboardMaskScale, u_billboardMaskRotation)).g;
#endif
#ifdef A3D_PARITY_POINT_ROUND
if (length(A3D_BILLBOARD_UV - vec2(0.5)) > 0.5) discard;
#endif`;
