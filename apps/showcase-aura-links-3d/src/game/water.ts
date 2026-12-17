/**
 * GU47 LINKS-17: still ponds and the floodlit harbour as planar-reflecting water, Cinder Rim's lava as a scrolling
 * emissive custom material. Pure data (no engine calls), so unit tests read both.
 *
 * Ponds are round and `surfaces.mirror` is a square plane whose corners would show over the falling terrain around most
 * ponds (checked: the terrain mesh drops under a square's corners on all 22 water holes), so the mirror is E-G's
 * `world.water` lake: a circle at the pond's water level with calm detail normals and a planar reflection on the High
 * and Ultra tiers (IBL below), refraction off. `A3D_QR_WORLD_WATER` is default-on, so no flag change. At most two
 * reflecting ponds per hole (the largest), GU47 High tier only; the other ponds, Low and `?look=original` keep the 4.6.2
 * water cylinder.
 */
import {
  WGSL_CLIP,
  WGSL_ENVIRONMENT_FOG,
  WGSL_MATH,
  WGSL_NOISE,
  wgslStage
} from "../../../showcase-port-shared/wgsl-twins";
import { pondGeometry } from "./courses";
import type { CourseTheme, HoleSpec, HoleTerrain } from "./types";

export const MAX_MIRRORS = 2;

export interface ReflectivePond {
  readonly index: number;
  readonly center: readonly [number, number];
  readonly radius: number;
  readonly y: number;
}

/** Courses whose hazards are water (Cinder Rim's are lava; Mare has none). */
export function hasMirrorWater(theme: CourseTheme): boolean {
  return theme !== "volcanic" && theme !== "lunar";
}

/** The ponds of a hole that reflect: the largest first, at most two, returned in hole order. */
export function reflectivePonds(terrain: HoleTerrain, hole: HoleSpec, theme: CourseTheme, opts: { readonly tier: "high" | "low"; readonly look: "gu47" | "original" }): readonly ReflectivePond[] {
  if (opts.look === "original" || opts.tier !== "high" || !hasMirrorWater(theme)) return [];
  return hole.layout.water
    .map((w, index) => ({ w, index }))
    .sort((a, b) => b.w.radius - a.w.radius || a.index - b.index)
    .slice(0, MAX_MIRRORS)
    .map(({ w, index }) => {
      const g = pondGeometry(terrain, w);
      return { index, center: [w.center[0], w.center[1]] as const, radius: g.pondDiameter / 2, y: g.surfaceY + 0.03 };
    })
    .sort((a, b) => a.index - b.index);
}

function liftHex(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  const ch = (c: number) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)).toString(16).padStart(2, "0");
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

/** Shallow colour: translucent sunlit coastal aqua; deep: jewel coastal sapphire. */
export function pondColors(water: string): {
  readonly shallowColor: string;
  readonly deepColor: string;
  readonly scatterColor: string;
} {
  return {
    shallowColor: liftHex(water, 0.22),
    deepColor: liftHex(water, -0.62),
    scatterColor: liftHex(water, -0.22)
  };
}

/**
 * Crisp wind-driven coastal pond ripples (< 3 cm amplitude) that catch sky reflections and
 * dancing golden sun sparkles without clipping troughs below the pond floor.
 */
export const POND_RIPPLES = [
  { directionDeg: 22, wavelength: 2.8, steepness: 0.052, speed: 0.78 },
  { directionDeg: 108, wavelength: 1.75, steepness: 0.044, speed: 0.68 },
  { directionDeg: 214, wavelength: 1.05, steepness: 0.032, speed: 0.62 }
] as const;

export const POND_STILL = [{ directionDeg: 0, wavelength: 3.2, steepness: 0, speed: 0 }] as const;

/**
 * The `world.water` options of one reflecting pond. Reduced motion (PRD §6.3): no waves and still detail normals, so
 * the surface holds still and only the reflection moves with the camera.
 */
