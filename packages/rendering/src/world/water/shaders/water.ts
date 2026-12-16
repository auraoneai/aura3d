/**
 * `a3d_prd10_water` — PRD-10 §8.6 water fragment chunk: dual-scroll normal
 * detail, Schlick Fresnel (IOR 1.33), scene-depth refraction with foreground
 * rejection, Beer-Lambert absorption, shore + crest foam.
 * IBL specular, sun GGX specular, shadow factor and fog come from shared C-09 /
 * C-11 / C-13 / C-21 chunks at link time (`a3dWorldEnvSpecular`,
 * `a3dDirectSpecularGGX`, `a3dSunShadowAt`, `a3dApplyFog`, `a3dSunIrradiance`,
 * `a3dSkyIrradiance`); Path S binds `a3d_prd10_world_light_fallback`.
 */
import { waterSampling } from "./flowingWater.js";
import type { ShaderChunk } from "../../../contracts/program.js";

const glsl = /* glsl */ `
uniform mat4 u_viewProjection;
uniform vec4 u_viewDepth;
uniform float u_reflectionScale;
uniform float u_opacity;
uniform float u_causticScale;
uniform float u_causticStrength;
uniform float u_normalScale;
uniform highp sampler2D u_sceneDepth;    // aura.scene.depth (C-01)
uniform sampler2D u_sceneColor;          // aura.scene.color.copy (C-01)
uniform highp sampler2D u_planarReflection;
uniform vec2 u_viewport;
uniform float u_near;
uniform float u_far;
uniform vec3 u_absorption;               // Beer-Lambert per channel
uniform vec3 u_scatterColor;
uniform vec3 u_deepColor;                // Low path: no SceneColorCopy
uniform vec3 u_shallowColor;
uniform float u_refractionStrength;
uniform float u_reflectionMode;            // 0: env specular, 1: C-13 SSR, 2: planar
uniform float u_reflectionDistort;
uniform float u_time;
uniform sampler2D u_foam;
uniform float u_foamShoreDepth;
uniform float u_foamCrest;

uniform vec2 u_depthMode; // orthographic, depth mode

float a3dWaterLinearDepth(float z) {
  if (u_depthMode.y == 1.0) z = 1.0 - z;
  if (u_depthMode.y == 2.0) return u_near * pow(u_far / u_near, z);
  if (u_depthMode.x > 0.5) return mix(u_near, u_far, z);
  return (2.0 * u_near * u_far) / max(u_far + u_near - (z * 2.0 - 1.0) * (u_far - u_near), 1e-6);
}

float a3dWaterSceneLinearDepth(vec2 uv) {
  vec3 packed = textureLod(u_sceneDepth, uv, 0.0).rgb;
  float n = packed.r + packed.g / 255.0 + packed.b / 65025.0;
  return u_near + n * (u_far - u_near);
}

${waterSampling("glsl")}
// Analytic wind chop and current-advected microstructure.
vec3 a3dWaterNormal(vec3 waveNormal, vec2 xz, float time) {
  vec2 gradient = vec2(0.0);
  float angle = 0.0;
  float frequency = 1.25;
  float amplitude = 1.0;
  float speed = 0.9;
  for (int i = 0; i < 5; i++) {
    vec2 direction = vec2(sin(angle), cos(angle));
    float x = dot(direction, xz) * frequency + time * speed;
    float wave = exp(sin(x) - 1.0);
    gradient += direction * wave * cos(x) * frequency * amplitude;
    angle += 1232.399963;
    frequency *= 1.19;
    amplitude *= 0.8;
    speed *= 1.08;
  }
  gradient -= a3dWaterFlow(xz, time) * 0.6;
  float camDist = length(xz - u_cameraPosition.xz);
  float distFade = 1.0 / (1.0 + camDist * 0.0085);
  gradient *= clamp(u_normalScale, 0.0, 2.5) * 0.35 * distFade;
  return normalize(vec3(waveNormal.x - gradient.x, waveNormal.y, waveNormal.z - gradient.y));
}

// Schlick Fresnel for water IOR 1.33.
float a3dWaterFresnel(vec3 n, vec3 V) {
  return 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
}

float a3dWaterHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float a3dWaterValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dWaterHash21(i), a3dWaterHash21(i + vec2(1.0, 0.0)), u.x),
    mix(a3dWaterHash21(i + vec2(0.0, 1.0)), a3dWaterHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Animated Voronoi caustics, evaluated in world X/Z so they project onto the shallow seabed.
float a3dWaterCaustics(vec2 p, float time) {
  vec2 base = floor(p);
  vec2 cell = fract(p);
  float nearest = 8.0;
  float second = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 neighbor = vec2(float(x), float(y));
      vec2 id = base + neighbor;
      float h1 = a3dWaterHash21(id);
      float h2 = a3dWaterHash21(id + vec2(19.19, 7.71));
      vec2 point = neighbor + 0.5 + 0.38 * vec2(sin(time * 0.65 + h1 * 6.2831853), cos(time * 0.58 + h2 * 6.2831853));
      float d = length(point - cell);
      if (d < nearest) { second = nearest; nearest = d; }
      else if (d < second) { second = d; }
    }
  }
  return 1.0 - smoothstep(0.015, 0.14, second - nearest);
}

// High-frequency sparkle normal for crisp sunlit open-water glitter.
vec3 a3dWaterGlitterNormal(vec3 baseNormal, vec2 xz, float time) {
  vec2 g = vec2(0.0);
  float angle = 2.17;
  float freq = 5.4;
  float amp = 0.52;
  float speed = 1.75;
  for (int i = 0; i < 4; i++) {
    vec2 d = vec2(sin(angle), cos(angle));
    float x = dot(d, xz) * freq + time * speed;
    float w = exp(sin(x) - 1.0);
    g += d * w * cos(x) * freq * amp;
    angle += 1232.399963;
    freq *= 1.38;
    amp *= 0.68;
    speed *= 1.14;
  }
  g *= max(u_normalScale, 0.15) * 0.095;
  return normalize(vec3(baseNormal.x - g.x, baseNormal.y, baseNormal.z - g.y));
}

// Depth-based refraction: offset scene UV, reject foreground leaks, noise-warped caustics, Beer-Lambert.
vec3 a3dWaterRefracted(vec2 suv, float waterZ, vec3 n, vec3 worldPos, out float outThickness) {
  float sceneZ = a3dWaterSceneLinearDepth(suv);
  float thickness = max(sceneZ - waterZ, 0.0);
  vec2 ruv = suv + n.xz * u_refractionStrength * clamp(thickness * 0.45, 0.0, 1.0);
  float refractedZ = a3dWaterSceneLinearDepth(ruv);
  if (refractedZ < waterZ) {
    ruv = suv;
  } else {
    thickness = max(refractedZ - waterZ, 0.0);
  }
  vec3 refracted = textureLod(u_sceneColor, ruv, 0.0).rgb;
  vec3 ray = worldPos - u_cameraPosition;
  float opticalDepth = min(1000.0, thickness * (u_depthMode.x > 0.5 ? 1.0 : length(ray) / max(waterZ, 0.0001)));
  vec3 receiver = worldPos + ray * (opticalDepth / max(length(ray), 0.0001));
  float drop = max(worldPos.y - receiver.y, 0.0);
  vec2 xz = (receiver.xz + u_sunDirection.xz * drop / max(0.05, u_sunDirection.y)) * (2.0 / u_causticScale);
  // Noise-warped organic caustics on the shallow seabed (no hexagonal net in deep water).
  vec2 warp = (vec2(
    a3dWaterValueNoise(xz * 0.48 + vec2(u_time * 0.07, 0.0)),
    a3dWaterValueNoise(xz * 0.48 + vec2(5.2, 1.3) - vec2(0.0, u_time * 0.06))
  ) - 0.5) * 1.15;
  float cA = a3dWaterCaustics((xz + warp) * 0.68 + n.xz * 0.35, u_time * 0.8);
  float cB = a3dWaterCaustics((xz - warp * 0.7) * 1.08 + vec2(3.7, 1.9), u_time * 0.68 + 2.0);
  float caustic = clamp(0.58 * cA + 0.42 * cB, 0.0, 1.0);
  float causticMask = smoothstep(0.06, 0.32, thickness) * exp(-0.82 * thickness);
  refracted *= 1.0 + caustic * u_causticStrength * causticMask * max(0.0, u_sunDirection.y);
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * opticalDepth);
  vec3 scatter = u_scatterColor * u_sunColor;
  outThickness = thickness;
  return refracted * T + scatter * (1.0 - T);
}

// Procedural shoreline contact lace + wave crest foam.
float a3dWaterFoam(vec2 xz, float thickness, float crest) {
  if (u_foamCrest >= 1.5) return 0.0;
  float n1 = a3dWaterValueNoise(xz * 2.8 + vec2(u_time * 0.14, u_time * 0.08));
  float n2 = a3dWaterValueNoise(xz * 7.2 - vec2(u_time * 0.2, 0.0));
  float laceNoise = n1 * 0.65 + n2 * 0.35;
  float shoreBand = u_foamShoreDepth > 0.0 && thickness > 0.001 ? (1.0 - smoothstep(0.0, max(u_foamShoreDepth, 0.02), thickness)) : 0.0;
  float shoreFoam = smoothstep(0.32, 0.62, shoreBand * (0.45 + laceNoise * 0.85));
  float crestFoam = (1.0 - smoothstep(u_foamCrest - 0.15, u_foamCrest, crest)) * smoothstep(0.45, 0.8, laceNoise) * 0.5;
  return clamp(shoreFoam + crestFoam, 0.0, 1.0);
}

// Planar reflection sample; env specular and SSR are link-time substitutions.
vec3 a3dWaterPlanarReflection(vec2 suv, vec3 n) {
  return textureLod(u_planarReflection, suv + n.xz * u_reflectionDistort, 0.0).rgb;
}
`;

