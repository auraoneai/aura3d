/**
 * Bunker Zero — 6.4.2 Visual Reinvention Module.
 *
 * Paired GLSL ES 3.00 + WebGPU WGSL (`/* @aura3d-bindings *\/`) tactical bunker upgrades:
 * - Damp specular textured concrete floor catching real pools & wet reflections of overhead fluorescent tubes
 * - Relief-textured riveted steel bunker wall seam plates & bolted kickplates
 * - Subtle drifting industrial corridor steam wisps venting from pipes & drains
 * - Crisp charred impact scorch & glowing-ember bullet/blast crater marks
 *
 * Strictly environment-only: ZERO enemy/hound tinting (all hostiles stay 100% natural colored).
 */
import {
  effects,
  geometry,
  instances,
  material,
  primitives,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { WGSL_CLIP, WGSL_ENVIRONMENT_FOG, WGSL_MATH, wgslStage } from "../../../showcase-port-shared/wgsl-twins";
import { CELL } from "../maps";

export const BZ_IMPACT_MARK_COUNT = 12;
export const impactMarkId = (i: number): string => `bz-impact-mark-${i}`;

function hexLinear(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16) || 0;
  const ch = (s: number) => {
    const v = ((n >> s) & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return [ch(16), ch(8), ch(0)];
}

/* ========================================================================== */
/* 1. Damp Specular Textured Concrete Floor + Fluorescent Tube Light Pools    */
/* ========================================================================== */

const DAMP_FLOOR_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vBzWorld;
out vec3 vBzNormal;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vBzWorld = wp.xyz;
  vBzNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const DAMP_FLOOR_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vBzWorld;
in vec3 vBzNormal;
out vec4 outColor;

float bzHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float bzNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(bzHash(i), bzHash(i + vec2(1.0, 0.0)), u.x),
    mix(bzHash(i + vec2(0.0, 1.0)), bzHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float bzFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * bzNoise(p);
    p = rot * p * 2.06 + vec2(9.2, 13.7);
    a *= 0.5;
  }
  return v;
}

float bzGgxD(float ndh, float rough) {
  float a = max(rough * rough, 0.015);
  float a2 = a * a;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-4);
}

