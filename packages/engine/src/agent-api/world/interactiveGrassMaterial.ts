/**
 * Dual GLSL ES 3.00 / WGSL `material.custom` stages for the mounted `world.interactiveGrass` blade mesh
 * (drawn by `compiler/worldSystemHandlers.ts`). The vertex stage reads the RGBA8 toroidal ground-memory texture
 * (`InteractiveGrassState`: RG trample bend, B cut height, A scorch / fire) at the blade's world XZ and bends,
 * flattens or shortens the blade; wind sways it with `uTime`. The fragment stage colours root to tip, adds
 * wildflower and reed tips, scorch darkening and animated ember glow on burning cells.
 *
 * Uniforms: `grassState` (texture2d), `stateExtent` (vec4 `[originX, originZ, extent, 1 / extent]`),
 * `windParams` (vec4 `[dirX, dirZ, strength, gustFrequency]`), `speciesParams` (vec4 `[wildflowerRatio, reedRatio, maxBladeHeight, 0]`),
 * `sunDir`, `sunColor`, `skyColor` (vec3). Geometry: position, normal, uv (`uv.x` blade hash, `uv.y` height fraction).
 */

export const INTERACTIVE_GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vGrassWorld;
out vec3 vGrassNormal;
out vec2 vGrassUv;
out vec2 vGrassState;
out float vGrassTrample;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float t = clamp(uv.y, 0.0, 1.0);
  float hash = uv.x;
  vec2 delta = abs(wp.xz - stateExtent.xy);
  float halfExt = stateExtent.z * 0.5;
  vec2 trample = vec2(0.0);
  float cutHeight = 1.0;
  float stateA = 0.0;
  if (delta.x < halfExt && delta.y < halfExt && stateExtent.w > 0.0) {
    vec4 st = textureLod(grassState, fract(wp.xz * stateExtent.w), 0.0);
    trample = clamp((st.rg * 255.0 - 128.0) / 127.0, -1.0, 1.0);
    cutHeight = st.b;
    stateA = st.a;
  }
  float trampleMag = min(length(trample), 1.0);
  vec2 windDir = normalize(windParams.xy + vec2(1e-5, 0.0));
  vec2 windPerp = vec2(-windDir.y, windDir.x);
  float gustPhase = dot(wp.xz, windDir) * windParams.w - uTime * (1.85 + windParams.z * 0.95);
  float rolling = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 1.97 + wp.x * 0.38 - wp.z * 0.27);
  float swirl = cos(dot(wp.xz, windPerp) * 0.26 - uTime * 1.4 + hash * 6.2831853) * 0.16;
  float flutter = sin(uTime * 5.6 + hash * 47.3 + t * 2.8) * 0.052 * windParams.z;
  vec2 windLean = (windDir * (windParams.z * rolling * 0.29 + flutter) + windPerp * (windParams.z * swirl * 0.2)) * (1.0 - 0.76 * trampleMag);
  float bendW = t * t;
  vec2 lean = windLean + trample * 0.44;
  float lift = t * speciesParams.z;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  // Mowing shortens the blade toward its root; trampling flattens it.
  wp.y -= lift * (1.0 - cutHeight) + (trampleMag * 0.22 + dot(windLean, windLean) * 0.2) * t;
  vGrassWorld = wp.xyz;
  vGrassNormal = normalize(normalMatrix * normal);
  vGrassUv = uv;
  vGrassState = vec2(stateA, cutHeight);
  vGrassTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const INTERACTIVE_GRASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vGrassWorld;
in vec3 vGrassNormal;
in vec2 vGrassUv;
in vec2 vGrassState;
in float vGrassTrample;
out vec4 outColor;

