// Patrol Wing world materials: a procedural coastal-island ground shader.
//
// One custom lit material for the island heightfield. Per pixel it blends
// sun-bleached grass, dry ochre scrub, exposed sandstone rock on the steep
// faces and wet sand at the waterline from world height, slope and layered
// value noise, so the terrain reads as a textured landscape at chase-camera
// distance with no texture downloads. Lighting comes from the engine's own
// lighting / IBL / shadow chunks (`a3d_lights`, `a3d_ibl`), and the scene fog
// wraps it (`fog: true`), so it sits in the same light as every PBR node.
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
  grass: "#4d5a2e",
  grassDry: "#8a7c4e",
  scrub: "#333a22",
  rock: "#8f7a62",
  rockDark: "#57493c",
  sand: "#c3ae86"
};

/** 6.0 uplift: relief heights (metres) of the derivative bump: rolling meso swells, micro tussocks, strata ledges on rock. */
export const TERRAIN_BUMP = { meso: 2.4, micro: 0.55, strata: 1.4 } as const;
const bumpDefines = (src: string): string => src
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
// 6.0 uplift: derivative bump mapping (Mikkelsen surface gradient) from the same noise the albedo uses, so
// ridges, strata ledges and grass tussocks shade with the sun instead of reading as painted-on colour.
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
  float macro = a3dFbm(p * 0.009 + vec3(3.1, 0.0, 7.7), 4);
  float meso = a3dFbm(p * 0.05 + vec3(11.0, 4.0, 2.0), 4);
  float micro = a3dFbm(p * 0.6, 3);
  float fine = a3dFbm(p * 6.5 + vec3(5.0, 0.0, 9.0), 2);
  float patchMask = smoothstep(0.5, 0.66, a3dFbm(p * 0.12 + vec3(2.0, 0.0, 6.0), 3));
  float slope = 1.0 - clamp(N.y, 0.0, 1.0);
  // Grass: lush in hollows, sun-dried on the crests, dark scrub patches.
  vec3 grass = mix(groundGrass, groundGrassDry, smoothstep(0.42, 0.74, macro + meso * 0.25 + p.y * 0.0022));
  grass = mix(grass, groundScrub, smoothstep(0.55, 0.72, meso) * 0.75);
  grass *= (0.7 + 0.55 * meso) * (0.78 + 0.38 * micro) * (0.82 + 0.36 * fine);
  grass = mix(grass, groundScrub * 0.6, patchMask * 0.55);
  grass = mix(grass, groundGrassDry * 1.1, smoothstep(0.52, 0.7, a3dFbm(p * 0.07 + vec3(9.0, 0.0, 1.0), 3)) * 0.45);
  // Mown-strip streaks along the runway axis near the airfield.
  grass *= 1.0 + 0.07 * sin(p.z * 3.1 + micro * 2.0) * smoothstep(9.0, 4.0, abs(p.z - 17.0)) * step(-100.0, p.x) * step(p.x, 12.0);
  // Sandstone: horizontal strata warped by noise, darker seams.
  float strata = sin(p.y * 0.55 + meso * 6.0) * 0.5 + 0.5;
  vec3 rock = mix(groundRockDark, groundRock, 0.35 + 0.65 * strata);
  rock *= 0.78 + 0.44 * a3dFbm(vec3(p.x, p.y * 3.0, p.z) * 0.25, 3);
  float rockMix = max(smoothstep(0.34, 0.52, slope + (meso - 0.5) * 0.3), smoothstep(0.7, 0.8, macro + meso * 0.2) * 0.7 * smoothstep(40.0, 90.0, p.y));
  vec3 albedo = mix(grass, rock, rockMix);
  // Sand and wet sand at the waterline.
  float shore = 1.0 - smoothstep(0.6, 2.4 + meso * 1.4, p.y);
  vec3 sand = groundSand * (0.86 + 0.24 * micro);
  sand = mix(sand * 0.62, sand, smoothstep(0.05, 0.45, p.y));
  albedo = mix(albedo, sand, shore * (1.0 - rockMix * 0.6));
  float roughness = mix(0.92, 0.78, rockMix);
  float wetShore = shore * (1.0 - rockMix * 0.6) * (1.0 - smoothstep(0.05, 0.45, p.y));
  float relief = meso * TERRAIN_BUMP_MESO + micro * TERRAIN_BUMP_MICRO * (1.0 - shore) + rockMix * (strata * TERRAIN_BUMP_STRATA + micro * TERRAIN_BUMP_MICRO);
  vec3 Nb = pwBump(N, vVisWorld, relief);
  vec3 color = a3dDirect(Nb, V, albedo, roughness, vVisWorld) + albedo * a3dEnvDiffuse(Nb);
  a3dWriteSsrMaterial(Nb, vVisWorld, mix(roughness, 0.22, wetShore));
  outColor = vec4(color, 1.0);
}`;

const WGSL_NOISE = /* wgsl */ `
fn pwHash31(p0: vec3<f32>) -> f32 {
  var p3 = fract(p0 * 0.1031);
  p3 = p3 + dot(p3, p3.zyx + vec3<f32>(31.32));
  return fract((p3.x + p3.y) * p3.z);
}
fn pwNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(mix(pwHash31(i), pwHash31(i + vec3<f32>(1.0, 0.0, 0.0)), u.x), mix(pwHash31(i + vec3<f32>(0.0, 1.0, 0.0)), pwHash31(i + vec3<f32>(1.0, 1.0, 0.0)), u.x), u.y),
    mix(mix(pwHash31(i + vec3<f32>(0.0, 0.0, 1.0)), pwHash31(i + vec3<f32>(1.0, 0.0, 1.0)), u.x), mix(pwHash31(i + vec3<f32>(0.0, 1.0, 1.0)), pwHash31(i + vec3<f32>(1.0, 1.0, 1.0)), u.x), u.y),
    u.z
  );
}
fn pwFbm(p0: vec3<f32>, octaves: i32) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = p0;
  for (var i = 0; i < 6; i = i + 1) {
    if (i >= octaves) { break; }
    s = s + a * pwNoise3(p);
    p = p * 2.03 + vec3<f32>(17.1);
    a = a * 0.5;
  }
  return s;
}`;

/** The strata material's WGSL vertex/lighting path, reused verbatim through `material.strata`. */
function strataWgsl(): { readonly vertex: string; readonly fragment: string } | undefined {
  const spec = material.strata({}) as { readonly custom?: { readonly wgsl?: { readonly vertex: string; readonly fragment: string } } };
  return spec.custom?.wgsl;
}

function groundFragmentWgsl(baseFragment: string): string | undefined {
  // Keep the strata prelude (bindings, lighting, IBL, fog helpers) and replace its entry point.
  const cut = baseFragment.indexOf("@fragment");
  if (cut < 0) return undefined;
  const prelude = baseFragment.slice(0, cut).replace(/fn strataPalette[\s\S]*?\n}\n/, "");
  return `${prelude}
