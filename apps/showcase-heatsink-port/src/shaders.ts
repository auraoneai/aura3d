/**
 * GLSL 300 es for the port's `material.custom` surfaces (custom materials are unlit, so the original's hemisphere +
 * sun lighting is evaluated inline from the Vesper Heights `lighting` block). The original authored these as three.js
 * TSL node materials (49 live, 7 with `normalNode`); `material.node` has no scene-light access, so they are hand-ported
 * here to GLSL as the R-24 decision requires. See PORTING-NOTES.md for the node-to-GLSL mapping.
 *

 * Authored uniforms (fogColor, sunDir, baseColor, ...) are declared by the engine prelude from the material spec,
 * so the sources below never declare them.
 *
 * Fog: the original uses exponential height fog (`atmosphere`: density 0.0004, hDensity 0.0022, hBase 18, hFalloff
 * 0.031, maxFog 0.96) tinted by the district's fog colour; `fogMix()` below evaluates the same model.
 */

/**
 * Flash safety (WCAG 2.3.1): rock beside the road crosses the screen in a fraction of a second, and its light and dark strata,
 * bumps and crevices then flash up to 9 times a second. Up to `near` metres from the camera its detail settles to its average
 * by these shares; from `far` metres on it is untouched, so the canyon ahead keeps its layered look.
 */
export const ROCK_CALM = { near: 120, far: 320, noise: 0.8, macro: 0.75, fine: 0.94, bump: 0.88 } as const;
/**
 * What the calmed rock keeps: its strata as warm and plum layers of the same brightness, and a small step in brightness. Up to
 * `light` either way stays below the 0.1 change that counts as a flash, however fast the layers pass.
 */
export const ROCK_LAYERS = { light: 0.085, warm: [0.9, 1.17, 0.82], plum: [1.12, 0.76, 1.3] } as const;
/** Metres from the camera at which a checkpoint veil is gone, and from which it shows in full: it no longer sweeps over the lens. */
export const VEIL_CLEAR = [35, 120] as const;
/** Glow left on a deck that crosses overhead, by metres above the camera and metres away. */
export const OVERPASS_CALM = { above: [4, 10], near: 70, far: 170, keep: 0.12 } as const;
/** Lane beacons dim close to the camera: `[dimmed at, full at, share left]`. */
export const BEACON_NEAR = [16, 70, 0.12] as const;
export const f1 = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
const v3 = (v: readonly number[]): string => `vec3(${v.map((n) => f1(n)).join(", ")})`;

const COMMON = /* glsl */ `
#include <a3d_fog>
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
float hash31(vec3 p) {
  p = fract(p * vec3(127.1, 311.7, 74.7));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}
float fbm3(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise3(p); p = p * 2.03 + vec3(17.1, 9.7, 23.4); a *= 0.5; }
  return s;
}
// original atmosphere: density 0.0004, hDensity 0.0022, hBase 18, hFalloff 0.031, maxFog 0.96
// GU47 phase 4: hazeSun (zero under ?look=original) warms the haze toward the sun azimuth, so the distance is not one flat tone
vec3 applyFog(vec3 color, vec3 world) {
  vec3 vd = normalize(world - cameraPosition);
  float sunward = pow(max(dot(normalize(vec3(vd.x, 0.0, vd.z) + vec3(1e-4, 0.0, 0.0)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0), 3.0);
  float horizonBand = 1.0 - smoothstep(0.0, 0.34, abs(vd.y));
  vec3 canyonWarm = hazeSun * (sunward * 1.65 + horizonBand * 0.72);
  return a3dFogHeight(color, fogColor + canyonWarm, length(world - cameraPosition), world.y, 0.0004, 0.0022, 18.0, 0.031, 0.96);
}
float gSun = 1.0; // sun-shadow factor, set per fragment by a3dSunShadowAuto in specs with receiveShadow: true
vec3 gWorld = vec3(0.0); // fragment world position, set next to gSun (IC-02 glow pools)
// GU47 IC-02: the 4 nearest pad / gate glow pools (poolPos column = xyz + radius, poolCol column = rgb + intensity).
// All-zero under ?look=original, so the term adds exactly 0 there.
vec3 glowPools(vec3 albedo, vec3 N) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec4 p = poolPos[i];
    vec4 c = poolCol[i];
    vec3 d = p.xyz - gWorld;
    float f = clamp(1.0 - length(d) / max(p.w, 1e-3), 0.0, 1.0);
    float facing = 0.35 + 0.65 * max(dot(N, normalize(d + vec3(0.0, 1e-3, 0.0))), 0.0);
    sum += c.rgb * (c.a * f * f * facing);
  }
  return sum * (albedo * 2.0 + 0.04);
}
// GU47 IC-01: twilight terms. bounceColor is the warm sunset light thrown back off the horizon on the sun side,
// topFill the violet sky above; both are zero and litScale is 0.26 under ?look=original (today's lit()).
vec3 lit(vec3 albedo, vec3 N) {
  vec3 hemi = mix(groundAmbient, skyAmbient, N.y * 0.5 + 0.5);
  float ndl = max(dot(N, normalize(sunDir)), 0.0);
  vec3 sunFlat = normalize(vec3(sunDir.x, 0.0, sunDir.z) + vec3(1e-4, 0.0, 0.0));
  float bounceW = max(dot(N, sunFlat), 0.0) * (1.0 - abs(N.y)) + 0.25 * max(-N.y, 0.0);
  float topW = max(N.y, 0.0);
  // GU47 phase 4: sunGain / ambientGain (1 / 1 under ?look=original) so the low key and its cast shadows read
  return albedo * (hemi * ambientGain + sunColor * ndl * gSun * sunGain + bounceColor * bounceW + topFill * topW) * litScale + glowPools(albedo, N);
}
`;

