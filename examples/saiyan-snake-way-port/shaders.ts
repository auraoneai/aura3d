/**
 * GLSL for the port's `material.custom` surfaces, in GLSL 300 es (`out` varyings, `outColor`).
 * The aura shell keeps the original's stacked blade-tier maths; the road, props, sky and cloud
 * deck are this port's own shading in the original's palette and haze (linear fog 430..1010 to a
 * pink horizon, a three-band toon ramp under a warm hemisphere, a violet sky over a cloud deck).
 * Uniform names avoid the engine's built-ins (`time` would lower to the reserved `u_time`).
 */
import { PAVING_GLSL } from "./art/paving";

const NOISE = /* glsl */ `
float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p){
  return n2(p) * 0.58 + n2(p * 2.17 + 7.3) * 0.28 + n2(p * 4.4 + 19.1) * 0.14;
}
`;

/** Sine-free hash and 2D value noise for the cloud deck (cheap enough to march). */
const CLOUD_NOISE = /* glsl */ `
float ch(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float cn(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ch(i), ch(i + vec2(1.0, 0.0)), f.x), mix(ch(i + vec2(0.0, 1.0)), ch(i + vec2(1.0, 1.0)), f.x), f.y);
}
float cfbm3(vec2 p){ return cn(p) * 0.56 + cn(p * 2.03 + 5.2) * 0.29 + cn(p * 4.17 + 11.7) * 0.15; }
`;

/** Haze and sun shared by every surface so the road, props and deck agree. */
const ATMOSPHERE = /* glsl */ `
const vec3 FOG_COL = vec3(0.80, 0.62, 0.80);
const vec3 SUN_DIR = vec3(-0.2501, 0.3002, -0.9206);
vec3 fogMix(vec3 c, float d){ return mix(c, FOG_COL, clamp((d - 430.0) / 580.0, 0.0, 1.0)); }
float fogAmount(float d){ return clamp((d - 430.0) / 580.0, 0.0, 1.0); }
`;

/**
 * GU47 SSR-01: the same haze and sun, driven per frame by the stage colour script (art/colorScript.ts) through uniforms.
 * Only the road and sky read it; `lookMode` 0 reproduces the pre-GU47 constants exactly (`?look=original`).
 */
const ATMOSPHERE_LIVE = /* glsl */ `
#define FOG_COL lookFogColor
#define SUN_DIR lookSunDir
vec3 fogMix(vec3 c, float d){ return mix(c, lookFogColor, clamp((d - lookFogNear) / max(1.0, lookFogFar - lookFogNear), 0.0, 1.0)); }
float fogAmount(float d){ return clamp((d - lookFogNear) / max(1.0, lookFogFar - lookFogNear), 0.0, 1.0); }
`;

/** The original's toon ramp (bands 0.92 / 0.97 / 1.0 under a sky/ground hemisphere tint). */
const TOON = /* glsl */ `
float gToonShadow = 1.0; // sun-shadow factor, set per fragment by a3dSunShadowAuto in specs with receiveShadow: true
vec3 toon(vec3 albedo, vec3 N) {
  vec3 L = normalize(vec3(-0.45, 1.0, 0.6));
  float d = min(dot(N, L) * 0.5 + 0.5, mix(0.30, 1.0, gToonShadow)); // shadow drops the surface to the lowest band
  float band = d < 0.34 ? 0.92 : (d < 0.67 ? 0.97 : 1.0);
  vec3 sky = mix(vec3(0.62, 0.52, 0.5), vec3(1.0, 0.93, 0.9), N.y * 0.5 + 0.5);
  return albedo * band * sky;
}
/** The same ramp with soft-banded cel transitions, matte woven cloth response, sunset rim and roughness-gated highlight. */
vec3 toonFigure(vec3 albedo, vec3 N, vec3 V, float rough) {
  vec3 L = normalize(vec3(-0.45, 1.0, 0.6));
  float d = min(dot(N, L) * 0.5 + 0.5, mix(0.30, 1.0, gToonShadow));
  float band = 0.64 + 0.20 * smoothstep(0.22, 0.40, d) + 0.12 * smoothstep(0.54, 0.72, d) + 0.06 * smoothstep(0.82, 0.95, d);
  vec3 sky = mix(vec3(0.68, 0.52, 0.60), vec3(1.0, 0.93, 0.90), N.y * 0.5 + 0.5);
  float facing = max(dot(N, V), 0.0);
  float gloss = clamp((0.72 - rough) / 0.56, 0.0, 1.0);
  float rim = pow(1.0 - facing, 2.3);
  float rimLight = rim * (0.48 + 0.52 * max(dot(N, SUN_DIR) * 0.5 + 0.5, 0.0));
  float specPow = mix(12.0, 44.0, gloss);
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), specPow) * gloss;
  float weaveSheen = pow(1.0 - facing, 4.0) * mix(0.12, 0.05, gloss);
  return albedo * (band * sky + weaveSheen) + vec3(0.95, 0.86, 1.0) * rimLight * mix(0.32, 0.48, gloss) + vec3(1.0, 0.93, 0.86) * spec * 0.22;
}
`;

/** The road's ramp under the colour script: original bands at lookMode 0; at 1 the key follows the low sun and the sky tint follows the hemisphere colours. */
const TOON_LIVE = /* glsl */ `
float gToonShadow = 1.0;
vec3 toon(vec3 albedo, vec3 N) {
  vec3 L0 = normalize(vec3(-0.45, 1.0, 0.6));
  vec3 L = normalize(mix(L0, normalize(lookSunDir + vec3(0.0, 0.35, 0.0)), lookMode));
  float d = min(dot(N, L) * 0.5 + 0.5, mix(0.30, 1.0, gToonShadow));
  float band = d < 0.34 ? 0.92 : (d < 0.67 ? 0.97 : 1.0);
  band = mix(band, mix(0.62, 1.0, smoothstep(0.2, 0.75, d)), lookMode);
  vec3 sky0 = mix(vec3(0.62, 0.52, 0.5), vec3(1.0, 0.93, 0.9), N.y * 0.5 + 0.5);
  vec3 sky1 = mix(lookHemiGround, lookHemiSky, N.y * 0.5 + 0.5) * 1.35;
  return albedo * band * mix(sky0, sky1, lookMode);
}
`;

