/**
 * Seeded droplet hydraulic erosion (`erodeHeightfield`), dual WebGL2 (GLSL 300 es) +
 * WebGPU (WGSL) triplanar eroded terrain shader (cliff rock, turf, wet waterline,
 * dynamic snow-level), and dual GLSL + WGSL two-curtain animated waterfall +
 * plunge-pool foam primitive.
 *
 * Adapted from verified MIT-licensed terrain & water systems:
 * - `blendi/terrarium` (MIT): droplet hydraulic erosion carving height/rock/flow maps,
 *   triplanar cliff/turf/wet-waterline/dynamic-snow shading, and two-curtain
 *   animated waterfall with plunge-pool foam
 */
import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed: number): () => number {
  let s = (seed | 0) ^ 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------ Hydraulic Erosion CPU ----

export interface HydraulicErosionOptions {
  /** Deterministic PRNG seed (default `1337`). */
  readonly seed?: number;
  /** Number of simulated rain droplets (default `min(60_000, width * depth * 2)`). */
  readonly droplets?: number;
  /** Maximum integration steps per droplet (default `64`). */
  readonly maxLifetime?: number;
  /** Velocity directional inertia in `[0, 0.95]` (default `0.12`). */
  readonly inertia?: number;
  /** Multiplier on slope * speed * water for sediment carrying capacity (default `4.0`). */
  readonly sedimentCapacityFactor?: number;
  /** Minimum sediment capacity floor on gentle slopes (default `0.008`). */
  readonly minSedimentCapacity?: number;
  /** Rate at which undersaturated droplets carve the bed in `(0, 1]` (default `0.30`). */
  readonly erodeSpeed?: number;
  /** Rate at which oversaturated droplets deposit sediment in `(0, 1]` (default `0.30`). */
  readonly depositSpeed?: number;
  /** Fractional water evaporated per step in `(0, 0.5]` (default `0.02`). */
  readonly evaporateSpeed?: number;
  /** Gravitational acceleration down slope (default `4.0`). */
  readonly gravity?: number;
  /** Integer radial erosion kernel radius in grid cells (default `3`). */
  readonly brushRadius?: number;
  /** Initial droplet water volume (default `1.0`). */
  readonly initialWater?: number;
  /** Initial droplet speed (default `1.0`). */
  readonly initialSpeed?: number;
  /** Horizontal cell spacing in metres used for rock-exposure slope calculation (default `1.0`). */
  readonly cellScale?: number;
  /** Deposit remaining carried sediment when a droplet comes to rest inside the basin (default `true`). */
  readonly depositOnRest?: boolean;
}

export interface HydraulicErosionStats {
  readonly dropletCount: number;
  readonly totalEroded: number;
  readonly totalDeposited: number;
  readonly netMassChange: number;
  readonly meanElevationBefore: number;
  readonly meanElevationAfter: number;
  readonly maxFlow: number;
}

export interface HydraulicErosionResult {
  /** Eroded heightfield (`width * depth`, row-major `z * width + x`). */
  readonly height: Float32Array;
  /** Normalized `[0..1]` exposed cliff/bedrock mask from slope + cumulative erosion scour. */
  readonly rock: Float32Array;
  /** Normalized `[0..1]` accumulated water flow / river-gully channel map. */
  readonly flow: Float32Array;
  /** Signed per-cell height change (`eroded - initial`: negative = carved, positive = deposited). */
  readonly sedimentDelta: Float32Array;
  readonly width: number;
  readonly depth: number;
  readonly stats: HydraulicErosionStats;
}

interface ErosionBrush {
  readonly offsetsX: Int32Array;
  readonly offsetsZ: Int32Array;
  readonly weights: Float32Array;
}

function buildErosionBrush(radius: number): ErosionBrush {
  const r = Math.max(1, Math.min(8, Math.floor(radius)));
  const ox: number[] = [];
  const oz: number[] = [];
  const w: number[] = [];
  let sum = 0;

  for (let dz = -r; dz <= r; dz += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      const dist = Math.hypot(dx, dz);
      if (dist <= r) {
        const weight = Math.max(0, 1 - dist / (r + 0.0001));
        ox.push(dx);
        oz.push(dz);
        w.push(weight);
        sum += weight;
      }
    }
  }

  const invSum = sum > 0 ? 1 / sum : 1;
  const weights = new Float32Array(w.length);
  for (let i = 0; i < w.length; i += 1) {
    weights[i] = w[i]! * invSum;
  }
  return {
    offsetsX: Int32Array.from(ox),
    offsetsZ: Int32Array.from(oz),
    weights
  };
}

/**
 * Run deterministic seeded droplet hydraulic erosion on a `width × depth`
 * row-major heightfield without mutating the input array. Returns eroded
 * `height`, `rock` exposure, and `flow` channel maps plus mass-balance stats.
 */
