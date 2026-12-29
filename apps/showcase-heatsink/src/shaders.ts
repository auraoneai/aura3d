/**
 * Thermal Drift custom materials (GU47 WP-13 HS-15): the molten shader of the slag gutters and the lava pool, and the
 * wall chevrons that follow the core heat. Both are `material.custom` programs on instanced nodes (the vertex stage
 * reads `instanceMatrix`, so every instance draws in one call) whose only per-frame input is a uniform written with
 * `handle.setUniform` (`u_time` is the engine's built-in), so no program compiles once a circuit is mounted. Scene fog
 * applies (`fog: true`).
 *
 * The world scrolls past the camera (track.ts), so the patterns are computed in instance-local metres
 * (`mat3(instanceMatrix) * position`): the veins stick to their gutter instead of standing still in view space while the
 * gutter slides through them.
 *
 * Reduced motion: the molten flow, boil and pulse slow to 30% (secondary motion, PRD §6.3) and the chevron scan stops;
 * the chevron heat response is a brightness, not a motion, and stays. Reduced flash: the pulse is a +-12% brightness
 * swing at under 0.5 Hz (no flash). Low tier: the same program (the gutters cover a few percent of the frame).
 */
import { material, type AuraMaterialSpec, type AuraTextureRef } from "@aura3d/engine";
import { WGSL_CLIP, WGSL_ENVIRONMENT_FOG, WGSL_INSTANCE_INPUTS, WGSL_MATH, wgslStage } from "../../showcase-port-shared/wgsl-twins";

/** Chevron brightness gain at full heat response: +25% at 90% core heat (HS-15 acceptance). */
export const CHEVRON_HEAT_GAIN = 0.25;
/** Core heat (0..1) where the chevron response starts and where it reaches its full gain. */
export const CHEVRON_HEAT_RANGE: readonly [number, number] = [0.5, 0.9];
/**
 * Flash safety (WCAG 2.3.1): the lit strips, dashes, vents and slag stand every 12 to 13.5 m, so at race speed each one near
 * the camera was a flash 4 to 9 times a second. Between `NEAR_GLOW[1]` and `NEAR_GLOW[0]` metres they fade to one steady dim colour.
 */
export const NEAR_GLOW: readonly [number, number] = [14, 46];
/** Slag near the camera: this much of the hot colour, evenly, and this share of the bright veins. */
export const MOLTEN_NEAR = { even: 0.12, veins: 0.03 } as const;
const nearGlow = (camera: string): string => `(1.0 - smoothstep(${NEAR_GLOW[0].toFixed(1)}, ${NEAR_GLOW[1].toFixed(1)}, length(${camera} - vTdWorld)))`;
/**
 * The towers beside the road blinked through the arches and pillars that pass in front of them. Off the road's axis (tangent of
 * the angle, `from` to `to`) lit windows and neon keep only this share of their light; the city ahead stays bright.
 */
export const FACADE_SIDE = { from: 0.14, to: 0.36, windows: 0.3, neon: 0.16 } as const;
const facadeSide = (camera: string): string => `smoothstep(${FACADE_SIDE.from.toFixed(2)}, ${FACADE_SIDE.to.toFixed(2)}, abs(vTdWorld.x - ${camera}.x) / max(${camera}.z - vTdWorld.z, 1.0))`;
/** Molten flow speed (pattern units per second) and its reduced-motion share. */
export const MOLTEN_FLOW = 0.8;
export const REDUCED_MOTION_FLOW_SHARE = 0.3;
/** `u_time` wraps here before it scales the noise, so the hash never sees large arguments (one seam every 20 minutes). */
export const MOLTEN_TIME_WRAP = 1200;