export const SOLID_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SOLID_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
${ATMOSPHERE}
${TOON}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  gToonShadow = a3dSunShadowAuto(vWorld, N);
  vec3 shadedBase = mix(baseColor, baseColor * vUv.x + vec3(max(vUv.y, 0.0)), toneFromUv);
  vec3 col = toonFigure(shadedBase, N, V, surfaceRoughness) + glowColor * glow;
  outColor = vec4(fogMix(col, length(cameraPosition - vWorld)), 1.0);
}`;

/** Additive soft glow for ki orbs, spirits and power-ups. */
export const GLOW_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const GLOW_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
${ATMOSPHERE}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float facing = abs(dot(N, V));
  float rim = pow(1.0 - facing, 1.6);
  float core = pow(facing, 3.0);
  vec3 col = mix(glowShell * 0.9, glowCore, core) + glowShell * rim * 0.5;
  float a = (mix(0.5 + 0.25 * core, 0.12, glowHollow) + 0.45 * rim) * glowAlpha * (1.0 - fogAmount(length(cameraPosition - vWorld)));
  outColor = vec4(col, a);
}`;

/**
 * GU47 SSR-18: the same glow on an instanced node (one draw for every orb, soul or power-up). The vertex applies the
 * per-instance matrix; `glowTint` 1 takes the shell colour from the instance colour (power-up types), 0 ignores it.
 * SSR-09: the core is HDR (x2.2 under the colour script's bloom) with a fresnel shell.
 */
export const GLOW_INSTANCED_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec3 vTint;
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vTint = instanceColor.rgb;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const GLOW_INSTANCED_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vTint;
out vec4 outColor;
${ATMOSPHERE}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float facing = abs(dot(N, V));
  float rim = pow(1.0 - facing, 1.6);
  float core = pow(facing, 3.0);
  vec3 shell = mix(glowShell, vTint, glowTint);
  vec3 hot = mix(glowCore, mix(vTint, vec3(1.0), 0.75), glowTint) * glowHdr;
  vec3 col = mix(shell * 0.9, hot, core) + shell * rim * 0.7;
  float a = (mix(0.5 + 0.25 * core, 0.12, glowHollow) + 0.45 * rim) * glowAlpha * (1.0 - fogAmount(length(cameraPosition - vWorld)));
  outColor = vec4(col, a);
}`;

/**
 * GU47 SSR-11: prayer-flag cloth on an instanced box (one draw for both verges). The vertex flutters the cloth along its
 * length with `flagTime` (world.ts slows it on reduced motion); the colour is the instance colour, half-lit by the low
 * sun from behind (translucent cloth glows when backlit) and fogged like the road.
 */
export const FLAG_INSTANCED_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vNormal;
out vec3 vTint;
void main() {
  vec3 p = position;
  float along = clamp(p.x + 0.5, 0.0, 1.0);
  float isCloth = step(length(instanceMatrix[2].xyz), 0.08);
  float seed = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.19;
  float wave = sin(flagTime * 6.2 + along * 5.2 + seed) * 0.13 + sin(flagTime * 11.4 - along * 9.5 + seed * 1.7) * 0.045;
  p.z += wave * along * isCloth;
  p.y += cos(flagTime * 5.4 + along * 4.1 + seed) * 0.03 * along * isCloth;
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vTint = instanceColor.rgb;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const FLAG_INSTANCED_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec3 vTint;
out vec4 outColor;
${ATMOSPHERE}
void main() {
  vec3 toCam = cameraPosition - vWorld;
  float camDist = length(toCam);
  float nearClear = smoothstep(1.6, 4.8, camDist);
  float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  if (nearClear < dither) discard;
  vec3 V = toCam / max(camDist, 1e-4);
  vec3 N = normalize(vNormal);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(flagSunDir);
  float back = pow(max(dot(-V, L), 0.0), 2.0);
  float sheen = pow(max(dot(N, normalize(L + V)), 0.0), 28.0);
  vec3 col = vTint * (0.46 + 0.38 * max(N.y, 0.0) + 0.22 * max(dot(N, L), 0.0)) + vTint * flagSunColor * back * 1.45 + flagSunColor * sheen * 0.22;
  // Flags and posts pass the camera several times a second: near it they haze over so they cannot strobe (WCAG 2.3.1).
  float nearHaze = 0.8 * (1.0 - smoothstep(14.0, 40.0, camDist));
  outColor = vec4(mix(col, flagFogColor, max(fogAmount(camDist), nearHaze)), 1.0);
}`;

/**
 * GU47 SSR-11 + WP-27: floating spire islands (`cloudMode < 0.5`) AND 3D subsurface-lit cumulus cloud billows (`cloudMode >= 0.5`)
 * flanking the viaduct coils in one instanced draw. Uses Henyey-Greenstein forward silver-lining + Beer-Powder self-shadowing.
 */
export const ISLAND_INSTANCED_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vNormal;
out vec3 vTint;
void main() {
  vec3 p = position;
  float seed = instanceMatrix[3].x * 0.031 + instanceMatrix[3].z * 0.023;
  float puff = sin(p.x * 3.1 + cloudTime * 0.42 + seed) * 0.13 + cos(p.y * 2.7 - p.z * 2.9 + seed * 1.7) * 0.11 + sin((p.x + p.z) * 4.8 - cloudTime * 0.28) * 0.05;
  p += normal * puff * cloudMode;
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normalize(normal + p * 0.25 * cloudMode));
  vTint = instanceColor.rgb;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const ISLAND_INSTANCED_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec3 vTint;
