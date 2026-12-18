/**
 * GLSL 300 es for Lamplight Line's custom materials (sky dome, cloud sea, weather points, overhead catenary wire,
 * and Fresnel railway signal lenses). Uniform names avoid `time` (it lowers to the prelude's `u_time`); the engine
 * prelude supplies `position`, `normal`, `uv`, `modelViewProjectionMatrix`, `modelMatrix`, `cameraPosition`.
 */
const HASH = `
float hash31(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

export const SKY_VERTEX = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Gradient between the two towns' sky colours with a sun (or moon) disc and glow, horizon haze, drifting cloud wisps; night adds a star field. */
export const SKY_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec3 vDir;
out vec4 outColor;
${HASH}
float fbm(vec2 p) {
  return 0.5 * vnoise(p) + 0.25 * vnoise(p * 2.03 + 7.1) + 0.125 * vnoise(p * 4.07 + 3.3) + 0.0625 * vnoise(p * 8.1 + 1.7);
}
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y * 1.5 + 0.1, 0.0, 1.0);
  vec3 day = mix(skyHorizon, skyTop, pow(h, 0.6));
  vec3 night = mix(vec3(0.11, 0.16, 0.33), vec3(0.011, 0.019, 0.078), pow(h, 0.5));
  vec3 col = mix(day, night, nightMix);
  float sd = max(dot(d, normalize(sunDir)), 0.0);
  vec3 sunCol = mix(vec3(1.0, 0.92, 0.72), vec3(0.78, 0.86, 1.0), nightMix);
  float disc = smoothstep(mix(0.9994, 0.9988, nightMix), 0.99985, sd);
  col += sunCol * (pow(sd, 8.0) * 0.3 + pow(sd, 64.0) * 0.46) * mix(1.0, 0.35, nightMix);
  col = mix(col, sunCol * 1.62, disc);
  vec2 cp = d.xz / max(d.y + 0.28, 0.12);
  float cl = smoothstep(0.52, 0.86, fbm(cp * 0.55 + vec2(0.0, 0.0)));
  cl *= smoothstep(0.0, 0.2, d.y);
  vec3 cloudCol = mix(vec3(1.0, 0.985, 0.95), vec3(0.19, 0.24, 0.41), nightMix);
  col = mix(col, cloudCol * (0.78 + 0.24 * pow(sd, 3.0)), cl * 0.62);
  float haze = exp(-max(d.y, 0.0) * 7.0);
  col = mix(col, mix(skyHorizon, vec3(0.06, 0.09, 0.2), nightMix), haze * 0.58);
  float star = step(0.9962, hash31(floor(d * 420.0)));
  col += vec3(star) * max(nightMix, starMix) * smoothstep(0.08, 0.45, d.y) * (1.0 - cl * 0.8);
  vec2 sh = normalize(sunDir.xz + vec2(1e-5)), dh = normalize(d.xz + vec2(1e-5));
  float az = max(dot(sh, dh), 0.0);
  col += vec3(1.0, 0.56, 0.31) * afterglow * pow(az, 2.8) * exp(-abs(d.y) * 8.5) * 0.66;
  if (d.y < 0.0) col = mix(skyHorizon, vec3(0.06, 0.09, 0.2), nightMix);
  outColor = vec4(a3dSrgbToLinear(col), 1.0);
}`;

