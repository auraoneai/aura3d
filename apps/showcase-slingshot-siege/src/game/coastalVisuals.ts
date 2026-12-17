/**
 * Slingshot Siege — 6.4.1 Visual Reinvention Module.
 *
 * Paired GLSL ES 3.00 + WebGPU WGSL (`/* @aura3d-bindings *\/`) coastal upgrades:
 * - Luminous sunlit coastal azure sky with warm painted cumulus clouds (`sky.stylised`)
 * - Rich multi-tone wildflower grass terrain overlay with crisp PCSS sun shadows
 * - Curling animated coastal shoreline surf foam wrapping the island
 * - Instanced 3D coastal wildflower blossoms (buttercups, daisies, poppies)
 * - Directional wood-grain splinter & chiseled stone debris chunk burst pool (100% presentation-only)
 */
import {
  effects,
  geometry,
  instances,
  material,
  sky,
  world,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { hexToRgb } from "./shaders";
import { sunDirection, type ChapterLook } from "./look";

const SIEGE_SEA_LEVEL = -0.26;

export const SPLINTER_POOL_COUNT = 24;
export const STONE_CHUNK_POOL_COUNT = 20;

export function splinterNodeId(i: number): string {
  return `v-splinter-${i}`;
}
export function stoneChunkNodeId(i: number): string {
  return `v-stonechunk-${i}`;
}

/* ========================================================================== */
/* 1. Luminous Sunlit Coastal Azure Sky (`sky.stylised`)                      */
/* ========================================================================== */

/**
 * Luminous sunlit coastal azure sky dome with warm painted cumulus clouds for
 * chapters 0-4 (emits a `kind: "primitive"` dome, keeping `chapterSkyNode` intact).
 */
export function buildStylisedCoastalSkyNode(row: ChapterLook): AuraNodeBuilder<AuraSceneNode> | null {
  if (row.chapter === 5) return null;
  const hourMap = [10.4, 12.6, 11.2, 16.5, 17.5] as const;
  const coverageMap = [0.36, 0.30, 0.42, 0.34, 0.38] as const;
  return sky.stylised({
    name: `siege-stylised-sky-ch${row.chapter}`,
    hour: hourMap[row.chapter] ?? 11.0,
    azBase: -2.4,
    weather: "fair",
    coverage: coverageMap[row.chapter] ?? 0.36,
    windSpeed: 10
  });
}

/* ========================================================================== */
/* 2. Multi-Tone Wildflower Grass Terrain Shader (Paired GLSL + WGSL)         */
/* ========================================================================== */

const MEADOW_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vMeadowWorld;
out vec3 vMeadowNormal;
out vec2 vMeadowUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vMeadowWorld = wp.xyz;
  vMeadowNormal = normalize(normalMatrix * normal);
  vMeadowUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const MEADOW_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
#include <a3d_ssr>

in vec3 vMeadowWorld;
in vec3 vMeadowNormal;
in vec2 vMeadowUv;
out vec4 outColor;

const float M_PI = 3.14159265359;

float mHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float mNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mHash(i), mHash(i + vec2(1.0, 0.0)), u.x),
    mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float mFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * mNoise(p);
    p = rot * p * 2.06 + vec2(11.3, 6.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 wp = vMeadowWorld;
  vec3 N = normalize(vMeadowNormal);
  vec3 V = normalize(cameraPosition - wp);

  // Softly feathered radial edge so the meadow blends into the terraced island rim
  float rNorm = length(vMeadowUv * 2.0 - 1.0);
  float rimMask = 1.0 - smoothstep(0.86, 0.99, rNorm);
  if (rimMask < 0.01) discard;

  float swell = mFbm(wp.xz * 0.28 + vec2(2.4, 5.1));
  float clump = mFbm(wp.xz * 1.15 + vec2(8.1, 3.7));
  float blades = mNoise(wp.xz * 6.4) * 0.55 + mNoise(wp.xz * 15.2) * 0.45;

  // Multi-tone sunlit coastal meadow: rich emerald base -> warm sunlit clover -> deep shaded turf
  vec3 emerald = turfBase * vec3(0.92, 1.12, 0.78);
  vec3 clover = turfBase * vec3(1.48, 1.38, 0.68);
  vec3 shadeTurf = turfBase * vec3(0.46, 0.68, 0.42);
  vec3 col = mix(shadeTurf, emerald, smoothstep(0.24, 0.76, swell));
  col = mix(col, clover, smoothstep(0.44, 0.84, clump) * 0.62);
  col *= mix(0.84, 1.18, blades);

  // Subtle sun-warmed packed limestone footpath linking slingshot knoll, bridge & fortress court
  float pathCurve = sin(wp.x * 0.34) * 0.55 + 0.15;
  float pathDist = abs(wp.z - pathCurve) + (swell - 0.5) * 0.65;
  float pathMask = (1.0 - smoothstep(0.42, 1.35, pathDist)) * smoothstep(-8.2, -5.0, wp.x) * (1.0 - smoothstep(6.2, 8.8, wp.x));
  vec3 pathCol = sandTone * (0.76 + 0.28 * blades);
  col = mix(col, pathCol, pathMask * 0.42);

  // Crisp dappled wildflower blossoms scattered through meadow grass (buttercups, daisies, poppies)
  vec2 cell = floor(wp.xz * 4.4);
  vec2 local = fract(wp.xz * 4.4) - 0.5;
  float h1 = mHash(cell);
  float h2 = mHash(cell + vec2(17.3, 9.1));
  vec2 offset = (vec2(h1, h2) - 0.5) * 0.55;
  float flowerR = length(local - offset);
  float hasFlower = step(0.76, mHash(cell + vec2(31.7, 4.9))) * (1.0 - pathMask);
  float petal = (1.0 - smoothstep(0.06, 0.15, flowerR)) * hasFlower;
  vec3 flowerCol = h1 < 0.48
    ? vec3(0.98, 0.82, 0.14)
    : (h1 < 0.80 ? vec3(0.98, 0.96, 0.88) : vec3(0.94, 0.28, 0.20));
  col = mix(col, flowerCol, petal * 0.92);

  // Real PCSS sun shadow + crisp daylight hemisphere lighting
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDirFallback);
  vec3 sunRad = length(u_a3dSunColor) > 0.001 && u_a3dSunIntensity > 0.001
    ? a3dSunRadiance()
    : sunColorFallback;
  float shadow = a3dSunShadowAuto(wp, N);

  vec3 perturbedN = normalize(N + vec3((blades - 0.5) * 0.22, 0.0, (clump - 0.5) * 0.20));
  float ndl = max(dot(perturbedN, L), 0.0);
  vec3 hemiScene = a3dHemiLight(perturbedN);
  vec3 hemiFallback = mix(vec3(0.10, 0.14, 0.08), vec3(0.28, 0.52, 0.84), clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 hemi = length(hemiScene) > 0.001 ? hemiScene : hemiFallback;
  vec3 shadowTint = mix(vec3(0.66, 0.82, 1.14), vec3(1.0), shadow);

  vec3 direct = (col / M_PI) * sunRad * (ndl * shadow * 1.12);
  vec3 indirect = col * (hemi * 0.34 + vec3(0.10, 0.14, 0.12)) * shadowTint;
  vec3 lit = direct + indirect;

  a3dWriteSsrMaterial(perturbedN, wp, 0.86);
  outColor = vec4(max(lit, vec3(0.0)), rimMask);
}`;

const MEADOW_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct MeadowVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> MeadowVertexOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: MeadowVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const MEADOW_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>
#include <a3d_ssr>

const M_PI: f32 = 3.14159265359;

fn mHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn mNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(mHash(i), mHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(mHash(i + vec2<f32>(0.0, 1.0)), mHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn mFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  let rot = mat2x2<f32>(0.80, 0.60, -0.60, 0.80);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * mNoise(p);
    p = rot * p * 2.06 + vec2<f32>(11.3, 6.7);
    a = a * 0.5;
  }
  return v;
}

@fragment
fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vMeadowWorld: vec3<f32>,
  @location(1) vMeadowNormal: vec3<f32>,
  @location(2) vMeadowUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let wp = vMeadowWorld;
  let N = normalize(vMeadowNormal);

  let rNorm = length(vMeadowUv * 2.0 - vec2<f32>(1.0));
  let rimMask = 1.0 - smoothstep(0.86, 0.99, rNorm);
  if (rimMask < 0.01) { discard; }

  let swell = mFbm(wp.xz * 0.28 + vec2<f32>(2.4, 5.1));
  let clump = mFbm(wp.xz * 1.15 + vec2<f32>(8.1, 3.7));
  let blades = mNoise(wp.xz * 6.4) * 0.55 + mNoise(wp.xz * 15.2) * 0.45;

  let emerald = aura.u_turfBase * vec3<f32>(0.92, 1.12, 0.78);
  let clover = aura.u_turfBase * vec3<f32>(1.48, 1.38, 0.68);
  let shadeTurf = aura.u_turfBase * vec3<f32>(0.46, 0.68, 0.42);
  var col = mix(shadeTurf, emerald, smoothstep(0.24, 0.76, swell));
  col = mix(col, clover, smoothstep(0.44, 0.84, clump) * 0.62);
  col = col * mix(0.84, 1.18, blades);

  let pathCurve = sin(wp.x * 0.34) * 0.55 + 0.15;
  let pathDist = abs(wp.z - pathCurve) + (swell - 0.5) * 0.65;
  let pathMask = (1.0 - smoothstep(0.42, 1.35, pathDist)) * smoothstep(-8.2, -5.0, wp.x) * (1.0 - smoothstep(6.2, 8.8, wp.x));
  let pathCol = aura.u_sandTone * (0.76 + 0.28 * blades);
  col = mix(col, pathCol, pathMask * 0.42);

  let cell = floor(wp.xz * 4.4);
  let local = fract(wp.xz * 4.4) - vec2<f32>(0.5);
  let h1 = mHash(cell);
  let h2 = mHash(cell + vec2<f32>(17.3, 9.1));
  let offset = (vec2<f32>(h1, h2) - vec2<f32>(0.5)) * 0.55;
  let flowerR = length(local - offset);
  let hasFlower = step(0.76, mHash(cell + vec2<f32>(31.7, 4.9))) * (1.0 - pathMask);
  let petal = (1.0 - smoothstep(0.06, 0.15, flowerR)) * hasFlower;
  let flowerCol = select(
    select(vec3<f32>(0.94, 0.28, 0.20), vec3<f32>(0.98, 0.96, 0.88), h1 < 0.80),
    vec3<f32>(0.98, 0.82, 0.14),
    h1 < 0.48
  );
  col = mix(col, flowerCol, petal * 0.92);

  let hasSunDir = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(aura.u_sunDirFallback, aura.u_a3dSunDirection, hasSunDir));
  let hasSunRad = length(aura.u_a3dSunColor) > 0.001 && aura.u_a3dSunIntensity > 0.001;
  let sunRad = select(aura.u_sunColorFallback, a3dSunRadiance(), hasSunRad);
  let shadow = a3dSunShadowPx(wp, N, L, fragPos.xy);

  let perturbedN = normalize(N + vec3<f32>((blades - 0.5) * 0.22, 0.0, (clump - 0.5) * 0.20));
  let ndl = max(dot(perturbedN, L), 0.0);
  let hemiScene = a3dHemiLight(perturbedN);
  let hemiFallback = mix(vec3<f32>(0.10, 0.14, 0.08), vec3<f32>(0.28, 0.52, 0.84), clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));
  let hemi = select(hemiFallback, hemiScene, length(hemiScene) > 0.001);
  let shadowTint = mix(vec3<f32>(0.66, 0.82, 1.14), vec3<f32>(1.0), shadow);

  let direct = (col / M_PI) * sunRad * (ndl * shadow * 1.12);
  let indirect = col * (hemi * 0.34 + vec3<f32>(0.10, 0.14, 0.12)) * shadowTint;
  let lit = direct + indirect;

  a3dWriteSsrMaterial(perturbedN, wp, 0.86);
  return vec4<f32>(max(lit, vec3<f32>(0.0)), rimMask);
}`;