export function erodeHeightfield(
  heights: Float32Array | readonly number[],
  width: number,
  depth: number,
  options: HydraulicErosionOptions = {}
): HydraulicErosionResult {
  const w = Math.floor(width);
  const d = Math.floor(depth);
  if (!Number.isInteger(w) || !Number.isInteger(d) || w < 3 || d < 3) {
    throw new RangeError("erodeHeightfield: width and depth must be integers >= 3");
  }
  const cellCount = w * d;
  if (heights.length !== cellCount) {
    throw new RangeError(`erodeHeightfield: expected heights length ${cellCount}, got ${heights.length}`);
  }

  const height = new Float32Array(cellCount);
  let sumBefore = 0;
  for (let i = 0; i < cellCount; i += 1) {
    const v = heights[i]!;
    if (!Number.isFinite(v)) {
      throw new RangeError(`erodeHeightfield: non-finite height at index ${i}`);
    }
    height[i] = v;
    sumBefore += v;
  }

  const seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 1337;
  const defaultDroplets = Math.min(60_000, Math.max(500, cellCount * 2));
  const dropletCount = Math.max(0, Math.floor(options.droplets ?? defaultDroplets));
  const maxLifetime = clamp(Math.floor(options.maxLifetime ?? 64), 1, 256);
  const inertia = clamp(options.inertia ?? 0.12, 0, 0.95);
  const capacityFactor = Math.max(0.01, options.sedimentCapacityFactor ?? 4.0);
  const minCapacity = Math.max(0, options.minSedimentCapacity ?? 0.008);
  const erodeSpeed = clamp(options.erodeSpeed ?? 0.30, 0.001, 1.0);
  const depositSpeed = clamp(options.depositSpeed ?? 0.30, 0.001, 1.0);
  const evaporateSpeed = clamp(options.evaporateSpeed ?? 0.02, 0.0005, 0.5);
  const gravity = Math.max(0.1, options.gravity ?? 4.0);
  const initialWater = Math.max(0.01, options.initialWater ?? 1.0);
  const initialSpeed = Math.max(0.01, options.initialSpeed ?? 1.0);
  const cellScale = Math.max(0.01, options.cellScale ?? 1.0);
  const depositOnRest = options.depositOnRest ?? true;
  const brush = buildErosionBrush(options.brushRadius ?? 3);

  const flowAccum = new Float32Array(cellCount);
  const scourAccum = new Float32Array(cellCount);
  const rng = mulberry32(seed);

  let totalEroded = 0;
  let totalDeposited = 0;

  const sampleHeightAndGrad = (
    px: number,
    pz: number
  ): { readonly h: number; readonly gx: number; readonly gz: number; readonly cx: number; readonly cz: number; readonly ox: number; readonly oz: number } => {
    const cx = clamp(Math.floor(px), 0, w - 2);
    const cz = clamp(Math.floor(pz), 0, d - 2);
    const ox = clamp(px - cx, 0, 1);
    const oz = clamp(pz - cz, 0, 1);
    const idx = cz * w + cx;
    const hNW = height[idx]!;
    const hNE = height[idx + 1]!;
    const hSW = height[idx + w]!;
    const hSE = height[idx + w + 1]!;

    const gx = (hNE - hNW) * (1 - oz) + (hSE - hSW) * oz;
    const gz = (hSW - hNW) * (1 - ox) + (hSE - hNE) * ox;
    const h = hNW * (1 - ox) * (1 - oz) + hNE * ox * (1 - oz) + hSW * (1 - ox) * oz + hSE * ox * oz;
    return { h, gx, gz, cx, cz, ox, oz };
  };

  const depositBilinear = (cx: number, cz: number, ox: number, oz: number, amount: number): void => {
    if (amount <= 0) return;
    const idx = cz * w + cx;
    height[idx] = height[idx]! + amount * (1 - ox) * (1 - oz);
    height[idx + 1] = height[idx + 1]! + amount * ox * (1 - oz);
    height[idx + w] = height[idx + w]! + amount * (1 - ox) * oz;
    height[idx + w + 1] = height[idx + w + 1]! + amount * ox * oz;
    totalDeposited += amount;
  };

  for (let drop = 0; drop < dropletCount; drop += 1) {
    let posX = rng() * (w - 1.001);
    let posZ = rng() * (d - 1.001);
    let dirX = 0;
    let dirZ = 0;
    let speed = initialSpeed;
    let water = initialWater;
    let sediment = 0;

    for (let step = 0; step < maxLifetime; step += 1) {
      const sample = sampleHeightAndGrad(posX, posZ);
      const { h: hOld, gx, gz, cx, cz, ox, oz } = sample;

      dirX = dirX * inertia - gx * (1 - inertia);
      dirZ = dirZ * inertia - gz * (1 - inertia);

      const len = Math.hypot(dirX, dirZ);
      if (len < 1e-7) {
        // Completely flat surface with zero residual momentum: rest cleanly without artificial scouring.
        if (depositOnRest && sediment > 0) {
          depositBilinear(cx, cz, ox, oz, sediment);
          sediment = 0;
        }
        break;
      }
      dirX /= len;
      dirZ /= len;

      const nextX = posX + dirX;
      const nextZ = posZ + dirZ;

      // Droplet leaves the heightfield domain.
      if (nextX < 0 || nextX >= w - 1 || nextZ < 0 || nextZ >= d - 1) {
        if (depositOnRest && sediment > 0) {
          depositBilinear(cx, cz, ox, oz, sediment * 0.5);
          sediment *= 0.5;
        }
        break;
      }

      // Accumulate stream flow along the traversed cell.
      const cellIdx = cz * w + cx;
      flowAccum[cellIdx] = flowAccum[cellIdx]! + water * (0.3 + speed * 0.4);

      const hNew = sampleHeightAndGrad(nextX, nextZ).h;
      const deltaHeight = hNew - hOld;
      const capacity = Math.max(-deltaHeight * speed * water * capacityFactor, minCapacity);

      if (sediment > capacity || deltaHeight > 0) {
        const depositAmt = deltaHeight > 0
          ? Math.min(deltaHeight, sediment)
          : (sediment - capacity) * depositSpeed;
        sediment -= depositAmt;
        depositBilinear(cx, cz, ox, oz, depositAmt);
      } else {
        const erodeAmt = Math.min((capacity - sediment) * erodeSpeed, -deltaHeight);
        if (erodeAmt > 0) {
          // Renormalize radial brush over in-bounds cells so total eroded mass is exact.
          let validWeightSum = 0;
          for (let b = 0; b < brush.weights.length; b += 1) {
            const bx = cx + brush.offsetsX[b]!;
            const bz = cz + brush.offsetsZ[b]!;
            if (bx >= 0 && bx < w && bz >= 0 && bz < d) {
              validWeightSum += brush.weights[b]!;
            }
          }
          if (validWeightSum > 0) {
            const invValid = 1 / validWeightSum;
            for (let b = 0; b < brush.weights.length; b += 1) {
              const bx = cx + brush.offsetsX[b]!;
              const bz = cz + brush.offsetsZ[b]!;
              if (bx < 0 || bx >= w || bz < 0 || bz >= d) continue;
              const delta = erodeAmt * brush.weights[b]! * invValid;
              const bIdx = bz * w + bx;
              height[bIdx] = height[bIdx]! - delta;
              scourAccum[bIdx] = scourAccum[bIdx]! + delta;
            }
            sediment += erodeAmt;
            totalEroded += erodeAmt;
          }
        }
      }

      speed = Math.sqrt(Math.max(0.01, speed * speed - deltaHeight * gravity));
      water *= 1 - evaporateSpeed;
      posX = nextX;
      posZ = nextZ;

      if (water < 0.01) {
        if (depositOnRest && sediment > 0) {
          const rest = sampleHeightAndGrad(posX, posZ);
          depositBilinear(rest.cx, rest.cz, rest.ox, rest.oz, sediment);
          sediment = 0;
        }
        break;
      }
    }

    if (depositOnRest && sediment > 0) {
      const end = sampleHeightAndGrad(posX, posZ);
      depositBilinear(end.cx, end.cz, end.ox, end.oz, sediment);
    }
  }

  // Build normalized flow, rock exposure, and sedimentDelta outputs.
  const flow = new Float32Array(cellCount);
  const rock = new Float32Array(cellCount);
  const sedimentDelta = new Float32Array(cellCount);

  let maxFlow = 0;
  let maxScour = 0;
  let sumAfter = 0;
  for (let i = 0; i < cellCount; i += 1) {
    const f = flowAccum[i]!;
    if (f > maxFlow) maxFlow = f;
    const sc = scourAccum[i]!;
    if (sc > maxScour) maxScour = sc;
    const hVal = height[i]!;
    sumAfter += hVal;
    sedimentDelta[i] = hVal - heights[i]!;
  }

  const invLogFlow = maxFlow > 1e-6 ? 1 / Math.log1p(maxFlow) : 0;
  const invScour = maxScour > 1e-6 ? 1 / maxScour : 0;

  for (let z = 0; z < d; z += 1) {
    const zm = Math.max(0, z - 1);
    const zp = Math.min(d - 1, z + 1);
    const row = z * w;
    for (let x = 0; x < w; x += 1) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const idx = row + x;

      flow[idx] = maxFlow > 1e-6 ? clamp(Math.log1p(flowAccum[idx]!) * invLogFlow, 0, 1) : 0;

      const dhdx = (height[row + xp]! - height[row + xm]!) / ((xp - xm) * cellScale);
      const dhdz = (height[zp * w + x]! - height[zm * w + x]!) / ((zp - zm) * cellScale);
      const slope = Math.hypot(dhdx, dhdz);
      const slopeMask = smoothstep(0.22, 0.85, slope);
      const scourMask = smoothstep(0.08, 0.65, scourAccum[idx]! * invScour);
      rock[idx] = clamp(Math.max(slopeMask, scourMask * 0.85), 0, 1);
    }
  }

  return {
    height,
    rock,
    flow,
    sedimentDelta,
    width: w,
    depth: d,
    stats: {
      dropletCount,
      totalEroded,
      totalDeposited,
      netMassChange: sumAfter - sumBefore,
      meanElevationBefore: sumBefore / cellCount,
      meanElevationAfter: sumAfter / cellCount,
      maxFlow
    }
  };
}