export function pondWaterOptions(pond: ReflectivePond, water: string, reducedMotion: boolean) {
  return {
    id: `pond-water-${pond.index}`,
    kind: "lake" as const,
    shape: { kind: "circle" as const, center: pond.center, radius: pond.radius },
    height: pond.y,
    optics: "sierra" as const,
    clarity: 1.6,
    turbidity: 0.04,
    ...pondColors(water),
    absorption: [1.18, 0.34, 0.15] as const,
    // `world.water` requires at least one wave: reduced motion keeps a single flat (steepness 0, speed 0) wave.
    waves: reducedMotion ? POND_STILL : POND_RIPPLES,
    normalScale: 0.68,
    normalSpeed: reducedMotion ? 0 : 0.72,
    reflectionScale: 1.08,
    sunGlint: 1.45,
    causticStrength: 0.24,
    causticScale: 3.4,
    caustics: true,
    reflection: { low: "ibl", medium: "ibl", high: "ibl", ultra: "planar" } as const,
    foam: { shoreDepth: 0.24, crest: 0.24 },
    refraction: { low: false, medium: false, high: false, ultra: false } as const
  };
}

/* ---------- lava (Cinder Rim) ---------- */

/** Crust drift in m/s; reduced motion stops it (PRD §6.3). */
export const LAVA_FLOW_MPS = 0.35;

export function lavaFlow(reducedMotion: boolean): number {
  return reducedMotion ? 0 : LAVA_FLOW_MPS;
}

const LAVA_VERTEX = /* glsl */ `
out vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/**
 * Two layers of value noise in world metres, drifting against each other: dark cooling crust plates over bright
 * cracks of molten rock. Emission is linear HDR (the crack core reaches about 3x the hot colour) so bloom and the
 * tonemapper read it as the brightest thing on the course; scene fog applies (`fog: true`).
 */
const LAVA_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vW;
out vec4 outColor;
float lavaHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lavaNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = lavaHash(i), b = lavaHash(i + vec2(1.0, 0.0)), c = lavaHash(i + vec2(0.0, 1.0)), d = lavaHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
void main() {
  float t = uTime * lavaFlow;
  vec2 p = vW.xz * 0.45;
  float n1 = lavaNoise(p + vec2(t, 0.6 * t));
  float n2 = lavaNoise(p * 2.3 - vec2(0.7 * t, 1.1 * t) + 17.0);
  float n = 0.62 * n1 + 0.38 * n2;
  float crack = smoothstep(0.38, 0.5, n) * (1.0 - smoothstep(0.5, 0.64, n));
  float crust = smoothstep(0.55, 0.85, n);
  vec3 hot = lavaHot;
  vec3 col = mix(hot * 1.4, lavaCrust, crust) + hot * crack * 1.6;
  a3dWriteSsrMaterial(vec3(0.0, 1.0, 0.0), vW, mix(0.45, 0.88, crust));
  outColor = vec4(col, 1.0);
}`;

