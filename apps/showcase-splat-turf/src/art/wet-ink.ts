/**
 * Wet-ink GPU splat surface, 3D broadcast-crisp LUT grading, and 32-frame ink-droplet flipbook shader
 * for Splat Turf (WP-17 + 6.3.0 Persistent Ground Trails upgrade):
 * - Single static corridor ribbon backed by `createGpuSplatMap` (`texture.data` RGBA8), companion
 *   wetness-drying atlas (glossy liquid clearcoat -> satin cured acrylic), and 24-slot GPU expanding
 *   impact ripples (`blendi/inkwave`, MIT), with paired GLSL 300 es + WGSL stages.
 * - C2 cubic B-spline smooth reconstruction and raised 3D wet-meniscus clearcoat rim perturbation.
 */
import { texture } from "@aura3d/engine";
import { createFlipbookAtlas, createGradingLut, type FlipbookAtlasSpec } from "@aura3d/engine/game";
import { dualWetInkSurfaceSpec } from "../../../showcase-port-shared/dual-shaders";
import {
  WGSL_CLIP,
  WGSL_POW,
  WGSL_SHOULDER,
  WGSL_SRGB,
  createGpuSplatMap,
  wgslStage,
  type CustomSpec,
  type MeshData,
  type Rgb
} from "../../../../examples/shared/runner-kit/index";
import type { Haze } from "./haze";

export { dualWetInkSurfaceSpec };

type TextureHandle = ReturnType<typeof texture.data>;

/** Splat-map resolution: 16 texels per 1 m lane (6 lanes = 96) x 2 texels per 1 m row (1,200 m = 2,400). */
export const SPLAT_TEXELS_PER_COL = 16;
export const SPLAT_TEXELS_PER_ROW = 2;
export const SPLAT_BASE_RGBA = [247, 244, 236, 0] as const;
export const SPLAT_WASH_RGBA = [186, 244, 248, 148] as const;

/** 24-slot GPU expanding impact ripple ring capacity and sliding Z window span (metres). */
export const TURF_MAX_RIPPLES = 24;
export const TURF_RIPPLE_WINDOW_Z = 32;
export const TURF_RIPPLE_MAX_RADIUS = 4.5;
export const TURF_DRY_SECONDS = 9.0;
export const TURF_RIPPLE_DURATION_SECONDS = 1.25;

interface TurfRippleSlot {
  localX: number;
  localZ: number;
  birthTime: number;
  radius: number;
  strength: number;
  active: boolean;
}

export interface TurfSplatSurface {
  readonly splat: ReturnType<typeof createGpuSplatMap>;
  readonly texture: TextureHandle;
  readonly wetnessTexture: TextureHandle;
  readonly rippleTexture: TextureHandle;
  readonly gradingLut: TextureHandle;
  readonly inkAtlas: FlipbookAtlasSpec;
  readonly rows: number;
  readonly cols: number;
  readonly activeRippleCount: number;
  clearAll(): void;
  writeCell(row: number, col: number, state: number, paintRgba: readonly [number, number, number, number]): void;
  triggerRipple(localX: number, localZ: number, radius?: number, strength?: number, nowSeconds?: number): void;
  stepWetness(dt: number, nowSeconds?: number, anchorZ?: number): void;
  flush(): void;
}

/**
 * Allocates the persistent RGBA8 GPU splat map (`96 x 2400`), companion wetness drying atlas (`cols x rows`),
 * 24-slot expanding ripple map (`24 x 1`), broadcast-crisp 3D strip LUT, and 32-frame ink-droplet flipbook atlas.
 * Mutates `splat.pixels` in place and flags `texture.needsUpdate = true` strictly on frames where at least one cell
 * changed (`texture.data` retains `splat.pixels` by reference, so the re-upload carries the painted bytes).
 */
