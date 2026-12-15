/**
 * Ready-made passes for a composable post chain (`effects.chain`, `app.post.addChain`).
 *
 * Every pass here is a GLSL fragment written once: WebGL2 compiles it as is and WebGPU draws the WGSL generated
 * from it. Each factory returns a pass (or, for multi-step effects, a group of passes) to list in a chain. Colour
 * passes default to the `after-tonemap` anchor, where colour is display-referred in 0 to 1.
 *
 * Cost of each pass: one full-screen draw and one pooled render target of the chain's format (`rgba8` at
 * `after-tonemap`, `rgba16f` at the linear HDR anchors), at the frame size times the pass's `scale`.
 */

import type { AuraCustomPostPass } from "../../contracts/post.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { colorToRgba } from "../colorUtils.js";
import { postEffectBuilders, type AuraShaderPassOptions } from "./effects.post.js";
import { compilePostDag, replayPostChainEdit, type PostDagNode } from "../post/postDag.js";
import { denoise, depthAwareBlend, contactShadowMask } from "../post/denoise.js";
import { upscale, reproject } from "../post/reconstruction.js";
import { sceneTransition } from "../post/sceneTransition.js";
import { withPostTarget } from "../post/targetScope.js";
import { geometryMask, scenePass } from "../post/scenePass.js";
import { createPostChain, validatedPostChainFields, withDefaultPostPassAnchor, type AuraPostChain, type AuraPostChainOptions } from "../post/postChain.js";
import type { AuraColor, AuraTextureRef } from "./types.js";

/**
 * Options every ready-made pass accepts.
 *
 * @example
 * import { effects } from "@aura3d/engine";
 *
 * effects.pass.sepia({ name: "old-photo", enabled: false });
 */
export interface AuraPostPassCommonOptions {
  /** Name of the pass in its chain (used by `chain.setEnabled`, `setUniform`, `remove`). */
  readonly name?: string;
  /** `false` starts the pass skipped. */
  readonly enabled?: boolean;
  /** Limit the pass to a region (see `AuraCustomPostPass.mask`). */
  readonly mask?: AuraCustomPostPass["mask"];
}

const fail = (message: string): never => { throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", message); };
function num(value: number | undefined, fallback: number, field: string, min: number, max: number): number {
  const resolved = value ?? fallback;
  if (typeof resolved !== "number" || !Number.isFinite(resolved) || resolved < min || resolved > max) fail(`effects.pass ${field} must be finite and in [${min}, ${max}]`);
  return resolved;
}
function rgb(value: AuraColor | readonly number[] | undefined, fallback: readonly [number, number, number], field: string): readonly [number, number, number] {
  if (value === undefined) return fallback;
  if (typeof value === "string") { const [r, g, b] = colorToRgba(value); return [r, g, b]; }
  if (Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite)) return [value[0]!, value[1]!, value[2]!];
  return fail(`effects.pass ${field} must be a colour string or [r, g, b]`);
}
function triple(value: number | readonly number[] | undefined, fallback: number, field: string): readonly [number, number, number] {
  if (value === undefined) return [fallback, fallback, fallback];
  if (typeof value === "number" && Number.isFinite(value)) return [value, value, value];
  if (Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite)) return [value[0]!, value[1]!, value[2]!];
  return fail(`effects.pass ${field} must be a number or [r, g, b]`);
}
function tex(value: AuraTextureRef | undefined, field: string): AuraTextureRef {
  if (!value || value.kind !== "aura-texture-ref") fail(`effects.pass ${field} must be a live texture handle`);
  return value!;
}

type PassExtra = Partial<Pick<AuraCustomPostPass, "saveAs" | "source" | "reads" | "swap" | "scale" | "textures" | "inputs" | "insertAt">>;

function pass(defaultName: string, options: AuraPostPassCommonOptions, glsl: string, uniforms: Record<string, number | readonly number[]>, extra: PassExtra = {}): AuraCustomPostPass {
  const { insertAt, textures, inputs, ...chainFields } = extra;
  const result: AuraCustomPostPass = {
    name: options.name ?? defaultName,
    ...(defaultName === "film" || defaultName === "tone-map" ? { outputRole: defaultName } : {}),
    insertAt: insertAt ?? "after-tonemap",
    fragment: { glsl },
    uniforms,
    ...(inputs ? { inputs } : {}),
    ...(textures ? { textures } : {}),
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
    ...validatedPostChainFields({ ...chainFields, ...(options.mask ? { mask: options.mask } : {}) })
  };
  return insertAt === undefined ? withDefaultPostPassAnchor(result) : result;
}

const LUMA = "float a3dLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }\n";

const COPY_GLSL = "void main() { outColor = texture(u_color, v_uv); }";

export interface CubeTexturePassOptions extends AuraPostPassCommonOptions {
  readonly cube: AuraTextureRef;
  /** Column-major camera world rotation or world matrix. Translation is ignored. */
  readonly cameraOrientation: readonly number[];
  readonly yaw?: number;
  readonly fovY?: number;
  readonly aspect?: number;
  readonly opacity?: number;
  readonly sourceColorSpace: "linear" | "srgb";
}

const CUBE_GLSL = `
uniform samplerCube u_image;
uniform mat3 u_orientation;
uniform vec2 u_extent;
uniform float u_yaw;
uniform float u_opacity;
void main() {
  vec3 ray = u_orientation * vec3((v_uv * 2.0 - 1.0) * u_extent, -1.0);
  float c = cos(u_yaw);
  float s = sin(u_yaw);
  vec3 dir = vec3(c * ray.x + s * ray.z, ray.y, c * ray.z - s * ray.x);
  vec4 base = texture(u_color, v_uv);
  vec4 image = texture(u_image, dir);
  outColor = vec4(mix(base.rgb, image.rgb, clamp(image.a * u_opacity, 0.0, 1.0)), base.a);
}`;

function sourceShader(glsl: string, space?: "linear" | "srgb"): string {
  if (space === undefined || space === "linear") return glsl;
  if (space !== "srgb") fail("texture sourceColorSpace must be linear or srgb");
  return glsl.replace("  outColor =", `  vec3 rgb = mix(image.rgb / 12.92, pow((image.rgb + vec3(0.055)) / 1.055, vec3(2.4)), step(vec3(0.04045), image.rgb));
  image = vec4(rgb, image.a);
  outColor =`);
}

const TEXTURE_GLSL = `
uniform sampler2D u_image;
uniform float u_opacity;
void main() {
  vec4 base = texture(u_color, v_uv);
  vec4 image = texture(u_image, v_uv);
  outColor = vec4(mix(base.rgb, image.rgb, clamp(image.a * u_opacity, 0.0, 1.0)), base.a);
}`;

/** Blend modes: 0 mix, 1 add, 2 multiply, 3 screen, 4 difference, 5 lighten, 6 darken. */
const BLEND_GLSL = `
uniform sampler2D u_other;
uniform float u_amount;
uniform float u_opacity;
uniform int u_mode;
uniform int u_alphaMode;
void main() {
  vec4 a = texture(u_color, v_uv);
  vec4 other = texture(u_other, v_uv);
  vec3 b = other.rgb;
  vec3 r = b;
  if (u_mode == 1) { r = a.rgb + b; }
  else if (u_mode == 2) { r = a.rgb * b; }
  else if (u_mode == 3) { r = 1.0 - (1.0 - a.rgb) * (1.0 - b); }
  else if (u_mode == 4) { r = abs(a.rgb - b); }
  else if (u_mode == 5) { r = max(a.rgb, b); }
  else if (u_mode == 6) { r = min(a.rgb, b); }
  if (u_alphaMode == 2) {
    outColor = mix(vec4(a.rgb * a.a, a.a), vec4(r * other.a, other.a), u_amount) * u_opacity;
  } else if (u_alphaMode == 1) {
    outColor = mix(a, vec4(r, other.a), u_amount) * u_opacity;
  } else {
    outColor = vec4(mix(a.rgb, r, u_amount) * u_opacity, a.a);
  }
}`;

