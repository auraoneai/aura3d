/**
 * The Bellkeeper's Walk flagship living-world meadow & highland forests:
 * - Touch-reactive 14,000-blade GPU highland meadow grass (`world.interactiveGrass`) synced to `wind.ts`
 *   gust waves & cloud shadows, stamped live by the walker's footsteps every frame
 * - Multi-species botanical valley & far-shore groves (`world.tree`) mounting real GLSL + WGSL
 *   species-aware alpha-cutout multi-leaflet SDF sprays (`built.materials.bark` & `built.materials.leaves`)
 *   with dappled shadow-depth casting and live daylight syncing
 * - Graceful 1-draw-call GPU soaring highland bird flock over the tarn and belltower (paired GLSL + WGSL).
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

type TreeSpecies = NonNullable<NonNullable<Parameters<typeof world.tree>[0]>["species"]>;
type TreeSeason = NonNullable<NonNullable<Parameters<typeof world.tree>[0]>["season"]>;
import { BELL, LETTERS, START } from "../sim";
import { SEA_LEVEL, pathZ, streamInfo, terrainHeight } from "../terrain";
import {
  CLOUD_GLSL,
  CLOUD_SCALE,
  CLOUD_SPEED,
  GUST_MAX,
  GUST_MIN,
  GUST_SPEED,
  GUST_WANDER,
  GUST_WAVENUMBER,
  WIND_DIR,
  WIND_GLSL
} from "../wind";
import type { DaylightFrame } from "../daylight";
import { TURF_AO, TURF_CALM_GLSL, TURF_CALM_WGSL } from "../phoneView";

const fNum = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);

const MEADOW_WIND_WGSL = /* wgsl */ `
const WIND_DIR = vec2<f32>(${fNum(WIND_DIR[0])}, ${fNum(WIND_DIR[1])});
fn windGustBand(p: vec2<f32>, t: f32) -> f32 {
  let along = dot(p, WIND_DIR);
  let s = 0.5 + 0.5 * sin(along * ${fNum(GUST_WAVENUMBER)} - t * ${fNum(GUST_SPEED)} + ${fNum(GUST_WANDER)} * sin(t * 0.13));
  return s * s * s;
}
fn windGust(p: vec2<f32>, t: f32) -> f32 { return ${fNum(GUST_MIN)} + ${fNum(GUST_MAX - GUST_MIN)} * windGustBand(p, t); }
`;

const MEADOW_CLOUD_WGSL = /* wgsl */ `
fn mHash21(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn mVnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(mHash21(i), mHash21(i + vec2<f32>(1.0, 0.0)), f.x),
    mix(mHash21(i + vec2<f32>(0.0, 1.0)), mHash21(i + vec2<f32>(1.0, 1.0)), f.x),
    f.y
  );
}
fn mFbm(p0: vec2<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = p0;
  for (var i = 0; i < 4; i = i + 1) { s = s + a * mVnoise(p); p = p * 2.03 + vec2<f32>(17.3, 9.1); a = a * 0.5; }
  return s / 0.9375;
}
fn cloudCover(p: vec2<f32>, t: f32) -> f32 {
  let q = (p - WIND_DIR * t * ${fNum(CLOUD_SPEED)}) * ${fNum(CLOUD_SCALE)};
  return smoothstep(0.5, 0.72, mFbm(q + vec2<f32>(3.7, 1.9)));
}
`;

const MEADOW_GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vMeadowWorld;
out vec3 vMeadowNormal;
out vec2 vMeadowUv;
out float vMeadowTrample;
out float vMeadowGust;
${WIND_GLSL}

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
  // Synchronized rolling valley gust bands from wind.ts + fine capillary blade flutter
  float band = windGustBand(wp.xz, grassTime);
  float gustWave = windGust(wp.xz, grassTime);
  float microPhase = dot(wp.xz, windDir) * windParams.w * 2.4 - grassTime * (2.1 + windParams.z * 0.85);
  float microWave = 0.55 + 0.45 * sin(microPhase) + 0.22 * sin(microPhase * 2.13 + wp.x * 0.29);
  float flutter = sin(grassTime * 5.8 + hash * 47.1 + t * 2.6) * 0.052 * windParams.z;
  vec2 crossDir = vec2(-windDir.y, windDir.x);
  vec2 windLean = (windDir * (windParams.z * gustWave * (0.20 + 0.16 * microWave)) + crossDir * flutter) * (1.0 - 0.78 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.54;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.26 + (1.0 - cutHeight) * 0.28 + length(windLean) * 0.16 * t) * t;

  vMeadowWorld = wp.xyz;
  vMeadowNormal = normalize(normalMatrix * normal);
  vMeadowUv = uv;
  vMeadowTrample = trampleMag;
  vMeadowGust = band;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const MEADOW_GRASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vMeadowWorld;
in vec3 vMeadowNormal;
in vec2 vMeadowUv;
in float vMeadowTrample;
in float vMeadowGust;
out vec4 outColor;

float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.3, 9.1); a *= 0.5; }
  return s / 0.9375;
}
${WIND_GLSL}
${CLOUD_GLSL}