const INSTANCED_VERTEX_GLSL = `out vec3 vTdLocal;
out vec3 vTdNormal;
out vec3 vTdWorld;
void main() {
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vTdLocal = mat3(modelMatrix) * (mat3(instanceMatrix) * position);
  vTdNormal = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  vTdWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

/** Molten slag: a dark crust cracked by flowing, boiling veins (instance-local fbm scrolled along -Z by `u_flow`). */
export const MOLTEN_FRAGMENT_GLSL = `#include <a3d_ssr>
in vec3 vTdLocal;
in vec3 vTdNormal;
in vec3 vTdWorld;
out vec4 outColor;
float tdHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float tdNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tdHash(i), tdHash(i + vec2(1.0, 0.0)), u.x), mix(tdHash(i + vec2(0.0, 1.0)), tdHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float tdFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * tdNoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
void main() {
  float t = mod(u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * u_flow;
  vec2 p = vTdLocal.xz * vec2(0.9, 0.35) + vec2(0.0, t);
  float veins = tdFbm(p + vec2(tdFbm(p * 1.7 - t * 0.3), 0.0));
  veins += 0.08 * (tdNoise(vTdLocal.xz * 4.0 + vec2(t * 5.0, -t * 3.0)) - 0.5);
  float molten = smoothstep(0.40, 0.66, veins);
  float rimSeam = smoothstep(0.32, 0.48, veins) * (1.0 - molten);
  float pulse = 0.88 + 0.12 * sin(t * 3.5 + vTdLocal.z * 0.25);
  vec3 N = normalize(vTdNormal);
  vec3 V = normalize(cameraPosition - vTdWorld);
  float metalSheen = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0) * (1.0 - molten) * 0.24;
  vec3 color = mix(u_crust + vec3(0.10, 0.09, 0.11) * metalSheen, u_hot * u_glow * pulse, molten);
  color += u_hot * (rimSeam * 0.42 * u_glow * 0.25 + 0.08 * max(0.0, N.y));
  color = mix(color, u_crust + mix(u_hot, vec3(dot(u_hot, vec3(0.2126, 0.7152, 0.0722))), 0.35) * ${MOLTEN_NEAR.even.toFixed(2)}, ${(1 - MOLTEN_NEAR.veins).toFixed(2)} * ${nearGlow("cameraPosition")});
  a3dWriteSsrMaterial(N, vTdWorld, mix(0.62, 0.18, molten));
  outColor = vec4(color, 1.0);
}`;

/** Heat chevron: an emissive bar whose brightness follows the core heat uniform, with a soft scan along its length. */
export const CHEVRON_FRAGMENT_GLSL = `#include <a3d_ssr>
in vec3 vTdLocal;
in vec3 vTdNormal;
in vec3 vTdWorld;
out vec4 outColor;
void main() {
  float response = smoothstep(${CHEVRON_HEAT_RANGE[0].toFixed(2)}, ${CHEVRON_HEAT_RANGE[1].toFixed(2)}, u_heat);
  float gain = 1.0 + ${CHEVRON_HEAT_GAIN.toFixed(2)} * response;
  float scan = 0.92 + 0.08 * sin(vTdLocal.z * 0.6 - mod(u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * 3.0 * u_motion);
  a3dWriteSsrMaterial(normalize(vTdNormal), vTdWorld, 0.28);
  float near = ${nearGlow("cameraPosition")};
  outColor = vec4(mix(u_color * u_intensity * gain * scan, u_nearColor * u_intensity, near), 1.0);
}`;

/*
 * A3/W6: WGSL twins of the four programs for the WebGPU backend. WebGL2 keeps drawing the GLSL above (same pixels as
 * before); each twin is the GLSL line for line. `fog: true` wraps only the GLSL stage (at the reconstructed world
 * position), so the fogged twins carry the world position as a varying and apply the same scene fog themselves.
 */
const INSTANCED_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct TdVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) local: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) world: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, ${WGSL_INSTANCE_INPUTS}) -> TdVarying {
  var out: TdVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let world = aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0);
  out.local = a3dMat3Mul(aura.u_modelMatrix, a3dMat3Mul(instanceMatrix, a_position));
  out.normal = normalize(a3dMat3Mul(aura.u_modelMatrix, a3dMat3Mul(instanceMatrix, a_normal)));
  out.world = world.xyz;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`);

const MOLTEN_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>"], /* wgsl */ `
fn tdHash(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(41.3, 289.1))) * 43758.5453); }
fn tdNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(tdHash(i), tdHash(i + vec2<f32>(1.0, 0.0)), u.x), mix(tdHash(i + vec2<f32>(0.0, 1.0)), tdHash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
fn tdFbm(p0: vec2<f32>) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var p = p0;
  for (var i = 0; i < 4; i = i + 1) { v = v + a * tdNoise(p); p = p * 2.03 + vec2<f32>(1.7, 9.2); a = a * 0.5; }
  return v;
}
@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>, @location(0) vTdLocal: vec3<f32>, @location(1) vTdNormal: vec3<f32>, @location(2) vTdWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let t = a3dModF(aura.u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * aura.u_flow;
  let p = vTdLocal.xz * vec2<f32>(0.9, 0.35) + vec2<f32>(0.0, t);
  var veins = tdFbm(p + vec2<f32>(tdFbm(p * 1.7 - vec2<f32>(t * 0.3)), 0.0));
  veins = veins + 0.08 * (tdNoise(vTdLocal.xz * 4.0 + vec2<f32>(t * 5.0, -t * 3.0)) - 0.5);
  let molten = smoothstep(0.40, 0.66, veins);
  let rimSeam = smoothstep(0.32, 0.48, veins) * (1.0 - molten);
  let pulse = 0.88 + 0.12 * sin(t * 3.5 + vTdLocal.z * 0.25);
  let N = normalize(vTdNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vTdWorld, vec3<f32>(0.0, 0.0, 1.0));
  let metalSheen = a3dPow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0) * (1.0 - molten) * 0.24;
  var color = mix(aura.u_crust + vec3<f32>(0.10, 0.09, 0.11) * metalSheen, aura.u_hot * aura.u_glow * pulse, vec3<f32>(molten));
  color = color + aura.u_hot * (rimSeam * 0.42 * aura.u_glow * 0.25 + 0.08 * max(0.0, N.y));
  color = mix(color, aura.u_crust + mix(aura.u_hot, vec3<f32>(dot(aura.u_hot, vec3<f32>(0.2126, 0.7152, 0.0722))), vec3<f32>(0.35)) * ${MOLTEN_NEAR.even.toFixed(2)}, vec3<f32>(${(1 - MOLTEN_NEAR.veins).toFixed(2)} * ${nearGlow("aura.u_cameraPosition")}));
  a3dWriteSsrMaterial(N, vTdWorld, mix(0.62, 0.18, molten));
  return vec4<f32>(a3dApplyEnvironmentFog(color, vTdWorld, fragCoord.xy), 1.0);
}`);

const CHEVRON_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>, @location(0) vTdLocal: vec3<f32>, @location(1) vTdNormal: vec3<f32>, @location(2) vTdWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let response = smoothstep(${CHEVRON_HEAT_RANGE[0].toFixed(2)}, ${CHEVRON_HEAT_RANGE[1].toFixed(2)}, aura.u_heat);
  let gain = 1.0 + ${CHEVRON_HEAT_GAIN.toFixed(2)} * response;
  let scan = 0.92 + 0.08 * sin(vTdLocal.z * 0.6 - a3dModF(aura.u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * 3.0 * aura.u_motion);
  a3dWriteSsrMaterial(normalize(vTdNormal), vTdWorld, 0.28);
  return vec4<f32>(a3dApplyEnvironmentFog(mix(aura.u_color * aura.u_intensity * gain * scan, aura.u_nearColor * aura.u_intensity, vec3<f32>(${nearGlow("aura.u_cameraPosition")})), vTdWorld, fragCoord.xy), 1.0);
}`);

/** Linear RGB of a "#rrggbb" colour. */
export function linearRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
}

/** CPU mirror of the chevron gain (unit-tested against the acceptance: +25% at 90% heat). */
export function chevronHeatGain(heat01: number): number {
  const [a, b] = CHEVRON_HEAT_RANGE;
  const x = Math.min(1, Math.max(0, (heat01 - a) / (b - a)));
  return 1 + CHEVRON_HEAT_GAIN * x * x * (3 - 2 * x);
}

/** Molten flow speed: 30% on reduced motion (secondary motion), full otherwise. */
export function moltenFlow(reducedMotion: boolean, base = MOLTEN_FLOW): number {
  return reducedMotion ? base * REDUCED_MOTION_FLOW_SHARE : base;
}

/** Molten material: crust from the oxidised-iron end of the palette, veins in the circuit's hot colour. */
export function moltenMaterial(options: { readonly hot: string; readonly crust: string; readonly glow: number; readonly reducedMotion?: boolean }): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: INSTANCED_VERTEX_GLSL, fragment: MOLTEN_FRAGMENT_GLSL },
    wgsl: { vertex: INSTANCED_VERTEX_WGSL, fragment: MOLTEN_FRAGMENT_WGSL },
    uniforms: {
      u_hot: { type: "vec3", value: linearRgb(options.hot) },
      u_crust: { type: "vec3", value: linearRgb(options.crust) },
      u_glow: { type: "f32", value: options.glow },
      u_flow: { type: "f32", value: moltenFlow(options.reducedMotion === true) }
    },
    fog: true
  });
}

/** The chevron heat uniform (written every frame the quantised core heat changes). */
export const CHEVRON_HEAT_UNIFORM = "u_heat";

/**
 * What a row of lit strips in two colours fades to near the camera: the hue between them at relative luminance `luma`, a
 * third greyer, because changes of a saturated red count as flashes at a much lower brightness.
 */
export const nearColour = (a: string, b: string, luma: number): [number, number, number] => {
  const p = linearRgb(a), q = linearRgb(b), grey = (0.2126 * (p[0] + q[0]) + 0.7152 * (p[1] + q[1]) + 0.0722 * (p[2] + q[2])) / 2;
  const channel = (i: 0 | 1 | 2): number => (((p[i] + q[i]) / 2) * 0.65 + grey * 0.35) * (luma / Math.max(grey, 1e-4));
  return [channel(0), channel(1), channel(2)];
};

/**
 * Lit strip material (wall chevrons, vents, lane dashes): emissive colour times intensity, brightened by `u_heat`, fading to
 * `near` close to the camera; the scan stops on reduced motion.
 */
