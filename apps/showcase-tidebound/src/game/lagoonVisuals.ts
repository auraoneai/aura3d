/**
 * Tidebound: Echo Lagoon — 6.4.1 Visual Reinvention Module.
 *
 * Paired GLSL ES 3.00 + WebGPU WGSL (`/* @aura3d-bindings *\/`) coastal visuals:
 * - Botanical `world.tree` coastal palms & oaks (`built.materials.{bark,leaves}`, dappled shadows)
 * - Sunlit wet-shoreline sand + animated underwater Voronoi caustics seabed material
 * - Glowing bioluminescent underwater coral reefs visible through cerulean water
 * - Curling animated shoreline surf foam ribbons around every island
 * - Swimming tropical fish schools gliding smoothly around lagoon reefs
 * - Drifting warm-golden shoreline fireflies
 */
import {
  geometry,
  instances,
  material,
  model,
  world,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { MESHY_ASSETS as MESHY_EXTRA } from "../meshy-extra-assets.js";
import { DEFAULT_SEED, WORLD, clamp, isOnDock, type Ellipse } from "./contract.js";

/** Sun direction matching Tidebound's crisp outdoor-day lagoon lighting. */
export const LAGOON_SUN_DIR: readonly [number, number, number] = [-0.52, 0.72, -0.46];

export const LAGOON_UNIFORM_NODE_IDS = [
  "lagoon-seabed",
  "lagoon-home-island",
  ...WORLD.mangroves.map((_, i) => `lagoon-mangrove-island-${i}`),
  ...Array.from({ length: 7 }, (_, i) => `lagoon-sandbar-${i}`),
  "lagoon-biolum-coral",
  "lagoon-shore-foam",
  "lagoon-fireflies"
] as const;

function mulberry(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/* ========================================================================== */
/* 1. Botanical `world.tree` Coastal Palms & Oaks                             */
/* ========================================================================== */

type LagoonTreeSpecies = "palm" | "oak";

interface CachedLagoonTree {
  readonly trunk: AuraCustomGeometrySpec;
  readonly leaves: AuraCustomGeometrySpec;
  readonly barkMaterial: AuraMaterialSpec;
  readonly leafMaterial: AuraMaterialSpec;
}

const TREE_CACHE = new Map<string, CachedLagoonTree>();

function cachedLagoonTree(species: LagoonTreeSpecies, seed: number, age = 1.0): CachedLagoonTree {
  const key = `${species}:${seed}:${age}`;
  let entry = TREE_CACHE.get(key);
  if (!entry) {
    const built = world.tree({
      species,
      season: "summer",
      age,
      wind: true,
      seed,
      castShadow: true,
      materialOptions: {
        sunDirection: LAGOON_SUN_DIR,
        sunColor: [1.24, 1.06, 0.82],
        skyColor: [0.46, 0.78, 1.08],
        windDirection: [0.78, -0.62],
        windStrength: species === "palm" ? 0.36 : 0.26,
        translucency: species === "palm" ? 0.82 : 0.72,
        mossStrength: species === "palm" ? 0.18 : 0.42,
        barkGrooveDepth: species === "palm" ? 0.92 : 1.06,
        castShadow: true
      }
    });
    const { trunk, leaves } = built.geometry;
    entry = {
      trunk: geometry.define({
        positions: trunk.positions,
        normals: trunk.normals,
        uvs: trunk.uvs,
        colors: trunk.colors,
        indices: trunk.indices
      }),
      leaves: geometry.define({
        positions: leaves.positions,
        normals: leaves.normals,
        uvs: leaves.uvs,
        colors: leaves.colors,
        indices: leaves.indices
      }),
      barkMaterial: built.materials.bark,
      leafMaterial: built.materials.leaves
    };
    TREE_CACHE.set(key, entry);
  }
  return entry;
}

function buildTreeInstancePair(
  id: string,
  tree: CachedLagoonTree,
  transforms: readonly AuraTransformSpec[]
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  if (transforms.length === 0) return [];
  return [
    instances.custom(tree.trunk, {
      name: `${id} bark`,
      transforms: [...transforms],
      material: tree.barkMaterial,
      castShadow: true,
      receiveShadow: true
    }),
    instances.custom(tree.leaves, {
      name: `${id} foliage`,
      transforms: [...transforms],
      material: tree.leafMaterial,
      castShadow: true,
      receiveShadow: true
    })
  ];
}

/**
 * Botanical coastal oak & palm groves across all mangrove islets (`WORLD.mangroves`)
 * replacing the low-poly faceted polygon blob crowns with real `world.tree` alpha-cutout
 * sprays casting crisp dappled shadows onto wet shoreline sand.
 */
export function buildBotanicalMangroveGroves(): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const random = mulberry(DEFAULT_SEED ^ 0x51a7);
  const oakA = cachedLagoonTree("oak", 211, 0.92);
  const oakB = cachedLagoonTree("oak", 241, 0.82);
  const palmA = cachedLagoonTree("palm", 307, 1.02);
  const palmB = cachedLagoonTree("palm", 353, 0.94);

  const oakATf: AuraTransformSpec[] = [];
  const oakBTf: AuraTransformSpec[] = [];
  const palmATf: AuraTransformSpec[] = [];
  const palmBTf: AuraTransformSpec[] = [];

  const counts = [14, 12, 10, 7, 7, 7, 5, 5] as const;

  WORLD.mangroves.forEach((ellipse, ellipseIndex) => {
    const count = counts[ellipseIndex] ?? 6;
    const placed: { x: number; z: number }[] = [];
    for (let attempt = 0; attempt < count * 5 && placed.length < count; attempt += 1) {
      const angle = random() * Math.PI * 2;
      const radius = Math.sqrt(random()) * 0.72;
      const x = ellipse.x + Math.cos(angle) * ellipse.rx * radius;
      const z = ellipse.z + Math.sin(angle) * ellipse.rz * radius;
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 1.95)) continue;
      placed.push({ x, z });

      const yaw = random() * Math.PI * 2;
      const tiltX = (random() - 0.5) * 0.14;
      const tiltZ = (random() - 0.5) * 0.14;
      const isShoreRim = radius > 0.44;
      if (isShoreRim || (placed.length + ellipseIndex) % 3 === 0) {
        const s = 0.64 + random() * 0.28;
        const tf: AuraTransformSpec = {
          position: [x, 0.21, z],
          rotation: [tiltX, yaw, tiltZ],
          scale: [s, s * (0.94 + random() * 0.16), s]
        };
        if ((placed.length + ellipseIndex) % 2 === 0) palmATf.push(tf);
        else palmBTf.push(tf);
      } else {
        const s = 0.54 + random() * 0.24;
        const tf: AuraTransformSpec = {
          position: [x, 0.22, z],
          rotation: [tiltX * 0.5, yaw, tiltZ * 0.5],
          scale: [s * 1.05, s * 0.88, s * 1.05]
        };
        if ((placed.length + ellipseIndex) % 2 === 0) oakATf.push(tf);
        else oakBTf.push(tf);
      }
    }
  });

  return [
    ...buildTreeInstancePair("mangrove coastal oak A", oakA, oakATf),
    ...buildTreeInstancePair("mangrove coastal oak B", oakB, oakBTf),
    ...buildTreeInstancePair("mangrove coastal palm A", palmA, palmATf),
    ...buildTreeInstancePair("mangrove coastal palm B", palmB, palmBTf)
  ];
}

