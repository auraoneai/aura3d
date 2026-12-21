// GLSL ES sources for `HydraulicErosion.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const TRIPLANAR_TERRAIN_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.triplanar-terrain — dual WebGL2 + WebGPU triplanar eroded terrain shader marker.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;

void main() {
  vec4 world4 = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world4.xyz;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  gl_Position = u_viewProjection * world4;
}
`;

export const TRIPLANAR_TERRAIN_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.triplanar-terrain — dual WebGL2 + WebGPU triplanar eroded terrain shader marker.

in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_fogColor;
uniform vec4 u_terrainParams;   // [waterLevel, wetBand, snowLevel, snowBlend]
uniform vec4 u_triplanarParams; // [rockScale, turfScale, sharpness, fogDensity]
uniform vec3 u_rockColor;
uniform vec3 u_turfColor;
uniform vec3 u_sandColor;
uniform vec3 u_snowColor;
uniform sampler2D u_erosionMap;

out vec4 o_color;

float a3dHash2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float a3dValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dHash2(i), a3dHash2(i + vec2(1.0, 0.0)), u.x),
    mix(a3dHash2(i + vec2(0.0, 1.0)), a3dHash2(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float a3dFbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * a3dValueNoise(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(11.3, 7.1);
    a *= 0.5;
  }
  return v;
}

// Procedural sedimentary rock grain sampled on a 2D projection plane.
vec3 a3dRockPlane(vec2 uv, vec3 baseColor) {
  float strata = sin(uv.y * 5.2 + a3dFbm2(uv * 0.65) * 3.8) * 0.5 + 0.5;
  float grain = a3dFbm2(uv * 2.6);
  float cracks = smoothstep(0.32, 0.52, abs(a3dFbm2(uv * 1.45) - 0.5) * 2.0);
  return baseColor * mix(0.62, 1.24, strata * 0.55 + grain * 0.45) * mix(0.72, 1.0, cracks);
}

// World-space triplanar cliff projection (zero stretching on vertical canyon faces).
vec3 a3dTriplanarRock(vec3 wp, vec3 n, float scale, float sharpness, vec3 baseColor) {
  vec3 w = pow(abs(n) + vec3(1e-4), vec3(max(sharpness, 1.0)));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec3 colX = a3dRockPlane(wp.zy * scale, baseColor);
  vec3 colY = a3dRockPlane(wp.xz * scale, baseColor * 1.06);
  vec3 colZ = a3dRockPlane(wp.xy * scale, baseColor);
  return colX * w.x + colY * w.y + colZ * w.z;
}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  vec4 er = textureLod(u_erosionMap, clamp(v_uv, 0.0, 1.0), 0.0);
  float rockExposure = er.g;
  float flowMask = er.b;
  float sedimentMask = er.a;

  // 1. Triplanar cliff rock vs meadow turf + alluvial sediment.
  vec3 cliffRock = a3dTriplanarRock(v_worldPos, N, u_triplanarParams.x, u_triplanarParams.z, u_rockColor);
  float turfNoise = a3dFbm2(v_worldPos.xz * u_triplanarParams.y);
  vec3 turf = u_turfColor * mix(0.74, 1.22, turfNoise);
  // Darken lush mossy turf along eroded water flow gullies.
  turf = mix(turf, turf * vec3(0.58, 0.78, 0.62), smoothstep(0.18, 0.78, flowMask));

  // Alluvial gravel/sand fans deposited in flat valley basins and shorelines.
  vec3 sand = u_sandColor * mix(0.84, 1.16, a3dFbm2(v_worldPos.xz * u_triplanarParams.y * 1.7));
  float slopeSteepness = 1.0 - clamp(N.y, 0.0, 1.0);
  float rockWeight = clamp(max(smoothstep(0.16, 0.48, slopeSteepness), rockExposure * 0.92), 0.0, 1.0);

  vec3 albedo = mix(turf, sand, smoothstep(0.25, 0.85, sedimentMask) * (1.0 - rockWeight));
  albedo = mix(albedo, cliffRock, rockWeight);
  float roughness = mix(0.86, 0.78, rockWeight);

  // 2. Wet waterline & darkened capillary shoreline band near/below waterLevel.
  float waterLevel = u_terrainParams.x;
  float wetBand = max(u_terrainParams.y, 0.15);
  float aboveWater = v_worldPos.y - waterLevel;
  float beachMask = 1.0 - smoothstep(0.0, wetBand * 2.2, aboveWater);
  albedo = mix(albedo, sand, beachMask * (1.0 - rockWeight * 0.65));
  float wetness = 1.0 - smoothstep(-0.2, wetBand, aboveWater);
  wetness = max(wetness, smoothstep(0.45, 0.92, flowMask) * 0.75);
  albedo *= mix(1.0, 0.54, wetness);
  roughness = mix(roughness, 0.14, wetness);

  // 3. Dynamic snow-level settling on ledges/gentler slopes, sliding off steep cliffs.
  float snowLevel = u_terrainParams.z;
  float snowBlend = max(u_terrainParams.w, 0.5);
  float snowDrift = (a3dFbm2(v_worldPos.xz * 0.09) - 0.5) * snowBlend * 0.8;
  float snowElev = smoothstep(snowLevel - snowBlend + snowDrift, snowLevel + snowBlend + snowDrift, v_worldPos.y);
  float snowSlope = smoothstep(0.46, 0.82, N.y);
  float snowMask = snowElev * snowSlope * (1.0 - wetness * 0.75);
  vec3 snowCol = u_snowColor * mix(0.92, 1.04, a3dFbm2(v_worldPos.xz * 1.4));
  albedo = mix(albedo, snowCol, snowMask);
  roughness = mix(roughness, 0.38, snowMask);

  // Direct sun + hemisphere sky bounce + Blinn-Phong specular (crisp on wet rock & snow).
  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float specPower = mix(8.0, 96.0, clamp(1.0 - roughness, 0.0, 1.0));
  float specAmt = pow(max(dot(N, H), 0.0), specPower) * mix(0.04, 0.65, clamp(1.0 - roughness, 0.0, 1.0));
  vec3 hemi = mix(vec3(0.08, 0.09, 0.08), u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 lit = albedo * (hemi + u_sunColor * ndl) + u_sunColor * specAmt;

  // Exponential distance aerial perspective fog.
  float dist = length(u_cameraPosition - v_worldPos);
  float fogFactor = 1.0 - exp(-dist * max(u_triplanarParams.w, 0.0));
  vec3 finalCol = mix(lit, u_fogColor, clamp(fogFactor, 0.0, 1.0));

  o_color = vec4(finalCol, 1.0);
}
`;

