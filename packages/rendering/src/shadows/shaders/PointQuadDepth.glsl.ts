// GLSL ES sources for `PointQuadDepth.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

import { ALPHA_HASH_GLSL } from "../../program/alphaHash";
import type { PointQuadDepthVariant } from "../PointQuadDepth";

/** Point-map / billboard-mask UV transform (offset, scale, rotation) shared by the map and mask taps. */
const POINT_QUAD_BILLBOARD_UV_GLSL = `vec2 a3dPointMapUv(vec2 uv, vec2 offset, vec2 scale, float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, s, -s, c) * (uv * scale) + offset;
}`;

/** Point-quad depth vertex stage of one coverage variant; `marker` is the program marker comment. */
export const pointQuadDepthVertexGlsl = (marker: string, v: PointQuadDepthVariant): string => `#version 300 es
// ${marker}
precision highp float;
layout(location = 0) in vec3 a_position;
layout(location = 3) in vec2 a_pointCorner;
${v.vertexAlpha ? "layout(location = 4) in vec4 a_color;\nout float v_pointVertexAlpha;" : ""}
uniform mat4 u_modelMatrix;
uniform mat4 u_a3dPointSceneViewProjection;
uniform mat4 u_a3dPointSceneInverseViewProjection;
uniform mat4 u_a3dDepthViewProjection;
uniform vec4 u_a3dPointRaster;
${v.logarithmic ? "uniform mat4 u_a3dLogDepthView;\nout float v_a3dViewDistance;" : ""}
out vec2 v_pointCoord;
out float v_pointInvalid;
${v.hash ? "out vec3 v_pointWorld;" : ""}
void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  vec4 sceneClip = u_a3dPointSceneViewProjection * world;
  vec4 position = vec4(2.0, 2.0, 2.0, 1.0);
  vec3 cornerWorld = world.xyz;
  float invalid = 1.0;
  if (sceneClip.w > 1e-6${v.attenuated ? " && sceneClip.w >= 0.05" : ""}) {
    float pixels = ${v.attenuated
      ? `u_a3dPointRaster.x * (0.5 * u_a3dPointRaster.z) / max(sceneClip.w, 1e-3)${v.uncapped ? "" : ";\n    pixels = min(pixels, u_a3dPointRaster.w * u_a3dPointRaster.z)"}`
      : "min(max(u_a3dPointRaster.x, 1.0), 256.0)"};
    vec2 direction = vec2(a_pointCorner.x - 0.5, 0.5 - a_pointCorner.y);
    vec4 expanded = vec4(sceneClip.xy + direction * (2.0 * pixels / u_a3dPointRaster.yz) * sceneClip.w, sceneClip.zw);
    vec4 worldH = u_a3dPointSceneInverseViewProjection * expanded;
    if (worldH.w > 1e-8) {
      cornerWorld = worldH.xyz / worldH.w;
      position = u_a3dDepthViewProjection * vec4(cornerWorld, 1.0);
      invalid = 0.0;
    }
  }
  v_pointCoord = a_pointCorner;
  v_pointInvalid = invalid;
  ${v.vertexAlpha ? "v_pointVertexAlpha = a_color.a;" : ""}
  ${v.hash ? "v_pointWorld = cornerWorld;" : ""}
  ${v.logarithmic ? "v_a3dViewDistance = -(u_a3dLogDepthView * vec4(cornerWorld, 1.0)).z;" : ""}
  gl_Position = position;
}
`;

/** Point-quad depth fragment stage of one coverage variant; `marker` is the program marker comment. */
export const pointQuadDepthFragmentGlsl = (marker: string, v: PointQuadDepthVariant): string => `#version 300 es
// ${marker}
precision highp float;
uniform vec4 u_baseColor;
uniform float u_alphaCutoff;
in vec2 v_pointCoord;
in float v_pointInvalid;
${v.vertexAlpha ? "in float v_pointVertexAlpha;" : ""}
${v.hash ? `in vec3 v_pointWorld;\n${ALPHA_HASH_GLSL}` : ""}
${v.map || v.mask ? POINT_QUAD_BILLBOARD_UV_GLSL : ""}
${v.map ? "uniform sampler2D u_pointMap;" : ""}
${v.map && v.transformed ? "uniform vec2 u_pointMapOffset;\nuniform vec2 u_pointMapScale;\nuniform float u_pointMapRotation;" : ""}
${v.mask ? "uniform sampler2D u_billboardMask;\nuniform vec2 u_billboardMaskOffset;\nuniform vec2 u_billboardMaskScale;\nuniform float u_billboardMaskRotation;" : ""}
${v.logarithmic ? "in float v_a3dViewDistance;\nuniform vec2 u_a3dLogDepthRange;" : ""}
out vec4 outColor;
void main() {
  if (v_pointInvalid > 0.0) discard;
  ${v.round ? "if (length(v_pointCoord - vec2(0.5)) > 0.5) discard;" : ""}
  float alpha = u_baseColor.a${v.vertexAlpha ? " * v_pointVertexAlpha" : ""};
  ${v.map ? `alpha *= texture(u_pointMap, ${v.transformed ? "a3dPointMapUv(v_pointCoord, u_pointMapOffset, u_pointMapScale, u_pointMapRotation)" : "v_pointCoord"}).a;` : ""}
  ${v.mask ? "alpha *= texture(u_billboardMask, a3dPointMapUv(v_pointCoord, u_billboardMaskOffset, u_billboardMaskScale, u_billboardMaskRotation)).g;" : ""}
  if (alpha < u_alphaCutoff) discard;
  ${v.hash ? "if (alpha <= a3dAlphaHash(v_pointWorld)) discard;" : ""}
  ${v.logarithmic ? `float logNear = log(u_a3dLogDepthRange.x);
  float logDepth = clamp((log(max(v_a3dViewDistance, u_a3dLogDepthRange.x)) - logNear) / (log(u_a3dLogDepthRange.y) - logNear), 0.0, 1.0);
  gl_FragDepth = logDepth;
  outColor = vec4(vec3(logDepth), 1.0);` : "outColor = vec4(vec3(gl_FragCoord.z), 1.0);"}
}
`;
