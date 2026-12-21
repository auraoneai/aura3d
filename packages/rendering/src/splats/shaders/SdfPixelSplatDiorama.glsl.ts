// GLSL ES sources for `SdfPixelSplatDiorama.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const SDF_PIXEL_DIORAMA_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;

out vec2 vUv;

void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  gl_Position = vec4(p, 0.0, 1.0);
  vUv = p * 0.5 + 0.5;
}
`;

export const SDF_PIXEL_DIORAMA_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uColorTex;
uniform sampler2D uNormalAoTex;
uniform sampler2D uDepthTex;
uniform vec4 uViewport;           // fullWidth, fullHeight, pixelWidth, pixelHeight
uniform vec4 uLightDirAndOutline; // lightDir.xyz, outlineEnabled (0 or 1)
uniform vec4 uStyleParams;        // ditherStrength, depthThreshold, normalThreshold, paletteSteps

in vec2 vUv;
out vec4 fragColor;

float bayer4x4(ivec2 p) {
  int idx = (p.y & 3) * 4 + (p.x & 3);
  float v = 0.0;
  if (idx == 1) v = 8.0; else if (idx == 2) v = 2.0; else if (idx == 3) v = 10.0;
  else if (idx == 4) v = 12.0; else if (idx == 5) v = 4.0; else if (idx == 6) v = 14.0; else if (idx == 7) v = 6.0;
  else if (idx == 8) v = 3.0; else if (idx == 9) v = 11.0; else if (idx == 10) v = 1.0; else if (idx == 11) v = 9.0;
  else if (idx == 12) v = 15.0; else if (idx == 13) v = 7.0; else if (idx == 14) v = 13.0; else if (idx == 15) v = 5.0;
  return (v + 0.5) / 16.0 - 0.5;
}

void main() {
  vec2 pixelRes = max(vec2(1.0), uViewport.zw);
  vec2 pixelCoord = floor(vUv * pixelRes);
  vec2 snappedUv = (pixelCoord + vec2(0.5)) / pixelRes;
  vec2 texel = vec2(1.0) / pixelRes;

  vec4 base = texture(uColorTex, snappedUv);
  vec4 nAo = texture(uNormalAoTex, snappedUv);
  vec3 centerN = normalize(nAo.xyz * 2.0 - 1.0);
  float ao = clamp(nAo.w, 0.0, 1.0);
  float centerD = texture(uDepthTex, snappedUv).r;

  float ndl = max(0.0, dot(centerN, normalize(uLightDirAndOutline.xyz)));
  float lit = (0.35 + 0.65 * ndl) * (0.45 + 0.55 * ao);
  float dither = bayer4x4(ivec2(pixelCoord)) * uStyleParams.x;
  float steps = max(2.0, uStyleParams.w);
  vec3 quantColor = floor(clamp(base.rgb * lit + dither / steps, vec3(0.0), vec3(1.0)) * steps + 0.5) / steps;

  vec3 finalRgb = quantColor;
  if (uLightDirAndOutline.w > 0.5) {
    float dL = texture(uDepthTex, snappedUv - vec2(texel.x, 0.0)).r;
    float dR = texture(uDepthTex, snappedUv + vec2(texel.x, 0.0)).r;
    float dU = texture(uDepthTex, snappedUv + vec2(0.0, texel.y)).r;
    float dD = texture(uDepthTex, snappedUv - vec2(0.0, texel.y)).r;
    float depthEdge = max(max(dL - centerD, dR - centerD), max(dU - centerD, dD - centerD));

    vec3 nL = normalize(texture(uNormalAoTex, snappedUv - vec2(texel.x, 0.0)).xyz * 2.0 - 1.0);
    vec3 nU = normalize(texture(uNormalAoTex, snappedUv + vec2(0.0, texel.y)).xyz * 2.0 - 1.0);
    float normalEdge = max(1.0 - dot(centerN, nL), 1.0 - dot(centerN, nU));

    if (depthEdge > uStyleParams.y) {
      finalRgb *= 0.22;
    } else if (normalEdge > uStyleParams.z) {
      finalRgb *= 0.58;
    }
  }
  fragColor = vec4(finalRgb, base.a);
}
`;

export const SDF_PIXEL_SHADOW_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadCorner;
layout(location = 1) in vec4 aPositionRadius;
layout(location = 2) in vec4 aNormalOpacity;

uniform mat4 uLightViewProj;
uniform mat4 uModelMatrix;

out vec2 vLocalDisc;

void main() {
  vec3 n = normalize(aNormalOpacity.xyz);
  vec3 up = abs(n.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 t = normalize(cross(up, n));
  vec3 b = cross(n, t);
  vec3 localPos = aPositionRadius.xyz + (t * aQuadCorner.x + b * aQuadCorner.y) * aPositionRadius.w;
  gl_Position = uLightViewProj * uModelMatrix * vec4(localPos, 1.0);
  vLocalDisc = aQuadCorner;
}
`;

export const SDF_PIXEL_SHADOW_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;

in vec2 vLocalDisc;
out vec4 fragColor;

void main() {
  if (dot(vLocalDisc, vLocalDisc) > 1.0) discard;
  fragColor = vec4(1.0);
}
`;
