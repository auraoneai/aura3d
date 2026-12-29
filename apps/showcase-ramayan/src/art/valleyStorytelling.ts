/**
 * Ramayan 6.4.2 Flagship Environmental Storytelling & VFX Primitives:
 * 1. Volumetric backlit river-headwaters waterfall (dual-curtain animated GLSL + WGSL white-water cascade,
 *    boiling plunge-pool ripples, sunlit mist spray plume, and carved sandstone framing cheeks).
 * 2. Ancient Deccan weathered terracotta-sandstone viaduct arches & ridge ruin silhouettes (1 batched draw).
 * 3. Mossy riverside boulders framing the winding riverbanks, stone ford approaches, and waterfall pool (1 instanced draw).
 * 4. Living world atmosphere: GPU-animated drifting golden meadow fireflies/pollen motes + soaring highland bird flock.
 * 5. Sleek hollow radiant filigree ring + directional spark-ray burst VFX (kills the opaque orange oval blob!).
 */
import {
  effects,
  geometry,
  instances,
  material,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import {
  archwayVoussoirSlots,
  bakeMeshCavityAO,
  bevelBoxMesh,
  icosphereFacetMesh,
  latheMesh,
  mergeRawMeshes,
  paintMeshColors,
  stratifiedCliffMesh,
  transformMesh,
  tubeSweepMesh,
  type RawMesh
} from "@aura3d/engine/sculpt";
import { assets } from "../aura-assets";
import {
  VALLEY_WATER_Y,
  valleyHeight,
  valleyRiverCenterX,
  valleyRiverHalfWidth
} from "../terrain";
import { MAT_MOSS_ROCK, MAT_SANDSTONE } from "./proceduralModels";
import { VALLEY_SUN_DIR } from "./wave3Nature";

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// ---------------------------------------------------------------------------
// 1. Volumetric Backlit River-Headwaters Waterfall (Paired GLSL + WGSL)
// ---------------------------------------------------------------------------

const WATERFALL_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vWfWorld;
out vec3 vWfNormal;
out vec2 vWfUv;
out float vWfLayer;

void main() {
  vec3 localPos = position;
  float layer = a_color.r * 2.0;
  float speed = max(wfParams.x, 0.25);

  if (layer < 1.5) {
    float drop = 1.0 - uv.y;
    float cSpeed = speed * (layer > 0.5 ? 1.32 : 0.96);
    float billow = sin(uv.y * 13.0 + uTime * cSpeed * 5.2 + uv.x * 8.5)
                 + 0.45 * cos(uv.y * 22.0 + uTime * cSpeed * 7.6 - uv.x * 12.0);
    float amp = (0.06 + 0.055 * layer) * smoothstep(0.0, 0.28, drop);
    localPos += normal * (billow * amp);
  } else {
    float r = length((uv - 0.5) * 2.0);
    float boil = sin(r * 16.0 - uTime * speed * 6.0) * 0.06 * max(0.0, 1.0 - r);
    localPos.y += boil;
  }

  vec4 wp = modelMatrix * vec4(localPos, 1.0);
  vWfWorld = wp.xyz;
  vWfNormal = normalize(normalMatrix * normal);
  vWfUv = uv;
  vWfLayer = layer;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const WATERFALL_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWfWorld;
in vec3 vWfNormal;
in vec2 vWfUv;
in float vWfLayer;
out vec4 outColor;

float wfHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float wfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), u.x),
    mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float wfFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * wfNoise(p);
    p = p * 2.06 + vec2(5.7, 3.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? vWfNormal : -vWfNormal);
  vec3 V = normalize(cameraPosition - vWfWorld);
  vec3 L = normalize(sunDir);
  float speed = max(wfParams.x, 0.25);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
  float ndl = max(dot(N, L), 0.0);
  // Real volumetric golden backlighting (sun shines from behind the northern canyon cliff!)
  float backScatter = pow(max(dot(-L, V), 0.0), 2.8) * 0.85 + 0.18;

  vec3 col;
  float alpha;
  if (vWfLayer >= 1.5) {
    vec2 centered = (vWfUv - 0.5) * 2.0;
    float r = length(centered);
    if (r > 1.0) discard;
    float ang = atan(centered.y, centered.x);
    float ringWave = 0.5 + 0.5 * sin(r * 16.0 - uTime * speed * 5.0 + wfNoise(centered * 4.2) * 3.2);
    float bubbles = wfFbm(vec2(ang * 2.4, r * 6.5 - uTime * speed * 2.1));
    float coreBoil = (1.0 - smoothstep(0.14, 0.90, r)) * (0.58 + 0.42 * bubbles);
    float ringFoam = smoothstep(0.42, 0.84, ringWave * bubbles) * (1.0 - smoothstep(0.52, 1.0, r));
    float foamMask = clamp(coreBoil + ringFoam * 0.9, 0.0, 1.0);
    col = mix(waterColor, foamColor, foamMask);
    col = col * (skyColor * 0.52 + sunColor * (0.58 + 0.52 * ndl)) + sunColor * vec3(0.45, 0.38, 0.22) * backScatter * foamMask;
    alpha = clamp(foamMask * (1.0 - smoothstep(0.66, 1.0, r)), 0.0, 0.94);
    if (alpha < 0.02) discard;
  } else {
    float isOuter = step(0.5, vWfLayer);
    float drop = 1.0 - vWfUv.y;
    float accel = mix(0.85, 1.42, sqrt(clamp(drop, 0.0, 1.0)));
    float scroll = uTime * speed * mix(1.05, 1.45, isOuter);

    vec2 uvA = vec2(vWfUv.x * mix(7.2, 10.5, isOuter), vWfUv.y * 2.4 + scroll * accel);
    vec2 uvB = vec2(vWfUv.x * 15.5 + 2.9, vWfUv.y * 4.0 + scroll * 1.62);
    float sA = wfFbm(uvA);
    float sB = wfFbm(uvB + vec2(sA * 0.65, 0.0));
    float streaks = sA * 0.58 + sB * 0.42;

    float crestFoam = smoothstep(0.84, 0.99, vWfUv.y) * (0.65 + 0.35 * sB);
    float plungeFoam = (1.0 - smoothstep(0.0, 0.32, vWfUv.y)) * (0.68 + 0.32 * sA);
    float edgeFeather = smoothstep(0.0, 0.14, vWfUv.x) * (1.0 - smoothstep(0.86, 1.0, vWfUv.x));
    float foamAmt = clamp(smoothstep(mix(0.44, 0.36, isOuter), 0.78, streaks) + crestFoam * 0.78 + plungeFoam * 0.92, 0.0, 1.0);

    vec3 baseWater = mix(waterColor * 0.75, waterColor * 1.25, sA);
    col = mix(baseWater, foamColor, foamAmt);
    vec3 H = normalize(L + V);
    float glint = pow(max(dot(N, H), 0.0), 42.0) * (0.45 + 0.55 * crestFoam);
    vec3 mistGold = sunColor * vec3(1.12, 0.92, 0.58) * backScatter * (0.28 + 0.42 * isOuter + 0.35 * plungeFoam);
    col = col * (skyColor * 0.48 + sunColor * (0.46 + 0.54 * ndl)) + mistGold + sunColor * glint + skyColor * fresnel * 0.32;

    float baseAlpha = mix(0.88, 0.56, isOuter);
    alpha = clamp((baseAlpha * (0.56 + 0.44 * streaks) + foamAmt * 0.40) * edgeFeather, 0.0, 0.96);
    if (alpha < 0.02) discard;
  }

  float dist = length(cameraPosition - vWfWorld);
  float fogT = clamp((dist - 58.0) / 185.0, 0.0, 0.32);
  col = mix(col, fogColor, fogT);
  outColor = vec4(max(col, vec3(0.0)), alpha);
}`;

const WATERFALL_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct WfVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) layer: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(4) a_color: vec4<f32>
) -> WfVertexOut {
  var localPos = a_position;
  let layer = a_color.r * 2.0;
  let speed = max(aura.u_wfParams.x, 0.25);

  if (layer < 1.5) {
    let drop = 1.0 - a_uv.y;
    let cSpeed = speed * select(0.96, 1.32, layer > 0.5);
    let billow = sin(a_uv.y * 13.0 + aura.u_time * cSpeed * 5.2 + a_uv.x * 8.5)
               + 0.45 * cos(a_uv.y * 22.0 + aura.u_time * cSpeed * 7.6 - a_uv.x * 12.0);
    let amp = (0.06 + 0.055 * layer) * smoothstep(0.0, 0.28, drop);
    localPos = localPos + a_normal * (billow * amp);
  } else {
    let r = length((a_uv - vec2<f32>(0.5)) * 2.0);
    let boil = sin(r * 16.0 - aura.u_time * speed * 6.0) * 0.06 * max(0.0, 1.0 - r);
    localPos = vec3<f32>(localPos.x, localPos.y + boil, localPos.z);
  }

  let wp = aura.u_modelMatrix * vec4<f32>(localPos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: WfVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.layer = layer;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const WATERFALL_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn wfHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn wfNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(wfHash(i), wfHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(wfHash(i + vec2<f32>(0.0, 1.0)), wfHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn wfFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * wfNoise(p);
    p = p * 2.06 + vec2<f32>(5.7, 3.3);
    a = a * 0.5;
  }
  return v;
}

@fragment
fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) world: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) layer: f32
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vNormal, vNormal, frontFacing));
  let V = normalize(aura.u_cameraPosition - world);
  let L = normalize(aura.u_sunDir);
  let speed = max(aura.u_wfParams.x, 0.25);
  let fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 3.6);
  let ndl = max(dot(N, L), 0.0);
  let backScatter = pow(max(dot(-L, V), 0.0), 2.8) * 0.85 + 0.18;

  var col = vec3<f32>(0.0);
  var alpha: f32 = 0.0;
  if (layer >= 1.5) {
    let centered = (uv - vec2<f32>(0.5)) * 2.0;
    let r = length(centered);
    if (r > 1.0) { discard; }
    let ang = atan2(centered.y, centered.x);
    let ringWave = 0.5 + 0.5 * sin(r * 16.0 - aura.u_time * speed * 5.0 + wfNoise(centered * 4.2) * 3.2);
    let bubbles = wfFbm(vec2<f32>(ang * 2.4, r * 6.5 - aura.u_time * speed * 2.1));
    let coreBoil = (1.0 - smoothstep(0.14, 0.90, r)) * (0.58 + 0.42 * bubbles);
    let ringFoam = smoothstep(0.42, 0.84, ringWave * bubbles) * (1.0 - smoothstep(0.52, 1.0, r));
    let foamMask = clamp(coreBoil + ringFoam * 0.9, 0.0, 1.0);
    col = mix(aura.u_waterColor, aura.u_foamColor, foamMask);
    col = col * (aura.u_skyColor * 0.52 + aura.u_sunColor * (0.58 + 0.52 * ndl)) + aura.u_sunColor * vec3<f32>(0.45, 0.38, 0.22) * backScatter * foamMask;
    alpha = clamp(foamMask * (1.0 - smoothstep(0.66, 1.0, r)), 0.0, 0.94);
    if (alpha < 0.02) { discard; }
  } else {
    let isOuter = step(0.5, layer);
    let drop = 1.0 - uv.y;
    let accel = mix(0.85, 1.42, sqrt(clamp(drop, 0.0, 1.0)));
    let scroll = aura.u_time * speed * mix(1.05, 1.45, isOuter);

    let uvA = vec2<f32>(uv.x * mix(7.2, 10.5, isOuter), uv.y * 2.4 + scroll * accel);
    let uvB = vec2<f32>(uv.x * 15.5 + 2.9, uv.y * 4.0 + scroll * 1.62);
    let sA = wfFbm(uvA);
    let sB = wfFbm(uvB + vec2<f32>(sA * 0.65, 0.0));
    let streaks = sA * 0.58 + sB * 0.42;

    let crestFoam = smoothstep(0.84, 0.99, uv.y) * (0.65 + 0.35 * sB);
    let plungeFoam = (1.0 - smoothstep(0.0, 0.32, uv.y)) * (0.68 + 0.32 * sA);
    let edgeFeather = smoothstep(0.0, 0.14, uv.x) * (1.0 - smoothstep(0.86, 1.0, uv.x));
    let foamAmt = clamp(smoothstep(mix(0.44, 0.36, isOuter), 0.78, streaks) + crestFoam * 0.78 + plungeFoam * 0.92, 0.0, 1.0);

    let baseWater = mix(aura.u_waterColor * 0.75, aura.u_waterColor * 1.25, sA);
    col = mix(baseWater, aura.u_foamColor, foamAmt);
    let H = normalize(L + V);
    let glint = pow(max(dot(N, H), 0.0), 42.0) * (0.45 + 0.55 * crestFoam);
    let mistGold = aura.u_sunColor * vec3<f32>(1.12, 0.92, 0.58) * backScatter * (0.28 + 0.42 * isOuter + 0.35 * plungeFoam);
    col = col * (aura.u_skyColor * 0.48 + aura.u_sunColor * (0.46 + 0.54 * ndl)) + mistGold + aura.u_sunColor * glint + aura.u_skyColor * fresnel * 0.32;

    let baseAlpha = mix(0.88, 0.56, isOuter);
    alpha = clamp((baseAlpha * (0.56 + 0.44 * streaks) + foamAmt * 0.40) * edgeFeather, 0.0, 0.96);
    if (alpha < 0.02) { discard; }
  }

  let dist = length(aura.u_cameraPosition - world);
  let fogT = clamp((dist - 58.0) / 185.0, 0.0, 0.32);
  col = mix(col, aura.u_fogColor, fogT);
  return vec4<f32>(max(col, vec3<f32>(0.0)), alpha);
}`;