void main() {
  vec3 wp = vBzWorld;
  vec3 V = normalize(cameraPosition - wp);

  // Poured bunker concrete slab expansion joints every 3.0 m cell + sub-score lines
  vec2 cellUv = fract(wp.xz / 3.0);
  float seamX = smoothstep(0.008, 0.026, min(cellUv.x, 1.0 - cellUv.x));
  float seamZ = smoothstep(0.008, 0.026, min(cellUv.y, 1.0 - cellUv.y));
  float jointMask = min(seamX, seamZ);

  // Multi-scale concrete aggregate, trowel streaks, oil stains & damp puddles
  float macroPatch = bzFbm(wp.xz * 0.24 + vec2(4.1, 2.3));
  float aggregate = bzNoise(wp.xz * 6.8) * 0.55 + bzNoise(wp.xz * 18.5) * 0.45;
  float trowel = bzNoise(vec2(wp.x * 2.4, wp.z * 0.65) + macroPatch * 2.2);
  float puddleNoise = bzFbm(wp.xz * 0.36 + vec2(11.4, 7.9));
  float puddle = smoothstep(0.46, 0.72, puddleNoise) * jointMask;
  float dampness = clamp(0.28 + puddle * 0.72, 0.0, 1.0);

  // Textured concrete base: darkens crisply in expansion seams and glossy damp puddles
  vec3 concrete = floorColor * mix(0.68, 1.22, macroPatch) * mix(0.82, 1.18, aggregate) * mix(0.92, 1.08, trowel);
  concrete *= mix(0.42, 1.0, jointMask);
  concrete *= mix(1.0, 0.56, puddle);

  // Micro-bumped concrete normal (flat glass-smooth inside damp puddles, gritty outside)
  float bumpAmp = mix(0.26, 0.035, puddle);
  float hX = bzNoise((wp.xz + vec2(0.05, 0.0)) * 9.5) - bzNoise((wp.xz - vec2(0.05, 0.0)) * 9.5);
  float hZ = bzNoise((wp.xz + vec2(0.0, 0.05)) * 9.5) - bzNoise((wp.xz - vec2(0.0, 0.05)) * 9.5);
  vec3 N = normalize(vec3(hX * bumpAmp, 1.0, hZ * bumpAmp));
  float roughness = mix(0.62, 0.11, puddle);

  // Real pools of cool/warm overhead fluorescent tube light (exact fixture cell lattice: (x*7 + z*13) % 9 == 0)
  int baseCx = int(floor(wp.x / 3.0));
  int baseCz = int(floor(wp.z / 3.0));
  vec3 tubeDiffuse = vec3(0.0);
  vec3 tubeSpec = vec3(0.0);
  float tubeY = max(2.2, ceilingHeight - 0.10);

  for (int dz = -2; dz <= 2; dz++) {
    for (int dx = -2; dx <= 2; dx++) {
      int cx = baseCx + dx;
      int cz = baseCz + dz;
      int hashMod = ((cx * 7 + cz * 13) % 9 + 9) % 9;
      if (hashMod != 0) continue;
      float tx = (float(cx) + 0.5) * 3.0;
      float tz = (float(cz) + 0.5) * 3.0;
      // Closest point along the 1.24 m X-oriented overhead fluorescent tube segment
      float segX = clamp(wp.x, tx - 0.64, tx + 0.64);
      vec3 tubePt = vec3(segX, tubeY, tz);
      vec3 toLight = tubePt - wp;
      float dist2 = dot(toLight, toLight);
      vec3 L = toLight * inversesqrt(max(dist2, 0.01));

      // Subtle cool-fluorescent vs warm-tungsten tube variation across corridor bays
      float coolPick = fract(sin(float(cx * 31 + cz * 17)) * 43758.5453);
      vec3 coolWhite = vec3(0.76, 0.90, 1.0);
      vec3 tubeCol = mix(lampColor, mix(lampColor, coolWhite, 0.58), step(0.45, coolPick));
      float atten = 1.0 / (1.0 + dist2 * 0.14 + dist2 * dist2 * 0.008);
      float cone = smoothstep(0.18, 0.88, L.y);

      float ndl = max(dot(N, L), 0.0);
      tubeDiffuse += tubeCol * (atten * cone * ndl * 1.48);

      // Elongated specular reflection of the overhead tube on damp concrete puddles
      vec3 R = reflect(-V, N);
      float tHit = max(0.0, (tubeY - wp.y) / max(R.y, 0.04));
      vec3 hitPos = wp + R * tHit;
      float specSegX = clamp(hitPos.x, tx - 0.68, tx + 0.68);
      vec3 specPt = vec3(specSegX, tubeY, tz);
      vec3 Ls = normalize(specPt - wp);
      vec3 H = normalize(Ls + V);
      float ndh = max(dot(N, H), 0.0);
      float fres = 0.04 + 0.96 * pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 4.0);
      float specD = bzGgxD(ndh, roughness);
      float tubeDist = length(hitPos.xz - vec2(specSegX, tz));
      float tubeGlint = exp(-tubeDist * tubeDist * mix(0.65, 3.6, puddle));
      tubeSpec += tubeCol * (min(specD * fres * 0.42, 2.2) + tubeGlint * mix(0.18, 1.15, puddle)) * atten * (0.45 + 0.55 * dampness);
    }
  }

  // Subtle player-carried lamp fill on close concrete grain + cool overhead ambient floor tone
  float camDist = length(cameraPosition.xz - wp.xz);
  float playerPool = exp(-camDist * camDist * 0.045) * 0.24;
  vec3 ambient = concrete * (vec3(0.16, 0.18, 0.20) + lampColor * (0.10 + playerPool));
  vec3 lit = ambient + concrete * tubeDiffuse + tubeSpec;

  a3dWriteSsrMaterial(N, wp, roughness);
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const DAMP_FLOOR_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BzFloorOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vBzWorld: vec3<f32>,
  @location(1) vBzNormal: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>
) -> BzFloorOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: BzFloorOut;
  out.vBzWorld = wp.xyz;
  out.vBzNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`);

const DAMP_FLOOR_FRAGMENT_WGSL = wgslStage(["#include <a3d_ssr>", WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
fn bzHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn bzNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(bzHash(i), bzHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(bzHash(i + vec2<f32>(0.0, 1.0)), bzHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}
fn bzFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  let rot = mat2x2<f32>(0.80, 0.60, -0.60, 0.80);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * bzNoise(p);
    p = rot * p * 2.06 + vec2<f32>(9.2, 13.7);
    a = a * 0.5;
  }
  return v;
}
fn bzGgxD(ndh: f32, rough: f32) -> f32 {
  let a = max(rough * rough, 0.015);
  let a2 = a * a;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-4);
}
@fragment fn fs_main(
  @location(0) vBzWorld: vec3<f32>,
  @location(1) vBzNormal: vec3<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _n0 = vBzNormal;
  let wp = vBzWorld;
  let V = a3dSafeNormalize3(aura.u_cameraPosition - wp, vec3<f32>(0.0, 1.0, 0.0));

  let cellUv = fract(wp.xz / 3.0);
  let seamX = smoothstep(0.008, 0.026, min(cellUv.x, 1.0 - cellUv.x));
  let seamZ = smoothstep(0.008, 0.026, min(cellUv.y, 1.0 - cellUv.y));
  let jointMask = min(seamX, seamZ);

  let broadPatch = bzFbm(wp.xz * 0.24 + vec2<f32>(4.1, 2.3));
  let aggregate = bzNoise(wp.xz * 6.8) * 0.55 + bzNoise(wp.xz * 18.5) * 0.45;
  let trowel = bzNoise(vec2<f32>(wp.x * 2.4, wp.z * 0.65) + vec2<f32>(broadPatch * 2.2));
  let puddleNoise = bzFbm(wp.xz * 0.36 + vec2<f32>(11.4, 7.9));
  let puddle = smoothstep(0.46, 0.72, puddleNoise) * jointMask;
  let dampness = clamp(0.28 + puddle * 0.72, 0.0, 1.0);

  var concrete = aura.u_floorColor * mix(0.68, 1.22, broadPatch) * mix(0.82, 1.18, aggregate) * mix(0.92, 1.08, trowel);
  concrete = concrete * mix(0.42, 1.0, jointMask) * mix(1.0, 0.56, puddle);

  let bumpAmp = mix(0.26, 0.035, puddle);
  let hX = bzNoise((wp.xz + vec2<f32>(0.05, 0.0)) * 9.5) - bzNoise((wp.xz - vec2<f32>(0.05, 0.0)) * 9.5);
  let hZ = bzNoise((wp.xz + vec2<f32>(0.0, 0.05)) * 9.5) - bzNoise((wp.xz - vec2<f32>(0.0, 0.05)) * 9.5);
  let N = normalize(vec3<f32>(hX * bumpAmp, 1.0, hZ * bumpAmp));
  let roughness = mix(0.62, 0.11, puddle);

  let baseCx = i32(floor(wp.x / 3.0));
  let baseCz = i32(floor(wp.z / 3.0));
  var tubeDiffuse = vec3<f32>(0.0);
  var tubeSpec = vec3<f32>(0.0);
  let tubeY = max(2.2, aura.u_ceilingHeight - 0.10);

  for (var dz: i32 = -2; dz <= 2; dz = dz + 1) {
    for (var dx: i32 = -2; dx <= 2; dx = dx + 1) {
      let cx = baseCx + dx;
      let cz = baseCz + dz;
      let hashMod = (((cx * 7 + cz * 13) % 9) + 9) % 9;
      if (hashMod != 0) { continue; }
      let tx = (f32(cx) + 0.5) * 3.0;
      let tz = (f32(cz) + 0.5) * 3.0;
      let segX = clamp(wp.x, tx - 0.64, tx + 0.64);
      let tubePt = vec3<f32>(segX, tubeY, tz);
      let toLight = tubePt - wp;
      let dist2 = dot(toLight, toLight);
      let L = toLight * inverseSqrt(max(dist2, 0.01));

      let coolPick = fract(sin(f32(cx * 31 + cz * 17)) * 43758.5453);
      let coolWhite = vec3<f32>(0.76, 0.90, 1.0);
      let tubeCol = mix(aura.u_lampColor, mix(aura.u_lampColor, coolWhite, 0.58), step(0.45, coolPick));
      let atten = 1.0 / (1.0 + dist2 * 0.14 + dist2 * dist2 * 0.008);
      let cone = smoothstep(0.18, 0.88, L.y);

      let ndl = max(dot(N, L), 0.0);
      tubeDiffuse = tubeDiffuse + tubeCol * (atten * cone * ndl * 1.48);

      let R = reflect(-V, N);
      let tHit = max(0.0, (tubeY - wp.y) / max(R.y, 0.04));
      let hitPos = wp + R * tHit;
      let specSegX = clamp(hitPos.x, tx - 0.68, tx + 0.68);
      let specPt = vec3<f32>(specSegX, tubeY, tz);
      let Ls = a3dSafeNormalize3(specPt - wp, vec3<f32>(0.0, 1.0, 0.0));
      let H = a3dSafeNormalize3(Ls + V, vec3<f32>(0.0, 1.0, 0.0));
      let ndh = max(dot(N, H), 0.0);
      let fres = 0.04 + 0.96 * a3dPow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 4.0);
      let specD = bzGgxD(ndh, roughness);
      let tubeDist = length(hitPos.xz - vec2<f32>(specSegX, tz));
      let tubeGlint = exp(-tubeDist * tubeDist * mix(0.65, 3.6, puddle));
      tubeSpec = tubeSpec + tubeCol * (min(specD * fres * 0.42, 2.2) + tubeGlint * mix(0.18, 1.15, puddle)) * atten * (0.45 + 0.55 * dampness);
    }
  }

  let camDist = length(aura.u_cameraPosition.xz - wp.xz);
  let playerPool = exp(-camDist * camDist * 0.045) * 0.24;
  let ambient = concrete * (vec3<f32>(0.16, 0.18, 0.20) + aura.u_lampColor * (0.10 + playerPool));
  let lit = ambient + concrete * tubeDiffuse + tubeSpec;
  let fogged = a3dApplyEnvironmentFog(max(lit, vec3<f32>(0.0)), wp, fragCoord.xy);

  a3dWriteSsrMaterial(N, wp, roughness);
  return vec4<f32>(fogged, 1.0);
}`);