/**
 * Botanical coastal palms & understory oaks on the home island (`WORLD.home`),
 * keeping the dock, shop, and angler spawn clear while casting dappled shade onto the beach.
 */
export function buildBotanicalHomeGroves(): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const random = mulberry(DEFAULT_SEED ^ 0xc0c0);
  const palmA = cachedLagoonTree("palm", 307, 1.02);
  const palmB = cachedLagoonTree("palm", 353, 0.94);
  const coastalShrub = cachedLagoonTree("oak", 419, 0.48);

  const palmATf: AuraTransformSpec[] = [];
  const palmBTf: AuraTransformSpec[] = [];
  const shrubTf: AuraTransformSpec[] = [];

  const candidates = [
    [-33, -23], [-29, -27], [-20, -28], [-13, -21],
    [-36, -14], [-12, -16], [-29, -9], [-36, -22],
    [-38, -18], [-24, -29], [-12, -20], [-34, -8]
  ] as const;

  const dockDx = WORLD.dock.b.x - WORLD.dock.a.x;
  const dockDz = WORLD.dock.b.z - WORLD.dock.a.z;
  const dockLengthSq = dockDx * dockDx + dockDz * dockDz;

  candidates.forEach(([x, z], idx) => {
    const dockT = clamp(((x - WORLD.dock.a.x) * dockDx + (z - WORLD.dock.a.z) * dockDz) / dockLengthSq, 0, 1);
    const dockDistance = Math.hypot(
      x - (WORLD.dock.a.x + dockDx * dockT),
      z - (WORLD.dock.a.z + dockDz * dockT)
    );
    if (
      Math.hypot(x - WORLD.shop.x, z - WORLD.shop.z) < 4.2 ||
      Math.hypot(x - WORLD.playerSpawn.x, z - WORLD.playerSpawn.z) < 2.8 ||
      dockDistance < 2.8
    ) {
      return;
    }
    const s = 0.84 + random() * 0.28;
    const tf: AuraTransformSpec = {
      position: [x, WORLD.groundY - 0.03, z],
      rotation: [(random() - 0.5) * 0.14, random() * Math.PI * 2, (random() - 0.5) * 0.14],
      scale: [s, s * (0.95 + random() * 0.16), s]
    };
    if (idx % 2 === 0) palmATf.push(tf);
    else palmBTf.push(tf);
  });

  for (let i = 0; i < 12; i += 1) {
    const angle = random() * Math.PI * 2;
    const radius = 0.48 + random() * 0.34;
    const x = WORLD.home.x + Math.cos(angle) * WORLD.home.rx * radius;
    const z = WORLD.home.z + Math.sin(angle) * WORLD.home.rz * radius;
    if (
      Math.hypot(x - WORLD.shop.x, z - WORLD.shop.z) < 4.2 ||
      Math.hypot(x - WORLD.playerSpawn.x, z - WORLD.playerSpawn.z) < 2.8
    ) {
      continue;
    }
    const s = 0.34 + random() * 0.18;
    shrubTf.push({
      position: [x, WORLD.groundY - 0.05, z],
      rotation: [0, random() * Math.PI * 2, 0],
      scale: [s * 1.15, s * 0.78, s * 1.15]
    });
  }

  return [
    ...buildTreeInstancePair("home island palm A", palmA, palmATf),
    ...buildTreeInstancePair("home island palm B", palmB, palmBTf),
    ...buildTreeInstancePair("home island coastal understory", coastalShrub, shrubTf)
  ];
}

/* ========================================================================== */
/* 2. Paired GLSL + WGSL Coastal Sand, Wet Shoreline & Underwater Caustics    */
/* ========================================================================== */

const SAND_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vSandWorld;
out vec3 vSandNormal;
out vec3 vSandColor;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vSandWorld = wp.xyz;
  vSandNormal = normalize(normalMatrix * normal);
  vSandColor = a_color.rgb;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SAND_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>

in vec3 vSandWorld;
in vec3 vSandNormal;
in vec3 vSandColor;
out vec4 outColor;

const float S_PI = 3.14159265359;

float sHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float sNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sHash21(i), sHash21(i + vec2(1.0, 0.0)), u.x),
    mix(sHash21(i + vec2(0.0, 1.0)), sHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float sFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * sNoise2(p);
    p = rot * p * 2.07 + vec2(11.4, 7.2);
    a *= 0.5;
  }
  return v;
}

float sCausticVoronoi(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      float h1 = sHash21(n + g);
      float h2 = sHash21(n + g + vec2(19.19, 7.71));
      vec2 pt = g + 0.5 + 0.39 * vec2(sin(t * 0.95 + h1 * 6.2831853), cos(t * 0.82 + h2 * 6.2831853));
      float d = length(pt - f);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return 1.0 - smoothstep(0.02, 0.24, d2 - d1);
}

void main() {
  vec3 wp = vSandWorld;
  vec3 N = normalize(vSandNormal);
  vec3 V = normalize(cameraPosition - wp);

  float grain = sNoise2(wp.xz * 7.8) * 0.55 + sNoise2(wp.xz * 19.5) * 0.45;
  float macroPatch = sFbm(wp.xz * 0.42);
  float ripple = sin(wp.x * 2.4 + wp.z * 1.7 + macroPatch * 3.2) * 0.5 + 0.5;

  // Wet shoreline capillary darkening along waterline (y in [-0.05, 0.24])
  float wetSurge = 0.03 * sin(waveClock * 1.15 + wp.x * 0.28 + wp.z * 0.24);
  float wetBand = (1.0 - smoothstep(-0.02, 0.24 + wetSurge, wp.y)) * smoothstep(-0.42, -0.02, wp.y);
  float submerged = 1.0 - smoothstep(-0.06, 0.04, wp.y);
  float depth = max(-wp.y, 0.0);

  vec3 baseCol = vSandColor * (0.88 + 0.24 * grain) * mix(0.92, 1.08, macroPatch);
  // Subtle sandy warmth above water, wet caramel sheen along waterline
  baseCol = mix(baseCol, baseCol * vec3(0.56, 0.52, 0.46), wetBand * 0.72);
  // Submerged sand ripples + depth-tinted cerulean bounce
  baseCol = mix(baseCol, baseCol * mix(0.88, 1.12, ripple), submerged * 0.65);

  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDirFallback);
  vec3 sunRad = length(u_a3dSunColor) > 0.001 && u_a3dSunIntensity > 0.001
    ? a3dSunRadiance()
    : sunColorFallback;
  float shadow = a3dSunShadowAuto(wp, N);

  // Subtle normal perturbation for sand ripples & wet shoreline glints
  vec3 perturbedN = normalize(N + vec3((grain - 0.5) * 0.14, 0.0, (ripple - 0.5) * 0.12));
  float ndl = max(dot(perturbedN, L), 0.0);
  vec3 H = normalize(L + V);
  float ndh = max(dot(perturbedN, H), 0.0);
  float specPow = mix(24.0, 96.0, wetBand);
  float specAmt = mix(0.05, 0.58, wetBand) * (1.0 - submerged * 0.6);
  vec3 spec = sunRad * (pow(max(ndh, 0.0001), specPow) * specAmt * ndl * shadow);

  vec3 hemiScene = a3dHemiLight(perturbedN);
  vec3 hemiFallback = mix(vec3(0.14, 0.18, 0.14), vec3(0.32, 0.56, 0.78), clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 hemi = length(hemiScene) > 0.001 ? hemiScene : hemiFallback;
  vec3 shadowTint = mix(vec3(0.72, 0.86, 1.12), vec3(1.0), shadow);

  vec3 lit = (baseCol / S_PI) * sunRad * (ndl * shadow * 1.06)
    + baseCol * (hemi * 0.36 + vec3(0.16, 0.21, 0.22)) * shadowTint
    + spec;

  // Subtle natural sunlit caustics + tropical water depth tint on the submerged lagoon seabed
  if (submerged > 0.01) {
    float cA = sCausticVoronoi(wp.xz * 1.15 + vec2(waveClock * 0.08, -waveClock * 0.06), waveClock);
    float cB = sCausticVoronoi(wp.xz * 1.95 + vec2(-waveClock * 0.06, waveClock * 0.05) + vec2(13.7, 5.2), waveClock * 1.15);
    float causticNet = pow(clamp(cA * 0.55 + cB * 0.45, 0.0, 1.0), 1.6);
    float depthFade = exp(-depth * 0.72) * smoothstep(0.02, 0.18, depth + 0.03);
    vec3 aquaTint = mix(vec3(0.42, 0.84, 0.92), vec3(0.06, 0.34, 0.62), clamp(depth * 0.55, 0.0, 1.0));
    lit = mix(lit, lit * aquaTint, clamp(submerged * (0.55 + 0.40 * clamp(depth, 0.0, 1.0)), 0.0, 0.92));
    vec3 causticGlow = vec3(0.24, 0.76, 0.88) * causticNet * depthFade * submerged * (0.35 + 0.65 * shadow) * 0.16;
    lit += causticGlow;
  }

  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const SAND_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct SandVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(4) a_color: vec4<f32>
) -> SandVertexOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: SandVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.color = a_color.rgb;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const SAND_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>