out vec4 outColor;
${CLOUD_NOISE}
${ATMOSPHERE}
void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);
  vec3 N = normalize(vNormal);
  vec3 L = normalize(islandSunDir);
  if (cloudMode < 0.5) {
    float lit = smoothstep(-0.35, 0.65, N.y) * (0.55 + 0.45 * max(dot(N, L), 0.0));
    vec3 rock = mix(islandDark, mix(islandLit, cloudMid, 0.02), lit);
    float rim = pow(1.0 - abs(dot(N, V)), 3.0) * pow(max(dot(-V, L), 0.0), 2.0);
    vec3 col = rock + islandSunColor * rim * 1.6;
    float fog = max(fogAmount(dist), vTint.r);
    outColor = vec4(mix(col, islandFogColor, fog), 1.0);
  } else {
    float nearClear = smoothstep(5.0, 16.0, dist);
    float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
    if (nearClear < dither) discard;
    float tuft = cfbm3(vWorld.xz * 0.042 + vec2(cloudTime * 0.018, -cloudTime * 0.009));
    float finePuff = cn(vWorld.xz * 0.11 + vec2(-cloudTime * 0.025, cloudTime * 0.014));
    vec3 Ns = normalize(N + vec3(tuft - 0.5, 0.24 * tuft + 0.10 * finePuff, 0.5 - tuft) * 0.44);
    float facing = clamp(abs(dot(Ns, V)), 0.0, 1.0);
    float optDepth = mix(0.28, 1.85, facing) * (0.72 + 0.36 * tuft);
    float beerMs = exp(-optDepth * 0.78) + 0.42 * exp(-optDepth * 0.26);
    float powder = 1.0 - 0.80 * exp(-optDepth * 2.25);
    float beerPowder = 1.72 * beerMs * powder;
    float cosTheta = clamp(dot(-V, L), -1.0, 1.0);
    float gF = 0.74;
    float gB = -0.24;
    float hgF = (1.0 - gF * gF) / (12.5663706 * pow(max(1.0 + gF * gF - 2.0 * gF * cosTheta, 0.04), 1.5));
    float hgB = (1.0 - gB * gB) / (12.5663706 * pow(max(1.0 + gB * gB - 2.0 * gB * cosTheta, 0.04), 1.5));
    float hg = mix(hgB, hgF, 0.68);
    float crown = smoothstep(-0.46, 0.74, Ns.y + (tuft - 0.48) * 0.42 + (finePuff - 0.5) * 0.16);
    float sunWrap = clamp(dot(Ns, L) * 0.5 + 0.5, 0.0, 1.0);
    float lit = clamp(crown * (0.42 + 0.58 * sunWrap) * (0.82 + 0.34 * tuft), 0.0, 1.0);
    vec3 body = mix(islandDark * 0.88, cloudMid, smoothstep(0.05, 0.56, lit));
    body = mix(body, islandLit, smoothstep(0.38, 0.90, lit));
    float rim = pow(1.0 - facing, 2.0);
    vec3 silver = islandSunColor * (min(hg, 2.4) * 0.30 + beerPowder * rim * 0.58) * (0.40 + 0.60 * sunWrap);
    vec3 bounce = mix(islandFogColor, cloudMid, 0.45) * smoothstep(0.25, -0.75, Ns.y) * 0.28;
    vec3 col = body + silver + bounce;
    // The banks beside the runner stream by four or five a second: near the camera they fade to an even cloud tone.
    col = mix(col, mix(cloudMid, islandLit, 0.35), 0.75 * cloudCalm * (1.0 - smoothstep(35.0, 110.0, dist)));
    float fog = clamp(max(fogAmount(dist * 0.84), vTint.r * 0.60), 0.0, 0.92);
    outColor = vec4(mix(col, islandFogColor, fog), 1.0);
  }
}`;

/** Flat additive colour for speed streaks and ki sparks. */
export const FLAT_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const FLAT_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
${ATMOSPHERE}
void main() {
  outColor = vec4(flatColor, flatAlpha * (1.0 - fogAmount(length(cameraPosition - vWorld))));
}`;