export function chevronHeatMaterial(color: string, intensity: number, reducedMotion = false, near = nearColour(color, color, 0.03)): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: INSTANCED_VERTEX_GLSL, fragment: CHEVRON_FRAGMENT_GLSL },
    wgsl: { vertex: INSTANCED_VERTEX_WGSL, fragment: CHEVRON_FRAGMENT_WGSL },
    uniforms: {
      u_color: { type: "vec3", value: linearRgb(color) },
      u_nearColor: { type: "vec3", value: near },
      u_intensity: { type: "f32", value: intensity },
      [CHEVRON_HEAT_UNIFORM]: { type: "f32", value: 0 },
      u_motion: { type: "f32", value: reducedMotion ? 0 : 1 }
    },
    fog: true
  });
}

/** Quantise the core heat to 1/256 so the uniform is written only when it visibly changes. */
export function quantisedHeat(heat01: number): number {
  return Math.round(Math.min(1, Math.max(0, heat01)) * 256) / 256;
}

/**
 * GU47 phase 3 skyline facades (HS-04 presentation): the blind panel read the flat skyline boxes as featureless black
 * blocks. Each instanced block now draws lit window bays on its sides (a per-block hashed grid in object-space metres, so
 * a block keeps its pattern and blocks of the same size differ), a soot body that darkens upwards, and a warm foundry glow
 * rising from its foot. Unlit (the skyline is far and unshadowed), fogged with the scene, one instanced draw per layer.
 */
const SKYLINE_VERTEX_GLSL = `out vec3 vTdBox;
out vec3 vTdN;
out vec3 vTdLocalN;
out vec2 vTdSeed;
out vec3 vTdWorld;
void main() {
  vec3 s = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vTdBox = position * s + vec3(0.0, 0.5 * s.y, 0.0);
  vTdN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  vTdLocalN = normalize(normal);
  vTdSeed = instanceMatrix[3].xz;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vTdWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

export const SKYLINE_FRAGMENT_GLSL = `#include <a3d_ssr>
in vec3 vTdBox;
in vec3 vTdN;
in vec3 vTdLocalN;
in vec2 vTdSeed;
in vec3 vTdWorld;
out vec4 outColor;
float tdCellHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 n = normalize(vTdN);
  vec3 V = normalize(cameraPosition - vTdWorld);
  float v = vTdBox.y;
  float hNorm = smoothstep(0.0, 110.0, v);
  vec3 body = u_body * mix(0.72, 1.18, hNorm);
  float fresnel = pow(1.0 - clamp(abs(dot(n, V)), 0.0, 1.0), 3.0);
  vec3 glassSheen = u_skySheen * fresnel * (0.30 + 0.85 * hNorm);
  vec3 color = body + glassSheen + u_foot * exp(-v / 16.0);
  float ssrRough = 0.72;
  float aside = ${facadeSide("cameraPosition")};
  if (abs(n.y) < 0.5) {
    float u = abs(vTdLocalN.z) > 0.5 ? vTdBox.x : vTdBox.z;
    vec2 cell = vec2(u / u_cell.x, (v - 2.0) / u_cell.y);
    vec2 id = floor(cell);
    vec2 f = fract(cell);

    // Architectural mullions & structural floor slabs (recessed dark anodised frame)
    float mullX = 1.0 - smoothstep(0.0, 0.07, f.x) * (1.0 - smoothstep(0.93, 1.0, f.x));
    float mullY = 1.0 - smoothstep(0.0, 0.11, f.y) * (1.0 - smoothstep(0.90, 1.0, f.y));
    float subMull = (1.0 - smoothstep(0.0, 0.032, abs(f.x - 0.5))) * 0.55;
    float frame = clamp(max(max(mullX, mullY), subMull), 0.0, 1.0);
    float paneMask = (1.0 - frame) * step(0.0, cell.y);
    ssrRough = mix(0.46, 0.14, paneMask);

    // 3D parallax cyberpunk apartment/office room interior ray-box projection
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), n) + vec3(1e-5, 0.0, 0.0));
    vec3 B = vec3(0.0, 1.0, 0.0);
    vec3 rayT = vec3(dot(-V, T), dot(-V, B), dot(-V, n));
    float rdz = min(rayT.z, -0.18);
    float roomDepth = 0.76;
    float tBack = -roomDepth / rdz;
    float tX = rayT.x > 0.001 ? (1.0 - f.x) / rayT.x : (rayT.x < -0.001 ? -f.x / rayT.x : 1e4);
    float tY = rayT.y > 0.001 ? (1.0 - f.y) / rayT.y : (rayT.y < -0.001 ? -f.y / rayT.y : 1e4);
    float tMin = min(tBack, min(tX, tY));
    vec2 hitUv = clamp(f + rayT.xy * tMin, vec2(0.0), vec2(1.0));
    float depth01 = clamp((-rdz * tMin) / roomDepth, 0.0, 1.0);
    float isBack = step(tBack - 0.002, tMin);
    float isCeil = (1.0 - isBack) * step(tY - 0.002, tMin) * step(0.0, rayT.y);
    float isFloor = (1.0 - isBack) * step(tY - 0.002, tMin) * step(rayT.y, 0.0);

    float floorBand = step(0.76, tdCellHash(vec2(id.y * 0.71, vTdSeed.x * 0.19 + vTdSeed.y * 0.13)));
    float pick = tdCellHash(id + vTdSeed * 0.173 + n.xz * 7.1);
    float pick2 = tdCellHash(id.yx * 1.7 + vTdSeed * 0.311);
    float lit = max(step(1.0 - u_lit, pick), floorBand * step(0.38, pick));

    // Warm foundry amber + cool cyberpunk cyan room hues (zero blown-out flat white stickers)
    vec3 warmAmber = mix(u_window, vec3(1.0, 0.56, 0.18), 0.38);
    vec3 coolCyan = mix(u_window2, vec3(0.08, 0.76, 1.0), 0.68);
    vec3 roomHue = mix(warmAmber, coolCyan, step(0.56, pick2));

    // Interior lighting: glowing recessed ceiling light bar, back-wall monitor glow, desk silhouette & depth AO
    float ceilBar = isCeil * smoothstep(0.16, 0.32, hitUv.x) * (1.0 - smoothstep(0.68, 0.84, hitUv.x));
    float deskSil = isBack * step(hitUv.y, 0.28 + 0.14 * pick2) * step(0.24, fract(hitUv.x * 2.2 + pick));
    float backShade = (0.42 + 0.58 * smoothstep(0.1, 0.9, hitUv.y)) * (1.0 - 0.55 * deskSil);
    float roomShade = mix(0.38, backShade, isBack) + isCeil * (0.55 + 0.95 * ceilBar) + isFloor * 0.22;
    float depthAo = mix(0.95, 0.52, depth01);

    // Partial horizontal venetian blinds on ~44% of bays
    float hasBlinds = step(0.56, fract(pick * 23.7));
    float blindDrop = 0.44 + 0.40 * pick2;
    float blindMask = hasBlinds * step(blindDrop, f.y);
    float blindSlats = 0.68 + 0.32 * sin(f.y * 58.0);

    vec3 darkRoom = body * (0.36 + 0.24 * (1.0 - depth01)) + glassSheen * 0.65;
    vec3 litRoom = roomHue * (min(u_glow, 2.2) * 0.44) * roomShade * depthAo * (0.62 + 0.38 * fract(pick * 13.0)) * mix(1.0, ${FACADE_SIDE.windows.toFixed(2)}, aside);
    vec3 bayColor = mix(darkRoom, litRoom + glassSheen * 0.32, lit);
    bayColor = mix(bayColor, bayColor * 0.30 * blindSlats + roomHue * lit * 0.10, blindMask);

    vec3 frameColor = body * 0.45 + glassSheen * 0.18 + u_foot * exp(-v / 16.0) * 0.6;
    color = mix(frameColor, bayColor, paneMask);

    // Glowing cyberpunk neon signage strips (vertical edge totems & horizontal mid-tower ledges)
    float towerHash = tdCellHash(vTdSeed * 0.073 + vec2(3.1, 9.7));
    float neonVert = step(0.42, towerHash) * (1.0 - smoothstep(0.0, 0.38, abs(fract(u / 16.0) - 0.08))) * smoothstep(12.0, 22.0, v) * (1.0 - smoothstep(56.0, 74.0, v));
    float neonHoriz = step(0.32, fract(towerHash * 7.3)) * (1.0 - smoothstep(0.0, 0.26, abs(v - (16.0 + floor(towerHash * 5.0) * 8.0)))) * step(0.18, fract(u / 14.0)) * step(fract(u / 14.0), 0.82);
    vec3 neonTint = mix(vec3(0.08, 0.92, 1.35), mix(vec3(1.35, 0.18, 0.62), vec3(1.45, 0.56, 0.10), step(0.66, fract(towerHash * 3.7))), step(0.38, fract(towerHash * 5.1)));
    color += neonTint * clamp(neonVert * 0.85 + neonHoriz * 1.15, 0.0, 1.4) * mix(1.0, ${FACADE_SIDE.neon.toFixed(2)}, aside);

    // Rooftop aviation & penthouse accent line
    float crown = smoothstep(52.0, 96.0, v) * step(0.92, fract(v / 32.0)) * step(0.82, abs(fract(u / 18.0) - 0.5) * 2.0);
    color += vec3(2.2, 0.28, 0.14) * crown;
  } else {
    color *= 0.48;
  }
  a3dWriteSsrMaterial(n, vTdWorld, ssrRough);
  outColor = vec4(color, 1.0);
}`;

/** A3/W6 + 6.4.2: WGSL twin of the 3D parallax cyberpunk skyline facade. */
const SKYLINE_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SkylineVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) box: vec3<f32>,
  @location(1) n: vec3<f32>,
  @location(2) localN: vec3<f32>,
  @location(3) seed: vec2<f32>,
  @location(4) world: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, ${WGSL_INSTANCE_INPUTS}) -> SkylineVarying {
  var out: SkylineVarying;
  let s = vec3<f32>(length(a_instanceMatrix0.xyz), length(a_instanceMatrix1.xyz), length(a_instanceMatrix2.xyz));
  out.box = a_position * s + vec3<f32>(0.0, 0.5 * s.y, 0.0);
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  out.n = normalize(a3dMat3Mul(aura.u_modelMatrix, a3dMat3Mul(instanceMatrix, a_normal)));
  out.localN = normalize(a_normal);
  out.seed = a_instanceMatrix3.xz;
  let world = aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0);
  out.world = world.xyz;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`);