const LAVA_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct LavaVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vW: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>
) -> LavaVarying {
  var out: LavaVarying;
  out.vW = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const LAVA_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vW: vec3<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_time * aura.u_lavaFlow;
  let p = vW.xz * 0.45;
  let n1 = a3dValueNoise2(p + vec2<f32>(t, 0.6 * t));
  let n2 = a3dValueNoise2(p * 2.3 - vec2<f32>(0.7 * t, 1.1 * t) + vec2<f32>(17.0));
  let n = 0.62 * n1 + 0.38 * n2;
  let crack = smoothstep(0.38, 0.5, n) * (1.0 - smoothstep(0.5, 0.64, n));
  let crust = smoothstep(0.55, 0.85, n);
  let hot = aura.u_lavaHot;
  let col = mix(hot * 1.4, aura.u_lavaCrust, crust) + hot * crack * 1.6;
  let fogged = a3dApplyEnvironmentFog(col, vW, fragCoord.xy);
  a3dWriteSsrMaterial(vec3<f32>(0.0, 1.0, 0.0), vW, mix(0.45, 0.88, crust));
  return vec4<f32>(fogged, 1.0);
}`);

export interface LavaUniforms {
  readonly lavaHot: { readonly type: "vec3"; readonly value: readonly [number, number, number] };
  readonly lavaCrust: { readonly type: "vec3"; readonly value: readonly [number, number, number] };
  readonly lavaFlow: { readonly type: "f32"; readonly value: number };
}

/** The `material.custom` spec of Cinder Rim's lava pools (linear colours, paired GLSL + WGSL). */
export function lavaSpec(reducedMotion: boolean): {
  glsl: { vertex: string; fragment: string };
  wgsl: { vertex: string; fragment: string };
  uniforms: LavaUniforms;
  fog: true;
  castShadow: false;
} {
  return {
    glsl: { vertex: LAVA_VERTEX, fragment: LAVA_FRAGMENT },
    wgsl: { vertex: LAVA_VERTEX_WGSL, fragment: LAVA_FRAGMENT_WGSL },
    uniforms: {
      lavaHot: { type: "vec3", value: [1.0, 0.36, 0.06] },
      lavaCrust: { type: "vec3", value: [0.09, 0.035, 0.02] },
      lavaFlow: { type: "f32", value: lavaFlow(reducedMotion) }
    },
    fog: true,
    castShadow: false
  };
}

/* ---------- shimmering coastal pond water (paired GLSL + WGSL + SSR) ---------- */

const POND_VERTEX_GLSL = /* glsl */ `
out vec3 vW;
out vec2 vUv;
void main() {
  float t = uTime * pondFlow;
  vec3 pos = position;
  float swell = (sin(pos.x * 0.9 + t * 1.45) + cos(pos.z * 1.05 - t * 1.2)) * 0.018 * pondFlow;
  pos.y += swell;
  vec4 w = modelMatrix * vec4(pos, 1.0);
  vW = w.xyz;
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(pos, 1.0);
}`;

const POND_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vW;
in vec2 vUv;
out vec4 outColor;

float pHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float pNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pHash(i), pHash(i + vec2(1.0, 0.0)), u.x),
    mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  float t = uTime * pondFlow;
  vec2 wp = vW.xz;
  float edgeDist = clamp(length(vUv * 2.0 - 1.0), 0.0, 1.0);

  float n1 = pNoise(wp * 0.48 + vec2(t * 0.42, -t * 0.28));
  float n2 = pNoise(wp * 1.15 - vec2(t * 0.56, t * 0.36) + vec2(9.4, 3.1));
  float n3 = pNoise(wp * 2.45 + vec2(t * 0.72, -t * 0.64) + vec2(4.2, 11.7));

  float wA = sin(wp.x * 1.45 + wp.y * 0.92 + t * 1.75 + n1 * 2.5);
  float wB = cos(wp.x * 2.15 - wp.y * 1.75 - t * 1.48 + n2 * 2.2);
  float wC = sin((wp.x - wp.y) * 2.8 + t * 2.25 + n3 * 1.8);
  float wD = cos((wp.x * 0.7 + wp.y * 1.9) * 3.4 - t * 2.6 + n3 * 2.4);
  float ripple = wA * 0.38 + wB * 0.30 + wC * 0.20 + wD * 0.12;

  // True Beer-Lambert depth absorption from translucent shallow edge to dark jewel core
  float waterDepth = smoothstep(0.98, 0.16, edgeDist) * 2.6;
  vec3 absorb = exp(-waterDepth * vec3(1.18, 0.38, 0.16));
  vec3 body = mix(pondDeep, pondShallow, absorb);
  body *= mix(0.80, 1.22, clamp(ripple * 0.5 + 0.5, 0.0, 1.0));

  float caustic = pow(clamp(1.0 - abs(n2 - n3) * 2.3, 0.0, 1.0), 3.0);
  body += mix(pondShallow, vec3(0.76, 0.96, 1.0), 0.35) * caustic * mix(0.16, 0.04, smoothstep(0.95, 0.22, edgeDist));

  // Darkened wet shoreline contact collar + delicate animated shore lapping foam
  float wetRim = smoothstep(0.86, 0.995, edgeDist);
  body *= mix(1.0, 0.56, wetRim);
  float ring = sin((1.0 - edgeDist) * 26.0 + t * 2.3 + n2 * 3.2) * 0.5 + 0.5;
  float shoreBand = smoothstep(0.79, 0.985, edgeDist);
  float foam = shoreBand * smoothstep(0.48, 0.88, ring * (0.62 + n3 * 0.58)) * 0.22 + smoothstep(0.955, 0.998, edgeDist) * 0.16;

  vec3 N = normalize(vec3(
    (wA * 0.38 + wC * 0.26 + wD * 0.18 + (n2 - 0.5) * 0.95) * 0.24,
    1.0,
    (wB * 0.38 - wC * 0.22 + wD * 0.18 + (n3 - 0.5) * 0.95) * 0.24
  ));
  vec3 V = normalize(cameraPosition - vW);
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.04 + 0.96 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 4.0);

  vec3 R = reflect(-V, N);
  vec3 skyRefl = mix(pondSkyHorizon, pondSkyZenith, clamp(R.y * 0.9 + 0.12, 0.0, 1.0));
  vec3 col = mix(body, skyRefl, clamp(fresnel * 0.68 + 0.06, 0.0, 0.72));

  vec3 L = normalize(pondSunDir);
  vec3 H = normalize(L + V);
  float ndoth = max(dot(N, H), 0.0);
  float sheen = pow(ndoth, 38.0) * 0.36;
  float glint = pow(ndoth, 185.0) * 2.35 * (0.55 + 0.9 * smoothstep(0.24, 0.88, n3));
  col += vec3(1.0, 0.91, 0.72) * (sheen + glint);
  col = mix(col, vec3(0.88, 0.95, 0.98), clamp(foam, 0.0, 0.36));

  a3dWriteSsrMaterial(N, vW, mix(0.08, 0.18, clamp(foam, 0.0, 1.0)));
  outColor = vec4(col, 1.0);
}`;

