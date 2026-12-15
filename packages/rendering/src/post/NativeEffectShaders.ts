import type { Texture } from "../Texture";

interface ScreenControls {
  /** Normalized center, frequency multiplier, and crossed monochrome screen. */
  readonly center?: readonly [number, number];
  readonly scale?: number;
  readonly monochrome?: boolean;
  readonly shape?: "dot" | "ellipse" | "line" | "square" | "diamond";
  /** Absolute channel rotations in radians. Without angles the default uses luminance. */
  readonly channelAngles?: readonly [number, number, number];
  readonly scatter?: number;
  readonly grayscale?: boolean;
  readonly blendMode?: "linear" | "add" | "multiply" | "lighter" | "darker";
}
interface GlitchControls {
  /** Optional RG displacement, centered at 0.5. */
  readonly texture?: Texture;
  /** Start inclusive and end exclusive, measured in frames. */
  readonly startFrame?: number;
  readonly endFrame?: number;
  /** Repeat a burst every period frames, for duration frames. */
  readonly period?: number;
  readonly duration?: number;
  /** Horizontal channel separation in pixels at full intensity. */
  readonly separation?: number;
}

const shapes = ["dot", "ellipse", "line", "square", "diamond"];
const blends = ["linear", "add", "multiply", "lighter", "darker"];

/** Ordered display-space effects. Texture inputs are borrowed, never disposed by the post chain. */
export type NativePostEffect =
  | { readonly kind: "pixelation"; readonly size: number }
  | { readonly kind: "halftone" | "dot-screen"; readonly size: number; readonly angle: number; readonly strength: number } & ScreenControls
  | { readonly kind: "glitch"; readonly intensity: number; readonly seed: number } & GlitchControls
  | { readonly kind: "transition"; readonly texture: Texture; readonly progress: number; readonly from?: Texture; readonly mask?: Texture; readonly softness?: number }
  | { readonly kind: "lens-dirt"; readonly texture: Texture; readonly intensity: number }
  | { readonly kind: "mask"; readonly texture: Texture; readonly invert: boolean; readonly opacity: number }
  | { readonly kind: "clear-mask" }
  | { readonly kind: "afterimage"; readonly decay: number; readonly cutoff?: number };

/** Reject malformed effects before acquiring a target or sampling an unrelated texture. */
export function validateNativePostEffect(effect: NativePostEffect): void {
  const finite = (v: number, field: string, min: number, max: number): void => {
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`POSTPROCESS_FIELD_INVALID:${effect.kind}:${field}`);
  };
  switch (effect.kind) {
    case "pixelation": finite(effect.size, "size", 1, 4096); break;
    case "halftone": case "dot-screen":
      finite(effect.size, "size", 1, 4096); finite(effect.angle, "angle", -1e6, 1e6); finite(effect.strength, "strength", 0, 1);
      finite(effect.scale ?? 1, "scale", 0.001, 4096);
      finite(effect.scatter ?? 0, "scatter", 0, 1);
      for (const key of ["center", "channelAngles"] as const) {
        const tuple = effect[key];
        if (tuple === undefined) continue;
        const length = key === "center" ? 2 : 3;
        if (!Array.isArray(tuple) || tuple.length !== length) throw new Error(`POSTPROCESS_FIELD_INVALID:${effect.kind}:${key}`);
        for (let i = 0; i < length; ++i) finite(tuple[i]!, key, -1e6, 1e6);
      }
      if (!shapes.includes(effect.shape ?? "dot") || !blends.includes(effect.blendMode ?? "linear")
        || typeof (effect.monochrome ?? false) !== "boolean" || typeof (effect.grayscale ?? true) !== "boolean") {
        throw new Error(`POSTPROCESS_FIELD_INVALID:${effect.kind}:pattern`);
      }
      break;
    case "glitch": finite(effect.intensity, "intensity", 0, 1); finite(effect.seed, "seed", -1e6, 1e6);
      finite(effect.separation ?? 0, "separation", 0, 4096);
      for (const key of ["startFrame", "endFrame", "period", "duration"] as const) {
        const value = effect[key];
        if (value !== undefined && (!Number.isSafeInteger(value) || value < (key === "period" ? 1 : 0))) throw new Error(`POSTPROCESS_FIELD_INVALID:glitch:${key}`);
      }
      if ((effect.endFrame ?? Infinity) < (effect.startFrame ?? 0) || (effect.duration ?? 1) > (effect.period ?? 1)) throw new Error("POSTPROCESS_FIELD_INVALID:glitch:window");
      break;
    case "transition": finite(effect.progress, "progress", 0, 1);
      finite(effect.softness ?? 0, "softness", 0, 1);
      for (const input of [effect.from, effect.mask]) {
        if (input !== undefined && (!input || input.disposed || input.dimension !== "2d")) throw new Error("POSTPROCESS_INPUT_UNAVAILABLE:transition:input");
      }
      break;
    case "lens-dirt": finite(effect.intensity, "intensity", 0, 1); break;
    case "mask": finite(effect.opacity, "opacity", 0, 1); if (typeof effect.invert !== "boolean") throw new Error("POSTPROCESS_FIELD_INVALID:mask:invert"); break;
    case "afterimage": finite(effect.decay, "decay", 0, 1); finite(effect.cutoff ?? 0, "cutoff", 0, 1); break;
    case "clear-mask": return;
    default: throw new Error(`POSTPROCESS_EFFECT_UNSUPPORTED:${String((effect as { kind?: unknown }).kind)}`);
  }
  if ((effect.kind === "transition" || effect.kind === "mask" || effect.kind === "lens-dirt"
      || (effect.kind === "glitch" && effect.texture !== undefined))
      && (!effect.texture || effect.texture.disposed || effect.texture.dimension !== "2d")) {
    throw new Error(`POSTPROCESS_INPUT_UNAVAILABLE:${effect.kind}:texture`);
  }
}

