import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { parseAuraColorSrgb } from "../color.js";
import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import { postEffectBuilders } from "./effects.post.js";

/** GU47 E-E: which edges the toon pass inks. */
export type AuraToonInkSource = "color" | "depth" | "both";

export interface AuraToonOptions {
  readonly name?: string;
  /** Luma steps (>= 2). Default 5. */
  readonly bands?: number;
  /** 0 keeps the smooth image, 1 is fully banded. Default 0.75. */
  readonly bandMix?: number;
  /** Outline strength 0..1; 0 disables the Sobel outline. Default 0.75. */
  readonly outline?: number;
  /** Outline colour, linear RGB 0..1. Default [0.05, 0.09, 0.11]. */
  readonly ink?: readonly [number, number, number];
  /** Sobel magnitude where the outline starts and where it is fully on. Defaults 0.26 and 0.6. */
  readonly edgeStart?: number;
  readonly edgeEnd?: number;
  /** Render-target size in device px; sets `u_texel`. Update on resize with `toonTexel`. */
  readonly size?: readonly [number, number];
  /** Display-pixel sampling radius for the ink. Supply the display size via size. Default 1. */
  readonly outlineWidthPx?: number;
  readonly order?: AuraPostPassOrder;
  /**
   * GU47 E-E: edge source for the ink. `"color"` (default) is the luma Sobel on the image; `"depth"` inks
   * linear-depth silhouettes (inverse-depth Laplacian, so flat ground and creases stay clean); `"both"` inks either.
   * Depth comes from the post chain's linear depth (`u_depthLinear`); while it is not bound the pass keeps colour ink.
   * The v2 chain binds it at the HDR slots (`order: "before-tonemap"`, `"after-bloom"`, ...); the `after-tonemap` tail
   * does not bind depth yet (lane E-C handoff), so a depth toon there inks colour edges without a fade.
   */
  readonly inkSource?: AuraToonInkSource;
  /**
   * GU47 E-E: view distance in metres where the ink reaches zero; full strength up to half of it. Absent = no fade.
   * Needs bound depth like `inkSource: "depth"`.
   */
  readonly fadeDistance?: number;
  /** GU47 E-E: ink colour "#rrggbb" (wins over `ink`); display sRGB on the after-tonemap slot, linearised on earlier slots. */
  readonly inkColor?: string;
}

export const TOON_FRAGMENT = /* glsl */ `
uniform vec2 u_texel;
uniform float u_bands;
uniform float u_band_mix;
uniform float u_outline;
uniform vec3 u_ink;
uniform vec2 u_edge;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 c = texture(u_color, v_uv);
  float l = lum(c.rgb);
  float banded = floor(l * u_bands + 0.5) / u_bands;
  float target = mix(l, banded, u_band_mix);
  vec3 col = c.rgb * (target / max(l, 0.02));
  float tl = lum(texture(u_color, v_uv + u_texel * vec2(-1.0, 1.0)).rgb);
  float t = lum(texture(u_color, v_uv + u_texel * vec2(0.0, 1.0)).rgb);
  float tr = lum(texture(u_color, v_uv + u_texel * vec2(1.0, 1.0)).rgb);
  float lf = lum(texture(u_color, v_uv + u_texel * vec2(-1.0, 0.0)).rgb);
  float rt = lum(texture(u_color, v_uv + u_texel * vec2(1.0, 0.0)).rgb);
  float bl = lum(texture(u_color, v_uv + u_texel * vec2(-1.0, -1.0)).rgb);
  float b = lum(texture(u_color, v_uv + u_texel * vec2(0.0, -1.0)).rgb);
  float br = lum(texture(u_color, v_uv + u_texel * vec2(1.0, -1.0)).rgb);
  float gx = (tr + 2.0 * rt + br) - (tl + 2.0 * lf + bl);
  float gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  float edge = smoothstep(u_edge.x, u_edge.y, sqrt(gx * gx + gy * gy));
  outColor = vec4(mix(col, u_ink, edge * u_outline), c.a);
}`;

