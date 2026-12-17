/**
 * IRON CROWN — 6.4.0 Colosseum Visual Reinvention Module.
 *
 * Paired GLSL ES 3.00 + WebGPU WGSL (`/* @aura3d-bindings *\/`) visual upgrades:
 * - Warm golden brazier firelight bounce onto the reflective veined marble arena floor
 * - Wind-rippling crimson & gold-trimmed arena banners flanking the colosseum pillars
 * - Crisp concentric steel parry shockwave ring shader
 * - Directional 3D blade-clash spark streak pool for hits, parries & dramatic slow-mo KO finishes
 */
import {
  geometry,
  material,
  primitives,
  type AuraMaterialSpec,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode
} from "@aura3d/engine";
import { WGSL_CLIP, WGSL_MATH, WGSL_NOISE, wgslStage } from "../../../showcase-port-shared/wgsl-twins";
import type { IronStage } from "./stages";

export const BRAZIER_BOUNCE_ID = "ic-brazier-floor-bounce";
export const PARRY_SHOCKWAVE_ID = "ic-parry-shockwave";
export const CRIMSON_BANNER_IDS = ["ic-crimson-banner-l", "ic-crimson-banner-r"] as const;
export const CLASH_SPARK_COUNT = 18;

export function clashSparkId(index: number): string {
  return `ic-clash-spark-${index}`;
}

/* ========================================================================== */
/* 1. Warm Golden Brazier Firelight Bounce on Veined Marble Floor             */
/* ========================================================================== */

const FLOOR_BOUNCE_VERTEX_GLSL = /* glsl */ `
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FLOOR_BOUNCE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float icHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float icNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(icHash(i), icHash(i + vec2(1.0, 0.0)), u.x),
    mix(icHash(i + vec2(0.0, 1.0)), icHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float icFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * icNoise(p);
    p = rot * p * 2.05 + vec2(7.3, 13.1);
    a *= 0.5;
  }
  return v;
}

void main() {
  float t = uTime;
  vec2 xz = vWorld.xz;

  // Dual-frequency organic brazier flame flicker (left & right bowls slightly out of phase)
  float flkL = 0.82 + 0.12 * sin(t * 7.8 + 0.4) + 0.06 * sin(t * 17.3 + 1.9);
  float flkR = 0.82 + 0.12 * sin(t * 7.4 + 2.7) + 0.06 * sin(t * 16.1 + 4.2);

  vec2 bL = brazierLeft.xy;
  vec2 bR = brazierRight.xy;
  float dL = length(xz - bL);
  float dR = length(xz - bR);

  // Broad warm firelight pools + forward specular reflection streaks toward the camera (+Z)
  float poolL = exp(-dL * dL * 0.20) * flkL;
  float poolR = exp(-dR * dR * 0.20) * flkR;
  vec2 reflL = vec2((xz.x - bL.x) * 1.35, (xz.y - (bL.y + 1.95)) * 0.58);
  vec2 reflR = vec2((xz.x - bR.x) * 1.35, (xz.y - (bR.y + 1.95)) * 0.58);
  float streakL = exp(-dot(reflL, reflL) * 0.52) * flkL;
  float streakR = exp(-dot(reflR, reflR) * 0.52) * flkR;

  // Reflective veined marble grain catching golden firelight on polished facets
  float veinWarp = icFbm(xz * 0.82);
  float vein = 1.0 - smoothstep(0.02, 0.16, abs(sin((xz.x * 1.35 + xz.y * 0.95 + veinWarp * 3.8) * 2.2)));
  float polish = 0.58 + 0.42 * icFbm(xz * 2.6 + vec2(3.1, 1.7));
  vec3 V = normalize(cameraPosition - vWorld);
  float fresnel = pow(max(1.0 - clamp(V.y, 0.0, 1.0), 0.0001), 2.4);

  float glowL = poolL * 0.72 + streakL * (0.45 + 0.55 * fresnel);
  float glowR = poolR * 0.72 + streakR * (0.45 + 0.55 * fresnel);
  float energy = (glowL + glowR) * (0.68 + 0.55 * polish + 0.72 * vein);

  // Smooth fade at quad edges so zero hard border ever appears
  vec2 edgeUv = abs(vUv * 2.0 - 1.0);
  float edgeFade = (1.0 - smoothstep(0.74, 0.99, edgeUv.x)) * (1.0 - smoothstep(0.74, 0.99, edgeUv.y));
  vec3 goldCore = vec3(1.0, 0.76, 0.30);
  vec3 emberDeep = vec3(0.92, 0.38, 0.08);
  vec3 col = mix(emberDeep, goldCore, clamp(0.38 + vein * 0.45 + (streakL + streakR) * 0.38, 0.0, 1.0));
  float alpha = clamp(energy * edgeFade * bounceIntensity, 0.0, 0.78);
  if (alpha < 0.004) discard;
  outColor = vec4(col * alpha * 1.35, alpha);
}`;

