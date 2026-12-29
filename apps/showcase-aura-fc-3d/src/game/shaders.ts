/**
 * Paired GLSL 300 es + WGSL custom shaders for Aura FC 3D (`backend: "auto"` WebGPU + WebGL2 parity).
 *
 * Rules enforced:
 * - Never redeclare `spec.uniforms` in GLSL (Aura3D injects them automatically).
 * - WGSL stages start with `wgslStage(...)` (`/* @aura3d-bindings * /`), access uniforms via `aura.u_<name>`,
 *   sample textures via `u_<name>Texture` + `u_<name>Sampler`, and wrap clip coords in `a3dRasterPosition(...)`.
 */
import type { material } from "@aura3d/engine";
import type { FlipbookAtlasSpec } from "@aura3d/engine/game";
import {
  WGSL_CLIP,
  WGSL_COLOR,
  WGSL_ENVIRONMENT_FOG,
  WGSL_INSTANCE_INPUTS,
  WGSL_MATH,
  WGSL_NOISE,
  WGSL_PBR_MICRO,
  wgslStage
} from "../../../showcase-port-shared/wgsl-twins";
import { PITCH_HX } from "./dims";

export type CustomMaterialSpec = Parameters<typeof material.custom>[0];

/** Convert `#rrggbb` sRGB hex string into linear `[r, g, b]` tuple for shader uniforms. */
export function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full = clean.length === 3
    ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
    : clean;
  const n = parseInt(full, 16);
  const toLin = (v: number): number => {
    const c = ((n >> v) & 255) / 255;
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
struct FcVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> FcVarying {
  var out: FcVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export interface PitchTurfShaderOptions {
  readonly pitchHex: string;
  readonly pitchAltHex: string;
  readonly floodHex: string;
  readonly sunDir?: readonly [number, number, number];
  readonly wetness?: number;
}

/**
 * FIFA-broadcast mowed floodlit grass shader (paired GLSL 300 es + WGSL):
 * - 10 crisp 6 m alternating mower bands with opposing blade-lean normal anisotropy & subtle cross-mow diamond sheen
 * - High-frequency organic micro-blade grain + grazing Charlie-style velvet grass sheen + goalmouth wear
 * - Real PCSS sun/key cast shadows (`#include <a3d_shadow>` + `#include <a3d_scene>`) & 4-corner stadium floodlight pools
 * - Calibrated SSR guide output (`#include <a3d_ssr>`) and environment fog integration
 */
export function pitchTurfShaderSpec(opts: PitchTurfShaderOptions): CustomMaterialSpec {
  const turfA = hexToLinearRgb(opts.pitchHex);
  const turfB = hexToLinearRgb(opts.pitchAltHex);
  const floodCol = hexToLinearRgb(opts.floodHex);
  const sunDir = opts.sunDir ?? [0.56, 0.54, -0.63];
  const wetness = opts.wetness ?? 0.34;
  const stripeWidth = (PITCH_HX * 2) / 10;

  const fragmentGlsl = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
             mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  float sx = (vWorld.x + ${PITCH_HX.toFixed(1)}) / ${stripeWidth.toFixed(3)};
  float wave = cos(sx * 3.14159265);
  float fw = clamp(fwidth(sx) * 1.15 + 0.012, 0.012, 0.35);
  float stripe = smoothstep(-fw, fw, wave);

  float sz = (vWorld.z + 18.0) / 6.0;
  float crossWave = cos(sz * 3.14159265);
  float crossStripe = smoothstep(-0.14, 0.14, crossWave);

  float macro = vnoise(vWorld.xz * 0.22);
  float blade = vnoise(vWorld.xz * 4.2) * 0.55 + vnoise(vWorld.xz * 11.4 + vec2(4.1, -2.7)) * 0.45;
  float microFiber = vnoise(vWorld.xz * 26.0 + vec2(stripe * 5.0, 0.0));

  // Authentic subtle wear inside goalmouths and around center spot
  float goalDistL = length((vWorld.xz - vec2(-${(PITCH_HX - 1.2).toFixed(1)}, 0.0)) * vec2(0.45, 0.26));
  float goalDistR = length((vWorld.xz - vec2(${(PITCH_HX - 1.2).toFixed(1)}, 0.0)) * vec2(0.45, 0.26));
  float wear = clamp((1.0 - smoothstep(0.6, 1.75, min(goalDistL, goalDistR))) * 0.34, 0.0, 0.34);

  // Opposing mower-roll blade-lean normal anisotropy creates broadcast alternating stripe sheen
  float lean = mix(-0.17, 0.17, stripe);
  vec3 N = normalize(vec3(lean + (blade - 0.5) * 0.075, 1.0, (crossStripe - 0.5) * 0.045 + (macro - 0.5) * 0.05));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDir);
  vec3 H = normalize(L + V);

  float shadow = a3dSunShadowAuto(vWorld, vec3(0.0, 1.0, 0.0));
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = clamp(max(dot(N, V), 0.0), 0.0, 1.0);
  float ndoth = max(dot(N, H), 0.0);

  // Crisp FIFA-broadcast stripe contrast: deep lush bentgrass vs sunlit forward-combed green
  vec3 darkCut = turfB * vec3(0.76, 0.84, 0.78);
  vec3 lightCut = turfA * vec3(1.16, 1.22, 0.98);
  vec3 base = mix(darkCut, lightCut, clamp(stripe * 0.88 + crossStripe * 0.12, 0.0, 1.0));
  base = mix(base, vec3(0.16, 0.13, 0.08), wear * (0.55 + 0.45 * macro));
  base *= 0.89 + 0.16 * blade + 0.07 * (microFiber - 0.5) + 0.05 * (macro - 0.5);

  // Calibrated 4-corner stadium floodlight atmosphere (warm-to-cool pools, zero whiteout blowout)
  vec2 normPitch = vWorld.xz / vec2(30.0, 18.0);
  float centerFocus = exp(-dot(normPitch, normPitch) * 0.34);
  float floodAtmo = 0.84 + 0.24 * centerFocus;

  // Grazing microfiber blade sheen & controlled dew specular
  float damp = clamp(wetness * (0.55 + 0.45 * smoothstep(0.32, 0.78, macro)), 0.0, 0.65);
  float rough = mix(0.74, 0.42, damp);
  float spec = pow(ndoth, mix(22.0, 72.0, damp)) * mix(0.025, 0.14, damp) * shadow;
  float sheen = pow(1.0 - ndotv, 3.2) * (0.14 + 0.14 * stripe);

  vec3 ambientFill = mix(vec3(0.16, 0.21, 0.27), vec3(0.26, 0.31, 0.36), floodAtmo * 0.5);
  vec3 directLight = (vec3(0.92, 0.96, 1.0) * 0.55 + floodCol * 0.45) * (0.86 * ndotl * shadow);
  vec3 lit = base * (ambientFill + directLight) * floodAtmo
           + floodCol * (spec + sheen * 0.18)
           + base * sheen * 0.42;
  a3dWriteSsrMaterial(N, vWorld, rough);
  outColor = vec4(lit, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_PBR_MICRO, WGSL_ENVIRONMENT_FOG, "#include <a3d_scene>", "#include <a3d_shadow>", "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _uv = vUv;
  let sx = (vWorld.x + ${PITCH_HX.toFixed(1)}) / ${stripeWidth.toFixed(3)};
  let wave = cos(sx * 3.14159265);
  let fw = clamp(fwidth(sx) * 1.15 + 0.012, 0.012, 0.35);
  let stripe = smoothstep(-fw, fw, wave);

  let sz = (vWorld.z + 18.0) / 6.0;
  let crossWave = cos(sz * 3.14159265);
  let crossStripe = smoothstep(-0.14, 0.14, crossWave);

  let macroNoise = a3dValueNoise2(vWorld.xz * 0.22);
  let blade = a3dValueNoise2(vWorld.xz * 4.2) * 0.55 + a3dValueNoise2(vWorld.xz * 11.4 + vec2<f32>(4.1, -2.7)) * 0.45;
  let microFiber = a3dValueNoise2(vWorld.xz * 26.0 + vec2<f32>(stripe * 5.0, 0.0));

  let goalDistL = length((vWorld.xz - vec2<f32>(-${(PITCH_HX - 1.2).toFixed(1)}, 0.0)) * vec2<f32>(0.45, 0.26));
  let goalDistR = length((vWorld.xz - vec2<f32>(${(PITCH_HX - 1.2).toFixed(1)}, 0.0)) * vec2<f32>(0.45, 0.26));
  let wear = clamp((1.0 - smoothstep(0.6, 1.75, min(goalDistL, goalDistR))) * 0.34, 0.0, 0.34);

  let lean = mix(-0.17, 0.17, stripe);
  let N = normalize(vec3<f32>(lean + (blade - 0.5) * 0.075, 1.0, (crossStripe - 0.5) * 0.045 + (macroNoise - 0.5) * 0.05));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let hasSceneSun = length(aura.u_a3dSunDirection) > 0.1;
  let L = a3dSafeNormalize3(select(aura.u_sunDir, aura.u_a3dSunDirection, hasSceneSun), vec3<f32>(0.0, 1.0, 0.0));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));

  let shadow = a3dSunShadowPx(vWorld, vec3<f32>(0.0, 1.0, 0.0), L, fragCoord.xy);
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = clamp(max(dot(N, V), 0.0), 0.0, 1.0);
  let ndoth = max(dot(N, H), 0.0);

  let darkCut = aura.u_turfB * vec3<f32>(0.76, 0.84, 0.78);
  let lightCut = aura.u_turfA * vec3<f32>(1.16, 1.22, 0.98);
  var base = mix(darkCut, lightCut, clamp(stripe * 0.88 + crossStripe * 0.12, 0.0, 1.0));
  base = mix(base, vec3<f32>(0.16, 0.13, 0.08), wear * (0.55 + 0.45 * macroNoise));
  base = base * (0.89 + 0.16 * blade + 0.07 * (microFiber - 0.5) + 0.05 * (macroNoise - 0.5));

  let normPitch = vWorld.xz / vec2<f32>(30.0, 18.0);
  let centerFocus = exp(-dot(normPitch, normPitch) * 0.34);
  let floodAtmo = 0.84 + 0.24 * centerFocus;

  let damp = clamp(aura.u_wetness * (0.55 + 0.45 * smoothstep(0.32, 0.78, macroNoise)), 0.0, 0.65);
  let rough = mix(0.74, 0.42, damp);
  let spec = a3dPow(ndoth, mix(22.0, 72.0, damp)) * mix(0.025, 0.14, damp) * shadow;
  let sheen = a3dPow(1.0 - ndotv, 3.2) * (0.14 + 0.14 * stripe);

  let ambientFill = mix(vec3<f32>(0.16, 0.21, 0.27), vec3<f32>(0.26, 0.31, 0.36), floodAtmo * 0.5);
  let directLight = (vec3<f32>(0.92, 0.96, 1.0) * 0.55 + aura.u_floodCol * 0.45) * (0.86 * ndotl * shadow);
  let lit = base * (ambientFill + directLight) * floodAtmo
          + aura.u_floodCol * (spec + sheen * 0.18)
          + base * sheen * 0.42;
  let fogged = a3dApplyEnvironmentFog(lit, vWorld, fragCoord.xy);
  a3dWriteSsrMaterial(N, vWorld, rough);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      turfA: { type: "color3", value: turfA },
      turfB: { type: "color3", value: turfB },
      floodCol: { type: "color3", value: floodCol },
      sunDir: { type: "vec3", value: [...sunDir] },
      wetness: { type: "f32", value: wetness }
    },
    receiveShadow: true,
    fog: true
  };
}

