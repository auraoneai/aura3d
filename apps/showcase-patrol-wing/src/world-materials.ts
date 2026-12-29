// Patrol Wing world materials: paired GLSL ES 3.00 + WebGPU WGSL world-space
// triplanar stratified coastal cliff rock + lush alpine turf shader.
//
// Zero UV stretching or muddy banding: steep slopes & mountain ridges evaluate
// 3-axis world-space triplanar stratified coastal limestone/granite cliff rock
// with sedimentary bedding ledges, cellular vertical fracture cracks, mossy
// upward ledges, and micro-grain relief; gentle slopes blend vibrant alpine
// meadow grass, sunlit clover ridges, deep coastal heather scrub, and darkened
// specular wet shoreline sand at sea level.
import { material, type AuraMaterialSpec } from "@aura3d/engine";

type Rgb = readonly [number, number, number];
const lin = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [c((n >> 16) & 255), c((n >> 8) & 255), c(n & 255)];
};

export interface IslandGroundPalette {
  readonly grass: string;
  readonly grassDry: string;
  readonly scrub: string;
  readonly rock: string;
  readonly rockDark: string;
  readonly sand: string;
}

export const ISLAND_GROUND_PALETTE: IslandGroundPalette = {
  grass: "#3d7a31",
  grassDry: "#86a84c",
  scrub: "#1e4524",
  rock: "#969083",
  rockDark: "#3e4248",
  sand: "#d9c294"
};

/** Relief heights (metres) of the derivative bump: rolling turf swells, tussock micro-relief, stratified cliff ledges. */
export const TERRAIN_BUMP = { meso: 1.35, micro: 0.42, strata: 0.95 } as const;
/**
 * Contrast of the cliff bedding: share of light rock in the darkest layer, what the wide and the fine layers add, and the
 * brightness in and beside a ledge crack. In a hard turn these stripes cross every part of the view up to 9 times a second,
 * so near-black cracks in pale rock are a flashing hazard (WCAG 2.3.1).
 */
export const CLIFF_BEDDING = { base: 0.5, wide: 0.34, fine: 0.1, crack: 0.74, face: 1.06 } as const;
const bumpDefines = (src: string): string => src
  .replaceAll("CLIFF_BASE", CLIFF_BEDDING.base.toFixed(2))
  .replaceAll("CLIFF_WIDE", CLIFF_BEDDING.wide.toFixed(2))
  .replaceAll("CLIFF_FINE", CLIFF_BEDDING.fine.toFixed(2))
  .replaceAll("CLIFF_CRACK", CLIFF_BEDDING.crack.toFixed(2))
  .replaceAll("CLIFF_FACE", CLIFF_BEDDING.face.toFixed(2))
  .replaceAll("TERRAIN_BUMP_MESO", TERRAIN_BUMP.meso.toFixed(2))
  .replaceAll("TERRAIN_BUMP_MICRO", TERRAIN_BUMP.micro.toFixed(2))
  .replaceAll("TERRAIN_BUMP_STRATA", TERRAIN_BUMP.strata.toFixed(2));

const GLSL_VERTEX = `out vec3 vVisWorld;
out vec3 vVisNormal;
void main() {
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vVisWorld = world.xyz;
  vVisNormal = normalMatrix * (mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const GLSL_FRAGMENT = `#include <a3d_lights>
#include <a3d_ibl>
#include <a3d_noise>
#include <a3d_ssr>
in vec3 vVisWorld;
in vec3 vVisNormal;
out vec4 outColor;

vec2 pwHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float pwHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float pwNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pwHash21(i), pwHash21(i + vec2(1.0, 0.0)), u.x),
    mix(pwHash21(i + vec2(0.0, 1.0)), pwHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float pwFbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * pwNoise2(p);
    p = rot * p * 2.05 + vec2(13.7, 8.3);
    a *= 0.5;
  }
  return v;
}

vec2 pwVoronoi(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = pwHash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return vec2(sqrt(d1), sqrt(d2) - sqrt(d1));
}

