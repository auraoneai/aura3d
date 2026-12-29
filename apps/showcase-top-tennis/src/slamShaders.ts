/**
 * Paired GLSL 300 es + WGSL custom materials for Aura Slam 3D (`apps/showcase-top-tennis/`, WebGPU + WebGL2 parity).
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
  WGSL_INSTANCE_INPUTS,
  WGSL_MATH,
  WGSL_NOISE,
  wgslStage
} from "../../showcase-port-shared/wgsl-twins";

export type CustomMaterialSpec = Parameters<typeof material.custom>[0];

export function hexToLinearRgb(hex: string): [number, number, number] {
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
struct SlamVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SlamVarying {
  var out: SlamVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export interface SlamCourtSurfaceOptions {
  readonly baseHex: string;
  readonly altHex: string;
  /** 0 = hard/desert/beach silica acrylic, 1 = red crushed-brick clay, 2 = Wimbledon mowed grass, 3 = lunar basalt regolith */
  readonly surfaceKind: 0 | 1 | 2 | 3;
  /** 1 for court/alley play surface, 0 for outer apron/ground */
  readonly isPlaySurface: boolean;
  readonly sunDir: readonly [number, number, number];
  readonly sunHex: string;
  readonly isNight: boolean;
}

/**
 * Paired GLSL 300 es + WGSL shadow-receiving (`#include <a3d_shadow>`) championship tennis court shader:
 * - Hard acrylic: non-repeating multi-scale silica micro-grain + subtle baseline footwork scuffs + crisp floodlight clearcoat
 * - Clay: crushed red-brick dust micro-grain + directional drag-brush sweeps + powdery baseline dust drift
 * - Grass: Wimbledon alternating mowed turf stripes + opposing blade-lean normal anisotropy + baseline wear
 * - Moon: cratered lunar basalt micro-grain / crisp cobalt tournament surface
 * Preserves razor-sharp ball contrast (`#d8ff3e`) and clean white regulation lines (`#fbfbf5`).
 */
