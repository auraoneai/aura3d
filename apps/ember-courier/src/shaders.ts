import { geometry, group, material, primitives, type AuraMaterialSpec, type AuraVec3 } from "@aura3d/engine";

// Paired GLSL ES 3.00 + WebGPU WGSL custom shaders for the Ember Courier night coastal freight terminal.
// Every shader uses Aura3D's portable binding contract (`/* @aura3d-bindings */`, `a3dRasterPosition`,
// `a3d_ssr`, `a3d_shadow`, and instance columns at locations 8..11) for native WebGPU + WebGL2 parity.

const WGSL_PROJECTION = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
`;

// ---------------------------------------------------------------------------
// 1. Night Coastal Rain-Soaked Blacktop (SSR-Guided Puddles + Ripples + PCSS)
// ---------------------------------------------------------------------------

const BLACKTOP_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BLACKTOP_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct BlacktopOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> BlacktopOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: BlacktopOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const BLACKTOP_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_shadow>
#include <a3d_ssr>
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

float btHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

vec2 btHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float btNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(btHash21(i), btHash21(i + vec2(1.0, 0.0)), u.x),
    mix(btHash21(i + vec2(0.0, 1.0)), btHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float btFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * btNoise(p);
    p = p * 2.03 + vec2(13.7, 7.9);
    a *= 0.5;
  }
  return s;
}

vec2 btRipples(vec2 xz, float t) {
  vec2 grad = vec2(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    vec2 p = xz * (2.3 + fl * 1.1) + vec2(fl * 17.3, fl * 9.1);
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 rnd = btHash22(cell + fl * 23.1);
    float phase = fract(t * (0.72 + 0.25 * rnd.x) + rnd.y);
    vec2 delta = f - (0.2 + 0.6 * rnd);
    float dist = length(delta);
    float radius = phase * 0.46;
    float ring = sin((dist - radius) * 46.0) * exp(-abs(dist - radius) * 18.0);
    float fade = (1.0 - phase) * smoothstep(0.02, 0.09, phase) * smoothstep(0.48, 0.10, dist);
    grad += (delta / max(dist, 0.001)) * ring * fade * 0.24;
  }
  return grad;
}

float btAsphaltHeight(vec2 xz) {
  float fine = btNoise(xz * 34.0);
  float med = btNoise(xz * 11.5);
  float coarse = btFbm(xz * 1.25);
  float seamZ = 1.0 - smoothstep(0.0, 0.045, abs(fract(xz.y * 0.167 + 0.5) - 0.5));
  return mix(coarse, fine * 0.6 + med * 0.4, 0.42) - seamZ * 0.22;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec2 xz = vWorldPos.xz;

  float h0 = btAsphaltHeight(xz);
  float hx = btAsphaltHeight(xz + vec2(0.016, 0.0));
  float hz = btAsphaltHeight(xz + vec2(0.0, 0.016));
  vec3 roughN = normalize(N + vec3(h0 - hx, 0.0, h0 - hz) * 2.4);

  // Standing coastal rain puddles clustered along wheel ruts & dock drainage basins.
  float basin = btFbm(xz * 0.24 + vec2(2.3, -1.7)) * 0.68 + (1.0 - h0) * 0.32;
  float rut = exp(-pow((abs(xz.x) - 3.1) * 1.15, 2.0)) * 0.14;
  float puddleField = basin + rut;
  float thresh = 1.0 - clamp(puddleParams.x, 0.0, 1.0);
  float puddle = smoothstep(thresh - 0.055, thresh + 0.085, puddleField);
  float dampHalo = smoothstep(thresh - 0.22, thresh + 0.03, puddleField);
  float localWet = clamp(puddleParams.y * 0.85 + dampHalo * 0.28 + puddle * 0.45, 0.0, 1.0);

  // Deep rain-soaked coastal blacktop (#0d141c porous darkening).
  float agg = (btNoise(xz * 48.0) - 0.5) * 0.008;
  float porousDarken = 1.0 - 0.643 * localWet;
  vec3 albedo = max(asphaltBase + vec3(agg), vec3(0.0025)) * porousDarken;

  // Flat mirror normal inside puddles perturbed by live concentric raindrop ripples.
  vec3 coatN = normalize(mix(roughN, N, puddle * 0.96));
  if (puddle > 0.01) {
    vec2 rGrad = btRipples(xz, uTime) * puddle * puddleParams.z;
    coatN = normalize(coatN + vec3(rGrad.x, 0.0, rGrad.y));
  }

  float ndotv = clamp(dot(coatN, V), 0.0, 1.0);
  float f0Water = mix(0.024, 0.048, puddle);
  float fresnel = f0Water + (1.0 - f0Water) * pow(max(1.0 - ndotv, 1e-5), 5.0);

  // Calibrated night-port direct & shadow lighting matching the scene key + amber fill.
  vec3 Lkey = normalize(vec3(-3.0, 5.6, 3.5));
  vec3 Lamb = normalize(vec3(4.2, 3.4, -4.5));
  float shadow = a3dSunShadowAuto(vWorldPos, N);
  float ndlKey = max(dot(roughN, Lkey), 0.0) * shadow;
  float ndlAmb = max(dot(roughN, Lamb), 0.0);

  vec3 hemi = mix(vec3(0.006, 0.011, 0.018), vec3(0.028, 0.056, 0.088), clamp(roughN.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 diffuse = albedo * (hemi + vec3(0.28, 0.44, 0.64) * ndlKey * 0.62 + vec3(0.56, 0.24, 0.08) * ndlAmb * 0.45);

  // Specular lobes: tight water-film mirror highlight inside puddles + damped wet asphalt sheen outside.
  vec3 Hkey = normalize(Lkey + V);
  vec3 Hamb = normalize(Lamb + V);
  float specPow = mix(38.0, 280.0, puddle);
  float specKey = pow(max(dot(coatN, Hkey), 0.0), specPow) * shadow * mix(0.14, 0.72, puddle);
  float specAmb = pow(max(dot(coatN, Hamb), 0.0), specPow * 0.75) * mix(0.12, 0.65, puddle);

  // Local reflection pools from the glowing amber relay gates (z = -6, -15, -24),
  // sodium dock lamps (z = 3, -9, -21, -30), and volumetric dock braziers (z = -3.2, -12, -21).
  vec3 R = reflect(-V, coatN);
  vec3 portRefl = mix(vec3(0.006, 0.014, 0.024), vec3(0.026, 0.062, 0.098), pow(clamp(R.y * 0.5 + 0.5, 0.0, 1.0), 0.85));

  float amberPool = 0.0;
  for (int gi = 0; gi < 3; gi++) {
    float gz = -6.0 - float(gi) * 9.0;
    vec3 toGate = vec3(clamp(xz.x, -1.9, 1.9), 2.1, gz) - vWorldPos;
    float d2 = dot(toGate, toGate) + 1.8;
    vec3 Lg = normalize(toGate);
    float glint = pow(max(dot(R, Lg), 0.0), mix(10.0, 68.0, puddle));
    amberPool += (glint * 5.2 + 0.28) / d2;
  }

  float sodiumPool = 0.0;
  for (int si = 0; si < 4; si++) {
    float sz = 3.0 - float(si) * 11.0;
    float sx = xz.x < 0.0 ? -3.85 : 3.85;
    vec3 toLamp = vec3(sx, 0.85, sz) - vWorldPos;
    float d2 = dot(toLamp, toLamp) + 0.85;
    vec3 Ls = normalize(toLamp);
    float glint = pow(max(dot(R, Ls), 0.0), mix(12.0, 84.0, puddle));
    sodiumPool += (glint * 2.8 + 0.14) / d2;
  }

  float cyanEdge = exp(-pow((abs(xz.x) - 3.75) * 1.45, 2.0)) * (0.45 + 0.55 * cos(xz.y * 1.5708));
  vec3 localLights = vec3(1.0, 0.36, 0.05) * amberPool * mix(0.28, 1.05, puddle)
    + vec3(1.0, 0.64, 0.24) * sodiumPool * mix(0.24, 0.95, puddle)
    + vec3(0.20, 0.78, 1.0) * cyanEdge * mix(0.05, 0.26, puddle);

  vec3 color = diffuse * (1.0 - fresnel * 0.55)
    + vec3(0.55, 0.76, 1.0) * specKey * fresnel
    + vec3(1.0, 0.48, 0.14) * specAmb * fresnel
    + (portRefl + localLights) * mix(0.25, 1.15, fresnel);

  // Match the terminal's linear coastal salt haze (#122432, near 14, far 86, maxOpacity 0.74).
  float camDist = length(cameraPosition - vWorldPos);
  float hazeFactor = clamp((camDist - 14.0) / (86.0 - 14.0), 0.0, 1.0) * 0.74;
  color = mix(color, fogLinearColor, hazeFactor);

  // Write real SSR material guides so engine SSR reflects the actual amber gates, braziers & courier!
  float ssrRough = mix(0.32, 0.032, puddle);
  vec3 ssrF0 = mix(vec3(0.03), vec3(0.095), puddle);
  a3dWriteSsrMaterial(coatN, vWorldPos, ssrRough, puddle * 0.14, ssrF0);

  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const BLACKTOP_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_shadow>
#include <a3d_ssr>
struct BlacktopOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

fn btHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.53)));
  return fract(p.x * p.y);
}

fn btHash22(p0: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p0.x, p0.y, p0.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn btNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(btHash21(i), btHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(btHash21(i + vec2<f32>(0.0, 1.0)), btHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn btFbm(p0: vec2<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) {
    s = s + a * btNoise(p);
    p = p * 2.03 + vec2<f32>(13.7, 7.9);
    a = a * 0.5;
  }
  return s;
}

fn btRipples(xz: vec2<f32>, t: f32) -> vec2<f32> {
  var grad = vec2<f32>(0.0);
  for (var layer = 0; layer < 3; layer = layer + 1) {
    let fl = f32(layer);
    let p = xz * (2.3 + fl * 1.1) + vec2<f32>(fl * 17.3, fl * 9.1);
    let cell = floor(p);
    let f = fract(p);
    let rnd = btHash22(cell + vec2<f32>(fl * 23.1));
    let phase = fract(t * (0.72 + 0.25 * rnd.x) + rnd.y);
    let delta = f - (vec2<f32>(0.2) + 0.6 * rnd);
    let dist = length(delta);
    let radius = phase * 0.46;
    let ring = sin((dist - radius) * 46.0) * exp(-abs(dist - radius) * 18.0);
    let fade = (1.0 - phase) * smoothstep(0.02, 0.09, phase) * smoothstep(0.48, 0.10, dist);
    grad = grad + (delta / max(dist, 0.001)) * ring * fade * 0.24;
  }
  return grad;
}

fn btAsphaltHeight(xz: vec2<f32>) -> f32 {
  let fine = btNoise(xz * 34.0);
  let med = btNoise(xz * 11.5);
  let coarse = btFbm(xz * 1.25);
  let seamZ = 1.0 - smoothstep(0.0, 0.045, abs(fract(xz.y * 0.167 + 0.5) - 0.5));
  return mix(coarse, fine * 0.6 + med * 0.4, 0.42) - seamZ * 0.22;
}

@fragment fn fs_main(input: BlacktopOut) -> @location(0) vec4<f32> {
  let _uv = input.vUv;
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let xz = input.vWorldPos.xz;

  let h0 = btAsphaltHeight(xz);
  let hx = btAsphaltHeight(xz + vec2<f32>(0.016, 0.0));
  let hz = btAsphaltHeight(xz + vec2<f32>(0.0, 0.016));
  let roughN = normalize(N + vec3<f32>(h0 - hx, 0.0, h0 - hz) * 2.4);

  let basin = btFbm(xz * 0.24 + vec2<f32>(2.3, -1.7)) * 0.68 + (1.0 - h0) * 0.32;
  let rutArg = (abs(xz.x) - 3.1) * 1.15;
  let rut = exp(-(rutArg * rutArg)) * 0.14;
  let puddleField = basin + rut;
  let thresh = 1.0 - clamp(aura.u_puddleParams.x, 0.0, 1.0);
  let puddle = smoothstep(thresh - 0.055, thresh + 0.085, puddleField);
  let dampHalo = smoothstep(thresh - 0.22, thresh + 0.03, puddleField);
  let localWet = clamp(aura.u_puddleParams.y * 0.85 + dampHalo * 0.28 + puddle * 0.45, 0.0, 1.0);

  let agg = (btNoise(xz * 48.0) - 0.5) * 0.008;
  let porousDarken = 1.0 - 0.643 * localWet;
  let albedo = max(aura.u_asphaltBase + vec3<f32>(agg), vec3<f32>(0.0025)) * porousDarken;

  var coatN = normalize(mix(roughN, N, puddle * 0.96));
  if (puddle > 0.01) {
    let rGrad = btRipples(xz, aura.u_time) * puddle * aura.u_puddleParams.z;
    coatN = normalize(coatN + vec3<f32>(rGrad.x, 0.0, rGrad.y));
  }

  let ndotv = clamp(dot(coatN, V), 0.0, 1.0);
  let f0Water = mix(0.024, 0.048, puddle);
  let fresnel = f0Water + (1.0 - f0Water) * pow(max(1.0 - ndotv, 1e-5), 5.0);

  let Lkey = normalize(vec3<f32>(-3.0, 5.6, 3.5));
  let Lamb = normalize(vec3<f32>(4.2, 3.4, -4.5));
  let shadow = a3dSunShadowPx(input.vWorldPos, N, aura.u_a3dSunDirection, input.position.xy);
  let ndlKey = max(dot(roughN, Lkey), 0.0) * shadow;
  let ndlAmb = max(dot(roughN, Lamb), 0.0);

  let hemi = mix(vec3<f32>(0.006, 0.011, 0.018), vec3<f32>(0.028, 0.056, 0.088), clamp(roughN.y * 0.5 + 0.5, 0.0, 1.0));
  let diffuse = albedo * (hemi + vec3<f32>(0.28, 0.44, 0.64) * ndlKey * 0.62 + vec3<f32>(0.56, 0.24, 0.08) * ndlAmb * 0.45);

  let Hkey = normalize(Lkey + V);
  let Hamb = normalize(Lamb + V);
  let specPow = mix(38.0, 280.0, puddle);
  let specKey = pow(max(dot(coatN, Hkey), 1e-5), specPow) * shadow * mix(0.14, 0.72, puddle);
  let specAmb = pow(max(dot(coatN, Hamb), 1e-5), specPow * 0.75) * mix(0.12, 0.65, puddle);

  let R = reflect(-V, coatN);
  let portRefl = mix(vec3<f32>(0.006, 0.014, 0.024), vec3<f32>(0.026, 0.062, 0.098), pow(max(clamp(R.y * 0.5 + 0.5, 0.0, 1.0), 1e-5), 0.85));

  var amberPool = 0.0;
  for (var gi = 0; gi < 3; gi = gi + 1) {
    let gz = -6.0 - f32(gi) * 9.0;
    let toGate = vec3<f32>(clamp(xz.x, -1.9, 1.9), 2.1, gz) - input.vWorldPos;
    let d2 = dot(toGate, toGate) + 1.8;
    let Lg = normalize(toGate);
    let glint = pow(max(dot(R, Lg), 1e-5), mix(10.0, 68.0, puddle));
    amberPool = amberPool + (glint * 5.2 + 0.28) / d2;
  }

  var sodiumPool = 0.0;
  for (var si = 0; si < 4; si = si + 1) {
    let sz = 3.0 - f32(si) * 11.0;
    let sx = select(3.85, -3.85, xz.x < 0.0);
    let toLamp = vec3<f32>(sx, 0.85, sz) - input.vWorldPos;
    let d2 = dot(toLamp, toLamp) + 0.85;
    let Ls = normalize(toLamp);
    let glint = pow(max(dot(R, Ls), 1e-5), mix(12.0, 84.0, puddle));
    sodiumPool = sodiumPool + (glint * 2.8 + 0.14) / d2;
  }

  let edgeArg = (abs(xz.x) - 3.75) * 1.45;
  let cyanEdge = exp(-(edgeArg * edgeArg)) * (0.45 + 0.55 * cos(xz.y * 1.5708));
  let localLights = vec3<f32>(1.0, 0.36, 0.05) * amberPool * mix(0.28, 1.05, puddle)
    + vec3<f32>(1.0, 0.64, 0.24) * sodiumPool * mix(0.24, 0.95, puddle)
    + vec3<f32>(0.20, 0.78, 1.0) * cyanEdge * mix(0.05, 0.26, puddle);

  var color = diffuse * (1.0 - fresnel * 0.55)
    + vec3<f32>(0.55, 0.76, 1.0) * specKey * fresnel
    + vec3<f32>(1.0, 0.48, 0.14) * specAmb * fresnel
    + (portRefl + localLights) * mix(0.25, 1.15, fresnel);

  let camDist = length(aura.u_cameraPosition - input.vWorldPos);
  let hazeFactor = clamp((camDist - 14.0) / (86.0 - 14.0), 0.0, 1.0) * 0.74;
  color = mix(color, aura.u_fogLinearColor, hazeFactor);

  let ssrRough = mix(0.32, 0.032, puddle);
  let ssrF0 = mix(vec3<f32>(0.03), vec3<f32>(0.095), puddle);
  a3dWriteSsrMaterialPbr(coatN, input.vWorldPos, ssrRough, puddle * 0.14, ssrF0);

  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createWetCoastalBlacktopMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: BLACKTOP_VERTEX_GLSL, fragment: BLACKTOP_FRAGMENT_GLSL },
    wgsl: { vertex: BLACKTOP_VERTEX_WGSL, fragment: BLACKTOP_FRAGMENT_WGSL },
    receiveShadow: true,
    uniforms: {
      // Deep rain-soaked coastal blacktop (#0d141c in linear light)
      asphaltBase: { type: "vec3", value: [0.0085, 0.0145, 0.024] },
      // [puddleCoverage, baseWetness, rippleStrength, reserved]
      puddleParams: { type: "vec4", value: [0.56, 0.88, 1.0, 0.0] },
      // Exact linear equivalent of terminal salt haze #122432
      fogLinearColor: { type: "vec3", value: [0.006, 0.018, 0.032] }
    }
  });
}

// ---------------------------------------------------------------------------
// 2. Instanced 3D Parallax Depth-Mapped Harbor Office Buildings (GLSL + WGSL)
// ---------------------------------------------------------------------------

const HARBOR_FACADE_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vFacadePos;
out float vBuildingSeed;
void main() {
  mat4 inst = instanceMatrix;
  vec3 s = vec3(length(inst[0].xyz), length(inst[1].xyz), length(inst[2].xyz));
  vec4 world = modelMatrix * inst * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vec3 safeS = max(s, vec3(1e-4));
  vec3 localN = inst[0].xyz * (normal.x / safeS.x) + inst[1].xyz * (normal.y / safeS.y) + inst[2].xyz * (normal.z / safeS.z);
  vWorldNormal = normalize(mat3(modelMatrix) * localN);
  vFacadePos = position * s;
  vBuildingSeed = fract(sin(dot(inst[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const HARBOR_FACADE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct HarborFacadeOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vFacadePos: vec3<f32>,
  @location(3) vBuildingSeed: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> HarborFacadeOut {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let s = vec3<f32>(length(a_instanceMatrix0.xyz), length(a_instanceMatrix1.xyz), length(a_instanceMatrix2.xyz));
  let safeS = max(s, vec3<f32>(1e-4));
  let world = aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0);
  let localN = a_instanceMatrix0.xyz * (a_normal.x / safeS.x)
    + a_instanceMatrix1.xyz * (a_normal.y / safeS.y)
    + a_instanceMatrix2.xyz * (a_normal.z / safeS.z);
  var out: HarborFacadeOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_modelMatrix * vec4<f32>(localN, 0.0)).xyz);
  out.vFacadePos = a_position * s;
  out.vBuildingSeed = fract(sin(dot(a_instanceMatrix3.xz, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const HARBOR_FACADE_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vFacadePos;
in float vBuildingSeed;
out vec4 outColor;

float hfHash21(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}

float hfRect(vec2 uv, vec2 lo, vec2 hi) {
  vec2 a = step(lo, uv);
  vec2 b = step(uv, hi);
  return a.x * a.y * b.x * b.y;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float isRoof = step(0.55, abs(N.y));

  // Architectural harbor-office curtain wall grid: 1.85 m bay width x 2.55 m floor height.
  float horiz = abs(N.x) > 0.5 ? vFacadePos.z : vFacadePos.x;
  vec2 bayCoord = vec2(horiz / 1.85, (vFacadePos.y + 8.0) / 2.55);
  vec2 bayId = floor(bayCoord);
  vec2 bayUv = fract(bayCoord);

  // Structural spandrel beam, dark steel pilasters, and intermediate window mullions.
  float spandrel = 1.0 - step(0.18, bayUv.y) * step(bayUv.y, 0.90);
  float pilaster = 1.0 - step(0.08, bayUv.x) * step(bayUv.x, 0.92);
  float midMullion = 1.0 - smoothstep(0.015, 0.028, abs(bayUv.x - 0.50));
  float transom = 1.0 - smoothstep(0.012, 0.024, abs(bayUv.y - 0.72));
  float frameMask = clamp(max(max(spandrel, pilaster), max(midMullion, transom)), 0.0, 1.0);

  // Shaded dark marine architectural cladding & concrete-steel spandrel panels.
  vec3 Lkey = normalize(vec3(-3.0, 5.6, 3.5));
  vec3 Lamb = normalize(vec3(4.2, 3.4, -4.5));
  float ndl = max(dot(N, Lkey), 0.0);
  float ndlA = max(dot(N, Lamb), 0.0);
  vec3 cladding = facadeSteel * (0.28 + 0.52 * ndl + 0.34 * ndlA)
    + vec3(0.012, 0.028, 0.044) * max(N.y * 0.5 + 0.5, 0.0);

  // Deterministic per-office lighting: warm sodium dispatch bays + cool cyan telemetry rooms.
  vec2 roomKey = bayId + vec2(vBuildingSeed * 37.0, vBuildingSeed * 19.0);
  float hLit = hfHash21(roomKey * 1.31 + vec2(4.7, 9.2));
  float hTint = hfHash21(roomKey * 2.17 + vec2(17.3, 3.1));
  float hBlind = hfHash21(roomKey * 3.07 + vec2(29.1, 11.4));
  float lit = step(1.0 - facadeParams.x, hLit);
  float isCyanBay = step(0.64, hTint);

  // Tangent-space ray-box parallax intersection inside the recessed harbor office bay.
  vec3 upRef = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);
  vec2 winUv = clamp((bayUv - vec2(0.08, 0.18)) / vec2(0.84, 0.72), vec2(0.001), vec2(0.999));
  float roomDepth = max(facadeParams.y, 0.4);
  vec3 rayDir = normalize(vec3(-dot(V, T), -dot(V, B), max(dot(V, N), 0.12)));

  float tBack = roomDepth / rayDir.z;
  float rx = abs(rayDir.x) < 1e-4 ? 1e-4 : rayDir.x;
  float ry = abs(rayDir.y) < 1e-4 ? 1e-4 : rayDir.y;
  float tX = abs(rayDir.x) < 1e-4 ? 1e6 : ((rayDir.x > 0.0 ? 1.0 : 0.0) - winUv.x) / rx;
  float tY = abs(rayDir.y) < 1e-4 ? 1e6 : ((rayDir.y > 0.0 ? 1.0 : 0.0) - winUv.y) / ry;
  float tWall = min(tBack, min(tX, tY));

  vec3 hitPos = vec3(
    clamp(winUv.x + rayDir.x * tWall, 0.0, 1.0),
    clamp(winUv.y + rayDir.y * tWall, 0.0, 1.0),
    clamp(rayDir.z * tWall, 0.0, roomDepth)
  );
  float zNorm = hitPos.z / roomDepth;

  // Interior architectural surfaces: acoustic ceiling with recessed LED troffer strips,
  // industrial partition back wall with console chart boards, side walls, and epoxy floor.
  vec3 wallAlbedo = vec3(0.38, 0.40, 0.42);
  float luminaire = 0.0;
  if (tWall == tY) {
    if (rayDir.y > 0.0) {
      vec2 ceilUv = vec2(hitPos.x, 1.0 - zNorm);
      float stripA = hfRect(ceilUv, vec2(0.14, 0.22), vec2(0.86, 0.36));
      float stripB = hfRect(ceilUv, vec2(0.14, 0.62), vec2(0.86, 0.76));
      wallAlbedo = vec3(0.56, 0.60, 0.64);
      luminaire = max(stripA, stripB) * 1.65;
    } else {
      wallAlbedo = vec3(0.12, 0.14, 0.16);
    }
  } else if (tWall == tX) {
    float dado = smoothstep(0.30, 0.34, hitPos.y);
    wallAlbedo = mix(vec3(0.16, 0.19, 0.22), vec3(0.42, 0.44, 0.46), dado);
  } else {
    float dado = smoothstep(0.32, 0.36, hitPos.y);
    float monitorWall = hfRect(hitPos.xy, vec2(0.18, 0.46), vec2(0.82, 0.78));
    wallAlbedo = mix(vec3(0.14, 0.17, 0.20), vec3(0.46, 0.47, 0.48), dado);
    wallAlbedo = mix(wallAlbedo, vec3(0.08, 0.16, 0.22), monitorWall * 0.75);
    luminaire = monitorWall * (0.35 + 0.45 * isCyanBay);
  }

  vec3 warmOffice = vec3(1.45, 0.76, 0.26);
  vec3 cyanOffice = vec3(0.32, 1.08, 1.38);
  vec3 lampColor = mix(warmOffice, cyanOffice, isCyanBay);
  float depthAo = mix(1.0, 0.48, zNorm);
  float atten = 1.0 / (0.42 + dot(hitPos - vec3(0.5, 0.85, roomDepth * 0.45), hitPos - vec3(0.5, 0.85, roomDepth * 0.45)) * 1.25);

  vec3 roomRgb = wallAlbedo * (vec3(0.018, 0.028, 0.044) + lampColor * atten * 1.15 * lit) * depthAo
    + lampColor * luminaire * lit * facadeParams.z;

  // Mid-depth parallax dispatch console & equipment rack silhouette card.
  float tMid = (roomDepth * 0.46) / rayDir.z;
  if (tMid < tWall) {
    vec2 midUv = winUv + rayDir.xy * tMid;
    if (midUv.x >= 0.0 && midUv.x <= 1.0 && midUv.y >= 0.0 && midUv.y <= 1.0) {
      float desk = hfRect(midUv, vec2(0.08, 0.0), vec2(0.92, 0.28));
      float monL = hfRect(midUv, vec2(0.16, 0.28), vec2(0.44, 0.46));
      float monR = hfRect(midUv, vec2(0.54, 0.28), vec2(0.80, 0.48));
      float rack = hfRect(midUv, vec2(0.82, 0.0), vec2(0.96, 0.74)) * step(0.5, hBlind);
      float furn = clamp(max(max(desk, rack), max(monL, monR)), 0.0, 1.0);
      vec3 furnColor = vec3(0.03, 0.04, 0.055) * (0.4 + 0.6 * lit);
      float screenGlow = max(hfRect(midUv, vec2(0.19, 0.31), vec2(0.41, 0.43)), hfRect(midUv, vec2(0.57, 0.31), vec2(0.77, 0.45)));
      furnColor += mix(vec3(0.25, 0.82, 1.15), vec3(1.15, 0.56, 0.16), 1.0 - isCyanBay) * screenGlow * lit * 0.55;
      roomRgb = mix(roomRgb, furnColor, furn * 0.92);
    }
  }

  // Partial office blinds on upper window pane.
  float blindDrop = smoothstep(0.35, 0.95, hBlind) * 0.38;
  float blindMask = step(1.0 - blindDrop, winUv.y) * smoothstep(0.25, 0.65, 0.5 + 0.5 * sin(winUv.y * 120.0));
  roomRgb = mix(roomRgb, vec3(0.08, 0.10, 0.12) + lampColor * 0.14 * lit, blindMask * 0.78);

  // Outer rain-streaked architectural glass Fresnel reflection.
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.045 + 0.955 * pow(max(1.0 - ndotv, 1e-5), 5.0);
  vec3 R = reflect(-V, N);
  vec3 skyRefl = mix(vec3(0.012, 0.024, 0.038), vec3(0.055, 0.115, 0.175), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  float amberBounce = pow(max(dot(R, normalize(vec3(-0.15, -0.1, 0.98))), 0.0), 10.0) * 0.18;
  vec3 glazed = mix(roomRgb, skyRefl + vec3(0.95, 0.42, 0.12) * amberBounce, fresnel * 0.78);

  vec3 facade = mix(glazed, cladding, max(frameMask, isRoof));

  // Coastal salt haze (matches scene fog: linear near 14, far 86, maxOpacity 0.74).
  float dist = length(cameraPosition - vWorldPos);
  float haze = clamp((dist - 14.0) / (86.0 - 14.0), 0.0, 1.0) * 0.74;
  facade = mix(facade, fogLinearColor, haze);

  float ssrRough = mix(0.10, 0.68, max(frameMask, isRoof));
  a3dWriteSsrMaterial(N, vWorldPos, ssrRough, 0.08, vec3(0.045));
  outColor = vec4(max(facade, vec3(0.0)), 1.0);
}
`;