const SKYLINE_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>"], /* wgsl */ `
fn tdCellHash(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(12.9898, 78.233))) * 43758.5453); }
@fragment fn fs_main(
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) vTdBox: vec3<f32>,
  @location(1) vTdN: vec3<f32>,
  @location(2) vTdLocalN: vec3<f32>,
  @location(3) vTdSeed: vec2<f32>,
  @location(4) vTdWorld: vec3<f32>
) -> @location(0) vec4<f32> {
  let n = normalize(vTdN);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vTdWorld, vec3<f32>(0.0, 0.0, 1.0));
  let v = vTdBox.y;
  let hNorm = smoothstep(0.0, 110.0, v);
  let body = aura.u_body * mix(0.72, 1.18, hNorm);
  let fresnel = a3dPow(1.0 - clamp(abs(dot(n, V)), 0.0, 1.0), 3.0);
  let glassSheen = aura.u_skySheen * fresnel * (0.30 + 0.85 * hNorm);
  var color = body + glassSheen + aura.u_foot * exp(-v / 16.0);
  var ssrRough = 0.72;
  let aside = ${facadeSide("aura.u_cameraPosition")};
  if (abs(n.y) < 0.5) {
    let u = select(vTdBox.z, vTdBox.x, abs(vTdLocalN.z) > 0.5);
    let cell = vec2<f32>(u / aura.u_cell.x, (v - 2.0) / aura.u_cell.y);
    let id = floor(cell);
    let f = fract(cell);

    let mullX = 1.0 - smoothstep(0.0, 0.07, f.x) * (1.0 - smoothstep(0.93, 1.0, f.x));
    let mullY = 1.0 - smoothstep(0.0, 0.11, f.y) * (1.0 - smoothstep(0.90, 1.0, f.y));
    let subMull = (1.0 - smoothstep(0.0, 0.032, abs(f.x - 0.5))) * 0.55;
    let frameMask = clamp(max(max(mullX, mullY), subMull), 0.0, 1.0);
    let paneMask = (1.0 - frameMask) * step(0.0, cell.y);
    ssrRough = mix(0.46, 0.14, paneMask);

    let T = a3dSafeNormalize3(cross(vec3<f32>(0.0, 1.0, 0.0), n), vec3<f32>(1.0, 0.0, 0.0));
    let B = vec3<f32>(0.0, 1.0, 0.0);
    let rayT = vec3<f32>(dot(-V, T), dot(-V, B), dot(-V, n));
    let rdz = min(rayT.z, -0.18);
    let roomDepth = 0.76;
    let tBack = -roomDepth / rdz;
    let tX = select(select(1e4, -f.x / rayT.x, rayT.x < -0.001), (1.0 - f.x) / rayT.x, rayT.x > 0.001);
    let tY = select(select(1e4, -f.y / rayT.y, rayT.y < -0.001), (1.0 - f.y) / rayT.y, rayT.y > 0.001);
    let tMin = min(tBack, min(tX, tY));
    let hitUv = clamp(f + rayT.xy * tMin, vec2<f32>(0.0), vec2<f32>(1.0));
    let depth01 = clamp((-rdz * tMin) / roomDepth, 0.0, 1.0);
    let isBack = step(tBack - 0.002, tMin);
    let isCeil = (1.0 - isBack) * step(tY - 0.002, tMin) * step(0.0, rayT.y);
    let isFloor = (1.0 - isBack) * step(tY - 0.002, tMin) * step(rayT.y, 0.0);

    let floorBand = step(0.76, tdCellHash(vec2<f32>(id.y * 0.71, vTdSeed.x * 0.19 + vTdSeed.y * 0.13)));
    let pick = tdCellHash(id + vTdSeed * 0.173 + n.xz * 7.1);
    let pick2 = tdCellHash(id.yx * 1.7 + vTdSeed * 0.311);
    let lit = max(step(1.0 - aura.u_lit, pick), floorBand * step(0.38, pick));

    let warmAmber = mix(aura.u_window, vec3<f32>(1.0, 0.56, 0.18), 0.38);
    let coolCyan = mix(aura.u_window2, vec3<f32>(0.08, 0.76, 1.0), 0.68);
    let roomHue = mix(warmAmber, coolCyan, step(0.56, pick2));

    let ceilBar = isCeil * smoothstep(0.16, 0.32, hitUv.x) * (1.0 - smoothstep(0.68, 0.84, hitUv.x));
    let deskSil = isBack * step(hitUv.y, 0.28 + 0.14 * pick2) * step(0.24, fract(hitUv.x * 2.2 + pick));
    let backShade = (0.42 + 0.58 * smoothstep(0.1, 0.9, hitUv.y)) * (1.0 - 0.55 * deskSil);
    let roomShade = mix(0.38, backShade, isBack) + isCeil * (0.55 + 0.95 * ceilBar) + isFloor * 0.22;
    let depthAo = mix(0.95, 0.52, depth01);

    let hasBlinds = step(0.56, fract(pick * 23.7));
    let blindDrop = 0.44 + 0.40 * pick2;
    let blindMask = hasBlinds * step(blindDrop, f.y);
    let blindSlats = 0.68 + 0.32 * sin(f.y * 58.0);

    let darkRoom = body * (0.36 + 0.24 * (1.0 - depth01)) + glassSheen * 0.65;
    let litRoom = roomHue * (min(aura.u_glow, 2.2) * 0.44) * roomShade * depthAo * (0.62 + 0.38 * fract(pick * 13.0)) * mix(1.0, ${FACADE_SIDE.windows.toFixed(2)}, aside);
    var bayColor = mix(darkRoom, litRoom + glassSheen * 0.32, vec3<f32>(lit));
    bayColor = mix(bayColor, bayColor * 0.30 * blindSlats + roomHue * lit * 0.10, vec3<f32>(blindMask));

    let frameColor = body * 0.45 + glassSheen * 0.18 + aura.u_foot * exp(-v / 16.0) * 0.6;
    color = mix(frameColor, bayColor, vec3<f32>(paneMask));

    let towerHash = tdCellHash(vTdSeed * 0.073 + vec2<f32>(3.1, 9.7));
    let neonVert = step(0.42, towerHash) * (1.0 - smoothstep(0.0, 0.38, abs(fract(u / 16.0) - 0.08))) * smoothstep(12.0, 22.0, v) * (1.0 - smoothstep(56.0, 74.0, v));
    let neonHoriz = step(0.32, fract(towerHash * 7.3)) * (1.0 - smoothstep(0.0, 0.26, abs(v - (16.0 + floor(towerHash * 5.0) * 8.0)))) * step(0.18, fract(u / 14.0)) * step(fract(u / 14.0), 0.82);
    let neonTint = mix(vec3<f32>(0.08, 0.92, 1.35), mix(vec3<f32>(1.35, 0.18, 0.62), vec3<f32>(1.45, 0.56, 0.10), vec3<f32>(step(0.66, fract(towerHash * 3.7)))), vec3<f32>(step(0.38, fract(towerHash * 5.1))));
    color = color + neonTint * clamp(neonVert * 0.85 + neonHoriz * 1.15, 0.0, 1.4) * mix(1.0, ${FACADE_SIDE.neon.toFixed(2)}, aside);

    let crown = smoothstep(52.0, 96.0, v) * step(0.92, fract(v / 32.0)) * step(0.82, abs(fract(u / 18.0) - 0.5) * 2.0);
    color = color + vec3<f32>(2.2, 0.28, 0.14) * crown;
  } else {
    color = color * 0.48;
  }
  a3dWriteSsrMaterial(n, vTdWorld, ssrRough);
  return vec4<f32>(a3dApplyEnvironmentFog(color, vTdWorld, fragCoord.xy), 1.0);
}`);

export interface SkylineFacadeOptions {
  readonly body: string;
  readonly foot: string;
  readonly window: string;
  readonly window2: string;
  /** Window bay size in metres [width, storey height]. */
  readonly cell: readonly [number, number];
  /** Share of bays lit (0..1). */
  readonly lit: number;
  /** HDR window brightness. */
  readonly glow: number;
  /** Optional night-sky curtain-wall reflection tint. */
  readonly skySheen?: string;
}

export function skylineFacadeMaterial(o: SkylineFacadeOptions): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: SKYLINE_VERTEX_GLSL, fragment: SKYLINE_FRAGMENT_GLSL },
    wgsl: { vertex: SKYLINE_VERTEX_WGSL, fragment: SKYLINE_FRAGMENT_WGSL },
    uniforms: {
      u_body: { type: "vec3", value: linearRgb(o.body) },
      u_foot: { type: "vec3", value: linearRgb(o.foot) },
      u_window: { type: "vec3", value: linearRgb(o.window) },
      u_window2: { type: "vec3", value: linearRgb(o.window2) },
      u_skySheen: { type: "vec3", value: linearRgb(o.skySheen ?? "#2c4268") },
      u_cell: { type: "vec2", value: [o.cell[0], o.cell[1]] },
      u_lit: { type: "f32", value: o.lit },
      u_glow: { type: "f32", value: o.glow }
    },
    fog: true
  });
}

/**
 * Dual additive Fresnel Mach-cone plasma thruster plumes (WP-07): shifts dynamically from cool ion cyan (`#38bdf8`)
 * at nominal heat -> overdrive amber (`#fb923c`) -> critical white-hot (`#fff7ed`) near core meltdown, with standing
 * shock-diamond rings along the jet axis. Drawn for all drones in 1 instanced draw call.
 */