function buildValleyWaterfallGeometry(width = 8.4, height = 13.5, segX = 18, segY = 22): AuraCustomGeometrySpec {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];

  const pushVert = (px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number, layer: number): number => {
    const l = Math.hypot(nx, ny, nz) || 1;
    const id = pos.length / 3;
    pos.push(px, py, pz);
    norm.push(nx / l, ny / l, nz / l);
    uv.push(u, v);
    cols.push(layer * 0.5, 0, 0, 1);
    return id;
  };

  for (let curtain = 0; curtain < 2; curtain++) {
    const baseVertex = pos.length / 3;
    const zOffset = curtain === 0 ? 0.0 : 0.38;
    const wScale = curtain === 0 ? 0.94 : 1.08;
    const throwDist = 3.2 + zOffset;

    for (let iy = 0; iy <= segY; iy++) {
      const v = iy / segY;
      const drop = 1 - v;
      const zCurve = Math.sqrt(Math.max(drop, 0)) * throwDist;
      const y = v * height;
      const ny = v > 0.80 ? (v - 0.80) / 0.20 : 0.14;
      const nz = 1.0 - ny * 0.42;
      const spread = 1 + 0.16 * drop * (curtain === 1 ? 1.35 : 0.82);

      for (let ix = 0; ix <= segX; ix++) {
        const u = ix / segX;
        const x = (u - 0.5) * width * wScale * spread;
        const archZ = zCurve + Math.cos((u - 0.5) * Math.PI) * (0.28 + 0.16 * curtain);
        pushVert(x, y, archZ, (u - 0.5) * 0.28, ny, nz, u, v, curtain);
      }
    }
    const stride = segX + 1;
    for (let iy = 0; iy < segY; iy++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = baseVertex + iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
  }

  // Layer 2: Horizontal plunge-pool concentric boiling foam disc at base
  const poolCenterZ = 3.45;
  const poolRadius = 6.2;
  const ringSegs = 28;
  const centerId = pushVert(0, 0.08, poolCenterZ, 0, 1, 0, 0.5, 0.5, 2);
  const ringStart = pos.length / 3;
  for (let r = 0; r <= ringSegs; r++) {
    const a = (r / ringSegs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pushVert(ca * poolRadius, 0.06, poolCenterZ + sa * poolRadius * 0.78, 0, 1, 0, 0.5 + ca * 0.5, 0.5 + sa * 0.5, 2);
  }
  for (let r = 0; r < ringSegs; r++) {
    idx.push(centerId, ringStart + r, ringStart + r + 1);
  }

  return geometry.define({
    positions: Float32Array.from(pos),
    normals: Float32Array.from(norm),
    uvs: Float32Array.from(uv),
    colors: Float32Array.from(cols),
    indices: Uint32Array.from(idx)
  });
}

function buildValleyWaterfallMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: WATERFALL_VERTEX_GLSL, fragment: WATERFALL_FRAGMENT_GLSL },
    wgsl: { vertex: WATERFALL_VERTEX_WGSL, fragment: WATERFALL_FRAGMENT_WGSL },
    uniforms: {
      wfParams: { type: "vec4", value: [1.35, 8.4, 13.5, 1.0] },
      waterColor: { type: "color3", value: [0.06, 0.42, 0.56] },
      foamColor: { type: "color3", value: [0.96, 0.99, 1.0] },
      sunDir: { type: "vec3", value: [...VALLEY_SUN_DIR] },
      sunColor: { type: "color3", value: [1.22, 0.98, 0.68] },
      skyColor: { type: "color3", value: [0.42, 0.68, 1.04] },
      fogColor: { type: "color3", value: [0.35, 0.52, 0.78] }
    },
    transparent: true,
    depthWrite: false,
    side: "double",
    fog: false
  });
}

