// GLSL ES sources for `LiveReflectionSurfaceShader.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const LIVE_REFLECTION_VERTEX_GLSL = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
layout(location = 2) in vec2 a_uv;
uniform mat4 u_modelViewProjection;
uniform mat4 u_modelMatrix;
out vec2 v_rsUv;
out vec2 v_rsLocal;
out vec3 v_rsWorld;
void main() {
  v_rsUv = a_uv;
  v_rsLocal = a_position.xy;
  v_rsWorld = (u_modelMatrix * vec4(a_position, 1.0)).xyz;
  gl_Position = u_modelViewProjection * vec4(a_position, 1.0);
}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const LIVE_REFLECTION_PANE_FRAGMENT_TEMPLATE = (glslCommon: unknown): string => /* glsl */ `#version 300 es
precision highp float;
${glslCommon}
uniform sampler2D u_rsCapture;
uniform sampler2D u_rsCaptureDepth;

void main() {
  vec3 normal = normalize(u_rsNormal);
  vec3 toEye = u_cameraPosition - v_rsWorld;
  vec3 viewDir = normalize(-toEye);
  vec3 n = dot(toEye, normal) >= 0.0 ? normal : -normal;
  float cosTheta = clamp(abs(dot(viewDir, n)), 0.02, 1.0);
  vec2 slope = rsWaveSlope(v_rsLocal * u_rsPane.xy) * u_rsOptics.x;
  vec3 bent = normalize(n - u_rsAxisU * slope.x - u_rsAxisV * slope.y);
  float roughness = clamp(u_rsOptics.y, 0.0, 1.0);
  float blur = roughness * u_rsFlags.w;
  float f0 = u_rsWaves.w;
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
  vec3 color;
  bool env = rsHasEnv();
  if (u_rsFlags.x < 0.5) {
    vec2 uv = rsCapUv(v_rsUv, u_rsFlags.y) + vec2(slope.x * u_rsFlags.y, slope.y) * u_rsPane.zw;
    vec3 mirror = env && rsBackground(u_rsCaptureDepth, uv) ? rsEnv(reflect(viewDir, bent), roughness) : rsBlur(u_rsCapture, uv, blur);
    color = mirror * u_rsTint.rgb;
  } else {
    vec2 uv = rsCapUv(v_rsUv, u_rsFlags.y) - vec2(slope.x * u_rsFlags.y, slope.y) * u_rsPane.zw;
    vec3 behind = env && rsBackground(u_rsCaptureDepth, uv) ? rsEnv(refract(viewDir, bent, 0.67), roughness) : rsBlur(u_rsCapture, uv, blur);
    vec3 transmittance = u_rsTint.rgb * exp(-vec3(u_rsOptics.z * u_rsOptics.w / cosTheta));
    color = behind * transmittance * (1.0 - fresnel) + rsEnv(reflect(viewDir, bent), roughness) * fresnel;
  }
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const LIVE_REFLECTION_WATER_FRAGMENT_TEMPLATE = (glslCommon: unknown): string => /* glsl */ `#version 300 es
precision highp float;
${glslCommon}
uniform sampler2D u_rsReflection;
uniform sampler2D u_rsReflectionDepth;
uniform sampler2D u_rsRefraction;
uniform sampler2D u_rsRefractionDepth;
uniform vec4 u_rsDepthRange;
uniform vec3 u_rsAbsorption;
uniform vec3 u_rsDeepColor;

float rsColumn(vec2 uv) {
  ivec2 size = ivec2(u_rsTexel.zw);
  ivec2 pixel = clamp(ivec2(rsSampleUv(uv) * u_rsTexel.zw), ivec2(0), size - ivec2(1));
  float d = texelFetch(u_rsRefractionDepth, pixel, 0).r;
  if (d >= 0.999999) return u_rsDepthRange.z;
  float z = d * 2.0 - 1.0;
  float n = u_rsDepthRange.x;
  float f = u_rsDepthRange.y;
  float linearDepth = 2.0 * n * f / max(f + n - z * (f - n), 1e-6);
  return clamp(linearDepth - n, 0.0, u_rsDepthRange.z);
}

void main() {
  vec3 normal = normalize(u_rsNormal);
  vec3 toEye = u_cameraPosition - v_rsWorld;
  vec3 viewDir = normalize(-toEye);
  vec3 n = dot(toEye, normal) >= 0.0 ? normal : -normal;
  float cosTheta = clamp(abs(dot(viewDir, n)), 0.02, 1.0);
  vec2 metres = v_rsLocal * u_rsPane.xy;
  float footprint = max(length(dFdx(metres)), length(dFdy(metres)));
  vec3 field = rsWaterField(metres, footprint) * u_rsOptics.x;
  vec2 slope = field.xy;
  float roughness = clamp(u_rsOptics.y, 0.0, 1.0);
  float blur = roughness * u_rsFlags.w;
  float f0 = u_rsWaves.w;
  vec3 bent = normalize(n - u_rsAxisU * slope.x - u_rsAxisV * slope.y);
  float cosBent = clamp(abs(dot(viewDir, bent)), 0.02, 1.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosBent, 5.0);
  vec2 refrBase = rsCapUv(v_rsUv, u_rsFlags.y);
  float shore = clamp(rsColumn(refrBase) * u_rsDepthRange.w, 0.0, 1.0);
  // Refraction bends a near-vertical ray by about a quarter of the slope per metre of water.
  float reach = 0.25 * min(rsColumn(refrBase), 4.0) * shore;
  vec2 refrUv = refrBase - vec2(slope.x * u_rsFlags.y, slope.y) * reach / u_rsPane.xy;
  float column = rsColumn(refrUv);
  vec3 transmittance = exp(-u_rsAbsorption * (column / cosTheta));
  // Crests focus light on the bed and troughs spread it; strongest near one metre of water, blurred out below.
  float focus = clamp(field.z * (column / (0.6 + column * column * 0.35)), -0.45, 1.4) * shore;
  vec3 bed = rsBlur(u_rsRefraction, refrUv, blur * 0.5) * (1.0 + focus * (0.75 + 0.45 * max(focus, 0.0)));
  vec3 water = bed * transmittance + u_rsDeepColor * (vec3(1.0) - transmittance);
  vec2 mirrorUv = rsCapUv(v_rsUv, -u_rsFlags.y) + vec2(-slope.x * u_rsFlags.y, slope.y) * u_rsPane.zw * 2.0;
  vec3 mirror = rsHasEnv() && rsBackground(u_rsReflectionDepth, mirrorUv) ? rsEnv(reflect(viewDir, bent), roughness) : rsBlur(u_rsReflection, mirrorUv, blur);
  vec3 color = mix(water, mirror, fresnel) * u_rsTint.rgb;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;