export const ROAD_VERTEX = /* glsl */ `
attribute vec3 roadColor;
attribute vec2 roadUv;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vRoad;
out vec2 vRoadUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(normalMatrix * normal);
  vRoad = roadColor;
  vRoadUv = roadUv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const ROAD_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec3 vRoad;
in vec2 vRoadUv;
out vec4 outColor;
${COMMON}
void main() {
  float u = vRoadUv.x;      // -1..1 across the road
  float s = vRoadUv.y;      // metres along the track
  vec3 N = normalize(vNormal);
  // dark blue-grey asphalt with large soft mottling and fine grain
  float mottle = fbm(vec2(u * 3.0 + 1.7, s * 0.05));
  float grain = fbm(vec2(u * 38.0, s * 1.4));
  vec3 asphalt = vec3(0.20, 0.23, 0.29) * (roadAlbedo / 0.23) * (0.62 + 0.55 * mottle) * (0.9 + 0.2 * grain);
  // cyan neon tracery: thin iso-lines of a slow noise field, strongest mid-road, glowing a little
  float field = fbm(vec2(u * 2.4 + 3.0, s * 0.028));
  float vein = 1.0 - smoothstep(0.0, 0.007, abs(field - 0.52));
  vein *= 1.0 - smoothstep(0.72, 0.96, abs(u));
  float field2 = fbm(vec2(u * 4.1 - 5.0, s * 0.045));
  vein += (1.0 - smoothstep(0.0, 0.005, abs(field2 - 0.47))) * 0.5 * (1.0 - smoothstep(0.6, 0.95, abs(u)));
  // long pale dashed lane lines near the edges, short centre dashes
  float edgeLine = (1.0 - smoothstep(0.0, 0.018, abs(abs(u) - 0.80))) * step(0.22, fract(s / 55.0));
  float dash = step(0.5, fract(s / 14.0)) * (1.0 - smoothstep(0.0, 0.025, abs(u)));
  // GU47 phase 3 (glass = 0 under ?look=original): the near centre dash read as a hard white slab next to the drone;
  // on the obsidian causeway the dashes get soft ends and a narrower soft core and fade out over the first 18 m
  float dashSoft = smoothstep(0.5, 0.56, fract(s / 14.0)) * (1.0 - smoothstep(0.94, 1.0, fract(s / 14.0))) * (1.0 - smoothstep(0.004, 0.018, abs(u)));
  dash = mix(dash, dashSoft * smoothstep(8.0, 26.0, length(vWorld - cameraPosition)), glass);
  float curb = smoothstep(0.93, 0.985, abs(u));
  vec3 neon = mix(vRoad, vec3(0.80, 0.95, 1.0), 0.7);
  gSun = a3dSunShadowAuto(vWorld, N);
  gWorld = vWorld;
  vec3 color = lit(asphalt, N) * 1.55;
  // 6.1.4 Semi-gloss brushed dark-anodized industrial reactor deck (roughness ~0.24 feel, zero far-field dot aliasing)
  float camDist = length(vWorld - cameraPosition);
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4);
  vec3 Rv = reflect(-V, N);
  vec3 mirror = mix(vec3(0.025, 0.055, 0.10), mix(vec3(0.42, 0.16, 0.08), vec3(0.05, 0.11, 0.26), smoothstep(0.0, 0.28, Rv.y)), smoothstep(-0.04, 0.08, Rv.y));
  vec2 hx = vec2(u * 8.0, s * 0.18);
  vec2 hc = abs(fract(vec2(hx.x + 0.5 * floor(hx.y), hx.y)) - 0.5);
  float seamFade = 1.0 - smoothstep(28.0, 150.0, camDist);
  float seam = (1.0 - smoothstep(0.012, 0.048, 0.5 - max(hc.x, hc.y))) * (1.0 - smoothstep(0.72, 0.92, abs(u))) * seamFade;
  float pulse = 0.5 + 0.5 * sin(s * 0.09 - ionSpeed * 0.09);
  float glint = pow(max(dot(Rv, normalize(sunDir)), 0.0), 34.0);
  float brushedAlloy = 0.86 + 0.14 * sin(u * 210.0 + mottle * 3.0) * (0.65 + 0.35 * grain);
  float chDist = abs(abs(u) - 0.36);
  float conduitSlot = 1.0 - smoothstep(0.008, 0.026, chDist);
  float conduitLip = 1.0 - smoothstep(0.0, 0.014, abs(chDist - 0.028));
  float chevFlow = fract(s * 0.11 - chDist * 7.0 - u_time * 1.8 - ionSpeed * 0.04);
  float conduitChev = smoothstep(0.08, 0.22, chevFlow) * (1.0 - smoothstep(0.52, 0.68, chevFlow));
  // Flash safety: close to the lens the chevrons pass about 5 and the plate seams 18 times a second at race speed, so
  // there they settle to their average glow and a faint line; further down the road they keep their contrast.
  float nearRoad = 1.0 - smoothstep(24.0, 70.0, camDist);
  conduitChev = mix(conduitChev, 0.45, nearRoad);
  seam *= 1.0 - 0.7 * nearRoad;
  // Outer molten-amber thermal core rails flanking the deck
  float hotDist = abs(abs(u) - 0.80);
  float hotSlot = 1.0 - smoothstep(0.006, 0.020, hotDist);
  float hotWave = 0.55 + 0.45 * sin(s * 0.14 - u_time * 3.2 - ionSpeed * 0.03);
  color = mix(color, color * 0.14 * brushedAlloy + vec3(0.012, 0.018, 0.032) * brushedAlloy + mirror * (0.06 + 0.44 * fres) + vec3(1.0, 0.44, 0.10) * glint * 0.92, glass);
  color *= 1.0 - 0.46 * conduitSlot * glass;
  color *= 1.0 - 0.38 * hotSlot * glass;
  color *= 1.0 - glassShadow * (1.0 - gSun) * glass;
  vec3 dc = vWorld - contact.xyz;
  vec2 t2 = normalize(contactDir.xz + vec2(1e-4, 0.0));
  float cr = length(vec2(dot(dc.xz, t2) / 3.6, dot(dc.xz, vec2(-t2.y, t2.x)) / 2.7));
  color *= 1.0 - contact.w * pow(1.0 - smoothstep(0.0, 1.0, cr), 1.5) * step(abs(dc.y), 3.0);
  // Flash safety: the glowing lines of a deck crossing overhead sweep down the screen one after the other, see OVERPASS_CALM
  float overpass = smoothstep(${f1(OVERPASS_CALM.above[0])}, ${f1(OVERPASS_CALM.above[1])}, vWorld.y - cameraPosition.y) * (1.0 - smoothstep(${f1(OVERPASS_CALM.near)}, ${f1(OVERPASS_CALM.far)}, camDist));
  float lines = 1.0 - ${f1(1 - OVERPASS_CALM.keep)} * overpass;
  // Crisp dark-alloy deck reflections of molten-amber outer thermal rails & cyan cooling vents
  float bs = s - (floor((s - 22.0) / 44.0 + 0.5) * 44.0 + 22.0);
  float beaconRefl = exp(-bs * bs / 20.0) * exp(-pow((abs(u) - 0.84) / 0.06, 2.0));
  float curbRefl = exp(-pow((abs(u) - 0.82) / 0.085, 2.0)) * (0.42 + 0.58 * fres);
  float cyanVentRefl = exp(-pow((abs(u) - 0.36) / 0.075, 2.0)) * (0.24 + 0.76 * fres);
  color += (vec3(1.0, 0.42, 0.08) * (beaconRefl * 1.45 + curbRefl * 0.38) + vec3(0.06, 0.88, 1.0) * cyanVentRefl * 0.28) * neonReflect * lines;
  color += vec3(0.42, 0.78, 1.0) * conduitLip * (0.16 + 0.48 * glint) * glass * lines;
  color += vec3(0.06, 0.92, 1.0) * conduitSlot * (0.38 + 0.88 * conduitChev) * veinHdr * 0.72 * glass * lines;
  color += vec3(1.0, 0.42, 0.07) * hotSlot * hotWave * veinHdr * 0.92 * glass * lines;
  color += vec3(0.09, 0.24, 0.44) * seam * 0.14 * seams;
  // Keep anodized metal deck clean and industrial (no messy pale squiggle veins on glass mode)
  color += vec3(0.10, 0.85, 0.80) * clamp(vein, 0.0, 1.0) * 0.20 * (1.0 - glass);
  color += vec3(0.78, 0.88, 0.95) * edgeLine * 0.55 * (1.0 - glass);
  color += vec3(0.75, 0.9, 1.0) * dash * 0.28 * (1.0 - glass);
  color += mix(vec3(1.0, 0.44, 0.08), neon, 0.25) * curb * (0.48 + 0.14 * sin(u_time * 2.4 + s * 0.06)) * lines;
  outColor = vec4(applyFog(color, vWorld), 1.0);
}`;