// ---------------------------------------------------------------------------
// 2. Ancient Deccan Stone Viaduct Arches & Ridge Ruin Silhouettes (1 Draw)
// ---------------------------------------------------------------------------

function buildDeccanArchBay(
  span: number,
  pierHeight: number,
  depth: number,
  ruinedTop: boolean,
  seed: number
): RawMesh[] {
  const parts: RawMesh[] = [];
  const halfSpan = span * 0.5;
  const pierW = Math.max(0.95, span * 0.24);
  const archR = Math.max(1.1, halfSpan - pierW * 0.5);

  const paintStone = (m: RawMesh, hex: string) => bakeMeshCavityAO(paintMeshColors(m, hex), 0.34);

  // Twin stepped sandstone temple piers with plinths and carved capitals
  for (const side of [-1, 1] as const) {
    const px = side * halfSpan;
    parts.push(
      paintStone(transformMesh(bevelBoxMesh(pierW * 1.42, 0.9, depth * 1.32, 0.08), { pos: [px, 0.45, 0] }), "#9d5d43"),
      paintStone(transformMesh(bevelBoxMesh(pierW, pierHeight, depth, 0.08), { pos: [px, 0.8 + pierHeight * 0.5, 0] }), "#ba7452"),
      paintStone(transformMesh(bevelBoxMesh(pierW * 1.28, 0.48, depth * 1.22, 0.06), { pos: [px, 0.8 + pierHeight + 0.16, 0] }), "#cd8a62")
    );
  }

  // Authentic segmented sandstone voussoir arch ring spanning between capitals
  const archY = 0.8 + pierHeight + 0.12;
  const voussoirs = archwayVoussoirSlots({
    radius: archR,
    thickness: 0.72,
    depth: depth * 0.94,
    voussoirs: 9,
    stoneMatA: 0,
    stoneMatB: 1,
    keystoneMat: 2
  });
  for (let i = 0; i < voussoirs.length; i++) {
    const slot = voussoirs[i]!;
    const hex = slot.materialIndex === 2 ? "#d89c6f" : slot.materialIndex === 0 ? "#b87150" : "#a35e44";
    parts.push(paintStone(transformMesh(slot.mesh, { pos: [0, archY, 0] }), hex));
  }

  // Spandrel wall infill + weathered broken cornice parapet blocks
  const crownY = archY + archR + 0.72;
  if (!ruinedTop) {
    parts.push(
      paintStone(transformMesh(bevelBoxMesh(span + pierW * 1.1, 0.65, depth * 1.16, 0.07), { pos: [0, crownY + 0.24, 0] }), "#c9865e")
    );
  } else {
    // Asymmetric ancient broken entablature fragments for dramatic silhouette
    const leftLen = span * (0.34 + hashDet(seed + 1) * 0.18);
    const rightLen = span * (0.28 + hashDet(seed + 2) * 0.16);
    parts.push(
      paintStone(transformMesh(bevelBoxMesh(leftLen, 0.58, depth * 1.08, 0.07), { pos: [-halfSpan + leftLen * 0.32, crownY + 0.18, 0] }), "#bf7954"),
      paintStone(transformMesh(bevelBoxMesh(rightLen, 0.52, depth * 1.05, 0.07), { pos: [halfSpan - rightLen * 0.34, crownY + 0.14, 0] }), "#b16a49")
    );
  }

  return parts;
}