function createWildflowerMeadowMaterial(row: ChapterLook): AuraMaterialSpec {
  const isNight = row.chapter === 5;
  const sunD = sunDirection(row.sun);
  const turf = hexToRgb(row.terrain.turf);
  const sand = hexToRgb(row.terrain.sand);
  const sunCol = hexToRgb(String(row.sun.color));
  return material.custom({
    glsl: { vertex: MEADOW_VERTEX_GLSL, fragment: MEADOW_FRAGMENT_GLSL },
    wgsl: { vertex: MEADOW_VERTEX_WGSL, fragment: MEADOW_FRAGMENT_WGSL },
    uniforms: {
      turfBase: { type: "color3", value: isNight ? [turf[0] * 0.38, turf[1] * 0.45, turf[2] * 0.65] : [...turf] },
      sandTone: { type: "color3", value: [...sand] },
      sunDirFallback: { type: "vec3", value: [...sunD] },
      sunColorFallback: {
        type: "color3",
        value: [sunCol[0] * row.sun.intensity * 0.55, sunCol[1] * row.sun.intensity * 0.55, sunCol[2] * row.sun.intensity * 0.55]
      }
    },
    transparent: true,
    depthWrite: false,
    receiveShadow: true,
    fog: false
  });
}

function buildMeadowDiscGeometry() {
  const segs = 64;
  const rings = 10;
  const rx = 8.92;
  const rz = 6.95;
  const positions: number[] = [0, 0, 0];
  const normals: number[] = [0, 1, 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let r = 1; r <= rings; r += 1) {
    const frac = r / rings;
    for (let s = 0; s < segs; s += 1) {
      const ang = (s / segs) * Math.PI * 2;
      const organic = 1 + Math.sin(ang * 3 + 1.1) * 0.018 + Math.cos(ang * 5 - 0.6) * 0.012;
      const x = Math.cos(ang) * rx * frac * organic;
      const z = Math.sin(ang) * rz * frac * organic;
      positions.push(x, 0, z);
      normals.push(0, 1, 0);
      uvs.push(0.5 + Math.cos(ang) * 0.5 * frac, 0.5 + Math.sin(ang) * 0.5 * frac);
    }
  }
  for (let s = 0; s < segs; s += 1) {
    const next = (s + 1) % segs;
    indices.push(0, 1 + next, 1 + s);
  }
  for (let r = 0; r < rings - 1; r += 1) {
    const inner = 1 + r * segs;
    const outer = inner + segs;
    for (let s = 0; s < segs; s += 1) {
      const next = (s + 1) % segs;
      indices.push(inner + s, outer + next, outer + s, inner + s, inner + next, outer + next);
    }
  }
  return geometry.define({ positions, normals, uvs, indices });
}