/**
 * WGSL twin of {@link TOON_FRAGMENT} for `executeWebGPUCustomPass` / `runWebGPUFullscreenPass`:
 * `@binding(0)` uniform array (`values[0]` = `[1/w, 1/h, time, 0]`, `values[1..6]` = `u_texel`, `u_bands`,
 * `u_band_mix`, `u_outline`, `u_ink`, `u_edge`), `@binding(1)` linear clamp sampler, `@binding(2)` `u_color`.
 */
export const TOON_FRAGMENT_WGSL = /* wgsl */ `
struct ToonUniforms { values: array<vec4<f32>, 7>, };
@group(0) @binding(0) var<uniform> u_toon: ToonUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn lum(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let texel = u_toon.values[1].xy;
  let bands = u_toon.values[2].x;
  let bandMix = u_toon.values[3].x;
  let outline = u_toon.values[4].x;
  let ink = u_toon.values[5].xyz;
  let edgeRange = u_toon.values[6].xy;
  let c = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let l = lum(c.rgb);
  let banded = floor(l * bands + 0.5) / bands;
  let targetLum = mix(l, banded, bandMix);
  let col = c.rgb * (targetLum / max(l, 0.02));
  let tl = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(-1.0, 1.0), 0.0).rgb);
  let t = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(0.0, 1.0), 0.0).rgb);
  let tr = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(1.0, 1.0), 0.0).rgb);
  let lf = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(-1.0, 0.0), 0.0).rgb);
  let rt = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(1.0, 0.0), 0.0).rgb);
  let bl = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(-1.0, -1.0), 0.0).rgb);
  let b = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(0.0, -1.0), 0.0).rgb);
  let br = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(1.0, -1.0), 0.0).rgb);
  let gx = (tr + 2.0 * rt + br) - (tl + 2.0 * lf + bl);
  let gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  let edge = smoothstep(edgeRange.x, edgeRange.y, sqrt(gx * gx + gy * gy));
  return vec4<f32>(mix(col, ink, edge * outline), c.a);
}`;

/**
 * GU47 E-E: the toon fragment with depth-aware ink, used only when `inkSource` is `"depth"`/`"both"` or
 * `fadeDistance` is set (every other option set keeps {@link TOON_FRAGMENT}). Reads the C-13 built-in
 * `u_depthLinear` (view-space metres, 0 where no depth is bound):
 * - colour edge: the same luma Sobel as `TOON_FRAGMENT`;
 * - depth edge: `max(|wL + wR - 2wC|, |wT + wB - 2wC|) / wC` on inverse depth `w = 1 / z`, which is zero on any
 *   plane, so ground at grazing angles and box creases stay clean while silhouettes fire on both sides;
 * - `u_ink_mix` weights the two (colour, depth); without bound depth the depth weight moves onto colour;
 * - `u_fade` (start, end) in metres scales the ink to zero by `end` (0 disables), so the sky is never inked.
 */