const wgsl = /* wgsl */ `
@group(0) @binding(0) var u_normal0 : texture_2d<f32>;
@group(0) @binding(1) var u_normal1 : texture_2d<f32>;
@group(0) @binding(2) var u_sceneDepth : texture_2d<f32>;
@group(0) @binding(3) var u_sceneColor : texture_2d<f32>;
@group(0) @binding(4) var u_planarReflection : texture_2d<f32>;
@group(0) @binding(5) var u_foam : texture_2d<f32>;
@group(0) @binding(6) var u_samp : sampler;
struct A3dWaterUniforms {
  flow0 : vec2f,
  flow1 : vec2f,
  normalScale : f32,
  viewport : vec2f,
  near : f32,
  far : f32,
  absorption : vec3f,
  scatterColor : vec3f,
  deepColor : vec3f,
  shallowColor : vec3f,
  refractionStrength : f32,
  reflectionMode : i32,
  reflectionDistort : f32,
  time : f32,
  foamShoreDepth : f32,
  foamCrest : f32,
  pad : f32,
};
@group(0) @binding(7) var<uniform> u_water : A3dWaterUniforms;

fn a3dWaterLinearDepth(z : f32) -> f32 {
  return (2.0 * u_water.near * u_water.far) / max(u_water.far + u_water.near - (z * 2.0 - 1.0) * (u_water.far - u_water.near), 1e-6);
}

fn a3dWaterFresnel(n : vec3f, V : vec3f) -> f32 {
  return 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
}
`;

export const a3d_prd10_water: ShaderChunk = {
  name: "a3d_prd10_water",
  owner: "prd10",
  stage: "fragment",
  glsl,
  wgsl
};