/** Separable blur along u_direction. Kernel: 0 gaussian (sigma = radius / 2), 1 box, 2 triangle. */
const BLUR_GLSL = `
uniform vec2 u_direction;
uniform float u_radius;
uniform int u_kernel;
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  // The input can still be full size on the first step. Derive spacing from the actual output grid.
  vec2 stepUV = u_direction * fwidth(v_uv);
  float sigma = max(u_radius * 0.5, 0.001);
  for (int i = -32; i <= 32; i++) {
    float x = float(i);
    if (abs(x) > u_radius) continue;
    float w = 1.0;
    if (u_kernel == 0) { w = exp(-(x * x) / (2.0 * sigma * sigma)); }
    else if (u_kernel == 2) { w = 1.0 - abs(x) / (u_radius + 1.0); }
    sum += texture(u_color, v_uv + stepUV * x) * w;
    total += w;
  }
  outColor = sum / total;
}`;

const HASH_BLUR_GLSL = `
uniform float u_radius;
uniform float u_samples;
// Permute small integers exactly in f32 so the same pixel gets the same rotation on both backends.
float a3dHash(float key) {
  float x = mod(key, 289.0);
  return mod((34.0 * x + 1.0) * x, 289.0);
}
void main() {
  vec4 sum = vec4(0.0);
  float count = 0.0;
  vec2 pixel = fwidth(v_uv);
  float seed = a3dHash(floor(gl_FragCoord.x) + a3dHash(floor(gl_FragCoord.y)));
  float rotation = seed * (6.2831853 / 289.0);
  for (int i = 0; i < 64; i++) {
    float k = float(i);
    if (k >= u_samples) break;
    float angle = rotation + k * 2.39996323;
    float dist = sqrt((k + 0.5) / ceil(u_samples)) * u_radius;
    sum += texture(u_color, v_uv + vec2(cos(angle), sin(angle)) * dist * pixel);
    count += 1.0;
  }
  outColor = sum / max(count, 1.0);
}`;

const RADIAL_BLUR_GLSL = `
uniform vec2 u_center;
uniform float u_strength;
uniform float u_samples;
uniform float u_decay;
uniform float u_exposure;
void main() {
  vec2 toCenter = u_center - v_uv;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  float weight = 1.0;
  for (int i = 0; i < 64; i++) {
    float k = float(i);
    if (k >= u_samples) break;
    sum += texture(u_color, v_uv + toCenter * u_strength * (k / max(u_samples - 1.0, 1.0))) * weight;
    total += weight;
    weight *= u_decay;
  }
  vec4 blurred = sum / max(total, 0.0001);
  outColor = vec4(blurred.rgb * u_exposure, blurred.a);
}`;

/**
 * Edge operator. 0 Sobel: gradient magnitude, 1 at a full black-to-white step. 1 Frei-Chen: the share of the 3x3
 * neighbourhood's energy that lies in the four edge masks of the Frei-Chen basis, sqrt(M / S). The nine masks are
 * orthonormal, so S is the sum of the nine squared values. The ratio does not depend on contrast: a faint edge
 * scores as high as a strong one.
 * Output: 0 edge strength in grey, 1 edge colour over the image.
 */
const EDGE_GLSL = `${LUMA}
uniform int u_operator;
uniform int u_overlay;
uniform vec3 u_edgeColor;
uniform float u_strength;
uniform float u_threshold;
void main() {
  vec2 t = u_texelSize;
  float tl = a3dLuma(texture(u_color, v_uv + t * vec2(-1.0, 1.0)).rgb);
  float tc = a3dLuma(texture(u_color, v_uv + t * vec2(0.0, 1.0)).rgb);
  float tr = a3dLuma(texture(u_color, v_uv + t * vec2(1.0, 1.0)).rgb);
  float ml = a3dLuma(texture(u_color, v_uv + t * vec2(-1.0, 0.0)).rgb);
  float mr = a3dLuma(texture(u_color, v_uv + t * vec2(1.0, 0.0)).rgb);
  float bl = a3dLuma(texture(u_color, v_uv + t * vec2(-1.0, -1.0)).rgb);
  float bc = a3dLuma(texture(u_color, v_uv + t * vec2(0.0, -1.0)).rgb);
  float br = a3dLuma(texture(u_color, v_uv + t * vec2(1.0, -1.0)).rgb);
  vec4 base = texture(u_color, v_uv);
  float raw = 0.0;
  if (u_operator == 1) {
    float mc = a3dLuma(base.rgb);
    float r2 = 1.41421356;
    float g1 = (tl + r2 * tc + tr) - (bl + r2 * bc + br);
    float g2 = (tl + r2 * ml + bl) - (tr + r2 * mr + br);
    float g3 = r2 * tr - tc + ml - mr + bc - r2 * bl;
    float g4 = r2 * tl - tc - ml + mr + bc - r2 * br;
    float edgeEnergy = (g1 * g1 + g2 * g2 + g3 * g3 + g4 * g4) / 8.0;
    float total = tl * tl + tc * tc + tr * tr + ml * ml + mc * mc + mr * mr + bl * bl + bc * bc + br * br;
    raw = total > 0.00001 ? sqrt(edgeEnergy / total) : 0.0;
  } else {
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
    float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
    raw = length(vec2(gx, gy)) / 4.0;
  }
  float edge = clamp((raw - u_threshold) * u_strength, 0.0, 1.0);
  outColor = u_overlay == 1 ? vec4(mix(base.rgb, u_edgeColor, edge), base.a) : vec4(vec3(edge), base.a);
}`;

const RGB_SHIFT_GLSL = `
uniform float u_amount;
uniform float u_angle;
void main() {
  vec2 offset = u_amount * vec2(cos(u_angle), sin(u_angle));
  vec4 base = texture(u_color, v_uv);
  outColor = vec4(texture(u_color, v_uv + offset).r, base.g, texture(u_color, v_uv - offset).b, base.a);
}`;

/** Red is sampled nearer the centre (its image grows) and blue further out (its image shrinks). */
const CHROMATIC_ABERRATION_GLSL = `
uniform vec2 u_center;
uniform float u_strength;
uniform float u_scale;
void main() {
  vec2 d = (v_uv - u_center) / u_scale;
  vec4 base = texture(u_color, u_center + d);
  outColor = vec4(texture(u_color, u_center + d * (1.0 - u_strength)).r, base.g, texture(u_color, u_center + d * (1.0 + u_strength)).b, base.a);
}`;

/**
 * Unsharp mask on the five-tap cross, clamped per channel to the range of the pixel and its four neighbours. The
 * clamp means the result never leaves the local range: a blurred edge gets steeper, and a flat area or an already
 * hard edge is unchanged, with no bright or dark halo beside it.
 */