export function createTurfSplatSurface(rows: number, cols: number): TurfSplatSurface {
  const width = cols * SPLAT_TEXELS_PER_COL;
  const height = rows * SPLAT_TEXELS_PER_ROW;
  const splat = createGpuSplatMap({ width, height, baseRgba: SPLAT_BASE_RGBA });
  const splatTex = texture.data({
    data: splat.pixels,
    width,
    height,
    // Raw sRGB bytes: both wet-ink stages decode with srgbToLin(splat.rgb) themselves, so an "srgb"
    // (rgba8unorm-srgb / SRGB8_ALPHA8) texture would decode twice and crush the team colours.
    colorSpace: "linear"
  });
  splatTex.wrapS = "clamp";
  splatTex.wrapT = "clamp";
  splatTex.minFilter = "linear";
  splatTex.magFilter = "linear";

  // Companion wetness-drying atlas (`cols x rows`, linear RGBA8):
  // R = drying wetness [0..255] (1 = fresh liquid clearcoat, 0 = cured satin acrylic),
  // G = edge freshness flash, B = micro-sheen variation, A = 255.
  const cellCount = rows * cols;
  const wetnessFloat = new Float32Array(cellCount);
  const wetnessPixels = new Uint8Array(cellCount * 4);
  for (let i = 0; i < cellCount; i += 1) {
    const o = i * 4;
    wetnessPixels[o + 2] = 128;
    wetnessPixels[o + 3] = 255;
  }
  const wetnessTex = texture.data({
    data: wetnessPixels,
    width: cols,
    height: rows,
    colorSpace: "linear"
  });
  wetnessTex.wrapS = "clamp";
  wetnessTex.wrapT = "clamp";
  wetnessTex.minFilter = "linear";
  wetnessTex.magFilter = "linear";

  // 24-slot GPU expanding impact ripple ring texture (`24 x 1` RGBA8):
  // R = normalized lane X in [0..1], G = normalized relative Z in sliding 32 m window,
  // B = life [1..254] while active (0 = inactive), A = maxRadius / 4.5 m.
  const ripplePixels = new Uint8Array(TURF_MAX_RIPPLES * 4);
  const rippleTex = texture.data({
    data: ripplePixels,
    width: TURF_MAX_RIPPLES,
    height: 1,
    colorSpace: "linear"
  });
  rippleTex.wrapS = "clamp";
  rippleTex.wrapT = "clamp";
  rippleTex.minFilter = "nearest";
  rippleTex.magFilter = "nearest";

  const rippleSlots: TurfRippleSlot[] = Array.from({ length: TURF_MAX_RIPPLES }, () => ({
    localX: 0,
    localZ: 0,
    birthTime: -1000,
    radius: 1.2,
    strength: 0,
    active: false
  }));

  const lut = createGradingLut("broadcast-crisp", 16);
  lut.texture.wrapS = "clamp";
  lut.texture.wrapT = "clamp";
  lut.texture.minFilter = "linear";
  lut.texture.magFilter = "linear";
  const inkAtlas = createFlipbookAtlas("ink", [255, 255, 255]);
  inkAtlas.texture.wrapS = "clamp";
  inkAtlas.texture.wrapT = "clamp";
  inkAtlas.texture.minFilter = "linear";
  inkAtlas.texture.magFilter = "linear";

  let dirty = true;
  let wetnessDirty = true;
  let rippleDirty = true;
  let hasWetCells = false;
  let rippleCursor = 0;
  let activeRipples = 0;
  let clockSeconds = 0;
  let lastAnchorZ = 0;

  function packRipples(now: number, anchorZ: number): void {
    const halfW = cols * 0.5;
    const invDur = 1 / TURF_RIPPLE_DURATION_SECONDS;
    let live = 0;
    let changed = false;

    for (let i = 0; i < TURF_MAX_RIPPLES; i += 1) {
      const slot = rippleSlots[i]!;
      const o = i * 4;
      if (!slot.active) {
        if (ripplePixels[o + 2] !== 0 || ripplePixels[o + 3] !== 0) {
          ripplePixels[o] = 0;
          ripplePixels[o + 1] = 0;
          ripplePixels[o + 2] = 0;
          ripplePixels[o + 3] = 0;
          changed = true;
        }
        continue;
      }

      const age = now - slot.birthTime;
      const relZ = slot.localZ - anchorZ;
      if (age < -0.05 || age >= TURF_RIPPLE_DURATION_SECONDS || Math.abs(relZ) > TURF_RIPPLE_WINDOW_Z * 0.5) {
        slot.active = false;
        ripplePixels[o] = 0;
        ripplePixels[o + 1] = 0;
        ripplePixels[o + 2] = 0;
        ripplePixels[o + 3] = 0;
        changed = true;
        continue;
      }

      live += 1;
      const ageNorm = Math.min(1, Math.max(0, age * invDur));
      const uByte = Math.round(Math.min(1, Math.max(0, (slot.localX + halfW) / cols)) * 255);
      const vByte = Math.round(Math.min(1, Math.max(0, relZ / TURF_RIPPLE_WINDOW_Z + 0.5)) * 255);
      const lifeByte = Math.max(1, Math.min(254, Math.round(ageNorm * 253) + 1));
      const radByte = Math.max(1, Math.min(255, Math.round((slot.radius / TURF_RIPPLE_MAX_RADIUS) * 255)));

      if (
        ripplePixels[o] !== uByte ||
        ripplePixels[o + 1] !== vByte ||
        ripplePixels[o + 2] !== lifeByte ||
        ripplePixels[o + 3] !== radByte
      ) {
        ripplePixels[o] = uByte;
        ripplePixels[o + 1] = vByte;
        ripplePixels[o + 2] = lifeByte;
        ripplePixels[o + 3] = radByte;
        changed = true;
      }
    }

    activeRipples = live;
    if (changed) rippleDirty = true;
  }

  function clearAll(): void {
    splat.clear(SPLAT_BASE_RGBA);
    wetnessFloat.fill(0);
    for (let i = 0; i < cellCount; i += 1) {
      const o = i * 4;
      wetnessPixels[o] = 0;
      wetnessPixels[o + 1] = 0;
      wetnessPixels[o + 2] = 128;
      wetnessPixels[o + 3] = 255;
    }
    ripplePixels.fill(0);
    for (const slot of rippleSlots) {
      slot.active = false;
      slot.strength = 0;
      slot.birthTime = -1000;
    }
    hasWetCells = false;
    activeRipples = 0;
    dirty = true;
    wetnessDirty = true;
    rippleDirty = true;
  }

  function writeCell(row: number, col: number, state: number, paintRgba: readonly [number, number, number, number]): void {
    const x0 = col * SPLAT_TEXELS_PER_COL;
    const y0 = row * SPLAT_TEXELS_PER_ROW;
    const pixels = splat.pixels;
    const rgba = state === 1 ? paintRgba : state === 2 ? SPLAT_WASH_RGBA : SPLAT_BASE_RGBA;

    for (let dy = 0; dy < SPLAT_TEXELS_PER_ROW; dy += 1) {
      const y = y0 + dy;
      if (y < 0 || y >= height) continue;
      const wobble = Math.sin((row * 2 + dy) * 1.9 + col * 2.7) * 0.85;
      for (let dx = 0; dx < SPLAT_TEXELS_PER_COL; dx += 1) {
        const idx = (y * width + (x0 + dx)) * 4;
        if (state === 0) {
          pixels[idx] = SPLAT_BASE_RGBA[0];
          pixels[idx + 1] = SPLAT_BASE_RGBA[1];
          pixels[idx + 2] = SPLAT_BASE_RGBA[2];
          pixels[idx + 3] = 0;
          continue;
        }
        // Keep a crisp 1.4-texel gesso gutter between adjacent lanes unless wobbled by a wet roller bulge.
        const distFromCenter = Math.abs(dx + 0.5 - SPLAT_TEXELS_PER_COL * 0.5);
        const halfWidth = state === 1 ? 6.45 + wobble : 7.1;
        const coverage = Math.min(1, Math.max(0, (halfWidth - distFromCenter) * 0.85 + 0.5));
        const alpha = Math.round(rgba[3] * coverage);
        pixels[idx] = rgba[0];
        pixels[idx + 1] = rgba[1];
        pixels[idx + 2] = rgba[2];
        pixels[idx + 3] = alpha;
      }
    }

    if (row >= 0 && row < rows && col >= 0 && col < cols) {
      const cellIdx = row * cols + col;
      const wIdx = cellIdx * 4;
      if (state === 0) {
        wetnessFloat[cellIdx] = 0;
        wetnessPixels[wIdx] = 0;
        wetnessPixels[wIdx + 1] = 0;
      } else {
        const freshWet = state === 1 ? 1.0 : 0.72;
        wetnessFloat[cellIdx] = freshWet;
        wetnessPixels[wIdx] = Math.round(freshWet * 255);
        wetnessPixels[wIdx + 1] = state === 1 ? 255 : 180;
        const sheenVar = Math.round((0.5 + 0.42 * Math.sin(row * 1.7 + col * 3.3)) * 255);
        wetnessPixels[wIdx + 2] = sheenVar;
        hasWetCells = true;
      }
      wetnessDirty = true;
    }

    dirty = true;
  }

  function triggerRipple(localX: number, localZ: number, radius = 1.6, strength = 1.0, nowSeconds?: number): void {
    if (!Number.isFinite(localX) || !Number.isFinite(localZ)) return;
    const birth = nowSeconds !== undefined && Number.isFinite(nowSeconds) ? nowSeconds : clockSeconds;
    const clampedRadius = Math.min(TURF_RIPPLE_MAX_RADIUS, Math.max(0.3, Number.isFinite(radius) ? radius : 1.6));
    const clampedStrength = Math.min(2, Math.max(0, Number.isFinite(strength) ? strength : 1.0));
    if (clampedStrength <= 0) return;

    let slotIdx = -1;
    for (let i = 0; i < TURF_MAX_RIPPLES; i += 1) {
      if (!rippleSlots[i]!.active) {
        slotIdx = i;
        break;
      }
    }
    if (slotIdx < 0) {
      slotIdx = rippleCursor;
      rippleCursor = (rippleCursor + 1) % TURF_MAX_RIPPLES;
    }

    const slot = rippleSlots[slotIdx]!;
    slot.localX = localX;
    slot.localZ = localZ;
    slot.birthTime = birth;
    slot.radius = clampedRadius;
    slot.strength = clampedStrength;
    slot.active = true;
    packRipples(Math.max(clockSeconds, birth), lastAnchorZ);
  }

  function stepWetness(dt: number, nowSeconds?: number, anchorZ = lastAnchorZ): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.25, dt) : 0;
    if (nowSeconds !== undefined && Number.isFinite(nowSeconds)) {
      clockSeconds = nowSeconds;
    } else {
      clockSeconds += safeDt;
    }
    if (Number.isFinite(anchorZ)) {
      lastAnchorZ = anchorZ;
    }

    if (hasWetCells && safeDt > 0) {
      const decay = safeDt / TURF_DRY_SECONDS;
      let anyWet = false;
      let changed = false;
      for (let i = 0; i < cellCount; i += 1) {
        const w = wetnessFloat[i]!;
        if (w <= 0) continue;
        const next = w > decay ? w - decay : 0;
        wetnessFloat[i] = next;
        if (next > 0) anyWet = true;
        const byte = Math.round(next * 255);
        const o = i * 4;
        if (wetnessPixels[o] !== byte) {
          wetnessPixels[o] = byte;
          wetnessPixels[o + 1] = Math.round(next * next * 255);
          changed = true;
        }
      }
      hasWetCells = anyWet;
      if (changed) wetnessDirty = true;
    }

    if (activeRipples > 0) {
      packRipples(clockSeconds, lastAnchorZ);
    }
  }

  function flush(): void {
    if (dirty) {
      splatTex.needsUpdate = true;
      dirty = false;
    }
    if (wetnessDirty) {
      wetnessTex.needsUpdate = true;
      wetnessDirty = false;
    }
    if (rippleDirty) {
      rippleTex.needsUpdate = true;
      rippleDirty = false;
    }
  }

  return {
    splat,
    texture: splatTex,
    wetnessTexture: wetnessTex,
    rippleTexture: rippleTex,
    gradingLut: lut.texture,
    inkAtlas,
    rows,
    cols,
    get activeRippleCount() { return activeRipples; },
    clearAll,
    writeCell,
    triggerRipple,
    stepWetness,
    flush
  };
}

