/**
 * Dual GLSL ES 3.00 / WGSL `material.custom` stages for the mounted `weather.rain({ occluded: true })`
 * (`compiler/worldFieldHandlers.ts`). Every drop and splash is animated in the vertex stage from the frame time and a
 * per-instance seed, so the CPU uploads nothing per frame.
 *
 * Occlusion: `roofHeightMap` is the top-down world-Y height map of the scene (`OccludedRainField.heightMapPixels`, RGBA8,
 * 16-bit height in R/G), baked from the scene's opaque geometry by the mounted handler and from any occluders the app
 * registers on `.handle`. A drop is drawn only above the highest surface under it and respawns at the ceiling when it
 * reaches that surface, so nothing falls under a roof, bridge or tree canopy. Splash rings sit on that surface: on
 * roofs and open ground, never on sheltered floors.
 *
 * Uniforms: `roofHeightMap` (texture2d), `rainBounds` (`[originX, originZ, extent, 1 / extent]`), `rainVertical`
 * (`[groundY, ceilingY, occluded, fallSpeed]`), `rainWind` (`[windX, windY, windZ, streakLength]`), `rainColor`
 * (`[r, g, b, opacity]`), `rainShape` (`[streakWidth, splashRate, splashRadius, 0]`). Instance translation carries the
 * seed: `x`, `z` in [0, 1) across the volume, `y` the fall phase in [0, 1).
 */

const GLSL_ROOF = /* glsl */ `
float a3dRainRoof(vec2 xz) {
  vec2 minXZ = rainBounds.xy - vec2(rainBounds.z * 0.5);
  vec2 huv = (xz - minXZ) * rainBounds.w;
  if (rainVertical.z < 0.5 || huv.x < 0.0 || huv.y < 0.0 || huv.x > 1.0 || huv.y > 1.0) return rainVertical.x;
  vec4 e = textureLod(roofHeightMap, huv, 0.0);
  float n = (floor(e.r * 255.0 + 0.5) * 256.0 + floor(e.g * 255.0 + 0.5)) / 65535.0;
  return mix(rainVertical.x, rainVertical.y, clamp(n, 0.0, 1.0));
}`;

const WGSL_ROOF = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRainRaster(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
fn a3dRainRoof(xz: vec2<f32>) -> f32 {
  let minXZ = aura.u_rainBounds.xy - vec2<f32>(aura.u_rainBounds.z * 0.5);
  let huv = (xz - minXZ) * aura.u_rainBounds.w;
  if (aura.u_rainVertical.z < 0.5 || huv.x < 0.0 || huv.y < 0.0 || huv.x > 1.0 || huv.y > 1.0) { return aura.u_rainVertical.x; }
  let e = textureSampleLevel(u_roofHeightMapTexture, u_roofHeightMapSampler, huv, 0.0);
  let n = (floor(e.r * 255.0 + 0.5) * 256.0 + floor(e.g * 255.0 + 0.5)) / 65535.0;
  return mix(aura.u_rainVertical.x, aura.u_rainVertical.y, clamp(n, 0.0, 1.0));
}`;

const WGSL_INSTANCE = /* wgsl */ `
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>`;

/* ------------------------------------------------------------------ streaks -- */

export const RAIN_STREAK_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out float vFade;
${GLSL_ROOF}
void main() {
  vec3 seed = instanceMatrix[3].xyz;
  float E = rainBounds.z;
  vec2 minXZ = rainBounds.xy - vec2(E * 0.5);
  float fall = max(rainVertical.w, 0.1);
  float span = max(rainVertical.y - rainVertical.x, 0.25);
  float travel = uTime * fall + seed.y * span;
  float cycle = floor(travel / span);
  float f = travel - cycle * span;
  vec2 drift = rainWind.xz / fall * f;
  vec2 xz = minXZ + mod(seed.xz * E + drift + cycle * vec2(7.31, 3.17), vec2(E));
  float y = rainVertical.y - f;
  float roof = a3dRainRoof(xz);
  float len = rainWind.w;
  vec3 center = vec3(xz.x, y, xz.y);
  vec3 axis = normalize(vec3(rainWind.x, -fall, rainWind.z));
  vec3 toCam = cameraPosition - center;
  vec3 side = cross(axis, toCam);
  side = length(side) > 1e-5 ? normalize(side) : vec3(1.0, 0.0, 0.0);
  // The streak's lower end may not pass below the surface under it; a drop under a roof is not drawn at all.
  float tail = max(0.0, roof - (y - 0.5 * len));
  float visibleLen = max(len - tail, 0.0);
  vFade = smoothstep(0.0, 0.05, visibleLen) * smoothstep(0.0, 0.4, rainVertical.y - y);
  vec3 p = center + side * ((uv.x - 0.5) * rainShape.x) + axis * ((uv.y - 0.5) * visibleLen) - axis * (0.5 * tail);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + position * 0.0, 1.0);
}`;

export const RAIN_STREAK_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in float vFade;
out vec4 outColor;
void main() {
  if (vFade <= 0.001) discard;
  float dx = (vUv.x - 0.5) * 4.2;
  float core = exp(-dx * dx);
  float taper = smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
  float a = core * taper * rainColor.a * vFade;
  if (a < 0.004) discard;
  outColor = vec4(rainColor.rgb, a);
}`;

export const RAIN_STREAK_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_ROOF}
struct RainOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vFade: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,${WGSL_INSTANCE}
) -> RainOut {
  let seed = a_instanceMatrix3.xyz;
  let E = aura.u_rainBounds.z;
  let minXZ = aura.u_rainBounds.xy - vec2<f32>(E * 0.5);
  let fall = max(aura.u_rainVertical.w, 0.1);
  let span = max(aura.u_rainVertical.y - aura.u_rainVertical.x, 0.25);
  let travel = aura.u_time * fall + seed.y * span;
  let cycle = floor(travel / span);
  let f = travel - cycle * span;
  let drift = aura.u_rainWind.xz / fall * f;
  let q = seed.xz * E + drift + cycle * vec2<f32>(7.31, 3.17);
  let xz = minXZ + (q - floor(q / E) * E);
  let y = aura.u_rainVertical.y - f;
  let roof = a3dRainRoof(xz);
  let len = aura.u_rainWind.w;
  let center = vec3<f32>(xz.x, y, xz.y);
  let axis = normalize(vec3<f32>(aura.u_rainWind.x, -fall, aura.u_rainWind.z));
  let toCam = aura.u_cameraPosition - center;
  var side = cross(axis, toCam);
  side = select(vec3<f32>(1.0, 0.0, 0.0), normalize(side), length(side) > 1e-5);
  let tail = max(0.0, roof - (y - 0.5 * len));
  let visibleLen = max(len - tail, 0.0);
  var out: RainOut;
  out.vFade = smoothstep(0.0, 0.05, visibleLen) * smoothstep(0.0, 0.4, aura.u_rainVertical.y - y);
  let p = center + side * ((a_uv.x - 0.5) * aura.u_rainShape.x) + axis * ((a_uv.y - 0.5) * visibleLen) - axis * (0.5 * tail) + a_position * 0.0;
  out.vUv = a_uv;
  out.position = a3dRainRaster(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(p, 1.0));
  return out;
}`;

export const RAIN_STREAK_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vFade: f32) -> @location(0) vec4<f32> {
  if (vFade <= 0.001) { discard; }
  let dx = (vUv.x - 0.5) * 4.2;
  let core = exp(-dx * dx);
  let taper = smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
  let a = core * taper * aura.u_rainColor.a * vFade;
  if (a < 0.004) { discard; }
  return vec4<f32>(aura.u_rainColor.rgb, a);
}`;

/* ----------------------------------------------------------------- splashes -- */

export const RAIN_SPLASH_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out float vLife;
${GLSL_ROOF}
void main() {
  vec3 seed = instanceMatrix[3].xyz;
  float E = rainBounds.z;
  vec2 minXZ = rainBounds.xy - vec2(E * 0.5);
  float cyc = uTime * rainShape.y + seed.y;
  float k = floor(cyc);
  float life = cyc - k;
  vec2 xz = minXZ + fract(seed.xz + k * vec2(0.6180339, 0.3819660)) * E;
  float y = a3dRainRoof(xz) + 0.02;
  float r = rainShape.z * (0.25 + 0.75 * life);
  // Rings stretch slightly downwind.
  vec2 stretch = 1.0 + 0.04 * abs(rainWind.xz);
  vec3 p = vec3(xz.x + (uv.x - 0.5) * 2.0 * r * stretch.x, y, xz.y + (uv.y - 0.5) * 2.0 * r * stretch.y);
  vUv = uv;
  vLife = life;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + position * 0.0, 1.0);
}`;

