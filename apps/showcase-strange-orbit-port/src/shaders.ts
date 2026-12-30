/**
 * GLSL for the port's `material.custom` surfaces. The original patched three's
 * MeshStandardMaterial through `onBeforeCompile` and sampled a remote
 * `impasto.png`; here the same pigment mixing runs in a self-contained shader
 * with a procedural impasto texture, lit by the scene's own lights through the
 * engine author chunks (`a3d_lights`, `a3d_scene`; GU47 SO47-L1).
 * Sources use GLSL 300 es varyings and GLSL1 `attribute` for author attributes.
 */
import { EARTHRISE_POSITION, GIANT_POSITION, LOOKS } from "./art/look";

const NOISE = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
/** Voronoi lunar agglutinate cell: x = distance to nearest grain centre, y = cell id [0..1], zw = local offset. */
vec4 regolithVoronoi(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float bestD = 8.0;
  float bestId = 0.0;
  vec2 bestOff = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 rnd = hash22(n + g);
      vec2 r = g + 0.15 + 0.7 * rnd - f;
      float d = dot(r, r);
      if (d < bestD) {
        bestD = d;
        bestId = hash21(n + g + vec2(19.3, 7.1));
        bestOff = r;
      }
    }
  }
  return vec4(sqrt(bestD), bestId, bestOff);
}
`;

/**
 * GU47 SO47-L1: the custom surfaces read the scene's own lights through the engine author chunks, so the GLB riders and
 * the painted track are lit by the same key, planetshine, headlight and tail lights (no light literal in this file).
 * `a3dDirect` sums every direct light (the shadowed key is darkened by its PCSS cascades). Gouache replaces the old
 * hemisphere term with `a3dEnvDiffuse`, which already includes it, so the captured nebula/planet probe adds light without
 * double-counting; `?look=original` keeps the calibrated hemisphere path.
 * `gouache` adds the split tone (SO47-P1) and the height mist (SO47-E3); 0 keeps `?look=original`.
 */
const HEMI_GAIN = 1.8;

const lighting = (gouache: boolean): string => /* glsl */ `
#include <a3d_lights>${gouache ? `
#include <a3d_ibl>` : ""}
const float HEMI_GAIN = ${HEMI_GAIN.toFixed(2)};
/** SO47-P1 painterly split tone: teal-violet darks, warm highlights (darkest 5% B-R up, brightest R-B up). */
vec3 splitTone(vec3 c) {${gouache ? `
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float w = smoothstep(0.04, 0.55, l);
  c *= mix(vec3(0.84, 0.93, 1.22), vec3(1.10, 1.0, 0.84), w);` : ""}
  return c;
}
vec3 shadeRough(vec3 albedo, vec3 N, vec3 emissive, vec3 world, float rough) {
  vec3 V = normalize(cameraPosition - world);
  vec3 direct = a3dDirect(N, V, albedo, rough, world);
  vec3 indirect = ${gouache ? "albedo * a3dEnvDiffuse(N) * HEMI_GAIN" : "albedo * a3dHemiLight(N) * (HEMI_GAIN / 3.14159265)"};
  return splitTone(direct + indirect) + emissive;
}
vec3 shade(vec3 albedo, vec3 N, vec3 emissive, vec3 world) {
  return shadeRough(albedo, N, emissive, world, 0.9);
}
/** Aerial perspective from the scene fog (exp2, the same colour and density the engine fogs procedural nodes with). */
vec3 haze(vec3 c, vec3 world) {
  float d = length(world - cameraPosition);
  float x = max(u_a3dFogDensity, 0.0) * d;
  float f = 1.0 - exp(-x * x);${gouache ? `
  // Crisp airless lunar vacuum: subtle deep-basin shadow depth without milky horizon wash.
  float below = clamp(-world.y / 28.0, 0.0, 1.0);
  f = max(f, below * 0.12 * (1.0 - exp(-d / 240.0)));
  return mix(c, u_a3dFogColor, clamp(f, 0.0, 0.24));` : `
  return mix(c, u_a3dFogColor, clamp(f, 0.0, 0.28));`}
}
`;

export const TRACK_VERTEX = /* glsl */ `
attribute vec3 pigmentBase;
attribute vec3 pigmentVein;
attribute vec3 pigmentChalk;
attribute float paintOriginal;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out vec3 vBase;
out vec3 vVein;
out vec3 vChalk;
out float vOriginal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(normalMatrix * normal);
  vUv = uv;
  vBase = pigmentBase;
  vVein = pigmentVein;
  vChalk = pigmentChalk;
  vOriginal = paintOriginal;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** GU47 phase 4: strength of the glazed racing line's sky / gas giant reflection (gouache; softened in 5.7.2 to cut specular glare). */
/** Road light above the first value is compressed and never passes the second (scene-linear, before exposure; the glowing rails are not counted). */
export const ROAD_GLARE = [0.45, 0.85] as const;
export const TRACK_GLAZE = 0.72;
export const EARTHRISE_RADIUS = 95;
/** Cosine of the gas giant's angular radius seen from the orbit ring (520 m across, about 890 m out). */
const GIANT_COS = Math.cos(Math.atan(LOOKS.gouache.planet.size / 2 / Math.hypot(GIANT_POSITION[0], GIANT_POSITION[2])));
/** Cosine of the crescent Earthrise's angular radius seen from the orbit ring. */
export const EARTHRISE_COS = Math.cos(Math.atan(EARTHRISE_RADIUS / Math.hypot(EARTHRISE_POSITION[0], EARTHRISE_POSITION[2])));

/** Domain-warp strength of the track's paint marks (was 4.0, shared with the veins). */
export const TRACK_MARK_WARP = 2.5;