void main() {
  float t = clamp(vMeadowUv.y, 0.0, 1.0);
  float h = vMeadowUv.x;
  // Spatial meadow colour drifts: mossy emerald hollows -> sunlit clover green -> warm golden-ochre oat tips
  float patchDrift = 0.5 + 0.5 * sin(vMeadowWorld.x * 0.13 + 0.8) * cos(vMeadowWorld.z * 0.17 - 0.5);
  vec3 rootCol = mix(vec3(0.055, 0.155, 0.045), vec3(0.09, 0.20, 0.055), patchDrift);
  vec3 midCol = mix(vec3(0.18, 0.42, 0.11), vec3(0.32, 0.49, 0.14), fract(h * 7.13));
  vec3 tipCol = mix(vec3(0.34, 0.56, 0.15), vec3(0.68, 0.62, 0.20), clamp(patchDrift * 0.65 + fract(h * 9.31) * 0.55, 0.0, 1.0));
  vec3 col = mix(rootCol, midCol, smoothstep(0.0, 0.55, t));
  col = mix(col, tipCol, smoothstep(0.45, 1.0, t));

  // Abundant highland wildflowers: heather lilac, buttercup gold, wild rose, and meadow cream
  float bloom = 0.0;
  if (h > 0.79 && t > 0.50) {
    float petal = smoothstep(0.50, 0.80, t);
    bloom = petal;
    float pick = fract(h * 43.7);
    vec3 flowerCol = pick < 0.34
      ? vec3(0.98, 0.82, 0.20)
      : (pick < 0.68 ? vec3(0.74, 0.46, 0.88) : (pick < 0.84 ? vec3(0.94, 0.54, 0.68) : vec3(0.99, 0.96, 0.84)));
    col = mix(col, flowerCol, petal);
  }

  // Rolling gust wave illuminates bent golden blade undersides
  col = mix(col, col * vec3(1.24, 1.20, 0.92) + vec3(0.04, 0.04, 0.01), vMeadowGust * t * 0.55);
  ${TURF_CALM_GLSL("(1.0 - bloom)")}

  vec3 N = normalize(vMeadowNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vMeadowWorld);
  float cloudVis = 1.0 - cloudShadowAmt * cloudCover(vMeadowWorld.xz, grassTime);
  float ndotl = clamp((abs(dot(N, L)) * 0.6 + 0.4), 0.0, 1.0);
  float backlit = pow(max(dot(-L, V), 0.0), 2.8) * t * 0.58 * cloudVis;
  float ao = mix(mix(0.34, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.68, vMeadowTrample), ${TURF_AO}, turfCalm);
  vec3 shadowPocket = mix(vec3(0.84, 0.88, 1.12), vec3(1.0), cloudVis);
  vec3 hemi = mix(gndCol, skyCol, 0.45 + 0.55 * t) * 0.68 * shadowPocket;
  vec3 lit = col * (hemi + sunCol * sunGain * (0.86 * ndotl * cloudVis + backlit)) * ao;

  vec3 toFrag = vMeadowWorld - cameraPosition;
  float dist = length(toFrag);
  vec3 rayDir = toFrag / max(dist, 1e-4);
  float dFog = max(0.0, dist - 92.0);
  float fogT = smoothstep(92.0, 360.0, dist) * (1.0 - exp(-pow(fogDensity * dFog * 1.25, 2.0)));
  vec3 aerial = mix(fogCol, mix(fogCol, sunCol * 0.94, 0.55), pow(max(dot(rayDir, L), 0.0), 4.0) * 0.42);
  lit = mix(lit, aerial, clamp(fogT, 0.0, 0.74));
  outColor = vec4(lit, 1.0);
}`;

const MEADOW_GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
${MEADOW_WIND_WGSL}

struct MeadowGrassOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) trample: f32,
  @location(4) gust: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> MeadowGrassOut {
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
  let band = windGustBand(wp.xz, aura.u_grassTime);
  let gustWave = windGust(wp.xz, aura.u_grassTime);
  let microPhase = dot(wp.xz, windDir) * aura.u_windParams.w * 2.4 - aura.u_grassTime * (2.1 + aura.u_windParams.z * 0.85);
  let microWave = 0.55 + 0.45 * sin(microPhase) + 0.22 * sin(microPhase * 2.13 + wp.x * 0.29);
  let flutter = sin(aura.u_grassTime * 5.8 + hash * 47.1 + t * 2.6) * 0.052 * aura.u_windParams.z;
  let crossDir = vec2<f32>(-windDir.y, windDir.x);
  let windLean = (windDir * (aura.u_windParams.z * gustWave * (0.20 + 0.16 * microWave)) + crossDir * flutter) * (1.0 - 0.78 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.54;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.26 + (1.0 - cutHeight) * 0.28 + length(windLean) * 0.16 * t) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: MeadowGrassOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.gust = band;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const MEADOW_GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${MEADOW_WIND_WGSL}
${MEADOW_CLOUD_WGSL}

@fragment
fn fs_main(
  @location(0) vMeadowWorld: vec3<f32>,
  @location(1) vMeadowNormal: vec3<f32>,
  @location(2) vMeadowUv: vec2<f32>,
  @location(3) vMeadowTrample: f32,
  @location(4) vMeadowGust: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vMeadowUv.y, 0.0, 1.0);
  let h = vMeadowUv.x;
  let patchDrift = 0.5 + 0.5 * sin(vMeadowWorld.x * 0.13 + 0.8) * cos(vMeadowWorld.z * 0.17 - 0.5);
  let rootCol = mix(vec3<f32>(0.055, 0.155, 0.045), vec3<f32>(0.09, 0.20, 0.055), patchDrift);
  let midCol = mix(vec3<f32>(0.18, 0.42, 0.11), vec3<f32>(0.32, 0.49, 0.14), fract(h * 7.13));
  let tipCol = mix(vec3<f32>(0.34, 0.56, 0.15), vec3<f32>(0.68, 0.62, 0.20), clamp(patchDrift * 0.65 + fract(h * 9.31) * 0.55, 0.0, 1.0));
  var col = mix(rootCol, midCol, smoothstep(0.0, 0.55, t));
  col = mix(col, tipCol, smoothstep(0.45, 1.0, t));

  var bloom = 0.0;
  if (h > 0.79 && t > 0.50) {
    let petal = smoothstep(0.50, 0.80, t);
    bloom = petal;
    let pick = fract(h * 43.7);
    let flowerCol = select(
      select(
        select(vec3<f32>(0.99, 0.96, 0.84), vec3<f32>(0.94, 0.54, 0.68), pick < 0.84),
        vec3<f32>(0.74, 0.46, 0.88),
        pick < 0.68
      ),
      vec3<f32>(0.98, 0.82, 0.20),
      pick < 0.34
    );
    col = mix(col, flowerCol, petal);
  }

  col = mix(col, col * vec3<f32>(1.24, 1.20, 0.92) + vec3<f32>(0.04, 0.04, 0.01), vMeadowGust * t * 0.55);
  ${TURF_CALM_WGSL("(1.0 - bloom)")}

  let N = normalize(vMeadowNormal);
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vMeadowWorld);
  let cloudVis = 1.0 - aura.u_cloudShadowAmt * cloudCover(vMeadowWorld.xz, aura.u_grassTime);
  let ndotl = clamp(abs(dot(N, L)) * 0.6 + 0.4, 0.0, 1.0);
  let backlit = pow(max(dot(-L, V), 1e-30), 2.8) * t * 0.58 * cloudVis;
  let ao = mix(mix(0.34, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.68, vMeadowTrample), ${TURF_AO}, aura.u_turfCalm);
  let shadowPocket = mix(vec3<f32>(0.84, 0.88, 1.12), vec3<f32>(1.0), cloudVis);
  let hemi = mix(aura.u_gndCol, aura.u_skyCol, 0.45 + 0.55 * t) * 0.68 * shadowPocket;
  var lit = col * (hemi + aura.u_sunCol * aura.u_sunGain * (0.86 * ndotl * cloudVis + backlit)) * ao;

  let toFrag = vMeadowWorld - aura.u_cameraPosition;
  let dist = length(toFrag);
  let rayDir = toFrag / max(dist, 1e-4);
  let dFog = max(0.0, dist - 92.0);
  let fogT = smoothstep(92.0, 360.0, dist) * (1.0 - exp(-pow(max(aura.u_fogDensity * dFog * 1.25, 1e-30), 2.0)));
  let aerial = mix(aura.u_fogCol, mix(aura.u_fogCol, aura.u_sunCol * 0.94, 0.55), pow(max(dot(rayDir, L), 1e-30), 4.0) * 0.42);
  lit = mix(lit, aerial, clamp(fogT, 0.0, 0.74));
  return vec4<f32>(lit, 1.0);
}`;

/* ---------------------------------------------------------------- soaring highland bird flock */

const BIRD_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
attribute vec3 tint;
out vec3 vBirdWorld;
out vec3 vBirdNormal;
out vec2 vBirdUv;
out float vBirdSeed;

