import {
  material,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec
} from "@aura3d/engine";
import { valleyRiverCenterX, valleyRiverHalfWidth } from "../terrain";

const RIVER_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vRiverWorld;
out vec3 vRiverNormal;
out vec2 vRiverUv;
void main() {
  float t = uTime;
  vec3 displaced = position;
  float swell =
    sin(position.z * 0.65 - t * 1.9 + position.x * 0.35) * 0.032 +
    cos(position.x * 1.45 + position.z * 0.9 - t * 2.4) * 0.018;
  displaced.y += swell;
  vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
  vRiverWorld = worldPos.xyz;
  vRiverNormal = normalize(normalMatrix * normal);
  vRiverUv = uv;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}`;

const RIVER_FRAGMENT_GLSL = /* glsl */ `
in vec3 vRiverWorld;
in vec3 vRiverNormal;
in vec2 vRiverUv;
out vec4 outColor;

vec3 rSrgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, lessThanEqual(c, vec3(0.04045)));
}

float rHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float rNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rHash(i), rHash(i + vec2(1.0, 0.0)), u.x),
    mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  float t = uTime;
  vec2 wp = vRiverWorld.xz;

  // Bank-to-bank edge distance (0 = center channel, 1 = bank edge)
  float bankDist = clamp(abs(vRiverUv.y * 2.0 - 1.0), 0.0, 1.0);

  // Flowing multi-octave river current waves (flowing along +Z)
  vec2 flow1 = wp * vec2(0.55, 0.34) + vec2(0.0, -t * 0.92);
  vec2 flow2 = wp * vec2(1.18, 0.78) + vec2(t * 0.24, -t * 1.48);
  vec2 flow3 = wp * vec2(2.35, 1.85) + vec2(-t * 0.38, -t * 2.15);

  float n1 = rNoise(flow1);
  float n2 = rNoise(flow2);
  float n3 = rNoise(flow3);

  float waveA = sin(wp.x * 1.55 + wp.y * 0.95 - t * 2.2 + n1 * 2.6);
  float waveB = cos(wp.x * 2.4 - wp.y * 1.75 - t * 2.65 + n2 * 2.2);
  float waveC = sin((wp.x * 1.9 - wp.y * 2.3) + t * 3.1 + n3 * 1.8);
  float rippleSum = waveA * 0.45 + waveB * 0.35 + waveC * 0.2;

  // Flowing sunlit caustics visible in translucent river shallows & channel
  float causticA = rNoise(wp * 0.95 + vec2(n2 * 0.55, -t * 0.78));
  float causticB = rNoise(wp * 1.65 - vec2(n1 * 0.45, t * 1.05) + vec2(7.3, 4.1));
  float causticWeb = pow(clamp(1.0 - abs(causticA - causticB) * 2.4, 0.0, 1.0), 3.0);
  float causticRibbon = smoothstep(0.32, 0.92, (waveA * 0.5 + waveB * 0.5) * 0.5 + 0.5) * 0.45 + causticWeb * 0.65;

  vec3 shallowLin = rSrgbToLinear(shallowColor);
  vec3 deepLin = rSrgbToLinear(deepColor);
  vec3 foamLin = rSrgbToLinear(foamColor);
  vec3 horizonLin = rSrgbToLinear(skyHorizon);
  vec3 zenithLin = rSrgbToLinear(skyZenith);

  // Depth gradient: sunlit turquoise shallows along banks & ford, deep sapphire-emerald channel center
  float fordMask = exp(-pow((wp.y + 12.0) * 0.24, 2.0));
  float depthFactor = smoothstep(0.86, 0.14, bankDist) * (1.0 - fordMask * 0.52);
  vec3 waterRgb = mix(shallowLin, deepLin, depthFactor);

  // High-contrast flowing wave-trough darkening & sunlit aqua wave-crest relief so ripples read unmistakably
  float waveRelief = clamp(rippleSum * 0.5 + 0.5, 0.0, 1.0);
  waterRgb *= mix(0.68, 1.34, waveRelief);

  // Caustic sunlight glow strongest in clear shallows and rippling crests
  float causticBoost = mix(0.46, 0.22, depthFactor);
  waterRgb += mix(shallowLin, foamLin, 0.42) * causticRibbon * causticBoost;

  // Flowing whitewater current streaks along the river channel
  float streak = smoothstep(0.54, 0.88, rNoise(vec2(wp.x * 1.9 + n1 * 0.65, wp.y * 0.24 - t * 0.95)));
  waterRgb = mix(waterRgb, mix(shallowLin, foamLin, 0.72), streak * 0.24);

  // Organic shoreline lace foam along winding banks + lively whitewater riffles across the stone ford
  float shoreBand = smoothstep(0.52, 0.94, bankDist);
  float shorePulse = sin((1.0 - bankDist) * 16.0 - t * 2.6 + n2 * 4.5) * 0.5 + 0.5;
  float shoreFoam = shoreBand * smoothstep(0.32, 0.76, shorePulse * (0.55 + n3 * 0.75)) * 0.78 +
    smoothstep(0.86, 0.98, bankDist) * (0.5 + n2 * 0.45);
  float fordFoam = fordMask * smoothstep(0.42, 0.82, n2 * 0.6 + n3 * 0.55) * (0.56 + 0.35 * (1.0 - bankDist));
  float foamAmt = clamp(shoreFoam + fordFoam, 0.0, 0.9);

  // Bold perturbed liquid surface normal for crisp sky reflections & sparkling golden sun glints
  vec2 grad = vec2(
    (waveA * 0.48 + waveC * 0.36 + (n2 - 0.5) * 1.1) * 0.28,
    (waveB * 0.48 - waveC * 0.32 + (n3 - 0.5) * 1.1) * 0.28
  );
  vec3 N = normalize(vec3(vRiverNormal.x + grad.x, 1.0, vRiverNormal.z + grad.y));
  vec3 V = normalize(cameraPosition - vRiverWorld);
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.04 + 0.96 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.4);

  // Rich cerulean sky & green canopy reflection (capped so grazing views keep deep water richness!)
  vec3 R = reflect(-V, N);
  float skyT = clamp(R.y * 0.85 + 0.14, 0.0, 1.0);
  vec3 skyEnv = mix(horizonLin, zenithLin, pow(skyT, 0.68));
  vec3 canopyTint = rSrgbToLinear(vec3(0.10, 0.38, 0.20));
  float canopyHint = smoothstep(0.32, 0.85, bankDist) * (1.0 - skyT) * 0.42;
  vec3 reflColor = mix(skyEnv, canopyTint, canopyHint);

  waterRgb = mix(waterRgb, reflColor, clamp(fresnel * 0.38, 0.0, 0.36));

  // Crisp sparkling golden sun glints across animated wavelets
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);
  float ndoth = max(dot(N, H), 0.0);
  vec3 sunWarm = rSrgbToLinear(vec3(1.0, 0.96, 0.82));
  float broadSheen = pow(ndoth, 32.0) * 0.34;
  float sparkleGlint = pow(ndoth, 130.0) * 1.85 * (0.65 + 0.7 * smoothstep(0.2, 0.88, n3));
  float microGlint = pow(max(dot(normalize(N + vec3(grad.y * 0.75, 0.0, -grad.x * 0.75)), H), 0.0), 210.0) * 2.1;
  waterRgb += sunWarm * (broadSheen + sparkleGlint + microGlint);

  // Blend sunlit whitewater foam on top
  waterRgb = mix(waterRgb, foamLin * (0.92 + 0.08 * rippleSum), foamAmt);

  // Soft valley atmospheric distance blend
  float dist = length(cameraPosition - vRiverWorld);
  float fogT = clamp((dist - 66.0) / 210.0, 0.0, 0.22);
  waterRgb = mix(waterRgb, rSrgbToLinear(fogColor), fogT);

  float alpha = mix(0.80, 0.96, clamp(depthFactor * 0.72 + fresnel * 0.35 + foamAmt * 0.55, 0.0, 1.0));
  outColor = vec4(waterRgb, alpha);
}`;

const RIVER_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct RiverVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>
) -> RiverVertexOut {
  let t = aura.u_time;
  var displaced = position;
  let swell =
    sin(position.z * 0.65 - t * 1.9 + position.x * 0.35) * 0.032 +
    cos(position.x * 1.45 + position.z * 0.9 - t * 2.4) * 0.018;
  displaced.y = displaced.y + swell;
  let worldPos = aura.u_modelMatrix * vec4<f32>(displaced, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * worldPos;
  var out: RiverVertexOut;
  out.world = worldPos.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(normal, 0.0)).xyz);
  out.uv = uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const RIVER_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn rSrgbToLinear(c: vec3<f32>) -> vec3<f32> {
  let lo = c / 12.92;
  let hi = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
  return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn rHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn rNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(rHash(i), rHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(rHash(i + vec2<f32>(0.0, 1.0)), rHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_time;
  let wp = world.xz;

  let bankDist = clamp(abs(uv.y * 2.0 - 1.0), 0.0, 1.0);

  let flow1 = wp * vec2<f32>(0.55, 0.34) + vec2<f32>(0.0, -t * 0.92);
  let flow2 = wp * vec2<f32>(1.18, 0.78) + vec2<f32>(t * 0.24, -t * 1.48);
  let flow3 = wp * vec2<f32>(2.35, 1.85) + vec2<f32>(-t * 0.38, -t * 2.15);

  let n1 = rNoise(flow1);
  let n2 = rNoise(flow2);
  let n3 = rNoise(flow3);

  let waveA = sin(wp.x * 1.55 + wp.y * 0.95 - t * 2.2 + n1 * 2.6);
  let waveB = cos(wp.x * 2.4 - wp.y * 1.75 - t * 2.65 + n2 * 2.2);
  let waveC = sin((wp.x * 1.9 - wp.y * 2.3) + t * 3.1 + n3 * 1.8);
  let rippleSum = waveA * 0.45 + waveB * 0.35 + waveC * 0.2;

  let causticA = rNoise(wp * 0.95 + vec2<f32>(n2 * 0.55, -t * 0.78));
  let causticB = rNoise(wp * 1.65 - vec2<f32>(n1 * 0.45, t * 1.05) + vec2<f32>(7.3, 4.1));
  let causticWeb = pow(clamp(1.0 - abs(causticA - causticB) * 2.4, 0.0, 1.0), 3.0);
  let causticRibbon = smoothstep(0.32, 0.92, (waveA * 0.5 + waveB * 0.5) * 0.5 + 0.5) * 0.45 + causticWeb * 0.65;

  let shallowLin = rSrgbToLinear(aura.u_shallowColor);
  let deepLin = rSrgbToLinear(aura.u_deepColor);
  let foamLin = rSrgbToLinear(aura.u_foamColor);
  let horizonLin = rSrgbToLinear(aura.u_skyHorizon);
  let zenithLin = rSrgbToLinear(aura.u_skyZenith);

  let fordDelta = (wp.y + 12.0) * 0.24;
  let fordMask = exp(-(fordDelta * fordDelta));
  let depthFactor = smoothstep(0.86, 0.14, bankDist) * (1.0 - fordMask * 0.52);
  var waterRgb = mix(shallowLin, deepLin, depthFactor);

  let waveRelief = clamp(rippleSum * 0.5 + 0.5, 0.0, 1.0);
  waterRgb = waterRgb * mix(0.68, 1.34, waveRelief);

  let causticBoost = mix(0.46, 0.22, depthFactor);
  waterRgb = waterRgb + mix(shallowLin, foamLin, 0.42) * causticRibbon * causticBoost;

  let streak = smoothstep(0.54, 0.88, rNoise(vec2<f32>(wp.x * 1.9 + n1 * 0.65, wp.y * 0.24 - t * 0.95)));
  waterRgb = mix(waterRgb, mix(shallowLin, foamLin, 0.72), streak * 0.24);

  let shoreBand = smoothstep(0.52, 0.94, bankDist);
  let shorePulse = sin((1.0 - bankDist) * 16.0 - t * 2.6 + n2 * 4.5) * 0.5 + 0.5;
  let shoreFoam = shoreBand * smoothstep(0.32, 0.76, shorePulse * (0.55 + n3 * 0.75)) * 0.78 +
    smoothstep(0.86, 0.98, bankDist) * (0.5 + n2 * 0.45);
  let fordFoam = fordMask * smoothstep(0.42, 0.82, n2 * 0.6 + n3 * 0.55) * (0.56 + 0.35 * (1.0 - bankDist));
  let foamAmt = clamp(shoreFoam + fordFoam, 0.0, 0.9);

  let grad = vec2<f32>(
    (waveA * 0.48 + waveC * 0.36 + (n2 - 0.5) * 1.1) * 0.28,
    (waveB * 0.48 - waveC * 0.32 + (n3 - 0.5) * 1.1) * 0.28
  );
  let N = normalize(vec3<f32>(normal.x + grad.x, 1.0, normal.z + grad.y));
  let V = normalize(aura.u_cameraPosition - world);
  let ndotv = max(dot(N, V), 0.0);
  let fresnel = 0.04 + 0.96 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.4);

  let R = reflect(-V, N);
  let skyT = clamp(R.y * 0.85 + 0.14, 0.0, 1.0);
  let skyEnv = mix(horizonLin, zenithLin, pow(skyT, 0.68));
  let canopyTint = rSrgbToLinear(vec3<f32>(0.10, 0.38, 0.20));
  let canopyHint = smoothstep(0.32, 0.85, bankDist) * (1.0 - skyT) * 0.42;
  let reflColor = mix(skyEnv, canopyTint, canopyHint);

  waterRgb = mix(waterRgb, reflColor, clamp(fresnel * 0.38, 0.0, 0.36));

  let L = normalize(aura.u_sunDir);
  let H = normalize(L + V);
  let ndoth = max(dot(N, H), 0.0);
  let sunWarm = rSrgbToLinear(vec3<f32>(1.0, 0.96, 0.82));
  let broadSheen = pow(ndoth, 32.0) * 0.34;
  let sparkleGlint = pow(ndoth, 130.0) * 1.85 * (0.65 + 0.7 * smoothstep(0.2, 0.88, n3));
  let microN = normalize(N + vec3<f32>(grad.y * 0.75, 0.0, -grad.x * 0.75));
  let microGlint = pow(max(dot(microN, H), 0.0), 210.0) * 2.1;
  waterRgb = waterRgb + sunWarm * (broadSheen + sparkleGlint + microGlint);

  waterRgb = mix(waterRgb, foamLin * (0.92 + 0.08 * rippleSum), foamAmt);

  let dist = length(aura.u_cameraPosition - world);
  let fogT = clamp((dist - 66.0) / 210.0, 0.0, 0.22);
  waterRgb = mix(waterRgb, rSrgbToLinear(aura.u_fogColor), fogT);

  let alpha = mix(0.80, 0.96, clamp(depthFactor * 0.72 + fresnel * 0.35 + foamAmt * 0.55, 0.0, 1.0));
  return vec4<f32>(waterRgb, alpha);
}`;