const POND_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct PondVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vW: vec3<f32>,
  @location(1) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> PondVarying {
  let t = aura.u_time * aura.u_pondFlow;
  var pos = a_position;
  let swell = (sin(pos.x * 0.9 + t * 1.45) + cos(pos.z * 1.05 - t * 1.2)) * 0.018 * aura.u_pondFlow;
  pos.y = pos.y + swell;
  var out: PondVarying;
  out.vW = (aura.u_modelMatrix * vec4<f32>(pos, 1.0)).xyz;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(pos, 1.0));
  return out;
}`);

const POND_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vW: vec3<f32>,
  @location(1) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_time * aura.u_pondFlow;
  let wp = vW.xz;
  let edgeDist = clamp(length(vUv * 2.0 - vec2<f32>(1.0)), 0.0, 1.0);

  let n1 = a3dValueNoise2(wp * 0.48 + vec2<f32>(t * 0.42, -t * 0.28));
  let n2 = a3dValueNoise2(wp * 1.15 - vec2<f32>(t * 0.56, t * 0.36) + vec2<f32>(9.4, 3.1));
  let n3 = a3dValueNoise2(wp * 2.45 + vec2<f32>(t * 0.72, -t * 0.64) + vec2<f32>(4.2, 11.7));

  let wA = sin(wp.x * 1.45 + wp.y * 0.92 + t * 1.75 + n1 * 2.5);
  let wB = cos(wp.x * 2.15 - wp.y * 1.75 - t * 1.48 + n2 * 2.2);
  let wC = sin((wp.x - wp.y) * 2.8 + t * 2.25 + n3 * 1.8);
  let wD = cos((wp.x * 0.7 + wp.y * 1.9) * 3.4 - t * 2.6 + n3 * 2.4);
  let ripple = wA * 0.38 + wB * 0.30 + wC * 0.20 + wD * 0.12;

  let waterDepth = smoothstep(0.98, 0.16, edgeDist) * 2.6;
  let absorb = exp(-waterDepth * vec3<f32>(1.18, 0.38, 0.16));
  var body = mix(aura.u_pondDeep, aura.u_pondShallow, absorb);
  body = body * mix(0.80, 1.22, clamp(ripple * 0.5 + 0.5, 0.0, 1.0));

  let caustic = a3dPow(clamp(1.0 - abs(n2 - n3) * 2.3, 0.0, 1.0), 3.0);
  body = body + mix(aura.u_pondShallow, vec3<f32>(0.76, 0.96, 1.0), 0.35) * caustic * mix(0.16, 0.04, smoothstep(0.95, 0.22, edgeDist));

  let wetRim = smoothstep(0.86, 0.995, edgeDist);
  body = body * mix(1.0, 0.56, wetRim);
  let ring = sin((1.0 - edgeDist) * 26.0 + t * 2.3 + n2 * 3.2) * 0.5 + 0.5;
  let shoreBand = smoothstep(0.79, 0.985, edgeDist);
  let foam = shoreBand * smoothstep(0.48, 0.88, ring * (0.62 + n3 * 0.58)) * 0.22 + smoothstep(0.955, 0.998, edgeDist) * 0.16;

  let N = normalize(vec3<f32>(
    (wA * 0.38 + wC * 0.26 + wD * 0.18 + (n2 - 0.5) * 0.95) * 0.24,
    1.0,
    (wB * 0.38 - wC * 0.22 + wD * 0.18 + (n3 - 0.5) * 0.95) * 0.24
  ));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vW, vec3<f32>(0.0, 1.0, 0.0));
  let ndotv = max(dot(N, V), 0.0);
  let fresnel = 0.04 + 0.96 * a3dPow(clamp(1.0 - ndotv, 0.0, 1.0), 4.0);

  let R = reflect(-V, N);
  let skyRefl = mix(aura.u_pondSkyHorizon, aura.u_pondSkyZenith, clamp(R.y * 0.9 + 0.12, 0.0, 1.0));
  var col = mix(body, skyRefl, clamp(fresnel * 0.68 + 0.06, 0.0, 0.72));

  let L = a3dSafeNormalize3(aura.u_pondSunDir, vec3<f32>(0.4, 0.8, 0.4));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));
  let ndoth = max(dot(N, H), 0.0);
  let sheen = a3dPow(ndoth, 38.0) * 0.36;
  let glint = a3dPow(ndoth, 185.0) * 2.35 * (0.55 + 0.9 * smoothstep(0.24, 0.88, n3));
  col = col + vec3<f32>(1.0, 0.91, 0.72) * (sheen + glint);
  col = mix(col, vec3<f32>(0.88, 0.95, 0.98), clamp(foam, 0.0, 0.36));

  let fogged = a3dApplyEnvironmentFog(col, vW, fragCoord.xy);
  a3dWriteSsrMaterial(N, vW, mix(0.08, 0.18, clamp(foam, 0.0, 1.0)));
  return vec4<f32>(fogged, 1.0);
}`);