const FLOOR_BOUNCE_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct FloorBounceOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> FloorBounceOut {
  var out: FloorBounceOut;
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.vWorld = wp.xyz;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`);

const FLOOR_BOUNCE_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE], /* wgsl */ `
fn icFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  let rot = mat2x2<f32>(0.80, 0.60, -0.60, 0.80);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * a3dValueNoise2(p);
    p = rot * p * 2.05 + vec2<f32>(7.3, 13.1);
    a = a * 0.5;
  }
  return v;
}
@fragment fn fs_main(
  @location(0) vWorld: vec3<f32>,
  @location(1) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_time;
  let xz = vWorld.xz;

  let flkL = 0.82 + 0.12 * sin(t * 7.8 + 0.4) + 0.06 * sin(t * 17.3 + 1.9);
  let flkR = 0.82 + 0.12 * sin(t * 7.4 + 2.7) + 0.06 * sin(t * 16.1 + 4.2);

  let bL = aura.u_brazierLeft.xy;
  let bR = aura.u_brazierRight.xy;
  let dL = length(xz - bL);
  let dR = length(xz - bR);

  let poolL = exp(-dL * dL * 0.20) * flkL;
  let poolR = exp(-dR * dR * 0.20) * flkR;
  let reflL = vec2<f32>((xz.x - bL.x) * 1.35, (xz.y - (bL.y + 1.95)) * 0.58);
  let reflR = vec2<f32>((xz.x - bR.x) * 1.35, (xz.y - (bR.y + 1.95)) * 0.58);
  let streakL = exp(-dot(reflL, reflL) * 0.52) * flkL;
  let streakR = exp(-dot(reflR, reflR) * 0.52) * flkR;

  let veinWarp = icFbm(xz * 0.82);
  let vein = 1.0 - smoothstep(0.02, 0.16, abs(sin((xz.x * 1.35 + xz.y * 0.95 + veinWarp * 3.8) * 2.2)));
  let polish = 0.58 + 0.42 * icFbm(xz * 2.6 + vec2<f32>(3.1, 1.7));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let fresnel = a3dPow(max(1.0 - clamp(V.y, 0.0, 1.0), 0.0001), 2.4);

  let glowL = poolL * 0.72 + streakL * (0.45 + 0.55 * fresnel);
  let glowR = poolR * 0.72 + streakR * (0.45 + 0.55 * fresnel);
  let energy = (glowL + glowR) * (0.68 + 0.55 * polish + 0.72 * vein);

  let edgeUv = abs(vUv * 2.0 - vec2<f32>(1.0));
  let edgeFade = (1.0 - smoothstep(0.74, 0.99, edgeUv.x)) * (1.0 - smoothstep(0.74, 0.99, edgeUv.y));
  let goldCore = vec3<f32>(1.0, 0.76, 0.30);
  let emberDeep = vec3<f32>(0.92, 0.38, 0.08);
  let col = mix(emberDeep, goldCore, clamp(0.38 + vein * 0.45 + (streakL + streakR) * 0.38, 0.0, 1.0));
  let alpha = clamp(energy * edgeFade * aura.u_bounceIntensity, 0.0, 0.78);
  if (alpha < 0.004) { discard; }
  return vec4<f32>(col * alpha * 1.35, alpha);
}`);

const STAGE_BRAZIER_XZ: Readonly<Partial<Record<IronStage["id"], readonly [[number, number], [number, number]]>>> = {
  "crown-arena": [[-3.45, -1.65], [3.45, -1.65]],
  "colosseum-ruins": [[-2.75, -1.45], [2.75, -1.45]],
  "bangkok-dock": [[-3.05, -1.4], [3.05, -1.4]],
  "himalayan-monastery": [[-3.3, -1.5], [3.3, -1.5]]
};

export function brazierFloorBounceNode(stageId: IronStage["id"]): AuraSceneNode[] {
  const pair = STAGE_BRAZIER_XZ[stageId];
  if (!pair) return [];
  const mat = material.custom({
    glsl: { vertex: FLOOR_BOUNCE_VERTEX_GLSL, fragment: FLOOR_BOUNCE_FRAGMENT_GLSL },
    wgsl: { vertex: FLOOR_BOUNCE_VERTEX_WGSL, fragment: FLOOR_BOUNCE_FRAGMENT_WGSL },
    uniforms: {
      brazierLeft: { type: "vec3", value: [pair[0][0], pair[0][1], 0] },
      brazierRight: { type: "vec3", value: [pair[1][0], pair[1][1], 0] },
      bounceIntensity: { type: "f32", value: stageId === "crown-arena" ? 0.56 : 0.42 }
    },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "additive"
  });
  return [
    primitives
      .plane({ name: "colosseum brazier marble firelight bounce", material: mat, castShadow: false, receiveShadow: false })
      .position(0, 0.004, -0.4)
      .rotate(-Math.PI / 2, 0, 0)
      .scale([11.8, 6.4, 1])
      .runtime({ id: BRAZIER_BOUNCE_ID })
      .toJSON()
  ];
}

/* ========================================================================== */
/* 2. Wind-Rippling Crimson & Gold-Trimmed Arena Banners (Paired GLSL+WGSL)   */
/* ========================================================================== */

const BANNER_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vBannerWorld;
out vec3 vBannerNormal;
out vec2 vBannerUv;

void main() {
  vec3 pos = position;
  // uv.y: 1 = fixed top rod, 0 = fluttering lower swallowtail hem
  float hang = 1.0 - clamp(uv.y, 0.0, 1.0);
  float flutter = hang * hang;
  float waveA = sin(uTime * 3.2 - hang * 6.4 + pos.x * 2.1 + bannerPhase) * 0.14 * windAmp;
  float waveB = cos(uTime * 5.4 - hang * 11.2 + bannerPhase * 1.7) * 0.045 * windAmp;
  pos.z += (waveA + waveB) * flutter;
  pos.x += sin(uTime * 2.3 - hang * 4.5 + bannerPhase) * 0.05 * flutter * windAmp;

  vec3 n = normalize(normal + vec3(0.0, 0.0, 0.0) + vec3(waveB * 1.4, 0.0, 0.0));
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vBannerWorld = wp.xyz;
  vBannerNormal = normalize(normalMatrix * n);
  vBannerUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BANNER_FRAGMENT_GLSL = /* glsl */ `