export const SOLID_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SOLID_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
${COMMON}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  vec3 hot = vec3(1.0, 0.42, 0.08);
  gSun = a3dSunShadowAuto(vWorld, N);
  gWorld = vWorld;
  vec3 color = lit(mix(baseColor, hot * 0.8, heat * 0.55), N);
  // GU47 IC-21 arch light chase: a travelling bright band through the glow (chase = 0 keeps today's flicker)
  float chaseWave = 0.55 + 0.9 * pow(0.5 + 0.5 * sin(length(vWorld.xz) * 0.35 - u_time * 6.0), 3.0);
  // flash safety: strips that race past the lens (gantries, posts) dim to nearFade.z as they come close
  float overheadGlow = 1.0 - ${f1(1 - OVERPASS_CALM.keep)} * smoothstep(${f1(OVERPASS_CALM.above[0])}, ${f1(OVERPASS_CALM.above[1])}, vWorld.y - cameraPosition.y) * (1.0 - smoothstep(${f1(OVERPASS_CALM.near)}, ${f1(OVERPASS_CALM.far)}, length(vWorld - cameraPosition)));
  float nearGlow = mix(nearFade.z, 1.0, smoothstep(nearFade.x, nearFade.y, length(vWorld - cameraPosition)));
  color += glowColor * glow * (0.85 + 0.15 * sin(u_time * 5.0)) * mix(1.0, chaseWave, chase) * nearGlow * overheadGlow;
  color += hot * heat * (0.35 + rim * 1.4);
  color += vec3(1.0, 0.9, 0.7) * flash;
  outColor = vec4(applyFog(color, vWorld), 1.0);
}`;

export const VEIL_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Additive checkpoint gate and boost/cooling-pad glow with crisp SDF chevrons, cooling-rail side bars and harmonic scanlines. */
export const VEIL_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float edgeBox = max(abs(c.x), abs(c.y));
  float gateFrame = smoothstep(0.68, 0.88, edgeBox) * (1.0 - smoothstep(0.92, 1.0, edgeBox));
  float gateScan = (1.0 - smoothstep(0.55, 1.0, edgeBox)) * (0.28 + 0.22 * sin(u_time * 6.0 - c.y * 7.0 + sin(c.x * 4.0) * 0.5));
  float gateBand = gateFrame * 0.95 + gateScan * 0.72;
  float chevFlow = fract(vUv.y * 3.0 - abs(c.x) * 0.82 - u_time * 2.8);
  float padChev = smoothstep(0.10, 0.24, chevFlow) * (1.0 - smoothstep(0.52, 0.68, chevFlow)) * (1.0 - smoothstep(0.68, 0.86, abs(c.x)));
  float padRail = smoothstep(0.74, 0.82, abs(c.x)) * (1.0 - smoothstep(0.92, 1.0, abs(c.x)));
  float padScan = 0.84 + 0.16 * sin(vUv.y * 44.0 - u_time * 12.0);
  float padEnds = 1.0 - smoothstep(0.86, 1.0, abs(c.y));
  float padBand = (padChev * 0.85 + padRail * 1.15 + (1.0 - smoothstep(0.0, 0.92, abs(c.x))) * 0.16) * padScan * padEnds;
  float band = veilMode > 0.5 ? gateBand : padBand;
  float a = band * (0.55 + veilPulse * 1.15);
  a *= mix(1.0, smoothstep(${f1(VEIL_CLEAR[0])}, ${f1(VEIL_CLEAR[1])}, length(vWorld - cameraPosition)), veilMode);
  vec3 hotCore = mix(veilColor, vec3(0.92, 0.98, 1.0), clamp(padChev * 0.45 * (1.0 - veilMode), 0.0, 1.0));
  outColor = vec4(hotCore * a, min(a, 1.0));
}`;