/** Static subdivided ribbon covering `[x: -3..3, z: 0..-runLength]` with UVs `[0..1] x [0..1]`. */
export function paintRibbonMesh(runLength: number, lanes = 6, zSubdivisions = 300): MeshData {
  const halfW = lanes * 0.5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= zSubdivisions; iz += 1) {
    const v = iz / zSubdivisions;
    const z = -v * runLength;
    positions.push(-halfW, 0, z, halfW, 0, z);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, v, 1, v);
  }
  for (let iz = 0; iz < zSubdivisions; iz += 1) {
    const a = iz * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  return { positions, normals, uvs, indices };
}

const WET_INK_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out vec3 vLocal;
void main() {
  vUv = uv;
  vLocal = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const WET_INK_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WetInkVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vLocal: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> WetInkVarying {
  var out: WetInkVarying;
  out.vUv = a_uv;
  out.vLocal = a_position;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const WET_INK_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
in vec3 vLocal;
out vec4 outColor;

vec3 srgbToLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 linToSrgb(vec3 c) {
  vec3 x = max(c, vec3(0.0));
  return mix(x * 12.92, 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), x));
}
vec3 shoulderRoll(vec3 c) {
  const float k = 0.84;
  vec3 over = max(c - vec3(k), vec3(0.0));
  return min(c, vec3(k)) + (1.0 - k) * (vec3(1.0) - exp(-over / (1.0 - k)));
}
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// Fast 4-tap C2 cubic B-spline alpha reconstruction (MIT blendi/inkwave) for smooth organic curves.
float sampleSplatAlphaBSpline(vec2 uv, vec2 texSize) {
  vec2 invSize = 1.0 / max(texSize, vec2(1.0));
  vec2 coord = uv * texSize - 0.5;
  vec2 f = fract(coord);
  vec2 base = coord - f;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (-f3 + 3.0 * f2 - 3.0 * f + 1.0) / 6.0;
  vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
  vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (base - 0.5 + w1 / max(g0, vec2(1e-5))) * invSize;
  vec2 h1 = (base + 1.5 + w3 / max(g1, vec2(1e-5))) * invSize;
  float a00 = texture(splatMap, vec2(h0.x, h0.y)).a;
  float a10 = texture(splatMap, vec2(h1.x, h0.y)).a;
  float a01 = texture(splatMap, vec2(h0.x, h1.y)).a;
  float a11 = texture(splatMap, vec2(h1.x, h1.y)).a;
  return mix(mix(a11, a01, g0.x), mix(a10, a00, g0.x), g0.y);
}
// 24-slot GPU expanding impact ripples relative to corridorMeta.z (sliding 32 m window around roller).
vec3 evalTurfRipples(vec2 localXZ, float lanes, float anchorZ) {
  vec2 slope = vec2(0.0);
  float ringGlow = 0.0;
  float halfW = lanes * 0.5;
  for (int i = 0; i < 24; i++) {
    float slotU = (float(i) + 0.5) / 24.0;
    vec4 slot = texture(rippleMap, vec2(slotU, 0.5));
    if (slot.z <= 0.002 || slot.w <= 0.002) continue;
    float ageNorm = clamp((slot.z * 255.0 - 1.0) / 253.0, 0.0, 1.0);
    float maxR = slot.w * 4.5;
    vec2 center = vec2(slot.x * lanes - halfW, anchorZ + (slot.y - 0.5) * 32.0);
    vec2 rel = localXZ - center;
    float dist = length(rel);
    if (dist > maxR * 1.45) continue;
    float front = maxR * (0.16 + 0.84 * sqrt(ageNorm));
    float bandW = max(0.18, maxR * (0.18 + 0.10 * ageNorm));
    float envX = (dist - front) / bandW;
    float env = exp(-envX * envX);
    float decay = (1.0 - ageNorm) * (1.0 - ageNorm);
    float wave = sin((dist - front) * 16.0 / max(0.4, maxR) - ageNorm * 8.5);
    vec2 dir = rel / max(dist, 0.02);
    slope += dir * (wave * env * decay * 0.68);
    ringGlow += env * decay * (0.5 + 0.5 * cos(envX * 3.14159));
  }
  return vec3(slope, clamp(ringGlow, 0.0, 1.0));
}
vec3 gradeBroadcastLut(vec3 lin) {
  vec3 c = clamp(linToSrgb(lin), vec3(0.0), vec3(1.0));
  float bSlice = c.b * 15.0;
  float b0 = floor(bSlice);
  float b1 = min(15.0, b0 + 1.0);
  float bf = bSlice - b0;
  float uBase = (c.r * 15.0 + 0.5) / 256.0;
  float vCoord = (c.g * 15.0 + 0.5) / 16.0;
  vec3 s0 = texture(gradingLut, vec2(uBase + b0 / 16.0, vCoord)).rgb;
  vec3 s1 = texture(gradingLut, vec2(uBase + b1 / 16.0, vCoord)).rgb;
  return srgbToLin(mix(s0, s1, bf));
}

