/**
 * Pip's Big Leap 6.4.2 Flagship Storybook Meadow & Living-World System:
 * - Lush 22,000-blade curved swaying wildflower meadow grass (`world.interactiveGrass`, 1 GPU draw call)
 *   with organic 4-blade clumped tufts, priority foreground-island density, emerald-to-gold sunlit gradient,
 *   storybook daisy/clover/cornflower blossoms, golden backlit SSS, and real PCSS sun shadows on both
 *   WebGL2 (GLSL ES 3.00) and WebGPU (WGSL).
 * - Rich sunlit mossy island ground shader (`meadowMossGroundMaterial`, paired GLSL + WGSL) replacing flat
 *   tan-plastic grass slabs with velvety multi-octave moss, clover dappling, soil micro-flecks & PCSS shadows.
 * - Fluttering golden & blue storybook butterflies (`createMeadowButterfliesNode`, paired GLSL + WGSL, 1 draw)
 *   with GPU-articulated wing hinges, Lissajous flight arcs, and iridescent morpho/honey-gold wings.
 * - Drifting sunlit pollen motes (`createMeadowPollenMotesNode`, paired GLSL + WGSL, 1 draw) floating on sunbeams.
 * - Additive procedural painted cumulus sky dome (`sky.stylised({ hour: 15.5, weather: "fair", coverage: 0.42 })`).
 */
import {
  geometry,
  material,
  sky,
  texture,
  world,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraSceneNode
} from "@aura3d/engine";
import type { WorldId, WorldSpec } from "./types.js";

const PBL_GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vPblWorld;
out vec3 vPblNormal;
out vec2 vPblUv;
out float vPblTrample;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float t = clamp(uv.y, 0.0, 1.0);
  float hash = uv.x;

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
  vec2 windPerp = vec2(-windDir.y, windDir.x);
  float gustPhase = dot(wp.xz, windDir) * windParams.w - grassTime * (1.85 + windParams.z * 0.95);
  float rollingWave = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 1.97 + wp.x * 0.38 - wp.z * 0.27);
  float crossSwirl = cos(dot(wp.xz, windPerp) * 0.26 - grassTime * 1.4 + hash * 6.2831853) * 0.16;
  float flutter = sin(grassTime * 5.6 + hash * 47.3 + t * 2.8) * 0.052 * windParams.z;
  vec2 windLean = (windDir * (windParams.z * rollingWave * 0.29 + flutter) + windPerp * (windParams.z * crossSwirl * 0.20)) * (1.0 - 0.76 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.44;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.22 + (1.0 - cutHeight) * 0.24 + dot(windLean, windLean) * 0.20) * t;

  vPblWorld = wp.xyz;
  vPblNormal = normalize(normalMatrix * normal);
  vPblUv = uv;
  vPblTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const PBL_GRASS_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>

in vec3 vPblWorld;
in vec3 vPblNormal;
in vec2 vPblUv;
in float vPblTrample;
out vec4 outColor;

float pblPatchWave(vec2 p) {
  float a = sin(p.x * 0.24 + cos(p.y * 0.21) * 1.35);
  float b = cos(p.y * 0.27 - sin(p.x * 0.19) * 1.25);
  float c = sin((p.x + p.y) * 0.42 + 1.1) * 0.45;
  return clamp((a + b + c) * 0.22 + 0.5, 0.0, 1.0);
}

void main() {
  float t = clamp(vPblUv.y, 0.0, 1.0);
  float h = vPblUv.x;
  float patchT = pblPatchWave(vPblWorld.xz);

  // Lush storybook emerald-to-sunlit-gold gradient (zero flat olive-tan plastic)
  vec3 rootCol = mix(vec3(0.055, 0.20, 0.048), vec3(0.095, 0.27, 0.068), patchT);
  vec3 midEmerald = mix(vec3(0.11, 0.40, 0.085), vec3(0.19, 0.50, 0.11), fract(h * 6.37));
  vec3 goldenTip = mix(vec3(0.28, 0.58, 0.11), vec3(0.56, 0.64, 0.13), clamp(patchT * 0.68 + fract(h * 11.73) * 0.42, 0.0, 1.0));
  vec3 col = mix(rootCol, midEmerald, smoothstep(0.0, 0.48, t));
  col = mix(col, goldenTip, smoothstep(0.42, 1.0, t));

  // Storybook wildflower blossoms (chamomile cream, clover rose-pink, cornflower blue, lavender — sun-seed gold reserved!)
  float isFlower = 0.0;
  if (h > 0.855 && t > 0.58) {
    float petal = smoothstep(0.58, 0.82, t);
    float pick = fract(h * 47.3);
    vec3 flowerCol = pick < 0.34
      ? mix(vec3(0.98, 0.96, 0.88), vec3(0.94, 0.72, 0.18), smoothstep(0.74, 0.92, t) * 0.35)
      : (pick < 0.62
        ? vec3(0.94, 0.36, 0.52)
        : (pick < 0.84 ? vec3(0.36, 0.64, 0.98) : vec3(0.74, 0.52, 0.96)));
    col = mix(col, flowerCol, petal);
    isFlower = petal;
  }

  vec3 N = normalize(gl_FrontFacing ? vPblNormal : -vPblNormal);
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDir);
  vec3 V = normalize(cameraPosition - vPblWorld);

  float shadow = a3dSunShadowAuto(vPblWorld, vec3(0.0, 1.0, 0.0));
  float ndotl = clamp(dot(N, L) * 0.45 + 0.55, 0.0, 1.0);
  // Warm golden backlit subsurface translucency through thin blades & flower petals
  float sssView = pow(max(dot(-L, V), 0.0), 2.8);
  float sssSky = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 2.2) * 0.28;
  float backlit = (sssView * 0.95 + sssSky) * (0.25 + 0.75 * t) * (0.72 + 0.45 * isFlower);
  float ao = mix(0.44, 1.08, smoothstep(0.0, 0.76, t)) * mix(1.0, 0.74, vPblTrample);

  vec3 coolSkyFill = skyColor * mix(0.50, 0.38, shadow);
  vec3 mossBounce = vec3(0.08, 0.16, 0.05);
  vec3 ambient = mix(mossBounce, coolSkyFill, smoothstep(0.0, 0.82, t));
  vec3 direct = sunColor * (1.12 * ndotl + backlit * 1.05) * mix(0.38, 1.0, shadow);
  vec3 goldenRim = sunColor * vec3(0.65, 0.58, 0.20) * sssSky * t * shadow;
  vec3 lit = col * (ambient + direct) * ao + goldenRim;
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const PBL_GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct PblGrassOut {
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
) -> PblGrassOut {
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
  let windPerp = vec2<f32>(-windDir.y, windDir.x);
  let gustPhase = dot(wp.xz, windDir) * aura.u_windParams.w - aura.u_grassTime * (1.85 + aura.u_windParams.z * 0.95);
  let rollingWave = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 1.97 + wp.x * 0.38 - wp.z * 0.27);
  let crossSwirl = cos(dot(wp.xz, windPerp) * 0.26 - aura.u_grassTime * 1.4 + hash * 6.2831853) * 0.16;
  let flutter = sin(aura.u_grassTime * 5.6 + hash * 47.3 + t * 2.8) * 0.052 * aura.u_windParams.z;
  let windLean = (windDir * (aura.u_windParams.z * rollingWave * 0.29 + flutter) + windPerp * (aura.u_windParams.z * crossSwirl * 0.20)) * (1.0 - 0.76 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.44;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.22 + (1.0 - cutHeight) * 0.24 + dot(windLean, windLean) * 0.20) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: PblGrassOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const PBL_GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>