function buildBrokenPillar(height: number, radius: number, lean: number): RawMesh[] {
  const paintStone = (m: RawMesh, hex: string) => bakeMeshCavityAO(paintMeshColors(m, hex), 0.34);
  return [
    paintStone(transformMesh(bevelBoxMesh(radius * 2.8, 0.85, radius * 2.8, 0.08), { pos: [0, 0.42, 0] }), "#9c5b42"),
    paintStone(
      transformMesh(
        latheMesh(
          [
            [radius * 1.12, 0.75],
            [radius * 0.96, height * 0.35],
            [radius * 0.88, height * 0.82],
            [radius * 1.08, height * 0.94],
            [radius * 0.74, height]
          ],
          8
        ),
        { rot: [lean * 0.5, 0, lean] }
      ),
      "#c47d58"
    )
  ];
}

function buildValleyViaductRuinsSpec(wfX: number, wfZ: number): AuraCustomGeometrySpec {
  const meshes: RawMesh[] = [];

  // A. Hero Northern Ridge 4-bay Ancient Deccan Viaduct Colonnade (visible on upper horizon above clearing!)
  const viaductStartX = -25;
  const viaductZ = 54.5;
  const baySpan = 5.4;
  for (let b = 0; b < 4; b++) {
    const bx = viaductStartX + b * baySpan;
    const bz = viaductZ - Math.abs(b - 1.5) * 0.9;
    const by = valleyHeight(bx, bz) - 1.6;
    const bayParts = buildDeccanArchBay(baySpan, 4.6, 1.8, b === 0 || b === 3, 100 + b * 7);
    for (const part of bayParts) {
      meshes.push(transformMesh(part, { pos: [bx, by, bz], rot: [0, -0.08, 0] }));
    }
  }

  // B. Eastern Waterfall-Shoulder Sanctuary Ruin (2-bay arch perched beside the headwaters cliff)
  for (let b = 0; b < 2; b++) {
    const bx = 25.5 + b * 5.2;
    const bz = 48.5 - b * 1.4;
    const by = valleyHeight(bx, bz) - 1.5;
    const bayParts = buildDeccanArchBay(5.0, 4.2, 1.7, b === 1, 220 + b * 9);
    for (const part of bayParts) {
      meshes.push(transformMesh(part, { pos: [bx, by, bz], rot: [0, -0.34, 0] }));
    }
  }

  // C. Western High-Ridge Weathered Temple Pillars framing the western skyline
  const pillarSpots: readonly (readonly [number, number, number, number, number])[] = [
    [-44, 24, 6.2, 0.78, 0.04],
    [-46, 19, 4.6, 0.72, -0.06],
    [-45, -18, 5.8, 0.75, 0.05],
    [45, 22, 5.4, 0.74, -0.04]
  ];
  for (const [px, pz, h, r, lean] of pillarSpots) {
    const py = valleyHeight(px, pz) - 1.1;
    for (const part of buildBrokenPillar(h, r, lean)) {
      meshes.push(transformMesh(part, { pos: [px, py, pz] }));
    }
  }

  // D. Carved Stratified Sandstone Cliff Cheeks framing the waterfall notch so water pours out of rock
  for (const side of [-1, 1] as const) {
    const cheek = bakeMeshCavityAO(
      paintMeshColors(
        stratifiedCliffMesh({ radiusX: 4.8, radiusZ: 4.4, height: 15.2, terraces: 6, seed: side < 0 ? 71 : 83 }),
        "#b96d49"
      ),
      0.32
    );
    meshes.push(
      transformMesh(cheek, {
        pos: [wfX + side * 6.4, VALLEY_WATER_Y - 1.2, wfZ + 0.6],
        rot: [0, side * 0.32, 0]
      })
    );
  }

  return mergeRawMeshes(meshes);
}