in vec3 vBannerWorld;
in vec3 vBannerNormal;
in vec2 vBannerUv;
out vec4 outColor;

void main() {
  // Swallowtail V-notch cutout at bottom edge (vBannerUv.y < 0.18)
  float xCenter = abs(vBannerUv.x - 0.5) * 2.0;
  float notchLine = (1.0 - xCenter) * 0.18;
  if (vBannerUv.y < notchLine) discard;

  vec3 N = normalize(gl_FrontFacing ? vBannerNormal : -vBannerNormal);
  vec3 V = normalize(cameraPosition - vBannerWorld);
  vec3 keyL = normalize(vec3(-0.35, 0.72, 0.60));
  float ndl = clamp(dot(N, keyL) * 0.55 + 0.45, 0.0, 1.0);
  float sheen = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.2);

  // Deep royal crimson velvet + woven gold border & central heraldic stripe
  float borderX = smoothstep(0.82, 0.89, xCenter);
  float innerTrim = smoothstep(0.73, 0.76, xCenter) * (1.0 - smoothstep(0.76, 0.79, xCenter));
  float crestBand = (1.0 - smoothstep(0.04, 0.11, abs(vBannerUv.y - 0.62))) * (1.0 - smoothstep(0.28, 0.36, xCenter));
  float goldMask = clamp(borderX * 0.92 + innerTrim * 0.85 + crestBand * 0.88, 0.0, 1.0);
  float weave = 0.92 + 0.08 * sin(vBannerUv.x * 72.0) * sin(vBannerUv.y * 120.0);

  vec3 crimson = vec3(0.42, 0.028, 0.036) * weave;
  vec3 gold = vec3(0.88, 0.64, 0.18) * weave;
  vec3 albedo = mix(crimson, gold, goldMask);

  // Subtle flickering golden brazier firelight rim along the lower banner folds
  float flk = 0.82 + 0.18 * sin(uTime * 8.1 + bannerPhase);
  float lowerWarmth = (1.0 - smoothstep(0.0, 0.68, vBannerUv.y)) * flk;
  vec3 lit = albedo * (0.28 + 0.88 * ndl)
    + mix(vec3(0.62, 0.12, 0.10), vec3(1.0, 0.82, 0.38), goldMask) * sheen * 0.34
    + vec3(0.98, 0.56, 0.14) * lowerWarmth * (0.14 + 0.28 * sheen);
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const BANNER_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BannerVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vBannerWorld: vec3<f32>,
  @location(1) vBannerNormal: vec3<f32>,
  @location(2) vBannerUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> BannerVertexOut {
  var pos = a_position;
  let hang = 1.0 - clamp(a_uv.y, 0.0, 1.0);
  let flutter = hang * hang;
  let t = aura.u_time;
  let waveA = sin(t * 3.2 - hang * 6.4 + pos.x * 2.1 + aura.u_bannerPhase) * 0.14 * aura.u_windAmp;
  let waveB = cos(t * 5.4 - hang * 11.2 + aura.u_bannerPhase * 1.7) * 0.045 * aura.u_windAmp;
  pos = vec3<f32>(
    pos.x + sin(t * 2.3 - hang * 4.5 + aura.u_bannerPhase) * 0.05 * flutter * aura.u_windAmp,
    pos.y,
    pos.z + (waveA + waveB) * flutter
  );
  let n = normalize(a_normal + vec3<f32>(waveB * 1.4, 0.0, 0.0));
  let wp = aura.u_modelMatrix * vec4<f32>(pos, 1.0);
  var out: BannerVertexOut;
  out.vBannerWorld = wp.xyz;
  out.vBannerNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, n));
  out.vBannerUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`);

const BANNER_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) vBannerWorld: vec3<f32>,
  @location(1) vBannerNormal: vec3<f32>,
  @location(2) vBannerUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let xCenter = abs(vBannerUv.x - 0.5) * 2.0;
  let notchLine = (1.0 - xCenter) * 0.18;
  if (vBannerUv.y < notchLine) { discard; }

  let N = a3dSafeNormalize3(select(-vBannerNormal, vBannerNormal, frontFacing), vec3<f32>(0.0, 0.0, 1.0));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vBannerWorld, vec3<f32>(0.0, 0.0, 1.0));
  let keyL = normalize(vec3<f32>(-0.35, 0.72, 0.60));
  let ndl = clamp(dot(N, keyL) * 0.55 + 0.45, 0.0, 1.0);
  let sheen = a3dPow(max(1.0 - abs(dot(N, V)), 0.0001), 2.2);

  let borderX = smoothstep(0.82, 0.89, xCenter);
  let innerTrim = smoothstep(0.73, 0.76, xCenter) * (1.0 - smoothstep(0.76, 0.79, xCenter));
  let crestBand = (1.0 - smoothstep(0.04, 0.11, abs(vBannerUv.y - 0.62))) * (1.0 - smoothstep(0.28, 0.36, xCenter));
  let goldMask = clamp(borderX * 0.92 + innerTrim * 0.85 + crestBand * 0.88, 0.0, 1.0);
  let weave = 0.92 + 0.08 * sin(vBannerUv.x * 72.0) * sin(vBannerUv.y * 120.0);

  let crimson = vec3<f32>(0.42, 0.028, 0.036) * weave;
  let gold = vec3<f32>(0.88, 0.64, 0.18) * weave;
  let albedo = mix(crimson, gold, goldMask);

  let flk = 0.82 + 0.18 * sin(aura.u_time * 8.1 + aura.u_bannerPhase);
  let lowerWarmth = (1.0 - smoothstep(0.0, 0.68, vBannerUv.y)) * flk;
  let lit = albedo * (0.28 + 0.88 * ndl)
    + mix(vec3<f32>(0.62, 0.12, 0.10), vec3<f32>(1.0, 0.82, 0.38), goldMask) * sheen * 0.34
    + vec3<f32>(0.98, 0.56, 0.14) * lowerWarmth * (0.14 + 0.28 * sheen);
  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`);