fn pblPatchWave(p: vec2<f32>) -> f32 {
  let a = sin(p.x * 0.24 + cos(p.y * 0.21) * 1.35);
  let b = cos(p.y * 0.27 - sin(p.x * 0.19) * 1.25);
  let c = sin((p.x + p.y) * 0.42 + 1.1) * 0.45;
  return clamp((a + b + c) * 0.22 + 0.5, 0.0, 1.0);
}

@fragment
fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @builtin(front_facing) frontFacing: bool,
  @location(0) vPblWorld: vec3<f32>,
  @location(1) vPblNormal: vec3<f32>,
  @location(2) vPblUv: vec2<f32>,
  @location(3) vPblTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vPblUv.y, 0.0, 1.0);
  let h = vPblUv.x;
  let patchT = pblPatchWave(vPblWorld.xz);

  let rootCol = mix(vec3<f32>(0.055, 0.20, 0.048), vec3<f32>(0.095, 0.27, 0.068), patchT);
  let midEmerald = mix(vec3<f32>(0.11, 0.40, 0.085), vec3<f32>(0.19, 0.50, 0.11), fract(h * 6.37));
  let goldenTip = mix(vec3<f32>(0.28, 0.58, 0.11), vec3<f32>(0.56, 0.64, 0.13), clamp(patchT * 0.68 + fract(h * 11.73) * 0.42, 0.0, 1.0));
  var col = mix(rootCol, midEmerald, smoothstep(0.0, 0.48, t));
  col = mix(col, goldenTip, smoothstep(0.42, 1.0, t));

  var isFlower: f32 = 0.0;
  if (h > 0.855 && t > 0.58) {
    let petal = smoothstep(0.58, 0.82, t);
    let pick = fract(h * 47.3);
    let daisyCol = mix(vec3<f32>(0.98, 0.96, 0.88), vec3<f32>(0.94, 0.72, 0.18), smoothstep(0.74, 0.92, t) * 0.35);
    let blueOrLav = select(vec3<f32>(0.74, 0.52, 0.96), vec3<f32>(0.36, 0.64, 0.98), pick < 0.84);
    let roseOrCool = select(blueOrLav, vec3<f32>(0.94, 0.36, 0.52), pick < 0.62);
    let flowerCol = select(roseOrCool, daisyCol, pick < 0.34);
    col = mix(col, flowerCol, petal);
    isFlower = petal;
  }

  let N = normalize(select(-vPblNormal, vPblNormal, frontFacing));
  let hasSceneSun = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(aura.u_sunDir, aura.u_a3dSunDirection, hasSceneSun));
  let V = normalize(aura.u_cameraPosition - vPblWorld);

  let shadow = a3dSunShadowPx(vPblWorld, vec3<f32>(0.0, 1.0, 0.0), L, fragPos.xy);
  let ndotl = clamp(dot(N, L) * 0.45 + 0.55, 0.0, 1.0);
  let sssView = pow(max(dot(-L, V), 0.0), 2.8);
  let sssSky = pow(max(1.0 - abs(dot(N, V)), 0.0), 2.2) * 0.28;
  let backlit = (sssView * 0.95 + sssSky) * (0.25 + 0.75 * t) * (0.72 + 0.45 * isFlower);
  let ao = mix(0.44, 1.08, smoothstep(0.0, 0.76, t)) * mix(1.0, 0.74, vPblTrample);

  let coolSkyFill = aura.u_skyColor * mix(0.50, 0.38, shadow);
  let mossBounce = vec3<f32>(0.08, 0.16, 0.05);
  let ambient = mix(mossBounce, coolSkyFill, smoothstep(0.0, 0.82, t));
  let direct = aura.u_sunColor * (1.12 * ndotl + backlit * 1.05) * mix(0.38, 1.0, shadow);
  let goldenRim = aura.u_sunColor * vec3<f32>(0.65, 0.58, 0.20) * sssSky * t * shadow;
  let lit = col * (ambient + direct) * ao + goldenRim;
  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`;

// ---------------------------------------------------------------- Rich Sunlit Mossy Island Ground (GLSL + WGSL)

const MOSS_GROUND_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vMossWorld;
out vec3 vMossNormal;
out vec2 vMossUv;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vMossWorld = wp.xyz;
  vMossNormal = normalize(normalMatrix * normal);
  vMossUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const MOSS_GROUND_INST_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vMossWorld;
out vec3 vMossNormal;
out vec2 vMossUv;
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vMossWorld = wp.xyz;
  vMossNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vMossUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const MOSS_GROUND_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
#include <a3d_ssr>

in vec3 vMossWorld;
in vec3 vMossNormal;
in vec2 vMossUv;
out vec4 outColor;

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
  float a = 0.52;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * mNoise(p);
    p = rot * p * 2.08 + vec2(13.7, 7.3);
    a *= 0.48;
  }
  return v;
}

void main() {
  vec2 xz = vMossWorld.xz;
  float macro = mFbm(xz * 0.34);
  float clover = mFbm(xz * 1.65 + vec2(macro * 1.4, -macro * 1.1));
  float velvet = mNoise(xz * 7.8) * 0.65 + mNoise(xz * 18.5) * 0.35;

  // Sunlit velvety moss & clover island floor — rich deep emerald hollows, warm sunlit moss cushions, tiny humus flecks
  vec3 deepMoss = vec3(0.048, 0.165, 0.042);
  vec3 lushClover = vec3(0.115, 0.325, 0.068);
  vec3 sunlitMoss = vec3(0.245, 0.445, 0.088);
  vec3 richHumus = vec3(0.125, 0.092, 0.048);

  vec3 turf = mix(deepMoss, lushClover, smoothstep(0.24, 0.72, macro));
  turf = mix(turf, sunlitMoss, smoothstep(0.45, 0.82, clover) * 0.68);
  float soilFlecks = smoothstep(0.76, 0.92, velvet) * (1.0 - smoothstep(0.35, 0.75, macro));
  turf = mix(turf, richHumus, soilFlecks * 0.32);

  // Subtle scattered wildflower clover micro-dots woven into the mossy carpet
  float dotSeed = mHash(floor(xz * 4.8));
  float dotMask = smoothstep(0.94, 0.99, dotSeed) * (1.0 - smoothstep(0.14, 0.38, length(fract(xz * 4.8) - 0.5)));
  vec3 petalTint = fract(dotSeed * 37.1) < 0.55 ? vec3(0.92, 0.88, 0.72) : vec3(0.86, 0.40, 0.50);
  turf = mix(turf, petalTint, dotMask * 0.55);

  vec3 N = normalize(vMossNormal);
  // Subtle micro-bumped mossy cushion normal perturbation
  float hX = mNoise((xz + vec2(0.06, 0.0)) * 3.6) - mNoise((xz - vec2(0.06, 0.0)) * 3.6);
  float hZ = mNoise((xz + vec2(0.0, 0.06)) * 3.6) - mNoise((xz - vec2(0.0, 0.06)) * 3.6);
  N = normalize(N + vec3(-hX, 0.0, -hZ) * 0.42);

  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDir);
  vec3 V = normalize(cameraPosition - vMossWorld);
  float shadow = a3dSunShadowAuto(vMossWorld, N);

  // Soft dark moss edge bevel where slab slopes toward the earthen island wall
  float topMask = smoothstep(0.32, 0.88, max(N.y, 0.0));
  vec3 rimEarth = mix(vec3(0.11, 0.085, 0.045), deepMoss * 0.82, 0.52);
  vec3 baseCol = mix(rimEarth, turf, topMask);

  float ndl = max(dot(N, L), 0.0);
  float velvetRim = pow(1.0 - max(dot(N, V), 0.0), 2.6) * topMask * 0.22;
  vec3 coolSky = skyColor * mix(0.46, 0.34, shadow);
  vec3 sunDirect = sunColor * (0.34 + 0.92 * ndl) * mix(0.35, 1.0, shadow);
  vec3 lit = baseCol * (coolSky + sunDirect) + sunlitMoss * velvetRim * sunColor;

  a3dWriteSsrMaterial(N, vMossWorld, 0.90);
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const MOSS_GROUND_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct MossOut {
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
) -> MossOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: MossOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const MOSS_GROUND_INST_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct MossOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};
@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> MossOut {
  let instM = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let wp = aura.u_modelMatrix * instM * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  let wn = (aura.u_modelMatrix * instM * vec4<f32>(a_normal, 0.0)).xyz;
  var out: MossOut;
  out.world = wp.xyz;
  out.normal = normalize(wn);
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const MOSS_GROUND_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>
#include <a3d_ssr>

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
  var a: f32 = 0.52;
  let rot = mat2x2<f32>(0.8, -0.6, 0.6, 0.8);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * mNoise(p);
    p = rot * p * 2.08 + vec2<f32>(13.7, 7.3);
    a = a * 0.48;
  }
  return v;
}

@fragment
fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vMossWorld: vec3<f32>,
  @location(1) vMossNormal: vec3<f32>,
  @location(2) vMossUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = vMossUv;
  let xz = vMossWorld.xz;
  let macroPatch = mFbm(xz * 0.34);
  let clover = mFbm(xz * 1.65 + vec2<f32>(macroPatch * 1.4, -macroPatch * 1.1));
  let velvet = mNoise(xz * 7.8) * 0.65 + mNoise(xz * 18.5) * 0.35;

  let deepMoss = vec3<f32>(0.048, 0.165, 0.042);
  let lushClover = vec3<f32>(0.115, 0.325, 0.068);
  let sunlitMoss = vec3<f32>(0.245, 0.445, 0.088);
  let richHumus = vec3<f32>(0.125, 0.092, 0.048);

  var turf = mix(deepMoss, lushClover, smoothstep(0.24, 0.72, macroPatch));
  turf = mix(turf, sunlitMoss, smoothstep(0.45, 0.82, clover) * 0.68);
  let soilFlecks = smoothstep(0.76, 0.92, velvet) * (1.0 - smoothstep(0.35, 0.75, macroPatch));
  turf = mix(turf, richHumus, soilFlecks * 0.32);

  let dotSeed = mHash(floor(xz * 4.8));
  let dotMask = smoothstep(0.94, 0.99, dotSeed) * (1.0 - smoothstep(0.14, 0.38, length(fract(xz * 4.8) - vec2<f32>(0.5))));
  let petalTint = select(vec3<f32>(0.86, 0.40, 0.50), vec3<f32>(0.92, 0.88, 0.72), fract(dotSeed * 37.1) < 0.55);
  turf = mix(turf, petalTint, dotMask * 0.55);

  let hX = mNoise((xz + vec2<f32>(0.06, 0.0)) * 3.6) - mNoise((xz - vec2<f32>(0.06, 0.0)) * 3.6);
  let hZ = mNoise((xz + vec2<f32>(0.0, 0.06)) * 3.6) - mNoise((xz - vec2<f32>(0.0, 0.06)) * 3.6);
  let N = normalize(normalize(vMossNormal) + vec3<f32>(-hX, 0.0, -hZ) * 0.42);

  let hasSceneSun = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(aura.u_sunDir, aura.u_a3dSunDirection, hasSceneSun));
  let V = normalize(aura.u_cameraPosition - vMossWorld);
  let shadow = a3dSunShadowPx(vMossWorld, N, L, fragPos.xy);

  let topMask = smoothstep(0.32, 0.88, max(N.y, 0.0));
  let rimEarth = mix(vec3<f32>(0.11, 0.085, 0.045), deepMoss * 0.82, 0.52);
  let baseCol = mix(rimEarth, turf, topMask);

  let ndl = max(dot(N, L), 0.0);
  let velvetRim = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.6) * topMask * 0.22;
  let coolSky = aura.u_skyColor * mix(0.46, 0.34, shadow);
  let sunDirect = aura.u_sunColor * (0.34 + 0.92 * ndl) * mix(0.35, 1.0, shadow);
  let lit = baseCol * (coolSky + sunDirect) + sunlitMoss * velvetRim * aura.u_sunColor;

  a3dWriteSsrMaterial(N, vMossWorld, 0.90);
  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`;