export const RAIN_SPLASH_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in float vLife;
out vec4 outColor;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  if (d > 1.0) discard;
  float ring = exp(-pow((d - 0.8) * 9.0, 2.0));
  float a = ring * (1.0 - vLife) * rainColor.a * 0.8;
  if (a < 0.004) discard;
  outColor = vec4(mix(rainColor.rgb, vec3(0.92, 0.96, 1.0), 0.5), a);
}`;

export const RAIN_SPLASH_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_ROOF}
struct SplashOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vLife: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,${WGSL_INSTANCE}
) -> SplashOut {
  let seed = a_instanceMatrix3.xyz;
  let E = aura.u_rainBounds.z;
  let minXZ = aura.u_rainBounds.xy - vec2<f32>(E * 0.5);
  let cyc = aura.u_time * aura.u_rainShape.y + seed.y;
  let k = floor(cyc);
  let life = cyc - k;
  let xz = minXZ + fract(seed.xz + k * vec2<f32>(0.6180339, 0.3819660)) * E;
  let y = a3dRainRoof(xz) + 0.02;
  let r = aura.u_rainShape.z * (0.25 + 0.75 * life);
  let stretch = vec2<f32>(1.0) + 0.04 * abs(aura.u_rainWind.xz);
  let p = vec3<f32>(xz.x + (a_uv.x - 0.5) * 2.0 * r * stretch.x, y, xz.y + (a_uv.y - 0.5) * 2.0 * r * stretch.y) + a_position * 0.0;
  var out: SplashOut;
  out.vUv = a_uv;
  out.vLife = life;
  out.position = a3dRainRaster(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(p, 1.0));
  return out;
}`;

export const RAIN_SPLASH_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vLife: f32) -> @location(0) vec4<f32> {
  let d = length(vUv - vec2<f32>(0.5)) * 2.0;
  if (d > 1.0) { discard; }
  let x = (d - 0.8) * 9.0;
  let ring = exp(-(x * x));
  let a = ring * (1.0 - vLife) * aura.u_rainColor.a * 0.8;
  if (a < 0.004) { discard; }
  return vec4<f32>(mix(aura.u_rainColor.rgb, vec3<f32>(0.92, 0.96, 1.0), vec3<f32>(0.5)), a);
}`;