const S_PI: f32 = 3.14159265359;

fn sHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn sNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(sHash21(i), sHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(sHash21(i + vec2<f32>(0.0, 1.0)), sHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn sFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  let rot = mat2x2<f32>(0.80, 0.60, -0.60, 0.80);
  for (var i: i32 = 0; i < 3; i = i + 1) {
    v = v + a * sNoise2(p);
    p = rot * p * 2.07 + vec2<f32>(11.4, 7.2);
    a = a * 0.5;
  }
  return v;
}

fn sCausticVoronoi(p: vec2<f32>, t: f32) -> f32 {
  let n = floor(p);
  let f = fract(p);
  var d1: f32 = 8.0;
  var d2: f32 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      let h1 = sHash21(n + g);
      let h2 = sHash21(n + g + vec2<f32>(19.19, 7.71));
      let pt = g + vec2<f32>(0.5) + 0.39 * vec2<f32>(sin(t * 0.95 + h1 * 6.2831853), cos(t * 0.82 + h2 * 6.2831853));
      let d = length(pt - f);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return 1.0 - smoothstep(0.02, 0.24, d2 - d1);
}

@fragment
fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vSandWorld: vec3<f32>,
  @location(1) vSandNormal: vec3<f32>,
  @location(2) vSandColor: vec3<f32>
) -> @location(0) vec4<f32> {
  let wp = vSandWorld;
  let N = normalize(vSandNormal);
  let V = normalize(aura.u_cameraPosition - wp);
  let t = aura.u_waveClock;

  let grain = sNoise2(wp.xz * 7.8) * 0.55 + sNoise2(wp.xz * 19.5) * 0.45;
  let macroPatch = sFbm(wp.xz * 0.42);
  let ripple = sin(wp.x * 2.4 + wp.z * 1.7 + macroPatch * 3.2) * 0.5 + 0.5;

  let wetSurge = 0.03 * sin(t * 1.15 + wp.x * 0.28 + wp.z * 0.24);
  let wetBand = (1.0 - smoothstep(-0.02, 0.24 + wetSurge, wp.y)) * smoothstep(-0.42, -0.02, wp.y);
  let submerged = 1.0 - smoothstep(-0.06, 0.04, wp.y);
  let depth = max(-wp.y, 0.0);

  var baseCol = vSandColor * (0.88 + 0.24 * grain) * mix(0.92, 1.08, macroPatch);
  baseCol = mix(baseCol, baseCol * vec3<f32>(0.56, 0.52, 0.46), wetBand * 0.72);
  baseCol = mix(baseCol, baseCol * mix(0.88, 1.12, ripple), submerged * 0.65);

  let hasSunDir = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(aura.u_sunDirFallback, aura.u_a3dSunDirection, hasSunDir));
  let hasSunRad = length(aura.u_a3dSunColor) > 0.001 && aura.u_a3dSunIntensity > 0.001;
  let sunRad = select(aura.u_sunColorFallback, a3dSunRadiance(), hasSunRad);
  let shadow = a3dSunShadowPx(wp, N, L, fragPos.xy);

  let perturbedN = normalize(N + vec3<f32>((grain - 0.5) * 0.14, 0.0, (ripple - 0.5) * 0.12));
  let ndl = max(dot(perturbedN, L), 0.0);
  let H = normalize(L + V);
  let ndh = max(dot(perturbedN, H), 0.0);
  let specPow = mix(24.0, 96.0, wetBand);
  let specAmt = mix(0.05, 0.58, wetBand) * (1.0 - submerged * 0.6);
  let spec = sunRad * (pow(max(ndh, 0.0001), specPow) * specAmt * ndl * shadow);

  let hemiScene = a3dHemiLight(perturbedN);
  let hemiFallback = mix(vec3<f32>(0.14, 0.18, 0.14), vec3<f32>(0.32, 0.56, 0.78), clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));
  let hemi = select(hemiFallback, hemiScene, length(hemiScene) > 0.001);
  let shadowTint = mix(vec3<f32>(0.72, 0.86, 1.12), vec3<f32>(1.0), shadow);

  var lit = (baseCol / S_PI) * sunRad * (ndl * shadow * 1.06)
    + baseCol * (hemi * 0.36 + vec3<f32>(0.16, 0.21, 0.22)) * shadowTint
    + spec;

  if (submerged > 0.01) {
    let cA = sCausticVoronoi(wp.xz * 1.15 + vec2<f32>(t * 0.08, -t * 0.06), t);
    let cB = sCausticVoronoi(wp.xz * 1.95 + vec2<f32>(-t * 0.06, t * 0.05) + vec2<f32>(13.7, 5.2), t * 1.15);
    let causticNet = pow(clamp(cA * 0.55 + cB * 0.45, 0.0, 1.0), 1.6);
    let depthFade = exp(-depth * 0.72) * smoothstep(0.02, 0.18, depth + 0.03);
    let aquaTint = mix(vec3<f32>(0.42, 0.84, 0.92), vec3<f32>(0.06, 0.34, 0.62), clamp(depth * 0.55, 0.0, 1.0));
    lit = mix(lit, lit * aquaTint, clamp(submerged * (0.55 + 0.40 * clamp(depth, 0.0, 1.0)), 0.0, 0.92));
    let causticGlow = vec3<f32>(0.24, 0.76, 0.88) * causticNet * depthFade * submerged * (0.35 + 0.65 * shadow) * 0.16;
    lit = lit + causticGlow;
  }

  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`;

export function createLagoonSandMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: SAND_VERTEX_GLSL, fragment: SAND_FRAGMENT_GLSL },
    wgsl: { vertex: SAND_VERTEX_WGSL, fragment: SAND_FRAGMENT_WGSL },
    uniforms: {
      waveClock: { type: "f32", value: 0 },
      sunDirFallback: { type: "vec3", value: [...LAGOON_SUN_DIR] },
      sunColorFallback: { type: "color3", value: [3.4, 3.05, 2.35] }
    },
    receiveShadow: true,
    fog: false
  });
}

/* ========================================================================== */
/* 3. Bioluminescent Underwater Coral Reefs (Paired GLSL + WGSL)              */
/* ========================================================================== */

const CORAL_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vCoralWorld;
out vec3 vCoralNormal;
out vec4 vCoralTint;

void main() {
  vec3 pos = position;
  float tip = clamp(a_color.a, 0.0, 1.0);
  float sway = sin(waveClock * 1.55 + pos.x * 0.42 + pos.z * 0.37) * 0.028 * tip * tip;
  pos.x += sway;
  pos.z += sway * 0.7;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vCoralWorld = wp.xyz;
  vCoralNormal = normalize(normalMatrix * normal);
  vCoralTint = a_color;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const CORAL_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>

in vec3 vCoralWorld;
in vec3 vCoralNormal;
in vec4 vCoralTint;
out vec4 outColor;

void main() {
  vec3 N = normalize(vCoralNormal);
  vec3 V = normalize(cameraPosition - vCoralWorld);
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDirFallback);
  float ndl = clamp(dot(N, L) * 0.65 + 0.35, 0.0, 1.0);
  float rim = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 2.2);
  float tip = clamp(vCoralTint.a, 0.0, 1.0);
  float pulse = 0.78 + 0.22 * sin(waveClock * 1.9 + vCoralWorld.x * 0.48 - vCoralWorld.z * 0.36);
  float caustic = 0.5 + 0.5 * sin(vCoralWorld.x * 3.1 + waveClock * 1.4) * cos(vCoralWorld.z * 2.9 - waveClock * 1.1);

  vec3 baseCol = vCoralTint.rgb * (0.42 + 0.75 * ndl + 0.26 * caustic);
  vec3 biolum = vCoralTint.rgb * (0.62 * tip + 0.48 * rim) * pulse * 1.35;
  vec3 lit = baseCol + biolum;
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const CORAL_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct CoralVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) tint: vec4<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(4) a_color: vec4<f32>
) -> CoralVertexOut {
  var pos = a_position;
  let tip = clamp(a_color.a, 0.0, 1.0);
  let sway = sin(aura.u_waveClock * 1.55 + pos.x * 0.42 + pos.z * 0.37) * 0.028 * tip * tip;
  pos = vec3<f32>(pos.x + sway, pos.y, pos.z + sway * 0.7);
  let wp = aura.u_modelMatrix * vec4<f32>(pos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: CoralVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.tint = a_color;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const CORAL_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>

@fragment
fn fs_main(
  @location(0) vCoralWorld: vec3<f32>,
  @location(1) vCoralNormal: vec3<f32>,
  @location(2) vCoralTint: vec4<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vCoralNormal);
  let V = normalize(aura.u_cameraPosition - vCoralWorld);
  let hasSunDir = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(aura.u_sunDirFallback, aura.u_a3dSunDirection, hasSunDir));
  let ndl = clamp(dot(N, L) * 0.65 + 0.35, 0.0, 1.0);
  let rim = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 2.2);
  let tip = clamp(vCoralTint.a, 0.0, 1.0);
  let t = aura.u_waveClock;
  let pulse = 0.78 + 0.22 * sin(t * 1.9 + vCoralWorld.x * 0.48 - vCoralWorld.z * 0.36);
  let caustic = 0.5 + 0.5 * sin(vCoralWorld.x * 3.1 + t * 1.4) * cos(vCoralWorld.z * 2.9 - t * 1.1);

  let baseCol = vCoralTint.rgb * (0.42 + 0.75 * ndl + 0.26 * caustic);
  let biolum = vCoralTint.rgb * (0.62 * tip + 0.48 * rim) * pulse * 1.35;
  let lit = baseCol + biolum;
  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`;

function createBioluminescentCoralMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: CORAL_VERTEX_GLSL, fragment: CORAL_FRAGMENT_GLSL },
    wgsl: { vertex: CORAL_VERTEX_WGSL, fragment: CORAL_FRAGMENT_WGSL },
    uniforms: {
      waveClock: { type: "f32", value: 0 },
      sunDirFallback: { type: "vec3", value: [...LAGOON_SUN_DIR] }
    },
    receiveShadow: true,
    fog: false
  });
}

function appendTaperedBranch(
  positions: number[],
  colors: number[],
  indices: number[],
  bx: number,
  by: number,
  bz: number,
  dx: number,
  dy: number,
  dz: number,
  rBase: number,
  rTip: number,
  rgb: readonly [number, number, number],
  sides = 6
): void {
  const len = Math.max(0.05, Math.hypot(dx, dy, dz));
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;
  const rx = Math.abs(uy) < 0.9 ? -uz : 1;
  const ry = 0;
  const rz = Math.abs(uy) < 0.9 ? ux : 0;
  const rLen = Math.max(1e-4, Math.hypot(rx, ry, rz));
  const tx = rx / rLen;
  const ty = ry / rLen;
  const tz = rz / rLen;
  const bxv = uy * tz - uz * ty;
  const byv = uz * tx - ux * tz;
  const bzv = ux * ty - uy * tx;

  const rings = 3;
  const baseIdx = positions.length / 3;
  for (let r = 0; r <= rings; r += 1) {
    const t = r / rings;
    const rad = rBase + (rTip - rBase) * t;
    const cx = bx + dx * t;
    const cy = by + dy * t;
    const cz = bz + dz * t;
    for (let s = 0; s < sides; s += 1) {
      const ang = (s / sides) * Math.PI * 2;
      const ca = Math.cos(ang) * rad;
      const sa = Math.sin(ang) * rad;
      positions.push(cx + tx * ca + bxv * sa, cy + ty * ca + byv * sa, cz + tz * ca + bzv * sa);
      colors.push(rgb[0], rgb[1], rgb[2], t);
    }
  }
  for (let r = 0; r < rings; r += 1) {
    const r0 = baseIdx + r * sides;
    const r1 = r0 + sides;
    for (let s = 0; s < sides; s += 1) {
      const sn = (s + 1) % sides;
      indices.push(r0 + s, r1 + s, r0 + sn, r0 + sn, r1 + s, r1 + sn);
    }
  }
  const tipCenter = positions.length / 3;
  positions.push(bx + dx, by + dy, bz + dz);
  colors.push(rgb[0], rgb[1], rgb[2], 1.0);
  const topRing = baseIdx + rings * sides;
  for (let s = 0; s < sides; s += 1) {
    const sn = (s + 1) % sides;
    indices.push(topRing + s, tipCenter, topRing + sn);
  }
}