/** Paired GLSL + WGSL rich sunlit mossy island ground material (replaces flat tan plastic slabs). */
export function meadowMossGroundMaterial(instanced: boolean): AuraMaterialSpec {
  return material.custom({
    glsl: {
      vertex: instanced ? MOSS_GROUND_INST_VERTEX_GLSL : MOSS_GROUND_VERTEX_GLSL,
      fragment: MOSS_GROUND_FRAGMENT_GLSL
    },
    wgsl: {
      vertex: instanced ? MOSS_GROUND_INST_VERTEX_WGSL : MOSS_GROUND_VERTEX_WGSL,
      fragment: MOSS_GROUND_FRAGMENT_WGSL
    },
    uniforms: {
      sunDir: { type: "vec3", value: [0.55, 0.68, 0.48] },
      sunColor: { type: "color3", value: [1.0, 0.94, 0.80] },
      skyColor: { type: "color3", value: [0.64, 0.82, 0.96] }
    },
    receiveShadow: true,
    fog: true
  });
}

// ---------------------------------------------------------------- Fluttering Golden & Blue Butterflies (GLSL + WGSL)

/**
 * Metres from the lens where a butterfly is folded away, and where it has its full size. The follow camera flies through their
 * orbits, and a wing at the lens filled almost half the picture for a tenth of a second (WCAG 2.3.1). Pip is 4.5 m away.
 */