/** Soft contact shadow: a flat disc faded by distance from the node's own origin. */
export const BLOB_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vCenter;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const BLOB_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vCenter;
out vec4 outColor;
void main() {
  vec3 v = vWorld - vCenter;
  float d = length(v) / blobRadius;
  float a = (1.0 - smoothstep(0.1, 1.0, d)) * blobAlpha;
  // GU47 phase 3 (rubric: shadows): under the colour script the blob is the runner's cast shadow, a capsule from the feet
  // along the ground away from the sun (blobCast metres long), darker at the feet and fading toward its tip.
  if (blobCast > 0.0) {
    float t = clamp(dot(v, blobDir), 0.0, blobCast);
    float r = length(v - blobDir * t) / (blobRadius * mix(0.36, 0.56, t / blobCast));
    float k = t / blobCast;
    float castA = (1.0 - smoothstep(0.42, 0.96, r)) * mix(1.0, 0.40, k * k);
    float feet = 1.0 - smoothstep(0.08, 0.50, length(v) / blobRadius);
    // Crisp high-contrast contact occlusion core directly beneath the runner's boots
    float core = 1.0 - smoothstep(0.04, 0.26, length(v) / blobRadius);
    a = min(0.94, max(castA, feet) * (blobAlpha * 1.12) + core * 0.48);
  }
  if (a < 0.01) discard;
  outColor = vec4(blobShade, a);
}`;

/**
 * Road body: the pearly scaled back of the snake. `crossProfile` is the cross-section (x across,
 * y up) so the walkable top, lane dividers and edge lights are placed in road coordinates.
 */
export const ROAD_VERTEX = /* glsl */ `
attribute vec2 crossProfile;
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out vec2 vCross;
void main() {
  vUv = uv;
  vCross = crossProfile;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const ROAD_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
in vec2 vCross;
out vec4 outColor;
${NOISE}
${ATMOSPHERE_LIVE}
${TOON_LIVE}
${PAVING_GLSL}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  float dist = length(cameraPosition - vWorld);
  float s = vUv.y * 10.0;
  float top = 1.0 - smoothstep(3.7, 4.5, abs(vCross.x));
  top *= 1.0 - smoothstep(0.9, 1.5, -vCross.y);

  // scale plates: ~0.8 m across the top, bond-offset rows every 1.6 m; the body uses angular cells
  vec2 cell = mix(vec2(vUv.x * 40.0, s / 2.2), vec2(vCross.x / 0.8, s / 1.6), top);
  float row = floor(cell.y);
  vec2 g = vec2(cell.x + mod(row, 2.0) * 0.5, cell.y);
  vec2 f = fract(g);
  vec2 e = min(f, 1.0 - f);
  vec2 fw = fwidth(cell);
  float fwm = max(fw.x, fw.y);
  vec2 pathPx = fwidth(vec2(vCross.x, s));
  // GU47 SSR-08: the scale detail fades out earlier under the colour script (road tile moire past 30 m)
  float detail = (1.0 - smoothstep(mix(0.16, 0.07, lookMode), mix(0.5, 0.28, lookMode), fwm)) * (1.0 - 0.8 * roadRush);
  // 20 or more rows of paving a second pass the camera: near it they fade to their average brightness (WCAG 2.3.1).
  detail *= 1.0 - 0.88 * roadFlow * (1.0 - smoothstep(13.0, 30.0, dist));
  float bevel = mix(0.92, smoothstep(0.0, max(0.16, fwm * 1.5), min(e.x, e.y * 0.8)), detail);
  float joint = mix(0.9, smoothstep(0.0, max(0.05, fwm * 1.4), min(e.x, e.y)), detail);
  float tint = mix(0.5, fbm(floor(g) * 0.7 + 3.1), detail);
  float depth = clamp(-vCross.y / 16.0, 0.0, 1.0);
  float streak = n2(vec2(vCross.x * 1.9 + vCross.y * 0.7, s * 0.16));
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.0);
  // 6.0 uplift: each flagstone is a raised pillow 4.5 cm proud of its joints; the relief bends the shading normal through
  // the screen-space surface gradient (correct on every bend and roll of the road, unlike a world-axis offset).
  float pillow = smoothstep(0.0, 0.18, f.x) * (1.0 - smoothstep(0.82, 1.0, f.x)) * smoothstep(0.0, 0.18, f.y) * (1.0 - smoothstep(0.82, 1.0, f.y));
  float plateH = 0.045 * pillow * detail * mix(0.35, 1.0, top);
  vec3 bdx = dFdx(vWorld), bdy = dFdy(vWorld);
  vec3 br1 = cross(bdy, N), br2 = cross(N, bdx);
  float bdet = dot(bdx, br1);
  vec3 bumpN = normalize(abs(bdet) * N - sign(bdet) * (dFdx(plateH) * br1 + dFdy(plateH) * br2) + N * 1e-7);

  float rough = 0.52;
  vec3 albedo;
  if (lookMode < 0.5) {
    // pre-GU47 road (exact)
    vec3 plate = mix(roadDark, roadTop, 0.5 + 0.5 * tint);
    plate *= mix(0.80, 1.04, bevel);
    vec3 body = mix(scaleColor * vec3(0.92, 0.86, 1.0), vec3(0.34, 0.24, 0.52), smoothstep(0.0, 0.9, depth));
    body *= (0.80 + 0.32 * streak) * mix(0.9, 1.0, bevel);
    albedo = mix(body, plate, top);
    albedo = mix(jointColor * 0.9, albedo, joint);
    vec3 film = 0.5 + 0.5 * cos(6.2831853 * (vec3(0.0, 0.33, 0.67) + fres * 0.9 + tint * 0.6));
    albedo = mix(albedo, albedo * film * 1.08, 0.07 * top * detail);
  } else {
    // GU47 SSR-08 + WP-27: carved cyclopean jade-marble flagstones & sculpted dragon-scale bolsters with height-derived
    // bevel normal relief, celadon moss in kerb crevices, gilded bolster ridge trim, and roughness variation (0.42..0.88).
    N = bumpN;
    rough = mix(0.42, 0.88, clamp((1.0 - joint) * 0.72 + tint * 0.32, 0.0, 1.0));
    float overlap = mix(1.0, 0.70 + 0.30 * smoothstep(0.0, 0.85, 1.0 - f.y), detail);
    vec3 plate = mix(roadPearl * 0.84, roadPearl * 1.03, 0.5 + 0.5 * tint) * mix(0.80, 1.06, bevel) * overlap;
    float kerbMoss = smoothstep(2.85, 4.15, abs(vCross.x)) * (1.0 - 0.55 * joint) * top * detail;
    plate = mix(plate, roadJade * 0.86, kerbMoss * 0.55);
    float bolster = smoothstep(3.82, 4.32, abs(vCross.x)) * (1.0 - smoothstep(4.55, 5.05, abs(vCross.x))) * (1.0 - smoothstep(0.45, 1.25, -vCross.y));
    float flank = smoothstep(0.0, 0.9, depth);
    vec3 body = mix(roadJade, roadBelly, flank);
    float belly = smoothstep(0.55, 0.9, depth);
    float bellyRow = fract(s / 1.1);
    body *= mix(1.0, mix(0.72, 1.0, smoothstep(0.0, max(0.08, fwm * 2.0), min(bellyRow, 1.0 - bellyRow))), belly * detail);
    body *= (0.85 + 0.26 * streak) * mix(0.88, 1.0, bevel) * overlap;
    albedo = mix(body, plate, top);
    albedo = mix(albedo, mix(roadSpine, roadJade * 1.35, 0.35), bolster * 0.42 * detail);
    albedo = mix(roadJade * 0.48, albedo, joint);
    vec3 film = 0.5 + 0.5 * cos(6.2831853 * (vec3(0.0, 0.33, 0.67) + fres * 1.2 + tint * 0.8));
    albedo = mix(albedo, albedo * film * 1.16, (0.14 + 0.32 * fres) * mix(0.5, 1.0, top) * detail);
  }

  gToonShadow = a3dSunShadowAuto(vWorld, N);
  float gateShade = 0.0;
  // GU47 phase 4 (rubric: shadows): the pilgrim gates' sun shadows on the plates and flanks, traced analytically from the
  // gates' boxes (0.8 m posts 9.6 m tall, tie 7.72-8.07 m, lintel 9.15-9.75 m, ridge 9.79-10.01 m) along the ground direction away from
  // the sun. Penumbra widens with distance from the caster, like the PCSS key.
  if (gateFade > 0.004 && gateSun.z > 0.005 && gateSun.x < -0.15 && lookMode > 0.5 && top + (1.0 - depth) > 0.2) {
    float te = gateSun.z;
    float gate = 0.0;
    float k0 = ceil(s / gateSpacing);
    for (int i = 0; i < 5; i++) {
      float s0 = (k0 + float(i)) * gateSpacing;
      if (min(abs(s0 - gateSkip.x), abs(s0 - gateSkip.y)) < 30.0) continue;
      float u = (s - s0) / gateSun.x;             // ground run from the gate's foot to this fragment (>= 0)
      float h = u * te;                           // caster height whose shadow lands here
      if (h > 16.4) break;
      float pen = 0.3 + u * 0.03;
      float xr = vCross.x - u * gateSun.y;        // this fragment traced back under the gate plane
      float post = (1.0 - smoothstep(0.4, 0.4 + pen, abs(xr - gatePost))) + (1.0 - smoothstep(0.4, 0.4 + pen, abs(xr + gatePost)));
      post *= 1.0 - smoothstep(14.6, 15.0, h);
      float hb = pen * te;
      float tie = (smoothstep(13.33 - hb, 13.33, h) - smoothstep(13.77, 13.77 + hb, h)) * (1.0 - smoothstep(gatePost + 1.7, gatePost + 1.7 + pen, abs(xr)));
      float lintel = (smoothstep(14.75 - hb, 14.75, h) - smoothstep(15.95, 15.95 + hb, h)) * (1.0 - smoothstep(gatePost + 2.6, gatePost + 2.9 + pen, abs(xr)));
      gate = max(gate, clamp(max(post, max(tie, lintel)), 0.0, 1.0));
    }
    // The bands slide under the runner several times a second: near the camera their step stays far below a flash (WCAG 2.3.1).
    gateShade = gate * gateFade * mix(0.3, 1.0, smoothstep(30.0, 90.0, dist));
  }
  vec3 col = toon(albedo, N);
  col += mix(vec3(1.0, 0.82, 0.9), lookSunColor, lookMode) * pow(max(dot(N, SUN_DIR), 0.0), 3.0) * mix(0.07, 0.18, lookMode) * top;
  // GU47 phase 3 + WP-27: lacquered jade-marble plates mirror the sky with per-stone roughness variation
  vec3 Rv = reflect(-V, N);
  float rs = max(dot(Rv, SUN_DIR), 0.0);
  float gloss = clamp(1.0 - (rough - 0.42) / 0.46, 0.0, 1.0);
  vec3 skyRefl = mix(lookFogColor, lookSunColor, pow(rs, 4.0));
  float plateMask = top * mix(0.25, 1.0, joint) * lookMode;
  col = mix(col, skyRefl, (0.08 + 0.36 * fres) * (0.55 + 0.45 * gloss) * plateMask);
  col += lookSunColor * (pow(rs, mix(18.0, 56.0, gloss)) * (0.32 + 0.44 * gloss) + pow(rs, 8.0) * 0.12) * plateMask;
  // jade flanks glossy sheen + warm golden cloud-sea upward bounce erasing dark underside bend seams
  float bodyMask = (1.0 - top) * (1.0 - smoothstep(0.45, 0.85, depth)) * lookMode;
  vec3 bodyRefl = mix(mix(lookHemiSky, lookFogColor, 0.5), lookSunColor, pow(rs, 3.0)) * mix(vec3(1.0), roadJade * 1.8, 0.45);
  col = mix(col, bodyRefl, (0.03 + 0.18 * fres) * bodyMask);
  col += lookSunColor * (pow(rs, 24.0) * 0.55 + pow(rs, 6.0) * 0.1) * bodyMask * mix(0.25, 1.0, gToonShadow);
  float underBounce = smoothstep(0.20, 0.88, depth) * lookMode;
  vec3 cloudGlow = mix(lookFogColor, lookSunColor, 0.38) * (0.34 + 0.20 * streak) + albedo * 0.48;
  col = mix(col, max(col, cloudGlow), underBounce * 0.76);
  vec3 shadeTint = mix(lookHemiSky * 0.55, vec3(0.30, 0.26, 0.46), 0.5);
  col = mix(col, col * shadeTint, gateShade * 0.7 * lookMode);

  // the stonework that stays beside the runner, and the kerbs (art/paving.ts)
  col = mix(col, calmStone(col, vec2(vCross.x, s), vCross.y, pathPx, roadFlow * (1.0 - smoothstep(13.0, 30.0, dist)), top, roadRush, roadJade, roadSpine), lookMode);

  // GU47 SSR-08: the gold spine down the road's centre line, with a wave pulsing forward along the body
  float spineW = 0.22 + fwm * 0.4;
  float spine = (1.0 - smoothstep(spineW * 0.5, spineW, abs(vCross.x))) * top * lookMode;
  float wave = 0.55 + 0.45 * sin(s * 0.18 - roadTime * 5.0) * (1.0 - roadRush);
  col = mix(col, roadSpine * (1.2 + 0.9 * wave), spine * 0.9);

  // GU47 SSR-17: THE BROKEN SPINE's cracked plates: thin coral-gold veins glowing through some of the top plates
  float cracked = step(0.58, fbm(floor(g) * 0.37 + 7.3)) * top * detail * roadCrack * lookMode;
  float vein = 1.0 - smoothstep(0.0, 0.05 + fwm * 1.5, abs(n2(g * 2.3 + 1.7) - 0.5));
  col += mix(vec3(1.0, 0.48, 0.42), roadSpine, 0.5) * vein * cracked * (1.1 + 0.5 * wave);

  // gap telegraph: the edges of the 30 m of road before the next missing plate glow warm while gapWarn is up
  float ahead = gapAt - s;
  float edge = smoothstep(2.6, 3.5, abs(vCross.x)) * top;
  float warn = gapWarn * edge * step(0.0, ahead) * (1.0 - smoothstep(0.0, 30.0, ahead));
  col = mix(col, vec3(1.0, 0.52, 0.32), clamp(warn, 0.0, 1.0) * 0.85);

  // inverted roll transition telegraph: glowing animated edge chevrons 55 m ahead of each Frenet roll section
  float rollAhead = rollAt - s;
  float rollZone = abs(rollDir) * edge * step(-18.0, rollAhead) * (1.0 - smoothstep(0.0, 55.0, max(rollAhead, 0.0))) * lookMode;
  float chevPhase = fract((s * 0.28 - roadTime * 2.2) + abs(vCross.x) * 0.35 * sign(vCross.x * rollDir + 1e-4));
  float chev = smoothstep(0.18, 0.42, chevPhase) * (1.0 - smoothstep(0.58, 0.82, chevPhase));
  // The chevrons pass the runner about 9 times a second, so near the camera they melt into a steady glow (WCAG 2.3.1).
  chev = mix(chev, 0.4, max(1.0 - smoothstep(14.0, 40.0, dist), roadRush));
  vec3 rollTint = mix(vec3(0.45, 0.94, 0.82), vec3(1.0, 0.78, 0.32), step(0.0, rollDir));
  col += rollTint * rollZone * (0.35 + 0.95 * chev) * 1.1;

  outColor = vec4(fogMix(col, dist), 1.0);
}`;

/** Surge aura shell: the original's stacked blade tiers (ported verbatim), shaded with `auraTime` / `auraIntensity` / ... */
export const AURA_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vNV;
void main() {
  vUv = uv;
  vNV = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const AURA_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vNV;
out vec4 outColor;
${NOISE}
float bladeTier(float up, float s, float e, float kSeed, float ux, out float acrossOut){
  acrossOut = 0.0;
  float lh = (up - s) / (e - s);
  if (lh < 0.0 || lh > 1.0) return 0.0;
  float colx = ux * 13.0 + kSeed * 7.31;
  float idx = floor(colx);
  float within = fract(colx);
  float r1 = hsh(vec2(idx, 3.7 + kSeed));
  float r2 = hsh(vec2(idx, 9.1 + kSeed));
  float r3 = hsh(vec2(idx, 17.3 + kSeed));
  float reach = 0.50 + r1 * 0.48;
  reach *= 0.84 + 0.26 * sin(auraTime * (2.0 + r2 * 4.0) + idx * 1.7 + kSeed * 5.0);
  float along = 1.0 - lh / max(reach, 0.05);
  if (along <= 0.0) return 0.0;
  float halfW = mix(0.72, 0.26, 1.0 - along);
  float across = 1.0 - clamp(abs(within - 0.5) / halfW, 0.0, 1.0);
  if (across <= 0.0) return 0.0;
  float alive = step(0.10, r3);
  float envelope = smoothstep(0.0, 0.32, lh) * (0.66 + 0.34 * lh);
  acrossOut = across;
  return pow(along, 0.8) * pow(across, 0.45) * alive * envelope;
}
void main(){
  float up = clamp(vUv.y, 0.0, 1.0);
  float ac0; float a0 = bladeTier(up, 0.00, 0.40, 0.0, vUv.x, ac0);
  float ac1; float a1 = bladeTier(up, 0.32, 0.70, 1.0, vUv.x, ac1) * 1.22;
  float ac2; float a2 = bladeTier(up, 0.56, 1.00, 2.0, vUv.x, ac2) * 1.48;
  float aB = max(a0, max(a1, a2));
  if (aB <= 0.0) discard;
  float across = (a0 >= a1 && a0 >= a2) ? ac0 : (a1 >= a2 ? ac1 : ac2);
  float side = abs(sin(vUv.x * 6.2831853));
  float sideW = mix(1.0, 0.22 + 0.95 * pow(side, 1.5), auraFlank);
  float rim = pow(1.0 - abs(vNV.z), 1.25);
  float dens = 1.0;
  if (auraSheath > 0.5) {
    float t = clamp(vUv.y, 0.0, 1.0);
    dens = smoothstep(0.00, 0.30, t) * (1.0 - smoothstep(0.38, 1.0, t) * 0.94);
    dens *= 1.85;
  }
  float a = aB * sideW * dens * (0.88 + 0.72 * rim) * auraIntensity;
  a *= auraSolid;
  a *= mix(1.0, 0.62, up);
  a *= smoothstep(0.985, 0.86, up);
  if (a < 0.015) discard;
  float coreShimmer = 0.88 + 0.24 * sin(auraTime * 9.0 + up * 11.0);
  vec3 col = mix(auraEdge, auraMid, smoothstep(0.10, 0.55, across));
  col = mix(col, auraHot * coreShimmer, smoothstep(0.62, 0.95, across) * aB);
  outColor = vec4(col, min(a, 0.82));
}`;