/**
 * Builds a single batched draw-call reef mesh of glowing bioluminescent staghorn & table corals
 * distributed across the crystal cerulean lagoon seabed.
 */
export function buildBioluminescentReefNode(
  seabedHeightAt: (x: number, z: number) => number
): AuraNodeBuilder<AuraSceneNode> {
  const random = mulberry(DEFAULT_SEED ^ 0xb10c);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Linear glowing reef palettes: aqua biolum, coral rose, warm sea-fan gold, turquoise mint
  const palettes: readonly (readonly [number, number, number])[] = [
    [0.08, 0.88, 0.96],
    [0.98, 0.34, 0.44],
    [0.96, 0.72, 0.16],
    [0.14, 0.92, 0.62],
    [0.64, 0.42, 0.98]
  ];

  const clusterCount = 46;
  for (let c = 0; c < clusterCount; c += 1) {
    const ang = random() * Math.PI * 2;
    const rad = Math.sqrt(random()) * 0.92;
    const cx = WORLD.lagoon.x + Math.cos(ang) * WORLD.lagoon.rx * rad;
    const cz = WORLD.lagoon.z + Math.sin(ang) * WORLD.lagoon.rz * rad;
    const bedY = seabedHeightAt(cx, cz);
    if (bedY > -0.35) continue;
    const rgb = palettes[c % palettes.length]!;
    const maxH = Math.min(0.68, Math.max(0.24, -bedY - 0.24));
    const stalks = 4 + Math.floor(random() * 4);
    for (let k = 0; k < stalks; k += 1) {
      const sa = (k / stalks) * Math.PI * 2 + random() * 0.6;
      const spread = 0.14 + random() * 0.34;
      const h = maxH * (0.62 + random() * 0.45);
      const sx = cx + Math.cos(sa) * 0.16;
      const sz = cz + Math.sin(sa) * 0.16;
      appendTaperedBranch(
        positions,
        colors,
        indices,
        sx,
        bedY - 0.04,
        sz,
        Math.cos(sa) * spread,
        h,
        Math.sin(sa) * spread,
        0.09 + random() * 0.05,
        0.032 + random() * 0.024,
        rgb,
        6
      );
    }
  }

  const base = geometry.define({ positions, colors, indices });
  const reefGeo = geometry.define({
    positions,
    colors,
    indices,
    normals: geometry.computeNormals(base)
  });

  return geometry
    .custom(reefGeo, {
      name: "bioluminescent lagoon coral reefs",
      material: createBioluminescentCoralMaterial(),
      castShadow: false,
      receiveShadow: true
    })
    .runtime({ id: "lagoon-biolum-coral", mutable: true });
}

/* ========================================================================== */
/* 4. Curling Animated Shoreline Foam Ribbons (Paired GLSL + WGSL)            */
/* ========================================================================== */

const FOAM_VERTEX_GLSL = /* glsl */ `
out vec3 vFoamWorld;
out vec2 vFoamUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vFoamWorld = wp.xyz;
  vFoamUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FOAM_FRAGMENT_GLSL = /* glsl */ `
in vec3 vFoamWorld;
in vec2 vFoamUv;
out vec4 outColor;

float fHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float fNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fHash(i), fHash(i + vec2(1.0, 0.0)), u.x),
    mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  // vFoamUv.y: 0 = seaward outer edge, 1 = inner wet beach
  float edgeFade = smoothstep(0.0, 0.24, vFoamUv.y) * (1.0 - smoothstep(0.76, 1.0, vFoamUv.y));
  float n1 = fNoise(vFoamWorld.xz * 2.1 + vec2(waveClock * 0.22, -waveClock * 0.16));
  float n2 = fNoise(vFoamWorld.xz * 5.2 - vec2(waveClock * 0.34, waveClock * 0.24));
  float surge = fract(vFoamUv.y * 1.45 - waveClock * 0.28 + n1 * 0.38);
  float curlBand = smoothstep(0.55, 0.84, surge) * (1.0 - smoothstep(0.84, 0.99, surge));
  float lace = smoothstep(0.48, 0.84, n1 * 0.62 + n2 * 0.55);
  float shoreLine = smoothstep(0.50, 0.78, vFoamUv.y) * (1.0 - smoothstep(0.80, 0.98, vFoamUv.y));

  float foamAlpha = clamp((curlBand * (0.32 + 0.48 * lace) + shoreLine * lace * 0.30) * edgeFade, 0.0, 1.0) * 0.28;
  vec3 foamCol = mix(vec3(0.58, 0.88, 0.95), vec3(0.92, 0.97, 0.99), clamp(curlBand + 0.25, 0.0, 1.0));
  outColor = vec4(foamCol, foamAlpha);
}`;

const FOAM_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct FoamVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> FoamVertexOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: FoamVertexOut;
  out.world = wp.xyz;
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const FOAM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */

fn fHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn fNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(fHash(i), fHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(fHash(i + vec2<f32>(0.0, 1.0)), fHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(
  @location(0) vFoamWorld: vec3<f32>,
  @location(1) vFoamUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_waveClock;
  let edgeFade = smoothstep(0.0, 0.24, vFoamUv.y) * (1.0 - smoothstep(0.76, 1.0, vFoamUv.y));
  let n1 = fNoise(vFoamWorld.xz * 2.1 + vec2<f32>(t * 0.22, -t * 0.16));
  let n2 = fNoise(vFoamWorld.xz * 5.2 - vec2<f32>(t * 0.34, t * 0.24));
  let surge = fract(vFoamUv.y * 1.45 - t * 0.28 + n1 * 0.38);
  let curlBand = smoothstep(0.55, 0.84, surge) * (1.0 - smoothstep(0.84, 0.99, surge));
  let lace = smoothstep(0.48, 0.84, n1 * 0.62 + n2 * 0.55);
  let shoreLine = smoothstep(0.50, 0.78, vFoamUv.y) * (1.0 - smoothstep(0.80, 0.98, vFoamUv.y));

  let foamAlpha = clamp((curlBand * (0.32 + 0.48 * lace) + shoreLine * lace * 0.30) * edgeFade, 0.0, 1.0) * 0.28;
  let foamCol = mix(vec3<f32>(0.58, 0.88, 0.95), vec3<f32>(0.92, 0.97, 0.99), clamp(curlBand + 0.25, 0.0, 1.0));
  return vec4<f32>(foamCol, foamAlpha);
}`;

function createShoreFoamMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: FOAM_VERTEX_GLSL, fragment: FOAM_FRAGMENT_GLSL },
    wgsl: { vertex: FOAM_VERTEX_WGSL, fragment: FOAM_FRAGMENT_WGSL },
    uniforms: { waveClock: { type: "f32", value: 0 } },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "normal",
    fog: false
  });
}