export function slamCourtSurfaceShaderSpec(opts: SlamCourtSurfaceOptions): CustomMaterialSpec {
  const baseColor = hexToLinearRgb(opts.baseHex);
  const altColor = hexToLinearRgb(opts.altHex);
  const sunColor = hexToLinearRgb(opts.sunHex);

  const fragmentGlsl = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float slH21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float slNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(slH21(i), slH21(i + vec2(1.0, 0.0)), u.x),
    mix(slH21(i + vec2(0.0, 1.0)), slH21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 wp = vWorld.xz;
  vec3 N = normalize(vNormal);
  vec3 albedo = baseColor;
  float rough = 0.56;
  float specWeight = 0.22;
  float sheenWeight = 0.12;

  // Baseline footwork wear zones around z = +-11.9 m, x in [-4.5, 4.5]
  float baseZone = exp(-pow((abs(wp.y) - 11.6) * 0.62, 2.0)) * exp(-pow(wp.x * 0.24, 2.0)) * courtFlags.y;
  float macro = slNoise(wp * 0.31 + vec2(1.7, -3.3));
  float med = slNoise(wp * 2.15 + vec2(-4.2, 2.9));
  // Non-repeating rotated fine silica grain (breaks any screen-aligned repetition)
  vec2 rotP = vec2(wp.x * 0.809 - wp.y * 0.588, wp.x * 0.588 + wp.y * 0.809);
  float fine = slNoise(rotP * 14.5) * 0.6 + slNoise(wp * 33.0 + vec2(7.3, -5.1)) * 0.4;

  if (courtFlags.x < 0.5) {
    // Hard / Desert / Beach tournament silica-acrylic: isotropic micro-grain + subtle court scuff patina
    albedo = baseColor * (0.94 + 0.09 * fine + 0.04 * (macro - 0.5));
    albedo = mix(albedo, albedo * 1.12 + vec3(0.035), baseZone * 0.32 * med);
    rough = mix(0.46, 0.30, courtFlags.y) + (fine - 0.5) * 0.06;
    specWeight = mix(0.20, 0.38, courtFlags.y);
    sheenWeight = 0.08;
    N = normalize(vec3((fine - 0.5) * 0.055, 1.0, (med - 0.5) * 0.045));
  } else if (courtFlags.x < 1.5) {
    // Roland-Garros crushed red-brick clay: powdery terracotta dust + drag-brush sweep marks + baseline scuffs
    float dragBrush = slNoise(vec2(wp.x * 1.4, wp.y * 12.0 + macro * 1.2));
    float dustPatch = smoothstep(0.32, 0.78, macro * 0.65 + med * 0.35);
    vec3 dustTone = baseColor * vec3(1.16, 1.09, 1.02) + vec3(0.045, 0.025, 0.015);
    albedo = mix(baseColor * (0.90 + 0.14 * fine), dustTone, clamp(dustPatch * 0.32 + baseZone * 0.42, 0.0, 0.62));
    albedo *= 0.95 + 0.08 * dragBrush;
    rough = clamp(0.90 + (fine - 0.5) * 0.06, 0.80, 0.97);
    specWeight = 0.07;
    sheenWeight = 0.24;
    N = normalize(vec3((fine - 0.5) * 0.14, 1.0, (dragBrush - 0.5) * 0.12));
  } else if (courtFlags.x < 2.5) {
    // Wimbledon alternating mowed turf stripes (8 bands across 23.77 m length) + blade-lean anisotropy + worn baseline
    float sz = (wp.y + 11.885) / 2.971;
    float fw = clamp(fwidth(sz) * 1.2 + 0.015, 0.015, 0.35);
    float stripe = smoothstep(-fw, fw, cos(sz * 3.14159265));
    float blade = slNoise(wp * 6.5) * 0.55 + slNoise(rotP * 19.0) * 0.45;
    vec3 darkBand = altColor * vec3(0.80, 0.88, 0.82);
    vec3 lightBand = baseColor * vec3(1.14, 1.18, 0.96);
    albedo = mix(darkBand, lightBand, mix(0.4, stripe, courtFlags.y));
    albedo = mix(albedo, vec3(0.24, 0.20, 0.11), baseZone * 0.38 * (0.55 + 0.45 * med));
    albedo *= 0.91 + 0.15 * blade + 0.05 * (macro - 0.5);
    float lean = mix(-0.15, 0.15, stripe) * courtFlags.y;
    N = normalize(vec3((blade - 0.5) * 0.08, 1.0, lean + (med - 0.5) * 0.06));
    rough = 0.82;
    specWeight = 0.10;
    sheenWeight = 0.32;
  } else {
    // Lunar regolith apron / crisp cobalt lunar court
    float crater = smoothstep(0.68, 0.95, slNoise(wp * 0.65));
    albedo = baseColor * (0.91 + 0.14 * fine + 0.06 * (macro - 0.5));
    albedo = mix(albedo, altColor * 0.82, crater * (1.0 - courtFlags.y) * 0.38);
    rough = mix(0.92, 0.34, courtFlags.y);
    specWeight = mix(0.08, 0.36, courtFlags.y);
    sheenWeight = mix(0.18, 0.10, courtFlags.y);
    N = normalize(vec3((fine - 0.5) * mix(0.16, 0.05, courtFlags.y), 1.0, (med - 0.5) * mix(0.14, 0.04, courtFlags.y)));
  }

  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDir);
  vec3 H = normalize(L + V);

  float shadow = a3dSunShadowAuto(vWorld, vec3(0.0, 1.0, 0.0));
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = clamp(max(dot(N, V), 0.0), 0.0, 1.0);
  float ndoth = max(dot(N, H), 0.0);

  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.5);
  float specPow = mix(96.0, 18.0, rough);
  float spec = pow(ndoth, specPow) * specWeight * (0.35 + 0.65 * shadow);
  float sheen = pow(1.0 - ndotv, 3.0) * sheenWeight;

  // Gentle broadcast stadium vignette across outer apron (keeps court center bright & crisp)
  vec2 normCourt = wp / vec2(16.0, 18.0);
  float focus = 1.0 - 0.12 * clamp(dot(normCourt, normCourt) * 0.4, 0.0, 1.0);

  vec3 ambientFill = courtFlags.z > 0.5 ? vec3(0.24, 0.30, 0.42) : vec3(0.32, 0.37, 0.45);
  vec3 direct = sunColor * (courtFlags.z > 0.5 ? 0.94 : 1.08) * (0.34 + 0.66 * ndotl) * shadow;
  vec3 lit = albedo * (ambientFill * 0.58 + direct) * focus
           + sunColor * spec
           + mix(albedo, sunColor, 0.35) * (sheen + fresnel * specWeight * 0.35);
  a3dWriteSsrMaterial(N, vWorld, rough);
  outColor = vec4(lit, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG, "#include <a3d_scene>", "#include <a3d_shadow>", "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let wp = vWorld.xz;
  var N = normalize(vNormal);
  var albedo = aura.u_baseColor;
  var rough = 0.56;
  var specWeight = 0.22;
  var sheenWeight = 0.12;

  let baseZone = exp(-a3dPow((abs(wp.y) - 11.6) * 0.62, 2.0)) * exp(-a3dPow(wp.x * 0.24, 2.0)) * aura.u_courtFlags.y;
  let macroNoise = a3dValueNoise2(wp * 0.31 + vec2<f32>(1.7, -3.3));
  let med = a3dValueNoise2(wp * 2.15 + vec2<f32>(-4.2, 2.9));
  let rotP = vec2<f32>(wp.x * 0.809 - wp.y * 0.588, wp.x * 0.588 + wp.y * 0.809);
  let fine = a3dValueNoise2(rotP * 14.5) * 0.6 + a3dValueNoise2(wp * 33.0 + vec2<f32>(7.3, -5.1)) * 0.4;

  if (aura.u_courtFlags.x < 0.5) {
    albedo = aura.u_baseColor * (0.94 + 0.09 * fine + 0.04 * (macroNoise - 0.5));
    albedo = mix(albedo, albedo * 1.12 + vec3<f32>(0.035), baseZone * 0.32 * med);
    rough = mix(0.46, 0.30, aura.u_courtFlags.y) + (fine - 0.5) * 0.06;
    specWeight = mix(0.20, 0.38, aura.u_courtFlags.y);
    sheenWeight = 0.08;
    N = normalize(vec3<f32>((fine - 0.5) * 0.055, 1.0, (med - 0.5) * 0.045));
  } else if (aura.u_courtFlags.x < 1.5) {
    let dragBrush = a3dValueNoise2(vec2<f32>(wp.x * 1.4, wp.y * 12.0 + macroNoise * 1.2));
    let dustPatch = smoothstep(0.32, 0.78, macroNoise * 0.65 + med * 0.35);
    let dustTone = aura.u_baseColor * vec3<f32>(1.16, 1.09, 1.02) + vec3<f32>(0.045, 0.025, 0.015);
    albedo = mix(aura.u_baseColor * (0.90 + 0.14 * fine), dustTone, clamp(dustPatch * 0.32 + baseZone * 0.42, 0.0, 0.62));
    albedo = albedo * (0.95 + 0.08 * dragBrush);
    rough = clamp(0.90 + (fine - 0.5) * 0.06, 0.80, 0.97);
    specWeight = 0.07;
    sheenWeight = 0.24;
    N = normalize(vec3<f32>((fine - 0.5) * 0.14, 1.0, (dragBrush - 0.5) * 0.12));
  } else if (aura.u_courtFlags.x < 2.5) {
    let sz = (wp.y + 11.885) / 2.971;
    let fw = clamp(fwidth(sz) * 1.2 + 0.015, 0.015, 0.35);
    let stripe = smoothstep(-fw, fw, cos(sz * 3.14159265));
    let blade = a3dValueNoise2(wp * 6.5) * 0.55 + a3dValueNoise2(rotP * 19.0) * 0.45;
    let darkBand = aura.u_altColor * vec3<f32>(0.80, 0.88, 0.82);
    let lightBand = aura.u_baseColor * vec3<f32>(1.14, 1.18, 0.96);
    albedo = mix(darkBand, lightBand, mix(0.4, stripe, aura.u_courtFlags.y));
    albedo = mix(albedo, vec3<f32>(0.24, 0.20, 0.11), baseZone * 0.38 * (0.55 + 0.45 * med));
    albedo = albedo * (0.91 + 0.15 * blade + 0.05 * (macroNoise - 0.5));
    let lean = mix(-0.15, 0.15, stripe) * aura.u_courtFlags.y;
    N = normalize(vec3<f32>((blade - 0.5) * 0.08, 1.0, lean + (med - 0.5) * 0.06));
    rough = 0.82;
    specWeight = 0.10;
    sheenWeight = 0.32;
  } else {
    let crater = smoothstep(0.68, 0.95, a3dValueNoise2(wp * 0.65));
    albedo = aura.u_baseColor * (0.91 + 0.14 * fine + 0.06 * (macroNoise - 0.5));
    albedo = mix(albedo, aura.u_altColor * 0.82, crater * (1.0 - aura.u_courtFlags.y) * 0.38);
    rough = mix(0.92, 0.34, aura.u_courtFlags.y);
    specWeight = mix(0.08, 0.36, aura.u_courtFlags.y);
    sheenWeight = mix(0.18, 0.10, aura.u_courtFlags.y);
    N = normalize(vec3<f32>((fine - 0.5) * mix(0.16, 0.05, aura.u_courtFlags.y), 1.0, (med - 0.5) * mix(0.14, 0.04, aura.u_courtFlags.y)));
  }

  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let hasSceneSun = length(aura.u_a3dSunDirection) > 0.1;
  let L = a3dSafeNormalize3(select(aura.u_sunDir, aura.u_a3dSunDirection, hasSceneSun), vec3<f32>(0.0, 1.0, 0.0));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));

  let shadow = a3dSunShadowPx(vWorld, vec3<f32>(0.0, 1.0, 0.0), L, fragCoord.xy);
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = clamp(max(dot(N, V), 0.0), 0.0, 1.0);
  let ndoth = max(dot(N, H), 0.0);

  let fresnel = 0.04 + 0.96 * a3dPow(1.0 - ndotv, 4.5);
  let specPow = mix(96.0, 18.0, rough);
  let spec = a3dPow(ndoth, specPow) * specWeight * (0.35 + 0.65 * shadow);
  let sheen = a3dPow(1.0 - ndotv, 3.0) * sheenWeight;

  let normCourt = wp / vec2<f32>(16.0, 18.0);
  let focus = 1.0 - 0.12 * clamp(dot(normCourt, normCourt) * 0.4, 0.0, 1.0);

  let ambientFill = select(vec3<f32>(0.32, 0.37, 0.45), vec3<f32>(0.24, 0.30, 0.42), aura.u_courtFlags.z > 0.5);
  let direct = aura.u_sunColor * select(1.08, 0.94, aura.u_courtFlags.z > 0.5) * (0.34 + 0.66 * ndotl) * shadow;
  let lit = albedo * (ambientFill * 0.58 + direct) * focus
          + aura.u_sunColor * spec
          + mix(albedo, aura.u_sunColor, 0.35) * (sheen + fresnel * specWeight * 0.35);
  let fogged = a3dApplyEnvironmentFog(lit, vWorld, fragCoord.xy);
  a3dWriteSsrMaterial(N, vWorld, rough);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      baseColor: { type: "color3", value: baseColor },
      altColor: { type: "color3", value: altColor },
      sunDir: { type: "vec3", value: [...opts.sunDir] },
      sunColor: { type: "color3", value: sunColor },
      courtFlags: { type: "vec3", value: [opts.surfaceKind, opts.isPlaySurface ? 1 : 0, opts.isNight ? 1 : 0] }
    },
    receiveShadow: true,
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL GPU-animated stadium spectator shader for Aura Slam's `createCrowd` (`crowd-bodies`, `crowd-heads`).
 * Preserves per-vertex `a_color` (collar, sleeves, hair cap, trousers) + `instanceColor` (shirt/skin tint) + `instanceMatrix`
 * (live ball-following head yaw & stand rise), layering continuous stadium sway, ripple wave & amplified point-won cheers.
 */
