// `material.pbr({ shader: "solar-sun" | "solar-corona" })` (and `material.solarSun` / `material.solarCorona`): the solar
// shader family. A material spec carrying a `shader` tag lowers to a portable custom program with paired GLSL + WGSL
// stages, so WebGL2 and native WebGPU draw the same surface from the same scene code:
//   solar-sun     opaque emissive photosphere: `coreColor` at the disc centre blending to `rimColor` at the limb
//                 (limb-darkening exponent `falloff`, default 1.4), mottled by animated fbm granulation whose
//                 amplitude is `noiseStrength`; brightness is `emissiveIntensity`.
//   solar-corona  translucent additive halo for a shell around the sun: `coreColor` near the sun blending to
//                 `rimColor` at the shell edge, fading to zero at the silhouette with exponent `falloff`
//                 (default 2.7), streaked by animated fbm (`noiseStrength`); `opacity` scales the halo.
// The programs read the built-in `uTime` clock. `practical: true` scales `solarIntensity` with the time-of-day
// practical scale exactly like a PBR emissive (compiler/practicalEmission.ts).

import type { AuraColor, AuraCustomMaterialSpec, AuraMaterialSpec } from "./types.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";
import { WGSL_VIS_CLIP, WGSL_VIS_NOISE_3D } from "./material.visual.js";

export type AuraSolarShaderTag = "solar-sun" | "solar-corona";

/** The uniform that carries the solar emission strength (the practical-scale target). */
export const SOLAR_INTENSITY_UNIFORM = "u_solarIntensity";

/** True when the spec names a solar shader tag the compiler draws with the solar program. */
export function isSolarShaderSpec(spec: AuraMaterialSpec | undefined): spec is AuraMaterialSpec & { readonly shader: AuraSolarShaderTag } {
  return spec?.shader === "solar-sun" || spec?.shader === "solar-corona";
}

const rgb = (color: AuraColor | undefined, fallback: AuraColor): [number, number, number] => {
  const [r, g, b] = parsePureAuraColorLinear(color ?? fallback);
  return [r, g, b];
};