void main() {
  float t = clamp(vGrassUv.y, 0.0, 1.0);
  float h = vGrassUv.x;
  vec3 root = vec3(0.06, 0.2, 0.05);
  vec3 mid = mix(vec3(0.12, 0.4, 0.09), vec3(0.2, 0.5, 0.11), fract(h * 6.37));
  vec3 tip = mix(vec3(0.32, 0.58, 0.12), vec3(0.58, 0.64, 0.16), fract(h * 11.73));
  vec3 col = mix(root, mid, smoothstep(0.0, 0.5, t));
  col = mix(col, tip, smoothstep(0.45, 1.0, t));
  if (h > 1.0 - speciesParams.x && t > 0.6) {
    float pick = fract(h * 47.3);
    vec3 flower = pick < 0.34 ? vec3(0.98, 0.95, 0.86) : (pick < 0.62 ? vec3(0.94, 0.36, 0.52) : (pick < 0.84 ? vec3(0.36, 0.62, 0.98) : vec3(0.74, 0.52, 0.96)));
    col = mix(col, flower, smoothstep(0.6, 0.82, t));
  } else if (h < speciesParams.y) {
    col = mix(col, vec3(0.76, 0.64, 0.3), smoothstep(0.55, 0.96, t));
  }
  float a = vGrassState.x * 255.0;
  float scorch = a < 159.5 ? a / 159.0 : 1.0;
  float fire = a > 159.5 ? (a - 160.0) / 95.0 : 0.0;
  col = mix(col, vec3(0.06, 0.05, 0.04), clamp(scorch, 0.0, 1.0));
  vec3 N = normalize(gl_FrontFacing ? vGrassNormal : -vGrassNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vGrassWorld);
  float ndl = clamp(dot(N, L) * 0.45 + 0.55, 0.0, 1.0);
  float back = pow(max(dot(-L, V), 0.0), 2.8) * (0.25 + 0.75 * t);
  float ao = mix(0.45, 1.05, smoothstep(0.0, 0.76, t)) * mix(1.0, 0.74, vGrassTrample);
  vec3 ambient = mix(vec3(0.08, 0.15, 0.05), skyColor * 0.45, smoothstep(0.0, 0.8, t));
  vec3 lit = col * (ambient + sunColor * (1.1 * ndl + back * (1.0 - scorch))) * ao;
  float flicker = 0.75 + 0.25 * sin(uTime * 18.0 + vGrassWorld.x * 5.0 + vGrassWorld.z * 7.0);
  lit += mix(vec3(1.2, 0.22, 0.02), vec3(2.4, 1.35, 0.25), t) * fire * flicker * smoothstep(0.05, 0.85, t);
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

export const INTERACTIVE_GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct GrassOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) state: vec2<f32>,
  @location(4) trample: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> GrassOut {
  var wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let t = clamp(a_uv.y, 0.0, 1.0);
  let hash = a_uv.x;
  let delta = abs(wp.xz - aura.u_stateExtent.xy);
  let halfExt = aura.u_stateExtent.z * 0.5;
  var trample = vec2<f32>(0.0, 0.0);
  var cutHeight: f32 = 1.0;
  var stateA: f32 = 0.0;
  if (delta.x < halfExt && delta.y < halfExt && aura.u_stateExtent.w > 0.0) {
    let st = textureSampleLevel(u_grassStateTexture, u_grassStateSampler, fract(wp.xz * aura.u_stateExtent.w), 0.0);
    trample = clamp((st.rg * 255.0 - vec2<f32>(128.0)) / 127.0, vec2<f32>(-1.0), vec2<f32>(1.0));
    cutHeight = st.b;
    stateA = st.a;
  }
  let trampleMag = min(length(trample), 1.0);
  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let windPerp = vec2<f32>(-windDir.y, windDir.x);
  let gustPhase = dot(wp.xz, windDir) * aura.u_windParams.w - aura.u_time * (1.85 + aura.u_windParams.z * 0.95);
  let rolling = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 1.97 + wp.x * 0.38 - wp.z * 0.27);
  let swirl = cos(dot(wp.xz, windPerp) * 0.26 - aura.u_time * 1.4 + hash * 6.2831853) * 0.16;
  let flutter = sin(aura.u_time * 5.6 + hash * 47.3 + t * 2.8) * 0.052 * aura.u_windParams.z;
  let windLean = (windDir * (aura.u_windParams.z * rolling * 0.29 + flutter) + windPerp * (aura.u_windParams.z * swirl * 0.2)) * (1.0 - 0.76 * trampleMag);
  let bendW = t * t;
  let lean = windLean + trample * 0.44;
  let lift = t * aura.u_speciesParams.z;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - lift * (1.0 - cutHeight) - (trampleMag * 0.22 + dot(windLean, windLean) * 0.2) * t,
    wp.z + lean.y * bendW,
    1.0
  );
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: GrassOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.state = vec2<f32>(stateA, cutHeight);
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