export const CLOUD_VERTEX = /* glsl */ `
out vec2 vXZ;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vXZ = world.xz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Drifting cloud sea under the islands: billowing two-octave tops, shaded valleys, aerial haze to the horizon colour (day cream, night indigo). */
export const CLOUD_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec2 vXZ;
out vec4 outColor;
${HASH}
float fbm(vec2 p) {
  return 0.5 * vnoise(p) + 0.27 * vnoise(p * 2.1 + 4.0) + 0.14 * vnoise(p * 4.3 + 9.0) + 0.09 * vnoise(p * 9.1 + 2.0);
}
void main() {
  vec2 p = vXZ * 0.0036 + vec2(cloudPhase * 0.016, cloudPhase * 0.011);
  float n = fbm(p);
  float e = fbm(p + vec2(0.03, 0.02));
  float lit = clamp(0.5 + (n - e) * 9.5, 0.0, 1.0);
  vec3 dayLo = vec3(0.65, 0.73, 0.88), dayHi = vec3(1.0, 0.98, 0.93);
  vec3 nightLo = vec3(0.038, 0.058, 0.15), nightHi = vec3(0.21, 0.26, 0.45);
  vec3 lo = mix(dayLo, nightLo, nightMix), hi = mix(dayHi, nightHi, nightMix);
  vec3 col = mix(lo, hi, smoothstep(0.24, 0.76, n * 0.75 + lit * 0.46));
  vec2 toSun = normalize(sunDir.xz + vec2(1e-5));
  float sunSide = 0.5 + 0.5 * dot(normalize(vXZ - cameraPosition.xz + vec2(1e-5)), toSun);
  vec3 band = mix(cloudValley, cloudLit * mix(1.0, sunGain, sunSide), smoothstep(0.24, 0.76, n * 0.75 + lit * 0.46));
  col = mix(col, band, bandMix);
  float dist = length(vXZ - cameraPosition.xz);
  col = mix(col, hazeColor, smoothstep(480.0, 3000.0, dist));
  outColor = vec4(a3dSrgbToLinear(col), 1.0);
}`;

export const POINTS_VERTEX = /* glsl */ `
attribute float size;
attribute float fade;
out float vFade;
void main() {
  vFade = fade;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
  gl_PointSize = size;
}`;