// ---------------------------------------------------------------------------
// 3. Living World: GPU-Animated Golden Meadow Motes & Soaring Highland Birds
// ---------------------------------------------------------------------------

const MOTES_VERTEX_GLSL = /* glsl */ `
layout(location = 4) in vec4 a_color;
out float vMoteGlow;

void main() {
  float phase = a_color.r * 6.2831853;
  float driftR = 0.45 + a_color.g * 1.35;
  float speed = 0.42 + a_color.b * 0.65;
  float t = uTime * speed + phase;

  vec3 offset = vec3(
    sin(t * 1.1 + phase * 1.7) * driftR,
    sin(t * 1.65 + phase) * 0.55 + cos(t * 0.72) * 0.25,
    cos(t * 0.95 + phase * 1.3) * driftR
  );

  vec4 wp = modelMatrix * vec4(position + offset, 1.0);
  float dist = length(cameraPosition - wp.xyz);
  float distFade = (1.0 - smoothstep(26.0, 54.0, dist)) * smoothstep(1.2, 3.2, dist);
  float twinkle = 0.38 + 0.62 * pow(0.5 + 0.5 * sin(uTime * (2.6 + a_color.b * 3.4) + phase * 3.1), 2.0);
  vMoteGlow = twinkle * distFade;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const MOTES_FRAGMENT_GLSL = /* glsl */ `
in float vMoteGlow;
out vec4 outColor;

void main() {
  vec3 col = mix(vec3(1.15, 0.72, 0.14), vec3(1.45, 1.24, 0.62), vMoteGlow);
  outColor = vec4(col * vMoteGlow, vMoteGlow * 0.85);
}`;

const MOTES_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct MoteVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) glow: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(4) a_color: vec4<f32>
) -> MoteVertexOut {
  let phase = a_color.r * 6.2831853;
  let driftR = 0.45 + a_color.g * 1.35;
  let speed = 0.42 + a_color.b * 0.65;
  let t = aura.u_time * speed + phase;

  let offset = vec3<f32>(
    sin(t * 1.1 + phase * 1.7) * driftR,
    sin(t * 1.65 + phase) * 0.55 + cos(t * 0.72) * 0.25,
    cos(t * 0.95 + phase * 1.3) * driftR
  );

  let wp = aura.u_modelMatrix * vec4<f32>(a_position + offset, 1.0);
  let dist = length(aura.u_cameraPosition - wp.xyz);
  let distFade = (1.0 - smoothstep(26.0, 54.0, dist)) * smoothstep(1.2, 3.2, dist);
  let tw = 0.5 + 0.5 * sin(aura.u_time * (2.6 + a_color.b * 3.4) + phase * 3.1);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: MoteVertexOut;
  out.glow = (0.38 + 0.62 * tw * tw) * distFade;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const MOTES_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(@location(0) vMoteGlow: f32) -> @location(0) vec4<f32> {
  let col = mix(vec3<f32>(1.15, 0.72, 0.14), vec3<f32>(1.45, 1.24, 0.62), vMoteGlow);
  return vec4<f32>(col * vMoteGlow, vMoteGlow * 0.85);
}`;

function buildGoldenMeadowMotesGeometry(count = 220): AuraCustomGeometrySpec {
  // Tiny octahedron diamond (6 verts, 8 tris) per floating sunlit pollen / firefly mote
  const pos: number[] = [];
  const norm: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];

  const octPos: readonly (readonly [number, number, number])[] = [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, 1],
    [-1, 0, 0],
    [0, 0, -1],
    [0, -1, 0]
  ];
  const octIdx = [0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4, 5, 1, 2, 5, 2, 3, 5, 3, 4, 5, 4, 1];

  for (let i = 0; i < count; i++) {
    // Cluster 40% near the opening banyan clearing & river, 60% across the wider valley
    const nearClearing = i < count * 0.42;
    const rad = nearClearing ? 2.5 + hashDet(i * 7 + 1) * 18.0 : 12.0 + hashDet(i * 7 + 1) * 32.0;
    const ang = hashDet(i * 7 + 2) * Math.PI * 2;
    const cx = (nearClearing ? -2.0 : 2.0) + Math.cos(ang) * rad;
    const cz = (nearClearing ? -16.0 : 4.0) + Math.sin(ang) * rad;
    const cy = Math.max(VALLEY_WATER_Y + 0.6, valleyHeight(cx, cz)) + 0.55 + hashDet(i * 7 + 3) * 4.8;
    const sz = 0.024 + hashDet(i * 7 + 4) * 0.028;

    const pPhase = hashDet(i * 11 + 5);
    const pDrift = hashDet(i * 11 + 6);
    const pSpeed = hashDet(i * 11 + 7);
    const vBase = pos.length / 3;

    for (const [ox, oy, oz] of octPos) {
      pos.push(cx + ox * sz, cy + oy * sz * 1.25, cz + oz * sz);
      norm.push(ox, oy, oz);
      cols.push(pPhase, pDrift, pSpeed, 1.0);
    }
    for (const k of octIdx) {
      idx.push(vBase + k);
    }
  }

  return geometry.define({
    positions: Float32Array.from(pos),
    normals: Float32Array.from(norm),
    colors: Float32Array.from(cols),
    indices: Uint32Array.from(idx)
  });
}

// Soaring Highland Bird Flock (1 GPU-animated draw call!)
const BIRDS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vBirdWorld;
out vec3 vBirdNormal;