const SHARPEN_GLSL = `
uniform float u_strength;
uniform int u_adaptive;
vec3 covered(vec3 center, vec4 tap) {
  return mix(center, tap.rgb, clamp(tap.a, 0.0, 1.0));
}
void main() {
  vec4 e = texture(u_color, v_uv);
  vec3 b = covered(e.rgb, texture(u_color, v_uv + vec2(0.0, u_texelSize.y)));
  vec3 d = covered(e.rgb, texture(u_color, v_uv - vec2(u_texelSize.x, 0.0)));
  vec3 f = covered(e.rgb, texture(u_color, v_uv + vec2(u_texelSize.x, 0.0)));
  vec3 h = covered(e.rgb, texture(u_color, v_uv - vec2(0.0, u_texelSize.y)));
  vec3 lowest = min(e.rgb, min(min(b, d), min(f, h)));
  vec3 highest = max(e.rgb, max(max(b, d), max(f, h)));
  vec3 gain = vec3(u_strength * clamp(e.a, 0.0, 1.0));
  if (u_adaptive == 1) {
    gain *= vec3(1.0) - clamp(highest - lowest, vec3(0.0), vec3(1.0));
  }
  vec3 sharpened = e.rgb + gain * (4.0 * e.rgb - (b + d + f + h));
  outColor = vec4(clamp(sharpened, lowest, highest), e.a);
}`;

/** Filter: 0 greyscale, 1 sepia, 2 technicolor, 3 bleach bypass, 4 colorify. */
const FILTER_GLSL = `${LUMA}
uniform int u_filter;
uniform float u_amount;
uniform vec3 u_tint;
void main() {
  vec4 c = texture(u_color, v_uv);
  float l = a3dLuma(c.rgb);
  vec3 r = vec3(l);
  if (u_filter == 1) {
    r = vec3(dot(c.rgb, vec3(0.393, 0.769, 0.189)), dot(c.rgb, vec3(0.349, 0.686, 0.168)), dot(c.rgb, vec3(0.272, 0.534, 0.131)));
  } else if (u_filter == 2) {
    r = vec3(c.r, (c.g + c.b) * 0.5, (c.g + c.b) * 0.5);
  } else if (u_filter == 3) {
    vec3 grey = vec3(l);
    float t = clamp(10.0 * (l - 0.45), 0.0, 1.0);
    vec3 dark = 2.0 * c.rgb * grey;
    vec3 light = 1.0 - 2.0 * (1.0 - grey) * (1.0 - c.rgb);
    r = mix(dark, light, t);
  } else if (u_filter == 4) {
    r = l * u_tint;
  }
  outColor = vec4(mix(c.rgb, clamp(r, 0.0, 1.0), u_amount), c.a);
}`;

/**
 * Order: exposure, slope/offset/power, (colour + add) ^ pow * mul, brightness, contrast, hue rotation about the
 * grey axis, saturation.
 */
const CORRECTION_GLSL = `${LUMA}
uniform float u_exposure;
uniform vec3 u_slope;
uniform vec3 u_offset;
uniform vec3 u_power;
uniform vec3 u_powRgb;
uniform vec3 u_mulRgb;
uniform vec3 u_addRgb;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_hue;
uniform float u_saturation;
uniform float u_vibrance;
void main() {
  vec4 src = texture(u_color, v_uv);
  vec3 c = src.rgb * u_exposure;
  c = pow(max(c * u_slope + u_offset, vec3(0.0)), u_power);
  c = u_mulRgb * pow(max(c + u_addRgb, vec3(0.0)), u_powRgb);
  c += u_brightness;
  c = u_contrast > 0.0 ? (c - 0.5) / max(1.0 - u_contrast, 0.0001) + 0.5 : (c - 0.5) * (1.0 + u_contrast) + 0.5;
  vec3 axis = vec3(0.57735027);
  float cosA = cos(u_hue);
  float sinA = sin(u_hue);
  c = c * cosA + cross(axis, c) * sinA + axis * dot(axis, c) * (1.0 - cosA);
  vec3 grey = vec3(a3dLuma(c));
  c = mix(grey, c, u_saturation);
  float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float weight = 1.0 - clamp(chroma, 0.0, 1.0);
  c += (c - grey) * (u_vibrance * weight * weight);
  outColor = vec4(max(c, vec3(0.0)), src.a);
}`;

const FILM_GLSL = `${LUMA}
uniform float u_noise;
uniform float u_scanlines;
uniform float u_scanlineCount;
uniform float u_grayscale;
uniform float u_animate;
float a3dHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec4 c = texture(u_color, v_uv);
  float grain = a3dHash(gl_FragCoord.xy + fract(u_time * u_animate) * 61.0) - 0.5;
  vec3 r = c.rgb + c.rgb * grain * 2.0 * u_noise;
  float line = 0.5 + 0.5 * sin(v_uv.y * u_scanlineCount * 6.2831853);
  r *= 1.0 - u_scanlines * line;
  r = mix(r, vec3(a3dLuma(r)), u_grayscale);
  outColor = vec4(clamp(r, 0.0, 1.0), c.a);
}`;

/** Side: 0 left onto right, 1 right onto left, 2 top onto bottom, 3 bottom onto top. */
const MIRROR_GLSL = `
uniform int u_side;
void main() {
  vec2 p = v_uv;
  if (u_side == 0) { p.x = p.x > 0.5 ? 1.0 - p.x : p.x; }
  else if (u_side == 1) { p.x = p.x < 0.5 ? 1.0 - p.x : p.x; }
  else if (u_side == 2) { p.y = p.y < 0.5 ? 1.0 - p.y : p.y; }
  else { p.y = p.y > 0.5 ? 1.0 - p.y : p.y; }
  outColor = texture(u_color, p);
}`;

const KALEIDOSCOPE_GLSL = `
uniform float u_sides;
uniform float u_angle;
uniform vec2 u_center;
void main() {
  vec2 p = (v_uv - u_center) / u_texelSize;
  float r = length(p);
  // GLSL ES leaves atan(y, 0) undefined, including on the centre column of odd-width targets.
  float a = atan(p.y, p.x == 0.0 ? 0.0000001 : p.x) + u_angle;
  float tau = 6.2831853;
  a = mod(a, tau / u_sides);
  a = abs(a - tau / u_sides * 0.5);
  vec2 uv = u_center + r * vec2(cos(a), sin(a)) * u_texelSize;
  vec2 edge = 0.5 * u_texelSize;
  outColor = texture(u_color, clamp(uv, edge, vec2(1.0) - edge));
}`;

const CRT_GLSL = `
uniform float u_curvature;
uniform float u_scanlines;
uniform float u_scanlineCount;
uniform float u_vignette;
uniform float u_aberration;
void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  p *= 1.0 + u_curvature * dot(p, p);
  vec2 uv = p * 0.5 + 0.5;
  vec2 shift = vec2(u_aberration, 0.0);
  vec3 c = vec3(texture(u_color, uv + shift).r, texture(u_color, uv).g, texture(u_color, uv - shift).b);
  float line = 0.5 + 0.5 * sin(uv.y * u_scanlineCount * 6.2831853);
  c *= 1.0 - u_scanlines * line;
  c *= 1.0 - u_vignette * dot(p, p) * 0.5;
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  outColor = vec4(clamp(c, 0.0, 1.0) * inside, 1.0);
}`;

const LUT3D_GLSL = `
uniform sampler3D u_lut;
uniform float u_intensity;
void main() {
  vec4 c = texture(u_color, v_uv);
  float size = float(textureSize(u_lut, 0).x);
  vec3 graded = texture(u_lut, clamp(c.rgb, 0.0, 1.0) * ((size - 1.0) / size) + 0.5 / size).rgb;
  outColor = vec4(mix(c.rgb, graded, u_intensity), c.a);
}`;