/**
 * Pack eroded `height` (normalized), `rock`, `flow`, and alluvial deposition
 * channels into an RGBA8 `Uint8Array` ready for upload as `u_erosionMap`.
 */
export function packErosionMapsRgba(result: HydraulicErosionResult): Uint8Array {
  const n = result.width * result.depth;
  let minH = Infinity;
  let maxH = -Infinity;
  let maxDep = 0;
  for (let i = 0; i < n; i += 1) {
    const h = result.height[i]!;
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
    const dep = Math.max(0, result.sedimentDelta[i]!);
    if (dep > maxDep) maxDep = dep;
  }
  const hSpan = maxH > minH ? maxH - minH : 1;
  const invDep = maxDep > 1e-6 ? 1 / maxDep : 0;

  const rgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    rgba[o] = clamp(Math.round(((result.height[i]! - minH) / hSpan) * 255), 0, 255);
    rgba[o + 1] = clamp(Math.round(result.rock[i]! * 255), 0, 255);
    rgba[o + 2] = clamp(Math.round(result.flow[i]! * 255), 0, 255);
    rgba[o + 3] = clamp(Math.round(Math.max(0, result.sedimentDelta[i]!) * invDep * 255), 0, 255);
  }
  return rgba;
}

// --------------------- Triplanar Eroded Terrain Dual GLSL + WGSL Shaders ---

export interface TriplanarTerrainShaderOptions {
  readonly label?: string;
}

const TRIPLANAR_TERRAIN_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_modelMatrix", kind: "mat4" },
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_fogColor", kind: "vec3" },
  { name: "u_terrainParams", kind: "vec4" }, // [waterLevel, wetBand, snowLevel, snowBlend]
  { name: "u_triplanarParams", kind: "vec4" }, // [rockScale, turfScale, sharpness, fogDensity]
  { name: "u_rockColor", kind: "vec3" },
  { name: "u_turfColor", kind: "vec3" },
  { name: "u_sandColor", kind: "vec3" },
  { name: "u_snowColor", kind: "vec3" },
  { name: "u_erosionMap", kind: "texture2d" } // R=height, G=rock, B=flow, A=sediment
];

const TRIPLANAR_TERRAIN_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.triplanar-terrain — dual WebGL2 + WebGPU triplanar eroded terrain shader marker.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;

