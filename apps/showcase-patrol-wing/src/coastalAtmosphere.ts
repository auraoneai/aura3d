/**
 * Patrol Wing — 6.4.0 Coastal Atmosphere & Living Sky Module.
 *
 * Paired GLSL ES 3.00 + WebGPU WGSL (`/* @aura3d-bindings *\/`) visual upgrades:
 * - Dramatic distant swirling coastal waterspout funnel rising from a foaming sea-spray ring
 * - Soaring coastal seabird thermal flocks gliding & flapping over cliffs, bay & sea stacks
 */
import { geometry, material, type AuraMaterialSpec, type AuraNodeInput } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";

export const COASTAL_ATMO_IDS = ["patrol-waterspout", "patrol-seabirds"] as const;

/* ========================================================================== */
/* 1. Swirling Coastal Waterspout Funnel (Paired GLSL + WGSL)                 */
/* ========================================================================== */

const WATERSPOUT_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vSpoutWorld;
out vec3 vSpoutNormal;
out vec2 vSpoutUv;

void main() {
  vec3 pos = position;
  float h = clamp(uv.y, 0.0, 1.0);
  // Living sinuous sway of the tall funnel column + subtle breathing pulse
  float swayX = sin(atmoTime * 0.65 + h * 3.8) * (4.5 * h * h);
  float swayZ = cos(atmoTime * 0.52 + h * 3.2) * (3.8 * h * h);
  float pulse = 1.0 + 0.06 * sin(atmoTime * 2.4 - h * 11.0);
  pos.x = pos.x * pulse + swayX;
  pos.z = pos.z * pulse + swayZ;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vSpoutWorld = wp.xyz;
  vSpoutNormal = normalize(normalMatrix * normal);
  vSpoutUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const WATERSPOUT_FRAGMENT_GLSL = /* glsl */ `
in vec3 vSpoutWorld;
in vec3 vSpoutNormal;
in vec2 vSpoutUv;
out vec4 outColor;

float wsHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float wsNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wsHash(i), wsHash(i + vec2(1.0, 0.0)), u.x),
    mix(wsHash(i + vec2(0.0, 1.0)), wsHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? vSpoutNormal : -vSpoutNormal);
  vec3 V = normalize(cameraPosition - vSpoutWorld);
  float h = clamp(vSpoutUv.y, 0.0, 1.0);

  // Helical upward-spiraling vortex bands
  float spiralA = wsNoise(vec2(vSpoutUv.x * 12.0 + h * 9.0 - atmoTime * 2.6, h * 7.5 - atmoTime * 0.95));
  float spiralB = wsNoise(vec2(vSpoutUv.x * 24.0 - h * 14.0 - atmoTime * 3.8, h * 15.0 - atmoTime * 1.6));
  float vortex = spiralA * 0.62 + spiralB * 0.38;

  // Foaming white sea-spray skirt at base (h < 0.16) & sunlit golden-silver rim
  float baseSpray = 1.0 - smoothstep(0.0, 0.18, h);
  float topFade = 1.0 - smoothstep(0.84, 1.0, h);
  float ndv = abs(dot(N, V));
  float rim = pow(max(1.0 - ndv, 0.0001), 1.8);
  float sunSide = clamp(dot(N, normalize(vec3(-0.91, 0.24, -0.33))) * 0.5 + 0.5, 0.0, 1.0);

  vec3 darkCore = vec3(0.14, 0.26, 0.42);
  vec3 mistCol = vec3(0.68, 0.80, 0.92);
  vec3 sunRimCol = vec3(1.0, 0.86, 0.68);
  vec3 col = mix(darkCore, mistCol, clamp(vortex * 0.78 + baseSpray * 0.45 + rim * 0.28, 0.0, 1.0));
  col = mix(col, sunRimCol, sunSide * (0.28 + 0.34 * rim));

  // Soft edge feather so cylinder silhouette reads as volumetric vapor
  float bodyAlpha = smoothstep(0.04, 0.38, ndv) * (0.36 + 0.48 * vortex + 0.32 * baseSpray) * topFade;
  outColor = vec4(col, clamp(bodyAlpha, 0.0, 0.84));
}`;

const WATERSPOUT_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct SpoutVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SpoutVertexOut {
  let t = aura.u_atmoTime;
  let h = clamp(a_uv.y, 0.0, 1.0);
  let swayX = sin(t * 0.65 + h * 3.8) * (4.5 * h * h);
  let swayZ = cos(t * 0.52 + h * 3.2) * (3.8 * h * h);
  let pulse = 1.0 + 0.06 * sin(t * 2.4 - h * 11.0);
  let pos = vec3<f32>(a_position.x * pulse + swayX, a_position.y, a_position.z * pulse + swayZ);
  let wp = aura.u_modelMatrix * vec4<f32>(pos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: SpoutVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const WATERSPOUT_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */

fn wsHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn wsNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(wsHash(i), wsHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(wsHash(i + vec2<f32>(0.0, 1.0)), wsHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) vSpoutWorld: vec3<f32>,
  @location(1) vSpoutNormal: vec3<f32>,
  @location(2) vSpoutUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vSpoutNormal, vSpoutNormal, frontFacing));
  let V = normalize(aura.u_cameraPosition - vSpoutWorld);
  let h = clamp(vSpoutUv.y, 0.0, 1.0);
  let t = aura.u_atmoTime;

  let spiralA = wsNoise(vec2<f32>(vSpoutUv.x * 12.0 + h * 9.0 - t * 2.6, h * 7.5 - t * 0.95));
  let spiralB = wsNoise(vec2<f32>(vSpoutUv.x * 24.0 - h * 14.0 - t * 3.8, h * 15.0 - t * 1.6));
  let vortex = spiralA * 0.62 + spiralB * 0.38;

  let baseSpray = 1.0 - smoothstep(0.0, 0.18, h);
  let topFade = 1.0 - smoothstep(0.84, 1.0, h);
  let ndv = abs(dot(N, V));
  let rim = pow(max(1.0 - ndv, 0.0001), 1.8);
  let sunSide = clamp(dot(N, normalize(vec3<f32>(-0.91, 0.24, -0.33))) * 0.5 + 0.5, 0.0, 1.0);

  let darkCore = vec3<f32>(0.14, 0.26, 0.42);
  let mistCol = vec3<f32>(0.68, 0.80, 0.92);
  let sunRimCol = vec3<f32>(1.0, 0.86, 0.68);
  var col = mix(darkCore, mistCol, clamp(vortex * 0.78 + baseSpray * 0.45 + rim * 0.28, 0.0, 1.0));
  col = mix(col, sunRimCol, sunSide * (0.28 + 0.34 * rim));

  let bodyAlpha = smoothstep(0.04, 0.38, ndv) * (0.36 + 0.48 * vortex + 0.32 * baseSpray) * topFade;
  return vec4<f32>(col, clamp(bodyAlpha, 0.0, 0.84));
}`;

function createWaterspoutMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: WATERSPOUT_VERTEX_GLSL, fragment: WATERSPOUT_FRAGMENT_GLSL },
    wgsl: { vertex: WATERSPOUT_VERTEX_WGSL, fragment: WATERSPOUT_FRAGMENT_WGSL },
    uniforms: { atmoTime: { type: "f32", value: 0 } },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "normal",
    fog: false
  });
}

function buildWaterspoutGeometry() {
  const rings = 34;
  const segs = 28;
  const height = 195;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r += 1) {
    const t = r / rings;
    const y = -1.5 + t * height;
    // Wide foaming spray collar at sea level -> sleek curved vortex waist -> flared storm cloud funnel
    const sprayFoot = Math.exp(-Math.pow(t / 0.09, 2)) * 22;
    const cloudFlare = Math.pow(Math.max(0, t - 0.52) / 0.48, 2.2) * 34;
    const radius = 5.4 + t * 5.2 + sprayFoot + cloudFlare;
    const curveX = Math.sin(t * Math.PI * 1.15) * 14;
    const curveZ = (1 - Math.cos(t * Math.PI * 0.9)) * 7;
    for (let s = 0; s <= segs; s += 1) {
      const frac = s / segs;
      const ang = frac * Math.PI * 2;
      positions.push(curveX + Math.cos(ang) * radius, y, curveZ + Math.sin(ang) * radius);
      uvs.push(frac, t);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < segs; s += 1) {
      const a = r * stride + s;
      indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  const base = geometry.define({ positions, uvs, indices });
  return geometry.define({ positions, uvs, indices, normals: geometry.computeNormals(base) });
}

/** Dramatic distant coastal waterspout funnel out over the sapphire bay past the sea stacks. */
export function buildWaterspoutNode(): AuraNodeInput {
  return geometry
    .custom(buildWaterspoutGeometry(), {
      name: "distant coastal waterspout funnel",
      material: createWaterspoutMaterial(),
      castShadow: false,
      receiveShadow: false
    })
    .position(-820, 0, 290)
    .runtime({ id: "patrol-waterspout", mutable: true }) as unknown as AuraNodeInput;
}

/* ========================================================================== */
/* 2. Soaring Coastal Seabirds (Paired GLSL + WGSL, 1 Draw Call)              */
/* ========================================================================== */

const SEABIRD_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vBirdNormal;
out float vBirdWing;

void main() {
  // a_color encodes: r = orbit center X (-1..1 -> -760..-60), g = orbit center Z (-1..1 -> -120..220),
  // b = orbit radius (28..96m), a = phase/speed seed
  vec3 local = position;
  float wingSpan = abs(local.x);
  float phase = a_color.a * 6.2831853;
  float flapFreq = 4.6 + fract(a_color.a * 17.3) * 2.4;
  float flap = sin(atmoTime * flapFreq + phase) * (0.48 * wingSpan);
  local.y += flap;

  float cx = mix(-760.0, -60.0, a_color.r);
  float cz = mix(-120.0, 220.0, a_color.g);
  float radius = mix(28.0, 96.0, a_color.b);
  float alt = mix(26.0, 74.0, fract(a_color.a * 9.17));
  float omega = (0.14 + fract(a_color.a * 5.71) * 0.12) * (a_color.a > 0.5 ? 1.0 : -1.0);
  float ang = atmoTime * omega + phase;

  vec3 center = vec3(
    cx + cos(ang) * radius,
    alt + sin(atmoTime * 0.7 + phase) * 3.8,
    cz + sin(ang) * radius
  );
  // Orient bird tangent to circular orbit with gentle bank
  vec3 fwd = normalize(vec3(-sin(ang) * omega, 0.0, cos(ang) * omega));
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  float bank = omega > 0.0 ? -0.24 : 0.24;
  vec3 up = normalize(vec3(0.0, cos(bank), 0.0) + right * sin(bank));
  vec3 bankedRight = normalize(cross(fwd, up));

  vec3 worldPos = center + bankedRight * local.x + up * local.y + fwd * local.z;
  vec4 wp = modelMatrix * vec4(worldPos, 1.0);
  vBirdNormal = normalize(bankedRight * normal.x + up * normal.y + fwd * normal.z);
  vBirdWing = clamp(wingSpan / 1.45, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SEABIRD_FRAGMENT_GLSL = /* glsl */ `
in vec3 vBirdNormal;
in float vBirdWing;
out vec4 outColor;

void main() {
  vec3 N = normalize(gl_FrontFacing ? vBirdNormal : -vBirdNormal);
  vec3 sunL = normalize(vec3(-0.91, 0.24, -0.33));
  float ndl = clamp(dot(N, sunL) * 0.55 + 0.45, 0.0, 1.0);
  // Crisp coastal gull plumage: warm sunlit white body/inner wing -> dark slate wingtips
  vec3 plumage = mix(vec3(0.95, 0.94, 0.90), vec3(0.16, 0.21, 0.28), smoothstep(0.58, 0.96, vBirdWing));
  vec3 lit = plumage * (0.42 + 0.85 * ndl * vec3(1.06, 0.94, 0.78));
  outColor = vec4(lit, 1.0);
}`;

const SEABIRD_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct BirdVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) wing: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(4) a_color: vec4<f32>
) -> BirdVertexOut {
  let t = aura.u_atmoTime;
  var local = a_position;
  let wingSpan = abs(local.x);
  let phase = a_color.a * 6.2831853;
  let flapFreq = 4.6 + fract(a_color.a * 17.3) * 2.4;
  let flap = sin(t * flapFreq + phase) * (0.48 * wingSpan);
  local = vec3<f32>(local.x, local.y + flap, local.z);

  let cx = mix(-760.0, -60.0, a_color.r);
  let cz = mix(-120.0, 220.0, a_color.g);
  let radius = mix(28.0, 96.0, a_color.b);
  let alt = mix(26.0, 74.0, fract(a_color.a * 9.17));
  let omega = (0.14 + fract(a_color.a * 5.71) * 0.12) * select(-1.0, 1.0, a_color.a > 0.5);
  let ang = t * omega + phase;

  let center = vec3<f32>(
    cx + cos(ang) * radius,
    alt + sin(t * 0.7 + phase) * 3.8,
    cz + sin(ang) * radius
  );
  let fwd = normalize(vec3<f32>(-sin(ang) * omega, 0.0, cos(ang) * omega));
  let right = normalize(cross(fwd, vec3<f32>(0.0, 1.0, 0.0)));
  let bank = select(0.24, -0.24, omega > 0.0);
  let up = normalize(vec3<f32>(0.0, cos(bank), 0.0) + right * sin(bank));
  let bankedRight = normalize(cross(fwd, up));

  let worldPos = center + bankedRight * local.x + up * local.y + fwd * local.z;
  let wp = aura.u_modelMatrix * vec4<f32>(worldPos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: BirdVertexOut;
  out.normal = normalize(bankedRight * a_normal.x + up * a_normal.y + fwd * a_normal.z);
  out.wing = clamp(wingSpan / 1.45, 0.0, 1.0);
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const SEABIRD_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */

@fragment
fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) vBirdNormal: vec3<f32>,
  @location(1) vBirdWing: f32
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vBirdNormal, vBirdNormal, frontFacing));
  let sunL = normalize(vec3<f32>(-0.91, 0.24, -0.33));
  let ndl = clamp(dot(N, sunL) * 0.55 + 0.45, 0.0, 1.0);
  let plumage = mix(vec3<f32>(0.95, 0.94, 0.90), vec3<f32>(0.16, 0.21, 0.28), smoothstep(0.58, 0.96, vBirdWing));
  let lit = plumage * (vec3<f32>(0.42) + 0.85 * ndl * vec3<f32>(1.06, 0.94, 0.78));
  return vec4<f32>(lit, 1.0);
}`;

function createSeabirdMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: SEABIRD_VERTEX_GLSL, fragment: SEABIRD_FRAGMENT_GLSL },
    wgsl: { vertex: SEABIRD_VERTEX_WGSL, fragment: SEABIRD_FRAGMENT_WGSL },
    uniforms: { atmoTime: { type: "f32", value: 0 } },
    side: "double",
    fog: false
  });
}