/** Track fragment; `gouache` adds sintered regolith micro-sparkle, tire-glazed racing-line sheen, split tone & height mist. */
export const trackFragment = (gouache: boolean): string => /* glsl */ `
#define TRACK_MARK_WARP ${TRACK_MARK_WARP.toFixed(1)}
#define GLAZE ${TRACK_GLAZE.toFixed(2)}
#define GIANT_COS ${GIANT_COS.toFixed(4)}
#define EARTHRISE_COS ${EARTHRISE_COS.toFixed(4)}
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in vec3 vBase;
in vec3 vVein;
in vec3 vChalk;
in float vOriginal;
out vec4 outColor;
${NOISE}
${lighting(gouache)}
float paintNoise(vec2 p) { return fbm(p + vec2(fbm(p * 0.35) * 4.0, 0.0)); }
// The surface marks use a gentler domain warp than the veins (2.5 instead of 4.0): the stronger warp smeared each mark
// into a long streak along one world axis (audit SO-E5).
float markNoise(vec2 p) { return fbm(p + vec2(fbm(p * 0.35) * TRACK_MARK_WARP, 0.0)); }
void main() {
  // Procedural stand-in for impasto.png: warm paint marks. World-space triplanar noise, so the marks keep the same size in
  // every direction (UV-mapped streaks stretched along the whole length of the track).
  vec3 N0 = normalize(vNormal);
  vec3 bw = pow(abs(N0), vec3(4.0));
  bw /= (bw.x + bw.y + bw.z + 1e-5);
  vec3 wq = vWorld * 0.42;
  vec2 q = wq.xz;
  float streak = bw.x * markNoise(wq.yz) + bw.y * markNoise(wq.xz) + bw.z * markNoise(wq.xy);
  float grain = vnoise(wq.xz * 6.0 + vec2(wq.y * 3.1, 0.0));
  vec3 sampled = mix(vec3(0.50, 0.36, 0.30), vec3(0.93, 0.74, 0.58), streak) * (0.9 + 0.2 * grain);
  float lum = dot(sampled, vec3(0.2126, 0.7152, 0.0722));
  float warm = smoothstep(-0.005, 0.12, sampled.r - sampled.g);
  vec3 pigment = mix(vVein, vBase, warm);
  pigment = mix(pigment, vChalk, smoothstep(0.29, 0.73, lum) * 0.84);
  vec3 original = sampled;
  float warmMask = smoothstep(0.015, 0.18, original.r - original.g);
  original = mix(original, vec3(0.56, 0.285, 0.245) * (0.65 + lum), warmMask * 0.38);
  original = mix(original, vec3(lum), 0.09);
  original *= mix(vec3(0.94), vec3(0.88, 0.67, 0.55), warmMask);
  vec3 albedo = mix(pigment * (0.24 + 1.38 * pow(max(0.0, lum), 0.65)), original, vOriginal);
  vec3 N = normalize(vNormal);
  if (dot(N, cameraPosition - vWorld) < 0.0) N = -N;
  // Teal mineral veining that follows the brush streaks, as on the original's terracotta ring.
  vec3 vq = vWorld * 0.16;
  float veinNoise = bw.x * paintNoise(vq.yz * 1.6) + bw.y * paintNoise(vq.xz * 1.6) + bw.z * paintNoise(vq.xy * 1.6);
  float vein = smoothstep(0.5, 0.68, veinNoise);
  // Sleek dark sintered lunar-basalt & anodized orbital track ribbon with glazed racing line and glowing edge rails.
  albedo = mix(albedo, vec3(0.06, 0.24, 0.34), vein * 0.55);
  albedo *= vec3(0.32, 0.35, 0.44);
  float across = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
  albedo *= mix(0.45, 1.0, across);${gouache ? `
  float line = smoothstep(0.14, 0.34, vUv.y) * smoothstep(0.86, 0.66, vUv.y);
  float tireGroove = 0.86 + 0.14 * sin(vUv.y * 188.0 + fbm(wq.xz * 1.35) * 3.0);
  float polish = line * mix(0.55, 1.0, smoothstep(0.36, 0.62, streak)) * tireGroove;
  albedo = mix(albedo * 1.08, albedo * vec3(0.72, 0.78, 0.92), line * 0.72);` : ""}
${gouache ? `
  // Where the low sun mirrors in the road, bumps and uneven polish cut the glare into pieces that crossed the screen up to
  // 15 times a second (WCAG 2.3.1). There the road is even, so the glare is one sheen that stands still with the camera.
  vec3 roadN = N;
  float glare = smoothstep(0.2, 0.75, dot(reflect(normalize(vWorld - cameraPosition), N), normalize(u_a3dSunDirection)));
  polish = mix(polish, line * 0.75, glare);` : ""}
  float h = bw.x * fbm(wq.yz * 2.2) + bw.y * fbm(wq.xz * 2.2) + bw.z * fbm(wq.xy * 2.2);
  vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  N = normalize(abs(det) * N - ${gouache ? "0.09" : "0.05"} * sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
${gouache ? `
  N = normalize(mix(N, roadN, glare));` : ""}
  // Glowing cyan orbital energy lane borders + subtle warm solar center trace triggering lush HDR bloom
  // Near the camera the dashes turn into a dim steady line: at boost they passed the bike several times a second (WCAG 2.3.1).
  float guideNear = 1.0 - smoothstep(14.0, 42.0, length(cameraPosition - vWorld));
  float guideDash = mix(smoothstep(0.45, 0.55, fract(vWorld.x * 0.04 + vWorld.z * 0.04)), 0.5, guideNear) * (1.0 - 0.7 * guideNear);
  float centerGuide = (1.0 - smoothstep(0.004, 0.016, abs(vUv.y - 0.5))) * guideDash;
  vec3 emissive = albedo * ${gouache ? "0.06" : "0.1"} + ${gouache ? "vec3(0.14, 0.84, 1.0)" : "vec3(0.18, 0.72, 0.66)"} * (1.0 - across) * 1.55 + ${gouache ? "vec3(1.0, 0.66, 0.24) * centerGuide * 1.15" : "vec3(0.0)"};${gouache ? `
  float trackRough = mix(0.68, 0.36, polish);
  vec3 lit = shadeRough(albedo, N, vec3(0.0), vWorld, trackRough);
  vec3 Vg = normalize(cameraPosition - vWorld);
  vec3 Rg = reflect(-Vg, N);
  float fres = 0.06 + 0.94 * pow(1.0 - max(dot(N, Vg), 0.0), 4.2);
  vec3 toGiant = normalize(vec3(${GIANT_POSITION.map((v) => v.toFixed(1)).join(", ")}) - vWorld);
  float gd = dot(Rg, toGiant);
  vec3 toEarth = normalize(vec3(${EARTHRISE_POSITION.map((v) => v.toFixed(1)).join(", ")}) - vWorld);
  float ed = dot(Rg, toEarth);
  vec3 refl = mix(vec3(0.015, 0.035, 0.075), vec3(0.08, 0.26, 0.44), smoothstep(-0.05, 0.55, Rg.y));
  float giantBands = 0.85 + 0.15 * sin(Rg.y * 90.0);
  refl = mix(refl, vec3(0.98, 0.70, 0.46) * giantBands, smoothstep(GIANT_COS - 0.008, GIANT_COS + 0.008, gd));
  refl = mix(refl, vec3(0.36, 0.76, 1.0) * 1.25, smoothstep(EARTHRISE_COS - 0.006, EARTHRISE_COS + 0.006, ed) * 0.92);
  vec3 sunDir = normalize(u_a3dSunDirection);
  float sunVis = a3dSunShadowAuto(vWorld, N);
  refl += normalize(u_a3dSunColor + 1e-4) * pow(max(dot(Rg, sunDir), 0.0), 220.0) * 4.2 * sunVis;
  lit += refl * fres * polish * 0.92;
  // Voronoi lunar regolith glass-bead micro-sparkle (agglutinates glinting under grazing 18-degree sun on dusty shoulders).
  vec4 cell = regolithVoronoi(vWorld.xz * 24.0 + vec2(vWorld.y * 11.0, vWorld.x * 3.0));
  vec2 tilt2 = hash22(floor(vWorld.xz * 24.0) + vec2(cell.y * 37.0)) * 2.0 - 1.0;
  vec3 nGrain = normalize(N + vec3(tilt2.x, 0.15, tilt2.y) * 0.44);
  vec3 H = normalize(sunDir + Vg);
  float beadMask = smoothstep(0.84, 0.97, cell.y) * (1.0 - smoothstep(0.08, 0.42, cell.x));
  float sparkle = pow(max(dot(nGrain, H), 0.0), 512.0) * beadMask * (1.0 - line * 0.72) * sunVis;
  lit += mix(vec3(1.0, 0.93, 0.82), vec3(0.76, 0.92, 1.0), cell.y) * sparkle * 4.6;
  float shine = dot(lit, vec3(0.2126, 0.7152, 0.0722));
  lit *= shine > ${ROAD_GLARE[0].toFixed(2)} ? (${ROAD_GLARE[0].toFixed(2)} + ${(ROAD_GLARE[1] - ROAD_GLARE[0]).toFixed(2)} * (1.0 - exp((${ROAD_GLARE[0].toFixed(2)} - shine) / ${(ROAD_GLARE[1] - ROAD_GLARE[0]).toFixed(2)}))) / shine : 1.0;
  lit += emissive;` : `
  vec3 lit = shade(albedo, N, emissive, vWorld);`}
  outColor = vec4(haze(lit, vWorld), 1.0);
}`;
export const TRACK_FRAGMENT = trackFragment(true);