export const WATERFALL_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.waterfall — dual WebGL2 + WebGPU two-curtain waterfall + plunge-pool foam marker.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_curtainLayer;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform float u_time;
uniform vec4 u_waterfallParams; // [flowSpeed, width, height, mistStrength]

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out float v_layer;

void main() {
  vec3 localPos = a_position;
  float speed = max(u_waterfallParams.x, 0.2);

  // Subtle tumbling wave billow on the two vertical curtains; gentle boiling heave on plunge pool.
  if (a_curtainLayer < 1.5) {
    float drop = 1.0 - a_uv.y;
    float curtainSpeed = speed * (a_curtainLayer > 0.5 ? 1.28 : 0.92);
    float wave = sin(a_uv.y * 14.0 + u_time * curtainSpeed * 5.5 + a_uv.x * 9.0)
               + 0.5 * cos(a_uv.y * 23.0 + u_time * curtainSpeed * 7.8 - a_uv.x * 13.0);
    float amp = (0.045 + 0.04 * a_curtainLayer) * smoothstep(0.0, 0.25, drop);
    localPos += a_normal * (wave * amp);
  } else {
    float r = length((a_uv - 0.5) * 2.0);
    float boil = sin(r * 18.0 - u_time * speed * 6.5) * 0.045 * (1.0 - r);
    localPos.y += boil;
  }

  vec4 world4 = u_modelMatrix * vec4(localPos, 1.0);
  v_worldPos = world4.xyz;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  v_layer = a_curtainLayer;
  gl_Position = u_viewProjection * world4;
}
`;

export const WATERFALL_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.waterfall — dual WebGL2 + WebGPU two-curtain waterfall + plunge-pool foam marker.

in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in float v_layer;

uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_waterfallParams; // [flowSpeed, width, height, mistStrength]
uniform vec3 u_waterColor;
uniform vec3 u_foamColor;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;

out vec4 o_color;

float a3dWfHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float a3dWfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dWfHash(i), a3dWfHash(i + vec2(1.0, 0.0)), u.x),
    mix(a3dWfHash(i + vec2(0.0, 1.0)), a3dWfHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float a3dWfFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * a3dWfNoise(p);
    p = p * 2.05 + vec2(5.7, 3.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  float speed = max(u_waterfallParams.x, 0.2);
  float mistStrength = clamp(u_waterfallParams.w, 0.0, 1.5);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  float ndl = max(dot(N, L), 0.0);

  if (v_layer >= 1.5) {
    // Plunge-pool boiling concentric foam disc & rising mist halo.
    vec2 centered = (v_uv - 0.5) * 2.0;
    float r = length(centered);
    if (r > 1.0) discard;
    float angle = atan(centered.y, centered.x);
    float ringWave = 0.5 + 0.5 * sin(r * 16.0 - u_time * speed * 5.2 + a3dWfNoise(centered * 4.5) * 3.0);
    float bubbles = a3dWfFbm(vec2(angle * 2.2, r * 7.0 - u_time * speed * 1.9));
    float coreBoil = (1.0 - smoothstep(0.18, 0.92, r)) * (0.55 + 0.45 * bubbles);
    float ringFoam = smoothstep(0.45, 0.85, ringWave * bubbles) * (1.0 - smoothstep(0.55, 1.0, r));
    float foamMask = clamp(coreBoil + ringFoam * 0.85 + mistStrength * 0.18 * (1.0 - r), 0.0, 1.0);
    vec3 col = mix(u_waterColor, u_foamColor, foamMask);
    col = col * (u_skyColor * 0.42 + u_sunColor * (0.45 + 0.55 * ndl)) + u_skyColor * fresnel * 0.35;
    float alpha = clamp(foamMask * (1.0 - smoothstep(0.68, 1.0, r)), 0.0, 0.96);
    if (alpha < 0.02) discard;
    o_color = vec4(col, alpha);
    return;
  }

  // Two-curtain falling cascade: inner aerated core (0) + outer spray veil (1).
  float isOuter = step(0.5, v_layer);
  float drop = 1.0 - v_uv.y;
  float accel = mix(0.85, 1.35, sqrt(clamp(drop, 0.0, 1.0)));
  float scroll = u_time * speed * mix(1.0, 1.38, isOuter);

  // Stretched domain-warped vertical water ribbons.
  vec2 uvPrimary = vec2(v_uv.x * mix(7.5, 11.0, isOuter), v_uv.y * 2.6 + scroll * accel);
  vec2 uvSecondary = vec2(v_uv.x * 16.0 + 3.1, v_uv.y * 4.2 + scroll * 1.55);
  float streakA = a3dWfFbm(uvPrimary);
  float streakB = a3dWfFbm(uvSecondary + vec2(streakA * 0.65, 0.0));
  float streaks = streakA * 0.6 + streakB * 0.4;

  // Crest lip shimmer at top + aerated splash foam at plunge base.
  float crestFoam = smoothstep(0.86, 0.99, v_uv.y) * (0.65 + 0.35 * streakB);
  float plungeFoam = (1.0 - smoothstep(0.0, 0.28, v_uv.y)) * (0.65 + 0.35 * streakA) * (0.8 + 0.35 * mistStrength);
  float edgeFeather = smoothstep(0.0, 0.14, v_uv.x) * smoothstep(1.0, 0.86, v_uv.x);
  float foamAmount = clamp(smoothstep(mix(0.46, 0.38, isOuter), 0.82, streaks) + crestFoam * 0.75 + plungeFoam * 0.85, 0.0, 1.0);

  vec3 baseWater = mix(u_waterColor * 0.82, u_waterColor * 1.18, streakA);
  vec3 col = mix(baseWater, u_foamColor, foamAmount);
  vec3 H = normalize(L + V);
  float glint = pow(max(dot(N, H), 0.0), 48.0) * (0.35 + 0.45 * crestFoam);
  col = col * (u_skyColor * 0.42 + u_sunColor * (0.42 + 0.58 * ndl)) + u_sunColor * glint + u_skyColor * fresnel * 0.28;

  float baseAlpha = mix(0.86, 0.56, isOuter);
  float alpha = clamp((baseAlpha * (0.55 + 0.45 * streaks) + foamAmount * 0.38) * edgeFeather, 0.0, 0.98);
  if (alpha < 0.02) discard;
  o_color = vec4(col, alpha);
}
`;