/** Builds one batched shoreline curling-foam ribbon wrapping every island beach. */
export function buildCurlingShorelineFoamNode(): AuraNodeBuilder<AuraSceneNode> {
  const islands: readonly { readonly ellipse: Ellipse; readonly seed: number }[] = [
    { ellipse: WORLD.home, seed: DEFAULT_SEED },
    ...WORLD.mangroves.map((ellipse, index) => ({ ellipse, seed: DEFAULT_SEED + index * 97 }))
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const segments = 56;

  for (const { ellipse, seed } of islands) {
    const baseVertex = positions.length / 3;
    for (let s = 0; s <= segments; s += 1) {
      const frac = s / segments;
      const angle = frac * Math.PI * 2;
      const irregular = 1 + Math.sin(angle * 3 + seed) * 0.035 + Math.sin(angle * 7 + seed * 0.7) * 0.02;
      const outerR = 1.13 * irregular;
      const innerR = 0.94 * irregular;
      const ox = ellipse.x + Math.cos(angle) * ellipse.rx * outerR;
      const oz = ellipse.z + Math.sin(angle) * ellipse.rz * outerR;
      const ix = ellipse.x + Math.cos(angle) * ellipse.rx * innerR;
      const iz = ellipse.z + Math.sin(angle) * ellipse.rz * innerR;
      positions.push(ox, 0.045, oz, ix, 0.095, iz);
      uvs.push(frac * 6.0, 0.0, frac * 6.0, 1.0);
    }
    for (let s = 0; s < segments; s += 1) {
      const a = baseVertex + s * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  return geometry
    .custom(geometry.define({ positions, uvs, indices }), {
      name: "curling shoreline foam ribbons",
      material: createShoreFoamMaterial(),
      renderOrder: 24,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "lagoon-shore-foam", mutable: true });
}

/* ========================================================================== */
/* 5. Swimming Tropical Fish Schools                                          */
/* ========================================================================== */

interface SchoolFishSpec {
  readonly id: string;
  readonly cx: number;
  readonly cz: number;
  readonly rx: number;
  readonly rz: number;
  readonly depth: number;
  readonly speed: number;
  readonly phase: number;
  readonly scale: number;
  readonly figure8: boolean;
  readonly glow: boolean;
}

const SWIMMING_SCHOOL_FISH: readonly SchoolFishSpec[] = (() => {
  const random = mulberry(DEFAULT_SEED ^ 0xf158);
  const centers: readonly (readonly [number, number, number, number])[] = [
    [35.2, -14.2, 4.4, 2.8],
    [43.4, -18.8, 4.8, 3.1],
    [41.0, -11.4, 3.8, 2.4],
    [29.8, -19.2, 4.1, 2.7]
  ];
  const out: SchoolFishSpec[] = [];
  centers.forEach(([cx, cz, rx, rz], schoolIdx) => {
    const baseSpeed = (0.34 + schoolIdx * 0.06) * (schoolIdx % 2 === 0 ? 1 : -1);
    for (let m = 0; m < 4; m += 1) {
      out.push({
        id: `lagoon-school-fish-${schoolIdx}-${m}`,
        cx: cx + (random() - 0.5) * 1.1,
        cz: cz + (random() - 0.5) * 1.1,
        rx: rx * (0.76 + m * 0.12),
        rz: rz * (0.76 + m * 0.12),
        depth: -0.24 - random() * 0.24,
        speed: baseSpeed * (0.92 + random() * 0.16),
        phase: m * 0.55 + schoolIdx * 1.6,
        scale: 0.34 + random() * 0.22,
        figure8: schoolIdx % 2 === 1,
        glow: (schoolIdx + m) % 2 === 0
      });
    }
  });
  return out;
})();

export function buildSwimmingFishSchoolNodes(): readonly AuraNodeBuilder<AuraSceneNode>[] {
  return SWIMMING_SCHOOL_FISH.map((fish) =>
    model(fish.glow ? MESHY_EXTRA.tbMeshyFishGlow : MESHY_EXTRA.tbMeshyFishSnapper, {
      name: fish.id,
      scaleMode: "world",
      role: "setDressing",
      castShadow: false,
      receiveShadow: false
    })
      .position(fish.cx + fish.rx, fish.depth, fish.cz)
      .scale(fish.scale)
      .runtime({ id: fish.id, mutable: true })
  );
}

export function updateSwimmingFishSchools(
  get: (id: string) => AuraRuntimeNodeHandle | undefined,
  time: number
): void {
  for (const fish of SWIMMING_SCHOOL_FISH) {
    const handle = get(fish.id);
    if (!handle) continue;
    const theta = time * fish.speed + fish.phase;
    const x = fish.cx + Math.cos(theta) * fish.rx;
    const z = fish.figure8
      ? fish.cz + Math.sin(theta * 2) * fish.rz * 0.65
      : fish.cz + Math.sin(theta) * fish.rz;
    const dx = -Math.sin(theta) * fish.rx * fish.speed;
    const dz = fish.figure8
      ? Math.cos(theta * 2) * fish.rz * 1.3 * fish.speed
      : Math.cos(theta) * fish.rz * fish.speed;
    const yaw = -Math.atan2(dz, dx) + Math.sin(time * 7.8 + fish.phase * 3.1) * 0.11;
    const bob = Math.sin(time * 2.1 + fish.phase) * 0.04;
    handle.setPosition(x, fish.depth + bob, z).setRotation(0, yaw, Math.sin(theta) * 0.08);
  }
}

/* ========================================================================== */
/* 6. Drifting Golden Fireflies (Paired GLSL + WGSL)                          */
/* ========================================================================== */

const FIREFLY_VERTEX_GLSL = /* glsl */ `
layout(location = 4) in vec4 a_color;

out vec2 vFlyUv;
out float vFlyPhase;

void main() {
  float phase = a_color.r * 6.2831853;
  float driftAmp = 0.45 + a_color.g * 0.55;
  float speed = 0.55 + a_color.b * 0.45;
  vec3 offset = vec3(
    sin(waveClock * speed + phase) * driftAmp,
    sin(waveClock * (speed * 1.35) + phase * 1.7) * 0.34,
    cos(waveClock * (speed * 0.85) + phase * 1.3) * driftAmp
  );
  vec4 wp = modelMatrix * vec4(position + offset, 1.0);
  vFlyUv = uv;
  vFlyPhase = phase + a_color.g * 12.0;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FIREFLY_FRAGMENT_GLSL = /* glsl */ `
in vec2 vFlyUv;
in float vFlyPhase;
out vec4 outColor;

void main() {
  vec2 centered = vFlyUv * 2.0 - 1.0;
  float r = length(centered);
  float glow = exp(-r * r * 5.2) * (1.0 - smoothstep(0.62, 1.0, r));
  float blink = 0.38 + 0.62 * pow(max(0.5 + 0.5 * sin(waveClock * 2.4 + vFlyPhase), 0.0001), 2.2);
  vec3 col = mix(vec3(1.0, 0.72, 0.22), vec3(1.0, 0.96, 0.74), exp(-r * r * 12.0));
  outColor = vec4(col * blink * 1.55, glow * blink * 0.92);
}`;

const FIREFLY_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct FireflyVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) phase: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(4) a_color: vec4<f32>
) -> FireflyVertexOut {
  let t = aura.u_waveClock;
  let phase = a_color.r * 6.2831853;
  let driftAmp = 0.45 + a_color.g * 0.55;
  let speed = 0.55 + a_color.b * 0.45;
  let offset = vec3<f32>(
    sin(t * speed + phase) * driftAmp,
    sin(t * (speed * 1.35) + phase * 1.7) * 0.34,
    cos(t * (speed * 0.85) + phase * 1.3) * driftAmp
  );
  let wp = aura.u_modelMatrix * vec4<f32>(a_position + offset, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: FireflyVertexOut;
  out.uv = a_uv;
  out.phase = phase + a_color.g * 12.0;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const FIREFLY_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */

@fragment
fn fs_main(
  @location(0) vFlyUv: vec2<f32>,
  @location(1) vFlyPhase: f32
) -> @location(0) vec4<f32> {
  let centered = vFlyUv * 2.0 - vec2<f32>(1.0);
  let r = length(centered);
  let glow = exp(-r * r * 5.2) * (1.0 - smoothstep(0.62, 1.0, r));
  let blink = 0.38 + 0.62 * pow(max(0.5 + 0.5 * sin(aura.u_waveClock * 2.4 + vFlyPhase), 0.0001), 2.2);
  let col = mix(vec3<f32>(1.0, 0.72, 0.22), vec3<f32>(1.0, 0.96, 0.74), exp(-r * r * 12.0));
  return vec4<f32>(col * blink * 1.55, glow * blink * 0.92);
}`;

function createFireflyMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: FIREFLY_VERTEX_GLSL, fragment: FIREFLY_FRAGMENT_GLSL },
    wgsl: { vertex: FIREFLY_VERTEX_WGSL, fragment: FIREFLY_FRAGMENT_WGSL },
    uniforms: { waveClock: { type: "f32", value: 0 } },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "additive",
    fog: false
  });
}