const finite = (value: number | undefined, fallback: number, min: number, max: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** Shared vertex stage: world position, world normal and object-space position (noise rides the object). */
const SOLAR_VERTEX_GLSL = `out vec3 vSolarWorld;
out vec3 vSolarNormal;
out vec3 vSolarLocal;
void main() {
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vSolarWorld = world.xyz;
  vSolarNormal = normalMatrix * (mat3(instanceMatrix) * normal);
  vSolarLocal = position;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const SOLAR_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_VIS_CLIP}
struct SolarVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vSolarWorld: vec3<f32>,
  @location(1) vSolarNormal: vec3<f32>,
  @location(2) vSolarLocal: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> SolarVertexOutput {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let world = aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0);
  var out: SolarVertexOutput;
  out.vSolarWorld = world.xyz;
  out.vSolarNormal = a3dMat3Mul(aura.u_normalMatrix, a3dMat3Mul(inst, a_normal));
  out.vSolarLocal = a_position;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`;

const SOLAR_SUN_FRAGMENT_GLSL = `#include <a3d_noise>
in vec3 vSolarWorld;
in vec3 vSolarNormal;
in vec3 vSolarLocal;
out vec4 outColor;
void main() {
  vec3 N = normalize(vSolarNormal);
  vec3 V = normalize(cameraPosition - vSolarWorld);
  float mu = clamp(abs(dot(N, V)), 0.0, 1.0);
  float limb = pow(max(1.0 - mu, 1e-4), solarFalloff);
  vec3 q = normalize(vSolarLocal + vec3(1e-5)) * 3.2 + vec3(0.0, uTime * 0.11, uTime * 0.07);
  float granulation = a3dFbm(q, 4);
  float cells = a3dFbm(q * 2.7 - vec3(uTime * 0.19), 3);
  float mottle = (granulation * 0.65 + cells * 0.35 - 0.47) * 2.0 * solarNoise;
  vec3 disc = mix(solarCoreColor, solarRimColor, limb);
  disc = mix(disc, disc * solarBaseColor * 1.6, 0.18 * limb);
  vec3 col = max(disc * (1.0 + mottle) * (1.0 - 0.35 * limb), vec3(0.0)) * solarIntensity;
  outColor = vec4(col, solarOpacity);
}`;

const SOLAR_SUN_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_VIS_NOISE_3D}
fn a3dSolarPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-30), y); }
@fragment fn fs_main(
  @location(0) vSolarWorld: vec3<f32>,
  @location(1) vSolarNormal: vec3<f32>,
  @location(2) vSolarLocal: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = vSolarNormal / max(length(vSolarNormal), 1e-4);
  let V = (aura.u_cameraPosition - vSolarWorld) / max(length(aura.u_cameraPosition - vSolarWorld), 1e-4);
  let mu = clamp(abs(dot(N, V)), 0.0, 1.0);
  let limb = a3dSolarPow(max(1.0 - mu, 1e-4), aura.u_solarFalloff);
  let local = vSolarLocal + vec3<f32>(1e-5);
  let q = local / max(length(local), 1e-6) * 3.2 + vec3<f32>(0.0, aura.u_time * 0.11, aura.u_time * 0.07);
  let granulation = a3dFbm3(q, 4);
  let cells = a3dFbm3(q * 2.7 - vec3<f32>(aura.u_time * 0.19), 3);
  let mottle = (granulation * 0.65 + cells * 0.35 - 0.47) * 2.0 * aura.u_solarNoise;
  var disc = mix(aura.u_solarCoreColor, aura.u_solarRimColor, vec3<f32>(limb));
  disc = mix(disc, disc * aura.u_solarBaseColor * 1.6, vec3<f32>(0.18 * limb));
  let col = max(disc * (1.0 + mottle) * (1.0 - 0.35 * limb), vec3<f32>(0.0)) * aura.u_solarIntensity;
  return vec4<f32>(col, aura.u_solarOpacity);
}`;

const SOLAR_CORONA_FRAGMENT_GLSL = `#include <a3d_noise>
in vec3 vSolarWorld;
in vec3 vSolarNormal;
in vec3 vSolarLocal;
out vec4 outColor;
void main() {
  vec3 N = normalize(vSolarNormal);
  vec3 V = normalize(cameraPosition - vSolarWorld);
  float mu = clamp(abs(dot(N, V)), 0.0, 1.0);
  float halo = pow(max(mu, 1e-4), solarFalloff);
  vec3 dir = normalize(vSolarLocal + vec3(1e-5));
  float streamers = a3dFbm(dir * 4.5 + vec3(uTime * 0.05, -uTime * 0.08, uTime * 0.03), 4);
  float flicker = 1.0 + (streamers - 0.47) * 2.0 * solarNoise;
  vec3 col = mix(solarRimColor, solarCoreColor, halo) * mix(vec3(1.0), solarBaseColor * 1.4, 0.25);
  float a = clamp(halo * flicker * solarOpacity * solarIntensity * 0.55, 0.0, 1.0);
  outColor = vec4(max(col, vec3(0.0)) * a, a);
}`;

const SOLAR_CORONA_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_VIS_NOISE_3D}
fn a3dSolarPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-30), y); }
@fragment fn fs_main(
  @location(0) vSolarWorld: vec3<f32>,
  @location(1) vSolarNormal: vec3<f32>,
  @location(2) vSolarLocal: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = vSolarNormal / max(length(vSolarNormal), 1e-4);
  let V = (aura.u_cameraPosition - vSolarWorld) / max(length(aura.u_cameraPosition - vSolarWorld), 1e-4);
  let mu = clamp(abs(dot(N, V)), 0.0, 1.0);
  let halo = a3dSolarPow(max(mu, 1e-4), aura.u_solarFalloff);
  let local = vSolarLocal + vec3<f32>(1e-5);
  let dir = local / max(length(local), 1e-6);
  let streamers = a3dFbm3(dir * 4.5 + vec3<f32>(aura.u_time * 0.05, -aura.u_time * 0.08, aura.u_time * 0.03), 4);
  let flicker = 1.0 + (streamers - 0.47) * 2.0 * aura.u_solarNoise;
  let col = mix(aura.u_solarRimColor, aura.u_solarCoreColor, vec3<f32>(halo)) * mix(vec3<f32>(1.0), aura.u_solarBaseColor * 1.4, vec3<f32>(0.25));
  let a = clamp(halo * flicker * aura.u_solarOpacity * aura.u_solarIntensity * 0.55, 0.0, 1.0);
  return vec4<f32>(max(col, vec3<f32>(0.0)) * a, a);
}`;

