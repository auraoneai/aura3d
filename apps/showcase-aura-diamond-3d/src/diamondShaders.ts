/**
 * Paired GLSL 300 es + WGSL custom materials for Aura Diamond 3D (`backend: "auto"` WebGPU + WebGL2 parity).
 *
 * Rules enforced:
 * - Never redeclare `spec.uniforms` in GLSL (injected by the engine prelude).
 * - WGSL stages start with `/* @aura3d-bindings *\/` via `wgslStage(...)`, read scalar/vector uniforms from
 *   `aura.u_<name>`, wrap clip positions in `a3dRasterPosition(...)`, and use safe `a3dPow` / ascending `smoothstep`.
 */
import type { material } from "@aura3d/engine";
import {
  WGSL_CLIP,
  WGSL_ENVIRONMENT_FOG,
  WGSL_MATH,
  WGSL_NOISE,
  wgslStage
} from "../../showcase-port-shared/wgsl-twins";

export type CustomMaterialSpec = Parameters<typeof material.custom>[0];

function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full = clean.length === 3
    ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
    : clean;
  const n = Number.parseInt(full, 16);
  const toLin = (shift: number): number => {
    const c = ((n >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [toLin(16), toLin(8), toLin(0)];
}

const STANDARD_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const STANDARD_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct DiaVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> DiaVarying {
  var out: DiaVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export interface BallparkTurfOptions {
  readonly grassHex: string;
  readonly stripeHex: string;
  readonly sheenHex: string;
  readonly sunDir: readonly [number, number, number];
  readonly sunHex: string;
  readonly isNight: boolean;
}

/**
 * MLB broadcast alternating mowed ballpark turf shader (paired GLSL 300 es + WGSL):
 * - Crisp 7.5 m parallel outfield mowing stripes + subtle diagonal checkerboard cross-cut
 * - Opposing mower-roll blade-lean normal anisotropy so sunlit and against-the-grain lanes separate cleanly
 * - Organic grass micro-blade texture, grazing velvet microfiber sheen, and real PCSS sun cast shadows (`#include <a3d_shadow>`)
 */
export function ballparkTurfShaderSpec(opts: BallparkTurfOptions): CustomMaterialSpec {
  const darkCol = hexToLinearRgb(opts.grassHex);
  const lightCol = hexToLinearRgb(opts.stripeHex);
  const sheenCol = hexToLinearRgb(opts.sheenHex);
  const sunCol = hexToLinearRgb(opts.sunHex);

  const fragmentGlsl = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float diaH21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float diaVnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(diaH21(i), diaH21(i + vec2(1.0, 0.0)), u.x),
    mix(diaH21(i + vec2(0.0, 1.0)), diaH21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  // Outfield 7.5 m center-field broadcast mowing lanes + subtle 45-deg ballpark diamond checkerboard
  float laneX = vWorld.x / 7.5;
  float fwX = clamp(fwidth(laneX) * 1.15 + 0.015, 0.015, 0.35);
  float stripeX = smoothstep(-fwX, fwX, cos(laneX * 3.14159265));

  float diagCoord = (vWorld.x + vWorld.z) * 0.70710678 / 8.5;
  float fwD = clamp(fwidth(diagCoord) * 1.15 + 0.015, 0.015, 0.35);
  float stripeD = smoothstep(-fwD, fwD, cos(diagCoord * 3.14159265));

  float inFieldMask = 1.0 - smoothstep(22.0, 38.0, length(vWorld.xz - vec2(0.0, -13.0)));
  float mowMix = clamp(mix(stripeX * 0.84 + stripeD * 0.16, stripeX * 0.58 + stripeD * 0.42, inFieldMask), 0.0, 1.0);

  // Multi-scale organic grass blades & subtle ballpark meadow variation (zero harsh salt noise)
  float macro = diaVnoise(vWorld.xz * 0.075);
  float clump = diaVnoise(vWorld.xz * 0.65);
  float blade = diaVnoise(vWorld.xz * 3.8) * 0.55 + diaVnoise(vWorld.xz * 9.5 + vec2(3.7, -2.1)) * 0.45;

  // Opposing mower-roll normal anisotropy creates authentic broadcast brightness separation
  float leanX = mix(-0.16, 0.16, stripeX);
  float leanZ = mix(-0.07, 0.07, stripeD);
  vec3 N = normalize(vec3(leanX + (blade - 0.5) * 0.08, 1.0, leanZ + (clump - 0.5) * 0.06));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDir);

  float shadow = a3dSunShadowAuto(vWorld, vec3(0.0, 1.0, 0.0));
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = clamp(max(dot(N, V), 0.0), 0.0, 1.0);

  vec3 darkLane = darkGrass * vec3(0.76, 0.84, 0.78);
  vec3 lightLane = lightGrass * vec3(1.18, 1.24, 0.96);
  vec3 albedo = mix(darkLane, lightLane, mowMix);
  albedo *= 0.88 + 0.16 * blade + 0.08 * (clump - 0.5) + 0.06 * (macro - 0.5);

  // Grazing velvety grass microfiber sheen (brighter on toward-camera mower cut)
  float sheen = pow(1.0 - ndotv, 3.0) * (0.14 + 0.14 * mowMix);
  vec3 skyFill = nightFlag > 0.5 ? vec3(0.18, 0.24, 0.34) : vec3(0.28, 0.36, 0.46);
  vec3 direct = sunColor * (nightFlag > 0.5 ? 0.92 : 1.15) * (0.36 + 0.64 * ndotl) * shadow;
  vec3 lit = albedo * (skyFill * 0.52 + direct) + sheenColor * (sheen * 0.28 * (0.45 + 0.55 * shadow));
  outColor = vec4(lit, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG, "#include <a3d_scene>", "#include <a3d_shadow>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _uv = vUv;
  let laneX = vWorld.x / 7.5;
  let fwX = clamp(fwidth(laneX) * 1.15 + 0.015, 0.015, 0.35);
  let stripeX = smoothstep(-fwX, fwX, cos(laneX * 3.14159265));

  let diagCoord = (vWorld.x + vWorld.z) * 0.70710678 / 8.5;
  let fwD = clamp(fwidth(diagCoord) * 1.15 + 0.015, 0.015, 0.35);
  let stripeD = smoothstep(-fwD, fwD, cos(diagCoord * 3.14159265));

  let inFieldMask = 1.0 - smoothstep(22.0, 38.0, length(vWorld.xz - vec2<f32>(0.0, -13.0)));
  let mowMix = clamp(mix(stripeX * 0.84 + stripeD * 0.16, stripeX * 0.58 + stripeD * 0.42, inFieldMask), 0.0, 1.0);

  let macroNoise = a3dValueNoise2(vWorld.xz * 0.075);
  let clump = a3dValueNoise2(vWorld.xz * 0.65);
  let blade = a3dValueNoise2(vWorld.xz * 3.8) * 0.55 + a3dValueNoise2(vWorld.xz * 9.5 + vec2<f32>(3.7, -2.1)) * 0.45;

  let leanX = mix(-0.16, 0.16, stripeX);
  let leanZ = mix(-0.07, 0.07, stripeD);
  let N = normalize(vec3<f32>(leanX + (blade - 0.5) * 0.08, 1.0, leanZ + (clump - 0.5) * 0.06));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let hasSceneSun = length(aura.u_a3dSunDirection) > 0.1;
  let L = a3dSafeNormalize3(select(aura.u_sunDir, aura.u_a3dSunDirection, hasSceneSun), vec3<f32>(0.0, 1.0, 0.0));

  let shadow = a3dSunShadowPx(vWorld, vec3<f32>(0.0, 1.0, 0.0), L, fragCoord.xy);
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = clamp(max(dot(N, V), 0.0), 0.0, 1.0);

  let darkLane = aura.u_darkGrass * vec3<f32>(0.76, 0.84, 0.78);
  let lightLane = aura.u_lightGrass * vec3<f32>(1.18, 1.24, 0.96);
  var albedo = mix(darkLane, lightLane, mowMix);
  albedo = albedo * (0.88 + 0.16 * blade + 0.08 * (clump - 0.5) + 0.06 * (macroNoise - 0.5));

  let sheen = a3dPow(1.0 - ndotv, 3.0) * (0.14 + 0.14 * mowMix);
  let skyFill = select(vec3<f32>(0.28, 0.36, 0.46), vec3<f32>(0.18, 0.24, 0.34), aura.u_nightFlag > 0.5);
  let direct = aura.u_sunColor * select(1.15, 0.92, aura.u_nightFlag > 0.5) * (0.36 + 0.64 * ndotl) * shadow;
  let lit = albedo * (skyFill * 0.52 + direct) + aura.u_sheenColor * (sheen * 0.28 * (0.45 + 0.55 * shadow));
  let fogged = a3dApplyEnvironmentFog(lit, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      darkGrass: { type: "color3", value: darkCol },
      lightGrass: { type: "color3", value: lightCol },
      sheenColor: { type: "color3", value: sheenCol },
      sunDir: { type: "vec3", value: [...opts.sunDir] },
      sunColor: { type: "color3", value: sunCol },
      nightFlag: { type: "f32", value: opts.isNight ? 1 : 0 }
    },
    receiveShadow: true,
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL deep-space cosmic nebula & multi-scale twinkling starfield sky dome shader
 * for Lunar Stadium. Renders sweeping indigo/cyan/violet emission filaments + realistic color-temperature stars.
 */
export function lunarNebulaSkyShaderSpec(): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float nebH21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float nebH31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float nebNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(nebH21(i), nebH21(i + vec2(1.0, 0.0)), u.x),
    mix(nebH21(i + vec2(0.0, 1.0)), nebH21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float nebFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * nebNoise(p);
    p = p * 2.04 + vec2(13.7, -9.2);
    a *= 0.5;
  }
  return s;
}
float starLayer(vec3 dir, float scale, float density, float t) {
  vec3 cell = floor(dir * scale);
  vec3 f = fract(dir * scale) - 0.5;
  float rnd = nebH31(cell);
  if (rnd < 1.0 - density) return 0.0;
  vec3 jitter = vec3(nebH31(cell + 17.1), nebH31(cell + 31.7), nebH31(cell + 53.3)) - 0.5;
  float d = length(f - jitter * 0.55);
  float core = smoothstep(0.24, 0.02, d);
  float twinkle = 0.72 + 0.28 * sin(t * (1.8 + rnd * 4.5) + rnd * 62.83);
  return core * core * twinkle * (0.45 + 1.15 * fract(rnd * 27.3));
}

void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float above = smoothstep(-0.04, 0.14, dir.y);
  // Galactic plane tilted across the lunar stadium sky behind center field
  vec3 galAxis = normalize(vec3(0.32, 0.84, 0.44));
  float galLat = dot(dir, galAxis);
  float milkyBand = exp(-galLat * galLat * 6.5);

  vec2 skyUv = vec2(atan(dir.x, -dir.z) * 1.45, dir.y * 3.1);
  float warp = nebFbm(skyUv * 1.25 + vec2(0.0, uTime * 0.008));
  float cloudA = nebFbm(skyUv * 2.1 + vec2(warp * 1.8, -warp * 1.1));
  float cloudB = nebFbm(skyUv * 3.7 - vec2(warp * 1.4, warp * 1.6));
  float dustLane = smoothstep(0.46, 0.74, nebFbm(skyUv * 4.2 + vec2(2.3, -1.7)));

  vec3 spaceVoid = vec3(0.006, 0.009, 0.022);
  vec3 indigoGlow = vec3(0.07, 0.13, 0.36) * smoothstep(0.28, 0.82, cloudA) * (0.42 + 0.95 * milkyBand);
  vec3 cyanNebula = vec3(0.08, 0.42, 0.56) * smoothstep(0.48, 0.86, cloudB) * milkyBand * 0.95;
  vec3 violetNebula = vec3(0.38, 0.12, 0.52) * smoothstep(0.44, 0.84, cloudA * 0.65 + cloudB * 0.55) * (0.35 + 0.85 * milkyBand);
  vec3 goldCore = vec3(0.55, 0.32, 0.14) * smoothstep(0.62, 0.92, cloudA * cloudB * 1.8) * milkyBand * 0.85;

  vec3 nebula = (indigoGlow + cyanNebula + violetNebula + goldCore) * (1.0 - dustLane * 0.55);

  // Multi-scale crisp pinprick stars with realistic stellar color temperatures
  float sSmall = starLayer(dir, 140.0, 0.055, uTime);
  float sMed = starLayer(dir, 78.0, 0.032, uTime);
  float sBright = starLayer(dir, 42.0, 0.014, uTime);
  float temp = nebH31(floor(dir * 78.0) + vec3(9.4));
  vec3 starTint = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.86, 0.68), temp);
  vec3 stars = vec3(0.88, 0.93, 1.0) * (sSmall * 0.85) + starTint * (sMed * 1.35 + sBright * 2.1);

  vec3 col = spaceVoid + (nebula + stars) * above;
  outColor = vec4(col, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE], /* wgsl */ `
fn nebFbm(p0: vec2<f32>) -> f32 {
  var s = 0.0;
  var a = 0.5;
  var p = p0;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * a3dValueNoise2(p);
    p = p * 2.04 + vec2<f32>(13.7, -9.2);
    a = a * 0.5;
  }
  return s;
}
fn starLayer(dir: vec3<f32>, scale: f32, density: f32, t: f32) -> f32 {
  let cell = floor(dir * scale);
  let f = fract(dir * scale) - vec3<f32>(0.5);
  let rnd = a3dHash31(cell);
  if (rnd < 1.0 - density) { return 0.0; }
  let jitter = vec3<f32>(
    a3dHash31(cell + vec3<f32>(17.1)),
    a3dHash31(cell + vec3<f32>(31.7)),
    a3dHash31(cell + vec3<f32>(53.3))
  ) - vec3<f32>(0.5);
  let d = length(f - jitter * 0.55);
  let core = 1.0 - smoothstep(0.02, 0.24, d);
  let twinkle = 0.72 + 0.28 * sin(t * (1.8 + rnd * 4.5) + rnd * 62.83);
  return core * core * twinkle * (0.45 + 1.15 * fract(rnd * 27.3));
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _uv = vUv;
  let dir = a3dSafeNormalize3(vWorld - aura.u_cameraPosition, vec3<f32>(0.0, 1.0, 0.0));
  let above = smoothstep(-0.04, 0.14, dir.y);
  let galAxis = normalize(vec3<f32>(0.32, 0.84, 0.44));
  let galLat = dot(dir, galAxis);
  let milkyBand = exp(-galLat * galLat * 6.5);

  let skyUv = vec2<f32>(atan2(dir.x, -dir.z) * 1.45, dir.y * 3.1);
  let warp = nebFbm(skyUv * 1.25 + vec2<f32>(0.0, aura.u_time * 0.008));
  let cloudA = nebFbm(skyUv * 2.1 + vec2<f32>(warp * 1.8, -warp * 1.1));
  let cloudB = nebFbm(skyUv * 3.7 - vec2<f32>(warp * 1.4, warp * 1.6));
  let dustLane = smoothstep(0.46, 0.74, nebFbm(skyUv * 4.2 + vec2<f32>(2.3, -1.7)));

  let spaceVoid = vec3<f32>(0.006, 0.009, 0.022);
  let indigoGlow = vec3<f32>(0.07, 0.13, 0.36) * smoothstep(0.28, 0.82, cloudA) * (0.42 + 0.95 * milkyBand);
  let cyanNebula = vec3<f32>(0.08, 0.42, 0.56) * smoothstep(0.48, 0.86, cloudB) * milkyBand * 0.95;
  let violetNebula = vec3<f32>(0.38, 0.12, 0.52) * smoothstep(0.44, 0.84, cloudA * 0.65 + cloudB * 0.55) * (0.35 + 0.85 * milkyBand);
  let goldCore = vec3<f32>(0.55, 0.32, 0.14) * smoothstep(0.62, 0.92, cloudA * cloudB * 1.8) * milkyBand * 0.85;

  let nebula = (indigoGlow + cyanNebula + violetNebula + goldCore) * (1.0 - dustLane * 0.55);

  let sSmall = starLayer(dir, 140.0, 0.055, aura.u_time);
  let sMed = starLayer(dir, 78.0, 0.032, aura.u_time);
  let sBright = starLayer(dir, 42.0, 0.014, aura.u_time);
  let temp = a3dHash31(floor(dir * 78.0) + vec3<f32>(9.4));
  let starTint = mix(vec3<f32>(0.76, 0.88, 1.0), vec3<f32>(1.0, 0.86, 0.68), temp);
  let stars = vec3<f32>(0.88, 0.93, 1.0) * (sSmall * 0.85) + starTint * (sMed * 1.35 + sBright * 2.1);

  let col = spaceVoid + (nebula + stars) * above;
  return vec4<f32>(col, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {},
    depthWrite: false,
    side: "double"
  };
}
