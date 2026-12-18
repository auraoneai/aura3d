/**
 * Ramayan 6.4.2 Flagship Nature System:
 * - Multi-seed botanical procedural oak, palm & highland pine/cypress groves (`world.tree`)
 *   rendered with `built.materials.bark` and `built.materials.leaves` (paired GLSL + WGSL
 *   alpha-cutout multi-leaflet SDF sprays, hemispherical crown normals, inner-crown AO,
 *   backlit golden SSS, grooved mossy bark, synchronized wind sway, and dappled shadowDepth).
 * - Touch-reactive 10,000-blade shadowed GPU meadow grass (`world.interactiveGrass`, 1 draw call)
 *   with clumped curved blades, macro meadow-patch tinting, marigold/hibiscus/jasmine wildflowers,
 *   real PCSS sun shadows (`a3d_shadow`), polarized cool-azure shadow fill, and backlit golden SSS
 *   on both WebGL2 (GLSL ES 3.00) and WebGPU (WGSL).
 */
import {
  geometry,
  instances,
  material,
  texture,
  world,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import {
  VALLEY_LANDMARKS,
  VALLEY_TREE_SPOTS,
  isOnValleyFord,
  valleyHeight,
  valleyRiverCenterX,
  valleyRiverHalfWidth
} from "../terrain";

/** Unit direction toward Act 1 Valley's golden-morning key sun (position [-24, 34, 48] -> target [0, 0, -14]). */
export const VALLEY_SUN_DIR: readonly [number, number, number] = [-0.3214, 0.4553, 0.8303];

const GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vGrassWorld;
out vec3 vGrassNormal;
out vec2 vGrassUv;
out float vGrassTrample;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float t = clamp(uv.y, 0.0, 1.0);
  float hash = uv.x;

  // Toroidal RGBA8 ground-memory lookup (world.interactiveGrass state)
  vec2 delta = abs(wp.xz - stateExtent.xy);
  float halfExt = stateExtent.z * 0.5;
  vec2 trample = vec2(0.0);
  float cutHeight = 1.0;
  if (delta.x < halfExt && delta.y < halfExt && stateExtent.w > 0.0) {
    vec2 suv = fract(wp.xz * stateExtent.w);
    vec4 st = textureLod(grassState, suv, 0.0);
    trample = clamp((st.rg * 255.0 - 128.0) / 127.0, -1.0, 1.0);
    cutHeight = st.b;
  }

  float trampleMag = min(length(trample), 1.0);
  vec2 windDir = normalize(windParams.xy + vec2(1e-5, 0.0));
  float gustPhase = dot(wp.xz, windDir) * windParams.w - grassTime * (1.75 + windParams.z * 0.95);
  float rollingWave = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 1.93 + wp.x * 0.31 - wp.z * 0.19);
  float crossSwirl = cos(dot(wp.xz, vec2(-windDir.y, windDir.x)) * 0.22 - grassTime * 1.35 + hash * 6.2831853) * 0.16;
  float flutter = sin(grassTime * 5.8 + hash * 43.7 + t * 2.6) * 0.048 * windParams.z;
  vec2 windLean = (windDir * (windParams.z * rollingWave * 0.26 + flutter) + vec2(-windDir.y, windDir.x) * (windParams.z * crossSwirl * 0.18)) * (1.0 - 0.74 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.46;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.24 + (1.0 - cutHeight) * 0.28 + dot(windLean, windLean) * 0.22) * t;

  vGrassWorld = wp.xyz;
  vGrassNormal = normalize(normalMatrix * normal);
  vGrassUv = uv;
  vGrassTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GRASS_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>

in vec3 vGrassWorld;
in vec3 vGrassNormal;
in vec2 vGrassUv;
in float vGrassTrample;
out vec4 outColor;

float gPatchWave(vec2 p) {
  float a = sin(p.x * 0.11 + cos(p.y * 0.09) * 1.4);
  float b = cos(p.y * 0.13 - sin(p.x * 0.08) * 1.3);
  return clamp((a + b) * 0.25 + 0.5, 0.0, 1.0);
}