/** Resolved solar uniform values (also the CPU mirror the unit tests and diagnostics read). */
export interface AuraSolarShaderValues {
  readonly shader: AuraSolarShaderTag;
  readonly baseColor: readonly [number, number, number];
  readonly coreColor: readonly [number, number, number];
  readonly rimColor: readonly [number, number, number];
  readonly noiseStrength: number;
  readonly falloff: number;
  readonly intensity: number;
  readonly opacity: number;
}

/** Spec → solar uniform values, with the preset defaults for fields a raw `material.pbr({ shader })` omits. */
export function resolveSolarShaderValues(spec: AuraMaterialSpec & { readonly shader: AuraSolarShaderTag }): AuraSolarShaderValues {
  const corona = spec.shader === "solar-corona";
  const base = spec.emissive ?? spec.color ?? (corona ? "#ff9f1c" : "#ffd166");
  return {
    shader: spec.shader,
    baseColor: rgb(base, "#ffd166"),
    coreColor: rgb(spec.coreColor, corona ? "#ffd166" : "#fff7ad"),
    rimColor: rgb(spec.rimColor, "#f97316"),
    noiseStrength: finite(spec.noiseStrength, corona ? 0.14 : 0.18, 0, 1),
    falloff: finite(spec.falloff, corona ? 2.7 : 1.4, 0.05, 16),
    intensity: finite(spec.emissiveIntensity, corona ? 1.55 : 2.45, 0, 64),
    opacity: finite(spec.opacity, corona ? 0.36 : 1, 0, 1)
  };
}

/**
 * The portable custom program a solar-tagged spec draws with. Sun: opaque unless `opacity` < 1 (then alpha-blended);
 * corona: additive, depth writes off, double-sided. Neither applies scene fog (the program emits light).
 */
export function solarCustomMaterialSpec(spec: AuraMaterialSpec & { readonly shader: AuraSolarShaderTag }): AuraCustomMaterialSpec {
  const values = resolveSolarShaderValues(spec);
  const corona = values.shader === "solar-corona";
  const translucentSun = !corona && values.opacity < 1;
  return {
    glsl: { vertex: SOLAR_VERTEX_GLSL, fragment: corona ? SOLAR_CORONA_FRAGMENT_GLSL : SOLAR_SUN_FRAGMENT_GLSL },
    wgsl: { vertex: SOLAR_VERTEX_WGSL, fragment: corona ? SOLAR_CORONA_FRAGMENT_WGSL : SOLAR_SUN_FRAGMENT_WGSL },
    uniforms: {
      solarBaseColor: { type: "color3", value: [...values.baseColor] },
      solarCoreColor: { type: "color3", value: [...values.coreColor] },
      solarRimColor: { type: "color3", value: [...values.rimColor] },
      solarNoise: { type: "f32", value: values.noiseStrength },
      solarFalloff: { type: "f32", value: values.falloff },
      solarIntensity: { type: "f32", value: values.intensity },
      solarOpacity: { type: "f32", value: values.opacity }
    },
    ...(corona
      ? { transparent: true, blending: "additive" as const, depthWrite: false, side: "double" as const }
      : translucentSun ? { transparent: true, depthWrite: false } : {}),
    ...(!corona && spec.side !== undefined ? { side: spec.side } : {}),
    fog: false
  };
}