/** Smooth 64-segment circular pond disc with radial [0..1] UVs and CCW +Y winding. */
export function buildPondDiscGeometry(radius: number, radialSegs = 64, rings = 12) {
  const positions: number[] = [0, 0, 0];
  const normals: number[] = [0, 1, 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let r = 1; r <= rings; r += 1) {
    const frac = r / rings;
    const rad = radius * frac;
    for (let s = 0; s < radialSegs; s += 1) {
      const theta = (s / radialSegs) * Math.PI * 2;
      const cs = Math.cos(theta);
      const sn = Math.sin(theta);
      positions.push(sn * rad, 0, cs * rad);
      normals.push(0, 1, 0);
      uvs.push(0.5 + sn * frac * 0.5, 0.5 + cs * frac * 0.5);
    }
  }

  for (let s = 0; s < radialSegs; s += 1) {
    const next = (s + 1) % radialSegs;
    indices.push(0, 1 + s, 1 + next);
  }
  for (let r = 1; r < rings; r += 1) {
    const rowA = 1 + (r - 1) * radialSegs;
    const rowB = 1 + r * radialSegs;
    for (let s = 0; s < radialSegs; s += 1) {
      const next = (s + 1) % radialSegs;
      indices.push(rowA + s, rowB + s, rowB + next, rowA + s, rowB + next, rowA + next);
    }
  }

  return {
    kind: "aura-custom-geometry" as const,
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  };
}

/** Paired GLSL + WGSL shimmering reflective coastal pond water spec with SSR material guide output. */
export function coastalPondWaterSpec(options: {
  readonly deepColor: readonly [number, number, number];
  readonly shallowColor: readonly [number, number, number];
  readonly sunDir: readonly [number, number, number];
  readonly reducedMotion: boolean;
  readonly isNight?: boolean;
}) {
  return {
    glsl: { vertex: POND_VERTEX_GLSL, fragment: POND_FRAGMENT_GLSL },
    wgsl: { vertex: POND_VERTEX_WGSL, fragment: POND_FRAGMENT_WGSL },
    uniforms: {
      pondDeep: { type: "vec3", value: [...options.deepColor] },
      pondShallow: { type: "vec3", value: [...options.shallowColor] },
      pondSkyHorizon: { type: "vec3", value: options.isNight ? [0.06, 0.14, 0.28] : [0.32, 0.62, 0.88] },
      pondSkyZenith: { type: "vec3", value: options.isNight ? [0.02, 0.05, 0.14] : [0.08, 0.3, 0.72] },
      pondSunDir: { type: "vec3", value: [...options.sunDir] },
      pondFlow: { type: "f32", value: options.reducedMotion ? 0 : 1 }
    },
    fog: true,
    castShadow: false
  };
}