export const TOON_INK_FRAGMENT = /* glsl */ `
uniform vec2 u_texel;
uniform float u_bands;
uniform float u_band_mix;
uniform float u_outline;
uniform vec3 u_ink;
uniform vec2 u_edge;
uniform vec2 u_ink_mix;
uniform vec2 u_depth_edge;
uniform vec2 u_fade;
uniform vec2 u_depth_texel;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float viewZ(ivec2 p) {
  ivec2 size = textureSize(u_depthLinear, 0);
  return texelFetch(u_depthLinear, clamp(p, ivec2(0), size - ivec2(1)), 0).r;
}
float invZ(float z) { return 1.0 / max(z, 0.0001); }
void main() {
  vec4 c = texture(u_color, v_uv);
  float l = lum(c.rgb);
  float banded = floor(l * u_bands + 0.5) / u_bands;
  float target = mix(l, banded, u_band_mix);
  vec3 col = c.rgb * (target / max(l, 0.02));
  float tl = lum(texture(u_color, v_uv + u_texel * vec2(-1.0, 1.0)).rgb);
  float t = lum(texture(u_color, v_uv + u_texel * vec2(0.0, 1.0)).rgb);
  float tr = lum(texture(u_color, v_uv + u_texel * vec2(1.0, 1.0)).rgb);
  float lf = lum(texture(u_color, v_uv + u_texel * vec2(-1.0, 0.0)).rgb);
  float rt = lum(texture(u_color, v_uv + u_texel * vec2(1.0, 0.0)).rgb);
  float bl = lum(texture(u_color, v_uv + u_texel * vec2(-1.0, -1.0)).rgb);
  float b = lum(texture(u_color, v_uv + u_texel * vec2(0.0, -1.0)).rgb);
  float br = lum(texture(u_color, v_uv + u_texel * vec2(1.0, -1.0)).rgb);
  float gx = (tr + 2.0 * rt + br) - (tl + 2.0 * lf + bl);
  float gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  float edgeColor = smoothstep(u_edge.x, u_edge.y, sqrt(gx * gx + gy * gy));
  ivec2 p = ivec2(v_uv * vec2(textureSize(u_depthLinear, 0)));
  float zc = viewZ(p);
  bool hasDepth = zc > 0.0;
  float edgeDepth = 0.0;
  if (hasDepth) {
    ivec2 offset = max(ivec2(1), ivec2(round(u_depth_texel * vec2(textureSize(u_depthLinear, 0)))));
    float wc = invZ(zc);
    float wl = invZ(viewZ(p - ivec2(offset.x, 0)));
    float wr = invZ(viewZ(p + ivec2(offset.x, 0)));
    float wt = invZ(viewZ(p + ivec2(0, offset.y)));
    float wb = invZ(viewZ(p - ivec2(0, offset.y)));
    float lap = max(abs(wl + wr - 2.0 * wc), abs(wt + wb - 2.0 * wc)) / wc;
    edgeDepth = smoothstep(u_depth_edge.x, u_depth_edge.y, lap);
  }
  vec2 mixWeights = hasDepth ? u_ink_mix : vec2(max(u_ink_mix.x, u_ink_mix.y), 0.0);
  float edge = max(edgeColor * mixWeights.x, edgeDepth * mixWeights.y);
  float fade = hasDepth && u_fade.y > 0.0 ? 1.0 - smoothstep(u_fade.x, u_fade.y, zc) : 1.0;
  outColor = vec4(mix(col, u_ink, edge * u_outline * fade), c.a);
}`;

/**
 * WGSL twin of {@link TOON_INK_FRAGMENT} for `executeWebGPUCustomPass` / `runWebGPUFullscreenPass`:
 * `@binding(0)` uniform array (`values[0]` = `[1/w, 1/h, time, 0]`, `values[1..10]` = `u_texel`, `u_bands`,
 * `u_band_mix`, `u_outline`, `u_ink`, `u_edge`, `u_ink_mix`, `u_depth_edge`, `u_fade`, `u_depth_texel`), `@binding(1)` linear sampler,
 * `@binding(2)` `u_color`, and `@binding(3)` `u_depthLinear` (linear view-space depth in metres).
 */