/** Rich multi-tone wildflower grass meadow cap resting directly atop the island plateau with crisp sun shadows. */
export function buildWildflowerMeadowNode(row: ChapterLook): AuraNodeBuilder<AuraSceneNode> {
  return geometry
    .custom(buildMeadowDiscGeometry(), {
      name: "siege-wildflower-meadow",
      material: createWildflowerMeadowMaterial(row),
      castShadow: false,
      receiveShadow: true
    })
    .position(1.5, 0.005, 0)
    .runtime({ id: "siege-wildflower-meadow", tags: ["stage"] });
}

/** 3D instanced coastal wildflower meadow driven by Aura3D 6.4.1 `world.flowerMeadow` across the island hills & perimeter. */
export function buildWildflowerBlossomNodes(row: ChapterLook): AuraNodeBuilder<AuraSceneNode> {
  const isNight = row.chapter === 5;
  const meadow = world.flowerMeadow({
    id: `siege-island-meadow-ch${row.chapter}`,
    budget: 1024,
    species: 5,
    worldExtent: 20,
    originX: 1.5,
    originZ: 0,
    windStrength: 0.55,
    seed: 7301 + row.chapter * 17,
    heightAt: () => 0.055
  });
  const transforms: AuraTransformSpec[] = [];
  const colors: string[] = [];
  const nightPalette = ["#6b89c4", "#98b4e6", "#d4b378"] as const;
  const toHex = (rgb: readonly [number, number, number]): string =>
    "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0")).join("");

  const targetCount = 300;
  let seq = 0;
  for (let tx = 0; tx < 32 && transforms.length < targetCount; tx += 2) {
    for (let tz = 0; tz < 32 && transforms.length < targetCount; tz += 2) {
      for (let local = 0; local < 3 && transforms.length < targetCount; local += 1) {
        const sample = meadow.handle.sampleFlower(tx, tz, local, 0);
        const rx = (sample.worldX - 1.5) / 8.5;
        const rz = sample.worldZ / 6.5;
        const rad = Math.hypot(rx, rz);
        if (rad < 0.24 || rad > 0.96) continue;
        // Keep clear of fortress footprint, slingshot bastion & bridge footpath
        if (sample.worldX > 1.8 && sample.worldX < 9.6 && Math.abs(sample.worldZ) < 2.35) continue;
        if (Math.hypot(sample.worldX + 7.4, sample.worldZ) < 2.35) continue;
        if (Math.abs(sample.worldZ) < 1.15 && sample.worldX > -5.5 && sample.worldX < 2.6) continue;
        const s = Math.max(0.055, Math.min(0.14, sample.height * 0.24));
        transforms.push({
          position: [sample.worldX, sample.worldY + s * 0.35, sample.worldZ],
          rotation: [sample.windBendZ * 0.35, sample.yawRad, -sample.windBendX * 0.35],
          scale: [s * 1.32, s * 0.85, s * 1.32]
        });
        colors.push(isNight ? nightPalette[seq % nightPalette.length]! : toHex(sample.petalColor));
        seq += 1;
      }
    }
  }
  return instances.sphere({
    name: "meadow-wildflowers",
    size: [1, 1, 1],
    material: material.pbr({ name: "coastal wildflower petals", color: "#ffffff", roughness: 0.72, metalness: 0 }),
    transforms,
    colors,
    params: { widthSegments: 7, heightSegments: 5 },
    castShadow: false,
    receiveShadow: true
  });
}