void main() {
  vec4 splat = texture(splatMap, vUv);
  vec2 texSize = max(splatTexSize, vec2(16.0));
  vec2 invSize = 1.0 / texSize;
  float bsplineAlpha = sampleSplatAlphaBSpline(vUv, texSize);
  float rawAlpha = clamp(mix(splat.a, bsplineAlpha, 0.62), 0.0, 1.0);
  vec3 inkLinear = srgbToLin(splat.rgb);
  vec4 wetSample = texture(wetnessMap, vUv);
  float dryingWet = clamp(wetSample.r, 0.0, 1.0);

  // World-anchored organic paint-roller edge wobble & micro-droplets so painted lanes feel fluid at 120 Hz.
  float laneCoord = vLocal.x + 3.0;
  float laneFrac = fract(laneCoord) - 0.5;
  float laneIdx = floor(laneCoord);
  float seed = laneIdx * 1.73 + 2.9;
  float ripple = 0.042 * sin(vLocal.z * 4.4 + seed) + 0.026 * sin(vLocal.z * 11.3 + seed * 2.1);
  float splatField = rawAlpha - 0.18 * smoothstep(0.32 + ripple, 0.49 + ripple, abs(laneFrac));
  float fw = fwidth(splatField) * 0.85 + 0.018;
  float inkMask = smoothstep(0.28 - fw, 0.34 + fw, splatField);
  float washMask = clamp((1.0 - inkMask) * smoothstep(0.12, 0.48, rawAlpha), 0.0, 1.0);

  // Raised 3D wet slime-gel meniscus lip from B-spline gradient + screen-space thickness derivatives + expanding impact ripples.
  float meniscusScale = corridorMeta.w * (0.86 + 0.68 * dryingWet);
  float meniscusBell = inkMask * (1.0 - smoothstep(0.32, 0.86, splatField));
  float contactShadowRim = smoothstep(0.06, 0.28, splatField) * (1.0 - inkMask);
  float aL = texture(splatMap, clamp(vUv - vec2(invSize.x, 0.0), vec2(0.0), vec2(1.0))).a;
  float aR = texture(splatMap, clamp(vUv + vec2(invSize.x, 0.0), vec2(0.0), vec2(1.0))).a;
  float aD = texture(splatMap, clamp(vUv - vec2(0.0, invSize.y), vec2(0.0), vec2(1.0))).a;
  float aU = texture(splatMap, clamp(vUv + vec2(0.0, invSize.y), vec2(0.0), vec2(1.0))).a;
  vec2 texGrad = vec2(aR - aL, aU - aD) * (2.25 * meniscusScale * inkMask);

  float rib = sin(laneFrac * 36.0 + sin(vLocal.z * 2.7) * 0.65) * 0.036 * inkMask;
  float gelDome = smoothstep(0.30, 0.74, splatField);
  float thickness = inkMask * (0.72 + 0.28 * gelDome) + meniscusBell * 0.22 * meniscusScale + rib;
  float dx = dFdx(thickness);
  float dy = dFdy(thickness);
  vec3 impactRip = evalTurfRipples(vLocal.xz, corridorMeta.x, corridorMeta.z);
  vec2 ripSlope = impactRip.xy * (inkMask * (0.65 + 0.95 * dryingWet) + washMask * 0.5);
  vec3 N = normalize(vNormal + vec3(-dx * 4.1 - texGrad.x - ripSlope.x, 0.0, -dy * 4.1 - texGrad.y - ripSlope.y));

  // Sunlit primed gesso deck with subtle woven mineral grain, 6-lane expansion joints & 25 m gold chalk stretch markers.
  float grain = (h21(floor(vLocal.xz * 26.0)) - 0.5) * 0.032;
  float laneSeam = 1.0 - smoothstep(0.012, 0.034, abs(abs(laneFrac) - 0.5));
  float dash = 0.28 + 0.72 * step(0.56, fract(-vLocal.z * 0.25));
  float expDist = abs(fract(-vLocal.z * 0.2 + 0.5) - 0.5) * 5.0;
  float expJoint = 1.0 - smoothstep(0.015, 0.045, expDist);
  float stretchDist = abs(fract(-vLocal.z * 0.04 + 0.5) - 0.5) * 25.0;
  float stretchLine = (1.0 - smoothstep(0.09, 0.17, stretchDist)) * step(0.5, -vLocal.z);
  vec3 dryBase = clamp(gessoColor + vec3(grain) - vec3(0.075, 0.08, 0.095) * (laneSeam * dash) - vec3(0.055, 0.058, 0.068) * expJoint, vec3(0.0), vec3(1.0));
  vec3 dryGesso = mix(dryBase, vec3(0.92, 0.66, 0.12), stretchLine * 0.78) * (1.0 - 0.18 * contactShadowRim);

  // Thicker slime-gel pigment absorption along the raised meniscus lip + wet-vs-satin saturation shift as paint dries.
  float lipRim = clamp(abs(dx) + abs(dy) + meniscusBell * 0.52, 0.0, 1.0);
  float wetRichness = mix(1.0, 0.89, dryingWet);
  vec3 wetPigment = inkLinear * wetRichness * (0.88 + 0.18 * thickness - 0.14 * lipRim);
  vec3 albedo = mix(dryGesso, inkLinear, washMask * 0.65);
  albedo = mix(albedo, wetPigment, inkMask);

  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = max(dot(N, V), 0.001);
  float ndoth = max(dot(N, H), 0.0);

  // Glossy wet slime-gel clearcoat & raised meniscus specular: mirror-wet clearcoat (~0.03 roughness) on fresh ink,
  // drying smoothly into satin-gloss cured acrylic (~0.20 roughness), contrasting matte primed gesso (~0.68).
  float wetFactor = clamp(inkMask + washMask * 0.48, 0.0, 1.0);
  float glossState = mix(0.42, 1.0, dryingWet) * inkMask + washMask * 0.58;
  float specPower = mix(24.0, mix(96.0, 290.0, dryingWet), wetFactor);
  float specStrength = mix(0.05, mix(0.75, 1.85, dryingWet), wetFactor);
  float spec = pow(ndoth, specPower) * specStrength;
  float broadCoat = pow(ndoth, 24.0) * wetFactor * mix(0.20, 0.36, dryingWet);
  float lipGlint = pow(ndoth, 78.0) * meniscusBell * (0.52 + 0.92 * dryingWet);
  float rippleGlint = pow(ndoth, 108.0) * impactRip.z * wetFactor * (0.45 + 0.88 * dryingWet);
  float fresnel = pow(1.0 - ndotv, 3.6) * glossState;
  float gelSss = inkMask * (0.14 + 0.28 * dryingWet) * (meniscusBell * 0.72 + pow(1.0 - ndotv, 2.2) * 0.38);
  vec3 gelGlow = (inkLinear * 1.28 + vec3(0.03, 0.02, 0.04)) * gelSss;
  vec3 skyReflect = mix(skySheen * 0.65, vec3(0.98, 0.99, 1.0), smoothstep(0.22, 0.82, fresnel)) * fresnel * (0.56 + 0.34 * dryingWet);

  vec3 skyFill = mix(vec3(0.52, 0.62, 0.78), vec3(0.94, 0.97, 1.0), 0.5 * N.y + 0.5);
  vec3 lit = albedo * (skyFill * 0.42 + sunTint * (0.68 * ndotl + 0.16))
    + gelGlow
    + sunTint * (spec + broadCoat + lipGlint + rippleGlint)
    + skyReflect;

  vec3 graded = mix(lit, gradeBroadcastLut(lit), 0.55);
  vec3 rolled = shoulderRoll(graded);
  float dist = length(cameraPosition - vWorld);
  float hz = smoothstep(hazeRange.x, hazeRange.y, dist) * hazeRange.z;
  float ssrRough = mix(0.68, mix(0.20, 0.03, dryingWet), wetFactor);
  a3dWriteSsrMaterial(N, vWorld, ssrRough);
  outColor = vec4(mix(rolled, hazeColor, hz), 1.0);
}`;

const WET_INK_FRAGMENT_WGSL = wgslStage([WGSL_POW, WGSL_SRGB, WGSL_SHOULDER, "#include <a3d_ssr>"], /* wgsl */ `
fn linToSrgb(c: vec3<f32>) -> vec3<f32> {
  let x = max(c, vec3<f32>(0.0));
  return mix(x * 12.92, 1.055 * a3dPow3(x, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), step(vec3<f32>(0.0031308), x));
}
fn h21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, vec3<f32>(p3.y, p3.z, p3.x) + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
fn sampleSplatAlphaBSpline(uv: vec2<f32>, texSize: vec2<f32>) -> f32 {
  let invSize = vec2<f32>(1.0) / max(texSize, vec2<f32>(1.0));
  let coord = uv * texSize - vec2<f32>(0.5);
  let f = fract(coord);
  let base = coord - f;
  let f2 = f * f;
  let f3 = f2 * f;
  let w0 = (-f3 + 3.0 * f2 - 3.0 * f + vec2<f32>(1.0)) / 6.0;
  let w1 = (3.0 * f3 - 6.0 * f2 + vec2<f32>(4.0)) / 6.0;
  let w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + vec2<f32>(1.0)) / 6.0;
  let w3 = f3 / 6.0;
  let g0 = w0 + w1;
  let g1 = w2 + w3;
  let h0 = (base - vec2<f32>(0.5) + w1 / max(g0, vec2<f32>(1e-5))) * invSize;
  let h1 = (base + vec2<f32>(1.5) + w3 / max(g1, vec2<f32>(1e-5))) * invSize;
  let a00 = textureSample(u_splatMapTexture, u_splatMapSampler, vec2<f32>(h0.x, h0.y)).a;
  let a10 = textureSample(u_splatMapTexture, u_splatMapSampler, vec2<f32>(h1.x, h0.y)).a;
  let a01 = textureSample(u_splatMapTexture, u_splatMapSampler, vec2<f32>(h0.x, h1.y)).a;
  let a11 = textureSample(u_splatMapTexture, u_splatMapSampler, vec2<f32>(h1.x, h1.y)).a;
  return mix(mix(a11, a01, g0.x), mix(a10, a00, g0.x), g0.y);
}
fn evalTurfRipples(localXZ: vec2<f32>, lanes: f32, anchorZ: f32) -> vec3<f32> {
  var slope = vec2<f32>(0.0);
  var ringGlow = 0.0;
  let halfW = lanes * 0.5;
  for (var i: i32 = 0; i < 24; i = i + 1) {
    let slotU = (f32(i) + 0.5) / 24.0;
    let slot = textureSampleLevel(u_rippleMapTexture, u_rippleMapSampler, vec2<f32>(slotU, 0.5), 0.0);
    if (slot.z <= 0.002 || slot.w <= 0.002) { continue; }
    let ageNorm = clamp((slot.z * 255.0 - 1.0) / 253.0, 0.0, 1.0);
    let maxR = slot.w * 4.5;
    let center = vec2<f32>(slot.x * lanes - halfW, anchorZ + (slot.y - 0.5) * 32.0);
    let rel = localXZ - center;
    let dist = length(rel);
    if (dist > maxR * 1.45) { continue; }
    let front = maxR * (0.16 + 0.84 * sqrt(ageNorm));
    let bandW = max(0.18, maxR * (0.18 + 0.10 * ageNorm));
    let envX = (dist - front) / bandW;
    let env = exp(-envX * envX);
    let decay = (1.0 - ageNorm) * (1.0 - ageNorm);
    let wave = sin((dist - front) * 16.0 / max(0.4, maxR) - ageNorm * 8.5);
    let dir = rel / max(dist, 0.02);
    slope = slope + dir * (wave * env * decay * 0.68);
    ringGlow = ringGlow + env * decay * (0.5 + 0.5 * cos(envX * 3.14159));
  }
  return vec3<f32>(slope, clamp(ringGlow, 0.0, 1.0));
}
fn gradeBroadcastLut(lin: vec3<f32>) -> vec3<f32> {
  let c = clamp(linToSrgb(lin), vec3<f32>(0.0), vec3<f32>(1.0));
  let bSlice = c.b * 15.0;
  let b0 = floor(bSlice);
  let b1 = min(15.0, b0 + 1.0);
  let bf = bSlice - b0;
  let uBase = (c.r * 15.0 + 0.5) / 256.0;
  let vCoord = (c.g * 15.0 + 0.5) / 16.0;
  let s0 = textureSampleLevel(u_gradingLutTexture, u_gradingLutSampler, vec2<f32>(uBase + b0 / 16.0, vCoord), 0.0).rgb;
  let s1 = textureSampleLevel(u_gradingLutTexture, u_gradingLutSampler, vec2<f32>(uBase + b1 / 16.0, vCoord), 0.0).rgb;
  return srgbToLinear(mix(s0, s1, bf));
}