export const POINTS_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in float vFade;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  outColor = vec4(a3dSrgbToLinear(weatherTint), (1.0 - smoothstep(0.0, 1.0, d)) * vFade);
}`;

export const RAIN_VERTEX = /* glsl */ `
attribute float fade;
out float vFade;
void main() {
  vFade = fade;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Camera-facing rain streaks (thin quads); subtle warm-cool backlit glint rises toward the head of each streak. */
export const RAIN_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in float vFade;
out vec4 outColor;
void main() {
  vec3 tint = mix(rainTint, vec3(1.0, 0.90, 0.74), clamp(vFade * 0.42, 0.0, 0.42));
  outColor = vec4(a3dSrgbToLinear(tint), vFade);
}`;

/** Overhead copper-bronze catenary wire with cylindrical metallic sheen, rain-dew glints and travelling electric current pulse. */
export const CATENARY_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUv = uv;
  vWorld = world.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const CATENARY_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
void main() {
  float radial = clamp(1.0 - abs(vUv.x * 2.0 - 1.0), 0.0, 1.0);
  float sheen = pow(radial, 1.8);
  float dist = length(vWorld - cameraPosition);
  float nearFade = 1.0 - smoothstep(35.0, 160.0, dist);
  float waveA = smoothstep(0.9, 1.0, sin(vUv.y * 0.42 - wirePhase * 3.6) * 0.5 + 0.5);
  float dew = smoothstep(0.86, 1.0, sin(vUv.y * 5.8 + 1.3) * 0.5 + 0.5) * sheen;
  vec3 base = wireTint * (0.55 + 0.85 * sheen);
  vec3 corona = arcTint * (waveA * 0.85 + dew * 0.45) * arcBoost * nearFade;
  outColor = vec4(a3dSrgbToLinear(base + corona), 1.0);
}`;

/** Fresnel bullseye railway signal lens: `uv.y` in [0,1] = stop aspect (warm ruby), `uv.y` in [2,3] = clear aspect (emerald). */
export const SIGNAL_LENS_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SIGNAL_LENS_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec2 vUv;
out vec4 outColor;
void main() {
  float clearAspect = step(1.5, vUv.y);
  vec2 localUv = vec2(vUv.x, vUv.y - clearAspect * 2.0);
  vec2 p = localUv * 2.0 - 1.0;
  float r = length(p);
  float alpha = 1.0 - smoothstep(0.78, 1.0, r);
  float rings = 0.74 + 0.26 * sin(r * 22.0);
  float core = exp(-r * r * 5.2);
  float breath = 0.94 + 0.06 * sin(signalPhase * 3.1 + clearAspect * 2.2);
  vec3 hue = mix(lensWarm, lensClear, clearAspect);
  vec3 col = mix(hue * rings, vec3(1.0, 0.97, 0.9), core * 0.62) * breath * (1.15 + nightBoost * 1.1);
  outColor = vec4(a3dSrgbToLinear(col), alpha * (0.52 + 0.48 * core));
}`;

/** 8x4 sprite-sheet flipbook card shader driven by `createFlipbookAtlas("sparks")` for wheel-flange sparks. */
export const SPARK_CARD_VERTEX = SIGNAL_LENS_VERTEX;

export const SPARK_CARD_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec2 vUv;
out vec4 outColor;
void main() {
  float fi = clamp(floor(burstState.x), 0.0, 31.0);
  float col = mod(fi, 8.0);
  float row = floor(fi / 8.0);
  vec2 cellUv = (vec2(col, row) + clamp(vUv, 0.02, 0.98)) / vec2(8.0, 4.0);
  vec4 tex = texture(sheet, cellUv);
  float a = tex.a * clamp(burstState.y, 0.0, 1.0);
  vec3 rgb = a3dSrgbToLinear(tex.rgb) * max(burstState.z, 0.25);
  outColor = vec4(rgb, a);
}`;

/**
 * 6.4.2 Dusk harbor town facades: plastered European townhouses with timber shutters, stone sills,
 * sash muntins, and tangent-space 3D parallax cozy backlit room interiors lighting up at twilight.
 */
export const TOWN_FACADE_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const TOWN_FACADE_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
${HASH}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);

  // Metric 2-bay x 2-storey tile -> 1x1 window bay (4 m wide x 3.2 m storey)
  vec2 bayGrid = vUv * vec2(2.0, 2.0);
  vec2 bayId = floor(bayGrid);
  vec2 bf = fract(bayGrid);
  float houseSeed = floor((vWorld.x + vWorld.z) * 0.14);
  float h1 = hash21(bayId + vec2(houseSeed * 1.7, 3.1));
  float h2 = hash21(bayId + vec2(17.3, houseSeed * 2.9 + 9.7));

  // Textured warm stucco plaster + stone stringcourses between storeys
  float plasterGrain = (vnoise(vUv * 26.0) - 0.5) * 0.08 + (vnoise(vUv * 72.0) - 0.5) * 0.04;
  vec3 wallCol = facadeTint * (0.96 + plasterGrain);
  float belt = 1.0 - smoothstep(0.0, 0.055, abs(bf.y - 0.03));
  wallCol = mix(wallCol, wallCol * 0.84 + vec3(0.08, 0.07, 0.06), belt * 0.72);

  // Window aperture, stone sill/lintel & flanking painted timber shutters
  float inWinX = step(0.27, bf.x) * step(bf.x, 0.73);
  float inWinY = step(0.22, bf.y) * step(bf.y, 0.80);
  float winMask = inWinX * inWinY;
  float sill = step(0.23, bf.x) * step(bf.x, 0.77) * step(0.16, bf.y) * step(bf.y, 0.22);
  float lintel = step(0.23, bf.x) * step(bf.x, 0.77) * step(0.80, bf.y) * step(bf.y, 0.86);
  float shutterL = step(0.13, bf.x) * step(bf.x, 0.26) * inWinY;
  float shutterR = step(0.74, bf.x) * step(bf.x, 0.87) * inWinY;
  float shutter = max(shutterL, shutterR);
  float shutterSlat = 0.78 + 0.22 * sin(bf.y * 62.0);
  vec3 shutterCol = mix(vec3(0.18, 0.29, 0.27), vec3(0.32, 0.24, 0.22), step(0.55, hash21(vec2(houseSeed, 5.1))));

  // Tangent-space 3D parallax cozy room interior inside each window pane
  vec2 wuv = clamp((bf - vec2(0.27, 0.22)) / vec2(0.46, 0.58), 0.0, 1.0);
  vec3 upAxis = vec3(0.0, 1.0, 0.0);
  vec3 T = cross(upAxis, N);
  float tl = length(T);
  T = tl > 1e-4 ? T / tl : vec3(1.0, 0.0, 0.0);
  vec3 B = upAxis;
  vec3 rayT = vec3(dot(-V, T), dot(-V, B), dot(-V, N));
  float rdz = min(rayT.z, -0.22);
  float depth = 0.85;
  float tBack = -depth / rdz;
  float tX = rayT.x > 0.001 ? (1.0 - wuv.x) / rayT.x : (rayT.x < -0.001 ? -wuv.x / rayT.x : 1e4);
  float tY = rayT.y > 0.001 ? (1.0 - wuv.y) / rayT.y : (rayT.y < -0.001 ? -wuv.y / rayT.y : 1e4);
  float tMin = min(tBack, min(tX, tY));
  vec2 hitUv = clamp(wuv + rayT.xy * tMin, 0.0, 1.0);
  float isBack = step(tBack - 0.002, tMin);
  float isCeil = (1.0 - isBack) * step(tY - 0.002, tMin) * step(0.0, rayT.y);
  float isFloor = (1.0 - isBack) * step(tY - 0.002, tMin) * step(rayT.y, 0.0);

  // Cozy warm room glow: rises gracefully as dusk falls (windowGlow), with pendant lamp & fireplace warmth
  float litFrac = clamp(0.22 + 0.58 * clamp(windowGlow * 0.45, 0.0, 1.0), 0.22, 0.86);
  float roomLit = step(1.0 - litFrac, h1);
  vec3 hearthWarm = mix(vec3(1.0, 0.68, 0.30), vec3(1.0, 0.86, 0.56), h2);
  vec3 roomAccent = mix(hearthWarm, vec3(0.98, 0.56, 0.32), step(0.76, fract(h1 * 9.7)));
  float lampOrb = exp(-dot(hitUv - vec2(0.5, 0.72), hitUv - vec2(0.5, 0.72)) * 9.5);
  float backGrad = 0.45 + 0.55 * smoothstep(0.08, 0.88, hitUv.y) + 0.52 * lampOrb;
  float shelfSil = isBack * step(hitUv.y, 0.24 + 0.14 * h2) * step(0.25, fract(hitUv.x * 2.2 + h1));
  float roomShade = mix(0.46, backGrad * (1.0 - 0.45 * shelfSil), isBack) + isCeil * (0.72 + 0.55 * lampOrb) + isFloor * 0.24;

  // Soft side curtains & crisp white timber sash muntins
  float curtainEdge = (1.0 - smoothstep(0.0, 0.22, wuv.x)) + (1.0 - smoothstep(0.0, 0.22, 1.0 - wuv.x));
  float curtain = clamp(curtainEdge, 0.0, 1.0) * smoothstep(0.15, 0.75, wuv.y) * step(0.32, h2);
  float muntinV = 1.0 - smoothstep(0.0, 0.045, abs(wuv.x - 0.5));
  float muntinH = 1.0 - smoothstep(0.0, 0.045, abs(wuv.y - 0.52));
  float frameOuter = 1.0 - step(0.055, wuv.x) * step(wuv.x, 0.945) * step(0.045, wuv.y) * step(wuv.y, 0.955);
  float sash = max(max(muntinV, muntinH), frameOuter);

  // Exterior twilight Fresnel sky reflection on window glass
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = 0.04 + 0.36 * pow(max(1.0 - ndv, 0.0), 4.0);
  vec3 glassRefl = mix(vec3(0.42, 0.52, 0.68), vec3(0.14, 0.20, 0.36), nightMix);
  vec3 darkInterior = vec3(0.09, 0.11, 0.16) * (0.65 + 0.35 * roomShade);
  float glowStrength = (0.35 + windowGlow * 0.85) * (0.72 + 0.36 * h2);
  vec3 litInterior = roomAccent * roomShade * glowStrength * (1.0 - 0.35 * curtain);
  vec3 glassCol = mix(darkInterior, litInterior, roomLit);
  glassCol = mix(glassCol, glassCol + glassRefl * 0.65, fres);
  glassCol = mix(glassCol, vec3(0.94, 0.90, 0.82), sash * 0.92);

  // Compose facade albedo & lighting (sun key + twilight hemisphere + linear aerial fog)
  vec3 albedo = wallCol;
  albedo = mix(albedo, vec3(0.86, 0.82, 0.74), max(sill, lintel) * 0.85);
  albedo = mix(albedo, shutterCol * shutterSlat, shutter);

  float ndl = max(dot(N, L), 0.0);
  vec3 sunLit = mix(vec3(1.0, 0.84, 0.64), vec3(0.32, 0.42, 0.68), nightMix);
  vec3 ambLit = mix(vec3(0.44, 0.46, 0.54), vec3(0.14, 0.17, 0.30), nightMix);
  vec3 wallLit = albedo * (ambLit + sunLit * ndl * mix(1.05, 0.32, nightMix));
  vec3 glassLit = glassCol * mix(1.0, 0.88, sash) + mix(vec3(0.0), wallLit * 0.35, sash);
  vec3 col = mix(wallLit, glassLit, winMask);

  // Cozy backlit warm glow stays luminous through dusk & twilight
  float dist = length(vWorld - cameraPosition);
  float fogF = clamp((dist - 260.0) / 720.0, 0.0, 1.0) * 0.28;
  col = mix(col, hazeColor, fogF);
  outColor = vec4(a3dSrgbToLinear(min(col, vec3(6.0))), 1.0);
}`;

/** 6.4.2 Warm golden streetlamp atmospheric halation (merged camera-facing billboards; center in position, corner in normal.xy). */
export const LAMP_HALO_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  vec3 center = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = center + camRight * normal.x + camUp * normal.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

export const LAMP_HALO_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  float edge = 1.0 - smoothstep(0.55, 1.0, sqrt(r2));
  float outerCorona = exp(-r2 * 4.2) * 0.48;
  float innerCore = exp(-r2 * 16.0) * 0.68;
  float star = (exp(-abs(p.x) * 18.0) * exp(-abs(p.y) * 3.8) + exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * 3.8)) * 0.14;
  float pulse = 0.96 + 0.04 * sin(u_time * 2.2);
  float a = clamp((outerCorona + innerCore + star) * edge * haloGlow * pulse, 0.0, 1.0);
  vec3 col = mix(haloTint, vec3(1.0, 0.96, 0.86), clamp(innerCore, 0.0, 1.0));
  outColor = vec4(a3dSrgbToLinear(col) * a, a);
}`;