// Stratified coastal granite/limestone cliff plane evaluator -> (rgb albedo, a relief height)
vec4 pwCliffPlane(vec2 uv, float worldY) {
  float warp = pwFbm2(uv * 0.09) * 3.8 + pwFbm2(uv * 0.28) * 0.9;
  float strataCoord = worldY * 0.28 + warp * 0.42;
  float bandA = sin(strataCoord * 3.6) * 0.5 + 0.5;
  float bandB = sin(strataCoord * 9.2 + 1.1) * 0.5 + 0.5;
  float chalkVein = smoothstep(0.78, 0.94, sin(strataCoord * 2.2 + 0.5) * 0.5 + 0.5);
  float ledgeCrack = smoothstep(0.03, 0.17, abs(fract(strataCoord * 0.76) - 0.5));
  vec2 cell = pwVoronoi(vec2(uv.x * 0.18 + warp * 0.12, strataCoord * 0.62));
  float vertCrack = smoothstep(0.025, 0.16, cell.y);
  float grain = pwNoise2(uv * 1.4) * 0.55 + pwNoise2(uv * 4.8) * 0.45;

  vec3 cliffLight = groundRock * vec3(1.12, 1.09, 1.04);
  vec3 cliffWarm = groundRock * vec3(1.18, 0.98, 0.80);
  vec3 col = mix(groundRockDark, cliffLight, CLIFF_BASE + CLIFF_WIDE * bandA + CLIFF_FINE * bandB);
  col = mix(col, cliffWarm, chalkVein * 0.36 * grain);
  float crevice = min(ledgeCrack, mix(0.42, 1.0, vertCrack));
  col *= mix(CLIFF_CRACK, CLIFF_FACE, crevice) * (0.86 + 0.28 * grain);
  float h = clamp((bandA * 0.44 + bandB * 0.22 + grain * 0.34) * crevice, 0.0, 1.0);
  return vec4(col, h);
}

// True 3-axis world-space triplanar stratified coastal cliff rock
vec4 pwTriplanarCliff(vec3 p, vec3 n) {
  vec3 w = pow(abs(n) + vec3(1e-4), vec3(4.5));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec4 px = pwCliffPlane(p.zy * 0.26, p.y);
  vec4 py = pwCliffPlane(p.xz * 0.24, p.y);
  vec4 pz = pwCliffPlane(p.xy * 0.26, p.y);
  return px * w.x + py * w.y + pz * w.z;
}

vec3 pwBump(vec3 N, vec3 pos, float h) {
  vec3 dpx = dFdx(pos);
  vec3 dpy = dFdy(pos);
  float dhx = dFdx(h);
  float dhy = dFdy(h);
  vec3 r1 = cross(dpy, N);
  vec3 r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * N - grad);
}