void main() {
  // tint = (seed, orbitRadius, orbitHeight)
  float seed = tint.x;
  float radius = tint.y;
  float alt = tint.z;
  float omega = (0.14 + 0.05 * fract(seed * 5.7)) * birdMotion;
  float theta = birdTime * omega + seed * 6.2831853;
  // Lazy figure-eight / elliptical thermal soaring over the open tarn & distant mountain backdrop (z <= -36)
  vec3 center = vec3(-22.0 + 22.0 * sin(seed * 19.3), alt, -64.0 + 10.0 * cos(seed * 13.7));
  float px = center.x + cos(theta) * radius;
  float pz = center.z + sin(theta * 1.0) * (radius * 0.62) + sin(theta * 2.0 + seed * 4.0) * (radius * 0.16);
  float py = center.y + sin(theta * 1.5 + seed * 8.0) * 2.2;
  float dxdt = -sin(theta) * radius;
  float dzdt = cos(theta) * (radius * 0.62) + 2.0 * cos(theta * 2.0 + seed * 4.0) * (radius * 0.16);
  vec2 fwdXZ = normalize(vec2(dxdt, dzdt) + vec2(1e-5, 0.0));
  vec3 fwd = vec3(fwdXZ.x, 0.0, fwdXZ.y);
  vec3 right = vec3(-fwd.z, 0.0, fwd.x);
  vec3 up = vec3(0.0, 1.0, 0.0);

  // Natural glide-flap-glide wingbeat cycle + gentle banking roll into turns
  float cycle = birdTime * (4.6 + 1.4 * fract(seed * 3.1)) * birdMotion + seed * 29.0;
  float flapGate = smoothstep(0.15, 0.7, 0.5 + 0.5 * sin(birdTime * 0.55 * birdMotion + seed * 17.0));
  float span = abs(uv.x - 0.5) * 2.0;
  float flapY = sin(cycle - span * 0.75) * 0.34 * span * span * (0.30 + 0.70 * flapGate);
  float bank = 0.24 * sin(theta + seed * 3.0);
  float cb = cos(bank), sb = sin(bank);
  vec3 lp = position;
  lp.y += flapY;
  vec3 banked = vec3(lp.x * cb - lp.y * sb, lp.x * sb + lp.y * cb, lp.z);
  vec3 ln = normalize(vec3(normal.x * cb - normal.y * sb, normal.x * sb + normal.y * cb, normal.z));

  vec3 wpos = vec3(px, py, pz) + right * banked.x + up * banked.y + fwd * banked.z;
  vec3 wnrm = normalize(right * ln.x + up * ln.y + fwd * ln.z);
  vec4 wp = modelMatrix * vec4(wpos, 1.0);
  vBirdWorld = wp.xyz;
  vBirdNormal = normalize(mat3(modelMatrix) * wnrm);
  vBirdUv = uv;
  vBirdSeed = seed;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BIRD_FRAGMENT_GLSL = /* glsl */ `
in vec3 vBirdWorld;
in vec3 vBirdNormal;
in vec2 vBirdUv;
in float vBirdSeed;
out vec4 outColor;

void main() {
  vec3 N = normalize(vBirdNormal);
  vec3 V = normalize(cameraPosition - vBirdWorld);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(sunDir);
  float span = abs(vBirdUv.x - 0.5) * 2.0;
  // Highland swallow plumage: dark slate-indigo back & wingtips, warm cream underside
  vec3 dorsal = mix(vec3(0.08, 0.10, 0.16), vec3(0.16, 0.15, 0.18), fract(vBirdSeed * 7.3));
  vec3 ventral = vec3(0.76, 0.72, 0.62);
  vec3 baseCol = mix(ventral, dorsal, smoothstep(-0.2, 0.4, vBirdNormal.y) * 0.78 + span * 0.22);
  float ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5) * 0.45;
  vec3 lit = baseCol * (skyCol * 0.45 + sunCol * sunGain * (0.85 * ndl)) + sunCol * rim * 0.35;
  float dist = length(cameraPosition - vBirdWorld);
  float fogT = smoothstep(92.0, 360.0, dist) * (1.0 - exp(-pow(fogDensity * max(0.0, dist - 92.0) * 1.25, 2.0)));
  lit = mix(lit, fogCol, clamp(fogT, 0.0, 0.72));
  outColor = vec4(lit, 1.0);
}`;

const BIRD_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct BirdOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) seed: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) tint: vec3<f32>
) -> BirdOut {
  let seed = tint.x;
  let radius = tint.y;
  let alt = tint.z;
  let omega = (0.14 + 0.05 * fract(seed * 5.7)) * aura.u_birdMotion;
  let theta = aura.u_birdTime * omega + seed * 6.2831853;
  let center = vec3<f32>(-22.0 + 22.0 * sin(seed * 19.3), alt, -64.0 + 10.0 * cos(seed * 13.7));
  let px = center.x + cos(theta) * radius;
  let pz = center.z + sin(theta) * (radius * 0.62) + sin(theta * 2.0 + seed * 4.0) * (radius * 0.16);
  let py = center.y + sin(theta * 1.5 + seed * 8.0) * 2.2;
  let dxdt = -sin(theta) * radius;
  let dzdt = cos(theta) * (radius * 0.62) + 2.0 * cos(theta * 2.0 + seed * 4.0) * (radius * 0.16);
  let fwdXZ = normalize(vec2<f32>(dxdt, dzdt) + vec2<f32>(1e-5, 0.0));
  let fwd = vec3<f32>(fwdXZ.x, 0.0, fwdXZ.y);
  let right = vec3<f32>(-fwd.z, 0.0, fwd.x);
  let up = vec3<f32>(0.0, 1.0, 0.0);

  let cycle = aura.u_birdTime * (4.6 + 1.4 * fract(seed * 3.1)) * aura.u_birdMotion + seed * 29.0;
  let flapGate = smoothstep(0.15, 0.7, 0.5 + 0.5 * sin(aura.u_birdTime * 0.55 * aura.u_birdMotion + seed * 17.0));
  let span = abs(a_uv.x - 0.5) * 2.0;
  let flapY = sin(cycle - span * 0.75) * 0.34 * span * span * (0.30 + 0.70 * flapGate);
  let bank = 0.24 * sin(theta + seed * 3.0);
  let cb = cos(bank);
  let sb = sin(bank);
  var lp = a_position;
  lp.y = lp.y + flapY;
  let banked = vec3<f32>(lp.x * cb - lp.y * sb, lp.x * sb + lp.y * cb, lp.z);
  let ln = normalize(vec3<f32>(a_normal.x * cb - a_normal.y * sb, a_normal.x * sb + a_normal.y * cb, a_normal.z));

  let wpos = vec3<f32>(px, py, pz) + right * banked.x + up * banked.y + fwd * banked.z;
  let wnrm = normalize(right * ln.x + up * ln.y + fwd * ln.z);
  let wp = aura.u_modelMatrix * vec4<f32>(wpos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: BirdOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_modelMatrix * vec4<f32>(wnrm, 0.0)).xyz);
  out.uv = a_uv;
  out.seed = seed;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const BIRD_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vBirdWorld: vec3<f32>,
  @location(1) vBirdNormal: vec3<f32>,
  @location(2) vBirdUv: vec2<f32>,
  @location(3) vBirdSeed: f32
) -> @location(0) vec4<f32> {
  var N = normalize(vBirdNormal);
  let V = normalize(aura.u_cameraPosition - vBirdWorld);
  if (dot(N, V) < 0.0) { N = -N; }
  let L = normalize(aura.u_sunDir);
  let span = abs(vBirdUv.x - 0.5) * 2.0;
  let dorsal = mix(vec3<f32>(0.08, 0.10, 0.16), vec3<f32>(0.16, 0.15, 0.18), fract(vBirdSeed * 7.3));
  let ventral = vec3<f32>(0.76, 0.72, 0.62);
  let baseCol = mix(ventral, dorsal, smoothstep(-0.2, 0.4, vBirdNormal.y) * 0.78 + span * 0.22);
  let ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  let rim = pow(max(1.0 - max(dot(N, V), 0.0), 1e-30), 2.5) * 0.45;
  var lit = baseCol * (aura.u_skyCol * 0.45 + aura.u_sunCol * aura.u_sunGain * (0.85 * ndl)) + aura.u_sunCol * rim * 0.35;
  let dist = length(aura.u_cameraPosition - vBirdWorld);
  let fogT = smoothstep(92.0, 360.0, dist) * (1.0 - exp(-pow(max(aura.u_fogDensity * max(0.0, dist - 92.0) * 1.25, 1e-30), 2.0)));
  lit = mix(lit, aura.u_fogCol, clamp(fogT, 0.0, 0.72));
  return vec4<f32>(lit, 1.0);
}`;

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export interface BotanicalTreeTemplate {
  readonly trunk: AuraCustomGeometrySpec;
  readonly leaves: AuraCustomGeometrySpec;
  readonly barkMaterial: AuraMaterialSpec;
  readonly leavesMaterial: AuraMaterialSpec;
  readonly height: number;
}

const TREE_CACHE = new Map<string, BotanicalTreeTemplate>();

function measureMaxY(a: Float32Array, b: Float32Array): number {
  let maxY = 1.0;
  for (let i = 1; i < a.length; i += 3) if (a[i]! > maxY) maxY = a[i]!;
  for (let i = 1; i < b.length; i += 3) if (b[i]! > maxY) maxY = b[i]!;
  return maxY;
}

/**
 * Cached procedural botanical tree template (`world.tree`) exposing real paired GLSL + WGSL
 * species-aware alpha-cutout multi-leaflet SDF sprays (`barkMaterial`, `leavesMaterial`) with
 * dappled shadow-depth cutouts, hemispherical crown normals, inner-crown AO, and golden SSS.
 */
export function cachedBotanicalTree(
  species: TreeSpecies,
  season: TreeSeason,
  seed: number,
  options: { readonly reducedMotion?: boolean; readonly castShadow?: boolean } = {}
): BotanicalTreeTemplate {
  const reducedMotion = options.reducedMotion === true;
  const castShadow = options.castShadow !== false;
  const key = `${species}:${season}:${seed}:${reducedMotion ? 0 : 1}:${castShadow ? 1 : 0}`;
  let entry = TREE_CACHE.get(key);
  if (!entry) {
    const built = world.tree({
      species,
      season,
      wind: reducedMotion ? 0.18 : 0.88,
      seed,
      castShadow,
      materialOptions: {
        windDirection: WIND_DIR,
        windStrength: reducedMotion ? 0.08 : 0.36,
        sunDirection: [-0.73, 0.56, 0.39],
        sunColor: [1.35, 1.06, 0.62],
        skyColor: [0.54, 0.72, 0.92],
        castShadow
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
      leavesMaterial: built.materials.leaves,
      height: measureMaxY(trunk.positions, leaves.positions)
    };
    TREE_CACHE.set(key, entry);
  }
  return entry;
}

/** Syncs every mounted `world.tree` botanical node's sun & sky uniforms to the active daylight frame. */
export function syncBotanicalTreeDaylight(
  app: AuraApp,
  runtimeIds: readonly string[],
  daylight: DaylightFrame
): void {
  const sunCol = [
    daylight.sunColor[0] * daylight.sunIntensity,
    daylight.sunColor[1] * daylight.sunIntensity,
    daylight.sunColor[2] * daylight.sunIntensity
  ] as const;
  for (const id of runtimeIds) {
    const handle = app.nodes.get(id);
    if (!handle) continue;
    handle.setUniform?.("u_sunDirection", daylight.sunDir);
    handle.setUniform?.("u_sunColor", sunCol);
    handle.setUniform?.("u_skyColor", daylight.hemiSky);
  }
}

/**
 * Multi-species botanical valley & far-shore groves (`world.tree`) using real alpha-cutout
 * multi-leaflet SDF sprays (`built.materials.bark` & `built.materials.leaves`) with dappled shadow casting.
 * Every placement stays clear of the walking path, letters, belltower, jetty, and follow-camera sightlines.
 */
export function buildHillsideGroveNodes(
  reducedMotion: boolean,
  shadows = true,
  collectRuntimeIds?: string[]
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const pineEmerald = cachedBotanicalTree("pine", "summer", 512, { reducedMotion, castShadow: shadows });
  const pineAutumn = cachedBotanicalTree("pine", "autumn", 547, { reducedMotion, castShadow: shadows });
  const aspenGoldA = cachedBotanicalTree("aspen", "autumn", 619, { reducedMotion, castShadow: shadows });
  const aspenGoldB = cachedBotanicalTree("aspen", "autumn", 673, { reducedMotion, castShadow: shadows });
  const oakSummer = cachedBotanicalTree("oak", "summer", 719, { reducedMotion, castShadow: shadows });
  const ashAutumn = cachedBotanicalTree("ash", "autumn", 761, { reducedMotion, castShadow: shadows });

  // Format: [x, z, scale, yOverride?] — far-shore groves (z < -90) sit along the elevated far headland ridge
  type Spot = readonly [number, number, number, number?];

  const pineEmeraldSpots: readonly Spot[] = [
    // Western & eastern valley ridges + outer tarn shoreline pockets
    [-66, 18, 1.08], [-70, 4, 1.18], [-64, -10, 1.02], [-56, -22, 0.96],
    [-48, 29, 1.14], [-22, 33, 1.10], [6, 35, 1.16], [34, 32, 1.12],
    [62, 22, 1.08], [68, 8, 1.18], [66, -8, 1.06], [62, -18, 1.02],
    // Far-shore coastal highland conifer clusters visible directly across the lake (including island front cove)
    [-82, -110, 1.25, SEA_LEVEL + 2.8], [-58, -114, 1.32, SEA_LEVEL + 3.2], [-50, -106, 1.15, SEA_LEVEL + 1.5],
    [-40, -110, 1.22, SEA_LEVEL + 2.2], [-34, -106, 1.12, SEA_LEVEL + 1.4], [-26, -118, 1.28, SEA_LEVEL + 3.4],
    [-12, -109, 1.18, SEA_LEVEL + 2.1], [4, -114, 1.22, SEA_LEVEL + 3.2],
    [32, -118, 1.34, SEA_LEVEL + 3.6], [66, -116, 1.26, SEA_LEVEL + 3.4]
  ];

  const pineAutumnSpots: readonly Spot[] = [
    [-72, -14, 1.12], [-58, 26, 1.06], [-34, 34, 1.14], [18, 36, 1.10],
    [48, 30, 1.08], [72, 14, 1.16], [56, -20, 0.98],
    // Far shore conifer depth behind the viaduct & island
    [-70, -124, 1.35, SEA_LEVEL + 4.4], [-14, -124, 1.30, SEA_LEVEL + 4.2],
    [48, -126, 1.38, SEA_LEVEL + 4.5], [82, -120, 1.32, SEA_LEVEL + 4.0]
  ];

  const aspenGoldASpots: readonly Spot[] = [
    // Luminous golden autumn aspens framing the mid-ground ridges, tarn corners & chapel approach
    [-58, 22, 0.98], [-42, 26, 1.05], [-10, 31, 1.02], [20, 30, 1.04],
    [46, 26, 0.98], [58, 14, 1.08], [58, 2, 0.96], [-54, -4, 0.94],
    [54, -12, 0.96], [-44, -20, 0.92],
    // Far-shore glowing golden autumn aspen stands mirrored in the tarn!
    [-64, -110, 1.22, SEA_LEVEL + 2.8], [-46, -111, 1.20, SEA_LEVEL + 2.6], [-41, -106, 1.08, SEA_LEVEL + 1.5],
    [-30, -108, 1.16, SEA_LEVEL + 2.0], [-22, -107, 1.12, SEA_LEVEL + 1.6], [-16, -111, 1.26, SEA_LEVEL + 2.8],
    [10, -115, 1.24, SEA_LEVEL + 3.2], [38, -114, 1.28, SEA_LEVEL + 3.2],
    [60, -113, 1.20, SEA_LEVEL + 3.0]
  ];

  const aspenGoldBSpots: readonly Spot[] = [
    [-62, 10, 0.96], [-30, 29, 1.02], [36, 26, 0.96], [62, 0, 1.02],
    [-48, -16, 0.90], [42, -18, 0.94],
    // Far-shore secondary golden accents beside the ancient stone viaduct
    [-76, -116, 1.24, SEA_LEVEL + 3.9], [-2, -118, 1.22, SEA_LEVEL + 4.0],
    [22, -118, 1.30, SEA_LEVEL + 4.1], [52, -118, 1.26, SEA_LEVEL + 4.0],
    [76, -116, 1.22, SEA_LEVEL + 3.8]
  ];

  const oakSummerSpots: readonly Spot[] = [
    // Deep emerald sunlit oaks anchoring valley shoulders & sanctuary overlook (clear of BELL, path & camera!)
    [-62, -2, 0.96], [-38, 28, 1.02], [2, 32, 1.06], [42, 24, 0.98],
    [60, 10, 1.04], [60, -4, 0.94], [-52, 16, 0.92],
    // Far-shore broad emerald oaks breaking up the skyline
    [-52, -113, 1.28, SEA_LEVEL + 3.6], [-22, -115, 1.24, SEA_LEVEL + 3.8],
    [14, -113, 1.30, SEA_LEVEL + 3.7], [46, -115, 1.26, SEA_LEVEL + 3.9]
  ];

  const ashAutumnSpots: readonly Spot[] = [
    // Warm amber-russet highland ash accents along the valley bowl & far viaduct ridge
    [-64, 24, 1.02], [-18, 32, 1.04], [28, 30, 1.02], [64, 18, 1.06],
    [-58, -18, 0.95], [58, -16, 0.96],
    [-36, -119, 1.26, SEA_LEVEL + 4.0], [28, -121, 1.28, SEA_LEVEL + 4.2],
    [70, -118, 1.24, SEA_LEVEL + 3.9]
  ];

  const toTransforms = (spots: readonly Spot[], salt: number): AuraTransformSpec[] =>
    spots
      .filter(([x, z]) => {
        if (z < -60) return true; // far shore across lake
        if (Math.hypot(x - START.x, z - START.z) < 9) return false;
        if (Math.hypot(x - BELL.x, z - BELL.z) < 8) return false;
        if (LETTERS.some((l) => Math.hypot(x - l.x, z - l.z) < 6.5)) return false;
        if (x > -52 && x < 58 && Math.abs(z - pathZ(x)) < 4.5) return false;
        return true;
      })
      .map(([x, z, sc, yOverride], i) => ({
        position: [x, (yOverride ?? terrainHeight(x, z)) - 0.18, z] as const,
        rotation: [0, hashDet(i * 17 + salt) * Math.PI * 2, 0] as const,
        scale: [sc, sc, sc] as const
      }));

  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  const mountGrove = (idPrefix: string, tpl: BotanicalTreeTemplate, spots: readonly Spot[], salt: number): void => {
    const tf = toTransforms(spots, salt);
    if (tf.length === 0) return;
    const trunkId = `${idPrefix}-trunk`;
    const leavesId = `${idPrefix}-leaves`;
    collectRuntimeIds?.push(trunkId, leavesId);
    nodes.push(
      instances.custom(tpl.trunk, {
        name: trunkId,
        transforms: tf,
        material: tpl.barkMaterial,
        castShadow: shadows,
        receiveShadow: true
      }).runtime({ id: trunkId }),
      instances.custom(tpl.leaves, {
        name: leavesId,
        transforms: tf,
        material: tpl.leavesMaterial,
        castShadow: shadows,
        receiveShadow: true
      }).runtime({ id: leavesId })
    );
  };

  mountGrove("hillside-pines-emerald", pineEmerald, pineEmeraldSpots, 7);
  mountGrove("hillside-pines-autumn", pineAutumn, pineAutumnSpots, 13);
  mountGrove("hillside-aspens-gold-a", aspenGoldA, aspenGoldASpots, 23);
  mountGrove("hillside-aspens-gold-b", aspenGoldB, aspenGoldBSpots, 31);
  mountGrove("hillside-oaks-summer", oakSummer, oakSummerSpots, 41);
  mountGrove("hillside-ash-autumn", ashAutumn, ashAutumnSpots, 53);

  return nodes;
}

export interface MeadowInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  update(app: AuraApp, x: number, z: number, dirX: number, dirZ: number, moved: boolean, dt: number, time: number, daylight: DaylightFrame): void;
  reset(): void;
}

/**
 * Interactive 14,000-blade GPU highland meadow grass (`world.interactiveGrass`) synced to `wind.ts`
 * gust waves and cloud shadows, stamped live by the walker's footsteps every frame in 1 draw call.
 */
export function createMeadowInteractiveGrass(density = 1): MeadowInteractiveGrassRuntime {
  const count = Math.max(3500, Math.round(14000 * Math.max(0.4, Math.min(1, density))));
  const grass = world.interactiveGrass({
    id: "bellkeeper-meadow-grass",
    count,
    radius: 26,
    bladeHeight: [0.24, 0.54],
    wind: { direction: WIND_DIR, strength: 0.72, gustFrequency: 0.14 },
    wildflowers: 0.21,
    interactive: true,
    heightAt: terrainHeight
  });

  const positions = new Float32Array(count * 5 * 3);
  const normals = new Float32Array(count * 5 * 3);
  const uvs = new Float32Array(count * 5 * 2);
  const indices = new Uint32Array(count * 9);

  let placed = 0;
  let attempt = 0;
  while (placed < count && attempt < count * 5) {
    const idx = attempt++;
    // Concentrate 25% right in the hero foreground meadow, 45% along the main walk, 30% across the outer valley
    const lane = idx % 4;
    const cx = lane === 0 ? -36 + hashDet(idx * 3 + 1) * 44 : lane < 3 ? -46 + hashDet(idx * 3 + 1) * 98 : -56 + hashDet(idx * 3 + 1) * 112;
    const cz = lane === 0 ? -8.5 + hashDet(idx * 3 + 2) * 24 : lane < 3 ? -13.5 + hashDet(idx * 3 + 2) * 28 : -14 + hashDet(idx * 3 + 2) * 36;
    const gy = terrainHeight(cx, cz);
    if (gy < SEA_LEVEL + 0.32) continue;
    const pathGap = Math.abs(cz - pathZ(cx));
    if (pathGap < 0.72) continue;
    if (pathGap < 1.15 && hashDet(idx * 17 + 9) < 0.45) continue;
    if (streamInfo(cx, cz).dist < 1.45) continue;
    if (Math.hypot(cx - START.x, cz - START.z) < 0.72) continue;

    const yaw = hashDet(idx * 5 + 3) * Math.PI * 2;
    const hHash = hashDet(idx * 7 + 4);
    const vergeScale = pathGap < 1.25 ? 0.62 : 1.0;
    const height = (0.28 + hHash * 0.34) * vergeScale;
    const halfW = 0.032 + hashDet(idx * 11 + 5) * 0.022;
    const curve = 0.06 + hashDet(idx * 13 + 6) * 0.10;
    const rightX = Math.cos(yaw);
    const rightZ = Math.sin(yaw);
    const leanX = -rightZ * curve;
    const leanZ = rightX * curve;
    const nLen = Math.hypot(-rightZ, 0.52, rightX) || 1;
    const nx = -rightZ / nLen;
    const ny = 0.52 / nLen;
    const nz = rightX / nLen;

    const vBase = placed * 5;
    const pOff = vBase * 3;
    const uOff = vBase * 2;
    const iOff = placed * 9;

    positions[pOff] = cx - rightX * halfW;
    positions[pOff + 1] = gy - 0.025;
    positions[pOff + 2] = cz - rightZ * halfW;

    positions[pOff + 3] = cx + rightX * halfW;
    positions[pOff + 4] = gy - 0.025;
    positions[pOff + 5] = cz + rightZ * halfW;

    positions[pOff + 6] = cx - rightX * (halfW * 0.54) + leanX * 0.36;
    positions[pOff + 7] = gy + height * 0.54;
    positions[pOff + 8] = cz - rightZ * (halfW * 0.54) + leanZ * 0.36;

    positions[pOff + 9] = cx + rightX * (halfW * 0.54) + leanX * 0.36;
    positions[pOff + 10] = gy + height * 0.54;
    positions[pOff + 11] = cz + rightZ * (halfW * 0.54) + leanZ * 0.36;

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

  const nodeId = "meadow-interactive-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: MEADOW_GRASS_VERTEX_GLSL, fragment: MEADOW_GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: MEADOW_GRASS_VERTEX_WGSL, fragment: MEADOW_GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [WIND_DIR[0], WIND_DIR[1], 0.72, 0.14] },
          grassTime: { type: "f32", value: 0 },
          turfCalm: { type: "f32", value: 0 },
          sunDir: { type: "vec3", value: [-0.73, 0.56, 0.39] },
          sunCol: { type: "vec3", value: [1.0, 0.78, 0.45] },
          sunGain: { type: "f32", value: 1.42 },
          skyCol: { type: "vec3", value: [0.48, 0.66, 0.87] },
          gndCol: { type: "vec3", value: [0.032, 0.045, 0.058] },
          fogCol: { type: "vec3", value: [0.34, 0.55, 0.72] },
          fogDensity: { type: "f32", value: 0.001 },
          cloudShadowAmt: { type: "f32", value: 0.34 }
        },
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  return {
    nodeId,
    node,
    grass,
    update(app, x, z, dirX, dirZ, moved, dt, time, daylight) {
      grass.stamp(x, z, moved ? 0.98 : 0.68, dirX, dirZ, moved ? 0.94 : 0.42);
      grass.step(Math.max(0, Math.min(0.1, dt)), [x, z]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      const handle = app.nodes.get(nodeId);
      if (handle) {
        handle.setUniform?.("grassTime", time);
        handle.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
        handle.setUniform?.("sunDir", daylight.sunDir);
        handle.setUniform?.("sunCol", daylight.sunColor);
        handle.setUniform?.("sunGain", daylight.sunIntensity);
        handle.setUniform?.("skyCol", daylight.hemiSky);
        handle.setUniform?.("gndCol", daylight.hemiGround);
        handle.setUniform?.("fogCol", daylight.fogColor);
        handle.setUniform?.("fogDensity", daylight.fogDensity);
        handle.setUniform?.("cloudShadowAmt", daylight.cloudShadow);
      }
    },
    reset() {
      grass.handle.state.reset(true);
      stateTex.needsUpdate = true;
    }
  };
}

export interface HighlandBirdFlockRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  update(app: AuraApp, time: number, motionScale: number, daylight: DaylightFrame): void;
}

/**
 * 1-draw-call GPU soaring highland swallow flock wheeling gracefully above the tarn and belltower
 * (paired GLSL ES 3.00 + WGSL, zero external GLBs).
 */
export function createHighlandBirdFlock(count = 18): HighlandBirdFlockRuntime {
  // Each bird: 7 vertices forming swept left/right wings + streamlined body + forked swallow tail (4 triangles)
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const tint: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const seed = hashDet(i * 19 + 101);
    const scale = 0.62 + hashDet(i * 23 + 17) * 0.30;
    const radius = 14 + hashDet(i * 29 + 7) * 20;
    const alt = 9.5 + hashDet(i * 31 + 11) * 6.5;
    const base = i * 7;

    // Local bird mesh: +Z forward, +X right wing, +Y up
    const localVerts: readonly (readonly [number, number, number, number, number])[] = [
      [0, 0.02 * scale, 0.56 * scale, 0.5, 1.0],             // 0: beak / nose
      [0, -0.02 * scale, -0.46 * scale, 0.5, 0.0],           // 1: tail fork base
      [-0.58 * scale, 0.04 * scale, 0.14 * scale, 0.22, 0.65], // 2: left inner wing
      [-1.18 * scale, 0.02 * scale, -0.18 * scale, 0.0, 0.42], // 3: left wingtip
      [0.58 * scale, 0.04 * scale, 0.14 * scale, 0.78, 0.65],  // 4: right inner wing
      [1.18 * scale, 0.02 * scale, -0.18 * scale, 1.0, 0.42],  // 5: right wingtip
      [0, 0.0, -0.78 * scale, 0.5, 0.0]                      // 6: tail tip
    ];
    for (const [vx, vy, vz, u, v] of localVerts) {
      positions.push(vx, vy, vz);
      normals.push(0, 1, 0);
      uvs.push(u, v);
      tint.push(seed, radius, alt);
    }
    // Left inner wing, left outer wing, right inner wing, right outer wing, tail wedge
    indices.push(
      base + 0, base + 2, base + 1,
      base + 2, base + 3, base + 1,
      base + 0, base + 1, base + 4,
      base + 4, base + 1, base + 5,
      base + 1, base + 2, base + 6,
      base + 1, base + 6, base + 4
    );
  }

  const flockGeo = geometry.dynamic({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: new Uint32Array(indices),
    attributes: { tint: { itemSize: 3, data: Float32Array.from(tint) } }
  });

  const nodeId = "highland-bird-flock";
  const node = geometry
    .custom(flockGeo, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: BIRD_VERTEX_GLSL, fragment: BIRD_FRAGMENT_GLSL },
        wgsl: { vertex: BIRD_VERTEX_WGSL, fragment: BIRD_FRAGMENT_WGSL },
        uniforms: {
          birdTime: { type: "f32", value: 0 },
          birdMotion: { type: "f32", value: 1 },
          sunDir: { type: "vec3", value: [-0.73, 0.56, 0.39] },
          sunCol: { type: "vec3", value: [1.0, 0.78, 0.45] },
          sunGain: { type: "f32", value: 1.42 },
          skyCol: { type: "vec3", value: [0.48, 0.66, 0.87] },
          fogCol: { type: "vec3", value: [0.34, 0.55, 0.72] },
          fogDensity: { type: "f32", value: 0.001 }
        },
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  return {
    nodeId,
    node,
    update(app, time, motionScale, daylight) {
      const handle = app.nodes.get(nodeId);
      if (!handle) return;
      handle.setUniform?.("birdTime", time);
      handle.setUniform?.("birdMotion", motionScale);
      handle.setUniform?.("sunDir", daylight.sunDir);
      handle.setUniform?.("sunCol", daylight.sunColor);
      handle.setUniform?.("sunGain", daylight.sunIntensity);
      handle.setUniform?.("skyCol", daylight.hemiSky);
      handle.setUniform?.("fogCol", daylight.fogColor);
      handle.setUniform?.("fogDensity", daylight.fogDensity);
    }
  };
}

/* ========================================================================== */
/* Aura3D 6.4.2 Living Worlds Ecosystem for Bellkeeper's Walk                 */
/* (`world.flock`, `world.flowerMeadow`, `world.leaves`, `world.fireflies`,   */
/*  `world.understory`)                                                       */
/* ========================================================================== */

export interface BellkeeperLivingWorldsRuntime {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  update(app: AuraApp, dt: number, motionScale: number, daylight: DaylightFrame): void;
}

function buildFernClusterGeometry(): AuraCustomGeometrySpec {
  // 5 radiating arched mossy fern fronds (low-poly 10 tris per cluster, 1 instanced draw call)
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const fronds = 5;
  for (let f = 0; f < fronds; f += 1) {
    const ang = (f / fronds) * Math.PI * 2 + 0.31;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rx = -sa;
    const rz = ca;
    const base = positions.length / 3;
    const w = 0.14;
    const mid = 0.34;
    const tip = 0.62;
    positions.push(
      rx * -0.04, 0.0, rz * -0.04,
      rx * 0.04, 0.0, rz * 0.04,
      ca * mid - rx * w, 0.24, sa * mid - rz * w,
      ca * mid + rx * w, 0.24, sa * mid + rz * w,
      ca * tip, 0.14, sa * tip
    );
    for (let k = 0; k < 5; k += 1) {
      normals.push(ca * 0.25, 0.96, sa * 0.25);
    }
    uvs.push(0.3, 0, 0.7, 0, 0, 0.55, 1, 0.55, 0.5, 1);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  return geometry.define({ positions, normals, uvs, indices });
}

export function createBellkeeperLivingWorlds(density = 1): BellkeeperLivingWorldsRuntime {
  const scaleD = Math.max(0.5, Math.min(1, density));
  const swallowCount = Math.max(16, Math.round(24 * scaleD));
  const leafCount = Math.max(40, Math.round(64 * scaleD));
  const fireflyCount = Math.max(40, Math.round(60 * scaleD));
  const flowerTarget = Math.max(250, Math.round(340 * scaleD));

  // 1. Valley swallows (`world.flock`)
  const swallows = world.flock({
    id: "bellkeeper-valley-swallows",
    preset: "birds",
    count: swallowCount,
    bounds: { min: [-44, 6.5, -24], max: [44, 15.5, 16] },
    species: 2,
    wingFlapSpeed: 7.2,
    minSpeed: 5.5,
    maxSpeed: 10.5,
    seed: 64200
  });
  const swallowMesh = swallows.handle.mesh;
  const swallowGeo = geometry.define({
    positions: swallowMesh.positions,
    normals: swallowMesh.normals,
    uvs: swallowMesh.uvs,
    indices: Array.from(swallowMesh.indices)
  });
  const swallowTf: AuraTransformSpec[] = new Array(swallowCount);
  const fillSwallows = (): AuraTransformSpec[] => {
    const sys = swallows.system;
    for (let i = 0; i < sys.count; i += 1) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      const phase = sys.wingPhases[i] ?? 0;
      const sc = 0.72 + (i % 3) * 0.08;
      swallowTf[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
        rotation: [-Math.atan2(vy, horiz) * 0.65, Math.atan2(vx, vz), Math.sin(phase * 0.5) * 0.18],
        scale: [sc, sc * (0.68 + 0.38 * Math.sin(phase)), sc]
      };
    }
    return swallowTf;
  };
  const swallowColors = Array.from({ length: swallowCount }, (_, i) =>
    i % 2 === 0 ? "#2d3b54" : "#44546f"
  );
  const swallowsNode = instances
    .custom(swallowGeo, {
      name: "bellkeeper-valley-swallows",
      material: material.pbr({ name: "valley swallow plumage", color: "#ffffff", roughness: 0.68, metalness: 0 }),
      transforms: fillSwallows(),
      colors: swallowColors,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "bellkeeper-valley-swallows" });

  // 2. Alpine wildflowers (`world.flowerMeadow`)
  const meadow = world.flowerMeadow({
    id: "bellkeeper-alpine-meadow",
    budget: 1024,
    species: 5,
    worldExtent: 84,
    originX: 0,
    originZ: 2,
    windStrength: 0.65,
    seed: 64201,
    heightAt: terrainHeight
  });
  const flowerTf: AuraTransformSpec[] = [];
  const flowerColors: string[] = [];
  const alpinePalette = ["#f7dd54", "#faf3e3", "#7aa9f5", "#b28be8", "#f28fb4"] as const;
  for (let tx = 0; tx < 32 && flowerTf.length < flowerTarget; tx += 1) {
    for (let tz = 0; tz < 32 && flowerTf.length < flowerTarget; tz += 2) {
      const sample = meadow.handle.sampleFlower(tx, tz, 0, 0);
      const x = sample.worldX;
      const z = sample.worldZ;
      if (z < -12.5 || z > 22 || Math.abs(x) > 52) continue;
      if (sample.worldY < SEA_LEVEL + 0.45) continue;
      if (Math.abs(z - pathZ(x)) < 1.25) continue;
      if (streamInfo(x, z).dist < 1.55) continue;
      if (Math.hypot(x - START.x, z - START.z) < 2.2 || Math.hypot(x - BELL.x, z - BELL.z) < 3.0) continue;
      const sc = Math.max(0.065, Math.min(0.14, sample.height * 0.24));
      flowerTf.push({
        position: [x, sample.worldY + sc * 0.42, z],
        rotation: [sample.windBendZ * 0.35, sample.yawRad, -sample.windBendX * 0.35],
        scale: [sc * 1.35, sc * 0.78, sc * 1.35]
      });
      flowerColors.push(alpinePalette[sample.speciesIndex % alpinePalette.length]!);
    }
  }
  const flowersNode = instances.sphere({
    name: "bellkeeper-alpine-wildflowers",
    size: [1, 1, 1],
    material: material.pbr({ name: "alpine wildflower petals", color: "#ffffff", roughness: 0.70, metalness: 0 }),
    transforms: flowerTf,
    colors: flowerColors,
    params: { widthSegments: 7, heightSegments: 5 },
    castShadow: false,
    receiveShadow: true
  });

  // 3. Golden windblown leaves (`world.leaves`)
  const leaves = world.leaves({
    id: "bellkeeper-golden-leaves",
    preset: "autumn",
    count: leafCount,
    windTurbulence: 1.05,
    swirlRadius: 34,
    height: 9.5,
    windDirection: [WIND_DIR[0], -0.06, WIND_DIR[1]],
    seed: 64202
  });
  const leafTf: AuraTransformSpec[] = new Array(leafCount);
  const fillLeaves = (): AuraTransformSpec[] => {
    const f = leaves.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const wx = f.positions[i3]!;
      const wz = f.positions[i3 + 2]! + 2.0;
      const wy = Math.max(terrainHeight(wx, wz) + 0.35, f.positions[i3 + 1]!);
      const sz = (f.sizes[i] ?? 0.11) * 1.4;
      leafTf[i] = {
        position: [wx, wy, wz],
        rotation: [f.rotations[i3]!, f.rotations[i3 + 1]!, f.rotations[i3 + 2]!],
        scale: [sz * 1.45, sz * 0.22, sz]
      };
    }
    return leafTf;
  };
  const leafColors = Array.from({ length: leafCount }, (_, i) =>
    i % 3 === 0 ? "#f2b830" : i % 3 === 1 ? "#e89228" : "#ffd66b"
  );
  const leavesNode = instances
    .box({
      name: "bellkeeper-golden-leaves",
      size: [1, 1, 1],
      material: material.pbr({ name: "windblown golden leaves", color: "#ffffff", roughness: 0.62, metalness: 0 }),
      transforms: fillLeaves(),
      colors: leafColors,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "bellkeeper-golden-leaves" });

  // 4. Dusk meadow glow fireflies (`world.fireflies`)
  const fireflies = world.fireflies({
    id: "bellkeeper-dusk-fireflies",
    count: fireflyCount,
    color: "#ffe074",
    syncPulse: 1.75,
    area: [56, 3.0, 26],
    baseFrequency: 2.0,
    frequencySpread: 0.35,
    pulseSharpness: 2.5,
    seed: 64203
  });
  const ffTf: AuraTransformSpec[] = new Array(fireflyCount);
  const fillFireflies = (glowGain: number): AuraTransformSpec[] => {
    const f = fireflies.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const wx = f.positions[i3]!;
      const wz = f.positions[i3 + 2]! + 2.0;
      const wy = Math.max(SEA_LEVEL + 0.4, terrainHeight(wx, wz)) + 0.45 + f.positions[i3 + 1]!;
      const pulse = (0.35 + 0.85 * (f.intensities[i] ?? 0.5)) * glowGain;
      const sz = (f.sizes[i] ?? 0.085) * 0.62 * pulse;
      ffTf[i] = { position: [wx, wy, wz], scale: [sz, sz, sz] };
    }
    return ffTf;
  };
  const firefliesNode = instances
    .sphere({
      name: "bellkeeper-dusk-fireflies",
      size: [1, 1, 1],
      material: material.emissive({
        name: "dusk meadow firefly",
        color: "#fff3b8",
        emissive: "#ffcb47",
        emissiveIntensity: 2.5
      }),
      transforms: fillFireflies(0.85),
      params: { widthSegments: 6, heightSegments: 4 },
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "bellkeeper-dusk-fireflies" });

  // 5. Mossy fern clusters along paths (`world.understory`)
  const understory = world.understory({
    id: "bellkeeper-path-understory",
    ferns: Math.max(120, Math.round(160 * scaleD)),
    shrubs: Math.max(36, Math.round(48 * scaleD)),
    hangingIvy: false,
    area: [88, 30],
    seed: 64204,
    heightAt: terrainHeight
  });
  const fernTf: AuraTransformSpec[] = [];
  const fernColors: string[] = [];
  const toHex = (rgb: readonly [number, number, number]): string =>
    "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0")).join("");

  for (const fern of understory.field.ferns) {
    const x = fern.position[0];
    // Anchor ferns organically right along both mossy verges of the walking path
    const side = fern.yaw > Math.PI ? 1 : -1;
    const vergeOffset = side * (1.28 + ((Math.abs(Math.sin(fern.yaw * 7.3)) * 2.4)));
    const z = pathZ(x) + vergeOffset;
    const y = terrainHeight(x, z);
    if (y < SEA_LEVEL + 0.35 || Math.abs(x) > 52) continue;
    if (streamInfo(x, z).dist < 1.25) continue;
    if (Math.hypot(x - START.x, z - START.z) < 2.2 || Math.hypot(x - BELL.x, z - BELL.z) < 3.0) continue;
    const sc = fern.scale * 0.72;
    fernTf.push({
      position: [x, y - 0.03, z],
      rotation: [0, fern.yaw, 0],
      scale: [sc, sc * 0.85, sc]
    });
    fernColors.push(toHex(fern.tint));
  }
  for (const shrub of understory.field.shrubs) {
    const x = shrub.position[0];
    const side = shrub.yaw > Math.PI ? 1 : -1;
    const z = pathZ(x) + side * (2.6 + Math.abs(Math.cos(shrub.yaw * 5.1)) * 3.8);
    const y = terrainHeight(x, z);
    if (y < SEA_LEVEL + 0.4 || Math.abs(x) > 52) continue;
    if (streamInfo(x, z).dist < 1.4) continue;
    const sc = shrub.scale * 0.62;
    fernTf.push({
      position: [x, y - 0.04, z],
      rotation: [0, shrub.yaw, 0],
      scale: [sc * 1.15, sc * 0.95, sc * 1.15]
    });
    fernColors.push(toHex(shrub.tint));
  }
  const understoryNode = instances.custom(buildFernClusterGeometry(), {
    name: "bellkeeper-path-understory",
    material: material.pbr({ name: "mossy path ferns", color: "#ffffff", roughness: 0.82, metalness: 0, doubleSided: true }),
    transforms: fernTf,
    colors: fernColors,
    castShadow: false,
    receiveShadow: true
  });

  return {
    nodes: [swallowsNode, flowersNode, leavesNode, firefliesNode, understoryNode],
    update(app, dt, motionScale, daylight) {
      const stepDt = Math.max(0, Math.min(0.05, dt)) * Math.max(0.2, motionScale);
      if (stepDt <= 0) return;
      swallows.step(stepDt);
      leaves.step(stepDt);
      fireflies.step(stepDt);
      understory.step(stepDt, WIND_DIR[0], WIND_DIR[1]);
      // Fireflies intensify smoothly as evening lanterns come on
      const glowGain = 0.72 + 0.65 * (daylight.lanterns ?? 0);
      app.nodes.get("bellkeeper-valley-swallows")?.setInstances(fillSwallows());
      app.nodes.get("bellkeeper-golden-leaves")?.setInstances(fillLeaves());
      app.nodes.get("bellkeeper-dusk-fireflies")?.setInstances(fillFireflies(glowGain));
    }
  };
}