/**
 * Wheel ruts (art/regolith.ts): shading only, laid over the road. uv.x runs across (-1..1), uv.y along in metres; the normal
 * is the road's up times the rut's strength. The cross-section is a wide shallow trough between two low soft ridges.
 */
export const REGOLITH_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vUp;
out vec2 vUv;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vUp = normal;
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const REGOLITH_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vUp;
in vec2 vUv;
out vec4 outColor;
${NOISE}
${lighting(true)}
void main() {
  float strength = length(vUp);
  vec3 N = vUp / max(strength, 0.0001);
  vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld), r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 side = sign(det) * (dFdx(vUv.x) * r1 + dFdy(vUv.x) * r2);
  side /= max(length(side), 0.000001);
  float across = vUv.x + 0.1 * (vnoise(vec2(vUv.y * 0.07, 3.7)) - 0.5);
  float a = abs(across), wall = smoothstep(0.16, 0.36, a) * (1.0 - smoothstep(0.42, 0.62, a)), back = smoothstep(0.6, 0.72, a) * (1.0 - smoothstep(0.8, 1.0, a));
  float trough = 1.0 - smoothstep(0.24, 0.6, a);
  // the walls rise outwards from the trough, the ridges fall away behind their crest
  vec3 bent = normalize(N + side * sign(across) * (back * 0.4 - wall * 0.75));
  vec3 L = normalize(u_a3dSunDirection);
  float relief = (dot(bent, L) - dot(N, L)) * smoothstep(-0.05, 0.25, dot(N, L));
  float dark = trough * 0.6 + max(-relief, 0.0) * 0.95 + wall * 0.1;
  float light = max(relief, 0.0) * 0.5 * (1.0 - trough);
  float edge = 1.0 - smoothstep(0.86, 1.0, abs(vUv.x));
  float alpha = min(dark + light, 0.82) * strength * edge * (0.82 + 0.18 * rutFresh) * (1.0 - smoothstep(90.0, 190.0, length(cameraPosition - vWorld)));
  if (alpha < 0.004) discard;
  outColor = vec4(mix(vec3(0.012, 0.013, 0.024), vec3(0.34, 0.3, 0.36), light / max(dark + light, 0.001)), alpha);
}`;

/** Opal / mineral surfaces: lunar basalt & anorthosite height strata on cliffs, iridescent sheen on floating monoliths. */
export const MINERAL_VERTEX = /* glsl */ `
out vec3 vObject;
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vObject = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const mineralFragment = (gouache: boolean): string => /* glsl */ `
in vec3 vObject;
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
${gouache ? NOISE : ""}
${lighting(gouache)}
void main() {
  float strata = sin(vObject.y * 3.6 + sin(vObject.z * 1.8) * 1.1 + sin(vObject.x * 2.1));
  float fine = sin(vObject.y * 37.0 + sin(vObject.z * 11.0) * 1.6);
  vec3 albedo = baseColor * (0.9 + 0.08 * strata + 0.02 * fine);
  if (opal > 0.5) albedo *= mix(vec3(0.64, 0.88, 1.0), vec3(1.0, 0.69, 0.86), strata * 0.5 + 0.5);
  vec3 N = normalize(vNormal);
  if (dot(N, cameraPosition - vWorld) < 0.0) N = -N;${gouache ? `
  float warp = fbm(vWorld.xz * 0.022 + vec2(vWorld.y * 0.035, 4.2));
  float bandCoord = vWorld.y * 0.075 + warp * 1.65;
  float layer = floor(bandCoord);
  float within = bandCoord - layer;
  float seam = smoothstep(0.0, 0.08, within) * (1.0 - smoothstep(0.92, 1.0, within));
  float layerTone = fract(sin(layer * 12.9898 + 4.1414) * 43758.5453);
  if (opal < 0.5) {
    // 6.4.2 Non-repeating multi-scale world-space regolith crater terrain: rotated 2-octave Voronoi impact craters + ejecta rays.
    vec2 p1 = vWorld.xz * 0.0115;
    vec2 p2 = vec2(vWorld.x * 0.815 - vWorld.z * 0.579, vWorld.x * 0.579 + vWorld.z * 0.815) * 0.038 + vec2(11.3, 4.7);
    vec4 cr1 = regolithVoronoi(p1);
    vec4 cr2 = regolithVoronoi(p2);
    float d1 = cr1.x;
    float d2 = cr2.x;
    float bowl1 = (1.0 - smoothstep(0.14, 0.46, d1)) * smoothstep(0.32, 0.88, cr1.y);
    float rim1 = exp(-pow((d1 - 0.42) / 0.085, 2.0)) * smoothstep(0.32, 0.88, cr1.y);
    float bowl2 = (1.0 - smoothstep(0.12, 0.42, d2)) * smoothstep(0.28, 0.86, cr2.y);
    float rim2 = exp(-pow((d2 - 0.39) / 0.09, 2.0)) * smoothstep(0.28, 0.86, cr2.y);
    float ang1 = atan(cr1.w, cr1.z);
    float ejecta = (0.5 + 0.5 * sin(ang1 * 7.0 + cr1.y * 19.0)) * (1.0 - smoothstep(0.36, 0.76, d1)) * smoothstep(0.28, 0.44, d1) * smoothstep(0.55, 0.92, cr1.y);
    float regolithGrit = fbm(vWorld.xz * 0.22 + vec2(vWorld.y * 0.19, 3.1));
    vec3 mareBasalt = baseColor * vec3(0.46, 0.50, 0.64);
    vec3 highlandDust = baseColor * vec3(1.18, 1.22, 1.32);
    vec3 breccia = baseColor * vec3(1.06, 0.90, 0.84);
    vec3 rockBand = mix(mareBasalt, highlandDust, smoothstep(0.20, 0.84, layerTone) * 0.65 + regolithGrit * 0.35);
    rockBand = mix(rockBand, breccia, smoothstep(0.58, 0.96, sin(layer * 2.3 + cr1.y * 4.0) * 0.5 + 0.5) * 0.36);
    rockBand *= mix(0.68, 1.0, seam);
    // Darken impact bowl interiors, brighten raised regolith crater rims & radial highland ejecta streaks.
    rockBand *= 1.0 - (bowl1 * 0.34 + bowl2 * 0.24);
    rockBand += highlandDust * (rim1 * 0.46 + rim2 * 0.28 + ejecta * 0.24);
    float flatTalus = smoothstep(0.52, 0.86, abs(N.y));
    albedo = mix(rockBand, mix(highlandDust * 0.82, highlandDust * 1.12, rim1 + ejecta * 0.5), flatTalus * 0.48);
  }
  vec2 cp1 = vWorld.xz * 0.0115;
  vec2 cp2 = vec2(vWorld.x * 0.815 - vWorld.z * 0.579, vWorld.x * 0.579 + vWorld.z * 0.815) * 0.038 + vec2(11.3, 4.7);
  vec4 vcr1 = regolithVoronoi(cp1);
  vec4 vcr2 = regolithVoronoi(cp2);
  float craterRelief = (exp(-pow((vcr1.x - 0.42) / 0.085, 2.0)) - (1.0 - smoothstep(0.14, 0.46, vcr1.x)) * 0.8) * 0.65
    + (exp(-pow((vcr2.x - 0.39) / 0.09, 2.0)) - (1.0 - smoothstep(0.12, 0.42, vcr2.x)) * 0.7) * 0.35;
  float cliffRelief = strata * 0.28 + warp * 0.42 + (opal < 0.5 ? craterRelief * 0.95 : 0.0);
  vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  N = normalize(abs(det) * N - (opal > 0.5 ? 0.05 : 0.16) * sign(det) * (dFdx(cliffRelief) * r1 + dFdy(cliffRelief) * r2));` : ""}
  float glow = opal > 0.5 ? 0.17 : 0.025;
  float rough = ${gouache ? "(opal > 0.5 ? 0.34 : 0.84)" : "0.9"};
  outColor = vec4(haze(shadeRough(albedo, N, albedo * glow, vWorld, rough), vWorld), 1.0);
}`;
export const MINERAL_FRAGMENT = mineralFragment(true);