/** Builds a single batched flock of 36 soaring coastal seabirds orbiting over cliffs, bay & sea stacks. */
export function buildSeabirdFlockNode(): AuraNodeInput {
  const rand = seededRandom(8841);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // 3 scenic thermal zones normalized to [-760..-60] x [-120..220]
  const zones: readonly (readonly [number, number])[] = [
    [0.64, 0.36], // over village & main ridge (-312, 2)
    [0.86, 0.46], // over departure bay (-158, 36)
    [0.24, 0.66]  // over sea stacks & open bay (-592, 104)
  ];

  const count = 36;
  for (let i = 0; i < count; i += 1) {
    const zone = zones[i % zones.length]!;
    const cR = Math.min(0.98, Math.max(0.02, zone[0] + (rand() - 0.5) * 0.14));
    const cG = Math.min(0.98, Math.max(0.02, zone[1] + (rand() - 0.5) * 0.14));
    const cB = 0.22 + rand() * 0.72;
    const cA = rand();
    const s = 1.05 + rand() * 0.48;

    const base = positions.length / 3;
    // Gull silhouette: swept double-camber wings + slender body/tail
    const pts: readonly (readonly [number, number, number])[] = [
      [0, 0.08 * s, 0.75 * s],       // 0 nose
      [0, 0.02 * s, -0.82 * s],      // 1 tail
      [-0.75 * s, 0.18 * s, 0.12 * s], // 2 left mid-wing
      [-1.52 * s, 0.02 * s, -0.26 * s], // 3 left tip
      [-0.45 * s, 0.04 * s, -0.28 * s], // 4 left trailing
      [0.75 * s, 0.18 * s, 0.12 * s],  // 5 right mid-wing
      [1.52 * s, 0.02 * s, -0.26 * s], // 6 right tip
      [0.45 * s, 0.04 * s, -0.28 * s]  // 7 right trailing
    ];
    for (const [px, py, pz] of pts) {
      positions.push(px, py, pz);
      colors.push(cR, cG, cB, cA);
    }
    indices.push(
      base + 0, base + 2, base + 4,
      base + 2, base + 3, base + 4,
      base + 0, base + 4, base + 1,
      base + 0, base + 7, base + 5,
      base + 5, base + 7, base + 6,
      base + 0, base + 1, base + 7
    );
  }

  const baseGeo = geometry.define({ positions, colors, indices });
  const birdGeo = geometry.define({
    positions,
    colors,
    indices,
    normals: geometry.computeNormals(baseGeo)
  });

  return geometry
    .custom(birdGeo, {
      name: "soaring coastal seabirds",
      material: createSeabirdMaterial(),
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "patrol-seabirds", mutable: true }) as unknown as AuraNodeInput;
}