/** Three aligned vec4s shared by the WebGL and WebGPU uniform layouts. */
export function nativeScreenControls(effect: NativePostEffect, frame: number): Float32Array {
  const values = new Float32Array(12);
  if (effect.kind === "afterimage") values[0] = effect.cutoff ?? 0;
  else if (effect.kind === "transition") values.set([Number(Boolean(effect.mask)), effect.softness ?? 0]);
  else if (effect.kind === "glitch") {
    const elapsed = frame - (effect.startFrame ?? 0);
    const active = elapsed >= 0 && frame < (effect.endFrame ?? Infinity) && elapsed % (effect.period ?? 1) < (effect.duration ?? 1);
    values.set([Number(active), Number(Boolean(effect.texture)), effect.separation ?? 0]);
  } else if (effect.kind === "halftone" || effect.kind === "dot-screen") {
    const gray = effect.grayscale ?? !effect.channelAngles;
    values.set([...(effect.center ?? [0.5, 0.5]), effect.scale ?? 1, Number(effect.monochrome ?? false),
      ...(effect.channelAngles ?? [effect.angle, effect.angle, effect.angle]), Number(gray),
      shapes.indexOf(effect.shape ?? "dot"), effect.scatter ?? 0, blends.indexOf(effect.blendMode ?? "linear")]);
  }
  return values;
}

/** Independent fullscreen display effect. Mask red selects effect coverage; alpha remains scene alpha. */
export const NATIVE_EFFECT_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_aux;
uniform sampler2D u_mask;
uniform sampler2D u_from;
uniform sampler2D u_reveal;
uniform vec2 u_resolution;
uniform int u_kind;
uniform float u_size;
uniform vec4 u_screen;
uniform vec4 u_angles;
uniform vec4 u_ink;
uniform float u_angle;
uniform float u_strength;
uniform float u_intensity;
uniform float u_seed;
uniform float u_frame;
uniform float u_progress;
uniform float u_decay;
uniform int u_hasHistory;
uniform int u_hasMask;
uniform int u_invertMask;
uniform float u_maskOpacity;
in vec2 v_uv;
out vec4 outColor;