const HARBOR_FACADE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_ssr>
struct HarborFacadeOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vFacadePos: vec3<f32>,
  @location(3) vBuildingSeed: f32,
};

fn hfHash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(127.1, 311.7));
  q = q + vec2<f32>(dot(q, q.yx + vec2<f32>(33.33)));
  return fract((q.x + q.y) * q.x);
}

fn hfRect(uv: vec2<f32>, lo: vec2<f32>, hi: vec2<f32>) -> f32 {
  let a = step(lo, uv);
  let b = step(uv, hi);
  return a.x * a.y * b.x * b.y;
}

@fragment fn fs_main(input: HarborFacadeOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let isRoof = step(0.55, abs(N.y));

  let horiz = select(input.vFacadePos.x, input.vFacadePos.z, abs(N.x) > 0.5);
  let bayCoord = vec2<f32>(horiz / 1.85, (input.vFacadePos.y + 8.0) / 2.55);
  let bayId = floor(bayCoord);
  let bayUv = fract(bayCoord);

  let spandrel = 1.0 - step(0.18, bayUv.y) * step(bayUv.y, 0.90);
  let pilaster = 1.0 - step(0.08, bayUv.x) * step(bayUv.x, 0.92);
  let midMullion = 1.0 - smoothstep(0.015, 0.028, abs(bayUv.x - 0.50));
  let transom = 1.0 - smoothstep(0.012, 0.024, abs(bayUv.y - 0.72));
  let frameMask = clamp(max(max(spandrel, pilaster), max(midMullion, transom)), 0.0, 1.0);

  let Lkey = normalize(vec3<f32>(-3.0, 5.6, 3.5));
  let Lamb = normalize(vec3<f32>(4.2, 3.4, -4.5));
  let ndl = max(dot(N, Lkey), 0.0);
  let ndlA = max(dot(N, Lamb), 0.0);
  let cladding = aura.u_facadeSteel * (0.28 + 0.52 * ndl + 0.34 * ndlA)
    + vec3<f32>(0.012, 0.028, 0.044) * max(N.y * 0.5 + 0.5, 0.0);

  let roomKey = bayId + vec2<f32>(input.vBuildingSeed * 37.0, input.vBuildingSeed * 19.0);
  let hLit = hfHash21(roomKey * 1.31 + vec2<f32>(4.7, 9.2));
  let hTint = hfHash21(roomKey * 2.17 + vec2<f32>(17.3, 3.1));
  let hBlind = hfHash21(roomKey * 3.07 + vec2<f32>(29.1, 11.4));
  let lit = step(1.0 - aura.u_facadeParams.x, hLit);
  let isCyanBay = step(0.64, hTint);

  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.95);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);
  let winUv = clamp((bayUv - vec2<f32>(0.08, 0.18)) / vec2<f32>(0.84, 0.72), vec2<f32>(0.001), vec2<f32>(0.999));
  let roomDepth = max(aura.u_facadeParams.y, 0.4);
  let rayDir = normalize(vec3<f32>(-dot(V, T), -dot(V, B), max(dot(V, N), 0.12)));

  let tBack = roomDepth / rayDir.z;
  let rx = select(rayDir.x, 1e-4, abs(rayDir.x) < 1e-4);
  let ry = select(rayDir.y, 1e-4, abs(rayDir.y) < 1e-4);
  let tXRaw = (select(0.0, 1.0, rayDir.x > 0.0) - winUv.x) / rx;
  let tYRaw = (select(0.0, 1.0, rayDir.y > 0.0) - winUv.y) / ry;
  let tX = select(tXRaw, 1e6, abs(rayDir.x) < 1e-4);
  let tY = select(tYRaw, 1e6, abs(rayDir.y) < 1e-4);
  let tWall = min(tBack, min(tX, tY));

  let hitPos = vec3<f32>(
    clamp(winUv.x + rayDir.x * tWall, 0.0, 1.0),
    clamp(winUv.y + rayDir.y * tWall, 0.0, 1.0),
    clamp(rayDir.z * tWall, 0.0, roomDepth)
  );
  let zNorm = hitPos.z / roomDepth;

  var wallAlbedo = vec3<f32>(0.38, 0.40, 0.42);
  var luminaire = 0.0;
  if (tWall == tY) {
    if (rayDir.y > 0.0) {
      let ceilUv = vec2<f32>(hitPos.x, 1.0 - zNorm);
      let stripA = hfRect(ceilUv, vec2<f32>(0.14, 0.22), vec2<f32>(0.86, 0.36));
      let stripB = hfRect(ceilUv, vec2<f32>(0.14, 0.62), vec2<f32>(0.86, 0.76));
      wallAlbedo = vec3<f32>(0.56, 0.60, 0.64);
      luminaire = max(stripA, stripB) * 1.65;
    } else {
      wallAlbedo = vec3<f32>(0.12, 0.14, 0.16);
    }
  } else if (tWall == tX) {
    let dado = smoothstep(0.30, 0.34, hitPos.y);
    wallAlbedo = mix(vec3<f32>(0.16, 0.19, 0.22), vec3<f32>(0.42, 0.44, 0.46), dado);
  } else {
    let dado = smoothstep(0.32, 0.36, hitPos.y);
    let monitorWall = hfRect(hitPos.xy, vec2<f32>(0.18, 0.46), vec2<f32>(0.82, 0.78));
    wallAlbedo = mix(vec3<f32>(0.14, 0.17, 0.20), vec3<f32>(0.46, 0.47, 0.48), dado);
    wallAlbedo = mix(wallAlbedo, vec3<f32>(0.08, 0.16, 0.22), monitorWall * 0.75);
    luminaire = monitorWall * (0.35 + 0.45 * isCyanBay);
  }

  let warmOffice = vec3<f32>(1.45, 0.76, 0.26);
  let cyanOffice = vec3<f32>(0.32, 1.08, 1.38);
  let lampColor = mix(warmOffice, cyanOffice, isCyanBay);
  let depthAo = mix(1.0, 0.48, zNorm);
  let lightDelta = hitPos - vec3<f32>(0.5, 0.85, roomDepth * 0.45);
  let atten = 1.0 / (0.42 + dot(lightDelta, lightDelta) * 1.25);

  var roomRgb = wallAlbedo * (vec3<f32>(0.018, 0.028, 0.044) + lampColor * atten * 1.15 * lit) * depthAo
    + lampColor * luminaire * lit * aura.u_facadeParams.z;

  let tMid = (roomDepth * 0.46) / rayDir.z;
  if (tMid < tWall) {
    let midUv = winUv + rayDir.xy * tMid;
    if (midUv.x >= 0.0 && midUv.x <= 1.0 && midUv.y >= 0.0 && midUv.y <= 1.0) {
      let desk = hfRect(midUv, vec2<f32>(0.08, 0.0), vec2<f32>(0.92, 0.28));
      let monL = hfRect(midUv, vec2<f32>(0.16, 0.28), vec2<f32>(0.44, 0.46));
      let monR = hfRect(midUv, vec2<f32>(0.54, 0.28), vec2<f32>(0.80, 0.48));
      let rack = hfRect(midUv, vec2<f32>(0.82, 0.0), vec2<f32>(0.96, 0.74)) * step(0.5, hBlind);
      let furn = clamp(max(max(desk, rack), max(monL, monR)), 0.0, 1.0);
      var furnColor = vec3<f32>(0.03, 0.04, 0.055) * (0.4 + 0.6 * lit);
      let screenGlow = max(
        hfRect(midUv, vec2<f32>(0.19, 0.31), vec2<f32>(0.41, 0.43)),
        hfRect(midUv, vec2<f32>(0.57, 0.31), vec2<f32>(0.77, 0.45))
      );
      furnColor = furnColor + mix(vec3<f32>(0.25, 0.82, 1.15), vec3<f32>(1.15, 0.56, 0.16), 1.0 - isCyanBay) * screenGlow * lit * 0.55;
      roomRgb = mix(roomRgb, furnColor, furn * 0.92);
    }
  }

  let blindDrop = smoothstep(0.35, 0.95, hBlind) * 0.38;
  let blindMask = step(1.0 - blindDrop, winUv.y) * smoothstep(0.25, 0.65, 0.5 + 0.5 * sin(winUv.y * 120.0));
  roomRgb = mix(roomRgb, vec3<f32>(0.08, 0.10, 0.12) + lampColor * 0.14 * lit, blindMask * 0.78);

  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let fresnel = 0.045 + 0.955 * pow(max(1.0 - ndotv, 1e-5), 5.0);
  let R = reflect(-V, N);
  let skyRefl = mix(vec3<f32>(0.012, 0.024, 0.038), vec3<f32>(0.055, 0.115, 0.175), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  let amberBounce = pow(max(dot(R, normalize(vec3<f32>(-0.15, -0.1, 0.98))), 1e-5), 10.0) * 0.18;
  let glazed = mix(roomRgb, skyRefl + vec3<f32>(0.95, 0.42, 0.12) * amberBounce, fresnel * 0.78);

  var facade = mix(glazed, cladding, max(frameMask, isRoof));

  let dist = length(aura.u_cameraPosition - input.vWorldPos);
  let haze = clamp((dist - 14.0) / (86.0 - 14.0), 0.0, 1.0) * 0.74;
  facade = mix(facade, aura.u_fogLinearColor, haze);

  let ssrRough = mix(0.10, 0.68, max(frameMask, isRoof));
  a3dWriteSsrMaterialPbr(N, input.vWorldPos, ssrRough, 0.08, vec3<f32>(0.045));
  return vec4<f32>(max(facade, vec3<f32>(0.0)), 1.0);
}
`;

export function createHarborParallaxFacadeMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: HARBOR_FACADE_VERTEX_GLSL, fragment: HARBOR_FACADE_FRAGMENT_GLSL },
    wgsl: { vertex: HARBOR_FACADE_VERTEX_WGSL, fragment: HARBOR_FACADE_FRAGMENT_WGSL },
    uniforms: {
      facadeSteel: { type: "vec3", value: [0.014, 0.026, 0.038] },
      // [nightLitRatio, virtualRoomDepth, interiorEmissiveGain, reserved]
      facadeParams: { type: "vec4", value: [0.46, 1.35, 1.35, 0.0] },
      fogLinearColor: { type: "vec3", value: [0.006, 0.018, 0.032] }
    }
  });
}

// ---------------------------------------------------------------------------
// 3. Industrial Freight Terminal LED Telemetry & Neon Signage (GLSL + WGSL)
// ---------------------------------------------------------------------------

const LED_SIGN_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const LED_SIGN_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct LedSignOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> LedSignOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: LedSignOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const LED_SIGN_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec2 grid = vec2(64.0, 22.0);
  vec2 cell = floor(vUv * grid);
  vec2 qUv = (cell + vec2(0.5)) / grid;
  vec2 loc = fract(vUv * grid);

  // Industrial dock-bay telemetry bars, chevron arrow ticker, and crisp border frame.
  float border = max(
    1.0 - smoothstep(0.025, 0.045, min(qUv.x, 1.0 - qUv.x)),
    1.0 - smoothstep(0.055, 0.095, min(qUv.y, 1.0 - qUv.y))
  );
  float topBar = step(0.72, qUv.y) * step(qUv.y, 0.86) * step(0.08, qUv.x) * step(qUv.x, 0.92);
  float topPulse = step(0.24, fract(qUv.x * 6.0 - uTime * 0.45 + signParams.y));
  float chevron = step(0.24, qUv.y) * step(qUv.y, 0.62)
    * step(0.45, fract((qUv.x * 5.0 - abs(qUv.y - 0.43) * 2.4) - uTime * 0.7 + signParams.y));
  float statusDots = step(0.10, qUv.y) * step(qUv.y, 0.20) * step(0.45, fract(qUv.x * 16.0));

  vec3 graphic = vec3(0.012, 0.020, 0.032);
  graphic = mix(graphic, primaryColor, clamp(chevron * 0.82 + border * 0.95, 0.0, 1.0));
  graphic = mix(graphic, secondaryColor, clamp(topBar * topPulse * 0.92 + statusDots * 0.65, 0.0, 1.0));

  // Physical SMD LED diode pitch + subtle scanline roll.
  float diodeX = smoothstep(0.08, 0.22, loc.x) * (1.0 - smoothstep(0.78, 0.92, loc.x));
  float diodeY = smoothstep(0.10, 0.26, loc.y) * (1.0 - smoothstep(0.74, 0.90, loc.y));
  float pitchMask = mix(0.62, 1.48, diodeX * diodeY);
  float scan = 0.86 + 0.14 * sin(vUv.y * grid.y * 6.2831853);
  float pulse = 0.94 + 0.06 * sin(uTime * 3.8 + signParams.y * 6.283);

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewGain = 0.55 + 0.45 * pow(max(abs(dot(N, V)), 0.05), 0.45);
  vec3 col = graphic * pitchMask * scan * pulse * signParams.x * viewGain;

  float dist = length(cameraPosition - vWorldPos);
  float haze = clamp((dist - 14.0) / (86.0 - 14.0), 0.0, 1.0) * 0.62;
  col = mix(col, fogLinearColor, haze);
  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

const LED_SIGN_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct LedSignOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

@fragment fn fs_main(input: LedSignOut) -> @location(0) vec4<f32> {
  let grid = vec2<f32>(64.0, 22.0);
  let cell = floor(input.vUv * grid);
  let qUv = (cell + vec2<f32>(0.5)) / grid;
  let loc = fract(input.vUv * grid);

  let border = max(
    1.0 - smoothstep(0.025, 0.045, min(qUv.x, 1.0 - qUv.x)),
    1.0 - smoothstep(0.055, 0.095, min(qUv.y, 1.0 - qUv.y))
  );
  let topBar = step(0.72, qUv.y) * step(qUv.y, 0.86) * step(0.08, qUv.x) * step(qUv.x, 0.92);
  let topPulse = step(0.24, fract(qUv.x * 6.0 - aura.u_time * 0.45 + aura.u_signParams.y));
  let chevron = step(0.24, qUv.y) * step(qUv.y, 0.62)
    * step(0.45, fract((qUv.x * 5.0 - abs(qUv.y - 0.43) * 2.4) - aura.u_time * 0.7 + aura.u_signParams.y));
  let statusDots = step(0.10, qUv.y) * step(qUv.y, 0.20) * step(0.45, fract(qUv.x * 16.0));

  var graphic = vec3<f32>(0.012, 0.020, 0.032);
  graphic = mix(graphic, aura.u_primaryColor, clamp(chevron * 0.82 + border * 0.95, 0.0, 1.0));
  graphic = mix(graphic, aura.u_secondaryColor, clamp(topBar * topPulse * 0.92 + statusDots * 0.65, 0.0, 1.0));

  let diodeX = smoothstep(0.08, 0.22, loc.x) * (1.0 - smoothstep(0.78, 0.92, loc.x));
  let diodeY = smoothstep(0.10, 0.26, loc.y) * (1.0 - smoothstep(0.74, 0.90, loc.y));
  let pitchMask = mix(0.62, 1.48, diodeX * diodeY);
  let scan = 0.86 + 0.14 * sin(input.vUv.y * grid.y * 6.2831853);
  let pulse = 0.94 + 0.06 * sin(aura.u_time * 3.8 + aura.u_signParams.y * 6.283);

  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let viewGain = 0.55 + 0.45 * pow(max(abs(dot(N, V)), 0.05), 0.45);
  var col = graphic * pitchMask * scan * pulse * aura.u_signParams.x * viewGain;

  let dist = length(aura.u_cameraPosition - input.vWorldPos);
  let haze = clamp((dist - 14.0) / (86.0 - 14.0), 0.0, 1.0) * 0.62;
  col = mix(col, aura.u_fogLinearColor, haze);
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;

export function createPortLedSignMaterial(
  primaryColor: readonly [number, number, number],
  secondaryColor: readonly [number, number, number],
  emissiveGain = 2.15,
  phase = 0.0
): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: LED_SIGN_VERTEX_GLSL, fragment: LED_SIGN_FRAGMENT_GLSL },
    wgsl: { vertex: LED_SIGN_VERTEX_WGSL, fragment: LED_SIGN_FRAGMENT_WGSL },
    uniforms: {
      primaryColor: { type: "vec3", value: [...primaryColor] },
      secondaryColor: { type: "vec3", value: [...secondaryColor] },
      signParams: { type: "vec4", value: [emissiveGain, phase, 0.0, 0.0] },
      fogLinearColor: { type: "vec3", value: [0.006, 0.018, 0.032] }
    }
  });
}

// Crisp swept 3D glass neon tube typography for industrial port signage ("PIER 04", "BAY 07").
const NEON_STROKES: Readonly<Record<string, readonly (readonly (readonly [number, number])[])[]>> = {
  A: [[[0, 0], [0.35, 1], [0.7, 0]], [[0.14, 0.38], [0.56, 0.38]]],
  B: [[[0, 0], [0, 1], [0.48, 1], [0.64, 0.84], [0.64, 0.62], [0.46, 0.50], [0, 0.50]], [[0.46, 0.50], [0.68, 0.36], [0.68, 0.14], [0.50, 0], [0, 0]]],
  E: [[[0.66, 1], [0, 1], [0, 0], [0.66, 0]], [[0, 0.52], [0.52, 0.52]]],
  I: [[[0.16, 1], [0.54, 1]], [[0.35, 1], [0.35, 0]], [[0.16, 0], [0.54, 0]]],
  L: [[[0, 1], [0, 0], [0.66, 0]]],
  P: [[[0, 0], [0, 1], [0.48, 1], [0.66, 0.84], [0.66, 0.62], [0.48, 0.48], [0, 0.48]]],
  R: [[[0, 0], [0, 1], [0.48, 1], [0.66, 0.84], [0.66, 0.62], [0.48, 0.48], [0, 0.48]], [[0.36, 0.48], [0.68, 0]]],
  Y: [[[0, 1], [0.35, 0.48], [0.7, 1]], [[0.35, 0.48], [0.35, 0]]],
  "0": [[[0.18, 1], [0.5, 1], [0.66, 0.78], [0.66, 0.22], [0.5, 0], [0.18, 0], [0, 0.22], [0, 0.78], [0.18, 1]], [[0.16, 0.22], [0.52, 0.78]]],
  "4": [[[0.52, 0], [0.52, 1], [0, 0.34], [0.68, 0.34]]],
  "7": [[[0, 1], [0.68, 1], [0.24, 0]]],
  " ": []
};

function buildNeonTubeGeometry(text: string, letterHeight: number, radius: number) {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const chars = text.toUpperCase();
  const advance = letterHeight * 0.86;
  const totalWidth = Math.max(letterHeight * 0.7, chars.length * advance - letterHeight * 0.16);
  const startX = -totalWidth * 0.5;
  const startY = -letterHeight * 0.5;
  const segs = 6;

  for (let ci = 0; ci < chars.length; ci++) {
    const strokes = NEON_STROKES[chars[ci]!] ?? [];
    const ox = startX + ci * advance;
    for (const poly of strokes) {
      for (let s = 0; s < poly.length - 1; s++) {
        const a = poly[s]!;
        const b = poly[s + 1]!;
        const x0 = ox + a[0] * letterHeight, y0 = startY + a[1] * letterHeight;
        const x1 = ox + b[0] * letterHeight, y1 = startY + b[1] * letterHeight;
        const dx = x1 - x0, dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 1e-4) continue;
        const tx = dx / len, ty = dy / len;
        // Perpendicular in XY plane & Z normal
        const px = -ty, py = tx;
        const base = positions.length / 3;
        for (let end = 0; end < 2; end++) {
          const cx = end === 0 ? x0 : x1;
          const cy = end === 0 ? y0 : y1;
          for (let k = 0; k <= segs; k++) {
            const ang = (k / segs) * Math.PI * 2;
            const c = Math.cos(ang), sn = Math.sin(ang);
            const nx = px * c, ny = py * c, nz = sn;
            positions.push(cx + nx * radius, cy + ny * radius, nz * radius);
            normals.push(nx, ny, nz);
          }
        }
        const stride = segs + 1;
        for (let k = 0; k < segs; k++) {
          const v0 = base + k, v1 = base + k + 1, v2 = base + stride + k, v3 = base + stride + k + 1;
          indices.push(v0, v2, v1, v1, v2, v3);
        }
      }
    }
  }
  return {
    width: totalWidth + letterHeight * 0.65,
    height: letterHeight + letterHeight * 0.55,
    spec: geometry.define({
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      indices: Uint16Array.from(indices)
    })
  };
}

export function buildTerminalNeonSign(options: {
  readonly name: string;
  readonly text: string;
  readonly position: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly color: string;
  readonly emissiveIntensity?: number;
  readonly letterHeight?: number;
  readonly frameMaterial: AuraMaterialSpec;
}) {
  const letterHeight = options.letterHeight ?? 0.62;
  const tubes = buildNeonTubeGeometry(options.text, letterHeight, Math.max(0.022, letterHeight * 0.045));
  const neonMat = material.emissive({
    color: options.color,
    emissive: options.color,
    emissiveIntensity: options.emissiveIntensity ?? 3.1
  });
  return group(options.name, [
    primitives.box({
      name: `${options.name} housing`,
      position: [0, 0, -0.075],
      size: [tubes.width, tubes.height, 0.11],
      material: options.frameMaterial,
      castShadow: false,
      receiveShadow: true
    }),
    geometry.custom(tubes.spec, {
      name: `${options.name} tubes`,
      position: [0, 0, 0.015],
      material: neonMat,
      castShadow: false,
      receiveShadow: false
    })
  ], {
    position: options.position,
    ...(options.rotation ? { rotation: options.rotation } : {})
  });
}

// ---------------------------------------------------------------------------
// 4. Falling Coastal Rain Streaks (1 Instanced Draw, Canopy-Occluded, Dual GLSL/WGSL)
// ---------------------------------------------------------------------------

const RAIN_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out vec3 vWorldPos;
out float vVisibility;

float rnCanopyRoofY(vec2 xz) {
  float roof = -10.0;
  // Relay arch overhead headers at z = -6, -15, -24 (width ~3.1 m, depth ~0.7 m, height 3.28 m)
  if (abs(xz.x) < 1.65) {
    if (abs(xz.y + 6.0) < 0.48 || abs(xz.y + 15.0) < 0.48 || abs(xz.y + 24.0) < 0.48) {
      roof = max(roof, 3.28);
    }
  }
  // Ship-to-shore crane gantry bridges at [-19,-8], [18,-19], [-25,-33], [22,-44]
  if ((abs(xz.x + 19.0) < 2.6 && abs(xz.y + 8.0) < 2.8)
    || (abs(xz.x - 18.0) < 2.6 && abs(xz.y + 19.0) < 2.8)
    || (abs(xz.x + 25.0) < 2.6 && abs(xz.y + 33.0) < 2.8)
    || (abs(xz.x - 22.0) < 2.6 && abs(xz.y + 44.0) < 2.8)) {
    roof = max(roof, 10.0);
  }
  return roof;
}

void main() {
  mat4 inst = instanceMatrix;
  vec3 basePos = inst[3].xyz;
  float seed = fract(sin(dot(basePos.xz, vec2(127.1, 311.7))) * 43758.5453);
  float fallSpeed = 12.5 + seed * 4.5;
  float cycleY = fract(seed + uTime * (fallSpeed / 13.5));
  float dropY = 13.5 * (1.0 - cycleY);

  // Subtle coastal wind slant (-X, -Z drift)
  vec3 windDir = normalize(vec3(-0.18, -1.0, -0.07));
  vec3 dropCenter = vec3(
    basePos.x + (13.5 - dropY) * (-0.18),
    dropY,
    basePos.z + (13.5 - dropY) * (-0.07)
  );

  // Cleanly terminate rain streaks underneath relay arch canopies and crane bridges.
  float roofY = rnCanopyRoofY(dropCenter.xz);
  float sheltered = step(dropCenter.y, roofY);

  // Billboard streak ribbon around its slanted velocity axis so it reads crisp from every angle.
  vec3 toCamRaw = cameraPosition - dropCenter;
  vec3 toCam = toCamRaw / max(length(toCamRaw), 1e-4);
  vec3 rightRaw = cross(toCam, windDir);
  vec3 right = length(rightRaw) > 1e-4 ? normalize(rightRaw) : vec3(1.0, 0.0, 0.0);
  float streakLen = (0.42 + seed * 0.28) * (1.0 - sheltered);
  float streakW = 0.011 + seed * 0.005;

  // Plane primitive lies in XZ (position.x in [-0.5,0.5], position.z in [-0.5,0.5]).
  vec3 worldPos = dropCenter + right * (position.x * streakW) + windDir * (position.z * streakLen);
  vWorldPos = worldPos;
  vUv = uv;

  float camDist = length(cameraPosition - dropCenter);
  float nearFade = smoothstep(1.95, 3.6, camDist);
  float farFade = 1.0 - smoothstep(26.0, 44.0, camDist);
  float groundFade = smoothstep(0.05, 0.55, dropY);
  vVisibility = (1.0 - sheltered) * nearFade * farFade * groundFade * (0.55 + 0.45 * seed);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const RAIN_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct RainOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorldPos: vec3<f32>,
  @location(2) vVisibility: f32,
};

fn rnCanopyRoofY(xz: vec2<f32>) -> f32 {
  var roof = -10.0;
  if (abs(xz.x) < 1.65) {
    if (abs(xz.y + 6.0) < 0.48 || abs(xz.y + 15.0) < 0.48 || abs(xz.y + 24.0) < 0.48) {
      roof = max(roof, 3.28);
    }
  }
  if ((abs(xz.x + 19.0) < 2.6 && abs(xz.y + 8.0) < 2.8)
    || (abs(xz.x - 18.0) < 2.6 && abs(xz.y + 19.0) < 2.8)
    || (abs(xz.x + 25.0) < 2.6 && abs(xz.y + 33.0) < 2.8)
    || (abs(xz.x - 22.0) < 2.6 && abs(xz.y + 44.0) < 2.8)) {
    roof = max(roof, 10.0);
  }
  return roof;
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> RainOut {
  let _m0 = a_instanceMatrix0;
  let _m1 = a_instanceMatrix1;
  let _m2 = a_instanceMatrix2;
  let basePos = a_instanceMatrix3.xyz;
  let seed = fract(sin(dot(basePos.xz, vec2<f32>(127.1, 311.7))) * 43758.5453);
  let fallSpeed = 12.5 + seed * 4.5;
  let cycleY = fract(seed + aura.u_time * (fallSpeed / 13.5));
  let dropY = 13.5 * (1.0 - cycleY);

  let windDir = normalize(vec3<f32>(-0.18, -1.0, -0.07));
  let dropCenter = vec3<f32>(
    basePos.x + (13.5 - dropY) * (-0.18),
    dropY,
    basePos.z + (13.5 - dropY) * (-0.07)
  );

  let roofY = rnCanopyRoofY(dropCenter.xz);
  let sheltered = step(dropCenter.y, roofY);

  let toCamRaw = aura.u_cameraPosition - dropCenter;
  let toCam = toCamRaw / max(length(toCamRaw), 1e-4);
  let rightRaw = cross(toCam, windDir);
  let right = select(vec3<f32>(1.0, 0.0, 0.0), normalize(rightRaw), length(rightRaw) > 1e-4);
  let streakLen = (0.42 + seed * 0.28) * (1.0 - sheltered);
  let streakW = 0.011 + seed * 0.005;

  let worldPos = dropCenter + right * (a_position.x * streakW) + windDir * (a_position.z * streakLen);
  let camDist = length(aura.u_cameraPosition - dropCenter);
  let nearFade = smoothstep(1.95, 3.6, camDist);
  let farFade = 1.0 - smoothstep(26.0, 44.0, camDist);
  let groundFade = smoothstep(0.05, 0.55, dropY);

  var out: RainOut;
  out.vUv = a_uv;
  out.vWorldPos = worldPos;
  out.vVisibility = (1.0 - sheltered) * nearFade * farFade * groundFade * (0.55 + 0.45 * seed);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(worldPos, 1.0));
  return out;
}
`;