void main() {
  // uv.x = wingtip flap weight [0..1]; a_color = (orbitPhase, orbitRadiusNorm, altNorm, speedNorm)
  float wingW = clamp(uv.x, 0.0, 1.0);
  float phase = a_color.r * 6.2831853;
  float orbitR = 16.0 + a_color.g * 28.0;
  float altY = 18.5 + a_color.b * 11.5;
  float angSpeed = 0.14 + a_color.a * 0.09;

  float theta = phase + uTime * angSpeed;
  // Alternating soaring glides + rhythmic wingbeats
  float flapGate = smoothstep(-0.15, 0.55, sin(uTime * 0.65 + phase * 2.1));
  float flap = sin(uTime * (6.2 + a_color.a * 2.4) + phase * 5.0) * (0.22 + 0.58 * flapGate) * wingW;

  vec3 local = position;
  local.y += flap * 0.42;
  local.x *= 1.0 - abs(flap) * 0.16;

  // Bank smoothly into the thermal turn
  float bank = 0.24 + 0.12 * sin(theta * 2.0);
  float cb = cos(bank);
  float sb = sin(bank);
  vec3 banked = vec3(local.x * cb - local.y * sb, local.x * sb + local.y * cb, local.z);

  // Tangent heading along elliptical canyon thermal centered at (2, altY, 22)
  vec3 center = vec3(2.0 + cos(theta) * orbitR, altY + sin(theta * 2.0 + phase) * 1.8, 22.0 + sin(theta) * orbitR * 0.78);
  vec3 fwd = normalize(vec3(-sin(theta) * orbitR, 0.0, cos(theta) * orbitR * 0.78));
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);

  vec3 worldPos = center + right * banked.x + up * banked.y + fwd * banked.z;
  vec3 worldN = normalize(right * normal.x + up * normal.y + fwd * normal.z);

  vec4 wp = modelMatrix * vec4(worldPos, 1.0);
  vBirdWorld = wp.xyz;
  vBirdNormal = normalize(normalMatrix * worldN);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BIRDS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vBirdWorld;
in vec3 vBirdNormal;
out vec4 outColor;

void main() {
  vec3 N = normalize(gl_FrontFacing ? vBirdNormal : -vBirdNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vBirdWorld);
  float ndl = max(dot(N, L), 0.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5) * 0.45;
  // Crisp slate-indigo mountain swallow silhouette with sunlit golden wing rim
  vec3 feather = vec3(0.045, 0.055, 0.085);
  vec3 lit = feather * (vec3(0.45, 0.62, 0.95) + vec3(1.15, 0.94, 0.68) * ndl) + vec3(0.95, 0.78, 0.46) * rim;
  float dist = length(cameraPosition - vBirdWorld);
  float fogT = clamp((dist - 62.0) / 170.0, 0.0, 0.34);
  lit = mix(lit, fogColor, fogT);
  outColor = vec4(lit, 1.0);
}`;

const BIRDS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct BirdVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(4) a_color: vec4<f32>
) -> BirdVertexOut {
  let wingW = clamp(a_uv.x, 0.0, 1.0);
  let phase = a_color.r * 6.2831853;
  let orbitR = 16.0 + a_color.g * 28.0;
  let altY = 18.5 + a_color.b * 11.5;
  let angSpeed = 0.14 + a_color.a * 0.09;

  let theta = phase + aura.u_time * angSpeed;
  let flapGate = smoothstep(-0.15, 0.55, sin(aura.u_time * 0.65 + phase * 2.1));
  let flap = sin(aura.u_time * (6.2 + a_color.a * 2.4) + phase * 5.0) * (0.22 + 0.58 * flapGate) * wingW;

  let local = vec3<f32>(
    a_position.x * (1.0 - abs(flap) * 0.16),
    a_position.y + flap * 0.42,
    a_position.z
  );

  let bank = 0.24 + 0.12 * sin(theta * 2.0);
  let cb = cos(bank);
  let sb = sin(bank);
  let banked = vec3<f32>(local.x * cb - local.y * sb, local.x * sb + local.y * cb, local.z);

  let center = vec3<f32>(2.0 + cos(theta) * orbitR, altY + sin(theta * 2.0 + phase) * 1.8, 22.0 + sin(theta) * orbitR * 0.78);
  let fwd = normalize(vec3<f32>(-sin(theta) * orbitR, 0.0, cos(theta) * orbitR * 0.78));
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), fwd));
  let up = cross(fwd, right);

  let worldPos = center + right * banked.x + up * banked.y + fwd * banked.z;
  let worldN = normalize(right * a_normal.x + up * a_normal.y + fwd * a_normal.z);

  let wp = aura.u_modelMatrix * vec4<f32>(worldPos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: BirdVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(worldN, 0.0)).xyz);
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const BIRDS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) world: vec3<f32>,
  @location(1) vNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vNormal, vNormal, frontFacing));
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - world);
  let ndl = max(dot(N, L), 0.0);
  let rim = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.5) * 0.45;
  let feather = vec3<f32>(0.045, 0.055, 0.085);
  var lit = feather * (vec3<f32>(0.45, 0.62, 0.95) + vec3<f32>(1.15, 0.94, 0.68) * ndl) + vec3<f32>(0.95, 0.78, 0.46) * rim;
  let dist = length(aura.u_cameraPosition - world);
  let fogT = clamp((dist - 62.0) / 170.0, 0.0, 0.34);
  lit = mix(lit, aura.u_fogColor, fogT);
  return vec4<f32>(lit, 1.0);
}`;