/** A strip LUT is `size` square tiles side by side: red runs across a tile, green up it, blue across the tiles. */
const LUT_STRIP_GLSL = `
uniform sampler2D u_lut;
uniform float u_intensity;
uniform float u_size;
vec3 a3dStrip(vec3 c, float slice) {
  float x = (slice + (c.r * (u_size - 1.0) + 0.5) / u_size) / u_size;
  float y = (c.g * (u_size - 1.0) + 0.5) / u_size;
  return texture(u_lut, vec2(x, y)).rgb;
}
void main() {
  vec4 c = texture(u_color, v_uv);
  vec3 k = clamp(c.rgb, 0.0, 1.0);
  float b = k.b * (u_size - 1.0);
  float lower = floor(b);
  vec3 graded = mix(a3dStrip(k, lower), a3dStrip(k, min(lower + 1.0, u_size - 1.0)), b - lower);
  outColor = vec4(mix(c.rgb, graded, u_intensity), c.a);
}`;

const BLOOM_BRIGHT_GLSL = `${LUMA}
uniform float u_threshold;
uniform float u_knee;
void main() {
  vec3 c = texture(u_color, v_uv).rgb;
  float l = a3dLuma(c);
  float w = smoothstep(u_threshold - u_knee, u_threshold + u_knee, l);
  outColor = vec4(c * w, 1.0);
}`;

const bloomCompositeGlsl = (levels: number): string => `
${Array.from({ length: levels }, (_unused, index) => `uniform sampler2D u_bloom${index};`).join("\n")}
uniform float u_intensity;
uniform vec3 u_tint;
void main() {
  vec4 c = texture(u_color, v_uv);
  vec3 glow = ${Array.from({ length: levels }, (_unused, index) => `texture(u_bloom${index}, v_uv).rgb`).join(" + ")};
  outColor = vec4(c.rgb + glow * u_tint * (u_intensity / ${levels}.0), c.a);
}`;

const ALPHA_MODES = ["preserve", "straight", "associated"] as const;
const BLEND_MODES = ["mix", "add", "multiply", "screen", "difference", "lighten", "darken"] as const;
const BLUR_KERNELS = ["gaussian", "box", "triangle"] as const;
const MIRROR_SIDES = ["left", "right", "top", "bottom"] as const;

/**
 * Options of `effects.pass.blur`.
 *
 * @example
 * import { effects } from "@aura3d/engine";
 *
 * effects.pass.blur({ radius: 6, kernel: "gaussian", scale: 0.5 });
 */
export interface AuraBlurPassOptions extends AuraPostPassCommonOptions {
  /** Kernel half-width in output pixels at the chosen scale, 0 to 32. Default 4. */
  readonly radius?: number;
  /** Override the horizontal half-width. Zero samples only the centre. */
  readonly radiusX?: number;
  /** Override the vertical half-width. Zero samples only the centre. */
  readonly radiusY?: number;
  /** Weighting of the taps. Default `gaussian` (sigma is half the radius). */
  readonly kernel?: (typeof BLUR_KERNELS)[number];
  /** Render both steps at this fraction of the frame, then the chain returns to full size. Default 1. */
  readonly scale?: number;
}

/**
 * Options of `effects.pass.colorCorrection`. Every field defaults to no change.
 *
 * @example
 * import { effects } from "@aura3d/engine";
 *
 * effects.pass.colorCorrection({ hue: Math.PI / 6, saturation: 1.2, brightness: 0.05, contrast: 0.1 });
 */
export interface AuraColorCorrectionPassOptions extends AuraPostPassCommonOptions {
  /** Multiplier applied first. Default 1. */
  readonly exposure?: number;
  /** ASC CDL slope, offset and power per channel: `pow(colour * slope + offset, power)`. */
  readonly slope?: number | readonly number[];
  readonly offset?: number | readonly number[];
  readonly power?: number | readonly number[];
  /** `mulRgb * pow(colour + addRgb, powRgb)`, per channel. */
  readonly powRgb?: number | readonly number[];
  readonly mulRgb?: number | readonly number[];
  readonly addRgb?: number | readonly number[];
  /** Added to every channel, -1 to 1. */
  readonly brightness?: number;
  /** -1 (flat grey) to 1 (maximum), 0 unchanged. */
  readonly contrast?: number;
  /** Hue rotation in radians about the grey axis. */
  readonly hue?: number;
  /** 0 greyscale, 1 unchanged, above 1 more saturated. */
  readonly saturation?: number;
  /** -1 to 1, applied after saturation. Chroma rolls off the gain toward fully saturated colours. */
  readonly vibrance?: number;
}

/**
 * Options of `effects.pass.bloom`.
 *
 * @example
 * import { effects } from "@aura3d/engine";
 *
 * effects.pass.bloom({ threshold: 0.8, intensity: 1.2, radius: 6, levels: 2 });
 */
export interface AuraBloomPassOptions extends AuraPostPassCommonOptions {
  /** Luminance above which a pixel glows. Default 0.8. */
  readonly threshold?: number;
  /** Half-width of the soft edge around the threshold. Default 0.1. */
  readonly knee?: number;
  /** Strength of the glow added to the image, 0 to 8. Default 1. */
  readonly intensity?: number;
  /** Blur half-width in pixels of each level, 1 to 32. Default 6. */
  readonly radius?: number;
  /** Number of levels, each half the size of the one before (1 to 3). More levels spread the glow further. Default 2. */
  readonly levels?: number;
  /** Colour multiplied into the glow. Default white. */
  readonly tint?: AuraColor | readonly number[];
}

/** Frame-local saved buffers. The chain scopes these names per instance. */
export function bloomResources(name = "bloom") {
  return {
    bright: name + ".bright",
    level(index: number) {
      if (!Number.isInteger(index) || index < 0 || index > 2) fail("bloom level must be 0, 1 or 2");
      return name + ".level" + index;
    }
  };
}

export interface LensLightOptions extends AuraPostPassCommonOptions {
  /** Named saved buffer, live 2D texture, or zero-based level of the default bloom chain. */
  readonly light?: string | AuraTextureRef | number;
  readonly intensity?: number;
}

function lensInput(light: LensLightOptions["light"], fallback: string, dirt?: AuraTextureRef): PassExtra {
  const input = typeof light === "number" ? bloomResources().level(light) : light ?? fallback;
  const textures: Record<string, AuraTextureRef> = dirt ? { u_dirt: tex(dirt, "lensDirt texture") } : {};
  if (typeof input === "string") return { reads: { u_light: input }, ...(dirt ? { textures } : {}) };
  return { textures: { ...textures, u_light: tex(input, "lens light") } };
}

const DIRT_GLSL = `
uniform sampler2D u_light;
uniform sampler2D u_dirt;
uniform float u_intensity;
void main() {
  vec4 base = texture(u_color, v_uv);
  float ratio = (u_texelSize.y / u_texelSize.x) * float(textureSize(u_dirt, 0).y) / float(textureSize(u_dirt, 0).x);
  vec2 crop = min(vec2(1.0), vec2(ratio, 1.0 / ratio));
  vec3 dirt = texture(u_dirt, (v_uv - 0.5) * crop + 0.5).rgb;
  outColor = vec4(base.rgb + dirt * texture(u_light, v_uv).rgb * u_intensity, base.a);
}`;