function buildBannerClothGeometry(width: number, height: number, segsX = 10, segsY = 18) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let y = 0; y <= segsY; y += 1) {
    const v = y / segsY;
    const py = (v - 0.5) * height;
    for (let x = 0; x <= segsX; x += 1) {
      const u = x / segsX;
      const px = (u - 0.5) * width;
      positions.push(px, py, 0);
      normals.push(0, 0, 1);
      uvs.push(u, v);
    }
  }
  const stride = segsX + 1;
  for (let y = 0; y < segsY; y += 1) {
    for (let x = 0; x < segsX; x += 1) {
      const a = y * stride + x;
      indices.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
    }
  }
  return geometry.define({ positions, normals, uvs, indices });
}

function createCrimsonBannerMaterial(phase: number, reducedMotion: boolean): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: BANNER_VERTEX_GLSL, fragment: BANNER_FRAGMENT_GLSL },
    wgsl: { vertex: BANNER_VERTEX_WGSL, fragment: BANNER_FRAGMENT_WGSL },
    uniforms: {
      bannerPhase: { type: "f32", value: phase },
      windAmp: { type: "f32", value: reducedMotion ? 0.18 : 1.0 }
    },
    side: "double",
    fog: false
  });
}

/** Wind-rippling crimson & gold-trimmed colosseum banners framed clearly behind the dragon pillars. */
export function crimsonArenaBannerNodes(stageId: IronStage["id"], reducedMotion: boolean): AuraSceneNode[] {
  if (stageId !== "crown-arena" && stageId !== "colosseum-ruins") return [];
  const clothGeo = buildBannerClothGeometry(0.92, 2.25);
  const placements: readonly { readonly id: (typeof CRIMSON_BANNER_IDS)[number]; readonly pos: [number, number, number]; readonly yaw: number; readonly phase: number }[] =
    stageId === "crown-arena"
      ? [
          { id: CRIMSON_BANNER_IDS[0], pos: [-3.95, 2.68, -2.65], yaw: 0.24, phase: 0.4 },
          { id: CRIMSON_BANNER_IDS[1], pos: [3.95, 2.68, -2.65], yaw: -0.24, phase: 2.3 }
        ]
      : [
          { id: CRIMSON_BANNER_IDS[0], pos: [-4.2, 2.75, -2.85], yaw: 0.2, phase: 0.7 },
          { id: CRIMSON_BANNER_IDS[1], pos: [4.2, 2.75, -2.85], yaw: -0.2, phase: 2.9 }
        ];
  return placements.map((b) =>
    geometry
      .custom(clothGeo, {
        name: b.id,
        material: createCrimsonBannerMaterial(b.phase, reducedMotion),
        castShadow: false,
        receiveShadow: true
      })
      .position(b.pos[0], b.pos[1], b.pos[2])
      .rotate(0, b.yaw, 0)
      .runtime({ id: b.id })
      .toJSON()
  );
}

