import { MATERIAL_NOISE_GLSL } from "../output/materialOutput";

/**
 * Legacy WebGL2 LDR postprocess fragment shader, compiled per feature variant.
 *
 * The program used to be one uber-shader that chose tone operator, colour grade, sharpening and FXAA from uniforms. Every
 * `finalColorAt` call inlined the whole tone/grade stack, and the FXAA tail calls it five times (nine with sharpening), so the
 * driver compiled and executed ~25 copies of tone mapping + grade even for a frame that only tone-maps. On a software
 * rasteriser (SwiftShader, 640x360) that single fullscreen draw measured ~600 ms against ~30 ms for the same tone-map
 * written without the dead branches. Defining the feature set at compile time compiles only the paths a frame uses; the
 * arithmetic of each enabled path is unchanged.
 */

export interface LdrProgramVariant {
  readonly toneMapping: boolean;
  /**
   * `toneMappingOperatorId` value (0 clamp, 1 reinhard, 2 aces, 3 filmic, 4 uncharted2, 5 agx, 6 legacy per-channel
   * neutral, 7 Khronos PBR Neutral as the output pass computes it, 8 Cineon).
   */
  readonly operator: number;
  readonly inputSrgb: boolean;
  readonly outputSrgb: boolean;
  readonly grade: boolean;
  /** Sharpening is only meaningful with a grade; callers pass `grade && sharpening > 0`. */
  readonly sharpening: boolean;
  readonly fxaa: boolean;
  /** Linear-light vignette applied to the HDR/linear colour just before the tone operator (only meaningful with `toneMapping`). */
  readonly vignette?: boolean;
  /**
   * Legacy-chain S10 linear grade (`u_lgWhiteBalance`..`u_lgHighlights`, `HDR_GRADE_GLSL` math): applied to the decoded
   * linear colour before the operator, or first in the grade when the frame does not tone-map.
   */
  readonly linearGrade?: boolean;
  /** Legacy-chain S10b `.cube` LUT (`u_gradeLut`, lattice sampling) applied to the graded display colour. */
  readonly lut?: boolean;
}

export function ldrVariantKey(variant: LdrProgramVariant): string {
  const op = variant.toneMapping ? Math.min(8, Math.max(0, Math.floor(variant.operator))) : 0;
  const base = [variant.toneMapping ? 1 : 0, op, variant.inputSrgb ? 1 : 0, variant.outputSrgb ? 1 : 0, variant.grade ? 1 : 0, variant.grade && variant.sharpening ? 1 : 0, variant.fxaa ? 1 : 0].join("");
  const extras = `${variant.toneMapping && variant.vignette ? "v" : ""}${variant.linearGrade ? "g" : ""}${variant.grade && variant.lut ? "l" : ""}`;
  return `${base}${extras}`;
}