/* ========================================================================== */
/* 3. Curling Animated Coastal Shore Foam Ring (Paired GLSL + WGSL)           */
/* ========================================================================== */

const SHORE_FOAM_VERTEX_GLSL = /* glsl */ `
out vec3 vSfWorld;
out vec2 vSfUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vSfWorld = wp.xyz;
  vSfUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SHORE_FOAM_FRAGMENT_GLSL = /* glsl */ `
in vec3 vSfWorld;
in vec2 vSfUv;
out vec4 outColor;

float sfHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float sfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sfHash(i), sfHash(i + vec2(1.0, 0.0)), u.x),
    mix(sfHash(i + vec2(0.0, 1.0)), sfHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  float t = foamClock;
  float edge = smoothstep(0.0, 0.25, vSfUv.y) * (1.0 - smoothstep(0.76, 1.0, vSfUv.y));
  float n1 = sfNoise(vSfWorld.xz * 1.65 + vec2(t * 0.28, -t * 0.18));
  float n2 = sfNoise(vSfWorld.xz * 4.4 - vec2(t * 0.42, t * 0.26));
  float surge = fract(vSfUv.y * 1.55 - t * 0.34 + n1 * 0.42);
  float crest = smoothstep(0.66, 0.90, surge) * (1.0 - smoothstep(0.90, 0.99, surge));
  float lace = smoothstep(0.45, 0.82, n1 * 0.55 + n2 * 0.45);
  float alpha = clamp((crest * (0.48 + 0.38 * lace) + smoothstep(0.58, 0.88, vSfUv.y) * lace * 0.24) * edge, 0.0, 1.0) * 0.26;
  outColor = vec4(foamTint, alpha);
}`;

const SHORE_FOAM_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct SfVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SfVertexOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: SfVertexOut;
  out.world = wp.xyz;
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const SHORE_FOAM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */

fn sfHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn sfNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(sfHash(i), sfHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(sfHash(i + vec2<f32>(0.0, 1.0)), sfHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(
  @location(0) vSfWorld: vec3<f32>,
  @location(1) vSfUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_foamClock;
  let edge = smoothstep(0.0, 0.25, vSfUv.y) * (1.0 - smoothstep(0.76, 1.0, vSfUv.y));
  let n1 = sfNoise(vSfWorld.xz * 1.65 + vec2<f32>(t * 0.28, -t * 0.18));
  let n2 = sfNoise(vSfWorld.xz * 4.4 - vec2<f32>(t * 0.42, t * 0.26));
  let surge = fract(vSfUv.y * 1.55 - t * 0.34 + n1 * 0.42);
  let crest = smoothstep(0.66, 0.90, surge) * (1.0 - smoothstep(0.90, 0.99, surge));
  let lace = smoothstep(0.45, 0.82, n1 * 0.55 + n2 * 0.45);
  let alpha = clamp((crest * (0.48 + 0.38 * lace) + smoothstep(0.58, 0.88, vSfUv.y) * lace * 0.24) * edge, 0.0, 1.0) * 0.26;
  return vec4<f32>(aura.u_foamTint, alpha);
}`;