@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vLocal: vec3<f32>
) -> @location(0) vec4<f32> {
  let splat = textureSample(u_splatMapTexture, u_splatMapSampler, vUv);
  let texSize = max(aura.u_splatTexSize, vec2<f32>(16.0));
  let invSize = vec2<f32>(1.0) / texSize;
  let bsplineAlpha = sampleSplatAlphaBSpline(vUv, texSize);
  let rawAlpha = clamp(mix(splat.a, bsplineAlpha, 0.62), 0.0, 1.0);
  let inkLinear = srgbToLinear(splat.rgb);
  let wetSample = textureSample(u_wetnessMapTexture, u_wetnessMapSampler, vUv);
  let dryingWet = clamp(wetSample.r, 0.0, 1.0);

  let laneCoord = vLocal.x + 3.0;
  let laneFrac = fract(laneCoord) - 0.5;
  let laneIdx = floor(laneCoord);
  let seed = laneIdx * 1.73 + 2.9;
  let ripple = 0.042 * sin(vLocal.z * 4.4 + seed) + 0.026 * sin(vLocal.z * 11.3 + seed * 2.1);
  let splatField = rawAlpha - 0.18 * smoothstep(0.32 + ripple, 0.49 + ripple, abs(laneFrac));
  let fw = fwidth(splatField) * 0.85 + 0.018;
  let inkMask = smoothstep(0.28 - fw, 0.34 + fw, splatField);
  let washMask = clamp((1.0 - inkMask) * smoothstep(0.12, 0.48, rawAlpha), 0.0, 1.0);

  let meniscusScale = aura.u_corridorMeta.w * (0.86 + 0.68 * dryingWet);
  let meniscusBell = inkMask * (1.0 - smoothstep(0.32, 0.86, splatField));
  let contactShadowRim = smoothstep(0.06, 0.28, splatField) * (1.0 - inkMask);
  let aL = textureSample(u_splatMapTexture, u_splatMapSampler, clamp(vUv - vec2<f32>(invSize.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0))).a;
  let aR = textureSample(u_splatMapTexture, u_splatMapSampler, clamp(vUv + vec2<f32>(invSize.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0))).a;
  let aD = textureSample(u_splatMapTexture, u_splatMapSampler, clamp(vUv - vec2<f32>(0.0, invSize.y), vec2<f32>(0.0), vec2<f32>(1.0))).a;
  let aU = textureSample(u_splatMapTexture, u_splatMapSampler, clamp(vUv + vec2<f32>(0.0, invSize.y), vec2<f32>(0.0), vec2<f32>(1.0))).a;
  let texGrad = vec2<f32>(aR - aL, aU - aD) * (2.25 * meniscusScale * inkMask);

  let rib = sin(laneFrac * 36.0 + sin(vLocal.z * 2.7) * 0.65) * 0.036 * inkMask;
  let gelDome = smoothstep(0.30, 0.74, splatField);
  let thickness = inkMask * (0.72 + 0.28 * gelDome) + meniscusBell * 0.22 * meniscusScale + rib;
  let dx = dpdx(thickness);
  let dy = dpdy(thickness);
  let impactRip = evalTurfRipples(vec2<f32>(vLocal.x, vLocal.z), aura.u_corridorMeta.x, aura.u_corridorMeta.z);
  let ripSlope = impactRip.xy * (inkMask * (0.65 + 0.95 * dryingWet) + washMask * 0.5);
  let N = normalize(vNormal + vec3<f32>(-dx * 4.1 - texGrad.x - ripSlope.x, 0.0, -dy * 4.1 - texGrad.y - ripSlope.y));

  let grain = (h21(floor(vec2<f32>(vLocal.x, vLocal.z) * 26.0)) - 0.5) * 0.032;
  let laneSeam = 1.0 - smoothstep(0.012, 0.034, abs(abs(laneFrac) - 0.5));
  let dash = 0.28 + 0.72 * step(0.56, fract(-vLocal.z * 0.25));
  let expDist = abs(fract(-vLocal.z * 0.2 + 0.5) - 0.5) * 5.0;
  let expJoint = 1.0 - smoothstep(0.015, 0.045, expDist);
  let stretchDist = abs(fract(-vLocal.z * 0.04 + 0.5) - 0.5) * 25.0;
  let stretchLine = (1.0 - smoothstep(0.09, 0.17, stretchDist)) * step(0.5, -vLocal.z);
  let dryBase = clamp(aura.u_gessoColor + vec3<f32>(grain) - vec3<f32>(0.075, 0.08, 0.095) * (laneSeam * dash) - vec3<f32>(0.055, 0.058, 0.068) * expJoint, vec3<f32>(0.0), vec3<f32>(1.0));
  let dryGesso = mix(dryBase, vec3<f32>(0.92, 0.66, 0.12), vec3<f32>(stretchLine * 0.78)) * (1.0 - 0.18 * contactShadowRim);

  let lipRim = clamp(abs(dx) + abs(dy) + meniscusBell * 0.52, 0.0, 1.0);
  let wetRichness = mix(1.0, 0.89, dryingWet);
  let wetPigment = inkLinear * wetRichness * (0.88 + 0.18 * thickness - 0.14 * lipRim);
  var albedo = mix(dryGesso, inkLinear, washMask * 0.65);
  albedo = mix(albedo, wetPigment, inkMask);

  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);
  let H = normalize(L + V);
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = max(dot(N, V), 0.001);
  let ndoth = max(dot(N, H), 0.0);

  let wetFactor = clamp(inkMask + washMask * 0.48, 0.0, 1.0);
  let glossState = mix(0.42, 1.0, dryingWet) * inkMask + washMask * 0.58;
  let specPower = mix(24.0, mix(96.0, 290.0, dryingWet), wetFactor);
  let specStrength = mix(0.05, mix(0.75, 1.85, dryingWet), wetFactor);
  let spec = a3dPow(ndoth, specPower) * specStrength;
  let broadCoat = a3dPow(ndoth, 24.0) * wetFactor * mix(0.20, 0.36, dryingWet);
  let lipGlint = a3dPow(ndoth, 78.0) * meniscusBell * (0.52 + 0.92 * dryingWet);
  let rippleGlint = a3dPow(ndoth, 108.0) * impactRip.z * wetFactor * (0.45 + 0.88 * dryingWet);
  let fresnel = a3dPow(1.0 - ndotv, 3.6) * glossState;
  let gelSss = inkMask * (0.14 + 0.28 * dryingWet) * (meniscusBell * 0.72 + a3dPow(1.0 - ndotv, 2.2) * 0.38);
  let gelGlow = (inkLinear * 1.28 + vec3<f32>(0.03, 0.02, 0.04)) * gelSss;
  let skyReflect = mix(aura.u_skySheen * 0.65, vec3<f32>(0.98, 0.99, 1.0), smoothstep(0.22, 0.82, fresnel)) * fresnel * (0.56 + 0.34 * dryingWet);

  let skyFill = mix(vec3<f32>(0.52, 0.62, 0.78), vec3<f32>(0.94, 0.97, 1.0), 0.5 * N.y + 0.5);
  let lit = albedo * (skyFill * 0.42 + aura.u_sunTint * (0.68 * ndotl + 0.16))
    + gelGlow
    + aura.u_sunTint * (spec + broadCoat + lipGlint + rippleGlint)
    + skyReflect;

  let graded = mix(lit, gradeBroadcastLut(lit), 0.55);
  let rolled = shoulder(graded);
  let dist = length(aura.u_cameraPosition - vWorld);
  let hz = smoothstep(aura.u_hazeRange.x, aura.u_hazeRange.y, dist) * aura.u_hazeRange.z;
  let ssrRough = mix(0.68, mix(0.20, 0.03, dryingWet), wetFactor);
  a3dWriteSsrMaterial(N, vWorld, ssrRough);
  return vec4<f32>(mix(rolled, aura.u_hazeColor, hz), 1.0);
}`);

export interface WetInkRibbonOptions {
  readonly splatMap: TextureHandle;
  readonly wetnessMap?: TextureHandle;
  readonly rippleMap?: TextureHandle;
  readonly gradingLut: TextureHandle;
  readonly gessoColor: Rgb;
  readonly sunDir: readonly [number, number, number];
  readonly sunTint?: Rgb;
  readonly skySheen?: Rgb;
  readonly haze: Haze;
  readonly lanes?: number;
  readonly runLength?: number;
  readonly meniscusStrength?: number;
}

function fallbackNeutralTexture(rgba: readonly [number, number, number, number]): TextureHandle {
  const handle = texture.data({ data: new Uint8Array(rgba), width: 1, height: 1, colorSpace: "linear" });
  handle.wrapS = "clamp";
  handle.wrapT = "clamp";
  handle.minFilter = "nearest";
  handle.magFilter = "nearest";
  return handle;
}

export function wetInkRibbonSpec(options: WetInkRibbonOptions): CustomSpec {
  const sunTint = options.sunTint ?? [1.0, 0.97, 0.9];
  const skySheen = options.skySheen ?? [0.68, 0.86, 1.0];
  const lanes = options.lanes ?? 6;
  const runLength = options.runLength ?? 1200;
  const meniscusStrength = options.meniscusStrength ?? 1.15;
  const wetnessMap = options.wetnessMap ?? fallbackNeutralTexture([255, 255, 128, 255]);
  const rippleMap = options.rippleMap ?? fallbackNeutralTexture([0, 0, 0, 0]);

  return {
    glsl: { vertex: WET_INK_VERTEX_GLSL, fragment: WET_INK_FRAGMENT_GLSL },
    wgsl: { vertex: WET_INK_VERTEX_WGSL, fragment: WET_INK_FRAGMENT_WGSL },
    uniforms: {
      splatMap: { type: "texture2d", value: options.splatMap },
      wetnessMap: { type: "texture2d", value: wetnessMap },
      rippleMap: { type: "texture2d", value: rippleMap },
      gradingLut: { type: "texture2d", value: options.gradingLut },
      splatTexSize: { type: "vec2", value: [lanes * SPLAT_TEXELS_PER_COL, runLength * SPLAT_TEXELS_PER_ROW] },
      corridorMeta: { type: "vec4", value: [lanes, runLength, 0, meniscusStrength] },
      gessoColor: { type: "color3", value: [...options.gessoColor] },
      sunDir: { type: "vec3", value: [...options.sunDir] },
      sunTint: { type: "color3", value: [...sunTint] },
      skySheen: { type: "color3", value: [...skySheen] },
      hazeColor: { type: "color3", value: [...options.haze.color] },
      hazeRange: { type: "vec3", value: [options.haze.near, options.haze.far, options.haze.max] }
    }
  };
}

/**
 * Paired GLSL 300 es + WGSL 32-frame ink-droplet flipbook shader reading `createFlipbookAtlas("ink").texture`.
 * Per-instance `tone` packs `floor(tone.x) = frameIndex [0..31]` and `vec3(fract(tone.x), tone.y, tone.z) = linearRgb`.
 */
const INK_FLIPBOOK_VERTEX_GLSL = /* glsl */ `
in vec3 tone;
out vec2 vUv;
out vec3 vTone;
void main() {
  vUv = uv;
  vTone = tone;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const INK_FLIPBOOK_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct InkBurstVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vTone: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) tone: vec3<f32>
) -> InkBurstVarying {
  var out: InkBurstVarying;
  out.vUv = a_uv;
  out.vTone = tone;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const INK_FLIPBOOK_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
void main() {
  float frame = clamp(floor(vTone.x + 1e-4), 0.0, 31.0);
  vec3 tint = vec3(clamp(vTone.x - frame, 0.0, 1.0), vTone.y, vTone.z);
  float col = mod(frame, atlasGrid.x);
  float row = floor(frame / atlasGrid.x);
  vec2 cellUv = (vec2(col, row) + clamp(vUv, vec2(0.03), vec2(0.97))) / atlasGrid;
  vec4 tex = texture(inkAtlas, cellUv);
  outColor = vec4(tint * (0.9 + 0.45 * tex.rgb), tex.a * burstOpacity);
}`;

const INK_FLIPBOOK_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vUv: vec2<f32>,
  @location(1) vTone: vec3<f32>
) -> @location(0) vec4<f32> {
  let frame = clamp(floor(vTone.x + 1e-4), 0.0, 31.0);
  let tint = vec3<f32>(clamp(vTone.x - frame, 0.0, 1.0), vTone.y, vTone.z);
  let col = frame - aura.u_atlasGrid.x * floor(frame / aura.u_atlasGrid.x);
  let row = floor(frame / aura.u_atlasGrid.x);
  let cellUv = (vec2<f32>(col, row) + clamp(vUv, vec2<f32>(0.03), vec2<f32>(0.97))) / aura.u_atlasGrid;
  let tex = textureSample(u_inkAtlasTexture, u_inkAtlasSampler, cellUv);
  return vec4<f32>(tint * (0.9 + 0.45 * tex.rgb), tex.a * aura.u_burstOpacity);
}`);