export const THRUSTER_HEAT_UNIFORM = "u_heat";
export const THRUSTER_BOOST_UNIFORM = "u_boost";

const THRUSTER_VERTEX_GLSL = `out vec3 vPlumePos;
out vec3 vPlumeNormal;
out vec3 vPlumeWorld;
void main() {
  vPlumePos = position;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vPlumeWorld = world.xyz;
  vPlumeNormal = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

export const THRUSTER_FRAGMENT_GLSL = `in vec3 vPlumePos;
in vec3 vPlumeNormal;
in vec3 vPlumeWorld;
out vec4 outColor;
void main() {
  vec3 N = normalize(vPlumeNormal);
  vec3 V = normalize(cameraPosition - vPlumeWorld);
  float facing = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.35);
  float along = clamp((vPlumePos.y + u_halfLen) / max(u_halfLen * 2.0, 1e-4), 0.0, 1.0);
  float t = mod(u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * u_motion;
  float nodeWave = max(0.0, cos(along * 24.0 - t * 28.0));
  float harmonic = 0.84 + 0.16 * sin(along * 52.0 - t * 44.0);
  float diamonds = (0.40 + 0.68 * nodeWave * nodeWave) * harmonic;
  float env = pow(1.0 - smoothstep(0.06, 1.0, along), 1.32) * smoothstep(0.0, 0.12, along);
  float innerCore = pow(facing, 2.4) * exp(-along * 2.35);
  float heatMix = clamp(u_heat + u_boost * 0.32, 0.0, 1.0);
  vec3 nominal = vec3(0.04, 0.72, 1.18);
  vec3 hot = vec3(1.18, 0.40, 0.05);
  vec3 crit = vec3(1.38, 0.78, 0.24);
  vec3 base = mix(nominal, hot, smoothstep(0.18, 0.68, heatMix));
  vec3 tint = mix(base, crit, smoothstep(0.70, 0.98, heatMix));
  vec3 plasma = mix(tint, vec3(1.65, 1.72, 1.95), clamp(innerCore * (0.68 + 0.32 * u_boost), 0.0, 1.0));
  float gain = (2.15 + 1.35 * u_boost + 0.85 * u_heat) * diamonds;
  float alpha = clamp((facing * env + innerCore * 0.42) * (0.68 + 0.26 * u_boost), 0.0, 0.88);
  outColor = vec4(plasma * gain * alpha, alpha);
}`;

const THRUSTER_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct PlumeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) world: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, ${WGSL_INSTANCE_INPUTS}) -> PlumeVarying {
  var out: PlumeVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let world = aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0);
  out.pos = a_position;
  out.world = world.xyz;
  out.normal = normalize(a3dMat3Mul(aura.u_modelMatrix, a3dMat3Mul(instanceMatrix, a_normal)));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`);