/** Damp specular concrete floor surface catching real overhead fluorescent tube pools (paired GLSL + WGSL). */
export function bunkerDampConcreteFloorMaterial(
  floorHex: string,
  lampHex: string,
  ceilingHeight: number
): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: DAMP_FLOOR_VERTEX_GLSL, fragment: DAMP_FLOOR_FRAGMENT_GLSL },
    wgsl: { vertex: DAMP_FLOOR_VERTEX_WGSL, fragment: DAMP_FLOOR_FRAGMENT_WGSL },
    uniforms: {
      floorColor: { type: "color3", value: hexLinear(floorHex) },
      lampColor: { type: "color3", value: hexLinear(lampHex) },
      ceilingHeight: { type: "f32", value: ceilingHeight }
    },
    fog: true,
    receiveShadow: false
  });
}

/* ========================================================================== */
/* 2. Relief-Textured Riveted Bunker Masonry Wall Plates (1 Instanced Draw)   */
/* ========================================================================== */

function appendBoxMesh(
  positions: number[],
  indices: number[],
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const base = positions.length / 3;
  const pts: readonly (readonly [number, number, number])[] = [
    [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
    [cx + hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz - hz], [cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz]
  ];
  for (const [x, y, z] of pts) positions.push(x, y, z);
  const faces: readonly [number, number, number, number][] = [
    [0, 1, 2, 3], [4, 5, 6, 7], [5, 0, 3, 6], [1, 4, 7, 2], [3, 2, 7, 6], [5, 4, 1, 0]
  ];
  for (const [a, b, c, d] of faces) {
    indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
  }
}

let cachedWallRivetSpec: ReturnType<typeof geometry.define> | null = null;
function rivetedWallSeamSpec() {
  if (!cachedWallRivetSpec) {
    const positions: number[] = [];
    const indices: number[] = [];
    // Unit-width (CELL = 3.0 m) steel blast-wall reinforcement panel facing +Z (local z = 0..0.06):
    // 1. Vertical riveted seam strap on left & right cell joints
    appendBoxMesh(positions, indices, -1.42, 0.5, 0.024, 0.14, 1.0, 0.048);
    appendBoxMesh(positions, indices, 1.42, 0.5, 0.024, 0.14, 1.0, 0.048);
    // 2. Horizontal mid-wainscot bolted blast rail + upper cornice lintel band
    appendBoxMesh(positions, indices, 0, 0.34, 0.022, 2.94, 0.055, 0.044);
    appendBoxMesh(positions, indices, 0, 0.86, 0.020, 2.94, 0.048, 0.040);
    // 3. Raised forged steel rivets along the wainscot rail and vertical seam straps
    for (let i = 0; i < 6; i += 1) {
      const rx = -1.2 + i * 0.48;
      appendBoxMesh(positions, indices, rx, 0.34, 0.050, 0.038, 0.038, 0.024);
      appendBoxMesh(positions, indices, rx, 0.86, 0.046, 0.034, 0.034, 0.022);
    }
    for (let j = 0; j < 4; j += 1) {
      const ry = 0.14 + j * 0.24;
      appendBoxMesh(positions, indices, -1.42, ry, 0.054, 0.036, 0.036, 0.024);
      appendBoxMesh(positions, indices, 1.42, ry, 0.054, 0.036, 0.036, 0.024);
    }
    const base = geometry.define({ positions, indices });
    cachedWallRivetSpec = geometry.define({ positions, indices, normals: geometry.computeNormals(base) });
  }
  return cachedWallRivetSpec;
}

const RIVETED_WALL_STEEL = material.metal({
  name: "riveted bunker masonry steel plate",
  color: "#383e44",
  roughness: 0.42,
  metallic: 0.82,
  clearcoat: 0
});

/** Single-draw instanced riveted steel bunker reinforcement ribs & bolt heads along corridor walls. */
export function buildRivetedWallPlatesInstances(
  name: string,
  transforms: readonly AuraTransformSpec[]
): AuraNodeBuilder<AuraSceneNode> {
  return instances.custom(rivetedWallSeamSpec(), {
    name,
    transforms: [...transforms],
    material: RIVETED_WALL_STEEL,
    castShadow: false,
    receiveShadow: true
  }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/* ========================================================================== */
/* 3. Subtle Drifting Corridor Steam Wisps (Paired GLSL + WGSL, 1 Draw)       */
/* ========================================================================== */

const STEAM_VERTEX_GLSL = /* glsl */ `
layout(location = 4) in vec4 a_color;
out vec2 vSteamUv;
out float vSteamSeed;

void main() {
  vec3 pos = position;
  float seed = a_color.r * 6.2831853;
  float sway = sin(uTime * 0.72 + seed + uv.y * 2.4) * 0.14 * uv.y;
  pos.x += sway;
  pos.z += cos(uTime * 0.58 + seed * 1.3 + uv.y * 2.1) * 0.12 * uv.y;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vSteamUv = uv;
  vSteamSeed = seed;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const STEAM_FRAGMENT_GLSL = /* glsl */ `
in vec2 vSteamUv;
in float vSteamSeed;
out vec4 outColor;

float stHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float stNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(stHash(i), stHash(i + vec2(1.0, 0.0)), u.x),
    mix(stHash(i + vec2(0.0, 1.0)), stHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 q = vec2(vSteamUv.x * 2.8 + sin(vSteamUv.y * 3.2 - uTime * 0.55 + vSteamSeed) * 0.35, vSteamUv.y * 2.6 - uTime * 0.42);
  float wisp = stNoise(q) * 0.62 + stNoise(q * 2.3 + vec2(4.7, -uTime * 0.35)) * 0.38;
  float edgeX = 1.0 - smoothstep(0.18, 0.50, abs(vSteamUv.x - 0.5));
  float edgeY = smoothstep(0.0, 0.24, vSteamUv.y) * (1.0 - smoothstep(0.58, 1.0, vSteamUv.y));
  float alpha = smoothstep(0.34, 0.78, wisp) * edgeX * edgeY * 0.24;
  if (alpha < 0.008) discard;
  outColor = vec4(steamColor, alpha);
}`;

const STEAM_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SteamOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vSteamUv: vec2<f32>,
  @location(1) vSteamSeed: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(4) a_color: vec4<f32>
) -> SteamOut {
  let seed = a_color.r * 6.2831853;
  let sway = sin(aura.u_time * 0.72 + seed + a_uv.y * 2.4) * 0.14 * a_uv.y;
  let swayZ = cos(aura.u_time * 0.58 + seed * 1.3 + a_uv.y * 2.1) * 0.12 * a_uv.y;
  let pos = vec3<f32>(a_position.x + sway, a_position.y, a_position.z + swayZ);
  let wp = aura.u_modelMatrix * vec4<f32>(pos, 1.0);
  var out: SteamOut;
  out.vSteamUv = a_uv;
  out.vSteamSeed = seed;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`);

const STEAM_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
fn stHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn stNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(stHash(i), stHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(stHash(i + vec2<f32>(0.0, 1.0)), stHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}
@fragment fn fs_main(
  @location(0) vSteamUv: vec2<f32>,
  @location(1) vSteamSeed: f32
) -> @location(0) vec4<f32> {
  let q = vec2<f32>(vSteamUv.x * 2.8 + sin(vSteamUv.y * 3.2 - aura.u_time * 0.55 + vSteamSeed) * 0.35, vSteamUv.y * 2.6 - aura.u_time * 0.42);
  let wisp = stNoise(q) * 0.62 + stNoise(q * 2.3 + vec2<f32>(4.7, -aura.u_time * 0.35)) * 0.38;
  let edgeX = 1.0 - smoothstep(0.18, 0.50, abs(vSteamUv.x - 0.5));
  let edgeY = smoothstep(0.0, 0.24, vSteamUv.y) * (1.0 - smoothstep(0.58, 1.0, vSteamUv.y));
  let alpha = smoothstep(0.34, 0.78, wisp) * edgeX * edgeY * 0.24;
  if (alpha < 0.008) { discard; }
  return vec4<f32>(aura.u_steamColor, alpha);
}`);

/** Builds one batched draw call of subtle drifting corridor steam wisps venting from drains/pipes. */
export function buildCorridorSteamNode(
  name: string,
  vents: readonly { readonly position: readonly [number, number, number] }[],
  lampHex: string
): AuraNodeBuilder<AuraSceneNode> | null {
  if (vents.length === 0) return null;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cap = Math.min(vents.length, 16);
  for (let i = 0; i < cap; i += 1) {
    const v = vents[i]!;
    const cx = v.position[0];
    const cy = 0.05;
    const cz = v.position[2];
    const halfW = 0.56;
    const height = 1.85;
    const seed = ((i * 37) % 100) / 100;
    // Two orthogonal vertical planes per vent so steam reads smoothly from every corridor heading
    const dirs: readonly [number, number][] = [[1, 0], [0, 1]];
    for (const [dx, dz] of dirs) {
      const base = positions.length / 3;
      positions.push(
        cx - dx * halfW, cy, cz - dz * halfW,
        cx + dx * halfW, cy, cz + dz * halfW,
        cx + dx * halfW, cy + height, cz + dz * halfW,
        cx - dx * halfW, cy + height, cz - dz * halfW
      );
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      colors.push(seed, 0, 0, 1, seed, 0, 0, 1, seed, 0, 0, 1, seed, 0, 0, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  const lc = hexLinear(lampHex);
  const steamTint: [number, number, number] = [0.55 + lc[0] * 0.3, 0.60 + lc[1] * 0.3, 0.66 + lc[2] * 0.25];
  return geometry.custom(geometry.define({ positions, uvs, colors, indices }), {
    name,
    material: material.custom({
      glsl: { vertex: STEAM_VERTEX_GLSL, fragment: STEAM_FRAGMENT_GLSL },
      wgsl: { vertex: STEAM_VERTEX_WGSL, fragment: STEAM_FRAGMENT_WGSL },
      uniforms: { steamColor: { type: "color3", value: steamTint } },
      transparent: true,
      depthWrite: false,
      side: "double",
      blending: "normal",
      fog: false
    }),
    castShadow: false,
    receiveShadow: false
  }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/* ========================================================================== */
/* 4. Crisp Bullet-Hole & Blast Scorch Impact Mark Pool (Paired GLSL + WGSL)  */
/* ========================================================================== */

const IMPACT_VERTEX_GLSL = /* glsl */ `
out vec2 vImpUv;
void main() {
  vImpUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const IMPACT_FRAGMENT_GLSL = /* glsl */ `
in vec2 vImpUv;
out vec4 outColor;

void main() {
  vec2 p = vImpUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float jagged = sin(ang * 7.0 + 0.8) * 0.08 + cos(ang * 13.0) * 0.04;
  float rr = r + jagged;

  // Dark chipped crater core + pale concrete spall ring + charred soot halo
  float core = 1.0 - smoothstep(0.14, 0.28, rr);
  float spall = smoothstep(0.18, 0.28, rr) * (1.0 - smoothstep(0.32, 0.48, rr));
  float soot = (1.0 - smoothstep(0.28, 0.94, rr)) * 0.78;
  float heat = clamp(emberHeat, 0.0, 1.0);
  float emberRing = smoothstep(0.08, 0.20, rr) * (1.0 - smoothstep(0.22, 0.36, rr)) * heat;

  vec3 col = mix(vec3(0.03, 0.025, 0.02), vec3(0.34, 0.32, 0.28), spall * 0.65);
  col = mix(col, vec3(0.015, 0.012, 0.01), core);
  col += vec3(1.0, 0.44, 0.08) * emberRing * 2.2;
  float alpha = clamp(max(core * 0.96, max(spall * 0.82, soot)), 0.0, 0.96);
  if (alpha < 0.02) discard;
  outColor = vec4(col, alpha);
}`;

const IMPACT_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct ImpOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vImpUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ImpOut {
  var out: ImpOut;
  out.vImpUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(a_position, 1.0));
  return out;
}`);

const IMPACT_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vImpUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let p = vImpUv * 2.0 - vec2<f32>(1.0);
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let jagged = sin(ang * 7.0 + 0.8) * 0.08 + cos(ang * 13.0) * 0.04;
  let rr = r + jagged;

  let core = 1.0 - smoothstep(0.14, 0.28, rr);
  let spall = smoothstep(0.18, 0.28, rr) * (1.0 - smoothstep(0.32, 0.48, rr));
  let soot = (1.0 - smoothstep(0.28, 0.94, rr)) * 0.78;
  let heat = clamp(aura.u_emberHeat, 0.0, 1.0);
  let emberRing = smoothstep(0.08, 0.20, rr) * (1.0 - smoothstep(0.22, 0.36, rr)) * heat;

  var col = mix(vec3<f32>(0.03, 0.025, 0.02), vec3<f32>(0.34, 0.32, 0.28), spall * 0.65);
  col = mix(col, vec3<f32>(0.015, 0.012, 0.01), core);
  col = col + vec3<f32>(1.0, 0.44, 0.08) * emberRing * 2.2;
  let alpha = clamp(max(core * 0.96, max(spall * 0.82, soot)), 0.0, 0.96);
  if (alpha < 0.02) { discard; }
  return vec4<f32>(col, alpha);
}`);

export function buildImpactMarkNodes(
  runtimeNode: (id: string, opts: { tags: string[] }) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode>[] {
  const mat = material.custom({
    glsl: { vertex: IMPACT_VERTEX_GLSL, fragment: IMPACT_FRAGMENT_GLSL },
    wgsl: { vertex: IMPACT_VERTEX_WGSL, fragment: IMPACT_FRAGMENT_WGSL },
    uniforms: { emberHeat: { type: "f32", value: 0 } },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "normal",
    fog: false
  });
  return Array.from({ length: BZ_IMPACT_MARK_COUNT }, (_, i) =>
    primitives
      .plane({ name: `bunker impact crater ${i}`, material: mat, castShadow: false, receiveShadow: false })
      .position(0, -50, 0)
      .scale([0.36, 1, 0.36])
      .runtime(runtimeNode(impactMarkId(i), { tags: ["decal"] })) as unknown as AuraNodeBuilder<AuraSceneNode>
  );
}

interface ImpactMarkSlot {
  readonly id: string;
  spawnedAt: number;
  active: boolean;
}

/** Ring pool driving crisp bullet-hole spall craters & floor blast scorch marks with cooling ember rims. */
export class BunkerImpactMarkPool {
  private readonly slots: ImpactMarkSlot[];
  private cursor = 0;

  constructor(
    private readonly resolve: (id: string) => (AuraRuntimeNodeHandle & { setUniform?(n: string, v: number): void }) | undefined
  ) {
    this.slots = Array.from({ length: BZ_IMPACT_MARK_COUNT }, (_, i) => ({
      id: impactMarkId(i),
      spawnedAt: -1e9,
      active: false
    }));
  }

  stampWall(
    pos: readonly [number, number, number],
    normal: readonly [number, number, number],
    rotation: readonly [number, number, number],
    nowSec: number,
    size = 0.34
  ): void {
    const slot = this.slots[this.cursor++ % this.slots.length]!;
    const h = this.resolve(slot.id);
    if (!h) return;
    slot.spawnedAt = nowSec;
    slot.active = true;
    h.setPosition(pos[0] + normal[0] * 0.016, pos[1], pos[2] + normal[2] * 0.016)
      .setRotation(rotation[0], rotation[1], rotation[2])
      .setScale([size, 1, size])
      .setVisible(true);
    h.setUniform?.("emberHeat", 1.0);
  }

  stampFloorBlast(x: number, z: number, nowSec: number, size = 1.65): void {
    const slot = this.slots[this.cursor++ % this.slots.length]!;
    const h = this.resolve(slot.id);
    if (!h) return;
    slot.spawnedAt = nowSec;
    slot.active = true;
    h.setPosition(x, 0.022 + (this.cursor % 5) * 0.002, z)
      .setRotation(0, (this.cursor * 1.9) % (Math.PI * 2), 0)
      .setScale([size, 1, size])
      .setVisible(true);
    h.setUniform?.("emberHeat", 1.0);
  }

  tick(nowSec: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;
      const age = nowSec - slot.spawnedAt;
      const h = this.resolve(slot.id);
      if (age >= 20) {
        slot.active = false;
        h?.setVisible(false).setPosition(0, -50, 0);
        continue;
      }
      const heat = Math.max(0, 1 - age / 1.65);
      h?.setUniform?.("emberHeat", heat);
    }
  }

  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.spawnedAt = -1e9;
      this.resolve(slot.id)?.setVisible(false).setPosition(0, -50, 0);
    }
  }
}