function buildSkyBirdFlockGeometry(birdCount = 14): AuraCustomGeometrySpec {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];

  // Swept-wing mountain swallow template (local +Z = beak forward, +/-X = wingspan)
  const verts: readonly (readonly [number, number, number, number])[] = [
    [0, 0, 0.62, 0.0],       // 0: beak/nose
    [0, 0.04, -0.52, 0.0],   // 1: tail fork center
    [0.14, 0.02, 0.12, 0.05], // 2: right shoulder
    [-0.14, 0.02, 0.12, 0.05],// 3: left shoulder
    [0.62, 0.08, -0.04, 0.55],// 4: right mid-wing
    [-0.62, 0.08, -0.04, 0.55],// 5: left mid-wing
    [1.18, 0.02, -0.34, 1.0], // 6: right wingtip
    [-1.18, 0.02, -0.34, 1.0],// 7: left wingtip
    [0.16, 0.02, -0.68, 0.1], // 8: right tail tip
    [-0.16, 0.02, -0.68, 0.1] // 9: left tail tip
  ];
  const tris = [
    0, 2, 1,
    0, 1, 3,
    2, 4, 1,
    4, 6, 1,
    3, 1, 5,
    5, 1, 7,
    1, 8, 9
  ];

  for (let b = 0; b < birdCount; b++) {
    const scale = 0.72 + hashDet(b * 13 + 1) * 0.42;
    const phase = (b / birdCount) + hashDet(b * 13 + 2) * 0.06;
    const radiusN = hashDet(b * 13 + 3);
    const altN = hashDet(b * 13 + 4);
    const speedN = hashDet(b * 13 + 5);
    const vBase = pos.length / 3;

    for (const [vx, vy, vz, wingW] of verts) {
      pos.push(vx * scale, vy * scale, vz * scale);
      norm.push(0, 1, 0);
      uvs.push(wingW, 0.5);
      cols.push(phase, radiusN, altN, speedN);
    }
    for (const k of tris) {
      idx.push(vBase + k);
    }
  }

  return geometry.define({
    positions: Float32Array.from(pos),
    normals: Float32Array.from(norm),
    uvs: Float32Array.from(uvs),
    colors: Float32Array.from(cols),
    indices: Uint32Array.from(idx)
  });
}

// ---------------------------------------------------------------------------
// 4. Hollow Radiant Ring + Filigree Spark-Burst VFX (Kills Orange Oval Blob!)
// ---------------------------------------------------------------------------

const BURST_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vBurstWorld;
out vec3 vBurstNormal;
out vec2 vBurstUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vBurstWorld = wp.xyz;
  vBurstNormal = normalize(normalMatrix * normal);
  vBurstUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BURST_FRAGMENT_GLSL = /* glsl */ `
in vec3 vBurstWorld;
in vec3 vBurstNormal;
in vec2 vBurstUv;
out vec4 outColor;

void main() {
  vec3 N = normalize(gl_FrontFacing ? vBurstNormal : -vBurstNormal);
  vec3 V = normalize(cameraPosition - vBurstWorld);
  float edge = pow(1.0 - abs(dot(N, V)), 1.35);
  float shimmer = 0.78 + 0.22 * sin(vBurstUv.x * 25.1327 + uTime * 14.0);
  vec3 col = mix(ringColor, coreColor, 0.45 + 0.55 * edge) * shimmer;
  float alpha = clamp((0.36 + 0.46 * edge) * shimmer, 0.0, 0.82);
  outColor = vec4(col * alpha, alpha);
}`;