/* ========================================================================== */
/* 3. Crisp Steel Parry Shockwave Ring (Paired GLSL + WGSL)                   */
/* ========================================================================== */

const SHOCKWAVE_VERTEX_GLSL = /* glsl */ `
out vec2 vSwUv;
void main() {
  vSwUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const SHOCKWAVE_FRAGMENT_GLSL = /* glsl */ `
in vec2 vSwUv;
out vec4 outColor;

void main() {
  vec2 p = vSwUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float prog = clamp(shockProgress, 0.0, 1.0);
  float outerRad = 0.14 + prog * 0.78;
  float innerRad = max(0.04, outerRad - 0.18 * (1.0 - prog * 0.55));
  float mainRing = smoothstep(0.065, 0.0, abs(r - outerRad));
  float echoRing = smoothstep(0.045, 0.0, abs(r - innerRad)) * 0.65;
  float rays = pow(max(abs(sin(ang * 10.0 + prog * 3.0)), 0.0001), 6.0) * smoothstep(0.08, outerRad, r) * (1.0 - smoothstep(outerRad, outerRad + 0.16, r));
  float fade = (1.0 - smoothstep(0.55, 1.0, prog)) * (1.0 - smoothstep(0.88, 1.0, r));
  vec3 col = mix(shockColor, vec3(1.0, 0.99, 0.95), clamp(mainRing * 0.8 + rays * 0.5, 0.0, 1.0)) * (1.75 + mainRing * 1.1);
  float alpha = clamp((mainRing + echoRing + rays * 0.75) * fade, 0.0, 0.96);
  if (alpha < 0.01) discard;
  outColor = vec4(col, alpha);
}`;

const SHOCKWAVE_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SwOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vSwUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SwOut {
  var out: SwOut;
  out.vSwUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(a_position, 1.0));
  return out;
}`);