// Inverse-map each mirrored ghost so every bright region produces a copy.
// Reject out-of-frame samples even when the input uses clamp-to-edge.
const ghostGlsl = (count: number) => `
uniform sampler2D u_light;
uniform float u_intensity;
uniform vec3 u_tint;
uniform float u_threshold;
uniform float u_spacing;
vec3 ghost(vec2 uv) {
  vec3 light = texture(u_light, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  float edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
  float peak = max(light.r, max(light.g, light.b));
  return light * (1.0 - step(0.5, edge)) * max(0.0, peak - u_threshold) / max(peak, 0.00001);
}
void main() {
  vec4 base = texture(u_color, v_uv);
  vec3 glow = ${Array.from({ length: count }, (_, i) => `ghost(vec2(0.5) - (v_uv - 0.5) / (u_spacing * ${i + 1}.0))`).join(" + ")};
  outColor = vec4(base.rgb + u_tint * glow * u_intensity, base.a);
}`;

/**
 * Ready-made passes, as `effects.pass.*`. List them in `effects.chain({ passes: [...] })`.
 *
 * @example
 * import { createAuraApp, effects, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const chain = app.post?.addChain?.(effects.chain({ name: "look", passes: [
 *   effects.pass.colorCorrection({ contrast: 0.1, saturation: 1.1 }),
 *   effects.pass.bloom({ threshold: 0.8 }),
 *   effects.pass.sharpen({ strength: 0.3 })
 * ] }));
 */