const RAIN_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec3 vWorldPos;
in float vVisibility;
out vec4 outColor;

void main() {
  float across = 1.0 - smoothstep(0.0, 0.5, abs(vUv.x - 0.5));
  float along = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
  float shape = across * across * along;

  // Backlit by the warm amber relay gates & cool cyan port lamps.
  float gateGlow = 0.0;
  for (int i = 0; i < 3; i++) {
    float gz = -6.0 - float(i) * 9.0;
    vec3 d = vWorldPos - vec3(0.0, 2.0, gz);
    gateGlow += 1.0 / (1.0 + dot(d, d) * 0.14);
  }
  vec3 tint = mix(rainCoolColor, rainWarmColor, clamp(gateGlow * 0.65, 0.0, 0.88));
  float alpha = shape * vVisibility * rainAlpha;
  if (alpha < 0.004) discard;
  outColor = vec4(tint * (0.95 + gateGlow * 0.55), alpha);
}
`;

const RAIN_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct RainOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorldPos: vec3<f32>,
  @location(2) vVisibility: f32,
};

@fragment fn fs_main(input: RainOut) -> @location(0) vec4<f32> {
  let across = 1.0 - smoothstep(0.0, 0.5, abs(input.vUv.x - 0.5));
  let along = smoothstep(0.0, 0.25, input.vUv.y) * (1.0 - smoothstep(0.65, 1.0, input.vUv.y));
  let shape = across * across * along;

  var gateGlow = 0.0;
  for (var i = 0; i < 3; i = i + 1) {
    let gz = -6.0 - f32(i) * 9.0;
    let d = input.vWorldPos - vec3<f32>(0.0, 2.0, gz);
    gateGlow = gateGlow + 1.0 / (1.0 + dot(d, d) * 0.14);
  }
  let tint = mix(aura.u_rainCoolColor, aura.u_rainWarmColor, clamp(gateGlow * 0.65, 0.0, 0.88));
  let alpha = shape * input.vVisibility * aura.u_rainAlpha;
  if (alpha < 0.004) { discard; }
  return vec4<f32>(tint * (0.95 + gateGlow * 0.55), alpha);
}
`;

