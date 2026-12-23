import type { PortableShaderSources } from "./PortableShaderMaterial";
import { LIVE_REFLECTION_VERTEX_GLSL, LIVE_REFLECTION_PANE_FRAGMENT_TEMPLATE, LIVE_REFLECTION_WATER_FRAGMENT_TEMPLATE } from "./shaders/LiveReflectionSurfaceShader.glsl";

/**
 * Live reflection surface programs (`createReflectionSurface` kinds `planar-reflector`, `refractor-glass` and
 * `water-refraction`, and the `surfaces.reflector` / `surfaces.refractor` / `surfaces.water` scene nodes).
 * GLSL ES 3.00 for WebGL2 and a WGSL twin for WebGPU, in two variants:
 *
 * - `"pane"` (planar mirror, mode 0, and refractor glass, mode 1): one capture texture `u_rsCapture`.
 *   Mode 0 shows the mirror capture (oblique near-plane clip). Mode 1 shows the refraction capture of the
 *   scene behind the pane, with Beer-Lambert transmittance `tint * exp(-absorption * thickness / cos)` and a
 *   Schlick-Fresnel environment reflection on top.
 * - `"water"` (mode 2): mirror capture `u_rsReflection` plus the refraction capture `u_rsRefraction` and its
 *   depth `u_rsRefractionDepth`. The refraction frustum's near plane lies in the water plane, so
 *   `linearDepth - near` is the water column under each surface texel; `/ cos` turns it into the in-water view
 *   path. Per-channel Beer-Lambert absorption with in-scatter toward the deep colour, then a Fresnel mix with the
 *   mirror capture. Distortion fades out at the shoreline so the bed does not smear above the waterline.
 *
 * Pane distortion is an analytic four-wave slope field in pane metres (`u_rsWaves.x` rad/m, `u_rsWaves.y` speed),
 * scaled by `u_rsOptics.x`, applied to the capture uv and to the shading normal. Water uses the eight-wave field
 * `LIVE_REFLECTION_WATER_WAVES` instead: water-like slopes (peak about 0.3), short waves faded out where they are
 * smaller than a pixel, a bed offset that grows with the column, and caustic light on the bed from the wave curvature. Roughness widens a 9-tap blur of
 * the captures. Captures hold linear radiance (`Renderer.renderProbeFace`); where a capture saw only background
 * (depth 1) and the scene has an environment map or procedural environment, that environment is shown instead.
 * `u_rsFlags.z` flips v on WebGPU, where render targets store row 0 at the top.
 */
export type LiveReflectionSurfaceShaderVariant = "pane" | "water";

/**
 * Water ripple field: `[directionX, directionY, frequency, phaseSpeed, slope]` per wave. Frequency multiplies
 * `2 pi / waveLength`; speeds follow deep-water dispersion (`sqrt(frequency)`), so long waves overtake short ones.
 * Directions and frequencies are unrelated, which keeps the sum from forming a visible grid. Both shader languages are
 * generated from this table.
 */
export const LIVE_REFLECTION_WATER_WAVES: readonly (readonly [number, number, number, number, number])[] = [
  [0.819, 0.574, 0.61, 0.86, 0.055],
  [-0.358, 0.934, 1.0, 1.1, 0.06],
  [0.988, -0.156, 1.57, 1.38, 0.055],
  [0.276, 0.961, 2.31, 1.67, 0.05],
  [-0.866, -0.5, 3.17, 1.96, 0.042],
  [0.643, -0.766, 4.43, 2.32, 0.036],
  [-0.985, 0.174, 6.29, 2.76, 0.021],
  [0.454, 0.891, 8.71, 3.25, 0.014]
];

/** Bend of the wave fronts: the sample point is displaced by `amount / k` along slow cross waves. */
const WATER_WARP = [[0.31, 0.47, 0.9], [-0.43, 0.27, 0.7]] as const;

/** Share of a wave in the light it focuses on the bed: grows with curvature, then falls as short waves blur out. */
const focusWeight = (frequency: number): number => Number(((3.2 * frequency) / (1 + (frequency / 3) ** 2)).toFixed(3));