export const postPassLibrary = {
  upscale, reproject, denoise, depthAwareBlend, contactShadowMask,
  bloomResources,
  /** Add aspect-fitted dirt lit by a channel-preserving blur. Place after the bloom group. */
  lensDirt: (options: LensLightOptions & { readonly texture: AuraTextureRef }): AuraCustomPostPass =>
    pass("lens-dirt", options, DIRT_GLSL, { u_intensity: num(options.intensity, 1, "lensDirt intensity", 0, 8) },
      lensInput(options.light, bloomResources().level(0), tex(options.texture, "lensDirt texture"))),

  /** Mirror thresholded bloom highlights about the optical centre. */
  lensFlare: (options: LensLightOptions & { readonly count?: number; readonly spacing?: number;
    readonly threshold?: number; readonly tint?: AuraColor | readonly number[] } = {}): AuraCustomPostPass => {
    const count = num(options.count, 4, "lensFlare count", 1, 16);
    if (!Number.isInteger(count)) fail("lensFlare count must be an integer");
    return pass("lens-flare", options, ghostGlsl(count), {
      u_tint: rgb(options.tint, [1, 1, 1], "lensFlare tint"),
      u_threshold: num(options.threshold, 0, "lensFlare threshold", 0, 64),
      u_spacing: num(options.spacing, 0.25, "lensFlare spacing", 0.01, 4),
      u_intensity: num(options.intensity, 0.3, "lensFlare intensity", 0, 8)
    }, lensInput(options.light, bloomResources().bright));
  },

  fullscreen: (options: AuraShaderPassOptions): AuraCustomPostPass => postEffectBuilders.shaderPass(options),
  /** Draw scene geometry with optional material override into a borrowed target. */
  draw: scenePass,
  scene: scenePass,
  /** Issue geometry or fullscreen commands inside an active device frame. */
  withTarget: withPostTarget,
  transition: sceneTransition,
  geometryMask,
  /**
   * Copy the chain's colour unchanged. Useful as a full-size last pass after a scaled one.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.copy();
   */
  copy: (options: AuraPostPassCommonOptions = {}): AuraCustomPostPass => pass("copy", options, COPY_GLSL, {}),

  /**
   * Keep the chain's current colour under a name for later passes (`reads`, `source`, `mask.buffer`), without
   * changing what the next pass reads.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.chain({ passes: [effects.pass.save({ as: "scene" }), effects.pass.blur({ radius: 8 }), effects.pass.blend({ buffer: "scene", mode: "screen" })] });
   */
  save: (options: AuraPostPassCommonOptions & ({ readonly as: string; readonly target?: never } |
    { readonly as?: string; readonly target: NonNullable<AuraCustomPostPass["destination"]>; readonly lifetime: "external" })): AuraCustomPostPass => {
    const saved = pass(options.as ? `save-${options.as}` : "save", options, COPY_GLSL, {}, { ...(options.as ? { saveAs: options.as } : {}), swap: false });
    if (options.target) {
      if (options.lifetime !== "external") fail("save target requires external lifetime");
      return Object.assign(saved, { destination: options.target, storeOp: "store" as const });
    }
    if (!options.as) fail("save needs a name or an external target");
    return saved;
  },

  /**
   * Draw a texture over the frame, weighted by its alpha and `opacity`.
   *
   * @example
   * import { effects, texture } from "@aura3d/engine";
   *
   * const logoTexture = texture.data({ width: 1, height: 1, data: new Uint8Array(4) });
   * effects.pass.texture({ texture: logoTexture, opacity: 0.5 });
   */
  texture: (options: CubeTexturePassOptions | (AuraPostPassCommonOptions & { readonly texture: AuraTextureRef; readonly opacity?: number; readonly sourceColorSpace?: "linear" | "srgb" })): AuraCustomPostPass => {
    const u_opacity = num(options?.opacity, 1, "texture opacity", 0, 1);
    if (options && "cube" in options) {
      const m = options.cameraOrientation;
      if (!m || ![9, 16].includes(m.length) || !m.every(Number.isFinite)) fail("cube needs a 3x3 or 4x4 camera orientation");
      const y = Math.tan(num(options.fovY, Math.PI / 2, "fovY", 0.001, Math.PI - 0.001) / 2);
      return pass("cube", options, sourceShader(CUBE_GLSL, options.sourceColorSpace), {
        u_opacity, u_yaw: num(options.yaw, 0, "yaw", -Number.MAX_VALUE, Number.MAX_VALUE),
        u_orientation: m.length === 9 ? m : [0, 1, 2, 4, 5, 6, 8, 9, 10].map(i => m[i]!),
        u_extent: [y * num(options.aspect, 1, "aspect", 0.001, 1000), y]
      }, { insertAt: "before-tonemap", textures: { u_image: tex(options.cube, "cube") } });
    }
    return pass("texture", options, sourceShader(TEXTURE_GLSL, options?.sourceColorSpace), { u_opacity }, { ...(options?.sourceColorSpace ? { insertAt: "before-tonemap" as const } : {}), textures: { u_image: tex(options?.texture, "texture") } });
  },

  /**
   * Blend the frame with a second image: an app texture or an earlier pass's saved output. `amount` is the share
   * of the blended result. By default opacity scales RGB and preserves input alpha.
   * Straight mode scales mixed RGBA. Associated mode takes straight inputs and
   * weights each RGB by its own alpha before mixing, returning premultiplied RGBA.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.blend({ buffer: "scene", mode: "add", amount: 0.5 });
   */
  blend: (options: AuraPostPassCommonOptions & { readonly texture?: AuraTextureRef; readonly buffer?: string; readonly mode?: (typeof BLEND_MODES)[number]; readonly alphaMode?: (typeof ALPHA_MODES)[number]; readonly amount?: number; readonly opacity?: number }): AuraCustomPostPass => {
    const alphaMode = ALPHA_MODES.indexOf(options?.alphaMode ?? "preserve");
    if (alphaMode < 0) fail("effects.pass.blend alphaMode must be preserve, straight or associated");
    const mode = BLEND_MODES.indexOf(options?.mode ?? "mix");
    if (mode < 0) fail(`effects.pass.blend mode must be one of ${BLEND_MODES.join(", ")}`);
    if ((options?.texture === undefined) === (options?.buffer === undefined)) fail("effects.pass.blend needs exactly one of texture or buffer");
    return pass("blend", options, BLEND_GLSL, { u_alphaMode: alphaMode, u_amount: num(options.amount, 1, "blend amount", 0, 1), u_opacity: num(options.opacity, 1, "blend opacity", 0, 1), u_mode: mode },
      options.texture ? { textures: { u_other: tex(options.texture, "blend texture") } } : { reads: { u_other: options.buffer! } });
  },

  /**
   * Separable blur: a horizontal and a vertical step (two passes, named `<name>-h` and `<name>-v`).
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.blur({ radius: 6, kernel: "gaussian" });
   */
  blur: (options: AuraBlurPassOptions = {}): readonly AuraCustomPostPass[] => {
    const kernel = BLUR_KERNELS.indexOf(options.kernel ?? "gaussian");
    if (kernel < 0) fail(`effects.pass.blur kernel must be one of ${BLUR_KERNELS.join(", ")}`);
    const radius = num(options.radius, 4, "blur radius", 0, 32);
    const scale = options.scale === undefined ? undefined : num(options.scale, 1, "blur scale", 0.0625, 1);
    const name = options.name ?? "blur";
    const step = (suffix: string, direction: readonly [number, number], halfWidth: number): AuraCustomPostPass =>
      pass(`${name}-${suffix}`, { ...options, name: `${name}-${suffix}` }, BLUR_GLSL, { u_direction: direction, u_radius: halfWidth, u_kernel: kernel }, scale !== undefined && scale !== 1 ? { scale } : {});
    const steps = [
      step("h", [1, 0], num(options.radiusX, radius, "blur radiusX", 0, 32)),
      step("v", [0, 1], num(options.radiusY, radius, "blur radiusY", 0, 32))
    ];
    // A scaled blur ends with a full-size copy so the chain's colour returns to the frame size.
    return scale !== undefined && scale !== 1 ? [...steps, pass(`${name}-up`, { ...options, name: `${name}-up` }, COPY_GLSL, {})] : steps;
  },

  /**
   * One-pass blur with 1 to 64 equal-area disc taps in output pixels, rotated by a per-pixel hash.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.hashBlur({ radius: 8, samples: 16 });
   */
  hashBlur: (options: AuraPostPassCommonOptions & { readonly radius?: number; readonly samples?: number } = {}): AuraCustomPostPass =>
    pass("hash-blur", options, HASH_BLUR_GLSL, { u_radius: num(options.radius, 6, "hashBlur radius", 0, 64), u_samples: num(options.samples, 16, "hashBlur samples", 1, 64) }),

  /**
   * Blur towards a point of the frame (`center` in 0 to 1, origin bottom left). Each tap further along the way to
   * the centre weighs `decay` times the one before (1 weighs them equally; below 1 keeps the image sharper and
   * leaves a streak). `exposure` multiplies the result.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.radialBlur({ center: [0.5, 0.5], strength: 0.2, samples: 16 });
   */
  radialBlur: (options: AuraPostPassCommonOptions & { readonly center?: readonly [number, number]; readonly strength?: number; readonly samples?: number; readonly decay?: number; readonly exposure?: number } = {}): AuraCustomPostPass => {
    const center = options.center ?? [0.5, 0.5];
    if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite)) fail("effects.pass.radialBlur center must be [x, y]");
    return pass("radial-blur", options, RADIAL_BLUR_GLSL, {
      u_center: center, u_strength: num(options.strength, 0.15, "radialBlur strength", 0, 1), u_samples: num(options.samples, 16, "radialBlur samples", 2, 64),
      u_decay: num(options.decay, 1, "radialBlur decay", 0, 1), u_exposure: num(options.exposure, 1, "radialBlur exposure", 0, 8)
    });
  },

  /**
   * Sobel edge detection. `overlay: true` draws `color` on the edges over the image; otherwise the output is the
   * edge strength in grey.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.sobel({ overlay: true, color: "#000000", strength: 2 });
   */
  sobel: (options: AuraEdgePassOptions = {}): AuraCustomPostPass => edgePass("sobel", 0, options),

  /**
   * Frei-Chen edge detection: the share of the neighbourhood's energy that lies in the four edge masks of the
   * Frei-Chen basis. It does not depend on contrast, so faint edges score as high as strong ones (0.71 on the dark
   * side of a straight step, 0.5 on the bright side).
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.freiChen({ strength: 1.5 });
   */
  freiChen: (options: AuraEdgePassOptions = {}): AuraCustomPostPass => edgePass("frei-chen", 1, options),

  /**
   * Shift red one way and blue the other along `angle` (radians) by `amount` (fraction of the frame).
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.rgbShift({ amount: 0.005, angle: 0 });
   */
  rgbShift: (options: AuraPostPassCommonOptions & { readonly amount?: number; readonly angle?: number } = {}): AuraCustomPostPass =>
    pass("rgb-shift", options, RGB_SHIFT_GLSL, { u_amount: num(options.amount, 0.005, "rgbShift amount", 0, 1), u_angle: num(options.angle, 0, "rgbShift angle", -1e6, 1e6) }),

  /**
   * Radial chromatic aberration: colour channels separate with distance from `center` (0 to 1, origin bottom
   * left). `strength` is the relative change of scale of the red and blue images; `scale` enlarges the whole
   * picture about the centre (above 1 hides the frame edge that the fringes would otherwise sample past).
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.chromaticAberration({ strength: 0.02, center: [0.5, 0.5] });
   */
  chromaticAberration: (options: AuraPostPassCommonOptions & { readonly strength?: number; readonly center?: readonly [number, number]; readonly scale?: number } = {}): AuraCustomPostPass => {
    const center = options.center ?? [0.5, 0.5];
    if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite)) fail("effects.pass.chromaticAberration center must be [x, y]");
    return pass("chromatic-aberration", options, CHROMATIC_ABERRATION_GLSL, {
      u_center: center, u_strength: num(options.strength, 0.01, "chromaticAberration strength", 0, 1), u_scale: num(options.scale, 1, "chromaticAberration scale", 0.1, 10)
    });
  },

  /**
   * Sharpen with an unsharp mask clamped to the range of each pixel and its four neighbours, so a blurred edge
   * gets steeper and nothing rings. Strength (0 to 4, default 0.5) weights each centre-minus-neighbour
   * difference by the product of both opacities. Alpha is preserved. In adaptive mode, multiply each gain
   * by 1 minus the local channel span in display space (0 to 1), suppressing high-contrast edges.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.sharpen({ mode: "adaptive", strength: 0.5 });
   */
  sharpen: (options: AuraPostPassCommonOptions & { readonly strength?: number; readonly mode?: "unsharp" | "adaptive" } = {}): AuraCustomPostPass => {
    const mode = options.mode ?? "unsharp";
    if (mode !== "unsharp" && mode !== "adaptive") fail("effects.pass.sharpen mode must be unsharp or adaptive");
    return pass("sharpen", options, SHARPEN_GLSL, {
      u_strength: num(options.strength, 0.5, "sharpen strength", 0, 4), u_adaptive: mode === "adaptive" ? 1 : 0
    });
  },

  /**
   * Greyscale by Rec. 709 luminance. `amount` 0 to 1.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.greyscale({ amount: 1 });
   */
  greyscale: (options: AuraFilterPassOptions = {}): AuraCustomPostPass => filterPass("greyscale", 0, options),

  /**
   * Sepia tone. `amount` 0 to 1.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.sepia({ amount: 0.8 });
   */
  sepia: (options: AuraFilterPassOptions = {}): AuraCustomPostPass => filterPass("sepia", 1, options),

  /**
   * Two-strip Technicolor look: green and blue are averaged.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.technicolor();
   */
  technicolor: (options: AuraFilterPassOptions = {}): AuraCustomPostPass => filterPass("technicolor", 2, options),

  /**
   * Bleach bypass: higher contrast and lower saturation, as from film that skipped the bleach bath.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.bleachBypass({ amount: 0.7 });
   */
  bleachBypass: (options: AuraFilterPassOptions = {}): AuraCustomPostPass => filterPass("bleach-bypass", 3, options),

  /**
   * Luminance multiplied by one colour.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.colorify({ color: "#33ff66" });
   */
  colorify: (options: AuraFilterPassOptions & { readonly color?: AuraColor | readonly number[] } = {}): AuraCustomPostPass =>
    filterPass("colorify", 4, options, rgb(options.color, [1, 1, 1], "colorify color")),

  /**
   * Colour correction in one pass: exposure, ASC CDL slope/offset/power, per-channel power, multiply and add,
   * brightness, contrast, hue rotation, saturation and vibrance, in that order.
   * The default anchor works in display RGB. A chain at an HDR anchor works in scene-linear RGB.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.colorCorrection({ hue: Math.PI / 6, saturation: 1.2, brightness: 0.05, contrast: 0.1 });
   */
  colorCorrection: (options: AuraColorCorrectionPassOptions = {}): AuraCustomPostPass => pass("color-correction", options, CORRECTION_GLSL, {
    u_exposure: num(options.exposure, 1, "colorCorrection exposure", 0, 64),
    u_slope: triple(options.slope, 1, "colorCorrection slope"), u_offset: triple(options.offset, 0, "colorCorrection offset"), u_power: triple(options.power, 1, "colorCorrection power"),
    u_powRgb: triple(options.powRgb, 1, "colorCorrection powRgb"), u_mulRgb: triple(options.mulRgb, 1, "colorCorrection mulRgb"), u_addRgb: triple(options.addRgb, 0, "colorCorrection addRgb"),
    u_brightness: num(options.brightness, 0, "colorCorrection brightness", -1, 1), u_contrast: num(options.contrast, 0, "colorCorrection contrast", -1, 1),
    u_hue: num(options.hue, 0, "colorCorrection hue", -1e6, 1e6), u_saturation: num(options.saturation, 1, "colorCorrection saturation", 0, 8),
    u_vibrance: num(options.vibrance, 0, "colorCorrection vibrance", -1, 1)
  }),

  /**
   * Film look: grain, scanlines and optional greyscale. `animate: false` freezes the grain.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.film({ noise: 0.3, scanlines: 0.4, scanlineCount: 240, grayscale: true });
   */
  film: (options: AuraPostPassCommonOptions & { readonly noise?: number; readonly scanlines?: number; readonly scanlineCount?: number; readonly grayscale?: boolean; readonly animate?: boolean } = {}): AuraCustomPostPass =>
    pass("film", options, FILM_GLSL, {
      u_noise: num(options.noise, 0.35, "film noise", 0, 1), u_scanlines: num(options.scanlines, 0.25, "film scanlines", 0, 1),
      u_scanlineCount: num(options.scanlineCount, 240, "film scanlineCount", 1, 8192), u_grayscale: options.grayscale ? 1 : 0, u_animate: options.animate === false ? 0 : 1
    }),

  /**
   * Mirror one half of the frame onto the other. `side` names the half that is kept.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.mirror({ side: "left" });
   */
  mirror: (options: AuraPostPassCommonOptions & { readonly side?: (typeof MIRROR_SIDES)[number] } = {}): AuraCustomPostPass => {
    const side = MIRROR_SIDES.indexOf(options.side ?? "left");
    if (side < 0) fail(`effects.pass.mirror side must be one of ${MIRROR_SIDES.join(", ")}`);
    return pass("mirror", options, MIRROR_GLSL, { u_side: side });
  },

  /**
   * Fold into 1 to 64 mirrored sectors in pixel space. The centre is in bottom-left UVs (default
   * [0.5, 0.5]). Angle is in radians. Out-of-frame samples clamp to the nearest edge pixel.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.kaleidoscope({ sides: 6, angle: 0 });
   */
  kaleidoscope: (options: AuraPostPassCommonOptions & { readonly sides?: number; readonly angle?: number; readonly center?: readonly [number, number] } = {}): AuraCustomPostPass => {
    const sides = num(options.sides, 6, "kaleidoscope sides", 1, 64);
    if (!Number.isInteger(sides)) fail("effects.pass.kaleidoscope sides must be an integer");
    const center = options.center ?? [0.5, 0.5];
    if (!Array.isArray(center) || center.length !== 2 || ![center[0], center[1]].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
      fail("effects.pass.kaleidoscope center must be [x, y] in [0, 1]");
    }
    return pass("kaleidoscope", options, KALEIDOSCOPE_GLSL, {
      u_center: center, u_sides: sides, u_angle: num(options.angle, 0, "kaleidoscope angle", -1e6, 1e6)
    });
  },

  /**
   * CRT monitor look: barrel curvature, scanlines, corner darkening and a horizontal colour fringe.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.crt({ curvature: 0.1, scanlines: 0.3, scanlineCount: 240, vignette: 0.4, aberration: 0.002 });
   */
  crt: (options: AuraPostPassCommonOptions & { readonly curvature?: number; readonly scanlines?: number; readonly scanlineCount?: number; readonly vignette?: number; readonly aberration?: number } = {}): AuraCustomPostPass =>
    pass("crt", options, CRT_GLSL, {
      u_curvature: num(options.curvature, 0.1, "crt curvature", 0, 1), u_scanlines: num(options.scanlines, 0.3, "crt scanlines", 0, 1),
      u_scanlineCount: num(options.scanlineCount, 240, "crt scanlineCount", 1, 8192), u_vignette: num(options.vignette, 0.4, "crt vignette", 0, 2),
      u_aberration: num(options.aberration, 0.002, "crt aberration", 0, 0.1)
    }),

  /**
   * Colour lookup table. `layout: "3d"` (default) takes a 3D texture (`texture.data3d`); `layout: "strip"` takes a
   * 2D image of `size` square tiles side by side (red across a tile, green up it, blue across the tiles).
   *
   * @example
   * import { effects, texture } from "@aura3d/engine";
   *
   * const stripTexture = texture.data({ width: 256, height: 16, data: new Uint8Array(256 * 16 * 4) });
   * const lutTexture = texture.data3d({ width: 2, height: 2, depth: 2, data: new Uint8Array(32) });
   * effects.pass.lut({ texture: lutTexture, intensity: 1 });
   * effects.pass.lut({ texture: stripTexture, layout: "strip", size: 16 });
   */
  lut: (options: AuraPostPassCommonOptions & { readonly texture: AuraTextureRef; readonly layout?: "3d" | "strip"; readonly size?: number; readonly intensity?: number }): AuraCustomPostPass => {
    const layout = options?.layout ?? "3d";
    if (layout !== "3d" && layout !== "strip") fail("effects.pass.lut layout must be 3d or strip");
    const intensity = num(options?.intensity, 1, "lut intensity", 0, 1);
    const lut = tex(options?.texture, "lut texture");
    if (layout === "3d") return pass("lut", options, LUT3D_GLSL, { u_intensity: intensity }, { textures: { u_lut: lut } });
    const size = num(options.size, 16, "lut size", 2, 256);
    if (!Number.isInteger(size)) fail("effects.pass.lut size must be an integer");
    return pass("lut", options, LUT_STRIP_GLSL, { u_intensity: intensity, u_size: size }, { textures: { u_lut: lut } });
  },

  /**
   * Custom tone-mapping operator: your `vec3 toneMap(vec3 color)` runs on scene-linear colour before the output
   * stage. This replaces the built-in curve. Exposure runs before the curve and the output transfer follows it.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.toneMap({ glsl: "vec3 toneMap(vec3 color) { return color / (1.0 + color); }" });
   */
  toneMap: (options: AuraPostPassCommonOptions & { readonly glsl: string; readonly uniforms?: Readonly<Record<string, number | readonly number[]>> }): AuraCustomPostPass => {
    if (typeof options?.glsl !== "string" || !/\bvec3\s+toneMap\s*\(/.test(options.glsl)) fail("effects.pass.toneMap glsl must define `vec3 toneMap(vec3 color)`");
    if (options.mask || options.uniforms?.a3dToneExposure !== undefined) fail("effects.pass.toneMap requires an unmasked output and reserves a3dToneExposure");
    return pass("tone-map", options, `uniform float a3dToneExposure;\n${options.glsl}\nvoid main() { vec4 a3dColor = texture(u_color, v_uv); outColor = vec4(toneMap(a3dColor.rgb * a3dToneExposure), a3dColor.a); }`,
      { ...options.uniforms, a3dToneExposure: 1 }, { insertAt: "before-tonemap" });
  },

  /**
   * Bloom built from chain passes: bright extract, then for each level a horizontal and a vertical blur step, then
   * a composite that adds the glow. `2 + 2 * levels` passes; the level targets are 1/2, 1/4 and 1/8 of the frame.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.bloom({ threshold: 0.8, intensity: 1.2, radius: 6, levels: 2 });
   */
  bloom: (options: AuraBloomPassOptions = {}): readonly AuraCustomPostPass[] => {
    const name = options.name ?? "bloom";
    const resources = bloomResources(name);
    const levels = num(options.levels, 2, "bloom levels", 1, 3);
    if (!Number.isInteger(levels)) fail("effects.pass.bloom levels must be 1, 2 or 3");
    const radius = num(options.radius, 6, "bloom radius", 1, 32);
    const named = (suffix: string): AuraPostPassCommonOptions => ({ ...options, name: `${name}-${suffix}` });
    const out: AuraCustomPostPass[] = [pass(`${name}-bright`, named("bright"), BLOOM_BRIGHT_GLSL,
      { u_threshold: num(options.threshold, 0.8, "bloom threshold", 0, 64), u_knee: num(options.knee, 0.1, "bloom knee", 0, 1) },
      { saveAs: resources.bright, swap: false, scale: 0.5 })];
    let source = resources.bright;
    const reads: Record<string, string> = {};
    for (let level = 0; level < levels; level += 1) {
      const scale = 0.5 / 2 ** level;
      const blur = (suffix: string, direction: readonly [number, number], from: string, to: string): AuraCustomPostPass =>
        pass(`${name}-${suffix}${level}`, named(`${suffix}${level}`), BLUR_GLSL, { u_direction: direction, u_radius: radius, u_kernel: 0 }, { source: from, saveAs: to, swap: false, scale });
      out.push(blur("h", [1, 0], source, `${name}.h${level}`), blur("v", [0, 1], `${name}.h${level}`, resources.level(level)));
      source = resources.level(level);
      reads[`u_bloom${level}`] = source;
    }
    out.push(pass(`${name}-composite`, named("composite"), bloomCompositeGlsl(levels),
      { u_intensity: num(options.intensity, 1, "bloom intensity", 0, 8), u_tint: rgb(options.tint, [1, 1, 1], "bloom tint") }, { reads }));
    return out;
  }
} as const;