/**
 * Derivative-antialiased hexagonal woven goal-net shader with elastic `goalRipple` (`vec4(hitY, hitZ, amp, phase)`).
 * Replaces opaque solid white drywall net panels with see-through floodlit nylon cordage.
 */
export function goalNetShaderSpec(accentHex = "#d8ff3e"): CustomMaterialSpec {
  const accent = hexToLinearRgb(accentHex);

  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  float amp = goalRipple.z;
  if (amp > 0.001) {
    float dy = w.y - goalRipple.x;
    float dz = w.z - goalRipple.y;
    float d = sqrt(dy * dy + dz * dz);
    float wave = sin(d * 5.2 - goalRipple.w * 18.0) * exp(-d * 0.42) * amp;
    w.x += sign(w.x) * wave * 0.28;
    w.z += wave * 0.08;
  }
  vWorld = w.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct NetVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> NetVarying {
  var out: NetVarying;
  out.vUv = a_uv;
  var w = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let amp = aura.u_goalRipple.z;
  if (amp > 0.001) {
    let dy = w.y - aura.u_goalRipple.x;
    let dz = w.z - aura.u_goalRipple.y;
    let d = sqrt(dy * dy + dz * dz);
    let wave = sin(d * 5.2 - aura.u_goalRipple.w * 18.0) * exp(-d * 0.42) * amp;
    w.x = w.x + sign(w.x) * wave * 0.28;
    w.z = w.z + wave * 0.08;
  }
  out.vWorld = w.xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
float hexDist(vec2 p) {
  vec2 q = abs(p);
  return max(dot(q, vec2(0.8660254, 0.5)), q.y);
}
void main() {
  vec3 an = abs(normalize(vNormal));
  vec2 planeUv = an.x > 0.6 ? vWorld.zy : (an.y > 0.6 ? vWorld.xz : vWorld.xy);
  vec2 p = planeUv * 8.5;
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  float edge = 0.5 - hexDist(gv);
  float fw = clamp(fwidth(p.x) * 1.15, 0.04, 0.34);
  // Distance fade prevents moire while keeping close-up cords crisp
  float cord = 1.0 - smoothstep(0.055, 0.055 + fw, edge);
  float farBlend = clamp((fw - 0.14) / 0.2, 0.0, 1.0);
  float netMask = mix(cord, 0.22, farBlend * 0.75);

  // Reinforced border tape at frame edges
  float border = 1.0 - smoothstep(0.0, 0.045, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  float mask = max(netMask, border * 0.78);

  vec3 V = normalize(cameraPosition - vWorld);
  float fresnel = pow(1.0 - abs(dot(normalize(vNormal), V)), 2.2);
  float rippleGlow = clamp(goalRipple.z, 0.0, 1.0) * 0.55;
  vec3 cordCol = mix(vec3(0.86, 0.9, 0.95), accentColor, rippleGlow * 0.45) * (0.78 + fresnel * 0.55);
  float alpha = clamp(mask * (0.62 + fresnel * 0.26 + rippleGlow * 0.18), 0.02, 0.88);
  outColor = vec4(cordCol, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
fn fcHexDist(p: vec2<f32>) -> f32 {
  let q = abs(p);
  return max(dot(q, vec2<f32>(0.8660254, 0.5)), q.y);
}
fn fcMod2(x: vec2<f32>, y: vec2<f32>) -> vec2<f32> {
  return x - y * floor(x / y);
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let an = abs(normalize(vNormal));
  var planeUv = vWorld.xy;
  if (an.x > 0.6) {
    planeUv = vWorld.zy;
  } else if (an.y > 0.6) {
    planeUv = vWorld.xz;
  }
  let p = planeUv * 8.5;
  let r = vec2<f32>(1.0, 1.7320508);
  let h = r * 0.5;
  let a = fcMod2(p, r) - h;
  let b = fcMod2(p - h, r) - h;
  let gv = select(b, a, dot(a, a) < dot(b, b));
  let edge = 0.5 - fcHexDist(gv);
  let fw = clamp(fwidth(p.x) * 1.15, 0.04, 0.34);
  let cord = 1.0 - smoothstep(0.055, 0.055 + fw, edge);
  let farBlend = clamp((fw - 0.14) / 0.2, 0.0, 1.0);
  let netMask = mix(cord, 0.22, farBlend * 0.75);

  let border = 1.0 - smoothstep(0.0, 0.045, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  let mask = max(netMask, border * 0.78);

  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let fresnel = a3dPow(1.0 - abs(dot(normalize(vNormal), V)), 2.2);
  let rippleGlow = clamp(aura.u_goalRipple.z, 0.0, 1.0) * 0.55;
  let cordCol = mix(vec3<f32>(0.86, 0.9, 0.95), aura.u_accentColor, rippleGlow * 0.45) * (0.78 + fresnel * 0.55);
  let alpha = clamp(mask * (0.62 + fresnel * 0.26 + rippleGlow * 0.18), 0.02, 0.88);
  return vec4<f32>(cordCol, alpha);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      accentColor: { type: "color3", value: accent },
      goalRipple: { type: "vec4", value: [1.4, 0, 0, 0] }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

/**
 * Instanced LED perimeter hoarding ribbon shader (`instances.box` compatible: 4 perimeter boards in 1 draw call).
 * Renders dark top/bottom bezel caps, anti-aliased LED dot-matrix grid, scrolling broadcast chevrons, and goal surge.
 */
export function hoardingLedShaderSpec(hoardingHex: string, accentHex: string): CustomMaterialSpec {
  const baseCol = hexToLinearRgb(hoardingHex);
  const accentCol = hexToLinearRgb(accentHex);

  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(normalMatrix * (mat3(instanceMatrix) * normal));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct LedVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  ${WGSL_INSTANCE_INPUTS}
) -> LedVarying {
  var out: LedVarying;
  out.vUv = a_uv;
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let w = aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0);
  out.vWorld = w.xyz;
  let instNormal = (inst * vec4<f32>(a_normal, 0.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, instNormal));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  // Top & back faces of the hoarding cabinet stay dark brushed aluminium housing
  float isSide = 1.0 - step(0.65, abs(N.y));
  float bezel = smoothstep(0.08, 0.14, vUv.y) * smoothstep(0.92, 0.86, vUv.y) * isSide;

  float along = vWorld.x + vWorld.z;
  // Constant speed: a scroll rate times the clock jumped by many chevrons a frame while goalFlash decayed, which strobed.
  float scroll = along * 0.42 - uTime * 1.35;
  float chevron = abs(fract(scroll * 0.25 + (vUv.y - 0.5) * 0.55) - 0.5) * 2.0;
  float ribbonA = smoothstep(0.68, 0.92, chevron);
  float ribbonB = smoothstep(0.78, 0.96, 0.5 + 0.5 * sin(along * 0.28 + uTime * 2.2));
  float segDivider = smoothstep(0.03, 0.08, abs(fract(along * 0.25) - 0.5));

  // LED SMD dot matrix, derivative-clamped so distant boards never alias
  vec2 ledCoord = vec2(along * 26.0, vUv.y * 20.0);
  float ledFw = max(fwidth(ledCoord.x), fwidth(ledCoord.y));
  vec2 cell = fract(ledCoord) - 0.5;
  float dotMask = mix(1.0 - smoothstep(0.28, 0.46, length(cell)), 0.88, clamp(ledFw * 0.85, 0.0, 1.0));

  float goalWave = goalFlash * (0.55 + 0.45 * sin(along * 0.8 - uTime * 9.0));
  float energy = clamp((ribbonA * 0.72 + ribbonB * 0.34 + goalWave) * segDivider, 0.0, 1.4);
  vec3 panel = mix(baseColor * 0.55, accentColor * (2.4 + goalFlash * 0.9), clamp(energy, 0.0, 1.0)) * dotMask;
  vec3 housing = vec3(0.03, 0.045, 0.06);
  float housingMetal = (1.0 - bezel) * 0.65;
  a3dWriteSsrMaterial(N, vWorld, mix(0.46, 0.18, bezel), housingMetal, mix(vec3(0.04), vec3(0.55), housingMetal));
  outColor = vec4(mix(housing, panel, bezel), 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let isSide = 1.0 - step(0.65, abs(N.y));
  let bezel = smoothstep(0.08, 0.14, vUv.y) * smoothstep(0.92, 0.86, vUv.y) * isSide;

  let along = vWorld.x + vWorld.z;
  let scroll = along * 0.42 - aura.u_time * 1.35;
  let chevron = abs(fract(scroll * 0.25 + (vUv.y - 0.5) * 0.55) - 0.5) * 2.0;
  let ribbonA = smoothstep(0.68, 0.92, chevron);
  let ribbonB = smoothstep(0.78, 0.96, 0.5 + 0.5 * sin(along * 0.28 + aura.u_time * 2.2));
  let segDivider = smoothstep(0.03, 0.08, abs(fract(along * 0.25) - 0.5));

  let ledCoord = vec2<f32>(along * 26.0, vUv.y * 20.0);
  let ledFw = max(fwidth(ledCoord.x), fwidth(ledCoord.y));
  let cell = fract(ledCoord) - vec2<f32>(0.5);
  let dotMask = mix(1.0 - smoothstep(0.28, 0.46, length(cell)), 0.88, clamp(ledFw * 0.85, 0.0, 1.0));

  let goalWave = aura.u_goalFlash * (0.55 + 0.45 * sin(along * 0.8 - aura.u_time * 9.0));
  let energy = clamp((ribbonA * 0.72 + ribbonB * 0.34 + goalWave) * segDivider, 0.0, 1.4);
  let panel = mix(aura.u_baseColor * 0.55, aura.u_accentColor * (2.4 + aura.u_goalFlash * 0.9), clamp(energy, 0.0, 1.0)) * dotMask;
  let housing = vec3<f32>(0.03, 0.045, 0.06);
  let housingMetal = (1.0 - bezel) * 0.65;
  a3dWriteSsrMaterialPbr(N, vWorld, mix(0.46, 0.18, bezel), housingMetal, mix(vec3<f32>(0.04), vec3<f32>(0.55), housingMetal));
  return vec4<f32>(mix(housing, panel, bezel), 1.0);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      baseColor: { type: "color3", value: baseCol },
      accentColor: { type: "color3", value: accentCol },
      goalFlash: { type: "f32", value: 0 }
    }
  };
}

/**
 * Dual-backend 8x4 sprite-sheet flipbook card shader driven by `createFlipbookAtlas("dust" | "sparks")`.
 * `burstState` = `[frameIndex (0..31), opacity (0..1), intensityBoost, 0]`.
 */
export function flipbookCardShaderSpec(atlas: FlipbookAtlasSpec, additive = false): CustomMaterialSpec {
  const cols = atlas.columns;
  const rows = atlas.rows;

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
vec3 srgbToLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
void main() {
  float fi = clamp(floor(burstState.x), 0.0, ${(cols * rows - 1).toFixed(1)});
  float col = mod(fi, ${cols.toFixed(1)});
  float row = floor(fi / ${cols.toFixed(1)});
  vec2 cellUv = (vec2(col, row) + clamp(vUv, 0.02, 0.98)) / vec2(${cols.toFixed(1)}, ${rows.toFixed(1)});
  vec4 tex = texture(sheet, cellUv);
  float a = tex.a * clamp(burstState.y, 0.0, 1.0);
  vec3 rgb = srgbToLin(tex.rgb) * max(burstState.z, 0.5);
  outColor = vec4(rgb, a);
}`;

  const fragmentWgsl = wgslStage([WGSL_COLOR], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let fi = clamp(floor(aura.u_burstState.x), 0.0, ${(cols * rows - 1).toFixed(1)});
  let col = fi - ${cols.toFixed(1)} * floor(fi / ${cols.toFixed(1)});
  let row = floor(fi / ${cols.toFixed(1)});
  let cellUv = (vec2<f32>(col, row) + clamp(vUv, vec2<f32>(0.02), vec2<f32>(0.98))) / vec2<f32>(${cols.toFixed(1)}, ${rows.toFixed(1)});
  let tex = textureSample(u_sheetTexture, u_sheetSampler, cellUv);
  let a = tex.a * clamp(aura.u_burstState.y, 0.0, 1.0);
  let rgb = a3dSrgbToLinear(tex.rgb) * max(aura.u_burstState.z, 0.5);
  return vec4<f32>(rgb, a);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      sheet: { type: "texture2d", value: atlas.texture },
      burstState: { type: "vec4", value: [0, 0, 1.2, 0] }
    },
    transparent: true,
    depthWrite: false,
    blending: additive ? "additive" : "normal",
    side: "double"
  };
}

/**
 * Sierra-grade tropical coastal lagoon & Atlantic surf shader for Lagos Beach (`fc-venue-lagos-lagoon`,
 * paired GLSL 300 es + WGSL):
 * - Measured Sierra two-way Beer-Lambert clear-water absorption `[0.298, 0.058, 0.044]`
 * - 6-octave directional ocean swell & capillary slopes with uniform screen-footprint derivative LOD
 * - Jacobian shallow-water caustics over golden beach sandbars
 * - Dielectric Schlick Fresnel (`F0 = 0.02`) copper-sunset sky reflections & GGX solar shimmer path
 * - Animated Voronoi bubble-edge surf-swash foam lapping along the coastal shoreline
 */
export function sierraCoastalLagoonShaderSpec(sunDir: readonly [number, number, number] = [-0.903, 0.276, -0.329]): CustomMaterialSpec {
  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vec3 pos = position;
  float shoreCalm = smoothstep(-42.5, -52.0, pos.z);
  float swell = (sin(pos.z * 0.22 + pos.x * 0.06 + uTime * 1.15) * 0.09
    + sin(pos.x * 0.14 - pos.z * 0.18 - uTime * 0.92) * 0.055) * shoreCalm;
  pos.y += swell;
  vWorld = (modelMatrix * vec4(pos, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(pos, 1.0);
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct FcLagoonVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> FcLagoonVarying {
  var out: FcLagoonVarying;
  out.vUv = a_uv;
  var pos = a_position;
  let shoreCalm = smoothstep(-42.5, -52.0, pos.z);
  let swell = (sin(pos.z * 0.22 + pos.x * 0.06 + aura.u_time * 1.15) * 0.09
    + sin(pos.x * 0.14 - pos.z * 0.18 - aura.u_time * 0.92) * 0.055) * shoreCalm;
  pos.y = pos.y + swell;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(pos, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(pos, 1.0));
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
float fcHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 fcHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float fcVnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fcHash21(i), fcHash21(i + vec2(1.0, 0.0)), u.x),
             mix(fcHash21(i + vec2(0.0, 1.0)), fcHash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fcVoronoiEdge(vec2 p, float t) {
  vec2 base = floor(p);
  vec2 cell = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 rnd = fcHash22(base + g);
      vec2 pt = g + 0.5 + 0.36 * sin(t * 0.85 + 6.2831853 * rnd);
      float dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
float fcJacobianCaustic(vec2 p, float t) {
  vec2 p1 = p * 1.14 + vec2(t * 0.31, -t * 0.25);
  vec2 p2 = p * 1.70 + vec2(-t * 0.26, t * 0.35);
  vec2 p3 = vec2(p.x * 0.81 - p.y * 0.58, p.x * 0.58 + p.y * 0.81) * 2.22 + vec2(t * 0.38, t * 0.20);
  float s1 = sin(p1.x + cos(p1.y * 0.92));
  float c1 = cos(p1.x + cos(p1.y * 0.92));
  float s2 = sin(p2.y - cos(p2.x * 1.06));
  float c2 = cos(p2.y - cos(p2.x * 1.06));
  float s3 = sin(p3.x * 0.88 + p3.y * 0.86);
  float divX = -0.34 * s1 - 0.23 * c2 * 0.72 - 0.17 * s3;
  float divZ = -0.32 * s2 - 0.22 * c1 * 0.66 - 0.17 * s3;
  float crossXZ = 0.19 * (c1 * s2 - s1 * c2);
  float detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  float focus = clamp(1.0 / detJ - 0.72, 0.0, 2.1);
  float web = 1.0 - smoothstep(0.02, 0.20, fcVoronoiEdge(p * 0.92 + vec2(c1, s2) * 0.16, t * 0.9));
  return focus * (0.45 + 0.85 * web);
}
void main() {
  // Uniform control flow: screen-footprint derivative LOD evaluated before any branch.
  vec2 pxStep = abs(dFdx(vWorld.xz)) + abs(dFdy(vWorld.xz));
  float pxFoot = max(length(pxStep), 1e-4);

  // Scalloped golden beach shoreline just behind the palm colonnade (z ~ -42.5 m).
  float shoreZ = -42.6 + sin(vWorld.x * 0.042) * 1.35 + sin(vWorld.x * 0.11 + 1.4) * 0.55;
  float swash = sin(uTime * 1.05 + sin(vWorld.x * 0.07) * 1.6) * 0.65;
  float distOut = max(0.0, shoreZ + swash - vWorld.z);
  float sandBar = 0.88 + 0.24 * fcVnoise(vWorld.xz * 0.055);
  float depth = max(0.02, (0.04 + distOut * 0.14 + pow(clamp(distOut / 40.0, 0.0, 1.0), 1.55) * 6.8) * sandBar);

  // 6-octave directional Atlantic swell & wind-chop slopes with Nyquist screen-footprint LOD.
  vec2 xz = vec2(vWorld.x + uTime * 0.28, vWorld.z + uTime * 0.72);
  vec2 slope = vec2(0.0);
  float filteredVar = 0.0;
  float angle = 0.26;
  float freq = 0.36;
  float amp = 0.105;
  float spd = 1.08;
  for (int i = 0; i < 6; i++) {
    vec2 dir = vec2(sin(angle), cos(angle));
    float lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    float ph = dot(dir, xz) * freq - uTime * spd;
    float w = exp(sin(ph) - 1.0);
    float kAmp = freq * amp;
    slope += dir * (w * cos(ph) * kAmp * lod);
    filteredVar += (1.0 - lod) * kAmp * kAmp;
    angle += 1.08;
    freq *= 1.55;
    amp *= 0.62;
    spd *= 1.15;
  }
  float calmSurf = smoothstep(0.0, 3.2, distOut) * 0.75 + 0.25;
  vec3 N = normalize(vec3(-slope.x * calmSurf, 1.0, -slope.y * calmSurf) + vNormal * 0.0001 + vec3(vUv.x * 0.0));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);

  // Sierra measured two-way Beer-Lambert clear-water absorption [0.298, 0.058, 0.044].
  vec3 SIGMA = vec3(0.298, 0.058, 0.044);
  float cosView = max(V.y, 0.08);
  float sinT2 = (1.0 - cosView * cosView) / 1.776889;
  float cosT = sqrt(max(1.0 - sinT2, 0.08));
  float pathUp = depth / cosT;
  float pathDown = depth / max(L.y, 0.18);
  vec3 T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  vec3 T_view = exp(-SIGMA * pathUp);

  // Refracted sunset beach sandbed + Jacobian shallow-water caustics.
  vec2 bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.22)) + N.xz * (depth * 0.32);
  float sandVar = fcVnoise(bedXZ * 0.26) * 0.65 + fcVnoise(bedXZ * 1.1) * 0.35;
  vec3 sandBed = mix(vec3(0.46, 0.35, 0.19), vec3(0.76, 0.60, 0.36), sandVar);
  float causticLod = smoothstep(0.65, 0.12, pxFoot * 0.42);
  float causticMask = smoothstep(0.04, 0.38, depth) * exp(-depth * 0.48) * causticLod;
  float caustic = fcJacobianCaustic(bedXZ * 0.44, uTime * 1.08) * causticMask;
  vec3 bedLit = sandBed * (vec3(0.20, 0.24, 0.28) + vec3(1.0, 0.64, 0.34) * (0.62 + caustic * 1.05));

  // Tropical Atlantic turquoise-cobalt volume in-scattering.
  vec3 scatterCol = vec3(0.022, 0.205, 0.255);
  vec3 transmitted = bedLit * T_twoWay + scatterCol * (1.0 - T_view);

  // Dielectric Schlick Fresnel (F0 = 0.02) golden-hour Lagos sunset reflection & GGX glitter path.
  float ndv = max(dot(N, V), 0.001);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  float ry = max(R.y, 0.01);
  vec3 horizonSky = vec3(0.76, 0.42, 0.22);
  vec3 zenithSky = vec3(0.14, 0.26, 0.42);
  vec3 skyRef = mix(horizonSky, zenithSky, smoothstep(0.02, 0.52, ry));
  float sunAureole = pow(max(dot(R, L), 0.0), 7.0) * exp(-ry * 4.0) * 0.55;
  skyRef += vec3(1.0, 0.66, 0.34) * sunAureole;

  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float rough = clamp(0.034 + sqrt(filteredVar) * 0.14, 0.034, 0.38);
  float a2 = rough * rough;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  vec3 sunSpec = vec3(1.0, 0.74, 0.42) * min(ggxD * F * 0.24, 3.2);

  vec3 col = mix(transmitted, skyRef, clamp(F * 0.92, 0.0, 0.96)) + sunSpec;

  // Voronoi bubble-edge coastal surf-swash foam + outer swell crests.
  float foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  float vor = fcVoronoiEdge(vec2(vWorld.x * 0.55 + uTime * 0.15, vWorld.z * 0.72 + uTime * 0.55), uTime * 0.85);
  float bubbleWeb = 1.0 - smoothstep(0.03, 0.23, vor);
  float surfEdge = 1.0 - smoothstep(0.0, 3.8, distOut);
  float surfLine = exp(-pow((distOut - 6.5 - sin(uTime * 1.15 + vWorld.x * 0.05) * 1.8) * 0.55, 2.0)) * 0.65;
  float crestFoam = smoothstep(0.28, 0.54, length(slope)) * 0.36;
  float foam = clamp((surfEdge * 0.95 + surfLine + crestFoam) * mix(0.45, 0.32 + 0.92 * bubbleWeb, foamLod), 0.0, 0.90);
  vec3 foamLit = vec3(0.98, 0.90, 0.78) * (0.58 + 0.32 * max(L.y, 0.2));
  col = mix(col, foamLit, foam * 0.85);

  // Soft golden-hour horizon mist blending far Atlantic into Lagos sunset sky.
  float dist = length(cameraPosition - vWorld);
  float fogT = smoothstep(135.0, 260.0, dist);
  col = mix(col, vec3(0.62, 0.34, 0.18), fogT * fogT * 0.68);
  float edgeFeather = smoothstep(-0.2, 1.5, shoreZ + swash - vWorld.z);
  outColor = vec4(col, clamp(edgeFeather * mix(0.94, 1.0, clamp(F + foam, 0.0, 1.0)), 0.0, 1.0));
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
fn fcHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn fcHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn fcVnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(fcHash21(i), fcHash21(i + vec2<f32>(1.0, 0.0)), u.x),
             mix(fcHash21(i + vec2<f32>(0.0, 1.0)), fcHash21(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
fn fcVoronoiEdge(p: vec2<f32>, t: f32) -> f32 {
  let base = floor(p);
  let cell = fract(p);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      let rnd = fcHash22(base + g);
      let pt = g + vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(t * 0.85) + 6.2831853 * rnd);
      let dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
fn fcJacobianCaustic(p: vec2<f32>, t: f32) -> f32 {
  let p1 = p * 1.14 + vec2<f32>(t * 0.31, -t * 0.25);
  let p2 = p * 1.70 + vec2<f32>(-t * 0.26, t * 0.35);
  let p3 = vec2<f32>(p.x * 0.81 - p.y * 0.58, p.x * 0.58 + p.y * 0.81) * 2.22 + vec2<f32>(t * 0.38, t * 0.20);
  let s1 = sin(p1.x + cos(p1.y * 0.92));
  let c1 = cos(p1.x + cos(p1.y * 0.92));
  let s2 = sin(p2.y - cos(p2.x * 1.06));
  let c2 = cos(p2.y - cos(p2.x * 1.06));
  let s3 = sin(p3.x * 0.88 + p3.y * 0.86);
  let divX = -0.34 * s1 - 0.23 * c2 * 0.72 - 0.17 * s3;
  let divZ = -0.32 * s2 - 0.22 * c1 * 0.66 - 0.17 * s3;
  let crossXZ = 0.19 * (c1 * s2 - s1 * c2);
  let detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  let focus = clamp(1.0 / detJ - 0.72, 0.0, 2.1);
  let web = 1.0 - smoothstep(0.02, 0.20, fcVoronoiEdge(p * 0.92 + vec2<f32>(c1, s2) * 0.16, t * 0.9));
  return focus * (0.45 + 0.85 * web);
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  // Uniform control flow: screen-footprint derivative LOD evaluated before any branch.
  let pxStep = abs(dpdx(vWorld.xz)) + abs(dpdy(vWorld.xz));
  let pxFoot = max(length(pxStep), 1e-4);

  let shoreZ = -42.6 + sin(vWorld.x * 0.042) * 1.35 + sin(vWorld.x * 0.11 + 1.4) * 0.55;
  let swash = sin(aura.u_time * 1.05 + sin(vWorld.x * 0.07) * 1.6) * 0.65;
  let distOut = max(0.0, shoreZ + swash - vWorld.z);
  let sandBar = 0.88 + 0.24 * fcVnoise(vWorld.xz * 0.055);
  let depth = max(0.02, (0.04 + distOut * 0.14 + a3dPow(clamp(distOut / 40.0, 0.0, 1.0), 1.55) * 6.8) * sandBar);

  let xz = vec2<f32>(vWorld.x + aura.u_time * 0.28, vWorld.z + aura.u_time * 0.72);
  var slope = vec2<f32>(0.0, 0.0);
  var filteredVar = 0.0;
  var angle = 0.26;
  var freq = 0.36;
  var amp = 0.105;
  var spd = 1.08;
  for (var i = 0; i < 6; i = i + 1) {
    let dir = vec2<f32>(sin(angle), cos(angle));
    let lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    let ph = dot(dir, xz) * freq - aura.u_time * spd;
    let w = exp(sin(ph) - 1.0);
    let kAmp = freq * amp;
    slope = slope + dir * (w * cos(ph) * kAmp * lod);
    filteredVar = filteredVar + (1.0 - lod) * kAmp * kAmp;
    angle = angle + 1.08;
    freq = freq * 1.55;
    amp = amp * 0.62;
    spd = spd * 1.15;
  }
  let calmSurf = smoothstep(0.0, 3.2, distOut) * 0.75 + 0.25;
  let N = normalize(vec3<f32>(-slope.x * calmSurf, 1.0, -slope.y * calmSurf) + vNormal * 0.0001 + vec3<f32>(vUv.x * 0.0));
  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);

  let SIGMA = vec3<f32>(0.298, 0.058, 0.044);
  let cosView = max(V.y, 0.08);
  let sinT2 = (1.0 - cosView * cosView) / 1.776889;
  let cosT = sqrt(max(1.0 - sinT2, 0.08));
  let pathUp = depth / cosT;
  let pathDown = depth / max(L.y, 0.18);
  let T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  let T_view = exp(-SIGMA * pathUp);

  let bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.22)) + N.xz * (depth * 0.32);
  let sandVar = fcVnoise(bedXZ * 0.26) * 0.65 + fcVnoise(bedXZ * 1.1) * 0.35;
  let sandBed = mix(vec3<f32>(0.46, 0.35, 0.19), vec3<f32>(0.76, 0.60, 0.36), vec3<f32>(sandVar));
  let causticLod = smoothstep(0.65, 0.12, pxFoot * 0.42);
  let causticMask = smoothstep(0.04, 0.38, depth) * exp(-depth * 0.48) * causticLod;
  let caustic = fcJacobianCaustic(bedXZ * 0.44, aura.u_time * 1.08) * causticMask;
  let bedLit = sandBed * (vec3<f32>(0.20, 0.24, 0.28) + vec3<f32>(1.0, 0.64, 0.34) * (0.62 + caustic * 1.05));

  let scatterCol = vec3<f32>(0.022, 0.205, 0.255);
  let transmitted = bedLit * T_twoWay + scatterCol * (vec3<f32>(1.0) - T_view);

  let ndv = max(dot(N, V), 0.001);
  let F = 0.02 + 0.98 * a3dPow(1.0 - ndv, 5.0);
  let R = reflect(-V, N);
  let ry = max(R.y, 0.01);
  let horizonSky = vec3<f32>(0.76, 0.42, 0.22);
  let zenithSky = vec3<f32>(0.14, 0.26, 0.42);
  var skyRef = mix(horizonSky, zenithSky, vec3<f32>(smoothstep(0.02, 0.52, ry)));
  let sunAureole = a3dPow(max(dot(R, L), 0.0), 7.0) * exp(-ry * 4.0) * 0.55;
  skyRef = skyRef + vec3<f32>(1.0, 0.66, 0.34) * sunAureole;

  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let rough = clamp(0.034 + sqrt(filteredVar) * 0.14, 0.034, 0.38);
  let a2 = rough * rough;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  let sunSpec = vec3<f32>(1.0, 0.74, 0.42) * min(ggxD * F * 0.24, 3.2);

  var col = mix(transmitted, skyRef, vec3<f32>(clamp(F * 0.92, 0.0, 0.96))) + sunSpec;

  let foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  let vor = fcVoronoiEdge(vec2<f32>(vWorld.x * 0.55 + aura.u_time * 0.15, vWorld.z * 0.72 + aura.u_time * 0.55), aura.u_time * 0.85);
  let bubbleWeb = 1.0 - smoothstep(0.03, 0.23, vor);
  let surfEdge = 1.0 - smoothstep(0.0, 3.8, distOut);
  let surfLine = exp(-a3dPow((distOut - 6.5 - sin(aura.u_time * 1.15 + vWorld.x * 0.05) * 1.8) * 0.55, 2.0)) * 0.65;
  let crestFoam = smoothstep(0.28, 0.54, length(slope)) * 0.36;
  let foam = clamp((surfEdge * 0.95 + surfLine + crestFoam) * mix(0.45, 0.32 + 0.92 * bubbleWeb, foamLod), 0.0, 0.90);
  let foamLit = vec3<f32>(0.98, 0.90, 0.78) * (0.58 + 0.32 * max(L.y, 0.2));
  col = mix(col, foamLit, vec3<f32>(foam * 0.85));

  let dist = length(aura.u_cameraPosition - vWorld);
  let fogT = smoothstep(135.0, 260.0, dist);
  col = mix(col, vec3<f32>(0.62, 0.34, 0.18), vec3<f32>(fogT * fogT * 0.68));
  let edgeFeather = smoothstep(-0.2, 1.5, shoreZ + swash - vWorld.z);
  return vec4<f32>(col, clamp(edgeFeather * mix(0.94, 1.0, clamp(F + foam, 0.0, 1.0)), 0.0, 1.0));
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      sunDir: { type: "vec3", value: [...sunDir] }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

/**
 * Paired GLSL 300 es + WGSL GPU-animated cheering stadium supporter shader (`instances.custom` compatible).
 * Replaces rigid chess-pawn stands with lively Mexican-wave & cheering hop/sway motion anchored at the feet,
 * vivid jersey color separation, subtle chest-band kit accents, and stadium floodlight rim highlights.
 */
export function stadiumCrowdShaderSpec(
  roughness = 0.74,
  specStrength = 0.12,
  jerseyBand = 0,
  baseTintHex = "#ffffff"
): CustomMaterialSpec {
  const baseTint = hexToLinearRgb(baseTintHex);

  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec3 vInstColor;
out vec2 vLocalPos;
float fcCrowdHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  mat4 inst = instanceMatrix;
  vec3 origin = inst[3].xyz;
  float seed = fcCrowdHash(origin.xz * 1.13 + vec2(origin.y * 1.9, 7.1));
  float ringAngle = atan(origin.z, origin.x);
  float phase = seed * 6.2831853 + origin.x * 0.24 + origin.z * 0.22;
  float upper = smoothstep(0.12, 0.58, position.y);
  float torso = smoothstep(0.55, 1.48, position.y);

  // Rolling stadium Mexican wave + staggered individual cheering bounce & shoulder sway
  float waveBand = pow(0.5 + 0.5 * sin(uTime * 1.9 - ringAngle * 2.5 - origin.y * 0.35), 4.0);
  float freq = mix(2.6, 5.4, seed) * mix(1.0, 1.45, cheerStrength);
  float hop = abs(sin(uTime * freq + phase)) * (0.045 + 0.16 * cheerStrength) * upper;
  float waveLift = waveBand * (0.065 + 0.14 * cheerStrength) * upper;
  float swayX = sin(uTime * (1.9 + seed * 1.5) + phase) * (0.032 + 0.048 * cheerStrength) * torso;
  float swayZ = cos(uTime * (2.2 + seed * 1.1) + phase * 0.7) * (0.022 + 0.038 * cheerStrength) * torso;

  vec3 pos = position;
  pos.y += hop + waveLift;
  pos.x += swayX;
  pos.z += swayZ;

  vec4 w = modelMatrix * inst * vec4(pos, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(normalMatrix * (mat3(inst) * normal));
  vInstColor = instanceColor.rgb * baseTint;
  vLocalPos = vec2(position.y, seed);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP, WGSL_MATH], /* wgsl */ `
struct FcCrowdVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vInstColor: vec3<f32>,
  @location(3) vLocalPos: vec2<f32>,
};
fn fcCrowdHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  ${WGSL_INSTANCE_INPUTS},
  @location(12) a_instanceColor: vec4<f32>
) -> FcCrowdVarying {
  var out: FcCrowdVarying;
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let origin = a_instanceMatrix3.xyz;
  let seed = fcCrowdHash(origin.xz * 1.13 + vec2<f32>(origin.y * 1.9, 7.1));
  let ringAngle = atan2(origin.z, origin.x);
  let phase = seed * 6.2831853 + origin.x * 0.24 + origin.z * 0.22;
  let upper = smoothstep(0.12, 0.58, a_position.y);
  let torso = smoothstep(0.55, 1.48, a_position.y);
  let cheer = aura.u_cheerStrength;

  let waveBand = a3dPow(0.5 + 0.5 * sin(aura.u_time * 1.9 - ringAngle * 2.5 - origin.y * 0.35), 4.0);
  let freq = mix(2.6, 5.4, seed) * mix(1.0, 1.45, cheer);
  let hop = abs(sin(aura.u_time * freq + phase)) * (0.045 + 0.16 * cheer) * upper;
  let waveLift = waveBand * (0.065 + 0.14 * cheer) * upper;
  let swayX = sin(aura.u_time * (1.9 + seed * 1.5) + phase) * (0.032 + 0.048 * cheer) * torso;
  let swayZ = cos(aura.u_time * (2.2 + seed * 1.1) + phase * 0.7) * (0.022 + 0.038 * cheer) * torso;

  let pos = vec3<f32>(a_position.x + swayX, a_position.y + hop + waveLift, a_position.z + swayZ);
  let w = aura.u_modelMatrix * inst * vec4<f32>(pos, 1.0);
  out.vWorld = w.xyz;
  let instN = (inst * vec4<f32>(a_normal, 0.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, instN));
  out.vInstColor = a_instanceColor.rgb * aura.u_baseTint;
  out.vLocalPos = vec2<f32>(a_position.y, seed);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vInstColor;
in vec2 vLocalPos;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(vec3(0.45, 0.74, -0.50));
  vec3 L2 = normalize(vec3(-0.42, 0.62, 0.66));
  vec3 H = normalize(L + V);

  float ndotl = max(dot(N, L), 0.0);
  float ndotl2 = max(dot(N, L2), 0.0);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float ndoth = max(dot(N, H), 0.0);

  // Subtle football jersey chest stripe / shoulder contrast for club-kit realism
  vec3 albedo = vInstColor;
  if (matParams.z > 0.5) {
    float chestBand = smoothstep(0.94, 0.99, vLocalPos.x) * (1.0 - smoothstep(1.13, 1.18, vLocalPos.x));
    float stripeOn = step(0.42, vLocalPos.y);
    vec3 trimCol = mix(vec3(0.92, 0.94, 0.98), vec3(0.98, 0.84, 0.24), step(0.72, vLocalPos.y));
    albedo = mix(albedo, trimCol, chestBand * stripeOn * 0.68);
  }

  float ao = mix(0.66, 1.08, clamp(vLocalPos.x / 1.65, 0.0, 1.0));
  vec3 hemi = mix(vec3(0.14, 0.17, 0.24), vec3(0.56, 0.64, 0.78), 0.5 * N.y + 0.5);
  float spec = pow(ndoth, mix(12.0, 48.0, 1.0 - matParams.x)) * matParams.y;
  float rim = pow(1.0 - ndotv, 2.8) * 0.24;
  vec3 lit = albedo * (hemi * 0.62 + vec3(0.95, 0.97, 1.0) * (0.72 * ndotl + 0.34 * ndotl2)) * ao
           + vec3(0.88, 0.94, 1.0) * (spec + rim * 0.65);
  // While the camera pans the rows melt towards the stands behind them (panCalm.ts).
  // Their own hue stays, at that same brightness: only steps of brightness flash.
  float light = max(dot(lit, vec3(0.2126, 0.7152, 0.0722)), 0.02);
  vec3 hue = (min(lit / light, vec3(3.5)) - 1.0) * 0.052;
  outColor = vec4(max(mix(lit, vec3(0.10, 0.115, 0.15), panCalm) + hue * panCalm, vec3(0.0)), 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vInstColor: vec3<f32>,
  @location(3) vLocalPos: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let L = normalize(vec3<f32>(0.45, 0.74, -0.50));
  let L2 = normalize(vec3<f32>(-0.42, 0.62, 0.66));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));

  let ndotl = max(dot(N, L), 0.0);
  let ndotl2 = max(dot(N, L2), 0.0);
  let ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let ndoth = max(dot(N, H), 0.0);

  var albedo = vInstColor;
  if (aura.u_matParams.z > 0.5) {
    let chestBand = smoothstep(0.94, 0.99, vLocalPos.x) * (1.0 - smoothstep(1.13, 1.18, vLocalPos.x));
    let stripeOn = step(0.42, vLocalPos.y);
    let trimCol = mix(vec3<f32>(0.92, 0.94, 0.98), vec3<f32>(0.98, 0.84, 0.24), step(0.72, vLocalPos.y));
    albedo = mix(albedo, trimCol, chestBand * stripeOn * 0.68);
  }

  let ao = mix(0.66, 1.08, clamp(vLocalPos.x / 1.65, 0.0, 1.0));
  let hemi = mix(vec3<f32>(0.14, 0.17, 0.24), vec3<f32>(0.56, 0.64, 0.78), 0.5 * N.y + 0.5);
  let spec = a3dPow(ndoth, mix(12.0, 48.0, 1.0 - aura.u_matParams.x)) * aura.u_matParams.y;
  let rim = a3dPow(1.0 - ndotv, 2.8) * 0.24;
  let lit = albedo * (hemi * 0.62 + vec3<f32>(0.95, 0.97, 1.0) * (0.72 * ndotl + 0.34 * ndotl2)) * ao
          + vec3<f32>(0.88, 0.94, 1.0) * (spec + rim * 0.65);
  // While the camera pans the rows melt towards the stands behind them (panCalm.ts).
  let calm = mix(lit, vec3<f32>(0.10, 0.115, 0.15), aura.u_panCalm);
  // Their own hue stays, at that same brightness: only steps of brightness flash.
  let light = max(dot(lit, vec3<f32>(0.2126, 0.7152, 0.0722)), 0.02);
  let hue = (min(lit / light, vec3<f32>(3.5)) - vec3<f32>(1.0)) * 0.052;
  let fogged = a3dApplyEnvironmentFog(max(calm + hue * aura.u_panCalm, vec3<f32>(0.0)), vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      baseTint: { type: "color3", value: baseTint },
      cheerStrength: { type: "f32", value: 0.32 },
      panCalm: { type: "f32", value: 0 },
      matParams: { type: "vec3", value: [roughness, specStrength, jerseyBand] }
    },
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL shimmering polar aurora borealis curtain veil shader for Glacier Arena.
 * Renders undulating luminous magnetic plasma rays (emerald bottom -> polar cyan mid -> violet upper fringe).
 */
export function glacierAuroraCurtainShaderSpec(motionScale = 1.0): CustomMaterialSpec {
  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vec3 pos = position;
  float t = uTime * auroraParams.x;
  float sway = sin(pos.x * 0.08 + t * 0.65) * 2.4 + cos(pos.x * 0.14 - t * 0.48) * 1.4;
  pos.z += sway * (0.35 + 0.65 * uv.y);
  pos.y += sin(pos.x * 0.05 + t * 0.4) * 0.85;
  vWorld = (modelMatrix * vec4(pos, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(pos, 1.0);
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct AuroraVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> AuroraVarying {
  var out: AuroraVarying;
  out.vUv = a_uv;
  let t = aura.u_time * aura.u_auroraParams.x;
  let sway = sin(a_position.x * 0.08 + t * 0.65) * 2.4 + cos(a_position.x * 0.14 - t * 0.48) * 1.4;
  let pos = vec3<f32>(
    a_position.x,
    a_position.y + sin(a_position.x * 0.05 + t * 0.4) * 0.85,
    a_position.z + sway * (0.35 + 0.65 * a_uv.y)
  );
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(pos, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(pos, 1.0));
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
float auH21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float auNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(auH21(i), auH21(i + vec2(1.0, 0.0)), u.x),
             mix(auH21(i + vec2(0.0, 1.0)), auH21(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  float t = uTime * auroraParams.x;
  float edgeX = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x));
  float bottomArc = smoothstep(0.02, 0.22, vUv.y);
  float topFade = 1.0 - smoothstep(0.45, 0.98, vUv.y);
  float fold = sin(vUv.x * 16.0 + t * 0.85) * 0.5 + sin(vUv.x * 31.0 - t * 1.15) * 0.3;
  float rays = auNoise(vec2(vUv.x * 24.0 + fold * 0.7, vUv.y * 1.8 - t * 0.28)) * 0.65
             + auNoise(vec2(vUv.x * 52.0 - t * 0.6, vUv.y * 3.2 - t * 0.42)) * 0.35;
  float shimmer = 0.72 + 0.28 * sin(vUv.x * 42.0 - t * 2.4 + rays * 5.0);
  float curtain = clamp(bottomArc * topFade * edgeX * smoothstep(0.26, 0.86, rays) * shimmer, 0.0, 1.0);

  // Authentic polar auroral emission spectrum: luminous green oxygen bottom -> teal -> violet nitrogen top
  vec3 emerald = vec3(0.14, 1.45, 0.68);
  vec3 cyan = vec3(0.16, 1.08, 1.32);
  vec3 violet = vec3(0.72, 0.28, 1.35);
  vec3 spectrum = mix(emerald, cyan, smoothstep(0.14, 0.52, vUv.y));
  spectrum = mix(spectrum, violet, smoothstep(0.48, 0.88, vUv.y));
  float lowerRibbon = exp(-pow((vUv.y - 0.18) * 6.5, 2.0)) * 0.85;
  vec3 col = (spectrum + emerald * lowerRibbon) * (0.9 + 0.6 * rays);
  float alpha = clamp(curtain * auroraParams.y, 0.0, 0.82);
  if (alpha < 0.008) discard;
  outColor = vec4(col, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let t = aura.u_time * aura.u_auroraParams.x;
  let edgeX = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x));
  let bottomArc = smoothstep(0.02, 0.22, vUv.y);
  let topFade = 1.0 - smoothstep(0.45, 0.98, vUv.y);
  let fold = sin(vUv.x * 16.0 + t * 0.85) * 0.5 + sin(vUv.x * 31.0 - t * 1.15) * 0.3;
  let rays = a3dValueNoise2(vec2<f32>(vUv.x * 24.0 + fold * 0.7, vUv.y * 1.8 - t * 0.28)) * 0.65
           + a3dValueNoise2(vec2<f32>(vUv.x * 52.0 - t * 0.6, vUv.y * 3.2 - t * 0.42)) * 0.35;
  let shimmer = 0.72 + 0.28 * sin(vUv.x * 42.0 - t * 2.4 + rays * 5.0);
  let curtain = clamp(bottomArc * topFade * edgeX * smoothstep(0.26, 0.86, rays) * shimmer, 0.0, 1.0);

  let emerald = vec3<f32>(0.14, 1.45, 0.68);
  let cyan = vec3<f32>(0.16, 1.08, 1.32);
  let violet = vec3<f32>(0.72, 0.28, 1.35);
  var spectrum = mix(emerald, cyan, smoothstep(0.14, 0.52, vUv.y));
  spectrum = mix(spectrum, violet, smoothstep(0.48, 0.88, vUv.y));
  let lowerRibbon = exp(-a3dPow((vUv.y - 0.18) * 6.5, 2.0)) * 0.85;
  let col = (spectrum + emerald * lowerRibbon) * (0.9 + 0.6 * rays);
  let alpha = clamp(curtain * aura.u_auroraParams.y, 0.0, 0.82);
  if (alpha < 0.008) { discard; }
  return vec4<f32>(col, alpha);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      auroraParams: { type: "vec2", value: [motionScale, 0.78] }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  };
}