export const SKY_VERTEX = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 clip = modelViewProjectionMatrix * vec4(position, 1.0);
  gl_Position = clip;
}`;

/** Seamless 3D unit-sphere cyber-industrial night dome: aurora curtains, sunset band, ringed planet, moon and stars (zero atan seam). */
export const SKY_FRAGMENT = /* glsl */ `
in vec3 vDir;
out vec4 outColor;
${COMMON}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec2 dHor = normalize(vec2(d.x, d.z) + vec2(1e-5, 0.0));
  vec3 zen = vec3(0.012, 0.030, 0.090);
  vec3 mid = vec3(0.022, 0.120, 0.175);
  vec3 hor = vec3(0.150, 0.420, 0.450);
  vec3 sky = h > 0.0 ? mix(hor, mix(mid, zen, smoothstep(0.12, 0.8, h)), smoothstep(0.0, 0.34, h)) : mix(hor, vec3(0.07, 0.20, 0.24), smoothstep(0.0, 0.25, -h));
  vec3 sd = normalize(sunDir);
  vec2 sHor = normalize(vec2(sd.x, sd.z) + vec2(1e-5, 0.0));
  float sunAz = dot(dHor, sHor) * 0.5 + 0.5;
  float bandW = pow(sunAz, 2.2) * (1.0 - smoothstep(0.0, 0.32, h)) * smoothstep(-0.06, 0.02, h);
  vec3 band = mix(bandLow, bandHigh, smoothstep(0.0, 0.2, h));
  vec3 twSky = mix(vec3(0.026, 0.072, 0.145), mix(vec3(0.012, 0.036, 0.095), vec3(0.004, 0.008, 0.030), smoothstep(0.30, 0.90, h)), smoothstep(0.06, 0.38, h));
  twSky += band * bandW * 1.15 + vec3(0.024, 0.042, 0.082) * (1.0 - smoothstep(0.0, 0.20, abs(h)));
  sky = mix(sky, twSky, twilight);
  // seamless 3D horizon cloud layer
  float cl = fbm3(vec3(d.x * 2.8 + u_time * 0.012, h * 6.5, d.z * 2.8 - u_time * 0.009));
  float cmask = smoothstep(0.0, 0.16, h) * (1.0 - smoothstep(0.22, 0.65, h));
  sky += vec3(0.18, 0.26, 0.42) * pow(smoothstep(0.45, 0.92, cl), 1.6) * cmask * 0.42;
  // seamless 3D aurora ribbons (purple-violet low, ion-cyan high)
  float c1 = 0.30 + 0.09 * (dHor.x * 0.7 + dHor.y * 0.71) + 0.05 * (2.0 * dHor.x * dHor.y) + 0.03 * sin(dHor.x * 3.1 - dHor.y * 2.7);
  float c2 = 0.47 + 0.08 * (dHor.x * dHor.x - dHor.y * dHor.y) + 0.035 * sin(dHor.y * 2.9 + dHor.x * 1.8);
  float r1 = exp(-(((h - c1) / 0.05) * ((h - c1) / 0.05)));
  float r2 = exp(-(((h - c2) / 0.07) * ((h - c2) / 0.07)));
  float tex = 0.38 + 0.62 * fbm3(vec3(d.x * 8.5, h * 14.0 + u_time * 0.035, d.z * 8.5));
  vec3 aur = (vec3(0.62, 0.24, 0.88) * r1 * tex * 1.02 + vec3(0.10, 0.84, 0.74) * r2 * tex * 0.84 + vec3(0.18, 0.78, 0.68) * r1 * 0.15) * auroraGain;
  // ringed planet with atmospheric rim halo
  vec3 pd = normalize(planetDir);
  vec3 pr = normalize(cross(vec3(0.0, 1.0, 0.0), pd));
  vec3 pu = cross(pd, pr);
  vec2 pp = vec2(dot(d, pr), dot(d, pu)) / (0.17 * planetScale);
  float facing = step(0.0, dot(d, pd));
  float pRad = length(pp);
  float disk = (1.0 - smoothstep(0.96, 1.0, pRad)) * facing;
  float planetHalo = (1.0 - smoothstep(0.98, 1.28, pRad)) * smoothstep(0.86, 0.99, pRad) * facing * twilight;
  vec2 q = mat2(0.94, -0.34, 0.34, 0.94) * pp;
  float ringR = length(vec2(q.x, q.y * 3.4));
  float ring = (1.0 - smoothstep(0.0, 0.16, abs(ringR - 1.85))) * facing * (1.0 - disk * 0.6);
  vec2 sunP = normalize(vec2(dot(sd, pr), dot(sd, pu)) + vec2(1e-4, 0.0));
  float crescent = mix(1.0, 0.12 + 1.35 * smoothstep(-0.15, 0.68, dot(pp, sunP)), twilight);
  float ringShadow = mix(1.0, 1.0 - 0.78 * step(q.y, 0.0) * (1.0 - smoothstep(0.7, 1.05, abs(q.x))), twilight);
  vec3 pLo = mix(vec3(0.12, 0.08, 0.22), vec3(0.05, 0.03, 0.09), twilight);
  vec3 pHi = mix(vec3(0.50, 0.34, 0.52), vec3(0.52, 0.22, 0.36), twilight);
  vec3 ringC = mix(vec3(0.55, 0.50, 0.62), vec3(0.92, 0.56, 0.22), twilight);
  vec3 planet = mix(pLo, pHi, fbm(pp * 3.0 + 4.0)) * disk * 0.95 * crescent * (1.0 + 0.45 * twilight)
    + ringC * ring * 0.56 * ringShadow * (1.0 + 0.35 * twilight)
    + vec3(0.32, 0.62, 0.92) * planetHalo * 0.32;
  float moonMask = 1.0 - smoothstep(0.022, 0.026, acos(clamp(dot(d, normalize(moonDir)), -1.0, 1.0)));
  float sun = pow(max(dot(d, normalize(sunDir)), 0.0), 160.0);
  vec3 sg = floor(d * 520.0);
  float star = step(0.9986, hash31(sg)) * smoothstep(0.1, 0.4, h) * (1.0 - twilight * 0.45 * (0.5 + 0.5 * sin(u_time * 3.0 + hash31(sg + vec3(7.0)) * 40.0)));
  vec3 behind = mix(sky + aur, sky * 0.35, disk * twilight * 0.85);
  vec3 color = behind + planet + vec3(1.0, 1.1, 1.5) * moonMask + sunColor * sun * 0.3 + vec3(star) * 0.9 + glowColor * 0.08 * (1.0 - abs(h));
  outColor = vec4(color, 1.0);
}`;

/**
 * Rolling hills and plains: layered-noise rock with ridged strata, a bump-mapped normal from screen-space derivatives
 * (one noise evaluation, no finite differences, so it stays cheap on software GL), frost above a snow line, teal haze.
 */
export const TERRAIN_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
${COMMON}
float ridged(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a * (1.0 - abs(vnoise(p) * 2.0 - 1.0)); p = p * 2.07 + 11.3; a *= 0.5; }
  return s * 1.15;
}
// 6.4.2 Non-repeating hex-jittered tile sample: blends rotated noise cells with per-cell hash offset to eliminate tiling.
float hexRock(vec2 p) {
  vec2 cell = floor(p * 0.065);
  float h = hash21(cell);
  float ang = h * 6.2831853;
  float ca = cos(ang), sa = sin(ang);
  vec2 rp = mat2(ca, -sa, sa, ca) * (p * 0.095) + vec2(h * 19.3, h * 7.7);
  vec2 cell2 = floor(p * 0.065 + vec2(0.5, 0.5));
  float h2 = hash21(cell2 + vec2(13.7, 5.1));
  float ang2 = h2 * 6.2831853;
  float ca2 = cos(ang2), sa2 = sin(ang2);
  vec2 rp2 = mat2(ca2, -sa2, sa2, ca2) * (p * 0.145) + vec2(h2 * 11.1, h2 * 23.9);
  vec2 f = abs(fract(p * 0.065) - 0.5) * 2.0;
  float w = smoothstep(0.15, 0.95, max(f.x, f.y));
  return mix(ridged(rp), ridged(rp2), w * 0.55);
}
void main() {
  vec3 N0 = normalize(vNormal);
  // True world-space triplanar blend weights so steep Vesper canyon walls & mesa overhangs never stretch.
  vec3 bw = pow(abs(N0), vec3(4.0));
  bw /= (bw.x + bw.y + bw.z + 1e-5);
  float triX = hexRock(vec2(vWorld.z, vWorld.y * 1.35));
  float triY = hexRock(vWorld.xz);
  float triZ = hexRock(vec2(vWorld.x, vWorld.y * 1.35));
  float h0 = bw.x * triX + bw.y * triY + bw.z * triZ;
  // Flash safety: see ROCK_CALM
  float calmRock = 1.0 - smoothstep(${f1(ROCK_CALM.near)}, ${f1(ROCK_CALM.far)}, length(vWorld - cameraPosition));
  float rawRock = h0;
  h0 = mix(h0, 0.55, ${ROCK_CALM.noise} * calmRock);
  // Geological 3D warp for non-repeating horizontal sedimentary red Vesper canyon strata.
  float geoWarp = fbm3(vWorld * 0.014) * 16.0;
  float yStrata = vWorld.y + geoWarp;
  float bandMacro = mix(0.5 + 0.5 * sin(yStrata * 0.28 + sin(yStrata * 0.11) * 1.8), 0.5, ${ROCK_CALM.macro} * calmRock);
  float bandShelf = 0.5 + 0.5 * sin(yStrata * 0.92 + h0 * 2.4);
  float bandFine = 0.5 + 0.5 * sin(yStrata * 2.75 + h0 * 4.2);
  float nearRock = ${ROCK_CALM.fine} * calmRock;
  bandShelf = mix(bandShelf, 0.5, nearRock);
  bandFine = mix(bandFine, 0.5, nearRock);
  float relief = h0 * 0.58 + bandShelf * 0.28 + bandFine * 0.14;
  // Bump mapping from screen-space derivatives of the triplanar strata heightfield (Mikkelsen).
  vec3 dpdx = dFdx(vWorld), dpdy = dFdy(vWorld);
  float dhx = dFdx(relief), dhy = dFdy(relief);
  vec3 r1 = cross(dpdy, N0), r2 = cross(N0, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  float bumpK = 6.2 * (1.0 - smoothstep(55.0, 290.0, length(vWorld - cameraPosition))) * (1.0 - ${ROCK_CALM.bump} * calmRock);
  vec3 N = normalize(abs(det) * N0 - bumpK * grad);
  float macroVar = fbm3(vWorld * 0.019 + vec3(4.1, 1.3, 8.7));
  // Rich Vesper red-rock canyon palette: deep basalt crevice -> iron terracotta -> burnt sienna -> sunlit ochre rim.
  vec3 darkBasalt = vec3(0.16, 0.08, 0.09);
  vec3 terracotta = vec3(0.56, 0.19, 0.11);
  vec3 burntSienna = vec3(0.76, 0.34, 0.15);
  vec3 ochreMesa = vec3(0.88, 0.54, 0.26);
  vec3 rock = mix(darkBasalt, terracotta, smoothstep(0.18, 0.72, h0 * 0.65 + bandMacro * 0.35));
  rock = mix(rock, burntSienna, smoothstep(0.32, 0.84, bandMacro * 0.55 + macroVar * 0.45) * 0.78);
  rock = mix(rock, ochreMesa, smoothstep(0.58, 0.92, bandShelf) * (0.45 + 0.55 * smoothstep(0.3, 0.8, N0.y)));
  rock *= 0.76 + 0.34 * bandFine;
  rock *= 0.88 + 0.24 * vnoise(vWorld.xz * 1.6 + vec2(vWorld.y * 0.85, 0.0));
  float mesaDust = smoothstep(0.58, 0.92, N0.y) * smoothstep(snowLine - 40.0, snowLine + 95.0, vWorld.y);
  // Harmonize terrainTint luminance without turning red Vesper strata blue-grey.
  float tintLum = clamp(dot(terrainTint, vec3(0.299, 0.587, 0.114)) * 1.35, 0.52, 1.25);
  vec3 albedo = mix(rock, vec3(0.72, 0.44, 0.28), mesaDust * 0.42) * tintLum;
  float cavity = smoothstep(0.24, 0.78, relief);
  float slopeMask = pow(1.0 - clamp(N0.y, 0.0, 1.0), 1.6);
  float thermalFissure = smoothstep(0.80, 0.96, h0) * smoothstep(0.60, 0.92, bandFine) * slopeMask;
  gSun = a3dSunShadowAuto(vWorld, N);
  gWorld = vWorld;
  vec3 V = normalize(cameraPosition - vWorld);
  float cliffRim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.8);
  float warmSide = max(dot(N, normalize(sunDir)), 0.0);
  vec3 color = lit(albedo, N) * 1.32 * (0.68 + 0.44 * cavity);
  // Warm sunlit canyon rim scattering + subtle canyon-wall geothermal magma/ion fissures.
  color += vec3(0.98, 0.44, 0.14) * warmSide * (0.28 + cliffRim * 0.72) * (0.35 + 0.65 * slopeMask);
  color += vec3(0.10, 0.22, 0.36) * cliffRim * slopeMask * (1.0 - warmSide) * 0.45;
  color += mix(vec3(1.0, 0.46, 0.12), vec3(0.12, 0.78, 0.96), step(0.55, macroVar)) * thermalFissure * 0.52;
  // Subtle warm canyon floor atmospheric bounce glow rising up canyon bases.
  float floorHaze = (1.0 - smoothstep(0.0, 48.0, max(vWorld.y + 12.0, 0.0))) * 0.18;
  color += vec3(0.62, 0.24, 0.09) * floorHaze;
  // see ROCK_LAYERS
  float layer = clamp(0.5 * sin(yStrata * 0.92 + rawRock * 2.4) + 0.32 * sin(yStrata * 2.75 + rawRock * 4.2) + 1.1 * (rawRock - 0.55), -1.0, 1.0);
  vec3 layered = color * mix(${v3(ROCK_LAYERS.plum)}, ${v3(ROCK_LAYERS.warm)}, 0.5 + 0.5 * layer);
  vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  layered *= dot(color, luma) / max(dot(layered, luma), 1e-4) * (1.0 + ${ROCK_LAYERS.light} * layer);
  color = mix(color, layered, calmRock);
  outColor = vec4(applyFog(color, vWorld), 1.0);
}`;