const THRUSTER_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(@location(0) vPlumePos: vec3<f32>, @location(1) vPlumeNormal: vec3<f32>, @location(2) vPlumeWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vPlumeNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vPlumeWorld, vec3<f32>(0.0, 0.0, 1.0));
  let facing = a3dPow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.35);
  let along = clamp((vPlumePos.y + aura.u_halfLen) / max(aura.u_halfLen * 2.0, 1e-4), 0.0, 1.0);
  let t = a3dModF(aura.u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * aura.u_motion;
  let nodeWave = max(0.0, cos(along * 24.0 - t * 28.0));
  let harmonic = 0.84 + 0.16 * sin(along * 52.0 - t * 44.0);
  let diamonds = (0.40 + 0.68 * nodeWave * nodeWave) * harmonic;
  let env = a3dPow(1.0 - smoothstep(0.06, 1.0, along), 1.32) * smoothstep(0.0, 0.12, along);
  let innerCore = a3dPow(facing, 2.4) * exp(-along * 2.35);
  let heatMix = clamp(aura.u_heat + aura.u_boost * 0.32, 0.0, 1.0);
  let nominal = vec3<f32>(0.04, 0.72, 1.18);
  let hot = vec3<f32>(1.18, 0.40, 0.05);
  let crit = vec3<f32>(1.38, 0.78, 0.24);
  let base = mix(nominal, hot, vec3<f32>(smoothstep(0.18, 0.68, heatMix)));
  let tint = mix(base, crit, vec3<f32>(smoothstep(0.70, 0.98, heatMix)));
  let plasma = mix(tint, vec3<f32>(1.65, 1.72, 1.95), vec3<f32>(clamp(innerCore * (0.68 + 0.32 * aura.u_boost), 0.0, 1.0)));
  let gain = (2.15 + 1.35 * aura.u_boost + 0.85 * aura.u_heat) * diamonds;
  let alpha = clamp((facing * env + innerCore * 0.42) * (0.68 + 0.26 * aura.u_boost), 0.0, 0.88);
  return vec4<f32>(plasma * gain * alpha, alpha);
}`);

export function thrusterPlumeMaterial(halfLength: number, reducedMotion = false): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: THRUSTER_VERTEX_GLSL, fragment: THRUSTER_FRAGMENT_GLSL },
    wgsl: { vertex: THRUSTER_VERTEX_WGSL, fragment: THRUSTER_FRAGMENT_WGSL },
    uniforms: {
      u_halfLen: { type: "f32", value: halfLength },
      [THRUSTER_HEAT_UNIFORM]: { type: "f32", value: 0.25 },
      [THRUSTER_BOOST_UNIFORM]: { type: "f32", value: 0 },
      u_motion: { type: "f32", value: reducedMotion ? 0 : 1 }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  });
}

/**
 * Translucent RPM-driven quadcopter rotor-blur disc (WP-07): concentric shroud ring + 3-blade motion sweep on flat
 * instanced boxes, giving hovering drones visible lift and kinetic rotor spin in 1 instanced draw call.
 */
const ROTOR_VERTEX_GLSL = `out vec2 vRotorDisc;
void main() {
  vRotorDisc = position.xz / max(u_radius, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * (modelMatrix * instanceMatrix * vec4(position, 1.0));
}`;

export const ROTOR_FRAGMENT_GLSL = `in vec2 vRotorDisc;
out vec4 outColor;
void main() {
  float r = length(vRotorDisc);
  if (r > 1.0) discard;
  float ang = atan(vRotorDisc.y, vRotorDisc.x);
  float spin = mod(u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * 34.0 * u_motion;
  float blades = 0.38 + 0.62 * pow(0.5 + 0.5 * cos(ang * 3.0 + spin), 2.0);
  float ring = smoothstep(0.80, 0.92, r) * (1.0 - smoothstep(0.94, 1.0, r));
  float body = smoothstep(0.18, 0.34, r) * (1.0 - smoothstep(0.76, 0.96, r)) * blades;
  vec3 tint = mix(vec3(0.22, 0.78, 0.98), vec3(1.0, 0.48, 0.16), clamp(u_heat, 0.0, 1.0));
  // Disc sits inside the sculpted duct throat: the spinner hub shows through, the tip ring meets the shroud wall and stays
  // below bloom threshold so it reads as blade blur instead of a pale flat plate.
  float alpha = clamp(body * 0.2 + ring * 0.42, 0.0, 0.6);
  outColor = vec4(tint * (0.75 + ring * 0.9), alpha);
}`;

const ROTOR_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct RotorVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) disc: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, ${WGSL_INSTANCE_INPUTS}) -> RotorVarying {
  var out: RotorVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  out.disc = a_position.xz / max(aura.u_radius, 1e-4);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * (aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0)));
  return out;
}`);

const ROTOR_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(@location(0) vRotorDisc: vec2<f32>) -> @location(0) vec4<f32> {
  let r = length(vRotorDisc);
  if (r > 1.0) { discard; }
  let ang = atan2(vRotorDisc.y, vRotorDisc.x);
  let spin = a3dModF(aura.u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * 34.0 * aura.u_motion;
  let blades = 0.38 + 0.62 * pow(0.5 + 0.5 * cos(ang * 3.0 + spin), 2.0);
  let ring = smoothstep(0.80, 0.92, r) * (1.0 - smoothstep(0.94, 1.0, r));
  let body = smoothstep(0.18, 0.34, r) * (1.0 - smoothstep(0.76, 0.96, r)) * blades;
  let tint = mix(vec3<f32>(0.22, 0.78, 0.98), vec3<f32>(1.0, 0.48, 0.16), vec3<f32>(clamp(aura.u_heat, 0.0, 1.0)));
  let alpha = clamp(body * 0.2 + ring * 0.42, 0.0, 0.6);
  return vec4<f32>(tint * (0.75 + ring * 0.9), alpha);
}`);

export function rotorBlurMaterial(radius: number, reducedMotion = false): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: ROTOR_VERTEX_GLSL, fragment: ROTOR_FRAGMENT_GLSL },
    wgsl: { vertex: ROTOR_VERTEX_WGSL, fragment: ROTOR_FRAGMENT_WGSL },
    uniforms: {
      u_radius: { type: "f32", value: radius },
      [THRUSTER_HEAT_UNIFORM]: { type: "f32", value: 0.2 },
      u_motion: { type: "f32", value: reducedMotion ? 0 : 1 }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  });
}

/** GU47 phase 3 contact shadow: a dark disc with a soft radial falloff on a flat instanced box (one draw for all drones). */
const CONTACT_SHADOW_VERTEX_GLSL = `out vec2 vTdDisc;
void main() {
  // Instance-local metres (the box size rides in the instance scale, as for the molten veins); round 4 drew squares
  // from the raw unit-box position.
  vTdDisc = (mat3(modelMatrix) * (mat3(instanceMatrix) * position)).xz / u_radius;
  gl_Position = projectionMatrix * viewMatrix * (modelMatrix * instanceMatrix * vec4(position, 1.0));
}`;

export const CONTACT_SHADOW_FRAGMENT_GLSL = `in vec2 vTdDisc;
out vec4 outColor;
void main() {
  float r = length(vTdDisc);
  float a = u_opacity * (1.0 - smoothstep(0.15, 1.0, r));
  outColor = vec4(0.0, 0.0, 0.0, a);
}`;

/** A3/W6: WGSL twin of the contact shadow (not fogged, like the GLSL). */
const CONTACT_SHADOW_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct DiscVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) disc: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, ${WGSL_INSTANCE_INPUTS}) -> DiscVarying {
  var out: DiscVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  out.disc = a3dMat3Mul(aura.u_modelMatrix, a3dMat3Mul(instanceMatrix, a_position)).xz / aura.u_radius;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * (aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0)));
  return out;
}`);

const CONTACT_SHADOW_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vTdDisc: vec2<f32>) -> @location(0) vec4<f32> {
  let r = length(vTdDisc);
  let a = aura.u_opacity * (1.0 - smoothstep(0.15, 1.0, r));
  return vec4<f32>(0.0, 0.0, 0.0, a);
}`);

/** `radius` is half the box footprint in metres. */
export function contactShadowMaterial(opacity: number, radius: number): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: CONTACT_SHADOW_VERTEX_GLSL, fragment: CONTACT_SHADOW_FRAGMENT_GLSL },
    wgsl: { vertex: CONTACT_SHADOW_VERTEX_WGSL, fragment: CONTACT_SHADOW_FRAGMENT_WGSL },
    uniforms: { u_opacity: { type: "f32", value: opacity }, u_radius: { type: "f32", value: radius } },
    transparent: true,
    depthWrite: false
  });
}

/**
 * 8x4 sprite-sheet flipbook burst card material (WP-07): samples procedural `createFlipbookAtlas("plasma" | "sparks")`
 * RGBA8 textures on camera-aligned or drone-anchored burst quads (`u_burst = [frameIndex, opacity, hdrGain, 0]`).
 */
export const FLIPBOOK_BURST_UNIFORM = "u_burst";

const FLIPBOOK_VERTEX_GLSL = `out vec2 vBurstUv;
void main() {
  vBurstUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

export const FLIPBOOK_FRAGMENT_GLSL = `in vec2 vBurstUv;
out vec4 outColor;
void main() {
  float idx = floor(clamp(u_burst.x, 0.0, 31.0));
  float col = mod(idx, 8.0);
  float row = floor(idx / 8.0);
  vec2 cellUv = vec2((col + clamp(vBurstUv.x, 0.02, 0.98)) / 8.0, (row + clamp(1.0 - vBurstUv.y, 0.02, 0.98)) / 4.0);
  vec4 tex = texture(flipbookMap, cellUv);
  float alpha = clamp(tex.a * u_burst.y, 0.0, 1.0);
  outColor = vec4(tex.rgb * u_burst.z * alpha, alpha);
}`;

const FLIPBOOK_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BurstVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> BurstVarying {
  var out: BurstVarying;
  out.uv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(a_position, 1.0));
  return out;
}`);

const FLIPBOOK_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(@location(0) vBurstUv: vec2<f32>) -> @location(0) vec4<f32> {
  let idx = floor(clamp(aura.u_burst.x, 0.0, 31.0));
  let col = a3dModF(idx, 8.0);
  let row = floor(idx / 8.0);
  let cellUv = vec2<f32>((col + clamp(vBurstUv.x, 0.02, 0.98)) / 8.0, (row + clamp(1.0 - vBurstUv.y, 0.02, 0.98)) / 4.0);
  let tex = textureSample(u_flipbookMapTexture, u_flipbookMapSampler, cellUv);
  let alpha = clamp(tex.a * aura.u_burst.y, 0.0, 1.0);
  return vec4<f32>(tex.rgb * aura.u_burst.z * alpha, alpha);
}`);