void main() {
  vec4 world4 = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world4.xyz;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  gl_Position = u_viewProjection * world4;
}
`;

const TRIPLANAR_TERRAIN_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.triplanar-terrain — dual WebGL2 + WebGPU triplanar eroded terrain shader marker.

in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_fogColor;
uniform vec4 u_terrainParams;   // [waterLevel, wetBand, snowLevel, snowBlend]
uniform vec4 u_triplanarParams; // [rockScale, turfScale, sharpness, fogDensity]
uniform vec3 u_rockColor;
uniform vec3 u_turfColor;
uniform vec3 u_sandColor;
uniform vec3 u_snowColor;
uniform sampler2D u_erosionMap;

out vec4 o_color;

float a3dHash2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float a3dValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dHash2(i), a3dHash2(i + vec2(1.0, 0.0)), u.x),
    mix(a3dHash2(i + vec2(0.0, 1.0)), a3dHash2(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float a3dFbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * a3dValueNoise(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(11.3, 7.1);
    a *= 0.5;
  }
  return v;
}

// Procedural sedimentary rock grain sampled on a 2D projection plane.
vec3 a3dRockPlane(vec2 uv, vec3 baseColor) {
  float strata = sin(uv.y * 5.2 + a3dFbm2(uv * 0.65) * 3.8) * 0.5 + 0.5;
  float grain = a3dFbm2(uv * 2.6);
  float cracks = smoothstep(0.32, 0.52, abs(a3dFbm2(uv * 1.45) - 0.5) * 2.0);
  return baseColor * mix(0.62, 1.24, strata * 0.55 + grain * 0.45) * mix(0.72, 1.0, cracks);
}

// World-space triplanar cliff projection (zero stretching on vertical canyon faces).
vec3 a3dTriplanarRock(vec3 wp, vec3 n, float scale, float sharpness, vec3 baseColor) {
  vec3 w = pow(abs(n) + vec3(1e-4), vec3(max(sharpness, 1.0)));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec3 colX = a3dRockPlane(wp.zy * scale, baseColor);
  vec3 colY = a3dRockPlane(wp.xz * scale, baseColor * 1.06);
  vec3 colZ = a3dRockPlane(wp.xy * scale, baseColor);
  return colX * w.x + colY * w.y + colZ * w.z;
}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  vec4 er = textureLod(u_erosionMap, clamp(v_uv, 0.0, 1.0), 0.0);
  float rockExposure = er.g;
  float flowMask = er.b;
  float sedimentMask = er.a;

  // 1. Triplanar cliff rock vs meadow turf + alluvial sediment.
  vec3 cliffRock = a3dTriplanarRock(v_worldPos, N, u_triplanarParams.x, u_triplanarParams.z, u_rockColor);
  float turfNoise = a3dFbm2(v_worldPos.xz * u_triplanarParams.y);
  vec3 turf = u_turfColor * mix(0.74, 1.22, turfNoise);
  // Darken lush mossy turf along eroded water flow gullies.
  turf = mix(turf, turf * vec3(0.58, 0.78, 0.62), smoothstep(0.18, 0.78, flowMask));

  // Alluvial gravel/sand fans deposited in flat valley basins and shorelines.
  vec3 sand = u_sandColor * mix(0.84, 1.16, a3dFbm2(v_worldPos.xz * u_triplanarParams.y * 1.7));
  float slopeSteepness = 1.0 - clamp(N.y, 0.0, 1.0);
  float rockWeight = clamp(max(smoothstep(0.16, 0.48, slopeSteepness), rockExposure * 0.92), 0.0, 1.0);

  vec3 albedo = mix(turf, sand, smoothstep(0.25, 0.85, sedimentMask) * (1.0 - rockWeight));
  albedo = mix(albedo, cliffRock, rockWeight);
  float roughness = mix(0.86, 0.78, rockWeight);

  // 2. Wet waterline & darkened capillary shoreline band near/below waterLevel.
  float waterLevel = u_terrainParams.x;
  float wetBand = max(u_terrainParams.y, 0.15);
  float aboveWater = v_worldPos.y - waterLevel;
  float beachMask = 1.0 - smoothstep(0.0, wetBand * 2.2, aboveWater);
  albedo = mix(albedo, sand, beachMask * (1.0 - rockWeight * 0.65));
  float wetness = 1.0 - smoothstep(-0.2, wetBand, aboveWater);
  wetness = max(wetness, smoothstep(0.45, 0.92, flowMask) * 0.75);
  albedo *= mix(1.0, 0.54, wetness);
  roughness = mix(roughness, 0.14, wetness);

  // 3. Dynamic snow-level settling on ledges/gentler slopes, sliding off steep cliffs.
  float snowLevel = u_terrainParams.z;
  float snowBlend = max(u_terrainParams.w, 0.5);
  float snowDrift = (a3dFbm2(v_worldPos.xz * 0.09) - 0.5) * snowBlend * 0.8;
  float snowElev = smoothstep(snowLevel - snowBlend + snowDrift, snowLevel + snowBlend + snowDrift, v_worldPos.y);
  float snowSlope = smoothstep(0.46, 0.82, N.y);
  float snowMask = snowElev * snowSlope * (1.0 - wetness * 0.75);
  vec3 snowCol = u_snowColor * mix(0.92, 1.04, a3dFbm2(v_worldPos.xz * 1.4));
  albedo = mix(albedo, snowCol, snowMask);
  roughness = mix(roughness, 0.38, snowMask);

  // Direct sun + hemisphere sky bounce + Blinn-Phong specular (crisp on wet rock & snow).
  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float specPower = mix(8.0, 96.0, clamp(1.0 - roughness, 0.0, 1.0));
  float specAmt = pow(max(dot(N, H), 0.0), specPower) * mix(0.04, 0.65, clamp(1.0 - roughness, 0.0, 1.0));
  vec3 hemi = mix(vec3(0.08, 0.09, 0.08), u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 lit = albedo * (hemi + u_sunColor * ndl) + u_sunColor * specAmt;

  // Exponential distance aerial perspective fog.
  float dist = length(u_cameraPosition - v_worldPos);
  float fogFactor = 1.0 - exp(-dist * max(u_triplanarParams.w, 0.0));
  vec3 finalCol = mix(lit, u_fogColor, clamp(fogFactor, 0.0, 1.0));

  o_color = vec4(finalCol, 1.0);
}
`;

const TRIPLANAR_TERRAIN_VARYINGS_WGSL = /* wgsl */ `
struct TriplanarTerrainVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};`;

const TRIPLANAR_TERRAIN_VERT_WGSL = /* wgsl */ `
// prd10.triplanar-terrain — dual WebGL2 + WebGPU triplanar eroded terrain shader marker.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${TRIPLANAR_TERRAIN_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> TriplanarTerrainVarying {
  var out: TriplanarTerrainVarying;
  let world4 = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let m3 = mat3x3<f32>(
    aura.u_modelMatrix[0].xyz,
    aura.u_modelMatrix[1].xyz,
    aura.u_modelMatrix[2].xyz
  );
  out.worldPos = world4.xyz;
  out.normal = normalize(m3 * a_normal);
  out.uv = a_uv;
  let clip = aura.u_viewProjection * world4;
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const TRIPLANAR_TERRAIN_FRAG_WGSL = /* wgsl */ `
// prd10.triplanar-terrain — dual WebGL2 + WebGPU triplanar eroded terrain shader marker.
/* @aura3d-bindings */
${TRIPLANAR_TERRAIN_VARYINGS_WGSL}