export const STREAK_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Additive camera-facing speed streaks: bright core across the width, faded ends along the length. */
export const STREAK_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float along = pow(sin(3.14159265 * clamp(vUv.y, 0.0, 1.0)), 1.2);
  float a = across * along * streakAlpha;
  outColor = vec4(streakColor * a, a);
}`;

export const POINTS_VERTEX = /* glsl */ `
attribute float size;
attribute float fade;
attribute vec3 tint;
out float vFade;
out vec3 vTint;
void main() {
  vFade = fade;
  vTint = tint;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
  gl_PointSize = size;
}`;

export const POINTS_FRAGMENT = /* glsl */ `
in float vFade;
in vec3 vTint;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float a = (1.0 - smoothstep(0.0, 1.0, length(c))) * vFade;
  outColor = vec4(vTint * a, a);
}`;

/** Soft contact shadow under the hovering drone (HP-08): a dark radial blob, alpha-blended onto the road. */
export const BLOB_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const BLOB_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float r = length(vUv * 2.0 - 1.0);
  // GU47 phase 4 (blobCore = 0 under ?look=original): a denser core under the hull so the drone reads grounded
  float a = mix(1.0 - smoothstep(0.2, 1.0, r), pow(1.0 - smoothstep(0.0, 1.0, r), 1.4), blobCore) * blobAlpha;
  outColor = vec4(0.0, 0.0, 0.0, a);
}`;