/** Animated coastal shoreline surf foam collar wrapping the siege island. */
export function buildSiegeShoreFoamNode(row: ChapterLook): AuraNodeBuilder<AuraSceneNode> {
  const isNight = row.chapter === 5;
  const isWarm = row.chapter === 3 || row.chapter === 4;
  const tint: [number, number, number] = isNight ? [0.24, 0.36, 0.56] : isWarm ? [1.0, 0.91, 0.80] : [0.94, 0.99, 1.0];

  const segs = 72;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let s = 0; s <= segs; s += 1) {
    const frac = s / segs;
    const ang = frac * Math.PI * 2;
    const wave = 1 + Math.sin(ang * 4 + 0.7) * 0.022 + Math.cos(ang * 7) * 0.011;
    const ox = 1.6 + Math.cos(ang) * 10.42 * wave;
    const oz = -0.4 + Math.sin(ang) * 8.15 * wave;
    const ix = 1.6 + Math.cos(ang) * 9.30 * wave;
    const iz = -0.4 + Math.sin(ang) * 7.22 * wave;
    positions.push(ox, SIEGE_SEA_LEVEL + 0.016, oz, ix, SIEGE_SEA_LEVEL + 0.042, iz);
    uvs.push(frac * 8, 0, frac * 8, 1);
  }
  for (let s = 0; s < segs; s += 1) {
    const a = s * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }

  return geometry
    .custom(geometry.define({ positions, uvs, indices }), {
      name: "siege-shore-foam",
      material: material.custom({
        glsl: { vertex: SHORE_FOAM_VERTEX_GLSL, fragment: SHORE_FOAM_FRAGMENT_GLSL },
        wgsl: { vertex: SHORE_FOAM_VERTEX_WGSL, fragment: SHORE_FOAM_FRAGMENT_WGSL },
        uniforms: {
          foamClock: { type: "f32", value: 0 },
          foamTint: { type: "color3", value: tint }
        },
        transparent: true,
        depthWrite: false,
        side: "double",
        blending: "normal",
        fog: false
      }),
      renderOrder: 18,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "siege-shore-foam", tags: ["stage"] });
}

/* ========================================================================== */
/* 4. Directional Wood-Grain Splinters & Stone Debris Chunks (Presentation)   */
/* ========================================================================== */

function woodSplinterGeometry() {
  // Sharp jagged elongated wood splinter shard with tapered tips
  const positions: number[] = [
    -0.5, 0.0, 0.0,
    -0.22, 0.055, 0.065,
    -0.22, 0.045, -0.065,
    -0.22, -0.055, -0.055,
    -0.22, -0.045, 0.06,
    0.26, 0.042, 0.048,
    0.26, 0.036, -0.052,
    0.26, -0.042, -0.044,
    0.26, -0.036, 0.046,
    0.52, 0.01, -0.01
  ];
  const indices: number[] = [
    0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4,
    1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6,
    3, 4, 8, 3, 8, 7, 4, 1, 5, 4, 5, 8,
    9, 5, 6, 9, 6, 7, 9, 7, 8, 9, 8, 5
  ];
  const base = geometry.define({ positions, indices });
  return geometry.define({ positions, indices, normals: geometry.computeNormals(base) });
}