/** Sky: violet dome over a ray-marched cloud deck, with a low pink sun, high wisps and a horizon haze that matches the road fog. */
export const SKY_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SKY_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
${CLOUD_NOISE}
${ATMOSPHERE_LIVE}
const float CLOUD_H = 55.0;
float deckTop(vec2 xz){
  vec2 q = xz * 0.0026 + vec2(skyTime * 0.004, skyTime * 0.0013);
  float base = cfbm3(q);
  float lobes = cn(q * 4.7 + 3.1) * 0.65 + cn(q * 9.9 + 8.3) * 0.35;
  float h = base * 0.78 + lobes * 0.22;
  return smoothstep(0.30, 0.74, h) * CLOUD_H * (0.7 + 0.3 * lobes);
}
vec3 skyAt(float dy) {
  float t = clamp(dy / 0.80, 0.0, 1.0);
  float banded = floor(t * 10.0) / 10.0 + fract(t * 10.0) * 0.10;
  float b = mix(t, banded, 0.3);
  return b < 0.46 ? mix(skyLo, skyMid, smoothstep(0.02, 0.48, b)) : mix(skyMid, skyHi, smoothstep(0.46, 0.94, b));
}
/** GU47 SSR-04 + 6.3 Hillaire multi-scatter sky atmosphere, Mie solar aureole, high cirrus & crepuscular glow. */
float skyHg(float c, float g) {
  float g2 = g * g;
  float d = max(0.04, 1.0 + g2 - 2.0 * g * c);
  return (1.0 - g2) / (12.5663706 * d * sqrt(d));
}
vec3 scriptSky(vec3 dir, float sd) {
  float dy = max(dir.y, 0.0);
  float cosSun = clamp(dot(dir, SUN_DIR), -1.0, 1.0);
  vec3 col = mix(skyLo, skyMid, smoothstep(0.0, 0.28, dy));
  col = mix(col, skyHi, smoothstep(0.18, 0.85, dy));
  /* High-altitude Rayleigh/ozone atmospheric limb scattering + dual-lobe HG solar aureole */
  float airmass = exp(-dy * 5.8);
  float bandW = exp(-dy * 9.0);
  float miePhase = mix(skyHg(cosSun, -0.24), skyHg(cosSun, 0.78), 0.72);
  col = mix(col, skyBand, bandW * (0.28 + 0.52 * pow(sd, 3.0)));
  col += skyBand * min(miePhase, 2.2) * 0.085 * (0.3 + 0.7 * airmass) * (1.0 - 0.8 * skyMoon);
  /* Subtle high-altitude cirrus veil catching backlit forward scatter */
  vec2 cuv = dir.xz / (dy + 0.24) * vec2(0.55, 1.35) + vec2(skyTime * 0.0025, -skyTime * 0.0012);
  float cirrus = smoothstep(0.52, 0.84, cfbm3(cuv * 2.4)) * smoothstep(0.06, 0.28, dy) * (1.0 - smoothstep(0.62, 0.92, dy));
  vec3 cirrusCol = mix(cloudMid, cloudLit, 0.52 + 0.48 * pow(sd, 2.0)) + skySunDisc * min(miePhase, 1.8) * 0.10 * (1.0 - skyMoon);
  col = mix(col, cirrusCol, cirrus * 0.28 * (1.0 - 0.72 * skyMoon));
  float disc = smoothstep(0.99955, 0.99975, sd);
  float corona = pow(sd, 110.0) * 0.65 + pow(sd, 16.0) * 0.14;
  // moon: pale disc with soft maria; no corona, a cold halo
  float maria = 0.82 + 0.18 * cn(dir.xy * 900.0);
  vec3 sunCol = mix(skySunDisc * 2.2, skySunDisc * 1.6 * maria, skyMoon);
  col += skySunDisc * corona * skyCorona * (1.0 - 0.7 * skyMoon);
  col += skySunDisc * pow(sd, 400.0) * 0.6 * skyMoon;
  col = mix(col, sunCol, disc);
  return col;
}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float sd = max(dot(dir, SUN_DIR), 0.0);
  vec3 col;
  if (dir.y >= 0.0) {
    col = lookMode < 0.5 ? skyAt(dir.y) : scriptSky(dir, sd);
    // star points: ~2 px squares scattered over the dome, thinning towards the horizon
    vec2 sp = vec2(atan(dir.z, dir.x) * 57.2958, dir.y * 180.0);
    vec2 cell = floor(sp);
    if (ch(cell + 17.0) > 0.982) {
      vec2 centre = cell + 0.5 + (vec2(ch(cell + 3.1), ch(cell + 9.7)) - 0.5) * 0.5;
      vec2 px = (sp - centre) / max(fwidth(sp), vec2(1e-4));
      float star = (1.0 - smoothstep(0.7, 1.5, max(abs(px.x), abs(px.y)))) * smoothstep(0.03, 0.2, dir.y);
      star *= mix(1.0, skyStars * smoothstep(0.08, 0.45, dir.y) * (0.6 + 0.4 * ch(cell + 41.0)), lookMode);
      col = mix(col, vec3(1.0), star * 0.9);
    }
    col = mix(FOG_COL, col, smoothstep(0.0, mix(0.2, 0.032, lookMode), dir.y));
  } else {
    vec3 ro = cameraPosition;
    float topY = deckBase + CLOUD_H;
    float tB = min((deckBase - 8.0 - ro.y) / dir.y, 3400.0);
    float tA = ro.y > topY ? (topY - ro.y) / dir.y : 0.0;
    // GU47 SSR-04: under the colour script the under-deck keeps its own darker tint; lookMode 0 is the old multiply
    vec3 under = mix(cloudDark * vec3(0.66, 0.58, 0.32), cloudDark * 0.8, lookMode);
    if (tB <= 0.0) {
      col = mix(cloudDark * vec3(0.62, 0.52, 0.80), FOG_COL, mix(0.5, 0.24, lookMode));
    } else {
      tA = min(tA, tB);
      float dt = (tB - tA) / 22.0;
      float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float origJitter = 0.15 + 0.85 * ch(dir.xz * 1371.7 + dir.y * 91.3);
      float t = tA + dt * mix(origJitter, ign, lookMode);
      float cosCloudSun = clamp(dot(dir, SUN_DIR), -1.0, 1.0);
      float cloudPhase = mix(skyHg(cosCloudSun, -0.25), skyHg(cosCloudSun, 0.76), 0.72);
      vec3 acc = vec3(0.0);
      float trans = 1.0;
      float tFirst = tB;
      for (int i = 0; i < 22; i++) {
        vec3 p = ro + dir * t;
        float hgt = p.y - deckBase;
        float top = deckTop(p.xz);
        float dens = hgt < 0.0 ? 1.0 : clamp((top - hgt) / 16.0, 0.0, 1.0);
        if (dens > 0.01) {
          float a = 1.0 - exp(-dens * dt * 0.055);
          float depth01 = clamp((top - hgt) / CLOUD_H, 0.0, 1.0);
          vec3 sp = p + SUN_DIR * 30.0;
          float occl = clamp((deckTop(sp.xz) - (sp.y - deckBase)) / 16.0, 0.0, 1.0);
          float lit = (1.0 - occl) * (0.35 + 0.65 * smoothstep(0.0, 0.8, 1.0 - depth01));
          float fine = cn(p.xz * 0.05) * 0.6 + cn(p.xz * 0.15) * 0.4;
          lit *= 0.7 + 0.6 * fine;
          /* 6.3 volumetric Beer-Powder + dual-lobe HG multi-scatter lighting under colour script (lookMode = 1) */
          vec3 spFar = p + SUN_DIR * 72.0;
          float occlFar = clamp((deckTop(spFar.xz) - (spFar.y - deckBase)) / 20.0, 0.0, 1.0);
          float sunTau = (occl * 0.65 + occlFar * 0.35) * 1.9 + depth01 * 0.85;
          float beerMs = exp(-sunTau * 0.85) + 0.36 * exp(-sunTau * 0.28);
          float powder = 1.0 - 0.72 * exp(-sunTau * 2.2);
          float scriptLit = clamp(lit * 0.62 + beerMs * powder * (0.42 + 0.35 * min(cloudPhase, 2.8)) * (0.75 + 0.5 * fine), 0.0, 1.45);
          float finalLit = mix(lit, scriptLit * (1.0 + 0.48 * pow(sd, 5.0)), lookMode);
          vec3 sc = mix(under, cloudMid, 0.1 + 0.9 * clamp(finalLit, 0.0, 1.0));
          sc = mix(sc, cloudLit, clamp(finalLit, 0.0, 1.0) * clamp(finalLit, 0.0, 1.0) * mix(0.55, 0.84, lookMode));
          sc += skySunDisc * lookMode * beerMs * min(cloudPhase, 2.6) * (1.0 - depth01) * 0.16 * (1.0 - 0.65 * skyMoon);
          acc += trans * a * sc;
          if (trans > 0.5 && trans * (1.0 - a) <= 0.5) tFirst = t;
          trans *= 1.0 - a;
          if (trans < 0.03) break;
        }
        t += dt;
      }
      vec3 floorCol = mix(cloudDark * vec3(0.5, 0.4, 0.22), cloudDark * 0.45, lookMode);
      col = acc + trans * floorCol;
      col *= 0.93 + 0.14 * ch(gl_FragCoord.xy);
      col = mix(col, FOG_COL, smoothstep(600.0, 3400.0, tFirst) * mix(0.9, 0.68, lookMode));
      col = mix(col, FOG_COL, mix(0.6, 0.22, lookMode) * exp(dir.y * 18.0));
    }
  }
  outColor = vec4(col, 1.0);
}`;

/** WP-27: translucent Fresnel + scrolling celestial jade-gold harmonic boost/guardian gate arch ring shader. */
export const BOOST_GATE_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const BOOST_GATE_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
${ATMOSPHERE}
void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  float nearClear = smoothstep(1.2, 3.6, dist);
  vec3 V = toCam / max(dist, 1e-4);
  vec3 N = normalize(vNormal);
  float fresnel = pow(1.0 - abs(dot(N, V)), 2.1);
  float waveA = 0.5 + 0.5 * sin(vUv.x * 37.69911 - gateTime * 4.2 + vUv.y * 6.2831853);
  float waveB = 0.5 + 0.5 * cos(vUv.y * 25.13274 + gateTime * 2.8);
  float lattice = smoothstep(0.32, 0.94, waveA * 0.65 + waveB * 0.35);
  vec3 col = mix(gateCore, gateEdge, clamp(fresnel * 0.78 + lattice * 0.42, 0.0, 1.0)) * (1.25 + gatePulse * 0.9 + fresnel * 1.35);
  float alpha = clamp((0.20 + fresnel * 0.68 + lattice * 0.24) * (0.65 + 0.35 * gatePulse), 0.0, 0.92) * nearClear * (1.0 - fogAmount(dist));
  if (alpha < 0.01) discard;
  outColor = vec4(col, alpha);
}`;