export function flipbookBurstMaterial(flipbookTexture: AuraTextureRef): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: FLIPBOOK_VERTEX_GLSL, fragment: FLIPBOOK_FRAGMENT_GLSL },
    wgsl: { vertex: FLIPBOOK_VERTEX_WGSL, fragment: FLIPBOOK_FRAGMENT_WGSL },
    uniforms: {
      flipbookMap: { type: "texture2d", value: flipbookTexture },
      [FLIPBOOK_BURST_UNIFORM]: { type: "vec4", value: [0, 0, 2.4, 0] }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  });
}

/**
 * 6.4.2 Slanted backlit falling rain streaks (paired GLSL ES 3.00 + WGSL): GPU-animated falling rain curtains angled
 * into the crosswind and softly backlit by sodium lamps & neon towers over the wet Megacity causeway.
 */
const RAIN_CURTAIN_VERTEX_GLSL = `out vec2 vRainUv;
out vec3 vRainWorld;
out float vRainSeed;
void main() {
  vRainUv = uv;
  vec3 center = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vRainSeed = fract(sin(dot(center.xz, vec2(12.9898, 78.233))) * 43758.5453);
  float t = mod(u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * u_motion;
  float fallY = mod(vRainSeed * 18.0 - t * (19.0 + 7.0 * vRainSeed), 18.0);
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 wp = vec3(center.x, fallY + 0.6, center.z) + camRight * position.x + vec3(0.14, 1.0, 0.0) * position.z;
  vRainWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

export const RAIN_CURTAIN_FRAGMENT_GLSL = `in vec2 vRainUv;
in vec3 vRainWorld;
in float vRainSeed;
out vec4 outColor;
void main() {
  float across = 1.0 - smoothstep(0.0, 0.48, abs(vRainUv.x - 0.5));
  float along = smoothstep(0.0, 0.22, vRainUv.y) * (1.0 - smoothstep(0.68, 1.0, vRainUv.y));
  float dist = length(cameraPosition - vRainWorld);
  float distFade = smoothstep(2.5, 9.0, dist) * (1.0 - smoothstep(42.0, 95.0, dist));
  float deckFade = smoothstep(0.15, 1.4, vRainWorld.y);
  vec3 tint = mix(vec3(0.45, 0.78, 1.15), vec3(1.10, 0.68, 0.34), smoothstep(0.55, 0.92, vRainSeed));
  float a = across * along * distFade * deckFade * u_rainAlpha;
  outColor = vec4(tint * a * 1.45, a);
}`;

const RAIN_CURTAIN_VERTEX_WGSL = wgslStage([WGSL_CLIP, WGSL_MATH], /* wgsl */ `
struct RainCurtainVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) world: vec3<f32>,
  @location(2) seed: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>, ${WGSL_INSTANCE_INPUTS}) -> RainCurtainVarying {
  var out: RainCurtainVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let center = (aura.u_modelMatrix * instanceMatrix * vec4<f32>(0.0, 0.0, 0.0, 1.0)).xyz;
  let seed = fract(sin(dot(center.xz, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  out.uv = a_uv;
  out.seed = seed;
  let t = a3dModF(aura.u_time, ${MOLTEN_TIME_WRAP.toFixed(1)}) * aura.u_motion;
  let fallY = a3dModF(seed * 18.0 - t * (19.0 + 7.0 * seed), 18.0);
  let camRight = vec3<f32>(aura.u_viewMatrix[0][0], aura.u_viewMatrix[1][0], aura.u_viewMatrix[2][0]);
  let wp = vec3<f32>(center.x, fallY + 0.6, center.z) + camRight * a_position.x + vec3<f32>(0.14, 1.0, 0.0) * a_position.z;
  out.world = wp;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(wp, 1.0));
  return out;
}`);

const RAIN_CURTAIN_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vRainUv: vec2<f32>, @location(1) vRainWorld: vec3<f32>, @location(2) vRainSeed: f32) -> @location(0) vec4<f32> {
  let across = 1.0 - smoothstep(0.0, 0.48, abs(vRainUv.x - 0.5));
  let along = smoothstep(0.0, 0.22, vRainUv.y) * (1.0 - smoothstep(0.68, 1.0, vRainUv.y));
  let dist = length(aura.u_cameraPosition - vRainWorld);
  let distFade = smoothstep(2.5, 9.0, dist) * (1.0 - smoothstep(42.0, 95.0, dist));
  let deckFade = smoothstep(0.15, 1.4, vRainWorld.y);
  let tint = mix(vec3<f32>(0.45, 0.78, 1.15), vec3<f32>(1.10, 0.68, 0.34), vec3<f32>(smoothstep(0.55, 0.92, vRainSeed)));
  let a = across * along * distFade * deckFade * aura.u_rainAlpha;
  return vec4<f32>(tint * a * 1.45, a);
}`);

export function backlitRainMaterial(alpha: number, reducedMotion = false): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: RAIN_CURTAIN_VERTEX_GLSL, fragment: RAIN_CURTAIN_FRAGMENT_GLSL },
    wgsl: { vertex: RAIN_CURTAIN_VERTEX_WGSL, fragment: RAIN_CURTAIN_FRAGMENT_WGSL },
    uniforms: {
      u_rainAlpha: { type: "f32", value: reducedMotion ? 0 : alpha },
      u_motion: { type: "f32", value: reducedMotion ? 0 : 1 }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  });
}

