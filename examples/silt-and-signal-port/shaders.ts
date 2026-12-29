/**
 * GLSL 300 es for Duneglide's `material.custom` surfaces (paired 1:1 with `shaders-wgsl.ts`).
 *
 * SKY_INK_FRAGMENT paints the vast amber desert sunset & seven-hour atmospheric sky dome;
 * DUNE_SAND_FRAGMENT renders wind-rippled aeolian sand with glancing-angle golden mica sparkle;
 * STRATA_CLIFF_FRAGMENT renders height-banded sedimentary canyon cliffs; WATER and RING drive
 * the oasis canal baseline and additive signal rings. Uniforms use `siltTime` to avoid colliding
 * with Aura3D's built-in `u_time`.
 */

export const SKY_VERTEX = /* glsl */ `
out vec3 skyDirection;
void main() {
  skyDirection = position;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SKY_FRAGMENT = /* glsl */ `
in vec3 skyDirection;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), f.x), f.y);
}
void main() {
  vec3 dir = normalize(skyDirection);
  float h = smoothstep(-0.12, 0.62, dir.y);
  vec3 day = mix(skyBottom, skyTop, h);
  vec2 cp = dir.xz / max(0.18, dir.y + 0.25) * 1.6;
  float cl = noise(cp * 1.2) * 0.6 + noise(cp * 2.7 + 7.0) * 0.4;
  float dayCloud = smoothstep(0.5, 0.8, cl) * smoothstep(0.02, 0.2, dir.y) * (1.0 - smoothstep(0.55, 0.95, dir.y));
  day = mix(day, mix(vec3(1.0, 0.84, 0.7), skyBottom * 1.15, 0.3), dayCloud * 0.7);
  vec3 dark = mix(vec3(0.013, 0.029, 0.059), vec3(0.002, 0.005, 0.019), h);
  vec2 p = vec2(atan(dir.x, dir.z), asin(dir.y));
  float band = exp(-pow((p.y - 0.16 - sin(p.x * 2.0) * 0.10) * 9.0, 2.0));
  float cloud = noise(dir.xz * 18.0 + dir.y * 7.0) * 0.6 + noise(dir.xz * 43.0 + dir.y * 19.0) * 0.3;
  dark += mix(vec3(0.008, 0.026, 0.085), vec3(0.018, 0.115, 0.096), cloud) * band * 0.65;
  vec2 starP = p * 800.0;
  float sparkle = pow(max(0.0, 1.0 - length(fract(starP) - 0.5) * 2.0), 12.0) * step(0.996, hash(floor(starP)));
  dark += vec3(0.24, 0.36, 0.42) * sparkle * smoothstep(0.04, 0.3, dir.y);
  outColor = vec4(mix(day, dark, skyNight), 1.0);
}`;

/**
 * Vast amber desert sunset & seven-hour poster dome (default inked look; `?look=original` keeps SKY_FRAGMENT).
 * Multi-band atmospheric horizon scattering, Mie solar aureole + crisp sun/moon disc on `sunDir`, wind-sheared
 * cirrus strokes, warm desert dust haze, storm slate deck (`skyStorm`) and night stars (`skyStars`).
 */
export const SKY_INK_FRAGMENT = /* glsl */ `
in vec3 skyDirection;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), f.x), f.y);
}
void main() {
  vec3 dir = normalize(skyDirection);
  vec3 sd = normalize(sunDir);
  float h = smoothstep(-0.08, 0.72, dir.y);
  // Gouache paper-grain dither smooths the upper-dome zenith transition (eliminates circular color-step seam).
  float grain = (noise(dir.xz * 24.0 + vec2(dir.y * 19.0, 4.3)) - 0.5) * 0.045;
  float ySmooth = clamp(dir.y + grain * (0.4 + 0.6 * smoothstep(0.1, 0.7, dir.y)), -0.2, 1.0);
  vec3 midBand = mix(skyBottom * vec3(1.08, 0.94, 0.82), skyTop, 0.44);
  vec3 c = mix(mix(skyBottom, midBand, smoothstep(-0.08, 0.30, ySmooth)), skyTop, smoothstep(0.14, 0.88, ySmooth));
  c += (hash(floor(gl_FragCoord.xy)) - 0.5) * (1.5 / 255.0);
  float cosA = dot(dir, sd);
  // Mie forward-scattering golden aureole + broad sunset horizon airlight
  float mie = pow(max(0.0, cosA), 7.0) * exp(-max(0.0, dir.y) * 5.2) * skyGlow * 0.42;
  float glow = pow(max(0.0, cosA), 26.0) * skyGlow + pow(max(0.0, cosA), 4.0) * skyGlow * 0.22 * (1.0 - h) + mie;
  c += sunColor * glow * (1.0 - skyStorm * 0.85);
  float disc = smoothstep(cos(sunSize * 1.1), cos(sunSize * 0.96), cosA);
  c = mix(c, sunColor * 2.65, disc * (1.0 - skyStorm));
  // wind-sheared desert cirrus bands tinted by the solar horizon
  vec2 p = vec2(atan(dir.x, dir.z), dir.y);
  float n = noise(vec2(p.x * 9.0, p.y * 3.0) + 3.1) * 0.68 + noise(vec2(p.x * 21.0 - 1.7, p.y * 7.5)) * 0.32;
  float band1 = exp(-pow((p.y - 0.22 - sin(p.x * 1.5) * 0.04) * 36.0, 2.0));
  float band2 = exp(-pow((p.y - 0.37 - sin(p.x * 2.3 + 1.7) * 0.05) * 50.0, 2.0));
  float band3 = exp(-pow((p.y - 0.13 - cos(p.x * 1.9 - 0.8) * 0.03) * 44.0, 2.0)) * 0.55;
  float cirrus = (band1 + band2 * 0.72 + band3) * smoothstep(0.34, 0.72, n) * skyCirrus;
  c = mix(c, mix(skyBottom, sunColor, 0.52) * 1.12, clamp(cirrus, 0.0, 1.0) * 0.78);
  // shimmering desert horizon dust veil
  float dust = exp(-pow(dir.y * 9.5, 2.0)) * (0.72 + 0.28 * noise(vec2(p.x * 14.0, dir.y * 6.0))) * skyDust;
  c = mix(c, mix(skyBottom, sunColor, 0.22) * vec3(1.08, 0.98, 0.86), clamp(dust, 0.0, 1.0) * 0.66);
  // storm cover: slate deck lifting into a luminous horizon gap
  float deck = noise(dir.xz / max(0.15, dir.y + 0.3) * 2.2) * 0.6 + noise(dir.xz / max(0.15, dir.y + 0.3) * 5.1) * 0.4;
  c = mix(c, mix(skyTop, skyBottom, 0.2) * (0.62 + 0.45 * deck), skyStorm * smoothstep(0.03, 0.42, dir.y) * 0.85);
  // crisp night starfield
  vec2 starP = vec2(atan(dir.x, dir.z), asin(dir.y)) * 800.0;
  float sparkle = pow(max(0.0, 1.0 - length(fract(starP) - 0.5) * 2.0), 12.0) * step(0.996, hash(floor(starP)));
  c += vec3(0.55, 0.62, 0.78) * sparkle * smoothstep(0.04, 0.3, dir.y) * skyStars;
  c += vec3(0.82, 0.86, 1.0) * skyFlash * (0.35 + 0.65 * smoothstep(-0.05, 0.45, dir.y));
  outColor = vec4(c, 1.0);
}`;

const NOISE = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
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
`;