/**
 * Options of `effects.pass.sobel` and `effects.pass.freiChen`.
 *
 * @example
 * import { effects } from "@aura3d/engine";
 *
 * effects.pass.sobel({ overlay: true, color: "#ff0000", strength: 2, threshold: 0.05 });
 */
export interface AuraEdgePassOptions extends AuraPostPassCommonOptions {
  /** Draw `color` on the edges over the image; without it the output is the edge strength in grey. */
  readonly overlay?: boolean;
  /** Edge colour when `overlay` is set. Default black. */
  readonly color?: AuraColor | readonly number[];
  /** Multiplier on the edge strength. Default 1. */
  readonly strength?: number;
  /** Edge strength below this is treated as no edge. Default 0. */
  readonly threshold?: number;
}

/**
 * Options of the colour filter passes (`greyscale`, `sepia`, `technicolor`, `bleachBypass`, `colorify`).
 *
 * @example
 * import { effects } from "@aura3d/engine";
 *
 * effects.pass.sepia({ amount: 0.6 });
 */
export interface AuraFilterPassOptions extends AuraPostPassCommonOptions {
  /** 0 leaves the image unchanged, 1 applies the filter fully. Default 1. */
  readonly amount?: number;
}

function edgePass(defaultName: string, operator: number, options: AuraEdgePassOptions): AuraCustomPostPass {
  return pass(defaultName, options, EDGE_GLSL, {
    u_operator: operator, u_overlay: options.overlay ? 1 : 0, u_edgeColor: rgb(options.color, [0, 0, 0], `${defaultName} color`),
    u_strength: num(options.strength, 1, `${defaultName} strength`, 0, 64), u_threshold: num(options.threshold, 0, `${defaultName} threshold`, 0, 1)
  });
}

