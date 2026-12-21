// GLSL ES sources for `GaussianSplatEngine.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const GAUSSIAN_SPLAT_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadCorner;
layout(location = 1) in vec4 aSplatPosOpacity;
layout(location = 2) in vec3 aSplatScale;
layout(location = 3) in vec4 aSplatRotation;
layout(location = 4) in vec3 aSplatColor;

uniform mat4 uViewMatrix;
uniform mat4 uProjMatrix;
uniform mat4 uModelMatrix;
uniform vec4 uViewport;      // width, height, near, far
uniform vec4 uParams;        // sigmaCutoff, opacityCutoff, maxRadiusPx, stereoEyeOffset
uniform int uProjectionMode; // 0 = ewa, 1 = 3dgut, 2 = htgs
uniform int uStereoXr;

out vec4 vColor;
out vec2 vLocalOffset;
out float vViewDepth;

mat3 quatToMat3(vec4 q) {
  vec4 nq = normalize(q);
  float x = nq.x, y = nq.y, z = nq.z, w = nq.w;
  return mat3(
    vec3(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)),
    vec3(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)),
    vec3(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y))
  );
}

void main() {
  vec3 worldPos = (uModelMatrix * vec4(aSplatPosOpacity.xyz, 1.0)).xyz;
  vec3 viewPos = (uViewMatrix * vec4(worldPos, 1.0)).xyz;
  if (uStereoXr != 0) { viewPos.x += uParams.w; }
  float depth = -viewPos.z;
  if (depth <= uViewport.z || aSplatPosOpacity.w <= uParams.y) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vColor = vec4(0.0);
    vLocalOffset = vec2(0.0);
    vViewDepth = depth;
    return;
  }

  vec4 clip = uProjMatrix * vec4(viewPos, 1.0);
  vec3 ndc = clip.xyz / clip.w;
  float fx = uProjMatrix[0][0] * 0.5 * uViewport.x;
  float fy = uProjMatrix[1][1] * 0.5 * uViewport.y;
  mat3 M = mat3(uViewMatrix) * mat3(uModelMatrix) * quatToMat3(aSplatRotation) * mat3(
    vec3(aSplatScale.x, 0.0, 0.0),
    vec3(0.0, aSplatScale.y, 0.0),
    vec3(0.0, 0.0, aSplatScale.z)
  );
  mat3 sigmaV = M * transpose(M);

  float cxx = 0.3, cxy = 0.0, cyy = 0.3;
  vec2 dGrad = vec2(0.0);

  if (uProjectionMode == 1) {
    float spread = 1.7320508;
    vec2 centerPx = (ndc.xy * 0.5 + 0.5) * uViewport.xy;
    vec2 pts[7];
    pts[0] = centerPx;
    vec2 mu = 0.25 * centerPx;
    for (int k = 0; k < 3; k++) {
      vec3 col = M[k] * spread;
      vec4 cp = uProjMatrix * vec4(viewPos + col, 1.0);
      vec4 cm = uProjMatrix * vec4(viewPos - col, 1.0);
      vec2 pp = (cp.xy / max(1e-4, cp.w) * 0.5 + 0.5) * uViewport.xy;
      vec2 pm = (cm.xy / max(1e-4, cm.w) * 0.5 + 0.5) * uViewport.xy;
      pts[1 + k * 2] = pp;
      pts[2 + k * 2] = pm;
      mu += 0.125 * (pp + pm);
    }
    for (int i = 0; i < 7; i++) {
      float w = (i == 0) ? 0.25 : 0.125;
      vec2 d = pts[i] - mu;
      cxx += w * d.x * d.x;
      cxy += w * d.x * d.y;
      cyy += w * d.y * d.y;
    }
  } else {
    float invZ = 1.0 / max(1e-4, depth);
    float invZ2 = invZ * invZ;
    vec3 j0 = vec3(fx * invZ, 0.0, fx * viewPos.x * invZ2);
    vec3 j1 = vec3(0.0, fy * invZ, fy * viewPos.y * invZ2);
    cxx += dot(j0, sigmaV * j0);
    cxy += dot(j0, sigmaV * j1);
    cyy += dot(j1, sigmaV * j1);
    if (uProjectionMode == 2) {
      float detS = max(1e-8, sigmaV[0][0] * sigmaV[1][1] - sigmaV[0][1] * sigmaV[0][1]);
      float dzx = (sigmaV[1][1] * sigmaV[0][2] - sigmaV[0][1] * sigmaV[1][2]) / detS;
      float dzy = (sigmaV[0][0] * sigmaV[1][2] - sigmaV[0][1] * sigmaV[0][2]) / detS;
      dGrad = vec2(-dzx * depth / max(1e-4, fx), -dzy * depth / max(1e-4, fy));
      float tighten = 0.85 + 0.15 * (depth / length(viewPos));
      cxx *= tighten; cxy *= tighten; cyy *= tighten;
    }
  }

  float mid = 0.5 * (cxx + cyy);
  float disc = sqrt(max(0.0, 0.25 * (cxx - cyy) * (cxx - cyy) + cxy * cxy));
  float lam1 = max(0.1, mid + disc);
  float lam2 = max(0.1, mid - disc);
  float r1 = min(uParams.z, uParams.x * sqrt(lam1));
  float r2 = min(uParams.z, uParams.x * sqrt(lam2));
  vec2 rawAxis = vec2(cxy, lam1 - cxx);
  vec2 majorDir = length(rawAxis) > 1e-6 ? normalize(rawAxis) : vec2(1.0, 0.0);
  vec2 minorDir = vec2(-majorDir.y, majorDir.x);
  vec2 pxOffset = majorDir * (aQuadCorner.x * r1) + minorDir * (aQuadCorner.y * r2);
  vec2 ndcOffset = vec2(pxOffset.x * 2.0 / uViewport.x, pxOffset.y * 2.0 / uViewport.y);

  gl_Position = vec4(ndc.xy + ndcOffset, ndc.z, 1.0);
  vColor = vec4(aSplatColor, aSplatPosOpacity.w);
  vLocalOffset = aQuadCorner * uParams.x;
  vViewDepth = depth + dot(dGrad, pxOffset);
}
`;

export const GAUSSIAN_SPLAT_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uSceneDepth;
uniform vec4 uViewport;      // width, height, near, far
uniform vec4 uParams;        // sigmaCutoff, opacityCutoff, maxRadiusPx, stereoEyeOffset
uniform int uDepthComposite; // 1 = hardware PBR depth composite enabled

in vec4 vColor;
in vec2 vLocalOffset;
in float vViewDepth;

out vec4 fragColor;

float linearizeDepth(float depthNdc, float nearP, float farP) {
  float z = depthNdc * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-6, farP + nearP - z * (farP - nearP));
}

void main() {
  float r2 = dot(vLocalOffset, vLocalOffset);
  if (r2 > uParams.x * uParams.x) discard;
  float weight = exp(-0.5 * r2);
  float alpha = min(0.99, vColor.a * weight);
  if (alpha < uParams.y) discard;

  if (uDepthComposite != 0) {
    vec2 uv = gl_FragCoord.xy / max(vec2(1.0), uViewport.xy);
    float sceneZ = texture(uSceneDepth, uv).r;
    float sceneLinear = linearizeDepth(sceneZ, uViewport.z, uViewport.w);
    if (vViewDepth > sceneLinear) discard;
    float softBand = clamp((sceneLinear - vViewDepth) * 40.0, 0.0, 1.0);
    alpha *= softBand;
  }
  fragColor = vec4(vColor.rgb * alpha, alpha);
}
`;