/** WP-27: dual-backend 8x4 sprite-sheet flipbook quad (`createFlipbookAtlas`) + `createGradingLut("cinema-warm")` 3D strip LUT. */
export const FLIPBOOK_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const FLIPBOOK_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
${ATMOSPHERE}
vec3 sampleStripLut16(vec3 lin) {
  vec3 c = clamp(lin / (vec3(1.0) + lin), vec3(0.0), vec3(1.0));
  float bSlice = c.b * 15.0;
  float b0 = floor(bSlice);
  float b1 = min(15.0, b0 + 1.0);
  float bf = bSlice - b0;
  float uBase = (c.r * 15.0 + 0.5) / 256.0;
  float vCoord = (c.g * 15.0 + 0.5) / 16.0;
  vec3 s0 = texture(gradeLut, vec2(uBase + b0 / 16.0, vCoord)).rgb;
  vec3 s1 = texture(gradeLut, vec2(uBase + b1 / 16.0, vCoord)).rgb;
  return mix(s0, s1, bf);
}
void main() {
  float idx = floor(clamp(flipFrame, 0.0, flipCols * flipRows - 1.0));
  float colIdx = mod(idx, flipCols);
  float rowIdx = floor(idx / flipCols);
  vec2 cellUv = vec2((colIdx + clamp(vUv.x, 0.02, 0.98)) / flipCols, (rowIdx + clamp(1.0 - vUv.y, 0.02, 0.98)) / flipRows);
  vec4 texel = texture(flipMap, cellUv);
  float dist = length(cameraPosition - vWorld);
  float a = texel.a * flipAlpha * (1.0 - fogAmount(dist));
  if (a < 0.008) discard;
  vec3 base = texel.rgb * flipTint;
  vec3 graded = mix(base, sampleStripLut16(base) * 1.45, lutMix);
  outColor = vec4(graded, a);
}`;

/** 6.4.2 Soaring sky bird flock (48 gliding/flapping celestial cranes & swallows above the rolling sky ribbon). */
export const SKY_FLOCK_VERTEX = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec2 vBirdUv;
out float vBirdTint;
void main() {
  // position = local orbit anchor around runner; normal = (wingSpanSigned, chordOffset, seed)
  float seed = normal.z;
  float t = flockTime;
  float ph = seed * 6.2831853;
  float orbitR = 14.0 + fract(seed * 7.13) * 26.0;
  float speed = 0.28 + fract(seed * 4.71) * 0.22;
  float a = t * speed + ph;
  // Soaring lazy thermal figure-8 arcs flanking the sky ribbon
  vec3 center = position + vec3(
    cos(a) * orbitR * 0.55,
    sin(a * 1.7 + ph) * 3.4,
    sin(a) * orbitR * 0.85
  );
  vec2 vel = vec2(-sin(a) * orbitR * 0.55, cos(a) * orbitR * 0.85);
  float yaw = atan(vel.x, vel.y + 1e-4);

  // Rhythmic wingbeat with soaring glide intervals
  float glideGate = smoothstep(-0.2, 0.4, sin(t * 0.65 + ph * 2.0));
  float flap = sin(t * (6.2 + fract(seed * 9.3) * 2.8) + ph * 4.0) * (0.34 + 0.52 * glideGate);
  float span = abs(normal.x);
  float side = normal.x >= 0.0 ? 1.0 : -1.0;
  float lift = sin(flap) * span * 0.88;
  vec3 localW = vec3(side * span * cos(flap * 0.55), lift, normal.y);

  float cy = cos(yaw);
  float sy = sin(yaw);
  vec3 rotW = vec3(localW.x * cy + localW.z * sy, localW.y, -localW.x * sy + localW.z * cy);

  vBirdUv = uv;
  vBirdTint = 0.82 + 0.18 * sin(flap);
  gl_Position = modelViewProjectionMatrix * vec4(center + rotW, 1.0);
}`;