function filterPass(defaultName: string, filter: number, options: AuraFilterPassOptions, tint: readonly [number, number, number] = [1, 1, 1]): AuraCustomPostPass {
  return pass(defaultName, options, FILTER_GLSL, { u_filter: filter, u_amount: num(options.amount, 1, `${defaultName} amount`, 0, 1), u_tint: tint });
}

/** Expand bloom into graph nodes without copying its bright extract. The
 * optional source also supplies the base scene for the final composite. */
export function bloomGraph(options: AuraBloomPassOptions & { readonly source?: string } = {}) {
  const output = options.name ?? "bloom";
  const passes: Record<string, AuraCustomPostPass> = Object.create(null);
  const nodes: PostDagNode[] = [];
  for (const step of postPassLibrary.bloom(options)) {
    const { saveAs, source, reads, ...shader } = step;
    const id = typeof saveAs === "string" ? saveAs : output;
    passes[id] = shader;
    nodes.push({ id, pass: id, source: source ?? options.source, ...(reads ? { reads } : {}) });
  }
  return { nodes, passes, output, ...bloomResources(output) };
}

export const postChainBuilders = {
  bloomGraph,
  graph: compilePostDag,
  replayChainEdit: replayPostChainEdit,
  /**
   * Build an ordered chain of passes: each reads the previous pass's output. Give the result to
   * `app.post.addChain(...)`, which returns a handle to enable, insert, move and remove passes at runtime.
   *
   * @example
   * import { createAuraApp, effects, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * const chain = app.post?.addChain?.(effects.chain({
   *   name: "fx",
   *   insertAt: "after-tonemap",
   *   passes: [effects.pass.sepia(), effects.shaderPass({ name: "mine", glsl: "void main() { outColor = texture(u_color, v_uv).bgra; }" })]
   * }));
   * chain?.setEnabled("sepia", false);
   */
  chain: (options: AuraPostChainOptions): AuraPostChain => createPostChain(options),
  /**
   * Ready-made passes for a chain: blur, bloom, edge detection, colour filters and correction, LUT, film, CRT and
   * more. Each call returns a pass, or a group of passes, to list in `effects.chain({ passes: [...] })`.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.chain({ name: "look", passes: [effects.pass.colorCorrection({ saturation: 1.1 }), effects.pass.sharpen({ strength: 0.3 })] });
   */
  pass: postPassLibrary
} as const;
