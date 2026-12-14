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

const NORMAL_FROM_HEIGHT_GLSL = `
uniform sampler2D u_height;
uniform vec2 u_step;
uniform vec2 u_scale;
uniform float u_ySign;
uniform int u_repeat;
float sampleHeight(vec2 uv, vec2 size) {
  vec2 coord = uv;
  if (u_repeat == 1) coord = fract(coord);
  ivec2 pixel = ivec2(clamp(floor(coord * size), vec2(0.0), size - vec2(1.0)));
  return texelFetch(u_height, pixel, 0).r;
}
void main() {
  vec2 size = vec2(textureSize(u_height, 0));
  vec2 stepSize = u_step;
  if (u_step.x == 0.0) stepSize = vec2(1.0) / size;
  float h = sampleHeight(v_uv, size);
  float du = h - sampleHeight(v_uv + vec2(stepSize.x, 0.0), size);
  float dv = h - sampleHeight(v_uv + vec2(0.0, stepSize.y), size);
  vec3 n = normalize(vec3(du * u_scale.x, dv * u_scale.y * u_ySign, 1.0));
  outColor = vec4(n * 0.5 + 0.5, 1.0);
}`;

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
  vec3 base = a.rgb;
  vec3 b = other.rgb;
  if (u_alphaMode == 2 && u_mode != 0) {
    base = a.a > 0.0 ? a.rgb / a.a : vec3(0.0);
    b = other.a > 0.0 ? other.rgb / other.a : vec3(0.0);
  }
  vec3 r = b;
  if (u_mode == 1) { r = base + b; }
  else if (u_mode == 2) { r = base * b; }
  else if (u_mode == 3) { r = 1.0 - (1.0 - base) * (1.0 - b); }
  else if (u_mode == 4) { r = abs(base - b); }
  else if (u_mode == 5) { r = max(base, b); }
  else if (u_mode == 6) { r = min(base, b); }
  if (u_alphaMode == 2 && u_mode != 0) { r *= other.a; }
  float alpha = a.a;
  if (u_alphaMode != 0) { alpha = mix(a.a, other.a, u_amount) * u_opacity; }
  outColor = vec4(mix(a.rgb, r, u_amount) * u_opacity, alpha);
}`;

/** Separable blur along u_direction. Kernel: 0 gaussian (sigma = radius / 2), 1 box, 2 triangle. */
const blurGlsl = (explicitSigma = false): string => `
uniform vec2 u_direction;
uniform float u_radius;
uniform int u_kernel;
${explicitSigma ? "uniform float u_sigma;" : ""}
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  float sigma = ${explicitSigma ? "u_sigma" : "max(u_radius * 0.5, 0.001)"};
  for (int i = -32; i <= 32; i++) {
    float x = float(i);
    if (abs(x) > u_radius) continue;
    float w = 1.0;
    if (u_kernel == 0) { w = exp(-(x * x) / (2.0 * sigma * sigma)); }
    else if (u_kernel == 2) { w = 1.0 - abs(x) / (u_radius + 1.0); }
    sum += texture(u_color, v_uv + u_direction * u_texelSize * x) * w;
    total += w;
  }
  outColor = sum / total;
}`;
const BLUR_GLSL = blurGlsl();
const BLOOM_GAUSSIAN_GLSL = blurGlsl(true);

const HASH_BLUR_GLSL = `
uniform float u_radius;
uniform float u_samples;
float a3dHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec4 sum = vec4(0.0);
  float count = 0.0;
  for (int i = 0; i < 64; i++) {
    float k = float(i);
    if (k >= u_samples) break;
    float angle = a3dHash(gl_FragCoord.xy + k * 1.618) * 6.2831853;
    float dist = sqrt(a3dHash(gl_FragCoord.yx + k * 2.399)) * u_radius;
    sum += texture(u_color, v_uv + vec2(cos(angle), sin(angle)) * dist * u_texelSize);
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
  outColor = vec4(texture(u_color, clamp(v_uv + offset, 0.0, 1.0)).r, base.g, texture(u_color, clamp(v_uv - offset, 0.0, 1.0)).b, base.a);
}`;

/** Red is sampled nearer the centre (its image grows) and blue further out (its image shrinks). */
const CHROMATIC_ABERRATION_GLSL = `
uniform vec2 u_center;
uniform float u_strength;
uniform float u_scale;
void main() {
  vec2 d = (v_uv - u_center) / u_scale;
  vec4 base = texture(u_color, clamp(u_center + d, 0.0, 1.0));
  outColor = vec4(texture(u_color, clamp(u_center + d * (1.0 - u_strength), 0.0, 1.0)).r, base.g, texture(u_color, clamp(u_center + d * (1.0 + u_strength), 0.0, 1.0)).b, base.a);
}`;

/**
 * Unsharp mask on the five-tap cross, clamped per channel to the range of the pixel and its four neighbours. The
 * clamp means the result never leaves the local range: a blurred edge gets steeper, and a flat area or an already
 * hard edge is unchanged, with no bright or dark halo beside it.
 */
const SHARPEN_GLSL = `
uniform float u_strength;
void main() {
  vec4 e = texture(u_color, v_uv);
  vec3 b = texture(u_color, v_uv + vec2(0.0, u_texelSize.y)).rgb;
  vec3 d = texture(u_color, v_uv - vec2(u_texelSize.x, 0.0)).rgb;
  vec3 f = texture(u_color, v_uv + vec2(u_texelSize.x, 0.0)).rgb;
  vec3 h = texture(u_color, v_uv - vec2(0.0, u_texelSize.y)).rgb;
  vec3 lowest = min(e.rgb, min(min(b, d), min(f, h)));
  vec3 highest = max(e.rgb, max(max(b, d), max(f, h)));
  vec3 sharpened = e.rgb * (1.0 + 4.0 * u_strength) - (b + d + f + h) * u_strength;
  outColor = vec4(clamp(sharpened, lowest, highest), e.a);
}`;

const ADAPTIVE_SHARPEN_GLSL = `
uniform float u_sharpness;
vec3 visibleNeighbor(vec4 neighbor, vec3 center) {
  return mix(center, clamp(neighbor.rgb, 0.0, 1.0), clamp(neighbor.a, 0.0, 1.0));
}
void main() {
  ivec2 size = textureSize(u_color, 0);
  ivec2 bound = size - ivec2(1);
  ivec2 p = clamp(ivec2(floor(v_uv * vec2(size))), ivec2(0), bound);
  vec4 center = texelFetch(u_color, p, 0);
  if (u_sharpness == 2.0 || center.a <= 0.0) {
    outColor = center;
    return;
  }
  vec3 e = clamp(center.rgb, 0.0, 1.0);
  vec3 b = visibleNeighbor(texelFetch(u_color, max(p - ivec2(0, 1), ivec2(0)), 0), e);
  vec3 d = visibleNeighbor(texelFetch(u_color, max(p - ivec2(1, 0), ivec2(0)), 0), e);
  vec3 f = visibleNeighbor(texelFetch(u_color, min(p + ivec2(1, 0), bound), 0), e);
  vec3 h = visibleNeighbor(texelFetch(u_color, min(p + ivec2(0, 1), bound), 0), e);
  vec3 mn = min(min(b, d), min(f, h));
  vec3 mx = max(max(b, d), max(f, h));
  vec3 low = -min(mn, e) / max(4.0 * mx, vec3(0.000001));
  vec3 high = -(vec3(1.0) - max(mx, e)) / max(4.0 * (vec3(1.0) - mn), vec3(0.000001));
  vec3 limit = max(low, high);
  float lobe = clamp(max(limit.r, max(limit.g, limit.b)), -0.1875, 0.0) * exp2(-u_sharpness);
  outColor = vec4(clamp((e + lobe * (b + d + f + h)) / (1.0 + 4.0 * lobe), 0.0, 1.0), center.a);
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
 * grey axis, saturation and vibrance.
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
  float luma = a3dLuma(c);
  c = mix(vec3(luma), c, u_saturation);
  float largest = max(c.r, max(c.g, c.b));
  float mean = (c.r + c.g + c.b) / 3.0;
  float weight = (largest - mean) * u_vibrance * -3.0;
  c = mix(c, vec3(largest), weight);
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
void main() {
  vec2 p = v_uv - 0.5;
  float r = length(p);
  float a = atan(p.y, p.x) + u_angle;
  float tau = 6.2831853;
  a = mod(a, tau / u_sides);
  a = abs(a - tau / u_sides * 0.5);
  outColor = texture(u_color, r * vec2(cos(a), sin(a)) + 0.5);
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

const LENS_DIRT_GLSL = `
uniform sampler2D u_dirt;
uniform sampler2D u_light;
uniform float u_intensity;
void main() {
  vec4 base = texture(u_color, v_uv);
  vec2 dirtSize = vec2(textureSize(u_dirt, 0));
  float ratio = (u_texelSize.y / u_texelSize.x) / (dirtSize.x / dirtSize.y);
  vec2 uv = (v_uv - 0.5) * vec2(max(1.0, ratio), max(1.0, 1.0 / ratio)) + 0.5;
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  vec3 dirt = texture(u_dirt, clamp(uv, vec2(0.0), vec2(1.0))).rgb * inside.x * inside.y;
  outColor = vec4(base.rgb + dirt * texture(u_light, v_uv).rgb * u_intensity, base.a);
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

const BLEND_MODES = ["mix", "add", "multiply", "screen", "difference", "lighten", "darken"] as const;
const BLEND_ALPHA_MODES = ["preserve", "straight-rgba", "associated-alpha"] as const;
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
  /** Kernel half-width in pixels of the pass input, 0 to 32. Default 4. */
  readonly radius?: number;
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
  /** -1 to 1, using three.js r187 vibrance. Specifying it runs the pass before tone mapping on linear RGB. */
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

/** Options for a single-scale, threshold-free Gaussian bloom. */
export interface AuraConvolutionBloomPassOptions extends AuraPostPassCommonOptions {
  /** Kernel half-width in blur-target pixels, an integer from 1 to 32. Default 4. */
  readonly radius?: number;
  /** Gaussian standard deviation in blur-target pixels, from 0.001 to 32. Defaults to half the radius. */
  readonly sigma?: number;
  /** Blur-target resolution relative to the frame, from 1/16 to 1. Default 1. */
  readonly scale?: number;
  /** Strength of the additive glow, from 0 to 8. Default 1. */
  readonly intensity?: number;
}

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
  save: (options: AuraPostPassCommonOptions & { readonly as: string }): AuraCustomPostPass =>
    pass(`save-${options?.as}`, options, COPY_GLSL, {}, { saveAs: options?.as, swap: false }),

  /**
   * Draw a texture over the frame, weighted by its alpha and `opacity`.
   *
   * @example
   * import { effects, texture } from "@aura3d/engine";
   *
   * const logoTexture = texture.data({ width: 1, height: 1, data: new Uint8Array(4) });
   * effects.pass.texture({ texture: logoTexture, opacity: 0.5 });
   */
  texture: (options: AuraPostPassCommonOptions & { readonly texture: AuraTextureRef; readonly opacity?: number }): AuraCustomPostPass =>
    pass("texture", options, TEXTURE_GLSL, { u_opacity: num(options?.opacity, 1, "texture opacity", 0, 1) }, { textures: { u_image: tex(options?.texture, "texture") } }),

  /** Add aspect-fitted dirt lit by an RGB texture or a named chain resource such as `bloom.level0`. */
  lensDirt: (options: AuraPostPassCommonOptions & { readonly texture: AuraTextureRef; readonly light: AuraTextureRef | string; readonly intensity?: number }): AuraCustomPostPass => {
    const u_dirt = tex(options?.texture, "lensDirt texture");
    const light = options.light;
    return pass("lens-dirt", options, LENS_DIRT_GLSL, { u_intensity: num(options.intensity, 1, "lensDirt intensity", 0, 1) },
      typeof light === "string" ? { textures: { u_dirt }, reads: { u_light: light } } : { textures: { u_dirt, u_light: tex(light, "lensDirt light") } });
  },

  /**
   * Blend the frame with a second image: an app texture or an earlier pass's saved output. `amount` is the share
   * of the blended result. `preserve` (default) leaves frame alpha unchanged and scales only RGB by `opacity`.
   * `straight-rgba` blends straight RGB and alpha independently and scales both by `opacity`.
   * `associated-alpha` expects and returns premultiplied RGB; color modes operate on straight RGB before reassociation.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.blend({ buffer: "scene", mode: "add", amount: 0.5 });
   */
  blend: (options: AuraPostPassCommonOptions & { readonly texture?: AuraTextureRef; readonly buffer?: string; readonly mode?: (typeof BLEND_MODES)[number]; readonly amount?: number; readonly opacity?: number; readonly alphaMode?: (typeof BLEND_ALPHA_MODES)[number] }): AuraCustomPostPass => {
    const mode = BLEND_MODES.indexOf(options?.mode ?? "mix");
    if (mode < 0) fail(`effects.pass.blend mode must be one of ${BLEND_MODES.join(", ")}`);
    const alphaMode = BLEND_ALPHA_MODES.indexOf(options?.alphaMode ?? "preserve");
    if (alphaMode < 0) fail(`effects.pass.blend alphaMode must be one of ${BLEND_ALPHA_MODES.join(", ")}`);
    if ((options?.texture === undefined) === (options?.buffer === undefined)) fail("effects.pass.blend needs exactly one of texture or buffer");
    return pass("blend", options, BLEND_GLSL, { u_amount: num(options.amount, 1, "blend amount", 0, 1), u_opacity: num(options.opacity, 1, "blend opacity", 0, 1), u_mode: mode, u_alphaMode: alphaMode },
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
    const step = (suffix: string, direction: readonly [number, number]): AuraCustomPostPass =>
      pass(`${name}-${suffix}`, { ...options, name: `${name}-${suffix}` }, BLUR_GLSL, { u_direction: direction, u_radius: radius, u_kernel: kernel }, scale !== undefined && scale !== 1 ? { scale } : {});
    const steps = [step("h", [1, 0]), step("v", [0, 1])];
    // A scaled blur ends with a full-size copy so the chain's colour returns to the frame size.
    return scale !== undefined && scale !== 1 ? [...steps, pass(`${name}-up`, { ...options, name: `${name}-up` }, COPY_GLSL, {})] : steps;
  },

  /**
   * One-pass blur from random taps in a disc: cheap and grainy.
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
   * Shift red one way and blue the other along `angle` (radians) by `amount` in normalized UV units.
   * At angle 0, use 2 / output width for a two-pixel shift. Samples outside the frame use the nearest edge.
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
   * picture about the centre. Samples outside the frame use the nearest edge.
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
   * The default unsharp mask takes `strength` in [0,4]. Adaptive mode takes r187 RCAS `sharpness` in [0,2]
   * (0 strongest, default 0.2, 2 bypass), works on normalized display RGB, and weights neighbors by coverage.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.sharpen({ strength: 0.5 });
   */
  sharpen: (options: AuraPostPassCommonOptions & (
    { readonly mode?: "unsharp"; readonly strength?: number } | { readonly mode: "adaptive"; readonly sharpness?: number }
  ) = {}): AuraCustomPostPass => {
    if (options.mode === "adaptive") return pass("sharpen", options, ADAPTIVE_SHARPEN_GLSL, {
      u_sharpness: num(options.sharpness, 0.2, "sharpen sharpness", 0, 2)
    });
    if (options.mode !== undefined && options.mode !== "unsharp") fail("effects.pass.sharpen mode must be unsharp or adaptive");
    return pass("sharpen", options, SHARPEN_GLSL, { u_strength: num(options.strength, 0.5, "sharpen strength", 0, 4) });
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
   * brightness, contrast, hue rotation and saturation. Defaults to display space after tone mapping.
   * Author `vibrance` to run the correction in linear RGB before tone mapping, with vibrance applied last.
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
  }, options.vibrance === undefined ? {} : { insertAt: "before-tonemap" }),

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
   * Kaleidoscope: the frame folded into `sides` mirrored wedges around its centre.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.kaleidoscope({ sides: 6, angle: 0 });
   */
  kaleidoscope: (options: AuraPostPassCommonOptions & { readonly sides?: number; readonly angle?: number } = {}): AuraCustomPostPass =>
    pass("kaleidoscope", options, KALEIDOSCOPE_GLSL, { u_sides: num(options.sides, 6, "kaleidoscope sides", 1, 64), u_angle: num(options.angle, 0, "kaleidoscope angle", -1e6, 1e6) }),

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
   * Forward differences from a linear height texture's red channel, encoded as RGB in [0,1].
   * Defaults to the r187 NormalMapShader slope (20), +Y, one source texel per step and clamped edges.
   */
  normalFromHeight: (options: AuraPostPassCommonOptions & {
    readonly texture: AuraTextureRef;
    readonly scale?: number | readonly [number, number];
    readonly texelSize?: readonly [number, number];
    readonly handedness?: "y-up" | "y-down";
    readonly border?: "clamp" | "repeat";
  }): AuraCustomPostPass => {
    const source = tex(options?.texture, "normalFromHeight texture");
    const scale = options.scale ?? 20;
    const axes = typeof scale === "number" ? [scale, scale] : scale;
    if (!Array.isArray(axes) || axes.length !== 2 || !axes.every(v => Number.isFinite(v) && v >= 0 && v <= 1e6))
      fail("normalFromHeight scale must contain finite values in [0, 1000000]");
    const step = options.texelSize;
    if (step !== undefined && (!Array.isArray(step) || step.length !== 2 || !step.every(v => Number.isFinite(v) && v > 0 && v <= 1)))
      fail("normalFromHeight texelSize must contain two values in (0, 1]");
    const handedness = options.handedness ?? "y-up";
    if (handedness !== "y-up" && handedness !== "y-down") fail("normalFromHeight handedness must be y-up or y-down");
    const border = options.border ?? "clamp";
    if (border !== "clamp" && border !== "repeat") fail("normalFromHeight border must be clamp or repeat");
    return pass("normal-from-height", options, NORMAL_FROM_HEIGHT_GLSL, {
      u_step: step ?? [0, 0], u_scale: axes, u_ySign: handedness === "y-up" ? 1 : -1, u_repeat: border === "repeat" ? 1 : 0
    }, { textures: { u_height: source } });
  },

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
   * stage. Create the app with `renderer.output.toneMapping: "none"` so the built-in operator does not also run.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.pass.toneMap({ glsl: "vec3 toneMap(vec3 color) { return color / (1.0 + color); }" });
   */
  toneMap: (options: AuraPostPassCommonOptions & { readonly glsl: string; readonly uniforms?: Readonly<Record<string, number | readonly number[]>> }): AuraCustomPostPass => {
    if (typeof options?.glsl !== "string" || !/\bvec3\s+toneMap\s*\(/.test(options.glsl)) fail("effects.pass.toneMap glsl must define `vec3 toneMap(vec3 color)`");
    return pass("tone-map", options, `${options.glsl}\nvoid main() { vec4 a3dColor = texture(u_color, v_uv); outColor = vec4(toneMap(a3dColor.rgb), a3dColor.a); }`,
      { ...options.uniforms }, { insertAt: "before-tonemap" });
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
    const levels = num(options.levels, 2, "bloom levels", 1, 3);
    if (!Number.isInteger(levels)) fail("effects.pass.bloom levels must be 1, 2 or 3");
    const radius = num(options.radius, 6, "bloom radius", 1, 32);
    const named = (suffix: string): AuraPostPassCommonOptions => ({ ...options, name: `${name}-${suffix}` });
    const out: AuraCustomPostPass[] = [pass(`${name}-bright`, named("bright"), BLOOM_BRIGHT_GLSL,
      { u_threshold: num(options.threshold, 0.8, "bloom threshold", 0, 64), u_knee: num(options.knee, 0.1, "bloom knee", 0, 1) },
      { saveAs: `${name}.bright`, swap: false, scale: 0.5 })];
    let source = `${name}.bright`;
    const reads: Record<string, string> = {};
    for (let level = 0; level < levels; level += 1) {
      const scale = 0.5 / 2 ** level;
      const blur = (suffix: string, direction: readonly [number, number], from: string, to: string): AuraCustomPostPass =>
        pass(`${name}-${suffix}${level}`, named(`${suffix}${level}`), BLUR_GLSL, { u_direction: direction, u_radius: radius, u_kernel: 0 }, { source: from, saveAs: to, swap: false, scale });
      out.push(blur("h", [1, 0], source, `${name}.h${level}`), blur("v", [0, 1], `${name}.h${level}`, `${name}.level${level}`));
      source = `${name}.level${level}`;
      reads[`u_bloom${level}`] = source;
    }
    out.push(pass(`${name}-composite`, named("composite"), bloomCompositeGlsl(levels),
      { u_intensity: num(options.intensity, 1, "bloom intensity", 0, 8), u_tint: rgb(options.tint, [1, 1, 1], "bloom tint") }, { reads }));
    return out;
  },

  /** Add a single Gaussian-blurred copy of the display image with no bright-pass threshold. */
  convolutionBloom: (options: AuraConvolutionBloomPassOptions = {}): readonly AuraCustomPostPass[] => {
    const name = options.name ?? "convolution-bloom";
    const radius = num(options.radius, 4, "convolutionBloom radius", 1, 32);
    if (!Number.isInteger(radius)) fail("effects.pass convolutionBloom radius must be an integer");
    const sigma = num(options.sigma, radius / 2, "convolutionBloom sigma", 0.001, 32);
    const scale = num(options.scale, 1, "convolutionBloom scale", 0.0625, 1);
    const intensity = num(options.intensity, 1, "convolutionBloom intensity", 0, 8);
    const blur = (axis: "h" | "v", direction: readonly [number, number], source?: string): AuraCustomPostPass =>
      pass(`${name}-${axis}`, { ...options, name: `${name}-${axis}`, mask: undefined }, BLOOM_GAUSSIAN_GLSL,
        { u_direction: direction, u_radius: radius, u_kernel: 0, u_sigma: sigma },
        { source, saveAs: `${name}.${axis}`, swap: false, scale });
    return [
      blur("h", [1 / scale, 0]),
      blur("v", [0, 1], `${name}.h`),
      pass(`${name}-composite`, { ...options, name: `${name}-composite` }, bloomCompositeGlsl(1),
        { u_intensity: intensity, u_tint: [1, 1, 1] }, { reads: { u_bloom0: `${name}.v` } })
    ];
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

export const postChainBuilders = {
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