/** GU47 IC-18 ion wake: a camera-facing ribbon with a per-vertex colour ramp, additive and above HDR white at the head. */
export const WAKE_VERTEX = /* glsl */ `
attribute vec3 wakeColor;
attribute float wakeAlpha;
out vec2 vUv;
out vec3 vColor;
out float vAlpha;
out float vCam;
void main() {
  vUv = uv;
  vCam = length((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
  vColor = wakeColor;
  vAlpha = wakeAlpha;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const WAKE_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vColor;
in float vAlpha;
in float vCam;
out vec4 outColor;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float core = pow(across, 0.6) + 1.4 * pow(across, 6.0);
  // GU47 phase 4: fade the ribbon where it passes the lens (it blew out a side of the 640 px strike frame)
  float a = clamp(core * vAlpha * wakeGain, 0.0, 4.0) * smoothstep(3.0, 10.0, vCam);
  outColor = vec4(vColor * a, min(a, 1.0));
}`;

/** GU47 IC-24 lane beacons: a dark post whose upper half glows in its district colour (per-vertex `beaconColor`) */
export const BEACON_VERTEX = /* glsl */ `
attribute vec3 beaconColor;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vBeacon;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(normalMatrix * normal);
  vBeacon = beaconColor;
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const BEACON_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec3 vBeacon;
in vec2 vUv;
out vec4 outColor;
${COMMON}
void main() {
  vec3 N = normalize(vNormal);
  gSun = 1.0;
  gWorld = vWorld;
  vec3 color = lit(vec3(0.08, 0.09, 0.12), N);
  float band = smoothstep(0.62, 0.7, vUv.y);
  float nearBeacon = mix(${BEACON_NEAR[2]}, 1.0, smoothstep(${f1(BEACON_NEAR[0])}, ${f1(BEACON_NEAR[1])}, length(vWorld - cameraPosition)));
  color += vBeacon * band * beaconGlow * (0.8 + 0.2 * sin(u_time * 3.0 + vWorld.x * 0.05)) * nearBeacon;
  outColor = vec4(applyFog(color, vWorld), 1.0);
}`;