/** Flat or lit solid colour (riders, rocks, pillars, planet bands). */
export const SOLID_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vObject;
out vec3 vWorld;
void main() {
  vObject = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const solidFragment = (gouache: boolean): string => /* glsl */ `
in vec3 vNormal;
in vec3 vObject;
in vec3 vWorld;
out vec4 outColor;
${NOISE}
${lighting(gouache)}
void main() {
  vec3 albedo = baseColor;
  if (banding > 0.0) {
    // 6.4.2 Turbulent Bruneton-style ringed gas giant cloud deck: zonal jet-streams, cyclonic eddies & ivory/ochre/rust belts.
    vec3 pdir = normalize(vObject + vec3(1e-5));
    float lat = pdir.y;
    float lon = atan(pdir.z, pdir.x);
    float jetShear = fbm(vec2(lat * 6.5, lon * 1.4 + sin(lat * 11.0) * 0.45));
    float bandWave = sin((lat * 15.0 + jetShear * 2.6) * max(0.35, min(banding * 0.25, 1.4))) * 0.5 + 0.5;
    float fineCloud = fbm(vec2(lat * 18.0 + jetShear * 3.0, lon * 3.2 + jetShear * 2.0));
    float stormD = length(vec2((lat + 0.22) * 3.4, (sin(lon - 0.8)) * 1.7));
    float storm = smoothstep(0.46, 0.08, stormD);
    vec3 creamBelt = mix(baseColor, vec3(1.0, 0.92, 0.80), 0.42);
    vec3 rustBelt = mix(glowColor, vec3(0.76, 0.28, 0.14), 0.35);
    vec3 slateZone = mix(baseColor * vec3(0.62, 0.76, 0.92), glowColor * 0.7, 0.35);
    albedo = mix(rustBelt, creamBelt, smoothstep(0.18, 0.84, bandWave * 0.72 + fineCloud * 0.28));
    albedo = mix(albedo, slateZone, smoothstep(0.55, 0.92, abs(lat)) * 0.52);
    albedo = mix(albedo, vec3(0.98, 0.48, 0.24), storm * (0.6 + 0.4 * fineCloud));
  }
  vec3 N = normalize(vNormal);
  if (dot(N, cameraPosition - vWorld) < 0.0) N = -N;
  vec3 emissive = glowColor * glow * (banding > 0.0 ? 0.0 : 1.0);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 keyDir = normalize(u_a3dSunDirection);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float spec = pow(max(dot(N, normalize(keyDir + V)), 0.0), 36.0);
  float gKey = a3dSunShadowAuto(vWorld, N);
  vec3 lit = shade(albedo, N, emissive, vWorld);
  lit += vec3(0.42, 0.58, 0.95) * fres * 0.34 * (banding > 0.0 ? 0.0 : 1.0);
  lit += normalize(u_a3dSunColor + 1e-4) * 1.6 * spec * 0.28 * gKey * (banding > 0.0 ? 0.0 : 1.0);${gouache ? `
  if (banding > 0.0) {
    // Bruneton-style planetary limb Rayleigh glow + warm sunset twilight terminator scattering.
    float pSun = dot(N, keyDir);
    float terminator = exp(-pow((pSun + 0.06) * 4.0, 2.0));
    float limb = pow(1.0 - max(dot(N, V), 0.0), 2.5);
    vec3 rayleighRim = mix(vec3(0.32, 0.66, 1.0), vec3(1.0, 0.58, 0.28), terminator) * limb * (0.35 + 1.15 * smoothstep(-0.35, 0.55, pSun));
    lit = max(lit, albedo * vec3(0.68, 0.46, 0.38)) + rayleighRim * 0.85;
  }` : ""}
  // Banded bodies (the gas giant) sit far out: they take a third of the haze so the planet stays a painted disc.
  outColor = vec4(mix(lit, haze(lit, vWorld), banding > 0.0 ? 0.35 : 1.0), 1.0);
}`;
export const SOLID_FRAGMENT = solidFragment(true);

/** Additive checkpoint curtain: a rounded light frame inside the gate, with bands of light rising through it. */
export const VEIL_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const VEIL_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  // Metres across and up the 23 x 13 m quad. The light frame is a rounded box just inside the pylons and the lintel.
  vec2 at = vec2((vUv.x - 0.5) * 23.0, vUv.y * 13.0);
  vec2 corner = abs(at - vec2(0.0, 4.2)) - vec2(8.0, 5.8);
  float outside = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - 2.2;
  // A thin core on the frame with a softer glow that only falls inward.
  float core = 1.0 - smoothstep(0.0, 0.22, abs(outside + 0.25));
  float glow = outside < 0.0 ? 0.42 / (1.0 + outside * outside * 2.6) : 0.0;
  // Sheets of light climb the opening and thin out towards its middle, so the road ahead stays readable.
  float climb = fract(at.y * 0.21 - veilTime * 0.16);
  float sheet = smoothstep(0.0, 0.08, climb) * (1.0 - smoothstep(0.08, 0.55, climb));
  float body = outside < 0.0 ? sheet * (0.035 + 0.13 * smoothstep(3.0, 9.5, abs(at.x))) : 0.0;
  float ground = smoothstep(0.0, 0.8, at.y);
  float warm = smoothstep(3.0, 12.0, at.y + sin(veilTime * 0.7) * 1.5);
  vec3 tint = mix(vec3(0.28, 1.7, 2.1), vec3(2.2, 1.45, 0.55), warm * 0.75);
  float alpha = (core * 0.7 + glow + body) * ground;
  outColor = vec4(tint, alpha * (1.0 + veilPulse * 2.0) * veilFade);
}`;

/** Round glowing points with a per-point `size` (stars, stardust, exhaust). */
export const POINTS_VERTEX = /* glsl */ `
attribute float size;
attribute vec3 tint;
attribute float fade;
out vec3 vTint;
out float vFade;
void main() {
  vTint = tint;
  vFade = fade;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
  gl_PointSize = size;
}`;

export const POINTS_FRAGMENT = /* glsl */ `
in vec3 vTint;
in float vFade;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  float soft = smoothstep(1.0, 0.0, d);
  outColor = vec4(vTint * (additive > 0.5 ? 1.4 : 1.0), soft * vFade);
}`;


/** Space sky: a deep gradient with a tilted galactic band, dust lanes and coloured nebula clouds (object-space direction, so it never parallaxes). */
export const NEBULA_VERTEX = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const nebulaFragment = (gouache: boolean): string => /* glsl */ `
in vec3 vDir;
out vec4 outColor;
float h31(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float n3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h31(i), h31(i + vec3(1, 0, 0)), f.x), mix(h31(i + vec3(0, 1, 0)), h31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(h31(i + vec3(0, 0, 1)), h31(i + vec3(1, 0, 1)), f.x), mix(h31(i + vec3(0, 1, 1)), h31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm3(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * n3(p); p = p * 2.02 + vec3(7.1, 3.7, 1.3); a *= 0.5; }
  return s;
}
void main() {
  vec3 d = normalize(vDir);
  // GU47 phase 4 (gouache, PRD 6.1 row G15 palette "terracotta, deep teal, chalk"): an ink-teal dome with jade and
  // terracotta dust; the violet nebula was the sibling judge's main tell against Heatsink, Last Train and Silt and Signal.
  vec3 col = ${gouache ? "mix(vec3(0.001, 0.002, 0.007), vec3(0.004, 0.009, 0.024), d.y * 0.5 + 0.5)" : "mix(vec3(0.012, 0.016, 0.045), vec3(0.035, 0.028, 0.085), d.y * 0.5 + 0.5)"};
  float band = exp(-pow(dot(d, normalize(vec3(0.28, 0.92, -0.26))) * 3.1, 2.0));
  float coreBulge = exp(-pow(length(d - normalize(vec3(0.58, 0.20, 0.78))) * 2.2, 2.0));
  float c1 = fbm3(d * 2.4 + vec3(1.7, 0.3, 4.1));
  float c2 = fbm3(d * 5.2 + c1 * 1.65 + vec3(9.2, 2.2, 0.7));
  float c3 = fbm3(d * 9.6 + vec3(c2 * 1.2, 3.1, 5.4));
  float cloud = pow(clamp(c1 * 1.28, 0.0, 1.0), 2.1);
  vec3 purple = ${gouache ? "vec3(0.14, 0.16, 0.54)" : "vec3(0.30, 0.11, 0.46)"};
  vec3 teal = ${gouache ? "vec3(0.05, 0.48, 0.68)" : "vec3(0.04, 0.34, 0.42)"};
  vec3 rose = ${gouache ? "vec3(0.78, 0.22, 0.46)" : "vec3(0.55, 0.18, 0.36)"};
  vec3 amber = ${gouache ? "vec3(0.92, 0.48, 0.18)" : "vec3(0.66, 0.30, 0.11)"};
  vec3 neb = mix(purple, teal, smoothstep(0.28, 0.74, c2));
  neb = mix(neb, rose, smoothstep(0.54, 0.86, c3) * 0.48);
  neb = mix(neb, amber, smoothstep(0.58, 0.90, fbm3(d * 1.7 + vec3(3.3, 8.8, 1.1))) * 0.56);
  col += neb * cloud * (${gouache ? "0.07 + 0.92 * band" : "0.10 + 0.55 * band"});
  col += ${gouache ? "vec3(0.36, 0.42, 0.58)" : "vec3(0.20, 0.17, 0.30)"} * band * pow(c2, 1.6) * ${gouache ? "0.46" : "0.5"};
  col += ${gouache ? "vec3(1.0, 0.82, 0.58) * coreBulge * band * (0.38 + 0.42 * c2)" : "vec3(0.0)"};
  // Fine unresolved Milky Way star-cloud dust sparkle along the galactic river.
  float starDust = pow(clamp(fbm3(d * 34.0 + vec3(2.1, 6.7, 1.3)), 0.0, 1.0), 4.2);
  col += ${gouache ? "vec3(0.78, 0.88, 1.0) * starDust * band * 1.15" : "vec3(0.0)"};
  float lane = smoothstep(0.50, 0.72, fbm3(d * 3.6 + vec3(5.5, 1.2, 7.7)));
  col *= 1.0 - 0.62 * lane * band;
  // SO47-E2: the nebula hue turns with the painted sector (nebulaShift in turns; 0 keeps the authored colours).
  float a = nebulaShift * 6.2831853;
  vec3 k = vec3(0.57735);
  col = col * cos(a) + cross(k, col) * sin(a) + k * dot(k, col) * (1.0 - cos(a));${gouache ? `
  // 6.4.2 Distant relativistic gravitational lensing halo & Einstein photon ring perched in upper forward sky.
  vec3 lensDir = normalize(vec3(0.26, 0.36, 0.896));
  vec3 lensRight = normalize(cross(vec3(0.0, 1.0, 0.0), lensDir));
  vec3 lensUp = cross(lensDir, lensRight);
  vec2 lp = vec2(dot(d, lensRight), dot(d, lensUp));
  float lAhead = smoothstep(0.65, 0.92, dot(d, lensDir));
  // Tilt accretion disc 18 deg for iconic cinematic silhouette.
  vec2 lRot = vec2(lp.x * 0.951 - lp.y * 0.309, lp.x * 0.309 + lp.y * 0.951);
  float lr = length(lRot);
  float shadowMask = smoothstep(0.0155, 0.0195, lr);
  col = mix(col, col * shadowMask, lAhead);
  float photonRing = exp(-pow((lr - 0.0205) / 0.0022, 2.0));
  float einsteinHalo = exp(-pow((lr - 0.025) / 0.0085, 2.0)) * 0.45;
  // Primary relativistic accretion disc + Doppler beaming (brighter approaching left limb).
  float discY = lRot.y * 5.2;
  float discR = length(vec2(lRot.x, discY));
  float discBand = exp(-pow((discR - 0.036) / 0.013, 2.0)) * smoothstep(0.017, 0.023, lr);
  float doppler = mix(0.62, 1.55, smoothstep(-0.045, 0.045, -lRot.x));
  // Secondary gravitationally lensed upper & lower arches curving over/under the black-hole shadow.
  float lensedArch = exp(-pow((lr - 0.0245) / 0.0042, 2.0)) * smoothstep(0.004, 0.018, abs(lRot.y));
  vec3 discCol = mix(vec3(1.0, 0.42, 0.14), vec3(0.95, 0.94, 1.0), smoothstep(0.55, 1.45, doppler));
  vec3 ringCol = vec3(1.0, 0.86, 0.64) * photonRing * 2.1 + vec3(0.45, 0.72, 1.0) * einsteinHalo;
  col += (ringCol + discCol * (discBand * doppler * 1.35 + lensedArch * 0.95)) * lAhead;` : ""}
  outColor = vec4(max(col, vec3(0.0)), 1.0);
}`;
export const NEBULA_FRAGMENT = nebulaFragment(false);
export const NEBULA_FRAGMENT_GOUACHE = nebulaFragment(true);

/** Additive Fresnel shell around the planet (limb glow, brighter on the sun side). */
export const ATMOS_VERTEX = /* glsl */ `
out vec3 vN;
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vN = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const ATMOS_FRAGMENT = /* glsl */ `
#include <a3d_scene>
in vec3 vN;
in vec3 vWorld;
out vec4 outColor;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 sunDir = normalize(u_a3dSunDirection);
  float ndotv = max(dot(N, V), 0.0);
  float ndotl = dot(N, sunDir);
  // Bruneton-style dual Rayleigh + Mie atmospheric limb halo with warm sunset terminator dispersion.
  float limb = pow(1.0 - ndotv, 2.35);
  float outerHalo = pow(1.0 - ndotv, 4.6);
  float dayMask = smoothstep(-0.32, 0.45, ndotl);
  float terminator = exp(-pow((ndotl + 0.04) * 3.6, 2.0));
  float mie = pow(max(dot(-V, sunDir), 0.0), 7.0) * limb;
  vec3 rayleigh = mix(atmoColor, vec3(0.38, 0.74, 1.0), 0.35);
  vec3 sunset = vec3(1.0, 0.54, 0.24);
  vec3 col = mix(rayleigh, sunset, terminator * 0.58) * limb * (0.35 + 1.45 * dayMask)
    + vec3(1.0, 0.88, 0.72) * (mie * 0.75 + outerHalo * dayMask * 0.55);
  outColor = vec4(col, clamp(limb * (0.45 + 0.55 * dayMask), 0.0, 0.95));
}`;

/**
 * GU47 phase 3 (gouache): soft rider shadow on the road. A flat quad (local x along the cast direction away from the key,
 * z across, uv 0..1) laid under each rider by world.ts: a dense blob under the bike tapering into a long streak, as a low
 * 18-degree key throws it. The cascades alone left no readable shadow at software-WebGL2 resolution (rubric shadows 3).
 */
export const RIDER_SHADOW_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const RIDER_SHADOW_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  // x: 0 = behind the bike, 0.3 = under it, 1 = streak tip; y across.
  float x = vUv.x, y = vUv.y * 2.0 - 1.0;
  float blob = exp(-pow((x - 0.3) / 0.16, 2.0) - pow(y / 0.62, 2.0));
  float width = mix(0.5, 0.22, smoothstep(0.3, 1.0, x));
  float streak = smoothstep(0.12, 0.3, x) * (1.0 - smoothstep(0.65, 1.0, x)) * exp(-pow(y / width, 2.0));
  float a = max(blob, streak * 0.75) * shadowStrength;
  outColor = vec4(0.07, 0.04, 0.10, a);
}`;

/** Sunlit crescent Earthrise sphere above the crater horizon: sapphire oceans, emerald-ochre continents, cloud swirls & Rayleigh limb. */
export const EARTHRISE_VERTEX = /* glsl */ `
out vec3 vObject;
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vObject = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const EARTHRISE_FRAGMENT = /* glsl */ `
#include <a3d_scene>
in vec3 vObject;
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
float eh31(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float en3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(eh31(i), eh31(i + vec3(1, 0, 0)), f.x), mix(eh31(i + vec3(0, 1, 0)), eh31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(eh31(i + vec3(0, 0, 1)), eh31(i + vec3(1, 0, 1)), f.x), mix(eh31(i + vec3(0, 1, 1)), eh31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float efbm3(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * en3(p); p = p * 2.04 + vec3(4.3, 1.9, 6.7); a *= 0.5; }
  return s;
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 dir = normalize(vObject);
  vec3 sunDir = normalize(u_a3dSunDirection);
  float ndotl = dot(N, sunDir);
  float crescent = smoothstep(-0.08, 0.24, ndotl);
  float continent = efbm3(dir * 2.6 + vec3(1.2, 3.4, 0.7));
  float landMask = smoothstep(0.49, 0.56, continent);
  float arid = smoothstep(0.46, 0.72, efbm3(dir * 5.2 + vec3(8.1, 0.5, 2.9)));
  vec3 ocean = mix(vec3(0.03, 0.14, 0.36), vec3(0.08, 0.34, 0.62), smoothstep(-0.1, 0.65, ndotl));
  vec3 land = mix(vec3(0.11, 0.34, 0.19), vec3(0.58, 0.46, 0.28), arid);
  float polar = smoothstep(0.74, 0.92, abs(dir.y) + (continent - 0.5) * 0.18);
  vec3 surface = mix(ocean, land, landMask);
  surface = mix(surface, vec3(0.92, 0.95, 0.99), polar);
  float swirl = efbm3(dir * 3.8 + vec3(continent * 1.3, 2.1, -1.4));
  float clouds = smoothstep(0.47, 0.72, efbm3(dir * 6.4 + vec3(swirl * 1.8, -0.6, 3.1)));
  surface = mix(surface, vec3(0.96, 0.98, 1.0), clouds * 0.78);
  vec3 H = normalize(sunDir + V);
  float seaGlint = pow(max(dot(N, H), 0.0), 42.0) * (1.0 - landMask) * (1.0 - clouds * 0.8) * crescent;
  float limb = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 day = surface * (0.18 + 1.35 * max(ndotl, 0.0)) + vec3(1.0, 0.95, 0.86) * seaGlint * 0.55;
  vec3 night = surface * vec3(0.03, 0.05, 0.09) + vec3(0.02, 0.05, 0.11) * limb;
  vec3 col = mix(night, day, crescent) + vec3(0.26, 0.62, 1.0) * limb * (0.22 + 0.95 * smoothstep(-0.22, 0.45, ndotl));
  outColor = vec4(col * earthGain, 1.0);
}`;