void main() {
  float t = clamp(vGrassUv.y, 0.0, 1.0);
  float h = vGrassUv.x;
  float patchT = gPatchWave(vGrassWorld.xz);

  // Warm sunlit Deccan meadow palette: lifted emerald-olive roots -> vibrant meadow mid -> golden-ochre tips
  vec3 rootCol = mix(vec3(0.11, 0.25, 0.055), vec3(0.15, 0.31, 0.08), patchT);
  vec3 midEmerald = mix(vec3(0.13, 0.29, 0.055), vec3(0.18, 0.35, 0.065), fract(h * 5.71));
  vec3 goldenTip = mix(vec3(0.20, 0.38, 0.060), vec3(0.36, 0.41, 0.078), clamp(patchT * 0.72 + fract(h * 9.37) * 0.45, 0.0, 1.0));
  vec3 col = mix(rootCol, midEmerald, smoothstep(0.0, 0.52, t));
  col = mix(col, goldenTip, smoothstep(0.45, 1.0, t));

  // Wildflower petals (linear marigold saffron, crimson-coral hibiscus, sunlit jasmine cream)
  float isFlower = 0.0;
  if (h > 0.865 && t > 0.56) {
    float petal = smoothstep(0.56, 0.80, t);
    float pick = fract(h * 41.3);
    vec3 flowerCol = pick < 0.46
      ? vec3(0.86, 0.34, 0.012)
      : (pick < 0.78 ? vec3(0.78, 0.075, 0.032) : vec3(0.92, 0.82, 0.48));
    col = mix(col, flowerCol, petal);
    isFlower = petal;
  }

  vec3 N = normalize(gl_FrontFacing ? vGrassNormal : -vGrassNormal);
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDir);
  vec3 V = normalize(cameraPosition - vGrassWorld);

  float shadow = a3dSunShadowAuto(vGrassWorld, vec3(0.0, 1.0, 0.0));
  float ndotl = clamp(dot(N, L) * 0.42 + 0.58, 0.0, 1.0);
  float backlit = pow(max(dot(-L, V), 0.0), 3.2) * (0.28 + 0.72 * t) * (0.58 + 0.35 * isFlower);
  float rimSheen = pow(1.0 - max(dot(N, V), 0.0), 2.5) * t * 0.18;
  float ao = mix(0.58, 1.08, smoothstep(0.0, 0.78, t)) * mix(1.0, 0.76, vGrassTrample);

  // Polarized daylight: cool cerulean-emerald shade under trees, bright warm golden sun on open meadow
  vec3 coolSkyFill = skyColor * mix(0.46, 0.36, shadow);
  vec3 groundBounce = vec3(0.09, 0.14, 0.05);
  vec3 ambient = mix(groundBounce, coolSkyFill, smoothstep(0.0, 0.85, t));
  vec3 direct = sunColor * (1.28 * ndotl + backlit * 1.15) * shadow;
  vec3 lit = col * (ambient + direct) * ao + sunColor * vec3(0.55, 0.48, 0.18) * rimSheen * shadow;

  // Clean atmospheric aerial haze matching far valley mist (zero foreground milky wash)
  float dist = length(cameraPosition - vGrassWorld);
  float fogT = clamp((dist - 52.0) / 145.0, 0.0, 0.36);
  lit = mix(lit, fogColor, fogT);

  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct GrassVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) trample: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> GrassVertexOut {
  var wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let t = clamp(a_uv.y, 0.0, 1.0);
  let hash = a_uv.x;

  let delta = abs(wp.xz - aura.u_stateExtent.xy);
  let halfExt = aura.u_stateExtent.z * 0.5;
  var trample = vec2<f32>(0.0, 0.0);
  var cutHeight: f32 = 1.0;
  if (delta.x < halfExt && delta.y < halfExt && aura.u_stateExtent.w > 0.0) {
    let suv = fract(wp.xz * aura.u_stateExtent.w);
    let st = textureSampleLevel(u_grassStateTexture, u_grassStateSampler, suv, 0.0);
    trample = clamp((st.rg * 255.0 - vec2<f32>(128.0)) / 127.0, vec2<f32>(-1.0), vec2<f32>(1.0));
    cutHeight = st.b;
  }

  let trampleMag = min(length(trample), 1.0);
  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let gustPhase = dot(wp.xz, windDir) * aura.u_windParams.w - aura.u_grassTime * (1.75 + aura.u_windParams.z * 0.95);
  let rollingWave = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 1.93 + wp.x * 0.31 - wp.z * 0.19);
  let crossSwirl = cos(dot(wp.xz, vec2<f32>(-windDir.y, windDir.x)) * 0.22 - aura.u_grassTime * 1.35 + hash * 6.2831853) * 0.16;
  let flutter = sin(aura.u_grassTime * 5.8 + hash * 43.7 + t * 2.6) * 0.048 * aura.u_windParams.z;
  let windLean = (windDir * (aura.u_windParams.z * rollingWave * 0.26 + flutter) + vec2<f32>(-windDir.y, windDir.x) * (aura.u_windParams.z * crossSwirl * 0.18)) * (1.0 - 0.74 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.46;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.24 + (1.0 - cutHeight) * 0.28 + dot(windLean, windLean) * 0.22) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: GrassVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>

fn gPatchWave(p: vec2<f32>) -> f32 {
  let a = sin(p.x * 0.11 + cos(p.y * 0.09) * 1.4);
  let b = cos(p.y * 0.13 - sin(p.x * 0.08) * 1.3);
  return clamp((a + b) * 0.25 + 0.5, 0.0, 1.0);
}

