/**
 * `a3d_prd10_water` — PRD-10 §8.6 water fragment chunk upgraded with Sierra-grade
 * physical clear-water optics (MIT, adapted from `rehan/sierra-water`):
 * - Two-band directional k^-4 mipmapped spectral slope field with screen-footprint LOD
 * - Two-way Beer-Lambert clear-water transmission (Snell refracted sun path + beam/diffuse loss)
 * - Internal water-air multiple-reflection bed return + shadow-safe diffuse skylight column glow
 * - True Jacobian receiver-space optical focusing caustics
 * - Voronoi bubble-edge foam lace + interactive Kelvin V-wakes and circular splash ripples
 * - Classic mode fallback (`u_sierraParams.w < 0.5`) preserved for `optics: "classic"` opt-out
 *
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
uniform float u_sunGlint;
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
uniform sampler2D u_foam;                // Sierra 256x256 surface atlas (RG slopes, B intensity, A Voronoi bubble edge)
uniform float u_foamShoreDepth;
uniform float u_foamCrest;
uniform vec4 u_sierraParams;             // x: clarity, y: turbidity, z: windStrength, w: sierraMode (1=sierra, 0=classic)
uniform vec4 u_wakeRipples[16];          // [x, z, birthTime, strength]
uniform vec4 u_wakeTrails[16];           // [x, z, dirX, dirZ]
uniform vec4 u_wakeMeta[16];             // [speed, beam, age, active]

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

// Explicit screen-footprint mip LOD from pre-discard derivatives (no aliasing or moire at any altitude).
float a3dWaterFootprintLod(vec2 gradX, vec2 gradY, float texelsPerMetre) {
  vec2 dx = gradX * texelsPerMetre;
  vec2 dy = gradY * texelsPerMetre;
  return 0.5 * log2(max(1.0, max(dot(dx, dx), dot(dy, dy))));
}

// Interactive circular capillary-gravity ripples + Kelvin V-wake hull trail packets.
// Returns vec3(slopeX, slopeZ, entrainedFoam).
vec3 a3dSierraWakeEval(vec2 xz, float time) {
  vec2 slope = vec2(0.0);
  float foam = 0.0;
  for (int i = 0; i < 16; i++) {
    vec4 rip = u_wakeRipples[i];
    if (rip.w <= 0.001) continue;
    float age = time - rip.z;
    if (age < 0.0 || age > 4.5) continue;
    vec2 rel = xz - rip.xy;
    float r2 = dot(rel, rel);
    if (r2 > 64.0) continue;
    float r = sqrt(r2);
    float groupR = 0.25 + 1.45 * age;
    float invW = 1.0 / (0.22 + 0.24 * age);
    float envX = (r - groupR) * invW;
    float env = exp(-envX * envX);
    float phase = 14.0 * r - 24.0 * age + 2.35619;
    float decay = rip.w * exp(-0.78 * age) * (1.0 - smoothstep(3.4, 4.5, age));
    float packet = cos(phase) * env * inversesqrt(1.0 + 3.0 * r) * decay;
    vec2 dir = rel / max(0.02, r);
    slope += dir * (packet * 0.42);
    float splashRing = exp(-envX * envX * 1.4) * (1.0 - smoothstep(0.0, 0.9, age)) * decay;
    foam += splashRing * 0.55;
  }
  for (int i = 0; i < 16; i++) {
    vec4 meta = u_wakeMeta[i];
    if (meta.w <= 0.001) continue;
    vec4 tr = u_wakeTrails[i];
    vec2 rel = xz - tr.xy;
    float r2 = dot(rel, rel);
    float beam = max(meta.y, 0.35);
    float reach = 8.0 + beam * 5.0 + meta.z * 2.5;
    if (r2 > reach * reach) continue;
    vec2 fwd = tr.zw;
    vec2 right = vec2(fwd.y, -fwd.x);
    float along = dot(rel, fwd);
    float across = dot(rel, right);
    float astern = -along;
    float age = meta.z;
    float speedFactor = clamp(meta.x / 6.0, 0.15, 1.5);
    float fade = meta.w * speedFactor;
    float segLen = max(1.8, beam * 1.6 + age * 1.1);
    float longEnv = smoothstep(-beam * 0.9, beam * 0.35, astern) * exp(-max(astern, 0.0) * max(astern, 0.0) / (segLen * segLen * 2.2));
    if (longEnv <= 0.001) continue;
    // Physical Kelvin wake wedge half-angle arcsin(1/3) ~= 19.47 deg (tan ~= 0.3536).
    float armOffset = beam * 0.48 + max(astern, 0.0) * 0.3536 + age * 0.52;
    float armWidth = 0.32 + 0.14 * beam + 0.12 * age;
    float dArm = abs(across) - armOffset;
    float armEnv = exp(-(dArm * dArm) / (armWidth * armWidth));
    float armSign = across >= 0.0 ? 1.0 : -1.0;
    float kWake = 5.2 / max(0.5, sqrt(beam));
    float wavePhase = dArm * kWake - age * 6.5;
    vec2 wedgeNormal = normalize(right * armSign - fwd * 0.3536);
    slope += wedgeNormal * (sin(wavePhase) * armEnv * longEnv * fade * 0.52);
    float transomWidth = beam * 0.44 + age * 0.28;
    float transomFoam = exp(-(across * across) / (transomWidth * transomWidth)) * longEnv * fade;
    float armFoam = armEnv * longEnv * smoothstep(-0.2, 0.8, cos(wavePhase)) * fade * 0.55;
    foam += transomFoam * 0.72 + armFoam;
  }
  return vec3(slope, clamp(foam, 0.0, 1.0));
}

// Analytic wind chop and current-advected microstructure (classic fallback path).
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
  gradient *= u_normalScale * 0.35;
  gradient *= distFade;
  return normalize(vec3(waveNormal.x - gradient.x, waveNormal.y, waveNormal.z - gradient.y));
}

// Sierra two-band mipmapped directional k^-4 spectral slope field + interactive wakes.
vec3 a3dSierraNormal(vec3 waveNormal, vec2 xz, float time, vec2 gradX, vec2 gradY, out float outWakeFoam) {
  vec3 wake = a3dSierraWakeEval(xz, time);
  outWakeFoam = wake.z;
  if (u_sierraParams.w < 0.5) {
    vec3 classicN = a3dWaterNormal(waveNormal, xz, time);
    return normalize(vec3(classicN.x - wake.x, classicN.y, classicN.z - wake.y));
  }
  float lodMacro = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 / 26.4), 0.0, 6.5);
  float lodShort = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 / 5.82), 0.0, 6.5);
  float lodFine  = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 / 1.45), 0.0, 6.5);
  float lodAtlas = clamp(a3dWaterFootprintLod(gradX, gradY, 256.0 / 16.0), 0.0, 7.0);
  vec2 flowVel = length(u_flow0) > 1e-4 ? u_flow0 : vec2(0.46, 0.89) * 0.65;
  vec2 macro = textureLod(u_normal0, (xz - flowVel * time * 0.72) / 26.4, lodMacro).rg - 0.5;
  vec2 q = xz + 0.16 * macro;
  vec2 micro = textureLod(u_normal0, (q - flowVel * time * 1.15) / 5.82, lodShort).ba - 0.5;
  // Oblique crossing wave band breaks linear glints into organic sparkling facets.
  mat2 chop = mat2(0.2079, 0.9781, -0.9781, 0.2079);
  vec2 crossUv = (chop * (q + 0.12 * micro) + vec2(0.22, -0.31) * time) / 7.8;
  vec2 crossSlope = textureLod(u_normal0, crossUv, max(lodShort, 0.5)).ba - 0.5;
  micro += 0.44 * (mat2(0.2079, -0.9781, 0.9781, 0.2079) * crossSlope);
  // Capillary detail naturally retires through the mip chain as footprint grows.
  mat2 rot = mat2(0.891, 0.454, -0.454, 0.891);
  vec2 fineUv = (rot * (q + 0.06 * micro) - flowVel * time * 0.9) / 1.45;
  vec2 fine = textureLod(u_normal0, fineUv, lodFine).ba - 0.5;
  vec4 gustPatch = textureLod(u_foam, (xz - flowVel * time * 1.45) * 0.022, lodAtlas);
  float gust = 0.52 + 0.48 * smoothstep(0.28, 0.74, gustPatch.b + 0.36 * (gustPatch.g - 0.5));
  vec2 atlasSlope = (textureLod(u_foam, (xz + flowVel * time * 0.45) / 4.2, lodAtlas).rg - 0.5) * 0.32;
  vec2 flowDetail = u_flow1.x > 0.5 ? a3dWaterFlow(xz, time) * 0.28 : vec2(0.0);
  float camDist = length(xz - u_cameraPosition.xz);
  float horizonCalm = 1.0 / (1.0 + camDist * 0.0025);
  float windForce = clamp(u_sierraParams.z, 0.0, 3.0) * clamp(u_normalScale, 0.0, 2.5);
  vec2 totalSlope = (macro * 0.48 + (micro * 0.44 + fine * 0.28 + atlasSlope) * gust) * windForce * horizonCalm - flowDetail + wake.xy;
  return normalize(vec3(waveNormal.x - totalSlope.x, waveNormal.y, waveNormal.z - totalSlope.y));
}

// Schlick Fresnel for water IOR 1.333.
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

// Animated Voronoi caustics (retained for classic opt-out mode).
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

vec2 a3dFocusProjection(vec2 n, vec2 r) {
  return n + r * dot(n, r);
}

// True Sierra receiver-space Jacobian optical focusing caustics (adapted from caustics.js).
float a3dSierraCaustics(vec2 receiverXZ, float drop, vec3 sunDir, vec2 gradX, vec2 gradY) {
  float invPeriod = 1.0 / max(1.2, 2.91 * u_causticScale);
  float lod = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 * invPeriod), 0.0, 4.0);
  float visible = smoothstep(0.03, 0.30, drop) * (1.0 - smoothstep(1.92, 5.2, drop))
                * (1.0 - smoothstep(0.5, 3.0, lod)) * smoothstep(0.04, 0.22, sunDir.y);
  if (visible < 0.002 || u_causticStrength <= 0.0) return 1.0;
  float invCos = 0.7502 * inversesqrt(0.43720 + 0.56280 * sunDir.y * sunDir.y);
  vec2 r = sunDir.xz * invCos;
  vec2 still = receiverXZ + r * drop;
  vec2 drift = length(u_flow0) > 1e-4 ? u_flow0 : vec2(0.46, 0.89) * 0.65;
  float force = clamp(u_sierraParams.z, 0.2, 2.5);
  float strength = 0.412 * force;
  float travel = strength * min(drop, 1.63) * (1.0 - sunDir.y * invCos);
  vec2 m = textureLod(u_normal0, (still - drift * u_time * 0.72) / 26.4, max(0.0, lod - 1.98)).rg - 0.5;
  vec2 slow = travel * a3dFocusProjection(m, r);
  vec2 qWorld = still + slow + 0.16 * m - drift * u_time * 1.15;
  vec2 q = qWorld * invPeriod;
  vec2 n0 = textureLod(u_normal0, q, lod).ba - 0.5;
  vec2 shift = travel * a3dFocusProjection(n0, r);
  vec2 fast = 0.545 * shift * inversesqrt(1.0 + 164.0 * dot(shift, shift));
  q += fast * invPeriod;
  float span = 0.058 + 0.011 * min(2.0, drop);
  vec2 e = vec2(span * invPeriod, 0.0);
  vec2 sx = textureLod(u_normal0, q + e, lod).ba - textureLod(u_normal0, q - e, lod).ba;
  vec2 sz = textureLod(u_normal0, q + e.yx, lod).ba - textureLod(u_normal0, q - e.yx, lod).ba;
  float power = 0.5 * travel / span;
  vec2 N = 0.425 * strength * (m + n0);
  vec2 a = power * a3dFocusProjection(sx, r) - r * N.x;
  vec2 b = power * a3dFocusProjection(sz, r) - r * N.y;
  float trace = a.x + b.y;
  float J = 1.0 - trace + a.x * b.y - a.y * b.x;
  float strain = dot(a, a) + dot(b, b);
  float stretch = 2.0 - 2.0 * trace + strain;
  float scatter = 0.176 + 0.052 * lod;
  float variance = scatter * scatter;
  float fold = variance / (variance * (stretch + variance + 0.42) + J * J)
             - variance / (variance * (2.42 + variance) + 1.0);
  float diffuse = trace * inversesqrt(1.0 + trace * trace);
  float local = 1.0 + 0.515 * diffuse + 2.22 * fold;
  float flux = 1.0 + clamp(dot(N, sunDir.xz) / max(0.25, sunDir.y), -0.4, 0.47);
  return clamp(mix(1.0, flux * local, visible * clamp(u_causticStrength, 0.0, 2.0)), 0.45, 3.2);
}

// Depth-based refraction: foreground rejection, Jacobian caustics, two-way Beer-Lambert, bed return & column backscatter.
vec3 a3dWaterRefracted(vec2 suv, float waterZ, vec3 n, vec3 V, vec3 worldPos, vec2 gradX, vec2 gradY, out float outThickness) {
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
  float rayLen = max(length(ray), 0.0001);
  float opticalDepth = min(1000.0, thickness * (u_depthMode.x > 0.5 ? 1.0 : rayLen / max(waterZ, 0.0001)));
  vec3 receiver = worldPos + ray * (opticalDepth / rayLen);
  float drop = max(worldPos.y - receiver.y, 0.0);
  vec3 sunDir = normalize(u_sunDirection);
  outThickness = thickness;
  if (u_sierraParams.w < 0.5) {
    vec2 xz = (receiver.xz + u_sunDirection.xz * drop / max(0.05, u_sunDirection.y)) * (2.0 / u_causticScale);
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
    return refracted * T + scatter * (1.0 - T);
  }
  // Sierra physical receiver-space Jacobian caustics
  float causticGain = a3dSierraCaustics(receiver.xz, drop, sunDir, gradX, gradY);
  refracted *= causticGain;
  // Two-way Beer-Lambert clear-water optics (Snell-refracted sun ray + beam/diffuse loss)
  float clarity = max(u_sierraParams.x, 0.15);
  float turbidity = clamp(u_sierraParams.y, 0.0, 1.0);
  float sunY = max(sunDir.y, 0.02);
  float cosT = sqrt(max(1.0 - (1.0 - sunY * sunY) / (1.333 * 1.333), 0.0625));
  float downPath = min(drop / max(cosT, 0.25), opticalDepth * 1.95);
  vec3 absorption = max(u_absorption, vec3(0.0)) + vec3(0.45, 0.85, 1.10) * turbidity;
  // Internal water-air interface multiple-reflection amplification in shallow clear water
  float returnWeight = smoothstep(0.04, 0.35, drop) * (1.0 - smoothstep(2.5, 6.0, drop));
  vec3 tauR = (drop / clarity) * (absorption + vec3(0.03));
  vec3 poly = 1.0 + tauR * (5.8254 + tauR * (2.6168 + 29.6214 * tauR));
  refracted *= poly / max(poly - 0.47459 * returnWeight * min(refracted, vec3(0.81)), vec3(0.25));
  vec3 tau = (absorption * (opticalDepth + downPath) + vec3(0.22) * opticalDepth + vec3(0.03) * drop) / clarity;
  vec3 T = exp(-tau);
  vec3 veil = 1.0 - exp(-(absorption + vec3(0.22)) * opticalDepth / clarity);
  // Shadow-safe emerald-turquoise water column & diffuse skylight backscatter
  float escape = smoothstep(0.105, 0.78, max(dot(V, n), 0.0));
  float sunLit = clamp(sunDir.y * 1.4, 0.15, 1.0);
  float sunward = clamp(0.66 + 1.45 * dot(n.xz, sunDir.xz), 0.25, 1.25);
  vec3 clearGlow = (vec3(0.008, 0.052, 0.044) + vec3(0.025, 0.088, 0.068) * exp(-0.75 * drop)) * (0.45 + 0.55 * sunLit);
  vec3 basin = mix(clearGlow, vec3(0.095, 0.068, 0.034), turbidity * 0.65);
  vec3 skyReturn = (vec3(0.014, 0.048, 0.095) + vec3(0.006, 0.022, 0.042) * sunLit * sunward) * max(u_skyHorizonColor, vec3(0.25));
  vec3 column = basin * (0.35 + 0.75 * escape) + skyReturn * (0.25 + 0.75 * escape) + u_scatterColor * u_sunColor * 0.55;
  return refracted * T + column * veil;
}

// Voronoi bubble-edge shoreline contact lace, wave crest foam, and interactive wake trails.
float a3dWaterFoam(vec2 xz, float thickness, float crest, vec2 gradX, vec2 gradY, float wakeFoam) {
  if (u_foamCrest >= 1.5) return 0.0;
  float shoreBand = u_foamShoreDepth > 0.0 && thickness > 0.001 ? (1.0 - smoothstep(0.0, max(u_foamShoreDepth, 0.02), thickness)) : 0.0;
  if (u_sierraParams.w < 0.5) {
    float n1 = a3dWaterValueNoise(xz * 2.8 + vec2(u_time * 0.14, u_time * 0.08));
    float n2 = a3dWaterValueNoise(xz * 7.2 - vec2(u_time * 0.2, 0.0));
    float laceNoise = n1 * 0.65 + n2 * 0.35;
    float shoreFoam = smoothstep(0.32, 0.62, shoreBand * (0.45 + laceNoise * 0.85));
    float crestFoam = (1.0 - smoothstep(u_foamCrest - 0.15, u_foamCrest, crest)) * smoothstep(0.45, 0.8, laceNoise) * 0.5;
    return clamp(clamp(shoreFoam + crestFoam, 0.0, 1.0) + wakeFoam, 0.0, 1.0);
  }
  float foamLod = clamp(a3dWaterFootprintLod(gradX, gradY, 256.0 / 3.5), 0.0, 6.0);
  vec2 drift = length(u_flow0) > 1e-4 ? u_flow0 : vec2(0.46, 0.89) * 0.35;
  vec4 fA = textureLod(u_foam, xz * 0.42 - drift * u_time * 0.09, foamLod);
  vec4 fB = textureLod(u_foam, xz * 0.96 + drift.yx * vec2(-1.0, 1.0) * u_time * 0.11, min(foamLod + 0.5, 6.0));
  float edgeA = 1.0 - smoothstep(0.02, 0.22, fA.a);
  float edgeB = 1.0 - smoothstep(0.02, 0.24, fB.a);
  float voronoiLace = clamp(edgeA * 0.68 + edgeB * 0.42 + fA.b * 0.12, 0.0, 1.0);
  float shoreCurve = pow(shoreBand, 1.85);
  float tightRim = pow(shoreBand, 4.2);
  float shoreFoam = clamp(tightRim * (0.42 + 0.46 * voronoiLace) + smoothstep(0.30, 0.78, shoreCurve * voronoiLace) * 0.62, 0.0, 0.82);
  float crestFoam = (1.0 - smoothstep(u_foamCrest - 0.14, u_foamCrest, crest)) * smoothstep(0.42, 0.82, voronoiLace) * 0.45;
  float wakeLace = wakeFoam * (0.38 + 0.68 * voronoiLace);
  return clamp(clamp(shoreFoam + crestFoam, 0.0, 0.85) + wakeLace, 0.0, 0.92);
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
  sierraParams : vec4f,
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