/**
 * Curved, densely subdivided river-channel surface following `valleyRiverCenterX(z)`
 * with bank-to-bank UVs (`v in [0, 1]`) so animated foam hugs both winding riverbanks.
 */
export function buildValleyRiverGeometry(zMin = -66, zMax = 66, lengthSegs = 96, widthSegs = 14): AuraCustomGeometrySpec {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= lengthSegs; i += 1) {
    const u = i / lengthSegs;
    const z = zMin + (zMax - zMin) * u;
    const cx = valleyRiverCenterX(z);
    const halfW = valleyRiverHalfWidth(z) * 1.44;
    for (let j = 0; j <= widthSegs; j += 1) {
      const v = j / widthSegs;
      const x = cx + (v * 2 - 1) * halfW;
      positions.push(x, 0, z);
      normals.push(0, 1, 0);
      uvs.push(u * 18, v);
    }
  }

  const stride = widthSegs + 1;
  for (let i = 0; i < lengthSegs; i += 1) {
    for (let j = 0; j < widthSegs; j += 1) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // CCW upward (+Y) winding: (c - a) x (b - a) = (+Z) x (+X) = +Y
      indices.push(a, c, b, b, c, d);
    }
  }

  return {
    kind: "aura-custom-geometry",
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  };
}

/**
 * Paired GLSL + WGSL animated flowing river shader: multi-wave vertex ripples,
 * turquoise-to-sapphire depth gradient, dancing riverbed caustics, Fresnel sky
 * reflections, sparkling golden sun glints, and animated bank/ford foam.
 */
export function buildValleyRiverWaterMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: {
      vertex: RIVER_VERTEX_GLSL,
      fragment: RIVER_FRAGMENT_GLSL
    },
    wgsl: {
      vertex: RIVER_VERTEX_WGSL,
      fragment: RIVER_FRAGMENT_WGSL
    },
    uniforms: {
      shallowColor: { type: "color3", value: "#2cd0d0" },
      deepColor: { type: "color3", value: "#064e7c" },
      foamColor: { type: "color3", value: "#f6feff" },
      skyHorizon: { type: "color3", value: "#68c2ee" },
      skyZenith: { type: "color3", value: "#1862cc" },
      sunDir: { type: "vec3", value: [-0.38, 0.54, 0.75] },
      fogColor: { type: "color3", value: "#c8daf0" }
    },
    transparent: true,
    depthWrite: false,
    fog: false
  });
}