function stoneChunkGeometry() {
  // Angular fractured masonry chunk (irregular 8-vertex crystal/cobble polyhedron)
  const positions: number[] = [
    0.02, 0.24, 0.01,
    0.26, 0.04, 0.14,
    -0.06, 0.06, 0.28,
    -0.25, 0.03, 0.04,
    -0.14, 0.07, -0.24,
    0.19, 0.05, -0.20,
    -0.02, -0.22, -0.02
  ];
  const indices: number[] = [
    0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 1,
    6, 2, 1, 6, 3, 2, 6, 4, 3, 6, 5, 4, 6, 1, 5
  ];
  const base = geometry.define({ positions, indices });
  return geometry.define({ positions, indices, normals: geometry.computeNormals(base) });
}

const SPLINTER_MAT = material.bark({
  name: "castle wood splinter",
  color: "#c98b49",
  roughness: 0.68
});

const STONE_CHUNK_MAT = material.brick({
  name: "castle stone rubble chunk",
  color: "#cbc5b7",
  roughness: 0.84
});

/** Pooled presentation-only wood splinter & chiseled stone chunk nodes for directional hit bursts. */
export function buildImpactChunkNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const splinterGeo = woodSplinterGeometry();
  const stoneGeo = stoneChunkGeometry();
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (let i = 0; i < SPLINTER_POOL_COUNT; i += 1) {
    nodes.push(
      geometry
        .custom(splinterGeo, { name: splinterNodeId(i), material: SPLINTER_MAT, castShadow: true, receiveShadow: true })
        .position(0, -120, 0)
        .runtime({ id: splinterNodeId(i), tags: ["vfx-chunk"] })
    );
  }
  for (let i = 0; i < STONE_CHUNK_POOL_COUNT; i += 1) {
    nodes.push(
      geometry
        .custom(stoneGeo, { name: stoneChunkNodeId(i), material: STONE_CHUNK_MAT, castShadow: true, receiveShadow: true })
        .position(0, -120, 0)
        .runtime({ id: stoneChunkNodeId(i), tags: ["vfx-chunk"] })
    );
  }
  return nodes;
}

interface ActiveChunk {
  readonly id: string;
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  avx: number;
  avy: number;
  avz: number;
  sx: number;
  sy: number;
  sz: number;
}

/** Deterministic presentation-only directional wood-splinter & stone-chunk burst pool. */
export class SiegeImpactChunkPool {
  private readonly splinters: ActiveChunk[];
  private readonly stones: ActiveChunk[];
  private splinterCursor = 0;
  private stoneCursor = 0;
  private hashState = 0x51e9e1;

  constructor(
    private readonly resolve: (id: string) => AuraRuntimeNodeHandle | undefined,
    private readonly reducedMotion: boolean
  ) {
    const blank = (id: string): ActiveChunk => ({
      id, active: false, age: 0, life: 1, x: 0, y: -120, z: 0,
      vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, avx: 0, avy: 0, avz: 0, sx: 1, sy: 1, sz: 1
    });
    this.splinters = Array.from({ length: SPLINTER_POOL_COUNT }, (_, i) => blank(splinterNodeId(i)));
    this.stones = Array.from({ length: STONE_CHUNK_POOL_COUNT }, (_, i) => blank(stoneChunkNodeId(i)));
  }

  private nextRand(): number {
    this.hashState = (Math.imul(this.hashState, 1664525) + 1013904223) >>> 0;
    return this.hashState / 4294967296;
  }

  spawnDirectional(
    kind: "wood" | "stone",
    at: readonly number[],
    dir: readonly [number, number, number],
    count: number
  ): void {
    const pool = kind === "stone" ? this.stones : this.splinters;
    const n = this.reducedMotion ? Math.max(2, Math.round(count * 0.45)) : count;
    const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const ux = dir[0] / dl;
    const uy = dir[1] / dl;
    const uz = dir[2] / dl;

    for (let k = 0; k < n; k += 1) {
      const idx = kind === "stone" ? this.stoneCursor++ % pool.length : this.splinterCursor++ % pool.length;
      const slot = pool[idx];
      if (!slot) continue;
      const spreadX = (this.nextRand() - 0.5) * 3.8;
      const spreadY = 1.6 + this.nextRand() * 3.4;
      const spreadZ = (this.nextRand() - 0.5) * 3.6;
      const thrust = kind === "stone" ? 2.6 + this.nextRand() * 3.4 : 3.6 + this.nextRand() * 4.4;

      slot.active = true;
      slot.age = 0;
      slot.life = kind === "stone" ? 1.05 + this.nextRand() * 0.55 : 0.88 + this.nextRand() * 0.52;
      slot.x = (at[0] ?? 0) + (this.nextRand() - 0.5) * 0.35;
      slot.y = Math.max(0.18, (at[1] ?? 0.5) + (this.nextRand() - 0.5) * 0.3);
      slot.z = (at[2] ?? 0) + (this.nextRand() - 0.5) * 0.35;
      slot.vx = ux * thrust + spreadX;
      slot.vy = Math.max(0.8, uy * thrust * 0.55 + spreadY);
      slot.vz = uz * thrust + spreadZ;
      slot.rx = this.nextRand() * Math.PI * 2;
      slot.ry = Math.atan2(-slot.vz, slot.vx);
      slot.rz = (this.nextRand() - 0.5) * 1.4;
      slot.avx = (this.nextRand() - 0.5) * (kind === "stone" ? 9 : 14);
      slot.avy = (this.nextRand() - 0.5) * (kind === "stone" ? 9 : 13);
      slot.avz = (this.nextRand() - 0.5) * (kind === "stone" ? 8 : 15);
      if (kind === "wood") {
        const len = 0.42 + this.nextRand() * 0.52;
        const thick = 0.36 + this.nextRand() * 0.38;
        slot.sx = len;
        slot.sy = thick;
        slot.sz = thick;
      } else {
        const s = 0.34 + this.nextRand() * 0.46;
        slot.sx = s * (0.85 + this.nextRand() * 0.4);
        slot.sy = s * (0.75 + this.nextRand() * 0.4);
        slot.sz = s * (0.85 + this.nextRand() * 0.4);
      }
      this.resolve(slot.id)
        ?.setPosition(slot.x, slot.y, slot.z)
        .setRotation(slot.rx, slot.ry, slot.rz)
        .setScale([slot.sx, slot.sy, slot.sz])
        .setVisible(true);
    }
  }

