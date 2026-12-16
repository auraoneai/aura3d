/**
 * Paired GLSL 300 es + WGSL (`/* @aura3d-bindings * /`) custom materials for IRON CROWN (WP-09):
 *   1. `crownRuneWardMaterialSpec` — forged dark-iron & molten-gold radial rune ward inlaid into the center floor.
 *   2. `parrySlashArcMaterialSpec` — steel-clash / molten cleave / guard-parry crescent arc ribbon shader.
 *
 * Follows Aura3D 5.5.1 `material.custom` contract:
 *   - GLSL never redeclares uniforms already in `spec.uniforms`.
 *   - WGSL uses `wgslStage(...)` (`/* @aura3d-bindings * /`), `a3dRasterPosition(...)`, and `aura.u_<name>`.
 */
import type { material } from "@aura3d/engine";
import { WGSL_CLIP, WGSL_COLOR, WGSL_MATH, WGSL_NOISE, wgslStage } from "../../../showcase-port-shared/wgsl-twins";
import type { FlipbookAtlasSpec } from "@aura3d/engine/game";

export type CustomMaterialSpec = Parameters<typeof material.custom>[0];

const DUAL_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const DUAL_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct IcDualVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> IcDualVarying {
  var out: IcDualVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export interface CrownRuneWardOptions {
  readonly runeColor?: readonly [number, number, number];
  readonly emberColor?: readonly [number, number, number];
  readonly pulseSpeed?: number;
  readonly opacity?: number;
}

/** Molten forged-gold & ember radial rune seal on the arena combat floor (paired GLSL 300 es + WGSL). */
export function crownRuneWardMaterialSpec(options: CrownRuneWardOptions = {}): CustomMaterialSpec {
  const runeColor = options.runeColor ?? [0.92, 0.68, 0.24];
  const emberColor = options.emberColor ?? [0.86, 0.24, 0.14];
  const pulseSpeed = options.pulseSpeed ?? 1.45;
  const opacity = options.opacity ?? 0.58;

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
             mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  vec2 p = (vUv - vec2(0.5)) * 2.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float outerRing = smoothstep(0.032, 0.0, abs(r - 0.88));
  float innerRing = smoothstep(0.026, 0.0, abs(r - 0.62));
  float hubRing = smoothstep(0.022, 0.0, abs(r - 0.28));
  float spokeWave = abs(sin(ang * 6.0 + uTime * 0.18));
  float runeBand = smoothstep(0.64, 0.72, r) * (1.0 - smoothstep(0.80, 0.86, r));
  float glyphs = step(0.56, sin(ang * 24.0 - uTime * 0.35) * 0.5 + 0.5) * runeBand;
  float spokes = smoothstep(0.94, 0.995, spokeWave) * smoothstep(0.28, 0.34, r) * (1.0 - smoothstep(0.86, 0.90, r));
  float ember = vnoise(p * 4.5 + vec2(uTime * pulseSpeed * 0.35, -uTime * pulseSpeed * 0.25));
  float pulse = 0.72 + 0.28 * sin(uTime * pulseSpeed - r * 4.2);
  float pattern = clamp(outerRing + innerRing * 0.85 + hubRing * 0.7 + glyphs * 0.75 + spokes * 0.8, 0.0, 1.0);
  vec3 col = mix(emberColor, runeColor, clamp(0.35 + ember * 0.65, 0.0, 1.0)) * (1.12 + pulse * 0.52);
  float fadeEdge = 1.0 - smoothstep(0.92, 1.0, r);
  float alpha = clamp(pattern * opacity * fadeEdge * (0.76 + ember * 0.24), 0.0, 0.96);
  outColor = vec4(col, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let p = (vUv - vec2<f32>(0.5, 0.5)) * 2.0;
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let outerRing = smoothstep(0.032, 0.0, abs(r - 0.88));
  let innerRing = smoothstep(0.026, 0.0, abs(r - 0.62));
  let hubRing = smoothstep(0.022, 0.0, abs(r - 0.28));
  let spokeWave = abs(sin(ang * 6.0 + aura.u_time * 0.18));
  let runeBand = smoothstep(0.64, 0.72, r) * (1.0 - smoothstep(0.80, 0.86, r));
  let glyphs = select(0.0, 1.0, (sin(ang * 24.0 - aura.u_time * 0.35) * 0.5 + 0.5) >= 0.56) * runeBand;
  let spokes = smoothstep(0.94, 0.995, spokeWave) * smoothstep(0.28, 0.34, r) * (1.0 - smoothstep(0.86, 0.90, r));
  let ember = a3dValueNoise2(p * 4.5 + vec2<f32>(aura.u_time * aura.u_pulseSpeed * 0.35, -aura.u_time * aura.u_pulseSpeed * 0.25));
  let pulse = 0.72 + 0.28 * sin(aura.u_time * aura.u_pulseSpeed - r * 4.2);
  let pattern = clamp(outerRing + innerRing * 0.85 + hubRing * 0.7 + glyphs * 0.75 + spokes * 0.8, 0.0, 1.0);
  let col = mix(aura.u_emberColor, aura.u_runeColor, clamp(0.35 + ember * 0.65, 0.0, 1.0)) * (1.12 + pulse * 0.52);
  let fadeEdge = 1.0 - smoothstep(0.92, 1.0, r);
  let alpha = clamp(pattern * aura.u_opacity * fadeEdge * (0.76 + ember * 0.24), 0.0, 0.96);
  return vec4<f32>(col, alpha);
}`);

  return {
    glsl: { vertex: DUAL_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: DUAL_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      runeColor: { type: "color3", value: [...runeColor] },
      emberColor: { type: "color3", value: [...emberColor] },
      pulseSpeed: { type: "f32", value: pulseSpeed },
      opacity: { type: "f32", value: opacity }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

export interface ParrySlashArcOptions {
  readonly coreColor?: readonly [number, number, number];
  readonly rimColor?: readonly [number, number, number];
  readonly opacity?: number;
}

/** Crescent forged-blade slash & guard-parry shock arc shader (paired GLSL 300 es + WGSL). */
export function parrySlashArcMaterialSpec(options: ParrySlashArcOptions = {}): CustomMaterialSpec {
  const coreColor = options.coreColor ?? [1.0, 0.82, 0.42];
  const rimColor = options.rimColor ?? [1.0, 0.96, 0.84];
  const opacity = options.opacity ?? 0.86;

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = (vUv - vec2(0.5)) * 2.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  // Crescent arc spanning -110 deg .. +110 deg on +X side
  float arcMask = smoothstep(2.05, 0.65, abs(ang));
  float blade = smoothstep(0.52, 0.78, r) * (1.0 - smoothstep(0.86, 0.98, r));
  float hotEdge = smoothstep(0.80, 0.90, r) * (1.0 - smoothstep(0.92, 0.99, r));
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float fresnel = pow(1.0 - abs(dot(N, V)), 1.8);
  float streak = 0.72 + 0.28 * sin(ang * 14.0 - uTime * 18.0);
  vec3 col = mix(coreColor, rimColor, clamp(hotEdge * 0.8 + fresnel * 0.45, 0.0, 1.0)) * (1.25 + hotEdge * 0.9);
  float alpha = clamp(arcMask * blade * streak * opacity, 0.0, 0.95);
  outColor = vec4(col, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let p = (vUv - vec2<f32>(0.5, 0.5)) * 2.0;
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let arcMask = smoothstep(2.05, 0.65, abs(ang));
  let blade = smoothstep(0.52, 0.78, r) * (1.0 - smoothstep(0.86, 0.98, r));
  let hotEdge = smoothstep(0.80, 0.90, r) * (1.0 - smoothstep(0.92, 0.99, r));
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let fresnel = a3dPow(1.0 - abs(dot(N, V)), 1.8);
  let streak = 0.72 + 0.28 * sin(ang * 14.0 - aura.u_time * 18.0);
  let col = mix(aura.u_coreColor, aura.u_rimColor, clamp(hotEdge * 0.8 + fresnel * 0.45, 0.0, 1.0)) * (1.25 + hotEdge * 0.9);
  let alpha = clamp(arcMask * blade * streak * aura.u_opacity, 0.0, 0.95);
  return vec4<f32>(col, alpha);
}`);

  return {
    glsl: { vertex: DUAL_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: DUAL_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      coreColor: { type: "color3", value: [...coreColor] },
      rimColor: { type: "color3", value: [...rimColor] },
      opacity: { type: "f32", value: opacity }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

/** Dual-backend 8x4 (32-frame) sprite-sheet flipbook burst shader reading a `createFlipbookAtlas` texture. */
export function dualFlipbookAtlasBurstSpec(
  atlas: FlipbookAtlasSpec,
  options: {
    readonly tint?: readonly [number, number, number];
    readonly emissiveGain?: number;
    readonly additive?: boolean;
  } = {}
): CustomMaterialSpec {
  const tint = options.tint ?? [1, 1, 1];
  const emissiveGain = options.emissiveGain ?? 1.0;

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
vec3 srgbToLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec4 sampleFrame(float idx, vec2 uv) {
  float col = mod(idx, 8.0);
  float row = floor(idx / 8.0);
  vec2 cellUv = (vec2(col, row) + clamp(uv, 0.02, 0.98)) / vec2(8.0, 4.0);
  return texture(atlasMap, cellUv);
}
void main() {
  float p = clamp(progress, 0.0, 0.999);
  float f = p * 31.0;
  float f0 = floor(f);
  float f1 = min(31.0, f0 + 1.0);
  vec4 s0 = sampleFrame(f0, vUv);
  vec4 s1 = sampleFrame(f1, vUv);
  vec4 texel = mix(s0, s1, fract(f));
  float alpha = texel.a * (1.0 - smoothstep(0.76, 1.0, p));
  if (alpha < 0.02) discard;
  vec3 col = srgbToLin(texel.rgb) * tintColor * emissiveGain;
  outColor = vec4(col, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_COLOR], /* wgsl */ `
fn sampleFlipFrame(idx: f32, uv: vec2<f32>) -> vec4<f32> {
  let col = idx - floor(idx / 8.0) * 8.0;
  let row = floor(idx / 8.0);
  let cellUv = (vec2<f32>(col, row) + clamp(uv, vec2<f32>(0.02), vec2<f32>(0.98))) / vec2<f32>(8.0, 4.0);
  return textureSample(u_atlasMapTexture, u_atlasMapSampler, cellUv);
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let p = clamp(aura.u_progress, 0.0, 0.999);
  let f = p * 31.0;
  let f0 = floor(f);
  let f1 = min(31.0, f0 + 1.0);
  let s0 = sampleFlipFrame(f0, vUv);
  let s1 = sampleFlipFrame(f1, vUv);
  let texel = mix(s0, s1, fract(f));
  let alpha = texel.a * (1.0 - smoothstep(0.76, 1.0, p));
  if (alpha < 0.02) { discard; }
  let col = a3dSrgbToLinear(texel.rgb) * aura.u_tintColor * aura.u_emissiveGain;
  return vec4<f32>(col, alpha);
}`);

  return {
    glsl: { vertex: DUAL_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: DUAL_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      atlasMap: { type: "texture2d", value: atlas.texture },
      tintColor: { type: "color3", value: [...tint] },
      emissiveGain: { type: "f32", value: emissiveGain },
      progress: { type: "f32", value: 0 }
    },
    transparent: true,
    depthWrite: false,
    side: "double",
    ...(options.additive ? { blend: "additive" as const } : {})
  };
}

export interface SierraHarborWaterOptions {
  /** World (x, z) positions of the four moored trawlers for hull wake foam & lantern reflections. */
  readonly boats?: readonly (readonly [number, number])[];
  /** Dusk sun direction (normalized). */
  readonly sunDir?: readonly [number, number, number];
}

/**
 * Sierra-grade dusk harbor physical water for Lantern Dock Market (`bd-bangkok-dock-river`, paired GLSL 300 es + WGSL):
 * - Measured Sierra two-way Beer-Lambert clear-water absorption `[0.298, 0.058, 0.044]`
 * - 6-octave directional spectral harbor chop with uniform screen-footprint derivative LOD (zero horizon moire)
 * - Jacobian shallow-water caustics near pier pilings & quay shoals
 * - Dielectric Schlick Fresnel (`F0 = 0.02`) sunset sky reflection, GGX dusk sun glitter, and moored-trawler lantern shimmer
 * - Voronoi bubble-edge shoreline & boat-hull foam
 */
export function sierraHarborWaterMaterialSpec(options: SierraHarborWaterOptions = {}): CustomMaterialSpec {
  const b = options.boats ?? [[-21, -24], [-7, -23], [7, -25], [21, -22]];
  const b0 = b[0] ?? [-21, -24];
  const b1 = b[1] ?? [-7, -23];
  const b2 = b[2] ?? [7, -25];
  const b3 = b[3] ?? [21, -22];
  const sunDir = options.sunDir ?? [-0.811, 0.145, -0.567];

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
float icHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 icHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float icVnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(icHash21(i), icHash21(i + vec2(1.0, 0.0)), u.x),
             mix(icHash21(i + vec2(0.0, 1.0)), icHash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float icVoronoiEdge(vec2 p, float t) {
  vec2 base = floor(p);
  vec2 cell = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 rnd = icHash22(base + g);
      vec2 pt = g + 0.5 + 0.36 * sin(t * 0.8 + 6.2831853 * rnd);
      float dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
float icJacobianCaustic(vec2 p, float t) {
  vec2 p1 = p * 1.15 + vec2(t * 0.30, -t * 0.22);
  vec2 p2 = p * 1.72 + vec2(-t * 0.26, t * 0.34);
  vec2 p3 = vec2(p.x * 0.82 - p.y * 0.57, p.x * 0.57 + p.y * 0.82) * 2.2 + vec2(t * 0.36, t * 0.19);
  float s1 = sin(p1.x + cos(p1.y * 0.94));
  float c1 = cos(p1.x + cos(p1.y * 0.94));
  float s2 = sin(p2.y - cos(p2.x * 1.06));
  float c2 = cos(p2.y - cos(p2.x * 1.06));
  float s3 = sin(p3.x * 0.9 + p3.y * 0.85);
  float divX = -0.33 * s1 - 0.22 * c2 * 0.7 - 0.16 * s3;
  float divZ = -0.30 * s2 - 0.21 * c1 * 0.65 - 0.16 * s3;
  float crossXZ = 0.18 * (c1 * s2 - s1 * c2);
  float detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  float focus = clamp(1.0 / detJ - 0.72, 0.0, 2.0);
  float web = 1.0 - smoothstep(0.02, 0.20, icVoronoiEdge(p * 0.92 + vec2(c1, s2) * 0.15, t * 0.85));
  return focus * (0.45 + 0.85 * web);
}
float icHullDist(vec2 p, vec2 c) {
  vec2 d = p - c;
  return length(vec2(d.x * 0.36, d.y * 0.72));
}
void main() {
  // Uniform control flow: screen-footprint derivative LOD evaluated before any branch.
  vec2 pxStep = abs(dFdx(vWorld.xz)) + abs(dFdy(vWorld.xz));
  float pxFoot = max(length(pxStep), 1e-4);

  // 6-octave directional spectral harbor chop with Nyquist screen-footprint LOD.
  vec2 xz = vec2(vWorld.x + uTime * 0.38, vWorld.z + uTime * 0.16);
  vec2 slope = vec2(0.0);
  float filteredVar = 0.0;
  float angle = 0.64;
  float freq = 0.56;
  float amp = 0.088;
  float spd = 1.15;
  for (int i = 0; i < 6; i++) {
    vec2 dir = vec2(sin(angle), cos(angle));
    float lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    float ph = dot(dir, xz) * freq - uTime * spd;
    float w = exp(sin(ph) - 1.0);
    float kAmp = freq * amp;
    slope += dir * (w * cos(ph) * kAmp * lod);
    filteredVar += (1.0 - lod) * kAmp * kAmp;
    angle += 1.14;
    freq *= 1.54;
    amp *= 0.62;
    spd *= 1.16;
  }
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y) + vNormal * 0.0001 + vec3(vUv.x * 0.0));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);

  // Harbor bathymetry: shallow near stilt pier (z ~ -12) & far quay wall (z ~ -46), deeper channel mid-river.
  float nearPier = clamp((-12.0 - vWorld.z) / 8.0, 0.0, 1.0);
  float farQuay = clamp((vWorld.z + 46.5) / 7.5, 0.0, 1.0);
  float shoreFactor = min(nearPier, farQuay);
  float dBoat = min(
    min(icHullDist(vWorld.xz, boatA.xy), icHullDist(vWorld.xz, boatA.zw)),
    min(icHullDist(vWorld.xz, boatB.xy), icHullDist(vWorld.xz, boatB.zw))
  );
  float hullShelf = smoothstep(0.85, 2.2, dBoat);
  float depth = max(0.08, (0.28 + 3.4 * smoothstep(0.0, 1.0, shoreFactor) * (0.65 + 0.35 * hullShelf)) * (0.88 + 0.24 * icVnoise(vWorld.xz * 0.09)));

  // Sierra measured two-way Beer-Lambert clear-water optics [0.298, 0.058, 0.044].
  vec3 SIGMA = vec3(0.298, 0.058, 0.044);
  float cosView = max(V.y, 0.08);
  float sinT2 = (1.0 - cosView * cosView) / 1.776889;
  float cosT = sqrt(max(1.0 - sinT2, 0.08));
  float pathUp = depth / cosT;
  float pathDown = depth / max(L.y, 0.16);
  vec3 T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  vec3 T_view = exp(-SIGMA * pathUp);

  // Refracted harbor silt/timber bed + Jacobian shallow-water caustics.
  vec2 bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.20)) + N.xz * (depth * 0.30);
  float bedVar = icVnoise(bedXZ * 0.38) * 0.65 + icVnoise(bedXZ * 1.45) * 0.35;
  vec3 harborBed = mix(vec3(0.09, 0.13, 0.12), vec3(0.26, 0.25, 0.19), bedVar);
  float causticLod = smoothstep(0.65, 0.12, pxFoot * 0.45);
  float causticMask = smoothstep(0.05, 0.36, depth) * exp(-depth * 0.55) * causticLod;
  float caustic = icJacobianCaustic(bedXZ * 0.52, uTime * 1.05) * causticMask;
  vec3 bedLit = harborBed * (vec3(0.12, 0.16, 0.18) + vec3(1.0, 0.72, 0.48) * (0.34 + caustic * 0.85));

  // Deep teal-emerald harbor water volume scatter (harmonized with dusk dock accent #36c9a4).
  vec3 scatterCol = vec3(0.022, 0.105, 0.112);
  vec3 transmitted = bedLit * T_twoWay + scatterCol * (1.0 - T_view);

  // Dielectric Schlick Fresnel (F0 = 0.02) venice-sunset dusk sky reflection & GGX sun path.
  float ndv = max(dot(N, V), 0.001);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  float ry = max(R.y, 0.01);
  vec3 horizonSky = vec3(0.76, 0.40, 0.22);
  vec3 zenithSky = vec3(0.09, 0.13, 0.24);
  vec3 skyRef = mix(horizonSky, zenithSky, smoothstep(0.015, 0.48, ry));
  float sunAureole = pow(max(dot(R, L), 0.0), 7.0) * exp(-ry * 4.5) * 0.55;
  skyRef += vec3(1.0, 0.68, 0.38) * sunAureole;

  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float rough = clamp(0.036 + sqrt(filteredVar) * 0.15, 0.036, 0.38);
  float a2 = rough * rough;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  vec3 sunSpec = vec3(1.0, 0.78, 0.52) * min(ggxD * F * 0.20, 2.8);

  // Warm shimmering amber reflection columns cast onto the harbor chop by the 4 moored trawler mast lamps.
  vec2 pertXZ = vWorld.xz + N.xz * 2.8;
  float l0 = exp(-pow((pertXZ.x - boatA.x) * 0.42, 2.0)) * smoothstep(boatA.y - 3.0, boatA.y + 12.0, vWorld.z) * smoothstep(-10.5, boatA.y - 1.5, vWorld.z);
  float l1 = exp(-pow((pertXZ.x - boatA.z) * 0.42, 2.0)) * smoothstep(boatA.w - 3.0, boatA.w + 12.0, vWorld.z) * smoothstep(-10.5, boatA.w - 1.5, vWorld.z);
  float l2 = exp(-pow((pertXZ.x - boatB.x) * 0.42, 2.0)) * smoothstep(boatB.y - 3.0, boatB.y + 12.0, vWorld.z) * smoothstep(-10.5, boatB.y - 1.5, vWorld.z);
  float l3 = exp(-pow((pertXZ.x - boatB.z) * 0.42, 2.0)) * smoothstep(boatB.w - 3.0, boatB.w + 12.0, vWorld.z) * smoothstep(-10.5, boatB.w - 1.5, vWorld.z);
  float lampSpark = 0.55 + 0.45 * sin(vWorld.z * 2.4 - uTime * 3.1 + slope.x * 9.0);
  vec3 lanternRefl = vec3(1.0, 0.56, 0.16) * (l0 + l1 + l2 + l3) * (0.28 + 0.42 * F) * lampSpark;

  vec3 col = mix(transmitted, skyRef, clamp(F * 0.90, 0.0, 0.94)) + sunSpec + lanternRefl;

  // Voronoi bubble-edge foam around moored trawler hulls, near pier pilings & far quay wall.
  float foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  float vor = icVoronoiEdge(vec2(vWorld.x * 0.85 + uTime * 0.22, vWorld.z * 0.85 - uTime * 0.18), uTime * 0.8);
  float bubbleWeb = 1.0 - smoothstep(0.03, 0.24, vor);
  float pierEdge = 1.0 - smoothstep(0.0, 2.8, -12.0 - vWorld.z);
  float quayEdge = 1.0 - smoothstep(0.0, 3.2, vWorld.z + 46.5);
  float boatWake = (1.0 - smoothstep(0.95, 1.95, dBoat)) * (0.65 + 0.35 * sin(dBoat * 7.5 - uTime * 2.4));
  float foam = clamp((max(max(pierEdge, quayEdge) * 0.85, boatWake) * mix(0.45, 0.35 + 0.9 * bubbleWeb, foamLod)), 0.0, 0.82);
  vec3 foamLit = vec3(0.92, 0.80, 0.68) * (0.38 + 0.32 * max(F, 0.25));
  col = mix(col, foamLit, foam * 0.78);

  // Subtle dusk atmospheric perspective toward the far harbor bank.
  float dist = length(cameraPosition - vWorld);
  float fogT = smoothstep(42.0, 180.0, dist);
  col = mix(col, vec3(0.48, 0.24, 0.14), fogT * 0.24);
  outColor = vec4(col, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
fn icHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn icHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn icVnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(icHash21(i), icHash21(i + vec2<f32>(1.0, 0.0)), u.x),
             mix(icHash21(i + vec2<f32>(0.0, 1.0)), icHash21(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
fn icVoronoiEdge(p: vec2<f32>, t: f32) -> f32 {
  let base = floor(p);
  let cell = fract(p);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      let rnd = icHash22(base + g);
      let pt = g + vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(t * 0.8) + 6.2831853 * rnd);
      let dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
fn icJacobianCaustic(p: vec2<f32>, t: f32) -> f32 {
  let p1 = p * 1.15 + vec2<f32>(t * 0.30, -t * 0.22);
  let p2 = p * 1.72 + vec2<f32>(-t * 0.26, t * 0.34);
  let p3 = vec2<f32>(p.x * 0.82 - p.y * 0.57, p.x * 0.57 + p.y * 0.82) * 2.2 + vec2<f32>(t * 0.36, t * 0.19);
  let s1 = sin(p1.x + cos(p1.y * 0.94));
  let c1 = cos(p1.x + cos(p1.y * 0.94));
  let s2 = sin(p2.y - cos(p2.x * 1.06));
  let c2 = cos(p2.y - cos(p2.x * 1.06));
  let s3 = sin(p3.x * 0.9 + p3.y * 0.85);
  let divX = -0.33 * s1 - 0.22 * c2 * 0.7 - 0.16 * s3;
  let divZ = -0.30 * s2 - 0.21 * c1 * 0.65 - 0.16 * s3;
  let crossXZ = 0.18 * (c1 * s2 - s1 * c2);
  let detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  let focus = clamp(1.0 / detJ - 0.72, 0.0, 2.0);
  let web = 1.0 - smoothstep(0.02, 0.20, icVoronoiEdge(p * 0.92 + vec2<f32>(c1, s2) * 0.15, t * 0.85));
  return focus * (0.45 + 0.85 * web);
}
fn icHullDist(p: vec2<f32>, c: vec2<f32>) -> f32 {
  let d = p - c;
  return length(vec2<f32>(d.x * 0.36, d.y * 0.72));
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  // Uniform control flow: screen-footprint derivative LOD evaluated before any branch.
  let pxStep = abs(dpdx(vWorld.xz)) + abs(dpdy(vWorld.xz));
  let pxFoot = max(length(pxStep), 1e-4);

  let xz = vec2<f32>(vWorld.x + aura.u_time * 0.38, vWorld.z + aura.u_time * 0.16);
  var slope = vec2<f32>(0.0, 0.0);
  var filteredVar = 0.0;
  var angle = 0.64;
  var freq = 0.56;
  var amp = 0.088;
  var spd = 1.15;
  for (var i = 0; i < 6; i = i + 1) {
    let dir = vec2<f32>(sin(angle), cos(angle));
    let lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    let ph = dot(dir, xz) * freq - aura.u_time * spd;
    let w = exp(sin(ph) - 1.0);
    let kAmp = freq * amp;
    slope = slope + dir * (w * cos(ph) * kAmp * lod);
    filteredVar = filteredVar + (1.0 - lod) * kAmp * kAmp;
    angle = angle + 1.14;
    freq = freq * 1.54;
    amp = amp * 0.62;
    spd = spd * 1.16;
  }
  let N = normalize(vec3<f32>(-slope.x, 1.0, -slope.y) + vNormal * 0.0001 + vec3<f32>(vUv.x * 0.0));
  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);

  let nearPier = clamp((-12.0 - vWorld.z) / 8.0, 0.0, 1.0);
  let farQuay = clamp((vWorld.z + 46.5) / 7.5, 0.0, 1.0);
  let shoreFactor = min(nearPier, farQuay);
  let dBoat = min(
    min(icHullDist(vWorld.xz, aura.u_boatA.xy), icHullDist(vWorld.xz, aura.u_boatA.zw)),
    min(icHullDist(vWorld.xz, aura.u_boatB.xy), icHullDist(vWorld.xz, aura.u_boatB.zw))
  );
  let hullShelf = smoothstep(0.85, 2.2, dBoat);
  let depth = max(0.08, (0.28 + 3.4 * smoothstep(0.0, 1.0, shoreFactor) * (0.65 + 0.35 * hullShelf)) * (0.88 + 0.24 * icVnoise(vWorld.xz * 0.09)));

  let SIGMA = vec3<f32>(0.298, 0.058, 0.044);
  let cosView = max(V.y, 0.08);
  let sinT2 = (1.0 - cosView * cosView) / 1.776889;
  let cosT = sqrt(max(1.0 - sinT2, 0.08));
  let pathUp = depth / cosT;
  let pathDown = depth / max(L.y, 0.16);
  let T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  let T_view = exp(-SIGMA * pathUp);

  let bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.20)) + N.xz * (depth * 0.30);
  let bedVar = icVnoise(bedXZ * 0.38) * 0.65 + icVnoise(bedXZ * 1.45) * 0.35;
  let harborBed = mix(vec3<f32>(0.09, 0.13, 0.12), vec3<f32>(0.26, 0.25, 0.19), vec3<f32>(bedVar));
  let causticLod = smoothstep(0.65, 0.12, pxFoot * 0.45);
  let causticMask = smoothstep(0.05, 0.36, depth) * exp(-depth * 0.55) * causticLod;
  let caustic = icJacobianCaustic(bedXZ * 0.52, aura.u_time * 1.05) * causticMask;
  let bedLit = harborBed * (vec3<f32>(0.12, 0.16, 0.18) + vec3<f32>(1.0, 0.72, 0.48) * (0.34 + caustic * 0.85));

  let scatterCol = vec3<f32>(0.022, 0.105, 0.112);
  let transmitted = bedLit * T_twoWay + scatterCol * (vec3<f32>(1.0) - T_view);

  let ndv = max(dot(N, V), 0.001);
  let F = 0.02 + 0.98 * a3dPow(1.0 - ndv, 5.0);
  let R = reflect(-V, N);
  let ry = max(R.y, 0.01);
  let horizonSky = vec3<f32>(0.76, 0.40, 0.22);
  let zenithSky = vec3<f32>(0.09, 0.13, 0.24);
  var skyRef = mix(horizonSky, zenithSky, vec3<f32>(smoothstep(0.015, 0.48, ry)));
  let sunAureole = a3dPow(max(dot(R, L), 0.0), 7.0) * exp(-ry * 4.5) * 0.55;
  skyRef = skyRef + vec3<f32>(1.0, 0.68, 0.38) * sunAureole;

  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let rough = clamp(0.036 + sqrt(filteredVar) * 0.15, 0.036, 0.38);
  let a2 = rough * rough;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  let sunSpec = vec3<f32>(1.0, 0.78, 0.52) * min(ggxD * F * 0.20, 2.8);

  let pertXZ = vWorld.xz + N.xz * 2.8;
  let l0 = exp(-a3dPow((pertXZ.x - aura.u_boatA.x) * 0.42, 2.0)) * smoothstep(aura.u_boatA.y - 3.0, aura.u_boatA.y + 12.0, vWorld.z) * smoothstep(-10.5, aura.u_boatA.y - 1.5, vWorld.z);
  let l1 = exp(-a3dPow((pertXZ.x - aura.u_boatA.z) * 0.42, 2.0)) * smoothstep(aura.u_boatA.w - 3.0, aura.u_boatA.w + 12.0, vWorld.z) * smoothstep(-10.5, aura.u_boatA.w - 1.5, vWorld.z);
  let l2 = exp(-a3dPow((pertXZ.x - aura.u_boatB.x) * 0.42, 2.0)) * smoothstep(aura.u_boatB.y - 3.0, aura.u_boatB.y + 12.0, vWorld.z) * smoothstep(-10.5, aura.u_boatB.y - 1.5, vWorld.z);
  let l3 = exp(-a3dPow((pertXZ.x - aura.u_boatB.z) * 0.42, 2.0)) * smoothstep(aura.u_boatB.w - 3.0, aura.u_boatB.w + 12.0, vWorld.z) * smoothstep(-10.5, aura.u_boatB.w - 1.5, vWorld.z);
  let lampSpark = 0.55 + 0.45 * sin(vWorld.z * 2.4 - aura.u_time * 3.1 + slope.x * 9.0);
  let lanternRefl = vec3<f32>(1.0, 0.56, 0.16) * (l0 + l1 + l2 + l3) * (0.28 + 0.42 * F) * lampSpark;

  var col = mix(transmitted, skyRef, vec3<f32>(clamp(F * 0.90, 0.0, 0.94))) + sunSpec + lanternRefl;

  let foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  let vor = icVoronoiEdge(vec2<f32>(vWorld.x * 0.85 + aura.u_time * 0.22, vWorld.z * 0.85 - aura.u_time * 0.18), aura.u_time * 0.8);
  let bubbleWeb = 1.0 - smoothstep(0.03, 0.24, vor);
  let pierEdge = 1.0 - smoothstep(0.0, 2.8, -12.0 - vWorld.z);
  let quayEdge = 1.0 - smoothstep(0.0, 3.2, vWorld.z + 46.5);
  let boatWake = (1.0 - smoothstep(0.95, 1.95, dBoat)) * (0.65 + 0.35 * sin(dBoat * 7.5 - aura.u_time * 2.4));
  let foam = clamp(max(max(pierEdge, quayEdge) * 0.85, boatWake) * mix(0.45, 0.35 + 0.9 * bubbleWeb, foamLod), 0.0, 0.82);
  let foamLit = vec3<f32>(0.92, 0.80, 0.68) * (0.38 + 0.32 * max(F, 0.25));
  col = mix(col, foamLit, vec3<f32>(foam * 0.78));

  let dist = length(aura.u_cameraPosition - vWorld);
  let fogT = smoothstep(42.0, 180.0, dist);
  col = mix(col, vec3<f32>(0.48, 0.24, 0.14), vec3<f32>(fogT * 0.24));
  return vec4<f32>(col, 1.0);
}`);

  return {
    glsl: { vertex: DUAL_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: DUAL_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      boatA: { type: "vec4", value: [b0[0], b0[1], b1[0], b1[1]] },
      boatB: { type: "vec4", value: [b2[0], b2[1], b3[0], b3[1]] },
      sunDir: { type: "vec3", value: [...sunDir] }
    },
    transparent: false,
    depthWrite: true,
    side: "double"
  };
}