export function createCoastalRainMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: RAIN_VERTEX_GLSL, fragment: RAIN_FRAGMENT_GLSL },
    wgsl: { vertex: RAIN_VERTEX_WGSL, fragment: RAIN_FRAGMENT_WGSL },
    transparent: true,
    blending: "additive",
    depthWrite: false,
    side: "double",
    uniforms: {
      rainCoolColor: { type: "vec3", value: [0.44, 0.72, 0.96] },
      rainWarmColor: { type: "vec3", value: [1.0, 0.62, 0.24] },
      rainAlpha: { type: "f32", value: 0.34 }
    }
  });
}

// ---------------------------------------------------------------------------
// 5. Rising Dockside Salt-Mist Wisps Around the Amber Gates (Dual GLSL/WGSL)
// ---------------------------------------------------------------------------

const MIST_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out vec3 vWorldPos;
out float vSeed;
void main() {
  mat4 inst = instanceMatrix;
  vec3 center = inst[3].xyz;
  float sx = length(inst[0].xyz);
  float sz = length(inst[2].xyz);
  vSeed = fract(sin(dot(center.xz, vec2(41.3, 289.7))) * 43758.5453);

  // Camera-facing vertical billboard for soft depth-free mist wisps.
  vec2 dCam = cameraPosition.xz - center.xz;
  float dLen = max(length(dCam), 1e-4);
  vec3 toCam = vec3(dCam.x / dLen, 0.0, dCam.y / dLen);
  vec3 right = vec3(toCam.z, 0.0, -toCam.x);
  vec3 worldPos = center + right * (position.x * sx) + vec3(0.0, (position.z + 0.5) * sz, 0.0);
  vWorldPos = worldPos;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const MIST_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct MistOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorldPos: vec3<f32>,
  @location(2) vSeed: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> MistOut {
  let _m1 = a_instanceMatrix1;
  let center = a_instanceMatrix3.xyz;
  let sx = length(a_instanceMatrix0.xyz);
  let sz = length(a_instanceMatrix2.xyz);
  let seed = fract(sin(dot(center.xz, vec2<f32>(41.3, 289.7))) * 43758.5453);
  let dCam = aura.u_cameraPosition.xz - center.xz;
  let dLen = max(length(dCam), 1e-4);
  let toCam = vec3<f32>(dCam.x / dLen, 0.0, dCam.y / dLen);
  let right = vec3<f32>(toCam.z, 0.0, -toCam.x);
  let worldPos = center + right * (a_position.x * sx) + vec3<f32>(0.0, (a_position.z + 0.5) * sz, 0.0);
  var out: MistOut;
  out.vUv = a_uv;
  out.vWorldPos = worldPos;
  out.vSeed = seed;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(worldPos, 1.0));
  return out;
}
`;

const MIST_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec3 vWorldPos;
in float vSeed;
out vec4 outColor;

float msHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float msNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(msHash(i), msHash(i + vec2(1.0, 0.0)), u.x),
             mix(msHash(i + vec2(0.0, 1.0)), msHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float radial = smoothstep(1.0, 0.15, length(p * vec2(1.05, 1.15)));
  float vert = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.32, vUv.y);
  float t = uTime * (0.14 + vSeed * 0.08);
  float n1 = msNoise(vUv * vec2(3.2, 2.4) + vec2(t * 0.6 + vSeed * 7.0, -t * 1.15));
  float n2 = msNoise(vUv * vec2(6.5, 4.8) + vec2(-t * 0.45, -t * 1.65 + vSeed * 13.0));
  float wisp = smoothstep(0.26, 0.84, n1 * 0.65 + n2 * 0.35);

  float gateWarmth = 0.0;
  for (int i = 0; i < 3; i++) {
    float gz = -6.0 - float(i) * 9.0;
    vec3 d = vWorldPos - vec3(0.0, 1.2, gz);
    gateWarmth += 1.0 / (1.0 + dot(d, d) * 0.18);
  }
  vec3 tint = mix(mistCoolColor, mistWarmColor, clamp(gateWarmth * 0.72, 0.0, 0.85));
  float camDist = length(cameraPosition - vWorldPos);
  float camFade = smoothstep(2.4, 5.2, camDist);
  float alpha = radial * vert * wisp * mistDensity * camFade;
  if (alpha < 0.003) discard;
  outColor = vec4(tint, alpha);
}
`;