export const BUTTERFLY_LENS = { gone: 1.2, full: 2.6 } as const;
const LENS_FOLD = `smoothstep(${BUTTERFLY_LENS.gone.toFixed(1)}, ${BUTTERFLY_LENS.full.toFixed(1)}, `;

const BUTTERFLY_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec2 vWingUv;
out float vSpecies;
out float vFlap;

void main() {
  // Position holds orbit anchor center; normal encodes (wingSide * span, wingChord, phase/seed)
  float seed = normal.z;
  float species = fract(seed * 7.31);
  float side = normal.x >= 0.0 ? 1.0 : -1.0;
  float span = abs(normal.x);
  float chord = normal.y;

  float t = uTime * motionScale;
  float orbitSpeed = 0.42 + fract(seed * 3.17) * 0.34;
  float phase = seed * 6.2831853;
  float radiusX = 0.85 + fract(seed * 5.13) * 1.65;
  float radiusZ = 0.75 + fract(seed * 9.71) * 1.55;

  float a = t * orbitSpeed + phase;
  vec3 center = position + vec3(
    sin(a) * radiusX,
    sin(a * 2.3 + phase) * 0.34 + cos(t * 1.9 + phase) * 0.14,
    sin(a * 2.0 + 0.7) * 0.55 * radiusZ
  );
  vec2 velXZ = vec2(cos(a) * radiusX, cos(a * 2.0 + 0.7) * 1.1 * radiusZ);
  float yaw = atan(velXZ.x, velXZ.y + 1e-4);

  // Brisk storybook wing flap
  float flapFreq = 11.5 + fract(seed * 13.7) * 4.5;
  float flapAng = sin(t * flapFreq + phase * 3.0) * 0.92 + 0.18;
  float cF = cos(flapAng);
  float sF = sin(flapAng);
  float fold = ${LENS_FOLD}length((viewMatrix * modelMatrix * vec4(center, 1.0)).xyz));
  vec3 localWing = vec3(side * span * cF, span * sF, chord) * fold;

  float cy = cos(yaw);
  float sy = sin(yaw);
  vec3 rotWing = vec3(
    localWing.x * cy + localWing.z * sy,
    localWing.y,
    -localWing.x * sy + localWing.z * cy
  );

  vec4 wp = modelMatrix * vec4(center + rotWing, 1.0);
  vWingUv = uv;
  vSpecies = species;
  vFlap = flapAng;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BUTTERFLY_FRAGMENT_GLSL = /* glsl */ `
in vec2 vWingUv;
in float vSpecies;
in float vFlap;
out vec4 outColor;

void main() {
  // vWingUv.x = 0 at body hinge -> 1 at outer wingtip; vWingUv.y = 0 at hind tail -> 1 at forewing tip
  vec2 p = vWingUv;
  // Two-lobe swallowtail butterfly wing SDF (upper forewing + lower hindwing)
  vec2 fore = (p - vec2(0.52, 0.67)) / vec2(0.47, 0.31);
  vec2 hind = (p - vec2(0.40, 0.30)) / vec2(0.37, 0.27);
  float dFore = length(fore);
  float dHind = length(hind);
  float wingMask = max(1.0 - smoothstep(0.86, 1.02, dFore), 1.0 - smoothstep(0.86, 1.02, dHind));
  // Keep narrow dark thorax near body hinge
  float bodyMask = (1.0 - smoothstep(0.06, 0.11, p.x)) * (1.0 - smoothstep(0.32, 0.42, abs(p.y - 0.50)));
  float alpha = max(wingMask, bodyMask);
  if (alpha < 0.25) discard;

  // Alternating iridescent Morpho cerulean-blue and warm sunlit honey-gold wings
  bool isBlue = vSpecies < 0.48;
  vec3 innerCol = isBlue ? vec3(0.14, 0.56, 1.05) : vec3(1.12, 0.74, 0.14);
  vec3 outerCol = isBlue ? vec3(0.06, 0.24, 0.72) : vec3(0.96, 0.42, 0.08);
  vec3 spotCol  = isBlue ? vec3(0.76, 0.94, 1.15) : vec3(1.22, 0.96, 0.55);

  float radial = clamp(min(dFore, dHind), 0.0, 1.0);
  float border = smoothstep(0.70, 0.94, radial);
  float vein = smoothstep(0.84, 0.98, abs(sin((p.y - 0.5) * 26.0 + p.x * 6.0))) * 0.45;
  float spots = (1.0 - smoothstep(0.05, 0.13, length(p - vec2(0.78, 0.72))))
              + (1.0 - smoothstep(0.04, 0.11, length(p - vec2(0.60, 0.24))));

  vec3 wingCol = mix(innerCol, outerCol, smoothstep(0.22, 0.85, radial));
  wingCol = mix(wingCol, vec3(0.05, 0.04, 0.06), clamp(border * 0.85 + vein * 0.35, 0.0, 0.92));
  wingCol = mix(wingCol, spotCol, clamp(spots, 0.0, 1.0) * 0.85);
  // Iridescent flap shimmer as wings catch sunlight
  float shimmer = 0.85 + 0.45 * abs(sin(vFlap * 1.4));
  vec3 col = mix(wingCol * shimmer, vec3(0.07, 0.05, 0.04), bodyMask);
  outColor = vec4(col, alpha);
}`;