  step(dt: number): void {
    const tickPool = (pool: ActiveChunk[], bounce: number): void => {
      for (const c of pool) {
        if (!c.active) continue;
        c.age += dt;
        const h = this.resolve(c.id);
        if (c.age >= c.life) {
          c.active = false;
          h?.setPosition(0, -120, 0).setVisible(false);
          continue;
        }
        c.vy -= 11.8 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        if (c.y < 0.08 && Math.hypot((c.x - 1.5) / 9.2, c.z / 7.2) < 1.0) {
          c.y = 0.08;
          c.vy = Math.abs(c.vy) * bounce;
          c.vx *= 0.72;
          c.vz *= 0.72;
          c.avx *= 0.7;
          c.avy *= 0.7;
          c.avz *= 0.7;
        }
        c.rx += c.avx * dt;
        c.ry += c.avy * dt;
        c.rz += c.avz * dt;
        const fade = c.age > c.life * 0.72 ? Math.max(0.05, 1 - (c.age - c.life * 0.72) / (c.life * 0.28)) : 1;
        h?.setPosition(c.x, c.y, c.z)
          .setRotation(c.rx, c.ry, c.rz)
          .setScale([c.sx * fade, c.sy * fade, c.sz * fade]);
      }
    };
    tickPool(this.splinters, 0.34);
    tickPool(this.stones, 0.28);
  }

  clear(): void {
    for (const c of [...this.splinters, ...this.stones]) {
      c.active = false;
      this.resolve(c.id)?.setPosition(0, -120, 0).setVisible(false);
    }
  }
}

/* ========================================================================== */
/* 5. Aura3D 6.4.1 Living World: Coastal Seagulls (`world.flock`)             */
/* ========================================================================== */

export const SEAGULL_FLOCK_NODE_ID = "siege-coastal-seagulls";

const SEAGULL_COUNT = 22;
let activeSeagullFlock: ReturnType<typeof world.flock> | null = null;
const seagullTransforms: AuraTransformSpec[] = new Array(SEAGULL_COUNT);

function computeSeagullTransforms(flock: ReturnType<typeof world.flock>): AuraTransformSpec[] {
  const sys = flock.system;
  for (let i = 0; i < sys.count; i += 1) {
    const i3 = i * 3;
    const x = sys.positions[i3]!;
    const y = sys.positions[i3 + 1]!;
    const z = sys.positions[i3 + 2]!;
    const vx = sys.velocities[i3]!;
    const vy = sys.velocities[i3 + 1]!;
    const vz = sys.velocities[i3 + 2]!;
    const horiz = Math.hypot(vx, vz) || 1;
    const yaw = Math.atan2(vx, vz);
    const pitch = -Math.atan2(vy, horiz) * 0.65;
    const phase = sys.wingPhases[i] ?? 0;
    const flapY = 0.68 + 0.36 * Math.sin(phase);
    const sc = 0.34 + (i % 4) * 0.04;
    seagullTransforms[i] = {
      position: [x, y, z],
      rotation: [pitch, yaw, Math.sin(phase * 0.5) * 0.16],
      scale: [sc * 0.85, sc * 0.42 * flapY, sc * 0.48]
    };
  }
  return seagullTransforms;
}