const MIST_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct MistOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorldPos: vec3<f32>,
  @location(2) vSeed: f32,
};

fn msHash(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.5)));
  return fract(p.x * p.y);
}
fn msNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(msHash(i), msHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(msHash(i + vec2<f32>(0.0, 1.0)), msHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment fn fs_main(input: MistOut) -> @location(0) vec4<f32> {
  let p = input.vUv * 2.0 - vec2<f32>(1.0);
  let radial = smoothstep(1.0, 0.15, length(p * vec2<f32>(1.05, 1.15)));
  let vert = smoothstep(0.0, 0.28, input.vUv.y) * smoothstep(1.0, 0.32, input.vUv.y);
  let t = aura.u_time * (0.14 + input.vSeed * 0.08);
  let n1 = msNoise(input.vUv * vec2<f32>(3.2, 2.4) + vec2<f32>(t * 0.6 + input.vSeed * 7.0, -t * 1.15));
  let n2 = msNoise(input.vUv * vec2<f32>(6.5, 4.8) + vec2<f32>(-t * 0.45, -t * 1.65 + input.vSeed * 13.0));
  let wisp = smoothstep(0.26, 0.84, n1 * 0.65 + n2 * 0.35);

  var gateWarmth = 0.0;
  for (var i = 0; i < 3; i = i + 1) {
    let gz = -6.0 - f32(i) * 9.0;
    let d = input.vWorldPos - vec3<f32>(0.0, 1.2, gz);
    gateWarmth = gateWarmth + 1.0 / (1.0 + dot(d, d) * 0.18);
  }
  let tint = mix(aura.u_mistCoolColor, aura.u_mistWarmColor, clamp(gateWarmth * 0.72, 0.0, 0.85));
  let camDist = length(aura.u_cameraPosition - input.vWorldPos);
  let camFade = smoothstep(2.4, 5.2, camDist);
  let alpha = radial * vert * wisp * aura.u_mistDensity * camFade;
  if (alpha < 0.003) { discard; }
  return vec4<f32>(tint, alpha);
}
`;

export function createSaltMistMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: MIST_VERTEX_GLSL, fragment: MIST_FRAGMENT_GLSL },
    wgsl: { vertex: MIST_VERTEX_WGSL, fragment: MIST_FRAGMENT_WGSL },
    transparent: true,
    depthWrite: false,
    side: "double",
    uniforms: {
      mistCoolColor: { type: "vec3", value: [0.06, 0.14, 0.21] },
      mistWarmColor: { type: "vec3", value: [0.46, 0.19, 0.06] },
      mistDensity: { type: "f32", value: 0.22 }
    }
  });
}