export function slamSpectatorCrowdShaderSpec(isHead: boolean): CustomMaterialSpec {
  const vertexGlsl = /* glsl */ `
// @aura3d-tsl-attributes:a_color
layout(location = 4) in vec4 a_color;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vColor;
float slamCrowdH21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  mat4 inst = instanceMatrix;
  vec3 origin = inst[3].xyz;
  float seed = slamCrowdH21(origin.xz * 1.43 + vec2(origin.y * 2.1, 3.9));
  float phase = seed * 6.2831853 + origin.x * 0.35 + origin.z * 0.31;
  float headMode = crowdParams.y;
  float upper = headMode > 0.5 ? 1.0 : smoothstep(0.02, 0.42, position.y);
  float cheer = clamp(crowdParams.x, 0.0, 1.2);

  float wave = pow(0.5 + 0.5 * sin(uTime * 1.85 - (origin.x + origin.z) * 0.28), 3.0);
  float sway = sin(uTime * (1.8 + seed * 1.3) + phase) * (0.022 + 0.036 * cheer) * upper;
  float bounce = abs(sin(uTime * (3.1 + seed * 2.4) + phase)) * (0.022 + 0.095 * cheer) * upper
               + wave * (0.028 + 0.065 * cheer) * upper;
  float lean = cos(uTime * (1.5 + seed) + phase * 0.6) * (0.016 + 0.024 * cheer) * upper;

  vec3 pos = position;
  pos.x += sway;
  pos.y += bounce;
  pos.z += lean;

  vec4 w = modelMatrix * inst * vec4(pos, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(normalMatrix * (mat3(inst) * normal));
  vColor = a_color.rgb * instanceColor.rgb;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP, WGSL_MATH], /* wgsl */ `
struct SlamCrowdVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vColor: vec3<f32>,
};
fn slamCrowdH21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(4) a_color: vec4<f32>,
  ${WGSL_INSTANCE_INPUTS},
  @location(12) a_instanceColor: vec4<f32>
) -> SlamCrowdVarying {
  var out: SlamCrowdVarying;
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let origin = a_instanceMatrix3.xyz;
  let seed = slamCrowdH21(origin.xz * 1.43 + vec2<f32>(origin.y * 2.1, 3.9));
  let phase = seed * 6.2831853 + origin.x * 0.35 + origin.z * 0.31;
  let upper = select(smoothstep(0.02, 0.42, a_position.y), 1.0, aura.u_crowdParams.y > 0.5);
  let cheer = clamp(aura.u_crowdParams.x, 0.0, 1.2);

  let wave = a3dPow(0.5 + 0.5 * sin(aura.u_time * 1.85 - (origin.x + origin.z) * 0.28), 3.0);
  let sway = sin(aura.u_time * (1.8 + seed * 1.3) + phase) * (0.022 + 0.036 * cheer) * upper;
  let bounce = abs(sin(aura.u_time * (3.1 + seed * 2.4) + phase)) * (0.022 + 0.095 * cheer) * upper
             + wave * (0.028 + 0.065 * cheer) * upper;
  let lean = cos(aura.u_time * (1.5 + seed) + phase * 0.6) * (0.016 + 0.024 * cheer) * upper;

  let pos = vec3<f32>(a_position.x + sway, a_position.y + bounce, a_position.z + lean);
  let w = aura.u_modelMatrix * inst * vec4<f32>(pos, 1.0);
  out.vWorld = w.xyz;
  let instN = (inst * vec4<f32>(a_normal, 0.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, instN));
  out.vColor = a_color.rgb * a_instanceColor.rgb;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vColor;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(vec3(0.35, 0.82, 0.45));
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  vec3 hemi = mix(vec3(0.18, 0.20, 0.25), vec3(0.66, 0.72, 0.82), 0.5 * N.y + 0.5);
  float rim = pow(1.0 - ndotv, 2.8) * 0.20;
  vec3 lit = vColor * (hemi * 0.62 + vec3(1.0, 0.96, 0.90) * (0.76 * ndotl))
           + mix(vColor, vec3(0.95, 0.97, 1.0), 0.5) * rim;
  outColor = vec4(lit, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vColor: vec3<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let L = normalize(vec3<f32>(0.35, 0.82, 0.45));
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let hemi = mix(vec3<f32>(0.18, 0.20, 0.25), vec3<f32>(0.66, 0.72, 0.82), 0.5 * N.y + 0.5);
  let rim = a3dPow(1.0 - ndotv, 2.8) * 0.20;
  let lit = vColor * (hemi * 0.62 + vec3<f32>(1.0, 0.96, 0.90) * (0.76 * ndotl))
          + mix(vColor, vec3<f32>(0.95, 0.97, 1.0), 0.5) * rim;
  let fogged = a3dApplyEnvironmentFog(lit, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      crowdParams: { type: "vec2", value: [0.32, isHead ? 1 : 0] }
    },
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL glowing cosmic nebula & twinkling starfield sky dome shader for Aura Slam's Moon Court.
 * Enriches the lunar horizon behind Earth with sweeping teal/violet/indigo cosmic clouds and multi-scale starlight.
 */
export function slamMoonNebulaSkyShaderSpec(): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float mnH21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float mnH31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float mnNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mnH21(i), mnH21(i + vec2(1.0, 0.0)), u.x),
    mix(mnH21(i + vec2(0.0, 1.0)), mnH21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float mnFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * mnNoise(p);
    p = p * 2.03 + vec2(11.3, -7.9);
    a *= 0.5;
  }
  return s;
}
float mnStars(vec3 dir, float scale, float density, float t) {
  vec3 cell = floor(dir * scale);
  vec3 f = fract(dir * scale) - 0.5;
  float rnd = mnH31(cell);
  if (rnd < 1.0 - density) return 0.0;
  vec3 jitter = vec3(mnH31(cell + 13.7), mnH31(cell + 29.1), mnH31(cell + 47.3)) - 0.5;
  float d = length(f - jitter * 0.52);
  float core = smoothstep(0.24, 0.02, d);
  float twinkle = 0.74 + 0.26 * sin(t * (1.7 + rnd * 4.2) + rnd * 62.83);
  return core * core * twinkle * (0.5 + 1.1 * fract(rnd * 23.1));
}