export function ldrFragmentSource(variant: LdrProgramVariant): string {
  const op = variant.toneMapping ? Math.min(8, Math.max(0, Math.floor(variant.operator))) : 0;
  return `#version 300 es
precision highp float;
#define LDR_TONE ${variant.toneMapping ? 1 : 0}
#define LDR_OP ${op}
#define LDR_IN_SRGB ${variant.inputSrgb ? 1 : 0}
#define LDR_OUT_SRGB ${variant.outputSrgb ? 1 : 0}
#define LDR_GRADE ${variant.grade ? 1 : 0}
#define LDR_SHARPEN ${variant.grade && variant.sharpening ? 1 : 0}
#define LDR_FXAA ${variant.fxaa ? 1 : 0}
#define LDR_VIGNETTE ${variant.toneMapping && variant.vignette ? 1 : 0}
#define LDR_LINEAR_GRADE ${variant.linearGrade ? 1 : 0}
#define LDR_LUT ${variant.grade && variant.lut ? 1 : 0}
uniform sampler2D u_source;
uniform vec2 u_texelSize;
uniform int u_hasToneMapping;
uniform int u_toneOperator;
uniform int u_inputColorSpace;
uniform int u_outputColorSpace;
uniform float u_exposure;
uniform int u_deferMaterialOutput;
${MATERIAL_NOISE_GLSL}
uniform float u_whitePoint;
uniform float u_gamma;
uniform int u_hasColorGrade;
uniform float u_contrast;
uniform float u_temperature;
uniform float u_tint;
uniform float u_saturation;
uniform float u_vibrance;
uniform float u_vignette;
uniform float u_sharpening;
uniform int u_hasFxaa;
uniform float u_edgeThreshold;
uniform float u_subpixelBlend;
#if LDR_VIGNETTE
uniform float u_vignetteIntensity;
uniform float u_vignetteSmoothness;
uniform float u_vignetteRoundness;
uniform vec3 u_vignetteColor;
#endif
#if LDR_LINEAR_GRADE
uniform vec3 u_lgWhiteBalance;
uniform vec3 u_lgLift;
uniform vec3 u_lgGamma;
uniform vec3 u_lgGain;
uniform vec3 u_lgShadows;
uniform vec3 u_lgMidtones;
uniform vec3 u_lgHighlights;
#endif
#if LDR_LUT
precision highp sampler3D;
uniform sampler3D u_gradeLut;
uniform float u_gradeLutBypass;
#endif
in vec2 v_uv;
out vec4 outColor;

#if LDR_LINEAR_GRADE
// The v2 S10 linear grade (post/shaders/hdrGrade.glsl.ts), run by the legacy chain so every colour-grade field renders.
vec3 applyLinearGrade(vec3 c) {
  c *= u_lgWhiteBalance;
  c = pow(max(c * u_lgGain + u_lgLift, vec3(0.0)), vec3(1.0) / max(u_lgGamma, vec3(1e-3)));
  float s = clamp(log2(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-6) / 0.18) / 8.0 + 0.5, 0.0, 1.0);
  return c * (u_lgShadows * (1.0 - s) * (1.0 - s) + u_lgMidtones * 2.0 * s * (1.0 - s) + u_lgHighlights * s * s);
}
#endif

float srgbToLinear(float value) {
  return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4);
}

float linearToSrgb(float value) {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * pow(value, 1.0 / 2.4) - 0.055;
}

vec3 decodeColor(vec3 color) {
#if LDR_IN_SRGB
  return vec3(srgbToLinear(color.r), srgbToLinear(color.g), srgbToLinear(color.b));
#else
  return color;
#endif
}

vec3 encodeColor(vec3 color) {
  vec3 linear = clamp(color, 0.0, 1.0);
#if LDR_OUT_SRGB
  return vec3(linearToSrgb(linear.r), linearToSrgb(linear.g), linearToSrgb(linear.b));
#else
  return linear;
#endif
}

vec3 acesRrtAndOdtFit(vec3 value) {
  vec3 numerator = value * (value + 0.0245786) - 0.000090537;
  vec3 denominator = value * (0.983729 * value + 0.4329510) + 0.238081;
  return numerator / denominator;
}

vec3 acesFilmic(vec3 color) {
  // Match current Three.js ACESFilmicToneMapping. ACES is a coupled RGB
  // transform; a scalar approximation shifts hue and washes saturated colors.
  const mat3 acesInput = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 acesOutput = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  vec3 acesColor = acesInput * (color / 0.6);
  acesColor = acesRrtAndOdtFit(acesColor);
  return clamp(acesOutput * acesColor, 0.0, 1.0);
}

float filmic(float value) {
  float x = max(0.0, value);
  float toe = max(0.0, x - 0.004);
  float curve = (toe * (6.2 * toe + 0.5)) / (toe * (6.2 * toe + 1.7) + 0.06);
  return min(curve, x * 1.08);
}

float uncharted2(float value) {
  float a = 0.15;
  float b = 0.5;
  float c = 0.1;
  float d = 0.2;
  float e = 0.02;
  float f = 0.3;
  float w = 11.2;
  float x = value * 2.0;
  float curve = ((x * (a * x + c * b) + d * e) / (x * (a * x + b) + d * f)) - e / f;
  float wx = w;
  float white = ((wx * (a * wx + c * b) + d * e) / (wx * (a * wx + b) + d * f)) - e / f;
  return clamp(curve / white, 0.0, 1.0);
}

#if LDR_TONE && LDR_OP == 5
// AgX: the same coupled-RGB transform as the output pass (output/ToneMappingOperators.glsl.ts, AgXToneMapping), so a
// scene renders identically on the fused LDR route and the OutputPass route. Lane 521: this used to be a per-channel
// log2(1 + x) / log2(17) smoothstep that mapped scene white (1.0) to 0.15 and mid grey to 0.01, so every look whose post
// preset names agx (daylight-outdoor, cinematic-film, the 0.9-exposure preset) rendered near black once 5.0 started
// honouring the preset operator on this route.
vec3 agxRows(vec3 v, vec3 r0, vec3 r1, vec3 r2) {
  return vec3(dot(r0, v), dot(r1, v), dot(r2, v));
}
vec3 agxContrast(vec3 x) {
  return (((((15.5 * x - 40.14) * x + 31.96) * x - 6.868) * x + 0.4298) * x + 0.1191) * x - 0.00232;
}
vec3 agxToneMap(vec3 color) {
  vec3 wide = agxRows(max(color, vec3(0.0)),
    vec3(0.6274, 0.3293, 0.0433), vec3(0.0691, 0.9195, 0.0113), vec3(0.0164, 0.0880, 0.8956));
  vec3 inset = agxRows(wide,
    vec3(0.856627153315983, 0.0951212405381588, 0.0482516061458583),
    vec3(0.137318972929847, 0.761241990602591, 0.101439036467562),
    vec3(0.11189821299995, 0.0767994186031903, 0.811302368396859));
  vec3 logExposure = clamp((log2(max(inset, vec3(1e-10))) + 12.47393) / 16.499999, 0.0, 1.0);
  vec3 graded = agxContrast(logExposure);
  vec3 outset = agxRows(graded,
    vec3(1.1271005818144368, -0.11060664309660323, -0.016493938717834573),
    vec3(-0.1413297634984383, 1.157823702216272, -0.016493938717834257),
    vec3(-0.14132976349843826, -0.11060664309660294, 1.2519364065950405));
  vec3 display = pow(max(outset, vec3(0.0)), vec3(2.2));
  return clamp(agxRows(display,
    vec3(1.6605, -0.5876, -0.0728), vec3(-0.1246, 1.1329, -0.0083), vec3(-0.0182, -0.1006, 1.1187)), 0.0, 1.0);
}
#endif

float neutral(float value) {
  float x = max(0.0, value);
  return min(1.0, (x * (1.0 + x / 7.5)) / (1.0 + x));
}

#if LDR_TONE && LDR_OP == 7
// Khronos PBR Neutral, the same coupled transform as the output pass (output/ToneMappingOperators.glsl.ts,
// NeutralToneMapping): identity below the 0.76 knee apart from the dark offset, hue-preserving highlight shoulder. The
// N3 plain look selects it (output/neutralToneCurve.ts); operator 6 keeps the per-channel curve every other app had.
vec3 pbrNeutralToneMap(vec3 color) {
  color = max(color, vec3(0.0));
  float minimum = min(color.r, min(color.g, color.b));
  float offset = minimum < 0.08 ? minimum * (1.0 - 6.25 * minimum) : 0.04;
  vec3 shifted = color - offset;
  float peak = max(shifted.r, max(shifted.g, shifted.b));
  float knee = 0.76;
  if (peak < knee) return shifted;
  float shoulder = 1.0 - knee;
  float compressed = 1.0 - shoulder * shoulder / (peak + shoulder - knee);
  vec3 scaled = shifted * (compressed / peak);
  float keepColor = 1.0 / (1.0 + 0.15 * (peak - compressed));
  return vec3(compressed) + (scaled - vec3(compressed)) * keepColor;
}
#endif

#if LDR_TONE && LDR_OP != 2 && LDR_OP != 5 && LDR_OP != 7
float toneMapChannel(float value) {
  float exposed = max(0.0, value * u_exposure) / max(0.0001, u_whitePoint);
#if LDR_OP == 0
  return min(1.0, exposed);
#elif LDR_OP == 1
  return exposed / (1.0 + exposed);
#elif LDR_OP == 3
  return filmic(exposed);
#elif LDR_OP == 4
  return uncharted2(exposed);
#elif LDR_OP == 8
  float x = max(exposed - 0.004, 0.0);
  return pow((x * (6.2 * x + 0.5)) / (x * (6.2 * x + 1.7) + 0.06), 2.2);
#else
  return neutral(exposed);
#endif
}
#endif

#if LDR_VIGNETTE
// PostGraph v2: the vignette is a light falloff, so it multiplies the linear colour before the tone operator
// (tone map and encode run once, after every effect). Same radial law as the display-grade vignette.
vec3 vignetteLinear(vec3 color, vec2 uv) {
  vec2 p = (uv - 0.5) * 2.0;
  p.x *= (u_texelSize.y / u_texelSize.x) * u_vignetteRoundness;
  float len = length(p) * u_vignetteIntensity;
  return color * mix(vec3(1.0), u_vignetteColor, pow(clamp(len, 0.0, 1.0), 1.5 + 0.25 * max(u_vignetteSmoothness, 0.0)));
}
#endif

vec3 applyToneMapping(vec3 color, vec2 uv) {
#if LDR_TONE
  vec3 decoded = decodeColor(color);
#if LDR_LINEAR_GRADE
  decoded = applyLinearGrade(decoded);
#endif
#if LDR_VIGNETTE
  decoded = vignetteLinear(decoded, uv);
#endif
#if LDR_OP == 2
  vec3 mapped = acesFilmic(max(vec3(0.0), decoded * u_exposure) / max(0.0001, u_whitePoint));
#elif LDR_OP == 5
  vec3 mapped = agxToneMap(max(vec3(0.0), decoded * u_exposure) / max(0.0001, u_whitePoint));
#elif LDR_OP == 7
  vec3 mapped = pbrNeutralToneMap(max(vec3(0.0), decoded * u_exposure) / max(0.0001, u_whitePoint));
#else
  vec3 mapped = vec3(toneMapChannel(decoded.r), toneMapChannel(decoded.g), toneMapChannel(decoded.b));
#endif
  return encodeColor(mapped);
#else
  return color;
#endif
}

vec3 applyColorGrade(vec3 color, vec2 uv) {
#if LDR_GRADE
#if LDR_LINEAR_GRADE && !LDR_TONE
  color = applyLinearGrade(color);
#endif
  float contrastOffset = 0.5 - 0.5 * u_contrast;
  float redShift = u_temperature * 0.08 - u_tint * 0.02;
  float greenShift = u_tint * 0.06;
  float blueShift = -u_temperature * 0.08 - u_tint * 0.02;
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  vec3 graded = color * u_contrast + vec3(contrastOffset + redShift, contrastOffset + greenShift, contrastOffset + blueShift);
  float distanceFromLuma = min(1.0, abs(graded.r - luma) + abs(graded.g - luma) + abs(graded.b - luma));
  float vibranceBoost = u_vibrance == 0.0 ? 0.0 : u_vibrance * (1.0 - distanceFromLuma);
  float saturation = u_saturation + vibranceBoost;
  graded = vec3(luma) + (graded - vec3(luma)) * saturation;
  vec2 centered = uv * 2.0 - 1.0;
  float vignette = 1.0 - u_vignette * clamp((length(centered) - 0.28) / 1.12, 0.0, 1.0);
#if LDR_LUT
  // The .cube is authored on sRGB-encoded display values: a linear-output frame is encoded around the fetch.
  vec3 disp = clamp(graded * vignette, 0.0, 1.0);
#if !LDR_OUT_SRGB
  disp = vec3(linearToSrgb(disp.r), linearToSrgb(disp.g), linearToSrgb(disp.b));
#endif
  vec3 lutSize = vec3(textureSize(u_gradeLut, 0));
  vec3 lutColor = mix(texture(u_gradeLut, disp * ((lutSize - 1.0) / lutSize) + 0.5 / lutSize).rgb, disp, u_gradeLutBypass);
#if !LDR_OUT_SRGB
  lutColor = vec3(srgbToLinear(lutColor.r), srgbToLinear(lutColor.g), srgbToLinear(lutColor.b));
#endif
  return clamp(lutColor, 0.0, 1.0);
#else
  return clamp(graded * vignette, 0.0, 1.0);
#endif
#else
  return color;
#endif
}

vec3 baseColorAt(vec2 uv) {
  vec2 clampedUv = clamp(uv, vec2(0.0), vec2(1.0));
  vec3 color = texture(u_source, clampedUv).rgb;
  return applyColorGrade(applyToneMapping(color, clampedUv), clampedUv);
}

vec3 finalColorAt(vec2 uv) {
  vec3 center = baseColorAt(uv);
#if LDR_SHARPEN
  if (u_sharpening <= 0.0) return center;
  vec3 blur = (
    baseColorAt(uv + vec2(-u_texelSize.x, 0.0)) +
    baseColorAt(uv + vec2(u_texelSize.x, 0.0)) +
    baseColorAt(uv + vec2(0.0, -u_texelSize.y)) +
    baseColorAt(uv + vec2(0.0, u_texelSize.y))
  ) * 0.25;
  return clamp(center + (center - blur) * u_sharpening, 0.0, 1.0);
#else
  return center;
#endif
}

float luma(vec3 color) {
  return dot(color, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  vec3 center = finalColorAt(v_uv);
  float alpha = texture(u_source, clamp(v_uv, vec2(0.0), vec2(1.0))).a;
#if LDR_TONE
  if (u_deferMaterialOutput == 0 && alpha >= 4.0) {
    float code = floor(alpha * 0.25);
    if (code >= 3.0) center = encodeColor(clamp(texture(u_source, v_uv).rgb, 0.0, 1.0));
    if (mod(code, 3.0) == 2.0) center += a3dMaterialNoise(gl_FragCoord.xy);
    outColor = vec4(center, 1.0);
    return;
  }
#endif
#if LDR_FXAA
  vec3 north = finalColorAt(v_uv + vec2(0.0, -u_texelSize.y));
  vec3 south = finalColorAt(v_uv + vec2(0.0, u_texelSize.y));
  vec3 west = finalColorAt(v_uv + vec2(-u_texelSize.x, 0.0));
  vec3 east = finalColorAt(v_uv + vec2(u_texelSize.x, 0.0));
  float centerLuma = luma(center);
  float minLuma = min(centerLuma, min(min(luma(north), luma(south)), min(luma(west), luma(east))));
  float maxLuma = max(centerLuma, max(max(luma(north), luma(south)), max(luma(west), luma(east))));
  if (maxLuma - minLuma < u_edgeThreshold) {
    outColor = vec4(center, alpha);
    return;
  }
  vec3 average = (north + south + west + east) * 0.25;
  outColor = vec4(mix(center, average, clamp(u_subpixelBlend, 0.0, 1.0)), alpha);
#else
  outColor = vec4(center, alpha);
#endif
}
`;
}