export function inkFlipbookSpec(atlas: FlipbookAtlasSpec): CustomSpec {
  return {
    glsl: { vertex: INK_FLIPBOOK_VERTEX_GLSL, fragment: INK_FLIPBOOK_FRAGMENT_GLSL },
    wgsl: { vertex: INK_FLIPBOOK_VERTEX_WGSL, fragment: INK_FLIPBOOK_FRAGMENT_WGSL },
    uniforms: {
      inkAtlas: { type: "texture2d", value: atlas.texture },
      atlasGrid: { type: "vec2", value: [atlas.columns, atlas.rows] },
      burstOpacity: { type: "f32", value: 0.94 }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

/** Packs a `[0..31]` flipbook frame index and linear RGB tint into a single `Batch.setTone` `[x, y, z]` tuple. */
export function packInkBurstTone(frame: number, rgb: Rgb): Rgb {
  const clampedFrame = Math.min(31, Math.max(0, Math.floor(frame)));
  const r = Math.min(0.985, Math.max(0.015, rgb[0]));
  return [clampedFrame + r, rgb[1], rgb[2]];
}

const SOLVENT_FOAM_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const SOLVENT_FOAM_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SolventFoamVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorld: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SolventFoamVarying {
  var out: SolventFoamVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const SOLVENT_FOAM_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
void main() {
  float xEdge = abs(vUv.x - 0.5) * 2.0;
  float zEdge = abs(vUv.y - 0.5) * 2.0;
  float border = max(smoothstep(0.76, 0.92, xEdge), smoothstep(0.93, 0.985, zEdge));
  // Animated foaming-solvent caution chevrons flowing down the strip.
  float chevWave = fract(vUv.y * 9.0 + abs(vUv.x - 0.5) * 2.1 - foamTime * 1.15);
  float chevron = smoothstep(0.35, 0.48, chevWave) * (1.0 - smoothstep(0.68, 0.80, chevWave));
  float bubbles = 0.5 + 0.5 * sin(vUv.x * 26.0 + foamTime * 4.2) * cos(vUv.y * 54.0 - foamTime * 3.1);
  float foam = smoothstep(0.58, 0.92, bubbles) * (0.45 + 0.55 * chevron);
  vec3 col = mix(solventColor * 0.85, foamColor, clamp(chevron * 0.65 + foam * 0.55, 0.0, 1.0));
  col = mix(col, borderColor, border * 0.9);
  float dist = length(cameraPosition - vWorld);
  float hz = smoothstep(hazeRange.x, hazeRange.y, dist) * hazeRange.z;
  outColor = vec4(mix(col, hazeColor, hz), mix(0.82, 0.96, max(border, chevron * 0.5)));
}`;

const SOLVENT_FOAM_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vUv: vec2<f32>,
  @location(1) vWorld: vec3<f32>
) -> @location(0) vec4<f32> {
  let xEdge = abs(vUv.x - 0.5) * 2.0;
  let zEdge = abs(vUv.y - 0.5) * 2.0;
  let border = max(smoothstep(0.76, 0.92, xEdge), smoothstep(0.93, 0.985, zEdge));
  let chevWave = fract(vUv.y * 9.0 + abs(vUv.x - 0.5) * 2.1 - aura.u_foamTime * 1.15);
  let chevron = smoothstep(0.35, 0.48, chevWave) * (1.0 - smoothstep(0.68, 0.80, chevWave));
  let bubbles = 0.5 + 0.5 * sin(vUv.x * 26.0 + aura.u_foamTime * 4.2) * cos(vUv.y * 54.0 - aura.u_foamTime * 3.1);
  let foam = smoothstep(0.58, 0.92, bubbles) * (0.45 + 0.55 * chevron);
  var col = mix(aura.u_solventColor * 0.85, aura.u_foamColor, vec3<f32>(clamp(chevron * 0.65 + foam * 0.55, 0.0, 1.0)));
  col = mix(col, aura.u_borderColor, vec3<f32>(border * 0.9));
  let dist = length(aura.u_cameraPosition - vWorld);
  let hz = smoothstep(aura.u_hazeRange.x, aura.u_hazeRange.y, dist) * aura.u_hazeRange.z;
  return vec4<f32>(mix(col, aura.u_hazeColor, vec3<f32>(hz)), mix(0.82, 0.96, max(border, chevron * 0.5)));
}`);

/** Animated foaming-solvent hazard strip shader (bubbling cyan-white chevrons + dark plum caution border). */
export function solventFoamSpec(solventColor: Rgb, haze: Haze): CustomSpec {
  return {
    glsl: { vertex: SOLVENT_FOAM_VERTEX_GLSL, fragment: SOLVENT_FOAM_FRAGMENT_GLSL },
    wgsl: { vertex: SOLVENT_FOAM_VERTEX_WGSL, fragment: SOLVENT_FOAM_FRAGMENT_WGSL },
    uniforms: {
      solventColor: { type: "color3", value: [...solventColor] },
      foamColor: { type: "color3", value: [0.84, 0.98, 1.0] },
      borderColor: { type: "color3", value: [0.09, 0.04, 0.14] },
      foamTime: { type: "f32", value: 0 },
      hazeColor: { type: "color3", value: [...haze.color] },
      hazeRange: { type: "vec3", value: [haze.near, haze.far, haze.max] }
    },
    transparent: true,
    depthWrite: false
  };
}

/**
 * 6.4.1 Glossy bouncing wet slime-gel splash droplets (paired GLSL ES 3.00 + WGSL).
 * Per-instance `tone` supplies linear paint color; combines mirror clearcoat glint,
 * translucent jelly subsurface wrap, sky Fresnel bounce, and dark ink silhouette rim.
 */
const WET_DROPLET_VERTEX_GLSL = /* glsl */ `
in vec3 tone;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vTone;
void main() {
  vTone = tone;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const WET_DROPLET_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WetDropletVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vTone: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(3) tone: vec3<f32>
) -> WetDropletVarying {
  var out: WetDropletVarying;
  out.vTone = tone;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const WET_DROPLET_FRAGMENT_GLSL = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vTone;
out vec4 outColor;
vec3 shoulderDrop(vec3 c) {
  const float k = 0.84;
  vec3 over = max(c - vec3(k), vec3(0.0));
  return min(c, vec3(k)) + (1.0 - k) * (vec3(1.0) - exp(-over / (1.0 - k)));
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);
  float ndotl = dot(N, L);
  float ndotv = max(dot(N, V), 0.001);
  float ndoth = max(dot(N, H), 0.0);
  float wrap = clamp((ndotl + 0.52) / 1.52, 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 3.0);
  float specSharp = pow(ndoth, 192.0) * 2.1;
  float specBroad = pow(ndoth, 26.0) * 0.42;
  float skyWin = smoothstep(0.55, 0.92, dot(reflect(-V, N), vec3(0.0, 1.0, 0.25)));
  vec3 jellyBase = vTone * (0.48 + 0.72 * wrap);
  vec3 jellySss = (vTone * 1.38 + vec3(0.06, 0.04, 0.08)) * (0.28 * pow(1.0 - wrap, 1.4) + 0.34 * fresnel);
  vec3 lit = jellyBase + jellySss + vec3(1.0, 0.98, 0.92) * (specSharp + specBroad) + vec3(0.86, 0.95, 1.0) * (skyWin * 0.46 + fresnel * 0.28);
  float rimInk = 1.0 - smoothstep(0.10, 0.24, ndotv);
  lit = mix(lit, inkRimColor, rimInk * 0.65);
  vec3 col = shoulderDrop(lit);
  float dist = length(cameraPosition - vWorld);
  float hz = smoothstep(hazeRange.x, hazeRange.y, dist) * hazeRange.z;
  outColor = vec4(mix(col, hazeColor, hz), 1.0);
}`;

const WET_DROPLET_FRAGMENT_WGSL = wgslStage([WGSL_POW, WGSL_SHOULDER], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vTone: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);
  let H = normalize(L + V);
  let ndotl = dot(N, L);
  let ndotv = max(dot(N, V), 0.001);
  let ndoth = max(dot(N, H), 0.0);
  let wrap = clamp((ndotl + 0.52) / 1.52, 0.0, 1.0);
  let fresnel = a3dPow(1.0 - ndotv, 3.0);
  let specSharp = a3dPow(ndoth, 192.0) * 2.1;
  let specBroad = a3dPow(ndoth, 26.0) * 0.42;
  let skyWin = smoothstep(0.55, 0.92, dot(reflect(-V, N), vec3<f32>(0.0, 1.0, 0.25)));
  let jellyBase = vTone * (0.48 + 0.72 * wrap);
  let jellySss = (vTone * 1.38 + vec3<f32>(0.06, 0.04, 0.08)) * (0.28 * a3dPow(1.0 - wrap, 1.4) + 0.34 * fresnel);
  var lit = jellyBase + jellySss + vec3<f32>(1.0, 0.98, 0.92) * (specSharp + specBroad) + vec3<f32>(0.86, 0.95, 1.0) * (skyWin * 0.46 + fresnel * 0.28);
  let rimInk = 1.0 - smoothstep(0.10, 0.24, ndotv);
  lit = mix(lit, aura.u_inkRimColor, vec3<f32>(rimInk * 0.65));
  let col = shoulder(lit);
  let dist = length(aura.u_cameraPosition - vWorld);
  let hz = smoothstep(aura.u_hazeRange.x, aura.u_hazeRange.y, dist) * aura.u_hazeRange.z;
  return vec4<f32>(mix(col, aura.u_hazeColor, vec3<f32>(hz)), 1.0);
}`);

export function wetDropletSpec(sunDir: readonly [number, number, number], inkRimColor: Rgb, haze: Haze): CustomSpec {
  return {
    glsl: { vertex: WET_DROPLET_VERTEX_GLSL, fragment: WET_DROPLET_FRAGMENT_GLSL },
    wgsl: { vertex: WET_DROPLET_VERTEX_WGSL, fragment: WET_DROPLET_FRAGMENT_WGSL },
    uniforms: {
      sunDir: { type: "vec3", value: [...sunDir] },
      inkRimColor: { type: "color3", value: [...inkRimColor] },
      hazeColor: { type: "color3", value: [...haze.color] },
      hazeRange: { type: "vec3", value: [haze.near, haze.far, haze.max] }
    }
  };
}

/**
 * 6.4.1 High-contrast Eraser-Bot under-chassis hazard ring & obsidian contact plate (paired GLSL ES 3.00 + WGSL).
 * Separates rival eraser karts cleanly against both cream gesso and saturated neon paint lanes.
 */
const ERASER_RING_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const ERASER_RING_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct EraserRingVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorld: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> EraserRingVarying {
  var out: EraserRingVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const ERASER_RING_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  // Crisp dark obsidian contact plate directly under the kart + outer high-contrast hazard ring.
  float innerShadow = (1.0 - smoothstep(0.28, 0.72, r)) * 0.62;
  float darkBorder = smoothstep(0.62, 0.70, r) * (1.0 - smoothstep(0.92, 0.99, r));
  float ringBand = smoothstep(0.68, 0.74, r) * (1.0 - smoothstep(0.84, 0.90, r));
  float stripes = smoothstep(0.0, 0.25, sin(ang * 8.0 - ringClock * 5.2));
  float pulse = 0.78 + 0.22 * sin(ringClock * 7.4);
  vec3 hazardCol = mix(hazardAlert, hazardStripe, stripes) * (1.35 * pulse);
  vec3 col = mix(vec3(0.04, 0.02, 0.07), hazardCol, ringBand);
  float alpha = clamp(max(innerShadow, max(darkBorder * 0.92, ringBand * 0.96)), 0.0, 0.96);
  float dist = length(cameraPosition - vWorld);
  float hz = smoothstep(hazeRange.x, hazeRange.y, dist) * hazeRange.z;
  outColor = vec4(mix(col, hazeColor, hz), alpha);
}`;

const ERASER_RING_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vUv: vec2<f32>,
  @location(1) vWorld: vec3<f32>
) -> @location(0) vec4<f32> {
  let p = vUv * 2.0 - vec2<f32>(1.0);
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let innerShadow = (1.0 - smoothstep(0.28, 0.72, r)) * 0.62;
  let darkBorder = smoothstep(0.62, 0.70, r) * (1.0 - smoothstep(0.92, 0.99, r));
  let ringBand = smoothstep(0.68, 0.74, r) * (1.0 - smoothstep(0.84, 0.90, r));
  let stripes = smoothstep(0.0, 0.25, sin(ang * 8.0 - aura.u_ringClock * 5.2));
  let pulse = 0.78 + 0.22 * sin(aura.u_ringClock * 7.4);
  let hazardCol = mix(aura.u_hazardAlert, aura.u_hazardStripe, vec3<f32>(stripes)) * (1.35 * pulse);
  let col = mix(vec3<f32>(0.04, 0.02, 0.07), hazardCol, vec3<f32>(ringBand));
  let alpha = clamp(max(innerShadow, max(darkBorder * 0.92, ringBand * 0.96)), 0.0, 0.96);
  let dist = length(aura.u_cameraPosition - vWorld);
  let hz = smoothstep(aura.u_hazeRange.x, aura.u_hazeRange.y, dist) * aura.u_hazeRange.z;
  return vec4<f32>(mix(col, aura.u_hazeColor, vec3<f32>(hz)), alpha);
}`);

export function eraserHazardRingSpec(haze: Haze): CustomSpec {
  return {
    glsl: { vertex: ERASER_RING_VERTEX_GLSL, fragment: ERASER_RING_FRAGMENT_GLSL },
    wgsl: { vertex: ERASER_RING_VERTEX_WGSL, fragment: ERASER_RING_FRAGMENT_WGSL },
    uniforms: {
      hazardAlert: { type: "color3", value: [1.0, 0.14, 0.26] },
      hazardStripe: { type: "color3", value: [1.0, 0.82, 0.08] },
      ringClock: { type: "f32", value: 0 },
      hazeColor: { type: "color3", value: [...haze.color] },
      hazeRange: { type: "vec3", value: [haze.near, haze.far, haze.max] }
    },
    transparent: true,
    depthWrite: false
  };
}