export const BZ_CELL_METRES = CELL;

/* ========================================================================== */
/* 5. Aura3D 6.4.2 Blast Shockwaves (`effects.shockwave`)                     */
/* ========================================================================== */

export const BZ_SHOCKWAVE_SLOTS = 2;
export const blastShockwaveId = (i: number): string => `bz-blast-shockwave-${i}`;

interface BlastShockwaveEntry {
  readonly id: string;
  readonly builder: ReturnType<typeof effects.shockwave>;
  readonly maxRadius: number;
  active: boolean;
}

const blastShockwaveEntries: BlastShockwaveEntry[] = [];

/** Builds a 2-slot `effects.shockwave` ring pool triggered on rocket, grenade & barrel blasts. */
export function buildBunkerBlastShockwaveNodes(
  runtimeNode: (id: string, opts: { tags: string[] }) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode>[] {
  blastShockwaveEntries.length = 0;
  return Array.from({ length: BZ_SHOCKWAVE_SLOTS }, (_, i) => {
    const maxRadius = i === 0 ? 5.2 : 6.4;
    const sw = effects.shockwave({
      name: `bunker blast shockwave ${i}`,
      origin: [0, -50, 0],
      maxRadius,
      duration: 0.48,
      ringWidth: 0.24,
      distortion: 0.42,
      chromaticSplit: 0.24,
      tint: i === 0 ? "#ffa34d" : "#ff6b2e"
    });
    // Start fully expired and parked off-floor so frame 1 stays clean
    sw.update(sw.shockwave.duration + 0.05);
    blastShockwaveEntries.push({
      id: blastShockwaveId(i),
      builder: sw,
      maxRadius,
      active: false
    });
    return sw
      .position(0, -50, 0)
      .scale(maxRadius)
      .runtime(runtimeNode(blastShockwaveId(i), { tags: ["vfx"] })) as unknown as AuraNodeBuilder<AuraSceneNode>;
  });
}

type UniformCapableHandle = AuraRuntimeNodeHandle & {
  setUniform?(name: string, value: number | readonly number[]): void;
};

/** Drives the 2-slot `effects.shockwave` pool for explosions and barrel/rocket blasts. */
export class BunkerBlastShockwavePool {
  private cursor = 0;

  constructor(private readonly resolve: (id: string) => UniformCapableHandle | undefined) {}

  trigger(x: number, y: number, z: number, scale = 1): void {
    if (blastShockwaveEntries.length === 0) return;
    const entry = blastShockwaveEntries[this.cursor++ % blastShockwaveEntries.length]!;
    const origin: [number, number, number] = [x, y, z];
    const radius = entry.maxRadius * Math.max(0.6, Math.min(1.5, scale));
    entry.builder.trigger(origin);
    entry.active = true;
    const h = this.resolve(entry.id);
    if (!h) return;
    const u = entry.builder.shockwave.getUniforms();
    h.setPosition(x, y, z).setScale(radius).setVisible(true);
    h.setUniform?.("u_shockOrigin", u.u_shockOrigin!.value as readonly number[]);
    h.setUniform?.("u_shockParams", u.u_shockParams!.value as readonly number[]);
  }

  tick(dt: number): void {
    const step = Math.min(0.05, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (step <= 0) return;
    for (const entry of blastShockwaveEntries) {
      if (!entry.active) continue;
      entry.builder.update(step);
      const h = this.resolve(entry.id);
      if (!entry.builder.shockwave.isActive()) {
        entry.active = false;
        h?.setVisible(false).setPosition(0, -50, 0);
        continue;
      }
      const u = entry.builder.shockwave.getUniforms();
      h?.setUniform?.("u_shockOrigin", u.u_shockOrigin!.value as readonly number[]);
      h?.setUniform?.("u_shockParams", u.u_shockParams!.value as readonly number[]);
    }
  }

  clear(): void {
    for (const entry of blastShockwaveEntries) {
      entry.active = false;
      entry.builder.update(entry.builder.shockwave.duration + 0.05);
      this.resolve(entry.id)?.setVisible(false).setPosition(0, -50, 0);
    }
  }
}

/* ========================================================================== */
/* 6. Aura3D 6.4.2 Tactical Bunker Monitors (`material.ledBillboard`)         */
/* ========================================================================== */

export interface TacticalMonitorPlacement {
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Builds non-instanced tactical bunker wall displays & command-console monitors
 * powered by Aura3D 6.4.2 `material.ledBillboard`.
 */
export function buildTacticalLedDisplayNodes(
  slot: number,
  wallCandidates: readonly AuraTransformSpec[],
  consolePlacement: { readonly x: number; readonly z: number; readonly yaw: number } | null,
  wallH: number,
  staticTag: (suffix: string) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode>[] {
  const accentColors = ["#3de08f", "#45c4e6", "#ff8740", "#d4b64a", "#56d6a2", "#78b8ff", "#ff6842"] as const;
  const accentColor = accentColors[slot % accentColors.length] ?? "#3de08f";
  const ledMat = material.ledBillboard({
    accentColor,
    scanlines: 0.44,
    pixelPitch: 4.8,
    glitch: slot === 2 || slot === 4 ? 0.24 : 0.14,
    emissiveIntensity: 1.45,
    resolution: [96, 56],
    seed: 6410 + slot * 31
  });

  const placements: TacticalMonitorPlacement[] = [];
  if (consolePlacement) {
    // Mount overhead tactical screen directly above the floor's command console, hugging the back wall
    const backX = -Math.sin(consolePlacement.yaw);
    const backZ = -Math.cos(consolePlacement.yaw);
    placements.push({
      position: [
        consolePlacement.x + backX * 0.28,
        Math.min(wallH - 0.62, 1.72),
        consolePlacement.z + backZ * 0.28
      ],
      yaw: consolePlacement.yaw,
      width: 1.38,
      height: 0.72
    });
  }

  // Pick up to 2 spaced-apart corridor wall faces for tactical security/telemetry readouts
  if (wallCandidates.length > 0) {
    const stride = Math.max(1, Math.floor(wallCandidates.length / 3));
    for (let k = 0; k < 2; k += 1) {
      const idx = Math.min(wallCandidates.length - 1, Math.floor(stride * (k + 0.5)));
      const w = wallCandidates[idx];
      if (!w?.position) continue;
      const yaw = w.rotation?.[1] ?? 0;
      const nx = Math.sin(yaw);
      const nz = Math.cos(yaw);
      const px = w.position[0] + nx * 0.048;
      const pz = w.position[2] + nz * 0.048;
      // Avoid overlapping the console monitor
      if (placements.some((p) => Math.hypot(p.position[0] - px, p.position[2] - pz) < 3.2)) continue;
      placements.push({
        position: [px, Math.min(wallH - 0.66, 1.74), pz],
        yaw,
        width: 1.26,
        height: 0.68
      });
    }
  }

  return placements.map((p, idx) =>
    primitives
      .box({
        name: `f${slot} tactical led monitor ${idx}`,
        size: [p.width, p.height, 0.052],
        material: ledMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(p.position[0], p.position[1], p.position[2])
      .rotate(0, p.yaw, 0)
      .runtime(staticTag(`led-monitor-${idx}`)) as unknown as AuraNodeBuilder<AuraSceneNode>
  );
}

/* ========================================================================== */
/* 7. Aura3D 6.4.2 Battle-Scarred Armor Cover (`material.chippedPaint`)       */
/* ========================================================================== */

function appendUvBox(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  yaw = 0
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const rot = (x: number, z: number): [number, number] => [cx + x * c + z * s, cz - x * s + z * c];
  const rotN = (nx: number, nz: number): [number, number] => [nx * c + nz * s, -nx * s + nz * c];

  const faces: readonly {
    n: [number, number, number];
    pts: readonly [number, number, number][];
  }[] = [
    { n: [0, 0, 1], pts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], pts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    { n: [1, 0, 0], pts: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], pts: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], pts: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], pts: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] }
  ];

  for (const face of faces) {
    const base = positions.length / 3;
    const [rnx, rnz] = rotN(face.n[0], face.n[2]);
    for (const [lx, ly, lz] of face.pts) {
      const [wx, wz] = rot(lx, lz);
      positions.push(wx, cy + ly, wz);
      normals.push(rnx, face.n[1], rnz);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/**
 * Single merged draw call per floor of battle-scarred armored bunker barricade plates &
 * cover column blast aprons shaded with Aura3D 6.4.2 `material.chippedPaint`.
 */
export function buildBattleScarredArmorPlatingNode(
  slot: number,
  columns: readonly { readonly position: readonly [number, number, number]; readonly scale: readonly [number, number, number] }[],
  wallCandidates: readonly AuraTransformSpec[],
  staticTag: (suffix: string) => Parameters<AuraNodeBuilder<AuraSceneNode>["runtime"]>[0]
): AuraNodeBuilder<AuraSceneNode> | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 1. Bolted ballistic armor collars around every structural cover column (`o` cells)
  for (const col of columns) {
    const cx = col.position[0];
    const cz = col.position[2];
    const side = col.scale[0] ?? 1.2;
    const half = side * 0.5 + 0.032;
    // Lower waist-high heavy blast skirt (0.04..1.08 m) + chamfered upper bumper flange
    for (let f = 0; f < 4; f += 1) {
      const yaw = (f * Math.PI) / 2;
      const fx = cx + Math.sin(yaw) * half;
      const fz = cz + Math.cos(yaw) * half;
      appendUvBox(positions, normals, uvs, indices, fx, 0.56, fz, side + 0.08, 1.02, 0.068, yaw);
      appendUvBox(positions, normals, uvs, indices, fx, 1.11, fz, side + 0.12, 0.09, 0.095, yaw);
    }
  }

  // 2. Battle-scarred armored waist-high bunker blast bulkheads bolted along corridor cover walls
  const maxWallPlates = Math.min(18, wallCandidates.length);
  const stride = maxWallPlates > 0 ? Math.max(1, Math.floor(wallCandidates.length / maxWallPlates)) : 1;
  for (let i = 0; i < maxWallPlates; i += 1) {
    const w = wallCandidates[Math.min(wallCandidates.length - 1, i * stride)];
    if (!w?.position) continue;
    const yaw = w.rotation?.[1] ?? 0;
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);
    const bx = w.position[0] + nx * 0.044;
    const bz = w.position[2] + nz * 0.044;
    // Thick bolted olive-drab bunker kick-shield plate + upper blast lip
    appendUvBox(positions, normals, uvs, indices, bx, 0.54, bz, 2.38, 0.96, 0.075, yaw);
    appendUvBox(positions, normals, uvs, indices, bx + nx * 0.015, 1.04, bz + nz * 0.015, 2.46, 0.085, 0.105, yaw);
  }

  if (positions.length === 0) return null;

  const baseColors = ["#3b4738", "#3d4a4c", "#4e3e34", "#464a3a", "#38434a", "#42483c", "#4a4035"] as const;
  const armorMat = material.chippedPaint({
    baseColor: baseColors[slot % baseColors.length] ?? "#3b4738",
    primerColor: "#857c6c",
    metalColor: "#929aa2",
    chipAmount: 0.68,
    wear: 0.48,
    edgeSharpness: 3.0,
    coatRoughness: 0.42,
    metalRoughness: 0.28
  });

  return geometry
    .custom(geometry.define({ positions, normals, uvs, indices }), {
      name: `f${slot} battle-scarred armor plating`,
      material: armorMat,
      castShadow: false,
      receiveShadow: true
    })
    .runtime(staticTag("armor-plating")) as unknown as AuraNodeBuilder<AuraSceneNode>;
}