/** 6.4.2 Soft harbor mist drifting along coastal island rims & viaduct approaches (merged camera-facing billboards). */
export const HARBOR_MIST_VERTEX = /* glsl */ `
out vec2 vUv;
out float vSeed;
void main() {
  vUv = uv;
  vec3 center = (modelMatrix * vec4(position, 1.0)).xyz;
  float seed = normal.z;
  vSeed = seed;
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 drift = camRight * (sin(u_time * 0.18 + seed * 6.2831853) * 2.4);
  vec3 wp = center + drift + camRight * normal.x + camUp * normal.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

export const HARBOR_MIST_FRAGMENT = /* glsl */ `
#include <colorspace_decode>
in vec2 vUv;
in float vSeed;
out vec4 outColor;
${HASH}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p * vec2(0.88, 1.35));
  float mask = 1.0 - smoothstep(0.18, 1.0, r);
  vec2 q = vUv * vec2(2.6, 1.8) + vec2(u_time * 0.025 + vSeed * 7.0, vSeed * 3.1);
  float wisp = 0.55 * vnoise(q) + 0.30 * vnoise(q * 2.15 + vec2(4.2, 1.7)) + 0.15 * vnoise(q * 4.3 + vec2(9.1, 3.3));
  float a = mask * smoothstep(0.24, 0.78, wisp) * mistOpacity;
  vec3 col = mix(mistTint, vec3(1.0, 0.92, 0.80), smoothstep(0.45, 0.85, wisp) * 0.16 * (1.0 - nightMix));
  outColor = vec4(a3dSrgbToLinear(col), clamp(a, 0.0, 0.26));
}`;