void main() {
  vec3 N = normalize(vVisNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 V = normalize(cameraPosition - vVisWorld);
  vec3 p = vVisWorld;

  float broadNoise = pwFbm2(p.xz * 0.011 + vec2(3.1, 7.7));
  float meso = pwFbm2(p.xz * 0.055 + vec2(11.0, 2.0));
  float tussock = pwFbm2(p.xz * 0.38 + vec2(4.2, 9.1));
  float micro = pwNoise2(p.xz * 1.95) * 0.6 + pwNoise2(p.xz * 5.6) * 0.4;
  float slope = 1.0 - clamp(N.y, 0.0, 1.0);

  // Lush alpine coastal turf: emerald meadow valleys -> sunlit clover crests -> deep pine-heather hollows
  float crestDry = smoothstep(0.46, 0.80, broadNoise * 0.68 + meso * 0.32 + clamp(p.y * 0.0025, 0.0, 0.22));
  vec3 turf = mix(groundGrass, groundGrassDry, crestDry * 0.72);
  float heatherMask = smoothstep(0.56, 0.76, meso * 0.75 + (1.0 - broadNoise) * 0.35);
  turf = mix(turf, groundScrub, heatherMask * 0.48);
  // Bright alpine wildflower/clover fleck variation so grass never reads muddy
  float clover = smoothstep(0.70, 0.90, tussock * 0.6 + micro * 0.4);
  turf = mix(turf, groundGrassDry * vec3(1.16, 1.18, 0.96), clover * 0.26);
  turf *= mix(0.84, 1.15, tussock) * mix(0.90, 1.12, micro);
  // Mown-strip streaks along the runway axis near the airfield
  turf *= 1.0 + 0.06 * sin(p.z * 3.1 + micro * 1.6) * smoothstep(9.0, 4.0, abs(p.z - 17.0)) * step(-100.0, p.x) * step(p.x, 12.0);

  // Triplanar stratified coastal cliff rock + mossy upward ledges
  vec4 cliff = pwTriplanarCliff(p, N);
  vec3 rock = cliff.rgb;
  float ledgeMoss = smoothstep(0.56, 0.84, N.y) * smoothstep(0.35, 0.72, meso) * 0.52;
  rock = mix(rock, groundGrass * 0.88, ledgeMoss);

  // Crisp transition from alpine turf to exposed cliff rock on steep faces & high peaks
  float rockMix = max(
    smoothstep(0.18, 0.36, slope + (meso - 0.5) * 0.18),
    smoothstep(0.54, 0.74, broadNoise * 0.5 + meso * 0.5) * smoothstep(34.0, 82.0, p.y) * 0.85
  );
  vec3 albedo = mix(turf, rock, rockMix);

  // Sunlit beach sand + darkened specular wet capillary waterline
  float shore = 1.0 - smoothstep(0.55, 2.6 + meso * 1.35, p.y);
  vec3 sand = groundSand * (0.88 + 0.24 * micro);
  float wetFactor = 1.0 - smoothstep(0.06, 0.72, p.y);
  sand = mix(sand, sand * vec3(0.56, 0.54, 0.50), wetFactor * 0.72);
  float shoreWeight = shore * (1.0 - rockMix * 0.55);
  albedo = mix(albedo, sand, shoreWeight);

  // Coastal dark wet sea-spray zone on cliff bases near sea level
  float cliffSplash = rockMix * (1.0 - smoothstep(0.2, 3.2, p.y));
  albedo *= mix(1.0, 0.64, cliffSplash);

  float roughness = mix(mix(0.86, 0.72, rockMix), 0.18, max(shoreWeight * wetFactor, cliffSplash * 0.65));
  float relief = (meso * 0.45 + tussock * 0.55) * TERRAIN_BUMP_MESO * (1.0 - rockMix * 0.5)
    + micro * TERRAIN_BUMP_MICRO * (1.0 - shoreWeight)
    + rockMix * (cliff.a * TERRAIN_BUMP_STRATA);
  vec3 Nb = pwBump(N, vVisWorld, relief);

  vec3 color = a3dDirect(Nb, V, albedo, roughness, vVisWorld) + albedo * a3dEnvDiffuse(Nb);
  a3dWriteSsrMaterial(Nb, vVisWorld, roughness);
  outColor = vec4(color, 1.0);
}`;

const WGSL_TRIPLANAR = /* wgsl */ `
fn pwHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn pwHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn pwNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(pwHash21(i), pwHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(pwHash21(i + vec2<f32>(0.0, 1.0)), pwHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}
fn pwFbm2(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  let rot = mat2x2<f32>(0.80, 0.60, -0.60, 0.80);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * pwNoise2(p);
    p = rot * p * 2.05 + vec2<f32>(13.7, 8.3);
    a = a * 0.5;
  }
  return v;
}
fn pwVoronoi(p: vec2<f32>) -> vec2<f32> {
  let n = floor(p);
  let f = fract(p);
  var d1: f32 = 8.0;
  var d2: f32 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      let o = pwHash22(n + g);
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return vec2<f32>(sqrt(d1), sqrt(d2) - sqrt(d1));
}
fn pwCliffPlane(uv: vec2<f32>, worldY: f32, rockCol: vec3<f32>, rockDark: vec3<f32>) -> vec4<f32> {
  let warp = pwFbm2(uv * 0.09) * 3.8 + pwFbm2(uv * 0.28) * 0.9;
  let strataCoord = worldY * 0.28 + warp * 0.42;
  let bandA = sin(strataCoord * 3.6) * 0.5 + 0.5;
  let bandB = sin(strataCoord * 9.2 + 1.1) * 0.5 + 0.5;
  let chalkVein = smoothstep(0.78, 0.94, sin(strataCoord * 2.2 + 0.5) * 0.5 + 0.5);
  let ledgeCrack = smoothstep(0.03, 0.17, abs(fract(strataCoord * 0.76) - 0.5));
  let cell = pwVoronoi(vec2<f32>(uv.x * 0.18 + warp * 0.12, strataCoord * 0.62));
  let vertCrack = smoothstep(0.025, 0.16, cell.y);
  let grain = pwNoise2(uv * 1.4) * 0.55 + pwNoise2(uv * 4.8) * 0.45;

  let cliffLight = rockCol * vec3<f32>(1.12, 1.09, 1.04);
  let cliffWarm = rockCol * vec3<f32>(1.18, 0.98, 0.80);
  var col = mix(rockDark, cliffLight, CLIFF_BASE + CLIFF_WIDE * bandA + CLIFF_FINE * bandB);
  col = mix(col, cliffWarm, chalkVein * 0.36 * grain);
  let crevice = min(ledgeCrack, mix(0.42, 1.0, vertCrack));
  col = col * mix(CLIFF_CRACK, CLIFF_FACE, crevice) * (0.86 + 0.28 * grain);
  let h = clamp((bandA * 0.44 + bandB * 0.22 + grain * 0.34) * crevice, 0.0, 1.0);
  return vec4<f32>(col, h);
}
fn pwTriplanarCliff(p: vec3<f32>, n: vec3<f32>, rockCol: vec3<f32>, rockDark: vec3<f32>) -> vec4<f32> {
  var w = pow(abs(n) + vec3<f32>(1e-4), vec3<f32>(4.5));
  w = w / max(w.x + w.y + w.z, 1e-4);
  let px = pwCliffPlane(p.zy * 0.26, p.y, rockCol, rockDark);
  let py = pwCliffPlane(p.xz * 0.24, p.y, rockCol, rockDark);
  let pz = pwCliffPlane(p.xy * 0.26, p.y, rockCol, rockDark);
  return px * w.x + py * w.y + pz * w.z;
}`;

/** The strata material's WGSL vertex/lighting path, reused verbatim through `material.strata`. */
function strataWgsl(): { readonly vertex: string; readonly fragment: string } | undefined {
  const spec = material.strata({}) as { readonly custom?: { readonly wgsl?: { readonly vertex: string; readonly fragment: string } } };
  return spec.custom?.wgsl;
}

function groundFragmentWgsl(baseFragment: string): string | undefined {
  const cut = baseFragment.indexOf("@fragment");
  if (cut < 0) return undefined;
  const prelude = baseFragment.slice(0, cut).replace(/fn strataPalette[\s\S]*?\n}\n/, "");
  return `${prelude}
#include <a3d_ssr>
${WGSL_TRIPLANAR}
@fragment fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) vVisWorld: vec3<f32>,
  @location(1) vVisNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  var N = vVisNormal / max(length(vVisNormal), 1e-4);
  if (!frontFacing) { N = -N; }
  let V = (aura.u_cameraPosition - vVisWorld) / max(length(aura.u_cameraPosition - vVisWorld), 1e-4);
  let p = vVisWorld;
  let dpx = dpdx(p);
  let dpy = dpdy(p);

  let broadNoise = pwFbm2(p.xz * 0.011 + vec2<f32>(3.1, 7.7));
  let meso = pwFbm2(p.xz * 0.055 + vec2<f32>(11.0, 2.0));
  let tussock = pwFbm2(p.xz * 0.38 + vec2<f32>(4.2, 9.1));
  let micro = pwNoise2(p.xz * 1.95) * 0.6 + pwNoise2(p.xz * 5.6) * 0.4;
  let slope = 1.0 - clamp(N.y, 0.0, 1.0);

  let crestDry = smoothstep(0.46, 0.80, broadNoise * 0.68 + meso * 0.32 + clamp(p.y * 0.0025, 0.0, 0.22));
  var turf = mix(aura.u_groundGrass, aura.u_groundGrassDry, crestDry * 0.72);
  let heatherMask = smoothstep(0.56, 0.76, meso * 0.75 + (1.0 - broadNoise) * 0.35);
  turf = mix(turf, aura.u_groundScrub, heatherMask * 0.48);
  let clover = smoothstep(0.70, 0.90, tussock * 0.6 + micro * 0.4);
  turf = mix(turf, aura.u_groundGrassDry * vec3<f32>(1.16, 1.18, 0.96), clover * 0.26);
  turf = turf * mix(0.84, 1.15, tussock) * mix(0.90, 1.12, micro);
  let runwayMask = (1.0 - smoothstep(4.0, 9.0, abs(p.z - 17.0))) * step(-100.0, p.x) * step(p.x, 12.0);
  turf = turf * (1.0 + 0.06 * sin(p.z * 3.1 + micro * 1.6) * runwayMask);

  let cliff = pwTriplanarCliff(p, N, aura.u_groundRock, aura.u_groundRockDark);
  var rock = cliff.rgb;
  let ledgeMoss = smoothstep(0.56, 0.84, N.y) * smoothstep(0.35, 0.72, meso) * 0.52;
  rock = mix(rock, aura.u_groundGrass * 0.88, ledgeMoss);

  let rockMix = max(
    smoothstep(0.18, 0.36, slope + (meso - 0.5) * 0.18),
    smoothstep(0.54, 0.74, broadNoise * 0.5 + meso * 0.5) * smoothstep(34.0, 82.0, p.y) * 0.85
  );
  var albedo = mix(turf, rock, rockMix);

  let shore = 1.0 - smoothstep(0.55, 2.6 + meso * 1.35, p.y);
  var sand = aura.u_groundSand * (0.88 + 0.24 * micro);
  let wetFactor = 1.0 - smoothstep(0.06, 0.72, p.y);
  sand = mix(sand, sand * vec3<f32>(0.56, 0.54, 0.50), wetFactor * 0.72);
  let shoreWeight = shore * (1.0 - rockMix * 0.55);
  albedo = mix(albedo, sand, shoreWeight);

  let cliffSplash = rockMix * (1.0 - smoothstep(0.2, 3.2, p.y));
  albedo = albedo * mix(1.0, 0.64, cliffSplash);

  let roughness = mix(mix(0.86, 0.72, rockMix), 0.18, max(shoreWeight * wetFactor, cliffSplash * 0.65));
  let relief = (meso * 0.45 + tussock * 0.55) * TERRAIN_BUMP_MESO * (1.0 - rockMix * 0.5)
    + micro * TERRAIN_BUMP_MICRO * (1.0 - shoreWeight)
    + rockMix * (cliff.a * TERRAIN_BUMP_STRATA);
  let dhx = dpdx(relief);
  let dhy = dpdy(relief);
  let r1 = cross(dpy, N);
  let r2 = cross(N, dpx);
  let det = dot(dpx, r1);
  let grad = sign(det) * (dhx * r1 + dhy * r2);
  let Nb = normalize(abs(det) * N - grad);

  let lit = a3dDirect(Nb, V, albedo, roughness, vVisWorld) + albedo * a3dEnvDiffuse(Nb);
  a3dWriteSsrMaterial(Nb, vVisWorld, roughness);
  return vec4<f32>(a3dApplyEnvironmentFog(lit, vVisWorld, fragCoord.xy), 1.0);
}`;
}

/** Procedural world-space triplanar stratified coastal cliff rock + lush alpine turf material. */
export function islandGroundMaterial(palette: IslandGroundPalette = ISLAND_GROUND_PALETTE): AuraMaterialSpec {
  const base = strataWgsl();
  const wgslFragment = base ? groundFragmentWgsl(base.fragment) : undefined;
  const wgslGround = wgslFragment ? bumpDefines(wgslFragment) : undefined;
  return material.custom({
    glsl: { vertex: GLSL_VERTEX, fragment: bumpDefines(GLSL_FRAGMENT) },
    ...(base && wgslGround ? { wgsl: { vertex: base.vertex, fragment: wgslGround } } : {}),
    uniforms: {
      groundGrass: { type: "vec3", value: [...lin(palette.grass)] },
      groundGrassDry: { type: "vec3", value: [...lin(palette.grassDry)] },
      groundScrub: { type: "vec3", value: [...lin(palette.scrub)] },
      groundRock: { type: "vec3", value: [...lin(palette.rock)] },
      groundRockDark: { type: "vec3", value: [...lin(palette.rockDark)] },
      groundSand: { type: "vec3", value: [...lin(palette.sand)] }
    },
    fog: true,
    castShadow: true
  });
}