const num = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/** `rsWaterField(p, footprint)`: xy = surface slope, z = light focusing (minus slope divergence / k, short waves damped; positive on crests). */
function waterFieldSource(language: "glsl" | "wgsl"): string {
  const glsl = language === "glsl";
  const v2 = glsl ? "vec2" : "vec2<f32>";
  const v3 = glsl ? "vec3" : "vec3<f32>";
  const u = glsl ? "" : "aura.";
  const f = glsl ? "float" : "let";
  const lines = LIVE_REFLECTION_WATER_WAVES.map(([x, y, frequency, speed, slope]) => {
    const d = `${v2}(${num(x)}, ${num(y)})`;
    const fade = `(1.0 - smoothstep(0.8, 2.6, footprint * k * ${num(frequency)}))`;
    return `  ph = dot(${d}, q) * ${num(frequency)} + t * ${num(speed)};
  a = ${num(slope)} * ${fade};
  s += ${v3}(${d} * cos(ph), ${num(focusWeight(frequency))} * sin(ph)) * a;`;
  }).join("\n");
  const [w0, w1] = WATER_WARP;
  return `
${glsl ? `vec3 rsWaterField(vec2 p, float footprint) {` : `fn rsWaterField(p: vec2<f32>, footprint: f32) -> vec3<f32> {`}
  ${f} t = ${u}u_time * ${u}u_rsWaves.y;
  ${f} k = ${u}u_rsWaves.x;
  ${glsl ? "vec2" : "var"} q = p * k;
  q += ${v2}(sin(dot(q, ${v2}(${num(w0[0])}, ${num(w0[1])})) + t * 0.31), cos(dot(q, ${v2}(${num(w1[0])}, ${num(w1[1])})) - t * 0.23)) * ${v2}(${num(w0[2])}, ${num(w1[2])});
  ${glsl ? "vec3 s = vec3(0.0);\n  float ph;\n  float a;" : "var s = vec3<f32>(0.0);\n  var ph: f32;\n  var a: f32;"}
${lines}
  return s;
}
`;
}

/** CPU twin of the shader's water field (used by tests): `[slopeX, slopeY, focusing]` at a point in pane metres. */
export function sampleLiveReflectionWaterField(x: number, y: number, time: number, waveLength: number, footprint = 0): [number, number, number] {
  const k = (2 * Math.PI) / waveLength;
  const [w0, w1] = WATER_WARP;
  const px = x * k, py = y * k;
  const qx = px + Math.sin(px * w0[0] + py * w0[1] + time * 0.31) * w0[2];
  const qy = py + Math.cos(px * w1[0] + py * w1[1] - time * 0.23) * w1[2];
  const out: [number, number, number] = [0, 0, 0];
  for (const [dx, dy, frequency, speed, slope] of LIVE_REFLECTION_WATER_WAVES) {
    const phase = (dx * qx + dy * qy) * frequency + time * speed;
    const e = Math.min(1, Math.max(0, (footprint * k * frequency - 0.8) / 1.8));
    const a = slope * (1 - e * e * (3 - 2 * e));
    out[0] += dx * Math.cos(phase) * a;
    out[1] += dy * Math.cos(phase) * a;
    out[2] += focusWeight(frequency) * Math.sin(phase) * a;
  }
  return out;
}

const GLSL_COMMON = `
in vec2 v_rsUv;
in vec2 v_rsLocal;
in vec3 v_rsWorld;
out vec4 outColor;
uniform vec4 u_rsTint;
uniform vec4 u_rsOptics;
uniform vec4 u_rsWaves;
uniform vec4 u_rsFlags;
uniform vec4 u_rsPane;
uniform vec4 u_rsTexel;
uniform vec3 u_rsNormal;
uniform vec3 u_rsAxisU;
uniform vec3 u_rsAxisV;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec3 u_a3dEnvSky;
uniform vec3 u_a3dEnvHorizon;
uniform vec3 u_a3dEnvGround;
uniform sampler2D u_a3dEnvMap;
uniform float u_a3dEnvMapEnabled;
uniform float u_a3dEnvMapIntensity;
uniform float u_a3dEnvMapRotation;
uniform float u_a3dEnvMapMaxLod;
uniform float u_a3dEnvMapEncoding;

vec3 rsEnv(vec3 direction, float roughness) {
  vec3 d = direction / max(length(direction), 1e-4);
  if (u_a3dEnvMapEnabled > 0.5) {
    float u = atan(d.z, d.x) * 0.15915494 + 0.5 + u_a3dEnvMapRotation;
    float v = acos(clamp(d.y, -1.0, 1.0)) * 0.31830989;
    vec4 texel = textureLod(u_a3dEnvMap, vec2(fract(u), clamp(v, 0.0, 1.0)), clamp(roughness * 8.0, 0.0, 8.0) * (u_a3dEnvMapMaxLod / 8.0));
    vec3 rgb = max(texel.rgb, vec3(0.0));
    if (u_a3dEnvMapEncoding > 0.5 && u_a3dEnvMapEncoding < 1.5) {
      float exponent = texel.a * 255.0;
      rgb = exponent <= 0.0 ? vec3(0.0) : max(texel.rgb * exp2(exponent - 128.0) * (255.0 / 256.0), vec3(0.0));
    }
    return rgb * u_a3dEnvMapIntensity;
  }
  vec3 c = mix(u_a3dEnvGround, u_a3dEnvSky, clamp(d.y * 0.5 + 0.5, 0.0, 1.0));
  return mix(c, u_a3dEnvHorizon, clamp(1.0 - abs(d.y), 0.0, 1.0) * 0.55);
}

vec2 rsWaveSlope(vec2 p) {
  float t = u_time * u_rsWaves.y;
  float k = u_rsWaves.x;
  vec2 d0 = vec2(0.80, 0.60);
  vec2 d1 = vec2(-0.45, 0.89);
  vec2 d2 = vec2(0.97, -0.24);
  vec2 d3 = vec2(-0.70, -0.71);
  vec2 s = d0 * cos(dot(d0, p) * k * 1.00 + t * 1.10) * 1.00;
  s += d1 * cos(dot(d1, p) * k * 1.73 + t * 1.37) * 0.58;
  s += d2 * cos(dot(d2, p) * k * 2.91 + t * 1.91) * 0.34;
  s += d3 * cos(dot(d3, p) * k * 4.37 + t * 2.43) * 0.20;
  return s * 0.47;
}

vec2 rsCapUv(vec2 uv, float side) {
  return vec2(0.5 + side * (uv.x - 0.5), uv.y);
}

vec2 rsSampleUv(vec2 uv) {
  vec2 c = clamp(uv, vec2(0.0), vec2(1.0));
  return u_rsFlags.z > 0.5 ? vec2(c.x, 1.0 - c.y) : c;
}

bool rsHasEnv() {
  return u_a3dEnvMapEnabled > 0.5 || dot(u_a3dEnvSky + u_a3dEnvHorizon + u_a3dEnvGround, vec3(1.0)) > 1e-5;
}

bool rsBackground(sampler2D depth, vec2 uv) {
  ivec2 size = ivec2(u_rsTexel.zw);
  ivec2 pixel = clamp(ivec2(rsSampleUv(uv) * u_rsTexel.zw), ivec2(0), size - ivec2(1));
  return texelFetch(depth, pixel, 0).r >= 0.999999;
}

vec3 rsBlur(sampler2D source, vec2 uv, float radiusTexels) {
  vec3 sum = textureLod(source, rsSampleUv(uv), 0.0).rgb;
  float count = 1.0;
  if (radiusTexels >= 0.5) {
    vec2 r = u_rsTexel.xy * radiusTexels;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(1.0, 0.0)), 0.0).rgb;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(-1.0, 0.0)), 0.0).rgb;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(0.0, 1.0)), 0.0).rgb;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(0.0, -1.0)), 0.0).rgb;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(0.7, 0.7)), 0.0).rgb;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(-0.7, 0.7)), 0.0).rgb;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(0.7, -0.7)), 0.0).rgb;
    sum += textureLod(source, rsSampleUv(uv + r * vec2(-0.7, -0.7)), 0.0).rgb;
    count = 9.0;
  }
  return max(sum / count, vec3(0.0));
}
`;

const GLSL_PANE_FRAGMENT = LIVE_REFLECTION_PANE_FRAGMENT_TEMPLATE(GLSL_COMMON);

const GLSL_WATER_FRAGMENT = LIVE_REFLECTION_WATER_FRAGMENT_TEMPLATE(GLSL_COMMON + waterFieldSource("glsl"));

const WGSL_VARYINGS = `
struct RsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) local: vec2<f32>,
  @location(2) world: vec3<f32>,
};`;

const WGSL_VERTEX = `/* @aura3d-bindings */
${WGSL_VARYINGS}
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> RsOut {
  var out: RsOut;
  out.uv = a_uv;
  out.local = a_position.xy;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  // Clip z from WebGL's [-w, w] to WebGPU's [0, w]; without it the surface covers whatever stands in front of it.
  let clip = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0);
  out.position = vec4<f32>(clip.xy, (clip.z + clip.w) * 0.5, clip.w);
  return out;
}
`;

const WGSL_COMMON = `
fn rsEnv(direction: vec3<f32>, roughness: f32) -> vec3<f32> {
  let d = direction / max(length(direction), 1e-4);
  if (aura.u_a3dEnvMapEnabled > 0.5) {
    let u = atan2(d.z, d.x) * 0.15915494 + 0.5 + aura.u_a3dEnvMapRotation;
    let v = acos(clamp(d.y, -1.0, 1.0)) * 0.31830989;
    let texel = textureSampleLevel(u_a3dEnvMapTexture, u_a3dEnvMapSampler, vec2<f32>(fract(u), clamp(v, 0.0, 1.0)), clamp(roughness * 8.0, 0.0, 8.0) * (aura.u_a3dEnvMapMaxLod / 8.0));
    var rgb = max(texel.rgb, vec3<f32>(0.0));
    if (aura.u_a3dEnvMapEncoding > 0.5 && aura.u_a3dEnvMapEncoding < 1.5) {
      let exponent = texel.a * 255.0;
      rgb = select(vec3<f32>(0.0), max(texel.rgb * exp2(exponent - 128.0) * (255.0 / 256.0), vec3<f32>(0.0)), exponent > 0.0);
    }
    return rgb * aura.u_a3dEnvMapIntensity;
  }
  let c = mix(aura.u_a3dEnvGround, aura.u_a3dEnvSky, clamp(d.y * 0.5 + 0.5, 0.0, 1.0));
  return mix(c, aura.u_a3dEnvHorizon, clamp(1.0 - abs(d.y), 0.0, 1.0) * 0.55);
}

fn rsWaveSlope(p: vec2<f32>) -> vec2<f32> {
  let t = aura.u_time * aura.u_rsWaves.y;
  let k = aura.u_rsWaves.x;
  let d0 = vec2<f32>(0.80, 0.60);
  let d1 = vec2<f32>(-0.45, 0.89);
  let d2 = vec2<f32>(0.97, -0.24);
  let d3 = vec2<f32>(-0.70, -0.71);
  var s = d0 * cos(dot(d0, p) * k * 1.00 + t * 1.10) * 1.00;
  s += d1 * cos(dot(d1, p) * k * 1.73 + t * 1.37) * 0.58;
  s += d2 * cos(dot(d2, p) * k * 2.91 + t * 1.91) * 0.34;
  s += d3 * cos(dot(d3, p) * k * 4.37 + t * 2.43) * 0.20;
  return s * 0.47;
}

fn rsCapUv(uv: vec2<f32>, side: f32) -> vec2<f32> {
  return vec2<f32>(0.5 + side * (uv.x - 0.5), uv.y);
}

fn rsSampleUv(uv: vec2<f32>) -> vec2<f32> {
  let c = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
  return select(c, vec2<f32>(c.x, 1.0 - c.y), aura.u_rsFlags.z > 0.5);
}

fn rsHasEnv() -> bool {
  return aura.u_a3dEnvMapEnabled > 0.5 || dot(aura.u_a3dEnvSky + aura.u_a3dEnvHorizon + aura.u_a3dEnvGround, vec3<f32>(1.0)) > 1e-5;
}

fn rsPixel(uv: vec2<f32>) -> vec2<i32> {
  let size = vec2<i32>(aura.u_rsTexel.zw);
  return clamp(vec2<i32>(rsSampleUv(uv) * aura.u_rsTexel.zw), vec2<i32>(0), size - vec2<i32>(1));
}

const RS_TAPS = array<vec2<f32>, 8>(
  vec2<f32>(1.0, 0.0), vec2<f32>(-1.0, 0.0), vec2<f32>(0.0, 1.0), vec2<f32>(0.0, -1.0),
  vec2<f32>(0.7, 0.7), vec2<f32>(-0.7, 0.7), vec2<f32>(0.7, -0.7), vec2<f32>(-0.7, -0.7)
);
`;

function wgslBlur(fn: string, texture: string): string {
  return `
fn ${fn}(uv: vec2<f32>, radiusTexels: f32) -> vec3<f32> {
  var sum = textureSampleLevel(${texture}Texture, ${texture}Sampler, rsSampleUv(uv), 0.0).rgb;
  var count = 1.0;
  if (radiusTexels >= 0.5) {
    let r = aura.u_rsTexel.xy * radiusTexels;
    for (var i = 0u; i < 8u; i = i + 1u) {
      sum += textureSampleLevel(${texture}Texture, ${texture}Sampler, rsSampleUv(uv + r * RS_TAPS[i]), 0.0).rgb;
    }
    count = 9.0;
  }
  return max(sum / count, vec3<f32>(0.0));
}
`;
}

const WGSL_PANE_FRAGMENT = `/* @aura3d-bindings */
${WGSL_VARYINGS}
${WGSL_COMMON}
${wgslBlur("rsBlurCapture", "u_rsCapture")}
@fragment fn fs_main(in: RsOut) -> @location(0) vec4<f32> {
  let normal = normalize(aura.u_rsNormal);
  let toEye = aura.u_cameraPosition - in.world;
  let viewDir = normalize(-toEye);
  let n = select(-normal, normal, dot(toEye, normal) >= 0.0);
  let cosTheta = clamp(abs(dot(viewDir, n)), 0.02, 1.0);
  let slope = rsWaveSlope(in.local * aura.u_rsPane.xy) * aura.u_rsOptics.x;
  let bent = normalize(n - aura.u_rsAxisU * slope.x - aura.u_rsAxisV * slope.y);
  let roughness = clamp(aura.u_rsOptics.y, 0.0, 1.0);
  let blur = roughness * aura.u_rsFlags.w;
  let f0 = aura.u_rsWaves.w;
  let fresnel = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
  let env = rsHasEnv();
  var color: vec3<f32>;
  if (aura.u_rsFlags.x < 0.5) {
    let uv = rsCapUv(in.uv, aura.u_rsFlags.y) + vec2<f32>(slope.x * aura.u_rsFlags.y, slope.y) * aura.u_rsPane.zw;
    var mirror = rsBlurCapture(uv, blur);
    if (env && textureLoad(u_rsCaptureDepthTexture, rsPixel(uv), 0) >= 0.999999) { mirror = rsEnv(reflect(viewDir, bent), roughness); }
    color = mirror * aura.u_rsTint.rgb;
  } else {
    let uv = rsCapUv(in.uv, aura.u_rsFlags.y) - vec2<f32>(slope.x * aura.u_rsFlags.y, slope.y) * aura.u_rsPane.zw;
    var behind = rsBlurCapture(uv, blur);
    if (env && textureLoad(u_rsCaptureDepthTexture, rsPixel(uv), 0) >= 0.999999) { behind = rsEnv(refract(viewDir, bent, 0.67), roughness); }
    let transmittance = aura.u_rsTint.rgb * exp(-vec3<f32>(aura.u_rsOptics.z * aura.u_rsOptics.w / cosTheta));
    color = behind * transmittance * (1.0 - fresnel) + rsEnv(reflect(viewDir, bent), roughness) * fresnel;
  }
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

const WGSL_WATER_FRAGMENT = `/* @aura3d-bindings */
${WGSL_VARYINGS}
${WGSL_COMMON}
${wgslBlur("rsBlurReflection", "u_rsReflection")}
${wgslBlur("rsBlurRefraction", "u_rsRefraction")}
${waterFieldSource("wgsl")}
fn rsColumn(uv: vec2<f32>) -> f32 {
  let d = textureLoad(u_rsRefractionDepthTexture, rsPixel(uv), 0);
  if (d >= 0.999999) { return aura.u_rsDepthRange.z; }
  let z = d * 2.0 - 1.0;
  let n = aura.u_rsDepthRange.x;
  let f = aura.u_rsDepthRange.y;
  let linearDepth = 2.0 * n * f / max(f + n - z * (f - n), 1e-6);
  return clamp(linearDepth - n, 0.0, aura.u_rsDepthRange.z);
}

@fragment fn fs_main(in: RsOut) -> @location(0) vec4<f32> {
  let normal = normalize(aura.u_rsNormal);
  let toEye = aura.u_cameraPosition - in.world;
  let viewDir = normalize(-toEye);
  let n = select(-normal, normal, dot(toEye, normal) >= 0.0);
  let cosTheta = clamp(abs(dot(viewDir, n)), 0.02, 1.0);
  let metres = in.local * aura.u_rsPane.xy;
  let footprint = max(length(dpdx(metres)), length(dpdy(metres)));
  let field = rsWaterField(metres, footprint) * aura.u_rsOptics.x;
  let slope = field.xy;
  let roughness = clamp(aura.u_rsOptics.y, 0.0, 1.0);
  let blur = roughness * aura.u_rsFlags.w;
  let f0 = aura.u_rsWaves.w;
  let bent = normalize(n - aura.u_rsAxisU * slope.x - aura.u_rsAxisV * slope.y);
  let cosBent = clamp(abs(dot(viewDir, bent)), 0.02, 1.0);
  let fresnel = f0 + (1.0 - f0) * pow(1.0 - cosBent, 5.0);
  let refrBase = rsCapUv(in.uv, aura.u_rsFlags.y);
  let shore = clamp(rsColumn(refrBase) * aura.u_rsDepthRange.w, 0.0, 1.0);
  let reach = 0.25 * min(rsColumn(refrBase), 4.0) * shore;
  let refrUv = refrBase - vec2<f32>(slope.x * aura.u_rsFlags.y, slope.y) * reach / aura.u_rsPane.xy;
  let column = rsColumn(refrUv);
  let transmittance = exp(-aura.u_rsAbsorption * (column / cosTheta));
  let focus = clamp(field.z * (column / (0.6 + column * column * 0.35)), -0.45, 1.4) * shore;
  let bed = rsBlurRefraction(refrUv, blur * 0.5) * (1.0 + focus * (0.75 + 0.45 * max(focus, 0.0)));
  let water = bed * transmittance + aura.u_rsDeepColor * (vec3<f32>(1.0) - transmittance);
  let mirrorUv = rsCapUv(in.uv, -aura.u_rsFlags.y) + vec2<f32>(-slope.x * aura.u_rsFlags.y, slope.y) * aura.u_rsPane.zw * 2.0;
  var mirror = rsBlurReflection(mirrorUv, blur);
  if (rsHasEnv() && textureLoad(u_rsReflectionDepthTexture, rsPixel(mirrorUv), 0) >= 0.999999) { mirror = rsEnv(reflect(viewDir, bent), roughness); }
  let color = mix(water, mirror, fresnel) * aura.u_rsTint.rgb;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

/** Paired GLSL / WGSL sources of one live reflection surface program variant. */
export function liveReflectionSurfaceShader(variant: LiveReflectionSurfaceShaderVariant): PortableShaderSources {
  return {
    glsl: { vertex: LIVE_REFLECTION_VERTEX_GLSL, fragment: variant === "water" ? GLSL_WATER_FRAGMENT : GLSL_PANE_FRAGMENT },
    wgsl: { vertex: WGSL_VERTEX, fragment: variant === "water" ? WGSL_WATER_FRAGMENT : WGSL_PANE_FRAGMENT }
  };
}