void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  vec2 skyUv = vec2(atan(dir.x, -dir.z) * 1.6, dir.y * 3.4);
  float band = exp(-pow((dir.y + 0.14 - dir.x * 0.22) * 3.8, 2.0));
  float warp = mnFbm(skyUv * 1.3 + vec2(0.0, uTime * 0.01));
  float nebA = mnFbm(skyUv * 2.2 + vec2(warp * 1.7, -warp * 1.2));
  float nebB = mnFbm(skyUv * 3.9 - vec2(warp * 1.3, warp * 1.5));

  vec3 deepSpace = vec3(0.008, 0.012, 0.028);
  vec3 royal = vec3(0.09, 0.18, 0.48) * smoothstep(0.26, 0.80, nebA) * (0.45 + 0.9 * band);
  vec3 teal = vec3(0.08, 0.52, 0.68) * smoothstep(0.46, 0.86, nebB) * band * 1.05;
  vec3 magenta = vec3(0.48, 0.14, 0.64) * smoothstep(0.42, 0.84, nebA * 0.6 + nebB * 0.55) * (0.4 + 0.8 * band);
  vec3 neb = royal + teal + magenta;

  float s1 = mnStars(dir, 130.0, 0.055, uTime);
  float s2 = mnStars(dir, 68.0, 0.032, uTime);
  float s3 = mnStars(dir, 38.0, 0.014, uTime);
  vec3 starCol = vec3(0.86, 0.92, 1.0) * (s1 * 0.85 + s2 * 1.35) + vec3(1.0, 0.90, 0.72) * (s3 * 2.0);
  outColor = vec4(deepSpace + neb + starCol, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE], /* wgsl */ `
fn mnFbm(p0: vec2<f32>) -> f32 {
  var s = 0.0;
  var a = 0.5;
  var p = p0;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * a3dValueNoise2(p);
    p = p * 2.03 + vec2<f32>(11.3, -7.9);
    a = a * 0.5;
  }
  return s;
}
fn mnStars(dir: vec3<f32>, scale: f32, density: f32, t: f32) -> f32 {
  let cell = floor(dir * scale);
  let f = fract(dir * scale) - vec3<f32>(0.5);
  let rnd = a3dHash31(cell);
  if (rnd < 1.0 - density) { return 0.0; }
  let jitter = vec3<f32>(
    a3dHash31(cell + vec3<f32>(13.7)),
    a3dHash31(cell + vec3<f32>(29.1)),
    a3dHash31(cell + vec3<f32>(47.3))
  ) - vec3<f32>(0.5);
  let d = length(f - jitter * 0.52);
  let core = 1.0 - smoothstep(0.02, 0.24, d);
  let twinkle = 0.74 + 0.26 * sin(t * (1.7 + rnd * 4.2) + rnd * 62.83);
  return core * core * twinkle * (0.5 + 1.1 * fract(rnd * 23.1));
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _uv = vUv;
  let dir = a3dSafeNormalize3(vWorld - aura.u_cameraPosition, vec3<f32>(0.0, 1.0, 0.0));
  let skyUv = vec2<f32>(atan2(dir.x, -dir.z) * 1.6, dir.y * 3.4);
  let band = exp(-a3dPow((dir.y + 0.14 - dir.x * 0.22) * 3.8, 2.0));
  let warp = mnFbm(skyUv * 1.3 + vec2<f32>(0.0, aura.u_time * 0.01));
  let nebA = mnFbm(skyUv * 2.2 + vec2<f32>(warp * 1.7, -warp * 1.2));
  let nebB = mnFbm(skyUv * 3.9 - vec2<f32>(warp * 1.3, warp * 1.5));

  let deepSpace = vec3<f32>(0.008, 0.012, 0.028);
  let royal = vec3<f32>(0.09, 0.18, 0.48) * smoothstep(0.26, 0.80, nebA) * (0.45 + 0.9 * band);
  let teal = vec3<f32>(0.08, 0.52, 0.68) * smoothstep(0.46, 0.86, nebB) * band * 1.05;
  let magenta = vec3<f32>(0.48, 0.14, 0.64) * smoothstep(0.42, 0.84, nebA * 0.6 + nebB * 0.55) * (0.4 + 0.8 * band);
  let neb = royal + teal + magenta;

  let s1 = mnStars(dir, 130.0, 0.055, aura.u_time);
  let s2 = mnStars(dir, 68.0, 0.032, aura.u_time);
  let s3 = mnStars(dir, 38.0, 0.014, aura.u_time);
  let starCol = vec3<f32>(0.86, 0.92, 1.0) * (s1 * 0.85 + s2 * 1.35) + vec3<f32>(1.0, 0.90, 0.72) * (s3 * 2.0);
  return vec4<f32>(deepSpace + neb + starCol, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {},
    depthWrite: false,
    side: "double"
  };
}