const BUTTERFLY_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct ButterflyOut {
  @builtin(position) position: vec4<f32>,
  @location(0) wingUv: vec2<f32>,
  @location(1) species: f32,
  @location(2) flap: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ButterflyOut {
  let seed = a_normal.z;
  let species = fract(seed * 7.31);
  let side = select(-1.0, 1.0, a_normal.x >= 0.0);
  let span = abs(a_normal.x);
  let chord = a_normal.y;

  let t = aura.u_time * aura.u_motionScale;
  let orbitSpeed = 0.42 + fract(seed * 3.17) * 0.34;
  let phase = seed * 6.2831853;
  let radiusX = 0.85 + fract(seed * 5.13) * 1.65;
  let radiusZ = 0.75 + fract(seed * 9.71) * 1.55;

  let a = t * orbitSpeed + phase;
  let center = a_position + vec3<f32>(
    sin(a) * radiusX,
    sin(a * 2.3 + phase) * 0.34 + cos(t * 1.9 + phase) * 0.14,
    sin(a * 2.0 + 0.7) * 0.55 * radiusZ
  );
  let velXZ = vec2<f32>(cos(a) * radiusX, cos(a * 2.0 + 0.7) * 1.1 * radiusZ);
  let yaw = atan2(velXZ.x, velXZ.y + 1e-4);

  let flapFreq = 11.5 + fract(seed * 13.7) * 4.5;
  let flapAng = sin(t * flapFreq + phase * 3.0) * 0.92 + 0.18;
  let cF = cos(flapAng);
  let sF = sin(flapAng);
  let fold = ${LENS_FOLD}length((aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(center, 1.0)).xyz));
  let localWing = vec3<f32>(side * span * cF, span * sF, chord) * fold;

  let cy = cos(yaw);
  let sy = sin(yaw);
  let rotWing = vec3<f32>(
    localWing.x * cy + localWing.z * sy,
    localWing.y,
    -localWing.x * sy + localWing.z * cy
  );

  let wp = aura.u_modelMatrix * vec4<f32>(center + rotWing, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: ButterflyOut;
  out.wingUv = a_uv;
  out.species = species;
  out.flap = flapAng;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const BUTTERFLY_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vWingUv: vec2<f32>,
  @location(1) vSpecies: f32,
  @location(2) vFlap: f32
) -> @location(0) vec4<f32> {
  let p = vWingUv;
  let fore = (p - vec2<f32>(0.52, 0.67)) / vec2<f32>(0.47, 0.31);
  let hind = (p - vec2<f32>(0.40, 0.30)) / vec2<f32>(0.37, 0.27);
  let dFore = length(fore);
  let dHind = length(hind);
  let wingMask = max(1.0 - smoothstep(0.86, 1.02, dFore), 1.0 - smoothstep(0.86, 1.02, dHind));
  let bodyMask = (1.0 - smoothstep(0.06, 0.11, p.x)) * (1.0 - smoothstep(0.32, 0.42, abs(p.y - 0.50)));
  let alpha = max(wingMask, bodyMask);
  if (alpha < 0.25) { discard; }

  let isBlue = vSpecies < 0.48;
  let innerCol = select(vec3<f32>(1.12, 0.74, 0.14), vec3<f32>(0.14, 0.56, 1.05), isBlue);
  let outerCol = select(vec3<f32>(0.96, 0.42, 0.08), vec3<f32>(0.06, 0.24, 0.72), isBlue);
  let spotCol  = select(vec3<f32>(1.22, 0.96, 0.55), vec3<f32>(0.76, 0.94, 1.15), isBlue);

  let radial = clamp(min(dFore, dHind), 0.0, 1.0);
  let border = smoothstep(0.70, 0.94, radial);
  let vein = smoothstep(0.84, 0.98, abs(sin((p.y - 0.5) * 26.0 + p.x * 6.0))) * 0.45;
  let spots = (1.0 - smoothstep(0.05, 0.13, length(p - vec2<f32>(0.78, 0.72))))
            + (1.0 - smoothstep(0.04, 0.11, length(p - vec2<f32>(0.60, 0.24))));

  var wingCol = mix(innerCol, outerCol, smoothstep(0.22, 0.85, radial));
  wingCol = mix(wingCol, vec3<f32>(0.05, 0.04, 0.06), clamp(border * 0.85 + vein * 0.35, 0.0, 0.92));
  wingCol = mix(wingCol, spotCol, clamp(spots, 0.0, 1.0) * 0.85);
  let shimmer = 0.85 + 0.45 * abs(sin(vFlap * 1.4));
  let col = mix(wingCol * shimmer, vec3<f32>(0.07, 0.05, 0.04), bodyMask);
  return vec4<f32>(col, alpha);
}`;

// ---------------------------------------------------------------- Drifting Sunlit Pollen Motes (GLSL + WGSL)

const POLLEN_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec2 vMoteUv;
out float vMoteGlow;

void main() {
  // Position holds drift anchor; normal encodes (cornerX, cornerY, seed)
  float seed = normal.z;
  float t = uTime * motionScale;
  float phase = seed * 6.2831853;
  vec3 drift = vec3(
    sin(t * (0.35 + fract(seed * 4.7) * 0.25) + phase) * 0.85,
    mod(t * (0.14 + fract(seed * 7.1) * 0.12) + seed * 3.0, 2.8) - 0.6,
    cos(t * (0.30 + fract(seed * 9.3) * 0.22) + phase * 1.3) * 0.85
  );
  vec3 center = position + drift;

  // Camera-facing billboard right/up from viewMatrix rows
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float radius = 0.028 + fract(seed * 11.3) * 0.036;
  vec3 worldPos = center + (camRight * normal.x + camUp * normal.y) * radius;

  vMoteUv = uv;
  vMoteGlow = 0.45 + 0.55 * sin(t * (2.2 + fract(seed * 5.9) * 2.4) + phase * 4.0);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(worldPos, 1.0);
}`;

const POLLEN_FRAGMENT_GLSL = /* glsl */ `
in vec2 vMoteUv;
in float vMoteGlow;
out vec4 outColor;

void main() {
  float d = length(vMoteUv * 2.0 - 1.0);
  float core = 1.0 - smoothstep(0.0, 0.96, d);
  float halo = core * core;
  if (halo < 0.01) discard;
  vec3 col = mix(vec3(1.0, 0.90, 0.48), vec3(1.0, 0.98, 0.84), core);
  outColor = vec4(col * (0.55 + 0.65 * vMoteGlow), halo * 0.62 * vMoteGlow);
}`;

const POLLEN_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct PollenOut {
  @builtin(position) position: vec4<f32>,
  @location(0) moteUv: vec2<f32>,
  @location(1) moteGlow: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> PollenOut {
  let seed = a_normal.z;
  let t = aura.u_time * aura.u_motionScale;
  let phase = seed * 6.2831853;
  let yRaw = t * (0.14 + fract(seed * 7.1) * 0.12) + seed * 3.0;
  let yWrap = yRaw - 2.8 * floor(yRaw / 2.8) - 0.6;
  let drift = vec3<f32>(
    sin(t * (0.35 + fract(seed * 4.7) * 0.25) + phase) * 0.85,
    yWrap,
    cos(t * (0.30 + fract(seed * 9.3) * 0.22) + phase * 1.3) * 0.85
  );
  let center = a_position + drift;

  let camRight = vec3<f32>(aura.u_viewMatrix[0][0], aura.u_viewMatrix[1][0], aura.u_viewMatrix[2][0]);
  let camUp = vec3<f32>(aura.u_viewMatrix[0][1], aura.u_viewMatrix[1][1], aura.u_viewMatrix[2][1]);
  let radius = 0.028 + fract(seed * 11.3) * 0.036;
  let worldPos = center + (camRight * a_normal.x + camUp * a_normal.y) * radius;

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(worldPos, 1.0);
  var out: PollenOut;
  out.moteUv = a_uv;
  out.moteGlow = 0.45 + 0.55 * sin(t * (2.2 + fract(seed * 5.9) * 2.4) + phase * 4.0);
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const POLLEN_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vMoteUv: vec2<f32>,
  @location(1) vMoteGlow: f32
) -> @location(0) vec4<f32> {
  let d = length(vMoteUv * 2.0 - vec2<f32>(1.0));
  let core = 1.0 - smoothstep(0.0, 0.96, d);
  let halo = core * core;
  if (halo < 0.01) { discard; }
  let col = mix(vec3<f32>(1.0, 0.90, 0.48), vec3<f32>(1.0, 0.98, 0.84), core);
  return vec4<f32>(col * (0.55 + 0.65 * vMoteGlow), halo * 0.62 * vMoteGlow);
}`;

const MEADOW_WORLDS: ReadonlySet<WorldId> = new Set(["academy", "w1", "w2", "w3"]);

export function isMeadowWorld(worldId: WorldId): boolean {
  return MEADOW_WORLDS.has(worldId);
}

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Share of its light the painted dome keeps (flash safety, WCAG 2.3.1). In turns and jumps the pale sky and the dark trees swap
 * places several times a second all over the view; a calmer sky makes each of those steps smaller. The light on the scene comes
 * from the HDRI and the sun, so nothing else gets darker.
 */
export const MEADOW_SKY_SHARE = 0.65;
/** The dome's uniforms that carry light in rgb; their fourth value is something else. */
export const MEADOW_SKY_LIGHT = ["skyZenith", "skyHorizon", "skySunColor", "skyLightColor", "skyAmbSky", "skyAmbGround", "skyWispB"] as const;

/**
 * Additive zero-asset painted cumulus sky dome (`sky.stylised({ hour: 15.5, weather: "fair", coverage: 0.42 })`).
 * Emits a `kind: "primitive"` dome (never `kind: "sky"`), keeping world swaps & PBL-E4 100% safe.
 */
export function buildMeadowStylisedSkyNode(worldId: WorldId): AuraNodeBuilder<AuraSceneNode> | null {
  if (!MEADOW_WORLDS.has(worldId)) return null;
  const hour = worldId === "w2" ? 16.4 : 15.5;
  const dome = sky.stylised({
    name: "pbl-stylised-sky",
    hour,
    weather: "fair",
    coverage: 0.42
  });
  const look = dome.toJSON().material;
  if (look?.kind !== "custom" || !look.custom) return dome;
  const uniforms = { ...look.custom.uniforms };
  for (const name of MEADOW_SKY_LIGHT) {
    const light = uniforms[name];
    if (typeof light !== "object" || light.type !== "vec4") continue;
    const [r, g, b, w] = light.value as readonly [number, number, number, number];
    uniforms[name] = { type: "vec4", value: [r * MEADOW_SKY_SHARE, g * MEADOW_SKY_SHARE, b * MEADOW_SKY_SHARE, w] };
  }
  return dome.material({ ...look, custom: { ...look.custom, uniforms } });
}

export interface PblInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  update(
    dt: number,
    px: number,
    pz: number,
    vx: number,
    vz: number,
    grounded: boolean,
    timeSec: number,
    handle: { setUniform?(name: string, value: number | readonly number[]): unknown } | null
  ): void;
}

const meadowBladeCache = new Map<string, ReturnType<typeof geometry.define>>();
const meadowButterflyCache = new Map<string, ReturnType<typeof geometry.define>>();
const meadowPollenCache = new Map<string, ReturnType<typeof geometry.define>>();

/**
 * Lush 16,000-blade curved swaying wildflower meadow grass (`world.interactiveGrass`, 1 draw call)
 * with organic 4-blade clover tufts, smooth 7-vertex arching blades, and priority spawn-island density.
 */
export function createMeadowInteractiveGrass(
  spec: WorldSpec,
  motionScale: number
): PblInteractiveGrassRuntime | null {
  if (!MEADOW_WORLDS.has(spec.id)) return null;

  const grassPlats = spec.platforms.filter(
    (p) => !p.mover && !p.timed && (p.kind === "grass" || p.kind === "earth" || p.kind === "leaf")
  );
  const rimPlats = grassPlats.length > 0
    ? grassPlats
    : spec.platforms.filter((p) => !p.mover && !p.timed && (p.kind === "dock" || p.kind === "wood"));
  if (rimPlats.length === 0) return null;

  const rimOnly = grassPlats.length === 0;
  const count = 12000;
  // Pass lightweight count to interactiveGrass (only its 2D trample state field is sampled by our curved blade mesh)
  const grass = world.interactiveGrass({
    id: `pbl-grass-${spec.id}`,
    count: 64,
    radius: 16,
    bladeHeight: [0.22, 0.46],
    wind: 0.52 * motionScale,
    wildflowers: true,
    interactive: true,
    heightAt: (x, z) => {
      for (const p of rimPlats) {
        if (Math.abs(x - p.x) <= p.w * 0.5 && Math.abs(z - p.z) <= p.d * 0.5) return p.y;
      }
      return 0;
    }
  });

  let bladeSpec = meadowBladeCache.get(spec.id);
  if (!bladeSpec) {
    // Weight spawn/start meadow island richer so the opening storybook shot is knee-deep in lush wildflowers
    const weights = rimPlats.map((p, idx) => {
      const area = Math.max(0.5, p.w * p.d);
      const boost = idx === 0 || p.id === "start" ? 2.1 : (p.kind === "grass" ? 1.25 : 0.8);
      return area * boost;
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0);

    // 7 vertices, 5 triangles (15 indices) per gracefully curved meadow grass blade
    const positions = new Float32Array(count * 7 * 3);
    const normals = new Float32Array(count * 7 * 3);
    const uvs = new Float32Array(count * 7 * 2);
    const indices = new Uint32Array(count * 15);

    let placed = 0;
    for (let pIdx = 0; pIdx < rimPlats.length && placed < count; pIdx++) {
      const plat = rimPlats[pIdx]!;
      const share = pIdx === rimPlats.length - 1
        ? count - placed
        : Math.max(4, Math.round((weights[pIdx]! / totalWeight) * count));
      const marginX = Math.min(0.20, plat.w * 0.05);
      const marginZ = Math.min(0.20, plat.d * 0.05);
      const spanX = Math.max(0.2, plat.w - marginX * 2);
      const spanZ = Math.max(0.2, plat.d - marginZ * 2);

      // Build organic 4-blade tufts fanning out from jittered root centers
      const bladesPerTuft = 4;
      const tuftCount = Math.ceil(share / bladesPerTuft);
      let platPlaced = 0;

      for (let tuft = 0; tuft < tuftCount && platPlaced < share && placed < count; tuft++) {
        const tSeed = (pIdx + 1) * 1993 + tuft * 31 + spec.order * 131;
        const u = hashDet(tSeed + 1);
        const v = hashDet(tSeed + 2);
        let rootX: number;
        let rootZ: number;
        if (rimOnly) {
          const edge = tuft % 4;
          const inset = 0.05 + hashDet(tSeed + 7) * 0.28;
          if (edge === 0) { rootX = plat.x - spanX * 0.5 + inset; rootZ = plat.z + (v - 0.5) * spanZ; }
          else if (edge === 1) { rootX = plat.x + spanX * 0.5 - inset; rootZ = plat.z + (v - 0.5) * spanZ; }
          else if (edge === 2) { rootX = plat.x + (u - 0.5) * spanX; rootZ = plat.z - spanZ * 0.5 + inset; }
          else { rootX = plat.x + (u - 0.5) * spanX; rootZ = plat.z + spanZ * 0.5 - inset; }
        } else {
          rootX = plat.x + (u - 0.5) * spanX;
          rootZ = plat.z + (v - 0.5) * spanZ;
        }
        const gy = plat.y;
        const tuftYaw = hashDet(tSeed + 3) * Math.PI * 2;
        const tuftScale = 0.85 + hashDet(tSeed + 8) * 0.42;

        for (let b = 0; b < bladesPerTuft && platPlaced < share && placed < count; b++) {
          const seed = tSeed + b * 17 + 11;
          const fanAng = tuftYaw + (b / bladesPerTuft) * Math.PI * 2 + (hashDet(seed + 1) - 0.5) * 0.7;
          const jitterR = 0.015 + hashDet(seed + 2) * 0.055;
          const cx = Math.max(plat.x - spanX * 0.5, Math.min(plat.x + spanX * 0.5, rootX + Math.cos(fanAng) * jitterR));
          const cz = Math.max(plat.z - spanZ * 0.5, Math.min(plat.z + spanZ * 0.5, rootZ + Math.sin(fanAng) * jitterR));

          const hHash = hashDet(seed + 4);
          const isFlowerStalk = hHash > 0.855;
          const height = (isFlowerStalk ? 0.30 + hashDet(seed + 9) * 0.16 : 0.21 + hHash * 0.24) * tuftScale;
          const halfW = (isFlowerStalk ? 0.044 : 0.038 + hashDet(seed + 5) * 0.022) * (0.92 + tuftScale * 0.15);
          const curve = (0.068 + hashDet(seed + 6) * 0.105) * tuftScale;

          const rightX = Math.cos(fanAng);
          const rightZ = Math.sin(fanAng);
          const leanX = -rightZ * curve;
          const leanZ = rightX * curve;
          const nLen = Math.hypot(-rightZ * 0.75, 0.85, rightX * 0.75) || 1;
          const nx = (-rightZ * 0.75) / nLen;
          const ny = 0.85 / nLen;
          const nz = (rightX * 0.75) / nLen;

          const vBase = placed * 7;
          const pOff = vBase * 3;
          const uOff = vBase * 2;
          const iOff = placed * 15;

          positions[pOff] = cx - rightX * halfW;
          positions[pOff + 1] = gy - 0.02;
          positions[pOff + 2] = cz - rightZ * halfW;
          positions[pOff + 3] = cx + rightX * halfW;
          positions[pOff + 4] = gy - 0.02;
          positions[pOff + 5] = cz + rightZ * halfW;

          const w1 = halfW * 0.78;
          positions[pOff + 6] = cx - rightX * w1 + leanX * 0.18;
          positions[pOff + 7] = gy + height * 0.36;
          positions[pOff + 8] = cz - rightZ * w1 + leanZ * 0.18;
          positions[pOff + 9] = cx + rightX * w1 + leanX * 0.18;
          positions[pOff + 10] = gy + height * 0.36;
          positions[pOff + 11] = cz + rightZ * w1 + leanZ * 0.18;

          const w2 = isFlowerStalk ? halfW * 1.05 : halfW * 0.44;
          positions[pOff + 12] = cx - rightX * w2 + leanX * 0.56;
          positions[pOff + 13] = gy + height * 0.72;
          positions[pOff + 14] = cz - rightZ * w2 + leanZ * 0.56;
          positions[pOff + 15] = cx + rightX * w2 + leanX * 0.56;
          positions[pOff + 16] = gy + height * 0.72;
          positions[pOff + 17] = cz + rightZ * w2 + leanZ * 0.56;

          positions[pOff + 18] = cx + leanX * 1.08;
          positions[pOff + 19] = gy + height * (isFlowerStalk ? 0.96 : 1.0);
          positions[pOff + 20] = cz + leanZ * 1.08;

          for (let k = 0; k < 7; k++) {
            normals[pOff + k * 3] = nx;
            normals[pOff + k * 3 + 1] = ny;
            normals[pOff + k * 3 + 2] = nz;
          }

          uvs[uOff] = hHash; uvs[uOff + 1] = 0.0;
          uvs[uOff + 2] = hHash; uvs[uOff + 3] = 0.0;
          uvs[uOff + 4] = hHash; uvs[uOff + 5] = 0.36;
          uvs[uOff + 6] = hHash; uvs[uOff + 7] = 0.36;
          uvs[uOff + 8] = hHash; uvs[uOff + 9] = 0.72;
          uvs[uOff + 10] = hHash; uvs[uOff + 11] = 0.72;
          uvs[uOff + 12] = hHash; uvs[uOff + 13] = 1.0;

          indices[iOff] = vBase;     indices[iOff + 1] = vBase + 1; indices[iOff + 2] = vBase + 2;
          indices[iOff + 3] = vBase + 1; indices[iOff + 4] = vBase + 3; indices[iOff + 5] = vBase + 2;
          indices[iOff + 6] = vBase + 2; indices[iOff + 7] = vBase + 3; indices[iOff + 8] = vBase + 4;
          indices[iOff + 9] = vBase + 3; indices[iOff + 10] = vBase + 5; indices[iOff + 11] = vBase + 4;
          indices[iOff + 12] = vBase + 4; indices[iOff + 13] = vBase + 5; indices[iOff + 14] = vBase + 6;

          placed++;
          platPlaced++;
        }
      }
    }

    bladeSpec = geometry.define({
      positions: placed === count ? positions : positions.subarray(0, placed * 21),
      normals: placed === count ? normals : normals.subarray(0, placed * 21),
      uvs: placed === count ? uvs : uvs.subarray(0, placed * 14),
      indices: placed === count ? indices : indices.subarray(0, placed * 15)
    });
    meadowBladeCache.set(spec.id, bladeSpec);
  }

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

  const nodeId = "pbl-meadow-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: true,
      material: material.custom({
        glsl: { vertex: PBL_GRASS_VERTEX_GLSL, fragment: PBL_GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: PBL_GRASS_VERTEX_WGSL, fragment: PBL_GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [0.92, 0.36, 0.52 * motionScale, 0.18] },
          grassTime: { type: "f32", value: 0 },
          sunDir: { type: "vec3", value: [0.55, 0.68, 0.48] },
          sunColor: { type: "color3", value: [1.0, 0.94, 0.80] },
          skyColor: { type: "color3", value: [0.64, 0.82, 0.96] }
        },
        receiveShadow: true,
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  return {
    nodeId,
    node,
    grass,
    update(dt, px, pz, vx, vz, grounded, timeSec, handle) {
      if (grounded) {
        const spd = Math.hypot(vx, vz);
        const dirX = spd > 0.05 ? vx / spd : 0;
        const dirZ = spd > 0.05 ? vz / spd : 0;
        grass.stamp(px, pz, 0.72, dirX, dirZ, spd > 0.15 ? 0.95 : 0.48);
      }
      grass.step(Math.max(0, Math.min(0.1, dt)), [px, pz]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      handle?.setUniform?.("grassTime", timeSec);
      handle?.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
    }
  };
}

/**
 * Single-draw GPU-animated storybook butterfly flock (36 articulated golden & cerulean butterflies)
 * weaving over Pip's meadow islands using paired GLSL ES 3.00 + WebGPU WGSL shaders.
 */
export function createMeadowButterfliesNode(
  spec: WorldSpec,
  motionScale: number
): AuraNodeBuilder<AuraSceneNode> | null {
  if (!MEADOW_WORLDS.has(spec.id)) return null;
  const anchors = spec.platforms.filter((p) => !p.mover && !p.timed && p.w * p.d >= 4);
  if (anchors.length === 0) return null;

  let geo = meadowButterflyCache.get(spec.id);
  if (!geo) {
    const count = 36;
    // Each butterfly = 2 hinged wing quads (8 vertices, 4 triangles = 12 indices)
    const positions = new Float32Array(count * 8 * 3);
    const normals = new Float32Array(count * 8 * 3);
    const uvs = new Float32Array(count * 8 * 2);
    const indices = new Uint16Array(count * 12);

    for (let i = 0; i < count; i++) {
      // Cluster 1/3 of butterflies around the opening island so they are immediately alive in view
      const plat = i < 12 ? anchors[0]! : anchors[(i * 7) % anchors.length]!;
      const seed = hashDet((spec.order + 1) * 541 + i * 37 + 19);
      const ox = (hashDet(i * 19 + 3) - 0.5) * Math.max(2.5, plat.w * 0.85);
      const oz = (hashDet(i * 23 + 5) - 0.5) * Math.max(2.5, plat.d * 0.85);
      const ax = plat.x + ox;
      const ay = plat.y + 0.95 + hashDet(i * 29 + 7) * 1.95;
      const az = plat.z + oz;
      const span = 0.13 + hashDet(i * 31 + 11) * 0.065;
      const chord = span * 0.86;

      const vBase = i * 8;
      const writeVert = (slot: number, sideSpan: number, localChord: number, u: number, v: number) => {
        const vi = vBase + slot;
        positions[vi * 3] = ax;
        positions[vi * 3 + 1] = ay;
        positions[vi * 3 + 2] = az;
        normals[vi * 3] = sideSpan;
        normals[vi * 3 + 1] = localChord;
        normals[vi * 3 + 2] = seed;
        uvs[vi * 2] = u;
        uvs[vi * 2 + 1] = v;
      };

      writeVert(0, 0.001, -chord, 0, 0);
      writeVert(1, span, -chord, 1, 0);
      writeVert(2, span, chord, 1, 1);
      writeVert(3, 0.001, chord, 0, 1);
      writeVert(4, -0.001, -chord, 0, 0);
      writeVert(5, -span, -chord, 1, 0);
      writeVert(6, -span, chord, 1, 1);
      writeVert(7, -0.001, chord, 0, 1);

      const iOff = i * 12;
      indices[iOff] = vBase;     indices[iOff + 1] = vBase + 1; indices[iOff + 2] = vBase + 2;
      indices[iOff + 3] = vBase; indices[iOff + 4] = vBase + 2; indices[iOff + 5] = vBase + 3;
      indices[iOff + 6] = vBase + 4; indices[iOff + 7] = vBase + 6; indices[iOff + 8] = vBase + 5;
      indices[iOff + 9] = vBase + 4; indices[iOff + 10] = vBase + 7; indices[iOff + 11] = vBase + 6;
    }
    geo = geometry.define({ positions, normals, uvs, indices });
    meadowButterflyCache.set(spec.id, geo);
  }

  return geometry.custom(
    geo,
    {
      name: "pbl-meadow-butterflies",
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: BUTTERFLY_VERTEX_GLSL, fragment: BUTTERFLY_FRAGMENT_GLSL },
        wgsl: { vertex: BUTTERFLY_VERTEX_WGSL, fragment: BUTTERFLY_FRAGMENT_WGSL },
        uniforms: {
          motionScale: { type: "f32", value: Math.max(0.25, motionScale) }
        },
        side: "double"
      })
    }
  );
}

/**
 * Single-draw GPU-animated sunlit drifting pollen motes (260 floating golden bokeh motes)
 * across Pip's meadow worlds (keeps `effects.particles` emitter count strictly 1).
 */
export function createMeadowPollenMotesNode(
  spec: WorldSpec,
  motionScale: number
): AuraNodeBuilder<AuraSceneNode> | null {
  if (!MEADOW_WORLDS.has(spec.id)) return null;
  const anchors = spec.platforms.filter((p) => !p.mover && !p.timed);
  if (anchors.length === 0) return null;

  let geo = meadowPollenCache.get(spec.id);
  if (!geo) {
    const count = 260;
    const positions = new Float32Array(count * 4 * 3);
    const normals = new Float32Array(count * 4 * 3);
    const uvs = new Float32Array(count * 4 * 2);
    const indices = new Uint16Array(count * 6);

    const corners: readonly (readonly [number, number, number, number])[] = [
      [-1, -1, 0, 0],
      [1, -1, 1, 0],
      [1, 1, 1, 1],
      [-1, 1, 0, 1]
    ];

    for (let i = 0; i < count; i++) {
      const plat = i < 90 ? anchors[0]! : anchors[(i * 11) % anchors.length]!;
      const seed = hashDet((spec.order + 1) * 787 + i * 53 + 7);
      const ax = plat.x + (hashDet(i * 13 + 2) - 0.5) * (plat.w + 3.0);
      const ay = plat.y + 0.35 + hashDet(i * 17 + 4) * 2.4;
      const az = plat.z + (hashDet(i * 29 + 6) - 0.5) * (plat.d + 3.0);

      const vBase = i * 4;
      for (let c = 0; c < 4; c++) {
        const [cx, cy, u, v] = corners[c]!;
        const vi = vBase + c;
        positions[vi * 3] = ax;
        positions[vi * 3 + 1] = ay;
        positions[vi * 3 + 2] = az;
        normals[vi * 3] = cx;
        normals[vi * 3 + 1] = cy;
        normals[vi * 3 + 2] = seed;
        uvs[vi * 2] = u;
        uvs[vi * 2 + 1] = v;
      }
      const iOff = i * 6;
      indices[iOff] = vBase;     indices[iOff + 1] = vBase + 1; indices[iOff + 2] = vBase + 2;
      indices[iOff + 3] = vBase; indices[iOff + 4] = vBase + 2; indices[iOff + 5] = vBase + 3;
    }
    geo = geometry.define({ positions, normals, uvs, indices });
    meadowPollenCache.set(spec.id, geo);
  }

  return geometry.custom(
    geo,
    {
      name: "pbl-meadow-pollen",
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: POLLEN_VERTEX_GLSL, fragment: POLLEN_FRAGMENT_GLSL },
        wgsl: { vertex: POLLEN_VERTEX_WGSL, fragment: POLLEN_FRAGMENT_WGSL },
        uniforms: {
          motionScale: { type: "f32", value: Math.max(0.25, motionScale) }
        },
        transparent: true,
        depthWrite: false,
        blending: "additive",
        side: "double"
      })
    }
  );
}