#include <a3d_ssr>
${WGSL_NOISE}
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
  let broadNoise = pwFbm(p * 0.009 + vec3<f32>(3.1, 0.0, 7.7), 4);
  let meso = pwFbm(p * 0.05 + vec3<f32>(11.0, 4.0, 2.0), 4);
  let micro = pwFbm(p * 0.6, 3);
  let fine = pwFbm(p * 6.5 + vec3<f32>(5.0, 0.0, 9.0), 2);
  let patchMask = smoothstep(0.5, 0.66, pwFbm(p * 0.12 + vec3<f32>(2.0, 0.0, 6.0), 3));
  let slope = 1.0 - clamp(N.y, 0.0, 1.0);
  var grass = mix(aura.u_groundGrass, aura.u_groundGrassDry, smoothstep(0.42, 0.74, broadNoise + meso * 0.25 + p.y * 0.0022));
  grass = mix(grass, aura.u_groundScrub, smoothstep(0.55, 0.72, meso) * 0.75);
  grass = grass * (0.7 + 0.55 * meso) * (0.78 + 0.38 * micro) * (0.82 + 0.36 * fine);
  grass = mix(grass, aura.u_groundScrub * 0.6, patchMask * 0.55);
  grass = mix(grass, aura.u_groundGrassDry * 1.1, smoothstep(0.52, 0.7, pwFbm(p * 0.07 + vec3<f32>(9.0, 0.0, 1.0), 3)) * 0.45);
  grass = grass * (1.0 + 0.07 * sin(p.z * 3.1 + micro * 2.0) * smoothstep(9.0, 4.0, abs(p.z - 17.0)) * step(-100.0, p.x) * step(p.x, 12.0));
  let strata = sin(p.y * 0.55 + meso * 6.0) * 0.5 + 0.5;
  var rock = mix(aura.u_groundRockDark, aura.u_groundRock, 0.35 + 0.65 * strata);
  rock = rock * (0.78 + 0.44 * pwFbm(vec3<f32>(p.x, p.y * 3.0, p.z) * 0.25, 3));
  let rockMix = max(smoothstep(0.34, 0.52, slope + (meso - 0.5) * 0.3), smoothstep(0.7, 0.8, broadNoise + meso * 0.2) * 0.7 * smoothstep(40.0, 90.0, p.y));
  var albedo = mix(grass, rock, rockMix);
  let shore = 1.0 - smoothstep(0.6, 2.4 + meso * 1.4, p.y);
  var sand = aura.u_groundSand * (0.86 + 0.24 * micro);
  sand = mix(sand * 0.62, sand, smoothstep(0.05, 0.45, p.y));
  albedo = mix(albedo, sand, shore * (1.0 - rockMix * 0.6));
  let roughness = mix(0.92, 0.78, rockMix);
  let wetShore = shore * (1.0 - rockMix * 0.6) * (1.0 - smoothstep(0.05, 0.45, p.y));
  let relief = meso * TERRAIN_BUMP_MESO + micro * TERRAIN_BUMP_MICRO * (1.0 - shore) + rockMix * (strata * TERRAIN_BUMP_STRATA + micro * TERRAIN_BUMP_MICRO);
  let dhx = dpdx(relief);
  let dhy = dpdy(relief);
  let r1 = cross(dpy, N);
  let r2 = cross(N, dpx);
  let det = dot(dpx, r1);
  let grad = sign(det) * (dhx * r1 + dhy * r2);
  let Nb = normalize(abs(det) * N - grad);
  let lit = a3dDirect(Nb, V, albedo, roughness, vVisWorld) + albedo * a3dEnvDiffuse(Nb);
  a3dWriteSsrMaterial(Nb, vVisWorld, mix(roughness, 0.22, wetShore));
  return vec4<f32>(a3dApplyEnvironmentFog(lit, vVisWorld, fragCoord.xy), 1.0);
}`;
}

/** Procedural grass / scrub / sandstone / sand ground for the island heightfield. */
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