const BURST_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct BurstVertexOut {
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
) -> BurstVertexOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: BurstVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const BURST_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) world: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) uv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vNormal, vNormal, frontFacing));
  let V = normalize(aura.u_cameraPosition - world);
  let edge = pow(max(1.0 - abs(dot(N, V)), 0.0), 1.35);
  let shimmer = 0.78 + 0.22 * sin(uv.x * 25.1327 + aura.u_time * 14.0);
  let col = mix(aura.u_ringColor, aura.u_coreColor, 0.45 + 0.55 * edge) * shimmer;
  let alpha = clamp((0.36 + 0.46 * edge) * shimmer, 0.0, 0.82);
  return vec4<f32>(col * alpha, alpha);
}`;

/**
 * Sleek hollow radiant filigree ring + directional star-ray sparks (100% hollow center —
 * NEVER renders an opaque or muddy orange oval plate behind Rama's shoulder!).
 */
export function buildRadiantBurstSpec(): AuraCustomGeometrySpec {
  const parts: RawMesh[] = [];

  // Primary hollow outer halo ring (razor-crisp thin tube, 100% open interior)
  const makeRing = (majorR: number, minorR: number, segs: number, tiltX = 0, tiltZ = 0): RawMesh => {
    const ringPts: [number, number, number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ringPts.push([Math.cos(a) * majorR, 0, Math.sin(a) * majorR, minorR]);
    }
    const raw = tubeSweepMesh(ringPts, 6);
    return tiltX !== 0 || tiltZ !== 0 ? transformMesh(raw, { rot: [tiltX, 0, tiltZ] }) : raw;
  };

  parts.push(makeRing(1.0, 0.036, 28));
  parts.push(makeRing(0.76, 0.018, 22, 0.24, -0.18));

  // 8 slender directional spark-ray needles radiating outward from the ring edge
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const innerR = i % 2 === 0 ? 0.86 : 0.94;
    const outerR = i % 2 === 0 ? 1.34 : 1.18;
    parts.push(
      tubeSweepMesh(
        [
          [ca * innerR, 0, sa * innerR, 0.008],
          [ca * ((innerR + outerR) * 0.5), 0, sa * ((innerR + outerR) * 0.5), 0.022],
          [ca * outerR, 0, sa * outerR, 0.004]
        ],
        5
      )
    );
  }

  return mergeRawMeshes(parts);
}

/** Crisp paired GLSL + WGSL additive spark-filigree material for hollow burst rings. */
export function buildRadiantBurstMaterial(ringRgb: readonly [number, number, number], coreRgb: readonly [number, number, number]): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: BURST_VERTEX_GLSL, fragment: BURST_FRAGMENT_GLSL },
    wgsl: { vertex: BURST_VERTEX_WGSL, fragment: BURST_FRAGMENT_WGSL },
    uniforms: {
      ringColor: { type: "color3", value: [...ringRgb] },
      coreColor: { type: "color3", value: [...coreRgb] }
    },
    transparent: true,
    blending: "additive",
    depthWrite: false,
    side: "double",
    fog: false
  });
}

// ---------------------------------------------------------------------------
// 5. Complete Valley Storytelling Assembly
// ---------------------------------------------------------------------------

export const RIVER_BOULDER_TINT = "#a6a69a";

/**
 * Builds all Act 1 Valley environmental storytelling & living atmosphere nodes:
 * - Volumetric backlit headwaters waterfall + mist spray plume
 * - Ancient Deccan sandstone viaduct arches & ridge ruin silhouettes
 * - Mossy riverside boulders along both winding riverbanks & plunge pool
 * - GPU-animated drifting golden meadow fireflies / pollen motes
 * - GPU-animated soaring highland bird flock gliding across the canyon sky
 */
export function buildValleyStorytellingNodes(useIdol: boolean): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const wfZ = 55.5;
  const wfX = valleyRiverCenterX(wfZ);

  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];

  // 1. Cascading river headwaters waterfall + sunlit mist spray plume
  nodes.push(
    geometry
      .custom(buildValleyWaterfallGeometry(8.4, 13.5), {
        name: "valley-waterfall",
        material: buildValleyWaterfallMaterial(),
        castShadow: false,
        receiveShadow: false
      })
      .position(wfX, VALLEY_WATER_Y, wfZ)
      .rotate(0, Math.PI, 0)
  );
  nodes.push(
    effects
      .particles({
        name: "valley-waterfall-mist",
        emitter: "ambient",
        color: "#e6f5ff",
        particleCount: 110,
        radius: 6.2,
        height: 4.8,
        intensity: 0.72,
        speed: 0.42
      })
      .position(wfX, VALLEY_WATER_Y + 1.8, wfZ - 3.2)
  );

  // 2. Ancient Deccan sandstone viaduct colonnade, waterfall-crest ruins, pillars & rock cheeks (1 batched draw!)
  nodes.push(
    geometry.custom(buildValleyViaductRuinsSpec(wfX, wfZ), {
      name: "valley-ruin-viaduct",
      material: MAT_SANDSTONE,
      castShadow: true,
      receiveShadow: true
    })
  );

  // 3. Mossy riverside boulders hugging both winding riverbanks & waterfall pool (1 instanced draw!)
  const boulderTransforms: AuraTransformSpec[] = [];
  const bankZSamples = [-38, -32, -26, -21, -16.5, -7.2, -2, 4, 10, 16, 22, 29, 36, 42, 47];
  for (let i = 0; i < bankZSamples.length; i++) {
    const z = bankZSamples[i]!;
    const rx = valleyRiverCenterX(z);
    const rw = valleyRiverHalfWidth(z);
    for (const side of [-1, 1] as const) {
      if (i % 2 === 0 && side === 1 && z < 35) continue;
      // Leave generous clearance on the eastern/western approaches to the stone ford at z = -12
      if (Math.abs(z + 12) < 3.8) continue;
      const bx = rx + side * (rw + 0.65 + hashDet(i * 11 + (side > 0 ? 3 : 7)) * 1.45);
      const bz = z + (hashDet(i * 17 + side) - 0.5) * 1.8;
      const by = valleyHeight(bx, bz) - 0.24;
      const sc = (0.68 + hashDet(i * 19 + side * 5) * 0.82) * (z > 40 ? 1.35 : 1.0);
      boulderTransforms.push({
        position: [bx, by, bz],
        rotation: [0, hashDet(i * 23 + side * 9) * Math.PI * 2, 0],
        scale: [sc * 1.15, sc * 0.78, sc]
      });
    }
  }
  // Plunge-pool rim boulders flanking the waterfall splash basin
  for (let i = 0; i < 6; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const bx = wfX + side * (4.6 + (i >> 1) * 1.6);
    const bz = wfZ - 3.6 - (i >> 1) * 2.1;
    const sc = 1.2 + hashDet(i * 31 + 12) * 0.9;
    boulderTransforms.push({
      position: [bx, VALLEY_WATER_Y - 0.12, bz],
      rotation: [0, i * 1.15, 0],
      scale: [sc * 1.25, sc * 0.88, sc]
    });
  }

  if (useIdol) {
    nodes.push(
      instances.model(assets.rmMossBoulder, {
        name: "valley-river-boulders",
        transforms: boulderTransforms,
        // The moss texture is a pale lime, three times as bright as the grass. The camera crosses the ford right past these.
        colors: boulderTransforms.map(() => RIVER_BOULDER_TINT),
        scaleMode: "world",
        castShadow: true,
        receiveShadow: true
      })
    );
  } else {
    const fallbackBoulder = mergeRawMeshes([
      bakeMeshCavityAO(paintMeshColors(icosphereFacetMesh(0.95, 1, 0.22, 17), "#6d7463"), 0.3)
    ]);
    nodes.push(
      instances.custom(fallbackBoulder, {
        name: "valley-river-boulders",
        transforms: boulderTransforms,
        material: MAT_MOSS_ROCK,
        castShadow: true,
        receiveShadow: true
      })
    );
  }

  // 4. Drifting golden meadow fireflies / sunlit pollen motes (1 GPU-animated additive draw!)
  nodes.push(
    geometry.custom(buildGoldenMeadowMotesGeometry(220), {
      name: "valley-golden-motes",
      material: material.custom({
        glsl: { vertex: MOTES_VERTEX_GLSL, fragment: MOTES_FRAGMENT_GLSL },
        wgsl: { vertex: MOTES_VERTEX_WGSL, fragment: MOTES_FRAGMENT_WGSL },
        transparent: true,
        blending: "additive",
        depthWrite: false,
        side: "double",
        fog: false
      }),
      castShadow: false,
      receiveShadow: false
    })
  );

  // 5. Soaring highland bird flock circling across the sunlit valley canyon sky (1 GPU-animated draw!)
  nodes.push(
    geometry.custom(buildSkyBirdFlockGeometry(14), {
      name: "valley-sky-birds",
      material: material.custom({
        glsl: { vertex: BIRDS_VERTEX_GLSL, fragment: BIRDS_FRAGMENT_GLSL },
        wgsl: { vertex: BIRDS_VERTEX_WGSL, fragment: BIRDS_FRAGMENT_WGSL },
        uniforms: {
          sunDir: { type: "vec3", value: [...VALLEY_SUN_DIR] },
          fogColor: { type: "color3", value: [0.35, 0.52, 0.78] }
        },
        side: "double",
        fog: false
      }),
      castShadow: false,
      receiveShadow: false
    })
  );

  return nodes;
}