/**
 * Brightness of a thruster spark, cold and the extra at full heat. The sparks fly back towards the chase camera at 10 to 26 m/s,
 * so main.ts also lets them shrink away before they reach it (wake.ts `clearOfCamera`): bright streaks rushing past the lens
 * swept the lower half of the view several times a second (WCAG 2.3.1).
 */
export const SPARK_GLOW = { base: 1.1, heat: 0.45 } as const;

/**
 * 6.4.2 Depth-bouncing plasma thruster sparks (paired GLSL ES 3.00 + WGSL): velocity-stretched hot ion/amber spark
 * bolts that bounce off the wet causeway deck behind the player drone and shift hotter as core thermal climbs.
 */
const PLASMA_SPARK_VERTEX_GLSL = `out vec3 vSparkLocal;
void main() {
  vSparkLocal = position;
  gl_Position = projectionMatrix * viewMatrix * (modelMatrix * instanceMatrix * vec4(position, 1.0));
}`;

export const PLASMA_SPARK_FRAGMENT_GLSL = `in vec3 vSparkLocal;
out vec4 outColor;
void main() {
  float core = 1.0 - smoothstep(0.0, 0.55, length(vSparkLocal.xy) * 2.0);
  float streak = 1.0 - smoothstep(0.0, 0.52, abs(vSparkLocal.z));
  float hot = clamp(u_heat, 0.0, 1.0);
  vec3 coolCol = vec3(0.32, 0.88, 1.35);
  vec3 hotCol = vec3(1.55, 0.72, 0.16);
  vec3 tint = mix(coolCol, hotCol, smoothstep(0.22, 0.82, hot));
  vec3 col = mix(tint, vec3(1.85, 1.78, 1.55), core * 0.65);
  float alpha = clamp((0.35 + 0.65 * core) * streak, 0.0, 1.0);
  outColor = vec4(col * (${SPARK_GLOW.base.toFixed(2)} + ${SPARK_GLOW.heat.toFixed(2)} * hot) * alpha, alpha);
}`;

const PLASMA_SPARK_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SparkVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) local: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, ${WGSL_INSTANCE_INPUTS}) -> SparkVarying {
  var out: SparkVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  out.local = a_position;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * (aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0)));
  return out;
}`);

const PLASMA_SPARK_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vSparkLocal: vec3<f32>) -> @location(0) vec4<f32> {
  let core = 1.0 - smoothstep(0.0, 0.55, length(vSparkLocal.xy) * 2.0);
  let streak = 1.0 - smoothstep(0.0, 0.52, abs(vSparkLocal.z));
  let hot = clamp(aura.u_heat, 0.0, 1.0);
  let coolCol = vec3<f32>(0.32, 0.88, 1.35);
  let hotCol = vec3<f32>(1.55, 0.72, 0.16);
  let tint = mix(coolCol, hotCol, vec3<f32>(smoothstep(0.22, 0.82, hot)));
  let col = mix(tint, vec3<f32>(1.85, 1.78, 1.55), vec3<f32>(core * 0.65));
  let alpha = clamp((0.35 + 0.65 * core) * streak, 0.0, 1.0);
  return vec4<f32>(col * (${SPARK_GLOW.base.toFixed(2)} + ${SPARK_GLOW.heat.toFixed(2)} * hot) * alpha, alpha);
}`);

export function plasmaSparkMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: PLASMA_SPARK_VERTEX_GLSL, fragment: PLASMA_SPARK_FRAGMENT_GLSL },
    wgsl: { vertex: PLASMA_SPARK_VERTEX_WGSL, fragment: PLASMA_SPARK_FRAGMENT_WGSL },
    uniforms: {
      [THRUSTER_HEAT_UNIFORM]: { type: "f32", value: 0.25 }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  });
}