/** Instanced coastal seagull flock circling above the bay & sea-cliffs (`world.flock`). */
export function buildCoastalSeagullFlockNode(reducedMotion: boolean): AuraNodeBuilder<AuraSceneNode> {
  const flock = world.flock({
    id: SEAGULL_FLOCK_NODE_ID,
    preset: "birds",
    count: SEAGULL_COUNT,
    bounds: { min: [-18, 6.2, -16], max: [20, 12.2, 4] },
    species: 2,
    wingFlapSpeed: reducedMotion ? 1.5 : 6.4,
    minSpeed: 3.8,
    maxSpeed: 7.4,
    seed: 4412
  });
  activeSeagullFlock = flock;
  const mesh = flock.handle.mesh;
  const birdGeo = geometry.define({
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    indices: Array.from(mesh.indices)
  });
  const colors = Array.from({ length: SEAGULL_COUNT }, (_, i) =>
    i % 3 === 0 ? "#f8fafc" : i % 3 === 1 ? "#e6edf5" : "#d9e2ec"
  );
  return instances
    .custom(birdGeo, {
      name: SEAGULL_FLOCK_NODE_ID,
      material: material.pbr({ name: "coastal seagull plumage", color: "#ffffff", roughness: 0.72, metalness: 0 }),
      transforms: computeSeagullTransforms(flock),
      colors,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: SEAGULL_FLOCK_NODE_ID, tags: ["living-world"] });
}

export function stepCoastalSeagullFlock(
  dt: number,
  resolve: (id: string) => AuraRuntimeNodeHandle | undefined
): void {
  if (!activeSeagullFlock || dt <= 0) return;
  activeSeagullFlock.step(Math.min(dt, 0.05));
  resolve(SEAGULL_FLOCK_NODE_ID)?.setInstances(computeSeagullTransforms(activeSeagullFlock));
}

/* ========================================================================== */
/* 6. Aura3D 6.4.1 Boulder Impact Shockwaves (`effects.shockwave`)            */
/* ========================================================================== */

const SHOCKWAVE_SLOTS = 2;
interface SiegeShockwaveSlot {
  readonly id: string;
  readonly builder: ReturnType<typeof effects.shockwave>;
  active: boolean;
}
const activeShockwaves: SiegeShockwaveSlot[] = [];
let shockwaveCursor = 0;

/** Pooled Aura3D 6.4.1 refractive shockwave rings triggered on boulder & demolition impacts. */
export function buildImpactShockwaveNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  activeShockwaves.length = 0;
  shockwaveCursor = 0;
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (let i = 0; i < SHOCKWAVE_SLOTS; i += 1) {
    const id = `siege-shockwave-${i}`;
    const builder = effects.shockwave({
      name: id,
      origin: [0, -120, 0],
      maxRadius: i === 0 ? 4.8 : 6.0,
      distortion: 0.34,
      duration: i === 0 ? 0.56 : 0.68,
      ringWidth: 0.16,
      chromaticSplit: 0.12,
      tint: i === 0 ? "#ffe2aa" : "#ffc675"
    });
    // Start finished & parked below stage until an impact triggers it
    builder.update(builder.shockwave.duration);
    activeShockwaves.push({ id, builder, active: false });
    nodes.push(
      builder
        .position(0, -120, 0)
        .scale(builder.shockwave.maxRadius)
        .runtime({ id, tags: ["vfx"] }) as unknown as AuraNodeBuilder<AuraSceneNode>
    );
  }
  return nodes;
}

export function triggerImpactShockwave(
  at: readonly number[],
  resolve: (id: string) => AuraRuntimeNodeHandle | undefined
): void {
  if (activeShockwaves.length === 0) return;
  const slot = activeShockwaves[shockwaveCursor++ % activeShockwaves.length]!;
  const origin: [number, number, number] = [at[0] ?? 0, Math.max(0.14, (at[1] ?? 0.2) * 0.25 + 0.12), at[2] ?? 0];
  slot.builder.trigger(origin);
  slot.active = true;
  const h = resolve(slot.id);
  if (h) {
    const u = slot.builder.shockwave.getUniforms();
    h.setPosition(origin[0], origin[1], origin[2])
      .setScale(slot.builder.shockwave.maxRadius)
      .setVisible(true);
    h.setUniform?.("u_shockOrigin", [...(u.u_shockOrigin!.value as number[])]);
    h.setUniform?.("u_shockParams", [...(u.u_shockParams!.value as number[])]);
  }
}

export function stepImpactShockwaves(
  dt: number,
  resolve: (id: string) => AuraRuntimeNodeHandle | undefined
): void {
  for (const slot of activeShockwaves) {
    if (!slot.active) continue;
    slot.builder.update(Math.min(dt, 0.1));
    const h = resolve(slot.id);
    if (!slot.builder.shockwave.isActive()) {
      slot.active = false;
      h?.setPosition(0, -120, 0).setVisible(false);
      continue;
    }
    if (h) {
      const u = slot.builder.shockwave.getUniforms();
      h.setUniform?.("u_shockOrigin", [...(u.u_shockOrigin!.value as number[])]);
      h.setUniform?.("u_shockParams", [...(u.u_shockParams!.value as number[])]);
    }
  }
}