/** Gantry banner: uv plus the distance to the camera, so the banner clears before it sweeps past the lens. */
export const HOLO_VERTEX = /* glsl */ `
out vec2 vUv;
out float vCam;
void main() {
  vUv = uv;
  vCam = length((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Holographic race gantry banner graded through the 16^3 cyber-neon strip LUT (`createGradingLut("cyber-neon")`). */
export const HOLO_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vCam;
out vec4 outColor;
vec3 applyLut16(vec3 c) {
  vec3 cl = clamp(c, 0.0, 1.0);
  float bSlice = cl.b * 15.0;
  float b0 = floor(bSlice);
  float b1 = min(15.0, b0 + 1.0);
  vec2 uv0 = vec2((b0 * 16.0 + cl.r * 15.0 + 0.5) / 256.0, (cl.g * 15.0 + 0.5) / 16.0);
  vec2 uv1 = vec2((b1 * 16.0 + cl.r * 15.0 + 0.5) / 256.0, (cl.g * 15.0 + 0.5) / 16.0);
  return mix(textureLod(lutMap, uv0, 0.0).rgb, textureLod(lutMap, uv1, 0.0).rgb, fract(bSlice));
}
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float edge = max(abs(c.x), abs(c.y));
  float frame = smoothstep(0.76, 0.90, edge) * (1.0 - smoothstep(0.92, 1.0, edge));
  float chevFlow = fract(vUv.x * 6.0 - abs(c.y) * 0.65 - u_time * 1.4);
  float chev = smoothstep(0.18, 0.34, chevFlow) * (1.0 - smoothstep(0.54, 0.72, chevFlow)) * (1.0 - smoothstep(0.62, 0.88, abs(c.y)));
  float scan = 0.80 + 0.20 * sin(vUv.y * 56.0 + u_time * 8.0);
  float a = (frame * 0.95 + chev * 0.65 + 0.14 * (1.0 - smoothstep(0.0, 0.94, edge))) * scan;
  vec3 raw = clamp(bannerColor * (0.65 + 0.75 * chev) + vec3(0.12, 0.36, 0.55) * frame, 0.0, 1.0);
  a *= smoothstep(bannerNear.x, bannerNear.y, vCam);
  vec3 graded = applyLut16(raw) * bannerGain;
  outColor = vec4(graded * a, min(a, 1.0));
}`;