/** The road follows x = 82 + sin(z * 0.006) * 8; generated chapters run their canal 62 m west of it (`canalShift`). */
const ROAD = /* glsl */ `
float roadX(float z) { return 82.0 + sin(z * 0.006) * 8.0; }
`;

export const WATER_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const WATER_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
${NOISE}
${ROAD}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float voronoiEdge(vec2 p, float t) {
  vec2 base = floor(p);
  vec2 cell = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 rnd = hash22(base + g);
      vec2 pt = g + 0.5 + 0.36 * sin(t * 0.85 + 6.2831853 * rnd);
      float dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
float jacobianCaustic(vec2 p, float t) {
  vec2 p1 = p * 1.15 + vec2(t * 0.32, -t * 0.24);
  vec2 p2 = p * 1.72 + vec2(-t * 0.27, t * 0.36);
  vec2 p3 = vec2(p.x * 0.82 - p.y * 0.57, p.x * 0.57 + p.y * 0.82) * 2.25 + vec2(t * 0.41, t * 0.19);
  float s1 = sin(p1.x + cos(p1.y * 0.92));
  float c1 = cos(p1.x + cos(p1.y * 0.92));
  float s2 = sin(p2.y - cos(p2.x * 1.07));
  float c2 = cos(p2.y - cos(p2.x * 1.07));
  float s3 = sin(p3.x * 0.9 + p3.y * 0.85);
  float divX = -0.34 * s1 - 0.24 * c2 * 0.7 - 0.18 * s3;
  float divZ = -0.32 * s2 - 0.22 * c1 * 0.65 - 0.18 * s3;
  float crossXZ = 0.20 * (c1 * s2 - s1 * c2);
  float detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  float focus = clamp(1.0 / detJ - 0.72, 0.0, 2.1);
  float web = 1.0 - smoothstep(0.02, 0.20, voronoiEdge(p * 0.92 + vec2(c1, s2) * 0.18, t * 0.9));
  return focus * (0.45 + 0.85 * web);
}
void main() {
  // Uniform control flow: screen-footprint derivative LOD evaluated before any branch.
  vec2 pxStep = abs(dFdx(vWorld.xz)) + abs(dFdy(vWorld.xz));
  float pxFoot = max(length(pxStep), 1e-4);

  // Exact analytic desert oasis canal depth profile (0 m at wetted bank -> ~2.85 m navigation trough).
  float d = abs(vWorld.x - (roadX(vWorld.z) - canalShift));
  float edgeT = clamp(d / max(canalHalf, 1.0), 0.0, 1.0);
  float bedUndulate = 0.86 + 0.28 * vnoise(vWorld.xz * 0.055);
  float depth = max(0.02, 2.85 * max(0.0, 1.0 - pow(edgeT, 3.0)) * bedUndulate);

  // 6-octave directional spectral wave slopes with Nyquist screen-footprint LOD (zero horizon moire).
  vec2 xz = vec2(vWorld.x, vWorld.z + siltTime * 1.15);
  vec2 slope = vec2(0.0);
  float filteredVar = 0.0;
  float angle = 0.38;
  float freq = 0.42;
  float amp = 0.095;
  float spd = 1.05;
  for (int i = 0; i < 6; i++) {
    vec2 dir = vec2(sin(angle), cos(angle));
    float lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    float ph = dot(dir, xz) * freq - siltTime * spd;
    float w = exp(sin(ph) - 1.0);
    float kAmp = freq * amp;
    slope += dir * (w * cos(ph) * kAmp * lod);
    filteredVar += (1.0 - lod) * kAmp * kAmp;
    angle += 1.09;
    freq *= 1.56;
    amp *= 0.62;
    spd *= 1.16;
  }
  // Gentle cross-current ripple modulation near banks.
  vec2 flow = vec2(vWorld.x * 0.12, vWorld.z * 0.05 + siltTime * 0.35);
  float ripple = fbm(flow * 3.0) * 0.6 + fbm(flow * 9.0 + 3.7) * 0.4;
  float calmEdge = 1.0 - smoothstep(canalHalf - 3.5, canalHalf, d) * 0.45;
  vec3 N = normalize(vec3(-slope.x * calmEdge, 1.0, -slope.y * calmEdge));

  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  float ndv = max(dot(N, V), 0.001);
  // Dielectric water Schlick Fresnel (IOR 1.333 -> F0 = 0.02).
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  // Sierra measured two-way Beer-Lambert clear-water absorption (red absorbs ~5x faster than green, ~6.8x blue).
  vec3 SIGMA = vec3(0.298, 0.058, 0.044);
  float cosView = max(V.y, 0.08);
  float sinT2 = (1.0 - cosView * cosView) / 1.776889;
  float cosT = sqrt(max(1.0 - sinT2, 0.08));
  float pathUp = depth / cosT;
  float pathDown = depth / max(L.y, 0.18);
  vec3 T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  vec3 T_view = exp(-SIGMA * pathUp);

  // Refracted golden-sandstone / oasis silt seabed + Jacobian shallow-water caustics.
  vec2 bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.22)) + N.xz * (depth * 0.34);
  float bedGrain = fbm(bedXZ * 0.22);
  float bedPebble = vnoise(bedXZ * 1.15);
  vec3 sandBed = mix(vec3(0.42, 0.31, 0.18), vec3(0.68, 0.54, 0.34), bedGrain * 0.72 + bedPebble * 0.28);
  // Harmonize bed brightness with chapter lighting (night/dusk chapters dim smoothly with sun elevation).
  float sunElev = max(L.y, 0.06);
  float causticLod = smoothstep(0.65, 0.12, pxFoot * 0.42);
  float causticMask = smoothstep(0.04, 0.34, depth) * exp(-depth * 0.52) * causticLod;
  float caustic = jacobianCaustic(bedXZ * 0.44, siltTime * 1.1) * causticMask;
  vec3 bedLit = sandBed * (mix(vec3(0.22, 0.26, 0.30), inkSky, inkLook) * 0.36 + sunColor * (0.68 * sunElev + caustic * 0.95));

  // Water-column volume scattering: turquoise-emerald oasis tint blended with chapter waterColor.
  vec3 scatterBase = mix(waterColor * 0.68, vec3(0.032, 0.25, 0.27), 0.46);
  vec3 scatterLit = scatterBase * (0.28 + 0.72 * sunElev) * mix(vec3(0.92, 0.96, 1.0), sunColor, 0.55);
  vec3 transmitted = bedLit * T_twoWay + scatterLit * (1.0 - T_view);

  // Crisp Fresnel sky reflection + GGX sun glint with screen-LOD roughness broadening.
  vec3 R = reflect(-V, N);
  float ry = max(R.y, 0.01);
  vec3 origSky = mix(mix(waterColor * 1.5, vec3(0.76, 0.86, 0.92), 0.58), vec3(0.32, 0.56, 0.78), smoothstep(0.02, 0.55, ry));
  vec3 inkedSky = mix(inkSky, inkSkyTop, smoothstep(0.02, 0.56, ry));
  vec3 skyRef = mix(origSky, inkedSky, inkLook);
  float sunAureole = pow(max(dot(R, L), 0.0), 8.0) * exp(-ry * 3.8) * 0.34;
  skyRef += sunColor * sunAureole * mix(0.45, 1.0, inkLook);

  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float rough = clamp(0.032 + sqrt(filteredVar) * 0.14, 0.032, 0.38);
  float a2 = rough * rough;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  float specMask = smoothstep(0.0, 0.14, L.y);
  vec3 sunSpec = sunColor * min(ggxD * F * 0.24, 3.2) * specMask;
  // Secondary broad glitter trail over ripples.
  float trail = pow(max(dot(R, L), 0.0), 34.0) * (0.20 + 0.36 * ripple) * specMask;
  sunSpec += sunColor * trail * mix(0.45, 0.95, inkLook);

  vec3 c = mix(transmitted, skyRef, clamp(F * 0.92 + 0.06 * inkLook, 0.0, 0.96)) + sunSpec;

  // Voronoi bubble-edge shoreline foam lapping against the desert canal banks + subtle silt streaks.
  float lap = 0.5 + 0.5 * sin(vWorld.z * 0.16 - siltTime * 1.5 + vnoise(vWorld.xz * 0.22) * 3.2);
  float shoreBand = smoothstep(canalHalf - 3.8 - lap * 1.05, canalHalf - 0.65, d);
  float foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  float vor = voronoiEdge(vec2(vWorld.x * 0.95, vWorld.z * 0.55 + siltTime * 0.65), siltTime * 0.8);
  float bubbleWeb = (1.0 - smoothstep(0.03, 0.24, vor)) * (0.55 + 0.45 * vnoise(flow * 14.0));
  float shoreFoam = shoreBand * mix(0.48, 0.28 + 0.92 * bubbleWeb, foamLod);
  float crestFoam = smoothstep(0.28, 0.54, length(slope)) * bubbleWeb * 0.26 * foamLod;
  float foamMask = clamp(shoreFoam + crestFoam, 0.0, 0.92);
  vec3 foamLit = vec3(0.95, 0.96, 0.92) * (mix(vec3(0.35), inkSky, inkLook) * 0.42 + sunColor * (0.58 * max(sunElev, 0.22)));
  c = mix(c, foamLit, foamMask * 0.82);

  // Delicate wind-carried oasis silt ribbons (inked look).
  float streak = smoothstep(0.68, 0.93, vnoise(vec2(vWorld.x * 0.55, vWorld.z * 0.022 + siltTime * 0.85))) * inkLook;
  c = mix(c, vec3(0.84, 0.76, 0.60) * (0.45 + 0.55 * sunElev), streak * 0.12 * (1.0 - foamMask));

  float fogT = smoothstep(280.0, max(1450.0, fogFar), length(vWorld - cameraPosition));
  float bankFeather = 1.0 - smoothstep(canalHalf - 1.15, canalHalf, d);
  float alpha = clamp(mix(0.92, 0.99, clamp(F + (1.0 - T_view.r) * 0.6 + foamMask, 0.0, 1.0)) * bankFeather, 0.0, 1.0);
  outColor = vec4(mix(c, fogColor, fogT * fogT * 0.32), alpha);
}`;

export const RING_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const RING_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  float rim = pow(1.0 - abs(dot(N, normalize(cameraPosition - vWorld))), 1.6);
  float pulse = 0.65 + 0.35 * sin(siltTime * 3.0 + vWorld.z * 0.05);
  vec3 c = ringColor * (0.3 + 0.8 * rim) * mix(1.0, pulse, ringActive);
  outColor = vec4(c, mix(0.3, 0.85, ringActive));
}`;