@fragment
fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @builtin(front_facing) frontFacing: bool,
  @location(0) vGrassWorld: vec3<f32>,
  @location(1) vGrassNormal: vec3<f32>,
  @location(2) vGrassUv: vec2<f32>,
  @location(3) vGrassTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vGrassUv.y, 0.0, 1.0);
  let h = vGrassUv.x;
  let patchT = gPatchWave(vGrassWorld.xz);

  let rootCol = mix(vec3<f32>(0.11, 0.25, 0.055), vec3<f32>(0.15, 0.31, 0.08), patchT);
  let midEmerald = mix(vec3<f32>(0.13, 0.29, 0.055), vec3<f32>(0.18, 0.35, 0.065), fract(h * 5.71));
  let goldenTip = mix(vec3<f32>(0.20, 0.38, 0.060), vec3<f32>(0.36, 0.41, 0.078), clamp(patchT * 0.72 + fract(h * 9.37) * 0.45, 0.0, 1.0));
  var col = mix(rootCol, midEmerald, smoothstep(0.0, 0.52, t));
  col = mix(col, goldenTip, smoothstep(0.45, 1.0, t));

  var isFlower: f32 = 0.0;
  if (h > 0.865 && t > 0.56) {
    let petal = smoothstep(0.56, 0.80, t);
    let pick = fract(h * 41.3);
    let flowerCol = select(
      select(vec3<f32>(0.92, 0.82, 0.48), vec3<f32>(0.78, 0.075, 0.032), pick < 0.78),
      vec3<f32>(0.86, 0.34, 0.012),
      pick < 0.46
    );
    col = mix(col, flowerCol, petal);
    isFlower = petal;
  }

  let N = normalize(select(-vGrassNormal, vGrassNormal, frontFacing));
  let hasSceneSun = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(aura.u_sunDir, aura.u_a3dSunDirection, hasSceneSun));
  let V = normalize(aura.u_cameraPosition - vGrassWorld);

  let shadow = a3dSunShadowPx(vGrassWorld, vec3<f32>(0.0, 1.0, 0.0), L, fragPos.xy);
  let ndotl = clamp(dot(N, L) * 0.42 + 0.58, 0.0, 1.0);
  let backlit = pow(max(dot(-L, V), 0.0), 3.2) * (0.28 + 0.72 * t) * (0.58 + 0.35 * isFlower);
  let rimSheen = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.5) * t * 0.18;
  let ao = mix(0.58, 1.08, smoothstep(0.0, 0.78, t)) * mix(1.0, 0.76, vGrassTrample);

  let coolSkyFill = aura.u_skyColor * mix(0.46, 0.36, shadow);
  let groundBounce = vec3<f32>(0.09, 0.14, 0.05);
  let ambient = mix(groundBounce, coolSkyFill, smoothstep(0.0, 0.85, t));
  let direct = aura.u_sunColor * (1.28 * ndotl + backlit * 1.15) * shadow;
  var lit = col * (ambient + direct) * ao + aura.u_sunColor * vec3<f32>(0.55, 0.48, 0.18) * rimSheen * shadow;

  let dist = length(aura.u_cameraPosition - vGrassWorld);
  let fogT = clamp((dist - 52.0) / 145.0, 0.0, 0.36);
  lit = mix(lit, aura.u_fogColor, fogT);

  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`;

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export interface ValleyInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  update(app: AuraApp, heroX: number, heroZ: number, vx: number, vz: number, t: number): void;
}

type GroveSpecies = "oak" | "palm" | "pine";

interface CachedGroveTree {
  readonly trunk: AuraCustomGeometrySpec;
  readonly leaves: AuraCustomGeometrySpec;
  readonly barkMaterial: AuraMaterialSpec;
  readonly leafMaterial: AuraMaterialSpec;
}

const GROVE_CACHE = new Map<string, CachedGroveTree>();

function cachedTreeEntry(species: GroveSpecies, seed: number, age = 1.0): CachedGroveTree {
  const key = `${species}:${seed}:${age}`;
  let entry = GROVE_CACHE.get(key);
  if (!entry) {
    const built = world.tree({
      species,
      season: "summer",
      age,
      wind: true,
      seed,
      castShadow: true,
      materialOptions: {
        sunDirection: VALLEY_SUN_DIR,
        sunColor: [1.18, 0.98, 0.72],
        skyColor: [0.46, 0.74, 1.08],
        windDirection: [0.82, 0.57],
        windStrength: species === "palm" ? 0.42 : species === "pine" ? 0.24 : 0.32,
        translucency: species === "palm" ? 0.82 : species === "pine" ? 0.48 : 0.74,
        mossStrength: species === "palm" ? 0.28 : 0.58,
        barkGrooveDepth: species === "palm" ? 0.95 : 1.12,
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
    GROVE_CACHE.set(key, entry);
  }
  return entry;
}

function isSafeValleyGroveSpot(x: number, z: number): boolean {
  const rx = valleyRiverCenterX(z);
  if (Math.abs(x - rx) < valleyRiverHalfWidth(z) + 2.3) return false;
  if (Math.abs(x) < 4.2 && z > -26 && z < 43) return false;
  const keepClear: readonly (readonly [number, number, number])[] = [
    [VALLEY_LANDMARKS.spawn[0], VALLEY_LANDMARKS.spawn[2], 9.0],
    [VALLEY_LANDMARKS.hut[0], VALLEY_LANDMARKS.hut[2], 5.6],
    [VALLEY_LANDMARKS.heroBanyan[0], VALLEY_LANDMARKS.heroBanyan[2], 5.5],
    [VALLEY_LANDMARKS.sage[0], VALLEY_LANDMARKS.sage[2], 4.8],
    [VALLEY_LANDMARKS.peacockRock[0], VALLEY_LANDMARKS.peacockRock[2], 4.5],
    [VALLEY_LANDMARKS.homeShrine[0], VALLEY_LANDMARKS.homeShrine[2], 5.0],
    [VALLEY_LANDMARKS.meadowShrine[0], VALLEY_LANDMARKS.meadowShrine[2], 5.0],
    [VALLEY_LANDMARKS.shelfShrine[0], VALLEY_LANDMARKS.shelfShrine[2], 5.0],
    [VALLEY_LANDMARKS.fordCamp[0], VALLEY_LANDMARKS.fordCamp[2], 6.4],
    [VALLEY_LANDMARKS.meadowCamp[0], VALLEY_LANDMARKS.meadowCamp[2], 6.4],
    [VALLEY_LANDMARKS.highCamp[0], VALLEY_LANDMARKS.highCamp[2], 6.4],
    [VALLEY_LANDMARKS.thornGate[0], VALLEY_LANDMARKS.thornGate[2], 7.0],
    [VALLEY_LANDMARKS.fordCenter[0], VALLEY_LANDMARKS.fordCenter[2], 6.5]
  ];
  for (const [lx, lz, minR] of keepClear) {
    if (Math.hypot(x - lx, z - lz) < minR) return false;
  }
  for (const [tx, tz] of VALLEY_TREE_SPOTS) {
    if (Math.hypot(x - tx, z - tz) < 3.8) return false;
  }
  return true;
}

/**
 * Botanical multi-seed procedural oak, palm & highland pine/cypress groves framing the Deccan valley rim
 * and sunlit riverbanks using `world.tree`'s dual GLSL+WGSL alpha-cutout leaf spray & grooved bark shaders.
 */
export function buildValleyProceduralGroveNodes(): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const oakA = cachedTreeEntry("oak", 301, 1.08);
  const oakB = cachedTreeEntry("oak", 317, 0.96);
  const palmA = cachedTreeEntry("palm", 407, 1.04);
  const palmB = cachedTreeEntry("palm", 423, 0.94);
  const pineA = cachedTreeEntry("pine", 511, 1.18);

  const oakASpots: readonly (readonly [number, number, number])[] = [
    [-34, -30, 1.14],
    [-44, -10, 1.26],
    [-36, 15, 1.18],
    [-18, 45, 1.22],
    [38, 28, 1.24],
    [44, 4, 1.18],
    [40, -24, 1.14],
    [28, -38, 1.08]
  ];
  const oakBSpots: readonly (readonly [number, number, number])[] = [
    [-29, 36, 1.12],
    [-46, 22, 1.20],
    [18, 44, 1.18],
    [46, 16, 1.22],
    [34, -32, 1.10],
    [-26, -38, 1.08],
    [-6, 46, 1.16]
  ];
  const palmASpots: readonly (readonly [number, number, number])[] = [
    [24.5, -24, 0.98],
    [27.2, -4, 1.06],
    [26.2, 12, 1.00],
    [29.0, 22, 1.08],
    [4.8, 25, 0.94],
    [21.8, -34, 1.00]
  ];
  const palmBSpots: readonly (readonly [number, number, number])[] = [
    [4.6, -3.5, 0.92],
    [6.4, 19.5, 0.98],
    [27.5, -18, 0.96],
    [28.5, 3.5, 1.04],
    [-22.0, -35.5, 0.98],
    [19.5, 36.5, 1.02]
  ];
  // Tall slender cypress/pine silhouettes crowning the high sandstone valley rim & waterfall ridges
  const pineSpots: readonly (readonly [number, number, number])[] = [
    [-38, 42, 1.28],
    [-26, 49, 1.36],
    [-11, 51, 1.32],
    [8, 52, 1.30],
    [29, 44, 1.34],
    [42, 36, 1.28],
    [-48, 2, 1.26],
    [-46, -24, 1.24],
    [48, -12, 1.26]
  ];

  const toTransforms = (spots: readonly (readonly [number, number, number])[], salt: number): AuraTransformSpec[] =>
    spots
      .filter(([x, z]) => isSafeValleyGroveSpot(x, z))
      .map(([x, z, sc], i) => ({
        position: [x, valleyHeight(x, z) - 0.22, z] as const,
        rotation: [0, hashDet(i * 13 + salt) * Math.PI * 2, 0] as const,
        scale: [sc, sc, sc] as const
      }));

  const emit = (name: string, tree: CachedGroveTree, spots: readonly (readonly [number, number, number])[], salt: number): AuraNodeBuilder<AuraSceneNode>[] => {
    const tf = toTransforms(spots, salt);
    if (tf.length === 0) return [];
    return [
      instances.custom(tree.trunk, {
        name: `${name}-trunk`,
        transforms: tf,
        material: tree.barkMaterial,
        castShadow: true,
        receiveShadow: true
      }),
      instances.custom(tree.leaves, {
        name: `${name}-leaves`,
        transforms: tf,
        material: tree.leafMaterial,
        castShadow: true,
        receiveShadow: true
      })
    ];
  };

  return [
    ...emit("valley-proc-oaks", oakA, oakASpots, 11),
    ...emit("valley-proc-oaks-b", oakB, oakBSpots, 23),
    ...emit("valley-proc-palms", palmA, palmASpots, 29),
    ...emit("valley-proc-palms-b", palmB, palmBSpots, 41),
    ...emit("valley-proc-pines", pineA, pineSpots, 59)
  ];
}

/**
 * Interactive 10,000-blade shadowed GPU meadow grass (`world.interactiveGrass`, 1 draw call)
 * stamped live by Rama's footsteps with clumped tufts, wildflowers, PCSS shadows, and golden backlit SSS.
 */
export function createValleyInteractiveGrass(): ValleyInteractiveGrassRuntime {
  const count = 10000;
  const radius = 22;
  const grass = world.interactiveGrass({
    id: "ramayan-valley-grass",
    count,
    radius,
    bladeHeight: [0.18, 0.52],
    wind: 0.58,
    wildflowers: true,
    interactive: true,
    heightAt: valleyHeight
  });

  const [kx, , kz] = VALLEY_LANDMARKS.spawn;
  const [hx, , hz] = VALLEY_LANDMARKS.hut;
  const [sgx, , sgz] = VALLEY_LANDMARKS.sage;
  const [prx, , prz] = VALLEY_LANDMARKS.peacockRock;

  // 5 verts, 3 tris per curved grass blade -> 1 GPU draw call for all 10,000 blades.
  const positions = new Float32Array(count * 5 * 3);
  const normals = new Float32Array(count * 5 * 3);
  const uvs = new Float32Array(count * 5 * 2);
  const indices = new Uint32Array(count * 9);

  let placed = 0;
  let clumpAttempt = 0;
  while (placed < count && clumpAttempt < count * 5) {
    const cIdx = clumpAttempt++;
    // Bias density slightly closer to the opening meadow & mid-valley while covering out to 44 m
    const r = Math.pow(hashDet(cIdx * 3 + 1), 0.58) * 40.0 + 4.0;
    const a = hashDet(cIdx * 3 + 2) * Math.PI * 2;
    const baseX = -1.5 + Math.cos(a) * r;
    const baseZ = -10.5 + Math.sin(a) * r;

    const rx = valleyRiverCenterX(baseZ);
    if (Math.abs(baseX - rx) < valleyRiverHalfWidth(baseZ) + 1.55 && !isOnValleyFord(baseX, baseZ)) continue;
    // Keep sandy Kolam courtyard, opening earthen clearing, main north path, and ford road 100% grass-free
    if (Math.hypot(baseX - kx, baseZ - kz) < 7.2) continue;
    if (Math.hypot(baseX + 2.2, baseZ + 23.8) < 8.4) continue;
    if (Math.hypot(baseX - hx, baseZ - hz) < 4.2) continue;
    if (Math.hypot(baseX - sgx, baseZ - sgz) < 2.6) continue;
    if (Math.hypot(baseX - prx, baseZ - prz) < 2.0) continue;
    if (Math.abs(baseX) < 3.4 && baseZ > -28 && baseZ < 40) continue;
    if (Math.abs(baseZ + 12) < 3.4 && baseX > -2 && baseX < 29) continue;

    const baseGy = valleyHeight(baseX, baseZ);
    if (baseGy > 4.2) continue;

    // Emit a natural 3-to-5 blade meadow tuft around each valid anchor
    const clumpBlades = 3 + Math.floor(hashDet(cIdx * 17 + 9) * 3);
    for (let b = 0; b < clumpBlades && placed < count; b++) {
      const idx = cIdx * 7 + b * 19;
      const spreadR = 0.04 + hashDet(idx + 1) * 0.24;
      const spreadA = hashDet(idx + 2) * Math.PI * 2;
      const cx = baseX + Math.cos(spreadA) * spreadR;
      const cz = baseZ + Math.sin(spreadA) * spreadR;
      const gy = valleyHeight(cx, cz);

      const yaw = hashDet(idx * 5 + 3) * Math.PI * 2;
      const hHash = hashDet(idx * 7 + 4);
      const height = 0.19 + hHash * 0.33;
      const halfW = 0.028 + hashDet(idx * 11 + 5) * 0.020;
      const curve = 0.06 + hashDet(idx * 13 + 6) * 0.11;
      const rightX = Math.cos(yaw);
      const rightZ = Math.sin(yaw);
      const leanX = -rightZ * curve;
      const leanZ = rightX * curve;

      // Tilted upward-biased blade normal so blades catch overhead sky + directional grazing sunlight smoothly
      const nLen = Math.hypot(-rightZ * 0.72, 0.78, rightX * 0.72) || 1;
      const nx = (-rightZ * 0.72) / nLen;
      const ny = 0.78 / nLen;
      const nz = (rightX * 0.72) / nLen;

      const vBase = placed * 5;
      const pOff = vBase * 3;
      const uOff = vBase * 2;
      const iOff = placed * 9;

      // 0: root-left, 1: root-right, 2: mid-left, 3: mid-right, 4: curved tip
      positions[pOff] = cx - rightX * halfW;
      positions[pOff + 1] = gy - 0.025;
      positions[pOff + 2] = cz - rightZ * halfW;

      positions[pOff + 3] = cx + rightX * halfW;
      positions[pOff + 4] = gy - 0.025;
      positions[pOff + 5] = cz + rightZ * halfW;

      positions[pOff + 6] = cx - rightX * (halfW * 0.56) + leanX * 0.36;
      positions[pOff + 7] = gy + height * 0.54;
      positions[pOff + 8] = cz - rightZ * (halfW * 0.56) + leanZ * 0.36;

      positions[pOff + 9] = cx + rightX * (halfW * 0.56) + leanX * 0.36;
      positions[pOff + 10] = gy + height * 0.54;
      positions[pOff + 11] = cz + rightZ * (halfW * 0.56) + leanZ * 0.36;

      positions[pOff + 12] = cx + leanX;
      positions[pOff + 13] = gy + height;
      positions[pOff + 14] = cz + leanZ;

      for (let k = 0; k < 5; k++) {
        normals[pOff + k * 3] = nx;
        normals[pOff + k * 3 + 1] = ny;
        normals[pOff + k * 3 + 2] = nz;
      }

      uvs[uOff] = hHash; uvs[uOff + 1] = 0;
      uvs[uOff + 2] = hHash; uvs[uOff + 3] = 0;
      uvs[uOff + 4] = hHash; uvs[uOff + 5] = 0.54;
      uvs[uOff + 6] = hHash; uvs[uOff + 7] = 0.54;
      uvs[uOff + 8] = hHash; uvs[uOff + 9] = 1.0;

      indices[iOff] = vBase; indices[iOff + 1] = vBase + 1; indices[iOff + 2] = vBase + 2;
      indices[iOff + 3] = vBase + 1; indices[iOff + 4] = vBase + 3; indices[iOff + 5] = vBase + 2;
      indices[iOff + 6] = vBase + 2; indices[iOff + 7] = vBase + 3; indices[iOff + 8] = vBase + 4;
      placed++;
    }
  }

  const bladeSpec = geometry.define({
    positions: placed === count ? positions : positions.subarray(0, placed * 15),
    normals: placed === count ? normals : normals.subarray(0, placed * 15),
    uvs: placed === count ? uvs : uvs.subarray(0, placed * 10),
    indices: placed === count ? indices : indices.subarray(0, placed * 9)
  });

  const stateTex = texture.data({
    data: grass.handle.state.data,
    width: grass.handle.state.resolution,
    height: grass.handle.state.resolution,
    colorSpace: "linear"
  });
  stateTex.wrapS = "repeat";
  stateTex.wrapT = "repeat";
  stateTex.minFilter = "linear";
  stateTex.magFilter = "linear";

  const nodeId = "valley-interactive-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: true,
      material: material.custom({
        glsl: { vertex: GRASS_VERTEX_GLSL, fragment: GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: GRASS_VERTEX_WGSL, fragment: GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [0.82, 0.57, 0.58, 0.14] },
          grassTime: { type: "f32", value: 0 },
          sunDir: { type: "vec3", value: [...VALLEY_SUN_DIR] },
          sunColor: { type: "color3", value: [1.18, 0.96, 0.68] },
          skyColor: { type: "color3", value: [0.34, 0.58, 0.96] },
          fogColor: { type: "color3", value: [0.36, 0.53, 0.78] }
        },
        receiveShadow: true,
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  let lastT = -1;
  return {
    nodeId,
    node,
    grass,
    update(app, heroX, heroZ, vx, vz, t) {
      const dt = lastT < 0 ? 1 / 60 : Math.max(0, Math.min(0.1, t - lastT));
      lastT = t;
      const speed = Math.hypot(vx, vz);
      if (speed > 0.2) {
        grass.stamp(heroX, heroZ, 0.95, vx / speed, vz / speed, Math.min(1, 0.45 + speed * 0.12));
      } else {
        grass.stamp(heroX, heroZ, 0.62, 0, 0, 0.35);
      }
      grass.step(dt, [heroX, heroZ]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      const handle = app.nodes.get(nodeId);
      handle?.setUniform?.("grassTime", t);
      handle?.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
    }
  };
}

/* ========================================================================== */
/* Aura3D 6.4.2 Living Worlds Ecosystem for Ramayan Sunlit Valley             */
/* (`world.flock`, `world.fireflies`, `world.flowerMeadow`, `world.leaves`)   */
/* ========================================================================== */

export interface ValleyLivingWorldsRuntime {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  update(app: AuraApp, t: number): void;
}

const CRANE_COUNT = 24;
const FIREFLY_COUNT = 64;
const PETAL_COUNT = 64;
const LOTUS_MEADOW_COUNT = 360;

export function createValleyLivingWorlds(): ValleyLivingWorldsRuntime {
  // 1. Soaring river cranes / sacred valley birds (`world.flock`)
  const cranes = world.flock({
    id: "ramayan-river-cranes",
    preset: "birds",
    count: CRANE_COUNT,
    bounds: { min: [-28, 9.5, -34], max: [32, 21.0, 34] },
    species: 2,
    wingFlapSpeed: 5.4,
    minSpeed: 4.5,
    maxSpeed: 8.6,
    seed: 64101
  });
  const craneMesh = cranes.handle.mesh;
  const craneGeo = geometry.define({
    positions: craneMesh.positions,
    normals: craneMesh.normals,
    uvs: craneMesh.uvs,
    indices: Array.from(craneMesh.indices)
  });
  const craneTf: AuraTransformSpec[] = new Array(CRANE_COUNT);
  const fillCranes = (): AuraTransformSpec[] => {
    const sys = cranes.system;
    for (let i = 0; i < sys.count; i += 1) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      const phase = sys.wingPhases[i] ?? 0;
      const sc = 0.92 + (i % 4) * 0.12;
      craneTf[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
        rotation: [-Math.atan2(vy, horiz) * 0.6, Math.atan2(vx, vz), Math.sin(phase * 0.5) * 0.15],
        scale: [sc, sc * (0.72 + 0.34 * Math.sin(phase)), sc]
      };
    }
    return craneTf;
  };
  const craneColors = Array.from({ length: CRANE_COUNT }, (_, i) =>
    i % 3 === 0 ? "#fffaf0" : i % 3 === 1 ? "#f4ecd8" : "#e8dcc4"
  );
  const cranesNode = instances
    .custom(craneGeo, {
      name: "ramayan-river-cranes",
      material: material.pbr({ name: "river crane plumage", color: "#ffffff", roughness: 0.72, metalness: 0 }),
      transforms: fillCranes(),
      colors: craneColors,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "ramayan-river-cranes" });

  // 2. Sacred twilight fireflies near shrines & riverbanks (`world.fireflies`)
  const fireflies = world.fireflies({
    id: "ramayan-sacred-fireflies",
    count: FIREFLY_COUNT,
    color: "#ffd966",
    syncPulse: 1.9,
    area: [34, 3.4, 46],
    baseFrequency: 2.1,
    frequencySpread: 0.35,
    pulseSharpness: 2.4,
    seed: 64102
  });
  const fireflyTf: AuraTransformSpec[] = new Array(FIREFLY_COUNT);
  const fillFireflies = (): AuraTransformSpec[] => {
    const f = fireflies.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const wx = f.positions[i3]! + 6.0;
      const wz = f.positions[i3 + 2]! - 8.0;
      const ground = Math.max(-0.55, valleyHeight(wx, wz));
      const wy = ground + 0.55 + f.positions[i3 + 1]!;
      const pulse = 0.35 + 0.95 * (f.intensities[i] ?? 0.5);
      const sz = (f.sizes[i] ?? 0.09) * 0.65 * pulse;
      fireflyTf[i] = {
        position: [wx, wy, wz],
        scale: [sz, sz, sz]
      };
    }
    return fireflyTf;
  };
  const firefliesNode = instances
    .sphere({
      name: "ramayan-sacred-fireflies",
      size: [1, 1, 1],
      material: material.emissive({
        name: "sacred twilight firefly",
        color: "#fff0b3",
        emissive: "#ffbe3b",
        emissiveIntensity: 2.6
      }),
      transforms: fillFireflies(),
      params: { widthSegments: 6, heightSegments: 4 },
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "ramayan-sacred-fireflies" });

  // 3. Blooming riverside lotus & sacred valley wildflowers (`world.flowerMeadow`)
  const meadow = world.flowerMeadow({
    id: "ramayan-lotus-meadow",
    budget: 1024,
    species: 5,
    worldExtent: 64,
    originX: 4,
    originZ: -6,
    windStrength: 0.45,
    seed: 64103,
    heightAt: valleyHeight
  });
  const lotusTf: AuraTransformSpec[] = [];
  const lotusColors: string[] = [];
  const sacredPalette = ["#ff9f1c", "#ff5d8f", "#ffd166", "#fff4d6", "#ff758f"] as const;
  const [kx, , kz] = VALLEY_LANDMARKS.spawn;
  const [hx, , hz] = VALLEY_LANDMARKS.hut;
  for (let tx = 0; tx < 32 && lotusTf.length < LOTUS_MEADOW_COUNT; tx += 1) {
    for (let tz = 0; tz < 32 && lotusTf.length < LOTUS_MEADOW_COUNT; tz += 2) {
      const sample = meadow.handle.sampleFlower(tx, tz, 0, 0);
      const x = sample.worldX;
      const z = sample.worldZ;
      if (Math.hypot(x - kx, z - kz) < 6.8) continue;
      if (Math.hypot(x - hx, z - hz) < 4.5) continue;
      if (Math.abs(x) < 3.0 && z > -26 && z < 38) continue;
      const rx = valleyRiverCenterX(z);
      const rw = valleyRiverHalfWidth(z);
      const riverDist = Math.abs(x - rx);
      const isWaterLotus = riverDist < rw - 0.5 && riverDist > rw * 0.35 && !isOnValleyFord(x, z);
      const isBankWildflower = riverDist >= rw + 0.6 && riverDist < rw + 14.0 && sample.worldY < 3.2;
      if (!isWaterLotus && !isBankWildflower) continue;
      const y = isWaterLotus ? -0.64 : sample.worldY + 0.08;
      const sc = isWaterLotus ? 0.16 + (sample.speciesIndex % 3) * 0.03 : Math.max(0.08, Math.min(0.16, sample.height * 0.25));
      lotusTf.push({
        position: [x, y, z],
        rotation: [0, sample.yawRad, 0],
        scale: [sc * 1.35, sc * 0.68, sc * 1.35]
      });
      lotusColors.push(isWaterLotus ? (lotusTf.length % 2 === 0 ? "#ff8fb8" : "#fff2f6") : sacredPalette[sample.speciesIndex % sacredPalette.length]!);
    }
  }
  const meadowNode = instances.sphere({
    name: "ramayan-lotus-wildflowers",
    size: [1, 1, 1],
    material: material.pbr({ name: "sacred lotus & marigold petals", color: "#ffffff", roughness: 0.66, metalness: 0 }),
    transforms: lotusTf,
    colors: lotusColors,
    params: { widthSegments: 7, heightSegments: 5 },
    castShadow: false,
    receiveShadow: true
  });

  // 4. Drifting golden & blossom petals (`world.leaves`)
  const leaves = world.leaves({
    id: "ramayan-blossom-petals",
    preset: "sakura",
    count: PETAL_COUNT,
    windTurbulence: 0.85,
    swirlRadius: 24,
    height: 10.5,
    windDirection: [0.82, -0.08, 0.56],
    seed: 64104
  });
  const petalTf: AuraTransformSpec[] = new Array(PETAL_COUNT);
  const fillPetals = (): AuraTransformSpec[] => {
    const f = leaves.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const sz = (f.sizes[i] ?? 0.09) * 1.35;
      petalTf[i] = {
        position: [f.positions[i3]! - 2.0, f.positions[i3 + 1]! + 0.65, f.positions[i3 + 2]! - 14.0],
        rotation: [f.rotations[i3]!, f.rotations[i3 + 1]!, f.rotations[i3 + 2]!],
        scale: [sz * 1.4, sz * 0.22, sz]
      };
    }
    return petalTf;
  };
  const petalColors = Array.from({ length: PETAL_COUNT }, (_, i) =>
    i % 3 === 0 ? "#ffd166" : i % 3 === 1 ? "#ffb3c6" : "#ffe699"
  );
  const leavesNode = instances
    .box({
      name: "ramayan-blossom-petals",
      size: [1, 1, 1],
      material: material.pbr({ name: "drifting golden blossom petals", color: "#ffffff", roughness: 0.58, metalness: 0 }),
      transforms: fillPetals(),
      colors: petalColors,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "ramayan-blossom-petals" });

  let lastT = -1;
  return {
    nodes: [cranesNode, firefliesNode, meadowNode, leavesNode],
    update(app, t) {
      const dt = lastT < 0 ? 1 / 60 : Math.max(0, Math.min(0.05, t - lastT));
      lastT = t;
      if (dt <= 0) return;
      cranes.step(dt);
      fireflies.step(dt);
      leaves.step(dt);
      app.nodes.get("ramayan-river-cranes")?.setInstances(fillCranes());
      app.nodes.get("ramayan-sacred-fireflies")?.setInstances(fillFireflies());
      app.nodes.get("ramayan-blossom-petals")?.setInstances(fillPetals());
    }
  };
}