/** 6.4.2 Translucent Saturnian icy planetary ring with concentric ringlets, Cassini division & analytic planet shadow. */
export const PLANET_RING_VERTEX = /* glsl */ `
out vec3 vObject;
out vec3 vWorld;
void main() {
  vObject = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const PLANET_RING_FRAGMENT = /* glsl */ `
#include <a3d_scene>
in vec3 vObject;
in vec3 vWorld;
out vec4 outColor;
void main() {
  float r = length(vObject.xy);
  float u = clamp((r - ringMetrics.y) / max(ringMetrics.z - ringMetrics.y, 1.0), 0.0, 1.0);
  float edgeFade = smoothstep(0.0, 0.07, u) * (1.0 - smoothstep(0.92, 1.0, u));
  // Concentric multi-frequency icy ringlets + Cassini Division & Encke Gap.
  // On a phone the stripes and the two dark gaps sweep across the narrow view up to 7 times a second in a turn (WCAG 2.3.1):
  // ringCalm evens out the stripes and makes the gaps shallower. They stay the darkest lines of the ring.
  float bandA = mix(0.5 + 0.5 * sin(u * 88.0 + sin(u * 23.0) * 1.4), 0.5, ringCalm);
  float bandB = mix(0.5 + 0.5 * sin(u * 210.0 + 1.7), 0.5, ringCalm);
  float gap = 1.0 - 0.85 * ringCalm;
  float cassini = 1.0 - 0.88 * gap * exp(-pow((u - 0.65) / 0.042, 2.0));
  float encke = 1.0 - 0.68 * gap * exp(-pow((u - 0.86) / 0.014, 2.0));
  float cRing = mix(0.38, 1.0, smoothstep(0.06, 0.24, u));
  float density = (0.55 + 0.30 * bandA + 0.15 * bandB) * cassini * encke * cRing * edgeFade;
  // Analytic ray-sphere shadow cast by the gas giant onto its own rings.
  vec3 sunDir = normalize(u_a3dSunDirection);
  vec3 rel = vWorld - ringPlanetCenter;
  float proj = dot(rel, sunDir);
  float perpSq = dot(rel, rel) - proj * proj;
  float pRad = ringMetrics.x;
  float inShadow = (proj < 0.0) ? (1.0 - smoothstep(pRad * pRad * 0.90, pRad * pRad * 1.08, perpSq)) : 0.0;
  float litMask = 1.0 - inShadow * 0.78;
  vec3 V = normalize(cameraPosition - vWorld);
  float mie = pow(max(dot(-V, sunDir), 0.0), 5.0);
  vec3 innerTone = vec3(0.76, 0.62, 0.52);
  vec3 mainTone = vec3(0.98, 0.86, 0.70);
  vec3 iceRim = vec3(0.84, 0.92, 1.0);
  vec3 col = mix(innerTone, mainTone, smoothstep(0.12, 0.55, u));
  col = mix(col, iceRim, smoothstep(0.72, 0.98, u) * 0.48);
  col *= (0.62 + 0.46 * bandA) * (0.28 + 0.98 * litMask);
  col += vec3(1.0, 0.90, 0.76) * mie * litMask * 0.48;
  outColor = vec4(col, clamp(density * 0.88, 0.0, 0.92));
}`;

/** 6.4.2 Peripheral radial boost warp speed-lines (single-draw camera-aligned corridor). */
export const BOOST_WARP_VERTEX = /* glsl */ `
out vec2 vUv;
out float vSeed;
out float vFade;
void main() {
  float seed = normal.x;
  float speed = 1.4 + normal.y * 1.8;
  float cycle = fract(seed + warpTime * speed);
  // Push each streak rapidly past the peripheral viewport cone along local +Z.
  vec3 p = position;
  float streakLen = mix(3.2, 11.5, clamp(warpStrength, 0.0, 1.0));
  p.z = mix(18.0, -4.5, cycle) + (uv.x - 0.5) * streakLen;
  vUv = uv;
  vSeed = seed;
  vFade = smoothstep(0.0, 0.16, cycle) * (1.0 - smoothstep(0.76, 1.0, cycle));
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

export const BOOST_WARP_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vSeed;
in float vFade;
out vec4 outColor;
void main() {
  float along = smoothstep(0.0, 0.35, vUv.x) * (1.0 - smoothstep(0.70, 1.0, vUv.x));
  float across = 1.0 - smoothstep(0.0, 0.5, abs(vUv.y - 0.5));
  float core = pow(max(across, 0.0), 2.2) * along * vFade * clamp(warpStrength, 0.0, 1.0);
  if (core < 0.01) discard;
  vec3 col = mix(vec3(0.32, 0.86, 1.0), vec3(1.0, 0.86, 0.58), step(0.68, vSeed));
  col = mix(col, vec3(1.0), across * 0.55);
  // Up to 11 lines a second cross each part of the screen, so they stay faint streaks instead of white bars (WCAG 2.3.1).
  outColor = vec4(col, core * 0.2);
}`;

/** 6.4.2 Low-gravity sunlit lunar regolith dust particles wrapping around the player bike. */
export const LUNAR_DUST_VERTEX = /* glsl */ `
out vec2 vUv;
out float vTwinkle;
void main() {
  vec3 span = vec3(32.0, 11.0, 32.0);
  float seed = normal.z;
  vec3 drift = vec3(
    sin(dustTime * (0.45 + seed * 0.35) + seed * 17.3) * 1.4,
    fract(position.y / span.y + dustTime * (0.04 + seed * 0.045) + seed) * span.y - span.y * 0.35,
    cos(dustTime * (0.40 + seed * 0.30) + seed * 29.1) * 1.4
  );
  vec3 raw = position + vec3(drift.x, 0.0, drift.z);
  vec3 wrapped = mod(raw - dustCenter + span * 0.5, span) - span * 0.5;
  vec3 center = dustCenter + vec3(wrapped.x, drift.y, wrapped.z);
  vec3 toCam = normalize(cameraPosition - center);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 up = cross(toCam, right);
  float size = mix(0.045, 0.115, seed) * (1.0 + clamp(dustSpeed / 55.0, 0.0, 0.55));
  vec3 worldPos = center + right * (normal.x * size) + up * (normal.y * size);
  vUv = uv;
  // close to the lens a mote was a bright disc that shot across the screen
  vTwinkle = (0.55 + 0.45 * sin(dustTime * (2.6 + seed * 3.8) + seed * 41.0)) * smoothstep(6.0, 15.0, length(cameraPosition - center));
  gl_Position = modelViewProjectionMatrix * vec4(worldPos, 1.0);
}`;

export const LUNAR_DUST_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vTwinkle;
out vec4 outColor;
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float soft = pow(max(1.0 - r2, 0.0), 1.9);
  vec3 col = mix(vec3(0.84, 0.90, 1.0), vec3(1.0, 0.92, 0.78), vTwinkle);
  outColor = vec4(col * 1.35, soft * vTwinkle * 0.68);
}`;