export const INTERACTIVE_GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) vGrassWorld: vec3<f32>,
  @location(1) vGrassNormal: vec3<f32>,
  @location(2) vGrassUv: vec2<f32>,
  @location(3) vGrassState: vec2<f32>,
  @location(4) vGrassTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vGrassUv.y, 0.0, 1.0);
  let h = vGrassUv.x;
  let root = vec3<f32>(0.06, 0.2, 0.05);
  let mid = mix(vec3<f32>(0.12, 0.4, 0.09), vec3<f32>(0.2, 0.5, 0.11), fract(h * 6.37));
  let tip = mix(vec3<f32>(0.32, 0.58, 0.12), vec3<f32>(0.58, 0.64, 0.16), fract(h * 11.73));
  var col = mix(root, mid, smoothstep(0.0, 0.5, t));
  col = mix(col, tip, smoothstep(0.45, 1.0, t));
  if (h > 1.0 - aura.u_speciesParams.x && t > 0.6) {
    let pick = fract(h * 47.3);
    let blueOrLav = select(vec3<f32>(0.74, 0.52, 0.96), vec3<f32>(0.36, 0.62, 0.98), pick < 0.84);
    let roseOr = select(blueOrLav, vec3<f32>(0.94, 0.36, 0.52), pick < 0.62);
    let flower = select(roseOr, vec3<f32>(0.98, 0.95, 0.86), pick < 0.34);
    col = mix(col, flower, smoothstep(0.6, 0.82, t));
  } else if (h < aura.u_speciesParams.y) {
    col = mix(col, vec3<f32>(0.76, 0.64, 0.3), smoothstep(0.55, 0.96, t));
  }
  let a = vGrassState.x * 255.0;
  let scorch = select(1.0, a / 159.0, a < 159.5);
  let fire = select(0.0, (a - 160.0) / 95.0, a > 159.5);
  col = mix(col, vec3<f32>(0.06, 0.05, 0.04), clamp(scorch, 0.0, 1.0));
  let N = normalize(select(-vGrassNormal, vGrassNormal, frontFacing));
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vGrassWorld);
  let ndl = clamp(dot(N, L) * 0.45 + 0.55, 0.0, 1.0);
  let back = pow(max(dot(-L, V), 0.0), 2.8) * (0.25 + 0.75 * t);
  let ao = mix(0.45, 1.05, smoothstep(0.0, 0.76, t)) * mix(1.0, 0.74, vGrassTrample);
  let ambient = mix(vec3<f32>(0.08, 0.15, 0.05), aura.u_skyColor * 0.45, smoothstep(0.0, 0.8, t));
  var lit = col * (ambient + aura.u_sunColor * (1.1 * ndl + back * (1.0 - scorch))) * ao;
  let flicker = 0.75 + 0.25 * sin(aura.u_time * 18.0 + vGrassWorld.x * 5.0 + vGrassWorld.z * 7.0);
  lit = lit + mix(vec3<f32>(1.2, 0.22, 0.02), vec3<f32>(2.4, 1.35, 0.25), t) * fire * flicker * smoothstep(0.05, 0.85, t);
  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`;