vec2 bounded(vec2 uv) {
  vec2 halfPixel = 0.5 / u_resolution;
  return clamp(uv, halfPixel, vec2(1.0) - halfPixel);
}
float random1(float x) { return fract(sin(x * 12.9898 + u_seed * 78.233) * 43758.5453); }
vec2 screenCell(vec2 p, float a) {
  float c = cos(a); float s = sin(a);
  vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y) * u_screen.z / u_size;
  float key = dot(floor(q), vec2(31.0, 107.0));
  return fract(q) - 0.5 + (vec2(random1(key), random1(key + 13.0)) - 0.5) * u_ink.y;
}
float inkMask(vec2 p, float a, float value) {
  vec2 cell = abs(screenCell(p, a));
  float d = length(cell);
  if (u_ink.x == 1.0) { d = length(cell * vec2(0.75, 1.5)); }
  if (u_ink.x == 2.0) { d = cell.y; }
  if (u_ink.x == 3.0) { d = max(cell.x, cell.y); }
  if (u_ink.x == 4.0) { d = cell.x + cell.y; }
  float radius = 0.5 * sqrt(clamp(1.0 - value, 0.0, 1.0));
  return smoothstep(radius - 0.04, radius + 0.04, d);
}
void main() {
  vec4 original = texture(u_color, v_uv);
  vec4 result = original;
  if (u_kind == 1) {
    vec2 p = (floor(v_uv * u_resolution / u_size) + 0.5) * u_size;
    result = texture(u_color, bounded(p / u_resolution));
  } else if (u_kind == 2 || u_kind == 3) {
    vec2 p = (v_uv - u_screen.xy) * u_resolution;
    float luma = dot(original.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 dots = original.rgb * inkMask(p, u_angle, luma);
    if (u_kind == 2) {
      vec3 base = original.rgb;
      if (u_angles.w > 0.5) { base = vec3(luma); }
      dots = vec3(inkMask(p, u_angles.x, base.r), inkMask(p, u_angles.y, base.g), inkMask(p, u_angles.z, base.b));
      if (u_ink.z == 1.0) { dots = min(vec3(1.0), original.rgb + dots); }
      if (u_ink.z == 2.0) { dots = original.rgb * dots; }
      if (u_ink.z == 3.0) { dots = max(original.rgb, dots); }
      if (u_ink.z == 4.0) { dots = min(original.rgb, dots); }
    } else if (u_screen.w > 0.5) {
      vec2 cell = screenCell(p, u_angle);
      dots = vec3(clamp(luma + 0.5 * cos(cell.x * 6.2831853) * cos(cell.y * 6.2831853), 0.0, 1.0));
    }
    result = vec4(mix(original.rgb, dots, u_strength), original.a);
  } else if (u_kind == 4 && u_screen.x > 0.5 && u_intensity > 0.0) {
    float row = floor(v_uv.y * 32.0);
    float n = random1(row + floor(u_frame * 0.25) * 37.0);
    vec2 shift = vec2((n - 0.5) * step(0.7, n), 0.0);
    if (u_screen.y > 0.5) { shift = texture(u_aux, v_uv).rg - 0.5; }
    vec2 pos = v_uv + shift * (0.16 * u_intensity);
    vec2 delta = vec2(u_screen.z * u_intensity / u_resolution.x, 0.0);
    float red = texture(u_color, bounded(pos + delta)).r;
    float green = texture(u_color, bounded(pos)).g;
    float blue = texture(u_color, bounded(pos - delta)).b;
    result = vec4(red, green, blue, original.a);
  } else if (u_kind == 5) {
    float t = u_progress;
    if (u_screen.x > 0.5 && t > 0.0 && t < 1.0) {
      float m = texture(u_reveal, v_uv).r;
      float h = u_screen.y * 0.5;
      t = h > 0.0 ? smoothstep(m - h, m + h, t) : step(m, t);
    }
    result = mix(texture(u_from, v_uv), texture(u_aux, v_uv), t);
  } else if (u_kind == 6) {
    vec2 size = vec2(textureSize(u_aux, 0));
    float ratio = (u_resolution.x * size.y) / (u_resolution.y * size.x);
    vec2 crop = min(vec2(1.0), vec2(ratio, 1.0 / ratio));
    vec3 dirt = texture(u_aux, (v_uv - 0.5) * crop + 0.5).rgb;
    vec3 light = original.rgb;
    result.rgb = original.rgb + dirt * light * u_intensity;
  } else if (u_kind == 7 && u_hasHistory != 0) {
    vec4 old = texture(u_aux, v_uv);
    float oldAlpha = old.a * u_decay;
    if (dot(old.rgb, vec3(0.2126, 0.7152, 0.0722)) + 1e-7 < u_screen.x) oldAlpha = 0.0;
    float alpha = max(original.a, oldAlpha);
    vec3 premul = max(original.rgb * original.a, old.rgb * oldAlpha);
    result = vec4(alpha > 0.0 ? premul / alpha : vec3(0.0), alpha);
  }
  if (u_hasMask != 0) {
    float m = texture(u_mask, v_uv).r;
    if (u_invertMask != 0) m = 1.0 - m;
    result = mix(original, result, clamp(m * u_maskOpacity, 0.0, 1.0));
  }
  outColor = result;
}`;