/** Builds a single-draw-call cloud of drifting warm-golden fireflies over shorelines and lagoon rim. */
export function buildLagoonFirefliesNode(): AuraNodeBuilder<AuraSceneNode> {
  const random = mulberry(DEFAULT_SEED ^ 0x901d);
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const anchors: readonly Ellipse[] = [WORLD.home, ...WORLD.mangroves, WORLD.lagoon];
  const count = 76;
  for (let i = 0; i < count; i += 1) {
    const anchor = anchors[i % anchors.length]!;
    const ang = random() * Math.PI * 2;
    const rad = anchor === WORLD.lagoon ? 0.55 + random() * 0.55 : 0.45 + random() * 0.68;
    const cx = anchor.x + Math.cos(ang) * anchor.rx * rad;
    const cz = anchor.z + Math.sin(ang) * anchor.rz * rad;
    const cy = 0.75 + random() * 2.4;
    const half = 0.14 + random() * 0.12;
    const cR = random();
    const cG = random();
    const cB = random();

    // Two crossed quads (horizontal + tilted) so fireflies glow cleanly from the 55-deg overhead camera
    const planes: readonly (readonly (readonly [number, number, number])[])[] = [
      [
        [cx - half, cy, cz - half],
        [cx + half, cy, cz - half],
        [cx + half, cy, cz + half],
        [cx - half, cy, cz + half]
      ],
      [
        [cx - half, cy - half * 0.85, cz],
        [cx + half, cy - half * 0.85, cz],
        [cx + half, cy + half * 0.85, cz],
        [cx - half, cy + half * 0.85, cz]
      ]
    ];
    for (const quad of planes) {
      const base = positions.length / 3;
      for (const [qx, qy, qz] of quad) {
        positions.push(qx, qy, qz);
        colors.push(cR, cG, cB, 1);
      }
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  return geometry
    .custom(geometry.define({ positions, uvs, colors, indices }), {
      name: "drifting golden lagoon fireflies",
      material: createFireflyMaterial(),
      renderOrder: 28,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "lagoon-fireflies", mutable: true });
}

export function updateLagoonVisualUniforms(
  get: (id: string) => AuraRuntimeNodeHandle | undefined,
  time: number
): void {
  for (const id of LAGOON_UNIFORM_NODE_IDS) {
    get(id)?.setUniform?.("waveClock", time);
  }
}

/* ========================================================================== */
/* 7. Aura3D 6.4.1 Living Worlds: Tropical Seabird Flock & Shoreline Blooms   */
/* ========================================================================== */

export const LAGOON_SEABIRD_FLOCK_ID = "lagoon-seabird-flock";
const SEABIRD_COUNT = 22;

interface LagoonSeabirdFlockState {
  readonly flock: ReturnType<typeof world.flock>;
  readonly transforms: AuraTransformSpec[];
  elapsed: number;
}

let cachedSeabirdFlock: LagoonSeabirdFlockState | null = null;

function ensureSeabirdFlockState(): LagoonSeabirdFlockState {
  if (!cachedSeabirdFlock) {
    const flock = world.flock({
      name: "tidebound tropical seabirds",
      preset: "birds",
      count: SEABIRD_COUNT,
      bounds: { min: [-38, 13.0, -38], max: [58, 19.5, -8] },
      maxSpeed: 8.6,
      minSpeed: 4.8,
      separationRadius: 3.4,
      neighborRadius: 11.5,
      wingFlapSpeed: 5.8,
      seed: 6405
    });
    const transforms: AuraTransformSpec[] = Array.from({ length: SEABIRD_COUNT }, () => ({
      position: [12, 11, -16] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [0.58, 0.58, 0.58] as [number, number, number]
    }));
    cachedSeabirdFlock = { flock, transforms, elapsed: 0 };
    syncSeabirdTransforms(cachedSeabirdFlock);
  }
  return cachedSeabirdFlock;
}

function syncSeabirdTransforms(state: LagoonSeabirdFlockState): void {
  const { positions, velocities, wingPhases, scales, count } = state.flock.system;
  const elapsed = state.elapsed;
  for (let i = 0; i < count; i += 1) {
    const o = i * 3;
    const x = positions[o] ?? 12;
    const y = positions[o + 1] ?? 11;
    const z = positions[o + 2] ?? -16;
    const vx = velocities[o] ?? 1;
    const vy = velocities[o + 1] ?? 0;
    const vz = velocities[o + 2] ?? 0;
    const horiz = Math.hypot(vx, vz) || 1;
    const yaw = Math.atan2(vx, vz);
    const pitch = clamp(-Math.atan2(vy, horiz), -0.34, 0.34);
    const phase = wingPhases[i] ?? elapsed * 5.8 + i * 0.91;
    const bank = Math.sin(elapsed * 2.1 + i * 1.13) * 0.24;
    const wingPulse = 0.92 + Math.sin(phase) * 0.14;
    const span = (0.30 + (i % 4) * 0.035) * (scales[i] ?? 1);
    state.transforms[i] = {
      position: [x, y, z],
      rotation: [pitch, yaw, bank],
      scale: [span * wingPulse, span * 0.40, span * 0.52]
    };
  }
}

/** Builds a 22-bird Aura3D 6.4.1 `world.flock` tropical seabird node soaring over the cove. */
export function buildTropicalSeabirdFlockNode(): AuraNodeBuilder<AuraSceneNode> {
  const state = ensureSeabirdFlockState();
  const mesh = state.flock.handle.mesh;
  const birdGeo = geometry.define({
    positions: Array.from(mesh.positions),
    normals: Array.from(mesh.normals),
    uvs: Array.from(mesh.uvs),
    indices: Array.from(mesh.indices)
  });
  return instances
    .custom(birdGeo, {
      name: "tropical lagoon seabird flock",
      transforms: state.transforms.map((t) => ({ ...t })),
      material: material.physical({
        name: "tropical seabird plumage",
        color: "#fbf7ee",
        roughness: 0.62,
        metalness: 0.04,
        clearcoat: 0
      }),
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: LAGOON_SEABIRD_FLOCK_ID, mutable: true }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/** Advances the `world.flock` tropical seabird simulation and pushes updated matrices. */
export function updateTropicalSeabirdFlock(
  get: (id: string) => AuraRuntimeNodeHandle | undefined,
  dt: number
): void {
  const state = ensureSeabirdFlockState();
  const stepDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0, 0.05);
  if (stepDt > 0) {
    state.elapsed += stepDt;
    state.flock.step(stepDt);
    syncSeabirdTransforms(state);
  }
  get(LAGOON_SEABIRD_FLOCK_ID)?.setInstances?.(state.transforms);
}

let cachedTropicalBloomGeo: AuraCustomGeometrySpec | null = null;
function tropicalBloomGeometry(): AuraCustomGeometrySpec {
  if (!cachedTropicalBloomGeo) {
    const positions: number[] = [];
    const indices: number[] = [];
    // Low tropical calyx base + 5 star-cupped hibiscus/frangipani petals
    const petals = 5;
    const centerIdx = 0;
    positions.push(0, 0.075, 0);
    for (let p = 0; p < petals; p += 1) {
      const a0 = (p / petals) * Math.PI * 2;
      const aMid = a0 + Math.PI / petals;
      const a1 = ((p + 1) / petals) * Math.PI * 2;
      const base = positions.length / 3;
      const innerR = 0.045;
      const tipR = 0.175;
      positions.push(
        Math.cos(a0) * innerR, 0.06, Math.sin(a0) * innerR,
        Math.cos(aMid) * tipR, 0.125, Math.sin(aMid) * tipR,
        Math.cos(a1) * innerR, 0.06, Math.sin(a1) * innerR
      );
      indices.push(centerIdx, base, base + 1, centerIdx, base + 1, base + 2);
      // Leafy stem base fin beneath bloom
      const lBase = positions.length / 3;
      positions.push(
        Math.cos(a0) * 0.03, 0.0, Math.sin(a0) * 0.03,
        Math.cos(aMid) * 0.11, 0.035, Math.sin(aMid) * 0.11,
        Math.cos(a1) * 0.03, 0.0, Math.sin(a1) * 0.03
      );
      indices.push(lBase, lBase + 2, lBase + 1);
    }
    const raw = geometry.define({ positions, indices });
    cachedTropicalBloomGeo = geometry.define({ positions, indices, normals: geometry.computeNormals(raw) });
  }
  return cachedTropicalBloomGeo;
}

function estimateIslandSurfaceY(radiusNorm: number, topY: number, angle: number, seed: number): number {
  const beachY = Math.min(0.16, topY - 0.08);
  if (radiusNorm <= 0.6) return topY + Math.sin(angle * 4 + seed) * 0.018;
  if (radiusNorm <= 0.8) {
    const t = (radiusNorm - 0.6) / 0.2;
    return topY * (1 - t) + (topY - 0.07) * t;
  }
  return beachY + 0.05;
}

/**
 * Builds ~290 lush tropical shoreline blooms (hibiscus, frangipani & bougainvillea) sampled
 * through Aura3D 6.4.1 `world.flowerMeadow` across the home island and mangrove islet rims.
 */
export function buildTropicalShorelineBloomNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const meadow = world.flowerMeadow({
    name: "tidebound tropical shoreline blooms",
    budget: 1024,
    species: 6,
    worldExtent: 120,
    originX: 12,
    originZ: -16,
    windStrength: 0.45,
    windDirection: [0.82, 0.57],
    seed: 6406
  });
  const rand = mulberry(DEFAULT_SEED ^ 0x6406b);
  const buckets: [AuraTransformSpec[], AuraTransformSpec[], AuraTransformSpec[]] = [[], [], []];

  const scatterOnEllipse = (ellipse: Ellipse, topY: number, seed: number, count: number, minR: number, maxR: number, isHome: boolean) => {
    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts < count * 6) {
      attempts += 1;
      const sample = meadow.handle.sampleFlower(attempts % 32, (placed * 7 + attempts) % 32, placed, 0);
      const ang = rand() * Math.PI * 2;
      const rNorm = minR + Math.sqrt(rand()) * (maxR - minR);
      const irregular = 1 + Math.sin(ang * 3 + seed) * 0.035 + Math.sin(ang * 7 + seed * 0.7) * 0.02;
      const x = ellipse.x + Math.cos(ang) * ellipse.rx * rNorm * irregular;
      const z = ellipse.z + Math.sin(ang) * ellipse.rz * rNorm * irregular;
      if (isHome) {
        // Keep tackle shack, shop reach, angler spawn, and dock approach cleanly walkable
        if (Math.hypot(x - WORLD.shop.x, z - WORLD.shop.z) < 4.6) continue;
        if (Math.hypot(x - WORLD.playerSpawn.x, z - WORLD.playerSpawn.z) < 2.9) continue;
        if (isOnDock({ x, z }, 2.2)) continue;
      }
      const y = estimateIslandSurfaceY(rNorm, topY, ang, seed) + 0.015;
      const scale = clamp((sample.height / 0.34) * (0.95 + rand() * 0.55), 0.75, 1.85);
      const bucketIdx = sample.speciesIndex % 3;
      buckets[bucketIdx]!.push({
        position: [x, y, z],
        rotation: [(rand() - 0.5) * 0.22, sample.yawRad, (rand() - 0.5) * 0.22],
        scale: [scale, scale * (0.88 + rand() * 0.28), scale]
      });
      placed += 1;
    }
  };

  scatterOnEllipse(WORLD.home, WORLD.groundY, DEFAULT_SEED, 128, 0.36, 0.82, true);
  WORLD.mangroves.forEach((ellipse, index) => {
    const share = ellipse.rx >= 7 ? 28 : 16;
    scatterOnEllipse(ellipse, 0.24, DEFAULT_SEED + index * 97, share, 0.22, 0.76, false);
  });

  const geo = tropicalBloomGeometry();
  const styles = [
    { name: "tropical hibiscus coral blooms", color: "#ff5a72", emissive: "#5e1422", emissiveIntensity: 0.16 },
    { name: "tropical frangipani gold blooms", color: "#ffd85e", emissive: "#6b4d0e", emissiveIntensity: 0.16 },
    { name: "tropical bougainvillea blooms", color: "#e85ac4", emissive: "#521444", emissiveIntensity: 0.16 }
  ] as const;

  return styles
    .map((style, idx) => {
      const transforms = buckets[idx]!;
      if (transforms.length === 0) return null;
      return instances.custom(geo, {
        name: style.name,
        transforms,
        material: material.physical({
          name: style.name,
          color: style.color,
          emissive: style.emissive,
          emissiveIntensity: style.emissiveIntensity,
          roughness: 0.52,
          metalness: 0.0,
          clearcoat: 0.08
        }),
        castShadow: false,
        receiveShadow: true
      }) as unknown as AuraNodeBuilder<AuraSceneNode>;
    })
    .filter((node): node is AuraNodeBuilder<AuraSceneNode> => node !== null);
}