/**
 * Sun-baked golden aeolian desert dune sand & sparkling quartz micro-glint shader (paired 1:1 with `DUNE_SAND_*_WGSL`).
 * Draws wind-sculpted asymmetric aeolian sand ripples, sunlit golden-ochre crests vs deep terracotta troughs,
 * crisp sun shadows (`#include <a3d_shadow>`), and sparkling multi-scale quartz crystal glints.
 */
export const DUNE_SAND_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const DUNE_SAND_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
#include <a3d_shadow>
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
${NOISE}
${ROAD}
void main() {
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vWorld);
  float dist = length(cameraPosition - vWorld);

  // Wind-sculpted asymmetric aeolian sand ripples + cross-wind secondary micro-ripples + broad dune drift
  float warp = fbm(vWorld.xz * 0.042 + vec2(3.1, 1.7));
  float phaseA = vWorld.x * 2.45 + vWorld.z * 0.88 + warp * 6.4;
  float phaseB = vWorld.x * 1.15 - vWorld.z * 2.10 + fbm(vWorld.xz * 0.085 + 4.3) * 4.2;
  float waveA = 0.5 + 0.5 * sin(phaseA);
  // Asymmetric slip-face profile: crisp sunlit leeward ridges + broader gentle troughs
  float asymA = pow(max(waveA, 0.0001), 1.55) * 2.0 - 1.0;
  float asymB = sin(phaseB) * 0.55 + sin(phaseA * 2.1 - phaseB * 0.5) * 0.25;
  float ripple = asymA * 0.72 + asymB * 0.28;
  float macroDune = fbm(vWorld.xz * 0.011 + vec2(9.2, 5.4));
  float fineGrain = vnoise(vWorld.xz * 14.0) * 0.6 + vnoise(vWorld.xz * 32.0 + 7.1) * 0.4;

  // Near the glider the ripples cross the screen 4 to 7 times a second, so they fade towards flat sand there (WCAG 2.3.1).
  float ripNear = 0.55 * (1.0 - smoothstep(30.0, 90.0, dist));
  float ripFade = (1.0 - smoothstep(55.0, 320.0, dist)) * (1.0 - ripNear);
  float dWave = cos(phaseA) * pow(max(waveA, 0.0001), 0.55) * 0.34;
  float dCross = cos(phaseB) * 0.14;
  vec3 N = normalize(vNormal + vec3(dWave + (fineGrain - 0.5) * 0.08, 0.0, dCross + (fineGrain - 0.5) * 0.08) * ripFade);

  float ndl = clamp(dot(N, L), 0.0, 1.0);
  float sunVis = a3dSunShadow(vWorld, N, L);
  float crest = mix(smoothstep(-0.32, 0.68, ripple), 0.42, ripNear);
  vec3 litTone = mix(sandSlope, sandCrest, clamp(crest * 0.78 + macroDune * 0.32, 0.0, 1.0));
  vec3 sandBase = mix(sandShadow, litTone, smoothstep(0.02, 0.80, ndl * (0.34 + 0.66 * sunVis) * 0.88 + 0.14));
  sandBase *= mix(0.91, 1.09, fineGrain);

  // Grazing warm velvet desert sheen along sunlit dune crests
  float fres = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 0.0001), 2.8);
  sandBase += sunColor * fres * (0.16 + 0.20 * max(0.0, dot(-V, L))) * (0.35 + 0.65 * sunVis);

  // Sparkling quartz micro-glints catching direct sunlight across wind-rippled grains
  vec3 H = normalize(L + V);
  float spec = pow(max(0.0, dot(N, H)), 20.0);
  float q1 = hash21(floor(vWorld.xz * 26.0));
  float q2 = hash21(floor(vWorld.xz * 44.0 + vec2(13.7, 7.9)));
  float q3 = hash21(floor(vWorld.xz * 68.0 + vec2(29.3, 19.1)));
  float parallax = dot(vWorld.xz, V.xz) * 5.2 + siltTime * 2.4;
  float tw1 = 0.5 + 0.5 * sin(q1 * 62.83 + parallax);
  float tw2 = 0.5 + 0.5 * sin(q2 * 62.83 - parallax * 1.15);
  float quartz = (step(0.960, q1) * tw1 + step(0.974, q2) * tw2 * 0.95 + step(0.986, q3) * 0.85)
    * (0.42 + 1.85 * spec) * smoothstep(0.05, 0.42, ndl) * (0.28 + 0.72 * sunVis)
    * (1.0 - smoothstep(16.0, 190.0, dist));
  vec3 c = sandBase + mix(vec3(1.0, 0.95, 0.82), sunColor, 0.40) * quartz * 2.15;

  float fogT = smoothstep(280.0, max(1450.0, fogFar), dist);
  c = mix(c, fogColor, fogT * fogT * 0.26);
  float alpha = 1.0;
  if (duneVeil > 0.5) {
    float rx = roadX(vWorld.z);
    float clearRoad = smoothstep(7.5, 14.5, abs(vWorld.x - rx));
    float clearCanal = smoothstep(canalHalf + 0.6, canalHalf + 6.5, abs(vWorld.x - (rx - canalShift)));
    float slopeMask = smoothstep(0.32, 0.72, N.y);
    float farFade = 1.0 - smoothstep(320.0, 680.0, dist);
    alpha = clamp(0.92 * clearRoad * clearCanal * slopeMask * farFade, 0.0, 0.94);
    if (alpha < 0.02) discard;
  }
  a3dWriteSsrMaterial(N, vWorld, mix(0.86, 0.26, clamp(quartz, 0.0, 1.0)));
  outColor = vec4(c, alpha);
}`;

/**
 * Paired GLSL 300 es + WGSL height-banded sedimentary canyon cliff material (`cliffs` in inked look).
 * Replaces flat stretched rock textures with stratified sandstone, terracotta, ochre, and umber layers.
 */
export const STRATA_CLIFF_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const STRATA_CLIFF_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
${NOISE}
void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vWorld);
  float warp = (fbm(vec2(vWorld.x * 0.05 + vWorld.z * 0.05, vWorld.y * 0.08)) - 0.5) * 2.2;
  float grain = fbm(vec2(vWorld.x * 0.35 - vWorld.z * 0.28, vWorld.y * 0.65)) - 0.5;
  float f = vWorld.y * 0.34 + warp * 0.85;
  float layer = floor(f);
  float within = f - layer;
  float m = mod(layer, 4.0);
  vec3 b0 = vec3(0.72, 0.31, 0.18);
  vec3 b1 = vec3(0.86, 0.49, 0.27);
  vec3 b2 = vec3(0.54, 0.23, 0.15);
  vec3 b3 = vec3(0.93, 0.68, 0.41);
  vec3 albedo = m < 0.5 ? b0 : (m < 1.5 ? b1 : (m < 2.5 ? b2 : b3));
  float seam = smoothstep(0.0, 0.08, within) * (1.0 - smoothstep(0.92, 1.0, within));
  albedo *= (0.72 + 0.28 * seam) * (1.0 + grain * 0.28);
  // wind-blown sand talus on flat canyon ledges and cliff tops
  float ledge = smoothstep(0.68, 0.88, N.y);
  albedo = mix(albedo, sandCap * (0.96 + grain * 0.2), ledge);
  float ndl = clamp(dot(N, L), 0.0, 1.0);
  float hemi = 0.36 + 0.28 * (0.5 * N.y + 0.5);
  float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0) * 0.18;
  vec3 lit = albedo * (skyAmbient * hemi + sunColor * (ndl * 0.96)) + sunColor * rim;
  float fogT = smoothstep(280.0, max(1450.0, fogFar), length(cameraPosition - vWorld));
  a3dWriteSsrMaterial(N, vWorld, mix(0.86, 0.72, ledge));
  outColor = vec4(mix(lit, fogColor, fogT * fogT * 0.32), 1.0);
}`;
