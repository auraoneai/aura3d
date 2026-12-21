/**
 * Dual GLSL ES 3.00 / WGSL `material.custom` stages for the mounted `world.waterfall` (two falling curtains plus the
 * boiling plunge-pool foam disc of `createWaterfallGeometry`). Imported only by `vegetation.ts`'s waterfall lowering.
 *
 * The geometry's curtain layer (0 inner core, 1 outer veil, 2 foam disc) rides in `uv.x` (`u + 2 * layer`), so the
 * mesh needs only position, normal and uv. Uniforms: `waterfallParams` (`[flowSpeed, width, height, mist]`),
 * `waterColor`, `foamColor`, `sunDir`, `sunColor`, `skyColor`. The fragment stages read the opaque scene depth
 * (`sceneDepth: true`): curtains and foam fade softly where they meet rocks, the pool floor or the cliff.
 */

const WATERFALL_SOFT_DEPTH = "0.45";

export const WATERFALL_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out float vLayer;
void main() {
  float layer = floor(uv.x * 0.5);
  vec2 luv = vec2(uv.x - layer * 2.0, uv.y);
  vec3 p = position;
  float speed = max(waterfallParams.x, 0.2);
  if (layer < 1.5) {
    float drop = 1.0 - luv.y;
    float cs = speed * (layer > 0.5 ? 1.28 : 0.92);
    float wave = sin(luv.y * 14.0 + uTime * cs * 5.5 + luv.x * 9.0) + 0.5 * cos(luv.y * 23.0 + uTime * cs * 7.8 - luv.x * 13.0);
    p += normal * (wave * (0.045 + 0.04 * layer) * smoothstep(0.0, 0.25, drop));
  } else {
    float r = length((luv - 0.5) * 2.0);
    p.y += sin(r * 18.0 - uTime * speed * 6.5) * 0.045 * (1.0 - r);
  }
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(normalMatrix * normal);
  vUv = luv;
  vLayer = layer;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const WATERFALL_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in float vLayer;
out vec4 outColor;
float a3dWfHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float a3dWfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a3dWfHash(i), a3dWfHash(i + vec2(1.0, 0.0)), u.x), mix(a3dWfHash(i + vec2(0.0, 1.0)), a3dWfHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float a3dWfFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * a3dWfNoise(p); p = p * 2.05 + vec2(5.7, 3.3); a *= 0.5; }
  return v;
}
void main() {
  vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  float speed = max(waterfallParams.x, 0.2);
  float mist = clamp(waterfallParams.w, 0.0, 1.5);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  float ndl = max(dot(N, L), 0.0);
  float soft = a3dSoftDepthFade(gl_FragCoord.xy, vWorld, ${WATERFALL_SOFT_DEPTH});
  if (vLayer >= 1.5) {
    vec2 c = (vUv - 0.5) * 2.0;
    float r = length(c);
    if (r > 1.0) discard;
    float ang = atan(c.y, c.x);
    float ring = 0.5 + 0.5 * sin(r * 16.0 - uTime * speed * 5.2 + a3dWfNoise(c * 4.5) * 3.0);
    float bub = a3dWfFbm(vec2(ang * 2.2, r * 7.0 - uTime * speed * 1.9));
    float core = (1.0 - smoothstep(0.18, 0.92, r)) * (0.55 + 0.45 * bub);
    float ringFoam = smoothstep(0.45, 0.85, ring * bub) * (1.0 - smoothstep(0.55, 1.0, r));
    float foam = clamp(core + ringFoam * 0.85 + mist * 0.18 * (1.0 - r), 0.0, 1.0);
    vec3 col = mix(waterColor, foamColor, foam) * (skyColor * 0.42 + sunColor * (0.45 + 0.55 * ndl)) + skyColor * fresnel * 0.35;
    float alpha = clamp(foam * (1.0 - smoothstep(0.68, 1.0, r)), 0.0, 0.96) * mix(0.35, 1.0, soft);
    if (alpha < 0.02) discard;
    outColor = vec4(col, alpha);
    return;
  }
  float outer = step(0.5, vLayer);
  float drop = 1.0 - vUv.y;
  float accel = mix(0.85, 1.35, sqrt(clamp(drop, 0.0, 1.0)));
  float scroll = uTime * speed * mix(1.0, 1.38, outer);
  float sA = a3dWfFbm(vec2(vUv.x * mix(7.5, 11.0, outer), vUv.y * 2.6 + scroll * accel));
  float sB = a3dWfFbm(vec2(vUv.x * 16.0 + 3.1, vUv.y * 4.2 + scroll * 1.55) + vec2(sA * 0.65, 0.0));
  float streaks = sA * 0.6 + sB * 0.4;
  float crest = smoothstep(0.86, 0.99, vUv.y) * (0.65 + 0.35 * sB);
  float plunge = (1.0 - smoothstep(0.0, 0.28, vUv.y)) * (0.65 + 0.35 * sA) * (0.8 + 0.35 * mist);
  float edge = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
  float foamAmt = clamp(smoothstep(mix(0.46, 0.38, outer), 0.82, streaks) + crest * 0.75 + plunge * 0.85, 0.0, 1.0);
  vec3 col = mix(mix(waterColor * 0.82, waterColor * 1.18, sA), foamColor, foamAmt);
  vec3 H = normalize(L + V);
  float glint = pow(max(dot(N, H), 0.0), 48.0) * (0.35 + 0.45 * crest);
  col = col * (skyColor * 0.42 + sunColor * (0.42 + 0.58 * ndl)) + sunColor * glint + skyColor * fresnel * 0.28;
  float alpha = clamp((mix(0.86, 0.56, outer) * (0.55 + 0.45 * streaks) + foamAmt * 0.38) * edge, 0.0, 0.98) * soft;
  if (alpha < 0.02) discard;
  outColor = vec4(col, alpha);
}`;

export const WATERFALL_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct WfVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vLayer: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> WfVarying {
  let layer = floor(a_uv.x * 0.5);
  let luv = vec2<f32>(a_uv.x - layer * 2.0, a_uv.y);
  var p = a_position;
  let speed = max(aura.u_waterfallParams.x, 0.2);
  let t = aura.u_time;
  if (layer < 1.5) {
    let drop = 1.0 - luv.y;
    let cs = speed * select(0.92, 1.28, layer > 0.5);
    let wave = sin(luv.y * 14.0 + t * cs * 5.5 + luv.x * 9.0) + 0.5 * cos(luv.y * 23.0 + t * cs * 7.8 - luv.x * 13.0);
    p = p + a_normal * (wave * (0.045 + 0.04 * layer) * smoothstep(0.0, 0.25, drop));
  } else {
    let r = length((luv - vec2<f32>(0.5)) * 2.0);
    p.y = p.y + sin(r * 18.0 - t * speed * 6.5) * 0.045 * (1.0 - r);
  }
  let wp = aura.u_modelMatrix * vec4<f32>(p, 1.0);
  var out: WfVarying;
  out.vWorld = wp.xyz;
  out.vNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = luv;
  out.vLayer = layer;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

export const WATERFALL_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn a3dWfHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn a3dWfNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(a3dWfHash(i), a3dWfHash(i + vec2<f32>(1.0, 0.0)), u.x), mix(a3dWfHash(i + vec2<f32>(0.0, 1.0)), a3dWfHash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
fn a3dWfFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) { v = v + a * a3dWfNoise(p); p = p * 2.05 + vec2<f32>(5.7, 3.3); a = a * 0.5; }
  return v;
}
@fragment fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @builtin(front_facing) front: bool,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vLayer: f32
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vNormal, vNormal, front));
  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);
  let t = aura.u_time;
  let speed = max(aura.u_waterfallParams.x, 0.2);
  let mist = clamp(aura.u_waterfallParams.w, 0.0, 1.5);
  let fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 4.0);
  let ndl = max(dot(N, L), 0.0);
  let soft = a3dSoftDepthFade(fragPos.xy, vWorld, ${WATERFALL_SOFT_DEPTH});
  if (vLayer >= 1.5) {
    let c = (vUv - vec2<f32>(0.5)) * 2.0;
    let r = length(c);
    if (r > 1.0) { discard; }
    let ang = atan2(c.y, c.x);
    let ring = 0.5 + 0.5 * sin(r * 16.0 - t * speed * 5.2 + a3dWfNoise(c * 4.5) * 3.0);
    let bub = a3dWfFbm(vec2<f32>(ang * 2.2, r * 7.0 - t * speed * 1.9));
    let core = (1.0 - smoothstep(0.18, 0.92, r)) * (0.55 + 0.45 * bub);
    let ringFoam = smoothstep(0.45, 0.85, ring * bub) * (1.0 - smoothstep(0.55, 1.0, r));
    let foam = clamp(core + ringFoam * 0.85 + mist * 0.18 * (1.0 - r), 0.0, 1.0);
    let col = mix(aura.u_waterColor, aura.u_foamColor, vec3<f32>(foam)) * (aura.u_skyColor * 0.42 + aura.u_sunColor * (0.45 + 0.55 * ndl)) + aura.u_skyColor * fresnel * 0.35;
    let alpha = clamp(foam * (1.0 - smoothstep(0.68, 1.0, r)), 0.0, 0.96) * mix(0.35, 1.0, soft);
    if (alpha < 0.02) { discard; }
    return vec4<f32>(col, alpha);
  }
  let outer = step(0.5, vLayer);
  let drop = 1.0 - vUv.y;
  let accel = mix(0.85, 1.35, sqrt(clamp(drop, 0.0, 1.0)));
  let scroll = t * speed * mix(1.0, 1.38, outer);
  let sA = a3dWfFbm(vec2<f32>(vUv.x * mix(7.5, 11.0, outer), vUv.y * 2.6 + scroll * accel));
  let sB = a3dWfFbm(vec2<f32>(vUv.x * 16.0 + 3.1, vUv.y * 4.2 + scroll * 1.55) + vec2<f32>(sA * 0.65, 0.0));
  let streaks = sA * 0.6 + sB * 0.4;
  let crest = smoothstep(0.86, 0.99, vUv.y) * (0.65 + 0.35 * sB);
  let plunge = (1.0 - smoothstep(0.0, 0.28, vUv.y)) * (0.65 + 0.35 * sA) * (0.8 + 0.35 * mist);
  let edge = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
  let foamAmt = clamp(smoothstep(mix(0.46, 0.38, outer), 0.82, streaks) + crest * 0.75 + plunge * 0.85, 0.0, 1.0);
  var col = mix(mix(aura.u_waterColor * 0.82, aura.u_waterColor * 1.18, vec3<f32>(sA)), aura.u_foamColor, vec3<f32>(foamAmt));
  let H = normalize(L + V);
  let glint = pow(max(dot(N, H), 0.0), 48.0) * (0.35 + 0.45 * crest);
  col = col * (aura.u_skyColor * 0.42 + aura.u_sunColor * (0.42 + 0.58 * ndl)) + aura.u_sunColor * glint + aura.u_skyColor * fresnel * 0.28;
  let alpha = clamp((mix(0.86, 0.56, outer) * (0.55 + 0.45 * streaks) + foamAmt * 0.38) * edge, 0.0, 0.98) * soft;
  if (alpha < 0.02) { discard; }
  return vec4<f32>(col, alpha);
}`;