const SHOCKWAVE_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vSwUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let p = vSwUv * 2.0 - vec2<f32>(1.0);
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let prog = clamp(aura.u_shockProgress, 0.0, 1.0);
  let outerRad = 0.14 + prog * 0.78;
  let innerRad = max(0.04, outerRad - 0.18 * (1.0 - prog * 0.55));
  let mainRing = 1.0 - smoothstep(0.0, 0.065, abs(r - outerRad));
  let echoRing = (1.0 - smoothstep(0.0, 0.045, abs(r - innerRad))) * 0.65;
  let rays = a3dPow(max(abs(sin(ang * 10.0 + prog * 3.0)), 0.0001), 6.0) * smoothstep(0.08, max(0.09, outerRad), r) * (1.0 - smoothstep(outerRad, outerRad + 0.16, r));
  let fade = (1.0 - smoothstep(0.55, 1.0, prog)) * (1.0 - smoothstep(0.88, 1.0, r));
  let col = mix(aura.u_shockColor, vec3<f32>(1.0, 0.99, 0.95), clamp(mainRing * 0.8 + rays * 0.5, 0.0, 1.0)) * (1.75 + mainRing * 1.1);
  let alpha = clamp((mainRing + echoRing + rays * 0.75) * fade, 0.0, 0.96);
  if (alpha < 0.01) { discard; }
  return vec4<f32>(col, alpha);
}`);

export function steelParryShockwaveNode(): AuraSceneNode {
  const mat = material.custom({
    glsl: { vertex: SHOCKWAVE_VERTEX_GLSL, fragment: SHOCKWAVE_FRAGMENT_GLSL },
    wgsl: { vertex: SHOCKWAVE_VERTEX_WGSL, fragment: SHOCKWAVE_FRAGMENT_WGSL },
    uniforms: {
      shockProgress: { type: "f32", value: 1 },
      shockColor: { type: "color3", value: [0.68, 0.92, 1.0] }
    },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "additive"
  });
  return primitives
    .plane({ name: "steel parry shockwave ring", material: mat, castShadow: false, receiveShadow: false })
    .position(0, -40, 0)
    .scale([1.85, 1.85, 1])
    .runtime({ id: PARRY_SHOCKWAVE_ID })
    .toJSON();
}

/* ========================================================================== */
/* 4. Directional 3D Blade-Clash Spark Streaks Pool                           */
/* ========================================================================== */

const CLASH_SPARK_MAT = material.emissive({
  name: "steel blade clash spark",
  color: "#fff5d6",
  emissive: "#ffbe4f",
  emissiveIntensity: 3.2
});

export function bladeClashSparkNodes(): AuraSceneNode[] {
  return Array.from({ length: CLASH_SPARK_COUNT }, (_, i) =>
    primitives
      .box({ name: clashSparkId(i), material: CLASH_SPARK_MAT, castShadow: false, receiveShadow: false })
      .position(0, -40, 0)
      .scale([0.22, 0.018, 0.018])
      .runtime({ id: clashSparkId(i) })
      .toJSON()
  );
}

interface SparkSlot {
  readonly id: string;
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  len: number;
}

/** Deterministic directional blade-clash & parry spark burst pool (zero allocation per frame). */
export class BladeClashSparkPool {
  private readonly slots: SparkSlot[];
  private cursor = 0;
  private rngState = 0x1c4799;

  constructor(
    private readonly resolve: (id: string) => AuraRuntimeNodeHandle | undefined,
    private readonly reducedMotion: boolean
  ) {
    this.slots = Array.from({ length: CLASH_SPARK_COUNT }, (_, i) => ({
      id: clashSparkId(i),
      active: false,
      age: 0,
      life: 0.35,
      x: 0,
      y: -40,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      len: 0.22
    }));
  }

  private rand(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  spawn(at: readonly number[], dirX: number, count: number, speedScale = 1): void {
    const n = this.reducedMotion ? Math.max(2, Math.round(count * 0.45)) : count;
    for (let i = 0; i < n; i += 1) {
      const slot = this.slots[this.cursor++ % this.slots.length]!;
      const fanAngle = (this.rand() - 0.5) * 1.45;
      const elev = (this.rand() - 0.22) * 1.25;
      const spd = (3.4 + this.rand() * 5.2) * speedScale;
      const sx = dirX === 0 ? Math.cos(this.rand() * Math.PI * 2) : dirX * Math.cos(fanAngle);
      const sz = dirX === 0 ? Math.sin(this.rand() * Math.PI * 2) : Math.sin(fanAngle) * 0.65;
      slot.active = true;
      slot.age = 0;
      slot.life = 0.26 + this.rand() * 0.32;
      slot.x = (at[0] ?? 0) + (this.rand() - 0.5) * 0.14;
      slot.y = Math.max(0.25, (at[1] ?? 1.05) + (this.rand() - 0.5) * 0.18);
      slot.z = (at[2] ?? 0.12) + (this.rand() - 0.5) * 0.14;
      slot.vx = sx * spd;
      slot.vy = 1.6 + elev * spd * 0.72;
      slot.vz = sz * spd;
      slot.len = (0.18 + this.rand() * 0.26) * Math.min(1.4, speedScale);
    }
  }

  step(dt: number): void {
    for (const s of this.slots) {
      if (!s.active) continue;
      s.age += dt;
      const h = this.resolve(s.id);
      if (s.age >= s.life) {
        s.active = false;
        h?.setPosition(0, -40, 0);
        continue;
      }
      s.vy -= 12.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < 0.03) {
        s.y = 0.03;
        s.vy = Math.abs(s.vy) * 0.42;
        s.vx *= 0.78;
        s.vz *= 0.78;
      }
      const speed = Math.hypot(s.vx, s.vy, s.vz) || 1;
      const yaw = -Math.atan2(s.vz, s.vx);
      const pitch = Math.atan2(s.vy, Math.hypot(s.vx, s.vz) || 0.01);
      const fade = 1 - s.age / s.life;
      const stretch = s.len * (0.55 + Math.min(1.2, speed * 0.16)) * fade;
      h?.setPosition(s.x, s.y, s.z)
        .setRotation(0, yaw, pitch)
        .setScale([Math.max(0.03, stretch), 0.018 * (0.4 + 0.6 * fade), 0.018 * (0.4 + 0.6 * fade)]);
    }
  }

  clear(): void {
    for (const s of this.slots) {
      s.active = false;
      this.resolve(s.id)?.setPosition(0, -40, 0);
    }
  }
}