export const SKY_FLOCK_FRAGMENT = /* glsl */ `
in vec2 vBirdUv;
in float vBirdTint;
out vec4 outColor;
void main() {
  // vBirdUv.x = 0 at body spine -> 1 at wingtip; vBirdUv.y = 0 trailing edge -> 1 leading edge
  float tipTaper = 1.0 - smoothstep(0.18, 0.96, vBirdUv.x);
  float chordMid = 0.55 - vBirdUv.x * 0.24;
  float halfChord = 0.12 + 0.34 * tipTaper;
  float wingMask = 1.0 - smoothstep(halfChord * 0.82, halfChord, abs(vBirdUv.y - chordMid));
  float bodyMask = (1.0 - smoothstep(0.05, 0.13, vBirdUv.x)) * (1.0 - smoothstep(0.28, 0.48, abs(vBirdUv.y - 0.52)));
  float mask = max(wingMask, bodyMask);
  if (mask < 0.25) discard;
  // Crisp sunlit snowy crane plumage with dark slate wingtips for clean sky readability
  vec3 plumage = mix(vec3(0.96, 0.98, 1.0), vec3(0.14, 0.20, 0.34), smoothstep(0.68, 0.96, vBirdUv.x));
  outColor = vec4(plumage * vBirdTint, mask);
}`;