export const TOON_INK_FRAGMENT_WGSL = /* wgsl */ `
struct ToonInkUniforms { values: array<vec4<f32>, 11>, };
@group(0) @binding(0) var<uniform> u_toon: ToonInkUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn lum(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }
fn viewZ(p: vec2<i32>) -> f32 {
  let size = vec2<i32>(textureDimensions(u_depthLinear, 0));
  return textureLoad(u_depthLinear, clamp(p, vec2<i32>(0), max(size - vec2<i32>(1), vec2<i32>(0))), 0).r;
}
fn invZ(z: f32) -> f32 { return 1.0 / max(z, 0.0001); }

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let texel = u_toon.values[1].xy;
  let bands = u_toon.values[2].x;
  let bandMix = u_toon.values[3].x;
  let outline = u_toon.values[4].x;
  let ink = u_toon.values[5].xyz;
  let edgeRange = u_toon.values[6].xy;
  let inkMix = u_toon.values[7].xy;
  let depthEdge = u_toon.values[8].xy;
  let fadeRange = u_toon.values[9].xy;
  let c = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let l = lum(c.rgb);
  let banded = floor(l * bands + 0.5) / bands;
  let targetLum = mix(l, banded, bandMix);
  let col = c.rgb * (targetLum / max(l, 0.02));
  let tl = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(-1.0, 1.0), 0.0).rgb);
  let t = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(0.0, 1.0), 0.0).rgb);
  let tr = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(1.0, 1.0), 0.0).rgb);
  let lf = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(-1.0, 0.0), 0.0).rgb);
  let rt = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(1.0, 0.0), 0.0).rgb);
  let bl = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(-1.0, -1.0), 0.0).rgb);
  let b = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(0.0, -1.0), 0.0).rgb);
  let br = lum(textureSampleLevel(u_color, u_sampler, uv + texel * vec2<f32>(1.0, -1.0), 0.0).rgb);
  let gx = (tr + 2.0 * rt + br) - (tl + 2.0 * lf + bl);
  let gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  let edgeColor = smoothstep(edgeRange.x, edgeRange.y, sqrt(gx * gx + gy * gy));
  let p = vec2<i32>(uv * vec2<f32>(textureDimensions(u_depthLinear, 0)));
  let zc = viewZ(p);
  let hasDepth = zc > 0.0;
  var edgeDepth = 0.0;
  if (hasDepth) {
    let offset = max(vec2<i32>(1), vec2<i32>(round(u_toon.values[10].xy * vec2<f32>(textureDimensions(u_depthLinear, 0)))));
    let wc = invZ(zc);
    let wl = invZ(viewZ(p - vec2<i32>(offset.x, 0)));
    let wr = invZ(viewZ(p + vec2<i32>(offset.x, 0)));
    let wt = invZ(viewZ(p + vec2<i32>(0, offset.y)));
    let wb = invZ(viewZ(p - vec2<i32>(0, offset.y)));
    let lap = max(abs(wl + wr - 2.0 * wc), abs(wt + wb - 2.0 * wc)) / wc;
    edgeDepth = smoothstep(depthEdge.x, depthEdge.y, lap);
  }
  let mixWeights = select(vec2<f32>(max(inkMix.x, inkMix.y), 0.0), inkMix, hasDepth);
  let edge = max(edgeColor * mixWeights.x, edgeDepth * mixWeights.y);
  let fade = select(1.0, 1.0 - smoothstep(fadeRange.x, fadeRange.y, zc), hasDepth && fadeRange.y > 0.0);
  return vec4<f32>(mix(col, ink, edge * outline * fade), c.a);
}`;

/** Relative inverse-depth Laplacian where depth ink starts and where it is fully on (`u_depth_edge`). */
export const TOON_DEPTH_EDGE_DEFAULT: readonly [number, number] = [0.04, 0.12];

/** `u_texel` value for a render target of `width` x `height` device px; pass it to `app.post.setPassUniform(name, "u_texel", ...)` on resize. */
export function toonTexel(width: number, height: number): number[] {
  return [1 / Math.max(1, width), 1 / Math.max(1, height)];
}

function finiteIn(label: string, value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new AuraRuntimeError("invalid-material-spec", `effects.toon ${label} must be a finite number in [${min}, ${max}], got ${String(value)}`);
  }
  return value;
}

const INK_SOURCES: readonly AuraToonInkSource[] = ["color", "depth", "both"];

/** `u_ink_mix` (colour weight, depth weight) for an ink source. */
export function toonInkMix(inkSource: AuraToonInkSource): [number, number] {
  return inkSource === "depth" ? [0, 1] : inkSource === "both" ? [1, 1] : [1, 0];
}

/** `u_fade` (start, end) in metres for a fade distance: full ink to half the distance, zero at it; [0, 0] = no fade. */
export function toonFadeRange(fadeDistance: number | undefined): [number, number] {
  return fadeDistance === undefined ? [0, 0] : [fadeDistance * 0.5, fadeDistance];
}

function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** Parses `inkColor` (any CSS colour) to 0..1 channels; `linear` converts from sRGB for pre-tonemap slots. */
export function toonInkColor(inkColor: string, linear = false): [number, number, number] {
  const match = typeof inkColor === "string" ? /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(inkColor.trim()) : null;
  if (!match) {
    let srgb: readonly number[];
    try { srgb = parseAuraColorSrgb(inkColor); } catch {
      throw new AuraRuntimeError("invalid-material-spec", `effects.toon inkColor COLOR_INVALID: expected a CSS colour (#rgb, #rrggbb, rgb(), hsl(), a name), got ${String(inkColor)}`);
    }
    const out = linear ? srgb.slice(0, 3).map(srgbToLinear) : srgb.slice(0, 3);
    return [out[0]!, out[1]!, out[2]!];
  }
  const hex = match[1]!.length === 3 ? match[1]!.split("").map((digit) => digit + digit).join("") : match[1]!;
  const rgb = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const out = linear ? rgb.map(srgbToLinear) : rgb;
  return [out[0]!, out[1]!, out[2]!];
}