/** 8x4 sprite-sheet flipbook burst shader sampling `createFlipbookAtlas("plasma" | "sparks")`. */
export const FLIPBOOK_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
vec3 srgbToLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec4 sampleFlip(float idx, vec2 uv) {
  float col = mod(idx, 8.0);
  float row = floor(idx / 8.0);
  vec2 cellUv = (vec2(col, row) + clamp(uv, 0.02, 0.98)) / vec2(8.0, 4.0);
  return textureLod(atlasMap, cellUv, 0.0);
}
void main() {
  float p = clamp(flipProgress, 0.0, 0.999);
  float f = p * 31.0;
  float f0 = floor(f);
  float f1 = min(31.0, f0 + 1.0);
  vec4 texel = mix(sampleFlip(f0, vUv), sampleFlip(f1, vUv), fract(f));
  float alpha = texel.a * (1.0 - smoothstep(0.76, 1.0, p));
  vec3 col = srgbToLin(texel.rgb) * flipTint * flipGain;
  outColor = vec4(col * alpha, alpha);
}`;

/** 6.4.2 Subtle rising thermal heat-haze shimmer columns flanking outer reactor rails & canyon thermal vents. */
export const THERMAL_HAZE_VERTEX = /* glsl */ `
out vec2 vUv;
out float vSeed;
out float vDistFade;
void main() {
  float seed = normal.z;
  vec3 span = vec3(92.0, 1.0, 92.0);
  vec3 shifted = position - hazeCenter + span * 0.5;
  vec3 wrapped = mod(shifted, span) - span * 0.5;
  vec3 basePos = vec3(hazeCenter.x + wrapped.x, hazeCenter.y - 1.2 + position.y * 0.08, hazeCenter.z + wrapped.z);
  vec3 toCam = normalize(cameraPosition - basePos);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  float wobble = sin(u_time * (2.8 + seed * 2.2) + uv.y * 8.5 + seed * 19.0) * 0.32 * uv.y;
  float width = mix(1.9, 3.6, seed);
  float height = mix(6.5, 13.5, fract(seed * 7.3));
  vec3 worldPos = basePos + right * (normal.x * width + wobble) + vec3(0.0, (normal.y * 0.5 + 0.5) * height, 0.0);
  vUv = uv;
  vSeed = seed;
  float dist = length(worldPos - cameraPosition);
  vDistFade = smoothstep(7.0, 22.0, dist) * (1.0 - smoothstep(55.0, 96.0, dist));
  gl_Position = modelViewProjectionMatrix * vec4(worldPos, 1.0);
}`;

export const THERMAL_HAZE_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vSeed;
in float vDistFade;
out vec4 outColor;
void main() {
  float xFade = 1.0 - smoothstep(0.18, 1.0, abs(vUv.x * 2.0 - 1.0));
  float yFade = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
  float waveA = sin(vUv.y * 22.0 - u_time * (5.2 + vSeed * 2.5) + sin(vUv.x * 7.0 + u_time * 2.1) * 1.6);
  float waveB = sin(vUv.y * 41.0 - u_time * 8.4 + vSeed * 31.0);
  float shimmer = pow(max(0.0, 0.5 + 0.35 * waveA + 0.15 * waveB), 2.4);
  float a = shimmer * xFade * yFade * vDistFade * hazeIntensity * 0.26;
  if (a < 0.005) discard;
  vec3 warmHaze = mix(vec3(1.0, 0.52, 0.18), vec3(1.0, 0.84, 0.56), shimmer);
  vec3 col = mix(warmHaze, vec3(0.42, 0.88, 1.0), smoothstep(0.72, 0.96, vSeed) * 0.35);
  outColor = vec4(col * a * 1.45, a);
}`;

/** 6.4.2 Depth-bouncing incandescent plasma vent sparks erupting along canyon walls & bouncing off the canyon floor. */
export const PLASMA_SPARKS_VERTEX = /* glsl */ `
out vec2 vUv;
out float vHeat;
out float vSeed;
void main() {
  float seed = normal.z;
  float rate = 0.42 + fract(seed * 5.7) * 0.48;
  float life = fract(u_time * rate + seed);
  vec3 span = vec3(84.0, 1.0, 84.0);
  vec3 drift = vec3(
    sin(seed * 23.1) * life * 5.5,
    0.0,
    cos(seed * 17.9) * life * 5.5
  );
  vec3 shifted = position + drift - sparkCenter + span * 0.5;
  vec3 wrapped = mod(shifted, span) - span * 0.5;
  // Elastic 3-bounce parabolic arc off the local track/floor plane!
  float bounceWave = abs(sin(life * 7.85398));
  float decay = exp(-life * 1.45);
  float peakH = mix(3.4, 9.8, fract(seed * 11.3));
  float yBounce = bounceWave * peakH * decay;
  vec3 center = vec3(sparkCenter.x + wrapped.x, sparkCenter.y - 0.65 + yBounce, sparkCenter.z + wrapped.z);
  vec3 toCam = normalize(cameraPosition - center);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 up = cross(toCam, right);
  float sizeW = mix(0.065, 0.14, fract(seed * 3.1)) * (1.0 + sparkBoost * 0.35);
  float sizeH = sizeW * (1.3 + 2.4 * abs(cos(life * 7.85398)) * decay);
  vec3 worldPos = center + right * (normal.x * sizeW) + up * (normal.y * sizeH);
  vUv = uv;
  vHeat = (1.0 - smoothstep(0.65, 1.0, life)) * (0.65 + 0.35 * bounceWave) * (1.0 + sparkBoost * 0.45);
  vSeed = seed;
  gl_Position = modelViewProjectionMatrix * vec4(worldPos, 1.0);
}`;

export const PLASMA_SPARKS_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vHeat;
in float vSeed;
out vec4 outColor;
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float core = pow(max(1.0 - r2, 0.0), 2.4);
  float halo = pow(max(1.0 - r2, 0.0), 1.1) * 0.45;
  vec3 plasmaWarm = mix(vec3(1.0, 0.44, 0.08), vec3(1.0, 0.94, 0.72), core);
  vec3 plasmaCyan = mix(vec3(0.14, 0.86, 1.0), vec3(0.92, 0.99, 1.0), core);
  vec3 col = mix(plasmaWarm, plasmaCyan, step(0.76, vSeed));
  float a = (core + halo) * vHeat;
  outColor = vec4(col * a * 2.1, min(a, 1.0));
}`;