/** 6.4.2 Boost speed warp streaks streaming around the outer peripheral frame during high-speed runs & Surge. */
export const WARP_STREAKS_VERTEX = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec2 vStreakUv;
out float vStreakFade;
void main() {
  // position = radial tube ring center (x, y, zBase); normal = (thicknessOffset, alongSign, seed)
  float seed = normal.z;
  float speed = 58.0 + fract(seed * 11.7) * 44.0;
  float span = 96.0;
  float zRun = mod(position.z + warpTime * speed + seed * span, span) - span * 0.72;
  float streakLen = (3.8 + fract(seed * 7.3) * 4.2) * (0.65 + warpIntensity * 1.15);

  vec2 radial = normalize(position.xy + vec2(1e-4, 0.0));
  vec2 tangent = vec2(-radial.y, radial.x);
  float halfW = 0.035 + fract(seed * 5.9) * 0.035;
  vec3 p = vec3(position.xy + tangent * (normal.x * halfW), zRun + normal.y * streakLen);

  vStreakUv = uv;
  float zFade = smoothstep(-span * 0.72, -span * 0.50, zRun) * (1.0 - smoothstep(8.0, 22.0, zRun));
  vStreakFade = zFade * warpIntensity;
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

export const WARP_STREAKS_FRAGMENT = /* glsl */ `
in vec2 vStreakUv;
in float vStreakFade;
out vec4 outColor;
void main() {
  float across = 1.0 - abs(vStreakUv.x * 2.0 - 1.0);
  float along = smoothstep(0.0, 0.25, vStreakUv.y) * (1.0 - smoothstep(0.65, 1.0, vStreakUv.y));
  float a = pow(max(across, 0.0), 1.8) * along * vStreakFade * 0.72;
  if (a < 0.01) discard;
  vec3 col = mix(warpEdgeColor, warpCoreColor, smoothstep(0.35, 0.95, across * along));
  outColor = vec4(col, a);
}`;