/** Resolved toon pass inputs: the GLSL + WGSL fragments, uniforms and whether it reads depth. */
export interface ResolvedToonPass {
  readonly glsl: string;
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
  readonly usesDepth: boolean;
  readonly order: AuraPostPassOrder;
}

/** Validates options and resolves the fragment + uniforms `effects.toon` emits (shared with the CPU mirror). */
export function resolveToonPass(options: AuraToonOptions = {}): ResolvedToonPass {
  const bands = finiteIn("bands", options.bands ?? 5, 2, 64);
  const bandMix = finiteIn("bandMix", options.bandMix ?? 0.75, 0, 1);
  const outline = finiteIn("outline", options.outline ?? 0.75, 0, 1);
  const ink = options.ink ?? [0.05, 0.09, 0.11];
  if (ink.length !== 3) throw new AuraRuntimeError("invalid-material-spec", "effects.toon ink must be [r, g, b]");
  ink.forEach((v) => finiteIn("ink channel", v, 0, 1));
  const edgeStart = finiteIn("edgeStart", options.edgeStart ?? 0.26, 0, 4);
  const edgeEnd = finiteIn("edgeEnd", options.edgeEnd ?? 0.6, 0, 4);
  if (edgeEnd <= edgeStart) throw new AuraRuntimeError("invalid-material-spec", "effects.toon edgeEnd must be greater than edgeStart");
  const size = options.size ?? [1280, 720];
  const width = finiteIn("outlineWidthPx", options.outlineWidthPx ?? 1, 1, 16);
  const texel = toonTexel(size[0], size[1]).map((step) => step * width);
  const order = options.order ?? "after-tonemap";
  const inkSource = options.inkSource ?? "color";
  if (!INK_SOURCES.includes(inkSource)) {
    throw new AuraRuntimeError("invalid-material-spec", `effects.toon inkSource must be "color", "depth" or "both", got ${String(inkSource)}`);
  }
  const fadeDistance = options.fadeDistance === undefined ? undefined : finiteIn("fadeDistance", options.fadeDistance, 0.001, 1e7);
  const inkRgb = options.inkColor === undefined ? [...ink] : toonInkColor(options.inkColor, order !== "after-tonemap");
  const uniforms: Record<string, number | readonly number[]> = {
    u_texel: texel,
    u_bands: bands,
    u_band_mix: bandMix,
    u_outline: outline,
    u_ink: inkRgb,
    u_edge: [edgeStart, edgeEnd]
  };
  const usesDepth = inkSource !== "color" || fadeDistance !== undefined;
  if (!usesDepth) return { glsl: TOON_FRAGMENT, wgsl: TOON_FRAGMENT_WGSL, uniforms, usesDepth, order };
  return {
    glsl: TOON_INK_FRAGMENT,
    wgsl: TOON_INK_FRAGMENT_WGSL,
    uniforms: {
      ...uniforms,
      u_ink_mix: toonInkMix(inkSource),
      u_depth_edge: [...TOON_DEPTH_EDGE_DEFAULT],
      u_fade: toonFadeRange(fadeDistance),
      u_depth_texel: options.outlineWidthPx === undefined ? [0, 0] : texel
    },
    usesDepth,
    order
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** One frame for {@link toonInkWeights}: row-major, row 0 at the bottom (GL order). */
export interface ToonInkFrame {
  readonly width: number;
  readonly height: number;
  /** Display luma 0..1 per pixel. */
  readonly luma: ArrayLike<number>;
  /** View-space depth in metres per pixel; absent (or 0) where no depth is bound. */
  readonly viewZ?: ArrayLike<number> | null;
}

/**
 * CPU mirror of the toon ink weight (`edge * outline * fade`, 0..1 per pixel) for the same options
 * `effects.toon` takes: `TOON_FRAGMENT` when the pass does not read depth, `TOON_INK_FRAGMENT` when it does.
 * Neighbours clamp at the frame edge like the shader's clamp-to-edge sampling.
 */
export function toonInkWeights(frame: ToonInkFrame, options: AuraToonOptions = {}): Float32Array {
  const { width, height, luma } = frame;
  const resolved = resolveToonPass(options);
  const u = resolved.uniforms as Record<string, number | readonly number[]>;
  const edge = u.u_edge as readonly number[];
  const outline = u.u_outline as number;
  const inkMix = resolved.usesDepth ? (u.u_ink_mix as readonly number[]) : [1, 0];
  const depthEdge = resolved.usesDepth ? (u.u_depth_edge as readonly number[]) : [0, 1];
  const fadeRange = resolved.usesDepth ? (u.u_fade as readonly number[]) : [0, 0];
  const radius = options.outlineWidthPx ?? 1;
  const dx = Math.max(1, Math.round(radius * width / (options.size?.[0] ?? width)));
  const dy = Math.max(1, Math.round(radius * height / (options.size?.[1] ?? height)));
  const at = (values: ArrayLike<number>, x: number, y: number): number =>
    values[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))] ?? 0;
  const out = new Float32Array(width * height);
  const depth = resolved.usesDepth ? frame.viewZ ?? null : null;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const tl = at(luma, x - dx, y + dy), t = at(luma, x, y + dy), tr = at(luma, x + dx, y + dy);
      const lf = at(luma, x - dx, y), rt = at(luma, x + dx, y);
      const bl = at(luma, x - dx, y - dy), b = at(luma, x, y - dy), br = at(luma, x + dx, y - dy);
      const gx = (tr + 2 * rt + br) - (tl + 2 * lf + bl);
      const gy = (tl + 2 * t + tr) - (bl + 2 * b + br);
      const edgeColor = smoothstep(edge[0]!, edge[1]!, Math.sqrt(gx * gx + gy * gy));
      const zc = depth ? at(depth, x, y) : 0;
      const hasDepth = zc > 0;
      let edgeDepth = 0;
      if (hasDepth && depth) {
        const depthDx = options.outlineWidthPx === undefined ? 1 : dx;
        const depthDy = options.outlineWidthPx === undefined ? 1 : dy;
        const inv = (z: number): number => 1 / Math.max(z, 0.0001);
        const wc = inv(zc);
        const lap = Math.max(
          Math.abs(inv(at(depth, x - depthDx, y)) + inv(at(depth, x + depthDx, y)) - 2 * wc),
          Math.abs(inv(at(depth, x, y + depthDy)) + inv(at(depth, x, y - depthDy)) - 2 * wc)
        ) / wc;
        edgeDepth = smoothstep(depthEdge[0]!, depthEdge[1]!, lap);
      }
      const weights = hasDepth ? inkMix : [Math.max(inkMix[0]!, inkMix[1]!), 0];
      const edgeValue = Math.max(edgeColor * weights[0]!, edgeDepth * weights[1]!);
      const fade = hasDepth && fadeRange[1]! > 0 ? 1 - smoothstep(fadeRange[0]!, fadeRange[1]!, zc) : 1;
      out[y * width + x] = edgeValue * outline * fade;
    }
  }
  return out;
}

export const toonEffectBuilders = {
  /**
   * Cel pass over the final image: luma banding plus an ink outline. Returns a post pass for `app.post.addPostPass(...)`.
   * GU47 E-E: `inkSource` "depth"/"both" or `fadeDistance` switch to the depth-aware fragment (inputs color + depth);
   * without them the pass is byte-identical to the original Silt cel pass.
   */
  toon: (options: AuraToonOptions = {}): AuraCustomPostPass => {
    const resolved = resolveToonPass(options);
    return postEffectBuilders.shaderPass({
      name: options.name ?? "toon",
      order: resolved.order,
      glsl: resolved.glsl,
      wgsl: resolved.wgsl,
      uniforms: resolved.uniforms,
      ...(resolved.usesDepth ? { inputs: ["color", "depth"] as const } : {})
    });
  }
} as const;