fn a3dHash2(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn a3dValueNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(a3dHash2(i), a3dHash2(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(a3dHash2(i + vec2<f32>(0.0, 1.0)), a3dHash2(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn a3dFbm2(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v = 0.0;
  var a = 0.5;
  let rot = mat2x2<f32>(0.8, 0.6, -0.6, 0.8);
  for (var i = 0; i < 4; i = i + 1) {
    v = v + a * a3dValueNoise(p);
    p = (rot * p) * 2.03 + vec2<f32>(11.3, 7.1);
    a = a * 0.5;
  }
  return v;
}

fn a3dRockPlane(uv: vec2<f32>, baseColor: vec3<f32>) -> vec3<f32> {
  let strata = sin(uv.y * 5.2 + a3dFbm2(uv * 0.65) * 3.8) * 0.5 + 0.5;
  let grain = a3dFbm2(uv * 2.6);
  let cracks = smoothstep(0.32, 0.52, abs(a3dFbm2(uv * 1.45) - 0.5) * 2.0);
  return baseColor * mix(0.62, 1.24, strata * 0.55 + grain * 0.45) * mix(0.72, 1.0, cracks);
}

fn a3dTriplanarRock(wp: vec3<f32>, n: vec3<f32>, scale: f32, sharpness: f32, baseColor: vec3<f32>) -> vec3<f32> {
  var w = pow(abs(n) + vec3<f32>(1e-4), vec3<f32>(max(sharpness, 1.0)));
  w = w / max(w.x + w.y + w.z, 1e-4);
  let colX = a3dRockPlane(wp.zy * scale, baseColor);
  let colY = a3dRockPlane(wp.xz * scale, baseColor * 1.06);
  let colZ = a3dRockPlane(wp.xy * scale, baseColor);
  return colX * w.x + colY * w.y + colZ * w.z;
}

@fragment fn fs_main(in: TriplanarTerrainVarying) -> @location(0) vec4<f32> {
  let N = normalize(in.normal);
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);

  let er = textureSampleLevel(u_erosionMapTexture, u_erosionMapSampler, clamp(in.uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let rockExposure = er.g;
  let flowMask = er.b;
  let sedimentMask = er.a;

  let cliffRock = a3dTriplanarRock(in.worldPos, N, aura.u_triplanarParams.x, aura.u_triplanarParams.z, aura.u_rockColor);
  let turfNoise = a3dFbm2(in.worldPos.xz * aura.u_triplanarParams.y);
  var turf = aura.u_turfColor * mix(0.74, 1.22, turfNoise);
  turf = mix(turf, turf * vec3<f32>(0.58, 0.78, 0.62), smoothstep(0.18, 0.78, flowMask));

  let sand = aura.u_sandColor * mix(0.84, 1.16, a3dFbm2(in.worldPos.xz * aura.u_triplanarParams.y * 1.7));
  let slopeSteepness = 1.0 - clamp(N.y, 0.0, 1.0);
  let rockWeight = clamp(max(smoothstep(0.16, 0.48, slopeSteepness), rockExposure * 0.92), 0.0, 1.0);

  var albedo = mix(turf, sand, smoothstep(0.25, 0.85, sedimentMask) * (1.0 - rockWeight));
  albedo = mix(albedo, cliffRock, rockWeight);
  var roughness = mix(0.86, 0.78, rockWeight);

  let waterLevel = aura.u_terrainParams.x;
  let wetBand = max(aura.u_terrainParams.y, 0.15);
  let aboveWater = in.worldPos.y - waterLevel;
  let beachMask = 1.0 - smoothstep(0.0, wetBand * 2.2, aboveWater);
  albedo = mix(albedo, sand, beachMask * (1.0 - rockWeight * 0.65));
  let wetness = max(1.0 - smoothstep(-0.2, wetBand, aboveWater), smoothstep(0.45, 0.92, flowMask) * 0.75);
  albedo = albedo * mix(1.0, 0.54, wetness);
  roughness = mix(roughness, 0.14, wetness);

  let snowLevel = aura.u_terrainParams.z;
  let snowBlend = max(aura.u_terrainParams.w, 0.5);
  let snowDrift = (a3dFbm2(in.worldPos.xz * 0.09) - 0.5) * snowBlend * 0.8;
  let snowElev = smoothstep(snowLevel - snowBlend + snowDrift, snowLevel + snowBlend + snowDrift, in.worldPos.y);
  let snowSlope = smoothstep(0.46, 0.82, N.y);
  let snowMask = snowElev * snowSlope * (1.0 - wetness * 0.75);
  let snowCol = aura.u_snowColor * mix(0.92, 1.04, a3dFbm2(in.worldPos.xz * 1.4));
  albedo = mix(albedo, snowCol, snowMask);
  roughness = mix(roughness, 0.38, snowMask);

  let ndl = max(dot(N, L), 0.0);
  let H = normalize(L + V);
  let gloss = clamp(1.0 - roughness, 0.0, 1.0);
  let specPower = mix(8.0, 96.0, gloss);
  let specAmt = pow(max(dot(N, H), 0.0), specPower) * mix(0.04, 0.65, gloss);
  let hemi = mix(vec3<f32>(0.08, 0.09, 0.08), aura.u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let lit = albedo * (hemi + aura.u_sunColor * ndl) + aura.u_sunColor * specAmt;

  let dist = length(aura.u_cameraPosition - in.worldPos);
  let fogFactor = 1.0 - exp(-dist * max(aura.u_triplanarParams.w, 0.0));
  let finalCol = mix(lit, aura.u_fogColor, clamp(fogFactor, 0.0, 1.0));

  return vec4<f32>(finalCol, 1.0);
}
`;

/**
 * Dual WebGL2 (GLSL 300 es) + WebGPU (WGSL) `ShaderSources` for droplet-eroded
 * triplanar terrain (cliff rock, turf, wet waterline, and dynamic snow-level).
 */
export function createTriplanarTerrainShaderSources(options: TriplanarTerrainShaderOptions = {}): ShaderSources {
  return {
    label: options.label ?? "prd10-triplanar-terrain",
    marker: "prd10.triplanar-terrain",
    vertex: TRIPLANAR_TERRAIN_VERT_GLSL,
    fragment: TRIPLANAR_TERRAIN_FRAG_GLSL,
    webgpu: {
      vertex: TRIPLANAR_TERRAIN_VERT_WGSL,
      fragment: TRIPLANAR_TERRAIN_FRAG_WGSL
    },
    portableBindings: TRIPLANAR_TERRAIN_PORTABLE_BINDINGS
  };
}

// ---------- Two-Curtain Animated Waterfall + Plunge-Pool Foam Shader ------

export interface WaterfallGeometryData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  /** `0` = inner core curtain, `1` = outer spray veil curtain, `2` = plunge-pool foam disc. */
  readonly curtainLayers: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

/**
 * Generate indexed 3D geometry for a two-curtain curved cascading waterfall plus
 * a horizontal boiling plunge-pool foam disc at the base (`y = 0 .. height`).
 */
export function createWaterfallGeometry(options: {
  readonly width?: number;
  readonly height?: number;
  readonly segmentsX?: number;
  readonly segmentsY?: number;
  readonly poolRadius?: number;
} = {}): WaterfallGeometryData {
  const width = Math.max(0.2, Number.isFinite(options.width) ? options.width! : 4.0);
  const height = Math.max(0.5, Number.isFinite(options.height) ? options.height! : 8.0);
  const segX = clamp(Math.floor(options.segmentsX ?? 16), 4, 64);
  const segY = clamp(Math.floor(options.segmentsY ?? 20), 4, 64);
  const poolRadius = Math.max(width * 0.45, Number.isFinite(options.poolRadius) ? options.poolRadius! : width * 0.85);

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const layers: number[] = [];
  const idx: number[] = [];

  const pushVert = (
    px: number, py: number, pz: number,
    nx: number, ny: number, nz: number,
    u: number, v: number, layer: number
  ): number => {
    const l = Math.hypot(nx, ny, nz) || 1;
    const id = pos.length / 3;
    pos.push(px, py, pz);
    norm.push(nx / l, ny / l, nz / l);
    uv.push(u, v);
    layers.push(layer);
    return id;
  };

  // Curtain 0 (inner aerated core) & Curtain 1 (outer parabolic spray veil).
  for (let curtain = 0; curtain < 2; curtain += 1) {
    const baseVertex = pos.length / 3;
    const zOffset = curtain === 0 ? 0.0 : 0.24;
    const widthScale = curtain === 0 ? 0.94 : 1.06;
    const forwardThrow = Math.min(height * 0.24, 2.2) + zOffset;

    for (let iy = 0; iy <= segY; iy += 1) {
      const v = iy / segY; // 0 = base plunge, 1 = top crest lip
      const drop = 1 - v;  // 0 = crest, 1 = plunge base
      // Parabolic projectile arc as water pours over the cliff crest.
      const zCurve = Math.sqrt(Math.max(drop, 0)) * forwardThrow;
      const y = v * height;
      const ny = v > 0.82 ? (v - 0.82) / 0.18 : 0.12;
      const nz = 1.0 - ny * 0.45;
      const spread = 1 + 0.14 * drop * (curtain === 1 ? 1.35 : 0.75);

      for (let ix = 0; ix <= segX; ix += 1) {
        const u = ix / segX;
        const x = (u - 0.5) * width * widthScale * spread;
        const archZ = zCurve + Math.cos((u - 0.5) * Math.PI) * (0.18 + 0.12 * curtain);
        pushVert(x, y, archZ, (u - 0.5) * 0.25, ny, nz, u, v, curtain);
      }
    }

    const rowStride = segX + 1;
    for (let iy = 0; iy < segY; iy += 1) {
      for (let ix = 0; ix < segX; ix += 1) {
        const a = baseVertex + iy * rowStride + ix;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
  }

  // Layer 2: Horizontal plunge-pool boiling foam disc centered where the curtain impacts y = 0.
  const poolCenterZ = Math.min(height * 0.24, 2.2) + 0.18;
  const ringSegs = 24;
  const centerId = pushVert(0, 0.04, poolCenterZ, 0, 1, 0, 0.5, 0.5, 2);
  const ringStart = pos.length / 3;
  for (let r = 0; r <= ringSegs; r += 1) {
    const a = (r / ringSegs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pushVert(
      ca * poolRadius,
      0.03,
      poolCenterZ + sa * poolRadius * 0.72,
      0, 1, 0,
      0.5 + ca * 0.5,
      0.5 + sa * 0.5,
      2
    );
  }
  for (let r = 0; r < ringSegs; r += 1) {
    idx.push(centerId, ringStart + r, ringStart + r + 1);
  }

  return {
    positions: Float32Array.from(pos),
    normals: Float32Array.from(norm),
    uvs: Float32Array.from(uv),
    curtainLayers: Float32Array.from(layers),
    indices: Uint32Array.from(idx),
    vertexCount: pos.length / 3,
    triangleCount: idx.length / 3
  };
}

export interface WaterfallShaderOptions {
  readonly label?: string;
}

const WATERFALL_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_modelMatrix", kind: "mat4" },
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_time", kind: "float" },
  { name: "u_waterfallParams", kind: "vec4" }, // [flowSpeed, width, height, mistStrength]
  { name: "u_waterColor", kind: "vec3" },
  { name: "u_foamColor", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" }
];

const WATERFALL_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.waterfall — dual WebGL2 + WebGPU two-curtain waterfall + plunge-pool foam marker.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_curtainLayer;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform float u_time;
uniform vec4 u_waterfallParams; // [flowSpeed, width, height, mistStrength]

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out float v_layer;

void main() {
  vec3 localPos = a_position;
  float speed = max(u_waterfallParams.x, 0.2);

  // Subtle tumbling wave billow on the two vertical curtains; gentle boiling heave on plunge pool.
  if (a_curtainLayer < 1.5) {
    float drop = 1.0 - a_uv.y;
    float curtainSpeed = speed * (a_curtainLayer > 0.5 ? 1.28 : 0.92);
    float wave = sin(a_uv.y * 14.0 + u_time * curtainSpeed * 5.5 + a_uv.x * 9.0)
               + 0.5 * cos(a_uv.y * 23.0 + u_time * curtainSpeed * 7.8 - a_uv.x * 13.0);
    float amp = (0.045 + 0.04 * a_curtainLayer) * smoothstep(0.0, 0.25, drop);
    localPos += a_normal * (wave * amp);
  } else {
    float r = length((a_uv - 0.5) * 2.0);
    float boil = sin(r * 18.0 - u_time * speed * 6.5) * 0.045 * (1.0 - r);
    localPos.y += boil;
  }

  vec4 world4 = u_modelMatrix * vec4(localPos, 1.0);
  v_worldPos = world4.xyz;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  v_layer = a_curtainLayer;
  gl_Position = u_viewProjection * world4;
}
`;

const WATERFALL_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.waterfall — dual WebGL2 + WebGPU two-curtain waterfall + plunge-pool foam marker.

in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in float v_layer;

uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_waterfallParams; // [flowSpeed, width, height, mistStrength]
uniform vec3 u_waterColor;
uniform vec3 u_foamColor;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;

out vec4 o_color;

float a3dWfHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float a3dWfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dWfHash(i), a3dWfHash(i + vec2(1.0, 0.0)), u.x),
    mix(a3dWfHash(i + vec2(0.0, 1.0)), a3dWfHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float a3dWfFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * a3dWfNoise(p);
    p = p * 2.05 + vec2(5.7, 3.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  float speed = max(u_waterfallParams.x, 0.2);
  float mistStrength = clamp(u_waterfallParams.w, 0.0, 1.5);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  float ndl = max(dot(N, L), 0.0);

  if (v_layer >= 1.5) {
    // Plunge-pool boiling concentric foam disc & rising mist halo.
    vec2 centered = (v_uv - 0.5) * 2.0;
    float r = length(centered);
    if (r > 1.0) discard;
    float angle = atan(centered.y, centered.x);
    float ringWave = 0.5 + 0.5 * sin(r * 16.0 - u_time * speed * 5.2 + a3dWfNoise(centered * 4.5) * 3.0);
    float bubbles = a3dWfFbm(vec2(angle * 2.2, r * 7.0 - u_time * speed * 1.9));
    float coreBoil = (1.0 - smoothstep(0.18, 0.92, r)) * (0.55 + 0.45 * bubbles);
    float ringFoam = smoothstep(0.45, 0.85, ringWave * bubbles) * (1.0 - smoothstep(0.55, 1.0, r));
    float foamMask = clamp(coreBoil + ringFoam * 0.85 + mistStrength * 0.18 * (1.0 - r), 0.0, 1.0);
    vec3 col = mix(u_waterColor, u_foamColor, foamMask);
    col = col * (u_skyColor * 0.42 + u_sunColor * (0.45 + 0.55 * ndl)) + u_skyColor * fresnel * 0.35;
    float alpha = clamp(foamMask * (1.0 - smoothstep(0.68, 1.0, r)), 0.0, 0.96);
    if (alpha < 0.02) discard;
    o_color = vec4(col, alpha);
    return;
  }

  // Two-curtain falling cascade: inner aerated core (0) + outer spray veil (1).
  float isOuter = step(0.5, v_layer);
  float drop = 1.0 - v_uv.y;
  float accel = mix(0.85, 1.35, sqrt(clamp(drop, 0.0, 1.0)));
  float scroll = u_time * speed * mix(1.0, 1.38, isOuter);

  // Stretched domain-warped vertical water ribbons.
  vec2 uvPrimary = vec2(v_uv.x * mix(7.5, 11.0, isOuter), v_uv.y * 2.6 + scroll * accel);
  vec2 uvSecondary = vec2(v_uv.x * 16.0 + 3.1, v_uv.y * 4.2 + scroll * 1.55);
  float streakA = a3dWfFbm(uvPrimary);
  float streakB = a3dWfFbm(uvSecondary + vec2(streakA * 0.65, 0.0));
  float streaks = streakA * 0.6 + streakB * 0.4;

  // Crest lip shimmer at top + aerated splash foam at plunge base.
  float crestFoam = smoothstep(0.86, 0.99, v_uv.y) * (0.65 + 0.35 * streakB);
  float plungeFoam = (1.0 - smoothstep(0.0, 0.28, v_uv.y)) * (0.65 + 0.35 * streakA) * (0.8 + 0.35 * mistStrength);
  float edgeFeather = smoothstep(0.0, 0.14, v_uv.x) * smoothstep(1.0, 0.86, v_uv.x);
  float foamAmount = clamp(smoothstep(mix(0.46, 0.38, isOuter), 0.82, streaks) + crestFoam * 0.75 + plungeFoam * 0.85, 0.0, 1.0);

  vec3 baseWater = mix(u_waterColor * 0.82, u_waterColor * 1.18, streakA);
  vec3 col = mix(baseWater, u_foamColor, foamAmount);
  vec3 H = normalize(L + V);
  float glint = pow(max(dot(N, H), 0.0), 48.0) * (0.35 + 0.45 * crestFoam);
  col = col * (u_skyColor * 0.42 + u_sunColor * (0.42 + 0.58 * ndl)) + u_sunColor * glint + u_skyColor * fresnel * 0.28;

  float baseAlpha = mix(0.86, 0.56, isOuter);
  float alpha = clamp((baseAlpha * (0.55 + 0.45 * streaks) + foamAmount * 0.38) * edgeFeather, 0.0, 0.98);
  if (alpha < 0.02) discard;
  o_color = vec4(col, alpha);
}
`;

const WATERFALL_VARYINGS_WGSL = /* wgsl */ `
struct WaterfallVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) layer: f32,
};`;

const WATERFALL_VERT_WGSL = /* wgsl */ `
// prd10.waterfall — dual WebGL2 + WebGPU two-curtain waterfall + plunge-pool foam marker.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${WATERFALL_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_curtainLayer: f32
) -> WaterfallVarying {
  var out: WaterfallVarying;
  var localPos = a_position;
  let speed = max(aura.u_waterfallParams.x, 0.2);

  if (a_curtainLayer < 1.5) {
    let drop = 1.0 - a_uv.y;
    let curtainSpeed = speed * select(0.92, 1.28, a_curtainLayer > 0.5);
    let wave = sin(a_uv.y * 14.0 + aura.u_time * curtainSpeed * 5.5 + a_uv.x * 9.0)
             + 0.5 * cos(a_uv.y * 23.0 + aura.u_time * curtainSpeed * 7.8 - a_uv.x * 13.0);
    let amp = (0.045 + 0.04 * a_curtainLayer) * smoothstep(0.0, 0.25, drop);
    localPos = localPos + a_normal * (wave * amp);
  } else {
    let r = length((a_uv - vec2<f32>(0.5)) * 2.0);
    let boil = sin(r * 18.0 - aura.u_time * speed * 6.5) * 0.045 * (1.0 - r);
    localPos = vec3<f32>(localPos.x, localPos.y + boil, localPos.z);
  }

  let world4 = aura.u_modelMatrix * vec4<f32>(localPos, 1.0);
  let m3 = mat3x3<f32>(
    aura.u_modelMatrix[0].xyz,
    aura.u_modelMatrix[1].xyz,
    aura.u_modelMatrix[2].xyz
  );
  out.worldPos = world4.xyz;
  out.normal = normalize(m3 * a_normal);
  out.uv = a_uv;
  out.layer = a_curtainLayer;
  let clip = aura.u_viewProjection * world4;
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const WATERFALL_FRAG_WGSL = /* wgsl */ `
// prd10.waterfall — dual WebGL2 + WebGPU two-curtain waterfall + plunge-pool foam marker.
/* @aura3d-bindings */
${WATERFALL_VARYINGS_WGSL}

fn a3dWfHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn a3dWfNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(a3dWfHash(i), a3dWfHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(a3dWfHash(i + vec2<f32>(0.0, 1.0)), a3dWfHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn a3dWfFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) {
    v = v + a * a3dWfNoise(p);
    p = p * 2.05 + vec2<f32>(5.7, 3.3);
    a = a * 0.5;
  }
  return v;
}

@fragment fn fs_main(
  in: WaterfallVarying,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let N = normalize(select(-in.normal, in.normal, frontFacing));
  let V = normalize(aura.u_cameraPosition - in.worldPos);
  let L = normalize(aura.u_sunDirection);
  let speed = max(aura.u_waterfallParams.x, 0.2);
  let mistStrength = clamp(aura.u_waterfallParams.w, 0.0, 1.5);
  let fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  let ndl = max(dot(N, L), 0.0);

  if (in.layer >= 1.5) {
    let centered = (in.uv - vec2<f32>(0.5)) * 2.0;
    let r = length(centered);
    if (r > 1.0) { discard; }
    let angle = atan2(centered.y, centered.x);
    let ringWave = 0.5 + 0.5 * sin(r * 16.0 - aura.u_time * speed * 5.2 + a3dWfNoise(centered * 4.5) * 3.0);
    let bubbles = a3dWfFbm(vec2<f32>(angle * 2.2, r * 7.0 - aura.u_time * speed * 1.9));
    let coreBoil = (1.0 - smoothstep(0.18, 0.92, r)) * (0.55 + 0.45 * bubbles);
    let ringFoam = smoothstep(0.45, 0.85, ringWave * bubbles) * (1.0 - smoothstep(0.55, 1.0, r));
    let foamMask = clamp(coreBoil + ringFoam * 0.85 + mistStrength * 0.18 * (1.0 - r), 0.0, 1.0);
    var col = mix(aura.u_waterColor, aura.u_foamColor, foamMask);
    col = col * (aura.u_skyColor * 0.42 + aura.u_sunColor * (0.45 + 0.55 * ndl)) + aura.u_skyColor * fresnel * 0.35;
    let alpha = clamp(foamMask * (1.0 - smoothstep(0.68, 1.0, r)), 0.0, 0.96);
    if (alpha < 0.02) { discard; }
    return vec4<f32>(col, alpha);
  }

  let isOuter = step(0.5, in.layer);
  let drop = 1.0 - in.uv.y;
  let accel = mix(0.85, 1.35, sqrt(clamp(drop, 0.0, 1.0)));
  let scroll = aura.u_time * speed * mix(1.0, 1.38, isOuter);

  let uvPrimary = vec2<f32>(in.uv.x * mix(7.5, 11.0, isOuter), in.uv.y * 2.6 + scroll * accel);
  let uvSecondary = vec2<f32>(in.uv.x * 16.0 + 3.1, in.uv.y * 4.2 + scroll * 1.55);
  let streakA = a3dWfFbm(uvPrimary);
  let streakB = a3dWfFbm(uvSecondary + vec2<f32>(streakA * 0.65, 0.0));
  let streaks = streakA * 0.6 + streakB * 0.4;

  let crestFoam = smoothstep(0.86, 0.99, in.uv.y) * (0.65 + 0.35 * streakB);
  let plungeFoam = (1.0 - smoothstep(0.0, 0.28, in.uv.y)) * (0.65 + 0.35 * streakA) * (0.8 + 0.35 * mistStrength);
  let edgeFeather = smoothstep(0.0, 0.14, in.uv.x) * smoothstep(1.0, 0.86, in.uv.x);
  let foamAmount = clamp(smoothstep(mix(0.46, 0.38, isOuter), 0.82, streaks) + crestFoam * 0.75 + plungeFoam * 0.85, 0.0, 1.0);

  let baseWater = mix(aura.u_waterColor * 0.82, aura.u_waterColor * 1.18, streakA);
  var col = mix(baseWater, aura.u_foamColor, foamAmount);
  let H = normalize(L + V);
  let glint = pow(max(dot(N, H), 0.0), 48.0) * (0.35 + 0.45 * crestFoam);
  col = col * (aura.u_skyColor * 0.42 + aura.u_sunColor * (0.42 + 0.58 * ndl)) + aura.u_sunColor * glint + aura.u_skyColor * fresnel * 0.28;

  let baseAlpha = mix(0.86, 0.56, isOuter);
  let alpha = clamp((baseAlpha * (0.55 + 0.45 * streaks) + foamAmount * 0.38) * edgeFeather, 0.0, 0.98);
  if (alpha < 0.02) { discard; }
  return vec4<f32>(col, alpha);
}
`;

/**
 * Dual WebGL2 (GLSL 300 es) + WebGPU (WGSL) `ShaderSources` for the two-curtain
 * animated waterfall + boiling plunge-pool foam primitive.
 */
export function createWaterfallShaderSources(options: WaterfallShaderOptions = {}): ShaderSources {
  return {
    label: options.label ?? "prd10-waterfall",
    marker: "prd10.waterfall",
    vertex: WATERFALL_VERT_GLSL,
    fragment: WATERFALL_FRAG_GLSL,
    webgpu: {
      vertex: WATERFALL_VERT_WGSL,
      fragment: WATERFALL_FRAG_WGSL
    },
    portableBindings: WATERFALL_PORTABLE_BINDINGS
  };
}
